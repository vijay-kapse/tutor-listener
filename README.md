# Tutor Listener: when should a voice tutor ease off?

Take-home for Hume's Forward Deployed Engineer role. No performance numbers appear in this file on purpose: Hume's terms do not allow publishing them. The numbers are in the email and inside the access-coded app.

## The buyer and the decision

Buyer: the head of product for speaking practice at a language-learning app that runs a live voice tutor. The video pitches it to Duolingo as a stand-in, using only what the company has published. Nothing here was tested on their data.

Decision, after every learner turn: carry on, or ease off. Easing off means the tutor slows down, or switches to simpler words and offers a hint.

Why it costs money: a tutor that pushes on past a learner who is struggling loses that learner for the session, and a learner who stops practising stops paying. A tutor that eases off for a learner who is doing fine makes the lesson drag.

Why a transcript alone cannot make it: the tutor's language model reads the learner's words. A correct sentence said easily and the same sentence forced out one word at a time are the same text. Speech recognition also tidies halting speech into clean words, or turns a weak learner's speech into the wrong words. Word timings carry part of the signal, so I tested against them too (below).

## The six questions

Each learner turn goes to Hume's Audio Decision API once, with no script, as in a live call (`src/tutor.py`).

| Question | Answer options | Why these options |
|---|---|---|
| How confident does the speaker sound? | Not at all, 2, 3, 4, Extremely | How sure a learner sounds is a matter of degree, and the average feeds the score. |
| Does the speaker sound hesitant? | Yes, No | The tutor needs to know whether it is there, nothing finer. |
| Does the speaker sound like they are struggling to get the words out? | Yes, No | This is the decision itself, asked directly. |
| Does the speaker sound unsure, as if guessing? | Yes, No | A correct answer said like a question; shown to the tutor, not part of the rule. |
| Are there long pauses inside the sentence? | Yes, No | Picks the kind of help: slow down. |
| Is the speaking rate slow, moderate or fast? | Slow, Moderate, Fast | Three options because the tutor has three speeds to match. |

The questions ask how the learner sounds. None asks what the learner feels.

## The rule

One score from three answers: the average of P(hesitant), P(struggling) and how far the "confident" answer sits from "Extremely". Ease off when the score is at or above one line; otherwise carry on. When easing off, the help is "slow down" if the learner sounds slow or pauses mid-sentence, and "simpler words or a hint" if not.

The line was set on development clips only, with a miss (carrying on past a learner who needed easing) counted as three times as costly as a needless ease-off. It is in `tutor_rule.json` and was committed before any test clip was scored.

Each decision also carries the one line the tutor's language model is given before its next reply.

## The app

`web/`, five screens: Start (a 60-second tour), **Upload & ask** (every answer's probability for any clip, the decision, the line the tutor is told), **Decision queue** (200 learner turns ranked by the rule, with the signals behind each rank), **Agreement view** (the rule against my own labels, disagreements first, then the large test), and Live call (talk to a tutor that eases off when you sound like you are struggling).

## How it was tested

- Audio: speechocean762, a public set of adult learners of English reading sentences aloud, each scored by five experts.
- Clips were split by speaker. Questions and the line were set on development speakers. Held-out speakers were scored once, after the rule was frozen.
- My own labels: 60 clips, labelled blind by listening, committed with a hash before any of them went to the model.
- Compared on the same clips: a transcript read by a language model, the same transcript with word timings, and a model built only from pauses and speaking speed, which is close to what a learning app can already compute for free.
- Every step was written down before it was run, including what would count against the claim: `PREREG.md`. It also records two use cases I tested and dropped, and an earlier study on phone-agent hand-off that I use as the contrast case in the video.

## What it does not do, and limits

- It judges delivery. It does not infer feelings, and it does not score how native anyone sounds.
- The learners are reading sentences, not holding a conversation. I found no public, licensed recordings of learners in live conversation with ratings.
- Every speaker's first language is Mandarin.
- My 60 labelled clips were drawn from the weakest, middle and strongest readers, so they are easier than a natural mix.
- The corpus is public and may be in the training data of any model compared here.
- The line would need to be set again on a customer's own learners.

## Run it

```
cd web
HUME_API_KEY=... ANTHROPIC_API_KEY=... ELEVENLABS_API_KEY=... SESSION_SECRET=... APP_CODE=... node dev.mjs
```

Learner recordings: speechocean762 (Zhang et al., 2021), CC BY 4.0.

## Time

The brief says one to two hours. This took far longer: [N] hours, most of it on three use cases I tested before this one and on the held-out checks.
