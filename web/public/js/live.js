// Live call: talk with the English conversation tutor, turn by turn (tap to talk, tap when done).
// Each learner turn is drawn as words in time; after it, the listener's answers, the struggle score, the decision,
// the note, and the tutor's reply with the note beside the reply it would have given without it.
import { S, $, esc, chip, scoreline, answers, api, stopAudio } from "./ui.js";
import { witHTML, mountWit, peaksOf, setWit, witPlaying } from "./wit.js";
import { Mic, micError, toMono16k } from "./rec.js";

const MAX_S = 15;
const L = { mode: "idle", listener: true, mic: null, token: null, history: [], log: [], stage: null, last: null, err: null, rec: false, raf: 0, voice: null, busy: false, n: 0 };
const secs = (ms) => (ms === undefined || ms === null ? "–" : `${(ms / 1000).toFixed(2)} s`);

function logHTML() {
  if (!L.log.length) return `<li><ol class="intro-steps">
    <li>The tutor greets you and asks a question.</li>
    <li>Tap to talk, answer in a sentence or two, then tap again.</li>
    <li>Your turn appears as words in time; the panel shows what the listener heard and the line the tutor got.</li>
    <li>Switch the listener off to hear the same tutor without it.</li></ol></li>`;
  return L.log.map((x) => {
    if (x.who === "tutor") {
      if (x.without) return `<li class="turn tutor"><div class="who">Tutor <span class="chip ease sm">eased off${x.speed && x.speed < 1 ? ` · voice ${x.speed}x` : ""}</span></div>
        <div class="pair2"><div class="sent"><p class="k">With the listener · sent</p><p class="say">${esc(x.text)}</p>${countLine(x.text, x.dur)}
          ${x.audio ? `<button type="button" class="linkbtn" data-replay="${x.i}">Play</button>` : ""}</div>
        <div><p class="k">Without the listener · not sent</p><p class="say muted">${esc(x.without)}</p>${countLine(x.without, x.durW)}
          ${x.audioW ? `<button type="button" class="linkbtn" data-replayw="${x.i}">Play</button>` : ""}</div></div></li>`;
      return `<li class="turn tutor"><div class="who">Tutor</div><p class="say">${esc(x.text)}</p>${x.audio ? `<button type="button" class="linkbtn" data-replay="${x.i}">Play again</button>` : ""}</li>`;
    }
    if (x.who === "learner") return `<li class="turn learner"><div class="who">You ${x.decision ? chip(x.decision.action, x.decision.kind, "sm") : ""}${x.url ? `<button type="button" class="linkbtn" data-mine="${x.i}">play</button>` : ""}</div>
      ${x.peaks ? witHTML({ peaks: x.peaks, dur: x.seconds, words: x.pending ? undefined : x.words || [], size: "md", id: `wl-${x.i}` }) : ""}
      <p class="reads"><span class="k">The tutor reads</span>&nbsp; ${x.text ? esc(x.text) : `<span class="muted">${x.pending ? "transcribing" : "no words recognised"}</span>`}</p></li>`;
    return `<li class="turn"><p class="muted small">${esc(x.text)}</p></li>`;
  }).join("");
}

const STAGES = [["heard", "Transcript"], ["listened", "Listener"], ["reply", "Tutor reply"], ["done", "Voice"]];
// Words, seconds of voice, and words a minute under a reply.
const nWords = (t) => (String(t || "").match(/[A-Za-z0-9']+/g) || []).length;
function countLine(t, d) {
  const n = nWords(t);
  return `<p class="counts mono">${n} words${d ? ` · ${d.toFixed(1)} s · ${Math.round((n / d) * 60)} words a minute` : ""}</p>`;
}
function durOf(b64) {
  return new Promise((ok) => { const a = new Audio(); a.preload = "metadata"; a.onloadedmetadata = () => ok(isFinite(a.duration) ? a.duration : null); a.onerror = () => ok(null); a.src = `data:audio/mpeg;base64,${b64}`; });
}
function panelHTML() {
  if (L.mode === "idle" || L.mode === "nomic") return `<div class="empty" style="min-height:300px"><h3>After each turn</h3><p class="muted">The listener's six answers, the struggle score against the line, the decision, and the exact line the tutor was given.</p></div>`;
  const st = L.stage;
  const prog = st ? `<ol class="stages" aria-label="Progress of this turn">${STAGES.map(([k, l]) => `<li class="${st.done.includes(k) ? "done" : st.now === k ? "now" : ""}">${l}${st.ms[k] !== undefined ? ` <span class="num">${secs(st.ms[k])}</span>` : ""}</li>`).join("")}</ol>` : "";
  const t = L.last;
  if (!t) return prog || `<div class="empty" style="min-height:300px"><h3>Your turn</h3><p class="muted">Answer the tutor's question: tap, speak for a few seconds, tap again.</p></div>`;
  const d = t.decision;
  return `${prog}
    <div class="rhead"><p class="k">${t.listener ? "Last turn" : "Last turn · listener off"}</p>${d ? chip(d.action, d.kind) : `<span class="chip none">No decision</span>`}</div>
    ${t.listener_error ? `<p class="err">The listener did not answer (${esc(t.listener_error)}). The tutor got the transcript only.</p>` : ""}
    ${d ? `<div><p class="k" style="margin-bottom:6px">Struggle score</p>${scoreline(d.S, d.T)}</div>` : ""}
    <div class="told ${t.note_sent ? "on" : ""}"><p class="k">${t.listener ? "Line given to the tutor" : "Listener off: no line given"}</p>
      ${t.note_sent ? `<p class="note">${esc(t.note_sent)}</p>` : t.listener ? `<p class="note muted">Nothing. The tutor carried on.</p>` : t.note_would ? `<p class="note muted">It would have said: ${esc(t.note_would)}</p>` : `<p class="note muted">The rule said carry on, so nothing would have been added.</p>`}</div>
    ${t.answers ? `<details><summary class="linkbtn">All six answers, every option</summary>${answers(t.answers, { compact: true })}</details>` : ""}
    ${t.timings ? `<dl class="meta">
      <div><dt>Listener</dt><dd>${secs(t.timings.listener)}</dd></div><div><dt>Transcript</dt><dd>${secs(t.timings.transcript)}</dd></div>
      <div><dt>Tutor reply</dt><dd>${secs(t.timings.reply)}</dd></div><div><dt>Voice</dt><dd>${secs(t.timings.voice)}</dd></div>
      <div><dt>Turn total</dt><dd>${secs(t.timings.total)}</dd></div>${t.cost_usd ? `<div><dt>Listener cost</dt><dd>$${t.cost_usd.toFixed(5)}</dd></div>` : ""}
    </dl><p class="xs muted">The listener and speech recognition run at the same time.</p>` : ""}`;
}

function controlsHTML() {
  if (L.mode === "nomic") return `<div class="errbox" role="alert"><h3>No microphone</h3><p>${esc(L.err)}</p><p><a class="btn" href="#upload">Use Upload &amp; ask instead</a></p></div>`;
  if (L.mode === "idle") return `<button type="button" class="btn primary lg" data-act="start">Start the practice call</button>
    <p class="hint">Your browser will ask for the microphone. Each turn is up to ${MAX_S} seconds.</p>${L.err ? `<p class="err" role="alert">${esc(L.err)}</p>` : ""}`;
  if (L.mode === "starting") return `<button type="button" class="btn primary lg" disabled>Connecting</button>`;
  const talk = L.rec
    ? `<button type="button" class="talk on" data-act="talk" aria-label="Done talking"><span class="lvl" aria-hidden="true"><i id="lv"></i></span><span id="rect" class="mono">0.0 s</span><span>Tap when done</span></button>`
    : `<button type="button" class="talk" data-act="talk" ${L.busy ? "disabled" : ""}>${L.busy ? "The tutor is replying" : "Tap to talk"}</button>`;
  return `${talk}<div class="callrow"><span class="xs muted">The space bar works too.</span><button type="button" class="linkbtn" data-act="end">End call</button></div>${L.err ? `<p class="err" role="alert">${esc(L.err)}</p>` : ""}`;
}

function draw(parts = ["log", "ctl", "panel"]) {
  if (S.view !== "live") return;
  if (parts.includes("log")) { const l = $("#log"); l.innerHTML = logHTML(); mountWit(l); l.scrollTop = l.scrollHeight; }
  if (parts.includes("ctl")) $("#ctl").innerHTML = controlsHTML();
  if (parts.includes("panel")) $("#panel").innerHTML = panelHTML();
}

export function renderLive(main) {
  const cfg = S.D.live;
  main.innerHTML = `<div class="page">
  <header class="phead"><h1>Live <em>call.</em></h1>
    <p class="lede">A short conversation with an English tutor, in your own voice. After each of your turns you see your words in time, what the listener heard, and what the tutor was told. When the rule says ease off, the tutor's next reply is one short sentence and one yes-or-no question (for "simpler words" it also offers the start of an answer), and for "slow down" it is spoken more slowly. Beside it: what the tutor would have said without the listener.</p></header>
  ${cfg.configured ? "" : `<div class="errbox"><h3>The live call is not set up on this server</h3><p>Use <a href="#upload">Upload &amp; ask</a> instead.</p></div>`}
  <div class="live">
    <section class="call" aria-label="Conversation">
      <div class="call-top"><span class="k">Conversation</span>
        <label class="switch"><input type="checkbox" id="lsw" ${L.listener ? "checked" : ""}><span class="sw" aria-hidden="true"></span><span id="lswt">Listener ${L.listener ? "on" : "off"}</span></label></div>
      <ol class="log" id="log" aria-live="polite"></ol>
      <div class="ctl" id="ctl"></div>
    </section>
    <aside class="lpanel" id="panel" aria-live="polite" aria-label="What the listener heard"></aside>
  </div></div>`;
  if (!Mic.supported() && L.mode === "idle") { L.mode = "nomic"; L.err = "This browser cannot record from a microphone here."; }
  draw();
  $("#lsw").onchange = (e) => { L.listener = e.target.checked; $("#lswt").textContent = `Listener ${L.listener ? "on" : "off"}`; };
  main.onclick = (e) => {
    const r = e.target.closest("[data-replay]"); if (r) { const x = L.log[+r.dataset.replay]; if (x && x.audio) playVoice(x.audio); return; }
    const rw = e.target.closest("[data-replayw]"); if (rw) { const x = L.log[+rw.dataset.replayw]; if (x && x.audioW) playVoice(x.audioW); return; }
    const m = e.target.closest("[data-mine]"); if (m) { playMine(L.log[+m.dataset.mine]); return; }
    const b = e.target.closest("[data-act]"); if (!b) return;
    const a = b.dataset.act;
    if (a === "start") start(); else if (a === "talk") (L.rec ? done() : talk()); else if (a === "end") end();
  };
  main.onkeydown = (e) => {
    if (e.code !== "Space" || L.mode !== "call" || e.target.closest("input,button,a,summary")) return;
    e.preventDefault(); L.rec ? done() : talk();
  };
}

function playVoice(b64) {
  stopAudio();
  if (L.voice) L.voice.pause();
  L.voice = new Audio(`data:audio/mpeg;base64,${b64}`);
  L.voice.play().catch(() => {});
}
function playMine(x) {
  if (!x || !x.url) return;
  stopAudio(); if (L.voice) L.voice.pause();
  const a = new Audio(x.url), fig = document.getElementById(`wl-${x.i}`);
  L.voice = a; witPlaying(fig, true);
  const loop = () => { setWit(fig, a.currentTime); if (!a.paused && !a.ended) requestAnimationFrame(loop); else { witPlaying(fig, false); } };
  a.play().then(loop).catch(() => {});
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
  const me = { who: "learner", text: null, pending: true, decision: null, i: L.log.length, url: URL.createObjectURL(blob) };
  L.log.push(me);
  L.stage = { now: "heard", done: [], ms: {} };
  draw();
  try { const c = await toMono16k(blob, MAX_S + 1); me.peaks = peaksOf(c.samples, c.rate); me.seconds = c.seconds; draw(["log"]); } catch { /* drawn without a waveform */ }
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
        if (m.stage === "heard") { me.text = m.transcript; me.words = m.words; me.pending = false; L.stage.done.push("heard"); L.stage.ms.heard = m.ms; L.stage.now = "listened"; draw(["log", "panel"]); }
        if (m.stage === "listened") { turn = { ...m }; me.decision = m.decision; L.last = turn; L.stage.done.push("listened"); L.stage.ms.listened = m.ms; L.stage.now = "reply"; draw(["log", "panel"]); }
        if (m.stage === "reply") { rep = m; L.stage.done.push("reply"); L.stage.ms.reply = m.ms; L.stage.now = "done"; draw(["panel"]); }
        if (m.stage === "done") {
          L.stage.done.push("done"); L.stage.ms.done = m.timings.voice;
          turn.timings = m.timings; L.last = turn; L.token = m.token || L.token;
          L.history.push({ role: "learner", text: me.text || "", note: turn.note_sent || null });
          L.history.push({ role: "tutor", text: rep.reply });
          const tx = { who: "tutor", text: rep.reply, audio: m.audio, audioW: m.audio_without || null, i: L.log.length, eased: !!turn.note_sent, speed: rep.speed, without: rep.without_note };
          L.log.push(tx);
          if (tx.without) Promise.all([m.audio ? durOf(m.audio) : null, tx.audioW ? durOf(tx.audioW) : null]).then(([a, b]) => { tx.dur = a; tx.durW = b; draw(["log"]); });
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
