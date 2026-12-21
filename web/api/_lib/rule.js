// The hand-off rule, ported line for line from src/caller_rule.py. src/caller_parity_check.py runs both
// on every call of a split and fails if any action or reason differs.
import P from "../../private/rule.json" with { type: "json" };

export const PARAMS = P;
export const ACTIONS = ["keep", "watch", "handoff", "ignore"];

// The one line injected into the AI phone agent's context for its next reply (null = nothing is injected).
// {n} is the re-prompt count. Same texts as AGENT_NOTES in src/caller_rule.py; caller_parity_check.py compares them.
export const AGENT_NOTES = {
  keep_reasked: "The caller still sounds calm after {n} re-asks. Stay with them, and change approach: offer two choices or ask for one detail at a time.",
  watch: "The caller is starting to sound irritated. Do not offer a transfer and do not mention how they sound. Stop re-asking: confirm what you already have in one sentence and take the next step yourself.",
  handoff: "The caller sounds upset. Stop the task now. Do not ask whether they want a person. Say in one sentence that you are bringing a person onto the line and that the person will already have what was collected.",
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

// ---- The second route (PREREG step 6, change 4): a caller who sounds frightened or tearful.
// Ported from decide2 in src/caller_rule.py. Without h.frightened and h.tearful it returns decide()'s decision.
export const DISTRESS_NOTES = {
  handoff: "The caller sounds distressed. Stop the task now. Do not ask. Tell them calmly that a person is coming onto the line right away and will already have the details.",
  watch: "The caller is starting to sound distressed. Slow down, use short calm sentences, confirm what you already have, and take the next step yourself.",
};

export function newState2() {
  return { ...newState(), d_run: 0 };
}

export function decide2(h, nReprompts, state, p = P, turn = null) {
  const out = { ...decide(h, nReprompts, state, p, turn) };
  const anger = out.action === "watch" || out.action === "handoff";
  out.route = anger ? "anger" : null; out.priority = false; out.kind_heat = null;
  if (h === null || h === undefined || h.frightened === undefined || h.tearful === undefined) return out;
  if (h.to_system < p.sys_lo) { state.d_run = 0; return out; }
  const k = Math.max(h.frightened, h.tearful);
  out.kind_heat = round(k, 2);
  const run = k >= p.distress_watch ? (state.d_run || 0) + 1 : 0;
  state.d_run = run;
  let action, why;
  if (k >= p.distress_line) {
    action = "handoff"; why = `sounds frightened or tearful now (${fixed(k, 2)}, line ${fixed(p.distress_line, 2)})`;
  } else if (run >= 2) {
    action = "handoff"; why = `sounds frightened or tearful, two scored turns running (${fixed(k, 2)}, line ${fixed(p.distress_watch, 2)})`;
  } else if (run === 1) {
    action = "watch"; why = `sounds frightened or tearful (${fixed(k, 2)}); one more like this hands off`;
  } else return out;
  if (action === "watch" && out.action === "handoff") return out;
  Object.assign(out, { action, why, agent_note: DISTRESS_NOTES[action], route: anger ? "both" : "distress", priority: action === "handoff" });
  if (action === "handoff" && !state.handed) { state.handed = true; state.handed_turn = turn; }
  return out;
}

export function runCall2(turns, p, humeOf) {
  const st = newState2(), outs = [];
  for (const t of turns) outs.push({ ...decide2(humeOf[t.clip] ?? null, t.n_reprompts, st, p, t.turn), clip: t.clip, turn: t.turn });
  const heats = outs.filter((o) => o.heat !== null && o.action !== "ignore").map((o) => o.heat).sort((a, b) => b - a);
  const top = heats.slice(0, 2);
  const top2 = top.length ? top.reduce((a, b) => a + b, 0) / top.length : 0.0;
  return { outs, summary: { handed: st.handed, handed_turn: st.handed_turn, scored: st.scored,
                            peak: heats.length ? heats[0] : null, queue_score: round(top2, 3), priority: outs.some((o) => o.priority) } };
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
           frustrated: a.frustrated.noul, raised: a.raised.noul, deliberate: a.deliberate.noul, tone: a.tone.probabilities,
           ...(a.frightened && a.tearful ? { distressed: a.distressed?.score ?? null,
             distressed_probs: [0, 1, 2, 3, 4].map((i) => a.distressed?.probabilities?.[String(i)] ?? 0), tearful: a.tearful.noul, frightened: a.frightened.noul, urgent: a.urgent?.noul ?? null } : {}) };
}
