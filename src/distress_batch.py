"""Score with question set CALLER_V2 (PREREG step 6). The paid calls are made only without --dry.

  distress_batch.py lego-dev [--dry]            every development LEGO turn already in results/private/caller_dev.json,
                                                original context (caller.CONTEXT), tag caller_dev_v2
                                                -> results/private/caller_dev_v2.json  {clip: signals2}
  distress_batch.py cremad dev|heldout [--dry]  selected CREMA-D clips, telephone and wide versions, CONTEXT_HELPLINE,
                                                tags distress_<split>_<version> -> results/private/distress_<split>.json
  --dry                                         never calls Hume: counts clips already cached and estimates the rest
                                                at 84 tokens per second of audio plus about 300 for the questions.

`cremad heldout` (except with --dry, which sends nothing) refuses to run until caller_rule.json holds the key distress_line. Test LEGO calls are never read.
Resumable through the Hume cache; sequential like caller_batch.py; failures are counted and a rerun fills the gaps.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402
import hume  # noqa: E402

ROOT = caller.ROOT
PRIV = ROOT / "results" / "private"
TOK_PER_S, TOK_Q = 84, 300


def jobs_lego():
    dev = {r["clip"] for r in json.loads((PRIV / "caller_dev.json").read_text()) if "hume" in r}
    rows = [r for r in caller.adults() if r["split"] == "dev" and r["clip"] in dev]
    assert all(r["split"] == "dev" for r in rows)
    return [{"key": r["clip"], "slot": None, "path": ROOT / r["wav"], "dur": r["dur"]} for r in rows], caller.CONTEXT, "caller_dev_v2"


def jobs_cremad(split):
    clips = [c for c in json.loads((ROOT / "labels" / "distress_clips.json").read_text())["clips"] if c["split"] == split]
    jobs = []
    for c in clips:
        for ver, d in (("tel", "tel"), ("wide", "wav")):
            jobs.append({"key": c["clip"], "slot": ver, "path": ROOT / "data" / "cremad" / d / f"{c['clip']}.wav", "dur": c["dur"],
                         "tag": f"distress_{split}_{ver}"})
    return jobs, caller.CONTEXT_HELPLINE, None


def run(jobs, context, tag, out_path, dry):
    out = json.loads(out_path.read_text()) if out_path.exists() else {}
    todo = [j for j in jobs if (j["slot"] is None and j["key"] not in out) or (j["slot"] and j["slot"] not in out.get(j["key"], {}))]
    cached = est_tokens = n_new = 0
    start = hume.spent_tokens()
    fails = 0
    for i, j in enumerate(todo):
        t = j.get("tag") or tag
        try:
            resp, was = hume.ask(j["path"], caller.CALLER_V2, context=context, tag=t, allow_call=not dry) if not dry else _peek(j, context)
        except RuntimeError as e:
            if dry and str(e).startswith("not cached"):
                n_new += 1
                est_tokens += round(j["dur"] * TOK_PER_S) + TOK_Q
                continue
            fails += 1
            if fails <= 3:
                print("failed", j["key"], str(e)[:120])
            continue
        except Exception as e:  # keep going; a rerun fills the gaps from cache
            fails += 1
            if fails <= 3:
                print("failed", j["key"], str(e)[:120])
            continue
        cached += 1
        if dry:
            continue
        s = caller.signals2(resp)
        if j["slot"] is None:
            out[j["key"]] = s
        else:
            out.setdefault(j["key"], {})[j["slot"]] = s
        if i % 100 == 99:
            out_path.write_text(json.dumps(out))
    if dry:
        print(f"DRY {out_path.name}: {len(jobs)} requests, {len(jobs) - len(todo)} already in the output, {cached} cached, "
              f"{n_new} would be sent (~{est_tokens:,} tokens = ${est_tokens * hume.PRICE_PER_M / 1e6:.2f}); no call made")
        return est_tokens, n_new
    out_path.write_text(json.dumps(out))
    used = hume.spent_tokens() - start
    print(f"{out_path.name}: {len(jobs) - fails} of {len(jobs)} done, {fails} failed | this run {used:,} tokens = ${used * hume.PRICE_PER_M / 1e6:.4f}"
          f" | total ledger {hume.spent_tokens():,} tokens = ${hume.spent_dollars():.4f}")


def _peek(j, context):
    return hume.ask(j["path"], caller.CALLER_V2, context=context, tag="dry", allow_call=False)


def main():
    a = [x for x in sys.argv[1:] if x != "--dry"]
    dry = "--dry" in sys.argv
    if a[:1] == ["lego-dev"]:
        jobs, ctx, tag = jobs_lego()
        run(jobs, ctx, tag, PRIV / "caller_dev_v2.json", dry)
    elif a[:1] == ["cremad"] and len(a) == 2 and a[1] in ("dev", "heldout"):
        if a[1] == "heldout" and not dry and "distress_line" not in json.loads((ROOT / "caller_rule.json").read_text()):
            sys.exit("held-out clips stay unscored until caller_rule.json holds distress_line (PREREG step 6)")
        jobs, ctx, tag = jobs_cremad(a[1])
        run(jobs, ctx, tag, PRIV / f"distress_{a[1]}.json", dry)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
