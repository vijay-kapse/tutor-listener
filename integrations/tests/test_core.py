import io
import wave
from pathlib import Path

import pytest

import listener_core as lc
from conftest import SCENARIOS, canned, expected_note, make_judge, pcm_seconds


def test_rule_is_the_repo_file_unchanged():
    # imported, not copied: the loaded module is the repo's own src/caller_rule.py
    assert Path(lc.rule.__file__) == lc.REPO / "src" / "caller_rule.py"
    assert Path(lc.caller.__file__) == lc.REPO / "src" / "caller.py"
    assert lc.QUESTIONS is lc.caller.CALLER_V2 and lc.CONTEXT == lc.caller.CONTEXT_HELPLINE


async def test_request_shape(hume):
    c = lc.ListenerClient(url=hume.url)
    hume.clients.append(c)
    sig = await c.signals(pcm_seconds(1.5), 16000)
    assert sig is not None and sig["upset"] == pytest.approx(0.4)
    (r,) = hume.requests
    assert r["headers"]["X-Hume-Api-Key"] == "test-key-not-real"
    assert list(r["request_json"]["questions"]) == list(lc.caller.CALLER_V2)      # order is part of the request
    assert r["request_json"]["questions"] == lc.caller.CALLER_V2
    assert r["request_json"]["context"] == lc.caller.CONTEXT_HELPLINE
    assert r["request_ctype"].startswith("application/json")
    with wave.open(io.BytesIO(r["wav"])) as w:
        assert (w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()) == (1, 2, 16000, 24000)


async def test_under_one_second_makes_no_request(hume):
    j = make_judge(hume)
    d = await j.judge(pcm_seconds(0.9), 16000)
    assert hume.requests == []
    assert d.action == "keep" and d.agent_note is None and d.scored is False


async def test_timeout_fails_safe(hume):
    hume.delay = 1.0
    j = make_judge(hume, timeout=0.2)
    d = await j.judge(pcm_seconds(1.5), 16000)
    assert d.action == "keep" and d.agent_note is None and d.signals is None and not d.scored
    assert d.latency < 0.9


@pytest.mark.parametrize("status", [401, 429, 500])
async def test_http_error_fails_safe(hume, status):
    hume.status = status
    d = await make_judge(hume).judge(pcm_seconds(1.5), 16000)
    assert d.agent_note is None and not d.scored


async def test_missing_key_fails_safe(hume, monkeypatch):
    monkeypatch.delenv("HUME_API_KEY")
    d = await make_judge(hume).judge(pcm_seconds(1.5), 16000)
    assert hume.requests == [] and d.agent_note is None


async def test_bad_body_fails_safe(hume):
    hume.response = {"unexpected": True}
    d = await make_judge(hume).judge(pcm_seconds(1.5), 16000)
    assert d.agent_note is None and not d.scored


async def test_unreachable_server_fails_safe():
    c = lc.ListenerClient(url="http://127.0.0.1:9/x", timeout=0.5)
    d = await lc.TurnJudge(c).judge(pcm_seconds(1.5), 16000)
    await c.aclose()
    assert d.agent_note is None


@pytest.mark.parametrize("name", list(SCENARIOS))
async def test_scenarios(hume, name):
    kw, action, note_key, _, priority = SCENARIOS[name]
    hume.response = canned(**kw)
    d = await make_judge(hume).judge(pcm_seconds(1.5), 16000)
    assert d.action == action and d.priority == priority
    assert d.agent_note == expected_note(note_key)
    assert d.latency >= 0 and d.signals is not None


async def test_reask_count_is_cumulative_and_reaches_the_rule(hume):
    hume.response = canned(upset=0.4)
    j = make_judge(hume)
    d = None
    for _ in range(lc.PARAMS["strikes"]):
        d = await j.judge(pcm_seconds(1.5), 16000, reasked=True)
    assert d.agent_note == lc.rule.AGENT_NOTES["keep_reasked"].format(n=lc.PARAMS["strikes"])


async def test_long_turn_is_cut_to_five_minutes(hume):
    c = lc.ListenerClient(url=hume.url)
    hume.clients.append(c)
    await c.signals(pcm_seconds(301, 8000), 8000)
    with wave.open(io.BytesIO(hume.requests[0]["wav"])) as w:
        assert w.getnframes() == 300 * 8000
