// Roll log shared between the panel and the background page, and between players.
import OBR from "./obr.js";
export { OBR };
export const CHANNEL = "spheres-sheet/roll";
const LOG = "spheres-sheet/log/" + (OBR.isAvailable ? OBR.room.id : "test");
export const load = (k, other) => { try { return JSON.parse(localStorage.getItem(k)) ?? other; } catch { return other; } };
export const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage is blocked: nothing is kept */ } };
export const log = () => load(LOG, []);
export const isLog = key => key === LOG;

// Rolls arrive from other people's browsers, so keep only short text and numbers.
const text = (x, n) => String(x ?? "").slice(0, n);
export function clean(r) {
  if (!r || typeof r !== "object") return null;
  return { id: text(r.id, 40), who: text(r.who, 60), what: text(r.what, 90), total: Number.isFinite(r.total) ? r.total : null,
    detail: text(r.detail, 300), flag: text(r.flag, 60), secret: r.secret === true, at: Date.now() };
}
export function addToLog(r) {
  const all = log(); if (all.some(x => x.id === r.id)) return;
  save(LOG, [r, ...all].slice(0, 40));
}
export const clearLog = () => save(LOG, []);
