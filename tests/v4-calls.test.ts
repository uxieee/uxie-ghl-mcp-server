// Calls on version 4 through the whole server: the question first, one request, the right version, and no silent second try.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { c, world } from "./fixtures/send-world.js";
import { makeV4 } from "../src/v4.js";
import type { Catalog } from "../src/types.js";

const v4 = makeV4(c, JSON.parse(readFileSync(new URL("../data/catalog-v4.json", import.meta.url), "utf8")) as Catalog);
/** The token is proven to be the one of loc1: HighLevel shows that sub-account to it, and refuses the list that only an agency gets. */
const MINE = { "GET /locations/loc1": { body: { location: { id: "loc1", name: "Shop" } } }, "GET /locations/search": { status: 403, body: { message: "no" } } };
const on = (replies: Parameters<typeof world>[0] = {}) => world({ ...MINE, ...replies }, { v4 });
const version = (s: { headers: Record<string, string> }) => s.headers.Version;
const TAG = "POST /contacts/ct1/tags/remove";

test("a write under its old name asks first, and goes out once as version 4", async () => {
  const w = on(), params = { contactId: "ct1", tags: ["vip"] }, q = await w.call("contacts-v3__remove-tags", params);
  assert.equal(q.status, "confirmation_required"); assert.deepEqual(w.acts(), []);
  assert.equal(q.data.path, "/contacts/ct1/tags/remove", "the preview shows the request that goes out"); assert.equal(q.data.version, "v4");
  const r = await w.call("contacts-v3__remove-tags", params, { confirm: true });
  assert.equal(r.ok, true); assert.deepEqual(w.acts().map((s) => [`${s.method} ${s.path}`, version(s), s.body]), [[TAG, "v4", { tags: ["vip"] }]]);
});

test("the new name gets the same question; the yes to one name is the yes to the same call under the other", async () => {
  const w = on(), params = { contactId: "ct1", tags: ["vip"] }, id = v4.actions.find((a) => a.path === "/contacts/{contactId}/tags/remove")!.id;
  assert.equal((await w.call(id, params)).status, "confirmation_required");
  assert.equal((await w.call("contacts-v3__remove-tags", params, { confirm: true })).ok, true); assert.equal(w.acts().length, 1);
});

test("the strong question before a bulk change and before a message stays", async () => {
  const w = on(), bulk = v4.actions.find((a) => a.path === "/contacts/bulk/tags")!.id;
  const q = await w.call(bulk, { contacts: ["a", "b"], tags: ["x"], operation: "ADD" }, { confirm: true });
  assert.equal(q.status, "confirmation_required"); assert.deepEqual(w.acts(), []);
  assert.equal((await w.call(bulk, { contacts: ["a", "b"], tags: ["x"], operation: "REMOVE" }, { confirm: true })).status, "confirmation_required", "a yes to add is no yes to remove");
  const m = await w.go("conversations-v3__send-a-new-message", { type: "SMS", contactId: "ct1", message: "Hello" }); assert.equal(m.ok, true); assert.equal(version(w.acts().at(-1)!), "v4");
});

test("a value that version 4 cannot carry: the call goes out on version 3 as it always did, the question shows that request, and the answer says why", async () => {
  const w = on(), p = { contactId: "ct1", gender: "female" }, q = await w.call("contacts-v3__update-contact", p, { dry_run: true }); assert.equal(q.data.version, "v3");
  const r = await w.go("contacts-v3__update-contact", p); assert.equal(r.ok, true); assert.deepEqual(w.acts().map((s) => [s.path, version(s), s.body]), [["/contacts/ct1", "v3", { gender: "female" }]]); assert.match(r.note, /went out on version 3.*gender/);
});
test("a new contact: version 4 refuses a request that names the sub-account, so it is left out for the token of that account", async () => {
  for (const id of ["contacts-v3__create-contact", "contacts-v3__upsert-contact"]) { const w = on(), r = await w.go(id, { locationId: "loc1", firstName: "Ana" }); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(w.acts().map((s) => [version(s), s.body]), [["v4", { firstName: "Ana" }]], id); }
});
test("what version 4 does in another way stays on version 3: a new field without a folder, a long value, a short search, the answers of a knowledge base", async () => {
  for (const [id, p] of [["locations-v3__create-custom-field", { locationId: "loc1", name: "Plan", dataType: "TEXT", model: "contact" }], ["locations-v3__create-custom-value-v-3", { locationId: "loc1", name: "Text", value: "x".repeat(2001) }], ["locations-v3__create-custom-value-v-3", { locationId: "loc1", name: "Café", value: "x" }],
    ["contacts-v3__search-contacts-advanced", { locationId: "loc1", page: 1, pageLimit: 20, query: "An" }], ["knowledge-base-v3__list", { knowledgeBaseId: "k1", locationId: "loc1", limit: 20, search: "price" }]] as const) {
    const w = on(), r = await w.go(id, p); assert.equal(version(w.sent.at(-1)!), "v3", id); assert.match(JSON.stringify(r), /went out on version 3 of HighLevel/, id);
  }
  const w = on(); await w.go("locations-v3__create-custom-value-v-3", { locationId: "loc1", name: "Text", value: "x" }); assert.equal(version(w.acts().at(-1)!), "v4");
});

test("a write that version 4 refuses for its permission is not tried again on version 3, and the answer names the permission", async () => {
  const w = on({ "POST /notes": { status: 403, body: { error: { code: "FORBIDDEN", message: "The token does not have access" } } }, "POST /notes/": { status: 403, body: { error: { code: "FORBIDDEN", message: "The token does not have access" } } } });
  const r = await w.go("contacts-v3__create-note", { contactId: "ct1", body: "Hi" });
  assert.equal(r.ok, false); assert.equal(w.acts().length, 1); assert.match(r.note, /notes\.write/); assert.match(r.note, /nothing was done/i); assert.match(r.note, /GHL_API_V3_AREAS=\+contacts /); assert.match(JSON.stringify(r), /does not have access/);
});

test("a read that version 4 refuses for its permission goes once on version 3, and says so", async () => {
  const w = on({ "GET /notes/n1": { status: 401, body: { error: { code: "UNAUTHORIZED", message: "no" } } }, "GET /contacts/ct1/notes/n1": { body: { note: { id: "n1" } } } });
  const r = await w.call("contacts-v3__get-note", { contactId: "ct1", id: "n1" });
  assert.equal(r.ok, true); assert.deepEqual(w.sent.map((s) => version(s)), ["v4", "v3"]); assert.match(r.note, /went out on version 3/);
});

test("207 is no success, a page is no whole list, and an error object is read", async () => {
  const w = on({ "POST /contacts/bulk/tags": { status: 207, body: { success: false, totalCount: 3, errorCount: 1, responses: [{ contactId: "a", status: "failed" }] } }, "GET /contact-tags": { body: { tags: [{ id: "1" }], total: 210, nextPageToken: "T2" } },
    "GET /contacts/ct9": { status: 404, body: { error: { code: "RESOURCE_NOT_FOUND", message: "Contact with id ct9 not found" } } } });
  const b = await w.go("contacts-v3__create-association", { type: "add", contacts: ["a", "b", "c"], tags: ["x"] }); assert.equal(b.ok, false); assert.match(b.note, /1 of 3 failed/);
  const t = await w.call("locations-v3__get-location-tags", { locationId: "loc1" }); assert.match(t.note, /1 of 210.*pageToken/); assert.equal(w.sent.at(-1)!.query.get("locationId"), null);
  const e = await w.call("contacts-v3__get-contact", { contactId: "ct9" }); assert.match(JSON.stringify(e), /Contact with id ct9 not found/); assert.doesNotMatch(JSON.stringify(e), /\[object Object\]/);
});

test("without version 4 nothing changes: the same call goes out as before", async () => {
  const w = world(); await w.go("contacts-v3__remove-tags", { contactId: "ct1", tags: ["vip"] });
  assert.deepEqual(w.acts().map((s) => [`${s.method} ${s.path}`, version(s)]), [["DELETE /contacts/ct1/tags", "v3"]]);
});

test("search shows one row for a job, under its version 4 name; describe shows the form of version 4 and what it asks", async () => {
  const w = on(), found = await w.ask("search_actions", { intent: "remove tags from a contact", limit: 10, offset: 0, compact: true, include_all: false });
  const paths = found.results.map((r: { method: string; path: string }) => `${r.method} ${r.path}`);
  assert.ok(paths.includes("POST /contacts/{contactId}/tags/remove")); assert.ok(!paths.includes("DELETE /contacts/{contactId}/tags")); assert.equal(new Set(paths).size, paths.length);
  const row = found.results.find((r: { path: string }) => r.path === "/contacts/{contactId}/tags/remove"); assert.equal(row.requiresConfirmation, true); assert.equal(row.alsoAvailableAs, "contacts-v3__remove-tags");
  const now = await w.ask("describe_action", { action_id: row.id }); assert.equal(now.requiresConfirmation, true); assert.equal(now.versionHeader, "v4"); assert.equal(now.alsoAvailableAs, "contacts-v3__remove-tags");
  const before = await w.ask("describe_action", { action_id: "contacts-v3__update-contact" }); assert.equal(before.version4.path, "/contacts/{contactId}"); assert.equal(before.version4.method, "PATCH");
  assert.equal((await w.ask("describe_action", { action_id: before.version4.id })).id, before.version4.id);
});
