import { waitUntil } from "@vercel/functions";
import { authed, unauthorized, json, canSpend, addSpend, PRICE_PER_M } from "./_lib/core.js";
import { decide2, newState2, humeToSignals, PARAMS } from "./_lib/rule.js";
import { sniff, askHume, fallback, HUME_TIMEOUT_MS, MAX_BYTES, MAX_SECONDS } from "./_lib/hume.js";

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
