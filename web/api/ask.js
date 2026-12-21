import { waitUntil } from "@vercel/functions";
import { authed, unauthorized, json, canSpend, addSpend, PRICE_PER_M } from "./_lib/core.js";
import { decide, signals, noteFor, PARAMS } from "./_lib/rule.js";
import { sniff, askHume, HUME_TIMEOUT_MS, MAX_BYTES, MAX_SECONDS } from "./_lib/hume.js";
import { transcribe } from "./_lib/tutor.js";

// Upload & ask. POST multipart: file (WAV or MP3, 1 to 30 s; the page sends 16 kHz mono WAV).
//   Without "custom": the six TUTOR_V1 questions go in one request; at the same time the speech recogniser writes down
//   the words with their times. The answer comes back with the rule's decision and the exact line the tutor would get.
//   With "custom" (JSON {question, options}): that one question alone, as a separate request, so the six fixed answers
//   never change. Both count against the same spend guard.
export const CUSTOM = { maxQuestion: 160, maxOption: 40, minOptions: 2, maxOptions: 5 };
const tooLong = `Keep the clip to ${MAX_SECONDS} seconds or less.`;
const listenerError = (e) => ({ error: "listener", message: e.name === "TimeoutError" ? `The listener did not answer within ${HUME_TIMEOUT_MS / 1000} seconds. Try again.` : "The listener could not be reached. Try again in a moment." });

function readCustom(raw) {
  let c; try { c = JSON.parse(String(raw)); } catch { return { error: "The question did not come through." }; }
  const question = String(c.question || "").replace(/\s+/g, " ").trim();
  const options = [...new Set((Array.isArray(c.options) ? c.options : []).map((o) => String(o || "").replace(/\s+/g, " ").trim()).filter(Boolean))];
  if (question.length < 5) return { error: "Write a question of at least a few words." };
  if (question.length > CUSTOM.maxQuestion) return { error: `Keep the question under ${CUSTOM.maxQuestion} characters.` };
  if (options.length < CUSTOM.minOptions || options.length > CUSTOM.maxOptions) return { error: `Give ${CUSTOM.minOptions} to ${CUSTOM.maxOptions} different answers.` };
  if (options.some((o) => o.length > CUSTOM.maxOption)) return { error: `Keep each answer under ${CUSTOM.maxOption} characters.` };
  return { question, options };
}

export async function POST(req) {
  if (!authed(req)) return unauthorized();
  let form;
  try { form = await req.formData(); } catch { return json({ error: "Send the clip as a form upload." }, 400); }
  const file = form.get("file");
  if (!file || typeof file === "string") return json({ error: "No clip came through." }, 400);
  if (file.size > MAX_BYTES) return json({ error: tooLong }, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = sniff(bytes);
  if (!info) return json({ error: "Use a WAV or MP3 file." }, 415);
  if (info.seconds !== null && info.seconds < 1) return json({ error: "That clip is under a second. Use at least one second of speech." }, 400);
  if (info.seconds !== null && info.seconds > MAX_SECONDS + 0.05) return json({ error: tooLong }, 413);
  const customRaw = form.get("custom");
  const custom = customRaw ? readCustom(customRaw) : null;
  if (custom && custom.error) return json({ error: custom.error }, 400);
  if (!(await canSpend())) return json({ error: "cap", message: "This demo's listener budget for today is used up. The Decision queue and Agreement view still work." }, 429);

  if (custom) {
    const q = { custom: { type: "choice", instructions: custom.question, criteria: custom.options.map((name) => ({ name })) } };
    let h;
    try { h = await askHume(bytes, info, q); } catch (e) { return json(listenerError(e), 502); }
    const a = h.answers && h.answers.custom;
    if (!a || !a.probabilities) return json({ error: "listener", message: "The listener's answer was missing. Try again." }, 502);
    waitUntil(addSpend(h.tokens));
    return json({ custom: { question: custom.question, options: custom.options, probabilities: custom.options.map((o) => +(a.probabilities[o] ?? 0)), choice: a.choice ?? null },
      latency_ms: h.latency_ms, tokens: h.tokens, cost_usd: (h.tokens * PRICE_PER_M) / 1e6, run_id: h.run_id });
  }

  // the listener and the transcript at the same time, as in the live call
  const words = process.env.ELEVENLABS_API_KEY ? transcribe(bytes, info.mime).catch(() => null) : Promise.resolve(null);
  let h;
  try { h = await askHume(bytes, info); } catch (e) { return json(listenerError(e), 502); }
  let sig;
  try { sig = signals(h.answers); } catch { return json({ error: "listener", message: "The listener's answer was missing a question. Try again." }, 502); }
  waitUntil(addSpend(h.tokens));
  const d = decide(sig, PARAMS);
  const tr = await words;
  return json({
    seconds: info.seconds, answers: h.answers, signals: sig,
    decision: { action: d.action, kind: d.kind, S: d.S, T: PARAMS.T }, note: noteFor(d),
    transcript: tr ? tr.text : null, words: tr ? tr.words : null,
    latency_ms: h.latency_ms, tokens: h.tokens, cost_usd: (h.tokens * PRICE_PER_M) / 1e6, run_id: h.run_id,
  });
}
