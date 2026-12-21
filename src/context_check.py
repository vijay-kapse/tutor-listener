"""PREREG step 7: development turns re-scored under the official Pipecat reader's settings
(context = the system's last prompt, clip cut to its last 5 s). Development split only.
  context_check.py run     paid scoring (about 938 requests), resumable through the cache
  context_check.py report  compare with results/private/caller_dev_v2.json and run the frozen rule
"""
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402
import hume  # noqa: E402

ROOT = caller.ROOT
PRIV = ROOT / "results" / "private"
OUT = PRIV / "caller_dev_ctx.json"
CUT = ROOT / "data" / "lego_last5"
FFMPEG = "/Users/vkapse/.local/bin/ffmpeg"


def rows():
    base = json.loads((PRIV / "caller_dev_v2.json").read_text())
    rs = [r for r in caller.adults() if r["split"] == "dev" and r["clip"] in base]
    assert all(r["split"] == "dev" for r in rs)
    return rs, base


def clip_path(r):
    src = ROOT / r["wav"]
    if r["dur"] <= 5.0:
        return src
    CUT.mkdir(parents=True, exist_ok=True)
    dst = CUT / f"{r['clip']}.wav"
    if not dst.exists():
        subprocess.run([FFMPEG, "-v", "error", "-y", "-sseof", "-5", "-i", str(src), str(dst)], check=True)
    return dst


def run():
    rs, _ = rows()
    out = json.loads(OUT.read_text()) if OUT.exists() else {}
    fails = 0
    for i, r in enumerate(rs):
        if r["clip"] in out:
            continue
        ctx = (r.get("prompt") or "").strip()[:1000] or None
        try:
            resp, _ = hume.ask(clip_path(r), caller.CALLER_V2, context=ctx, tag="caller_dev_ctx")
            out[r["clip"]] = caller.signals2(resp)
        except Exception as e:  # noqa: BLE001
            fails += 1
            if fails <= 3:
                print("fail", r["clip"], str(e)[:120])
        if i % 100 == 0:
            OUT.write_text(json.dumps(out))
    OUT.write_text(json.dumps(out))
    print(f"{len(out)} of {len(rs)} done, {fails} failed | ledger ${hume.spent_dollars():.4f}")


def report():
    import numpy as np
    import caller_fit as cf
    import caller_rule as cr
    rs, base = rows()
    new = json.loads(OUT.read_text())
    both = [r["clip"] for r in rs if r["clip"] in new]
    lines = [f"STEP 7: {len(both)} development turns scored under both settings ({sum(r['dur'] > 5 for r in rs)} turns were cut to 5 s)"]
    for k in ("upset", "to_system", "frightened", "tearful", "frustrated"):
        d = np.array([new[c][k] - base[c][k] for c in both])
        lines.append(f"  {k:11s} mean change {d.mean():+.3f}   mean absolute change {abs(d).mean():.3f}   95th pct absolute {np.percentile(abs(d), 95):.3f}")
    P = json.loads((ROOT / "caller_rule.json").read_text())
    _, by_call, calls, kind, *_ = cf.build()
    def handed(src):
        res = {}
        for c in calls:
            outs = cr.run_call(by_call[c], P, src)
            s = outs[1] if isinstance(outs, tuple) else outs.get("summary", outs)
            res[c] = (s["handed"], outs[0] if isinstance(outs, tuple) else outs.get("turns", []))
        return res
    a, b = handed(base), handed(new)
    for name, h in (("stored CALLER_V2 answers", a), ("official-reader settings", b)):
        cnt = {k: sum(h[c][0] for c in calls if kind[c] == k) for k in ("HOT", "CLEAN", "GREY")}
        tot = {k: sum(kind[c] == k for c in calls) for k in ("HOT", "CLEAN", "GREY")}
        lines.append(f"  frozen rule, {name}: HOT {cnt['HOT']}/{tot['HOT']}  CLEAN {cnt['CLEAN']}/{tot['CLEAN']}  GREY {cnt['GREY']}/{tot['GREY']}")
    ta = {t["clip"]: t["action"] for c in calls for t in a[c][1] if t.get("clip")}
    tb = {t["clip"]: t["action"] for c in calls for t in b[c][1] if t.get("clip")}
    common = [c for c in both if c in ta and c in tb]
    ch = sum(ta[c] != tb[c] for c in common)
    lines.append(f"  turn actions changed: {ch} of {len(common)} = {ch / max(1, len(common)):.3f}")
    lines.append(f"  calls whose hand-off status changed: {sum(a[c][0] != b[c][0] for c in calls)} of {len(calls)}")
    txt = "\n".join(lines)
    (PRIV / "context_check_report.txt").write_text(txt + "\n")
    print(txt)


if __name__ == "__main__":
    {"run": run, "report": report}[sys.argv[1]]()
