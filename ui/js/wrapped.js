// «Итоги года» в виде историй: загрузка, приветствие, автопереход со шкалой, счётчики, графики, карточка для сохранения.
import { app, $, h, t, api, toast, fmtDur, fmtDate, forced } from "./lib.js";

// «Итоги»: с 20 декабря по 5 января (для проверки: ?wrap=1)
export function wrapSeason() {
  if (forced("wrap") === "1") return true;
  const d = new Date(), m = d.getMonth(), day = d.getDate();
  return (m === 11 && day >= 20) || (m === 0 && day <= 5);
}
export const wrapYear = () => { const d = new Date(); return d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear(); };
export function wrapSeen() { try { return localStorage.getItem("wrapSeen" + wrapYear()) === "1"; } catch (e) { return false; } }
// итоги года не показываем тем, кто начал играть после 25 декабря этого года (мало данных); уже виденные не убираем
export function wrapAvail(STAT) {
  if (forced("wrap") === "1") return true;
  if (wrapSeen()) return true;
  if (!STAT) return false;
  return STAT.since < new Date(wrapYear(), 11, 25).getTime() / 1000;
}
// плоские пиксельные значки для итогов
const PXA = {
  clock: [["...oooooo...", "..oggggggo..", ".ogwwwhwwgo.", "ogwwwwhwwwgo", "ogwwwwhwwwgo", "ogwwwwhhhwgo", "ogwwwwwwwwgo", "ogwwwwwwwwgo", ".ogwwwwwwgo.", "..oggggggo..", "...oooooo..."], { o: "#4a2f14", g: "#e8b43a", w: "#f6e6a8", h: "#2b2b2b" }],
  hourglass: [["oooooooo", "oggggggo", ".osssso.", "..osso..", "...oo...", "..osso..", ".osssso.", "oggggggo", "oooooooo"], { o: "#3a2412", g: "#a8692f", s: "#f0c75e" }],
  flame: [["....o....", "...oyo.o.", "..oyyoyo.", "..oyyyyyo", ".oyrrrryo", ".oyrwwryo", ".oyrwwryo", "..oyrrryo", "...ooooo."], { o: "#b3360b", y: "#ffb21a", r: "#ff6a1a", w: "#fff3a0" }],
  star: [[".....o.....", "....oyo....", "....oyo....", "ooooyyyoooo", ".oyyyyyyyo.", "..oyyyyyo..", "...oyyyo...", "..oyyoyyo..", "..oyo.oyo..", ".oyo...oyo.", ".oo.....oo."], { o: "#a8741a", y: "#ffd83a" }],
  forge: [["oooooooooooo", "oEEEEEEEEEEo", ".oLLLLLLLLo.", "..oGGGGGGo..", "...oGGGGo...", "...oGGGGo...", "..oGGGGGGo..", ".oGGGGGGGGo.", ".oooooooooo."], { o: "#22262b", E: "#d9622b", L: "#9aa0a6", G: "#5b6068" }],
  neoforge: [["o..........o", "oo........oo", "oOo......oOo", "oOOooooooOOo", "oOOOOOOOOOOo", "oOkOOOOOOkOo", "owOOOOOOOOwo", ".owwOOOOwwo.", "..owwnnwwo..", "...oooooo..."], { o: "#8a3d10", O: "#e8782a", w: "#f5ede0", k: "#222", n: "#222" }],
};
function pxSvg(rows, pal, px) {
  const W = rows[0].length, H = rows.length; let r = "";
  rows.forEach((row, y) => [...row].forEach((c, x) => { if (pal[c]) r += `<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${pal[c]}"/>`; }));
  const d = document.createElement("div"); d.className = "pxi";
  d.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W * px}" height="${H * px}" shape-rendering="crispEdges">${r}</svg>`; return d;
}
function pxFlat(name, px) {
  if (name === "vanilla") { // плоская грань блока травы, без изометрии
    const rows = [];
    for (let y = 0; y < 14; y++) { let r = ""; for (let x = 0; x < 14; x++) { const n = (x * 7 + y * 13) % 5; r += y < 3 ? (n === 0 ? "G" : "g") : (y === 3 && x % 3 !== 1 ? "g" : (n === 1 ? "D" : "d")); } rows.push(r); }
    return pxSvg(rows, { g: "#5da13a", G: "#44862a", d: "#8a5a33", D: "#6b4426" }, px);
  }
  if (name === "fabric") {
    const rows = []; for (let y = 0; y < 12; y++) { let r = ""; for (let x = 0; x < 12; x++) { const e = x === 0 || y === 0 || x === 11 || y === 11, st = (x === 1 || y === 1 || x === 10 || y === 10) && (x + y) % 2 === 0;
      const F = (x === 4 && y >= 3 && y <= 8) || (y === 3 && x >= 4 && x <= 7) || (y === 5 && x >= 4 && x <= 6); r += e ? "o" : st ? "s" : F ? "f" : "t"; } rows.push(r); }
    return pxSvg(rows, { o: "#7d6c48", s: "#a08f66", t: "#e2d8bc", f: "#6b5a3a" }, px);
  }
  if (name === "quilt") {
    const rows = []; for (let y = 0; y < 12; y++) { let r = ""; for (let x = 0; x < 12; x++) { const e = x === 0 || y === 0 || x === 11 || y === 11, m = x === 5 || x === 6 || y === 5 || y === 6; r += e ? "o" : m ? "s" : ((x < 6) === (y < 6) ? "a" : "b"); } rows.push(r); }
    return pxSvg(rows, { o: "#6a4a86", s: "#f6eefb", a: "#e8c7f0", b: "#b07fd0" }, px);
  }
  const a = PXA[name] || PXA.forge; return pxSvg(a[0], a[1], px);
}
// голова игрока: лицо + второй слой (шляпа) из скина
function headIcon(size) {
  const c = document.createElement("canvas"); c.width = c.height = 8; c.className = "headc"; c.style.cssText = `width:${size}px;height:${size}px;image-rendering:pixelated;border-radius:14%`;
  const x = c.getContext("2d"); x.imageSmoothingEnabled = false;
  if (app.skinImg) { x.drawImage(app.skinImg, 8, 8, 8, 8, 0, 0, 8, 8); x.drawImage(app.skinImg, 40, 8, 8, 8, 0, 0, 8, 8); }
  else { x.fillStyle = "#c68e6a"; x.fillRect(0, 0, 8, 8); x.fillStyle = "#4a2f1a"; x.fillRect(0, 0, 8, 2); x.fillStyle = "#fff"; x.fillRect(1, 4, 2, 1); x.fillRect(5, 4, 2, 1); x.fillStyle = "#3b3b9a"; x.fillRect(2, 4, 1, 1); x.fillRect(5, 4, 1, 1); x.fillStyle = "#8a5a3a"; x.fillRect(3, 6, 2, 1); }
  return c;
}
// ---- «Итоги» в виде историй: загрузка, приветствие, автопереход со шкалой, счётчики, вопросы-заставки, графики
const wrapArt = (kind, name, size) => { const pal = FX_PAL[kind][name]; pal.__fx = 1; return pixIcon(name, pal, size); };
function wrapArchetype(g) {
  const tot = Math.max(1, g.totalSec), night = (g.hours.slice(0, 6).reduce((x, y) => x + y, 0)) / tot;
  const share = g.loaders && g.loaders[0] ? g.loaders[0].sec / tot : 0;
  if (g.bestStreak >= 7) return t("Железная серия", "Iron streak");
  if (g.avgSessionSec >= 7200) return t("Марафонец", "Marathoner");
  if (night >= 0.3) return t("Ночная сова", "Night owl");
  if (g.favLoader && g.favLoader !== "vanilla" && share > 0.5) return t("Мододел", "Modder");
  if (g.avgSessionSec < 1500) return t("Спринтер", "Sprinter");
  return t("Строитель", "Builder");
}
function wrapChrono(g) {
  const tot = Math.max(1, g.totalSec), hs = g.hours;
  let pk = 0; hs.forEach((v, i) => { if (v > hs[pk]) pk = i; });
  const night = hs.slice(0, 6).reduce((x, y) => x + y, 0) / tot, wk = ((g.weekdays[5] || 0) + (g.weekdays[6] || 0)) / tot;
  const kind = night >= 0.3 ? t("ночная сова", "night owl") : pk < 11 ? t("жаворонок", "early bird") : pk < 18 ? t("дневной игрок", "daytime player") : t("вечерний игрок", "evening player");
  const dn = [t("понедельник", "Monday"), t("вторник", "Tuesday"), t("среда", "Wednesday"), t("четверг", "Thursday"), t("пятница", "Friday"), t("суббота", "Saturday"), t("воскресенье", "Sunday")];
  let bd = 0; g.weekdays.forEach((v, i) => { if (v > g.weekdays[bd]) bd = i; });
  return { peak: pk, kind, night: Math.round(night * 100), weekend: Math.round(wk * 100), bestDay: dn[bd] };
}
function countUp(el, to, fmt, ms) {
  const t0 = performance.now(), step = now => { const k = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(Math.round(to * e)); if (k < 1 && el.isConnected) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
export async function openWrap(g, onSeen) {
  if (!g) return;
  try { localStorage.setItem("wrapSeen" + wrapYear(), "1"); } catch (e) {}
  if (onSeen) onSeen();
  let L = $("#wrapLayer");
  if (!L) { L = h("div", { id: "wrapLayer" }); document.body.append(L); }
  L.classList.remove("hidden"); L.innerHTML = "";
  const yr = wrapYear(), nick = (app.S.account && app.S.account.name) || app.S.settings.nick || "Player";
  const loaderName = n => ({ vanilla: "Vanilla", fabric: "Fabric", quilt: "Quilt", forge: "Forge", neoforge: "NeoForge" }[n] || n);
  const ch = wrapChrono(g), arch = wrapArchetype(g);
  const blob = (inner, cls) => h("div", { class: "blob " + (cls || "") }, h("div", { class: "blobin" }, inner));
  const cnt = (cls, to, fmt) => { const e = h("div", { class: cls }, fmt(0)); setTimeout(() => countUp(e, to, fmt, 1400), 250); return e; };
  const bars = (list, fmt) => { const mx = Math.max(1, ...list.map(x => x.sec)); return h("div", { class: "stbars" }, list.slice(0, 5).map((x, i) => h("div", { class: "stbar", style: "animation-delay:" + (i * 90) + "ms" }, h("span", { class: "n" }, x.name), h("span", { class: "b" }, h("i", { style: "width:" + Math.max(5, x.sec / mx * 100) + "%;animation-delay:" + (300 + i * 90) + "ms" })), h("span", { class: "v" }, fmt(x))))); };
  const q = (a, b) => ({ dur: 1700, cls: "q", build: () => [h("div", { class: "stq" }, a), b ? h("div", { class: "stq big" }, b) : null] });
  const slides = [];
  slides.push({ dur: 0, load: true, build: () => [blob(null, "dim"), h("div", { class: "stq pulse" }, t("Собираем твой год…", "Putting your year together…"))] });
  if (g.totalSec < 60) {
    slides.push({ dur: 0, build: () => [blob(headIcon(112)), h("div", { class: "sttitle" }, t("Пока мало данных", "Not enough data yet")), h("div", { class: "stsub" }, t("Поиграйте немного — и здесь появятся ваши итоги.", "Play a little and your summary will show up here."))] });
  } else {
    slides.push({ dur: 0, intro: true, build: next => [blob(headIcon(112)), h("div", { class: "stsub" }, t("Привет, ", "Hi, ") + nick + "!"), h("div", { class: "sttitle" }, t("Твой год", "Your year")), h("div", { class: "sttitle ac" }, t("в Minecraft ", "in Minecraft ") + yr), h("button", { class: "stbtn", onclick: next }, t("Смотреть итоги →", "See my year →"))] });
    slides.push(q(t("Сколько ты провёл в игре?", "How long did you play?")));
    slides.push({ dur: 6500, build: () => [blob(pxFlat("clock", 6), "sm"), cnt("stnum", g.totalSec, fmtDur), h("div", { class: "stsub" }, t("в игре за это время", "in game")), h("div", { class: "stsub2" }, t("В среднем по ", "On average ") + fmtDur(g.avgSessionSec) + t(" за запуск · ", " per session · ") + g.sessions + t(" запусков", " sessions"))] });
    slides.push({ dur: 7000, build: () => [h("div", { class: "sttitle sm" }, t("Любимая версия", "Favourite version")), blob(pxFlat("star", 6), "sm"), h("div", { class: "stnum" }, g.favVersion), bars(g.versions.map(x => ({ name: x.name, sec: x.sec })), x => fmtDur(x.sec))] });
    slides.push(q(t("А что тебе по душе?", "What's your style?")));
    slides.push({ dur: 7000, build: () => [h("div", { class: "sttitle sm" }, t("Любимый загрузчик", "Favourite loader")), blob(pxFlat(g.favLoader || "vanilla", 6), "sm"), h("div", { class: "stnum" }, loaderName(g.favLoader)), bars(g.loaders.map(x => ({ name: loaderName(x.name), sec: x.sec })), x => fmtDur(x.sec))] });
    slides.push({ dur: 6500, build: () => [blob(pxFlat("flame", 6), "sm"), cnt("stnum", g.bestStreak, v => v + ""), h("div", { class: "stsub" }, t("дней подряд — лучшая серия", "days in a row — best streak")), h("div", { class: "stmini" }, [[g.streak, t("сейчас", "now")], [g.daysPlayed, t("дней игры", "days played")], [g.sessions, t("запусков", "sessions")]].map(([v, l]) => h("div", null, h("b", null, String(v)), h("span", null, l))))] });
    slides.push(q(t("Когда ты играешь?", "When do you play?")));
    slides.push({ dur: 7500, build: () => {
      const mx = Math.max(1, ...g.hours);
      const chart = h("div", { class: "hist" }, g.hours.map((v, i) => h("i", { class: i === ch.peak ? "pk" : "", style: "height:" + Math.max(3, v / mx * 100) + "%;animation-delay:" + (i * 30) + "ms" })));
      return [h("div", { class: "stnum" }, String(ch.peak).padStart(2, "0") + ":00"), h("div", { class: "stsub" }, t("любимое время для игры", "your favourite time to play")), h("div", { class: "stsub2" }, t("Ты — ", "You are a ") + ch.kind + t(". Больше всего играешь в ", ". You play most on ") + ch.bestDay + "."), chart,
        h("div", { class: "hax" }, ["00", "04", "08", "12", "16", "20"].map(x => h("span", null, x))),
        h("div", { class: "stmini" }, [[ch.night + "%", t("ночью", "at night")], [ch.weekend + "%", t("в выходные", "on weekends")]].map(([v, l]) => h("div", null, h("b", null, v), h("span", null, l))))];
    } });
    slides.push(q(t("Один день.", "One day."), t("Один марафон.", "One marathon.")));
    slides.push({ dur: 6000, build: () => [blob(pxFlat("hourglass", 6), "sm"), cnt("stnum", g.longestSec, fmtDur), h("div", { class: "stsub" }, t("самая длинная сессия", "your longest session"))] });
    slides.push({ dur: 0, last: true, build: () => {
      const cv = wrapCanvas(g, yr, loaderName, arch);
      const save = h("button", { class: "stbtn", onclick: async () => { try { const r = await api("save/png", { data: cv.toDataURL("image/png") }); toast(t("Сохранено: ", "Saved: ") + r.path); } catch (e) { toast(e.message); } } }, t("Сохранить PNG", "Save PNG"));
      return [h("div", { class: "sttitle sm" }, t("Твой тип игрока", "Your player type")), h("div", { class: "sttitle ac" }, arch), cv, save];
    } });
  }
  const card = h("div", { class: "stcard" }), body = h("div", { class: "stbody" });
  const seg = h("div", { class: "stseg" }), cntEl = h("span", null);
  const total = slides.length - 1; // без загрузки
  let i = 0, paused = false, t0 = 0, elapsed = 0, raf = 0;
  let closed = false;
  const close = () => { closed = true; cancelAnimationFrame(raf); L.classList.add("hidden"); L.innerHTML = ""; };
  const pauseBtn = h("button", { class: "stx", title: t("Пауза", "Pause"), onclick: () => { paused = !paused; pauseBtn.textContent = paused ? "▶" : "❚❚"; t0 = performance.now(); } }, "❚❚");
  let loading = true;
  const go = n => { if (loading && n !== 1) return; i = Math.max(0, Math.min(slides.length - 1, n)); show(); };
  // пока «Собираем твой год…» — минимум 2.6 с и ожидание ресурсов (шрифты, скин, иконки), пропустить нельзя
  Promise.all([new Promise(r => setTimeout(r, 2600)), (document.fonts && document.fonts.ready) || 0, new Promise(r => { if (app.skinImg) return r(); setTimeout(r, 1500); }),
    ...[...document.images].filter(im => !im.complete).map(im => new Promise(r => { im.onload = im.onerror = r; setTimeout(r, 2500); }))
  ]).then(() => { loading = false; if (i === 0 && !closed) go(1); });
  function show() {
    const sl = slides[i]; elapsed = 0; t0 = performance.now(); body.innerHTML = ""; body.className = "stbody " + (sl.cls || "");
    body.append(...[].concat(sl.build(() => go(i + 1))).filter(Boolean));
    seg.innerHTML = ""; for (let k = 1; k < slides.length; k++) seg.append(h("i", { class: k < i ? "done" : "" }, h("b", null)));
    cntEl.textContent = i > 0 ? String(i).padStart(2, "0") + " / " + String(total).padStart(2, "0") : "";
    cancelAnimationFrame(raf); tick();
  }
  function tick() {
    const sl = slides[i], now = performance.now();
    if (!paused && !document.hidden) elapsed += now - t0; t0 = now;
    const bar = seg.children[i - 1] && seg.children[i - 1].firstChild;
    if (sl.dur > 0) { if (bar) bar.style.width = Math.min(100, elapsed / sl.dur * 100) + "%"; if (elapsed >= sl.dur) { go(i + 1); return; } }
    else if (bar) bar.style.width = "100%";
    raf = requestAnimationFrame(tick);
  }
  const nav = h("div", { class: "stnav" }, h("button", { onclick: () => { if (!loading) go(i - 1 < 1 ? 1 : i - 1); } }, "←"), cntEl, h("button", { onclick: () => { if (!loading) go(i + 1); } }, "→"));
  card.append(seg, h("div", { class: "sthead" }, h("span", { class: "brand" }, "Mobilix"), h("span", null, pauseBtn, h("button", { class: "stx", onclick: close }, "✕"))), body, nav,
    h("div", { class: "stfoot" }, t("Данные с ", "Data from ") + fmtDate(g.since) + t(" до ", " to ") + fmtDate(g.until) + t(". Статистика только на этом компьютере.", ". Stats stay on this computer.")));
  body.onclick = e => {
    if (loading || i === 0 || e.target.closest("button,canvas,a")) return;
    const r = card.getBoundingClientRect();
    if (e.clientX < r.left + r.width / 2) go(i - 1 < 1 ? 1 : i - 1); else if (slides[i].dur > 0 || !slides[i].last) go(i + 1);
  };
  L.append(card); L.onclick = e => { if (e.target === L) close(); };
  show();
}
function wrapCanvas(g, yr, loaderName, arch) {
  const W = 1080, H = 1350, cv = h("canvas", { width: W, height: H });
  const c = cv.getContext("2d"), css = k => getComputedStyle(document.documentElement).getPropertyValue("--" + k).trim() || "#fff";
  const bg = css("bg"), acc = css("accent"), tx = css("text"), dim = css("dim"), act = css("act");
  const gr = c.createRadialGradient(220, 0, 80, 220, 0, 1300); gr.addColorStop(0, acc + "88"); gr.addColorStop(1, bg);
  c.fillStyle = bg; c.fillRect(0, 0, W, H); c.fillStyle = gr; c.fillRect(0, 0, W, H);
  c.textAlign = "center"; c.fillStyle = acc; c.font = "600 34px Segoe UI, sans-serif"; c.fillText("MOBILIX  ·  " + (app.S.settings.lang === "en" ? "WRAPPED " : "ИТОГИ ") + yr, W / 2, 110);
  c.fillStyle = acc; c.font = "700 46px Segoe UI, sans-serif"; c.fillText(arch || "", W / 2, 190);
  c.fillStyle = tx; c.font = "800 120px Segoe UI, sans-serif"; c.fillText(fmtDur(g.totalSec), W / 2, 330);
  c.fillStyle = dim; c.font = "400 34px Segoe UI, sans-serif"; c.fillText(t("в игре", "in game") + " · " + g.sessions + " " + t("запусков", "sessions"), W / 2, 390);
  const row = (y, label, val) => { c.fillStyle = dim; c.font = "400 32px Segoe UI, sans-serif"; c.fillText(label, W / 2, y); c.fillStyle = tx; c.font = "700 66px Segoe UI, sans-serif"; c.fillText(val, W / 2, y + 76); };
  row(500, t("Любимая версия", "Favourite version"), g.favVersion || "—");
  row(700, t("Любимый загрузчик", "Favourite loader"), g.favLoader ? loaderName(g.favLoader) : "—");
  row(900, t("Лучшая серия дней", "Best day streak"), g.bestStreak + " " + t("дн.", "d"));
  row(1100, t("Самая долгая сессия", "Longest session"), fmtDur(g.longestSec));
  c.fillStyle = act; c.fillRect(W / 2 - 60, 1240, 120, 6);
  c.fillStyle = dim; c.font = "400 26px Segoe UI, sans-serif"; c.fillText(t("Данные с ", "Data from ") + fmtDate(g.since) + t(" до ", " to ") + fmtDate(g.until), W / 2, 1296);
  return cv;
}