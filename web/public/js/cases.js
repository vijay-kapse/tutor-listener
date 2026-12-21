// Other use cases: one walkthrough on a stage (the same grammar as Start's demo) through the four ideas I tried
// before the tutor, real clips where they may be played, then the same four as cards to read, the three fit rules,
// and what a listener would cost a language app and what it would get. Numbers come from web/private (cases.json,
// summary.json); the company names are the buyers I had in mind, on this screen only.
import { S, $, $$, esc, n0, f1, f2, reduced, stopAudio, playBtn } from "./ui.js";
import { witHTML, mountWit, setWit, witPlaying } from "./wit.js";

const ICON = {
  play: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.8v10.4l8.4-5.2z"/></svg>`,
  pause: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>`,
  replay: `<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M8 3a5 5 0 1 1-4.9 6h1.6A3.5 3.5 0 1 0 8 4.5V7L4.5 3.8 8 .5z"/></svg>`,
};
const fmt = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const pc = (v) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
let E = null;

// ---------------------------------------------------------------- the four cases: copy (his voice) and data
const wtOf = (x) => ({ dur: x.dur, peaks: x.peaks || [], words: x.words || [] });
function model(C, M, VC, HO) {
  const h = C.handoff, p = C.speaking_practice, m = C.moderation, lb = m.labels;
  const hm = HO && HO.chapter_clips && HO.chapter_clips.length === 2 ? HO.chapter_clips.map((x) => ({ ...x, wt: wtOf(x) })) : null;
  const vm = VC && VC.clips && VC.clips.length ? VC.clips.map((x) => ({ ...x, wt: wtOf(x) })) : null;
  return {
    handoff: { title: "AI phone agent: hand the caller to a person?", who: "Who I had in mind: customer care at T-Mobile.", status: "Worked. I kept it as the contrast case.", cls: "held",
      open: "Picture a caller who is not just angry: upset, close to tears, or in a real emergency, stuck with an AI agent that keeps asking them to repeat. Nobody publishes their support calls, so I tested on real calls from the public to an automated bus information line.",
      close: "It worked. The model heard an upset caller far better than a transcript could, with or without word timings. I did not lead with it because Hume already shows this one, and the brief says my own use case is the stronger signal.", h, M: hm, credit: HO && HO.credit },
    practice: { title: "Speaking practice: is this attempt good enough to pass?", who: null, status: "Tied a scorer built for the job.", cls: "tied",
      open: `Learners read a sentence aloud; the app decides pass, or try again with one fix. I tested it on ${n0(p.heldout.clips)} held-out clips from ${p.heldout.speakers} speakers, each scored by five experts.`,
      close: "It tied a scorer built for exactly this job. What it added: I could change the question in a minute, and its probability tracked how often five experts split.", p,
      extra: "The tutor case uses these same recordings for a different decision, ease off or carry on; its numbers, including the tie with this scorer, are in the Agreement view.", M: M && M.practice },
    moderation: { title: "Voice-chat moderation: friends joking, or real hostility?", who: "Who I had in mind: trust and safety at Roblox or Discord.", status: "Dropped after I listened.", cls: "dropped",
      open: `I cut ${lb.planned} clips from public game voice-chat videos and started labelling. I got through ${lb.labelled}. Players sound heated all the time, so I could not tell joking from real hostility, and ${lb.of_those_heard_as_joking} of the ${lb.from_hostile_videos} clips from videos of strangers being hostile to a player sounded like friends joking to me.`,
      close: "If I cannot make the call myself, I have nothing to check a model against. I stopped before a single model call.", lb,
      point: `The words read as hostile, the voices all sound heated, and I still could not tell joking from real hostility. In ${lb.labelled} clips I marked none as hostile.`,
      M: vm },
    ride: { title: "Ride safety: review a recorded trip after a report.", who: "Who I had in mind: safety operations at Uber.", status: "Dropped before testing.", cls: "never",
      open: "Never tested. The review happens after the trip, on a long recording. Nobody needs an answer in five seconds, and a transcript of the whole ride has the context to tell what happened. The transcript wins." },
  };
}

// ---------------------------------------------------------------- figures (light on cards, dark on the stage)
const hbars = (rows, max = 1, fmtv = (v) => v.toFixed(3)) => `<div class="hbars">${rows.map(([l, v, main, txt]) => `<div class="hb ${main ? "main" : ""}"><span>${l}</span><span class="bar"><i style="--v:${(v / max).toFixed(4)}"></i></span><span class="num">${txt ?? fmtv(v)}</span></div>`).join("")}</div>`;
function callsChart(c) {
  const rows = [["Listener", c.listener_rule, true], ["Re-ask counter", c.reask_counter], ["Transcript", c.transcript_rule], ["Loudness", c.loudness_rule]];
  return `<div class="cpair" role="table" aria-label="Calls handed to a person, by rule">
    <div class="cp-h" role="row"><span></span><span>Calls that needed a person, handed off <i>of ${c.upset_calls}, more is better</i></span><span>Other calls handed off needlessly <i>of ${c.calm_calls}, fewer is better</i></span></div>
    ${rows.map(([l, r, main]) => `<div class="cp-r ${main ? "main" : ""}" role="row"><span role="rowheader">${l}</span>
      <span class="cp-c" role="cell"><span class="bar"><i style="--v:${(r.upset_handed_off / c.upset_calls).toFixed(4)}"></i></span><b>${r.upset_handed_off}</b></span>
      <span class="cp-c nd" role="cell"><span class="bar"><i style="--v:${(r.calm_handed_off / c.calm_calls).toFixed(4)}"></i></span><b>${r.calm_handed_off}</b></span></div>`).join("")}
  </div>`;
}
const rankFig = (h) => hbars([["Listener", h.turn_ranking.listener, true], ["Loudness", h.turn_ranking.loudness], ["Transcript", h.turn_ranking.transcript], ["Transcript with timings", h.turn_ranking.transcript_with_timings]]);
const tieFig = (p) => hbars([["Listener", p.heldout.listener, true], ["Scorer built for the job", p.heldout.azure_pronunciation], ["Speaking speed", p.heldout.speaking_speed], ["Transcript word errors", p.heldout.transcript_word_errors]]);
const splitFig = (p) => hbars([["Listener near 50:50", p.calibration.mid_band_split, true, pc(p.calibration.mid_band_split)], ["Listener sure", p.calibration.high_band_split, false, pc(p.calibration.high_band_split)]], 1);
const labelFig = (lb) => hbars([["Joking", lb.joking], ["Ordinary talk", lb.ordinary], ["Could not tell", lb.cannot_tell], ["Hostile", lb.hostile, true]], lb.labelled, (v) => String(v));
const dots = (n, k) => `<div class="dots11" role="img" aria-label="${k} of ${n}">${Array.from({ length: n }, (_, i) => `<i class="${i < k ? "on" : ""}"></i>`).join("")}</div>`;
const RANK = "Ranking score: 1.0 puts every case that needed action above every one that did not; 0.5 is chance.";
const STRONG = "Short excerpts from public game videos, strong language, played here only to show what I heard.";
const GROUP = (x) => (x.from_toxic_titled_video === true ? "from a video of strangers being hostile to a player" : x.from_toxic_titled_video === false ? "from a video of friends playing together" : "");
const mineTxt = (m) => (m ? `${m.handoff ? "hand off" : "stay"} (upset ${m.upset} of 4)` : "");
const HAND = (d) => (d === "hand_off" ? "hand to a person" : "stay with the agent");
const ORD = ["one", "two", "three"];

// ---------------------------------------------------------------- the walkthrough script
function callLane(x, id, scale, name) {
  return `<div class="lane">
    <div class="ln"><b>${name}</b></div>
    ${witHTML({ ...x.wt, scale, size: "lg", id, labels: true })}
    <div class="rd show"><span class="k">The transcript reads</span><span class="txt">${esc(x.transcript)}</span>
      <span class="k">Listener</span><span class="${x.decision === "hand_off" ? "no" : "ok"}">${HAND(x.decision)}</span><span class="k">Listener upset</span><span class="txt"><b>${f2(x.score)}</b> of 4</span>${x.my_label ? `<span class="k">I said</span><span class="txt">${mineTxt(x.my_label)}</span>` : ""}</div>
  </div>`;
}
function readLane(x, id, scale) {
  return `<div class="lane">
    <div class="ln"><b>${x.kind === "pass" ? "Reader one" : "Reader two"}</b><span class="num">asked to say: “${esc(x.sentence)}”</span></div>
    ${witHTML({ ...x.wt, scale, size: "lg", id, labels: true })}
    <div class="rd show"><span class="k">Listener</span><span class="txt">struggle score <b>${f2(x.S)}</b></span><span class="k">Scorer</span><span class="txt">pronunciation <b>${Math.round(x.pron)}</b> of 100</span>
      <span class="${x.kind === "pass" ? "ok" : "no"}">both say ${x.kind}</span><span class="k">Experts</span><span class="txt">fluency ${f1(x.experts_fluency)} of 10</span></div>
  </div>`;
}

// ---------------------------------------------------------------- the closing pitch: T-Mobile first
const TIMELINE = [
  { when: "September 2024", body: `T-Mobile and OpenAI announce a multiyear agreement to build IntentCX, a custom AI platform for customer care.`, src: [["T-Mobile newsroom", "https://www.t-mobile.com/news/business/t-mobile-launches-intentcx-with-openai"]] },
  { when: "November 2024", body: `The Information reports that T-Mobile will pay OpenAI about $100 million over three years. T-Mobile has not confirmed the figure.`, src: [["PhoneArena, relaying The Information", "https://www.phonearena.com/news/Unprecedented-T-Mobile-investment-making-employees-wonder-if-jobs-are-on-chopping-board_id164637"]] },
  { when: "May 2026", body: `Entrepreneur, from an interview with T-Mobile’s director of AI engineering: “Voice AI now handles about half of customer service calls, contributing to over 200,000 AI-driven interactions daily.” It says this leaves human agents “to focus on more complex or emotionally sensitive cases”.`, src: [["Entrepreneur", "https://www.entrepreneur.com/business-news/t-mobile-director-says-half-t-mobile-customer-calls-ai"]] },
  { when: "October 2026", body: `Deutsche Telekom, T-Mobile’s majority owner: “In the U.S., the number of customer service calls has dropped by 55 percent” and “AI agents there now handle 40 percent of customer contacts.” The release says “the U.S.” and does not name T-Mobile.`, src: [["Deutsche Telekom", "https://www.telekom.com/en/newsroom/latest-updates/media-information/2026/10/deutsche-telekom-boosts-growth-efficiency-and-quality-through-t"]] },
  { when: "Reported goal", body: `Fierce Network reports that T-Mobile aims to cut human-handled care calls 75% by the end of 2027.`, src: [["Fierce Network", "https://www.fierce-network.com/wireless/t-mobile-showcases-ai-wins-dts-investor-event"]] },
];
const FIGS = [
  { big: "$100M", n: 100, pre: "$", suf: "M", label: "reported payment to OpenAI over three years", src: [["The Information, via PhoneArena", TIMELINE[1].src[0][1]]] },
  { big: "Half", label: "of customer service calls now handled by voice AI", src: [["Entrepreneur, May 2026", TIMELINE[2].src[0][1]]] },
  { big: "200,000", n: 200000, label: "AI-driven interactions a day", src: [["Entrepreneur, May 2026", TIMELINE[2].src[0][1]]] },
  { big: "75%", n: 75, suf: "%", label: "reported goal: fewer human-handled care calls by end of 2027", src: [["Fierce Network", TIMELINE[4].src[0][1]]] },
];
const DT_LINE = `In the U.S., customer service calls down 55 percent.`;
const TURN = "People are kept for the ‘emotionally sensitive’ cases. Nothing in the transcript tells the AI which call that is.";
const figsHTML = (stage) => `<div class="figs4">${FIGS.map((f, i) => `<div class="f4"><p class="f4b" data-f="${i}">${f.big}</p><p class="f4l">${esc(f.label)}</p><p class="f4s">${stage ? esc(f.src[0][0]) : srcLinks(f.src)}</p></div>`).join("")}</div>
  <p class="dtline">${DT_LINE} <span class="f4s">${stage ? "Deutsche Telekom, October 2026" : `<a href="${TIMELINE[3].src[0][1]}" target="_blank" rel="noopener noreferrer">Deutsche Telekom, October 2026</a>`}</span></p>`;
function countFigs(root, L) {
  FIGS.forEach((f, i) => {
    const el = root.querySelector(`[data-f="${i}"]`); if (!el) return;
    const t0 = 0.8 + i * 0.7, k = Math.max(0, Math.min(1, (L - t0) / 1.2)), e = 1 - Math.pow(1 - k, 3);
    el.parentElement.classList.toggle("on", L >= t0);
    el.textContent = f.n == null || k >= 1 ? f.big : `${f.pre || ""}${n0(f.n * e)}${f.suf || ""}`;
  });
}
const PER_DAY = 200000;   // the public figure quoted above, not a measurement of mine
const srcLinks = (a) => (a || []).map(([n, u]) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${esc(n)}</a>`).join(", ");

function traceTo(root, id, k) {
  const t = document.getElementById(id); if (!t) return;
  $$(".pt", t).forEach((g) => g.classList.toggle("on", +g.dataset.i <= k));
  t.classList.toggle("handed", k >= +($(".hl", t) || { dataset: { i: 1e9 } }).dataset.i);
  const p = $(".tp", t); if (p) { const n = $$(".pt", t).length; p.style.setProperty("--k", Math.max(0, Math.min(1, k / Math.max(1, n - 1))).toFixed(3)); }
}
function closing(C, s, HO) {
  const r = C.handoff.turn_ranking, hc = s.handoff_cost;
  const why = `Of everything I tested, handing a caller to a person is where the voice beat the transcript by the widest margin (ranking score ${r.listener.toFixed(3)} against ${r.transcript.toFixed(3)} for the transcript and ${r.transcript_with_timings.toFixed(3)} for the transcript with word timings, on ${n0(r.turns)} held-out caller turns), and where word timings gave the transcript no help at all. It is also a decision with money on it in every call.`;
  const whyFig = hbars([["Listener", r.listener, true], ["Transcript", r.transcript], ["Transcript with timings", r.transcript_with_timings]]);
  const year = PER_DAY * 365, turns = year * hc.turns_per_call, cost = (turns * hc.per_1000_usd) / 1000, rounded = Math.round(cost / 10000) * 10000;
  const estimate = `Over 200,000 AI-driven interactions a day is ${n0(year / 1e6)} million a year. At about ${Math.round(hc.turns_per_call)} caller turns a call, as in my test calls, and the price I measured ($${hc.per_1000_usd.toFixed(2)} per 1,000 turns), scoring every caller turn costs roughly $${n0(rounded)} a year. That assumes every interaction is a voice call, so it is an upper bound.`;
  const arith = `${n0(PER_DAY)} × 365 = ${n0(year)} interactions × ${hc.turns_per_call} caller turns (${n0(hc.turns)} turns ÷ ${n0(hc.calls)} held-out calls) = ${n0(Math.round(turns))} turns × $${hc.per_1000_usd} per 1,000 (${hc.mean_tokens} tokens a turn at $${(+s.price_per_m).toFixed(2)} per million) = $${n0(Math.round(cost))}`;
  const call = HO && HO.demo_call && HO.demo_call.turns && HO.demo_call.turns.length ? HO.demo_call : null;
  const turnsAll = call ? call.turns.map((x) => ({ ...x, wt: wtOf(x) })) : [];
  const hi = call && call.handoff_turn != null ? turnsAll.findIndex((x) => x.i === call.handoff_turn) : -1;
  const shown = call ? turnsAll.slice(Math.max(0, turnsAll.length - 5)) : [];
  const quick = call ? turnsAll.slice(0, Math.max(0, turnsAll.length - 5)) : [];
  const others = call ? (call.other_rules || []) : [];
  const never = others.length && others.every((o) => o.handoff_turn == null);
  const handLine = call ? (never ? "The listener hands off here. The re-ask counter and the transcript rule never do." : `The listener hands off here, at turn ${call.handoff_turn + 1}.`) : "";
  const otherHTML = "";
  return { titleHTML: "If you onboarded me tomorrow, <em>I would chase T-Mobile first.</em>", why, whyFig, estimate, arith, call, shown, quick, all: turnsAll, handLine, otherHTML, others, rule: HO && HO.rule_text,
    scale: Math.max(1, ...turnsAll.map((x) => x.wt.dur)), honest: "A caller to an automated bus information line. Not a T-Mobile call.",
    fits: "The reporting on their rollout says people are kept for the ‘emotionally sensitive’ cases. Deciding which call that is, while it is happening, is the one thing the words do not tell you. And the harder they push toward 75%, the more a wrong ‘keep them with the agent’ costs.",
    notDone: "Not done yet: I have not tested on their calls; mine are from a bus information line recorded in 2006. Week one would be shadow mode on a sample of theirs.",
    credit: HO && HO.credit };
}
// Score per caller turn against the rule's lines; the two rules that never hand off are drawn as flat rows.
function traceHTML(T, id) {
  const n = T.all.length, W = 600, H = 150, PX = W - 120, top = Math.max(3, Math.ceil(Math.max(...T.all.map((t) => t.score || 0)) + 0.5));
  const x = (i) => 12 + (i * (PX - 24)) / Math.max(1, n - 1), y = (v) => 10 + (H - 20) * (1 - Math.min(v, top) / top);
  const pts = T.all.map((t, i) => (t.score == null ? null : [x(i), y(t.score), i]));
  const path = pts.filter(Boolean).map((p, k) => `${k ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");
  const h = T.call.handoff_turn;
  return `<div class="trace" id="${id}">
    <svg viewBox="0 0 ${W} ${H + 18}" role="img" aria-label="Listener upset score per turn, rising to the hand-off line">
      <line class="ln2" x1="0" x2="${PX}" y1="${y(2)}" y2="${y(2)}"/><line class="ln15" x1="0" x2="${PX}" y1="${y(1.5)}" y2="${y(1.5)}"/>
      <text class="lt" x="${PX + 8}" y="${y(2) - 2}">upset now 2.0</text><text class="lt" x="${PX + 8}" y="${y(1.5) + 12}">irritated 1.5</text>
      <path class="tp" d="${path}"/>
      ${T.all.map((t, i) => `<g class="pt${i === h ? " hand" : ""}" data-i="${i}">${t.score == null ? `<circle class="ns" cx="${x(i)}" cy="${y(0)}" r="3"/>` : `<circle cx="${x(i)}" cy="${y(t.score)}" r="${i === h ? 7 : 4.5}"/>`}<text x="${x(i)}" y="${H + 14}" text-anchor="middle">${i + 1}</text></g>`).join("")}
      <line class="hl" data-i="${h}" x1="${x(h)}" x2="${x(h)}" y1="6" y2="${H}"/>
    </svg>
    <div class="never">${T.others.map((o) => `<div><span>${esc(o.name.charAt(0).toUpperCase() + o.name.slice(1))}</span><i></i><b>${o.handoff_turn == null ? "never" : `turn ${o.handoff_turn + 1}`}</b></div>`).join("")}<div class="me"><span>Listener</span><i style="--h:${(h / Math.max(1, n - 1)).toFixed(3)}"></i><b>turn ${h + 1}</b></div></div>
  </div>`;
}
const sysTxt = (t) => t.replace(/\s+([.?,])/g, "$1").replace(/\b([A-Z]{2,}(?: [A-Z]{2,})*)\b/g, (m) => m.charAt(0) + m.slice(1).toLowerCase());
const quickHTML = (T) => `<ol class="quick">${T.quick.map((t, i) => `<li data-q="${i}"><span class="qn">${t.i + 1}</span><span class="qa">${esc(sysTxt(t.agent_said || ""))}</span><span class="qw">“${esc(t.transcript)}”</span><span class="qs">${t.score == null ? "not scored" : f2(t.score)}</span></li>`).join("")}</ol>`;
function turnLane(x, id, scale, hand, play = false) {
  const h = x.rule_state === "hand_off";
  return `<div class="lane tlane${x.i === hand ? " handed" : ""}">
    ${x.agent_said ? `<p class="sys"><span class="k">The system said</span> ${esc(sysTxt(x.agent_said))}</p>` : ""}
    <div class="ln"><b>Turn ${x.i + 1}</b>${play ? playBtn(x.audio, `Play turn ${x.i + 1}`, "sm", id) : ""}</div>
    ${witHTML({ ...x.wt, scale, size: "md", id, labels: true })}
    <div class="rd show"><span class="k trx">The transcript reads</span><span class="txt trx">${esc(x.transcript)}</span>
      <span class="k">Listener upset</span><span class="txt">${x.score == null ? "under 1 s, not scored" : `<b>${f2(x.score)}</b> of 4`}</span><span class="${h ? "no" : "ok"}">${HAND(x.rule_state)}</span>${x.my_label ? `<span class="k">I said</span><span class="txt">${mineTxt(x.my_label)}</span>` : ""}</div>
  </div>`;
}
function closingHTML(T) {
  return `<section class="value stage close" id="tmobile" aria-labelledby="tm-h">
    <p class="vh">My pick, if I were onboarded</p>
    <h2 class="vlead" id="tm-h">If you onboarded me tomorrow, <em>I would chase T-Mobile first.</em></h2>
    <p class="cbody lead1">The tutor is my own use case, which is what the brief asks for. This is where I would sell first, because it is where the voice beat the transcript by the widest margin and a buyer is already spending.</p>
    ${figsHTML(false)}
    <p class="turnline">${esc(TURN)}</p>
    ${T.call ? `<h3 class="ch3">One real call.</h3><p class="strong">${esc(T.honest)}</p>
      <p class="cbody">Every word the caller says is polite and ordinary, while the phone system goes round in circles. The listener's score climbs, and its rule hands the caller to a person at turn ${T.call.handoff_turn + 1}. ${T.others.every((o) => o.handoff_turn == null) ? "The re-ask counter and the transcript rule never do." : ""}</p>
      <div class="cgrid">${traceHTML(T, "trace-z")}<div>${T.rule ? `<p class="calc-note"><b>The listener's rule:</b> ${esc(T.rule)}</p>` : ""}${T.others.map((o) => `<p class="calc-note"><b>${esc(o.name.charAt(0).toUpperCase() + o.name.slice(1))}:</b> ${esc(o.text)}</p>`).join("")}</div></div>
      <div class="lanes tlanes">${T.all.map((x, i) => turnLane(x, `tz-${i}`, T.scale, T.call.handoff_turn, true)).join("")}</div>
      ${T.call.selection_rule ? `<p class="calc-note small">How this call was chosen: ${esc(T.call.selection_rule)}</p>` : ""}` : ""}
    <h3 class="ch3">Why hand-off.</h3>
    <div class="cgrid"><p class="cbody">${esc(T.why)}</p><figure class="cfig"><figcaption>Ranking the caller turns that needed a person</figcaption>${T.whyFig}</figure></div>
    <h3 class="ch3">My estimate.</h3><p class="cbody big">${esc(T.estimate)}</p><p class="arith mono">${esc(T.arith)}</p><p class="calc-note">My estimate from their public numbers.</p>
    <p class="notdone">${esc(T.notDone)}</p>
  </section>`;
}

function vcLane(x, i, scale) {
  return `<div class="lane">
    <div class="ln"><b>Clip ${ORD[i]}</b><span class="num">${GROUP(x)}</span></div>
    ${witHTML({ ...x.wt, scale, size: "lg", id: `vw-${i}`, labels: true })}
    <div class="rd show"><span class="k">The transcript reads</span><span class="txt">${esc(x.transcript)}</span><span class="txt"><b class="heard">${esc(x.label_text)}</b></span></div>
  </div>`;
}

function script(K) {
  const H = K.handoff, P = K.practice, Mo = K.moderation, R = K.ride;
  const sc = [];
  const ch = (i) => ["T-Mobile", "Speaking practice", "Roblox and Discord", "Uber", "T-Mobile first"][i];
  // chapter 1: hand-off
  sc.push({ ch: 0, pane: "h1", title: "Hand the caller <em>to a person?</em>", dur: 6,
    caps: [[0, `Case 1 of 4. ${H.status}`], [3.6, H.M ? "Next, two real callers from that line, with what the listener said and what I said." : "The audio from that line is not in this build."]] });
  if (H.M) {
    const [a, b] = H.M, s = { ch: 0, pane: "h2", title: "Two real callers, <em>ordinary words.</em>", aAt: 0.8 };
    s.bAt = s.aAt + a.wt.dur + 2.4; s.dur = s.bAt + b.wt.dur + 2.6;
    s.caps = [[0, `Caller one. The transcript reads: “${a.transcript}”`],
      [s.aAt + a.wt.dur, `The listener: ${HAND(a.decision)}.${a.my_label ? ` I said: ${mineTxt(a.my_label)}.` : ""}`],
      [s.bAt, `Caller two. The transcript reads: “${b.transcript}”`], [s.bAt + b.wt.dur, `The listener: ${HAND(b.decision)}.${b.my_label ? ` I said: ${mineTxt(b.my_label)}.` : ""}`]];
    s.cues = [{ src: a.audio, at: s.aAt, dur: a.wt.dur, wit: "cw-a" }, { src: b.audio, at: s.bAt, dur: b.wt.dur, wit: "cw-b" }];
    sc.push(s);
  }
  sc.push({ ch: 0, pane: "h3", title: "What <em>came out.</em>", dur: 8,
    caps: [[0, `On ${n0(H.h.turn_ranking.turns)} held-out caller turns the listener ranked the ones that needed a person best, ahead of loudness and of a transcript with or without word timings.`],
      [3.6, H.close]] });
  // chapter 2: speaking practice
  if (P.M && P.M.length === 2) {
    const [a, b] = P.M, s = { ch: 1, pane: "p1", title: "Good enough <em>to pass?</em>", aAt: 2.4 };
    s.bAt = s.aAt + a.wt.dur + 1.2; s.dur = s.bAt + b.wt.dur + 2.2;
    s.caps = [[0, `Case 2 of 4. ${P.open}`], [s.aAt, "Reader one: the listener and the scorer built for the job both pass it."], [s.bAt, "Reader two: both fail it."]];
    s.cues = [{ src: a.audio, at: s.aAt, dur: a.wt.dur, wit: "rw-a" }, { src: b.audio, at: s.bAt, dur: b.wt.dur, wit: "rw-b" }];
    sc.push(s);
  }
  sc.push({ ch: 1, pane: "p2", title: "A tie with <em>the scorer.</em>", dur: 8,
    caps: [[0, "Over all the held-out clips, the listener ranked attempts exactly as well as the scorer built for the job."], [3.4, P.close]] });
  // chapter 3: moderation
  if (Mo.M && Mo.M.length) {
    const s = { ch: 2, pane: "m0", title: "Joking, or <em>real hostility?</em>", caps: [[0, `Case 3 of 4. ${Mo.status} ${STRONG}`]], cues: [] };
    let at = 2.8;
    Mo.M.forEach((x, i) => {
      s.cues.push({ src: x.audio, at, dur: x.wt.dur, wit: `vw-${i}` });
      s.caps.push([at, `Clip ${ORD[i]}. The transcript reads: “${x.transcript}”`]);
      s.caps.push([at + x.wt.dur, `${x.label_text}.`]);
      at += x.wt.dur + 1.1;
    });
    s.caps.push([at - 0.3, Mo.point]); s.dur = at + 4;
    sc.push(s);
  }
  sc.push({ ch: 2, pane: "m1", title: "Joking, or <em>real hostility?</em>", dur: 5.5,
    caps: [[0, Mo.close]] });
  // chapter 4: ride safety
  sc.push({ ch: 3, pane: "u1", title: "Ride safety, <em>after a report.</em>", dur: 6, caps: [[0, `Case 4 of 4. ${R.status}`], [3.5, "There is nothing to play here: I never tested it."]] });
  // chapter 5: the closing pitch
  const T = K.tm;
  const f = { ch: 4, pane: "tf", title: T.titleHTML, dur: 7, caps: [[0, "If you onboarded me tomorrow, I would chase T-Mobile first."], [3.4, "What has been reported about their rollout."]] };
  f.onDraw = (L, root) => countFigs($('[data-pane="tf"]', root), L);
  sc.push(f);
  sc.push({ ch: 4, pane: "tt", title: "Which call <em>is that?</em>", dur: 5, caps: [[0, TURN]] });
  if (T.call) {
    const q = { ch: 4, pane: "t2", title: "One real <em>call.</em>", dur: 6.4, caps: [[0, "Read the words: nothing is wrong."]] };
    q.onDraw = (L, root) => { $$("[data-q]", root).forEach((li) => li.classList.toggle("on", L >= 0.6 + 1.1 * +li.dataset.q)); traceTo(root, "trace-a", Math.floor((L - 0.6) / 1.1)); };
    sc.push(q);
    const s = { ch: 4, pane: "t3a", title: "<em>Listen.</em>", caps: [[0, "Listen."]], cues: [], marks: [] };
    let at = 1;
    T.shown.forEach((x, i) => {
      s.cues.push({ src: x.audio, at, dur: x.wt.dur, wit: `tw-${i}` });
      s.marks.push([at, x.i]);
      if (x.i === T.call.handoff_turn) s.caps.push([at + x.wt.dur, T.handLine]);
      if (x.my_label && x.i !== T.call.handoff_turn) s.caps.push([at, `I labelled this last turn myself: ${x.my_label.handoff ? "hand off" : "stay"}.`]);
      at += x.wt.dur + (x.i === T.call.handoff_turn ? 2.8 : 0.45);
    });
    s.dur = at + 2.4;
    s.onDraw = (L, root) => { let k = T.quick.length - 1; for (const [m, i] of s.marks) if (L >= m) k = i; traceTo(root, "trace-b", k); };
    sc.push(s);
  }
  sc.push({ ch: 4, pane: "t1", title: "Why <em>hand-off.</em>", dur: 6.5, caps: [[0, "Of everything I tested, this is where the voice beat the transcript by the widest margin, and where word timings gave the transcript no help at all."]] });
  sc.push({ ch: 4, pane: "t4", title: "My <em>estimate.</em>", dur: 7.5, caps: [[0, "My estimate from their public numbers: an upper bound, every interaction counted as a voice call."], [4, "I have not tested on their calls. Week one would be shadow mode on a sample of theirs."]] });
  let t = 0;
  for (const s of sc) { s.start = t; t += s.dur; }
  const chapters = [0, 1, 2, 3, 4].map((i) => { const f = sc.filter((s) => s.ch === i); return { label: ch(i), start: f[0].start, end: f[f.length - 1].start + f[f.length - 1].dur }; });
  const cues = sc.flatMap((s) => (s.cues || []).map((c) => ({ ...c, at: s.start + c.at })));
  return { scenes: sc, chapters, cues, total: t };
}

const sc2 = (m) => Math.max(m[0].wt.dur, m[1].wt.dur);
function panes(K) {
  const H = K.handoff, P = K.practice, Mo = K.moderation, R = K.ride;
  const tag = (x) => `${x.who ? `<p class="tagline">${esc(x.who)}</p>` : ""}<span class="status ${x.cls}">${esc(x.status)}</span>`;
  return `
    <div class="pane" data-pane="h1"><div class="cw-two">${tag(H)}<p class="cw-big">${esc(H.open)}</p></div></div>
    ${H.M ? `<div class="pane" data-pane="h2"><div class="lanes">${callLane(H.M[0], "cw-a", sc2(H.M), "Caller one")}${callLane(H.M[1], "cw-b", sc2(H.M), "Caller two")}</div></div>` : ""}
    <div class="pane" data-pane="h3"><div class="cw-figs"><figure class="cfig"><figcaption>Ranking the turns that needed a person</figcaption>${rankFig(H.h)}<p class="vnote">${RANK}</p></figure>
      <figure class="cfig"><figcaption>Whole calls</figcaption>${callsChart(H.h.calls)}</figure></div></div>
    ${P.M && P.M.length === 2 ? `<div class="pane" data-pane="p1"><div class="lanes">${readLane(P.M[0], "rw-a", sc2(P.M))}${readLane(P.M[1], "rw-b", sc2(P.M))}</div></div>` : ""}
    <div class="pane" data-pane="p2"><div class="cw-figs"><figure class="cfig"><figcaption>Ranking attempts that should not pass</figcaption>${tieFig(P.p)}<p class="vnote">${RANK}</p></figure>
      <figure class="cfig"><figcaption>How often the five experts split 3 to 2</figcaption>${splitFig(P.p)}</figure></div></div>
    ${Mo.M && Mo.M.length ? `<div class="pane" data-pane="m0"><p class="strong">${STRONG}</p><div class="lanes">${Mo.M.map((x, i) => vcLane(x, i, Math.max(...Mo.M.map((y) => y.wt.dur)))).join("")}</div></div>` : ""}
    <div class="pane" data-pane="m1"><div class="cw-figs"><div>${tag(Mo)}<p class="noplay">${esc(Mo.point)}</p></div>
      <div><figure class="cfig"><figcaption>What I heard in ${Mo.lb.labelled} clips</figcaption>${labelFig(Mo.lb)}</figure>
      <figure class="cfig" style="margin-top:18px"><figcaption>${Mo.lb.of_those_heard_as_joking} of the ${Mo.lb.from_hostile_videos} clips from videos of strangers being hostile sounded like joking to me</figcaption>${dots(Mo.lb.from_hostile_videos, Mo.lb.of_those_heard_as_joking)}</figure></div></div></div>
    <div class="pane" data-pane="u1"><div class="cw-two">${tag(R)}<p class="cw-big">${esc(R.open)}</p></div></div>
    <div class="pane" data-pane="tf">${figsHTML(true)}</div>
    <div class="pane" data-pane="tt"><p class="turnline st">${esc(TURN)}</p></div>
    <div class="pane" data-pane="t1"><div class="cw-figs"><p class="cw-mid" style="margin-top:0">${esc(K.tm.why)}</p>${K.tm.whyFig}</div></div>
    ${K.tm.call ? `<div class="pane" data-pane="t2"><p class="strong">${esc(K.tm.honest)}</p><div class="cw-figs">${quickHTML(K.tm)}${traceHTML(K.tm, "trace-a")}</div></div>
    <div class="pane" data-pane="t3a"><p class="strong">${esc(K.tm.honest)}</p><div class="cw-figs wide"><div class="lanes tlanes">${K.tm.shown.map((x, i) => turnLane(x, `tw-${i}`, Math.max(...K.tm.shown.map((y) => y.wt.dur)), K.tm.call.handoff_turn)).join("")}</div>${traceHTML(K.tm, "trace-b")}</div></div>` : ""}
    <div class="pane" data-pane="t4"><p class="cw-big">${esc(K.tm.estimate)}</p><p class="calc-note">My estimate from their public numbers.</p><p class="notdone">${esc(K.tm.notDone)}</p></div>`;
}

function stageHTML(K, X) {
  const secs = Math.round(X.total);
  return `<section class="stage cstage" id="cstage" tabindex="-1" aria-roledescription="walkthrough" aria-label="Walkthrough of the four cases and the one I would chase first, ${secs} seconds">
    <div class="st-top"><span class="sn" id="csn">1 / 5</span><h2 id="cst-title">${X.scenes[0].title}</h2></div>
    <div class="st-body">${panes(K)}</div>
    <p class="caption" id="ccap" aria-live="polite"><span class="cs">Caption</span><span id="ccap-t">${esc(X.scenes[0].caps[0][1])}</span></p>
    <div class="endrow"><p class="endtitle">If you onboarded me tomorrow, I would chase <em>T-Mobile first.</em></p>
      <nav class="doors" aria-label="Go further"><a href="#cases" data-go="tmobile">The case for T-Mobile</a><a href="#cases" data-go="fit">The three fit rules</a></nav>
      <button type="button" class="rp2" id="crp2">${ICON.replay}Replay</button></div>
    <div class="poster"><button type="button" class="bigplay" id="cplay"><span class="pc">${ICON.play}</span>Play the walkthrough <span class="t">· ${secs} s</span></button>
      <p class="pn">Real clips where I may play them. Captions carry it with the sound off.</p></div>
    <div class="st-ctl">
      <button type="button" class="pp" id="cpp" aria-label="Play the walkthrough">${ICON.play}</button>
      <div class="dots" role="group" aria-label="Cases">${X.chapters.map((c, i) => `<button type="button" data-chap="${i}" aria-label="Case ${i + 1}: ${esc(c.label)}"><i></i><span>${i + 1} ${esc(c.label)}</span></button>`).join("")}</div>
      <span class="cd" id="ccd" aria-label="Time left">${fmt(X.total)}</span>
      <button type="button" class="rp" id="crp" aria-label="Replay from the start">${ICON.replay}<span>Replay</span></button>
    </div>
  </section>`;
}

class Engine {
  constructor(X, root) {
    this.X = X; this.root = root; this.t = 0; this.playing = false; this.started = false;
    this.audio = X.cues.map((c) => { const a = new Audio(); a.preload = "auto"; a.src = c.src; return a; });
    this.frame = this.frame.bind(this); this.raf = requestAnimationFrame(this.frame);
    this.ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => this.fit()) : null;
    if (this.ro) $$(".pane", root).forEach((p) => this.ro.observe(p));
  }
  fit() { const b = $(".st-body", this.root), p = $(".pane.show", this.root); if (b && p) b.style.height = `${p.scrollHeight}px`; }
  sceneAt(t) { const s = this.X.scenes; for (let i = s.length - 1; i >= 0; i--) if (t >= s[i].start) return i; return 0; }
  play() { stopAudio(); if (this.t >= this.X.total - 0.05) this.seek(0); this.started = true; this.playing = true; this.last = performance.now(); this.root.classList.add("started"); this.ctl(); }
  pause() { this.playing = false; this.audio.forEach((a) => a.pause()); this.ctl(); }
  toggle() { this.playing ? this.pause() : this.play(); }
  seek(t) { this.t = Math.max(0, Math.min(this.X.total, t)); this.audio.forEach((a) => { a.pause(); try { a.currentTime = 0; } catch { /* not loaded */ } }); }
  jump(i) { this.seek(this.X.chapters[i].start); if (!this.playing) this.play(); }
  ctl() {
    const pp = $("#cpp", this.root), end = this.t >= this.X.total - 0.05 && !this.playing && this.started;
    pp.innerHTML = this.playing ? ICON.pause : end ? ICON.replay : ICON.play;
    pp.setAttribute("aria-label", this.playing ? "Pause the walkthrough" : end ? "Play the walkthrough again" : "Play the walkthrough");
  }
  stop() { cancelAnimationFrame(this.raf); if (this.ro) this.ro.disconnect(); this.audio.forEach((a) => { a.pause(); a.src = ""; }); }
  frame(now) {
    if (this.playing) { this.t += Math.min(0.1, (now - this.last) / 1000); this.last = now; if (this.t >= this.X.total) { this.t = this.X.total; this.pause(); } }
    this.draw(); this.sync(); this.raf = requestAnimationFrame(this.frame);
  }
  sync() {
    this.X.cues.forEach((c, i) => {
      const a = this.audio[i], local = this.t - c.at, inside = this.playing && local >= 0 && local < c.dur;
      if (inside) { if (a.paused && !a.ended) { try { a.currentTime = Math.max(0, local); } catch { /* not loaded */ } a.play().catch(() => {}); } else if (Math.abs(a.currentTime - local) > 0.3) { try { a.currentTime = local; } catch { /* seeking */ } } }
      else if (!a.paused) a.pause();
      const w = $(`#${c.wit}`, this.root);
      if (w) { setWit(w, this.started && local >= 0 ? local : -1); witPlaying(w, inside); }
    });
  }
  draw() {
    const X = this.X, t = this.t, i = this.sceneAt(t), s = X.scenes[i], L = t - s.start, root = this.root;
    if (s.onDraw) s.onDraw(L, root);
    if (this.drawn !== i) {
      this.drawn = i;
      $("#cst-title", root).innerHTML = s.title;
      $("#csn", root).textContent = `${s.ch + 1} / ${X.chapters.length}`;
      $$(".pane", root).forEach((p) => p.classList.toggle("show", p.dataset.pane === s.pane));
      $$("[data-chap]", root).forEach((b, j) => { if (j === s.ch) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current"); });
      this.fit();
    }
    $$("[data-chap]", root).forEach((b, j) => { const c = X.chapters[j]; b.style.setProperty("--f", Math.max(0, Math.min(1, (t - c.start) / (c.end - c.start))).toFixed(3)); });
    root.classList.toggle("ended", this.started && !this.playing && t >= X.total - 0.05);
    const cd = $("#ccd", root), left = fmt(X.total - t); if (cd.textContent !== left) cd.textContent = left;
    let cap = s.caps[0][1]; for (const [at, txt] of s.caps) if (L >= at - 1e-6) cap = txt;
    if (cap !== this.cap) { this.cap = cap; $("#ccap-t", root).textContent = cap; }
  }
}

// ---------------------------------------------------------------- cards, fit rules, cost and value
function cardsHTML(K) {
  const H = K.handoff, P = K.practice, Mo = K.moderation, R = K.ride;
  const head = (x) => `<div class="cc-h"><h3>${esc(x.title)}</h3>${x.who ? `<p class="tagline">${esc(x.who)}</p>` : ""}<span class="status ${x.cls}">${esc(x.status)}</span></div>`;
  return `<section class="ccards" aria-label="The four cases, to read">
    <article class="ccard" id="case-handoff">${head(H)}<div class="cc-b"><div class="wtext"><p>${esc(H.open)}</p><p>${esc(H.close)}</p></div>
      <div class="cfigs"><figure class="cfig"><figcaption>Ranking the turns that needed a person</figcaption>${rankFig(H.h)}<p class="vnote">${RANK}</p></figure><figure class="cfig"><figcaption>Whole calls</figcaption>${callsChart(H.h.calls)}</figure></div></div></article>
    <article class="ccard" id="case-practice">${head(P)}<div class="cc-b"><div class="wtext"><p>${esc(P.open)}</p><p>${esc(P.close)}</p><p>${esc(P.extra)}</p></div>
      <div class="cfigs"><figure class="cfig"><figcaption>Ranking attempts that should not pass</figcaption>${tieFig(P.p)}</figure><figure class="cfig"><figcaption>How often the five experts split 3 to 2</figcaption>${splitFig(P.p)}</figure></div></div></article>
    <article class="ccard" id="case-moderation">${head(Mo)}<div class="cc-b"><div class="wtext"><p>${esc(Mo.open)}</p><p>${esc(Mo.close)}</p>${Mo.M && Mo.M.length ? `<p class="muted small">The three clips in the walkthrough: ${STRONG.charAt(0).toLowerCase() + STRONG.slice(1)} Sources: ${Mo.M.map((x, i) => `<a href="${esc(x.source_url)}" target="_blank" rel="noopener noreferrer">clip ${ORD[i]}</a>`).join(", ")}.</p>` : ""}</div>
      <div class="cfigs"><figure class="cfig"><figcaption>What I heard in ${Mo.lb.labelled} clips</figcaption>${labelFig(Mo.lb)}</figure></div></div></article>
    <article class="ccard compact" id="case-ride">${head(R)}<div class="cc-b"><div class="wtext"><p>${esc(R.open)}</p></div></div></article>
  </section>`;
}

function fitHTML(F) {
  const tie = ["Roblox and Discord: I could not make the call myself.", "T-Mobile: the signal was in neither the words nor the timing.", "Uber: nothing has to happen in the turn, so the transcript can wait and win."];
  const go = ["moderation", "handoff", "ride"];
  return `<section class="fit" id="fit"><h2 class="h">What makes a problem fit this model</h2><ol>${F.map((r, i) => `<li>${esc(r)}${tie[i] ? `<a class="from" href="#cases" data-go="${go[i]}">${esc(tie[i])}</a>` : ""}</li>`).join("")}</ol></section>`;
}

// The next idea: buy a second human rating only where the model predicts raters will split.
function nextHTML(p) {
  const c = p && p.calibration; if (!c) return "";
  const pcr = (v) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}`;
  return `<section class="nextidea" id="next" aria-labelledby="next-h">
    <h2 class="h" id="next-h">My next idea, and who would pay</h2>
    <div class="cc-b"><div class="wtext"><p>The model's probability is the share of listeners who would give an answer. In my first study, when that share sat near one half, five experts split 3 to 2 on ${pcr(c.mid_band_split)}% of clips; when it was high, on ${pcr(c.high_band_split)}%. So buy a second human rating only where the model predicts a split.</p>
      <p>Who pays: whoever runs data operations where people rate speech by the hour: annotation vendors, and teams evaluating voice models. It would apply to Hume's own rating collection too.</p></div>
      <figure class="cfig"><figcaption>How often the five experts split 3 to 2</figcaption>${splitFig(p)}</figure></div>
  </section>`;
}

// ---------------------------------------------------------------- the page
export function renderCases(main) {
  const D = S.D, C = D.cases.other, M = D.cases.media, s = D.summary;
  if (!C) { main.innerHTML = `<div class="page"><p class="pending">The other use cases are not in this build.</p></div>`; return; }
  const K = model(C, M, D.cases.vc, D.cases.handoff);
  K.tm = closing(C, s, D.cases.handoff);
  const X = script(K);
  main.innerHTML = `<div class="page">
    <header class="phead"><h1>Other use <em>cases.</em></h1><p class="lede">Before the tutor, I went through four other ideas. One worked, one tied a tool built for the job, one I dropped after listening to the clips myself, and one I dropped before testing anything. The companies are who I had in mind as the buyer. None of this is their data and none of them were involved.</p></header>
    ${stageHTML(K, X)}
    ${cardsHTML(K)}
    ${fitHTML(C.fit_rules)}
    ${nextHTML(C.speaking_practice)}
    <p class="backlink">What the tutor case costs and returns is on <a href="#start">Start</a>.</p>
    ${closingHTML(K.tm)}
    <p class="credit small muted">${esc(K.handoff.credit || "Caller recordings: the Let's Go bus information line, Carnegie Mellon University, used under the Let's Go Database licence; callers are anonymous members of the public.")}</p>
  </div>`;
  if (E) E.stop();
  const root = $("#cstage");
  mountWit(main);
  E = new Engine(X, root);
  $("#cplay").onclick = () => { E.play(); $("#cpp").focus(); };
  $("#cpp").onclick = () => E.toggle();
  $("#crp").onclick = () => { E.seek(0); E.play(); };
  $("#crp2").onclick = () => { E.seek(0); E.play(); $("#cpp").focus(); };
  $$("[data-chap]", root).forEach((b) => (b.onclick = () => E.jump(+b.dataset.chap)));
  root.onkeydown = (e) => {
    if (e.target.closest("a, input")) return;
    const c = X.scenes[E.sceneAt(E.t)].ch;
    if (e.key === " " && !e.target.closest("button")) { e.preventDefault(); E.toggle(); }
    if (e.key === "ArrowRight") { e.preventDefault(); E.jump(Math.min(X.chapters.length - 1, c + 1)); }
    if (e.key === "ArrowLeft") { e.preventDefault(); E.jump(Math.max(0, c - 1)); }
  };
  if (K.tm.call) traceTo(main, "trace-z", 99);
  main.onclick = (e) => {
    const go = e.target.closest("[data-go]");
    if (e.target.closest("[data-play]") && E) E.pause();
    if (go) { e.preventDefault(); const el = document.getElementById(["fit", "tmobile"].includes(go.dataset.go) ? go.dataset.go : `case-${go.dataset.go}`); if (el) el.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }); }
  };
  stopAudio();
}
export function leaveCases() { if (E) { E.stop(); E = null; } }
document.addEventListener("visibilitychange", () => { if (document.hidden && E && E.playing) E.pause(); });
