"""Kill test for the caller hand-off use case (PREREG step 4).

  caller_kill.py select    choose the 60 development clips (no model call)
  caller_kill.py hume      ask Hume
  caller_kill.py text      transcript judge (Azure speech-to-text, then Claude)
  caller_kill.py report
"""
import json
import re
import sys
import wave
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import azure  # noqa: E402
import caller  # noqa: E402
import hume  # noqa: E402

ROOT = caller.ROOT
SEL = ROOT / "labels" / "caller_kill_clips.json"
RES = ROOT / "results" / "private" / "caller_kill.json"
JUDGE_CACHE = ROOT / "cache" / "text_judge"
JUDGE_MODEL = "claude-opus-5-5"
GROUPS = {"neutral": ["neutral"], "slight": ["slightlyAngry"], "angry": ["angry", "veryAngry"]}


def select():
    rng = np.random.default_rng(762)
    pool = [r for r in caller.adults() if r["split"] == "dev" and r["dur"] >= 1.0 and r["emotion"]]
    chosen = {}
    for g, tags in GROUPS.items():
        P = [r for r in pool if r["emotion"] in tags]
        cap = 4 if g == "angry" else 2
        per_call, picked = Counter(), []
        for i in rng.permutation(len(P)):
            r = P[i]
            if per_call[r["call"]] >= cap or len(picked) >= 20:
                continue
            per_call[r["call"]] += 1
            picked.append(r["clip"])
        chosen[g] = sorted(picked)
        print(g, len(picked), "clips from", len(per_call), "calls")
    angry_calls = {c.rsplit("_", 1)[0] for c in chosen["angry"]}
    taken = set(chosen["neutral"])
    same = []
    for call in sorted(angry_calls):
        P = [r for r in pool if r["call"] == call and r["emotion"] == "neutral" and r["clip"] not in taken]
        for i in rng.permutation(len(P))[:2]:
            same.append(P[i]["clip"])
    chosen["same_caller_neutral"] = sorted(same)
    print("same_caller_neutral", len(same), "clips from", len({c.rsplit('_', 1)[0] for c in same}), "calls")
    SEL.write_text(json.dumps(chosen, indent=0))
    print(sum(len(v) for v in chosen.values()), "clips ->", SEL.relative_to(ROOT))


def groups():
    return json.loads(SEL.read_text())


def rows_selected():
    want = {c for v in groups().values() for c in v}
    return [r for r in caller.index() if r["clip"] in want]


def load():
    return {r["clip"]: r for r in json.loads(RES.read_text())} if RES.exists() else {}


def save(d):
    RES.write_text(json.dumps(list(d.values()), indent=1))


def run_hume():
    out = load()
    for r in rows_selected():
        resp, _ = hume.ask(ROOT / r["wav"], caller.CALLER_V1, context=caller.CONTEXT, tag="caller_kill")
        out.setdefault(r["clip"], {"clip": r["clip"]})["hume"] = caller.signals(resp)
    save(out)
    print(len(out), "clips | spent", f"${hume.spent_dollars():.4f}")


def stt_text(r):
    j = azure.transcribe(caller.wav16(r))
    best = (j.get("NBest") or [{}])[0]
    return (best.get("Display") or j.get("DisplayText") or "").strip()


def history(r, by_call):
    lines = []
    for t in by_call[r["call"]]:
        if t["turn"] >= r["turn"]:
            break
        lines.append(f"System: {t['prompt']}\nCaller (as the system's recogniser heard it): {t['asr_2006'] or '[nothing recognised]'}")
    return "\n".join(lines)


def judge(prompt, model=JUDGE_MODEL):
    import hashlib
    import anthropic
    JUDGE_CACHE.mkdir(parents=True, exist_ok=True)
    cp = JUDGE_CACHE / (hashlib.sha256((model + "\x00" + prompt).encode()).hexdigest()[:32] + ".json")
    if cp.exists():
        return json.loads(cp.read_text())
    client = anthropic.Anthropic(api_key=(Path.home() / ".accent-coach" / "anthropic.key").read_text().strip())
    resp = client.messages.create(model=model, max_tokens=2000, output_config={"effort": "low"},
                                  messages=[{"role": "user", "content": prompt}])
    text = "".join(b.text for b in resp.content if b.type == "text") if resp.stop_reason != "refusal" else ""
    m = re.search(r"\d+(\.\d+)?", text)
    out = {"p": min(100.0, float(m.group())) / 100 if m else None, "raw": text[:80], "stop": resp.stop_reason,
           "in": resp.usage.input_tokens, "out": resp.usage.output_tokens}
    cp.write_text(json.dumps(out))
    return out


ASK = ("A caller is on the phone with an automated bus information system. You only have text; you cannot hear the call.\n"
       "{body}\n\nA human listener hears this last caller turn and tags how the caller sounds: neutral, slightly angry, angry or very angry. "
       "Give the chance, from 0 to 100, that the listener tags it angry or very angry. Reply with the number only.")


def run_text():
    out = load()
    by_call = defaultdict(list)
    for r in caller.index():
        by_call[r["call"]].append(r)
    for v in by_call.values():
        v.sort(key=lambda t: t["turn"])
    tin = tout = 0
    for r in rows_selected():
        words = stt_text(r)
        last = f"System: {r['prompt']}\nCaller (transcript of this turn): {words or '[no words recognised]'}"
        a = judge(ASK.format(body="The last exchange:\n" + last))
        h = history(r, by_call)
        b = judge(ASK.format(body=("The call so far:\n" + h + "\n\n" if h else "") + "The last exchange:\n" + last))
        tin += a["in"] + b["in"]
        tout += a["out"] + b["out"]
        out.setdefault(r["clip"], {"clip": r["clip"]}).update({"stt": words, "text_turn": a["p"], "text_history": b["p"]})
    save(out)
    print(len(out), "clips | transcript judge tokens in", tin, "out", tout)


def auc(s, y):
    s, y = np.asarray(s, float), np.asarray(y, int)
    pos, neg = s[y == 1], s[y == 0]
    return float(((pos[:, None] > neg[None, :]).sum() + 0.5 * (pos[:, None] == neg[None, :]).sum()) / (len(pos) * len(neg)))


def loud(p):
    with wave.open(str(p)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(float) / 32768
    return 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9)


def report():
    out = load()
    R = [dict(r, **out[r["clip"]]) for r in rows_selected() if r["clip"] in out and "hume" in out[r["clip"]]]
    G = groups()
    grp = {c: g for g in ("neutral", "slight", "angry") for c in G[g]}
    same = [r for r in R if r["clip"] in set(G["same_caller_neutral"])]
    R_all, R = R, [r for r in R if r["clip"] in grp]
    rng = np.random.default_rng(762)

    def col(f, rows):
        return np.array([np.nan if f(r) is None else f(r) for r in rows], float)
    scorers = [
        ("Hume: upset score", lambda r: r["hume"]["upset"]),
        ("Hume: frustrated or angry", lambda r: r["hume"]["frustrated"]),
        ("Hume: raising voice", lambda r: r["hume"]["raised"]),
        ("Hume: slow and deliberate", lambda r: r["hume"]["deliberate"]),
        ("Hume: tone Irritated+Angry", lambda r: r["hume"]["tone"].get("Irritated", 0) + r["hume"]["tone"].get("Angry", 0)),
        ("system: re-prompts so far", lambda r: r["n_reprompts"]),
        ("system: rejections so far", lambda r: r["n_asr_rej"]),
        ("system: 1 - recogniser confidence", lambda r: None if r["asr_conf"] is None else 1 - r["asr_conf"]),
        ("transcript judge: this turn's words", lambda r: r.get("text_turn")),
        ("transcript judge: words + call so far", lambda r: r.get("text_history")),
        ("measured: loudness", lambda r: loud(ROOT / r["wav"])),
        ("measured: clip length", lambda r: r["dur"]),
    ]
    print(f"{len(R)} clips:", dict(Counter(grp.values())), "from", len({r['call'] for r in R}), "calls")
    for title, keep in (("angry or very angry against neutral", ("angry", "neutral")), ("slightly angry against neutral", ("slight", "neutral"))):
        S = [r for r in R if grp[r["clip"]] in keep]
        y = np.array([int(grp[r["clip"]] == keep[0]) for r in S])
        print(f"\nAUC, {title} ({int(y.sum())} against {int((1 - y).sum())}); interval from resampling clips")
        for name, f in scorers:
            s = col(f, S)
            ok = ~np.isnan(s)
            if ok.sum() < len(S) * 0.8 or len(set(y[ok])) < 2:
                print(f"   {name:40s} not available")
                continue
            bs = []
            idx = np.where(ok)[0]
            for _ in range(2000):
                i = rng.choice(idx, len(idx))
                if len(set(y[i])) == 2:
                    bs.append(auc(s[i], y[i]))
            print(f"   {name:40s} {auc(s[ok], y[ok]):.3f} [{np.percentile(bs, 2.5):.3f}, {np.percentile(bs, 97.5):.3f}]")
    print("\nmean by listener's tag:")
    print(f"   {'':8s} {'upset':>6s} {'frustr':>7s} {'raised':>7s} {'delib':>6s} {'to_sys':>7s} {'txt turn':>9s} {'txt hist':>9s} {'reprompts':>10s}")
    for g in GROUPS:
        S = [r for r in R if grp[r["clip"]] == g]
        m = lambda f: np.nanmean(col(f, S))  # noqa: E731
        print(f"   {g:8s} {m(lambda r: r['hume']['upset']):6.2f} {m(lambda r: r['hume']['frustrated']):7.2f} {m(lambda r: r['hume']['raised']):7.2f} "
              f"{m(lambda r: r['hume']['deliberate']):6.2f} {m(lambda r: r['hume']['to_system']):7.2f} {m(lambda r: r.get('text_turn')):9.2f} "
              f"{m(lambda r: r.get('text_history')):9.2f} {m(lambda r: r['n_reprompts']):10.2f}")
    print("\nsame caller: mean Hume upset on that call's angry turns against its own neutral turns")
    wins = n = 0
    for call in sorted({r["call"] for r in same}):
        a_ = [r["hume"]["upset"] for r in R if r["call"] == call and grp[r["clip"]] == "angry"]
        n_ = [r["hume"]["upset"] for r in R_all if r["call"] == call and (r in same or grp.get(r["clip"]) == "neutral")]
        if a_ and n_:
            n += 1
            wins += np.mean(a_) > np.mean(n_)
            print(f"   call {call}: angry {np.mean(a_):.2f} (n {len(a_)})  neutral {np.mean(n_):.2f} (n {len(n_)})")
    print(f"   angry above neutral in {wins} of {n} calls")
    R = R_all
    print("\nmedian Hume tokens", int(np.median([r["hume"]["tokens"] for r in R])), "| median latency", round(float(np.median([r["hume"]["latency"] for r in R])), 3), "s")


if __name__ == "__main__":
    {"select": select, "hume": run_hume, "text": run_text, "report": report}[sys.argv[1]]()
