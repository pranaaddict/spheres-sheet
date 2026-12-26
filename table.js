// The pages about the whole table: turn order, targets and party. They need an Owlbear room.
import { OBR, DO, TOKEN, FIGHT, FOES } from "./shared.js";
import { SUMMARY, charId } from "./sheet.js";
import { SAVES, CONDITIONS, newest, cleanToken, cleanFight, noFight, hit, share, saved, state, upNext } from "./rules.js";
import { check, signed } from "./dice.js";
import { el, button, onOff, status, dim, bar, stat, field, got, setField, number } from "./ui.js";

export const room = { on: false, gm: false, me: "", picked: [], fight: noFight(), foes: false, party: [], items: [] };
let redraw = () => {}, roll = () => {}, group = null;
const waiting = new Map();   // changes sent to a player's sheet that have not been confirmed yet
const tell = (data, destination = "ALL") => OBR.broadcast.sendMessage(DO, data, { destination });
const order = c => tell({ do: "fight", ...c }, "LOCAL");
const safely = f => async (...x) => { try { await f(...x); } catch (e) { console.error(e); status("Owlbear did not accept that. Is a scene open?", "bad"); } };
const nameOf = (i, t) => t?.name || i.text?.plainText?.trim() || i.name;

export async function startTable(hooks) {
  redraw = hooks.redraw; roll = hooks.roll;
  const fill = async () => {
    room.me = await charId();
    room.party = newest([{ metadata: await OBR.player.getMetadata() }, ...await OBR.party.getPlayers()].map(p => p.metadata?.[SUMMARY])).map(p => ({ ...p, here: true }));
    const seen = new Set(room.party.map(p => p.char));
    for (const i of room.items) { const t = cleanToken(i.metadata[TOKEN]); if (t?.kind === "pc" && t.name !== "Someone" && !seen.has(t.char)) { seen.add(t.char); room.party.push(t); } }
    redraw(true);
  };
  const scene = async ready => { room.items = ready ? await OBR.scene.items.getItems() : []; await fill(); };
  const meta = m => { room.fight = cleanFight(m[FIGHT]); room.foes = m[FOES] === true; redraw(true); };
  room.on = true; room.gm = await OBR.player.getRole() === "GM"; room.picked = await OBR.player.getSelection() || [];
  OBR.player.onChange(p => { room.gm = p.role === "GM"; const now = p.selection || [], same = String(now) === String(room.picked); room.picked = now; if (!same && group && !group.busy) group = null; fill(); });
  OBR.party.onChange(fill); OBR.room.onMetadataChange(meta); meta(await OBR.room.getMetadata());
  OBR.scene.items.onChange(x => { room.items = x; fill(); }); OBR.scene.onReadyChange(scene); await scene(await OBR.scene.isReady());
  OBR.broadcast.onMessage(DO, ({ data: d }) => {
    if (d?.do === "fresh") hooks.reread();
    if (d?.do === "did" && waiting.has(d.id)) { const w = waiting.get(d.id); waiting.delete(d.id); clearTimeout(w.timer); status(d.ok === true ? `${w.name}'s sheet is up to date.` : `${w.name}'s sheet was not changed: ${String(d.error).slice(0, 120)}`, d.ok === true ? "" : "bad"); }
  });
}

/** Sends a change to the player whose sheet it is. Their own browser saves it. */
async function toSheet(char, name, data) {
  const id = crypto.randomUUID();
  waiting.set(id, { name, timer: setTimeout(() => { waiting.delete(id); status(`No answer from ${name}'s player. Check their sheet before trying again.`, "bad"); }, 60000) });
  status(`Sending to ${name}'s sheet…`, "busy"); await tell({ ...data, to: char, id });
}
const chosen = () => room.items.filter(i => room.picked.includes(i.id) && i.type === "IMAGE").map(i => ({ id: i.id, item: i, t: cleanToken(i.metadata[TOKEN]) }));
const tracked = () => chosen().filter(x => x.t);
const editTokens = (ids, f) => OBR.scene.items.updateItems(ids, list => { for (const i of list) { const t = cleanToken(i.metadata[TOKEN]); if (t?.kind === "foe") i.metadata[TOKEN] = f(t); } });
/** jobs: [{ id, t, n }]. Monsters change on the map, characters on their sheet. */
async function apply(jobs, kind) {
  const pcs = new Map(), by = {}; for (const j of jobs) if (j.n > 0 || kind === "temp") j.t.kind === "pc" ? pcs.set(j.t.char, j) : by[j.id] = j.n;
  const ids = Object.keys(by);
  if (ids.length) await OBR.scene.items.updateItems(ids, list => { for (const i of list) { const t = cleanToken(i.metadata[TOKEN]); if (t?.kind === "foe") i.metadata[TOKEN] = hit(t, kind, by[i.id]); } });
  if (ids.length) status(`${kind === "damage" ? "Damaged" : kind === "heal" ? "Healed" : "Set for"} ${ids.length} monster${ids.length > 1 ? "s" : ""}.`);
  for (const j of pcs.values()) await toSheet(j.t.char, j.t.name, { do: "hurt", kind, amount: j.n });
}

/** Buttons under a damage roll, for the GM. */
export function damageButtons(entry) {
  if (!room.gm || !entry.damage || !(entry.total > 0)) return null;
  const use = how => safely(async () => { const x = tracked(); if (!x.length) return status("Select tokens on the map first. Monsters need their numbers, on the Targets page.", "bad"); await apply(x.map(y => ({ ...y, n: share(entry.total, how) })), "damage"); });
  return el("div", { className: "row small" }, el("span", { className: "dim" }, "Selected take"), [["Full", "full"], ["Half", "half"], ["Quarter", "quarter"], ["Double", "double"]].map(([l, h]) => button(l, use(h), { title: `${share(entry.total, h)} damage` })),
    button("By save", () => { setField("saveDamage", entry.total); room.open("Targets"); }, { title: "Everyone saves, then takes full or half" }));
}

/** A roll came in, from here or from someone else. */
export function heard(entry) {
  if (!entry) return;
  const row = group && entry.save === group.save && entry.char && group.rows.find(r => r.t.char === entry.char && r.total === null);
  if (row) { settle(row, entry.natural, entry.total); redraw(true); }
}
export const sendInitiative = (name, total, mod) => { if (room.on && room.me) tell({ do: "init", char: room.me, name, total, mod }); };
export const claimToken = safely(async () => {
  const x = chosen(); if (x.length !== 1) return status("Select your token on the map first, just the one.", "bad");
  if (!room.me) return status("Add your link code first.", "bad");
  if (!room.gm && !(await OBR.party.getPlayers()).some(p => p.role === "GM")) return status("Your GM needs to be in the room for this.", "bad");
  await tell({ do: "claim", token: x[0].id, char: room.me }); status("That token now follows your sheet.");
});

// ---------- group saves ----------
function settle(r, natural, total) { r.natural = natural; r.total = total; r.ok = saved(natural, total, group.dc); r.how = r.ok ? group.half ? "half" : "none" : "full"; }
const rollFor = r => { const x = check(r.t.saves[group.save] + group.bonus); settle(r, x.natural, x.total); };
const startSaves = safely(async () => {
  const x = tracked(); if (!x.length) return status("Select tokens with numbers first.", "bad");
  const dc = number("dc", 1, 99, "DC"); if (dc === null) return;
  const bonus = number("saveBonus", -20, 20, "Bonus", "0"); if (bonus === null) return;
  const damage = number("saveDamage", 0, 9999, "Damage", "0"); if (damage === null) return;
  const seen = new Set(), rows = x.filter(y => y.t.kind === "foe" || (!seen.has(y.t.char) && seen.add(y.t.char))).map(y => ({ ...y, name: nameOf(y.item, y.t), total: null, how: "none" }));
  group = { save: got("save", "Reflex"), half: got("saveHalf", "half") === "half", dc, bonus, damage, rows };
  rows.filter(r => r.t.kind === "foe").forEach(rollFor);
  const chars = rows.filter(r => r.t.kind === "pc").map(r => r.t.char); if (chars.length) await tell({ do: "ask", save: group.save, chars });
  redraw();
});
function savesCard() {
  const pick = (key, first, list) => el("select", { ariaLabel: key, onchange: e => setField(key, e.target.value) }, list.map(([v, l]) => el("option", { value: v, selected: got(key, first) === v }, l)));
  const num = (key, label, first) => el("label", {}, label, field(key, label, { type: "number" }, first)), g = group;
  return el("div", { className: "card" }, el("strong", {}, "Everyone selected saves"),
    el("div", { className: "row boxes" }, el("label", {}, "Save", pick("save", "Reflex", SAVES.map(s => [s, s]))), num("dc", "DC", ""), num("saveBonus", "Bonus", "0"), num("saveDamage", "Damage", "0"), el("label", {}, "If they save", pick("saveHalf", "half", [["half", "Half"], ["none", "Nothing"]]))),
    el("div", { className: "row" }, button("Roll saves", startSaves, { className: "main" }), dim("Monsters roll now. Players are asked to roll their own.")),
    g && el("div", {}, el("p", {}, `${g.save}, DC ${g.dc}${g.damage ? `, ${g.damage} damage` : ""}`), g.rows.map(r => el("div", { className: "line" }, el("span", { className: "grow" }, r.name),
      r.total === null ? [el("span", { className: "dim" }, "waiting"), button("Roll for them", () => { rollFor(r); redraw(); })] : [el("span", { className: r.ok ? "good" : "bad" }, `${r.total}${r.natural === 20 ? " (20)" : r.natural === 1 ? " (1)" : ""} ${r.ok ? "saved" : "failed"}`),
        g.damage ? r.done ? el("span", { className: "dim" }, `took ${share(g.damage, r.how)}`) : el("select", { ariaLabel: `Damage for ${r.name}`, onchange: e => { r.how = e.target.value; } }, ["full", "half", "quarter", "double", "none"].map(h => el("option", { value: h, selected: r.how === h }, `${h} (${share(g.damage, h)})`))) : null])),
      el("div", { className: "row" }, g.damage && g.rows.some(r => r.total !== null && !r.done) ? button("Apply the damage", safely(async () => {
        const now = g.rows.filter(r => r.total !== null && !r.done); g.busy = true; now.forEach(r => { r.done = true; }); redraw(); await apply(now.map(r => ({ id: r.id, t: r.t, n: share(g.damage, r.how) })), "damage"); g.busy = false; }), { className: "main" }) : null, button("Close", () => { group = null; redraw(); }, { className: "quiet" }))));
}

// ---------- pages ----------
const NUMBERS = [["fHp", "Hit points", 1, 9999, ""], ["fAc", "AC", 0, 99, "10"], ["fInit", "Initiative", -20, 99, "0"], ["fFortitude", "Fort", -20, 99, "0"], ["fReflex", "Ref", -20, 99, "0"], ["fWill", "Will", -20, 99, "0"]];
function readNumbers() {
  const n = {}; for (const [k, label, low, high, first] of NUMBERS) { n[k] = number(k, low, high, label, first); if (n[k] === null) return null; }
  return { ac: n.fAc, init: n.fInit, max: n.fHp, saves: Object.fromEntries(SAVES.map(s => [s, n["f" + s]])) };
}
const numbers = () => el("div", { className: "row boxes" }, el("label", { className: "wide" }, "Name (optional)", field("fName", "Name", { maxLength: 40 })), NUMBERS.map(([k, l, , , first]) => el("label", {}, l, field(k, l, { type: "number" }, first))));
const clearNumbers = () => ["fName", ...NUMBERS.map(x => x[0])].forEach(k => setField(k));

async function toggleCondition(list, name) {
  const on = !list.every(x => x.t.conditions.includes(name)), foes = list.filter(x => x.t.kind === "foe").map(x => x.id);
  if (foes.length) await editTokens(foes, t => ({ ...t, conditions: on ? [...t.conditions, name] : t.conditions.filter(c => c !== name) }));
  for (const [char, x] of new Map(list.filter(x => x.t.kind === "pc" && x.t.conditions.includes(name) !== on).map(x => [x.t.char, x]))) await toSheet(char, x.t.name, { do: "condition", name, on });
}
let editing = "";
function targetCard({ id, item, t }) {
  const name = nameOf(item, t);
  return el("div", { className: "card" }, el("div", { className: "row" }, el("strong", { className: "grow" }, name), el("span", {}, `${t.hp} / ${t.max}${t.temp ? ` +${t.temp}` : ""}`), state(t) && el("span", { className: "bad" }, state(t))), bar(t.hp, t.max, t.hp <= t.max / 4 ? "low" : ""),
    dim(`AC ${t.ac}`, t.kind === "pc" ? `, touch ${t.touch}, flat-footed ${t.flat}` : "", t.conditions.length ? `. ${t.conditions.join(", ")}` : ""),
    t.kind === "foe" && el("div", { className: "row small" }, SAVES.map(s => button(`${s} ${signed(t.saves[s])}`, () => roll(`${name} ${s} ${signed(t.saves[s])}`, t.saves[s]))), button("Edit", () => {
      editing = editing === id ? "" : id; if (editing) { setField("fName", t.name); setField("fHp", t.max); setField("fAc", t.ac); setField("fInit", t.init); SAVES.forEach(s => setField("f" + s, t.saves[s])); } else clearNumbers(); redraw(); }, { className: "quiet" }),
      button("Stop tracking", safely(async () => { await OBR.scene.items.updateItems([id], l => { for (const i of l) delete i.metadata[TOKEN]; }); }), { className: "quiet" })),
    editing === id && el("div", {}, numbers(), button("Save the numbers", safely(async () => { const n = readNumbers(); if (!n) return; const called = got("fName").trim(); await editTokens([id], o => ({ ...o, ...n, name: called, hp: Math.min(n.max, o.hp + n.max - o.max) })); editing = ""; clearNumbers(); redraw(); }), { className: "main" })));
}

export const pages = {
  Order() {
    const f = room.fight, seen = room.gm ? f.list : f.list.filter(e => !e.hide || e.char === room.me), foes = tracked().filter(x => x.t.kind === "foe"), out = [];
    if (f.on) { const now = f.list.find(e => e.id === f.now), next = upNext(f, !room.gm); out.push(el("div", { className: "card" }, el("span", { className: "big" }, `Round ${f.round}`), el("p", {}, now.hide && !room.gm ? "The GM is up." : `Now: ${now.name}`), next && dim(`Next: ${next.name}`))); }
    if (room.gm) out.push(el("div", { className: "row" }, f.on ? [button("Next turn", () => order({ act: "next" }), { className: "main" }), button("Back", () => order({ act: "back" })), button("End the fight", () => order({ act: "call" }), { className: "quiet" })]
      : [button("Call for initiative", safely(async () => { await order({ act: "call" }); await tell({ do: "called" }); status("Everyone was asked to roll."); }), { className: f.list.length ? "" : "main" }), f.list.length ? button("Start the fight", () => order({ act: "start" }), { className: "main" }) : null],
      button(`Roll for ${foes.length || "selected"} monster${foes.length === 1 ? "" : "s"}`, safely(async () => { for (const { id, item, t } of foes) { const r = check(t.init); await order({ act: "put", entry: { id, token: id, name: nameOf(item, t), total: r.total, mod: t.init, ...(!item.visible && { hide: true }) } }); } }), { disabled: !foes.length, title: "Select monsters on the map first" })));
    out.push(el("div", { className: "order" }, seen.map(e => el("div", { className: `line${f.on && e.id === f.now ? " now" : ""}` },
      room.gm ? el("input", { type: "number", value: e.total, ariaLabel: `Initiative of ${e.name}`, onchange: x => { const n = Math.trunc(Number(x.target.value)); x.target.blur(); if (Number.isFinite(n)) order({ act: "total", id: e.id, total: n }); } }) : el("b", {}, String(e.total)),
      room.gm && e.token ? button(e.name, safely(() => OBR.player.select([e.token], true)), { className: "name grow", title: "Select the token" }) : el("span", { className: "grow" }, e.name),
      room.gm && [f.on && e.id !== f.now ? button("Acts now", () => order({ act: "now", id: e.id }), { title: "For someone who waited" }) : null, e.char ? null : onOff(e.hide ? "Hidden" : "Shown", !!e.hide, () => order({ act: "hide", id: e.id })), button("Remove", () => order({ act: "drop", id: e.id }), { className: "quiet" })]))));
    if (!seen.length) out.push(dim(room.gm ? "Nobody has rolled yet. Press Call for initiative, then roll for your monsters." : "Nobody has rolled yet. Press Initiative on the Main page to join."));
    if (room.gm) out.push(el("div", { className: "row" }, field("oName", "Name", { placeholder: "Someone else", maxLength: 40 }), field("oTotal", "Initiative", { type: "number", placeholder: "Roll" }), button("Add", () => { const n = number("oTotal", -20, 99, "Initiative"), name = got("oName").trim(); if (n === null) return; if (!name) return status("Type a name first.", "bad"); order({ act: "put", entry: { id: crypto.randomUUID(), name, total: n, mod: 0 } }); setField("oName"); setField("oTotal"); redraw(); })));
    return out;
  },
  Targets() {
    const all = chosen(), list = all.filter(x => x.t), fresh = all.filter(x => !x.t), out = [];
    const show = el("label", { className: "row" }, el("input", { type: "checkbox", checked: room.foes, onchange: e => OBR.room.setMetadata({ [FOES]: e.target.checked }) }), "Players see a rough health bar on monsters");
    if (!all.length) return [dim("Select one or more tokens on the map. Here you can give monsters their numbers, deal damage, set conditions and roll saves for a group."), show];
    if (fresh.length) out.push(el("div", { className: "card" }, el("strong", {}, fresh.length === 1 ? `Give ${nameOf(fresh[0].item)} its numbers` : `Give these ${fresh.length} tokens their numbers`), numbers(), button("Track as monster", safely(async () => {
      const n = readNumbers(); if (!n) return; const called = got("fName").trim(), ids = fresh.map(x => x.id);
      await OBR.scene.items.updateItems(ids, l => { l.forEach((i, k) => { i.metadata[TOKEN] = { kind: "foe", ...n, hp: n.max, temp: 0, conditions: [], name: l.length > 1 ? `${called || nameOf(i)} ${k + 1}` : called }; }); }); clearNumbers(); redraw(); }), { className: "main" })));
    if (list.length) {
      const go = kind => safely(async () => { const n = number("amount", kind === "temp" ? 0 : 1, 999, "Amount", "1"); if (n !== null) await apply(list.map(x => ({ ...x, n })), kind); });
      out.push(el("div", { className: "row" }, field("amount", "Amount", { type: "number", min: 0, max: 999 }, "1"), button("Damage", go("damage")), button("Heal", go("heal")), button("Set temporary", go("temp"))), list.map(targetCard));
      const cond = el("details", { id: "cond" }, el("summary", {}, el("strong", {}, "Conditions")), el("div", {}, el("div", { className: "row small" }, CONDITIONS.map(c => onOff(c, list.every(x => x.t.conditions.includes(c)), safely(() => toggleCondition(list, c))))), dim("On a player's token this ticks the box on their sheet. On monsters it is a reminder: their numbers stay the same.")));
      out.push(cond, savesCard());
    }
    out.push(show); return out;
  },
  Party() {
    const go = (p, kind) => safely(async () => { const n = number("amount", 1, 999, "Amount", "1"); if (n !== null) await toSheet(p.char, p.name, { do: "hurt", kind, amount: n }); });
    return [el("div", { className: "row" }, field("amount", "Amount", { type: "number", min: 1, max: 999 }, "1"), el("span", { className: "dim grow" }, "Amount for the buttons below"), button("Ask for fresh numbers", () => tell({ do: "report" }), { className: "quiet" })),
      room.party.length ? room.party.map(p => el("div", { className: "card" }, el("div", { className: "row" }, el("strong", { className: "grow" }, p.name), el("span", { className: "dim" }, p.classes)),
        el("div", { className: "row" }, el("span", { className: "big" }, `${p.hp} / ${p.max}`), el("span", { className: "dim grow" }, [p.temp && `${p.temp} temporary`, p.nonlethal && `${p.nonlethal} nonlethal`].filter(Boolean).join(", ")), state(p) && el("span", { className: "bad" }, state(p))), bar(p.hp, p.max, p.hp <= p.max / 4 ? "low" : ""),
        el("div", { className: "grid" }, stat("AC", p.ac), stat("Touch", p.touch), stat("Flat-footed", p.flat), stat("CMD", p.cmd), SAVES.map(s => stat(s, signed(p.saves[s]))), stat("Initiative", signed(p.init)), stat("Perception", signed(p.perception)), stat("Sense Motive", signed(p.motive)), stat("Spell points", `${p.points}/${p.pointsMax}`), stat("Focus", p.focus ? "Yes" : "No")),
        p.conditions.length ? el("p", { className: "flag" }, p.conditions.join(", ")) : null,
        p.here ? el("div", { className: "row" }, button("Damage", go(p, "damage")), button("Heal", go(p, "heal"))) : dim("Not in the room. These are the last numbers their token had."))) : dim("Nobody with a linked sheet is here yet. A player shows up once they connect their link code.")];
  },
};
