"""Drive the LiveKit mixin the way the framework does: audio frames through stt_node, then on_user_turn_completed.
The Hume API is a local fake server. The base STT node is a stand-in (the real one needs a running session)."""
import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest
from livekit import rtc
from livekit.agents import Agent, llm, stt

from conftest import SCENARIOS, canned, expected_note, make_judge
from livekit_listener import HumeListenerMixin, sip_transfer

RATE = 16000


class FakeSttAgent(Agent):
    """Stands in for the default STT node: consumes the audio and emits a start-of-speech event."""
    async def stt_node(self, audio, model_settings):
        first = True
        async for _ in audio:
            if first:
                first = False
                yield stt.SpeechEvent(type=stt.SpeechEventType.START_OF_SPEECH)


class Probe(HumeListenerMixin, FakeSttAgent):
    pass


def frames(seconds, rate=RATE, channels=1):
    per = rate // 50
    return [rtc.AudioFrame(data=b"\x10\x00" * per * channels, sample_rate=rate, num_channels=channels,
                           samples_per_channel=per) for _ in range(int(seconds * 50))]


async def feed(agent, fr):
    async def gen():
        for f in fr:
            yield f
    return [e async for e in agent.stt_node(gen(), MagicMock())]


async def one_turn(hume, seconds, timeout=1.5, on_handoff=None, agent=None, **canned_kw):
    hume.response = canned(**canned_kw)
    agent = agent or Probe(instructions="test")
    agent.listen(judge=make_judge(hume, timeout), on_handoff=on_handoff)
    events = await feed(agent, frames(seconds))
    ctx = llm.ChatContext.empty()
    msg = ctx.add_message(role="user", content="I need to change my appointment")
    await agent.on_user_turn_completed(ctx, msg)
    return agent, ctx, events


def notes(ctx):
    return [m.text_content for m in ctx.items if m.type == "message" and m.role == "developer"]


@pytest.mark.parametrize("name", list(SCENARIOS))
async def test_scenarios(hume, name):
    kw, action, note_key, handoff, priority = SCENARIOS[name]
    cb = AsyncMock()
    _, ctx, events = await one_turn(hume, 1.5, on_handoff=cb, **kw)
    assert [e.type for e in events] == [stt.SpeechEventType.START_OF_SPEECH]   # audio and events pass through
    note = expected_note(note_key)
    assert notes(ctx) == ([note] if note else [])
    assert cb.await_count == (1 if handoff else 0)
    if handoff:
        decision, summary = cb.await_args.args
        assert decision.action == "handoff" and decision.priority == priority
        assert summary["turn"] == 1


async def test_handoff_callback_fires_once(hume):
    cb = AsyncMock()
    agent, _, _ = await one_turn(hume, 1.5, on_handoff=cb, upset=3.0)
    await feed(agent, frames(1.5))
    ctx = llm.ChatContext.empty()
    await agent.on_user_turn_completed(ctx, ctx.add_message(role="user", content="again"))
    assert cb.await_count == 1 and len(hume.requests) == 2
    assert notes(ctx) == [expected_note(("AGENT_NOTES", "handoff"))]    # the agent still gets the note each turn


async def test_timeout_reply_goes_ahead_without_a_note(hume):
    hume.delay = 1.0
    cb = AsyncMock()
    _, ctx, _ = await one_turn(hume, 1.5, timeout=0.2, on_handoff=cb, upset=3.0)
    assert notes(ctx) == [] and cb.await_count == 0


async def test_turn_under_one_second_makes_no_request(hume):
    _, ctx, _ = await one_turn(hume, 0.5, upset=3.0)
    assert hume.requests == [] and notes(ctx) == []


async def test_buffer_resets_between_turns_and_stereo_is_mono(hume):
    import io, wave
    agent = Probe(instructions="test")
    agent.listen(judge=make_judge(hume))
    await feed(agent, frames(1.2, channels=2))
    ctx = llm.ChatContext.empty()
    await agent.on_user_turn_completed(ctx, ctx.add_message(role="user", content="x"))
    await feed(agent, frames(1.1))
    await agent.on_user_turn_completed(ctx, ctx.add_message(role="user", content="y"))
    sizes = []
    for r in hume.requests:
        with wave.open(io.BytesIO(r["wav"])) as w:
            sizes.append((w.getnchannels(), round(w.getnframes() / RATE, 1)))
    assert sizes == [(1, 1.2), (1, 1.1)]


async def test_sip_transfer_helper_calls_the_transfer_api():
    lk = MagicMock()
    lk.sip.transfer_sip_participant = AsyncMock()
    cb = sip_transfer(lk, "room-1", "caller-1", "tel:+15550100", delay_s=0)
    await cb(MagicMock(), {})
    await asyncio.sleep(0.05)
    (req,), _ = lk.sip.transfer_sip_participant.await_args
    assert (req.room_name, req.participant_identity, req.transfer_to) == ("room-1", "caller-1", "tel:+15550100")
