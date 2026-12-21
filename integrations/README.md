# Hand off before they ask, and keep the callers who are fine

A cookbook for adding a hand-off rule to a voice agent that already uses Hume's official Audio Decisions integration for Pipecat or LiveKit Agents.

## What the official integration gives you

The official integrations listen. On Pipecat, pipecat-ai[hume] gives you HumeAudioClassifier, PerceptionSource and PerceptionReader: the reader sits between the speech-to-text service and the user aggregator, cuts a clip of the caller's speech each time they stop, asks the questions you configure, and attaches the answers to the caller's transcription, waiting at most the source timeout (2 seconds by default) before the turn goes on without them. On LiveKit, livekit-agents[hume] gives you hume.DecisionModel, and Hume's example repository gives you the AudioDecisions helper (a file Hume tells you to copy into your agent) that cuts the clips and lets the reply wait up to its wait limit (2 seconds by default). Neither decides anything: the answers become numbers in front of the model, and thresholds are left to you. Neither has a hand-off feature, and none of the four cookbooks covers escalation.

## What this adds

1. A rule tested on held-out calls. The frozen rule in src/caller_rule.py and caller_rule.json, imported unchanged: anger, a separate frightened-or-tearful route, per-call memory (two irritated turns running, re-ask count), and a gate for turns with no speech to the system.
2. The line told to the agent. On watch and on hand-off the agent gets one sentence about how the caller sounds and what to do next. The wording rule: the note tells the agent how the caller sounds; the agent must not tell the caller what they feel, and on a hand-off it announces the transfer and does not ask. The texts live only in src/caller_rule.py; this code and its tests read them from there. On a calm turn nothing is added.
3. The hand-off callback. On the first hand-off of a call your function on_handoff(decision, summary_context) is called once, with the reason, the priority flag, what the caller just said and the conversation so far. On Pipecat the bot's current speech or task is also stopped. On LiveKit a helper, sip_transfer, cold-transfers the SIP call a few seconds later so the agent can say its line first.

The ten questions (CALLER_V2) are generated from src/caller.py into PerceptionQuestion objects for Pipecat and llm.Decision objects for LiveKit, not retyped.

## Lines to add to an agent already using the official integration

Pipecat: use hume_source() from pipecat_listener.py as the source in your PerceptionReader, then put HandoffRule(on_handoff=your_function, context=your_llm_context) right after the reader and before the user aggregator. Expressive conversation may stay on or off; the rule does not need it, and if it is off the model sees only the rule's line, not the raw readings.

LiveKit: build AudioDecisions with livekit_decisions() as its decisions, make your agent class inherit HandoffListener before Agent, and call self.hand_off_on(audio_decisions, on_handoff=your_function) in its constructor. Keep Hume's own advice to turn preemptive generation off. Your stt_node and on_user_turn_completed overrides can go; the mixin supplies both and calls the official helper.

The file listener_core.py is a separate, framework-free path with its own small HTTP client, kept for integrations that are neither Pipecat nor LiveKit (the web app is one). It is not the recommended route for these two frameworks.

## If something goes wrong

The official wait is the only wait. If Hume is slow, a request fails, the key is rejected, or the turn is under one second, the official integration passes the turn on without answers after its wait limit. The rule then sees no reading: nothing is added to the agent's context, no hand-off is triggered, and the per-call memory is left exactly as it was, so a missed turn counts as neither calm nor upset. An error in your hand-off function is logged and the reply still goes ahead. Late answers are ignored by the rule.

## Not yet validated

The rule's lines were set on whole caller turns, with a fixed context line ("a caller talking to an automated customer helpline") and the full question wording. Under the official integration the request is different: the reader sends the latest stretch of speech, topped up from earlier speech since the bot last spoke to reach at least 5 seconds, and sets the context itself to the bot's last reply; on LiveKit the helper sends no context and the to_system question loses its yes/no criteria, because llm.Probability has no field for them; on Pipecat the answers reach the rule rounded to two decimals. A threshold holds only for the request it was set on, so the lines must be re-checked under these settings before production.

Re-check done on development calls with the agent's last line as the context (the padding of short turns was not reproduced): the answers moved enough to change a meaningful share of turn decisions and the rule missed upset calls it had caught before. Do not reuse these lines as they are. Set them again on your own calls, scored through the official integration.

## What was and was not tested

Built against pipecat-ai 1.19.0 and livekit-agents 1.9.6 (livekit-plugins-hume 1.9.6), Python 3.12; Pipecat's expressive conversation is alpha and its class names can change, so pin the version. Tests run the real Pipecat reader, classifier conversion and user aggregator with the HTTP client replaced by a fake, and Hume's real AudioDecisions helper (an unchanged copy in tests/vendor) and the real LiveKit plugin against a local stand-in server, all with canned answers in the real response shape. No live call was placed and no real Hume request was made. Not covered: a running LiveKit session, a real SIP transfer, preemptive generation, and any measure of how well the rule works under the official request.
