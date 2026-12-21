"""PREREG.md Step 10: the caller hand-off result checked against a transcript judge that also sees word timings.

  caller_timed.py check        rebuild the held-out turn set, truth vector and the two reported AUCs (Hume 0.957, words-only
                               judge 0.837, target HOT) from stored inputs, with the existing script's own loaders,
                               bootstrap and the numbers printed in results/private/caller_test_report.txt. Stops on any mismatch.
  caller_timed.py transcribe   Scribe every held-out turn again WITH word timestamps (same 16 kHz audio as the first Scribe run,
                               scribe_v2, en, audio events on) -> cache/scribe_caller_timed/<clip>.json. 4 in parallel, resumable.
  caller_timed.py judge        the timed judge (same model, settings and question as the words-only judge in caller_text.py /
                               caller_kill.ASK, history variant) -> cache/caller_timed_judge/<clip>.json. Never sees tags,
                               Hume answers or labels.
  caller_timed.py report       AUCs with call-clustered bootstrap, then against the 120 blind labels
                               -> results/private/caller_timed_report.txt

Nothing is tuned. Hume is never called. Held-out listener tags are used only as the truth and only in aggregate.
"""
import hashlib
import io
import json
import re
import sys
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import requests
from scipy.stats import spearmanr

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402
import caller_dev_analysis as cda  # noqa: E402
import caller_kill as ck  # noqa: E402
import caller_test_analysis as cta  # noqa: E402
import caller_text as ct  # noqa: E402
import duo_select as ds  # noqa: E402

ROOT = caller.ROOT
PRIV = ROOT / "results" / "private"
SCRIBE_CACHE = ROOT / "cache" / "scribe_caller_timed"
JUDGE_CACHE = ROOT / "cache" / "caller_timed_judge"
OLD_REPORT = PRIV / "caller_test_report.txt"
OUT_REPORT = PRIV / "caller_timed_report.txt"
SCRIBE_MODEL = "scribe_v2"
JUDGE_MODEL = ct.MODEL          # the words-only judge's model
KEYFILE = Path.home() / ".accent-coach" / "elevenlabs.key"
ANTHROPIC_KEYFILE = Path.home() / ".accent-coach" / "anthropic.key"
EXPECT = {"hume": 0.957, "hh": 0.837}
OUT = io.StringIO()


def p(*a):
    s = " ".join(str(x) for x in a)
    print(s)
    OUT.write(s + "\n")


# ------------------------------------------------------------------ the exact turn set
def turn_set():
    """Same loaders as caller_test_analysis.main() in its complete state: rows = test turns with a Hume result."""
    dev_rows, dev_all, _, _, _ = cta.load_split("dev")
    rows, allrows, expected, hum, txt = cta.load_split("test")
    cta.add_loudness(rows, allrows)
    assert len(rows) == len(expected) == 1666 and all(r["split"] == "test" for r in rows)
    assert all(r["hh"] is not None for r in rows)
    boot = cda.Boot(sorted({r["call"] for r in allrows}))     # as part_a: every adult turn's call in the split
    S, y = cta.targets(rows)["HOT"]
    return rows, allrows, boot, S, y


def brute_auc(s, y):
    return ck.auc(s, y)


def cmd_check():
    rows, allrows, boot, S, y = turn_set()
    calls_in = len({r["call"] for r in S})
    p(f"turn set: {len(rows)} held-out turns with a Hume result; target HOT = {len(S)} turns ({int(y.sum())} angry or veryAngry, "
      f"{len(S) - int(y.sum())} neutral) in {calls_in} calls; bootstrap over {len(boot.calls)} calls, {cda.B} resamples, seed {cda.SEED}")
    res = {}
    for key, name in (("hume", "Hume upset"), ("hh", "text_hist_haiku")):
        s = np.array([cda.val(r, name) for r in S])
        assert not np.isnan(s).any()
        a = cda.fast_auc(s, y)
        b = brute_auc(s, y)
        res[key] = a
        p(f"{name}: AUC {a:.3f} (fast rank AUC {a:.6f}; pair counting {b:.6f})")
        assert abs(a - b) < 1e-9
        assert f"{a:.3f}" == f"{EXPECT[key]:.3f}", f"{name}: {a:.3f} does not match the expected {EXPECT[key]:.3f}"
    sets = boot.index_sets([r["call"] for r in S])
    txt = OLD_REPORT.read_text()
    for name in ("Hume upset", "text_hist_haiku"):
        s = np.array([cda.val(r, name) for r in S])
        bt = np.array([cda.fast_auc(s[i], y[i]) for i in sets])
        line = cda.fa(cda.fast_auc(s, y), bt)
        sec = txt.split("target HOT (78 positive of 1226)")[1].split("target ANY")[0]
        m = [ln for ln in sec.splitlines() if ln.strip().startswith(name)]
        assert m and line in m[0], f"interval for {name}: mine {line} vs report {m[:1]}"
        p(f"   {name}: {line}  = the interval printed in caller_test_report.txt")
    assert (len(S), int(y.sum()), calls_in) == (1226, 78, 174)
    p("CHECK PASSED: 0.957 and 0.837 reproduced on 1226 turns, 78 positive, 174 calls, with the printed intervals.")
    return rows, allrows, boot, S, y


# ------------------------------------------------------------------ Scribe with word timestamps
def eleven_key():
    return KEYFILE.read_text().strip()


def scribe_one(r):
    cp = SCRIBE_CACHE / f"{r['clip']}.json"
    if cp.exists():
        return r["clip"], True, "cached"
    audio = caller.wav16(r).read_bytes()          # the audio the first Scribe run used
    k = eleven_key()
    last = None
    for attempt in range(5):
        try:
            resp = requests.post("https://api.elevenlabs.io/v1/speech-to-text", headers={"xi-api-key": k},
                                 data={"model_id": SCRIBE_MODEL, "language_code": "en", "timestamps_granularity": "word",
                                       "tag_audio_events": "true"},
                                 files={"file": ("clip.wav", audio, "audio/wav")}, timeout=300)
        except requests.RequestException as e:
            last = type(e).__name__
            time.sleep(3 * (attempt + 1))
            continue
        if resp.status_code == 200:
            SCRIBE_CACHE.mkdir(parents=True, exist_ok=True)
            cp.write_text(json.dumps(resp.json()))
            return r["clip"], True, "ok"
        last = f"{resp.status_code} {resp.text[:120]}"
        if resp.status_code in (400, 401, 403, 422):
            break
        time.sleep(3 * (attempt + 1))
    return r["clip"], False, last


def features(r):
    """Timed transcript text and the four numbers for one turn, from the cached Scribe answer."""
    j = json.loads((SCRIBE_CACHE / f"{r['clip']}.json").read_text())
    ws = j.get("words", [])
    items = sorted((w for w in ws if w.get("type") in ("word", "audio_event")), key=lambda w: (w["start"], w["end"]))
    m = ds.manifest_row(r["clip"], {"utt": r["clip"], "spk": r["call"], "dur": r["dur"], "fluency_mean": 0.0, "fluency": [0.0],
                                    "text": ""}, "x", ws)      # the duo_select feature code, unchanged
    return {"timed": " ".join(f"{w['text'].strip()}[{w['start']:.1f}]" for w in items), "n_words": sum(1 for w in ws if w.get("type") == "word"),
            "wps": m["wps"], "longest_gap": m["longest_gap"], "gap_share": m["gap_share"], "fillers": m["fillers"],
            "plain": j.get("text", "").strip()}


def cmd_transcribe():
    rows = cmd_check()[0]
    todo = [r for r in rows if not (SCRIBE_CACHE / f"{r['clip']}.json").exists()]
    p(f"\ntranscribing {len(todo)} of {len(rows)} turns ({len(rows) - len(todo)} already cached)")
    with ThreadPoolExecutor(4) as ex:
        res = list(ex.map(scribe_one, todo))
    bad = [(c, m) for c, ok, m in res if not ok]
    for c, m in bad[:5]:
        p("failed", c, m)
    done = [r for r in rows if (SCRIBE_CACHE / f"{r['clip']}.json").exists()]
    p(f"transcribed: {len(done)} of {len(rows)} turns ({len(res) - len(bad)} new calls, {len(bad)} failed)")
    F = [features(r) for r in done]
    p(f"turns with fewer than two words (timing features mostly empty; kept, longest_gap 0): {sum(f['n_words'] < 2 for f in F)} "
      f"(zero words: {sum(f['n_words'] == 0 for f in F)})")
    if bad:
        sys.exit("some turns not transcribed; rerun to resume")


# ------------------------------------------------------------------ the timed judge
def prompt_for(r, f, by_call):
    """Exactly caller_text.one()'s history variant (call so far from the recogniser text, then the last exchange), with the
    last turn's transcript showing each word's start time, and the four numbers added."""
    words = f["timed"]
    last = (f"System: {r['prompt']}\nCaller (transcript of this turn; each word is followed by the time in seconds, in square "
            f"brackets, at which it starts): {words or '[no words recognised]'}\n"
            "Four numbers worked out from the timings of this turn:\n"
            f"- words per second: spoken words divided by the length of the clip in seconds: {f['wps']:.2f}\n"
            f"- longest gap: the longest silence, in seconds, between the end of one word and the start of the next: {f['longest_gap']:.2f}\n"
            f"- gap share: the fraction of the clip taken up by silences between words: {f['gap_share']:.2f}\n"
            f"- fillers: the count of um, uh, er, erm, hmm and ah, plus words said twice in a row: {int(f['fillers'])}")
    h = ck.history(r, by_call)
    return ck.ASK.format(body=("The call so far:\n" + h + "\n\n" if h else "") + "The last exchange:\n" + last)


def judge_call(prompt):
    import anthropic
    key = hashlib.sha256((JUDGE_MODEL + "\x00" + prompt).encode()).hexdigest()[:32]
    client = anthropic.Anthropic(api_key=ANTHROPIC_KEYFILE.read_text().strip())
    for k in range(8):
        try:
            # same settings as caller_kill.judge; no temperature argument (the model rejects it)
            resp = client.messages.create(model=JUDGE_MODEL, max_tokens=2000, output_config={"effort": "low"},
                                          messages=[{"role": "user", "content": prompt}])
            break
        except Exception as e:
            s = str(e).lower()
            if "rate" in s or "429" in s or "overloaded" in s or "529" in s:
                time.sleep(2 ** k)
                continue
            raise
    else:
        raise RuntimeError("rate limited too long")
    text = "".join(b.text for b in resp.content if b.type == "text") if resp.stop_reason != "refusal" else ""
    m = re.search(r"\d+(\.\d+)?", text)
    return {"p": min(100.0, float(m.group())) / 100 if m else None, "raw": text[:80], "stop": resp.stop_reason,
            "in": resp.usage.input_tokens, "out": resp.usage.output_tokens, "key": key}


def by_call_all():
    by_call = defaultdict(list)
    for r in caller.index():
        by_call[r["call"]].append(r)
    for v in by_call.values():
        v.sort(key=lambda t: t["turn"])
    return by_call


def judge_one(args):
    r, prompt = args
    cp = JUDGE_CACHE / f"{r['clip']}.json"
    key = hashlib.sha256((JUDGE_MODEL + "\x00" + prompt).encode()).hexdigest()[:32]
    if cp.exists():
        d = json.loads(cp.read_text())
        if d.get("key") == key:
            return r["clip"], d, True
    d = judge_call(prompt)
    JUDGE_CACHE.mkdir(parents=True, exist_ok=True)
    cp.write_text(json.dumps(d))
    return r["clip"], d, False


def cmd_judge():
    rows = cmd_check()[0]
    missing = [r["clip"] for r in rows if not (SCRIBE_CACHE / f"{r['clip']}.json").exists()]
    if missing:
        sys.exit(f"{len(missing)} turns not transcribed yet; run transcribe first")
    bc = by_call_all()
    jobs = [(r, prompt_for(r, features(r), bc)) for r in rows]
    # the prompt is built only from turn text, system prompts, recogniser text and Scribe timings (no tag, Hume answer or label)
    p(f"\njudging {len(jobs)} turns with {JUDGE_MODEL}")
    new = fails = 0
    tin = tout = 0
    with ThreadPoolExecutor(6) as ex:
        for c, d, cached in ex.map(judge_one, jobs):
            new += 0 if cached else 1
            tin += d["in"]
            tout += d["out"]
    nulls = sum(1 for r in rows if json.loads((JUDGE_CACHE / f"{r['clip']}.json").read_text())["p"] is None)
    p(f"judged {len(jobs)} turns ({new} new calls); unparsed numbers {nulls}; tokens in {tin} out {tout} (cached calls included)")


# ------------------------------------------------------------------ report
def pct(a):
    return cda.ci(a)


def fd(point, boot):
    return cta.fd(point, boot)


def cmd_report():
    rows, allrows, boot, S, y = cmd_check()
    bc = by_call_all()
    for r in rows:
        assert (SCRIBE_CACHE / f"{r['clip']}.json").exists() and (JUDGE_CACHE / f"{r['clip']}.json").exists(), "run transcribe and judge first"
    FE = {r["clip"]: features(r) for r in rows}
    for r in rows:
        f = FE[r["clip"]]
        r["timed_j"] = json.loads((JUDGE_CACHE / f"{r['clip']}.json").read_text())["p"]
        r["wps"], r["gap"], r["n_words"] = f["wps"], f["longest_gap"], f["n_words"]
    p("\n" + "=" * 100)
    p("PREREG Step 10: caller hand-off result with a timed transcript judge (held-out test turns)")
    p(f"Turn set, truth and bootstrap are those of caller_test_analysis.py target HOT: {len(S)} turns, {int(y.sum())} positive, "
      f"{len({r['call'] for r in S})} calls; {cda.B} resamples of calls, seed {cda.SEED}, 2.5 and 97.5 percentiles.")
    nw = [r["n_words"] for r in rows]
    p(f"Turns with fewer than two spoken words: {sum(n < 2 for n in nw)} of {len(rows)} (all test turns); "
      f"in the HOT comparison set: {sum(r['n_words'] < 2 for r in S)} of {len(S)}. Kept in, longest_gap 0.")
    same = sum(FE[r['clip']]['plain'].strip() == (r['stt'] or '').strip() for r in rows)
    p(f"New Scribe text identical to the first Scribe run's text on {same} of {len(rows)} turns (the rest differ in wording or tags).")
    nj = sum(r["timed_j"] is None for r in S)
    p(f"Timed judge: {len(S) - nj} of {len(S)} turns parsed; unparsed {nj} (dropped from that scorer only, as the existing script does).")

    # name, function, note
    SC = [("Hume upset (as in the report)", lambda r: cda.val(r, "Hume upset")),
          ("words-only judge (text_hist_haiku)", lambda r: cda.val(r, "text_hist_haiku")),
          ("timed judge", lambda r: NANF(r["timed_j"])),
          ("words per second, slower = upset (reported)", lambda r: -r["wps"]),
          ("words per second, faster = upset", lambda r: r["wps"]),
          ("longest gap, longer = upset", lambda r: r["gap"]),
          ("clip duration, longer = upset", lambda r: r["dur"]),
          ("loudness dB (as in the report)", lambda r: cda.val(r, "loudness dB"))]

    def table(S_, y_, labelname):
        sets = boot.index_sets([r["call"] for r in S_])
        out = {}
        for n, f in SC:
            s = np.array([f(r) for r in S_], float)
            ok = ~np.isnan(s)
            b = np.array([cda.fast_auc(s[i][ok[i]], y_[i][ok[i]]) for i in sets])
            out[n] = (cda.fast_auc(s[ok], y_[ok]), b)
        return out

    p("\nA. UPSET-TURN RANKING (target HOT: angry or very angry vs neutral). AUC [95% interval, resampling calls]")
    T = table(S, y, "HOT")
    for n, (a, b) in T.items():
        p(f"   {n:46s} {cda.fa(a, b)}")
    hn, tn = SC[0][0], SC[2][0]
    d = T[hn][1] - T[tn][1]
    dp = T[hn][0] - T[tn][0]
    p(f"   Hume minus timed judge: {fd(dp, d)}")
    d2 = T[hn][1] - T[SC[1][0]][1]
    p(f"   (for reference) Hume minus words-only judge: {fd(T[hn][0] - T[SC[1][0]][0], d2)}")
    p(f"   Sign for words per second: Step 10 states no direction for this use case. Both are printed (the two AUCs sum to 1). "
      f"The reported one is 'slower = upset', the sign Step 9 fixed in advance (struggling speech is slower) and the one that fits a caller "
      f"repeating words slowly; chosen before looking at any caller result, not by which is higher. A faster-speech sign is equally "
      f"plausible for an angry caller, which is why it is shown too.")
    p(f"   Sign for longest gap and clip duration: longer = upset, fixed in advance; both are printed only in that direction.")

    # C labels
    p("\nB. AGAINST MY 120 BLIND LABELS (labels/raters/vijay.caller_main.jsonl)")
    lab = cta.read_jsonl(ROOT / "labels" / "raters" / "vijay.caller_main.jsonl")
    idx = {r["clip"]: r for r in rows}
    cl = [c for c in lab if c in idx and lab[c].get("handoff") is not None]
    L = [idx[c] for c in cl]
    hand = np.array([int(lab[c]["handoff"]) for c in cl], float)
    p(f"   {len(lab)} labelled clips; {len(cl)} with a hand-off answer and a scored turn; {len({r['call'] for r in L})} calls; "
      f"hand-off yes {int(hand.sum())}, no {len(hand) - int(hand.sum())}; same bootstrap draws, calls with no labelled clip contribute nothing.")
    sets = boot.index_sets([r["call"] for r in L])
    p("   Column 1: AUC for my hand-off yes vs no. Column 2: Spearman with my upset rating 0-4 (rows with a rating).")
    cu = [i for i, c in enumerate(cl) if lab[c].get("upset") is not None]
    up = np.array([lab[cl[i]]["upset"] for i in cu], float)
    Ln = {}
    sets_u = boot.index_sets([L[i]["call"] for i in cu])      # Spearman bootstrap on the rated rows
    for n, f in SC:
        s = np.array([f(r) for r in L], float)
        ok = ~np.isnan(s)
        ba = np.array([cda.fast_auc(s[i][ok[i]], hand[i][ok[i]]) for i in sets])
        pa = cda.fast_auc(s[ok], hand[ok])
        su = s[cu]
        okk = ~np.isnan(su)
        bs = []
        for i in sets_u:
            o = okk[i]
            bs.append(spearmanr(su[i][o], up[i][o])[0] if o.sum() > 5 else float("nan"))
        ps = spearmanr(su[okk], up[okk])[0]
        Ln[n] = (pa, ba, ps, np.array(bs))
        p(f"   {n:46s} hand-off AUC {cda.fa(pa, ba)}    Spearman with upset {fd(ps, bs)}")
    d = Ln[hn][1] - Ln[tn][1]
    p(f"   Hume minus timed judge, hand-off AUC: {fd(Ln[hn][0] - Ln[tn][0], d)}")
    d = Ln[hn][3] - Ln[tn][3]
    p(f"   Hume minus timed judge, Spearman with my upset rating: {fd(Ln[hn][2] - Ln[tn][2], d)}")

    ah, at = T[hn][0], T[tn][0]
    gap = ah - at
    p(f"\nIs the timed judge within 0.05 of Hume on the upset-turn ranking? {'YES' if gap <= 0.05 else 'NO'}: "
      f"Hume {ah:.3f}, timed judge {at:.3f}, difference {gap:+.3f} (threshold 0.05, point estimates).")
    OUT_REPORT.write_text(OUT.getvalue())
    print(f"\nwrote {OUT_REPORT.relative_to(ROOT)}")


def NANF(x):
    return float("nan") if x is None else float(x)


if __name__ == "__main__":
    cmds = {"check": cmd_check, "transcribe": cmd_transcribe, "judge": cmd_judge, "report": cmd_report}
    if len(sys.argv) != 2 or sys.argv[1] not in cmds:
        sys.exit("usage: caller_timed.py check|transcribe|judge|report")
    cmds[sys.argv[1]]()
