"""Azure Pronunciation Assessment: the incumbent a speaking-practice app already runs.

Scores each phoneme and word against the script, plus fluency and prosody scores.
Cached on disk by audio bytes and script. Key: /Users/vkapse/.accent-coach/azure-speech.key
or AZURE_SPEECH_KEY.
"""
import base64
import hashlib
import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "cache" / "azure"
REGION = os.environ.get("AZURE_SPEECH_REGION", "eastus")


def _key():
    k = os.environ.get("AZURE_SPEECH_KEY")
    return k.strip() if k else open("/Users/vkapse/.accent-coach/azure-speech.key").read().strip()


def assess(wav_path, script, allow_call=True, free=False):
    """free=True scores without a script (the scorer uses its own transcript as the reference)."""
    audio = Path(wav_path).read_bytes()
    ref = "" if free else script.strip().lower()
    cp = CACHE / (hashlib.sha256(audio + (b"\x00free" if free else ref.encode())).hexdigest()[:32] + ".json")
    if cp.exists():
        return json.loads(cp.read_text())
    if not allow_call:
        raise RuntimeError("azure: not cached")
    cfg = {"ReferenceText": ref, "GradingSystem": "HundredMark", "Granularity": "Phoneme",
           "Dimension": "Comprehensive", "EnableMiscue": not free, "EnableProsodyAssessment": True}
    url = (f"https://{REGION}.stt.speech.microsoft.com/speech/recognition/conversation/"
           "cognitiveservices/v1?language=en-US&format=detailed")
    last = None
    for attempt in range(5):
        req = urllib.request.Request(url, data=audio, method="POST", headers={
            "Ocp-Apim-Subscription-Key": _key(),
            "Content-Type": "audio/wav; codecs=audio/pcm; samplerate=16000",
            "Pronunciation-Assessment": base64.b64encode(json.dumps(cfg).encode()).decode(),
            "Accept": "application/json"})
        t0 = time.time()
        try:
            r = json.load(urllib.request.urlopen(req, timeout=60))
            r["_latency_s"] = round(time.time() - t0, 3)
            CACHE.mkdir(parents=True, exist_ok=True)
            cp.write_text(json.dumps(r))
            return r
        except urllib.error.HTTPError as e:
            last = e
            time.sleep(3 * (attempt + 1) if e.code == 429 else 1.5)
        except Exception as e:  # network hiccup
            last = e
            time.sleep(2)
    raise RuntimeError(f"azure failed for {wav_path}: {last}")


def summary(r):
    """Flatten the fields the rule and the report use."""
    nb = (r.get("NBest") or [{}])[0]
    pa = nb.get("PronunciationAssessment", nb)
    words = []
    for w in nb.get("Words", []):
        wa = w.get("PronunciationAssessment", w)
        words.append({"word": w.get("Word"), "acc": wa.get("AccuracyScore"), "err": wa.get("ErrorType"),
                      "offset": w.get("Offset"), "duration": w.get("Duration")})
    return {"status": r.get("RecognitionStatus"), "recognized": nb.get("Lexical") or r.get("DisplayText"),
            "accuracy": pa.get("AccuracyScore"), "fluency": pa.get("FluencyScore"),
            "completeness": pa.get("CompletenessScore"), "prosody": pa.get("ProsodyScore"),
            "pron": pa.get("PronScore"), "words": words, "latency_s": r.get("_latency_s")}


def transcribe(wav_path, allow_call=True):
    """Plain speech-to-text with no script supplied: the transcript a text-only system would see."""
    audio = Path(wav_path).read_bytes()
    cp = CACHE / ("stt_" + hashlib.sha256(audio).hexdigest()[:32] + ".json")
    if cp.exists():
        return json.loads(cp.read_text())
    if not allow_call:
        raise RuntimeError("azure stt: not cached")
    url = (f"https://{REGION}.stt.speech.microsoft.com/speech/recognition/conversation/"
           "cognitiveservices/v1?language=en-US&format=detailed")
    last = None
    for attempt in range(5):
        req = urllib.request.Request(url, data=audio, method="POST", headers={
            "Ocp-Apim-Subscription-Key": _key(), "Accept": "application/json",
            "Content-Type": "audio/wav; codecs=audio/pcm; samplerate=16000"})
        try:
            r = json.load(urllib.request.urlopen(req, timeout=60))
            CACHE.mkdir(parents=True, exist_ok=True)
            cp.write_text(json.dumps(r))
            return r
        except urllib.error.HTTPError as e:
            last = e
            time.sleep(3 * (attempt + 1) if e.code == 429 else 1.5)
        except Exception as e:
            last = e
            time.sleep(2)
    raise RuntimeError(f"azure stt failed for {wav_path}: {last}")


def word_errors(script, stt):
    """Word error rate of the transcript against the script, plus the recogniser's own confidence."""
    import re
    norm = lambda s: re.sub(r"[^a-z' ]", " ", s.lower()).split()
    ref = norm(script)
    nb = (stt.get("NBest") or [{}])[0]
    hyp = norm(nb.get("Lexical") or stt.get("DisplayText") or "")
    d = list(range(len(hyp) + 1))
    for i in range(1, len(ref) + 1):
        prev, d[0] = d[0], i
        for j in range(1, len(hyp) + 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (ref[i - 1] != hyp[j - 1]))
    return {"wer": d[len(hyp)] / max(1, len(ref)), "exact": ref == hyp, "hyp": " ".join(hyp),
            "confidence": nb.get("Confidence")}
