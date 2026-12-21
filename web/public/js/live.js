// Live call: talk with the English conversation tutor, turn by turn (tap to talk, tap when done).
// After each learner turn: the six answers, S against the line, the decision, and the note the tutor was given.
import { S, $, esc, chip, gauge, answers, api, stopAudio } from "./ui.js";
import { Mic, micError } from "./rec.js";

const MAX_S = 15;
const L = { mode: "idle", listener: true, mic: null, token: null, history: [], log: [], stage: null, last: null, err: null, rec: false, raf: 0, voice: null, busy: false };

const secs = (ms) => (ms === undefined || ms === null ? "–" : `${(ms / 1000).toFixed(2)} s`);

function logHTML() {
  if (!L.log.length) return `<li class="intro"><ol>
    <li>The tutor greets you and asks a question.</li>
    <li>Tap to talk, answer in a sentence or two, then tap again.</li>
    <li>Watch the panel: what the listener heard, and the note the tutor got.</li>
    <li>Switch the listener off to hear the same tutor without it.</li></ol></li>`;
  return L.log.map((x) => {
    if (x.who === "tutor") return `<li class="turn tutor"><div class="who">Tutor${x.eased ? ` <span class="eased">eased off${x.speed && x.speed < 1 ? ` · voice ${x.speed}x` : ""}</span>` : ""}</div>
      <p>${esc(x.text)}</p>
      ${x.without ? `<div class="without"><span class="k">Without the note it would have said</span><p>${esc(x.without)}</p></div>` : ""}
      ${x.audio ? `<button type="button" class="link small" data-replay="${x.i}">Play again</button>` : ""}</li>`;
    if (x.who === "learner") return `<li class="turn learner"><div class="who">You ${x.decision ? chip(x.decision.action, x.decision.kind, "xs") : ""}</div>
      <p>${x.text ? esc(x.text) : `<span class="muted">${x.pending ? "Transcribing" : "No words recognised"}</span>`}</p></li>`;
    return `<li class="turn sys"><p>${esc(x.text)}</p></li>`;
  }).join("");
}

const STAGES = [["heard", "Transcript"], ["listened", "Listener"], ["reply", "Tutor reply"], ["done", "Voice"]];
function panelHTML() {
  if (L.mode === "idle" || L.mode === "nomic") return `<div class="empty"><h3>After each turn</h3><p class="muted">This panel shows the listener's six answers, the score against the line, the decision, and the exact note the tutor was given.</p></div>`;
  const st = L.stage;
  if (!L.last && !st) return `<div class="empty"><h3>Your turn</h3><p class="muted">Answer the tutor's question. Tap the button, speak for a few seconds, then tap again.</p></div>`;
  const prog = st ? `<ol class="stages" aria-label="Progress of this turn">${STAGES.map(([k, l]) => `<li class="${st.done.includes(k) ? "done" : st.now === k ? "now" : ""}">${l}${st.ms[k] !== undefined ? ` <span class="num muted">${secs(st.ms[k])}</span>` : ""}</li>`).join("")}</ol>` : "";
  const t = L.last;
  if (!t) return prog;
  const d = t.decision;
  return `${prog}
    <div class="lp-head"><div class="k">${t.listener ? "Last turn" : "Last turn · listener off, for comparison"}</div>${d ? chip(d.action, d.kind) : `<span class="chip none">No decision</span>`}</div>
    ${t.listener_error ? `<p class="err">The listener did not answer (${esc(t.listener_error)}). The tutor got the transcript only.</p>` : ""}
    ${d ? gauge(d.S, d.T) : ""}
    <div class="told ${t.note_sent ? "on" : ""}"><div class="told-h">${t.listener ? "Note given to the tutor" : "Listener off: no note was given"}</div>
      ${t.note_sent ? `<p class="note">${esc(t.note_sent)}</p>` : t.listener ? `<p class="muted">Nothing was added. The tutor carried on.</p>` : t.note_would ? `<p class="muted">It would have said: ${esc(t.note_would)}</p>` : `<p class="muted">The rule said carry on, so nothing would have been added.</p>`}</div>
    ${t.answers ? `<details class="all6"><summary>All six answers</summary>${answers(t.answers, { compact: true })}</details>` : ""}
    ${t.timings ? `<dl class="meta tight">
      <div><dt>Listener</dt><dd class="num">${secs(t.timings.listener)}</dd></div>
      <div><dt>Transcript</dt><dd class="num">${secs(t.timings.transcript)}</dd></div>
      <div><dt>Tutor reply</dt><dd class="num">${secs(t.timings.reply)}</dd></div>
      <div><dt>Voice</dt><dd class="num">${secs(t.timings.voice)}</dd></div>
      <div><dt>Turn total</dt><dd class="num">${secs(t.timings.total)}</dd></div>
      ${t.cost_usd ? `<div><dt>Listener cost</dt><dd class="num">$${t.cost_usd.toFixed(5)}</dd></div>` : ""}
    </dl><p class="small muted">The listener and the transcript run at the same time.</p>` : ""}`;
}

function controlsHTML() {
  if (L.mode === "nomic") return `<div class="err-box" role="alert"><h3>No microphone</h3><p>${esc(L.err)}</p><p><a class="btn" href="#upload">Use Upload &amp; ask instead</a></p></div>`;
  if (L.mode === "idle") return `<button type="button" class="btn primary lg" data-act="start">Start the practice call</button>
    <p class="small muted">Your browser will ask for the microphone. Each turn is up to ${MAX_S} seconds.</p>${L.err ? `<p class="err" role="alert">${esc(L.err)}</p>` : ""}`;
  if (L.mode === "starting") return `<button type="button" class="btn primary lg" disabled>Connecting</button>`;
  const talk = L.rec
    ? `<button type="button" class="talk on" data-act="talk" aria-label="Done talking"><span class="lvl" aria-hidden="true"><i id="lv"></i></span><span id="rect">0.0 s</span><span>Tap when done</span></button>`
    : `<button type="button" class="talk" data-act="talk" ${L.busy ? "disabled" : ""}>${L.busy ? "Tutor is replying" : "Tap to talk"}</button>`;
  return `${talk}<div class="call-row"><span class="small muted">Space bar works too.</span><button type="button" class="link small" data-act="end">End call</button></div>${L.err ? `<p class="err" role="alert">${esc(L.err)}</p>` : ""}`;
}

function draw(parts = ["log", "ctl", "panel"]) {
  if (S.view !== "live") return;
  if (parts.includes("log")) { const l = $("#log"); l.innerHTML = logHTML(); l.scrollTop = l.scrollHeight; }
  if (parts.includes("ctl")) $("#ctl").innerHTML = controlsHTML();
  if (parts.includes("panel")) $("#panel").innerHTML = panelHTML();
}

export function renderLive(main) {
  const cfg = S.D.live;
  main.innerHTML = `
  <header class="phead">
    <h1>Live call</h1>
    <p class="lede">Have a short conversation with an English tutor. After each of your turns you see what the listener heard and what the tutor was told. When it says ease off, the tutor's next reply gets shorter and simpler, offers a starter phrase, and for "slow down" is spoken more slowly.</p>
  </header>
  ${cfg.configured ? "" : `<div class="err-box"><h3>The live call is not set up on this server</h3><p>Use <a href="#upload">Upload &amp; ask</a> instead.</p></div>`}
  <div class="live ${cfg.configured ? "" : "off"}">
    <section class="call" aria-label="Conversation">
      <div class="call-top">
        <span class="k">Conversation</span>
        <label class="switch"><input type="checkbox" id="lsw" ${L.listener ? "checked" : ""}><span class="sw" aria-hidden="true"></span><span>Listener ${L.listener ? "on" : "off"}</span></label>
      </div>
      <ol class="log" id="log" aria-live="polite"></ol>
      <div class="ctl" id="ctl"></div>
    </section>
    <aside class="lpanel" id="panel" aria-live="polite" aria-label="What the listener heard"></aside>
  </div>`;
  if (!Mic.supported() && L.mode === "idle") { L.mode = "nomic"; L.err = "This browser cannot record from a microphone here."; }
  draw();
  $("#lsw").onchange = (e) => { L.listener = e.target.checked; e.target.parentElement.lastElementChild.textContent = `Listener ${L.listener ? "on" : "off"}`; };
  main.onclick = (e) => {
    const r = e.target.closest("[data-replay]"); if (r) { const x = L.log[+r.dataset.replay]; if (x && x.audio) playVoice(x.audio); return; }
    const b = e.target.closest("[data-act]"); if (!b) return;
    const a = b.dataset.act;
    if (a === "start") start();
    else if (a === "talk") (L.rec ? done() : talk());
    else if (a === "end") end();
  };
  main.onkeydown = (e) => {
    if (e.code !== "Space" || L.mode !== "call" || e.target.closest("input,button,a")) return;
    e.preventDefault(); L.rec ? done() : talk();
  };
}

function playVoice(b64) {
  stopAudio();
  if (L.voice) L.voice.pause();
  L.voice = new Audio(`data:audio/mpeg;base64,${b64}`);
  L.voice.play().catch(() => {});
}

async function start() {
  L.err = null; L.mode = "starting"; draw(["ctl"]);
  try { L.mic = new Mic(); await L.mic.open(); }
  catch (x) { L.mic = null; L.mode = "nomic"; L.err = micError(x); draw(); return; }
  try {
    const r = await api("/api/turn?op=start", { method: "POST" });
    const j = await r.json();
    if (!r.ok) throw new Error(j.message || "The call could not start.");
    L.token = j.token; L.history = []; L.last = null; L.stage = null;
    L.log = [{ who: "tutor", text: j.greeting, audio: j.audio, i: 0 }];
    L.mode = "call"; draw();
    if (j.audio) playVoice(j.audio);
  } catch (x) { L.mic.close(); L.mic = null; L.mode = "idle"; L.err = x.message === "login" ? null : x.message; draw(); }
}

function talk() {
  if (L.mode !== "call" || L.busy || !L.mic) return;
  if (L.voice) L.voice.pause();
  L.err = null; L.mic.start(); L.rec = true; draw(["ctl"]);
  const tick = () => {
    if (!L.rec) return;
    const s = L.mic.seconds, t = $("#rect"), lv = $("#lv");
    if (t) t.textContent = `${s.toFixed(1)} s`;
    if (lv) lv.style.transform = `scaleX(${Math.min(1, L.mic.level * 3)})`;
    if (s >= MAX_S) return done();
    L.raf = requestAnimationFrame(tick);
  };
  tick();
  $("#ctl .talk")?.focus();
}

function done() {
  cancelAnimationFrame(L.raf); L.rec = false;
  const r = L.mic.stop();
  if (!r || r.seconds < 1) { L.err = "That was under a second. Tap, speak, then tap again."; draw(["ctl"]); return; }
  sendTurn(r.blob);
}

async function sendTurn(blob) {
  L.busy = true; L.err = null;
  const me = { who: "learner", text: null, pending: true, decision: null };
  L.log.push(me);
  L.stage = { now: "heard", done: [], ms: {} };
  draw();
  const f = new FormData();
  f.append("file", blob, "turn.wav");
  f.append("state", JSON.stringify({ token: L.token, history: L.history, listener: L.listener }));
  let turn = {}, rep = null;
  try {
    const r = await api("/api/turn", { method: "POST", body: f });
    if (!r.ok || !r.body || !(r.headers.get("content-type") || "").includes("ndjson")) {
      const j = await r.json().catch(() => ({}));
      if (j.stage === "short") throw new Error("That was under a second. Tap, speak, then tap again.");
      throw new Error(j.message || j.error || "That turn did not go through. Try again.");
    }
    const rd = r.body.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done: end } = await rd.read();
      if (end) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        if (m.stage === "error") throw new Error(m.message);
        if (m.stage === "heard") { me.text = m.transcript; me.pending = false; L.stage.done.push("heard"); L.stage.ms.heard = m.ms; L.stage.now = "listened"; draw(["log", "panel"]); }
        if (m.stage === "listened") {
          turn = { ...m }; me.decision = m.decision; L.last = turn;
          L.stage.done.push("listened"); L.stage.ms.listened = m.ms; L.stage.now = "reply"; draw(["log", "panel"]);
        }
        if (m.stage === "reply") { rep = m; L.stage.done.push("reply"); L.stage.ms.reply = m.ms; L.stage.now = "done"; draw(["panel"]); }
        if (m.stage === "done") {
          L.stage.done.push("done"); L.stage.ms.done = m.timings.voice;
          turn.timings = m.timings; L.last = turn; L.token = m.token || L.token;
          L.history.push({ role: "learner", text: me.text || "", note: turn.note_sent || null });
          L.history.push({ role: "tutor", text: rep.reply });
          L.log.push({ who: "tutor", text: rep.reply, audio: m.audio, i: L.log.length, eased: !!turn.note_sent, speed: rep.speed, without: rep.without_note });
          L.stage = null;
          draw();
          if (m.audio) playVoice(m.audio);
        }
      }
    }
  } catch (x) {
    if (me.pending) L.log.pop();
    L.stage = null;
    if (x.message !== "login") L.err = x.message || "That turn did not go through. Try again.";
  }
  L.busy = false; draw(["ctl", "log", "panel"]);
}

function end() {
  if (L.rec) { cancelAnimationFrame(L.raf); L.rec = false; }
  if (L.mic) { L.mic.close(); L.mic = null; }
  if (L.voice) L.voice.pause();
  L.log.push({ who: "sys", text: "Call ended." });
  L.mode = "idle"; L.busy = false; L.stage = null;
  draw();
}
export function leaveLive() { if (L.mode === "call") end(); }
