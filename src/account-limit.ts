/**
 * Which sub-accounts one call may touch.
 *
 * The token decides whose account a call runs in, and for a token of one sub-account HighLevel holds that line itself. An
 * agency token reaches every account of the agency, and a call can name them in many places. So the FINAL call is judged
 * here: the parameters after every default is filled in, and the path, query, headers and body built from them. It runs
 * before anything is sent, the check of the token included.
 *
 * Two rules hold always: an `altId`, and a single location id at the top, must be the chosen account.
 * Under GHL_ALLOWED_LOCATIONS more holds: every account the call names must be allowed; what cannot be read is refused, not
 * passed; a call on the whole agency must name an allowed account; and no other configured account may appear anywhere.
 *
 * What this cannot see: whose object an id belongs to. A contact or an invoice id says nothing about its account.
 */
import type { CatalogAction } from "./types.js";

export interface SentParts { path: string; query: Record<string, unknown>; headers?: Record<string, unknown>; body: Record<string, unknown> }
export interface LimitInput {
  action: CatalogAction;
  /** execute_action's params, after the location defaults are filled in. */
  params: Record<string, unknown>;
  /** The request built from them, or null when it cannot be built (then nothing can be sent either). */
  sent: SentParts | null;
  /** The account whose token is used; null for a server with a single token. */
  selectedId: string | null;
  /** execute_action's own locationId, when a server with a single token was asked for an account it cannot choose. */
  requestedId?: string | null;
  /** GHL_ALLOWED_LOCATIONS; null when the server is not limited. */
  allowed: ReadonlySet<string> | null;
  /** Configured accounts outside the limit. */
  outside: ReadonlySet<string>;
}

/** On these two, `altId` is the message id of an outside mail provider, not an account. */
export const altIdIsMessageId = (action: Pick<CatalogAction, "path">) => /^\/conversations\/messages\/(inbound|outbound)$/.test(action.path);

const MAX_DEPTH = 24;
/** `locationIds[]`, `location_ids`, `LocationIDs` and `locationIds.0` are one key. */
const plainKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/\d+$/, "");
const NOT_AN_ACCOUNT = /(service|meeting|thread)locationids?$/; // a calendar service's place, a meeting place, a Threads tag
const isAccountKey = (k: string) => /locations?ids?|subaccounts?ids?/.test(k) && !NOT_AN_ACCOUNT.test(k);
const isAltId = (k: string) => /altids?$/.test(k);
const NAMES_A_FIELD = new Set(["field", "fieldname", "property", "column", "attribute", "key", "k", "name", "id", "path"]);
const OPERATOR = new Set(["operator", "op", "condition", "comparator", "type", "group"]);
const TYPE_KEYS = new Set(["type", "usertype", "accounttype", "alttype", "tokentype", "level"]);
/** Objects of the agency whose own accounts a call cannot show. */
const OWNER_UNKNOWN = /^\/(users|custom-menus)\/\{[^}]+\}\/?$/;
/** Agency families, for operations the docs build has no token mark for (hand-written or no longer documented). */
const AGENCY_PATH = /^\/(companies|custom-menus|saas|saas-api|snapshots|users)(\/|$)|^\/locations\/(search)?$|^\/oauth\/|^\/wallet\/usage/;
const forTheAgency = (action: CatalogAction) => action.agencyToken === true || AGENCY_PATH.test(action.path);
/** The part of a query or body HighLevel documents for this operation: an account named elsewhere limits nothing. */
function documented(action: CatalogAction, part: Record<string, unknown>): Record<string, unknown> {
  const known = new Set([...action.parameters.map((p) => p.name), ...Object.keys((action.requestBody?.schema?.properties ?? {}) as object)].map(plainKey));
  return Object.fromEntries(Object.entries(part).filter(([k]) => known.has(plainKey(k))));
}
const isNothing = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

function parseText(text: string): unknown {
  if (!/^\s*[[{"]/.test(text)) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}
const unescapeText = (s: string) => s.replace(/\\u([0-9a-f]{4})/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));

/** Every key and string of a value, the JSON written inside strings included. */
function allText(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > MAX_DEPTH) return out;
  if (typeof value === "string") { out.push(value, unescapeText(value)); const inner = parseText(value); if (inner !== undefined) allText(inner, out, depth + 1); }
  else if (Array.isArray(value)) value.forEach((v) => allText(v, out, depth + 1));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) { out.push(k); allText(v, out, depth + 1); }
  else if (value !== undefined && value !== null) out.push(String(value));
  return out;
}

/** What a call says about accounts: the ids it names, and whatever about them cannot be read. */
class Reading {
  readonly ids = new Set<string>();
  readonly unreadable: string[] = [];
  company = false;
  agency = false;
  constructor(private readonly action: CatalogAction) {}

  /** The value of a key that names accounts: ids as text or a list of text, and nothing else. */
  private add(key: string, v: unknown, depth: number): void {
    if (isNothing(v)) return;
    if (depth > MAX_DEPTH) { this.unreadable.push(key); return; }
    if (Array.isArray(v)) { v.forEach((x) => this.add(key, x, depth + 1)); return; }
    if (typeof v !== "string") { this.unreadable.push(key); return; }
    const inner = parseText(v);
    if (inner !== undefined) { this.add(key, inner, depth + 1); return; }
    const parts = v.split(/[\s,;|]+/).filter(Boolean);
    for (const id of parts) (/^[A-Za-z0-9_-]+$/.test(id) ? this.ids.add(id) : this.unreadable.push(key));
  }

  walk(v: unknown, depth = 0): void {
    if (depth > MAX_DEPTH) { this.unreadable.push("a value nested too deep"); return; }
    if (typeof v === "string") { this.text(v, depth); return; }
    if (Array.isArray(v)) {
      // ["location_id", "eq", "<id>"]
      const at = v.findIndex((x) => typeof x === "string" && this.isAccountField(x));
      if (at >= 0) for (const id of allText(v).filter((x) => /^[A-Za-z0-9]{20}$/.test(x))) this.ids.add(id);
      v.forEach((x) => this.walk(x, depth + 1));
      return;
    }
    if (!v || typeof v !== "object") return;
    const entries = Object.entries(v as Record<string, unknown>).map(([key, value]) => ({ key, k: plainKey(key), value }));
    // { field: "location_id", operator: "eq", value: "<id>" }
    const named = entries.find((e) => NAMES_A_FIELD.has(e.k) && typeof e.value === "string" && this.isAccountField(e.value));
    if (named && entries.some((e) => OPERATOR.has(e.k) || /^v(al(ue)?)?s?$/.test(e.k))) {
      for (const e of entries) if (e !== named && !OPERATOR.has(e.k)) this.add(`${String(named.value)} filter`, e.value, depth + 1);
    }
    for (const { key, k, value } of entries) this.key(key, k, value, depth);
  }

  private key(key: string, k: string, value: unknown, depth: number): void {
    if (/all(locations?|subaccounts?)$/.test(k)) { if (!isNothing(value) && ![false, 0, "false", "0"].includes(value as never)) this.unreadable.push(key); return; }
    if (isAccountKey(k) || (isAltId(k) && !altIdIsMessageId(this.action))) { this.add(key, value, depth); return; }
    if (k === "twiliophone" && !isNothing(value)) { // numbers keyed by location id
      const map = typeof value === "string" ? parseText(value) : value;
      if (!map || typeof map !== "object" || Array.isArray(map)) this.unreadable.push(key); else Object.keys(map).forEach((id) => this.ids.add(id));
      return;
    }
    if (/^(locations?|subaccounts?)$/.test(k)) {
      if (/^\/custom-menus/.test(this.action.path)) { this.add(key, value, depth); return; }
      // Elsewhere these are places (an event's address, the cities of an ad): only what looks like an account id counts.
      for (const t of allText(value)) for (const id of t.split(/[^A-Za-z0-9]+/)) if (/^[A-Za-z0-9]{20}$/.test(id)) this.ids.add(id);
    }
    if (/(compan(y|ies)|agenc(y|ies))ids?$/.test(k) && !isNothing(value)) this.company = true;
    if (TYPE_KEYS.has(k)) {
      const said = allText(value).map(plainKey);
      // A plain `type` is somebody's data, except where a user or a menu of the agency is made.
      if ((k !== "type" || forTheAgency(this.action)) && (said.includes("agency") || (k !== "type" && said.includes("company")))) this.agency = true;
    }
    this.walk(value, depth + 1);
  }

  private isAccountField(name: string) { const k = plainKey(name); return /(locations?ids?|subaccounts?ids?|altids?)$/.test(k) && !NOT_AN_ACCOUNT.test(k); }

  private text(s: string, depth: number): void {
    const inner = parseText(s);
    if (inner !== undefined && typeof inner !== "number") this.walk(inner, depth + 1);
    // locationIds":["<id>","<id>"], locationId=<id> or location_id in ("<id>"), inside text that is not JSON as a whole
    for (const m of unescapeText(s).matchAll(/(?:location|sub[\W_]{0,3}account|alt)s?[\W_]{0,3}ids?(?:\W+(?:eq|is|in|equals?|contains|any))?((?:[^A-Za-z0-9]{1,12}[A-Za-z0-9]{20}(?![A-Za-z0-9]))+)/gi)) {
      for (const id of m[1].match(/[A-Za-z0-9]{20}/g) ?? []) this.ids.add(id);
    }
  }
}

/** An `altId` anywhere, or a single location id at the top, that is not the chosen account. */
function otherThanSelected(action: CatalogAction, params: Record<string, unknown>, selectedId: string): string | null {
  const alt = (v: unknown, depth: number): string | null => {
    if (!v || typeof v !== "object" || depth > MAX_DEPTH) return null;
    for (const [key, x] of Object.entries(v)) {
      if (!Array.isArray(v) && isAltId(plainKey(key)) && !isNothing(x) && x !== selectedId) return key;
      const deeper = alt(x, depth + 1);
      if (deeper) return deeper;
    }
    return null;
  };
  if (!altIdIsMessageId(action)) { const key = alt(params, 0); if (key) return key; }
  for (const [key, x] of Object.entries(params)) if (/^(location|subaccount)id$/.test(plainKey(key)) && !isNothing(x) && x !== selectedId) return key;
  return null;
}

/** Why this call may not be sent, or null. */
export function accountLimitProblem({ action, params, sent, selectedId, requestedId, allowed, outside }: LimitInput): string | null {
  if (selectedId) {
    const key = otherThanSelected(action, params, selectedId);
    if (key) return `Conflicting locations: "${selectedId}" selects the token, but ${key} names something else. Refusing rather than letting one pick the credential and the other pick the target.`;
  }
  if (!allowed) return null;

  const limit = `GHL_ALLOWED_LOCATIONS limits this server to ${allowed.size} sub-account(s)`;
  const said = new Reading(action);
  if (requestedId) said.ids.add(requestedId);
  said.walk(params);
  if (sent) { said.walk(sent.query); said.walk(sent.headers ?? {}); said.walk(sent.body); }
  const others = [...said.ids].filter((id) => !allowed.has(id));
  if (others.length) return `${limit}, and the call names other(s): ${others.join(", ")}.`;
  if (said.unreadable.length) return `${limit}, and ${[...new Set(said.unreadable)].join(", ")} does not say plainly which it means. Send plain sub-account ids.`;
  if (said.agency) return `${limit}, and the call is for the whole agency.`;
  if (OWNER_UNKNOWN.test(action.path)) return `${limit}, and nothing in this call shows whose ${action.path.split("/")[1]} entry it is. Do it from a server without the limit.`;

  if (sent && (said.company || forTheAgency(action))) {
    const inSent = new Reading(action);
    inSent.walk(documented(action, sent.query)); inSent.walk(documented(action, sent.body));
    const inPath = sent.path.split("/").some((part) => allowed.has(part));
    if (!inPath && !inSent.ids.size) return `${limit}, and this call works on the whole agency unless it names a sub-account in a field documented for that. Name an allowed one.`;
  }

  // The second net: whatever the first one did not think of, no other configured account may appear in the call.
  if (outside.size) {
    const text = [...allText(params), ...(sent ? [decodeURIComponent(sent.path), ...allText(sent.query), ...allText(sent.headers ?? {}), ...allText(sent.body)] : [])].join("\n").toLowerCase();
    const hit = [...outside].find((id) => text.includes(id.toLowerCase()));
    if (hit) return `${limit}, and the call contains the id of another configured one: ${hit}.`;
  }
  return null;
}
