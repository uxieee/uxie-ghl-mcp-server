// The first lines of the form, as tables: money and people (check of 8cc876b2, 2026-12-24). 20 seats at 50 dollars were shown as
// "50 USD", and a name of 45 characters pushed eighteen people in Bcc out of the line.
import test from "node:test";
import assert from "node:assert/strict";
import { formHead, WIDTH } from "../src/form-head.js";
import { moneyOf, onTop } from "../src/form-money.js";
import type { Adds, Brief } from "../src/question.js";
import { MESSAGE, byId } from "./fixtures/send-world.js";

const item = (amount: unknown, qty: unknown, more: object = {}) => ({ name: "Seat", amount, qty, ...more }), usd = (items: object[], more: object = {}) => ({ currency: "USD", items, ...more });
const percent = (value: unknown) => ({ discount: { type: "percentage", value } }), fixed = (value: unknown) => ({ discount: { type: "fixed", value } }), taxed = { taxes: [{ _id: "t", name: "VAT", rate: 19 }] };
test("money: the sum with its parts, or that it is not certain; never a number that can be too low without a word", () => {
  const CERTAIN: [object, string, string?][] = [
    [usd([item(50, 1)]), "50 USD", "50 USD"], [usd([item(50, 20)]), "20 x 50 = 1,000 USD", "1,000 USD for 1 item"], [usd([item(50, 0.5)]), "0.5 x 50 = 25 USD"], [usd([item(0.1, 3)]), "3 x 0.1 = 0.3 USD"], [usd([item(0.0075, 1000)]), "1,000 x 0.0075 = 7.5 USD"], [usd([item(0, 5)]), "5 x 0 = 0 USD"], [usd([item(0.004, 1)]), "0.004 USD"],
    [usd([item(50, 20)], percent(10)), "20 x 50 - 10% = 900 USD", "900 USD for 1 item"], [usd([item(50, 1)], percent(10)), "1 x 50 - 10% = 45 USD"], [usd([item(50, 20)], fixed(30)), "20 x 50 - 30 = 970 USD"], [usd([item(50, 20)], percent(0)), "20 x 50 = 1,000 USD"], [usd([item(50, 2)], percent(100)), "2 x 50 - 100% = 0 USD"],
    [usd([item(50, 20), item(40, 1)]), "20 x 50 + 1 x 40 = 1,040 USD", "1,040 USD for 2 items"], [usd([item(1, 1), item(2, 2), item(3, 3), item(4, 4)]), "4 items = 30 USD", "30 USD for 4 items"], [usd([item(50, 20), item(40, 1)], fixed(40)), "20 x 50 + 1 x 40 - 40 = 1,000 USD"],
    [usd([item(50, 20, taxed)]), "20 x 50 = 1,000 USD, plus tax", "1,000 USD for 1 item, plus tax"], [usd([item(50, 1)], { automaticTaxesEnabled: true }), "50 USD, plus tax"], [usd([item(50, 1, { automaticTaxCategoryId: "c1" })]), "50 USD, plus tax"], [usd([item(50, 20, { ...taxed, taxInclusive: true })]), "20 x 50 = 1,000 USD, tax included"],
    [usd([item(50, 2)], { automaticTaxesEnabled: true, miscellaneousCharges: { charges: [[1]] } }), "2 x 50 = 100 USD, plus tax and charges"], [{ items: [item(50, 2, { currency: "EUR" })] }, "2 x 50 = 100 EUR"], [{ items: [item(50, 2)] }, "2 x 50 = 100"], [{ price: 20, quantity: 3, currency: "USD" }, "3 x 20 = 60 USD"],
    [usd([item(50, 20, { ...taxed, taxInclusive: true })], percent(10)), "20 x 50 - 10% = 900 USD, tax included"]];
  for (const [call, long, short] of CERTAIN) { const m = moneyOf(call as never)!; assert.equal(m.long, `Money: ${long}`, JSON.stringify(call)); if (short) assert.equal(m.short, `Money: ${short}`, JSON.stringify(call)); }
  const DOUBT: [object, string][] = [
    [usd([item(50, 20, taxed)], percent(10)), "tax and discount come together: 20 x 50 USD - 10%, plus tax"], [usd([item(50, 20, taxed)], fixed(10)), "tax and discount come together: 20 x 50 USD - 10, plus tax"], [usd([item(50, 2, { discount: { type: "fixed", value: 5 } })], percent(10)), "single items have a discount: 2 x 50 USD - 10%"],
    [usd([item(undefined, 20)]), "a price is missing: 20 x ? USD"], [usd([item(50, undefined)]), "a quantity is missing: ? x 50 USD"], [usd([item(50, 20), item(undefined, 1)]), "a price is missing: 20 x 50 + 1 x ? USD"], [usd([item("50", 2)]), 'a price or a quantity is no number: 2 x "50" USD'], [usd([item(-50, 2)]), "a number is below zero: 2 x -50 USD"],
    [{ items: [item(50, 20, { currency: "USD" }), item(40, 1, { currency: "EUR" })] }, "it is in 2 currencies: 20 x 50 USD + 1 x 40 EUR"], [usd([item(50, 1)], fixed(80)), "the discount is more than the sum: 1 x 50 USD - 80"], [usd([item(50, 1)], percent(120)), "the discount is more than the sum: 1 x 50 USD - 120%"], [usd([item(50, 1)], percent(-5)), "the discount is more than the sum: 1 x 50 USD - -5%"],
    [usd([item(50, 2)], { discount: { value: 5 } }), "the kind of the discount is not clear: 2 x 50 USD - a discount"], [usd([item(50, 2)], percent("5")), "the discount is no number: 2 x 50 USD - a discount"], [usd([item(50, 2)], { discount: { type: "percentage", value: 5, validOnProductIds: ["p1"] } }), "the discount is for some products only: 2 x 50 USD - 5%"],
    [usd([item(50, 1, { ...taxed, taxInclusive: true }), item(50, 1, taxed)]), "some prices hold the tax and some do not: 1 x 50 + 1 x 50 USD, plus tax"]];
  for (const [call, says] of DOUBT) { const m = moneyOf(call as never)!; assert.equal(m.long, `Money: the sum is NOT CERTAIN, ${says}`, JSON.stringify(call)); assert.equal(m.short, `Money: the sum is NOT CERTAIN, ${says.split(": ")[0]}`); assert.doesNotMatch(m.short, /\d (USD|EUR)/); }
  assert.equal(moneyOf(usd([item(50, 2)]) as never, true)!.long, "Money: 2 x 50 = 100 USD each time"); assert.equal(moneyOf({ name: "x", items: [{ name: "a" }] }), null); assert.equal(moneyOf({ budget: { amount: 9 } }), null);
});
const head = (id: string, values: Record<string, unknown>, brief: Brief | Adds | null = null, more: object = {}) => { const action = byId.get(id)!; assert.ok(action, id); return formHead({ action, values, brief, name: "Bella Bistro", id: "loc1", told: "loc1", what: action.classed!.why, kind: action.classed!.class as never, restores: false, more: 0, ...more }); };
test("money in the line: the parts where there is room, and always a word when something comes on top", () => {
  const T = "invoices-v3__text2pay-invoice"; assert.match(head(T, { altId: "loc1", ...usd([item(50, 20)], percent(10)), liveMode: true }).pop()!, /^Money: 20 x 50 - 10% = 900 USD, real money\. Now\. Final once paid or sent\./);
  assert.match(head("invoices-v3__create-invoice-schedule", { altId: "loc1", ...usd([item(50, 2)]) }).pop()!, /^Money: 2 x 50 = 100 USD each time\. /); assert.match(head("invoices-v3__send-invoice", { invoiceId: "i1", altId: "loc1" }, { adds: "x", total: "total 120 EUR" }).pop()!, /^Money: 120 EUR\. /);
  assert.match(head("products-v3__create-price-for-product", { productId: "p1", locationId: "loc1", amount: 12, currency: "USD", isTaxesEnabled: true }).pop()!, /^Money: 12 USD, but the call also has tax\. /);
  assert.match(head("products-v3__create-price-for-product", { productId: "p1", locationId: "loc1", amount: 12, currency: "USD", isTaxesEnabled: true, ...Object.fromEntries([..."abcdefghijklmn"].map((c, i) => [`${c}Price`, 1234567 + i])) }).pop()!, /^Money: 15 amounts, the first 12 USD, but the call also has tax\. /, "also where the amounts have no room");
  assert.equal(onTop([{ path: ["discount", "value"], value: 5 }, { path: ["qty"], value: 2 }, { path: ["taxes"], value: [] }]), ", but the call also has a quantity and a discount");
});
test("people: how many get it stands first and stays in the line, whatever the name is; a cut name keeps its quote", () => {
  const people = (n: number) => Array.from({ length: n }, (_, i) => `person${i + 1}@x.example`);
  for (const size of [10, 30, 31, 45, 80, 300]) for (const [cc, bcc] of [[0, 0], [1, 18], [3, 200], [0, 18], [1, 0]]) for (const more of [0, 49]) {
    const name = "N".repeat(size), [, line] = head(MESSAGE, { type: "Email", contactId: "ct1", html: "x", ...(cc && { emailCc: people(cc) }), ...(bcc && { emailBcc: people(bcc) }) }, { adds: "", known: [{ text: name }, { text: "ana@x.test" }], named: ["contactId"] }, { more }), what = `${size} ${cc} ${bcc} ${more}: ${line}`;
    assert.ok(line.length <= WIDTH, what); if (cc) assert.match(line, cc === 1 ? /(1 in Cc|Cc "person1@x\.example")/ : /3 (people )?in Cc/, what); if (bcc) assert.match(line, new RegExp(`${bcc} (people )?in Bcc`), what);
    const shown = `"${size > 30 ? `${"N".repeat(30)}…` : name}"`; assert.ok(line.includes(shown), what); if (cc || bcc) assert.ok(line.indexOf(" in ") < line.indexOf(shown) || line.indexOf("Cc") < line.indexOf(shown), what); assert.equal((line.match(/"/g) ?? []).length % 2, 0, what); assert.equal(line.includes("and up to 49 more"), more > 0, what);
  }
  // With more places than have room for a whole name, the name gets shorter; the largest number stands first.
  const full = head(MESSAGE, { type: "Email", contactId: "ct1", html: "x", emailCc: people(12), emailBcc: people(1200), forward: { toEmail: "f@x.test" } }, { adds: "", known: [{ text: "N".repeat(80) }], named: ["contactId"] }, { more: 49 })[1];
  assert.match(full, /^To: 1,200 in Bcc; 12 in Cc; 1 in forward; "N{8,20}…" and up to 49 more$/); assert.ok(full.length <= WIDTH, full);
});
test("the first line says the act and what it sets off, at 80 columns, also with a long name of the account", () => {
  for (const [id, values] of [["contacts-v3__add-tags", { contactId: "ct1", tags: ["a"] }], ["contacts-v3__add-contact-to-workflow", { contactId: "ct1", workflowId: "w1" }], ["contacts-v3__add-contact-to-campaign", { contactId: "ct1", campaignId: "c1" }], ["opportunities-v3__create-opportunity", { name: "A" }], ["opportunities-v3__update-opportunity-status", { id: "o1", status: "won" }]] as const) for (const name of ["Bella", "The Very Long Name of a Restaurant in Town", undefined]) {
    const [first] = head(id, values, null, { name, ...(name ? {} : { id: "aaaaaaaaaaaaaaaaaaa1" }) }); assert.ok(first.length <= WIDTH, first); assert.match(first, /[Cc]an text or email( them)?$/, first);
  }
  const campaign = (subject: string) => head("emails-v3__schedule-campaign", {}, { says: "x", spoken: [], head: { what: "Sends the email campaign", subject, who: "at most 5 people", when: "at once", text: 'From "B".' } });
  assert.equal(campaign("Our news")[0], 'In "Bella Bistro": Sends the email campaign "Our news".'); assert.match(campaign("S".repeat(200))[0], /^In "Bella Bistro": Sends the email campaign "S+…"\.$/); assert.ok(campaign("S".repeat(200))[0].length <= WIDTH);
  const post = (who: string, names: string[]) => head("social-planner-v3__create-post", {}, { says: "x", spoken: [], head: { what: "Publishes a post.", who, names, when: "at once" } })[1];
  assert.equal(post("facebook, instagram, 2 accounts", ["Bella", "bella.bistro"]), 'To: facebook, instagram, 2 accounts: "Bella", "bella.bistro"'); const many = post("facebook, instagram, 9 accounts", Array.from({ length: 9 }, (_, i) => `Account number ${i}`)); assert.match(many, /^To: facebook, instagram, 9 accounts: "Account number 0", …$/); assert.ok(post("facebook, 1 account", ["N".repeat(90)]).endsWith('…"'));
});
