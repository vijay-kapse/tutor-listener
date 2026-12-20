# Written before the model saw the clips

This file is committed before each step it describes. The commit history is the proof.

## Step 1: kill test (committed before any Hume call on the probe clips)

**Question.** Does Hume's answer to "How easy is this speech to understand?" carry signal on adult second-language read speech, or should this project switch use case?

**Clips.** 60 adult clips from the development speakers of speechocean762 (the corpus's `train` split; the `test` speakers are not touched). Chosen by `src/probe.py` with seed 762: the development adults are cut into thirds by the mean of the five experts' sentence accuracy score, and 20 clips are drawn from each third, at most one per speaker per third, half of them 5 seconds or longer and half 3 to 5 seconds.

**Request.** The seven draft questions in `src/questions.py`, in that order, with the script in `context`.

**Reference.** Top third vs bottom third by expert accuracy (the rubric's 5-6 band reads "understandable ... does not affect the understanding of basic meanings").

**Measure.** Area under the ROC curve (AUC) for separating top-third from bottom-third clips, 20 vs 20:
- Hume: the `understand` score.
- Simple acoustic baselines computed from the waveform and the script alone: words per second, share of the clip spent in internal pauses, number of internal pauses of 200 ms or more. The best of the three counts as "the pause count".

**Decision rule.**
- Continue with speaking-practice feedback if Hume's AUC is at least 0.70 and higher than the best simple baseline's AUC.
- Otherwise switch to end-of-turn detection on LiveKit's public turn data.

**Known weakness of this test.** 20 vs 20 gives a standard error near 0.08 on an AUC, so a narrow margin over the baseline is not evidence. If the margin is under 0.05 the result is reported as "no clear advantage" and the larger development set decides.

## Step 2: held-out test (committed before any Hume call on test speakers)

**Frozen now.** Question set V1 in `src/questions.py` (order fixed). The rule in `src/rule.py` with thresholds in `rule.json`, fitted on 400 development clips from 67 speakers. Nothing in either file changes after this commit; if something must change, the change and the reason are added below with a date.

**Why the question set changed from the kill test.** The first question, "Is the recording clear enough to judge the speech?", fell more when a silence was inserted than when noise was added. It was replaced by "Is there background noise or hiss over the speech?", which rose for added noise and not for the inserted silence. The other answers changed by 0.0004 on average when the first question was swapped.

**Reference 1, the experts.** An attempt is "good" when at least 3 of the 5 experts scored sentence accuracy 7 or more. Secondary: at least 3 of 5 scored fluency 8 or more. Expert vote share = the fraction of the five at or above the mark.

**Reference 2, one listener.** Vijay's blind labels on the 130 clips in `labels/test_clips.json`, made on the labeling page, which shows only the clip and its script. The label file is hashed and committed before any Hume call on those 130. He relabels 30 of them later for self-consistency. A second listener is optional.

**Order of calls.** The 1,090 adult test clips outside the 130 may be scored after this commit. The 130 are scored only after the label file is committed.

**What gets reported, all of it, whichever way it falls.**
1. AUC for "good" on all adult test clips: Hume's share finding it easy (4 or "Extremely"), Azure pronunciation score, a plain transcript's word error rate against the script, words per second. Speaker-clustered bootstrap intervals.
2. Cost per attempt of the frozen rule against the same rule built on Azure's score, with a false pass costing 3 needless repeats, at the natural mix of the test set.
3. Vote-share check: Hume's share against the experts' vote share in five bins, and how often the experts split 2-3 or 3-2 in each bin.
4. Each expert against the other four, and the model against the same four.
5. On the 130: Vijay against the model for each question, Vijay's pass/repeat against the rule and against the Azure rule, Vijay against the expert majority, with Wilson intervals. The model's own predicted agreement with one listener (mean top probability) against the observed rate.
6. Every disagreement between Vijay and the rule is listed with his note. One win and one miss are chosen from that list after listening again, and the miss is tested by altering the clip.

**Where the numbers go.** Hume's Terms of Use (section 4.2(g), 10 December 2026) bar publishing performance information about the service. This repository states design and findings in words. The numbers go to Hume by email and sit behind the access code in the app.

**Known limits, stated before the result.** speechocean762 is a public 2021 corpus and may be in the training data of either system. Its speakers all have Mandarin as a first language and read short sentences. The experts scored against a pronunciation rubric and are not lay listeners. 130 clips can show a large difference between two systems and cannot show a small one.

### Change 1, 20 December 2026: coach-queue ranking only

**What changed.** The part of `src/rule.py` that decides which attempts go to a coach and in what order. The pass, record-again, repeat and fix logic is untouched: on the 400 development clips the decision and the fix are identical before and after on all 400.

**Why.** The first version compared each system to its own cut-off. On development clips that put attempts at the top of the coach queue because a phoneme score of 79 sat just under its mark of 79.8 while 61% of listeners sat just over their mark of 60%. Two borderline numbers on opposite sides of two cut-offs is not a disagreement worth a coach's time, and seven of the top ten were attempts the rule had already passed.

**The new ranking.** Both systems are mapped to one scale, the chance the attempt is good, with the logistic fits from development speakers (`calibration` and `az_calibration` in `rule.json`). An attempt is in the coach queue when listeners would split (unchanged), when the two estimates differ by 0.5 or more, when the two opposite questions disagree (unchanged), or when the learner is stuck (unchanged). Rank = twice the gap between the two estimates, plus how close the listener estimate is to an even split, plus the unchanged bonuses.

**What had been seen when this was changed.** Development clips only. The run that scores the 1,090 held-out clips was in progress and none of its output had been opened. The 130 labeled clips had not been scored.

**Added to the report list.** 7. Coach-queue yield on held-out clips: among the top k of the queue, the share where the five experts split 2-3 or 3-2, or where the rule's pass/repeat differs from the expert majority, against the same share over all clips.

## Step 3: no-script check on held-out speakers (written 20 December 2026, before the run)

**Where this came from.** An exploratory run on the 400 development clips asked both systems to judge each attempt without being told the script (`src/scriptfree.py`). That is the situation in open conversation practice. It was not planned in advance, so on its own it is a lead, not a result.

**The confirmation.** The same comparison, once, on 300 of the 1,090 held-out clips chosen with seed 762. Hume gets question set `V1_FREE` and no script line. Azure gets no reference text. Target as before: at least 3 of 5 experts scored accuracy 7 or more; secondary, fluency 8 or more.

**What is reported, whichever way it falls.** AUC of each system with and without the script, and the differences (Hume without script minus Azure without script; each system's loss from losing the script), with speaker-clustered intervals. 300 clips is chosen to stay inside the free speech-scoring quota, not for power; a small difference will not be detectable.

**Limit stated now.** These are read sentences judged without their script. That is a stand-in for free speech, not free speech.

## Step 4: change of use case, and its kill test (written 20 December 2026, before any real-caller clip is scored)

**Why the change.** The speaking-practice result above is a tie with a purpose-built scorer, on a buyer whose audio volume is small. The new question is one a company running an AI phone agent pays for on every call: should this caller stay with the agent or go to a person, and which finished calls should a person listen to. The claim to test is that how the caller sounds carries this and the words do not.

**Data.** LEGOv2: real callers to the CMU Let's Go bus information phone system, November 2006, 8 kHz. One listener tagged each caller turn as neutral, slightly angry, angry or very angry (or "garbage": no usable speech). Three listeners scored each exchange 1 to 5 for how the call was going from the caller's side. The corpus also holds what the phone system itself knew at each turn: its recogniser's words and confidence, and running counts of re-prompts and rejections. The labels are under a research-only licence, so nothing from the corpus is committed here and results stay private. Adult callers only. Calls are split once by a hash of the call id into development (81 calls) and test (177 calls); the test calls are not scored until the questions and rule are frozen.

**What I already saw before writing this.** A probe on synthetic speech (`src/tts_probe.py`): ten sentences generated in four requested deliveries. The generated takes differed little in loudness and pitch; the upset answer moved the right way on 37 of 40 same-sentence pairs but by a small amount, and the words moved it more than the delivery did. That probe says nothing about real callers. No real-caller clip has been sent to Hume.

**Kill test.** Development clips of 1 second or more, chosen with seed 762: 20 tagged neutral and 20 slightly angry (at most two per call), and 20 angry or very angry. Counting the labels before any scoring showed that hot anger sits in few calls: only 9 of the 81 development calls contain an angry or very angry turn of 1 second or more, and two of those calls hold 105 of the 122 such turns. So the angry group takes at most four turns per call, and a fourth group is added: up to two neutral turns from each of those same 9 calls, so an angry turn can be compared with a calm turn by the same caller. One request per clip with question set `CALLER_V1` in `src/caller.py` and the context line there.

Compared on the same clips:
- Hume: the score on "How upset does the speaker sound?"
- What the phone system knew: its count of re-prompts so far, its count of rejections so far, and one minus its recogniser confidence.
- A transcript judge: Claude Opus 5.5 given a modern transcript of the turn (Azure speech-to-text), asked for the chance a listener would tag the caller as angry. Run twice: with the turn's words only, and with the words plus the whole dialogue so far (the system's prompts and the words its recogniser heard).
- Loudness and length of the clip, measured.

**Pass or stop, decided now.**
- K1: Hume's AUC for angry or very angry against neutral is 0.80 or more. If not, this use case is dropped on this data.
- K2: that AUC is above the best comparison that does not hear the audio (system counters, transcript judge). If K1 passes and K2 fails, the audio adds nothing over the transcript here, and I say so.
- K3: the mean upset score rises from neutral to slightly angry to angry.
- K4: inside the same call, the angry turns score above that caller's own neutral turns (mean of each, per call) in most calls. This guards against the model telling callers apart instead of telling moods apart.
With 20 clips a group the intervals are wide; this decides whether to go on, nothing more.

**Known limits, stated now.** The anger tag is one listener's. Only 17 test calls contain a hot-anger turn of 1 second or more, so any test-set figure for hot anger rests on 17 callers and must be resampled by call; the slightly angry tag (71 test calls) and the three listeners' scores carry more weight. The calls are to a 2006 touch-tone-era system about bus times, not to a modern AI agent and not about money. Turns are short (median 1.2 s) and clips under 1 s cannot be scored at all.

### Change 2, 20 December 2026: transcript engine and judge model for the comparison

Written after the kill test and before any test call is scored. The Azure speech-to-text free quota ran out part-way through the development clips, so from here every caller clip is transcribed with ElevenLabs Scribe v2 (`src/scribe.py`), audio-event tags such as [sighs] left in. The transcript judge for bulk runs is Claude Haiku 5.5, for cost; Claude Opus 5.5 is kept for a subset so the two can be compared. The kill-test numbers above were made with Azure transcripts and Opus and are not rerun. This changes the comparison systems only; the Hume questions are unchanged.

## Step 5: the frozen hand-off rule and the held-out test (written 20 December 2026, before any test call is scored)

**What the development calls showed** (938 turns, 81 calls; `src/caller_dev_analysis.py`, `src/caller_loudness_check.py`, `src/caller_fit.py`). Hume's upset score separated angry from neutral turns better than the system's counters, a transcript judge or loudness, and still added when all three were in one model. For the three listeners' "how is this call going" score the system's own re-prompt count was far better than Hume, and Hume added nothing. So the rule uses each for its own job.

**The rule, frozen in `caller_rule.json` and `src/caller_rule.py`.** Per caller turn, looking only backwards: ignore the turn if "talking to the phone system" is under 0.30; hand off if upset is 2.0 or more; hand off if upset is 1.5 or more and the system has re-asked 8 or more times; hand off if upset is 1.5 or more on two scored turns running; otherwise keep (watch if 1.5 or more). Priced at five needless hand-offs per missed upset caller: a needless hand-off costs about $11.66 ($13.50 for a contact handled by a person against $1.84 self-service) and a missed upset caller is put at about $58. Both are my assumptions for a buyer to replace.

**Why not the cost-minimising thresholds.** They were upset 2.1, irritated 1.6, 10 re-asks, with cost 1 on development calls, but 0.1 higher on the irritated line cost 16: three of the nine hot calls peak at only 1.63 to 1.85. I froze the setting whose worst neighbour is cheapest (development cost 2). Leave-one-call-out cost of the fitted rule was 6, against 29 for the counter rule. Nine hot calls is a thin base for any threshold.

**Comparison rules, also frozen:** hand off at 3 re-prompts (counters only); transcript judge with call history at 0.45 or more; loudness at -22.4 dB or more. Each was fitted to the same cost on the same calls.

**Test set.** The 177 test calls. Clips are transcribed (ElevenLabs Scribe) and judged from the transcript (Claude Haiku 5.5) for all turns. Hume scores every turn of 1 second or more except the 120 turns set aside for my own labels (`labels/caller_test_clips.json`); those are scored only after my label file's hash is committed. Results that need every turn of a call (the rule run over whole calls) are therefore produced after my labels are in.

**Reported, whichever way it falls** (intervals from resampling calls):
1. Turn level: AUC for angry or very angry against neutral, and for any anger against neutral, for Hume upset, re-prompt count, transcript judge, loudness; Hume minus each. Models fitted on development calls and applied unchanged: system + transcript + loudness, with and without Hume, and the difference.
2. Call level, frozen rules: hot calls handed off, calls with no anger handed off, slight-anger calls handed off, cost; the Hume rule's cost minus each comparison rule's. The same with each comparison rule held to the Hume rule's share of no-anger calls handed off. The full trade-off curve of each comparison rule, so the result does not hang on one threshold.
3. How many turns before the first angry-tagged turn each rule hands off.
4. Review queue: of the top 10 and top 20 calls by queue score, how many contain hot anger; the same for ranking by re-prompt count and by the transcript judge.
5. Hume's upset share against the share of the three listeners scoring the call 2 or lower.
6. The "talking to the phone system" answer against the listener's "garbage" tag.
7. My own blind labels on 120 turns: my hand-off answer against the rule's action on that turn; my upset rating against Hume's; both against the original listener's tag; my agreement with myself on 30 repeats.

**What would count against the claim.** If Hume's AUC on hot anger is not above the transcript judge's with the interval clear of zero, the audio is not shown to add over a transcript here. If the frozen Hume rule's cost is not below the counter rule's with the interval clear of zero, the rule is not shown to beat what the phone system could already do. Either is reported as such. With 17 or so hot test calls the intervals will be wide.

### Change 3, 20 December 2026: the rule's output gains a line for the AI agent (presentation only)

Each decision now also carries `agent_note`, the sentence that would be put into the AI phone agent's context for its next reply (commit 057bebb). It is fixed text chosen by the action. No threshold and no decision changed: the rule was run over all 1,437 development turns before and after, and every action and reason is identical. Made before the 120 held-back test turns were scored and before any call-level test result was computed.
