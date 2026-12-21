"""Score a clip set with TUTOR_V1 through src/hume.py (PREREG.md Step 12).

  tutor_batch.py dev       the 400 development clips (rows of results/private/dev400.json, split "dev"), tag tutor_dev
  tutor_batch.py heldout   the 1,090 held-out clips (test_rest.json, split "test"), tag tutor_heldout
  tutor_batch.py own60     the owner's 60 labelled clips, data/duo/clips/duoNNN.wav, tag tutor_own60
heldout and own60 REFUSE unless tutor_rule.json exists in the repo root and is committed in git with no local change.
Resumable: results/private/tutor_<set>.json {key: {confident, hesitant, struggling, guessing, pauses, pace, S, tokens, latency_s}}; keyed by utt (own60: by clip id). Stops after more than 5 failures.
"""
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hume  # noqa: E402
import tutor  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PRIV = ROOT / "results" / "private"
MAX_FAIL = 5


def git(*a):
    return subprocess.run(["git", "-C", str(ROOT), *a], capture_output=True, text=True).stdout


def rule_frozen_problems():
    p = []
    if not (ROOT / "tutor_rule.json").exists():
        p.append("tutor_rule.json does not exist")
    if not git("log", "--oneline", "--", "tutor_rule.json").strip():
        p.append("tutor_rule.json has no commit (git log --oneline -- tutor_rule.json is empty)")
    elif git("status", "--porcelain", "--", "tutor_rule.json").strip():
        p.append("tutor_rule.json has uncommitted changes")
    return p


def items(which):
    """[(key, audio path)] for the set; asserts the split of every row."""
    if which == "dev":
        rows = json.loads((PRIV / "dev400.json").read_text())
        assert len(rows) == 400 and all(r["split"] == "dev" for r in rows), "dev400.json holds a non-development row"
        return [(r["utt"], ROOT / r["wav"]) for r in rows]
    if which == "heldout":
        rows = json.loads((PRIV / "test_rest.json").read_text())
        assert all(r["split"] == "test" for r in rows)
        return [(r["utt"], ROOT / r["wav"]) for r in rows]
    ids = json.loads((ROOT / "labels" / "duo_probe_clips.json").read_text())
    ids = ids["clips"] if isinstance(ids, dict) else ids
    return [(c, ROOT / "data" / "duo" / "clips" / f"{c}.wav") for c in ids]


def main():
    which = sys.argv[1] if len(sys.argv) > 1 else ""
    if which not in ("dev", "heldout", "own60"):
        sys.exit("usage: tutor_batch.py dev|heldout|own60")
    if which != "dev":
        bad = rule_frozen_problems()
        if bad:
            sys.exit(f"REFUSED: '{which}' may only be scored after the rule is frozen and committed:\n  " + "\n  ".join(bad))
    todo_all = items(which)
    outp = PRIV / f"tutor_{which}.json"
    out = json.loads(outp.read_text()) if outp.exists() else {}
    todo = [(k, p) for k, p in todo_all if k not in out]
    start_tok = hume.spent_tokens()
    fails = []

    def one(kp):
        k, p = kp
        if len(fails) > MAX_FAIL:
            return k, None, "skipped (too many failures)"
        try:
            resp, _ = hume.ask(p, tutor.TUTOR_V1, context=tutor.CONTEXT, tag=f"tutor_{which}")
            sig = tutor.signals(resp)
            sig["S"] = tutor.score(sig)
            sig["tokens"] = int(resp["received"]["input_tokens"])
            sig["latency_s"] = float(resp["_meta"]["latency_s"])
            return k, sig, None
        except Exception as e:  # noqa: BLE001
            fails.append(k)
            return k, None, str(e)[:150]

    with ThreadPoolExecutor(4) as ex:
        for k, sig, err in ex.map(one, todo):
            if sig is not None:
                out[k] = sig
                outp.parent.mkdir(parents=True, exist_ok=True)
                outp.write_text(json.dumps(out))
            else:
                print("failed", k, err)
    used = hume.spent_tokens() - start_tok
    print(f"{len(out)} of {len(todo_all)} done, {len(fails)} failed | this run {used:,} tokens = ${used * hume.PRICE_PER_M / 1e6:.4f}"
          f" | ledger {hume.spent_tokens():,} tokens = ${hume.spent_dollars():.4f}")
    if len(fails) > MAX_FAIL:
        sys.exit(f"STOPPED: more than {MAX_FAIL} calls failed")


if __name__ == "__main__":
    main()
