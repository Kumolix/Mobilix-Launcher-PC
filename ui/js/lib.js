// Общие помощники: DOM, запросы к серверу, тосты, окна, общее состояние.
export const KEY = (() => {
  const q = new URLSearchParams(location.search);
  try {
    for (const k of ["fx", "wrap"]) if (q.get(k)) sessionStorage.setItem(k + "Force", q.get(k));
    if (q.get("k")) sessionStorage.setItem("k", q.get("k"));
    const key = q.get("k") || sessionStorage.getItem("k") || "";
    if (q.get("k")) history.replaceState(null, "", location.pathname);
    return key;
  } catch (e) { return q.get("k") || ""; }
})();

export const $ = (s, r = document) => r.querySelector(s);
export const forced = k => { try { return sessionStorage.getItem(k + "Force"); } catch (e) { return null; } };

// Общее состояние приложения. Страницы читают его, а не хранят копии.
export const app = {
  S: null,                // /api/state: настройки, аккаунт, список установок …
  STATUS: { busy: false },// статус задач (приходит событиями)
  rev: -1,
  page: null,
  openPage: () => {}, closePage: () => {}, renderPage: () => {}, // подставляет shell.js
};

export const t = (ru, en) => (app.S && app.S.settings.lang === "en") ? en : ru;

// простая шина событий между модулями
const subs = {};
export const on = (ev, fn) => { (subs[ev] ||= []).push(fn); return () => { subs[ev] = subs[ev].filter(f => f !== fn); }; };
export const emit = (ev, d) => { for (const f of subs[ev] || []) { try { f(d); } catch (e) { console.error(ev, e); } } };

export function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(2)) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
export function svg(d) {
  const n = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  n.setAttribute("viewBox", "0 0 24 24");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", d); n.append(p); return n;
}

export async function api(path, body, opt = {}) {
  const r = await fetch("/api/" + path, {
    method: body !== undefined ? "POST" : "GET",
    headers: { "X-K": KEY, "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: opt.signal,
  });
  let j = null;
  try { j = await r.json(); } catch (e) {}
  if (!r.ok) throw new Error((j && j.error) || r.statusText);
  return j;
}
export const apiUrl = (path, extra = "") => "/api/" + path + (path.includes("?") ? "&" : "?") + "k=" + encodeURIComponent(KEY) + extra;
export const imgUrl = u => u && u.startsWith("https://cdn.modrinth.com/") ? apiUrl("img", "&u=" + encodeURIComponent(u)) : u;

export async function save(patch) {
  const r = await api("settings", patch);
  app.S.settings = r.settings; app.rev = r.rev;
  emit("settings", patch);
  return r.settings;
}
export async function refresh() {
  const st = await api("state");
  app.S = st; app.rev = st.rev; app.STATUS = st.status || app.STATUS;
  return st;
}

export function debounce(fn, ms) { let tm = 0; const d = (...a) => { clearTimeout(tm); tm = setTimeout(() => fn(...a), ms); }; d.cancel = () => clearTimeout(tm); return d; }
export const fmtN = n => n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(n);
export const fmtDur = sec => {
  const m = Math.floor(sec / 60), hh = Math.floor(m / 60);
  if (hh >= 100) return hh + " " + t("ч", "h");
  if (hh > 0) return hh + " " + t("ч", "h") + " " + (m % 60) + " " + t("мин", "min");
  return m + " " + t("мин", "min");
};
export const fmtDate = ts => new Date(ts * 1000).toLocaleDateString(app.S && app.S.settings.lang === "en" ? "en-GB" : "ru-RU", { day: "numeric", month: "long" });

let toastT;
export function toast(msg) {
  document.querySelectorAll("#toast").forEach(x => x.remove());
  const x = h("div", { id: "toast" }, msg);
  document.body.append(x);
  clearTimeout(toastT); toastT = setTimeout(() => x.remove(), 3600 + msg.length * 40);
}

// окна. Escape закрывает верхнее
export function modal(title, body, buttons) {
  const L = $("#modalLayer");
  L.innerHTML = ""; L.classList.remove("hidden");
  const close = () => { L.classList.add("hidden"); L.innerHTML = ""; };
  L.onclick = e => { if (e.target === L) close(); };
  const bt = h("div", { class: "mbtns" });
  for (const b of buttons) bt.append(h("button", { class: "btn " + (b.cls || ""), title: b.title || "", onclick: () => { close(); b.fn && b.fn(); } }, b.text));
  L.append(h("div", { class: "modal" }, h("h3", null, title), body, bt));
  return close;
}
export const closeModal = () => { const L = $("#modalLayer"); L.classList.add("hidden"); L.innerHTML = ""; };

// ---- элементы форм ----
export function row(label, hint, ...ctl) {
  return h("div", { class: "row" }, h("div", { class: "l" }, h("b", null, label), hint ? h("small", null, hint) : null), h("div", { class: "c" }, ...ctl));
}
export function sw(on, fn) {
  const e = h("div", { class: "sw" + (on ? " on" : ""), role: "switch", onclick: () => { on = !on; e.classList.toggle("on", on); fn(on); } });
  return e;
}
export function seg(opts, val, fn) {
  const box = h("div", { class: "seg" });
  for (const [v, label] of opts) {
    const b = h("button", { class: v === val ? "on" : "", onclick: () => { box.querySelectorAll("button").forEach(x => x.classList.remove("on")); b.classList.add("on"); fn(v); } }, label);
    box.append(b);
  }
  return box;
}
// где стояла подсветка у каждой полосы: после перерисовки она выезжает оттуда, а содержимое въезжает с той же стороны
const tabAt = new Map();
function slideTabs(box, cur, from) {
  const ind = h("i", { class: "tind" });
  box.append(ind);
  const place = i => {
    const b = box.children[i];
    if (!b) return;
    ind.style.width = b.offsetWidth + "px"; ind.style.height = b.offsetHeight + "px";
    ind.style.transform = "translate(" + b.offsetLeft + "px," + b.offsetTop + "px)";
  };
  let ready = false;
  new ResizeObserver(() => {
    if (ready) { ind.classList.remove("go"); place(cur); return; }
    if (!box.offsetWidth) return;
    ready = true;
    place(from);
    if (from === cur) return;
    void ind.offsetWidth; // зафиксировать старое положение до включения перехода
    ind.classList.add("go"); place(cur);
  }).observe(box);
  if (from !== cur) queueMicrotask(() => requestAnimationFrame(() => {
    const pin = box.closest(".pin");
    if (pin) pin.classList.remove("fade"); // въезжает только то, что под вкладками
    for (let el = box.nextElementSibling; el; el = el.nextElementSibling)
      el.animate([{ opacity: 0, transform: "translateX(" + (cur > from ? 2.5 : -2.5) + "rem)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "cubic-bezier(.2,.7,.2,1)" });
  }));
}
export function tabs(opts, val, fn) {
  const box = h("div", { class: "tabs" });
  const cur = opts.findIndex(o => o[0] === val), key = opts.map(o => o[1]).join("|");
  for (const [v, label] of opts) box.append(h("button", { class: v === val ? "on" : "", onclick: () => fn(v) }, h("x-tx", null, label)));
  slideTabs(box, cur, tabAt.has(key) ? tabAt.get(key) : cur);
  tabAt.set(key, cur);
  return box;
}
export function group(title, open, ...rows) {
  const g = h("div", { class: "grp" + (open ? "" : " closed") });
  g.append(h("div", { class: "gh", onclick: () => g.classList.toggle("closed") }, h("span", null, title), h("span", { class: "car" }, "▾")));
  g.append(h("div", { class: "gb" }, ...rows));
  return g;
}
export const plain = (...rows) => h("div", { class: "grp" }, h("div", { class: "gb", style: "padding-top:.4rem" }, ...rows));
export function select(opts, val, fn, w) {
  const e = h("select", { style: w ? "width:" + w : "", onchange: () => fn(e.value) }, opts.map(([v, l]) => h("option", { value: v, selected: String(v) === String(val) }, l)));
  return e;
}
export function pickFile(accept, fn) {
  const f = h("input", { type: "file", accept, class: "hidden", onchange: () => { if (f.files[0]) fn(f.files[0]); f.remove(); } });
  document.body.append(f); f.click();
}
export async function upload(type, file, extra) {
  const r = await fetch("/api/import?type=" + type + "&name=" + encodeURIComponent(file.name) + (extra || ""), { method: "POST", headers: { "X-K": KEY }, body: file });
  let j = {}; try { j = await r.json(); } catch (e) {}
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
export const openUrl = url => api("openurl", { url }).catch(e => toast(e.message));
