"""Step 9 probe (PREREG.md): choose 60 speechocean762 clips by a fixed rule, never by any model score.

  duo_select.py select       fixed rule (seed 20261221) -> 60 clips named duo001..duo060 in shuffled order,
                             WAVs copied to data/duo/clips/, labels/duo_probe_clips.json (ids only),
                             results/private/duo_selected.json (private: band and expert scores)
  duo_select.py transcribe   Scribe every clip (word timestamps, audio events, en) -> cache/scribe_duo/<clip>.json,
                             then write results/private/duo_probe_manifest.json

Rule as fixed in PREREG Step 9 and how each ambiguity is resolved (printed by `select` too):
  eligible = age >= 18 and 4 <= dur <= 15 (both ends inclusive), in data/index.json order;
  the eligible pool is shuffled ONCE with random.Random(20261221); for each band the pool is stable-sorted
  by the band key and walked in order, taking a clip unless it is already chosen or its speaker already has 2
  clips in the whole selection. Bands are filled in the order low, mid, high (the order Step 9 lists them).
  Keys: low = fluency_mean ascending; mid = |fluency_mean - median| ascending, the median being that of the whole
  eligible pool, computed once before anything is chosen; high = fluency_mean descending.
  The 60 chosen (low, mid, high order) are then shuffled with the same generator, continuing its state.
"""
import json
import random
import re
import shutil
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from statistics import median

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))

ROOT = Path(__file__).resolve().parent.parent
INDEX = ROOT / "data" / "index.json"
CLIPS = ROOT / "data" / "duo" / "clips"
CACHE = ROOT / "cache" / "scribe_duo"
PRIVATE = ROOT / "results" / "private"
SELECTED = PRIVATE / "duo_selected.json"
MANIFEST = PRIVATE / "duo_probe_manifest.json"
CLIPS_JSON = ROOT / "labels" / "duo_probe_clips.json"
KEYFILE = Path.home() / ".accent-coach" / "elevenlabs.key"
SEED = 20261221
MODEL = "scribe_v2"

MIN_AGE, MIN_DUR, MAX_DUR = 18, 4.0, 15.0
PER_BAND, PER_SPK = 20, 2
BANDS = ("low", "mid", "high")
FILLERS = {"um", "uh", "er", "erm", "hmm", "ah"}

# Every field of a manifest row, in order. duo_score.py imports this and the writers below.
MANIFEST_FIELDS = ("clip", "utt", "spk", "band", "dur", "fluency_mean", "fluency", "script", "text", "text_timed",
                   "wps", "longest_gap", "gap_share", "fillers")


def fluency_list(row):
    f = row["fluency"]
    if isinstance(f, str):
        f = json.loads(f)
    return [float(x) for x in f]


def eligible(rows):
    return [r for r in rows if r["age"] >= MIN_AGE and MIN_DUR <= r["dur"] <= MAX_DUR]


def choose(rows, seed=SEED):
    """Return (list of (row, band) in final shuffled order, info dict)."""
    rng = random.Random(seed)
    pool = eligible(rows)
    rng.shuffle(pool)                                   # the single shuffle of the pool
    med = median(r["fluency_mean"] for r in pool)
    keys = {"low": lambda r: r["fluency_mean"],
            "mid": lambda r: abs(r["fluency_mean"] - med),
            "high": lambda r: -r["fluency_mean"]}
    chosen, taken, per_spk = [], set(), {}
    for band in BANDS:
        n = 0
        for r in sorted(pool, key=keys[band]):          # sorted() is stable: ties keep the shuffled order
            if n == PER_BAND:
                break
            if r["utt"] in taken or per_spk.get(r["spk"], 0) >= PER_SPK:
                continue
            chosen.append((r, band))
            taken.add(r["utt"])
            per_spk[r["spk"]] = per_spk.get(r["spk"], 0) + 1
            n += 1
        if n < PER_BAND:
            raise RuntimeError(f"band {band}: only {n} clips available")
    rng.shuffle(chosen)                                 # clip number says nothing about band
    return chosen, {"pool": len(pool), "pool_speakers": len({r["spk"] for r in pool}), "median": med}


def manifest_row(clip, row, band, scribe_words):
    """One manifest row. `scribe_words` = the Scribe `words` list. Pure function of its inputs."""
    spoken = sorted((w for w in scribe_words if w.get("type") == "word"), key=lambda w: (w["start"], w["end"]))
    dur = float(row["dur"])
    toks = [re.sub(r"[^a-z]", "", w["text"].lower()) for w in spoken]
    gaps = [max(0.0, spoken[i + 1]["start"] - spoken[i]["end"]) for i in range(len(spoken) - 1)]
    fill = 0
    for i, t in enumerate(toks):
        if t in FILLERS:
            fill += 1
        elif i > 0 and t and t == toks[i - 1]:          # immediately repeated word (a filler is never double counted)
            fill += 1
    return {
        "clip": clip, "utt": row["utt"], "spk": row["spk"], "band": band, "dur": dur,
        "fluency_mean": float(row["fluency_mean"]), "fluency": fluency_list(row), "script": row["text"],
        "text": " ".join(w["text"] for w in spoken),
        "text_timed": " ".join(f"{w['text']}[{w['start']:.1f}]" for w in spoken),
        "wps": round(len(spoken) / dur, 4),
        "longest_gap": round(max(gaps), 3) if gaps else 0.0,
        "gap_share": round(sum(gaps) / dur, 4),
        "fillers": fill,
    }


def write_manifest(path, rows):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps({"seed": SEED, "clips": list(rows)}, indent=1))


def write_clip_list(path, ids):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps({"clips": list(ids)}, indent=1) + "\n")


def cmd_select():
    rows = json.loads(INDEX.read_text())
    chosen, info = choose(rows)
    CLIPS.mkdir(parents=True, exist_ok=True)
    out = []
    for i, (r, band) in enumerate(chosen, 1):
        name = f"duo{i:03d}"
        shutil.copyfile(ROOT / r["wav"], CLIPS / f"{name}.wav")
        out.append({"clip": name, "utt": r["utt"], "spk": r["spk"], "band": band, "dur": r["dur"],
                    "fluency_mean": r["fluency_mean"], "fluency": fluency_list(r), "script": r["text"]})
    PRIVATE.mkdir(parents=True, exist_ok=True)
    SELECTED.write_text(json.dumps({"seed": SEED, "clips": out}, indent=1))
    write_clip_list(CLIPS_JSON, [c["clip"] for c in out])
    print(f"eligible pool: {info['pool']} clips from {info['pool_speakers']} speakers; pool median fluency_mean {info['median']}")
    for b in BANDS:
        v = [c["fluency_mean"] for c in out if c["band"] == b]
        print(f"band {b}: {len(v)} clips, fluency_mean {min(v)} to {max(v)}")
    print(f"speakers: {len({c['spk'] for c in out})}; max clips per speaker "
          f"{max(sum(1 for c in out if c['spk'] == s) for s in {c['spk'] for c in out})}; "
          f"total clip seconds {sum(c['dur'] for c in out):.1f}")
    print("Resolved: age >= 18 and 4 <= dur <= 15 inclusive; median taken over the whole eligible pool before choosing; "
          "bands filled low, mid, high; a clip taken in an earlier band is not available to a later one; "
          "pool shuffled once, each band stable-sorted by its key and walked in order skipping speakers already at 2 "
          "(counted over all bands); the 60 then shuffled with the same generator and numbered.")


def key():
    return KEYFILE.read_text().strip()


def transcribe_one(name):
    cp = CACHE / f"{name}.json"
    if cp.exists():
        return name, True, "cached"
    audio = (CLIPS / f"{name}.wav").read_bytes()
    k = key()
    last = None
    for attempt in range(5):
        try:
            r = requests.post(
                "https://api.elevenlabs.io/v1/speech-to-text", headers={"xi-api-key": k},
                data={"model_id": MODEL, "language_code": "en", "timestamps_granularity": "word",
                      "tag_audio_events": "true"},
                files={"file": (f"{name}.wav", audio, "audio/wav")}, timeout=300)
        except requests.RequestException as e:
            last = type(e).__name__
            time.sleep(3 * (attempt + 1))
            continue
        if r.status_code == 200:
            CACHE.mkdir(parents=True, exist_ok=True)
            cp.write_text(json.dumps(r.json()))
            return name, True, "ok"
        last = f"{r.status_code} {r.text[:200]}"
        if r.status_code in (400, 401, 403, 422):
            break
        time.sleep(3 * (attempt + 1))
    return name, False, last


def cmd_transcribe():
    sel = json.loads(SELECTED.read_text())["clips"]
    with ThreadPoolExecutor(4) as ex:
        res = list(ex.map(transcribe_one, [c["clip"] for c in sel]))
    bad = [(n, m) for n, ok, m in res if not ok]
    for n, m in bad:
        print("failed", n, m)
    if bad:
        sys.exit(f"{len(bad)} clips not transcribed; manifest not written")
    rows = []
    for c in sel:
        j = json.loads((CACHE / f"{c['clip']}.json").read_text())
        rows.append(manifest_row(c["clip"], {"utt": c["utt"], "spk": c["spk"], "dur": c["dur"], "fluency_mean": c["fluency_mean"],
                                             "fluency": c["fluency"], "text": c["script"]}, c["band"], j.get("words", [])))
    write_manifest(MANIFEST, rows)
    empty = sum(1 for r in rows if not r["text"])
    print(f"transcribed {len(rows)} clips ({sum(ok and m == 'ok' for _, ok, m in res)} new calls); empty transcripts {empty}; manifest {MANIFEST}")


if __name__ == "__main__":
    {"select": cmd_select, "transcribe": cmd_transcribe}[sys.argv[1]]()
