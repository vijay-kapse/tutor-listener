"""Transcript judge on development clips with a cheaper model (PREREG step 4).

  caller_text.py dev     text_turn_haiku and text_hist_haiku for every clip with a transcript
  caller_text.py test    the same for test clips, into results/private/caller_test_text.json
                         (a separate file, so it cannot collide with the Hume run). Refused until
                         the rule is frozen in caller_rule.json.
"""
import json
import sys
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402
import caller_kill as ck  # noqa: E402

ROOT = caller.ROOT
MODEL = "claude-haiku-5-5"
SCRIBE = ROOT / "results" / "private" / "caller_dev_scribe.json"
KILL = ROOT / "results" / "private" / "caller_kill.json"


def judge_retry(prompt):
    for k in range(8):
        try:
            return ck.judge(prompt, model=MODEL)
        except Exception as e:
            if "rate" in str(e).lower() or "429" in str(e) or "overloaded" in str(e).lower() or "529" in str(e):
                time.sleep(2 ** k)
                continue
            raise
    raise RuntimeError("rate limited too long")


def one(r, by_call):
    words = r["stt"]  # ElevenLabs Scribe text; audio-event tags in brackets are kept
    last = f"System: {r['prompt']}\nCaller (transcript of this turn): {words or '[no words recognised]'}"
    a = judge_retry(ck.ASK.format(body="The last exchange:\n" + last))
    h = ck.history(r, by_call)
    b = judge_retry(ck.ASK.format(body=("The call so far:\n" + h + "\n\n" if h else "") + "The last exchange:\n" + last))
    return a, b


def main_test():
    if not (ROOT / "caller_rule.json").exists():
        sys.exit("test clips stay untouched until caller_rule.json is frozen and committed")
    path = ROOT / "results" / "private" / "caller_test_text.json"
    out = json.loads(path.read_text()) if path.exists() else {}
    idx = {r["clip"]: r for r in caller.adults()}
    scribe = json.loads((ROOT / "results" / "private" / "caller_test_scribe.json").read_text())
    by_call = defaultdict(list)
    for r in caller.index():
        by_call[r["call"]].append(r)
    for v in by_call.values():
        v.sort(key=lambda t: t["turn"])
    todo = [dict(idx[c], stt=(t or "").strip()) for c, t in scribe.items() if c not in out and idx[c]["split"] == "test"]
    print(len(todo), "test clips to judge with", MODEL)
    tin = tout = fails = 0
    for s in range(0, len(todo), 100):
        with ThreadPoolExecutor(6) as ex:
            futs = [(r, ex.submit(one, r, by_call)) for r in todo[s:s + 100]]
            for r, f in futs:
                try:
                    a, b = f.result()
                except Exception as e:
                    fails += 1
                    if fails <= 3:
                        print("failed", r["clip"], str(e)[:120])
                    continue
                tin += a["in"] + b["in"]
                tout += a["out"] + b["out"]
                out[r["clip"]] = {"text_turn_haiku": a["p"], "text_hist_haiku": b["p"]}
        path.write_text(json.dumps(out))
        print("saved", min(s + 100, len(todo)), "of", len(todo), flush=True)
    print(f"test: {len(out)} of {len(scribe)} judged | tokens in {tin} out {tout} | failures {fails} | unparsed",
          sum(1 for o in out.values() if o["text_turn_haiku"] is None or o["text_hist_haiku"] is None))


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "test":
        return main_test()
    if len(sys.argv) < 2 or sys.argv[1] != "dev":
        sys.exit("say dev or test")
    path = ROOT / "results" / "private" / "caller_dev.json"
    out = {r["clip"]: r for r in json.loads(path.read_text())}
    idx = {r["clip"]: r for r in caller.adults()}
    scribe = json.loads(SCRIBE.read_text())
    by_call = defaultdict(list)
    for r in caller.index():
        by_call[r["call"]].append(r)
    for v in by_call.values():
        v.sort(key=lambda t: t["turn"])
    todo = []
    for c, o in out.items():
        r = idx[c]
        assert r["split"] == "dev"
        if c in scribe and "text_hist_haiku" not in o:
            todo.append(dict(r, stt=scribe[c].strip()))
    print(len(todo), "clips to judge with", MODEL)
    tin = tout = fails = 0
    for s in range(0, len(todo), 100):
        chunk = todo[s:s + 100]
        with ThreadPoolExecutor(6) as ex:
            futs = [(r, ex.submit(one, r, by_call)) for r in chunk]
            for r, f in futs:
                try:
                    a, b = f.result()
                except Exception as e:
                    fails += 1
                    if fails <= 3:
                        print("failed", r["clip"], str(e)[:120])
                    continue
                tin += a["in"] + b["in"]
                tout += a["out"] + b["out"]
                out[r["clip"]].update({"text_turn_haiku": a["p"], "text_hist_haiku": b["p"]})
        path.write_text(json.dumps(list(out.values())))
        print("saved", min(s + 100, len(todo)), "of", len(todo), flush=True)
    print(f"tokens in {tin} out {tout} (this run; cached calls count too) | failures {fails}")
    nulls = sum(1 for o in out.values() if "text_turn_haiku" in o and (o["text_turn_haiku"] is None or o["text_hist_haiku"] is None))
    print("unparsed numbers:", nulls)

    # agreement with Opus on the 60 kill-test clips
    G = ck.groups()
    grp = {c: g for g in ("neutral", "slight", "angry") for c in G[g]}
    K = {r["clip"]: r for r in json.loads(KILL.read_text())}
    from scipy.stats import spearmanr
    print("\nKill-test clips (60): Haiku vs Opus")
    for hk, ok in (("text_turn_haiku", "text_turn"), ("text_hist_haiku", "text_history")):
        cl = [c for c in grp if c in out and out[c].get(hk) is not None and K.get(c, {}).get(ok) is not None]
        h = np.array([out[c][hk] for c in cl]); o = np.array([K[c][ok] for c in cl])
        rho = spearmanr(h, o)[0]
        res = {}
        S = [c for c in cl if grp[c] in ("angry", "neutral")]
        y = np.array([int(grp[c] == "angry") for c in S])
        ah = ck.auc([out[c][hk] for c in S], y); ao = ck.auc([K[c][ok] for c in S], y)
        print(f"   {ok}: n {len(cl)} Spearman {rho:.3f} | angry-vs-neutral AUC Haiku {ah:.3f} Opus {ao:.3f} (n {int(y.sum())} v {int((1-y).sum())})")


if __name__ == "__main__":
    main()
