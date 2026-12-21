"""Three short voice-chat excerpts for the "Other use cases" screen (served only to signed-in visitors).

Writes web/private/vc_audio/vc1..3.mp3 and web/private/cases_vc.json. Both are gitignored: they are
excerpts of other people's videos and must never be committed. No model is run; nothing here is a model output.
Run: .venv/bin/python -I src/build_cases_vc.py
"""
import json
import math
import subprocess
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
FFMPEG = "/Users/vkapse/.local/bin/ffmpeg"
ELKEY = Path("/Users/vkapse/.accent-coach/elevenlabs.key")
SCRIBE = ROOT / "cache" / "scribe_vc"          # Scribe replies keyed by source video id
OUT = ROOT / "web" / "private"
PEAKS_PER_S = 40

# (id, clip, window start, window end) in seconds inside the 14 s clip. Chosen by reading the word timings:
# vc014 "You did it on purpose ... You are a fucking tool" (words 4.2 to 11.3), vc021 the argument up to "Calm down"
# (5.8 to 12.6), vc001 "Zombie just slapped me ... I hate zombies. I hate them." (2.7 to 9.9).
CUTS = [("vc1", "vc014", 4.1, 11.3), ("vc2", "vc021", 5.8, 12.6), ("vc3", "vc001", 2.7, 9.9)]
# Group B = strangers being hostile to a player, group A = friends (PREREG.md Step 8). PREREG does not say the
# videos are titled as toxic, so the flag stays null.
# PREREG Step 8: group A = videos of friends playing together, group B = videos of strangers being hostile to a player.
TOXIC_TITLED = {"A": False, "B": True}


def load(p):
    return json.loads(Path(p).read_text())


def peaks(path):
    """Same as build_tutor_app_data.peaks: 40 bins a second, 0 to 99, per-clip max = 99, gentle curve."""
    pcm = subprocess.run([FFMPEG, "-loglevel", "error", "-i", str(path), "-ac", "1", "-ar", "8000", "-f", "s16le", "-"],
                         capture_output=True, check=True).stdout
    x = np.abs(np.frombuffer(pcm, dtype=np.int16).astype(np.float32))
    w = 8000 // PEAKS_PER_S
    n = max(1, int(math.ceil(len(x) / w)))
    x = np.pad(x, (0, n * w - len(x)))
    m = x.reshape(n, w).max(axis=1)
    top = max(1.0, float(np.percentile(m, 99.5)))
    return {"dur": round(len(pcm) / 2 / 8000, 3), "peaks": [int(v) for v in np.round(99 * np.clip(m / top, 0, 1) ** 0.7)]}


def scribe(video, clip):
    """Cached Scribe reply for the source video; if missing, transcribe the clip as tutor_timing.transcribe_one does."""
    cp = SCRIBE / f"{video}.json"
    if cp.exists():
        return load(cp), 0.0
    import requests
    k = ELKEY.read_text().strip()              # variable only; never printed or written
    audio = (ROOT / "data/voicechat/clips" / f"{clip}.wav").read_bytes()
    for attempt in range(5):
        r = requests.post("https://api.elevenlabs.io/v1/speech-to-text", headers={"xi-api-key": k},
                          data={"model_id": "scribe_v1", "language_code": "en", "timestamps_granularity": "word", "tag_audio_events": "true"},
                          files={"file": (f"{clip}.wav", audio, "audio/wav")}, timeout=300)
        if r.status_code == 200 and isinstance(r.json().get("words"), list):
            j = r.json()
            SCRIBE.mkdir(parents=True, exist_ok=True)
            (SCRIBE / f"{clip}.clip.json").write_text(json.dumps(j))
            return j, 0.0          # words are relative to the clip, not the video
        time.sleep(3 * (attempt + 1))
    raise SystemExit(f"no Scribe words for {clip}")


def main():
    man = {c["clip"]: c for c in load(ROOT / "results/private/vc_probe_manifest.json")["clips"]}
    lab = {j["clip"]: j for j in (json.loads(l) for l in (ROOT / "labels/raters/vijay.vc_probe.jsonl").read_text().splitlines() if l.strip())}
    adir = OUT / "vc_audio"
    adir.mkdir(parents=True, exist_ok=True)
    tmpd = ROOT / "cache" / "vc_cases"
    tmpd.mkdir(parents=True, exist_ok=True)
    clips = []
    for cid, clip, a, b in CUTS:
        m = man[clip]
        src = ROOT / "data/voicechat/clips" / f"{clip}.wav"
        dur = round(b - a, 3)
        wav = tmpd / f"{cid}.wav"
        subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-ss", str(a), "-t", str(dur), "-i", str(src), "-ac", "1", "-ar", "44100", str(wav)], check=True)
        fade = f"afade=t=in:d=0.01,afade=t=out:st={dur - 0.01}:d=0.01"
        subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-i", str(wav), "-af", fade, "-ac", "1", "-b:a", "64k", str(adir / f"{cid}.mp3")], check=True)
        j, off = scribe(m["video"], clip)
        base = m["start"] if off == 0.0 and (SCRIBE / f"{m['video']}.json").exists() else 0.0
        lo, hi = base + a, base + b
        words = [[w["text"].strip(), round(w["start"] - lo, 2), round(min(w["end"], hi) - lo, 2)] for w in j["words"]
                 if w.get("type") == "word" and lo - 0.02 <= w["start"] < hi - 0.05]
        pk = peaks(wav)
        kind = lab[clip]["kind"]
        clips.append({
            "id": cid, "audio": f"/api/clip?id={cid}", "dur": pk["dur"], "offset": [a, b], "words": words, "peaks": pk["peaks"],
            "transcript": " ".join(w[0] for w in words),
            "label": "joking" if kind == "joking" else "unsure",
            "label_text": "I heard: joking" if kind == "joking" else "I heard: could not tell",
            "moderator": bool(lab[clip]["moderator"]),
            "source_url": f"https://www.youtube.com/watch?v={m['video']}",
            "from_toxic_titled_video": TOXIC_TITLED.get(m["group"]),
        })
    note = ("Excerpts of public game voice-chat videos, shown only to signed-in visitors. The label is the owner's own, given blind. "
            "No model was run on these clips.")
    (OUT / "cases_vc.json").write_text(json.dumps({"note": note, "clips": clips}, separators=(",", ":")) + "\n")
    for c in clips:
        print(c["id"], c["offset"], c["dur"], c["transcript"])


if __name__ == "__main__":
    main()
