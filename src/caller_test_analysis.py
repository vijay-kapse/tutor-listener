"""Held-out (test split) analysis for the caller hand-off use case: PREREG.md "Step 5", report items 1-7.

  caller_test_analysis.py                 parts A (turn level) always, B (call level) only when every test turn is scored
  caller_test_analysis.py --labels        also part C (my own blind labels), complete state only
  caller_test_analysis.py --selftest-dev  run parts A and B on the DEVELOPMENT split (no test data read) and check the
                                          call counts and frozen-rule table against caller_fit.py

Nothing is tuned here. Every model and threshold applied to test is either the frozen value in caller_rule.json or was
fitted on development calls only. Seed 762; every interval is 2,000 resamples of calls, 2.5 and 97.5 percentiles.
Writes results/private/caller_test_report.json and .txt (selftest: caller_selftest_dev_report.*). No outside service
is called.

States. "partial": the 120 clips in labels/caller_test_clips.json are not scored by Hume yet (they wait for my blind
labels), so turn-level figures are on the remainder and call-level results wait. "complete": every clip is scored.
"""
import io
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from scipy.stats import spearmanr

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402
import caller_dev_analysis as cda  # noqa: E402
import caller_fit as cf  # noqa: E402
import caller_kill as ck  # noqa: E402
import caller_rule as cr  # noqa: E402
from caller_loudness_check import fit  # noqa: E402

ROOT = caller.ROOT
PRIV = ROOT / "results" / "private"
RULE = json.loads((ROOT / "caller_rule.json").read_text())
NAN = float("nan")
OUT = io.StringIO()
REPORT = {}
HOT_TAGS = ("angry", "veryAngry")
ANY_TAGS = ("slightlyAngry", "angry", "veryAngry")
PRICE_PER_M = 0.47


def p(*a):
    s = " ".join(str(x) for x in a)
    print(s)
    OUT.write(s + "\n")


def fa(point, boot):
    return cda.fa(point, boot)


def fd(point, boot):
    lo, hi = cda.ci(boot)
    f = lambda x: "  n/a" if np.isnan(x) else f"{x:+.3f}"  # noqa: E731
    return f"{f(point)} [{f(lo)}, {f(hi)}]"


def fci(boot, nd=0):
    lo, hi = cda.ci(boot)
    return f"[{lo:.{nd}f}, {hi:.{nd}f}]"


# ------------------------------------------------------------------ data
def load_split(split):
    """Returns rows (adult, tagged, 1 s or more, with a Hume result), all adult turns of the split, and the expected
    clip list (adult, tagged, 1 s or more)."""
    allrows = [r for r in caller.adults() if r["split"] == split]
    if split == "dev":
        hum = {r["clip"]: r for r in json.loads((PRIV / "caller_dev.json").read_text())}
        txt = hum
        scribe = json.loads((PRIV / "caller_dev_scribe.json").read_text())
    else:
        hum = {r["clip"]: r for r in json.loads((PRIV / "caller_test.json").read_text())}
        txt = json.loads((PRIV / "caller_test_text.json").read_text())
        scribe = json.loads((PRIV / "caller_test_scribe.json").read_text())
    expected = [r for r in allrows if r["emotion"] and r["dur"] >= 1.0]
    rows = []
    for r in expected:
        o = hum.get(r["clip"])
        if o is None or "hume" not in o:
            continue
        t = txt.get(r["clip"], {})
        x = dict(r)
        x["hume"] = o["hume"]
        x["stt"] = scribe.get(r["clip"])
        x["th"] = t.get("text_turn_haiku")
        x["hh"] = t.get("text_hist_haiku")
        rows.append(x)
    assert all(r["split"] == split for r in rows) and all(r["split"] == split for r in allrows)
    return rows, allrows, expected, hum, txt


def add_loudness(rows, allrows):
    """Level (dB) for every adult turn with audio; change from the caller's own earlier turns."""
    L = {r["clip"]: ck.loud(ROOT / r["wav"]) for r in allrows}
    by_call = defaultdict(list)
    for r in sorted(allrows, key=lambda r: r["turn"]):
        by_call[r["call"]].append(r)
    rel = {}
    for turns in by_call.values():
        for i, r in enumerate(turns):
            prev = [L[t["clip"]] for t in turns[:i]]
            rel[r["clip"]] = L[r["clip"]] - np.median(prev) if prev else 0.0
    for r in rows:
        r["loud"], r["rel"] = L[r["clip"]], rel[r["clip"]]
    return L, rel


FEATS = {
    "system": lambda r: [cda.val(r, n) for n in ("system n_reprompts", "system pct_reprompts", "system n_asr_rej", "system 1-asr_conf")],
    "text": lambda r: [cda.val(r, n) for n in ("text_turn_haiku", "text_hist_haiku")],
    "loud": lambda r: [r["loud"], r["rel"]],
    "hume": lambda r: [cda.val(r, n) for n in ("Hume upset", "Hume frustrated", "Hume raised", "Hume deliberate", "Hume tone Irritated+Angry")],
}
MODELS = {"system": ["system"], "system + text + loudness": ["system", "text", "loud"],
          "system + text + loudness + Hume": ["system", "text", "loud", "hume"], "Hume alone": ["hume"]}


def targets(rows):
    hot = [r for r in rows if r["emotion"] in HOT_TAGS or r["emotion"] == "neutral"]
    anyr = [r for r in rows if r["emotion"] in ANY_TAGS or r["emotion"] == "neutral"]
    return {"HOT": (hot, np.array([int(r["emotion"] in HOT_TAGS) for r in hot], float)),
            "ANY": (anyr, np.array([int(r["emotion"] in ANY_TAGS) for r in anyr], float))}


# ------------------------------------------------------------------ part A
def part_a(rows, allrows, dev_rows, evname):
    p(f"\n===== A. TURN LEVEL ({evname} turns with a Hume result) =====")
    calls_all = sorted({r["call"] for r in allrows})
    boot = cda.Boot(calls_all)
    R = REPORT["A"] = {}

    # 1 counts
    tags = Counter(r["emotion"] for r in rows)
    ctags = {t: len({r["call"] for r in rows if r["emotion"] == t}) for t in tags}
    p("\n1. COUNTS")
    p("   clips by listener tag:", dict(tags))
    p("   calls with a scored clip:", len({r["call"] for r in rows}), "of", len(calls_all), "calls | calls containing each tag:", ctags)
    TD = targets(rows)
    R["counts"] = {"clips_by_tag": dict(tags), "calls_scored": len({r["call"] for r in rows}), "calls_total": len(calls_all), "calls_with_tag": ctags}
    for k, (S, y) in TD.items():
        pc = len({r["call"] for r, yy in zip(S, y) if yy})
        p(f"   {k}: {len(S)} clips, {int(y.sum())} positive, {len(S) - int(y.sum())} neutral; positives sit in {pc} calls; {len({r['call'] for r in S})} calls in the comparison")
        R["counts"][k] = {"n": len(S), "pos": int(y.sum()), "calls_with_pos": pc, "calls": len({r["call"] for r in S})}
    miss = {n: int(sum(np.isnan(cda.val(r, n)) for r in rows)) for n in ("Hume upset", "system n_reprompts", "text_turn_haiku", "text_hist_haiku", "loudness dB")}
    p("   missing values by scorer:", {k: v for k, v in miss.items() if v} or "none")
    R["missing"] = miss

    # 2 AUC
    SC = ["Hume upset", "system n_reprompts", "text_hist_haiku", "text_turn_haiku", "loudness dB"]
    p("\n2. AUC [95% interval, resampling calls]; difference = Hume upset minus scorer")
    R["auc"] = {}

    def auc_table(S, y, bt, label):
        call_of = [r["call"] for r in S]
        sets = bt.index_sets(call_of)
        out, B = {}, {}
        for n in SC:
            s = np.array([cda.val(r, n) for r in S]); ok = ~np.isnan(s)
            B[n] = np.array([cda.fast_auc(s[i][ok[i]], y[i][ok[i]]) for i in sets])
            B[n + "_pt"] = cda.fast_auc(s[ok], y[ok])
        for n in SC:
            line = f"     {n:22s} {fa(B[n + '_pt'], B[n])}"
            rec = {"auc": B[n + "_pt"], "ci": cda.ci(B[n])}
            if n != "Hume upset":
                d = B["Hume upset"] - B[n]; dp = B["Hume upset_pt"] - B[n + "_pt"]
                line += f"   Hume minus: {fd(dp, d)}"
                rec["hume_minus"] = {"diff": dp, "ci": cda.ci(d)}
            out[n] = rec
            p(line)
        R["auc"][label] = out

    for k, (S, y) in TD.items():
        p(f"\n   target {k} ({int(y.sum())} positive of {len(S)})")
        auc_table(S, y, boot, k)
    S, y = TD["HOT"]
    cnt = Counter(r["call"] for r, yy in zip(S, y) if yy)
    drop = [c for c, _ in cnt.most_common(2)]
    keep = np.array([r["call"] not in drop for r in S])
    S2 = [r for r, k_ in zip(S, keep) if k_]; y2 = y[keep]
    p(f"\n   target HOT without the two calls holding most HOT clips {({c: cnt[c] for c in drop})}: {int(y2.sum())} positive of {len(S2)}")
    auc_table(S2, y2, cda.Boot([c for c in calls_all if c not in drop]), "HOT_drop2")

    # 3 models fitted on development only
    p("\n3. MODELS fitted on ALL development clips (ridge logistic, L2 1e-2, standardised on development), applied unchanged")
    dev_t = targets(dev_rows)
    R["models"] = {}
    for k, (S, y) in TD.items():
        Sd, yd = dev_t[k]
        call_of = [r["call"] for r in S]
        sets = boot.index_sets(call_of)
        sc = {}
        for m, parts in MODELS.items():
            Xd = np.array([sum((FEATS[q](r) for q in parts), []) for r in Sd], float)
            Xt = np.array([sum((FEATS[q](r) for q in parts), []) for r in S], float)
            med = np.nan_to_num(np.nanmedian(Xd, axis=0))
            Xdi = np.where(np.isnan(Xd), med, Xd); Xti = np.where(np.isnan(Xt), med, Xt)
            mu, sd = Xdi.mean(0), Xdi.std(0)
            sd = np.where(sd < 1e-9, 1, sd)
            w = fit((Xdi - mu) / sd, yd)
            sc[m] = ((Xti - mu) / sd) @ w[1:] + w[0]
        bs = {m: np.array([cda.fast_auc(sc[m][i], y[i]) for i in sets]) for m in MODELS}
        pt = {m: cda.fast_auc(sc[m], y) for m in MODELS}
        p(f"\n   target {k} ({int(y.sum())} positive of {len(S)}); models trained on {len(Sd)} development clips ({int(yd.sum())} positive)")
        R["models"][k] = {}
        for m in MODELS:
            p(f"     {m:34s} {fa(pt[m], bs[m])}")
            R["models"][k][m] = {"auc": pt[m], "ci": cda.ci(bs[m])}
        a_, b_ = "system + text + loudness + Hume", "system + text + loudness"
        d = bs[a_] - bs[b_]
        p(f"     ({a_}) minus ({b_}): {fd(pt[a_] - pt[b_], d)}")
        R["models"][k]["with_minus_without_Hume"] = {"diff": pt[a_] - pt[b_], "ci": cda.ci(d)}

    # 4 vote share
    p("\n4. VOTE SHARE (clips with three listener scores)")
    V = [r for r in rows if len(r["iq"]) == 3]
    p3 = np.array([sum(r["hume"]["upset_probs"][2:]) for r in V])
    le2 = np.array([np.mean([v <= 2 for v in r["iq"]]) for r in V]); le3 = np.array([np.mean([v <= 3 for v in r["iq"]]) for r in V])
    b = np.minimum((p3 * 5).astype(int), 4)
    p(f"   {len(V)} clips. bin of Hume P(upset 3-5)        n   mean Hume   share<=2   share<=3")
    R["vote_share"] = {"n": len(V), "bins": []}
    for i in range(5):
        m = b == i
        if m.sum():
            p(f"   [{i * .2:.1f}, {(i + 1) * .2:.1f}{']' if i == 4 else ')'}                         {int(m.sum()):6d}   {p3[m].mean():8.3f}   {le2[m].mean():8.3f}   {le3[m].mean():8.3f}")
            R["vote_share"]["bins"].append({"bin": i, "n": int(m.sum()), "hume": float(p3[m].mean()), "le2": float(le2[m].mean()), "le3": float(le3[m].mean())})
        else:
            p(f"   [{i * .2:.1f}, {(i + 1) * .2:.1f})                         {0:6d}")
            R["vote_share"]["bins"].append({"bin": i, "n": 0})
    low = np.array([5 - np.mean(r["iq"]) for r in V])
    vsets = boot.index_sets([r["call"] for r in V])
    for n in ("Hume upset", "system n_reprompts", "text_hist_haiku"):
        s = np.array([cda.val(r, n) for r in V]); ok = ~np.isnan(s)
        rho = spearmanr(s[ok], low[ok])[0]
        bt = []
        for i in vsets:
            o = ok[i]
            if o.sum() > 5:
                bt.append(spearmanr(s[i][o], low[i][o])[0])
        p(f"   Spearman of {n:20s} with (5 - mean score): {fd(rho, bt)} (n {int(ok.sum())})")
        R["vote_share"]["spearman_" + n] = {"rho": float(rho), "ci": cda.ci(bt)}

    # 5 no speech
    p("\n5. TALKING TO THE PHONE SYSTEM: AUC of (1 - to_system), tag garbage vs every other tag")
    yg = np.array([1 if r["emotion"] == "garbage" else 0 for r in rows])
    sg = np.array([1 - r["hume"]["to_system"] for r in rows])
    sets = boot.index_sets([r["call"] for r in rows])
    bt = np.array([cda.fast_auc(sg[i], yg[i]) for i in sets])
    pt = cda.fast_auc(sg, yg)
    lo = sg > 1 - RULE["sys_lo"]          # to_system < sys_lo
    p(f"   {int(yg.sum())} garbage vs {len(yg) - int(yg.sum())} other, {len({r['call'] for r, g in zip(rows, yg) if g})} calls with garbage: AUC {fa(pt, bt)}")
    sh_g = float(lo[yg == 1].mean()) if yg.sum() else NAN
    sh_o = float(lo[yg == 0].mean())
    bg, bo = [], []
    for i in sets:
        g = yg[i] == 1
        if g.sum():
            bg.append(lo[i][g].mean())
        bo.append(lo[i][~g].mean())
    p(f"   under the frozen sys_lo line (to_system < {RULE['sys_lo']}): garbage {int(lo[yg == 1].sum())}/{int(yg.sum())} = {sh_g:.3f} {fci(np.array(bg), 3)}; "
      f"non-garbage {int(lo[yg == 0].sum())}/{int((1 - yg).sum())} = {sh_o:.3f} {fci(np.array(bo), 3)}")
    R["no_speech"] = {"auc": pt, "ci": cda.ci(bt), "n_garbage": int(yg.sum()), "sys_lo": RULE["sys_lo"],
                      "share_garbage_under": sh_g, "share_garbage_ci": cda.ci(bg), "share_other_under": sh_o, "share_other_ci": cda.ci(bo)}

    # 6 speed and cost
    lat = np.array([r["hume"]["latency"] for r in rows]); tok = np.array([r["hume"]["tokens"] for r in rows], float)
    cost_k = tok.mean() * 1000 * PRICE_PER_M / 1e6
    p("\n6. SPEED AND COST")
    p(f"   Hume latency: median {np.median(lat):.3f} s, 95th percentile {np.percentile(lat, 95):.3f} s (n {len(lat)})")
    p(f"   tokens per turn: median {np.median(tok):.0f}, mean {tok.mean():.1f}; cost per 1,000 turns at ${PRICE_PER_M} per million tokens: ${cost_k:.4f} (mean tokens; ${np.median(tok) * 1000 * PRICE_PER_M / 1e6:.4f} at the median)")
    R["speed_cost"] = {"latency_median": float(np.median(lat)), "latency_p95": float(np.percentile(lat, 95)), "tokens_median": float(np.median(tok)),
                       "tokens_mean": float(tok.mean()), "cost_per_1000_turns": float(cost_k), "n": len(rows)}
    return R


# ------------------------------------------------------------------ part B
def build_calls(rows, allrows):
    """Same assembly as caller_fit.build(): calls with a scored clip, all adult turns in order, HOT / GREY / CLEAN."""
    scored = {r["call"] for r in rows}
    by_call = {}
    for r in sorted(allrows, key=lambda r: (r["call"], r["turn"])):
        if r["call"] in scored:
            by_call.setdefault(r["call"], []).append(r)
    calls = sorted(by_call)
    kind, first_hot = {}, {}
    for c in calls:
        hot = [t["turn"] for t in by_call[c] if t["emotion"] in HOT_TAGS]
        if hot:
            kind[c], first_hot[c] = "HOT", min(hot)
        elif any(t["emotion"] == "slightlyAngry" for t in by_call[c]):
            kind[c] = "GREY"
        else:
            kind[c] = "CLEAN"
    hume_of = {r["clip"]: r["hume"] for r in rows}
    hh = {r["clip"]: r["hh"] for r in rows if r["hh"] is not None}
    loud = {r["clip"]: r["loud"] for r in rows}
    return by_call, calls, kind, first_hot, hume_of, hh, loud


def hand_turns(by_call, calls, hume_of, hh, loud, P_hume, N, tt, lt):
    H = {"Hume rule (frozen)": [], f"counters (N {N})": [], f"transcript judge (>= {tt})": [], f"loudness (>= {lt} dB)": []}
    qs = []
    names = list(H)
    for c in calls:
        _, s = cr.run_call(by_call[c], P_hume, hume_of)
        H[names[0]].append(NAN if s["handed_turn"] is None else s["handed_turn"])
        qs.append(s["queue_score"])
        for nm, v in ((names[1], cr.run_counter_rule(by_call[c], N)), (names[2], cr.run_score_rule(by_call[c], hh, tt)),
                      (names[3], cr.run_score_rule(by_call[c], loud, lt))):
            H[nm].append(NAN if v is None else v)
    return {k: np.array(v, float) for k, v in H.items()}, np.array(qs)


def part_b(rows, allrows, dev_calls_pack, evname):
    p(f"\n===== B. CALL LEVEL ({evname} calls with at least one scored clip) =====")
    R = REPORT["B"] = {}
    by_call, calls, kind, first_hot, hume_of, hh, loud = build_calls(rows, allrows)
    k = np.array([kind[c] for c in calls])
    nH, nC, nG = (int((k == x).sum()) for x in ("HOT", "CLEAN", "GREY"))
    p(f"   {len(calls)} calls: HOT {nH}, CLEAN {nC}, GREY {nG}; scored clips {len(rows)}")
    R["counts"] = {"calls": len(calls), "HOT": nH, "CLEAN": nC, "GREY": nG}
    boot = cda.Boot(calls)
    P = {x: RULE[x] for x in ("sys_lo", "hot", "warm", "strikes")}
    N, tt, lt = RULE["counter_N"], RULE["text_thr"], RULE["loud_thr"]
    H, qs = hand_turns(by_call, calls, hume_of, hh, loud, P, N, tt, lt)
    names = list(H)
    fh = np.array([first_hot.get(c, NAN) for c in calls])

    def cost_vec(h):
        return RULE["cost_miss"] * ((k == "HOT") & np.isnan(h)) + RULE["cost_waste"] * ((k == "CLEAN") & ~np.isnan(h))

    def table(Hs, title, key, extra=None):
        p(f"\n{title}")
        p(f"   {'rule':32s}{'HOT handed':>12}{'CLEAN handed':>14}{'GREY handed':>13}{'cost':>6}  cost interval        Hume cost minus this rule's")
        cv = {n: cost_vec(h) for n, h in Hs.items()}
        bc = {n: np.array([cv[n][d].sum() for d in boot.draws]) for n in Hs}
        R[key] = {}
        for n, h in Hs.items():
            ok = ~np.isnan(h)
            hh_, ch, gh = int((ok & (k == "HOT")).sum()), int((ok & (k == "CLEAN")).sum()), int((ok & (k == "GREY")).sum())
            tot = int(cv[n].sum())
            rec = {"hot": hh_, "clean": ch, "grey": gh, "cost": tot, "cost_ci": cda.ci(bc[n])}
            line = f"   {n:32s}{hh_:>8}/{nH:<3}{ch:>10}/{nC:<3}{gh:>9}/{nG:<3}{tot:>6}  {fci(bc[n]):18s}"
            if n != names[0]:
                d = bc[names[0]] - bc[n]
                dp = int(cv[names[0]].sum()) - tot
                line += f"  {fd(dp, d)}"
                rec["hume_minus"] = {"diff": dp, "ci": cda.ci(d)}
            if extra and n in extra:
                line += f"   <- {extra[n]}"
            R[key][n] = rec
            p(line)
        return bc, cv

    # 7
    bc7, cv7 = table(H, "7. FROZEN RULES (cost = 5 x missed HOT + 1 x CLEAN handed off)", "frozen")

    # 8 matched waste: thresholds re-chosen on development calls
    dev_by_call, dev_calls, dev_kind, dev_fh, dev_hume, dev_hh, dev_loud = dev_calls_pack
    dk = np.array([dev_kind[c] for c in dev_calls]); dC = int((dk == "CLEAN").sum())
    dev_hand = [cr.run_call(dev_by_call[c], P, dev_hume)[1]["handed_turn"] for c in dev_calls]
    dev_share = sum(h is not None and x == "CLEAN" for h, x in zip(dev_hand, dk)) / dC
    p(f"\n8. MATCHED WASTE: each comparison rule's threshold re-chosen on {len(dev_calls)} development calls so its development CLEAN share is closest to the frozen Hume rule's ({dev_share:.3f} = {round(dev_share * dC)}/{dC})")
    fN = cf.Family("counters", list(range(2, 41)), lambda n, c: cr.run_counter_rule(dev_by_call[c], n), dev_calls, dev_kind, lambda n: (-n,))
    fT = cf.Family("text", sorted(set(dev_hh.values())), lambda t, c: cr.run_score_rule(dev_by_call[c], dev_hh, t), dev_calls, dev_kind, lambda t: (-t,))
    lv = sorted(set(float(x) for x in np.quantile(list(dev_loud.values()), np.linspace(0, 1, 62)[1:-1])))
    fL = cf.Family("loud", lv, lambda t, c: cr.run_score_rule(dev_by_call[c], dev_loud, t), dev_calls, dev_kind, lambda t: (-t,))
    mN, mT, mL = (f.settings[f.matched(dev_share)] for f in (fN, fT, fL))
    dm = {"counters": [fN.counts(fN.matched(dev_share))], "text": [fT.counts(fT.matched(dev_share))], "loud": [fL.counts(fL.matched(dev_share))]}
    p(f"   chosen on development: counters N {mN}, transcript >= {mT}, loudness >= {mL:.2f} dB; development (missed HOT, CLEAN handed, GREY handed): {dm}")
    R["matched_thresholds"] = {"counter_N": mN, "text_thr": mT, "loud_thr": mL, "dev_clean_share": dev_share}
    Hm = {names[0]: H[names[0]]}
    Hm[f"counters (N {mN})"] = np.array([NAN if (v := cr.run_counter_rule(by_call[c], mN)) is None else v for c in calls], float)
    Hm[f"transcript judge (>= {mT})"] = np.array([NAN if (v := cr.run_score_rule(by_call[c], hh, mT)) is None else v for c in calls], float)
    Hm[f"loudness (>= {mL:.2f} dB)"] = np.array([NAN if (v := cr.run_score_rule(by_call[c], loud, mL)) is None else v for c in calls], float)
    table(Hm, f"   Applied to {evname} calls:", "matched")

    # 9 curves
    hume_clean = float(((~np.isnan(H[names[0]])) & (k == "CLEAN")).sum() / max(nC, 1))
    p(f"\n9. TRADE-OFF CURVES on {evname} calls: (share of CLEAN handed off, share of HOT handed off) over every threshold. Hume rule's CLEAN share {hume_clean:.3f}")
    R["curves"] = {}
    allrep = [t["n_reprompts"] or 0 for c in calls for t in by_call[c]]
    curves = {"counters": (list(range(1, int(max(allrep)) + 2)), lambda c, t: cr.run_counter_rule(by_call[c], t)),
              "transcript judge": (sorted(set(hh.values())) + [max(hh.values()) + 1e-6], lambda c, t: cr.run_score_rule(by_call[c], hh, t)),
              "loudness": (sorted(set(loud.values())) + [max(loud.values()) + 1e-6], lambda c, t: cr.run_score_rule(by_call[c], loud, t))}
    for nm, (ths, fn) in curves.items():
        pts = []
        for t in ths:
            h = np.array([NAN if (v := fn(c, t)) is None else v for c in calls], float)
            ok = ~np.isnan(h)
            pts.append((t, float((ok & (k == "CLEAN")).sum() / max(nC, 1)), float((ok & (k == "HOT")).sum() / max(nH, 1))))
        okp = [q for q in pts if q[1] <= hume_clean + 1e-12]
        best = max(okp, key=lambda q: (q[2], -q[1])) if okp else None
        hs_h = float(((~np.isnan(H[names[0]])) & (k == "HOT")).sum() / max(nH, 1))
        p(f"   {nm}: HOT share at CLEAN share <= {hume_clean:.3f}: " + (f"{best[2]:.3f} (threshold {best[0]:.4g}, CLEAN share {best[1]:.3f}) vs Hume rule {hs_h:.3f}" if best else "none"))
        uniq = []
        for q in sorted(pts, key=lambda q: (q[1], q[2])):
            if not uniq or (q[1], q[2]) != (uniq[-1][1], uniq[-1][2]):
                uniq.append(q)
        shown = uniq if len(uniq) <= 14 else [uniq[int(i)] for i in np.linspace(0, len(uniq) - 1, 14)]
        p("      (CLEAN share, HOT share): " + "  ".join(f"({q[1]:.2f},{q[2]:.2f})" for q in shown) + (f"   [{len(uniq)} distinct points; all saved in the JSON]" if len(uniq) > 14 else ""))
        R["curves"][nm] = {"points": [{"threshold": q[0], "clean_share": q[1], "hot_share": q[2]} for q in pts],
                           "hot_share_at_hume_clean_share": None if best is None else {"hot_share": best[2], "clean_share": best[1], "threshold": best[0]},
                           "hume_rule_hot_share": hs_h, "hume_rule_clean_share": hume_clean}

    # 10 earliness
    p("\n10. EARLINESS: for HOT calls a rule hands off, (hand-off turn minus first angry-tagged turn); negative = before it")
    R["earliness"] = {}
    for n, h in H.items():
        m = (k == "HOT") & ~np.isnan(h)
        d = (h - fh)[m]
        if m.sum():
            p(f"   {n:32s} {int(m.sum())} HOT calls handed off; median {np.median(d):+.1f} turns; at or before the first angry turn: {int((d <= 0).sum())}")
            R["earliness"][n] = {"handed": int(m.sum()), "median": float(np.median(d)), "at_or_before": int((d <= 0).sum())}
        else:
            p(f"   {n:32s} 0 HOT calls handed off")
            R["earliness"][n] = {"handed": 0}

    # 11 review queue
    p("\n11. REVIEW QUEUE (ties by call id): HOT calls in the top 10 and 20; precision for HOT and for HOT-or-GREY; AUC for 'HOT call'")
    final = np.array([(by_call[c][-1]["n_reprompts"] or 0) for c in calls], float)
    mh = np.array([max([hh[t["clip"]] for t in by_call[c] if t["clip"] in hh], default=0.0) for c in calls])
    yh = (k == "HOT").astype(float)
    p(f"   base rates: HOT {nH / len(calls):.2f}, HOT or GREY {(nH + nG) / len(calls):.2f}")
    p(f"   {'ranking':26s}{'HOT in 10':>10}{'HOT in 20':>10}{'P@10 HOT':>10}{'P@10 H|G':>10}{'P@20 HOT':>10}{'P@20 H|G':>10}   AUC for HOT call")
    R["queue"] = {}
    for lab, sc in (("Hume queue_score", qs), ("final re-prompt count", final), ("max transcript judge", mh)):
        rk = sorted(range(len(calls)), key=lambda i: (-sc[i], calls[i]))
        row = {}
        for kk in (10, 20):
            top = rk[:kk]
            row[f"hot_in_{kk}"] = int(sum(k[i] == "HOT" for i in top))
            row[f"p{kk}_hot"] = row[f"hot_in_{kk}"] / kk
            row[f"p{kk}_hot_or_grey"] = sum(k[i] != "CLEAN" for i in top) / kk
        bt = np.array([cda.fast_auc(sc[d], yh[d]) for d in boot.draws]); pt = cda.fast_auc(sc, yh)
        row["auc"], row["auc_ci"] = pt, cda.ci(bt)
        R["queue"][lab] = row
        p(f"   {lab:26s}{row['hot_in_10']:>7}/{nH:<2}{row['hot_in_20']:>7}/{nH:<2}{row['p10_hot']:>10.2f}{row['p10_hot_or_grey']:>10.2f}{row['p20_hot']:>10.2f}{row['p20_hot_or_grey']:>10.2f}   {fa(pt, bt)}")

    # 12 what would count against the claim
    p("\n12. WHAT WOULD COUNT AGAINST THE CLAIM (PREREG step 5)")
    A = REPORT.get("A", {}).get("auc", {}).get("HOT", {})
    r1 = A.get("text_hist_haiku", {}).get("hume_minus")
    if r1:
        ok1 = r1["ci"][0] > 0
        p(f"   (1) Hume upset HOT AUC {A['Hume upset']['auc']:.3f} vs transcript judge {A['text_hist_haiku']['auc']:.3f}; difference {r1['diff']:+.3f} [{r1['ci'][0]:+.3f}, {r1['ci'][1]:+.3f}]: {'PASS' if ok1 else 'FAIL'} (pass = lower end above zero)")
        R["check1"] = {"pass": bool(ok1), "diff": r1["diff"], "ci": r1["ci"]}
    c = R["frozen"][names[1]]["hume_minus"]
    ok2 = c["ci"][1] < 0
    p(f"   (2) Hume rule cost {R['frozen'][names[0]]['cost']} vs counter rule {R['frozen'][names[1]]['cost']}; Hume minus counters {c['diff']:+d} [{c['ci'][0]:+.0f}, {c['ci'][1]:+.0f}]: {'PASS' if ok2 else 'FAIL'} (pass = upper end below zero)")
    R["check2"] = {"pass": bool(ok2), "diff": c["diff"], "ci": c["ci"]}
    return by_call, calls, kind, first_hot, hume_of, hh, loud, H


# ------------------------------------------------------------------ part C
def kappa(a, b):
    a, b = np.asarray(a), np.asarray(b)
    po = (a == b).mean()
    pe = sum((a == v).mean() * (b == v).mean() for v in (0, 1))
    return float((po - pe) / (1 - pe)) if pe < 1 else NAN


def read_jsonl(path):
    out = {}
    for line in path.read_text().splitlines():
        if line.strip():
            d = json.loads(line)
            out[d["clip"]] = d                   # last answer for a clip wins
    return out


def part_c(rows, allrows, packed):
    p("\n===== C. MY OWN BLIND LABELS =====")
    f = ROOT / "labels" / "raters" / "vijay.caller_main.jsonl"
    if not f.exists():
        p("no labels yet")
        REPORT["C"] = "no labels yet"
        return
    by_call, calls, kind, first_hot, hume_of, hh, loud, H = packed
    lab = read_jsonl(f)
    idx = {r["clip"]: r for r in allrows}
    st = {}
    for c in calls:
        outs, s = cr.run_call(by_call[c], {x: RULE[x] for x in ("sys_lo", "hot", "warm", "strikes")}, hume_of)
        st[c] = ({o["clip"]: o for o in outs}, s)
    R = REPORT["C"] = {}
    cl = [c for c in lab if c in idx and lab[c].get("handoff") is not None and idx[c]["call"] in st and c in hume_of]
    p(f"   {len(lab)} labelled clips; {len(cl)} usable (hand-off answer given, clip scored)")
    mine = np.array([int(lab[c]["handoff"]) for c in cl])
    rule = np.array([int(st[idx[c]["call"]][0][c]["action"] == "handoff") for c in cl])
    ctr = []
    for c in cl:
        t = cr.run_counter_rule(by_call[idx[c]["call"]], RULE["counter_N"])
        ctr.append(int(t is not None and t <= idx[c]["turn"]))
    ctr = np.array(ctr)
    for nm, other in (("frozen Hume rule", rule), (f"counter rule (N {RULE['counter_N']}, handed off at or before that turn)", ctr)):
        tab = [[int(((mine == a) & (other == b)).sum()) for b in (1, 0)] for a in (1, 0)]
        p(f"   hand-off vs {nm}: agreement {(mine == other).mean():.3f} ({int((mine == other).sum())}/{len(cl)}), Cohen's kappa {kappa(mine, other):.3f}")
        p(f"      2x2 (rows: my answer yes/no; columns: rule yes/no): yes [{tab[0][0]}, {tab[0][1]}]  no [{tab[1][0]}, {tab[1][1]}]")
        R["handoff_vs_" + ("hume" if "Hume" in nm else "counter")] = {"agree": float((mine == other).mean()), "kappa": kappa(mine, other), "table": tab}
    up = np.array([lab[c]["upset"] for c in cl if lab[c].get("upset") is not None], float)
    cu = [c for c in cl if lab[c].get("upset") is not None]
    hu = np.array([hume_of[c]["upset"] for c in cu])
    rho = spearmanr(up, hu)[0]
    p(f"   my upset 0-4 vs Hume upset: Spearman {rho:.3f} (n {len(cu)})")
    R["upset_vs_hume_spearman"] = float(rho)
    bytag = defaultdict(list)
    for c in cu:
        bytag[idx[c]["emotion"]].append(lab[c]["upset"])
    p("   my mean upset by the listener's tag:", {t: f"{np.mean(v):.2f} (n {len(v)})" for t, v in sorted(bytag.items())})
    R["upset_by_tag"] = {t: [float(np.mean(v)), len(v)] for t, v in bytag.items()}
    rf = ROOT / "labels" / "raters" / "vijay.caller_repeat.jsonl"
    if rf.exists():
        rep = read_jsonl(rf)
        both = [c for c in rep if c in lab]
        ua = np.array([lab[c]["upset"] for c in both], float); ub = np.array([rep[c]["upset"] for c in both], float)
        ha = np.array([lab[c]["handoff"] for c in both], int); hb = np.array([rep[c]["handoff"] for c in both], int)
        p(f"   self-consistency on {len(both)} repeats: hand-off agreement {(ha == hb).mean():.3f}, kappa {kappa(ha, hb):.3f}; upset exact {(ua == ub).mean():.3f}, within 1 {(abs(ua - ub) <= 1).mean():.3f}, Spearman {spearmanr(ua, ub)[0]:.3f}")
        R["self"] = {"n": len(both), "handoff_agree": float((ha == hb).mean()), "kappa": kappa(ha, hb), "upset_exact": float((ua == ub).mean()),
                     "upset_within1": float((abs(ua - ub) <= 1).mean())}
    else:
        p("   no repeat file yet")


# ------------------------------------------------------------------ selftest
def selftest(rows, allrows, packed):
    p("\n===== SELFTEST against caller_fit.py (development split) =====")
    by_call, calls, kind, first_hot, hume_of, hh, loud, H = packed
    _, fby, fcalls, fkind, ffirst, fhume, fhh, floud = cf.build()
    ok = True

    def chk(label, a, b):
        nonlocal ok
        good = a == b
        ok &= bool(good)
        sa, sb = repr(a), repr(b)
        p(f"   {label}: " + (f"mine {sa} | caller_fit {sb}" if len(sa) < 150 else f"{len(a)} entries each") + f" -> {'match' if good else 'MISMATCH'}")
    chk("calls", calls, fcalls)
    chk("HOT/CLEAN/GREY", [sum(kind[c] == x for c in calls) for x in ("HOT", "CLEAN", "GREY")], [sum(fkind[c] == x for c in fcalls) for x in ("HOT", "CLEAN", "GREY")])
    chk("first_hot", first_hot, ffirst)
    chk("turns per call", {c: len(v) for c, v in by_call.items()}, {c: len(v) for c, v in fby.items()})
    chk("hh values", hh, fhh)
    chk("loud values", {a: round(b, 6) for a, b in loud.items()}, {a: round(b, 6) for a, b in floud.items()})
    # frozen-rule table by caller_fit's own Family machinery, one setting each
    P = {x: RULE[x] for x in ("sys_lo", "hot", "warm", "strikes")}
    fams = [cf.Family("Hume", [P], lambda s, c: cr.run_call(fby[c], s, fhume)[1]["handed_turn"], fcalls, fkind, lambda s: ()),
            cf.Family("counters", [RULE["counter_N"]], lambda n, c: cr.run_counter_rule(fby[c], n), fcalls, fkind, lambda n: ()),
            cf.Family("text", [RULE["text_thr"]], lambda t, c: cr.run_score_rule(fby[c], fhh, t), fcalls, fkind, lambda t: ()),
            cf.Family("loud", [RULE["loud_thr"]], lambda t, c: cr.run_score_rule(fby[c], floud, t), fcalls, fkind, lambda t: ())]
    for f, n in zip(fams, H):
        miss, waste, grey = f.counts(0)
        mine = R_b["frozen"][n]
        chk(f"{n}: (missed HOT, CLEAN handed, GREY handed, cost)",
            (R_b["counts"]["HOT"] - mine["hot"], mine["clean"], mine["grey"], mine["cost"]), (miss, waste, grey, f.cost(0)))
    # the same rows for the comparison rules as printed in caller_fit's saved report (section 4), when parameters coincide
    rep = (PRIV / "caller_fit_report.txt").read_text() if (PRIV / "caller_fit_report.txt").exists() else ""
    sec = rep.split("== 4.")[1].split("At matched")[0] if "== 4." in rep else ""
    for lab, par, n in (("counters", f"N {RULE['counter_N']}", list(H)[1]), ("transcript", f"hh >= {RULE['text_thr']:.2f}", list(H)[2]),
                        ("loudness", f"loud >= {RULE['loud_thr']:.1f} dB", list(H)[3])):
        m = re.search(rf"^{lab}\s+{re.escape(par)}\s+(\d+)/\d+\s+\d+\s+\S+\s+(\d+)/\d+\s+(\d+)/\d+\s+(\d+)\s*$", sec, re.M)
        if m:
            theirs = tuple(int(x) for x in m.groups())
            mine = R_b["frozen"][n]
            chk(f"{lab} row of caller_fit_report.txt (HOT handed, CLEAN, GREY, cost)", (mine["hot"], mine["clean"], mine["grey"], mine["cost"]), (theirs[0], theirs[1], theirs[2], theirs[3]))
        else:
            p(f"   {lab}: no row with parameters {par} in the saved caller_fit report; skipped")
    p("   SELFTEST", "PASSED" if ok else "FAILED")
    REPORT["selftest"] = bool(ok)


R_b = {}


def main():
    global R_b
    args = sys.argv[1:]
    bad = [a for a in args if a not in ("--labels", "--selftest-dev")]
    if bad:
        sys.exit("unknown argument " + " ".join(bad))
    st_dev = "--selftest-dev" in args
    p(f"Held-out analysis, seed {cda.SEED}, {cda.B} resamples of calls; rule frozen in caller_rule.json: {json.dumps({k: RULE[k] for k in ('sys_lo', 'hot', 'warm', 'strikes', 'counter_N', 'text_thr', 'loud_thr')})}")
    dev_rows, dev_all, _, _, _ = load_split("dev")
    add_loudness(dev_rows, dev_all)
    if st_dev:
        rows, allrows, state = dev_rows, dev_all, "complete"
        p("SELFTEST ON THE DEVELOPMENT SPLIT: no test data read. Models are fitted on and applied to development clips (in sample).")
        evname = "development"
    else:
        rows, allrows, expected, hum, txt = load_split("test")
        held = set(json.loads((ROOT / "labels" / "caller_test_clips.json").read_text())["clips"])
        exp_clips = {r["clip"] for r in expected}
        assert all(r["split"] == "test" for r in rows)
        assert held <= exp_clips, "held-back clips not all in the expected test set"
        present = {r["clip"] for r in rows}
        in_file_held = held & set(hum)
        held_scored = held & present
        if held_scored and held_scored != held:
            sys.exit(f"mixed state: {len(held_scored)} of the {len(held)} held-back clips are scored")
        partial = not held_scored
        if partial:
            assert not (held & {c for c, o in hum.items() if "hume" in o}), "a held-back clip is in the test results"
        unexpected = exp_clips - present - (held if partial else set())
        expect_n = len(exp_clips) - (len(held) if partial else 0)
        state = "partial" if partial else "complete"
        p(f"STATE: {state.upper()}. Test results hold {len(rows)} clips with a Hume result; expected {expect_n} ({len(exp_clips)} tagged adult turns of 1 s or more"
          + (f" minus {len(held)} held back" if partial else "") + f"); unexpected missing: {len(unexpected)}")
        if unexpected:
            p("   WARNING: missing Hume results for", sorted(unexpected)[:10], "..." if len(unexpected) > 10 else "")
        p(f"   clips in the Hume results file: {len(hum)} (all with split test: {all(r['split'] == 'test' for r in allrows if r['clip'] in hum)}); held-back clips present in it: {len(in_file_held)}")
        miss_t = len([r for r in rows if r["hh"] is None])
        p(f"   test clips without a transcript-judge value: {miss_t}")
        REPORT["state"] = {"state": state, "n_rows": len(rows), "expected": expect_n, "unexpected_missing": len(unexpected)}
        if partial:
            p("   NOTE: the 120 held-back clips are stratified toward angry turns, so these turn-level figures are on the remainder and will be recomputed when complete.")
        add_loudness(rows, allrows)
        evname = "test"
    REPORT["state_name"] = state

    part_a(rows, allrows, dev_rows, evname)
    packed = None
    if state == "complete":
        dev_pack = cf.build()[1:]          # development calls assembled by caller_fit.build()
        packed = part_b(rows, allrows, dev_pack, evname)
        R_b = REPORT["B"]
        if st_dev:
            selftest(rows, allrows, packed)
    else:
        p("\ncall-level results wait for the 120 held-back turns")
    if "--labels" in args and not st_dev:
        if state == "complete":
            part_c(rows, allrows, packed)
        else:
            p("\n--labels: complete state only; skipped")
    name = "caller_selftest_dev_report" if st_dev else "caller_test_report"
    (PRIV / f"{name}.json").write_text(json.dumps(REPORT, indent=1, default=float))
    (PRIV / f"{name}.txt").write_text(OUT.getvalue())
    print(f"\nwrote results/private/{name}.json and .txt")


if __name__ == "__main__":
    main()
