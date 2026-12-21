// One learner turn of a live practice call with the English conversation tutor.
// In parallel: the listener model hears the clip (the six TUTOR_V1 questions, as in api/ask.js) and Scribe writes
// down the words. Then the rule decides; when it says ease off, its note is added to the tutor's context as a
// system message, Claude Haiku writes the tutor's reply, and ElevenLabs speaks it (more slowly for "slow down").
// When a note was sent, the tutor's reply without the note is written in parallel, so the page can show both.
// The server keeps no call state: the browser sends the conversation back each turn, and a signed token carries
// the session's turn count for the cap. The response is a stream of JSON lines, one per stage.
import { randomBytes } from "node:crypto";
import { authed, unauthorized, json, addSpend, sessionToken, readSession, liveAllowed, addLiveTurn, LIVE_SESSION_CAP, PRICE_PER_M } from "./_lib/core.js";
import { decide, signals, noteFor, PARAMS, SPEED } from "./_lib/rule.js";
import { sniff, askHume, HUME_TIMEOUT_MS } from "./_lib/hume.js";
import { reply as tutorReply, speak as tutorSpeak, transcribe, GREETING, SAFE } from "./_lib/tutor.js";

const MAX_TURN_SECONDS = 15;
const MAX_BYTES = 560_000;               // 15 s of 16 kHz mono WAV is 480 kB

const KEYS = { ANTHROPIC_API_KEY: "tutor", ELEVENLABS_API_KEY: "voice and transcript" };
const missing = () => ["ANTHROPIC_API_KEY", "ELEVENLABS_API_KEY"].filter((k) => !process.env[k]);
const speak = async (text, speed) => (await tutorSpeak(text, speed)).toString("base64");
const reply = (history, transcript, note, kind, usage) => tutorReply({ history, transcript, note, kind, usage });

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
        const pT = transcribe(bytes).then((t) => { lap("transcript", ta); return t; }).catch((e) => { lap("transcript", ta); return { error: String(e.message || e) }; });
        const tr = await pT;
        send({ stage: "heard", transcript: tr.text ?? null, words: tr.words || null, seconds: info.seconds, transcript_error: tr.error || null, ms: T.transcript });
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
          reply(history, tr.text, note, d && d.kind, usage).catch((e) => ({ text: SAFE, checked: "failed", error: String(e.message || e) })),
          note ? reply(history, tr.text, null, null, usage).then((r) => r.text).catch(() => null) : Promise.resolve(null),
        ]);
        lap("reply", tc);
        const speed = note && d.kind === "slow_down" ? SPEED.slow_down : SPEED.normal;
        send({ stage: "reply", reply: rep.text, checked: rep.checked, reply_error: rep.error || null, without_note: plain, speed, ms: T.reply });
        // 4. the voice
        const tv = performance.now();
        // both are spoken (in parallel), so the page can show each one's length and play the one that was not sent
        const [audio, audio_without] = await Promise.all([speak(rep.text, speed).catch(() => null), plain ? speak(plain, SPEED.normal).catch(() => null) : null]);
        lap("voice", tv);
        T.total = Math.round(performance.now() - t0);
        send({ stage: "done", audio, audio_without, voice_error: audio ? null : "the voice could not be made; the reply is shown as text", timings: T,
               usage: { claude_in: usage.in, claude_out: usage.out, listener_tokens: h.tokens || 0 }, token: sessionToken(sess.sid, turnN), turns_left: LIVE_SESSION_CAP - turnN });
      } catch (e) {
        send({ stage: "error", message: "Something failed on this turn. The call can go on.", detail: String(e.message || e) });
      }
      ctl.close();
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
