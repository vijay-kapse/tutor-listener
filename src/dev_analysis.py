"""Development-set analysis: what each signal tracks, how Hume's shares compare with the
experts' votes, and whether Hume adds anything on top of the phoneme scorer.

Usage: dev_analysis.py <results name>   e.g. dev_analysis.py dev400
Numbers print to the terminal and go to results/private/. Nothing here is published.
"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.stats import rankdata, spearmanr

ROOT = Path(__file__).resolve().parent.parent


def rho(a, b):
    return round(float(spearmanr(a, b).statistic), 3)


def partial_rho(x, y, z):
    """Spearman correlation of x and y after removing what z explains (rank residuals)."""
    rx, ry, rz = rankdata(x), rankdata(y), rankdata(z)
    def resid(a, b):
        b1 = np.vstack([b, np.ones_like(b)]).T
        return a - b1 @ np.linalg.lstsq(b1, a, rcond=None)[0]
    return round(float(np.corrcoef(resid(rx, rz), resid(ry, rz))[0, 1]), 3)


def auc(score, y):
    pos, neg = score[y == 1], score[y == 0]
    if len(pos) == 0 or len(neg) == 0:
        return None
    r = rankdata(np.concatenate([pos, neg]))
    return round(float((r[:len(pos)].sum() - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg))), 3)


def main():
    name = sys.argv[1]
    rows = [r for r in json.load(open(ROOT / "results" / "private" / f"{name}.json"))]
    ok = [r for r in rows if r.get("az_status") == "Success" and r.get("az_pron") is not None]
    print(f"{name}: {len(rows)} clips, azure ok on {len(ok)}")
    A = lambda k, src=rows: np.array([r[k] for r in src], dtype=float)
    acc, flu, pro = A("accuracy_mean"), A("fluency_mean"), A("prosodic_mean")
    p_easy = np.array([r["h_understand_probs"][3] + r["h_understand_probs"][4] for r in rows])

    print("\n1. Spearman with the five experts' mean (all clips)")
    for label, v in (("hume understand", A("h_understand")), ("hume p_easy (share saying 4 or 5)", p_easy),
                     ("hume effort", A("h_effort")), ("hume words_clear", A("h_words_clear")),
                     ("hume pause", A("h_pause")), ("hume monotone", A("h_monotone")),
                     ("words per second", A("wps")), ("pause share", A("pause_share")), ("duration", A("dur"))):
        print(f"   {label:36s} accuracy {rho(v, acc):+.3f}  fluency {rho(v, flu):+.3f}  prosodic {rho(v, pro):+.3f}")
    if ok:
        acc_o, flu_o, pro_o = A("accuracy_mean", ok), A("fluency_mean", ok), A("prosodic_mean", ok)
        print(f"\n2. Azure on the {len(ok)} clips it scored")
        for k in ("az_pron", "az_accuracy", "az_fluency", "az_prosody", "az_completeness"):
            v = A(k, ok)
            print(f"   {k:36s} accuracy {rho(v, acc_o):+.3f}  fluency {rho(v, flu_o):+.3f}  prosodic {rho(v, pro_o):+.3f}")
        hu = A("h_understand", ok)
        print(f"   {'hume understand (same clips)':36s} accuracy {rho(hu, acc_o):+.3f}  fluency {rho(hu, flu_o):+.3f}  prosodic {rho(hu, pro_o):+.3f}")
        print("\n3. Does each add to the other? (partial Spearman with expert accuracy)")
        print("   hume understand | azure pron removed:", partial_rho(hu, acc_o, A("az_pron", ok)))
        print("   azure pron | hume understand removed:", partial_rho(A("az_pron", ok), acc_o, hu))
        print("   hume understand | words per second removed:", partial_rho(hu, acc_o, A("wps", ok)))
        print("   hume vs azure pron, Spearman:", rho(hu, A("az_pron", ok)))

    print("\n4. Expert against the other four, and the model against the same four (accuracy)")
    E = np.array([r["accuracy"] for r in rows], dtype=float)          # n x 5
    ee, me = [], []
    for i in range(5):
        others = np.delete(E, i, axis=1).mean(axis=1)
        ee.append(spearmanr(E[:, i], others).statistic)
        me.append(spearmanr(A("h_understand"), others).statistic)
    print("   expert vs other four, per expert:", [round(float(v), 3) for v in ee], "mean", round(float(np.mean(ee)), 3))
    print("   model  vs the same four:         ", [round(float(v), 3) for v in me], "mean", round(float(np.mean(me)), 3))

    print("\n5. Hume's share against the experts' vote share")
    for band in (6, 7, 8):
        share = (E >= band).mean(axis=1)
        print(f"   expert vote = accuracy >= {band}: base rate {share.mean():.3f}, Spearman with p_easy {rho(p_easy, share)}, "
              f"mean abs gap {np.abs(p_easy - share).mean():.3f}, AUC for majority {auc(p_easy, (share >= 0.6).astype(int))}")
    band = int(sys.argv[2]) if len(sys.argv) > 2 else 7
    share = (E >= band).mean(axis=1)
    print(f"   reliability table, vote = accuracy >= {band}:")
    edges = [0, .2, .4, .6, .8, 1.0001]
    for lo, hi in zip(edges[:-1], edges[1:]):
        m = (p_easy >= lo) & (p_easy < hi)
        if m.sum():
            split = ((share[m] > 0.2) & (share[m] < 0.8)).mean()
            print(f"     p_easy {lo:.1f}-{min(hi,1):.1f}: n {m.sum():4d}  mean p_easy {p_easy[m].mean():.3f}  mean vote share {share[m].mean():.3f}  experts split (2-3 or 3-2) {split:.2f}")

    print("\n6. Cost and speed")
    print("   tokens per clip: median", int(np.median(A("h_tokens"))), "| hume latency p50/p95:",
          round(float(np.percentile(A("h_latency"), 50)), 3), round(float(np.percentile(A("h_latency"), 95)), 3),
          "| $ per attempt:", round(float(np.mean(A("h_tokens"))) * 0.47 / 1e6, 6))
    if ok:
        print("   azure latency p50/p95:", round(float(np.percentile(A("az_latency", ok), 50)), 3), round(float(np.percentile(A("az_latency", ok), 95)), 3))
    print("   pace answers:", {p: sum(r["h_pace"] == p for r in rows) for p in ("Slow", "Moderate", "Fast", "Unsure")})
    print("   noise answer distribution p5/p25/p50/p75/p95/p99:",
          [round(float(np.percentile(A("h_noise"), q)), 3) for q in (5, 25, 50, 75, 95, 99)], "| share >= 0.9:", round(float((A("h_noise") >= 0.9).mean()), 3))


if __name__ == "__main__":
    main()
