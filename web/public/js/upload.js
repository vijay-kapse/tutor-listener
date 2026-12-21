// Upload & ask: any clip (sample, file, phone recording or microphone) -> words in time, every answer with every
// option, the struggle score against the line, the decision, the exact note, response time and cost. Then the
// visitor can ask the listener a question of their own about the same clip (a separate request).
import { S, $, $$, esc, chip, scoreline, answers, playBtn, f1, f2, n0, api, distHTML, stopAudio } from "./ui.js";
import { witHTML, mountWit, peaksOf } from "./wit.js";
import { Mic, micError, toMono16k } from "./rec.js";

const SHOWS = {
  halting: ["Halting reader", "Slow, with pauses"],
  unsure: ["Unsure reader", "Not slow, but hesitant"],
  steady: ["Steady reader", "Words close together"],
  line: ["Close to the line", "The score nearest the line in the queue"],
};
const U = { busy: false, res: null, err: null, clip: null, mic: null, rec: false, timer: 0, own: { busy: false, res: null, err: null, q: "", opts: ["", ""] }, note: "" };
const MAX_REC = 15;

function idleHTML() {
  const s = S.D.summary;
  return `<div class="empty"><h3>Pick a clip on the left.</h3>
    <p class="muted">The clip is drawn as words in time, sent to the listener with six questions, and run through the rule. Each one is a live call.</p>
    <p class="mono xs muted">Over ${n0(s.heldout.n)} held-out clips: median response ${f2(s.latency_median_s)} s; $${(s.cost_mean_usd * 1000).toFixed(2)} per 1,000 turns averaging about ${f1(s.clip_mean_s)} s.</p>
    </div>`;
}
function busyHTML() {
  return `<div class="result" aria-busy="true">
    <div class="rhead"><div><p class="k">Listening to</p><p class="t">${esc(U.clip.name)}</p></div></div>
    ${U.clip.peaks ? witHTML({ peaks: U.clip.peaks, dur: U.clip.seconds, size: "md", labels: false, words: undefined }) : ""}
    <p class="muted">Asking the listener six questions and writing down the words, at the same time.</p>
    <div style="display:grid;gap:12px">${[70, 92, 60, 85, 50, 78].map((w) => `<div class="skel" style="height:12px;width:${w}%"></div>`).join("")}</div>
  </div>`;
}
function resultHTML() {
  const r = U.res, d = r.decision, D = S.D;
  const words = r.words || [];
  return `<div class="result">
    <div class="rhead"><div><p class="k">Decision for</p><p class="t">${esc(U.clip.name)}</p></div>${chip(d.action, d.kind, "lg")}</div>
    <div>
      <div style="display:flex;gap:14px;align-items:center;margin-bottom:10px">${playBtn(U.clip.url, `Play ${U.clip.name}`, "", "w-up")}<span class="mono xs muted">${(r.seconds ?? U.clip.seconds).toFixed(1)} s · words placed at the times speech recognition gave</span></div>
      ${witHTML({ peaks: U.clip.peaks, dur: U.clip.seconds, words: r.words ? words : [], size: "md", id: "w-up" })}
      <p class="reads" style="margin-top:12px"><span class="k">The tutor reads</span>&nbsp; ${r.transcript ? esc(r.transcript) : `<span class="muted">${r.words === null ? "No transcript: speech recognition did not answer." : "No words recognised."}</span>`}</p>
    </div>
    <div class="decrow"><div><p class="k">Struggle score</p><p class="xs muted" style="max-width:220px;margin-top:4px">Mean of: hesitant, struggling to get the words out, and not sure</p></div>${scoreline(d.S, d.T)}</div>
    <div class="told ${r.note ? "on" : ""}"><p class="k">What the tutor is told for its next reply</p>
      ${r.note ? `<p class="note">${esc(r.note)}</p>${d.kind === "slow_down" ? `<p class="xs muted" style="margin-top:6px">Its voice also slows to ${D.speed.slow_down}x.</p>` : ""}` : `<p class="note muted">Nothing. The tutor carries on as planned.</p>`}</div>
    <div><h3 class="k">The six answers, every option</h3>${answers(r.answers, { questions: D.questions.questions })}</div>
    <dl class="meta">
      <div><dt>Listener response</dt><dd>${(r.latency_ms / 1000).toFixed(2)} s</dd></div>
      <div><dt>Input tokens</dt><dd>${n0(r.tokens)}</dd></div>
      <div><dt>Cost of this call</dt><dd>$${r.cost_usd.toFixed(5)}</dd></div>
      <div><dt>Clip</dt><dd>${(r.seconds ?? U.clip.seconds).toFixed(1)} s</dd></div>
    </dl>
    ${ownHTML()}
  </div>`;
}
function ownHTML() {
  const o = U.own, L = S.D.limits.custom;
  const res = o.res ? `<div><p class="k">“${esc(o.res.custom.question)}”</p><div style="margin-top:8px">${distHTML(o.res.custom.options.map((label, i) => ({ label, p: o.res.custom.probabilities[i] })))}</div>
      <p class="mono xs muted" style="margin-top:8px">${(o.res.latency_ms / 1000).toFixed(2)} s · $${o.res.cost_usd.toFixed(5)} · the six answers above did not change</p></div>` : "";
  return `<form class="own" id="own" novalidate>
    <h3>Ask your own question</h3>
    <p class="small muted">About this same clip, sent on its own, so the six answers above stay as they are. Write a question about how it sounds and ${L.minOptions} to ${L.maxOptions} answers; the listener returns a probability for each.</p>
    <label class="field"><span>Question <span class="count" id="qc">${o.q.length}/${L.maxQuestion}</span></span><input id="oq" maxlength="${L.maxQuestion}" placeholder="Does the speaker sound like they are reading?" value="${esc(o.q)}"></label>
    <div class="field"><span>Answers</span>
      ${o.opts.map((v, i) => `<div class="optrow"><input data-opt="${i}" maxlength="${L.maxOption}" placeholder="${["Yes", "No", "Not sure", "", ""][i] || "Another answer"}" value="${esc(v)}" aria-label="Answer ${i + 1}">${o.opts.length > L.minOptions ? `<button type="button" class="rm" data-rm="${i}" aria-label="Remove answer ${i + 1}">×</button>` : "<span></span>"}</div>`).join("")}
      ${o.opts.length < L.maxOptions ? `<button type="button" class="linkbtn" data-add style="justify-self:start">Add an answer</button>` : ""}</div>
    <div style="display:flex;gap:12px;align-items:center"><button class="btn primary" type="submit" ${o.busy ? "disabled" : ""}>${o.busy ? "Asking" : "Ask the listener"}</button><span class="err" role="alert">${esc(o.err || "")}</span></div>
    ${res}
  </form>`;
}
function errHTML() {
  return `<div class="errbox" role="alert"><h3>${esc(U.err.title)}</h3><p>${esc(U.err.text)}</p>${U.err.link ? `<p><a href="${U.err.link[0]}">${U.err.link[1]}</a></p>` : ""}</div>`;
}
function recHTML() {
  if (!U.rec) return `<button type="button" class="recbtn" data-act="rec" ${U.busy ? "disabled" : ""}><span class="recdot" aria-hidden="true"></span>Record from the microphone</button><p class="hint">Up to ${MAX_REC} seconds. Read a sentence aloud.</p>`;
  return `<button type="button" class="recbtn on" data-act="rec" aria-label="Stop recording"><span class="recdot" aria-hidden="true"></span><span id="rect" class="mono">0.0 s</span><span class="lvl" aria-hidden="true"><i id="lv"></i></span>Stop</button><p class="hint">Stops by itself at ${MAX_REC} seconds.</p>`;
}
function samplesHTML() {
  return S.D.samples.map((s, i) => {
    const sh = SHOWS[s.shows] || ["Sample", ""];
    return `<li><button type="button" class="sample ${U.clip && U.clip.sample === i ? "sel" : ""}" data-sample="${i}" ${U.busy || U.rec ? "disabled" : ""}>
      <span class="s-k">${sh[0]}</span><span class="s-d">${sh[1]} · “${esc(s.script)}”</span><span class="s-t">${s.seconds.toFixed(1)} s</span></button></li>`;
  }).join("");
}
function draw(parts = ["left", "right"]) {
  if (S.view !== "upload") return;
  if (parts.includes("left")) { $("#recbox").innerHTML = recHTML(); $("#samples").innerHTML = samplesHTML(); $("#drop").classList.toggle("off", U.busy || U.rec); $("#file").disabled = U.busy || U.rec; $("#upnote").textContent = U.note; }
  if (parts.includes("right")) {
    const box = $("#res");
    box.innerHTML = U.busy ? busyHTML() : U.err ? errHTML() : U.res ? resultHTML() : idleHTML();
    mountWit(box);
  }
}

export function renderUpload(main) {
  const lim = S.D.limits.upload_seconds;
  main.innerHTML = `<div class="page">
  <header class="phead"><h1>Upload &amp; <em>ask.</em></h1><p class="lede">Send any clip of speech to the listener. You get the words in time, every answer with every option, the struggle score against the line, and the line the tutor would be told.</p></header>
  <div class="split">
    <section class="inputs" aria-label="Choose a clip">
      <div><h3 class="k">Samples, labelled by what they show</h3><ul class="samples" id="samples"></ul></div>
      <div><h3 class="k">Your own clip</h3>
        <label class="drop" id="drop" tabindex="0"><input type="file" id="file" accept="audio/*,.wav,.mp3,.m4a" class="sr">
          <span class="d-t">Drop an audio file, or choose one</span><span class="small muted">Up to ${lim} seconds. Phone recordings are fine: the page turns them into 16 kHz mono before sending.</span></label>
        <p class="hint" id="upnote" role="status"></p>
        <div id="recbox" style="margin-top:12px"></div></div>
    </section>
    <section class="panel" id="res" aria-live="polite" aria-label="Answers"></section>
  </div></div>`;
  draw(["left", "right"]);
  const drop = $("#drop");
  $("#file").onchange = (e) => { const f = e.target.files[0]; if (f) take(f, f.name); e.target.value = ""; };
  drop.onkeydown = (e) => { if ((e.key === "Enter" || e.key === " ") && !U.busy) { e.preventDefault(); $("#file").click(); } };
  drop.ondragover = (e) => { e.preventDefault(); if (!U.busy) drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer.files[0]; if (f) take(f, f.name); };
  main.onclick = async (e) => {
    const s = e.target.closest("[data-sample]");
    if (s && !U.busy) {
      const i = +s.dataset.sample, x = S.D.samples[i], sh = SHOWS[x.shows] || ["Sample"];
      const b = await fetch(x.audio).then((r) => r.blob()).catch(() => null);
      if (b) take(b, `${sh[0]}: “${x.script}”`, i);
      return;
    }
    if (e.target.closest('[data-act="rec"]')) return toggleRec();
    if (e.target.closest("[data-add]")) { readOwn(); U.own.opts.push(""); draw(["right"]); $(`[data-opt="${U.own.opts.length - 1}"]`).focus(); return; }
    const rm = e.target.closest("[data-rm]");
    if (rm) { readOwn(); U.own.opts.splice(+rm.dataset.rm, 1); draw(["right"]); return; }
  };
  main.oninput = (e) => { if (e.target.id === "oq") $("#qc").textContent = `${e.target.value.length}/${S.D.limits.custom.maxQuestion}`; };
  main.onsubmit = (e) => { if (e.target.id === "own") { e.preventDefault(); askOwn(); } };
}

function readOwn() { const q = $("#oq"); if (q) U.own.q = q.value; $$("[data-opt]").forEach((i) => (U.own.opts[+i.dataset.opt] = i.value)); }

async function toggleRec() {
  if (U.rec) return finishRec();
  if (U.busy) return;
  try { U.mic = U.mic || new Mic(); await U.mic.open(); }
  catch (x) { U.mic = null; U.err = { title: "No microphone", text: micError(x) }; U.res = null; draw(["right"]); return; }
  U.mic.start(); U.rec = true; draw(["left"]);
  const tick = () => {
    if (!U.rec) return;
    const s = U.mic.seconds, t = $("#rect"), lv = $("#lv");
    if (t) t.textContent = `${s.toFixed(1)} s`;
    if (lv) lv.style.transform = `scaleX(${Math.min(1, U.mic.level * 3)})`;
    if (s >= MAX_REC) return finishRec();
    U.timer = requestAnimationFrame(tick);
  };
  tick();
}
function finishRec() {
  cancelAnimationFrame(U.timer);
  U.rec = false;
  const r = U.mic.stop(); U.mic.close(); U.mic = null;
  draw(["left"]);
  if (!r || r.seconds < 1) { U.err = { title: "Too short", text: "Record at least one second of speech." }; U.res = null; draw(["right"]); return; }
  take(r.blob, "Your recording");
}

// Any clip: decode, check the length in seconds, make 16 kHz mono, then ask.
async function take(blob, name, sample = null) {
  if (U.busy) { U.note = "One clip at a time: wait for the current answer, then send the next."; draw(["left"]); return; }
  U.note = ""; U.busy = true; draw(["left"]);
  let c;
  try { c = await toMono16k(blob, S.D.limits.upload_seconds); }
  catch (x) { U.busy = false; U.err = { title: "That clip cannot be used", text: x.user || "This file could not be read as audio." }; U.res = null; draw(["left", "right"]); return; }
  if (U.clip && U.clip.own) URL.revokeObjectURL(U.clip.url);
  const url = sample !== null ? S.D.samples[sample].audio : URL.createObjectURL(c.wav);
  U.clip = { name, url, own: sample === null, sample, seconds: c.seconds, peaks: peaksOf(c.samples, c.rate), wav: c.wav,
    converted: c.channels > 1 ? (c.channels === 2 ? "stereo" : `${c.channels} channels`) : null };
  U.own = { busy: false, res: null, err: null, q: U.own.q, opts: U.own.opts };
  U.busy = true; U.err = null; U.res = null; stopAudio();
  U.note = U.conv = sample === null ? `Sent as 16 kHz mono${U.clip.converted ? ` (the file was ${U.clip.converted})` : ""}.` : "";
  draw(["left", "right"]);
  if (innerWidth < 1000) $("#res").scrollIntoView({ block: "start" });
  try {
    const f = new FormData(); f.append("file", c.wav, "clip.wav");
    const r = await api("/api/ask", { method: "POST", body: f });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) U.err = r.status === 429 ? { title: "Today's listener budget is used up", text: j.message || "Try again tomorrow.", link: ["#queue", "Open the Decision queue instead"] } : { title: "That did not work", text: j.message || j.error || "Try again." };
    else U.res = j;
  } catch (x) { if (x.message !== "login") U.err = { title: "The connection dropped", text: "Check the network and try again." }; }
  U.busy = false; U.note = U.conv || ""; draw(["left", "right"]);
}

async function askOwn() {
  readOwn();
  const o = U.own, L = S.D.limits.custom, q = o.q.trim(), opts = o.opts.map((x) => x.trim()).filter(Boolean);
  if (q.length < 5) { o.err = "Write a question first."; draw(["right"]); $("#oq").focus(); return; }
  if (opts.length < L.minOptions) { o.err = `Give at least ${L.minOptions} answers.`; draw(["right"]); return; }
  if (new Set(opts.map((x) => x.toLowerCase())).size !== opts.length) { o.err = "Each answer must be different."; draw(["right"]); return; }
  o.busy = true; o.err = null; draw(["right"]);
  try {
    const f = new FormData(); f.append("file", U.clip.wav, "clip.wav"); f.append("custom", JSON.stringify({ question: q, options: opts }));
    const r = await api("/api/ask", { method: "POST", body: f });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) o.err = j.message || j.error || "That did not work. Try again."; else o.res = j;
  } catch (x) { if (x.message !== "login") o.err = "The connection dropped. Try again."; }
  o.busy = false; draw(["right"]);
  $("#own") && $("#own").scrollIntoView({ block: "nearest" });
}

export function leaveUpload() { if (U.rec) { cancelAnimationFrame(U.timer); U.rec = false; U.mic && U.mic.close(); U.mic = null; } }
