/**
 * Whom and what a call is about. "Sends the invoice to the customer" names no invoice and no customer, so nobody can see that it is
 * the wrong one. The question names what the call itself holds; before a send that one yes covers, it reads the name from GHL once.
 */
import type { CatalogAction } from "./types.js";
import { num, obj, ok, quote, type Params, type Question, type Read } from "./question.js";

/** The fields that tell one object or person from another. Their names come from here and from GHL's page, never from the call. */
const TELLING = ["name", "title", "firstName", "lastName", "companyName", "documentName", "subject", "message", "content", "email", "emails", "emailTo", "phone", "phoneNumber", "toNumber", "contactId", "contactIds", "invoiceNumber",
  "amount", "complimentaryCreditsAmount", "price", "currency", "status", "action", "tags", "urlSlug", "role", "postIds", "ids", "productIds", "contacts", "filesToBeDeleted", "description"];
/** They say in which account, not what. */
const PLACES = new Set(["locationId", "companyId", "altId", "altType"]);
const MOST = 6;

/** A value as it goes out; null when it cannot be shown in a few words. */
function show(v: unknown): string | null {
  if (typeof v === "string") return quote(v, 80);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (!Array.isArray(v) || !v.length || !v.every((x) => typeof x === "string" || typeof x === "number")) return null;
  return `${v.slice(0, 5).map((x) => quote(String(x), 60)).join(", ")}${v.length > 5 ? ` and ${num(v.length - 5)} more` : ""}`;
}

/** "This call: contactId "ct1", tags "vip"." or nothing. */
export function holds(action: CatalogAction, values: Params): string {
  const path = action.parameters.filter((p) => p.in === "path").map((p) => p.name), form = obj(action.requestBody?.schema?.properties);
  const known = new Set([...action.parameters.filter((p) => p.in === "query").map((p) => p.name), ...Object.keys(form)]);
  const person = "contactDetails" in form ? obj(values.contactDetails) : {};
  const all = [...path.filter((name) => !PLACES.has(name)), ...TELLING.filter((name) => known.has(name) && !path.includes(name))].map((name) => [name, values[name]] as const);
  const said = [...all, ["contactDetails.name", person.name] as const, ["contactDetails.email", person.email] as const].flatMap(([name, v]) => { const s = show(v); return s === null ? [] : [`${name} ${s}`]; });
  return said.length ? `This call: ${said.slice(0, MOST).join(", ")}${said.length > MOST ? ` and ${said.length - MOST} other fields` : ""}.` : "";
}

interface Named { read: string; takes: string[]; say(data: Params): (string | false | undefined)[] }
const text = (v: unknown, label = "") => (typeof v === "string" && v.trim() ? `${label}${quote(v, 80)}` : undefined);
const contact: Named = { read: "contacts-v3__get-contact", takes: ["contactId"], say: (d) => { const c = obj(d.contact), full = [c.firstName, c.lastName].filter((x) => typeof x === "string" && x).join(" "); return ["the contact", text(c.name) ?? text(full), text(c.email), text(c.phone)]; } };
const money = (d: Params) => (typeof d.total === "number" ? `total ${num(d.total)}${typeof d.currency === "string" && /^[A-Z]{3}$/.test(d.currency) ? ` ${d.currency}` : ""}` : undefined);
const invoice: Named = { read: "invoices-v3__get-invoice", takes: ["invoiceId", "altId", "altType"], say: (d) => ["the invoice", ["string", "number"].includes(typeof d.invoiceNumber) && `number ${quote(String(d.invoiceNumber), 40)}`, text(d.name), text(obj(d.contactDetails).name, "for "), text(obj(d.contactDetails).email), money(d)] };
const plan: Named = { read: "invoices-v3__get-invoice-schedule", takes: ["scheduleId", "altId", "altType"], say: (d) => ["the invoice schedule", text(d.name), text(obj(d.contactDetails).name, "for "), text(obj(d.contactDetails).email), money(d)] };
const advert: Named = { read: "ad-publishing-v3__fb-get-campaign", takes: ["campaignId", "locationId"], say: (d) => ["the advert campaign", text(d.name)] };
const NAMED: Record<string, Named> = {
  "POST /conversations/messages": contact, "POST /calendars/events/appointments": contact,
  "POST /invoices/{invoiceId}/send": invoice, "POST /invoices/schedule/{scheduleId}/schedule": plan, "POST /invoices/schedule/{scheduleId}/auto-payment": plan,
  "PUT /workflows/{workflowId}/status": { read: "workflows-v3__get-workflow-definition", takes: ["workflowId", "locationId"], say: (d) => ["the workflow", text(obj(d.definition).name), d.status === "draft" ? "now a draft" : d.status === "published" && "now published"] },
  "POST /emails/locations/{locationId}/campaigns/emails/{campaignId}/test": { read: "emails-v3__get-email-campaign", takes: ["campaignId", "locationId"], say: (d) => ["the campaign", text(d.name), text(d.subject, "subject ")] },
  "POST /emails/locations/{locationId}/templates/{templateId}/test": { read: "emails-v3__get-email-template", takes: ["templateId", "locationId"], say: (d) => ["the template", text(d.name), text(d.subject, "subject ")] },
  "POST /ad-publishing/facebook/campaigns/{campaignId}/publish": advert, "POST /ad-publishing/facebook/campaigns/{campaignId}/resume": advert,
};

/** For a strict send: the name behind the id, from one read. The yes needs no read. */
export function nameQuestion(action: CatalogAction): Question | undefined {
  const n = NAMED[`${action.method} ${action.path}`];
  return n && { async ask(params: Params, read: Read) {
    if (n.takes.some((k) => params[k] === undefined)) return { adds: "" }; // the call does not hold what the read needs
    const a = await read(n.read, Object.fromEntries(n.takes.map((k) => [k, params[k]])));
    const [what, ...said] = ok(a) ? n.say(obj(a.data)) : n.say({}), names = ok(a) ? said.filter(Boolean) : [];
    return { adds: names.length ? `GHL knows ${what} as ${names.join(", ")}.` : `The name of ${what} could not be read.` };
  } };
}
