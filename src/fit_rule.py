"""Fit the rule's thresholds on development speakers only, then write rule.json.

Truth for fitting: an attempt is "good" when at least 3 of the 5 experts gave sentence
accuracy 7 or more (rubric: "good, with a few pronunciation mistakes").

Cost model (the buyer replaces these): a false pass costs FP_COST needless-repeats. With a
calibrated probability p that an attempt is good, passing is cheaper than repeating when
p >= FP_COST / (FP_COST + 1).  (Elkan 2001.)
"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.stats import rankdata

ROOT = Path(__file__).resolve().parent.parent
FP_COST = 3.0     # one learner told "fine" when listeners struggle = 3 needless repeats


def auc(score, y):
    pos, neg = score[y == 1], score[y == 0]
    r = rankdata(np.concatenate([pos, neg]))
    return float((r[:len(pos)].sum() - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg)))


def logit_fit(X, y, l2=1e-3, iters=200):
    X1 = np.hstack([X, np.ones((len(X), 1))])
    w = np.zeros(X1.shape[1])
    for _ in range(iters):
        p = 1 / (1 + np.exp(-X1 @ w))
        H = X1.T @ (X1 * (p * (1 - p))[:, None]) + l2 * np.eye(len(w))
        w -= np.linalg.solve(H, X1.T @ (p - y) + l2 * w)
    return w


def predict(w, X):
    return 1 / (1 + np.exp(-(np.hstack([X, np.ones((len(X), 1))]) @ w)))


def cv_auc(X, y, groups, folds=5):
    ug = np.unique(groups)
    rng = np.random.default_rng(762)
    rng.shuffle(ug)
    pred = np.zeros(len(y))
    for f in range(folds):
        te = np.isin(groups, ug[f::folds])
        pred[te] = predict(logit_fit(X[~te], y[~te]), X[te])
    return auc(pred, y), pred


def main():
    rows = json.load(open(ROOT / "results" / "private" / "dev400.json"))
    E = np.array([r["accuracy"] for r in rows], float)
    y = ((E >= 7).sum(axis=1) >= 3).astype(float)
    spk = np.array([r["spk"] for r in rows])
    pe = np.array([r["h_understand_probs"][3] + r["h_understand_probs"][4] for r in rows])
    azp = np.array([r["az_pron"] for r in rows], float) / 100
    wps = np.array([r["wps"] for r in rows], float)
    print(f"development clips {len(rows)}, speakers {len(set(spk))}, share good {y.mean():.3f}")
    z = lambda v: (v - v.mean()) / v.std()
    a_h, pred_h = cv_auc(z(pe)[:, None], y, spk)
    a_a, _ = cv_auc(z(azp)[:, None], y, spk)
    a_w, _ = cv_auc(z(wps)[:, None], y, spk)
    a_b, _ = cv_auc(np.column_stack([z(pe), z(azp)]), y, spk)
    print(f"AUC for 'good' (speaker-held-out folds): hume p_easy {a_h:.3f} | azure pron {a_a:.3f} | words/sec {a_w:.3f} | hume + azure {a_b:.3f}")

    # calibrate p_easy -> P(good) on dev, then turn the cost ratio into a threshold on p_easy
    w = logit_fit(pe[:, None], y)
    target = FP_COST / (FP_COST + 1)
    grid = np.linspace(0.01, 0.99, 981)
    pg = predict(w, grid[:, None])
    t_pass = float(grid[np.argmax(pg >= target)])
    t_lo = float(grid[np.argmax(pg >= 1 - target)])          # below this, "good" is unlikely by the same margin
    print(f"calibration: P(good) = sigmoid({w[0]:.2f} * p_easy + {w[1]:.2f}); pass when P(good) >= {target:.2f} -> p_easy >= {t_pass:.3f}; split band starts at p_easy {t_lo:.3f}")

    # Azure's own pass mark at the same cost ratio, for the comparison and the disagreement flag
    wa = logit_fit(azp[:, None], y)
    ga = np.linspace(0.3, 1.0, 701)
    az_pass = float(ga[np.argmax(predict(wa, ga[:, None]) >= target)] * 100)

    def cost(pass_mask):
        fp = (pass_mask & (y == 0)).sum(); fr = (~pass_mask & (y == 1)).sum()
        return fp, fr, (FP_COST * fp + fr) / len(y)
    for label, m in (("hume rule", pe >= t_pass), ("azure rule", azp * 100 >= az_pass), ("pass everyone", np.ones(len(y), bool)), ("pass no one", np.zeros(len(y), bool))):
        fp, fr, c = cost(m)
        print(f"   {label:14s} pass rate {m.mean():.3f}  false passes {fp:3d}  needless repeats {fr:3d}  cost per attempt {c:.3f}")
    band = (pe >= t_lo) & (pe < t_pass)
    print(f"   split band holds {band.mean():.3f} of attempts; experts split 2-3/3-2 on {(((E>=7).sum(axis=1)[band]>=2)&((E>=7).sum(axis=1)[band]<=3)).mean():.2f} of them vs {(((E>=7).sum(axis=1)[~band]>=2)&((E>=7).sum(axis=1)[~band]<=3)).mean():.2f} outside")

    q = lambda k, p: float(np.percentile([r[k] for r in rows], p))
    good = [r for r, g in zip(rows, y) if g == 1]
    params = {
        "t_pass": round(t_pass, 3), "t_lo": round(t_lo, 3),
        "w_pass": 0.5, "w_lo": 0.35,
        "noise_hi": 0.99,
        "pause_hi": round(float(np.percentile([r["h_pause"] for r in good], 95)), 3),
        "slow_hi": round(float(np.percentile([r["h_pace_probs"].get("Slow", 0) for r in good], 90)), 3),
        "mono_hi": round(float(np.percentile([r["h_monotone"] for r in good], 95)), 3),
        "az_pass": round(az_pass, 1), "az_word_bad": 60.0, "stuck_after": 3,
        "az_calibration": [round(float(wa[0]), 4), round(float(wa[1]), 4)], "gap_hi": 0.5,
        "fp_cost": FP_COST, "calibration": [round(float(w[0]), 4), round(float(w[1]), 4)],
        "fitted_on": f"{len(rows)} development clips, {len(set(spk))} speakers, question set V1",
    }
    print("rule.json:", json.dumps(params))
    if len(sys.argv) > 1 and sys.argv[1] == "write":
        (ROOT / "rule.json").write_text(json.dumps(params, indent=1))
        print("written")


if __name__ == "__main__":
    main()
