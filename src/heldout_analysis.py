"""Held-out analysis, exactly the list in PREREG.md step 2 (items 1-4 and 7).

  heldout_analysis.py <results name>      e.g. test_rest

Everything is computed from results/private/<name>.json with the frozen rule. Intervals are
95%, from 2,000 bootstrap resamples of speakers (clips from one speaker are not independent).
Output: printed, and saved to results/private/<name>_report.json. Private: see PREREG.md.
"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.stats import rankdata, spearmanr

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rule

ROOT = Path(__file__).resolve().parent.parent
B = 2000


def auc(score, y):
    pos, neg = score[y == 1], score[y == 0]
    if len(pos) == 0 or len(neg) == 0:
        return np.nan
    r = rankdata(np.concatenate([pos, neg]))
    return float((r[:len(pos)].sum() - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg)))


def boot(stat, spk, rng):
    """stat(idx) -> float or tuple. Resample speakers with replacement."""
    ids = np.unique(spk)
    by = {s: np.flatnonzero(spk == s) for s in ids}
    out = []
    for _ in range(B):
        idx = np.concatenate([by[s] for s in rng.choice(ids, size=len(ids), replace=True)])
        out.append(stat(idx))
    a = np.array(out, float)
    return np.nanpercentile(a, [2.5, 97.5], axis=0)


def fmt(v, lo, hi, d=3):
    return f"{v:.{d}f} [{lo:.{d}f}, {hi:.{d}f}]"


def main():
    name = sys.argv[1]
    rows = json.load(open(ROOT / "results" / "private" / f"{name}.json"))
    P = rule.PARAMS
    rng = np.random.default_rng(762)
    rep = {"name": name, "n": len(rows), "speakers": len({r["spk"] for r in rows})}
    has_az = np.array([r.get("az_pron") is not None for r in rows])
    has_stt = np.array([r.get("stt_wer") is not None for r in rows])
    print(f"{name}: {len(rows)} clips, {rep['speakers']} speakers | phoneme score present on {has_az.sum()}, transcript on {has_stt.sum()}")
    keep = has_az & has_stt
    R = [r for r, k in zip(rows, keep) if k]
    rep["n_complete"] = len(R)
    spk = np.array([r["spk"] for r in R])
    E = np.array([r["accuracy"] for r in R], float)
    F = np.array([r["fluency"] for r in R], float)
    pe = np.array([r["h_understand_probs"][3] + r["h_understand_probs"][4] for r in R])
    az = np.array([r["az_pron"] for r in R], float)
    wer = np.array([r["stt_wer"] for r in R], float)
    wps = np.array([r["wps"] for r in R], float)
    votes = (E >= 7).sum(axis=1)
    y = (votes >= 3).astype(int)
    yf = ((F >= 8).sum(axis=1) >= 3).astype(int)
    print(f"complete rows {len(R)} | share good (accuracy) {y.mean():.3f} | share good (fluency) {yf.mean():.3f}")

    # 1. AUC with speaker-clustered intervals
    print("\n1. AUC for 'good'")
    rep["auc"] = {}
    systems = {"hume share finding it easy": pe, "azure pronunciation score": az, "transcript word error rate": -wer, "words per second": wps}
    for tgt, yy in (("accuracy >= 7, 3 of 5 experts", y), ("fluency >= 8, 3 of 5 experts", yf)):
        rep["auc"][tgt] = {}
        for label, s in systems.items():
            v = auc(s, yy)
            lo, hi = boot(lambda i: auc(s[i], yy[i]), spk, rng)
            rep["auc"][tgt][label] = [v, float(lo), float(hi)]
            print(f"   {tgt:32s} {label:28s} {fmt(v, lo, hi)}")
        d = auc(pe, yy) - auc(az, yy)
        lo, hi = boot(lambda i: auc(pe[i], yy[i]) - auc(az[i], yy[i]), spk, rng)
        rep["auc"][tgt]["hume minus azure"] = [d, float(lo), float(hi)]
        print(f"   {tgt:32s} {'hume minus azure':28s} {fmt(d, lo, hi)}")

    # 2. cost of the frozen rule against the same rule built on the phoneme score
    print("\n2. Cost per attempt (a false pass = 3 needless repeats)")
    def sig(r):
        return ({"noise": r["h_noise"], "understand_probs": r["h_understand_probs"], "understand": r["h_understand"],
                 "words_clear": r["h_words_clear"], "p_slow": r["h_pace_probs"].get("Slow", 0.0), "pause": r["h_pause"],
                 "monotone": r["h_monotone"], "effort": r["h_effort"]},
                {"pron": r.get("az_pron"), "worst_word": r.get("az_worst_word"), "worst_word_acc": r.get("az_min_word")})
    D = [rule.decide(*sig(r)) for r in R]
    rule_pass = np.array([d["decision"] == "pass" for d in D])
    az_pass = az >= P["az_pass"]
    fpc = P["fp_cost"]
    cost = lambda m, i=slice(None): float((fpc * (m[i] & (y[i] == 0)).sum() + (~m[i] & (y[i] == 1)).sum()) / len(y[i]))
    rep["cost"] = {}
    for label, m in (("frozen rule", rule_pass), ("phoneme score alone", az_pass), ("pass everyone", np.ones(len(y), bool)), ("pass no one", np.zeros(len(y), bool))):
        lo, hi = boot(lambda i: cost(m, i), spk, rng)
        fp, fr = int((m & (y == 0)).sum()), int((~m & (y == 1)).sum())
        rep["cost"][label] = {"pass_rate": float(m.mean()), "false_pass": fp, "needless_repeat": fr, "cost": [cost(m), float(lo), float(hi)]}
        print(f"   {label:22s} pass rate {m.mean():.3f}  false passes {fp:4d}  needless repeats {fr:4d}  cost {fmt(cost(m), lo, hi)}")
    lo, hi = boot(lambda i: cost(rule_pass, i) - cost(az_pass, i), spk, rng)
    rep["cost"]["rule minus phoneme score"] = [cost(rule_pass) - cost(az_pass), float(lo), float(hi)]
    print(f"   rule minus phoneme score alone: {fmt(cost(rule_pass) - cost(az_pass), lo, hi)}")
    both = rule_pass & az_pass
    lo, hi = boot(lambda i: cost(both, i), spk, rng)
    rep["cost"]["pass only when both pass"] = {"pass_rate": float(both.mean()), "cost": [cost(both), float(lo), float(hi)]}
    print(f"   (not in the plan, for information) pass only when both pass: pass rate {both.mean():.3f} cost {fmt(cost(both), lo, hi)}")

    # 3. vote-share check
    print("\n3. Hume's share against the experts' vote share")
    share = votes / 5
    edges = [0, 0.2, 0.4, 0.6, 0.8, 1.0001]
    rep["vote_share"] = {"spearman": float(spearmanr(pe, share)[0]), "mean_abs_gap": float(np.mean(np.abs(pe - share))), "bins": []}
    print(f"   Spearman {rep['vote_share']['spearman']:.3f} | mean absolute gap {rep['vote_share']['mean_abs_gap']:.3f}")
    for a, b in zip(edges[:-1], edges[1:]):
        m = (pe >= a) & (pe < b)
        if m.sum():
            row = {"bin": [a, min(b, 1.0)], "n": int(m.sum()), "mean_p_easy": float(pe[m].mean()), "vote_share": float(share[m].mean()),
                   "experts_split": float(((votes[m] == 2) | (votes[m] == 3)).mean())}
            rep["vote_share"]["bins"].append(row)
            print(f"   {a:.1f}-{min(b, 1.0):.1f}  n={row['n']:4d}  hume {row['mean_p_easy']:.3f}  experts {row['vote_share']:.3f}  experts split 2-3 {row['experts_split']:.2f}")
    band = (pe >= P["t_lo"]) & (pe < P["t_pass"])
    sp = (votes == 2) | (votes == 3)
    rep["split_band"] = {"share": float(band.mean()), "experts_split_inside": float(sp[band].mean()), "experts_split_outside": float(sp[~band].mean())}
    print(f"   split band holds {band.mean():.3f} of attempts; experts split inside {sp[band].mean():.3f}, outside {sp[~band].mean():.3f}")

    # 4. one expert against the other four; the model against the same four
    print("\n4. One expert against the other four, and the model against the same four (Spearman, sentence accuracy)")
    und = np.array([r["h_understand"] for r in R])
    ex, mo, azr = [], [], []
    for k in range(5):
        others = np.delete(E, k, axis=1).mean(axis=1)
        ex.append(spearmanr(E[:, k], others)[0]); mo.append(spearmanr(und, others)[0]); azr.append(spearmanr(az, others)[0])
    rep["expert_vs_others"] = {"expert": [float(v) for v in ex], "hume": [float(v) for v in mo], "azure": [float(v) for v in azr]}
    print("   expert:", [round(float(v), 3) for v in ex], "mean", round(float(np.mean(ex)), 3))
    print("   hume:  ", [round(float(v), 3) for v in mo], "mean", round(float(np.mean(mo)), 3))
    print("   azure: ", [round(float(v), 3) for v in azr], "mean", round(float(np.mean(azr)), 3))

    # 7. coach-queue yield
    print("\n7. Coach queue: share of the top k where a person adds something")
    adds = sp | (rule_pass != (y == 1))
    order = sorted(range(len(D)), key=lambda i: (not D[i]["coach"], -D[i]["queue_score"]))
    coach = np.array([d["coach"] for d in D])
    rep["queue"] = {"base": float(adds.mean()), "coach_share": float(coach.mean()), "yield_in_queue": float(adds[coach].mean()) if coach.any() else None,
                    "caught": float(adds[coach].sum() / max(1, adds.sum())), "top": {}}
    print(f"   over all clips {adds.mean():.3f} | coach queue is {coach.mean():.3f} of attempts, yield inside it {rep['queue']['yield_in_queue']:.3f}, holds {rep['queue']['caught']:.3f} of all such clips")
    for k in (10, 20, 50, 100):
        if k <= len(order):
            rep["queue"]["top"][k] = float(adds[order[:k]].mean())
            print(f"   top {k:3d}: {adds[order[:k]].mean():.3f}")
    import collections
    rep["decisions"] = dict(collections.Counter(d["decision"] for d in D)); rep["fixes"] = dict(collections.Counter(str(d["fix"]) for d in D))
    rep["flags"] = dict(collections.Counter(f for d in D for f in d["flags"]))
    print("   decisions", rep["decisions"], "| fixes", rep["fixes"], "| flags", rep["flags"])

    # Added after the plan (20 December): a slow, halting attempt is also a long clip, so clip
    # length alone separates good from weak attempts. Compare the systems inside length bands.
    print("\nextra. Clip length")
    dur = np.array([r["dur"] for r in R])
    nw = np.array([r["n_words"] for r in R], float)

    def banded(s, i):
        tot = w = 0.0
        for lo_, hi_ in ((0, 3), (3, 4), (4, 5), (5, 7), (7, 99)):
            m = (dur[i] >= lo_) & (dur[i] < hi_)
            yy = y[i][m]
            pairs = yy.sum() * (len(yy) - yy.sum())
            if pairs:
                tot += auc(s[i][m], yy) * pairs
                w += pairs
        return tot / w if w else np.nan
    allc = np.arange(len(y))
    rep["length"] = {"auc_clip_length": auc(-dur, y), "auc_word_count": auc(-nw, y), "within_band": {}}
    print(f"   AUC from clip length alone {auc(-dur, y):.3f}; from word count alone {auc(-nw, y):.3f}")
    for label, s_ in (("hume", pe), ("azure", az)):
        lo, hi = boot(lambda i: banded(s_, i), spk, rng)
        rep["length"]["within_band"][label] = [banded(s_, allc), float(lo), float(hi)]
        print(f"   AUC inside five length bands, {label}: {fmt(banded(s_, allc), lo, hi)}")
    lo, hi = boot(lambda i: banded(pe, i) - banded(az, i), spk, rng)
    rep["length"]["within_band"]["hume minus azure"] = [banded(pe, allc) - banded(az, allc), float(lo), float(hi)]
    print(f"   hume minus azure inside bands: {fmt(banded(pe, allc) - banded(az, allc), lo, hi)}")

    # speed and cost
    lat = np.array([r["h_latency"] for r in R]) * 1000
    tok = np.array([r["h_tokens"] for r in R])
    azl = np.array([r["az_latency"] for r in R if r.get("az_latency")]) * 1000
    rep["speed"] = {"hume_ms_p50": float(np.percentile(lat, 50)), "hume_ms_p95": float(np.percentile(lat, 95)),
                    "azure_ms_p50": float(np.percentile(azl, 50)), "azure_ms_p95": float(np.percentile(azl, 95)),
                    "tokens_median": float(np.median(tok)), "usd_per_attempt": float(tok.mean() * 0.47 / 1e6)}
    print("\nspeed and cost:", {k: round(v, 5) for k, v in rep["speed"].items()})
    (ROOT / "results" / "private" / f"{name}_report.json").write_text(json.dumps(rep, indent=1))


if __name__ == "__main__":
    main()
