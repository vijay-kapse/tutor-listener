"""Hand-off rule on top of Hume's official Pipecat integration (pipecat-ai[hume], built against 1.19.0).

The official pieces do the listening: HumeAudioClassifier asks the Audio Decision API, PerceptionSource holds the
questions and the wait limit, PerceptionReader (between the STT and the user aggregator) cuts the clips, waits up to
the source timeout (2 s by default, counted from when the caller stopped) and stamps TranscriptionFrame.perception.
This file adds what they do not have: the frozen hand-off rule, the line told to the agent, and the hand-off callback.

    hume_source(...)        the ten CALLER_V2 questions as PerceptionQuestion objects, generated from src/caller.py
    signals_from_perception the answers on a TranscriptionFrame, as the signal dict the rule reads
    HandoffRule             a FrameProcessor that sits right after the PerceptionReader

Example, not run:

    reader = PerceptionReader(sources=[hume_source()])          # HUME_API_KEY from the environment
    rule = HandoffRule(on_handoff=transfer_to_person, context=context)   # async def (decision, summary_context)
    pipeline = Pipeline([transport.input(), stt, reader, rule, user_aggregator, llm, tts, transport.output(),
                         assistant_aggregator])
    # PipelineParams(enable_expressive_conversation=...) is optional: HandoffRule does not need it. Leave it off
    # if you do not want the LLM to see the raw readings; the rule's line is then the only thing it is told.

What the official integration does not expose, and what is done about it:
  * per-level probabilities of a score question (upset_probs, distressed_probs) and a choice's confidence: the reader
    keeps only PerceptionSignal.value (the score, rounded to 2 decimals) or the top max_labels labels. The rule
    reads none of those fields (it uses to_system, upset, frightened, tearful), so they are left out of the dict.
  * rounding: values arrive rounded to 0.01. A value within 0.005 of a line in caller_rule.json can land on the
    other side of it. Nothing is done about it; it is small and it is stated in the README.
  * the request context: the reader sets it itself (the bot's last reply), so CONTEXT_HELPLINE cannot be sent.
  * the questions' wire format is identical to CALLER_V2 (a test checks it), including the yes/no criteria.
"""
from __future__ import annotations

import logging
import os
from typing import Awaitable, Callable, Optional

from pipecat.classifiers.base_classifier import ChoiceQuestion, ScoreQuestion, YesNoQuestion
from pipecat.expressive.perception import PerceptionSignal
from pipecat.frames.frames import (
    InterruptionFrame,
    LLMMessagesAppendFrame,
    LLMMessagesTransformFrame,
    TranscriptionFrame,
)
from pipecat.expressive.processors.perception_reader import PerceptionQuestion
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor

from rule_step import Decision, RuleStepper, QUESTIONS

log = logging.getLogger("hume_listener")


def perception_questions(questions=QUESTIONS) -> dict:
    """CALLER_V2 (or any question dict in the same format) as {name: PerceptionQuestion}, same names and order."""
    out = {}
    for name, q in questions.items():
        kind, crit = q["type"], q.get("criteria")
        if kind == "noul":
            crit = crit or {}
            question = YesNoQuestion(instructions=q["instructions"], yes=crit.get("true"), no=crit.get("false"))
            note = "The chance a listener would say yes, from 0 to 1."
        elif kind == "choice":
            question = ChoiceQuestion(instructions=q["instructions"],
                                      options={c["name"]: c.get("description") for c in crit})
            note = "The likeliest options, each with its chance."
        else:
            question = ScoreQuestion(instructions=q["instructions"], levels=list(crit))
            note = f"The expected level, from 0 to {len(crit) - 1}."
        out[name] = PerceptionQuestion(question=question, description=note,
                                       max_labels=len(question.options) if kind == "choice" else 2)
    return out


def hume_source(api_key: Optional[str] = None, timeout: float = 2.0):
    """A PerceptionSource asking the CALLER_V2 questions. The key is read from HUME_API_KEY only."""
    from pipecat.classifiers.hume.audio_decisions.classifier import HumeAudioClassifier
    from pipecat.expressive.processors.perception_reader import PerceptionSource
    key = api_key or os.environ.get("HUME_API_KEY", "")
    return PerceptionSource(classifier=HumeAudioClassifier(api_key=key), questions=perception_questions(),
                            timeout=timeout)


def signals_from_perception(perception: Optional[list[PerceptionSignal]]) -> Optional[dict]:
    """The signals the rule reads, from TranscriptionFrame.perception; None when the turn was not read.

    Value signals map by name (to_system, upset, frustrated, raised, deliberate, distressed, tearful, frightened,
    urgent). `tone` is kept as {label: probability} for the labels the reader reports."""
    if not perception:
        return None
    sig: dict = {}
    for s in perception:
        if s.value is not None:
            sig[s.name] = float(s.value)
        elif s.labels:
            sig[s.name] = {k: float(v) for k, v in s.labels}
    return sig if "to_system" in sig and "upset" in sig else None


class HandoffRule(FrameProcessor):
    """Put right after the PerceptionReader. Steps the rule once per finished caller speech.

    Per finished speech (the TranscriptionFrame the reader marks `finalized`) it
      1. reads the answers the reader attached, or finds none (the reader waited out its timeout, a request failed,
         the key was rejected): then nothing is injected and the rule state is untouched;
      2. on a hand-off (first time only): pushes InterruptionFrame to stop the bot's current speech or task and awaits
         on_handoff(decision, summary_context);
      3. pushes LLMMessagesAppendFrame([developer note], run_llm=False) in front of the transcription, so the user
         aggregator has the note in the context before it starts the reply; the previous note is removed with an
         LLMMessagesTransformFrame, so only the latest note is in the context.
    It adds no waiting of its own: the longest wait is the official reader's (PerceptionSource.timeout, 2 s default).
    """

    def __init__(self, on_handoff: Optional[Callable[[Decision, dict], Awaitable[None]]] = None,
                 reasked: Optional[Callable[[], bool]] = None, context=None, stepper: Optional[RuleStepper] = None,
                 **kwargs):
        super().__init__(**kwargs)
        self.stepper = stepper or RuleStepper()
        self._on_handoff = on_handoff
        self._reasked = reasked or (lambda: False)
        self._context = context         # the LLMContext given to the aggregators, for the summary
        self._sent: set[str] = set()    # notes currently in the context
        self._handed = False

    async def process_frame(self, frame, direction: FrameDirection):
        await super().process_frame(frame, direction)
        if (direction == FrameDirection.DOWNSTREAM and isinstance(frame, TranscriptionFrame)
                and frame.finalized and frame.text.strip()):
            try:
                await self._on_speech(frame)
            except Exception as e:      # never let the rule break the call
                log.warning("listener: rule step failed (%s)", e)
        await self.push_frame(frame, direction)

    async def _on_speech(self, frame: TranscriptionFrame):
        try:
            reasked = bool(self._reasked())
        except Exception:
            reasked = False
        sig = signals_from_perception(frame.perception)
        d = self.stepper.step(sig, reasked, why_unscored="no reading from Hume within the wait limit")
        if d.action == "handoff" and not self._handed:
            self._handed = True
            await self.broadcast_frame(InterruptionFrame)
            if self._on_handoff:
                summary = {"turn": self.stepper.turn, "why": d.why, "priority": d.priority, "caller_said": frame.text,
                           "messages": list(self._context.get_messages()) if self._context is not None else []}
                try:
                    await self._on_handoff(d, summary)
                except Exception as e:
                    log.warning("listener: on_handoff failed (%s)", e)
        if self._sent:
            old = set(self._sent)
            self._sent.clear()
            await self.push_frame(LLMMessagesTransformFrame(
                transform=lambda msgs: [m for m in msgs if not (isinstance(m, dict) and m.get("role") == "developer"
                                                                and m.get("content") in old)]))
        if d.agent_note:
            self._sent.add(d.agent_note)
            await self.push_frame(LLMMessagesAppendFrame([{"role": "developer", "content": d.agent_note}],
                                                         run_llm=False))
