// bl-1593 (2026-12-23): GHL's specs wrap a nested object in `allOf`, put a list's form behind a `$ref`, and offer alternatives
// with `oneOf`. The builder read none of them: `recipients` of a campaign was shown as "string" with one example, and an agent
// had to guess the rest. The catalogue carries the whole form now.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import { PER_HIT, WHOLE, partAt, shorten } from "../src/forms.js";
import { buildSearchIndex } from "../src/search.js";
import { registerTools } from "../src/tools.js";
import { extractActions } from "../scripts/build-catalog.js";
import type { Catalog, CatalogAction } from "../src/types.js";

type Form = { type?: string | string[]; description?: string; example?: unknown; enum?: unknown[]; default?: unknown; required?: string[];
  properties?: Record<string, Form>; items?: Form; oneOf?: Form[]; anyOf?: Form[]; allOf?: unknown; $ref?: unknown; [k: string]: any };
const c: Catalog = applyCatalogOverrides(JSON.parse(readFileSync(new URL("../data/catalog.json", import.meta.url), "utf8")));
const bodyOf = (id: string) => { const a = c.actions.find((x) => x.id === id); assert.ok(a, id); return a.requestBody!.schema as Form; };
function each(f: Form, at: string, see: (f: Form, at: string) => void) {
  see(f, at);
  for (const [k, v] of Object.entries(f.properties ?? {})) each(v, `${at}.${k}`, see);
  if (f.items) each(f.items, `${at}[]`, see);
  for (const v of [...(f.oneOf ?? []), ...(f.anyOf ?? [])]) each(v, at, see);
  if (f.additionalProperties && typeof f.additionalProperties === "object") each(f.additionalProperties, `${at}.*`, see);
}
const everyForm = (see: (f: Form, at: string, a: CatalogAction) => void) => { for (const a of c.actions) if (a.requestBody) each(a.requestBody.schema as Form, a.id, (f, at) => see(f, at, a)); };

test("no field with an object or a list as its example is shown as text, except the one where GHL's page itself says text", () => {
  const found: string[] = [];
  everyForm((f, at) => { if (f.example && typeof f.example === "object" && ["string", "number", "integer", "boolean"].includes(f.type as string)) found.push(at); });
  assert.deepEqual(found.sort(), ["payments-v3__create-integration provider.provider", "payments__create-integration provider.provider"]);
  for (const at of found) assert.deepEqual(bodyOf(at.split(".")[0]).properties!.provider.enum, ["authorize-net", "nmi"]);
});

test("no form is left behind a reference, and nothing is a list of parts to put together", () => {
  const wrong: string[] = [];
  everyForm((f, at) => { if (f.$ref !== undefined || f.allOf !== undefined) wrong.push(at); });
  assert.deepEqual(wrong, []);
});

test("a campaign shows who gets it, and that the list is frozen when it is scheduled", () => {
  const f = bodyOf("emails-v3__schedule-campaign").properties!;
  assert.deepEqual([f.recipients.type, f.recipients.required], ["object", ["type"]]);
  assert.ok(f.recipients.properties!.type.enum!.includes("smart_list"));
  assert.equal(f.recipients.properties!.freezeList.default, true);
  assert.deepEqual(f.recipients.properties!.conditions.items!.properties!.kind.enum, ["contact", "tag", "smart_list", "segment"]);
  assert.deepEqual(f.scheduleConfig.properties!.batch.properties!.intervalUnit.enum, ["minutes", "hours", "days"]);
});

test("a social post, a price inside a service variation and a list of alternatives show their fields", () => {
  const post = bodyOf("social-planner-v3__create-post").properties!;
  assert.ok(post.postApprovalDetails.properties!.approvalStatus.enum!.includes("pending"));
  assert.equal(post.communityPostDetails.properties!.notifyAllGroupMembers.type, "boolean");
  assert.equal(post.media.items!.properties!.url.type, "string");
  assert.ok(bodyOf("calendars-v3__create-service-catalog").properties!.variations.items!.properties!.payment.properties!.amount);
  assert.ok(bodyOf("voice-ai-v3__create-action").properties!.actionParameters.oneOf!.length > 5);
});

const build = (schema: unknown, schemas: Record<string, unknown> = {}) => extractActions({ paths: { "/x": { post: { operationId: "x", requestBody: { content: { "application/json": { schema } } } } } }, components: { schemas } }, "t")[0].requestBody!.schema as Form;
const ref = (n: string) => ({ $ref: `#/components/schemas/${n}` });

test("the builder follows references, joins parts, and keeps what the caller must know", () => {
  const f = build(ref("Body"), {
    Body: { type: "object", required: ["who"], properties: {
      who: { description: "Who gets it", example: { type: "tag" }, allOf: [ref("Who")] },
      list: { type: "array", items: ref("Row") }, mode: { allOf: [ref("Mode")], default: "slow" }, either: { oneOf: [ref("Row"), { type: "string" }, { title: "Mine", type: "object", properties: { row: ref("Row") } }] }, map: { type: "object", additionalProperties: ref("Row") },
      loose: { description: "No type named" }, any: { description: "By the kind of field", example: "Gold" }, label: { type: "string", example: { a: 1 } }, name: { type: "object", example: "student" }, when: { type: "string", format: "date-time", nullable: true, deprecated: true },
    } },
    Who: { type: "object", title: "WhoDto", required: ["type"], properties: { type: { type: "string", enum: ["tag", "all"] }, freeze: { type: "boolean", default: true } } },
    Row: { type: "object", title: "RowDto", required: ["id"], properties: { id: { type: "string" }, deep: { type: "object", properties: { a: { type: "object", properties: { b: { type: "object", properties: { c: { type: "number", maximum: 5 } } } } } } } } },
    Mode: { type: "string", enum: ["slow", "fast"] },
  });
  const p = f.properties!;
  assert.deepEqual(f.required, ["who"]);
  assert.deepEqual(p.who, { type: "object", description: "Who gets it", example: { type: "tag" }, properties: { type: { type: "string", enum: ["tag", "all"] }, freeze: { type: "boolean", default: true } }, required: ["type"] });
  assert.deepEqual(p.mode, { type: "string", enum: ["slow", "fast"], default: "slow" });
  assert.equal(p.list.items!.properties!.deep.properties!.a.properties!.b.properties!.c.maximum, 5, "however deep");
  assert.deepEqual([p.either.type, ...p.either.oneOf!.map((x) => [x.title, x.type])], [undefined, ["RowDto", "object"], [undefined, "string"], ["Mine", "object"]], "the title tells alternatives apart");
  assert.deepEqual([p.list.items!.title, p.either.oneOf![2].properties!.row.title], [undefined, undefined], "elsewhere it only names GHL's class");
  assert.deepEqual((p.map.additionalProperties as Form).required, ["id"]);
  assert.deepEqual(p.loose, { description: "No type named" }, "no invented type");
  assert.deepEqual(p.any, { description: "By the kind of field", example: "Gold" }, "one example does not make a type");
  assert.equal(p.label.type, "string", "the type that the page names");
  assert.deepEqual(p.name, { example: "student" }, "\"object\" would be wrong, and nobody says what is right");
  assert.deepEqual(p.when, { type: "string", format: "date-time", nullable: true, deprecated: true });
});

test("what the page says about the whole form is kept", () => {
  assert.equal(build({ type: "object", description: "Give b when a is true.", example: { a: true }, properties: { a: { type: "boolean" } } }).description, "Give b when a is true.");
  for (const id of ["projects-v3__create-projects-space", "projects__create-projects-space-list"]) assert.match(bodyOf(id).description!, /`isPrivate` is true, send a non-empty `userIds`/);
  assert.equal(c.actions.filter((a) => (a.requestBody?.schema as Form | undefined)?.description).length, 19);
});

test("the value of a ticket's own field has no type: it depends on the field", () => {
  const forms = c.actions.filter((a) => /^\/ticketing\/tickets(\/\{\w+\})?$/.test(a.path) && a.requestBody).map((a) => bodyOf(a.id).properties!.customFields.items!.properties!.value);
  assert.equal(forms.length, 2);
  for (const f of forms) assert.deepEqual([f.type, f.example], [undefined, "Gold"]);
});

test("a stage of a pipeline shows its colour and its charts, and our proven rules about it", () => {
  const actions = c.actions.filter((a) => ["POST /opportunities/pipelines", "PUT /opportunities/pipelines/{pipelineId}"].includes(`${a.method} ${a.path}`));
  assert.equal(actions.length, 4);
  for (const a of actions) {
    const stage = bodyOf(a.id).properties!.stages.items!;
    assert.deepEqual([stage.properties!.color?.type, stage.properties!.showInFunnel?.type, stage.properties!.showInPieChart?.type], ["string", "boolean", "boolean"], a.id);
    assert.match(stage.properties!.position.description!, /0-based/); assert.match(stage.properties!.stageWinProbability.description!, /EVERY stage/);
    assert.deepEqual(stage.required, ["name", "position"]);
  }
});

test("a form that contains itself ends", () => {
  const f = build(ref("Node"), { Node: { type: "object", properties: { id: { type: "string" }, children: { type: "array", description: "Inner nodes", items: ref("Node") } } } });
  assert.equal(f.properties!.children.description, "Inner nodes");
  assert.deepEqual(f.properties!.children.items, { type: "object", description: "The same form as Node above, which contains itself." });
});

const answer = (() => {
  const tools = new Map<string, any>();
  registerTools({ registerTool: (n: string, _m: unknown, h: any) => tools.set(n, h) } as never, {
    catalog: c, searchIndex: buildSearchIndex(c.actions, {}), actionById: new Map(c.actions.map((a) => [a.id, a])),
    categorySummary: "", getToken: () => "pit-test", rateLimiter: { check: () => true } as never, actionTips: {},
  });
  return async (name: string, args: object) => (await tools.get(name)(args)).structuredContent;
})();

test("a long form is shortened: each part that is left out names its fields and how to read it, and reading it gives all of it", async () => {
  const id = "social-planner-v3__createQueueItem"; const whole = bodyOf(id);
  const said = (await answer("describe_action", { action_id: id })).requestBody;
  assert.ok(JSON.stringify(whole).length > 30_000 && JSON.stringify(said).length < 15_000);
  assert.ok(said.shortened.includes("modifiedPostPayload.instagramPostDetails"), String(said.shortened));
  for (const path of said.shortened) {
    const stub = path.split(".").reduce((f: Form, k: string) => (f.properties ?? f.items?.properties)[k], said.schema);
    assert.equal(stub.shortened, `describe_action with field: "${path}"`);
    assert.ok(stub.fields?.length || stub.alternatives?.length, path);
    const part = await answer("describe_action", { action_id: id, field: path });
    assert.deepEqual(part.form, partAt(whole, path), path);
  }
  assert.deepEqual(said.schema.properties.modifiedPostPayload.properties.media.fields.slice(0, 1), ["url*"], "a required field carries a star");
});

test("a short form is whole, and an unknown part is named as such", async () => {
  const id = "emails-v3__schedule-campaign";
  const said = (await answer("describe_action", { action_id: id })).requestBody;
  assert.deepEqual([said.shortened, said.schema], [undefined, bodyOf(id)]);
  const wrong = await answer("describe_action", { action_id: id, field: "recipient" });
  assert.match(wrong.error, /no field "recipient"/); assert.ok(wrong.fields.includes("recipients"));
  for (const [action_id, field] of [["contacts__get-contact", "x"], [id, "constructor"], [id, "recipients.constructor"], [id, "recipients.type.x"]])
    assert.match((await answer("describe_action", { action_id, field })).error, /no field/, field);
});

test("alternatives have numbers and GHL's name for each", async () => {
  const id = "voice-ai-v3__create-action"; const all = bodyOf(id).properties!.actionParameters.oneOf!;
  assert.deepEqual((await answer("describe_action", { action_id: id, field: "actionParameters.7" })).form, all[6]);
  const said = (await answer("describe_action", { action_id: id })).requestBody;
  assert.equal(said.schema.properties.actionParameters.oneOf.length, all.length, "none is dropped");
  const accounts = c.actions.filter((a) => a.path === "/social-media-posting/oauth/{locationId}/{platform}/accounts/{accountId}" && a.requestBody);
  assert.ok(accounts.length);
  for (const a of accounts) assert.deepEqual(bodyOf(a.id).oneOf!.map((f) => f.title).slice(0, 4), ["Facebook", "Instagram", "Linkedin", "Google Business Account"]);
  const cut = shorten({ type: "object", properties: { actionParameters: { oneOf: all } } }, 1500).form.properties.actionParameters.alternatives;
  assert.match(cut[6], /^7 CustomActionParameters: \w/); assert.equal(cut.length, all.length);
});

test("shortening never drops or renames a field, at any size, for any command", () => {
  const names = (f: Form): unknown => (f.shortened ? "…" : Object.fromEntries(Object.entries({ ...f.properties, ...f.items?.properties }).map(([k, v]) => [k, names(v as Form)])));
  const covers = (short: any, long: any): boolean => short === "…" || (Object.keys(short).join() === Object.keys(long).join() && Object.keys(short).every((k) => covers(short[k], long[k])));
  for (const a of c.actions) if (a.requestBody) for (const budget of [PER_HIT, WHOLE]) {
    const f = a.requestBody.schema as Form; const before = JSON.stringify(f); const s = shorten(f, budget);
    assert.ok(covers(names(s.form), names(f)), `${a.id} ${budget}`);
    assert.ok(JSON.stringify(s.form).length <= before.length, `${a.id} ${budget}: not longer`);
    assert.equal(JSON.stringify(f), before, `${a.id}: the catalogue itself does not change`);
    for (const path of s.cut) assert.ok(partAt(f, path), `${a.id} ${path}`);
  }
});

test("a search with compact=false names the nested parts instead of printing them ten times", async () => {
  const hits = (await answer("search_actions", { intent: "create a social media post", offset: 0, limit: 10, compact: false })).results;
  const post = hits.find((h: { id: string }) => h.id === "social-planner-v3__create-post");
  assert.ok(JSON.stringify(bodyOf(post.id)).length > 2.5 * JSON.stringify(post.requestBody).length);
  assert.ok(post.requestBody.schema.properties.instagramPostDetails.fields.includes("trialReel"));
});
