// Listener check: four views over one hand-off rule. No framework; state in S, render() redraws the view.
// This file carries no result figures. Every number shown arrives through the gated /api/data response.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => `${Math.round(x * 100)}%`;
const rp = (n) => `${n} re-prompt${n === 1 ? "" : "s"}`;
const TAG = { neutral: "neutral", slightlyAngry: "slightly angry", angry: "angry", veryAngry: "very angry", garbage: "garbage (no usable speech)" };
const CLS = { HOT: "hot, at least one angry or very angry tag", GREY: "grey, slightly angry at most", CLEAN: "clean, no angry tag" };
const f2 = (x) => (x === null || x === undefined ? "n/a" : x.toFixed(2));
const view = $("#view"), player = $("#player");
const S = { tab: "try", D: null, res: null, busy: false, err: null, sample: null, blob: null, blobName: null, reprompts: 0, prevIrr: false, rec: null,
            flag: "all", act: "any", cap: 10, open: null, aOnly: true };

const FLAGS = ["upset, counters never tripped", "upset before the counters", "system struggled, caller stayed calm"];
const ACT_WORD = { keep: "Stay with the agent", watch: "Stay, and watch", handoff: "Hand off to a person", ignore: "Not counted" };
const ACT_SHORT = { keep: "Keep", watch: "Watch", handoff: "Hand off", ignore: "Ignore" };
// What each of the ten answers does. Two drive the anger route, and two drive the frightened-or-tearful route.
const USED = {
  to_system: "Drives the rule: a turn below the line does not count",
  upset: "Drives the rule: the heat that every line is drawn on",
  frustrated: "Supporting evidence in the review queue only",
  raised: "Supporting evidence in the review queue only",
  deliberate: "Supporting evidence in the review queue only",
  tone: "Supporting evidence in the review queue only",
  distressed: "Shown for the person listening; drives nothing",
  tearful: "Drives the second route, together with frightened",
  frightened: "Drives the second route, together with tearful",
  urgent: "Shown for the person listening; drives nothing",
};
const DISTRESS_IDS = ["distressed", "tearful", "frightened", "urgent"];
const ROUTE_WORD = { anger: "Angry route", distress: "Frightened-or-tearful route", both: "Both routes" };
const CHANGES = {
  to_system: "Turns where this is below the line are ignored: they do not count as scored and change nothing.",
  upset: "Everything. Hand off when it reaches the upset line, or the irritated line together with re-asks or a second irritated turn.",
  frustrated: "Nothing in the rule. Shown beside each turn when a reviewer opens a call.",
  raised: "Nothing in the rule. Shown beside each turn when a reviewer opens a call.",
  deliberate: "Nothing in the rule. Shown beside each turn when a reviewer opens a call.",
  tone: "Nothing in the rule. Shown beside each turn when a reviewer opens a call.",
  distressed: "Nothing in the rule. Shown beside the turn; the general distress score cannot tell frightened from angry.",
  tearful: "Second route. The larger of this and the frightened answer is the heat that the two second-route lines are drawn on.",
  frightened: "Second route. The larger of this and the tearful answer is the heat that the two second-route lines are drawn on.",
  urgent: "Nothing in the rule. Shown beside the turn.",
};

async function api(path, opts) {
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.error === "login") { S.D = null; render(); throw new Error("login"); }
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

async function boot() {
  try { S.D = await api("/api/data"); S.cap = Math.min(10, S.D.queue.calls.length); } catch { /* shows the gate */ }
  // deep links: #try/2 (the third stored turn), #queue/<call id>, #agree, #how
  const [tab, arg] = location.hash.slice(1).split("/");
  if (S.D && ["try", "queue", "agree", "how"].includes(tab)) {
    S.tab = tab;
    if (tab === "try" && arg && S.D.samples[+arg]) { S.sample = +arg; S.res = sampleResult(S.D.samples[S.sample]); S.reprompts = S.res.n_reprompts; S.prevIrr = S.res.prev_irritated; }
    if (tab === "queue" && arg) { S.open = arg; S.flag = "all"; S.act = "any"; }
  }
  render();
  if (S.tab === "queue" && S.open) { const el = document.querySelector(`[data-open="${CSS.escape(S.open)}"]`); if (el) el.scrollIntoView({ block: "center" }); }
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
// h: the signals the rule reads (to_system, upset, upset_probs, frustrated, raised, deliberate, tone)
function answerBlock(id, q, h, n) {
  let items, sum = "";
  if (q.type === "score") {   // "upset" and "distressed": five steps, mean shown
    items = q.criteria.map((label, i) => ({ label, p: h[id + "_probs"][i] || 0 })).reverse();
    sum = `mean ${h[id].toFixed(2)} of 4`;
  } else if (id === "tone") items = q.criteria.map((c) => ({ label: c.name, p: h.tone[c.name] || 0 }));
  else items = [{ label: "Yes", p: h[id] }, { label: "No", p: 1 - h[id] }];
  return `<div class="q"><div class="q-h"><span class="q-t">${n}. ${esc(q.instructions)}</span><span class="q-u">${esc(USED[id] || "")}</span></div>${bars(items)}${sum ? `<div class="small faint num" style="margin-top:3px">${sum}</div>` : ""}</div>`;
}
function answers(h) {
  const Q = S.D.questions.questions, ids = Object.keys(Q), R = S.D.rule;
  const main = ids.filter((id) => !DISTRESS_IDS.includes(id)).map((id) => answerBlock(id, Q[id], h, ids.indexOf(id) + 1)).join("");
  if (h.frightened === undefined) {
    return main + `<div class="sect"><h3>Not just angry: does the caller sound frightened or tearful?</h3><div class="note">This stored turn was scored with the first six questions only, before the four below were added. Upload a clip to see them.</div></div>`;
  }
  const k = Math.max(h.frightened, h.tearful);
  return main + `<div class="sect"><h3>Not just angry: does the caller sound frightened or tearful?</h3>
    <p class="small muted" style="margin-top:6px">Two of these four answers drive a second route: the larger of "frightened" and "tearful" is its heat, now <b class="num">${k.toFixed(2)}</b>.
      At ${R.distress_line.toFixed(2)} or more the caller is handed to a person with priority; at ${R.distress_watch.toFixed(2)} or more the agent is told to slow down and reassure, and a second scored turn running hands off.
      The other two, "distressed" and "urgent", are shown and drive nothing.</p>
    ${DISTRESS_IDS.map((id) => answerBlock(id, Q[id], h, ids.indexOf(id) + 1)).join("")}</div>`;
}
function verdict(d, extra = "") {
  const flags = (d.priority ? `<span class="chip priority">Priority</span> ` : "") + (d.route ? `<span class="chip plain">${ROUTE_WORD[d.route]}</span>` : "");
  extra = flags + (flags && extra ? " " : "") + extra;
  return `<div class="verdict"><div style="flex:1">
      <div class="big tone-${d.action}">${ACT_WORD[d.action]}</div>
      <div class="why">${esc(d.why[0].toUpperCase() + d.why.slice(1))}.</div>
      <div class="what">${esc(S.D.rule.actions[d.action])}</div>
      <div class="told"><span>What the AI agent is told next</span>${d.agent_note ? esc(d.agent_note) : d.fallback ? `<i>Nothing: no listener judgment was made on this turn.</i>` : `<i>Nothing: the agent carries on.</i>`}</div>
    </div><div style="text-align:right">${d.fallback ? `<span class="chip plain">Fallback</span>` : ""}${extra}</div></div>`;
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
const sampleResult = (s) => ({ source: "sample", acted: !!s.acted, audio: s.audio, prompt: s.prompt, transcript: s.transcript, signals: s.h, decision: s.decision,
  n_reprompts: s.n_reprompts, prev_irritated: s.prev_irritated, hume: { tokens: s.tokens, latency_ms: s.latency_ms, cost_usd: s.tokens * S.D.price_per_m / 1e6 } });

const sampleBtn = (s, i) => `<button class="sample${S.sample === i ? " on" : ""}" data-sample="${i}"><span class="t">${esc(s.label)}<small>${s.acted ? "acted, not a real caller" : `${rp(s.n_reprompts)} so far`}</small></span><span class="d num">${s.dur.toFixed(1)} s</span></button>`;

function tryView() {
  const sm = S.D.samples, fixed = S.res && S.res.source === "sample";
  const left = `<div class="card"><h3>1. Pick a turn</h3>
      <div class="samples">${sm.map((s, i) => s.acted ? "" : sampleBtn(s, i)).join("")}</div>
      <p class="small faint" style="margin-top:8px">Six real caller turns, chosen by rule to cover each action. Their answers are stored, so opening them costs nothing.</p>
      ${sm.some((s) => s.acted) ? `<h3 style="margin-top:16px">Acted recordings</h3><div class="samples">${sm.map((s, i) => s.acted ? sampleBtn(s, i) : "").join("")}</div>
      <p class="small faint" style="margin-top:8px">Four acted recordings (CREMA-D), not real callers: actors read set sentences in different ways, converted to telephone quality. Chosen by rule: the two with the highest frightened-or-tearful heat among the distressed ones, then one calm and one angry. Answers are stored; opening them costs nothing.</p>
      <p class="small faint" style="margin-top:4px">CREMA-D: Cao, Cooper, Keutmann, Gur, Nenkova and Verma (2014), used under the Open Database License (ODbL).</p>` : ""}
      <div class="or">or use your own</div>
      <div class="field row">
        <button class="btn ghost${S.rec ? " rec-on" : ""}" id="rec">${S.rec ? "Stop" : "Record"}</button>
        <label class="btn ghost" style="cursor:pointer">Upload<input type="file" id="file" accept=".wav,.mp3,audio/wav,audio/mpeg" hidden></label>
        <span class="filepick" id="picked">${S.blobName ? esc(S.blobName) : "WAV or MP3, up to 30 s"}</span>
      </div>
      <div class="inputs">
        <div class="field"><label for="rp">Re-prompts so far</label><input type="number" id="rp" min="0" max="99" step="1" value="${S.reprompts}" ${fixed ? "disabled" : ""}></div>
        <div class="field"><label for="pv">Previous turn sounded</label><select id="pv" ${fixed ? "disabled" : ""}><option value="0"${S.prevIrr ? "" : " selected"}>not irritated</option><option value="1"${S.prevIrr ? " selected" : ""}>irritated</option></select></div>
      </div>
      <div class="field row"><button class="btn" id="ask" ${S.blob && !S.busy && !fixed ? "" : "disabled"}>${S.busy ? "Listening…" : "Ask"}</button>
        ${S.blob ? `<button class="btn ghost" id="hear">Play it back</button>` : ""}</div>
      ${S.err ? `<div class="err">${esc(S.err)}</div>` : ""}
    </div>`;
  let right;
  const r = S.res;
  if (!r) right = `<div class="card empty">Pick one of the stored turns, or record or upload one, to see what listeners would say and what the rule does with it.</div>`;
  else {
    right = `<div class="card">
      <div class="row" style="justify-content:space-between;margin-bottom:14px;align-items:flex-start">
        <div style="flex:1;min-width:0">${r.prompt ? `<div class="say"><span>The phone system had just said</span>${esc(r.prompt)}</div>` : r.acted ? `<span class="faint small">Acted recording (CREMA-D), telephone quality. An actor, not a real caller, and no phone system was involved.</span>` : `<span class="faint small">${rp(r.n_reprompts)} so far, previous turn ${r.prev_irritated ? "sounded irritated" : "did not sound irritated"}</span>`}
          ${r.transcript ? `<div class="say"><span>A modern transcript of the caller</span>${esc(r.transcript)}</div>` : ""}</div>
        ${r.audio ? `<button class="play" data-play="${esc(r.audio)}" style="margin-left:14px">Play</button>` : ""}</div>
      ${verdict(r.decision)}
      <div class="sect"><h3>What listeners would say</h3>
        ${r.signals ? `<p class="small muted" style="margin-top:6px">Each bar is the share of listeners expected to give that answer. All ten are answered in one call.</p>${answers(r.signals)}`
                    : `<div class="note">The listener model did not answer (${esc(r.hume_error || "unknown")}). The caller still got an action, from the phone system's own re-prompt count alone, and the turn is marked as a fallback.</div>`}
      </div>
      <div class="sect"><h3>This run</h3><div class="kv num">
        ${r.hume ? `<div><b>${r.hume.latency_ms} ms</b><span>listener model${r.source === "sample" ? ", when scored" : ", from this server"}</span></div>
          <div><b>${r.hume.tokens}</b><span>input tokens</span></div><div><b>$${r.hume.cost_usd.toFixed(5)}</b><span>cost of this turn</span></div>` : `<div><b>none</b><span>no listener-model call was made or paid for</span></div>`}
        <div><b>${r.source === "sample" ? "Stored" : "Live"}</b><span>${r.source === "sample" ? "scored once, replayed" : "scored just now"}</span></div></div></div>
    </div>`;
  }
  view.innerHTML = `<h2>Upload &amp; ask</h2><p class="lead">One caller turn in. Ten listener judgments out as probabilities, and the one thing the rule says to do: stay with the phone agent or hand the caller to a person.</p><div class="grid2">${left}${right}</div>`;
  $("#rp").oninput = (e) => { S.reprompts = Math.max(0, Math.min(99, parseInt(e.target.value, 10) || 0)); };
  $("#pv").onchange = (e) => { S.prevIrr = e.target.value === "1"; };
  $("#file").onchange = (e) => { const f = e.target.files[0]; if (!f) return; S.blob = f; S.blobName = f.name; S.sample = null; S.res = S.err = null; render(); };
  $("#rec").onclick = () => (S.rec ? stopRec() : startRec().catch((x) => { S.err = "The microphone is not available: " + x.message; render(); }));
  $("#ask").onclick = ask;
  if ($("#hear")) $("#hear").onclick = () => play(URL.createObjectURL(S.blob));
}
function openSample(i) {
  S.sample = i; S.blob = null; S.blobName = null; S.err = null;
  S.res = sampleResult(S.D.samples[i]); S.reprompts = S.res.n_reprompts; S.prevIrr = S.res.prev_irritated;
  history.replaceState(null, "", `#try/${i}`);
  render(); play(S.res.audio);
}
async function ask() {
  if (!S.blob || S.busy) return;
  S.busy = true; S.err = null; render();
  try {
    const f = new FormData();
    f.append("file", S.blob, S.blobName || "clip.wav"); f.append("reprompts", String(S.reprompts)); f.append("prev_irritated", S.prevIrr ? "true" : "false");
    S.res = await api("/api/ask", { method: "POST", body: f });
    S.res.audio = URL.createObjectURL(S.blob);
  } catch (x) { if (x.message !== "login") S.err = x.message; }
  S.busy = false; render();
}

// recording: 16 kHz mono 16-bit WAV, 30 s at most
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

// ------------------------------------------------------------------ view 2: calls to review
function heatColor(h) {   // 0 to 3+ of 4: pale to the plum used for hand-offs
  const t = Math.max(0, Math.min(1, h / 3)), a = [238, 236, 229], b = [122, 46, 77];
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(",")})`;
}
function strip(c) {
  const n = c.turns.length;
  const cells = c.turns.map((t) => {
    const bg = !t.scored ? "#cfcfca" : t.action === "ignore" ? "#e4e3de" : heatColor(t.heat);
    const tip = `turn ${t.turn}: ${t.scored ? `heat ${f2(t.heat)}, ${ACT_SHORT[t.action].toLowerCase()}` : "not scored"}, ${rp(t.n_reprompts)}`;
    return `<i style="background:${bg}" title="${esc(tip)}"></i>`;
  }).join("");
  const at = (turn) => { const i = c.turns.findIndex((t) => t.turn === turn); return i < 0 ? null : ((i + 0.5) / n * 100).toFixed(2); };
  const r = c.rule_turn !== null ? at(c.rule_turn) : null, k = c.counter_turn !== null ? at(c.counter_turn) : null;
  return `<div class="strip">${cells}${r !== null ? `<b class="mk" style="left:${r}%" title="rule hands off at turn ${c.rule_turn}"></b>` : ""}${k !== null ? `<b class="mc" style="left:${k}%" title="counter rule hands off at turn ${c.counter_turn}"></b>` : ""}</div>`;
}
function meter(score) {
  const R = S.D.rule, max = 4;
  return `<div class="meter"><i style="width:${Math.min(100, score / max * 100).toFixed(1)}%"></i><span class="band" style="left:${R.warm / max * 100}%;width:${(R.hot - R.warm) / max * 100}%"></span></div>
    <div class="meter-l num"><span>${f2(score)} of 4</span></div>`;
}
function callMatches(c) {
  if (S.flag === "none" ? c.flags.length : S.flag !== "all" && !c.flags.includes(S.flag)) return false;
  const a = S.act;
  return a === "any" || (a === "rule" && c.rule_turn !== null) || (a === "norule" && c.rule_turn === null) || (a === "counter" && c.counter_turn !== null) || (a === "nocounter" && c.counter_turn === null);
}
function queueView() {
  const Q = S.D.queue, sum = Q.summary, R = S.D.rule;
  const ranked = Q.calls.map((c, i) => ({ c, rank: i + 1 }));
  const list = ranked.filter((x) => callMatches(x.c));
  let cut = false;
  const body = list.map(({ c, rank }, i) => {
    let line = "";
    if (!cut && rank > S.cap) { cut = true; if (i > 0) line = `<div class="cutline">Above this line: the ${S.cap} calls a person listens to today. Below: not today.</div>`; }
    const open = S.open === c.id;
    return `${line}<div class="qrow calls" data-open="${esc(c.id)}">
        <span class="rank num">${rank}</span>
        <div class="cid"><b>${esc(c.id)}</b><span>${c.n_turns} turns, ${c.n_scored} scored · ${esc(c.outcome)}</span></div>
        <div>${meter(c.queue_score)}</div>
        <div class="where num"><div><span class="sw r"></span>Rule: <b>${c.rule_turn !== null ? `turn ${c.rule_turn}` : "never"}</b></div><div><span class="sw c"></span>Counters: <b>${c.counter_turn !== null ? `turn ${c.counter_turn}` : "never"}</b></div></div>
        <div class="num">${c.final_reprompts}<div class="meter-l">${c.final_reprompts === 1 ? "re-prompt" : "re-prompts"}</div></div>
        <div class="flags c6">${c.flags.map((f) => `<span class="chip flag">${esc(f)}</span>`).join("") || `<span class="faint small">no flag</span>`}</div>
        <div class="c7">${strip(c)}</div>
      </div>${open ? detail(c) : ""}`;
  }).join("");
  view.innerHTML = `<h2>Calls to review</h2>
    <p class="lead">Every call in the ${esc(sum.split)} set with at least one scored turn, ranked by how upset the caller sounded at the worst two scored turns. A person has time for a few calls a day: the line below marks where today's listening stops. The flags show where hearing the caller finds something that the phone system's own counts do not.</p>
    <div class="tiles num">
      <div class="tile"><b>${sum.calls}</b><span>calls</span><small>with at least one scored turn</small></div>
      <div class="tile"><b>${sum.rule}</b><span>the rule hands off</span><small>at some turn</small></div>
      <div class="tile"><b>${sum.counter}</b><span>the counter rule hands off</span><small>at ${rp(R.counter_N)}</small></div>
      <div class="tile"><b>${sum.both}</b><span>both hand off</span></div>
      <div class="tile"><b>${sum.neither}</b><span>neither hands off</span></div>
    </div>
    <div class="toolbar">
      <div class="seg">${[["all", "All"], ...FLAGS.map((f) => [f, f]), ["none", "No flag"]].map(([k, l]) => `<button data-flag="${esc(k)}" class="${S.flag === k ? "on" : ""}">${esc(l[0].toUpperCase() + l.slice(1))}</button>`).join("")}</div>
      <label class="cap">Action <select id="act" class="sel">${[["any", "Any"], ["rule", "Rule hands off"], ["norule", "Rule never hands off"], ["counter", "Counter rule hands off"], ["nocounter", "Counter rule never hands off"]].map(([k, l]) => `<option value="${k}"${S.act === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      <label class="cap">A person can listen to <input type="range" id="cap" min="0" max="${Math.min(40, Q.calls.length)}" value="${S.cap}"> <b class="num" id="capn">${S.cap}</b> calls today</label>
    </div>
    <div class="legend" style="margin-bottom:10px"><span><span class="sw r"></span>rule hands off</span><span><span class="sw c"></span>counter rule hands off (at ${rp(R.counter_N)})</span>
      <span><span class="cell" style="background:${heatColor(0)}"></span>calm</span><span><span class="cell" style="background:${heatColor(1.5)}"></span>irritated</span><span><span class="cell" style="background:${heatColor(3)}"></span>upset</span>
      <span><span class="cell" style="background:#cfcfca"></span>not scored</span><span><span class="cell" style="background:#e4e3de"></span>no speech to the system</span><span>One cell per caller turn, in order.</span></div>
    <div class="card" style="padding:0">
      <div class="qrow calls qhead"><span>#</span><span>Call</span><span>Worst two turns</span><span>Hands off at</span><span></span><span class="c6">Flags</span><span class="c7">Heat by turn</span></div>
      ${body || `<div class="empty">No call matches these filters.</div>`}
    </div>`;
  $("#cap").oninput = (e) => { $("#capn").textContent = e.target.value; };
  $("#cap").onchange = (e) => { S.cap = +e.target.value; queueView(); };
  $("#act").onchange = (e) => { S.act = e.target.value; S.open = null; queueView(); };
}
function detail(c) {
  const R = S.D.rule;
  const rows = c.turns.map((t) => {
    const h = t.h;
    const sup = h ? `to the system ${pct(h.to_system)} · frustrated ${pct(h.frustrated)} · raised ${pct(h.raised)} · deliberate ${pct(h.deliberate)} · sounds ${Object.entries(h.tone).sort((a, b) => b[1] - a[1])[0][0].toLowerCase()} (${pct(Object.values(h.tone).sort((a, b) => b - a)[0])})` : "";
    return `<div class="trow${t.action === "handoff" ? " hand" : ""}">
      <span class="num faint">${t.turn}</span>
      ${t.audio ? `<button class="play" data-play="${esc(t.audio)}">Play</button>` : `<span></span>`}
      <div><div class="sys">System: ${esc(t.prompt || "(nothing recorded)")}</div>
        <div class="said${t.transcript ? "" : " none"}">${t.transcript ? esc(t.transcript) : "(no transcript)"}</div>
        <div class="faint small num" style="margin-top:2px">${t.dur.toFixed(1)} s · ${rp(t.n_reprompts)} so far</div></div>
      <div class="c4">${t.scored ? `<span class="heat num">Heat ${f2(t.heat)}</span> <span class="chip ${t.action}">${ACT_SHORT[t.action]}</span>` : `<span class="chip plain">Not scored</span>`}
        <div class="small muted" style="margin-top:3px">${esc(t.why[0].toUpperCase() + t.why.slice(1))}.</div>${t.agent_note ? `<div class="note-line">Agent is told: ${esc(t.agent_note)}</div>` : ""}${sup ? `<div class="sup num">${sup}</div>` : ""}</div>
      <div class="lt"><b>${esc(TAG[t.tag] || t.tag || "no tag")}</b><div class="small num">${t.iq ? `three listeners rated the exchange ${t.iq.join(", ")} of 5` : "no exchange ratings"}</div></div>
    </div>`;
  }).join("");
  return `<div class="detail"><div class="detail-top"><div><h3>Turn by turn</h3><p class="small muted" style="margin-top:4px">Call class by the listener's tags: ${esc(CLS[c.cls])}${c.first_angry !== null ? `; first angry tag at turn ${c.first_angry}` : ""}. The rule hands off ${c.rule_turn !== null ? `at turn ${c.rule_turn}: ${esc(c.rule_why)}` : "never in this call"}.</p></div>
      <span class="small faint">${c.turns.filter((t) => t.audio).length ? "Play buttons appear where audio is included." : "Audio is not included for this call."}</span></div>
    <div class="tl"><div class="trow thead"><span>#</span><span></span><span>What was said</span><span class="c4">What the rule saw</span><span class="lt">Listener's tag (not seen by the rule)</span></div>${rows}</div></div>`;
}

// ------------------------------------------------------------------ view 3: agreement
function method() {
  return `<div class="card"><h3>How the labels are made</h3><ol class="steps">
      <li><b>Clips chosen before scoring.</b> A seeded rule picks the turns to label from calls held out of all tuning, spread across calm, irritated and angry callers. The list is committed to the repository before any of them is scored.</li>
      <li><b>Labeled blind.</b> The labeling page plays the clip and shows what the phone system had just said. It shows no listener tag and no model output. Each turn gets an upset rating, a yes or no on handing off now, and whether the caller can be heard.</li>
      <li><b>Label file committed before the model hears the clips.</b> The hash of the label file is in the repository history, ahead of the scoring run.</li>
      <li><b>Disagreements listed, not hidden.</b> Every turn where his hand-off answer differs from the rule's action is shown with his note, the rule's reason and the audio.</li></ol></div>`;
}
function table2(title, t, who) {
  return `<div class="card"><h3>${esc(title)}</h3>
    <table class="table-2x2" style="margin-top:8px"><tr><th></th><th>${who} hands off</th><th>${who} does not</th></tr>
      <tr><td class="k">He would hand off</td><td class="num hl">${t.yy}</td><td class="num">${t.yn}</td></tr>
      <tr><td class="k">He would not</td><td class="num">${t.ny}</td><td class="num hl">${t.nn}</td></tr></table>
    <p class="small faint num" style="margin-top:8px">Agreement ${pct(t.agree)}${t.kappa !== null ? `, Cohen's kappa ${t.kappa.toFixed(2)}` : ""}.</p></div>`;
}
function agreeView() {
  const A = S.D.agreement;
  if (A.status !== "ready") {
    view.innerHTML = `<h2>Agreement</h2><p class="lead">The rule against one listener's own blind labels, with every disagreement listed.</p>
      <div class="card"><h3>Status</h3><p style="margin-top:8px"><b class="num">${A.labeled || 0} of ${A.n}</b> turns labeled so far. The comparison appears here once the label file is committed and its turns are scored. Until then the model has not heard those turns.</p></div>${method()}`;
    return;
  }
  const tiles = [
    { v: pct(A.handoff_rule.agree), l: "his hand-off answer matches the rule's action", s: `${A.handoff_rule.yy + A.handoff_rule.nn} of ${A.n}${A.handoff_rule.kappa !== null ? ` · kappa ${A.handoff_rule.kappa.toFixed(2)}` : ""}` },
    { v: A.upset_vs_hume.rho !== null ? A.upset_vs_hume.rho.toFixed(2) : "n/a", l: "his upset rating against the model's", s: `Spearman, ${A.upset_vs_hume.n} turns` },
    { v: A.upset_vs_tag.rho !== null ? A.upset_vs_tag.rho.toFixed(2) : "n/a", l: "his upset rating against the original listener's tag", s: `Spearman, ${A.upset_vs_tag.n} turns with a tag` },
    { v: A.cannot_hear.n ? `${A.cannot_hear.k} of ${A.cannot_hear.n}` : "none", l: "turns he could not hear the caller on, where the model also says no speech to the system", s: A.cannot_hear.n ? `line: below ${pct(S.D.rule.sys_lo)}` : "no such turns among his labels" },
  ];
  const rows = A.rows.filter((r) => !S.aOnly || r.disagree.length);
  view.innerHTML = `<h2>Agreement</h2>
    <p class="lead">${A.n} turns labeled blind by ${esc(A.rater)} before the model heard them. His answers on each turn, against what the rule did on that turn when run over the whole call in order.</p>
    <div class="tiles num">${tiles.map((t) => `<div class="tile"><b>${esc(t.v)}</b><span>${esc(t.l)}</span><small>${esc(t.s)}</small></div>`).join("")}
      ${A.repeat ? `<div class="tile"><b>${pct(A.repeat.exact)}</b><span>his hand-off answer agrees with itself on a second pass</span><small>${A.repeat.n} turns · upset differs by ${A.repeat.mad.toFixed(2)} on average</small></div>` : ""}</div>
    <div class="grid2" style="grid-template-columns:1fr 1fr;margin-top:16px">${table2("His hand-off against the rule", A.handoff_rule, "Rule")}${table2("His hand-off against the counter rule", A.handoff_counter, "Counter rule")}</div>
    <div class="card rowlist" style="margin-top:16px"><div class="hdr"><h3>Turn by turn (${rows.length})</h3>
      <div class="seg"><button data-aonly="1" class="${S.aOnly ? "on" : ""}">Disagreements</button><button data-aonly="0" class="${S.aOnly ? "" : "on"}">All turns</button></div></div>
      ${rows.map((r) => `<div class="arow"><button class="play" data-play="${esc(r.audio)}">Play</button><div>
          <div class="sys small faint">System: ${esc(r.prompt || "(nothing recorded)")}</div>
          <div style="margin-top:2px">${r.transcript ? esc(r.transcript) : `<span class="faint">(no transcript)</span>`}</div>
          <div class="chips"><span class="chip plain num">Heat ${f2(r.heat)}</span><span class="chip ${r.action}${r.disagree.includes("hand-off") ? " pill-on" : ""}">Rule: ${ACT_SHORT[r.action]}</span><span class="chip plain num">${rp(r.n_reprompts)}</span><span class="chip plain">Listener tag: ${esc(TAG[r.tag] || r.tag)}</span></div>
          <p class="small muted" style="margin-top:6px">${esc(r.why[0].toUpperCase() + r.why.slice(1))}.</p></div>
        <div class="mine"><b>His answers</b><div class="num">Upset ${r.mine.upset} of 4 · hand off ${r.mine.handoff ? "yes" : "no"}${r.mine.to_system === false ? " · could not hear the caller" : ""}</div>
          ${r.mine.note ? `<p class="small" style="margin-top:6px"><span class="faint">His note:</span> <q style="quotes:none;font-style:italic">${esc(r.mine.note)}</q></p>` : ""}</div></div>`).join("") || `<div class="empty">No disagreements.</div>`}
    </div>${method()}`;
}

// ------------------------------------------------------------------ view 4: how it decides
function howView() {
  const R = S.D.rule, Q = S.D.questions.questions, C = R.cost;
  const usd = (x) => `$${x.toFixed(2)}`;
  view.innerHTML = `<h2>How it decides</h2><p class="lead">One rule with two routes, plain arithmetic, no second model. It runs turn by turn and only looks backwards, so it can run while the call is live. The lines were fitted on development calls and frozen in a commit before any held-out call was scored.</p>
    <div class="card"><h3>The rule, for each caller turn in order</h3><ol class="steps">
      <li><b>Too short to score.</b> A turn under one second is not scored. The action is keep and nothing changes.</li>
      <li><b>No speech to the system.</b> If the answer to "talking to the phone system" is under ${pct(R.sys_lo)}, the turn is ignored: it does not count as scored and does not move the irritated memory.</li>
      <li><b>Hand off, upset now.</b> The upset answer is ${R.hot.toFixed(2)} of 4 or more.</li>
      <li><b>Hand off, irritated and re-asked.</b> The upset answer is ${R.warm.toFixed(2)} or more and the phone system has re-asked ${R.strikes} times or more.</li>
      <li><b>Hand off, irritated twice running.</b> The upset answer is ${R.warm.toFixed(2)} or more on this scored turn and on the one before it.</li>
      <li><b>Watch.</b> The upset answer is ${R.warm.toFixed(2)} or more and none of the above applies. One more like it hands off.</li>
      <li><b>Keep.</b> Everything else. The caller stays with the phone agent.</li></ol>
      <ul class="reasons" style="margin-top:14px"><li>The phone system's own re-prompt count says the system is struggling. The upset answer says the caller sounds upset. The rule uses each for its own job.</li>
        <li>Calls to review are ranked by the mean of the two highest heats in the call, so one loud turn does not outrank a call that stayed tense.</li>
        <li>The comparison rule is what a phone system can do without hearing the caller: hand off when it has re-asked ${R.counter_N} times.</li>
        <li>If the listener model is slow or down (no answer in 4 seconds), uploads fall back to the comparison rule and are marked as a fallback.</li></ul></div>
    <div class="card"><h3>How the answer reaches the AI agent</h3>
      <p style="margin-top:8px">The model's answer is a fast listener judgment: how upset the caller sounds, and whether they are talking to the system at all. The rule turns that judgment into one of four actions. The note shown with each action is how it reaches the language model that writes the AI agent's next reply: one line added to its context, so the agent can change its wording before the next turn. A person only gets involved on a hand-off.</p></div>
    <div class="card"><h3>A second route: a caller who sounds frightened or tearful</h3>
      <p style="margin-top:8px">The angry route does not catch every caller a person should take first. This second route listens for a different sound. Its heat is the larger of the "frightened" and "tearful" answers, on turns that pass the same "talking to the phone system" gate. At ${R.distress_line.toFixed(2)} or more the caller is handed to a person now, marked priority, and the agent is told to stop the task and say a person is coming. At ${R.distress_watch.toFixed(2)} or more the agent is told to slow down, reassure and offer a person, and a second scored turn running at that level hands off. A turn can fire either route; if both fire, the second route's wording is shown. The angry route's lines and behaviour are exactly as above.</p>
      <ul class="reasons" style="margin-top:12px">
        <li><b>The angry route was tested on real calls.</b> The Let's Go corpus has real callers, with listeners' tags for anger on each turn, and the angry route's lines were fitted against those tags.</li>
        <li><b>The frightened-or-tearful route was tested on acted recordings plus false alarms measured on real calls.</b> No public recordings of real distressed callers exist, so the catch side comes from actors (CREMA-D, with the actors used for scoring kept apart from those used for choosing the lines) and the false-alarm side from real calls where nobody sounded frightened.</li>
        <li>That is weaker evidence than the angry route has. Treat the second route as a way to put a caller in front of a person sooner, with priority, not as a finding about anyone.</li>
        <li>The app says how a caller sounds. It never says that a caller is in an emergency.</li></ul>
      <p class="small faint" style="margin-top:10px">Acted recordings: CREMA-D, Cao, Cooper, Keutmann, Gur, Nenkova and Verma (2014), used under the Open Database License (ODbL). The actors read set sentences in different ways; they are not callers.</p></div>
    <div class="card"><h3>The cost assumption, and where the lines come from</h3>
      <p style="margin-top:8px">The lines were chosen by pricing two mistakes. A needless hand-off costs about <b class="num">${usd(C.needless_handoff_usd)}</b>: ${usd(C.person_contact_usd)} for a contact a person handles, against ${usd(C.self_service_usd)} for self-service. A missed upset caller is priced at ${R.cost_miss} needless hand-offs, about <b class="num">${usd(C.missed_caller_usd)}</b>. Both figures are assumptions made for this demonstration, not measurements. They are the buyer's numbers to replace: change the ratio and the lines move, and nothing else in the rule does.</p>
      <p class="small faint" style="margin-top:10px">${esc(C.source)} Fitted on ${esc(R.fitted_on)}. ${esc(R.note)}</p></div>
    <div class="card"><h3>The ten questions, in the order they are always asked</h3>
      <table style="margin-top:8px"><tr><th>#</th><th>Question</th><th>Answers</th><th>What it changes in the rule</th></tr>
      ${Object.entries(Q).map(([id, q], i) => `<tr><td class="num">${i + 1}</td><td>${esc(q.instructions)}</td><td class="muted">${q.type === "noul" ? "Yes / No" : q.type === "score" ? `${esc(q.criteria[0])} … ${esc(q.criteria[q.criteria.length - 1])} (${q.criteria.length} steps)` : q.criteria.map((c) => esc(c.name)).join(" / ")}</td><td>${esc(CHANGES[id])}</td></tr>`).join("")}</table>
      <p class="small faint" style="margin-top:10px">"Upset" and "talking to the phone system" drive the angry route. "Tearful" and "frightened" drive the second route, below. The other four are not used by the rule; they are shown beside each turn as supporting evidence for the person listening. Each question asks what a listener would hear. None asks what the caller feels.</p></div>
    <div class="card"><h3>What the rule does not do</h3><ul class="reasons" style="margin-top:8px">
      <li>It does not score turns under one second. They are shown in the queue as not scored.</li>
      <li>It never scores or describes the person who takes the call, only the caller's side of it.</li>
      <li>It says how a caller sounds, not what the caller feels. A hand-off is a suggestion to a person, not a finding about someone.</li>
      <li>It does not read the words. The transcripts in the queue are there for the reviewer; the rule never sees them, nor the listener tags beside them.</li>
      <li>It looks backwards only, so it can be late by one turn and cannot see how a call ends.</li></ul></div>
    <div class="card"><h3>This demo's own budget</h3><p style="margin-top:8px" class="num">${S.D.spend.calls} live calls and ${S.D.spend.tokens.toLocaleString()} input tokens so far, against a cap of ${S.D.spend.cap.toLocaleString()}. Past the cap, uploads get the fallback path. The stored turns and the other views never call the model.</p></div>`;
}

// ------------------------------------------------------------------ shell
function render() {
  if (!S.D) return gate();
  const tabs = $("#tabs"); tabs.hidden = false;
  for (const b of tabs.querySelectorAll("button")) b.classList.toggle("on", b.dataset.tab === S.tab);
  ({ try: tryView, queue: queueView, agree: agreeView, how: howView })[S.tab]();
}
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-tab],[data-play],[data-sample],[data-flag],[data-aonly],[data-open]");
  if (!t) return;
  if (t.dataset.tab) { S.tab = t.dataset.tab; player.pause(); window.scrollTo(0, 0); history.replaceState(null, "", `#${S.tab}`); render(); }
  else if (t.dataset.play) { e.stopPropagation(); play(t.dataset.play); }
  else if (t.dataset.sample) openSample(+t.dataset.sample);
  else if (t.dataset.flag) { S.flag = t.dataset.flag; S.open = null; render(); }
  else if (t.dataset.aonly) { S.aOnly = t.dataset.aonly === "1"; render(); }
  else if (t.dataset.open && !e.target.closest(".detail")) { S.open = S.open === t.dataset.open ? null : t.dataset.open; history.replaceState(null, "", S.open ? `#queue/${S.open}` : "#queue"); render(); }
});
boot();
