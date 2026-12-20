// Listener check: shell, router (hash, deep-linkable), boot. No framework, no build step.
import { S, api, stop, refreshAudioUI, reduced } from "./core.js";
import { rail, loginScreen, bootSkeleton, NAV } from "./shell.js";
import { listenView, leaveListen } from "./listen.js";
import { callsView, leaveCalls } from "./calls.js";
import { agreeView } from "./agree.js";
import { ruleView } from "./rule.js";

const root = document.getElementById("app");
const VIEWS = { listen: listenView, calls: callsView, agreement: agreeView, rule: ruleView };
const TITLES = { listen: "Listen", calls: "Calls", agreement: "Agreement", rule: "The rule" };

function parse() {
  const [v, ...rest] = location.hash.slice(1).split("/");
  return { view: VIEWS[v] ? v : "listen", arg: rest.length ? rest.join("/") : null };
}
function render() {
  const prev = S.route, r = parse();
  if (prev.view !== r.view || prev.arg !== r.arg) { stop(); if (prev.view === "listen" && r.view !== "listen") leaveListen(); if (prev.view === "calls") leaveCalls(); }
  const sameView = prev.view === r.view && !!document.getElementById("view");
  S.route = r;
  if (!document.getElementById("view")) root.innerHTML = `<div class="shell"><div id="rail"></div><main class="main" id="main"><div class="page" id="view"></div></main></div>`;
  document.getElementById("rail").outerHTML = rail(r.view).replace("<aside", '<aside id="rail"');
  const view = document.getElementById("view");
  VIEWS[r.view](view, r.arg);
  refreshAudioUI();
  document.title = `${TITLES[r.view]} · Listener check`;
  if (!(r.view === "listen" && r.arg === "try") && !(sameView && r.view === "listen")) window.scrollTo({ top: 0, behavior: "auto" });
}
async function boot() {
  bootSkeleton(root);
  try { S.D = await api("/api/data"); }
  catch (e) {
    if (e.login) return loginScreen(root, () => { root.innerHTML = ""; boot(); });
    root.innerHTML = `<main class="gate"><div class="box"><h1>The workspace could not load</h1><p>${String(e.message).replace(/[<>&]/g, "")}</p><form><button class="btn" type="button" onclick="location.reload()">Try again</button></form></div></main>`;
    return;
  }
  root.innerHTML = "";
  render();
}
addEventListener("hashchange", () => { if (S.D) render(); });
boot();
