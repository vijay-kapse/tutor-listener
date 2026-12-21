// The rule: the decision drawn as a picture, the savings illustration, limits, credits.
import { $, esc, S, IC, usd, int, times, animate } from "./core.js";
import { header } from "./shell.js";

const C = { person: null, self: null, calls: null };
const ofk = (o) => (o ? `<span class="num">${o.k} of ${o.n}</span>` : "");

// Bands and marks are placed from the thresholds in /api/data, so each label sits exactly on its boundary.
function scale(bands, axis) {
  const total = bands.reduce((a, b) => a + b.w, 0);
  let x = 0;
  const parts = bands.map((b) => { const l = (x / total) * 100, w = (b.w / total) * 100; x += b.w; return `<div class="${b.cls}" style="left:${l.toFixed(3)}%;width:${w.toFixed(3)}%"><b>${b.t}</b><span>${b.s}</span></div>`; }).join("");
  const ticks = axis.filter((a) => a.mk).map((a) => `<i class="tick" style="left:${a.at}%"></i>`).join("");
  return `<div class="scalewrap"><div class="scalein"><div class="bands">${parts}${ticks}</div>
    <div class="axis">${axis.map((a) => `<span class="${a.mk ? "mk" : ""}" style="left:${a.at}%">${a.t}</span>`).join("")}</div></div></div>`;
}
function picture() {
  const R = S.D.rule, sm = S.D.summary, ac = sm && sm.acted;
  const up = scale([
    { cls: "k", w: R.warm, t: "Keep", s: "Calm. The AI agent carries on." },
    { cls: "w", w: R.hot - R.warm, t: "Watch", s: "Irritated" },
    { cls: "h", w: 4 - R.hot, t: "Hand off", s: "Upset. A person takes over now." }],
    [{ at: 0, t: "Calm" }, { at: (R.warm / 4) * 100, t: "Watch", mk: 1 }, { at: (R.hot / 4) * 100, t: "Hand off", mk: 1 }, { at: 100, t: "Extremely upset" }]);
  const fr = scale([
    { cls: "k", w: R.distress_watch, t: "No change", s: "The upset scale decides." },
    { cls: "w", w: R.distress_line - R.distress_watch, t: "Watch", s: "Reassure" },
    { cls: "p", w: 1 - R.distress_line, t: "Priority", s: "A person, first" }],
    [{ at: 0, t: "No listener hears it" }, { at: R.distress_watch * 100, t: "Watch", mk: 1 }, { at: R.distress_line * 100, t: "Priority", mk: 1 }, { at: 100, t: "Every listener" }]);
  return `<div class="card flow">
    <div class="fsteps">
      <div class="fstep"><div class="q">First</div><h4>Is there enough to hear?</h4><p>A turn under one second is too short to judge. It is not scored, and nothing changes.</p><div class="out"><span class="chip short">Too short</span></div></div>
      <div class="fstep"><div class="q">Then</div><h4>Is the caller talking to the phone system?</h4><p>Side talk or background sound is set aside. It is not counted as a failed attempt; the agent simply asks again.</p><div class="out"><span class="chip ignore">Set aside</span></div></div>
      <div class="fstep"><div class="q">Then</div><h4>How does the caller sound?</h4><p>Two scales, read on every turn that counts. Either one can hand the caller to a person.</p><div class="out" style="display:flex;gap:6px;flex-wrap:wrap"><span class="chip keep">Keep</span><span class="chip watch">Watch</span><span class="chip handoff">Hand off</span><span class="chip prio">Priority</span></div></div>
    </div>
    <div class="scale"><h4>How upset the caller sounds</h4><p>The average answer listeners would give to “how upset does the caller sound?”, on a five-step scale from not at all to extremely. On Watch, the AI agent acknowledges it and offers a person.</p>${up}
      <div class="esc">
        <div><span class="arrow">Watch → Hand off</span><span>When the caller sounds irritated on <b>two scored turns running</b>.</span></div>
        <div><span class="arrow">Watch → Hand off</span><span>When the caller sounds irritated and the system has already re-asked <b><span class="num">${R.strikes}</span> times or more</b>.</span></div>
      </div>
      <p class="small faint" style="margin-top:14px">A caller who still sounds calm stays with the AI however often the system re-asks. The agent is told to change approach instead.</p></div>
    <div class="scale"><h4>Frightened or tearful: the second route</h4><p>The larger of two answers: does the caller sound frightened, and do they sound tearful. A caller here is handed over first, with priority.</p>${fr}
      <div class="esc"><div><span class="arrow" style="color:var(--prio)">Watch → Priority</span><span>When the caller sounds this way on <b>two scored turns running</b>.</span></div>
        <div><span class="arrow" style="color:var(--ink-2)">Evidence</span><span>Tested on <b>acted recordings</b>, plus false alarms measured on real calls.${ac ? ` Acted frightened or tearful clips handed off: ${ofk(ac.frightened_handed)}; calm ones: ${ofk(ac.calm_handed)}; angry ones: ${ofk(ac.angry_handed)}.${ac.real_calm_calls_fired ? ` Real calls with no anger where it fired: ${ofk(ac.real_calm_calls_fired)}.` : ""}` : ""}</span></div></div>
      <p class="small faint" style="margin-top:14px">The upset route was tested on real calls. This route is weaker evidence: no public recordings of real callers who sound frightened exist.</p></div>
  </div>`;
}
function calc() {
  const sm = S.D.summary, cost = S.D.rule.cost;
  if (!sm || sm.status !== "ready") return `<div class="card empty"><b>The illustration needs the held-out results</b></div>`;
  if (C.person === null) { C.person = cost.person_contact_usd; C.self = cost.self_service_usd; C.calls = sm.calc_calls_per_month; }
  return `<div class="card calc"><div class="in">
      <label>A contact a person handles<span class="money"><span>$</span><input inputmode="decimal" data-c="person" value="${C.person.toFixed(2)}" aria-label="Cost of a contact a person handles, dollars"><em>each</em></span></label>
      <label>A call the AI agent finishes<span class="money"><span>$</span><input inputmode="decimal" data-c="self" value="${C.self.toFixed(2)}" aria-label="Cost of a self-service contact, dollars"><em>each</em></span></label>
      <label>Calls to the AI agent<span class="money"><input inputmode="numeric" data-c="calls" value="${int(C.calls)}" aria-label="Calls per month"><em>a month</em></span></label>
      <p class="small faint">Assumptions to replace with your own. The rates come from the held-out calls.</p></div>
    <div class="out" id="calcout">${calcOut()}</div></div>`;
}
function calcOut() {
  const sm = S.D.summary, v = sm.rules.voice, k = sm.rules.counter, N = sm.calls;
  const per = C.calls / N, unit = Math.max(0, C.person - C.self);
  const needV = v.calm_handed * per, needK = k.calm_handed * per, upV = v.upset_handed * per, upK = k.upset_handed * per;
  const calmPer = C.calls * (sm.calm_calls / N), ci = sm.needless_share_diff;
  const lo = ci ? Math.max(0, ci.lo * calmPer * unit) : null, hi = ci ? Math.max(0, ci.hi * calmPer * unit) : null;
  const save = Math.max(0, needK - needV) * unit, mx = Math.max(needK, needV, 1), mu = Math.max(sm.upset_calls * per, 1);
  const b = (l, x, m, col, fmt) => `<div class="b2"><span>${l}</span><span class="t"><i style="width:${(x / m * 100).toFixed(1)}%;background:${col}"></i></span><b class="num">${fmt}</b></div>`;
  return `<div><span class="eyebrow">Saved each month on needless transfers</span><div class="res num">${lo !== null ? `${usd(lo, 0)} to ${usd(hi, 0)}` : usd(save, 0)}<small>a month</small></div>
      <p class="eyebrow" style="margin-top:6px">From <span class="num">${N}</span> held-out calls to one phone line. An illustration, your numbers will differ.</p></div>
    <div><div class="eyebrow" style="margin-bottom:10px">Calm callers transferred needlessly, a month</div><div class="bars2">
      ${b("Re-ask rule", needK, mx, "var(--ink-2)", int(needK))}${b("Voice rule", needV, mx, "var(--hand)", int(needV))}</div></div>
    <div><div class="eyebrow" style="margin-bottom:10px">Upset callers who reach a person, a month</div><div class="bars2">
      ${b("Re-ask rule", upK, mu, "var(--ink-2)", int(upK))}${b("Voice rule", upV, mu, "var(--keep)", int(upV))}</div></div>
    <p class="note">The range is the uncertainty from resampling the held-out calls. It scales their mix to your volume and counts only calm callers sent to a person when they did not need to be. The bars use the middle estimate.</p>`;
}
const LIMITS = [
  ["How a caller sounds, not what they feel", "Each question asks what a listener would hear. A hand-off is a suggestion to a person, not a finding about someone."],
  ["Never scores the person who takes over", "Only the caller's side of the call is heard and judged."],
  ["Turns under one second", "Too short to score. They are shown as too short and change nothing."],
  ["Old calls, one phone line", "The real calls are old, narrow-band, and all from one bus information line. The lines must be set again on your own calls."],
  ["Second route on acted recordings", "Frightened or tearful was tested on actors, with false alarms measured on real calls. Treat it as a way to reach a person sooner."],
  ["Looks backwards only", "It decides on each turn as it happens, so it can be a turn late, and cannot see how a call ends."],
];
export function ruleView(view) {
  view.innerHTML = `${header({ crumb: "How it decides", title: "The rule", purpose: "Plain arithmetic on the listener's answers, turn by turn. No second model. The lines were set on development calls and frozen before any held-out call was heard.",
      action: `<a class="btn" href="#rule" data-act="tocalc">Estimate the savings</a>` })}
    ${picture()}
    <section class="sect" id="calc"><div class="sect-h"><div><h2>What it could save</h2><p>Fewer calm callers sent to a person than the <b>re-ask rule</b>, which transfers after the system has re-asked <span class="num">${S.D.rule.counter_N}</span> times, the way most phone systems decide today.</p></div></div>${calc()}</section>
    <section class="sect"><div class="sect-h"><div><h2>What this does not do</h2></div></div>
      <div class="limits">${LIMITS.map(([a, b]) => `<div><b>${esc(a)}</b><p>${esc(b)}</p></div>`).join("")}</div></section>
    <section class="sect"><div class="sect-h"><div><h2>Credits and licences</h2></div></div>
      <div class="credits">
        <div><b>Real calls</b>Carnegie Mellon University's Let's Go bus information line recordings, used under the Let's Go Database licence. Callers are anonymous members of the public.</div>
        <div><b>Acted recordings</b>CREMA-D: Cao, Cooper, Keutmann, Gur, Nenkova and Verma. Used under the Open Database License (ODbL). Actors, not callers.</div>
        <div><b>Listener model</b>Hume Audio Decision API: plain questions about a clip, answered as the share of listeners who would give each answer.</div>
        <div><b>Live call</b>The agent's replies come from a small language model; its voice and the transcripts from a speech service. The listener's answers and the rule decide every hand-off; the language model never does. The carrier and its account are made up.</div>
      </div></section>
    <a class="nextlink" href="#start"><span>Next</span><b>Back to the start</b>${IC.next}</a>`;
  bind(view);
}
function bind(view) {
  view.oninput = (e) => {
    const i = e.target.closest("[data-c]"); if (!i) return;
    const v = parseFloat(i.value.replace(/[^0-9.]/g, ""));
    if (!isFinite(v)) return;
    C[i.dataset.c] = v; $("#calcout").innerHTML = calcOut();
  };
  view.onfocusout = (e) => { const i = e.target.closest("[data-c]"); if (i) i.value = i.dataset.c === "calls" ? int(C.calls) : C[i.dataset.c].toFixed(2); };
  view.onclick = (e) => { const t = e.target.closest('[data-act="tocalc"]'); if (t) { e.preventDefault(); $("#calc").scrollIntoView({ behavior: "smooth" }); } };
}
