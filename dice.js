// Dice and roll text. No page code in here, so it can be tested on its own.
export function die(sides, random = n => crypto.getRandomValues(new Uint32Array(n))) {
  const limit = Math.floor(2 ** 32 / sides) * sides;   // throw away the uneven end so every face is equally likely
  for (;;) { const x = random(1)[0]; if (x < limit) return x % sides + 1; }
}

// "1d8 + 8", "2d6-1", "1d4 + 2 + 1d6" -> parts. Null when the text is not a plain dice formula.
export function parse(text) {
  const t = String(text).replace(/\s+/g, "").replace(/[−–]/g, "-").replace(/\+-/g, "-").toLowerCase();
  if (!/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/.test(t)) return null;
  const parts = t.match(/[+-]?(\d*d\d+|\d+)/g).map(p => {
    const sign = p[0] === "-" ? -1 : 1, b = p.replace(/^[+-]/, "");
    if (!b.includes("d")) return { sign, flat: +b };
    const [n, s] = b.split("d"); return { sign, count: +(n || 1), sides: +s };
  });
  return parts.some(p => p.sides !== undefined && (p.sides < 2 || p.sides > 1000 || p.count > 100)) ? null : parts;
}

export function rollFormula(text, times = 1, roll = die) {
  const parts = parse(text); if (!parts) return null;
  let total = 0; const shown = [];
  for (let i = 0; i < times; i++) for (const p of parts) {
    if (p.sides) {
      const got = Array.from({ length: p.count }, () => roll(p.sides));
      total += p.sign * got.reduce((a, b) => a + b, 0);
      shown.push((p.sign < 0 ? "- " : shown.length ? "+ " : "") + `${p.count}d${p.sides} [${got.join(", ")}]`);
    } else if (p.flat) { total += p.sign * p.flat; shown.push((p.sign < 0 ? "- " : shown.length ? "+ " : "") + p.flat); }
  }
  return { total, detail: shown.join(" ") };
}

export const signed = n => (n < 0 ? "−" : "+") + Math.abs(n);

export function check(bonus, roll = die) {
  const d = roll(20); return { natural: d, total: d + bonus, detail: `d20 [${d}] ${bonus < 0 ? "-" : "+"} ${Math.abs(bonus)}` };
}

// "+8 / +3" -> [8, 3]
export const bonuses = text => (String(text).replace(/[−–]/g, "-").match(/[+-]\s*\d+/g) || []).map(x => +x.replace(/\s/g, ""));
// "18-20" -> 18, "20" -> 20
export const threat = text => { const n = parseInt(text, 10); return n >= 2 && n <= 20 ? n : 20; };
