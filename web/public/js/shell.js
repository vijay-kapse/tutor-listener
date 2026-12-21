// Product shell: left rail, page header, login screen and the loading skeleton.
import { esc, S, usd, int } from "./core.js";

export const NAV = [
  { id: "start", title: "Start", sub: "The one-minute film" },
  { id: "live", title: "Live call", sub: "Talk to the agent" },
  { id: "listen", title: "Listen", sub: "Upload & ask" },
  { id: "calls", title: "Calls", sub: "Decision queue" },
  { id: "agreement", title: "Agreement", sub: "Agreement view" },
  { id: "rule", title: "The rule", sub: "How it decides" },
];
const glyph = `<span class="mark-glyph" aria-hidden="true"><i style="height:6px"></i><i style="height:12px"></i><i style="height:18px"></i><i style="height:9px"></i><i style="height:4px"></i></span>`;
export const wordmark = `<div class="mark">${glyph}Listener check</div>`;

export function rail(active) {
  const D = S.D, sm = D && D.summary && D.summary.status === "ready" ? D.summary : null;
  return `<aside class="rail" aria-label="Workspace">
    ${wordmark}
    <div class="env"><b>Evaluation workspace</b>Held-out calls only</div>
    <nav class="nav" aria-label="Sections">${NAV.map((n) => `<a href="#${n.id}" ${n.id === active ? 'aria-current="page"' : ""}><b>${n.title}</b><span>${esc(n.sub)}</span></a>`).join("")}</nav>
    <div class="status" aria-label="Listener model">
      <div class="h"><span class="live">Listener model</span></div>
      ${sm ? `<div><span>Median answer</span><b class="num">${int(sm.latency_median_s * 1000)} ms</b></div>
      <div><span>Per 1,000 turns</span><b class="num">${usd(sm.cost_per_1000_turns_usd)}</b></div>` : ""}
    </div></aside>`;
}

export function header({ crumb = "", title, purpose, action = "" }) {
  return `<header class="phead"><div>${crumb ? `<div class="crumb">${crumb}</div>` : ""}<h1>${title}</h1><p>${purpose}</p></div>${action ? `<div class="act">${action}</div>` : ""}</header>`;
}

export function loginScreen(root, onDone) {
  root.innerHTML = `<main class="gate"><div class="box">
    ${wordmark}
    <h1>When should the AI agent hand a caller to a person?</h1>
    <p>Enter the access code from your invitation to open this private evaluation on real calls.</p>
    <form id="login" novalidate><label class="field"><span class="sr">Access code</span><input type="password" name="code" placeholder="Access code" autocomplete="off" autofocus aria-describedby="gerr"></label>
      <button class="btn">Open the workspace</button><div class="err" id="gerr" role="alert"></div></form>
    <p class="fine">Results are shared privately and are not for publication.</p></div></main>`;
  const f = root.querySelector("#login");
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = f.querySelector("button"); b.disabled = true; b.textContent = "Checking…";
    try {
      const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: f.code.value }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "That code did not match.");
      onDone();
    } catch (x) { root.querySelector("#gerr").textContent = x.message; b.disabled = false; b.textContent = "Open the workspace"; f.code.select(); }
  };
}

export function bootSkeleton(root) {
  root.innerHTML = `<div class="shell boot"><aside class="rail">${wordmark}<div class="skel" style="margin-top:24px;height:44px"></div>${'<div class="skel"></div>'.repeat(4)}</aside>
    <main class="main"><div class="page"><div class="skel" style="height:14px;width:220px;margin-top:24px"></div><div class="skel" style="height:60px;width:min(780px,100%);margin-top:14px"></div><div class="skel" style="height:96px;width:min(760px,100%);margin-top:20px"></div>
    <div style="display:flex;gap:12px;margin-top:32px"><div class="skel" style="height:52px;width:236px"></div><div class="skel" style="height:52px;width:170px"></div></div></div></main></div>`;
}
