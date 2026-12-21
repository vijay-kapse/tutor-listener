// Records the demo's scene 4 once: what the tutor says next to the halting learner, WITHOUT the listener and WITH it.
// Real pipeline output, never written by hand: the same model, prompt rules and voice as web/api/turn.js
// (web/api/_lib/tutor.js), in a "say this sentence" drill framing. The tutor asked the learner to say the sentence;
// its input is the speech recogniser's transcript of the halting learner. The with-listener run gets the rule's note
// (web/api/_lib/rule.js NOTES, by the rule's help kind) and is spoken at the rule's speed; the without-listener run
// gets no note and normal speed. No listener-model call: the learner's answers are the stored ones.
//
// Pair choice (same rule as the app's data builder): among results/private/tutor_demo_pair.json pairs whose halting
// member is word-perfect and whose two decisions differ, the largest gap in the struggle score.
//
// Writes results/private/tutor_demo_replies.json and web/public/audio/demo/reply_{without,with}.mp3, then has the
// speech recogniser time each word of the two spoken replies (so the page can light them as they are spoken).
// Run from the repo root with ANTHROPIC_API_KEY and ELEVENLABS_API_KEY set:
//   node src/build_tutor_demo.mjs             record both replies (once)
//   node src/build_tutor_demo.mjs --timings   only add word timings to the replies already recorded
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { reply, speak, transcribe, MODEL, VOICE, TTS_MODEL } from "../web/api/_lib/tutor.js";
import { NOTES, SPEED } from "../web/api/_lib/rule.js";

const OUT = "results/private/tutor_demo_replies.json";
async function timings(out) {
  for (const k of ["without", "with"]) {
    const t = await transcribe(readFileSync(`web/public${out[k].audio}`), "audio/mpeg");
    out[k].words = t.words;
  }
  writeFileSync(OUT, JSON.stringify(out, null, 1));
  console.log("word timings added:", out.without.words.length, "and", out.with.words.length, "words");
}
if (process.argv.includes("--timings")) { await timings(JSON.parse(readFileSync(OUT, "utf8"))); process.exit(0); }

const pairs = JSON.parse(readFileSync("results/private/tutor_demo_pair.json", "utf8")).pairs;
const ok = pairs.filter((p) => p.halting.word_perfect && p.halting.decision.action !== p.fine.decision.action).sort((a, b) => b.gap - a.gap);
if (!ok.length) throw new Error("no pair fits the rule");
const P = ok[0], H = P.halting;
const sentence = (s) => { const t = s.trim().toLowerCase().replace(/\bi\b/g, "I"); return t.charAt(0).toUpperCase() + t.slice(1) + "."; };
const opener = `Let's practise one sentence. Please say: ${sentence(P.sentence)}`;
const transcript = H.transcript;
const note = H.decision.action === "ease_off" ? NOTES[H.decision.kind] : null;
if (!note) throw new Error("the halting learner's decision is not ease off");
const speedWith = H.decision.kind === "slow_down" ? SPEED.slow_down : SPEED.normal;

const runs = {}, RUN = Number(process.env.DEMO_RUN || 1);
for (const [name, n, speed] of [["without", null, SPEED.normal], ["with", note, speedWith]]) {
  const usage = { in: 0, out: 0 };
  const r = await reply({ history: [], transcript, note: n, kind: n ? H.decision.kind : null, opener, mode: "drill", target: sentence(P.sentence), usage });
  const mp3 = await speak(r.text, speed);
  mkdirSync("web/public/audio/demo", { recursive: true });
  writeFileSync(`web/public/audio/demo/reply_${name}.mp3`, mp3);
  runs[name] = { text: r.text, checked: r.checked, note_sent: n, speed, audio: `/audio/demo/reply_${name}.mp3`, bytes: mp3.length, usage };
  console.log(name, JSON.stringify(r));
}
const out = {
  recorded_at: new Date().toISOString(), run: RUN, model: MODEL, voice: VOICE, tts_model: TTS_MODEL,
  framing: "drill: the tutor asked the learner to say the sentence; input = the recognised transcript", opener,
  sentence: P.sentence, halting_utt: H.utt, fine_utt: P.fine.utt, transcript, decision: H.decision, ...runs,
  same_text: runs.with.text.trim().toLowerCase() === runs.without.text.trim().toLowerCase(),
};
writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log("written", OUT, out.same_text ? "(SAME TEXT: report this)" : "");
await timings(out);
