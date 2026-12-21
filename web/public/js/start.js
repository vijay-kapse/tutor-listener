// Start: the stage. A 60-second demo on real data that plays in the page: one sentence, two learners, drawn as words
// in time; what the tutor reads; what the listener hears; what the tutor says next; and that it is not one clip.
// The timeline is a clock; every scene is drawn as a function of that clock, so pause, jump and replay are exact.
// Audio follows the clock. Captions carry everything, so it reads muted.
import { valueHTML, mountValue } from "./value.js";
import { S, $, $$, esc, f1, f2, n0, chip, track, KIND, QLABEL, IN_SCORE, reduced, stopAudio } from "./ui.js";
import { witHTML, axisHTML, mountWit, setWit, witPlaying, gapsOf, longestGap, GAP_LABEL } from "./wit.js";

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
// A learner's clip shown from just before the first word to just after the last, so the two line up at their first
// word. "speak" is the honest length: first word start to last word end.
const LEAD = 0.3;
function trim(L) {
  const w = L.wt.words, per = L.wt.peaks.length / L.wt.dur;
  if (!w || !w.length) return { ...L.wt, off: 0, speak: L.wt.dur };
  const o = Math.max(0, w[0][1] - LEAD), e = Math.min(L.wt.dur, w[w.length - 1][2] + LEAD);
  return { dur: +(e - o).toFixed(3), peaks: L.wt.peaks.slice(Math.floor(o * per), Math.ceil(e * per)), off: o,
    words: w.map((x) => [x[0], +(x[1] - o).toFixed(2), +(x[2] - o).toFixed(2)]), speak: w[w.length - 1][2] - w[0][1] };
}
// Is the waveform flat inside [a, b] (no sound but the floor)? Then it is a silence; else a gap between words.
function flatIn(T, a, b) {
  const per = T.peaks.length / T.dur, p = T.peaks.slice(Math.ceil((a + 0.05) * per), Math.floor((b - 0.05) * per));
  return p.length > 0 && Math.max(...p) < 18;
}
const span = (w) => (w && w.length ? w[w.length - 1][2] - w[0][1] : 0);
const nWords = (t) => (String(t).match(/[A-Za-z0-9']+/g) || []).length;
export const counts = (r) => { const n = nWords(r.text), d = span(r.words) || r.dur; return { n, d, wpm: Math.round((n / d) * 60) }; };

function script(D) {
  const [A, B] = D.demo.learners, R = D.demo.replies, P = D.summary.perfect;
  const TA = trim(A), TB = trim(B);
  const dA = TA.dur, dB = TB.dur;
  const gB = gapsOf(TB.words), lg = longestGap(TB.words);
  const lgAt = gB.findIndex((g) => g[2] === lg), G = gB[lgAt];
  const lastGap = G && lgAt === gB.length - 1 && Math.abs(G[1] - TB.words[TB.words.length - 1][1]) < 1e-6;
  const gapWord = G && flatIn(TB, G[0], G[1]) ? "silence" : "gap between words";
  const scriptWords = D.demo.sentence.replace(/[.?!]$/, "").split(/\s+/);
  const aWords = A.transcript.replace(/[.?!]$/, "").split(/\s+/);
  const wrongPairs = A.wrong.map((i) => (aWords.length === scriptWords.length ? `“${aWords[i]}” for “${scriptWords[i]}”` : `“${aWords[i]}”`));
  const nE = A.experts.length;
  const sc = [];
  // 1
  const s1 = { key: "two", title: "One sentence, <em>two learners.</em>", short: "Two learners", aAt: 0.7 };
  s1.bAt = s1.aAt + dA + 0.3; s1.dur = s1.bAt + dB + 1.6;
  s1.caps = [[0, `The tutor asks two learners to say the same sentence: “${D.demo.sentence}”`],
    [s1.bAt + dB, `Learner one spoke for ${f1(TA.speak)} s. Learner two took ${f1(TB.speak)} s${lg ? `, with a ${f1(lg)} s ${gapWord} ${lastGap ? "before the last word" : "inside the sentence"}` : ""}.`]];
  sc.push(s1);
  // 2
  const atLeast = B.word_perfect && A.wrong.length > 0;
  const s2 = { key: "reads", title: "What the tutor <em>reads.</em>", short: "What it reads", dur: 8.4, flyAt: 0.8 };
  s2.caps = [[0, "A voice tutor's language model gets only the transcript: the words, not the time between them."],
    [3.4, atLeast ? `Going by the words, learner two did at least as well: every word right. Learner one has ${word(A.wrong.length)} word${A.wrong.length > 1 ? "s" : ""} wrong (${wrongPairs.join(", ")}).`
      : "Going by the words, the two attempts look alike."]];
  sc.push(s2);
  // 3
  const s3 = { key: "hears", title: "What the listener <em>hears.</em>", short: "What it hears", dur: 10.6, barsAt: 0.8, dotAt: 3.8, decAt: 6.4 };
  s3.caps = [[0, `The listener answers ${word(6)} questions about how each turn sounded.`],
    [s3.dotAt - 0.6, `${cap1(word(IN_SCORE.length))} of the answers make the struggle score. At or over the line, the tutor eases off.`],
    [s3.decAt, `Learner one: carry on. Learner two: ease off, ${KIND[B.help] || ""}. ${cap1(word(nE))} experts scored their fluency ${f1(A.experts_mean)} and ${f1(B.experts_mean)} out of 10.`]];
  sc.push(s3);
  // 4
  if (R) {
    const cw = counts(R.without), cv = counts(R.with);
    const s4 = { key: "says", title: "What the tutor <em>says next.</em>", short: "What it says", wAt: 1.6 };
    s4.withAt = s4.wAt + R.without.dur + 0.7; s4.dur = s4.withAt + R.with.dur + 3.2;
    s4.caps = [[0, `Learner two said every word right. Same tutor, same transcript.`],
      [s4.wAt, "Without the listener, the tutor has only the words, so it moves on to a new, longer sentence."],
      [s4.withAt, `With the listener, it is also told to ease off: it stays on the same sentence, gives the first part only, and its voice slows to ${R.with.speed}x.`],
      [s4.withAt + R.with.dur + 0.1, `${cw.n} words at ${cw.wpm} a minute, against ${cv.n} at ${cv.wpm}. Both recorded from the live pipeline on ${R.recorded_on}; nothing written by hand.`]];
    sc.push(s4);
  }
  // 5
  if (P) {
    const s5 = { key: "many", title: "Not <em>one clip.</em>", short: "Not one clip", dur: 9.4, barsAt: 2.4 };
    s5.caps = [[0, `Of ${n0(P.heldout_turns)} held-out turns, ${n0(P.word_perfect)} came back word for word right. The experts said ${n0(P.need_easing)} of those learners needed easing, so the words alone gave a tutor nothing to go on.`],
      [s5.barsAt, `The listener's rule caught ${n0(P.rule.caught)} of the ${n0(P.need_easing)}; a pauses-and-speed model caught ${n0(P.timing_rule.caught)}.`],
      [5.8, "The edge over pauses and speed is small. The Agreement view shows every number, including where it does not hold."]];
    sc.push(s5);
  }
  let t = 0;
  for (const s of sc) { s.start = t; t += s.dur; }
  const cues = [{ src: A.audio, at: s1.start + s1.aAt, dur: dA, off: TA.off, wit: "w-a" }, { src: B.audio, at: s1.start + s1.bAt, dur: dB, off: TB.off, wit: "w-b" }];
  const s4 = sc.find((s) => s.key === "says");
  if (s4) cues.push({ src: R.without.audio, at: s4.start + s4.wAt, dur: R.without.dur, off: 0 }, { src: R.with.audio, at: s4.start + s4.withAt, dur: R.with.dur, off: 0 });
  return { scenes: sc, cues, total: t, A, B, R, P, TA, TB };
}

// ---------------------------------------------------------------- markup
function lanesHTML(X) {
  const { A, B, TA, TB } = X, scale = Math.ceil(Math.max(TA.dur, TB.dur));
  const lane = (L, T, id, name) => `<div class="lane">
      <div class="ln"><b>${name}</b><span class="num big">${f1(T.speak)} s</span><span class="num">speaking</span></div>
      ${witHTML({ ...T, scale, size: "lg", id, bad: L.wrong })}
      <div class="rd" data-rd="${id}"><span class="k">The tutor reads</span><span class="txt">${L.transcript.split(/\s+/).map((w, i) => `<span class="${L.wrong.includes(i) ? "bad" : ""}">${esc(w)}</span>`).join(" ")}</span>
        ${L.word_perfect ? `<span class="ok">every word right</span>` : `<span class="no">${word(L.wrong.length)} word${L.wrong.length > 1 ? "s" : ""} wrong</span>`}</div>
    </div>`;
  return `<div class="lanes">
    <p class="ask">Tutor: <b>“Please say: ${esc(S.D.demo.sentence)}”</b></p>
    ${lane(A, TA, "w-a", "Learner one")}
    ${lane(B, TB, "w-b", "Learner two")}
    <div class="lanes-axis"><span></span>${axisHTML(scale)}</div>
  </div>`;
}

function hearsHTML(X) {
  const { A, B } = X, T = S.D.summary.T;
  const val = (L, k) => (k === "confident" ? L.answers.confident.score / 4 : k === "pace" ? L.answers.pace.Slow : L.answers[k]);
  const txt = (L, k) => (k === "confident" ? `${f2(L.answers.confident.score)} of 4` : k === "pace" ? `slow ${Math.round(L.answers.pace.Slow * 100)}%` : `yes ${Math.round(L.answers[k] * 100)}%`);
  const label = (k) => (k === "pace" ? "Speaking rate is slow" : QLABEL[k]);
  // a gap drawn on screen that the pauses answer did not hear: said, not hidden
  const missed = (L, k) => { const g = longestGap((L.wt && L.wt.words) || []); return k === "pauses" && L.answers.pauses < 0.5 && g >= GAP_LABEL ? `<span class="missed">missed the ${f1(g)} s gap; not part of the score</span>` : ""; };
  const rows = ["confident", "hesitant", "struggling", "guessing", "pauses", "pace"].map((k) => `
    <div class="q">${label(k)}${IN_SCORE.includes(k) ? `<span class="ins">score</span>` : ""}</div>
    ${[A, B].map((L) => `<div class="v"><div class="bar"><i style="--v:${val(L, k).toFixed(4)}"></i></div><span class="vn">${txt(L, k)}</span>${missed(L, k)}</div>`).join("")}`).join("");
  return `<div class="cmp3" id="cmp3">
    <div class="hd">Question</div><div class="hd">Learner one</div><div class="hd">Learner two</div>
    ${rows}
    <div class="score3"><div class="q">Struggle score <span class="ins">mean of the ${word(IN_SCORE.length)}</span></div>
      <div id="s3track">${track([{ v: 0, ease: A.S >= T, label: "1" }, { v: 0, ease: B.S >= T, label: "2" }], T)}</div></div>
    <div class="dec3" id="dec3"><div></div><div>${chip(A.action, A.help)}<div class="mono xs muted" style="margin-top:6px">score ${f2(A.S)}</div></div><div>${chip(B.action, B.help)}<div class="mono xs muted" style="margin-top:6px">score ${f2(B.S)}</div></div></div>
  </div>`;
}

function saysHTML(X) {
  const { R } = X, scale = Math.ceil(Math.max(R.without.dur, R.with.dur));
  const rep = (k, name, note) => { const r = R[k], c = counts(r); return `<div class="rep${k === "with" ? " with" : ""}" data-rep="${k}">
      <div class="who"><b>${name}</b><p class="note">${note}</p></div>
      <div class="rbody"><p class="say">${esc(r.text)}</p>
        ${witHTML({ peaks: r.peaks, dur: r.dur, words: r.words || [], scale, size: "md", id: `w-${k}`, labels: false })}
        <p class="rcount"><b>${c.n}</b> words · <b>${f1(c.d)}</b> s · <b>${c.wpm}</b> words a minute · voice ${r.speed}x</p></div></div>`; };
  return `<div class="replies">
    ${rep("without", "Without the listener", "Has the transcript only.")}
    ${rep("with", "With the listener", `Also told: ease off, ${KIND[X.B.help] || ""}.`)}
    <p class="rec">Recorded from the live pipeline on ${esc(R.recorded_on)}.</p>
  </div>`;
}

function manyHTML(X) {
  const P = X.P, n = P.need_easing;
  const br = (lab, v, nd, cls = "") => `<div class="br ${cls}"><div class="lab"><span>${lab}</span><span class="num">${n0(v)} of ${n0(n)}</span></div><div class="bar"><i style="--v:${(v / n).toFixed(4)}"></i></div><p class="nd">${n0(nd)} needless ease-offs among the ${n0(P.fine)} who were fine</p></div>`;
  return `<div class="s5" id="s5">
    <div>
      <p class="big">Of <span class="num">${n0(P.heldout_turns)}</span> held-out turns, <span class="num">${n0(P.word_perfect)}</span> came back word for word right.</p>
      <p class="big">The experts said <span class="num">${n0(n)}</span> of those learners needed easing. The words were right on all ${n0(n)}, so the words alone give a tutor nothing to go on.</p>
    </div>
    <div>
      <div class="bars">
        ${br("The listener's rule caught", P.rule.caught, P.rule.needless, "l")}
        ${br("A pauses-and-speed model caught", P.timing_rule.caught, P.timing_rule.needless)}
      </div>
      <p class="honest">The edge over pauses and speed is small.</p>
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
    <div class="endrow" id="endrow"><p>That is the demo. See it on your own clip, on ${n0(S.D.queue.length)} learners, or against my labels.</p>
      <nav class="doors" aria-label="Go further"><a href="#upload">Upload &amp; ask</a><a href="#queue">Decision queue</a><a href="#agreement">Agreement view</a></nav>
      <button type="button" class="rp2" id="rp2">${ICON.replay.replace("<svg", '<svg width="14" height="14" fill="currentColor"')}Replay</button></div>
    <div class="poster" id="poster">
      <button type="button" class="bigplay" id="bigplay"><span class="pc">${ICON.play}</span>Play the demo <span class="t">· ${secs} s</span></button>
      <p class="pn">Real clips, real answers. Sound on if you can; the captions carry it if not.</p>
    </div>
    <div class="st-ctl">
      <button type="button" class="pp" id="pp" aria-label="Play the demo">${ICON.play}</button>
      <div class="dots" role="group" aria-label="Scenes">${X.scenes.map((s, i) => `<button type="button" data-scene="${i}" aria-label="Scene ${i + 1}: ${esc(s.title.replace(/<[^>]+>/g, ""))}"><i></i><span>${i + 1} ${esc(s.short)}</span></button>`).join("")}</div>
      <span class="cd" id="cd" aria-label="Time left">${fmt(X.total)}</span>
      <button type="button" class="rp" id="rp" aria-label="Replay from the start">${ICON.replay.replace("<svg", '<svg width="14" height="14" fill="currentColor"')}<span>Replay</span></button>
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
    this.ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => this.fit()) : null;
    if (this.ro) $$(".pane", root).forEach((p) => this.ro.observe(p));
  }
  // The stage body takes the height of the scene on show, so no scene leaves half the stage empty.
  fit() {
    const body = $(".st-body", this.root), p = $(".pane.show", this.root);
    if (body && p) body.style.height = `${p.scrollHeight}px`;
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
  stop() { cancelAnimationFrame(this.raf); if (this.ro) this.ro.disconnect(); this.audio.forEach((a) => { a.pause(); a.src = ""; }); }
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
      const a = this.audio[i], local = this.t - c.at, inside = this.playing && local >= 0 && local < c.dur, want = local + (c.off || 0);
      if (inside) {
        if (a.paused) { try { a.currentTime = Math.max(0, want); } catch { /* not loaded yet */ } a.play().catch(() => {}); }
        else if (Math.abs(a.currentTime - want) > 0.3) { try { a.currentTime = want; } catch { /* seeking */ } }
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
      this.fit();
      $$("[data-scene]", root).forEach((b, j) => { if (j === i) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current"); });
    }
    $$("[data-scene]", root).forEach((b, j) => { const sj = X.scenes[j]; b.style.setProperty("--f", Math.max(0, Math.min(1, (t - sj.start) / sj.dur)).toFixed(3)); });
    root.classList.toggle("ended", this.started && !this.playing && t >= X.total - 0.05);
    const cd = $("#cd", root), left = fmt(X.total - t);
    if (cd.textContent !== left) cd.textContent = left;
    let cap = s.caps[0][1];
    for (const [at, txt] of s.caps) if (L >= at - 1e-6) cap = txt;
    if (cap !== this.capShown) { this.capShown = cap; $("#cap-t", root).textContent = cap; }
    // scenes 1 and 2: the lanes
    const s1 = X.scenes[0], wa = $("#w-a", root), wb = $("#w-b", root);
    if (i === 0) {
      const la = t - s1.aAt, lb = t - s1.bAt;
      setWit(wa, this.started ? (la >= 0 ? la : -1) : -1); witPlaying(wa, this.playing && la >= 0 && la < X.TA.dur);
      setWit(wb, this.started ? (lb >= 0 ? lb : -1) : -1); witPlaying(wb, this.playing && lb >= 0 && lb < X.TB.dur);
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
      const L4 = t - s4.start, on4 = i === X.scenes.indexOf(s4);
      for (const [k, at, d] of [["without", s4.wAt, X.R.without.dur], ["with", s4.withAt, X.R.with.dur]]) {
        const w = $(`#w-${k}`, root), lt = on4 ? L4 - at : t > s4.start ? 99 : -1;
        setWit(w, lt); witPlaying(w, this.playing && lt >= 0 && lt < d);
        const rp = $(`[data-rep="${k}"]`, root); if (rp) rp.classList.toggle("lit", lt >= 0);
      }
    }
    // scene 5
    const s5 = X.scenes.find((x) => x.key === "many");
    if (s5) $("#s5", root).classList.toggle("go", i === X.scenes.indexOf(s5) && t - s5.start >= s5.barsAt);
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
  const per1000 = s.cost_mean_usd * 1000, tb = h.tables || {}, k = 10000 / h.n;
  const r10 = (v) => n0(Math.round(v / 10) * 10);
  main.innerHTML = `<div class="page">
    <div class="intro-line">
      <h1>A tutor reads the learner's words. <em>The listener hears how they were said.</em></h1>
      <p><b>Built for the head of product for speaking practice at a language app.</b> Tutor Listener sits beside speech recognition in a voice tutor and tells it, after every learner turn, to carry on or ease off.</p>
    </div>
    ${stageHTML(X)}
    <figure class="harness">
      <figcaption class="k">How it would run in production <span>(a sketch; the app's rule uses the voice only)</span></figcaption>
      <div class="hx">
        <section class="hs"><h4><i>1</i>Trigger</h4><p>End of a learner turn longer than 2 seconds.</p><p class="hm">To save cost: only when the words look fine, or on a second try.</p></section>
        <div class="ar" aria-hidden="true"></div>
        <section class="hs wide"><h4><i>2</i>Combine</h4>
          <div class="hpar"><div class="n">Speech recognition<small>the words</small></div><div class="n hl">Listener<small>six answers · ${f2(s.latency_median_s)} s median</small></div></div>
          <p class="hm">Both hear the learner audio at the same time. Then the rule:</p>
          <ol class="hrule"><li>Words wrong: correct the words, whatever the voice says.</li><li>Words right and struggle score at or above the line for this learner's level: ease off (slow down, or simpler words and a hint).</li><li>Second try at the same item: hint anyway.</li><li>Otherwise: carry on.</li></ol>
        </section>
        <div class="ar" aria-hidden="true"></div>
        <section class="hs"><h4><i>3</i>Act</h4><p>The tutor's language model gets one line before its next reply.</p><p class="hm">Nothing is shown to the learner. Learning designers review a weekly sample in the Decision queue.</p></section>
        <div class="ar" aria-hidden="true"></div>
        <section class="hs"><h4><i>4</i>Watch</h4><ul class="hw"><li>Response time (carry on without it after 600 ms).</li><li>Cost per lesson.</li><li>Ease-off rate by level and device, weekly.</li><li>The same 200 clips re-scored every day, because the model has no version pin.</li></ul></section>
      </div>
    </figure>
    <div class="proof" aria-label="In numbers">
      ${tb.rule ? `<div class="lead"><p class="pk">Per 10,000 learner turns</p><p class="pbig">About <b>${r10((tb.rule.caught - tb.timing_rule.caught) * k)}</b> more learners who needed easing caught than a pauses-and-speed model, and about <b>${r10((tb.rule.needless - tb.timing_rule.needless) * k)}</b> more needless ease-offs, for about <b>$${(s.cost_mean_usd * 10000).toFixed(2)}</b> in listener calls.</p>
        <p class="pl">From ${n0(h.n)} held-out turns: the rule caught ${n0(tb.rule.caught)} of the ${n0(h.n_need)} who needed easing (${n0(tb.rule.needless)} needless), pauses and speed ${n0(tb.timing_rule.caught)} (${n0(tb.timing_rule.needless)} needless).</p></div>` : ""}
      <div><p class="pv">${f2(s.latency_median_s)}<small> s</small></p><p class="pl">median listener response</p></div>
      <div><p class="pv">$${per1000.toFixed(2)}</p><p class="pl">per 1,000 turns averaging about ${f1(s.clip_mean_s)} s</p></div>
    </div>
    ${s.token_fit ? valueHTML(s) : ""}
  </div>`;
  mountValue(s);
  if (E) E.stop();
  const root = $("#stage");
  mountWit(root);
  E = new Engine(X, root);
  $("#bigplay").onclick = () => { E.play(); $("#pp").focus(); };
  $("#pp").onclick = () => E.toggle();
  $("#rp").onclick = () => { E.seek(0); E.play(); };
  $("#rp2").onclick = () => { E.seek(0); E.play(); $("#pp").focus(); };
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
