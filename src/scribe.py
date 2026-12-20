"""Modern transcript of a clip with ElevenLabs Scribe (used after the Azure free quota ran out on
20 December 2026). One engine for every caller clip, so the transcript judge sees the same kind
of text everywhere. Audio-event tags such as (sighs) are left on: that is the most a transcript
can carry.

  scribe.py dev|test     writes results/private/caller_<split>_scribe.json  {clip: text}
"""
import hashlib
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402

ROOT = caller.ROOT
CACHE = ROOT / "cache" / "scribe"
MODEL = "scribe_v2"
_key = None


def key():
    global _key
    if _key is None:
        _key = (Path.home() / ".accent-coach" / "elevenlabs.key").read_text().strip()
    return _key


def transcribe(wav_path):
    audio = Path(wav_path).read_bytes()
    cp = CACHE / (hashlib.sha256(MODEL.encode() + audio).hexdigest()[:32] + ".json")
    if cp.exists():
        return json.loads(cp.read_text())
    last = None
    for attempt in range(5):
        r = requests.post("https://api.elevenlabs.io/v1/speech-to-text", headers={"xi-api-key": key()},
                          data={"model_id": MODEL, "language_code": "en"},
                          files={"file": ("clip.wav", audio, "audio/wav")}, timeout=90)
        if r.status_code == 200:
            j = r.json()
            out = {"text": j.get("text", "").strip(), "language_probability": j.get("language_probability")}
            CACHE.mkdir(parents=True, exist_ok=True)
            cp.write_text(json.dumps(out))
            return out
        last = f"{r.status_code} {r.text[:120]}"
        time.sleep(2 * (attempt + 1))
    raise RuntimeError("scribe failed: " + last)


def main():
    split = sys.argv[1]
    if split == "test" and not (ROOT / "caller_rule.json").exists():
        sys.exit("test calls stay untouched until caller_rule.json is frozen and committed")
    rows = [r for r in caller.adults() if r["split"] == split and r["emotion"] and r["dur"] >= 1.0]

    def one(r):
        try:
            return r["clip"], transcribe(caller.wav16(r))["text"]
        except Exception as e:
            return r["clip"], None if print("failed", r["clip"], str(e)[:100]) is None else None
    with ThreadPoolExecutor(4) as ex:
        out = dict(ex.map(one, rows))
    (ROOT / "results" / "private" / f"caller_{split}_scribe.json").write_text(json.dumps(out))
    print(f"{split}: {sum(v is not None for v in out.values())} of {len(rows)} transcribed")


if __name__ == "__main__":
    main()
