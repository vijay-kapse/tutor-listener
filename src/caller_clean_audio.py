"""Serve the web demo's call audio from the any-purpose CMU "Let's Go" release instead of the research-only LEGO copy.

  caller_clean_audio.py          extract the needed CMU utterances, compare them with the LEGO WAVs, write the match report
  caller_clean_audio.py apply    also rewrite web/public/audio from the CMU samples (verified clips only), drop the rest, verify

Run after src/build_caller_app_data.py. Nothing here calls an outside service. Everything it writes is gitignored.

Archive: data/letsgo_raw_dl/200611.tar.bz2 (treated as untrusted: member names are checked, files extracted only from a
list, no ownership or permissions taken). A LEGO clip data/lego/LEGOv2/audio/<date>/<NNN>/<MMM>.wav is the CMU member
2006/11/<date>/<NNN>/<MMM>.raw (headerless PCM, 8 kHz, 16-bit, mono).

Classes per clip:
  identical         same number of samples, every sample equal
  within_tolerance  after the best shift of at most +-MAX_LAG samples the overlap covers >= MIN_OVERLAP of both clips and
                    no sample differs by more than MAX_DIFF (2 LSB), i.e. the same audio up to a tiny offset, a trimmed
                    edge or resampling-free rounding
  different         anything else
  missing           the CMU member is not in the archive (or the LEGO file is unreadable)
"""
import hashlib
import json
import re
import shutil
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
ARCHIVE = ROOT / "data" / "letsgo_raw_dl" / "200611.tar.bz2"
LICENCE = ROOT / "data" / "letsgo_raw_dl" / "LICENSE"
RAW = ROOT / "data" / "letsgo_raw"
INDEX = ROOT / "data" / "lego_index.json"
PRIV, AUDIO = ROOT / "web" / "private", ROOT / "web" / "public" / "audio"
FFMPEG = "/Users/vkapse/.local/bin/ffmpeg"
MAX_LAG, MAX_DIFF, MIN_OVERLAP = 80, 2, 0.99
SR = 8000
SOURCE = "CMU Let's Go raw data, November 2006"
MODIFICATION = "headerless PCM wrapped in a WAV header; no other change"


def member_of(wav):
    m = re.fullmatch(r".*/audio/(\d{8})/(\d{3})/(\d{3})\.wav", wav)
    if not m:
        raise ValueError(f"unexpected LEGO path {wav}")
    return "2006/11/{}/{}/{}.raw".format(*m.groups())


def safe(name):
    p = Path(name)
    return not (name.startswith("/") or ".." in p.parts)


# ---------------------------------------------------------------- archive
def listing():
    f = RAW / "listing.txt"
    if not f.exists() or f.stat().st_mtime < ARCHIVE.stat().st_mtime:
        RAW.mkdir(parents=True, exist_ok=True)
        with open(f, "w") as out:
            subprocess.run(["tar", "-tjf", str(ARCHIVE)], stdout=out, check=True)
    names = f.read_text().splitlines()
    bad = [n for n in names if not safe(n)]
    if bad:
        sys.exit(f"refusing archive: unsafe member names, e.g. {bad[:3]}")
    return set(names)


def extract(wanted):
    todo = sorted(m for m in wanted if not (RAW / m).is_file())
    if not todo:
        return 0
    lst = RAW / "extract_list.txt"
    lst.write_text("\n".join(todo) + "\n")
    subprocess.run(["tar", "-xjf", str(ARCHIVE), "-C", str(RAW), "--no-same-owner", "--no-same-permissions", "-T", str(lst)],
                   check=True)
    return len(todo)


# ---------------------------------------------------------------- samples
def lego_samples(path):
    try:
        with wave.open(str(path)) as w:
            if w.getsampwidth() == 2 and w.getnchannels() == 1 and w.getcomptype() == "NONE":
                return np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.int32), w.getframerate()
    except (wave.Error, EOFError):
        pass
    r = subprocess.run([FFMPEG, "-v", "error", "-i", str(path), "-f", "s16le", "-ac", "1", "-"], capture_output=True)
    return (np.frombuffer(r.stdout, "<i2").astype(np.int32), None) if r.returncode == 0 and r.stdout else (None, None)


def cmu_bytes(member):
    b = (RAW / member).read_bytes()
    return b[: len(b) // 2 * 2]


def cmu_samples(member, order):
    return np.frombuffer(cmu_bytes(member), order).astype(np.int32)


def pick_order(pairs):
    """Settle the byte order once: the one that gives the most identical clips on up to 60 clips."""
    score = {"<i2": 0, ">i2": 0}
    for lego, member in pairs[:60]:
        for o in score:
            c = cmu_samples(member, o)
            score[o] += int(len(c) == len(lego) and np.array_equal(c, lego))
    return max(score, key=score.get), score


def compare(lego, cmu):
    if len(lego) == len(cmu) and np.array_equal(lego, cmu):
        return "identical", {"lag": 0, "max_diff": 0}
    best = None
    for lag in range(-MAX_LAG, MAX_LAG + 1):   # lego[i] ~ cmu[i + lag]
        a = lego[max(0, -lag):]
        b = cmu[max(0, lag):]
        n = min(len(a), len(b))
        if n == 0:
            continue
        d = np.abs(a[:n] - b[:n])
        key = (float(d.mean()), lag)
        if best is None or key < best[0]:
            best = (key, lag, n, int(d.max()))
    if best is None:
        return "different", {}
    _, lag, n, mx = best
    info = {"lag": lag, "max_diff": mx, "overlap": n, "n_lego": len(lego), "n_cmu": len(cmu)}
    ok = mx <= MAX_DIFF and n >= MIN_OVERLAP * max(len(lego), len(cmu))
    return ("within_tolerance" if ok else "different"), info


def rms(x):
    return float(np.sqrt(np.mean(np.square(x.astype(np.float64))))) if len(x) else 0.0


def wav_bytes(samples):
    """Standard 44-byte-header WAV, 8 kHz 16-bit mono, written by the wave module so it is reproducible."""
    import io
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(samples.astype("<i2").tobytes())
    return buf.getvalue()


def sha(b):
    return hashlib.sha256(b).hexdigest()


# ---------------------------------------------------------------- report
def build_report():
    rows = json.loads(INDEX.read_text())
    names = listing()
    members = {r["wav"]: member_of(r["wav"]) for r in rows}
    n = extract({m for m in members.values() if m in names})
    print(f"extracted {n} new files" if n else "nothing new to extract")
    pairs = []
    for r in rows:
        m = members[r["wav"]]
        lego, _ = lego_samples(ROOT / r["wav"]) if (ROOT / r["wav"]).is_file() else (None, None)
        if lego is not None and (RAW / m).is_file():
            pairs.append((lego, m))
    order, score = pick_order(pairs)
    print("byte order", order, score)
    status, info = {}, {}
    for r in rows:
        m = members[r["wav"]]
        lego, sr = lego_samples(ROOT / r["wav"]) if (ROOT / r["wav"]).is_file() else (None, None)
        if lego is None or not (RAW / m).is_file():
            status[r["clip"]], info[r["clip"]] = "missing", {"member": m}
            continue
        cls, inf = compare(lego, cmu_samples(m, order))
        status[r["clip"]] = cls
        info[r["clip"]] = {"member": m, "wav": r["wav"], **inf}
    counts = {k: sum(v == k for v in status.values()) for k in ("identical", "within_tolerance", "different", "missing")}
    # spot check: three clips, durations and RMS
    ok_clips = [r for r in rows if status[r["clip"]] in ("identical", "within_tolerance")]
    spot = []
    for r in (ok_clips[0], ok_clips[len(ok_clips) // 2], ok_clips[-1]) if ok_clips else ():
        lego, _ = lego_samples(ROOT / r["wav"])
        c = cmu_samples(members[r["wav"]], order)
        spot.append({"clip": r["clip"], "lego_dur_s": len(lego) / SR, "cmu_dur_s": len(c) / SR, "lego_rms": rms(lego), "cmu_rms": rms(c),
                     "status": status[r["clip"]]})
    report = {"byte_order": order, "order_scores": score, "mapping": "data/lego/LEGOv2/audio/<d>/<n>/<m>.wav -> 2006/11/<d>/<n>/<m>.raw",
              "tolerance": {"max_lag": MAX_LAG, "max_diff": MAX_DIFF, "min_overlap": MIN_OVERLAP},
              "n_turns": len(rows), "counts": counts, "spot_check": spot, "clips": {c: {"status": status[c], **info[c]} for c in status}}
    (RAW / "match_report.json").write_text(json.dumps(report, indent=1))
    print("counts", counts)
    for s in spot:
        print("spot", s)
    return report, order


# ---------------------------------------------------------------- apply
def null_audio(obj, gone):
    """Set every 'audio' value in gone to None, anywhere in the JSON tree; return how many were changed."""
    n = 0
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k == "audio" and isinstance(v, str) and v in gone:
                obj[k] = None
                n += 1
            else:
                n += null_audio(v, gone)
    elif isinstance(obj, list):
        for v in obj:
            n += null_audio(v, gone)
    return n


def apply(report, order):
    manifest = json.loads((PRIV / "audio_manifest.json").read_text())
    st = {r["wav"]: report["clips"][r["clip"]]["status"] for r in json.loads(INDEX.read_text())}
    served, removed, gone = 0, 0, set()
    for src, url in manifest.items():
        dst = AUDIO / Path(url).name
        if st.get(src) in ("identical", "within_tolerance"):
            dst.write_bytes(wav_bytes(cmu_samples(member_of(src), order)))
            served += 1
        else:
            dst.unlink(missing_ok=True)
            gone.add(url)
            removed += 1
    nulled = {}
    for name in ("queue.json", "samples.json", "agreement.json"):
        f = PRIV / name
        if f.exists():
            d = json.loads(f.read_text())
            nulled[name] = null_audio(d, gone)
            f.write_text(json.dumps(d, separators=(",", ":")) if name == "queue.json" else json.dumps(d, indent=1))
    text = LICENCE.read_text()
    (PRIV / "audio_source.json").write_text(json.dumps({
        "source": SOURCE, "licence_file": "data/letsgo_raw_dl/LICENSE", "notice": text,
        "served": served, "removed": removed, "modification": MODIFICATION}, indent=1))
    shutil.copyfile(LICENCE, AUDIO / "LICENSE-LETSGO.txt")
    print(f"served {served}, removed {removed}, audio paths nulled {nulled}")
    return manifest, st


def verify(report, order, manifest, st):
    errs = []
    served_files = {p.name for p in AUDIO.glob("*.wav")}
    url_of = {Path(u).name: s for s, u in manifest.items()}
    for name in sorted(served_files):
        src = url_of.get(name)
        if src is None:
            errs.append(f"{name}: not in manifest")
            continue
        if st.get(src) not in ("identical", "within_tolerance"):
            errs.append(f"{name}: unverified clip still served")
            continue
        if (AUDIO / name).read_bytes() != wav_bytes(cmu_samples(member_of(src), order)):
            errs.append(f"{name}: not reproducible from the CMU copy")
    bad_hashes = {}
    for src, s in st.items():
        if s not in ("identical", "within_tolerance") and (ROOT / src).is_file():
            bad_hashes[sha((ROOT / src).read_bytes())] = src
    for name in served_files:
        if sha((AUDIO / name).read_bytes()) in bad_hashes:
            errs.append(f"{name}: byte copy of an unverified LEGO file")
    paths = []

    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if k == "audio" and isinstance(v, str):
                    paths.append(v)
                else:
                    walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    for name in ("queue.json", "samples.json", "agreement.json"):
        if (PRIV / name).exists():
            walk(json.loads((PRIV / name).read_text()))
    for p in paths:
        if not (AUDIO / Path(p).name).is_file():
            errs.append(f"audio path {p} does not exist")
    print(f"verify: {len(served_files)} wav files, {len(paths)} audio paths checked, {len(errs)} problems")
    for e in errs[:20]:
        print("  ", e)
    return not errs


def main():
    report, order = build_report()
    if "apply" in sys.argv[1:]:
        manifest, st = apply(report, order)
        if not verify(report, order, manifest, st):
            sys.exit(1)


if __name__ == "__main__":
    main()
