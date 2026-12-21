"""Step 12 tests 1 and 2 (PREREG.md), run only after tutor_rule.json is frozen and tutor_batch.py has scored the sets.

  tutor_report.py            -> results/private/tutor_report.txt, tutor_report.json, tutor_own60_table.json
  tutor_report.py selftest   synthetic data; checks cost, AUC, line choice, kappa and the decision rule against independent code

Test 1 (1,090 held-out clips; fluency truth primary, accuracy secondary; needs easing = fewer than 3 of 5 experts at the mark):
  cost per turn of the rule, of the no-script timing model's line and the timed no-script judge's line (each fitted on
  development clips in tutor_fit.py at the same costs), of easing off for everyone and for no one; AUC of S, timing model and
  judge; speaker-clustered bootstrap (2,000, as tutor_timing) for the differences.
Test 2 (the owner's 60): rule decision against his "slow down or give a hint" answer: agreement, Cohen's kappa, both kinds of
  disagreement; same for the timing rule and the judge rule; mean absolute change of each answer from the Step 9 seven-question scoring.
Reading, stated in Step 12: the rule "beats timings at the decision" only if its held-out cost is below the timing rule's with an
  interval for the difference clear of zero (fluency truth, per-turn cost). Otherwise the report says it does not.
Missing inputs are named; nothing is guessed.
"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import acoustic  # noqa: E402
import tutor  # noqa: E402
import tutor_fit as TF  # noqa: E402
import tutor_timing as TT  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PRIV = ROOT / "results" / "private"
LABELS = ROOT / "labels" / "raters" / "vijay.duo_probe.jsonl"
CLIPDIR = ROOT / "data" / "duo" / "clips"
OUT_TXT, OUT_JSON, OUT_TABLE = PRIV / "tutor_report.txt", PRIV / "tutor_report.json", PRIV / "tutor_own60_table.json"


# ------------------------------------------------------------------ small statistics
def kappa(a, b):
    a, b = np.asarray(a, bool), np.asarray(b, bool)
    n = len(a)
    po = float((a == b).mean())
    pe = float(a.mean() * b.mean() + (1 - a.mean()) * (1 - b.mean()))
    return None if pe == 1.0 else (po - pe) / (1 - pe)


def per_turn_costs(scores, lines, need):
    """scores: dict name -> score array; lines: dict name -> T. Returns dict name -> cost per turn."""
    n = len(need)
    out = {k: TF.cost_of(TF.counts(scores[k], need, lines[k])) / n for k in scores}
    out["ease_all"] = TF.COST_NEEDLESS * int((~need).sum()) / n
    out["ease_none"] = TF.COST_MISS * int(need.sum()) / n
    return out


def heldout_stat(S, P_t, P_j, need, lines):
    sc = {"rule": S, "timing_rule": P_t, "judge_rule": P_j}

    def stat(i):
        c = per_turn_costs({k: v[i] for k, v in sc.items()}, lines, need[i])
        a = [TF.auc_need(S[i], need[i]), TF.auc_need(P_t[i], need[i]), TF.auc_need(P_j[i], need[i])]
        return np.array([c["rule"], c["timing_rule"], c["judge_rule"], c["ease_all"], c["ease_none"],
                         c["rule"] - c["timing_rule"], c["rule"] - c["judge_rule"], a[0], a[1], a[2], a[0] - a[1], a[0] - a[2]], float)
    return stat


COST_KEYS = ["rule", "timing_rule", "judge_rule", "ease_all", "ease_none", "rule_minus_timing", "rule_minus_judge"]
AUC_KEYS = ["S", "timing_model", "timed_judge", "S_minus_timing", "S_minus_judge"]


def heldout_block(S, P_t, P_j, need, spk, lines):
    stat = heldout_stat(S, P_t, P_j, need, lines)
    full = stat(np.arange(len(need)))
    lo, hi = TT.boot_vec(stat, spk, np.random.default_rng(TT.SEED))
    trip = lambda k: [float(full[k]), float(lo[k]), float(hi[k])]  # noqa: E731
    cost = {k: trip(j) for j, k in enumerate(COST_KEYS)}
    auc = {k: trip(7 + j) for j, k in enumerate(AUC_KEYS)}
    tables = {"rule": TF.counts(S, need, lines["rule"]), "timing_rule": TF.counts(P_t, need, lines["timing_rule"]),
              "judge_rule": TF.counts(P_j, need, lines["judge_rule"])}
    return {"n": int(len(need)), "n_need": int(need.sum()), "cost": cost, "tables": tables, "auc": auc}


def own60_block(ease_rule, ease_t, ease_j, he):
    def pair(x):
        return {"agree": float((np.asarray(x) == he).mean()), "kappa": kappa(x, he)}
    r = pair(ease_rule)
    r["n"] = int(len(he))
    r["table"] = {"both_ease": int((ease_rule & he).sum()), "both_carry": int((~ease_rule & ~he).sum()),
                  "he_ease_rule_carry": int((~ease_rule & he).sum()), "he_carry_rule_ease": int((ease_rule & ~he).sum())}
    r["timing_rule"], r["judge_rule"] = pair(ease_t), pair(ease_j)
    return r


# ------------------------------------------------------------------ inputs
def own60_rows(man, wav_dir=CLIPDIR):
    """Rows shaped like tutor_timing.with_timing output, from the manifest (Scribe timings) and the clip audio."""
    rows = []
    for m in man:
        a = acoustic.features(wav_dir / f"{m['clip']}.wav", len(m["script"].split()))
        rows.append({"clip": m["clip"], "utt": m["utt"], "text": m["script"], "t_text": m["text"], "t_text_timed": m["text_timed"],
                     "t_wps": m["wps"], "t_longest_gap": m["longest_gap"], "t_gap_share": m["gap_share"], "t_fillers": m["fillers"],
                     "dur": a["dur"], "pause_share": a["pause_share"], "n_pauses": a["n_pauses"],
                     # placeholders: tutor_timing.feats builds Hume columns for every kind; the timing model never reads them
                     "h_understand": 0.0, "h_understand_probs": [0.0] * 5, "h_words_clear": 0.0, "h_pause": 0.0,
                     "h_monotone": 0.0, "h_effort": 0.0, "h_pace_probs": {}, "h_noise": 0.0})
    return rows


def main():
    lines_out, missing = [], []

    def out(s=""):
        print(s)
        lines_out.append(s)
    rp = ROOT / "tutor_rule.json"
    if not rp.exists():
        out("MISSING INPUT: tutor_rule.json (run tutor_fit.py)")
        out("READING: not available, the rule has not been fitted")
        OUT_TXT.write_text("\n".join(lines_out) + "\n")
        return
    rule = json.loads(rp.read_text())
    Tr, Tt, Tj = rule["T"], rule["timing_line"], rule["judge_line"]
    lines = {"rule": Tr, "timing_rule": Tt, "judge_rule": Tj}
    out("Step 12 report: the tutor rule on held-out clips (test 1) and on the owner's 60 (test 2)")
    out(f"lines from tutor_rule.json: S >= {Tr}; timing model chance of needing easing >= {Tt}; timed judge (1 - p) >= {Tj}; "
        f"costs missed {rule['cost_miss']}, needless {rule['cost_needless']}")
    report = {"lines": lines}
    dev0 = json.loads((PRIV / "dev400.json").read_text())
    dev_t = TT.with_timing(dev0)
    tm = TF.timing_model(dev_t)

    # ---------------- test 1
    out("\nTEST 1. Held-out clips, all with expert scores")
    hp = PRIV / "tutor_heldout.json"
    if not hp.exists():
        missing.append("results/private/tutor_heldout.json (run tutor_batch.py heldout after tutor_rule.json is committed)")
        out("  MISSING INPUT: results/private/tutor_heldout.json (run tutor_batch.py heldout after tutor_rule.json is committed)")
    else:
        test0 = json.loads((PRIV / "test_rest.json").read_text())
        hume = json.loads(hp.read_text())
        lack = [r["utt"] for r in test0 if r["utt"] not in hume]
        if lack:
            missing.append(f"tutor_heldout.json lacks {len(lack)} of {len(test0)} held-out clips")
            out(f"  MISSING INPUT: tutor_heldout.json lacks {len(lack)} of {len(test0)} held-out clips")
        else:
            test_t = TT.with_timing(test0)
            S = np.array([hume[r["utt"]]["S"] for r in test_t])
            P_t = tm(test_t)
            P_j, nonej = TF.judge_ease(test_t)
            spk = np.array([r["spk"] for r in test_t])
            good_acc, good_flu = TT.truths(test_t)
            res = {}
            for tname, need in (("fluency (primary)", ~good_flu), ("accuracy (secondary)", ~good_acc)):
                b = heldout_block(S, P_t, P_j, need, spk, lines)
                res[tname] = b
                out(f"  truth {tname}: {b['n']} clips, {b['n_need']} need easing; judge replies without a number {nonej}")
                out("    cost per turn [95% interval, speaker-clustered, 2,000]:")
                for k in COST_KEYS:
                    v = b["cost"][k]
                    out(f"      {k:20s} {v[0]:+.3f} [{v[1]:+.3f}, {v[2]:+.3f}]")
                for k, t in b["tables"].items():
                    out(f"    {k:12s} caught {t['caught']}, missed {t['missed']}, needless {t['needless']}, correct {t['correct']}")
                out("    AUC for needs easing:")
                for k in AUC_KEYS:
                    v = b["auc"][k]
                    out(f"      {k:16s} {v[0]:+.3f} [{v[1]:+.3f}, {v[2]:+.3f}]")
            report["heldout"] = dict(res["fluency (primary)"], auc_accuracy_truth=res["accuracy (secondary)"]["auc"],
                                     cost_accuracy_truth=res["accuracy (secondary)"]["cost"],
                                     tables_accuracy_truth=res["accuracy (secondary)"]["tables"])
            report["heldout"]["judge_without_number"] = int(nonej)

    # ---------------- test 2
    out("\nTEST 2. The owner's 60 clips, rule decision against his 'should a tutor slow down or give a hint' answer")
    op = PRIV / "tutor_own60.json"
    man_p = PRIV / "duo_probe_manifest.json"
    if not op.exists():
        missing.append("results/private/tutor_own60.json (run tutor_batch.py own60 after tutor_rule.json is committed)")
        out("  MISSING INPUT: results/private/tutor_own60.json (run tutor_batch.py own60 after tutor_rule.json is committed)")
    else:
        man = json.loads(man_p.read_text())["clips"]
        sc = json.loads(op.read_text())
        labs = {}
        for ln in LABELS.read_text().splitlines():
            if ln.strip():
                r = json.loads(ln)
                labs[r["clip"]] = r
        lack = [m["clip"] for m in man if m["clip"] not in sc]
        if lack:
            missing.append(f"tutor_own60.json lacks {len(lack)} clips")
            out(f"  MISSING INPUT: tutor_own60.json lacks {len(lack)} of {len(man)} clips")
        else:
            rows = own60_rows(man)
            ref = {r["utt"]: r for r in dev0 + json.loads((PRIV / "test_rest.json").read_text())}
            diffs = [abs(r["pause_share"] - ref[r["utt"]]["pause_share"]) + abs(r["n_pauses"] - ref[r["utt"]]["n_pauses"])
                     for r in rows if r["utt"] in ref]
            out(f"  check: audio measures from the clip files against the stored ones for {len(diffs)} clips, largest difference {max(diffs):.4f}")
            for r in rows:
                r["fluency"] = [0] * 5  # not used; with_timing-shaped row
            P_t = tm(rows)
            P_j, nonej = TF.judge_ease(rows)
            he = np.array([bool(labs[m["clip"]]["slow_down"]) for m in man])
            S = np.array([sc[m["clip"]]["S"] for m in man])
            ease_r, ease_t, ease_j = S >= Tr, P_t >= Tt, P_j >= Tj
            b = own60_block(ease_r, ease_t, ease_j, he)
            tb = b["table"]
            out(f"  rule:        agreement {b['agree']:.3f} ({int(round(b['agree'] * 60))} of 60), kappa {b['kappa']:.3f}; both ease off {tb['both_ease']}, "
                f"both carry on {tb['both_carry']}, he says slow/hint and rule carries on {tb['he_ease_rule_carry']}, "
                f"rule eases off and he says no {tb['he_carry_rule_ease']}")
            out(f"  timing rule: agreement {b['timing_rule']['agree']:.3f}, kappa {b['timing_rule']['kappa']:.3f}")
            out(f"  judge rule:  agreement {b['judge_rule']['agree']:.3f}, kappa {b['judge_rule']['kappa']:.3f}  (replies without a number: {nonej})")
            old = json.loads((PRIV / "duo_probe_hume.json").read_text())
            shift = {}
            for k in ("confident", "hesitant", "struggling", "guessing", "pauses"):
                shift[k] = float(np.mean([abs(sc[m["clip"]][k] - old[m["clip"]][k]) for m in man]))
            shift["pace"] = float(np.mean([abs(sc[m["clip"]]["pace"][o] - old[m["clip"]]["pace"][o]) for m in man for o in ("Slow", "Moderate", "Fast")]))
            shift["S"] = float(np.mean([abs(sc[m["clip"]]["S"] - tutor.DS.hume_score(old[m["clip"]])) for m in man]))
            b["answer_shift"] = shift
            out("  mean absolute change from the Step 9 seven-question scoring: " + ", ".join(f"{k} {v:.4f}" for k, v in shift.items()))
            table = []
            for i, m in enumerate(man):
                d = tutor.decide(sc[m["clip"]], rule)
                table.append({"clip": m["clip"], "kind": labs[m["clip"]]["kind"], "slow_down": bool(labs[m["clip"]]["slow_down"]),
                              "S": float(d["S"]), "action": d["action"], "help": d["kind"],
                              "timing_action": "ease_off" if ease_t[i] else "carry_on",
                              "judge_action": "ease_off" if ease_j[i] else "carry_on", "text": m["text"]})
            OUT_TABLE.write_text(json.dumps(table, indent=1))
            out("  per-clip table (clip, his label, his slow_down, S, rule, help, timing rule, judge rule):")
            for t in table:
                out(f"    {t['clip']} {t['kind']:10s} {'yes' if t['slow_down'] else 'no':3s} S {t['S']:.3f} {t['action']:8s} {str(t['help']):9s} "
                    f"timing {t['timing_action']:8s} judge {t['judge_action']}")
            for lab, act in (("rule", "action"), ("timing rule", "timing_action"), ("judge rule", "judge_action")):
                a = [t for t in table if t[act] == "carry_on" and t["slow_down"]]
                c = [t for t in table if t[act] == "ease_off" and not t["slow_down"]]
                out(f"  disagreements, {lab}: he says slow/hint, tool carries on ({len(a)}): " + ", ".join(t["clip"] for t in a))
                out(f"  disagreements, {lab}: tool eases off, he says no ({len(c)}): " + ", ".join(t["clip"] for t in c))
            report["own60"] = b
            out(f"  per-clip table written to {OUT_TABLE}")

    # ---------------- reading
    if "heldout" in report:
        c = report["heldout"]["cost"]
        v, lo, hi = c["rule_minus_timing"]
        beats = hi < 0
        reading = (f"READING (Step 12): the rule {'BEATS' if beats else 'does NOT beat'} timings at the decision. Held-out cost per turn "
                   f"{c['rule'][0]:.3f} against the timing rule's {c['timing_rule'][0]:.3f}; difference {v:+.3f} [{lo:+.3f}, {hi:+.3f}] "
                   f"(interval {'clear of' if beats else 'not below'} zero; fluency truth).")
    else:
        reading = "READING: not available. Missing input: " + "; ".join(missing)
    out("\n" + reading)
    report["reading"] = reading
    OUT_TXT.write_text("\n".join(lines_out) + "\n")
    OUT_JSON.write_text(json.dumps(report, indent=1))


# ------------------------------------------------------------------ selftest
def selftest():
    import itertools
    import duo_score as DS
    rng = np.random.default_rng(5)
    # 1. question set and score identical to Step 9
    assert list(tutor.TUTOR_V1.items()) == list(DS.QUESTIONS.items())[:6] and "frustrated" not in tutor.TUTOR_V1
    sig = {"confident": 1.3, "hesitant": 0.4, "struggling": 0.25, "guessing": 0.1, "pauses": 0.2, "pace": {"Slow": 0.6, "Moderate": 0.3, "Fast": 0.1}}
    assert abs(tutor.score(sig) - (0.4 + 0.25 + (1 - 1.3 / 4)) / 3) < 1e-12 and abs(tutor.score(sig) - DS.hume_score(sig)) < 1e-12
    # 2. decision and kind rule
    for T in (0.1, 0.9):
        d = tutor.decide(sig, {"T": T, "kind_slow": 0.5})
        assert d["action"] == ("ease_off" if tutor.score(sig) >= T else "carry_on")
    d = tutor.decide(sig, {"T": 0.0})
    assert d["kind"] == "slow_down"
    s2 = dict(sig, pace={"Slow": 0.49, "Moderate": 0.4, "Fast": 0.11}, pauses=0.5)
    assert tutor.decide(s2, {"T": 0.0})["kind"] == "slow_down"
    s3 = dict(s2, pauses=0.49)
    assert tutor.decide(s3, {"T": 0.0})["kind"] == "hint"
    assert tutor.decide(s3, {"T": 0.99}) == {"action": "carry_on", "kind": None, "S": tutor.score(s3)}
    # 3. cost and counts against a plain loop
    n = 300
    need = rng.random(n) < 0.45
    score = np.round(np.clip(rng.normal(np.where(need, 0.45, 0.2), 0.15), 0, 1), 3)
    for T in (0.0, 0.2, 0.33, 0.5, 1.0):
        cost = 0
        c = dict(caught=0, missed=0, needless=0, correct=0)
        for s, nd in zip(score, need):
            e = s >= T
            if nd and e: c["caught"] += 1
            elif nd: c["missed"] += 1; cost += 3
            elif e: c["needless"] += 1; cost += 1
            else: c["correct"] += 1
        assert TF.counts(score, need, T) == c and TF.cost_of(c) == cost, T
    # 4. AUC by pair counting, with ties
    for sc in (score, np.round(score, 1)):
        pos, neg = sc[need], sc[~need]
        w = sum((p > q) + 0.5 * (p == q) for p, q in itertools.product(pos, neg)) / (len(pos) * len(neg))
        assert abs(TF.auc_need(sc, need) - w) < 1e-12
    # 5. the line: brute force over grid
    cost = [sum(3 if (nd and s < k / 100) else 1 if (not nd and s >= k / 100) else 0 for s, nd in zip(score, need)) for k in range(101)]
    worst = {k: max(cost[k - 2], cost[k + 2]) for k in range(2, 99)}
    m = min(worst.values())
    T, info = TF.choose_line(score, need)
    kk = int(round(T * 100))
    assert worst[kk] == m == info["worst"] and info["cost"] == cost and abs(kk / 100 - T) < 1e-12
    run = [kk]
    while worst.get(run[-1] + 1) == m: run.append(run[-1] + 1)
    while worst.get(run[0] - 1) == m: run.insert(0, run[0] - 1)
    assert run[(len(run) - 1) // 2] == kk or info["n_runs"] > 1
    # a hand-made tie: costs flat, middle chosen
    flat_score, flat_need = np.array([0.5, 0.5]), np.array([True, False])
    Tf, _ = TF.choose_line(flat_score, flat_need)
    assert 0.02 <= Tf <= 0.98
    # 6. kappa
    a, b = np.array([1, 1, 0, 0, 1, 0, 1, 0], bool), np.array([1, 0, 0, 0, 1, 1, 1, 0], bool)
    n11, n10, n01, n00 = 3, 1, 1, 3
    po = (n11 + n00) / 8
    pe = (4 / 8) * (4 / 8) + (4 / 8) * (4 / 8)
    assert abs(kappa(a, b) - (po - pe) / (1 - pe)) < 1e-12
    blk = own60_block(a, a, b, b)
    assert blk["table"] == {"both_ease": 3, "both_carry": 3, "he_ease_rule_carry": 1, "he_carry_rule_ease": 1}
    assert abs(blk["kappa"] - kappa(a, b)) < 1e-12 and blk["timing_rule"]["agree"] == 0.75 and blk["judge_rule"]["agree"] == 1.0
    # 7. per-turn cost and bootstrap statistic against the plain computation
    S, Pt, Pj = score, np.clip(score + rng.normal(0, .1, n), 0, 1), rng.random(n)
    lines = {"rule": 0.3, "timing_rule": 0.3, "judge_rule": 0.5}
    c = per_turn_costs({"rule": S, "timing_rule": Pt, "judge_rule": Pj}, lines, need)
    assert abs(c["rule"] - np.mean([3 if (nd and s < .3) else 1 if (not nd and s >= .3) else 0 for s, nd in zip(S, need)])) < 1e-12
    assert abs(c["ease_all"] - (~need).sum() / n) < 1e-12 and abs(c["ease_none"] - 3 * need.sum() / n) < 1e-12
    v = heldout_stat(S, Pt, Pj, need, lines)(np.arange(n))
    assert abs(v[5] - (c["rule"] - c["timing_rule"])) < 1e-12 and abs(v[10] - (v[7] - v[8])) < 1e-12
    spk = np.repeat(np.arange(30), 10)
    blk = heldout_block(S, Pt, Pj, need, spk, lines)
    for k in COST_KEYS:
        assert len(blk["cost"][k]) == 3
    for k in AUC_KEYS:
        assert len(blk["auc"][k]) == 3
    assert abs(blk["cost"]["rule"][0] - c["rule"]) < 1e-12
    print("selftest passed: question set and score equal Step 9; decision and kind rule; counts and cost; AUC with ties; "
          "line choice; kappa; per-turn cost and differences")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "selftest":
        selftest()
    elif len(sys.argv) == 1:
        main()
    else:
        sys.exit("usage: tutor_report.py [selftest]")
