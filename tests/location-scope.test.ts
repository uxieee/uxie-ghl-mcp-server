// 2026-12-22 (review of the rebuilt catalogue): GHL_ALLOWED_LOCATIONS chose the token, but a call could still name other
// sub-accounts inside its body: `locationIds` of a pipeline copy or a user, or a phone number keyed by location id.
import test from "node:test";
import assert from "node:assert/strict";
import { AccountsRegistry, locationIdsIn } from "../src/accounts.js";
import { buildSearchIndex } from "../src/search.js";
import { registerTools } from "../src/tools.js";
import type { CatalogAction } from "../src/types.js";

const A = "aaaaaaaaaaaaaaaaaaa1", B = "bbbbbbbbbbbbbbbbbbb2", C = "ccccccccccccccccccc3";

test("locationIdsIn finds the sub-accounts a call names at any depth, and no look-alike", () => {
  const found = (v: unknown) => locationIdsIn(v).sort();
  assert.deepEqual(found({ locationIds: [A, B] }), [A, B]);
  assert.deepEqual(found({ user: { access: [{ locationIds: [B] }] } }), [B]);
  assert.deepEqual(found({ location_id: A, share_location_id: `${B},${C}` }), [A, B, C]);
  assert.deepEqual(found({ locationIds: JSON.stringify([B]) }), [B], "a list written as text");
  assert.deepEqual(found({ twilioPhone: { [B]: "+15550100" } }), [B], "keyed by location id");
  assert.deepEqual(found({ altId: B, altType: "location" }), [B]);
  assert.deepEqual(found({ locations: [B], showOnLocation: true }), [B], "the list of a custom menu");
  assert.deepEqual(found({ showToAllLocations: true }), ["all sub-accounts"]);
  assert.deepEqual(found({ altId: "mail-1", serviceLocationId: "s1", meetingLocationId: "default", threadLocationId: "123456", locations: ["1014044"], locationName: "x" }), []);
});

function server(opts: { accounts?: AccountsRegistry; allowedLocations?: string[] }) {
  const act = (id: string, path: string, params: CatalogAction["parameters"] = []): CatalogAction => ({ id, category: id.split("__")[0], method: "POST", path, summary: "", description: "",
    tags: [], scopes: [], parameters: params, versionHeader: "v3", requestBody: { required: true, contentType: "application/json", schema: { type: "object", properties: { locationIds: { type: "array" } } } } });
  const actions = [act("opportunities-v3__duplicate-pipeline", "/opportunities/pipelines/{pipelineId}/duplicate", [{ name: "pipelineId", in: "path", required: true, description: "", type: "string" }])];
  const tools = new Map<string, any>();
  registerTools({ registerTool: (n: string, _m: unknown, h: any) => tools.set(n, h) } as never, {
    catalog: { generatedAt: "", baseUrl: "https://x.test", totalActions: 1, categories: [], actions }, searchIndex: buildSearchIndex(actions, {}), actionById: new Map(actions.map((a) => [a.id, a])),
    categorySummary: "", getToken: () => "pit-test", rateLimiter: { check: () => true } as never, actionTips: {}, ...opts,
  });
  return (params: Record<string, unknown>, more = {}) => tools.get("execute_action")({ action_id: actions[0].id, params: { pipelineId: "p1", ...params }, result_offset: 0, ...more });
}

test("a call that names a sub-account outside GHL_ALLOWED_LOCATIONS is refused, even confirmed or as a preview; inside it runs", async () => {
  const file = { accounts: [A, B, C].map((id) => ({ id, name: id, token: `pit-${id}` })) };
  const realFetch = globalThis.fetch; let sent = 0;
  globalThis.fetch = (async () => { sent++; return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); }) as typeof fetch;
  try {
    for (const run of [server({ accounts: new AccountsRegistry(file, [A, B]) }), server({ allowedLocations: [A, B] })]) {
      for (const more of [{ confirm: true, locationId: A }, { dry_run: true, locationId: A }]) {
        const r = await run({ name: "n", locationIds: [B, C] }, more);
        assert.equal(r.isError, true); assert.match(r.structuredContent.error, new RegExp(`GHL_ALLOWED_LOCATIONS.*${C}`)); assert.doesNotMatch(r.structuredContent.error, new RegExp(`${B}`));
      }
      assert.equal(sent, 0, "nothing was sent, not even a check of the token");
      const deep = await run({ name: "n", options: [{ target: { locationIds: [C] } }] }, { confirm: true, locationId: A });
      assert.equal(deep.isError, true);
      const ok = await run({ name: "n", locationIds: [B] }, { confirm: true, locationId: A });
      assert.notEqual(ok.isError, true); assert.ok(sent > 0); sent = 0;
    }
    const free = await server({ accounts: new AccountsRegistry(file) })({ name: "n", locationIds: [C] }, { confirm: true, locationId: A });
    assert.notEqual(free.isError, true, "without the setting nothing changes");
  } finally { globalThis.fetch = realFetch; }
});
