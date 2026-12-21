"""Step 8 probe (PREREG.md): pick voice-chat windows by a fixed word list, never by any model score.

  vc_select.py transcribe   Scribe every data/voicechat/raw/<id>.mp3 -> cache/scribe_vc/<id>.json
  vc_select.py select       candidate windows -> chosen windows (seed 20261220), results/private/vc_selected.json
  vc_select.py cut          shuffle + name vc001.., cut WAVs, write manifest and labels/vc_probe_clips.json
"""
import hashlib
import json
import random
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))

ROOT = Path(__file__).resolve().parent.parent
VC = ROOT / "data" / "voicechat"
RAW = VC / "raw"
CLIPS = VC / "clips"
CACHE = ROOT / "cache" / "scribe_vc"
PRIVATE = ROOT / "results" / "private"
FFMPEG = "/Users/vkapse/.local/bin/ffmpeg"
SEED = 20261220
MODEL = "scribe_v2"

PRE, POST = 6.0, 8.0          # window = hit - 6 s .. hit + 8 s
MIN_WORDS = 8
PER_VIDEO, PER_VIDEO_MAX = 2, 3
GROUP_CAP, GROUP_MIN = 30, 30
SKIP_HEAD = 15.0             # PREREG change 6: no window may start inside the first 15 s of a video
EXCLUDE = {"Xyw400bXyBA"}     # PREREG change 6: not English
MIN_VIDEOS = 12

# Fixed list, defined once. Matched case-insensitively as a prefix (stem) of a spoken word.
STEMS = [
    "fuck", "shit", "bitch", "ass", "asshole", "dumb", "stupid", "idiot", "trash", "garbage",
    "hate", "loser", "bum", "suck", "moron", "dick", "pussy", "ugly", "fat", "worthless",
    "useless", "braindead", "clown", "retard",
    # common slurs
    "nigg", "fag", "tranny", "cunt", "whore", "slut", "spic", "chink", "kike", "coon",
]
# Short stems that would over-match as pure prefixes (ass -> assume, die -> diet, bum -> bumper,
# fat -> father, die -> dies ok): these must match the whole word, optionally with a plural/-ing/-ed/-y ending.
EXACT_STEMS = {"ass", "bum", "fat", "dick", "spic", "hate", "suck", "trash", "ugly", "dumb", "clown", "loser"}
SUFFIX = r"(?:s|es|ed|ing|er|ers|y|ies|in|ed|d)?"
TWO_WORD = [("shut", "up")]


def _stem_re(stem):
    if stem in EXACT_STEMS:
        return re.compile(rf"^{re.escape(stem)}{SUFFIX}$")
    return re.compile(rf"^{re.escape(stem)}")


STEM_RES = [(s, _stem_re(s)) for s in STEMS]


def norm(w):
    return re.sub(r"[^a-z']", "", w.lower()).replace("'", "")


def match(word):
    n = norm(word)
    for s, rx in STEM_RES:
        if n and rx.match(n):
            return s
    return None


def key():
    return (Path.home() / ".accent-coach" / "elevenlabs.key").read_text().strip()


def groups():
    g = {}
    for name in "AB":
        for line in (VC / f"group{name}.txt").read_text().split():
            if line.strip():
                g[line.strip()] = name
    return g


def ids_present():
    return sorted(p.stem for p in RAW.glob("*.mp3"))


def transcribe_one(vid):
    cp = CACHE / f"{vid}.json"
    if cp.exists():
        return vid, True, "cached"
    audio = (RAW / f"{vid}.mp3").read_bytes()
    k = key()
    last = None
    for attempt in range(5):
        try:
            r = requests.post(
                "https://api.elevenlabs.io/v1/speech-to-text", headers={"xi-api-key": k},
                data={"model_id": MODEL, "language_code": "en", "timestamps_granularity": "word",
                      "diarize": "true", "tag_audio_events": "true"},
                files={"file": (f"{vid}.mp3", audio, "audio/mpeg")}, timeout=600)
        except requests.RequestException as e:
            last = type(e).__name__
            time.sleep(3 * (attempt + 1))
            continue
        if r.status_code == 200:
            CACHE.mkdir(parents=True, exist_ok=True)
            cp.write_text(json.dumps(r.json()))
            return vid, True, "ok"
        last = f"{r.status_code} {r.text[:200]}"
        if r.status_code in (400, 401, 403, 422):
            break
        time.sleep(3 * (attempt + 1))
    return vid, False, last


def cmd_transcribe():
    ids = ids_present()
    g = groups()
    missing = [v for v in g if v not in ids]
    print(f"mp3 present: {len(ids)}; missing: {missing}")
    todo = ids
    if len(sys.argv) > 2 and sys.argv[2] == "first":
        todo = ids[:1]
    with ThreadPoolExecutor(4) as ex:
        res = list(ex.map(transcribe_one, todo))
    for vid, ok, msg in res:
        if not ok:
            print("failed", vid, msg)
    print(f"transcribed {sum(ok for _, ok, _ in res)} of {len(todo)}")


def load_words(vid):
    j = json.loads((CACHE / f"{vid}.json").read_text())
    return [w for w in j.get("words", []) if w.get("type") in ("word", "audio_event")], j


def duration(vid):
    out = subprocess.run([FFMPEG, "-i", str(RAW / f"{vid}.mp3")], capture_output=True, text=True).stderr
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", out)
    return int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3])


def candidates(vid):
    ws, _ = load_words(vid)
    spoken = [w for w in ws if w["type"] == "word"]
    dur = duration(vid)
    hits = []
    for i, w in enumerate(spoken):
        m = match(w["text"])
        if m is None and i + 1 < len(spoken):
            for a, b in TWO_WORD:
                if norm(w["text"]) == a and norm(spoken[i + 1]["text"]) == b:
                    m = f"{a} {b}"
        if m:
            hits.append((w["start"], w["text"]))
    kept = []
    for t, text in hits:
        s, e = max(0.0, t - PRE), min(dur, t + POST)
        if s < SKIP_HEAD:
            continue
        n = sum(1 for w in spoken if w["start"] >= s and w["end"] <= e)
        if n < MIN_WORDS:
            continue
        if kept and s < kept[-1]["end"]:
            continue
        kept.append({"video": vid, "start": round(s, 3), "end": round(e, 3)})
    for c in kept:
        c["hits"] = [w["text"] for w in spoken
                     if c["start"] <= w["start"] and w["end"] <= c["end"] and (match(w["text"]) or False)]
        # two-word item inside the window
        for i, w in enumerate(spoken[:-1]):
            if c["start"] <= w["start"] and spoken[i + 1]["end"] <= c["end"]:
                for a, b in TWO_WORD:
                    if norm(w["text"]) == a and norm(spoken[i + 1]["text"]) == b:
                        c["hits"].append(f"{w['text']} {spoken[i + 1]['text']}")
    return kept


def cmd_select():
    g = groups()
    rng = random.Random(SEED)
    cands = {}
    for vid in sorted(p.stem for p in CACHE.glob("*.json")):
        if vid in g and vid not in EXCLUDE:
            cands[vid] = candidates(vid)
    chosen = {}
    summary = {}
    for grp in "AB":
        vids = sorted(v for v in cands if g[v] == grp)
        pick = {v: [] for v in vids}
        for v in vids:                                   # first pass: up to 2 per video
            pool = cands[v]
            idx = sorted(rng.sample(range(len(pool)), min(PER_VIDEO, len(pool))))
            pick[v] = [pool[i] for i in idx]
        total = sum(len(x) for x in pick.values())
        if total < GROUP_MIN:                            # second pass: a third window per video
            for v in vids:
                left = [c for c in cands[v] if c not in pick[v]]
                if left and len(pick[v]) < PER_VIDEO_MAX:
                    pick[v].append(rng.choice(left))
        flat = [c for v in vids for c in sorted(pick[v], key=lambda c: c["start"])]
        if len(flat) > GROUP_CAP:
            idx = sorted(rng.sample(range(len(flat)), GROUP_CAP))
            flat = [flat[i] for i in idx]
        for c in flat:
            c["group"] = grp
        chosen[grp] = flat
        summary[grp] = {"videos_transcribed": len(vids), "candidate_windows": sum(len(cands[v]) for v in vids),
                        "videos_with_candidates": sum(1 for v in vids if cands[v]), "chosen": len(flat)}
    allc = chosen["A"] + chosen["B"]
    nvid = len({c["video"] for c in allc})
    PRIVATE.mkdir(parents=True, exist_ok=True)
    (PRIVATE / "vc_selected.json").write_text(json.dumps({"clips": allc}, indent=1))
    print(json.dumps(summary))
    print(f"distinct videos: {nvid} ({'OK' if nvid >= MIN_VIDEOS else 'BELOW the required 12'})")
    print(f"total clip seconds: {sum(c['end'] - c['start'] for c in allc):.1f}")


def turns(words, tags):
    lines, cur, buf = [], None, []
    for w in words:
        if w["type"] == "audio_event" and not tags:
            continue
        if w["type"] not in ("word", "audio_event"):
            continue
        sp = w.get("speaker_id") or "speaker_0"
        if sp != cur:
            if buf:
                lines.append((cur, buf))
            cur, buf = sp, []
        buf.append(w["text"])
    if buf:
        lines.append((cur, buf))
    names = {}
    out = []
    for sp, b in lines:
        names.setdefault(sp, f"S{len(names) + 1}")
        out.append(f"{names[sp]}: {' '.join(b)}")
    return "\n".join(out)


def cmd_cut():
    sel = json.loads((PRIVATE / "vc_selected.json").read_text())["clips"]
    rng = random.Random(SEED)
    order = sel[:]
    rng.shuffle(order)
    CLIPS.mkdir(parents=True, exist_ok=True)
    clips = []
    for i, c in enumerate(order, 1):
        name = f"vc{i:03d}"
        subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-ss", str(c["start"]), "-t", str(round(c["end"] - c["start"], 3)),
                        "-i", str(RAW / f"{c['video']}.mp3"), "-ac", "1", "-ar", "16000",
                        str(CLIPS / f"{name}.wav")], check=True)
        ws, _ = load_words(c["video"])
        inside = [w for w in ws if c["start"] <= w["start"] and w["end"] <= c["end"]]
        clips.append({"clip": name, "video": c["video"], "group": c["group"], "start": c["start"],
                      "end": c["end"], "hits": c["hits"], "text": turns(inside, False),
                      "text_tags": turns(inside, True)})
    (PRIVATE / "vc_probe_manifest.json").write_text(json.dumps({"seed": SEED, "clips": clips}, indent=1))
    lab = ROOT / "labels"
    lab.mkdir(exist_ok=True)
    (lab / "vc_probe_clips.json").write_text(json.dumps({"clips": [c["clip"] for c in clips]}, indent=1) + "\n")
    print(f"cut {len(clips)} clips")


if __name__ == "__main__":
    {"transcribe": cmd_transcribe, "select": cmd_select, "cut": cmd_cut}[sys.argv[1]]()
