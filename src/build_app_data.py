"""Build the private JSON the web app serves behind its access code, and copy the clips it plays.

  build_app_data.py <queue results name> [<labeled results name>]

Queue rows come from held-out speakers (results/private/<name>.json). The agreement block is
"pending" until labels/raters/<rater>.main.jsonl and the labeled results both exist.
"""
import json
import os
import re
import shutil
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import azure
import hume
import questions
import rule

ROOT = Path(__file__).resolve().parent.parent
PRIV = ROOT / "web" / "private"
AUDIO = ROOT / "web" / "public" / "audio"
RATER = "vijay"
N_TOP, N_REST = 40, 40


def pretty(text):
    s = text.strip().lower()
    s = re.sub(r"\bi\b", "I", s)
    return s[:1].upper() + s[1:]


def signals(r):
    return ({"noise": r["h_noise"], "understand_probs": r["h_understand_probs"], "understand": r["h_understand"],
             "words_clear": r["h_words_clear"], "p_slow": r["h_pace_probs"].get("Slow", 0.0), "pause": r["h_pause"],
             "monotone": r["h_monotone"], "effort": r["h_effort"]},
            {"pron": r.get("az_pron"), "worst_word": r.get("az_worst_word"), "worst_word_acc": r.get("az_min_word")})


def decide(r, attempt=1):
    h, az = signals(r)
    d = rule.decide(h, az, {"attempt": attempt})
    d["fix_text"] = rule.FIX_TEXT.get(d["fix"]) if d["fix"] else None
    return d


def raw_answers(r):
    out, _ = hume.ask(ROOT / r["wav"], questions.V1, questions.context_for(r["text"]), allow_call=False)
    return out["answers"]


def queue_row(r, d):
    return {
        "utt": r["utt"], "text": pretty(r["text"]), "dur": round(r["dur"], 2), "decision": d, "answers": raw_answers(r),
        "az": {"pron": r.get("az_pron"), "accuracy": r.get("az_accuracy"), "fluency": r.get("az_fluency"), "prosody": r.get("az_prosody"),
               "worst_word": r.get("az_worst_word"), "worst_word_acc": r.get("az_min_word")},
        "measured": {"wps": round(r["wps"], 2), "pause_share": round(r["pause_share"], 3)},
        "stt": {"hyp": r.get("stt_hyp"), "exact": r.get("stt_exact"), "wer": r.get("stt_wer")},
        "experts": {"accuracy": [int(v) for v in r["accuracy"]], "good_votes": int(sum(v >= 7 for v in r["accuracy"]))},
        "tokens": r["h_tokens"], "latency_ms": int(round(r["h_latency"] * 1000)),
    }


def build_queue(rows):
    rng = np.random.default_rng(762)
    scored = [(r, decide(r)) for r in rows]
    order = lambda x: (not x[1]["coach"], -x[1]["queue_score"])      # coach queue first, then by score
    scored.sort(key=order)
    top = [x for x in scored if x[1]["coach"]][:N_TOP]
    rest = [x for x in scored if not x[1]["coach"]]
    passes = [x for x in rest if x[1]["decision"] == "pass"]
    others = [x for x in rest if x[1]["decision"] != "pass"]
    pick = lambda xs, n: [xs[i] for i in sorted(rng.choice(len(xs), size=min(n, len(xs)), replace=False))]
    shown = top + pick(others, N_REST // 2) + pick(passes, N_REST // 2)
    shown.sort(key=order)
    n = len(scored)
    share = lambda f: round(sum(1 for _, d in scored if f(d)) / n, 4)
    lat = np.array([r["h_latency"] for r in rows]) * 1000
    tok = np.array([r["h_tokens"] for r in rows])
    summary = {
        "n": n, "speakers": len({r["spk"] for r in rows}),
        "share": {"pass": share(lambda d: d["decision"] == "pass"), "repeat": share(lambda d: d["decision"] == "repeat"),
                  "re_record": share(lambda d: d["decision"] == "re-record"), "coach": share(lambda d: d["coach"])},
        "fixes": {k: share(lambda d, k=k: d["fix"] == k) for k in ("word", "pause", "pace", "melody", "listen")},
        "flags": {k: share(lambda d, k=k: k in d["flags"]) for k in ("scorer_passes_listeners_struggle", "scorer_fails_listeners_fine", "inconsistent")},
        "latency_p50_ms": int(np.percentile(lat, 50)), "latency_p95_ms": int(np.percentile(lat, 95)),
        "tokens_median": int(np.median(tok)), "cost_per_attempt": round(float(tok.mean()) * hume.PRICE_PER_M / 1e6, 7),
    }
    return {"summary": summary, "rows": [queue_row(r, d) for r, d in shown]}, shown


def build_samples(shown):
    """Six stored attempts that cover the rule's branches. First match of each, in rank order."""
    wants = [
        ("clean pass", lambda r, d: d["decision"] == "pass" and not d["flags"] and d["p_easy"] > 0.9),
        ("scorer passes, listeners struggle", lambda r, d: "scorer_passes_listeners_struggle" in d["flags"]),
        ("word fix", lambda r, d: d["decision"] == "repeat" and d["fix"] == "word" and not d["coach"]),
        ("listeners split", lambda r, d: d["split"] and not d["flags"]),
        ("pause or pace fix", lambda r, d: d["fix"] in ("pause", "pace")),
        ("scorer fails, listeners fine", lambda r, d: "scorer_fails_listeners_fine" in d["flags"]),
    ]
    out, used = [], set()
    for label, want in wants:
        for r, d in shown:
            if r["utt"] in used or not (2.5 <= r["dur"] <= 9) or not want(r, d):
                continue
            used.add(r["utt"])
            s = azure.summary(azure.assess(ROOT / r["wav"], r["text"], allow_call=False))
            scored = [w for w in s["words"] if w["acc"] is not None]
            worst = min(scored, key=lambda w: w["acc"]) if scored else None
            out.append({"utt": r["utt"], "text": pretty(r["text"]), "dur": round(r["dur"], 2), "covers": label, "answers": raw_answers(r),
                        "decision": d, "tokens": r["h_tokens"], "latency_ms": int(round(r["h_latency"] * 1000)),
                        "azure": {"pron": s["pron"], "accuracy": s["accuracy"], "fluency": s["fluency"], "prosody": s["prosody"],
                                  "words": [{"word": w["word"], "acc": w["acc"], "err": w["err"] or "None"} for w in s["words"]],
                                  "worst_word": worst["word"] if worst else None, "worst_word_acc": worst["acc"] if worst else None}})
            break
    return out


SCALE = ["Not at all", "2", "3", "4", "Extremely"]


def build_agreement(labeled_name):
    # LABELS_DIR is only ever set to a scratch folder, to test the page layout with made-up labels
    lab_dir = Path(os.environ.get("LABELS_DIR", ROOT / "labels" / "raters"))
    lab_path = lab_dir / f"{RATER}.main.jsonl"
    n_target = len(json.load(open(ROOT / "labels" / "test_clips.json"))["clips"])
    labels = {}
    if lab_path.exists():
        for line in lab_path.open():
            if line.strip():
                j = json.loads(line)
                labels[j["utt"]] = j          # a later line for the same clip replaces the earlier one
    res_path = ROOT / "results" / "private" / f"{labeled_name}.json" if labeled_name else None
    if not labels or not res_path or not res_path.exists():
        return {"status": "pending", "n": n_target, "labeled": len(labels)}, []
    rows = {r["utt"]: r for r in json.load(open(res_path))}
    P = rule.PARAMS
    clips, tally = [], {}

    def add(qid, text, mine, model, expected=None):
        t = tally.setdefault(qid, {"id": qid, "text": text, "k": 0, "n": 0, "exp": [], "mine": {}})
        t["n"] += 1
        t["k"] += mine == model
        t["mine"][mine] = t["mine"].get(mine, 0) + 1
        if expected is not None:
            t["exp"].append(expected)
        return mine != model

    sysm = {k: {"label": l, "pp": 0, "rr": 0, "pr": 0, "rp": 0} for k, l in
            (("rule", "The rule (listener model + phoneme scorer)"), ("azure", "Phoneme score alone, same cost ratio"), ("experts", "Majority of the five experts"))}
    for utt, L in labels.items():
        if utt not in rows or L.get("bad"):
            continue
        r = rows[utt]
        d = decide(r)
        probs = r["h_understand_probs"]
        pe = probs[3] + probs[4]
        pace = r["h_pace_probs"]
        top_pace = max(pace, key=pace.get)
        yn = lambda p: "Yes" if p >= 0.5 else "No"
        mine_pass = L["decision"] == "Pass"
        good_votes = int(sum(v >= 7 for v in r["accuracy"]))
        calls = {"rule": d["decision"] == "pass", "azure": r.get("az_pron") is not None and r["az_pron"] >= P["az_pass"], "experts": good_votes >= 3}
        for k, sp in calls.items():
            sysm[k]["pp" if sp and mine_pass else "rr" if not sp and not mine_pass else "pr" if sp else "rp"] += 1
        dis, mine, model = [], {}, {}

        def q(qid, text, m, mo, mo_show, exp=None):
            mine[qid], model[qid] = m, mo_show
            if add(qid, text, m, mo, exp):
                dis.append(qid)

        q("decision", "Pass or repeat (the rule's decision)", "Pass" if mine_pass else "Repeat", "Pass" if calls["rule"] else "Repeat",
          f"{'Pass' if calls['rule'] else 'Repeat'} ({pe:.0%} find it easy)")
        q("understand2", "Easy to understand: 4 or Extremely, against 3 or lower", "Easy" if SCALE.index(L["understand"]) >= 3 else "Not easy",
          "Easy" if pe >= 0.5 else "Not easy", f"{'Easy' if pe >= 0.5 else 'Not easy'} ({pe:.0%})", max(pe, 1 - pe))
        top = int(np.argmax(probs))
        q("understand", "How easy is this speech to understand? Same step of five", L["understand"], SCALE[top], f"{SCALE[top]} ({probs[top]:.0%})", probs[top])
        for qid, text, p in (("words_clear", "Is every word said clearly enough to recognise?", r["h_words_clear"]),
                             ("pause", "Does the speaker stop or hesitate inside the sentence?", r["h_pause"]),
                             ("monotone", "Does the speaker sound monotone?", r["h_monotone"])):
            q(qid, text, L[qid], yn(p), f"{yn(p)} ({max(p, 1 - p):.0%})", max(p, 1 - p))
        q("pace", "How fast is the speaker talking?", L["pace"], top_pace, f"{top_pace} ({pace[top_pace]:.0%})", pace[top_pace])
        clips.append({"utt": utt, "text": pretty(r["text"]), "disagree": dis, "mine": mine, "model": model, "rule": d["decision"],
                      "good_votes": good_votes, "pron": r.get("az_pron"), "note": L.get("note", "")})
    n = len(clips)
    head = [{"label": "the rule's pass or repeat matches his", "k": sysm["rule"]["pp"] + sysm["rule"]["rr"], "n": n},
            {"label": "the phoneme score alone matches his", "k": sysm["azure"]["pp"] + sysm["azure"]["rr"], "n": n},
            {"label": "the expert majority matches his", "k": sysm["experts"]["pp"] + sysm["experts"]["rr"], "n": n}]
    rep_path = lab_dir / f"{RATER}.repeat.jsonl"
    if rep_path.exists():
        rep = {}
        for line in rep_path.open():
            if line.strip():
                j = json.loads(line)
                rep[j["utt"]] = j
        both = [u for u in rep if u in labels]
        if both:
            head.append({"label": "he matches himself on a second pass", "k": sum(rep[u]["decision"] == labels[u]["decision"] for u in both), "n": len(both)})
    qs = [{"id": t["id"], "text": t["text"], "k": t["k"], "n": t["n"], "expected": round(float(np.mean(t["exp"])), 4) if t["exp"] else None,
           "dist": " · ".join(f"{k} {v}" for k, v in sorted(t["mine"].items(), key=lambda kv: -kv[1]))} for t in tally.values()]
    return {"status": "ready", "rater": "Vijay", "n": n, "labeled": len(labels), "headline": head, "questions": qs,
            "matrix": list(sysm.values()), "clips": clips}, [rows[c["utt"]] for c in clips]


def main():
    name = sys.argv[1]
    labeled = sys.argv[2] if len(sys.argv) > 2 else None
    rows = json.load(open(ROOT / "results" / "private" / f"{name}.json"))
    queue, shown = build_queue(rows)
    samples = build_samples(shown)
    agreement, lab_rows = build_agreement(labeled)
    PRIV.mkdir(parents=True, exist_ok=True)
    (PRIV / "queue.json").write_text(json.dumps(queue))
    (PRIV / "samples.json").write_text(json.dumps(samples))
    (PRIV / "agreement.json").write_text(json.dumps(agreement))
    if AUDIO.exists():
        shutil.rmtree(AUDIO)
    AUDIO.mkdir(parents=True)
    for r in [x[0] for x in shown] + lab_rows:
        shutil.copy(ROOT / r["wav"], AUDIO / f"{r['utt']}.wav")
    s = queue["summary"]
    print(f"queue: {s['n']} scored, {len(queue['rows'])} shown | shares {s['share']} | fixes {s['fixes']} | flags {s['flags']}")
    print("samples:", [(x["covers"], x["decision"]["decision"], x["decision"]["fix"]) for x in samples])
    print("agreement:", agreement["status"], agreement.get("labeled"), "| audio files", len(list(AUDIO.glob('*.wav'))),
          f"({sum(p.stat().st_size for p in AUDIO.glob('*.wav')) / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
