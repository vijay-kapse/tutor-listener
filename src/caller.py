"""Question set and shared helpers for the caller hand-off use case (real phone callers)."""
import json
import subprocess
from collections import OrderedDict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FFMPEG = "/Users/vkapse/.local/bin/ffmpeg"
INDEX = ROOT / "data" / "lego_index.json"
CLIPS16 = ROOT / "data" / "lego16"      # 16 kHz copies for the speech-to-text service

# Order is part of the request. No question asks what the caller feels inside; each asks
# what a listener would hear, and the caller is a customer, not an employee (Hume terms 4.2(m)).
CALLER_V1 = OrderedDict([
    ("to_system", {
        "type": "noul",
        "instructions": "Is the speaker talking to the phone system?",
        "criteria": {"true": "The speaker is giving an answer or a request to the phone system.",
                     "false": "There is no speech, only background sound, or the speaker is talking to someone else."},
    }),
    ("upset", {
        "type": "score",
        "instructions": "How upset does the speaker sound?",
        "criteria": ["Not at all", "2", "3", "4", "Extremely"],
    }),
    ("frustrated", {"type": "noul", "instructions": "Does the speaker sound frustrated or angry?"}),
    ("raised", {"type": "noul", "instructions": "Is the speaker raising their voice?"}),
    ("deliberate", {
        "type": "noul",
        "instructions": "Is the speaker saying the words slowly and deliberately, as if repeating them for someone who did not understand?",
    }),
    ("tone", {
        "type": "choice",
        "instructions": "Which best describes how the speaker sounds?",
        "criteria": [{"name": "Calm"}, {"name": "Irritated"}, {"name": "Angry"}, {"name": "Unsure"}],
    }),
])
CONTEXT = "Speaker: A caller talking to an automated bus information phone line."


def index():
    return json.loads(INDEX.read_text())


def adults(rows=None):
    return [r for r in (rows or index()) if r["age"] == "adult"]


def wav16(row):
    """A 16 kHz copy of the clip (the speech-to-text endpoint expects 16 kHz)."""
    dst = CLIPS16 / (row["clip"] + ".wav")
    if not dst.exists():
        CLIPS16.mkdir(parents=True, exist_ok=True)
        subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(ROOT / row["wav"]), "-ar", "16000", "-ac", "1", str(dst)], check=True)
    return dst


def signals(resp):
    a = resp["answers"]
    p = a["upset"]["probabilities"]
    return {"to_system": a["to_system"]["noul"], "upset": a["upset"]["score"],
            "upset_probs": [p[str(i)] for i in range(5)], "frustrated": a["frustrated"]["noul"],
            "raised": a["raised"]["noul"], "deliberate": a["deliberate"]["noul"],
            "tone": a["tone"]["probabilities"], "tokens": resp["received"]["input_tokens"],
            "latency": resp["_meta"]["latency_s"]}


# ---- Question set V2 (PREREG step 6): the six V1 questions unchanged, then four about distress.
CALLER_V2 = OrderedDict(list(CALLER_V1.items()) + [
    ("distressed", {
        "type": "score",
        "instructions": "How distressed does the speaker sound?",
        "criteria": ["Not at all", "2", "3", "4", "Extremely"],
    }),
    ("tearful", {"type": "noul", "instructions": "Does the speaker sound tearful or close to crying?"}),
    ("frightened", {"type": "noul", "instructions": "Does the speaker sound frightened?"}),
    ("urgent", {"type": "noul", "instructions": "Does the speaker sound like they urgently need help?"}),
])
CONTEXT_HELPLINE = "Speaker: A caller talking to an automated customer helpline."


def signals2(resp):
    s = signals(resp)
    a = resp["answers"]
    p = a["distressed"]["probabilities"]
    s.update({"distressed": a["distressed"]["score"], "distressed_probs": [p[str(i)] for i in range(5)],
              "tearful": a["tearful"]["noul"], "frightened": a["frightened"]["noul"], "urgent": a["urgent"]["noul"]})
    return s
