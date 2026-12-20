// The hand-off rule, ported line for line from src/caller_rule.py. src/caller_parity_check.py runs both
// on every call of a split and fails if any action or reason differs.
import P from "../../private/rule.json" with { type: "json" };

export const PARAMS = P;
export const ACTIONS = ["keep", "watch", "handoff", "ignore"];

// The one line injected into the AI phone agent's context for its next reply (null = nothing is injected).
// {n} is the re-prompt count. Same texts as AGENT_NOTES in src/caller_rule.py; caller_parity_check.py compares them.
export const AGENT_NOTES = {
  keep_reasked: "The caller still sounds calm after {n} re-asks. Stay with them, and change approach: offer two choices or ask for one detail at a time.",
  watch: "The caller is starting to sound irritated. Acknowledge it in a few words, confirm what you already have, and offer a person if they would prefer one.",
  handoff: "The caller sounds upset. Stop the task, apologise once, and transfer to a person now with a summary of what has been collected.",
  ignore: "No speech to the system was heard on that turn. Do not count it as a failed attempt. Ask the question once more.",
};

export function agentNote(action, n, p = P) {
  if (action === "keep") return n >= p.strikes ? AGENT_NOTES.keep_reasked.replace("{n}", String(n)) : null;
  return AGENT_NOTES[action] ?? null;
}

// Python formats and rounds ties to the even digit; toFixed rounds them up. The exact decimal
// expansion of a double is available from toFixed, so a tie can be told from a near miss.
function fixed(v, d) {
  const exact = v.toFixed(60), dot = exact.indexOf(".");
  const rest = exact.slice(dot + 1 + d);
  if (/^50*$/.test(rest)) {
    const keep = exact.slice(0, dot + 1 + d), last = +keep.replace(".", "").slice(-1);
    if (last % 2 === 0) return d ? keep : keep.replace(".", "");
    return (+(keep) + (v < 0 ? -1 : 1) * Math.pow(10, -d)).toFixed(d);
  }
  return v.toFixed(d);
}
const round = (v, d) => +fixed(v, d);

export function newState() {
  return { prev_warm: false, handed: false, handed_turn: null, scored: 0 };
}

// h: {to_system, upset, ...} or null for a turn too short to score. state is changed in place.
export function decide(h, nReprompts, state, p = P, turn = null) {
  const n = Math.trunc(+nReprompts || 0);
  if (h === null || h === undefined) return { action: "keep", why: "turn under one second, not scored", heat: null, agent_note: null };
  if (h.to_system < p.sys_lo) return { action: "ignore", why: "no speech to the system heard", heat: round(h.upset, 2), agent_note: agentNote("ignore", n, p) };
  const heat = h.upset;
  state.scored += 1;
  let action, why;
  if (heat >= p.hot) {
    action = "handoff"; why = `sounds upset now (${fixed(heat, 2)} of 4, line ${fixed(p.hot, 2)})`;
  } else if (heat >= p.warm && n >= p.strikes) {
    action = "handoff"; why = `sounds irritated (${fixed(heat, 2)}) and the system has re-asked ${n} times (line ${p.strikes})`;
  } else if (heat >= p.warm && state.prev_warm) {
    action = "handoff"; why = `sounds irritated on two scored turns running (${fixed(heat, 2)}, line ${fixed(p.warm, 2)})`;
  } else if (heat >= p.warm) {
    action = "watch"; why = `sounds irritated (${fixed(heat, 2)}); one more like this hands off`;
  } else {
    action = "keep"; why = `sounds calm (${fixed(heat, 2)})` + (n >= p.strikes ? `, although the system has re-asked ${n} times` : "");
  }
  state.prev_warm = heat >= p.warm;
  if (action === "handoff" && !state.handed) { state.handed = true; state.handed_turn = turn; }
  return { action, why, heat: round(heat, 2), agent_note: agentNote(action, n, p) };
}

// turns: rows of one call in order ({clip, turn, n_reprompts}). humeOf: clip -> signals (missing = not scored).
export function runCall(turns, p, humeOf) {
  const st = newState(), outs = [];
  for (const t of turns) outs.push({ ...decide(humeOf[t.clip] ?? null, t.n_reprompts, st, p, t.turn), clip: t.clip, turn: t.turn });
  const heats = outs.filter((o) => o.heat !== null && o.action !== "ignore").map((o) => o.heat).sort((a, b) => b - a);
  const top = heats.slice(0, 2);
  const top2 = top.length ? top.reduce((a, b) => a + b, 0) / top.length : 0.0;
  return { outs, summary: { handed: st.handed, handed_turn: st.handed_turn, scored: st.scored,
                            peak: heats.length ? heats[0] : null, queue_score: round(top2, 3) } };
}

// What a phone system can do without hearing the caller: hand off at N re-prompts.
export function runCounterRule(turns, N) {
  for (const t of turns) if ((t.n_reprompts || 0) >= N) return t.turn;
  return null;
}

// Hume's answers (the API response) in the shape the rule reads; same as caller.signals in Python.
export function humeToSignals(a) {
  const p = a.upset.probabilities;
  return { to_system: a.to_system.noul, upset: a.upset.score, upset_probs: [0, 1, 2, 3, 4].map((i) => p[String(i)] ?? 0),
           frustrated: a.frustrated.noul, raised: a.raised.noul, deliberate: a.deliberate.noul, tone: a.tone.probabilities };
}
