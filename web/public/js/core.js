// Shared pieces: state, formatting, the one audio player, waveforms, meters, and plain-English wording.
// No result figures live in this file. Every number shown arrives in the gated /api/data response.

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const soften = (s) => String(s ?? "").replace(/\b(f)uck(ing|ed|er|s)?\b/gi, (m, f, t) => f + "***" + (t || "")).replace(/\b(s)hit\b/gi, "$1***");
export const esc = (s) => soften(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const S = { D: null, route: { view: "listen", arg: null } };
export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------------------------------------------------------------- numbers (all from data)
export const pct = (x) => `${Math.round(x * 100)}%`;
// A share of listeners, never printed as 0% or 100%: the model gives an estimate, not a head count.
export const share = (x) => (x > 0.95 ? "more than 95%" : x < 0.05 ? "less than 5%" : pct(x));
// What the phone system said, as logged: drop the space before punctuation and the doubled stop after "p.m.",
// and set all-capital place names in ordinary case (words of three or more letters, no digits).
export function cleanPrompt(s) {
  return String(s || "").replace(/\s+([.,?!;:])/g, "$1").replace(/\.\.(\s|$)/g, ".$1")
    .replace(/\b([A-Z][A-Z']{2,})\b/g, (w) => w[0] + w.slice(1).toLowerCase()).replace(/\s{2,}/g, " ").trim();
}
// Usual reading of Cohen's kappa.
export const kappaWord = (k) => (k < 0 ? "worse than chance" : k < 0.2 ? "slight agreement" : k < 0.4 ? "fair agreement" : k < 0.6 ? "moderate agreement" : k < 0.8 ? "substantial agreement" : "almost perfect agreement");
export const ofn = (k, n) => `<span class="num">${k}</span> of <span class="num">${n}</span>`;
export const secs = (x) => `${x < 10 ? x.toFixed(1) : Math.round(x)} s`;
export const usd = (x, d = 2) => `$${x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
export const int = (x) => Math.round(x).toLocaleString("en-US");
export const times = (n) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
export const up1 = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// ---------------------------------------------------------------- icons (functional only)
export const IC = {
  play: `<svg class="i-play" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 2.6v10.8c0 .5.5.8.9.5l8.4-5.4a.6.6 0 0 0 0-1L5.4 2.1c-.4-.3-.9 0-.9.5z"/></svg>`,
  pause: `<svg class="i-pause" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="2.5" width="3" height="11" rx="1"/><rect x="9.5" y="2.5" width="3" height="11" rx="1"/></svg>`,
  chev: `<svg class="chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>`,
  go: `<svg class="go" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5"/></svg>`,
  back: `<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M10 3.5L5.5 8l4.5 4.5"/></svg>`,
  next: `<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5"/></svg>`,
  whisper: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 5.5A2.5 2.5 0 0 1 5.5 3h9A2.5 2.5 0 0 1 17 5.5v6a2.5 2.5 0 0 1-2.5 2.5H9l-4 3v-3h0.5A2.5 2.5 0 0 1 3 11.5z"/></svg>`,
  upload: `<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M8 11V3M4.5 6.5L8 3l3.5 3.5M3 13h10"/></svg>`,
};
export const playBtn = (src, label, size = "") => src
  ? `<button class="play ${size}" data-play="${esc(src)}" aria-label="Play ${esc(label)}">${IC.play}${IC.pause}</button>`
  : `<button class="play ${size}" disabled aria-label="No audio for ${esc(label)}">${IC.play}</button>`;

// ---------------------------------------------------------------- actions in words
export const WORD = { keep: "Keep with the AI", watch: "Watch", handoff: "Hand to a person", ignore: "Set aside", short: "Too short" };
export const CHIP = { keep: "Keep", watch: "Watch", handoff: "Hand off", ignore: "Set aside", short: "Too short" };
export const kindOf = (t) => (t.scored === false || (t.heat === null && t.action === "keep" && /under one second/.test(t.why || "")) ? "short" : t.action);
export const chip = (t, extra = "") => {
  const k = kindOf(t), prio = t.priority;
  return `<span class="chip ${prio ? "prio" : k}">${prio ? "Hand off, priority" : CHIP[k]}</span>${extra}`;
};

// One plain sentence for why the rule chose what it chose. Reads the rule's own reason string, drops the numbers.
export function plainWhy(d, n = 0) {
  const w = d.why || "";
  if (d.fallback) return `The listener model did not answer, so the turn was decided on how often the system had re-asked alone.`;
  if (/under one second/.test(w)) return "Under one second of speech: too short to score, so nothing changes.";
  if (/no speech to the system/.test(w)) return "The caller does not seem to be talking to the phone system (side talk or background sound), so this turn does not count.";
  if (/frightened or tearful now/.test(w)) return "Sounds frightened or tearful. A person takes the call first.";
  if (/frightened or tearful, two/.test(w)) return "Sounded frightened or tearful two turns running. A person takes the call first.";
  if (/frightened or tearful/.test(w)) return "Starting to sound frightened or tearful. The AI agent slows down and offers a person.";
  if (/upset now/.test(w)) return "Sounds upset. The caller goes to a person now.";
  if (/re-asked .* times \(line/.test(w)) return `Sounds irritated, and the system has already re-asked ${times(n)}. The caller goes to a person.`;
  if (/two scored turns running/.test(w)) return "Sounded irritated two turns running. The caller goes to a person.";
  if (/one more like this/.test(w)) return "Starting to sound irritated. One more turn like this goes to a person.";
  if (/although the system has re-asked/.test(w)) return `Still sounds calm, although the system has re-asked ${times(n)}. The AI agent keeps the caller and changes its approach.`;
  if (/calm/.test(w)) return "Sounds calm. The AI agent carries on.";
  return up1(w) + ".";
}
// Short reason for lists: "sounded upset", "irritated two turns running"
export function shortWhy(w) {
  if (/frightened or tearful/.test(w)) return "sounded frightened or tearful";
  if (/upset now/.test(w)) return "sounded upset";
  if (/re-asked/.test(w)) return "irritated after many re-asks";
  if (/two scored turns running/.test(w)) return "irritated twice running";
  return "sounded upset";
}

// ---------------------------------------------------------------- the one audio player
const audio = new Audio();
audio.preload = "auto";
const A = { src: null, raf: 0, onEnd: null, failed: new Set() };
export const player = audio;
function sync() {
  const p = audio.duration ? Math.min(100, (audio.currentTime / audio.duration) * 100) : 0;
  for (const w of $$(`.wave[data-src="${CSS.escape(A.src || "")}"]`)) w.style.setProperty("--p", p.toFixed(2) + "%");
  if (!audio.paused) A.raf = requestAnimationFrame(sync);
}
function mark() {
  for (const b of $$("[data-play]")) {
    const me = b.dataset.play === A.src;
    b.classList.toggle("on", me && !audio.paused);
    b.classList.toggle("loading", me && !audio.paused && audio.readyState < 3);
    b.setAttribute("aria-pressed", me && !audio.paused ? "true" : "false");
  }
  for (const w of $$(".wave")) {
    const me = w.dataset.src === A.src;
    w.classList.toggle("playing", me && !audio.paused);
    w.classList.toggle("paused", me && audio.paused && audio.currentTime > 0 && !audio.ended);
    if (!me) w.style.setProperty("--p", "0%");
  }
  document.dispatchEvent(new CustomEvent("lc-audio", { detail: { src: A.src, playing: !audio.paused } }));
}
audio.addEventListener("play", () => { mark(); cancelAnimationFrame(A.raf); A.raf = requestAnimationFrame(sync); });
audio.addEventListener("playing", mark);
audio.addEventListener("waiting", mark);
audio.addEventListener("pause", () => { mark(); sync(); });
audio.addEventListener("ended", () => { sync(); mark(); const f = A.onEnd; A.onEnd = null; if (f) f(); });
audio.addEventListener("error", () => {
  if (!A.src) return;
  A.failed.add(A.src);
  for (const w of $$(`.wave[data-src="${CSS.escape(A.src)}"]`)) w.classList.add("err");
  for (const b of $$(`[data-play="${CSS.escape(A.src)}"]`)) { b.classList.add("err"); b.disabled = true; b.setAttribute("aria-label", "Audio could not be loaded"); }
  const f = A.onEnd; A.onEnd = null; mark(); if (f) f(true);
});
export function play(src, { toggle = true, onEnd = null, at = null } = {}) {
  if (!src) return;
  if (A.src === src && toggle && at === null) {
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
    return;
  }
  A.onEnd = onEnd;
  if (A.src !== src) { A.src = src; audio.src = src; }
  if (at !== null) { const go = () => { audio.currentTime = at * (audio.duration || 0); }; audio.readyState >= 1 ? go() : audio.addEventListener("loadedmetadata", go, { once: true }); }
  else audio.currentTime = 0;
  audio.play().catch(() => {});
  mark();
}
export const stop = () => { A.onEnd = null; audio.pause(); };
// iOS Safari plays audio only after a tap. Call this inside the tap handler: the shared element is unlocked for later plays.
const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";
export function unlockAudio() {
  if (A.unlocked) return;
  A.unlocked = true;
  if (audio.paused) { A.src = null; audio.src = SILENT; audio.play().catch(() => {}); }
}
export const isPlaying = (src) => A.src === src && !audio.paused;
export const nowPlaying = () => (!audio.paused ? A.src : null);
export const refreshAudioUI = () => { mark(); for (const s of A.failed) for (const w of $$(`.wave[data-src="${CSS.escape(s)}"]`)) w.classList.add("err"); };

// ---------------------------------------------------------------- waveform
export function peaksOf(src) { return (S.D && S.D.peaks && S.D.peaks[src]) || null; }
export function wave(src, { size = "", peaks = null, n = 64, dur = null } = {}) {
  const pk = peaks || peaksOf(src) || Array.from({ length: n }, (_, i) => 18 + 10 * Math.sin(i / 3));
  const bars = pk.map((v) => `<i style="height:${Math.max(6, v)}%"></i>`).join("");
  return `<div class="wave ${size}" data-src="${esc(src || "")}" role="slider" aria-label="Seek" aria-valuemin="0" aria-valuemax="100" tabindex="-1">
    <div class="bars">${bars}</div><div class="bars fg" aria-hidden="true">${bars}</div><div class="head"></div>
    <div class="wmsg">Audio could not be loaded</div>${dur !== null ? `<span class="tm num">${secs(dur)}</span>` : ""}</div>`;
}
export function peaksFromBuffer(buf, n = 64) {
  const x = buf.getChannelData(0), step = Math.max(1, Math.floor(x.length / n)), out = [];
  for (let i = 0; i < n; i++) { let m = 0; for (let j = i * step; j < Math.min(x.length, (i + 1) * step); j++) { const a = Math.abs(x[j]); if (a > m) m = a; } out.push(m); }
  const top = Math.max(...out) || 1;
  return out.map((v) => Math.round(100 * Math.pow(v / top, 0.8)));
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-play]");
  if (b) { e.preventDefault(); if (!b.disabled) play(b.dataset.play); return; }
  const w = e.target.closest(".wave");
  if (!w || !w.dataset.src || w.classList.contains("err")) return;
  const r = w.getBoundingClientRect();
  play(w.dataset.src, { at: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) });
});

// ---------------------------------------------------------------- meters
// Upset level runs 0 to 4. The rule's two lines (watch, hand off) are drawn as marks, never written as numbers in running text.
export function upsetMeter(value, { compact = false, label = "Upset level", sub = null, noends = false } = {}) {
  const R = S.D.rule, max = 4, at = (x) => (Math.min(max, Math.max(0, x)) / max) * 100;
  const off = value === null || value === undefined;
  const v = off ? 0 : value, col = v >= R.hot ? "var(--hand)" : v >= R.warm ? "var(--watch)" : "var(--keep)";
  const word = off ? "Not scored" : v >= R.hot ? "Upset" : v >= R.warm ? "Irritated" : "Calm";
  return `<div class="meter${compact ? " compact" : ""}${noends ? " noends" : ""}${off ? " off" : ""}" role="meter" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="4" aria-valuenow="${off ? 0 : v.toFixed(2)}" aria-valuetext="${word}">
    ${compact ? "" : `<div class="lab"><b>${esc(label)}</b><span class="num">${off ? (sub || "Not scored") : `${word} · ${(Math.floor(v * 10) / 10).toFixed(1)} of 4`}</span></div>`}
    <div class="trk">
      <span class="fill" style="background:${col};opacity:.22" data-w="${off ? 0 : at(v)}"></span>
      <span class="mk" style="left:${at(R.warm)}%"></span><span class="mkl" style="left:${at(R.warm)}%">Watch</span>
      <span class="mk" style="left:${at(R.hot)}%"></span><span class="mkl mr" style="left:${at(R.hot)}%">Hand off</span>
      ${off ? "" : `<span class="needle" style="background:${col}" data-l="${at(v)}"></span>`}
    </div>
    <div class="ends"><span>Calm</span><span>Extremely upset</span></div></div>`;
}
export function fearMeter(value, { compact = false } = {}) {
  const R = S.D.rule, at = (x) => Math.min(1, Math.max(0, x)) * 100;
  const off = value === null || value === undefined;
  const v = off ? 0 : value, col = v >= R.distress_line ? "var(--prio)" : v >= R.distress_watch ? "var(--watch)" : "var(--keep)";
  return `<div class="meter${compact ? " compact" : ""}${off ? " off" : ""}" role="meter" aria-label="Frightened or tearful" aria-valuemin="0" aria-valuemax="1" aria-valuenow="${off ? 0 : v.toFixed(2)}">
    <div class="lab"><b>Frightened or tearful</b><span class="num">${off ? "Not asked on this turn" : `${share(v)} of listeners`}</span></div>
    <div class="trk">
      <span class="fill" style="background:${col};opacity:.22" data-w="${off ? 0 : at(v)}"></span>
      <span class="mk" style="left:${at(R.distress_watch)}%"></span><span class="mkl" style="left:${at(R.distress_watch)}%">Watch</span>
      <span class="mk" style="left:${at(R.distress_line)}%"></span><span class="mkl mr" style="left:${at(R.distress_line)}%">Priority</span>
      ${off ? "" : `<span class="needle" style="background:${col}" data-l="${at(v)}"></span>`}
    </div>
    <div class="ends"><span>No one hears it</span><span>Everyone hears it</span></div></div>`;
}
// Animate meters and bars from zero to their value once they are in the page.
export function animate(root = document) {
  const go = () => {
    for (const f of $$(".fill[data-w], .t i[data-w], .b i[data-w]", root)) f.style.width = f.dataset.w + "%";
    for (const n of $$(".needle[data-l]", root)) n.style.left = n.dataset.l + "%";
  };
  if (reduced()) return go();
  requestAnimationFrame(() => requestAnimationFrame(go));
}

// ---------------------------------------------------------------- api
export async function api(path, opts) {
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.error === "login") { const e = new Error("login"); e.login = true; throw e; }
  if (!r.ok) { const e = new Error(j.error || `Request failed (${r.status})`); e.status = r.status; throw e; }
  return j;
}
