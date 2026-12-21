// One learner turn of a live practice call with the English conversation tutor.
// In parallel: the listener model hears the clip (the six TUTOR_V1 questions, as in api/ask.js) and Scribe writes
// down the words. Then the rule decides; when it says ease off, its note is added to the tutor's context as a
// system message, Claude Haiku writes the tutor's reply, and ElevenLabs speaks it (more slowly for "slow down").
// When a note was sent, the tutor's reply without the note is written in parallel, so the page can show both.
// The server keeps no call state: the browser sends the conversation back each turn, and a signed token carries
// the session's turn count for the cap. The response is a stream of JSON lines, one per stage.
import { randomBytes } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { authed, unauthorized, json, addSpend, sessionToken, readSession, liveAllowed, addLiveTurn, LIVE_SESSION_CAP, PRICE_PER_M } from "./_lib/core.js";
import { decide, signals, noteFor, PARAMS, SPEED } from "./_lib/rule.js";
import { sniff, askHume, HUME_TIMEOUT_MS } from "./_lib/hume.js";

// claude-haiku-5-5 rejects a temperature argument (any non-default value is a 400), so none is sent.
const MODEL = "claude-haiku-5-5";
const VOICE = "21m00Tcm4TlvDq8ikWAM";    // one calm stock voice
const TTS_MODEL = "eleven_flash_v2_5";
const STT_MODEL = "scribe_v2";
const MAX_TURN_SECONDS = 15;
const MAX_BYTES = 560_000;               // 15 s of 16 kHz mono WAV is 480 kB
const GREETING = "Hi, I'm your English practice tutor. Let's chat for a few minutes. What did you do last weekend?";
const JOINED = "(The learner has joined the practice call.)";
const UNCLEAR = "(The learner's words could not be made out.)";

const KEYS = { ANTHROPIC_API_KEY: "tutor", ELEVENLABS_API_KEY: "voice and transcript" };
const missing = () => ["ANTHROPIC_API_KEY", "ELEVENLABS_API_KEY"].filter((k) => !process.env[k]);

const SYSTEM = `You are an English conversation tutor in a speaking-practice app. You talk by voice with a learner whose English is around level A2 to B1. Everything you write is read aloud.

How you speak:
- Friendly small talk about everyday things: weekends, food, work or study, hobbies, family, travel, the weather.
- Each reply: one short, natural reaction to what the learner said, then exactly one short question. Under 30 words in all.
- Plain spoken words only. No lists, symbols, emoji, markdown or quotation marks around whole sentences.
- Do not correct grammar unless the learner asks.
- Never comment on how the learner sounded, their voice, pace, pronunciation or fluency, and never name a feeling.
- If the learner's words could not be made out, ask them kindly to say it again in a few words.

Sometimes a system message that starts "Listener note" follows the learner's turn. Follow it for your next reply. Never mention the note, and never say that anyone or anything is listening.`;

// The tutor must not describe the learner's state or how they sounded.
const BANNED = /\b(feel|feels|feeling|feelings|emotion\w*|nervous|anxious|anxiety|frustrat\w*|embarrass\w*|upset|stress\w*|confiden\w*|accent|pronunciation|fluen\w*|hesitat\w*|struggl\w*)\b|\byou (sound|sounded|seem|seemed)\b|\blisten(er|ing)\b/i;
const SAFE = "Thanks for telling me. What else did you do?";

let client = null;
const claude = () => (client ||= new Anthropic({ maxRetries: 1, timeout: 8000 }));

async function transcribe(bytes) {
  const f = new FormData();
  f.append("model_id", STT_MODEL); f.append("language_code", "en");
  f.append("file", new Blob([bytes], { type: "audio/wav" }), "turn.wav");
  const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY }, body: f, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`transcript service answered ${r.status}`);
  return ((await r.json()).text || "").trim();
}
async function speak(text, speed = SPEED.normal) {
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE}?output_format=mp3_22050_32`, {
    method: "POST", headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ text, model_id: TTS_MODEL, voice_settings: { speed } }), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`voice service answered ${r.status}`);
  return Buffer.from(await r.arrayBuffer()).toString("base64");
}

// The conversation as Claude sees it, with each earlier note replayed where it was given.
function messages(history, transcript, note) {
  const out = [{ role: "user", content: JOINED }, { role: "assistant", content: GREETING }];
  for (const h of history) {
    if (h.role === "learner") {
      out.push({ role: "user", content: h.text || UNCLEAR });
      if (h.note) out.push({ role: "system", content: h.note });
    } else out.push({ role: "assistant", content: h.text });
  }
  out.push({ role: "user", content: transcript || UNCLEAR });
  if (note) out.push({ role: "system", content: note });
  return out;
}
async function reply(history, transcript, note, usage) {
  const ask = async (extra) => {
    const m = messages(history, transcript, note);
    if (extra) m.push({ role: "system", content: extra });
    const r = await claude().messages.create({
      model: MODEL, max_tokens: 300, system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      thinking: { type: "disabled" }, output_config: { effort: "low" }, messages: m,
    });
    usage.in += r.usage.input_tokens + (r.usage.cache_read_input_tokens || 0) + (r.usage.cache_creation_input_tokens || 0); usage.out += r.usage.output_tokens;
    if (r.stop_reason === "refusal") throw new Error("no usable reply");
    const text = r.content.filter((b) => b.type === "text").map((b) => b.text).join(" ").replace(/\s+/g, " ").trim();
    if (!text) throw new Error("empty reply");
    return text;
  };
  let text = await ask(null), checked = "clean";
  if (BANNED.test(text)) {
    checked = "regenerated";
    text = await ask("Your last draft commented on how the learner sounded or named a feeling. Write the reply again without that.");
    if (BANNED.test(text)) { checked = "safe line"; text = SAFE; }
  }
  return { text, checked };
}
function cleanHistory(h) {
  if (!Array.isArray(h)) return [];
  return h.slice(-30).map((x) => ({ role: x.role === "tutor" ? "tutor" : "learner", text: String(x.text || "").slice(0, 600),
    note: x.role !== "tutor" && x.note ? String(x.note).slice(0, 600) : null })).filter((x) => x.role === "learner" || x.text);
}

// GET: is the live call configured, and its limits.
export async function GET(req) {
  if (!authed(req)) return unauthorized();
  const miss = missing();
  return json({ configured: !miss.length, missing: miss.map((k) => KEYS[k]), listener_ready: !!process.env.HUME_API_KEY, session_cap: LIVE_SESSION_CAP, max_seconds: MAX_TURN_SECONDS });
}

// POST ?op=start: a new session token and the tutor's greeting, spoken.
// POST (multipart): file (WAV, 1 to 15 s) and state (JSON: token, history, listener).
export async function POST(req) {
  if (!authed(req)) return unauthorized();
  const miss = missing();
  if (miss.length) return json({ error: "not_configured", message: "The live call is not set up on this server.", missing: miss.map((k) => KEYS[k]) }, 503);
  const url = new URL(req.url);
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
  const enc = new TextEncoder();
  const body = new ReadableStream({
    async start(ctl) {
      const send = (o) => ctl.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      const T = {}, t0 = performance.now(), usage = { in: 0, out: 0 };
      const lap = (k, a) => { T[k] = Math.round(performance.now() - a); };
      try {
        // 1. listen and transcribe at the same time
        const ta = performance.now();
        const pH = askHume(bytes, info).then((h) => { lap("listener", ta); return h; })
          .catch((e) => { lap("listener", ta); return { error: e.name === "TimeoutError" ? `no answer within ${HUME_TIMEOUT_MS / 1000} s` : String(e.message || e) }; });
        const pT = transcribe(bytes).then((t) => { lap("transcript", ta); return { text: t }; }).catch((e) => { lap("transcript", ta); return { error: String(e.message || e) }; });
        const tr = await pT;
        send({ stage: "heard", transcript: tr.text ?? null, transcript_error: tr.error || null, ms: T.transcript });
        const h = await pH;
        // 2. the rule
        let sig = null, d = null;
        if (!h.error) { try { sig = signals(h.answers); d = decide(sig, PARAMS); } catch { h.error = "the listener's answer was missing a question"; } }
        if (!h.error) addSpend(h.tokens).catch(() => {});
        const would = noteFor(d);                  // what the rule would tell the tutor
        const note = listener ? would : null;      // what is actually sent
        T.decided = Math.round(performance.now() - t0);
        send({ stage: "listened", answers: h.error ? null : h.answers, decision: d ? { action: d.action, kind: d.kind, S: d.S, T: PARAMS.T } : null,
               note_sent: note, note_would: would, listener, listener_error: h.error || null, ms: T.listener, tokens: h.tokens || 0,
               cost_usd: ((h.tokens || 0) * PRICE_PER_M) / 1e6 });
        // 3. the tutor's reply (and, when a note was sent, the reply it would have given without it)
        const tc = performance.now();
        const [rep, plain] = await Promise.all([
          reply(history, tr.text, note, usage).catch((e) => ({ text: SAFE, checked: "failed", error: String(e.message || e) })),
          note ? reply(history, tr.text, null, usage).then((r) => r.text).catch(() => null) : Promise.resolve(null),
        ]);
        lap("reply", tc);
        const speed = note && d.kind === "slow_down" ? SPEED.slow_down : SPEED.normal;
        send({ stage: "reply", reply: rep.text, checked: rep.checked, reply_error: rep.error || null, without_note: plain, speed, ms: T.reply });
        // 4. the voice
        const tv = performance.now();
        const audio = await speak(rep.text, speed).catch(() => null);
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
