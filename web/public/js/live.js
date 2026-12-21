// Live call: the visitor talks to the Northline Mobile phone agent, hands-free. Each turn goes to /api/turn, which
// streams back the transcript, the listener model's read and the rule's decision, the reply of the agent that
// listens and, in parallel, the reply of today's agent (words and a re-ask count only), then the voice.
// While the visitor speaks, the last few seconds go to ?op=peek every second or so and move the meters ("live read");
// the decision is still the frozen rule's, on the whole turn.
// #live/sample and #live/sample-calm play the recorded "same words, two callers" calls through the same view.
// #live/replay opens the last call in the replay.
import { $, $$, esc, S, IC, CHIP, play, stop, unlockAudio, wave, upsetMeter, fearMeter, plainWhy, peaksFromBuffer, refreshAudioUI, reduced, times } from "./core.js";
import { header } from "./shell.js";
import { toWav } from "./listen.js";
import { replayCall } from "./calls.js";

const MAX_S = 20, END_QUIET = 0.7, MIN_SPEECH = 1.0, PEEK_EVERY = 1100, PEEK_WIN = 2.5;
const L = {
  mode: "idle",            // idle | connecting | call | ended | unconfigured
  listener: true, fault: true, input: "hands",
  token: null, history: [], turns: [], n: 0, ruleState: null,
  shadow: null,            // today's agent: { history, n, handed, turn }
  mic: null, hold: null, busy: false, step: null, notice: null, greeting: null, seed: null, t0: 0,
  agentTalking: false, ended: null, handedAt: 0, pulled: null,
  sample: null, sampleRun: 0, lastCall: null, live: null, peeks: 0, shortRun: 0, saved: null,
};
const s1 = (ms) => (ms === null || ms === undefined ? "–" : `${(ms / 1000).toFixed(1)} s`);
const R = () => S.D.rule;
const SAMPLES = { sample: "tense", "sample-calm": "calm" };
const local = () => ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

// ---------------------------------------------------------------- view
export function liveView(view, arg) {
  if (arg === "replay") return replayView(view);
  if (arg === "sample-off") { location.replace("#live/sample"); return; }
  const key = SAMPLES[arg] || null;
  if (key) {
    if (L.mode === "call" && !L.sample) hangUp(true);
    if (L.sample !== key) { resetCall(); L.sample = key; }
    L.listener = true; L.fault = true;
  } else if (L.sample) { resetCall(); L.sample = null; }
  const live = S.D.live || {};
  if (!key && !live.configured && L.mode === "idle") L.mode = "unconfigured";
  const X = key ? sampleData(key) : null;
  view.innerHTML = `${header({ crumb: key ? `<a href="#live">Live call</a><span>/</span><span>Recorded calls</span>` : "Live call",
      title: key ? "Same words, two callers, two outcomes" : "Talk to the agent",
      purpose: key ? "The billing lookup is failing, so the agent keeps asking the caller to confirm details. Both callers say the same words. Only how they sound differs."
        : "Call the support line of Northline Mobile, a made-up carrier. Press start once, then just talk. The agent that listens and today's agent, which has only your words and a count of its own re-asks, answer every turn side by side.",
      action: key ? sampleTabs(key) : modeSwitch() })}
    ${key ? `<p class="modeline credit">${X && X.own_voice ? "<b>This call was recorded on this page in the owner's own voice.</b> Agent replies and listener reads are what the services returned." : "<b>Callers voiced by an actor (CREMA-D), same words in both calls.</b> Agent replies and listener reads are real, recorded from this app. Acted recording, not a real caller. CREMA-D is shared under the Open Database License (ODbL)."}</p>`
      : `<div class="modeline" id="modeline">${modeLine()}</div>`}
    ${key && !X ? `<div class="card empty"><b>The recorded calls are not in this build</b><p>Run src/build_live_sample.mjs to add them.</p></div>` : `
    <div class="lc">
      <section class="stage${L.pulled ? " pulled" : ""}" id="stage" aria-label="The call">
        <div class="stage-top"><span class="who"><span class="logo" aria-hidden="true">N</span><span><b>Northline Mobile</b><span>Support line${key ? " · recorded" : ""}</span></span></span>
          <span class="st-r">${L.fault ? `<span class="pill-fault">Billing lookup timing out</span>` : ""}<span id="callstate">${callState()}</span></span></div>
        <div class="pulled-banner" id="banner" aria-live="assertive">${banner()}</div>
        <div class="feed${splitOn() ? " split" : ""}" id="feed" aria-live="polite">${feed()}</div>
        <div class="stage-foot" id="sfoot">${stageFoot()}</div>
        <div class="stage-ctl" id="talk">${talk()}</div>
      </section>
      <aside class="lpanel" id="lpanel" aria-label="What the listener hears">${panel()}</aside>
    </div>
    <div id="tries">${tries()}</div>
    <div id="handover">${handover()}</div>`}
    <a class="nextlink" href="#calls"><span>Next</span><b>The evidence: ${S.D.summary && S.D.summary.calls ? `<span class="num">${S.D.summary.calls}</span> held-out calls` : "held-out calls"}, ranked</b>${IC.next}</a>`;
  bind(view);
  refreshAudioUI();
  scrollFeed();
}
export function sampleData(key) { const s = S.D.live_sample; return s && s.calls ? s.calls[key] : null; }
function sampleTabs(key) {
  return `<div class="lswitch" role="group" aria-label="Recorded call">
    <button data-href="#live/sample-calm" aria-pressed="${key === "calm"}">Caller 1: voice stays level</button>
    <button data-href="#live/sample" aria-pressed="${key === "tense"}">Caller 2: voice tightens</button></div>`;
}
function modeSwitch() {
  const on = L.listener, busy = L.mode === "call" || L.mode === "connecting";
  return `<div class="lswitch" role="group" aria-label="Listener">
    <button data-act="lon" aria-pressed="${on}"${busy ? " disabled" : ""}>Listener on</button>
    <button data-act="loff" aria-pressed="${!on}"${busy ? " disabled" : ""}>Listener off</button></div>`;
}
function modeLine() {
  const busy = L.mode === "call" || L.mode === "connecting";
  const fault = `<label class="tgl"><input type="checkbox" data-act="fault"${L.fault ? " checked" : ""}${busy ? " disabled" : ""}><span class="sw" aria-hidden="true"></span>Billing lookup is timing out</label>`;
  return `<p>${L.listener
    ? `<b>Listener on.</b> Every turn is heard; its line reaches the agent, and the rule can take you out of the loop. Today's agent runs beside it on the same turns.`
    : `<b>Listener off.</b> This is today's agent: it hears only your words and transfers after it has re-asked <span class="num">${R().counter_N}</span> times.`}</p>${fault}`;
}
const splitOn = () => L.listener;
function callState() {
  if (L.mode === "call") return `<span class="pill-live"><i></i>On call <span class="num" id="clock">${clock()}</span></span>`;
  if (L.mode === "connecting") return `<span class="pill-dim">Connecting…</span>`;
  if (L.mode === "ended") return `<span class="pill-dim">${L.ended && L.ended.by !== "user" ? "With a person now" : "Call ended"}</span>`;
  if (L.sample) return `<span class="pill-dim">Recorded</span>`;
  return `<span class="pill-dim">Not connected</span>`;
}
const clock = () => { const s = Math.max(0, Math.round((performance.now() - L.t0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

// ---------------------------------------------------------------- the hand-off moment
function why(d) {
  if (!d) return "";
  if (d.by === "words") return "Asked for a person in words. Any system would transfer.";
  if (d.by === "counter") return `The agent had re-asked ${times(R().counter_N)}: the re-ask rule's limit.`;
  return d.priority ? "Sounded frightened or tearful. Nobody asked." : "Sounded upset. Nobody asked.";
}
function banner() {
  if (!L.pulled) return "";
  const d = L.pulled.d;
  const head = d.by === "words" ? "Transferred: the caller asked for a person" : d.by === "counter" ? "Transferred by the re-ask rule" : d.priority ? "Pulled out of the loop, with priority" : "Pulled out of the loop";
  return `<div class="pb ${d.priority ? "prio" : ""}"><span class="pb-dot" aria-hidden="true"></span><div><b>${head}</b><span>${esc(why(d))} Turn ${L.pulled.turn + 1}.</span></div></div>`;
}
let actx = null;
function chime() {
  if (reduced()) return;
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime;
    for (const [f, at] of [[659.25, 0], [987.77, 0.14]]) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = "sine"; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
      g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(0.07, t + at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.9);
      o.start(t + at); o.stop(t + at + 1);
    }
  } catch { /* no audio context */ }
}
function pullOut(t, d) {
  if (L.pulled) return;
  L.pulled = { turn: L.turns.indexOf(t), d }; L.handedAt = performance.now();
  const st = $("#stage"); if (st) st.classList.add("pulled");
  const b = $("#banner"); if (b) { b.innerHTML = banner(); }
  chime();
  tickLoop();
}

// ---------------------------------------------------------------- the conversation (dark stage)
function feed() {
  if (L.mode === "unconfigured") return `<div class="invite"><h2>Live calls are not set up on this server</h2>
    <p>The agent's voice or its replies need keys this deployment does not have. Everything else in the workspace works, and the recorded calls show what a live one looks like.</p>
    <div class="row"><a class="btn light" href="#live/sample">Play the recorded calls</a></div></div>`;
  if (!L.turns.length && !L.greeting) {
    if (L.sample) return `<div class="invite"><h2>${L.sample === "tense" ? "Caller 2: the voice tightens" : "Caller 1: the voice stays level"}</h2>
      <p>${L.sample === "tense" ? "Same words as caller 1. From turn 3 the voice tightens; the words stay polite. Watch who notices." : "The lookup keeps failing and the agent keeps asking. The caller stays level. Watch what each agent does about it."}</p>
      <div class="row"><button class="btn light" data-act="playsample">${IC.play} Play this call</button></div></div>`;
    return `<div class="invite"><h2>Call the Northline support line</h2>
      <p>Press start once, then talk as a customer would: a charge on your bill you do not recognise works best. The billing lookup is failing, so the agent will keep asking you to confirm things. Stay calm, or let it get to you.</p>
      <p class="fine">Your browser will ask for the microphone: it is needed to hear how you sound. Each turn is sent once to be heard and transcribed, then discarded. Nothing is stored.</p>
      <div class="row"><button class="btn light" data-act="start" ${L.mode === "connecting" ? "disabled" : ""}>${L.mode === "connecting" ? "Connecting…" : "Start the call"}</button><a class="btn ghost" href="#live/sample">Play the recorded calls</a></div>
      ${L.notice ? `<p class="warn">${esc(L.notice)}</p>` : ""}</div>`;
  }
  const split = splitOn();
  let h = split ? `<div class="colh"><span>The agent that listens</span><span>Today's agent <i>words and a re-ask count only</i></span></div>` : "";
  if (L.greeting) h += `<div class="row1">${bubbleAgent(L.greeting, split ? "Both agents" : "Agent")}</div>`;
  if (L.seed) h += `<div class="row1"><div class="b caller seed"><span class="who">Caller, before the recording starts (shown as text)</span><div class="bb"><p>${esc(L.seed)}</p></div></div></div>`;
  L.turns.forEach((t, i) => {
    h += `<div class="row1">${bubbleCaller(t, i)}</div>`;
    if (t.short) return;
    const left = t.after ? `<div class="b gone"><div class="bb"><p>With a person since turn ${L.pulled ? L.pulled.turn + 1 : ""}.</p></div></div>`
      : t.reply !== undefined || t.failed ? bubbleAgent(t, "Agent that listens") : t.transcript !== undefined ? `<div class="b agent"><span class="who">Agent that listens</span><div class="bb"><p><span class="typing"><i></i><i></i><i></i></span></p></div></div>` : "";
    h += split ? `<div class="pair"><div class="cl">${left}</div><div class="cr">${bubbleShadow(t, i)}</div></div>` : `<div class="row1">${left}</div>`;
    if (L.pulled && L.pulled.turn === i && split) h += `<div class="row1"><div class="cut"><span>${L.pulled.d.by === "words" || L.pulled.d.by === "counter" ? "Transferred" : "Out of the loop"}</span></div></div>`;
  });
  if (split && (L.pulled || (L.shadow && L.shadow.handed)) && (L.mode !== "call" || L.sample)) h += loopTail();
  if (L.notice) h += `<div class="sysmsg">${esc(L.notice)}</div>`;
  return h;
}
function bubbleAgent(t, who) {
  const text = t.reply ?? t.text, url = t.agentUrl || t.url;
  return `<div class="b agent${t.handoff ? " xfer" : ""}"><span class="who">${who}</span><div class="bb">
    ${url ? `<div class="aw">${wave(url, { size: "sm", peaks: t.agentPeaks || t.peaks })}</div>` : ""}
    <p>${text === undefined ? `<span class="typing"><i></i><i></i><i></i></span>` : esc(text)}</p>
    ${t.voiceError ? `<span class="berr">Voice unavailable on this turn; the reply is shown as text.</span>` : ""}
    ${t.checked && t.checked !== "clean" ? `<span class="berr">${t.checked === "regenerated" ? "First draft named how the caller sounds; rewritten." : t.checked === "safe line" ? "Drafts named how the caller sounds; a safe line was used." : "The agent did not answer; a safe line was used."}</span>` : ""}</div></div>`;
}
function bubbleShadow(t, i) {
  const s = t.shadow;
  if (t.transcript === undefined) return "";
  if (s === undefined) return `<div class="b shadow"><div class="bb"><p><span class="typing"><i></i><i></i><i></i></span></p></div></div>`;
  if (s === null) return L.shadow && L.shadow.turn !== null && i > L.shadow.turn ? "" : `<div class="b shadow"><div class="bb"><p class="dim">No reply recorded.</p></div></div>`;
  if (s.failed) return `<div class="b shadow"><div class="bb"><p class="dim">Today's agent did not answer on this turn.</p></div></div>`;
  const N = R().counter_N;
  const meta = s.handoff ? (s.by === "words" ? "Transfers: asked in words" : `Transfers: ${N} re-asks reached`) : s.reasked ? `Re-asks: ${s.n_before + 1} of ${N}` : `Re-asks: ${s.n_before} of ${N}`;
  return `<div class="b shadow${s.handoff ? " xfer" : ""}"><div class="bb"><p>${esc(s.reply)}</p><span class="sm ${s.handoff ? "x" : s.reasked ? "r" : ""}">${meta}</span></div></div>`;
}
function bubbleCaller(t, i) {
  if (t.short) return `<div class="b caller"><span class="who">You</span><div class="bb short"><p>Too short to score. Carried on.</p></div></div>`;
  const d = t.after ? null : t.decision;
  const wu = t.words_upset, words = wu === null || wu === undefined ? "" : wu >= R().text_thr ? `<span class="wl said">The words said it too</span>` : `<span class="wl">The words read as calm</span>`;
  return `<div class="b caller"><span class="who">${L.sample ? "Caller" : "You"} · turn ${i + 1}</span><div class="bb">
    ${t.callerUrl ? `<div class="aw">${wave(t.callerUrl, { size: "sm", peaks: t.callerPeaks })}</div>` : ""}
    <p>${t.transcript === undefined ? `<span class="typing"><i></i><i></i><i></i></span>` : t.transcript ? esc(t.transcript) : `<span class="dim">Words not made out</span>`}</p>
    ${d || words ? `<span class="bchip">${words}${d ? chipFor(d) : ""}</span>` : ""}</div></div>`;
}
const chipFor = (d) => `<span class="chip ${d.priority ? "prio" : d.action}">${d.by === "words" ? "Hand off, asked in words" : d.priority ? "Hand off, priority" : CHIP[d.action] || d.action}</span>`;

// What today's agent is doing after the agent that listens has handed off, and the one line that sums up the call.
function loopTail() {
  const o = outcome();
  const still = L.shadow && !L.shadow.handed;
  const secs = L.handedAt ? Math.round((performance.now() - L.handedAt) / 1000) : 0;
  return `<div class="pair tail"><div class="cl"></div><div class="cr">${still && !L.sample ? `<div class="loop"><b>Still in the loop</b><span>Re-asked ${L.shadow.n} of ${R().counter_N}: at least ${R().counter_N - L.shadow.n} more turn${R().counter_N - L.shadow.n === 1 ? "" : "s"} before its rule transfers. <span class="num" id="loopsec">+${secs} s</span></span></div>` : ""}</div></div>
    ${o ? `<div class="row1"><p class="outcome">${esc(o)}</p></div>` : ""}`;
}
export function outcomeOf(turns, handed, shadowTurn, { live = false } = {}) {
  if (handed === null && shadowTurn !== null) return `The agent that listens kept this caller; today's rule transferred at turn ${shadowTurn + 1} for no reason.`;
  if (handed === null) return live ? "" : "Both agents kept this caller.";
  if (shadowTurn === null) return live ? "" : "Today's rule did not transfer this caller in the recorded turns.";
  if (shadowTurn <= handed) return `Today's rule would have transferred by turn ${shadowTurn + 1} too.`;
  let s = 0;
  for (let i = handed + 1; i <= shadowTurn; i++) { const t = turns[i]; s += (t.dur || 0) + ((t.timings && t.timings.total) || 0) / 1000 + wordsSecs(t.shadow && t.shadow.reply); }
  const n = shadowTurn - handed;
  return `Pulled out ${n} turn${n === 1 ? "" : "s"} and about ${Math.round(s)} seconds before today's rule would have.`;
}
const wordsSecs = (txt) => (txt ? txt.split(/\s+/).length / 2.6 : 0);   // a reply spoken at about 156 words a minute
function outcome() {
  const handed = L.pulled ? L.pulled.turn : null, sh = L.shadow ? L.shadow.turn : null;
  if (L.mode === "call" && !(L.sample && L.shadow && L.shadow.handed)) return "";
  if (!splitOn()) return "";
  return outcomeOf(L.turns.map((t) => ({ ...t, dur: t.callerDur })), handed, sh, { live: !L.sample });
}
function tickLoop() {
  const e = $("#loopsec");
  if (e && L.handedAt) e.textContent = `+${Math.round((performance.now() - L.handedAt) / 1000)} s`;
  if (L.pulled && S.route.view === "live" && !L.sample && L.shadow && !L.shadow.handed) setTimeout(tickLoop, 1000);
}

// Under the stage: the stage of the current turn, else the last turn's timings.
function stageFoot() {
  const t = L.turns[L.turns.length - 1];
  if (L.busy || (t && t.timings)) return steps(t);
  return `<div class="footl dim"><span>${L.mode === "call" ? (L.input === "hands" ? "Just talk. A short pause ends your turn." : "Hold the button below and speak") : L.sample ? "Recorded call" : "Not connected"}</span><span></span></div>`;
}
function steps(t) {
  const T = (t && t.timings) || {}, st = L.step || "done";
  const order = ["heard", "listened", "reply", "done"];
  const at = order.indexOf(st);
  const cell = (k, label, ms, i) => `<div class="st ${at > i || st === "done" ? "ok" : at === i ? "run" : ""}"><span>${label}</span><b class="num">${at > i || st === "done" ? s1(ms) : at === i ? "…" : ""}</b></div>`;
  return `<div class="steps">${cell("heard", "Heard you", T.transcript, 0)}${cell("listened", "Listener's read", T.listener, 1)}${cell("reply", "Both replies", T.reply, 2)}${cell("voice", "Voice", T.voice, 3)}
    <div class="st tot ${st === "done" ? "ok" : ""}"><span>Turn total</span><b class="num">${st === "done" ? s1(T.total) : "…"}</b></div></div>`;
}

// ---------------------------------------------------------------- what the listener hears (light panel)
function panel() {
  const t = [...L.turns].reverse().find((x) => !x.after && (x.decision || x.heard));
  const lr = L.live;
  const sig = lr ? { upset: lr.upset, frightened: lr.frightened, tearful: lr.tearful } : t ? t.signals : null;
  const d = t ? (t.after ? null : t.decision) : null, heard = t ? t.heard : null;
  const kind = sig && sig.frightened !== undefined && sig.frightened !== null ? Math.max(sig.frightened, sig.tearful ?? 0) : null;
  const off = !L.listener;
  const word = (x) => (x.by === "words" ? "Hand off, asked in words" : x.priority ? "Hand off, priority" : CHIP[x.action]);
  const shown = off ? heard : d || heard;
  return `<div class="lp-h"><h3>What the listener hears</h3><span class="${lr ? "lr" : ""}">${lr ? `<i></i>Live read` : t ? `Turn ${L.turns.indexOf(t) + 1}` : "No turns yet"}</span></div>
    ${t && t.listenerError && !lr ? `<p class="lp-err">The listener model did not answer on this turn, so it was decided on the re-ask rule alone.</p>` : ""}
    <div class="lp-m${lr ? " live" : ""}">${upsetMeter(sig ? sig.upset : null, { sub: t ? "Not heard" : "Waiting for you to speak" })}${fearMeter(kind)}</div>
    <p class="lp-fine">${lr ? "Live read: the last few seconds, as you speak. The decision is made by the frozen rule on the whole turn when it ends." : "The decision is made by the frozen rule on each whole turn. While you speak, the meters show a live read of the last few seconds."}</p>
    <div class="lp-act"><span>${off ? "The listener would say" : "The rule's decision"}</span>${shown ? `<span class="chip ${shown.priority ? "prio" : shown.action}">${word(shown)}</span>` : `<span class="chip plain">–</span>`}</div>
    ${t && shown ? `<p class="lp-why">${esc(shown.by === "words" ? "The caller asked for a person in words. Any system would transfer." : plainWhy(shown, t.n_before))}</p>` : ""}
    <div class="lp-h2">Whispered to the agent</div>
    <ol class="whispers">${L.turns.length ? L.turns.map((x, i) => `<li><span class="n num">${i + 1}</span><span>${x.short ? "Too short to score. Nothing sent." : x.after ? "Call is with a person." : x.decision === undefined ? "…" : x.note ? esc(x.note) : off ? "Nothing. The listener is off." : "Nothing. The agent carries on."}</span></li>`).join("") : `<li class="dim"><span class="n"></span><span>Each line the listener sends the agent appears here, as it is sent.</span></li>`}</ol>
    <div class="lp-h2">This call</div>
    <div class="lstrip" aria-label="This call's turns">${L.turns.length ? L.turns.map((x, i) => `<i class="cell-${x.short ? "short" : x.after ? "pending" : x.decision ? (x.decision.priority ? "prio" : x.decision.action) : "pending"}" title="Turn ${i + 1}"></i>`).join("") : `<span class="dim">No turns yet</span>`}</div>
    <p class="lp-ctr">${splitOn() ? `Re-asks so far: the agent that listens <b class="num">${L.n}</b>; today's agent <b class="num">${L.shadow ? L.shadow.n : 0}</b> of <b class="num">${R().counter_N}</b>${L.shadow && L.shadow.handed ? ", so it transferred" : ""}.`
      : `Re-ask rule: the agent has re-asked <b class="num">${L.n}</b> of <b class="num">${R().counter_N}</b> times${L.n >= R().counter_N ? ", so it transfers now" : ""}.`}</p>`;
}
// The live read moves only the meters, smoothly, without redrawing the panel.
function showLive() {
  const ml = $("#mlive"); if (ml && L.live) { ml.innerHTML = upsetMeter(L.live.upset, { label: "Live read: upset level" }); animIn(ml); }
  const p = $("#lpanel"); if (!p) return;
  const m = $(".lp-m", p);
  if (!m || !m.classList.contains("live")) { p.innerHTML = panel(); animIn(p); return; }
  const tmp = document.createElement("div"); tmp.innerHTML = panel();
  const nm = $(".lp-m", tmp);
  $$(".meter", m).forEach((old, k) => {
    const nw = $$(".meter", nm)[k]; if (!nw) return;
    const ln = $(".lab .num", old), lnn = $(".lab .num", nw); if (ln && lnn) ln.textContent = lnn.textContent;
    const nf = $(".fill", nw), of = $(".fill", old); if (nf && of) { of.style.background = nf.style.background; of.style.width = nf.dataset.w + "%"; }
    const nn = $(".needle", nw); let on = $(".needle", old);
    if (nn && !on) { on = nn.cloneNode(); on.style.left = "0%"; $(".trk", old).appendChild(on); requestAnimationFrame(() => { on.style.left = nn.dataset.l + "%"; }); }
    else if (nn && on) { on.style.background = nn.style.background; on.style.left = nn.dataset.l + "%"; }
    old.classList.toggle("off", nw.classList.contains("off"));
  });
}

// ---------------------------------------------------------------- the controls on the stage
function talk() {
  if (L.sample) {
    const playing = L.sampleRun > 0 && L.mode === "call";
    if (!playing && L.mode !== "ended") return "";
    const other = L.sample === "tense" ? ["#live/sample-calm", "Play caller 1"] : ["#live/sample", "Play caller 2"];
    return `<div class="talkrow">${playing ? `<button class="btn ghost" data-act="stopsample">Stop</button><button class="btn ghost" data-act="playsample">Restart</button>` : `<a class="btn light" href="${other[0]}">${other[1]}</a><button class="btn ghost" data-act="playsample">Play again</button>`}
      ${L.mode === "ended" && L.lastCall ? `<a class="btn ghost" href="#live/replay">See it in the replay</a>` : ""}<a class="btn ghost" href="#live">Talk to it yourself</a></div>`;
  }
  if (L.mode === "unconfigured" || L.mode === "idle" || L.mode === "connecting") return "";
  if (L.mode === "ended") return `<div class="talkrow"><button class="btn light" data-act="start">Start a new call</button>
    <button class="btn ghost" data-act="again">Same call, listener ${L.listener ? "off" : "on"}</button>
    ${L.lastCall ? `<a class="btn ghost" href="#live/replay">See this call in the replay</a>` : ""}
    ${local() && L.turns.some((t) => t.reply) ? `<span class="savebox">${L.saved ? `<span class="dim">${esc(L.saved)}</span>` : `Save as the sample (local only): <button class="btn ghost sm" data-act="save" data-slot="calm">caller 1</button><button class="btn ghost sm" data-act="save" data-slot="tense">caller 2</button>`}</span>` : ""}</div>`;
  if (L.input === "hands") {
    const st = L.busy ? ["think", "Thinking…"] : L.agentTalking ? ["agent", "Agent speaking"] : L.vad && L.vad.active ? ["you", "Listening to you"] : ["ready", "Your turn: just talk"];
    const lv = L.live ? L.live.upset : null;
    return `<div class="mlive" id="mlive">${upsetMeter(lv, { label: L.live ? "Live read: upset level" : "Upset level", sub: "Listening while you speak" })}</div><div class="talkmain hands">
      <button class="btn ghost sm end" data-act="end">End call</button>
      <div class="orb ${st[0]}" aria-live="polite"><span class="lv" aria-hidden="true">${"<i></i>".repeat(5)}</span><span class="lab">${st[1]}</span></div>
      <button class="btn ghost sm swap" data-act="input">Hold to talk instead</button></div>`;
  }
  const holding = !!L.hold;
  return `<div class="talkmain">
      <button class="btn ghost sm end" data-act="end">End call</button>
      <button class="ptt${holding ? " on" : ""}" id="ptt" data-act="ptt" ${L.busy ? "disabled" : ""} aria-label="${holding ? "Release to send" : "Hold to talk"}">
        <span class="ring" aria-hidden="true"></span><span class="lab">${L.busy ? "Replying…" : holding ? (L.hold.tap ? "Tap to send" : "Release to send") : "Hold to talk"}</span></button>
      <button class="btn ghost sm swap" data-act="input">Hands-free</button></div>`;
}
function tries() {
  if (L.mode !== "call" || L.sample) return "";
  return `<div class="tries"><span class="eyebrow">Try this</span>
      <button class="try" data-say="Say calmly: there's a twelve dollar charge on my bill I don't recognise. Then keep answering its questions, calmly.">Stay calm through the re-asks</button>
      <button class="try" data-say="Answer the same questions with the same polite words, but let your voice tighten each time.">Same polite words, tighter voice</button>
      <button class="try" data-say="Say: can I speak to a person? Any system would transfer that; the page marks it.">Ask for a person in words</button>
      <p class="hint" id="sayhint">${L.sayHint ? esc(L.sayHint) : "Turns under one second are not scored. Up to 20 seconds a turn."}</p></div>`;
}

// ---------------------------------------------------------------- the hand-over card
function handover() {
  if (!L.ended || L.ended.by === "user" || !L.pulled) return "";
  const t = L.turns[L.pulled.turn], d = L.pulled.d, sum = t.summary;
  const W = R().warm;
  const scored = L.turns.map((x, i) => ({ x, i })).filter(({ x }) => !x.after && (x.heard || (x.decision && x.decision.heat !== null && x.decision.heat !== undefined)));
  const hv = (x) => (x.heard || x.decision).heat ?? -1;
  const firstUp = scored.find(({ x }) => hv(x) >= W), firstHot = scored.find(({ x }) => hv(x) >= R().hot);
  const prio = scored.find(({ x }) => (x.heard || x.decision).priority);
  const ruleLine = d.by === "words" ? "Asked for a person in words." : prio ? `Sounded frightened or tearful at turn ${prio.i + 1}. Priority.` : firstUp && (!firstHot || firstUp.i < firstHot.i) ? `Sounded irritated from turn ${firstUp.i + 1}${firstHot ? `, upset at turn ${firstHot.i + 1}` : ""}.` : firstHot ? `Sounded upset from turn ${firstHot.i + 1}.` : "Did not sound upset.";
  const by = d.by === "counter" ? `The agent had re-asked ${times(t.n_before)}: the re-ask rule's limit.` : d.by === "words" ? "Any system would transfer on those words." : plainWhy(d, t.n_before);
  const o = outcome();
  return `<section class="card handover${d.priority ? " prio" : ""}" aria-label="What the person picking up sees">
    <div class="ho-h"><div><span class="eyebrow">Transferred at turn ${L.pulled.turn + 1}</span><h3>What the person picking up sees</h3></div>${chipFor(d)}</div>
    <div class="ho-g">
      <dl class="ho-sum">${sum ? `<dt>Wants</dt><dd>${esc(sum.wants)}</dd><dt>Collected</dt><dd>${esc(sum.collected)}</dd><dt>Tried</dt><dd>${esc(sum.tried)}</dd>` : `<dt>Summary</dt><dd class="dim">The summary could not be written on this call. The transcript goes across with the call.</dd>`}</dl>
      <div class="ho-rule"><span class="eyebrow">From the rule, not written by a model</span>
        <p class="big">${esc(ruleLine)}</p><p>${esc(by)}</p>
        ${o ? `<p class="ho-out">${esc(o)}</p>` : ""}</div>
    </div></section>`;
}

// ---------------------------------------------------------------- redraw helpers
function draw(parts = ["feed", "panel", "foot", "talk", "state", "handover"]) {
  if (!$("#feed")) return;
  if (parts.includes("feed")) { $("#feed").innerHTML = feed(); scrollFeed(); }
  if (parts.includes("panel")) { $("#lpanel").innerHTML = panel(); animIn($("#lpanel")); }
  if (parts.includes("foot")) $("#sfoot").innerHTML = stageFoot();
  if (parts.includes("talk")) { $("#talk").innerHTML = talk(); $("#tries").innerHTML = tries(); }
  if (parts.includes("state")) $("#callstate").innerHTML = callState();
  if (parts.includes("handover")) $("#handover").innerHTML = handover();
  if (parts.includes("switch")) { const a = $(".phead .act"); if (a && !L.sample) a.innerHTML = modeSwitch(); const m = $("#modeline"); if (m) m.innerHTML = modeLine(); const f = $("#feed"); if (f) f.classList.toggle("split", splitOn()); }
  refreshAudioUI();
}
function animIn(el) {
  requestAnimationFrame(() => {
    for (const f of $$(".fill[data-w]", el)) f.style.width = f.dataset.w + "%";
    for (const n of $$(".needle[data-l]", el)) n.style.left = n.dataset.l + "%";
  });
}
function scrollFeed() { const f = $("#feed"); if (f) f.scrollTo({ top: f.scrollHeight, behavior: reduced() ? "auto" : "smooth" }); }

// ---------------------------------------------------------------- the call
function resetCall() {
  stop(); stopHold(true);
  Object.assign(L, { mode: "idle", token: null, history: [], turns: [], n: 0, ruleState: null, busy: false, step: null, notice: null, greeting: null, seed: null,
    ended: null, sayHint: null, pulled: null, handedAt: 0, agentTalking: false, live: null, shortRun: 0, saved: null, shadow: { history: [], n: 0, handed: false, turn: null } });
  if (L.vad) L.vad.active = false;
  const st = $("#stage"); if (st) st.classList.remove("pulled");
  const b = $("#banner"); if (b) b.innerHTML = "";
  L.sampleRun++;
}
async function startCall() {
  unlockAudio();
  try { actx ||= new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch { /* no audio context */ }
  resetCall();
  L.mode = "connecting"; draw(); draw(["switch"]);
  try { await openMic(); }
  catch (e) {
    L.mode = "idle";
    const why = e && e.name === "NotFoundError" ? "No microphone was found on this device" : e && (e.name === "NotAllowedError" || e.name === "SecurityError") ? "The microphone was not allowed" : "The microphone could not be opened";
    sessionStorage.setItem("lc-mic", why);
    location.hash = "#live/sample";
    return;
  }
  try {
    const r = await fetch("/api/turn?op=start", { method: "POST" });
    const j = await r.json();
    if (r.status === 401) { location.reload(); return; }
    if (!r.ok) throw new Error(j.error === "not_configured" ? "Live calls are not set up on this server." : j.message || "The call could not start.");
    L.token = j.token; L.mode = "call"; L.t0 = performance.now();
    const url = j.audio ? b64url(j.audio, "audio/mpeg") : null;
    L.greeting = { text: j.greeting, url, peaks: url ? await peaksOfUrl(url) : null };
    L.history = [{ role: "agent", text: j.greeting }];
    L.shadow = { history: [{ role: "agent", text: j.greeting }], n: 0, handed: false, turn: null };
    L.lastCall = null;
    draw(); draw(["switch"]); tickClock(); levelLoop();
    if (innerWidth <= 820) $(".stage").scrollIntoView({ block: "end", behavior: reduced() ? "auto" : "smooth" });
    if (url) agentSay(url); else armSoon();
  } catch (e) {
    closeMic(); L.mode = "idle"; L.notice = String(e.message || e); draw(); draw(["switch"]);
  }
}
// The agent's voice: the microphone is not listened to while it plays (no barge-in).
function agentSay(url, after) {
  L.agentTalking = true; if (L.vad) L.vad.active = false; draw(["talk"]);
  play(url, { toggle: false, onEnd: () => { if (after) after(); else armSoon(); } });
}
function armSoon() { setTimeout(() => { L.agentTalking = false; if (L.vad) { L.vad.above = 0; L.vad.active = false; } if (L.mode === "call") draw(["talk"]); }, 350); }
function hangUp(silent) {
  stop(); stopHold(true); closeMic();
  if (L.mode === "call") { L.mode = "ended"; L.ended = L.ended || { by: "user" }; buildReplay(); }
  if (!silent) { draw(); draw(["switch"]); }
}
function tickClock() { if (L.mode !== "call") return; const c = $("#clock"); if (c) c.textContent = clock(); setTimeout(tickClock, 1000); }

// ---------------------------------------------------------------- microphone: one stream for the whole call
async function openMic() {
  if (L.mic) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { const e = new Error("no media"); e.name = "NotFoundError"; throw e; }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  await ctx.resume();
  const src = ctx.createMediaStreamSource(stream), proc = ctx.createScriptProcessor(4096, 1, 1);
  const mic = { stream, ctx, src, proc, chunks: null, pre: [], level: 0, hist: new Array(5).fill(0) };
  L.vad = { active: false, above: 0, quiet: 0, chunks: [], noise: 0.006, t0: 0, lastPeek: 0, peekBusy: false };
  proc.onaudioprocess = (e) => onAudio(new Float32Array(e.inputBuffer.getChannelData(0)), ctx.sampleRate);
  src.connect(proc); proc.connect(ctx.destination);
  L.mic = mic;
}
function closeMic() {
  const m = L.mic; if (!m) return;
  try { m.proc.disconnect(); m.src.disconnect(); m.stream.getTracks().forEach((t) => t.stop()); m.ctx.close(); } catch { /* already closed */ }
  L.mic = null; L.live = null;
}
// Voice-activity check: energy against a running noise floor, with a hangover of about 0.7 s of quiet.
function onAudio(buf, rate) {
  const m = L.mic; if (!m) return;
  let e = 0; for (let i = 0; i < buf.length; i += 4) e += buf[i] * buf[i];
  const rms = Math.sqrt(e / (buf.length / 4));
  m.level = rms;
  m.pre.push(buf); if (m.pre.length > 4) m.pre.shift();
  if (L.input === "hold") { if (m.chunks) { m.chunks.push(buf); livePeek(m.chunks, rate, (performance.now() - L.hold.t0) / 1000); } return; }
  const V = L.vad, armed = L.mode === "call" && !L.busy && !L.agentTalking && !document.hidden && !L.ended;
  if (!armed) { if (V.active) { V.active = false; V.chunks = []; } V.above = 0; return; }
  const thr = Math.max(0.01, V.noise * 3.5);
  if (!V.active) {
    if (rms < V.noise * 2.5) V.noise = V.noise * 0.97 + rms * 0.03;
    V.above = rms > thr ? V.above + 1 : 0;
    if (V.above >= 2) { V.active = true; V.chunks = m.pre.slice(); V.quiet = 0; V.t0 = performance.now(); L.live = null; draw(["talk"]); }
    return;
  }
  V.chunks.push(buf);
  V.quiet = rms > thr * 0.6 ? 0 : V.quiet + buf.length / rate;
  const dur = V.chunks.reduce((a, c) => a + c.length, 0) / rate;
  livePeek(V.chunks, rate, dur - V.quiet);
  if (V.quiet >= END_QUIET || dur >= MAX_S) {
    const chunks = V.chunks, speech = dur - V.quiet;
    V.active = false; V.chunks = []; V.above = 0;
    if (speech < MIN_SPEECH) {
      L.shortRun++; L.live = null;
      if (L.shortRun >= 3) { L.input = "hold"; L.shortRun = 0; L.notice = "Short sounds kept cutting in, so the call switched to hold-to-talk. You can switch back to hands-free below."; draw(["feed", "talk", "foot"]); }
      else { L.sayHint = "That was under one second: too short to score, carried on."; draw(["talk", "panel"]); const p = $("#sayhint"); if (p) p.textContent = L.sayHint; }
      return;
    }
    L.shortRun = 0;
    const keep = Math.max(1, chunks.length - Math.floor((V.quiet - 0.3) * rate / 4096));
    const c2 = chunks.slice(0, keep);
    sendTurn(toWav(c2, rate), peaksFromChunks(c2), c2.reduce((a, c) => a + c.length, 0) / rate);
  }
}
// The live read: every second or so, the last 2.5 s go to the light handler. Stops when the tab is hidden.
function livePeek(chunks, rate, speechSecs) {
  const V = L.vad, now = performance.now();
  if (!L.listener || !S.D.live || !S.D.live.listener || document.hidden || V.peekBusy || speechSecs < 1.2 || now - V.lastPeek < PEEK_EVERY) return;
  V.peekBusy = true; V.lastPeek = now;
  const want = Math.floor(PEEK_WIN * rate), win = []; let got = 0;
  for (let i = chunks.length - 1; i >= 0 && got < want; i--) { win.unshift(chunks[i]); got += chunks[i].length; }
  const f = new FormData(); f.append("token", L.token); f.append("file", toWav(win, rate), "w.wav");
  const run = L.sampleRun;
  fetch("/api/turn?op=peek", { method: "POST", body: f }).then((r) => r.json()).then((j) => {
    if (j.token) setToken(j.token);
    if (j.upset === undefined || run !== L.sampleRun) return;
    L.peeks++;
    const active = L.input === "hold" ? !!L.hold : V.active;
    if (!active && !L.busy) return;
    L.live = { upset: j.upset, frightened: j.frightened, tearful: j.tearful };
    showLive();
  }).catch(() => {}).finally(() => { V.peekBusy = false; });
}
const tokN = (t) => { const m = /\.(\d+)\./.exec(t || ""); return m ? +m[1] : -1; };
function setToken(t) { if (tokN(t) >= tokN(L.token)) L.token = t; }
function levelLoop() {
  if (L.mode !== "call" || !L.mic) return;
  const m = L.mic, lv = Math.min(1, Math.pow(m.level * 9, 0.7));
  m.hist.push(lv); m.hist.shift();
  const bars = $$(".orb .lv i");
  const on = L.input === "hands" ? L.vad.active : !!L.hold;
  bars.forEach((b, i) => { b.style.transform = `scaleY(${on ? 0.25 + m.hist[(i + 2) % 5] * 1.6 : 0.25})`; });
  $$(".inlevel i").forEach((b) => { b.style.height = Math.max(6, lv * 100) + "%"; });
  const o = $(".orb"); if (o) { const want = L.busy ? "think" : L.agentTalking ? "agent" : on ? "you" : "ready"; if (!o.classList.contains(want)) draw(["talk"]); }
  setTimeout(levelLoop, 80);
}
function startHold(tap = false) {
  if (L.mode !== "call" || L.busy || L.hold || !L.mic) return;
  stop(); L.agentTalking = false;
  if (L.mic.ctx.state !== "running") L.mic.ctx.resume();
  L.mic.chunks = []; L.live = null;
  L.hold = { t0: performance.now(), tap };
  draw(["talk"]);
  const tick = () => { if (!L.hold) return; if ((performance.now() - L.hold.t0) / 1000 >= MAX_S) return endHold(); L.hold.to = setTimeout(tick, 200); };
  tick();
}
function stopHold(discard) {
  const h = L.hold; if (!h) return null;
  clearTimeout(h.to); L.hold = null;
  const chunks = L.mic ? L.mic.chunks : null; if (L.mic) L.mic.chunks = null;
  return discard ? null : { chunks, rate: L.mic ? L.mic.ctx.sampleRate : 48000 };
}
function endHold() {
  const r = stopHold(false); if (!r) return;
  const n = r.chunks ? r.chunks.reduce((a, c) => a + c.length, 0) : 0, secs = n / r.rate;
  if (secs < 1) { L.turns.push({ short: true }); L.live = null; draw(["feed", "panel", "talk", "foot"]); return; }
  sendTurn(toWav(r.chunks, r.rate), peaksFromChunks(r.chunks), secs);
}
function peaksFromChunks(chunks, n = 64) {
  const all = chunks.reduce((a, c) => a + c.length, 0), step = Math.max(1, Math.floor(all / n)), out = new Array(n).fill(0);
  let i = 0; for (const c of chunks) for (const v of c) { const k = Math.min(n - 1, Math.floor(i / step)); const a = Math.abs(v); if (a > out[k]) out[k] = a; i++; }
  const top = Math.max(...out) || 1;
  return out.map((v) => Math.round(100 * Math.pow(v / top, 0.8)));
}

// ---------------------------------------------------------------- one turn through /api/turn
async function sendTurn(blob, peaks, secs) {
  const callerUrl = URL.createObjectURL(blob);
  const t = { callerUrl, callerPeaks: peaks, callerDur: secs, blob, n_before: L.n, transcript: undefined };
  L.turns.push(t); L.busy = true; L.step = "heard"; L.notice = null; L.sayHint = null;
  draw(["feed", "talk", "foot"]);
  const f = new FormData();
  f.append("file", blob, "turn.wav");
  const sh = L.listener ? { history: L.shadow.history, n: L.shadow.n, handed: L.shadow.handed } : null;
  f.append("state", JSON.stringify({ token: L.token, history: L.history, n_reasked: L.n, rule_state: L.ruleState, listener: L.listener, fault: L.fault, turn: L.turns.length, shadow: sh }));
  let res;
  try { res = await fetch("/api/turn", { method: "POST", body: f }); }
  catch { return turnFailed(t, "The connection dropped before the turn arrived. Say it again."); }
  if (res.status === 401) { location.reload(); return; }
  if (!(res.headers.get("content-type") || "").includes("ndjson")) {
    const j = await res.json().catch(() => ({}));
    if (j.stage === "short") { L.turns[L.turns.indexOf(t)] = { short: true }; L.busy = false; L.step = null; return draw(["feed", "panel", "talk", "foot"]); }
    if (j.error === "cap" || j.error === "session") { L.turns.pop(); L.busy = false; L.notice = j.message; hangUp(); return; }
    return turnFailed(t, j.message || j.error || "The turn could not be sent.");
  }
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let k;
    while ((k = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, k); buf = buf.slice(k + 1); if (line.trim()) await onStage(t, JSON.parse(line)); }
  }
  if (L.busy) turnFailed(t, "The turn ended early. The call can go on.");
}
async function onStage(t, m) {
  if (m.stage === "heard") {
    t.transcript = m.transcript; t.transcriptError = m.transcript_error; t.timings = { transcript: m.ms }; L.step = "listened";
    draw(["feed", "foot"]);
  } else if (m.stage === "listened") {
    Object.assign(t, { decision: m.decision, heard: m.heard, signals: m.signals, note: m.note_sent, listenerError: m.listener_error });
    t.timings.listener = m.ms; if (m.rule_state) L.ruleState = m.rule_state; L.step = "reply"; L.live = null;
    draw(["feed", "panel", "foot"]);
    if (m.decision && m.decision.action === "handoff") pullOut(t, m.decision);
  } else if (m.stage === "reply") {
    if (m.decision) t.decision = m.decision;
    Object.assign(t, { reply: m.reply, reasked: m.reasked, checked: m.checked, summary: m.summary, words_upset: m.words_upset, handoff: t.decision && t.decision.action === "handoff" });
    t.shadow = L.listener ? (m.shadow === undefined ? null : m.shadow) : undefined;
    t.timings.reply = m.ms;
    L.history.push({ role: "caller", text: t.transcript || "", note: L.listener ? t.note : null });
    L.history.push({ role: "agent", text: m.reply, reasked: m.reasked });
    if (m.reasked) L.n++;
    if (L.listener && m.shadow && !m.shadow.failed && !L.shadow.handed) {
      L.shadow.history.push({ role: "caller", text: t.transcript || "" }, { role: "agent", text: m.shadow.reply, reasked: m.shadow.reasked });
      if (m.shadow.reasked) L.shadow.n++;
      if (m.shadow.handoff) { L.shadow.handed = true; L.shadow.turn = L.turns.indexOf(t); }
    }
    L.step = "reply";
    draw(["feed", "panel"]);
    if (m.words_handoff) pullOut(t, t.decision);
  } else if (m.stage === "done") {
    t.timings = { ...t.timings, ...m.timings }; setToken(m.token); L.busy = false; L.step = "done";
    if (m.audio) { t.agentUrl = b64url(m.audio, "audio/mpeg"); t.agentPeaks = await peaksOfUrl(t.agentUrl); } else t.voiceError = true;
    const ending = t.handoff;
    if (ending) L.ended = { by: t.decision.by || "rule", turn: L.turns.indexOf(t) };
    draw(["feed", "panel", "foot", "talk"]);
    if (t.agentUrl) agentSay(t.agentUrl, ending ? finishHandoff : null);
    else if (ending) finishHandoff(); else armSoon();
  } else if (m.stage === "error") {
    turnFailed(t, m.message);
  }
}
function finishHandoff() {
  closeMic(); L.agentTalking = false; L.mode = "ended"; buildReplay(); draw(); draw(["switch"]); tickLoop();
  const h = $("#handover"); if (h && h.firstElementChild) setTimeout(() => h.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }), 900);
}
function turnFailed(t, msg) {
  L.busy = false; L.step = null;
  t.failed = true; if (t.transcript === undefined) t.transcript = null; if (t.reply === undefined) t.reply = "Sorry, I missed that. Could you say it again?";
  L.notice = msg;
  draw(["feed", "panel", "talk", "foot"]); armSoon();
}
function b64url(b64, type) { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return URL.createObjectURL(new Blob([u], { type })); }
async function peaksOfUrl(url) {
  try { const ctx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 2, 22050); const buf = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer()); return peaksFromBuffer(buf); }
  catch { return null; }
}

// ---------------------------------------------------------------- the recorded calls, played through the same view
function playSample() {
  unlockAudio();
  try { actx ||= new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch { /* no audio context */ }
  const X = sampleData(L.sample);
  if (!X) return;
  const key = L.sample;
  resetCall(); L.sample = key;
  const run = L.sampleRun;
  L.mode = "call"; L.t0 = performance.now(); setTimeout(tickClock, 1000);
  if (innerWidth <= 820) setTimeout(() => { const s = $(".stage"); if (s) s.scrollIntoView({ block: "end", behavior: reduced() ? "auto" : "smooth" }); }, 50);
  L.greeting = { text: X.greeting, url: X.greeting_audio.audio, peaks: X.greeting_audio.peaks };
  L.seed = X.seed || null;
  draw();
  const alive = () => run === L.sampleRun && S.route.view === "live" && L.sample === key;
  const wait = (ms) => new Promise((r) => setTimeout(r, reduced() ? Math.min(ms, 200) : ms));
  const playP = (url) => new Promise((r) => play(url, { toggle: false, onEnd: () => r() }));
  (async () => {
    await playP(X.greeting_audio.audio); if (!alive()) return;
    for (const [i, rt] of X.turns.entries()) {
      await wait(450); if (!alive()) return;
      const t = { callerUrl: rt.caller.audio, callerPeaks: rt.caller.peaks, callerDur: rt.caller.dur, n_before: rt.n_before, transcript: undefined, after: rt.after };
      L.turns.push(t); L.busy = true; L.step = "heard"; draw(["feed", "talk", "foot"]);
      await playP(rt.caller.audio); if (!alive()) return;
      const T = rt.timings || {};
      await wait(T.transcript || 400); if (!alive()) return;
      await onStage(t, { stage: "heard", transcript: rt.transcript, ms: T.transcript });
      await wait(Math.max(0, (T.listener || 400) - (T.transcript || 0))); if (!alive()) return;
      if (rt.after) { t.heard = rt.heard; t.signals = rt.signals; t.timings.listener = T.listener; L.step = "reply"; draw(["feed", "panel", "foot"]); }
      else await onStage(t, { stage: "listened", decision: rt.decision, heard: rt.heard, signals: rt.signals, note_sent: rt.note, ms: T.listener, rule_state: null });
      await wait(T.reply || 900); if (!alive()) return;
      if (rt.after) {
        t.words_upset = rt.words_upset; t.shadow = rt.shadow; t.timings.reply = T.reply;
        if (rt.shadow && rt.shadow.reasked) L.shadow.n++;
        if (rt.shadow && rt.shadow.handoff) { L.shadow.handed = true; L.shadow.turn = i; }
        t.timings = { ...t.timings, ...T }; L.busy = false; L.step = "done";
        draw(["feed", "panel", "foot", "talk"]);
        await wait(Math.max(1800, wordsSecs(rt.shadow && rt.shadow.reply) * 1000)); if (!alive()) return;
        if (L.shadow.handed) break;
        continue;
      }
      await onStage(t, { stage: "reply", reply: rt.reply, reasked: rt.reasked, checked: "clean", summary: rt.summary, words_upset: rt.words_upset, shadow: rt.shadow, decision: rt.decision.by === "words" ? rt.decision : undefined, words_handoff: rt.decision.by === "words" });
      await wait(T.voice || 400); if (!alive()) return;
      t.timings = { ...t.timings, ...T }; L.busy = false; L.step = "done";
      t.agentUrl = rt.agent && rt.agent.audio; t.agentPeaks = rt.agent && rt.agent.peaks;
      const ending = rt.decision.action === "handoff";
      if (ending) L.ended = { by: rt.decision.by || "rule", turn: i };
      draw(["feed", "panel", "foot", "talk"]);
      if (t.agentUrl) await playP(t.agentUrl); if (!alive()) return;
      if (ending) draw(["handover"]);
    }
    L.mode = "ended"; if (!L.ended) L.ended = { by: "user" }; buildReplay(); draw();
    const h = $("#handover"); if (h && h.firstElementChild && innerWidth > 820) h.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "nearest" });
  })();
}

// ---------------------------------------------------------------- local-only: save an ended call as a recorded sample
async function saveSample(slot) {
  const b64 = async (blob) => { const u = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
  const get = async (url) => (url ? b64(await (await fetch(url)).blob()) : null);
  L.saved = "Saving…"; draw(["talk"]);
  try {
    const turns = [];
    for (const t of L.turns) {
      if (t.short || !t.blob) continue;
      turns.push({ caller_wav: await b64(t.blob), caller_peaks: t.callerPeaks, caller_dur: t.callerDur, agent_mp3: await get(t.agentUrl), agent_peaks: t.agentPeaks,
        transcript: t.transcript, signals: t.signals, heard: t.heard, decision: t.decision, note: t.note || null, reply: t.reply, reasked: !!t.reasked, summary: t.summary || null,
        n_before: t.n_before, timings: t.timings, words_upset: t.words_upset ?? null, shadow: t.shadow || null });
    }
    const body = { slot, greeting: L.greeting.text, greeting_mp3: await get(L.greeting.url), greeting_peaks: L.greeting.peaks, turns,
      handed_turn: L.pulled ? L.pulled.turn : null, shadow_handed_turn: L.shadow ? L.shadow.turn : null };
    const r = await fetch("/api/samplesave", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    L.saved = r.ok ? `Saved as caller ${slot === "calm" ? 1 : 2}. Reload to see it in the recorded calls.` : j.error || "Could not save.";
  } catch (e) { L.saved = "Could not save: " + (e.message || e); }
  draw(["talk"]);
}

// ---------------------------------------------------------------- replay of the last call
function buildReplay() {
  if (!L.turns.length) { L.lastCall = null; return; }
  let prompt = L.greeting ? L.greeting.text : "";
  let rule = null, ctr = null;
  const turns = L.turns.filter((t) => !t.after).map((t, i) => {
    const d = t.short ? { action: "keep", heat: null, why: "turn under one second, not scored" } : (L.listener ? t.decision : (t.heard || t.decision)) || { action: "keep", heat: null, why: "" };
    if (rule === null && d.action === "handoff") rule = { turn: i, why: d.why };
    if (ctr === null && !t.short && (t.n_before || 0) >= R().counter_N) ctr = i;
    const row = { turn: i, clip: `live_${i}`, audio: t.callerUrl || null, dur: null, heat: d.heat ?? null, action: d.action, priority: !!d.priority, why: d.why,
      n_reprompts: t.n_before || 0, prompt, transcript: t.short ? "Too short to score" : t.transcript || null, text: null, agent_note: L.listener ? t.note || null : null, scored: !t.short };
    prompt = t.reply || prompt;
    if (t.callerUrl && t.callerPeaks) S.D.peaks[t.callerUrl] = t.callerPeaks;
    return row;
  });
  L.lastCall = { id: "replay", turns, rule_turn: rule ? rule.turn : null, rule_why: rule ? rule.why : "", counter_turn: L.shadow && L.shadow.turn !== null ? L.shadow.turn : ctr, listener: L.listener, sample: L.sample };
}
function replayView(view) {
  const c = L.lastCall;
  if (!c) { view.innerHTML = `${header({ crumb: `<a href="#live">Live call</a>`, title: "No call to replay yet", purpose: "Make a call, or play a recorded one, and its replay appears here." })}<a class="btn" href="#live">Go to the live call</a>`; return; }
  const ri = c.turns.findIndex((t) => t.turn === c.rule_turn);
  const back = c.sample ? (c.sample === "calm" ? "#live/sample-calm" : "#live/sample") : "#live";
  replayCall(view, c, {
    head: header({ crumb: `<a href="${back}">Live call</a><span>/</span><span>Replay</span>`,
      title: ri >= 0 ? `${c.listener ? "Handed to a person" : "The listener would have handed off"} at turn ${ri + 1}` : "Kept with the AI agent",
      purpose: `${c.sample ? "The recorded call" : "Your call"}, turn by turn, in the same replay as the held-out calls. The transcript track is not computed for live calls. Nothing here was stored on the server.`,
      action: `<a class="btn quiet sm" href="${back}">${IC.back} Back to the call</a>` }),
    foot: `<a class="nextlink" href="#calls"><span>Next</span><b>The same view for every held-out call</b>${IC.next}</a>`,
  });
}

// ---------------------------------------------------------------- events
function bind(view) {
  const mic = sessionStorage.getItem("lc-mic");
  if (mic && L.sample) { sessionStorage.removeItem("lc-mic"); const f = $("#feed .invite p"); if (f) f.insertAdjacentHTML("beforebegin", `<p class="warn">${esc(mic)}, so here is a recorded call instead. Nothing was sent.</p>`); }
  view.onclick = (e) => {
    const h = e.target.closest("[data-href]"); if (h) { location.hash = h.dataset.href; return; }
    const s = e.target.closest("[data-say]"); if (s) { L.sayHint = s.dataset.say; const p = $("#sayhint"); if (p) p.textContent = L.sayHint; return; }
    const b = e.target.closest("[data-act]"); if (!b || b.disabled) return;
    const a = b.dataset.act;
    if (a === "start") startCall();
    else if (a === "again") { L.listener = !L.listener; draw(["switch"]); startCall(); }
    else if (a === "end") hangUp();
    else if (a === "lon" || a === "loff") { L.listener = a === "lon"; draw(["switch", "panel", "feed"]); }
    else if (a === "fault") { L.fault = b.checked; }
    else if (a === "input") { stopHold(true); L.input = L.input === "hands" ? "hold" : "hands"; L.shortRun = 0; if (L.vad) L.vad.active = false; draw(["talk", "foot"]); }
    else if (a === "playsample") playSample();
    else if (a === "stopsample") { L.sampleRun++; stop(); L.mode = "ended"; L.busy = false; L.step = L.step && "done"; buildReplay(); draw(); }
    else if (a === "save") saveSample(b.dataset.slot);
  };
  // hold to talk: pointer (a quick tap starts a tap-to-send turn instead), and Space
  view.onpointerdown = (e) => {
    const p = e.target.closest("#ptt"); if (!p || p.disabled) return;
    e.preventDefault();
    if (L.hold && L.hold.tap) return endHold();
    startHold(false); L.downAt = performance.now();
  };
  const up = () => { if (!L.hold || L.hold.tap) return; if (performance.now() - (L.downAt || 0) < 300) { L.hold.tap = true; draw(["talk"]); return; } endHold(); };
  view.onpointerup = up; view.onpointercancel = up;
  view.oncontextmenu = (e) => { if (e.target.closest("#ptt")) e.preventDefault(); };
}
addEventListener("keydown", (e) => {
  if (S.route.view !== "live" || e.code !== "Space" || e.repeat || e.target.closest("input,textarea,select,button,a")) return;
  if (L.mode !== "call" || L.sample || L.input !== "hold") return;
  e.preventDefault(); startHold(false);
});
addEventListener("keyup", (e) => { if (S.route.view === "live" && e.code === "Space" && L.hold && !L.hold.tap) { e.preventDefault(); endHold(); } });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  if (L.hold) { stopHold(true); L.notice = "Paused while the tab was in the background. That turn was not sent."; draw(["feed", "talk", "foot"]); }
  if (L.vad && L.vad.active) { L.vad.active = false; L.vad.chunks = []; L.notice = "Paused while the tab was in the background. That turn was not sent."; draw(["feed", "talk"]); }
  if (L.sample && L.mode === "call") { L.sampleRun++; stop(); L.mode = "ended"; L.busy = false; L.notice = "Stopped while the tab was in the background."; buildReplay(); draw(); }
});
export function leaveLive(to) {
  stopHold(true);
  if (L.sample) { L.sampleRun++; stop(); if (L.mode === "call") { L.mode = "ended"; L.busy = false; buildReplay(); } }
  else if (L.mode === "call" && to !== "live") hangUp(true);
}
export { chime };
// Call inside a tap: iOS only lets an audio context made in a gesture play later.
export function warmAudio() { try { actx ||= new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch { /* no audio context */ } }
