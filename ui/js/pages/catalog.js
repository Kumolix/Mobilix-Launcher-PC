// Каталог Modrinth / CurseForge.
//  • у каждой выдачи свой номер и AbortController: чужие и запоздавшие ответы выбрасываются;
//  • следующая порция грузится, пока конец списка виден (а не только в момент его появления);
//  • состояние кнопок хранится по ключу проекта, а не в ссылках на элементы, и переживает перерисовку;
//  • поиск идёт по мере набора.
import { app, $, h, t, api, imgUrl, save, refresh, toast, modal, row, sw, tabs, seg, plain, pickFile, upload, fmtN } from "../lib.js";
import { instTitle } from "../installs.js";

export const cs = { type: "mod", q: "", src: null, cats: [], strict: true, hide: false };
const PURPOSE = {
  mod: [["mobs", "Мобы", "Mobs"], ["equipment", "Оружие и броня", "Weapons & armor"], ["optimization", "Оптимизация", "Optimization"], ["magic", "Магия", "Magic"], ["technology", "Технологии", "Technology"], ["adventure", "Приключения", "Adventure"], ["worldgen", "Генерация мира", "World generation"], ["game-mechanics", "Механики", "Game mechanics"], ["food", "Еда", "Food"], ["decoration", "Декор", "Decoration"], ["storage", "Хранилища", "Storage"], ["transportation", "Транспорт", "Transport"], ["utility", "Утилиты", "Utility"], ["library", "Библиотеки", "Libraries"]],
  modpack: [["adventure", "Приключения", "Adventure"], ["combat", "Бой / PvP", "Combat / PvP"], ["magic", "Магия", "Magic"], ["technology", "Технологии", "Technology"], ["lightweight", "Лёгкие", "Lightweight"], ["optimization", "Оптимизация", "Optimization"], ["quests", "Квесты", "Quests"], ["multiplayer", "Мультиплеер", "Multiplayer"]],
  resourcepack: [["combat", "Бой", "Combat"], ["realistic", "Реализм", "Realistic"], ["cartoon", "Мультяшные", "Cartoon"], ["vanilla-like", "Как ваниль", "Vanilla-like"], ["modded", "Для модов", "Modded"], ["utility", "Утилиты", "Utility"]],
  shader: [["realistic", "Реализм", "Realistic"], ["fantasy", "Фэнтези", "Fantasy"], ["vanilla-like", "Как ваниль", "Vanilla-like"], ["potato", "Слабые ПК", "Low-end PCs"], ["cursed", "Странные", "Cursed"]],
};

// ---- установки: ключ проекта -> "busy" | "done"; кнопки с data-mr обновляются по ключу ----
const jobs = new Map();
let jobTimer = 0;
const actLabel = type => type === "modpack" ? t("Скачать сборку", "Get pack") : t("Установить", "Install");

function paint(btn, state) {
  const st = app.STATUS || {}, key = btn.dataset.mr;
  btn.className = "btn " + (state === "done" ? "ok" : "pri");
  btn.disabled = !!state;
  btn.textContent = state === "done" ? "✓ " + t("Установлено", "Installed")
    : state !== "busy" ? actLabel(btn.dataset.type)
    : st.cur === key && st.percent >= 0 ? t("Установка", "Installing") + " " + st.percent + "%"
    : (st.queue || []).includes(key) ? t("В очереди", "Queued") : t("Установка…", "Installing…");
}
const paintAll = key => { for (const b of document.querySelectorAll("[data-mr]")) if (b.dataset.mr === key) paint(b, jobs.get(key)); };

function follow(key) {
  jobs.set(key, "busy"); paintAll(key);
  if (jobTimer) return;
  const tick = async () => {
    let r = null;
    try { r = await api("catalog/active"); } catch (e) {}
    for (const [k, v] of jobs) {
      if (v !== "busy") continue;
      const got = r && (r[k] || "lost"); // lost: лаунчер перезапускали
      if (got && got !== "busy") {
        if (got === "done" || got.startsWith("warn:")) { jobs.set(k, "done"); toast(got === "done" ? t("Установлено", "Installed") : got.slice(5)); }
        else { jobs.delete(k); if (got !== "lost") toast(got.replace(/^error:/, "")); }
      }
      paintAll(k);
    }
    jobTimer = [...jobs.values()].includes("busy") ? setTimeout(tick, 800) : 0;
  };
  jobTimer = setTimeout(tick, 400);
}

const skeletons = n => Array.from({ length: n }, () => h("div", { class: "skel" }));
const closeModal = () => { const L = $("#modalLayer"); L.classList.add("hidden"); L.innerHTML = ""; };

export function chooseFile(x, build, o) {
  o = o || cs;
  const { src, type, strict } = o;
  return new Promise(ok => {
    const list = h("div", { class: "list", style: "max-height:46vh;overflow:auto" }, h("div", { class: "empty" }, "…"));
    let done = false;
    const finish = v => { if (done) return; done = true; watch.disconnect(); ok(v); };
    modal(x.title, h("div", null, h("p", { class: "note" }, t("Выберите файл для установки.", "Pick the file to install.")), list), [{ text: t("Отмена", "Cancel") }]);
    // окно закрыли любым способом (кнопка, щелчок мимо, другое окно) — это отмена
    const watch = new MutationObserver(() => { if (!list.isConnected) finish(""); });
    watch.observe($("#modalLayer"), { childList: true, subtree: true });
    api("catalog/files?src=" + src + "&type=" + type + "&id=" + encodeURIComponent(x.id) + "&strict=" + (strict ? 1 : 0) + (build ? "&build=" + encodeURIComponent(build) : "")).then(r => {
      if (done) return;
      list.replaceChildren();
      if (!r.files.length) list.append(h("div", { class: "empty" }, t("Нет подходящих файлов", "No matching files")));
      for (const f of r.files) list.append(h("div", { class: "item", style: "cursor:pointer", onclick: () => { finish(f.id); closeModal(); } },
        h("span", { class: "nm" }, h("b", null, (f.ver || f.name) + (f.kind && f.kind !== "release" ? " · " + f.kind : "")),
          h("div", { class: "meta" }, [(f.mc || []).slice(0, 4).join(", "), (f.loaders || []).join(", ")].filter(Boolean).join(" · ")))));
    }).catch(e => { if (!done) list.replaceChildren(h("div", { class: "empty" }, e.message)); });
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

// ---- дерево зависимостей ----
// back — куда вернуться из окна (например, к карточке проекта из бегущей строки)
export function showDeps(x, rootType, build, back) {
  const bq = build ? "&build=" + encodeURIComponent(build) : "";
  const load = (id, type, ver) => api("catalog/deps?id=" + encodeURIComponent(id) + "&type=" + type + (ver ? "&version=" + encodeURIComponent(ver) : "") + bq);
  const REL = { required: t("обязательно", "required"), optional: t("по желанию", "optional"), incompatible: t("несовместимо", "incompatible") };
  const tree = h("div", { class: "deptree" }, h("div", { class: "empty" }, "…"));
  const head = h("p", { class: "note" });

  async function download(n, btn) {
    btn.disabled = true; btn.textContent = t("Установка…", "Installing…");
    try {
      await api("catalog/install", { id: n.id, type: n.type, src: "modrinth", world: "", name: n.title, icon: n.icon, build: build || "", fileId: n.version });
      const key = "modrinth:" + n.type + ":" + n.id;
      for (;;) {
        await new Promise(ok => setTimeout(ok, 600));
        const v = (await api("catalog/active"))[key] || "lost";
        if (v === "busy") continue;
        if (v === "done" || v.startsWith("warn:")) { for (const b of tree.querySelectorAll("[data-dep]")) if (b.dataset.dep === n.id + ":" + n.version) { b.className = "btn ok"; b.disabled = true; b.textContent = "✓ " + t("Установлено", "Installed"); } if (v !== "done") toast(v.slice(5)); return; }
        throw new Error(v === "lost" ? t("Установка прервана", "Install interrupted") : v.replace(/^error:/, ""));
      }
    } catch (e) { btn.disabled = false; btn.textContent = t("Скачать", "Download"); toast(e.message); }
  }

  function node(n, above) {
    const kids = h("div", { class: "depkids hidden" });
    let loaded = false;
    const loop = above.includes(n.id);
    const can = !loop && n.rel !== "incompatible" && n.state !== "none" && n.state !== "noloader";
    const caret = h("button", { class: "depcaret", disabled: !can }, can ? "▸" : "·");
    caret.onclick = async () => {
      const closed = kids.classList.toggle("hidden");
      caret.textContent = closed ? "▸" : "▾";
      if (closed || loaded) return;
      loaded = true;
      kids.replaceChildren(h("div", { class: "empty" }, "…"));
      try {
        const r = await load(n.id, n.type, n.version);
        kids.replaceChildren(...(r.deps.length ? r.deps.map(d => node(d, [...above, n.id])) : [h("div", { class: "empty" }, t("Больше ничего не нужно", "Nothing else is needed"))]));
      } catch (e) { loaded = false; kids.replaceChildren(h("div", { class: "empty" }, e.message)); }
    };
    let act = null;
    if (n.rel === "incompatible") act = n.state === "installed" ? h("span", { class: "depbad" }, t("стоит у вас!", "installed!")) : null;
    else if (n.state === "installed") act = h("button", { class: "btn ok", disabled: true }, "✓ " + t("Установлено", "Installed"));
    else if (n.state === "none") act = h("span", { class: "depbad" }, t("нет версии под игру", "no build for this game"));
    else if (n.state === "noloader") act = h("span", { class: "depbad" }, t("нужен Fabric, Forge или NeoForge", "needs Fabric, Forge or NeoForge"));
    else { act = h("button", { class: "btn pri", "data-dep": n.id + ":" + n.version, onclick: () => download(n, act) }, n.state === "other" ? t("Заменить на эту", "Switch to this") : t("Скачать", "Download")); }
    const sub = [REL[n.rel], n.ver && (n.pinned ? t("нужна версия ", "needs version ") : t("подойдёт ", "fits: ")) + n.ver, n.state === "other" && t("сейчас стоит другая", "another one is installed"), loop && t("уже есть выше", "listed above"), n.note].filter(Boolean).join(" · ");
    return h("div", null, h("div", { class: "deprow " + n.rel }, caret,
      n.icon ? h("img", { src: imgUrl(n.icon), alt: "", loading: "lazy" }) : h("div", { class: "noimg" }),
      h("div", { class: "ti" }, h("b", null, n.title), h("span", null, sub)), act), kids);
  }

  modal(t("Зависимости: ", "Dependencies: ") + x.title, h("div", null, head, tree), [back ? { text: t("Назад", "Back"), fn: back } : { text: t("Закрыть", "Close") }]);
  if (back) $("#modalLayer").onclick = e => { if (e.target === e.currentTarget) { closeModal(); back(); } };
  load(x.id, rootType, "").then(r => {
    head.textContent = t("Версия ", "Version ") + r.ver + " · Minecraft " + r.mc + (r.loader && r.loader !== "vanilla" ? " · " + r.loader : "");
    tree.replaceChildren(...(r.deps.length ? r.deps.map(d => node(d, [x.id])) : [h("div", { class: "empty" }, t("Зависимостей нет", "No dependencies"))]));
  }).catch(e => tree.replaceChildren(h("div", { class: "empty" }, e.message)));
}

export function catalogView(build, rerender) {
  const s = app.S.settings;
  if (!cs.src) cs.src = s.modSource === "curseforge" && app.S.cf ? "curseforge" : "modrinth";
  const types = [["mod", t("Моды", "Mods")], ["modpack", t("Сборки", "Modpacks")], ["resourcepack", t("Ресурспаки", "Resource packs")], ["shader", t("Шейдеры", "Shaders")], ["datapack", t("Датапаки", "Datapacks")], ["installed", t("Установлено", "Installed")]];
  const root = h("div"), res = h("div", { class: "results" }), more = h("div", { class: "more" });
  const e0 = build ? (s.builds || []).find(b => b.id === build) : null;
  const target = e0 ? e0.name : (s.selected ? instTitle(s.selected, s.loader) : t("выбранной версии", "the selected version"));
  const bq = build ? "&build=" + encodeURIComponent(build) : "";
  const inst = cs.type === "installed";
  let tok = 0, off = 0, loading = false, ctl = null, ended = false, typing = 0;
  const seen = new Set();

  // --- верх: типы и фильтры ---
  const filt = h("button", { class: "btn", onclick: openFilters }, "⚙ " + t("Фильтры", "Filters"));
  const tb = tabs(types, cs.type, v => { if (ctl) ctl.abort(); tok++; cs.type = v; cs.cats = []; rerender(); });
  tb.append(filt);
  const q = h("input", { type: "search", placeholder: t("Поиск…", "Search…"), value: cs.q,
    oninput: () => { clearTimeout(typing); typing = setTimeout(search, 350); },
    onkeydown: e => { if (e.key === "Enter") search(); } });
  function search() { clearTimeout(typing); const v = q.value.trim(); if (v !== cs.q && root.isConnected) { cs.q = v; reload(); } }
  const srcBox = seg([["modrinth", "Modrinth"], ["curseforge", "CurseForge"]], cs.src, v => { cs.src = v; cs.cats = []; drawChips(); reload(); });
  const chips = h("div", { class: "chips" });
  filt.classList.toggle("hidden", inst || cs.type === "modpack");
  q.classList.toggle("hidden", inst); srcBox.classList.toggle("hidden", inst);
  root.append(tb, h("div", { class: "catbody" }, chips, h("div", { class: "catmain" }, h("div", { class: "tools" }, srcBox, q), res, more)));

  function openFilters() {
    let strict = cs.strict, hide = cs.hide, auto = !s.modDlManual;
    const box = h("div", { class: "frows" },
      row(t("Совместимость версий", "Version compatibility"), t("Показывать только то, что подходит для ", "Only show what fits ") + target, sw(strict, v => { strict = v; })),
      row(t("Не показывать скачанное", "Hide downloaded"), t("Уже установленное скрывается из результатов.", "Already installed items are hidden from the results."), sw(hide, v => { hide = v; })),
      row(t("Автоскачивание нужной версии", "Auto-pick the right version"), t("Выключите, чтобы перед установкой выбирать конкретный файл.", "Turn off to pick a specific file before installing."), sw(auto, v => { auto = v; })));
    modal(t("Фильтры", "Filters"), box, [{ text: t("Отмена", "Cancel") }, { text: t("Применить", "Apply"), cls: "pri", fn: async () => {
      cs.strict = strict; cs.hide = hide;
      if (auto === !!s.modDlManual) await save({ modDlManual: !auto });
      reload();
    } }]);
  }

  // --- «Назначение» сбоку ---
  let chipsTok = 0;
  async function drawChips() {
    const my = ++chipsTok;
    chips.replaceChildren();
    let list = null;
    if (cs.src === "modrinth") list = (PURPOSE[cs.type] || []).map(([id, ru, en]) => [id, t(ru, en)]);
    else if (cs.src === "curseforge" && app.S.cf) {
      const src = cs.src, ty = cs.type;
      try { const r = await api("catalog/cfcats?type=" + ty); if (src === cs.src && ty === cs.type) list = (r.cats || []).map(c => [String(c.id), c.name]); } catch (e) {}
    }
    if (my !== chipsTok) return;
    chips.classList.toggle("hidden", !list || !list.length || inst);
    if (!list || !list.length) return;
    chips.append(h("div", { class: "chead" }, t("Назначение", "Purpose")));
    for (const [id, name] of list) {
      const b = h("button", { class: "chip" + (cs.cats.includes(id) ? " on" : ""), onclick: () => {
        cs.cats = cs.cats.includes(id) ? cs.cats.filter(x => x !== id) : [...cs.cats, id]; b.classList.toggle("on", cs.cats.includes(id)); reload(); } }, name);
      chips.append(b);
    }
  }

  // --- результаты ---
  function card(x, src, type) {
    const key = src + ":" + type + ":" + x.id;
    const btn = h("button", { "data-mr": key, "data-type": type });
    if (x.installing) follow(key);
    if (x.installed) jobs.delete(key); else if (jobs.get(key) === "done") jobs.delete(key); // сервер знает точнее
    paint(btn, x.installed ? "done" : jobs.get(key));
    btn.onclick = async () => {
      let world = "", fileId = "";
      if (type === "datapack") { world = await chooseWorld(build); if (!world) return; }
      if (app.S.settings.modDlManual && type !== "modpack") { fileId = await chooseFile(x, build, { src, type, strict: cs.strict }); if (!fileId) return; }
      jobs.set(key, "busy"); paintAll(key);
      try {
        const j = await api("catalog/install", { id: x.id, type, src, world, name: x.title, icon: x.icon, build: build || "", fileId });
        if (j.pack) toast(t("Сборка в очереди — прогресс внизу, можно переходить по вкладкам", "The pack is queued — progress is at the bottom, you can browse freely"));
        if (world) followWorld(key, world); else follow(key);
      } catch (e) { jobs.delete(key); paintAll(key); toast(e.message); }
    };
    const noimg = () => h("div", { class: "noimg" });
    const img = x.icon ? h("img", { src: imgUrl(x.icon), loading: "lazy", decoding: "async", width: 52, height: 52, alt: "", onerror: () => img.replaceWith(noimg()) }) : noimg();
    return h("div", { class: "cat" }, img, h("div", { class: "ti" }, h("b", null, x.title), h("span", null, x.description), h("span", null, x.author)), h("div", { class: "dl" }, fmtN(x.downloads || 0) + " " + t("скач.", "dl")),
      src === "modrinth" && type !== "modpack" ? h("button", { class: "btn depbtn", title: t("Зависимости", "Dependencies"), onclick: () => showDeps(x, type, build) }, "⑂") : null, btn);
  }

  // датапак ставится в мир: задача на сервере называется с именем мира, кнопка — без него
  async function followWorld(key, world) {
    const full = key + ":" + world;
    for (;;) {
      await new Promise(ok => setTimeout(ok, 700));
      let v;
      try { v = (await api("catalog/active"))[full] || "lost"; } catch (e) { continue; }
      if (v === "busy") continue;
      jobs.delete(key); paintAll(key);
      if (v !== "lost") toast(v === "done" ? t("Установлено", "Installed") : v.replace(/^(error|warn):/, ""));
      return;
    }
  }

  function reload() {
    if (ctl) ctl.abort();
    tok++; off = 0; ended = false; loading = false; seen.clear(); more.replaceChildren();
    if (cs.type === "installed") return runInstalled();
    res.replaceChildren(...skeletons(7));
    load();
  }

  const nearEnd = () => { const sc = root.closest(".pbody"); return !!sc && more.getBoundingClientRect().top < sc.getBoundingClientRect().bottom + 600; };

  async function load() {
    if (loading || ended || cs.type === "installed") return;
    if (cs.src === "curseforge" && !app.S.cf) { ended = true; res.replaceChildren(h("div", { class: "empty" }, t("CurseForge недоступен в этой сборке лаунчера.", "CurseForge is not available in this launcher build."))); return; }
    const my = tok, src = cs.src, type = cs.type, first = !off;
    loading = true; ctl = new AbortController();
    if (!first) more.replaceChildren(h("div", { class: "skel" }));
    try {
      const r = await api("catalog/search?src=" + src + "&type=" + type + "&q=" + encodeURIComponent(cs.q) + "&filter=" + (cs.strict ? 1 : 0) + (cs.cats.length ? "&cats=" + cs.cats.join(",") : "") + "&offset=" + off + bq, undefined, { signal: ctl.signal });
      if (my !== tok) return;
      if (first) res.replaceChildren();
      more.replaceChildren();
      const have = new Set((app.S.settings.builds || []).map(b => b.name));
      const frag = document.createDocumentFragment();
      for (const x of r.hits || []) {
        if (seen.has(x.id)) continue; // выдача сдвигается между страницами
        seen.add(x.id);
        if (type === "modpack" && have.has(x.title)) x.installed = true;
        if (!(cs.hide && x.installed)) frag.append(card(x, src, type));
      }
      res.append(frag);
      ended = !(r.next > off) || r.next >= (r.total || 0);
      off = r.next || off;
      if (ended && !res.children.length) res.append(h("div", { class: "empty" }, t("Ничего не найдено", "Nothing found")));
    } catch (e) {
      if (my !== tok || e.name === "AbortError") return;
      if (first) res.replaceChildren();
      ended = true; // дальше только по кнопке, без бесконечных повторов
      more.replaceChildren(h("div", { class: "empty" }, e.message, h("div", null, h("button", { class: "btn", style: "margin-top:.6rem", onclick: () => { ended = false; more.replaceChildren(); if (first) reload(); else load(); } }, t("Повторить", "Retry")))));
    } finally { if (my === tok) loading = false; }
    if (my === tok && !ended && root.isConnected && nearEnd()) load();
  }

  async function runInstalled() {
    const my = ++tok;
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
      if (my === tok) res.replaceChildren(...parts);
    } catch (e) { if (my === tok) res.replaceChildren(h("div", { class: "empty" }, e.message)); }
  }

  queueMicrotask(() => {
    const sc = root.closest(".pbody");
    if (sc) {
      const onScroll = () => { if (!root.isConnected) sc.removeEventListener("scroll", onScroll); else if (off && nearEnd()) load(); };
      sc.addEventListener("scroll", onScroll, { passive: true });
    }
  });
  drawChips(); reload();
  return root;
}
