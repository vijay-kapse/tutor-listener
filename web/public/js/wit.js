// Words in time: a turn drawn as its real waveform on a seconds axis, each recognised word pinned at its real start,
// the silences between words drawn and measured, a playhead, and words lighting as they are spoken.
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const GAP_MIN = 0.3;      // a silence between two words this long or longer is drawn
export const GAP_LABEL = 0.45;   // ... and labelled with its length

// Waveform path, one bar per peak, in a viewBox of (peaks.length x 100).
function wavePath(peaks) {
  let d = "";
  for (let i = 0; i < peaks.length; i++) {
    const h = Math.max(1.5, peaks[i] * 0.96);
    d += `M${i} ${(50 - h / 2).toFixed(1)}h0.62v${h.toFixed(1)}h-0.62z`;
  }
  return d;
}
const svg = (peaks) => `<svg class="wave" viewBox="0 0 ${peaks.length} 100" preserveAspectRatio="none" aria-hidden="true"><path d="${wavePath(peaks)}"/></svg>`;

export function gapsOf(words) {
  const out = [];
  for (let i = 1; i < (words || []).length; i++) {
    const g = words[i][1] - words[i - 1][2];
    if (g >= GAP_MIN) out.push([words[i - 1][2], words[i][1], g]);
  }
  return out;
}
export const longestGap = (words) => gapsOf(words).reduce((m, g) => Math.max(m, g[2]), 0);

// opts: { peaks, dur, words, scale (seconds the full width stands for), size: "lg"|"md"|"sm"|"xs", labels, bad: [word indexes], id }
export function witHTML(o) {
  const scale = o.scale || o.dur || 1, w = Math.min(1, (o.dur || scale) / scale);
  const words = o.words || [], size = o.size || "md", labels = o.labels ?? (size === "lg" || size === "md");
  const pct = (t) => `${(100 * t) / (o.dur || scale)}%`;
  const bad = new Set(o.bad || []);
  const lab = labels ? `<div class="wl">${words.map((x, i) => `<span class="ww${bad.has(i) ? " bad" : ""}" data-s="${x[1]}" data-e="${x[2]}" data-x="${x[1] / scale}">${esc(x[0])}</span>`).join("")}</div>` : "";
  const bands = words.map((x) => `<i class="band" style="left:${pct(x[1])};width:${pct(Math.max(0.03, x[2] - x[1]))}"></i>`).join("");
  const gaps = gapsOf(words).map(([a, b, g]) => `<i class="gap${g < GAP_LABEL ? " quiet" : ""}" data-e="${b}" style="left:${pct(a)};width:${pct(b - a)}"><b>${g.toFixed(1)} s</b></i>`).join("");
  const none = !words.length && o.words !== undefined && size !== "xs" ? `<span class="nowords">no words recognised</span>` : "";
  return `<div class="wit ${size}" ${o.id ? `id="${o.id}"` : ""} data-dur="${o.dur}" data-scale="${scale}" style="--w:${w * 100}%">
    ${lab}<div class="plot"><div class="clip">${bands}${svg(o.peaks || [])}<div class="on-layer">${svg(o.peaks || [])}</div>${gaps}<div class="head"></div></div>${none}</div>
  </div>`;
}

// Seconds axis for one or more lanes on the same scale.
export function axisHTML(scale, step = scale > 8 ? 2 : 1) {
  let s = "";
  for (let t = 0; t <= scale + 1e-6; t += step) s += `<span style="left:${(100 * t) / scale}%">${t === 0 ? "0 s" : t}</span>`;
  return `<div class="axis" aria-hidden="true">${s}</div>`;
}

// Place word labels at their start time; push right to avoid overlap, or drop to a second row when pushed too far.
export function layoutWit(root) {
  const wl = root.querySelector(".wl");
  if (!wl) return;
  const W = wl.clientWidth;
  if (!W) return;
  const spans = [...wl.children];
  const end = [-1e9, -1e9];
  let two = false;
  for (const sp of spans) {
    sp.classList.remove("r2");
    const x = +sp.dataset.x * W, w = sp.offsetWidth;
    let row = 0, left = Math.max(x, end[0] + 7);
    if (left - x > 64) {
      const l2 = Math.max(x, end[1] + 7);
      if (l2 - x < left - x) { row = 1; left = l2; }
    }
    left = Math.min(left, Math.max(0, W - w));
    if (row) { sp.classList.add("r2"); two = true; }
    sp.style.left = `${left}px`;
    sp.style.setProperty("--tick", `${Math.round(x - left)}px`);
    end[row] = left + w;
  }
  wl.classList.toggle("two", two);
}
const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver((es) => es.forEach((e) => layoutWit(e.target.closest(".wit")))) : null;
export function mountWit(scope) {
  scope.querySelectorAll(".wit .wl").forEach((wl) => { layoutWit(wl.closest(".wit")); ro && ro.observe(wl); });
  if (document.fonts && document.fonts.status !== "loaded") document.fonts.ready.then(() => scope.querySelectorAll(".wit").forEach(layoutWit));
}

// Set the playhead to t seconds (t < 0: idle, nothing lit).
export function setWit(root, t) {
  if (!root) return;
  const dur = +root.dataset.dur || 1;
  root.style.setProperty("--p", t < 0 ? 0 : Math.min(1, t / dur));
  root.querySelectorAll(".ww").forEach((sp) => {
    const s = +sp.dataset.s, e = +sp.dataset.e;
    sp.classList.toggle("on", t >= s);
    sp.classList.toggle("now", t >= s && t < e + 0.1);
  });
  root.querySelectorAll(".gap").forEach((g) => g.classList.toggle("on", t >= +g.dataset.e));
}
export function witPlaying(root, on) { if (root) root.classList.toggle("playing", on); }

// Peaks from decoded mono samples (same shape as the build: 40 bins a second, 0 to 99).
export function peaksOf(samples, rate, perS = 40) {
  const w = Math.max(1, Math.round(rate / perS)), n = Math.max(1, Math.ceil(samples.length / w)), m = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = 0; for (let j = i * w, e = Math.min(samples.length, j + w); j < e; j++) { const a = Math.abs(samples[j]); if (a > v) v = a; } m[i] = v; }
  const top = Math.max(1e-4, [...m].sort((a, b) => a - b)[Math.floor(n * 0.995)] || 1e-4);
  return [...m].map((v) => Math.round(99 * Math.pow(Math.min(1, v / top), 0.7)));
}
