"""Kill test. See PREREG.md, step 1. Usage: probe.py select | run | report"""
import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))
import acoustic  # noqa: E402
import hume  # noqa: E402
import questions  # noqa: E402

SEED = 762
SEL = ROOT / "labels" / "probe_clips.json"


def auc(pos, neg):
    """Probability a random positive scores above a random negative (ties count half)."""
    wins = sum((p > n) + 0.5 * (p == n) for p in pos for n in neg)
    return wins / (len(pos) * len(neg))


def select():
    rows = [r for r in json.load(open(ROOT / "data" / "index.json")) if r["split"] == "dev" and r["dur"] >= 3.0]
    allv = sorted(r["accuracy_mean"] for r in json.load(open(ROOT / "data" / "index.json")) if r["split"] == "dev")
    lo, hi = allv[len(allv) // 3], allv[2 * len(allv) // 3]
    rng = random.Random(SEED)
    picked = []
    for name, test in (("bottom", lambda v: v < lo), ("middle", lambda v: lo <= v < hi), ("top", lambda v: v >= hi)):
        for long_clip in (True, False):
            pool = [r for r in rows if test(r["accuracy_mean"]) and ((r["dur"] >= 5.0) == long_clip)]
            rng.shuffle(pool)
            seen, n = {p["spk"] for p in picked if p["third"] == name}, 0
            for r in pool:
                if r["spk"] in seen:
                    continue
                picked.append({**r, "third": name})
                seen.add(r["spk"])
                n += 1
                if n == 10:
                    break
    SEL.write_text(json.dumps({"seed": SEED, "tercile_cuts": [lo, hi], "clips": picked}, indent=0))
    print("cuts", lo, hi, "picked", len(picked), {t: sum(p["third"] == t for p in picked) for t in ("bottom", "middle", "top")})


def run():
    sel = json.load(open(SEL))
    for i, c in enumerate(sel["clips"]):
        out, cached = hume.ask(ROOT / c["wav"], questions.V0, questions.context_for(c["text"]), tag="probe")
        print(i, c["utt"], c["third"], "cached" if cached else f"{out['received']['input_tokens']} tok {out['_meta']['latency_s']}s",
              "understand", round(out["answers"]["understand"]["score"], 2))
    print(f"spent so far: {hume.spent_tokens():,} tokens = ${hume.spent_dollars():.4f}")


def report():
    sel = json.load(open(SEL))
    rows = []
    for c in sel["clips"]:
        out, _ = hume.ask(ROOT / c["wav"], questions.V0, questions.context_for(c["text"]), allow_call=False)
        a = out["answers"]
        ac = acoustic.features(ROOT / c["wav"], c["n_words"])
        rows.append({**c, **ac, "understand": a["understand"]["score"], "effort": a["effort"]["score"],
                     "words_clear": a["words_clear"]["noul"], "pause_q": a["pause"]["noul"], "monotone": a["monotone"]["noul"],
                     "clear_recording": a["clear_recording"]["noul"], "pace": a["pace"]["choice"],
                     "p_slow": a["pace"]["probabilities"].get("Slow", 0), "tokens": out["received"]["input_tokens"],
                     "latency": out["_meta"]["latency_s"]})
    top = [r for r in rows if r["third"] == "top"]
    bot = [r for r in rows if r["third"] == "bottom"]
    res = {}
    for k, sign in (("understand", 1), ("effort", -1), ("words_clear", 1), ("pause_q", -1), ("monotone", -1),
                    ("wps", 1), ("pause_share", -1), ("n_pauses", -1), ("dur", -1)):
        res[k] = round(auc([sign * r[k] for r in top], [sign * r[k] for r in bot]), 3)
    for long_clip in (True, False):
        t = [r["understand"] for r in top if (r["dur"] >= 5) == long_clip]
        b = [r["understand"] for r in bot if (r["dur"] >= 5) == long_clip]
        res["understand_long" if long_clip else "understand_short"] = round(auc(t, b), 3)
    import numpy as np
    from scipy.stats import spearmanr
    for k in ("understand", "effort", "words_clear", "wps", "pause_share"):
        rho = spearmanr([r[k] for r in rows], [r["accuracy_mean"] for r in rows]).statistic
        res["rho_acc_" + k] = round(float(rho), 3)
    res["rho_fluency_pause_q"] = round(float(spearmanr([r["pause_q"] for r in rows], [r["fluency_mean"] for r in rows]).statistic), 3)
    res["rho_fluency_pause_share"] = round(float(spearmanr([r["pause_share"] for r in rows], [r["fluency_mean"] for r in rows]).statistic), 3)
    res["rho_prosodic_monotone"] = round(float(spearmanr([r["monotone"] for r in rows], [r["prosodic_mean"] for r in rows]).statistic), 3)
    res["rho_understand_effort"] = round(float(spearmanr([r["understand"] for r in rows], [r["effort"] for r in rows]).statistic), 3)
    res["mean_understand_by_third"] = {t: round(float(np.mean([r["understand"] for r in rows if r["third"] == t])), 2) for t in ("bottom", "middle", "top")}
    res["median_tokens"] = int(np.median([r["tokens"] for r in rows]))
    res["latency_p50_p95"] = [round(float(np.percentile([r["latency"] for r in rows], q)), 3) for q in (50, 95)]
    res["pace_counts"] = {p: sum(r["pace"] == p for r in rows) for p in ("Slow", "Moderate", "Fast", "Unsure")}
    out_dir = ROOT / "results" / "private"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "probe_report.json").write_text(json.dumps({"summary": res, "rows": rows}, indent=1))
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    {"select": select, "run": run, "report": report}[sys.argv[1]]()
