// Other use cases: three earlier tests, each a three-step walkthrough that advances by itself. Every step pairs a few
// lines with a picture of its real numbers (web/private/cases.json, from results/private/other_use_cases.json).
// It ends on what makes a problem fit this model, each rule tied to the case that taught it.
import { S, $, $$, esc, n0, f2, reduced } from "./ui.js";

const STEP_S = 9;
const W = {};   // id -> { i, t0, paused, seen, n }
const ICON = { play: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.8v10.4l8.4-5.2z"/></svg>`, pause: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>` };
const pc = (v) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;

// bars: rows [label, value, main?, shown text?], max = full width
const hbars = (rows, max = 1, fmt = (v) => v.toFixed(3)) => `<div class="hbars">${rows.map(([l, v, main, txt]) => `<div class="hb ${main ? "main" : ""}"><span>${l}</span><span class="bar"><i style="--v:${(v / max).toFixed(4)}"></i></span><span class="num">${txt ?? fmt(v)}</span></div>`).join("")}</div>`;
const rankNote = `<p class="vnote">Ranking score: 1.0 puts every case that needed a person above every one that did not; 0.5 is chance.</p>`;
const fig = (title, body) => `<figure class="cfig"><figcaption>${title}</figcaption>${body}</figure>`;
const step = (head, text, visual) => ({ head, html: `<div class="wtext">${text}</div>${visual}` });

// hand-off: a diagram of the decision (the caller audio is not shown)
const flowSVG = `<div class="cflow" role="img" aria-label="A caller turn goes to the listener alongside the agent; the listener answers whether the caller needs a person; the call stays with the agent or goes to a person.">
  <div class="cn">Caller turn<small>phone audio, a few seconds</small></div><i class="ca"></i>
  <div class="cn hl">Listener<small>does this caller need a person?</small></div><i class="ca"></i>
  <div class="cpar"><div class="cn">Stay with the agent</div><div class="cn ease">Hand to a person</div></div></div>`;

function callsChart(c) {
  const rows = [["Listener", c.listener_rule, true], ["Re-ask counter", c.reask_counter], ["Transcript", c.transcript_rule], ["Loudness", c.loudness_rule]];
  return `<div class="cpair" role="table" aria-label="Calls handed to a person, by rule">
    <div class="cp-h" role="row"><span></span><span>Calls that needed a person, handed off <i>of ${c.upset_calls}, more is better</i></span><span>Other calls handed off needlessly <i>of ${c.calm_calls}, fewer is better</i></span></div>
    ${rows.map(([l, r, main]) => `<div class="cp-r ${main ? "main" : ""}" role="row"><span role="rowheader">${l}</span>
      <span class="cp-c" role="cell"><span class="bar"><i style="--v:${(r.upset_handed_off / c.upset_calls).toFixed(4)}"></i></span><b>${r.upset_handed_off}</b></span>
      <span class="cp-c nd" role="cell"><span class="bar"><i style="--v:${(r.calm_handed_off / c.calm_calls).toFixed(4)}"></i></span><b>${r.calm_handed_off}</b></span></div>`).join("")}
  </div>`;
}

function dots(n, k, label) {
  return `<div class="dots11" role="img" aria-label="${label}">${Array.from({ length: n }, (_, i) => `<i class="${i < k ? "on" : ""}"></i>`).join("")}</div>`;
}

function cases(C) {
  const h = C.handoff, p = C.speaking_practice, m = C.moderation, r = h.turn_ranking, lb = m.labels, F = C.fit_rules;
  return [
    { id: "handoff", cls: "held", c: h, steps: [
      step("The decision", `<p>${esc(h.decision)}.</p><p class="muted">${esc(h.audio)}. ${esc(h.split)}.</p><p class="muted">Buyer: ${esc(h.buyer)}.</p>`,
        fig("Where it sits", flowSVG)),
      step("What came out", `<p>On ${n0(r.turns)} held-out caller turns (${n0(r.upset_turns)} needed a person), the listener ranked those turns best. Turned into a rule over whole calls, it handed off ${h.calls.listener_rule.upset_handed_off} of the ${h.calls.upset_calls} calls that needed a person and only ${h.calls.listener_rule.calm_handed_off} of the ${h.calls.calm_calls} others.</p>
        <p class="muted">Against my own ${h.own_labels.n} blind labels it agreed on ${h.own_labels.agree} (agreement beyond chance ${f2(h.own_labels.kappa)}). Median response ${h.per_call.median_s} s.</p>`,
        `<div class="cfigs">${fig("Ranking the turns that needed a person", hbars([["Listener", r.listener, true], ["Loudness", r.loudness], ["Transcript", r.transcript], ["Transcript with timings", r.transcript_with_timings]]) + rankNote)}
        ${fig("Whole calls", callsChart(h.calls))}</div>`),
      step("What it taught", `<p>${esc(h.lesson)}</p><p class="muted">${esc(h.what_went_wrong)}</p><p class="muted">Why it is not the main case: ${esc(h.why_not_main)}</p>`,
        fig("Adding word timings to the transcript", hbars([["Transcript", r.transcript], ["Transcript with timings", r.transcript_with_timings], ["Listener", r.listener, true]]) + rankNote)),
    ] },
    { id: "practice", cls: "tied", c: p, steps: [
      step("The tie", `<p>${esc(p.decision)}.</p><p class="muted">${esc(p.audio)}. Held out: ${n0(p.heldout.clips)} clips from ${p.heldout.speakers} speakers.</p><p>Ranking the attempts that should not pass, the listener tied a purpose-built pronunciation scorer.</p>`,
        fig("Ranking attempts that should not pass", hbars([["Listener", p.heldout.listener, true], ["Purpose-built pronunciation scorer", p.heldout.azure_pronunciation], ["Speaking speed", p.heldout.speaking_speed], ["Transcript word errors", p.heldout.transcript_word_errors]]) + `<p class="vnote">Ranking score: 1.0 puts every failing attempt above every passing one; 0.5 is chance.</p>`)),
      step("Its probability means something", `<p>${esc(p.calibration.text)}</p>`,
        fig("How often the five experts split 3 to 2", hbars([["When the listener was near 50:50", p.calibration.mid_band_split, true, pc(p.calibration.mid_band_split)], ["When the listener was sure", p.calibration.high_band_split, false, pc(p.calibration.high_band_split)]], 1))),
      step("What it taught", `<p>${esc(p.lesson)}</p>${C.tutor_probe ? `<p class="muted">${esc(C.tutor_probe.text)}</p>` : ""}`,
        fig("Median response per clip", hbars([["Listener", p.per_call.listener_median_s, true, `${p.per_call.listener_median_s} s`], ["Pronunciation scorer", p.per_call.azure_median_s, false, `${p.per_call.azure_median_s} s`]], Math.max(p.per_call.listener_median_s, p.per_call.azure_median_s)))),
    ] },
    { id: "moderation", cls: "dropped", c: m, steps: [
      step("What I heard", `<p>${esc(m.decision)}. ${esc(m.audio)}</p><p>Before any model call I labelled the clips myself. In ${lb.labelled} clips I heard no hostility at all.</p>`,
        `<div class="cfigs">${fig(`My labels on ${lb.labelled} clips`, hbars([["Joking", lb.joking], ["Ordinary talk", lb.ordinary], ["Could not tell", lb.cannot_tell], ["Hostile", lb.hostile, true]], lb.labelled, (v) => String(v)))}
        ${fig(`${lb.of_those_heard_as_joking} of the ${lb.from_hostile_videos} clips from videos titled as hostile sounded like joking`, dots(lb.from_hostile_videos, lb.of_those_heard_as_joking, `${lb.of_those_heard_as_joking} of ${lb.from_hostile_videos}`))}</div>`),
      step("Why that ends the test", `<p>A test needs a truth. If the person labelling cannot tell joking from hostility in a ${Math.round(lb.median_seconds_per_clip)}-second clip, there is nothing to score the model against, and sending clips to it would only measure noise. I stopped at ${lb.labelled} of the ${lb.planned} planned clips; no clip was sent to the model.</p>`,
        fig("Labelling stopped", `<div class="prog"><span class="bar"><i style="--v:${(lb.labelled / lb.planned).toFixed(4)}"></i></span><b>${lb.labelled} of ${lb.planned}</b></div><p class="vnote">${lb.median_seconds_per_clip} s a clip, median. 0 clips sent to the model.</p>`)),
      step("What it taught", `<p>${esc(m.lesson)}</p>`, fig("The rule it gave", `<p class="rulebig">${esc(F[0])}</p>`)),
    ] },
  ];
}

function caseHTML(k) {
  return `<article class="case" id="case-${k.id}" data-case="${k.id}">
    <div><h2>${esc(k.c.title)}</h2><span class="status ${k.cls}">${esc(k.c.status)}</span></div>
    <div class="walk">
      <div class="wsteps"><button type="button" class="wpp" data-wpp aria-label="Pause this walkthrough">${ICON.pause}</button>
        ${k.steps.map((s, i) => `<button type="button" class="st" data-step="${i}" ${i === 0 ? 'aria-current="step"' : ""}><i></i>${i + 1} ${esc(s.head)}</button>`).join("")}</div>
      <div class="wbody" aria-live="polite">${k.steps.map((s, i) => `<section class="${i === 0 ? "show" : ""}" data-body="${i}">${s.html}</section>`).join("")}</div>
    </div>
  </article>`;
}

function fitHeight(el) {
  const body = $(".wbody", el), sh = $(".wbody > section.show", el);
  if (body && sh) body.style.height = `${sh.scrollHeight}px`;
}
function setStep(id, i) {
  const el = $(`[data-case="${id}"]`); if (!el) return;
  const st = W[id]; st.i = i; st.t0 = performance.now();
  $$("[data-body]", el).forEach((b) => b.classList.toggle("show", +b.dataset.body === i));
  $$("[data-step]", el).forEach((b) => { const j = +b.dataset.step; if (j === i) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current"); b.style.setProperty("--f", j < i ? 1 : 0); });
  fitHeight(el);
}
let raf = 0, io = null, ro = null;
function tick() {
  const now = performance.now();
  for (const [id, st] of Object.entries(W)) {
    const el = $(`[data-case="${id}"]`); if (!el) continue;
    if (st.paused || !st.seen) continue;
    const f = (now - st.t0) / 1000 / STEP_S, bar = $(`[data-step="${st.i}"]`, el);
    if (bar) bar.style.setProperty("--f", Math.min(1, f).toFixed(3));
    if (f >= 1) { if (st.i < st.n - 1) setStep(id, st.i + 1); else { st.paused = true; ppIcon(id); } }
  }
  raf = requestAnimationFrame(tick);
}
function ppIcon(id) { const b = $(`[data-case="${id}"] [data-wpp]`); if (b) { b.innerHTML = W[id].paused ? ICON.play : ICON.pause; b.setAttribute("aria-label", W[id].paused ? "Play this walkthrough" : "Pause this walkthrough"); } }

export function renderCases(main) {
  const C = S.D.cases.other;
  if (!C) { main.innerHTML = `<div class="page"><p class="pending">The other use cases are not in this build.</p></div>`; return; }
  const K = cases(C), F = C.fit_rules;
  const from = [["moderation", "Moderation: I could not make the call myself"], ["handoff", "Hand-off: the signal was in neither the words nor the timing"], ["handoff", "Hand-off and the tutor: one line changes the very next turn"]];
  main.innerHTML = `<div class="page">
    <header class="phead"><h1>Other use <em>cases.</em></h1><p class="lede">Before the tutor, I tested three other decisions with the same model. One held up, one tied a tool built for the job, and one I dropped because I could not label it. Each walkthrough advances by itself; click a step to stop and read.</p></header>
    ${K.map(caseHTML).join("")}
    <section class="fit"><h2 class="h">What makes a problem fit this model</h2><ol>${F.map((r, i) => `<li>${esc(r)}${from[i] ? `<a class="from" href="#cases" data-go="${from[i][0]}">${esc(from[i][1])}</a>` : ""}</li>`).join("")}</ol></section>
  </div>`;
  for (const k of K) W[k.id] = { i: 0, t0: performance.now(), paused: reduced(), seen: false, n: k.steps.length };
  K.forEach((k) => ppIcon(k.id));
  $$("[data-case]", main).forEach(fitHeight);
  ro && ro.disconnect();
  ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => $$("[data-case]", main).forEach(fitHeight)) : null;
  if (ro) $$(".wbody > section", main).forEach((s) => ro.observe(s));
  io && io.disconnect();
  io = new IntersectionObserver((es) => es.forEach((e) => { const st = W[e.target.dataset.case]; if (!st) return; const was = st.seen; st.seen = e.isIntersecting; if (st.seen && !was) st.t0 = performance.now() - ((+$(`[data-step="${st.i}"]`, e.target).style.getPropertyValue("--f") || 0) * STEP_S * 1000); }), { threshold: 0.4 });
  $$("[data-case]", main).forEach((el) => io.observe(el));
  cancelAnimationFrame(raf); raf = requestAnimationFrame(tick);
  main.onclick = (e) => {
    const go = e.target.closest("[data-go]");
    if (go) { e.preventDefault(); $(`#case-${go.dataset.go}`).scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }); return; }
    const c = e.target.closest("[data-case]"); if (!c) return;
    const id = c.dataset.case, st = W[id];
    const s = e.target.closest("[data-step]");
    if (s) { st.paused = true; setStep(id, +s.dataset.step); ppIcon(id); return; }
    if (e.target.closest("[data-wpp]")) { st.paused = !st.paused; if (!st.paused && st.i === st.n - 1 && performance.now() - st.t0 > STEP_S * 1000) setStep(id, 0); st.t0 = performance.now(); ppIcon(id); }
  };
}
export function leaveCases() { cancelAnimationFrame(raf); io && io.disconnect(); ro && ro.disconnect(); }
