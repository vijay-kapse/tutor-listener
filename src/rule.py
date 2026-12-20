"""The business rule. One place, plain arithmetic, no model.

Hume gives the listener judgment. The phoneme scorer names the weak word. The waveform
and Hume's pace/pause answers pick the fix. App state decides when a coach steps in.
Thresholds live in rule.json, fitted on development speakers and then frozen.
"""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PARAMS = json.loads((ROOT / "rule.json").read_text()) if (ROOT / "rule.json").exists() else {}


def p_easy(understand_probs):
    """Share of listeners expected to answer 4 or 'Extremely' to 'How easy is this speech to understand?'"""
    return understand_probs[3] + understand_probs[4]


def decide(h, az=None, state=None, P=None):
    """h: Hume answers {noise, understand_probs, words_clear, p_slow, pause, monotone, understand, effort}
    az: optional {pron, worst_word, worst_word_acc}.  state: optional {attempt}.
    Returns {decision, fix, reasons[], coach, queue_score, flags[]}."""
    P = P or PARAMS
    az, state = az or {}, state or {}
    pe = p_easy(h["understand_probs"])
    reasons, flags = [], []

    # Self-check: "easy to understand" and "effort to follow" must point opposite ways.
    if h["understand"] >= 3.0 and h["effort"] >= 2.5:
        flags.append("inconsistent")
        reasons.append("the two opposite questions disagree on this clip")

    split = P["t_lo"] <= pe < P["t_pass"]
    if pe >= P["t_pass"] and h["words_clear"] >= P["w_pass"]:
        decision, fix = "pass", None
        reasons.insert(0, f"{pe:.0%} of listeners would find this easy to follow")
    elif h["noise"] >= P["noise_hi"]:
        decision, fix = "re-record", "noise"
        reasons.insert(0, "background noise is high enough to lower every other answer")
    else:
        decision = "repeat"
        if az.get("worst_word_acc") is not None and az["worst_word_acc"] < P["az_word_bad"]:
            fix = "word"
            reasons.insert(0, f"'{az['worst_word']}' scored {az['worst_word_acc']:.0f}")
        elif h["words_clear"] < P["w_lo"]:
            fix = "word"
            reasons.insert(0, f"only {h['words_clear']:.0%} of listeners would recognise every word")
        elif h["pause"] >= P["pause_hi"]:
            fix = "pause"
            reasons.insert(0, f"{h['pause']:.0%} of listeners hear a stop inside the sentence")
        elif h["p_slow"] >= P["slow_hi"]:
            fix = "pace"
            reasons.insert(0, f"{h['p_slow']:.0%} of listeners hear this as slow")
        elif h["monotone"] >= P["mono_hi"]:
            fix = "melody"
            reasons.insert(0, f"{h['monotone']:.0%} of listeners hear this as flat")
        else:
            fix = "listen"
            reasons.insert(0, f"{pe:.0%} of listeners would find this easy to follow")

    # A coach is scarce. Rank where a person adds most. (Revised 2026-12-20, see PREREG.md: the
    # first version compared each system to its own cut-off, so two borderline numbers on
    # opposite sides of their cut-offs outranked attempts where listeners would truly split.)
    # Both systems are put on one scale, the chance the attempt is good, and compared there.
    pH = _sig(P["calibration"][0] * pe + P["calibration"][1])
    pA = _sig(P["az_calibration"][0] * az["pron"] / 100 + P["az_calibration"][1]) if az.get("pron") is not None else None
    gap = (pA - pH) if pA is not None else 0.0
    if gap >= P["gap_hi"]:
        flags.append("scorer_passes_listeners_struggle")
        reasons.append(f"phoneme score {az['pron']:.0f} points to a good attempt, but only {pe:.0%} of listeners would find it easy")
    if gap <= -P["gap_hi"]:
        flags.append("scorer_fails_listeners_fine")
        reasons.append(f"phoneme score {az['pron']:.0f} points to a weak attempt, but {pe:.0%} of listeners would find it easy")
    if split:
        reasons.append(f"listeners would split ({pe:.0%} easy)")
    stuck = state.get("attempt", 1) >= P.get("stuck_after", 3) and decision != "pass"
    if stuck:
        flags.append("stuck")
        reasons.append(f"attempt {state['attempt']} on this sentence without a pass")
    coach = bool(split or stuck or "inconsistent" in flags or abs(gap) >= P["gap_hi"])
    q = 2.0 * abs(gap) + (1.0 - abs(2 * pH - 1)) + (1.0 if "inconsistent" in flags else 0.0) + (1.5 if stuck else 0.0)
    return {"decision": decision, "fix": fix, "p_easy": round(pe, 4), "split": split, "coach": coach,
            "queue_score": round(q, 3), "flags": flags, "reasons": reasons}


def _sig(x):
    return 1.0 / (1.0 + math.exp(-x))


FIX_TEXT = {
    "word": "Say the marked word again on its own, then the whole sentence.",
    "pause": "Read it once silently, then say it through without stopping.",
    "pace": "Same sentence, a little faster. Link the words.",
    "melody": "Pick the one word that matters most and lift it.",
    "listen": "Listen to the model once more and try again.",
    "noise": "Too much background noise to judge. Record again somewhere quieter.",
}
