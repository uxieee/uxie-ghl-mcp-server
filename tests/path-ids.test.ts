// 2026-12-23: fetch folds "." and ".." in a path away. With such an id, `PUT /invoices/estimate/template/{templateId}` went to
// `PUT /invoices/{invoiceId}`: a call that does not ask reached the address of one that does.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import { previewActionRequest } from "../src/executor.js";
import { registerTools } from "../src/tools.js";
import { buildSearchIndex } from "../src/search.js";
import type { Catalog } from "../src/types.js";

const c: Catalog = applyCatalogOverrides(JSON.parse(readFileSync(new URL("../data/catalog.json", import.meta.url), "utf8")));
const BAD = [".", "..", "%2e", "%2E%2e", ".%2e", "%252e%252e", " .. ", "", "  ", "../x", "x/../y", "x%2F..%2Fy", "x\\..\\y", [".."]];

test("a path id that is blank or a step to another folder is refused, for every call with an id", () => {
  for (const a of c.actions) {
    const ids = a.parameters.filter((p) => p.in === "path").map((p) => p.name);
    for (const name of ids) for (const bad of BAD)
      assert.throws(() => previewActionRequest(a, { ...Object.fromEntries(ids.map((i) => [i, "x1"])), [name]: bad }), /Not an id/, `${a.id} ${name}=${JSON.stringify(bad)}`);
  }
});

test("an id with dots inside, and an old name of an id, still work", () => {
  const a = c.actions.find((x) => x.id === "contacts__update-contact")!;
  for (const id of ["abc.def", "...", "v1..2", "a%2Fb", "x y", "50%"]) assert.ok(previewActionRequest(a, { contactId: id }).url.endsWith(`/contacts/${encodeURIComponent(id)}`), id);
  const old = c.actions.find((x) => Object.keys(x.paramAliases ?? {}).length)!; const [from, to] = Object.entries(old.paramAliases!)[0];
  const rest = Object.fromEntries(old.parameters.filter((p) => p.in === "path" && p.name !== to).map((p) => [p.name, "x1"]));
  assert.throws(() => previewActionRequest(old, { ...rest, [from]: ".." }), /Not an id/);
});

test("the tool refuses it before anything is sent, with confirm and without", async () => {
  const tools = new Map<string, any>(); let sent = 0; const real = globalThis.fetch;
  globalThis.fetch = (async () => { sent++; return new Response("{}", { status: 200 }); }) as typeof fetch;
  try {
    registerTools({ registerTool: (n: string, _m: unknown, h: any) => tools.set(n, h) } as never, {
      catalog: c, searchIndex: buildSearchIndex(c.actions, {}), actionById: new Map(c.actions.map((a) => [a.id, a])),
      categorySummary: "", getToken: () => "pit-test", rateLimiter: { check: () => true } as never, actionTips: {},
    });
    for (const id of ["products-v3__update-display-priority", "social-planner-v3__get-comment-list", "contacts__update-contact", "contacts__get-contact"]) for (const confirm of [true, false]) {
      const a = c.actions.find((x) => x.id === id)!; assert.ok(a, id);
      const params = Object.fromEntries(a.parameters.filter((p) => p.in === "path").map((p) => [p.name, ".."]));
      const r = await tools.get("execute_action")({ action_id: id, params, confirm, result_offset: 0 });
      assert.equal(r.isError, true, id); assert.match(JSON.stringify(r.structuredContent), /Not an id/);
    }
    assert.equal(sent, 0);
  } finally { globalThis.fetch = real; }
});
