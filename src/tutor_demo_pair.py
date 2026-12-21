"""Demo material only, not a test: sentences that two speakers both read, one rated fluent by the experts and one not.
Scores the not-yet-scored member of each pair with TUTOR_V1 (tag tutor_demo) and transcribes both, then picks the
tour's opening pair by a fixed rule: both transcripts match the sentence word for word, the weaker reading is at
most 10 s, the rule carries on for one and eases off for the other; among those, the largest gap in S.
Writes results/private/tutor_demo_pair.json. Run after tutor_rule.json is committed."""
import collections
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hume  # noqa: E402
import tutor  # noqa: E402
import tutor_timing as TT  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PRIV = ROOT / "results" / "private"
norm = lambda s: " ".join(re.sub(r"[^a-z' ]", "", s.lower()).split())  # noqa: E731


def main():
    rule = json.loads((ROOT / "tutor_rule.json").read_text())
    ix = json.loads((ROOT / "data" / "index.json").read_text())
    held = set(c["utt"] for c in json.loads((ROOT / "labels" / "test_clips.json").read_text())["clips"])
    by = collections.defaultdict(list)
    for r in ix:
        if r["age"] >= 18:
            by[norm(r["text"])].append(r)
    out = []
    for s, v in by.items():
        v = sorted(v, key=lambda x: x["fluency_mean"])
        lo, hi = v[0], v[-1]
        if lo["spk"] == hi["spk"] or hi["fluency_mean"] - lo["fluency_mean"] < 3 or lo["dur"] > 10:
            continue
        if lo["utt"] in held or hi["utt"] in held:      # the 130 set aside in Step 2 are never scored
            continue
        pair = {"sentence": lo["text"]}
        for name, r in (("halting", lo), ("fine", hi)):
            resp, _ = hume.ask(ROOT / r["wav"], tutor.TUTOR_V1, context=tutor.CONTEXT, tag="tutor_demo")
            sig = tutor.signals(resp)
            sig["S"] = tutor.score(sig)
            row = dict(r)
            row["fluency"] = json.loads(r["fluency"]) if isinstance(r["fluency"], str) else r["fluency"]
            _, ok, why = TT.transcribe_one(row)
            assert ok, why
            tr = json.loads((TT.CACHE / f"{r['utt']}.json").read_text())
            words = [w["text"] for w in tr["words"] if w.get("type") == "word"]
            pair[name] = {"utt": r["utt"], "spk": r["spk"], "split": r["split"], "dur": r["dur"], "wav": r["wav"],
                          "experts_fluency": row["fluency"], "experts_mean": r["fluency_mean"],
                          "transcript": " ".join(words), "word_perfect": norm(" ".join(words)) == norm(r["text"]),
                          "signals": sig, "decision": tutor.decide(sig, rule)}
        pair["gap"] = pair["halting"]["signals"]["S"] - pair["fine"]["signals"]["S"]
        pair["usable"] = (pair["halting"]["word_perfect"] and pair["fine"]["word_perfect"]
                          and pair["halting"]["decision"]["action"] == "ease_off"
                          and pair["fine"]["decision"]["action"] == "carry_on")
        out.append(pair)
    out.sort(key=lambda p: (not p["usable"], -p["gap"]))
    (PRIV / "tutor_demo_pair.json").write_text(json.dumps({"rule": "see module docstring", "pairs": out}, indent=1))
    for p in out:
        h, f = p["halting"], p["fine"]
        print(f"{'USABLE' if p['usable'] else 'no    '} gap {p['gap']:.2f} | {p['sentence']!r} | halting {h['utt']} S {h['signals']['S']:.2f} "
              f"{h['decision']['action']}/{h['decision']['kind']} {h['dur']:.1f}s heard {h['transcript']!r} | fine {f['utt']} S {f['signals']['S']:.2f} "
              f"{f['decision']['action']} {f['dur']:.1f}s heard {f['transcript']!r}")
    print(f"ledger ${hume.spent_dollars():.4f}")


if __name__ == "__main__":
    main()
