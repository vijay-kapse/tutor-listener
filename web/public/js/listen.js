// Listen (Upload & ask): the same-word pair, then one verdict card for a sample, a recording or an upload.
import { $, $$, esc, S, IC, pct, share, secs, int, up1, times, playBtn, wave, upsetMeter, fearMeter, animate, play, stop, api,
         plainWhy, WORD, peaksFromBuffer, reduced, refreshAudioUI, cleanPrompt } from "./core.js";

const T = { pair: 0, sample: null, blob: null, blobUrl: null, blobName: null, blobPeaks: null, blobDur: null,
            rec: null, busy: false, err: null, res: null, short: false, reprompts: 0, prevIrr: false, init: false };

const SAMPLE_WORD = { calm: "Calm", calm_reasked: "Calm after many re-asks", watch: "Starting to sound irritated", upset_now: "Upset",
                      irritated_reasked: "Irritated after re-asks", ignore: "Talking to someone else",
                      acted_distressed: "Frightened", acted_calm: "Calm", acted_angry: "Angry" };
const ACTION_COLOR = { keep: "var(--keep)", watch: "var(--watch)", handoff: "var(--hand)", ignore: "var(--ignore)" };
// The ten answers in three plain groups. Every row is a share of listeners, so each group reads in one unit.
const GROUPS = [
  { title: "Drives the upset route", ids: ["to_system", "upset"] },
  { title: "Drives the frightened-or-tearful route", ids: ["frightened", "tearful"], v2: true },
  { title: "Shown for context", ids: ["frustrated", "raised", "deliberate", "tone", "distressed", "urgent"] },
];
const ROW_NOTE = {
  to_system: "If most listeners say no, the turn is set aside and does not count.",
  upset: "Share answering 4 or Extremely. The upset meter above shows the full level.",
  frightened: "The larger of this and tearful is the second route's measure.",
  tearful: "The larger of this and frightened is the second route's measure.",
  distressed: "Share answering 4 or Extremely.",
};
const quoteOf = (t) => { const s = (t || "").trim(); return /[.?!]$/.test(s) ? s : s + "."; };
const firstReal = () => S.D.samples.findIndex((s) => !s.acted);
const featured = () => S.D.queue.featured_call || (S.D.queue.calls[0] && S.D.queue.calls[0].id);
const sampleWord = (s) => (s.kind === "acted_distressed" && s.sentence ? `Frightened: “${s.sentence}”` : SAMPLE_WORD[s.kind] || s.label);

// ---------------------------------------------------------------- the pair
function pairCard(side, who) {
  const a = side.action;
  return `<article class="card pcard" aria-label="${esc(who)}">
    <div class="who"><span>${esc(who)}</span><span class="num">${secs(side.dur)}</span></div>
    <div class="audio-row" style="margin-top:20px">${playBtn(side.audio, `${who}, “${side.transcript}”`, "lg")}${wave(side.audio, { size: "lg" })}</div>
    <p class="quote">“${esc(quoteOf(side.transcript))}”</p>
    <div style="display:grid;gap:24px">
      <div class="meter"><div class="lab"><b>A transcript model reads</b><span class="num">${share(side.text)} likely upset</span></div>
        <div class="tbar"><span class="t"><i data-w="${(side.text * 100).toFixed(1)}"></i></span></div></div>
      ${upsetMeter(side.heat, { label: "A listener hears" })}
    </div>
    <div class="outcome" style="margin-top:28px;border-top:1px solid var(--line)"><span>The rule's decision</span><b style="color:${ACTION_COLOR[a]}">${WORD[a]}</b></div>
  </article>`;
}
function pairBlock() {
  const P = S.D.queue.pairs || [];
  if (!P.length) return `<div class="card empty"><b>No pairs in this data</b><p>The comparison needs held-out turns with transcripts and the transcript model's scores.</p></div>`;
  const i = T.pair % P.length, p = P[i];
  return `<div class="pair" id="pair">${pairCard(p.keep, "Caller A")}${pairCard(p.handoff, "Caller B")}</div>`;
}
function pairNav() {
  const P = S.D.queue.pairs || [];
  const i = T.pair % (P.length || 1);
  return `<div class="pairnav" role="group" aria-label="Same-word examples">
    ${P.length > 1 ? `<div class="seg">${P.map((p, j) => `<button data-pair="${j}" aria-pressed="${j === i}">“${esc(quoteOf(p.keep.transcript).replace(/\.$/, ""))}”</button>`).join("")}</div>` : ""}
    <p>Real callers to an automated bus information line, held out from all tuning, telephone quality. Chosen as the clearest examples by a fixed rule: same words, similar transcript score, the largest gap in how upset they sound.</p></div>`;
}

// ---------------------------------------------------------------- verdict card
function sampleResult(s) {
  return { source: "sample", acted: !!s.acted, audio: s.audio, prompt: s.prompt, transcript: s.transcript, sentence: s.sentence, signals: s.h, decision: s.decision,
    n_reprompts: s.n_reprompts, prev_irritated: s.prev_irritated, dur: s.dur, hume: { latency_ms: s.latency_ms } };
}
function answers(h) {
  const Q = S.D.questions.questions;
  const top2 = (probs) => (probs ? (probs[3] || 0) + (probs[4] || 0) : null);
  const row = (id) => {
    const q = Q[id];
    if (!q) return "";
    let v = q.type === "score" ? top2(h[id + "_probs"]) : h[id], bar;
    if (q.type === "choice") {
      const cols = { Calm: "var(--keep)", Irritated: "var(--watch)", Angry: "var(--hand)", Unsure: "#CBD5E1" };
      const items = q.criteria.map((c) => [c.name, h.tone[c.name] || 0]);
      bar = `<div><span class="stack">${items.map(([n, p]) => `<i style="width:${(p * 100).toFixed(1)}%;background:${cols[n] || "#CBD5E1"}"></i>`).join("")}</span>
        <span class="stackl">${items.map(([n, p]) => `<em style="--c:${cols[n] || "#CBD5E1"}">${esc(n)} <span class="num">${share(p)}</span></em>`).join("")}</span></div>`;
      return `<div class="arow"><div class="q">${esc(q.instructions)}</div>${bar}<span class="v"></span></div>`;
    }
    if (v === null || v === undefined) return "";
    bar = `<span class="b"><i data-w="${(v * 100).toFixed(1)}"></i></span>`;
    return `<div class="arow"><div class="q">${esc(q.instructions)}${ROW_NOTE[id] ? `<small>${esc(ROW_NOTE[id])}</small>` : ""}</div>${bar}<span class="v num">${share(v)}</span></div>`;
  };
  const R = S.D.rule;
  const disagree = h.frustrated !== undefined && h.frustrated < 0.3 && h.upset >= R.warm;
  return `<details class="more card" id="more"><summary><span class="sum-t">All ten answers</span><span class="sum-s">Share of listeners who would give each answer ${IC.chev}</span></summary>
    <div class="agrid">${GROUPS.map((g) => {
      if (g.v2 && h.frightened === undefined) return `<section class="agrp"><h4>${g.title}</h4><p class="hint">Not asked on these stored calls: the four questions about sounding frightened, tearful, distressed or urgent were added after they were scored. Open an acted recording, or record a clip, to see them.</p></section>`;
      const rows = g.ids.map(row).join("");
      return `<section class="agrp"><h4>${g.title}</h4><div class="alist">${rows}</div>${g.title === "Shown for context" && disagree ? `<p class="hint">These are separate questions and can disagree; the rule uses the upset level.</p>` : ""}</section>`;
    }).join("")}</div></details>`;
}
function verdict() {
  if (T.busy) return `<div class="card vcard vstate" aria-live="polite"><div class="listening" aria-hidden="true">${"<i></i>".repeat(14)}</div>
    <h4>Listening</h4><p>Ten questions about this clip go to the listener model in one request. It usually answers in well under a second.</p></div>`;
  if (T.short) return `<div class="card vcard vstate" aria-live="polite"><span class="eyebrow">Your clip</span><h4 style="margin-top:4px">Too short to score</h4>
    <p>That was under one second of audio. The rule does not score turns this short: the caller stays with the AI agent and nothing changes. Record a full phrase or sentence.</p>
    <div class="audio-row" style="margin-top:12px">${playBtn(T.blobUrl, "your clip")}${wave(T.blobUrl, { peaks: T.blobPeaks })}</div>
    <div><button class="btn quiet" data-act="clear">Start again</button></div></div>`;
  if (T.err) return `<div class="card vcard vstate" aria-live="polite"><span class="eyebrow">Something went wrong</span><h4 style="margin-top:4px">The clip could not be scored</h4>
    <p>${esc(T.err)}</p><div style="display:flex;gap:8px">${T.blob ? `<button class="btn" data-act="ask">Try again</button>` : ""}<button class="btn quiet" data-act="clear">Start again</button></div></div>`;
  const r = T.res;
  if (!r && T.blob) return `<div class="card vcard vstate" aria-live="polite"><span class="eyebrow">Your clip</span><h4 style="margin-top:4px">Ready to ask</h4>
    <p>Set how often the system had already re-asked, and whether the previous turn sounded irritated, then ask the listener. One verdict comes back here.</p>
    <div class="audio-row" style="margin-top:12px">${playBtn(T.blobUrl, "your clip")}${wave(T.blobUrl, { peaks: T.blobPeaks })}</div></div>`;
  if (!r) return "";
  const d = r.decision, h = r.signals, a = d.action;
  const kind = h && h.frightened !== undefined ? Math.max(h.frightened, h.tearful) : null;
  const src = r.source === "sample" ? (r.acted ? `<span class="tag-acted">Acted recording, not a real caller</span>` : `<span>Stored turn from a held-out call</span>`) : `<span>${d.fallback ? "Decided just now" : "Scored just now"}</span>`;
  const note = d.agent_note, n = r.n_reprompts || 0;
  return `<div class="card vcard"><div class="reveal">
    <div class="vtop"><span class="eyebrow">Verdict</span><div class="vsrc">${src}${d.fallback ? `<span class="chip plain">Fallback</span>` : ""}</div></div>
    <div class="vword"><span style="color:${d.priority ? "var(--prio)" : ACTION_COLOR[a]}">${WORD[a]}</span>${d.priority ? `<span class="chip prio nodot">Priority</span>` : ""}</div>
    <p class="vwhy">${esc(plainWhy(d, n))}</p>
    <div class="audio-row" style="margin-top:20px">${playBtn(r.audio, "this turn")}${wave(r.audio, { peaks: r.source === "live" ? T.blobPeaks : null })}</div>
    ${r.prompt || r.transcript || r.sentence ? `<dl class="vctx">${r.prompt ? `<dt>System</dt><dd>“${esc(cleanPrompt(r.prompt))}”</dd>` : ""}${r.transcript ? `<dt>Caller</dt><dd>“${esc(r.transcript)}”</dd>` : ""}${r.sentence ? `<dt>Actor</dt><dd>“${esc(r.sentence)}”</dd>` : ""}</dl>` : ""}
    <div class="vmeters">${h ? upsetMeter(h.upset) : upsetMeter(null, { sub: "No listener answer" })}${fearMeter(kind)}</div>
    <div class="whisper${note ? "" : " none"}">${IC.whisper}<div><span>What the AI agent is told next</span><p>${note ? esc(note) : d.fallback ? "Nothing. No listener judgment was made on this turn." : "Nothing. The agent carries on as it was."}</p></div></div>
    <div class="vmeta num">${r.hume && r.hume.latency_ms ? `<span>Answered in <b>${int(r.hume.latency_ms)} ms</b>${r.source === "sample" ? " when scored" : ""}</span>` : `<span>No listener-model call was made${r.hume_error ? `: ${esc(r.hume_error)}` : ""}</span>`}</div>
  </div></div>`;
}

// ---------------------------------------------------------------- capture panel
function capture() {
  const rec = T.rec, s = T.sample !== null ? S.D.samples[T.sample] : null;
  const recTitle = rec ? "Recording" : T.blob ? (T.blobName === "recording.wav" ? "Recorded" : "Clip ready") : "Record your voice";
  const recSub = rec ? "Press again to stop. Up to 30 seconds." : T.blob ? "Record again to replace it." : "Speak as a caller would, calm or fed up.";
  const context = s ? `<div class="ro"><span class="eyebrow">Showing a stored turn</span>
      <p>${s.acted ? "An actor reading a set sentence. No phone system was involved." : `In this call the system had ${s.n_reprompts ? `re-asked ${times(s.n_reprompts)}` : "not re-asked yet"}, and the previous turn ${s.prev_irritated ? "sounded irritated" : "did not sound irritated"}.`}</p></div>`
    : "";
  const inputs = T.blob && !rec ? `<div class="ctx">
      <div class="f"><span id="rpl">Times the system has already re-asked</span>
        <span class="stepper" role="group" aria-labelledby="rpl"><button data-act="rp-" aria-label="Fewer">−</button><output class="num" id="rpv">${T.reprompts}</output><button data-act="rp+" aria-label="More">+</button></span></div>
      <div class="f"><span id="pvl">Previous turn sounded irritated</span>
        <button class="switch" role="switch" aria-labelledby="pvl" aria-checked="${T.prevIrr}" data-act="prev"></button></div></div>
    <div class="askrow"><button class="btn" data-act="ask" ${T.busy ? "disabled" : ""}>${T.busy ? "Listening…" : "Ask the listener"}</button>
      <p class="hint">Your clip is sent to the listener model once, then discarded.</p></div>` : "";
  return `<div class="card capture">
    ${context}
    <div class="recwrap"><button class="recbtn${rec ? " on" : ""}" data-act="rec" aria-label="${rec ? "Stop recording" : "Start recording"}"><i></i></button>
      <div class="recinfo"><b id="rectitle">${recTitle}</b><span id="recsub">${recSub}</span></div></div>
    ${rec ? `<div class="level" id="level" aria-hidden="true">${"<i></i>".repeat(40)}</div>` : ""}
    ${!rec && T.blob ? `<div class="clip">${playBtn(T.blobUrl, "your clip", "sm")}${wave(T.blobUrl, { size: "sm", peaks: T.blobPeaks })}<span class="name num">${T.blobDur ? secs(T.blobDur) : esc(T.blobName)}</span></div>` : ""}
    <div class="or">or</div>
    <label class="btn quiet" style="width:100%">${IC.upload} Upload a WAV or MP3<input type="file" id="file" accept=".wav,.mp3,audio/wav,audio/mpeg" class="sr"></label>
    ${inputs || (s ? "" : `<p class="hint" style="margin-top:16px">Or pick a stored turn above. Stored turns cost nothing to open.</p>`)}
  </div>`;
}
function samples() {
  const sm = S.D.samples;
  const one = (s, i) => {
    const c = ACTION_COLOR[s.decision.action];
    return `<button class="schip" data-sample="${i}" aria-pressed="${T.sample === i}" aria-label="${esc(sampleWord(s))}${s.acted ? ", acted recording, not a real caller" : ""}"><span class="dot" style="background:${s.decision.priority ? "var(--prio)" : c}"></span><span class="w">${esc(sampleWord(s))}</span>${s.acted ? `<span class="tag-acted">Acted</span>` : ""}<span class="d num">${secs(s.dur)}</span></button>`;
  };
  return `<div class="samples"><span class="eyebrow">Stored turns, free to open</span><div class="sgrid">${sm.map(one).join("")}</div></div>`;
}
function credit() {
  return `<p class="credit">Acted recordings are actors reading set sentences, not real callers, converted to telephone quality. CREMA-D: Cao, Cooper, Keutmann, Gur, Nenkova and Verma, used under the Open Database License (ODbL). The frightened-or-tearful route was tested on acted recordings like these, with its false alarms measured on real calls.</p>`;
}

// ---------------------------------------------------------------- view
export function listenView(view, arg) {
  if (!T.init) { T.init = true; const i = firstReal(); if (i >= 0) openSample(i, false, false); }
  if (arg && arg.startsWith("sample-")) { const i = +arg.slice(7); if (S.D.samples[i] && T.sample !== i) openSample(i, false); }
  const P = S.D.queue.pairs || [], p = P[T.pair % (P.length || 1)];
  const word = p ? quoteOf(p.keep.transcript) : "No.";
  view.innerHTML = `<section class="hero"><div><div class="crumb">Listen · Upload &amp; ask</div><h1>Same word. Different caller.</h1>
      <p id="herop">A transcript reads “${esc(word)}” either way. A listener hears whether it was said calmly or through gritted teeth. This demo listens to each caller turn and decides whether the AI agent keeps the caller or hands them to a person.</p></div>
      <div class="hero-act"><a class="btn quiet" href="#live">Talk to the agent</a><a class="btn quiet" href="#calls/${encodeURIComponent(featured())}">Watch a whole call</a><a class="btn" href="#listen/try" data-act="totry">Try your own voice</a></div></section>
    <div id="pairwrap">${pairBlock()}</div>
    <div id="pairnav">${pairNav()}</div>
    <section class="sect" id="try"><div class="sect-h"><div><h2>Try your own voice</h2><p>Record or upload a turn, or open a stored one. One verdict comes back, with the line the AI agent would be told next.</p></div></div>
      <div id="samples">${samples()}</div>
      <div class="try"><div id="cap">${capture()}</div><div id="verdict">${verdict()}</div></div>
      <div id="answers">${T.res && T.res.signals && !T.busy && !T.err && !T.short ? answers(T.res.signals) : ""}</div>
      ${credit()}</section>
    <a class="nextlink" href="#calls"><span>Next</span><b>The decision queue: every held-out call, ranked</b>${IC.next}</a>`;
  animate(view);
  bind(view);
  if (arg === "try") requestAnimationFrame(() => $("#try").scrollIntoView({ behavior: reduced() ? "auto" : "smooth" }));
}
function redraw(which = ["cap", "verdict", "samples"]) {
  if (which.includes("cap") && $("#cap")) { $("#cap").innerHTML = capture(); bindFile(); }
  if (which.includes("verdict") && $("#verdict")) {
    $("#verdict").innerHTML = verdict(); animate($("#verdict"));
    const showA = T.res && T.res.signals && !T.busy && !T.err && !T.short;
    $("#answers").innerHTML = showA ? answers(T.res.signals) : "";
    const m = $("#more"); if (m) m.addEventListener("toggle", () => animate(m));
  }
  if (which.includes("samples") && $("#samples")) $("#samples").innerHTML = samples();
  refreshAudioUI();
}
function setPair(i) {
  T.pair = i; stop();
  const P = S.D.queue.pairs, p = P[i];
  $("#pairwrap").innerHTML = pairBlock();
  $("#pairnav").innerHTML = pairNav();
  $("#herop").innerHTML = `A transcript reads “${esc(quoteOf(p.keep.transcript))}” either way. A listener hears whether it was said calmly or through gritted teeth. This demo listens to each caller turn and decides whether the AI agent keeps the caller or hands them to a person.`;
  animate($("#pairwrap"));
}
function openSample(i, draw = true, url = true) {
  stopRecording(true);
  T.sample = i; T.blob = null; T.blobUrl = null; T.blobName = null; T.err = null; T.short = false;
  T.res = sampleResult(S.D.samples[i]); T.reprompts = 0; T.prevIrr = false;
  if (url) history.replaceState(null, "", `#listen/sample-${i}`);
  if (draw) { redraw(); play(T.res.audio, { toggle: false }); }
}
async function takeBlob(blob, name) {
  T.blob = blob; T.blobName = name; T.sample = null; T.res = null; T.err = null; T.short = false;
  if (T.blobUrl) URL.revokeObjectURL(T.blobUrl);
  T.blobUrl = URL.createObjectURL(blob); T.blobPeaks = null; T.blobDur = null;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    T.blobPeaks = peaksFromBuffer(buf); T.blobDur = buf.duration; ctx.close();
    if (buf.duration < 1) T.short = true;
  } catch { /* the server checks the file too */ }
  history.replaceState(null, "", "#listen/try");
  redraw();
}
async function ask() {
  if (!T.blob || T.busy) return;
  if (T.short) return redraw(["verdict"]);
  T.busy = true; T.err = null; redraw(["cap", "verdict"]);
  try {
    const f = new FormData();
    f.append("file", T.blob, T.blobName || "clip.wav"); f.append("reprompts", String(T.reprompts)); f.append("prev_irritated", T.prevIrr ? "true" : "false");
    const r = await api("/api/ask", { method: "POST", body: f });
    T.res = { ...r, audio: T.blobUrl, transcript: null, prompt: null };
  } catch (x) {
    if (x.login) { location.reload(); return; }
    if (/under a second/.test(x.message)) T.short = true; else T.err = x.message === "Failed to fetch" ? "The connection dropped before the answer came back. Check the network and try again." : x.message;
  }
  T.busy = false; redraw(["cap", "verdict"]);
}

// ---------------------------------------------------------------- recording: 16 kHz mono 16-bit WAV, 30 s at most
async function startRecording() {
  stop();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, channelCount: 1 } });
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  await ctx.resume();
  const src = ctx.createMediaStreamSource(stream), proc = ctx.createScriptProcessor(4096, 1, 1), an = ctx.createAnalyser(), chunks = [];
  an.fftSize = 512;
  proc.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(an); src.connect(proc); proc.connect(ctx.destination);
  const t0 = performance.now(), buf = new Float32Array(an.fftSize), hist = new Array(40).fill(0);
  T.sample = null; T.res = null; T.err = null; T.short = false;
  T.rec = { stream, ctx, proc, src, chunks, rate: ctx.sampleRate, raf: 0 };
  redraw();
  let last = 0;
  const tick = (now) => {
    if (!T.rec) return;
    const s = (now - t0) / 1000;
    if (now - last > 70) {
      last = now; an.getFloatTimeDomainData(buf);
      let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v));
      hist.push(Math.min(1, Math.pow(m * 1.6, 0.7))); hist.shift();
      const bars = $$("#level i"); bars.forEach((b, i) => { b.style.height = Math.max(4, hist[i] * 100) + "%"; });
      const tt = $("#rectitle"); if (tt) tt.textContent = `Recording  ${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
    }
    if (s >= 30) return stopRecording();
    T.rec.raf = requestAnimationFrame(tick);
  };
  T.rec.raf = requestAnimationFrame(tick);
}
function stopRecording(silent = false) {
  const r = T.rec; if (!r) return;
  cancelAnimationFrame(r.raf); r.proc.disconnect(); r.src.disconnect(); r.stream.getTracks().forEach((t) => t.stop()); r.ctx.close();
  T.rec = null;
  if (!silent) takeBlob(toWav(r.chunks, r.rate), "recording.wav");
}
export function toWav(chunks, rate) {
  const n = chunks.reduce((a, c) => a + c.length, 0), all = new Float32Array(n);
  let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  const ratio = rate / 16000, len = Math.floor(n / ratio), pcm = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const a = Math.floor(i * ratio), b = Math.min(n, Math.floor((i + 1) * ratio));
    let s = 0; for (let j = a; j < b; j++) s += all[j];
    const v = Math.max(-1, Math.min(1, s / Math.max(1, b - a)));
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  const buf = new ArrayBuffer(44 + pcm.length * 2), dv = new DataView(buf);
  const w = (p, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(p + i, s.charCodeAt(i)); };
  w(0, "RIFF"); dv.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 16000, true);
  dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, pcm.length * 2, true);
  new Int16Array(buf, 44).set(pcm);
  return new Blob([buf], { type: "audio/wav" });
}

// ---------------------------------------------------------------- events
function bindFile() {
  const f = $("#file");
  if (f) f.onchange = (e) => { const x = e.target.files[0]; if (!x) return; if (x.size > 1_100_000) { T.err = "That clip is too large. Keep it under 30 seconds."; T.res = null; redraw(["verdict"]); return; } takeBlob(x, x.name); };
}
function bind(view) {
  bindFile();
  const m = $("#more"); if (m) m.addEventListener("toggle", () => animate(m));
  view.onclick = (e) => {
    const t = e.target.closest("[data-act],[data-sample],[data-pair]");
    if (!t) return;
    if (t.dataset.pair !== undefined) return setPair(+t.dataset.pair);
    if (t.dataset.sample !== undefined) return openSample(+t.dataset.sample);
    const a = t.dataset.act;
    if (a === "totry") { e.preventDefault(); history.replaceState(null, "", "#listen/try"); $("#try").scrollIntoView({ behavior: reduced() ? "auto" : "smooth" }); }
    else if (a === "rec") { if (T.rec) stopRecording(); else startRecording().catch((x) => { T.rec = null; T.err = `The microphone is not available here (${x.message}). You can upload a clip instead.`; T.res = null; redraw(); }); }
    else if (a === "ask") ask();
    else if (a === "clear") { T.blob = null; T.blobUrl = null; T.err = null; T.short = false; const i = firstReal(); if (i >= 0) openSample(i, false); redraw(); }
    else if (a === "rp-" || a === "rp+") { T.reprompts = Math.max(0, Math.min(99, T.reprompts + (a === "rp+" ? 1 : -1))); $("#rpv").textContent = T.reprompts; }
    else if (a === "prev") { T.prevIrr = !T.prevIrr; t.setAttribute("aria-checked", T.prevIrr); }
  };
}
export const leaveListen = () => stopRecording(true);
