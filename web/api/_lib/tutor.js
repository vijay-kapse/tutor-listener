// The tutor's language model, voice and transcript, shared by api/turn.js (the live call), api/ask.js (the transcript
// for Upload & ask) and src/build_tutor_demo.mjs (the demo's two recorded replies). One prompt, one model, one voice.
import Anthropic from "@anthropic-ai/sdk";
import { SPEED } from "./rule.js";

// claude-haiku-5-5 rejects a temperature argument (any non-default value is a 400), so none is sent.
export const MODEL = "claude-haiku-5-5";
export const VOICE = "21m00Tcm4TlvDq8ikWAM";    // one calm stock voice
export const TTS_MODEL = "eleven_flash_v2_5";
export const STT_MODEL = "scribe_v2";
export const GREETING = "Hi, I'm your English practice tutor. Let's chat for a few minutes. What did you do last weekend?";
export const JOINED = "(The learner has joined the practice call.)";
export const UNCLEAR = "(The learner's words could not be made out.)";

const RULES = `How you speak:
- Everything you write is read aloud. Plain spoken words only: no lists, symbols, emoji, markdown, or quotation marks around whole sentences.
- Your reaction must answer what the learner actually said, using their words where you can. If only part of it could be made out, react to that part.
- Do not correct grammar unless the learner asks.
- Never comment on how the learner sounded: not their voice, pace, pronunciation, clarity or fluency, not even as praise (no "you said it clearly"). You may say whether the words were right. Never name a feeling.
- If the learner's words could not be made out, ask them kindly to say it again in a few words.

Sometimes a system message that starts "Listener note" follows the learner's turn. It changes the shape of your next reply, and it wins over the usual length. Follow it exactly. Never mention the note, and never say that anyone or anything is listening.`;

// The conversation tutor of the live call.
export const SYSTEM = `You are an English conversation tutor in a speaking-practice app. You talk by voice with a learner whose English is around level A2 to B1.

Friendly small talk about everyday things: weekends, food, work or study, hobbies, family, travel, the weather.
Usual reply: one short, natural reaction to what the learner said, then exactly one short question. Under 30 words in all.

${RULES}`;

// The same tutor in a sentence drill: it asked the learner to say one sentence aloud and now answers the attempt.
// Used only to record the demo's replies (src/build_tutor_demo.mjs).
export const DRILL_SYSTEM = `You are an English speaking tutor in a speaking-practice app. You talk by voice with a learner whose English is around level A2 to B1. In this exercise you ask the learner to say one sentence aloud; then you answer their attempt and move the lesson on.

Usual reply: one short, natural reaction to the attempt, then exactly one next step or question. Under 30 words in all.

${RULES}`;

// The tutor must not describe the learner's state or how they sounded, or mention the note.
export const BANNED = /\b(feel|feels|feeling|feelings|emotion\w*|nervous|anxious|anxiety|frustrat\w*|embarrass\w*|upset|stress\w*|confiden\w*|accent|pronunciation|fluen\w*|hesitat\w*|struggl\w*|note|clear|clearly|smooth|smoothly)\b|\byou (sound|sounded|seem|seemed)\b|\blisten(er|ing)\b|\bslow(ly|er)? down\b|\btake your time\b/i;
export const SAFE = "Thanks for telling me. What else did you do?";
export const EASED_MAX_WORDS = 20;

let client = null;
const claude = () => (client ||= new Anthropic({ maxRetries: 1, timeout: 8000 }));

// Split into sentences, keeping the end mark.
const sentences = (t) => (t.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || []).map((s) => s.trim()).filter(Boolean);
const words = (t) => t.split(/\s+/).filter(Boolean).length;

// An eased reply is one short sentence and one easy question. Returns null when the text already has that shape.
export function easedProblem(text) {
  const s = sentences(text);
  const q = s.filter((x) => x.endsWith("?"));
  if (s.length > 2) return `it has ${s.length} sentences`;
  if (q.length !== 1 || !s[s.length - 1].endsWith("?")) return "it must end with exactly one question";
  if (words(text) > EASED_MAX_WORDS) return `it has ${words(text)} words`;
  return null;
}
// Last resort when the model keeps missing the shape: the first statement and the first question, nothing else.
function cutToShape(text) {
  const s = sentences(text);
  const st = s.find((x) => !x.endsWith("?")), q = s.find((x) => x.endsWith("?"));
  return [st, q].filter(Boolean).join(" ");
}

// The conversation as Claude sees it, with each earlier note replayed where it was given.
export function messages(history, transcript, note, opener = GREETING) {
  const out = [{ role: "user", content: JOINED }, { role: "assistant", content: opener }];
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

// One tutor reply. checked: "clean" | "regenerated" | "shaped" | "safe line".
export async function reply({ history = [], transcript, note = null, opener = GREETING, system = SYSTEM, usage = { in: 0, out: 0 } }) {
  const ask = async (extra) => {
    const m = messages(history, transcript, note, opener);
    if (extra) m.push({ role: "system", content: extra });
    const r = await claude().messages.create({
      model: MODEL, max_tokens: 300, system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      thinking: { type: "disabled" }, output_config: { effort: "low" }, messages: m,
    });
    usage.in += r.usage.input_tokens + (r.usage.cache_read_input_tokens || 0) + (r.usage.cache_creation_input_tokens || 0); usage.out += r.usage.output_tokens;
    if (r.stop_reason === "refusal") throw new Error("no usable reply");
    const text = r.content.filter((b) => b.type === "text").map((b) => b.text).join(" ").replace(/\s+/g, " ").trim();
    if (!text) throw new Error("empty reply");
    return text;
  };
  let text = await ask(null), checked = "clean";
  const problem = () => (BANNED.test(text) ? "it mentions how the learner sounded, a feeling, or the note" : note ? easedProblem(text) : null);
  let p = problem();
  if (p) {
    checked = "regenerated";
    text = await ask(`Your last draft broke the rules (${p}). Write the reply again${note ? `: one short sentence that answers what the learner said, then one easy question, ${EASED_MAX_WORDS} words at most in all` : ""}. Never mention how the learner sounded, a feeling, or any note.`);
    p = problem();
    if (p && note && !BANNED.test(text)) { const c = cutToShape(text); if (c && !easedProblem(c)) { text = c; checked = "shaped"; p = null; } }
    if (p) { checked = "safe line"; text = SAFE; }
  }
  return { text, checked };
}

export async function speak(text, speed = SPEED.normal) {
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE}?output_format=mp3_22050_32`, {
    method: "POST", headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ text, model_id: TTS_MODEL, voice_settings: { speed } }), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`voice service answered ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

// Scribe: the words and each word's start and end time (seconds).
export async function transcribe(bytes, mime = "audio/wav") {
  const f = new FormData();
  f.append("model_id", STT_MODEL); f.append("language_code", "en"); f.append("timestamps_granularity", "word");
  f.append("file", new Blob([bytes], { type: mime }), mime === "audio/mpeg" ? "turn.mp3" : "turn.wav");
  const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY }, body: f, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`transcript service answered ${r.status}`);
  const j = await r.json();
  const w = (j.words || []).filter((x) => x.type === "word").map((x) => [String(x.text).trim(), +(+x.start).toFixed(2), +(+x.end).toFixed(2)]);
  return { text: (j.text || "").trim(), words: w };
}
