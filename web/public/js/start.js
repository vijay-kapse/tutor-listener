// Start: what this is, for whom, and a 60-second tour that runs by itself after one tap.
// Every chapter is also a normal section, readable by scrolling without playing anything.
import { $, $$, esc, S, IC, pct, share, secs, play, stop, unlockAudio, wave, upsetMeter, animate, reduced, refreshAudioUI } from "./core.js";
import { timeline, tlLabels } from "./calls.js";

const CH = [
  { id: "pair", t: "Same word" },
  { id: "call", t: "A whole call" },
  { id: "you", t: "Your turn" },
  { id: "results", t: "The results" },
];
const G = { run: 0, playing: false, paused: false, ch: -1, done: new Set(), preloaded: false };
const ACOL = { keep: "var(--keep)", watch: "var(--watch)", handoff: "var(--hand)" };
const WORDS = { keep: "Keep with the AI", watch: "Watch", handoff: "Hand to a person" };
const quote = (t) => { const s = (t || "").trim(); return /[.?!]$/.test(s) ? s : s + "."; };

function featured() {
  const Q = S.D.queue, c = Q.calls.find((x) => x.id === Q.featured_call) || Q.calls[0];
  if (!c) return null;
  const ri = c.turns.findIndex((t) => t.turn === c.rule_turn);
  const ti = c.turns.findIndex((t) => t.turn === c.text_turn);
  const k = Math.min(c.turns.length, Math.max(ri, ti) + 2, 8);
  return { c, ri, ti, k, short: { ...c, turns: c.turns.slice(0, k) } };
}

// ---------------------------------------------------------------- view
export function startView(view) {
  const D = S.D, sm = D.summary, A = D.agreement, p = (D.queue.pairs || [])[0], F = featured();
  const links = D.links || {};
  view.innerHTML = `
    <section class="st-hero">
      <span class="crumb">Listener check · for the head of customer care</span>
      <h1>Hear when a caller needs a person.</h1>
      <p class="lede">Where an AI agent answers your phones, someone has to decide, turn by turn, whether to keep the caller with the AI or hand them to a person. The words alone are not enough: the same “${esc(p ? quote(p.keep.transcript).replace(/\.$/, "") : "Yes")}” can be calm or close to the edge. This listens to how each turn sounds, and decides.</p>
      <div class="st-cta">
        <button class="btn xl" data-act="tour">${IC.play}<span>Play the 60-second tour</span></button>
        <a class="btn quiet xl" href="#live">Talk to the agent</a>
      </div>
      <p class="st-note">Sound on. One tap plays everything; or scroll, it reads the same.</p>
    </section>
    <div class="tourbar" id="tourbar" hidden>${tourbar()}</div>

    <section class="chap" id="ch-pair" data-ch="0">
      <div class="chap-h"><span class="cn">1</span><div><h2>Same word. Different caller.</h2><p>Two real callers to an automated phone line say the same thing. A transcript reads them alike. The listener does not.</p></div></div>
      ${p ? `<div class="st-pair">${pcard(p.keep, "Caller A", "a")}${pcard(p.handoff, "Caller B", "b")}</div>` : ""}
    </section>

    <section class="chap" id="ch-call" data-ch="1">
      <div class="chap-h"><span class="cn">2</span><div><h2>One whole call, turn by turn.</h2><p>Three ways to decide, on the same call: the system's own count of re-asks, a model reading the transcript, and the listener.</p></div></div>
      ${F ? `<div class="card st-call">
        <div class="st-verdicts">
          ${verdict("The listener", "var(--hand)", F.ri >= 0 ? `Hands off at turn ${F.ri + 1}` : "Keeps the caller")}
          ${verdict("Re-ask rule", "var(--ink-2)", F.c.counter_turn !== null ? `Transfers at turn ${F.c.turns.findIndex((t) => t.turn === F.c.counter_turn) + 1}` : "Never transfers")}
          ${verdict("Transcript model", "var(--faint)", F.ti >= 0 ? `Transfers at turn ${F.ti + 1}` : "Never transfers")}
        </div>
        <div class="tlgrid st-tl">${tlLabels()}<div class="tlscroll" id="st-tls"></div></div>
        <div class="st-said" id="st-said" aria-live="polite">${said(F, F.ri >= 0 ? F.ri : 0)}</div>
        <div class="st-callfoot"><a class="lnk" href="#calls/${encodeURIComponent(F.c.id)}">Open the full replay ${IC.next}</a></div></div>` : ""}
    </section>

    <section class="chap" id="ch-you" data-ch="2">
      <div class="chap-h"><span class="cn">3</span><div><h2>Now talk to it yourself.</h2><p>Call a made-up carrier's support line. The agent answers out loud; watch the listener steer it, and hand you to a person.</p></div></div>
      <div class="st-you">
        <div class="st-you-l"><span class="eyebrow light">Live call</span><h3>Talk to the agent</h3><p>Hold the button, speak, and watch what the listener hears and whispers to the agent. Your microphone is used only while you hold; nothing is stored.</p>
          <div class="row"><a class="btn light" href="#live">Start a live call</a><a class="btn ghost" href="#live/sample">Watch a sample live call</a></div></div>
        <div class="st-you-r" aria-hidden="true">${miniStage()}</div>
      </div>
    </section>

    <section class="chap" id="ch-results" data-ch="3">
      <div class="chap-h"><span class="cn">4</span><div><h2>What it did on calls it had never heard.</h2><p>Against the re-ask rule most phone systems use today, on held-out calls.</p></div></div>
      ${sm && sm.status === "ready" ? `<div class="st-figs">
        <a class="st-fig lead" href="#calls"><span class="k">Calm callers sent to a person for no reason</span><b class="num">${sm.rules.voice.calm_handed}<small>of ${sm.calm_calls}</small></b><span class="s">Re-ask rule: <span class="num">${sm.rules.counter.calm_handed}</span></span></a>
        <a class="st-fig" href="#calls"><span class="k">Upset callers who reached a person</span><b class="num">${sm.rules.voice.upset_handed}<small>of ${sm.upset_calls}</small></b><span class="s">Re-ask rule: <span class="num">${sm.rules.counter.upset_handed}</span>${Math.abs(sm.rules.voice.upset_handed - sm.rules.counter.upset_handed) <= 2 ? ", about the same" : ""}</span></a>
        ${A && A.status === "ready" ? `<a class="st-fig" href="#agreement"><span class="k">Turns where the rule and my own blind labels agree</span><b class="num">${pct(A.handoff_rule.agree)}</b><span class="s">It kept <span class="num">${A.handoff_rule.yn}</span> of the <span class="num">${A.handoff_rule.yy + A.handoff_rule.yn}</span> callers I would have handed off</span></a>` : ""}
      </div>
      <p class="st-caveat">Honest limits: <span class="num">${sm.calls}</span> held-out calls from one bus information line, recorded years ago; upset and calm as tagged by that data's own listeners; the agreement figure is one listener (me, who also built the rule), so read it as a first check. The frightened-or-tearful route was tested on acted recordings.</p>
      <div class="st-links"><a class="lnk" href="#calls">See every call, ranked ${IC.next}</a><a class="lnk" href="#agreement">See every disagreement ${IC.next}</a></div>` : `<div class="card empty"><b>Results are not in this build</b><p>They appear once the held-out analysis has run.</p></div>`}
    </section>

    <section class="st-views" aria-label="The views">
      <span class="eyebrow">The views</span>
      <div class="st-vgrid">
        <a href="#listen"><b>Upload &amp; ask</b><span>Record or upload a turn; one verdict</span>${IC.next}</a>
        <a href="#calls"><b>Decision queue</b><span>Every held-out call, ranked</span>${IC.next}</a>
        <a href="#agreement"><b>Agreement view</b><span>The rule against a person's labels</span>${IC.next}</a>
        <a href="#rule"><b>How it decides</b><span>The rule, its limits, the savings</span>${IC.next}</a>
      </div>
      ${links.video || links.repo ? `<div class="st-ext">${links.video ? `<a class="lnk" href="${esc(links.video)}" target="_blank" rel="noopener">Watch the walkthrough video ${IC.next}</a>` : ""}${links.repo ? `<a class="lnk" href="${esc(links.repo)}" target="_blank" rel="noopener">Read the code ${IC.next}</a>` : ""}</div>` : ""}
    </section>
    <a class="nextlink" href="#live"><span>Next</span><b>Talk to the agent</b>${IC.next}</a>`;
  drawTl(-1);
  animate(view); refreshAudioUI();
  bind(view);
  if (G.playing) { $("#tourbar").hidden = false; }
  preload();
}
function pcard(side, who, key) {
  return `<article class="card st-pc" id="pc-${key}" data-a="${side.action}">
    <div class="who"><span>${esc(who)}</span><span class="num">${secs(side.dur)}</span></div>
    <div class="audio-row">${playBtnBig(side.audio, who)}${wave(side.audio, { size: "lg" })}</div>
    <p class="quote">“${esc(quote(side.transcript))}”</p>
    <div class="rv rv1"><div class="meter"><div class="lab"><b>A transcript model reads</b><span class="num">${share(side.text)} likely upset</span></div><div class="tbar"><span class="t"><i data-w="${(side.text * 100).toFixed(1)}"></i></span></div></div></div>
    <div class="rv rv2">${upsetMeter(side.heat, { label: "The listener hears" })}</div>
    <div class="rv rv3 outcome"><span>The decision</span><b style="color:${ACOL[side.action]}">${WORDS[side.action]}</b></div>
  </article>`;
}
const playBtnBig = (src, who) => `<button class="play lg" data-play="${esc(src)}" aria-label="Play ${esc(who)}">${IC.play}${IC.pause}</button>`;
const verdict = (k, col, v) => `<div><span class="k"><i style="background:${col}"></i>${k}</span><b>${v}</b></div>`;
function said(F, i) {
  const t = F.c.turns[i];
  if (!t) return "";
  return `<span class="n num">Turn ${i + 1}</span><span class="q">${t.transcript ? `“${esc(t.transcript)}”` : "No transcript"}</span><span class="chip ${t.action}">${t.action === "handoff" ? "Hand off" : t.action === "watch" ? "Watch" : t.action === "ignore" ? "Set aside" : "Keep"}</span>`;
}
function drawTl(cur) {
  const F = featured(), el = $("#st-tls");
  if (!F || !el) return;
  el.innerHTML = timeline(F.short, el.clientWidth || 640, cur).svg;
}
function miniStage() {
  return `<div class="ms"><div class="ms-b a"><i></i><i></i><i></i></div><div class="ms-b c"><i></i><i></i></div><div class="ms-b a"><i></i><i></i></div>
    <div class="ms-note"><span>Whispered to the agent</span><i></i><i></i></div></div>`;
}
function tourbar() {
  return `<div class="tb-segs">${CH.map((c, i) => `<button class="tb-seg${i === G.ch ? " on" : ""}${G.done.has(i) ? " done" : ""}" data-go="${i}" aria-label="Chapter ${i + 1}: ${c.t}"><span class="fill"></span><span class="lab">${c.t}</span></button>`).join("")}</div>
    <div class="tb-act"><button class="btn quiet sm" data-act="pause">${G.paused ? `${IC.play} Resume` : "Pause"}</button><button class="btn quiet sm" data-act="skip">Skip ${IC.next}</button><button class="btn quiet sm" data-act="replay">Replay</button></div>`;
}
function bar(progress) {
  const tb = $("#tourbar"); if (!tb) return;
  tb.innerHTML = tourbar();
  const seg = $$(".tb-seg .fill", tb)[G.ch];
  if (seg) seg.style.setProperty("--f", `${Math.round(progress * 100)}%`);
}

// ---------------------------------------------------------------- the tour
const wait = (ms, run) => new Promise((r) => setTimeout(() => r(run === G.run), reduced() ? Math.min(ms, 300) : ms));
const playP = (src, run) => new Promise((r) => { if (!src) return r(run === G.run); play(src, { toggle: false, onEnd: () => r(run === G.run) }); });
function focus(i) {
  G.ch = i; bar(0);
  for (const s of $$(".chap")) s.classList.toggle("on", +s.dataset.ch === i);
  const el = $(`.chap[data-ch="${i}"]`);
  if (el) { const y = el.getBoundingClientRect().top + scrollY - (innerWidth <= 820 ? 150 : 76); scrollTo({ top: y, behavior: reduced() ? "auto" : "smooth" }); }
}
async function runFrom(i) {
  const run = ++G.run; G.playing = true; G.paused = false;
  $("#tourbar").hidden = false;
  document.body.classList.add("touring");
  for (let c = i; c < CH.length; c++) {
    focus(c);
    const ok = await CHAP[c](run);
    if (!ok || run !== G.run) return;
    G.done.add(c);
  }
  G.playing = false; G.ch = CH.length - 1; bar(1);
  const tb = $("#tourbar"); if (tb) tb.classList.add("finished");
}
const CHAP = [
  async (run) => {   // the pair
    const p = S.D.queue.pairs[0];
    for (const k of ["a", "b"]) $(`#pc-${k}`).classList.add("pending");
    for (const [k, side, i] of [["a", p.keep, 0], ["b", p.handoff, 1]]) {
      const card = $(`#pc-${k}`);
      card.classList.add("live");
      if (innerWidth <= 820) card.scrollIntoView({ block: "center", behavior: reduced() ? "auto" : "smooth" });
      bar(i * 0.5);
      setTimeout(() => { if (run === G.run) card.classList.add("s1"); }, 500);
      if (!(await playP(side.audio, run))) return false;
      card.classList.add("s2"); animate(card);
      if (!(await wait(1100, run))) return false;
      card.classList.add("s3"); card.classList.remove("live", "pending");
      if (!(await wait(1300, run))) return false;
    }
    bar(1);
    return wait(800, run);
  },
  async (run) => {   // the featured call, up to the hand-off
    const F = featured(); if (!F) return true;
    const last = Math.min(F.k - 1, F.ri >= 0 ? F.ri : F.k - 1);
    for (let i = 0; i <= last; i++) {
      drawTl(i); $("#st-said").innerHTML = said(F, i); bar(i / (last + 1));
      const t = F.c.turns[i];
      if (t.audio) { if (!(await playP(t.audio, run))) return false; if (!(await wait(350, run))) return false; }
      else if (!(await wait(1500, run))) return false;
    }
    $("#ch-call .st-verdicts").classList.add("lit");
    bar(1);
    return wait(2600, run);
  },
  async (run) => { $("#ch-you").classList.add("lit"); for (let s = 0; s < 8; s++) { bar(s / 8); if (!(await wait(500, run))) return false; } return true; },
  async (run) => { $("#ch-results").classList.add("lit"); animate($("#ch-results")); for (let s = 0; s < 8; s++) { bar(s / 8); if (!(await wait(600, run))) return false; } return true; },
];
function preload() {
  if (G.preloaded) return; G.preloaded = true;
  const go = () => {
    const p = (S.D.queue.pairs || [])[0], F = featured();
    const urls = [p && p.keep.audio, p && p.handoff.audio, ...(F ? F.short.turns.map((t) => t.audio) : [])].filter(Boolean);
    for (const u of urls) fetch(u, { priority: "low" }).catch(() => {});
  };
  (window.requestIdleCallback || ((f) => setTimeout(f, 300)))(go);
}

// ---------------------------------------------------------------- events
function bind(view) {
  view.onclick = (e) => {
    const g = e.target.closest("[data-go]"); if (g) { unlockAudio(); stop(); runFrom(+g.dataset.go); return; }
    const b = e.target.closest("[data-act]"); if (!b) return;
    const a = b.dataset.act;
    if (a === "tour" || a === "replay") { unlockAudio(); G.done.clear(); stop(); runFrom(0); }
    else if (a === "skip") { stop(); runFrom(Math.min(CH.length - 1, Math.max(0, G.ch) + 1)); }
    else if (a === "pause") {
      if (G.paused) { unlockAudio(); runFrom(Math.max(0, G.ch)); }
      else { G.run++; G.paused = true; G.playing = false; stop(); bar(0); }
    }
  };
  addEventListener("resize", onResize);
}
function onResize() { if (S.route.view === "start") drawTl(-1); }
export function leaveStart() { G.run++; G.playing = false; G.paused = false; stop(); removeEventListener("resize", onResize); document.body.classList.remove("touring"); }
