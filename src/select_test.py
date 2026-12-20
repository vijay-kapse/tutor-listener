"""Choose the 130 held-out clips a person labels, by a seeded rule. No model output is used.

Strata come from the five experts' mean sentence accuracy, with the cut points taken from
the DEVELOPMENT speakers (6.4 and 8.6) so the test speakers' own distribution is not consulted.
Writes labels/test_clips.json (order already shuffled; the labeling page serves it as is)
and labels/practice_clips.json (6 development clips, not scored).
"""
import json
import random
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEED, LO, HI = 762, 6.4, 8.6
WANT = {"low": 40, "mid": 50, "high": 40}


def stratum(v):
    return "low" if v < LO else ("mid" if v < HI else "high")


def main():
    idx = json.load(open(ROOT / "data" / "index.json"))
    test = [r for r in idx if r["split"] == "test" and r["dur"] >= 3.0]
    rng = random.Random(SEED)
    per_spk, picked = Counter(), []
    for s, want in WANT.items():
        for long_clip, quota in ((True, want // 2), (False, want - want // 2)):
            pool = [r for r in test if stratum(r["accuracy_mean"]) == s and ((r["dur"] >= 5.0) == long_clip)]
            rng.shuffle(pool)
            n = 0
            for r in pool:
                if per_spk[r["spk"]] >= 3:
                    continue
                picked.append(r); per_spk[r["spk"]] += 1; n += 1
                if n == quota:
                    break
        short = want - sum(stratum(p["accuracy_mean"]) == s for p in picked)
        if short > 0:  # top up from either length if one length ran dry
            pool = [r for r in test if stratum(r["accuracy_mean"]) == s and r not in picked]
            rng.shuffle(pool)
            for r in pool:
                if short == 0:
                    break
                if per_spk[r["spk"]] >= 3:
                    continue
                picked.append(r); per_spk[r["spk"]] += 1; short -= 1
    rng.shuffle(picked)
    out = [{"utt": r["utt"], "wav": r["wav"], "text": r["text"], "dur": r["dur"], "spk": r["spk"]} for r in picked]
    (ROOT / "labels" / "test_clips.json").write_text(json.dumps(
        {"seed": SEED, "cuts": [LO, HI], "rule": "40 low / 50 mid / 40 high by expert accuracy mean; half >=5 s where supply allows; <=3 per speaker; >=3 s",
         "clips": out, "repeat30": [c["utt"] for c in rng.sample(out, 30)]}, indent=0))
    dev = [r for r in idx if r["split"] == "dev" and 3.0 <= r["dur"] <= 7.0]
    rng.shuffle(dev)
    prac, seen = [], Counter()
    for r in dev:
        s = stratum(r["accuracy_mean"])
        if seen[s] < 2:
            prac.append({"utt": r["utt"], "wav": r["wav"], "text": r["text"], "dur": r["dur"]}); seen[s] += 1
    rng.shuffle(prac)
    (ROOT / "labels" / "practice_clips.json").write_text(json.dumps({"clips": prac}, indent=0))
    print("picked", len(picked), Counter(stratum(r["accuracy_mean"]) for r in picked),
          "long", sum(r["dur"] >= 5 for r in picked), "speakers", len(per_spk), "max/spk", max(per_spk.values()),
          "total audio s", round(sum(r["dur"] for r in picked)))


if __name__ == "__main__":
    main()
