// One caller turn of a live call with the Northline Mobile phone agent.
// In parallel: the listener model hears the clip (same ten questions as api/ask.js) and Scribe writes down the words.
// Then the frozen rule (decide2) decides; its line for the agent, when there is one, is added to the agent's context
// as a listener note; Claude writes the agent's spoken reply; ElevenLabs speaks it.
// The server keeps no call state: the browser sends the conversation and the rule's state back each turn,
// and a signed token carries the session's turn count for the cap.
// The response is a stream of JSON lines, one per stage, so the page can show progress instead of a dead wait.
import { randomBytes } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import { authed, unauthorized, json, addSpend, sessionToken, readSession, liveAllowed, addLiveTurn, LIVE_SESSION_CAP } from "./_lib/core.js";
import { decide2, newState2, humeToSignals, PARAMS } from "./_lib/rule.js";
import { sniff, askHume, fallback, HUME_TIMEOUT_MS } from "./_lib/hume.js";

const MODEL = "claude-haiku-5-5";       // fast and cheap enough for a live voice turn
const VOICE = "21m00Tcm4TlvDq8ikWAM";    // one calm stock voice
const TTS_MODEL = "eleven_flash_v2_5";
const STT_MODEL = "scribe_v2";
const MAX_TURN_SECONDS = 20;
const MAX_BYTES = 700_000;               // 20 s of 16 kHz mono WAV is 640 kB
const GREETING = "Thanks for calling Northline Mobile. I can help with a bill, a lost or stolen phone, or a change of plan. What can I do for you today?";

const KEYS = { HUME_API_KEY: "listener model", ANTHROPIC_API_KEY: "agent", ELEVENLABS_API_KEY: "voice and transcript" };
// The agent and its voice are required. Without the listener key the call still runs, on the re-ask rule alone.
const missing = () => ["ANTHROPIC_API_KEY", "ELEVENLABS_API_KEY"].filter((k) => !process.env[k]);

// Fictional account. Nothing here belongs to a real person or company.
const SYSTEM = `You are the voice agent on the support line of Northline Mobile, a mobile phone carrier. You are speaking on a phone call, so everything you write is read aloud.

How you speak:
- One or two short sentences per reply, under 30 words in all. Plain spoken words. No lists, no symbols, no markdown, no emoji.
- Never name any other company, agency or brand. If the caller asks about something outside this line, say briefly that you can only help with their Northline account.
- Ask for one thing at a time.
- Apologise at most once in a reply, and do not repeat an apology you already made.
- Never say how the caller sounds or feels, and never name an emotion. Do not say things like "I can hear you're upset" or "I understand you're frustrated". If a note tells you to acknowledge something, do it through what you do: slow down, confirm what you have, take the next step.

Transfers to a person:
- Never offer, suggest or mention a transfer on your own initiative, and never ask whether the caller wants a person.
- You transfer only when (a) a listener note or a phone-system note tells you to, or (b) the caller asks in words for a person, a human, an agent, a manager or a supervisor. In case (b) set asked_for_person to true.
- A transfer line is a decision, not a question, in one or two sentences, for example: "Let me stop there. I'm bringing a person onto the line now; they'll already have the charge and the date." Do not ask anything after it.

What you can do: explain a bill, block a lost or stolen phone and send a replacement SIM, or change the plan. For anything else, say you can only help with those three things.

The caller's account (fictional test account):
- Plan: Northline Unlimited, 55 dollars a month, one line.
- Phone number on the account ends in 0142. Account PIN: 4821. Before changing anything, ask for the four-digit PIN. Never say the PIN or any part of it aloud, not even to confirm it: just say it matches.
- Last bill, dated December 3: 87 dollars 40. That is the 55 dollar plan, 20 dollars of device instalment, 12 dollars 40 of taxes and fees, and one extra charge of 12 dollars for a "Travel Day Pass" on November 18. The account notes do not show the caller asking for that pass, so you cannot explain it. You can open a review of it, which takes up to five working days, and you cannot refund it yourself.
- Device: Northline N7 phone, 14 months into a 24 month instalment plan.
- Plans available: Northline Basic, 35 dollars a month with 15 gigabytes; Northline Unlimited, 55 dollars; Northline Unlimited Plus, 70 dollars with travel days included. A plan change starts at the next bill.
- A lost or stolen phone: confirm the PIN, block the phone, and offer a replacement SIM by post in two working days.

Notes: a turn may carry a system message that starts "Listener note" (from a model that listened to how the caller said that turn) or "Phone system". Follow it exactly.

Reply as JSON: "reply" is what you say next. "reasked" is true when you ask the caller to repeat or confirm something you already asked for or they already gave (for example the PIN again, or the date again because the lookup failed), otherwise false. "asked_for_person" is true only when the caller's latest words ask for a person. "words_upset" is how upset the caller's latest words read as plain text, ignoring everything else, from 0 (calm) to 1 (very upset).`;

// The fault the visitor can switch on: the carrier's billing lookup keeps timing out, so the agent has to keep
// asking the caller to confirm details. This is the loop the listener is for.
const FAULT = `Right now the billing system is timing out: every lookup of the bill, the charge or the account fails, so you cannot see the bill, explain the charge or check the PIN. On each turn, say briefly that the system is slow and politely ask the caller to confirm or repeat one detail (the amount, the date of the charge, the last four digits of the phone number, or the PIN) so you can try the lookup again. That is a re-ask. The lookup does not come back during this call. Unless a note tells you otherwise, keep trying: do not offer a person because of the fault.`;

const REPLY_SCHEMA = { type: "object", properties: { reply: { type: "string" }, reasked: { type: "boolean" }, asked_for_person: { type: "boolean" }, words_upset: { type: "number" } },
  required: ["reply", "reasked", "asked_for_person", "words_upset"], additionalProperties: false };
const PHONE_NOTE = "Phone system: the transfer limit is reached. Tell the caller in one sentence that you are bringing a person onto the line now. Do not ask anything.";
const SUMMARY_SCHEMA = {
  type: "object", additionalProperties: false, required: ["wants", "collected", "tried"],
  properties: { wants: { type: "string" }, collected: { type: "string" }, tried: { type: "string" } },
};
// The agent must not tell the caller what they feel or how they sound.
const BANNED = /\b(feel|feels|feeling|feelings|emotion\w*|angry|anger|upset|frustrat\w*|distress\w*|scared|frightened|tearful|irritat\w*)\b/i;
const SAFE = {
  handoff: "Let me stop there. I'm bringing a person onto the line now, and they'll already have what you've told me.",
  keep: "Thanks. Let me make sure I have this right. Could you tell me a little more about what you need?",
};

let client = null;
const claude = () => (client ||= new Anthropic({ maxRetries: 1, timeout: 8000 }));

async function transcribe(bytes) {
  if (!process.env.ELEVENLABS_API_KEY) throw new Error("no transcript key");
  const f = new FormData();
  f.append("model_id", STT_MODEL); f.append("language_code", "en");
  f.append("file", new Blob([bytes], { type: "audio/wav" }), "turn.wav");
  const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY }, body: f, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`transcript service answered ${r.status}`);
  const j = await r.json();
  return (j.text || "").trim();
}
async function speak(text) {
  if (!process.env.ELEVENLABS_API_KEY) throw new Error("no voice key");
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE}?output_format=mp3_22050_32`, {
    method: "POST", headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ text, model_id: TTS_MODEL }), signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`voice service answered ${r.status}`);
  return Buffer.from(await r.arrayBuffer()).toString("base64");
}

// The conversation as Claude sees it: caller and agent turns, with each listener note replayed where it was given.
function messages(history, note, transcript) {
  const out = [];
  for (const h of history) {
    if (h.role === "caller") {
      out.push({ role: "user", content: h.text || "(the caller's words could not be made out)" });
      if (h.note) out.push({ role: "system", content: `Listener note: ${h.note}` });
    } else if (h.role === "agent" && out.length) out.push({ role: "assistant", content: JSON.stringify({ reply: h.text, reasked: !!h.reasked }) });
  }
  out.push({ role: "user", content: transcript || "(the caller's words could not be made out)" });
  if (note) out.push({ role: "system", content: note.startsWith("Phone system") ? note : `Listener note: ${note}` });
  return out;
}
async function reply(history, note, transcript, usage, fault) {
  const ask = async (extra) => {
    const m = messages(history, note, transcript);
    if (extra) m.push({ role: "system", content: extra });
    const r = await claude().messages.parse({
      model: MODEL, max_tokens: 400, system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }, ...(fault ? [{ type: "text", text: FAULT }] : [])],
      thinking: { type: "disabled" }, output_config: { effort: "low", format: jsonSchemaOutputFormat(REPLY_SCHEMA) }, messages: m,
    });
    usage.in += r.usage.input_tokens + (r.usage.cache_read_input_tokens || 0) + (r.usage.cache_creation_input_tokens || 0); usage.out += r.usage.output_tokens;
    if (r.stop_reason === "refusal" || !r.parsed_output) throw new Error("no usable reply");
    return r.parsed_output;
  };
  let out = await ask(null), checked = "clean";
  if (BANNED.test(out.reply)) {
    checked = "regenerated";
    out = await ask("Your last draft named how the caller feels or sounds. Write the reply again without naming any feeling or how they sound.");
    if (BANNED.test(out.reply)) { checked = "safe line"; out = null; }
  }
  if (out) out.words_upset = Math.max(0, Math.min(1, +out.words_upset || 0));
  return { out, checked };
}
export async function summarise(history, transcript, usage) {
  const lines = [...history.map((h) => `${h.role === "caller" ? "Caller" : "Agent"}: ${h.text || "(not made out)"}`), `Caller: ${transcript || "(not made out)"}`].join("\n");
  const r = await claude().messages.parse({
    model: MODEL, max_tokens: 400, thinking: { type: "disabled" }, output_config: { effort: "low", format: jsonSchemaOutputFormat(SUMMARY_SCHEMA) },
    system: "You write the hand-over note a contact-centre person reads as a call is transferred to them. Three short plain lines, each under 18 words: what the caller wants, what has been collected so far (say 'nothing yet' if nothing), and what the agent tried. Facts from the transcript only. Never write a PIN, password or card number: say 'PIN confirmed' instead. Never describe how the caller feels or sounds.",
    messages: [{ role: "user", content: `Call so far (Northline Mobile support line):\n${lines}` }],
  });
  usage.in += r.usage.input_tokens; usage.out += r.usage.output_tokens;
  return r.parsed_output;
}

function cleanState(s) {
  const d = newState2();
  if (!s || typeof s !== "object") return d;
  return { prev_warm: !!s.prev_warm, handed: !!s.handed, handed_turn: Number.isInteger(s.handed_turn) ? s.handed_turn : null,
           scored: Math.max(0, Math.min(999, s.scored | 0)), d_run: Math.max(0, Math.min(99, s.d_run | 0)) };
}
// The rolling live read while the caller speaks: the last few seconds, three questions only. It moves the meters;
// it never decides anything.
async function peek(req, url) {
  let form; try { form = await req.formData(); } catch { return json({ error: "Send the window as a form upload." }, 400); }
  const sess = readSession(form.get("token"));
  if (!sess) return json({ error: "session" }, 400);
  const file = form.get("file");
  if (!file || typeof file === "string" || file.size > 200_000) return json({ error: "bad window" }, 400);
  const bytes = new Uint8Array(await file.arrayBuffer()), info = sniff(bytes);
  if (!info || info.kind !== "wav" || info.seconds < 0.8 || info.seconds > 3.5) return json({ error: "bad window" }, 400);
  if (!process.env.HUME_API_KEY) return json({ error: "no listener" }, 503);
  const gate = await liveAllowed(sess);
  if (!gate.ok) return json({ error: "cap", why: gate.why }, 429);
  addLiveTurn(sess.sid, gate.n + 1).catch(() => {});
  try {
    const h = await askHume(bytes, info, ["upset", "frightened", "tearful"]);
    addSpend(h.tokens).catch(() => {});
    return json({ upset: h.answers.upset.score, frightened: h.answers.frightened.noul, tearful: h.answers.tearful.noul, tokens: h.tokens, ms: h.latency_ms, token: sessionToken(sess.sid, gate.n + 1) });
  } catch (e) { return json({ error: "listener", token: sessionToken(sess.sid, gate.n + 1) }, 502); }
}
function cleanShadow(s) {
  if (!s || typeof s !== "object") return { history: [], n: 0, handed: false };
  return { history: cleanHistory(s.history), n: Math.max(0, Math.min(99, s.n | 0)), handed: !!s.handed };
}
function cleanHistory(h) {
  if (!Array.isArray(h)) return [];
  return h.slice(-40).map((x) => ({ role: x.role === "agent" ? "agent" : "caller", text: String(x.text || "").slice(0, 600),
    note: x.note ? String(x.note).slice(0, 300) : null, reasked: !!x.reasked }));
}

// GET: is the live call configured, and the caps.
export async function GET(req) {
  if (!authed(req)) return unauthorized();
  const miss = missing();
  return json({ configured: !miss.length, missing: miss.map((k) => KEYS[k]), listener_ready: !!process.env.HUME_API_KEY, session_cap: LIVE_SESSION_CAP, max_seconds: MAX_TURN_SECONDS, counter_N: PARAMS.counter_N });
}

// POST ?op=start: a new session token and the agent's greeting, spoken.
// POST (multipart): file (WAV, 1 to 20 s) and state (JSON: token, history, n_reasked, rule_state, listener, turn).
export async function POST(req) {
  if (!authed(req)) return unauthorized();
  const miss = missing();
  if (miss.length) return json({ error: "not_configured", missing: miss.map((k) => KEYS[k]) }, 503);
  const url = new URL(req.url);
  if (url.searchParams.get("op") === "peek") return peek(req, url);
  if (url.searchParams.get("op") === "start") {
    const t0 = performance.now();
    const audio = await speak(GREETING).catch(() => null);
    return json({ token: sessionToken(randomBytes(8).toString("hex"), 0), greeting: GREETING, audio, voice_ms: Math.round(performance.now() - t0) });
  }

  let form;
  try { form = await req.formData(); } catch { return json({ error: "Send the turn as a form upload." }, 400); }
  const file = form.get("file");
  let st; try { st = JSON.parse(String(form.get("state") || "{}")); } catch { st = {}; }
  const sess = readSession(st.token);
  if (!sess) return json({ error: "session", message: "This call has expired. Start a new call." }, 400);
  if (!file || typeof file === "string") return json({ error: "No audio came through." }, 400);
  if (file.size > MAX_BYTES) return json({ error: "too_long", message: `Keep each turn under ${MAX_TURN_SECONDS} seconds.` }, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = sniff(bytes);
  if (!info || info.kind !== "wav") return json({ error: "Send the turn as WAV." }, 415);
  if (info.seconds > MAX_TURN_SECONDS + 0.5) return json({ error: "too_long", message: `Keep each turn under ${MAX_TURN_SECONDS} seconds.` }, 413);
  if (info.seconds < 1) return json({ stage: "short", seconds: info.seconds, token: st.token });   // nothing is called, nothing counted
  const gate = await liveAllowed(sess);
  if (!gate.ok) return json({ error: "cap", why: gate.why, message: gate.why === "session" ? "This call has reached its limit. Start a new call." : "Live calls are paused for today: the demo's daily limit is used up." }, 429);
  const turnN = gate.n + 1;
  addLiveTurn(sess.sid, turnN).catch(() => {});

  const history = cleanHistory(st.history), listener = st.listener !== false;
  const n = Math.max(0, Math.min(99, st.n_reasked | 0)), state = cleanState(st.rule_state), turnNo = Math.max(1, st.turn | 0);
  const fault = !!st.fault, sh0 = listener ? cleanShadow(st.shadow) : null, shadow = sh0 && !sh0.handed ? sh0 : null;
  const enc = new TextEncoder();
  const body = new ReadableStream({
    async start(ctl) {
      const send = (o) => ctl.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      const T = {}, t0 = performance.now(), usage = { in: 0, out: 0 };
      const lap = (k, a) => { T[k] = Math.round(performance.now() - a); };
      try {
        // 1. listen and transcribe at the same time
        const th = performance.now(), tt = performance.now();
        const pH = askHume(bytes, info).then((h) => { lap("listener", th); return h; })
          .catch((e) => { lap("listener", th); return { error: e.name === "TimeoutError" ? `no answer within ${HUME_TIMEOUT_MS / 1000} s` : String(e.message || e) }; });
        const pT = transcribe(bytes).then((t) => { lap("transcript", tt); return { text: t }; }).catch((e) => { lap("transcript", tt); return { error: String(e.message || e) }; });
        const tr = await pT;
        send({ stage: "heard", transcript: tr.text ?? null, transcript_error: tr.error || null, ms: T.transcript });
        const h = await pH;
        // 2. the frozen rule
        let signals = null, decision;
        if (!h.error) { try { signals = humeToSignals(h.answers); } catch { h.error = "the listener model's answer was missing a question"; } }
        if (!h.error) addSpend(h.tokens).catch(() => {});
        const heard = signals ? decide2(signals, n, state, PARAMS, turnNo) : null;   // what the listener's rule says
        const counterHands = n >= PARAMS.counter_N;
        if (listener && heard) decision = heard;
        else if (listener) decision = fallback(n);
        else decision = { action: counterHands ? "handoff" : "keep", heat: heard ? heard.heat : null, agent_note: null, route: null, priority: false, kind_heat: null, by: "counter",
                          why: counterHands ? `the system has re-asked ${n} times (re-ask rule, line ${PARAMS.counter_N})` : `re-ask rule: ${n} of ${PARAMS.counter_N} re-asks so far` };
        const handoff = decision.action === "handoff";
        let note = listener ? decision.agent_note : null;
        if (handoff && !note) note = PHONE_NOTE;
        send({ stage: "listened", signals, heard, decision, listener_error: h.error || null, ms: T.listener, latency_ms: h.latency_ms ?? null, tokens: h.tokens ?? 0, rule_state: state, note_sent: listener ? decision.agent_note : null });
        // 3. the agent's reply (and, on a hand-off, the note for the person picking up)
        const tc = performance.now();
        // Today's agent, in parallel on the same caller turn: words and a re-ask count only, no listener notes.
        const shadowHands = !!shadow && shadow.n >= PARAMS.counter_N;
        const [rep, sum, sh] = await Promise.all([
          reply(history, note, tr.text, usage, fault).catch((e) => ({ out: null, checked: "failed", error: String(e.message || e) })),
          handoff ? summarise(history, tr.text, usage).catch(() => null) : Promise.resolve(null),
          shadow ? reply(shadow.history, shadowHands ? PHONE_NOTE : null, tr.text, usage, fault).catch(() => null) : Promise.resolve(null),
        ]);
        const words = !handoff && rep.out && rep.out.asked_for_person;      // the caller asked for a person in words
        if (words) { decision = { ...decision, action: "handoff", by: "words", priority: false, why: "the caller asked for a person in words; any system would transfer" }; }
        const summary = sum || (words ? await summarise(history, tr.text, usage).catch(() => null) : null);
        lap("reply", tc);
        const text = rep.out ? rep.out.reply : SAFE[handoff || words ? "handoff" : "keep"];
        const reasked = rep.out ? !!rep.out.reasked && !handoff && !words : false;
        const shOut = sh && sh.out ? { reply: sh.out.reply, reasked: !!sh.out.reasked && !shadowHands && !sh.out.asked_for_person,
          handoff: !!(shadowHands || sh.out.asked_for_person), by: shadowHands ? "counter" : sh.out.asked_for_person ? "words" : null, n_before: shadow.n } : shadow ? { failed: true, n_before: shadow.n } : null;
        const wordsUpset = sh && sh.out ? sh.out.words_upset : rep.out ? rep.out.words_upset : null;
        send({ stage: "reply", reply: text, reasked, checked: rep.checked, reply_error: rep.error || null, summary, ms: T.reply,
               words_handoff: !!words, decision: words ? decision : undefined, shadow: shOut, words_upset: wordsUpset });
        // 4. the voice
        const tv = performance.now();
        const audio = await speak(text).catch(() => null);
        lap("voice", tv);
        T.total = Math.round(performance.now() - t0);
        send({ stage: "done", audio, voice_error: audio ? null : "the voice could not be made; the reply is shown as text", timings: T,
               usage: { claude_in: usage.in, claude_out: usage.out, listener_tokens: h.tokens || 0 }, token: sessionToken(sess.sid, turnN), turns_left: LIVE_SESSION_CAP - turnN });
      } catch (e) {
        send({ stage: "error", message: "Something failed on this turn. The call can go on.", detail: String(e.message || e) });
      }
      ctl.close();
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
