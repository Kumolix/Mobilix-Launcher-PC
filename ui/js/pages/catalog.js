// Каталог Modrinth / CurseForge. Переписан ради устойчивой отрисовки:
//  • один актуальный запрос (старые отменяются, ответы чужих запросов выбрасываются);
//  • порции добавляются во фрагмент, без перерисовки уже показанного;
//  • бесконечная прокрутка вместо кнопки, заглушки-«скелетоны» вместо прыжков высоты;
//  • у картинок фиксированный размер и запасной значок при ошибке.
import { app, $, h, t, api, imgUrl, save, refresh, toast, modal, row, sw, tabs, seg, plain, pickFile, upload, fmtN, on } from "../lib.js";
import { instTitle } from "../installs.js";

export const cs = { type: "mod", q: "", src: null, cats: [], strict: true, hide: false };
const PURPOSE = {
  mod: [["mobs", "Мобы", "Mobs"], ["equipment", "Оружие и броня", "Weapons & armor"], ["optimization", "Оптимизация", "Optimization"], ["magic", "Магия", "Magic"], ["technology", "Технологии", "Technology"], ["adventure", "Приключения", "Adventure"], ["worldgen", "Генерация мира", "World generation"], ["game-mechanics", "Механики", "Game mechanics"], ["food", "Еда", "Food"], ["decoration", "Декор", "Decoration"], ["storage", "Хранилища", "Storage"], ["transportation", "Транспорт", "Transport"], ["utility", "Утилиты", "Utility"], ["library", "Библиотеки", "Libraries"]],
  modpack: [["adventure", "Приключения", "Adventure"], ["combat", "Бой / PvP", "Combat / PvP"], ["magic", "Магия", "Magic"], ["technology", "Технологии", "Technology"], ["lightweight", "Лёгкие", "Lightweight"], ["optimization", "Оптимизация", "Optimization"], ["quests", "Квесты", "Quests"], ["multiplayer", "Мультиплеер", "Multiplayer"]],
  resourcepack: [["combat", "Бой", "Combat"], ["realistic", "Реализм", "Realistic"], ["cartoon", "Мультяшные", "Cartoon"], ["vanilla-like", "Как ваниль", "Vanilla-like"], ["modded", "Для модов", "Modded"], ["utility", "Утилиты", "Utility"]],
  shader: [["realistic", "Реализм", "Realistic"], ["fantasy", "Фэнтези", "Fantasy"], ["vanilla-like", "Как ваниль", "Vanilla-like"], ["potato", "Слабые ПК", "Low-end PCs"], ["cursed", "Странные", "Cursed"]],
};

// ---- наблюдение за установками из каталога (кнопки обновляются сами, даже если вкладку закрывали) ----
const watching = new Map();
let watchTimer = 0;
function watchInstall(key, btn, lbl) {
  watching.set(key, { btn, lbl });
  if (watchTimer) return;
  watchTimer = setInterval(async () => {
    const st = app.STATUS;
    for (const [k, w] of watching) {
      if (!w.btn.isConnected) continue;
      if (st.cur === k) w.btn.textContent = t("Установка", "Installing") + (st.percent >= 0 ? " " + st.percent + "%" : "…");
      else if ((st.queue || []).includes(k)) w.btn.textContent = t("В очереди", "Queued");
    }
    try {
      const r = await api("catalog/active");
      for (const [k, v] of Object.entries(r)) {
        const w = watching.get(k); if (!w || v === "busy") continue;
        watching.delete(k);
        if (v === "done") { w.btn.className = "btn ok"; w.btn.disabled = true; w.btn.textContent = "✓ " + t("Установлено", "Installed"); toast(t("Установлено", "Installed")); }
        else { w.btn.disabled = false; w.btn.textContent = w.lbl; toast(v.replace(/^error:/, "")); }
      }
    } catch (e) {}
    if (!watching.size) { clearInterval(watchTimer); watchTimer = 0; }
  }, 1000);
}

const skeletons = n => Array.from({ length: n }, () => h("div", { class: "skel" }));

export function chooseFile(x, build, o) {
  o = o || cs;
  return new Promise(async ok => {
    const list = h("div", { class: "list", style: "max-height:46vh;overflow:auto" }, h("div", { class: "empty" }, "…"));
    modal(x.title, h("div", null, h("p", { class: "note" }, t("Выберите файл для установки.", "Pick the file to install.")), list), [{ text: t("Отмена", "Cancel"), fn: () => ok("") }]);
    try {
      const r = await api("catalog/files?src=" + o.src + "&type=" + o.type + "&id=" + encodeURIComponent(x.id) + "&strict=" + (o.strict ? 1 : 0) + (build ? "&build=" + encodeURIComponent(build) : ""));
      list.replaceChildren();
      if (!r.files.length) list.append(h("div", { class: "empty" }, t("Нет подходящих файлов", "No matching files")));
      for (const f of r.files) list.append(h("div", { class: "item", style: "cursor:pointer", onclick: () => { const L = $("#modalLayer"); L.classList.add("hidden"); L.innerHTML = ""; ok(f.id); } },
        h("span", { class: "nm" }, h("b", null, f.ver || f.name), h("div", { class: "meta" }, [(f.mc || []).slice(0, 4).join(", "), (f.loaders || []).join(", ")].filter(Boolean).join(" · ")))));
    } catch (e) { list.replaceChildren(h("div", { class: "empty" }, e.message)); }
  });
}
function chooseWorld(build) {
  return new Promise(async ok => {
    let ws = [];
    try { ws = (await api("worlds" + (build ? "?build=" + encodeURIComponent(build) : ""))).worlds; } catch (e) {}
    if (!ws.length) { toast(t("В этой установке ещё нет миров", "This installation has no worlds yet")); return ok(""); }
    const sel = h("select", { style: "width:100%" }, ws.map(w => h("option", { value: w }, w)));
    modal(t("Выберите мир", "Pick a world"), h("div", null, h("p", null, t("Датапак ставится в выбранный мир.", "The datapack goes into the chosen world.")), sel),
      [{ text: t("Отмена", "Cancel"), fn: () => ok("") }, { text: t("Выбрать", "Select"), cls: "pri", fn: () => ok(sel.value) }]);
  });
}

export function catalogView(build, rerender) {
  const s = app.S.settings;
  if (!cs.src) cs.src = s.modSource === "curseforge" && app.S.cf ? "curseforge" : "modrinth";
  const types = [["mod", t("Моды", "Mods")], ["modpack", t("Сборки", "Modpacks")], ["resourcepack", t("Ресурспаки", "Resource packs")], ["shader", t("Шейдеры", "Shaders")], ["datapack", t("Датапаки", "Datapacks")], ["installed", t("Установлено", "Installed")]];
  const root = h("div"), res = h("div", { class: "results" }), sentinel = h("div", { style: "height:1px" });
  const e0 = build ? (s.builds || []).find(b => b.id === build) : null;
  const target = e0 ? e0.name : (s.selected ? instTitle(s.selected, s.loader) : t("выбранной версии", "the selected version"));
  const bq = build ? "&build=" + encodeURIComponent(build) : "";

  // --- верх: типы и фильтры ---
  const filt = h("button", { class: "btn", onclick: openFilters }, "⚙ " + t("Фильтры", "Filters"));
  const tb = tabs(types, cs.type, v => { cs.type = v; cs.cats = []; rerender(); });
  tb.append(filt);
  const q = h("input", { type: "search", placeholder: t("Поиск…", "Search…"), value: cs.q, onkeydown: e => { if (e.key === "Enter") { cs.q = q.value.trim(); run(true); } } });
  const srcBox = seg([["modrinth", "Modrinth"], ["curseforge", "CurseForge"]], cs.src, v => { cs.src = v; cs.cats = []; drawChips(); run(true); });
  const chips = h("div", { class: "chips" });
  const inst = cs.type === "installed";
  filt.classList.toggle("hidden", inst || cs.type === "modpack");
  q.classList.toggle("hidden", inst); srcBox.classList.toggle("hidden", inst);
  root.append(tb, h("div", { class: "catbody" }, chips, h("div", { class: "catmain" }, h("div", { class: "tools" }, srcBox, q), res, sentinel)));

  function openFilters() {
    let strict = cs.strict, hide = cs.hide, auto = !s.modDlManual;
    const box = h("div", { class: "frows" },
      row(t("Совместимость версий", "Version compatibility"), t("Показывать только то, что подходит для ", "Only show what fits ") + target, sw(strict, v => { strict = v; })),
      row(t("Не показывать скачанное", "Hide downloaded"), t("Уже установленное скрывается из результатов.", "Already installed items are hidden from the results."), sw(hide, v => { hide = v; })),
      row(t("Автоскачивание нужной версии", "Auto-pick the right version"), t("Выключите, чтобы перед установкой выбирать конкретный файл.", "Turn off to pick a specific file before installing."), sw(auto, v => { auto = v; })));
    modal(t("Фильтры", "Filters"), box, [{ text: t("Отмена", "Cancel") }, { text: t("Применить", "Apply"), cls: "pri", fn: async () => {
      cs.strict = strict; cs.hide = hide;
      if (auto === !!s.modDlManual) await save({ modDlManual: !auto });
      run(true);
    } }]);
  }

  // --- «Назначение» сбоку ---
  async function drawChips() {
    chips.replaceChildren();
    let list = null;
    if (cs.src === "modrinth") list = (PURPOSE[cs.type] || []).map(([id, ru, en]) => [id, t(ru, en)]);
    else if (cs.src === "curseforge" && app.S.cf) {
      const src = cs.src, ty = cs.type;
      try { const r = await api("catalog/cfcats?type=" + ty); if (src === cs.src && ty === cs.type) list = (r.cats || []).map(c => [String(c.id), c.name]); } catch (e) {}
    }
    chips.classList.toggle("hidden", !list || !list.length || inst);
    if (!list || !list.length) return;
    chips.append(h("div", { class: "chead" }, t("Назначение", "Purpose")));
    for (const [id, name] of list) {
      const b = h("button", { class: "chip" + (cs.cats.includes(id) ? " on" : ""), onclick: () => {
        cs.cats = cs.cats.includes(id) ? cs.cats.filter(x => x !== id) : [...cs.cats, id]; b.classList.toggle("on", cs.cats.includes(id)); run(true); } }, name);
      chips.append(b);
    }
  }

  // --- результаты ---
  let tok = 0, off = 0, total = 0, loading = false, ctl = null, ended = false;
  const lbl = cs.type === "modpack" ? t("Скачать сборку", "Get pack") : t("Установить", "Install");

  function card(x) {
    const btn = h("button", { class: "btn " + (x.installed ? "ok" : "pri"), disabled: x.installed || x.installing }, x.installed ? "✓ " + t("Установлено", "Installed") : x.installing ? t("Установка…", "Installing…") : lbl);
    const key = cs.src + ":" + cs.type + ":" + x.id;
    if (x.installing) watchInstall(key, btn, lbl);
    const src = cs.src, type = cs.type;
    btn.onclick = async () => {
      let world = "", fileId = "";
      if (type === "datapack") { world = await chooseWorld(build); if (!world) return; }
      if (s.modDlManual && type !== "modpack") { fileId = await chooseFile(x, build); if (!fileId) return; }
      btn.disabled = true; btn.textContent = t("Установка…", "Installing…");
      try {
        const j = await api("catalog/install", { id: x.id, type, src, world, name: x.title, icon: x.icon, build: build || "", fileId });
        if (j.pack) toast(t("Сборка в очереди — прогресс внизу, можно переходить по вкладкам", "The pack is queued — progress is at the bottom, you can browse freely"));
        watchInstall(key + (world ? ":" + world : ""), btn, lbl);
      } catch (e) { btn.disabled = false; btn.textContent = lbl; toast(e.message); }
    };
    const img = x.icon ? h("img", { src: imgUrl(x.icon), loading: "lazy", decoding: "async", alt: "", onerror: () => img.replaceWith(h("div", { class: "noimg" })) }) : h("div", { class: "noimg" });
    return h("div", { class: "cat" }, img, h("div", { class: "ti" }, h("b", null, x.title), h("span", null, x.description), h("span", null, x.author)), h("div", { class: "dl" }, fmtN(x.downloads || 0) + " " + t("скач.", "dl")), btn);
  }

  async function run(reset) {
    if (cs.type === "installed") return runInstalled();
    if (reset) { if (ctl) ctl.abort(); off = 0; total = 0; ended = false; loading = false; res.replaceChildren(...skeletons(7)); }
    else if (loading || ended) return;
    if (cs.src === "curseforge" && !app.S.cf) { res.replaceChildren(h("div", { class: "empty" }, t("CurseForge недоступен в этой сборке лаунчера.", "CurseForge is not available in this launcher build."))); return; }
    const my = ++tok; loading = true; ctl = new AbortController();
    try {
      for (let guard = 0; guard < 6; guard++) {
        const r = await api("catalog/search?src=" + cs.src + "&type=" + cs.type + "&q=" + encodeURIComponent(cs.q) + "&filter=" + (cs.strict ? 1 : 0) + (cs.cats.length ? "&cats=" + cs.cats.join(",") : "") + "&offset=" + off + bq, undefined, { signal: ctl.signal });
        if (my !== tok) return; // пока ждали, запрос сменился
        if (!off) res.replaceChildren();
        const got = r.hits || [];
        total = r.total || 0; off += got.length;
        const have = new Set((s.builds || []).map(b => b.name));
        const frag = document.createDocumentFragment();
        let shown = 0;
        for (const x of got) {
          if (cs.type === "modpack" && have.has(x.title)) x.installed = true;
          if (cs.hide && x.installed) continue;
          frag.append(card(x)); shown++;
        }
        res.append(frag);
        if (!got.length || off >= total) ended = true;
        if (shown || ended) break; // при «не показывать скачанное» догружаем, пока не появится что показать
      }
      if (!res.children.length) res.append(h("div", { class: "empty" }, t("Ничего не найдено", "Nothing found")));
    } catch (e) {
      if (e.name === "AbortError" || my !== tok) return;
      res.replaceChildren(h("div", { class: "empty" }, e.message, h("div", null, h("button", { class: "btn", style: "margin-top:.6rem", onclick: () => run(true) }, t("Повторить", "Retry")))));
      ended = true;
    } finally { if (my === tok) loading = false; }
  }

  async function runInstalled() {
    res.replaceChildren(...skeletons(2));
    const parts = [plain(row(t("Сохранить как сборку", "Save as a build"), t("Всё скачанное (моды, ресурспаки, шейдеры, настройки) копируется в новую сборку под ту же версию.", "Everything downloaded (mods, resource packs, shaders, configs) is copied into a new build for the same version."),
      h("button", { class: "btn pri", disabled: !(build || s.selected), onclick: () => {
        const nm = h("input", { type: "text", placeholder: t("Название сборки", "Build name"), maxlength: 40, style: "width:100%" });
        modal(t("Сохранить как сборку", "Save as a build"), h("div", null, h("p", null, t("Как назвать новую сборку?", "Name the new build:")), nm), [{ text: t("Отмена", "Cancel") }, { text: t("Сохранить", "Save"), cls: "pri", fn: async () => {
          try { await api("build/fromcurrent", { name: nm.value.trim(), build: build || "" }); await refresh(); toast(t("Сборка сохранена — она во вкладке «Сборки»", "Build saved — see the Builds tab")); } catch (e) { toast(e.message); } } }]);
      } }, t("Сохранить", "Save"))))];
    try {
      for (const [ty, label, acc] of [["mod", t("Моды", "Mods"), ".jar,.zip"], ["resourcepack", t("Ресурспаки", "Resource packs"), ".zip"], ["shader", t("Шейдеры", "Shaders"), ".zip"], ["datapack", t("Датапаки", "Datapacks"), ".zip"]]) {
        const r = await api("catalog/installed?type=" + ty + bq);
        parts.push(h("div", { style: "display:flex;align-items:center;justify-content:space-between" }, h("h3", { class: "sec" }, label),
          h("button", { class: "btn", onclick: async () => {
            let world = ""; if (ty === "datapack") { world = await chooseWorld(build); if (!world) return; }
            pickFile(acc, async f => { try { await upload(ty, f, (world ? "&world=" + encodeURIComponent(world) : "") + bq); toast(t("Файл добавлен", "File added")); runInstalled(); } catch (e) { toast(e.message); } });
          } }, "+ " + t("Добавить файл", "Add file"))));
        if (!r.files.length) parts.push(h("div", { class: "note" }, t("Пусто", "Empty")));
        for (const f of r.files) parts.push(h("div", { class: "cat" }, h("div", { class: "ti" }, h("b", null, f.name), h("span", null, (f.world ? f.world + " · " : "") + (f.size / 1048576).toFixed(2) + " MB")),
          h("button", { class: "btn dng", onclick: async () => { await api("catalog/remove", { type: ty, name: f.name, world: f.world, build: build || "" }); runInstalled(); } }, t("Удалить", "Remove"))));
      }
      parts.push(h("h3", { class: "sec" }, t("Миры", "Worlds")), h("button", { class: "btn", onclick: () => pickFile(".zip", async f => { try { await upload("world", f, bq); toast(t("Мир добавлен", "World added")); } catch (e) { toast(e.message); } }) }, "+ " + t("Импорт мира (zip)", "Import a world (zip)")));
      res.replaceChildren(...parts);
    } catch (e) { res.replaceChildren(h("div", { class: "empty" }, e.message)); }
  }

  // бесконечная прокрутка: следующая порция подгружается, когда до конца списка остаётся экран
  queueMicrotask(() => {
    const scroller = root.closest(".pbody");
    if (!scroller || !window.IntersectionObserver) return;
    new IntersectionObserver(es => { if (es[0].isIntersecting && !loading && !ended && off) run(false); }, { root: scroller, rootMargin: "0px 0px 600px 0px" }).observe(sentinel);
  });
  drawChips(); run(true);
  return root;
}
