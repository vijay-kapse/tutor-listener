import { authed, unauthorized, json, spendView, PRICE_PER_M } from "./_lib/core.js";
import { NOTES, SPEED } from "./_lib/rule.js";
import { MAX_SECONDS } from "./_lib/hume.js";
import { CUSTOM } from "./ask.js";
import Q from "../private/questions.json" with { type: "json" };
import R from "../private/rule.json" with { type: "json" };
import queue from "../private/queue.json" with { type: "json" };
import agreement from "../private/agreement.json" with { type: "json" };
import summary from "../private/summary.json" with { type: "json" };
import tour from "../private/tour.json" with { type: "json" };
import samples from "../private/samples.json" with { type: "json" };
import demo from "../private/demo.json" with { type: "json" };
import cases from "../private/cases.json" with { type: "json" };
import { readFile } from "node:fs/promises";

// Built by their own scripts; either may be absent from a build, and the screen then shows charts and text only.
const extra = async (name) => { try { return JSON.parse(await readFile(new URL(`../private/${name}`, import.meta.url), "utf8")); } catch { return null; } };

// Everything with a model output or a result number in it is served from here, behind the access code.
const link = (v) => (/^https:\/\/\S+$/.test(String(v || "").trim()) ? String(v).trim() : null);
export async function GET(req) {
  if (!authed(req)) return unauthorized();
  const [vc, handoff] = await Promise.all([extra("cases_vc.json"), extra("cases_handoff.json")]);
  return json({ questions: Q, rule: R, queue, agreement, summary, tour, samples, demo, cases: { ...cases, vc, handoff }, notes: NOTES, speed: SPEED,
    price_per_m: PRICE_PER_M, spend: await spendView(), limits: { upload_seconds: MAX_SECONDS, custom: CUSTOM },
    links: { video: link(process.env.DEMO_VIDEO_URL), repo: link(process.env.REPO_URL) },
    live: { configured: !!(process.env.ANTHROPIC_API_KEY && process.env.ELEVENLABS_API_KEY), listener: !!process.env.HUME_API_KEY } });
}
