"""Feed synthetic Pipecat frames through HumeListenerProcessor in a real (in-process) Pipecat pipeline,
with the Hume API replaced by a local fake server."""
from unittest.mock import AsyncMock

import pytest
from pipecat.frames.frames import (
    InputAudioRawFrame, InterruptionFrame, LLMContextFrame, UserStartedSpeakingFrame, UserStoppedSpeakingFrame,
)
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.tests.utils import SleepFrame, run_test

from conftest import SCENARIOS, canned, expected_note, make_judge
from pipecat_listener import HumeListenerProcessor

RATE = 16000


def turn_frames(seconds, ctx):
    n = int(seconds * 50)       # 20 ms chunks
    chunk = b"\x10\x00" * (RATE // 50)
    audio = [InputAudioRawFrame(audio=chunk, sample_rate=RATE, num_channels=1) for _ in range(n)]
    return [UserStartedSpeakingFrame(), *audio, UserStoppedSpeakingFrame(), SleepFrame(0.1), LLMContextFrame(context=ctx)]


def new_ctx():
    return LLMContext(messages=[{"role": "user", "content": "I need to change my appointment"}])


async def run(hume, seconds, ctx=None, timeout=1.5, on_handoff=None, extra_turns=0):
    ctx = ctx or new_ctx()
    proc = HumeListenerProcessor(judge=make_judge(hume, timeout), on_handoff=on_handoff)
    frames = turn_frames(seconds, ctx)
    for _ in range(extra_turns):
        frames += turn_frames(seconds, ctx)
    down, up = await run_test(proc, frames_to_send=frames)
    return proc, [f for f in down if isinstance(f, LLMContextFrame)], down, up


def developer_notes(frame):
    return [m["content"] for m in frame.context.messages if m.get("role") == "developer"]


@pytest.mark.parametrize("name", list(SCENARIOS))
async def test_scenarios(hume, name):
    kw, action, note_key, handoff, priority = SCENARIOS[name]
    hume.response = canned(**kw)
    cb = AsyncMock()
    _, ctx_frames, down, up = await run(hume, 1.5, on_handoff=cb)
    assert len(ctx_frames) == 1                      # the reply is never lost
    note = expected_note(note_key)
    assert developer_notes(ctx_frames[0]) == ([note] if note else [])
    assert cb.await_count == (1 if handoff else 0)
    if handoff:
        decision, summary = cb.await_args.args
        assert decision.action == "handoff" and decision.priority == priority
        assert summary["messages"][0]["content"] == "I need to change my appointment"
        assert any(isinstance(f, InterruptionFrame) for f in down)   # the bot's current task is stopped
    else:
        assert not any(isinstance(f, InterruptionFrame) for f in down)


async def test_stored_history_is_not_changed(hume):
    hume.response = canned(upset=1.7)
    ctx = new_ctx()
    await run(hume, 1.5, ctx=ctx)
    assert len(ctx.messages) == 1


async def test_handoff_callback_fires_once_across_turns(hume):
    hume.response = canned(upset=3.0)
    cb = AsyncMock()
    _, ctx_frames, *_ = await run(hume, 1.5, on_handoff=cb, extra_turns=1)
    assert len(ctx_frames) == 2 and cb.await_count == 1
    assert len(hume.requests) == 2


async def test_timeout_pipeline_continues_and_nothing_injected(hume):
    hume.response = canned(upset=3.0)
    hume.delay = 1.0
    cb = AsyncMock()
    _, ctx_frames, *_ = await run(hume, 1.5, timeout=0.2, on_handoff=cb)
    assert len(ctx_frames) == 1 and developer_notes(ctx_frames[0]) == []
    assert cb.await_count == 0


async def test_turn_under_one_second_makes_no_request(hume):
    hume.response = canned(upset=3.0)
    _, ctx_frames, *_ = await run(hume, 0.5)
    assert hume.requests == []
    assert len(ctx_frames) == 1 and developer_notes(ctx_frames[0]) == []


async def test_one_request_per_turn_and_audio_is_the_turn(hume):
    import io, wave
    await run(hume, 1.5)
    assert len(hume.requests) == 1
    with wave.open(io.BytesIO(hume.requests[0]["wav"])) as w:
        assert w.getframerate() == RATE and 1.5 <= w.getnframes() / RATE <= 1.5 + 0.55   # turn plus the 0.5 s pre-roll
