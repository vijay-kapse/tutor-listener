"""HandoffListener on the official LiveKit integration. Hume's AudioDecisions helper (copied unchanged into
tests/vendor) and the real livekit.plugins.hume.DecisionModel run; only the HTTP endpoint is a local fake server."""
import asyncio
import sys
import time
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import aiohttp
import pytest
from livekit import rtc
from livekit.agents import Agent, llm, stt
from livekit.agents.voice.events import UserStateChangedEvent
from livekit.plugins import hume as hume_plugin
from livekit.plugins.hume.decision_model import _encode_question

sys.path.insert(0, str(Path(__file__).parent / "vendor"))
from audio_decisions import AudioDecisions  # noqa: E402  (Hume's helper, unchanged)

import livekit_listener as ll  # noqa: E402
from conftest import SCENARIOS, canned, expected_note  # noqa: E402
from rule_step import QUESTIONS, rule  # noqa: E402

RATE = 16000


class FakeSttAgent(Agent):
    """Stands in for the default STT node (the real one needs a running session): drains the audio."""
    async def stt_node(self, audio, model_settings):
        async for _ in audio:
            pass
        return
        yield


class Probe(ll.HandoffListener, FakeSttAgent):
    pass


def frames(seconds):
    per = RATE // 50
    return [rtc.AudioFrame(data=b"\x10\x00" * per, sample_rate=RATE, num_channels=1, samples_per_channel=per)
            for _ in range(int(seconds * 50))]


def state_event(old, new):
    now = time.time()
    return UserStateChangedEvent(old_state=old, new_state=new, created_at=now)


async def make(hume, wait_limit=2.0, **kw):
    session = MagicMock()
    session.user_state = "listening"
    ad = AudioDecisions(session, ll.livekit_decisions(), wait_limit=wait_limit)
    http = aiohttp.ClientSession()
    base = hume.url.rsplit("/v0/", 1)[0]
    ad._model = hume_plugin.DecisionModel(api_key="test-key-not-real", base_url=base, http_session=http)
    agent = Probe(instructions="test")
    agent.hand_off_on(ad, **kw)
    return agent, ad, http


async def one_turn(hume, seconds=1.5, wait_limit=2.0, canned_kw=None, more_turns=None, **kw):
    hume.response = canned(**(canned_kw or {}))
    agent, ad, http = await make(hume, wait_limit, **kw)
    try:
        ad._on_user_state_changed(state_event("listening", "speaking"))
        async def gen():
            for f in frames(seconds):
                yield f
        async for _ in agent.stt_node(gen(), MagicMock()):    # the mixin's stt_node feeds the official helper
            pass
        ad._on_user_state_changed(state_event("speaking", "listening"))
        ctx = llm.ChatContext.empty()
        msg = ctx.add_message(role="user", content="I need to change my appointment")
        await agent.on_user_turn_completed(ctx, msg)
        if more_turns:
            return await more_turns(agent, ad)
        return agent, ctx, msg
    finally:
        await http.close()


def notes(ctx):
    return [m.text_content for m in ctx.items if m.type == "message" and m.role == "developer"]


def test_decisions_are_generated_from_caller_v2():
    d = ll.livekit_decisions()
    assert list(d) == list(QUESTIONS)
    for name, q in QUESTIONS.items():
        wire = _encode_question(d[name])          # the plugin's own encoder: the body that goes to Hume
        if name == "to_system":                    # llm.Probability has no yes/no criteria: the one difference
            assert wire == {k: v for k, v in q.items() if k != "criteria"}
        else:
            assert wire == q, name


@pytest.mark.parametrize("name", list(SCENARIOS))
async def test_scenarios_through_the_official_helper_and_plugin(hume, name):
    kw, action, note_key, handoff, priority = SCENARIOS[name]
    cb = AsyncMock()
    agent, ctx, msg = await one_turn(hume, canned_kw=kw, on_handoff=cb)
    assert len(hume.requests) == 1
    assert list(hume.requests[0]["request_json"]["questions"]) == list(QUESTIONS)
    note = expected_note(note_key)
    assert notes(ctx) == ([note] if note else [])
    assert msg.text_content == "I need to change my appointment"      # the caller's words are not changed
    assert cb.await_count == (1 if handoff else 0)
    if handoff:
        decision, summary = cb.await_args.args
        assert decision.action == "handoff" and decision.priority == priority and decision.scored
        assert summary["turn"] == 1 and summary["messages"]


async def test_show_reading_puts_hume_prefix_on_the_message(hume):
    agent, ctx, msg = await one_turn(hume, show_reading=True)
    assert msg.text_content.startswith("([") and msg.text_content.endswith("I need to change my appointment")


async def test_handoff_callback_fires_once_and_the_note_repeats_each_turn(hume):
    cb = AsyncMock()

    async def second(agent, ad):
        ad._on_user_state_changed(state_event("listening", "speaking"))
        async def gen():
            for f in frames(1.5):
                yield f
        async for _ in agent.stt_node(gen(), MagicMock()):
            pass
        ad._on_user_state_changed(state_event("speaking", "listening"))
        ctx = llm.ChatContext.empty()
        await agent.on_user_turn_completed(ctx, ctx.add_message(role="user", content="again"))
        return ctx

    ctx2 = await one_turn(hume, canned_kw=dict(upset=3.0), on_handoff=cb, more_turns=second)
    assert len(hume.requests) == 2 and cb.await_count == 1
    assert notes(ctx2) == [rule.AGENT_NOTES["handoff"]]


async def test_official_wait_limit_passes_and_nothing_is_injected(hume):
    hume.delay = 1.5
    cb = AsyncMock()
    agent, ctx, msg = await one_turn(hume, wait_limit=0.3, canned_kw=dict(upset=3.0), on_handoff=cb)
    assert notes(ctx) == [] and cb.await_count == 0
    assert agent._hl_stepper.state["scored"] == 0                      # the missed turn left the state untouched


async def test_http_error_passes_and_nothing_is_injected(hume):
    hume.status = 500
    agent, ctx, msg = await one_turn(hume, canned_kw=dict(upset=3.0))
    assert notes(ctx) == [] and agent._hl_stepper.state["scored"] == 0


async def test_turn_under_one_second_makes_no_request(hume):
    agent, ctx, msg = await one_turn(hume, seconds=0.5, canned_kw=dict(upset=3.0))
    assert hume.requests == [] and notes(ctx) == []


async def test_stale_answers_from_an_earlier_turn_are_not_reused(hume):
    cb = AsyncMock()
    agent, ctx, msg = await one_turn(hume, canned_kw=dict(upset=3.0), on_handoff=cb)
    ctx2 = llm.ChatContext.empty()
    msg2 = ctx2.add_message(role="user", content="and again")
    await agent.on_user_turn_completed(ctx2, msg2)                     # no new clip, no new request
    assert notes(ctx2) == [] and len(hume.requests) == 1


def test_signals_from_results_reads_the_mean_score_and_the_rule_fields():
    from livekit.agents.llm.decisions import ProbabilityResult, ScoreResult
    res = {"to_system": ProbabilityResult(value=0.9),
           "upset": ScoreResult(value=1.73, probabilities={0: .1, 1: .2, 2: .4, 3: .2, 4: .1}, levels=list("abcde")),
           "frightened": ProbabilityResult(value=0.8), "tearful": ProbabilityResult(value=0.1)}
    s = ll.signals_from_results(res)
    assert (s["to_system"], s["upset"], s["frightened"], s["tearful"]) == (0.9, 1.73, 0.8, 0.1)
    assert ll.signals_from_results({"upset": res["upset"]}) is None and ll.signals_from_results({}) is None


async def test_sip_transfer_helper_calls_the_transfer_api():
    lk = MagicMock()
    lk.sip.transfer_sip_participant = AsyncMock()
    cb = ll.sip_transfer(lk, "room-1", "caller-1", "tel:+15550100", delay_s=0)
    await cb(MagicMock(), {})
    await asyncio.sleep(0.05)
    (req,), _ = lk.sip.transfer_sip_participant.await_args
    assert (req.room_name, req.participant_identity, req.transfer_to) == ("room-1", "caller-1", "tel:+15550100")


def test_vendored_official_helper_is_byte_identical_to_the_recorded_hash():
    import hashlib
    src = (Path(__file__).parent / "vendor" / "SOURCE.txt").read_text()
    digest = hashlib.sha256((Path(__file__).parent / "vendor" / "audio_decisions.py").read_bytes()).hexdigest()
    assert digest in src
