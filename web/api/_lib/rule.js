// The business rule, ported line for line from src/rule.py. src/parity_check.py runs both on
// the same clips and fails if any decision differs.
import P from "../../private/rule.json" with { type: "json" };

export const PARAMS = P;
export const pEasy = (probs) => probs[3] + probs[4];
// Python formats ties to the even digit; do the same so both versions print identical reasons.
const rhe = (v) => { const f = Math.floor(v), d = v - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 === 0 ? f : f + 1; };
const pct = (x) => `${rhe(x * 100)}%`;

// h: {noise, understand_probs[5], understand, words_clear, p_slow, pause, monotone, effort}
// az: {pron, worst_word, worst_word_acc} or {}.  state: {attempt}
export function decide(h, az = {}, state = {}) {
  az = az || {};
  const pe = pEasy(h.understand_probs);
  const reasons = [], flags = [];
  const has = (v) => v !== null && v !== undefined;

  if (h.understand >= 3.0 && h.effort >= 2.5) {
    flags.push("inconsistent");
    reasons.push("the two opposite questions disagree on this clip");
  }
  const split = P.t_lo <= pe && pe < P.t_pass;
  let decision, fix;
  if (pe >= P.t_pass && h.words_clear >= P.w_pass) {
    decision = "pass"; fix = null;
    reasons.unshift(`${pct(pe)} of listeners would find this easy to follow`);
  } else if (h.noise >= P.noise_hi) {
    decision = "re-record"; fix = "noise";
    reasons.unshift("background noise is high enough to lower every other answer");
  } else {
    decision = "repeat";
    if (has(az.worst_word_acc) && az.worst_word_acc < P.az_word_bad) {
      fix = "word"; reasons.unshift(`'${az.worst_word}' scored ${rhe(az.worst_word_acc)}`);
    } else if (h.words_clear < P.w_lo) {
      fix = "word"; reasons.unshift(`only ${pct(h.words_clear)} of listeners would recognise every word`);
    } else if (h.pause >= P.pause_hi) {
      fix = "pause"; reasons.unshift(`${pct(h.pause)} of listeners hear a stop inside the sentence`);
    } else if (h.p_slow >= P.slow_hi) {
      fix = "pace"; reasons.unshift(`${pct(h.p_slow)} of listeners hear this as slow`);
    } else if (h.monotone >= P.mono_hi) {
      fix = "melody"; reasons.unshift(`${pct(h.monotone)} of listeners hear this as flat`);
    } else {
      fix = "listen"; reasons.unshift(`${pct(pe)} of listeners would find this easy to follow`);
    }
  }

  // Coach queue (revised 2026-12-20, see PREREG.md): both systems on one scale, the chance the attempt is good.
  const pH = sig(P.calibration[0] * pe + P.calibration[1]);
  const pA = has(az.pron) ? sig(P.az_calibration[0] * az.pron / 100 + P.az_calibration[1]) : null;
  const gap = pA !== null ? pA - pH : 0.0;
  if (gap >= P.gap_hi) {
    flags.push("scorer_passes_listeners_struggle");
    reasons.push(`phoneme score ${rhe(az.pron)} points to a good attempt, but only ${pct(pe)} of listeners would find it easy`);
  }
  if (gap <= -P.gap_hi) {
    flags.push("scorer_fails_listeners_fine");
    reasons.push(`phoneme score ${rhe(az.pron)} points to a weak attempt, but ${pct(pe)} of listeners would find it easy`);
  }
  if (split) reasons.push(`listeners would split (${pct(pe)} easy)`);
  const stuck = (state.attempt || 1) >= (P.stuck_after || 3) && decision !== "pass";
  if (stuck) { flags.push("stuck"); reasons.push(`attempt ${state.attempt} on this sentence without a pass`); }
  const coach = !!(split || stuck || flags.includes("inconsistent") || Math.abs(gap) >= P.gap_hi);
  const q = 2.0 * Math.abs(gap) + (1.0 - Math.abs(2 * pH - 1)) + (flags.includes("inconsistent") ? 1.0 : 0.0) + (stuck ? 1.5 : 0.0);
  return { decision, fix, fix_text: fix ? P.fix_text[fix] : null, p_easy: +pe.toFixed(4), split, coach,
           queue_score: +q.toFixed(3), flags, reasons };
}
const sig = (x) => 1 / (1 + Math.exp(-x));

// When the listener model does not answer in time, fall back to the phoneme score alone.
export function decideFallback(az) {
  if (!az || az.pron === null || az.pron === undefined)
    return { decision: "unscored", fix: null, fix_text: "We could not score this one. Try again.", flags: ["fallback"], reasons: ["no model answered in time"], queue_score: 0, coach: false, split: false, p_easy: null };
  const ok = az.pron >= P.az_pass && !(az.worst_word_acc < P.az_word_bad);
  return { decision: ok ? "pass" : "repeat", fix: ok ? null : "word", fix_text: ok ? null : P.fix_text.word, p_easy: null, split: false, coach: false,
           queue_score: 0, flags: ["fallback"],
           reasons: [`listener model unavailable: decided on the phoneme score (${rhe(az.pron)}) alone`] };
}

export function humeToSignals(a) {
  const u = a.understand.probabilities;
  return { noise: a.noise.noul, understand_probs: [0, 1, 2, 3, 4].map((i) => u[String(i)] || 0), understand: a.understand.score,
           words_clear: a.words_clear.noul, p_slow: (a.pace.probabilities || {}).Slow || 0, pause: a.pause.noul,
           monotone: a.monotone.noul, effort: a.effort.score };
}
