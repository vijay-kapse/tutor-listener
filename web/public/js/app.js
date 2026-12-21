// Shell: access code, data load, navigation between the five screens.
import { S, $, $$, esc, stopAudio } from "./ui.js";
import { renderStart } from "./start.js";
import { renderUpload, leaveUpload } from "./upload.js";
import { renderQueue } from "./queue.js";
import { renderAgree } from "./agree.js";
import { renderLive, leaveLive } from "./live.js";

const VIEWS = [
  { id: "start", label: "Start", render: renderStart },
  { id: "upload", label: "Upload & ask", render: renderUpload, leave: leaveUpload },
  { id: "queue", label: "Decision queue", render: renderQueue },
  { id: "agreement", label: "Agreement view", render: renderAgree },
  { id: "live", label: "Live call", render: renderLive, leave: leaveLive },
];
const app = $("#app");

function loginView(msg = "") {
  app.innerHTML = `<main id="main" class="login">
    <form class="login-box" id="login" novalidate>
      <div class="mark-row"><span class="mark" aria-hidden="true"><i></i><i></i><i></i></span><span class="brand">Tutor Listener</span></div>
      <h1>Enter the access code</h1>
      <p class="muted">The code came with the link you were sent.</p>
      <label class="field"><span class="sr">Access code</span>
        <input id="code" name="code" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" placeholder="Access code" required></label>
      <p class="err" id="lerr" role="alert">${esc(msg)}</p>
      <button class="btn primary wide" type="submit">Continue</button>
    </form></main>`;
  $("#code").focus();
  $("#login").onsubmit = async (e) => {
    e.preventDefault();
    const b = e.target.querySelector("button"); b.disabled = true; b.textContent = "Checking";
    const ok = await login($("#code").value);
    if (ok) boot(); else { b.disabled = false; b.textContent = "Continue"; $("#lerr").textContent = "That code did not match."; $("#code").select(); }
  };
}
async function login(code) {
  const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) }).catch(() => null);
  return !!(r && r.ok);
}

function shell() {
  app.innerHTML = `
  <header class="top">
    <div class="top-in">
      <a class="mark-row" href="#start" aria-label="Tutor Listener, start"><span class="mark" aria-hidden="true"><i></i><i></i><i></i></span><span class="brand">Tutor Listener</span></a>
      <nav aria-label="Screens"><ul>${VIEWS.map((v) => `<li><a href="#${v.id}" data-nav="${v.id}">${v.label}</a></li>`).join("")}</ul></nav>
    </div>
  </header>
  ${S.D.summary.fixture ? `<div class="fixture" role="note">Development data. The final results are not in yet; every number on these screens is a placeholder.</div>` : ""}
  <main id="main" tabindex="-1"></main>
  <footer class="foot"><div class="foot-in">
    <span>Learner recordings: speechocean762, CC BY 4.0.</span>
    <span>Listener answers come from the Audio Decision API. It judges delivery only: how a turn was said, not what it meant.</span>
  </div></footer>`;
}

let currentView = null;
function route() {
  const id = (location.hash.slice(1).split("/")[0] || "start");
  const v = VIEWS.find((x) => x.id === id) || VIEWS[0];
  if (currentView && currentView.leave && currentView !== v) currentView.leave();
  stopAudio();
  const same = currentView === v;
  currentView = v; S.view = v.id;
  $$("[data-nav]").forEach((a) => { if (a.dataset.nav === v.id) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  const navA = $(`[data-nav="${v.id}"]`); if (navA && navA.scrollIntoView && innerWidth < 720) navA.scrollIntoView({ inline: "center", block: "nearest" });
  const main = $("#main");
  main.className = `view-${v.id}`;
  v.render(main, location.hash.slice(1).split("/").slice(1));
  document.title = v.id === "start" ? "Tutor Listener" : `${v.label} · Tutor Listener`;
  if (!same) { scrollTo(0, 0); main.focus({ preventScroll: true }); }
}

async function boot() {
  const r = await fetch("/api/data", { credentials: "same-origin" }).catch(() => null);
  if (!r) { app.innerHTML = `<main class="login"><div class="login-box"><h1>Could not reach the server</h1><p class="muted">Check the connection and reload.</p></div></main>`; return; }
  if (r.status === 401) return loginView();
  S.D = await r.json();
  shell();
  addEventListener("hashchange", route);
  route();
}

// A link may carry the code (?code=...): sign in with it, then take it out of the address bar.
(async () => {
  const u = new URL(location.href), code = u.searchParams.get("code");
  if (code) {
    u.searchParams.delete("code");
    history.replaceState(null, "", u.pathname + (u.search || "") + u.hash);
    if (!(await login(code))) return loginView("The code in that link did not match.");
  }
  boot();
})();
