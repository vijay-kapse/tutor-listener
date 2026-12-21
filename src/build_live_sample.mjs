// Builds the recorded sample live call that the app plays to visitors who will not use a microphone.
// Input: results/private/live_sample/ (run.json from two scripted runs through /api/turn, one with the listener on and
// one with it off, plus the caller and agent audio). The caller's voice in this sample is synthesised; the page says so.
// Output: web/private/live_sample.json (served behind the login by /api/data) and web/public/audio/live_sample/*.
// Run from the repo root: node src/build_live_sample.mjs
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const SRC = "results/private/live_sample", OUT = "web/public/audio/live_sample";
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
function put(name) {
  const src = `${SRC}/${name}`, dst = name.endsWith(".wav") ? name.replace(".wav", ".mp3") : name;
  if (name.endsWith(".wav")) execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-i", src, "-ac", "1", "-b:a", "48k", `${OUT}/${dst}`]);
  else copyFileSync(src, `${OUT}/${dst}`);
  const pk = peaks(`${OUT}/${dst}`);
  return { audio: `/audio/live_sample/${dst}`, peaks: pk.peaks, dur: +pk.dur.toFixed(2) };
}
const pick = (s) => s && { upset: s.upset, frightened: s.frightened ?? null, tearful: s.tearful ?? null, to_system: s.to_system };
function call(r, tag) {
  return {
    listener: r.listener, greeting: r.greeting, greeting_audio: put(`sample_${tag}_greet.mp3`),
    turns: r.turns.map((t) => ({
      caller: put(t.clip), transcript: t.transcript, signals: pick(t.signals), heard: t.heard,
      decision: { action: t.action, heat: t.heat, kind_heat: t.kind, priority: !!t.priority, why: t.why },
      note: t.note || null, reply: t.reply, reasked: !!t.reasked, summary: t.summary || null, n_before: t.n_before,
      agent: t.agent_audio ? put(t.agent_audio) : null, timings: t.timings,
    })),
    handed_turn: r.handed_turn || null,
  };
}
const out = { recorded: true, caller_voice: "synthesised", on: call(run.on, "on"), off: call(run.off, "off") };
writeFileSync("web/private/live_sample.json", JSON.stringify(out));
console.log("sample call: on", out.on.turns.length, "turns, handed at", out.on.handed_turn, "| off", out.off.turns.length, "turns, handed at", out.off.handed_turn);
