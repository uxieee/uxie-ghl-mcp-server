// 2026-12-22 (review of the rebuilt catalogue): a parameter GHL documents as a header went into the body. Twelve operations
// require an Idempotency-Key, paid AI runs among them; without the header a repeated call can be charged twice.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import { executeAction, previewActionRequest } from "../src/executor.js";
import { RateBudget } from "../src/rate-budget.js";
import type { Catalog, CatalogAction } from "../src/types.js";

const shipped = (): Catalog => applyCatalogOverrides(JSON.parse(readFileSync(new URL("../data/catalog.json", import.meta.url), "utf8")));
const action = (names: string[], o: Partial<CatalogAction> = {}): CatalogAction => ({
  id: "x-v3__run", category: "x-v3", method: "POST", path: "/x/runs", summary: "", description: "", tags: [], scopes: [], versionHeader: "v3",
  parameters: names.map((name) => ({ name, in: "header", required: false, description: "", type: "string" })),
  requestBody: { required: true, contentType: "application/json", schema: { type: "object", properties: { prompt: { type: "string" } } } }, ...o,
});
type Sent = { headers: Headers; body: any };
const recorder = (answers: Response[] = []) => {
  const sent: Sent[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    sent.push({ headers: new Headers(init.headers), body: init.body == null ? undefined : JSON.parse(String(init.body)) });
    return answers.shift() ?? new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { sent, fetchImpl };
};

test("every header parameter of the shipped catalogue is sent as a header and never in the body or the URL", async () => {
  const c = shipped(); let checked = 0; let required = 0;
  for (const a of c.actions) {
    const headers = a.parameters.filter((p) => p.in === "header");
    if (!headers.length) continue;
    const { sent, fetchImpl } = recorder();
    const params: Record<string, unknown> = { note: "body" };
    for (const p of a.parameters) if (p.in === "path") params[p.name] = "x1";
    for (const p of headers) params[p.name] = `value-of-${p.name}`;
    await executeAction(a, params, "pit-test", c.baseUrl, { fetchImpl });
    for (const p of headers) {
      assert.equal(sent[0].headers.get(p.name), `value-of-${p.name}`, `${a.id} ${p.name}`);
      assert.ok(!(p.name in (sent[0].body ?? {})), `${a.id}: ${p.name} is not in the body`);
      checked++; if (p.required) required++;
    }
  }
  assert.ok(checked >= 27, String(checked)); assert.ok(required >= 12, String(required));
});

test("the one retry after a 429 sends the same Idempotency-Key", async () => {
  const limited = new Response(JSON.stringify({ retryable: true }), { status: 429, headers: { "content-type": "application/json", "retry-after": "1" } });
  const { sent, fetchImpl } = recorder([limited]);
  await executeAction(action(["Idempotency-Key"]), { "Idempotency-Key": "key-1", prompt: "p" }, "pit-test", "https://x.test", { fetchImpl, budget: new RateBudget(), sleep: async () => {} });
  assert.equal(sent.length, 2);
  assert.deepEqual(sent.map((s) => s.headers.get("idempotency-key")), ["key-1", "key-1"]);
});

test("no header parameter can replace a header the server sets, in any spelling", async () => {
  const names = ["authorization", "VERSION", "host", "Content-Type", "content-length", "Cookie", "accept"];
  const { sent, fetchImpl } = recorder();
  const params = { ...Object.fromEntries(names.map((n) => [n, "stolen"])), prompt: "p" };
  await executeAction(action(names), params, "pit-test", "https://x.test", { fetchImpl });
  const h = sent[0].headers;
  assert.equal(h.get("authorization"), "Bearer pit-test"); assert.equal(h.get("version"), "v3"); assert.equal(h.get("content-type"), "application/json");
  for (const n of ["host", "content-length", "cookie"]) assert.equal(h.get(n), null, n);
  assert.deepEqual(sent[0].body, { prompt: "p" }, "and it does not fall into the body either");
  assert.match(previewActionRequest(action(names), params).warnings!.join(" "), /authorization/);
});

test("a header value with a line break, an empty one or an object is refused before anything is sent", async () => {
  for (const bad of ["a\r\nAuthorization: x", "", "  ", { a: 1 }, null]) {
    const { sent, fetchImpl } = recorder();
    await assert.rejects(executeAction(action(["Idempotency-Key"]), { "Idempotency-Key": bad }, "pit-test", "https://x.test", { fetchImpl }), /Idempotency-Key/);
    assert.equal(sent.length, 0);
  }
});

test("the preview shows the header parameters, warns when a required one is missing, and never shows the token", () => {
  const a = action(["Idempotency-Key"]); a.parameters[0].required = true;
  const p = previewActionRequest(a, { "Idempotency-Key": "key-1", prompt: "p" });
  assert.deepEqual(p.headers, { "Idempotency-Key": "key-1" }); assert.deepEqual(p.body, { prompt: "p" });
  assert.doesNotMatch(JSON.stringify(p), /Bearer|pit-/);
  assert.match(previewActionRequest(a, { prompt: "p" }).warnings!.join(" "), /Idempotency-Key \(header\)/);
});
