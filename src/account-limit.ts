/**
 * Which sub-accounts one call may touch.
 *
 * The token decides whose account a call runs in, and for a token of one sub-account HighLevel holds that line itself. An
 * agency token reaches every account of the agency, and a call can name them in many places. So the FINAL call is judged
 * here: the parameters after every default is filled in, and the path, query, headers and body built from them. It runs
 * before anything is sent, the check of the token included.
 *
 * Always: an operation's own `locationId` must be the chosen account. Nothing more is asked of a server without a limit.
 * Under GHL_ALLOWED_LOCATIONS:
 *  - a selector, in the path, the query or the body, must be exactly an allowed id, or a list of them, whatever its length, and
 *    a single one must be the chosen account; what cannot be read is refused, not passed;
 *  - a call that works on the whole agency must have such a selector. An allowed id anywhere else (a name, a note, a URL, a
 *    nested object) says nothing about what the call does, so it does not count;
 *  - outside the selectors lies the client's own data, where `location_id` may be a shop. There only a value with the shape of
 *    an account id counts, and it must be an allowed one;
 *  - no other configured account may appear anywhere.
 *
 * What this cannot see: whose object an id belongs to. For three invoice calls that name no account, owner-check.ts reads it. For the
 * other calls that name none, token-account.ts asks GHL whose token it is.
 */
import { needsOwnerCheck } from "./owner-check.js";
import { quote } from "./question.js";
import type { CatalogAction } from "./types.js";
import { fieldAt } from "./weighs.js";

export interface SentParts { path: string; query: Record<string, unknown>; headers?: Record<string, unknown>; body: Record<string, unknown> }
export interface LimitInput {
  action: CatalogAction;
  /** execute_action's params, after the location defaults are filled in. */
  params: Record<string, unknown>;
  /** The request built from them, or null when it cannot be built (then nothing can be sent either). */
  sent: SentParts | null;
  /** The account the call runs in; null for a single token when it is not known. */
  selectedId: string | null;
  /** The operation has a `locationId` of its own, which the chosen account is filled into (twins.ts, locationShapeOf). */
  pinned: boolean;
  /** execute_action's own locationId, when a server with a single token was asked for an account it cannot choose. */
  requestedId?: string | null;
  /** GHL_ALLOWED_LOCATIONS; null when the server is not limited. */
  allowed: ReadonlySet<string> | null;
  /** Configured accounts outside the limit. */
  outside: ReadonlySet<string>;
}

/** On these two, `altId` is the message id of an outside mail provider, not an account. */
export const altIdIsMessageId = (action: Pick<CatalogAction, "path">) => /^\/conversations\/messages\/(inbound|outbound)$/.test(action.path);

const MAX_DEPTH = 100; // the design JSON of a page or an e-mail goes deep
/** `locationIds[]`, `location_ids`, `LocationIDs` and `locationIds.0` are one key. */
const plainKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/\d+$/, "");
const NOT_AN_ACCOUNT = /(service|meeting|thread)locationids?$/; // a calendar service's place, a meeting place, a Threads tag
const isAccountKey = (k: string) => /locations?ids?|subaccounts?ids?/.test(k) && !NOT_AN_ACCOUNT.test(k);
const isAltId = (k: string) => /altids?$/.test(k);
const isAccountField = (name: string) => { const k = plainKey(name); return /((locations?|subaccounts?)(ids?)?|altids?)$/.test(k) && !NOT_AN_ACCOUNT.test(k); };
const NAMES_A_FIELD = new Set(["field", "fieldname", "property", "column", "attribute", "key", "k", "name", "id", "path"]);
const OPERATOR = new Set(["operator", "op", "condition", "comparator", "type", "group"]);
const TYPE_KEYS = new Set(["type", "usertype", "accounttype", "tokentype", "level"]);
/** Objects of the agency whose own accounts a call cannot show. */
const OWNER_UNKNOWN = /^\/(users|custom-menus)\/\{[^}]+\}\/?$/;
/** Agency families, for operations the docs build has no token mark for (hand-written or no longer documented). */
const AGENCY_PATH = /^\/(companies|custom-menus|saas|saas-api|snapshots|users)(\/|$)|^\/locations\/(search)?$|^\/oauth\/|^\/wallet\/usage/;
const forTheAgency = (action: CatalogAction) => action.agencyToken === true || AGENCY_PATH.test(action.path);

/** The commands of the agency itself (its plans, its wallet, its users): no sub-account belongs to them, so there is none to prove. */
export const isAgencysOwn = (action: CatalogAction) => forTheAgency(action) && !needsOwnerCheck(action);

/** A name or an id that the caller wrote stands in quotes, so that it cannot speak for the server. */
const asWritten = (word: string) => (word === TOO_DEEP ? word : quote(word, 64));
const TOO_DEEP = "a value nested too deep";
/** Nothing said: missing, null, blank text, or a list of such. */
export const isAbsent = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.every(isAbsent));

// ── selectors ──────────────────────────────────────────────────────────────────────────────────────────────────

type SelectorKind = "one" | "alt" | "list" | "comma list";
export interface Selector { name: string; kind: SelectorKind }

/** The fields GHL documents for this operation, in the path, the query or the body, that choose the sub-account(s) it works on. */
export function selectorsOf(action: CatalogAction): Selector[] {
  const names = [...[...action.path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]), ...action.parameters.filter((p) => p.in === "query").map((p) => p.name), ...Object.keys((action.requestBody?.schema?.properties ?? {}) as object)];
  const kindOf = (k: string): SelectorKind | null =>
    k === "locationid" || k === "subaccountid" ? "one"
      : k === "altid" ? (altIdIsMessageId(action) ? null : "alt")
      : k === "locationids" || k === "subaccountids" ? "list"
      : k === "sharelocationid" ? "comma list"
      : k === "locations" && /^\/custom-menus/.test(action.path) ? "list" : null;
  return [...new Set(names)].flatMap((name) => { const kind = kindOf(plainKey(name)); return kind ? [{ name, kind }] : []; });
}

export interface NamedAccount {
  /** The sub-account in a field that HighLevel's page documents for this command. */
  id?: string;
  /** The sub-account in another field. HighLevel may never look at it, so it only shows what the caller wants. */
  loose?: string;
  /** The first of these fields. */
  field?: string;
  /** The agency, in a field that the page documents. */
  agency?: string;
  /** The account stands only inside a form, not in the selector of the call. The token must still be checked against it. */
  inner?: boolean;
  /** Why the call is refused. */
  conflict?: string; odd?: string;
}
/**
 * The account that a request names itself. `values` are the values that go out. Two different ones, or one that is no plain text, are a
 * conflict: the token would pick the one and the fields the other. altType turns an altId into an agency, so it counts only where the
 * page documents both, with a word that the page allows.
 */
export function accountInRequest(action: CatalogAction, values: Record<string, unknown>): NamedAccount {
  const properties = (action.requestBody?.schema?.properties ?? {}) as Record<string, { enum?: unknown }>;
  const page = new Set([...action.parameters.map((p) => p.name), ...Object.keys(properties)]), own = new Set(selectorsOf(action).filter((s) => s.kind === "one" || s.kind === "alt").map((s) => s.name));
  for (const name of ["altId", "altType"]) if (!page.has(name) && !isAbsent(values[name])) return { odd: `${asWritten(name)} is no field of this command on HighLevel's page` };
  const allowed = action.parameters.find((p) => p.name === "altType")?.enum ?? properties.altType?.enum;
  if (!isAbsent(values.altType) && Array.isArray(allowed) && !allowed.includes(values.altType)) return { odd: `"altType" must be ${allowed.map((x) => quote(x, 40)).join(" or ")} here, by HighLevel's page` };
  const whole = values.altType === "company" && own.has("altId"), agency = whole ? values.altId : page.has("companyId") ? values.companyId : undefined;
  const found: { id: string; field: string; own: boolean }[] = [];
  for (const [key, v] of Object.entries(values)) {
    // A field that the page does not name counts only under HighLevel's own spelling: `location_id` may be a shop of the client.
    if (isAbsent(v) || !(own.has(key) || ["locationId", "subAccountId"].includes(key)) || (key === "altId" && whole)) continue;
    if (typeof v !== "string") return { conflict: `${asWritten(key)} is no plain text` };
    if (found.length && found[0].id !== v) return { conflict: `${asWritten(found[0].field)} names ${asWritten(found[0].id)}, and ${asWritten(key)} names ${asWritten(v)}` };
    found.push({ id: v, field: key, own: own.has(key) });
  }
  const id = found.find((f) => f.own)?.id, inners = innerAccounts(action, values), top = id ?? found[0]?.id;
  if (top !== undefined) {
    const inner = inners.find((f) => f.value !== top);
    if (inner) return { conflict: `${asWritten(found[0].field)} names ${asWritten(top)}, and ${asWritten(inner.at)} names ${typeof inner.value === "string" ? asWritten(inner.value) : "something that is no plain text"}` };
  } else if (inners.length) {
    // The call itself names no account. The nested field still names one, so the token must be checked against it.
    for (const inner of inners) if (typeof inner.value !== "string") return { conflict: `${asWritten(inner.at)} is no plain text` };
    const first = inners[0]!, other = inners.find((f) => f.value !== first.value);
    if (other) return { conflict: `${asWritten(first.at)} names ${asWritten(String(first.value))}, and ${asWritten(other.at)} names ${asWritten(String(other.value))}` };
    return { id: first.value as string, field: first.at, inner: true, ...(typeof agency === "string" && !isAbsent(agency) && { agency }) };
  }
  return { ...(id ? { id } : found.length ? { loose: found[0].id } : {}), ...(found.length && { field: found[0].field }), ...(typeof agency === "string" && !isAbsent(agency) && { agency }) };
}

/**
 * The account that a page documents inside a form of the body too: `sendEstimateDetails.altId`, `modifiedPostPayload.locationId`. A
 * filter only looks for something, so it names no account to act in.
 */
function innerAccounts(action: CatalogAction, values: Record<string, unknown>): { at: string; value: unknown }[] {
  const found: { at: string; value: unknown }[] = [];
  const walk = (v: unknown, path: string[]) => {
    if (!v || typeof v !== "object" || path.length > 12) return;
    if (Array.isArray(v)) return void v.forEach((x) => walk(x, path));
    for (const [key, x] of Object.entries(v)) {
      const at = [...path, key];
      if (path.length && ["altId", "locationId", "subAccountId"].includes(key)) {
        if (!isAbsent(x) && fieldAt(action, at)) found.push({ at: at.join("."), value: x });
      } else if (!/filter/i.test(key)) walk(x, at);
    }
  };
  walk(values, []);
  return found;
}

/** The ids of a selector exactly as they will be sent, or null when it is not plain text or a plain list. */
function idsOf(kind: SelectorKind, v: unknown): string[] | null {
  if (kind === "list") return Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string") ? (v as string[]) : null;
  if (typeof v !== "string") return null;
  return kind === "comma list" ? v.split(",") : [v];
}

// ── everything else in a call ──────────────────────────────────────────────────────────────────────────────────

function parseText(text: string): unknown {
  if (!/^\s*[[{"]/.test(text)) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}
const unescapeText = (s: string) => s.replace(/\\u([0-9a-f]{4})/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
  .replace(/%([0-7][0-9a-f])/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));

/** Every key and string of a value, the JSON written inside strings included. */
function allText(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > MAX_DEPTH) return out;
  if (typeof value === "string") { out.push(value, unescapeText(value)); const inner = parseText(value); if (inner !== undefined) allText(inner, out, depth + 1); }
  else if (Array.isArray(value)) value.forEach((v) => allText(v, out, depth + 1));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) { out.push(k); allText(v, out, depth + 1); }
  else if (value !== undefined && value !== null) out.push(String(value));
  return out;
}
/** The shape of a sub-account id: 20 letters and digits, not digits alone (a Google place has 20 of those). */
const isAccountShaped = (t: string) => /^(?=\d*[A-Za-z])[A-Za-z0-9]{20}$/.test(t);
const LINK = /(?:(?:https?:)?\/\/|www\.)[\w-]+(?:\.[\w-]+)+[^\s"'<>\\,(){}[\]|]*/gi;
/** A text without its links. A last parameter name cut off by a space or a bracket stays: its value stands behind it. */
const withoutLinks = (text: string) => text.replace(LINK, (link) => ` ${/[?&#]([^?&#=]*)$/.exec(link)?.[1] ?? ""}`);
/** What looks like an account id in a value. Links are left out: they are full of other ids, and linkedAccounts reads them. */
const accountShaped = (value: unknown) => allText(value).flatMap((t) => withoutLinks(t).split(/[^A-Za-z0-9]+/)).filter(isAccountShaped);

const HIGHLEVEL_HOST = /(^|\.)(gohighlevel\.com|highlevel\.com|leadconnectorhq\.com|msgsndr\.com)$/i;
/** The accounts a link speaks of: its account parameters on any site, and the account part of the path in HighLevel's own links. */
function linkedAccounts(link: string): string[] {
  const [address, ...params] = link.split(/[?&#;]/);
  const found = params.flatMap((p) => {
    const at = p.indexOf("="); const k = plainKey(p.slice(0, Math.max(at, 0)).replace(/^\/+/, ""));
    return at > 0 && (isAccountKey(k) || isAltId(k) || /^(locations?|subaccounts?)$/.test(k)) ? p.slice(at + 1).split(/[^A-Za-z0-9]+/) : [];
  });
  const host = /^(?:https?:)?\/*([^/:]+)/i.exec(address)?.[1] ?? "";
  // An agency may run the app on its own domain; there the route gives it away.
  const inPath = HIGHLEVEL_HOST.test(host) ? /\/(?:locations?|hooks)\/([^/]+)/gi : /\/v2\/location\/([^/]+)/gi;
  return [...found, ...[...address.matchAll(inPath)].map((m) => m[1])].filter(isAccountShaped);
}

/** Every key with its value, at any depth, the JSON written inside strings included. */
function* everyKey(value: unknown, depth = 0): Generator<{ key: string; k: string; value: unknown }> {
  if (depth > MAX_DEPTH) return;
  const v = typeof value === "string" ? parseText(value) : value;
  if (Array.isArray(v)) { for (const x of v) yield* everyKey(x, depth + 1); return; }
  if (!v || typeof v !== "object") { if (typeof value === "string" && typeof v === "string") yield* everyKey(v, depth + 1); return; }
  for (const [key, x] of Object.entries(v)) { yield { key, k: plainKey(key), value: x }; yield* everyKey(x, depth + 1); }
}

/** Reads data that is not a selector: collects what is shaped like an account id in a place that speaks of accounts. */
class DataReading {
  readonly ids = new Set<string>();
  tooDeep = false;
  constructor(private readonly action: CatalogAction) {}
  private add(value: unknown) { for (const id of accountShaped(value)) this.ids.add(id); }

  walk(v: unknown, depth = 0): void {
    if (depth > MAX_DEPTH) { this.tooDeep = true; return; }
    if (typeof v === "string") { this.text(v, depth); return; }
    if (Array.isArray(v)) {
      if (v.some((x) => typeof x === "string" && isAccountField(x))) this.add(v); // ["location_id", "eq", "<id>"]
      v.forEach((x) => this.walk(x, depth + 1));
      return;
    }
    if (!v || typeof v !== "object") return;
    const entries = Object.entries(v as Record<string, unknown>).map(([key, value]) => ({ k: plainKey(key), last: plainKey(key.split(/[^A-Za-z0-9]+/).filter(Boolean).at(-1) ?? ""), value }));
    // { field: "location_id", operator: "eq", value: "<id>" }
    const named = entries.find((e) => NAMES_A_FIELD.has(e.k) && typeof e.value === "string" && isAccountField(e.value));
    if (named && entries.some((e) => OPERATOR.has(e.k) || /^v(al(ue)?)?s?$/.test(e.k))) for (const e of entries) if (e !== named) this.add(e.value);
    for (const { k, last, value } of entries) {
      if (isAccountKey(k) || (isAltId(k) && !altIdIsMessageId(this.action)) || /^(locations?|subaccounts?)$/.test(last)) this.add(value); // "filters[locations]" too
      if (k === "twiliophone") this.add(value); // numbers keyed by location id
      this.walk(value, depth + 1);
    }
  }

  private text(s: string, depth: number): void {
    const inner = parseText(s);
    if (inner !== undefined && typeof inner !== "number") this.walk(inner, depth + 1);
    const plain = unescapeText(s);
    for (const link of plain.match(LINK) ?? []) linkedAccounts(link).forEach((id) => this.ids.add(id));
    // locationIds":["<id>","<id>"], locationId=<id>, locations: <id> or location_id in ("<id>"), inside text that is not JSON as a whole
    for (const m of withoutLinks(plain).matchAll(/(?:(?:location|sub[\W_]{0,3}account)s?(?:[\W_]{0,3}ids?)?|alt[\W_]{0,3}ids?)(?:\W{1,12}(?:eq|is|in|equals?|contains|any))?[^A-Za-z0-9]{1,12}([A-Za-z0-9]{20}(?:[\s"'\\,[\]]{1,12}[A-Za-z0-9]{20})*)(?![A-Za-z0-9])/gi)) this.add(m[1]);
  }
}

// ── the rules ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Under a limit: the field that names another account than the chosen one, if any. */
function otherThanSelected(action: CatalogAction, params: Record<string, unknown>, selectors: Selector[], selectedId: string): string | null {
  for (const s of selectors) if ((s.kind === "one" || s.kind === "alt") && !isAbsent(params[s.name]) && params[s.name] !== selectedId) return s.name;
  const documentsAlt = selectors.some((s) => s.kind === "alt") || /^\/invoices/.test(action.path);
  if (altIdIsMessageId(action)) return null;
  const known = new Set(selectors.map((s) => s.name));
  for (const [key, value] of Object.entries(params)) {
    const k = plainKey(key);
    if (known.has(key) || !(isAltId(k) || /^(location|subaccount)id$/.test(k))) continue;
    if (accountShaped(value).some((id) => id !== selectedId)) return key;
  }
  // An invoice's nested parts repeat its account; elsewhere a nested `altId` is the client's own data.
  if (documentsAlt) for (const { key, k, value } of everyKey(params)) if (isAltId(k) && !isAbsent(value) && value !== selectedId) return key;
  return null;
}

/** What two agency operations may do under a limit: they can show or hand out something beyond the accounts they list. */
function beyondTheList(action: CatalogAction, params: Record<string, unknown>): string | null {
  if (action.method === "POST" && /^\/custom-menus\/?$/.test(action.path)) {
    for (const name of ["showOnCompany", "showToAllLocations"]) if (params[name] !== false) return `${name} must be false`;
    for (const { key, k, value } of everyKey(params)) if ((k === "showoncompany" || /all(locations?|subaccounts?)$/.test(k)) && value !== false) return `${asWritten(key)} must be false`;
  }
  if (/^\/snapshots\/share\/link$/.test(action.path)) {
    if (params.share_type !== "location_link") return `share_type must be "location_link"`;
    for (const { key, k, value } of everyKey(params)) {
      if (k === "sharetype" && value !== "location_link") return `${asWritten(key)} must be "location_link"`;
      if (k.includes("relationship") && !isAbsent(value)) return `${asWritten(key)} would share it with another agency`;
    }
  }
  return null;
}

function ownerUnknown(action: CatalogAction): string {
  const what = action.path.split("/")[1];
  const how = action.method !== "GET" ? "Do it from a server without the limit."
    : what === "users" ? "To read a person, call users-v3__search-users with the user id in ids, and locationId."
    : "To read a menu link, call custom-menus-v3__get-custom-menus with locationId.";
  return `nothing in this call shows whose ${what} entry it is. ${how}`;
}

/** A path value that would address another route than the operation's: nothing, a list, an object, or a step up. */
const changesTheRoute = (v: unknown) => !["string", "number", "boolean"].includes(typeof v) || /^\s*\.{0,2}\s*$/.test(String(v));

/** Why this call may not be sent, or null. */
export function accountLimitProblem({ action, params, sent, selectedId, pinned, requestedId, allowed, outside }: LimitInput): string | null {
  const selectors = selectorsOf(action);
  if (selectedId) {
    const key = allowed ? otherThanSelected(action, params, selectors, selectedId) : pinned && params.locationId !== selectedId ? "locationId" : null;
    if (key) return `Conflicting locations: "${selectedId}" selects the token, but ${asWritten(key)} names something else. Refusing rather than letting one pick the credential and the other pick the target.`;
  }
  if (!allowed) return null;

  const limit = `GHL_ALLOWED_LOCATIONS limits this server to ${allowed.size} sub-account(s)`;
  const others = new Set<string>(); const unreadable = new Set<string>(); let named = false;
  if (requestedId && !allowed.has(requestedId)) others.add(requestedId);

  for (const p of action.parameters) if (p.in === "path" && params[p.name] !== undefined && changesTheRoute(params[p.name])) unreadable.add(p.name);
  for (const s of selectors) {
    const value = params[s.name];
    if (isAbsent(value)) continue;
    const ids = idsOf(s.kind, value);
    if (!ids) { unreadable.add(s.name); continue; }
    const foreign = ids.filter((id) => !allowed.has(id));
    foreign.forEach((id) => others.add(id));
    // An altId is a sub-account only beside altType "location".
    if (!foreign.length && (s.kind !== "alt" || params.altType === "location")) named = true;
  }

  // The rest. On an agency operation a top-level key that speaks of accounts is held to the same standard as a selector.
  const known = new Set(selectors.map((s) => s.name));
  const agency = forTheAgency(action);
  const rest = Object.fromEntries(Object.entries(params).filter(([key]) => !known.has(key)));
  if (agency) for (const [key, value] of Object.entries(rest)) {
    const k = plainKey(key);
    if (isAbsent(value) || !(isAccountKey(k) || isAltId(k))) continue;
    const ids = idsOf(Array.isArray(value) ? "list" : "one", value);
    if (!ids) unreadable.add(key); else ids.filter((id) => !allowed.has(id)).forEach((id) => others.add(id));
  }
  const data = new DataReading(action);
  data.walk(rest);
  if (sent) data.walk(sent.headers ?? {});
  for (const id of data.ids) if (!allowed.has(id)) others.add(id);
  // Values that are neither text nor keyed by a readable id: a user's numbers are keyed by location id.
  if (/^\/users/.test(action.path)) for (const { key, k, value } of everyKey(params)) if (k === "twiliophone" && !isAbsent(value)) {
    const map = typeof value === "string" ? parseText(value) : value;
    if (!map || typeof map !== "object" || Array.isArray(map)) unreadable.add(key); else Object.keys(map).filter((id) => !allowed.has(id)).forEach((id) => others.add(id));
  }

  if (others.size) return `${limit}, and the call names other(s): ${[...others].map(asWritten).join(", ")}.`;
  if (data.tooDeep) unreadable.add(TOO_DEEP);
  if (unreadable.size) return `${limit}, and ${[...unreadable].map(asWritten).join(", ")} does not say plainly which it means. Send plain ids.`;
  if (OWNER_UNKNOWN.test(action.path)) return `${limit}, and ${ownerUnknown(action)}`;

  const company = Object.entries(params).some(([key, value]) => /(compan(y|ies)|agenc(y|ies))ids?$/.test(plainKey(key)) && !isAbsent(value));
  if (agency || company) {
    if (AGENCY_PATH.test(action.path) && Object.entries(params).some(([key, value]) => TYPE_KEYS.has(plainKey(key)) && allText(value).map(plainKey).some((t) => t === "agency" || (t === "company" && plainKey(key) !== "type")))) {
      return `${limit}, and the call is for the whole agency.`;
    }
    const beyond = beyondTheList(action, params);
    if (beyond) return `${limit}, so here ${beyond}.`;
    if (sent && !named) {
      if (needsOwnerCheck(action)) { if (!selectedId) return `${limit}, and this call does not say which. Pass locationId.`; }
      else {
        const fields = selectors.map((s) => s.name);
        return `${limit}, and this call works on the whole agency unless it names a sub-account. ${fields.length ? `Put an allowed id in ${fields.join(" or ")}, exactly as it is, or pass locationId.` : "It has no field for one, so do it from a server without the limit."}`;
      }
    }
  }

  // The second net: whatever the first one did not think of, no other configured account may appear in the call.
  if (outside.size) {
    const text = [...allText(params), ...(sent ? [decodeURIComponent(sent.path), ...allText(sent.query), ...allText(sent.headers ?? {}), ...allText(sent.body)] : [])].join("\n").toLowerCase();
    const hit = [...outside].find((id) => text.includes(id.toLowerCase()));
    if (hit) return `${limit}, and the call contains the id of another configured one: ${hit}.`;
  }
  return null;
}
