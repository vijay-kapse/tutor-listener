"""Change one thing in a clip and see which answers move.

Correlation cannot tell whether "Does the speaker pause?" hears pauses or just hears a weak
speaker. So take clips the experts rated well, alter exactly one property, and ask again:
  slow      20% slower, pitch kept            -> pace should move, little else
  pause     0.8 s of silence inserted mid-sentence (at a word boundary from Azure timings)
  noise     white noise added at about 5 dB SNR  -> "recording clear" should fall
  quiet     6 dB quieter                      -> nothing should move
  phone     band-limited to 300-3400 Hz, 8 kHz, back to 16 kHz  -> robustness to phone audio

Usage: interventions.py run | report
"""
import json
import random
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))
import azure  # noqa: E402
import hume  # noqa: E402
import questions  # noqa: E402

OUTDIR = ROOT / "cache" / "variants"
KINDS = ["orig", "slow", "pause", "noise", "quiet", "phone"]


def read(p):
    with wave.open(str(p)) as w:
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).copy(), w.getframerate()


def write(p, x, sr=16000):
    with wave.open(str(p), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes(np.clip(x, -32768, 32767).astype(np.int16).tobytes())


def ff(src, dst, af):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-af", af, "-ar", "16000", "-ac", "1",
                    "-c:a", "pcm_s16le", str(dst)], check=True)


def make(c, kind):
    src = ROOT / c["wav"]
    if kind == "orig":
        return src
    OUTDIR.mkdir(parents=True, exist_ok=True)
    dst = OUTDIR / f"{c['utt']}_{kind}.wav"
    if dst.exists():
        return dst
    if kind == "slow":
        ff(src, dst, "atempo=0.8")
    elif kind == "quiet":
        ff(src, dst, "volume=-6dB")
    elif kind == "phone":
        tmp = OUTDIR / f"{c['utt']}_8k.wav"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-af", "highpass=f=300,lowpass=f=3400",
                        "-ar", "8000", "-ac", "1", "-c:a", "pcm_mulaw", str(tmp)], check=True)
        ff(tmp, dst, "anull")
        tmp.unlink()
    elif kind == "noise":
        x, sr = read(src)
        rng = np.random.default_rng(int(c["utt"]))
        sig = np.sqrt(np.mean(x.astype(float) ** 2))
        write(dst, x + rng.normal(0, sig / (10 ** (5 / 20)), len(x)), sr)
    elif kind == "pause":
        x, sr = read(src)
        words = azure.summary(azure.assess(src, c["text"]))["words"]
        w = [k for k in words if k["offset"] is not None]
        mid = w[len(w) // 2 - 1] if len(w) >= 2 else None
        cut = int(((mid["offset"] + mid["duration"]) / 1e7) * sr) if mid else len(x) // 2
        write(dst, np.concatenate([x[:cut], np.zeros(int(0.8 * sr), dtype=np.int16), x[cut:]]), sr)
    return dst


def pick():
    rows = json.load(open(ROOT / "results" / "private" / "dev400.json"))
    good = [r for r in rows if r["accuracy_mean"] >= 8.6 and 3.0 <= r["dur"] <= 7.0 and r["n_words"] >= 5]
    rng = random.Random(762)
    rng.shuffle(good)
    out, seen = [], set()
    for r in good:
        if r["spk"] not in seen:
            out.append(r); seen.add(r["spk"])
        if len(out) == 20:
            break
    return out


def answers(out):
    a = out["answers"]
    return {"clear": a["clear_recording"]["noul"], "understand": a["understand"]["score"], "words_clear": a["words_clear"]["noul"],
            "p_slow": a["pace"]["probabilities"].get("Slow", 0.0), "pause": a["pause"]["noul"],
            "monotone": a["monotone"]["noul"], "effort": a["effort"]["score"]}


def run(allow_call=True):
    res = {}
    for c in pick():
        for kind in KINDS:
            out, _ = hume.ask(make(c, kind), questions.V0, questions.context_for(c["text"]), tag="intervention:" + kind,
                              allow_call=allow_call)
            res.setdefault(c["utt"], {})[kind] = answers(out)
    return res


def report():
    res = run(allow_call=False)
    keys = ["clear", "understand", "words_clear", "p_slow", "pause", "monotone", "effort"]
    print(f"{len(res)} well-rated clips. Mean answer on the original, then mean change after each alteration")
    print("(share of clips where the answer moved in the same direction in brackets)\n")
    print(f"{'':10s}" + "".join(f"{k:>18s}" for k in keys))
    base = {k: np.array([v["orig"][k] for v in res.values()]) for k in keys}
    print(f"{'original':10s}" + "".join(f"{base[k].mean():18.3f}" for k in keys))
    table = {}
    for kind in KINDS[1:]:
        line = f"{kind:10s}"
        for k in keys:
            d = np.array([v[kind][k] - v["orig"][k] for v in res.values()])
            same = max((d > 0).mean(), (d < 0).mean())
            table.setdefault(kind, {})[k] = [round(float(d.mean()), 3), round(float(same), 2)]
            line += f"{d.mean():+10.3f} ({same:.2f}) "
        print(line)
    (ROOT / "results" / "private" / "interventions.json").write_text(json.dumps({"table": table, "raw": res}, indent=1))
    print(f"\nspent so far: {hume.spent_tokens():,} tokens = ${hume.spent_dollars():.4f}")


if __name__ == "__main__":
    if sys.argv[1] == "run":
        run()
    report()
