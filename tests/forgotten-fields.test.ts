// Fields that HighLevel asks for and its page does not name: the catalogue as the server loads it says that they are needed, once each, on every version.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { applyCatalogOverrides, withForgotten, withRightBody } from "../src/catalog-overrides.js";
import type { Catalog } from "../src/types.js";

const load = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8")) as Catalog;
const old = applyCatalogOverrides(load("catalog.json")), v4 = load("catalog-v4.json");
const slot = (path: string) => path.replace(/\{[^}]*\}/g, "{}");

for (const [path, field, words] of [
  ["/payments/orders", "altType", ["location"]],
  ["/payments/orders/{}", "altType", ["location"]],
  ["/products/reviews", "status", ["pending", "approved", "unapproved", "deleted"]],
] as const) {
  test(`GET ${path} says that it needs ${field}`, () => {
    const both = [...old.actions, ...v4.actions.map(withForgotten)].filter((a) => a.method === "GET" && slot(a.path) === path);
    assert.ok(both.length >= 2, `${both.length} commands`);
    for (const a of both) {
      const p = a.parameters.filter((x) => x.name === field);
      assert.equal(p.length, 1, a.id); assert.equal(p[0].required, true, a.id); assert.equal(p[0].in, "query", a.id);
      assert.deepEqual((p[0] as { enum?: string[] }).enum, [...words], a.id);
    }
  });
}
test("the count of the reviews and the writes stay as they are", () => {
  for (const a of old.actions.filter((x) => slot(x.path).startsWith("/products/reviews") && !(x.method === "GET" && slot(x.path) === "/products/reviews"))) assert.deepEqual(withForgotten(a), a, a.id);
});
test("a price says that its files are objects, on every version", () => {
  const both = [...old.actions, ...v4.actions.map(withRightBody)].filter((a) => (a.requestBody?.schema?.properties as Record<string, unknown> | undefined)?.digitalDelivery); assert.equal(both.length, 6);
  for (const a of both) { const f = (a.requestBody!.schema!.properties as Record<string, { items: { type: string; required: string[] } }>).digitalDelivery; assert.equal(f.items.type, "object", a.id); assert.deepEqual(f.items.required, ["id", "name", "url", "type"], a.id); }
});
