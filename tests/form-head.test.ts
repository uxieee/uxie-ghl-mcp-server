// The first lines of the form, as tables: people, names and secrets; money has its own file, form-money.test.ts (check of 8cc876b2, 2026-12-24). 20 seats at 50 dollars were shown as
// "50 USD", and a name of 45 characters pushed eighteen people in Bcc out of the line.
import test from "node:test";
import assert from "node:assert/strict";
import { formHead, WIDTH } from "../src/form-head.js";
import { hidden, looksLikeKey, readable, withoutSecrets, type Adds, type Brief } from "../src/question.js";
import { MESSAGE, byId } from "./fixtures/send-world.js";

const head = (id: string, values: Record<string, unknown>, brief: Brief | Adds | null = null, more: object = {}) => { const action = byId.get(id)!; assert.ok(action, id); return formHead({ action, values, brief, name: "Bella Bistro", id: "loc1", told: "loc1", what: action.classed!.why, kind: action.classed!.class as never, restores: false, more: 0, ...more }); };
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
test("a secret is a whole value in a strict form, or stands under a secret name; where people read it is shown and named", () => {
  const uuid = "0a1b2c3d-0a1b-2c3d-4e5f-0a1b2c3d4e5f", basic = `Basic ${Buffer.from("me:secret-9").toString("base64")}`;
  for (const v of [`pit-${uuid}`, "sk_live_abcd1234", "rk_test_abcd1234", `sk-${"aB3".repeat(8)}`, "whsec_abcd1234", "Bearer abc123def456", "bearer eyJhbGciOi1.eyJzdWIi.abc-_9", basic]) { assert.equal(looksLikeKey(v), true, v); assert.match(hidden("details.value", v)!, /^\(hidden, \d+ characters/, v); for (const at of ["emailBcc", "contactId", "message", "html", "subject", "body", "summary", "sentTo.phoneNo", "customFields.id"]) { assert.equal(hidden(at, v), null, at); assert.equal(readable(at, v, String), `${v} (looks like a key)`); } }
  for (const v of ["pit-stop", "pit-fakeabcd@evil.test", "sk_live_abcdef@evil.test", "sk-winter-2026", "Basic membership", "Basic plan ends today", "Bearer certificates", "Bearer abc123def456 is the word", "pk_live_abcd1234 now", ` pit-${uuid}`, "whsec", "", 7, true, null]) { assert.equal(looksLikeKey(v), false, String(v)); assert.equal(hidden("details.value", v), null, String(v)); }
  assert.equal(hidden("live.apiKey", "k".repeat(12) + "x".repeat(12)), '(hidden, 24 characters, "kkkk…xxxx")'); assert.equal(hidden("live.apiKey", "k".repeat(23)), "(hidden, 23 characters)"); assert.equal(hidden("password", "p".repeat(40)), "(hidden, 40 characters)", "of a password no part"); assert.equal(hidden("password", 12345), "(hidden, 5 characters)"); assert.deepEqual([hidden("password", ""), hidden("tokenRefresh", false)], [null, null], "nothing to hide");
  assert.deepEqual(withoutSecrets({ to: ["a@x.test", `pit-${uuid}`], auth: { token: "abc", list: [{ value: "Bearer abc123def456" }, { value: "plain" }] } }, ["details"]), { to: ["a@x.test", `pit-${uuid}`], auth: { token: "(hidden, 3 characters)", list: [{ value: "(hidden, 19 characters)" }, { value: "plain" }] } });
});
