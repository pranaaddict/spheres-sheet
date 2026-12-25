// Runs for everyone in the room, even while the panel is closed: shows and records rolls.
import { OBR, CHANNEL, clean, addToLog } from "./shared.js";
OBR.onReady(() => OBR.broadcast.onMessage(CHANNEL, ({ data }) => {
  const r = clean(data); if (!r) return;
  r.secret = false; addToLog(r);
  OBR.notification.show(`${r.who}: ${r.what}${r.total === null ? "" : " = " + r.total}${r.flag ? " (" + r.flag + ")" : ""}`, "DEFAULT");
}));
