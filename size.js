// How big the panel is and how big its text is. Both are kept in this browser only.
import { OBR, load, save } from "./shared.js";
import { fit, usual } from "./rules.js";
const SIZE = "spheres-sheet/size", TEXT = "spheres-sheet/text", steps = [0.9, 1, 1.15, 1.3, 1.5, 1.75];
const room = () => ({ w: screen.availWidth, h: screen.availHeight }), kept = () => fit(load(SIZE, usual), room());
const put = async s => { await OBR.action.setWidth(s.w); await OBR.action.setHeight(s.h); };
export const useSize = () => put(kept());

export const setSize = s => { const x = fit(s, room()); save(SIZE, x); return put(x); };

/** The corner: drag it, use the arrow keys on it, or double-click it for the usual size. */
export function startCorner(corner) {
  let from = null, want = null, busy = false; corner.hidden = false;
  const show = async () => { if (busy) return; busy = true; try { while (want) { const s = want; want = null; await put(s); } } finally { busy = false; } };
  const go = s => { want = fit(s, room()); save(SIZE, want); show().catch(e => console.error("Spheres Sheet:", e)); };
  corner.onpointerdown = e => { if (e.button) return; from = { x: e.screenX, y: e.screenY, ...kept() }; corner.setPointerCapture(e.pointerId); e.preventDefault(); };
  corner.onpointermove = e => { if (from) go({ w: from.w + e.screenX - from.x, h: from.h + e.screenY - from.y }); };
  corner.onpointerup = corner.onpointercancel = corner.onlostpointercapture = () => { from = null; };
  corner.ondblclick = () => go(usual);
  corner.onkeydown = e => { const d = { ArrowRight: [20, 0], ArrowLeft: [-20, 0], ArrowDown: [0, 20], ArrowUp: [0, -20] }[e.key]; if (d) { e.preventDefault(); const s = kept(); go({ w: s.w + d[0], h: s.h + d[1] }); } };
}

export function startText(smaller, bigger) {
  const set = step => {
    const at = steps.includes(load(TEXT, 1)) ? steps.indexOf(load(TEXT, 1)) : 1, i = Math.max(0, Math.min(steps.length - 1, at + step));
    if (step) save(TEXT, steps[i]); document.documentElement.style.setProperty("--text", steps[i]); smaller.disabled = i === 0; bigger.disabled = i === steps.length - 1;
  };
  smaller.onclick = () => set(-1); bigger.onclick = () => set(1); set(0);
}
