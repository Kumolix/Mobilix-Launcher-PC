// Праздничные эффекты (тыквы и летучие мыши, снег, криперы, курицы).
import { app, $, forced } from "./lib.js";

export function season() {
  const q = forced("fx");
  if (q) return q;
  const d = new Date(), m = d.getMonth(), day = d.getDate();
  if ((m === 9 && day >= 24) || (m === 10 && day <= 7)) return "halloween";
  if ((m === 11 && day >= 25) || (m === 0 && day <= 8)) return "newyear";
  if (m === 4 && day >= 10 && day <= 24) return "mcbday";
  if ((m === 2 && day >= 25) || (m === 3 && day <= 8)) return "aprilfools";
  return null;
}
const SPR = {};
function sprite(kind, name) {
  const k = kind + name;
  if (!SPR[k]) { const pal = FX_PAL[kind][name]; pal.__fx = 1; SPR[k] = pixIcon(name, pal, 1); }
  return SPR[k];
}
const FX = { ps: [], kind: null, raf: 0, last: 0 };
function spawn(kind, w, h, top) {
  const r = Math.random, x = r() * w, y = top ? -24 : r() * h, ph = r() * 6;
  const mk = (name, size, vx, vy, bat) => ({ x, y, vx, vy, ph, size, bat: !!bat, c: sprite(kind, name) });
  if (kind === "newyear") return mk("SNOW", r() < .25 ? 14 : 8 + r() * 3, (r() - .5) * 14, 22 + r() * 28);
  if (kind === "mcbday") return mk("CREEPER", 13 + r() * 7, (r() - .5) * 8, 70 + r() * 60);
  if (kind === "aprilfools") return mk("CHICKEN", 18 + r() * 6, (r() - .5) * 20, 14 + r() * 14);
  if (r() < .33) { const p = mk("BAT", 20, (r() < .5 ? 1 : -1) * (30 + r() * 30), 0, true); p.y = r() * h * .7; return p; }
  return mk("PUMPKIN", 16 + r() * 8, (r() - .5) * 10, 16 + r() * 20);
}
function loop(now) {
  const cv = $("#fx"), kind = FX.kind;
  if (!kind || !app.S.settings.fxOn || document.hidden) {
    cv.getContext("2d").clearRect(0, 0, cv.width, cv.height); FX.raf = 0; return;
  }
  const w = innerWidth, hh = innerHeight;
  if (cv.width !== w || cv.height !== hh || !FX.ps.length) {
    cv.width = w; cv.height = hh;
    const per = kind === "newyear" ? 9000 : kind === "mcbday" ? 14000 : 20000;
    FX.ps = Array.from({ length: Math.max(6, Math.min(36, Math.round(w * hh / per / 3))) }, () => spawn(kind, w, hh, false));
  }
  const dt = FX.last && now - FX.last < 200 ? (now - FX.last) / 1000 : .016; FX.last = now;
  const x = cv.getContext("2d"); x.clearRect(0, 0, w, hh); x.imageSmoothingEnabled = false;
  x.globalAlpha = kind === "newyear" ? .82 : .92;
  FX.ps.forEach((p, i) => {
    p.ph += dt * (p.bat ? 5 : 1.5);
    p.x += p.vx * dt + (p.bat ? 0 : Math.sin(p.ph) * 8 * dt);
    p.y += p.vy * dt + (p.bat ? Math.sin(p.ph) * 30 * dt : 0);
    if (p.bat) { if (p.x < -30) p.x = w + 20; else if (p.x > w + 30) p.x = -20; }
    else if (p.y > hh + 24) FX.ps[i] = spawn(kind, w, hh, true);
    x.drawImage(p.c, p.x, p.y, p.size, p.size * p.c.height / p.c.width);
  });
  FX.raf = requestAnimationFrame(loop);
}
export function fxStart() {
  FX.kind = season();
  if (FX.kind && app.S.settings.fxOn && !FX.raf) { FX.ps = []; FX.raf = requestAnimationFrame(loop); }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && app.S) fxStart(); });
