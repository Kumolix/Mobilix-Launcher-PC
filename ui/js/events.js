// Живая связь с лаунчером: статус задач, журнал игры и «настройки изменились» приходят событиями.
import { app, KEY, emit, refresh } from "./lib.js";

let es = null, fails = 0, last = 0;

export function connectEvents(logFrom) {
  es = new EventSource("/api/events?k=" + encodeURIComponent(KEY) + (logFrom != null ? "&log=" + logFrom : ""));
  es.addEventListener("status", e => {
    fails = 0; last = Date.now();
    const prev = app.STATUS;
    app.STATUS = JSON.parse(e.data);
    emit("status", { prev, cur: app.STATUS });
  });
  es.addEventListener("rev", async e => {
    const d = JSON.parse(e.data);
    if (d.update !== undefined && (d.update || "") !== (app.S.update || "")) { app.S.update = d.update || ""; emit("update"); }
    if (d.rev !== app.rev) { await refresh().catch(() => {}); emit("state"); }
  });
  es.addEventListener("log", e => emit("log", JSON.parse(e.data)));
  es.onerror = () => {
    // EventSource переподключается сам; если сервера нет долго — лаунчер закрыт, закрываем окно
    if (++fails >= 8) { try { window.close(); } catch (e) {} }
  };
}
export const lastEventAt = () => last;
