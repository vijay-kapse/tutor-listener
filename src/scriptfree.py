"""Exploratory, development speakers only, not pre-registered: how much does each system lose
when it is not told what the speaker was meant to say? That is the situation in open
conversation practice, where there is no script.

  scriptfree.py run <results name> [n] | report <results name>
"""
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import azure
import hume
import questions
from heldout_analysis import auc, boot

ROOT = Path(__file__).resolve().parent.parent
NAME = sys.argv[2] if len(sys.argv) > 2 else "dev400"
OUT = ROOT / "results" / "private" / f"scriptfree_{NAME}.json"


def one(r):
    out, _ = hume.ask(ROOT / r["wav"], questions.V1_FREE, questions.FREE_CONTEXT, tag="scriptfree")
    p = out["answers"]["understand"]["probabilities"]
    row = {"utt": r["utt"], "h_free_p_easy": p["3"] + p["4"], "h_free_understand": out["answers"]["understand"]["score"]}
    try:
        s = azure.summary(azure.assess(ROOT / r["wav"], "", free=True))
        row.update({"az_free_pron": s["pron"], "az_free_recognized": s["recognized"]})
    except Exception as e:
        row["az_free_pron"] = None
        print("azure free error", r["utt"], str(e)[:100], flush=True)
    return row


def main():
    rows = json.load(open(ROOT / "results" / "private" / f"{NAME}.json"))
    if sys.argv[1] == "run":
        if len(sys.argv) > 3:            # seeded subset, same seed as everything else
            pick = np.random.default_rng(762).choice(len(rows), size=int(sys.argv[3]), replace=False)
            rows = [rows[i] for i in sorted(pick)]
        with ThreadPoolExecutor(3) as ex:
            res = list(ex.map(one, rows))
        OUT.write_text(json.dumps(res))
        print(len(res), "rows | azure ok", sum(r["az_free_pron"] is not None for r in res), f"| spent ${hume.spent_dollars():.4f}")
        return
    free = {r["utt"]: r for r in json.load(open(OUT))}
    R = [r for r in rows if r["utt"] in free and free[r["utt"]].get("az_free_pron") is not None and r.get("az_pron") is not None]
    spk = np.array([r["spk"] for r in R])
    y = np.array([sum(v >= 7 for v in r["accuracy"]) >= 3 for r in R]).astype(int)
    yf = np.array([sum(v >= 8 for v in r["fluency"]) >= 3 for r in R]).astype(int)
    cols = {"hume, told the script": np.array([r["h_understand_probs"][3] + r["h_understand_probs"][4] for r in R]),
            "hume, no script": np.array([free[r["utt"]]["h_free_p_easy"] for r in R]),
            "azure, told the script": np.array([r["az_pron"] for r in R], float),
            "azure, no script": np.array([free[r["utt"]]["az_free_pron"] for r in R], float)}
    rng = np.random.default_rng(762)
    print(f"{NAME}: {len(R)} clips, {len(set(spk))} speakers")
    for tgt, yy in (("accuracy", y), ("fluency", yf)):
        for k, s in cols.items():
            lo, hi = boot(lambda i: auc(s[i], yy[i]), spk, rng)
            print(f"   {tgt:9s} {k:24s} AUC {auc(s, yy):.3f} [{lo:.3f}, {hi:.3f}]")
        for a, b in (("hume, no script", "azure, no script"), ("hume, no script", "hume, told the script"), ("azure, no script", "azure, told the script")):
            lo, hi = boot(lambda i: auc(cols[a][i], yy[i]) - auc(cols[b][i], yy[i]), spk, rng)
            print(f"   {tgt:9s} {a} minus {b}: {auc(cols[a], yy) - auc(cols[b], yy):+.3f} [{lo:+.3f}, {hi:+.3f}]")


if __name__ == "__main__":
    main()
