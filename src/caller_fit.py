"""Fit the hand-off rule's thresholds on DEVELOPMENT calls and compare it with three simpler rules.

  caller_fit.py          prints the report, saves results/private/caller_fit_report.txt
  caller_fit.py write    also writes caller_rule.json in the repo root (only when the main session says freeze)

Development calls only: rows with split "test" are never read. No outside service is called.

Call level. A call is all development adult caller turns with the same "call", in turn order. Only calls
with at least one scored clip count.
  HOT   call: at least one turn tagged angry or veryAngry (first_hot = turn number of the first).
  CLEAN call: no turn tagged slightlyAngry, angry or veryAngry.
  GREY  call: everything else (slightly angry at most).
A rule hands a call off at the first turn where it fires; rules only look backwards.

Cost of a parameter setting = 5 x (HOT calls never handed off) + 1 x (CLEAN calls handed off). GREY calls carry
no cost. A missed upset caller is priced at five needless hand-offs. The dollar anchor is $13.50 for a
person-handled contact against $1.84 self-service, so a needless hand-off costs about $11.66 and a missed upset
caller is priced at about $58. These are assumptions to be replaced with the buyer's own numbers.

Tie-breaks (Hume rule): lower cost, fewer CLEAN hand-offs, fewer GREY hand-offs, higher hot, higher warm, higher
strikes. The comparison rules use the same, with a higher N / threshold as the last step.
"""
import io
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402
import caller_dev_analysis as cda  # noqa: E402
import caller_kill as ck  # noqa: E402
import caller_rule as cr  # noqa: E402

ROOT = caller.ROOT
SYS_LO = 0.30
COST_MISS, COST_WASTE = 5, 1
STRIKES = [2, 3, 4, 5, 6, 8, 10]
OUT = io.StringIO()


def p(*a):
    s = " ".join(str(x) for x in a)
    print(s)
    OUT.write(s + "\n")


# ---------------------------------------------------------------- data
def build():
    rows, alldev = cda.load()
    assert all(r["split"] == "dev" for r in alldev)
    scored_calls = {r["call"] for r in rows}
    by_call = {}
    for r in sorted(alldev, key=lambda r: (r["call"], r["turn"])):
        if r["call"] in scored_calls:
            by_call.setdefault(r["call"], []).append(r)
    calls = sorted(by_call)
    kind, first_hot = {}, {}
    for c in calls:
        tags = [t["emotion"] for t in by_call[c]]
        hot = [t["turn"] for t in by_call[c] if t["emotion"] in ("angry", "veryAngry")]
        if hot:
            kind[c], first_hot[c] = "HOT", min(hot)
        elif any(e == "slightlyAngry" for e in tags):
            kind[c] = "GREY"
        else:
            kind[c] = "CLEAN"
    hume_of = {r["clip"]: r["hume"] for r in rows}
    hh = {r["clip"]: r["hh"] for r in rows if r["hh"] is not None}
    loud = {r["clip"]: ck.loud(ROOT / r["wav"]) for r in rows}
    return rows, by_call, calls, kind, first_hot, hume_of, hh, loud


# ---------------------------------------------------------------- fitting machinery
class Family:
    """A grid of settings; hand[i][j] = turn where setting i hands off call j (nan = never)."""
    def __init__(self, name, settings, fn, calls, kind, tiekey):
        self.name, self.settings, self.calls, self.kind = name, settings, calls, kind
        self.hand = np.array([[np.nan if (x := fn(s, c)) is None else x for c in calls] for s in settings], float)
        self.tiekey = tiekey
        self.k = np.array([kind[c] for c in calls])

    def counts(self, i, idx=None):
        idx = np.arange(len(self.calls)) if idx is None else idx
        h = ~np.isnan(self.hand[i, idx]); k = self.k[idx]
        miss = int(((k == "HOT") & ~h).sum()); waste = int(((k == "CLEAN") & h).sum()); grey = int(((k == "GREY") & h).sum())
        return miss, waste, grey

    def key(self, i, idx=None):
        m, w, g = self.counts(i, idx)
        return (COST_MISS * m + COST_WASTE * w, w, g) + self.tiekey(self.settings[i])

    def best(self, idx=None):
        return min(range(len(self.settings)), key=lambda i: self.key(i, idx))

    def cost(self, i, idx=None):
        return self.key(i, idx)[0]

    def matched(self, target_share):
        """Setting whose CLEAN hand-off share is closest to target; ties by the usual key."""
        n_clean = int((self.k == "CLEAN").sum())
        return min(range(len(self.settings)), key=lambda i: (abs(self.counts(i)[1] / n_clean - target_share),) + self.key(i))


def fmt_params(name, s):
    if name == "Hume":
        return f"hot {s['hot']:.1f}, warm {s['warm']:.1f}, strikes {s['strikes']}"
    if name == "counters":
        return f"N {s}"
    if name == "text":
        return f"hh >= {s:.2f}"
    return f"loud >= {s:.1f} dB"


def main():
    write = len(sys.argv) > 1 and sys.argv[1] == "write"
    if len(sys.argv) > 1 and sys.argv[1] not in ("write",):
        sys.exit("only argument allowed: write")
    rows, by_call, calls, kind, first_hot, hume_of, hh, loud = build()
    nH = sum(kind[c] == "HOT" for c in calls); nC = sum(kind[c] == "CLEAN" for c in calls); nG = sum(kind[c] == "GREY" for c in calls)
    p(f"development calls with a scored clip: {len(calls)}  (HOT {nH}, CLEAN {nC}, GREY {nG}); scored clips {len(rows)}")
    p("HOT calls (first_hot turn, turns in call, scored clips):",
      ", ".join(f"{c}(t{first_hot[c]},{len(by_call[c])},{sum(t['clip'] in hume_of for t in by_call[c])})" for c in calls if kind[c] == "HOT"))
    p(f"cost = {COST_MISS} x HOT calls never handed off + {COST_WASTE} x CLEAN calls handed off (assumed prices, see docstring)\n")

    # ---- families
    hot_grid = [round(x, 1) for x in np.arange(1.6, 3.0001, 0.1)]
    hs = []
    for hot in hot_grid:
        w = 1.2
        while w <= hot - 0.1 + 1e-9:
            for st in STRIKES:
                hs.append({"sys_lo": SYS_LO, "hot": hot, "warm": round(w, 1), "strikes": st})
            w += 0.1
    fam_h = Family("Hume", hs, lambda s, c: cr.run_call(by_call[c], s, hume_of)[1]["handed_turn"], calls, kind,
                   lambda s: (-s["hot"], -s["warm"], -s["strikes"]))
    Ns = list(range(2, 41))
    fam_c = Family("counters", Ns, lambda n, c: cr.run_counter_rule(by_call[c], n), calls, kind, lambda n: (-n,))
    tv = sorted(set(hh.values()))
    fam_t = Family("text", tv, lambda t, c: cr.run_score_rule(by_call[c], hh, t), calls, kind, lambda t: (-t,))
    lv = sorted(set(float(x) for x in np.quantile(list(loud.values()), np.linspace(0, 1, 62)[1:-1])))
    fam_l = Family("loud", lv, lambda t, c: cr.run_score_rule(by_call[c], loud, t), calls, kind, lambda t: (-t,))
    fams = [fam_h, fam_c, fam_t, fam_l]

    # ---- 1. Hume fit
    order = sorted(range(len(hs)), key=fam_h.key)
    p("== 1. Hume rule fit (sys_lo 0.30), 10 best settings ==")
    p("rank  hot warm strikes | cost  missed-HOT  CLEAN-handed  GREY-handed")
    for r, i in enumerate(order[:10], 1):
        m, w, g = fam_h.counts(i); s = hs[i]
        p(f"{r:>4}  {s['hot']:.1f}  {s['warm']:.1f}  {s['strikes']:>6} | {fam_h.cost(i):>4}  {m:>10}  {w:>12}  {g:>11}")
    bi = order[0]; B = hs[bi]
    p(f"winner: {fmt_params('Hume', B)}; settings in grid {len(hs)}")
    edges = []
    if B["hot"] in (hot_grid[0], hot_grid[-1]): edges.append("hot on grid edge")
    if B["warm"] == 1.2: edges.append("warm on grid floor")
    if abs(B["warm"] - (B["hot"] - 0.1)) < 1e-9: edges.append("warm at hot-0.1 ceiling")
    if B["strikes"] in (STRIKES[0], STRIKES[-1]): edges.append("strikes on grid edge")
    p("edge check:", "; ".join(edges) or "none of the winning parameters sits on an edge")
    ties = sum(fam_h.cost(i) == fam_h.cost(bi) for i in range(len(hs)))
    p(f"settings with exactly the winning cost: {ties}; within +1: {sum(fam_h.cost(i) <= fam_h.cost(bi) + 1 for i in range(len(hs)))}; within +3: {sum(fam_h.cost(i) <= fam_h.cost(bi) + 3 for i in range(len(hs)))}")
    idx_of = {(s["hot"], s["warm"], s["strikes"]): i for i, s in enumerate(hs)}

    def near(h, w, st):
        return fam_h.cost(idx_of[(round(h, 1), round(w, 1), st)]) if (round(h, 1), round(w, 1), st) in idx_of else None
    p("cost near the winner (others fixed; '-' = outside grid):")
    for lab, dh, dw in [("hot -0.2", -.2, 0), ("hot -0.1", -.1, 0), ("hot +0.1", .1, 0), ("hot +0.2", .2, 0),
                        ("warm -0.2", 0, -.2), ("warm -0.1", 0, -.1), ("warm +0.1", 0, .1), ("warm +0.2", 0, .2)]:
        v = near(B["hot"] + dh, B["warm"] + dw, B["strikes"])
        p(f"  {lab}: {'-' if v is None else v}")
    si = STRIKES.index(B["strikes"])
    for lab, d in [("strikes one step down", -1), ("strikes one step up", 1)]:
        v = near(B["hot"], B["warm"], STRIKES[si + d]) if 0 <= si + d < len(STRIKES) else None
        p(f"  {lab}: {'-' if v is None else v}")
    p()

    # ---- 2. other fits
    p("== 2. Comparison rules, fitted the same way ==")
    best = {"Hume": bi}
    for f in (fam_c, fam_t, fam_l):
        o = sorted(range(len(f.settings)), key=f.key); best[f.name] = o[0]
        m, w, g = f.counts(o[0])
        p(f"{f.name}: best {fmt_params(f.name, f.settings[o[0]])}; cost {f.cost(o[0])} (missed HOT {m}, CLEAN handed {w}, GREY handed {g}); "
          f"next best costs: {[f.cost(i) for i in o[1:6]]}; settings {len(f.settings)}")
    p()

    # ---- 3. leave-one-call-out
    p("== 3. Leave-one-call-out (refit on the other calls, apply to the held-out call, sum the cost) ==")
    n = len(calls)
    for f in (fam_h, fam_c):
        tot, chosen = 0, []
        for j in range(n):
            idx = np.array([k for k in range(n) if k != j])
            i = f.best(idx)
            chosen.append(i)
            tot += f.cost(i, np.array([j]))
        spread = {}
        for i in chosen:
            key = fmt_params(f.name, f.settings[i]); spread[key] = spread.get(key, 0) + 1
        top = sorted(spread.items(), key=lambda kv: -kv[1])[:4]
        p(f"{f.name}: in-sample cost {f.cost(best[f.name])}; leave-one-call-out cost {tot}; distinct refits {len(spread)}; most common: {top}")
    p()

    # ---- 4. table
    def row(f, i, label):
        h = ~np.isnan(f.hand[i]); k = f.k
        hotm = np.array([c in first_hot for c in calls])
        fh = np.array([first_hot.get(c, np.nan) for c in calls])
        hot_h = h & (k == "HOT")
        early = int((hot_h & (f.hand[i] <= fh)).sum())
        med = float(np.median((f.hand[i] - fh)[hot_h])) if hot_h.any() else float("nan")
        m, w, g = f.counts(i)
        return (f"{label:<14}{fmt_params(f.name, f.settings[i]):<34}{int(hot_h.sum()):>3}/{nH:<3}{early:>9}{med:>+11.1f}"
                f"{w:>7}/{nC:<3}{g:>7}/{nG:<3}{f.cost(i):>6}")
    hdr = f"{'rule':<14}{'parameters':<34}{'HOT off':>7}{'<=first':>9}{'med(t-fh)':>11}{'CLEAN off':>11}{'GREY off':>11}{'cost':>6}"
    p("== 4. The four fitted rules ==")
    p(hdr)
    names = {"Hume": "Hume", "counters": "counters", "text": "transcript", "loud": "loudness"}
    for f in fams:
        p(row(f, best[f.name], names[f.name]))
    share = fam_h.counts(bi)[1] / nC
    p(f"\nAt matched waste (CLEAN share handed off as close as possible to Hume's {fam_h.counts(bi)[1]}/{nC} = {share:.3f}):")
    p(hdr)
    for f in fams:
        i = bi if f is fam_h else f.matched(share)
        p(row(f, i, names[f.name]))
    p()

    # ---- 5. turn level under fitted Hume rule
    p("== 5. Turn level under the fitted Hume rule (scored turns only) ==")
    tags = ["neutral", "slightlyAngry", "angry", "veryAngry", "garbage"]
    tab = {t: {a: 0 for a in cr.ACTIONS} for t in tags}
    reasons = {"sounds upset now": 0, "re-asked": 0, "two scored turns running": 0}
    first_fire = {}
    for c in calls:
        outs, summ = cr.run_call(by_call[c], B, hume_of)
        for t, o in zip(by_call[c], outs):
            if t["clip"] in hume_of:
                tab[t["emotion"]][o["action"]] += 1
        for o in outs:
            if o["action"] == "handoff" and o["heat"] is not None and o["clip"] in hume_of:
                first_fire[c] = o["why"]
                break
    for why in first_fire.values():
        for k in reasons:
            if k in why:
                reasons[k] += 1
    p(f"{'tag':<15}" + "".join(f"{a:>9}" for a in cr.ACTIONS) + f"{'total':>8}")
    for t in tags:
        p(f"{t:<15}" + "".join(f"{tab[t][a]:>9}" for a in cr.ACTIONS) + f"{sum(tab[t].values()):>8}")
    p("first hand-off per call, by reason:", reasons, f"(calls handed off: {len(first_fire)})")
    by_kind = {}
    for c, why in first_fire.items():
        for k in reasons:
            if k in why:
                by_kind.setdefault(kind[c], {}).setdefault(k, 0)
                by_kind[kind[c]][k] += 1
    p("  split by call type:", by_kind)
    p()

    # ---- hand check trace
    hot_h = [c for c in calls if kind[c] == "HOT" and not np.isnan(fam_h.hand[bi][calls.index(c)])]
    if hot_h:
        c = hot_h[0]
        outs, summ = cr.run_call(by_call[c], B, hume_of)
        p(f"-- trace of HOT call {c} (first_hot turn {first_hot[c]}); table says hand-off at turn {int(fam_h.hand[bi][calls.index(c)])} --")
        ht = summ["handed_turn"]
        for t, o in zip(by_call[c], outs):
            if abs(t["turn"] - ht) > 6:
                continue
            p(f"  turn {t['turn']:>2} tag {t['emotion']:<14} n_reprompts {int(t['n_reprompts'])} heat {o['heat']} -> {o['action']}" + (" <-- first hand-off" if o["turn"] == summ["handed_turn"] and o["action"] == "handoff" else ""))
        p()

    # ---- 6. review queue
    p("== 6. Review queue: all development calls with a scored clip, ranked (ties by call id) ==")
    qs = {c: cr.run_call(by_call[c], B, hume_of)[1]["queue_score"] for c in calls}
    final_rep = {c: by_call[c][-1]["n_reprompts"] for c in calls}
    max_hh = {c: max([hh[t["clip"]] for t in by_call[c] if t["clip"] in hh], default=0.0) for c in calls}
    p(f"{'ranking':<26}" + "".join(f"{'P@%d HOT' % k:>10}{'P@%d H|G' % k:>10}" for k in (5, 10, 20)) + f"{'HOT in 10':>11}{'HOT in 20':>11}   ties across cut 20")
    for lab, sc in [("Hume queue_score", qs), ("final re-prompt count", final_rep), ("max transcript hh", max_hh)]:
        rk = sorted(calls, key=lambda c: (-sc[c], c))
        cells = ""
        for k in (5, 10, 20):
            top = rk[:k]
            cells += f"{sum(kind[c] == 'HOT' for c in top) / k:>10.2f}{sum(kind[c] != 'CLEAN' for c in top) / k:>10.2f}"
        h10 = sum(kind[c] == "HOT" for c in rk[:10]); h20 = sum(kind[c] == "HOT" for c in rk[:20])
        tie = sum(sc[c] == sc[rk[19]] for c in calls)
        p(f"{lab:<26}{cells}{h10:>8}/{nH:<3}{h20:>7}/{nH:<3}   {tie} calls share the score at rank 20")
    p(f"base rates: HOT {nH / len(calls):.2f}, HOT or GREY {(nH + nG) / len(calls):.2f}")
    p()

    # ---- fragility notes
    miss = [c for c in calls if kind[c] == "HOT" and np.isnan(fam_h.hand[bi][calls.index(c)])]
    p("HOT calls the fitted Hume rule never hands off:", miss)

    (ROOT / "results" / "private").mkdir(parents=True, exist_ok=True)
    (ROOT / "results" / "private" / "caller_fit_report.txt").write_text(OUT.getvalue())

    if write:
        rule = {"sys_lo": SYS_LO, "hot": B["hot"], "warm": B["warm"], "strikes": B["strikes"],
                "counter_N": fam_c.settings[best["counters"]], "text_thr": fam_t.settings[best["text"]],
                "loud_thr": fam_l.settings[best["loud"]], "cost_miss": COST_MISS, "cost_waste": COST_WASTE,
                "fitted_on": f"{len(calls)} development calls ({nH} with hot anger, {nC} with none), question set CALLER_V1"}
        (ROOT / "caller_rule.json").write_text(json.dumps(rule, indent=1) + "\n")
        print("wrote caller_rule.json")


if __name__ == "__main__":
    main()
