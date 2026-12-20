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
