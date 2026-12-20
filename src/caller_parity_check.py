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

# ---- decide2 / runCall2 (distress route). Development calls with the stored CALLER_V2 answers, plus synthetic
# calls that make the watch, two-turns-running and both-routes paths happen. No test split: the V2 answers exist for dev only.
bad2 = 0
if split == "dev":
    import random
    v2 = json.loads((ROOT / "results" / "private" / "caller_dev_v2.json").read_text())
    cases2 = [{"turns": c["turns"], "hume": {k: v2[k] for k in c["hume"] if k in v2}} for c in cases]
    rng = random.Random(762)
    for i in range(400):
        turns = [{"clip": f"s{i}_{j}", "turn": j, "n_reprompts": rng.choice([0, 0, 1, 3, 9])} for j in range(rng.randint(1, 7))]
        hume = {}
        for t in turns:
            if rng.random() < 0.08:
                continue                                    # an unscored turn
            hume[t["clip"]] = {"to_system": rng.choice([0.05, 0.9, 0.95]), "upset": rng.choice([0.2, 1.0, 1.6, 2.4, 3.0]),
                               "frustrated": 0.1, "raised": 0.1, "deliberate": 0.1, "upset_probs": [0.2] * 5, "tone": {"Calm": 1.0},
                               "frightened": rng.choice([0.0, 0.3, 0.5, 0.55, 0.7, 0.9]), "tearful": rng.choice([0.0, 0.2, 0.5, 0.8])}
            if rng.random() < 0.05:
                del hume[t["clip"]]["tearful"]               # a turn answered without the distress questions
        cases2.append({"turns": turns, "hume": hume})
    js2 = ("import {runCall2, DISTRESS_NOTES, PARAMS} from './api/_lib/rule.js';let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{"
           "console.log(JSON.stringify(JSON.parse(s).map(c=>runCall2(c.turns,PARAMS,c.hume)).concat([{notes:DISTRESS_NOTES}])))})")
    out2 = json.loads(subprocess.run([node, "--input-type=module", "-e", js2], input=json.dumps(cases2), capture_output=True,
                                     text=True, check=True, cwd=ROOT / "web").stdout)
    if out2.pop()["notes"] != cr.DISTRESS_NOTES:
        bad2 += 1
        print("DISTRESS NOTE TEXT DIFF")
    n2 = 0
    seen = {}
    for c, j in zip(cases2, out2):
        outs, summ = cr.run_call2(c["turns"], P, c["hume"])
        n2 += len(outs)
        if summ != j["summary"]:
            bad2 += 1
            print("CALL2 DIFF", summ, j["summary"])
        for p, q in zip(outs, j["outs"]):
            seen[p["route"]] = seen.get(p["route"], 0) + 1
            if p != q:
                bad2 += 1
                if bad2 <= 5:
                    print("DIFF2", p, q)
    print(f"decide2: {len(cases)} development calls (stored V2 answers) + {len(cases2) - len(cases)} synthetic calls, {n2} turns, "
          f"routes seen {dict(sorted(seen.items(), key=lambda x: str(x[0])))}, {bad2} differences")
sys.exit(1 if bad or bad2 else 0)
