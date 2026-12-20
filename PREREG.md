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
