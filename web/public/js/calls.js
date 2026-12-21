// Calls (Decision queue): headline figures, the ranked list, and the call replay.
import { $, $$, esc, S, IC, cleanPrompt, secs, int, times, playBtn, wave, upsetMeter, animate, play, stop, player, chip, kindOf, shortWhy, reduced, refreshAudioUI } from "./core.js";
import { header } from "./shell.js";

const L = { filter: "all" };
const FILTERS = [
  ["all", "All", () => true],
  ["handed", "Handed off", (c) => c.rule_turn !== null],
  ["calm", "Re-ask rule transfers, caller calm", (c) => c.counter_turn !== null && c.rule_turn === null],
  ["both", "Both", (c) => c.rule_turn !== null && c.counter_turn !== null],
  ["neither", "Neither", (c) => c.rule_turn === null && c.counter_turn === null],
];
const idx = (c, turn) => (turn === null || turn === undefined ? -1 : c.turns.findIndex((t) => t.turn === turn));
const hasAudio = (c) => c.turns.some((t) => t.audio);
const callSecs = (c) => c.turns.reduce((a, t) => a + (t.dur || 0), 0);
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const calmAt = (t) => t && (t.action === "keep" || t.action === "ignore" || kindOf(t) === "short");

function counterLine(c) {
  const i = idx(c, c.counter_turn);
  if (i < 0) return "Re-ask rule: never";
  const t = c.turns[i];
  return `Re-ask rule: turn ${i + 1}${calmAt(t) ? ", caller still sounded calm" : t.action === "watch" ? ", caller starting to sound irritated" : ""}`;
}
function ctrCell(c) {
  const i = idx(c, c.counter_turn), r = idx(c, c.rule_turn);
  if (i < 0) return `Never transfers<span>The system never re-asked ${times(S.D.rule.counter_N)}</span>`;
  const t = c.turns[i], when = r < 0 ? "" : i > r ? `, ${i - r} ${i - r === 1 ? "turn" : "turns"} later` : i < r ? `, ${r - i} ${r - i === 1 ? "turn" : "turns"} earlier` : ", same turn";
  return `Transfers at turn ${i + 1}${when}<span>${calmAt(t) ? "Caller still sounded calm" : t.action === "watch" ? "Caller starting to sound irritated" : "Caller sounded upset"}</span>`;
}
function reasonLine(c) {
  const i = idx(c, c.rule_turn);
  if (i >= 0) return `<b>Handed off at turn ${i + 1}</b>: ${esc(shortWhy(c.rule_why || ""))}`;
  const w = c.turns.findIndex((t) => t.action === "watch");
  return w >= 0 ? `<b>Kept with the AI</b>: watched at turn ${w + 1}, never handed off` : `<b>Kept with the AI</b> throughout`;
}
export function strip(c, cur = -1) {
  const r = idx(c, c.rule_turn);
  return `<span class="strip" aria-label="${c.turns.length} caller turns">${c.turns.map((t, i) => `<i class="cell-${r >= 0 && i > r ? "after" : kindOf(t)}"${i === cur ? ' style="outline:2px solid var(--ink);outline-offset:1px"' : ""}></i>`).join("")}</span>`;
}

// ---------------------------------------------------------------- list
function figures() {
  const sm = S.D.summary;
  if (!sm || sm.status !== "ready") return `<div class="figs"><div class="fig"><p class="faint">Headline figures appear once the held-out analysis has run.</p></div></div>`;
  const v = sm.rules.voice, k = sm.rules.counter;
  const cmp = (a, b, n) => `<span style="display:grid;gap:6px;flex:1">
      <span class="cmprow"><span>Voice rule</span><span class="tbar"><span class="t"><i data-w="${(a / n * 100).toFixed(1)}" style="background:var(--ink)"></i></span></span><b class="num">${a}</b></span>
      <span class="cmprow"><span>Re-ask rule</span><span class="tbar"><span class="t"><i data-w="${(b / n * 100).toFixed(1)}"></i></span></span><b class="num" style="color:var(--ink-2)">${b}</b></span></span>`;
  const near = Math.abs(v.upset_handed - k.upset_handed) <= 2;
  return `<div class="figs">
    <div class="fig lead"><div class="big num">${v.calm_handed}<small>of ${sm.calm_calls}</small></div><p>calm callers were transferred when they did not need to be. The re-ask rule transferred <span class="num">${k.calm_handed}</span>.</p><div class="vs">${cmp(v.calm_handed, k.calm_handed, sm.calm_calls)}</div></div>
    <div class="fig"><div class="big num">${v.upset_handed}<small>of ${sm.upset_calls}</small></div><p>upset callers reached a person${near ? ", about the same as the re-ask rule" : ""}</p><div class="vs">${cmp(v.upset_handed, k.upset_handed, sm.upset_calls)}</div></div>
    <div class="fig"><div class="big num">${sm.top10.voice}<small>of 10</small></div><p>of the ten calls ranked first for review were upset callers</p><div class="vs">${cmp(sm.top10.voice, sm.top10.counter, 10)}</div></div>
  </div>
  <p class="figs-note">All <span class="num">${sm.calls}</span> held-out calls, which the rule had never seen when its lines were set. Upset and calm are as tagged by the listeners who annotated the original recordings. For review, the re-ask rule ranks calls by how often the system re-asked.</p>`;
}
function rows(list) {
  if (!list.length) return `<div class="empty"><b>No calls match this filter</b><p>Try another filter, or show all calls.</p><p style="margin-top:12px"><button class="btn quiet sm" data-filter="all">Show all calls</button></p></div>`;
  return list.map(({ c, rank }) => `<a class="crow" href="#calls/${encodeURIComponent(c.id)}" aria-label="Call ranked ${rank}">
      <span class="rk num">${rank}</span>
      <span class="stripc">${strip(c)}</span>
      <span class="why">${reasonLine(c)}<span>${esc(counterLine(c))}</span></span>
      <span class="ctr">${ctrCell(c)}</span>
      <span class="len num">${c.turns.length} turns<span>${hasAudio(c) ? mmss(callSecs(c)) : "No audio"}</span></span>
      ${IC.go}</a>`).join("");
}
export function callsView(view, arg) {
  if (arg) return replayView(view, decodeURIComponent(arg));
  const Q = S.D.queue, ranked = Q.calls.map((c, i) => ({ c, rank: i + 1 }));
  const f = FILTERS.find((x) => x[0] === L.filter) || FILTERS[0];
  const list = ranked.filter((x) => f[2](x.c));
  const top = Q.calls.find((c) => c.id === Q.featured_call) || Q.calls[0];
  view.innerHTML = `${header({ crumb: "Decision queue", title: "Calls", purpose: "Every held-out call, ranked by how upset the caller sounded at their two worst moments. The calls that need a person rise to the top.",
      action: top ? `<a class="btn" href="#calls/${encodeURIComponent(top.id)}">Watch a whole call</a>` : "" })}
    <p class="defn">The comparison throughout is the <b>re-ask rule</b>: it transfers after the system has re-asked <span class="num">${S.D.rule.counter_N}</span> times, the way most phone systems decide today.</p>
    ${figures()}
    <div class="toolbar"><div class="pills" role="group" aria-label="Filter calls">${FILTERS.map(([k, l, fn]) => `<button class="pill" data-filter="${k}" aria-pressed="${k === L.filter}">${esc(l)} <span class="n num">${ranked.filter((x) => fn(x.c)).length}</span></button>`).join("")}</div>
      <div class="legend"><span><i class="cell-keep"></i>Keep</span><span><i class="cell-watch"></i>Watch</span><span><i class="cell-handoff"></i>Hand off</span><span><i class="cell-ignore"></i>Set aside</span><span><i class="cell-short"></i>Too short</span><span><i class="cell-after"></i>After hand-off</span></div></div>
    <div class="table" role="list"><div class="thead"><span>Rank</span><span>Caller turns</span><span>What the voice rule did</span><span class="c-ctr">Re-ask rule</span><span style="text-align:right">Length</span><span></span></div>
      <div id="rows">${rows(list)}</div></div>
    <a class="nextlink" href="#agreement"><span>Next</span><b>Does the rule agree with a person?</b>${IC.next}</a>`;
  animate(view);
  view.onclick = (e) => {
    const t = e.target.closest("[data-filter]");
    if (!t) return;
    L.filter = t.dataset.filter; callsView(view, null);
  };
}

// ---------------------------------------------------------------- replay
const R = { id: null, cur: 0, playing: false, key: null };
function verdictStrip(c) {
  const ri = idx(c, c.rule_turn), ci = idx(c, c.counter_turn), ti = idx(c, c.text_turn);
  const cell = (k, col, dash, v, s) => `<div><div class="k"><i style="background:${col};${dash}"></i>${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  return `<div class="verdicts">
    ${cell("The voice: this rule", "var(--hand)", "", ri >= 0 ? `Hands off at turn ${ri + 1}` : "Keeps the caller with the AI", ri >= 0 ? esc(shortWhy(c.rule_why || "")) : "The caller never sounded upset enough")}
    ${cell("The log: re-ask rule", "var(--ink-2)", "", ci >= 0 ? `Transfers at turn ${ci + 1}` : "Never transfers", ci >= 0 ? `The system had re-asked ${times(S.D.rule.counter_N)}${calmAt(c.turns[ci]) ? "; the caller still sounded calm" : ""}` : "The system never re-asked enough")}
    ${c.text !== undefined || c.text_turn !== undefined ? cell("The transcript: a language model", "var(--faint)", "", ti >= 0 ? `Transfers at turn ${ti + 1}` : "Never transfers", ti >= 0 ? "The words read as upset at this point" : "The words never read as upset enough") : ""}
  </div>`;
}
export function timeline(c, w, cur = R.cur) {
  const P = S.D.rule, n = c.turns.length, labW = 0;
  const colW = Math.max(16, Math.min(96, Math.floor(w / n))), W = Math.max(w, colW * n), bw = Math.max(4, Math.min(18, colW - 4));
  const y0 = 22, hLog = 56, hTxt = 56, hVoice = 72, gap = 10;
  const ri0 = idx(c, c.rule_turn), ci0 = idx(c, c.counter_turn), ti0 = idx(c, c.text_turn);
  const nMarks = [ri0, ci0, ti0].filter((v) => v >= 0).length;
  const yLog = y0 + gap, yTxt = yLog + hLog + gap, yVoice = yTxt + hTxt + gap, yLab = yVoice + hVoice + gap, H = yLab + 8 + 16 * Math.max(1, nMarks);
  const maxN = Math.max(P.counter_N + 1, ...c.turns.map((t) => t.n_reprompts));
  const x = (i) => labW + i * colW + colW / 2;
  const ri = idx(c, c.rule_turn), ci = idx(c, c.counter_turn), ti = idx(c, c.text_turn);
  const VC = { keep: "#5EAFA3", watch: "#E39A3B", handoff: "#BE123C", ignore: "#CBD5E1", short: "#E2E8F0" };
  let s = `<svg class="tlsvg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Three tracks across ${n} caller turns">`;
  // track backgrounds
  for (const [y, h] of [[yLog, hLog], [yTxt, hTxt], [yVoice, hVoice]]) s += `<rect x="0" y="${y}" width="${W}" height="${h}" rx="6" fill="#FAF9F7"/>`;
  // threshold lines
  const hl = (y, col, dash, label) => `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="1" stroke-dasharray="${dash}"/>`;
  s += hl(yLog + hLog - (P.counter_N / maxN) * (hLog - 8), "#94A3B8", "3 3");
  s += hl(yTxt + hTxt - P.text_thr * (hTxt - 8), "#94A3B8", "3 3");
  s += hl(yVoice + hVoice - (P.warm / 4) * (hVoice - 8), "#E39A3B", "3 3");
  s += hl(yVoice + hVoice - (P.hot / 4) * (hVoice - 8), "#BE123C", "3 3");
  // current turn highlight
  s += `<rect id="tlcur" x="${cur * colW + 1}" y="${y0 - 2}" width="${colW - 2}" height="${yLab - y0 + 2}" rx="4" fill="rgba(15,23,42,.06)"/>`;
  c.turns.forEach((t, i) => {
    const k = kindOf(t), cx = x(i), after = ri >= 0 && i > ri ? ' opacity=".35"' : "";
    s += `<g class="col" data-turn="${i}"><rect class="hit" x="${i * colW}" y="${y0 - 2}" width="${colW}" height="${yLab - y0 + 2}" fill="transparent"/>`;
    const every = colW >= 22 ? 1 : colW >= 16 && n <= 40 ? 2 : 5;
    if (i % every === 0 || (i === n - 1 && colW >= 22)) s += `<text x="${cx}" y="${y0 - 6}" text-anchor="middle">${i + 1}</text>`;
    const lh = t.n_reprompts ? Math.max(3, (t.n_reprompts / maxN) * (hLog - 8)) : 0;
    if (lh) s += `<rect x="${cx - bw / 2}" y="${yLog + hLog - lh}" width="${bw}" height="${lh}" rx="2" fill="#64748B"${after}/>`;
    else s += `<rect x="${cx - bw / 2}" y="${yLog + hLog - 2}" width="${bw}" height="2" rx="1" fill="#E2E8F0"${after}/>`;
    if (t.text !== null && t.text !== undefined) { const th = Math.max(3, t.text * (hTxt - 8)); s += `<rect x="${cx - bw / 2}" y="${yTxt + hTxt - th}" width="${bw}" height="${th}" rx="2" fill="#94A3B8"${after}/>`; }
    if (t.heat !== null && k !== "short") { const vh = Math.max(3, (Math.min(4, t.heat) / 4) * (hVoice - 8)); s += `<rect x="${cx - bw / 2}" y="${yVoice + hVoice - vh}" width="${bw}" height="${vh}" rx="2" fill="${VC[k]}"${after}/>`; }
    else s += `<rect x="${cx - bw / 2}" y="${yVoice + hVoice - 2}" width="${bw}" height="2" rx="1" fill="#E2E8F0"/>`;
    s += `</g>`;
  });
  const nar = W < 560;
  const marks = [[ri, "#BE123C", "", nar ? "Voice" : "Voice rule hands off"], [ci, "#475569", "5 3", nar ? "Re-ask" : "Re-ask rule transfers"], [ti, "#94A3B8", "2 3", nar ? "Transcript" : "Transcript rule transfers"]].filter((m) => m[0] >= 0);
  const rows = [];
  marks.forEach((m) => { const px = x(m[0]); let r = 0; while ((rows[r] || []).some((q) => Math.abs(q - px) < (nar ? 80 : 170))) r++; (rows[r] = rows[r] || []).push(px); m.push(r); });
  const same = {};
  for (const m of marks) same[m[0]] = (same[m[0]] || 0) + 1;
  const seen = {};
  for (const m of marks) { const k = same[m[0]]; const j = (seen[m[0]] = (seen[m[0]] || 0) + 1) - 1; m.push(k > 1 ? (j - (k - 1) / 2) * 5 : 0); }
  for (const [i, col, dash, label, row, off] of marks.slice().reverse()) {
    const px = x(i) + off, anchor = px > W - 90 ? "end" : px < 90 ? "start" : "middle";
    s += `<line x1="${px}" x2="${px}" y1="${y0}" y2="${yLab + 4 + row * 16}" stroke="${col}" stroke-width="2" stroke-dasharray="${dash}"/>
      <text x="${anchor === "start" ? px - 2 : anchor === "end" ? px + 2 : px}" y="${yLab + 16 + row * 16}" text-anchor="${anchor}" style="fill:${col};font-weight:600">${label}</text>`;
  }
  s += `</svg>`;
  return { svg: s, colW };
}
export function tlLabels() {
  return `<div class="tllab"><div>Turn</div><div><b>The log</b><span>Times re-asked</span></div><div><b>The transcript</b><span>Reads as upset</span></div><div><b>The voice</b><span>Upset level</span></div><div></div></div>`;
}
function convo(c) {
  const ri = idx(c, c.rule_turn), ci = idx(c, c.counter_turn), ti = idx(c, c.text_turn), au = hasAudio(c);
  let h = "";
  c.turns.forEach((t, i) => {
    const k = kindOf(t), after = ri >= 0 && i > ri;
    h += `<div class="ex${after ? " after" : ""}${i === R.cur ? " cur" : ""}" id="turn-${i}" data-turn="${i}">
      <span class="n num">${i + 1}</span>
      <div class="sys"><span>System</span>${t.prompt ? esc(cleanPrompt(t.prompt)) : `<i class="faint">Nothing recorded</i>`}</div>
      <div class="bub"><div class="top">${au ? (t.audio ? playBtn(t.audio, `turn ${i + 1}`, "sm") + wave(t.audio, { size: "sm" }) : `<span class="noaudio" style="flex:1">No audio for this turn</span>`) : `<span class="noaudio" style="flex:1">Caller · ${secs(t.dur)}</span>`}${chip(t)}</div>
        <p class="said${t.transcript ? "" : " none"}">${t.transcript ? esc(t.transcript) : "No transcript"}</p>
        <div class="meta">${k === "short" ? `<span class="w">Under one second, not scored</span><span></span>` : `<span class="w num">${t.heat === null ? "Not scored" : t.action === "ignore" ? "Not talking to the system" : t.heat >= S.D.rule.hot ? "Sounds upset" : t.heat >= S.D.rule.warm ? "Sounds irritated" : "Sounds calm"}</span>${t.heat !== null ? upsetMeter(t.heat, { compact: true }) : "<span></span>"}`}</div>
        ${t.agent_note ? `<div class="note">${IC.whisper}<span>${esc(t.agent_note)}</span></div>` : ""}</div></div>`;
    const div = (cls, txt) => `<div class="divider ${cls}"><span></span><div class="ln">${txt}</div></div>`;
    if (i === ti) h += div("text", "A transcript-reading rule would transfer here");
    if (i === ci) h += div("counter", `Re-ask rule transfers here: re-asked ${times(S.D.rule.counter_N)}${calmAt(t) ? ", caller still sounded calm" : ""}`);
    if (i === ri) h += div("rule", `Handed to a person here: ${esc(shortWhy(c.rule_why || ""))}${i < c.turns.length - 1 ? ". The rest is shown for reference" : ""}`);
  });
  return h;
}
function replayView(view, id) {
  const Q = S.D.queue, pos = Q.calls.findIndex((c) => c.id === id);
  if (pos < 0) { view.innerHTML = `${header({ crumb: `<a href="#calls">Calls</a>`, title: "Call not found", purpose: "That call is not in this data set." })}<a class="btn quiet" href="#calls">Back to the queue</a>`; return; }
  const c = Q.calls[pos], au = hasAudio(c), ri = idx(c, c.rule_turn);
  const prev = Q.calls[pos - 1], next = Q.calls[pos + 1];
  const title = ri >= 0 ? `Handed to a person at turn ${ri + 1}` : "Kept with the AI agent";
  replayCall(view, c, { head: header({ crumb: `<a href="#calls">Calls</a><span>/</span><span>Ranked ${pos + 1} of ${Q.calls.length}</span>`, title,
      purpose: `${c.turns.length} caller ${c.turns.length === 1 ? "turn" : "turns"}${au ? `, ${mmss(callSecs(c))} of caller speech` : ""}.${c.outcome ? ` Outcome: ${esc(String(c.outcome).toLowerCase().replace(/^found out/, "the caller found out"))}.` : ""}`,
      action: `${prev ? `<a class="btn quiet sm" href="#calls/${encodeURIComponent(prev.id)}" aria-label="Previous call in the queue">${IC.back} Previous call</a>` : ""}${next ? `<a class="btn quiet sm" href="#calls/${encodeURIComponent(next.id)}" aria-label="Next call in the queue">Next call ${IC.next}</a>` : ""}` }),
    foot: `<a class="nextlink" href="#agreement"><span>Next</span><b>Does the rule agree with a person?</b>${IC.next}</a>` });
}
// The replay of one call: used for held-out calls here and for a visitor's own live call (live.js).
// c.id must be unique; the route's arg must equal c.id while the replay is on screen.
export function replayCall(view, c, { head = "", foot = "" } = {}) {
  const au = hasAudio(c), id = c.id;
  if (R.id !== id) { R.id = id; R.cur = 0; R.playing = false; }
  view.innerHTML = `${head}
    <div class="replaybar" id="rbar"><div style="display:flex;align-items:center;gap:16px">
        <button class="btn" data-act="playcall" ${au ? "" : "disabled"}>${R.playing ? "Pause" : "Play call"}</button>
        ${au ? `<span id="rstrip" class="rstrip" style="width:${Math.min(280, c.turns.length * 12)}px">${strip(c, R.cur)}</span>` : ""}<span class="pos num" id="rpos">${au ? `Turn <b>${R.cur + 1}</b> of ${c.turns.length}` : "Audio is not included for this call. The text and the decisions are complete."}</span></div>
      <span class="kbd"${au ? "" : " hidden"}><span><kbd>Space</kbd> play or pause</span><span><kbd>←</kbd><kbd>→</kbd> move between turns</span></span></div>
    ${verdictStrip(c)}
    <div class="card tl"><div class="tlgrid">${tlLabels()}<div class="tlscroll" id="tls"></div></div>
      <div class="tlkeys"><span><i class="cell-keep" style="width:8px;height:12px;border-radius:2px"></i>Keep</span><span><i class="cell-watch" style="width:8px;height:12px;border-radius:2px"></i>Watch</span><span><i class="cell-handoff" style="width:8px;height:12px;border-radius:2px"></i>Hand off</span><span>Dashed horizontal lines: where each signal crosses its rule's line</span><span>Click a turn to jump to it</span></div></div>
    <div class="convo" id="convo">${convo(c)}</div>${foot}`;
  const tls = $("#tls");
  const draw = () => { const t = timeline(c, tls.clientWidth || 800); tls.innerHTML = t.svg; R.colW = t.colW; };
  draw();
  R.redraw = draw;
  animate(view); refreshAudioUI();
  view.onclick = (e) => {
    const t = e.target.closest("[data-act],[data-turn]");
    if (!t) return;
    if (t.dataset.act === "playcall") return toggle(c);
    if (t.dataset.turn !== undefined && !e.target.closest("[data-play],.wave")) select(c, +t.dataset.turn, R.playing);
  };
  const bar = $("#rbar");
  R.obs && R.obs.disconnect();
  R.obs = new IntersectionObserver(([en]) => bar.classList.toggle("stuck", en.intersectionRatio < 1), { threshold: [1], rootMargin: "-1px 0px 0px 0px" });
  R.obs.observe(bar);
  if (R.key) document.removeEventListener("keydown", R.key);
  R.key = (e) => {
    if (!["calls", "live"].includes(S.route.view) || S.route.arg !== R.id || e.target.closest("input,textarea,select")) return;
    if (e.key === " " && !e.target.closest("button,a")) { e.preventDefault(); toggle(c); }
    else if (e.key === "ArrowRight" || e.key === "ArrowDown" && e.altKey) { e.preventDefault(); select(c, Math.min(c.turns.length - 1, R.cur + 1), R.playing); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); select(c, Math.max(0, R.cur - 1), R.playing); }
  };
  document.addEventListener("keydown", R.key);
  R.resize && removeEventListener("resize", R.resize);
  R.resize = () => { if ($("#tls")) draw(); };
  addEventListener("resize", R.resize);
}
function select(c, i, andPlay) {
  R.cur = i;
  for (const el of $$(".ex")) el.classList.toggle("cur", +el.dataset.turn === i);
  const cur = $("#tlcur"); if (cur) cur.setAttribute("x", i * R.colW + 1);
  const tls = $("#tls"); if (tls) { const x = i * R.colW; if (x < tls.scrollLeft || x > tls.scrollLeft + tls.clientWidth - R.colW) tls.scrollTo({ left: x - tls.clientWidth / 2, behavior: reduced() ? "auto" : "smooth" }); }
  const p = $("#rpos"); if (p && hasAudio(c)) p.innerHTML = `Turn <b>${i + 1}</b> of ${c.turns.length}`;
  const rs = $("#rstrip"); if (rs) rs.innerHTML = strip(c, i);
  const el = $(`#turn-${i}`); if (el) el.scrollIntoView({ block: "center", behavior: reduced() ? "auto" : "smooth" });
  if (andPlay) playFrom(c, i);
}
function playFrom(c, i) {
  let j = i; while (j < c.turns.length && !c.turns[j].audio) j++;
  if (j >= c.turns.length) { R.playing = false; setBtn(); return; }
  if (j !== R.cur) select(c, j, false);
  R.playing = true; setBtn();
  play(c.turns[j].audio, { toggle: false, onEnd: (failed) => {
    if (!R.playing || S.route.arg !== c.id) return;
    setTimeout(() => { if (R.playing && S.route.arg === c.id) { if (j + 1 < c.turns.length) { select(c, j + 1, false); playFrom(c, j + 1); } else { R.playing = false; setBtn(); } } }, failed ? 0 : 450);
  } });
}
function toggle(c) {
  if (!hasAudio(c)) return;
  if (R.playing) { R.playing = false; stop(); setBtn(); return; }
  playFrom(c, R.cur);
}
function setBtn() { const b = $('[data-act="playcall"]'); if (b) b.textContent = R.playing ? "Pause" : "Play call"; }
export function leaveCalls() { R.playing = false; if (R.key) { document.removeEventListener("keydown", R.key); R.key = null; } }
// A turn's own play button pausing the call: stop the sequence (not between clips, where the clip has ended).
document.addEventListener("lc-audio", (e) => { if (R.playing && !e.detail.playing && player.paused && !player.ended && player.currentTime > 0) { R.playing = false; setBtn(); } });
