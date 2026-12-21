// Agreement view: my 60 blind labels against the rule (a consistency check), every disagreement with its words in
// time, then the large test against five experts on 1,090 held-out clips, how far it holds, and the limits.
import { S, esc, playBtn, f2, n0, pct, sgn, actionWord, scoreline, sFmt, clipNo } from "./ui.js";
import { witHTML, mountWit } from "./wit.js";

const HEARD = { confident: "sounds sure", struggling: "struggling", between: "in between", unsure: "not sure" };
const nOf = (x, n) => (x <= 1 ? Math.round(x * n) : x);
const clear = (v) => v[1] > 0 || v[2] < 0;
const KAPPA = "agreement beyond chance (kappa)";

function item(a, i, tag = null) {
  const id = `wa-${a.clip}`;
  return `<li class="dis${tag ? " pinned" : ""}" id="clip-${a.clip}">
    ${tag ? `<p class="pintag"><b>${esc(tag[0])}</b> ${esc(tag[1])}</p>` : ""}
    ${playBtn(a.audio, `Play clip ${i + 1}: ${a.transcript}`, "", id)}
    <div>
      ${witHTML({ ...a.wt, size: "md", id })}
      <p class="reads" style="margin-top:10px"><span class="k">The tutor reads</span>&nbsp; ${esc(a.transcript)}</p>
      <div class="lab"><span class="mono xs muted">clip ${esc(clipNo(a.clip))}</span><span>I heard: <b>${esc(HEARD[a.kind] || a.kind)}</b> · Ease off? <b>${a.slow_down ? "Yes" : "No"}</b></span>
        <span>Rule <b>${actionWord(a.action)}</b></span>
        ${a.fluency_mean !== null && a.fluency_mean !== undefined ? `<span>Experts' fluency <b>${(+a.fluency_mean).toFixed(1)} of 10</b></span>` : ""}
        <span>Pauses-and-speed rule <b>${actionWord(a.timing_action)}</b></span><span>Transcript with timings <b>${actionWord(a.judge_action)}</b></span></div>
    </div>
    <div class="dscore"><p class="k" style="margin-bottom:6px">Struggle score</p>${scoreline(a.S)}</div>
  </li>`;
}

// Forest plot: rows [{label, sub, v:[point, lo, hi], main, flat}], with a numeric axis and an optional zero line.
function forest(rows, { unit, zero = false, ends = null, digits = 2 }) {
  const lo = Math.min(...rows.map((r) => r.v[1]), zero ? 0 : Infinity), hi = Math.max(...rows.map((r) => r.v[2]), zero ? 0 : -Infinity);
  const span = hi - lo, step = span > 0.8 ? 0.2 : span > 0.3 ? 0.1 : 0.05;
  const a = Math.floor((lo - span * 0.04) / step) * step, b = Math.ceil((hi + span * 0.04) / step) * step;
  const X = (v) => `${(100 * (v - a)) / (b - a)}%`;
  const ticks = []; for (let t = a; t <= b + 1e-9; t += step) ticks.push(+t.toFixed(3));
  const grid = ticks.map((t) => `<i class="gl" style="left:${X(t)}"></i>`).join("") + (zero ? `<i class="z" style="left:${X(0)}"></i>` : "");
  const fmt = (v) => (zero ? sgn(v, digits) : v.toFixed(digits));
  return `<div class="forest" role="table" aria-label="${esc(unit)}">
    ${rows.map((r) => `<div class="fr ${r.main ? "main" : ""} ${r.flat ? "flat" : ""}" role="row">
      <div class="fl" role="rowheader">${r.label}${r.sub ? `<small>${r.sub}</small>` : ""}</div>
      <div class="fp" role="cell" aria-label="${fmt(r.v[0])}${r.flat ? "" : `, 95% range ${fmt(r.v[1])} to ${fmt(r.v[2])}`}">${grid}${r.flat ? "" : `<i class="ci" style="left:${X(r.v[1])};width:calc(${X(r.v[2])} - ${X(r.v[1])})"></i>`}<i class="pt" style="left:${X(r.v[0])}"></i></div>
      <div class="fv" role="cell">${fmt(r.v[0])}${r.flat ? "" : `<small>${fmt(r.v[1])} to ${fmt(r.v[2])}</small>`}</div></div>`).join("")}
    <div class="sp"></div><div class="ax">${ticks.map((t) => `<span style="left:${X(t)}">${zero && t > 0 ? "+" : ""}${t.toFixed(step < 0.1 ? 2 : 1)}</span>`).join("")}</div><div class="sp"></div>
    <div class="sp"></div><div class="axl">${esc(unit)}</div><div class="sp"></div>
    ${ends ? `<div class="sp"></div><div class="ends"><span>${ends[0]}</span><span>${ends[1]}</span></div><div class="sp"></div>` : ""}
  </div>`;
}

export function renderAgree(main) {
  const D = S.D, s = D.summary, o = s.own60, h = s.heldout, t = o.table, A = D.agreement, au = s.audit, tr = s.truth, c = s.costs;
  const heEaseRuleCarry = A.filter((a) => a.slow_down && a.action === "carry_on").sort((x, y) => x.S - y.S);
  const heCarryRuleEase = A.filter((a) => !a.slow_down && a.action === "ease_off").sort((x, y) => y.S - x.S);
  const mid = heCarryRuleEase.filter((a) => a.band === "mid").length;
  // the clips the video points at: the win (from the tour data, tagged only if its description holds) and the miss
  // (of the rule's needless ease-offs, the one I heard as sounding sure with the highest chance of "slow")
  const words = (x) => String(x || "").toLowerCase().replace(/[^a-z' ]/g, " ").split(/\s+/).filter(Boolean).join(" ");
  const winClip = A.find((a) => D.tour && a.clip === D.tour.ease);
  const win = winClip && words(winClip.transcript) === words(winClip.script) && winClip.kind === "struggling" && winClip.action === "ease_off" && winClip.judge_action === "carry_on" && winClip.timing_action === "ease_off" ? winClip : null;
  const miss = heCarryRuleEase.filter((a) => a.kind === "confident").sort((x, y) => y.answers.pace.Slow - x.answers.pace.Slow)[0] || null;
  if (miss) heCarryRuleEase.splice(heCarryRuleEase.indexOf(miss), 1), heCarryRuleEase.unshift(miss);
  const split = A.filter((a) => (a.kind === "confident" && a.slow_down) || (a.kind === "struggling" && !a.slow_down)).length;
  const br = s.band_rule;
  const ag = (x) => `${nOf(x.agree ?? x.agree_n, o.n)} of ${o.n}`;
  const tb = h.tables;

  // the large test
  const costRows = [
    { label: "The listener's rule", sub: `struggle score at or over ${f2(s.T)}`, v: h.cost.rule, main: true },
    { label: "Pauses-and-speed model", sub: "word timings, gaps and speed", v: h.cost.timing_rule },
    { label: "Transcript with timings", sub: "a language model asked if it was easy to understand", v: h.cost.judge_rule },
  ];
  if (au) {
    costRows.push({ label: "Transcript judge, matched question", sub: "asked if the learner is struggling to get the words out", v: au.judge_matched.cost_other });
    costRows.push({ label: "Pronunciation scorer, sentence given", sub: `purpose-built; ${n0(au.azure_script.rows_used)} clips with a stored answer`, v: au.azure_script.cost_other });
    costRows.push({ label: "Pronunciation scorer, no sentence", sub: `${n0(au.azure_noscript.rows_used)} clips`, v: au.azure_noscript.cost_other });
  }
  costRows.push({ label: "Ease off for everyone", v: h.cost.ease_all, flat: false }, { label: "Ease off for no one", v: h.cost.ease_none });
  const diffRows = [
    { label: "against pauses and speed", v: h.cost.rule_minus_timing, main: true },
    { label: "against transcript with timings", v: h.cost.rule_minus_judge },
  ];
  if (au) diffRows.push(
    { label: "against the matched-question judge", v: au.judge_matched.cost_hume_minus_other },
    { label: "against the pronunciation scorer", sub: `sentence given, ${n0(au.azure_script.rows_used)} clips`, v: au.azure_script.cost_hume_minus_other },
    { label: "against the pronunciation scorer", sub: `no sentence, ${n0(au.azure_noscript.rows_used)} clips`, v: au.azure_noscript.cost_hume_minus_other });
  const acc = h.cost_accuracy_truth;

  // sensitivity
  let sens = "";
  if (au && au.sensitivity) {
    const truths = Object.keys(au.sensitivity), ratios = Object.keys(au.sensitivity[truths[0]]);
    const nClear = au.sensitivity_cells_clear_of_zero, nCells = truths.length * ratios.length;
    const neg = truths.reduce((m, k) => m + ratios.filter((r) => au.sensitivity[k][r][2] < 0).length, 0);
    const aucWins = Object.values(au.auc_diff_by_truth).filter((v) => v[1] > 0).length;
    sens = `<h3 class="k" style="margin-top:36px">Change the truth or the costs</h3>
      <p class="prose">Each cell is the listener's rule cost per turn minus the pauses-and-speed rule's, with every line refitted on the development clips for that cell. Shaded: the 95% range stays below zero, so the listener's rule is cheaper there. Outlined: the cell chosen before the test.</p>
      <div class="scroll-x" style="margin-top:14px"><table class="sens"><thead><tr><th scope="col">Needs easing when…</th>${ratios.map((r) => `<th scope="col">missed : needless = ${r} : 1</th>`).join("")}</tr></thead><tbody>
      ${truths.map((k) => `<tr><th scope="row">${esc(k)}</th>${ratios.map((r) => { const v = au.sensitivity[k][r]; return `<td class="${v[2] < 0 ? "clear" : ""} ${k === truths[0] && +r === c.miss / c.needless ? "pre" : ""}">${sgn(v[0])}<br><span class="muted">${sgn(v[1])} to ${sgn(v[2])}</span></td>`; }).join("")}</tr>`).join("")}
      </tbody></table></div>
      <p class="prose" style="margin-top:14px">The listener's rule is clearly cheaper in <b>${neg} of ${nCells}</b> cells and clearly dearer in ${nClear - neg}; in the rest the range includes zero. Ranking learners by the struggle score beats the pauses-and-speed model, with a range clear of zero, under ${aucWins} of ${Object.keys(au.auc_diff_by_truth).length} of these definitions. The ranges leave out the uncertainty of refitting the lines.</p>`;
  }

  // one figure for the large test: per way of deciding, caught of those who needed easing and needless ease-offs
  const nFine = h.n - h.n_need;
  const figRows = [
    { label: "The listener's rule", t: tb.rule, main: true },
    { label: "Pauses-and-speed model", t: tb.timing_rule },
    ...(au ? [{ label: "Purpose-built pronunciation scorer", sub: `${n0(au.azure_script.n)} clips with a stored answer`, t: au.azure_script.table_other, n: au.azure_script.n, need: au.azure_script.n_need }] : []),
    ...(au ? [{ label: "Transcript judge, matched question", t: au.judge_matched.table_other }] : []),
    { label: "Transcript with timings", t: tb.judge_rule },
  ];
  const fig = `<div class="bigfig" role="table" aria-label="Caught and needless ease-offs per way of deciding">
    <div class="bf-h" role="row"><span></span><span>Caught, of the ${n0(h.n_need)} who needed easing <i>more is better</i></span><span>Needless ease-offs, of the ${n0(nFine)} who were fine <i>fewer is better</i></span></div>
    ${figRows.map((r) => { const need = r.need || h.n_need, fine = (r.n || h.n) - need; return `<div class="bf-r ${r.main ? "main" : ""}" role="row">
      <span class="bf-l" role="rowheader">${r.label}${r.sub ? `<small>${r.sub}</small>` : ""}</span>
      <span class="bf-c" role="cell"><span class="bar"><i style="--v:${(r.t.caught / need).toFixed(4)}"></i></span><b>${n0(r.t.caught)}</b></span>
      <span class="bf-c nd" role="cell"><span class="bar"><i style="--v:${(r.t.needless / fine).toFixed(4)}"></i></span><b>${n0(r.t.needless)}</b></span></div>`; }).join("")}
  </div>`;
  const neg = au && au.sensitivity ? Object.keys(au.sensitivity).reduce((m, k) => m + Object.values(au.sensitivity[k]).filter((v) => v[2] < 0).length, 0) : null;
  const nCells = au && au.sensitivity ? Object.keys(au.sensitivity).length * Object.keys(au.sensitivity[Object.keys(au.sensitivity)[0]]).length : null;
  const d = h.cost.rule_minus_timing;

  main.innerHTML = `<div class="page">
  <header class="phead">
    <h1>Agreement <em>view.</em></h1>
    <p class="lede">I labelled ${o.n} learner clips blind, then the rule made its own call: we agree on ${ag(o)}.</p>
    <p class="small muted" style="max-width:760px;margin-top:10px">I answered two questions per clip: how the learner sounded, and whether a tutor should ease off. On ${split} of ${o.n} my two answers point different ways; they are shown as I gave them.</p>
  </header>

  <section class="ag-top">
    <div>
      <h3 class="k">My answer against the rule</h3>
      <div class="cm" role="table" aria-label="My answer against the rule">
        <span></span><span class="ch">Rule: ease off</span><span class="ch">Rule: carry on</span>
        <span class="rh">I said ease off</span>
        <span class="cell agree"><span class="n">${t.both_ease}</span><span class="d">we agree</span></span>
        <a class="cell dis" href="#agreement/a"><span class="n">${t.he_ease_rule_carry}</span><span class="d">the rule carried on: listen</span></a>
        <span class="rh">I said carry on</span>
        <a class="cell dis" href="#agreement/b"><span class="n">${t.he_carry_rule_ease}</span><span class="d">the rule eased off: listen</span></a>
        <span class="cell agree"><span class="n">${t.both_carry}</span><span class="d">we agree</span></span>
      </div>
    </div>
    <p class="callout">Read this as a consistency check, not a test. These ${o.n} clips were also used when the struggle score was chosen, and they were picked in equal thirds from the experts' ${s.bands.join(", ")} bands, so clear cases are common. A rule that eases off unless the experts rated the clip high agrees with me ${br.agree_n} times in ${br.n}, about as often as the listener's rule (${ag(o)}). The large test below is the one that counts.</p>
  </section>

  <section class="sec" id="dis">
    ${win ? `<h3 class="k" style="margin-bottom:8px">Pinned: the clip the video points at</h3><ul class="dlist">${item(win, 0, ["The win", "Transcript word for word correct. I marked it struggling. The rule eased off; a language model reading the transcript with timings said carry on. A pauses-and-speed model also caught it."])}</ul>` : ""}
    <h2 class="h"${win ? ' style="margin-top:36px"' : ""}>Where the rule and I disagree</h2>
    <h3 class="k" id="dis-a" style="margin-top:20px">I said ease off, the rule carried on · ${heEaseRuleCarry.length}</h3>
    <ul class="dlist">${heEaseRuleCarry.map((a, i) => item(a, i)).join("") || `<li class="muted">None.</li>`}</ul>
    <h3 class="k" id="dis-b" style="margin-top:36px">I said carry on, the rule eased off · ${heCarryRuleEase.length}</h3>
    <p class="small muted" style="max-width:760px;margin-bottom:8px">${mid} of these ${heCarryRuleEase.length} came from the experts' middle band: slow, careful readers. The pauses-and-speed rule and the transcript rule ease off on most of the same clips.</p>
    <ul class="dlist">${heCarryRuleEase.map((a, i) => item(a, i + heEaseRuleCarry.length, a === miss ? ["The miss", "A slow, steady reader I marked fine; the rule eased off. At a slow pace it does not separate careful from stuck."] : null)).join("")}</ul>
  </section>

  <section class="sec">
    <h2 class="h">The large test: ${n0(h.n)} held-out clips, ${tr.experts} experts each</h2>
    <p class="prose">A learner needs easing when fewer than ${tr.k} of ${tr.experts} experts scored their fluency ${tr.at} or more: ${n0(h.n_need)} of ${n0(h.n)}. Each way of deciding had its line set on separate development clips.</p>
    ${fig}
    <div class="holds">
      <h3 class="k">How far this holds</h3>
      <p>Counting a missed learner as ${c.miss} times worse than a needless ease-off, the listener's rule costs less per turn than pauses and speed (${sgn(d[0], 3)}, range ${sgn(d[1], 3)} to ${sgn(d[2], 3)}). That edge is narrow: judged by pronunciation accuracy instead of fluency there is no difference (${sgn(acc.rule_minus_timing[0], 3)}, range ${sgn(acc.rule_minus_timing[1], 3)} to ${sgn(acc.rule_minus_timing[2], 3)})${neg !== null ? `; across ${nCells} settings of truth and cost it is clear in ${neg}` : ""}${au ? `; and a purpose-built pronunciation scorer ties the listener (${sgn(au.azure_script.cost_hume_minus_other[0], 3)}, range ${sgn(au.azure_script.cost_hume_minus_other[1], 3)} to ${sgn(au.azure_script.cost_hume_minus_other[2], 3)}). The listener's case is that its questions are plain words you can change in a minute, not that it hears better than a scorer built for the job` : ""}.</p>
    </div>
  </section>

  <section class="sec">
    <h2 class="h">Limits</h2>
    <ul class="limits">
      <li>The learners read sentences aloud. A live conversation is harder to hear than read-aloud speech.</li>
      <li>Every learner in this corpus has the same first language.</li>
      <li>One labeller: me. The ${o.n} clips came in equal thirds from three expert bands, not at random.</li>
      <li>The corpus is public and may be in the listener model's training data.</li>
      <li>The held-out clips had been analysed in earlier steps before this rule was tested on them, and the choice of fluency as the main truth came after that look.</li>
    </ul>
  </section>

  <details class="sec method" id="method">
    <summary><h2 class="h">Method and full numbers</h2><span class="muted small">agreement table, cost per turn with ranges, paired differences, every truth and cost</span></summary>
    <h3 class="k" style="margin-top:24px">How often each way of deciding agrees with me (own ${o.n})</h3>
    <table class="cmp"><thead><tr><th scope="col">Decided by</th><th scope="col">Agrees with me</th><th scope="col">${KAPPA}</th></tr></thead><tbody>
      <tr class="main"><th scope="row">The listener's rule</th><td class="num">${ag(o)}</td><td class="num">${f2(o.kappa)}</td></tr>
      <tr><th scope="row">Ease off unless the experts rated the clip high<small>needs the experts' scores, which a live tutor never has</small></th><td class="num">${br.agree_n} of ${br.n}</td><td class="num">${f2(br.kappa)}</td></tr>
      <tr><th scope="row">Pauses-and-speed rule</th><td class="num">${ag(o.timing_rule)}</td><td class="num">${f2(o.timing_rule.kappa)}</td></tr>
      <tr><th scope="row">Transcript with timings</th><td class="num">${ag(o.judge_rule)}</td><td class="num">${f2(o.judge_rule.kappa)}</td></tr>
      ${au ? `<tr><th scope="row">Transcript judge, matched question</th><td class="num">${au.own60.judge_matched.agree_n} of ${au.own60.judge_matched.n}</td><td class="num">${f2(au.own60.judge_matched.kappa)}</td></tr>
      <tr><th scope="row">Pronunciation scorer<small>only ${au.own60.azure_script.n} of the ${o.n} have a stored answer; the listener's rule agrees on ${au.own60.azure_script.hume_same_clips.agree_n} of those</small></th><td class="num">${au.own60.azure_script.azure.agree_n} of ${au.own60.azure_script.n}</td><td class="num">${f2(au.own60.azure_script.azure.kappa)}</td></tr>` : ""}
    </tbody></table>
    <h3 class="k" style="margin-top:32px">Cost per learner turn</h3>
    <p class="prose">Carrying on past a learner who needs easing costs ${c.miss}; a needless ease-off costs ${c.needless}. Lower is better. The bars are 95% ranges from resampling ${au ? `the ${n0(au.judge_matched.n_speakers)} held-out speakers` : "held-out speakers"} 2,000 times.</p>
    ${forest(costRows, { unit: `cost per turn (missed learner = ${c.miss}, needless ease-off = ${c.needless})` })}
    <h3 class="k" style="margin-top:32px">The listener's rule minus each other way, paired on the same clips</h3>
    ${forest(diffRows, { unit: "difference in cost per turn", zero: true, digits: 3, ends: ["← the listener's rule is cheaper", "the other way is cheaper →"] })}
    <p class="prose" style="margin-top:16px">Where a range crosses the zero line there is no clear difference.</p>
    ${sens}
  </details></div>`;
  mountWit(main);
}

// #agreement/a and #agreement/b scroll to the disagreement lists.
addEventListener("hashchange", () => {
  const m = /^#agreement\/(a|b)$/.exec(location.hash);
  if (m) setTimeout(() => { const el = document.getElementById(`dis-${m[1]}`); if (el) { el.scrollIntoView({ block: "start" }); el.setAttribute("tabindex", "-1"); el.focus({ preventScroll: true }); } }, 30);
});
