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
SEED, N_QUEUE = 762, 200
PRICE_PER_M = 0.47      # USD per million input tokens, as in web/api/_lib/core.js

REAL = {
    "rule": ROOT / "tutor_rule.json",
    "heldout": PRIV / "tutor_heldout.json",
    "own60": PRIV / "tutor_own60.json",
    "own60_table": PRIV / "tutor_own60_table.json",
    "report": PRIV / "tutor_report.json",
}
# Files this builder writes that are never committed (they carry model output).
PRIVATE_OUT = ["queue.json", "agreement.json", "summary.json", "tour.json", "samples.json"]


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
    return sum(1 for v in fl if v >= 8) >= 3


def scribe_text(utt):
    p = SCRIBE / f"{utt}.json"
    return load(p)["text"].strip() if p.exists() else None


def hume_index(tags):
    """(tag, file stem) -> full stored answers, from the client's disk cache (gives the confident distribution)."""
    out = {}
    for f in HUMECACHE.glob("*.json"):
        try:
            j = load(f)
        except Exception:
            continue
        m = j.get("_meta", {})
        if m.get("tag") in tags and "answers" in j:
            out[(m["tag"], Path(m.get("file", "")).stem.lower())] = j["answers"]
    return out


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
    full = hume_index({tag, "tutor_own60", "duo_probe"})

    # questions as sent (fixed order) and the rule's parameters
    qs = rule.get("questions") or [dict(key=k, **q) for k, q in tutor.TUTOR_V1.items()]
    questions = {"set": "TUTOR_V1", "context": rule.get("context", tutor.CONTEXT),
                 "questions": {q["key"]: {k: v for k, v in q.items() if k != "key"} for q in qs}}
    assert list(questions["questions"]) == list(tutor.TUTOR_V1), "question order differs from TUTOR_V1"
    for k, q in questions["questions"].items():
        assert q == tutor.TUTOR_V1[k], f"question {k} differs from TUTOR_V1"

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
                      "transcript": scribe_text(u), "answers": answers(sig, full.get((tag, u))), "S": round(d["S"], 4),
                      "action": d["action"], "help": d["kind"], "fluent": fl,
                      "experts_fluent": sum(1 for v in r["fluency"] if v >= 8), "fluency_mean": round(float(np.mean(r["fluency"])), 1),
                      "expert_differs": (d["action"] == "ease_off") == fl,
                      "timing_action": ta, "timing_differs": None if ta is None else ta != d["action"],
                      "latency_s": sig.get("latency_s")})
    queue.sort(key=lambda q: (q["action"] != "ease_off", -q["S"], q["id"]))
    for i, q in enumerate(queue):
        q["rank"] = i + 1

    # ---- agreement (the 60)
    man = {c["clip"]: c for c in load(PRIV / "duo_probe_manifest.json")["clips"]}
    agreement = []
    for t in I["own60_table"]:
        c = t["clip"]
        sig = I["own60"][c]
        d = tutor.decide(sig, R)
        assert d["action"] == t["action"] and (d["kind"] == t["help"]), f"table action differs from tutor.decide for {c}"
        fa = full.get(("tutor_own60", c)) or (full.get(("duo_probe", c)) if fixture else None)
        agreement.append({"clip": c, "audio": f"/audio/a/{c}.mp3", "kind": t["kind"], "slow_down": bool(t["slow_down"]),
                          "S": round(d["S"], 4), "action": d["action"], "help": d["kind"],
                          "timing_action": t.get("timing_action"), "judge_action": t.get("judge_action"),
                          "transcript": t.get("text") or man[c]["text"], "script": sentence(man[c]["script"]),
                          "dur": man[c]["dur"], "answers": answers(sig, fa),
                          "fluency_mean": man[c].get("fluency_mean"), "band": man[c].get("band"),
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
               "latency_median_s": round(float(np.median([I["heldout"][u]["latency_s"] for u in keys if I["heldout"][u].get("latency_s")])), 3),
               "price_per_m": PRICE_PER_M}

    # ---- tour picks
    tour = tour_picks(agreement, T)
    # ---- upload samples
    samples = sample_picks(queue, T)

    # ---- audio
    want = {f"q/{q['id']}.mp3" for q in queue} | {f"a/{a['clip']}.mp3" for a in agreement} | {f"samples/{s['id']}.wav" for s in samples}
    if AUDIO.exists():
        for f in AUDIO.rglob("*"):
            if f.is_file() and f.relative_to(AUDIO).as_posix() not in want:
                f.unlink()
    for q in queue:
        mp3(ROOT / rows[q["id"]]["wav"], AUDIO / "q" / f"{q['id']}.mp3")
    for a in agreement:
        mp3(ROOT / "data" / "duo" / "clips" / f"{a['clip']}.wav", AUDIO / "a" / f"{a['clip']}.mp3")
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
    nmp3 = len(list(AUDIO.rglob("*.mp3")))
    kb = sum(f.stat().st_size for f in AUDIO.rglob("*")) // 1024
    print(f"{'FIXTURE' if fixture else 'REAL'} build: queue {len(queue)} ({summary['queue']['ease_off']} ease off), "
          f"agreement {len(agreement)}, samples {len(samples)}, audio {nmp3} mp3 + {len(samples)} wav, {kb} kB, T={T:.4f}")
    print("tour:", {k: v for k, v in tour.items() if k != "rule"})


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
    groups = [("ease_off", "slow_down"), ("ease_off", "hint"), ("carry_on", None)]
    out, seen = [], set()
    for act, kind in groups:
        q = median_of([q for q in queue if q["action"] == act and q["help"] == kind])
        if q and q["id"] not in seen:
            out.append(q); seen.add(q["id"])
    near = sorted([q for q in queue if q["id"] not in seen], key=lambda q: (abs(q["S"] - T), q["id"]))
    if near:
        out.append(near[0])
    return [{"id": q["id"], "audio": f"/audio/samples/{q['id']}.wav", "script": q["script"]} for q in out]


if __name__ == "__main__":
    build("--final" in sys.argv[1:])
