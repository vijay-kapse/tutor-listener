"""Score real-caller turns (adult callers, 1 s or more, with a listener's tag).

  caller_batch.py hume dev|test [--skip-labeled | --only-labeled]    ask Hume (question set CALLER_V1)
  caller_batch.py stt dev|test      modern transcript of each turn (Azure speech-to-text)

Test calls are refused until the rule is frozen in caller_rule.json (PREREG step 4).
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import azure  # noqa: E402
import caller  # noqa: E402
import hume  # noqa: E402

ROOT = caller.ROOT


def main():
    what, split = sys.argv[1], sys.argv[2]
    if split == "test" and not (ROOT / "caller_rule.json").exists():
        sys.exit("test calls stay unscored until caller_rule.json is frozen and committed")
    out_path = ROOT / "results" / "private" / f"caller_{split}.json"
    out = {r["clip"]: r for r in json.loads(out_path.read_text())} if out_path.exists() else {}
    rows = [r for r in caller.adults() if r["split"] == split and r["emotion"] and r["dur"] >= 1.0]
    labeled = set(json.loads((ROOT / "labels" / "caller_test_clips.json").read_text())["clips"])
    if what == "hume" and split == "test":
        if "--only-labeled" in sys.argv:
            if not (ROOT / "labels" / "raters" / "vijay.caller_main.jsonl").exists():
                sys.exit("the labeled clips stay unscored until the label file exists and its hash is committed")
            rows = [r for r in rows if r["clip"] in labeled]
        elif "--skip-labeled" in sys.argv:
            rows = [r for r in rows if r["clip"] not in labeled]
        else:
            sys.exit("say --skip-labeled or --only-labeled for the test split")
    fails = 0
    for i, r in enumerate(rows):
        o = out.setdefault(r["clip"], {"clip": r["clip"]})
        try:
            if what == "hume" and "hume" not in o:
                resp, _ = hume.ask(ROOT / r["wav"], caller.CALLER_V1, context=caller.CONTEXT, tag=f"caller_{split}")
                o["hume"] = caller.signals(resp)
            if what == "stt" and "stt" not in o:
                j = azure.transcribe(caller.wav16(r))
                best = (j.get("NBest") or [{}])[0]
                o["stt"] = (best.get("Display") or j.get("DisplayText") or "").strip()
                o["stt_conf"] = best.get("Confidence")
        except Exception as e:  # keep going; a rerun fills the gaps from cache
            fails += 1
            if fails <= 3:
                print("failed", r["clip"], str(e)[:120])
        if i % 100 == 99:
            out_path.write_text(json.dumps(list(out.values())))
    out_path.write_text(json.dumps(list(out.values())))
    done = sum(1 for r in rows if what in out[r["clip"]])
    print(f"{split} {what}: {done} of {len(rows)} done, {fails} failed | Hume spend ${hume.spent_dollars():.4f}")


if __name__ == "__main__":
    main()
