// Start: what this does in one sentence, the 60-second tour, and the way into each screen.
import { S, $, esc, chip, gauge, playBtn, f2, pct, stopAudio, reduced } from "./ui.js";

let step = -1;   // -1 = tour closed

const own = (id) => S.D.agreement.find((a) => a.clip === id);
const agreeN = (x, n) => (x <= 1 ? Math.round(x * n) : x);

// One compact line per question: the main share for each of the six answers.
function mini(a) {
  const pace = a.pace, top = ["Slow", "Moderate", "Fast"].reduce((m, o) => ((pace[o] ?? 0) > (pace[m] ?? 0) ? o : m), "Slow");
  const row = (name, val, p, inS) => `<div class="mrow${inS ? " ins-row" : ""}"><span class="mname">${name}${inS ? `<span class="ins">in S</span>` : ""}</span><span class="btrack"><i style="width:${p * 100}%"></i></span><span class="mval num">${val}</span></div>`;
  return `<div class="mini">
    ${row("Sounds sure", `${f2(a.confident.score)} of 4`, a.confident.score / 4, true)}
    ${row("Sounds hesitant", `yes ${pct(a.hesitant)}`, a.hesitant, true)}
    ${row("Struggling to get the words out", `yes ${pct(a.struggling)}`, a.struggling, true)}
    ${row("Sounds unsure, as if guessing", `yes ${pct(a.guessing)}`, a.guessing, false)}
    ${row("Long pauses inside the sentence", `yes ${pct(a.pauses)}`, a.pauses, false)}
    ${row("Speaking rate", `${top.toLowerCase()} ${pct(pace[top])}`, pace[top], false)}
  </div>`;
}

function steps() {
  const D = S.D, t = D.tour, A = own(t.ease), B = own(t.fine), C = t.miss ? own(t.miss) : null, o = D.summary.own60;
  const speed = D.speed.slow_down;
  const list = [];
  list.push({ secs: 10, title: "Hear a learner", body: `
    <p>A learner answers the tutor by reading one short sentence. Listen to how it comes out.</p>
    <div class="clipline">${playBtn(A.audio, "Play the first learner", "lg")}<div><div class="cl-k">Asked to say</div><div class="cl-v">${esc(A.script)}</div></div></div>` });
  list.push({ secs: 10, title: "What the tutor reads", body: `
    <p>A voice tutor works from the transcript. For that turn, this is all it got:</p>
    <div class="transcript"><span class="tlabel">Transcript</span>${esc(A.transcript)}</div>
    <p>${A.word_for_word ? "Every word is right. " : ""}${A.judge_action === "carry_on" ? "A rule that reads the transcript with its word timings said <strong>carry on</strong>." : ""}</p>` });
  list.push({ secs: 14, title: "What the listener hears", body: `
    <p>The listener asks six questions about how the turn was said. Three of them make the score S. At or above the line, the tutor eases off.</p>
    ${mini(A.answers)}
    <div class="verdict">${gauge(A.S)}${chip(A.action, A.help)}</div>` });
  list.push({ secs: 10, title: "A slow learner who is fine", body: `
    <p>Slow is not the same as stuck. ${B.timing_action === "ease_off" ? "A rule that reads only word timings would ease off on this learner." : ""}${B.fluency_mean ? ` Five experts scored the fluency ${f2(B.fluency_mean).replace(/0$/, "")} of 10.` : ""}</p>
    <div class="clipline">${playBtn(B.audio, "Play the second learner", "lg")}<div><div class="cl-k">Transcript</div><div class="cl-v">${esc(B.transcript)}</div></div></div>
    <div class="verdict">${gauge(B.S)}${chip(B.action, B.help)}</div>` });
  list.push({ secs: 8, title: "What the tutor is told next", body: `
    <div class="told"><div class="told-h">After the first learner ${chip(A.action, A.help, "sm")}</div>
      <p class="note">${esc(D.notes[A.help] || "")}</p>
      ${A.help === "slow_down" ? `<p class="muted small">The tutor's voice also slows to ${speed}x.</p>` : ""}</div>
    <div class="told"><div class="told-h">After the second learner ${chip(B.action, B.help, "sm")}</div>
      <p class="muted">Nothing is added. The tutor carries on as planned.</p></div>
    <p class="small"><a href="#live">Talk with the tutor yourself</a> and watch its replies change.</p>` });
  list.push({ secs: 8, title: "Checked against a person", body: `
    <p>Before seeing any model output, I labelled ${o.n} learner clips blind. The rule agreed with me on <strong class="num">${agreeN(o.agree, o.n)} of ${o.n}</strong> (kappa ${f2(o.kappa)}). A timing-only rule agreed on ${agreeN(o.timing_rule.agree, o.n)}, a transcript-with-timings rule on ${agreeN(o.judge_rule.agree, o.n)}.</p>
    ${C ? `<div class="missbox"><div class="cl-k">Where it missed</div>
      <div class="clipline">${playBtn(C.audio, "Play the clip the rule got wrong")}<div><div class="cl-v">I said ${C.slow_down ? "ease off" : "carry on"}. The rule said ${C.action === "ease_off" ? "ease off" : "carry on"}.</div>
      <div class="muted small">${C.fluency_mean ? `Five experts scored the fluency ${f2(C.fluency_mean).replace(/0$/, "")} of 10. ` : ""}Transcript: ${esc(C.transcript)}</div></div></div>
      ${gauge(C.S)}</div>` : ""}
    <div class="tour-out">
      <a class="btn primary" href="#upload">Upload &amp; ask</a>
      <a class="btn" href="#queue">Decision queue</a>
      <a class="btn" href="#agreement">Agreement view</a>
    </div>` });
  return list;
}

function tourHTML() {
  const L = steps(), s = L[step], total = L.reduce((a, x) => a + x.secs, 0);
  const left = L.slice(step).reduce((a, x) => a + x.secs, 0);
  const last = step === L.length - 1;
  return `<section class="tour" id="tour" aria-labelledby="tour-title">
    <div class="tour-top">
      <div class="seg" aria-hidden="true">${L.map((_, i) => `<i class="${i < step ? "done" : i === step ? "now" : ""}"></i>`).join("")}</div>
      <div class="tour-meta"><span>Step ${step + 1} of ${L.length}</span><span class="muted">${last ? "Done after this" : `About ${left} s left of ${total}`}</span>
        <button type="button" class="link" data-tour="close">${last ? "Close tour" : "Skip tour"}</button></div>
    </div>
    <h2 id="tour-title" tabindex="-1">${s.title}</h2>
    <div class="tour-body" aria-live="polite">${s.body}</div>
    <div class="tour-nav">
      <button type="button" class="btn" data-tour="back" ${step === 0 ? "disabled" : ""}>Back</button>
      ${last ? "" : `<button type="button" class="btn primary" data-tour="next">Next</button>`}
    </div>
  </section>`;
}

function drawTour(focus = true) {
  const box = $("#tour-slot");
  if (!box) return;
  stopAudio();
  box.innerHTML = step >= 0 ? tourHTML() : "";
  $("#index").hidden = step >= 0;
  if (step >= 0 && focus) {
    const t = $("#tour");
    const r = t.getBoundingClientRect();
    if (r.top < 64 || r.top > innerHeight * 0.5) t.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
    $("#tour-title").focus({ preventScroll: true });
  }
}

export function renderStart(main) {
  const D = S.D, q = D.summary;
  main.innerHTML = `
  <section class="hero">
    <p class="eyebrow">For voice tutors in language-learning apps</p>
    <h1>Hear how a learner said it, not only what they said.</h1>
    <p class="lede">A voice tutor reads the learner's words. Tutor Listener hears how each turn was spoken and tells the tutor, turn by turn, to carry on or ease off.</p>
    <div class="cta">
      <button type="button" class="btn primary lg" data-tour="open">Take the 60-second tour</button>
      <a class="btn lg" href="#live">Try your own voice</a>
    </div>
  </section>
  <div id="tour-slot"></div>
  <section class="index" id="index" aria-label="Screens">
    <div class="how">
      <div><span class="hn">1</span><h3>Listen</h3><p>Six questions about delivery go to the listener with each learner turn.</p></div>
      <div><span class="hn">2</span><h3>Score</h3><p>S is the mean of three answers: sounds hesitant, struggling, and not sure.</p></div>
      <div><span class="hn">3</span><h3>Act</h3><p>S at or above the line: ease off. Slower and simpler, with a starter phrase.</p></div>
    </div>
    <ul class="rows">
      <li><a href="#upload"><span class="rt">Upload &amp; ask</span><span class="rd">Probabilities per answer for any file.</span><span class="ra" aria-hidden="true">→</span></a></li>
      <li><a href="#queue"><span class="rt">Decision queue</span><span class="rd">${q.queue.n} learner turns ranked by the rule, with the signals behind each rank.</span><span class="ra" aria-hidden="true">→</span></a></li>
      <li><a href="#agreement"><span class="rt">Agreement view</span><span class="rd">The rule against my own blind labels and five experts' scores. Disagreements surfaced.</span><span class="ra" aria-hidden="true">→</span></a></li>
      <li><a href="#live"><span class="rt">Live call</span><span class="rd">Talk with the tutor and see what it is told after each turn.</span><span class="ra" aria-hidden="true">→</span></a></li>
    </ul>
  </section>`;
  main.onclick = (e) => {
    const b = e.target.closest("[data-tour]"); if (!b) return;
    const a = b.dataset.tour, n = steps().length;
    if (a === "open") step = 0;
    else if (a === "next") step = Math.min(n - 1, step + 1);
    else if (a === "back") step = Math.max(0, step - 1);
    else if (a === "close") { step = -1; drawTour(false); $(".hero").scrollIntoView({ block: "start" }); return; }
    drawTour();
  };
  main.onkeydown = (e) => {
    if (step < 0 || e.target.closest("input,textarea")) return;
    if (e.key === "ArrowRight") { e.preventDefault(); main.querySelector('[data-tour="next"]')?.click(); }
    if (e.key === "ArrowLeft") { e.preventDefault(); main.querySelector('[data-tour="back"]')?.click(); }
    if (e.key === "Escape") main.querySelector('[data-tour="close"]')?.click();
  };
  if (step >= 0) drawTour(false);
}
