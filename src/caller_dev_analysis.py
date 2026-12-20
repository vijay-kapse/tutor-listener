"""Development-set analysis for the caller hand-off use case (PREREG step 4). Development calls only.

  caller_dev_analysis.py     prints the report, writes results/private/caller_dev_report.json
All intervals: 2,000 bootstrap resamples of calls (seed 762), 2.5 and 97.5 percentiles.
"""
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.stats import rankdata, spearmanr

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402
import caller_kill as ck  # noqa: E402

ROOT = caller.ROOT
B = 2000
SEED = 762
REPORT = {}
NAN = float("nan")


def fmt(x):
    return "   n/a" if x is None or np.isnan(x) else f"{x:.3f}"


def ci(a):
    a = np.asarray(a, float)
    a = a[~np.isnan(a)]
    return (float(np.percentile(a, 2.5)), float(np.percentile(a, 97.5))) if len(a) > 20 else (NAN, NAN)


def fa(point, boot):
    lo, hi = ci(boot)
    return f"{fmt(point)} [{fmt(lo)}, {fmt(hi)}]"


def fast_auc(s, y):
    y = np.asarray(y)
    n1 = int(y.sum()); n0 = len(y) - n1
    if n1 == 0 or n0 == 0:
        return NAN
    r = rankdata(s)
    return float((r[y == 1].sum() - n1 * (n1 + 1) / 2) / (n1 * n0))


def load():
    scribe = json.loads((ROOT / "results" / "private" / "caller_dev_scribe.json").read_text())
    dev = {r["clip"]: r for r in json.loads((ROOT / "results" / "private" / "caller_dev.json").read_text())}
    allrows = caller.adults()
    rows = []
    for r in allrows:
        if r["split"] != "dev":
            continue
        if r["clip"] in dev and r["emotion"] and r["dur"] >= 1.0:
            o = dev[r["clip"]]
            x = dict(r)
            x["hume"] = o["hume"]
            x["stt"] = scribe.get(r["clip"])
            x["th"] = o.get("text_turn_haiku")
            x["hh"] = o.get("text_hist_haiku")
            rows.append(x)
    assert all(r["split"] == "dev" for r in rows)
    return rows, [r for r in allrows if r["split"] == "dev"]


def val(r, name):
    h = r["hume"]
    f = {
        "Hume upset": lambda: h["upset"],
        "Hume P(upset>=4)": lambda: h["upset_probs"][3] + h["upset_probs"][4],
        "Hume frustrated": lambda: h["frustrated"],
        "Hume raised": lambda: h["raised"],
        "Hume deliberate": lambda: h["deliberate"],
        "Hume tone Irritated+Angry": lambda: h["tone"].get("Irritated", 0) + h["tone"].get("Angry", 0),
        "system n_reprompts": lambda: r["n_reprompts"],
        "system pct_reprompts": lambda: r["pct_reprompts"],
        "system n_asr_rej": lambda: r["n_asr_rej"],
        "system 1-asr_conf": lambda: None if r["asr_conf"] is None else 1 - r["asr_conf"],
        "text_turn_haiku": lambda: r["th"],
        "text_hist_haiku": lambda: r["hh"],
        "loudness dB": lambda: r["loud"],
        "clip length": lambda: r["dur"],
    }[name]()
    return NAN if f is None else float(f)


SCORERS = ["Hume upset", "Hume P(upset>=4)", "Hume frustrated", "Hume raised", "Hume deliberate", "Hume tone Irritated+Angry",
           "system n_reprompts", "system pct_reprompts", "system n_asr_rej", "system 1-asr_conf", "text_turn_haiku",
           "text_hist_haiku", "loudness dB", "clip length"]


class Boot:
    """Call-level resamples, shared by every comparison so differences are paired."""
    def __init__(self, calls):
        self.calls = sorted(set(calls))
        rng = np.random.default_rng(SEED)
        self.draws = [rng.integers(0, len(self.calls), len(self.calls)) for _ in range(B)]

    def index_sets(self, call_of):
        per = defaultdict(list)
        for i, c in enumerate(call_of):
            per[c].append(i)
        per = [np.array(per.get(c, []), int) for c in self.calls]
        return [np.concatenate([per[j] for j in d]) for d in self.draws]


def auc_boot(s, y, sets):
    return np.array([fast_auc(s[i], y[i]) for i in sets])


def main():
    rows, all_dev = load()
    for r in rows:
        r["loud"] = ck.loud(ROOT / r["wav"])
    calls_all = sorted({r["call"] for r in all_dev})
    print(f"development clips analysed: {len(rows)}; development calls with any adult turn: {len(calls_all)}")
    miss = {n: sum(np.isnan(val(r, n)) for r in rows) for n in SCORERS}
    print("missing values by scorer:", {k: v for k, v in miss.items() if v} or "none")
    REPORT["missing"] = miss

    # 1 counts
    import re
    grp4 = lambda t: "angry+veryAngry" if t in ("angry", "veryAngry") else t  # noqa: E731
    br = Counter(grp4(r["emotion"]) for r in rows if re.search(r"\[[^\]]*\]", r["stt"] or ""))
    tot = Counter(grp4(r["emotion"]) for r in rows)
    print("Scribe text with a bracketed audio-event tag, by listener tag (tagged / all clips of that tag):",
          {t: f"{br[t]} / {tot[t]}" for t in ("neutral", "slightlyAngry", "angry+veryAngry", "garbage", "friendly")})
    REPORT["bracket_tags"] = {t: [br[t], tot[t]] for t in tot}
    print("\n1. COUNTS")
    tags = Counter(r["emotion"] for r in rows)
    ctags = {t: len({r["call"] for r in rows if r["emotion"] == t}) for t in tags}
    print("   clips by tag:", dict(tags))
    print("   calls:", len({r["call"] for r in rows}), "| calls containing each tag:", ctags)
    REPORT["counts"] = {"clips_by_tag": dict(tags), "calls": len({r["call"] for r in rows}), "calls_with_tag": ctags}

    # 2 targets
    def hot(r): return 1 if r["emotion"] in ("angry", "veryAngry") else 0
    def anyy(r): return 1 if r["emotion"] in ("slightlyAngry", "angry", "veryAngry") else 0
    T = {}
    T["HOT"] = ([r for r in rows if r["emotion"] in ("neutral", "angry", "veryAngry")], hot)
    T["ANY"] = ([r for r in rows if r["emotion"] in ("neutral", "slightlyAngry", "angry", "veryAngry")], anyy)
    T["IQLOW"] = ([r for r in rows if r["emotion"] not in ("garbage", "friendly") and len(r["iq"]) == 3],
                  lambda r: 1 if sum(v <= 2 for v in r["iq"]) >= 2 else 0)
    print("\n2. TARGETS (turn level)")
    TD = {}
    for k, (S, f) in T.items():
        y = np.array([f(r) for r in S])
        TD[k] = (S, y)
        print(f"   {k}: {len(S)} clips, {int(y.sum())} positive, {len(S) - int(y.sum())} negative, {len({r['call'] for r in S})} calls, "
              f"{len({r['call'] for r in S if f(r)})} calls with a positive")
        REPORT.setdefault("targets", {})[k] = {"n": len(S), "pos": int(y.sum()), "calls": len({r["call"] for r in S}),
                                               "calls_pos": len({r["call"] for r in S if f(r)})}
    boot = Boot(calls_all)

    # 3 AUCs
    print("\n3. AUC [95% interval, resampling calls]; difference = Hume upset minus scorer")
    REPORT["auc"] = {}
    for k, (S, y) in TD.items():
        call_of = [r["call"] for r in S]
        sets = boot.index_sets(call_of)
        bs = {}
        print(f"\n   target {k} ({int(y.sum())} positive of {len(S)})")
        for n in SCORERS:
            s = np.array([val(r, n) for r in S])
            ok = ~np.isnan(s)
            if len(set(y[ok])) < 2:
                print(f"     {n:28s} n/a"); continue
            sc = np.where(ok, s, np.nanmedian(s))
            # rows with missing values are dropped inside each resample
            bs[n] = np.array([fast_auc(s[i][ok[i]], y[i][ok[i]]) for i in sets])
            pt = ck.auc(s[ok], y[ok])
            assert abs(pt - fast_auc(s[ok], y[ok])) < 1e-9
            bs[n + "_pt"] = pt
        for n in SCORERS:
            if n not in bs: continue
            line = f"     {n:28s} {fa(bs[n + '_pt'], bs[n])}"
            rec = {"auc": bs[n + "_pt"], "ci": ci(bs[n])}
            if not n.startswith("Hume upset") and n != "Hume upset":
                d = bs["Hume upset"] - bs[n]
                dp = bs["Hume upset_pt"] - bs[n + "_pt"]
                line += f"   diff {fa(dp, d)}"
                rec["diff_vs_hume_upset"] = {"diff": dp, "ci": ci(d)}
            REPORT["auc"].setdefault(k, {})[n] = rec
            print(line)

    # 4 within-call AUC
    print("\n4. WITHIN-CALL AUC (pairs from the same call only)")
    REPORT["within_call"] = {}
    for k in ("HOT", "ANY"):
        S, y = TD[k]
        calls = np.array([r["call"] for r in S])
        print(f"   target {k}")
        for n in ["Hume upset", "system n_reprompts", "text_hist_haiku", "loudness dB"]:
            s = np.array([val(r, n) for r in S])
            wins = {}; pairs = {}
            for c in boot.calls:
                m = (calls == c) & ~np.isnan(s)
                p, q = s[m & (y == 1)], s[m & (y == 0)]
                if len(p) and len(q):
                    wins[c] = float(((p[:, None] > q[None, :]).sum() + 0.5 * (p[:, None] == q[None, :]).sum()))
                    pairs[c] = len(p) * len(q)
            W = np.array([wins.get(c, 0.0) for c in boot.calls]); P = np.array([pairs.get(c, 0) for c in boot.calls], float)
            pt = W.sum() / P.sum()
            bt = []
            for d in boot.draws:
                if P[d].sum() > 0: bt.append(W[d].sum() / P[d].sum())
            print(f"     {n:22s} {fa(pt, bt)}   calls {len(wins)}, pairs {int(P.sum())}")
            REPORT["within_call"].setdefault(k, {})[n] = {"auc": pt, "ci": ci(bt), "calls": len(wins), "pairs": int(P.sum())}

    # 5 sensitivity
    print("\n5. SENSITIVITY: HOT AUC after dropping the two calls with most HOT clips")
    S, y = TD["HOT"]
    cnt = Counter(r["call"] for r, yy in zip(S, y) if yy)
    drop = [c for c, _ in cnt.most_common(2)]
    print("   dropped calls:", {c: cnt[c] for c in drop})
    keep = np.array([r["call"] not in drop for r in S])
    S2 = [r for r, k_ in zip(S, keep) if k_]; y2 = y[keep]
    print(f"   remaining: {int(y2.sum())} HOT vs {len(y2) - int(y2.sum())} neutral, {len({r['call'] for r in S2 if r['emotion'] != 'neutral'})} calls with HOT")
    boot2 = Boot([c for c in calls_all if c not in drop])
    sets = boot2.index_sets([r["call"] for r in S2])
    REPORT["sensitivity"] = {"dropped": {c: cnt[c] for c in drop}}
    for n in SCORERS:
        s = np.array([val(r, n) for r in S2]); ok = ~np.isnan(s)
        bt = [fast_auc(s[i][ok[i]], y2[i][ok[i]]) for i in sets]
        pt = fast_auc(s[ok], y2[ok])
        print(f"     {n:28s} {fa(pt, bt)}")
        REPORT["sensitivity"][n] = {"auc": pt, "ci": ci(bt)}

    # 6 combination
    print("\n6. COMBINATION: grouped 5-fold CV by call, ridge logistic (L2 1e-2) on standardised inputs; out-of-fold AUC")
    FS = {
        "system": ["system n_reprompts", "system pct_reprompts", "system n_asr_rej", "system 1-asr_conf"],
        "text": ["text_turn_haiku", "text_hist_haiku"],
        "hume": ["Hume upset", "Hume frustrated", "Hume raised", "Hume deliberate", "Hume tone Irritated+Angry"],
    }
    MODELS = {"(a) system": FS["system"], "(b) text": FS["text"], "(c) Hume": FS["hume"],
              "(d) system+text": FS["system"] + FS["text"], "(e) Hume+system": FS["hume"] + FS["system"],
              "(f) all": FS["hume"] + FS["system"] + FS["text"]}

    def fit(X, y):
        w0 = np.zeros(X.shape[1] + 1)
        def f(w):
            z = X @ w[1:] + w[0]
            nll = np.mean(np.logaddexp(0, z) - y * z)
            g = (1 / (1 + np.exp(-z)) - y)
            return nll + 1e-2 * np.sum(w[1:] ** 2), np.concatenate([[g.mean()], X.T @ g / len(y) + 2e-2 * w[1:]])
        return minimize(f, w0, jac=True, method="L-BFGS-B").x

    REPORT["combination"] = {}
    for k, (S, y) in TD.items():
        call_of = np.array([r["call"] for r in S])
        uc = sorted(set(call_of))
        perm = np.random.default_rng(SEED).permutation(len(uc))
        fold_of = {uc[j]: i % 5 for i, j in enumerate(perm)}
        fold = np.array([fold_of[c] for c in call_of])
        sets = Boot(calls_all).index_sets(call_of)
        oof = {}
        for m, feats in MODELS.items():
            X = np.array([[val(r, n) for n in feats] for r in S])
            p = np.zeros(len(S))
            for f_ in range(5):
                tr, te = fold != f_, fold == f_
                if len(set(y[tr])) < 2:
                    p[te] = 0.5; continue
                med = np.nanmedian(X[tr], axis=0)
                med = np.where(np.isnan(med), 0, med)
                Xi = np.where(np.isnan(X), med, X)
                mu, sd = Xi[tr].mean(0), Xi[tr].std(0)
                sd = np.where(sd < 1e-9, 1, sd)
                Z = (Xi - mu) / sd
                w = fit(Z[tr], y[tr].astype(float))
                p[te] = Z[te] @ w[1:] + w[0]
            oof[m] = p
        bs = {m: np.array([fast_auc(oof[m][i], y[i]) for i in sets]) for m in MODELS}
        pt = {m: fast_auc(oof[m], y) for m in MODELS}
        print(f"\n   target {k} ({int(y.sum())} positive of {len(S)}, {len(uc)} calls)")
        REPORT["combination"][k] = {}
        for m in MODELS:
            print(f"     {m:18s} {fa(pt[m], bs[m])}")
            REPORT["combination"][k][m] = {"auc": pt[m], "ci": ci(bs[m])}
        for a_, b_ in (("(e) Hume+system", "(a) system"), ("(f) all", "(d) system+text")):
            d = bs[a_] - bs[b_]
            print(f"     {a_} minus {b_}: {fa(pt[a_] - pt[b_], d)}")
            REPORT["combination"][k][f"{a_} minus {b_}"] = {"diff": pt[a_] - pt[b_], "ci": ci(d)}

    # 7 vote share
    print("\n7. VOTE SHARE (clips with three listener scores)")
    V = [r for r in rows if len(r["iq"]) == 3]
    p3 = np.array([sum(r["hume"]["upset_probs"][2:]) for r in V])
    le2 = np.array([np.mean([v <= 2 for v in r["iq"]]) for r in V]); le3 = np.array([np.mean([v <= 3 for v in r["iq"]]) for r in V])
    b = np.minimum((p3 * 5).astype(int), 4)
    print(f"   {len(V)} clips. bin of Hume P(upset 3-5)     n   mean Hume   share<=2   share<=3")
    REPORT["vote_share"] = {"bins": []}
    for i in range(5):
        m = b == i
        if m.sum():
            print(f"   [{i * .2:.1f}, {(i + 1) * .2:.1f}{']' if i == 4 else ')'}                      {int(m.sum()):6d}   {p3[m].mean():8.3f}   {le2[m].mean():8.3f}   {le3[m].mean():8.3f}")
            REPORT["vote_share"]["bins"].append({"bin": i, "n": int(m.sum()), "hume": float(p3[m].mean()), "le2": float(le2[m].mean()), "le3": float(le3[m].mean())})
        else:
            print(f"   [{i * .2:.1f}, {(i + 1) * .2:.1f})                      {0:6d}")
    low = np.array([5 - np.mean(r["iq"]) for r in V])
    for n in ("Hume upset", "system n_reprompts", "text_hist_haiku"):
        s = np.array([val(r, n) for r in V]); ok = ~np.isnan(s)
        rho = spearmanr(s[ok], low[ok])[0]
        print(f"   Spearman of {n} with (5 - mean score): {rho:.3f} (n {int(ok.sum())})")
        REPORT["vote_share"]["spearman_" + n] = float(rho)

    # 8 no speech
    print("\n8. NO SPEECH: AUC of (1 - to_system) for tag garbage vs every other tag")
    y = np.array([1 if r["emotion"] == "garbage" else 0 for r in rows])
    s = np.array([1 - r["hume"]["to_system"] for r in rows])
    sets = boot.index_sets([r["call"] for r in rows])
    bt = auc_boot(s, y, sets)
    pt = ck.auc(s, y)
    print(f"   {int(y.sum())} garbage vs {len(y) - int(y.sum())} other, {len({r['call'] for r, yy in zip(rows, y) if yy})} calls with garbage: AUC {fa(pt, bt)}")
    print("   mean to_system by tag:", {t: (round(float(np.mean([r['hume']['to_system'] for r in rows if r['emotion'] == t])), 3), tags[t]) for t in tags})
    REPORT["no_speech"] = {"auc": pt, "ci": ci(bt), "n_garbage": int(y.sum()),
                           "mean_to_system": {t: float(np.mean([r["hume"]["to_system"] for r in rows if r["emotion"] == t])) for t in tags}}

    # 9 call level
    print("\n9. CALL LEVEL (one row per dev call with at least one scored clip)")
    byc = defaultdict(list)
    for r in rows: byc[r["call"]].append(r)
    full = defaultdict(list)
    for r in all_dev: full[r["call"]].append(r)
    cl = sorted(byc)
    print("   outcomes among these calls:", dict(Counter(full[c][0]["outcome"] for c in cl)))
    F = {"max Hume upset": [], "mean Hume upset": [], "mean of top two Hume upset": [], "final n_reprompts": [], "max text_hist_haiku": []}
    Y = {"any HOT turn": [], "any ANY turn": [], "outcome not completed": []}
    for c in cl:
        u = sorted([r["hume"]["upset"] for r in byc[c]], reverse=True)
        F["max Hume upset"].append(u[0]); F["mean Hume upset"].append(np.mean(u)); F["mean of top two Hume upset"].append(np.mean(u[:2]))
        fr = [r["n_reprompts"] for r in sorted(full[c], key=lambda t: t["turn"]) if r["n_reprompts"] is not None]
        F["final n_reprompts"].append(fr[-1] if fr else NAN)
        hh = [r["hh"] for r in byc[c] if r["hh"] is not None]
        F["max text_hist_haiku"].append(max(hh) if hh else NAN)
        tg = [r["emotion"] for r in full[c] if r["emotion"]]
        Y["any HOT turn"].append(int(any(t in ("angry", "veryAngry") for t in tg)))
        Y["any ANY turn"].append(int(any(t in ("slightlyAngry", "angry", "veryAngry") for t in tg)))
        Y["outcome not completed"].append(int(full[c][0]["outcome"] != "completed"))
    REPORT["call_level"] = {"n_calls": len(cl)}
    rng = np.random.default_rng(SEED)
    draws = [rng.integers(0, len(cl), len(cl)) for _ in range(B)]
    print(f"   {len(cl)} calls; positives:", {k: int(sum(v)) for k, v in Y.items()})
    for yk, yv in Y.items():
        yv = np.array(yv)
        print(f"   target: {yk}")
        for fk, fv in F.items():
            fv = np.array(fv, float); ok = ~np.isnan(fv)
            bt = [fast_auc(fv[d][ok[d]], yv[d][ok[d]]) for d in draws]
            pt = fast_auc(fv[ok], yv[ok])
            print(f"     {fk:28s} {fa(pt, bt)}")
            REPORT["call_level"].setdefault(yk, {})[fk] = {"auc": pt, "ci": ci(bt)}

    # 10 earliness
    print("\n10. EARLINESS (rules look at scored turns only)")
    ref = [c for c in cl if not any(r["emotion"] in ("slightlyAngry", "angry", "veryAngry") for r in full[c])]
    hotc = [c for c in cl if any(r["emotion"] in ("angry", "veryAngry") for r in full[c])]
    print(f"   reference calls with no ANY-tagged turn: {len(ref)}; calls with a HOT turn: {len(hotc)}")
    REPORT["earliness"] = {"ref_calls": len(ref), "hot_calls": len(hotc)}
    for name, key in (("Hume upset >= t", "Hume upset"), ("n_reprompts >= N", "system n_reprompts")):
        mx = {c: max(val(r, key) for r in byc[c] if not np.isnan(val(r, key))) for c in cl if any(not np.isnan(val(r, key)) for r in byc[c])}
        cand = sorted({val(r, key) for c in ref for r in byc[c] if not np.isnan(val(r, key))} | {val(r, key) for c in hotc for r in byc[c] if not np.isnan(val(r, key))})
        best = min(cand, key=lambda t: (abs(np.mean([mx[c] >= t for c in ref if c in mx]) - 0.10), -t))
        share = np.mean([mx[c] >= best for c in ref if c in mx])
        fired, first_fire, first_hot = 0, [], []
        for c in hotc:
            fh = min(r["turn"] for r in full[c] if r["emotion"] in ("angry", "veryAngry"))
            ff = [r["turn"] for r in sorted(byc[c], key=lambda t: t["turn"]) if not np.isnan(val(r, key)) and val(r, key) >= best]
            if ff:
                fired += 1; first_fire.append(ff[0]); first_hot.append(fh)
        d = [a - b_ for a, b_ in zip(first_fire, first_hot)]
        print(f"   {name}: threshold {best:.3f}, fires in {share:.1%} of reference calls; fires in {fired} of {len(hotc)} HOT calls; "
              f"median first-fire turn {np.median(first_fire) if first_fire else NAN}, median first-HOT turn (same calls) {np.median(first_hot) if first_hot else NAN}, "
              f"median (fire minus first HOT) {np.median(d) if d else NAN}; fires before first HOT turn in {sum(x < 0 for x in d)}, same turn {sum(x == 0 for x in d)}, after {sum(x > 0 for x in d)}")
        REPORT["earliness"][name] = {"threshold": float(best), "ref_share": float(share), "fires_in": fired, "hot_calls": len(hotc),
                                     "median_first_fire": float(np.median(first_fire)) if first_fire else None,
                                     "median_first_hot": float(np.median(first_hot)) if first_hot else None,
                                     "median_diff": float(np.median(d)) if d else None}

    # 11 listing
    print("\n11. CASES")
    S, y = TD["HOT"]
    H = [r for r, yy in zip(S, y) if yy and r["hh"] is not None]
    rh = rankdata([r["hume"]["upset"] for r in H]); rt = rankdata([r["hh"] for r in H])
    order = np.argsort(-(rh - rt))[:12]
    def show(r):
        print(f"   {r['clip']} {r['emotion']} dur {r['dur']:.1f} reprompts {r['n_reprompts']} upset {r['hume']['upset']:.2f} "
              f"text turn {r['th']} hist {r['hh']} | {r['stt']!r}")
    print("  HOT clips where Hume ranks high and the transcript judge (words + call) ranks low:")
    for i in order: show(H[i])
    N = sorted([r for r in rows if r["emotion"] == "neutral"], key=lambda r: -r["hume"]["upset"])[:12]
    print("  neutral clips with the highest Hume upset:")
    for r in N: show(r)
    REPORT["cases"] = {"hot_hume_high_text_low": [H[i]["clip"] for i in order], "neutral_false_alarms": [r["clip"] for r in N]}

    (ROOT / "results" / "private" / "caller_dev_report.json").write_text(json.dumps(REPORT, indent=1, default=float))


if __name__ == "__main__":
    main()
