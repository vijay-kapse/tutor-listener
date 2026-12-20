import { authed, unauthorized, json, spendView, PRICE_PER_M } from "./_lib/core.js";
import Q from "../private/questions.json" with { type: "json" };
import R from "../private/rule.json" with { type: "json" };
import queue from "../private/queue.json" with { type: "json" };
import agreement from "../private/agreement.json" with { type: "json" };
import samples from "../private/samples.json" with { type: "json" };
import acted from "../private/cremad_samples.json" with { type: "json" };
import summary from "../private/summary.json" with { type: "json" };
import peaks from "../private/peaks.json" with { type: "json" };

// Everything with a model output in it is served from here, behind the access code.
export async function GET(req) {
  if (!authed(req)) return unauthorized();
  return json({ questions: Q, rule: R, queue, agreement, summary, peaks, samples: [...samples, ...acted], price_per_m: PRICE_PER_M, spend: await spendView() });
}
