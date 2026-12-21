"""Build the Tutor Listener app's private data (web/private/*.json) and its audio (web/public/audio/).

  build_tutor_app_data.py           real inputs when all of them exist; otherwise a FIXTURE built from development
                                    files, marked "fixture": true in every output (the app shows a banner)
  build_tutor_app_data.py --final   real inputs only; exits non-zero, naming what is missing, if any is absent

Real inputs (PREREG.md Step 12; written by the scoring and report scripts):
  tutor_rule.json                              T, kind_slow, the six questions as sent, the context line
  results/private/tutor_heldout.json           utt -> six answers, S, tokens, latency_s (1,090 held-out clips)
  results/private/tutor_own60.json             duoNNN -> the same, for the owner's 60 labelled clips
  results/private/tutor_own60_table.json       [{clip, kind, slow_down, S, action, help, timing_action, judge_action, text}]
  results/private/tutor_report.json            every headline number
Always read: results/private/test_rest.json (scripts, expert scores, wav paths), cache/scribe_tutor/<utt>.json
(Scribe transcripts), results/private/duo_probe_manifest.json (scripts of the 60), data/duo/clips/, cache/hume/ (the
full stored answers, for the confident distribution).

Fixed choices, stated here before the real files exist:
  * Queue: 200 held-out clips, numpy default_rng(762).choice over the sorted utt ids, no replacement (natural mix).
    Ranked by the rule: ease off first, then S high to low.
  * Expert truth per clip: "fluent" when at least 3 of the 5 fluency scores are 8 or more (Step 2 truth). The
    experts differ from the rule when the rule eases off a fluent learner or carries on past one who is not fluent.
  * Upload samples: four queue clips, chosen by rule: the median-S clip among ease-off/slow-down, the median-S clip
    among ease-off/hint, the median-S clip among carry-on, and the clip whose S is nearest the line. Ties: lower utt.
  * Tour picks, from the 60 own-label rows: see tour_picks for the exact rules (the win, the slow-but-fine
    contrast, the miss). Rules only; no clip id is written down anywhere.
  * Words in time: every stored clip carries its waveform peaks (PEAKS_PER_S bins a second, 0 to 99, from the decoded
    audio) and its Scribe words with start and end times (cache/scribe_tutor, cache/scribe_duo).
  * Demo pair (Start): among results/private/tutor_demo_pair.json pairs whose halting member is word-perfect and whose
    two decisions differ, the largest gap in S. The tutor's two replies come from src/build_tutor_demo.mjs
    (results/private/tutor_demo_replies.json), recorded from the live pipeline; the build refuses a reply file made
    for another pair.
  * Full answers (every option of the 5-point question) are read from the client's disk cache, matched by file and
    checked against the stored mean; a clip scored under another tag with the same bytes (the 25 held-out clips that
    are also among the owner's 60, the 9 development clips among the 60) is found under that tag.
Optional inputs, served when present: results/private/tutor_audit_report.json (Step 13), tutor_perfect_transcript.json,
other_use_cases.json, contrast_handoff.json.
"""
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tutor  # noqa: E402  (TUTOR_V1, CONTEXT, score, decide)

ROOT = Path(__file__).resolve().parent.parent
PRIV = ROOT / "results" / "private"
WEB = ROOT / "web"
OUT = WEB / "private"
AUDIO = WEB / "public" / "audio"
FFMPEG = "/Users/vkapse/.local/bin/ffmpeg"
SCRIBE = ROOT / "cache" / "scribe_tutor"
HUMECACHE = ROOT / "cache" / "hume"
SCRIBE_DUO = ROOT / "cache" / "scribe_duo"
SEED, N_QUEUE = 762, 200
PEAKS_PER_S = 40
FLUENT_AT, FLUENT_K, N_EXPERTS = 8, 3, 5     # Step 2 truth: fluent when at least 3 of the 5 fluency scores are 8 or more
PRICE_PER_M = 0.47      # USD per million input tokens, as in web/api/_lib/core.js

REAL = {
    "rule": ROOT / "tutor_rule.json",
    "heldout": PRIV / "tutor_heldout.json",
    "own60": PRIV / "tutor_own60.json",
    "own60_table": PRIV / "tutor_own60_table.json",
    "report": PRIV / "tutor_report.json",
}
# Files this builder writes that are never committed (they carry model output).
PRIVATE_OUT = ["queue.json", "agreement.json", "summary.json", "tour.json", "samples.json", "demo.json", "cases.json"]


def load(p):
    return json.loads(Path(p).read_text())


def sentence(script):
    s = script.strip().lower()
    import re
    s = re.sub(r"\bi\b", "I", s)
    return (s[:1].upper() + s[1:]) if s else s


def norm(t):
    import re
    return " ".join(re.sub(r"[^a-z']+", " ", (t or "").lower()).split())


def fluent(fl):
    return sum(1 for v in fl if v >= FLUENT_AT) >= FLUENT_K


def scribe_text(utt):
    p = SCRIBE / f"{utt}.json"
    return load(p)["text"].strip() if p.exists() else None


def full_index():
    """file stem -> [stored API answers] for every cached TUTOR_V1-shaped response (any tag)."""
    out = {}
    for f in HUMECACHE.glob("*.json"):
        try:
            j = load(f)
        except Exception:
            continue
        a = j.get("answers") or {}
        if all(k in a for k in tutor.TUTOR_V1) and a["confident"].get("probabilities"):
            out.setdefault(Path(j.get("_meta", {}).get("file", "")).stem.lower(), []).append(a)
    return out


def find_full(ix, stems, sig):
    """The cached full answers whose confident mean matches the stored one (first stem that matches)."""
    for st in stems:
        for a in ix.get(str(st).lower(), []):
            if abs(float(a["confident"]["score"]) - float(sig["confident"])) < 5e-4 and abs(float(a["hesitant"]["noul"]) - float(sig["hesitant"])) < 5e-4:
                return a
    return None


def peaks(path):
    """Waveform peaks: PEAKS_PER_S bins a second, 0 to 99 (per-clip max = 99, gentle curve so quiet speech shows)."""
    pcm = subprocess.run([FFMPEG, "-loglevel", "error", "-i", str(path), "-ac", "1", "-ar", "8000", "-f", "s16le", "-"],
                         capture_output=True, check=True).stdout
    x = np.abs(np.frombuffer(pcm, dtype=np.int16).astype(np.float32))
    w = 8000 // PEAKS_PER_S
    n = max(1, int(math.ceil(len(x) / w)))
    x = np.pad(x, (0, n * w - len(x)))
    m = x.reshape(n, w).max(axis=1)
    top = max(1.0, float(np.percentile(m, 99.5)))
    return {"dur": round(len(pcm) / 2 / 8000, 3), "peaks": [int(v) for v in np.round(99 * np.clip(m / top, 0, 1) ** 0.7)]}


def utt_seconds(utt):
    """Length of a speechocean762 clip from its WAV header."""
    import wave
    with wave.open(str(ROOT / "data/speechocean762/speechocean762/WAVE" / f"SPEAKER{utt[1:5]}" / f"{utt}.WAV")) as w:
        return w.getnframes() / w.getframerate()


def scribe_words(p):
    """[[word, start, end], ...] from a Scribe cache file (words only), or None."""
    if not Path(p).exists():
        return None
    j = load(p)
    return [[w["text"].strip(), round(float(w["start"]), 2), round(float(w["end"]), 2)] for w in j.get("words", []) if w.get("type") == "word"]


def wt(audio_path, scribe_path):
    pk = peaks(audio_path)
    return {"dur": pk["dur"], "peaks": pk["peaks"], "words": scribe_words(scribe_path)}


def answers(sig, full):
    """Six answers in the app's shape. full = stored API answers (may be None)."""
    conf = {"score": round(sig["confident"], 4)}
    if full and "confident" in full and full["confident"].get("probabilities"):
        p = full["confident"]["probabilities"]
        conf["probs"] = [round(float(p.get(str(i), 0.0)), 4) for i in range(5)]
    a = {"confident": conf}
    for k in tutor.YESNO:
        a[k] = round(sig[k], 4)
    a["pace"] = {k: round(v, 4) for k, v in sig["pace"].items()}
    return a


def mp3(src, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() and dst.stat().st_mtime >= Path(src).stat().st_mtime:
        return
    subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-i", str(src), "-ac", "1", "-ar", "16000", "-b:a", "32k", str(dst)], check=True)


def wav_seconds(p):
    import wave
    with wave.open(str(p)) as w:
        return w.getnframes() / w.getframerate()


# ------------------------------------------------------------------ inputs
def real_inputs():
    return {k: load(p) for k, p in REAL.items()}


def fixture_inputs():
    """Development stand-ins. Every number built from these is marked fixture and is NOT a result."""
    dev = load(PRIV / "tutor_dev.json")
    rows = load(PRIV / "dev400.json")
    # fixture line: the 70th percentile of development S (not the fitted line)
    if REAL["rule"].exists():
        rule = load(REAL["rule"])
    else:   # fixture line: the 70th percentile of development S (not the fitted line)
        T = float(np.percentile([v["S"] for v in dev.values()], 70))
        rule = {"T": round(T, 4), "kind_slow": tutor.KIND_SLOW, "context": tutor.CONTEXT, "timing_line": None,
                "questions": [dict(key=k, **q) for k, q in tutor.TUTOR_V1.items()], "fixture": True}
    probe = load(PRIV / "duo_probe_hume.json")
    labels = {}
    for line in (ROOT / "labels" / "raters" / "vijay.duo_probe.jsonl").read_text().splitlines():
        if line.strip():
            j = json.loads(line)
            labels[j["clip"]] = j
    man = {c["clip"]: c for c in load(PRIV / "duo_probe_manifest.json")["clips"]}
    text = load(PRIV / "duo_probe_text.json")
    own60, table = {}, []
    for clip in sorted(probe):
        s = {k: probe[clip][k] for k in ["confident", "hesitant", "struggling", "guessing", "pauses", "pace"]}
        s["S"] = tutor.score(s)
        own60[clip] = s
        d = tutor.decide(s, rule)
        table.append({"clip": clip, "kind": labels[clip]["kind"], "slow_down": labels[clip]["slow_down"], "S": d["S"],
                      "action": d["action"], "help": d["kind"],
                      "timing_action": "ease_off" if man[clip]["wps"] < 2.0 else "carry_on",       # fixture stand-in
                      "judge_action": "ease_off" if text[clip]["timed"] >= 0.5 else "carry_on",    # fixture stand-in
                      "text": man[clip]["text"]})
    # The queue draws from development rows in fixture mode; test_rest is swapped for dev400 below.
    return {"rule": rule, "heldout": dev, "own60": own60, "own60_table": table, "report": None,
            "_rows": rows, "_tag": "tutor_dev"}


def fixture_report(I, queue_all):
    """Summary numbers computed on fixture data so the layout can be built. Marked fixture; not results."""
    t = I["own60_table"]
    he = [r["slow_down"] for r in t]

    def agree(key):
        ru = [r[key] == "ease_off" for r in t]
        a = sum(x == y for x, y in zip(he, ru))
        po, n = a / len(t), len(t)
        pe = (sum(he) / n) * (sum(ru) / n) + (1 - sum(he) / n) * (1 - sum(ru) / n)
        return a, (po - pe) / (1 - pe) if pe < 1 else 0.0
    a, k = agree("action")
    ta, tk = agree("timing_action")
    ja, jk = agree("judge_action")
    need = [not r["fluent"] for r in queue_all]
    ease = [r["action"] == "ease_off" for r in queue_all]
    n = len(queue_all)
    cost = sum(3 if nd and not e else (1 if e and not nd else 0) for nd, e in zip(need, ease)) / n
    return {
        "fixture": True,
        "heldout": {"n": n, "n_need": sum(need),
                    "cost": {"rule": [cost, cost * 0.85, cost * 1.15], "timing_rule": [cost * 1.1, cost * 0.95, cost * 1.25],
                             "judge_rule": [cost * 1.2, cost * 1.0, cost * 1.4], "ease_all": [(n - sum(need)) / n] * 3,
                             "ease_none": [3 * sum(need) / n] * 3, "rule_minus_timing": [-0.02, -0.06, 0.02],
                             "rule_minus_judge": [-0.04, -0.08, 0.0]},
                    "auc": {}},
        "own60": {"n": len(t), "agree": a, "kappa": k,
                  "table": {"both_ease": sum(1 for r in t if r["slow_down"] and r["action"] == "ease_off"),
                            "both_carry": sum(1 for r in t if not r["slow_down"] and r["action"] == "carry_on"),
                            "he_ease_rule_carry": sum(1 for r in t if r["slow_down"] and r["action"] == "carry_on"),
                            "he_carry_rule_ease": sum(1 for r in t if not r["slow_down"] and r["action"] == "ease_off")},
                  "timing_rule": {"agree": ta, "kappa": tk}, "judge_rule": {"agree": ja, "kappa": jk}},
        "reading": "FIXTURE: development data only. This sentence will be replaced by the report's reading.",
    }


# ------------------------------------------------------------------ build
def missing_inputs():
    out = [f"{k}: {p.relative_to(ROOT)}" for k, p in REAL.items() if not p.exists()]
    if REAL["report"].exists():
        rep = load(REAL["report"])
        if not ("heldout" in rep and "own60" in rep):
            out.append("report: results/private/tutor_report.json has no heldout/own60 block yet (reading: "
                       + str(rep.get("reading", ""))[:60] + "...)")
    return out


def build(final):
    missing = missing_inputs()
    if final and missing:
        sys.exit("--final: real inputs missing, nothing written:\n  " + "\n  ".join(missing))
    fixture = bool(missing)
    if fixture:
        print("!" * 72 + "\nFIXTURE BUILD: real inputs missing (" + "; ".join(m.split(":")[0] for m in missing)
              + ").\nEvery output is marked fixture and shows a banner in the app. Not for review.\n" + "!" * 72)
        I = fixture_inputs()
        rows = {r["utt"]: r for r in I["_rows"]}
        tag = I["_tag"]
    else:
        I = real_inputs()
        rows = {r["utt"]: r for r in load(PRIV / "test_rest.json")}
        tag = "tutor_heldout"
    rule = I["rule"]
    T, KS = float(rule["T"]), float(rule.get("kind_slow", tutor.KIND_SLOW))
    R = {"T": T, "kind_slow": KS}
    if not fixture:
        missing_rows = [u for u in I["heldout"] if u not in rows]
        assert not missing_rows, f"held-out answers without a test_rest row: {missing_rows[:5]}"
    FX = full_index()
    man = {c["clip"]: c for c in load(PRIV / "duo_probe_manifest.json")["clips"]}
    clip_of_utt = {c["utt"]: c["clip"] for c in man.values()}

    # questions as sent (fixed order) and the rule's parameters
    qs = rule.get("questions") or [dict(key=k, **q) for k, q in tutor.TUTOR_V1.items()]
    questions = {"set": "TUTOR_V1", "context": rule.get("context", tutor.CONTEXT),
                 "questions": {q["key"]: {k: v for k, v in q.items() if k != "key"} for q in qs}}
    assert list(questions["questions"]) == list(tutor.TUTOR_V1), "question order differs from TUTOR_V1"
    for k, q in questions["questions"].items():
        assert q == tutor.TUTOR_V1[k], f"question {k} differs from TUTOR_V1"
    # one-line reason for each question's answer options, read from README's table so the app and README cannot drift
    why = {}
    for ln in (ROOT / "README.md").read_text().splitlines():
        cells = [c.strip() for c in ln.strip().strip("|").split("|")] if ln.startswith("|") else []
        if len(cells) == 3:
            for k, q in questions["questions"].items():
                if cells[0] == q["instructions"]:
                    why[k] = cells[2]
    assert set(why) == set(questions["questions"]), f"README table lacks a reason for {set(questions['questions']) - set(why)}"
    questions["why"] = why

    # ---- queue
    keys = sorted(I["heldout"])
    pick = sorted(np.random.default_rng(SEED).choice(keys, size=min(N_QUEUE, len(keys)), replace=False).tolist())
    timing = timing_actions(I, pick, fixture)
    queue = []
    for u in pick:
        sig, r = I["heldout"][u], rows[u]
        d = tutor.decide(sig, R)
        assert abs(d["S"] - sig["S"]) < 1e-9, f"stored S differs from tutor.score for {u}"
        fl = fluent(r["fluency"])
        ta = timing.get(u)
        queue.append({"id": u, "audio": f"/audio/q/{u}.mp3", "dur": round(r["dur"], 2), "script": sentence(r["text"]),
                      "transcript": scribe_text(u), "answers": answers(sig, find_full(FX, [u, clip_of_utt.get(u, "-")], sig)), "S": round(d["S"], 4),
                      "wt": wt(ROOT / r["wav"], SCRIBE / f"{u}.json"),
                      "action": d["action"], "help": d["kind"], "fluent": fl,
                      "experts_fluent": sum(1 for v in r["fluency"] if v >= 8), "fluency_mean": round(float(np.mean(r["fluency"])), 1),
                      "expert_differs": (d["action"] == "ease_off") == fl,
                      "timing_action": ta, "timing_differs": None if ta is None else ta != d["action"],
                      "latency_s": sig.get("latency_s")})
    queue.sort(key=lambda q: (q["action"] != "ease_off", -q["S"], q["id"]))
    for i, q in enumerate(queue):
        q["rank"] = i + 1

    # ---- agreement (the 60)
    agreement = []
    for t in I["own60_table"]:
        c = t["clip"]
        sig = I["own60"][c]
        d = tutor.decide(sig, R)
        assert d["action"] == t["action"] and (d["kind"] == t["help"]), f"table action differs from tutor.decide for {c}"
        fa = find_full(FX, [c, man[c]["utt"]], sig)
        agreement.append({"clip": c, "audio": f"/audio/a/{c}.mp3", "kind": t["kind"], "slow_down": bool(t["slow_down"]),
                          "S": round(d["S"], 4), "action": d["action"], "help": d["kind"],
                          "timing_action": t.get("timing_action"), "judge_action": t.get("judge_action"),
                          "transcript": t.get("text") or man[c]["text"], "script": sentence(man[c]["script"]),
                          "dur": man[c]["dur"], "answers": answers(sig, fa),
                          "fluency_mean": man[c].get("fluency_mean"), "band": man[c].get("band"),
                          "wt": wt(ROOT / "data" / "duo" / "clips" / f"{c}.wav", SCRIBE_DUO / f"{c}.json"),
                          "word_for_word": norm(t.get("text") or man[c]["text"]) == norm(man[c]["script"])})

    # ---- summary
    rep = fixture_report(I, queue) if fixture else I["report"]
    summary = {"fixture": fixture, "T": T, "kind_slow": KS, "heldout": rep["heldout"], "own60": rep["own60"],
               "reading": rep.get("reading"),
               "queue": {"n": len(queue), "seed": SEED, "from": len(keys),
                         "ease_off": sum(q["action"] == "ease_off" for q in queue),
                         "expert_differs": sum(q["expert_differs"] for q in queue),
                         "timing_differs": sum(bool(q["timing_differs"]) for q in queue),
                         "timing_known": sum(q["timing_differs"] is not None for q in queue)},
               # over every scored clip of the set (1,090 held-out in the real build)
               "all": {"n": len(keys), "ease_off": sum(1 for u in keys if tutor.decide(I["heldout"][u], R)["action"] == "ease_off")},
               "tokens_median": float(np.median([I["heldout"][u].get("tokens", 0) for u in keys])),
               "cost_median_usd": float(np.median([I["heldout"][u].get("tokens", 0) for u in keys])) * PRICE_PER_M / 1e6,
               # one cost figure everywhere: the mean over the held-out clips, with their mean length
               "cost_mean_usd": float(np.mean([I["heldout"][u].get("tokens", 0) for u in keys])) * PRICE_PER_M / 1e6,
               "clip_mean_s": round(float(np.mean([utt_seconds(u) for u in keys])), 2) if not fixture else None,
               "latency_median_s": round(float(np.median([I["heldout"][u]["latency_s"] for u in keys if I["heldout"][u].get("latency_s")])), 3),
               "price_per_m": PRICE_PER_M}
    # what a listener call costs by clip length: least squares of input tokens on clip seconds over the held-out
    # calls, for the cost calculator on Other use cases (the usage defaults there are the owner's assumptions)
    if not fixture:
        rows_dur = {r["utt"]: r["dur"] for r in (I.get("_rows") or load(PRIV / "test_rest.json"))}
        fx = [(rows_dur[u], I["heldout"][u]["tokens"]) for u in keys if u in rows_dur and I["heldout"][u].get("tokens")]
        fb, fa = np.polyfit([d for d, _ in fx], [t for _, t in fx], 1)
        # closing estimate on Other use cases: caller turns a call and the measured price on the held-out hand-off calls
        ctr = load(PRIV / "caller_test_report.json")["A"]["counts"]["HOT"]
        ctoks = [o["hume"]["tokens"] for o in load(PRIV / "caller_test.json") if o.get("hume", {}).get("tokens")]
        summary["handoff_cost"] = {"turns": ctr["n"], "calls": ctr["calls"], "turns_per_call": round(ctr["n"] / ctr["calls"], 2),
                                   "mean_tokens": round(float(np.mean(ctoks)), 1), "n_turns_priced": len(ctoks),
                                   "per_1000_usd": round(float(np.mean(ctoks)) * PRICE_PER_M / 1e6 * 1000, 4)}
        summary["token_fit"] = {"a": round(float(fa), 2), "b": round(float(fb), 3), "n": len(fx), "price_per_token": PRICE_PER_M / 1e6,
                                "defaults": {"subscribers": 10_000_000, "daily_share": 0.10, "turns_per_lesson": 15, "one_in": 6, "seconds": 7, "days": 365,
                                             "price_per_year": 84}}

    # ---- tour picks
    tour = tour_picks(agreement, T)
    # ---- upload samples
    samples = sample_picks(queue, T)
    # ---- demo (Start), other use cases, optional reports
    demo = demo_data(R, FX)
    cases = {k: plain(load(PRIV / f)) for k, f in (("other", "other_use_cases.json"), ("handoff_auc", "contrast_handoff.json")) if (PRIV / f).exists()}
    if not fixture:
        cases["media"] = cases_media(R)
    he = np.array([a["slow_down"] for a in agreement])
    band_ease = np.array([a["band"] != "high" for a in agreement])
    summary["truth"] = {"experts": N_EXPERTS, "k": FLUENT_K, "at": FLUENT_AT}
    summary["costs"] = {"miss": rule.get("cost_miss"), "needless": rule.get("cost_needless")}
    summary["band_rule"] = {"what": "ease off unless the clip came from the experts' high band", **agree_kappa(band_ease, he)}
    summary["bands"] = sorted({a["band"] for a in agreement if a.get("band")}, key=lambda b: ["low", "mid", "high"].index(b) if b in ("low", "mid", "high") else 9)
    summary["latency_p95_s"] = round(float(np.percentile([I["heldout"][u]["latency_s"] for u in keys if I["heldout"][u].get("latency_s")], 95)), 3)
    summary["perfect"] = load(PRIV / "tutor_perfect_transcript.json") if (PRIV / "tutor_perfect_transcript.json").exists() else None
    ap = PRIV / "tutor_audit_report.json"
    summary["audit"] = None
    if ap.exists():
        A = load(ap)
        summary["audit"] = {k: A.get(k) for k in ("azure_script", "azure_noscript", "judge_matched", "judge_old", "sensitivity",
                                                  "sensitivity_cells_clear_of_zero", "auc_diff_by_truth", "truth_info", "own60")}
    if not fixture:
        bad = [q["id"] for q in queue if "probs" not in q["answers"]["confident"]] + [a["clip"] for a in agreement if "probs" not in a["answers"]["confident"]]
        assert not bad, f"no stored full answers for {bad}"
        nowords = [q["id"] for q in queue if not q["wt"]["words"]] + [a["clip"] for a in agreement if not a["wt"]["words"]]
        if nowords:
            print("clips without recognised words:", nowords)

    # ---- audio
    want = {f"q/{q['id']}.mp3" for q in queue} | {f"a/{a['clip']}.mp3" for a in agreement} | {f"samples/{s['id']}.wav" for s in samples}
    want |= {x["audio"].removeprefix("/audio/") for x in demo["learners"]}
    want |= {demo["replies"][k]["audio"].removeprefix("/audio/") for k in ("without", "with")} if demo.get("replies") else set()
    want |= {x["audio"].removeprefix("/audio/") for g in (cases.get("media") or {}).values() for x in g if x["audio"].startswith("/audio/")}
    if AUDIO.exists():
        for f in AUDIO.rglob("*"):
            if f.is_file() and f.relative_to(AUDIO).as_posix() not in want and not f.relative_to(AUDIO).as_posix().startswith("handoff/"):
                f.unlink()
    for q in queue:
        mp3(ROOT / rows[q["id"]]["wav"], AUDIO / "q" / f"{q['id']}.mp3")
    for a in agreement:
        mp3(ROOT / "data" / "duo" / "clips" / f"{a['clip']}.wav", AUDIO / "a" / f"{a['clip']}.mp3")
    for x in demo.pop("_src"):
        mp3(x[0], AUDIO / x[1])
    for s in samples:
        src = ROOT / rows[s["id"]]["wav"]
        dst = AUDIO / "samples" / f"{s['id']}.wav"
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
        s["seconds"] = round(wav_seconds(dst), 2)

    OUT.mkdir(parents=True, exist_ok=True)
    stamp = {"fixture": fixture}
    write("questions.json", questions)
    write("rule.json", {**R, "context": questions["context"], "fitted_on": rule.get("fitted_on") or rule.get("note"), **stamp})
    write("queue.json", queue)
    write("agreement.json", agreement)
    write("summary.json", summary)
    write("tour.json", {**tour, **stamp})
    write("samples.json", samples)
    write("demo.json", demo)
    write("cases.json", cases)
    nmp3 = len(list(AUDIO.rglob("*.mp3")))
    kb = sum(f.stat().st_size for f in AUDIO.rglob("*")) // 1024
    print(f"{'FIXTURE' if fixture else 'REAL'} build: queue {len(queue)} ({summary['queue']['ease_off']} ease off), "
          f"agreement {len(agreement)}, samples {len(samples)}, audio {nmp3} mp3 + {len(samples)} wav, {kb} kB, T={T:.4f}")
    print("tour:", {k: v for k, v in tour.items() if k != "rule"})


def plain(o):
    """Display text without outside product or corpus names (the app names only Hume AI and its credits)."""
    if isinstance(o, dict):
        return {k: plain(v) for k, v in o.items()}
    if isinstance(o, list):
        return [plain(v) for v in o]
    if isinstance(o, str):
        return o.replace(" (Carnegie Mellon Let's Go)", "").replace("Hume's own Pipecat integration", "Hume's own voice-agent integration") \
            .replace("How upset a caller sounds", "Whether a caller needs a person").replace("upset development calls", "hand-off development calls")
    return o


def agree_kappa(ease, he):
    ease, he = np.asarray(ease, bool), np.asarray(he, bool)
    n = len(he)
    po = float((ease == he).mean())
    pe = float(ease.mean() * he.mean() + (1 - ease.mean()) * (1 - he.mean()))
    return {"n": n, "agree_n": int((ease == he).sum()), "kappa": (po - pe) / (1 - pe) if pe < 1 else 0.0}


def wrong_words(transcript, script):
    """Indexes of transcript words that are not in the script, by a word alignment."""
    import difflib
    a, b = [norm(w) for w in transcript.split()], norm(script).split()
    out = []
    for op, i1, i2, _, _ in difflib.SequenceMatcher(a=a, b=b, autojunk=False).get_opcodes():
        if op != "equal":
            out += list(range(i1, i2))
    return out


def demo_data(R, FX):
    """Start's demo: the pair (rule in the module docstring), both learners as words in time, the stored answers, and the
    tutor's two recorded replies."""
    pairs = load(PRIV / "tutor_demo_pair.json")["pairs"]
    ok = sorted([p for p in pairs if p["halting"]["word_perfect"] and p["halting"]["decision"]["action"] != p["fine"]["decision"]["action"]],
                key=lambda p: -p["gap"])
    assert ok, "demo: no pair fits the rule"
    P = ok[0]
    out = {"sentence": sentence(P["sentence"]), "learners": [], "_src": [],
           "rule": "among pairs whose halting member is word-perfect and whose two decisions differ, the largest gap in S"}
    for role in ("fine", "halting"):          # learner one = the steady reader, learner two = the halting one
        m = P[role]
        sig = m["signals"]
        d = tutor.decide(sig, R)
        assert d["action"] == m["decision"]["action"] and d["kind"] == m["decision"]["kind"], "demo: decision differs"
        fa = find_full(FX, [m["utt"]], sig)
        assert fa, f"demo: no stored full answers for {m['utt']}"
        tr = scribe_text(m["utt"]) or m["transcript"]
        out["learners"].append({"role": role, "utt": m["utt"], "audio": f"/audio/demo/{m['utt']}.mp3", "transcript": tr,
                                "word_perfect": m["word_perfect"], "wrong": wrong_words(tr, P["sentence"]),
                                "experts": m["experts_fluency"], "experts_mean": m["experts_mean"],
                                "experts_fluent": sum(1 for v in m["experts_fluency"] if v >= FLUENT_AT),
                                "answers": answers(sig, fa), "S": round(d["S"], 4), "action": d["action"], "help": d["kind"],
                                "wt": wt(ROOT / m["wav"], SCRIBE / f"{m['utt']}.json")})
        out["_src"].append((ROOT / m["wav"], f"demo/{m['utt']}.mp3"))
    rp = PRIV / "tutor_demo_replies.json"
    out["replies"] = None
    if rp.exists():
        r = load(rp)
        assert r["halting_utt"] == P["halting"]["utt"], "demo: the recorded replies were made for another pair; run src/build_tutor_demo.mjs"
        out["replies"] = {"recorded_on": r["recorded_at"][:10], "opener": r["opener"], "transcript": r["transcript"], "same_text": r["same_text"],
                          **{k: {"text": r[k]["text"], "speed": r[k]["speed"], "audio": r[k]["audio"], "checked": r[k]["checked"],
                                 "note": r[k]["note_sent"], "words": r[k].get("words"),
                                 **peaks(WEB / "public" / r[k]["audio"].lstrip("/"))} for k in ("without", "with")}}
    return out



def cases_media(R):
    """Real clips for the Other use cases walkthrough (the hand-off and voice-chat clips come from their own builders),
    chosen by rule, never by hand:
      speaking practice (speechocean762 held-out): among clips with Scribe words, the one with the lowest struggle score
        whose pronunciation score is at least 95 (both say pass), and the one with the highest struggle score whose
        pronunciation score is under 60 (both say fail); each 2 to 6 s."""
    out = {"practice": []}
    I = load(PRIV / "tutor_heldout.json")
    T = load(PRIV / "test_rest.json")
    pr = []
    for r in T:
        u = r["utt"]
        if u not in I or r.get("az_status") != "Success" or r.get("az_pron") is None or not (2 <= r["dur"] <= 6):
            continue
        w = scribe_words(SCRIBE / f"{u}.json")
        if not w or len(w) < 3:
            continue
        pr.append((u, I[u]["S"], r["az_pron"], r, w))
    good = sorted([x for x in pr if x[2] >= 95], key=lambda x: x[1])[0]
    bad = sorted([x for x in pr if x[2] < 60], key=lambda x: -x[1])[0]
    for k, (u, S_, az, r, w) in (("pass", good), ("fail", bad)):
        dst = AUDIO / "cases" / f"read_{k}.mp3"
        mp3(ROOT / r["wav"], dst)
        pk = peaks(ROOT / r["wav"])
        out["practice"].append({"kind": k, "audio": f"/audio/cases/read_{k}.mp3", "wt": {"dur": pk["dur"], "peaks": pk["peaks"], "words": w},
                                "sentence": sentence(r["text"]), "S": round(S_, 3), "pron": az,
                                "experts_fluency": round(float(np.mean(r["fluency"])) if isinstance(r["fluency"], list) else float(r["fluency"]), 1)})
    return out


def write(name, obj):
    (OUT / name).write_text(json.dumps(obj, indent=1 if name in ("questions.json", "rule.json") else None, separators=None if name in ("questions.json", "rule.json") else (",", ":")) + "\n")


def timing_actions(I, utts, fixture):
    """Per-clip decision of the timing-only rule, made exactly as src/tutor_report.py makes it: Step 11's no-script
    timing model fitted on the 400 development clips (tutor_fit.timing_model), ease off when its chance of needing
    easing is at or above tutor_rule.json's timing_line."""
    line = I["rule"].get("timing_line")
    if line is None:
        return {}
    import tutor_fit as TF
    import tutor_timing as TT
    tm = TF.timing_model(TT.with_timing(load(PRIV / "dev400.json")))
    rows = {r["utt"]: r for r in I.get("_rows") or load(PRIV / "test_rest.json")}
    sel = [rows[u] for u in utts]
    P = tm(TT.with_timing(sel))
    return {r["utt"]: ("ease_off" if p >= line else "carry_on") for r, p in zip(sel, P)}


def tour_picks(agreement, T):
    """Three own-label clips, by rule (never by id):
      ease (the win)  he said ease off, the rule eased off, the transcript-with-timings rule carried on; prefer a clip
                      whose Scribe transcript matches the script word for word; then highest S
      fine (contrast) he said carry on, the rule carried on, the timing-only rule eased off ("slow is not struggling");
                      highest expert fluency mean; then lowest S
      miss            he said carry on, the rule eased off; highest S
    Fallbacks are stated in the output when a set is empty."""
    he = lambda a: a["slow_down"]  # noqa: E731
    out, rules = {}, {}
    ease = [a for a in agreement if he(a) and a["action"] == "ease_off" and a["judge_action"] == "carry_on"]
    rules["ease"] = ("he said ease off, the rule eased off, the transcript-with-timings rule carried on; "
                     "transcript word for word first, then highest S")
    if not ease:
        ease = [a for a in agreement if he(a) and a["action"] == "ease_off"]
        rules["ease"] = "FALLBACK: he said ease off and the rule eased off; transcript word for word first, then highest S"
    ease.sort(key=lambda a: (not a["word_for_word"], -a["S"], a["clip"]))
    fine = [a for a in agreement if not he(a) and a["action"] == "carry_on" and a["timing_action"] == "ease_off"]
    rules["fine"] = "he said carry on, the rule carried on, the timing-only rule eased off; highest expert fluency mean, then lowest S"
    if not fine:
        fine = [a for a in agreement if not he(a) and a["action"] == "carry_on"]
        rules["fine"] = "FALLBACK: he said carry on and the rule carried on; highest expert fluency mean, then lowest S"
    fine.sort(key=lambda a: (-(a["fluency_mean"] or 0), a["S"], a["clip"]))
    miss = [a for a in agreement if not he(a) and a["action"] == "ease_off"]
    rules["miss"] = "he said carry on, the rule eased off; highest S"
    if not miss:
        miss = [a for a in agreement if he(a) and a["action"] == "carry_on"]
        rules["miss"] = "FALLBACK: he said ease off, the rule carried on; lowest S"
        miss.sort(key=lambda a: (a["S"], a["clip"]))
    else:
        miss.sort(key=lambda a: (-a["S"], a["clip"]))
    assert ease and fine, "tour: no clip fits the ease or fine rule"
    return {"ease": ease[0]["clip"], "fine": fine[0]["clip"], "miss": miss[0]["clip"] if miss else None, "rule": rules}


def sample_picks(queue, T):
    def median_of(xs):
        xs = sorted(xs, key=lambda q: (q["S"], q["id"]))
        return xs[(len(xs) - 1) // 2] if xs else None
    groups = [("ease_off", "slow_down", "halting"), ("ease_off", "hint", "unsure"), ("carry_on", None, "steady")]
    out, seen = [], set()
    for act, kind, shows in groups:
        q = median_of([q for q in queue if q["action"] == act and q["help"] == kind])
        if q and q["id"] not in seen:
            out.append((q, shows)); seen.add(q["id"])
    near = sorted([q for q in queue if q["id"] not in seen], key=lambda q: (abs(q["S"] - T), q["id"]))
    if near:
        out.append((near[0], "line"))
    return [{"id": q["id"], "audio": f"/audio/samples/{q['id']}.wav", "script": q["script"], "shows": shows} for q, shows in out]


if __name__ == "__main__":
    build("--final" in sys.argv[1:])
