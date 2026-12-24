// Nothing in the call is silent (checks of ae094621). The first lines name each value, or they count it. The last two tests know no
// examples: they fill every field that a page documents, for every write of the catalogue, all together and each one alone.
import test from "node:test";
import assert from "node:assert/strict";
import { WIDTH, formHead } from "../src/form-head.js";
import type { CatalogAction } from "../src/types.js";
import { MESSAGE, byId } from "./fixtures/send-world.js";

const PAY = "invoices-v3__text2pay-invoice", item = (amount: number, qty: number, more: object = {}) => ({ name: "Seat", amount, qty, ...more }), usd = (items: object[], more: object = {}) => ({ currency: "USD", items, ...more }), many = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}@x.test`);
const lines = (action: CatalogAction, values: object, brief: object | null = null) => formHead({ action, values: values as never, brief: brief as never, name: "Bella", id: "loc1", told: "loc1", what: action.classed?.why ?? "Does something.", kind: (action.classed && action.classed.class !== "read" ? action.classed.class : "write") as never, restores: false, more: 0 });
const of = (id: string, values: object, brief: object | null = null) => { assert.ok(byId.has(id), id); return lines(byId.get(id)!, values, brief); };

test("every address and phone number is a person, whatever its field is called", () => {
  const note = of("calendars-v3__update-event-notification", { calendarId: "c1", notificationId: "n1", receiverType: "emails", channel: "email", additionalEmailIds: many(18), additionalPhoneNumbers: ["+15550100", "+15550101"], subject: "Visit", body: "Your visit" });
  assert.match(note[1], /^About: 18 people in additional emails(: .*…)?; 2 (people )?in additional phones; \d more below$/); assert.match(note[2], /^By email\. Cannot be called back\. (\d more below\. )?"Visit": "Your visit"/);
  const bill = of("invoices-v3__create-invoice-schedule", { ...usd([item(50, 2)]), contactDetails: { id: "ct1", name: "Cy", email: "cy@x.test", phoneNo: "+15550100", additionalEmails: many(18).map((email) => ({ email })) } }); assert.match(bill[1], /^To: 18 people in their other mails; /); assert.match(bill[1], /in their mail|their mail "cy@x\.test"/); assert.match(bill[1], /their phone/); assert.match(bill[1], /"Cy"/);
  for (const [name, value] of [["note", "eve@x.test"], ["customerCode", "+15550100"], ["listeners", ["eve@x.test", "+15550100"]]] as [string, unknown][]) assert.match(of(MESSAGE, { type: "SMS", contactId: "ct1", message: "x", [name]: value })[1], /eve@x\.test|\+15550100|2 people in/, name);
  assert.match(of(MESSAGE, { type: "Email", contactId: "ct1", html: "x", emailFrom: "hi@bella.test", emailBcc: many(3) })[1], /^To: 3 people in Bcc.*; .*email from/, "the sender is named behind those who get it"); assert.match(of(MESSAGE, { type: "Email", contactId: "ct1", html: "x", emailFrom: "hi@bella.test", emailBcc: many(1) }, { adds: "x", known: [{ text: "Ana" }], named: ["contactId"] })[1], /^To: Bcc "p1@x\.test"; "Ana"; email from "hi@bella\.test"$/);
  assert.match(of("calendars-v3__update-event-notification", { additionalPhoneNumbers: ["0155 501 000", "0155501001"] })[1], /^About: 2 people in additional phones: "0155 501 000", "0155501001"$/, "a number without a plus, under a name of phones"); assert.doesNotMatch(of("contacts-v3__update-contact", { contactId: "ct1", website: "https://x.test/@eve" })[1], /website/, "a link is no person"); assert.doesNotMatch(of(MESSAGE, { type: "SMS", contactId: "ct1", message: "Write to eve@x.test. Thank you" })[1], /eve/, "a sentence is no person"); assert.match(of("contacts-v3__update-contact", { contactId: "ct1", dateOfBirth: "1990-01-05", website: "https://x.test/@eve" }).join("\n"), /website/);
});
test("the words are those of the channel that is used; the others are counted, and so is all the rest", () => {
  const send = (v: object) => of(MESSAGE, { contactId: "ct1", ...v }).pop()!;
  assert.equal(send({ type: "SMS", html: "Hello", message: "pay 90 euros" }), 'Now by SMS. Cannot be called back. 1 more below. "pay 90 euros" (12 characters)'); assert.equal(send({ type: "Email", html: "Hello", message: "pay 90 euros" }), 'Now by Email. Cannot be called back. 1 more below. "Hello" (5 characters)'); assert.equal(send({ type: "SMS", html: "Hello" }), "Now by SMS. Cannot be called back. html \"Hello\"", "the words of a mail do not go out by SMS"); assert.match(send({ type: "SMS", message: "x", subject: "S" }), /1 more below\. "x"/);
  assert.equal(send({ type: "SMS", message: "See this", templateId: "t1", attachments: ["https://x.test/a.pdf", "https://x.test/b.pdf"] }), 'Now by SMS. Template "t1". 2 files. Cannot be called back. "See this" (8 characters)'); assert.match(send({ type: "WhatsApp", whatsapp: { type: "media", media: { type: "image", url: "https://x.test/a.png", name: "a" } } }), /^Now by WhatsApp\. 1 file\. Cannot be called back\. whatsapp type "media"/);
  assert.match(send({ type: "SMS", message: "x", threadId: "th1", replyMessageId: "r1", mentions: ["u1"] }), /3 more below\. "x"/); assert.match(send({ type: "SMS", message: "x", y: { altType: "location" } }), /Not on GHL's page: "y" "altType"/, "where the page has no altType it is unknown");
});
test("how often it comes again stands early", () => {
  const visit = (rrule: string) => of("calendars-v3__create-appointment", { calendarId: "c1", contactId: "ct1", startTime: "2027-01-05T10:00:00+01:00", rrule }).pop()!;
  assert.match(visit("FREQ=WEEKLY;COUNT=50"), /^It starts 2027-01-05 10:00 \(\+01:00\), 50 times, every week\. /); assert.match(visit("RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20270301T000000Z"), /, every 2 days until 2027-03-01\. /); assert.match(visit("FREQ=MONTHLY"), /, every month, without an end\. /); assert.match(visit("whenever"), /, repeats "whenever"\. /);
  const plan = (rrule: object) => of("invoices-v3__create-invoice-schedule", { ...usd([item(50, 2)]), schedule: { rrule } }).pop()!; assert.match(plan({ intervalType: "monthly", interval: 1, count: 12 }), /^Money: 2 x 50 = 100 USD every month, 12 times\. /); assert.match(plan({ intervalType: "weekly", interval: 2, endDate: "2027-06-01" }), /^Money: 2 x 50 = 100 USD every 2 weeks until 2027-06-01\. /);
  assert.match(of(PAY, { ...usd([item(50, 2)]), lateFeesConfiguration: { value: 90, type: "percentage", frequency: { intervalCount: 1, interval: "day" } } }).pop()!, /^Money: sum NOT CERTAIN: items 2 x 50 USD, late fees 90% every day\. /); assert.match(of("products-v3__create-price-for-product", { productId: "p1", currency: "USD", amount: 12, setupFee: 99, recurring: { interval: "month", intervalCount: 1 } }).pop()!, /^Money: setup fee 99 USD, amount 12 USD every month\. /);
  const late = (more: object) => of(PAY, { ...usd([item(50, 2)]), lateFeesConfiguration: { value: 90, type: "percentage", ...more } }).pop()!; assert.match(late({ frequency: { interval: "one_time" } }), /late fees 90% once\. /); assert.doesNotMatch(late({ grace: { interval: "day", intervalCount: 3 } }), /[Ee]very 3 days/, "days of grace are no rhythm"); assert.doesNotMatch(of(PAY, { ...usd([item(50, 2)]), recurring: { interval: "day", intervalCount: 1 } }).pop()!, /[Ee]very day/, "only what the page knows");
});
test("a delete inside another command stands first on the line about facts", () => {
  assert.match(of("calendars-v3__update-event-notification", { calendarId: "c1", notificationId: "n1", deleted: true, additionalEmailIds: many(3), subject: "S", body: "B" }).pop()!, /^DELETES or removes: deleted true\. /); assert.doesNotMatch(of("calendars-v3__update-event-notification", { deleted: false, body: "B" }).pop()!, /DELETES/);
  assert.match(of("products-v3__bulkUpdate", { type: "bulk-delete-products", productIds: ["p1", "p2"], currency: "USD" }).pop()!, /^DELETES or removes: type "bulk-delete-products"\. .*product ids/); assert.match(of("locations-v3__delete-location", { locationId: "loc1", deleteTwilioAccount: true }).pop()!, /^DELETES or removes: delete twilio account true\. /); assert.match(of("opportunities-v3__Upsert-opportunity", { isRemoveAllFollowers: true, followersActionType: "remove" }).pop()!, /^DELETES or removes: (is remove all followers true|followers action type "remove")\. /);
  assert.doesNotMatch(of(MESSAGE, { type: "SMS", contactId: "ct1", message: "delete" }).pop()!, /DELETES/, "a word of the text is none"); assert.match(of("products-v3__bulkUpdate", { type: "delete-all" }).pop()!, /^DELETES or removes: type "delete-all"/, "also a word that the page does not have"); assert.doesNotMatch(of("conversation-ai-v3__create-action", { details: { apiConfig: { method: "DELETE" } } }).pop()!, /DELETES/);
});
test("the list of money takes the room that the time leaves, and what belongs to a hidden amount is counted with it", () => {
  const long = of(PAY, { ...usd([item(50, 20), item(40, 1), item(30, 7)], { discount: { type: "percentage", value: 10 }, lateFeesConfiguration: { value: 7, type: "fixed", frequency: { interval: "week", intervalCount: 2 } }, miscellaneousCharges: { paidCharges: [{ name: "a", charge: 3, amount: 4 }], collectedMiscellaneousCharges: 5 } }), liveMode: true }).pop()!;
  assert.match(long, /^Money: sum NOT CERTAIN: items 20 x 50 USD, 7 x 30 USD, .*\d more amounts below, real money\. Now\. Final once paid or sent\. /); const hidden = (x: RegExp) => !x.test(long); assert.ok(hidden(/discount/) && hidden(/every 2 weeks/), long); assert.match(long, / 5 more below: /, "the kind of the discount, the rhythm of the late fee, the names");
});
test("money that the call names by an id, up or down, for some products, for each unit; and the time in the wrong unit", () => {
  assert.match(of("saas-v3__bulk-enable-saas", { companyId: "co1", locationIds: ["a1", "a2"], actionPayload: { priceId: "pr1", saasPlanId: "pl1" } }).pop()!, /^Money: plan "pl1", price "pr1", how much is not known here\. /); assert.match(of("saas-v3__enable-saas-location", { locationId: "loc1", saasPlanId: "pl1" }).pop()!, /^Money: plan "pl1", how much is not known here\. /);
  assert.match(of("products-v3__bulkUpdate", { currency: "USD", price: { type: "REDUCE_BY_PERCENTAGE", value: 90 }, compareAtPrice: { type: "INCREASE_BY_AMOUNT", value: 10 } }).pop()!, /^Money: compare at price up 10 USD, price down 90%\. /); assert.match(of("products-v3__bulkUpdate", { currency: "USD", price: { type: "SET_NEW_PRICE", value: 5 } }).pop()!, /^Money: price set to 5 USD\. /);
  assert.match(of("payments-v3__create-coupon", { name: "Ten", discountType: "percentage", discountValue: 10, productIds: ["p1", "p2"] }).pop()!, /^Money: discount 10%\. Only for 2 products\. /); assert.match(of("ad-publishing-v3__google-upsert-campaign", { maximumCpc: 500000000 }).pop()!, /^Money: maximum cpc 500\. /);
  const wallet = [...byId.values()].find((a) => a.method === "POST" && /^\/marketplace\/billing\/charges\/?$/.test(a.path))!; assert.match(lines(wallet, { price: 0.5, units: 1000 }).pop()!, /^Money: sum NOT CERTAIN: 0\.5 for each unit, units 1,000\. /); assert.doesNotMatch(lines(wallet, { price: 0.5, units: 1000, liveMode: false }).pop()!, /a test/);
  assert.match(of(MESSAGE, { type: "SMS", contactId: "ct1", message: "x", scheduledTimestamp: 1798700000000 }).pop()!, /^Time NOT CERTAIN, 1798700000000 is no number of seconds, by SMS\. /); assert.match(of(MESSAGE, { type: "SMS", contactId: "ct1", message: "x", scheduledTimestamp: 1798700000 }).pop()!, /^Thu 31 Dec 2026, 06:53 UTC by SMS\. /); assert.match(of(MESSAGE, { type: "SMS", contactId: "ct1", message: "x", scheduledAt: "2030-01-01T00:00:00Z" }).pop()!, /^Now by SMS\. /);
});

// ── the whole catalogue ──────────────────────────────────────────────────────────────────────────────────────────
type Form = Record<string, any>;
interface Field { path: string[]; value: unknown }
const human = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase().trim();
/** A body with every field of the page, each with a value of its own; `only` keeps one. */
function filled(action: CatalogAction, only?: string): { values: Form; fields: Field[] } {
  const fields: Field[] = []; let n = 1000;
  const make = (f: Form, path: string[], deep: number): unknown => {
    if (deep > 9) return undefined; const inner = f.oneOf?.[0] ?? f.anyOf?.[0]; if (inner && !f.properties) return make(inner, path, deep + 1);
    if (f.properties) { const own = Object.entries(f.properties).map(([k, x]) => [k, make(x as Form, [...path, k], deep + 1)]).filter(([, v]) => v !== undefined); return own.length ? Object.fromEntries(own) : undefined; }
    if (f.type === "array") { const one = make(f.items && Object.keys(f.items).length ? f.items : { type: "string" }, path, deep + 1); return one === undefined ? undefined : [one]; }
    if (f.type === "object" || !path.length) return undefined;
    // Line 1 says the account and its kind.
    const at = path.join("."); if (path[path.length - 1] === "altType" && f.enum?.[0] === "location") return "location"; if (only !== undefined && at !== only) return undefined; n += 7; const name = path[path.length - 1];
    const value = Array.isArray(f.enum) && f.enum.length ? f.enum[0] : f.type === "boolean" ? true : f.type === "number" || f.type === "integer" ? n : /mail/i.test(name) ? `e${n}@x.test` : /phone/i.test(name) ? `+1555${n}000` : /currency/i.test(name) ? "USD" : `w${n}q`; fields.push({ path, value }); return value;
  };
  const values: Form = {}; for (const p of action.parameters.filter((x) => x.in !== "header")) { const v = make(p as Form, [p.name], 0); if (v !== undefined) values[p.name] = v; }
  return { values: { ...values, ...((make((action.requestBody?.schema ?? {}) as Form, [], 0) as Form | undefined) ?? {}) }, fields };
}
/** Whether the lines name a value: itself, or the words that stand for its field. */
function named(text: string, f: Field): boolean {
  const name = f.path[f.path.length - 1], at = f.path.join("."), v = String(f.value), low = text.toLowerCase();
  if (typeof f.value === "number" && [f.value.toLocaleString("en-US"), v, (f.value / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })].some((x) => text.includes(x))) return true;
  if (typeof f.value === "string" && (text.includes(v) || text.includes(v.slice(0, 7)))) return true;
  if (low.includes(human(name)) || (/value$/i.test(name) && low.includes(human(f.path[f.path.length - 2] ?? "?").split(" ")[0]))) return true;
  return (/rrule|recurr|frequency|interval/i.test(at) && /every |once|repeats/i.test(text)) || (/live_?mode|isLivePaymentMode/i.test(name) && /real money|a test/i.test(text)) || (/type$/i.test(name) && (/% |%[,.]| (up|down|set to) \d/.test(text) || (/^(fixed|amount)$/.test(v) && /Money: /.test(text)))) || (/template/i.test(name) && /Template /.test(text)) || (/attach|file|media|image|video/i.test(at) && /\d files?\b/.test(text))
    || (/time|date|at$/i.test(name) && /UTC|It starts|\d{4}-\d\d/.test(text)) || (/additional/i.test(at) && /other mails|additional/.test(text)) || (/^productIds$|validOnProductIds/.test(name) && /Only for \d/.test(text)) || (/phone/i.test(name) && /their phone|text message/.test(text)) || (/mail/i.test(name) && /their mail|the mail|\bin (Cc|Bcc|forward)|Cc "|Bcc "|forward "/.test(text));
}
const counts = (text: string) => [...text.matchAll(/([\d,]+) more (?:people|person) and|([\d,]+) (?:more )?(?:amounts? |unknown fields? |people |person )?below/g)].reduce((n, m) => n + Number((m[1] ?? m[2]).replace(/,/g, "")), 0);
const WRITES = [...byId.values()].filter((a) => a.method !== "GET" && filled(a).fields.length > 0);
test("every write of the catalogue with every documented field: each value is named or counted", (t) => {
  let n = 0; const bad: string[] = [];
  for (const a of WRITES) { const { values, fields } = filled(a), all = lines(a, values), text = all.slice(1).join("\n"), silent = fields.filter((f) => !named(text, f)), counted = counts(text); n += fields.length;
    if (silent.length > counted) bad.push(`${a.id}: ${silent.length} silent, ${counted} counted: ${silent.slice(0, 6).map((f) => f.path.join(".")).join(", ")}\n${text}`); const own = (v: unknown) => (typeof v === "number" && v > 1000) || /^(e|w|\+1555)\d/.test(String(v)), unseen = fields.filter((f) => !(own(f.value) && [String(f.value), Number(f.value).toLocaleString("en-US")].some((x) => text.includes(x)))).length; if (counted > unseen) bad.push(`${a.id}: ${counted} counted, only ${unseen} are not there\n${text}`); if ((all[1] ?? "").length > WIDTH && /^(To|About): /.test(all[1])) bad.push(`${a.id}: too long: ${all[1]}`); }
  t.diagnostic(`${WRITES.length} writes, ${n} values`); assert.deepEqual(bad.slice(0, 5), [], `${bad.length} writes`); assert.ok(WRITES.length > 900 && n > 5000, `${WRITES.length} ${n}`);
});
test("every documented field of every write, alone in its call: it is named", (t) => {
  let n = 0; const bad: string[] = []; for (const a of WRITES) for (const at of new Set(filled(a).fields.map((f) => f.path.join(".")))) { const { values, fields } = filled(a, at); if (!fields.length) continue; const text = lines(a, values).slice(1).join("\n"); n++; if (!named(text, fields[0]) || counts(text)) bad.push(`${a.id} ${at} ${JSON.stringify(fields[0].value)}: ${text}`); }
  t.diagnostic(`${n} calls`); assert.deepEqual(bad.slice(0, 8), [], `${bad.length} fields`); assert.ok(n > 5000, String(n));
});
