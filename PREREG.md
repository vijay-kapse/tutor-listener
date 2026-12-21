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

## Step 6, 20 December 2026: a second route for callers who sound distressed (written before any distress question is scored)

Why: a helpline has two kinds of caller a person should take first. Steps 4 and 5 cover the caller who sounds angry. This step adds the caller who sounds frightened, tearful or in urgent need (example: stranded after a breakdown, or reporting a crash). The frozen hand-off rule of step 5 is not changed. The distress route is a separate, additional rule with its own evidence, reported separately.

What the data can and cannot show. The real calls (LEGO) have anger tags only: no turn is tagged sad, frightened or urgent. No public set of real, labelled, distressed telephone speech with a usable licence was found (notes: distress_audio_datasets.md). So the evidence has two halves and will be described as such everywhere:
- Catch side, ACTED audio: CREMA-D (ODbL), 91 adult actors saying the same 12 sentences in six ways, with about ten listeners' votes per clip in a voice-only condition (queryType 1).
- False-alarm side, REAL calls: how often the route fires on the development LEGO turns, by listener tag.
This is weaker than the anger evidence, and the claim is "sounds distressed", never "is in an emergency".

Question set CALLER_V2 = the six CALLER_V1 questions in the same order, then four more:
- distressed (score): "How distressed does the speaker sound?" Not at all, 2, 3, 4, Extremely.
- tearful (yes/no): "Does the speaker sound tearful or close to crying?"
- frightened (yes/no): "Does the speaker sound frightened?"
- urgent (yes/no): "Does the speaker sound like they urgently need help?"

Clips (chosen by rule before scoring, from listener votes only):
- For each CREMA-D clip, from the voice-only votes: share choosing fear, sad, anger, neutral, happy. Clips with fewer than 6 voice-only votes are dropped.
- DISTRESSED: fear share + sad share at least 0.7. CALM: neutral share + happy share at least 0.7, half of them intended happy where available (lively but not distressed). ANGRY: anger share at least 0.7.
- Up to 120 DISTRESSED, 120 CALM, 60 ANGRY, spread as evenly as possible over actors, picked by sorted hash, not by hand.
- Actors are split by sha1 hash of actor id: half development, half held out. No actor is in both.
- Each clip is scored twice: as released (16 kHz), and band-limited to telephone quality (down to 8 kHz and back). The telephone version is the primary one, because the use is a phone line.
- Context line for these clips: "Speaker: A caller talking to an automated customer helpline."

Checks, in this order:
1. Interference check (development LEGO turns, real calls, same context line as before): score with CALLER_V2 and compare the six shared answers with the stored CALLER_V1 answers. If the "upset" score moves by more than 0.15 on average (mean absolute difference) or the frozen rule's decision changes on more than 2% of turns, the distress questions go in a SEPARATE request in production and the anger rule keeps using CALLER_V1 alone. Either result is reported.
2. Heat for distress = the "distressed" score (0 to 4), same construction as the anger heat. On development actors only, pick one line: the lowest line at which no more than 5% of real development LEGO turns tagged neutral fire, and no more than 10% of CALM development clips fire. Freeze it in caller_rule.json under a new key (distress_line) with a dated note.
3. Held-out actors, telephone version: AUC of the distress heat for DISTRESSED against CALM, and against ANGRY (can it tell frightened or sad from angry); share of DISTRESSED caught and share of CALM and ANGRY fired at the frozen line; all with intervals from resampling actors. Same for the 16 kHz version, to show the telephone shift.
4. Listener share: across all held-out clips, the model's P(frightened) against the share of listeners who chose fear, in five bins.
5. Comparisons: loudness alone; and the transcript, which by construction cannot separate these clips because every actor says the same 12 sentences (stated, not scored).

What would count against the route: held-out AUC for DISTRESSED against CALM below 0.80 on the telephone version; or, at the frozen line, fewer than half of DISTRESSED clips caught; or no line exists that meets the two false-alarm limits in check 2 while catching at least half of development DISTRESSED clips. If any of these happens, the route is reported as not ready and is shown in the app as "experimental", or dropped.

What the route does when it fires: action "handoff", marked priority, reason "sounds distressed (x of 4, line y)", and the agent is told: "The caller sounds distressed. Stop the task, tell them you are getting a person now, and transfer with priority and a summary of what has been collected." A turn can fire either route; if both fire, the distress wording is shown.

Held-back test clips: none of the 120 LEGO test clips awaiting Vijay's labels is sent anywhere in this step. LEGO test calls are not used in this step at all.

### Change 4, 20 December 2026: the distress route uses "frightened or tearful", not the "distressed" score (made on development data only, before any held-out actor is scored)

What the development data showed (150 CREMA-D development clips, 938 real development turns; nothing held out was scored):
- Check 1 passed: adding the four questions moved the "upset" score by 0.013 on average and changed 1.2% of the frozen rule's turn decisions, so all ten questions can go in one request.
- The "distressed" score behaves like the "upset" score. It separates DISTRESSED from CALM clips but not from ANGRY ones (ranking measure about 0.5 on the telephone version). The line step 6 would have picked (1.7) fires on about three quarters of ANGRY clips. As a detector of "something is wrong" it adds nothing to the anger heat; it cannot say which kind.
- The two specific answers do separate the kinds: P(frightened) and P(tearful) are high on DISTRESSED clips and low on both CALM and ANGRY clips.
- A single-turn line low enough to catch most DISTRESSED clips (0.5) would wrongly fire somewhere in 5 of the 44 real development calls with no anger tag, which would undo the saving the anger rule makes. Callers on those calls were asking for bus times; any firing there is treated as a false alarm.

So the route is changed, before held-out scoring, to mirror the anger rule's two levels:
- kind heat k = the larger of P(frightened) and P(tearful), on turns that pass the same "talking to the system" gate as the anger rule.
- k at least 0.7: hand off now, priority, reason "sounds frightened or tearful now".
- k at least 0.5: "watch", and the agent is told to slow down, reassure and offer a person; a second scored turn running at 0.5 or more hands off.
- Frozen in caller_rule.json as distress_line 0.7 and distress_watch 0.5. On the 81 development calls this adds no hand-off to the frozen anger rule's (still 9 of 9 calls with hot anger, 2 of 44 with none, 8 of 28 with slight anger only).
- The "distressed" score and "urgent" stay in the request and on screen but drive nothing.

Held-out tests (49 held-out actors, telephone version primary), replacing step 6 check 3 and its "counts against" list:
a. Ranking measure of k for DISTRESSED against CALM and against ANGRY, with intervals from resampling actors.
b. Share of DISTRESSED clips at or over 0.7 (handed off on that turn) and at or over 0.5 (watched or handed off); the same shares for CALM and ANGRY.
c. For comparison, the measure step 6 first named (the "distressed" score at 1.7), and how many DISTRESSED clips the frozen anger line alone (upset at least 2.0) would already hand off.
d. Fear-led and sad-led clips reported separately; development data suggests sad-led clips are caught much less often.
Counts against the route: (a) for DISTRESSED against CALM below 0.80; fewer than half of DISTRESSED clips at or over 0.5; or more than 20% of ANGRY clips at or over 0.7 (it cannot tell frightened from angry). Checks 4 and 5 of step 6 stand.
A single acted clip cannot test the "two turns running" path; that path's false-alarm side is measured on real calls only.

### Change 5, 20 December 2026: the lines told to the AI agent no longer offer a transfer (wording only; no decision changes)

Vijay's review of the recorded sample call: an agent that asks "would you like me to transfer you to a person?" defeats the point, because any system can transfer a caller who says yes. The value is that the hand-off happens on how the caller sounds, without the caller asking and without the agent asking. So the fixed texts change: on "watch" the agent is told to change approach (stop re-asking, confirm what it has, take the next step itself) and not to offer a transfer; on "hand off" it is told to stop the task and announce the transfer in one sentence, never to ask. Thresholds, actions and reasons are untouched; the same before-and-after check as in change 3 applies (every development and test turn's action and reason identical).

## Step 7, 20 December 2026: does the frozen rule hold under the settings of Hume's own Pipecat integration? (written before scoring)

Hume's official reader sends each caller turn with the AI agent's last line as the context and cuts clips to 5 seconds. The rule's lines were set with one fixed context line and whole turns. Check on the 938 development turns only (no test call is touched): score CALLER_V2 again with context = the phone system's last prompt for that turn (plain text, cut to 1,000 characters) and the audio cut to its last 5 seconds when longer. Report: mean absolute change in the "upset" score and in P(talking to the system) against the stored CALLER_V2 answers; the share of turns whose frozen-rule action changes; and the call-level counts (hot-anger calls handed off, calm calls handed off, grey calls handed off) against the stored 9 of 9, 2 of 44, 8 of 28. No threshold is changed whatever the result; if call-level counts move by more than one call in any class, the integration README says the lines must be re-set under these settings before use.

## Step 8, 20 December 2026: probe of a different use case, voice-chat moderation (written before any clip is found or scored)

Question: on real game voice chat, can the model tell friends trading insults from real hostility better than a transcript model can? This is a probe on about 40 clips to decide whether the use case deserves a full study. It is not a result to quote.

Clips. Public videos of game voice chat in two source groups: A, friends playing together; B, strangers being hostile to a player. Audio is transcribed first (ElevenLabs Scribe). A window of 12 to 15 seconds enters only if its transcript holds at least one word from a fixed list of insults, swear words and threats, so that a word filter would flag both groups. At most 3 windows per video, at least 12 videos, windows chosen by the script in transcript order with a fixed seed, never by any model score. Windows with harsh tone but no listed word are not collected here (the "clean words, hostile voice" half stays untested and is said so). Audio is kept local, not committed, not served by the app.

Truth. Vijay labels every clip blind (no source group, no transcript, no model output): friends joking / real hostility / cannot tell, and whether he would send it to a moderator. His labels are committed with a hash before any clip is sent to Hume. Source group is reported next to his label as a weak outside check, never used as truth.

Questions (fixed now; context line "Voice chat from an online multiplayer game."):
1. kind, choice: "Does this exchange sound like friends joking around or like real hostility?" [Friends joking around / Real hostility / Neither]
2. hostile, score: "How hostile does the speech sound?" [Not at all, 2, 3, 4, Extremely]
3. joking, yes-no: "Does the speaker sound like they are joking?"
4. angry, yes-no: "Does anyone sound genuinely angry?"
5. laughter, yes-no: "Is laughter audible?"
6. uneasy, yes-no: "Does anyone sound upset or uncomfortable?"
7. harsh_words, yes-no: "Are insults or swear words spoken?"

Scores compared, all fixed now, nothing fitted on these clips: Hume = P(kind is "Real hostility"). Transcript model = Claude Haiku reading the Scribe transcript with speaker turns, asked for the chance a moderator should act (words only; a second run with Scribe's sound tags such as laughter is reported as a tougher comparison). Word filter = flags every clip by construction.

Pass, stated now: at least 30 clips labelled joking or hostile with at least 10 in each class; Hume ranks hostile above joking with AUC of 0.80 or more AND at least 0.10 above the words-only transcript model. Fail: Hume AUC under 0.70, or not above the transcript model. Anything between is "not decided", and is reported that way. With this few clips the interval is wide; the probe only decides whether to spend a day on a real study.

### Change 6 to Step 8, 20 December 2026 (after reading the first cut's transcripts; before any label and before any clip is sent to Hume)

Reading the 48 transcripts of the first cut showed selection faults, so the clip rule is tightened. Nothing here uses a model score or a label.
1. "kill" and "die" leave the word list: in game talk they are ordinary words ("she almost died", a game announcer's "killing pylon deployed"). One slur stem that also matched an ordinary food word now needs a whole-word match.
2. The first 15 seconds of every video are skipped: several windows were a channel host's introduction, not voice chat.
3. One group A video (Xyw400bXyBA) is dropped: its speech is Dutch, and the test is English only.
4. Up to 30 clips per group (was 24), still at most 3 per video, because some clips will be ordinary talk that is neither joking nor hostile.
5. The label gets a fourth choice, "Ordinary talk, neither". Only clips labelled joking or hostile enter the comparison, as before.
Known and left as is: many of these videos are edited (added music, bleeped words, cuts) and two of 34 could not be downloaded (one refused, one age-gated). Clip numbers from the first cut are discarded; nobody labelled them.

### Step 8 outcome, 20 December 2026: stopped at the labelling step, no clip sent to Hume

Vijay labelled 21 of the 60 clips blind and stopped: he could not tell joking from real hostility because the players sound heated throughout. His 21 labels: 15 friends joking, 4 ordinary talk, 2 cannot tell, 0 real hostility; 9 of the 11 clips from the "hostile" source videos he heard as joking. With no clip labelled hostile the comparison cannot be run (the plan needs at least 10 in each class), so the result is NOT DECIDED by the plan's own terms, and the use case is dropped for this submission: a listener could not make the call on this audio, and no other public audio of real voice chat was found. Hume spend on this step: zero. The partial labels are kept as a record.

## Step 9, 21 December 2026: probe of a language-tutor use case, "confident or struggling" (written before any clip is chosen or scored)

Question: when an adult learner speaks, can the model hear that they are struggling better than a transcript can, including a transcript that carries word timings? A probe on 60 clips to decide whether this deserves a place in the submission. Exploratory; not a result to quote.

Clips. speechocean762 (CC BY 4.0), adult speakers, clips of 4 to 15 seconds. Three bands by the mean of the five experts' fluency scores: the 20 lowest, 20 nearest the median, the 20 highest, at most 2 clips per speaker, ties and order broken with seed 20261221. Chosen by this rule only. These are read-aloud sentences, not free conversation; that limit is stated with any result.

Truth. Vijay labels every clip blind (no scores, no text, no model output): Confident / Struggling / In between / Cannot tell, and "Should a tutor slow down or give a hint here?" yes or no. Labels are committed with a hash before any clip is sent to Hume. The experts' fluency mean is reported next to his label as an outside check.

Questions (fixed now; context line "A language learner speaking English to a tutor app."):
1. confident, score: "How confident does the speaker sound?" [Not at all, 2, 3, 4, Extremely]
2. hesitant, yes-no: "Does the speaker sound hesitant?"
3. struggling, yes-no: "Does the speaker sound like they are struggling to get the words out?"
4. guessing, yes-no: "Does the speaker sound unsure, as if guessing?"
5. pauses, yes-no: "Are there long pauses inside the sentence?"
6. pace, choice: "Is the speaking rate slow, moderate or fast?" [Slow / Moderate / Fast]
7. frustrated, yes-no: "Does the speaker sound frustrated?" (exploratory only: Hume's terms bar inferring emotion in an educational setting, so this answer is looked at privately and is not part of the rule or of anything pitched)

Scores compared, fixed now, nothing fitted on these clips:
- Hume = the mean of P(hesitant), P(struggling) and (1 minus confident mean divided by 4).
- Transcript, words only = Claude Haiku reading the Scribe transcript, asked for the chance the learner is struggling.
- Transcript with timings = the same model given each word's start time plus four numbers worked out from the timings (words per second, longest gap between words, share of the clip that is gaps, count of fillers and repeated words).
- Reported alone as well, as plain baselines: longest gap, words per second.

Pass, stated now: at least 30 clips labelled Confident or Struggling with at least 10 in each; Hume ranks Struggling above Confident with AUC of 0.80 or more AND at least 0.10 above the words-only transcript. The harder line, reported separately: is Hume at least 0.05 above the transcript with timings? If not, the honest reading is "a transcript with timings does this as well". Fail: Hume AUC under 0.70 or not above the words-only transcript. Between: not decided.

### Step 9 outcome, 21 December 2026

Vijay labelled all 60 clips blind (25 confident, 27 struggling, 5 in between, 3 cannot tell; median 6.7 s per clip); labels committed with their hash (3b472a5) before any clip went to Hume. Hume cost $0.02.
- Stated pass line: PASS. Hume 0.913 [0.816, 0.978]; transcript words only 0.754; difference +0.159 [0.044, 0.283].
- Harder line: NOT met. Transcript with timings 0.893; words per second alone 0.904; longest gap 0.885. Hume minus timed transcript +0.020 [-0.032, 0.068]. A transcript with timings does this as well.
- Outside check: the experts' fluency mean alone ranks his Struggling label at 0.930, and Hume's score tracks expert fluency at Spearman -0.88. "Struggling" here is mostly low proficiency, which a scoring system already knows.
- Exploratory, after the fact, 15 clips only: inside the middle band, where all experts gave 6.0, Hume did not separate his confident from his struggling clips (0.40); nor did the timed transcript (0.41).
Decision: not a main use case. Speed and pauses carry the signal, the buyer already measures them on the phone for free, and a retry count or an accuracy score already triggers the hint.

## Step 10, 21 December 2026: the same harder comparison for the caller hand-off result (written before it is run)

Step 9 showed that a transcript with word timings can match the model when the signal is pace and pauses. The hand-off result compared Hume with a words-only transcript judge, re-ask counts and loudness, never with timings. Check it on the same held-out turns and with the same truth and bootstrap as the reported upset-turn ranking (Hume 0.957, transcript 0.837): add (a) the transcript judge given each word's start time plus words per second, longest gap, gap share and filler count, and (b) words per second and longest gap alone. Also report all of them against Vijay's 120 blind labels. No threshold or rule changes. If the timed transcript comes within 0.05 of Hume, the hand-off claim is restated as "a transcript with timings does this as well" and the use case is reconsidered.

### Step 10 outcome, 21 December 2026

Run on the same 1,226 held-out turns (78 upset, 1,148 neutral, 174 calls); the check step reproduced 0.957 and 0.837 and their intervals exactly before anything new was scored. No Hume call.
- Upset-turn ranking: Hume 0.957 [0.909, 0.985]; transcript judge with word timings 0.820 [0.743, 0.883]; words-only judge 0.837; words per second 0.700 (slower = upset; 0.300 the other way); longest gap 0.564; clip length 0.589; loudness 0.879. Hume minus timed judge +0.137 [+0.073, +0.193].
- Against Vijay's 120 blind labels (hand-off yes or no): Hume 0.949; timed judge 0.797; words-only 0.747; loudness 0.825; pace and gap between 0.44 and 0.57. Hume minus timed judge +0.152 [+0.075, +0.243].
- The timed judge is NOT within 0.05 of Hume. Unlike the tutor case, timings do not carry this signal; the hand-off claim stands as stated.
Limits: 403 of 1,666 turns have fewer than two words, so timing features are thin on short turns (that is the nature of these calls); the metrics against the 120 labels were chosen at this step, not earlier; loudness remains the closest non-voice-model baseline.

## Decision, 21 December 2026: the main use case changes to a live language tutor (Vijay's decision)

After Steps 9 and 10 Vijay chose the language-tutor case as the main use case, knowing that the 60-clip probe did not beat a transcript with timings and that the hand-off result did. The hand-off study stays in the record and is used as the contrast case. Rule for the submission: questions and wording stay on delivery (halting, hard to understand, pace); no question about a learner's feelings is part of any rule or pitch (Hume terms 4.2(m)).

## Step 11, 21 December 2026: is the model better than timings on the large held-out set? (written before anything is run; no Hume call)

Step 9 used 60 clips taken from the extremes, where speed alone is enough. The first study already holds Hume answers for 400 development clips and 1,090 held-out clips (61 held-out speakers) with five experts' scores, and script-free answers for 400 development and 300 held-out clips. Its report compared Hume with words per second (measured from the audio) but never with a transcript that has timings or with a model fitted on timing features. Do that now.

Truth, as fixed in Step 2: "good" = at least 3 of 5 experts scored accuracy 7 or more (primary); fluency 8 or more (secondary).

Scores:
- Hume, scripted: share finding it easy, as in the Step 2 report (1,090 clips). Hume, no script: the stored script-free share (300 clips).
- Timing model: a logistic regression fitted on the 400 development clips only, on words per second, longest gap, gap share, number of fillers and repeats (all from a Scribe transcript with word timings), clip length, and the stored audio measures (pause share, number of pauses). Scripted setting adds the transcript's word error rate against the script.
- Transcript judges (Claude Haiku): words only; words with timings and the timing numbers. Scripted setting: the judge is also given the script.
- Hume model: the same kind of regression on Hume's stored answers. Combined model: timing features plus Hume's answers. Both fitted on development clips only.
- Plain baselines as before: words per second, word error rate.

Reported: AUC of each on the held-out clips for both truths, speaker-clustered bootstrap (2,000); differences Hume minus timing model, Hume minus timed judge, and combined model minus timing model; the same inside the middle third of clips by words per second (matched pace).

Stated now. The tutor case can claim "hears what timings do not" only if, on the primary truth in the scripted setting, Hume's share is at least 0.05 above the fitted timing model AND the combined model is above the timing model with an interval clear of zero. If only the second holds: "adds to timings". If neither: "a transcript with timings does this as well", and the pitch may claim only the plain-transcript comparison. The no-script setting is reported the same way; 300 clips can show only a large difference.

### Step 11 outcome, 21 December 2026

The check step reproduced the six Step 2 numbers before anything new was computed; models were fitted on the 400 development clips only; no Hume call.
- Scripted setting (1,090 held-out clips, accuracy truth): Hume share 0.962; timing model 0.938; combined 0.959; timed judge with script 0.879. Hume minus timing model +0.023 [+0.008, +0.043]; combined minus timing +0.021 [+0.008, +0.037]. Reading by the stated rule: "adds to timings".
- No-script setting (300 held-out clips): Hume share 0.959; timing model 0.900; combined 0.956; timed judge 0.867. Hume minus timing model +0.059 [+0.024, +0.100]; combined minus timing +0.056 [+0.024, +0.092]. Reading: "hears what timings do not".
- Matched pace (388 clips, scripted): Hume minus timing model +0.031 [-0.009, +0.076], not clear of zero.
- Fluency truth: Hume 0.962 scripted, 0.974 no script; timing model 0.938 and 0.918.
Not specified in advance and chosen at run time: the regression's penalty (L2, C = 1), and "at least 0.05" read as the point estimate. The no-script timing model has no word error rate because there is no script to compare with; that is the live-call situation and also why timings do worse there.

## Step 12, 21 December 2026: the tutor question set, the rule and its tests (written before any clip is scored with this set)

Vijay will not label more clips. His own labels for this use case are the 60 blind labels of Step 9 (hash committed in 3b472a5). The expert scores carry the large test.

Question set TUTOR_V1 = the first six questions of Step 9, same wording and order, context "A language learner speaking English to a tutor app.": confident (score), hesitant, struggling, guessing, pauses (yes or no), pace (Slow / Moderate / Fast). The seventh Step 9 question ("frustrated") is removed from the product because Hume's terms bar inferring emotion in an educational setting; it was last in the order. No script is given, as in a live call.

Rule, form fixed now: S = the mean of P(hesitant), P(struggling) and (1 minus confident mean divided by 4), the Step 9 score. EASE OFF when S is at or above one line T; otherwise CARRY ON. The kind of help is read from other answers and changes no decision: "slow down" when P(Slow) or P(pauses) is 0.5 or more, otherwise "simpler words or a hint".

Fitting. T is set on the 400 development clips only (the 9 development clips that are among Vijay's 60 are left out), against the Step 2 fluency truth (needs easing = fewer than 3 of 5 experts scored fluency 8 or more), at the cost stated now: carrying on past a learner who needs easing costs 3, a needless ease-off costs 1. Chosen as before: the line whose worst neighbour (0.02 either way) is cheapest. Frozen in tutor_rule.json and committed before any held-out clip or any of the 60 is scored with TUTOR_V1.

Tests after the freeze, all reported whichever way they fall:
1. Large held-out test, 1,090 clips, expert truth (fluency primary here, accuracy secondary): cost per turn of the rule against (a) the Step 11 no-script timing model and (b) the timed transcript judge without script, each with its own line fitted on development clips at the same costs, and against easing off for everyone and for no one; AUC of S against the timing model and the timed judge; speaker-clustered intervals for the differences.
2. Own labels: the 60 clips re-scored with TUTOR_V1. Rule decision against Vijay's "should a tutor slow down or give a hint" answer: agreement, kappa, both kinds of disagreement listed; the same for the timing rule and the timed-judge rule. Mean absolute change of each answer from the seven-question scoring of Step 9 is reported. The 60 were chosen from the extremes and were already seen with seven-question scores in Step 9; T is not touched after that.
Stated now: the rule "beats timings at the decision" only if its held-out cost is below the timing rule's with an interval for the difference clear of zero. Otherwise the report says it does not.

### Step 12 outcome, 21 December 2026

Line fitted on 391 development clips: T = 0.29 (development cost 62, worst neighbour 68); frozen in commit 3287b1d before the held-out clips and the 60 were scored. Hume cost for this step $0.44 (400 + 60 + 1,090 clips, no failures).
- Test 1, 1,090 held-out clips, fluency truth (416 need easing): cost per turn, rule 0.200 [0.136, 0.272]; timing rule 0.272; transcript-with-timings rule 0.403; ease off for everyone 0.618; for no one 1.145. Rule minus timing rule -0.072 [-0.137, -0.012]. Rule: caught 386, missed 30, needless 128. Timing rule: caught 352, missed 64, needless 105. AUC of S 0.953; timing model 0.923; timed judge 0.828; S minus timing +0.030 [0.007, 0.057].
- Accuracy truth (secondary, 265 need easing): rule 0.254, timing rule 0.261, difference -0.006 [-0.053, +0.047]: no difference.
- Test 2, Vijay's 60 blind labels: rule agrees on 48 of 60 (kappa 0.595): both ease off 30, both carry on 18, he says ease off and the rule carries on 1, the rule eases off and he says no 11. Timing rule 44 of 60 (kappa 0.458); transcript-with-timings rule 44 of 60 (kappa 0.459). Removing the seventh question changed no answer (largest mean absolute change 0.0001).
- Reading by the stated rule: the rule beats timings at the decision on the primary truth.
Notes: the rule eases off on 47% of held-out turns, which follows from the 3-to-1 cost and this mixed-level set; the line must be set again on a customer's learners. The 11 needless ease-offs against Vijay's labels are 9 clips the experts scored 6.0 (middle), one low and one high; the timing rule and the transcript rule ease off on 9 of the same 11.

## Audit notes and Step 13, 21 December 2026 (after Step 12; prompted by an independent review of the method)

Corrections to what was written above. None changes a number; each changes what may be claimed.
1. The 1,090 held-out clips were not fresh for Step 12. They had been analysed in Steps 2, 3 and 11, and Step 11's fluency and no-script results were seen before the Step 12 plan was written. Step 12 then made fluency the primary truth where Steps 2 and 11 had used accuracy. The reason was that Vijay's "struggling" labels track the experts' fluency score; it is still a choice made after a look.
2. The 60 own-label clips are a consistency check, not a test of the score. S was defined before they were chosen, but it was computed on these clips and compared with these labels in Step 9, and that result led to choosing the use case. Only the line T was set without them. Nine of the 60 are development clips and were scored with the six-question set before the freeze, which the Step 12 text did not say.
3. The two tests overlap: 25 of the 60 clips are among the 1,090.
4. The transcript judge in Steps 11 and 12 was asked whether the attempt was "easy to understand", which is not the fluency truth it was then scored against.
5. Left out of Step 12 and now added: Azure's pronunciation scorer, the purpose-built system the first study tied with. Its answers for these clips were already stored.
6. The scripts tutor_fit.py, tutor_batch.py and tutor_report.py were committed two minutes after the development scoring and fit had run, not before.

Step 13, written before it is run, no Hume call. Additions, all labelled as made after the audit:
a. Azure rule: a line on (1 minus Azure's pronunciation score divided by 100), fitted on the same 391 development clips by the Step 12 method and costs; cost per turn and AUC on the 1,090 held-out clips with the script given, and on the 300 clips where Azure was run without a script; differences from the Hume rule with speaker-clustered intervals; agreement with Vijay's 60 where Azure answers exist.
b. A transcript judge asked the matching question (the chance that the learner is struggling to get the words out and the tutor should ease off), with word timings and the timing numbers, no script; line fitted on development clips; the same outputs.
c. Sensitivity of "rule cost minus timing-rule cost" to the truth (fluency or accuracy by 3 of 5; experts' mean below 6 or 7 for each) and to the cost ratio (1, 2, 3, 5 to 1), every line and the timing model refitted on development clips for each cell.
Whatever these show goes into the results table beside the Step 12 numbers.

### Step 13 outcome, 21 December 2026 (post-audit additions; no Hume call)

The check step reproduced the Step 12 numbers first. Fluency truth, 3-to-1 cost unless stated.
a. Azure's pronunciation scorer. With the script (1,089 held-out clips with an Azure answer): cost per turn 0.198 against the Hume rule's 0.200 (difference +0.002 [-0.052, +0.058]); AUC 0.951 against 0.953. Without a script (300 clips): 0.157 against 0.193 (+0.037 [-0.043, +0.127]); AUC 0.977 against 0.964 (-0.013 [-0.035, +0.005]). A tie on both measures in both settings. On the 34 of Vijay's 60 clips with an Azure answer, each agrees with him on 24.
b. Transcript judge asked the matching question: cost 0.348, AUC 0.870 (the earlier judge: 0.403 and 0.828). Hume rule minus this judge: -0.148 [-0.202, -0.094] on cost, +0.083 [+0.055, +0.114] on AUC. On the 60 it agrees with Vijay on 38.
c. Sensitivity of "rule cost minus timing-rule cost" over six truth definitions and four cost ratios: the interval is clear of zero in 7 of 24 cells, always in the rule's favour, and in no cell is the rule dearer with a clear interval. The stated cell (fluency by 3 of 5, 3 to 1) is one of the seven; at 1 to 1 and 2 to 1 on that truth it is not clear. AUC of S minus the timing model is clear of zero under 4 of the 6 truths (+0.014 to +0.047).
What may be claimed: the rule beats a language model reading the transcript, with or without timings and with the matching question; it ranks learners somewhat better than a pauses-and-speed model, and decides better than it only under the stated truth and at cost ratios of 3 to 1 or more; it matches a purpose-built pronunciation scorer and does not beat it.

### Corrections to wording, 21 December 2026 (from the independent numbers check; no result changes)

- Step 12 Notes said the other two rules eased off on 9 of the 11 clips where the Hume rule eased off and Vijay did not. The count is 10 of 11 for the pauses-and-speed rule (all but duo012) and 10 of 11 for the transcript rule (all but duo037).
- The win clip (duo050) was also eased off by the pauses-and-speed rule; only the transcript rule carried on.
- 36 of the 60 clips had been sent to the model in earlier steps under other question sets. Vijay had seen no output for any of them when he labelled.
- "Ease off unless the experts scored the clip in the high band" agrees with Vijay on 49 of 60, one more than the rule.
- Demo material: `src/tutor_demo_pair.py` scored three more development clips (speaker 0700) with the six questions so the app can show two learners reading one sentence. Used for display only; no number in any table comes from them.
- Step 8 outcome said 9 of the 11 clips from the "hostile" source videos were heard as joking. Recount on 21 December: 12 of the 21 labelled clips come from those videos (group B), and 9 of the 12 were heard as joking (2 ordinary talk, 1 cannot tell). The other counts stand.
- Step 8 said the voice-chat audio is not served by the app. Changed on 21 December at Vijay's decision: three excerpts of about 7 seconds each (clips vc014, vc021, vc001) are played on the Other use cases screen to show why he could not label them. They are served only to signed-in visitors, are not in the repository, and are credited with links to the source videos. No model was run on them.
