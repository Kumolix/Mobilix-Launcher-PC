// Страница «Настройки» и редактор своей темы.
import { app, h, t, api, save, toast, modal, row, sw, seg, tabs, plain, select, emit } from "../lib.js";
import { registerPage, resetMenus, confirmWipe } from "../shell.js";
import { PAL, BASE, mix, themeFrom, curCustom, applyTheme, setVars } from "../theme.js";
import { applyUpdate } from "../home.js";

let setTab = "launcher";

registerPage("settings", ["Настройки", "Settings"], () => {
  const s = app.S.settings;
  const T = [["launcher", t("Лаунчер", "Launcher")], ["game", t("Игра", "Game")], ["memory", t("Память и Java", "Memory & Java")], ["gfx", t("Графика", "Graphics")], ["net", t("Загрузка", "Network")], ["upd", t("Обновления", "Updates")], ["special", t("Специальное", "Special")]];
  const out = [tabs(T, setTab, v => { setTab = v; app.renderPage(true); })];
  out[0].classList.add("center");
  const apply = async patch => { await save(patch); applyTheme(); };
  if (setTab === "launcher") out.push(launcherTab(s, apply));
  if (setTab === "game") out.push(plain(
    row(t("Полный экран", "Fullscreen"), null, sw(s.fullscreen, v => save({ fullscreen: v }))),
    row(t("Отдельная папка для каждой установки", "Separate folder per installation"), t("Моды и миры не смешиваются между версиями и загрузчиками.", "Mods and worlds stay separate between versions and loaders."), sw(s.isolate, v => save({ isolate: v }))),
    row("Corelix", t("Оптимизирующее ядро. Работает на чистой Vanilla для версий, у которых есть бандл (без загрузчика).", "Optimising core. Works on plain Vanilla for versions that have a bundle (no loader)."), sw(s.corelix, async v => { await save({ corelix: v }); emit("state"); })),
    row(t("Резервные копии миров", "World backups"), t("После закрытия игры сохраняются изменённые миры (последние 3).", "Changed worlds are saved after the game closes (last 3)."), sw(s.worldBackup, v => save({ worldBackup: v })), h("button", { class: "btn", onclick: backupsModal }, t("Копии…", "Backups…"))),
    row(t("Закрывать лаунчер после запуска", "Close launcher after start"), null, sw(s.closeOnPlay, v => save({ closeOnPlay: v })))));
  if (setTab === "memory") out.push(memoryTab(s));
  if (setTab === "gfx") {
    const PR = [[0, t("Не менять", "Keep")], [1, t("Минимальные", "Minimal")], [2, t("Низкие", "Low")], [3, t("Средние", "Medium")], [4, t("Высокие", "High")]];
    out.push(plain(
      row(t("Быстрые настройки", "Quick settings"), t("Один раз записываются в options.txt выбранной установки. Рендереры не затрагиваются.", "Written once to options.txt of the selected installation. Renderers are untouched."),
        select(PR, s.preset, v => save({ preset: +v, presetStamp: (app.S.settings.presetStamp || 0) + 1 }), "11rem")),
      row(t("Лимит FPS", "FPS limit"), t("0 — не менять", "0 — keep"), select([[0, "—"], [30, "30"], [60, "60"], [120, "120"], [144, "144"], [240, "240"]], s.maxFps, v => save({ maxFps: +v }), "7rem")),
      row(t("Мипмапы", "Mipmap levels"), null, select([[-1, "—"], [0, "0"], [1, "1"], [2, "2"], [3, "3"], [4, "4"]], s.mip, v => save({ mip: +v }), "7rem"))));
  }
  if (setTab === "net") out.push(netTab(s));
  if (setTab === "upd") out.push(plain(
    row(t("Обновления лаунчера", "Launcher updates"), app.S.update ? t("Доступна версия ", "Version available: ") + app.S.update : t("Установлена последняя версия", "You have the latest version"),
      seg([[0, t("Выкл", "Off")], [1, t("Сообщать", "Notify")]], s.updMode, v => save({ updMode: +v })),
      app.S.update ? h("button", { class: "btn pri", onclick: applyUpdate }, t("Обновить", "Update")) : null)));
  if (setTab === "special") out.push(plain(
    row(t("Папка игры", "Game folder"), null, h("button", { class: "btn", onclick: () => api("openfolder?which=game", {}) }, t("Открыть", "Open"))),
    row(t("Папка лаунчера", "Launcher folder"), app.S.dataDir, h("button", { class: "btn", onclick: () => api("openfolder?which=data", {}) }, t("Открыть", "Open"))),
    row(t("Скачанные файлы", "Downloaded files"), null, h("button", { class: "btn dng", onclick: confirmWipe }, t("Удалить скачанное", "Delete downloads")))));
  return out;
});

function launcherTab(s, apply) {
  const thumbs = h("div", { class: "themes" });
  const mk = (label, colors, on, fn) => h("div", { class: "tcard" + (on ? " on" : ""), onclick: fn }, h("i", { style: `background:linear-gradient(90deg,${colors.bg} 0 45%,${colors.accent} 45% 70%,${colors.chip} 70%)` }), label);
  for (const [st, li, lbl] of [["new", false, t("Графит", "Graphite")], ["new", true, t("Графит светл.", "Graphite light")], ["old", false, t("Классика", "Classic")], ["old", true, t("Классика светл.", "Classic light")]]) {
    const p = PAL[st + "-" + (li ? "light" : "dark")];
    thumbs.append(mk(lbl, p, s.cSel < 0 && s.style === st && s.light === li, async () => { await apply({ style: st, light: li, cSel: -1 }); app.renderPage(); }));
  }
  (s.cThemes || []).forEach((ct, i) => thumbs.append(mk(ct.name || t("Своя ", "Custom ") + (i + 1), themeFrom(ct.colors), s.cSel === i, async () => { await apply({ cSel: i }); app.renderPage(); })));
  return plain(
    row(t("Тема", "Theme"), t("Свои темы — до 4. Нажмите «Создать», чтобы выбрать шесть базовых цветов.", "Up to 4 custom themes. Press “Create” to pick six base colors."), h("div")),
    thumbs,
    h("div", { class: "tools", style: "margin-top:.6rem" },
      h("button", { class: "btn pri", disabled: (s.cThemes || []).length >= 4, onclick: () => themeEditor(-1) }, t("Создать тему", "Create theme")),
      curCustom() ? h("button", { class: "btn", onclick: () => themeEditor(s.cSel) }, t("Изменить", "Edit")) : null,
      curCustom() ? h("button", { class: "btn dng", onclick: async () => { await apply({ cThemes: s.cThemes.filter((_, i) => i !== s.cSel), cSel: -1 }); app.renderPage(); } }, t("Удалить", "Delete")) : null),
    row(t("Меню", "Menu"), t("Боковое — панель иконок слева, раскрывается при наведении. Нижнее — панель по центру внизу.", "Side — an icon rail on the left that expands on hover. Bottom — a dock in the centre."),
      seg([["bottom", t("Нижнее", "Bottom")], ["side", t("Боковое", "Side")]], s.menuType, async v => { await save({ menuType: v }); resetMenus(); app.renderPage(); })),
    row(t("Лаунчер на весь экран", "Launcher fullscreen"), t("Также переключается клавишей F11.", "Also toggled with F11."), h("button", { class: "btn", onclick: () => api("window/fullscreen", {}).catch(() => {}) }, t("Переключить", "Toggle"))),
    row(t("Размер интерфейса", "Interface size"), t("Крупнее — удобнее читать, мельче — больше помещается (например, модов в каталоге).", "Larger is easier to read, smaller fits more (e.g. mods in the catalog)."),
      seg([[80, "80%"], [90, "90%"], [100, "100%"], [115, "115%"], [130, "130%"], [150, "150%"]], s.uiScale || 100, async v => { await apply({ uiScale: +v }); Skin3D.fit(); })),
    row(t("Стиль интерфейса", "Interface style"), t("Минимал — плоский, без эффектов. Стекло — матовые полупрозрачные панели с размытием.", "Minimal — flat, no effects. Glass — frosted translucent panels with blur."),
      seg([["", t("Классика", "Classic")], ["min", t("Минимал", "Minimal")], ["glass", t("Стекло", "Glass")]], s.look || "", async v => { await apply({ look: v }); app.renderPage(); })),
    s.look === "glass" ? row(t("Задний фон текста", "Text backdrop"), t("Подложка под надписями вкладок (Версии, Каталог, Сборки), чтобы они читались на стекле.", "A backing behind the tab labels so they stay readable on glass."), sw(s.textBg !== false, v => apply({ textBg: v }))) : null,
    row(t("Анимированный фон", "Animated background"), null, sw(s.aurora, v => apply({ aurora: v }))),
    row(t("Язык", "Language"), null, seg([["ru", "Русский"], ["en", "English"]], s.lang, async v => { await save({ lang: v }); emit("lang"); emit("state"); })));
}

function memoryTab(s) {
  const maxMb = Math.max(2048, Math.min(32768, (app.S.ramMb || 16384) - 1024));
  const fmt = v => (v / 1024).toFixed(1) + " " + t("ГБ", "GB");
  const lbl = h("span", { style: "min-width:4rem;text-align:right" }, fmt(s.ramMb));
  const ram = h("input", { type: "range", min: 1024, max: maxMb, step: 256, value: Math.min(s.ramMb, maxMb), disabled: s.memAuto, oninput: () => { lbl.textContent = fmt(+ram.value); }, onchange: () => save({ ramMb: +ram.value }) });
  const java = h("input", { type: "text", value: s.javaPath, placeholder: t("авто", "auto"), spellcheck: "false", style: "width:19rem", onchange: () => save({ javaPath: java.value.trim() }) });
  const jvm = h("input", { type: "text", value: s.jvmArgs, placeholder: "-XX:+UseZGC", spellcheck: "false", style: "width:19rem", onchange: () => save({ jvmArgs: jvm.value }) });
  return plain(
    row(t("Память автоматически", "Automatic memory"), t("Половина оперативной памяти, от 2 до 8 ГБ.", "Half of your RAM, between 2 and 8 GB."), sw(s.memAuto, async v => { await save({ memAuto: v }); app.renderPage(); })),
    row(t("Память игры", "Game memory"), t("Не ставьте больше половины оперативной памяти.", "Don't use more than half of your RAM."), ram, lbl),
    row(t("Сборщик мусора", "Garbage collector"), null, select([["", "G1 (" + t("по умолчанию", "default") + ")"], ["parallel", "Parallel"], ["serial", "Serial"], ["zgc", "ZGC"]], s.gc || "", v => save({ gc: v }))),
    row(t("Путь к Java", "Java path"), t("Пусто — подходящая Java найдётся или скачается сама.", "Empty — a suitable Java is found or downloaded automatically."), java),
    row(t("Аргументы JVM", "JVM arguments"), null, jvm));
}

function netTab(s) {
  const mirror = h("input", { type: "text", value: s.mirrorApi, spellcheck: "false", style: "width:19rem", onchange: () => save({ mirrorApi: mirror.value.trim() }) });
  const thr = h("input", { type: "range", min: 1, max: 16, step: 1, value: s.threads, onchange: () => save({ threads: +thr.value }) });
  return plain(
    row(t("Зеркала загрузки", "Download mirrors"), t("Если основной сервер недоступен, файлы качаются через зеркала (BMCLAPI).", "If the main server is unreachable, files are fetched through mirrors (BMCLAPI)."), sw(s.mirrors, v => save({ mirrors: v }))),
    row(t("Зеркало API Modrinth", "Modrinth API mirror"), t("Запасной адрес: используется, когда официальный Modrinth отвечает медленно или недоступен.", "Fallback address, used when official Modrinth is slow or unreachable."),
      mirror, h("button", { class: "btn", onclick: async e => {
        const b = e.target; b.disabled = true; b.textContent = "…";
        try { const r = await api("modrinth/check", {}); toast(r.map(x => (x.ok ? "✓ " : "✗ ") + x.url.replace("https://", "") + (x.ok ? " " + x.ms + " " + t("мс", "ms") : " — " + x.err)).join("\n")); } catch (er) { toast(er.message); }
        b.disabled = false; b.textContent = t("Проверить", "Check");
      } }, t("Проверить", "Check"))),
    row(t("Источник каталога", "Catalog source"), app.S.cf ? null : t("CurseForge недоступен в этой сборке.", "CurseForge is not available in this build."), seg([["modrinth", "Modrinth"], ["curseforge", "CurseForge"]], s.modSource, v => save({ modSource: v }))),
    row(t("Потоки загрузки", "Download threads"), null, thr));
}

async function backupsModal() {
  let list = [];
  try { list = (await api("backups")).backups; } catch (e) { toast(e.message); return; }
  const body = h("div", { style: "max-height:20rem;overflow:auto" });
  if (!list.length) body.append(h("p", null, t("Копий пока нет.", "No backups yet.")));
  for (const b of list) {
    body.append(h("div", { class: "note", style: "margin-top:.6rem" }, b.time + " · " + (b.size / 1048576).toFixed(1) + " MB"));
    for (const w of b.worlds) body.append(h("div", { class: "row", style: "padding:.4rem 0" }, h("div", { class: "l" }, h("b", null, w)),
      h("button", { class: "btn", onclick: async () => { try { await api("backups/restore", { key: b.key, file: b.file, world: w }); toast(t("Мир восстановлен", "World restored")); } catch (e) { toast(e.message); } } }, t("Восстановить", "Restore"))));
  }
  modal(t("Копии миров", "World backups"), body, [{ text: t("Закрыть", "Close") }]);
}

// ---- редактор своей темы: 6 базовых цветов и цветовое колесо ----
const hsv2hex = (H, Sa, V) => {
  const f = n => { const k = (n + H / 60) % 6; return V - V * Sa * Math.max(0, Math.min(k, 4 - k, 1)); };
  return "#" + [f(5), f(3), f(1)].map(x => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
};
function hex2hsv(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let H = 0;
  if (d) H = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [H * 60, mx ? d / mx : 0, mx];
}
function colorWheel(hex, onChange) {
  const SZ = 170, R = SZ / 2, c = h("canvas", { width: SZ, height: SZ }), ctx = c.getContext("2d");
  let [H, Sa, V] = hex2hsv(hex);
  const vr = h("input", { type: "range", min: 0, max: 100, value: Math.round(V * 100), style: "width:170px;margin-top:.5rem" });
  function draw() {
    const im = ctx.createImageData(SZ, SZ);
    for (let y = 0; y < SZ; y++) for (let x = 0; x < SZ; x++) {
      const dx = x - R, dy = y - R, r = Math.hypot(dx, dy), i = (y * SZ + x) * 4;
      if (r > R) continue;
      const col = hsv2hex((Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360, r / R, V);
      im.data[i] = parseInt(col.slice(1, 3), 16); im.data[i + 1] = parseInt(col.slice(3, 5), 16); im.data[i + 2] = parseInt(col.slice(5, 7), 16); im.data[i + 3] = 255;
    }
    ctx.putImageData(im, 0, 0);
    const a = H * Math.PI / 180, px = R + Math.cos(a) * Sa * R, py = R + Math.sin(a) * Sa * R;
    ctx.beginPath(); ctx.arc(px, py, 6, 0, 7); ctx.lineWidth = 2; ctx.strokeStyle = "#fff"; ctx.stroke();
    ctx.beginPath(); ctx.arc(px, py, 7.5, 0, 7); ctx.lineWidth = 1; ctx.strokeStyle = "#000"; ctx.stroke();
  }
  const emitC = () => onChange(hsv2hex(H, Sa, V));
  const pick = e => { const b = c.getBoundingClientRect(), dx = e.clientX - b.left - R, dy = e.clientY - b.top - R; H = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360; Sa = Math.min(1, Math.hypot(dx, dy) / R); draw(); emitC(); };
  let down = false;
  c.addEventListener("pointerdown", e => { down = true; c.setPointerCapture(e.pointerId); pick(e); });
  c.addEventListener("pointermove", e => { if (down) pick(e); });
  c.addEventListener("pointerup", () => { down = false; });
  vr.oninput = () => { V = vr.value / 100; draw(); emitC(); };
  draw();
  return { el: h("div", { style: "display:flex;flex-direction:column;align-items:center" }, c, vr), set(x) { [H, Sa, V] = hex2hsv(x); vr.value = Math.round(V * 100); draw(); } };
}

function themeEditor(idx) {
  const s = app.S.settings, ex = idx >= 0 ? s.cThemes[idx] : null;
  const cols = { ...(ex ? ex.colors : PAL[s.light ? "new-light" : "new-dark"]) };
  for (const k of Object.keys(cols)) if (!BASE.find(b => b[0] === k)) delete cols[k];
  let cur = "accent";
  const name = h("input", { type: "text", value: ex ? ex.name : "", placeholder: t("Название", "Name"), maxlength: 20, style: "width:100%" });
  const grid = h("div", { class: "swatches" });
  const wheel = colorWheel(cols[cur], v => { cols[cur] = v; paint(); preview(); });
  function paint() {
    grid.replaceChildren(...BASE.map(([k, ru, en]) => h("div", { class: "swatch" + (k === cur ? " on" : ""), onclick: () => { cur = k; wheel.set(cols[k]); paint(); } }, h("i", { style: "background:" + cols[k] }), t(ru, en))));
  }
  const preview = () => setVars(themeFrom(cols), true);
  paint();
  modal(idx >= 0 ? t("Изменить тему", "Edit theme") : t("Новая тема", "New theme"), h("div", null, name, grid, h("div", { class: "wheelbox" }, wheel.el)), [
    { text: t("Отмена", "Cancel"), fn: () => applyTheme() },
    { text: t("Сохранить", "Save"), cls: "pri", fn: async () => {
      const list = [...(s.cThemes || [])], item = { name: name.value.trim() || t("Своя ", "Custom ") + (idx >= 0 ? idx + 1 : list.length + 1), colors: cols };
      if (idx >= 0) list[idx] = item; else list.push(item);
      await save({ cThemes: list, cSel: idx >= 0 ? idx : list.length - 1 }); applyTheme(); app.renderPage();
    } }]);
  preview();
}
