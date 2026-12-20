"""Build data/index.json: one row per ADULT utterance of speechocean762.

Children (under 16) are excluded on purpose: Hume's guidance says not to use the model
on minors' voices for judgments about them, and the buyer here serves adult learners.
"""
import json
import statistics
import sys
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DS = ROOT / "data" / "speechocean762" / "speechocean762"


def read_map(path):
    out = {}
    for line in open(path):
        parts = line.rstrip("\n").split(None, 1)
        if len(parts) == 2:
            out[parts[0]] = parts[1]
    return out


def main():
    detail = json.load(open(DS / "resource" / "scores-detail.json"))
    rows = []
    for split in ("train", "test"):
        utt2spk = read_map(DS / split / "utt2spk")
        spk2age = {k: int(v) for k, v in read_map(DS / split / "spk2age").items()}
        spk2gender = read_map(DS / split / "spk2gender")
        text = read_map(DS / split / "text")
        wav = read_map(DS / split / "wav.scp")
        for utt, spk in utt2spk.items():
            age = spk2age[spk]
            if age < 16:
                continue
            p = DS / wav[utt]
            with wave.open(str(p)) as w:
                dur = w.getnframes() / w.getframerate()
                sr, ch = w.getframerate(), w.getnchannels()
            d = detail[utt]
            row = {
                "utt": utt, "split": "dev" if split == "train" else "test", "spk": spk,
                "age": age, "gender": spk2gender[spk], "text": text[utt],
                "n_words": len(text[utt].split()), "dur": round(dur, 3), "sr": sr, "ch": ch,
                "wav": str(p.relative_to(ROOT)),
            }
            for k in ("accuracy", "fluency", "prosodic", "completeness", "total"):
                row[k] = d[k]
                row[k + "_mean"] = round(statistics.mean(d[k]), 3)
            rows.append(row)
    (ROOT / "data" / "index.json").write_text(json.dumps(rows))
    for s in ("dev", "test"):
        r = [x for x in rows if x["split"] == s]
        durs = sorted(x["dur"] for x in r)
        print(s, "adult clips", len(r), "speakers", len({x["spk"] for x in r}),
              "dur median", durs[len(durs) // 2], "clips>=5s", sum(d >= 5 for d in durs),
              "clips>=4s", sum(d >= 4 for d in durs), "clips>=3s", sum(d >= 3 for d in durs))
        for k in ("accuracy", "fluency", "prosodic", "total"):
            m = sorted(x[k + "_mean"] for x in r)
            q = lambda f: m[int(f * (len(m) - 1))]
            print("  ", k, "mean of 5 experts: p5", q(.05), "p25", q(.25), "p50", q(.5), "p75", q(.75), "p95", q(.95),
                  "| share <6:", round(sum(v < 6 for v in m) / len(m), 3), "share <7:", round(sum(v < 7 for v in m) / len(m), 3))
        print("   sr/ch set:", {(x["sr"], x["ch"]) for x in r})


if __name__ == "__main__":
    sys.exit(main())
