# Tutor Listener: when should a voice tutor ease off?

Take-home for Hume's Forward Deployed Engineer role. No performance numbers appear in this file on purpose: Hume's terms do not allow publishing them. The numbers are in the email and inside the access-coded app.

App: https://listener-check.vercel.app (use the link in the email, which signs you in). Public copy of this repo, with outcome numbers removed: https://github.com/vijay-kapse/tutor-listener. This is the private original, with the full test log and history.

## The buyer and the decision

Buyer: the head of product for speaking practice at a language-learning app that runs a live voice tutor. The buyer is not a named company, and nothing here was tested on any company's data. Where the app names a company, it is as the buyer I had in mind for an idea, and it says so.

Decision, after every learner turn: carry on, or ease off. Easing off means the tutor slows down, or switches to simpler words and offers a hint.

Why it costs money: a tutor that pushes on past a learner who is struggling loses that learner for the session, and a learner who stops practising stops paying. A tutor that eases off for a learner who is doing fine makes the lesson drag.

The tutor is my own use case, which is what the brief asks for. If I were onboarded, the first account I would go after is a different one, a phone carrier's AI customer care, because handing a caller to a person is where the voice beat the transcript by the widest margin in my tests. The app's Other use cases screen makes that case.

Why a transcript alone cannot make it: the tutor's language model reads the learner's words. A correct sentence said easily and the same sentence forced out one word at a time are the same text. Speech recognition also tidies halting speech into clean words, or turns a weak learner's speech into the wrong words. Word timings carry part of the signal, so I tested against them too (below).

## The six questions

Each learner turn goes to Hume's Audio Decision API once, with no script, as in a live call. The questions are in `src/tutor.py` and were fixed before any clip was chosen.

| Question | Answer options | Why these options |
|---|---|---|
| How confident does the speaker sound? | Not at all, 2, 3, 4, Extremely | How sure a learner sounds is a matter of degree, and the average feeds the score. |
| Does the speaker sound hesitant? | Yes, No | The tutor needs to know whether it is there, nothing finer. |
| Does the speaker sound like they are struggling to get the words out? | Yes, No | This is the decision itself, asked directly. |
| Does the speaker sound unsure, as if guessing? | Yes, No | A correct answer said like a question; shown in the app, not part of the rule. |
| Are there long pauses inside the sentence? | Yes, No | Picks the kind of help: slow down. |
| Is the speaking rate slow, moderate or fast? | Slow, Moderate, Fast | Three plain options; "slow" helps pick the kind of help. |

The questions ask how the learner sounds. None asks what the learner feels.

## The rule

One score from three answers: the average of P(hesitant), P(struggling) and how far the "confident" answer sits from "Extremely". Ease off when the score is at or above one line; otherwise carry on. When easing off, the help is "slow down" if the learner sounds slow or pauses mid-sentence, and "simpler words or a hint" if not.

The line was set on development clips only, with a miss (carrying on past a learner who needed easing) counted as three times as costly as a needless ease-off. It is in `tutor_rule.json` and was committed before any test clip was scored with these questions.

Each decision also carries the one line the tutor's language model is given before its next reply.

## The app

`web/`: Start (a demo that plays by itself, then what the listener costs a language app in a year and what it returns), **Upload & ask** (every answer's probability for any clip, the decision, the line the tutor is told, and a box to ask your own question), **Decision queue** (200 learner turns ranked by the rule, with the signals behind each rank), **Agreement view** (the rule against my own labels, disagreements first, then the large test and how far it holds), Live call (talk to a tutor that eases off when you sound like you are struggling), and Other use cases (one walkthrough of the four other ideas I went through, with audio, ending on the account I would go after first).

## How it was tested

- Audio: speechocean762, a public set of adult learners of English reading sentences aloud, each scored by five experts.
- Clips are split by speaker. The line was set on development speakers and frozen. Held-out speakers were then scored with these six questions. The same held-out clips had been used in my earlier analyses with other questions, and I made the experts' fluency score the main truth after one of those looks; `PREREG.md` says where.
- My own labels: 60 clips, labelled blind by listening and committed with a hash before I saw any model output for them. They are a consistency check more than a test: I had compared the score with these labels once before choosing this use case.
- Compared on the same clips: a language model reading the transcript, the same with word timings, a model built from pauses and speaking speed (which an app that already runs speech recognition can compute at no extra cost), and Azure's pronunciation scorer.
- In words, what came out: the rule clearly beats a language model reading the transcript. It ranks learners somewhat better than pauses and speed, and decides better than it only at the truth and cost I stated in advance. It matches the purpose-built pronunciation scorer and does not beat it.
- Every step was written down before it was run, including what would count against the claim: `PREREG.md`. It also holds the corrections an independent review made to my first write-up, two use cases I tested and dropped, and an earlier study on phone-agent hand-off that I use as the contrast case.

## Where I think this model wins

Three properties, each from a test in this repository:
1. One listener can make the call in a few seconds, and the same way twice. Voice-chat moderation failed this: I could not label it myself.
2. The answer is in neither the words nor the timing. For an upset caller on a phone line, adding word timings to the transcript gave nothing and the model was far ahead. For a struggling learner, timings carry most of it and the model adds a small margin.
3. Something can act on the answer within the turn.

My next idea: the model's probability is the share of listeners who would give an answer, and in my first study five experts split far more often when that share sat near one half than when it was high. So a team that pays people to rate speech can buy a second human rating only where the model predicts a split. The buyer is whoever runs data operations for speech annotation or voice-model evaluation.

## What it does not do, and limits

- It judges delivery. It does not infer feelings, and it does not score how native anyone sounds.
- The learners are reading sentences, not holding a conversation. I found no public, licensed recordings of learners in live conversation with ratings.
- Every speaker's first language is Mandarin.
- My 60 labelled clips were drawn in three bands of expert score, and I am the only labeller.
- The corpus is public and may be in the training data of any model compared here.
- The rule eases off often on this mixed-level set. The line would need to be set again on a customer's own learners.

## Run it

```
cd web
HUME_API_KEY=... ANTHROPIC_API_KEY=... ELEVENLABS_API_KEY=... SESSION_SECRET=... APP_CODE=... node dev.mjs
```

Learner recordings: speechocean762 (Zhang et al., 2021), licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Clips are converted to MP3 for the app and otherwise unchanged.

## Time

The brief says one to two hours. This took far longer, most of it on three use cases I tested before this one and on the held-out checks.
