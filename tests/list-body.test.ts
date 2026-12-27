// A route whose body is a list (the notifications of a calendar) gets a list. An object there is refused by HighLevel.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { executeAction, previewActionRequest } from "../src/executor.js";
import type { CatalogAction } from "../src/types.js";

const catalog = JSON.parse(readFileSync(new URL("../data/catalog.json", import.meta.url), "utf8")) as { actions: CatalogAction[] };
const byId = (id: string) => catalog.actions.find((a) => a.id === id)!;
const NOTICE = { receiverType: "contact", channel: "email", notificationType: "confirmation" };
const sent = async (id: string, params: Record<string, unknown>) => {
  let body: unknown;
  const fetchImpl = (async (_url: unknown, init: RequestInit) => { body = JSON.parse(String(init.body)); return new Response("[]", { status: 201, headers: { "content-type": "application/json" } }); }) as typeof fetch;
  await executeAction(byId(id), params, "pit-test", undefined, { fetchImpl } as never);
  return body;
};

for (const id of ["calendars-v3__create-event-notification", "calendars__create-event-notification"]) {
  test(`${id}: the list goes out as a list, however the call names it`, async () => {
    const calendarId = "Calendar000000000001";
    assert.deepEqual(await sent(id, { calendarId, body: [NOTICE] }), [NOTICE]);
    assert.deepEqual(await sent(id, { calendarId, items: [NOTICE, NOTICE] }), [NOTICE, NOTICE]);
    assert.deepEqual(await sent(id, { calendarId, body: NOTICE }), [NOTICE]);
    assert.deepEqual(await sent(id, { calendarId, ...NOTICE }), [NOTICE]);
  });
}
test("the preview says that a list goes out, and names what is in it", () => {
  const p = previewActionRequest(byId("calendars-v3__create-event-notification"), { calendarId: "Calendar000000000001", body: [NOTICE] });
  assert.deepEqual(p.body, { body: [NOTICE] });
  assert.ok(p.warnings?.some((w) => /takes a list.*1 entry/.test(w)));
});
test("every other route still gets an object, also when a field is called items or body", async () => {
  assert.deepEqual(await sent("contacts__create-contact", { locationId: "L", items: [1] }), { locationId: "L", items: [1] });
});
test("a list beside other fields is refused, and nothing goes out", async () => {
  for (const more of [{ body: [NOTICE], locationId: "L" }, { items: [NOTICE], channel: "email" }, { body: [NOTICE], items: [NOTICE] }, { body: "x" }]) await assert.rejects(sent("calendars-v3__create-event-notification", { calendarId: "Calendar000000000001", ...more }), /takes a list alone/);
});
