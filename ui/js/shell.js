// Каркас: меню (нижнее или боковое), слой страниц, подтверждения.
import { app, $, h, t, api, save, svg, modal, toast, on, emit, refresh } from "./lib.js";

export const PAGES = {};   // id -> { title:[ru,en], render:() => Node|Node[] }
export const registerPage = (id, title, render) => { PAGES[id] = { title, render }; };

const MENU = [
  { id: "account", ru: "Аккаунт", en: "Account", ico: "USER" },
  { id: "settings", ru: "Настройки", en: "Settings", ico: "GEAR" },
  { id: "downloads", ru: "Загрузки", en: "Downloads", ico: "VERS" },
  { id: "wipe", ru: "Удалить скачанное", en: "Delete downloads", ico: "TRASH", pal: "TRASH" },
  { id: "net", ru: "Сеть", en: "Network", ico: "NET" },
  { id: "social", ru: "Соцсети", en: "Social", ico: "CHAT" },
  { id: "lang", ru: "Язык", en: "Language", ico: "GLOBE", badge: true },
];
const pal = m => (m.pal === "TRASH" ? TRASH_PAL : MENU_PAL);

let shown = null, menuSig = "", closeT = 0;

function menuAction(id) {
  setDrawer(false);
  if (id === "wipe") return confirmWipe();
  if (id === "lang") return chooseLang();
  if (app.page === id) return closePage();
  openPage(id);
}

export function setDrawer(o) {
  $("#drawer").classList.toggle("open", o);
  $("#scrim").classList.toggle("on", o);
}

export function buildMenus() {
  const s = app.S.settings, side = s.menuType === "side";
  const sig = [side, s.lang, s.cSel, s.style, s.light, window.ICON_TINT].join("|");
  if (sig === menuSig) {
    document.querySelectorAll("#dockSlot .cell").forEach((c, i) => c.classList.toggle("cur", app.page === MENU[i].id));
    return;
  }
  menuSig = sig;
  document.body.classList.toggle("side", side);
  const dr = $("#drawer"); dr.innerHTML = "";
  dr.append(h("div", { class: "dt" }, h("div", { class: "logo" }, "Mobilix")));
  for (const m of MENU) {
    const it = h("div", { class: "mi", onclick: () => menuAction(m.id) }, h("div", { class: "ic" }, pixIcon(m.ico, pal(m), 3)), h("span", null, t(m.ru, m.en)));
    if (m.badge) it.append(h("span", { class: "badge" }, s.lang.toUpperCase()));
    dr.append(it);
  }
  if (!side) setDrawer(false);
  const slot = $("#dockSlot"); slot.innerHTML = "";
  if (!side) {
    const dock = h("div", { class: "dock" });
    for (const m of MENU) dock.append(h("div", { class: "cell" + (app.page === m.id ? " cur" : ""), title: t(m.ru, m.en), onclick: () => menuAction(m.id) }, pixIcon(m.ico, pal(m), 3)));
    slot.append(dock);
  }
  $("#pageLayer").classList.toggle("dockpad", !side);
}
export const resetMenus = () => { menuSig = ""; buildMenus(); };

export function initDrawerHover() {
  const dr = $("#drawer");
  dr.addEventListener("mouseenter", () => { if (app.S.settings.menuType === "side") { clearTimeout(closeT); setDrawer(true); } });
  dr.addEventListener("mouseleave", () => { closeT = setTimeout(() => setDrawer(false), 160); });
  document.documentElement.addEventListener("mouseleave", () => setDrawer(false));
}

// ---- страницы ----
export function openPage(id) { app.page = id; buildMenus(); renderPage(); }
export function closePage() {
  app.page = null; shown = null;
  const L = $("#pageLayer"); L.classList.add("hidden"); L.innerHTML = "";
  buildMenus(); emit("pageclosed");
}
// fade: плавная смена содержимого (вкладки); без него страница обновляется на месте, сохраняя прокрутку
export function renderPage(fade) {
  const id = app.page; if (!id) return;
  const L = $("#pageLayer"), cur = L.querySelector(".page"), wasHidden = L.classList.contains("hidden");
  L.classList.remove("hidden");
  const content = () => h("div", { class: "pin" + (fade ? " fade" : "") }, PAGES[id].render());
  if (cur && shown === id) {
    const body = cur.querySelector(".pbody"), top = fade ? 0 : body.scrollTop;
    body.replaceChildren(content()); body.scrollTop = top;
    return;
  }
  const pg = h("div", { class: "page" + (wasHidden || !cur ? "" : " still") },
    h("div", { class: "phead" }, h("button", { class: "back", title: t("Назад", "Back"), onclick: closePage }, svg("M15 5 8 12l7 7")), h("h2", null, t(...PAGES[id].title))),
    h("div", { class: "pbody" }, content()));
  L.replaceChildren(pg); shown = id;
}
app.openPage = openPage; app.closePage = closePage; app.renderPage = renderPage;

// ---- общие окна ----
export function confirmWipe() {
  modal(t("Удалить скачанное?", "Delete downloads?"),
    h("p", null, t("Будут удалены версии, библиотеки, ресурсы игры и скачанная Java. Миры, моды и настройки останутся. Потом всё скачается заново при запуске.",
      "Versions, libraries, game assets and the downloaded Java will be removed. Worlds, mods and settings stay. Everything is re-downloaded on the next launch.")),
    [{ text: t("Отмена", "Cancel") }, { text: t("Удалить", "Delete"), cls: "dng", fn: async () => {
      try { await api("wipe", {}); await refresh(); emit("state"); toast(t("Удалено", "Deleted")); } catch (e) { toast(e.message); } } }]);
}
export function chooseLang() {
  const cur = app.S.settings.lang;
  const close = modal(t("Язык", "Language"), h("div", { class: "seg", style: "justify-content:center" },
    ["ru", "en"].map(l => h("button", { class: l === cur ? "on" : "", onclick: async () => { await save({ lang: l }); close(); emit("lang"); } }, l === "ru" ? "Русский" : "English"))), [{ text: t("Закрыть", "Close") }]);
}
on("lang", () => { document.documentElement.lang = app.S.settings.lang; resetMenus(); if (app.page) renderPage(); });
on("tint", () => { if (app.S) resetMenus(); });
