"""Development check added after the first analysis: plain loudness separated angry turns almost
as well as Hume did. Does Hume add anything once loudness, the system's counters and the
transcript judge are all in the model? Development calls only.

  caller_loudness_check.py
"""
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy.optimize import minimize

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402
from caller_dev_analysis import fast_auc, load, val  # noqa: E402
from caller_kill import loud  # noqa: E402

ROOT = caller.ROOT
rng = np.random.default_rng(762)


def fit(X, y):
    def f(w):
        z = X @ w[1:] + w[0]
        g = 1 / (1 + np.exp(-z)) - y
        return (np.mean(np.logaddexp(0, z) - y * z) + 1e-2 * np.sum(w[1:] ** 2),
                np.concatenate([[g.mean()], X.T @ g / len(y) + 2e-2 * w[1:]]))
    return minimize(f, np.zeros(X.shape[1] + 1), jac=True, method="L-BFGS-B").x


def main():
    rows, alldev = load()
    L = {r["clip"]: loud(ROOT / r["wav"]) for r in alldev}          # every dev turn with audio, any length
    by_call = defaultdict(list)
    for r in sorted(alldev, key=lambda r: r["turn"]):
        by_call[r["call"]].append(r)
    rel = {}
    for turns in by_call.values():
        for i, r in enumerate(turns):
            prev = [L[t["clip"]] for t in turns[:i]]
            rel[r["clip"]] = L[r["clip"]] - np.median(prev) if prev else 0.0   # against the caller's own earlier turns
    F = {
        "system": lambda r: [val(r, n) for n in ("system n_reprompts", "system pct_reprompts", "system n_asr_rej", "system 1-asr_conf")],
        "text": lambda r: [val(r, n) for n in ("text_turn_haiku", "text_hist_haiku")],
        "loud": lambda r: [L[r["clip"]], rel[r["clip"]]],
        "hume": lambda r: [val(r, n) for n in ("Hume upset", "Hume frustrated", "Hume raised", "Hume deliberate", "Hume tone Irritated+Angry")],
    }
    MODELS = {"system": ["system"], "loudness (level and change from caller's earlier turns)": ["loud"], "Hume": ["hume"],
              "Hume + loudness": ["hume", "loud"], "system + text + loudness": ["system", "text", "loud"],
              "system + text + loudness + Hume": ["system", "text", "loud", "hume"]}
    tags = {"HOT": ("angry", "veryAngry"), "ANY": ("slightlyAngry", "angry", "veryAngry")}
    big = [c for c, _ in sorted(((c, sum(t["emotion"] in tags["HOT"] for t in v)) for c, v in by_call.items()), key=lambda x: -x[1])[:2]]
    for name, pos in tags.items():
        for drop in (False, True):
            S = [r for r in rows if (r["emotion"] in pos or r["emotion"] == "neutral") and not (drop and r["call"] in big)]
            y = np.array([int(r["emotion"] in pos) for r in S], float)
            call_of = np.array([r["call"] for r in S])
            uc = sorted(set(call_of))
            fold_of = {uc[j]: i % 5 for i, j in enumerate(np.random.default_rng(762).permutation(len(uc)))}
            fold = np.array([fold_of[c] for c in call_of])
            where = {c: np.where(call_of == c)[0] for c in uc}
            sets = [np.concatenate([where[c] for c in rng.choice(uc, len(uc))]) for _ in range(2000)]
            print(f"\n{name}{' without the two calls holding most angry turns' if drop else ''}: {int(y.sum())} positive, {int((1 - y).sum())} neutral, {len(uc)} calls")
            for s_name, s in (("Hume upset alone", [val(r, "Hume upset") for r in S]), ("loudness alone", [L[r["clip"]] for r in S]),
                              ("loudness change from caller's earlier turns", [rel[r["clip"]] for r in S])):
                s = np.array(s)
                b = [fast_auc(s[i], y[i]) for i in sets]
                print(f"   {s_name:58s} {fast_auc(s, y):.3f} [{np.nanpercentile(b, 2.5):.3f}, {np.nanpercentile(b, 97.5):.3f}]")
            oof = {}
            for m, parts in MODELS.items():
                X = np.array([sum((F[p](r) for p in parts), []) for r in S], float)
                p = np.zeros(len(S))
                for k in range(5):
                    tr, te = fold != k, fold == k
                    med = np.nan_to_num(np.nanmedian(X[tr], axis=0))
                    Xi = np.where(np.isnan(X), med, X)
                    mu, sd = Xi[tr].mean(0), Xi[tr].std(0)
                    Z = (Xi - mu) / np.where(sd < 1e-9, 1, sd)
                    w = fit(Z[tr], y[tr]) if len(set(y[tr])) == 2 else np.zeros(X.shape[1] + 1)
                    p[te] = Z[te] @ w[1:] + w[0]
                oof[m] = p
                b = [fast_auc(p[i], y[i]) for i in sets]
                print(f"   model: {m:51s} {fast_auc(p, y):.3f} [{np.nanpercentile(b, 2.5):.3f}, {np.nanpercentile(b, 97.5):.3f}]")
            for a_, b_ in (("system + text + loudness + Hume", "system + text + loudness"), ("Hume + loudness", "loudness (level and change from caller's earlier turns)"),
                           ("Hume + loudness", "Hume")):
                d = [fast_auc(oof[a_][i], y[i]) - fast_auc(oof[b_][i], y[i]) for i in sets]
                print(f"   {a_}  minus  {b_.split(' (')[0]}: {fast_auc(oof[a_], y) - fast_auc(oof[b_], y):+.3f} [{np.nanpercentile(d, 2.5):+.3f}, {np.nanpercentile(d, 97.5):+.3f}]")


if __name__ == "__main__":
    main()
