import { waitUntil } from "@vercel/functions";
import { authed, unauthorized, json, canSpend, addSpend, PRICE_PER_M } from "./_lib/core.js";
import { decide, signals, noteFor, PARAMS } from "./_lib/rule.js";
import { sniff, askHume, HUME_TIMEOUT_MS, MAX_BYTES, MAX_SECONDS } from "./_lib/hume.js";

// Upload & ask. POST multipart: file (WAV or MP3, 1 to 30 s). The six TUTOR_V1 questions go in one request;
// the answer comes back with the rule's decision and the exact line the tutor would be given.
export async function POST(req) {
  if (!authed(req)) return unauthorized();
  let form;
  try { form = await req.formData(); } catch { return json({ error: "Send the clip as a form upload." }, 400); }
  const file = form.get("file");
  if (!file || typeof file === "string") return json({ error: "No clip came through." }, 400);
  if (file.size > MAX_BYTES) return json({ error: "That clip is too large. Keep it under 30 seconds (about 1 MB)." }, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = sniff(bytes);
  if (!info) return json({ error: "Use a WAV or MP3 file." }, 415);
  if (info.seconds !== null && info.seconds < 1) return json({ error: "That clip is under a second. Use a clip of at least one second of speech." }, 400);
  if (info.seconds !== null && info.seconds > MAX_SECONDS) return json({ error: "Keep the clip under 30 seconds." }, 413);
  if (!(await canSpend())) return json({ error: "cap", message: "This demo's listener budget for today is used up. The Decision queue and Agreement view still work." }, 429);

  let h;
  try { h = await askHume(bytes, info); }
  catch (e) { return json({ error: "listener", message: e.name === "TimeoutError" ? `The listener did not answer within ${HUME_TIMEOUT_MS / 1000} seconds. Try again.` : "The listener could not be reached. Try again in a moment." }, 502); }
  let sig;
  try { sig = signals(h.answers); } catch { return json({ error: "listener", message: "The listener's answer was missing a question. Try again." }, 502); }
  waitUntil(addSpend(h.tokens));
  const d = decide(sig, PARAMS);
  return json({
    seconds: info.seconds, answers: h.answers, signals: sig,
    decision: { action: d.action, kind: d.kind, S: d.S, T: PARAMS.T }, note: noteFor(d),
    latency_ms: h.latency_ms, tokens: h.tokens, cost_usd: (h.tokens * PRICE_PER_M) / 1e6, run_id: h.run_id,
  });
}
