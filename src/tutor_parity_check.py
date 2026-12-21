"""Parity: the web app's rule (web/api/_lib/rule.js) against src/tutor.py decide, on every stored clip. No network use.

  tutor_parity_check.py     runs Python decide and the JS decide over the stored TUTOR_V1 answers (held-out and the
                            owner's 60; development clips when those are absent), asserts identical action and help kind
                            on every clip, identical S to 1e-12, and that web/private/rule.json carries tutor_rule.json's T.
Exit status 0 on parity, 1 otherwise.
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tutor  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PRIV = ROOT / "results" / "private"
NODE = "/Users/vkapse/.local/node/bin/node"
JS = """
import { readFileSync } from "node:fs";
import { decide, PARAMS } from "%s";
const { clips, rule } = JSON.parse(readFileSync(process.argv[2], "utf8"));
const out = {};
for (const [k, s] of Object.entries(clips)) out[k] = decide(s, rule);
process.stdout.write(JSON.stringify({ out, params: PARAMS }));
"""


def main():
    rule = json.loads((ROOT / "tutor_rule.json").read_text())
    R = {"T": rule["T"], "kind_slow": rule["kind_slow"]}
    clips = {}
    for name in ("tutor_heldout", "tutor_own60"):
        p = PRIV / f"{name}.json"
        if p.exists():
            clips.update({f"{name}:{k}": v for k, v in json.loads(p.read_text()).items()})
    if not clips:
        clips = {f"tutor_dev:{k}": v for k, v in json.loads((PRIV / "tutor_dev.json").read_text()).items()}
    sig = {k: {q: v[q] for q in ("confident", "hesitant", "struggling", "guessing", "pauses", "pace")} for k, v in clips.items()}
    py = {k: tutor.decide(s, R) for k, s in sig.items()}
    with tempfile.TemporaryDirectory() as d:
        inp, js = Path(d) / "in.json", Path(d) / "run.mjs"
        inp.write_text(json.dumps({"clips": sig, "rule": R}))
        js.write_text(JS % (ROOT / "web" / "api" / "_lib" / "rule.js").as_uri())
        res = json.loads(subprocess.run([NODE, str(js), str(inp)], capture_output=True, text=True, check=True).stdout)
    bad = []
    for k in sig:
        a, b = py[k], res["out"][k]
        if a["action"] != b["action"] or a["kind"] != b["kind"] or abs(a["S"] - b["S"]) > 1e-12:
            bad.append((k, a, b))
    p_ok = abs(res["params"]["T"] - R["T"]) < 1e-12 and abs(res["params"]["kind_slow"] - R["kind_slow"]) < 1e-12
    n_ease = sum(v["action"] == "ease_off" for v in py.values())
    n_slow = sum(v["kind"] == "slow_down" for v in py.values())
    print(f"clips {len(sig)}; ease off {n_ease} (slow down {n_slow}, hint {n_ease - n_slow}); "
          f"differences {len(bad)}; web/private/rule.json T={res['params']['T']} kind_slow={res['params']['kind_slow']} "
          f"{'matches' if p_ok else 'DIFFERS FROM'} tutor_rule.json")
    for k, a, b in bad[:10]:
        print("  MISMATCH", k, a, b)
    ok = not bad and p_ok
    print("PARITY OK" if ok else "PARITY FAILED")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
