# Listener check: when should an AI phone agent hand the caller to a person?

DRAFT for Vijay to rewrite in his own words. No performance numbers appear in this file on purpose: Hume's terms do not allow publishing them. The numbers are in the private email and inside the access-coded app.

## The buyer and the decision

Buyer: the head of customer care technology at a company whose AI voice agent answers a large share of its customer calls. The pitch in the video is addressed to T-Mobile, using only what has been published about it. Nothing here was tested on T-Mobile calls and there is no relationship.

Decision, on every caller turn: keep the caller with the AI agent, watch, or hand to a person now. After the call: which calls a person should listen to.

Why it costs money: a hand-off to a person costs several times what a contained call costs, and a caller who is kept while losing patience, or while frightened, is the one who leaves or complains.

Why a transcript cannot make it: the phone system's log knows when the system is failing (how many times it re-asked). It does not know whether the caller minds. A caller can say "No." calmly or furiously, and the transcript is the same word.

## What was built

- Ten plain questions asked of each caller turn through Hume's Audio Decision API in one request (`src/caller.py`). One line on why each is there is shown beside it in the app.
- One rule with two routes (`src/caller_rule.py`, thresholds in `caller_rule.json`):
  - Sounds upset: hand off when the caller sounds upset now, or sounds irritated on two scored turns running, or sounds irritated after many re-asks. Calm callers stay with the agent however many times the system has re-asked.
  - Sounds frightened or tearful: hand off with priority.
- Each decision also carries the one line the AI agent would be told before its next reply.
- A standalone web app (`web/`) with three views: Upload & ask, Calls to review (ranked by the rule, with the signals behind each rank), and Agreement (the model against my own labels, disagreements first).

## How it was tested

- Real calls: 260 calls made by the public to an automated bus information line in 2006, where listeners had tagged every caller turn. Calls were split in two by a hash of the call id. Questions, thresholds and the rule were set on one part and frozen before the other part was scored.
- Comparisons on the same turns: the system's own re-ask counter, a language model reading a modern transcript, and loudness.
- My own labels: 120 held-out turns, labelled by listening, before those turns were sent to the model.
- The frightened-or-tearful route was tested on acted recordings (CREMA-D), with false alarms measured on the real calls, because no public recordings of real distressed callers exist. The app says so wherever that route appears.
- Each step was written down before it was run, including what would count against the claim: `PREREG.md`.

## What it does not do

- It says how a caller sounds, never what the caller feels, and never that a call is an emergency.
- It never scores the person who takes over the call.
- Turns shorter than one second cannot be scored.
- The real calls are old, narrow-band, and from one phone line. Thresholds would need to be set again on a customer's own calls.

## Run it

```
cd web
HUME_API_KEY=... SESSION_SECRET=... APP_CODE=... node dev.mjs
```

The call recordings are Carnegie Mellon University's Let's Go data (licence text travels with the audio). The listeners' tags are research-only and are not in this repository. Acted recordings are CREMA-D, used under the Open Database License.

## Time

The brief says one to two hours. The first working version took [N] hours. The rest went into labels, held-out checks and the second route.
