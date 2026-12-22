// Точка входа.
import { app, $, t, api, refresh, on, toast } from "./lib.js";
import { applyTheme } from "./theme.js";
import { connectEvents } from "./events.js";
import { buildMenus, initDrawerHover, closePage } from "./shell.js";
import { loadCorelix, hasSel } from "./installs.js";
import { initHome, renderChrome, reloadSkin } from "./home.js";
import { fxStart } from "./fx.js";
import "./pages/account.js"; import "./pages/settings.js"; import "./pages/downloads.js"; import "./pages/net.js"; import "./pages/social.js";

(async function init() {
  try { await refresh(); } catch (e) { document.body.textContent = "Mobilix: " + e.message; return; }
  applyTheme();
  document.documentElement.lang = app.S.settings.lang;
  let skinSig = "";
  const skinKey = () => { const s = app.S.settings, a = app.S.account || {}; return [s.skinSrc, s.skinNick, s.skinModel, s.nick, a.type, a.name, a.off].join("|"); };
  skinSig = skinKey();
  on("state", () => { applyTheme(); const k = skinKey(); if (k !== skinSig) { skinSig = k; reloadSkin(); } });
  buildMenus(); initDrawerHover();
  initHome();
  fxStart();
  loadCorelix();
  // история журнала, затем живой поток без пропусков
  let next = 0;
  try { const r = await api("log?from=0"); (await import("./home.js")).seedLog(r.lines); next = r.next; } catch (e) {}
  connectEvents(next);
  document.addEventListener("keydown", e => {
    if (e.key === "F11") { e.preventDefault(); api("window/fullscreen", {}).catch(() => {}); return; }
    if (e.key === "Escape") {
      const m = $("#modalLayer");
      if (!m.classList.contains("hidden")) { m.classList.add("hidden"); m.innerHTML = ""; } else if (app.page) closePage();
    }
  });
  document.addEventListener("contextmenu", e => { if (!e.target.closest("#logText,input")) e.preventDefault(); });
  if (!hasSel()) app.openPage("downloads");
})();
