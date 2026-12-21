"""Blind labeling page for the language-tutor probe clips (PREREG Step 9). Shows progress, the audio and the inputs.
No clip id, file name, band, score, transcript or model output is sent to the page; requests use a list position.

Run:  .venv/bin/python -I src/duo_label_server.py [port]      then open http://localhost:8774
      http://localhost:8774/?rater=NAME                      a second listener

Clips: labels/duo_probe_clips.json  {"clips": [...]}   Audio: data/duo/clips/<clip>.wav
Labels append to labels/raters/<rater>.duo_probe.jsonl, one line per clip:
  {"clip", "kind": "confident" | "struggling" | "between" | "unsure", "slow_down": true | false, "plays", "ms", "ts"}
duo_score.py imports KINDS, out_path and label_row from here, so the format is defined once.
"""
import json
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent
LIST = ROOT / "labels" / "duo_probe_clips.json"
AUDIO = ROOT / "data" / "duo" / "clips"
OUT = ROOT / "labels" / "raters"
DEFAULT_PORT = 8774
KINDS = ("confident", "struggling", "between", "unsure")
SAFE_CLIP = re.compile(r"^[A-Za-z0-9_-]+$")


def clip_ids():
    return json.loads(LIST.read_text())["clips"]


def safe(name):
    return "".join(ch for ch in name.lower() if ch.isalnum() or ch in "-_")[:40] or "vijay"


def out_path(rater):
    return OUT / f"{rater}.duo_probe.jsonl"


def done_set(rater):
    p = out_path(rater)
    return {json.loads(line)["clip"] for line in p.open() if line.strip()} if p.exists() else set()


def label_row(clip, kind, slow_down, plays, ms, ts):
    """The one line written per label; the only place the file format is defined."""
    return {"clip": clip, "kind": kind, "slow_down": slow_down, "plays": int(plays or 0), "ms": int(ms or 0), "ts": int(ts)}


def audio_path(cid):
    if not SAFE_CLIP.match(str(cid)):
        return None
    p = AUDIO / f"{cid}.wav"
    return p if p.is_file() else None


PAGE = r"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Listen and label</title><style>
:root{--ink:#16202b;--mute:#5b6876;--line:#d9dfe6;--bg:#f6f7f9;--card:#fff;--go:#0b5cab}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:28px 20px 60px}
.top{text-align:right;color:var(--mute);font-size:14px}
.bar{height:4px;background:var(--line);border-radius:2px;margin:8px 0 22px}.bar i{display:block;height:4px;background:var(--go);border-radius:2px}
.intro{background:#eef3f9;border:1px solid var(--line);border-radius:10px;padding:12px 16px;margin-bottom:16px;font-size:15px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:22px}
button{font:inherit;border:1px solid var(--line);background:#fff;color:var(--ink);border-radius:8px;padding:9px 14px;cursor:pointer}
button:hover{border-color:#aab4c0}button.primary{background:var(--go);border-color:var(--go);color:#fff}
button.on{background:var(--go);border-color:var(--go);color:#fff}button:disabled{opacity:.45;cursor:default}
audio{width:100%;margin-bottom:6px}.bigplay{display:block;width:100%;font-size:20px;padding:16px;margin-bottom:10px}
.q{padding:14px 0;border-top:1px solid var(--line)}.ask{font-weight:600;margin-bottom:8px}
.opts{display:flex;flex-wrap:wrap;gap:10px}.opts.big button{flex:1;min-width:150px;font-size:20px;padding:18px 10px}
kbd{font:12px ui-monospace,Menlo,monospace;color:var(--mute);margin-left:6px}button.on kbd,button.primary kbd{color:#dbe8f6}
.foot{display:flex;justify-content:space-between;align-items:center;margin-top:16px}.note{color:#9a4b00;font-size:14px}
.hint{color:var(--mute);font-size:13px;margin-top:14px}.done{font-size:22px;padding:40px 0;text-align:center}
</style></head><body><main>
<div id="head"><div class="top"><span id="count"></span></div><div class="bar"><i id="prog" style="width:0"></i></div>
<div class="intro">Listen to the whole clip. Judge how the speaker sounds, not whether the English is correct.</div></div>
<div id="app"></div>
<p class="hint" id="hint">Space plays or replays. Keys: 1 / 2 / 3 / 4 for the first question, Y / N for the second. Enter saves.</p>
</main><script>
const rater=new URLSearchParams(location.search).get('rater')||'vijay';
let pos=null,ans={},plays=0,t0=0,heard=false,warn=false;
const app=document.getElementById('app');
const KIND=[['confident','Confident'],['struggling','Struggling'],['between','In between'],['unsure',"Can't tell"]];
async function load(){const r=await (await fetch('/api/next?rater='+encodeURIComponent(rater))).json();
 if(r.error){app.innerHTML='<div class="card">'+r.error+'</div>';return}
 document.getElementById('count').textContent=`${r.done} of ${r.total} done`;document.getElementById('prog').style.width=(100*r.done/Math.max(r.total,1))+'%';
 if(r.pos===null){pos=null;document.getElementById('head').style.display='none';document.getElementById('hint').style.display='none';
  app.innerHTML=`<div class="card done">Done. ${r.done} clips labelled.</div>`;return}
 pos=r.pos;ans={};plays=0;heard=false;warn=false;t0=Date.now();render(true)}
function render(first){
 const old=document.getElementById('au');const keep=old&&!first?old:null;
 app.innerHTML=`<div class="card"><div id="aslot"></div><button class="primary bigplay" id="bp" style="display:none">Play<kbd>space</kbd></button>
 <div class="q"><div class="ask">How does the speaker sound?</div><div class="opts big">${KIND.map((k,i)=>`<button data-g="kind" data-v="${k[0]}" class="${ans.kind===k[0]?'on':''}">${k[1]}<kbd>${i+1}</kbd></button>`).join('')}</div></div>
 <div class="q"><div class="ask">Should a tutor slow down or give a hint here?</div><div class="opts"><button data-g="slow" data-v="1" class="${ans.slow===true?'on':''}">Yes<kbd>Y</kbd></button><button data-g="slow" data-v="0" class="${ans.slow===false?'on':''}">No<kbd>N</kbd></button></div></div>
 <div class="foot"><span class="note" id="note">${warn?'Please play the clip to the end first.':''}</span><button class="primary" id="save">Save and next<kbd>enter</kbd></button></div></div>`;
 const slot=document.getElementById('aslot');
 if(keep)slot.appendChild(keep);else{const a=document.createElement('audio');a.id='au';a.controls=true;a.preload='auto';a.src='/audio/'+pos;
  a.addEventListener('play',()=>plays++);a.addEventListener('ended',()=>{heard=true;warn=false;const n=document.getElementById('note');if(n)n.textContent=''});
  slot.appendChild(a);const p=a.play();if(p&&p.catch)p.catch(()=>{document.getElementById('bp').style.display='block'})}
 document.getElementById('bp').onclick=()=>{document.getElementById('bp').style.display='none';replay()};
 app.querySelectorAll('.opts button').forEach(b=>b.onclick=()=>set(b.dataset.g,b.dataset.v));
 document.getElementById('save').onclick=save}
function replay(){const a=document.getElementById('au');if(a){a.currentTime=0;a.play().catch(()=>{})}}
function set(g,v){if(g==='kind')ans.kind=v;else ans.slow=(v==='1'||v===1);render(false)}
async function save(){if(pos===null)return;
 if(ans.kind===undefined||ans.slow===undefined){return}
 if(!heard){warn=true;document.getElementById('note').textContent='Please play the clip to the end first.';return}
 const body={rater,pos,kind:ans.kind,slow_down:ans.slow,plays,ms:Date.now()-t0};
 document.getElementById('save').disabled=true;
 const r=await fetch('/api/label',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const a=document.getElementById('au');if(a){a.pause();a.removeAttribute('src');a.load()}
 if(r.ok)load();else document.getElementById('note').textContent='Save failed. Try again.'}
document.addEventListener('keydown',e=>{if(pos===null||e.metaKey||e.ctrlKey||e.altKey)return;
 if(e.key==='Enter'){e.preventDefault();save();return}
 if(e.code==='Space'){e.preventDefault();replay();return}
 const k=e.key.toLowerCase();
 if(k==='1')set('kind','confident');else if(k==='2')set('kind','struggling');else if(k==='3')set('kind','between');else if(k==='4')set('kind','unsure');
 else if(k==='y')set('slow',1);else if(k==='n')set('slow',0)});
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

    def _audio(self, p):
        size = p.stat().st_size
        start, end, code = 0, size - 1, 200
        m = re.match(r"bytes=(\d*)-(\d*)$", self.headers.get("Range", "").strip())
        if m and (m.group(1) or m.group(2)):
            if m.group(1):
                start = int(m.group(1))
                end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
            else:
                start = max(size - int(m.group(2)), 0)
            if start >= size or start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            code = 206
        with p.open("rb") as f:
            f.seek(start)
            data = f.read(end - start + 1)
        self.send_response(code)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(len(data)))
        if code == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        try:
            if u.path == "/":
                return self._send(200, PAGE, "text/html; charset=utf-8")
            if u.path == "/api/next":
                rater = safe(q.get("rater", ["vijay"])[0])
                ids, done = clip_ids(), done_set(rater)
                nxt = next((i for i, c in enumerate(ids) if c not in done), None)
                return self._send(200, json.dumps({"done": sum(c in done for c in ids), "total": len(ids), "pos": nxt}))
            if u.path.startswith("/audio/"):
                ids = clip_ids()
                i = int(u.path.split("/")[-1])
                p = audio_path(ids[i]) if 0 <= i < len(ids) else None
                if p:
                    return self._audio(p)
        except (OSError, ValueError, KeyError, json.JSONDecodeError) as e:
            return self._send(200 if u.path == "/api/next" else 500, json.dumps({"error": "Clip list not ready."}))
        self._send(404, "{}")

    def do_POST(self):
        if urlparse(self.path).path != "/api/label":
            return self._send(404, "{}")
        try:
            d = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            ids = clip_ids()
            pos = d.get("pos")
            if not isinstance(pos, int) or isinstance(pos, bool) or not 0 <= pos < len(ids):
                return self._send(400, "{}")
            if d.get("kind") not in KINDS or not isinstance(d.get("slow_down"), bool):
                return self._send(400, "{}")
            rater, clip = safe(str(d.get("rater", "vijay"))), ids[pos]
            if clip in done_set(rater):
                return self._send(200, "{}")
            row = label_row(clip, d["kind"], d["slow_down"], d.get("plays"), d.get("ms"), time.time())
        except (OSError, ValueError, TypeError, json.JSONDecodeError):
            return self._send(400, "{}")
        OUT.mkdir(parents=True, exist_ok=True)
        with out_path(rater).open("a") as f:
            f.write(json.dumps(row) + "\n")
        self._send(200, "{}")


if __name__ == "__main__":
    PORT = int(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_PORT
    print(f"labeling page: http://localhost:{PORT}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
