"""Run Hume, Azure and the acoustic baseline over a list of clips. Everything is cached.

Usage: batch.py <name> <n|all> [dev|test] [--skip-labeled | --only-labeled]
Writes results/private/<name>.json: one flat row per clip.
"""
import json
import random
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))
import acoustic  # noqa: E402
import azure  # noqa: E402
import hume  # noqa: E402
import questions  # noqa: E402


def flat(c, out, az):
    a = out["answers"]
    row = {k: c[k] for k in ("utt", "split", "spk", "age", "gender", "text", "n_words", "dur", "wav",
                             "accuracy", "fluency", "prosodic", "total",
                             "accuracy_mean", "fluency_mean", "prosodic_mean", "total_mean")}
    row.update(acoustic.features(ROOT / c["wav"], c["n_words"]))
    row.update({
        "h_noise": a["noise"]["noul"],
        "h_understand": a["understand"]["score"],
        "h_understand_probs": [a["understand"]["probabilities"][str(i)] for i in range(5)],
        "h_words_clear": a["words_clear"]["noul"],
        "h_pace": a["pace"]["choice"], "h_pace_probs": a["pace"]["probabilities"],
        "h_pause": a["pause"]["noul"], "h_monotone": a["monotone"]["noul"],
        "h_effort": a["effort"]["score"],
        "h_tokens": out["received"]["input_tokens"], "h_latency": out["_meta"]["latency_s"],
        "h_run_id": out.get("run_id"),
    })
    if az is not None:
        s = azure.summary(az)
        row.update({"az_status": s["status"], "az_accuracy": s["accuracy"], "az_fluency": s["fluency"],
                    "az_completeness": s["completeness"], "az_prosody": s["prosody"], "az_pron": s["pron"],
                    "az_latency": s["latency_s"], "az_recognized": s["recognized"],
                    "az_min_word": min([w["acc"] for w in s["words"] if w["acc"] is not None] or [None], key=lambda v: (v is None, v)),
                    "az_worst_word": (min([w for w in s["words"] if w["acc"] is not None], key=lambda w: w["acc"])["word"]
                                      if any(w["acc"] is not None for w in s["words"]) else None)})
    return row


def one(c, use_azure=True):
    out, _ = hume.ask(ROOT / c["wav"], questions.V1, questions.context_for(c["text"]), tag="batch")
    az = None
    if use_azure:
        try:
            az = azure.assess(ROOT / c["wav"], c["text"])
        except Exception as e:
            print("azure error", c["utt"], str(e)[:120], flush=True)
    row = flat(c, out, az)
    if use_azure:
        try:
            row.update({"stt_" + k: v for k, v in azure.word_errors(c["text"], azure.transcribe(ROOT / c["wav"])).items()})
        except Exception as e:
            print("stt error", c["utt"], str(e)[:120], flush=True)
    return row


def main():
    name, n, split = sys.argv[1], sys.argv[2], (sys.argv[3] if len(sys.argv) > 3 else "dev")
    rows = [r for r in json.load(open(ROOT / "data" / "index.json")) if r["split"] == split]
    if "--skip-labeled" in sys.argv:
        held = {c["utt"] for c in json.load(open(ROOT / "labels" / "test_clips.json"))["clips"]}
        rows = [r for r in rows if r["utt"] not in held]
    if "--only-labeled" in sys.argv:
        held = {c["utt"] for c in json.load(open(ROOT / "labels" / "test_clips.json"))["clips"]}
        rows = [r for r in rows if r["utt"] in held]
    if n != "all":
        rng = random.Random(762)
        rng.shuffle(rows)
        rows = rows[:int(n)]
    with ThreadPoolExecutor(max_workers=4) as ex:
        out = list(ex.map(one, rows))
    p = ROOT / "results" / "private"
    p.mkdir(parents=True, exist_ok=True)
    (p / f"{name}.json").write_text(json.dumps(out))
    print(name, len(out), "rows | hume spent", f"{hume.spent_tokens():,} tokens = ${hume.spent_dollars():.4f}",
          "| azure ok", sum(r.get("az_status") == "Success" for r in out))


if __name__ == "__main__":
    main()
