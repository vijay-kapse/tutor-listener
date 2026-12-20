// Listener check: three views over one rule. No framework; state in S, render() redraws the view.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => `${Math.round(x * 100)}%`;
const view = $("#view"), player = $("#player");
const S = { tab: "try", D: null, res: null, busy: false, err: null, sample: null, blob: null, blobName: null, script: "", attempt: 1, rec: null,
            qFilter: "all", cap: 10, open: null, aFilter: "decision" };

// What each answer is for. A question that changes no decision is not in the set.
const USED = {
  noise: "Re-record instead of judging speech through noise",
  understand: "The pass gate, and the band that goes to a coach",
  words_clear: "Second half of the pass gate; picks the word fix",
  pace: "Picks the pace fix",
  pause: "Picks the run-through fix",
  monotone: "Picks the melody fix",
  effort: "Self-check: must point the opposite way to question 2",
};
const FIX_WORD = { word: "one word", pause: "run it through", pace: "pace", melody: "melody", listen: "listen again" };
const DECISION_WORD = { pass: "Pass", repeat: "Repeat", "re-record": "Record again", unscored: "Not scored" };

async function api(path, opts) {
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.error === "login") { S.D = null; render(); throw new Error("login"); }
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

async function boot() {
  try { S.D = await api("/api/data"); S.cap = Math.min(10, S.D.queue.rows.length); } catch { /* shows the gate */ }
  // deep links: #queue, #agree, #how, #try/2 (opens the third stored attempt), #queue/<clip id>
  const [tab, arg] = location.hash.slice(1).split("/");
  if (S.D && ["try", "queue", "agree", "how"].includes(tab)) {
    S.tab = tab;
    if (tab === "try" && arg && S.D.samples[+arg]) { const s = S.D.samples[+arg]; S.sample = +arg; S.res = sampleResult(s); }
    if (tab === "queue" && arg) S.open = arg;
  }
  render();
}

// ------------------------------------------------------------------ shared pieces
function play(src) {
  if (player.dataset.src === src && !player.paused) { player.pause(); return; }
  player.dataset.src = src; player.src = src; player.play().catch(() => {});
}
function bars(items) {
  const top = Math.max(...items.map((i) => i.p));
  return `<div class="bars">${items.map((i) => `<div class="bar${i.p === top ? " hi" : ""}"><span class="lab">${esc(i.label)}</span><span class="track"><i style="width:${(i.p * 100).toFixed(1)}%"></i></span><span class="val num">${pct(i.p)}</span></div>`).join("")}</div>`;
}
function answerBlock(id, q, a, n) {
  let items, sum = "";
  if (q.type === "noul") items = [{ label: "Yes", p: a.noul }, { label: "No", p: 1 - a.noul }];
  else if (q.type === "score") {
    items = q.criteria.map((label, i) => ({ label: /^\d$/.test(label) ? `${label} of ${q.criteria.length}` : label, p: a.probabilities[String(i)] || 0 })).reverse();
    sum = `mean ${(a.score + 1).toFixed(1)} of ${q.criteria.length}`;
  } else items = q.criteria.map((c) => ({ label: c.name, p: a.probabilities[c.name] || 0 }));
  return `<div class="q"><div class="q-h"><span class="q-t">${n}. ${esc(q.instructions)}</span><span class="q-u">${esc(USED[id] || "")}</span></div>${bars(items)}${sum ? `<div class="small faint num" style="margin-top:3px">${sum}</div>` : ""}</div>`;
}
function answers(ans) {
  const Q = S.D.questions.questions;
  return Object.keys(Q).map((id, i) => (ans[id] ? answerBlock(id, Q[id], ans[id], i + 1) : "")).join("");
}
function wordChips(words) {
  return `<div class="words">${words.map((w) => {
    const cls = w.err === "Omission" ? "miss" : w.acc === null ? "" : w.acc < 60 ? "bad" : w.acc < 80 ? "low" : "";
    return `<span class="w ${cls}">${esc(w.word)}${w.acc !== null && w.err !== "Omission" ? `<small class="num">${Math.round(w.acc)}</small>` : ""}</span>`;
  }).join("")}</div>`;
}
function verdict(d) {
  const coach = d.coach;
  return `<div class="verdict"><div style="flex:1">
      <div class="big tone-${d.decision}">${DECISION_WORD[d.decision] || d.decision}</div>
      ${d.fix_text ? `<div class="fix">${esc(d.fix_text)}</div>` : d.decision === "pass" ? `<div class="fix muted">Move to the next sentence.</div>` : ""}
    </div><div style="text-align:right">${coach ? `<span class="chip coach">Coach queue</span>` : `<span class="chip plain">No coach needed</span>`}
      ${d.flags.includes("fallback") ? `<div style="margin-top:6px"><span class="chip plain">Fallback</span></div>` : ""}</div></div>
    <ul class="reasons">${d.reasons.map((r) => `<li>${esc(r[0].toUpperCase() + r.slice(1))}.</li>`).join("")}</ul>`;
}

// ------------------------------------------------------------------ gate
function gate() {
  $("#tabs").hidden = true;
  view.innerHTML = `<div class="card gate"><h2>Enter the access code</h2>
    <p class="muted small">The results in this app are shared privately with Hume. The code is in the email that brought you here.</p>
    <form id="login"><input type="password" name="code" placeholder="Access code" autocomplete="off" autofocus><button class="btn">Open</button></form>
    <div class="err" id="gerr"></div></div>`;
  $("#login").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: e.target.code.value }) }); await boot(); }
    catch (x) { $("#gerr").textContent = x.message; }
  };
}

// ------------------------------------------------------------------ view 1: upload & ask
function tryView() {
  const sm = S.D.samples;
  const left = `<div class="card"><h3>1. Pick a clip</h3>
      <div class="samples">${sm.map((s, i) => `<button class="sample${S.sample === i ? " on" : ""}" data-sample="${i}"><span class="t">${esc(s.text)}</span><span class="d num">${s.dur.toFixed(1)} s</span></button>`).join("")}</div>
      <p class="small faint" style="margin-top:8px">Six attempts from speakers the rule was never tuned on. Answers for these are stored, so they cost nothing to open.</p>
      <div class="or">or use your own</div>
      <div class="field"><label for="script">What was the speaker asked to say?</label>
        <textarea id="script" rows="2" maxlength="300" placeholder="The quick brown fox jumps over the lazy dog">${esc(S.script)}</textarea></div>
      <div class="field row">
        <button class="btn ghost${S.rec ? " rec-on" : ""}" id="rec">${S.rec ? "Stop" : "Record"}</button>
        <label class="btn ghost" style="cursor:pointer">Upload<input type="file" id="file" accept=".wav,.mp3,audio/wav,audio/mpeg" hidden></label>
        <span class="filepick" id="picked">${S.blobName ? esc(S.blobName) : "WAV or MP3, up to 30 s"}</span>
      </div>
      <div class="field row"><label for="attempt" style="margin:0">Attempt number on this sentence</label>
        <select id="attempt" style="width:70px">${[1, 2, 3, 4, 5].map((n) => `<option${S.attempt === n ? " selected" : ""}>${n}</option>`).join("")}</select></div>
      <div class="field row"><button class="btn" id="ask" ${S.blob && !S.busy ? "" : "disabled"}>${S.busy ? "Listening…" : "Ask"}</button>
        ${S.blob ? `<button class="btn ghost" id="hear">Play it back</button>` : ""}</div>
      ${S.err ? `<div class="err">${esc(S.err)}</div>` : ""}
    </div>`;
  let right;
  const r = S.res;
  if (!r) right = `<div class="card empty">Pick one of the six attempts, or record a sentence, to see what listeners would say and what the learner is told.</div>`;
  else {
    const az = r.azure;
    right = `<div class="card">
      <div class="row" style="justify-content:space-between;margin-bottom:14px"><div><span class="faint small">The learner was asked to say</span><div style="font-weight:550">${esc(r.script || "(no script given)")}</div></div>
        ${r.audio ? `<button class="play" data-play="${esc(r.audio)}">Play</button>` : ""}</div>
      ${verdict(r.decision)}
      <div class="sect"><h3>What listeners would say</h3>
        ${r.hume ? `<p class="small muted" style="margin-top:6px">Each bar is the share of listeners expected to give that answer. All seven are answered in one call.</p>${answers(r.hume.answers)}`
                 : `<div class="note">The listener model did not answer (${esc(r.hume_error || "unknown")}). The learner still got a decision, from the phoneme score alone, and the attempt is marked so it can be re-scored later.</div>`}
      </div>
      <div class="sect"><h3>Word scores from the phoneme scorer</h3>
        ${az ? `${wordChips(az.words)}<div class="kv num"><div><b>${Math.round(az.pron)}</b><span>overall, pass mark ${Math.round(S.D.rule.az_pass)}</span></div><div><b>${Math.round(az.accuracy)}</b><span>accuracy</span></div><div><b>${Math.round(az.fluency)}</b><span>fluency</span></div>${az.prosody != null ? `<div><b>${Math.round(az.prosody)}</b><span>prosody</span></div>` : ""}</div>`
             : `<div class="note">${esc(r.azure_note || "Not run for this clip.")}</div>`}
      </div>
      <div class="sect"><h3>This run</h3><div class="kv num">
        ${r.hume ? `<div><b>${r.hume.latency_ms} ms</b><span>listener model${r.source === "sample" ? ", when scored" : ", from this server"}</span></div>` : ""}
        ${az && az.latency_ms ? `<div><b>${az.latency_ms} ms</b><span>phoneme scorer</span></div>` : ""}
        ${r.hume ? `<div><b>${r.hume.tokens}</b><span>input tokens</span></div><div><b>$${r.hume.cost_usd.toFixed(5)}</b><span>cost of this attempt</span></div>` : ""}
        <div><b>${r.source === "sample" ? "Stored" : "Live"}</b><span>${r.source === "sample" ? "scored once, replayed" : "scored just now"}</span></div></div></div>
    </div>`;
  }
  view.innerHTML = `<h2>Upload &amp; ask</h2><p class="lead">One spoken attempt in. Seven listener judgments out as probabilities, word scores beside them, and the one thing the learner is told.</p><div class="grid2">${left}${right}</div>`;
  $("#script").oninput = (e) => { S.script = e.target.value; };
  $("#attempt").onchange = (e) => { S.attempt = +e.target.value; };
  $("#file").onchange = (e) => { const f = e.target.files[0]; if (!f) return; S.blob = f; S.blobName = f.name; S.sample = null; S.res = S.err = null; render(); };
  $("#rec").onclick = () => (S.rec ? stopRec() : startRec().catch((x) => { S.err = "The microphone is not available: " + x.message; render(); }));
  $("#ask").onclick = ask;
  if ($("#hear")) $("#hear").onclick = () => play(URL.createObjectURL(S.blob));
}
const sampleResult = (s) => ({ source: "sample", script: s.text, audio: `/audio/${s.utt}.wav`, decision: s.decision, azure: s.azure,
  hume: { answers: s.answers, tokens: s.tokens, latency_ms: s.latency_ms, cost_usd: s.tokens * 0.47 / 1e6 } });
function openSample(i) {
  S.sample = i; S.blob = null; S.blobName = null; S.err = null;
  S.res = sampleResult(S.D.samples[i]);
  history.replaceState(null, "", `#try/${i}`);
  render(); play(S.res.audio);
}
async function ask() {
  if (!S.blob || S.busy) return;
  S.busy = true; S.err = null; render();
  try {
    const f = new FormData();
    f.append("file", S.blob, S.blobName || "clip.wav"); f.append("script", S.script); f.append("attempt", String(S.attempt));
    S.res = await api("/api/ask", { method: "POST", body: f });
    S.res.audio = URL.createObjectURL(S.blob);
  } catch (x) { if (x.message !== "login") S.err = x.message; }
  S.busy = false; render();
}

// recording: 16 kHz mono 16-bit WAV, 30 s at most (what both services are sent)
async function startRec() {
  player.pause();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, channelCount: 1 } });
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  await ctx.resume();
  const src = ctx.createMediaStreamSource(stream), proc = ctx.createScriptProcessor(4096, 1, 1), chunks = [];
  proc.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(proc); proc.connect(ctx.destination);
  const t0 = Date.now();
  const tick = setInterval(() => { const s = (Date.now() - t0) / 1000, el = $("#picked"); if (el) el.textContent = `Recording ${s.toFixed(0)} s`; if (s >= 30) stopRec(); }, 250);
  S.rec = { stream, ctx, proc, src, chunks, tick, rate: ctx.sampleRate };
  S.res = S.err = null; S.sample = null; render();
}
function stopRec() {
  const r = S.rec; if (!r) return;
  clearInterval(r.tick); r.proc.disconnect(); r.src.disconnect(); r.stream.getTracks().forEach((t) => t.stop()); r.ctx.close();
  S.rec = null; S.blob = toWav(r.chunks, r.rate); S.blobName = "recording.wav"; render();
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

// ------------------------------------------------------------------ view 2: coach queue
function meter(pe) {
  const R = S.D.rule;
  return `<div class="meter"><i style="width:${(pe * 100).toFixed(1)}%"></i><span class="band" style="left:${R.t_lo * 100}%;width:${(R.t_pass - R.t_lo) * 100}%"></span></div>
    <div class="meter-l num"><span>${pct(pe)} find it easy</span></div>`;
}
function queueView() {
  const Q = S.D.queue, sum = Q.summary;
  const rows = Q.rows.filter((r) => S.qFilter === "all" || (S.qFilter === "coach" ? r.decision.coach : r.decision.decision === S.qFilter));
  let cut = false;
  const body = rows.map((r, i) => {
    const d = r.decision, inCap = i < S.cap && d.coach;
    let line = "";
    if (!cut && S.qFilter !== "pass" && S.qFilter !== "repeat" && (i >= S.cap || !d.coach)) { cut = true; if (i > 0) line = `<div class="cutline">Above this line: the ${i} attempts a coach hears today. Below: the app handles them alone.</div>`; }
    const open = S.open === r.utt;
    return `${line}<div class="qrow" data-open="${r.utt}">
        <span class="rank num">${i + 1}</span>
        <button class="play" data-play="/audio/${r.utt}.wav">Play</button>
        <div class="script"><b>${esc(r.text)}</b><span>${esc(d.reasons.map((x) => x[0].toUpperCase() + x.slice(1)).join(". "))}.</span></div>
        <div><span class="chip ${d.decision}">${DECISION_WORD[d.decision]}${d.fix && d.fix !== "noise" ? `: ${FIX_WORD[d.fix] || d.fix}` : ""}</span>${inCap ? ` <span class="chip coach">Coach</span>` : ""}</div>
        <div class="c5">${meter(d.p_easy)}</div>
        <div class="c6 num">${r.az.pron != null ? Math.round(r.az.pron) : "n/a"}<div class="meter-l">of 100</div></div>
      </div>${open ? detail(r) : ""}`;
  }).join("");
  view.innerHTML = `<h2>Coach queue</h2>
    <p class="lead">${sum.n.toLocaleString()} attempts from ${sum.speakers} speakers the rule never saw, ${Q.rows.length} of them shown here. Coach time is the scarce thing, so attempts are ranked by how much a person adds: listeners would split, or the listener model and the phoneme scorer point opposite ways.</p>
    <div class="tiles num">
      <div class="tile"><b>${pct(sum.share.pass)}</b><span>pass</span><small>move to the next sentence</small></div>
      <div class="tile"><b>${pct(sum.share.repeat)}</b><span>repeat with one fix</span><small>${Object.entries(sum.fixes).map(([k, v]) => `${k} ${pct(v)}`).join(" · ")}</small></div>
      <div class="tile"><b>${pct(sum.share.coach)}</b><span>worth a coach's ear</span><small>of all attempts, before capacity</small></div>
      <div class="tile"><b>${sum.latency_p50_ms} ms</b><span>listener model, median</span><small>${sum.latency_p95_ms} ms at the 95th percentile</small></div>
      <div class="tile"><b>$${(sum.cost_per_attempt * 1000).toFixed(2)}</b><span>per 1,000 attempts</span><small>${sum.tokens_median} input tokens each</small></div>
    </div>
    <div class="toolbar">
      <div class="seg">${[["all", "All"], ["coach", "Coach queue"], ["repeat", "Repeat"], ["pass", "Pass"]].map(([k, l]) => `<button data-f="${k}" class="${S.qFilter === k ? "on" : ""}">${l}</button>`).join("")}</div>
      <label class="cap">Coach has time for <input type="range" id="cap" min="0" max="${Math.min(40, Q.rows.filter((r) => r.decision.coach).length)}" value="${S.cap}"> <b class="num" id="capn">${S.cap}</b> today</label>
    </div>
    <div class="card" style="padding:0">
      <div class="qrow qhead"><span>#</span><span></span><span>Sentence and why it ranks here</span><span>Decision</span><span class="c5">Listeners</span><span class="c6">Phoneme score</span></div>
      ${body || `<div class="empty">Nothing in this filter.</div>`}
    </div>`;
  $("#cap").oninput = (e) => { $("#capn").textContent = e.target.value; };
  $("#cap").onchange = (e) => { S.cap = +e.target.value; queueView(); };
}
function detail(r) {
  const e = r.experts;
  return `<div class="detail"><div class="cols">
    <div><h3 style="margin-top:16px">What listeners would say</h3>${answers(r.answers)}</div>
    <div>
      <h3 style="margin-top:16px">What the learner is told</h3><p style="margin-top:6px">${esc(r.decision.fix_text || "Move to the next sentence.")}</p>
      <h3 style="margin-top:18px">Phoneme scorer</h3>
      <div class="kv num"><div><b>${r.az.pron != null ? Math.round(r.az.pron) : "n/a"}</b><span>overall, pass mark ${Math.round(S.D.rule.az_pass)}</span></div>
        <div><b>${r.az.worst_word ? esc(r.az.worst_word) : "n/a"}</b><span>weakest word${r.az.worst_word_acc != null ? `, ${Math.round(r.az.worst_word_acc)}` : ""}</span></div></div>
      <h3 style="margin-top:18px">Measured from the waveform</h3>
      <div class="kv num"><div><b>${r.measured.wps.toFixed(1)}</b><span>words per second</span></div><div><b>${pct(r.measured.pause_share)}</b><span>of the clip is pauses</span></div></div>
      <h3 style="margin-top:18px">A plain transcript would show</h3><p style="margin-top:6px" class="muted">${r.stt && r.stt.hyp ? `"${esc(r.stt.hyp)}"${r.stt.exact ? " (matches the script word for word)" : ""}` : "not available"}</p>
      <h3 style="margin-top:18px">Five experts, sentence accuracy out of 10</h3>
      <div class="experts num">${e.accuracy.map((v) => `<span class="${v >= 7 ? "g" : "b"}">${v}</span>`).join("")}</div>
      <p class="small faint" style="margin-top:6px">Shown for checking the rank. The rule never sees these. ${e.good_votes} of 5 scored it 7 or more.</p>
    </div></div></div>`;
}

// ------------------------------------------------------------------ view 3: agreement
function ci(k, n) {            // Wilson 95% interval
  if (!n) return "";
  const z = 1.96, p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return `${pct(Math.max(0, c - h))} to ${pct(Math.min(1, c + h))}`;
}
function agreeView() {
  const A = S.D.agreement;
  const method = `<div class="card"><h3>How the labels were made</h3><ol class="steps">
      <li><b>130 clips chosen by a seeded rule</b> from speakers held out of all tuning, spread across weak, middling and strong attempts. Committed to the repository before any of them was scored.</li>
      <li><b>Labeled blind.</b> The labeling page shows the clip and the script and nothing else: no model answer, no expert score, no phoneme score. Every label carries a written note.</li>
      <li><b>Label file committed before the model heard the clips.</b> The commit hash is in the repository history, ahead of the scoring run.</li>
      <li><b>30 clips labeled a second time</b> on a later day, to measure how often one listener agrees with himself. No model can be asked to beat that.</li></ol></div>`;
  if (A.status !== "ready") {
    view.innerHTML = `<h2>Agreement</h2><p class="lead">The model against one listener's own labels, with every disagreement listed.</p>
      <div class="card"><h3>Status</h3><p style="margin-top:8px"><b class="num">${A.labeled || 0} of ${A.n || 130}</b> clips labeled so far. The comparison appears here once the label file is committed and the clips are scored. Until then the model has not heard these clips.</p></div>${method}`;
    return;
  }
  const dq = A.questions.find((q) => q.id === S.aFilter) || A.questions[0];
  const list = A.clips.filter((c) => c.disagree.includes(dq.id));
  view.innerHTML = `<h2>Agreement</h2>
    <p class="lead">${A.n} clips from held-out speakers, labeled blind by ${esc(A.rater)} before the model heard them. Intervals are 95%.</p>
    <div class="tiles num">${A.headline.map((h) => `<div class="tile"><b>${pct(h.k / h.n)}</b><span>${esc(h.label)}</span><small>${h.k} of ${h.n} · ${ci(h.k, h.n)}</small></div>`).join("")}</div>
    <div class="card" style="margin-top:16px"><h3>Question by question</h3>
      <table style="margin-top:8px"><tr><th>Question</th><th>His answers</th><th class="n">Model agrees</th><th class="n">95% interval</th><th class="n">Model expected to agree</th><th class="n">Disagreements</th></tr>
      ${A.questions.map((q) => `<tr><td>${esc(q.text)}</td><td class="muted">${esc(q.dist)}</td><td class="n num">${pct(q.k / q.n)} <span class="faint">(${q.k}/${q.n})</span></td><td class="n num">${ci(q.k, q.n)}</td><td class="n num">${q.expected != null ? pct(q.expected) : ""}</td>
        <td class="n"><button class="btn ghost" style="padding:3px 10px;font-size:13px" data-af="${q.id}">${q.n - q.k} ${S.aFilter === q.id ? "shown" : "show"}</button></td></tr>`).join("")}</table>
      <p class="small faint" style="margin-top:10px">"Model expected to agree" is the model's own forecast: the average probability it gave to its top answer. If the forecast is honest, it matches the column beside it.</p></div>
    ${A.matrix ? `<div class="card"><h3>Pass or repeat: his call against each system</h3><table style="margin-top:8px"><tr><th></th><th class="n">Both pass</th><th class="n">Both repeat</th><th class="n">System passes, he would not</th><th class="n">System repeats, he would pass</th></tr>
      ${A.matrix.map((m) => `<tr><td>${esc(m.label)}</td><td class="n num">${m.pp}</td><td class="n num">${m.rr}</td><td class="n num">${m.pr}</td><td class="n num">${m.rp}</td></tr>`).join("")}</table></div>` : ""}
    <div class="card"><h3>Disagreements on: ${esc(dq.text)} (${list.length})</h3>
      ${list.map((c) => `<div class="dis"><button class="play" data-play="/audio/${c.utt}.wav">Play</button><div>
        <b style="font-weight:550">${esc(c.text)}</b>
        <div class="who"><span class="chip plain">He said: ${esc(c.mine[dq.id])}</span><span class="chip plain">Model: ${esc(c.model[dq.id])}</span><span class="chip ${c.rule}">Rule: ${DECISION_WORD[c.rule]}</span><span class="chip plain">Experts: ${c.good_votes} of 5 good</span>${c.pron != null ? `<span class="chip plain">Phoneme score ${Math.round(c.pron)}</span>` : ""}</div>
        <p class="small" style="margin-top:6px"><span class="faint">His note:</span> <q>${esc(c.note)}</q></p></div></div>`).join("") || `<div class="empty">No disagreements on this question.</div>`}
    </div>${method}`;
}

// ------------------------------------------------------------------ view 4: how it decides
function howView() {
  const R = S.D.rule, Q = S.D.questions.questions;
  view.innerHTML = `<h2>How it decides</h2><p class="lead">One rule, plain arithmetic, no second model. Thresholds were fitted on development speakers and frozen in a commit before any held-out clip was scored.</p>
    <div class="card"><h3>The rule</h3><ol class="steps">
      <li><b>Pass</b> when at least ${pct(R.t_pass)} of listeners would call the attempt easy to understand (4 or 5 on question 2) and at least ${pct(R.w_pass)} would recognise every word.</li>
      <li><b>Record again</b> when it does not pass and background noise is near certain (${pct(R.noise_hi)} or more). Noise lowers every other answer, so the speech is not judged through it.</li>
      <li><b>Repeat with one fix</b> otherwise. The fix is the first that applies: a word the phoneme scorer puts under ${R.az_word_bad}, or under ${pct(R.w_lo)} recognising every word; a stop inside the sentence (${pct(R.pause_hi)} or more hear one); slow pace (${pct(R.slow_hi)}); flat melody (${pct(R.mono_hi)}); failing all of those, listen to the model again.</li>
      <li><b>Coach queue</b> when a person adds something: listeners would split (${pct(R.t_lo)} to ${pct(R.t_pass)} find it easy); the listener model and the phoneme scorer point opposite ways (their estimates of the chance the attempt is good differ by ${pct(R.gap_hi)} or more); the two opposite questions disagree; or the learner is on attempt ${R.stuck_after} or later without a pass. Ranked by the size of the disagreement plus how close listeners are to an even split.</li>
      <li><b>If the listener model is slow or down</b> (no answer in 4 seconds), the learner still gets a decision from the phoneme score alone and the attempt is marked for re-scoring.</li></ol></div>
    <div class="card"><h3>Where the pass mark comes from</h3>
      <p style="margin-top:8px">Telling a learner "fine" when listeners would struggle is counted as ${R.fp_cost} times worse than one needless repeat. With that ratio, passing is the cheaper mistake only when the chance the attempt is good is ${pct(R.fp_cost / (R.fp_cost + 1))} or more, which on development speakers falls at ${pct(R.t_pass)} of listeners finding it easy. Change the ratio and the mark moves; nothing else in the rule does.</p></div>
    <div class="card"><h3>The seven questions, in the order they are always asked</h3>
      <table style="margin-top:8px"><tr><th>#</th><th>Question</th><th>Answers</th><th>What it changes</th></tr>
      ${Object.entries(Q).map(([id, q], i) => `<tr><td class="num">${i + 1}</td><td>${esc(q.instructions)}</td><td class="muted">${q.type === "noul" ? "Yes / No" : q.type === "score" ? `${esc(q.criteria[0])} … ${esc(q.criteria[q.criteria.length - 1])} (${q.criteria.length} steps)` : q.criteria.map((c) => esc(c.name)).join(" / ")}</td><td>${esc(USED[id])}</td></tr>`).join("")}</table>
      <p class="small faint" style="margin-top:10px">No question asks about feelings, and none asks how native the speaker sounds. The answers are about one attempt, never about the person.</p></div>
    <div class="card"><h3>This demo's own budget</h3><p style="margin-top:8px" class="num">${S.D.spend.calls} live calls and ${S.D.spend.tokens.toLocaleString()} input tokens so far, against a cap of ${S.D.spend.cap.toLocaleString()}. Past the cap, uploads get the fallback path. The six stored attempts and both other views never call the model.</p></div>`;
}

// ------------------------------------------------------------------ shell
function render() {
  if (!S.D) return gate();
  const tabs = $("#tabs"); tabs.hidden = false;
  for (const b of tabs.querySelectorAll("button")) b.classList.toggle("on", b.dataset.tab === S.tab);
  ({ try: tryView, queue: queueView, agree: agreeView, how: howView })[S.tab]();
}
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-tab],[data-play],[data-sample],[data-f],[data-af],[data-open]");
  if (!t) return;
  if (t.dataset.tab) { S.tab = t.dataset.tab; player.pause(); window.scrollTo(0, 0); history.replaceState(null, "", `#${S.tab}`); render(); }
  else if (t.dataset.play) { e.stopPropagation(); play(t.dataset.play); }
  else if (t.dataset.sample) openSample(+t.dataset.sample);
  else if (t.dataset.f) { S.qFilter = t.dataset.f; S.open = null; render(); }
  else if (t.dataset.af) { S.aFilter = t.dataset.af; render(); }
  else if (t.dataset.open && !e.target.closest(".detail")) { S.open = S.open === t.dataset.open ? null : t.dataset.open; render(); }
});
boot();
