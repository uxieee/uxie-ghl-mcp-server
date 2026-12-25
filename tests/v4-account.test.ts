// Version 4 often takes no account in the request: then only the token decides where a call acts. The server proves that it is the right one.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AccountsRegistry } from "../src/accounts.js";
import { makeV4 } from "../src/v4.js";
import type { Catalog } from "../src/types.js";
import { c, world } from "./fixtures/send-world.js";

const v4 = makeV4(c, JSON.parse(readFileSync(new URL("../data/catalog-v4.json", import.meta.url), "utf8")) as Catalog);
const A = "aaaaaaaaaaaaaaaaaaa1", B = "bbbbbbbbbbbbbbbbbbb2";
type Token = "ours" | "other" | "agency" | "unclear";
/** `token`: whose token the server holds, as HighLevel says it. */
const at = (token: Token, more: object = {}, replies: object = {}) => world({
  ...Object.fromEntries([A, B].map((id) => [`GET /locations/${id}`, token === "other" ? { status: 403, body: { message: "no" } } : token === "unclear" ? { status: 500, body: {} } : { body: { location: { id, name: "Ours" } } }])),
  "GET /locations/search": token === "agency" ? { body: { locations: [{ id: A }, { id: B }] } } : { status: 403, body: { message: "no" } }, ...replies }, { v4, ...more });
const limit = { allowedLocations: [A] }, did = (w: ReturnType<typeof world>) => w.acts().map((s) => `${s.method} ${s.path}`);
const TAG = { locationId: A, tagId: "t1" }, OLD = "locations-v3__delete-tag", NEW = v4.actions.find((a) => a.method === "DELETE" && a.path === "/contact-tags/{tagId}")!.id;

test("the account that the call names is dropped from the request only when the token is the one of that account", async () => {
  const good = at("ours"); assert.equal((await good.go(OLD, TAG)).ok, true); assert.deepEqual(did(good), ["DELETE /contact-tags/t1"]);
  for (const token of ["other", "unclear"] as const) { const w = at(token), r = await w.go(OLD, TAG); assert.deepEqual(did(w), [`DELETE /locations/${A}/tags/t1`], `${token}: the old request, which names its account, so HighLevel compares it`); assert.match(JSON.stringify(r), /went out on version 3/); const n = at(token); await n.go(NEW, TAG); assert.deepEqual(did(n), [`DELETE /locations/${A}/tags/t1`], `${token}: the new name has the same way back`); }
});
test("under a limit an agency token does it only with the request that names the account", async () => {
  for (const id of [OLD, NEW]) { const o = at("agency", limit); await o.go(id, TAG); assert.deepEqual(did(o), [`DELETE /locations/${A}/tags/t1`], id); const b = at("agency", limit); await b.go(id, { ...TAG, locationId: B }); assert.deepEqual(did(b), [], id); }
  // What only version 4 has cannot go back: then nobody can say where the change would land.
  const only = v4.actions.find((a) => a.path === "/custom-values" && a.method === "POST")!.id, w = at("agency", limit), r = await w.go(only, { locationId: A, name: "x", value: "y", documentType: "FIELD" }); assert.deepEqual(did(w), []); assert.match(JSON.stringify(r), /GHL_ALLOWED_LOCATIONS/);
});
test("under the new name an unproven token never sends an old request that does something else: it would clear a value, or replace a list", async () => {
  const calls: [string, object][] = [["custom-values-v4__update-custom-value", { locationId: A, customValueId: "cv", name: "N" }], ["custom-fields-v4__update-custom-field", { locationId: A, id: "f", options: [{ key: "n", label: "New" }] }]];
  for (const [id, params] of calls) for (const more of [{}, limit]) { const w = at("agency", more); await w.go(id, params); assert.deepEqual(did(w).filter((x) => x.startsWith("PUT")), [], `${id}: no request of version 3`); }
  const w = at("agency", limit), r = await w.go(calls[0][0], calls[0][1]); assert.deepEqual(did(w), []); assert.match(JSON.stringify(r), /GHL_ALLOWED_LOCATIONS/);
});
test("an account outside the limit is refused, by either name", async () => {
  for (const id of [OLD, NEW]) { const w = at("ours", limit); await w.go(id, { ...TAG, locationId: B }); assert.deepEqual(did(w), [], id); }
});
test("without an account in the call: the only allowed one is meant, and the token has to be its own", async () => {
  const good = at("ours", limit); assert.equal((await good.go(NEW, { tagId: "t1" })).ok, true); assert.deepEqual(did(good), ["DELETE /contact-tags/t1"]);
  for (const token of ["agency", "other", "unclear"] as const) { const w = at(token, limit); await w.go(NEW, { tagId: "t1" }); assert.deepEqual(did(w), [`DELETE /locations/${A}/tags/t1`], `${token}: the request that names the one allowed account`); }
  const two = at("agency", { allowedLocations: [A, B] }), r = await two.go(NEW, { tagId: "t1" }); assert.deepEqual(did(two), []); assert.match(JSON.stringify(r), /does not say in which sub-account|Missing required/);
});
test("an old call that lacks a part of its old address goes nowhere", async () => {
  const w = at("ours", limit); await w.go("contacts-v3__delete-note", { id: "n1" }); assert.deepEqual(did(w), []);
});
test("an accounts file: the token of the chosen account, and the wrong token in it is found", async () => {
  const accounts = (a = "pit-a") => new AccountsRegistry({ accounts: [{ id: A, name: "Client A", token: a }, { id: B, name: "Client B", token: "pit-b" }] });
  const w = at("ours", { accounts: accounts() }); assert.equal((await w.call(NEW, { tagId: "t1" }, { locationId: B })).status, "confirmation_required");
  assert.equal((await w.call(NEW, { tagId: "t1" }, { locationId: B, confirm: true })).ok, true); assert.equal(w.acts()[0].headers.Authorization, "Bearer pit-b");
  const bad = at("other", { accounts: accounts() }); await bad.call(NEW, { tagId: "t1" }, { locationId: B }); await bad.call(NEW, { tagId: "t1" }, { locationId: B, confirm: true }); assert.deepEqual(did(bad), [`DELETE /locations/${B}/tags/t1`], "the request that names B, so HighLevel refuses a token of somebody else");
});
test("a note is changed only when it belongs to the contact that the old call names", async () => {
  const noteOf = (recordId: string) => ({ "GET /notes/n1": { body: { note: { id: "n1", relations: [{ objectKey: "contact", recordId }] } } } });
  const own = at("ours", {}, noteOf("ct1")); assert.equal((await own.go("contacts-v3__delete-note", { contactId: "ct1", id: "n1", })).ok, true); assert.deepEqual(did(own), ["DELETE /notes/n1"]);
  const alien = at("ours", {}, noteOf("ct2")), r = await alien.go("contacts-v3__delete-note", { contactId: "ct1", id: "n1" }); assert.deepEqual(did(alien), []); assert.match(r.error, /does not belong to the contact/);
  const lost = at("ours", {}, { "GET /notes/n1": { status: 500, body: {} } }); assert.match((await lost.go("contacts-v3__update-note", { contactId: "ct1", id: "n1", body: "x" })).error, /nobody knows/); assert.deepEqual(did(lost), []);
  const two = at("ours"); const q = await two.go("contacts-v3__create-note", { contactId: "ct1", body: "x", relations: [{ objectKey: "contact", recordId: "ct2" }] }); assert.deepEqual(did(two), ["POST /contacts/ct1/notes"], "two contacts: the old request, which knows the one in its address"); assert.match(q.note, /other relations/);
});
