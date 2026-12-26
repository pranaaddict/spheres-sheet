// Small page builder. Text is always added as text, never as HTML.
export const $ = id => document.getElementById(id);
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in n ? n[k] = v : n.setAttribute(k, v);
  n.append(...kids.flat().filter(x => x !== null && x !== undefined && x !== false && x !== "")); return n;
}
export const button = (label, onclick, props = {}) => el("button", { type: "button", onclick, ...props }, label);
export const onOff = (label, on, onclick) => button(label, onclick, { className: on ? "on" : "", ariaPressed: String(on) });
export function status(text, kind = "") { $("status").textContent = text; $("status").className = kind; }
export const dim = (...x) => el("p", { className: "dim" }, ...x);
export const bar = (now, max, cls = "") => { const i = el("i"); i.style.width = Math.max(0, Math.min(100, now / Math.max(1, max) * 100)) + "%"; return el("div", { className: `bar ${cls}` }, i); };
export const stat = (label, value) => el("div", { className: "stat" }, el("b", {}, String(value)), el("span", {}, label));

// Boxes that keep what was typed while the page around them is redrawn.
const typed = {};
export function field(key, label, props = {}, first = "") {
  const box = el("input", { ...props, value: typed[key] ?? first, ariaLabel: label, oninput: () => { typed[key] = box.value; } }); return box;
}
export const got = (key, first = "") => typed[key] ?? first;
export const setField = (key, v) => { if (v === undefined) delete typed[key]; else typed[key] = String(v); };
/** The whole number in a box, or null with a message. */
export function number(key, low, high, what, first = "") {
  const raw = got(key, first), n = Math.trunc(Number(raw)); if (String(raw).trim() !== "" && n >= low && n <= high) return n;
  status(`${what}: type a number from ${low} to ${high}.`, "bad"); return null;
}
