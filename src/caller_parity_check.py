"""Run the Python hand-off rule and the JavaScript port on every call of a split; exit 1 on any difference
in action, reason, heat, agent note, hand-off turn or queue score.

  caller_parity_check.py dev|test
"""
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_caller_app_data as b  # noqa: E402
import caller_rule as cr  # noqa: E402

ROOT = b.ROOT
split = sys.argv[1] if len(sys.argv) > 1 else sys.exit("usage: caller_parity_check.py dev|test")
by_call, hume_of, _, P = b.load(split)
cases = [{"turns": [{"clip": t["clip"], "turn": t["turn"], "n_reprompts": t["n_reprompts"]} for t in ts],
          "hume": {t["clip"]: hume_of[t["clip"]] for t in ts if t["clip"] in hume_of}} for ts in by_call.values()]
js = ("import {runCall, runCounterRule, PARAMS, AGENT_NOTES} from './api/_lib/rule.js';let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{"
      "console.log(JSON.stringify(JSON.parse(s).map(c=>({...runCall(c.turns,PARAMS,c.hume),counter:runCounterRule(c.turns,PARAMS.counter_N)})).concat([{notes:AGENT_NOTES}])))})")
node = "/Users/vkapse/.local/node/bin/node"
out = json.loads(subprocess.run([node, "--input-type=module", "-e", js], input=json.dumps(cases), capture_output=True,
                                text=True, check=True, cwd=ROOT / "web").stdout)
bad = nturns = 0
js_notes = out.pop()["notes"]
if js_notes != cr.AGENT_NOTES:
    bad += 1
    print("NOTE TEXT DIFF", cr.AGENT_NOTES, js_notes)
for c, j in zip(cases, out):
    outs, summ = cr.run_call(c["turns"], P, c["hume"])
    ctr = cr.run_counter_rule(c["turns"], P["counter_N"])
    nturns += len(outs)
    if summ != j["summary"] or ctr != j["counter"]:
        bad += 1
        print("CALL DIFF", summ, j["summary"], ctr, j["counter"])
    for p, q in zip(outs, j["outs"]):
        if (p["action"], p["why"], p["heat"], p["agent_note"], p["clip"], p["turn"]) != (q["action"], q["why"], q["heat"], q["agent_note"], q["clip"], q["turn"]):
            bad += 1
            if bad <= 5:
                print("DIFF", p, q)
print(f"{split}: {len(cases)} calls, {nturns} turns, {bad} differences")
sys.exit(1 if bad else 0)
