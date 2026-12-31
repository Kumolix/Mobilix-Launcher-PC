// Главный экран: скин, статистика, ZeroTier, события, подборка Modrinth, версия и «Играть», журнал.
import { app, $, h, t, api, apiUrl, imgUrl, save, refresh, toast, modal, on, emit, fmtN, fmtDur, debounce, openUrl } from "./lib.js";
import { openPage, buildMenus } from "./shell.js";
import { chooseFile, showDeps } from "./pages/catalog.js";
import { instTitle, cxOn, hasSel, verTitle, CX } from "./installs.js";
import { season, fxStart } from "./fx.js";
import { wrapSeason, wrapAvail, wrapSeen, wrapYear, openWrap } from "./wrapped.js";

// ---------- шапка ----------
export function renderChrome() {
  const s = app.S.settings, a = app.S.account || {};
  $("#btnLog").textContent = t("Лог", "Log");
  $("#btnExit").title = t("Выход", "Exit");
  $("#nickLabel").textContent = a.name || s.nick;
  $("#loginTag").textContent = a.type === "ely" ? "Ely.by" : t("Автономный", "Offline");
  $("#skinLoad").textContent = t("загрузка скина…", "loading skin…");
  const vl = $("#verLabel");
  vl.textContent = "PC " + app.S.version + " · Kumolix" + (app.S.update ? " · " + t("доступно обновление ", "update available ") + app.S.update : "");
  vl.classList.toggle("upd", !!app.S.update);
  $("#verBtn").textContent = verTitle();
  $("#tabLatest").textContent = t("Последний", "Latest");
  $("#tabPrev").textContent = t("Предыдущий", "Previous");
  $("#tabCopy").textContent = t("Копировать", "Copy");
  $("#tabStop").textContent = t("Остановить игру", "Stop game");
  renderStatus(); renderZt(); renderEvents();
}

// ---------- статус и «Играть» ----------
export function renderStatus() {
  const st = app.STATUS, pb = $("#playBtn"), pr = $("#progress");
  const playing = st.busy && st.kind === "play";
  pb.classList.toggle("cancel", playing);
  pb.disabled = !!st.running && !st.busy;
  pb.textContent = playing ? t("Отмена", "Cancel") : st.running ? t("Игра идёт", "Running") : t("Играть", "Play");
  const qn = (st.queue || []).length;
  $("#stCancel").classList.toggle("hidden", !st.busy || playing);
  $("#stCancel").title = t("Отменить загрузки", "Cancel downloads");
  pr.classList.toggle("ind", st.busy && st.percent < 0);
  pr.firstElementChild.style.transform = st.busy && st.percent >= 0 ? "scaleX(" + st.percent / 100 + ")" : "scaleX(0)";
  const txt = $("#stText");
  txt.classList.toggle("err", !!st.error && !st.busy);
  txt.textContent = st.busy ? (st.stage || "…") + (qn ? " · " + t("в очереди: ", "queued: ") + qn : "") : (st.error ? st.error : (st.running ? t("Игра запущена", "Game is running") : ""));
  txt.title = txt.textContent;
  $("#stPct").textContent = st.busy && st.percent >= 0 ? st.percent + "%" : "";
  $("#tabStop").classList.toggle("hidden", !st.running);
}

async function onPlay() {
  const st = app.STATUS;
  if (st.busy && st.kind === "play") { api("cancel", {}); return; }
  if (!hasSel()) { openPage("downloads"); toast(t("Сначала выберите версию игры", "Pick a game version first")); return; }
  try {
    await api("play", {});
    if (!app.STATUS.busy) { app.STATUS = { ...app.STATUS, busy: true, kind: "play", error: "", percent: -1, stage: "…" }; renderStatus(); }
  } catch (e) { toast(e.message); }
}
export { onPlay };

on("status", async ({ prev, cur }) => {
  renderStatus();
  if (prev.busy && !cur.busy) { // задача закончилась: версии и настройки могли поменяться
    await refresh().catch(() => {});
    renderChrome();
    if (!cur.error && hasSel() && prev.kind !== "update") toast(t("Готово", "Done"));
    emit("jobdone", prev);
  }
  if ((prev.cur || "") + "|" + (prev.queue || []).join() !== (cur.cur || "") + "|" + (cur.queue || []).join()) emit("queue");
});
on("state", () => { renderChrome(); buildMenus(); emit("themechanged"); loadSkin(); });
on("update", () => { renderChrome(); });

// ---------- выбор установки ----------
async function toggleVerPopup(force) {
  const p = $("#verPopup"), open = force !== undefined ? force : p.classList.contains("hidden");
  p.classList.toggle("hidden", !open);
  if (!open) return;
  p.replaceChildren();
  const s = app.S.settings;
  let list = [];
  try { list = (await api("installed")).list || []; } catch (e) {}
  if (!list.length && !(s.builds || []).length) p.append(h("div", { class: "it", style: "color:var(--dim);cursor:default" }, t("Скачанных версий пока нет", "No downloaded versions yet")));
  const pick = async patch => { await save(patch); renderChrome(); toggleVerPopup(false); };
  for (const x of list) {
    const van = x.loader === "vanilla", cxs = cxOn(s);
    const cur = !s.build && x.mc === s.selected && x.loader === (s.loader || "vanilla") && !(van && cxs);
    p.append(h("div", { class: "it" + (cur ? " cur" : ""), onclick: () => pick({ selected: x.mc, loader: x.loader, loaderVer: "", build: "", corelix: false }) }, instTitle(x.mc, x.loader)));
    if (van && CX.mc.includes(x.mc)) {
      const c2 = !s.build && x.mc === s.selected && cxs;
      p.append(h("div", { class: "it" + (c2 ? " cur" : ""), onclick: () => pick({ selected: x.mc, loader: "vanilla", loaderVer: "", build: "", corelix: true }) }, instTitle(x.mc, "vanilla", true)));
    }
  }
  if ((s.builds || []).length) {
    p.append(h("div", { class: "sepl" }));
    for (const b of s.builds) p.append(h("div", { class: "it" + (s.build === b.id ? " cur" : ""), onclick: () => pick({ build: b.id }) }, "▣ " + b.name + " · " + instTitle(b.mc, b.loader)));
  }
  p.append(h("div", { class: "sepl" }), h("div", { class: "it", onclick: () => { toggleVerPopup(false); openPage("downloads"); } }, t("Все версии и загрузчики…", "All versions & loaders…")));
}

// ---------- журнал ----------
let logBuf = [], logOpen = false, logTab = "live";
export const seedLog = (lines, ) => { logBuf = lines.slice(-3000); };
on("log", d => {
  logBuf.push(...d.lines); if (logBuf.length > 3500) logBuf = logBuf.slice(-3000);
  if (!logOpen || logTab !== "live") return;
  const pre = $("#logText"), near = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 60;
  pre.append((pre.textContent ? "\n" : "") + d.lines.join("\n"));
  if (near) pre.scrollTop = pre.scrollHeight;
});
async function setLogTab(tab) {
  logTab = tab;
  $("#tabLatest").classList.toggle("on", tab === "live"); $("#tabPrev").classList.toggle("on", tab === "prev");
  const pre = $("#logText");
  if (tab === "prev") {
    const r = await fetch("/api/log/file?prev=1", { headers: { "X-K": (await import("./lib.js")).KEY } });
    pre.textContent = (await r.text()) || t("Лога пока нет.", "No log yet.");
  } else {
    let txt = logBuf.join("\n");
    if (!txt) { const r = await fetch("/api/log/file", { headers: { "X-K": (await import("./lib.js")).KEY } }); txt = await r.text(); }
    pre.textContent = txt || t("Лога пока нет.", "No log yet.");
  }
  pre.scrollTop = pre.scrollHeight;
}
function showLog(o) {
  logOpen = o; $("#logWin").classList.toggle("hidden", !o); $("#btnLog").classList.toggle("on", o);
  if (o) setLogTab("live");
}

// ---------- скин ----------
let skinTok = 0;
export async function loadSkin() {
  const tok = ++skinTok, card = $("#skinCard"), s = app.S.settings;
  card.classList.add("loading");
  try {
    const r = await fetch("/api/skin", { headers: { "X-K": (await import("./lib.js")).KEY } });
    if (!r.ok) throw new Error("no skin");
    const hint = r.headers.get("X-Skin-Model") || "";
    const url = URL.createObjectURL(await r.blob());
    const img = new Image();
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; });
    if (tok === skinTok) { app.skinImg = img; Skin3D.setSkin(img, s.skinModel, hint); }
  } catch (e) { if (tok === skinTok) Skin3D.setSkin(null, 0, ""); }
  if (tok === skinTok) card.classList.remove("loading");
}

// ---------- статистика ----------
export let STAT = null;
export async function loadStats() {
  try { STAT = await api("stats"); } catch (e) { return null; }
  const box = $("#statTop");
  box.classList.remove("hidden");
  box.replaceChildren(
    h("div", { class: "sv" }, h("b", null, fmtDur(STAT.totalSec)), h("span", null, t("ВСЕГО В ИГРЕ", "TOTAL PLAYTIME"))),
    h("div", { class: "sv" }, h("b", null, fmtDur(STAT.last14Sec)), h("span", null, t("ЗА 2 НЕДЕЛИ", "LAST 2 WEEKS"))));
  renderEvents();
  return STAT;
}

// ---------- ZeroTier на главном экране ----------
export function renderZt() {
  const s = app.S.settings, pw = $("#ztPower");
  pw.classList.toggle("on", !!s.ztOn);
  pw.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3v9"/><path d="M6.4 6.9a8 8 0 1 0 11.2 0"/></svg>';
  pw.title = s.ztOn ? t("ZeroTier включён — нажмите, чтобы выключить", "ZeroTier is on — click to turn off") : t("Включить ZeroTier", "Turn ZeroTier on");
  pw.onclick = async () => {
    if (!s.ztNets || !s.ztNets.length) { toast(t("Сначала добавьте сеть на странице «Сеть»", "Add a network on the Network page first")); openPage("net"); return; }
    try { await api("zt/toggle", { on: !s.ztOn }); await refresh(); renderZt(); toast(app.S.settings.ztOn ? t("ZeroTier включён", "ZeroTier on") : t("ZeroTier выключен", "ZeroTier off")); }
    catch (e) { toast(e.message); }
  };
  const jn = $("#ztJoin");
  jn.textContent = t("Подключиться по IP", "Join by IP");
  jn.onclick = () => {
    if (!hasSel()) { toast(t("Сначала выберите версию игры", "Pick a game version first")); return; }
    const inp = h("input", { type: "text", placeholder: "10.147.17.5:25565", value: s.joinIP || "", style: "width:100%", maxlength: 80 });
    modal(t("Подключиться по IP", "Join by IP"), h("div", null,
      h("p", null, t("Адрес сервера или друга в сети ZeroTier (ip:порт). Игра запустится и сама зайдёт на сервер.", "Address of a server or a friend on the ZeroTier network (ip:port). The game starts and joins by itself.")), inp),
      [{ text: t("Отмена", "Cancel") }, { text: t("Играть и подключиться", "Play and join"), cls: "pri", fn: async () => {
        const ip = inp.value.trim();
        if (!ip) { toast(t("Введите адрес", "Enter the address")); return; }
        await save({ joinIP: ip, joinNext: true }); onPlay();
      } }]);
    setTimeout(() => inp.focus(), 50);
  };
}

// ---------- события: эффекты, итоги, обновление ----------
const svgStar = () => { const d = document.createElement("span"); d.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.5 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z"/></svg>'; return d.firstChild; };
export async function applyUpdate() {
  try { await api("update/apply", {}); toast(t("Обновление… лаунчер перезапустится", "Updating… the launcher will restart")); } catch (e) { toast(e.message); }
}
export function updateModal() {
  if (!app.S.update) return;
  modal(t("Обновить лаунчер?", "Update the launcher?"), h("p", null, t("Новая версия ", "New version ") + app.S.update + t(". Лаунчер скачает её, заменит файл и перезапустится.", ". The launcher will download it, replace itself and restart.")),
    [{ text: t("Позже", "Later") }, { text: t("Обновить", "Update"), cls: "pri", fn: applyUpdate }]);
}
export function renderEvents() {
  if (!app.S) return;
  const box = $("#events"), s = app.S.settings, sn = season(), kids = [];
  if (sn) {
    const nm = { halloween: "PUMPKIN", newyear: "SNOW", mcbday: "CREEPER", aprilfools: "CHICKEN" }[sn];
    const pal = FX_PAL[sn][nm]; pal.__fx = 1;
    kids.push(h("button", { class: "evt" + (s.fxOn ? "" : " off"), title: t("Праздничные эффекты", "Holiday effects"), onclick: async () => { await save({ fxOn: !s.fxOn }); renderEvents(); fxStart(); } },
      pixIcon(nm, pal, 2), t("Эффекты: ", "Effects: ") + (s.fxOn ? t("вкл", "on") : t("выкл", "off"))));
  }
  if (wrapSeason() && wrapAvail(STAT)) kids.push(h("button", { class: "evt" + (wrapSeen() ? "" : " blink"), onclick: async () => { await loadStats(); openWrap(STAT, renderEvents); } }, svgStar(), t("Итоги ", "Wrapped ") + wrapYear()));
  if (app.S.update) kids.push(h("button", { class: "evt upd", onclick: updateModal }, t("Обновление ", "Update ") + app.S.update, h("b", null, t("Скачать", "Download"))));
  box.replaceChildren(...kids);
  box.classList.toggle("hidden", !kids.length);
}

// ---------- подборка Modrinth: непрерывная лента ----------
const TYPE_RU = { mod: ["Мод", "Mod"], resourcepack: ["Ресурспак", "Resource pack"], shader: ["Шейдер", "Shader"] };
let DISC = [], discSig = "", discTries = 0, discW = 0, pendingBuild = false;
function discOpen(x) {
  modal(x.title, h("div", null,
    h("div", { style: "display:flex;gap:.75rem;align-items:center;margin-bottom:.5rem" }, h("img", { src: imgUrl(x.icon), style: "width:3.5rem;height:3.5rem;border-radius:.75rem" }),
      h("div", null, h("div", { style: "color:var(--accent);font-size:.75rem" }, t(...TYPE_RU[x.type])), h("div", { style: "color:var(--dim);font-size:.82rem" }, x.author + " · ↓" + fmtN(x.downloads)))),
    h("p", null, x.description)),
    [{ text: t("Закрыть", "Close") },
     { text: t("На сайте", "On the site"), fn: () => openUrl("https://modrinth.com/" + x.type + "/" + x.id) },
     ...(x.type === "modpack" ? [] : [{ text: "⑂", cls: "depbtn", title: t("Зависимости", "Dependencies"), fn: () => hasSel() ? showDeps(x, x.type, "", () => discOpen(x)) : toast(t("Сначала выберите версию игры", "Pick a game version first")) }]),
     { text: t("Установить", "Install"), cls: "pri", fn: async () => {
       if (!hasSel()) { toast(t("Сначала выберите версию игры", "Pick a game version first")); return; }
       let fileId = "";
       if (x.type !== "modpack") { fileId = await chooseFile(x, "", { src: "modrinth", type: x.type, strict: true }); if (!fileId) return; }
       try { await api("catalog/install", { id: x.id, type: x.type, src: "modrinth", world: "", name: x.title, icon: x.icon, build: "", fileId }); toast(t("Установка началась — прогресс внизу", "Installing — progress is at the bottom")); }
       catch (e) { toast(e.message); }
     } }]);
}
const discCard = x => h("button", { class: "dcard", onclick: () => discOpen(x) },
  h("img", { src: imgUrl(x.icon), loading: "lazy", alt: "", decoding: "async" }),
  h("div", { class: "di" }, h("i", null, t(...TYPE_RU[x.type])), h("b", null, x.title), h("span", null, x.author + " · ↓" + fmtN(x.downloads))));

function buildDisc(fade) {
  const box = $("#disc"), rows = [...box.querySelectorAll(".dtrack")];
  if (box.classList.contains("held")) { pendingBuild = true; return; }
  if (!DISC.length) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize), gap = .65 * rem;
  const W = box.clientWidth || box.parentElement.clientWidth || 640, cw = Math.floor((W - 2 * gap) / 3);
  discW = W;
  box.style.setProperty("--cw", cw + "px");
  let lists = [DISC.filter((_, i) => i % 2 === 0), DISC.filter((_, i) => i % 2 === 1)];
  if (!lists[1].length) lists[1] = lists[0].slice().reverse();
  lists = lists.map(l => { let o = l; while (o.length < 7) o = o.concat(l); return o; });
  rows.forEach((r, k) => {
    const L = lists[k], n = L.length;
    const cards = [...L, ...L].map(x => { const c = discCard(x); c.style.width = cw + "px"; return c; });
    r.replaceChildren(...cards);
    r.style.setProperty("--shift", -(n * (cw + gap)) + "px");
    r.style.setProperty("--dur", Math.max(30, n * 6) + "s");
    r.classList.add("run"); r.classList.toggle("rev", k === 1);
  });
  if (fade) { box.classList.remove("dfade"); void box.offsetWidth; box.classList.add("dfade"); }
}
async function loadDisc() {
  let r = null;
  try { r = await api("discover"); } catch (e) {}
  const items = (r && r.items) || [];
  if (items.length) { DISC = items; discTries = 0; }
  else if (++discTries < 40) setTimeout(loadDisc, 4000); // подборка готовится в фоне
  const sig = DISC.map(x => x.id).join();
  if (sig !== discSig) { const first = !discSig; discSig = sig; buildDisc(!first); }
}
function startDisc() {
  loadDisc();
  (function tick() { setTimeout(() => { loadDisc(); tick(); }, (5 + Math.random() * 5) * 60000); })(); // каждые 5–10 минут другие моды
  const box = $("#disc");
  new ResizeObserver(debounce(() => { const w = box.clientWidth; if (DISC.length && w && Math.abs(w - discW) >= 24) buildDisc(false); }, 200)).observe(box);
  document.addEventListener("visibilitychange", () => box.classList.toggle("paused", document.hidden));
  // открыто окно мода — лента стоит, пока его не закроют
  const ml = $("#modalLayer");
  new MutationObserver(() => { const open = !ml.classList.contains("hidden"); box.classList.toggle("held", open); if (!open && pendingBuild) { pendingBuild = false; buildDisc(false); } }).observe(ml, { attributes: true, attributeFilter: ["class"] });
}

// ---------- запуск главного экрана ----------
export function initHome() {
  Skin3D.mount($("#skinView"));
  new ResizeObserver(() => Skin3D.fit()).observe($("#skinCard"));
  requestAnimationFrame(() => Skin3D.fit());
  $("#btnExit").onclick = () => { api("exit", {}).finally(() => { try { window.close(); } catch (e) {} }); };
  $("#btnLog").onclick = () => showLog(!logOpen);
  $("#tabLatest").onclick = () => setLogTab("live");
  $("#tabPrev").onclick = () => setLogTab("prev");
  $("#tabClose").onclick = () => showLog(false);
  $("#tabStop").onclick = () => api("stop", {});
  $("#tabCopy").onclick = async () => { try { await navigator.clipboard.writeText($("#logText").textContent); toast(t("Лог скопирован", "Log copied")); } catch (e) { toast(e.message); } };
  $("#playBtn").onclick = onPlay;
  $("#verBtn").onclick = () => toggleVerPopup();
  $("#verArrow").onclick = () => toggleVerPopup();
  $("#stCancel").onclick = () => api("cancel", {});
  $("#verLabel").onclick = updateModal;
  document.addEventListener("mousedown", e => { if (!e.target.closest(".vrow")) toggleVerPopup(false); });
  renderChrome(); loadSkin(); loadStats(); startDisc();
  setInterval(loadStats, 60000);
}
export const reloadSkin = loadSkin;
