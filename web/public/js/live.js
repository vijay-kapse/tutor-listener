// Live call: the visitor talks to the Northline Mobile phone agent. Each turn goes to /api/turn, which streams back
// the transcript, the listener model's read and the rule's decision, the agent's reply and its voice.
// #live/sample plays a recorded run of this same view (no microphone). #live/replay opens the last call in the replay.
import { $, $$, esc, S, IC, CHIP, WORD, play, stop, unlockAudio, wave, upsetMeter, fearMeter, plainWhy, peaksFromBuffer, refreshAudioUI, reduced, times } from "./core.js";
import { header } from "./shell.js";
import { toWav } from "./listen.js";
import { replayCall } from "./calls.js";

const MAX_S = 20;
const L = {
  mode: "idle",          // idle | connecting | call | ended | unconfigured
  listener: true, token: null, history: [], turns: [], n: 0, ruleState: null,
  mic: null, hold: null, busy: false, step: null, notice: null, greeting: null, t0: 0,
  ended: null,            // { by: "handoff" | "user", turn }
  sample: null,           // "on" | "off" when the recorded call is shown
  sampleRun: 0, cfg: null, lastCall: null,
};
const ACOL = { keep: "var(--keep)", watch: "var(--watch)", handoff: "var(--hand)", ignore: "var(--ignore)", short: "var(--short)" };
const s1 = (ms) => (ms === null || ms === undefined ? "–" : `${(ms / 1000).toFixed(1)} s`);
const R = () => S.D.rule;

// ---------------------------------------------------------------- view
export function liveView(view, arg) {
  if (arg === "replay") return replayView(view);
  const wantSample = arg === "sample" || arg === "sample-off";
  if (wantSample) {
    if (L.mode === "call") hangUp(true);
    const v = arg === "sample-off" ? "off" : "on";
    if (L.sample !== v) resetCall(); L.sample = v; L.listener = v === "on";
  } else if (L.sample) { resetCall(); L.sample = null; L.listener = true; }
  const live = S.D.live || {};
  if (!wantSample && !live.configured && L.mode === "idle") L.mode = "unconfigured";
  const sample = L.sample ? S.D.live_sample : null;
  view.innerHTML = `${header({ crumb: L.sample ? `<a href="#live">Live call</a><span>/</span><span>Recorded sample</span>` : "Live call",
      title: L.sample ? "A recorded call, played back" : "Talk to the agent",
      purpose: L.sample ? "A run of this page recorded earlier: the caller's voice is synthesised, everything else is what the services returned on the day."
        : "Call the support line of Northline Mobile, a made-up carrier. An AI agent answers out loud. A listener hears how each of your turns sounds and steers what the agent says next, and when it hands you to a person.",
      action: modeSwitch() })}
    <p class="modeline" id="modeline">${modeLine()}</p>
    ${L.sample && !sample ? `<div class="card empty"><b>The recorded call is not in this build</b><p>Run src/build_live_sample.mjs to add it.</p></div>` : `
    <div class="lc">
      <section class="stage" aria-label="The call">
        <div class="stage-top"><span class="who"><span class="logo" aria-hidden="true">N</span><span><b>Northline Mobile</b><span>Support line${L.sample ? " · recorded" : ""}</span></span></span><span id="callstate">${callState()}</span></div>
        <div class="feed" id="feed" aria-live="polite">${feed()}</div>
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
function modeSwitch() {
  const on = L.listener, base = L.sample ? "#live/sample" : null;
  return `<div class="lswitch" role="group" aria-label="Listener">
    <button ${base ? `data-href="${base}"` : 'data-act="lon"'} aria-pressed="${on}"${L.mode === "call" && !L.sample ? " disabled" : ""}>Listener on</button>
    <button ${base ? `data-href="${base}-off"` : 'data-act="loff"'} aria-pressed="${!on}"${L.mode === "call" && !L.sample ? " disabled" : ""}>Listener off</button></div>`;
}
function modeLine() {
  return L.listener
    ? `<b>Listener on.</b> Every turn is heard; its line reaches the agent, and it can hand you to a person.`
    : `<b>Listener off.</b> The agent hears only your words. It transfers only after it has re-asked <span class="num">${R().counter_N}</span> times, like most phone systems today.`;
}
function callState() {
  if (L.mode === "call") return `<span class="pill-live"><i></i>On call <span class="num" id="clock">${clock()}</span></span>`;
  if (L.mode === "connecting") return `<span class="pill-dim">Connecting…</span>`;
  if (L.mode === "ended") return `<span class="pill-dim">${L.ended && L.ended.by === "handoff" ? "Transferred to a person" : "Call ended"}</span>`;
  if (L.sample) return `<span class="pill-dim">Recorded</span>`;
  return `<span class="pill-dim">Not connected</span>`;
}
const clock = () => { const s = Math.max(0, Math.round((performance.now() - L.t0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

// ---------------------------------------------------------------- the conversation (dark stage)
function feed() {
  if (L.mode === "unconfigured") return `<div class="invite"><h2>Live calls are not set up on this server</h2>
    <p>The agent's voice or its replies need keys this deployment does not have. Everything else in the workspace works, and a recorded call shows what a live one looks like.</p>
    <div class="row"><a class="btn light" href="#live/sample">Watch a sample live call</a></div></div>`;
  if (!L.turns.length && !L.greeting) {
    if (L.sample) return `<div class="invite"><h2>Listen to a recorded call</h2><p>A caller disputes a charge on their bill, and grows more fed up. Watch the listener read each turn and steer the agent. Switch the listener off above to hear the same call without it.</p>
      <div class="row"><button class="btn light" data-act="playsample">${IC.play} Play the recorded call</button></div></div>`;
    return `<div class="invite"><h2>Call the Northline support line</h2>
      <p>Hold the button and speak, as a customer would. Ask about a charge on your bill, report a lost phone, or change your plan.</p>
      <p class="fine">Your browser will ask for the microphone. It is used only while you hold the button. Each turn is sent once to be heard and transcribed, then discarded: nothing is stored.</p>
      <div class="row"><button class="btn light" data-act="start" ${L.mode === "connecting" ? "disabled" : ""}>${L.mode === "connecting" ? "Connecting…" : "Start the call"}</button><a class="btn ghost" href="#live/sample">Watch a sample live call</a></div>
      ${L.notice ? `<p class="warn">${esc(L.notice)}</p>` : ""}</div>`;
  }
  let h = "";
  if (L.greeting) h += bubbleAgent(L.greeting, 0);
  L.turns.forEach((t, i) => { h += bubbleCaller(t, i); if (t.reply !== undefined || t.failed) h += bubbleAgent(t, i + 1); });
  if (L.notice) h += `<div class="sysmsg">${esc(L.notice)}</div>`;
  return h;
}
function bubbleAgent(t, i) {
  const text = t.reply ?? t.text, url = t.agentUrl || t.url;
  return `<div class="b agent${t.handoff ? " xfer" : ""}"><span class="who">Agent</span><div class="bb">
    ${url ? `<div class="aw">${wave(url, { size: "sm", peaks: t.agentPeaks || t.peaks })}</div>` : ""}
    <p>${text === undefined ? `<span class="typing"><i></i><i></i><i></i></span>` : esc(text)}</p>
    ${t.voiceError ? `<span class="berr">Voice unavailable on this turn; the reply is shown as text.</span>` : ""}
    ${t.checked && t.checked !== "clean" ? `<span class="berr">${t.checked === "regenerated" ? "First draft named how the caller sounds; rewritten." : t.checked === "safe line" ? "Drafts named how the caller sounds; a safe line was used." : "The agent did not answer; a safe line was used."}</span>` : ""}</div></div>`;
}
function bubbleCaller(t, i) {
  if (t.short) return `<div class="b caller"><span class="who">You</span><div class="bb short"><p>Too short to score. Carried on.</p></div></div>`;
  const d = t.decision;
  return `<div class="b caller"><span class="who">You · turn ${i + 1}</span><div class="bb">
    ${t.callerUrl ? `<div class="aw">${wave(t.callerUrl, { size: "sm", peaks: t.callerPeaks })}</div>` : ""}
    <p>${t.transcript === undefined ? `<span class="typing"><i></i><i></i><i></i></span>` : t.transcript ? esc(t.transcript) : `<span class="dim">Words not made out</span>`}</p>
    ${d ? `<span class="bchip">${chipFor(d)}</span>` : ""}</div></div>`;
}
const chipFor = (d) => `<span class="chip ${d.priority ? "prio" : d.action}">${d.priority ? "Hand off, priority" : CHIP[d.action] || d.action}</span>`;

// Under the stage: the live input while you hold, the agent's voice while it speaks, else the last turn's timings.
function stageFoot() {
  if (L.hold) return `<div class="inlevel" aria-hidden="true">${"<i></i>".repeat(48)}</div><div class="footl"><span>Listening to you</span><span class="num" id="holdt">0.0 s</span></div>`;
  const t = L.turns[L.turns.length - 1];
  if (L.busy || (t && t.timings)) return steps(t);
  return `<div class="footl dim"><span>${L.mode === "call" ? "Hold the button below and speak" : L.sample ? "Recorded call" : "Not connected"}</span><span></span></div>`;
}
function steps(t) {
  const T = (t && t.timings) || {}, st = L.step || "done";
  const order = ["heard", "listened", "reply", "done"];
  const at = order.indexOf(st);
  const cell = (k, label, ms, i) => `<div class="st ${at > i || st === "done" ? "ok" : at === i ? "run" : ""}"><span>${label}</span><b class="num">${at > i || st === "done" ? s1(ms) : at === i ? "…" : ""}</b></div>`;
  return `<div class="steps">${cell("heard", "Heard you", T.transcript, 0)}${cell("listened", "Listener's read", T.listener, 1)}${cell("reply", "Agent's reply", T.reply, 2)}${cell("voice", "Voice", T.voice, 3)}
    <div class="st tot ${st === "done" ? "ok" : ""}"><span>Turn total</span><b class="num">${st === "done" ? s1(T.total) : "…"}</b></div></div>`;
}

// ---------------------------------------------------------------- what the listener hears (light panel)
function panel() {
  const t = [...L.turns].reverse().find((x) => x.decision);
  const heard = t ? (t.heard || null) : null, d = t ? t.decision : null, sig = t ? t.signals : null;
  const kind = sig && sig.frightened !== undefined && sig.frightened !== null ? Math.max(sig.frightened, sig.tearful) : null;
  const off = !L.listener;
  const word = (x) => (x.priority ? "Hand off, priority" : CHIP[x.action]);
  return `<div class="lp-h"><h3>What the listener hears</h3><span>${t ? `Turn ${L.turns.indexOf(t) + 1}` : "No turns yet"}</span></div>
    ${t && t.listenerError ? `<p class="lp-err">The listener model did not answer on this turn, so it was decided on the re-ask rule alone.</p>` : ""}
    <div class="lp-m">${upsetMeter(sig ? sig.upset : null, { sub: t ? "Not heard" : "No turn yet" })}${fearMeter(kind)}</div>
    <div class="lp-act"><span>${off ? "The listener would say" : "The rule's decision"}</span>${heard || (d && !off) ? `<span class="chip ${(off ? heard : d).priority ? "prio" : (off ? heard : d).action}">${word(off ? heard : d)}</span>` : `<span class="chip plain">–</span>`}</div>
    ${off && t ? `<div class="lp-act"><span>What happened, listener off</span>${chipFor(d)}</div>` : ""}
    ${t ? `<p class="lp-why">${esc(off && heard ? plainWhy(heard, t.n_before) : plainWhy(d, t.n_before))}</p>` : ""}
    <div class="lp-h2">Whispered to the agent</div>
    <ol class="whispers">${L.turns.length ? L.turns.map((x, i) => `<li><span class="n num">${i + 1}</span><span>${x.short ? "Too short to score. Nothing sent." : x.decision === undefined ? "…" : x.note ? esc(x.note) : off ? "Nothing. The listener is off." : "Nothing. The agent carries on."}</span></li>`).join("") : `<li class="dim"><span class="n"></span><span>Each note the listener sends appears here, as it is sent.</span></li>`}</ol>
    <div class="lp-h2">This call</div>
    <div class="lstrip" aria-label="This call's turns">${L.turns.length ? L.turns.map((x, i) => `<i class="cell-${x.short ? "short" : x.decision ? (x.decision.priority ? "prio" : x.decision.action) : "pending"}" title="Turn ${i + 1}"></i>`).join("") : `<span class="dim">No turns yet</span>`}</div>
    <p class="lp-ctr">Re-ask rule: the agent has re-asked <b class="num">${L.n}</b> of <b class="num">${R().counter_N}</b> times${L.n >= R().counter_N ? ", so it would transfer now" : ""}.</p>`;
}

// ---------------------------------------------------------------- the talk bar
function talk() {
  if (L.sample) {
    const playing = L.sampleRun > 0 && L.mode === "call";
    if (!playing && L.mode !== "ended") return "";
    return `<div class="talkrow">${playing ? `<button class="btn ghost" data-act="stopsample">Stop</button><button class="btn ghost" data-act="playsample">Restart</button>` : `<button class="btn light" data-act="playsample">Play again</button>`}
      ${L.mode === "ended" && L.lastCall ? `<a class="btn ghost" href="#live/replay">See this call in the replay</a>` : ""}<a class="btn ghost" href="#live">Talk to it yourself</a></div>`;
  }
  if (L.mode === "unconfigured") return "";
  if (L.mode === "idle" || L.mode === "connecting") return "";
  if (L.mode === "ended") return `<div class="talkrow"><button class="btn light" data-act="start">Start a new call</button>
    <button class="btn ghost" data-act="again">Same call, listener ${L.listener ? "off" : "on"}</button>
    ${L.lastCall ? `<a class="btn ghost" href="#live/replay">See this call in the replay</a>` : ""}</div>`;
  const holding = !!L.hold;
  return `<div class="talkmain">
      <button class="btn ghost sm end" data-act="end">End call</button>
      <button class="ptt${holding ? " on" : ""}" id="ptt" data-act="ptt" ${L.busy ? "disabled" : ""} aria-label="${holding ? "Release to send" : "Hold to talk"}">
        <span class="ring" aria-hidden="true"></span><span class="lab">${L.busy ? "Replying…" : holding ? (L.hold.tap ? "Tap to send" : "Release to send") : "Hold to talk"}</span></button>
      <span class="kb">${holding || L.busy ? "" : "or hold <kbd>Space</kbd>"}</span></div>`;
}
function tries() {
  if (L.mode !== "call" || L.sample) return "";
  return `<div class="tries"><span class="eyebrow">Three things to try</span>
      <button class="try" data-say="Say it calmly: there's a charge on my bill I don't recognise.">Say it calmly</button>
      <button class="try" data-say="Now say the same thing sounding fed up.">Say the same thing sounding fed up</button>
      <button class="try" data-say="Sound shaken: your phone was just stolen.">Sound shaken: your phone was just stolen</button>
      <p class="hint" id="sayhint">${L.sayHint ? esc(L.sayHint) : "Turns under one second are not scored. Up to 20 seconds a turn."}</p></div>`;
}

// ---------------------------------------------------------------- the hand-over card
function handover() {
  if (!L.ended || L.ended.by !== "handoff") return "";
  const t = L.turns[L.ended.turn], d = t.decision, sum = t.summary;
  const W = R().warm;
  const scored = L.turns.map((x, i) => ({ x, i })).filter(({ x }) => x.heard || (x.decision && x.decision.heat !== null && x.decision.heat !== undefined));
  const firstUp = scored.find(({ x }) => ((x.heard || x.decision).heat ?? -1) >= W);
  const prio = scored.find(({ x }) => (x.heard || x.decision).priority);
  const firstHot = scored.find(({ x }) => ((x.heard || x.decision).heat ?? -1) >= R().hot);
  const ruleLine = prio ? `Sounded frightened or tearful at turn ${prio.i + 1}. Priority.` : firstUp && (!firstHot || firstUp.i < firstHot.i) ? `Sounded irritated from turn ${firstUp.i + 1}${firstHot ? `, upset at turn ${firstHot.i + 1}` : ""}.` : firstHot ? `Sounded upset from turn ${firstHot.i + 1}.` : "Did not sound upset.";
  const by = d.by === "counter" ? `The agent had re-asked ${times(t.n_before)}: the re-ask rule's limit.` : plainWhy(d, t.n_before);
  return `<section class="card handover${d.priority ? " prio" : ""}" aria-label="What the person picking up sees">
    <div class="ho-h"><div><span class="eyebrow">Transferred at turn ${L.ended.turn + 1}</span><h3>What the person picking up sees</h3></div>${chipFor(d)}</div>
    <div class="ho-g">
      <dl class="ho-sum">${sum ? `<dt>Wants</dt><dd>${esc(sum.wants)}</dd><dt>Collected</dt><dd>${esc(sum.collected)}</dd><dt>Tried</dt><dd>${esc(sum.tried)}</dd>` : `<dt>Summary</dt><dd class="dim">The summary could not be written on this call. The transcript goes across with the call.</dd>`}</dl>
      <div class="ho-rule"><span class="eyebrow">From the rule, not written by a model</span>
        <p class="big">${esc(ruleLine)}</p><p>${esc(by)}</p>
        <p class="dim">${L.listener ? (t.n_before >= R().counter_N ? "The re-ask rule would also have transferred here." : `The re-ask rule would not have transferred yet: the agent had re-asked ${t.n_before} of ${R().counter_N} times.`) : "The listener was off for this call."}</p></div>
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
  if (parts.includes("switch")) { const a = $(".phead .act"); if (a) a.innerHTML = modeSwitch(); const m = $("#modeline"); if (m) m.innerHTML = modeLine(); }
  refreshAudioUI();
}
function animIn(el) {
  for (const f of $$(".fill[data-w]", el)) { f.style.width = f.dataset.w + "%"; }
  for (const n of $$(".needle[data-l]", el)) { n.style.left = n.dataset.l + "%"; }
}
function scrollFeed() { const f = $("#feed"); if (f) f.scrollTo({ top: f.scrollHeight, behavior: reduced() ? "auto" : "smooth" }); }

// ---------------------------------------------------------------- the call
function resetCall() {
  stop(); stopHold(true);
  Object.assign(L, { mode: "idle", token: null, history: [], turns: [], n: 0, ruleState: null, busy: false, step: null, notice: null, greeting: null, ended: null, sayHint: null });
  L.sampleRun++;
}
async function startCall() {
  unlockAudio();
  resetCall();
  L.mode = "connecting"; draw();
  // the microphone first, so a refusal falls straight to the recorded call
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
    L.lastCall = null;
    draw(); tickClock();
    if (innerWidth <= 820) $(".stage").scrollIntoView({ block: "end", behavior: reduced() ? "auto" : "smooth" });
    if (url) play(url, { toggle: false });
  } catch (e) {
    closeMic(); L.mode = "idle"; L.notice = String(e.message || e); draw();
  }
}
function hangUp(silent) {
  stop(); stopHold(true); closeMic();
  if (L.mode === "call") { L.mode = "ended"; L.ended = L.ended || { by: "user" }; buildReplay(); }
  if (!silent) draw();
}
function tickClock() { if (L.mode !== "call") return; const c = $("#clock"); if (c) c.textContent = clock(); setTimeout(tickClock, 1000); }

// ---------------------------------------------------------------- microphone: one stream for the whole call
async function openMic() {
  if (L.mic) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { const e = new Error("no media"); e.name = "NotFoundError"; throw e; }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  await ctx.resume();
  const src = ctx.createMediaStreamSource(stream), proc = ctx.createScriptProcessor(4096, 1, 1), an = ctx.createAnalyser();
  an.fftSize = 512;
  const mic = { stream, ctx, src, proc, an, chunks: null };
  proc.onaudioprocess = (e) => { if (mic.chunks) mic.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  src.connect(an); src.connect(proc); proc.connect(ctx.destination);
  L.mic = mic;
}
function closeMic() {
  const m = L.mic; if (!m) return;
  try { m.proc.disconnect(); m.src.disconnect(); m.stream.getTracks().forEach((t) => t.stop()); m.ctx.close(); } catch { /* already closed */ }
  L.mic = null;
}
function startHold(tap = false) {
  if (L.mode !== "call" || L.busy || L.hold || !L.mic) return;
  stop();
  if (L.mic.ctx.state !== "running") L.mic.ctx.resume();
  L.mic.chunks = [];
  L.hold = { t0: performance.now(), tap, raf: 0, hist: new Array(48).fill(0) };
  draw(["talk", "foot"]);
  const buf = new Float32Array(L.mic.an.fftSize);
  let last = 0;
  const tick = (now) => {
    if (!L.hold) return;
    const s = (now - L.hold.t0) / 1000;
    if (now - last > 60) {
      last = now; L.mic.an.getFloatTimeDomainData(buf);
      let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v));
      L.hold.hist.push(Math.min(1, Math.pow(m * 1.8, 0.7))); L.hold.hist.shift();
      $$(".inlevel i").forEach((b, i) => { b.style.height = Math.max(6, L.hold.hist[i] * 100) + "%"; });
      const ht = $("#holdt"); if (ht) ht.textContent = `${s.toFixed(1)} s`;
    }
    if (s >= MAX_S) return endHold();
    L.hold.raf = requestAnimationFrame(tick);
  };
  L.hold.raf = requestAnimationFrame(tick);
}
function stopHold(discard) {
  const h = L.hold; if (!h) return null;
  cancelAnimationFrame(h.raf); L.hold = null;
  const chunks = L.mic ? L.mic.chunks : null; if (L.mic) L.mic.chunks = null;
  return discard ? null : { chunks, rate: L.mic ? L.mic.ctx.sampleRate : 48000, secs: (performance.now() - h.t0) / 1000 };
}
function endHold() {
  const r = stopHold(false); if (!r) return;
  const n = r.chunks ? r.chunks.reduce((a, c) => a + c.length, 0) : 0, secs = n / r.rate;
  if (secs < 1) { L.turns.push({ short: true }); draw(["feed", "panel", "talk", "foot"]); return; }
  sendTurn(toWav(r.chunks, r.rate), peaksFromChunks(r.chunks));
}
function peaksFromChunks(chunks, n = 64) {
  const all = chunks.reduce((a, c) => a + c.length, 0), step = Math.max(1, Math.floor(all / n)), out = new Array(n).fill(0);
  let i = 0; for (const c of chunks) for (const v of c) { const k = Math.min(n - 1, Math.floor(i / step)); const a = Math.abs(v); if (a > out[k]) out[k] = a; i++; }
  const top = Math.max(...out) || 1;
  return out.map((v) => Math.round(100 * Math.pow(v / top, 0.8)));
}

// ---------------------------------------------------------------- one turn through /api/turn
async function sendTurn(blob, peaks) {
  const callerUrl = URL.createObjectURL(blob);
  const t = { callerUrl, callerPeaks: peaks, n_before: L.n, transcript: undefined };
  L.turns.push(t); L.busy = true; L.step = "heard"; L.notice = null;
  draw(["feed", "panel", "talk", "foot"]);
  const f = new FormData();
  f.append("file", blob, "turn.wav");
  f.append("state", JSON.stringify({ token: L.token, history: L.history, n_reasked: L.n, rule_state: L.ruleState, listener: L.listener, turn: L.turns.length }));
  let res;
  try { res = await fetch("/api/turn", { method: "POST", body: f }); }
  catch { return turnFailed(t, "The connection dropped before the turn arrived. Hold the button and try again."); }
  if (res.status === 401) { location.reload(); return; }
  if (!(res.headers.get("content-type") || "").includes("ndjson")) {
    const j = await res.json().catch(() => ({}));
    if (j.stage === "short") { L.turns[L.turns.indexOf(t)] = { short: true }; L.busy = false; L.step = null; return draw(["feed", "panel", "talk", "foot"]); }
    if (j.error === "cap") { L.turns.pop(); L.busy = false; L.notice = j.message; hangUp(); return; }
    if (j.error === "session") { L.turns.pop(); L.busy = false; L.notice = j.message; hangUp(); return; }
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
    t.timings.listener = m.ms; L.ruleState = m.rule_state; L.step = "reply";
    draw(["feed", "panel", "foot"]);
  } else if (m.stage === "reply") {
    Object.assign(t, { reply: m.reply, reasked: m.reasked, checked: m.checked, summary: m.summary, handoff: t.decision && t.decision.action === "handoff" });
    t.timings.reply = m.ms; L.step = "done-pending";
    L.history.push({ role: "caller", text: t.transcript || "", note: L.listener ? t.note : null });
    L.history.push({ role: "agent", text: m.reply, reasked: m.reasked });
    if (m.reasked) L.n++;
    L.step = "reply";
    draw(["feed", "panel"]);
  } else if (m.stage === "done") {
    t.timings = { ...t.timings, ...m.timings }; L.token = m.token; L.busy = false; L.step = "done";
    if (m.audio) { t.agentUrl = b64url(m.audio, "audio/mpeg"); t.agentPeaks = await peaksOfUrl(t.agentUrl); } else t.voiceError = true;
    const ending = t.handoff;
    if (ending) { L.ended = { by: "handoff", turn: L.turns.indexOf(t) }; }
    draw(["feed", "panel", "foot", "talk"]);
    if (t.agentUrl) play(t.agentUrl, { toggle: false, onEnd: () => { if (ending) finishHandoff(); } });
    else if (ending) finishHandoff();
  } else if (m.stage === "error") {
    turnFailed(t, m.message);
  }
}
function finishHandoff() { closeMic(); L.mode = "ended"; buildReplay(); draw(); const h = $("#handover"); if (h && h.firstElementChild) h.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }); }
function turnFailed(t, msg) {
  L.busy = false; L.step = null;
  t.failed = true; if (t.transcript === undefined) t.transcript = null; if (t.reply === undefined) t.reply = "Sorry, I missed that. Could you say it again?";
  L.notice = msg;
  draw(["feed", "panel", "talk", "foot"]);
}
function b64url(b64, type) { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return URL.createObjectURL(new Blob([u], { type })); }
async function peaksOfUrl(url) {
  try { const ctx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 2, 22050); const buf = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer()); return peaksFromBuffer(buf); }
  catch { return null; }
}

// ---------------------------------------------------------------- the recorded sample, played through the same view
function playSample() {
  unlockAudio();
  const X = S.D.live_sample && S.D.live_sample[L.sample];
  if (!X) return;
  resetCall();
  const run = L.sampleRun;
  L.mode = "call"; L.t0 = performance.now(); setTimeout(tickClock, 1000);
  if (innerWidth <= 820) setTimeout(() => { const s = $(".stage"); if (s) s.scrollIntoView({ block: "end", behavior: reduced() ? "auto" : "smooth" }); }, 50);
  L.greeting = { text: X.greeting, url: X.greeting_audio.audio, peaks: X.greeting_audio.peaks };
  draw();
  const alive = () => run === L.sampleRun && S.route.view === "live" && L.sample;
  const wait = (ms) => new Promise((r) => setTimeout(r, reduced() ? Math.min(ms, 200) : ms));
  const playP = (url) => new Promise((r) => play(url, { toggle: false, onEnd: () => r() }));
  (async () => {
    await playP(X.greeting_audio.audio); if (!alive()) return;
    for (const [i, rt] of X.turns.entries()) {
      await wait(500); if (!alive()) return;
      const t = { callerUrl: rt.caller.audio, callerPeaks: rt.caller.peaks, n_before: rt.n_before, transcript: undefined };
      L.turns.push(t); L.busy = true; L.step = "heard"; draw(["feed", "panel", "talk", "foot"]);
      await playP(rt.caller.audio); if (!alive()) return;
      const T = rt.timings || {};
      await wait(T.transcript || 400); if (!alive()) return;
      await onStage(t, { stage: "heard", transcript: rt.transcript, ms: T.transcript });
      await wait(Math.max(0, (T.listener || 400) - (T.transcript || 0))); if (!alive()) return;
      await onStage(t, { stage: "listened", decision: rt.decision, heard: rt.heard, signals: rt.signals, note_sent: rt.note, ms: T.listener, rule_state: null });
      await wait(T.reply || 900); if (!alive()) return;
      await onStage(t, { stage: "reply", reply: rt.reply, reasked: rt.reasked, checked: "clean", summary: rt.summary });
      await wait(T.voice || 400); if (!alive()) return;
      t.timings = { ...t.timings, ...T }; L.busy = false; L.step = "done";
      t.agentUrl = rt.agent && rt.agent.audio; t.agentPeaks = rt.agent && rt.agent.peaks;
      const ending = rt.decision.action === "handoff";
      if (ending) L.ended = { by: "handoff", turn: i };
      draw(["feed", "panel", "foot", "talk"]);
      if (t.agentUrl) await playP(t.agentUrl); if (!alive()) return;
      if (ending) break;
    }
    L.mode = "ended"; if (!L.ended) L.ended = { by: "user" }; buildReplay(); draw();
  })();
}

// ---------------------------------------------------------------- replay of the last call
function buildReplay() {
  const scored = L.turns.filter((t) => !t.short || true);
  if (!scored.length) { L.lastCall = null; return; }
  let prompt = L.greeting ? L.greeting.text : "";
  let rule = null, ctr = null;
  const turns = L.turns.map((t, i) => {
    const d = t.short ? { action: "keep", heat: null, why: "turn under one second, not scored" } : (L.listener ? t.decision : (t.heard || t.decision)) || { action: "keep", heat: null, why: "" };
    if (rule === null && d.action === "handoff") rule = { turn: i, why: d.why };
    if (ctr === null && !t.short && (t.n_before || 0) >= R().counter_N) ctr = i;
    const row = { turn: i, clip: `live_${i}`, audio: t.callerUrl || null, dur: null, heat: d.heat ?? null, action: d.action, priority: !!d.priority, why: d.why,
      n_reprompts: t.n_before || 0, prompt, transcript: t.short ? "Too short to score" : t.transcript || null, text: null, agent_note: L.listener ? t.note || null : null, scored: !t.short };
    prompt = t.reply || prompt;
    if (t.callerUrl && t.callerPeaks) S.D.peaks[t.callerUrl] = t.callerPeaks;
    return row;
  });
  L.lastCall = { id: "replay", turns, rule_turn: rule ? rule.turn : null, rule_why: rule ? rule.why : "", counter_turn: ctr, listener: L.listener, sample: !!L.sample };
}
function replayView(view) {
  const c = L.lastCall;
  if (!c) { view.innerHTML = `${header({ crumb: `<a href="#live">Live call</a>`, title: "No call to replay yet", purpose: "Make a call, or play the recorded one, and its replay appears here." })}<a class="btn" href="#live">Go to the live call</a>`; return; }
  const ri = c.turns.findIndex((t) => t.turn === c.rule_turn);
  replayCall(view, c, {
    head: header({ crumb: `<a href="${c.sample ? "#live/sample" : "#live"}">Live call</a><span>/</span><span>Replay</span>`,
      title: ri >= 0 ? `${c.listener ? "Handed to a person" : "The listener would have handed off"} at turn ${ri + 1}` : "Kept with the AI agent",
      purpose: `${c.sample ? "The recorded call" : "Your call"}, turn by turn, in the same replay as the held-out calls. The transcript track is not computed for live calls. Nothing here was stored on the server.`,
      action: `<a class="btn quiet sm" href="${c.sample ? "#live/sample" : "#live"}">${IC.back} Back to the call</a>` }),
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
    else if (a === "lon" || a === "loff") { L.listener = a === "lon"; draw(["switch", "panel"]); }
    else if (a === "playsample") playSample();
    else if (a === "stopsample") { L.sampleRun++; stop(); L.mode = "ended"; L.busy = false; L.step = L.step && "done"; buildReplay(); draw(); }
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
  if (L.mode !== "call" || L.sample) return;
  e.preventDefault(); startHold(false);
});
addEventListener("keyup", (e) => { if (S.route.view === "live" && e.code === "Space" && L.hold && !L.hold.tap) { e.preventDefault(); endHold(); } });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  if (L.hold) { stopHold(true); L.notice = "Paused while the tab was in the background. That turn was not sent."; draw(["feed", "talk", "foot"]); }
  if (L.sample && L.mode === "call") { L.sampleRun++; stop(); L.mode = "ended"; L.busy = false; L.notice = "Stopped while the tab was in the background."; buildReplay(); draw(); }
});
export function leaveLive(to) {
  stopHold(true);
  if (L.sample) { L.sampleRun++; stop(); if (L.mode === "call") { L.mode = "ended"; L.busy = false; buildReplay(); } }
  else if (L.mode === "call" && to !== "live") hangUp(true);
}
