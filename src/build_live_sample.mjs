// Builds the recorded sample the app plays: "same words, two callers, two outcomes".
// Input: results/private/live_sample2/run.json from src/record_live_sample.mjs (two real runs through /api/turn with
// the billing-lookup fault on; the caller is one CREMA-D actor, the agent replies and listener reads are what the
// services returned) plus the agent audio next to it, and the actor's telephone-band clips in data/cremad/tel/.
// Output: web/private/live_sample.json (served behind the login by /api/data) and web/public/audio/live_sample/*.
// Run from the repo root: FFMPEG=/path/to/ffmpeg node src/build_live_sample.mjs
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const SRC = "results/private/live_sample2", OUT = "web/public/audio/live_sample", TEL = "data/cremad/tel";
const FFMPEG = process.env.FFMPEG || "ffmpeg";
mkdirSync(OUT, { recursive: true });
const run = JSON.parse(readFileSync(`${SRC}/run.json`, "utf8"));

// 64 peaks, 0 to 100, from the decoded audio (same shape as web/private/peaks.json)
function peaks(path) {
  const pcm = execFileSync(FFMPEG, ["-loglevel", "error", "-i", path, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], { maxBuffer: 64 << 20 });
  const s = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1), n = 64, w = Math.max(1, Math.floor(s.length / n));
  const p = [];
  for (let i = 0; i < n; i++) { let m = 0; for (let j = i * w; j < Math.min(s.length, (i + 1) * w); j++) m = Math.max(m, Math.abs(s[j])); p.push(m); }
  const top = Math.max(1, ...p);
  return { peaks: p.map((v) => Math.round(100 * Math.pow(v / top, 0.8))), dur: s.length / 8000 };
}
function caller(clip) {
  const dst = `${clip}.mp3`;
  execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-i", `${TEL}/${clip}.wav`, "-ac", "1", "-b:a", "48k", `${OUT}/${dst}`]);
  const pk = peaks(`${OUT}/${dst}`);
  return { audio: `/audio/live_sample/${dst}`, peaks: pk.peaks, dur: +pk.dur.toFixed(2) };
}
function agent(name) {
  const dst = `s2_${name}`;
  copyFileSync(`${SRC}/${name}`, `${OUT}/${dst}`);
  const pk = peaks(`${OUT}/${dst}`);
  return { audio: `/audio/live_sample/${dst}`, peaks: pk.peaks, dur: +pk.dur.toFixed(2) };
}
const pick = (s) => s && { upset: s.upset, frightened: s.frightened ?? null, tearful: s.tearful ?? null, to_system: s.to_system };
const dec = (d) => d && { action: d.action, heat: d.heat ?? null, kind_heat: d.kind_heat ?? null, priority: !!d.priority, why: d.why, by: d.by || null };
function call(r) {
  return {
    greeting: r.greeting, greeting_audio: agent(r.greet), seed: r.seed,
    turns: r.turns.map((t, i) => ({
      caller: caller(t.clip), transcript: t.transcript, signals: pick(t.signals), heard: dec(t.heard),
      decision: t.after ? null : dec(t.decision), note: t.note || null, reply: t.after ? null : t.reply, reasked: !!t.reasked,
      summary: t.summary || null, n_before: t.n_before ?? null, agent: t.after ? null : agent(t.agent), timings: t.timings,
      words_upset: t.words_upset ?? null, after: !!t.after,
      // today's agent stops once its own rule has transferred
      shadow: r.shadow_handed_turn !== null && i > r.shadow_handed_turn ? null : t.shadow,
    })),
    handed_turn: r.handed_turn, shadow_handed_turn: r.shadow_handed_turn,
  };
}
const out = { recorded: true, recorded_at: run.recorded_at, actor: run.actor, fault: true, calls: { calm: call(run.calm), tense: call(run.tense) } };
mkdirSync("web/private", { recursive: true });
writeFileSync("web/private/live_sample.json", JSON.stringify(out));
for (const k of ["calm", "tense"]) console.log(k, out.calls[k].turns.length, "turns; handed at", out.calls[k].handed_turn, "; today's rule at", out.calls[k].shadow_handed_turn);
