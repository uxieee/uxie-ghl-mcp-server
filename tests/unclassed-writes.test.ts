// 2026-12-22: a rebuild adds writes nobody has read yet. Gating them by their description words let a billing write
// through once (wallet-v3__add-complimentary-credits). So a new non-GET operation is marked `unclassed` and asks for
// confirmation until data/classed-writes.json names it; the class a person gave it is what gates it after that.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import { inferActionRisk } from "../src/risk.js";
import { buildSearchIndex } from "../src/search.js";
import { registerTools } from "../src/tools.js";
import { classWrites } from "../scripts/build-live.js";
import { gateDiff } from "../scripts/gate-diff.js";
import type { Catalog, CatalogAction, ClassedWrite } from "../src/types.js";

const action = (o: Partial<CatalogAction> & Pick<CatalogAction, "id" | "method">): CatalogAction => ({
  category: o.id.split("__")[0], path: "/x", summary: "", description: "", tags: [], scopes: [], parameters: [], requestBody: null, versionHeader: "v3", ...o,
});
const classed = (o: Partial<ClassedWrite> & Pick<ClassedWrite, "class">): ClassedWrite => ({ confirm: true, why: "read it", by: "t", date: "2026-12-22", ...o });
const readJSON = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8"));
const shipped = (): Catalog => applyCatalogOverrides(readJSON("catalog.json"));
const shippedClasses = (): Record<string, ClassedWrite> => (existsSync(new URL("../data/classed-writes.json", import.meta.url)) ? readJSON("classed-writes.json") : {});

test("a new write that nobody classed asks for confirmation, even with a mild description", () => {
  const mild = { id: "events-v3__update-session", method: "PUT", description: "Update a session" };
  assert.equal(inferActionRisk(action(mild)).requiresConfirmation, false, "its words alone gate nothing");
  const risk = inferActionRisk(action({ ...mild, unclassed: true }));
  assert.equal(risk.requiresConfirmation, true);
  assert.equal(risk.level, "high");
  assert.match(risk.notes.join(" "), /nobody has classed/i);
});

test("a search sent as POST is no exception until it is classed", () => {
  const search = action({ id: "events-v3__search-sessions", method: "POST", description: "Search sessions", unclassed: true });
  assert.equal(inferActionRisk(search).requiresConfirmation, true);
  const [read] = classWrites([search], { [search.id]: classed({ class: "read", confirm: false }) }, new Set());
  assert.equal(read.unclassed, undefined);
  assert.equal(inferActionRisk(read).requiresConfirmation, false);
});

test("classed confirm:false lifts only the unclassed rule: a delete, a send or a billing word still asks", () => {
  for (const a of [
    action({ id: "events-v3__a", method: "DELETE", unclassed: true }),
    action({ id: "events-v3__b", method: "POST", description: "Send an SMS", unclassed: true }),
    action({ id: "events-v3__c", method: "POST", description: "List each payment", unclassed: true }),
  ]) {
    const [out] = classWrites([a], { [a.id]: classed({ class: "read", confirm: false }) }, new Set());
    assert.equal(out.unclassed, undefined);
    assert.equal(inferActionRisk(out).requiresConfirmation, true, a.id);
  }
});

test("a class that asks gates the write by what it does, whatever its description says", () => {
  const kind = { send: "external_send", money: "billing", delete: "delete" } as const;
  for (const c of ["send", "money", "delete", "access", "write"] as const) {
    const a = action({ id: `events-v3__${c}`, method: "POST", description: "Update a session", unclassed: true });
    const [out] = classWrites([a], { [a.id]: classed({ class: c }) }, new Set());
    const risk = inferActionRisk(out);
    assert.equal(risk.requiresConfirmation, true, c);
    if (c in kind) assert.ok(risk.kinds.includes(kind[c as keyof typeof kind]), c);
  }
});

test("a class can gate a GET that changes something", () => {
  const a = action({ id: "events-v3__start", method: "GET", description: "Get a thing" });
  const [out] = classWrites([a], { [a.id]: classed({ class: "send" }) }, new Set());
  assert.equal(inferActionRisk(out).requiresConfirmation, true);
});

test("classing fails closed: an unknown id, or a class that has a consequence with confirm:false, is refused", () => {
  const a = action({ id: "events-v3__a", method: "POST" });
  assert.throws(() => classWrites([a], { "events-v3__typo": classed({ class: "read", confirm: false }) }, new Set()), /events-v3__typo/);
  for (const c of ["send", "money", "delete", "access"] as const)
    assert.throws(() => classWrites([a], { [a.id]: classed({ class: c, confirm: false }) }, new Set()), /confirm:false/, c);
});

test("an unclassed write gates its twin at the same method and path too", () => {
  const v3 = action({ id: "links-v3__move", method: "POST", path: "/links/move", unclassed: true });
  const dated = action({ id: "links__move", method: "POST", path: "/links/move" });
  assert.equal(inferActionRisk(dated, [v3, dated]).requiresConfirmation, true);
});

test("gate-diff counts the new writes that ask, and names the ones a person let through", () => {
  const cat = (actions: CatalogAction[]): Catalog => ({ generatedAt: "", baseUrl: "", totalActions: actions.length, categories: [], actions });
  const d = gateDiff(cat([]), cat([
    action({ id: "x-v3__new", method: "PUT", path: "/a", unclassed: true }),
    action({ id: "x-v3__search", method: "POST", path: "/b" }),
    action({ id: "x-v3__loose", method: "POST", path: "/c" }),
  ]), { "x-v3__search": classed({ class: "read", confirm: false }) });
  assert.deepEqual(d.newWrites.map((w) => w.id), ["x-v3__loose"]);
  assert.deepEqual(d.classedOpen.map((w) => w.id), ["x-v3__search"]);
  assert.deepEqual(d.unclassed, ["x-v3__new"]);
});

test("on the shipped catalogue no write is unclassed and ungated", () => {
  const c = shipped();
  for (const a of c.actions.filter((x) => x.unclassed)) {
    assert.notEqual(a.method, "GET", a.id);
    assert.equal(inferActionRisk(a, c.actions).requiresConfirmation, true, a.id);
  }
});

test("the shipped catalogue carries every class in data/classed-writes.json, and only a read goes without asking", () => {
  const c = shipped(); const classes = shippedClasses(); const byId = new Map(c.actions.map((a) => [a.id, a]));
  for (const [id, w] of Object.entries(classes)) {
    const a = byId.get(id);
    assert.ok(a, `${id} is in the catalogue`);
    assert.equal(a.unclassed, undefined, id);
    assert.deepEqual(a.classed, { class: w.class, confirm: w.confirm }, id);
    assert.ok(w.why && w.by && /^\d{4}-\d\d-\d\d$/.test(w.date), `${id} says why, by whom and when`);
    if (!w.confirm) assert.equal(w.class, "read", `${id}: only a read is let through`);
    else assert.equal(inferActionRisk(a, c.actions).requiresConfirmation, true, id);
  }
  for (const a of c.actions) if (a.classed) assert.ok(classes[a.id], `${a.id} has a class with no entry`);
});

test("every new write, called without confirm, sends nothing and answers confirmation_required", async () => {
  const c = shipped(); const tools = new Map<string, any>(); let sent = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { sent++; return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); }) as typeof fetch;
  try {
    registerTools({ registerTool: (n: string, _m: unknown, h: any) => tools.set(n, h) } as never, {
      catalog: c, searchIndex: buildSearchIndex(c.actions, {}), actionById: new Map(c.actions.map((a) => [a.id, a])),
      categorySummary: "", getToken: () => "pit-test", rateLimiter: { check: () => true } as never, actionTips: {},
    });
    const writes = c.actions.filter((a) => a.unclassed || a.classed?.confirm);
    assert.ok(writes.length >= 122, String(writes.length));
    for (const a of writes) {
      const params = Object.fromEntries(a.parameters.filter((p) => p.in === "path").map((p) => [p.name, "x1"]));
      const r = await tools.get("execute_action")({ action_id: a.id, params, result_offset: 0 });
      assert.equal(r.structuredContent.status, "confirmation_required", a.id);
    }
    assert.equal(sent, 0);
  } finally { globalThis.fetch = realFetch; }
});
