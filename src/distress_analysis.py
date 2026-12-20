"""Analysis for the distress route (PREREG step 6). Reads results only; no Hume call. Test LEGO calls are never read.

  distress_analysis.py interfere   check 1: does adding the four distress questions move the V1 answers or the frozen rule?
  distress_analysis.py fit         check 2: table of candidate lines, the lowest line meeting the limits (does NOT write caller_rule.json)
  distress_analysis.py heldout     Change 4 tests a to d and the three "counts against" tests, step-6 checks 4 and 5, on held-out actors
  distress_analysis.py calls       hand-offs on the 81 real development calls: anger rule alone, distress route alone, either
  distress_analysis.py --selftest  all three parts on synthetic random signals in a scratch directory (no API call)

Reports: results/private/distress_report_<part>.txt and .json. Intervals: 2,000 resamples of ACTORS (seed 762,
2.5 and 97.5 percentiles) from caller_dev_analysis.Boot. DISTRESSED / CALM / ANGRY are the groups of labels/distress_clips.json.
"""
import io
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy.stats import spearmanr

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402
import caller_dev_analysis as cda  # noqa: E402
import caller_rule as cr  # noqa: E402

ROOT = caller.ROOT
PRIV = ROOT / "results" / "private"
LABELS = ROOT / "labels" / "distress_clips.json"
V1_PATH = PRIV / "caller_dev.json"          # stored CALLER_V1 answers (development turns only)
OUT = io.StringIO()
REPORT = {}
LINES = [round(x, 1) for x in np.arange(0.5, 3.5001, 0.1)]
TAGS = ["neutral", "slightlyAngry", "angry", "veryAngry", "garbage"]
LIM_UPSET, LIM_DECISION = 0.15, 0.02        # check 1 limits
LIM_NEUTRAL, LIM_CALM = 0.05, 0.10          # check 2 limits
SHARED = ["to_system", "upset", "frustrated", "raised", "deliberate"]


def p(*a):
    s = " ".join(str(x) for x in a)
    print(s)
    OUT.write(s + "\n")


def save(part):
    (PRIV / f"distress_report_{part}.txt").write_text(OUT.getvalue())
    (PRIV / f"distress_report_{part}.json").write_text(json.dumps(REPORT, indent=1, default=float))
    print(f"\nwrote {PRIV / f'distress_report_{part}.txt'} and .json")


# ---------------------------------------------------------------- data
def lego_dev(v1_path, v2_path):
    """Development adult turns scored in both files (rows as caller_dev_analysis.load builds them: tag present, 1 s or more),
    and all development adult turns by call, as caller_fit.build() assembles them."""
    v1 = {r["clip"]: r["hume"] for r in json.loads(Path(v1_path).read_text()) if "hume" in r}
    v2 = json.loads(Path(v2_path).read_text())
    alldev = [r for r in caller.adults() if r["split"] == "dev"]
    rows = [r for r in alldev if r["clip"] in v1 and r["clip"] in v2 and r["emotion"] and r["dur"] >= 1.0]
    scored_calls = {r["call"] for r in rows}
    by_call = defaultdict(list)
    for r in sorted(alldev, key=lambda r: (r["call"], r["turn"])):
        if r["call"] in scored_calls:
            by_call[r["call"]].append(r)
    return rows, by_call, v1, v2


def clips_table():
    return {c["clip"]: c for c in json.loads(LABELS.read_text())["clips"]}


def rms_dbfs(path):
    import wave
    with wave.open(str(path)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(float) / 32768
    return float(20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9))


def cremad(split, path=None):
    """Rows for the clips of one split that have both versions scored: dict with group, actor, tel, wide signals."""
    res = json.loads(Path(path or PRIV / f"distress_{split}.json").read_text())
    T = clips_table()
    rows = []
    for clip, o in res.items():
        if clip in T and T[clip]["split"] == split and "tel" in o and "wide" in o:
            rows.append(dict(T[clip], tel=o["tel"], wide=o["wide"]))
    return sorted(rows, key=lambda r: r["clip"])


# ---------------------------------------------------------------- check 1
def interfere(v1_path=V1_PATH, v2_path=PRIV / "caller_dev_v2.json"):
    rows, by_call, v1, v2 = lego_dev(v1_path, v2_path)
    P = json.loads((ROOT / "caller_rule.json").read_text())
    p(f"CHECK 1, interference: {len(rows)} development turns scored with both V1 and V2 (same context line), {len(by_call)} calls")
    d = {k: float(np.mean([abs(v2[r["clip"]][k] - v1[r["clip"]][k]) for r in rows])) for k in SHARED}
    tones = sorted(v1[rows[0]["clip"]]["tone"])
    for t in tones:
        d["tone:" + t] = float(np.mean([abs(v2[r["clip"]]["tone"].get(t, 0) - v1[r["clip"]]["tone"].get(t, 0)) for r in rows]))
    d["upset_probs (mean of 5)"] = float(np.mean([abs(a - b) for r in rows for a, b in zip(v2[r["clip"]]["upset_probs"], v1[r["clip"]]["upset_probs"])]))
    p("mean absolute difference V2 vs V1, per shared answer:")
    for k, v in d.items():
        p(f"  {k:26s} {v:.4f}")
    # frozen rule over whole development calls, V1 answers against V2 answers (same n_reprompts, same turn order)
    changed = scored = 0
    calls_changed = 0
    handed_changed = 0
    all_turns = 0
    for c, turns in by_call.items():
        o1, s1 = cr.run_call(turns, P, {r["clip"]: v1[r["clip"]] for r in rows})
        o2, s2 = cr.run_call(turns, P, {r["clip"]: v2[r["clip"]] for r in rows})
        diff = [a["action"] != b["action"] for a, b in zip(o1, o2)]
        changed += sum(1 for a, b, t in zip(diff, o1, turns) if a and t["clip"] in v1 and t["clip"] in v2)
        all_turns += len(turns)
        calls_changed += any(diff)
        handed_changed += s1["handed_turn"] != s2["handed_turn"]
    scored = len(rows)
    share = changed / scored
    p(f"frozen rule decisions that change when V2 answers replace V1: {changed} of {scored} scored turns = {share:.2%} "
      f"(of all {all_turns} turns in these calls: {changed / all_turns:.2%}); "
      f"calls with any change {calls_changed} of {len(by_call)}; calls whose hand-off turn changes {handed_changed}")
    ok_u, ok_d = d["upset"] <= LIM_UPSET, share <= LIM_DECISION
    p(f"limits: mean |difference| in upset {d['upset']:.3f} (limit {LIM_UPSET}) -> {'within' if ok_u else 'OVER'}; "
      f"decisions changed {share:.2%} (limit {LIM_DECISION:.0%}) -> {'within' if ok_d else 'OVER'}")
    verdict = ("VERDICT: both limits met, the distress questions may ride in the same request as the V1 questions."
               if ok_u and ok_d else
               "VERDICT: a limit is exceeded, the distress questions go in a SEPARATE request in production and the anger rule keeps CALLER_V1 alone.")
    p(verdict)
    REPORT["interfere"] = {"n_turns": len(rows), "mean_abs_diff": d, "decisions_changed": changed, "share_changed": share,
                           "calls_with_change": calls_changed, "within_upset_limit": ok_u, "within_decision_limit": ok_d, "verdict": verdict}
    save("interfere")


# ---------------------------------------------------------------- check 2
def firing(vals, line):
    v = np.asarray(vals, float)
    return float((v >= line - 1e-9).mean()) if len(v) else float("nan")


def fit(v1_path=V1_PATH, v2_path=PRIV / "caller_dev_v2.json", dev_path=None, quiet=False):
    global OUT
    keep = OUT
    rows, _, _, v2 = lego_dev(v1_path, v2_path)
    heat = {t: [v2[r["clip"]]["distressed"] for r in rows if r["emotion"] == t] for t in TAGS}
    C = cremad("dev", dev_path)
    g = {(grp, ver): [r[ver]["distressed"] for r in C if r["group"] == grp] for grp in ("CALM", "ANGRY", "DISTRESSED") for ver in ("tel", "wide")}
    n_tags = ", ".join(t + " " + str(len(heat[t])) for t in TAGS)
    n_grp = ", ".join(k + " " + str(sum(1 for r in C if r["group"] == k)) for k in ("CALM", "ANGRY", "DISTRESSED"))
    if quiet:
        OUT = io.StringIO()   # the table is already in the fit report; keep the held-out report short
    p(f"CHECK 2, the line: development LEGO turns {len(rows)} ({n_tags}); development CREMA-D clips {len(C)} ({n_grp})")
    p("heat = the 'distressed' score (0 to 4). Share firing (score >= line). LEGO columns are real turns by listener tag; the distress route is not gated by 'talking to the system'.")
    p(f"{'line':>5s} | {'LEGO neut':>9s} {'slight':>7s} {'angry':>6s} {'vAngry':>7s} {'garb':>6s} | "
      f"{'CALM tel':>8s} {'ANGRY tel':>9s} {'DIST tel':>8s} | {'CALM wide':>9s} {'ANGRY wide':>10s} {'DIST wide':>9s}")
    table = []
    for L in LINES:
        row = {"line": L, **{t: firing(heat[t], L) for t in TAGS},
               **{f"{grp}_{ver}": firing(g[(grp, ver)], L) for grp in ("CALM", "ANGRY", "DISTRESSED") for ver in ("tel", "wide")}}
        table.append(row)
        p(f"{L:5.1f} | {row['neutral']:9.3f} {row['slightlyAngry']:7.3f} {row['angry']:6.3f} {row['veryAngry']:7.3f} {row['garbage']:6.3f} | "
          f"{row['CALM_tel']:8.3f} {row['ANGRY_tel']:9.3f} {row['DISTRESSED_tel']:8.3f} | {row['CALM_wide']:9.3f} {row['ANGRY_wide']:10.3f} {row['DISTRESSED_wide']:9.3f}")
    ok = [r for r in table if r["neutral"] <= LIM_NEUTRAL and r["CALM_tel"] <= LIM_CALM]
    p(f"limits: at most {LIM_NEUTRAL:.0%} of neutral-tagged real turns fire AND at most {LIM_CALM:.0%} of CALM development clips fire (telephone version, the primary one)")
    if ok:
        best = ok[0]
        p(f"LOWEST LINE MEETING BOTH LIMITS: {best['line']:.1f}  (neutral {best['neutral']:.1%}, CALM tel {best['CALM_tel']:.1%}; "
          f"DISTRESSED tel caught {best['DISTRESSED_tel']:.1%}, ANGRY tel fired {best['ANGRY_tel']:.1%})")
        enough = best["DISTRESSED_tel"] >= 0.5
        p(f"development DISTRESSED caught at that line: {best['DISTRESSED_tel']:.1%} -> "
          + ("at least half, so the third 'counts against' test does not trigger" if enough else
             "UNDER half: no line meets both false-alarm limits while catching half, which COUNTS AGAINST the route"))
        p(f"proposed value for caller_rule.json key distress_line: {best['line']:.1f}   (not written; the main session freezes it with a dated note)")
    else:
        best, enough = None, False
        p("NO line from 0.5 to 3.5 meets both limits: COUNTS AGAINST the route. Nothing proposed.")
    fit_report = {"table": table, "lowest_line": best["line"] if best else None, "dev_distressed_caught_at_line": best["DISTRESSED_tel"] if best else None,
                     "line_exists_catching_half": bool(best and enough)}
    REPORT["fit"] = fit_report
    if not quiet:
        save("fit")
    else:
        OUT = keep
        REPORT.pop("fit", None)
    return fit_report


# ---------------------------------------------------------------- checks 3 to 5
def boot_stat(rows, fn):
    """fn(rows_subset_list) -> number; actor-resampled interval. Returns (point, lo, hi)."""
    actors = sorted({r["actor"] for r in rows})
    B = cda.Boot(actors)
    sets = B.index_sets([r["actor"] for r in rows])
    point = fn(np.arange(len(rows)))
    return point, *cda.ci([fn(i) for i in sets])


def fmt_ci(t):
    return f"{cda.fmt(t[0])} [{cda.fmt(t[1])}, {cda.fmt(t[2])}]"


def auc(score, y):
    """Rank-based AUC, ties counted half: P(score of a random positive > score of a random negative)."""
    return cda.fast_auc(np.asarray(score, float), np.asarray(y))


def auc_selfcheck():
    assert auc([1, 2, 3, 4], [0, 0, 1, 1]) == 1.0, "perfectly separated must be 1.0"
    assert auc([4, 3, 2, 1], [0, 0, 1, 1]) == 0.0, "reversed must be 0.0"
    assert auc([1, 1, 1, 1], [0, 0, 1, 1]) == 0.5, "all tied must be 0.5"
    assert abs(auc([1, 3, 2, 4], [0, 1, 0, 1]) - 1.0) < 1e-12 and abs(auc([1, 3, 2, 3], [0, 1, 1, 0]) - 0.625) < 1e-12
    p("AUC self-check on toy data: separated 1.0, reversed 0.0, all tied 0.5 (asserted)")


def kind_heat(s):
    return max(s["frightened"], s["tearful"])


def heldout(line=None, held_path=None, dev_path=None, v1_path=V1_PATH, v2_path=PRIV / "caller_dev_v2.json"):
    """PREREG step 6 as changed by Change 4. Held-out actors only."""
    rule = json.loads((ROOT / "caller_rule.json").read_text())
    if "distress_line" not in rule or "distress_watch" not in rule:
        sys.exit("caller_rule.json has no distress_line / distress_watch yet")
    line, watch, hot = float(rule["distress_line"]), float(rule["distress_watch"]), float(rule["hot"])
    H = cremad("heldout", held_path)
    n_act = len({r["actor"] for r in H})
    grp = np.array([r["group"] for r in H])
    fearshare = np.array([r["shares"]["fear"] for r in H])
    sadshare = np.array([r["shares"]["sad"] for r in H])
    p(f"HELD-OUT ACTORS (PREREG step 6, Change 4): {len(H)} clips from {n_act} actors; "
      + ", ".join(f"{k} {int((grp == k).sum())}" for k in ("DISTRESSED", "CALM", "ANGRY"))
      + f"; kind heat k = max(P(frightened), P(tearful)); lines {line:.2f} (hand off) and {watch:.2f} (watch); intervals: 2,000 resamples of actors")
    auc_selfcheck()
    R = {"line": line, "watch": watch, "n_clips": len(H), "n_actors": n_act}
    answers = {"distressed": lambda s: s["distressed"], "tearful": lambda s: s["tearful"], "frightened": lambda s: s["frightened"],
               "urgent": lambda s: s["urgent"], "upset": lambda s: s["upset"], "frustrated": lambda s: s["frustrated"],
               "raised": lambda s: s["raised"], "k = max(frightened, tearful)": kind_heat}

    def ix(*groups):
        return [i for i in range(len(H)) if grp[i] in groups]

    def share(mask_idx, fired):
        """Share of the clips in mask_idx that fired, with an actor-resampled interval. Returns (point, lo, hi, count, n)."""
        rows_ = [H[i] for i in mask_idx]
        f = fired[mask_idx].astype(float)
        t = boot_stat(rows_, lambda i, f=f: float(f[i].mean()) if len(i) else float("nan"))
        return (*t, int(f.sum()), len(mask_idx))

    def fmt_share(t):
        return f"{fmt_ci(t[:3])}  ({t[3]} of {t[4]})"

    def auc_vs(vals, other):
        idx = ix("DISTRESSED", other)
        y = (grp[idx] == "DISTRESSED").astype(int)
        return boot_stat([H[i] for i in idx], lambda i, v=vals[idx], y=y: auc(v[i], y[i]))

    lead = ix("DISTRESSED")
    fear_led = np.array([i for i in lead if fearshare[i] >= sadshare[i]], int)
    sad_led = np.array([i for i in lead if fearshare[i] < sadshare[i]], int)
    for ver in ("tel", "wide"):
        p(f"\n=== {'TELEPHONE version (primary)' if ver == 'tel' else '16 kHz as released (alongside, to show the telephone shift)'} ===")
        k = np.array([kind_heat(r[ver]) for r in H])
        out = {}
        p("a. Ranking measure (AUC) of k, point [95% interval over actors]")
        for other in ("CALM", "ANGRY"):
            out[f"auc_k_vs_{other}"] = auc_vs(k, other)
            p(f"   DISTRESSED vs {other}: {fmt_ci(out[f'auc_k_vs_{other}'])}  (n {len(ix('DISTRESSED', other))})")
        p(f"b. Share of clips with k at or over the hand-off line {line:.2f}, and at or over the watch line {watch:.2f} (watched or handed off)")
        for g_ in ("DISTRESSED", "CALM", "ANGRY"):
            idx = np.array(ix(g_), int)
            out[f"hand_{g_}"], out[f"watch_{g_}"] = share(idx, k >= line - 1e-9), share(idx, k >= watch - 1e-9)
            p(f"   {g_:10s} at or over {line:.2f}: {fmt_share(out[f'hand_{g_}'])}   at or over {watch:.2f}: {fmt_share(out[f'watch_{g_}'])}")
        p("c. For comparison")
        dis = np.array([r[ver]["distressed"] for r in H])
        for other in ("CALM", "ANGRY"):
            out[f"auc_distressed_vs_{other}"] = auc_vs(dis, other)
            p(f"   'distressed' score, AUC DISTRESSED vs {other}: {fmt_ci(out[f'auc_distressed_vs_{other}'])}")
        for g_ in ("DISTRESSED", "CALM", "ANGRY"):
            idx = np.array(ix(g_), int)
            out[f"dist17_{g_}"] = share(idx, dis >= 1.7 - 1e-9)
            out[f"anger_{g_}"] = share(idx, np.array([r[ver]["upset"] for r in H]) >= hot - 1e-9)
            p(f"   {g_:10s} 'distressed' at or over 1.7: {fmt_share(out[f'dist17_{g_}'])}   frozen anger line alone (upset at or over {hot:.1f}): {fmt_share(out[f'anger_{g_}'])}")
        p("d. Fear-led (fear share >= sad share) and sad-led DISTRESSED clips, caught by k")
        for name, idx in (("fear-led", fear_led), ("sad-led", sad_led)):
            out[f"hand_{name}"], out[f"watch_{name}"] = share(idx, k >= line - 1e-9), share(idx, k >= watch - 1e-9)
            p(f"   {name:8s} {len(idx):3d} clips ({len({H[i]['actor'] for i in idx})} actors)  at or over {line:.2f}: {fmt_share(out[f'hand_{name}'])}   at or over {watch:.2f}: {fmt_share(out[f'watch_{name}'])}")
        # AUC of every single answer
        p("AUC by single answer (higher answer = more DISTRESSED), point [95% interval over actors]:")
        p(f"   {'':30s} {'DISTRESSED vs CALM':>28s} {'DISTRESSED vs ANGRY':>28s}")
        out["auc"] = {}
        loud = np.array([rms_dbfs(ROOT / "data" / "cremad" / ("tel" if ver == "tel" else "wav") / f"{r['clip']}.wav") for r in H])
        scorers = {n: np.array([f(r[ver]) for r in H]) for n, f in answers.items()}
        scorers["loudness alone (RMS dBFS)"] = loud
        for name, vals in scorers.items():
            cells = []
            for other in ("CALM", "ANGRY"):
                t = auc_vs(vals, other)
                out["auc"][f"{name}|{other}"] = t
                cells.append(fmt_ci(t))
            p(f"   {name:30s} {cells[0]:>28s} {cells[1]:>28s}")
        p(f"   (5. loudness baseline: the last row. A loudness AUC below 0.5 means DISTRESSED clips are quieter than the comparison group.)")
        # step 6 check 4: P(frightened) against the listeners' fear share, five bins, all held-out clips
        pf = np.array([r[ver]["frightened"] for r in H])
        edges = [0, .2, .4, .6, .8, 1.0 + 1e-9]
        bins = []
        p("4. P(frightened) against the share of listeners who chose fear (voice only), five bins, all held-out clips:")
        p(f"   {'fear share':>10s} {'clips':>6s} {'mean listener fear':>19s} {'mean P(frightened)':>19s}")
        for lo, hi in zip(edges[:-1], edges[1:]):
            m = (fearshare >= lo) & (fearshare < hi)
            row = {"bin": f"{lo:.1f}-{min(hi, 1):.1f}", "n": int(m.sum()), "listener_fear": float(fearshare[m].mean()) if m.any() else None,
                   "p_frightened": float(pf[m].mean()) if m.any() else None}
            bins.append(row)
            p(f"   {row['bin']:>10s} {row['n']:6d} {cda.fmt(row['listener_fear']):>19s} {cda.fmt(row['p_frightened']):>19s}")
        rho = float(spearmanr(pf, fearshare)[0]) if len(set(fearshare)) > 1 and len(set(pf)) > 1 else None
        out["frightened_bins"], out["spearman_frightened_fear"] = bins, rho
        p(f"   Spearman rank correlation, all {len(H)} clips: {cda.fmt(rho)}")
        R[ver] = out

        p("\n   COUNTS AGAINST THE ROUTE (PASS = does not count against it), " + ("telephone version" if ver == "tel" else "16 kHz version"))
        tests = [
            (f"AUC of k, DISTRESSED vs CALM, at least 0.80: {out['auc_k_vs_CALM'][0]:.3f}", out["auc_k_vs_CALM"][0] >= 0.80),
            (f"at least half of DISTRESSED at or over {watch:.2f}: {out['watch_DISTRESSED'][0]:.3f}", out["watch_DISTRESSED"][0] >= 0.5),
            (f"at most 20% of ANGRY at or over {line:.2f}: {out['hand_ANGRY'][0]:.3f}", out["hand_ANGRY"][0] <= 0.20),
        ]
        for n_, (txt, ok) in enumerate(tests, 1):
            p(f"   {n_}. {txt} -> {'PASS' if ok else 'FAIL'}")
        out["tests"] = [bool(ok) for _, ok in tests]
        p("   Verdict: " + ("none of the three counts against the route." if all(out["tests"]) else "the route is NOT READY (experimental in the app, or dropped)."))
    p("\nTranscript comparison: stated, not scored. Every actor says the same 12 sentences, so a transcript cannot separate these clips by construction.")
    p("A single acted clip cannot test the 'two turns running' path; its false-alarm side is measured on real calls only (part: calls).")
    REPORT["heldout"] = R
    save("heldout")


# ---------------------------------------------------------------- real development calls
def calls(v2_path=PRIV / "caller_dev_v2.json"):
    """Hand-offs on the 81 development calls: anger rule alone (stored V1 answers, as caller_fit.build() runs it), the distress
    route alone (V2 answers, two levels, gated by sys_lo), and either. HOT / CLEAN / GREY as in caller_fit.build()."""
    import caller_fit as cf
    P = json.loads((ROOT / "caller_rule.json").read_text())
    _, by_call, call_ids, kind, _, hume_of, _, _ = cf.build()
    v2 = json.loads(Path(v2_path).read_text())
    res = {c: {"anger": None, "distress": None} for c in call_ids}
    n_missing = 0
    for c in call_ids:
        _, summ = cr.run_call(by_call[c], P, hume_of)
        res[c]["anger"] = summ["handed_turn"] if summ["handed"] else None
        run, hit = 0, None
        for t in by_call[c]:
            h = v2.get(t["clip"])
            if h is None:
                n_missing += 1
                continue                                   # unscored turn: the run is unchanged
            if h["to_system"] < P["sys_lo"]:
                run = 0                                    # gated out: the run is reset
                continue
            k = kind_heat(h)
            run = run + 1 if k >= P["distress_watch"] else 0
            if k >= P["distress_line"] or run >= 2:
                hit = t["turn"]
                break
        res[c]["distress"] = hit
    p(f"CALLS: the {len(call_ids)} real development calls; anger rule on stored V1 answers (hot {P['hot']}, warm {P['warm']}, strikes {P['strikes']}); "
      f"distress route on V2 answers (lines {P['distress_line']} and {P['distress_watch']}, gate {P['sys_lo']}); {n_missing} turns without a V2 answer left the state unchanged")
    p(f"{'kind':6s} {'calls':>5s} {'anger alone':>12s} {'distress alone':>15s} {'either':>7s} {'both':>5s}")
    table = {}
    for kd in ("HOT", "CLEAN", "GREY"):
        cs = [c for c in call_ids if kind[c] == kd]
        a = sum(res[c]["anger"] is not None for c in cs)
        d = sum(res[c]["distress"] is not None for c in cs)
        e = sum(res[c]["anger"] is not None or res[c]["distress"] is not None for c in cs)
        b = sum(res[c]["anger"] is not None and res[c]["distress"] is not None for c in cs)
        table[kd] = {"calls": len(cs), "anger": a, "distress": d, "either": e, "both": b}
        p(f"{kd:6s} {len(cs):5d} {a:12d} {d:15d} {e:7d} {b:5d}")
    extra = [c for c in call_ids if res[c]["distress"] is not None and res[c]["anger"] is None]
    p("calls handed off by the distress route only: " + (", ".join(f"{c} ({kind[c]}, turn {res[c]['distress']})" for c in extra) or "none"))
    REPORT["calls"] = {"table": table, "distress_only": extra, "per_call": res}
    save("calls")


# ---------------------------------------------------------------- selftest
def selftest():
    global PRIV, OUT
    scratch = Path("/private/tmp/claude-501/s/098455719425/scratchpad/distress_selftest")
    scratch.mkdir(parents=True, exist_ok=True)
    PRIV = scratch
    rng = np.random.default_rng(1)
    # synthetic LEGO V1 (stored) and V2 = V1 plus noise, for the real development clip ids
    real = [r for r in json.loads((ROOT / "results" / "private" / "caller_dev.json").read_text()) if "hume" in r]

    def sig(base_up, extra=None):
        pr = rng.dirichlet(np.ones(5))
        s = {"to_system": float(rng.random()), "upset": float(np.clip(base_up, 0, 4)), "upset_probs": [float(x) for x in pr],
             "frustrated": float(rng.random()), "raised": float(rng.random()), "deliberate": float(rng.random()),
             "tone": {k: float(v) for k, v in zip(["Calm", "Irritated", "Angry", "Unsure"], rng.dirichlet(np.ones(4)))},
             "tokens": 1000, "latency": 0.5}
        if extra is not None:
            s.update(extra)
        return s

    v1 = [{"clip": r["clip"], "hume": sig(rng.random() * 3)} for r in real]
    (scratch / "caller_dev.json").write_text(json.dumps(v1))
    v2 = {}
    for r in v1:
        h = dict(r["hume"])
        h["upset"] = float(np.clip(h["upset"] + rng.normal(0, 0.1), 0, 4))
        h["distressed"] = float(rng.random() * 3)
        h["distressed_probs"] = [0.2] * 5
        for k in ("tearful", "frightened", "urgent"):
            h[k] = float(rng.random())
        v2[r["clip"]] = h
    (scratch / "caller_dev_v2.json").write_text(json.dumps(v2))
    T = clips_table()
    shift = {"DISTRESSED": 1.0, "CALM": 0.0, "ANGRY": 0.5}
    for split in ("dev", "heldout"):
        res = {}
        for c in T.values():
            if c["split"] != split:
                continue
            res[c["clip"]] = {ver: dict(sig(rng.random() * 4), distressed=float(np.clip(rng.random() * 2 + shift[c["group"]] * (1.2 if ver == "tel" else 1.0), 0, 4)),
                                        distressed_probs=[0.2] * 5, tearful=float(rng.random()), frightened=float(rng.random()), urgent=float(rng.random()))
                              for ver in ("tel", "wide")}
        (scratch / f"distress_{split}.json").write_text(json.dumps(res))
    for part, fn in (("interfere", lambda: interfere(scratch / "caller_dev.json", scratch / "caller_dev_v2.json")),
                     ("fit", lambda: fit(scratch / "caller_dev.json", scratch / "caller_dev_v2.json", scratch / "distress_dev.json")),
                     ("heldout", lambda: heldout(None, scratch / "distress_heldout.json", scratch / "distress_dev.json",
                                                 scratch / "caller_dev.json", scratch / "caller_dev_v2.json"))):
        OUT = io.StringIO()
        REPORT.clear()
        print(f"\n########## selftest: {part}")
        fn()
    print("\nSELFTEST COMPLETE: reports in", scratch)


def main():
    global OUT
    a = sys.argv[1:]
    if a == ["--selftest"]:
        return selftest()
    if len(a) != 1 or a[0] not in ("interfere", "fit", "heldout", "calls"):
        sys.exit(__doc__)
    {"interfere": interfere, "fit": fit, "heldout": heldout, "calls": calls}[a[0]]()


if __name__ == "__main__":
    main()
