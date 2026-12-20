import { waitUntil } from "@vercel/functions";
import { authed, unauthorized, json, canSpend, addSpend, PRICE_PER_M } from "./_lib/core.js";
import { decide2, newState2, humeToSignals, PARAMS } from "./_lib/rule.js";
import Q from "../private/questions.json" with { type: "json" };

const HUME_URL = "https://api.cloud.hume.ai/v0/decisions/file";
const HUME_TIMEOUT_MS = 4000;   // past this the caller gets the counter-rule fallback
const MAX_BYTES = 1_100_000;    // about 30 s of 16 kHz mono speech (a phone line at 8 kHz fits twice over)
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
    return { kind: "wav", mime: "audio/wav", seconds: dataLen / fmt.byteRate };
  }
  if (tag.startsWith("ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { kind: "mp3", mime: "audio/mpeg", seconds: null };
  return null;
}

async function askHume(bytes, info) {
  if (!process.env.HUME_API_KEY) throw new Error("no listener-model key is set on this server");
  const context = Q.context;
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

// What the phone system could do on its own, without hearing the caller (used when the listener model is unavailable).
function fallback(n) {
  const hand = n >= PARAMS.counter_N;
  // No listener judgment was made, so no line is injected for the agent (agent_note null).
  return { action: hand ? "handoff" : "keep", heat: null, fallback: true, agent_note: null, route: null, priority: false, kind_heat: null,
           why: `listener model unavailable: decided on the phone system's own count alone (${n} re-prompts, line ${PARAMS.counter_N})` };
}

// The ten questions of CALLER_V2 go in one request (private/questions.json; PREREG step 6, check 1). The rule is decide2.
// POST multipart: file (WAV or MP3, 1 to 30 s), reprompts (integer, default 0), prev_irritated (true/false, default false)
export async function POST(req) {
  if (!authed(req)) return unauthorized();
  let form;
  try { form = await req.formData(); } catch { return json({ error: "Send the clip as a form upload." }, 400); }
  const file = form.get("file");
  const n = Math.max(0, Math.min(99, parseInt(form.get("reprompts") || "0", 10) || 0));
  const prevIrritated = /^(true|1|yes|on)$/i.test(String(form.get("prev_irritated") || "false"));
  if (!file || typeof file === "string") return json({ error: "No clip came through." }, 400);
  if (file.size > MAX_BYTES) return json({ error: "That clip is too large. Keep it under 30 seconds (about 1 MB)." }, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = sniff(bytes);
  if (!info) return json({ error: "Use a WAV or MP3 file." }, 415);
  if (info.seconds !== null && info.seconds < 1) return json({ error: "That was under a second. A turn this short is not scored." }, 400);
  if (info.seconds !== null && info.seconds > MAX_SECONDS) return json({ error: "Keep the clip under 30 seconds." }, 413);

  const allowed = await canSpend();
  const h = allowed
    ? await askHume(bytes, info).catch((e) => ({ error: e.name === "TimeoutError" ? `no answer within ${HUME_TIMEOUT_MS / 1000} s` : String(e.message || e) }))
    : { error: "this demo's listener-model budget for today is used up" };

  let decision, signals = null;
  if (!h.error) {
    try { signals = humeToSignals(h.answers); } catch { h.error = "the listener model's answer was missing a question"; }
  }
  if (h.error) decision = fallback(n);
  else {
    decision = decide2(signals, n, { ...newState2(), prev_warm: prevIrritated }, PARAMS);
    waitUntil(addSpend(h.tokens));
  }
  return json({
    source: "live", seconds: info.seconds, n_reprompts: n, prev_irritated: prevIrritated,
    hume: h.error ? null : { answers: h.answers, tokens: h.tokens, latency_ms: h.latency_ms, run_id: h.run_id, cost_usd: (h.tokens * PRICE_PER_M) / 1e6 },
    hume_error: h.error || null, signals, decision,
  });
}
