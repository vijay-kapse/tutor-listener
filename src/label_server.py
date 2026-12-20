"""Blind labeling page. Shows a clip and its script, nothing else: no expert scores, no model output.

Run:  .venv/bin/python src/label_server.py            then open http://localhost:8770
      http://localhost:8770/?mode=practice            6 warm-up clips, not scored
      http://localhost:8770/?mode=repeat              30 of the 130 again, for self-consistency
      http://localhost:8770/?rater=NAME               a second listener

Labels append to labels/raters/<rater>.<mode>.jsonl, one line per clip.
"""
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "labels" / "raters"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8770


def clips_for(mode):
    if mode == "practice":
        return json.load(open(ROOT / "labels" / "practice_clips.json"))["clips"]
    t = json.load(open(ROOT / "labels" / "test_clips.json"))
    if mode == "repeat":
        keep = set(t["repeat30"])
        return [c for c in t["clips"] if c["utt"] in keep][::-1]
    return t["clips"]


def done_set(rater, mode):
    p = OUT / f"{rater}.{mode}.jsonl"
    return {json.loads(line)["utt"] for line in p.open()} if p.exists() else set()


def safe(name):
    return "".join(ch for ch in name.lower() if ch.isalnum() or ch in "-_")[:40] or "vijay"


PAGE = r"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Listen and label</title><style>
:root{--ink:#16202b;--mute:#5b6876;--line:#d9dfe6;--bg:#f6f7f9;--card:#fff;--go:#0b5cab;--pick:#0b5cab}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:28px 20px 60px}
.top{display:flex;justify-content:space-between;align-items:baseline;color:var(--mute);font-size:14px}
.bar{height:4px;background:var(--line);border-radius:2px;margin:8px 0 22px}.bar i{display:block;height:4px;background:var(--go);border-radius:2px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:22px}
.script{font-size:24px;font-weight:600;letter-spacing:.2px;margin:2px 0 14px}
.play{display:flex;gap:10px;align-items:center;margin-bottom:6px}
button{font:inherit;border:1px solid var(--line);background:#fff;color:var(--ink);border-radius:8px;padding:9px 14px;cursor:pointer}
button:hover{border-color:#aab4c0}button.primary{background:var(--go);border-color:var(--go);color:#fff}
button.on{background:var(--pick);border-color:var(--pick);color:#fff}button:disabled{opacity:.45;cursor:default}
.q{padding:14px 0;border-top:1px solid var(--line)}.q.cur .ask{color:var(--go)}.ask{font-weight:600;margin-bottom:8px}
.opts{display:flex;flex-wrap:wrap;gap:8px}.opts button{min-width:64px}kbd{font:12px ui-monospace,Menlo,monospace;color:var(--mute);margin-left:6px}
button.on kbd{color:#dbe8f6}input[type=text]{width:100%;font:inherit;padding:10px 12px;border:1px solid var(--line);border-radius:8px}
.foot{display:flex;justify-content:space-between;align-items:center;margin-top:16px;color:var(--mute);font-size:14px}
.hint{color:var(--mute);font-size:13px;margin-top:14px}.done{font-size:20px;padding:40px 0;text-align:center}
</style></head><body><main>
<div class="top"><span id="who"></span><span id="count"></span></div><div class="bar"><i id="prog" style="width:0"></i></div>
<div id="app"></div>
<p class="hint">Space replays the clip. Number or letter keys answer the highlighted question. Enter saves once the note is written. You see only the clip and its script: no scores from anyone.</p>
</main><script>
const qs=new URLSearchParams(location.search),rater=qs.get('rater')||'vijay',mode=qs.get('mode')||'main';
const Q=[
 {id:'understand',ask:'How easy is this speech to understand?',opts:[['1','Not at all'],['2','2'],['3','3'],['4','4'],['5','Extremely']]},
 {id:'words_clear',ask:'Is every word in the script said clearly enough to recognise?',opts:[['y','Yes'],['n','No']]},
 {id:'pace',ask:'How fast is the speaker talking?',opts:[['s','Slow'],['m','Moderate'],['f','Fast']]},
 {id:'pause',ask:'Does the speaker stop or hesitate inside the sentence?',opts:[['y','Yes'],['n','No']]},
 {id:'monotone',ask:'Does the speaker sound monotone?',opts:[['y','Yes'],['n','No']]},
 {id:'decision',ask:'Your call as the coach for this attempt:',opts:[['p','Pass'],['r','Repeat']]}];
let clip=null,ans={},cur=0,plays=0,t0=0,audio=null;
const app=document.getElementById('app');
async function load(){const r=await (await fetch(`/api/next?rater=${rater}&mode=${mode}`)).json();
 document.getElementById('who').textContent=`${rater} · ${mode==='main'?'held-out set':mode}`;
 document.getElementById('count').textContent=`${r.done} of ${r.total}`;document.getElementById('prog').style.width=(100*r.done/r.total)+'%';
 if(!r.clip){app.innerHTML='<div class="card done">All done. Thank you.</div>';return}
 clip=r.clip;ans={};cur=0;plays=0;t0=Date.now();render();audio=new Audio('/audio/'+clip.utt);audio.addEventListener('play',()=>plays++);audio.play().catch(()=>{})}
function render(){const sc=clip.text.charAt(0)+clip.text.slice(1).toLowerCase();
 app.innerHTML=`<div class="card"><div class="play"><button class="primary" id="pl">Play <kbd style="color:#dbe8f6">space</kbd></button><span style="color:var(--mute)">${clip.dur.toFixed(1)} s</span></div>
 <div style="color:var(--mute);font-size:13px">The learner was asked to read:</div><div class="script">${sc}</div>
 ${Q.map((q,i)=>`<div class="q ${i===cur?'cur':''}" data-i="${i}"><div class="ask">${q.ask}</div><div class="opts">${q.opts.map(o=>`<button data-q="${q.id}" data-v="${o[1]}" class="${ans[q.id]===o[1]?'on':''}">${o[1]}<kbd>${o[0]}</kbd></button>`).join('')}</div></div>`).join('')}
 <div class="q ${cur>=Q.length?'cur':''}"><div class="ask">What did you hear? One line.</div><input type="text" id="note" maxlength="200" placeholder="e.g. choppy after 'going', last word swallowed" value="${(ans.note||'').replace(/"/g,'&quot;')}"></div>
 <div class="foot"><label><input type="checkbox" id="bad" ${ans.bad?'checked':''}> recording too poor to judge</label><button class="primary" id="save" disabled>Save and next <kbd style="color:#dbe8f6">enter</kbd></button></div></div>`;
 document.getElementById('pl').onclick=()=>{audio.currentTime=0;audio.play()};
 app.querySelectorAll('.opts button').forEach(b=>b.onclick=()=>pick(b.dataset.q,b.dataset.v));
 const n=document.getElementById('note');n.oninput=()=>{ans.note=n.value;check()};document.getElementById('bad').onchange=e=>{ans.bad=e.target.checked;check()};
 document.getElementById('save').onclick=save;check();if(cur>=Q.length)n.focus()}
function pick(q,v){ans[q]=v;const i=Q.findIndex(x=>x.id===q);cur=Math.max(cur,i+1);while(cur<Q.length&&ans[Q[cur].id])cur++;render()}
function ready(){return (ans.bad||Q.every(q=>ans[q.id]))&&(ans.note||'').trim().length>=3}
function check(){const s=document.getElementById('save');if(s)s.disabled=!ready()}
async function save(){if(!ready())return;const body={rater,mode,utt:clip.utt,...ans,plays,seconds:Math.round((Date.now()-t0)/1000)};
 await fetch('/api/label',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});if(audio)audio.pause();load()}
document.addEventListener('keydown',e=>{if(!clip)return;const inNote=document.activeElement&&document.activeElement.id==='note';
 if(e.key==='Enter'){e.preventDefault();save();return}
 if(inNote){if(e.key==='Escape')document.activeElement.blur();return}
 if(e.code==='Space'){e.preventDefault();audio.currentTime=0;audio.play();return}
 if(cur<Q.length){const o=Q[cur].opts.find(o=>o[0]===e.key.toLowerCase());if(o){e.preventDefault();pick(Q[cur].id,o[1])}}});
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
            rater, mode = safe(q.get("rater", ["vijay"])[0]), safe(q.get("mode", ["main"])[0])
            clips, done = clips_for(mode), done_set(rater, mode)
            nxt = next((c for c in clips if c["utt"] not in done), None)
            body = {"done": sum(c["utt"] in done for c in clips), "total": len(clips),
                    "clip": ({"utt": nxt["utt"], "text": nxt["text"], "dur": nxt["dur"]} if nxt else None)}
            return self._send(200, json.dumps(body))
        if u.path.startswith("/audio/"):
            utt = safe(u.path.split("/")[-1])
            for mode in ("main", "practice"):
                for c in clips_for(mode):
                    if c["utt"] == utt:
                        return self._send(200, (ROOT / c["wav"]).read_bytes(), "audio/wav")
        self._send(404, "{}")

    def do_POST(self):
        if urlparse(self.path).path != "/api/label":
            return self._send(404, "{}")
        d = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
        rater, mode = safe(d.get("rater", "vijay")), safe(d.get("mode", "main"))
        d["t"] = time.strftime("%Y-%m-%dT%H:%M:%S")
        OUT.mkdir(parents=True, exist_ok=True)
        with (OUT / f"{rater}.{mode}.jsonl").open("a") as f:
            f.write(json.dumps(d) + "\n")
        self._send(200, "{}")


if __name__ == "__main__":
    print(f"labeling page: http://localhost:{PORT}  (practice: ?mode=practice)", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
