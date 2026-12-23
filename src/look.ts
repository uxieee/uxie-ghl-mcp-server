/**
 * Where to see whether a write that got no answer was done. A person names the read for the calls where the address does not
 * show it (`look` in data/classed-writes.json); for the others it is the read at the same address, or at the one above it.
 */
import { quote } from "./question.js";
import type { CatalogAction } from "./types.js";

const folder = (path: string) => path.replace(/\{[^}]*\}/g, "{}").replace(/\/$/, "");
const placeholders = (path: string) => [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
const shown = (names: string[], params: Record<string, unknown>) => {
  const known = names.filter((n) => ["string", "number"].includes(typeof params[n]) && String(params[n]).length <= 80);
  return known.length ? ` with ${known.map((n) => `${n} ${quote(String(params[n]))}`).join(", ")}` : "";
};

/** The read that shows the object of this call: its address is the one of the call, up to the last id. With the id under the name that the read uses. */
export function readOf(action: CatalogAction, params: Record<string, unknown>, all: CatalogAction[]): { read: CatalogAction; with: Record<string, unknown>; id: string } | null {
  const own = placeholders(action.path), last = own[own.length - 1], at = folder(action.path.slice(0, action.path.lastIndexOf("}") + 1));
  if (!last || ["locationId", "companyId"].includes(last)) return null;
  const here = all.filter((a) => a.method === "GET" && (!a.classed || a.classed.class === "read") && folder(a.path) === at), read = here.find((a) => a.category === action.category && !a.deprecated) ?? here.find((a) => !a.deprecated) ?? here[0];
  if (!read || own.some((n) => params[n] === undefined)) return null;
  const places = Object.fromEntries(read.parameters.filter((p) => p.in === "query" && ["locationId", "altId", "altType"].includes(p.name)).map((p) => [p.name, params[p.name]]));
  return { read, with: { ...places, ...Object.fromEntries(placeholders(read.path).map((name, i) => [name, params[own[i]]])) }, id: String(params[last]) };
}

/** One phrase: "<command> with <values>, …". */
export function lookFor(action: CatalogAction, params: Record<string, unknown>, all: CatalogAction[]): string {
  const look = action.classed?.look;
  if (look) return `${look.action}${shown(look.with ?? [], params)}${look.then ? `, ${look.then}` : ""}`;
  const reads = all.filter((a) => a.method === "GET");
  for (let at = folder(action.path); at.lastIndexOf("/") >= 0 && at !== ""; at = at.slice(0, at.lastIndexOf("/"))) {
    // One that GHL marks deprecated still shows the truth, but only when there is no other at this address.
    const same = reads.filter((a) => folder(a.path) === at), current = same.filter((a) => !a.deprecated);
    const here = current.length ? current : same;
    const read = here.find((a) => a.category === action.category) ?? here.find((a) => a.versionHeader === "v3") ?? here[0];
    // The read at the same address may have another name for the same id, and the agent needs that one.
    if (read) { const own = placeholders(action.path), its = placeholders(read.path); return `${read.id}${shown(its, Object.fromEntries(its.map((name, i) => [name, params[own[i]]])))}`; }
  }
  return "read the object that this call works on, or the list it belongs to";
}
