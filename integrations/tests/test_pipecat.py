"""HandoffRule on the official Pipecat integration. No network: the official HumeAudioClassifier is given a fake
HumeAudioDecisionsClient (the HTTP boundary), so the real PerceptionReader, the real classifier conversion and the
real user aggregator all run in an in-process pipeline."""
import asyncio
from unittest.mock import AsyncMock

import pytest
from pipecat.classifiers.hume.audio_decisions.classifier import HumeAudioClassifier
from pipecat.classifiers.hume.audio_decisions.client import HumeAudioDecisionsUsage
from pipecat.expressive.perception import PerceptionSignal
from pipecat.expressive.processors.perception_reader import PerceptionReader, PerceptionSource
from pipecat.frames.frames import (
    InputAudioRawFrame, InterruptionFrame, LLMContextFrame, TranscriptionFrame, VADUserStartedSpeakingFrame,
    VADUserStoppedSpeakingFrame,
)
from pipecat.pipeline.pipeline import Pipeline
from pipecat.processors.frame_processor import FrameProcessor
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import LLMContextAggregatorPair
from pipecat.tests.utils import SleepFrame, run_test

import pipecat_listener as pl
from conftest import SCENARIOS, canned, expected_note
from rule_step import QUESTIONS, rule

RATE = 16000


class FakeHumeClient:
    """Stands in for HumeAudioDecisionsClient: same ask() contract, no network."""
    def __init__(self):
        self.response = canned()
        self.delay = 0.0
        self.calls = []
        self.fail = None

    async def connect(self): pass
    async def close(self): pass

    async def ask(self, wav, questions, context=None):
        self.calls.append({"wav": wav, "questions": dict(questions), "context": context})
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.fail:
            raise self.fail
        return {n: self.response["answers"][n] for n in questions}, HumeAudioDecisionsUsage(input_tokens=600)


def developer_notes(ctx_frame):
    return [m["content"] for m in ctx_frame.context.messages if m.get("role") == "developer"]


def speech_frames(seconds, text="I need to change my appointment"):
    chunk = b"\x10\x00" * (RATE // 50)
    audio = [InputAudioRawFrame(audio=chunk, sample_rate=RATE, num_channels=1) for _ in range(int(seconds * 50))]
    return [VADUserStartedSpeakingFrame(), *audio, VADUserStoppedSpeakingFrame(stop_secs=0.2), SleepFrame(0.05),
            TranscriptionFrame(text=text, user_id="u", timestamp="2026-01-01T00:00:00Z")]


async def chain(client, seconds=1.5, timeout=2.0, on_handoff=None, turns=1):
    ctx = LLMContext(messages=[{"role": "system", "content": "You are a phone agent."}])
    pair = LLMContextAggregatorPair(ctx)
    source = PerceptionSource(classifier=HumeAudioClassifier(client=client), questions=pl.perception_questions(),
                              timeout=timeout)
    rule_proc = pl.HandoffRule(on_handoff=on_handoff, context=ctx)
    pipe = Pipeline([PerceptionReader(sources=[source]), rule_proc, pair.user()])
    frames = []
    for _ in range(turns):
        frames += speech_frames(seconds)
    frames.append(SleepFrame(0.3))
    down, _ = await run_test(pipe, frames_to_send=frames)
    return rule_proc, ctx, down, [f for f in down if isinstance(f, LLMContextFrame)]


def test_questions_are_generated_from_caller_v2_and_go_out_unchanged():
    pq = pl.perception_questions()
    assert list(pq) == list(QUESTIONS)
    clf = HumeAudioClassifier(client=FakeHumeClient())
    for name, q in QUESTIONS.items():
        assert clf._to_hume(pq[name].question) == q, name      # the exact request body of CALLER_V2


def test_signals_from_perception_maps_values_and_ignores_incomplete_readings():
    p = [PerceptionSignal("to_system", value=0.9), PerceptionSignal("upset", value=1.74),
         PerceptionSignal("tone", labels=[("Calm", 0.6), ("Unsure", 0.3)])]
    assert pl.signals_from_perception(p) == {"to_system": 0.9, "upset": 1.74, "tone": {"Calm": 0.6, "Unsure": 0.3}}
    assert pl.signals_from_perception(None) is None and pl.signals_from_perception([]) is None
    assert pl.signals_from_perception([PerceptionSignal("upset", value=3.0)]) is None


@pytest.mark.parametrize("name", list(SCENARIOS))
async def test_scenarios_through_the_official_reader(name):
    kw, action, note_key, handoff, priority = SCENARIOS[name]
    client = FakeHumeClient()
    client.response = canned(**kw)
    cb = AsyncMock()
    proc, ctx, down, ctx_frames = await chain(client, on_handoff=cb)
    assert len(client.calls) == 1
    assert len(ctx_frames) == 1                                      # the reply is never lost
    note = expected_note(note_key)
    assert developer_notes(ctx_frames[0]) == ([note] if note else [])
    assert cb.await_count == (1 if handoff else 0)
    if handoff:
        decision, summary = cb.await_args.args
        assert decision.action == "handoff" and decision.priority == priority and decision.scored
        assert summary["caller_said"] == "I need to change my appointment"
        assert summary["messages"][0]["content"] == "You are a phone agent."
    interruptions = sum(isinstance(f, InterruptionFrame) for f in down)
    assert interruptions == (2 if handoff else 1)                    # the aggregator's own, plus ours on a hand-off


async def test_official_wait_limit_passes_when_hume_is_slow_and_nothing_is_injected():
    client = FakeHumeClient()
    client.response = canned(upset=3.0)
    client.delay = 1.5
    cb = AsyncMock()
    proc, ctx, down, ctx_frames = await chain(client, timeout=0.3, on_handoff=cb)
    assert len(ctx_frames) == 1 and developer_notes(ctx_frames[0]) == []
    assert cb.await_count == 0 and proc.stepper.state["scored"] == 0   # state untouched by the missed turn


async def test_failed_request_passes_and_nothing_is_injected():
    from pipecat.classifiers.base_classifier import ClassifierError
    client = FakeHumeClient()
    client.fail = ClassifierError("Hume rejected the key")
    proc, ctx, down, ctx_frames = await chain(client)
    assert len(ctx_frames) == 1 and developer_notes(ctx_frames[0]) == []
    assert proc.stepper.state["scored"] == 0


async def test_turn_under_one_second_makes_no_request():
    client = FakeHumeClient()
    client.response = canned(upset=3.0)
    proc, ctx, down, ctx_frames = await chain(client, seconds=0.5)
    assert client.calls == [] and len(ctx_frames) == 1 and developer_notes(ctx_frames[0]) == []


# ---- the processor on its own, with perception frames as the reader would produce them -------------------------

def reading(upset=0.4, to_system=0.9, frightened=0.05, tearful=0.05):
    return [PerceptionSignal("to_system", value=to_system), PerceptionSignal("upset", value=upset),
            PerceptionSignal("tearful", value=tearful), PerceptionSignal("frightened", value=frightened)]


def spoken(text, perception, finalized=True):
    return TranscriptionFrame(text=text, user_id="u", timestamp="2026-01-01T00:00:00Z", finalized=finalized,
                              perception=perception)


class Snapshot(FrameProcessor):
    """Records the notes the LLM would see at the moment each reply starts (the context object is shared)."""
    def __init__(self):
        super().__init__()
        self.seen = []

    async def process_frame(self, frame, direction):
        await super().process_frame(frame, direction)
        if isinstance(frame, LLMContextFrame):
            self.seen.append([m["content"] for m in frame.context.messages if m.get("role") == "developer"])
        await self.push_frame(frame, direction)


async def solo(frames, **kw):
    """Returns (processor, context, notes the LLM saw at each reply)."""
    ctx = LLMContext(messages=[{"role": "system", "content": "You are a phone agent."}])
    proc, snap = pl.HandoffRule(context=ctx, **kw), Snapshot()
    pipe = Pipeline([proc, LLMContextAggregatorPair(ctx).user(), snap])
    await run_test(pipe, frames_to_send=[*frames, SleepFrame(0.2)])
    return proc, ctx, snap.seen


async def test_only_the_latest_note_stays_in_the_context():
    proc, ctx, seen = await solo([spoken("one", reading(upset=1.7)), SleepFrame(0.1),
                                  spoken("two", reading(upset=1.7, frightened=0.6)), SleepFrame(0.1),
                                  spoken("three", reading(upset=0.4))])
    assert seen[0] == [rule.AGENT_NOTES["watch"]]
    assert len(seen[1]) == 1 and seen[1] != seen[0]                  # replaced, not stacked
    assert seen[2] == []                                             # a calm turn leaves no note behind


async def test_handoff_callback_fires_once_over_several_turns():
    cb = AsyncMock()
    proc, ctx, seen = await solo([spoken("a", reading(upset=3.0)), SleepFrame(0.1), spoken("b", reading(upset=3.0))],
                                 on_handoff=cb)
    assert cb.await_count == 1
    assert seen == [[rule.AGENT_NOTES["handoff"]]] * 2


async def test_unfinalized_transcriptions_are_not_counted_as_turns():
    proc, ctx, seen = await solo([spoken("a", reading(upset=1.7), finalized=False)])
    assert proc.stepper.turn == 0


async def test_callback_error_does_not_stop_the_reply():
    cb = AsyncMock(side_effect=RuntimeError("transfer service down"))
    proc, ctx, seen = await solo([spoken("a", reading(upset=3.0))], on_handoff=cb)
    assert seen == [[rule.AGENT_NOTES["handoff"]]]


async def test_reasked_count_reaches_the_rule():
    n = 8
    frames = []
    for i in range(n):
        frames += [spoken(str(i), reading(upset=0.4)), SleepFrame(0.1)]
    proc, ctx, seen = await solo(frames, reasked=lambda: True)
    assert seen[-1] == [rule.AGENT_NOTES["keep_reasked"].format(n=n)] and seen[0] == []
