import { authed, unauthorized, json, spendView, PRICE_PER_M } from "./_lib/core.js";
import Q from "../private/questions.json" with { type: "json" };
import R from "../private/rule.json" with { type: "json" };
import queue from "../private/queue.json" with { type: "json" };
import agreement from "../private/agreement.json" with { type: "json" };
import samples from "../private/samples.json" with { type: "json" };
import acted from "../private/cremad_samples.json" with { type: "json" };
import summary from "../private/summary.json" with { type: "json" };
import peaks from "../private/peaks.json" with { type: "json" };
import { readFileSync } from "node:fs";

// The recorded sample live call is optional (built by src/build_live_sample.mjs).
// Read on each request so a sample saved locally by api/samplesave.js shows on the next reload.
const liveSample = () => { try { return JSON.parse(readFileSync(new URL("../private/live_sample.json", import.meta.url), "utf8")); } catch { return null; } };
// Links shown on the Start view; hidden when empty.
const links = () => ({ video: process.env.LINK_VIDEO || "", repo: process.env.LINK_REPO || "" });

// Everything with a model output in it is served from here, behind the access code.
export async function GET(req) {
  if (!authed(req)) return unauthorized();
  return json({ questions: Q, rule: R, queue, agreement, summary, peaks, samples: [...samples, ...acted], price_per_m: PRICE_PER_M, spend: await spendView(),
    live_sample: liveSample(), links: links(), live: { configured: !!(process.env.ANTHROPIC_API_KEY && process.env.ELEVENLABS_API_KEY), listener: !!process.env.HUME_API_KEY } });
}
