"""Run the Python rule and the JavaScript rule on the same clips; exit 1 on any difference."""
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rule

ROOT = Path(__file__).resolve().parent.parent
name = sys.argv[1] if len(sys.argv) > 1 else "dev400"
rows = json.load(open(ROOT / "results" / "private" / f"{name}.json"))


def sig(r):
    return ({"noise": r["h_noise"], "understand_probs": r["h_understand_probs"], "understand": r["h_understand"],
             "words_clear": r["h_words_clear"], "p_slow": r["h_pace_probs"].get("Slow", 0.0), "pause": r["h_pause"],
             "monotone": r["h_monotone"], "effort": r["h_effort"]},
            {"pron": r.get("az_pron"), "worst_word": r.get("az_worst_word"), "worst_word_acc": r.get("az_min_word")})


cases = [{"h": sig(r)[0], "az": sig(r)[1], "state": {"attempt": 1 + i % 4}} for i, r in enumerate(rows)]
js = ("import {decide} from './api/_lib/rule.js';let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{"
      "console.log(JSON.stringify(JSON.parse(s).map(c=>decide(c.h,c.az,c.state))))})")
node = "/Users/vkapse/.local/node/bin/node"
out = json.loads(subprocess.run([node, "--input-type=module", "-e", js], input=json.dumps(cases), capture_output=True,
                                text=True, check=True, cwd=ROOT / "web").stdout)
bad = 0
for c, j in zip(cases, out):
    p = rule.decide(c["h"], c["az"], c["state"])
    same = (p["decision"], p["fix"], p["flags"], p["split"], p["coach"], p["reasons"]) == \
           (j["decision"], j["fix"], j["flags"], j["split"], j["coach"], j["reasons"]) and abs(p["queue_score"] - j["queue_score"]) <= 0.0011
    if not same:
        bad += 1
        if bad <= 5:
            print("DIFF", p, j)
print(f"{len(cases)} clips, {bad} differences")
sys.exit(1 if bad else 0)
