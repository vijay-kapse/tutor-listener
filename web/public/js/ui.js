// Shared state, formatting and the small building blocks every screen uses.
export const S = { D: null, view: "start" };
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const pct = (p) => `${Math.round(p * 100)}%`;
export const f2 = (v) => (v === null || v === undefined || Number.isNaN(+v) ? "–" : (+v).toFixed(2));
export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// The six questions, in the order they are sent, with plain labels (delivery only).
export const QLABEL = {
  confident: "Sounds sure",
  hesitant: "Sounds hesitant",
  struggling: "Struggling to get the words out",
  guessing: "Sounds unsure, as if guessing",
  pauses: "Long pauses inside the sentence",
  pace: "Speaking rate",
};
export const SCALE = ["Not at all", "2", "3", "4", "Extremely"];
export const T = () => S.D.summary.T;

export function chip(action, kind, size = "") {
  if (!action) return `<span class="chip none ${size}">No decision</span>`;
  if (action === "carry_on") return `<span class="chip carry ${size}">Carry on</span>`;
  return `<span class="chip ease ${size}">Ease off<span class="sep" aria-hidden="true"></span>${kind === "slow_down" ? "slow down" : "simpler words, hint"}</span>`;
}
export const actionWord = (a) => (a === "ease_off" ? "ease off" : "carry on");

// S against the line. Track 0..1; region at and above the line is shaded.
export function gauge(s, t = T(), { size = "", label = true } = {}) {
  const x = Math.max(0, Math.min(1, s)), on = s >= t;
  return `<div class="gauge ${size} ${on ? "on" : ""}" role="img" aria-label="Score ${f2(s)}, line ${f2(t)}: ${on ? "at or above the line" : "below the line"}">
    <div class="track"><div class="zone" style="left:${t * 100}%"></div><div class="line" style="left:${t * 100}%"></div><div class="dot" style="left:${x * 100}%"></div></div>
    ${label ? `<div class="glabel"><span class="gs num">S ${f2(s)}</span><span class="gt muted" style="left:${t * 100}%">line ${f2(t)}</span><span class="ge muted">ease off</span></div>` : ""}
  </div>`;
}

function bar(name, p, strong) {
  return `<div class="brow ${strong ? "strong" : ""}"><span class="bname">${esc(name)}</span><span class="btrack"><i style="width:${Math.max(0, Math.min(1, p)) * 100}%"></i></span><span class="bval num">${pct(p)}</span></div>`;
}
// All six answers, every option. a = API answers ({confident:{score,probabilities}, hesitant:{noul}, ...})
// or the stored shape ({confident:{score, probs?}, hesitant: p, ..., pace:{...}}).
export function answers(a, { questions = null, compact = false } = {}) {
  const yes = (k) => (typeof a[k] === "number" ? a[k] : a[k].noul);
  const conf = a.confident, probs = conf.probs || (conf.probabilities ? [0, 1, 2, 3, 4].map((i) => conf.probabilities[String(i)] ?? 0) : null);
  const pace = a.pace.probabilities || a.pace;
  const q = (k) => (questions && questions[k] ? `<p class="asked">Asked: “${esc(questions[k].instructions)}”</p>` : "");
  const inS = (k) => (["confident", "hesitant", "struggling"].includes(k) ? `<span class="ins" title="Part of the score S">in S</span>` : "");
  const blocks = [];
  blocks.push(`<div class="qa"><div class="qh"><span class="qn">${QLABEL.confident}</span>${inS("confident")}<span class="qm num">mean ${f2(conf.score)} <span class="muted">of 4</span></span></div>${q("confident")}
    ${probs ? `<div class="bars">${probs.map((p, i) => bar(SCALE[i], p, i === probs.indexOf(Math.max(...probs)))).join("")}</div>` : `<div class="bars">${bar("Mean on a 0 to 4 scale", conf.score / 4, true)}</div><p class="asked">The stored answer for this clip keeps the mean only.</p>`}</div>`);
  for (const k of ["hesitant", "struggling", "guessing", "pauses"]) {
    const p = yes(k);
    blocks.push(`<div class="qa"><div class="qh"><span class="qn">${QLABEL[k]}</span>${inS(k)}</div>${q(k)}<div class="bars">${bar("Yes", p, p >= 0.5)}${bar("No", 1 - p, p < 0.5)}</div></div>`);
  }
  const opts = ["Slow", "Moderate", "Fast"], top = opts.reduce((m, o) => ((pace[o] ?? 0) > (pace[m] ?? 0) ? o : m), "Slow");
  blocks.push(`<div class="qa"><div class="qh"><span class="qn">${QLABEL.pace}</span></div>${q("pace")}<div class="bars">${opts.map((o) => bar(o, pace[o] ?? 0, o === top)).join("")}</div></div>`);
  return `<div class="answers ${compact ? "compact" : ""}">${blocks.join("")}</div>`;
}

// Compact signals for a list row.
export function signals(a) {
  const pace = a.pace, top = ["Slow", "Moderate", "Fast"].reduce((m, o) => ((pace[o] ?? 0) > (pace[m] ?? 0) ? o : m), "Slow");
  return { hesitant: a.hesitant, struggling: a.struggling, sure: a.confident.score, pace: top, paceP: pace[top], pauses: a.pauses };
}

// One shared audio element; any [data-play] button plays its clip.
const player = new Audio();
player.preload = "none";
let current = null;
function setBtn(b, on) {
  if (!b) return;
  b.classList.toggle("playing", on);
  b.setAttribute("aria-pressed", on ? "true" : "false");
}
export function stopAudio() { player.pause(); setBtn(current, false); current = null; }
export function playSrc(src, btn = null) {
  if (current === btn && btn && !player.paused) { stopAudio(); return; }
  stopAudio();
  current = btn; player.src = src; player.currentTime = 0;
  setBtn(btn, true);
  player.play().catch(() => setBtn(btn, false));
}
player.addEventListener("ended", () => { setBtn(current, false); current = null; });
player.addEventListener("timeupdate", () => {
  if (current && player.duration) current.style.setProperty("--p", `${(player.currentTime / player.duration) * 100}%`);
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-play]");
  if (b) { e.preventDefault(); e.stopPropagation(); playSrc(b.dataset.play, b); }
});
export function playBtn(src, label, size = "") {
  return `<button type="button" class="play ${size}" data-play="${esc(src)}" aria-label="${esc(label)}" aria-pressed="false"><svg viewBox="0 0 16 16" aria-hidden="true"><path class="i-play" d="M5 3.5v9l7.5-4.5z"/><path class="i-pause" d="M4.5 3.5h2.5v9H4.5zM9 3.5h2.5v9H9z"/></svg></button>`;
}

export async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: "same-origin", ...opts });
  if (r.status === 401) { location.hash = "#start"; location.reload(); throw new Error("login"); }
  return r;
}
export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
