// Страница «Загрузки»: версии, каталог, сборки.
import { app, h, t, api, apiUrl, save, refresh, toast, modal, tabs, seg, pickFile, upload, on, emit, KEY } from "../lib.js";
import { registerPage, openPage } from "../shell.js";
import { LOADERS, loaderName, vkey, CX, instTitle, cxOn, verState } from "../installs.js";
import { catalogView, cs } from "./catalog.js";
import { renderChrome } from "../home.js";

let dlTab = "versions", catBuild = "";
let VERS = null, verFilter = "release", verQuery = "", verList = [];
const rowLoader = {};

registerPage("downloads", ["Загрузки", "Downloads"], () => {
  const T = [["versions", t("Версии", "Versions")], ["catalog", t("Каталог", "Catalog")], ["builds", t("Сборки", "Builds")]];
  const tb = tabs(T, dlTab, v => { dlTab = v; catBuild = ""; app.renderPage(true); }); tb.classList.add("top");
  return [tb, dlTab === "versions" ? versionsTab() : dlTab === "catalog" ? catalogView("", () => app.renderPage(true)) : buildsTab()];
});
registerPage("buildcat", ["Каталог сборки", "Build catalog"], () => [catalogView(catBuild, () => app.renderPage(true))]);

// версии обновляют список, когда меняется очередь или заканчивается задача
const refreshList = () => { if (app.page === "downloads" && dlTab === "versions") app.renderPage(); };
on("queue", refreshList); on("jobdone", refreshList);
on("status", ({ cur }) => { // проценты обновляются на месте, без перерисовки списка
  const b = app.page === "downloads" && document.querySelector("button[data-inst]");
  if (b) b.textContent = t("Установка", "Installing") + (cur.percent >= 0 ? " " + cur.percent + "%" : "…");
});

function versionsTab() {
  const s = app.S.settings, root = h("div"), listBox = h("div", { class: "list" });
  const q = h("input", { type: "search", placeholder: t("Поиск версии…", "Search version…"), value: verQuery, oninput: () => { verQuery = q.value; fill(); } });
  const types = [["release", t("Релизы", "Releases")], ["snapshot", t("Снапшоты", "Snapshots")], ["old", t("Старые", "Old")]];
  const has = (mc, l) => verList.some(x => x.mc === mc && x.loader === l);
  const queue = async (mc, loader, loaderVer) => {
    try { await api("install2", { mc, loader, loaderVer: loaderVer || "" }); rowLoader[mc] = loader; app.STATUS = { ...app.STATUS, queue: [...(app.STATUS.queue || []), vkey(mc, loader)] }; fill(); }
    catch (e) { toast(e.message); }
  };
  const remove = (mc, l) => {
    const ids = verList.filter(x => x.mc === mc && x.loader === l).map(x => x.id);
    if (l === "vanilla" && verList.some(x => x.mc === mc && x.loader !== "vanilla")) { toast(t("Сначала удалите загрузчики этой версии", "Remove this version's loaders first")); return; }
    modal(t("Удалить версию?", "Delete the version?"), h("p", null, instTitle(mc, l) + " — " + t("файлы версии будут удалены; миры и моды останутся.", "version files will be deleted; worlds and mods stay.")),
      [{ text: t("Отмена", "Cancel") }, { text: t("Удалить", "Delete"), cls: "dng", fn: async () => {
        try {
          await api("version/delete", { ids }); verList = (await api("installed")).list || [];
          const c = app.S.settings;
          if (!c.build && c.selected === mc && (c.loader || "vanilla") === l) await save({ selected: "", loader: "vanilla", loaderVer: "" });
          renderChrome(); fill();
        } catch (e) { toast(e.message); } } }]);
  };
  const fill = () => {
    const frag = document.createDocumentFragment();
    if (!VERS) { listBox.replaceChildren(h("div", { class: "empty" }, t("Загрузка списка…", "Loading list…"))); return; }
    let arr = VERS.versions.filter(v => verFilter === "old" ? v.type.startsWith("old_") : v.type === verFilter);
    if (verQuery) arr = arr.filter(v => v.id.toLowerCase().includes(verQuery.toLowerCase()));
    if (!arr.length) frag.append(h("div", { class: "empty" }, t("Ничего не найдено", "Nothing found")));
    const cur0 = app.S.settings;
    for (const v of arr.slice(0, 250)) {
      const mc = v.id, got = LOADERS.map(x => x[0]).filter(l => has(mc, l)), cxOk = CX.mc.includes(mc);
      const sel0 = !cur0.build && cur0.selected === mc ? (cxOn(cur0) ? "corelix" : (cur0.loader || "vanilla")) : null;
      const L = rowLoader[mc] || sel0 || got[0] || "vanilla", rl = L === "corelix" ? "vanilla" : L;
      const st = verState(vkey(mc, rl)), have = has(mc, rl);
      const chips = h("div", { class: "lchips" });
      const lids = LOADERS.map(x => x[0]); if (cxOk) lids.splice(1, 0, "corelix");
      for (const l of lids) {
        const rr = l === "corelix" ? "vanilla" : l, pend = verState(vkey(mc, rr));
        if (l === "corelix") { if (!has(mc, "vanilla") && !pend && L !== "corelix") continue; }
        else if (!has(mc, l) && !pend && !(l === L && !have && l !== "vanilla")) continue;
        chips.append(h("button", { class: "tag chip" + (l === L ? " on" : "") + (pend ? " pend" : ""), onclick: () => { rowLoader[mc] = l; fill(); } }, l === "corelix" ? "Corelix" : loaderName(l)));
      }
      chips.append(h("button", { class: "tag chip add", title: t("Другой загрузчик", "Another loader"), onclick: () => installModal(mc, null, (ld, lv) => queue(mc, ld, lv)) }, "+"));
      const cur = sel0 === L, pct = app.STATUS.percent;
      let acts;
      if (st) acts = [h("button", { class: "btn", disabled: true, "data-inst": st === "cur" ? "1" : null }, st === "cur" ? t("Установка", "Installing") + (pct >= 0 ? " " + pct + "%" : "…") : t("В очереди", "Queued"))];
      else if (have) acts = [...(L === "corelix" ? [] : [h("button", { class: "btn dng", onclick: () => remove(mc, rl) }, t("Удалить", "Delete"))]),
        h("button", { class: "btn " + (cur ? "ok" : "pri"), disabled: cur, onclick: async () => { await save({ selected: mc, loader: rl, loaderVer: "", build: "", corelix: L === "corelix" }); renderChrome(); fill(); } }, cur ? "✓ " + t("Выбрано", "Selected") : t("Выбрать", "Select"))];
      else acts = [h("button", { class: "btn pri", onclick: () => queue(mc, rl, "") }, t("Скачать", "Download"))];
      frag.append(h("div", { class: "item" + (cur ? " sel" : "") }, h("span", { class: "nm" }, v.id), chips, ...acts));
    }
    listBox.replaceChildren(frag);
  };
  root.append(h("div", { class: "tools" }, seg(types, verFilter, v => { verFilter = v; fill(); }), q), listBox);
  api("installed").then(r => { verList = r.list || []; fill(); }).catch(() => {});
  if (VERS) fill();
  else {
    fill();
    api("versions").then(v => { VERS = v; if (app.page === "downloads" && dlTab === "versions") fill(); }).catch(e => { listBox.replaceChildren(h("div", { class: "empty" }, e.message)); });
  }
  return root;
}

// выбор загрузчика для версии: каждая связка — отдельная установка со своими модами и мирами
export function installModal(mc, forBuild, onPick) {
  let loader = !forBuild && app.S.settings.selected === mc ? (app.S.settings.loader || "vanilla") : "vanilla", lv = "";
  const body = h("div"), box = h("div"), sel = h("select", { style: "width:100%;margin-top:.6rem", onchange: () => { lv = sel.value; } });
  const info = h("p", { class: "note" });
  async function drawLoader() {
    const cx = CX.mc.includes(mc) && !forBuild, cxActive = cx && loader === "vanilla" && app.S.settings.corelix;
    const chips = LOADERS.map(([id, nm]) => h("button", { class: id === loader && !(id === "vanilla" && cxActive) ? "on" : "", onclick: async () => { loader = id; lv = ""; if (cx) await save({ corelix: false }); drawLoader(); } }, nm));
    if (cx) chips.splice(1, 0, h("button", { class: cxActive ? "on" : "", onclick: async () => { loader = "vanilla"; lv = ""; await save({ corelix: true }); drawLoader(); } }, "Corelix"));
    box.replaceChildren(h("div", { class: "seg", style: "flex-wrap:wrap" }, chips));
    sel.replaceChildren(); info.textContent = "";
    if (loader === "vanilla") {
      sel.classList.add("hidden");
      if (cxActive) info.textContent = t("Corelix — оптимизирующее ядро, работает на чистой Vanilla " + mc + ".", "Corelix — optimising core, runs on plain Vanilla " + mc + ".");
      return;
    }
    sel.classList.remove("hidden");
    sel.append(h("option", { value: "" }, t("Загрузка списка…", "Loading list…")));
    const mine = loader;
    try {
      const r = await api("loaders?loader=" + loader + "&mc=" + encodeURIComponent(mc));
      if (mine !== loader) return;
      sel.replaceChildren(h("option", { value: "" }, t("Авто (последняя)", "Auto (latest)")), ...r.versions.map(v => h("option", { value: v }, v)));
      if (loader === "forge" || loader === "neoforge") info.textContent = t("Forge и NeoForge ставятся официальным установщиком — это может занять несколько минут.", "Forge and NeoForge use the official installer — it may take a few minutes.");
    } catch (e) { sel.replaceChildren(); sel.classList.add("hidden"); info.textContent = e.message; }
  }
  body.append(box, sel, info); drawLoader();
  modal(mc, body, [
    { text: t("Отмена", "Cancel") },
    { text: onPick ? t("Скачать", "Download") : t("Выбрать", "Select"), cls: onPick ? "pri" : "", fn: async () => {
      if (onPick) return onPick(loader, lv);
      if (forBuild) return forBuild({ mc, loader, loaderVer: lv });
      await save({ selected: mc, loader, loaderVer: lv, build: "" }); renderChrome(); app.renderPage(); } },
    ...(forBuild || onPick ? [] : [{ text: t("Выбрать и скачать", "Select & download"), cls: "pri", fn: async () => {
      await save({ selected: mc, loader, loaderVer: lv, build: "" }); renderChrome();
      try { await api("install", {}); toast(t("Скачивание началось", "Download started")); } catch (e) { toast(e.message); }
      app.renderPage(); } }]),
  ]);
}

// ---- сборки ----
async function exportBuild(b) {
  try {
    const r = await fetch("/api/build/export?id=" + b.id, { headers: { "X-K": KEY } });
    if (!r.ok) throw new Error(r.statusText);
    const a = h("a", { href: URL.createObjectURL(await r.blob()), download: b.name.replace(/[^\w.\- ]/g, "_") + ".mobilix.zip" });
    document.body.append(a); a.click(); a.remove();
  } catch (e) { toast(e.message); }
}
async function createBuild() {
  if (!VERS) { try { VERS = await api("versions"); } catch (e) { toast(e.message); return; } }
  const rel = VERS.versions.filter(v => v.type === "release");
  const name = h("input", { type: "text", placeholder: t("Название сборки", "Build name"), maxlength: 32, style: "width:100%;margin-bottom:.5rem" });
  const sel = h("select", { style: "width:100%" }, rel.map(v => h("option", { value: v.id }, v.id)));
  modal(t("Новая сборка", "New build"), h("div", null, name, sel, h("p", { class: "note" }, t("Загрузчик выберете на следующем шаге.", "You pick the loader on the next step."))),
    [{ text: t("Отмена", "Cancel") }, { text: t("Далее", "Next"), cls: "pri", fn: () => installModal(sel.value, async c => {
      try { const j = await api("build/create", { name: name.value.trim(), mc: c.mc, loader: c.loader, loaderVer: c.loaderVer }); await save({ build: j.build.id }); renderChrome(); await api("install", {}); app.renderPage(); toast(t("Сборка создана, скачиваю…", "Build created, downloading…")); }
      catch (e) { toast(e.message); } }) }]);
}
function buildsTab() {
  const s = app.S.settings, root = h("div");
  root.append(h("div", { class: "tools" },
    h("button", { class: "btn pri", onclick: createBuild }, "+ " + t("Добавить сборку", "Add build")),
    h("button", { class: "btn", onclick: () => pickFile(".zip,.mrpack", async f => { try { await upload("pack", f); toast(t("Сборка импортируется…", "Importing the pack…")); } catch (e) { toast(e.message); } }) }, t("Импорт (.mrpack, CurseForge, Mobilix)", "Import (.mrpack, CurseForge, Mobilix)"))));
  if (!(s.builds || []).length) root.append(h("p", { class: "note" }, t("Сборок пока нет. У каждой сборки своя папка: моды, миры и настройки не смешиваются с обычной игрой. Карандаш открывает каталог для этой сборки; чтобы играть, выберите её внизу в списке версий на главном экране.", "No builds yet. Each build has its own folder: mods, worlds and settings stay apart from the regular game. The pencil opens the catalog for that build; to play it, pick it in the version list on the main screen.")));
  for (const b of s.builds || []) {
    const on_ = s.build === b.id;
    const setIcon = () => pickFile("image/png,image/jpeg", async f => { try { const r = await fetch("/api/build/icon?id=" + b.id, { method: "POST", headers: { "X-K": KEY }, body: f }); if (!r.ok) throw new Error(r.statusText); b.iconV = Date.now(); app.renderPage(); } catch (e) { toast(e.message); } });
    const ic = h("img", { class: "bic", src: apiUrl("build/icon?id=" + b.id, "&r=" + (b.iconV || 0)), title: t("Сменить иконку", "Change icon"), onclick: setIcon,
      onerror: () => ic.replaceWith(h("div", { class: "bic", title: t("Сменить иконку", "Change icon"), onclick: setIcon }, "▣")) });
    root.append(h("div", { class: "brow" + (on_ ? " on" : "") }, ic,
      h("div", { class: "bt", onclick: async () => { await save({ build: on_ ? "" : b.id }); renderChrome(); app.renderPage(); } }, h("b", null, (on_ ? "● " : "") + b.name), h("span", null, instTitle(b.mc, b.loader))),
      h("button", { class: "ib", title: t("Поделиться", "Share"), onclick: () => exportBuild(b) }, pixIcon("SHARE", MENU_PAL, 2)),
      h("button", { class: "ib", title: t("Каталог сборки", "Build catalog"), onclick: () => { catBuild = b.id; cs.type = "mod"; openPage("buildcat"); } }, pixIcon("PENCIL", MENU_PAL, 2)),
      h("button", { class: "ib", title: t("Копия", "Copy"), onclick: async () => { try { await api("build/dup", { id: b.id }); await refresh(); app.renderPage(); } catch (e) { toast(e.message); } } }, "⧉"),
      h("button", { class: "ib", title: t("Удалить", "Delete"), onclick: () => modal(t("Удалить сборку?", "Delete the build?"), h("p", null, "«" + b.name + "» — " + t("моды, миры и настройки сборки будут удалены.", "its mods, worlds and settings will be deleted.")), [{ text: t("Отмена", "Cancel") }, { text: t("Удалить", "Delete"), cls: "dng", fn: async () => { try { await api("build/delete", { id: b.id }); await refresh(); renderChrome(); app.renderPage(); } catch (e) { toast(e.message); } } }]) }, pixIcon("TRASH", TRASH_PAL, 2))));
  }
  return root;
}
export const catBuildId = () => catBuild;
