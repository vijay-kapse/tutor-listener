"""Framework-free path: the listener over plain HTTP, for an integration that is not Pipecat or LiveKit
(the web app is this kind). For Pipecat and LiveKit Agents do NOT use this file: Hume ships official
integrations for both, and pipecat_listener.py / livekit_listener.py build on those instead.

ListenerClient sends one caller turn of PCM16 audio to the Hume Audio Decision API and returns the
signals the rule needs (or None on any problem: it never raises into a voice pipeline).
TurnJudge keeps the per-call rule state and turns each turn's signals into a Decision.

The question set, context line, signal parsing and the frozen rule are imported unchanged from the
repository (src/caller.py, src/caller_rule.py, caller_rule.json). Set HUME_LISTENER_REPO to point at a
different checkout. The API key is read from the environment variable HUME_API_KEY only.
"""
from __future__ import annotations

import io
import json
import logging
import os
import time
import wave
from typing import Any, Optional

import aiohttp

from rule_step import RuleStepper, PARAMS, REPO, CONTEXT, QUESTIONS, Decision, caller, rule  # noqa: F401  (re-exported)

log = logging.getLogger("hume_listener")

URL = "https://api.cloud.hume.ai/v0/decisions/file"
MIN_SECONDS = 1.0     # the API takes 1 s to 5 min of audio; shorter turns are not sent
MAX_SECONDS = 300.0   # a longer turn is cut to its last 5 minutes


def pcm_to_wav(pcm: bytes, sample_rate: int) -> bytes:
    """Wrap mono PCM16 little-endian audio as a WAV file, in memory."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(int(sample_rate))
        w.writeframes(pcm)
    return buf.getvalue()


def seconds_of(pcm: bytes, sample_rate: int) -> float:
    return (len(pcm) // 2) / float(sample_rate) if sample_rate else 0.0


class ListenerClient:
    """Async client for POST /v0/decisions/file. `signals()` returns the signals dict or None."""

    def __init__(self, timeout: float = 1.5, url: str = URL, questions=None, context: Optional[str] = None,
                 session: Optional[aiohttp.ClientSession] = None):
        self.timeout = timeout
        self.url = url
        self.questions = questions or QUESTIONS
        self.context = CONTEXT if context is None else context
        self._session = session
        self.last_error: Optional[str] = None

    async def aclose(self):
        if self._session is not None and not self._session.closed:
            await self._session.close()

    async def signals(self, pcm: bytes, sample_rate: int) -> Optional[dict]:
        self.last_error = None
        try:
            if seconds_of(pcm, sample_rate) < MIN_SECONDS:
                self.last_error = "under one second"
                return None
            key = os.environ.get("HUME_API_KEY", "").strip()
            if not key:
                self.last_error = "HUME_API_KEY is not set"
                return None
            max_bytes = int(MAX_SECONDS * sample_rate) * 2
            if len(pcm) > max_bytes:
                pcm = pcm[-max_bytes:]
            request = {"questions": self.questions}
            if self.context:
                request["context"] = self.context
            form = aiohttp.FormData()
            form.add_field("request", json.dumps(request, ensure_ascii=False), content_type="application/json")
            form.add_field("file", pcm_to_wav(pcm, sample_rate), filename="turn.wav", content_type="audio/wav")
            if self._session is None or self._session.closed:
                self._session = aiohttp.ClientSession()
            t0 = time.monotonic()
            async with self._session.post(self.url, data=form, headers={"X-Hume-Api-Key": key},
                                          timeout=aiohttp.ClientTimeout(total=self.timeout)) as r:
                if r.status != 200:
                    self.last_error = f"HTTP {r.status}"
                    return None
                resp = await r.json(content_type=None)
            resp["_meta"] = {"latency_s": round(time.monotonic() - t0, 3)}
            return caller.signals2(resp)
        except Exception as e:  # includes timeouts; fail safe, never raise into the pipeline
            self.last_error = f"{type(e).__name__}: {e}"
            log.warning("listener: no signals for this turn (%s)", self.last_error)
            return None


class TurnJudge:
    """Per-call state. One instance per call; call judge() once per caller turn, in order."""

    def __init__(self, client: Optional[ListenerClient] = None, params: Optional[dict] = None):
        self.client = client or ListenerClient()
        self.stepper = RuleStepper(params)

    @property
    def state(self):
        return self.stepper.state

    @property
    def turn(self):
        return self.stepper.turn

    async def judge(self, pcm: bytes, sample_rate: int, reasked: bool = False) -> Decision:
        """`reasked` is True when the phone agent had to re-ask for this turn. The count is cumulative."""
        t0 = time.monotonic()
        sig = await self.client.signals(pcm, sample_rate)
        d = self.stepper.step(sig, reasked, why_unscored=self.client.last_error or "no signals")
        d.latency = round(time.monotonic() - t0, 3)
        return d
