// Shell: access code, data load, navigation between the six screens.
import { S, $, $$, esc, stopAudio, markIcon } from "./ui.js";
import { renderStart, leaveStart } from "./start.js";
import { renderUpload, leaveUpload } from "./upload.js";
import { renderQueue } from "./queue.js";
import { renderAgree } from "./agree.js";
import { renderLive, leaveLive } from "./live.js";
import { renderCases, leaveCases } from "./cases.js";

const VIEWS = [
  { id: "start", label: "Start", render: renderStart, leave: leaveStart },
  { id: "upload", label: "Upload & ask", render: renderUpload, leave: leaveUpload },
  { id: "queue", label: "Decision queue", render: renderQueue },
  { id: "agreement", label: "Agreement view", render: renderAgree },
  { id: "live", label: "Live call", render: renderLive, leave: leaveLive },
  { id: "cases", label: "Other use cases", render: renderCases, leave: leaveCases },
];
const app = $("#app");
const MADE = "Built by Vijay Kapse for Hume AI's Forward Deployed Engineer take-home";

function loginView(msg = "") {
  document.title = "Tutor Listener";
  app.innerHTML = `<main id="main" class="login" tabindex="-1">
    <section class="lside">
      <span class="brand">${markIcon}Tutor Listener</span>
      <div>
        <h1>A tutor reads the learner's words. <em>The listener hears how they were said.</em></h1>
        <p style="margin-top:18px">A working demo of a listening layer for voice tutors in language apps: a 60-second demo, your own clips, a ranked queue, an agreement check against my own labels, and a live call.</p>
      </div>
      <p>${MADE}.</p>
    </section>
    <section class="lform">
      <form id="login" novalidate>
        <h2>Enter the access code</h2>
        <p class="sent">The code came with the link Vijay sent you.</p>
        <label class="field"><span>Access code</span>
          <input id="code" name="code" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" required></label>
        <p class="err" id="lerr" role="alert">${esc(msg)}</p>
        <button class="btn primary lg" type="submit">Open the demo</button>
      </form>
    </section></main>`;
  $("#code").focus();
  $("#login").onsubmit = async (e) => {
    e.preventDefault();
    const v = $("#code").value.trim();
    if (!v) { $("#lerr").textContent = "Enter the access code from the message you were sent."; $("#code").focus(); return; }
    const b = e.target.querySelector("button"); b.disabled = true; b.textContent = "Checking";
    const ok = await login(v);
    if (ok) boot(); else { b.disabled = false; b.textContent = "Open the demo"; $("#lerr").textContent = "That code did not match. Check the message and try again."; $("#code").select(); }
  };
}
async function login(code) {
  const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) }).catch(() => null);
  if (!r || !r.ok) return false;
  const j = await r.json().catch(() => null);
  return !!(j && j.ok);
}

function shell() {
  const L = S.D.links || {};
  const links = [L.video && `<a href="${esc(L.video)}" target="_blank" rel="noopener">Video walkthrough</a>`, L.repo && `<a href="${esc(L.repo)}" target="_blank" rel="noopener">Code</a>`].filter(Boolean).join("");
  app.innerHTML = `
  <header class="top">
    <div class="top-in">
      <a class="brand" href="#start" aria-label="Tutor Listener, start">${markIcon}<span>Tutor Listener</span></a>
      <nav class="nav" aria-label="Screens"><ul>${VIEWS.map((v) => `<li><a href="#${v.id}" data-nav="${v.id}">${v.label}</a></li>`).join("")}</ul></nav>
    </div>
  </header>
  ${S.D.summary.fixture ? `<div class="wrap" role="note"><p class="errbox" style="margin-top:12px">Development data. The final results are not in yet; every number on these screens is a placeholder.</p></div>` : ""}
  <main id="main" tabindex="-1"></main>
  <footer class="foot"><div class="foot-in">
    <span>Learner recordings: speechocean762 (Zhang et al., 2021), <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, converted to MP3.</span>
    <span>Listener answers: Audio Decision API. It judges delivery only: how a turn was said, not what it meant.</span>
    <span>${MADE}.${links ? " " + links : ""}</span>
  </div></footer>`;
}

let currentView = null;
function route() {
  const parts = location.hash.slice(1).split("/");
  const v = VIEWS.find((x) => x.id === parts[0]) || VIEWS[0];
  if (currentView && currentView.leave && currentView !== v) currentView.leave();
  stopAudio();
  const same = currentView === v;
  currentView = v; S.view = v.id;
  $$("[data-nav]").forEach((a) => { if (a.dataset.nav === v.id) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  const main = $("#main");
  main.className = `view-${v.id}`;
  v.render(main, parts.slice(1));
  document.title = v.id === "start" ? "Tutor Listener" : `${v.label} · Tutor Listener`;
  if (!same) { scrollTo(0, 0); main.focus({ preventScroll: true }); }
}

async function boot() {
  const r = await fetch("/api/data", { credentials: "same-origin" }).catch(() => null);
  if (!r) { app.innerHTML = `<main class="page"><div class="errbox"><h3>Could not reach the server</h3><p>Check the connection and reload.</p></div></main>`; return; }
  if (r.status === 401) return loginView();
  S.D = await r.json();
  shell();
  addEventListener("hashchange", route);
  route();
}

document.addEventListener("click", (e) => {
  const sk = e.target.closest(".skip");
  if (sk) { e.preventDefault(); const m = $("#main"); if (m) m.focus(); }
});

// A link may carry the code (?code=...): sign in with it, then take it out of the address bar.
(async () => {
  const u = new URL(location.href), code = u.searchParams.get("code");
  if (code) {
    u.searchParams.delete("code");
    history.replaceState(null, "", u.pathname + (u.search || "") + u.hash);
    if (!(await login(code))) return loginView("The code in that link did not match. Enter it here.");
    return boot();
  }
  const s = await fetch("/api/login", { credentials: "same-origin" }).then((x) => x.json()).catch(() => null);
  if (s && s.authed) boot(); else if (s) loginView(); else boot();
})();
