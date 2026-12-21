# Results table: my labels against the model

Tutor Listener. Decision per learner turn: ease off or carry on. The steps, pass lines and corrections are in PREREG.md. Intervals are 95%, resampled by speaker.

## 1. My own labels (60 clips, labelled blind by listening)

My question on each clip: "Should a tutor slow down or give a hint here?"

| | Rule: ease off | Rule: carry on |
|---|---|---|
| I said ease off (31) | 30 | 1 |
| I said carry on (29) | 11 | 18 |

| Decision made by | Agrees with me | Agreement beyond chance (kappa) |
|---|---|---|
| Hume rule | 48 of 60 | 0.60 |
| Pauses-and-speed model (from a transcript with word timings) | 44 of 60 | 0.46 |
| Language model reading the transcript with timings | 44 of 60 | 0.46 |
| The same, asked the matching question | 38 of 60 | 0.25 |
| "Ease off unless the experts rated the clip high" | 49 of 60 | |

What this is and is not:
- A consistency check, not a fresh test. The score was compared with these same labels in my first probe, and that result is why I chose the use case. Only the line was set without them.
- The clips were drawn in three bands of expert score (20 low, 20 middle, 20 high), so simply knowing the band agrees with me as often as the rule does. 48 against 44 is not a clear difference on 60 clips.
- I am the only labeller, at a median of 6.7 seconds per clip.

Disagreements, all 12:
- The rule eased off and I said carry on (11). Nine are clips the five experts scored in the middle (mean 6.0 of 10), one they scored low and one high. The pauses-and-speed model eased off on 10 of the same 11, and so did the transcript model.
- I said ease off and the rule carried on (1): a fast, top-rated reader.

The win: a clip whose transcript matches the sentence word for word. I marked it struggling and the rule eased off. The transcript model said carry on; the pauses-and-speed model also eased off.
The miss: a steady reader I marked as fine. The rule eased off, as did both other rules.

## 2. Large test (1,090 held-out clips, 61 speakers, five experts' scores)

Needs easing = fewer than 3 of 5 experts scored fluency 8 or more (416 clips). A miss costs 3, a needless ease-off costs 1. The line was frozen before these clips were scored with these six questions. The same clips had been analysed in earlier steps with other questions, and fluency was made the main truth after one of those looks.

| Decision made by | Caught (of 416) | Needless (of 674) | Cost per turn | Ranking (AUC) |
|---|---|---|---|---|
| Hume rule | 386 | 128 | 0.200 | 0.953 |
| Azure pronunciation scorer, given the script | | | 0.198 | 0.951 |
| Pauses-and-speed model | 352 | 105 | 0.272 | 0.923 |
| Language model, transcript with timings, matching question | 370 | 241 | 0.348 | 0.870 |
| Language model, transcript with timings, first question | 341 | 214 | 0.403 | 0.828 |
| Ease off for everyone | 416 | 674 | 0.618 | |
| Never ease off | 0 | 0 | 1.145 | |

| Hume rule against | Difference in cost per turn | Reading |
|---|---|---|
| Language model on the transcript (matching question) | -0.148 [-0.202, -0.094] | Clearly better |
| Pauses-and-speed model | -0.072 [-0.137, -0.012] | Better at this truth and cost; see below |
| Azure pronunciation scorer, with script (1,089 clips) | +0.002 [-0.052, +0.058] | A tie |
| Azure pronunciation scorer, no script (300 clips) | +0.037 [-0.043, +0.127] | A tie |

How far the win over pauses and speed holds: I re-ran it for six ways of defining "needs easing" and four cost ratios. The interval is clear of zero in 7 of 24 combinations, always in the rule's favour. It is not clear at a 1-to-1 or 2-to-1 cost on the fluency truth, and with the experts' accuracy score as the truth the two cost the same at 3 to 1 (0.254 against 0.261). The ranking advantage is steadier: +0.014 to +0.047 AUC, clear of zero under 4 of the 6 truths.

Per 10,000 learner turns at this mix, the rule catches about 310 more learners who need easing than the pauses-and-speed model, with about 210 more needless ease-offs.

On the 662 held-out turns whose transcript was word for word correct, the experts said 155 needed easing. The words show nothing wrong on any of them. The rule caught 133; the pauses-and-speed model caught 123.

Per call to the model, on clips averaging 4 seconds: median 0.37 s, 95th percentile 0.48 s, about $0.29 per 1,000 turns. Cost grows with length: on my calls input tokens were about 272 plus 82 per second of audio, so a 10-second turn costs about 1.8 times as much (about $0.52 per 1,000). The rule eases off on 47% of turns in this mixed-level set.

## 3. Contrast case from my earlier study (AI phone agent: hand the caller to a person?)

| Ranking upset caller turns (1,226 held-out turns from real calls) | AUC |
|---|---|
| Hume | 0.957 |
| Loudness | 0.879 |
| Language model reading the transcript | 0.837 |
| Language model reading the transcript with timings | 0.820 |
| Speaking speed | 0.700 |

Hume minus the transcript with timings: +0.137 [+0.073, +0.193]. Against my 120 blind labels there (hand to a person, yes or no): Hume 0.949, transcript with timings 0.797.
Adding timings gave the transcript model nothing there. In the tutor case timings carry most of the signal and Hume adds a small margin.

## What I tried, in order
Speaking-practice scoring (tied Azure), phone-agent hand-off (held up), voice-chat moderation (dropped: I could not label it), a 60-clip tutor probe (did not beat a transcript with timings), then the large tutor test above. Many comparisons were run along the way; the ones stated in advance are marked in PREREG.md.

## Limits
Read-aloud sentences, not conversation. One first language (Mandarin). Public corpus that may be in training data. One labeller. The two tutor tests share 25 clips.
