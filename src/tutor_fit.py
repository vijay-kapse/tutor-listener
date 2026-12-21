"""Fit the tutor rule's line T on the development clips (PREREG.md Step 12). Development clips only; no Hume call.

  tutor_fit.py    prints the fit, writes tutor_rule.json in the repo root (refuses if it is already committed)

Truth: Step 2 fluency truth. needs easing = fewer than 3 of 5 experts scored fluency 8 or more.
Cost: carrying on past a learner who needs easing = 3 (missed); an ease-off for one who does not = 1 (needless).
Fit set: the 400 development clips minus the 9 whose utt is among the owner's 60 (391).
Line: grid of T in steps of 0.01 (ease off when score >= T); each T that has neighbours 0.02 either way is rated by the dearer
of the costs at T-0.02 and T+0.02 ("the line whose worst neighbour is cheapest"); ties: the middle of the tied run of grid
points (even length: the lower of the two middle points; several runs: the longest, then the lowest).
Three scores, same costs and method:
  S                    the Step 9 score from Hume's TUTOR_V1 answers
  timing model         Step 11's no-script timing model (tutor_timing.feats(..., "timing", scripted=False), logistic, L2 C=1)
                       fitted on all 400 development clips as in Step 11, on the fluency truth; score = chance of needing
                       easing = 1 - sigmoid(linear predictor)
  timed judge          Claude Haiku, timed transcript, no script (tutor_timing.judge_call("timed")); score = 1 - its p;
                       a reply without a number counts as p = 0.5
"""
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tutor  # noqa: E402
import tutor_timing as TT  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PRIV = ROOT / "results" / "private"
COST_MISS, COST_NEEDLESS = 3, 1
NEIGHBOUR = 2          # grid steps = 0.02


def need_easing(rows):
    """True when fewer than 3 of 5 experts scored fluency 8 or more (Step 2 fluency truth, as tutor_timing.truths)."""
    return ~TT.truths(rows)[1]


def counts(score, need, T):
    """caught, missed, needless, correct (carry on for a learner who does not need easing)."""
    score, need = np.asarray(score, float), np.asarray(need, bool)
    ease = score >= T
    return {"caught": int((ease & need).sum()), "missed": int((~ease & need).sum()),
            "needless": int((ease & ~need).sum()), "correct": int((~ease & ~need).sum())}


def cost_of(c):
    return COST_MISS * c["missed"] + COST_NEEDLESS * c["needless"]


def grid_costs(score, need):
    return [cost_of(counts(score, need, round(k / 100, 2))) for k in range(0, 101)]


def choose_line(score, need):
    """Returns (T, info). T is a multiple of 0.01 from 0.02 to 0.98."""
    cost = grid_costs(score, need)
    ks = list(range(NEIGHBOUR, 101 - NEIGHBOUR))
    worst = {k: max(cost[k - NEIGHBOUR], cost[k + NEIGHBOUR]) for k in ks}
    best = min(worst.values())
    tied = [k for k in ks if worst[k] == best]
    runs, run = [], [tied[0]]
    for k in tied[1:]:
        if k == run[-1] + 1:
            run.append(k)
        else:
            runs.append(run)
            run = [k]
    runs.append(run)
    run = max(runs, key=lambda r: (len(r), -r[0]))
    k = run[(len(run) - 1) // 2]
    return round(k / 100, 2), {"cost": cost, "worst": worst[k], "n_runs": len(runs), "run": [round(run[0] / 100, 2), round(run[-1] / 100, 2)]}


def auc_need(score, need):
    return TT.auc(np.asarray(score, float), np.asarray(need).astype(int))


# ---- the two comparison scores ---------------------------------------------------------------------------------
def timing_model(dev_t):
    """Fitted on the 400 development clips (rows already with_timing). Returns a function rows_with_timing -> chance of needing easing."""
    X, _ = TT.feats(dev_t, "timing", scripted=False)
    good = TT.truths(dev_t)[1]
    mdl = TT.Logit().fit(X, good)

    def f(rows):
        return 1.0 / (1.0 + np.exp(mdl.score(TT.feats(rows, "timing", scripted=False)[0])))
    return f


def judge_ease(rows_t):
    """1 - p of the timed no-script judge (p = 0.5 when the reply has no number)."""
    with ThreadPoolExecutor(8) as ex:
        res = list(ex.map(lambda r: TT.judge_call("timed", r), rows_t))
    return np.array([0.5 if x["p"] is None else 1.0 - x["p"] for x in res]), sum(x["p"] is None for x in res)


def show_curve(name, score, need, T, info):
    cost = info["cost"]
    k = int(round(T * 100))
    print(f"\n{name}: chosen line {T:.2f}; cost {cost[k]}; worst neighbour (+-0.02) {info['worst']}; "
          f"tied run {info['run'][0]:.2f} to {info['run'][1]:.2f} ({info['n_runs']} run(s) tied)")
    print("  cost curve, line: " + " ".join(f"{(k + d) / 100:.2f}" for d in range(-5, 6)))
    print("  cost curve, cost: " + " ".join(f"{cost[k + d]:>4}" for d in range(-5, 6)))
    c = counts(score, need, T)
    print(f"  at {T:.2f}: caught {c['caught']}, missed {c['missed']}, needless {c['needless']}, correct {c['correct']}")
    return c


def main():
    rp = ROOT / "tutor_rule.json"
    if subprocess.run(["git", "-C", str(ROOT), "log", "--oneline", "--", "tutor_rule.json"], capture_output=True, text=True).stdout.strip():
        sys.exit("REFUSED: tutor_rule.json is already committed; the rule is frozen")
    dev0 = json.loads((PRIV / "dev400.json").read_text())
    assert len(dev0) == 400 and all(r["split"] == "dev" for r in dev0)
    man = json.loads((PRIV / "duo_probe_manifest.json").read_text())["clips"]
    own = {r["utt"] for r in man}
    hume = json.loads((PRIV / "tutor_dev.json").read_text())
    assert all(r["utt"] in hume for r in dev0), "tutor_dev.json does not cover all 400 development clips"
    dev_t = TT.with_timing(dev0)
    fit_rows = [r for r in dev_t if r["utt"] not in own]
    assert len(dev_t) - len(fit_rows) == 9 and len(fit_rows) == 391, (len(dev_t), len(fit_rows))
    need = need_easing(fit_rows)
    S = np.array([hume[r["utt"]]["S"] for r in fit_rows])
    assert np.allclose(S, [tutor.score(hume[r["utt"]]) for r in fit_rows])
    tm = timing_model(dev_t)
    P_t = tm(fit_rows)
    P_j, nonej = judge_ease(fit_rows)
    print(f"development clips used {len(fit_rows)} (400 minus 9 in the owner's 60); need easing {int(need.sum())}, "
          f"do not {int((~need).sum())}; judge replies without a number {nonej}")
    print(f"costs: missed {COST_MISS}, needless {COST_NEEDLESS}. Always ease off costs {int((~need).sum())}; never costs {COST_MISS * int(need.sum())}")
    out = {}
    for name, sc in (("S (Hume, TUTOR_V1)", S), ("timing model (no script)", P_t), ("timed judge (no script)", P_j)):
        T, info = choose_line(sc, need)
        c = show_curve(name, sc, need, T, info)
        out[name] = (T, info, c)
    print("\ndevelopment AUC for needs easing (fluency truth), 391 clips: "
          f"S {auc_need(S, need):.3f}; timing model {auc_need(P_t, need):.3f}; timed judge {auc_need(P_j, need):.3f}")
    T, info, c = out["S (Hume, TUTOR_V1)"]
    Tt, it, ct = out["timing model (no script)"]
    Tj, ij, cj = out["timed judge (no script)"]
    qs = [dict({"key": k}, **{kk: vv for kk, vv in q.items()}) for k, q in tutor.TUTOR_V1.items()]
    rule = {"T": T, "kind_slow": tutor.KIND_SLOW, "cost_miss": COST_MISS, "cost_needless": COST_NEEDLESS,
            "fitted_on": f"{len(fit_rows)} development clips (400 minus the 9 in the owner's 60); truth: fewer than 3 of 5 experts "
                         f"scored fluency 8 or more ({int(need.sum())} need easing)",
            "dev_cost": cost_of(c), "dev_table": c, "worst_neighbour_cost": info["worst"],
            "timing_line": Tt, "timing_dev_cost": cost_of(ct), "timing_worst_neighbour_cost": it["worst"], "timing_dev_table": ct,
            "judge_line": Tj, "judge_dev_cost": cost_of(cj), "judge_worst_neighbour_cost": ij["worst"], "judge_dev_table": cj,
            "questions": qs, "context": tutor.CONTEXT,
            "note": "Ease off when the score is at or above the line. S = mean of P(hesitant), P(struggling), 1 - confident/4. "
                    "timing_line applies to the chance of needing easing from the Step 11 no-script timing model (logistic on "
                    "fluency truth, fitted on the 400 development clips, tutor_fit.timing_model); judge_line applies to 1 - p "
                    "of the Haiku timed no-script judge. Tied run: middle point, lower of two for even runs."}
    rp.write_text(json.dumps(rule, indent=1) + "\n")
    print(f"\nwrote {rp} (not committed)")


if __name__ == "__main__":
    main()
