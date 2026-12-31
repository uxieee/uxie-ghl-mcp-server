/**
 * HighLevel's API version 4, behind the rules of the server.
 *
 * A call is judged as the version 3 command whose job it does: its class, its question, the limit on accounts and the one yes for one call
 * all know that command. Only the request itself is made anew, at the moment of the send. So no new address can lose a question.
 *
 *   command id ──► rule command (version 3) + its values ──► every rule, every question ──► wire(): the version 4 request
 *
 * Both names work for both versions: a version 4 id is judged as its version 3 twin, and a version 3 id goes out as version 4 when the
 * service is on version 4. `GHL_API_V3_AREAS` keeps services on version 3. What version 4 does not have stays on version 3.
 *
 * A value that version 4 cannot carry stops the call before anything is sent, and the answer says what to do. It is never left out in silence.
 */
import { withForgotten, withRightBody } from "./catalog-overrides.js";
import { quote } from "./question.js";
import type { Catalog, CatalogAction } from "./types.js";

type Params = Record<string, unknown>;
type Result = { status: number; data: unknown };
/** The whole message, for a refusal can quote the words of the user. HighLevel on 25 December 2026, in four services: "API version v4 is documented but not available yet. Use Version: v3 until it ships.", "Unsupported API version: v4. Supported versions: …", "Send Version: v3." */
const NOT_OPEN = /^(GHL API error \(HTTP \d{3}\) — )?(API version v4 is documented but not available yet\. Use Version: v3 until it ships\.|Unsupported API version: v4\. Supported versions: [\w., -]+|Send Version: v3\.)(; [\w-]+)?$/;
/** `note`: a value that the token says in version 4, so it did not go out. */
export type Wire = { action: CatalogAction; params: Params; note?: string; refuse?: undefined } | { refuse: string };

export const slotKey = (method: string, path: string) => `${method.toUpperCase()} ${path.replace(/\{[^}]*\}/g, "{}").replace(/\/+$/, "") || "/"}`;
const isObj = (v: unknown): v is Params => v !== null && typeof v === "object" && !Array.isArray(v);
const topNames = (a: CatalogAction) => new Set([...a.parameters.map((p) => p.name), ...Object.keys((a.requestBody?.schema?.properties ?? {}) as Params)]);

interface Move {
  /** Old name → new name, where only the name changed. Used in both directions. */
  names?: Record<string, string>;
  /** What else the request needs. Gets a copy of the values under their old names. */
  change?: (p: Params) => Params | { refuse: string };
  /** The other way, for a call under the version 4 name. */
  back?: (p: Params) => Params;
  /** What to do instead of a field that version 4 does not have. */
  instead?: Record<string, string>;
}

/** customFields[].field_value is called fieldValue in version 4. Both given and different: nobody knows which one is meant. */
const fieldValues = (p: Params): Params | { refuse: string } => {
  if (!Array.isArray(p.customFields)) return { ...p };
  for (const f of p.customFields) if (isObj(f) && "field_value" in f && "fieldValue" in f && JSON.stringify(f.field_value) !== JSON.stringify(f.fieldValue)) return { refuse: "One entry of customFields holds two different values, field_value and fieldValue. Give one of them." };
  return { ...p, customFields: p.customFields.map((f) => { if (!isObj(f) || !("field_value" in f)) return f; const { field_value, ...rest } = f; return { ...rest, fieldValue: field_value }; }) };
};
/** Version 2 writes the channels with capitals, and version 4 answers 422 to them. */
const CHANNELS: Record<string, string> = { Call: "call", Email: "email", SMS: "sms", WhatsApp: "whatsApp", GMB: "gmb", FB: "fb" };
const person = (p: Params): Params | { refuse: string } => {
  const q = fieldValues(p);
  if (typeof q.refuse === "string") return q;
  if (isObj((q as Params).dndSettings)) {
    const dnd = renamed((q as Params).dndSettings as Params, CHANNELS);
    if (isStop(dnd)) return dnd;
    (q as Params).dndSettings = dnd;
  }
  if ((q as Params).phone === "") return { refuse: 'Version 4 takes no empty phone. Leave phone out, or send null in a change to take the first phone away.' };
  return q;
};
const GENDER = { gender: "Version 4 has no field for it. Keep it in a custom field.", attachments: "Version 4 takes no attachments with a contact." };

/** The record of a note, once from its old place. Relations that name something else beside it: nobody knows which one was meant. */
const related = (objectKey: string, recordId: unknown, p: Params): Params | { refuse: string } => {
  if (recordId === undefined) return p;
  const only = [{ objectKey, recordId }];
  return p.relations === undefined || JSON.stringify(p.relations) === JSON.stringify(only) ? { ...p, relations: only } : { refuse: `This call names the ${objectKey} ${quote(recordId, 64)} and other relations too. Use the version 4 command for relations of your own.` };
};
const note = (objectKey: string, id: string): Move => ({ change: ({ [id]: recordId, ...p }) => related(objectKey, recordId, p) });
/** The old list gave all notes of one record. Version 4 gives pages, 100 at most. */
const notesOf = (objectKey: string, id: string): Move => ({ change: ({ [id]: recordId, offset, ...p }) => ({ limit: 100, count: true, ...p, ...(offset !== undefined && { skip: Number(offset) }), ...(p.limit !== undefined && { limit: Number(p.limit) }), ...related(objectKey, recordId, p) }) });
const WHO_NOTE = { userId: "Version 4 does not change who wrote a note. Leave userId out." };
/** The note itself is the object: version 4 needs no record beside it. */
const oneNote = (record: string, id = "id"): Move => ({ names: id === "id" ? {} : { [id]: "id" }, change: ({ [record]: _r, ...p }) => p, instead: WHO_NOTE });

const NEEDS_FIELD_KEY = "Version 4 wants the key of the new field: give fieldKey, for example \"plan\" for {{contact.plan}}.";
const customField = (isNew: boolean): Move => ({
  names: { model: "objectKey", maxNumberOfFiles: "maxFileLimit" },
  change: (p) => {
    const { acceptedFormat, acceptedFormats, textBoxListOptions, isMultipleFile, options, position, ...rest } = p as Params & { textBoxListOptions?: unknown; options?: unknown };
    if (acceptedFormat !== undefined && acceptedFormats !== undefined && JSON.stringify([acceptedFormat].flat()) !== JSON.stringify([acceptedFormats].flat())) return { refuse: "acceptedFormat and acceptedFormats are the same field and hold different values. Give one of them." };
    const formats = acceptedFormats ?? acceptedFormat, list = textBoxListOptions ?? options;
    if (position !== undefined && position !== 0) return { refuse: "Version 4 has no field for the position. Leave it out, or set GHL_API_V3_AREAS=+locations for this folder (the + leaves the other services as they are)." };
    if (isMultipleFile === true && rest.maxNumberOfFiles === undefined && rest.maxFileLimit === undefined) return { refuse: "Version 4 wants the number of files instead of isMultipleFile: give maxNumberOfFiles." };
    if (isNew && rest.fieldKey === undefined && rest.documentType !== "FOLDER") {
      if (typeof rest.name !== "string") return { refuse: NEEDS_FIELD_KEY };
      const key = rest.name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
      if (!key) return { refuse: NEEDS_FIELD_KEY };
      rest.fieldKey = key;
    }
    return { ...rest, ...(formats !== undefined && { acceptedFormats: typeof formats === "string" ? formats.split(",").map((x) => x.trim()).filter(Boolean) : formats }),
      ...(list !== undefined && { options: Array.isArray(list) ? list.map((o) => { if (!isObj(o)) return typeof o === "string" ? { label: o } : o; const { prefillValue, ...r } = o; return prefillValue === undefined ? r : { ...r, prefill: prefillValue }; }) : list }) };
  },
});
/** The kinds of files: version 3 takes a text with commas, version 4 a list. */
const oneList: Move = { change: (p) => (typeof p.acceptedFormats === "string" ? { ...p, acceptedFormats: p.acceptedFormats.split(",").map((x) => x.trim()).filter(Boolean) } : p) };
const folder: Move = { change: (p) => ({ ...p, documentType: "FOLDER" }) };
const KNOWLEDGE_BASE = "Version 4 wants the knowledge base too: give knowledgeBaseId.";
const withBase = (names?: Record<string, string>): Move => ({ names, change: (p) => (p.knowledgeBaseId === undefined ? { refuse: KNOWLEDGE_BASE } : p) });
const paged: Move = { names: { offset: "skip", search: "query" } };
const noCompany: Move = { change: ({ companyId: _c, ...p }) => p };
const IS_DRAFT = { isDraft: "Version 4 has no isDraft here: it reads what is live." };

/** By the version 3 address. A row stands here only when more than the address, or a dropped locationId, is different. */
const MOVES: Record<string, Move> = {
  "POST /contacts": { change: person, instead: GENDER },
  "POST /contacts/upsert": { change: person, instead: GENDER },
  "PUT /contacts/{}": { change: person, instead: GENDER },
  "POST /contacts/bulk/tags/update/{}": {
    change: ({ type, ...p }) => (type === undefined && p.operation !== undefined ? p : /^(add|remove)$/i.test(String(type)) ? { ...p, operation: String(type).toUpperCase() } : { refuse: 'type is "add" or "remove".' }),
    back: ({ operation, ...p }) => (operation === undefined ? p : { ...p, type: String(operation).toLowerCase() }),
  },
  "DELETE /contacts/{}/workflow/{}": { instead: { eventStartTime: "Version 4 takes a contact out of a workflow without a time. Leave it out." } },
  "GET /contacts/business/{}": { instead: { skip: "Version 4 pages with nextCursor from the answer before.", startAfter: "Version 4 pages with nextCursor from the answer before." } },
  "POST /contacts/{}/notes": note("contact", "contactId"),
  "GET /contacts/{}/notes": notesOf("contact", "contactId"),
  "GET /contacts/{}/notes/{}": oneNote("contactId"),
  "PUT /contacts/{}/notes/{}": oneNote("contactId"),
  "DELETE /contacts/{}/notes/{}": oneNote("contactId"),
  "POST /calendars/appointments/{}/notes": note("appointment", "appointmentId"),
  "GET /calendars/appointments/{}/notes": notesOf("appointment", "appointmentId"),
  "PUT /calendars/appointments/{}/notes/{}": oneNote("appointmentId", "noteId"),
  "DELETE /calendars/appointments/{}/notes/{}": oneNote("appointmentId", "noteId"),
  "PUT /notes/{}": { instead: WHO_NOTE },
  "POST /opportunities": { change: fieldValues },
  "PUT /opportunities/{}": { change: fieldValues },
  "GET /opportunities/search": { names: { pipeline_id: "pipelineId", pipeline_stage_id: "pipelineStageId", contact_id: "contactId", assigned_to: "assignedTo" }, change: ({ location_id: _l, ...p }) => p },
  "POST /locations/{}/customFields": customField(true),
  "PUT /locations/{}/customFields/{}": { ...customField(false), instead: { objectKey: "Version 4 does not move a field to another object.", parentId: "Version 4 does not move a field to another folder with this command." } },
  // Without a model all kinds are asked for: each row says which kind it is, and nothing is missing.
  // Version 4 shows the standard fields too when nobody says no (live 25 December 2026: 15 of them where version 3 shows none).
  "GET /locations/{}/customFields": { names: { model: "objectKey" }, change: (p) => ({ limit: 1000, documentType: "FIELD", includeStandards: false, ...p, ...(p.model === undefined && p.objectKey === undefined && { model: "all" }) }) },
  "GET /custom-fields/object-key/{}": { change: (p) => ({ limit: 1000, documentType: "ALL", ...p }) },
  "POST /custom-fields": oneList, "PUT /custom-fields/{}": oneList,
  "POST /custom-fields/folder": folder,
  "GET /locations/{}/custom-values": { change: (p) => ({ limit: 1000, ...p }) },
  "GET /locations/{}/tags": { change: (p) => ({ limit: 100, ...p }) },
  // HighLevel's pages call both path fields "id" since 1 January 2027; the address is the same.
  "DELETE /associations/relations/{}": { names: { relationId: "id" } },
  "GET /associations/relations/{}": { names: { recordId: "id" } },
  "GET /locations/{}/custom-values/{}": { names: { id: "customValueId" } },
  "PUT /locations/{}/custom-values/{}": { names: { id: "customValueId" } },
  "DELETE /locations/{}/custom-values/{}": { names: { id: "customValueId" } },
  "PUT /knowledge-bases/{}": { names: { id: "knowledgeBaseId" } },
  "PUT /knowledge-bases/faqs/{}": withBase({ id: "faqId" }),
  "DELETE /knowledge-bases/faqs/{}": withBase({ id: "faqId" }),
  "GET /brand-boards/locations/{}/brand-voices": paged, "GET /brand-boards/locations/{}/design-kits": paged,
  "GET /chat-widget/list": { names: { offset: "skip" }, change: (p) => ({ skip: 0, limit: 100, ...(p.offset !== undefined && { skip: p.offset }), ...p }), instead: { allInOneChatTypes: "Version 4 filters with chatType." } },
  "GET /saas/companies/{}/locations/{}/wallet-balance": noCompany,
  "POST /saas/companies/{}/wallet-transactions": { ...noCompany, instead: { users: "Version 4 has no filter by users here." } },
  "POST /saas/locations/{}/wallet-transactions": { instead: { users: "Version 4 has no filter by users here." } },
  "GET /saas/locations": noCompany, "DELETE /social-media-posting/{}/accounts/{}": noCompany,
  "GET /social-media-posting/oauth/{}/start": { instead: { returnUrl: "Version 4 takes no address to come back to." } },
};

const text = (v: unknown, long: number) => typeof v === "string" && v.length > long;
const longValue = (p: Params) => text(p.value, 2000) && "version 4 takes 2,000 characters at most";
const changedValue = (p: Params) => longValue(p) || (p.value === undefined && "version 4 keeps the value when a change does not name it, and version 3 clears it");
const newOptions = (p: Params) => (p.options !== undefined || p.textBoxListOptions !== undefined) && "version 4 does not replace the list of options";
const newValue = (p: Params) => longValue(p) || (typeof p.name === "string" && /[^\x00-\x7f]/.test(p.name) && "version 4 makes another merge key from this name");
/**
 * What version 4 does in another way than version 3, by HighLevel's own pages, where the request alone does not show it. A call under an old name
 * keeps what it meant, so it stays on version 3. By the version 3 address; the answer is the reason.
 */
const STAYS: Record<string, (p: Params) => string | false> = {
  "POST /locations/{}/customFields": (p) => p.parentId === undefined && p.documentType !== "FOLDER" && "version 4 wants a folder (parentId) for a new field",
  "PUT /locations/{}/customFields/{}": newOptions, "PUT /custom-fields/{}": newOptions,
  "POST /locations/{}/customValues": newValue, "POST /locations/{}/custom-values": newValue, "PUT /locations/{}/customValues/{}": changedValue, "PUT /locations/{}/custom-values/{}": changedValue,
  "POST /contacts/search": (p) => typeof p.query === "string" && p.query.length < 3 && "version 4 wants three characters or more",
  "POST /contacts/search/count": (p) => typeof p.query === "string" && p.query.length < 3 && "version 4 wants three characters or more",
  "GET /knowledge-bases/faqs": () => "version 4 gives 100 rows at most, and refuses a search and an offset",
  "GET /knowledge-bases/files": () => "version 4 gives 100 rows at most",
};
/** Two pages say that a request with the account is refused (422) when the token is one of a sub-account. A token of the agency does not get here: tools.ts. */
const NO_ACCOUNT = new Set(["POST /contacts", "POST /contacts/upsert"]);

const renamed = (p: Params, names: Record<string, string> | undefined): Params | { refuse: string } => {
  const out = { ...p };
  for (const [from, to] of Object.entries(names ?? {})) if (out[from] !== undefined) {
    if (out[to] !== undefined && JSON.stringify(out[to]) !== JSON.stringify(out[from])) return { refuse: `${quote(from, 40)} and ${quote(to, 40)} are the same field and hold different values. Give one of them.` };
    out[to] = out[from]; delete out[from];
  }
  return out;
};
const isStop = (p: Params | { refuse: string }): p is { refuse: string } => typeof p.refuse === "string" && Object.keys(p).length === 1;

/** Names of commands that HighLevel gave another name on its pages. The old one keeps working here. */
const NAMED_BEFORE: Record<string, string> = Object.fromEntries(["create", "get", "update", "delete"].map((x) => [`ticketing-v4__${x}-ticket`, `ticketing-v4__help-desk-${x}-ticket`]));

/**
 * `keep`: the services that stay on version 3, by the first part of their address or by the name of their commands; "all" keeps every one.
 * `wished`: those of them that the user named himself (v3Wishes).
 */
export function makeV4(old: Catalog, v4: Catalog, keep: string[] = [], wished: string[] = []) {
  v4 = { ...v4, actions: v4.actions.map((a) => withRightBody(withForgotten(a))) };
  /** Services of which HighLevel has said since our start that version 4 is not open there yet. */
  const later = new Set<string>();
  const rulesOf = new Map<string, CatalogAction>(), targets = new Map<string, CatalogAction>(), byId = new Map(v4.actions.map((a) => [a.id, a])), own = new Set(wished);
  for (const [before, now] of Object.entries(NAMED_BEFORE)) { const a = byId.get(now); if (a && !byId.has(before)) byId.set(before, a); }
  const oldBySlot = new Map<string, CatalogAction[]>();
  for (const a of old.actions) { const k = slotKey(a.method, a.path); oldBySlot.set(k, [...(oldBySlot.get(k) ?? []), a]); }
  for (const a of v4.actions) {
    for (const s of a.was ?? []) targets.set(slotKey(s.method, s.path), a);
    // The nearest version 3 command that our catalogue has: the one at the same address first, and of its two copies the newer one.
    for (const s of [...(a.was ?? [])].sort((x, y) => Number(slotKey("", y.path) === slotKey("", a.path)) - Number(slotKey("", x.path) === slotKey("", a.path)))) { const twins = oldBySlot.get(slotKey(s.method, s.path)); if (twins) { rulesOf.set(a.id, twins.find((t) => t.category.endsWith("-v3")) ?? twins[0]); break; } }
  }
  const kept = new Set(keep.map((k) => k.trim().toLowerCase()).filter(Boolean)), family = (category: string) => category.replace(/-v\d+$/, "").toLowerCase();
  const onV3 = (a: CatalogAction, to?: CatalogAction) => kept.has("all") || (to !== undefined && later.has(to.category)) || [family(a.category), a.path.split("/")[1]?.toLowerCase(), to && family(to.category), to?.path.split("/")[1]?.toLowerCase(), (to ?? a).category.toLowerCase()].some((x) => x !== undefined && kept.has(x));

  /**
   * A command that only version 4 has, of a service that stays on version 3: this server does not offer it. The exception is a service that
   * waits by our own default (V3_BY_DEFAULT): version 3 has no such command, so nobody loses a way. A user who names the service himself, or writes `all`, gets none of them.
   */
  const isOff = (a: CatalogAction) => byId.has(a.id) && !rulesOf.has(a.id) && onV3(a) && (kept.has("all") || later.has(a.category) || own.has(family(a.category)) || own.has(a.category) || !V3_BY_DEFAULT.includes(family(a.category)));

  return {
    isOff,
    /** HighLevel refuses the version itself: nothing was done, and the whole service stays on version 3 until the next start. */
    notOpen(sent: CatalogAction, { status, data }: Result): boolean {
      if (sent.versionHeader !== "v4" || ![400, 404, 501].includes(status) || !(typeof data === "string" && NOT_OPEN.test(data.trim()))) return false;
      later.add(sent.category); return true;
    },
    /** The version 4 command that a command goes out as, or null: it stays as it is. */
    targetOf(action: CatalogAction): CatalogAction | null {
      if (byId.has(action.id)) return action;
      const to = targets.get(slotKey(action.method, action.path));
      return to && !onV3(action, to) ? to : null;
    },
    /** A call under a version 4 name, as the rules know it: the version 3 command and its names. A command that is new in version 4 is its own rule. */
    asRule(id: string, params: Params): { action: CatalogAction; params: Params } | null {
      const a = byId.get(id); if (!a || isOff(a)) return null;
      const rule = rulesOf.get(a.id); if (!rule) return { action: a, params };
      const move = MOVES[slotKey(rule.method, rule.path)];
      const back = Object.fromEntries(Object.entries(move?.names ?? {}).filter(([o]) => topNames(rule).has(o)).map(([o, n]) => [n, o])), p = move?.back ? move.back(params) : { ...params };
      const out = renamed(p, Object.fromEntries(Object.entries(back).filter(([n]) => !topNames(rule).has(n))));
      return { action: rule, params: isStop(out) ? params : out };
    },
    /** The request that goes out for a command that the rules have let through. null: it goes out as it is, on its own version. */
    wire(action: CatalogAction, params: Params): Wire | null {
      const to = this.targetOf(action);
      if (!to) return null;
      if (to === action) return { action, params };
      const move = MOVES[slotKey(action.method, action.path)], given = { ...params };
      for (const [o, n] of Object.entries(action.paramAliases ?? {})) if (given[o] !== undefined) { given[n] ??= given[o]; delete given[o]; }
      const changed = move?.change ? move.change(given) : given;
      if (isStop(changed)) return changed;
      const out = renamed(changed, move?.names);
      if (isStop(out)) return out;
      // An account of the whole agency is another place than the one of the token. Version 4 has no field to say so here.
      if (out.altType !== undefined && out.altType !== "location" && !topNames(to).has("altType")) return { refuse: `API version 4 cannot do this for ${quote(out.altType, 40)}: it takes the sub-account of the token (${to.id}).` };
      const known = topNames(to), before = topNames(action), lost: string[] = [], told: string[] = params.companyId !== undefined && out.companyId === undefined ? ["companyId"] : [];
      for (const name of Object.keys(out)) {
        if (known.has(name) && !(name === "locationId" && NO_ACCOUNT.has(slotKey(to.method, to.path)))) continue;
        // The token says the account now, and version 4 answers 422 to a field for it. That the token is the right one was checked before.
        // Only a field that the old page knows as the account: `location_id` anywhere else was looked at by nobody, so it goes on and HighLevel says what it thinks of it.
        if (name === "locationId" || (["location_id", "altId", "altType"].includes(name) && before.has(name))) { delete out[name]; continue; }
        // A field that no page names goes on, as always. One that the old page names and the new one does not is lost in version 4.
        if (before.has(name) || move?.instead?.[name]) lost.push(name);
      }
      if (lost.length) return { refuse: `API version 4 does not have ${lost.map((n) => quote(n, 40)).join(", ")} for this command (${to.id}). ${[...new Set(lost.map((n) => move?.instead?.[n] ?? IS_DRAFT[n as "isDraft"] ?? `Leave ${quote(n, 40)} out, or look at the form with describe_action ${to.id}.`))].join(" ")}` };
      const missing = to.parameters.filter((p) => p.in === "path" && out[p.name] === undefined).map((p) => p.name);
      if (missing.length) return { refuse: `API version 4 also wants ${missing.map((n) => quote(n, 40)).join(", ")} for this command (${to.id}).` };
      return { action: to, params: out, ...(told.length && { note: `Version 4 takes no ${told.join(", ")} here: the agency is the one of the token.` }) };
    },
    /** Why a call under an old name keeps its version 3 request, or null. */
    stays: (action: CatalogAction, params: Params): string | null => STAYS[slotKey(action.method, action.path)]?.(params) || null,
    /** For a note under its old address: the read that shows whose note it is, and what it has to show. */
    pairOf(action: CatalogAction, params: Params): { read: CatalogAction; params: Params; objectKey: string; recordId: unknown } | null {
      const m = /^(GET|PUT|DELETE) \/(contacts|calendars\/appointments)\/\{\}\/notes\/\{\}$/.exec(slotKey(action.method, action.path)), read = byId.get("notes-v4__get-note");
      if (!m || !this.targetOf(action) || !read || (m[2] === "contacts" ? params.contactId : params.appointmentId) === undefined) return null;
      const onContact = m[2] === "contacts";
      return { read, params: { id: onContact ? params.id : params.noteId }, objectKey: onContact ? "contact" : "appointment", recordId: onContact ? params.contactId : params.appointmentId };
    },
    /** A call under a version 4 name whose service is on version 3: the fields that only version 4 has. Version 3 would drop them or do something else. */
    onlyInV4(id: string, action: CatalogAction, params: Params, falling = false): string[] {
      const a = byId.get(id); if (!a || a === action || targets.get(slotKey(action.method, action.path)) !== a || !(falling || onV3(action, a))) return [];
      const old = topNames(action), now = topNames(a), move = MOVES[slotKey(action.method, action.path)], back = new Set(Object.values(move?.names ?? {}));
      return Object.keys(params).filter((n) => params[n] !== undefined && now.has(n) && !old.has(n) && !back.has(n) && !(move?.back && n === "operation"));
    },
    ruleOf: (id: string) => rulesOf.get(byId.get(id)?.id ?? id) ?? null,
    actions: v4.actions,
    get: (id: string) => byId.get(id),
  };
}
export type V4 = ReturnType<typeof makeV4>;

/**
 * Nobody has made a change in these services with version 4 and read it back. So they stay on version 3, each one for the reason beside it, and each one
 * leaves this list after its live proof. (Forms left it without one: its only change needs a file, and this server sends text.)
 * The first two answered reads as version 4 in a live test account on 25 and 28 December 2026. The others were never asked there: a read of the help desk
 * makes lists that stay, and the rest wants a token of an agency or of an app.
 */
const NO_LIVE_WRITE = [
  "locations-v4",      // the record of the sub-account and its features, the group of version 4 alone (`locations` would also hold the tags and the custom fields): a change is a change of the settings of an account
  "funnels",           // the only changes are redirects, and they need a domain
  "ticketing",         // the first read makes the lists of the help desk, and they stay
  "custom-menus", "users",      // they change what real people of the agency see and may do
  "marketplace", "oauth", "saas-api", "snapshots",      // a token of an agency or of an app, and such a token stays on version 3 anyway
  "companies",         // the record of the agency: the token of a sub-account gets 401 for it on version 3 (28 December 2026); version 4 was not asked
];
/**
 * The services that stay on version 3 until somebody chooses otherwise, tried live with a read on 25 and again on 28 December 2026. HighLevel has not opened
 * version 4 for social posts, courses and phone numbers. Agent health is a switch in the Labs of an account, and ads, projects and social listening refused both
 * versions, so nobody knows. HighLevel's pages name new permissions for the wallet and for recurring tasks,
 * and for notes: a note at a contact asked for contacts.write before and asks for notes.write on version 4. Notes ran live there (28 December 2026), but nobody has seen what a token without
 * notes.write gets, and a job that makes notes today must not stop. So they wait too.
 */
export const V3_BY_DEFAULT = ["social-planner", "courses", "phone-system", "self-healing", "ad-publishing", "projects", "social-listening", "wallet", "tasks", "notes", ...NO_LIVE_WRITE];

const rowsOf = (data: unknown) => (isObj(data) ? Object.values(data).find(Array.isArray) as unknown[] | undefined : undefined);

/**
 * What the agent has to know about an answer of version 4. `retry`: a read that version 4 did not let through goes once more on version 3.
 * `failed`: HighLevel answered with a 2xx, and a part of the work was not done.
 */
export function v4Notes(asked: CatalogAction, sent: CatalogAction, { status, data }: Result, writes: boolean): { note?: string; retry?: boolean; failed?: boolean } {
  if (sent === asked && sent.versionHeader !== "v4") return {};
  const area = sent.category.replace(/-v\d+$/, ""), wants = sent.scopes.filter((s) => !asked.scopes.includes(s));
  if (status === 401 || status === 403) {
    const scopes = sent.scopes.length ? ` It needs the permission ${sent.scopes.join(" or ")}${wants.length && asked.scopes.length ? " (version 3 asked for another one)" : ""}.` : "";
    if (sent === asked) return { note: `API version 4 refused the token.${scopes} Nothing was done.` };
    if (!writes) return { retry: true, note: `API version 4 refused the token for ${sent.id}, so this read went out on version 3.${scopes}` };
    return { note: `API version 4 refused the token for ${sent.id}, so nothing was done.${scopes} Add it to the token in HighLevel (Settings, Private Integrations), or keep this service on version 3 with the setting GHL_API_V3_AREAS=+${area} (the + leaves the other services as they are).` };
  }
  const d = isObj(data) ? data : {}, num = (v: unknown) => (typeof v === "number" ? v : undefined);
  if (status < 300 && writes) {
    // Each page writes a part that failed in its own way: 207, success:false, errorCount, or rows with status "failed" or type "error".
    const lists = Object.values(d).filter(Array.isArray).flat().filter(isObj), bad = lists.filter((r) => r.status === "failed" || r.type === "error" || r.success === false).length;
    const n = num(d.errorCount) ?? num(d.failedCount) ?? bad;
    if (status === 207 || d.success === false || n > 0) return { failed: true, note: `Not all of it was done: ${n || "some"}${num(d.totalCount) === undefined ? "" : ` of ${d.totalCount}`} failed. The rows with an error in the answer say why.` };
  }
  if (writes || status >= 300) return {};
  // Is there more? Only what the page of this command can send again counts: in an invoice `total` is money.
  const can = topNames(sent), next = [["pageToken", d.nextPageToken], ["nextCursor", d.nextCursor], ["cursor", d.nextCursor], ["cursor", isObj(d.paging) ? d.paging.next : undefined]].find(([name, v]) => can.has(name as string) && typeof v === "string" && v);
  const rows = rowsOf(data), total = num(d.total) ?? num(d.totalCount), by = ["skip", "offset", "page"].find((n) => can.has(n));
  if (next) return { note: `This is one page${total !== undefined && rows ? `: ${rows.length} of ${total}` : ""}. Send ${next[0]} with the value of next${next[0] === "pageToken" ? "PageToken" : "Cursor"} from this answer for the next one.` };
  const last = ["lastFaqId", "lastFileId"].find((n) => can.has(n));
  if (last && rows?.length && d.hasMore !== false && (total !== undefined ? total > rows.length : rows.length >= 100)) return { note: `This is one page: ${rows.length}${total !== undefined ? ` of ${total}` : ""}. Send ${last} with the id of the last row for the next one.` };
  if (by && rows?.length && total !== undefined && total > rows.length) return { note: `This is one page: ${rows.length} of ${total}. Send ${by} for the next one.` };
  return by && d.hasMore === true ? { note: `This is one page, and there is more. Send ${by} for the next one.` } : {};
}

/**
 * GHL_API_V3_AREAS: the services that stay on version 3, separated by commas, or "all". A plain list takes the place of the default. With a sign the
 * default stays and is changed: "+forms" keeps forms on version 3 too, "-funnels" sends funnels as version 4. A list that mixes both counts as changes.
 */
export const v3Areas = (setting: string | undefined, fallback: string[]) => {
  const words = setting?.toLowerCase().split(",").map((x) => x.trim()).filter(Boolean); if (!words) return fallback;
  if (!words.some((x) => /^[+-]/.test(x))) return words;
  const off = new Set(words.filter((x) => x.startsWith("-")).map((x) => x.slice(1).trim()));
  return [...new Set([...fallback, ...words.filter((x) => !x.startsWith("-")).map((x) => x.replace(/^\+\s*/, ""))])].filter((x) => !off.has(x) && !off.has(x.replace(/-v4$/, "")));
};
/** The services that the user named himself, with or without a plus. */
export const v3Wishes = (setting: string | undefined) => (setting?.toLowerCase().split(",").map((x) => x.trim()).filter((x) => x && !x.startsWith("-")) ?? []).map((x) => x.replace(/^\+\s*/, ""));
/** The words of the setting that name no service, so that the start can say it: such a word changes nothing. */
export const strangeAreas = (setting: string | undefined, catalogs: Catalog[]) => {
  const names = new Set(["all", ...catalogs.flatMap((c) => c.actions.flatMap((a) => [a.category.toLowerCase(), a.category.replace(/-v\d+$/, "").toLowerCase(), a.path.split("/")[1]?.toLowerCase() ?? ""]))]);
  return (setting ?? "").toLowerCase().split(",").map((x) => x.trim().replace(/^[+-]\s*/, "")).filter((x) => x && !names.has(x));
};
