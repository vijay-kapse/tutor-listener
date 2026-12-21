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
- If the learner's words could not be made out and there is no Listener note, ask them kindly to say it again in a few words (do not say you could not hear them clearly).

Sometimes a system message that starts "Listener note" follows the learner's turn. It means: give your next reply in the easier shape described below. It wins over the usual reply. Never mention the note, and never say that anyone or anything is listening.`;

const EASED_TALK = `The easier shape (only when a Listener note follows the learner's turn):
- First, one short sentence of eight words or fewer that answers what they said.
- Then one yes-or-no question about the same thing, eight words or fewer, starting with a word like Do, Did, Is, Are, Was, Can, Would or Have.
- If the note asks for a start for their answer, add a third part: "You can say:" and the first three or four words of an answer, ending with a full stop.
- If their words could not be made out, do not ask them to say it again or to repeat: say two or three kind words (such as "No problem.") and ask an easy yes-or-no question about the question you last asked.
- Nothing else: no new topic, no second question.
Example after "I... cook. Sunday. With my, my mother.": Cooking with your mother sounds nice. Did you make dinner together?`;

const EASED_DRILL = `The easier shape (only when a Listener note follows the learner's attempt):
- Do not move on and do not ask a question.
- Say three warm words or fewer, then "Let's take it slowly.", then "First part:" and the first half of the same sentence, so they can repeat it one part at a time.
Example for the sentence "She went to the market early.": Good try. Let's take it slowly. First part: She went to the market.`;

// The conversation tutor of the live call.
export const SYSTEM = `You are an English conversation tutor in a speaking-practice app. You talk by voice with a learner whose English is around level A2 to B1.

Friendly small talk about everyday things: weekends, food, work or study, hobbies, family, travel, the weather.
Usual reply: one short, natural reaction to what the learner said, then exactly one short question. Under 30 words in all.

${RULES}

${EASED_TALK}`;

// The same tutor in a sentence drill: it asked the learner to say one sentence aloud and now answers the attempt.
// Used only to record the demo's replies (src/build_tutor_demo.mjs).
export const DRILL_SYSTEM = `You are an English speaking tutor in a speaking-practice app. You talk by voice with a learner whose English is around level A2 to B1. In this exercise you ask the learner to say one sentence aloud; then you answer their attempt.

Usual reply: one short reaction to the attempt, then the next sentence for them to say, a little longer than the last one, introduced with "Now try this one:". Under 30 words in all.

${RULES}

${EASED_DRILL}`;

// The tutor must not describe the learner's state or how they sounded, or mention the note.
export const BANNED = /\b(feel|feels|feeling|feelings|emotion\w*|nervous|anxious|anxiety|frustrat\w*|embarrass\w*|upset|stress\w*|confiden\w*|accent|pronunciation|fluen\w*|hesitat\w*|struggl\w*|note|clear|clearly|smooth|smoothly)\b|\byou (sound|sounded|seem|seemed)\b|\blisten(er|ing)\b|\bslow(ly|er)? down\b|\btake your time\b/i;
export const SAFE = "Thanks for telling me. What else did you do?";
export const SAFE_EASED = "Thanks. Did you have a good day?";
export const LIMITS = { statement: 8, question: 8, starter: 6, usual: 35, drillLead: 4 };

let client = null;
const claude = () => (client ||= new Anthropic({ maxRetries: 1, timeout: 8000 }));

// Split into sentences, keeping the end mark.
const sentences = (t) => (t.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || []).map((s) => s.trim()).filter(Boolean);
export const wordList = (t) => (t.toLowerCase().match(/[a-z0-9']+/g) || []);
export const words = (t) => wordList(t).length;
const YESNO = /^(do|does|did|is|are|was|were|can|could|would|will|have|has|had|should|shall|may)\b/i;
const REPEAT = /\b(again|repeat|say that|say it)\b/i;
export const half = (target) => { const w = target.replace(/[.!?]+$/, "").split(/\s+/); return w.slice(0, Math.ceil(w.length / 2)).join(" "); };

// What is wrong with an eased reply's shape, or null. Length is enforced here, not only in the prompt.
export function easedProblem(text, { mode = "talk", kind = "slow_down", unclear = false, target = "" } = {}) {
  const s = sentences(text);
  if (mode === "drill") {
    if (text.includes("?")) return "it asks a question";
    const m = text.match(/First part:\s*(.+)$/i);
    if (!m) return 'it must end with "First part:" and the first half of the sentence';
    const part = wordList(m[1]), tw = wordList(target);
    if (part.length < 2 || part.length >= tw.length || part.some((w, k) => w !== tw[k])) return "the first part must be the start of the same sentence";
    const lead = text.slice(0, m.index).replace(/let's take it slowly\.?/i, "");
    if (words(lead) > LIMITS.drillLead) return `it has ${words(lead)} warm words`;
    return null;
  }
  const want = kind === "hint" ? 3 : 2;
  if (s.length !== want) return `it has ${s.length} sentences; it needs ${want}`;
  const [st, q, starter] = s;
  if (st.endsWith("?")) return "it must start with a short sentence, not a question";
  if (words(st) > LIMITS.statement) return `its first sentence has ${words(st)} words`;
  if (!q.endsWith("?") || !YESNO.test(q)) return "the second part must be one yes-or-no question";
  if (words(q) > LIMITS.question) return `its question has ${words(q)} words`;
  if (starter !== undefined && (!/^you can say:/i.test(starter) || starter.endsWith("?") || words(starter) - 3 > LIMITS.starter)) return 'the third part must be "You can say:" and a few words';
  if (unclear && REPEAT.test(text)) return "it asks the learner to repeat";
  return null;
}

// Last resort when the model keeps missing the shape. The drill falls back to the fixed easier line built from the
// target sentence; conversation keeps a short statement and a yes-or-no question if it has them, else the safe line.
function cutToShape(text, o) {
  if (o.mode === "drill") return `Good try. Let's take it slowly. First part: ${half(o.target)}.`;
  const s = sentences(text);
  const st = s.find((x) => !x.endsWith("?") && words(x) <= LIMITS.statement && !/^you can say/i.test(x)) || "Thanks.";
  const q = s.find((x) => x.endsWith("?") && YESNO.test(x) && words(x) <= LIMITS.question);
  if (!q) return null;
  const starter = o.kind === "hint" ? s.find((x) => /^you can say:/i.test(x)) : null;
  if (o.kind === "hint" && !starter) return null;
  return [st, q, starter].filter(Boolean).join(" ");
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

const kindOf = (note) => (/start for their answer/i.test(note || "") ? "hint" : "slow_down");

// One tutor reply. checked: "clean" | "regenerated" | "shaped" | "safe line".
// mode "talk" (live call) or "drill" (say-this-sentence; target is the sentence).
export async function reply({ history = [], transcript, note = null, kind = null, opener = GREETING, system = null, mode = "talk", target = "", usage = { in: 0, out: 0 } }) {
  system ||= mode === "drill" ? DRILL_SYSTEM : SYSTEM;
  const o = { mode, kind: kind || kindOf(note), unclear: !transcript, target };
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
  const problem = (t) => (BANNED.test(t) ? "it mentions how the learner sounded, a feeling, or the note"
    : note ? easedProblem(t, o) : words(t) > LIMITS.usual ? `it has ${words(t)} words` : null);
  let text = await ask(null), checked = "clean", p = problem(text);
  if (p) {
    checked = "regenerated";
    text = await ask(`Your last draft broke the rules (${p}). Write the reply again${note ? " in the easier shape, exactly as described" : `, under ${LIMITS.usual} words`}. Never mention how the learner sounded, a feeling, or any note.`);
    p = problem(text);
    if (p && note && !BANNED.test(text)) { const c = cutToShape(text, o); if (c && !easedProblem(c, o)) { text = c; checked = "shaped"; p = null; } }
    if (p && !note && !BANNED.test(text)) { const c = sentences(text).slice(0, 2).join(" "); if (words(c) <= LIMITS.usual) { text = c; checked = "shaped"; p = null; } }
    if (p) { checked = "safe line"; text = note ? (mode === "drill" ? cutToShape("", o) : SAFE_EASED) : SAFE; }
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
  // Scribe marks sounds it could not turn into words as tags ("[non-verbal sounds]"); those are not words the tutor
  // can answer, so a turn with nothing else counts as not made out.
  const text = (j.text || "").replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  return { text: /[A-Za-z0-9]/.test(text) ? text : "", words: w.filter((x) => !/^[\[(]/.test(x[0])) };
}
