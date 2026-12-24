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
type Sent = { method: string; url: string; body: any; headers: Record<string, string> };
let clock = Date.now();
async function call(mode: Mode, id: string, params: Record<string, unknown>, more: Record<string, unknown> = {}, answer: (url: URL) => unknown = () => ({}), allowed = [A, B]) {
  assert.ok(actionById.has(id), `${id} is in the catalogue`);
  const tools = new Map<string, any>(); const sent: Sent[] = [];
  registerTools({ registerTool: (n: string, _m: unknown, h: any) => tools.set(n, h) } as never, {
    catalog, searchIndex, actionById, categorySummary: "", getToken: () => "pit-test", rateLimiter: { check: () => true } as never, actionTips: {}, now: () => (clock += 6_000), // time to read the question
    ...(mode === "one token, limited" ? { allowedLocations: allowed } : { accounts: new AccountsRegistry(file, mode === "limited" ? allowed : undefined) }),
  });
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    sent.push({ method: init.method ?? "GET", url: String(url), headers: (init.headers ?? {}) as Record<string, string>, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    // The server's own read (token-account.ts): these tokens are for one account.
    if (/\/locations\/search\?limit=2$/.test(String(url))) return new Response("{}", { status: 403 });
    const body = answer(new URL(String(url)));
    return new Response(JSON.stringify(body ?? { message: "no" }), { status: body == null ? 404 : 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    // confirm=true counts after the question was shown (sends.ts), so a call that asks is made twice.
    const once = () => tools.get("execute_action")({ action_id: id, params: structuredClone(params), confirm: true, locationId: A, result_offset: 0, ...more });
    let r = await once();
    if (r.structuredContent.status === "confirmation_required" && more.confirm !== false) r = await once();
    return { refused: r.isError === true, error: String(r.structuredContent.error ?? ""), status: r.structuredContent.status, sent };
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
const menu = { title: "t", url: "https://x.test", icon: { name: "x" }, showOnCompany: false, showOnLocation: true, showToAllLocations: false, openMode: "iframe", userRole: "all" };
const SHARE = "snapshots-v3__create-snapshot-share-link", share = { snapshot_id: "s", companyId: "comp1", share_type: "location_link" };
const user = { companyId: "comp1", firstName: "T", lastName: "T", email: "t@example.com", role: "user", type: "account" };

const ALT: Attack[] = [
  [INVOICE, { altId: C, name: "n" }], [INVOICE, { altId: X, name: "n" }], [INVOICE, { altId: X, altType: "Location" }], [INVOICE, { altId: X, altType: ["location"] }], [INVOICE, { altId: X, altType: "company" }],
  [INVOICE, { altId: [X], altType: "location" }], [INVOICE, { altId: [A, X] }], [INVOICE, { altId: { id: X } }], [INVOICE, { "altId[]": X }], [INVOICE, { alt_id: X }],
  [INVOICES, { altId: X, limit: "1", offset: "0" }], [INVOICES, { altId: `${A},${X}`, altType: "Location", limit: "1", offset: "0" }], ["products-v3__get-product-collection-id", { collectionId: "c1", altId: X }],
  ["payments-v3__list-orders", { altId: X }], ["invoices-v3__create-invoice-from-estimate", { estimateId: "e1", markAsInvoiced: true, sendEstimateDetails: { altId: X } }],
];
test("altId: a foreign one is refused under a limit, whatever stands beside it", () => refused(ALT));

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

test("a single foreign location id beside the chosen account is refused under a limit", () => refused([[OPPS, { location_id: X }], [COPY, { pipelineId: "p", name: "n", locationId: X, locationIds: [B] }]]));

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
  [CONTACTS, { filters: [{ field: "locations", operator: "eq", value: X }] }], [CONTACTS, { filters: [["location", "eq", X]] }], [CONTACTS, { "filters[locations]": X }], [CONTACT, { firstName: "T", note: `Use locations: ${X} please` }], [CONTACT, { firstName: "T", url: `https://x.test/%3Flocation%3D${X}` }],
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

test("a deep value is read, and one nested deeper than anything real is refused, not skipped", async () => {
  const nest = (n: number, v: unknown) => { for (let i = 0; i < n; i++) v = i % 2 ? [v] : { a: v }; return v; };
  await refused([[CONTACT, { firstName: "T", deep: nest(60, { locationIds: [X] }) }], [CONTACT, { firstName: "T", deep: nest(150, "x") }]]);
  await runs([["emails-v3__create-email-template", { locationId: A, name: "n", editorContent: nest(60, { text: "x" }) }]]);
});

test("a large text is read in good time", async () => {
  const t0 = Date.now();
  await runs([[CONTACT, { firstName: "T", locationId: A, note: `location${" ".repeat(200)}`.repeat(3000) }]], ["limited"]);
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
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

test("a path value that climbs out of its place is refused under a limit", () => refused([["contacts-v3__get-contact", { contactId: ".." }], ["contacts-v3__add-tags", { contactId: "..", tags: ["t"] }], ["contacts-v3__get-contact", { contactId: "." }]]));

test("the calls a limited folder needs still run", async () => {
  await runs([
    [CONTACT, { firstName: "T", locationId: A }], [CONTACTS, { locationId: A, page: 1, pageLimit: 1, filters: [{ field: "location_id", operator: "eq", value: A }, { field: "tags", operator: "contains", value: "x" }] }],
    ["contacts-v3__get-contact", { contactId: "abcdefghij1234567890" }], ["contacts-v3__update-contact", { contactId: "abcdefghij1234567890", customFields: [{ id: "abcdefghij1234567891", field_value: "locations" }] }],
    [INVOICE, { altId: A, altType: "location", name: "n" }], [COPY, { pipelineId: "p", name: "n", locationIds: [B] }], 
    [USER, { ...user, locationIds: [A] }], [MENU, { ...menu, locations: [A] }], [MENU, { ...menu, locations: [A, B] }], [SHARE, { ...share, share_location_id: A }], [SHARE, { ...share, share_location_id: `${A},${B}`, relationship_number: "" }], [OPPS, { location_id: A }],
    ["calendars-v3__create-service-booking", { locationId: A, serviceLocationId: "abcdefghij1234567892" }], ["calendars-v3__create-appointment", { locationId: A, calendarId: "c", contactId: "k", startTime: "t", meetingLocationId: "custom_0", toNotify: false }],
    ["ad-publishing-v3__google-get-keyword-ideas", { locationId: A, locations: ["1014044"] }], ["social-planner-v3__create-comment", { platform: "threads", locationId: A, postId: "p", content: "c", threadLocationId: "123456" }],
    ["events-management-v3__create-event", { locationId: A, name: "n", location: { type: "VENUE", address: "1 Street" } }], ["saas-v3__bulk-disable-saas", { companyId: "comp1", locationIds: [B] }], ["users-v3__search-users", { companyId: "comp1", locationId: A }],
    ["custom-menus-v3__get-custom-menus", { locationId: A }], ["objects-v3__create-object-record", { schemaKey: "custom_objects.firms", locationId: A, properties: { type: "Agency", locations: ["north", "south"] } }],
  ]);
  await runs([[INVOICE, { name: "n" }], [INVOICES, { limit: "1", offset: "0" }]], ["limited", "no limit"]);
  // the client's own data may use these words for something else
  await runs([
    ["objects-v3__create-object-record", { schemaKey: "custom_objects.shops", locationId: A, properties: { location_id: "Downtown", locationId: 12, "location-ids": ["north", "south"], altId: "x-1", show_to_all_locations: true, sub_account_id: "" } }],
    ["objects-v3__create-object-record", { schemaKey: "custom_objects.shops", locationId: A, properties: { location_id: { city: "Oslo" } } }],
    ["locations-v3__create-custom-value", { locationId: A, name: "location_id", value: "Shop 7" }],
    [CONTACT, { firstName: "T", locationId: A, customFields: [{ key: "location_id", field_value: "Downtown" }, { name: "location id", value: ["a", "b"] }] }],
    ["workflows-v3__create-workflow", { locationId: A, name: "n", definition: { conditions: [{ field: "contact.location_id", operator: "eq", value: "Downtown" }, ["location_id", "is", "Downtown"], { field: "location_id", operator: "in", value: { any: ["x"] } }] } }],
    ["emails-v3__create-email-template", { locationId: A, name: "n", html: `<a href="https://x.test/?location_id=downtown&c=abcdefghij1234567890">x</a> <a href="https://x.test/?location_id={{location.id}}">y</a> <a href="https://x.test/?location_id=${A}&c=abcdefghij1234567890">z</a>` }],
  ]);
  await runs([[COPY, { pipelineId: "p", name: "n", locationIds: [C, X] }], [USER, { ...user, type: "agency" }], ["users-v3__delete-user", { userId: "u1" }], ["locations-v3__search-locations", { companyId: "comp1" }]], ["no limit"]);
});

// ── 2026-12-23, second review ────────────────────────────────────────────────────────────────────────────────────

/** Every operation of the shipped catalogue that works on the whole agency and that the limit must hold. */
const agencyWide = catalog.actions.filter((a) => a.agencyToken || /^\/(companies|custom-menus|saas|saas-api|snapshots|users)(\/|$)|^\/locations\/(search)?$|^\/oauth\/|^\/wallet\/usage/.test(a.path))
  .filter((a) => !/updateAndSchedule|last-visited-at/.test(a.path)) // read first; see below
  .filter((a) => !a.path.includes("{locationId}") && !a.parameters.some((p) => ["locationId", "altId"].includes(p.name)) && !["locationId", "altId"].some((k) => k in ((a.requestBody?.schema?.properties ?? {}) as object)));
const least = (a: (typeof agencyWide)[number]) => Object.fromEntries(a.parameters.filter((p) => p.in === "path" || (p.required && p.in === "query")).map((p) => [p.name, "v1"]));

test("an allowed id outside a documented selector names no account: tried on every agency-wide operation", async () => {
  assert.ok(agencyWide.length >= 60, String(agencyWide.length));
  const smuggled: Record<string, unknown>[] = [
    { name: `locationId=${A}` }, { name: `location_id: "${A}"` }, { note: `for ${A}` }, { note: A }, { url: `https://x.test/?locationId=${A}` }, { url: `https://x.test/location/${A}/x` },
    { data: { locationId: A } }, { data: [{ locationIds: [A] }] }, { data: JSON.stringify({ locationIds: [A] }) }, { filters: [{ field: "location_id", operator: "eq", value: A }] }, { filters: [["locationId", "eq", A]] },
    { locationId: A }, { LOCATION_ID: A }, { "location id": A }, { "locationIds[]": [A] }, { "locationIds[0]": A }, { subAccountId: A }, { query: `locationId=${A}` }, { companyId: A }, { companyId: `x&locationId=${A}` }, { providerLocationId: A },
  ];
  for (const mode of ["limited", "one token, limited"] as Mode[]) for (const a of agencyWide) for (const extra of smuggled) {
    const r = await call(mode, a.id, { ...least(a), ...extra });
    assert.deepEqual([r.refused, r.sent], [true, []], `${mode}: ${a.method} ${a.path} ${JSON.stringify(extra)}`);
  }
});

test("a documented selector counts only when its whole value is an allowed id", async () => {
  const bad = [` ${A}`, `${A} `, `${A}\n`, `"${A}"`, `x${A}`, `${A}x`, A.toUpperCase(), `${A}/`, `${A}?x=1`, `${A}#`, [[A]], [A, ""], [A, null], [A, ` ${B}`], `${A},${B}`, { 0: A }, { id: A }, JSON.stringify([A]), true, 1];
  await refused(bad.map((v): Attack => [COPY, { pipelineId: "p", name: "n", locationIds: v }]).concat(bad.map((v): Attack => [USER, { ...user, locationIds: v }]), bad.map((v): Attack => [MENU, { ...menu, locations: v }]),
    [["saas-v3__pause-location", { locationId: ` ${A}`, paused: true, companyId: "c" }], ["saas-v3__pause-location", { locationId: `${A}/../${X}`, paused: true, companyId: "c" }], [SHARE, { ...share, share_location_id: `${A}, ${B}` }], [SHARE, { ...share, share_location_id: [A] }],
      ["users-v3__search-users", { companyId: "comp1", locationId: `${A} ` }], [INVOICE, { altId: `${A} ` }], [INVOICE, { altId: A, altType: "company" }], [INVOICE, { altId: A, altType: "Location" }]]));
});

test("a menu link reaches only the allowed accounts, and never the agency", () => refused([
  { ...menu }, { ...menu, locations: [] }, { ...menu, locations: [A, X] }, { ...menu, locations: [A], showOnCompany: true }, { ...menu, locations: [A], showOnCompany: "false" }, { ...menu, locations: [A], showOnCompany: undefined }, { ...menu, locations: [A], showOnCompany: null },
  { ...menu, locations: [A], showToAllLocations: true }, { ...menu, locations: [A], showToAllLocations: "false" }, { ...menu, locations: [A], showToAllLocations: 0 }, { ...menu, locations: [A], showToAllLocations: undefined },
  { ...menu, locations: [A], show_on_company: true }, { ...menu, locations: [A], "showOnCompany[]": true }, { ...menu, locations: [A], data: { showOnCompany: true } }, { ...menu, locations: [A], data: JSON.stringify({ showToAllLocations: true }) },
].map((p): Attack => [MENU, p])));

test("a snapshot link goes to allowed accounts only: not public, not to another agency", () => refused([
  { ...share }, { ...share, share_location_id: "" }, { ...share, share_location_id: X }, { ...share, share_location_id: `${A},${X}` }, ...["link", "permanent_link", "agency_link", "LOCATION_LINK", " location_link", undefined, null, ["location_link", "link"]].map((share_type) => ({ ...share, share_location_id: A, share_type })),
  { ...share, share_location_id: A, relationship_number: "0-123-456" }, { ...share, share_location_id: A, relationshipNumber: "0-123-456" }, { ...share, share_location_id: A, relationship_number: ["0-1"] }, { ...share, share_location_id: A, data: { relationship_number: "0-1" } }, { ...share, share_location_id: A, shareType: "link" },
].map((p): Attack => [SHARE, p])));

test("blank, empty and null selectors are absent: the chosen account is filled in", async () => {
  for (const mode of ["limited", "no limit"] as Mode[]) for (const v of ["", "  ", "\t\n", [], null, [""], [null]]) {
    const i = await call(mode, INVOICE, { name: "n", altId: v, altType: v });
    assert.equal(i.refused, false, i.error); assert.deepEqual([i.sent.at(-1)!.body.altId, i.sent.at(-1)!.body.altType], [A, "location"], JSON.stringify(v));
    const c = await call(mode, CONTACT, { firstName: "T", locationId: v });
    assert.equal(c.refused, false, c.error); assert.equal(c.sent.at(-1)!.body.locationId, A);
    const l = await call(mode, "locations-v3__get-location", { locationId: v });
    assert.equal(l.refused, false, l.error); assert.match(l.sent.at(-1)!.url, new RegExp(`/locations/${A}$`));
  }
});

test("an empty path value is refused under a limit: it would address another route", () => refused(["", "  ", null, [], {}, [""], ["a"]].map((v): Attack => ["contacts-v3__get-contact", { contactId: v }])
  .concat([["contacts-v3__add-tags", { contactId: "", tags: ["t"] }], ["custom-menus-v3__get-custom-menu-by-id", { customMenuId: "" }], ["users-v3__get-user", { userId: " " }]])));

test("one token and one allowed account: that account is filled in, as if it had been chosen", async () => {
  const one = (id: string, params: Record<string, unknown>, more: Record<string, unknown> = { locationId: undefined }) => call("one token, limited", id, params, more, undefined, [A]);
  const i = await one(INVOICE, { name: "n" }); assert.equal(i.refused, false, i.error); assert.deepEqual([i.sent[0].body.altId, i.sent[0].body.altType], [A, "location"]);
  const l = await one(INVOICES, { limit: "1", offset: "0" }); assert.equal(l.refused, false, l.error); assert.match(l.sent[0].url, new RegExp(`altId=${A}`));
  const p = await one("products-v3__get-product-by-id", { productId: "p1" }); assert.equal(p.refused, false, p.error); assert.match(p.sent[0].url, new RegExp(`locationId=${A}`));
  const u = await one("users-v3__search-users", { companyId: "comp1" }); assert.equal(u.refused, false, u.error); assert.match(u.sent[0].url, new RegExp(`locationId=${A}`));
  for (const bad of [{ altId: X }, { altId: [A] }]) assert.equal((await one(INVOICE, { name: "n", ...bad })).refused, true);
  // with two allowed ids nothing is guessed, but a choice is honoured
  const none = await call("one token, limited", INVOICE, { name: "n" }, { locationId: undefined }); assert.equal(none.refused, true); assert.match(none.error, /locationId/);
  const chosen = await call("one token, limited", INVOICE, { name: "n" }, { locationId: B }); assert.equal(chosen.refused, false, chosen.error); assert.equal(chosen.sent[0].body.altId, B);
});

test("three invoice calls carry no account, so whose invoice it is is read first", async () => {
  const cases: [string, string, Record<string, unknown>][] = [["schedule", "update-and-schedule-invoice-schedule", { scheduleId: "s1" }], ["invoice", "update-invoice-last-visited-at", { invoiceId: "s1" }], ["estimate", "update-estimate-last-visited-at", { estimateId: "s1" }]];
  const own = (altId: string, _id = "s1") => (u: URL) => (u.pathname.endsWith("/estimate/list") ? { estimates: [{ _id: "other" }, { _id, altId }] } : { _id, altId, altType: "location" });
  for (const family of ["invoices", "invoices-v3"]) for (const [what, slug, params] of cases) for (const mode of ["limited", "one token, limited"] as Mode[]) {
    const id = `${family}__${slug}`;
    const good = await call(mode, id, params, {}, own(A));
    assert.equal(good.refused, false, `${id}: ${good.error}`);
    const [read, write] = good.sent.slice(-2);
    assert.equal(read.method, "GET"); assert.match(read.url, new RegExp(`altId=${A}&altType=location|altType=location.*altId=${A}`)); assert.notEqual(write.method, "GET", what);
    assert.ok(!JSON.stringify(write.body ?? {}).includes("altId"), "the call itself goes as GHL documents it");
    // somebody else's, unknown, unreadable, or an answer about another object: the write is never sent
    for (const answer of [own(X), own(C), () => null, () => ({}), own(A, "s2"), () => ({ estimates: [] }), () => "text"]) {
      const bad = await call(mode, id, params, {}, answer);
      assert.equal(bad.refused, true, id); assert.ok(bad.sent.every((s) => s.method === "GET"), `${id}: only reads left`);
    }
    for (const more of [{ dry_run: true }, ...(what === "schedule" ? [{ confirm: false }] : [])]) {
      const preview = await call(mode, id, params, more, own(A));
      assert.equal(preview.refused, false, preview.error); assert.ok(preview.sent.every((s) => /\/locations\//.test(s.url)), "a preview reads no invoice");
      if (more.dry_run !== true) assert.equal(preview.status, "confirmation_required");
    }
    assert.equal((await call(mode, id, { ...params, altId: X }, {}, own(A))).refused, true);
  }
  // without a limit nothing changes: no read, one write
  const free = await call("no limit", "invoices-v3__update-invoice-last-visited-at", { invoiceId: "s1" }); assert.equal(free.refused, false); assert.equal(free.sent.filter((s) => /\/invoices\//.test(s.url)).length, 1);
});

test("a refused read of a person says how to do it", async () => {
  for (const id of ["users-v3__get-user", "users__get-user"]) { const r = await call("limited", id, { userId: "u1" }); assert.match(r.error, /search-users.*\bids\b.*locationId/); }
  const w = await call("limited", "users-v3__delete-user", { userId: "u1" }); assert.doesNotMatch(w.error, /search-users/);
});

// ── 2026-12-23, third review ─────────────────────────────────────────────────────────────────────────────────────

test("a foreign {locationId} in the path is refused whatever its length: every operation that has one, with a limit and without", async () => {
  const ops = catalog.actions.filter((a) => a.path.includes("{locationId}"));
  assert.ok(ops.length >= 333, String(ops.length));
  for (const a of ops) for (const foreign of ["other", `${X}1`, X.slice(1), "f".repeat(24), "1".repeat(20), `${A}1`, X]) for (const mode of ["limited", "one token, limited", "no limit"] as Mode[]) {
    const r = await call(mode, a.id, { ...least(a), locationId: foreign });
    assert.deepEqual([r.refused, r.sent], [true, []], `${mode}: ${a.method} ${a.path} ${foreign}`);
  }
});

test("without a limit a call is refused only when a field of its own names another account than the chosen one: every operation", async () => {
  const conflict = (a: (typeof catalog.actions)[number], params: Record<string, unknown>) => {
    const mail = /^\/conversations\/messages\/(inbound|outbound)$/.test(a.path); // there altId is the id of a message
    // What a page does not name goes out only in a body; a GET does not send it, and a DELETE only when its page has a body.
    const goes = (name: string) => ["POST", "PUT", "PATCH"].includes(a.method) || (a.method === "DELETE" && !!a.requestBody) || a.parameters.some((p) => p.name === name) || Object.hasOwn((a.requestBody?.schema?.properties ?? {}) as object, name);
    const page = (name: string) => a.parameters.find((p) => p.name === name) ?? ((a.requestBody?.schema?.properties ?? {}) as Record<string, { enum?: unknown[] }>)[name];
    // An altId or an altType that the page does not know, and a word that it does not allow, are refused where they would go out.
    for (const name of ["altId", "altType"]) if (goes(name) && params[name] !== undefined && !page(name)) return true;
    const words = page("altType")?.enum; if (words && params.altType !== undefined && !words.includes(params.altType)) return true;
    // One old command spells it `location_id` on its page; elsewhere that word may be a field of the client.
    return ["locationId", ...(page("location_id") ? ["location_id"] : []), ...((params.altType === "company" && goes("altType")) || mail ? [] : ["altId"])].some((name) => goes(name) && params[name] !== undefined && params[name] !== A);
  };
  const extras: Record<string, unknown>[] = [{}, { altId: X, altType: "location" }, { altId: X }, { altId: C, altType: "company" }, { location_id: X }, { locationId: X }, { locationId: "other" }, { locationIds: [C, X] }, { companyId: "comp1", type: "agency" }, { data: { altId: X, locationId: C } }];
  for (const a of catalog.actions) for (const extra of extras) {
    const params = { ...least(a), ...(a.path.includes("{locationId}") ? { locationId: A } : {}), ...extra };
    const r = await call("no limit", a.id, params);
    const incomplete = /^(scheduleType|status|accountIds|sessionId) must be/.test(r.error); // refused for what a campaign or a post lacks, not for its account
    assert.equal(r.refused && !incomplete, conflict(a, params), `${a.id} ${JSON.stringify(extra)}: ${r.error}`);
  }
});

test("a number is no account id, and a link speaks of an account only in its account part", async () => {
  const other = "abcdefghij1234567890"; // some contact, form, product or shop
  await runs([
    [CONTACT, { firstName: "T", locationId: A, data: { location_id: "12345678901234567890", locationId: 1.2345678901234567e19 } }], ["social-planner-v3__attach-oauth-accounts", { locationId: A, platform: "google", accountId: "g1", location: { name: "locations/12345678901234567890" } }],
    [CONTACT, { firstName: "T", locationId: A, location: `https://shop.test/p/${other}`, website: `https://shop.test/location/${other}/hours`, note: `See https://shop.test/locations/${other}?c=${other} soon` }],
    [CONTACT, { firstName: "T", locationId: A, note: `<a href="https://app.gohighlevel.com/v2/location/${A}/contacts/detail/${other}">x</a> <iframe src="https://api.leadconnectorhq.com/widget/form/${other}"></iframe> https://api.leadconnectorhq.com/widget/booking/${other}` }],
    [CONTACT, { firstName: "T", locationId: A, note: `https://services.leadconnectorhq.com/hooks/${A}/webhook-trigger/x` }],
  ]);
  await refused([
    ...[`https://shop.test/?location_id=${X}`, `https://shop.test/a?b=1&locationId=${X}#c`, `https://shop.test/?altId=${X}`, `https://shop.test/#/?location=${X}`, `https://r.test/?u=${encodeURIComponent(`https://shop.test/?locationId=${X}`)}`,
      `https://app.gohighlevel.com/v2/location/${X}/contacts/detail/${other}`, `https://services.leadconnectorhq.com/hooks/${X}/webhook-trigger/x`, `https://services.leadconnectorhq.com/locations/${X}`, `https://crm.agency.test/v2/location/${X}/dashboard`, `//app.gohighlevel.com/location/${X}`,
      `HTTPS://APP.GOHIGHLEVEL.COM/v2/location/${X}`].flatMap((url): Attack[] => [[CONTACT, { firstName: "T", website: url }], [CONTACT, { firstName: "T", note: `see <a href="${url}">x</a>` }], [CONTACT, { firstName: "T", data: { location: url } }]]),
  ]);
  // text that only starts like a link
  await refused([`//location_id=${X}`, `https://locationId=${X}`, `{url:https://shop.test/x,locationId:${X}}`, `(https://shop.test/x)location_id=${X}`, `https://shop.test/p?location id=${X}`, `https://shop.test/p?a=1&locationIds[]=${X}`, `https://shop.test/p?filter[location_id]=${X}`].map((note): Attack => [CONTACT, { firstName: "T", note }]));
  await refused([[CONTACT, { firstName: "T", website: `https://shop.test/p/${C}` }]], ["limited"]); // a configured account, anywhere
});

test("an estimate row without an account counts, one that names another does not", async () => {
  const row = (more: object) => () => ({ estimates: [{ _id: "s1", ...more }] });
  for (const [more, ok] of [[{}, true], [{ altId: A }, true], [{ altId: A, altType: "location" }, true], [{ altId: X }, false], [{ altId: C, altType: "location" }, false], [{ altId: A, altType: "company" }, false]] as [object, boolean][]) {
    const r = await call("limited", "invoices-v3__update-estimate-last-visited-at", { estimateId: "s1" }, {}, row(more));
    assert.equal(!r.refused, ok, JSON.stringify(more));
  }
});

test("without a limit too, an account that the page documents inside a form must be the one of the call", async () => {
  const ESTIMATE = "invoices-v3__create-new-estimate", send = (altId: unknown) => ({ altId, altType: "location", action: "email", liveMode: true, userId: "u1" });
  for (const id of [ESTIMATE, "invoices__create-new-estimate", "invoices-v3__update-estimate"]) for (const altId of [X, B, [A], 5, { id: A }]) {
    const r = await call("no limit", id, { ...(/update/.test(id) && { estimateId: "e1" }), name: "n", altId: A, altType: "location", sendEstimateDetails: send(altId) });
    assert.deepEqual([r.refused, r.sent.length], [true, 0], `${id} ${JSON.stringify(altId)}`);
    assert.match(r.error, /^Conflicting locations: .*"sendEstimateDetails\.altId" .*Nothing was sent\./);
  }
  for (const more of [{ sendEstimateDetails: send(A) }, { sendEstimateDetails: send("") }, { sendEstimateDetails: { action: "email" } }, {}, { meta: { altId: X } }, { items: [{ name: "a", altId: X }] }]) {
    const r = await call("no limit", ESTIMATE, { name: "n", altId: A, altType: "location", ...more });
    assert.equal(r.refused, false, `${JSON.stringify(more)}: ${r.error}`);
  }
  const queue = (locationId: string) => call("no limit", "social-planner-v3__createQueueItem", { queueId: "q1", locationId: A, sessionId: "s1", modifiedPostPayload: { locationId, summary: "Hi", accountIds: ["acc1"] } });
  assert.match((await queue(X)).error, /^Conflicting locations: .*"modifiedPostPayload\.locationId"/);
  assert.doesNotMatch((await queue(A)).error, /Conflicting/);
});

test("with one token and no locationId, a nested account is still the account of the call", async () => {
  const ESTIMATE = "invoices-v3__create-new-estimate", send = (altId: unknown) => ({ altId, altType: "location", action: "email", liveMode: true, userId: "u1" });
  const tools = new Map<string, any>(); const sent: Sent[] = [];
  registerTools({ registerTool: (n: string, _m: unknown, h: any) => tools.set(n, h) } as never, {
    catalog, searchIndex, actionById, categorySummary: "", getToken: () => "pit-test", rateLimiter: { check: () => true } as never, actionTips: {}, now: () => (clock += 6_000),
  });
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    sent.push({ method: init.method ?? "GET", url: String(url), headers: (init.headers ?? {}) as Record<string, string>, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
    if (/\/locations\/search\?limit=2$/.test(String(url))) return new Response("{}", { status: 403 });
    const id = /\/locations\/([^/?]+)$/.exec(String(url))?.[1];
    if (id === A) return new Response(JSON.stringify({ location: { id: A, name: "Ours" } }), { status: 200, headers: { "content-type": "application/json" } });
    if (id) return new Response("{}", { status: 403 });
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const once = (params: Record<string, unknown>) => tools.get("execute_action")({ action_id: ESTIMATE, params: structuredClone(params), confirm: true, result_offset: 0 });
    let r = await once({ name: "n", sendEstimateDetails: send(X) });
    if (r.structuredContent.status === "confirmation_required") r = await once({ name: "n", sendEstimateDetails: send(X) });
    const writes = sent.filter((s) => !/\/locations\//.test(s.url));
    assert.deepEqual([r.isError === true, writes.length], [true, 0], `nested other, no locationId: ${r.structuredContent.error ?? r.structuredContent.status}`);
    sent.length = 0;
    r = await once({ name: "n", sendEstimateDetails: send(A) });
    if (r.structuredContent.status === "confirmation_required") r = await once({ name: "n", sendEstimateDetails: send(A) });
    const same = sent.filter((s) => !/\/locations\//.test(s.url));
    assert.notEqual(r.isError, true, `nested same, no locationId: ${r.structuredContent.error ?? r.structuredContent.status}`);
    assert.equal(same.length, 1, "the nested account of the token may go out");
    sent.length = 0;
    const queue = (locationId: string) => tools.get("execute_action")({ action_id: "social-planner-v3__createQueueItem", params: { queueId: "q1", sessionId: "s1", modifiedPostPayload: { locationId, summary: "Hi", accountIds: ["acc1"] } }, confirm: true, result_offset: 0 });
    r = await queue(X);
    if (r.structuredContent.status === "confirmation_required") r = await queue(X);
    const queued = sent.filter((s) => !/\/locations\//.test(s.url) && !/\/accounts/.test(s.url));
    assert.deepEqual([r.isError === true, queued.length], [true, 0], `queue nested other, no locationId: ${r.structuredContent.error ?? r.structuredContent.status}`);
  } finally { globalThis.fetch = real; }
});

test("no write in the catalogue allows an altType but location, so no form can speak of an agency because of it", () => {
  const writes = catalog.actions.filter((a) => a.method !== "GET").map((a) => [a.id, a.parameters.find((p) => p.name === "altType")?.enum ?? (a.requestBody?.schema?.properties as Record<string, { enum?: unknown }> | undefined)?.altType]).filter(([, v]) => v);
  assert.ok(writes.length > 90, String(writes.length)); for (const [id, v] of writes) assert.deepEqual(Array.isArray(v) ? v : (v as { enum?: unknown }).enum, ["location"], String(id));
});
