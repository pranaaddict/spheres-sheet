// Talking to the Google Sheet. Used by the panel and by the background page.
import { OBR, load } from "./shared.js";
import { LINK } from "./config.js";
import { summary } from "./rules.js";
export const CODE = "spheres-sheet/code", SUMMARY = "spheres-sheet/character";

export function link() {
  // Normally just the code. "address#code" also works, for the test server or another script.
  const text = String(load(CODE, "")).trim(), [url, key] = text.includes("#") ? text.split("#") : [LINK, text.replace(/^.*:\s*/, "")];
  const local = ["localhost", "127.0.0.1"].includes(location.hostname) && url === location.origin + "/mock";
  return (local || /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) && /^[0-9a-f]{64}$/.test(key || "") ? { url, key } : null;
}
async function ask(change, id) {
  const { url, key } = link();
  // Sent as plain text on purpose: browsers then skip a pre-check that Google does not answer.
  const res = await fetch(url, { method: "POST", body: JSON.stringify({ key, id, change }), signal: AbortSignal.timeout(45000), credentials: "omit" });
  const out = await res.json();
  if (!out.ok) throw Object.assign(new Error(out.error || "The sheet did not answer."), { fromSheet: true });
  return out;
}
/** Reads, or changes and reads. A change that got lost is sent once more with the same id, so it cannot count twice. */
export async function send(change, id) {
  try { return await ask(change, id); } catch (e) { if (e.fromSheet || !change) throw e; return ask(change, id); }
}

/** A short name for the character that everyone may see. The link code cannot be worked out from it. */
export async function charId() {
  const l = link(); if (!l) return "";
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("spheres-sheet:" + l.key)));
  return [...b.slice(0, 8)].map(x => x.toString(16).padStart(2, "0")).join("");
}
/** Tells the table how the character is doing. Without a sheet, takes it back. */
export async function publish(sheet) {
  if (OBR.isAvailable && OBR.isReady) await OBR.player.setMetadata({ [SUMMARY]: sheet ? summary(sheet, await charId()) : undefined });
}
