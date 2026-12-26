// Works out the bar and the condition label that go on a token. Only plain data in and out.
import { state } from "./rules.js";
export const PART = "spheres-sheet/part";

/** The token's own rectangle on the map, before any turning. */
export function box(item, dpi) {
  const k = dpi / item.grid.dpi, w = item.image.width * k * Math.abs(item.scale.x), h = item.image.height * k * Math.abs(item.scale.y);
  const ox = item.grid.offset.x * k * Math.abs(item.scale.x), oy = item.grid.offset.y * k * Math.abs(item.scale.y);
  return { x: item.position.x - (item.scale.x < 0 ? w - ox : ox), y: item.position.y - (item.scale.y < 0 ? h - oy : oy), w, h };
}
const color = part => part > 0.5 ? "#5fc48a" : part > 0.25 ? "#e9bd62" : "#e06666";
const words = (plainText, style, width, height) => ({ richText: [{ type: "paragraph", children: [{ text: plainText }] }], plainText, type: "PLAIN", width, height,
  style: { padding: 0, fontFamily: "Roboto", fontSize: 16, fontWeight: 700, textAlign: "CENTER", textAlignVertical: "MIDDLE", fillColor: "white", fillOpacity: 1, strokeColor: "#15131c", strokeOpacity: 1, strokeWidth: 0, lineHeight: 1, ...style } });

/** see: { gm: is this the GM's screen, foes: do players get a bar on monsters }. */
export function parts(item, t, dpi, see) {
  const { x, y, w, h } = box(item, dpi), base = { attachedTo: item.id, locked: true, disableHit: true, rotation: 0, scale: { x: 1, y: 1 }, visible: item.visible, metadata: { [PART]: true },
    disableAttachmentBehavior: ["ROTATION", "SCALE", "VISIBLE", "COPY"] }, out = [];
  const pc = t.kind === "pc", exact = see.gm || pc;
  if (exact || see.foes) {
    const high = Math.round(Math.min(w, h) * 0.17), wide = w * 0.92, left = x + (w - wide) / 2, top = y + h - high * 1.15, part = Math.max(0, Math.min(1, t.hp / Math.max(1, t.max)));
    // Players only learn a monster's state in quarters, not the exact share.
    const shown = exact ? part : Math.ceil(part * 4) / 4, line = Math.max(1, high * 0.08);
    const slab = (width, fillColor, fillOpacity, strokeOpacity) => ({ ...base, type: "SHAPE", name: "Hit points", layer: "ATTACHMENT", shapeType: "RECTANGLE", position: { x: left, y: top }, width, height: high,
      style: { fillColor, fillOpacity, strokeColor: "#15131c", strokeOpacity, strokeWidth: line, strokeDash: [] } });
    out.push(slab(wide, "#15131c", 0.8, 1)); if (shown > 0) out.push(slab(wide * shown, color(shown), 1, 0));
    if (exact) out.push({ ...base, type: "TEXT", name: "Hit points", layer: "TEXT", position: { x: left, y: top }, text: words(`${t.hp} / ${t.max}${t.temp ? " +" + t.temp : ""}`, { fontSize: high * 0.78, strokeWidth: high * 0.09 }, wide, high) });
  }
  const tags = [state(t), ...t.conditions].filter(Boolean);
  if (tags.length) out.push({ ...base, type: "LABEL", name: "Conditions", layer: "TEXT", position: { x: x + w / 2, y }, text: words(tags.slice(0, 3).join(", ") + (tags.length > 3 ? ` +${tags.length - 3}` : ""), { fontSize: 14, padding: 5 }, "AUTO", "AUTO"),
    style: { backgroundColor: t.hp <= 0 ? "#7d2b2b" : "#4b3a78", backgroundOpacity: 0.92, cornerRadius: 6, pointerDirection: "DOWN", pointerWidth: 6, pointerHeight: 5 } });
  return out;
}
