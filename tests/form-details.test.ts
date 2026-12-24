// Smaller things that the first lines of the form said wrongly or not at all (rows of the check of 5ed04bdd, for 1.0.7).
import test from "node:test";
import assert from "node:assert/strict";
import { formHead } from "../src/form-head.js";
import { holds } from "../src/name-question.js";
import { MESSAGE, byId } from "./fixtures/send-world.js";

const FLOW = "workflows-v3__create-workflow";
const lines = (id: string, values: object) => { const a = byId.get(id); assert.ok(a, id); return formHead({ action: a!, values: values as never, brief: null, name: "Bella", id: "loc1", told: "loc1", what: a!.classed?.why ?? "Does something.", kind: (a!.classed && a!.classed.class !== "read" ? a!.classed.class : "write") as never, restores: false, more: 0 }); };
const third = (id: string, values: object) => lines(id, values).pop()!;

test("a form that the page leaves open is on the page: its fields are values, not unknown fields", () => {
  const step = (attributes: object) => ({ locationId: "loc1", name: "Welcome", actions: [{ id: "a1", type: "sms", name: "Text", attributes }] });
  const sms = third(FLOW, step({ body: "Hi there", delay: 5 })); assert.doesNotMatch(sms, /Not on GHL's page|unknown/); assert.match(sms, /actions attributes "body"/); assert.match(third(FLOW, { ...step({ body: "Hi" }), oddThing: 1 }), /Not on GHL's page: "oddThing"/, "a field beside it is still unknown"); assert.match(third(FLOW, { locationId: "loc1", actions: [{ type: "sms", oddThing: 1 }] }), /Not on GHL's page: actions "oddThing"/, "and one in a form that the page describes");
  assert.match(lines(FLOW, step({ to: "eve@x.test" }))[1], /^About: .*"to"|to "eve@x\.test"/, "a person in it stays a person"); assert.doesNotMatch(third("contacts-v3__update-contact", { contactId: "ct1", customFields: [{ id: "f1", field_value: { "a-b": 1 } }] }), /Not on GHL's page/); assert.match(third(MESSAGE, { type: "SMS", contactId: "ct1", message: "x", note: { html: "y" } }), /Not on GHL's page: "note" html/, "an unknown form is no open one");
  const chat = holds(byId.get(FLOW)!, step({ to_email: "eve@x.test", amount: 900 }) as never, "loc1"); assert.doesNotMatch(chat, /does not know/); assert.match(chat, /2 values about who, money or being live stand in a form that GHL's page leaves open\./); assert.match(holds(byId.get(MESSAGE)!, { type: "SMS", contactId: "ct1", message: "x", notifyBoss: true } as never), /1 value about who, money or being live stands under a name that GHL's page does not know\./);
});

const PAY = "invoices-v3__text2pay-invoice", row = (amount: unknown, qty: unknown) => ({ name: "Seat", amount, qty }), bill = (items: object[], more: object = {}) => ({ currency: "USD", items, ...more });
test("the largest row of a bill comes first, so that it is not the one without room", () => {
  const items = [row(5, 1), row(9, 1), row(8, 1), row(7000, 3), row(6, 1), row(4, 1), row(20000, 1)], late = { lateFeesConfiguration: { value: 7, type: "fixed" } };
  assert.match(third(PAY, bill(items, late)), /^Money: sum NOT CERTAIN: items 3 x 7,000 USD, 1 x 20,000 USD, 1 x 9 USD, /); assert.match(third(PAY, bill([row(5, 1), row(7000, 3), row(9, 2)])), /^Money: 3 x 7,000 \+ 2 x 9 \+ 1 x 5 = 21,023 USD\./); assert.match(third(PAY, bill([row(5, 1), row("7000", 3), row(9000, 1)])), /items 3 x "7000" USD, 1 x 9,000 USD, 1 x 5 USD/, "what is no plain number may be the largest");
  assert.match(third(PAY, bill([row(10, 1), row(5, 2)], late)), /items 1 x 10 USD, 2 x 5 USD/, "the same size: as in the call");
});

const many = (n: number, at = "p") => Array.from({ length: n }, (_, i) => `${at}${i + 1}@x.test`);
test("what has no room is counted in persons, not in lists", () => {
  const mail = { type: "Email", contactId: "ct1", html: "x", emailTo: "a@x.test", emailCc: many(18, "c"), emailBcc: many(40, "b"), others: many(6, "o"), more1: many(7, "m"), extra: many(5, "e") };
  const to = lines(MESSAGE, mail)[1]; assert.match(to, /^To: 40 in Bcc; 18 in Cc; 7 in "more1"; /); const shown = [...to.matchAll(/(\d+) (?:people )?in /g)].reduce((n, m) => n + Number(m[1]), 0), below = Number(/(\d+) more people/.exec(to)?.[1]); assert.equal(shown + below, 1 + 18 + 40 + 6 + 7 + 5, to); assert.match(to, /more people and 1 more below$/, "the contact by its id is one more"); assert.ok(to.length <= 76, to);
  const { contactId: _, ...nobody } = mail; assert.match(lines(MESSAGE, nobody)[1], /; \d+ more people below$/); const note = third(MESSAGE, { type: "SMS", contactId: "ct1", message: "x", mentions: ["u1", "u2", "u3", "u4"], threadId: "t1" }); assert.match(note, /5 more below\. "x"/, "four users and a thread");
  assert.match(third(MESSAGE, { type: "SMS", contactId: "ct1", mentions: Array.from({ length: 12 }, (_, i) => `user${i}`) }), /12 mentions|mentions \(12\)/);
});
