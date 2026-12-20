"""Build the data behind the web app's caller views from one split's results.

  build_caller_app_data.py dev|test

Reads results/private/caller_<split>.json (Hume answers), caller_<split>_scribe.json (transcripts, when present)
and labels/raters/vijay.caller_main.jsonl (blind labels, when present; LABELS_DIR overrides the folder).
Writes web/private/queue.json, samples.json, agreement.json, audio_manifest.json and copies audio into
web/public/audio/. Nothing here calls an outside service. Everything it writes is gitignored.
"""
import json
import random
import shutil
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np
from scipy.stats import spearmanr

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402
import caller_rule as cr  # noqa: E402

ROOT = caller.ROOT
WEB = ROOT / "web"
PRIV, AUDIO = WEB / "private", WEB / "public" / "audio"
SEED = 762
TOP_AUDIO, EXTRA_AUDIO = 30, 15
TAG_SCALE = {"neutral": 0, "slightlyAngry": 1, "angry": 2, "veryAngry": 3}


def load(split):
    """Calls of the split with at least one scored clip: ({call: [index rows in turn order]}, hume_of, scribe, P)."""
    P = json.loads((ROOT / "caller_rule.json").read_text())
    res = json.loads((ROOT / "results" / "private" / f"caller_{split}.json").read_text())
    sp = ROOT / "results" / "private" / f"caller_{split}_scribe.json"
    scribe = json.loads(sp.read_text()) if sp.exists() else {}
    rows = [r for r in caller.adults() if r["split"] == split]
    ids = {r["clip"] for r in rows}
    hume_of = {o["clip"]: o["hume"] for o in res if "hume" in o and o["clip"] in ids}
    for o in res:   # transcripts that live in the results file (older runs)
        if o["clip"] in ids and o.get("stt") and o["clip"] not in scribe:
            scribe[o["clip"]] = o["stt"]
    scored_calls = {r["call"] for r in rows if r["clip"] in hume_of}
    by_call = {}
    for r in sorted(rows, key=lambda r: (r["call"], r["turn"])):
        if r["call"] in scored_calls:
            by_call.setdefault(r["call"], []).append(r)
    return by_call, hume_of, scribe, P


def tag_class(turns):
    hot = [t["turn"] for t in turns if t["emotion"] in ("angry", "veryAngry")]
    if hot:
        return "HOT", min(hot)
    return ("GREY" if any(t["emotion"] == "slightlyAngry" for t in turns) else "CLEAN"), None


def flags_of(rule_turn, counter_turn):
    f = []
    if rule_turn is not None and counter_turn is None:
        f.append("upset, counters never tripped")
    if rule_turn is not None and counter_turn is not None and counter_turn - rule_turn >= 2:
        f.append("upset before the counters")
    if counter_turn is not None and rule_turn is None:
        f.append("system struggled, caller stayed calm")
    return f


def build_calls(by_call, hume_of, scribe, P):
    calls = []
    for cid, turns in by_call.items():
        outs, s = cr.run_call(turns, P, hume_of)
        ctr = cr.run_counter_rule(turns, P["counter_N"])
        cls, first_angry = tag_class(turns)
        hand_why = next((o["why"] for o in outs if o["turn"] == s["handed_turn"] and o["action"] == "handoff"), None)
        tl = []
        for t, o in zip(turns, outs):
            h = hume_of.get(t["clip"])
            tl.append({"clip": t["clip"], "turn": t["turn"], "dur": round(t["dur"], 2), "scored": h is not None, "heat": o["heat"],
                       "action": o["action"], "why": o["why"], "agent_note": o["agent_note"], "h": h and {k: h[k] for k in ("to_system", "upset", "upset_probs", "frustrated", "raised", "deliberate", "tone")},
                       "n_reprompts": int(t["n_reprompts"] or 0), "prompt": t.get("prompt") or "", "transcript": scribe.get(t["clip"]),
                       "tag": t["emotion"], "iq": t["iq"], "audio": None})
        calls.append({"id": cid, "n_turns": len(turns), "n_scored": s["scored"], "queue_score": s["queue_score"], "peak": s["peak"],
                      "outcome": turns[0]["outcome"], "rule_turn": s["handed_turn"], "rule_why": hand_why, "counter_turn": ctr,
                      "final_reprompts": int(turns[-1]["n_reprompts"] or 0), "flags": flags_of(s["handed_turn"], ctr),
                      "cls": cls, "first_angry": first_angry, "turns": tl})
    calls.sort(key=lambda c: (-c["queue_score"], -(c["peak"] or 0), c["id"]))
    return calls


# ---------------------------------------------------------------- audio
def serve(row, manifest):
    """Copy one clip as 16-bit WAV (unchanged when it already is) and record source -> served path."""
    src = ROOT / row["wav"]
    dst = AUDIO / (row["clip"] + ".wav")
    if not dst.exists():
        with wave.open(str(src)) as w:
            ok = w.getsampwidth() == 2 and w.getcomptype() == "NONE"
        if ok:
            shutil.copyfile(src, dst)
        else:
            subprocess.run([caller.FFMPEG, "-v", "error", "-y", "-i", str(src), "-c:a", "pcm_s16le", str(dst)], check=True)
    manifest[row["wav"]] = f"/audio/{row['clip']}.wav"
    return f"/audio/{row['clip']}.wav"


# ---------------------------------------------------------------- samples
def pick_samples(by_call, hume_of, scribe, P, manifest):
    rng = random.Random(SEED)
    cand = {k: [] for k in ("calm", "calm_reasked", "watch", "upset_now", "irritated_reasked", "ignore")}
    for cid, turns in by_call.items():
        st = cr.new_state()
        for t in turns:
            h = hume_of.get(t["clip"])
            prev = st["prev_warm"]
            o = cr.decide(h, t["n_reprompts"], st, P, turn=t["turn"])
            if h is None or not (1.5 <= t["dur"] <= 6.0):
                continue
            n = int(t["n_reprompts"] or 0)
            kind = None
            if o["action"] == "ignore":
                kind = "ignore"
            elif o["action"] == "keep":
                kind = "calm_reasked" if n >= P["strikes"] else "calm"
            elif o["action"] == "watch":
                kind = "watch"
            elif h["upset"] >= P["hot"]:
                kind = "upset_now"
            elif n >= P["strikes"]:
                kind = "irritated_reasked"
            if kind:
                cand[kind].append((t, h, n, prev, o))
    labels = {"calm": "Calm, keep", "calm_reasked": "Calm although the system re-asked", "watch": "Irritated, watch",
              "upset_now": "Upset now, hand off", "irritated_reasked": "Irritated and re-asked, hand off", "ignore": "No speech, ignore"}
    out = []
    for kind in ("calm", "calm_reasked", "watch", "upset_now", "irritated_reasked", "ignore"):
        pool = sorted(cand[kind], key=lambda x: x[0]["clip"])
        if not pool:
            print("no stored turn for", kind)
            continue
        t, h, n, prev, o = rng.choice(pool)
        out.append({"kind": kind, "label": labels[kind], "clip": t["clip"], "audio": serve(t, manifest), "dur": round(t["dur"], 2),
                    "prompt": t.get("prompt") or "", "transcript": scribe.get(t["clip"]), "h": h, "n_reprompts": n, "prev_irritated": prev,
                    "decision": {"action": o["action"], "why": o["why"], "heat": o["heat"], "agent_note": o["agent_note"]},
                    "tokens": h["tokens"], "latency_ms": round(h["latency"] * 1000)})
    return out


# ---------------------------------------------------------------- agreement
def kappa(yy, yn, ny, nn):
    n = yy + yn + ny + nn
    if not n:
        return None
    po = (yy + nn) / n
    pe = ((yy + yn) * (yy + ny) + (ny + nn) * (yn + nn)) / n ** 2
    return None if pe == 1 else (po - pe) / (1 - pe)


def rho(a, b):
    if len(a) < 3 or len(set(a)) < 2 or len(set(b)) < 2:
        return None
    return float(spearmanr(a, b).statistic)


def read_lines(p):
    return [json.loads(x) for x in p.read_text().splitlines() if x.strip()] if p.exists() else []


def agreement(split, calls, by_call, hume_of, scribe, P, manifest):
    folder = Path(__import__("os").environ.get("LABELS_DIR") or ROOT / "labels" / "raters")
    main = read_lines(folder / "vijay.caller_main.jsonl")
    pending = {"status": "pending", "n": 120, "labeled": len(main)}
    if not main or any(r["clip"] not in hume_of for r in main):
        return pending
    mine = {r["clip"]: r for r in main}          # last label wins
    where = {}
    for c in calls:
        for t in c["turns"]:
            where[t["clip"]] = (c, t)
    rows_by_clip = {t["clip"]: t for ts in by_call.values() for t in ts}
    rows, tab_rule, tab_ctr = [], [0, 0, 0, 0], [0, 0, 0, 0]
    up_m, up_h, up_tm, up_tt, nohear = [], [], [], [], []
    for clip, lab in mine.items():
        c, t = where[clip]
        src = rows_by_clip[clip]
        mh, rh = int(lab["handoff"]) == 1, t["action"] == "handoff"
        ch = t["n_reprompts"] >= P["counter_N"]
        for tab, sysh in ((tab_rule, rh), (tab_ctr, ch)):
            tab[(0 if mh else 2) + (0 if sysh else 1)] += 1
        heat = t["h"]["upset"]
        up_m.append(lab["upset"]); up_h.append(heat)
        if t["tag"] in TAG_SCALE:
            up_tm.append(lab["upset"]); up_tt.append(TAG_SCALE[t["tag"]])
        if lab.get("to_system") is False:
            nohear.append(t["h"]["to_system"])
        gap = abs(lab["upset"] - heat)
        dis = []
        if mh != rh:
            dis.append("hand-off")
        if gap >= 2:
            dis.append("upset")
        rows.append({"clip": clip, "call": c["id"], "turn": t["turn"], "mine": {"upset": lab["upset"], "handoff": mh, "to_system": lab.get("to_system"), "note": lab.get("note", "")},
                     "heat": t["heat"], "to_system": t["h"]["to_system"], "action": t["action"], "why": t["why"], "n_reprompts": t["n_reprompts"],
                     "counter_handoff": ch, "tag": t["tag"], "transcript": t["transcript"], "prompt": t["prompt"], "disagree": dis,
                     "audio": serve(src, manifest)})
    rows.sort(key=lambda r: (-len(r["disagree"]), -abs(r["mine"]["upset"] - (r["heat"] or 0)), r["clip"]))
    n = len(rows)
    agree = lambda tab: (tab[0] + tab[3]) / n
    rep_lines = read_lines(folder / "vijay.caller_repeat.jsonl")
    rep = {r["clip"]: r for r in rep_lines}
    pairs = [(mine[c], rep[c]) for c in rep if c in mine]
    repeat = ({"n": len(pairs), "exact": sum(int(a["handoff"]) == int(b["handoff"]) for a, b in pairs) / len(pairs),
               "mad": float(np.mean([abs(a["upset"] - b["upset"]) for a, b in pairs]))} if pairs else None)
    return {"status": "ready", "n": n, "rater": "Vijay", "split": split,
            "handoff_rule": {"yy": tab_rule[0], "yn": tab_rule[1], "ny": tab_rule[2], "nn": tab_rule[3], "agree": agree(tab_rule), "kappa": kappa(*tab_rule)},
            "handoff_counter": {"yy": tab_ctr[0], "yn": tab_ctr[1], "ny": tab_ctr[2], "nn": tab_ctr[3], "agree": agree(tab_ctr), "kappa": kappa(*tab_ctr)},
            "upset_vs_hume": {"rho": rho(up_m, up_h), "n": n},
            "upset_vs_tag": {"rho": rho(up_tm, up_tt), "n": len(up_tm)},
            "cannot_hear": {"n": len(nohear), "k": sum(x < P["sys_lo"] for x in nohear), "mean_to_system": float(np.mean(nohear)) if nohear else None},
            "repeat": repeat, "rows": rows}


# ---------------------------------------------------------------- main
def main():
    split = sys.argv[1] if len(sys.argv) > 1 else sys.exit("usage: build_caller_app_data.py dev|test")
    by_call, hume_of, scribe, P = load(split)
    calls = build_calls(by_call, hume_of, scribe, P)
    if AUDIO.exists():
        shutil.rmtree(AUDIO)
    AUDIO.mkdir(parents=True)
    PRIV.mkdir(parents=True, exist_ok=True)
    manifest = {}
    rest = [c["id"] for c in calls[TOP_AUDIO:]]
    chosen = set(c["id"] for c in calls[:TOP_AUDIO]) | set(random.Random(SEED).sample(rest, min(EXTRA_AUDIO, len(rest))))
    rows_by_clip = {t["clip"]: t for ts in by_call.values() for t in ts}
    for c in calls:
        if c["id"] in chosen:
            for t in c["turns"]:
                t["audio"] = serve(rows_by_clip[t["clip"]], manifest)
    h, k = [c["rule_turn"] is not None for c in calls], [c["counter_turn"] is not None for c in calls]
    summary = {"split": split, "calls": len(calls), "rule": sum(h), "counter": sum(k), "both": sum(a and b for a, b in zip(h, k)),
               "neither": sum(not a and not b for a, b in zip(h, k)), "with_audio": len(chosen)}
    (PRIV / "queue.json").write_text(json.dumps({"summary": summary, "calls": calls}, separators=(",", ":")))
    (PRIV / "samples.json").write_text(json.dumps(pick_samples(by_call, hume_of, scribe, P, manifest), indent=1))
    ag = agreement(split, calls, by_call, hume_of, scribe, P, manifest)
    (PRIV / "agreement.json").write_text(json.dumps(ag, indent=1))
    (PRIV / "audio_manifest.json").write_text(json.dumps(dict(sorted(manifest.items())), indent=1))
    print(f"{split}: {summary}\naudio files {len(list(AUDIO.glob('*.wav')))}, agreement {ag['status']}")


if __name__ == "__main__":
    main()
