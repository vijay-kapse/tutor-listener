"""Data for the app's "Other use cases" screen, hand-off case: two caller turns for a short chapter and one whole real call.

  .venv/bin/python -I src/build_cases_handoff.py

Writes web/private/cases_handoff.json and MP3s under web/public/audio/handoff/. No outside service is called: Hume answers
come from cache/hume (allow_call=False), word timings from cache/scribe_caller_timed (ElevenLabs Scribe), the owner's own
labels from labels/raters/vijay.caller_main.jsonl.

Rules (fixed here, no randomness):
  Audio: only from the CMU Let's Go release (any-purpose licence), as src/caller_clean_audio.py serves it: a clip is served
    only when its CMU raw copy matches the LEGO copy (data/letsgo_raw/match_report.json: identical or within_tolerance),
    and is rebuilt from the CMU samples, then converted to MP3.
  Research-only: the LEGOv2 listener annotations (emotion, IQ) are read only to find which held-out calls the study counted
    as upset (selection); they are never written to any output.
  Chapter clips: owner-labelled held-out turns, 2 to 6 s, at least 3 recognised words, "talking to the phone system" >= 0.7.
    Hand-off side: upset >= the frozen hot line (2.0). Stay side: upset below the frozen warm line (1.5). On each side the
    turn whose upset score is nearest that side's median; ties break on clip id. Decision = the frozen rule on that turn
    alone (no earlier turns, no re-ask history).
  Demo call: see DEMO_RULE.
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402
import caller_clean_audio as cca  # noqa: E402
import caller_rule as cr  # noqa: E402
import hume  # noqa: E402

ROOT = caller.ROOT
FFMPEG = caller.FFMPEG
FFPROBE = str(Path(FFMPEG).with_name("ffprobe"))
OUT_JSON = ROOT / "web" / "private" / "cases_handoff.json"
AUDIO = ROOT / "web" / "public" / "audio" / "handoff"
PEAKS_PER_S = 40          # same as the other cases (src/build_tutor_app_data.py)
CREDIT = ("Caller recordings: the Let's Go bus information line, Carnegie Mellon University, used under the Let's Go Database "
          "licence; callers are anonymous members of the public. Converted to MP3 and otherwise unchanged.")
DEMO_RULE = ("Among held-out calls the study counted as upset, with 5 to 12 caller turns (turns under 1 s are shown but not scored), audio served and "
             "at least one turn labelled by the owner, where the frozen rule hands off before both the re-ask counter and the "
             "transcript rule: first the calls where neither of those two rules ever hands off (one call), then the most turns "
             "the owner labelled himself, the largest lead in turns, the shorter call, the call id.")
YES_NO = ("Yes", "No")


def load(p):
    return json.loads(Path(p).read_text())


def questions():
    out = []
    for key, q in caller.CALLER_V1.items():
        if q["type"] == "noul":
            opts = list(YES_NO)
        elif q["type"] == "score":
            opts = list(q["criteria"])
        else:
            opts = [c["name"] for c in q["criteria"]]
        out.append({"key": key, "question": q["instructions"], "type": q["type"], "options": opts})
    return out


def answers_of(resp):
    """{question: {option: probability}} from Hume's stored reply."""
    a, out = resp["answers"], {}
    for key, q in caller.CALLER_V1.items():
        if q["type"] == "noul":
            p = a[key]["noul"]
            out[key] = {"Yes": round(p, 4), "No": round(1 - p, 4)}
        elif q["type"] == "score":
            pr, lg = a[key]["probabilities"], a[key]["legend"]
            out[key] = {lg[k]: round(pr[k], 4) for k in sorted(pr, key=int)}
        else:
            out[key] = {k: round(v, 4) for k, v in a[key]["probabilities"].items()}
    return out


def peaks(wav_path):
    pcm = subprocess.run([FFMPEG, "-loglevel", "error", "-i", str(wav_path), "-ac", "1", "-ar", "8000", "-f", "s16le", "-"],
                         capture_output=True, check=True).stdout
    x = np.abs(np.frombuffer(pcm, dtype=np.int16).astype(np.float32))
    w = 8000 // PEAKS_PER_S
    n = max(1, int(np.ceil(len(x) / w)))
    x = np.pad(x, (0, n * w - len(x)))
    m = x.reshape(n, w).max(axis=1)
    top = max(1.0, float(np.percentile(m, 99.5)))
    return len(pcm) / 2 / 8000, [int(v) for v in np.round(99 * np.clip(m / top, 0, 1) ** 0.7)]


def probe_dur(p):
    r = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)], capture_output=True, text=True, check=True)
    return float(r.stdout.strip())


class Ctx:
    def __init__(self):
        self.P = load(ROOT / "caller_rule.json")
        res = load(ROOT / "results" / "private" / "caller_test.json")
        self.hume_of = {o["clip"]: o["hume"] for o in res if "hume" in o}
        self.text = {k: v.get("text_hist_haiku") for k, v in load(ROOT / "results" / "private" / "caller_test_text.json").items()}
        self.rows = [r for r in caller.adults() if r["split"] == "test"]
        self.by_call = {}
        for r in sorted(self.rows, key=lambda r: (r["call"], r["turn"])):
            self.by_call.setdefault(r["call"], []).append(r)
        self.status = {c: v["status"] for c, v in load(cca.RAW / "match_report.json")["clips"].items()}
        self.order = load(cca.RAW / "match_report.json")["byte_order"]
        labs = [json.loads(x) for x in (ROOT / "labels" / "raters" / "vijay.caller_main.jsonl").read_text().splitlines() if x.strip()]
        self.mine = {r["clip"]: {"upset": r["upset"], "handoff": bool(r["handoff"])} for r in labs}   # last label wins
        held = set(load(ROOT / "labels" / "caller_test_clips.json")["clips"])
        assert set(self.mine) <= held

    def servable(self, r):
        return self.status.get(r["clip"]) in ("identical", "within_tolerance") and (cca.RAW / cca.member_of(r["wav"])).is_file()

    def words(self, clip, dur):
        p = ROOT / "cache" / "scribe_caller_timed" / f"{clip}.json"
        if not p.exists():
            return None
        out = []
        for w in load(p).get("words", []):
            if w.get("type") == "word":
                a, b = max(0.0, round(float(w["start"]), 2)), min(dur, round(float(w["end"]), 2))
                if b > a:
                    out.append([w["text"].strip(), a, b])
        return out

    def reply(self, r):
        resp, cached = hume.ask(ROOT / r["wav"], caller.CALLER_V1, context=caller.CONTEXT, tag="caller_test", allow_call=False)
        assert cached
        sig = caller.signals(resp)
        stored = self.hume_of[r["clip"]]
        assert all(sig[k] == stored[k] for k in ("to_system", "upset", "upset_probs", "frustrated", "raised", "deliberate", "tone")), r["clip"]
        return resp

    def serve(self, r, name):
        """CMU samples -> WAV in memory-free temp -> MP3. Returns (url, wav_path_for_peaks)."""
        AUDIO.mkdir(parents=True, exist_ok=True)
        wav = AUDIO / f"{name}.tmp.wav"
        wav.write_bytes(cca.wav_bytes(cca.cmu_samples(cca.member_of(r["wav"]), self.order)))
        mp3 = AUDIO / f"{name}.mp3"
        subprocess.run([FFMPEG, "-y", "-loglevel", "error", "-i", str(wav), "-ac", "1", "-ar", "16000", "-b:a", "32k", str(mp3)], check=True)
        _, pk = peaks(wav)
        wav.unlink()
        return f"/audio/handoff/{name}.mp3", round(probe_dur(mp3), 3), pk      # length of the file the browser plays

    def turn_obj(self, r, name):
        url, dur, pk = self.serve(r, name)
        if self.words(r["clip"], dur) is None:       # a turn Scribe has not seen yet: same helper and settings as PREREG step 10
            import caller_timed
            ok = caller_timed.scribe_one(r)
            assert ok[1], ok
        words = self.words(r["clip"], dur)
        scored = r["clip"] in self.hume_of
        return {"audio": url, "dur": dur, "words": words, "peaks": pk, "transcript": " ".join(w[0] for w in words),
                "answers": answers_of(self.reply(r)) if scored else None,
                "score": round(self.hume_of[r["clip"]]["upset"], 2) if scored else None}


def single_decision(ctx, r):
    o = cr.decide(ctx.hume_of[r["clip"]], 0, cr.new_state(), ctx.P, turn=r["turn"])
    return "hand_off" if o["action"] == "handoff" else "stay"


def pick_chapter(ctx):
    P, pools = ctx.P, {"hand_off": [], "stay": []}
    for clip, lab in sorted(ctx.mine.items()):
        r = next((x for x in ctx.rows if x["clip"] == clip), None)
        h = ctx.hume_of.get(clip)
        if r is None or h is None or not ctx.servable(r) or not (2.0 <= r["dur"] <= 6.0) or h["to_system"] < 0.7:
            continue
        w = ctx.words(clip, r["dur"])
        if not w or len(w) < 3:
            continue
        if h["upset"] >= P["hot"]:
            pools["hand_off"].append(r)
        elif h["upset"] < P["warm"]:
            pools["stay"].append(r)
    picks = []
    for side in ("hand_off", "stay"):
        pool = pools[side]
        med = float(np.median([ctx.hume_of[r["clip"]]["upset"] for r in pool]))
        best = min(pool, key=lambda r: (abs(ctx.hume_of[r["clip"]]["upset"] - med), r["clip"]))
        print(f"chapter {side}: {len(pool)} candidates, median upset {med:.2f}, picked {best['clip']} ({ctx.hume_of[best['clip']]['upset']:.2f})")
        assert single_decision(ctx, best) == side
        picks.append(best)
    return picks


def call_is_upset(turns):
    return any(t["emotion"] in ("angry", "veryAngry") for t in turns)      # research-only tag: selection only, never written


def pick_demo(ctx):
    P, cands = ctx.P, []
    for cid, turns in ctx.by_call.items():
        n = len(turns)
        if not (5 <= n <= 12) or not call_is_upset(turns):
            continue
        if not all(ctx.servable(t) for t in turns):
            continue
        outs, s = cr.run_call(turns, P, ctx.hume_of)
        idx = {t["turn"]: i for i, t in enumerate(turns)}
        if s["handed_turn"] is None:
            continue
        a = idx[s["handed_turn"]]
        ctr = cr.run_counter_rule(turns, P["counter_N"])
        txt = cr.run_score_rule(turns, ctx.text, P["text_thr"])
        b = idx[ctr] if ctr is not None else n
        c = idx[txt] if txt is not None else n
        lead = min(b, c) - a
        if lead < 1:
            continue
        nlab = sum(t["clip"] in ctx.mine for t in turns)
        cands.append({"call": cid, "turns": turns, "lead": lead, "n": n, "nlab": nlab, "a": a,
                      "ctr": None if ctr is None else b, "txt": None if txt is None else c,
                      "secs": sum(t["dur"] for t in turns)})
    pool = [c for c in cands if c["nlab"] > 0] or cands
    print(f"demo candidates: {len(cands)} ({len(pool)} with an owner-labelled turn)")
    never = [c for c in pool if c["ctr"] is None and c["txt"] is None]
    pool = never or pool
    pool.sort(key=lambda c: (-c["nlab"], -c["lead"], c["secs"], c["call"]))
    for c in pool[:5]:
        print("  ", c["call"], "lead", c["lead"], "turns", c["n"], "labelled", c["nlab"], "rule", c["a"], "ctr", c["ctr"], "txt", c["txt"], f"{c['secs']:.1f}s")
    return pool[0]


def main():
    ctx = Ctx()
    P = ctx.P
    if AUDIO.exists():
        for f in AUDIO.glob("*"):
            f.unlink()
    rule_text = (f"Hand the caller to a person when the caller sounds upset now (upset {P['hot']:.1f} or more out of 4), or sounds "
                 f"irritated (upset {P['warm']:.1f} or more) while the phone system has re-asked {P['strikes']} or more times, "
                 f"or sounds irritated on two scored turns running; ignore a turn when \"talking to the phone system\" is under "
                 f"{P['sys_lo']:.2f}.")
    chapter = []
    for side_r in pick_chapter(ctx):
        o = ctx.turn_obj(side_r, f"clip_{side_r['clip']}")
        chapter.append({"id": side_r["clip"], **o, "decision": single_decision(ctx, side_r), "my_label": ctx.mine.get(side_r["clip"])})
    d = pick_demo(ctx)
    turns, state = d["turns"], cr.new_state()
    out_turns, handed_idx, prev = [], None, None
    for i, r in enumerate(turns):
        o = ctx.turn_obj(r, f"call_{d['call']}_{i:02d}")
        dec = cr.decide(ctx.hume_of.get(r["clip"]), r["n_reprompts"], state, P, turn=r["turn"])
        if handed_idx is None and dec["action"] == "handoff":
            handed_idx = i
        out_turns.append({"i": i, "agent_said": (r.get("prompt") or None), **o,
                          "rule_state": "hand_off" if handed_idx is not None else "stay",
                          "my_label": ctx.mine.get(r["clip"])})
    assert handed_idx == d["a"]
    other = [{"name": "re-ask counter", "handoff_turn": d["ctr"],
              "text": f"Hands the caller to a person once the phone system has had to re-ask {P['counter_N']} times."},
             {"name": "transcript rule", "handoff_turn": d["txt"],
              "text": f"A language model reads only the words of the call so far and hands off when it rates the caller {P['text_thr']:.2f} or more upset."}]
    demo = {"call_id": d["call"], "selection_rule": DEMO_RULE, "turns": out_turns, "handoff_turn": handed_idx, "other_rules": other,
            "n_turns": len(out_turns), "call_seconds": round(sum(t["dur"] for t in out_turns), 2)}
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps({"credit": CREDIT, "questions": questions(), "rule_text": rule_text,
                                    "chapter_clips": chapter, "demo_call": demo}, indent=1))
    verify()
    print("wrote", OUT_JSON)


def verify():
    d = load(OUT_JSON)
    txt = OUT_JSON.read_text().lower()
    for bad in ('"emotion"', '"iq"', "iq_median", "slightlyangry", "veryangry"):
        assert bad not in txt, bad
    clips = list(d["chapter_clips"]) + list(d["demo_call"]["turns"])
    for c in clips:
        f = ROOT / "web" / "public" / c["audio"].lstrip("/")
        assert f.is_file(), f
        assert abs(probe_dur(f) - c["dur"]) <= 0.1, (f, probe_dur(f), c["dur"])
        assert all(0 <= a < b <= c["dur"] for _, a, b in c["words"]), c["audio"]
        assert len(c["peaks"]) >= 1
    print(f"verified {len(clips)} clips: files exist, durations match within 0.1 s, words inside [0, dur], no research-only fields")


if __name__ == "__main__":
    main()
