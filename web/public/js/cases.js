// Other use cases: three earlier tests, each a short walkthrough that advances by itself (decision, test, result,
// lesson) with its real numbers, ending on what makes a problem fit this model.
import { S, $, $$, esc, n0, f2, reduced } from "./ui.js";

const STEP_S = 7;
const W = {};   // id -> { i, timer, t0, paused, seen }
const ICON = { play: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.8v10.4l8.4-5.2z"/></svg>`, pause: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>` };
const RANK = "ranking score: 1.0 = every case that needed action above every case that did not; 0.5 = chance";

const hbars = (rows, max = 1, digits = 3) => `<div class="hbars">${rows.map(([l, v, main]) => `<div class="hb ${main ? "main" : ""}"><span>${l}</span><span class="bar"><i style="--v:${(v / max).toFixed(4)}"></i></span><span class="num">${typeof v === "number" && digits ? v.toFixed(digits) : v}</span></div>`).join("")}</div>`;

function cases(C) {
  const h = C.handoff, p = C.speaking_practice, m = C.moderation, r = h.turn_ranking, c = h.calls, ol = h.own_labels, lb = m.labels;
  return [
    { id: "handoff", cls: "held", c: h, steps: [
      ["The decision", `<p>${esc(h.decision)}.</p><p class="muted">Buyer: ${esc(h.buyer)}.</p>`],
      ["How it was tested", `<p>${esc(h.audio)}. ${esc(h.split)}.</p><p>${n0(r.turns)} held-out caller turns, ${n0(r.upset_turns)} of which called for a person. I also labelled ${ol.n} turns blind myself.</p>`],
      ["What came out", `<p>Ranking the turns that called for a person (${RANK}):</p>
        ${hbars([["Listener", r.listener, true], ["Loudness", r.loudness], ["Transcript", r.transcript], ["Transcript with timings", r.transcript_with_timings], ["Speaking speed", r.speaking_speed], ["Longest gap", r.longest_gap]])}
        <table class="calls"><thead><tr><th>Rule</th><th>Calls needing a person handed off (of ${c.upset_calls})</th><th>Other calls handed off (of ${c.calm_calls})</th></tr></thead><tbody>
          <tr class="main"><th scope="row">Listener</th><td class="num">${c.listener_rule.upset_handed_off}</td><td class="num">${c.listener_rule.calm_handed_off}</td></tr>
          <tr><th scope="row">Re-ask counter</th><td class="num">${c.reask_counter.upset_handed_off}</td><td class="num">${c.reask_counter.calm_handed_off}</td></tr>
          <tr><th scope="row">Transcript</th><td class="num">${c.transcript_rule.upset_handed_off}</td><td class="num">${c.transcript_rule.calm_handed_off}</td></tr>
          <tr><th scope="row">Loudness</th><td class="num">${c.loudness_rule.upset_handed_off}</td><td class="num">${c.loudness_rule.calm_handed_off}</td></tr></tbody></table>
        <p class="small muted" style="margin-top:10px">Against my own ${ol.n} labels: agreed on ${ol.agree}, agreement beyond chance (kappa) ${f2(ol.kappa)}. Median response ${h.per_call.median_s} s, $${h.per_call.usd_per_1000_turns} per 1,000 turns.</p>`],
      ["What it taught", `<p>${esc(h.lesson)}</p><p class="muted">${esc(h.what_went_wrong)}</p><p class="muted">Why it is not the main case: ${esc(h.why_not_main)}</p>`],
    ] },
    { id: "practice", cls: "tied", c: p, steps: [
      ["The decision", `<p>${esc(p.decision)}.</p><p class="muted">Buyer: ${esc(p.buyer)}.</p>`],
      ["How it was tested", `<p>${esc(p.audio)}.</p><p>${n0(p.heldout.clips)} held-out clips from ${p.heldout.speakers} speakers, against the experts' scores.</p>`],
      ["What came out", `<p>Ranking the attempts that should not pass (${RANK}):</p>
        ${hbars([["Listener", p.heldout.listener, true], ["Purpose-built pronunciation scorer", p.heldout.azure_pronunciation], ["Speaking speed", p.heldout.speaking_speed], ["Transcript word errors", p.heldout.transcript_word_errors]])}
        <p style="margin-top:12px">${esc(p.calibration.text)}</p><p class="small muted">Median response: listener ${p.per_call.listener_median_s} s, pronunciation scorer ${p.per_call.azure_median_s} s.</p>`],
      ["What it taught", `<p>${esc(p.lesson)}</p>${C.tutor_probe ? `<p class="muted">${esc(C.tutor_probe.text)}</p>` : ""}`],
    ] },
    { id: "moderation", cls: "dropped", c: m, steps: [
      ["The decision", `<p>${esc(m.decision)}.</p><p class="muted">Buyer: ${esc(m.buyer)}.</p>`],
      ["How it was tested", `<p>${esc(m.audio)}</p><p>I set out to label ${lb.planned} clips blind before any model call, at a median of ${lb.median_seconds_per_clip} s a clip. I stopped at ${lb.labelled}.</p>`],
      ["What came out", `<p>My ${lb.labelled} labels:</p>${hbars([["Joking", lb.joking], ["Ordinary talk", lb.ordinary], ["Cannot tell", lb.cannot_tell], ["Hostile", lb.hostile, true]], lb.labelled, 0)}
        <p style="margin-top:12px">${lb.from_hostile_videos} of the clips came from videos chosen because they were hostile. I heard ${lb.of_those_heard_as_joking} of those as joking. No clip was sent to the model.</p>`],
      ["What it taught", `<p>${esc(m.lesson)}</p>`],
    ] },
  ];
}

function caseHTML(k) {
  return `<article class="case" id="case-${k.id}" data-case="${k.id}">
    <div><h2>${esc(k.c.title)}</h2><span class="status ${k.cls}">${esc(k.c.status)}</span></div>
    <div class="walk">
      <div class="wsteps"><button type="button" class="wpp" data-wpp aria-label="Pause this walkthrough">${ICON.pause}</button>
        ${k.steps.map((s, i) => `<button type="button" class="st" data-step="${i}" ${i === 0 ? 'aria-current="step"' : ""}><i></i>${i + 1} ${esc(s[0])}</button>`).join("")}</div>
      <div class="wbody" aria-live="polite">${k.steps.map((s, i) => `<section class="${i === 0 ? "show" : ""}" data-body="${i}"><h3>${esc(s[0])}</h3>${s[1]}</section>`).join("")}</div>
    </div>
  </article>`;
}

function setStep(id, i) {
  const el = $(`[data-case="${id}"]`); if (!el) return;
  const st = W[id]; st.i = i; st.t0 = performance.now();
  $$("[data-body]", el).forEach((b) => b.classList.toggle("show", +b.dataset.body === i));
  $$("[data-step]", el).forEach((b) => { const j = +b.dataset.step; if (j === i) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current"); b.style.setProperty("--f", j < i ? 1 : 0); });
}
let raf = 0, io = null;
function tick() {
  const now = performance.now();
  for (const [id, st] of Object.entries(W)) {
    const el = $(`[data-case="${id}"]`); if (!el) continue;
    const bar = $(`[data-step="${st.i}"]`, el);
    if (st.paused || !st.seen) continue;
    const f = (now - st.t0) / 1000 / STEP_S;
    if (bar) bar.style.setProperty("--f", Math.min(1, f).toFixed(3));
    if (f >= 1) { if (st.i < st.n - 1) setStep(id, st.i + 1); else { st.paused = true; ppIcon(id); } }
  }
  raf = requestAnimationFrame(tick);
}
function ppIcon(id) { const b = $(`[data-case="${id}"] [data-wpp]`); if (b) { b.innerHTML = W[id].paused ? ICON.play : ICON.pause; b.setAttribute("aria-label", W[id].paused ? "Play this walkthrough" : "Pause this walkthrough"); } }

export function renderCases(main) {
  const C = S.D.cases.other;
  if (!C) { main.innerHTML = `<div class="page"><p class="pending">The other use cases are not in this build.</p></div>`; return; }
  const K = cases(C);
  main.innerHTML = `<div class="page">
    <header class="phead"><h1>Other use <em>cases.</em></h1><p class="lede">Before the tutor, I tested three other decisions with the same model. One held up, one tied a tool built for the job, and one I dropped because I could not label it. Each walkthrough advances by itself; click a step to stop and read.</p></header>
    ${K.map(caseHTML).join("")}
    <section class="fit"><h2 class="h">What makes a problem fit this model</h2><ol>${C.fit_rules.map((r) => `<li>${esc(r)}</li>`).join("")}</ol></section>
  </div>`;
  for (const k of K) W[k.id] = { i: 0, t0: performance.now(), paused: reduced(), seen: false, n: k.steps.length };
  K.forEach((k) => ppIcon(k.id));
  io && io.disconnect();
  io = new IntersectionObserver((es) => es.forEach((e) => { const st = W[e.target.dataset.case]; if (!st) return; const was = st.seen; st.seen = e.isIntersecting; if (st.seen && !was) st.t0 = performance.now() - ((+$(`[data-step="${st.i}"]`, e.target).style.getPropertyValue("--f") || 0) * STEP_S * 1000); }), { threshold: 0.5 });
  $$("[data-case]", main).forEach((el) => io.observe(el));
  cancelAnimationFrame(raf); raf = requestAnimationFrame(tick);
  main.onclick = (e) => {
    const c = e.target.closest("[data-case]"); if (!c) return;
    const id = c.dataset.case, st = W[id];
    const s = e.target.closest("[data-step]");
    if (s) { st.paused = true; setStep(id, +s.dataset.step); ppIcon(id); return; }
    if (e.target.closest("[data-wpp]")) { st.paused = !st.paused; if (!st.paused && st.i === st.n - 1 && performance.now() - st.t0 > STEP_S * 1000) setStep(id, 0); st.t0 = performance.now(); ppIcon(id); }
  };
}
export function leaveCases() { cancelAnimationFrame(raf); io && io.disconnect(); }
