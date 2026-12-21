// Local only: saves an ended live call as one of the two recorded sample calls, so the owner can replace the
// actor's voice with his own. Refuses to run anywhere but a local development server.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { authed, unauthorized, json } from "./_lib/core.js";

const PRIVATE = new URL("../private/live_sample.json", import.meta.url), AUDIO = new URL("../public/audio/live_sample/", import.meta.url);
const isLocal = (req) => !process.env.VERCEL && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.get("host") || "");

export async function POST(req) {
  if (!isLocal(req)) return json({ error: "Saving a sample works only on a local development server." }, 403);
  if (!authed(req)) return unauthorized();
  let b; try { b = await req.json(); } catch { return json({ error: "Send the call as JSON." }, 400); }
  const slot = b.slot === "calm" ? "calm" : b.slot === "tense" ? "tense" : null;
  if (!slot || !Array.isArray(b.turns) || !b.turns.length || b.turns.length > 40) return json({ error: "Nothing to save." }, 400);
  mkdirSync(AUDIO, { recursive: true });
  const stamp = Date.now().toString(36);
  const put = (b64, name, peaks, dur = null) => {
    if (!b64) return null;
    writeFileSync(new URL(name, AUDIO), Buffer.from(b64, "base64"));
    return { audio: `/audio/live_sample/${name}`, peaks: Array.isArray(peaks) ? peaks.slice(0, 64) : null, dur };
  };
  const turns = b.turns.map((t, i) => ({
    caller: put(t.caller_wav, `own_${slot}_${stamp}_c${i + 1}.wav`, t.caller_peaks, t.caller_dur ?? null),
    transcript: t.transcript ?? null, signals: t.signals ?? null, heard: t.heard ?? null, decision: t.decision ?? null, note: t.note ?? null,
    reply: t.reply ?? null, reasked: !!t.reasked, summary: t.summary ?? null, n_before: t.n_before ?? 0,
    agent: put(t.agent_mp3, `own_${slot}_${stamp}_a${i + 1}.mp3`, t.agent_peaks), timings: t.timings ?? null,
    words_upset: t.words_upset ?? null, after: false, shadow: t.shadow ?? null,
  }));
  let doc; try { doc = JSON.parse(readFileSync(PRIVATE, "utf8")); } catch { doc = { recorded: true, calls: {} }; }
  doc.calls ||= {};
  doc.calls[slot] = { greeting: String(b.greeting || ""), greeting_audio: put(b.greeting_mp3, `own_${slot}_${stamp}_greet.mp3`, b.greeting_peaks), seed: null, turns,
    handed_turn: Number.isInteger(b.handed_turn) ? b.handed_turn : null, shadow_handed_turn: Number.isInteger(b.shadow_handed_turn) ? b.shadow_handed_turn : null, own_voice: true };
  writeFileSync(PRIVATE, JSON.stringify(doc));
  return json({ ok: true, slot });
}
