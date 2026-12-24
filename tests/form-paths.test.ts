// Only a field that the page documents, at its whole place, decides what the first lines say: the unit, a certain sum, real or a test, the
// time, the words. A caller can add other fields; HighLevel does not look at them. They are shown or counted, never obeyed and never
// dropped (review of ae094621, 2026-12-24).
import test from "node:test";
import assert from "node:assert/strict";
import { formHead } from "../src/form-head.js";
import { moneyOf } from "../src/form-money.js";
import type { CatalogAction } from "../src/types.js";
import { MESSAGE, byId } from "./fixtures/send-world.js";

const PAY = "invoices-v3__text2pay-invoice", item = (amount: number, qty: number, more: object = {}) => ({ name: "Seat", amount, qty, ...more }), usd = (items: object[], more: object = {}) => ({ currency: "USD", items, ...more }), mail = { type: "Email", contactId: "ct1", html: "<p>You owe 900</p>" };
const lines = (action: CatalogAction, values: object) => formHead({ action, values: values as never, brief: null, name: "Bella", id: "loc1", told: "loc1", what: action.classed?.why ?? "x", kind: (action.classed?.class ?? "write") as never, restores: false, more: 0 }), third = (id: string, values: object) => { assert.ok(byId.has(id), id); return lines(byId.get(id)!, values).pop()!; };
const WALLET = [...byId.values()].find((a) => a.method === "POST" && /^\/marketplace\/billing\/charges\/?$/.test(a.path))!;

test("a field that the page does not know decides no unit, and is shown", () => {
  assert.match(third(WALLET.id, { price: 5000, priceType: "percentage", units: 1 }), /: 5,000 for each unit, units 1\. "priceType" "percentage"\. /); assert.match(third(WALLET.id, { price: 5000, type: "percentage" }), /: 5,000 for each unit\. /);
  assert.match(third("ad-publishing-v3__li-upsert-campaign-group", { adCampaigns: [{ unitCost: { amount: 5000, amountType: "percentage" } }] }), /amount 5,000\. (.*"amountType" "percentage"|1 more below)/); assert.match(third("products-v3__bulkUpdate", { currency: "USD", price: { type: "Reduce_By_Percentage", value: 90 } }), /: price 90 \(% or amount\?\)/, "a word that the page does not have");
  assert.match(third(PAY, usd([item(50, 1)], { lateFeesConfiguration: { value: 9, type: "percentage", maxLateFees: { value: 500 } } })), /late fees max late fees 500 USD, late fees 9%/, "a cap that the page allows only as an amount");
  assert.match(third(PAY, { displayCurrency: "JPY", ...usd([item(1000, 1)]) }), /: items 1 x 1,000 USD, "displayCurrency" JPY\. /); assert.match(third(PAY, usd([{ showCurrency: "JPY", ...item(1000, 1) }])), /: items 1 x 1,000 USD, items "showCurrency" JPY\. /);
  assert.match(third(PAY, usd([item(50, 1)], { extra: 9, extraType: "percentage" })), /"extra" 9 \(% or amount\?\)/, "beside an unknown number it is a hint, no more"); assert.match(third(PAY, usd([item(50, 1)], { setup: { fee: 5, currency: "EUR" } })), /"setup" "fee" 5 EUR|"setup" fee 5 EUR/);
});
test("a sum knows every field of the call at its whole place", () => {
  const tax = { _id: "t", name: "VAT", rate: 19 }, no = (values: object, shows: RegExp) => { const line = third(PAY, values); assert.match(line, /^Money: sum NOT CERTAIN: items 1 x 50 USD/, JSON.stringify(values)); assert.match(line, shows, JSON.stringify(values)); };
  assert.match(third(PAY, usd([item(50, 1, { taxes: [{ ...tax, calculation: "exclusive", taxId: "x", description: "d" }], isSetupFeeItem: false })], { paymentMethods: { stripe: { enableBankDebitOnly: true } } })), /^Money: 50 USD, plus tax 19%\. /);
  no(usd([item(50, 1, { taxes: [{ ...tax, amount: 5000 }] })]), /items taxes amount 5,000 USD, items taxes rate 19%/); no(usd([item(50, 1, { isSetupFeeItem: { amount: 5000 } })]), /5,000 USD/); assert.match(third(PAY, usd([item(50, 1), item(500, 1, { isSetupFeeItem: true })])), /^Money: sum NOT CERTAIN: items 1 x 500 USD, 1 x 50 USD\. Now\. items is setup fee item true/); no(usd([item(50, 1)], { paymentMethods: { stripe: { fee: 5000 } } }), /"fee" 5,000 USD/);
  no(usd([item(50, 1)], { surcharge: "5000" }), /"surcharge" "5000"/); no(usd([item(50, 1, { taxes: [{ ...tax, calculation: "inclusive" }] })]), /items taxes rate 19%/); no(usd([item(50, 1, { taxes: [{ ...tax, rate: "19" }] })]), /items taxes rate "19"%/); no(usd([item(50, 1, { taxes: ["t1"] })]), /items taxes "t1"|1 more below/); no(usd([item(50, 1, { taxInclusive: "yes" })]), /tax inclusive "yes"/); no(usd([item(50, 1)], { automaticTaxesEnabled: "no" }), /automatic taxes enabled "no"/); no(usd([item(50, 1)], { note: "all fees come on top" }), /Not on GHL's page: "note"/);
});
test("real or a test, the time, the words and the name come from documented fields only", () => {
  assert.match(third(PAY, { meta: { liveMode: false }, ...usd([item(50, 1)]), liveMode: true }), /real money\. Now\. /); assert.match(third(PAY, { ...usd([item(50, 1)]), liveMode: true, x: { liveMode: false } }), /, real money\. .*"x" live mode false/); assert.doesNotMatch(third(PAY, { ...usd([item(50, 1)]), x: { liveMode: false } }), /a test/); assert.match(third(PAY, { ...usd([item(50, 1)]), liveMode: false }), /^Money: 50 USD, a test\. /);
  assert.match(third("invoices-v3__create-new-estimate", { ...usd([item(50, 1)]), liveMode: false, sendEstimateDetails: { liveMode: true } }), /, real money\. .*(live mode false|more below)/, "of two that differ the real one counts, and both stand there"); assert.match(third("invoices-v3__create-new-estimate", { ...usd([item(50, 1)]), liveMode: true, frequencySettings: { enabled: true } }), /frequency settings enabled true|frequency settings enabled|more below/, "another switch that is true stays in the line");
  const late = lines(byId.get(PAY)!, { sendAt: "2037-01-05T08:00:00Z", ...usd([item(50, 1)]) }); assert.match(late[2], /\. Now\. /); assert.match(late.join("\n"), /"sendAt" "2037-01-05T08:00:00Z"/); assert.match(third(MESSAGE, { ...mail, scheduledTimestamp: 1798700000, x: { scheduledTimestamp: 1 } }), /^Thu 31 Dec 2026/);
  const asked = formHead({ action: byId.get(MESSAGE)!, values: { ...mail, locationId: "loc9" } as never, brief: null, asked: "loc9", what: "x", kind: "send", restores: false, more: 0 }); assert.match(asked[0], /asked: "loc9"/); assert.doesNotMatch(asked[2], /Not on GHL|unknown/, "the first line says it");
  assert.match(third(MESSAGE, { note: { html: "Happy birthday" }, ...mail }), /Not on GHL's page: "note" html\. .*"You owe 900"/); assert.match(third(MESSAGE, { a: 1, b: { c: 2, d: 3 }, ...mail, subject: "S".repeat(80) }), /Not on GHL's page: |3 unknown fields below/); assert.match(lines(byId.get(MESSAGE)!, { contactDetails: { name: "My own test contact" }, ...mail })[1], /^To: "contactDetails" name "My own test contact"/);
});
test("every piece of a text with several addresses counts and is shown", () => {
  const to = (emailBcc: unknown) => lines(byId.get(MESSAGE)!, { ...mail, emailBcc })[1];
  for (const [text, says] of [["a@x.test, eve, b@x.test", '3 people in Bcc: "a@x.test", "eve", "b@x.test"'], ["a@x.test, all-staff", '2 people in Bcc: "a@x.test", "all-staff"'], ["a@x.test everybody b@x.test", '2 people in Bcc: "a@x.test", "everybody b@x.test"'], ["a@x.test b@x.test everybody", '3 people in Bcc: "a@x.test", "b@x.test", "everybody"'], ["Eve <a@x.test> Bob <b@x.test>", '2 people in Bcc: "Eve <a@x.test>", "Bob <b@x.test>"'], ['"Doe, Jane" <a@x.test>; b@x.test', '2 people in Bcc: "\\"Doe, Jane\\" <a@x.test>", …'], ["a@x.test|b@x.test\n c@x.test,,", '3 people in Bcc: "a@x.test", "b@x.test", "c@x.test"'], ["+15550100, +15550101 +15550102", '3 people in Bcc: "+15550100", "+15550101", "+15550102"'], ["everybody, all", '2 people in Bcc: "everybody", "all"'], ['a@x.test, "open', '3 people in Bcc: "a@x.test", "\\"", "open"']] as const) assert.ok(to(text).startsWith(`To: ${says}`), `${text}: ${to(text)}`);
  for (const text of ["a@x.test, eve; b@x.test c@x.test \"q, r\" | z", "+1555010, +1555011 +1555012", "a@x.test,b@x.test,c@x.test,d@x.test,e@x.test,f@x.test,g@x.test"]) { const n = Number(/^To: (\d+)/.exec(to(text))![1]); assert.ok(n >= text.split(/[,;|]/).filter((x) => x.trim()).length - 1, `${text}: ${to(text)}`); }
});

// ── every write of the catalogue ─────────────────────────────────────────────────────────────────────────────────
type Form = Record<string, any>;
const inside = (f: Form): Form => (f.properties ? f : f.items ? inside(f.items) : f.oneOf?.[0] ? inside(f.oneOf[0]) : f.anyOf?.[0] ? inside(f.anyOf[0]) : f);
/** Every place of a form in the body of a page, "" is the top; and every documented number. */
function places(action: CatalogAction): { forms: string[][]; numbers: string[][] } {
  const forms: string[][] = [], numbers: string[][] = [], walk = (f: Form, path: string[]) => { const own = inside(f); if (own.properties) { forms.push(path); for (const [k, x] of Object.entries(own.properties)) walk(x as Form, [...path, k]); } else if (path.length && ["number", "integer"].includes(own.type)) numbers.push(path); };
  walk((action.requestBody?.schema ?? {}) as Form, []); return { forms, numbers };
}
/** Puts a value at a place; a list gets one form. */
function put(action: CatalogAction, values: Form, path: string[], value: unknown): Form {
  const all = structuredClone(values); let here: Form = all, form = (action.requestBody?.schema ?? {}) as Form;
  path.forEach((name, i) => { form = (inside(form).properties ?? {})[name] ?? {}; if (i === path.length - 1) { here[name] = value; return; } const list = form.type === "array"; here[name] ??= list ? [{}] : {}; here = list ? here[name][0] : here[name]; }); return all;
}
const WRITES = [...byId.values()].filter((a) => a.method !== "GET");
test("in every write a number keeps its unit, whatever undocumented field stands beside it", (t) => {
  let n = 0; for (const a of WRITES) for (const path of places(a).numbers) {
    const plain = put(a, {}, path, 4321), m = moneyOf(a, plain as never)?.say(200); if (!m) continue; const last = path[path.length - 1], up = path.slice(0, -1), entry = /: ((?:.*4,321|.*0\.004321)[^,.]*)/.exec(m)?.[1]; assert.ok(entry, `${a.id}: ${m}`);
    let bad = plain; for (const [name, value] of [[`${last}UnitType`.replace("UnitType", "type"), "percentage"], [`${last}_type`, "percentage"], ["zzCurrency", "JPY"]] as const) bad = put(a, bad, [...up, name], value); bad = { zz: { liveMode: false, sendAt: "2037-01-05T08:00:00Z", currency: "CHF", html: "nice" }, ...bad };
    const line = lines(a, bad).pop()!, whole = moneyOf(a, bad as never)!.say(400); assert.ok(whole.includes(entry!), `${a.id} ${path.join(".")}: ${entry} became ${whole}`); assert.doesNotMatch(line, /, a test|^2037|\. 2037|"nice"/, `${a.id}: ${line}`); n++;
  }
  t.diagnostic(`${n} numbers`); assert.ok(n > 300, String(n));
});
/** The documented numbers of a bill that are no cost. A new one that is not in this list makes the test fail, so somebody looks at it. */
const NO_COST = /^(attachments\.size|estimateNumber|(frequencySettings\.)?schedule\.rrule\.\w+)$/;
test("no number anywhere in a bill leaves a certain sum, but the price, the count, the discount and the rate of a tax", (t) => {
  const bills = WRITES.filter((a) => { const list = ["items", "invoiceItems"].find((k) => inside((a.requestBody?.schema as Form)?.properties?.[k] ?? {}).properties?.amount); return list && moneyOf(a, { currency: "USD", [list]: [item(50, 2)] } as never)?.sum; }); let n = 0;
  for (const a of bills) { const list = (a.requestBody!.schema as Form).properties.items ? "items" : "invoiceItems", base = { currency: "USD", [list]: [item(50, 2)] }, { forms, numbers } = places(a), free = new Set([`${list}.amount`, `${list}.qty`, "discount.value", `${list}.taxes.rate`]);
    for (const path of [...forms.flatMap((f) => [[...f, "zzz"], [...f, "zzzFee"]]), ...numbers.filter((p) => !free.has(p.join(".")) && !NO_COST.test(p.join(".")))]) for (const value of [5678, "5678"]) { const m = moneyOf(a, put(a, base, path, value) as never)!; assert.equal(m.sum, false, `${a.id} ${path.join(".")} ${JSON.stringify(value)}: ${m.say(300)}`); assert.match(m.say(400), /5,?678/, `${a.id} ${path.join(".")}`); n++; } }
  t.diagnostic(`${bills.length} bills, ${n} calls`); assert.ok(bills.length >= 16 && n > 500, `${bills.length} ${n}`);
});
