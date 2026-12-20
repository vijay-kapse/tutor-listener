// Listen (Upload & ask): the same-word pair, then one verdict card for a sample, a recording or an upload.
import { $, $$, esc, S, IC, pct, secs, usd, int, up1, times, playBtn, wave, upsetMeter, fearMeter, animate, play, stop, api,
         plainWhy, WORD, peaksFromBuffer, reduced, refreshAudioUI } from "./core.js";
import { header } from "./shell.js";

const T = { pair: 0, sample: null, blob: null, blobUrl: null, blobName: null, blobPeaks: null, blobDur: null,
            rec: null, busy: false, err: null, res: null, short: false, reprompts: 0, prevIrr: false };

const SAMPLE_WORD = { calm: "Calm", calm_reasked: "Calm after many re-asks", watch: "Starting to sound irritated", upset_now: "Upset",
                      irritated_reasked: "Irritated after re-asks", ignore: "Talking to someone else",
                      acted_distressed: "Frightened or tearful", acted_calm: "Calm", acted_angry: "Angry" };
const NOTE = {
  to_system: ["Drives the rule", "If listeners say no, the turn is set aside and does not count."],
  upset: ["Drives the rule", "The upset level every decision is drawn on."],
  frustrated: ["Detail for a reviewer", "Does not change the action."],
  raised: ["Detail for a reviewer", "Does not change the action."],
  deliberate: ["Detail for a reviewer", "Does not change the action."],
  tone: ["Detail for a reviewer", "Does not change the action."],
  distressed: ["Shown only", "Cannot tell frightened from angry, so it drives nothing."],
  tearful: ["Drives the second route", "Together with frightened: the larger of the two is used."],
  frightened: ["Drives the second route", "Together with tearful: the larger of the two is used."],
  urgent: ["Shown only", "Drives nothing."],
};
const DISTRESS_IDS = ["distressed", "tearful", "frightened", "urgent"];
const ACTION_COLOR = { keep: "var(--keep)", watch: "var(--watch)", handoff: "var(--hand)", ignore: "var(--ignore)" };

// ---------------------------------------------------------------- the pair
const quoteOf = (t) => { const s = (t || "").trim(); return /[.?!]$/.test(s) ? s : s + "."; };
function pairCard(side, who, live) {
  const R = S.D.rule, a = side.action;
  return `<article class="card pcard${live ? " live" : ""}" aria-label="${esc(who)}">
    <div class="who"><span>${esc(who)}</span><span class="num">${secs(side.dur)}</span></div>
    <div class="audio-row" style="margin-top:20px">${playBtn(side.audio, `${who}, “${side.transcript}”`, "lg")}${wave(side.audio, { size: "lg" })}</div>
    <p class="quote">“${esc(quoteOf(side.transcript))}”</p>
    <div style="display:grid;gap:24px">
      <div class="meter"><div class="lab"><b>A transcript model reads</b><span class="num">${pct(side.text)} likely upset</span></div>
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
  return `<div class="pair" id="pair">${pairCard(p.keep, "Caller A", false)}${pairCard(p.handoff, "Caller B", false)}</div>
    <div class="pairfoot"><span>Real callers to an automated bus information line, held out from all tuning. Telephone quality.</span>
      <span>Chosen as the clearest examples, by a fixed rule: same words, similar transcript score, largest gap in how upset they sound.</span></div>`;
}
function pairNav() {
  const P = S.D.queue.pairs || [];
  if (P.length < 2) return "";
  const i = T.pair % P.length;
  return `<div class="pairnav" aria-label="Examples">
    <button class="btn quiet sm" data-pair="${(i + P.length - 1) % P.length}" aria-label="Previous example">${IC.back}</button>
    <div class="dots">${P.map((_, j) => `<button data-pair="${j}" aria-label="Example ${j + 1}" aria-current="${j === i}"><i></i></button>`).join("")}</div>
    <button class="btn quiet sm" data-pair="${(i + 1) % P.length}" aria-label="Next example">${IC.next}</button></div>`;
}

// ---------------------------------------------------------------- verdict card
function sampleResult(s) {
  return { source: "sample", acted: !!s.acted, audio: s.audio, prompt: s.prompt, transcript: s.transcript, signals: s.h, decision: s.decision,
    n_reprompts: s.n_reprompts, prev_irritated: s.prev_irritated, dur: s.dur, hume: { tokens: s.tokens, latency_ms: s.latency_ms, cost_usd: s.tokens * S.D.price_per_m / 1e6 } };
}
function answers(h) {
  const Q = S.D.questions.questions, ids = Object.keys(Q);
  const row = (id) => {
    const q = Q[id], [role, note] = NOTE[id] || ["", ""], drives = /^Drives/.test(role);
    let bar, val;
    if (q.type === "score") { const v = h[id]; bar = `<span class="b${drives ? " drives" : ""}"><i data-w="${(v / 4 * 100).toFixed(1)}"></i></span>`; val = `${v.toFixed(1)}<span class="faint"> /4</span>`; }
    else if (q.type === "choice") {
      const cols = { Calm: "var(--keep)", Irritated: "var(--watch)", Angry: "var(--hand)", Unsure: "#CBD5E1" };
      const items = q.criteria.map((c) => [c.name, h.tone[c.name] || 0]);
      bar = `<div><span class="stack">${items.map(([n, p]) => `<i style="width:${(p * 100).toFixed(1)}%;background:${cols[n] || "#CBD5E1"}" title="${esc(n)} ${pct(p)}"></i>`).join("")}</span>
        <span class="stackl">${items.map(([n, p]) => `<em style="--c:${cols[n] || "#CBD5E1"}">${esc(n)} <span class="num">${pct(p)}</span></em>`).join("")}</span></div>`;
      const top = items.slice().sort((a, b) => b[1] - a[1])[0];
      val = esc(top[0]);
    } else { const v = h[id]; bar = `<span class="b${drives ? " drives" : ""}"><i data-w="${(v * 100).toFixed(1)}"></i></span>`; val = pct(v); }
    return `<div class="arow"><div class="q">${esc(q.instructions)}<small class="${drives ? "drives" : ""}">${esc(role)}. ${esc(note)}</small></div>${bar}<span class="v num">${val}</span></div>`;
  };
  const main = ids.filter((id) => !DISTRESS_IDS.includes(id)).map(row).join("");
  const rest = h.frightened === undefined
    ? `<p class="hint" style="margin-top:12px">The last four questions (frightened, tearful, distressed, urgent) were added after these calls were scored. Record or upload a clip, or open an acted recording, to see them.</p>`
    : `<div class="agroup">Second route</div><div class="alist">${DISTRESS_IDS.map(row).join("")}</div>`;
  return `<details class="more" id="more"><summary>All ten answers <span>Share of listeners who would give each answer ${IC.chev}</span></summary>
    <div class="alist">${main}</div>${rest}</details>`;
}
function verdict() {
  if (T.busy) return `<div class="card vcard vstate" aria-live="polite"><div class="listening" aria-hidden="true">${"<i></i>".repeat(14)}</div>
    <h4>Listening</h4><p>Ten questions about this clip go to the listener model in one request. It usually answers in well under a second.</p>
    <div style="display:grid;gap:12px;margin-top:20px"><div class="skel" style="height:40px;width:55%"></div><div class="skel" style="height:14px;width:80%"></div><div class="skel" style="height:10px;margin-top:20px"></div></div></div>`;
  if (T.short) return `<div class="card vcard vstate" aria-live="polite"><span class="eyebrow">Your clip</span><h4 style="margin-top:4px">Too short to score</h4>
    <p>That was under one second of audio. The rule does not score turns this short: the caller stays with the AI agent and nothing changes. Record a little longer, a full phrase or sentence.</p>
    <div class="audio-row" style="margin-top:12px">${playBtn(T.blobUrl, "your clip")}${wave(T.blobUrl, { peaks: T.blobPeaks })}</div>
    <div><button class="btn quiet" data-act="clear">Start again</button></div></div>`;
  if (T.err) return `<div class="card vcard vstate" aria-live="polite"><span class="eyebrow">Something went wrong</span><h4 style="margin-top:4px">The clip could not be scored</h4>
    <p>${esc(T.err)}</p><div style="display:flex;gap:8px">${T.blob ? `<button class="btn" data-act="ask">Try again</button>` : ""}<button class="btn quiet" data-act="clear">Start again</button></div></div>`;
  const r = T.res;
  if (!r) return `<div class="card vcard vempty"><div><div class="ghost" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    <b>The verdict appears here</b><p>Record a turn, upload a clip, or open one of the stored turns above. Samples were scored once and cost nothing to open.</p></div></div>`;
  const d = r.decision, h = r.signals, a = d.action;
  const kind = h && h.frightened !== undefined ? Math.max(h.frightened, h.tearful) : null;
  const src = r.source === "sample" ? (r.acted ? `<span class="tag-acted">Acted recording, not a real caller</span>` : `<span>Stored turn from a held-out call</span>`) : `<span>${d.fallback ? "Decided just now" : "Scored just now"}</span>`;
  const note = d.agent_note;
  const n = r.n_reprompts || 0;
  return `<div class="card vcard"><div class="reveal">
    <div class="vtop"><span class="eyebrow">Verdict</span><div class="vsrc">${src}${d.fallback ? `<span class="chip plain">Fallback</span>` : ""}</div></div>
    <div class="vword"><span style="color:${d.priority ? "var(--prio)" : ACTION_COLOR[a]}">${WORD[a]}</span>${d.priority ? `<span class="chip prio nodot">Priority</span>` : ""}</div>
    <p class="vwhy">${esc(plainWhy(d, n))}</p>
    <div class="audio-row" style="margin-top:20px">${playBtn(r.audio, "this turn")}${wave(r.audio, { peaks: r.source === "live" ? T.blobPeaks : null })}</div>
    ${r.prompt || r.transcript ? `<dl class="vctx">${r.prompt ? `<dt>System</dt><dd>“${esc(r.prompt)}”</dd>` : ""}${r.transcript ? `<dt>Caller</dt><dd>“${esc(r.transcript)}”</dd>` : ""}</dl>` : ""}
    <div class="vmeters">${h ? upsetMeter(h.upset) : upsetMeter(null, { sub: "No listener answer" })}${fearMeter(kind)}</div>
    <div class="whisper${note ? "" : " none"}">${IC.whisper}<div><span>What the AI agent is told next</span><p>${note ? esc(note) : d.fallback ? "Nothing. No listener judgment was made on this turn." : "Nothing. The agent carries on as it was."}</p></div></div>
    <div class="vmeta num">${r.hume ? `<span>Answered in <b>${int(r.hume.latency_ms)} ms</b>${r.source === "sample" ? " when scored" : ""}</span><span><b>${int(r.hume.tokens)}</b> input tokens</span><span>Cost <b>${usd(r.hume.cost_usd, 5)}</b></span>` : `<span>No listener-model call was paid for${r.hume_error ? `: ${esc(r.hume_error)}` : ""}</span>`}
      ${r.source !== "sample" ? `<span>${n ? `Re-asked ${times(n)} before` : "Not re-asked before"} · previous turn ${r.prev_irritated ? "sounded irritated" : "did not sound irritated"}</span>` : ""}</div>
    ${h ? answers(h) : ""}
  </div></div>`;
}

// ---------------------------------------------------------------- capture panel
function capture() {
  const fixed = T.sample !== null, rec = T.rec;
  const recTitle = rec ? "Recording" : T.blob ? (T.blobName === "recording.wav" ? "Recorded" : "Clip ready") : "Press to record";
  const recSub = rec ? "Press again to stop. Up to 30 seconds." : T.blob ? (T.blobName === "recording.wav" ? "Record again to replace it." : "Press to record instead.") : "Speak as a caller would.";
  return `<div class="card capture">
    <h3>Your voice</h3>
    <div class="recwrap"><button class="recbtn${rec ? " on" : ""}" data-act="rec" aria-label="${rec ? "Stop recording" : "Start recording"}"><i></i></button>
      <div class="recinfo"><b id="rectitle">${recTitle}</b><span id="recsub">${recSub}</span></div></div>
    ${rec ? `<div class="level" id="level" aria-hidden="true">${"<i></i>".repeat(40)}</div>` : ""}
    ${!rec && T.blob ? `<div class="clip">${playBtn(T.blobUrl, "your clip", "sm")}${wave(T.blobUrl, { size: "sm", peaks: T.blobPeaks })}<span class="name num">${T.blobDur ? secs(T.blobDur) : esc(T.blobName)}</span></div>` : ""}
    <div class="or">or</div>
    <label class="btn quiet" style="width:100%">${IC.upload} Upload a WAV or MP3<input type="file" id="file" accept=".wav,.mp3,audio/wav,audio/mpeg" class="sr"></label>
    <div class="ctx">
      <div class="f"><span id="rpl">Times the system has already re-asked</span>
        <span class="stepper${fixed ? " dis" : ""}" role="group" aria-labelledby="rpl"><button data-act="rp-" aria-label="Fewer">−</button><output class="num" id="rpv">${T.reprompts}</output><button data-act="rp+" aria-label="More">+</button></span></div>
      <div class="f"><span id="pvl">Previous turn sounded irritated</span>
        <button class="switch" role="switch" aria-labelledby="pvl" aria-checked="${T.prevIrr}" data-act="prev" ${fixed ? "disabled" : ""}></button></div>
    </div>
    <div class="askrow"><button class="btn" data-act="ask" ${T.blob && !T.busy && !rec ? "" : "disabled"}>${T.busy ? "Listening…" : "Ask the listener"}</button>
      <p class="hint">${fixed ? "Showing a stored sample with its own call history. Record or upload to use these inputs." : "Live: your clip is sent to the listener model once, then discarded."}</p></div>
  </div>`;
}
function samples() {
  const sm = S.D.samples;
  const one = (s, i) => {
    const c = ACTION_COLOR[s.decision.action];
    return `<button class="schip${s.acted ? " acted" : ""}" data-sample="${i}" aria-pressed="${T.sample === i}" aria-label="${esc(SAMPLE_WORD[s.kind] || s.label)}${s.acted ? ", acted recording, not a real caller" : ""}"><span class="dot" style="background:${s.decision.priority ? "var(--prio)" : c}"></span>${esc(SAMPLE_WORD[s.kind] || s.label)}<span class="d num">${secs(s.dur)}</span></button>`;
  };
  const real = sm.map((s, i) => (s.acted ? "" : one(s, i))).join(""), acted = sm.map((s, i) => (s.acted ? one(s, i) : "")).join("");
  return `<div class="samples"><div class="grp"><span>Stored real callers</span><div class="pills">${real}</div></div>
    ${acted ? `<div class="grp"><span>Acted, not real callers</span><div class="pills">${acted}</div></div>` : ""}</div>`;
}
function credit() {
  return `<p class="credit">Acted recordings are actors reading set sentences, not real callers, converted to telephone quality. CREMA-D: Cao, Cooper, Keutmann, Gur, Nenkova and Verma, used under the Open Database License (ODbL). The frightened-or-tearful route was tested on acted recordings like these, with its false alarms measured on real calls.</p>`;
}

// ---------------------------------------------------------------- view
export function listenView(view, arg) {
  if (arg && arg.startsWith("sample-")) { const i = +arg.slice(7); if (S.D.samples[i] && T.sample !== i) openSample(i, false); }
  const P = S.D.queue.pairs || [], p = P[T.pair % (P.length || 1)];
  const word = p ? quoteOf(p.keep.transcript) : "No.";
  view.innerHTML = `${header({ crumb: "Upload &amp; ask", title: "Listen", purpose: "Hear a caller turn and see what the rule does with it: keep the caller with the AI, watch, or hand them to a person.",
      action: `<a class="btn" href="#listen/try" data-act="totry">Try your own voice</a>` })}
    <section class="hero"><div><h2>Same word. Different caller.</h2>
      <p>A transcript reads “${esc(word)}” either way. A listener hears whether it was said calmly or through gritted teeth. This demo listens to each caller turn and decides whether the AI agent keeps the caller or hands them to a person.</p></div>${pairNav()}</section>
    <div id="pairwrap">${pairBlock()}</div>
    <section class="sect" id="try"><div class="sect-h"><div><h2>Try your own voice</h2><p>Say something as a caller would, calm or fed up. One verdict comes back, with the line the AI agent would be told next.</p></div></div>
      <div id="samples">${samples()}</div>
      <div class="try"><div id="cap">${capture()}</div><div id="verdict">${verdict()}</div></div>${credit()}</section>`;
  animate(view);
  bind(view);
  if (arg === "try") requestAnimationFrame(() => $("#try").scrollIntoView({ behavior: reduced() ? "auto" : "smooth" }));
}
function redraw(which = ["cap", "verdict", "samples"]) {
  if (which.includes("cap") && $("#cap")) { $("#cap").innerHTML = capture(); bindFile(); }
  if (which.includes("verdict") && $("#verdict")) { $("#verdict").innerHTML = verdict(); animate($("#verdict")); const m = $("#more"); if (m) m.addEventListener("toggle", () => animate(m)); }
  if (which.includes("samples") && $("#samples")) $("#samples").innerHTML = samples();
  refreshAudioUI();
}
function setPair(i) {
  T.pair = i; stop();
  const P = S.D.queue.pairs, p = P[i];
  $("#pairwrap").innerHTML = pairBlock();
  $(".pairnav").outerHTML = pairNav();
  $(".hero p").innerHTML = `A transcript reads “${esc(quoteOf(p.keep.transcript))}” either way. A listener hears whether it was said calmly or through gritted teeth. This demo listens to each caller turn and decides whether the AI agent keeps the caller or hands them to a person.`;
  animate($("#pairwrap"));
}
function openSample(i, draw = true) {
  stopRecording(true);
  T.sample = i; T.blob = null; T.blobUrl = null; T.blobName = null; T.err = null; T.short = false;
  T.res = sampleResult(S.D.samples[i]); T.reprompts = T.res.n_reprompts; T.prevIrr = T.res.prev_irritated;
  history.replaceState(null, "", `#listen/sample-${i}`);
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
  if (T.reprompts === undefined) T.reprompts = 0;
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
function toWav(chunks, rate) {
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
    else if (a === "clear") { T.blob = null; T.blobUrl = null; T.res = null; T.err = null; T.short = false; T.sample = null; redraw(); }
    else if (a === "rp-" || a === "rp+") { if (T.sample !== null) return; T.reprompts = Math.max(0, Math.min(99, T.reprompts + (a === "rp+" ? 1 : -1))); $("#rpv").textContent = T.reprompts; }
    else if (a === "prev") { if (T.sample !== null) return; T.prevIrr = !T.prevIrr; t.setAttribute("aria-checked", T.prevIrr); }
  };
}
export const leaveListen = () => stopRecording(true);
