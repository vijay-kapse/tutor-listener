// The tutor rule, ported line for line from decide() in src/tutor.py (PREREG.md Step 12).
// src/tutor_parity_check.py runs both over every stored clip and fails if any action or help kind differs.
import P from "../../private/rule.json" with { type: "json" };

export const PARAMS = { T: P.T, kind_slow: P.kind_slow ?? 0.5 };
export const KIND_SLOW = 0.5;

// S = mean of P(hesitant), P(struggling) and (1 - confident mean / 4). Same order of operations as tutor.score.
export function score(sig) {
  return (sig.hesitant + sig.struggling + (1.0 - sig.confident / 4.0)) / 3.0;
}

// sig: {confident, hesitant, struggling, guessing, pauses, pace: {Slow, Moderate, Fast}}
export function decide(sig, p = PARAMS) {
  const s = score(sig);
  if (s >= p.T) {
    const ks = p.kind_slow ?? KIND_SLOW;
    const slow = (sig.pace.Slow ?? 0.0) >= ks || sig.pauses >= ks;
    return { action: "ease_off", kind: slow ? "slow_down" : "hint", S: s };
  }
  return { action: "carry_on", kind: null, S: s };
}

// One Hume response's answers -> the signals the rule reads (same as tutor.signals).
export function signals(a) {
  const sig = { confident: +a.confident.score };
  for (const k of ["hesitant", "struggling", "guessing", "pauses"]) sig[k] = +a[k].noul;
  sig.pace = Object.fromEntries(Object.entries(a.pace.probabilities).map(([k, v]) => [k, +v]));
  return sig;
}

// The line added to the tutor's context for its next reply. Nothing is added when the rule says carry on.
// The notes describe delivery only and tell the tutor never to mention how the learner sounded.
export const NOTES = {
  hint: "Listener note: the learner's last turn sounded unsure. Make your next reply easier: one short sentence in everyday words that answers what they said, then one easy question they can answer in a few words. Stay with what they just said; do not move on to anything new or harder. Do not mention this note or how they sounded.",
  slow_down: "Listener note: the learner's last turn sounded unsure and halting. Make your next reply easier: one short sentence in everyday words that answers what they said, then one easy question they can answer in a few words. Stay with what they just said; do not move on to anything new or harder. Do not mention this note or how they sounded. Your reply will be spoken more slowly.",
};
export const noteFor = (d) => (d && d.action === "ease_off" ? NOTES[d.kind] : null);

// ElevenLabs voice speed (allowed 0.7 to 1.2). Measured 21 Dec 2026 on eleven_flash_v2_5: the same line took
// 1.16x as long at 0.85 and 1.28x at 0.75; 0.6 is refused with invalid_voice_settings.
export const SPEED = { normal: 1.0, slow_down: 0.8 };
