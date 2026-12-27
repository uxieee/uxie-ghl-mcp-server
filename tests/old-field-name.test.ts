// HighLevel ignores the old name of a value in a deal from version 3 on, and says yes all the same. The server refuses such a call.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { executeAction, previewActionRequest } from "../src/executor.js";
import type { CatalogAction } from "../src/types.js";

const read = (f: string) => (JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8")) as { actions: CatalogAction[] }).actions;
const all = [...read("catalog.json"), ...read("catalog-v4.json")], byId = (id: string) => all.find((a) => a.id === id)!;
const deal = (field: Record<string, unknown>) => ({ id: "Deal0000000000000001", pipelineId: "Pipe0000000000000001", locationId: "Account0000000000001", name: "A deal", status: "open", customFields: [{ id: "Field000000000000001", ...field }] });

for (const id of ["opportunities-v3__create-opportunity", "opportunities-v3__update-opportunity", "opportunities-v4__create-opportunity", "opportunities-v4__update-opportunity"]) {
  test(`${id}: the old name is refused before anything goes out, and the right one goes`, async () => {
    let sent = 0;
    const fetchImpl = (async () => { sent++; return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); }) as typeof fetch;
    await assert.rejects(executeAction(byId(id), deal({ field_value: "x" }), "pit-test", undefined, { fetchImpl } as never), /fieldValue/);
    assert.throws(() => previewActionRequest(byId(id), deal({ field_value: "x", fieldValue: "x" })), /old name/);
    assert.equal(sent, 0);
    await executeAction(byId(id), deal({ fieldValue: "x" }), "pit-test", undefined, { fetchImpl } as never);
    assert.equal(sent, 1);
  });
}
test("a command that wants the old name keeps it, and one that still reads both is left alone", () => {
  for (const id of ["opportunities__create-opportunity", "opportunities-v3__Upsert-opportunity"]) assert.doesNotThrow(() => previewActionRequest(byId(id), deal({ field_value: "x" })), id);
});
