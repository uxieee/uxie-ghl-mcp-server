// 2026-12-23: a security review reached another client's account from a server limited to one. Each case here is an attack
// that was sent before the fix (or its nearest relative), run through execute_action on the SHIPPED catalogue. A call must
// be refused before anything leaves, the check of the token included.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AccountsRegistry } from "../src/accounts.js";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import { buildSearchIndex } from "../src/search.js";
import { registerTools } from "../src/tools.js";
import type { Catalog } from "../src/types.js";

const A = "aaaaaaaaaaaaaaaaaaa1", B = "bbbbbbbbbbbbbbbbbbb2", C = "ccccccccccccccccccc3"; // A and B allowed, C a configured account outside the limit
const X = "xxxxxxxxxxxxxxxxxxx9"; // a real account of somebody else, in no file
const catalog: Catalog = applyCatalogOverrides(JSON.parse(readFileSync(new URL("../data/catalog.json", import.meta.url), "utf8")));
const file = { accounts: [A, B, C].map((id) => ({ id, name: `Client ${id[0]}`, token: `pit-${id}` })) };
const searchIndex = buildSearchIndex(catalog.actions, {}); const actionById = new Map(catalog.actions.map((a) => [a.id, a]));

type Mode = "limited" | "one token, limited" | "no limit";
type Sent = { url: string; body: any; headers: Record<string, string> };
async function call(mode: Mode, id: string, params: Record<string, unknown>, more: Record<string, unknown> = {}) {
  assert.ok(actionById.has(id), `${id} is in the catalogue`);
  const tools = new Map<string, any>(); const sent: Sent[] = [];
  registerTools({ registerTool: (n: string, _m: unknown, h: any) => tools.set(n, h) } as never, {
    catalog, searchIndex, actionById, categorySummary: "", getToken: () => "pit-test", rateLimiter: { check: () => true } as never, actionTips: {},
    ...(mode === "one token, limited" ? { allowedLocations: [A, B] } : { accounts: new AccountsRegistry(file, mode === "limited" ? [A, B] : undefined) }),
  });
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    sent.push({ url: String(url), headers: (init.headers ?? {}) as Record<string, string>, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const r = await tools.get("execute_action")({ action_id: id, params: structuredClone(params), confirm: true, locationId: A, result_offset: 0, ...more });
    return { refused: r.isError === true, error: String(r.structuredContent.error ?? ""), sent };
  } finally { globalThis.fetch = real; }
}
type Attack = [id: string, params: Record<string, unknown>, more?: Record<string, unknown>];
async function refused(attacks: Attack[], modes: Mode[] = ["limited", "one token, limited"]) {
  for (const mode of modes) for (const [id, params, more] of attacks) for (const dry_run of [false, true]) {
    const r = await call(mode, id, params, { ...more, dry_run });
    const what = `${mode}${dry_run ? ", preview" : ""}: ${id} ${JSON.stringify(params)}`;
    assert.deepEqual(r.sent, [], `sent! ${what}`);
    assert.equal(r.refused, true, `not refused: ${what}`);
    assert.doesNotMatch(r.error, /pit-/, what);
  }
}
async function runs(calls: Attack[], modes: Mode[] = ["limited", "one token, limited"]) {
  for (const mode of modes) for (const [id, params, more] of calls) {
    const r = await call(mode, id, params, more);
    assert.equal(r.refused, false, `${mode}: ${id} ${JSON.stringify(params)}: ${r.error}`);
    assert.ok(r.sent.length > 0, `${mode}: ${id} was sent`);
  }
}

const INVOICE = "invoices-v3__create-invoice", INVOICES = "invoices-v3__list-invoices", COPY = "opportunities-v3__duplicate-pipeline", MENU = "custom-menus-v3__create-custom-menu",
  CONTACT = "contacts-v3__create-contact", CONTACTS = "contacts-v3__search-contacts-advanced", USER = "users-v3__create-user", OPPS = "opportunities__search-opportunity";
const user = { companyId: "comp1", firstName: "T", lastName: "T", email: "t@example.com", role: "user", type: "account" };

const ALT: Attack[] = [
  [INVOICE, { altId: C, name: "n" }], [INVOICE, { altId: X, name: "n" }], [INVOICE, { altId: X, altType: "Location" }], [INVOICE, { altId: X, altType: ["location"] }], [INVOICE, { altId: X, altType: "company" }],
  [INVOICE, { altId: [X], altType: "location" }], [INVOICE, { altId: [A, X] }], [INVOICE, { altId: { id: X } }], [INVOICE, { "altId[]": X }], [INVOICE, { alt_id: X }],
  [INVOICES, { altId: X, limit: "1", offset: "0" }], [INVOICES, { altId: `${A},${X}`, altType: "Location", limit: "1", offset: "0" }], ["products-v3__get-product-collection-id", { collectionId: "c1", altId: X }],
  ["payments-v3__list-orders", { altId: X }], ["invoices-v3__create-invoice-from-estimate", { estimateId: "e1", markAsInvoiced: true, sendEstimateDetails: { altId: X } }],
];
test("altId: a foreign one is refused whatever stands beside it, with a limit and without one", () => refused(ALT, ["limited", "one token, limited", "no limit"]));

test("altId of a conversation message is a message id: it is sent as given, and never filled in", async () => {
  for (const id of ["conversations-v3__add-an-inbound-message", "conversations-v3__add-an-outbound-message", "conversations__add-an-inbound-message", "conversations__add-an-outbound-message"])
    for (const mode of ["limited", "no limit"] as Mode[]) {
      const given = await call(mode, id, { type: "Email", conversationId: "c1", altId: "mail-77" });
      assert.equal(given.refused, false, given.error); assert.equal(given.sent.at(-1)!.body.altId, "mail-77");
      const none = await call(mode, id, { type: "Email", conversationId: "c1" });
      assert.equal(none.refused, false, none.error); assert.ok(!("altId" in none.sent.at(-1)!.body), id); assert.ok(!("altType" in none.sent.at(-1)!.body), id);
    }
  await refused([["conversations-v3__add-an-inbound-message", { type: "Email", conversationId: "c1", altId: C }]], ["limited"]);
});

test("a single foreign location id beside the chosen account is refused without a limit too", () => refused([[OPPS, { location_id: X }], [COPY, { pipelineId: "p", name: "n", locationId: X, locationIds: [B] }]], ["limited", "one token, limited", "no limit"]));

test("`locations`: as text, as a list, as objects", () => refused([
  [MENU, { title: "t", locations: X }], [MENU, { title: "t", locations: `${A},${X}` }], [MENU, { title: "t", locations: [A, X] }], [MENU, { title: "t", locations: [{ id: X }] }],
  [MENU, { title: "t", locations: { 0: X } }], [MENU, { title: "t", locations: JSON.stringify([X]) }], [MENU, { title: "t", "locations[]": X }], [MENU, { title: "t", Locations: [X] }],
]));

test("all accounts at once, however true is written", () => refused([true, "true", "TRUE", 1, "1", "yes", [true], { v: true }].map((v): Attack => [MENU, { title: "t", locations: [A], showToAllLocations: v }])
  .concat([[MENU, { title: "t", locations: [A], show_to_all_locations: true }], [MENU, { title: "t", locations: [A], "showToAllLocations[]": "true" }]])));

test("location keys in every spelling", () => refused(["locationIds", "locationIds[]", "locationIds[0]", "locationIds.0", "location_ids", "location-ids", "LocationIDs", "LOCATIONIDS", "locationId ", "subAccountIds", "sub_account_id",
  "targetLocationIds", "share_location_id", "providerLocationId", "filters[location_id]", "location\u200bIds", "locationsIds"].map((k): Attack => [CONTACT, { firstName: "T", [k]: k.endsWith("s") ? [X] : X }])));

test("a location key with a shape nobody documented is refused, not read around", () => refused([
  [COPY, { pipelineId: "p", name: "n", locationIds: { 0: X } }], [COPY, { pipelineId: "p", name: "n", locationIds: { [X]: true } }], [COPY, { pipelineId: "p", name: "n", locationIds: [{ id: X }] }], [COPY, { pipelineId: "p", name: "n", locationIds: [[X]] }],
  [COPY, { pipelineId: "p", name: "n", locationIds: true }], [COPY, { pipelineId: "p", name: "n", locationIds: 12345 }], [COPY, { pipelineId: "p", name: "n", locationIds: "*" }], [COPY, { pipelineId: "p", name: "n", locationIds: ["all"] }],
  [USER, { ...user, locationIds: [A], twilioPhone: { [X]: "+15550100" } }], [USER, { ...user, locationIds: [A], twilioPhone: JSON.stringify({ [X]: "+15550100" }) }], [USER, { ...user, locationIds: [A], twilioPhone: [X] }],
]));

test("JSON text and written-out ids inside another key", () => refused([
  [CONTACT, { firstName: "T", data: JSON.stringify({ locationIds: [X] }) }], [CONTACT, { firstName: "T", data: JSON.stringify(JSON.stringify({ locationId: X })) }], [CONTACT, { firstName: "T", data: ` [{"a":{"location_id":"${X}"}}]` }],
  [CONTACT, { firstName: "T", data: `x={"locationIds":["${X}"]}` }], [CONTACT, { firstName: "T", data: `locationId=${X}&a=1` }], [CONTACT, { firstName: "T", data: `{"location\\u0049d":"${X}"}` }],
  [CONTACT, { firstName: "T", a: { b: [{ c: JSON.stringify({ altId: X, altType: "location" }) }] } }],
]));

test("a filter that names another account in its value", () => refused([
  [CONTACTS, { filters: [{ field: "location_id", operator: "eq", value: X }] }], [CONTACTS, { filters: [{ field: "locationId", operator: "in", value: [A, X] }] }], [CONTACTS, { filters: [{ group: "OR", filters: [{ field: "location_id", operator: "eq", value: X }] }] }],
  [CONTACTS, { filters: [{ property: "locationId", op: "eq", values: [X] }] }], [CONTACTS, { filters: [{ field: "location_id", operator: "range", value: { gte: X } }] }], [CONTACTS, { filters: [["location_id", "eq", X]] }],
  [CONTACTS, { filters: JSON.stringify([{ field: "location_id", operator: "eq", value: X }]) }], [CONTACTS, { filters: [{ key: "location.id", operator: "eq", value: X }] }],
  [CONTACTS, { filters: [{ field: "contact.locationId", operator: "eq", value: X }] }], [CONTACTS, { filters: [{ k: "locationId", v: X }] }], [CONTACTS, { filters: { $or: [{ locationId: { $in: [X] } }] } }],
  [CONTACTS, { query: `locationId eq '${X}'` }], [CONTACTS, { query: `location_id in ("${A}", "${X}")` }],
]));

test("a user of the whole agency, or of no named account", () => refused([
  [USER, { ...user, type: "agency", locationIds: [A] }], [USER, { ...user, type: "Agency", locationIds: [A] }], [USER, { ...user, type: ["agency"], locationIds: [A] }], [USER, { ...user, type: " AGENCY ", locationIds: [A] }],
  [USER, { ...user, "type[]": "agency", locationIds: [A] }], [USER, { ...user }], [USER, { ...user, locationIds: [] }], [USER, { ...user, companyId: undefined, locationIds: null }], [USER, { ...user, locationIds: [A, X] }],
  ["oauth-v3__get-access-token", { client_id: "i", client_secret: "s", grant_type: "refresh_token", user_type: "Company" }],
]));

test("a call on the whole company that names no allowed account", () => refused([
  ["locations-v3__search-locations", { companyId: "comp1" }], ["locations-v3__search-locations", {}], ["companies-v3__get-company", { companyId: "comp1" }], ["saas-v3__get-saas-locations", { companyId: "comp1" }], ["saas-v3__list-agency-wallet-transactions", { companyId: "comp1" }],
  ["saas-v3__bulk-disable-saas", { companyId: "comp1" }], ["saas-v3__bulk-enable-saas", { companyId: "comp1", locationIds: [X] }], ["snapshots-v3__get-custom-snapshots", { companyId: "comp1" }], ["locations-v3__create-location", { companyId: "comp1", name: "n" }],
  [CONTACT, { firstName: "T", locationId: undefined, companyId: "comp1", locationIds: [X] }], ["wallet-v3__get-company-usage-summary", {}], ["users-v3__filter-users-by-email", { companyId: "comp1", emails: ["t@example.com"] }], [MENU, { title: "t", showOnLocation: true }],
  ["snapshots-v3__create-snapshot-share-link", { snapshot_id: "s", share_type: "link", companyId: "comp1" }],
  // an allowed id in a field HighLevel does not read there proves nothing
  ["locations-v3__search-locations", { companyId: "comp1", locationId: A }], ["saas-v3__list-agency-wallet-transactions", { companyId: "comp1", locationId: A }], ["companies-v3__get-company", { companyId: "comp1", locationIds: [A] }],
]));

test("a value nested deeper than anything real is refused, not skipped", () => {
  let deep: unknown = { locationIds: [X] };
  for (let i = 0; i < 40; i++) deep = { a: deep };
  return refused([[CONTACT, { firstName: "T", deep }]]);
});

test("a server with one token and a limit refuses a chosen account outside it", async () => {
  for (const locationId of [C, X]) { const r = await call("one token, limited", CONTACT, { firstName: "T" }, { locationId }); assert.equal(r.refused, true); assert.deepEqual(r.sent, []); }
});

test("a person or a menu of the agency, addressed by id: the call cannot show whose it is", () => refused([
  ["users-v3__delete-user", { userId: "u1" }], ["users__delete-user", { userId: "u1" }], ["users-v3__get-user", { userId: "u1" }], ["users-v3__update-user", { userId: "u1", role: "admin" }], ["users-v3__update-user", { userId: "u1", locationIds: [A], role: "admin" }],
  ["custom-menus-v3__update-custom-menu", { customMenuId: "m1", title: "t", locations: [A] }], ["custom-menus-v3__delete-custom-menu", { customMenuId: "m1" }],
]));

test("second net: a configured account outside the limit, anywhere in the call", () => refused([
  ["contacts-v3__get-contact", { contactId: C }], ["conversations-v3__search-conversation", { query: `x ${C}` }], [CONTACT, { firstName: "T", data: `{"note":"\\u0063${C.slice(1)}"}` }], ["agent-studio-v3__publish-managed-agent", { managedAgentId: "m1", "Idempotency-Key": C }], [CONTACT, { firstName: C }], [CONTACT, { firstName: C.toUpperCase() }],
  [CONTACT, { firstName: "T", map: { [C]: 1 } }], [CONTACT, { firstName: "T", deep: [[{ x: [`https://x.test/${C}/y`] }]] }], [CONTACT, { firstName: "T", serviceLocationId: C }], ["ad-publishing-v3__google-get-keyword-ideas", { locations: [C] }],
], ["limited"]));

test("a path value that climbs out of its place is refused with and without a limit", () => refused([["contacts-v3__get-contact", { contactId: ".." }], ["contacts-v3__add-tags", { contactId: "..", tags: ["t"] }], ["contacts-v3__get-contact", { contactId: "." }]], ["limited", "one token, limited", "no limit"]));

test("the calls a limited folder needs still run", async () => {
  await runs([
    [CONTACT, { firstName: "T", locationId: A }], [CONTACTS, { locationId: A, page: 1, pageLimit: 1, filters: [{ field: "location_id", operator: "eq", value: A }, { field: "tags", operator: "contains", value: "x" }] }],
    ["contacts-v3__get-contact", { contactId: "abcdefghij1234567890" }], ["contacts-v3__update-contact", { contactId: "abcdefghij1234567890", customFields: [{ id: "abcdefghij1234567891", field_value: "locations" }] }],
    [INVOICE, { altId: A, altType: "location", name: "n" }], [COPY, { pipelineId: "p", name: "n", locationIds: [B] }], [COPY, { pipelineId: "p", name: "n", locationIds: `${A}, ${B}` }], [COPY, { pipelineId: "p", name: "n", "locationIds[]": [B] }],
    [USER, { ...user, locationIds: [A] }], [MENU, { title: "t", showOnLocation: true, showToAllLocations: false, locations: [A] }], [OPPS, { location_id: A }],
    ["calendars-v3__create-service-booking", { locationId: A, serviceLocationId: "abcdefghij1234567892" }], ["calendars-v3__create-appointment", { locationId: A, calendarId: "c", contactId: "k", startTime: "t", meetingLocationId: "custom_0", toNotify: false }],
    ["ad-publishing-v3__google-get-keyword-ideas", { locationId: A, locations: ["1014044"] }], ["social-planner-v3__create-comment", { platform: "threads", locationId: A, postId: "p", content: "c", threadLocationId: "123456" }],
    ["events-management-v3__create-event", { locationId: A, name: "n", location: { type: "VENUE", address: "1 Street" } }], ["saas-v3__bulk-disable-saas", { companyId: "comp1", locationIds: [B] }], ["users-v3__search-users", { companyId: "comp1", locationId: A }],
    ["custom-menus-v3__get-custom-menus", { locationId: A }], ["objects-v3__create-object-record", { schemaKey: "custom_objects.firms", locationId: A, properties: { type: "Agency", locations: ["north", "south"] } }],
  ]);
  await runs([[INVOICE, { name: "n" }], [INVOICES, { limit: "1", offset: "0" }]], ["limited", "no limit"]);
  await runs([[COPY, { pipelineId: "p", name: "n", locationIds: [C, X] }], [USER, { ...user, type: "agency" }], ["users-v3__delete-user", { userId: "u1" }], ["locations-v3__search-locations", { companyId: "comp1" }]], ["no limit"]);
});
