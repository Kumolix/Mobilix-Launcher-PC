// Страница «Сеть»: ZeroTier One и ZeroTier Central.
import { app, h, t, api, save, refresh, toast, modal, row, sw, plain, openUrl, emit } from "../lib.js";
import { registerPage } from "../shell.js";
import { renderZt } from "../home.js";

let ZT = null, ztTimer = 0;
let ZTC = { nets: null, err: "", open: {}, mem: {} };
const redraw = () => { if (app.page === "net") app.renderPage(); };
const copy = (text, msg) => navigator.clipboard.writeText(text).then(() => toast(msg));
const fail = e => toast(e.message);

// Статус опрашивается тихо: страница перерисовывается, только если он реально изменился.
async function ztRefresh(force) {
  let n; try { n = await api("zt/status"); } catch (e) { n = { installed: false }; }
  const changed = JSON.stringify(n) !== JSON.stringify(ZT);
  ZT = n;
  if (changed || force === true) { redraw(); renderZt(); }
}
function ztSchedule() { clearTimeout(ztTimer); ztTimer = setTimeout(async () => { if (app.page === "net") { await ztRefresh(); ztSchedule(); } else ztTimer = 0; }, 5000); }

async function ztcLoad() {
  try { ZTC.nets = (await api("zt/central/networks")).nets; ZTC.err = ""; } catch (e) { ZTC.nets = []; ZTC.err = e.message; }
  redraw();
}
async function ztcMembers(id) {
  try { ZTC.mem[id] = (await api("zt/central/members?id=" + id)).members; } catch (e) { toast(e.message); ZTC.mem[id] = []; }
  redraw();
}
const reload = async () => { await refresh(); emit("state"); };

function centralBlock() {
  const s = app.S.settings, out = [];
  if (!s.ztApi) {
    const tk = h("input", { type: "password", placeholder: t("Токен с my.zerotier.com", "Token from my.zerotier.com"), style: "width:15.5rem", spellcheck: "false" });
    out.push(plain(row(t("Хозяин сети", "Network owner"), t("Чтобы создать свою сеть и настраивать её здесь, вставьте токен: my.zerotier.com → Account → API Access Tokens → New Token.", "To create and manage your own network here, paste a token: my.zerotier.com → Account → API Access Tokens → New Token."),
      tk,
      h("button", { class: "btn pri", onclick: async () => { try { await api("zt/central/token", { token: tk.value.trim() }); await reload(); ZTC.nets = null; redraw(); toast(t("Токен принят", "Token accepted")); } catch (e) { fail(e); } } }, t("Подключить", "Connect")),
      h("button", { class: "btn", onclick: () => openUrl("https://my.zerotier.com/account") }, t("Получить токен", "Get a token")))));
    return out;
  }
  if (ZTC.nets === null) { ZTC.nets = undefined; ztcLoad(); }
  const nm = h("input", { type: "text", placeholder: t("Название новой сети", "New network name"), maxlength: 32, style: "width:12.5rem" });
  out.push(plain(
    row(t("Моя сеть ZeroTier", "My ZeroTier network"), t("Создаётся закрытая сеть с адресами 10.x.x.x; вы автоматически входите в неё и разрешаетесь.", "A private network with 10.x.x.x addresses is created; you join it and get authorised automatically."),
      nm, h("button", { class: "btn pri", onclick: async () => { try { await api("zt/central/create", { name: nm.value.trim() }); await reload(); ZTC.nets = null; ztRefresh(true); toast(t("Сеть создана", "Network created")); } catch (e) { fail(e); } } }, t("Создать сеть", "Create network"))),
    row(t("Токен подключён", "Token connected"), ZTC.err || t("Управление сетями доступно.", "Network management is available."),
      h("button", { class: "btn", onclick: async () => { await api("zt/central/token", { token: "" }); await reload(); ZTC = { nets: null, err: "", open: {}, mem: {} }; redraw(); } }, t("Отключить", "Disconnect")))));
  for (const n of ZTC.nets || []) {
    const name = h("input", { type: "text", value: n.name, maxlength: 32, style: "width:10.5rem" });
    out.push(h("div", { class: "netnode", style: "gap:.5rem" },
      h("div", { class: "ti" }, h("b", null, n.name || n.id), h("span", null, n.id + (n.subnet ? " · " + n.subnet : "") + " · " + t("участников: ", "members: ") + n.members + (n.online ? " (" + n.online + " " + t("в сети", "online") + ")" : ""))),
      h("button", { class: "btn", onclick: () => copy(n.id, t("ID сети скопирован", "Network ID copied")) }, t("Копировать ID", "Copy ID")),
      h("button", { class: "btn", onclick: () => { ZTC.open[n.id] = !ZTC.open[n.id]; if (ZTC.open[n.id]) ztcMembers(n.id); else redraw(); } }, ZTC.open[n.id] ? t("Скрыть", "Hide") : t("Настроить", "Configure")),
      h("button", { class: "ib", title: t("Удалить сеть", "Delete network"), onclick: () => modal(t("Удалить сеть?", "Delete the network?"), h("p", null, (n.name || n.id) + " — " + t("сеть исчезнет у всех участников.", "the network disappears for everyone.")), [{ text: t("Отмена", "Cancel") }, { text: t("Удалить", "Delete"), cls: "dng", fn: async () => { try { await api("zt/central/delete", { id: n.id }); await reload(); ZTC.nets = null; ztRefresh(true); } catch (e) { fail(e); } } }]) }, "🗑")));
    if (!ZTC.open[n.id]) continue;
    const box = h("div");
    box.append(row(t("Название", "Name"), null, name, h("button", { class: "btn pri", onclick: async () => { try { await api("zt/central/update", { id: n.id, name: name.value.trim() }); await reload(); ZTC.nets = null; redraw(); } catch (e) { fail(e); } } }, t("Сохранить", "Save"))));
    box.append(row(t("Закрытая сеть", "Private network"), t("Новые участники входят только после вашего разрешения.", "New members join only after you authorise them."), sw(n.private, async v => { try { await api("zt/central/update", { id: n.id, private: v }); n.private = v; } catch (e) { fail(e); } })));
    const mems = ZTC.mem[n.id];
    box.append(row(t("Участники", "Members"), null, h("button", { class: "btn", onclick: () => ztcMembers(n.id) }, t("Обновить", "Refresh"))));
    if (!mems) box.append(h("div", { class: "empty" }, "…"));
    else if (!mems.length) box.append(h("div", { class: "empty" }, t("Пока никого. Друзья входят по ID сети, затем вы разрешаете их здесь.", "Nobody yet. Friends join with the network ID, then you authorise them here.")));
    for (const m of mems || []) box.append(row((m.online ? "● " : "○ ") + (m.name || m.node), m.node + (m.ips && m.ips[0] ? " · " + m.ips[0] : ""), sw(m.authorized, async v => { try { await api("zt/central/auth", { id: n.id, node: m.node, ok: v }); m.authorized = v; } catch (e) { fail(e); } })));
    out.push(plain(box));
  }
  return out;
}

registerPage("net", ["Игра по сети", "Online over LAN"], () => {
  if (!ZT) { ztRefresh(true).then(ztSchedule); return [h("div", { class: "empty" }, "…")]; }
  if (!ztTimer) ztSchedule();
  const s = app.S.settings, out = [];
  if (!ZT.installed) {
    out.push(plain(row("ZeroTier One", t("Игра по сети работает поверх приложения ZeroTier One (виртуальная локальная сеть, как Radmin). Установите его, запустите и вернитесь сюда.", "Online play runs on top of ZeroTier One (a virtual LAN, like Radmin). Install it, start it and come back here."),
      h("button", { class: "btn pri", onclick: async () => { try { await api("zt/install", {}); toast(t("Скачиваю и устанавливаю ZeroTier One — подтвердите запрос Windows", "Downloading and installing ZeroTier One — confirm the Windows prompt")); } catch (e) { fail(e); } } }, t("Установить", "Install")),
      h("button", { class: "btn", onclick: () => openUrl("https://www.zerotier.com/download/") }, t("Сайт", "Website")),
      h("button", { class: "btn", onclick: () => ztRefresh(true) }, t("Проверить", "Check")))));
    return out;
  }
  out.push(plain(row(ZT.running ? (ZT.online ? "● " + t("Узел ZeroTier в сети", "ZeroTier node online") : "… " + t("Узел подключается", "Node is connecting")) : "○ " + t("ZeroTier One не запущен", "ZeroTier One is not running"),
    ZT.running ? t("ID вашего узла: ", "Your node ID: ") + ZT.address : t("Запустите ZeroTier One (служба или значок в трее).", "Start ZeroTier One (the service or the tray icon)."),
    h("button", { class: "btn", onclick: () => ztRefresh(true) }, t("Обновить", "Refresh")))));
  const id = h("input", { type: "text", placeholder: t("ID сети (16 символов)", "Network ID (16 characters)"), maxlength: 16, spellcheck: "false", style: "width:13rem" });
  const nm = h("input", { type: "text", placeholder: t("Название", "Name"), maxlength: 24, style: "width:9.5rem" });
  out.push(plain(row(t("Добавить сеть", "Add a network"), t("ID создаёт хозяин сети на my.zerotier.com. После входа хозяин должен разрешить ваш узел.", "The network owner creates the ID on my.zerotier.com. After joining, the owner must authorise your node."),
    id, nm, h("button", { class: "btn pri", onclick: async () => { try { await api("zt/join", { id: id.value.trim(), name: nm.value.trim() }); await reload(); ztRefresh(true); toast(t("Готово", "Done")); } catch (e) { fail(e); } } }, t("Войти", "Join")))));
  out.push(...centralBlock());
  const joined = new Map((ZT.nets || []).map(n => [n.id, n]));
  const list = h("div", { style: "margin-top:.6rem" });
  for (const n of s.ztNets || []) {
    const j = joined.get(n.id), ip = j && j.ips && j.ips[0];
    list.append(h("div", { class: "netnode" }, h("div", { class: "st" + (j && j.status === "OK" ? " ok" : "") }),
      h("div", { class: "ti" }, h("b", null, n.name || n.id), h("span", null, n.id + " · " + (j ? (j.status === "OK" ? (ip || "") : j.status === "ACCESS_DENIED" ? t("хозяин ещё не разрешил вход", "owner has not authorised you yet") : j.status) : t("не подключён", "not joined")))),
      ip ? h("button", { class: "btn", onclick: () => copy(ip, t("IP скопирован", "IP copied")) }, t("Копировать IP", "Copy IP")) : null,
      j ? h("button", { class: "btn", onclick: async () => { await api("zt/leave", { id: n.id }); ztRefresh(true); } }, t("Выйти", "Leave")) : h("button", { class: "btn pri", onclick: async () => { try { await api("zt/join", { id: n.id, name: n.name }); ztRefresh(true); } catch (e) { fail(e); } } }, t("Войти", "Join")),
      h("button", { class: "ib", title: t("Забыть", "Forget"), onclick: async () => { await api("zt/leave", { id: n.id, forget: true }); await reload(); ztRefresh(true); } }, "✕")));
  }
  out.push(list);
  out.push(plain(row(t("Раздать мир друзьям", "Share my world"), t("В игре откройте мир для сети (Esc → Открыть для сети), затем скопируйте адрес и отправьте друзьям. Порт определяется по журналу игры.", "In the game choose Open to LAN, then copy the address and send it to friends. The port is read from the game log."),
    h("button", { class: "btn pri", onclick: async () => { try { const r = await api("zt/share"); await navigator.clipboard.writeText(r.text); toast(r.text + " — " + t("скопировано", "copied")); } catch (e) { fail(e); } } }, t("Копировать адрес", "Copy address")))));
  return out;
});
