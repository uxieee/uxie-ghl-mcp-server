/**
 * Whom and what a call is about. "Sends the invoice to the customer" names no invoice and no customer, so nobody can see that it is
 * the wrong one. The question shows, in this order: what changes who gets it, what it costs or whether it is live (weighs.ts); what
 * tells one object or person from another; and everything else in the call, with its value for as long as there is room. Before a send that one yes
 * covers, the server reads the name behind the id from GHL once.
 */
import type { CatalogAction } from "./types.js";
import { movedDays } from "./invoice-days.js";
import { isTold, leaves, printed } from "./leaves.js";
import { readOf } from "./look.js";
import { num, obj, ok, quote, readable, withoutSecrets, type Adds, type Brief, type Name, type Ours, type Params, type Question, type Read } from "./question.js";
import { pageNames, weighedIn } from "./weighs.js";

/** The fields that tell one object or person from another, or are what somebody gets. */
const TELLING = ["type", "name", "title", "firstName", "lastName", "companyName", "documentName", "subject", "message", "html", "body", "attachments", "templateId", "email", "phone", "phoneNumber", "contactId", "contactIds", "contacts", "invoiceNumber",
  "complimentaryCreditsAmount", "action", "tags", "urlSlug", "postIds", "ids", "productIds", "filesToBeDeleted", "url", "scheduledTimestamp", "calendarId", "startTime", "endTime", "documentId", "medium", "replyMessageId"];
/** So many characters of values in each part of a question. After that the weighing values are counted, the others only named. */
const MOST = 2_000;

/** A value as it goes out, or how long it is when it is cut. */
function show(name: string, v: unknown): string {
  if (typeof v === "string") return readable(name, v, () => `${quote(v, 160)}${v.length > 160 ? ` (${num(v.length)} characters)` : ""}`);
  if (Array.isArray(v) && v.length && v.every((x) => ["string", "number"].includes(typeof x))) return `${v.slice(0, 20).map((x) => readable(name, x, () => quote(String(x), 80))).join(", ")}${v.length > 20 ? ` and ${num(v.length - 20)} more` : ""}`;
  if (v && typeof v === "object") { const all = JSON.stringify(withoutSecrets(v, name.split(/[.[\]]+/))); return `${quote(all, 600)}${all.length > 600 ? ` (${num(all.length)} characters)` : ""}`; }
  return readable(name, v, String);
}

/** What of the call the question has not said yet: `said` are the names of those that it has. `spoken`: places of a sentence of its own, and the sentence; only what it prints counts. */
function rest(action: CatalogAction, values: Params, said: Set<string>, where: string | undefined, { spoken, says }: { spoken: string[]; says: string } = { spoken: [], says: "" }): string {
  const known = pageNames(action), left: string[] = []; let strange = 0, size = 0;
  const add = (at: string, names: string[], v: unknown) => {
    if (!names.every((n) => known.has(n))) { strange++; return; }
    const text = `${at} ${show(at, v)}`, room = size + text.length <= MOST;
    if (room) size += text.length;
    left.push(room ? text : at);
  };
  for (const [name, v] of Object.entries(values)) {
    if (isTold(name, v, where) || said.has(name)) continue;
    if (spoken.some((s) => s === name || s.startsWith(`${name}.`) || s.startsWith(`${name}[`))) {
      const own = leaves({ [name]: v }, where), out = printed(says, spoken, own);
      for (const l of own) if (!out.has(l.at)) add(l.at, l.path, l.value);
      continue;
    }
    const inside = [...said].some((s) => s.startsWith(`${name}.`) || s.startsWith(`${name}[`));
    if (inside && v && typeof v === "object" && !Array.isArray(v)) { for (const [k, x] of Object.entries(v)) if (!said.has(`${name}.${k}`) && ![...said].some((s) => s.startsWith(`${name}.${k}.`) || s.startsWith(`${name}.${k}[`))) add(`${name}.${k}`, [name, k], x); }
    else add(name, [name], v);
  }
  if (!left.length && !strange) return "";
  return `Also in the call: ${[...left, ...(strange ? [`${num(strange)} ${strange === 1 ? "field" : "fields"} that GHL's page does not name`] : [])].join(", ")}.`;
}

/** The rest of a question with a sentence of its own, `says`, that speaks of the places `spoken`. */
export function alsoHolds(action: CatalogAction, values: Params, spoken: string[], says: string, where?: string): string {
  const path = action.parameters.filter((p) => p.in === "path" && !isTold(p.name, values[p.name], where)).map((p) => p.name);
  return [path.length ? `This call: ${path.map((name) => `${name} ${show(name, values[name])}`).join(", ")}.` : "", rest(action, values, new Set(path), where, { spoken, says })].filter(Boolean).join(" ");
}

/** `where` is the account that the first line names. */
export function holds(action: CatalogAction, values: Params, where?: string): string {
  const known = pageNames(action), said = new Set<string>(), parts: string[] = []; let size = 0, more = 0, strange = 0, free = 0;
  for (const { at, value, named, open } of weighedIn(action, values)) {
    if (isTold(at, value, where)) continue;
    const text = `${at} ${show(at, value)}`;
    if (!named) { if (open) free++; else strange++; continue; } // counted below, never repeated
    if (size + text.length > MOST) { more++; said.add(at); continue; }
    size += text.length; said.add(at); parts.push(text);
  }
  if (more) parts.push(`${num(more)} more of this kind, in the preview`);
  const path = action.parameters.filter((p) => p.in === "path").map((p) => p.name);
  for (const name of [...path, ...TELLING.filter((n) => known.has(n))]) if (values[name] !== undefined && !isTold(name, values[name], where) && !said.has(name)) { said.add(name); parts.push(`${name} ${show(name, values[name])}`); }
  const person = obj(values.contactDetails);
  if (known.has("contactDetails")) for (const k of ["name", "email", "phoneNo"]) if (person[k] !== undefined) { said.add(`contactDetails.${k}`); parts.push(`contactDetails.${k} ${show(k, person[k])}`); }
  return [parts.length ? `This call: ${parts.join(", ")}.` : "", strange ? `${num(strange)} ${strange === 1 ? "value" : "values"} about who, money or being live ${strange === 1 ? "stands" : "stand"} under a name that GHL's page does not know.` : "", free ? `${num(free)} ${free === 1 ? "value" : "values"} about who, money or being live ${free === 1 ? "stands" : "stand"} in a form that GHL's page leaves open.` : "", rest(action, values, said, where)].filter(Boolean).join(" ");
}

/** `account` is the sub-account that the answer names. It has none where the read itself asks for the object inside one account. */
interface Named { read: string; takes: string[]; account?(data: Params): unknown; total?(data: Params): string | undefined; /** The names for the second line of the form: who comes first. */ who(data: Params): (Name | undefined)[]; say(data: Params): (string | false | undefined)[] }
const name = (v: unknown, before?: string): Name | undefined => (["string", "number"].includes(typeof v) && String(v).trim() ? { text: String(v), ...(before && { before }) } : undefined);
const text = (v: unknown, label = "") => (typeof v === "string" && v.trim() ? `${label}${quote(v, 80)}` : undefined);
const fullName = (c: Params) => [c.firstName, c.lastName].filter((x) => typeof x === "string" && x).join(" ");
const person = (c: Params): (Name | undefined)[] => [name(c.name) ?? name(c.title) ?? name(fullName(c)), name(c.subject, "subject "), name(c.email), name(c.phone)];
const contact: Named = { read: "contacts-v3__get-contact", takes: ["contactId"], who: (d) => person(obj(d.contact)), account: (d) => obj(d.contact).locationId, say: (d) => { const c = obj(d.contact), full = fullName(c); return ["the contact", text(c.name) ?? text(full), text(c.email), text(c.phone)]; } };
const money = (d: Params) => (typeof d.total === "number" ? `total ${num(d.total)}${typeof d.currency === "string" && /^[A-Z]{3}$/.test(d.currency) ? ` ${d.currency}` : ""}` : undefined);
const invoice: Named = { read: "invoices-v3__get-invoice", takes: ["invoiceId", "altId", "altType"], total: money, who: (d) => [name(obj(d.contactDetails).name), name(obj(d.contactDetails).email), name(d.invoiceNumber, "invoice "), name(d.name)], account: (d) => d.altId, say: (d) => ["the invoice", ["string", "number"].includes(typeof d.invoiceNumber) && `number ${quote(String(d.invoiceNumber), 40)}`, text(d.name), text(obj(d.contactDetails).name, "for "), text(obj(d.contactDetails).email), money(d)] };
const plan: Named = { read: "invoices-v3__get-invoice-schedule", takes: ["scheduleId", "altId", "altType"], total: money, who: (d) => [name(obj(d.contactDetails).name), name(obj(d.contactDetails).email), name(d.name, "schedule ")], account: (d) => d.altId, say: (d) => ["the invoice schedule", text(d.name), text(obj(d.contactDetails).name, "for "), text(obj(d.contactDetails).email), money(d)] };
const advert: Named = { read: "ad-publishing-v3__fb-get-campaign", takes: ["campaignId", "locationId"], account: (d) => d.locationId, who: person, say: (d) => ["the advert campaign", text(d.name)] };
const NAMED: Record<string, Named> = {
  "POST /conversations/messages": contact, "POST /calendars/events/appointments": contact,
  "POST /invoices/{invoiceId}/send": invoice, "POST /invoices/schedule/{scheduleId}/schedule": plan, "POST /invoices/schedule/{scheduleId}/auto-payment": plan,
  "PUT /workflows/{workflowId}/status": { read: "workflows-v3__get-workflow-definition", takes: ["workflowId", "locationId"], who: (d) => [name(obj(d.definition).name), d.status === "draft" ? { text: "", before: "now a draft" } : d.status === "published" ? { text: "", before: "now published" } : undefined], say: (d) => ["the workflow", text(obj(d.definition).name), d.status === "draft" ? "now a draft" : d.status === "published" && "now published"] },
  "POST /emails/locations/{locationId}/campaigns/emails/{campaignId}/test": { read: "emails-v3__get-email-campaign", takes: ["campaignId", "locationId"], who: person, say: (d) => ["the campaign", text(d.name), text(d.subject, "subject ")] },
  "POST /emails/locations/{locationId}/templates/{templateId}/test": { read: "emails-v3__get-email-template", takes: ["templateId", "locationId"], who: person, say: (d) => ["the template", text(d.name), text(d.subject, "subject ")] },
  "POST /ad-publishing/facebook/campaigns/{campaignId}/publish": advert, "POST /ad-publishing/facebook/campaigns/{campaignId}/resume": advert,
};

/** For a strict send: the name behind the id, from one read. The yes needs no read. */
export function nameQuestion(action: CatalogAction): Question | undefined {
  const n = NAMED[`${action.method} ${action.path}`];
  return n && { ask: (params: Params, read: Read, _now: number, ours: Ours) => nameOf(n, params, read, ours) };
}
async function nameOf(n: Named, params: Params, read: Read, ours: Ours): Promise<Brief | Adds> {
    if (n.takes.some((k) => params[k] === undefined)) return { adds: "" }; // the call does not hold what the read needs
    const a = await read(n.read, Object.fromEntries(n.takes.map((k) => [k, params[k]])));
    const [what, ...said] = ok(a) ? n.say(obj(a.data)) : n.say({}), names = ok(a) ? said.filter(Boolean) : [];
    if (ok(a) && n.account) {
      const account = n.account(obj(a.data));
      if (typeof account === "string" && !ours(account)) return { refuse: `${String(what).replace(/^t/, "T")} belongs to another sub-account than the one of this call.` };
      if (typeof account !== "string" && !ours("")) return { adds: `GHL does not say to which sub-account ${what} belongs, so its name is not shown here.` };
    }
    return { adds: names.length ? `GHL knows ${what} as ${names.join(", ")}.` : `The name of ${what} could not be read.`, ...(ok(a) && { total: n.total?.(obj(a.data)), known: n.who(obj(a.data)).filter((x): x is Name => !!x), named: n.takes }) };
}

/**
 * For the form of GHL_ASK_PERSON: the name of whatever the call works on, for every other command. A person cannot see from
 * "contact id ct1" whom they delete. One read, at the address of the object.
 */
export const objectQuestion = (action: CatalogAction, all: CatalogAction[], here: string | undefined): Question => ({ async ask(params, read, _now, ours): Promise<Brief | Adds> {
  // Whom it is about comes before what: a contact in a workflow is a person first.
  if (/^\/contacts\/\{contactId\}/.test(action.path) && params.contactId !== undefined) {
    const c = await nameOf(contact, params, read, ours), w = params.workflowId === undefined || c.refuse !== undefined ? undefined : await read("workflows-v3__get-workflow-definition", { workflowId: params.workflowId, locationId: params.locationId ?? here });
    if (c.adds === undefined || !w) return c;
    const flow = ok(w) ? obj(obj(w.data).definition).name : undefined, flowName = text(flow);
    return { ...c, adds: `${c.adds} ${flowName ? `The workflow is ${flowName}.` : "The name of the workflow could not be read."}`, ...(flowName && c.known?.length && { known: [c.known[0], { text: String(flow), before: "workflow " }, ...c.known.slice(1)], named: ["contactId", "workflowId"] }) };
  }
  const place = { locationId: here, altId: here, altType: "location" }, look = readOf(action, { ...place, ...params }, all);
  if (!look) return { adds: /\{(?!locationId|companyId)[^}]+\}/.test(action.path) ? "This server has no read for its name." : "" };
  const a = await read(look.read.id, Object.fromEntries(Object.entries(look.with).filter(([, v]) => v !== undefined)));
  if (!ok(a)) return { adds: "Its name could not be read." };
  // The object itself, or the one form in the answer that holds it: `{ contact: { id, … } }`.
  const data = obj(a.data), forms = [data, ...Object.values(data).map(obj), ...Object.values(obj(data.results)).map(obj)], one = forms.find((f) => f.id === look.id || f._id === look.id) ?? forms.find((f) => ["name", "title", "firstName", "email"].some((k) => typeof f[k] === "string")) ?? {};
  const account = one.locationId ?? one.altId ?? data.locationId ?? data.altId;
  const theirs = obj(one.roles).locationIds, member = Array.isArray(theirs) && theirs.some((id) => typeof id === "string" && ours(id)); // a user belongs to several
  if (typeof account === "string" && !ours(account)) return { refuse: "The object of this call belongs to another sub-account than the one of this call." };
  if (typeof account !== "string" && !member && !ours("") && !look.read.parameters.some((p) => ["locationId", "altId"].includes(p.name))) return { adds: "GHL does not say to which sub-account it belongs, so its name is not shown here." };
  const names = [text(one.name) ?? text(one.title) ?? text(fullName(one)), text(one.subject, "subject "), text(one.email), text(one.phone)].filter((x): x is string => !!x);
  const moved = movedDays(action, params, one);
  return { adds: [names.length ? `GHL knows it as ${names.join(", ")}.` : "GHL gives no name for it.", ...moved.map((m) => m.adds)].join(" "), ...(moved.length && { head: { facts: moved } }), known: person(one).filter((x): x is Name => !!x), named: action.parameters.filter((p) => p.in === "path").map((p) => p.name).slice(-1) };
} });
