"""Choose and fetch the CREMA-D clips for the distress route (PREREG step 6). Downloads only; no Hume call.

  distress_select.py            download votes (once), choose clips, fetch the WAVs, make telephone copies,
                                write labels/distress_clips.json

CREMA-D: finishedResponses.csv is documented in its README as "the final emotional Responses ... with repeated
and practice responses removed, used to tabulate the votes". queryType 1 = voice only; respEmo = the emotion the
listener chose (A anger, D disgust, F fear, H happy, N neutral, S sad); clipName = the clip (ACTOR_SENTENCE_EMO_LEVEL).
One (listener, clip) pair still appears twice in that file; the first row (lowest pos) is kept.

Everything is chosen by rule from listener votes and hashes. Nothing is picked by hand. Downloads live under
data/cremad/ only and are only read as audio / csv, never executed. CREMA-D is ODbL.
"""
import csv
import hashlib
import json
import subprocess
import sys
import time
import wave
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
ROOT = Path(__file__).resolve().parent.parent
D = ROOT / "data" / "cremad"
WAV, TEL = D / "wav", D / "tel"
FFMPEG = "/Users/vkapse/.local/bin/ffmpeg"
RAW = "https://raw.githubusercontent.com/CheyneyComputerScience/CREMA-D/master/"
MEDIA = "https://media.githubusercontent.com/media/CheyneyComputerScience/CREMA-D/master/AudioWAV/"
OUT = ROOT / "labels" / "distress_clips.json"

MIN_VOTES = 6
THRESH = 0.7
QUOTA = {"DISTRESSED": 120, "CALM": 120, "ANGRY": 60}   # total over both splits
MIN_DUR = 1.0
INTENDED = {"ANG": "anger", "DIS": "disgust", "FEA": "fear", "HAP": "happy", "NEU": "neutral", "SAD": "sad"}
LETTER = {"F": "fear", "S": "sad", "A": "anger", "N": "neutral", "H": "happy", "D": "disgust"}


def sha1i(s):
    return int(hashlib.sha1(s.encode()).hexdigest(), 16)


def split_of(actor):
    """Actor split rule: int(sha1(actor id as text).hexdigest(), 16) % 2 == 0 -> development, else held out."""
    return "dev" if sha1i(str(actor)) % 2 == 0 else "heldout"


def fetch(url, dst, tries=4):
    for k in range(tries):
        try:
            r = requests.get(url, timeout=60)
            if r.status_code == 200:
                dst.write_bytes(r.content)
                return True
            if r.status_code == 404:
                return False
        except requests.RequestException:
            pass
        time.sleep(1.5 * (k + 1))
    return False


def votes():
    path = D / "finishedResponses.csv"
    if not path.exists():
        D.mkdir(parents=True, exist_ok=True)
        assert fetch(RAW + "finishedResponses.csv", path), "could not download finishedResponses.csv"
    if not (D / "README.md").exists():
        fetch(RAW + "README.md", D / "README.md")
    seen, per = set(), defaultdict(lambda: defaultdict(int))
    for r in sorted(csv.DictReader(path.open()), key=lambda r: int(r["pos"])):
        if r["queryType"] != "1":
            continue
        k = (r["localid"], r["clipName"])
        if k in seen:
            continue
        seen.add(k)
        per[r["clipName"]][LETTER[r["respEmo"]]] += 1
    return per


def group_of(sh):
    if sh["fear"] + sh["sad"] >= THRESH:
        return "DISTRESSED"
    if sh["neutral"] + sh["happy"] >= THRESH:
        return "CALM"
    if sh["anger"] >= THRESH:
        return "ANGRY"
    return None


def candidates(per):
    rows = []
    for clip, c in per.items():
        n = sum(c.values())
        if n < MIN_VOTES:
            continue
        sh = {e: c.get(e, 0) / n for e in LETTER.values()}
        g = group_of(sh)
        if g is None:
            continue
        actor = clip.split("_")[0]
        rows.append({"clip": clip, "actor": actor, "group": g, "split": split_of(actor), "n_votes": n,
                     "intended": INTENDED[clip.split("_")[2]], "votes": dict(c), "shares": {e: round(v, 4) for e, v in sh.items()}})
    return rows


def spread_order(rows, reverse=False):
    """Even spread over actors: actors in sorted-sha1 order, each actor's clips in sorted-sha1 order of clip name;
    take one clip per actor per pass (round robin). Returns the full ordered candidate list."""
    by = defaultdict(list)
    for r in rows:
        by[r["actor"]].append(r)
    actors = sorted(by, key=lambda a: hashlib.sha1(a.encode()).hexdigest(), reverse=reverse)
    for a in actors:
        by[a].sort(key=lambda r: hashlib.sha1(r["clip"].encode()).hexdigest())
    out, i = [], 0
    while any(len(by[a]) > i for a in actors):
        out += [by[a][i] for a in actors if len(by[a]) > i]
        i += 1
    return out


def ordered_lists(rows):
    """For each (group, split[, sub]) an ordered candidate list; sub only for CALM (happy / other)."""
    lists = {}
    for g in QUOTA:
        for s in ("dev", "heldout"):
            part = [r for r in rows if r["group"] == g and r["split"] == s]
            if g == "CALM":
                lists[(g, s, "happy")] = spread_order([r for r in part if r["intended"] == "happy"])
                lists[(g, s, "other")] = spread_order([r for r in part if r["intended"] != "happy"], reverse=True)   # reversed actor order so the two CALM halves cover different actors
            else:
                lists[(g, s, "")] = spread_order(part)
    return lists


def valid_wav(p):
    """RIFF header and duration of at least MIN_DUR seconds; returns duration or None."""
    try:
        if p.read_bytes()[:4] != b"RIFF":
            return None
        with wave.open(str(p)) as w:
            d = w.getnframes() / w.getframerate()
        return round(d, 3) if d >= MIN_DUR else None
    except Exception:
        return None


def get_wav(clip):
    p = WAV / f"{clip}.wav"
    if p.exists() and valid_wav(p):
        return True
    fetch(MEDIA + clip + ".wav", p)
    d = valid_wav(p) if p.exists() else None
    if d is None and p.exists():
        p.unlink()
    return d is not None


def make_tel(clip):
    dst = TEL / f"{clip}.wav"
    if not dst.exists():
        subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(WAV / f"{clip}.wav"), "-af", "aresample=8000,aresample=16000",
                        "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", str(dst)], check=True)


def fill(cands, quota, pool):
    """Walk the ordered candidates, fetching in waves of at most 4 at a time, until `quota` clips are valid.
    A clip that fails or is under 1 s is dropped and the next one in order takes its place."""
    got, pos = [], 0
    while len(got) < quota and pos < len(cands):
        wave_ = cands[pos:pos + (quota - len(got))]
        pos += len(wave_)
        for r, ok in zip(wave_, pool.map(lambda r: get_wav(r["clip"]), wave_)):
            if ok:
                got.append(r)
            else:
                print("  dropped", r["clip"])
    return got


def main():
    WAV.mkdir(parents=True, exist_ok=True)
    TEL.mkdir(parents=True, exist_ok=True)
    per = votes()
    rows = candidates(per)
    print(f"clips with voice-only votes: {len(per)}; with at least {MIN_VOTES} votes and in a group: {len(rows)}")
    lists = ordered_lists(rows)
    avail = {k: len(v) for k, v in lists.items()}
    print("candidates by (group, split, sub):", {"/".join(map(str, k)): n for k, n in avail.items()})

    chosen = {}
    with ThreadPoolExecutor(4) as pool:
        for g, total in QUOTA.items():
            half = {"dev": total // 2, "heldout": total - total // 2}
            # a split that cannot reach its half passes the shortfall to the other split
            for s, o in (("dev", "heldout"), ("heldout", "dev")):
                cap = sum(avail[k] for k in avail if k[0] == g and k[1] == s)
                if cap < half[s]:
                    half[o] += half[s] - cap
                    half[s] = cap
            for s in ("dev", "heldout"):
                if g == "CALM":
                    nh = min(half[s] // 2, avail[(g, s, "happy")])      # half intended happy where available
                    a = fill(lists[(g, s, "happy")], nh, pool)
                    b = fill(lists[(g, s, "other")], half[s] - len(a), pool)
                    if len(a) + len(b) < half[s]:                       # not enough "other": top up with more happy
                        used = {r["clip"] for r in a}
                        a += fill([r for r in lists[(g, s, "happy")] if r["clip"] not in used], half[s] - len(a) - len(b), pool)
                    got = a + b
                else:
                    got = fill(lists[(g, s, "")], half[s], pool)
                for r in got:
                    chosen[r["clip"]] = r
    out = []
    for clip in sorted(chosen, key=lambda c: hashlib.sha1(c.encode()).hexdigest()):
        r = chosen[clip]
        make_tel(clip)
        r = dict(r, dur=valid_wav(WAV / f"{clip}.wav"), sha256=hashlib.sha256((WAV / f"{clip}.wav").read_bytes()).hexdigest())
        out.append(r)
    meta = {"source": "CREMA-D (ODbL) finishedResponses.csv; queryType 1 = voice only; respEmo = listener's choice; duplicates (listener, clip) dropped, first kept",
            "rule": "shares from voice-only votes, n>=6; DISTRESSED fear+sad>=0.7; CALM neutral+happy>=0.7 (half intended happy where available); ANGRY anger>=0.7; "
                    "split: int(sha1(actor id).hexdigest(),16)%2==0 -> dev else heldout; quota 120/120/60 halved per split, round robin over actors "
                    "(actors by sha1 of id, clips by sha1 of name), failed or <1 s downloads replaced by the next in order",
            "quota": QUOTA}
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps({"meta": meta, "clips": out}, indent=1))
    print(f"\nwrote {OUT} ({len(out)} clips)")
    print(f"{'group':12s} {'dev':>5s} {'heldout':>8s}   actors(dev/heldout)")
    for g in QUOTA:
        n = {s: [r for r in out if r["group"] == g and r["split"] == s] for s in ("dev", "heldout")}
        print(f"{g:12s} {len(n['dev']):5d} {len(n['heldout']):8d}   {len({r['actor'] for r in n['dev']})}/{len({r['actor'] for r in n['heldout']})}")
    for s in ("dev", "heldout"):
        print(f"actors in {s}: {len({r['actor'] for r in out if r['split'] == s})}")
    print("actors total:", len({r['actor'] for r in out}), "| CALM intended happy:",
          {s: sum(1 for r in out if r['group'] == 'CALM' and r['split'] == s and r['intended'] == 'happy') for s in ('dev', 'heldout')})


if __name__ == "__main__":
    main()
