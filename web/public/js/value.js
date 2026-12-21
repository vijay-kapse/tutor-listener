// What the tutor would cost a language app, and what it gets: the closing pitch on Start. The usage numbers are the
// owner's assumptions (editable); the token fit and the price come from summary.json.
import { $, $$, n0, f1 } from "./ui.js";

// The cost line: (a + b x seconds) tokens a scored turn, at the measured price per token.
export function valueHTML(s) {
  const F = s.token_fit, d = { price_per_year: 84, ...F.defaults };
  const field = (k, label, v, attrs) => `<label class="cf"><span>${label}</span><input type="text" inputmode="decimal" data-k="${k}" value="${k === "subscribers" ? n0(v) : v}" ${attrs}></label>`;
  return `<section class="value stage" id="cost" aria-labelledby="cost-h">
    <h2 class="vh" id="cost-h">What it costs, and what you get</h2>
    <p class="vlead" id="vlead" aria-live="polite"></p>
    <div class="calc">
      ${field("subscribers", "Paid subscribers", d.subscribers, 'min="0" step="100000"')}
      ${field("daily_share", "Share who take a voice lesson each day, %", d.daily_share * 100, 'min="0" max="100" step="1"')}
      ${field("turns_per_lesson", "Learner turns per lesson", d.turns_per_lesson, 'min="0" step="1"')}
      ${field("one_in", "Turns scored: 1 in", d.one_in, 'min="1" step="1"')}
      ${field("seconds", "Seconds per turn", d.seconds, 'min="1" max="60" step="0.5"')}
      ${field("price_per_year", "What a subscriber pays a year, $", d.price_per_year, 'min="1" step="1"')}
    </div>
    <p class="calc-note">Turns scored only when the words look fine, or on a second try.</p>
    <p class="arith mono" id="arith"></p>
    <p class="vlead be" id="breakeven" aria-live="polite"></p>
    <p class="calc-note">What they report up: voice lessons finished, and learners who come back the next day.</p>
    <p class="calc-note">My estimate. The usage numbers and the subscription price are assumptions; the price per turn is measured: tokens a call = ${f1(F.a)} + ${f1(F.b)} a second of audio, a least-squares fit over ${n0(F.n)} held-out calls, at $${(F.price_per_token * 1e6).toFixed(2)} per million tokens.</p>
    <div class="vpair">
      <div><h3>In the moment.</h3><p>Within the same turn, well inside five seconds, the tutor knows this learner is struggling and eases off. This is the part I tested.</p></div>
      <div><h3>Over five months.</h3><p>Every scored turn becomes a row: which exercise, which level, which sentence, and how the learner sounded saying it. No transcript holds that. Five months of it shows which lessons make learners stall, where they give up, and what to build next. This is the part I would build, not something I have measured.</p></div>
    </div>
  </section>`;
}
function updateCost(s) {
  const F = s.token_fit, v = { price_per_year: 84 };
  $$(".calc input").forEach((i) => { v[i.dataset.k] = Math.max(0, +String(i.value).replace(/[,\s]/g, "") || 0); });
  const share = v.daily_share / 100, oneIn = Math.max(1, v.one_in);
  const turns = v.subscribers * share * v.turns_per_lesson * F.defaults.days / oneIn;
  const tokens = F.a + F.b * v.seconds, perTurn = tokens * F.price_per_token, X = turns * perTurn;
  const r = Math.round(X / 50000) * 50000;
  const subs = v.subscribers >= 1e6 ? `${+(v.subscribers / 1e6).toFixed(1)} million` : n0(v.subscribers);
  const money = r >= 50000 ? `$${n0(r)}` : `$${n0(Math.round(X / 100) * 100)}`;
  $("#vlead").innerHTML = `For roughly <b>${money}</b> a year, about what one senior engineer costs, a language app with <b>${subs}</b> subscribers gets a listener on its voice lessons.`;
  const sig2 = (x) => { if (!(x > 0) || !isFinite(x)) return 0; const p = Math.pow(10, Math.max(0, Math.floor(Math.log10(x)) - 1)); return Math.round(x / p) * p; };
  const N = v.price_per_year > 0 ? X / v.price_per_year : 0, M = N > 0 ? v.subscribers / N : 0;
  $("#breakeven").innerHTML = N > 0 ? `It pays for itself if easing off keeps <b>${n0(sig2(N))}</b> subscribers a year who would have left: 1 in every <b>${n0(sig2(M))}</b>.` : "";
  $("#arith").textContent = `${n0(v.subscribers)} × ${+v.daily_share.toFixed(2)}% × ${n0(v.turns_per_lesson)} turns × ${F.defaults.days} days ÷ ${oneIn} = ${n0(Math.round(turns))} scored turns a year × (${f1(F.a)} + ${f1(F.b)} × ${v.seconds} s = ${n0(Math.round(tokens))} tokens) × $${(F.price_per_token * 1e6).toFixed(2)} per million = $${n0(Math.round(X))} a year ÷ $${n0(v.price_per_year)} a subscriber = ${n0(Math.round(N))} subscribers, 1 in ${n0(Math.round(M))}`;
}


export function mountValue(s) {
  if (!s.token_fit) return;
  updateCost(s);
  $$(".calc input").forEach((i) => { i.oninput = () => updateCost(s); if (i.dataset.k === "subscribers") i.onblur = () => { const x = +i.value.replace(/[,\s]/g, ""); if (x) i.value = n0(x); }; });
}
