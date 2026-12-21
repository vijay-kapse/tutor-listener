"""LiveKit Agents drop-in: a mixin for an Agent subclass that listens to each caller turn.

Built against livekit-agents 1.9.6. Two documented Agent hooks are used:
  * stt_node (docs.livekit.io/agents/build/nodes): wrap the incoming audio frames, copy them into a buffer,
    pass them on unchanged to the default STT node.
  * on_user_turn_completed (same page): "called when the user's turn has ended, before the agent's reply".
    Here the buffered turn audio is judged and the note is added to turn_ctx for this reply only.
The note is not stored in the agent's saved chat history (the docs say messages added to turn_ctx are not
persisted beyond the turn). The reply waits for the judgement, so the wait is capped by the client timeout.

Example, not run:

    from livekit.agents import Agent
    from livekit_listener import HumeListenerMixin, sip_transfer

    class Support(HumeListenerMixin, Agent):                       # 1. add the mixin first
        def __init__(self):
            super().__init__(instructions="You are a helpful phone agent.")
            self.listen(on_handoff=sip_transfer(lkapi, room_name, caller_identity, "tel:+15550100"))  # 2.
    # 3. HUME_API_KEY in the environment. Nothing else changes; if you already override stt_node or
    #    on_user_turn_completed, call super() in them.
"""
from __future__ import annotations

import asyncio
import inspect
import logging
from collections import deque
from typing import Awaitable, Callable, Optional

from livekit.agents import stt

from listener_core import Decision, TurnJudge

log = logging.getLogger("hume_listener")
PREROLL_SECONDS = 1.0     # on the first start-of-speech event of a turn, keep this much audio before it
MAX_BUFFER_SECONDS = 300  # the API takes at most 5 minutes


class HumeListenerMixin:
    def listen(self, judge: Optional[TurnJudge] = None,
               on_handoff: Optional[Callable[[Decision, dict], Awaitable[None]]] = None,
               reasked: Optional[Callable[[], bool]] = None, note_role: str = "developer"):
        self._hl_judge = judge or TurnJudge()
        self._hl_on_handoff = on_handoff
        self._hl_reasked = reasked or (lambda: False)
        self._hl_role = note_role
        self._hl_buf: deque = deque()
        self._hl_bytes = 0
        self._hl_rate = 16000
        self._hl_started = False     # a start-of-speech event was seen for the turn in progress
        self._hl_handed = False

    # -- audio tap -------------------------------------------------------
    def _hl_add(self, frame) -> None:
        data = bytes(frame.data)
        if frame.num_channels > 1:
            from array import array
            a = array("h")
            a.frombytes(data)
            data = a[:: frame.num_channels].tobytes()
        self._hl_rate = frame.sample_rate
        self._hl_buf.append(data)
        self._hl_bytes += len(data)
        cap = int(MAX_BUFFER_SECONDS * self._hl_rate) * 2
        while self._hl_bytes > cap and len(self._hl_buf) > 1:
            self._hl_bytes -= len(self._hl_buf.popleft())

    def _hl_trim_to_preroll(self) -> None:
        cap = int(PREROLL_SECONDS * self._hl_rate) * 2
        while len(self._hl_buf) > 1 and self._hl_bytes - len(self._hl_buf[0]) >= cap:
            self._hl_bytes -= len(self._hl_buf.popleft())

    async def stt_node(self, audio, model_settings):
        if not hasattr(self, "_hl_judge"):
            self.listen()

        async def tap():
            async for frame in audio:
                try:
                    self._hl_add(frame)
                except Exception as e:
                    log.warning("listener: could not buffer a frame (%s)", e)
                yield frame

        events = super().stt_node(tap(), model_settings)
        if inspect.isawaitable(events):
            events = await events
        if events is None:
            return
        async for ev in events:
            if isinstance(ev, stt.SpeechEvent) and ev.type == stt.SpeechEventType.START_OF_SPEECH and not self._hl_started:
                self._hl_started = True
                self._hl_trim_to_preroll()
            yield ev

    # -- the turn hook ---------------------------------------------------
    async def on_user_turn_completed(self, turn_ctx, new_message) -> None:
        if not hasattr(self, "_hl_judge"):
            self.listen()
        pcm = b"".join(self._hl_buf)
        rate = self._hl_rate
        self._hl_buf.clear()
        self._hl_bytes = 0
        self._hl_started = False
        decision = None
        try:
            try:
                reasked = bool(self._hl_reasked())
            except Exception:
                reasked = False
            decision = await asyncio.wait_for(self._hl_judge.judge(pcm, rate, reasked),
                                              timeout=self._hl_judge.client.timeout + 0.25)
        except Exception as e:     # timeout or anything else: the reply goes ahead without a note
            log.warning("listener: no decision for this turn (%s)", e)
        if decision is not None:
            if decision.action == "handoff" and not self._hl_handed:
                self._hl_handed = True
                if self._hl_on_handoff:
                    summary = {"turn": self._hl_judge.turn, "why": decision.why, "priority": decision.priority,
                               "messages": [m.model_dump() if hasattr(m, "model_dump") else m
                                            for m in turn_ctx.items]}
                    try:
                        await self._hl_on_handoff(decision, summary)
                    except Exception as e:
                        log.warning("listener: on_handoff failed (%s)", e)
            if decision.agent_note:
                turn_ctx.add_message(role=self._hl_role, content=decision.agent_note)
        await super().on_user_turn_completed(turn_ctx, new_message)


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
