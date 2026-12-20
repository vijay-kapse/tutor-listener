"""Choose the clips for the blind real-caller labeling page (ids only, no model call).

Writes labels/caller_test_clips.json and labels/caller_practice_clips.json.
Run:  .venv/bin/python -I src/caller_select_labels.py
"""
import json
import sys
from collections import Counter
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402

ROOT = caller.ROOT
rng = np.random.default_rng(762)
rows = [r for r in caller.adults() if r["dur"] >= 1.0]
ANGRY = ("angry", "veryAngry")


def pick(pool, n, cap):
    """n clips from pool in random order, at most cap per call."""
    used, out = Counter(), []
    for i in rng.permutation(len(pool)):
        r = pool[i]
        if used[r["call"]] < cap:
            used[r["call"]] += 1
            out.append(r)
            if len(out) == n:
                break
    return out


test = [r for r in rows if r["split"] == "test"]
groups = [("angry/veryAngry", [r for r in test if r["emotion"] in ANGRY], 30, 3),
          ("slightlyAngry", [r for r in test if r["emotion"] == "slightlyAngry"], 40, 2),
          ("neutral", [r for r in test if r["emotion"] == "neutral"], 50, 1)]
main = []
for name, pool, n, cap in groups:
    got = pick(pool, n, cap)
    print(f"{name}: {len(got)} of {n} wanted (cap {cap} per call)")
    main += got
main = [main[i] for i in rng.permutation(len(main))]
rep = [main[i]["clip"] for i in rng.choice(len(main), 30, replace=False)]
print("main set:", len(main), "clips,", len({r["call"] for r in main}), "distinct calls")

kill = json.loads((ROOT / "labels" / "caller_kill_clips.json").read_text())
banned = {c for v in kill.values() for c in v}
dev = [r for r in rows if r["split"] == "dev" and r["clip"] not in banned]
prac = (pick([r for r in dev if r["emotion"] == "neutral"], 2, 1)
        + pick([r for r in dev if r["emotion"] == "slightlyAngry"], 2, 1)
        + pick([r for r in dev if r["emotion"] in ANGRY], 2, 1))
prac = [prac[i] for i in rng.permutation(len(prac))]
print("practice:", len(prac), "clips")

(ROOT / "labels" / "caller_test_clips.json").write_text(
    json.dumps({"clips": [r["clip"] for r in main], "repeat30": rep}, indent=1) + "\n")
(ROOT / "labels" / "caller_practice_clips.json").write_text(
    json.dumps({"clips": [r["clip"] for r in prac]}, indent=1) + "\n")
