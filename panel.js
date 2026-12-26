import { OBR, CHANNEL, DO, load, save, log, isLog, clean, addToLog, clearLog } from "./shared.js";
import { CODE, link, send, publish } from "./sheet.js";
import { check, rollFormula, bonuses, threat, signed, parse } from "./dice.js";
import { $, el, button, onOff, status, dim, bar, stat } from "./ui.js";
import { room, startTable, pages as tablePages, heard, damageButtons, sendInitiative, claimToken } from "./table.js";
import { conditionBoxes } from "./rules.js";
import { useSize, setSize, startCorner, startText } from "./size.js";

const WHO = "spheres-sheet/who", OPEN = "spheres-sheet/open";
const tabs = () => [...(link() || !room.gm ? ["Main", "Skills", "Magic"] : []), ...(room.on ? ["Order"] : []), ...(room.on && room.gm ? ["Targets", "Party"] : []), "Log", "Setup"];
let sheet = null, tab = "Main", find = "", resting = false, queue = [], working = false, lastTouch = Date.now(), who = load(WHO, "all"), latest = null, confirm = null;

// ---------- talking to the sheet ----------
function change(what, guess) { if (guess) guess(sheet); queue.push({ what, id: crypto.randomUUID() }); draw(); work(); }

async function work() {                       // one at a time, in order
  if (working || !link()) return;
  working = true;
  const start = performance.now(), changed = queue.length > 0;
  let trouble = "";
  status(changed ? "Saving to your sheet…" : "Reading your sheet…", "busy");
  try {
    if (!changed) sheet = await send();
    while (queue.length) {
      const next = queue[0], out = await send(next.what, next.id);
      queue.shift(); if (!queue.length) sheet = out;
    }
  } catch (e) {
    trouble = e.fromSheet ? e.message : "Could not reach your sheet. Check your connection and press Refresh.";
    if (queue.length) { trouble += " Your last change may not be saved."; queue = []; }
    try { sheet = await send(); } catch { /* the message above already says it */ }
  }
  working = false; tellTable();
  if (trouble) status(trouble, "bad");
  else status(`${changed ? "Saved" : "Read"} in ${((performance.now() - start) / 1000).toFixed(1)} s (${(sheet.ms / 1000).toFixed(1)} s inside Google)`);
  draw(true);
  if (queue.length) work();
}

/** The rest of the table sees health, AC and so on. The page in the background keeps a copy for when this panel is closed. */
function tellTable() {
  if (!room.on || !sheet) return;
  publish(sheet).then(() => OBR.broadcast.sendMessage(DO, { do: "sheet", sheet }, { destination: "LOCAL" })).catch(e => console.error(e));
}

// ---------- rolling ----------
async function post(what, r = {}, more = {}) {
  const entry = clean({ id: crypto.randomUUID(), who: sheet?.name || (room.gm ? "GM" : "Someone"), what, total: r.total ?? null, detail: r.detail, flag: r.flag, natural: r.natural, to: who, char: room.me, ...more });
  confirm = more.confirm || null; latest = entry; addToLog(entry); heard(entry); drawLast(); if (tab === "Log") draw();
  if (who !== "me" && OBR.isAvailable && OBR.isReady) {
    try { await OBR.broadcast.sendMessage(CHANNEL, entry, { destination: "ALL" }); }
    catch { status("The roll was not shared with the table.", "bad"); }
  }
}
/** The one-time bonus: added to the next roll, then gone. Dice work too. Returns null when it cannot be read. */
function once() {
  const box = $("once"), text = box.value.trim(); if (!text) return { total: 0, detail: "" };
  const r = parse(text) && rollFormula(text); if (!r) { status(`I can't read the one-time bonus "${text}". Try 2, -4 or 1d6.`, "bad"); return null; }
  box.value = ""; drawOptions(); return { total: r.total, detail: `, one-time ${/d/i.test(text) ? r.detail : signed(r.total)}` };
}
function d20(bonus) { const o = once(); if (!o) return null; const r = check(bonus); return { ...r, total: r.total + o.total, detail: r.detail + o.detail, extra: o.total }; }
function rollCheck(name, bonus, more) {
  const r = d20(bonus); if (r) post(`${name} ${signed(bonus)}`, { ...r, flag: r.natural === 20 ? "natural 20" : r.natural === 1 ? "natural 1" : "" }, more); return r;
}
function rollInitiative() { const r = rollCheck("Initiative", sheet.initiative); if (r) sendInitiative(sheet.name, r.total, sheet.initiative); }
function rollAttack(a, bonus) {
  const r = d20(bonus); if (!r) return; const hot = r.natural >= threat(a.crit);
  post(`${a.name} attack ${signed(bonus)}`, { ...r, flag: r.natural === 1 ? "natural 1, misses" : r.natural === 20 ? "natural 20, hits. Roll to confirm" : hot ? "threat. If it hits, roll to confirm" : "" },
    { confirm: hot ? { a, bonus: bonus + r.extra } : null });
}
function rollConfirm({ a, bonus }) {
  const r = check(bonus); post(`${a.name} confirming ${signed(bonus)}`, { ...r, flag: r.natural === 1 ? "natural 1, not a critical" : "critical if this hits too" }, { confirm: { a } });
}
function rollDamage(a, times) {
  if (!parse(a.damage)) return status(`I can't read the damage "${a.damage}".`, "bad");
  const o = once(); if (!o) return; const r = rollFormula(a.damage, times); r.total += o.total; r.detail += o.detail;
  if (r.total < 1) { r.total = 1; r.flag = "minimum 1"; }
  post(`${a.name} damage${times > 1 ? " ×" + times : ""}`, r, { damage: true });
}
function rollFree(damage) {
  const text = $("free").value.trim(), r = parse(text) && rollFormula(text); if (!r) return status("Type dice like 2d6 + 3.", "bad");
  post(text, r, { damage });
}

// ---------- pages ----------
const hpNow = () => sheet.hp.split("/").map(x => parseInt(x, 10));
const rollStat = (label, n, more = {}) => button([el("b", {}, signed(n)), el("span", {}, label)], more.go || (() => rollCheck(label, n, more)), { className: "stat", title: `Roll ${label}` });

const flip = t => onOff(t.name, t.on, () => { const on = !t.on; change({ type: "toggle", cell: t.cell, on }, () => { t.on = on; }); });

function useOne(r, n) {
  change({ type: "use", row: r.row, name: r.name, amount: n }, () => { r.left -= n; });
  if (n > 0) post(`Uses ${r.name}`, { detail: `${r.left}${r.max === null ? "" : " of " + r.max} left` });
}
const resource = r => el("div", { className: "row res" }, el("span", { className: "grow" }, r.name), el("b", {}, r.max === null ? `${r.left}` : `${r.left} / ${r.max}`),
  button("Use 1", () => useOne(r, 1), { disabled: r.left < 1, ariaLabel: `Use 1 ${r.name}` }), button("+1", () => useOne(r, -1), { disabled: r.max !== null && r.left >= r.max, title: "Give 1 back", ariaLabel: `Give 1 back to ${r.name}` }));
/** A night of rest. It asks first, because there is no undo. */
function newDay() {
  const back = (sheet.resources || []).filter(r => r.rest).map(r => r.name);
  return resting ? el("div", { className: "card" }, el("strong", {}, "Start a new day?"),
    el("p", {}, [`Heals ${sheet.level} damage (1 per level)`, sheet.nonlethal ? "clears up to " + 8 * sheet.level + " nonlethal" : "", sheet.magic.total ? "gives all spell points back" : "", back.length ? `refills ${back.join(", ")}` : ""].filter(Boolean).join(", ") + "."),
    dim("Conditions, buffs and temporary hit points stay as they are."),
    el("div", { className: "row" }, button("Start the day", () => { resting = false; change({ type: "newday" }); post("Rests for the night", {}); }, { className: "main" }), button("Cancel", () => { resting = false; draw(); })))
    : el("p", { className: "row" }, button("New day", () => { resting = true; draw(); }, { title: "After a night of rest" }));
}

const pages = {
  ...tablePages,
  Main() {
    const [now, max] = hpNow(), amount = el("input", { type: "number", min: 1, max: 999, value: 1, ariaLabel: "Amount" });
    const n = () => { const x = Math.trunc(+amount.value); if (x >= 1 && x <= 999) return x; status("Type an amount from 1 to 999.", "bad"); return 0; };
    const showHp = s => { s.hp = `${max - s.damage + s.temp - s.nonlethal} / ${max}`; };
    return [
      el("div", { className: "card" },
        el("div", { className: "row" }, el("span", { className: "big grow" }, sheet.hp), el("span", { className: "dim" }, ["Hit points", sheet.temp ? `, ${sheet.temp} temporary` : "", sheet.nonlethal ? `, ${sheet.nonlethal} nonlethal` : ""].join(""))),
        bar(now, max, now <= max / 4 ? "low" : ""),
        el("div", { className: "row" }, amount,
          button("Damage", () => { const x = n(); if (x) change({ type: "damage", amount: x }, s => { const k = Math.min(s.temp, x); s.temp -= k; s.damage += x - k; showHp(s); }); }),
          button("Heal", () => { const x = n(); if (x) change({ type: "heal", amount: x }, s => { s.damage = Math.max(0, s.damage - x); s.nonlethal = Math.max(0, s.nonlethal - x); showHp(s); }); }),
          button("Set temporary", () => { const x = Math.trunc(+amount.value); if (amount.value !== "" && x >= 0 && x <= 999) change({ type: "temp", amount: x }, s => { s.temp = x; showHp(s); }); }))),
      el("div", { className: "grid" }, stat("AC", sheet.ac), stat("Touch", sheet.touch), stat("Flat-footed", sheet.flat), stat("CMD", sheet.cmd)),
      el("h2", {}, "Saves and initiative"),
      el("div", { className: "grid" }, Object.entries(sheet.saves).map(([k, v]) => rollStat(k, v, { save: k })), rollStat("Initiative", sheet.initiative, { go: rollInitiative })),
      el("h2", {}, "Attacks"),
      sheet.attacks.length ? sheet.attacks.map(a => el("div", { className: "card" }, el("div", {}, el("strong", {}, a.name)),
        el("p", { className: "dim" }, [a.damage, a.crit && `crit ${a.crit}/×${a.times}`, a.range !== "-" && a.range, a.kind].filter(Boolean).join(" · ")),
        el("div", { className: "row" }, bonuses(a.attack).map(b => button(`Attack ${signed(b)}`, () => rollAttack(a, b))),
          a.damage && button("Damage", () => rollDamage(a, 1)), a.damage && button("Critical", () => rollDamage(a, a.times))))) : el("p", { className: "dim" }, "No weapons on the sheet yet."),
      sheet.effects ? el("p", { className: "effects" }, sheet.effects) : null,
      el("details", {}, el("summary", {}, el("strong", {}, "Conditions"), el("span", { className: "dim" }, "  tick what is on you")), el("div", {}, el("div", { className: "row small" }, conditionBoxes(sheet).sort((a, b) => a.name.localeCompare(b.name)).map(flip)))),
      el("h2", {}, "Switches"),
      el("div", { className: "row" },
        onOff("Martial focus", sheet.focus, () => { const on = !sheet.focus; change({ type: "focus", on }, s => { s.focus = on; }); }),
        sheet.toggles.filter(t => !conditionBoxes({ toggles: [t] }).length).map(flip), (sheet.buffs || []).map(flip)),
      el("h2", {}, "Resources"),
      sheet.resources?.length ? el("div", { className: "card" }, sheet.resources.map(resource)) : dim("Nothing under Resources on the sheet yet."),
      newDay(),
    ];
  },
  Skills() {
    const list = el("div");
    const fill = () => list.replaceChildren(...sheet.skills.filter(s => s.name.toLowerCase().includes(find.toLowerCase())).map(s =>
      button([el("span", { className: "grow" }, s.name), el("span", { className: "dim" }, s.total === null ? "needs training" : s.ability), s.total === null ? null : el("b", {}, signed(s.total))],
        () => rollCheck(s.name, s.total), { className: "skill", disabled: s.total === null })));
    fill();
    const box = el("input", { type: "search", placeholder: "Find a skill", value: find, ariaLabel: "Find a skill", oninput: () => { find = box.value; fill(); } });
    box.style.cssText = "width:100%;margin-bottom:8px"; return [box, list];
  },
  Magic() {
    const m = sheet.magic, spend = (n, name) => change({ type: "spend", amount: n }, s => { s.magic.spent += n; s.magic.left -= n; });
    return [
      el("div", { className: "card" },
        el("div", { className: "row" }, el("span", { className: "big grow" }, `${m.left} / ${m.total}`), el("span", { className: "dim" }, "Spell points left")), bar(m.left, m.total || 1, "sp"),
        el("div", { className: "row" }, button("Spend 1", () => spend(1), { disabled: m.left < 1 }), button("Give 1 back", () => spend(-1), { disabled: m.spent < 1 }))),
      el("div", { className: "grid three" }, rollStat("Magic skill", m.msb), rollStat("Concentration", m.concentration), stat("Magic defense", m.msd)),
      el("h2", {}, "Talents"),
      sheet.talents.map(t => {
        const facts = [t.cl && `caster level ${t.cl}`, t.dc && `save DC ${t.dc}`].filter(Boolean).join(", ");
        const use = n => { if (n) spend(n); post(`${t.name} (${t.sphere})`, { detail: [facts, n ? `${n} spell point${n > 1 ? "s" : ""}` : ""].filter(Boolean).join(", ") }); };
        return el("details", {}, el("summary", {}, el("strong", {}, t.name), el("span", { className: "dim" }, `  ${t.sphere}${t.dc ? ", DC " + t.dc : ""}`)),
          el("div", {}, el("p", {}, t.text || "No text on the sheet."), el("div", { className: "row" }, button("Use", () => use(0)),
            !t.combat && [1, 2].map(n => button(`Use, spend ${n}`, () => use(n), { disabled: m.left < n })))));
      }),
    ];
  },
  Log() {
    const all = log();
    return [all.length ? all.map(rollLine) : el("p", { className: "dim" }, "Rolls from the table show up here."),
      all.length ? el("p", {}, button("Clear my log", () => { clearLog(); draw(); }, { className: "quiet" })) : null];
  },
  Setup() {
    const box = el("input", { type: "password", value: load(CODE, ""), autocomplete: "off", id: "code" });
    return [el("p", {}, "Paste the link code for your character. It works like a password for your sheet, so keep it to yourself. It is saved in this browser only."),
      el("label", { className: "block", htmlFor: "code" }, "Link code"), box,
      el("p", { className: "row" }, button("Connect", () => {
        save(CODE, box.value.trim()); sheet = null; queue = [];
        if (!link()) return status("That does not look like a link code.", "bad");
        tab = "Main"; draw(); work();
      }, { className: "main" }), button("Forget it", () => { save(CODE, ""); sheet = null; queue = []; if (room.on) publish(null); draw(); status("Forgotten in this browser."); })),
      room.on ? [el("h2", {}, "Your token"), el("p", {}, "Select your token on the map, then press this. It then shows your health and conditions, and follows your sheet."), el("p", { className: "row" }, button("This is my token", claimToken)),
        el("h2", {}, "Panel size"), el("p", {}, "Or drag the bottom right corner. A− and A+ at the top change the text."), el("p", { className: "row" }, [["Usual", 400, 660], ["Large", 520, 800], ["Extra large", 660, 940]].map(([l, w, h]) => button(l, () => setSize({ w, h }))))] : null];
  },
};

function rollLine(r) {
  return el("div", { className: "roll" }, el("span", { className: "total" }, r.total === null ? "•" : String(r.total)),
    el("div", {}, el("div", {}, `${r.who}: ${r.what}`, r.to === "all" ? null : el("span", { className: "dim" }, r.to === "gm" ? "  GM only" : "  only you")), r.flag ? el("div", { className: "flag" }, r.flag) : null, el("small", {}, r.detail), damageButtons(r)));
}
function drawLast() {
  const c = confirm; $("last").replaceChildren(latest ? rollLine(latest) : dim("Press any number to roll it."));
  if (c) $("last").append(el("div", { className: "row small" }, c.bonus === undefined ? button("Damage", () => rollDamage(c.a, 1)) : button(`Confirm ${c.a.name} ${signed(c.bonus)}`, () => rollConfirm(c), { className: "main" }), button(`Critical damage ×${c.a.times}`, () => rollDamage(c.a, c.a.times))));
}
function drawOptions() {
  $("told").replaceChildren(...[["all", "Everyone"], ["gm", "Only the GM"], ["me", "Only me"]].filter(([k]) => k !== "gm" || !room.gm).map(([k, l]) => onOff(l, who === k || (k === "me" && who === "gm" && room.gm), () => { who = k; save(WHO, who); drawOptions(); })));
  $("optionsNow").textContent = [$("once").value.trim() && `next roll ${/^[-+]/.test($("once").value.trim()) ? "" : "+"}${$("once").value.trim()}`, who !== "all" && (who === "gm" && !room.gm ? "only the GM sees" : "only you see")].filter(Boolean).join(", ");
}

let late = false;
function draw(keepTyping) {
  const all = tabs(), free = ["Order", "Targets", "Party", "Log", "Setup"];   // pages that work without a sheet
  if (!all.includes(tab)) tab = all[0]; if (!sheet && !link() && !free.includes(tab)) tab = "Setup";
  $("name").textContent = sheet?.name || "Spheres Sheet"; $("classes").textContent = sheet?.classes || "";
  $("refresh").hidden = !link();
  $("tabs").replaceChildren(...all.map(t => button(t, () => { tab = t; $("page").scrollTop = 0; draw(); }, { role: "tab", ariaSelected: String(t === tab) })));
  const page = $("page"), typing = page.contains(document.activeElement) && ["INPUT", "SELECT"].includes(document.activeElement.tagName) && document.activeElement.type !== "checkbox";
  if (keepTyping && (typing || tab === "Setup")) { late = true; return; }            // do not pull a box out from under someone
  late = false;
  const open = new Set([...page.querySelectorAll("details[open] strong")].map(x => x.textContent)), at = page.scrollTop;
  page.replaceChildren(...(sheet || free.includes(tab) ? pages[tab]() : [dim("Waiting for your sheet.")]).flat(3).filter(Boolean));
  page.querySelectorAll("details").forEach(d => { d.open = open.has(d.querySelector("strong").textContent); }); page.scrollTop = at;
}

$("refresh").onclick = work;
addEventListener("pointerdown", () => { lastTouch = Date.now(); });
$("page").addEventListener("focusout", () => setTimeout(() => { if (late) draw(true); }, 300));
$("once").oninput = drawOptions; $("freeRoll").onclick = () => rollFree(false); $("freeDamage").onclick = () => rollFree(true);
$("free").onkeydown = e => { if (e.key === "Enter") rollFree(false); };
function goTo(t) { if (tabs().includes(t)) { tab = t; draw(); } }
addEventListener("storage", e => { if (e.key === OPEN && e.newValue) { goTo(load(OPEN, "")); save(OPEN, ""); } if (isLog(e.key)) { latest = log()[0] || latest; drawLast(); if (tab === "Log") draw(); } });
// Pick up edits made in the sheet itself. Stops after 10 minutes without a click, or while hidden.
setInterval(() => { if (sheet && !working && !document.hidden && Date.now() - lastTouch < 600000) work(); }, 30000);

startText($("smaller"), $("bigger"));
latest = log()[0] || null; draw(); drawLast(); drawOptions();
if (link()) work();
if (OBR.isAvailable) OBR.onReady(async () => {
  room.open = goTo; startCorner($("corner")); useSize().catch(e => console.error("Spheres Sheet:", e));
  await startTable({ redraw: draw, reread: () => { if (link()) work(); }, roll: (name, bonus) => { const r = d20(bonus); if (r) post(name, r, { char: "" }); } });
  OBR.broadcast.onMessage(CHANNEL, ({ data }) => { const r = clean(data); if (r && r.id !== latest?.id) heard(r); });
  if (room.gm && !link()) tab = "Order";
  draw(); drawOptions(); drawLast(); tellTable(); goTo(load(OPEN, "")); save(OPEN, "");
});
