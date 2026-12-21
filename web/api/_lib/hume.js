// The listener-model request and the WAV/MP3 check, shared by api/ask.js and api/turn.js.
import { PARAMS } from "./rule.js";
import Q from "../../private/questions.json" with { type: "json" };

export const HUME_URL = "https://api.cloud.hume.ai/v0/decisions/file";
export const HUME_TIMEOUT_MS = 4000;   // past this the caller gets the counter-rule fallback
export const MAX_BYTES = 1_100_000;    // about 30 s of 16 kHz mono speech (a phone line at 8 kHz fits twice over)
export const MAX_SECONDS = 30;

export function sniff(b) {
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

// only: a list of question ids to ask (the rolling live read asks three); default all ten.
export async function askHume(bytes, info, only = null) {
  if (!process.env.HUME_API_KEY) throw new Error("no listener-model key is set on this server");
  const context = Q.context;
  const form = new FormData();
  form.append("request", new Blob([JSON.stringify({ questions: only ? Object.fromEntries(only.map((k) => [k, Q.questions[k]])) : Q.questions, context })], { type: "application/json" }));
  form.append("file", new Blob([bytes], { type: info.mime }), info.kind === "mp3" ? "clip.mp3" : "clip.wav");
  const t0 = performance.now();
  const r = await fetch(HUME_URL, { method: "POST", headers: { "X-Hume-Api-Key": process.env.HUME_API_KEY }, body: form, signal: AbortSignal.timeout(HUME_TIMEOUT_MS) });
  const ms = Math.round(performance.now() - t0);
  if (!r.ok) throw new Error(`listener model answered ${r.status}`);
  const out = await r.json();
  return { answers: out.answers, tokens: (out.received || {}).input_tokens || 0, latency_ms: ms, run_id: out.run_id };
}

// What the phone system could do on its own, without hearing the caller (used when the listener model is unavailable).
export function fallback(n) {
  const hand = n >= PARAMS.counter_N;
  // No listener judgment was made, so no line is injected for the agent (agent_note null).
  return { action: hand ? "handoff" : "keep", heat: null, fallback: true, agent_note: null, route: null, priority: false, kind_heat: null,
           why: `listener model unavailable: decided on the phone system's own count alone (${n} re-prompts, line ${PARAMS.counter_N})` };
}

