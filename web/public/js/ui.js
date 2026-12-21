// Shared state, formatting and the small building blocks every screen uses.
import { setWit, witPlaying } from "./wit.js";

export const S = { D: null, view: "start" };
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const pct = (p) => `${Math.round(p * 100)}%`;
export const f2 = (v) => (v === null || v === undefined || Number.isNaN(+v) ? "–" : (+v).toFixed(2));
export const f1 = (v) => (+v).toFixed(1);
export const n0 = (v) => Math.round(v).toLocaleString("en-US");
export const sgn = (v, d = 3) => (v < 0 ? "−" : v > 0 ? "+" : "±") + Math.abs(v).toFixed(d);
export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const plural = (n, one, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const T = () => S.D.summary.T;

// The struggle score against the line, with enough precision that a score just under the line never reads as equal.
export function sFmt(s, t = T()) {
  const close = Math.abs(s - t) < 0.005;
  const v = close ? s.toFixed(3) : s.toFixed(2), lt = close ? t.toFixed(3) : t.toFixed(2);
  const where = s >= t ? (close ? "just at or over the line" : "over the line") : (close ? "just under the line" : "under the line");
  return { v, t: lt, where };
}

// The six questions, in the order they are sent, with plain labels (delivery only).
export const QLABEL = {
  confident: "Sounds sure",
  hesitant: "Sounds hesitant",
  struggling: "Struggling to get the words out",
  guessing: "Sounds unsure, as if guessing",
  pauses: "Long pauses inside the sentence",
  pace: "Speaking rate",
};
export const IN_SCORE = ["confident", "hesitant", "struggling"];
export const SCALE = ["Not at all", "2", "3", "4", "Extremely"];
export const KIND = { slow_down: "slow down", hint: "simpler words" };

export function chip(action, kind, size = "") {
  if (!action) return `<span class="chip none ${size}">No decision</span>`;
  if (action === "carry_on") return `<span class="chip carry ${size}">Carry on</span>`;
  return `<span class="chip ease ${size}">Ease off${kind ? `<span class="kind">· ${KIND[kind] || kind}</span>` : ""}</span>`;
}
export const actionWord = (a) => (a === "ease_off" ? "ease off" : "carry on");

// Score track 0..1 with the line; dots: [{v, ease, label}]
export function track(dots, t = T(), { ends = true } = {}) {
  const L = (v) => `${Math.max(0, Math.min(1, v)) * 100}%`;
  return `<div class="track" role="img" aria-label="${esc(dots.map((d) => `${d.label ? d.label + ": " : ""}struggle score ${sFmt(d.v, t).v}, ${sFmt(d.v, t).where}`).join("; "))}; the line is ${f2(t)}">
    <div class="rail"></div><div class="zone" style="left:${L(t)}"></div><div class="line" style="left:${L(t)}"><span class="lt">line ${sFmt(dots[0] ? dots[0].v : 0, t).t}</span></div>
    ${dots.map((d) => `<div class="dot ${d.ease ? "e" : ""}" style="left:${L(d.v)}">${d.label ? `<b>${esc(d.label)}</b>` : ""}</div>`).join("")}
    ${ends ? `<div class="ends"><span>0</span><span>1</span></div>` : ""}
  </div>`;
}
export function scoreline(s, t = T()) {
  const f = sFmt(s, t);
  return `<div class="scoreline">${track([{ v: s, ease: s >= t }], t)}<div class="sv">${f.v}<small>${f.where}</small></div></div>`;
}
export function minitrack(s, t = T()) {
  const L = (v) => `${Math.max(0, Math.min(1, v)) * 100}%`;
  return `<div class="minitrack" aria-hidden="true"><div class="rail"></div><div class="zone" style="left:${L(t)}"></div><div class="line" style="left:${L(t)}"></div><div class="dot ${s >= t ? "e" : ""}" style="left:${L(s)}"></div></div>`;
}

// Every answer option of every question, from the API shape or the stored shape.
export function normAnswers(a) {
  const yes = (k) => (typeof a[k] === "number" ? a[k] : +a[k].noul);
  const c = a.confident, probs = c.probs || (c.probabilities ? [0, 1, 2, 3, 4].map((i) => +(c.probabilities[String(i)] ?? 0)) : null);
  const pace = a.pace.probabilities || a.pace;
  const out = [{ key: "confident", options: probs ? SCALE.map((l, i) => ({ label: l, p: probs[i] })) : null, mean: +c.score }];
  for (const k of ["hesitant", "struggling", "guessing", "pauses"]) out.push({ key: k, options: [{ label: "Yes", p: yes(k) }, { label: "No", p: 1 - yes(k) }] });
  out.push({ key: "pace", options: ["Slow", "Moderate", "Fast"].map((o) => ({ label: o, p: +(pace[o] ?? 0) })) });
  return out;
}
export function distHTML(options) {
  const top = options.reduce((m, o, i) => (o.p > options[m].p ? i : m), 0);
  const n = options.length;
  const shade = (i) => (i === top ? 1 : 0.2 + (0.25 * i) / Math.max(1, n - 1));
  return `<div class="dist" aria-hidden="true">${options.map((o, i) => `<i style="width:${(o.p * 100).toFixed(2)}%;opacity:${shade(i).toFixed(2)}"></i>`).join("")}</div>
    <div class="opts">${options.map((o, i) => `<span class="${i === top ? "top" : ""}">${esc(o.label)}<b>${pct(o.p)}</b></span>`).join("")}</div>`;
}
export function answers(a, { questions = null, compact = false } = {}) {
  return `<div class="answers ${compact ? "compact" : ""}">${normAnswers(a).map((q) => {
    const why = S.D && S.D.questions && S.D.questions.why ? S.D.questions.why[q.key] : null;
    const asked = questions && questions[q.key] ? `<p class="asked">Asked: “${esc(questions[q.key].instructions)}”</p>${why && !compact ? `<p class="why">Why these options: ${esc(why)}</p>` : ""}` : "";
    const body = q.options ? distHTML(q.options) : "";
    const mean = q.key === "confident" ? `<p class="mean">mean ${f2(q.mean)} on a 0 to 4 scale</p>` : "";
    return `<div class="qa"><div><p class="qn">${QLABEL[q.key]}${IN_SCORE.includes(q.key) ? `<span class="ins">in the score</span>` : ""}</p>${asked}</div><div>${body}${mean}</div></div>`;
  }).join("")}</div>`;
}

// One shared audio element; any [data-play] button plays its clip and drives the words-in-time figure it names.
const player = new Audio();
player.preload = "none";
let current = null, fig = null, raf = 0;
function setBtn(b, on) { if (b) { b.classList.toggle("playing", on); b.setAttribute("aria-pressed", on ? "true" : "false"); } }
function loop() { if (fig) setWit(fig, player.currentTime); raf = requestAnimationFrame(loop); }
export function stopAudio() {
  player.pause(); setBtn(current, false); current = null;
  cancelAnimationFrame(raf);
  if (fig) { witPlaying(fig, false); setWit(fig, -1); fig = null; }
}
export function playSrc(src, btn = null, witId = null) {
  if (current === btn && btn && !player.paused) { stopAudio(); return; }
  stopAudio();
  current = btn; player.src = src; player.currentTime = 0;
  fig = witId ? document.getElementById(witId) : null;
  setBtn(btn, true);
  if (fig) { witPlaying(fig, true); loop(); }
  player.play().catch(() => stopAudio());
}
player.addEventListener("ended", () => { const f = fig; setBtn(current, false); current = null; cancelAnimationFrame(raf); if (f) { setWit(f, 99); witPlaying(f, false); setTimeout(() => { if (fig === f) return; setWit(f, -1); }, 1200); } fig = null; });
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-play]");
  if (b) { e.preventDefault(); e.stopPropagation(); playSrc(b.dataset.play, b, b.dataset.wit || null); }
});
export function playBtn(src, label, size = "", witId = null) {
  return `<button type="button" class="play ${size}" data-play="${esc(src)}" ${witId ? `data-wit="${witId}"` : ""} aria-label="${esc(label)}" aria-pressed="false"><svg viewBox="0 0 16 16" aria-hidden="true"><path class="i-play" d="M5 3.2v9.6l7.6-4.8z"/><path class="i-pause" d="M4.5 3.5h2.5v9H4.5zM9 3.5h2.5v9H9z"/></svg></button>`;
}

export async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: "same-origin", ...opts });
  if (r.status === 401) { location.hash = "#start"; location.reload(); throw new Error("login"); }
  return r;
}
export const markIcon = `<svg class="mark" viewBox="0 0 26 16" aria-hidden="true"><rect x="0" y="5" width="2.4" height="6" rx="1.2"/><rect x="4" y="2" width="2.4" height="12" rx="1.2"/><rect x="8" y="6" width="2.4" height="4" rx="1.2"/><rect x="16.5" y="3.5" width="2.4" height="9" rx="1.2"/><rect x="20.5" y="6.5" width="2.4" height="3" rx="1.2"/><rect x="11.5" y="7.4" width="4" height="1.2" rx=".6" opacity=".45"/></svg>`;

// A clip id as a plain number: "duo050" -> "50"; corpus ids are already numbers and stay as they are.
export const clipNo = (id) => { const m = /^[a-z_]+0*(\d+)$/i.exec(String(id)); return m ? m[1] : String(id); };
