import { OBR, CHANNEL, load, save, log, isLog, clean, addToLog, clearLog } from "./shared.js";
import { LINK } from "./config.js";
import { check, rollFormula, bonuses, threat, signed } from "./dice.js";

const $ = id => document.getElementById(id);
const CODE = "spheres-sheet/code", SECRET = "spheres-sheet/secret";
const TABS = ["Main", "Skills", "Magic", "Log", "Setup"];
let sheet = null, tab = "Main", find = "", queue = [], working = false, lastTouch = Date.now(), secret = load(SECRET, false), latest = null;

// Small page builder. Text is always added as text, never as HTML.
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in n ? n[k] = v : n.setAttribute(k, v);
  n.append(...kids.flat().filter(x => x !== null && x !== undefined && x !== false)); return n;
}
const button = (label, onclick, props = {}) => el("button", { type: "button", onclick, ...props }, label);
function status(text, kind = "") { $("status").textContent = text; $("status").className = kind; }

// ---------- talking to the sheet ----------
function link() {
  // Normally just the code. "address#code" also works, for the test server or another script.
  const text = String(load(CODE, "")).trim(), [url, key] = text.includes("#") ? text.split("#") : [LINK, text.replace(/^.*:\s*/, "")];
  const local = ["localhost", "127.0.0.1"].includes(location.hostname) && url === location.origin + "/mock";
  return (local || /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) && /^[0-9a-f]{64}$/.test(key || "") ? { url, key } : null;
}
async function send(change, id) {
  const { url, key } = link();
  // Sent as plain text on purpose: browsers then skip a pre-check that Google does not answer.
  const res = await fetch(url, { method: "POST", body: JSON.stringify({ key, id, change }), signal: AbortSignal.timeout(45000), credentials: "omit" });
  const out = await res.json();
  if (!out.ok) throw Object.assign(new Error(out.error || "The sheet did not answer."), { fromSheet: true });
  return out;
}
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
      const next = queue[0]; let out;
      try { out = await send(next.what, next.id); }
      catch (e) { if (e.fromSheet) throw e; out = await send(next.what, next.id); }   // same id, so it cannot count twice
      queue.shift(); if (!queue.length) sheet = out;
    }
  } catch (e) {
    trouble = e.fromSheet ? e.message : "Could not reach your sheet. Check your connection and press Refresh.";
    if (queue.length) { trouble += " Your last change may not be saved."; queue = []; }
    try { sheet = await send(); } catch { /* the message above already says it */ }
  }
  working = false;
  if (trouble) status(trouble, "bad");
  else status(`${changed ? "Saved" : "Read"} in ${((performance.now() - start) / 1000).toFixed(1)} s (${(sheet.ms / 1000).toFixed(1)} s inside Google)`);
  draw(true);
  if (queue.length) work();
}

// ---------- rolling ----------
async function post(what, r = {}) {
  let who = sheet?.name || "Someone";
  const entry = clean({ id: crypto.randomUUID(), who, what, total: r.total ?? null, detail: r.detail, flag: r.flag, secret });
  latest = entry; addToLog(entry); drawLast(); if (tab === "Log") draw();
  if (!secret && OBR.isAvailable && OBR.isReady) {
    try { await OBR.broadcast.sendMessage(CHANNEL, entry, { destination: "ALL" }); }
    catch { status("The roll was not shared with the table.", "bad"); }
  }
}
function rollCheck(name, bonus) {
  const r = check(bonus); post(`${name} ${signed(bonus)}`, { ...r, flag: r.natural === 20 ? "natural 20" : r.natural === 1 ? "natural 1" : "" });
}
function rollAttack(a, bonus) {
  const r = check(bonus), hot = r.natural >= threat(a.crit);
  post(`${a.name} attack ${signed(bonus)}`, { ...r, flag: r.natural === 1 ? "natural 1, misses" : r.natural === 20 ? "natural 20, hits. Roll again to confirm" : hot ? "threat. If it hits, roll again to confirm" : "" });
}
function rollDamage(a, times) {
  const r = rollFormula(a.damage, times); if (!r) return status(`I can't read the damage "${a.damage}".`, "bad");
  if (r.total < 1) { r.total = 1; r.flag = "minimum 1"; }
  post(`${a.name} damage${times > 1 ? " ×" + times : ""}`, r);
}

// ---------- pages ----------
const hpNow = () => sheet.hp.split("/").map(x => parseInt(x, 10));
const bar = (now, max, cls = "") => { const i = el("i"); i.style.width = Math.max(0, Math.min(100, now / max * 100)) + "%"; return el("div", { className: `bar ${cls}` }, i); };
const stat = (label, value) => el("div", { className: "stat" }, el("b", {}, String(value)), el("span", {}, label));
const rollStat = (label, n) => button([el("b", {}, signed(n)), el("span", {}, label)], () => rollCheck(label, n), { className: "stat", title: `Roll ${label}` });

const pages = {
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
      el("div", { className: "grid" }, Object.entries(sheet.saves).map(([k, v]) => rollStat(k, v)), rollStat("Initiative", sheet.initiative)),
      el("h2", {}, "Attacks"),
      sheet.attacks.length ? sheet.attacks.map(a => el("div", { className: "card" }, el("div", {}, el("strong", {}, a.name)),
        el("p", { className: "dim" }, [a.damage, a.crit && `crit ${a.crit}/×${a.times}`, a.range !== "-" && a.range, a.kind].filter(Boolean).join(" · ")),
        el("div", { className: "row" }, bonuses(a.attack).map(b => button(`Attack ${signed(b)}`, () => rollAttack(a, b))),
          a.damage && button("Damage", () => rollDamage(a, 1)), a.damage && button("Critical", () => rollDamage(a, a.times))))) : el("p", { className: "dim" }, "No weapons on the sheet yet."),
      el("h2", {}, "Switches"),
      el("div", { className: "row" },
        button("Martial focus", () => { const on = !sheet.focus; change({ type: "focus", on }, s => { s.focus = on; }); }, { className: sheet.focus ? "on" : "", ariaPressed: String(sheet.focus) }),
        sheet.toggles.map(t => button(t.name, () => { const on = !t.on; change({ type: "toggle", cell: t.cell, on }, () => { t.on = on; }); }, { className: t.on ? "on" : "", ariaPressed: String(t.on) }))),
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
    return [el("label", { className: "row" }, el("input", { type: "checkbox", checked: secret, onchange: e => { secret = e.target.checked; save(SECRET, secret); } }), "Keep my rolls to myself"),
      all.length ? all.map(rollLine) : el("p", { className: "dim" }, "Rolls from the table show up here."),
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
      }, { className: "main" }), button("Forget it", () => { save(CODE, ""); sheet = null; queue = []; draw(); status("Forgotten in this browser."); }))];
  },
};

function rollLine(r) {
  return el("div", { className: "roll" }, el("span", { className: "total" }, r.total === null ? "•" : String(r.total)),
    el("div", {}, el("div", {}, `${r.who}: ${r.what}`, r.secret ? el("span", { className: "dim" }, "  only you") : null), r.flag ? el("div", { className: "flag" }, r.flag) : null, el("small", {}, r.detail)));
}
function drawLast() { $("last").replaceChildren(latest ? rollLine(latest) : el("p", { className: "dim" }, "Press any number to roll it.")); }

function draw(keepTyping) {
  if (!sheet && tab !== "Log") tab = link() ? tab : "Setup";
  $("name").textContent = sheet?.name || "Spheres Sheet"; $("classes").textContent = sheet?.classes || "";
  $("refresh").hidden = !link();
  $("tabs").replaceChildren(...TABS.map(t => button(t, () => { tab = t; $("page").scrollTop = 0; draw(); }, { role: "tab", ariaSelected: String(t === tab) })));
  const page = $("page"), typing = page.contains(document.activeElement) && document.activeElement.tagName === "INPUT";
  if (keepTyping && (typing || tab === "Setup")) return;            // do not pull a box out from under someone
  const open = new Set([...page.querySelectorAll("details[open] strong")].map(x => x.textContent)), at = page.scrollTop;
  page.replaceChildren(...(sheet || tab === "Log" || tab === "Setup" ? pages[tab]() : [el("p", { className: "dim" }, "Waiting for your sheet.")]).flat().filter(Boolean));
  page.querySelectorAll("details").forEach(d => { d.open = open.has(d.querySelector("strong").textContent); }); page.scrollTop = at;
}

$("refresh").onclick = work;
addEventListener("pointerdown", () => { lastTouch = Date.now(); });
addEventListener("storage", e => { if (isLog(e.key)) { latest = log()[0] || latest; drawLast(); if (tab === "Log") draw(); } });
// Pick up edits made in the sheet itself. Stops after 10 minutes without a click, or while hidden.
setInterval(() => { if (sheet && !working && !document.hidden && Date.now() - lastTouch < 600000) work(); }, 30000);

latest = log()[0] || null; draw(); drawLast();
if (link()) work();
