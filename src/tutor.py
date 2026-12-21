"""The language-tutor question set TUTOR_V1 and the ease-off rule (PREREG.md Step 12). No network use here.

TUTOR_V1 = the first six Step 9 questions (src/duo_score.QUESTIONS), same wording and order. The seventh, "frustrated",
is not part of the product. No script is given, as in a live call.

  signals(resp)      one Hume response -> {"confident", "hesitant", "struggling", "guessing", "pauses", "pace": {...}}
  score(sig)         S = mean of P(hesitant), P(struggling) and (1 - confident mean / 4); higher = more struggling
  decide(sig, rule)  EASE OFF when S >= T, else CARRY ON. The kind of help changes no decision:
                     "slow_down" when P(Slow) or P(pauses) is 0.5 or more, otherwise "hint" (simpler words or a hint).
                     kind is None when the action is carry_on.
"""
import sys
from collections import OrderedDict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import duo_score as DS  # noqa: E402

CONTEXT = DS.CONTEXT
TUTOR_V1 = OrderedDict(list(DS.QUESTIONS.items())[:6])
assert list(TUTOR_V1) == ["confident", "hesitant", "struggling", "guessing", "pauses", "pace"]
assert all(TUTOR_V1[k] == DS.QUESTIONS[k] for k in TUTOR_V1)
assert CONTEXT == "A language learner speaking English to a tutor app."
YESNO = ["hesitant", "struggling", "guessing", "pauses"]
KIND_SLOW = 0.5


def signals(resp):
    """From a hume.ask() response (or its "answers" block). Reads only the six TUTOR_V1 answers."""
    a = resp["answers"] if "answers" in resp else resp
    sig = {"confident": float(a["confident"]["score"])}
    for k in YESNO:
        sig[k] = float(a[k]["noul"])
    sig["pace"] = {k: float(v) for k, v in a["pace"]["probabilities"].items()}
    return sig


def score(sig):
    return (sig["hesitant"] + sig["struggling"] + (1.0 - sig["confident"] / 4.0)) / 3.0


def decide(sig, rule):
    s = score(sig)
    if s >= rule["T"]:
        slow = sig["pace"].get("Slow", 0.0) >= rule.get("kind_slow", KIND_SLOW) or sig["pauses"] >= rule.get("kind_slow", KIND_SLOW)
        return {"action": "ease_off", "kind": "slow_down" if slow else "hint", "S": s}
    return {"action": "carry_on", "kind": None, "S": s}
