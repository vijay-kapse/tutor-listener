"""Shared fixtures: a local stand-in for the Hume API (a real HTTP server on 127.0.0.1, no network egress),
and canned responses with the real response shape (keys and types as in cache/hume/*.json, values invented)."""
import asyncio
import io
import wave

import pytest
from aiohttp import web

import listener_core as lc


def canned(upset=0.4, to_system=0.9, frightened=0.05, tearful=0.05):
    def probs(score):  # five numbers that sum to 1; only the score matters to the rule
        return {str(i): 0.2 for i in range(5)}
    leg = {"0": "Not at all", "1": "2", "2": "3", "3": "4", "4": "Extremely"}
    return {
        "run_id": "00000000-0000-0000-0000-000000000000",
        "answers": {
            "to_system": {"type": "noul", "noul": to_system},
            "upset": {"type": "score", "score": upset, "confidence": 0.3, "probabilities": probs(upset), "legend": leg},
            "frustrated": {"type": "noul", "noul": 0.2},
            "raised": {"type": "noul", "noul": 0.2},
            "deliberate": {"type": "noul", "noul": 0.2},
            "tone": {"type": "choice", "choice": "Calm", "confidence": 0.5,
                     "probabilities": {"Calm": 0.5, "Irritated": 0.2, "Angry": 0.1, "Unsure": 0.2}},
            "distressed": {"type": "score", "score": 0.5, "confidence": 0.3, "probabilities": probs(0.5), "legend": leg},
            "tearful": {"type": "noul", "noul": tearful},
            "frightened": {"type": "noul", "noul": frightened},
            "urgent": {"type": "noul", "noul": 0.1},
        },
        "received": {"input_tokens": 600},
    }


class FakeHume:
    def __init__(self):
        self.requests = []       # each: dict(headers, request_json, wav_bytes)
        self.response = canned()
        self.delay = 0.0
        self.status = 200
        self.url = None
        self.clients = []

    async def handler(self, req):
        reader = await req.multipart()
        got = {"headers": dict(req.headers)}
        async for part in reader:
            data = await part.read()
            if part.name == "request":
                import json
                got["request_json"] = json.loads(data)
                got["request_ctype"] = part.headers.get("Content-Type")
            elif part.name == "file":
                got["wav"] = data
                got["filename"] = part.filename
        self.requests.append(got)
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.status != 200:
            return web.json_response({"error": "x"}, status=self.status)
        return web.json_response(self.response)


@pytest.fixture(autouse=True)
def api_key(monkeypatch):
    monkeypatch.setenv("HUME_API_KEY", "test-key-not-real")


@pytest.fixture
async def hume():
    fake = FakeHume()
    app = web.Application(client_max_size=64 * 1024 * 1024)
    app.router.add_post("/v0/decisions/file", fake.handler)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = site._server.sockets[0].getsockname()[1]
    fake.url = f"http://127.0.0.1:{port}/v0/decisions/file"
    yield fake
    for c in fake.clients:
        await c.aclose()
    await runner.cleanup()


def make_judge(fake, timeout=1.5):
    client = lc.ListenerClient(timeout=timeout, url=fake.url)
    fake.clients.append(client)
    return lc.TurnJudge(client)


def pcm_seconds(seconds, rate=16000):
    return b"\x10\x00" * int(seconds * rate)


SCENARIOS = {   # name -> (canned kwargs, expected action, note key into the rule module, handoff called, priority)
    "calm": (dict(upset=0.4), "keep", None, False, False),
    "irritated": (dict(upset=1.7), "watch", ("AGENT_NOTES", "watch"), False, False),
    "upset": (dict(upset=3.0), "handoff", ("AGENT_NOTES", "handoff"), True, False),
    "frightened": (dict(upset=0.4, frightened=0.85), "handoff", ("DISTRESS_NOTES", "handoff"), True, True),
    "tearful": (dict(upset=0.4, tearful=0.85), "handoff", ("DISTRESS_NOTES", "handoff"), True, True),
}


def expected_note(key):
    if key is None:
        return None
    table, name = key
    return getattr(lc.rule, table)[name]
