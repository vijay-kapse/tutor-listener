// Start: the stage. A 60-second demo on real data that plays in the page: one sentence, two learners, drawn as words
// in time; what the tutor reads; what the listener hears; what the tutor says next; and that it is not one clip.
// The timeline is a clock; every scene is drawn as a function of that clock, so pause, jump and replay are exact.
// Audio follows the clock. Captions carry everything, so it reads muted.
import { S, $, $$, esc, f1, f2, n0, chip, track, KIND, QLABEL, IN_SCORE, reduced, stopAudio } from "./ui.js";
import { witHTML, axisHTML, mountWit, setWit, witPlaying, gapsOf, longestGap } from "./wit.js";

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const word = (n) => WORDS[n] || String(n);
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const ICON = {
  play: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.8v10.4l8.4-5.2z"/></svg>`,
  pause: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>`,
  replay: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3a5 5 0 1 1-4.9 6h1.6A3.5 3.5 0 1 0 8 4.5V7L4.5 3.8 8 .5z"/></svg>`,
};

let E = null;   // the running engine

// ---------------------------------------------------------------- the script: scenes, cues, captions, from the data
function script(D) {
  const [A, B] = D.demo.learners, R = D.demo.replies, P = D.summary.perfect;
  const dA = A.wt.dur, dB = B.wt.dur;
  const gB = gapsOf(B.wt.words), lg = longestGap(B.wt.words);
  const lgAt = gB.findIndex((g) => g[2] === lg), lastGap = lgAt === gB.length - 1 && gB.length && Math.abs(gB[lgAt][1] - B.wt.words[B.wt.words.length - 1][1]) < 1e-6;
  const scriptWords = D.demo.sentence.replace(/[.?!]$/, "").split(/\s+/);
  const aWords = A.transcript.replace(/[.?!]$/, "").split(/\s+/);
  const wrongPairs = A.wrong.map((i) => (aWords.length === scriptWords.length ? `“${aWords[i]}” for “${scriptWords[i]}”` : `“${aWords[i]}”`));
  const nE = A.experts.length;
  const sc = [];
  // 1
  const s1 = { key: "two", title: "One sentence, <em>two learners.</em>", short: "Two learners", aAt: 1.6 };
  s1.bAt = s1.aAt + dA + 0.9; s1.dur = s1.bAt + dB + 3.4;
  s1.caps = [[0, `The tutor asks two learners to say the same sentence: “${D.demo.sentence}”`], [s1.aAt, "Learner one."], [s1.bAt, "Learner two. The same sentence."],
    [s1.bAt + dB + 0.15, `Learner one took ${f1(dA)} s. Learner two took ${f1(dB)} s${lg ? `, with a ${f1(lg)} s silence ${lastGap ? "before the last word" : "inside the sentence"}` : ""}.`]];
  sc.push(s1);
  // 2
  const atLeast = B.word_perfect && A.wrong.length > 0;
  const s2 = { key: "reads", title: "What the tutor <em>reads.</em>", short: "What it reads", dur: 9.2, flyAt: 1.0 };
  s2.caps = [[0, "A voice tutor's language model gets only the transcript: the words, not the time between them."],
    [3.6, atLeast ? `Going by the words, learner two did at least as well: every word right. Learner one has ${word(A.wrong.length)} word${A.wrong.length > 1 ? "s" : ""} wrong (${wrongPairs.join(", ")}).`
      : "Going by the words, the two attempts look alike."]];
  sc.push(s2);
  // 3
  const s3 = { key: "hears", title: "What the listener <em>hears.</em>", short: "What it hears", dur: 11.2, barsAt: 1.0, dotAt: 4.2, decAt: 7.0 };
  s3.caps = [[0, `The listener answers ${word(6)} questions about how each turn sounded.`],
    [s3.dotAt - 0.6, `${cap1(word(IN_SCORE.length))} of the answers make the struggle score. At or over the line, the tutor eases off.`],
    [s3.decAt, `Learner one: carry on. Learner two: ease off, ${KIND[B.help] || ""}. ${cap1(word(nE))} experts scored their fluency ${f1(A.experts_mean)} and ${f1(B.experts_mean)} out of 10.`]];
  sc.push(s3);
  // 4
  if (R) {
    const s4 = { key: "says", title: "What the tutor <em>says next.</em>", short: "What it says", wAt: 1.8 };
    s4.withAt = s4.wAt + R.without.dur + 0.9; s4.dur = s4.withAt + R.with.dur + 1.7;
    s4.caps = [[0, `The tutor answers learner two. Same tutor, same transcript: “${R.transcript}”`], [s4.wAt, "Without the listener, the tutor has only the words."],
      [s4.withAt, `With the listener, it also gets one line telling it to ease off, and its voice slows to ${R.with.speed}x.`],
      [s4.withAt + R.with.dur + 0.2, `Both replies were recorded from the live pipeline on ${R.recorded_on}. Nothing in them was written by hand.`]];
    sc.push(s4);
  }
  // 5
  if (P) {
    const s5 = { key: "many", title: "Not <em>one clip.</em>", short: "Not one clip", dur: 8.6, barsAt: 2.2 };
    s5.caps = [[0, `${n0(P.word_perfect)} held-out turns came back from speech recognition word for word right. The experts said ${n0(P.need_easing)} of those learners needed easing.`],
      [s5.barsAt, `The listener's rule caught ${n0(P.rule.caught)} of them. A pauses-and-speed model caught ${n0(P.timing_rule.caught)}. A tutor going by the words: ${n0(P.words_only_caught)}.`],
      [5.6, "The edge over pauses and speed is small. The Agreement view shows every number, including where it does not hold."]];
    sc.push(s5);
  }
  let t = 0;
  for (const s of sc) { s.start = t; t += s.dur; }
  const cues = [{ src: A.audio, at: s1.start + s1.aAt, dur: dA, wit: "w-a" }, { src: B.audio, at: s1.start + s1.bAt, dur: dB, wit: "w-b" }];
  const s4 = sc.find((s) => s.key === "says");
  if (s4) cues.push({ src: R.without.audio, at: s4.start + s4.wAt, dur: R.without.dur }, { src: R.with.audio, at: s4.start + s4.withAt, dur: R.with.dur });
  return { scenes: sc, cues, total: t, A, B, R, P };
}

// ---------------------------------------------------------------- markup
function lanesHTML(X) {
  const { A, B } = X, scale = Math.ceil(Math.max(A.wt.dur, B.wt.dur) + 0.3);
  const lane = (L, id, name) => `<div class="lane">
      <div class="ln"><b>${name}</b><span class="num big" data-dur-of="${id}">${f1(L.wt.dur)} s</span></div>
      ${witHTML({ ...L.wt, scale, size: "lg", id, bad: L.wrong })}
      <div class="rd" data-rd="${id}"><span class="k">The tutor reads</span><span class="txt">${L.transcript.split(/\s+/).map((w, i) => `<span class="${L.wrong.includes(i) ? "bad" : ""}">${esc(w)}</span>`).join(" ")}</span>
        ${L.word_perfect ? `<span class="ok">every word right</span>` : `<span class="no">${word(L.wrong.length)} word${L.wrong.length > 1 ? "s" : ""} wrong</span>`}</div>
    </div>`;
  return `<div class="lanes">
    <p class="ask">Tutor: <b>“Please say: ${esc(S.D.demo.sentence)}”</b></p>
    ${lane(A, "w-a", "Learner one")}
    ${lane(B, "w-b", "Learner two")}
    <div class="lanes-axis"><span></span>${axisHTML(scale)}</div>
  </div>`;
}

function hearsHTML(X) {
  const { A, B } = X, T = S.D.summary.T;
  const val = (L, k) => (k === "confident" ? L.answers.confident.score / 4 : k === "pace" ? L.answers.pace.Slow : L.answers[k]);
  const txt = (L, k) => (k === "confident" ? `${f2(L.answers.confident.score)} of 4` : k === "pace" ? `slow ${Math.round(L.answers.pace.Slow * 100)}%` : `yes ${Math.round(L.answers[k] * 100)}%`);
  const label = (k) => (k === "pace" ? "Speaking rate is slow" : QLABEL[k]);
  const rows = ["confident", "hesitant", "struggling", "guessing", "pauses", "pace"].map((k) => `
    <div class="q">${label(k)}${IN_SCORE.includes(k) ? `<span class="ins">score</span>` : ""}</div>
    ${[A, B].map((L) => `<div class="v"><div class="bar"><i style="--v:${val(L, k).toFixed(4)}"></i></div><span class="vn">${txt(L, k)}</span></div>`).join("")}`).join("");
  return `<div class="cmp3" id="cmp3">
    <div class="hd">Question</div><div class="hd">Learner one</div><div class="hd">Learner two</div>
    ${rows}
    <div class="score3"><div class="q">Struggle score <span class="ins">mean of the ${word(IN_SCORE.length)}</span></div>
      <div id="s3track">${track([{ v: 0, ease: A.S >= T, label: "1" }, { v: 0, ease: B.S >= T, label: "2" }], T)}</div></div>
    <div class="dec3" id="dec3"><div></div><div>${chip(A.action, A.help)}<div class="mono xs muted" style="margin-top:6px">score ${f2(A.S)}</div></div><div>${chip(B.action, B.help)}<div class="mono xs muted" style="margin-top:6px">score ${f2(B.S)}</div></div></div>
  </div>`;
}

function saysHTML(X) {
  const { R } = X;
  const spans = (r) => r.text.split(/\s+/).map((w) => `<span>${esc(w)}</span>`).join(" ");
  return `<div class="replies">
    <p class="ctx">Learner two said: <b>“${esc(R.transcript)}”</b></p>
    <div class="rep" data-rep="without"><div class="who"><b>Without the listener</b><span class="num">voice ${R.without.speed}x</span><p class="note">The tutor has the transcript only.</p></div><p class="say">${spans(R.without)}</p></div>
    <div class="rep with" data-rep="with"><div class="who"><b>With the listener</b><span class="num">voice ${R.with.speed}x</span><p class="note">Also told: ease off, ${KIND[X.B.help] || ""}.</p></div><p class="say">${spans(R.with)}</p></div>
    <p class="rec">Recorded from the live pipeline on ${esc(R.recorded_on)}.</p>
  </div>`;
}

function manyHTML(X) {
  const P = X.P, n = P.need_easing;
  const br = (lab, v, cls = "") => `<div class="br ${cls}"><div class="lab"><span>${lab}</span><span class="num">${n0(v)} of ${n0(n)}</span></div><div class="bar"><i style="--v:${(v / n).toFixed(4)}"></i></div></div>`;
  return `<div class="s5" id="s5">
    <div>
      <p class="big"><span class="num">${n0(P.word_perfect)}</span> held-out turns came back from speech recognition word for word right.</p>
      <p class="big">The experts said <span class="num">${n0(n)}</span> of those learners needed easing.</p>
      <p class="honest">The edge over pauses and speed is small. The Agreement view shows every number.</p>
    </div>
    <div>
      <div class="bars">
        ${br("The listener's rule caught", P.rule.caught, "l")}
        ${br("A pauses-and-speed model caught", P.timing_rule.caught)}
        ${br("A tutor going by the words caught", P.words_only_caught)}
      </div>
      <p class="mono xs muted" style="margin-top:10px">Needless ease-offs among the ${n0(P.fine)} who were fine: listener's rule ${n0(P.rule.needless)}, pauses and speed ${n0(P.timing_rule.needless)}.</p>
      <nav class="doors" aria-label="Go further"><a href="#upload">Upload &amp; ask</a><a href="#queue">Decision queue</a><a href="#agreement">Agreement view</a></nav>
    </div>
  </div>`;
}

function stageHTML(X) {
  const secs = Math.round(X.total);
  return `<section class="stage" id="stage" tabindex="-1" aria-roledescription="demo" aria-label="Demo, ${secs} seconds">
    <div class="st-top"><span class="sn" id="sn">1 / ${X.scenes.length}</span><h2 id="st-title">${X.scenes[0].title}</h2></div>
    <div class="st-body">
      <div class="pane show" data-pane="lanes">${lanesHTML(X)}</div>
      <div class="pane" data-pane="hears">${hearsHTML(X)}</div>
      ${X.R ? `<div class="pane" data-pane="says">${saysHTML(X)}</div>` : ""}
      ${X.P ? `<div class="pane" data-pane="many">${manyHTML(X)}</div>` : ""}
    </div>
    <p class="caption" id="cap" aria-live="polite"><span class="cs">Caption</span><span id="cap-t">${esc(X.scenes[0].caps[0][1])}</span></p>
    <div class="st-ctl">
      <button type="button" class="pp" id="pp" aria-label="Play the demo">${ICON.play}</button>
      <div class="dots" role="group" aria-label="Scenes">${X.scenes.map((s, i) => `<button type="button" data-scene="${i}" aria-label="Scene ${i + 1}: ${esc(s.title.replace(/<[^>]+>/g, ""))}"><i></i><span>${i + 1} ${esc(s.short)}</span></button>`).join("")}</div>
      <span class="cd" id="cd" aria-label="Time left">${fmt(X.total)}</span>
      <button type="button" class="rp" id="rp" aria-label="Replay from the start">${ICON.replay.replace("<svg", '<svg width="14" height="14" fill="currentColor"')}<span>Replay</span></button>
    </div>
    <div class="poster" id="poster">
      <button type="button" class="bigplay" id="bigplay"><span class="pc">${ICON.play}</span>Play the demo <span class="t">· ${secs} s</span></button>
      <p class="pn">Real clips, real answers. Sound on if you can; the captions carry it if not.</p>
    </div>
  </section>`;
}
const fmt = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

// ---------------------------------------------------------------- the engine
class Engine {
  constructor(X, root) {
    this.X = X; this.root = root; this.t = 0; this.playing = false; this.started = false; this.raf = 0; this.flown = false;
    this.audio = X.cues.map((c) => { const a = new Audio(); a.preload = "auto"; a.src = c.src; return a; });
    this.paneOf = { two: "lanes", reads: "lanes", hears: "hears", says: "says", many: "many" };
    this.capShown = "";
    this.frame = this.frame.bind(this);
    this.raf = requestAnimationFrame(this.frame);
  }
  sceneAt(t) { const s = this.X.scenes; for (let i = s.length - 1; i >= 0; i--) if (t >= s[i].start) return i; return 0; }
  play() {
    if (this.t >= this.X.total - 0.05) this.seek(0);
    this.started = true; this.playing = true; this.last = performance.now();
    this.root.classList.add("started");
    this.ctl();
  }
  pause() { this.playing = false; this.audio.forEach((a) => a.pause()); this.ctl(); }
  toggle() { this.playing ? this.pause() : this.play(); }
  seek(t) {
    this.t = Math.max(0, Math.min(this.X.total, t)); this.flown = this.t > this.X.scenes[1].start + this.X.scenes[1].flyAt;
    this.audio.forEach((a) => a.pause());
    $$(".flyer", this.root).forEach((f) => f.remove());
  }
  jump(i) { this.seek(this.X.scenes[i].start); if (!this.playing) this.play(); }
  ctl() {
    const pp = $("#pp", this.root), end = this.t >= this.X.total - 0.05 && !this.playing && this.started;
    pp.innerHTML = this.playing ? ICON.pause : end ? ICON.replay : ICON.play;
    pp.setAttribute("aria-label", this.playing ? "Pause the demo" : end ? "Play the demo again" : "Play the demo");
  }
  stop() { cancelAnimationFrame(this.raf); this.audio.forEach((a) => { a.pause(); a.src = ""; }); }
  frame(now) {
    if (this.playing) {
      this.t += Math.min(0.1, (now - this.last) / 1000); this.last = now;
      if (this.t >= this.X.total) { this.t = this.X.total; this.pause(); }
    }
    this.draw();
    this.sync();
    this.raf = requestAnimationFrame(this.frame);
  }
  sync() {
    this.X.cues.forEach((c, i) => {
      const a = this.audio[i], local = this.t - c.at, inside = this.playing && local >= 0 && local < c.dur;
      if (inside) {
        if (a.paused) { try { a.currentTime = Math.max(0, local); } catch { /* not loaded yet */ } a.play().catch(() => {}); }
        else if (Math.abs(a.currentTime - local) > 0.3) { try { a.currentTime = local; } catch { /* seeking */ } }
      } else if (!a.paused) a.pause();
    });
  }
  draw() {
    const X = this.X, t = this.t, i = this.sceneAt(t), s = X.scenes[i], L = t - s.start, root = this.root;
    if (this.drawnScene !== i) {
      this.drawnScene = i;
      $("#st-title", root).innerHTML = s.title;
      $("#sn", root).textContent = `${i + 1} / ${X.scenes.length}`;
      const pane = this.paneOf[s.key];
      $$(".pane", root).forEach((p) => p.classList.toggle("show", p.dataset.pane === pane));
      $$("[data-scene]", root).forEach((b, j) => { if (j === i) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current"); });
    }
    $$("[data-scene]", root).forEach((b, j) => { const sj = X.scenes[j]; b.style.setProperty("--f", Math.max(0, Math.min(1, (t - sj.start) / sj.dur)).toFixed(3)); });
    const cd = $("#cd", root), left = fmt(X.total - t);
    if (cd.textContent !== left) cd.textContent = left;
    let cap = s.caps[0][1];
    for (const [at, txt] of s.caps) if (L >= at - 1e-6) cap = txt;
    if (cap !== this.capShown) { this.capShown = cap; $("#cap-t", root).textContent = cap; }
    // scenes 1 and 2: the lanes
    const s1 = X.scenes[0], wa = $("#w-a", root), wb = $("#w-b", root);
    if (i === 0) {
      const la = t - s1.aAt, lb = t - s1.bAt;
      setWit(wa, this.started ? (la >= 0 ? la : -1) : -1); witPlaying(wa, this.playing && la >= 0 && la < X.A.wt.dur);
      setWit(wb, this.started ? (lb >= 0 ? lb : -1) : -1); witPlaying(wb, this.playing && lb >= 0 && lb < X.B.wt.dur);
    } else if (i === 1) { setWit(wa, 99); setWit(wb, 99); witPlaying(wa, false); witPlaying(wb, false); }
    const s2 = X.scenes[1], show2 = i === 1 && (L >= s2.flyAt + (reduced() ? 0 : 0.9));
    $$("[data-rd]", root).forEach((r) => r.classList.toggle("show", show2));
    if (i === 1 && this.playing && !this.flown && L >= s2.flyAt) { this.flown = true; if (!reduced()) this.fly(); }
    if (i !== 1) $$(".flyer", root).forEach((f) => f.remove());
    // scene 3
    const s3 = X.scenes.find((x) => x.key === "hears"), c3 = $("#cmp3", root);
    if (c3) {
      const L3 = t - s3.start, on = i === X.scenes.indexOf(s3);
      c3.classList.toggle("go", on && L3 >= s3.barsAt);
      const dots = $$("#s3track .dot", root), T = S.D.summary.T, show = on && L3 >= s3.dotAt;
      [X.A, X.B].forEach((Ln, j) => { const want = `${Math.min(1, show ? Ln.S : 0) * 100}%`; if (dots[j] && dots[j].style.left !== want) dots[j].style.left = want; dots[j] && dots[j].classList.toggle("e", show && Ln.S >= T); });
      $("#dec3", root).classList.toggle("go", on && L3 >= s3.decAt);
    }
    // scene 4
    const s4 = X.scenes.find((x) => x.key === "says");
    if (s4) {
      const L4 = t - s4.start;
      this.lightReply("without", i === X.scenes.indexOf(s4) ? L4 - s4.wAt : (t > s4.start ? 99 : -1));
      this.lightReply("with", i === X.scenes.indexOf(s4) ? L4 - s4.withAt : (t > s4.start ? 99 : -1));
    }
    // scene 5
    const s5 = X.scenes.find((x) => x.key === "many");
    if (s5) $("#s5", root).classList.toggle("go", i === X.scenes.indexOf(s5) && t - s5.start >= s5.barsAt);
  }
  lightReply(k, lt) {
    const r = this.X.R[k], el = $(`[data-rep="${k}"] .say`, this.root);
    if (!el) return;
    const spans = el.children, w = r.words || [], n = spans.length;
    for (let j = 0; j < n; j++) {
      const src = w.length === n ? w[j] : w[Math.floor((j * w.length) / n)];
      const st = src ? src[1] : (j / n) * r.dur;
      spans[j].classList.toggle("on", lt >= st);
    }
  }
  // Scene 2: the words leave their places in time and close up into one line of text.
  fly() {
    const root = this.root, box = root.getBoundingClientRect();
    ["w-a", "w-b"].forEach((id) => {
      const from = $$(`#${id} .ww`, root), to = $$(`[data-rd="${id}"] .txt span`, root);
      from.forEach((f, j) => {
        const tgt = to[j]; if (!tgt) return;
        const a = f.getBoundingClientRect(), b = tgt.getBoundingClientRect();
        const el = document.createElement("span");
        el.className = "flyer"; el.textContent = f.textContent;
        el.style.left = `${a.left - box.left}px`; el.style.top = `${a.top - box.top}px`;
        root.appendChild(el);
        requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transform = `translate(${b.left - a.left}px, ${b.top - a.top - 4}px)`; }));
        setTimeout(() => el.remove(), 1000);
      });
    });
  }
}

// ---------------------------------------------------------------- the page
export function renderStart(main) {
  const D = S.D, s = D.summary, h = s.heldout, X = script(D);
  const per1000 = s.cost_median_usd * 1000;
  const tb = h.tables || {};
  main.innerHTML = `<div class="page">
    <div class="intro-line">
      <h1>A tutor reads the learner's words. <em>The listener hears how they were said.</em></h1>
      <p>Tutor Listener sits beside speech recognition in a voice tutor and tells it, after every learner turn, to carry on or ease off.</p>
    </div>
    ${stageHTML(X)}
    <div class="proof" aria-label="In numbers">
      <div><p class="pv">${f2(s.latency_median_s)}<small> s</small></p><p class="pl">median listener response over ${n0(h.n)} held-out clips</p></div>
      <div><p class="pv">$${per1000.toFixed(2)}</p><p class="pl">listener cost per 1,000 learner turns, at the median clip</p></div>
      ${tb.rule ? `<div><p class="pv ease">${n0(tb.rule.caught)}<small> of ${n0(h.n_need)}</small></p><p class="pl">learners the experts said needed easing, caught by the listener's rule (${n0(tb.rule.needless)} needless ease-offs)</p></div>
      <div><p class="pv">${n0(tb.timing_rule.caught)}<small> of ${n0(h.n_need)}</small></p><p class="pl">caught by a pauses-and-speed model on the same clips (${n0(tb.timing_rule.needless)} needless)</p></div>` : ""}
    </div>
    <div class="stack">
      <h3 class="k">Where it sits in a tutor's stack</h3>
      <div class="flow" role="img" aria-label="Learner audio goes to speech recognition and the listener side by side; the rule reads the listener's answers; one line goes to the tutor's language model.">
        <div class="n">Learner audio<small>one turn</small></div><div class="ar"></div>
        <div class="par"><div class="n">Speech recognition<small>the words</small></div><div class="n hl">Listener<small>six answers · ${f2(s.latency_median_s)} s median</small></div></div><div class="ar"></div>
        <div class="n">Rule<small>struggle score against the line</small></div><div class="ar"></div>
        <div class="n">Tutor's language model<small>gets one line, or nothing</small></div>
      </div>
    </div>
  </div>`;
  if (E) E.stop();
  const root = $("#stage");
  mountWit(root);
  E = new Engine(X, root);
  $("#bigplay").onclick = () => { E.play(); $("#pp").focus(); };
  $("#pp").onclick = () => E.toggle();
  $("#rp").onclick = () => { E.seek(0); E.play(); };
  root.querySelectorAll("[data-scene]").forEach((b) => (b.onclick = () => E.jump(+b.dataset.scene)));
  root.onkeydown = (e) => {
    if (e.target.closest("a")) return;
    const i = E.sceneAt(E.t);
    if (e.key === " " && !e.target.closest("button")) { e.preventDefault(); E.toggle(); }
    if (e.key === "ArrowRight") { e.preventDefault(); E.jump(Math.min(X.scenes.length - 1, i + 1)); }
    if (e.key === "ArrowLeft") { e.preventDefault(); E.jump(Math.max(0, i - 1)); }
  };
  stopAudio();
}
export function leaveStart() { if (E) { E.stop(); E = null; } }
document.addEventListener("visibilitychange", () => { if (document.hidden && E && E.playing) E.pause(); });
