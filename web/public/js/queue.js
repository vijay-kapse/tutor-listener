// Decision queue: held-out learner turns ranked by the rule, each with its words in time and the signals behind the rank.
import { S, $, $$, esc, chip, minitrack, scoreline, answers, playBtn, f1, f2, pct, n0, actionWord, sFmt, clipNo } from "./ui.js";
import { witHTML, mountWit, GAP_MIN } from "./wit.js";

const Q = { filter: "all", open: null, all: false };
const TOP = 20;
const FILTERS = [
  ["all", "All", () => true],
  ["ease", "Ease off", (q) => q.action === "ease_off"],
  ["carry", "Carry on", (q) => q.action === "carry_on"],
  ["experts", "Differs from experts", (q) => q.expert_differs],
  ["timing", "Listener and pauses-and-speed rule differ", (q) => q.timing_differs === true],
];
const top = (pace) => ["Slow", "Moderate", "Fast"].reduce((m, o) => ((pace[o] ?? 0) > (pace[m] ?? 0) ? o : m), "Slow");
let scale = 10;

function row(q) {
  const a = q.answers, open = Q.open === q.id, T = S.D.summary.T, f = sFmt(q.S, T);
  const flags = [q.expert_differs ? `<span class="fl" title="The experts' scores point the other way">experts differ</span>` : "", q.timing_differs ? `<span class="fl" title="The pauses-and-speed rule would ${actionWord(q.timing_action)}">pauses-and-speed: ${actionWord(q.timing_action)}</span>` : ""].join("");
  return `<li class="qrow ${open ? "open" : ""}" data-id="${q.id}">
    <div class="qline">
      <span class="rk">${q.rank}</span>
      <span class="pl">${playBtn(q.audio, `Play turn ${q.rank}`, "sm", `wq-${q.id}`)}</span>
      <span class="wt">${witHTML({ ...q.wt, scale, size: "xs", id: `wq-${q.id}`, labels: false })}</span>
      <span class="dc">${chip(q.action, q.help, "sm")}</span>
      <span class="scell">${minitrack(q.S, T)}<span class="sv" title="${f.where}">${f.v}</span></span>
      <span class="sig c-sig">${pct(a.hesitant)}</span>
      <span class="sig c-sig">${pct(a.struggling)}</span>
      <span class="sig c-sig">${f2(a.confident.score)}<small> of 4</small></span>
      <span class="sig c-sig">${top(a.pace).toLowerCase()}</span>
      <span class="tx">${flags ? `<span class="flags">${flags}</span>` : ""}<span class="tt">${q.transcript ? esc(q.transcript) : `<span class="muted">no words recognised</span>`}</span></span>
      <span class="sigs">hesitant ${pct(a.hesitant)} · struggling ${pct(a.struggling)} · sure ${f2(a.confident.score)} of 4 · pace ${top(a.pace).toLowerCase()}</span>
      <button type="button" class="more" aria-expanded="${open}" aria-controls="d-${q.id}" aria-label="${open ? "Hide" : "Show"} details for turn ${q.rank}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg></button>
    </div>
    ${open ? detail(q) : ""}
  </li>`;
}

function detail(q) {
  const D = S.D, note = q.action === "ease_off" ? D.notes[q.help] : null, tr = D.summary.truth;
  return `<div class="qdetail" id="d-${q.id}">
    <div>
      <div style="display:flex;gap:12px;align-items:center">${playBtn(q.audio, `Play turn ${q.rank}`, "", `wd-${q.id}`)}<span class="mono xs muted">clip ${esc(clipNo(q.utt || q.id))} · ${f1(q.wt.dur)} s</span></div>
      <div style="margin-top:10px">${witHTML({ ...q.wt, size: "md", id: `wd-${q.id}` })}</div>
      <dl>
        <div><dt>Asked to say</dt><dd>${esc(q.script)}</dd></div>
        <div><dt>The tutor reads</dt><dd>${q.transcript ? esc(q.transcript) : "no words recognised"}</dd></div>
        <div><dt>Struggle score</dt><dd>${scoreline(q.S)}</dd></div>
        <div><dt>The experts</dt><dd>${q.experts_fluent} of ${tr.experts} scored fluency ${tr.at} or more (mean ${q.fluency_mean.toFixed(1)} of 10): ${q.fluent ? "fluent" : "needs easing"}. ${q.expert_differs ? "<strong>They point the other way from the rule.</strong>" : "They agree with the rule."}</dd></div>
        <div><dt>Pauses-and-speed rule</dt><dd>${q.timing_action ? `${actionWord(q.timing_action)}${q.timing_differs ? " <strong>(differs from the listener's rule)</strong>" : " (same)"}` : "not available"}</dd></div>
        <div><dt>What the tutor is told</dt><dd>${note ? esc(note) : `<span class="muted">Nothing is added.</span>`}</dd></div>
      </dl>
    </div>
    <div><h3 class="k">All six answers, every option</h3>${answers(q.answers, { compact: true, questions: D.questions.questions })}</div>
  </div>`;
}

function list() {
  const f = FILTERS.find((x) => x[0] === Q.filter)[2];
  const rows = S.D.queue.filter(f), shown = Q.all ? rows : rows.slice(0, TOP);
  if (!rows.length) return `<li class="qempty">No turns match this filter.</li>`;
  return shown.map(row).join("") + (rows.length > shown.length ? `<li class="qmore"><button type="button" class="btn" data-all>Show all ${rows.length}</button><span class="muted small">showing the top ${shown.length}</span></li>` : "");
}

export function renderQueue(main) {
  const D = S.D, s = D.summary, n = D.queue.length, tr = s.truth, c = s.costs;
  scale = Math.ceil(Math.max(...D.queue.map((q) => q.wt.dur)));
  const count = (k) => D.queue.filter(FILTERS.find((x) => x[0] === k)[2]).length;
  main.innerHTML = `<div class="page">
  <header class="phead">
    <h1>Decision <em>queue.</em></h1>
    <p class="lede">${n} learner turns drawn at random from ${n0(s.queue.from)} held-out clips, ranked by the rule: ease off first, then the highest struggle score.</p>
  </header>
  <div class="filters" role="group" aria-label="Filter turns">${FILTERS.map(([k, label]) => `<button type="button" data-f="${k}" aria-pressed="${Q.filter === k}">${label} <span class="num">${count(k)}</span></button>`).join("")}</div>
  <p class="legend"><span><i class="lg-w"></i>every turn drawn to the same time scale: a longer bar took longer</span><span><i class="lg-g"></i>a gap of ${GAP_MIN} s or more between words</span></p>
  <p class="qnote">Why so many ease-offs: ${count("ease")} of these ${n} are eased off. Across all ${n0(s.all.n)} held-out turns the rule eases off on ${pct(s.all.ease_off / s.all.n)}, while the experts said ${pct(s.heldout.n_need / s.heldout.n)} needed easing. The line leans that way on purpose: carrying on past a learner who needs help was set to cost ${c.miss / c.needless} times a needless ease-off.</p>
  <div class="qgrid">
    <div class="qh" aria-hidden="true"><span class="r">Rank</span><span></span><span>Words in time</span><span>Decision</span><span>Struggle score</span><span class="r c-sig">Hesitant</span><span class="r c-sig">Struggling</span><span class="r c-sig" title="Sounds sure, mean on a 0 to 4 scale">Sure</span><span class="r c-sig">Pace</span><span>The tutor reads</span><span></span></div>
    <ol class="qlist" id="qlist">${list()}</ol>
  </div></div>`;
  mountWit(main);
  main.onclick = (e) => {
    const f = e.target.closest("[data-f]");
    if (e.target.closest("[data-all]")) { Q.all = true; $("#qlist").innerHTML = list(); mountWit($("#qlist")); return; }
    if (f) { Q.filter = f.dataset.f; Q.open = null; Q.all = false; $$("[data-f]").forEach((b) => b.setAttribute("aria-pressed", b === f)); $("#qlist").innerHTML = list(); mountWit($("#qlist")); return; }
    if (e.target.closest(".play")) return;
    const li = e.target.closest(".qrow");
    if (!li || e.target.closest(".qdetail")) return;
    const id = li.dataset.id, prev = Q.open;
    Q.open = prev === id ? null : id;
    if (prev && prev !== id) { const p = $(`.qrow[data-id="${prev}"]`); if (p) p.outerHTML = row(D.queue.find((x) => x.id === prev)); }
    $(`.qrow[data-id="${id}"]`).outerHTML = row(D.queue.find((x) => x.id === id));
    const now = $(`.qrow[data-id="${id}"]`);
    mountWit(now);
    now.querySelector(".more").focus({ preventScroll: true });
    if (Q.open) { const r = now.getBoundingClientRect(); if (r.top < 110) scrollBy(0, r.top - 110); }
  };
}
