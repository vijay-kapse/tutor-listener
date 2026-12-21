"""Hand-off rule on top of Hume's official LiveKit integration (livekit-agents[hume], built against 1.9.6).

The official pieces do the listening: livekit.plugins.hume.DecisionModel asks the Audio Decision API, and the
AudioDecisions helper from Hume's example repository (HumeAI/hume-audio-decisions-livekit-example, audio_decisions.py,
which Hume says to copy into your own agent) keeps the last seconds of caller audio, cuts a clip when the caller stops,
and lets the reply wait up to wait_limit (2 s) in on_user_turn_completed. This file adds what they do not have:
the frozen hand-off rule, the line told to the agent, and the hand-off callback.

    livekit_decisions()      the ten CALLER_V2 questions as llm.Probability / llm.Choice / llm.Score, generated from
                             src/caller.py
    signals_from_results()   DecisionResponse.results as the signal dict the rule reads
    HandoffListener          a mixin for the Agent subclass that already uses AudioDecisions

Example, not run:

    class Support(HandoffListener, Agent):                          # the mixin goes first
        def __init__(self, audio_decisions):                        # AudioDecisions(session, livekit_decisions())
            super().__init__(instructions="You are a helpful phone agent.")
            self.hand_off_on(audio_decisions, on_handoff=sip_transfer(lkapi, room, caller_id, "tel:+15550100"))
    # AgentSession(..., turn_handling=TurnHandlingOptions(preemptive_generation={"enabled": False}))  as Hume says

The helper returns its reading as a string, so the structured answers are taken from a thin wrapper around the
helper's DecisionModel (one private attribute of the helper, `_model`, is wrapped; nothing else is touched).

What the official integration does not expose, and what is done about it:
  * decisions cannot carry the yes/no criteria: llm.Probability has only a prompt. CALLER_V2's `to_system` question
    has "true"/"false" criteria, so on LiveKit that question is sent without them (a test pins this difference).
  * the request context: AudioDecisions sends none (the rule was set with a fixed context line).
  * Scores arrive at full precision with their per-level probabilities (ScoreResult.probabilities); the rule only
    needs the mean (`value`, the expected level index, 0 to 4), so that is what is used.
"""
from __future__ import annotations

import asyncio
import inspect
import logging
from typing import Awaitable, Callable, Optional

from livekit.agents import llm

from rule_step import Decision, RuleStepper, QUESTIONS

log = logging.getLogger("hume_listener")
NO_READING = "(no reading)"     # what the official helper returns for a missing answer


def livekit_decisions(questions=QUESTIONS) -> dict:
    """CALLER_V2 (or any question dict in the same format) as {name: llm.Decision}, same names and order."""
    out = {}
    for name, q in questions.items():
        kind = q["type"]
        if kind == "noul":
            out[name] = llm.Probability(q["instructions"])
        elif kind == "choice":
            out[name] = llm.Choice(q["instructions"], options={c["name"]: c.get("description", "") for c in q["criteria"]})
        else:
            out[name] = llm.Score(q["instructions"], levels=list(q["criteria"]))
    return out


def signals_from_results(results) -> Optional[dict]:
    """The signals the rule reads, from DecisionResponse.results; None when the two required answers are missing."""
    if not results:
        return None
    sig: dict = {}
    for name, r in results.items():
        if isinstance(r, llm.ProbabilityResult):
            sig[name] = float(r.value)
        elif isinstance(r, llm.ScoreResult):
            sig[name] = float(r.value)
            sig[name + "_probs"] = [float(r.probabilities.get(i, 0.0)) for i in range(len(r.levels))]
        elif isinstance(r, llm.ChoiceResult) and r.probabilities:
            sig[name] = {k: float(v) for k, v in r.probabilities.items()}
    return sig if "to_system" in sig and "upset" in sig else None


class _Recorder:
    """Wraps the helper's DecisionModel so the structured results of the newest finished request are kept."""

    def __init__(self, inner, owner):
        self._inner, self._owner = inner, owner

    async def evaluate(self, **kwargs):
        response = await self._inner.evaluate(**kwargs)
        self._owner._hl_results = response.results
        return response

    def __getattr__(self, name):
        return getattr(self._inner, name)


class HandoffListener:
    def hand_off_on(self, audio_decisions, on_handoff: Optional[Callable[[Decision, dict], Awaitable[None]]] = None,
                    reasked: Optional[Callable[[], bool]] = None, stepper: Optional[RuleStepper] = None,
                    show_reading: bool = False, note_role: str = "developer"):
        """`audio_decisions` is the official AudioDecisions helper, built with livekit_decisions()."""
        self._hl_ad = audio_decisions
        self._hl_results = None
        audio_decisions._model = _Recorder(audio_decisions._model, self)
        self._hl_stepper = stepper or RuleStepper()
        self._hl_on_handoff = on_handoff
        self._hl_reasked = reasked or (lambda: False)
        self._hl_show = show_reading
        self._hl_role = note_role
        self._hl_handed = False

    async def stt_node(self, audio, model_settings):
        events = super().stt_node(self._hl_ad.listen(audio), model_settings)    # Hume's documented wiring
        if inspect.isawaitable(events):
            events = await events
        if events is None:
            return
        async for ev in events:
            yield ev

    async def on_user_turn_completed(self, turn_ctx, new_message) -> None:
        reading, sig = NO_READING, None
        try:
            reading = await self._hl_ad.reading()       # waits for the request, at most Hume's own wait limit
            results, self._hl_results = self._hl_results, None
            if reading != NO_READING:
                sig = signals_from_results(results)
        except Exception as e:                          # never let the rule break the call
            log.warning("listener: could not read the answers (%s)", e)
        try:
            await self._apply(turn_ctx, sig)
        except Exception as e:
            log.warning("listener: rule step failed (%s)", e)
        if self._hl_show:
            new_message.content = [f"{reading} {new_message.text_content}"]
        await super().on_user_turn_completed(turn_ctx, new_message)

    async def _apply(self, turn_ctx, sig):
        try:
            reasked = bool(self._hl_reasked())
        except Exception:
            reasked = False
        d = self._hl_stepper.step(sig, reasked, why_unscored="no reading from Hume within the wait limit")
        if d.action == "handoff" and not self._hl_handed:
            self._hl_handed = True
            if self._hl_on_handoff:
                summary = {"turn": self._hl_stepper.turn, "why": d.why, "priority": d.priority,
                           "messages": [m.model_dump() if hasattr(m, "model_dump") else m for m in turn_ctx.items]}
                try:
                    await self._hl_on_handoff(d, summary)
                except Exception as e:
                    log.warning("listener: on_handoff failed (%s)", e)
        if d.agent_note:
            turn_ctx.add_message(role=self._hl_role, content=d.agent_note)


def sip_transfer(lkapi, room_name: str, participant_identity: str, transfer_to: str, delay_s: float = 6.0):
    """Build an on_handoff callback that cold-transfers the caller's SIP call with LiveKit's SIP transfer API
    (docs.livekit.io/telephony/features/transfers/cold). The transfer runs `delay_s` seconds later in the
    background, so the agent has time to say the handoff line first; set delay_s=0 to transfer at once."""
    from livekit import api

    async def _later():
        await asyncio.sleep(delay_s)
        await lkapi.sip.transfer_sip_participant(api.TransferSIPParticipantRequest(
            participant_identity=participant_identity, room_name=room_name, transfer_to=transfer_to,
            play_dialtone=False))

    async def on_handoff(decision: Decision, summary: dict) -> None:
        task = asyncio.get_running_loop().create_task(_later())
        task.add_done_callback(lambda t: t.cancelled() or (t.exception() and log.warning("transfer failed: %s", t.exception())))

    return on_handoff
