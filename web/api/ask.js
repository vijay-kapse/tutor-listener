import { waitUntil } from "@vercel/functions";
import { authed, unauthorized, json, canSpend, addSpend, PRICE_PER_M } from "./_lib/core.js";
import { decide, decideFallback, humeToSignals } from "./_lib/rule.js";
import Q from "../private/questions.json" with { type: "json" };

const HUME_URL = "https://api.cloud.hume.ai/v0/decisions/file";
const HUME_TIMEOUT_MS = 4000;   // past this the learner gets the phoneme-score fallback
const MAX_BYTES = 1_100_000;    // about 30 s of 16 kHz mono speech
const MAX_SECONDS = 30;

function sniff(b) {
  const tag = String.fromCharCode(...b.slice(0, 4));
  if (tag === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WAVE") {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let p = 12, fmt = null, dataLen = null;
    while (p + 8 <= b.length) {
      const id = String.fromCharCode(...b.slice(p, p + 4)), len = dv.getUint32(p + 4, true);
      if (id === "fmt ") fmt = { format: dv.getUint16(p + 8, true), ch: dv.getUint16(p + 10, true), rate: dv.getUint32(p + 12, true), byteRate: dv.getUint32(p + 16, true), bits: dv.getUint16(p + 22, true) };
      if (id === "data") { dataLen = Math.min(len, b.length - p - 8); break; }
      p += 8 + len + (len % 2);
    }
    if (!fmt || dataLen === null || !fmt.byteRate) return null;
    return { kind: "wav", mime: "audio/wav", seconds: dataLen / fmt.byteRate, scorable: fmt.format === 1 && fmt.ch === 1 && fmt.rate === 16000 && fmt.bits === 16 };
  }
  if (tag.startsWith("ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { kind: "mp3", mime: "audio/mpeg", seconds: null, scorable: false };
  return null;
}

async function askHume(bytes, info, script) {
  const context = (script ? `Script: ${script[0].toUpperCase()}${script.slice(1).toLowerCase()}\n` : "") + Q.speaker_line;
  const form = new FormData();
  form.append("request", new Blob([JSON.stringify({ questions: Q.questions, context })], { type: "application/json" }));
  form.append("file", new Blob([bytes], { type: info.mime }), info.kind === "mp3" ? "clip.mp3" : "clip.wav");
  const t0 = performance.now();
  const r = await fetch(HUME_URL, { method: "POST", headers: { "X-Hume-Api-Key": process.env.HUME_API_KEY }, body: form, signal: AbortSignal.timeout(HUME_TIMEOUT_MS) });
  const ms = Math.round(performance.now() - t0);
  if (!r.ok) throw new Error(`listener model answered ${r.status}`);
  const out = await r.json();
  return { answers: out.answers, tokens: (out.received || {}).input_tokens || 0, latency_ms: ms, run_id: out.run_id };
}

async function askAzure(bytes, script) {
  const cfg = { ReferenceText: script, GradingSystem: "HundredMark", Granularity: "Phoneme", Dimension: "Comprehensive", EnableMiscue: true, EnableProsodyAssessment: true };
  const region = process.env.AZURE_SPEECH_REGION || "eastus";
  const t0 = performance.now();
  const r = await fetch(`https://${region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-US&format=detailed`, {
    method: "POST",
    headers: { "Ocp-Apim-Subscription-Key": process.env.AZURE_SPEECH_KEY, "Content-Type": "audio/wav; codecs=audio/pcm; samplerate=16000",
               "Pronunciation-Assessment": Buffer.from(JSON.stringify(cfg)).toString("base64"), Accept: "application/json" },
    body: bytes, signal: AbortSignal.timeout(12000),
  });
  const ms = Math.round(performance.now() - t0);
  if (!r.ok) throw new Error(`phoneme scorer answered ${r.status}`);
  const j = await r.json();
  const nb = (j.NBest || [])[0];
  if (j.RecognitionStatus !== "Success" || !nb) throw new Error("phoneme scorer heard no words");
  const pa = nb.PronunciationAssessment || nb;
  const words = (nb.Words || []).map((w) => { const a = w.PronunciationAssessment || w; return { word: w.Word, acc: a.AccuracyScore ?? null, err: a.ErrorType || "None" }; });
  const scored = words.filter((w) => w.acc !== null);   // same definition as the batch that fitted the rule
  const worst = scored.length ? scored.reduce((m, w) => (w.acc < m.acc ? w : m)) : null;
  return { pron: pa.PronScore ?? null, accuracy: pa.AccuracyScore ?? null, fluency: pa.FluencyScore ?? null, prosody: pa.ProsodyScore ?? null,
           words, worst_word: worst ? worst.word : null, worst_word_acc: worst ? worst.acc : null, latency_ms: ms };
}

// POST multipart: file (WAV or MP3, 1 to 30 s), script (what the speaker was asked to say, optional), attempt (1..)
export async function POST(req) {
  if (!authed(req)) return unauthorized();
  let form;
  try { form = await req.formData(); } catch { return json({ error: "Send the clip as a form upload." }, 400); }
  const file = form.get("file");
  const script = String(form.get("script") || "").replace(/\s+/g, " ").trim().slice(0, 300);
  const attempt = Math.max(1, Math.min(9, parseInt(form.get("attempt") || "1", 10) || 1));
  if (!file || typeof file === "string") return json({ error: "No clip came through." }, 400);
  if (file.size > MAX_BYTES) return json({ error: "That clip is too large. Keep it under 30 seconds (about 1 MB)." }, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = sniff(bytes);
  if (!info) return json({ error: "Use a WAV or MP3 file." }, 415);
  if (info.seconds !== null && info.seconds < 1) return json({ error: "That was under a second. Record a full sentence." }, 400);
  if (info.seconds !== null && info.seconds > MAX_SECONDS) return json({ error: "Keep the clip under 30 seconds." }, 413);

  const allowed = await canSpend();
  const [h, az] = await Promise.all([
    allowed ? askHume(bytes, info, script).catch((e) => ({ error: e.name === "TimeoutError" ? `no answer within ${HUME_TIMEOUT_MS / 1000} s` : String(e.message || e) }))
            : { error: "this demo's listener-model budget for today is used up" },
    script && info.scorable ? askAzure(bytes, script).catch((e) => ({ error: String(e.message || e) })) : null,
  ]);
  const azOk = az && !az.error ? az : null;
  const azNote = az && az.error ? az.error : !script ? "No script given, so there is nothing to score words against."
    : !info.scorable ? "The phoneme scorer needs 16 kHz mono WAV. Record in the browser to see it." : null;

  let decision, signals = null;
  if (h.error) decision = decideFallback(azOk);
  else {
    signals = humeToSignals(h.answers);
    decision = decide(signals, azOk || {}, { attempt });
    waitUntil(addSpend(h.tokens));
  }
  return json({
    source: "live", script, seconds: info.seconds, attempt,
    hume: h.error ? null : { answers: h.answers, tokens: h.tokens, latency_ms: h.latency_ms, run_id: h.run_id, cost_usd: (h.tokens * PRICE_PER_M) / 1e6 },
    hume_error: h.error || null, signals, azure: azOk, azure_note: azNote, decision,
  });
}
