"""Choose the actor whose voice carries the recorded live-call sample, by a fixed rule, and fetch the clips.

Rule: among CREMA-D development actors (distress_select.split_of == "dev": held-out actors are never used here)
who have a NEU and an ANG take of each of the sentences that fit a billing dispute -
ITS "I think I've seen this before", TIE "That is exactly what happened" -
rank by how well the voice-only votes (finishedResponses.csv, queryType 1) agree with the intended reading:
the mean, over the four clips, of the share of votes for "neutral" (NEU takes) or "anger" (ANG takes).
Ties: the smaller lowest-clip share loses, then the actor id. Prints the ranking; fetches and telephone-bands
the clips of the actor at the given rank (default 1).

  live_sample_actor.py [rank]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import distress_select as ds  # noqa: E402

# IWW "I wonder what this is about" was the third candidate. It was dropped after the first two actors by this rule
# (1033, 1013): the listener heard their neutral IWW takes as frightened (0.72 and 0.83, over the 0.70 line), so
# both calls were handed off with priority on turn 1 and the calm call could not be shown.
SENTENCES = ["ITS", "TIE"]
WANT = {"NEU": "neutral", "ANG": "anger"}


def ranking():
    per = ds.votes()
    actors = sorted({c.split("_")[0] for c in per})
    rows = []
    for a in actors:
        if ds.split_of(a) != "dev":
            continue
        shares = []
        for s in SENTENCES:
            for e, want in WANT.items():
                c = per.get(f"{a}_{s}_{e}_XX")
                if not c or not sum(c.values()):
                    break
                shares.append(c[want] / sum(c.values()))
        if len(shares) == 2 * len(SENTENCES):
            rows.append((sum(shares) / len(shares), min(shares), a, shares))
    rows.sort(key=lambda r: (-r[0], -r[1], r[2]))
    return rows


def main():
    rank = int(sys.argv[1]) if len(sys.argv) > 1 else 1
    rows = ranking()
    for i, (m, lo, a, sh) in enumerate(rows[:8], 1):
        print(f"{i}. actor {a}: mean agreement {m:.2f}, lowest clip {lo:.2f}")
    a = rows[rank - 1][2]
    ds.TEL.mkdir(parents=True, exist_ok=True); ds.WAV.mkdir(parents=True, exist_ok=True)
    for s in SENTENCES:
        for e in WANT:
            clip = f"{a}_{s}_{e}_XX"
            assert ds.get_wav(clip), f"could not fetch {clip}"
            ds.make_tel(clip)
    print("chosen actor", a)


if __name__ == "__main__":
    main()
