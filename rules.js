// The table's rules and data shapes. No page or Owlbear code in here, so it can be tested on its own.
export const SAVES = ["Fortitude", "Reflex", "Will"];
export const CONDITIONS = ["Bleeding", "Blinded", "Confused", "Cowering", "Dazed", "Dazzled", "Deafened", "Entangled", "Exhausted", "Fascinated", "Fatigued", "Frightened", "Grappled", "Helpless", "Invisible", "Nauseated", "Panicked", "Paralyzed", "Pinned", "Prone", "Shaken", "Sickened", "Staggered", "Stunned"];

// Everything below can arrive from someone else's browser, so only short text and sensible numbers get through.
const text = (x, n) => String(x ?? "").slice(0, n);
const whole = (x, other = 0) => typeof x === "number" && Number.isFinite(x) ? Math.max(-9999, Math.min(9999, Math.trunc(x))) : other;
const known = x => Array.isArray(x) ? CONDITIONS.filter(c => x.includes(c)) : [];
const saves = x => Object.fromEntries(SAVES.map(s => [s, whole(x?.[s])]));

/** What the rest of the table gets to know about a character. The link code itself is never in here. */
export function summary(sheet, char) {
  const [now, max] = String(sheet.hp).split("/").map(x => parseInt(x, 10)), skill = n => sheet.skills.find(s => s.name === n)?.total ?? 0;
  return cleanSummary({ char, name: sheet.name, classes: sheet.classes, max, hp: now - sheet.temp + sheet.nonlethal, temp: sheet.temp, nonlethal: sheet.nonlethal,
    ac: sheet.ac, touch: sheet.touch, flat: sheet.flat, cmd: sheet.cmd, init: sheet.initiative, saves: sheet.saves, focus: sheet.focus, points: sheet.magic.left, pointsMax: sheet.magic.total,
    perception: skill("Perception"), motive: skill("Sense Motive"), conditions: activeConditions(sheet), at: Date.now() });
}
/** Entangled, Blinded and Dazzled are with the ordinary switches on the sheet. */
export const conditionBoxes = sheet => [...(sheet.conditions || []), ...sheet.toggles].filter(t => CONDITIONS.includes(t.name));
export const activeConditions = sheet => conditionBoxes(sheet).filter(t => t.on).map(t => t.name);
export function cleanSummary(x) {
  if (!x || typeof x !== "object" || !/^[0-9a-f]{16}$/.test(x.char)) return null;
  const o = { char: x.char, name: text(x.name, 60) || "Someone", classes: text(x.classes, 60), saves: saves(x.saves), focus: x.focus === true, conditions: known(x.conditions), at: Number.isFinite(x.at) ? x.at : 0 };
  for (const k of ["hp", "max", "temp", "nonlethal", "ac", "touch", "flat", "cmd", "init", "points", "pointsMax", "perception", "motive"]) o[k] = whole(x[k]);
  return o;
}

/** One summary per character. When two browsers are linked to the same sheet, the latest reading counts. */
export function newest(list) {
  const by = new Map(); for (const s of list.map(cleanSummary)) if (s && !(by.get(s.char)?.at > s.at)) by.set(s.char, s);
  return [...by.values()];
}

/** What is stored on a token: a monster with its own numbers, or a player character that copies the sheet. */
export function cleanToken(x) {
  if (!x || typeof x !== "object") return null;
  if (x.kind === "pc") { const s = cleanSummary(x); if (!s) return null; const { at, ...rest } = s; return { ...rest, kind: "pc" }; }   // the time is left out, so a token only changes when a number does
  if (x.kind !== "foe") return null;
  return { kind: "foe", name: text(x.name, 60), hp: whole(x.hp), max: Math.max(1, whole(x.max, 1)), temp: Math.max(0, whole(x.temp)), ac: whole(x.ac, 10), init: whole(x.init), saves: saves(x.saves), conditions: known(x.conditions) };
}

export const share = (n, how) => ({ full: n, half: Math.floor(n / 2), quarter: Math.floor(n / 4), double: n * 2, none: 0 })[how] ?? 0;
/** Temporary hit points go first. Healing stops at full. Returns a changed copy. */
export function hit(t, kind, n) {
  if (kind === "temp") return { ...t, temp: n };
  if (kind === "heal") return { ...t, hp: Math.max(t.hp, Math.min(t.max, t.hp + n)) };
  const soaked = Math.min(t.temp, n); return { ...t, temp: t.temp - soaked, hp: t.hp - (n - soaked) };
}
export const state = t => t.hp < 0 ? "Down" : t.hp === 0 ? "Disabled" : t.nonlethal > t.hp ? "Knocked out" : t.nonlethal && t.nonlethal === t.hp ? "Staggered" : "";
/** A natural 20 always saves and a natural 1 always fails. */
export const saved = (natural, total, dc) => natural === 20 || (natural !== 1 && total >= dc);

// ---------- turn order ----------
export const noFight = () => ({ on: false, round: 0, now: "", list: [] });
export function cleanFight(x) {
  if (!x || !Array.isArray(x.list)) return noFight();
  const list = x.list.slice(0, 60).map(e => ({ id: text(e?.id, 60), name: text(e?.name, 40), total: whole(e?.total), mod: whole(e?.mod), ...(e?.char && { char: text(e.char, 16) }), ...(e?.token && { token: text(e.token, 60) }), ...(e?.hide === true && { hide: true }) })).filter(e => e.id);
  return { on: x.on === true && list.length > 0, round: Math.max(0, whole(x.round)), now: text(x.now, 60), list };
}
/** Higher total first. On a tie the higher modifier goes first. Someone already in the list is moved, not doubled. */
export function put(f, e) {
  const list = f.list.filter(x => x.id !== e.id), i = list.findIndex(x => x.total < e.total || (x.total === e.total && x.mod < e.mod));
  list.splice(i < 0 ? list.length : i, 0, e); return { ...f, list };
}
export const start = f => f.list.length ? { ...f, on: true, round: 1, now: f.list[0].id } : f;
export function step(f, by = 1) {
  if (!f.on || !f.list.length) return f;
  const i = f.list.findIndex(e => e.id === f.now) + by, n = f.list.length;
  if (i < 0) return f.round > 1 ? { ...f, round: f.round - 1, now: f.list[n - 1].id } : f;
  return i >= n ? { ...f, round: f.round + 1, now: f.list[0].id } : { ...f, now: f.list[i].id };
}
export function drop(f, id) {
  const moved = f.on && f.now === id ? step(f) : f, list = f.list.filter(e => e.id !== id);
  return list.length ? { ...moved, list } : noFight();
}
/** For someone who waited: they act right now, just before whoever was up, and stay there. */
export function actNow(f, id) {
  const e = f.list.find(x => x.id === id); if (!f.on || !e || id === f.now) return f;
  const list = f.list.filter(x => x.id !== id), at = list.findIndex(x => x.id === f.now);
  list.splice(at, 0, { ...e, total: list[at].total, mod: list[at].mod }); return { ...f, list, now: id };
}
/** Who is next. Players pass true, so a hidden monster is not given away by the name after it. */
export function upNext(f, skipHidden = false) {
  const i = f.list.findIndex(e => e.id === f.now), after = [...f.list.slice(i + 1), ...f.list.slice(0, i)];
  return f.on && i >= 0 ? after.find(e => !skipHidden || !e.hide) || null : null;
}
/** One change to the turn order, as sent by the GM's panel. */
export function change(f, c) {
  switch (c.act) {
    case "call": return noFight();
    case "put": return put(f, cleanFight({ list: [c.entry] }).list[0]);
    case "start": return start(f);
    case "next": return step(f);
    case "back": return step(f, -1);
    case "drop": return drop(f, c.id);
    case "now": return actNow(f, c.id);
    case "total": { const e = f.list.find(x => x.id === c.id); return e ? put(f, { ...e, total: whole(c.total) }) : f; }
    case "hide": return { ...f, list: f.list.map(({ hide, ...e }) => e.id === c.id ? (hide ? e : { ...e, hide: true }) : hide ? { ...e, hide } : e) };
    default: return f;
  }
}

// ---------- size of the panel ----------
export const usual = { w: 400, h: 660 };
const between = (x, low, high, other) => Number.isFinite(x) ? Math.round(Math.max(low, Math.min(high, x))) : other;
/** Keeps the panel usable and its corner on the screen. */
export function fit(s, screen) { return { w: between(s?.w, 320, Math.max(400, screen.w - 120), usual.w), h: between(s?.h, 360, Math.max(400, screen.h - 220), usual.h) }; }
