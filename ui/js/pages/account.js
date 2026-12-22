// Страница «Аккаунт»: вход (автономный / Ely.by) и скин.
import { app, h, t, api, save, refresh, toast, modal, row, seg, group, pickFile, KEY, emit } from "../lib.js";
import { registerPage } from "../shell.js";

async function reloadAll() { await refresh(); emit("state"); app.renderPage(); }

function elyForm() {
  const u = h("input", { type: "text", placeholder: t("Логин или e-mail", "Login or e-mail"), style: "width:100%;margin-bottom:.5rem", spellcheck: "false" });
  const p = h("input", { type: "password", placeholder: t("Пароль", "Password"), style: "width:100%;margin-bottom:.5rem" });
  const c = h("input", { type: "text", placeholder: t("Код двухфакторной защиты", "Two-factor code"), style: "width:100%;display:none", spellcheck: "false" });
  const msg = h("p", { style: "color:#ff7d80;margin-top:.4rem" });
  const body = h("div", null, h("p", null, t("Пароль передаётся только на сервер Ely.by и нигде не сохраняется.", "The password goes only to Ely.by and is never stored.")), u, p, c, msg);
  const close = modal(t("Вход через Ely.by", "Sign in with Ely.by"), body, [{ text: t("Отмена", "Cancel") }]);
  const btn = h("button", { class: "btn pri", onclick: async () => {
    btn.disabled = true; msg.textContent = "";
    try {
      await api("account/ely", { user: u.value.trim(), pass: p.value, code: c.value.trim() });
      close(); await reloadAll(); toast(t("Вход выполнен", "Signed in"));
    } catch (e) {
      if (e.message === "2FA") { c.style.display = "block"; msg.textContent = t("Введите код из приложения", "Enter the code from your app"); }
      else msg.textContent = e.message;
      btn.disabled = false;
    }
  } }, t("Войти", "Sign in"));
  body.parentElement.querySelector(".mbtns").append(btn);
  setTimeout(() => u.focus(), 50);
}

registerPage("account", ["Аккаунт", "Account"], () => {
  const s = app.S.settings, acc = app.S.account || {}, ely = acc.type === "ely";
  const nick = h("input", { type: "text", value: s.nick, maxlength: 16, spellcheck: "false", style: "width:14rem", disabled: ely });
  const out = [];
  out.push(group(t("Вход", "Sign in"), true,
    row(t("Текущий вход", "Current sign-in"), ely ? t("Игра запускается с вашим аккаунтом Ely.by, скин берётся с Ely.by.", "The game starts with your Ely.by account; the skin comes from Ely.by.") : t("Автономный режим: игра запускается без аккаунта.", "Offline mode: the game starts without an account."),
      h("span", { class: "tag" }, ely ? "Ely.by" : t("Автономный", "Offline"))),
    acc.ely ? row(t("Режим", "Mode"), t("Переключение без выхода из аккаунта.", "Switch without signing out."),
      seg([["offline", t("Автономный", "Offline")], ["ely", "Ely.by"]], ely ? "ely" : "offline", async v => { await api("account/mode", { mode: v }); await reloadAll(); })) : null,
    row(t("Ник", "Nickname"), ely ? acc.name : t("3–16 символов: латиница, цифры и _.", "3–16 characters: Latin letters, digits and _."),
      nick, h("button", { class: "btn pri", disabled: ely, onclick: async () => { await save({ nick: nick.value }); emit("state"); app.renderPage(); } }, t("Применить", "Apply"))),
    acc.ely
      ? row("Ely.by", t("Выйти из аккаунта", "Sign out"), h("button", { class: "btn dng", onclick: async () => { await api("account/logout", {}); await reloadAll(); } }, t("Выйти", "Sign out")))
      : row("Ely.by", t("Войти через аккаунт Ely.by", "Sign in with your Ely.by account"), h("button", { class: "btn pri", onclick: elyForm }, t("Войти", "Sign in"))),
    row("Microsoft", t("Вход через Microsoft пока недоступен в этой версии.", "Microsoft sign-in is not available in this version yet."), h("button", { class: "btn", disabled: true }, t("Недоступно", "Unavailable")))));

  const src = ely ? "ely" : s.skinSrc;
  const skinSeg = seg([["mojang", "Mojang"], ["ely", "Ely.by"], ["file", t("Файл", "File")]], src, async v => { await save({ skinSrc: v }); emit("state"); app.renderPage(); });
  if (ely) skinSeg.querySelectorAll("button").forEach(b => b.disabled = true);
  const rows = [row(t("Источник скина", "Skin source"),
    ely ? t("Заблокирован: при входе через Ely.by используется скин вашего аккаунта.", "Locked: with an Ely.by sign-in your account skin is used.") : t("Скин показывается в лаунчере. В автономной игре он не применяется.", "Shown in the launcher. It is not applied in offline play."), skinSeg)];
  if (src === "file") {
    rows.push(row(t("Свой скин", "Custom skin"), t("PNG 64×64 или 64×32", "PNG 64×64 or 64×32"), h("button", { class: "btn", onclick: () => pickFile("image/png", async f => {
      const r = await fetch("/api/skin/import", { method: "POST", headers: { "X-K": KEY }, body: await f.arrayBuffer() });
      if (!r.ok) { try { toast((await r.json()).error); } catch (x) {} return; }
      await reloadAll(); toast(t("Скин загружен", "Skin imported"));
    }) }, t("Выбрать файл…", "Choose file…"))));
  } else {
    const sn = h("input", { type: "text", value: ely ? acc.name : s.skinNick, placeholder: t("ник другого игрока", "another player's nickname"), maxlength: 16, spellcheck: "false", style: "width:14rem", disabled: ely });
    rows.push(row(t("Ник для скина", "Skin nickname"), ely ? null : t("Пусто — скин вашего ника. Можно вписать ник любого игрока.", "Empty — your own nickname's skin. You can use any player's nickname."),
      sn, h("button", { class: "btn pri", disabled: ely, onclick: async () => { await save({ skinNick: sn.value.trim() }); emit("state"); toast(t("Готово", "Done")); } }, t("Показать", "Show"))));
  }
  rows.push(row(t("Модель рук", "Arm model"), null,
    seg([[0, t("Авто", "Auto")], [1, t("Широкие", "Wide")], [2, t("Тонкие", "Slim")]], s.skinModel, async v => { await save({ skinModel: +v }); emit("state"); })));
  out.push(group(t("Скин", "Skin"), true, ...rows));
  return out;
});
