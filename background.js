// Runs for everyone in the room, even while the panel is closed: shows rolls, draws on tokens, keeps the turn order, and passes damage on to the sheet.
import { OBR, CHANNEL, DO, TOKEN, FIGHT, FOES, clean, addToLog } from "./shared.js";
import { link, send, charId, publish, SUMMARY } from "./sheet.js";
import { newest, cleanToken, cleanFight, change, upNext, conditionBoxes, noFight } from "./rules.js";
import { parts, PART } from "./draw.js";
import { useSize } from "./size.js";

let gm = false, me = "", connection = "", ready = false, items = [], foes = false, fight = noFight(), sheet = null, wasSoon = false;
const tell = (data, destination = "ALL") => OBR.broadcast.sendMessage(DO, data, { destination });
const note = (message, kind = "DEFAULT") => OBR.notification.show(message, kind);
/** Runs jobs one after another, so two changes never overwrite each other. */
function line() { let last = Promise.resolve(); return job => (last = last.then(job).catch(e => console.error("Spheres Sheet:", e))); }
const onMap = line(), onFight = line(), onSheet = line();

async function fromGm(id) { return id === connection ? gm : (await OBR.party.getPlayers()).some(p => p.connectionId === id && p.role === "GM"); }

// ---------- drawing on tokens ----------
const drawn = new Map();   // token id -> { sign, ids }
let waiting = false;
function redraw() { if (!waiting) { waiting = true; onMap(async () => { waiting = false; if (ready) await paint(); }); } }
async function paint() {
  const dpi = await OBR.scene.grid.getDpi(), add = [], gone = [], seen = new Set();
  for (const item of items) {
    const t = item.type === "IMAGE" && cleanToken(item.metadata[TOKEN]); if (!t || (!gm && !item.visible)) continue;
    const want = parts(item, t, dpi, { gm, foes });
    // Where the token stands does not matter: what is attached moves along with it.
    const sign = JSON.stringify(parts({ ...item, position: { x: 0, y: 0 } }, t, dpi, { gm, foes })), old = drawn.get(item.id); seen.add(item.id);
    if (old?.sign === sign) continue;
    if (old) gone.push(...old.ids);
    const now = new Date().toISOString(), made = want.map((p, i) => ({ id: crypto.randomUUID(), createdUserId: OBR.player.id, lastModified: now, lastModifiedUserId: OBR.player.id, zIndex: Date.now() + i, ...p }));
    add.push(...made); drawn.set(item.id, { sign, ids: made.map(x => x.id) });
  }
  for (const [id, old] of drawn) if (!seen.has(id)) { gone.push(...old.ids); drawn.delete(id); }
  if (gone.length) await OBR.scene.local.deleteItems(gone);
  if (add.length) await OBR.scene.local.addItems(add);
}
async function openScene(isReady) {
  ready = isReady; drawn.clear(); items = []; if (!ready) return;
  await onMap(async () => { const old = await OBR.scene.local.getItems(x => x.metadata[PART]); if (old.length) await OBR.scene.local.deleteItems(old.map(x => x.id)); });
  items = await OBR.scene.items.getItems(); redraw(); copySheets();
}

// ---------- the GM's copy: player tokens follow the players' sheets ----------
function copySheets() {
  if (gm && ready) onMap(async () => {
    const all = newest([await OBR.player.getMetadata(), ...(await OBR.party.getPlayers()).map(p => p.metadata)].map(m => m?.[SUMMARY])), by = Object.fromEntries(all.map(s => [s.char, cleanToken({ ...s, kind: "pc" })]));
    const old = items.filter(i => { const s = by[i.metadata[TOKEN]?.char]; return s && JSON.stringify(s) !== JSON.stringify(cleanToken(i.metadata[TOKEN])); });
    if (old.length) await OBR.scene.items.updateItems(old.map(i => i.id), list => { for (const i of list) i.metadata[TOKEN] = by[i.metadata[TOKEN].char]; });
  });
}
/** One token per character on each map: a new one takes over from the old. */
async function claim(token, char) {
  const all = await OBR.scene.items.getItems(); if (all.find(i => i.id === token)?.type !== "IMAGE") return;
  const old = all.filter(i => i.id !== token && i.metadata[TOKEN]?.kind === "pc" && i.metadata[TOKEN].char === char).map(i => i.id);
  await OBR.scene.items.updateItems([token, ...old], list => { for (const i of list) if (i.id === token) i.metadata[TOKEN] = { kind: "pc", char, name: "Someone", max: 1, hp: 1 }; else delete i.metadata[TOKEN]; });
  items = await OBR.scene.items.getItems(); copySheets();
}

// ---------- turn order. Only the GM's screen writes it ----------
function order(c) {
  onFight(async () => { const f = cleanFight((await OBR.room.getMetadata())[FIGHT]), next = change(f, c); if (next !== f) await OBR.room.setMetadata({ [FIGHT]: next }); });
}
async function turn(f) {
  const before = fight; fight = f;
  if (before.now === f.now && before.on === f.on && before.round === f.round) return;
  const mine = await charId(), now = f.on && f.list.find(e => e.id === f.now), up = mine && now?.char === mine, next = upNext(f, true), soon = mine && !up && next?.char === mine;
  if (up) note(`Your turn, ${now.name}. Round ${f.round}.`, "SUCCESS"); else if (soon && !wasSoon) note(`You're up next, ${next.name}.`, "INFO");
  wasSoon = !!soon;
  await OBR.action.setBadgeText(up ? "Turn" : soon ? "Next" : undefined);
}

// ---------- my sheet ----------
async function gotSheet(s) { sheet = s; await publish(s); }
function sheetJob(id, make) {
  onSheet(async () => {
    try {
      if (!sheet) sheet = await send();
      const c = make(sheet); if (c) await gotSheet(await send(c, id));
      await tell({ do: "fresh" }, "LOCAL"); await tell({ do: "did", id, ok: true });
    } catch (e) { sheet = null; await tell({ do: "did", id, ok: false, error: e.fromSheet ? e.message : "The sheet could not be reached." }); }
  });
}
const report = () => { if (link()) onSheet(async () => gotSheet(await send())); };

// ---------- messages ----------
async function hear({ data: d, connectionId }) {
  if (!d || typeof d !== "object") return;
  const boss = await fromGm(connectionId), mine = await charId();
  if (d.do === "sheet" && connectionId === connection) sheet = d.sheet;                              // my panel just read it
  if (boss && mine && d.to === mine) {
    if (d.do === "hurt" && ["damage", "heal", "temp"].includes(d.kind)) sheetJob(d.id, () => ({ type: d.kind, amount: d.amount }));
    if (d.do === "condition") sheetJob(d.id, s => { const b = conditionBoxes(s).find(x => x.name === d.name); if (!b) throw Object.assign(new Error("That condition is not on the sheet."), { fromSheet: true }); return b.on === d.on ? null : { type: "toggle", cell: b.cell, on: d.on === true }; });
  }
  if (boss && d.do === "report") report();
  if (boss && d.do === "ask" && mine && Array.isArray(d.chars) && d.chars.includes(mine)) note(`The GM asks for a ${String(d.save).slice(0, 12)} save.`, "INFO");
  if (boss && d.do === "called") note("Roll initiative!", "INFO");
  if (!gm) return;
  if (d.do === "claim" && ready && /^[0-9a-f]{16}$/.test(d.char)) claim(String(d.token), d.char);
  if (d.do === "fight" && connectionId === connection) order(d);
  if (d.do === "init" && /^[0-9a-f]{16}$/.test(d.char)) onFight(async () => {
    // Once the fight has started, a second roll does not move anyone. The GM can still type a new number.
    const f = cleanFight((await OBR.room.getMetadata())[FIGHT]); if (f.on && f.list.some(e => e.id === d.char)) return;
    await OBR.room.setMetadata({ [FIGHT]: change(f, { act: "put", entry: { id: d.char, char: d.char, name: d.name, total: d.total, mod: d.mod } }) });
  });
}
function roll({ data, connectionId }) {
  const r = clean(data); if (!r || r.to === "me" || (r.to === "gm" && !gm && connectionId !== connection)) return;
  addToLog(r); note(`${r.who}: ${r.what}${r.total === null ? "" : " = " + r.total}${r.flag ? " (" + r.flag + ")" : ""}${r.to === "gm" ? " [GM only]" : ""}`);
}

OBR.onReady(async () => {
  useSize().catch(e => console.error("Spheres Sheet:", e));   // so the panel opens at the size it was left
  [gm, connection] = [await OBR.player.getRole() === "GM", await OBR.player.getConnectionId()];
  OBR.broadcast.onMessage(CHANNEL, roll); OBR.broadcast.onMessage(DO, hear);
  OBR.player.onChange(p => { if (gm !== (p.role === "GM")) { gm = p.role === "GM"; redraw(); } copySheets(); });
  OBR.party.onChange(copySheets);
  const room = m => { const was = foes; foes = m[FOES] === true; if (was !== foes) redraw(); turn(cleanFight(m[FIGHT])); };
  OBR.room.onMetadataChange(room); room(await OBR.room.getMetadata());
  OBR.scene.items.onChange(x => { items = x; redraw(); });
  OBR.scene.onReadyChange(openScene); await openScene(await OBR.scene.isReady());

  const icon = new URL("icon.svg", location.href).href, image = [{ key: "type", value: "IMAGE" }];
  await OBR.contextMenu.create({ id: "spheres-sheet/mine", icons: [{ icon, label: "This is my character", filter: { min: 1, max: 1, every: image } }], onClick: async c => {
    const char = await charId(); if (!char) return note("Add your link code in the Spheres Sheet panel first.", "WARNING");
    await tell({ do: "claim", token: c.items[0].id, char });
  } });
  await OBR.contextMenu.create({ id: "spheres-sheet/targets", icons: [{ icon, label: "Health and conditions", filter: { min: 1, roles: ["GM"], every: image } }], onClick: async c => {
    await OBR.player.select(c.items.map(i => i.id), true); try { localStorage.setItem("spheres-sheet/open", '"Targets"'); } catch { /* the panel opens on its usual page */ } await OBR.action.open();
  } });
  if (link()) report();
});
