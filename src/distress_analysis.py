"""Analysis for the distress route (PREREG step 6). Reads results only; no Hume call. Test LEGO calls are never read.

  distress_analysis.py interfere   check 1: does adding the four distress questions move the V1 answers or the frozen rule?
  distress_analysis.py fit         check 2: table of candidate lines, the lowest line meeting the limits (does NOT write caller_rule.json)
  distress_analysis.py heldout     checks 3, 4, 5 on held-out actors (needs distress_line in caller_rule.json)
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


def heldout(line=None, held_path=None, dev_path=None, v1_path=V1_PATH, v2_path=PRIV / "caller_dev_v2.json"):
    if line is None:
        rule = json.loads((ROOT / "caller_rule.json").read_text())
        if "distress_line" not in rule:
            sys.exit("caller_rule.json has no distress_line yet: freeze it first (PREREG step 6)")
        line = float(rule["distress_line"])
    H = cremad("heldout", held_path)
    n_act = len({r["actor"] for r in H})
    grp = np.array([r["group"] for r in H])
    p(f"CHECKS 3 to 5, held-out actors: {len(H)} clips from {n_act} actors; "
      + ", ".join(f"{k} {int((grp == k).sum())}" for k in ("DISTRESSED", "CALM", "ANGRY")) + f"; frozen line {line:.2f}; intervals: 2,000 resamples of actors")
    R = {"line": line, "n_clips": len(H), "n_actors": n_act}
    answers = {"distressed": lambda s: s["distressed"], "tearful": lambda s: s["tearful"], "frightened": lambda s: s["frightened"],
               "urgent": lambda s: s["urgent"], "old 'upset'": lambda s: s["upset"]}

    def sub(a, b):
        return [i for i, r in enumerate(H) if r["group"] in (a, b)]

    for ver in ("tel", "wide"):
        p(f"\n=== {'TELEPHONE version (primary)' if ver == 'tel' else '16 kHz as released'} ===")
        heat = np.array([r[ver]["distressed"] for r in H])
        loud = np.array([rms_dbfs(ROOT / "data" / "cremad" / ("tel" if ver == "tel" else "wav") / f"{r['clip']}.wav") for r in H])
        out = {}
        # check 3: AUC of the distress heat, and shares at the frozen line
        for other in ("CALM", "ANGRY"):
            idx = sub("DISTRESSED", other)
            rows_ = [H[i] for i in idx]
            y = (grp[idx] == "DISTRESSED").astype(int)
            out[f"auc_heat_vs_{other}"] = boot_stat(rows_, lambda i, h=heat[idx], y=y: cda.fast_auc(h[i], y[i]))
            p(f"AUC distress heat, DISTRESSED vs {other}: {fmt_ci(out[f'auc_heat_vs_{other}'])}  (n {len(idx)})")
        for g_ in ("DISTRESSED", "CALM", "ANGRY"):
            idx = [i for i in range(len(H)) if grp[i] == g_]
            rows_ = [H[i] for i in idx]
            fired = (heat[idx] >= line - 1e-9).astype(float)
            out[f"fire_{g_}"] = boot_stat(rows_, lambda i, f=fired: float(f[i].mean()))
            p(f"share of {g_} at or above the line: {fmt_ci(out[f'fire_{g_}'])}  ({int(fired.sum())} of {len(idx)})")
        # check 5: each new answer, the old upset score, and loudness
        p("AUC by answer (higher answer = more DISTRESSED), point [95% interval over actors]:")
        p(f"  {'':16s} {'DISTRESSED vs CALM':>30s} {'DISTRESSED vs ANGRY':>30s}")
        out["auc"] = {}
        scorers = {k: np.array([f(r[ver]) for r in H]) for k, f in answers.items()}
        scorers["loudness (RMS dBFS)"] = loud
        for name, vals in scorers.items():
            cells = []
            for other in ("CALM", "ANGRY"):
                idx = sub("DISTRESSED", other)
                y = (grp[idx] == "DISTRESSED").astype(int)
                t = boot_stat([H[i] for i in idx], lambda i, v=vals[idx], y=y: cda.fast_auc(v[i], y[i]))
                out["auc"][f"{name}|{other}"] = t
                cells.append(fmt_ci(t))
            p(f"  {name:20s} {cells[0]:>30s} {cells[1]:>30s}")
        # check 4: P(frightened) against listeners' fear share in five bins
        pf = np.array([r[ver]["frightened"] for r in H])
        fear = np.array([r["shares"]["fear"] for r in H])
        edges = [0, .2, .4, .6, .8, 1.0 + 1e-9]
        bins = []
        p("P(frightened) against the share of listeners who chose fear (voice only), five bins:")
        p(f"  {'fear share':>12s} {'clips':>6s} {'mean listener fear':>19s} {'mean P(frightened)':>19s}")
        for lo, hi in zip(edges[:-1], edges[1:]):
            m = (fear >= lo) & (fear < hi)
            row = {"bin": f"{lo:.1f}-{min(hi, 1):.1f}", "n": int(m.sum()), "listener_fear": float(fear[m].mean()) if m.any() else None,
                   "p_frightened": float(pf[m].mean()) if m.any() else None}
            bins.append(row)
            p(f"  {row['bin']:>12s} {row['n']:6d} {cda.fmt(row['listener_fear'] if m.any() else None):>19s} {cda.fmt(row['p_frightened'] if m.any() else None):>19s}")
        rho = float(spearmanr(pf, fear)[0]) if len(set(fear)) > 1 and len(set(pf)) > 1 else None
        out["frightened_bins"], out["spearman_frightened_fear"] = bins, rho
        p(f"  Spearman (all {len(H)} held-out clips): {cda.fmt(rho)}")
        R[ver] = out

    # the three tests that count against the route
    a = R["tel"]["auc_heat_vs_CALM"][0]
    c = R["tel"]["fire_DISTRESSED"][0]
    f = fit(v1_path, v2_path, dev_path, quiet=True)
    t1, t2, t3 = a >= 0.80, c >= 0.5, bool(f["line_exists_catching_half"])
    p("\n=== COUNTS AGAINST THE ROUTE (PASS = does not count against it) ===")
    p(f"1. held-out AUC DISTRESSED vs CALM, telephone, at least 0.80: {a:.3f} -> {'PASS' if t1 else 'FAIL'}")
    p(f"2. at the frozen line {line:.2f}, at least half of held-out DISTRESSED caught (telephone): {c:.3f} -> {'PASS' if t2 else 'FAIL'}")
    p(f"3. a line exists meeting both false-alarm limits on development data while catching half of development DISTRESSED: "
      f"{'yes' if t3 else 'no'} -> {'PASS' if t3 else 'FAIL'}")
    p("Verdict: " + ("none of the three counts against the route." if t1 and t2 and t3 else "the route is NOT READY (experimental in the app, or dropped)."))
    p("Transcript comparison: stated, not scored. Every actor says the same 12 sentences, so a transcript cannot separate these clips by construction.")
    R["dev_line_search"] = {k: f[k] for k in ("lowest_line", "dev_distressed_caught_at_line", "line_exists_catching_half")}
    R["tests"] = {"auc_ok": t1, "caught_half": t2, "line_exists": t3}
    REPORT["heldout"] = R
    save("heldout")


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
                     ("heldout", lambda: heldout(1.5, scratch / "distress_heldout.json", scratch / "distress_dev.json",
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
    if len(a) != 1 or a[0] not in ("interfere", "fit", "heldout"):
        sys.exit(__doc__)
    {"interfere": interfere, "fit": fit, "heldout": heldout}[a[0]]()


if __name__ == "__main__":
    main()
