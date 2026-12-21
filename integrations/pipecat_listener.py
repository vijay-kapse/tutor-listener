"""Pipecat drop-in: a FrameProcessor that listens to each caller turn and tells the agent how the caller sounds.

Built against pipecat-ai 1.19.0. Place it directly AFTER the user context aggregator and BEFORE the LLM,
because in Pipecat 1.x the user aggregator is what detects the turn and emits UserStartedSpeakingFrame /
UserStoppedSpeakingFrame (broadcast both ways) and then the LLMContextFrame that starts the reply. This
processor sees the raw InputAudioRawFrames pass through (the aggregator forwards them), buffers the audio
between the two turn frames, judges it in the background, and holds only the LLMContextFrame (never audio, never
system frames) until the answer arrives or the timeout runs out.

Example, not run:

    from pipecat_listener import HumeListenerProcessor
    listener = HumeListenerProcessor(on_handoff=transfer_to_person)      # async def (decision, summary_context)
    pipeline = Pipeline([
        transport.input(), stt,
        context_aggregator.user(),
        listener,                       # <- here: after the user aggregator, before the LLM
        llm, tts, transport.output(),
        context_aggregator.assistant(),
    ])
    # in on_handoff: await task.queue_frame(EndFrame()) or call your telephony transfer once the agent has spoken

The note is added as a "developer" message to the context the LLM sees for that one reply (a copy; the stored
history is not changed unless persist_note=True), the same way the aggregator builds its provisional context.
"""
from __future__ import annotations

import asyncio
import logging
from collections import deque
from typing import Awaitable, Callable, Optional

from pipecat.frames.frames import (
    CancelFrame,
    EndFrame,
    InputAudioRawFrame,
    LLMContextFrame,
    UserStartedSpeakingFrame,
    UserStoppedSpeakingFrame,
)
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor

from listener_core import Decision, TurnJudge

log = logging.getLogger("hume_listener")
PREROLL_SECONDS = 0.5   # audio kept from before the turn-start frame (the start frame arrives after the VAD delay)


def _mono_bytes(frame: InputAudioRawFrame) -> bytes:
    if frame.num_channels == 1:
        return frame.audio
    from array import array
    a = array("h")
    a.frombytes(frame.audio)
    return a[:: frame.num_channels].tobytes()   # first channel


class HumeListenerProcessor(FrameProcessor):
    def __init__(self, judge: Optional[TurnJudge] = None,
                 on_handoff: Optional[Callable[[Decision, dict], Awaitable[None]]] = None,
                 reasked: Optional[Callable[[], bool]] = None, persist_note: bool = False, **kwargs):
        super().__init__(**kwargs)
        self.judge = judge or TurnJudge()
        self._on_handoff = on_handoff
        self._reasked = reasked or (lambda: False)
        self._persist = persist_note
        self._in_turn = False
        self._turn_audio: list[bytes] = []
        self._preroll: deque = deque()
        self._preroll_bytes = 0
        self._rate = 16000
        self._task: Optional[asyncio.Task] = None
        self._handed = False

    # -- audio buffering -------------------------------------------------
    def _add_audio(self, frame: InputAudioRawFrame):
        self._rate = frame.sample_rate
        data = _mono_bytes(frame)
        if self._in_turn:
            self._turn_audio.append(data)
            return
        self._preroll.append(data)
        self._preroll_bytes += len(data)
        cap = int(PREROLL_SECONDS * self._rate) * 2
        while self._preroll_bytes - len(self._preroll[0]) >= cap:
            self._preroll_bytes -= len(self._preroll.popleft())

    def _start_judging(self):
        pcm = b"".join(self._turn_audio)
        self._turn_audio = []
        try:
            reasked = bool(self._reasked())
        except Exception:
            reasked = False
        self._task = self.create_task(self._judge(pcm, self._rate, reasked), name="hume-listener-judge")

    async def _judge(self, pcm: bytes, rate: int, reasked: bool) -> Optional[Decision]:
        try:
            return await self.judge.judge(pcm, rate, reasked)
        except Exception as e:   # the judge already fails safe; this is a second belt
            log.warning("listener: judge failed (%s)", e)
            return None

    # -- frames ----------------------------------------------------------
    async def process_frame(self, frame, direction: FrameDirection):
        await super().process_frame(frame, direction)
        if direction == FrameDirection.DOWNSTREAM:
            if isinstance(frame, InputAudioRawFrame):
                self._add_audio(frame)
            elif isinstance(frame, UserStartedSpeakingFrame):
                if not self._in_turn:
                    self._in_turn = True
                    self._turn_audio = list(self._preroll)
                    self._preroll.clear()
                    self._preroll_bytes = 0
                    self._task = None
            elif isinstance(frame, UserStoppedSpeakingFrame):
                if self._in_turn:
                    self._in_turn = False
                    self._start_judging()
            elif isinstance(frame, (CancelFrame, EndFrame)):
                if self._task and not self._task.done():
                    self._task.cancel()
                await self.judge.client.aclose()
            elif isinstance(frame, LLMContextFrame) and not frame.speculation:
                frame = await self._before_reply(frame)
        await self.push_frame(frame, direction)

    async def _before_reply(self, frame: LLMContextFrame) -> LLMContextFrame:
        """The reply is about to start: wait (bounded) for this turn's judgement, then add the note."""
        if self._task is None and self._in_turn and self._turn_audio:
            self._in_turn = False            # the reply was triggered before the stop frame: judge what we have
            self._start_judging()
        task, self._task = self._task, None
        if task is None:
            return frame                     # not a new caller turn (e.g. a tool result re-run)
        try:
            decision = await asyncio.wait_for(asyncio.shield(task), timeout=self.judge.client.timeout + 0.25)
        except Exception:
            decision = None                  # timeout: the reply goes ahead without a note
        if decision is None:
            return frame
        if decision.action == "handoff" and not self._handed:
            self._handed = True
            await self._handoff(decision, frame.context)
        note = decision.agent_note
        if not note:
            return frame
        message = {"role": "developer", "content": note}
        if self._persist:
            frame.context.add_message(message)
            return frame
        ctx = LLMContext(messages=[*frame.context.messages, message], tools=frame.context.tools,
                         tool_choice=frame.context.tool_choice)
        return LLMContextFrame(context=ctx)

    async def _handoff(self, decision: Decision, context: LLMContext):
        await self.broadcast_interruption()   # stop whatever the bot is saying or doing; the reply then starts fresh
        if self._on_handoff:
            summary = {"turn": self.judge.turn, "why": decision.why, "priority": decision.priority,
                       "messages": list(context.get_messages())}
            try:
                await self._on_handoff(decision, summary)
            except Exception as e:
                log.warning("listener: on_handoff failed (%s)", e)
