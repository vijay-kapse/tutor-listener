"""Simple baselines from the waveform and the script alone: speaking rate and pauses.

This is the "pause count" a product team could ship in an afternoon without any model.
"""
import wave

import numpy as np


def features(wav_path, n_words):
    with wave.open(str(wav_path)) as w:
        sr = w.getframerate()
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64)
        if w.getnchannels() > 1:
            x = x.reshape(-1, w.getnchannels()).mean(axis=1)
    dur = len(x) / sr
    win, hop = int(0.025 * sr), int(0.010 * sr)
    n = max(1, 1 + (len(x) - win) // hop)
    rms = np.array([np.sqrt(np.mean(x[i * hop:i * hop + win] ** 2) + 1e-9) for i in range(n)])
    db = 20 * np.log10(rms + 1e-9)
    thr = np.percentile(db, 95) - 30.0          # speech = within 30 dB of the loud frames
    speech = db > thr
    idx = np.where(speech)[0]
    if len(idx) == 0:
        return {"dur": dur, "wps": 0.0, "pause_share": 1.0, "n_pauses": 0, "speech_s": 0.0}
    a, b = idx[0], idx[-1]
    inner = speech[a:b + 1]
    # internal silences of 200 ms or more
    pauses, run = [], 0
    for s in inner:
        if not s:
            run += 1
        else:
            if run * 0.010 >= 0.200:
                pauses.append(run * 0.010)
            run = 0
    span = (b - a + 1) * 0.010
    return {
        "dur": round(dur, 3),
        "wps": round(n_words / span, 3) if span > 0 else 0.0,     # words per second of the spoken span
        "pause_share": round(sum(pauses) / span, 4) if span > 0 else 0.0,
        "n_pauses": len(pauses),
        "speech_s": round(span - sum(pauses), 3),
    }
