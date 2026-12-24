// bl-1618, proven live 2026-12-24 in an account in Asia/Manila: an invoice stores its issue date as the first moment and its due date as
// the last moment of the day in the time zone of the ACCOUNT. Who cuts that to ten characters and sends it back moves a date by a day.
import test from "node:test";
import assert from "node:assert/strict";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import { objectQuestion } from "../src/name-question.js";
import { formHead } from "../src/form-head.js";
import { c, byId } from "./fixtures/send-world.js";

const at = (method: string, path: string) => c.actions.filter((a) => a.method === method && a.path === path);
test("the commands with an issue date say what GHL makes of it, each by what is known", () => {
  for (const [method, path] of [["POST", "/invoices/"], ["PUT", "/invoices/{invoiceId}"]]) { const all = at(method, path); assert.ok(all.length >= 2, path); for (const a of all) { assert.match(a.description, /stores issueDate as the first and dueDate as the last moment of that day in the time zone of the sub-account/, a.id); assert.match(a.description, /send back the day in that zone, never the first ten characters/, a.id); assert.doesNotMatch(a.description, /not tried/, a.id); } }
  for (const [method, path, second] of [["POST", "/invoices/text2pay", "dueDate"], ["POST", "/invoices/estimate", "expiryDate"], ["PUT", "/invoices/estimate/{estimateId}", "expiryDate"]]) { const all = at(method, path); assert.ok(all.length >= 2, path); for (const a of all) { assert.match(a.description, new RegExp(`issueDate and ${second} .*An invoice stores .*not tried`), a.id); } }
  const said = c.actions.filter((a) => /in the time zone of the sub-account/.test(a.description)); assert.deepEqual([...new Set(said.map((a) => `${a.method} ${a.path}`))].sort(), ["POST /invoices/", "POST /invoices/estimate", "POST /invoices/text2pay", "PUT /invoices/estimate/{estimateId}", "PUT /invoices/{invoiceId}"]);
  const dates = c.actions.filter((a) => a.method !== "GET" && "issueDate" in ((a.requestBody?.schema?.properties ?? {}) as object)); assert.deepEqual(dates.filter((a) => !said.includes(a)).map((a) => a.id), [], "every command with an issue date says it");
  assert.deepEqual(applyCatalogOverrides(c).actions.map((a) => a.description), c.actions.map((a) => a.description), "said once, also when the catalogue already holds it"); assert.match(byId.get("invoices-v3__update-invoice")!.description, /^API to update invoice by invoice id/);
});

const UPDATE = byId.get("invoices-v3__update-invoice")!;
async function ask(stored: object, sent: object) {
  let reads = 0; const values = { invoiceId: "i1", altId: "loc1", altType: "location", name: "Bill", ...sent };
  const brief = await objectQuestion(UPDATE, c.actions, "loc1").ask(values, async () => { reads++; return { status: 200, data: { _id: "i1", altId: "loc1", name: "Bill", ...stored } }; }, 0, (id) => id === "loc1") as any;
  return { reads, adds: String(brief.adds), third: formHead({ action: UPDATE, values, brief, name: "Bella", id: "loc1", told: "loc1", what: "Changes an invoice: what the customer has to pay.", kind: "money", restores: false, more: 0 })[2] };
}
const MANILA = { issueDate: "2026-12-23T16:00:00.000Z", dueDate: "2027-01-07T15:59:59.999Z" }, NEW_YORK = { issueDate: "2026-12-24T05:00:00.000Z", dueDate: "2027-01-08T04:59:59.999Z" };
test("the form says when a day that was only cut out of the stored moment moves the date; from the read that it makes anyway", async () => {
  const cut = await ask(MANILA, { issueDate: "2026-12-23", dueDate: "2027-01-07" }); assert.equal(cut.reads, 1); assert.match(cut.third, /Moves the issue date one day back, from 2026-12-24/); assert.doesNotMatch(cut.third, /due date one day/); assert.match(cut.adds, /issueDate "2026-12-23" is one day before the day that GHL has stored, 2026-12-24 in the time zone of the sub-account/);
  const west = await ask(NEW_YORK, { issueDate: "2026-12-24", dueDate: "2027-01-08" }); assert.match(west.third, /Moves the due date one day on, from 2027-01-07/); assert.doesNotMatch(west.third, /issue date one day/);
  const india = await ask({ issueDate: "2026-12-23T18:30:00.000Z" }, { issueDate: "2026-12-23" }); assert.match(india.third, /issue date one day back, from 2026-12-24/);
});
test("it says nothing when the days stay, when they move on purpose, when the zone cannot be told, or when the stored value is another thing", async () => {
  for (const [stored, sent] of [[MANILA, { issueDate: "2026-12-24", dueDate: "2027-01-07" }], [NEW_YORK, { issueDate: "2026-12-24", dueDate: "2027-01-07" }], [MANILA, { issueDate: "2026-12-25" }], [MANILA, { issueDate: "2026-12-20", dueDate: "2027-01-08" }], [MANILA, {}], [{}, { issueDate: "2026-12-23" }],
    [{ issueDate: "2026-12-23T00:00:00.000Z", dueDate: "2027-01-07T23:59:59.999Z" }, { issueDate: "2026-12-23", dueDate: "2027-01-07" }], [{ issueDate: "2026-12-23T11:00:00.000Z" }, { issueDate: "2026-12-23" }], [{ issueDate: "2026-12-23T16:20:31.123Z" }, { issueDate: "2026-12-23" }], [{ issueDate: "2026-12-23" }, { issueDate: "2026-12-23" }], [{ issueDate: 5 }, { issueDate: "2026-12-23" }], [MANILA, { issueDate: 20261223 }]] as [object, object][]) { const r = await ask(stored, sent); assert.doesNotMatch(r.third + r.adds, /one day/, JSON.stringify([stored, sent])); }
  const other = byId.get("invoices-v3__update-estimate")!; const b = await objectQuestion(other, c.actions, "loc1").ask({ estimateId: "e1", altId: "loc1", altType: "location", issueDate: "2026-12-23" }, async () => ({ status: 200, data: { _id: "e1", altId: "loc1", ...MANILA } }), 0, () => true) as any; assert.doesNotMatch(String(b.adds), /one day/, "nobody knows how an estimate stores it");
});
