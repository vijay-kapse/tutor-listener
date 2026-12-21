"""Step 13 (PREREG.md, "Audit notes and Step 13"): three additions made after the audit. No Hume call; all Hume answers are stored.

  tutor_audit.py check    reproduce the Step 12 numbers from stored files; stops with a non-zero exit if any fails
  tutor_audit.py judge    item b: Claude Haiku judge asked the matching question, timed transcript, no script, on the 400
                          development, 1,090 held-out and 60 own-label clips -> cache/tutor_judge_matched/ (one file per clip and
                          prompt). Same model and call settings as tutor_timing.judge_call (no temperature argument). Never shown
                          expert scores, Hume answers or labels. The key file is read into a variable and never printed.
  tutor_audit.py report   items a, b, c -> results/private/tutor_audit_report.txt and .json (runs check first; reads the judge cache only)

Method, as in tutor_fit.py / tutor_report.py (functions imported from them, not rewritten): need easing = fewer than 3 of 5 experts
scored fluency 8 or more; cost of a missed learner 3, of a needless ease-off 1; line on a grid of 0.01, ease off when score >= line, the
line whose worst neighbour (0.02 either way) is cheapest, ties as in tutor_fit.choose_line; development fit set = the 400 development
clips minus the 9 in the owner's 60 (391); speaker-clustered bootstrap, 2,000 resamples, seed tutor_timing.SEED.
Scores: Hume S (tutor.py); Azure rule = 1 - pronunciation score / 100 (rounded to 6 places so that grid comparisons are exact);
matched judge = its p (chance that the learner is struggling and the tutor should ease off); old judge = 1 - p of the Step 11 timed
judge (tutor_timing.judge_call("timed")), read from its cache; timing model = tutor_fit.timing_model.
Item c: the lines and the timing model are refitted on development clips for every cell (truth x cost ratio); inside the bootstrap
they are held fixed, so the intervals do not carry the uncertainty of the fit.
"""
import hashlib
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tutor  # noqa: E402
import tutor_fit as TF  # noqa: E402
import tutor_report as TR  # noqa: E402
import tutor_timing as TT  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PRIV = ROOT / "results" / "private"
MCACHE = ROOT / "cache" / "tutor_judge_matched"
OUT_TXT, OUT_JSON = PRIV / "tutor_audit_report.txt", PRIV / "tutor_audit_report.json"
LABELS = ROOT / "labels" / "raters" / "vijay.duo_probe.jsonl"
MATCH_TAIL = ("Give the chance, as a number from 0 to 1, that the learner is struggling to get the words out and the tutor "
              "should ease off. Reply with the number only.")
RATIOS = [1, 2, 3, 5]
TRUTHS = ["fluency, 3 of 5 experts at 8 or more", "accuracy, 3 of 5 experts at 7 or more",
          "fluency, experts' mean below 6", "fluency, experts' mean below 7",
          "accuracy, experts' mean below 6", "accuracy, experts' mean below 7"]
PREREG_CELL = (TRUTHS[0], 3)


# ------------------------------------------------------------------ data
def load_all():
    d = {}
    d["dev0"] = json.loads((PRIV / "dev400.json").read_text())
    d["test0"] = json.loads((PRIV / "test_rest.json").read_text())
    assert len(d["dev0"]) == 400 and len(d["test0"]) == 1090
    d["man"] = json.loads((PRIV / "duo_probe_manifest.json").read_text())["clips"]
    assert len(d["man"]) == 60
    d["own"] = {m["utt"] for m in d["man"]}
    d["hume_dev"] = json.loads((PRIV / "tutor_dev.json").read_text())
    d["hume_test"] = json.loads((PRIV / "tutor_heldout.json").read_text())
    d["hume_own"] = json.loads((PRIV / "tutor_own60.json").read_text())
    d["dev_t"] = TT.with_timing(d["dev0"])
    d["test_t"] = TT.with_timing(d["test0"])
    d["fit_mask"] = np.array([r["utt"] not in d["own"] for r in d["dev_t"]])
    assert int(d["fit_mask"].sum()) == 391
    d["S_dev"] = np.array([d["hume_dev"][r["utt"]]["S"] for r in d["dev_t"]])
    d["S_test"] = np.array([d["hume_test"][r["utt"]]["S"] for r in d["test_t"]])
    d["spk"] = np.array([r["spk"] for r in d["test_t"]])
    he = {}
    for ln in LABELS.read_text().splitlines():
        if ln.strip():
            r = json.loads(ln)
            he[r["clip"]] = bool(r["slow_down"])
    d["he"] = np.array([he[m["clip"]] for m in d["man"]])
    d["S_own"] = np.array([d["hume_own"][m["clip"]]["S"] for m in d["man"]])
    d["own_rows"] = [{"clip": m["clip"], "utt": m["utt"], "text": m["script"], "t_text": m["text"], "t_text_timed": m["text_timed"],
                      "t_wps": m["wps"], "t_longest_gap": m["longest_gap"], "t_gap_share": m["gap_share"],
                      "t_fillers": m["fillers"]} for m in d["man"]]
    return d


def truth_need(rows, name):
    """Boolean array: True when the learner needs easing under the named truth."""
    A = np.array([r["accuracy"] for r in rows], float)
    F = np.array([r["fluency"] for r in rows], float)
    if name == TRUTHS[0]:
        return ~((F >= 8).sum(1) >= 3)
    if name == TRUTHS[1]:
        return ~((A >= 7).sum(1) >= 3)
    X = F if name.startswith("fluency") else A
    return X.mean(1) < (6 if name.endswith("6") else 7)


# ------------------------------------------------------------------ old judge from its cache (read only)
def old_judge_p(r):
    p = TT.prompt("timed", r)
    cp = TT.JCACHE / f"timed_{r['utt']}_{hashlib.sha256((TT.MODEL_LLM + p).encode()).hexdigest()[:12]}.json"
    if not cp.exists():
        raise SystemExit(f"old judge cache entry missing for {r['utt']}; refusing to call the model here")
    return json.loads(cp.read_text())["p"]


def old_judge_ease(rows):
    ps = [old_judge_p(r) for r in rows]
    return np.array([0.5 if p is None else 1.0 - p for p in ps]), sum(p is None for p in ps)


# ------------------------------------------------------------------ matched judge
def matched_prompt(r):
    p = TT.prompt("timed", r)
    assert p.endswith(TT.P_TAIL)
    return p[:-len(TT.P_TAIL)] + MATCH_TAIL


def matched_path(r):
    return MCACHE / f"matched_{r['utt']}_{hashlib.sha256((TT.MODEL_LLM + matched_prompt(r)).encode()).hexdigest()[:12]}.json"


def matched_call(r):
    import anthropic
    cp = matched_path(r)
    if cp.exists():
        return json.loads(cp.read_text())
    p = matched_prompt(r)
    client = anthropic.Anthropic(api_key=TT.ANKEY.read_text().strip())
    for k in range(8):
        try:
            # same settings as tutor_timing.judge_call; no temperature argument: this model rejects it; the cache makes reruns identical
            resp = client.messages.create(model=TT.MODEL_LLM, max_tokens=2000, output_config={"effort": "low"},
                                          messages=[{"role": "user", "content": p}])
            break
        except Exception as e:
            s = str(e).lower()
            if "rate" in s or "429" in s or "overloaded" in s or "529" in s or "timeout" in s or "connection" in s:
                time.sleep(2 ** k)
                continue
            raise
    else:
        raise RuntimeError("rate limited too long")
    text = "".join(b.text for b in resp.content if b.type == "text") if resp.stop_reason != "refusal" else ""
    m = re.search(r"\d*\.?\d+", text)
    pv = None
    if m:
        v = float(m.group())
        pv = min(1.0, max(0.0, v / 100 if v > 1 else v))
    out = {"p": pv, "raw": text[:80], "stop": resp.stop_reason}
    MCACHE.mkdir(parents=True, exist_ok=True)
    cp.write_text(json.dumps(out))
    return out


def matched_scores(rows):
    """Reads the cache only; refuses when an entry is missing (run `judge` first)."""
    ps = []
    for r in rows:
        cp = matched_path(r)
        if not cp.exists():
            raise SystemExit(f"matched judge cache entry missing for {r['utt']}; run `tutor_audit.py judge` first")
        ps.append(json.loads(cp.read_text())["p"])
    return np.array([0.5 if p is None else p for p in ps]), sum(p is None for p in ps)


def cmd_judge():
    d = load_all()
    sets = (("development", d["dev_t"]), ("held-out", d["test_t"]), ("own 60", d["own_rows"]))
    for name, rows in sets:
        with ThreadPoolExecutor(8) as ex:
            res = list(ex.map(matched_call, rows))
        ps = [x["p"] for x in res]
        print(f"{name:12s} judged {len(ps)}; no number {sum(p is None for p in ps)}; "
              f"mean p {np.mean([p for p in ps if p is not None]):.3f}; stop reasons {sorted({x['stop'] for x in res})}")


# ------------------------------------------------------------------ statistics
def cost_vec(score, need, T, ratio=3):
    """Per-clip cost: ratio for a missed learner, 1 for a needless ease-off."""
    ease = np.asarray(score, float) >= T
    return ratio * (need & ~ease).astype(float) + (~need & ease).astype(float)


def line_for(score, need, ratio=3):
    """tutor_fit.choose_line at the given cost ratio (module constant set for the call, then restored)."""
    old = TF.COST_MISS
    TF.COST_MISS = ratio
    try:
        return TF.choose_line(score, need)
    finally:
        TF.COST_MISS = old


def counts_cost(score, need, T, ratio=3):
    c = TF.counts(score, need, T)
    c["cost"] = ratio * c["missed"] + c["needless"]
    return c


def trip(full, lo, hi, k):
    return [float(full[k]), float(lo[k]), float(hi[k])]


def compare(sH, TH, sX, TX, need, spk):
    """Hume rule (H) against system X on the same rows. Returns cost/AUC with speaker-clustered intervals and H minus X differences."""
    cH, cX = cost_vec(sH, need, TH), cost_vec(sX, need, TX)

    def stat(i):
        aH, aX = TF.auc_need(sH[i], need[i]), TF.auc_need(sX[i], need[i])
        return np.array([cH[i].mean(), cX[i].mean(), cH[i].mean() - cX[i].mean(), aH, aX, aH - aX], float)
    full = stat(np.arange(len(need)))
    lo, hi = TT.boot_vec(stat, spk, np.random.default_rng(TT.SEED))
    return {"n": int(len(need)), "n_need": int(need.sum()), "n_speakers": int(len(set(spk))),
            "cost_hume": trip(full, lo, hi, 0), "cost_other": trip(full, lo, hi, 1), "cost_hume_minus_other": trip(full, lo, hi, 2),
            "auc_hume": trip(full, lo, hi, 3), "auc_other": trip(full, lo, hi, 4), "auc_hume_minus_other": trip(full, lo, hi, 5),
            "table_hume": counts_cost(sH, need, TH), "table_other": counts_cost(sX, need, TX)}


def pair60(ease, he):
    ease, he = np.asarray(ease, bool), np.asarray(he, bool)
    return {"n": int(len(he)), "agree_n": int((ease == he).sum()), "agree": float((ease == he).mean()), "kappa": TR.kappa(ease, he),
            "both_ease": int((ease & he).sum()), "both_carry": int((~ease & ~he).sum()),
            "he_ease_tool_carry": int((~ease & he).sum()), "he_carry_tool_ease": int((ease & ~he).sum())}


# ------------------------------------------------------------------ check
def cmd_check(d=None, quiet=False):
    d = d or load_all()
    say = (lambda s: None) if quiet else print
    rule = json.loads((ROOT / "tutor_rule.json").read_text())
    need_dev = truth_need(d["dev_t"], TRUTHS[0])
    assert np.array_equal(need_dev, TF.need_easing(d["dev_t"]))
    fm = d["fit_mask"]
    ok = True

    def chk(name, got, want, tol=5e-4):
        nonlocal ok
        good = (got == want) if isinstance(want, int) else abs(got - want) < tol
        ok &= bool(good)
        say(f"  {name:55s} got {got}  expected {want}  {'OK' if good else 'MISMATCH'}")
    T_S, _ = TF.choose_line(d["S_dev"][fm], need_dev[fm])
    tm = TF.timing_model(d["dev_t"])
    T_t, _ = TF.choose_line(tm(d["dev_t"])[fm], need_dev[fm])
    chk("line S", round(T_S, 2), 0.29, 1e-9)
    chk("line timing model", round(T_t, 2), 0.31, 1e-9)
    chk("line S equals tutor_rule.json T", T_S, rule["T"], 1e-9)
    chk("line timing equals tutor_rule.json timing_line", T_t, rule["timing_line"], 1e-9)
    need = ~TT.truths(d["test_t"])[1]
    P_t = tm(d["test_t"])
    P_j, _ = old_judge_ease(d["test_t"])
    lines = {"rule": T_S, "timing_rule": T_t, "judge_rule": rule["judge_line"]}
    blk = TR.heldout_block(d["S_test"], P_t, P_j, need, d["spk"], lines)
    chk("held-out clips", blk["n"], 1090)
    chk("held-out clips needing easing", blk["n_need"], 416)
    chk("held-out cost per turn, rule", blk["cost"]["rule"][0], 0.200)
    chk("held-out cost per turn, timing rule", blk["cost"]["timing_rule"][0], 0.272)
    chk("held-out cost per turn, old judge rule", blk["cost"]["judge_rule"][0], 0.403)
    dv = blk["cost"]["rule_minus_timing"]
    chk("difference rule minus timing rule", dv[0], -0.072)
    chk("  its interval, lower", dv[1], -0.137)
    chk("  its interval, upper", dv[2], -0.012)
    chk("AUC S", blk["auc"]["S"][0], 0.953)
    chk("AUC timing model", blk["auc"]["timing_model"][0], 0.923)
    chk("AUC S minus timing", blk["auc"]["S_minus_timing"][0], 0.030)
    tb = blk["tables"]
    chk("rule caught", tb["rule"]["caught"], 386)
    chk("rule missed", tb["rule"]["missed"], 30)
    chk("rule needless", tb["rule"]["needless"], 128)
    chk("timing rule caught", tb["timing_rule"]["caught"], 352)
    chk("timing rule missed", tb["timing_rule"]["missed"], 64)
    chk("timing rule needless", tb["timing_rule"]["needless"], 105)
    # my own compare() against the existing block (same rng scheme, so identical)
    cmp_ = compare(d["S_test"], T_S, P_t, T_t, need, d["spk"])
    for k_mine, k_old in (("cost_hume_minus_other", "rule_minus_timing"),):
        ok &= bool(np.allclose(cmp_[k_mine], blk["cost"][k_old], atol=1e-12))
    ok &= bool(np.allclose(cmp_["auc_hume_minus_other"], blk["auc"]["S_minus_timing"], atol=1e-12))
    say(f"  {'compare() equals tutor_report.heldout_block':55s} {'OK' if ok else 'MISMATCH'}")
    ease_r = d["S_own"] >= T_S
    b = pair60(ease_r, d["he"])
    chk("own 60, rule agreement (of 60)", b["agree_n"], 48)
    chk("own 60, rule kappa", b["kappa"], 0.595)
    # old judge and timing rule on the 60 (Step 12: 44 of 60 each)
    old_own, _ = old_judge_ease(d["own_rows"])
    chk("own 60, old judge rule agreement (of 60)", pair60(old_own >= rule["judge_line"], d["he"])["agree_n"], 44)
    # stored report agrees too
    rep = json.loads((PRIV / "tutor_report.json").read_text())
    chk("stored tutor_report.json rule cost", rep["heldout"]["cost"]["rule"][0], blk["cost"]["rule"][0], 1e-9)
    say("CHECK PASSED" if ok else "CHECK FAILED")
    if not ok:
        sys.exit("check failed; nothing further is produced")
    return d, tm, P_t, P_j, lines


# ------------------------------------------------------------------ report
def fm3(v, sign=False):
    f = "+.3f" if sign else ".3f"
    return f"{format(v[0], f)} [{format(v[1], f)}, {format(v[2], f)}]"


def verdict(v, lower_is_better_for_hume):
    """'wins' / 'ties' / 'loses' for the Hume rule from an interval of (Hume minus other)."""
    _, lo, hi = v
    if lower_is_better_for_hume:
        return "wins" if hi < 0 else ("loses" if lo > 0 else "ties")
    return "wins" if lo > 0 else ("loses" if hi < 0 else "ties")


def cmd_report():
    buf = []

    def out(s=""):
        print(s)
        buf.append(s)
    import io
    import contextlib
    b = io.StringIO()
    with contextlib.redirect_stdout(b):
        d, tm, P_t_test, P_j_old_test, lines = cmd_check(quiet=False)
    out("Step 13 report (after the audit): Azure rule, matched transcript judge, sensitivity. No Hume call.")
    out("CHECK (Step 12 numbers reproduced from stored files before anything new):")
    for ln in b.getvalue().splitlines():
        out(ln)
    T_S = lines["rule"]
    rule = json.loads((ROOT / "tutor_rule.json").read_text())
    fm = d["fit_mask"]
    need_dev = truth_need(d["dev_t"], TRUTHS[0])
    need_fit = need_dev[fm]
    need_test = ~TT.truths(d["test_t"])[1]
    spk = d["spk"]
    J = {"check": b.getvalue().strip().splitlines()[-1]}
    out(f"\nGeneral: fluency truth (needs easing = fewer than 3 of 5 experts at fluency 8 or more); costs missed 3, needless 1; "
        f"line fitted on the {int(fm.sum())} development clips ({int(need_fit.sum())} need easing); speaker-clustered bootstrap, "
        f"2,000 resamples, {len(set(spk))} held-out speakers; Hume rule S >= {T_S}. Differences are always Hume rule minus the other system: "
        f"negative cost and positive AUC favour the Hume rule.")

    # ---------------- a. Azure
    A = {r["utt"]: r for r in d["dev0"] + d["test0"]}
    ok_row = lambda r: r.get("az_status") == "Success" and r.get("az_pron") is not None  # noqa: E731
    az_dev = np.array([round(1 - A[r["utt"]]["az_pron"] / 100, 6) for r in d["dev_t"]])
    assert all(ok_row(A[r["utt"]]) for r in d["dev_t"])
    T_az, info_az = line_for(az_dev[fm], need_fit)
    c_az = counts_cost(az_dev[fm], need_fit, T_az)
    miss_rows = [r["utt"] for r in d["test_t"] if not ok_row(r)]
    keep = np.array([ok_row(r) for r in d["test_t"]])
    az_test = np.array([round(1 - r["az_pron"] / 100, 6) if ok_row(r) else np.nan for r in d["test_t"]])
    out("\nA. AZURE PRONUNCIATION SCORER AS THE RULE")
    out(f"A1. With the script (Azure's answer for the clip, scored against the sentence read): score = 1 - pronunciation/100; ease off when >= line.")
    out(f"  line {T_az:.2f}; development cost {c_az['cost']} over {int(fm.sum())} clips (worst neighbour {info_az['worst']}); "
        f"development table caught {c_az['caught']}, missed {c_az['missed']}, needless {c_az['needless']}")
    out(f"  held-out rows without an Azure answer: {len(miss_rows)} ({', '.join(miss_rows) if miss_rows else 'none'}; az_status "
        f"{[A[u].get('az_status') for u in miss_rows]}). They are DROPPED for both systems, so every comparison below uses the same "
        f"{int(keep.sum())} of 1,090 rows ({len(set(spk[keep]))} speakers). Hume's answers exist for all 1,090.")
    ca = compare(d["S_test"][keep], T_S, az_test[keep], T_az, need_test[keep], spk[keep])
    ca.update({"line": T_az, "dev_cost": c_az["cost"], "dev_worst_neighbour": info_az["worst"], "dev_table": c_az,
               "rows_used": int(keep.sum()), "rows_without_azure": len(miss_rows), "rows_without_azure_utts": miss_rows,
               "handling": "dropped for both systems"})
    J["azure_script"] = ca

    def report_cmp(c, name, tag):
        out(f"  {c['n']} held-out clips used, {c['n_need']} need easing, {c['n_speakers']} speakers")
        for who, tb in (("Hume rule", c["table_hume"]), (name, c["table_other"])):
            out(f"  {who:34s} caught {tb['caught']}, missed {tb['missed']}, needless {tb['needless']}, correct {tb['correct']}")
        out(f"  cost per turn  Hume rule {fm3(c['cost_hume'])}; {name} {fm3(c['cost_other'])}")
        out(f"  AUC            Hume rule {fm3(c['auc_hume'])}; {name} {fm3(c['auc_other'])}")
        out(f"  Hume minus {name}: cost {fm3(c['cost_hume_minus_other'], True)}; AUC {fm3(c['auc_hume_minus_other'], True)}")
    report_cmp(ca, "Azure rule", "script")

    sfd = {r["utt"]: r for r in json.loads((PRIV / "scriptfree_dev400.json").read_text())}
    sft = {r["utt"]: r for r in json.loads((PRIV / "scriptfree_test_rest.json").read_text())}
    assert len(sfd) == 400 and len(sft) == 300 and all(r["utt"] in sfd for r in d["dev_t"])
    assert all(r["az_free_pron"] is not None for r in list(sfd.values()) + list(sft.values()))
    azf_dev = np.array([round(1 - sfd[r["utt"]]["az_free_pron"] / 100, 6) for r in d["dev_t"]])
    T_azf, info_azf = line_for(azf_dev[fm], need_fit)
    c_azf = counts_cost(azf_dev[fm], need_fit, T_azf)
    keep_f = np.array([r["utt"] in sft for r in d["test_t"]])
    azf_test = np.array([round(1 - sft[r["utt"]]["az_free_pron"] / 100, 6) if r["utt"] in sft else np.nan for r in d["test_t"]])
    out("\nA2. Without the script (az_free_pron from the stored script-free Azure answers; line fitted on the development script-free answers)")
    out(f"  line {T_azf:.2f}; development cost {c_azf['cost']} over {int(fm.sum())} clips (worst neighbour {info_azf['worst']}); "
        f"development table caught {c_azf['caught']}, missed {c_azf['missed']}, needless {c_azf['needless']}")
    out(f"  all 300 script-free held-out rows have an Azure answer; none dropped. Hume rule on the same 300 ({len(set(spk[keep_f]))} speakers).")
    cf = compare(d["S_test"][keep_f], T_S, azf_test[keep_f], T_azf, need_test[keep_f], spk[keep_f])
    cf.update({"line": T_azf, "dev_cost": c_azf["cost"], "dev_worst_neighbour": info_azf["worst"], "dev_table": c_azf,
               "rows_used": int(keep_f.sum()), "rows_without_azure": 0, "handling": "none dropped"})
    J["azure_noscript"] = cf
    report_cmp(cf, "Azure rule (no script)", "noscript")

    # own 60 with Azure
    out("\nA3. Azure rule on the owner's 60 clips (his slow_down answer), where an Azure answer is stored")
    he = d["he"]
    ease_h = d["S_own"] >= T_S
    own60 = {"hume_all60": pair60(ease_h, he)}
    for key, lab, store, line, ok_fn, getter in (
            ("azure_script", "with script", A, T_az, ok_row, lambda r: r["az_pron"]),
            ("azure_noscript", "no script", sft, T_azf, lambda r: True, lambda r: r["az_free_pron"])):
        idx = [i for i, m in enumerate(d["man"]) if m["utt"] in store and ok_fn(store[m["utt"]])]
        sc = np.array([round(1 - getter(store[d["man"][i]["utt"]]) / 100, 6) for i in idx])
        ea = sc >= line
        pa, ph = pair60(ea, he[idx]), pair60(ease_h[idx], he[idx])
        own60[key] = {"clips": [d["man"][i]["clip"] for i in idx], "n": len(idx), "line": line, "azure": pa, "hume_same_clips": ph}
        out(f"  Azure {lab}: stored answers for {len(idx)} of the 60 clips (the rest were never sent to Azure). "
            f"Azure rule agreement {pa['agree_n']} of {len(idx)}, kappa {pa['kappa']:.3f}; Hume rule on the same {len(idx)} clips "
            f"{ph['agree_n']} of {len(idx)}, kappa {ph['kappa']:.3f}. Azure: both ease {pa['both_ease']}, both carry {pa['both_carry']}, "
            f"he says ease and Azure carries {pa['he_ease_tool_carry']}, Azure eases and he says no {pa['he_carry_tool_ease']}.")
    out(f"  (Hume rule on all 60: {own60['hume_all60']['agree_n']} of 60, kappa {own60['hume_all60']['kappa']:.3f}.)")

    # ---------------- b. matched judge
    out("\nB. MATCHED TRANSCRIPT JUDGE (Claude Haiku, timed transcript and the four timing numbers, no script; asked for the chance that "
        "the learner is struggling to get the words out and the tutor should ease off; never shown expert scores, Hume answers or labels)")
    Pm_dev, none_dev = matched_scores(d["dev_t"])
    Pm_test, none_test = matched_scores(d["test_t"])
    Pm_own, none_own = matched_scores(d["own_rows"])
    T_m, info_m = line_for(Pm_dev[fm], need_fit)
    c_m = counts_cost(Pm_dev[fm], need_fit, T_m)
    out(f"  replies without a number (scored 0.5): development {none_dev}, held-out {none_test}, own 60 {none_own}")
    out(f"  line {T_m:.2f} (ease off when p >= line); development cost {c_m['cost']} (worst neighbour {info_m['worst']}); "
        f"development table caught {c_m['caught']}, missed {c_m['missed']}, needless {c_m['needless']}")
    cm = compare(d["S_test"], T_S, Pm_test, T_m, need_test, spk)
    cm.update({"line": T_m, "dev_cost": c_m["cost"], "dev_worst_neighbour": info_m["worst"], "dev_table": c_m,
               "no_number": {"dev": none_dev, "heldout": none_test, "own60": none_own}})
    out("  held-out, 1,090 clips:")
    report_cmp(cm, "matched judge", "matched")
    T_o = rule["judge_line"]
    co = compare(d["S_test"], T_S, P_j_old_test, T_o, need_test, spk)
    co.update({"line": T_o, "dev_cost": rule["judge_dev_cost"]})
    out(f"  Old judge (Step 11/12 'easy to understand' question; score 1 - p; line {T_o:.2f} from tutor_rule.json), for comparison, same 1,090 clips:")
    report_cmp(co, "old judge", "old")
    J["judge_matched"] = cm
    J["judge_old"] = co
    ease_m = Pm_own >= T_m
    old_own, none_old_own = old_judge_ease(d["own_rows"])
    pm60, po60 = pair60(ease_m, he), pair60(old_own >= T_o, he)
    own60["judge_matched"], own60["judge_old"] = pm60, po60
    out(f"  Own 60: matched judge agreement {pm60['agree_n']} of 60, kappa {pm60['kappa']:.3f} (both ease {pm60['both_ease']}, both carry "
        f"{pm60['both_carry']}, he ease/judge carry {pm60['he_ease_tool_carry']}, judge ease/he no {pm60['he_carry_tool_ease']}); "
        f"old judge {po60['agree_n']} of 60, kappa {po60['kappa']:.3f}; Hume rule {own60['hume_all60']['agree_n']} of 60, "
        f"kappa {own60['hume_all60']['kappa']:.3f}. (Old judge replies without a number on the 60: {none_old_own}.)")
    J["own60"] = own60

    # ---------------- c. sensitivity
    out("\nC. SENSITIVITY: rule cost per turn minus timing-rule cost, by truth and cost ratio (missed : needless)")
    out("  For every cell the S line and the timing-model line were refitted on the 391 development clips at that truth and ratio, and the "
        "timing model itself was refitted on the 400 development clips at that truth. Inside the bootstrap (2,000 speaker resamples) "
        "the lines and model are FIXED, so the intervals do not include the uncertainty of the fit. Negative = the Hume rule is cheaper.")
    sens, lines_by, auc_by, truth_info = {}, {}, {}, {}
    n_clear = 0
    for tn in TRUTHS:
        nd_dev, nd_test = truth_need(d["dev_t"], tn), truth_need(d["test_t"], tn)
        good = ~nd_dev
        X, _ = TT.feats(d["dev_t"], "timing", scripted=False)
        mdl = TT.Logit().fit(X, good)
        P_dev = 1.0 / (1.0 + np.exp(mdl.score(X)))
        P_test = 1.0 / (1.0 + np.exp(mdl.score(TT.feats(d["test_t"], "timing", scripted=False)[0])))
        truth_info[tn] = {"dev_need_391": int(nd_dev[fm].sum()), "heldout_need": int(nd_test.sum())}
        sens[tn], lines_by[tn] = {}, {}
        for ratio in RATIOS:
            Ts, _ = line_for(d["S_dev"][fm], nd_dev[fm], ratio)
            Tt, _ = line_for(P_dev[fm], nd_dev[fm], ratio)
            cs, ct = cost_vec(d["S_test"], nd_test, Ts, ratio), cost_vec(P_test, nd_test, Tt, ratio)
            lo, hi = TT.boot_vec(lambda i: np.array([cs[i].mean() - ct[i].mean()]), spk, np.random.default_rng(TT.SEED))
            v = float(cs.mean() - ct.mean())
            sens[tn][str(ratio)] = [v, float(lo[0]), float(hi[0])]
            lines_by[tn][str(ratio)] = {"S_line": Ts, "timing_line": Tt, "cost_rule": float(cs.mean()), "cost_timing_rule": float(ct.mean())}
            if (tn, ratio) == PREREG_CELL:
                assert Ts == T_S and Tt == lines["timing_rule"], "pre-registered cell does not reproduce the frozen lines"
        # AUC difference S minus timing model, this truth
        stat = lambda i: np.array([TF.auc_need(d["S_test"][i], nd_test[i]) - TF.auc_need(P_test[i], nd_test[i])])  # noqa: E731
        full = stat(np.arange(len(nd_test)))
        lo, hi = TT.boot_vec(stat, spk, np.random.default_rng(TT.SEED))
        auc_by[tn] = [float(full[0]), float(lo[0]), float(hi[0])]
        truth_info[tn]["auc_S"] = TF.auc_need(d["S_test"], nd_test)
        truth_info[tn]["auc_timing_model"] = TF.auc_need(P_test, nd_test)
    w = max(len(t) for t in TRUTHS)
    out(f"  {'truth (needs easing when...)':{w + 22}s}" + "".join(f"{'ratio ' + str(r) + ':1':>26s}" for r in RATIOS))
    for tn in TRUTHS:
        lab = tn + " [" + str(truth_info[tn]["heldout_need"]) + " need]"
        row = f"  {lab:{w + 22}s}"
        for r in RATIOS:
            v, lo, hi = sens[tn][str(r)]
            clear = lo > 0 or hi < 0
            n_clear += clear
            star = "*" if clear else " "
            pre = "P" if (tn, r) == PREREG_CELL else " "
            row += f"{v:+.3f} [{lo:+.3f},{hi:+.3f}]{star}{pre}".rjust(26)
        out(row)
    out("  * = interval clear of zero; P = the pre-registered cell (fluency, 3 of 5, ratio 3:1).")
    out(f"  Cells with an interval clear of zero: {n_clear} of 24. All clear cells are negative: "
        f"{all(sens[t][str(r)][2] < 0 for t in TRUTHS for r in RATIOS if sens[t][str(r)][1] > 0 or sens[t][str(r)][2] < 0)}.")
    out("  Lines per cell (S line / timing line) are in the .json under sensitivity_lines.")
    out("  AUC of S minus AUC of the timing model (timing model refitted per truth), 1,090 held-out clips, 2,000 speaker resamples:")
    for tn in TRUTHS:
        v = auc_by[tn]
        out(f"    {tn:42s} {v[0]:+.3f} [{v[1]:+.3f}, {v[2]:+.3f}]   (S {truth_info[tn]['auc_S']:.3f}, timing model {truth_info[tn]['auc_timing_model']:.3f})")
    J["sensitivity"] = sens
    J["sensitivity_lines"] = lines_by
    J["sensitivity_cells_clear_of_zero"] = int(n_clear)
    J["sensitivity_note"] = ("lines and timing model refitted on development clips per cell; held fixed inside the bootstrap "
                             "(intervals exclude fit uncertainty); preregistered cell = fluency 3 of 5, ratio 3")
    J["auc_diff_by_truth"] = auc_by
    J["truth_info"] = truth_info

    # ---------------- d. closing paragraph
    comps = [("Azure rule with script, cost per turn", ca["cost_hume_minus_other"], True),
             ("Azure rule with script, AUC", ca["auc_hume_minus_other"], False),
             ("Azure rule without script, cost per turn", cf["cost_hume_minus_other"], True),
             ("Azure rule without script, AUC", cf["auc_hume_minus_other"], False),
             ("matched judge, cost per turn", cm["cost_hume_minus_other"], True),
             ("matched judge, AUC", cm["auc_hume_minus_other"], False),
             ("old judge, cost per turn", co["cost_hume_minus_other"], True),
             ("old judge, AUC", co["auc_hume_minus_other"], False)]
    groups = {"wins": [], "ties": [], "loses": []}
    for lab, v, low_good in comps:
        groups[verdict(v, low_good)].append(f"{lab} ({v[0]:+.3f} [{v[1]:+.3f}, {v[2]:+.3f}])")
    srow = sens[TRUTHS[0]]
    cells = {k: v for t in TRUTHS for k, v in ((f"{t}, {r}:1", sens[t][str(r)]) for r in RATIOS)}
    nneg = sum(v[2] < 0 for v in cells.values())
    npos = sum(v[1] > 0 for v in cells.values())
    nauc_win = sum(v[1] > 0 for v in auc_by.values())
    J["verdicts"] = groups
    para = ("D. PLAIN FACTS. Hume rule against the other systems on the fluency truth, intervals speaker-clustered: it wins (interval clear of zero) on "
            + ("; ".join(groups["wins"]) or "nothing") + ". It ties (interval includes zero) on "
            + ("; ".join(groups["ties"]) or "nothing") + ". It loses on " + ("; ".join(groups["loses"]) or "nothing")
            + f". Against the timing rule, in the sensitivity table the Hume rule is cheaper with an interval clear of zero in {nneg} of 24 cells and "
              f"dearer in {npos}; the other {24 - nneg - npos} cells include zero. S has a higher AUC than the timing model, interval clear of zero, "
              f"under {nauc_win} of 6 truths. Intervals leave out fit uncertainty in the sensitivity table; the 1,090 held-out clips were not fresh "
              f"(PREREG audit note 1); the own-60 comparison is a consistency check on clips partly used before.")
    out("\n" + para)
    J["closing_paragraph"] = para
    OUT_TXT.write_text("\n".join(buf) + "\n")
    OUT_JSON.write_text(json.dumps(J, indent=1))
    print(f"\nwritten {OUT_TXT} and {OUT_JSON}")


if __name__ == "__main__":
    step = sys.argv[1] if len(sys.argv) > 1 else ""
    if step == "check":
        cmd_check()
    elif step == "judge":
        cmd_judge()
    elif step == "report":
        cmd_report()
    else:
        sys.exit("usage: tutor_audit.py check|judge|report")
