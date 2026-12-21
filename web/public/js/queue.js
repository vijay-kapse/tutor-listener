// Decision queue: held-out learner turns ranked by the rule, with the signals behind each rank.
import { S, $, $$, esc, chip, gauge, answers, signals, playBtn, f2, pct, actionWord } from "./ui.js";

const Q = { filter: "all", open: null };
const FILTERS = [
  ["all", "All", () => true],
  ["ease", "Ease off", (q) => q.action === "ease_off"],
  ["carry", "Carry on", (q) => q.action === "carry_on"],
  ["experts", "Differs from experts", (q) => q.expert_differs],
];

function flags(q) {
  const out = [];
  if (q.expert_differs) out.push(`<span class="flag" title="${q.fluent ? "Experts rated this learner fluent; the rule eased off" : "Experts rated this learner not fluent; the rule carried on"}">Experts: ${q.fluent ? "fluent" : "not fluent"}</span>`);
  if (q.timing_differs) out.push(`<span class="flag alt" title="A rule that reads only word timings would ${actionWord(q.timing_action)}">Timing rule: ${actionWord(q.timing_action)}</span>`);
  return out.join("");
}

function row(q) {
  const s = signals(q.answers), open = Q.open === q.id;
  return `<li class="qrow ${open ? "open" : ""} ${q.action === "ease_off" ? "is-ease" : ""}" data-id="${q.id}">
    <div class="qline">
      <span class="c-rank num muted">${q.rank}</span>
      <span class="c-play">${playBtn(q.audio, `Play turn ${q.rank}`)}</span>
      <span class="c-dec">${chip(q.action, q.help, "sm")}</span>
      <span class="c-s">${gauge(q.S, S.D.summary.T, { size: "sm", label: false })}<span class="num">${f2(q.S)}</span></span>
      <span class="c-sig num"><span><em>Hesitant</em>${pct(s.hesitant)}</span><span><em>Struggling</em>${pct(s.struggling)}</span><span><em>Sure</em>${f2(s.sure)}</span><span><em>Pace</em>${s.pace.toLowerCase()}</span><span><em>Pauses</em>${pct(s.pauses)}</span></span>
      <span class="c-tx">${q.transcript ? esc(q.transcript) : `<span class="muted">No words recognised</span>`}</span>
      <span class="c-flags">${flags(q)}</span>
      <button type="button" class="c-more" aria-expanded="${open}" aria-controls="d-${q.id}" aria-label="${open ? "Hide" : "Show"} all six answers for turn ${q.rank}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg></button>
    </div>
    ${open ? detail(q) : ""}
  </li>`;
}

function detail(q) {
  const D = S.D, note = q.action === "ease_off" ? D.notes[q.help] : null;
  return `<div class="qdetail" id="d-${q.id}">
    <div class="qd-left">
      <dl class="facts">
        <div><dt>Asked to say</dt><dd>${esc(q.script)}</dd></div>
        <div><dt>What the tutor's transcript showed</dt><dd>${q.transcript ? esc(q.transcript) : "No words recognised"}</dd></div>
        <div><dt>Score against the line</dt><dd>${gauge(q.S, D.summary.T)}</dd></div>
        <div><dt>Five experts</dt><dd>${q.experts_fluent} of 5 scored fluency 8 or more (mean ${q.fluency_mean.toFixed(1)} of 10): ${q.fluent ? "fluent" : "not fluent"}. ${q.expert_differs ? `<strong>They differ from the rule.</strong>` : "They agree with the rule."}</dd></div>
        <div><dt>Timing-only rule</dt><dd>${q.timing_action ? `${actionWord(q.timing_action)}${q.timing_differs ? " <strong>(differs)</strong>" : " (same)"}` : "not available"}</dd></div>
        <div><dt>What the tutor is told</dt><dd>${note ? `<span class="note">${esc(note)}</span>` : `<span class="muted">Nothing is added.</span>`}</dd></div>
      </dl>
    </div>
    <div class="qd-right"><h3 class="sub">All six answers</h3>${answers(q.answers, { compact: true })}</div>
  </div>`;
}

function list() {
  const f = FILTERS.find((x) => x[0] === Q.filter)[2];
  const rows = S.D.queue.filter(f);
  return rows.length ? rows.map(row).join("") : `<li class="none">No turns match this filter.</li>`;
}

export function renderQueue(main) {
  const D = S.D, s = D.summary, n = D.queue.length;
  const count = (k) => D.queue.filter(FILTERS.find((x) => x[0] === k)[2]).length;
  const allShare = s.all ? Math.round((100 * s.all.ease_off) / s.all.n) : null;
  main.innerHTML = `
  <header class="phead">
    <h1>Decision queue</h1>
    <p class="lede">${n} learner turns drawn at random from ${s.queue.from.toLocaleString()} held-out clips, ranked by the rule: ease off first, then highest score first.</p>
    <p class="small muted">The rule eases off on ${count("ease")} of these ${n}${allShare !== null ? `, and on ${allShare}% of all ${s.all.n.toLocaleString()} held-out turns` : ""}. Five experts judged ${Math.round((100 * s.heldout.n_need) / s.heldout.n)}% of those learners not fluent; the line leans toward easing off because carrying on past a learner who needs help was set to cost three times a needless ease-off. Markers show where five experts or a timing-only rule would decide differently.</p>
  </header>
  <div class="qbar">
    <div class="segctl" role="tablist" aria-label="Filter turns">${FILTERS.map(([k, label]) => `<button type="button" role="tab" data-f="${k}" aria-selected="${Q.filter === k}">${label} <span class="num muted">${count(k)}</span></button>`).join("")}</div>
  </div>
  <div class="qhead" aria-hidden="true"><span>#</span><span></span><span>Decision</span><span>Score against the line</span><span>Signals</span><span>What the tutor's transcript showed</span><span>Differs</span><span></span></div>
  <ol class="qlist" id="qlist">${list()}</ol>`;
  main.onclick = (e) => {
    const f = e.target.closest("[data-f]");
    if (f) { Q.filter = f.dataset.f; Q.open = null; $$("[data-f]").forEach((b) => b.setAttribute("aria-selected", b === f)); $("#qlist").innerHTML = list(); return; }
    if (e.target.closest(".play")) return;
    const li = e.target.closest(".qrow");
    if (!li || e.target.closest(".qdetail")) return;
    const id = li.dataset.id;
    const prev = Q.open; Q.open = prev === id ? null : id;
    if (prev && prev !== id) { const p = $(`.qrow[data-id="${prev}"]`); if (p) p.outerHTML = row(D.queue.find((x) => x.id === prev)); }
    const cur = $(`.qrow[data-id="${id}"]`); cur.outerHTML = row(D.queue.find((x) => x.id === id));
    const now = $(`.qrow[data-id="${id}"]`);
    now.querySelector(".c-more").focus({ preventScroll: true });
    if (Q.open) { const r = now.getBoundingClientRect(); if (r.top < 70) now.scrollIntoView({ block: "start" }); }
  };
}
