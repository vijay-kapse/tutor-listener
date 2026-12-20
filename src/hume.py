"""Hume Audio Decisions client with a spend ledger, a hard token cap and a disk cache.

The budget is fixed (one $10 top-up, no more). Three rules keep it safe:
  1. Every answer is cached by (audio bytes, request JSON). The same question set on the
     same clip is never billed twice.
  2. Every billed call appends one line to cache/ledger.jsonl with its input tokens.
  3. Before each call the ledger total is checked against TOKEN_CAP. Past the cap the
     client refuses to call.

The key is read from the macOS Keychain (service "hume-api"), or HUME_API_KEY if set.
"""
import hashlib
import json
import os
import subprocess
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "cache" / "hume"
LEDGER = ROOT / "cache" / "ledger.jsonl"
URL = "https://api.cloud.hume.ai/v0/decisions/file"
PRICE_PER_M = 0.47  # dollars per 1M input tokens (Hume billing page, Dec 2026)

# Build-time cap. $10 buys about 21.2M tokens; the rest is held for the deployed app.
TOKEN_CAP = int(os.environ.get("HUME_TOKEN_CAP", 8_000_000))


def api_key():
    k = os.environ.get("HUME_API_KEY")
    if k:
        return k.strip()
    return subprocess.run(
        ["security", "find-generic-password", "-s", "hume-api", "-a", "hume", "-w"],
        capture_output=True, text=True, check=True,
    ).stdout.strip()


def spent_tokens():
    if not LEDGER.exists():
        return 0
    return sum(json.loads(line)["input_tokens"] for line in LEDGER.open() if line.strip())


def spent_dollars():
    return spent_tokens() * PRICE_PER_M / 1e6


def _cache_path(audio_bytes, request):
    h = hashlib.sha256()
    h.update(audio_bytes)
    h.update(json.dumps(request, sort_keys=False, ensure_ascii=False).encode())
    return CACHE / (h.hexdigest()[:32] + ".json")


def ask(audio_path, questions, context=None, tag="", allow_call=True):
    """Return (response_dict, was_cached). `questions` is an ordered dict: order matters.

    The response gains a "_meta" block: latency_s, tag, file, cached.
    """
    audio_bytes = Path(audio_path).read_bytes()
    request = {"questions": questions}
    if context:
        request["context"] = context
    cp = _cache_path(audio_bytes, request)
    if cp.exists():
        return json.loads(cp.read_text()), True
    if not allow_call:
        raise RuntimeError(f"not cached and allow_call=False: {audio_path}")
    used = spent_tokens()
    if used >= TOKEN_CAP:
        raise RuntimeError(f"token cap reached: {used:,} of {TOKEN_CAP:,}. Raise HUME_TOKEN_CAP on purpose or stop.")

    name = Path(audio_path).name
    mime = "audio/mpeg" if name.lower().endswith(".mp3") else "audio/wav"
    for attempt in range(4):
        t0 = time.time()
        r = requests.post(
            URL,
            headers={"X-Hume-Api-Key": api_key()},
            files=[
                ("request", (None, json.dumps(request, ensure_ascii=False), "application/json")),
                ("file", (name, audio_bytes, mime)),
            ],
            timeout=30,
        )
        dt = time.time() - t0
        if r.status_code == 429:
            time.sleep(float(r.headers.get("Retry-After", 2)))
            continue
        if r.status_code in (500, 503):
            time.sleep(1.5 * (attempt + 1))
            continue
        break
    if r.status_code != 200:
        # 4xx requests are not billed (Hume billing page). Surface the error, cache nothing.
        raise RuntimeError(f"Hume {r.status_code} for {name}: {r.text[:400]}")
    out = r.json()
    tokens = out.get("received", {}).get("input_tokens", 0)
    out["_meta"] = {"latency_s": round(dt, 3), "tag": tag, "file": name, "request_id": r.headers.get("X-Request-Id")}
    CACHE.mkdir(parents=True, exist_ok=True)
    cp.write_text(json.dumps(out))
    with LEDGER.open("a") as f:
        f.write(json.dumps({"t": time.time(), "file": name, "tag": tag, "input_tokens": tokens,
                            "latency_s": round(dt, 3), "run_id": out.get("run_id")}) + "\n")
    return out, False


if __name__ == "__main__":
    t = spent_tokens()
    print(f"spent {t:,} tokens = ${t * PRICE_PER_M / 1e6:.4f}; build cap {TOKEN_CAP:,} tokens = ${TOKEN_CAP * PRICE_PER_M / 1e6:.2f}")
