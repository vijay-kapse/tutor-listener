"""Copy the frozen question set and rule thresholds into the web app, so the app and the
analysis can never run different versions. Run after any dated change recorded in PREREG.md."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import questions
import rule

ROOT = Path(__file__).resolve().parent.parent
out = ROOT / "web" / "private"
out.mkdir(parents=True, exist_ok=True)
(out / "questions.json").write_text(json.dumps({"set": "V1", "questions": questions.V1,
                                                "speaker_line": "Speaker: An adult practising spoken English by reading the script aloud."}, indent=1))
(out / "rule.json").write_text(json.dumps({**rule.PARAMS, "fix_text": rule.FIX_TEXT}, indent=1))
print("exported", [p.name for p in out.glob("*.json")])
