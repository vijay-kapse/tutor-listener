// Upload & ask: any WAV or MP3 (or a recording), the six answers with every option, S against the line, the
// decision, the exact line the tutor would be told, and the response time and cost of that call.
import { S, $, esc, chip, gauge, answers, playBtn, f2, api } from "./ui.js";
import { Mic, micError } from "./rec.js";

const U = { busy: false, res: null, err: null, clip: null, mic: null, rec: false, timer: 0 };

function resultHTML() {
  if (U.busy) return `<div class="empty"><div class="spinner" aria-hidden="true"></div><p>Asking the listener six questions about ${esc(U.clip ? U.clip.name : "the clip")}.</p><p class="muted small">Usually under a second.</p></div>`;
  if (U.err) return `<div class="empty err-box" role="alert"><h3>${esc(U.err.title)}</h3><p>${esc(U.err.text)}</p>${U.err.link ? `<p><a href="${U.err.link[0]}">${U.err.link[1]}</a></p>` : ""}</div>`;
  if (!U.res) {
    const s = S.D.summary;
    return `<div class="empty"><h3>Answers appear here</h3><p class="muted">Pick a sample, or add your own clip. Each one is a live call to the listener.</p>
      ${s.latency_median_s ? `<p class="small muted typical">Typical call, over ${s.all.n.toLocaleString()} held-out clips: ${s.latency_median_s.toFixed(2)} s and $${s.cost_median_usd.toFixed(5)}.</p>` : ""}</div>`;
  }
  const r = U.res, d = r.decision, D = S.D;
  return `<div class="result">
    <div class="r-head">
      <div><div class="k">Decision for ${esc(U.clip.name)}</div><div class="r-chip">${chip(d.action, d.kind, "lg")}</div></div>
      ${playBtn(U.clip.url, `Play ${U.clip.name}`)}
    </div>
    ${gauge(d.S, d.T, { size: "lg" })}
    <p class="small muted">S is the mean of P(hesitant), P(struggling) and 1 minus the sure score over 4. It is ${f2(d.S)} here; the line is ${f2(d.T)}.</p>
    <div class="told ${d.action === "ease_off" ? "on" : ""}"><div class="told-h">What the tutor is told for its next reply</div>
      ${r.note ? `<p class="note">${esc(r.note)}</p>${d.kind === "slow_down" ? `<p class="small muted">Its voice also slows to ${D.speed.slow_down}x.</p>` : ""}` : `<p class="muted">Nothing is added. The tutor carries on as planned.</p>`}</div>
    <h3 class="sub">The six answers <span class="muted">share of listeners who would give each answer</span></h3>
    ${answers(r.answers, { questions: D.questions.questions })}
    <dl class="meta">
      <div><dt>Response time</dt><dd class="num">${(r.latency_ms / 1000).toFixed(2)} s</dd></div>
      <div><dt>Input tokens</dt><dd class="num">${r.tokens.toLocaleString()}</dd></div>
      <div><dt>Cost of this call</dt><dd class="num">$${r.cost_usd.toFixed(5)}</dd></div>
      ${r.seconds ? `<div><dt>Clip length</dt><dd class="num">${r.seconds.toFixed(1)} s</dd></div>` : ""}
    </dl>
  </div>`;
}

function recHTML() {
  if (!U.rec) return `<button type="button" class="btn wide" data-act="rec"><span class="recdot" aria-hidden="true"></span>Record from the microphone</button><p class="small muted">2 to 15 seconds. Read a sentence or answer a question.</p>`;
  return `<button type="button" class="btn wide rec-on" data-act="rec" aria-label="Stop recording"><span class="recdot on" aria-hidden="true"></span><span id="rect">Recording 0.0 s</span><span class="lvl" aria-hidden="true"><i id="lv"></i></span><span class="stoptxt">Stop</span></button><p class="small muted">Stops by itself at 15 seconds.</p>`;
}

function draw(parts = ["left", "right"]) {
  if (S.view !== "upload") return;
  if (parts.includes("left")) $("#recbox").innerHTML = recHTML();
  if (parts.includes("right")) $("#res").innerHTML = resultHTML();
  if (parts.includes("samples")) $("#samples").innerHTML = samplesHTML();
}
function samplesHTML() {
  return S.D.samples.map((s, i) => `<li><button type="button" class="sample ${U.clip && U.clip.sample === i ? "sel" : ""}" data-sample="${i}" ${U.busy ? "disabled" : ""}>
    <span class="s-t">“${esc(s.script)}”</span><span class="s-m muted">Learner clip · ${s.seconds.toFixed(1)} s</span></button></li>`).join("");
}

export function renderUpload(main) {
  main.innerHTML = `
  <header class="phead"><h1>Upload &amp; ask</h1><p class="lede">Send any clip to the listener and see every answer it gives, the score against the line, and what the tutor would be told.</p></header>
  <div class="split">
    <section class="inputs" aria-label="Choose a clip">
      <h2 class="sub">Try a sample</h2>
      <ul class="samples" id="samples">${samplesHTML()}</ul>
      <h2 class="sub">Or use your own</h2>
      <label class="drop" id="drop" tabindex="0">
        <input type="file" id="file" accept="audio/wav,audio/x-wav,audio/wave,audio/mpeg,.wav,.mp3" class="sr">
        <span class="d-t">Drop a WAV or MP3 here</span><span class="muted small">or choose a file · 1 to 30 seconds</span>
      </label>
      <div id="recbox">${recHTML()}</div>
    </section>
    <section class="output" id="res" aria-live="polite" aria-label="Answers">${resultHTML()}</section>
  </div>`;
  const drop = $("#drop");
  $("#file").onchange = (e) => { const f = e.target.files[0]; if (f) send(f, f.name); e.target.value = ""; };
  drop.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("#file").click(); } };
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer.files[0]; if (f) send(f, f.name); };
  main.onclick = async (e) => {
    const s = e.target.closest("[data-sample]");
    if (s) {
      const x = S.D.samples[+s.dataset.sample];
      const b = await fetch(x.audio).then((r) => r.blob()).catch(() => null);
      if (b) send(b, `Sample ${+s.dataset.sample + 1}`, +s.dataset.sample);
      return;
    }
    if (e.target.closest('[data-act="rec"]')) toggleRec();
  };
}

async function toggleRec() {
  if (U.rec) return finishRec();
  try {
    U.mic = U.mic || new Mic();
    await U.mic.open();
  } catch (x) {
    U.mic = null; U.err = { title: "No microphone", text: micError(x) }; U.res = null; draw(["right"]); return;
  }
  U.mic.start(); U.rec = true; draw(["left"]);
  const tick = () => {
    if (!U.rec) return;
    const s = U.mic.seconds, t = $("#rect"), lv = $("#lv");
    if (t) t.textContent = `Recording ${s.toFixed(1)} s`;
    if (lv) lv.style.transform = `scaleX(${Math.min(1, U.mic.level * 3)})`;
    if (s >= 15) return finishRec();
    U.timer = requestAnimationFrame(tick);
  };
  tick();
}
function finishRec() {
  cancelAnimationFrame(U.timer);
  U.rec = false;
  const r = U.mic.stop(); U.mic.close(); U.mic = null;
  draw(["left"]);
  if (!r || r.seconds < 2) { U.err = { title: "Too short", text: "Record at least two seconds of speech." }; U.res = null; draw(["right"]); return; }
  send(r.blob, "Your recording");
}

async function send(blob, name, sample = null) {
  if (U.busy) return;
  if (U.clip && U.clip.url && U.clip.own) URL.revokeObjectURL(U.clip.url);
  U.clip = { name, url: sample !== null ? S.D.samples[sample].audio : URL.createObjectURL(blob), own: sample === null, sample };
  if (blob.size > 1_100_000) { U.err = { title: "Clip too large", text: "Keep it under 30 seconds (about 1 MB)." }; U.res = null; draw(["right", "samples"]); return; }
  U.busy = true; U.err = null; U.res = null; draw(["right", "samples"]);
  if (innerWidth < 900) $("#res").scrollIntoView({ block: "start" });
  try {
    const f = new FormData(); f.append("file", blob, sample !== null ? "sample.wav" : name);
    const r = await api("/api/ask", { method: "POST", body: f });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      U.err = r.status === 429 ? { title: "Today's listener budget is used up", text: j.message || "Try again tomorrow.", link: ["#queue", "Open the Decision queue instead"] }
        : { title: "That did not work", text: j.message || j.error || "Try again." };
    } else U.res = j;
  } catch (x) {
    if (x.message !== "login") U.err = { title: "The connection dropped", text: "Check the network and try again." };
  }
  U.busy = false; draw(["right", "samples"]);
}

export function leaveUpload() { if (U.rec) { cancelAnimationFrame(U.timer); U.rec = false; U.mic && U.mic.close(); U.mic = null; } }
