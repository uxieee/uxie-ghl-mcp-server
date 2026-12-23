// A person reads every write and says what it does: data/classed-writes.json. A write without a class asks, and the first test
// of the catalogue below fails until somebody has read it. Words let a write through twice: a wallet credit in November,
// and in December three calls that start or change a live queue of social posts.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import { ASKS_FIRST, inferActionRisk, inferCallRisk } from "../src/risk.js";
import { buildSearchIndex } from "../src/search.js";
import { registerTools } from "../src/tools.js";
import { classWrites } from "../scripts/build-live.js";
import { gateDiff } from "../scripts/gate-diff.js";
import type { Catalog, CatalogAction, ClassedWrite } from "../src/types.js";

const action = (o: Partial<CatalogAction> & Pick<CatalogAction, "id" | "method">): CatalogAction => ({
  category: o.id.split("__")[0], path: "/x", summary: "", description: "", tags: [], scopes: [], parameters: [], requestBody: null, versionHeader: "v3", ...o,
});
const classed = (o: Partial<ClassedWrite> & Pick<ClassedWrite, "class">): ClassedWrite => ({ confirm: true, why: "read it", by: "t", date: "2026-12-22", ...o });
// Every operation that runs without a question, pinned by method and path: searches sent as POST, ordinary writes, and
// ordinary writes that ask when the call carries one of the named parameters. A change here is seen in review.
const FREE: { reads: string[]; writes: string[]; writesUnlessTheyCarry: Record<string, string[]> } = JSON.parse(readFileSync(new URL("./fixtures/runs-without-asking.json", import.meta.url), "utf8"));
const route = (a: Pick<CatalogAction, "method" | "path">) => `${a.method} ${a.path.replace(/\{[^}]+\}/g, "{}").replace(/\/$/, "")}`;
// GETs that also start or create something small; the description says so:
const READS_WITH_A_SIDE_EFFECT = [
  "social-listening-v3__get-topic", "social-listening-v3__list-topic-posts", "ticketing-v3__list-ticket-categories", "ticketing-v3__list-ticket-priorities",
  "ticketing-v3__list-ticket-statuses",
];
const readJSON = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8"));
const shipped = (): Catalog => applyCatalogOverrides(readJSON("catalog.json"));
const shippedClasses = (): Record<string, ClassedWrite> => (existsSync(new URL("../data/classed-writes.json", import.meta.url)) ? readJSON("classed-writes.json") : {});

test("every write of the catalogue has a class and a sentence: a new one makes this fail until somebody reads it", () => {
  const classes = shippedClasses();
  const missing = shipped().actions.filter((a) => a.method !== "GET" && !classes[a.id]).map((a) => `${a.id} (${a.method} ${a.path})`);
  assert.deepEqual(missing, [], "read each on GHL's page, name it in data/classed-writes.json, then npm run build-catalog -- --reclass");
  for (const [id, c] of Object.entries(classes)) for (const why of [c.why, ...(c.when ? [c.when.why] : [])]) assert.match(why, /^[A-Z].{10,240}\.$/, `${id}: one plain sentence`);
});

test("a write that nobody classed asks, marked or not, whatever its words say", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) for (const mark of [{ unclassed: true as const }, {}]) {
    const risk = inferActionRisk(action({ id: "events-v3__update-session", method, description: "Update a session", ...mark }));
    assert.deepEqual([risk.requiresConfirmation, risk.level], [true, "high"], method);
    assert.match(risk.notes[0], /^Nobody has read yet/);
  }
  assert.equal(inferActionRisk(action({ id: "events-v3__get-session", method: "GET", description: "Send, publish, delete" })).requiresConfirmation, false, "a GET is a read");
});

test("a search sent as POST is no exception until it is classed", () => {
  const search = action({ id: "events-v3__search-sessions", method: "POST", description: "Search sessions", unclassed: true });
  assert.equal(inferActionRisk(search).requiresConfirmation, true);
  const [read] = classWrites([search], { [search.id]: classed({ class: "read", confirm: false }) });
  assert.equal(read.unclassed, undefined);
  assert.equal(inferActionRisk(read).requiresConfirmation, false);
});

const open = (c: ClassedWrite["class"]) => classed({ class: c, confirm: false });
const ruled = (a: CatalogAction, c: ClassedWrite["class"]) => classWrites([a], { [a.id]: open(c) })[0];

test("a POST classed as a read is a read: it never asks, whatever its description says", () => {
  const risk = inferActionRisk(ruled(action({ id: "events-v3__search", method: "POST", description: "Search. The call is refused above the limit. Send `filters`; lists each payment.", unclassed: true }), "read"));
  assert.deepEqual([risk.requiresConfirmation, risk.level, risk.kinds], [false, "low", ["read"]]);
});

test("the read class does not open a DELETE, a PUT or a PATCH", () => {
  for (const method of ["DELETE", "PUT", "PATCH"])
    assert.equal(inferActionRisk(ruled(action({ id: "events-v3__x", method, description: "Send an SMS", unclassed: true }), "read")).requiresConfirmation, true, method);
});

test("an ordinary write a person cleared is not gated by its description, but still by what its method and path do", () => {
  const plain = action({ id: "contacts__update-contact", method: "PUT", path: "/contacts/{contactId}", description: "Send `null` to remove an email." });
  assert.deepEqual(inferActionRisk(ruled(plain, "write")).kinds, ["write"]);
  assert.equal(inferActionRisk(ruled(plain, "write")).requiresConfirmation, false);
  for (const a of [action({ id: "x__a", method: "DELETE" }), action({ id: "x__b", method: "POST", path: "/wallet/credits" }), action({ id: "x__c", method: "POST", path: "/x/{id}/publish" }),
    action({ id: "ad-manager__d", method: "PUT" }), action({ id: "users__e", method: "PUT", path: "/users/{userId}" }), action({ id: "x__resume-f", method: "POST" })])
    assert.equal(inferActionRisk(ruled(a, "write")).requiresConfirmation, true, a.id);
});

test("a class that asks gates the write by what it does, whatever its description says", () => {
  const kind = { send: "external_send", money: "billing", delete: "delete" } as const;
  for (const c of ["send", "money", "delete", "access", "write"] as const) {
    const a = action({ id: `events-v3__${c}`, method: "POST", description: "Update a session", unclassed: true });
    const [out] = classWrites([a], { [a.id]: classed({ class: c }) });
    const risk = inferActionRisk(out);
    assert.equal(risk.requiresConfirmation, true, c);
    if (c in kind) assert.ok(risk.kinds.includes(kind[c as keyof typeof kind]), c);
  }
});

test("a class can gate a GET that changes something", () => {
  const a = action({ id: "events-v3__start", method: "GET", description: "Get a thing" });
  const [out] = classWrites([a], { [a.id]: classed({ class: "send" }) });
  assert.equal(inferActionRisk(out).requiresConfirmation, true);
});

test("classing fails closed: an unknown id, or a class that has a consequence with confirm:false, is refused", () => {
  const a = action({ id: "events-v3__a", method: "POST" });
  assert.throws(() => classWrites([a], { "events-v3__typo": classed({ class: "read", confirm: false }) }), /events-v3__typo/);
  for (const c of ["send", "money", "delete", "access"] as const)
    assert.throws(() => classWrites([a], { [a.id]: classed({ class: c, confirm: false }) }), /confirm:false/, c);
});

test("an unclassed write gates its twin at the same method and path too", () => {
  const v3 = action({ id: "links-v3__move", method: "POST", path: "/links/move", unclassed: true });
  const dated = action({ id: "links__move", method: "POST", path: "/links/move" });
  assert.equal(inferActionRisk(dated, [v3, dated]).requiresConfirmation, true);
});

test("gate-diff names the new writes that a class lets through, and those nobody has read", () => {
  const cat = (actions: CatalogAction[]): Catalog => ({ generatedAt: "", baseUrl: "", totalActions: actions.length, categories: [], actions });
  const d = gateDiff(cat([]), cat([
    action({ id: "x-v3__new", method: "PUT", path: "/a", unclassed: true }),
    ruled(action({ id: "x-v3__search", method: "POST", path: "/b" }), "read"),
    action({ id: "x-v3__loose", method: "POST", path: "/c" }),
  ]));
  assert.deepEqual(d.open.map((w) => [w.id, w.why]), [["x-v3__search", "read it"]]);
  assert.deepEqual(d.unclassed, ["x-v3__new"]);
});

test("the shipped catalogue carries every class in data/classed-writes.json, and only the pinned ids go without asking", () => {
  const c = shipped(); const classes = shippedClasses(); const byId = new Map(c.actions.map((a) => [a.id, a]));
  for (const [id, w] of Object.entries(classes)) {
    const a = byId.get(id);
    assert.ok(a, `${id} is in the catalogue`);
    assert.equal(a.unclassed, undefined, id);
    assert.deepEqual(a.classed, { class: w.class, confirm: w.confirm, why: w.why, ...(w.unless && { unless: w.unless }), ...(w.when && { when: w.when }) }, id);
    assert.ok(w.why && w.by && /^\d{4}-\d\d-\d\d$/.test(w.date), `${id} says why, by whom and when`);
    assert.equal(inferActionRisk(a, c.actions).requiresConfirmation, w.confirm, id);
  }
  const cleared = (test: (a: CatalogAction, w: ClassedWrite) => boolean) => Object.entries(classes).filter(([id, w]) => !w.confirm && test(byId.get(id)!, w)).map(([id]) => id).sort();
  const routes = (test: (a: CatalogAction, w: ClassedWrite) => boolean) => [...new Set(cleared(test).map((id) => route(byId.get(id)!)))].sort();
  assert.deepEqual(routes((a, w) => w.class === "read" && a.method === "POST"), FREE.reads);
  assert.deepEqual(routes((_a, w) => w.class === "write" && !w.when), FREE.writes);
  assert.deepEqual(Object.fromEntries(routes((_a, w) => Boolean(w.when)).map((r) => [r, Object.keys(classes[c.actions.find((a) => route(a) === r)!.id].when!.params)])), FREE.writesUnlessTheyCarry);
  assert.deepEqual(cleared((a, w) => w.class === "read" && a.method !== "POST"), READS_WITH_A_SIDE_EFFECT);
  for (const id of READS_WITH_A_SIDE_EFFECT) assert.match(byId.get(id)!.description, /\[Side effect: [^\]]+\]$/, id);
  for (const a of c.actions) if (a.classed) assert.ok(classes[a.id], `${a.id} has a class with no entry`);
});

test("every write that asks, called without confirm, sends nothing and answers confirmation_required", async () => {
  const c = shipped(); const tools = new Map<string, any>(); let sent = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { sent++; return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); }) as typeof fetch;
  try {
    registerTools({ registerTool: (n: string, _m: unknown, h: any) => tools.set(n, h) } as never, {
      catalog: c, searchIndex: buildSearchIndex(c.actions, {}), actionById: new Map(c.actions.map((a) => [a.id, a])),
      categorySummary: "", getToken: () => "pit-test", rateLimiter: { check: () => true } as never, actionTips: {},
    });
    const writes = c.actions.filter((a) => a.unclassed || a.classed?.confirm);
    assert.ok(writes.length >= 800, String(writes.length));
    for (const a of writes) {
      const params = Object.fromEntries(a.parameters.filter((p) => p.in === "path").map((p) => [p.name, "x1"]));
      const r = await tools.get("execute_action")({ action_id: a.id, params, result_offset: 0 });
      assert.equal(r.structuredContent.status, "confirmation_required", a.id);
      assert.ok(r.structuredContent.note.includes(a.classed!.why), `${a.id}: the question says what the call does`);
    }
    assert.equal(sent, 0);
  } finally { globalThis.fetch = realFetch; }
});

test("operations that change who can get in ask, in both trees, whatever their description says", () => {
  const c = shipped();
  const must: [string, RegExp, number][] = [
    ["POST", /^\/users\/?$/, 2], ["PUT", /^\/users\/\{[^}]+\}$/, 2], ["DELETE", /^\/users\/\{[^}]+\}$/, 2],
    ["PUT", /^\/locations\/\{[^}]+\}\/(permissions|features)$/, 3], ["PATCH", /^\/locations\/\{[^}]+\}\/features$/, 1],
    ["POST", /^\/oauth\/(token|locationToken|location-token)$/, 4], ["POST", /^\/marketplace\/external-auth\/migration$/, 2],
    ["POST", /^\/social-media-posting\/oauth\/.+\/(accounts|locations)\/\{[^}]+\}$/, 8], ["POST", /^\/snapshots\/share\/link$/, 2],
    ["POST", /^\/custom-menus\/$/, 2], ["PUT", /^\/custom-menus\/\{[^}]+\}$/, 2], ["POST", /^\/locations\/$/, 2],
  ];
  for (const [m, p, n] of must) {
    const hits = c.actions.filter((a) => a.method === m && p.test(a.path));
    assert.equal(hits.length, n, `${m} ${p}: ${hits.map((a) => a.id)}`);
    for (const a of hits) assert.equal(inferActionRisk(a, c.actions).requiresConfirmation, true, a.id);
  }
  // The rule for users is in risk.ts, so a new users operation cannot slip through before it is classed.
  assert.equal(inferActionRisk(action({ id: "users-v4__x", method: "PATCH", path: "/users/{userId}", description: "Update User" })).requiresConfirmation, true);
});

test("a sub-account update asks only when it carries keys or a snapshot", () => {
  const c = shipped();
  for (const id of ["locations__put-location", "locations-v3__put-location"]) {
    const a = c.actions.find((x) => x.id === id)!;
    assert.equal(inferCallRisk(a, { name: "n" }, c.actions).requiresConfirmation, false, id);
    for (const k of ["mailgun", "twilio", "snapshot"]) assert.equal(inferCallRisk(a, { name: "n", [k]: {} }, c.actions).requiresConfirmation, true, `${id} ${k}`);
  }
});

test("a GET that changes a setting asks and is shown as a write", async () => {
  const c = shipped(); const a = c.actions.find((x) => x.id === "social-listening-v3__get-notification-settings")!;
  assert.equal(a.method, "GET");
  const risk = inferActionRisk(a, c.actions);
  assert.equal(risk.requiresConfirmation, true); assert.ok(risk.kinds.includes("write"));
});

test("the side effect of a read stays in its description once, however often the classes are applied", () => {
  const a = action({ id: "events-v3__get", method: "GET", description: "Get a thing." });
  const entry = { [a.id]: classed({ class: "read", confirm: false, sideEffect: "starts a refresh" }) };
  const once = classWrites([a], entry);
  assert.equal(once[0].description, "Get a thing. [Side effect: starts a refresh]");
  const asks = classWrites([a], { [a.id]: classed({ class: "send", sideEffect: "it texts" }) });
  assert.equal(asks[0].description, `Get a thing. [Side effect: it texts] ${ASKS_FIRST}`);
  assert.deepEqual(classWrites(asks, { [a.id]: classed({ class: "send", sideEffect: "it texts" }) }), asks);
  assert.equal(classWrites(asks, {})[0].description, "Get a thing.");
  assert.deepEqual(classWrites(once, entry), once);
  assert.equal(classWrites(once, {})[0].description, "Get a thing.");
});

test("gate-diff lists the old writes that ask now, so that nobody finds out by accident", () => {
  const cat = (actions: CatalogAction[]): Catalog => ({ generatedAt: "", baseUrl: "", totalActions: actions.length, categories: [], actions });
  const old = ruled(action({ id: "contacts__update", method: "PUT", description: "Update" }), "write");
  assert.deepEqual(gateDiff(cat([old]), cat([{ ...old, classed: { class: "send", confirm: true, why: "Texts them." } }])).tightened.map((t) => t.id), [old.id]);
});

test("the old voice agent writes that callers meet at once are ruled to ask", () => {
  const c = shipped(); const classes = shippedClasses();
  for (const id of ["voice-ai__create-action", "voice-ai-v3__create-action", "voice-ai__update-action", "voice-ai-v3__update-action", "voice-ai__patch-agent", "voice-ai-v3__patch-agent"]) {
    assert.deepEqual([classes[id]?.class, classes[id]?.confirm], ["send", true], id);
    assert.equal(inferActionRisk(c.actions.find((a) => a.id === id)!, c.actions).requiresConfirmation, true, id);
  }
});

test("an appointment asks unless toNotify is exactly false, and its description says so", () => {
  const c = shipped();
  const hits = c.actions.filter((a) => /^\/calendars\/events\/appointments(\/\{[^}]+\})?$/.test(a.path) && ["POST", "PUT"].includes(a.method));
  assert.equal(hits.length, 4);
  for (const a of hits) {
    assert.match(a.description, /toNotify: false/, a.id);
    assert.equal(inferActionRisk(a, c.actions).requiresConfirmation, true, `${a.id}: as a search shows it`);
    for (const v of [undefined, true, "false", 0, null, "", [false]]) assert.equal(inferCallRisk(a, { title: "t", ...(v !== undefined && { toNotify: v }) }, c.actions).requiresConfirmation, true, `${a.id} ${JSON.stringify(v)}`);
    const quiet = inferCallRisk(a, { title: "t", toNotify: false }, c.actions);
    assert.deepEqual([quiet.requiresConfirmation, quiet.kinds], [false, ["write"]], a.id);
  }
});

test("a calendar that is made or updated with a payment mode asks", () => {
  const c = shipped();
  for (const id of ["calendars__update-calendar", "calendars-v3__update-calendar", "calendars__create-calendar", "calendars-v3__create-calendar"]) {
    const a = c.actions.find((x) => x.id === id)!;
    assert.equal(inferCallRisk(a, { name: "n" }, c.actions).requiresConfirmation, false, id);
    for (const v of [true, false]) { const r = inferCallRisk(a, { isLivePaymentMode: v }, c.actions); assert.equal(r.requiresConfirmation, true, id); assert.ok(r.kinds.includes("billing"), id); }
  }
});

test("old operations that start messages or make a phone agent ask, in every tree that has them", () => {
  const c = shipped(); const classes = shippedClasses();
  for (const [m, p, n] of [["POST", /^\/contacts\/\{[^}]+\}\/workflow\/\{[^}]+\}$/, 2], ["POST", /^\/contacts\/\{[^}]+\}\/campaigns\/\{[^}]+\}$/, 2], ["PATCH", /^\/social-media-posting\/\{[^}]+\}\/csv\/\{[^}]+\}$/, 2], ["POST", /^\/voice-ai\/agents$/, 2]] as const) {
    const hits = c.actions.filter((a) => a.method === m && p.test(a.path));
    assert.equal(hits.length, n, String(p));
    for (const a of hits) { assert.deepEqual([classes[a.id]?.class, classes[a.id]?.confirm], ["send", true], a.id); assert.equal(inferActionRisk(a, c.actions).requiresConfirmation, true, a.id); }
  }
});

test("a list that drops what is left out is classed as a delete", () => {
  for (const id of ["events-management-v3__update-sponsor-tier", "performance-ai-v3__prompt-optimizer-replace-scenarios"]) assert.equal(shippedClasses()[id].class, "delete", id);
});

test("a call that starts or changes a live queue of social posts asks, in both trees, and says so", () => {
  const c = shipped(); const Q = "/social-media-posting/category/queues/{queueId}";
  const must: [string, string, Record<string, unknown>, RegExp][] = [
    ["PUT", Q, { status: "active" }, /publishes posts by itself/], ["PUT", Q, { status: "deleted" }, /deletes a queue/], ["PUT", Q, { timeSlots: [] }, /times/], ["PUT", Q, {}, /./],
    ["POST", `${Q}/edit/save`, { sessionId: "s" }, /STARTS to publish/], ["POST", `${Q}/edit/save`, { sessionId: "s", keepInDraft: true }, /./],
    ["PUT", `${Q}/items/{itemId}`, { modifiedPostPayload: { summary: "x" } }, /goes out/],
  ];
  for (const [m, p, params, says] of must) {
    const hits = c.actions.filter((a) => a.method === m && a.path === p);
    assert.equal(hits.length, 2, `${m} ${p}`);
    for (const a of hits) { const r = inferCallRisk(a, params, c.actions); assert.equal(r.requiresConfirmation, true, a.id); assert.match(r.notes[0], says, a.id); }
  }
});

test("an ordinary write asks when the call carries more: tags, an opt-in, a price, a publish", () => {
  const c = shipped();
  const cases: [string, Record<string, unknown>, boolean][] = [
    ["contacts__create-contact", { firstName: "A" }, false], ["contacts__create-contact", { firstName: "A", tags: ["vip"] }, true],
    ["contacts-v3__update-contact", { firstName: "A" }, false], ["contacts-v3__update-contact", { tags: [] }, true], ["contacts-v3__update-contact", { tags: null }, true],
    ["contacts-v3__update-contact", { dnd: true }, false], ["contacts-v3__update-contact", { dnd: false }, true], ["contacts-v3__update-contact", { dnd: "true" }, true],
    ["contacts-v3__update-contact", { dndSettings: { sms: { status: "inactive" } } }, true],
    ["contacts__add-tags", { tags: ["vip"] }, true], ["opportunities__update-opportunity", { pipelineStageId: "s" }, false],
    ["calendars__update-calendar", { name: "n" }, false], ["calendars__update-calendar", { isActive: false }, true], ["calendars-v3__create-calendar", { googleInvitationEmails: false }, false],
    ["courses-v3__create-lesson", { title: "t" }, false], ["courses-v3__create-lesson", { title: "t", visibility: "draft" }, false], ["courses-v3__create-lesson", { title: "t", visibility: "published" }, true],
    ["products__update-product-by-id", { name: "n" }, false], ["products__update-product-by-id", { prices: [] }, true], ["products__create-product", { availableInStore: true }, true],
    ["invoices-v3__create-new-estimate", {}, true], ["invoices-v3__create-estimate-template", { name: "n" }, false], ["invoices-v3__create-estimate-template", { sendEstimateDetails: {} }, true],
    ["agent-studio-v3__updateAgentMetadata", { name: "n" }, false], ["agent-studio-v3__updateAgentMetadata", { status: "active" }, true],
    ["knowledge-base-v3__discoverWebsite", { url: "u", autoTrain: true }, true], ["locations__update-tag", { color: "#fff" }, false], ["locations__update-tag", { name: "n" }, true],
  ];
  for (const [id, params, asks] of cases) {
    const a = c.actions.find((x) => x.id === id); assert.ok(a, id);
    const r = inferCallRisk(a, params, c.actions);
    assert.equal(r.requiresConfirmation, asks, `${id} ${JSON.stringify(params)}`);
    if (asks) assert.equal(r.notes[0], a.classed!.confirm ? a.classed!.why : a.classed!.when!.why, id);
  }
});

test("every parameter that a class watches is one that GHL documents for the call", () => {
  const byId = new Map(shipped().actions.map((a) => [a.id, a]));
  for (const [id, w] of Object.entries(shippedClasses())) {
    const a = byId.get(id)!; const known = new Set([...a.parameters.map((p) => p.name), ...Object.keys((a.requestBody?.schema?.properties ?? {}) as object)]);
    for (const name of [...Object.keys(w.when?.params ?? {}), ...(w.unless ? [w.unless.param] : [])]) assert.ok(known.has(name), `${id}: ${name}`);
    if (w.when) assert.ok(a.description.includes(`[Asks first when it carries: ${Object.keys(w.when.params).join(", ")}.]`), `${id}: a search shows it`);
  }
});

test("a condition belongs to a write that does not ask by itself", () => {
  const a = action({ id: "events-v3__a", method: "POST" }); const when = { params: { tags: [] }, class: "send" as const, why: "x" };
  for (const c of [classed({ class: "send", when }), classed({ class: "read", confirm: false, when })]) assert.throws(() => classWrites([a], { [a.id]: c }), /when/);
  const [out] = classWrites([a], { [a.id]: classed({ class: "write", confirm: false, sideEffect: "it texts", when }) });
  assert.equal(out.description, "[Side effect: it texts] [Asks first when it carries: tags.]");
  assert.equal(classWrites([out], {})[0].description, ASKS_FIRST, "and goes away with the class");
});
