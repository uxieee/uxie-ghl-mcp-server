// Version 4 behind the rules of the server (src/v4.ts), over the whole table and in the traps of the migration guide.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeV4, slotKey, strangeAreas, v3Areas, V3_BY_DEFAULT, v3Wishes } from "../src/v4.js";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import { inferCallRisk, needsOwnYes } from "../src/risk.js";
import { executeAction, previewActionRequest } from "../src/executor.js";
import { classNew } from "../scripts/build-v4.js";
import { buildSearchIndex, searchActions } from "../src/search.js";
import type { Catalog, CatalogAction } from "../src/types.js";

const read = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8")) as Catalog;
const old = applyCatalogOverrides(read("catalog.json")), v4 = read("catalog-v4.json"), V = makeV4(old, v4), byId = new Map(old.actions.map((a) => [a.id, a]));
const act = (id: string) => byId.get(id) ?? assert.fail(id);
const out = (id: string, params: Record<string, unknown>) => { const w = V.wire(act(id), params); assert.ok(w && w.refuse === undefined, w?.refuse); return { slot: `${w.action.method} ${w.action.path}`, params: w.params, request: previewActionRequest(w.action, w.params) }; };
const no = (id: string, params: Record<string, unknown>) => { const w = V.wire(act(id), params); assert.ok(w && w.refuse !== undefined, "it was let through"); return w.refuse; };
const sample = (a: CatalogAction) => Object.fromEntries([...a.parameters.map((p) => [p.name, p.enum?.[0] ?? (/^(number|integer)$/.test(p.type) ? 1 : p.type === "boolean" ? true : "x1")] as const),
  ...Object.entries((a.requestBody?.schema?.properties ?? {}) as Record<string, { type?: string; enum?: unknown[] }>).map(([n, s]) => [n, s.enum?.[0] ?? (s.type === "array" ? [] : s.type === "object" ? {} : /^(number|integer)$/.test(s.type ?? "") ? 1 : s.type === "boolean" ? false : "x1")] as const)]);

test("each version 4 command is version 4, and has its rule or is new and has a class of its own", () => {
  assert.ok(v4.actions.length >= 909);
  // Field Services came into version 4 whole, on 31 December 2026: 83 commands, and version 3 has none of them.
  const field = v4.actions.filter((a) => a.category === "field-services-v4"); assert.equal(field.length, 83); assert.ok(field.every((a) => !V.ruleOf(a.id) && a.was?.length === 0));
  const alone = v4.actions.filter((a) => !V.ruleOf(a.id) && a.category !== "field-services-v4").map((a) => a.id).sort();
  assert.deepEqual(alone, ["knowledge-base-v4__create-knowledge-base-rich-text", "knowledge-base-v4__delete-knowledge-base-rich-text", "knowledge-base-v4__get-knowledge-base-rich-text", "knowledge-base-v4__list-knowledge-base-rich-texts", "knowledge-base-v4__update-knowledge-base-rich-text", "opportunities-v4__get-forecast-column", "reputation-v4__create-review-reply", "reputation-v4__create-review-request",
    "reputation-v4__get-review-request", "reputation-v4__get-review-summary", "reputation-v4__list-review-request-senders", "reputation-v4__list-review-requests", "ticketing-v4__add-ticket-note", "ticketing-v4__get-ticket-activity", "ticketing-v4__get-ticket-sla", "ticketing-v4__list-ticket-notes",
    "ticketing-v4__reply-to-ticket", "ticketing-v4__search-tickets"].sort());
  for (const a of v4.actions) {
    assert.equal(a.versionHeader, "v4", a.id);
    if (!V.ruleOf(a.id) && a.method !== "GET") { assert.ok(a.classed && !a.unclassed, `${a.id}: read it, and name it in data/classed-writes-v4.json`); assert.equal(inferCallRisk(a, {}, old.actions).requiresConfirmation, a.classed.confirm, a.id); if (a.classed.class !== "read" && a.classed.class !== "write") assert.equal(a.classed.confirm, true, a.id); }
  }
  for (const id of ["reputation-v4__create-review-request", "reputation-v4__create-review-reply", "knowledge-base-v4__delete-knowledge-base-rich-text", "ticketing-v4__reply-to-ticket", "field-services-v4__delete-field-services-job", "field-services-v4__create-field-services-visit", "field-services-v4__create-field-service-staff"]) assert.equal(needsOwnYes(V.get(id)!, {}, inferCallRisk(V.get(id)!, {}, old.actions), old.actions), true, `${id}: one yes, one call`);
  assert.throws(() => classNew([{ ...V.get("reputation-v4__create-review-reply")!, was: [] }], old.actions, {}), /nobody has read/);
});

test("a command that only version 4 has is offered in a service that waits by our own default, and never against the wish of a user", () => {
  const id = "ticketing-v4__search-tickets", own = V.get(id) ?? v4.actions.find((a) => a.id === id)!;
  assert.equal(makeV4(old, v4, V3_BY_DEFAULT).isOff(own), false);
  assert.equal(makeV4(old, v4, ["all"]).isOff(own), true);
  for (const wish of ["+ticketing", "ticketing", "contacts, ticketing"]) assert.equal(makeV4(old, v4, v3Areas(wish, V3_BY_DEFAULT), v3Wishes(wish)).isOff(own), true, `the user wrote ${wish}`);
  for (const other of [undefined, "+contacts", "-notes", "-ticketing"]) assert.equal(makeV4(old, v4, v3Areas(other, V3_BY_DEFAULT), v3Wishes(other)).isOff(own), false, `${other}`);
  const kb = v4.actions.find((a) => a.id === "knowledge-base-v4__get-knowledge-base-rich-text")!;
  assert.equal(makeV4(old, v4, [...V3_BY_DEFAULT, "knowledge-base"]).isOff(kb), true, "the user keeps this service on version 3");
  // HighLevel says that version 4 is not open for this service: from then on it is not offered.
  const later = makeV4(old, v4, V3_BY_DEFAULT); assert.equal(later.notOpen(own, { status: 400, data: "API version v4 is documented but not available yet. Use Version: v3 until it ships." } as never), true); assert.equal(later.isOff(own), true);
});

test("a relation keeps its old field names, although HighLevel calls both of them id now", () => {
  const on = makeV4(old, v4, V3_BY_DEFAULT);
  for (const [name, field] of [["delete-relation", "relationId"], ["get-relations-by-record-id", "recordId"]]) {
    for (const from of ["associations-v3", "associations"]) {
      const wire = on.wire(old.actions.find((a) => a.id === `${from}__${name}`)!, { [field]: "r1", locationId: "L" });
      assert.ok(wire && !("refuse" in wire), `${from}__${name}`); assert.equal(wire.action.id, `associations-v4__${name}`); assert.equal(wire.params.id, "r1"); assert.equal(wire.params[field], undefined);
    }
    for (const given of [{ [field]: "r1" }, { id: "r1" }]) assert.equal(on.asRule(`associations-v4__${name}`, given)?.params[field], "r1");
  }
});

test("the four ticket commands that HighLevel renamed still answer to their old names", () => {
  for (const x of ["create", "get", "update", "delete"]) {
    const before = `ticketing-v4__${x}-ticket`, now = `ticketing-v4__help-desk-${x}-ticket`;
    assert.equal(V.get(before)?.id, now); assert.equal(V.ruleOf(before)?.id, `ticketing-v3__${x}-ticket`); assert.deepEqual(V.asRule(before, { ticketId: "t" }), V.asRule(now, { ticketId: "t" }));
  }
});

test("the answers of a checklist go out as one JSON list, with one answer and with two", async () => {
  const save = V.get("field-services-v4__save-field-services-checklist-submission")!; assert.equal(save.requestBody?.contentType, "application/json");
  const before = globalThis.fetch;
  for (const answers of [[{ questionId: "q1", answer: "yes" }], [{ questionId: "q1", answer: "yes" }, { questionId: "q2", answer: null }]]) {
    let body: unknown, type = ""; globalThis.fetch = (async (_u: unknown, init?: RequestInit) => { body = init?.body; type = new Headers(init?.headers).get("content-type") ?? ""; return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); }) as typeof fetch;
    try { await executeAction(save, { id: "s1", answers }, "pit-test-token"); } finally { globalThis.fetch = before; }
    assert.deepEqual(JSON.parse(String(body)).answers, answers); assert.match(type, /application\/json/);
  }
});

test("a new checklist and a new category of Field Services ask first: both are active at once", () => {
  for (const id of ["create-field-services-checklist", "create-field-services-category"]) assert.equal(inferCallRisk(V.get(`field-services-v4__${id}`)!, {}, old.actions).requiresConfirmation, true, id);
});

test("commands that need the big plan stand lower, unless the question speaks of their world", () => {
  const all = [...old.actions, ...v4.actions.filter((a) => !V.ruleOf(a.id))], index = buildSearchIndex(all, {}), first = (q: string) => searchActions(index, all, q, 1)[0].category;
  for (const q of ["create a service", "delete a service", "staff availability", "convert an estimate to an invoice", "reply to a customer"]) assert.doesNotMatch(first(q), /^(field-services|ticketing)/, q);
  for (const [q, want] of [["schedule a technician visit", "field-services-v4"], ["create a job", "field-services-v4"], ["reply to a support ticket", "ticketing-v4"], ["search tickets", "ticketing-v4"]]) assert.equal(first(q), want, q);
});

test("the package holds every file that the server reads at its start", () => {
  const source = readFileSync(new URL("../src/stdio.ts", import.meta.url), "utf8"), files: string[] = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).files;
  const read = [...source.matchAll(/"data", "([^"]+)"/g)].map((m) => `data/${m[1]}`); assert.deepEqual([...new Set(read)].sort(), ["data/catalog-v4.json", "data/catalog.json"]);
  for (const f of read) assert.ok(files.includes(f), `${f} is not in "files" of package.json: the installed server would stop at its start`);
});

test("NO VERSION 4 WRITE IS WEAKER: under its new name each one gets the class, the question and the yes of the command whose job it does", () => {
  let writes = 0;
  for (const a of v4.actions) {
    if (a.method === "GET") continue;
    writes += 1;
    const given = sample(a), judged = V.asRule(a.id, given)!;
    const mine = inferCallRisk(judged.action, judged.params, old.actions);
    for (const s of a.was ?? []) for (const twin of old.actions.filter((o) => slotKey(o.method, o.path) === slotKey(s.method, s.path))) {
      const other = inferCallRisk(twin, judged.params, old.actions);
      if (other.requiresConfirmation) assert.equal(mine.requiresConfirmation, true, `${a.id} is weaker than ${twin.id}`);
      if (other.requiresConfirmation && needsOwnYes(twin, judged.params, other, old.actions)) assert.equal(needsOwnYes(judged.action, judged.params, mine, old.actions), true, `${a.id}: one yes covers more than for ${twin.id}`);
      for (const kind of other.kinds) if (kind !== "read") assert.ok(mine.kinds.includes(kind) || mine.requiresConfirmation, `${a.id} lacks ${kind} of ${twin.id}`);
    }
  }
  assert.ok(writes > 500, String(writes));
});

test("both names give the same request: what a version 4 call says is what goes out", () => {
  for (const a of v4.actions) {
    const given = sample(a), judged = V.asRule(a.id, given)!;
    if (judged.action === a) continue;
    const w = V.wire(judged.action, judged.params);
    assert.ok(w && w.refuse === undefined, `${a.id}: ${w?.refuse}`);
    assert.equal(w.action.id, a.id);
    const { locationId: _a, altId: _b, altType: _c, ...want } = given, { locationId: _d, altId: _e, altType: _f, ...got } = w.params;
    for (const [k, v] of Object.entries(want)) assert.deepEqual(got[k], v, `${a.id} ${k}`);
  }
});

test("a command without a successor, and a service that is kept on version 3, stay as they are", () => {
  assert.equal(V.wire(act("emails-v3__create-email-template"), { locationId: "L" }), null);
  const kept = makeV4(old, v4, ["contacts"]);
  assert.equal(kept.wire(act("contacts-v3__add-tags"), { contactId: "C", tags: ["a"] }), null);
  assert.ok(kept.wire(act("contacts-v3__create-note"), { contactId: "C", body: "b" }) === null);
  assert.ok(kept.wire(act("calendars-v3__get-calendar"), { calendarId: "C" }));
  assert.equal(makeV4(old, v4, ["all"]).wire(act("calendars-v3__get-calendar"), { calendarId: "C" }), null);
});

test("contacts: PATCH, tags by POST, fieldValue, and no field is lost in silence", () => {
  for (const id of ["contacts-v3__update-contact", "contacts__update-contact"]) {
    const r = out(id, { contactId: "C1", city: "Austin", customFields: [{ id: "F", field_value: "Gold" }], locationId: "L" });
    assert.equal(r.slot, "PATCH /contacts/{contactId}"); assert.deepEqual(r.request.body, { city: "Austin", customFields: [{ id: "F", fieldValue: "Gold" }] });
  }
  assert.match(no("contacts-v3__update-contact", { contactId: "C1", gender: "female" }), /custom field/);
  assert.match(no("contacts-v3__create-contact", { firstName: "A", phone: "" }), /empty phone/);
  assert.match(no("contacts-v3__update-contact", { contactId: "C", customFields: [{ id: "F", field_value: "a", fieldValue: "b" }] }), /two different values/);
  const t = out("contacts-v3__remove-tags", { contactId: "C1", tags: ["a"] }); assert.equal(t.slot, "POST /contacts/{contactId}/tags/remove"); assert.deepEqual(t.request.body, { tags: ["a"] });
  for (const type of ["add", "remove"]) { const b = out("contacts-v3__create-association", { type, contacts: ["C"], tags: ["a"] }); assert.equal(b.slot, "POST /contacts/bulk/tags"); assert.equal(b.request.body.operation, type.toUpperCase()); assert.equal(b.request.body.type, undefined); }
  assert.match(no("contacts-v3__create-association", { type: "replace", contacts: [], tags: [] }), /add/);
});

test("notes move to an address of their own, with the record inside", () => {
  assert.deepEqual(out("contacts-v3__create-note", { contactId: "C1", body: "Hi" }).request.body, { body: "Hi", relations: [{ objectKey: "contact", recordId: "C1" }] });
  const all = out("contacts-v3__get-all-notes", { contactId: "C1" }); assert.equal(all.slot, "POST /notes/search"); assert.deepEqual(all.request.body, { limit: 100, count: true, relations: [{ objectKey: "contact", recordId: "C1" }] });
  assert.equal(out("contacts-v3__get-note", { contactId: "C1", id: "N1" }).request.path, "/notes/N1");
  assert.deepEqual(out("calendars-v3__update-appointment-note", { appointmentId: "A1", noteId: "N1", body: "x" }).request.body, { body: "x" });
  assert.match(no("contacts-v3__update-note", { contactId: "C1", id: "N1", body: "x", userId: "U" }), /who wrote/);
});

test("custom fields, values and tags: no account in the request, and all rows are asked for", () => {
  const f = out("locations-v3__create-custom-field", { locationId: "L", name: "Plan für Ärzte", dataType: "RADIO", model: "contact", options: ["Gold", "Silver"] });
  assert.equal(f.request.path, "/custom-fields/"); assert.deepEqual(f.request.body, { name: "Plan für Ärzte", dataType: "RADIO", objectKey: "contact", fieldKey: "plan_fur_arzte", options: [{ label: "Gold" }, { label: "Silver" }] });
  const file = out("locations-v3__create-custom-field", { locationId: "L", name: "Contract", dataType: "FILE_UPLOAD", model: "contact", acceptedFormat: [".pdf"], maxNumberOfFiles: 2 });
  assert.deepEqual(file.request.body, { name: "Contract", dataType: "FILE_UPLOAD", objectKey: "contact", fieldKey: "contract", acceptedFormats: [".pdf"], maxFileLimit: 2 });
  assert.deepEqual(out("locations-v3__get-custom-fields", { locationId: "L" }).request.query, { limit: "1000", documentType: "FIELD", includeStandards: "false", objectKey: "all" });
  assert.deepEqual(out("locations-v3__get-custom-fields", { locationId: "L", model: "contact" }).request.query, { limit: "1000", documentType: "FIELD", includeStandards: "false", objectKey: "contact" });
  assert.deepEqual(out("locations-v3__get-location-tags", { locationId: "L" }).request.query, { limit: "100" });
  assert.deepEqual(out("custom-fields-v3__create-custom-field-folder", { locationId: "L", objectKey: "custom_objects.pet", name: "Pet" }).request.body, { objectKey: "custom_objects.pet", name: "Pet", documentType: "FOLDER" });
});

test("a knowledge base has to be named, a query name of the old kind moves, and a field that nobody knows goes on", () => {
  assert.match(no("knowledge-base-v3__delete", { id: "F1" }), /knowledgeBaseId/);
  assert.equal(out("knowledge-base-v3__delete", { id: "F1", knowledgeBaseId: "K1" }).request.path, "/knowledge-bases/K1/faqs/F1");
  assert.deepEqual(out("opportunities__search-opportunity", { location_id: "L", pipeline_id: "P", contact_id: "C" }).request.query, { pipelineId: "P", contactId: "C" });
  assert.equal(out("contacts-v3__create-contact", { firstName: "A", someNewField: 1 }).request.body.someNewField, 1);
});

test("the setting: a plain list takes the place of the default, a sign changes the default, and nothing is lost by the advice of the server", () => {
  const all = ["notes", "wallet", "forms"];
  assert.deepEqual(v3Areas(undefined, all), all); assert.deepEqual(v3Areas("", all), []); assert.deepEqual(v3Areas("contacts", all), ["contacts"]); assert.deepEqual(v3Areas("all", all), ["all"]);
  assert.deepEqual(v3Areas("+contacts", all), [...all, "contacts"]); assert.deepEqual(v3Areas("-forms", all), ["notes", "wallet"]); assert.deepEqual(v3Areas(" + contacts , -forms ,notes", all), ["notes", "wallet", "contacts"]); assert.deepEqual(v3Areas("+all", all), [...all, "all"]); assert.deepEqual(v3Areas("-nothing", all), all); assert.deepEqual(v3Areas("-Forms,+Blogs", all), ["notes", "wallet", "blogs"]); assert.deepEqual(v3Areas("-locations", ["locations-v4", "users"]), ["users"]);
  assert.deepEqual(strangeAreas("-typo, +Contacts,forms,-social-media-posting,all,-locations-v4", [old, v4]), ["typo"]); assert.deepEqual(strangeAreas(undefined, [old, v4]), []);
  // The advice after a refused write: with it a note stays on version 3, and so does the service that was refused.
  const now = makeV4(old, v4, v3Areas("+locations", V3_BY_DEFAULT)); for (const id of ["contacts-v3__create-note", "locations-v3__create-tag", "funnels-v3__create-redirect"]) if (old.actions.some((a) => a.id === id)) assert.equal(now.targetOf(act(id)), null, id); assert.ok(now.targetOf(act("contacts-v3__get-contact")));
});

test("only a service with a live proof of a change moves by itself", () => {
  const mine = makeV4(old, v4, V3_BY_DEFAULT), moved = new Set(old.actions.filter((a) => a.method !== "GET").map((a) => mine.targetOf(a)).filter((x) => x !== null).map((x) => x!.category.replace(/-v\d+$/, "")));
  assert.deepEqual([...moved].sort(), ["affiliate-manager", "agent-studio", "associations", "blogs", "brand-boards", "businesses", "calendars", "chat-widget", "clientportal-ai", "contact-tags", "contacts", "conversation-ai", "conversations", "countdown-timer", "custom-fields", "custom-values", "events-management", "forms", "invoices", "knowledge-base", "links", "medias", "objects", "opportunities", "payments", "performance-ai", "products", "proposals", "store", "voice-ai", "workflows"]);
});

test("by itself the server sends version 4, and the services of the list stay on version 3", () => {
  const mine = makeV4(old, v4, V3_BY_DEFAULT), families = new Set(v4.actions.map((a) => a.category.replace(/-v\d+$/, "")));
  for (const name of V3_BY_DEFAULT) assert.ok(families.has(name.replace(/-v4$/, "")) || name === "tasks", `${name} is no service of version 4`);
  for (const id of ["contacts-v3__get-contact", "calendars-v3__get-calendar", "opportunities-v3__get-opportunity"]) assert.ok(mine.targetOf(act(id)), id);
  // A note stands below its contact in version 3, and is a service of its own in version 4. Both wait for HighLevel's new permissions, and the setting moves them.
  for (const id of ["contacts-v3__get-all-notes", "contacts-v3__create-note", "locations-v3__create-recurring-task"]) assert.equal(mine.targetOf(act(id)), null, id);
  const both = makeV4(old, v4, v3Areas("-notes", V3_BY_DEFAULT)); for (const id of ["contacts-v3__get-all-notes", "contacts-v3__create-note"]) assert.ok(both.targetOf(act(id)), id);
  // The record of the sub-account stays, and the tags and custom fields, whose old addresses stand below it, move.
  for (const id of ["locations-v3__put-location", "locations-v3__get-location"]) if (old.actions.some((a) => a.id === id)) assert.equal(mine.targetOf(act(id)), null, id); for (const id of ["locations-v3__create-tag", "locations-v3__delete-custom-field"]) assert.ok(mine.targetOf(act(id)), id);
  for (const a of old.actions) { const to = mine.targetOf(a); assert.ok(!to || !V3_BY_DEFAULT.some((x) => [to.category, to.category.replace(/-v\d+$/, "")].includes(x)), a.id); }
});
