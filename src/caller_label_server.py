"""Blind labeling page for real phone-caller clips. Shows the audio, what the phone system said just
before, and four inputs. No tags, no model output, no file names.

Run:  .venv/bin/python -I src/caller_label_server.py [port]      then open http://localhost:8771
      http://localhost:8771/?mode=practice            6 warm-up clips, not scored
      http://localhost:8771/?mode=repeat              30 of the 120 again, for self-consistency
      http://localhost:8771/?rater=NAME               a second listener

Labels append to labels/raters/<rater>.caller_<mode>.jsonl, one line per clip.
"""
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
import caller  # noqa: E402

ROOT = caller.ROOT
OUT = ROOT / "labels" / "raters"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8771
ROWS = {r["clip"]: r for r in caller.index()}


def clip_ids(mode):
    if mode == "practice":
        return json.loads((ROOT / "labels" / "caller_practice_clips.json").read_text())["clips"]
    t = json.loads((ROOT / "labels" / "caller_test_clips.json").read_text())
    if mode == "repeat":
        keep = set(t["repeat30"])
        return [c for c in t["clips"] if c in keep][::-1]
    return t["clips"]


def done_set(rater, mode):
    p = OUT / f"{rater}.caller_{mode}.jsonl"
    return {json.loads(line)["clip"] for line in p.open() if line.strip()} if p.exists() else set()


def safe(name):
    return "".join(ch for ch in name.lower() if ch.isalnum() or ch in "-_")[:40] or "vijay"


def safe_mode(m):
    return m if m in ("main", "practice", "repeat") else "main"


PAGE = r"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Listen and label</title><style>
:root{--ink:#16202b;--mute:#5b6876;--line:#d9dfe6;--bg:#f6f7f9;--card:#fff;--go:#0b5cab;--pick:#0b5cab}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:28px 20px 60px}
.top{display:flex;justify-content:space-between;align-items:baseline;color:var(--mute);font-size:14px}
.bar{height:4px;background:var(--line);border-radius:2px;margin:8px 0 22px}.bar i{display:block;height:4px;background:var(--go);border-radius:2px}
.intro{background:#eef3f9;border:1px solid var(--line);border-radius:10px;padding:12px 16px;margin-bottom:16px;font-size:15px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:22px}
.script{font-size:22px;font-weight:600;margin:2px 0 14px}
.play{display:flex;gap:10px;align-items:center;margin-bottom:10px}
button{font:inherit;border:1px solid var(--line);background:#fff;color:var(--ink);border-radius:8px;padding:9px 14px;cursor:pointer}
button:hover{border-color:#aab4c0}button.primary{background:var(--go);border-color:var(--go);color:#fff}
button.on{background:var(--pick);border-color:var(--pick);color:#fff}button:disabled{opacity:.45;cursor:default}
.q{padding:14px 0;border-top:1px solid var(--line)}.ask{font-weight:600;margin-bottom:8px}
.opts{display:flex;flex-wrap:wrap;gap:8px}.opts button{min-width:64px}kbd{font:12px ui-monospace,Menlo,monospace;color:var(--mute);margin-left:6px}
button.on kbd,button.primary kbd{color:#dbe8f6}input[type=text]{width:100%;font:inherit;padding:10px 12px;border:1px solid var(--line);border-radius:8px}
.foot{display:flex;justify-content:flex-end;margin-top:16px}
.hint{color:var(--mute);font-size:13px;margin-top:14px}.done{font-size:20px;padding:40px 0;text-align:center}
</style></head><body><main>
<div class="top"><span id="who"></span><span id="count"></span></div><div class="bar"><i id="prog" style="width:0"></i></div>
<div class="intro">Judge only what you hear. The same caller may appear more than once.</div>
<div id="app"></div>
<p class="hint">Space or R replays. Keys: 1-5 upset, Y/N hand-off, T toggles "can you hear the caller". Enter saves.</p>
</main><script>
const qs=new URLSearchParams(location.search),rater=qs.get('rater')||'vijay',mode=qs.get('mode')||'main';
let clip=null,ans={},plays=0,t0=0,audio=null;
const app=document.getElementById('app');
const U=['Not at all','2','3','4','Extremely'];
const btn=(grp,v,label,key,on)=>`<button data-g="${grp}" data-v="${v}" class="${on?'on':''}">${label}<kbd>${key}</kbd></button>`;
async function load(){const r=await (await fetch(`/api/next?rater=${encodeURIComponent(rater)}&mode=${mode}`)).json();
 document.getElementById('who').textContent=`${rater} \u00b7 ${mode==='main'?'main set':mode}`;
 document.getElementById('count').textContent=`${r.done} of ${r.total}`;document.getElementById('prog').style.width=(100*r.done/r.total)+'%';
 if(audio){audio.pause();audio=null}
 if(!r.clip){clip=null;app.innerHTML='<div class="card done">All done. Thank you.</div>';return}
 clip=r.clip;ans={to_system:true,note:''};plays=0;t0=Date.now();render();
 audio=new Audio('/audio/'+clip.id);audio.addEventListener('play',()=>plays++);audio.play().catch(()=>{})}
function render(){
 app.innerHTML=`<div class="card"><div class="play"><button class="primary" id="pl">Replay<kbd>space</kbd></button></div>
 <div style="color:var(--mute);font-size:13px">The phone system had just said:</div><div class="script" id="pr"></div>
 <div class="q"><div class="ask">How upset does the caller sound?</div><div class="opts">${U.map((u,i)=>btn('upset',i,u,i+1,ans.upset===i)).join('')}</div></div>
 <div class="q"><div class="ask">Would you hand this caller to a person now?</div><div class="opts">${btn('handoff',1,'Yes','Y',ans.handoff===1)}${btn('handoff',0,'No','N',ans.handoff===0)}</div></div>
 <div class="q"><div class="ask">Can you hear the caller speaking to the phone system?</div><div class="opts">${btn('to_system',1,'Yes','T',ans.to_system===true)}${btn('to_system',0,'No','T',ans.to_system===false)}</div></div>
 <div class="q"><div class="ask">Note (optional)</div><input type="text" id="note" maxlength="200" placeholder="short note"></div>
 <div class="foot"><button class="primary" id="save" disabled>Save and next<kbd>enter</kbd></button></div></div>`;
 document.getElementById('pr').textContent=clip.prompt||'(nothing recorded)';
 const n=document.getElementById('note');n.value=ans.note;n.oninput=()=>ans.note=n.value;
 document.getElementById('pl').onclick=replay;
 app.querySelectorAll('.opts button').forEach(b=>b.onclick=()=>set(b.dataset.g,+b.dataset.v));
 document.getElementById('save').onclick=save;check()}
function replay(){if(audio){audio.currentTime=0;audio.play()}}
function set(g,v){if(g==='to_system')v=!!v;ans[g]=v;const n=document.getElementById('note').value;ans.note=n;render();document.getElementById('note').value=n}
function ready(){return ans.upset!==undefined&&ans.handoff!==undefined}
function check(){document.getElementById('save').disabled=!ready()}
async function save(){if(!clip||!ready())return;
 const body={rater,mode,clip:clip.id,upset:ans.upset,handoff:ans.handoff,to_system:ans.to_system,note:(document.getElementById('note').value||'').trim(),plays,seconds:Math.round((Date.now()-t0)/1000)};
 await fetch('/api/label',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});load()}
document.addEventListener('keydown',e=>{if(!clip)return;const inNote=document.activeElement&&document.activeElement.id==='note';
 if(e.key==='Enter'){e.preventDefault();save();return}
 if(inNote){if(e.key==='Escape')document.activeElement.blur();return}
 if(e.code==='Space'||e.key.toLowerCase()==='r'){e.preventDefault();replay();return}
 const k=e.key.toLowerCase();
 if('12345'.includes(k)&&k)set('upset',+k-1);else if(k==='y')set('handoff',1);else if(k==='n')set('handoff',0);else if(k==='t')set('to_system',ans.to_system?0:1)});
load();
</script></body></html>"""


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="application/json"):
        data = body if isinstance(body, bytes) else body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        if u.path == "/":
            return self._send(200, PAGE, "text/html; charset=utf-8")
        if u.path == "/api/next":
            rater, mode = safe(q.get("rater", ["vijay"])[0]), safe_mode(q.get("mode", ["main"])[0])
            ids, done = clip_ids(mode), done_set(rater, mode)
            nxt = next((c for c in ids if c not in done), None)
            body = {"done": sum(c in done for c in ids), "total": len(ids),
                    "clip": ({"id": nxt, "prompt": ROWS[nxt].get("prompt") or ""} if nxt else None)}
            return self._send(200, json.dumps(body))
        if u.path.startswith("/audio/"):
            cid = u.path.split("/")[-1]
            if any(cid in clip_ids(m) for m in ("main", "practice")) and cid in ROWS:
                return self._send(200, (ROOT / ROWS[cid]["wav"]).read_bytes(), "audio/wav")
        self._send(404, "{}")

    def do_POST(self):
        if urlparse(self.path).path != "/api/label":
            return self._send(404, "{}")
        d = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
        rater, mode = safe(d.get("rater", "vijay")), safe_mode(d.get("mode", "main"))
        if d.get("clip") not in clip_ids(mode):
            return self._send(400, "{}")
        row = {"clip": d["clip"], "upset": d.get("upset"), "handoff": d.get("handoff"),
               "to_system": d.get("to_system"), "note": str(d.get("note", ""))[:200],
               "seconds": d.get("seconds"), "plays": d.get("plays"), "ts": time.strftime("%Y-%m-%dT%H:%M:%S")}
        OUT.mkdir(parents=True, exist_ok=True)
        with (OUT / f"{rater}.caller_{mode}.jsonl").open("a") as f:
            f.write(json.dumps(row) + "\n")
        self._send(200, "{}")


if __name__ == "__main__":
    print(f"labeling page: http://localhost:{PORT}  (practice: ?mode=practice)", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
