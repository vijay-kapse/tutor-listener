"""Index the LEGOv2 corpus (real callers to the CMU Let's Go bus phone system, 2006).

Labels are under a research-only licence (data/lego/LEGOv2/license.txt): nothing from this
corpus is committed or redistributed. Writes data/lego_index.json, one row per caller turn
that has audio in the corpus.

  lego_index.py
"""
import csv
import hashlib
import json
import re
import wave
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LEGO = ROOT / "data" / "lego" / "LEGOv2"
OUT = ROOT / "data" / "lego_index.json"


def columns(table):
    sql = (LEGO / "corpus" / "mysql" / "LEGOv2.sql").read_text(encoding="latin1")
    body = sql[sql.index(f"CREATE TABLE `{table}`"):]
    body = body[:body.index(") ENGINE")]
    return re.findall(r"^\s+`([^`]+)`", body, flags=re.M)


def read(table):
    cols = columns(table)
    rows = []
    with open(LEGO / "corpus" / "csv" / f"{table}.csv", encoding="latin1", newline="") as f:
        for r in csv.reader(f, delimiter=";", quotechar='"'):
            if len(r) != len(cols):
                continue
            rows.append({c: (None if v == "\\N" else v.replace("\xa0", " ").strip()) for c, v in zip(cols, r)})
    return rows


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def wav_seconds(p):
    try:
        with wave.open(str(p)) as w:
            return w.getnframes() / w.getframerate(), w.getframerate()
    except Exception:
        return None, None


def main():
    calls = {c["CallID"]: c for c in read("calls")}
    inter = read("interactions")
    print(len(calls), "calls,", len(inter), "exchanges read")
    seen = Counter()
    rows = []
    for x in inter:
        cid = x["CallID"]
        seen[cid] += 1
        turn = seen[cid]                      # position of this exchange in the call, from 1
        af = x["AudioFile"]
        if not af:
            continue
        p = LEGO / "audio" / af
        secs, sr = wav_seconds(p) if p.exists() else (None, None)
        if not secs:
            continue
        c = calls.get(cid, {})
        iq = [int(v) for v in (x["IQRater1"], x["IQRater2"], x["IQRater3"]) if v not in (None, "", "0")]
        split = "dev" if int(hashlib.sha1(("lego" + cid).encode()).hexdigest(), 16) % 3 == 0 else "test"
        rows.append({
            "clip": f"{cid}_{turn:03d}", "call": cid, "turn": turn, "wav": str(p.relative_to(ROOT)), "dur": round(secs, 3), "sr": sr,
            "split": split, "age": c.get("AgeCategory"), "gender": c.get("Gender"), "outcome": c.get("DialogueOutcome"),
            "emotion": x["EmotionalState"] or None, "iq": iq, "iq_median": num(x["IQMedian"]),
            "prompt": x["Prompt"], "asr_2006": x["Utterance"], "asr_status": x["ASRRecognitionStatus"],
            "asr_conf": num(x["ASRConfidence"]), "asr_conf_mean": num(x["MeanASRConfidence"]),
            "reprompt": num(x["RePrompt?"]), "n_reprompts": num(x["#RePrompts"]), "pct_reprompts": num(x["%RePrompts"]),
            "n_asr_rej": num(x["#ASRRejections"]), "n_timeout_rej": num(x["#TimeOuts_ASRRej"]), "pct_asr_success": num(x["%ASRSuccess"]),
            "barge_in": num(x["Barged-In?"]), "n_barge_ins": num(x["#Barge-Ins"]), "n_help": num(x["#HelpRequests"]),
            "words": num(x["WPUT"]), "activity": x["Activity"], "user_act": x["UserDialogueAct"],
        })
    OUT.write_text(json.dumps(rows))
    A = [r for r in rows if r["age"] == "adult"]
    print(len(rows), "caller turns with audio;", len(A), "from adult callers in", len({r["call"] for r in A}), "calls")
    print("sample rates:", Counter(r["sr"] for r in rows))
    for sp in ("dev", "test"):
        S = [r for r in A if r["split"] == sp and r["emotion"] and r["dur"] >= 1.0]
        print(f"   {sp}: calls {len({r['call'] for r in S})}, clips of 1 s or more with an emotion tag {len(S)}:",
              dict(Counter(r["emotion"] for r in S)), "| with 3 raters:", sum(len(r["iq"]) == 3 for r in S))
    E = [r for r in A if r["emotion"]]
    print("lengths (s), adult clips with an emotion tag: ", {q: round(sorted(r["dur"] for r in E)[int(len(E) * q / 100)], 2) for q in (10, 25, 50, 75, 90)})


if __name__ == "__main__":
    main()
