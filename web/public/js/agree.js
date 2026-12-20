// Agreement: the rule against the owner's own blind labels, disagreements surfaced.
import { esc, S, pct, playBtn, wave, upsetMeter, animate, chip, plainWhy, refreshAudioUI, play } from "./core.js";
import { header } from "./shell.js";

const G = { cell: "dis" };
const cellOf = (r) => (r.mine.handoff ? (r.action === "handoff" ? "yy" : "yn") : (r.action === "handoff" ? "ny" : "nn"));
const CELL_WORD = { yy: "Both said hand off", yn: "He said hand off, the rule kept the caller", ny: "The rule handed off, he would have kept", nn: "Both kept the caller with the AI" };

function callLink(r) {
  const c = S.D.queue.calls.find((x) => x.id === r.call);
  if (!c) return "";
  const i = c.turns.findIndex((t) => t.turn === r.turn);
  return `<a href="#calls/${encodeURIComponent(c.id)}">Turn ${i + 1} of its call · open the replay</a>`;
}
function his(r) {
  return `<div><div class="k">His label</div><div class="v ${r.mine.handoff ? "c-handoff" : "c-keep"}">${r.mine.handoff ? "Hand to a person" : "Keep with the AI"}</div>
    <div class="s num">Upset ${r.mine.upset} of 4${r.mine.to_system === false ? " · could not hear the caller" : ""}</div></div>`;
}
function ruleSide(r) {
  return `<div><div class="k">The rule</div><div class="v">${chip({ action: r.action, why: r.why, scored: true })}</div><div class="s">${esc(plainWhy(r, r.n_reprompts).split(". ")[0].replace(/\.$/, ""))}.</div></div>`;
}
function card(r) {
  return `<article class="card dcard">
    <div class="audio-row">${playBtn(r.audio, `“${r.transcript || "caller turn"}”`)}${wave(r.audio)}</div>
    <div><p class="said${r.transcript ? "" : " none"}">${r.transcript ? `“${esc(r.transcript)}”` : "No transcript"}</p>
      <p class="sys" style="margin-top:4px">${r.prompt ? `After the system said “${esc(r.prompt)}”` : ""}</p></div>
    <div class="cmpgrid">${his(r)}${ruleSide(r)}</div>
    ${upsetMeter(r.heat, { label: "What the listener model heard", noends: true })}
    <div class="foot"><span>${callLink(r)}</span></div></article>`;
}
function pinned(r) {
  return `<article class="card pinned" aria-label="The miss worth explaining"><div class="l">
      <div class="audio-row">${playBtn(r.audio, "the pinned turn", "lg")}${wave(r.audio, { size: "lg" })}</div>
      <p class="said" style="margin-top:20px;font-size:28px;line-height:34px;font-weight:650;letter-spacing:-.015em">“${esc(r.transcript || "")}”</p>
      <p class="sys faint small" style="margin-top:6px">${r.prompt ? `After the system said “${esc(r.prompt)}”` : ""}</p>
      <div class="cmpgrid" style="margin-top:20px">${his(r)}${ruleSide(r)}</div>
      <div style="margin-top:24px">${upsetMeter(r.heat, { label: "What the listener model heard" })}</div></div>
    <div class="r"><span class="eyebrow">Pinned</span><h3 style="margin-top:4px">The miss worth explaining</h3>
      <p>The caller swears and hangs up. The listener model heard it clearly and placed it near the top of the upset scale. But the rule first asks whether the caller is talking to the phone system, listeners judged that this turn was not, and so the rule set it aside and changed nothing.</p>
      <p>This is one a transcript would have caught: the words alone read as upset.</p>
      <div class="fix"><span>Proposed fix, not applied to the tested rule</span><p>Do not let the “talking to the phone system” check silence a turn that sounds this upset.</p></div>
      <p class="small faint" style="margin-top:16px">${callLink(r)}</p></div></article>`;
}
export function agreeView(view) {
  const A = S.D.agreement, who = esc(A.rater || "The owner");
  if (A.status !== "ready") {
    view.innerHTML = `${header({ crumb: "Rule against a person", title: "Agreement", purpose: "The rule against one listener's own blind labels, with every disagreement listed." })}
      <div class="card empty"><b>Labels are not in yet</b><p>${A.labeled || 0} of ${A.n} turns labelled. The comparison appears once the label file is committed and its turns are scored.</p></div>`;
    return;
  }
  const t = A.handoff_rule, k = A.handoff_counter;
  const rows = A.rows.filter((r) => r.clip !== A.pinned);
  const match = (r) => (G.cell === "dis" ? r.disagree.includes("hand-off") : cellOf(r) === G.cell);
  const list = rows.filter(match);
  const pin = A.rows.find((r) => r.clip === A.pinned);
  const tile = (key, cls, n) => `<button class="qt ${cls}" data-cell="${key}" aria-pressed="${G.cell === key}"><b class="num">${n}</b><span>${CELL_WORD[key]}</span></button>`;
  view.innerHTML = `${header({ crumb: "Rule against a person", title: "Agreement", purpose: `The rule against ${who}'s own labels, made by ear before the model heard any of these turns. Every disagreement is listed.`,
      action: pin ? `<button class="btn" data-act="playmiss">Play the miss</button>` : "" })}
    <section class="ahead"><div>
        <h2>The rule and ${who} made the same call on <span class="num">${pct(t.agree)}</span> of turns.</h2>
        <p class="lede">${who} listened to <span class="num">${A.n}</span> held-out caller turns blind (no model output, no tags) and said for each whether he would hand the caller to a person. These are his answers against what the rule did on the same turn, run over the whole call in order.</p>
        <div class="stats">
          <div><div class="k">Voice rule</div><div class="v num">${pct(t.agree)}<span>kappa ${t.kappa.toFixed(2)}</span></div><div class="s">Agrees well beyond chance</div></div>
          <div><div class="k">Counter rule</div><div class="v num" style="color:var(--ink-2)">${pct(k.agree)}<span>kappa ${k.kappa.toFixed(2)}</span></div><div class="s">Close to chance</div></div>
        </div>
        <p class="small faint" style="margin-top:12px">Kappa is agreement after removing what two people guessing at random would agree on: zero is chance, one is perfect.</p>
      </div>
      <div class="quad" role="group" aria-label="Hand-off answers, his against the rule's">
        <span></span><span class="ax">Rule handed off</span><span class="ax">Rule kept</span>
        <span class="ax l">He said hand off</span>${tile("yy", "agree", t.yy)}${tile("yn", "miss", t.yn)}
        <span class="ax l">He said keep</span>${tile("ny", "extra", t.ny)}${tile("nn", "agree", t.nn)}
      </div></section>
    ${pin ? `<section class="sect"><div class="sect-h"><div><h2>Where the rule went wrong</h2><p>One miss explains the most. It is pinned first; the rest follow.</p></div></div>${pinned(pin)}</section>` : ""}
    <section class="sect" id="list"><div class="sect-h"><div><h2>${G.cell === "dis" ? "Every disagreement" : esc(CELL_WORD[G.cell])}</h2>
        <p>${G.cell === "dis" ? "Turns where his hand-off answer and the rule's action differ. Click a tile above to see any group." : "Click a tile again, or show disagreements, to go back."}</p></div>
        <div class="pills"><button class="pill" data-cell="dis" aria-pressed="${G.cell === "dis"}">Disagreements <span class="n num">${rows.filter((r) => r.disagree.includes("hand-off")).length}</span></button></div></div>
      ${list.length ? `<div class="dcards">${list.map(card).join("")}</div>` : `<div class="card empty"><b>No turns in this group</b><p>Pick another tile above.</p></div>`}</section>`;
  animate(view); refreshAudioUI();
  view.onclick = (e) => {
    if (e.target.closest('[data-act="playmiss"]')) { const p = document.querySelector(".pinned"); p.scrollIntoView({ behavior: "smooth", block: "center" }); play(pin.audio, { toggle: false }); return; }
    const b = e.target.closest("[data-cell]");
    if (!b) return;
    G.cell = G.cell === b.dataset.cell && b.dataset.cell !== "dis" ? "dis" : b.dataset.cell;
    const y = scrollY; agreeView(view); scrollTo(0, y);
    if (b.classList.contains("btn") || b.classList.contains("qt")) document.getElementById("list").scrollIntoView({ behavior: "smooth", block: "start" });
  };
}
