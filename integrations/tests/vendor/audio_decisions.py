"""Hume Audio Decisions for a LiveKit agent.

The agent passes the caller's audio through `AudioDecisions.listen`, which keeps the
last few seconds of it. Each time the caller stops speaking, `AudioDecisions` sends
Hume a clip through LiveKit's Hume plugin. When the caller's turn ends, the agent
awaits `AudioDecisions.reading` and puts the answers at the head of the caller's
message.
"""

import asyncio
import logging
import time
from collections import deque
from collections.abc import AsyncIterable, AsyncIterator, Mapping
from typing import Any

from livekit import rtc
from livekit.agents import (
    AgentSession,
    AgentStateChangedEvent,
    APIConnectOptions,
    APIError,
    APIStatusError,
    APITimeoutError,
    UserInputTranscribedEvent,
    UserStateChangedEvent,
    llm,
)
from livekit.plugins import hume

logger = logging.getLogger("audio_decisions")

NO_READING = "(no reading)"

# Hume rejects audio shorter than this.
MIN_CLIP_SECONDS = 1.0

# A clip starts this long before the caller's first speech of the turn, so that a
# short reply still reaches the minimum.
LEAD_IN_SECONDS = 0.5


class AudioDecisions:
    """Asks Hume how the caller sounded on each turn.

    Args:
        session: The session the caller speaks in.
        decisions: The decisions to ask for, keyed by the name each has in the
            reading.
        clip_seconds: The most audio a clip holds, counted back from when the
            caller stops speaking.
        wait_limit: How long after the caller stops speaking the reply waits for
            the answers.
    """

    def __init__(
        self,
        session: AgentSession[Any],
        decisions: Mapping[str, llm.Decision],
        *,
        clip_seconds: float = 5.0,
        wait_limit: float = 2.0,
    ) -> None:
        self._session = session
        self._decisions = decisions
        self._clip_seconds = clip_seconds
        self._wait_limit = wait_limit
        # It reads HUME_API_KEY from the environment.
        self._model = hume.DecisionModel()
        self._recent_audio: deque[tuple[float, rtc.AudioFrame]] = deque()
        self._turn_started_at: float | None = None
        self._turn_transcribed = False
        self._request: asyncio.Task[str] | None = None
        session.on("user_state_changed", self._on_user_state_changed)
        session.on("user_input_transcribed", self._on_user_input_transcribed)
        session.on("agent_state_changed", self._on_agent_state_changed)

    async def listen(
        self, audio: AsyncIterable[rtc.AudioFrame]
    ) -> AsyncIterator[rtc.AudioFrame]:
        """Yields the caller's audio unchanged, and keeps the last few seconds of it."""
        try:
            async for frame in audio:
                now = time.time()
                self._recent_audio.append((now, frame))
                while self._recent_audio[0][0] < now - self._clip_seconds:
                    self._recent_audio.popleft()
                yield frame
        finally:
            self._drop_request()

    async def reading(self) -> str:
        """Waits for a running request, which gives up at the wait limit."""
        request, self._request = self._request, None
        # The next clip must not join speech from before and after the agent's reply.
        self._turn_started_at = None
        return await request if request else NO_READING

    def _on_user_state_changed(self, event: UserStateChangedEvent) -> None:
        # LiveKit reports the start and the end of speech a moment after each happens,
        # and the event carries the time it happened.
        happened_at = event.speech_timestamp or event.created_at
        if event.new_state == "speaking":
            if self._turn_started_at is None:
                self._turn_started_at = happened_at
                self._turn_transcribed = False
            return
        if event.old_state != "speaking" or self._turn_started_at is None:
            return

        clip_start = self._turn_started_at - LEAD_IN_SECONDS
        clip = [frame for arrived, frame in self._recent_audio if arrived >= clip_start]
        if sum(frame.duration for frame in clip) < MIN_CLIP_SECONDS:
            return

        # The newest clip holds the latest speech of the turn, so it replaces a running
        # request.
        self._drop_request()
        # The wait limit counts from when the caller stopped.
        timeout = self._wait_limit - (time.time() - happened_at)
        self._request = asyncio.create_task(self._ask(clip, timeout=max(timeout, 0.0)))

    def _on_user_input_transcribed(self, event: UserInputTranscribedEvent) -> None:
        if event.transcript.strip():
            self._turn_transcribed = True

    def _on_agent_state_changed(self, event: AgentStateChangedEvent) -> None:
        # While the agent can't be interrupted, as in its first 3 seconds of speech in a
        # session while echo cancellation warms up, LiveKit by default sends
        # speech-to-text silence in place of the caller's audio. That speech never
        # becomes a turn, so its start and its request are dropped. A caller still
        # speaking, or whose words were transcribed, is taking a turn.
        if (
            event.old_state != "speaking"
            or self._session.user_state == "speaking"
            or self._turn_transcribed
        ):
            return
        self._turn_started_at = None
        self._drop_request()

    def _drop_request(self) -> None:
        if self._request:
            self._request.cancel()
            self._request = None

    async def _ask(self, clip: list[rtc.AudioFrame], *, timeout: float) -> str:
        try:
            response = await self._model.evaluate(
                audio=clip,
                decisions=self._decisions,
                # A retry would outlast the wait limit.
                conn_options=APIConnectOptions(max_retry=0, timeout=timeout),
            )
        except APITimeoutError:
            logger.warning(
                "Hume did not answer within %.1f seconds of the caller stopping",
                self._wait_limit,
            )
            return NO_READING
        except APIStatusError as error:
            # The message has the HTTP status and Hume's explanation, without the body
            # that the full error repeats.
            logger.error("%s", error.message)
            return NO_READING
        except APIError as error:
            # The full error names the cause, such as a failed DNS lookup.
            logger.error("%s", error)
            return NO_READING
        for name, reason in response.errors.items():
            logger.warning("Hume gave no answer for %s: %s", name, reason)
        return _format_reading(response.results)


def _format_reading(results: Mapping[str, llm.DecisionResult]) -> str:
    """Formats results as `([frustration value=0.82],[speakers one=0.97, two=0.02])`.

    A probability is the estimated share of raters who would say yes. A choice is its
    two likeliest options with their probabilities. A score is a position on the
    decision's levels, counted from 0.
    """
    signals = []
    for name, result in results.items():
        if isinstance(result, llm.ProbabilityResult):
            signals.append(f"[{name} value={result.value:.2f}]")
        elif isinstance(result, llm.ScoreResult):
            signals.append(f"[{name} value={result.value:.1f}]")
        # Hume gives a probability for every option of a choice, though LiveKit's type
        # allows `None`.
        elif result.probabilities:
            likeliest = sorted(
                result.probabilities.items(), key=lambda item: item[1], reverse=True
            )[:2]
            options = ", ".join(f"{option}={share:.2f}" for option, share in likeliest)
            signals.append(f"[{name} {options}]")
    return f"({','.join(signals)})" if signals else NO_READING
