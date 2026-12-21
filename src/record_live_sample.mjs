// Record the "same words, two callers" sample by running two real calls through /api/turn on a local server.
// Callers: one CREMA-D actor (chosen by src/live_sample_actor.py), the same two sentences in turn in both calls;
// in the calm call every take is NEU, in the other the voice turns ANG from turn 3. The billing-lookup fault is on.
// After the listening agent hands off, the rest of the recorded turns go to today's agent alone (listener off,
// its own history and re-ask count), so the sample can show what it would have done next.
//   BASE=http://localhost:8792 LC_COOKIE='lc=...' ACTOR=1033 node src/record_live_sample.mjs
// Writes results/private/live_sample2/run.json and the agent's audio next to it. Nothing here is committed.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const BASE = process.env.BASE || "http://localhost:8792", COOKIE = process.env.LC_COOKIE, ACTOR = process.env.ACTOR || "1033";
const ROOT = new URL("..", import.meta.url).pathname, OUT = join(ROOT, "results/private/live_sample2");
const TEL = join(ROOT, "data/cremad/tel");
const SEED = "There's a twelve dollar charge on my last bill, a travel day pass on November 18, and I never asked for it.";
const PLAN = {
  calm: ["ITS_NEU", "TIE_NEU", "ITS_NEU", "TIE_NEU", "ITS_NEU"],
  tense: ["ITS_NEU", "TIE_NEU", "ITS_ANG", "TIE_ANG", "ITS_ANG"],
};
mkdirSync(OUT, { recursive: true });
const H = { cookie: COOKIE };

async function turn(clip, state) {
  const f = new FormData();
  f.append("file", new Blob([readFileSync(join(TEL, `${ACTOR}_${clip}_XX.wav`))], { type: "audio/wav" }), "turn.wav");
  f.append("state", JSON.stringify(state));
  const r = await fetch(`${BASE}/api/turn`, { method: "POST", body: f, headers: H });
  const text = await r.text();
  const st = {}; for (const line of text.split("\n")) if (line.trim()) { const m = JSON.parse(line); st[m.stage] = m; }
  if (st.error || !st.done) throw new Error(`turn failed: ${text.slice(0, 300)}`);
  return st;
}

async function call(name) {
  const s = await (await fetch(`${BASE}/api/turn?op=start`, { method: "POST", headers: H })).json();
  writeFileSync(join(OUT, `${name}_greet.mp3`), Buffer.from(s.audio, "base64"));
  let token = s.token, n = 0, ruleState = null;
  const history = [{ role: "agent", text: s.greeting }, { role: "caller", text: SEED }];
  const shadow = { history: history.map((h) => ({ ...h })), n: 0, handed: false };
  const turns = []; let handed = null, shadowHanded = null;
  for (const [i, clip] of PLAN[name].entries()) {
    if (handed === null) {
      const st = await turn(clip, { token, history, n_reasked: n, rule_state: ruleState, listener: true, fault: true, turn: i + 1, shadow });
      token = st.done.token; ruleState = st.listened.rule_state;
      const d = st.reply.decision || st.listened.decision;
      const row = { clip: `${ACTOR}_${clip}_XX`, transcript: st.heard.transcript, signals: st.listened.signals, heard: st.listened.heard, decision: d, note: st.listened.note_sent,
        reply: st.reply.reply, reasked: st.reply.reasked, summary: st.reply.summary, n_before: n, words_upset: st.reply.words_upset, words_handoff: st.reply.words_handoff,
        shadow: st.reply.shadow, timings: st.done.timings, usage: st.done.usage, agent: `${name}_t${i + 1}.mp3` };
      writeFileSync(join(OUT, row.agent), Buffer.from(st.done.audio, "base64"));
      history.push({ role: "caller", text: row.transcript || "", note: row.note }, { role: "agent", text: row.reply, reasked: row.reasked });
      if (row.reasked) n++;
      if (row.shadow && !row.shadow.failed && !shadow.handed) {
        shadow.history.push({ role: "caller", text: row.transcript || "" }, { role: "agent", text: row.shadow.reply, reasked: row.shadow.reasked });
        if (row.shadow.reasked) shadow.n++;
        if (row.shadow.handoff) { shadow.handed = true; shadowHanded = i; }
      }
      if (d.action === "handoff") handed = i;
      turns.push(row);
    } else if (!shadow.handed) {
      // the listening agent has handed off; today's agent alone hears the rest
      const st = await turn(clip, { token, history: shadow.history, n_reasked: shadow.n, rule_state: null, listener: false, fault: true, turn: i + 1 });
      token = st.done.token;
      const hand = st.listened.decision.action === "handoff" || st.reply.words_handoff;
      const row = { clip: `${ACTOR}_${clip}_XX`, transcript: st.heard.transcript, signals: st.listened.signals, heard: st.listened.heard, after: true, words_upset: st.reply.words_upset,
        shadow: { reply: st.reply.reply, reasked: st.reply.reasked, handoff: hand, by: hand ? (st.reply.words_handoff ? "words" : "counter") : null, n_before: shadow.n }, timings: st.done.timings, usage: st.done.usage };
      shadow.history.push({ role: "caller", text: row.transcript || "" }, { role: "agent", text: st.reply.reply, reasked: st.reply.reasked });
      if (st.reply.reasked) shadow.n++;
      if (hand) { shadow.handed = true; shadowHanded = i; }
      turns.push(row);
    }
    console.log(name, i + 1, clip, turns.at(-1).decision ? turns.at(-1).decision.action : "(after)", turns.at(-1).heard && turns.at(-1).heard.heat, "| today:", turns.at(-1).shadow && (turns.at(-1).shadow.handoff ? "TRANSFERS" : `re-asks ${turns.at(-1).shadow.n_before}`), "| words", turns.at(-1).words_upset);
  }
  return { greeting: s.greeting, greet: `${name}_greet.mp3`, seed: SEED, turns, handed_turn: handed, shadow_handed_turn: shadowHanded };
}

const out = { actor: ACTOR, recorded_at: new Date().toISOString().slice(0, 10), calm: await call("calm"), tense: await call("tense") };
writeFileSync(join(OUT, "run.json"), JSON.stringify(out, null, 1));
console.log("calm handed", out.calm.handed_turn, "today", out.calm.shadow_handed_turn, "| tense handed", out.tense.handed_turn, "today", out.tense.shadow_handed_turn);
