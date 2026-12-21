# Listener drop-ins for Pipecat and LiveKit Agents

What it does. On each caller turn it sends that turn's audio to the Hume Audio Decision API, applies the frozen rule from the repository (src/caller_rule.py and caller_rule.json, imported unchanged), and puts one line into the agent's context before its next reply. On a handoff it also calls your function on_handoff(decision, summary_context), once per call. listener_core.py holds the shared part (client and per-call state); pipecat_listener.py and livekit_listener.py are thin adapters.

Three lines to add to an existing agent.
Pipecat: listener = HumeListenerProcessor(on_handoff=my_transfer)
Pipecat: put listener in the pipeline right after context_aggregator.user() and before the LLM.
LiveKit: make your class class Support(HumeListenerMixin, Agent) and call self.listen(on_handoff=my_transfer) in its __init__.
Both: set HUME_API_KEY in the environment (the only place the key is read). Each file has a short example in its header, marked as not run.

Fail-safe behaviour. Any timeout, HTTP error, missing key, bad response or exception means no signals for that turn: nothing is injected, the call carries on, nothing is raised into the pipeline, and the rule state is untouched. Turns under 1 second are never sent; turns over 5 minutes are cut to their last 5 minutes. Pipecat holds only the frame that starts the reply (never audio) and waits at most the client timeout plus a quarter second. LiveKit waits the same inside on_user_turn_completed. On handoff, Pipecat also broadcasts an interruption to stop the bot's current speech or task before the reply; in LiveKit the helper sip_transfer(...) transfers the SIP call a few seconds later so the agent can say its line first.

Latency budget. A design budget, not a measured result: the client timeout is 1.5 seconds by default, so the longest a reply can be delayed by the listener is that timeout plus 0.25 seconds. Set a smaller timeout if your reply budget is tighter; a late answer is simply dropped.

Wording rule. The note tells the agent how the caller sounds. The agent must not tell the caller what they feel. The note texts live only in src/caller_rule.py; this code and its tests read them from there.

Not tested. No live call was placed and no real Hume request was made: tests send real HTTP to a local stand-in server that returns canned answers in the real response shape, and run frames through a real in-process Pipecat pipeline. LiveKit is tested by driving the Agent hooks directly, with a stand-in for the default STT node, not inside a running AgentSession (so preemptive generation, realtime models and a real SIP transfer are unchecked). Which turns count as "re-asked" is up to your agent (pass reasked=callable). Built and tested against pipecat-ai 1.19.0, livekit-agents 1.9.6, aiohttp 3.14.5, Python 3.12. Run: python -m pytest in this folder.
