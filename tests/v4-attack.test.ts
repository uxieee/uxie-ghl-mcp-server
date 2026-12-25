// What the independent attack of 25 December 2026 found in version 4, one test for each point.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { c, world } from "./fixtures/send-world.js";
import { makeV4, v4Notes } from "../src/v4.js";
import type { Catalog } from "../src/types.js";

const data = JSON.parse(readFileSync(new URL("../data/catalog-v4.json", import.meta.url), "utf8")) as Catalog, v4 = makeV4(c, data), off = makeV4(c, data, ["all"]);
const MINE = { "GET /locations/loc1": { body: { location: { id: "loc1", name: "Shop" } } }, "GET /locations/search": { status: 403, body: { message: "no" } } };
const on = (replies: Parameters<typeof world>[0] = {}, more: Record<string, unknown> = {}) => world({ ...MINE, ...replies }, { v4, ...more });
const act = (id: string) => c.actions.find((a) => a.id === id) ?? data.actions.find((a) => a.id === id) ?? assert.fail(id);
const wire = (id: string, params: Record<string, unknown>) => { const w = v4.wire(act(id), params); assert.ok(w); return w; };

test("1. an agency token: the question of a change without an account in its request does not name one", async () => {
  const w = on({ "GET /locations/search": { body: { locations: [{ id: "A" }, { id: "B" }] } }, "GET /locations/A": { body: { location: { id: "A", name: "Shop A" } } } });
  const q = await w.call("contact-tags-v4__delete-contact-tag", { tagId: "tagOfB" });
  assert.equal(q.status, "confirmation_required"); assert.doesNotMatch(q.note, /Shop A/); assert.match(q.note, /of the token \(the call and the settings of this server do not name it\)/); assert.deepEqual(w.acts(), []);
  // With an account in the call the request of version 3 names it, and HighLevel compares it: that one goes out, under either name.
  for (const id of ["locations-v3__delete-tag", "contact-tags-v4__delete-contact-tag"]) { const old = await w.call(id, { locationId: "A", tagId: "tagOfB" }); assert.equal(old.data.version, "v3", id); assert.match(old.data.path, /^\/locations\/A\/tags\//); assert.doesNotMatch(old.note, /NOT KNOWN/); assert.match(old.note, /goes out on version 3.*token/); }
  for (const id of ["contacts-v3__create-contact", "contacts-v4__create-contact"]) { const n = on({ "GET /locations/search": { body: { locations: [{ id: "A" }, { id: "B" }] } }, "GET /locations/A": { body: { location: { id: "A", name: "Shop A" } } } }); await n.go(id, { locationId: "A", firstName: "Ana" }); assert.deepEqual(n.acts().map((s) => [v(s as never), (s as never as { body: { locationId: string } }).body.locationId]), [["v3", "A"]], `${id}: an agency token has to name the account of a new contact`); }
  const r = await w.call("locations-v3__get-location-tags", { locationId: "A" }); assert.equal(v(w.sent.at(-1) as never), "v3"); assert.match(r.note, /went out on version 3.*token/);
});

test("2. a part that failed is no success, however the page writes it, also when only the count is asked for", async () => {
  const bulk = act("contacts-v3__create-association"), to = v4.targetOf(bulk)!, says = (status: number, body: unknown) => v4Notes(bulk, to, { status, data: body }, true).failed ?? false;
  assert.equal(says(201, { success: true, errorCount: 3, responses: [] }), true); assert.equal(says(201, { success: true, responses: [{ contactId: "a", type: "error" }] }), true); assert.equal(says(207, {}), true); assert.equal(says(200, { success: false }), true);
  assert.equal(says(201, { success: true, errorCount: 0, responses: [{ contactId: "a", type: "success" }] }), false);
  const w = on({ "POST /contacts/bulk/tags": { status: 207, body: { success: false, errorCount: 1, responses: [{ contactId: "a", status: "failed" }] } } }), p = { type: "add", contacts: ["a", "b"], tags: ["x"] };
  await w.call("contacts-v3__create-association", p); assert.equal((await w.call("contacts-v3__create-association", p, { confirm: true, result_limit: 0 })).ok, false);
});

test("3. a note can be changed under its version 4 name", async () => {
  const w = on(); await w.go("notes-v4__update-note", { id: "n1", body: "new" });
  assert.deepEqual(w.acts().map((s) => [s.method, s.path, s.body]), [["PATCH", "/notes/n1", { body: "new" }]]);
});

test("4. all notes of a contact: the total is asked for, so a second page is told", async () => {
  const w = wire("contacts-v3__get-all-notes", { contactId: "ct1" }); assert.ok(w.refuse === undefined); assert.equal(w.params.count, true);
  assert.match(v4Notes(act("contacts-v3__get-all-notes"), w.action, { status: 200, data: { notes: Array(100).fill({ id: "n" }), total: 140 } }, false).note!, /100 of 140/);
});

test("5. a lost answer under the old name is known under the new one", async () => {
  const w = on({ "POST /notes": { status: 502, body: {} }, "POST /notes/": { status: 502, body: {} } });
  const lost = await w.go("contacts-v3__create-note", { contactId: "ct1", body: "Hi" }); assert.equal(lost.status, "unknown"); const n = w.acts().length;
  const again = await w.call("notes-v4__create-note", { body: "Hi", relations: [{ objectKey: "contact", recordId: "ct1" }] });
  assert.equal(w.acts().length, n, "nothing went out"); assert.match(JSON.stringify(again), /answer was lost/);
});

test("6. location_id where no page names it is not taken out in silence", () => {
  const w = wire("contacts-v3__remove-tags", { contactId: "ct1", tags: ["x"], location_id: "B" }); assert.ok(w.refuse === undefined); assert.equal(w.params.location_id, "B");
  const d = wire("opportunities-v3__search-opportunity", { location_id: "A" }); assert.ok(d.refuse === undefined); assert.equal(d.params.location_id, undefined);
});

test("7. a page is told by what the command can send again, and never from money", () => {
  const note = (id: string, body: unknown, writes = false) => { const a = act(id); return v4Notes(a, v4.targetOf(a) ?? a, { status: 200, data: body }, writes).note; };
  assert.equal(note("invoices-v3__get-invoice", { _id: "i", total: 999, invoiceItems: [{ name: "a" }] }), undefined); assert.equal(note("invoices-v3__create-new-estimate", { total: 999, items: [{ name: "a" }] }, true), undefined);
  assert.match(note("contact-tags-v4__list-contact-tags", { tags: [{ id: "1" }], nextPageToken: "T2" })!, /pageToken/); assert.match(note("contacts-v4__get-contacts-by-business-id", { contacts: [{ id: "1" }], nextCursor: "N" })!, /nextCursor/); assert.match(note("courses-v4__list-courses", { products: [{ id: "1" }], nextCursor: "N" })!, /cursor/);
});

test("8. what version 4 writes in another way is carried or refused, and what the token says is told", () => {
  const p = wire("contacts__update-contact", { contactId: "ct1", dndSettings: { SMS: { status: "active" } } }); assert.ok(p.refuse === undefined); assert.deepEqual(p.params.dndSettings, { sms: { status: "active" } });
  assert.match(wire("contacts__update-contact", { contactId: "ct1", dndSettings: { SMS: { status: "active" }, sms: { status: "inactive" } } }).refuse ?? "", /same field/);
  assert.match(wire("locations-v3__create-custom-field", { locationId: "A", name: "Doc", dataType: "FILE_UPLOAD", acceptedFormat: [".pdf"], acceptedFormats: [".doc"] }).refuse ?? "", /different values/);
  const saas = wire(c.actions.find((a) => a.method === "GET" && a.path === "/saas/locations" && a.category.endsWith("-v3"))!.id, { companyId: "C1" }); assert.ok(saas.refuse === undefined); assert.match(saas.note ?? "", /companyId/);
});
test("8. a note that belongs to another contact is not given as one of this contact", async () => {
  const w = on({ "GET /notes/n1": { body: { note: { id: "n1", body: "secret", relations: [{ objectKey: "contact", recordId: "other" }] } } } }), r = await w.call("contacts-v3__get-note", { contactId: "ct1", id: "n1" });
  assert.equal(r.ok, false); assert.doesNotMatch(JSON.stringify(r), /secret/); assert.match(r.error, /does not belong/);
});

test("9. a new field stands in the question with its value; a refused read under a new name says which permission is missing", async () => {
  const q = await on().call("contacts-v4__patch-contact", { contactId: "ct1", additionalPhones: [{ phone: "+15550100" }] }); if (q.status === "confirmation_required") assert.match(q.note, /additionalPhones/);
  const w = on({ "GET /contact-tags": { status: 403, body: { error: { code: "FORBIDDEN", message: "no" } } } }), r = await w.call("contact-tags-v4__list-contact-tags", {});
  assert.equal(r.ok, false); assert.doesNotMatch(JSON.stringify(r), /Missing required path/); assert.match(JSON.stringify(r), /locations\/tags\.readonly/);
});

test("10. with version 4 off nothing goes out as version 4, and describe shows the form that goes out", async () => {
  const w = world({}, { v4: off }), review = data.actions.find((a) => a.id === "reputation-v4__create-review-request")!;
  assert.equal(off.isOff(review), true); assert.equal(v4.isOff(review), false); const r = await w.call(review.id, { contactId: "ct1", channel: "SMS" }, { confirm: true }); assert.equal(r.ok, false); assert.deepEqual(w.acts(), []);
  for (const a of c.actions) assert.equal(off.wire(a, {}), null, a.id);
  assert.equal(off.targetOf(act("contacts-v3__update-contact")), null);
});

test("9. with a form for the person, a version 4 name without an account can still get its yes, and the form says that the account is not known", async () => {
  let form = ""; const w = on({}, { askPerson: { can: () => true, ask: async (t: unknown) => { form = String(t); return "yes"; } } }), r = await w.call("contact-tags-v4__delete-contact-tag", { tagId: "t1" });
  assert.equal(r.ok, true, r.error); assert.match(form, /t1/); assert.match(form, /account/i); assert.doesNotMatch(form, /"none"/); assert.deepEqual(w.acts().map((s) => [s.method, s.path]), [["DELETE", "/contact-tags/t1"]]);
});

test("9. the form shows no value that does not go out, and another missing value is still refused", async () => {
  let form = ""; const w = on({}, { askPerson: { can: () => true, ask: async (t: unknown) => { form = String(t); return "yes"; } } });
  await w.call("contact-tags-v4__delete-contact-tag", { tagId: "t1", name: "Only the old customers" }); const sent = w.acts()[0]; if (!JSON.stringify([sent?.body, String(sent?.query)]).includes("old customers")) assert.doesNotMatch(form, /old customers/);
  const r = await w.call("contact-tags-v4__delete-contact-tag", {}); assert.equal(r.ok, false); assert.match(r.error, /tagId/); assert.equal(w.acts().length, 1);
});

// Live in a test account, 25 December 2026: three services refuse the version itself.
const SAYS = { 501: { message: "API version v4 is documented but not available yet. Use Version: v3 until it ships." }, 400: { message: "Unsupported API version: v4. Supported versions: 2021-04-15, 2021-07-28, v3." } } as const;
test("a service that is not open on version 4 yet: the read goes out on version 3 and says so, and the next call does not ask version 4 again", async () => {
  const w = on({ "GET /courses/products": (s: { headers: Record<string, string> }) => (s.headers.Version === "v4" ? { status: 400, body: SAYS[400] } : { body: { products: [{ id: "p1" }] } }) } as never);
  const r = await w.call("courses-v3__list-courses", { locationId: "loc1" }); assert.equal(r.ok, true); assert.match(r.note, /not open for courses yet, so this went out on version 3/); assert.deepEqual(w.sent.filter((s) => s.path === "/courses/products").map((s) => s.headers.Version), ["v4", "v3"]);
  await w.call("courses-v3__list-courses", { locationId: "loc1" }); assert.deepEqual(w.sent.filter((s) => s.path === "/courses/products").map((s) => s.headers.Version), ["v4", "v3", "v3"]);
});
const v = (s: { headers: Record<string, string> }) => s.headers.Version, own = (replies: Record<string, unknown>, more: Record<string, unknown> = {}) => world({ ...MINE, ...replies } as never, { v4: makeV4(c, data), ...more });
test("a write that HighLevel refused for its version is not sent again by itself: the next call asks anew and shows the request of version 3", async () => {
  const id = "contacts-v3__delete-contact", params = { contactId: "ct1" }, w = own({ "DELETE /contacts/ct1": (x: never) => (v(x) === "v4" ? { status: 501, body: SAYS[501] } : { body: { succeded: true } }) }), r = await w.go(id, params);
  assert.equal(r.ok, false); assert.match(r.note, /Nothing was done\. From now on this service goes out on version 3: send the same call again/); assert.equal(w.acts().length, 1);
  const early = await w.call(id, params, { confirm: true }); assert.equal(early.status, "confirmation_required", "the old yes does not count"); assert.equal(early.data.version, "v3");
  assert.equal((await w.go(id, params)).ok, true); assert.deepEqual(w.acts().map((s) => [`${s.method} ${s.path}`, v(s)]), [["DELETE /contacts/ct1", "v4"], ["DELETE /contacts/ct1", "v3"]]);
});
test("no other text sets it off: another refusal, words of the user, a part of the message", async () => {
  for (const [status, body] of [[400, { message: "tags must be an array" }], [501, { message: "Not implemented" }], [404, { message: "Contact not found" }], [500, SAYS[501]], [403, SAYS[501]], [400, { message: 'A tag "Send Version: v3." is not allowed' }], [400, { message: "The text Unsupported API version: v4. Supported versions: v3 is too long!" }]] as const) {
    const w = own({ "POST /contacts/ct1/tags/remove": { status, body } }); await w.go("contacts-v3__remove-tags", { contactId: "ct1", tags: ["vip"] }); assert.equal(w.acts().length, 1, `${status}`);
    const q = await w.call("contacts-v3__remove-tags", { contactId: "ct1", tags: ["other"] }); assert.equal(q.data.version, "v4", `${status} ${JSON.stringify(body)}`);
  }
});
test("A. a lost send is still known when its service has gone back to version 3, and no key of the other version is trusted", async () => {
  const credit = c.actions.find((a) => /complimentary-credits$/.test(a.path) && a.method === "POST" && a.id.startsWith("wallet-v3"))!, p = { locationId: "loc1", amount: 5 };
  const w = own({ "POST /contact-tags": { status: 502, body: {} }, "POST /contact-tags/": { status: 502, body: {} }, "GET /contact-tags": (s: never) => (v(s) === "v4" ? { status: 400, body: SAYS[400] } : { body: { tags: [] } }), "GET /contact-tags/": { status: 400, body: SAYS[400] } });
  const lost = await w.go("locations-v3__create-tag", { locationId: "loc1", name: "vip" }); assert.equal(lost.status, "unknown"); const n = w.acts().length;
  await w.call("locations-v3__get-location-tags", { locationId: "loc1" }); const again = await w.call("locations-v3__create-tag", { locationId: "loc1", name: "vip" }, { confirm: true });
  assert.equal(w.acts().length, n, "nothing went out"); assert.match(JSON.stringify(again), /answer was lost/);
  if (credit) { const x = own({ [`POST /wallet/balance/complimentary-credits`]: { status: 501, body: SAYS[501] } }), a = await x.go(credit.id, p); assert.equal(a.ok, false); assert.ok(x.acts().length <= 1); }
});
test("B. a yes for one sub-account is none for another when the service goes back to version 3", async () => {
  const w = own({ "DELETE /contact-tags/t1": { status: 501, body: SAYS[501] }, "GET /locations/search": { body: { locations: [{ id: "A" }, { id: "B" }] } }, "GET /locations/A": { body: { location: { id: "A", name: "A" } } }, "GET /locations/B": { body: { location: { id: "B", name: "B" } } } });
  await w.call("locations-v3__delete-tag", { locationId: "A", tagId: "t1" }); w.clock.now += 6000; await w.call("locations-v3__delete-tag", { locationId: "B", tagId: "t1" }, { confirm: true });
  assert.deepEqual(w.acts(), [], "the token of an agency: the old request names its account, and each account has its own question");
});
test("D. a field that only version 4 has is refused when its service is on version 3", async () => {
  const w = world({}, { v4: off }), r = await w.call("custom-values-v4__create-custom-value", { name: "Folder", documentType: "FOLDER", locationId: "loc1" }, { confirm: true });
  assert.equal(r.ok, false); assert.match(r.error, /documentType.*only in version 4/); assert.deepEqual(w.acts(), []);
  for (const a of data.actions) { const rule = off.ruleOf(a.id); if (rule) for (const n of off.onlyInV4(a.id, rule, { locationId: "x" })) assert.fail(`${a.id} ${n}`); }
});
test("the list of orders fills in what HighLevel wants from the sub-account alone", async () => {
  const w = own({}); await w.call("payments-v3__list-orders", {}, { locationId: "loc1" }); const s = w.sent.at(-1)!; assert.deepEqual([s.query.get("altId"), s.query.get("altType")], ["loc1", "location"]);
});
test("a command that only version 4 has says that it is not open yet", async () => {
  const w = world({ "POST /reputation/review-requests": { status: 501, body: SAYS[501] } }, { v4: makeV4(c, data) }), r = await w.go("reputation-v4__create-review-request", { contactId: "ct1", channel: "SMS" });
  assert.equal(r.ok, false); assert.equal(w.acts().length, 1); assert.match(r.note, /Nothing was done\. This command exists only there/);
});
test("the list of orders carries altType on both versions, which HighLevel asks for and its page forgets", () => {
  for (const id of ["payments-v3__list-orders", "payments__list-orders"]) assert.ok(act(id).parameters.some((p) => p.name === "altType" && p.required), id);
  const w = wire("payments-v3__list-orders", { altId: "loc1", altType: "location" }); assert.ok(w.refuse === undefined); assert.equal(w.params.altType, "location");
});

test("round 3: the service goes back to version 3 while the form is open: the yes was for another request, so nothing goes out", async () => {
  let w: ReturnType<typeof world>; const mine = makeV4(c, data), tags = data.actions.find((a) => a.id === "contact-tags-v4__list-contact-tags")!;
  w = world(MINE, { v4: mine, askPerson: { can: () => true, ask: async () => { mine.notOpen(tags, { status: 400, data: SAYS[400].message }); return "yes"; } } });
  const r = await w.call("locations-v3__delete-tag", { locationId: "loc1", tagId: "t1" }); assert.equal(r.ok, false); assert.match(r.error, /went back to version 3 while this call was on its way\. Nothing was sent/); assert.deepEqual(w.acts(), []);
});
test("round 3: a read that version 3 cannot do in the same way says so, and does not answer something else", async () => {
  const w = own({ "GET /custom-fields": { status: 400, body: SAYS[400] }, "GET /custom-fields/": { status: 400, body: SAYS[400] } }), r = await w.call("custom-fields-v4__list-custom-fields", { objectKey: "contact", documentType: "FOLDER" }, { locationId: "loc1" });
  assert.equal(r.ok, false); assert.match(r.note, /version 3 does not have "documentType"\. Nothing was read/); assert.equal(w.sent.filter((s) => /customFields/.test(s.path)).length, 0);
});
test("round 3: a light yes ends when its service goes back to version 3", async () => {
  const w = own({ "POST /contacts/ct1/tags": { status: 501, body: SAYS[501] } }), p = { contactId: "ct1", tags: ["vip"] }; await w.go("contacts-v3__add-tags", p); const n = w.acts().length;
  assert.equal((await w.call("contacts-v3__add-tags", p, { confirm: true })).status, "confirmation_required"); assert.equal(w.acts().length, n);
});
test("round 3: the form for a person shows the knowledge base too, as the question does", async () => {
  let form = ""; const w = own({}, { askPerson: { can: () => true, ask: async (t: unknown) => { form = String(t); return "no"; } } });
  await w.call("knowledge-base-v3__delete", { knowledgeBaseId: "kb77", id: "f1" }, { locationId: "loc1" }); assert.match(form, /kb77/); assert.deepEqual(w.acts(), []);
});
test("round 3: a token without the permission of version 4 gets no half answer of version 3 either", async () => {
  const no = { status: 403, body: { error: { code: "FORBIDDEN", message: "no" } } }, w = own({ "GET /custom-fields": no, "GET /custom-fields/": no }), r = await w.call("custom-fields-v4__list-custom-fields", { objectKey: "contact", documentType: "FOLDER" }, { locationId: "loc1" });
  assert.equal(r.ok, false); assert.match(r.note, /version 3 does not have "documentType", so nothing was read/); assert.equal(w.sent.filter((s) => /customFields/.test(s.path)).length, 0);
});
test("round 3: a light yes still covers its other calls when nothing went out", async () => {
  const w = own({}), a = await w.go("contacts-v3__add-tags", { contactId: "ct1", tags: ["vip"] }); assert.equal(a.ok, true);
  assert.equal((await w.call("contacts-v3__add-tags", { contactId: "ct2", tags: ["vip"] }, { confirm: true })).ok, true);
});
