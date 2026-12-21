// Agreement view: the rule against my own blind labels (60 clips), disagreements surfaced, then the large test
// against five experts on the held-out clips, then the limits.
import { S, esc, gauge, signals, playBtn, f2, pct, actionWord } from "./ui.js";

const KIND = { confident: "sounds sure", struggling: "struggling", between: "in between", unsure: "not sure" };
const n60 = (x, n) => (x <= 1 ? Math.round(x * n) : x);
const share = (x, n) => (x <= 1 ? x : x / n);
const sgn = (v) => (v < 0 ? "−" : v > 0 ? "+" : "") + Math.abs(v).toFixed(2);

function item(a) {
  const s = signals(a.answers), ex = a.fluency_mean !== null && a.fluency_mean !== undefined;
  return `<li class="dis">
    ${playBtn(a.audio, `Play clip: ${a.transcript}`)}
    <div class="dis-main">
      <div class="dis-tx">${esc(a.transcript)}</div>
      <div class="dis-lab small"><span><span class="muted">I heard</span> ${esc(KIND[a.kind] || a.kind)}</span>${ex ? `<span><span class="muted">Experts</span> fluency ${(+a.fluency_mean).toFixed(1)} of 10</span>` : ""}<span><span class="muted">Timing rule</span> ${actionWord(a.timing_action)}</span><span><span class="muted">Transcript rule</span> ${actionWord(a.judge_action)}</span></div>
      <div class="dis-sig num small muted"><span>Hesitant ${pct(s.hesitant)}</span><span>Struggling ${pct(s.struggling)}</span><span>Sure ${f2(s.sure)} of 4</span><span>Pace ${s.pace.toLowerCase()}</span><span>Pauses ${pct(s.pauses)}</span></div>
    </div>
    <div class="dis-s"><span class="num">S ${f2(a.S)}</span>${gauge(a.S, S.D.summary.T, { size: "sm", label: false })}</div>
  </li>`;
}

function costChart(c) {
  const rows = [["rule", "The rule (listener)", true], ["timing_rule", "Timing-only rule"], ["judge_rule", "Transcript with timings"], ["ease_all", "Ease off for everyone"], ["ease_none", "Ease off for no one"]];
  const max = Math.max(...rows.map(([k]) => c[k][2])) * 1.08;
  const x = (v) => `${(100 * v) / max}%`;
  return `<div class="cost" role="table" aria-label="Cost per turn of each rule, with 95% intervals">
    ${rows.map(([k, label, main]) => `<div class="crow ${main ? "main" : ""}" role="row">
      <span class="cname" role="rowheader">${label}</span>
      <span class="cplot" role="cell" aria-label="${c[k][0].toFixed(2)}, interval ${c[k][1].toFixed(2)} to ${c[k][2].toFixed(2)}"><i class="ci" style="left:${x(c[k][1])};width:calc(${x(c[k][2])} - ${x(c[k][1])})"></i><i class="pt" style="left:${x(c[k][0])}"></i></span>
      <span class="cval num" role="cell">${c[k][0].toFixed(2)} <span class="muted">[${c[k][1].toFixed(2)}, ${c[k][2].toFixed(2)}]</span></span></div>`).join("")}
  </div>`;
}

function reading(t) {
  if (!t) return "";
  const s = t.replace(/^READING[^:]*:\s*/i, "").replace(/\b([A-Z]{3,})\b/g, (w) => w.toLowerCase());
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function renderAgree(main) {
  const D = S.D, o = D.summary.own60, h = D.summary.heldout, t = o.table, A = D.agreement;
  const heCarryRuleEase = A.filter((a) => !a.slow_down && a.action === "ease_off").sort((a, b) => b.S - a.S);
  const heEaseRuleCarry = A.filter((a) => a.slow_down && a.action === "carry_on").sort((a, b) => a.S - b.S);
  const mid = heCarryRuleEase.filter((a) => a.fluency_mean !== null && a.fluency_mean !== undefined && a.fluency_mean >= 4 && a.fluency_mean < 8).length;
  const tb = h.tables || {};
  main.innerHTML = `
  <header class="phead">
    <h1>Agreement view</h1>
    <p class="lede first">I labelled ${o.n} learner clips blind, before seeing any model output.</p>
    <p>For each clip I answered one question: should a tutor slow down or give a hint here? Then the rule made its own call from the listener's answers.</p>
  </header>

  <section class="agree-top">
    <div class="block">
      <h2 class="sub">My answer against the rule</h2>
      <table class="cm">
        <thead><tr><th scope="col"><span class="sr">My answer</span></th><th scope="col">Rule: ease off</th><th scope="col">Rule: carry on</th></tr></thead>
        <tbody>
          <tr><th scope="row">I said ease off</th><td class="ok num">${t.both_ease}</td><td class="bad num">${t.he_ease_rule_carry}</td></tr>
          <tr><th scope="row">I said carry on</th><td class="bad num">${t.he_carry_rule_ease}</td><td class="ok num">${t.both_carry}</td></tr>
        </tbody>
      </table>
      <p class="small muted">Shaded cells: we agree. The other two are the disagreements listed below.</p>
    </div>
    <div class="block">
      <h2 class="sub">Agreement with me, three ways to decide</h2>
      <table class="cmp">
        <thead><tr><th scope="col">Decided by</th><th scope="col">Agree</th><th scope="col">Kappa</th></tr></thead>
        <tbody>
          <tr class="main"><th scope="row">The rule (listener)</th><td class="num">${n60(o.agree, o.n)} of ${o.n} <span class="muted">${pct(share(o.agree, o.n))}</span></td><td class="num">${f2(o.kappa)}</td></tr>
          <tr><th scope="row">Timing-only rule</th><td class="num">${n60(o.timing_rule.agree, o.n)} of ${o.n} <span class="muted">${pct(share(o.timing_rule.agree, o.n))}</span></td><td class="num">${f2(o.timing_rule.kappa)}</td></tr>
          <tr><th scope="row">Transcript with timings</th><td class="num">${n60(o.judge_rule.agree, o.n)} of ${o.n} <span class="muted">${pct(share(o.judge_rule.agree, o.n))}</span></td><td class="num">${f2(o.judge_rule.kappa)}</td></tr>
        </tbody>
      </table>
      <p class="small muted">The timing-only rule reads word speed, gaps and fillers. The transcript rule is a language model reading the transcript with word timings. Each has its own line, set on the same development clips at the same costs.</p>
    </div>
  </section>

  <section class="dis-wrap">
    <h2>Where the rule and I disagree</h2>
    <div class="dis-cols">
      <div><h3 class="sub">I said ease off, the rule carried on <span class="num muted">${heEaseRuleCarry.length}</span></h3>
        <ul class="dis-list">${heEaseRuleCarry.map(item).join("") || `<li class="none">None.</li>`}</ul></div>
      <div><h3 class="sub">I said carry on, the rule eased off <span class="num muted">${heCarryRuleEase.length}</span></h3>
        ${mid ? `<p class="small muted">${mid} of these ${heCarryRuleEase.length} were scored in the middle by five experts (fluency 4 to 8 of 10): borderline learners, not clear errors.</p>` : ""}
        <ul class="dis-list">${heCarryRuleEase.map(item).join("") || `<li class="none">None.</li>`}</ul></div>
    </div>
  </section>

  <section class="big">
    <h2>The large test: five experts, ${h.n.toLocaleString()} held-out clips</h2>
    <p>Each clip was scored by five experts. A learner needs easing when fewer than 3 of 5 scored fluency 8 or more (${h.n_need.toLocaleString()} of ${h.n.toLocaleString()}). Cost per turn: carrying on past a learner who needs easing costs 3, a needless ease-off costs 1. Lower is better. Bars are 95% intervals, resampled by speaker.</p>
    ${costChart(h.cost)}
    <dl class="diffs">
      <div><dt>Rule minus timing-only rule</dt><dd class="num">${sgn(h.cost.rule_minus_timing[0])} <span class="muted">[${sgn(h.cost.rule_minus_timing[1])}, ${sgn(h.cost.rule_minus_timing[2])}]</span></dd></div>
      <div><dt>Rule minus transcript with timings</dt><dd class="num">${sgn(h.cost.rule_minus_judge[0])} <span class="muted">[${sgn(h.cost.rule_minus_judge[1])}, ${sgn(h.cost.rule_minus_judge[2])}]</span></dd></div>
    </dl>
    ${tb.rule ? `<table class="cmp counts">
      <thead><tr><th scope="col">Decided by</th><th scope="col">Needed easing, eased</th><th scope="col">Needed easing, missed</th><th scope="col">Needless ease-offs</th></tr></thead>
      <tbody>${[["rule", "The rule (listener)"], ["timing_rule", "Timing-only rule"], ["judge_rule", "Transcript with timings"]].map(([k, l], i) => tb[k] ? `<tr class="${i ? "" : "main"}"><th scope="row">${l}</th><td class="num">${tb[k].caught}</td><td class="num">${tb[k].missed}</td><td class="num">${tb[k].needless}</td></tr>` : "").join("")}</tbody>
    </table>` : ""}
    ${D.summary.reading ? `<div class="reading"><span class="k">Reading, stated before the test</span><p>${esc(reading(D.summary.reading))}</p></div>` : ""}
  </section>

  <section class="limits">
    <h2>Limits</h2>
    <ul>
      <li>The learners read sentences aloud. A live conversation is harder to hear than read-aloud speech.</li>
      <li>Every learner in this corpus has one first language, Mandarin.</li>
      <li>My ${o.n} clips were picked in equal thirds from low, middle and high expert scores, not at random, so clear cases are more common than in everyday traffic.</li>
      <li>The corpus is public and may be in the listener model's training data.</li>
    </ul>
  </section>`;
}
