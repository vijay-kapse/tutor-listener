"""Four stored acted-recording samples for the app's Upload tab (CREMA-D, ODbL). Reads results only; no outside call.

  build_cremad_samples.py

Chosen by rule from DEVELOPMENT actors, telephone version, answers already stored in results/private/distress_dev.json:
  two DISTRESSED clips with the highest k = max(P(frightened), P(tearful)); one CALM and one ANGRY clip, each the
  one whose sha1(clip id) sorts first in its group (the same device the clip selection used; nothing picked by hand).
Writes web/private/cremad_samples.json (gitignored with the other generated app data) and copies the four telephone-quality
WAVs to web/public/audio/cremad_<clip>.wav. Does not touch the other audio files, so it is safe to run after
build_caller_app_data.py and caller_clean_audio.py. The app appends these to its sample list.
"""
import hashlib
import json
import shutil
import sys
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402
import caller_rule as cr  # noqa: E402

ROOT = caller.ROOT
AUDIO = ROOT / "web" / "public" / "audio"
# CREMA-D's twelve sentences, by the code in the clip name (from the dataset's documentation).
SENTENCES = {"IEO": "It's eleven o'clock", "TIE": "That is exactly what happened", "IOM": "I'm on my way to the meeting",
             "IWW": "I wonder what this is about", "TAI": "The airplane is almost full", "MTI": "Maybe tomorrow it will be cold",
             "IWL": "I would like a new alarm clock", "ITH": "I think I have a doctor's appointment", "DFA": "Don't forget a jacket",
             "ITS": "I think I've seen this before", "TSI": "The surface is slick", "WSI": "We'll stop in a couple of minutes"}
LABELS = {"DISTRESSED": "Acted recording (CREMA-D), sounds distressed", "CALM": "Acted recording (CREMA-D), calm",
          "ANGRY": "Acted recording (CREMA-D), angry"}


def main():
    P = json.loads((ROOT / "caller_rule.json").read_text())
    res = json.loads((ROOT / "results" / "private" / "distress_dev.json").read_text())
    clips = [c for c in json.loads((ROOT / "labels" / "distress_clips.json").read_text())["clips"] if c["split"] == "dev" and c["clip"] in res and "tel" in res[c["clip"]]]
    kk = lambda c: max(res[c["clip"]]["tel"]["frightened"], res[c["clip"]]["tel"]["tearful"])
    sha = lambda c: hashlib.sha1(c["clip"].encode()).hexdigest()
    pick = (sorted([c for c in clips if c["group"] == "DISTRESSED"], key=lambda c: (-kk(c), c["clip"]))[:2]
            + sorted([c for c in clips if c["group"] == "CALM"], key=sha)[:1]
            + sorted([c for c in clips if c["group"] == "ANGRY"], key=sha)[:1])
    AUDIO.mkdir(parents=True, exist_ok=True)
    out = []
    for c in pick:
        h = res[c["clip"]]["tel"]
        src = ROOT / "data" / "cremad" / "tel" / f"{c['clip']}.wav"
        with wave.open(str(src)) as w:
            assert w.getsampwidth() == 2 and w.getcomptype() == "NONE"
        dst = AUDIO / f"cremad_{c['clip']}.wav"
        shutil.copyfile(src, dst)
        o = cr.decide2(h, 0, cr.new_state2(), P, turn=0)
        out.append({"kind": "acted_" + c["group"].lower(), "acted": True, "label": LABELS[c["group"]], "clip": c["clip"], "audio": f"/audio/cremad_{c['clip']}.wav",
                    "dur": round(c["dur"], 2), "prompt": "", "transcript": None, "sentence": SENTENCES.get(c["clip"].split("_")[1]), "h": h, "n_reprompts": 0, "prev_irritated": False,
                    "decision": {k: o[k] for k in ("action", "why", "heat", "agent_note", "route", "priority", "kind_heat")},
                    "tokens": h["tokens"], "latency_ms": round(h["latency"] * 1000)})
        print(c["group"], c["clip"], "k", round(max(h["frightened"], h["tearful"]), 2), "->", o["action"], o["route"], "|", o["why"])
    (ROOT / "web" / "private" / "cremad_samples.json").write_text(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
