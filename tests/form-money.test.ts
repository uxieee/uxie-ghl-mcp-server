// The line about money (checks of 8cc876b2, 2caaf89d and 9374d521). Three times it was right for the examples and wrong for the next
// command. So the last two tests do not know examples: they fill every field of cost, count, percentage and currency that a page names,
// for every write of the catalogue, and each value must stand in the line or in the number of what stands below.
import test from "node:test";
import assert from "node:assert/strict";
import { formHead } from "../src/form-head.js";
import { moneyOf } from "../src/form-money.js";
import { formText } from "../src/form-text.js";
import type { CatalogAction } from "../src/types.js";
import { byId } from "./fixtures/send-world.js";

const PAY = "invoices-v3__text2pay-invoice", BILL = byId.get(PAY)!;
const item = (amount: unknown, qty: unknown, more: object = {}) => JSON.parse(JSON.stringify({ name: "Seat", amount, qty, ...more })), usd = (items: object[], more: object = {}) => ({ currency: "USD", items, ...more });
const percent = (value: unknown) => ({ discount: { type: "percentage", value } }), fixed = (value: unknown) => ({ discount: { type: "fixed", value } }), taxed = { taxes: [{ _id: "t", name: "VAT", rate: 19 }] };
const third = (action: CatalogAction, values: object, brief: object | null = null) => formHead({ action, values: values as never, brief: brief as never, name: "Bella", id: "loc1", told: "loc1", what: action.classed?.why ?? "Does something.", kind: (action.classed?.class ?? "write") as never, restores: false, more: 0 }).pop()!;

test("a sum with its parts stands there only when nothing else in the call can change it", () => {
  const SUM: [object, string, string?][] = [
    [usd([item(50, 1)]), "50 USD", "50 USD for 1 item"], [usd([item(50, 20)]), "20 x 50 = 1,000 USD", "1,000 USD for 1 item"], [usd([item(50, 0.5)]), "0.5 x 50 = 25 USD"], [usd([item(0.1, 3)]), "3 x 0.1 = 0.3 USD"], [usd([item(0.0075, 1000)]), "1,000 x 0.0075 = 7.5 USD"], [usd([item(0, 5)]), "5 x 0 = 0 USD"], [usd([item(0.004, 1)]), "0.004 USD"],
    [usd([item(50, 20)], percent(10)), "20 x 50 - 10% = 900 USD", "900 USD for 1 item"], [usd([item(50, 1)], percent(10)), "1 x 50 - 10% = 45 USD"], [usd([item(50, 20)], fixed(30)), "20 x 50 - 30 = 970 USD"], [usd([item(50, 20)], percent(0)), "20 x 50 = 1,000 USD"], [usd([item(50, 2)], percent(100)), "2 x 50 - 100% = 0 USD"],
    [usd([item(50, 20), item(40, 1)]), "20 x 50 + 1 x 40 = 1,040 USD", "1,040 USD for 2 items"], [usd([item(1, 1), item(2, 2), item(3, 3), item(4, 4)]), "4 items = 30 USD", "30 USD for 4 items"], [usd([item(50, 20), item(40, 1)], fixed(40)), "20 x 50 + 1 x 40 - 40 = 1,000 USD"],
    [usd([item(50, 20, taxed)]), "20 x 50 = 1,000 USD, plus tax 19%"], [usd([item(50, 1)], { automaticTaxesEnabled: true }), "50 USD, plus tax"], [usd([item(50, 1, { automaticTaxCategoryId: "c1" })]), "50 USD, plus tax"], [usd([item(50, 20, { ...taxed, taxInclusive: true })]), "20 x 50 = 1,000 USD, tax included"], [usd([item(50, 20, { ...taxed, taxInclusive: true })], percent(10)), "20 x 50 - 10% = 900 USD, tax included"],
    [{ currency: "usd", items: [item(50, 2)] }, "2 x 50 = 100 USD"], [{ items: [item(50, 2, { currency: "eur" })] }, "2 x 50 = 100 EUR"], [{ currency: "EUR", items: [item(50, 2, { currency: "eur" })] }, "2 x 50 = 100 EUR"], [usd([item(50, 2, { priceId: "p1", productId: "x1" })], { lateFeesConfiguration: { enable: false }, tipsConfiguration: { tipsEnabled: false }, miscellaneousCharges: { charges: [] } }), "2 x 50 = 100 USD"]];
  for (const [call, long, short] of SUM) { const m = moneyOf(BILL, call as never)!; assert.equal(m.sum, true, JSON.stringify(call)); assert.equal(m.say(120), `Money: ${long}`, JSON.stringify(call)); if (short) assert.equal(m.say(10), `Money: ${short}`); }
  assert.equal(moneyOf(BILL, usd([item(50, 2)]) as never, { each: true })!.say(99), "Money: 2 x 50 = 100 USD each time"); assert.equal(moneyOf(byId.get("invoices-v3__update-invoice")!, { currency: "USD", invoiceItems: [item(50, 2)] } as never)!.say(99), "Money: 2 x 50 = 100 USD");
});
test("in every other case the line is a list with names and units, and says that the sum is not certain", () => {
  const LIST: [object, string][] = [
    [usd([item(50, 20, taxed)], percent(10)), "items 20 x 50 USD, items taxes rate 19%, discount 10%"], [usd([item(50, 20, taxed)], fixed(10)), "items 20 x 50 USD, discount 10 USD, items taxes rate 19%"], [usd([item(50, 2, { discount: { type: "percentage", value: 5 } })]), 'items 2 x 50 USD, items discount 5 (% or amount?)'],
    [usd([item(undefined, 20)]), "items 20 x ?, currency USD"], [usd([item(50, undefined)]), "items ? x 50 USD"], [usd([item("50", 2)]), 'items 2 x "50" USD'], [usd([item("fifty", 2)]), 'items 2 x "fifty" USD'], [usd([item(-50, 2)]), "items 2 x -50 USD"],
    [{ items: [item(50, 20, { currency: "USD" }), item(40, 1, { currency: "EUR" })] }, "items 20 x 50 USD, 1 x 40 EUR"], [usd([item(1000, 1, { currency: "JPY" })]), "items 1 x 1,000 JPY, currency USD"], [{ items: [item(50, 2)] }, "items 2 x 50"], [{ currency: "dollars", items: [item(50, 2)] }, 'items 2 x 50, currency "dollars"'],
    [usd([item(50, 1)], fixed(80)), "items 1 x 50 USD, discount 80 USD"], [usd([item(50, 1)], percent(120)), "items 1 x 50 USD, discount 120%"], [usd([item(50, 1)], percent(-5)), "items 1 x 50 USD, discount -5%"], [usd([item(50, 2)], { discount: { value: 5 } }), "items 2 x 50 USD, discount 5 (% or amount?)"], [usd([item(50, 2)], percent("5")), 'items 2 x 50 USD, discount "5"%'], [usd([item(50, 2)], { discount: { type: "percentage", value: 5, validOnProductIds: ["p1"] } }), "items 2 x 50 USD, discount 5%"],
    [usd([item(50, 1, { ...taxed, taxInclusive: true }), item(50, 1, taxed)]), "items 1 x 50 USD, 1 x 50 USD, items taxes rate 19%, 19%"], [usd([item(50, 2)], { tipsConfiguration: { tipsEnabled: true, tipsPercentage: ["10", "15"] } }), 'items 2 x 50 USD, tips percentage "10"%, "15"%'], [usd([item(50, 2)], { paymentSchedule: { type: "percentage", schedules: [{ value: 40 }, { value: 60 }] } }), "items 2 x 50 USD, payment schedule schedules 40%, 60%"],
    [usd([item(50, 2)], { lateFeesConfiguration: { value: 90, type: "percentage", frequency: { intervalCount: 1, interval: "day" }, maxLateFees: { type: "fixed", value: 500 } } }), "items 2 x 50 USD, late fees max late fees 500 USD, late fees 90%, frequency interval count 1"], [usd([item(50, 2)], { miscellaneousCharges: { charges: [{ name: "x", charge: 7 }] } }), "items 2 x 50 USD, misc. charges charge 7 USD"],
    // What the page does not name: HighLevel may pass over it, and a caller may mean it.
    [{ aItems: [{ amount: 1, qty: 1 }], ...usd([item(50, 20)]) }, 'items 20 x 50 USD, "aItems" amount 1 USD, "aItems" qty 1'], [usd([item(1, 1, { price: 50, quantity: 20 })]), 'items 1 x 1 USD, items "price" 50 USD, items "quantity" 20'], [usd([item(50, 1)], { total: 5000 }), 'items 1 x 50 USD, "total" 5,000 USD'], [usd([item(50, 1)], { surcharge: 5000 }), 'items 1 x 50 USD, "surcharge" 5,000'], [usd([item(50, 1)], { tip: 5 }), 'items 1 x 50 USD, "tip" 5 (% or amount?)'],
    [usd([item(50, 1)], { fee: 5, total: 5000, cost: 70 }), 'items 1 x 50 USD, "total" 5,000 USD, "cost" 70 USD, "fee" 5 USD'], [usd([item(50, 2), item(-10, 1)]), "items 2 x 50 USD, 1 x -10 USD"]];
  for (const [call, says] of LIST) { const m = moneyOf(BILL, call as never)!; assert.equal(m.sum, false, JSON.stringify(call)); assert.equal(m.say(400), `Money: sum NOT CERTAIN: ${says}`, JSON.stringify(call)); for (let room = 45; room < 220; room++) assert.ok(m.say(room).length <= room, `${room}: ${m.say(room)}`); }
  const bare = { ...BILL, requestBody: { schema: { type: "object", properties: { items: (BILL.requestBody!.schema as any).properties.items, currency: { type: "string" } } } } } as never; assert.equal(moneyOf(bare, usd([item(50, 2)]) as never)!.sum, true); assert.equal(moneyOf(bare, usd([item(50, 2)], percent(99)) as never)!.sum, false, "a discount that the page does not know is no discount");
  const cut = moneyOf(BILL, usd([item(50, 20), item(40, 1), item(30, 7)], { total: 5000, ...percent(10) }) as never)!; assert.equal(cut.say(72), "Money: sum NOT CERTAIN: items 20 x 50 USD, 6 more amounts below"); assert.equal(cut.say(60), "Money: sum NOT CERTAIN: 9 amounts below"); assert.equal(cut.say(400), 'Money: sum NOT CERTAIN: items 20 x 50 USD, 7 x 30 USD, 1 x 40 USD, "total" 5,000 USD, discount 10%');
  for (const none of [{ name: "x", items: [{ name: "a" }] }, { discount: { type: "percentage" } }, {}]) assert.equal(moneyOf(BILL, none as never), null);
});
test("the five calls that fooled the line at 9374d521, and their neighbours", () => {
  const line = (id: string, values: object, brief: object | null = null) => { assert.ok(byId.has(id), id); return third(byId.get(id)!, values, brief); }, wallet = [...byId.values()].find((a) => a.method === "POST" && /^\/marketplace\/billing\/charges\/?$/.test(a.path))!, service = [...byId.values()].find((a) => a.method === "POST" && JSON.stringify(a.requestBody ?? {}).includes("depositType"))!;
  assert.match(third(wallet, { appId: "a", locationId: "l", price: 0.5, units: 1000 }), /^Money: sum NOT CERTAIN: 0\.5 for each unit, units 1,000\. /);
  const bulk = (price: object, currency = "USD") => line("products-v3__bulkUpdate", { currency, price }); assert.match(bulk({ type: "REDUCE_BY_PERCENTAGE", value: 90 }), /^Money: price down 90%, currency USD\. /); assert.match(bulk({ type: "REDUCE_BY_AMOUNT", value: 90 }, "usd"), /: price down 90 USD\. /); assert.match(bulk({ value: 90 }), /: price 90 \(% or amount\?\), currency USD\. /); assert.match(bulk({ type: "pct", value: 90 }), /: price 90 \(% or amount\?\), currency USD\. /);
  assert.match(line(PAY, { ...usd([item(50, 2)]), liveMode: true, lateFeesConfiguration: { enable: true, value: 90, type: "percentage", frequency: { intervalCount: 1, interval: "day" } } }), /^Money: sum NOT CERTAIN: items 2 x 50 USD, late fees 90% every day, real money\. Now\. /);
  assert.match(third(service, { payment: { amount: 100, deposit: 50, depositType: "percentage" } }), /: payment amount 100, payment deposit 50%\.( |$)/); assert.match(third(service, { payment: { amount: 100, deposit: 50, depositType: "amount", currency: "USD" } }), /: payment amount 100, payment deposit 50, payment "currency" USD\.( |$)/, "the page of a service names no currency"); assert.match(third(service, { payment: { amount: 100, deposit: 50 } }), /payment deposit 50 \(% or amount\?\)/);
  assert.doesNotMatch(third(service, { payment: { deposit: 50, depositType: "percentage" } }), /deposit type/, "the sign says it"); assert.match(formText({ action: service, values: { payment: { deposit: 50 } }, where: "", what: "", brief: null, head: [], after: [], costs: false }), /payment deposit: 50$/, "amount or percentage: no sign");
  assert.match(line(PAY, usd([item(1000, 1, { currency: "JPY" })])), /: items 1 x 1,000 JPY, currency USD\. /);
  // The total that HighLevel has for the bill, alone and beside a number in the call.
  assert.match(line("invoices-v3__send-invoice", { invoiceId: "i1", altId: "loc1" }, { adds: "x", total: "total 120 EUR" }), /^Money: 120 EUR\. /); assert.match(line("invoices-v3__send-invoice", { invoiceId: "i1", altId: "loc1", amount: 5 }, { adds: "x", total: "total 120 EUR" }), /^Money: 120 EUR, in the call sum NOT CERTAIN: "amount" 5\. /);
  assert.match(line("invoices-v3__create-invoice-schedule", usd([item(50, 2)])), /^Money: 2 x 50 = 100 USD each time\. /); assert.match(line("events-management-v3__create-ticket", { price: 20, quantity: 300 }), /^Money: price 20, quantity 300\. /, "tickets on sale are no bill, so nobody expects a sum");
});

test("a number has the unit that the page gives it, and stands in the line about money, not among the people", () => {
  const say = (id: string, values: object) => { assert.ok(byId.has(id), id); return third(byId.get(id)!, values); };
  assert.match(say("self-healing-v3__self-healing-update-agent-health-settings", { monthlyBudgetMinorUnits: 5000 }), /: monthly budget minor units 5,000 cents\./); assert.match(say("ad-publishing-v3__google-upsert-campaign", { maximumCpc: 2500000, currencyCode: "USD" }), /: maximum cpc 2\.5, /); assert.match(say("ad-publishing-v3__google-upsert-conversion", { valueSettings: { defaultValue: 9, defaultCurrencyCode: "eur" } }), /: value settings default 9 EUR\./);
  assert.match(say("saas-v3__update-rebilling", { config: { markup: 90 } }), /: config markup 90%\.|: markup 90%\./); assert.match(say("courses-v3__create-lesson-quiz", { passingGrade: 80 }), /passing grade 80%/, "a percentage that is no money has its sign too");
  for (const id of ["ad-publishing-v3__google-upsert-campaign", "ad-manager__google-upsert-campaign"]) { assert.match(say(id, { biddingStrategy: { type: "MAXIMIZE_CONVERSIONS", value: 1500000 }, budget: { amount: 5000000 } }), /^Money: budget amount 5, bidding strategy 1\.5\. /, id); assert.match(say(id, { biddingStrategy: { type: "TARGET_CPA", value: 1000000 } }), /^Money: bidding strategy 1\. /, id); }
  const named = [...byId.values()].flatMap((a) => { const all: string[] = []; const walk = (f: { properties?: Record<string, { description?: string; type?: string; items?: unknown }> }, path: string[]) => { for (const [k, x] of Object.entries(f?.properties ?? {})) { if (/\bin micros\b/i.test(String(x.description ?? "")) && x.type === "number") all.push([...path, k].join(".")); walk(x as never, [...path, k]); if (x.items) walk(x.items as never, [...path, k]); } }; walk(a.requestBody?.schema as never, []); return all.map((at) => [a.id, at] as const); });
  assert.ok(named.length >= 6, String(named.length)); for (const [id, at] of named) { const values = at.split(".").reduceRight<unknown>((v, k) => ({ [k]: v }), 2500000) as object, t = say(id, values); assert.match(t, /^Money: .*\b2\.5\b/, `${id} ${at}: ${t}`); assert.doesNotMatch(t, /2,500,000/, `${id} ${at}`); }
  const lines = formHead({ action: BILL, values: { ...usd([item(50, 1)]), transfer: { amount: 700 }, contactDetails: { name: "Cy" } } as never, brief: null, name: "Bella", id: "loc1", told: "loc1", what: "x", kind: "money", restores: false, more: 0 }); assert.equal(lines[1], 'To: "Cy"'); assert.match(lines[2], /"transfer" amount 700 USD/);
  assert.doesNotMatch(third(BILL, usd([item(50, 20, taxed)], percent(10))), /discount type/, "the sign says it"); assert.match(formText({ action: byId.get("courses-v3__create-lesson-quiz")!, values: { passingGrade: 80 }, where: "", what: "", brief: null, head: [], after: [], costs: false }), /passing grade: 80%/);
});

// ── the whole catalogue ──────────────────────────────────────────────────────────────────────────────────────────
/** The words of this test alone, so that a word that the source forgets is found. */
const MONEY_WORD = /^(amounts?|prices?|pricing|budget|bids?|bidding|cp[cma]|spend|costs?|fees?|charges?|discounts?|tax(es)?|total|qty|quantity|credits?|rates?|percent(age)?|commission|deposit|payouts?|tips?|coupons?|units|billing|rebilling|markup|currency)$/;
const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").split(/[^A-Za-z\d]+/).map((w) => w.toLowerCase());
interface Field { path: string[]; percent: boolean; currency: boolean }
/** A body with every field of the page that is about money, each with a number of its own. `share`: choose "percentage" where the page offers it. */
function filled(action: CatalogAction, share: boolean, only?: string): { values: Record<string, unknown>; fields: Map<number | string, Field> } {
  const fields = new Map<number | string, Field>(); let next = 1009;
  const isPercent = (o: unknown) => /percent/i.test(String(o)), make = (form: any, path: string[], cost: boolean, near: any): unknown => {
    const name = path[path.length - 1] ?? "", about = cost || words(name).some((w) => MONEY_WORD.test(w)) || (path.length > 1 && !form.properties && Object.keys(near ?? {}).some((k) => words(k).includes("currency"))), inner = form.oneOf?.[0] ?? form.anyOf?.[0];
    if (inner && !form.properties) return make(inner, path, cost, near);
    if (form.properties) { const own = Object.entries(form.properties).map(([k, f]) => [k, make(f, [...path, k], about, form.properties)]).filter(([, v]) => v !== undefined); return own.length ? Object.fromEntries(own) : undefined; }
    if (form.type === "array" && form.items) { const one = make(form.items, path, cost, near); return one === undefined ? undefined : [one]; }
    if (form.type === "object" && form.additionalProperties && typeof form.additionalProperties === "object") { const one = make(form.additionalProperties, [...path, "k1"], about, near); return one === undefined ? undefined : { k1: one }; }
    if (Array.isArray(form.enum) && /type$/i.test(name)) return form.enum.find((o: unknown) => isPercent(o) === share) ?? form.enum[0];
    const currency = words(name).includes("currency") && form.type === "string", number = form.type === "number" || form.type === "integer" || (form.type === "string" && /percent/i.test(name));
    if (!about || !(currency || number) || (only !== undefined && only !== path.join("."))) return undefined;
    if (currency) { fields.set("USD", { path, percent: false, currency }); return "USD"; }
    const stem = (k: string) => k.slice(0, -4).toLowerCase(), chooses = Object.entries(near ?? {}).some(([k, f]: [string, any]) => /type$/i.test(k) && f.enum?.some(isPercent) && f.enum.some((o: unknown) => !isPercent(o)) && name.toLowerCase().startsWith(stem(k)) && (stem(k) || name === "value"));
    const says = String(form.description ?? ""), value = next; next += 13; fields.set(value, { path, currency, percent: chooses ? share : /percent/i.test(name) || words(name).pop() === "rate" || (/percent/i.test(says) && !/amount or percent/i.test(says)) }); return form.type === "string" ? String(value) : value;
  };
  const values: Record<string, unknown> = {}; for (const p of action.parameters) { const v = make(p, [p.name], false, {}); if (v !== undefined) values[p.name] = v; }
  return { values: { ...values, ...((make(action.requestBody?.schema ?? {}, [], false, {}) as object | undefined) ?? {}) }, fields };
}
const WRITES = [...byId.values()].filter((a) => a.method !== "GET" && filled(a, true).fields.size > 0);
/** Which of the values the line does not show, and what it says of them. */
function missing(line: string, fields: Map<number | string, Field>, what: string): { gone: (number | string)[]; counted: number } {
  const gone = [...fields].filter(([v, f]) => { const shown = typeof v === "string" ? new RegExp(`\\b${v}\\b`) : new RegExp(`(^|[^\\d,.])"?(${v}|${v.toLocaleString("en-US")}|${(v / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })})"?(?![\\d,.]*\\d)(.?)`), m = shown.exec(line); if (m && f.percent) assert.equal(m[3], "%", `${what}: ${f.path.join(".")} ${v} is a percentage: ${line}`); if (m && typeof v === "number" && !f.percent) assert.notEqual(m[3], "%", `${what}: ${f.path.join(".")} ${v} is none: ${line}`); return !m; }).map(([v]) => v);
  return { gone, counted: Number(/(\d+) (?:more )?amounts? below/.exec(line)?.[1] ?? 0) + Number(/(\d+) more below/.exec(line)?.[1] ?? 0) };
}
test("every write of the catalogue with a field about money: each value stands in the line or is counted, and a percentage has its sign", (t) => {
  let values = 0; for (const a of WRITES) for (const share of [true, false]) {
    const call = filled(a, share), line = third(a, call.values), what = `${a.id} ${share ? "percent" : "fixed"}`, { gone, counted } = missing(line, call.fields, what);
    assert.ok(gone.length <= counted, `${what}: ${counted} counted, not shown ${gone.join(", ")}: ${line}`); assert.doesNotMatch(line, /Money: [^.]* = /, `${what}: no sum when everything is filled`); assert.match(line, /^Money: /, `${what}: ${line}`); values += call.fields.size;
  }
  t.diagnostic(`${WRITES.length} writes, ${values} values in ${WRITES.length * 2} calls`); assert.ok(WRITES.length >= 96, String(WRITES.length));
});
test("every single field about money, alone in its call: its value stands in the line with its name", (t) => {
  let n = 0; for (const a of WRITES) for (const [, f] of filled(a, true).fields) for (const share of [true, false]) {
    const at = f.path.join("."), call = filled(a, share, at), what = `${a.id} ${at} ${share ? "percent" : "fixed"}`; if (!call.fields.size) continue; const line = third(a, call.values), { gone } = missing(line, call.fields, what); assert.deepEqual(gone, [], `${what}: ${line}`); assert.match(line, /^Money: (sum NOT CERTAIN( each time)?: )?\S/, what); n++;
  }
  t.diagnostic(`${n} calls`); assert.ok(n > 500, String(n));
});
