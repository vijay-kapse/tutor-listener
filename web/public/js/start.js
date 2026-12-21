// Start: the question from the reviewer's own job, answered on the page; and a film of about a minute, made of the
// live components on the dark stage, that runs by itself after one tap. Everything in the film is also on the page,
// readable by scrolling without playing anything.
import { $, $$, esc, S, IC, pct, share, secs, play, stop, unlockAudio, wave, upsetMeter, animate, reduced, refreshAudioUI } from "./core.js";
import { timeline, tlLabels } from "./calls.js";
import { sampleData, outcomeOf, chime, warmAudio } from "./live.js";

const SC = ["Same word", "Same words, two callers", "The hand-off", "The results", "Your turn"];
const G = { run: 0, playing: false, paused: false, sc: -1, preloaded: false };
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
const calls = () => ({ calm: sampleData("calm"), tense: sampleData("tense") });
const lines = (X) => (X ? outcomeOf(X.turns.map((t) => ({ ...t, dur: t.caller && t.caller.dur })), X.handed_turn, X.shadow_handed_turn) : "");

// ---------------------------------------------------------------- view
export function startView(view) {
  const D = S.D, sm = D.summary, A = D.agreement, p = (D.queue.pairs || [])[0], F = featured(), C = calls();
  const links = D.links || {};
  view.innerHTML = `
    <section class="st-hero">
      <span class="crumb">Listener check · for whoever runs customer care where an AI agent answers the phone</span>
      <h1>“Was that caller frustrated, or just being brief?”</h1>
      <p class="lede">A transcript cannot tell. This can, on every turn, and it acts on it: when a caller's voice tightens while the system keeps failing them, it takes them out of the loop before anyone has to ask.</p>
      <div class="st-cta">
        <button class="btn xl" data-act="film">${IC.play}<span>Play the film</span></button>
        <a class="btn quiet xl" href="#live">Call the agent yourself</a>
      </div>
      <p class="st-note">About a minute, sound on. Or scroll: the page says the same.</p>
    </section>
    ${p ? `<section class="st-pairwrap" aria-label="Same word, two callers"><div class="st-pair">${pcard(p.keep, "Caller A", "a")}${pcard(p.handoff, "Caller B", "b")}</div>
      <p class="st-pnote">Two real callers to an automated phone line. A transcript model reads them alike; the listener hears the difference.</p></section>` : ""}

    ${C.calm && C.tense ? `<section class="chap" id="ch-two">
      <div class="chap-h"><span class="cn">1</span><div><h2>Same words. The system failing. Two outcomes.</h2><p>The carrier's billing lookup keeps timing out, so the agent keeps asking the caller to confirm details. Both callers say the same words. Only the voice changes.</p></div></div>
      <div class="st-two">${twoCard("calm", C.calm)}${twoCard("tense", C.tense)}</div>
      <p class="st-credit">Callers voiced by an actor (CREMA-D, ODbL), same words in both calls: an acted recording, not a real caller. Agent replies and listener reads are real, recorded from this app.</p>
    </section>` : ""}

    <section class="chap" id="ch-results">
      <div class="chap-h"><span class="cn">2</span><div><h2>What it did on calls it had never heard.</h2><p>Against the re-ask rule most phone systems use today, on held-out calls.</p></div></div>
      ${sm && sm.status === "ready" ? `${figs(sm, A)}
      <p class="st-caveat">${caveat(sm)}</p>
      <div class="st-links"><a class="lnk" href="#calls">See every call, ranked ${IC.next}</a><a class="lnk" href="#agreement">See every disagreement ${IC.next}</a></div>` : `<div class="card empty"><b>Results are not in this build</b><p>They appear once the held-out analysis has run.</p></div>`}
    </section>

    ${F ? `<section class="chap" id="ch-call">
      <div class="chap-h"><span class="cn">3</span><div><h2>One real held-out call, turn by turn.</h2><p>Three ways to decide on the same call: the system's own count of re-asks, a model reading the transcript, and the listener.</p></div></div>
      <div class="card st-call">
        <div class="st-verdicts lit">
          ${verdict("The listener", "var(--hand)", F.ri >= 0 ? `Hands off at turn ${F.ri + 1}` : "Keeps the caller")}
          ${verdict("Re-ask rule", "var(--ink-2)", F.c.counter_turn !== null ? `Transfers at turn ${F.c.turns.findIndex((t) => t.turn === F.c.counter_turn) + 1}` : "Never transfers")}
          ${verdict("Transcript model", "var(--faint)", F.ti >= 0 ? `Transfers at turn ${F.ti + 1}` : "Never transfers")}
        </div>
        <div class="tlgrid st-tl">${tlLabels()}<div class="tlscroll" id="st-tls"></div></div>
        <div class="st-callfoot"><a class="lnk" href="#calls/${encodeURIComponent(F.c.id)}">Open the full replay ${IC.next}</a></div></div>
    </section>` : ""}

    <section class="chap" id="ch-you">
      <div class="st-you">
        <div class="st-you-l"><span class="eyebrow light">Your turn</span><h3>Now call it yourself.</h3><p>Press start once and talk. The billing lookup will fail on you too. Stay calm, or let it get to you, and watch both agents side by side.</p>
          <div class="row"><a class="btn light" href="#live">Start a live call</a><a class="btn ghost" href="#live/sample">Play the recorded calls</a></div></div>
        <div class="st-you-r" aria-hidden="true">${miniStage()}</div>
      </div>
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
    <a class="nextlink" href="#live"><span>Next</span><b>Talk to the agent</b>${IC.next}</a>
    <div class="film" id="film" role="dialog" aria-modal="true" aria-label="The film" hidden></div>`;
  drawTl();
  animate(view); refreshAudioUI();
  bind(view);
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
function twoCard(key, X) {
  const h = X.handed_turn, s = X.shadow_handed_turn;
  return `<a class="card st-tc ${key}" href="${key === "calm" ? "#live/sample-calm" : "#live/sample"}">
    <span class="eyebrow">${key === "calm" ? "Caller 1 · the voice stays level" : "Caller 2 · the voice tightens"}</span>
    <ol class="tc-turns">${X.turns.map((t, i) => `<li class="${h !== null && i > h ? "after" : ""}"><span class="n num">${i + 1}</span><span class="q">“${esc(quote(t.transcript))}”</span>${tcMeter(t)}</li>`).join("")}</ol>
    <div class="tc-who"><span><i class="lis"></i>Agent that listens</span><b>${h === null ? "Kept the caller, every turn" : `Took them out at turn ${h + 1}, nobody asked`}</b></div>
    <div class="tc-who"><span><i class="tod"></i>Today's agent</span><b>${s === null ? "Kept re-asking" : `Transferred at turn ${s + 1}: re-ask limit`}</b></div>
    <p class="tc-out">${esc(lines(X))}</p>
    <span class="lnk">Play this call ${IC.next}</span></a>`;
}
function tcMeter(t) {
  const R = S.D.rule, v = t.heard ? t.heard.heat : t.signals ? t.signals.upset : null;
  if (v === null || v === undefined) return `<span class="tm"></span>`;
  const col = v >= R.hot ? "var(--hand)" : v >= R.warm ? "var(--watch)" : "var(--keep)";
  return `<span class="tm" title="Upset level"><i style="width:${(Math.min(4, v) / 4) * 100}%;background:${col}"></i></span>`;
}
const figs = (sm, A) => `<div class="st-figs">
  <a class="st-fig lead" href="#calls"><span class="k">Calm callers sent to a person for no reason</span><b class="num" data-n="${sm.rules.voice.calm_handed}">${sm.rules.voice.calm_handed}<small>of ${sm.calm_calls}</small></b><span class="s">Re-ask rule: <span class="num">${sm.rules.counter.calm_handed}</span></span></a>
  <a class="st-fig" href="#calls"><span class="k">Upset callers who reached a person</span><b class="num" data-n="${sm.rules.voice.upset_handed}">${sm.rules.voice.upset_handed}<small>of ${sm.upset_calls}</small></b><span class="s">Re-ask rule: <span class="num">${sm.rules.counter.upset_handed}</span>${Math.abs(sm.rules.voice.upset_handed - sm.rules.counter.upset_handed) <= 2 ? ", about the same" : ""}</span></a>
  ${A && A.status === "ready" ? `<a class="st-fig" href="#agreement"><span class="k">Turns where the rule and my own blind labels agree</span><b class="num" data-p="${A.handoff_rule.agree}">${pct(A.handoff_rule.agree)}</b><span class="s">It kept <span class="num">${A.handoff_rule.yn}</span> of the <span class="num">${A.handoff_rule.yy + A.handoff_rule.yn}</span> callers I would have handed off</span></a>` : ""}
</div>`;
const caveat = (sm) => `Honest limits: <span class="num">${sm.calls}</span> held-out calls from one bus information line, recorded years ago; upset and calm as tagged by that data's own listeners; the agreement figure is one listener (me, who also built the rule), so read it as a first check. The frightened-or-tearful route was tested on acted recordings.`;
const playBtnBig = (src, who) => `<button class="play lg" data-play="${esc(src)}" aria-label="Play ${esc(who)}">${IC.play}${IC.pause}</button>`;
const verdict = (k, col, v) => `<div><span class="k"><i style="background:${col}"></i>${k}</span><b>${v}</b></div>`;
function drawTl() {
  const F = featured(), el = $("#st-tls");
  if (!F || !el) return;
  el.innerHTML = timeline(F.short, el.clientWidth || 640, F.ri).svg;
}
function miniStage() {
  return `<div class="ms"><div class="ms-b a"><i></i><i></i><i></i></div><div class="ms-b c"><i></i><i></i></div><div class="ms-b a"><i></i><i></i></div>
    <div class="ms-note"><span>Whispered to the agent</span><i></i><i></i></div></div>`;
}

// ---------------------------------------------------------------- the film
const wait = (ms, run) => new Promise((r) => { const go = () => r(run === G.run); if (reduced()) return setTimeout(go, Math.min(ms, 400)); setTimeout(go, ms); });
const playP = (src, run) => new Promise((r) => { if (!src) return r(run === G.run); play(src, { toggle: false, onEnd: () => r(run === G.run) }); });
const F$ = (s) => $(s, $("#film"));
function frame() {
  return `<div class="f-top"><div class="f-segs">${SC.map((c, i) => `<button class="f-seg${i === G.sc ? " on" : ""}${i < G.sc ? " done" : ""}" data-go="${i}" aria-label="Scene ${i + 1}: ${c}"><span class="fill"></span></button>`).join("")}</div>
    <div class="f-act"><button class="btn ghost sm" data-act="pause">${G.paused ? "Resume" : "Pause"}</button><button class="btn ghost sm" data-act="skip">Skip ${IC.next}</button><button class="btn ghost sm" data-act="replay">Replay</button><button class="btn ghost sm" data-act="close" aria-label="Close the film">Close</button></div></div>
    <div class="f-stage" id="fstage"></div>
    <p class="f-cap" id="fcap" aria-live="polite"></p>`;
}
function cap(t) { const c = F$("#fcap"); if (!c) return; c.classList.remove("in"); void c.offsetWidth; c.innerHTML = t; c.classList.add("in"); }
function prog(f) { const s = $$(".f-seg", $("#film"))[G.sc]; if (s) s.style.setProperty("--f", `${Math.round(f * 100)}%`); }
function stageHTML(html) { const s = F$("#fstage"); if (s) { s.innerHTML = html; animate(s); } }
async function film(from = 0) {
  const run = ++G.run; G.playing = true; G.paused = false;
  const el = $("#film"); el.hidden = false; document.body.classList.add("filming");
  for (let i = from; i < SC.length; i++) {
    G.sc = i; el.innerHTML = frame(); prog(0);
    const ok = await SCENES[i](run);
    if (!ok || run !== G.run) return;
  }
  G.playing = false;
}
function closeFilm() { G.run++; G.playing = false; G.paused = false; stop(); const el = $("#film"); if (el) { el.hidden = true; el.innerHTML = ""; } document.body.classList.remove("filming"); }

const SCENES = [
  // 1. the same word, twice, two readings
  async (run) => {
    const p = (S.D.queue.pairs || [])[0]; if (!p) return true;
    const side = (x, who, k) => `<div class="fp" id="fp-${k}"><span class="who">${who}</span><p class="fq">“${esc(quote(x.transcript))}”</p>
      <div class="fr fr1"><span>Transcript model</span><b>${share(x.text)} likely upset</b></div>
      <div class="fr fr2">${upsetMeter(x.heat, { label: "The listener hears" })}</div>
      <div class="fr fr3"><span>Decision</span><b style="color:${ACOL[x.action]}">${WORDS[x.action]}</b></div></div>`;
    stageHTML(`<div class="f-pair">${side(p.keep, "Caller A", "a")}${side(p.handoff, "Caller B", "b")}</div>`);
    cap("Two callers to a phone line say the same word.");
    for (const [k, x, i] of [["a", p.keep, 0], ["b", p.handoff, 1]]) {
      const c = F$(`#fp-${k}`); c.classList.add("live"); prog(i * 0.45);
      if (!(await playP(x.audio, run))) return false;
      c.classList.add("s1"); if (!(await wait(900, run))) return false;
      c.classList.add("s2"); animate(c); if (!(await wait(900, run))) return false;
      c.classList.add("s3"); c.classList.remove("live");
      if (i === 0) cap("A transcript reads them the same.");
    }
    cap("The listener hears the difference, and acts on it.");
    prog(1); return wait(2600, run);
  },
  // 2. two recorded calls, same words, the system failing on both
  async (run) => {
    const C = calls(); if (!C.calm || !C.tense) return true;
    const col = (k, X) => `<div class="fc ${k}" id="fc-${k}"><div class="fc-h"><b>${k === "calm" ? "Caller 1" : "Caller 2"}</b><span>${k === "calm" ? "voice stays level" : "voice tightens"}</span></div>
      <div class="fc-ban" id="fb-${k}"></div>
      <div class="fc-say" id="fs-${k}"><span class="dim">…</span></div>
      <div class="fc-m" id="fm-${k}">${upsetMeter(null, { label: "Upset level", sub: "Waiting" })}</div>
      <div class="fc-ag"><div class="lis"><span>Agent that listens</span><b id="fl-${k}">On the call</b></div><div class="tod"><span>Today's agent<i class="lg"> · words and re-asks only</i></span><b id="ft-${k}">On the call</b></div></div></div>`;
    stageHTML(`<div class="f-two">${col("calm", C.calm)}${col("tense", C.tense)}</div>`);
    cap("Same words, two callers. The billing lookup keeps failing, so the agent keeps asking them to confirm.");
    if (!(await wait(3000, run))) return false;
    const N = S.D.rule.counter_N, n = Math.max(C.calm.turns.length, C.tense.turns.length);
    const state = { calm: { out: false, tn: 0, tout: false }, tense: { out: false, tn: 0, tout: false } };
    for (let i = 0; i < n; i++) {
      for (const k of ["calm", "tense"]) {
        const X = C[k], t = X.turns[i], s = state[k]; if (!t) continue;
        prog((i * 2 + (k === "tense" ? 1 : 0)) / (n * 2));
        F$(`#fc-${k}`).classList.add("live"); F$(`#fc-${k === "calm" ? "tense" : "calm"}`).classList.remove("live");
        if (innerWidth <= 820) F$(`#fc-${k}`).scrollIntoView({ block: "nearest", behavior: reduced() ? "auto" : "smooth" });
        F$(`#fs-${k}`).innerHTML = `<span class="tn num">Turn ${i + 1}</span>“${esc(quote(t.transcript))}”`;
        if (k === "tense" && i === X.handed_turn) cap("Caller 2's voice tightens. The words stay polite.");
        else if (i === 0 && k === "calm") cap("Turn 1. Both callers answer the same question the same way.");
        if (!(await playP(t.caller.audio, run))) return false;
        const v = t.heard ? t.heard.heat : t.signals ? t.signals.upset : null;
        F$(`#fm-${k}`).innerHTML = upsetMeter(v, { label: "Upset level" }); animate(F$(`#fm-${k}`));
        if (t.shadow && !s.tout) { if (t.shadow.handoff) { s.tout = true; F$(`#ft-${k}`).innerHTML = `Transfers: ${N} re-asks reached`; F$(`#ft-${k}`).className = "x"; } else { s.tn = t.shadow.n_before + (t.shadow.reasked ? 1 : 0); F$(`#ft-${k}`).textContent = `Asks again · ${s.tn} of ${N}`; } }
        if (!s.out) {
          if (X.handed_turn === i) {
            s.out = true;
            F$(`#fc-${k}`).classList.add("pulled");
            F$(`#fb-${k}`).innerHTML = `<b>Pulled out of the loop</b><span>Sounded upset. Nobody asked.</span>`;
            F$(`#fl-${k}`).textContent = "Bringing a person on now"; F$(`#fl-${k}`).className = "x";
            chime();
            cap("Nobody asked for a person. The system took them out of the loop.");
            if (!(await wait(700, run))) return false;
            if (!(await playP(t.agent && t.agent.audio, run))) return false;
            cap("Today's agent, on the same turn, asks again.");
            if (!(await wait(2400, run))) return false;
          } else F$(`#fl-${k}`).textContent = i >= 2 ? "Keeps the caller" : "Asks again, politely";
        }
        if (!(await wait(500, run))) return false;
      }
      if (i === (C.calm.shadow_handed_turn ?? -1)) { cap("Caller 1 stayed level, so the agent that listens keeps them. Today's agent transfers them anyway: its re-ask count ran out."); if (!(await wait(3600, run))) return false; }
      if (i >= Math.max(C.tense.shadow_handed_turn ?? 0, C.calm.shadow_handed_turn ?? 0)) break;
    }
    $$(".fc", $("#film")).forEach((c) => c.classList.remove("live"));
    F$("#fstage").insertAdjacentHTML("beforeend", `<div class="f-out"><p>${esc(lines(C.tense))}</p><p>${esc(lines(C.calm))}</p></div>`);
    cap("Same words. Different voices. Two outcomes.");
    prog(1); return wait(4200, run);
  },
  // 3. what the person picking up sees
  async (run) => {
    const X = calls().tense; if (!X || X.handed_turn === null) return true;
    const t = X.turns[X.handed_turn], s = t.summary;
    stageHTML(`<div class="f-card"><span class="eyebrow">Transferred at turn ${X.handed_turn + 1}</span><h3>What the person picking up sees</h3>
      ${s ? `<dl><dt>Wants</dt><dd>${esc(s.wants)}</dd><dt>Collected</dt><dd>${esc(s.collected)}</dd><dt>Tried</dt><dd>${esc(s.tried)}</dd></dl>` : ""}
      <p class="fr-rule"><span>From the rule, not a model</span>Sounded upset from turn ${X.handed_turn + 1}. Nobody asked.</p></div>`);
    cap("The person who picks up already has what was collected, and why.");
    prog(.5); if (!(await wait(6500, run))) return false; prog(1); return true;
  },
  // 4. the results, counting up
  async (run) => {
    const sm = S.D.summary, A = S.D.agreement; if (!sm || sm.status !== "ready") return true;
    stageHTML(`<div class="f-res">${figs(sm, A)}<p class="f-cav">${caveat(sm)}</p></div>`);
    cap("On calls it had never heard:");
    countUp(F$("#fstage"));
    for (let s = 0; s < 10; s++) { prog(s / 10); if (!(await wait(800, run))) return false; }
    return true;
  },
  // 5. your turn
  async (run) => {
    stageHTML(`<div class="f-end"><h2>Now call it yourself.</h2><p>Press start once and talk. The billing lookup will fail on you too.</p>
      <div class="row"><a class="btn light xl" href="#live">Start a live call</a><a class="btn ghost xl" href="#live/sample">Play the recorded calls</a></div></div>`);
    cap(""); prog(1); return true;
  },
];
function countUp(root) {
  for (const b of $$("[data-n],[data-p]", root)) {
    const small = b.querySelector("small"), tail = small ? small.outerHTML : "";
    const to = b.dataset.p !== undefined ? +b.dataset.p : +b.dataset.n, isP = b.dataset.p !== undefined, t0 = performance.now(), dur = reduced() ? 1 : 1400;
    const step = (now) => { const f = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - f, 3), v = to * e; b.innerHTML = (isP ? pct(v) : Math.round(v)) + tail; if (f < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
}
function preload() {
  if (G.preloaded) return; G.preloaded = true;
  const go = () => {
    const p = (S.D.queue.pairs || [])[0], C = calls();
    const urls = [p && p.keep.audio, p && p.handoff.audio];
    for (const X of [C.calm, C.tense]) if (X) for (const t of X.turns) urls.push(t.caller && t.caller.audio, t.agent && t.agent.audio);
    for (const u of new Set(urls.filter(Boolean))) fetch(u, { priority: "low" }).catch(() => {});
  };
  (window.requestIdleCallback || ((f) => setTimeout(f, 300)))(go);
}

// ---------------------------------------------------------------- events
function bind(view) {
  view.onclick = (e) => {
    const g = e.target.closest("[data-go]"); if (g) { unlockAudio(); stop(); film(+g.dataset.go); return; }
    const b = e.target.closest("[data-act]"); if (!b) return;
    const a = b.dataset.act;
    if (a === "film" || a === "replay") { unlockAudio(); warmAudio(); stop(); film(0); }
    else if (a === "skip") { stop(); if (G.sc < SC.length - 1) film(G.sc + 1); }
    else if (a === "close") closeFilm();
    else if (a === "pause") {
      if (G.paused) { unlockAudio(); film(Math.max(0, G.sc)); }
      else { G.run++; G.paused = true; G.playing = false; stop(); const p = F$(".f-act [data-act=pause]"); if (p) p.textContent = "Resume"; }
    }
  };
  addEventListener("resize", onResize);
  addEventListener("keydown", onKey);
}
function onResize() { if (S.route.view === "start") drawTl(); }
function onKey(e) { const f = $("#film"); if (e.key === "Escape" && f && !f.hidden) closeFilm(); }
export function leaveStart() { closeFilm(); removeEventListener("resize", onResize); removeEventListener("keydown", onKey); }
