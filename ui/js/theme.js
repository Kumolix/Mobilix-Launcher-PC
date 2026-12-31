// Темы и стили оформления.
import { app, $, emit } from "./lib.js";

export const PAL = {
  "new-dark":  { bg: "#0C0D0F", bar: "#141518", drawer: "#111214", skinBg: "#131519", accent: "#4ADE80", text: "#F2F4F7", text2: "#C9CED6", dim: "#8A919C", line: "#25282D", line2: "#1B1D21", chip: "#24282E", chip2: "#1B1E23", accentDk: "#1F7A45", hint: "#5C636E" },
  "new-light": { bg: "#F4F5F7", bar: "#E9EBEE", drawer: "#FFFFFF", skinBg: "#E3E6EA", accent: "#1B7F3A", text: "#14171B", text2: "#2F353D", dim: "#626A75", line: "#D6DAE0", line2: "#E3E6EB", chip: "#DADDE3", chip2: "#CBCFD6", accentDk: "#1F7A45", hint: "#8E96A1" },
  "old-dark":  { bg: "#0B0F0C", bar: "#121A15", drawer: "#0F1712", skinBg: "#0E1F14", accent: "#43E06A", text: "#FFFFFF", text2: "#B8E6C4", dim: "#7FA08A", line: "#22332A", line2: "#1B2A20", chip: "#14301D", chip2: "#0F2416", accentDk: "#1B6E34", hint: "#58705F" },
  "old-light": { bg: "#F1F6F2", bar: "#E2EDE5", drawer: "#FFFFFF", skinBg: "#DCEBDF", accent: "#1B7F3A", text: "#10200F", text2: "#2B4B33", dim: "#5A7A62", line: "#CADBCE", line2: "#DCE8DF", chip: "#CFE3D4", chip2: "#BFD6C5", accentDk: "#1B6E34", hint: "#8AA391" },
};
// шесть базовых цветов своей темы; остальные оттенки считаются из них
export const BASE = [["bg", "Фон", "Background"], ["drawer", "Панели", "Panels"], ["skinBg", "Окно скина", "Skin window"], ["accent", "Акцент", "Accent"], ["text", "Текст", "Text"], ["chip", "Кнопки", "Buttons"]];

export function mix(a, b, k) {
  const p = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16));
  const A = p(a), B = p(b);
  return "#" + A.map((v, i) => Math.round(v + (B[i] - v) * k).toString(16).padStart(2, "0")).join("");
}
export function themeFrom(c) {
  return { bg: c.bg, bar: mix(c.bg, c.drawer, .5), drawer: c.drawer, skinBg: c.skinBg, accent: c.accent, text: c.text, text2: mix(c.text, c.bg, .2),
    dim: mix(c.text, c.bg, .5), line: mix(c.chip, c.bg, .5), line2: mix(c.chip, c.bg, .7), chip: c.chip, chip2: mix(c.chip, c.bg, .45),
    accentDk: mix(c.accent, c.bg, .5), hint: mix(c.text, c.bg, .65) };
}
export const lum = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255); return .2126 * r + .7152 * g + .0722 * b; };
export function curCustom() { const s = app.S.settings; return s.cSel >= 0 && s.cThemes && s.cThemes[s.cSel] ? s.cThemes[s.cSel] : null; }

export function setVars(p, custom) {
  const r = document.documentElement.style;
  for (const [k, v] of Object.entries(p)) r.setProperty("--" + k, v);
  const act = custom ? mix(p.accent, "#000000", .28) : "#2EA84F";
  r.setProperty("--act", act);
  r.setProperty("--hi", mix(act, p.accent, .55));
  r.setProperty("--shadow", (custom ? lum(p.bg) > .5 : app.S.settings.light) ? "rgba(0,0,0,.22)" : "rgba(0,0,0,.45)");
}

export function applyTheme() {
  const s = app.S.settings, cu = curCustom();
  const p = cu ? themeFrom(cu.colors) : PAL[(s.style === "old" ? "old" : "new") + "-" + (s.light ? "light" : "dark")];
  document.documentElement.style.setProperty("--z", String(Math.min(1.6, Math.max(.7, (s.uiScale || 100) / 100))));
  setVars(p, !!cu);
  const b = document.body.classList;
  b.toggle("no-aurora", !s.aurora && s.look !== "glass");
  b.toggle("look-min", s.look === "min");
  b.toggle("look-glass", s.look === "glass");
  b.toggle("text-bg", s.look === "glass" && s.textBg !== false);
  const tint = cu ? p.accent : null;
  if (window.ICON_TINT !== tint) { window.ICON_TINT = tint; emit("tint"); }
}
