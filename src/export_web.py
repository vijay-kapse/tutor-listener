"""Copy the frozen question set and rule thresholds into the web app, so the app and the
analysis can never run different versions. Run after any dated change recorded in PREREG.md."""
import json
import sys
import wave

import numpy as np
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller
import caller_rule as cr

ROOT = Path(__file__).resolve().parent.parent
out = ROOT / "web" / "private"
out.mkdir(parents=True, exist_ok=True)

ACTIONS = {
    "keep": "Stay with the phone agent.",
    "watch": "Stay with the phone agent for now. One more irritated-sounding turn hands the caller to a person.",
    "handoff": "Hand the caller to a person now.",
    "ignore": "No speech to the phone system was heard, so this turn does not count.",
}
# PREREG step 5: $13.50 for a contact handled by a person against $1.84 self-service gives about $11.66 for a
# needless hand-off; a missed upset caller is priced at 5 of those, about $58. The buyer's own numbers replace these.
COST = {"person_contact_usd": 13.50, "self_service_usd": 1.84, "needless_handoff_usd": 11.66, "missed_caller_usd": 58.0,
        "source": "PREREG.md, step 5. Assumptions, not measurements."}

# CALLER_V2 (PREREG step 6): the six CALLER_V1 questions in the same order, then four about distress. The app sends and shows this one set.
(out / "questions.json").write_text(json.dumps({"set": "CALLER_V2", "questions": caller.CALLER_V2, "context": caller.CONTEXT}, indent=1))
rule = json.loads((ROOT / "caller_rule.json").read_text())
(out / "rule.json").write_text(json.dumps({**rule, "actions": ACTIONS, "agent_notes": cr.AGENT_NOTES, "distress_notes": cr.DISTRESS_NOTES, "cost": COST}, indent=1))
print("exported", sorted(p.name for p in out.glob("*.json")))

# Waveform peaks for every served clip: 64 bars, each the loudest sample in its slice, scaled so the loudest bar is 100.
# Run last (after build_caller_app_data.py, build_cremad_samples.py and caller_clean_audio.py apply), so the peaks match
# the files actually served.
N_PEAKS = 64
audio = ROOT / "web" / "public" / "audio"
peaks = {}
for f in sorted(audio.glob("*.wav")):
    with wave.open(str(f)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").astype(float)
        if w.getnchannels() > 1:
            x = x.reshape(-1, w.getnchannels()).mean(axis=1)
    if not len(x):
        continue
    sl = np.array_split(np.abs(x), N_PEAKS)
    v = np.array([s.max() if len(s) else 0.0 for s in sl])
    top = v.max() or 1.0
    peaks[f"/audio/{f.name}"] = [int(round(100 * (y / top) ** 0.8)) for y in v]
(out / "peaks.json").write_text(json.dumps(peaks, separators=(",", ":")))
print("peaks for", len(peaks), "clips")
