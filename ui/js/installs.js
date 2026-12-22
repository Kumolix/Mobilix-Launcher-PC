// Модель «установки»: версия + загрузчик (+Corelix) или сборка.
import { app, t, api, on, emit } from "./lib.js";

export const LOADERS = [["vanilla", "Vanilla"], ["fabric", "Fabric"], ["quilt", "Quilt"], ["forge", "Forge"], ["neoforge", "NeoForge"]];
export const loaderName = l => (LOADERS.find(x => x[0] === l) || LOADERS[0])[1];
export const vkey = (mc, l) => "ver:" + mc + "|" + (l || "vanilla");
export const CX = { mc: ["1.21.3"] };
export async function loadCorelix() { try { CX.mc = (await api("corelix/versions")).versions || CX.mc; } catch (e) {} }

export const instTitle = (mc, l, cx) => mc + (cx ? " • Corelix" : l && l !== "vanilla" ? " • " + loaderName(l) : "");
export const cxOn = s => !!(s.corelix && !s.build && s.selected && (!s.loader || s.loader === "vanilla") && CX.mc.includes(s.selected));
export const hasSel = () => !!(app.S.settings.selected || app.S.settings.build);

export function verTitle() {
  const s = app.S.settings;
  if (s.build) { const b = (s.builds || []).find(x => x.id === s.build); if (b) return b.name + " · " + instTitle(b.mc, b.loader); }
  if (!s.selected) return t("Выберите версию", "Pick a version");
  return instTitle(s.selected, s.loader, cxOn(s));
}
// состояние установки в очереди: "cur" качается сейчас, "queued" ждёт
export const verState = key => (app.STATUS.cur === key ? "cur" : (app.STATUS.queue || []).includes(key) ? "queued" : "");
