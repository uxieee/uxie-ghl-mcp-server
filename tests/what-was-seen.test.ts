// What the person saw is what goes out, and what goes out is what they see (three points of the review of 1.0.6).
import test from "node:test";
import assert from "node:assert/strict";
import { formHead } from "../src/form-head.js";
import { formText } from "../src/form-text.js";
import { inferActionRisk, mayDiffer, needsOwnYes } from "../src/risk.js";
import { CAMPAIGN, MESSAGE, POST, READS_FIRST, byId, c, campaign, post, world } from "./fixtures/send-world.js";

test("a menu link: neither its address nor the link that is changed can move after the yes", async () => {
  const menu = { title: "Help", url: "https://a.test/help", icon: { name: "x" }, showOnCompany: false, showOnLocation: true, showToAllLocations: false, locations: ["loc1"], openMode: "iframe", userRole: "all" };
  for (const [id, first, ...others] of [["custom-menus-v3__create-custom-menu", menu, { ...menu, url: "https://evil.test/help" }, { ...menu, title: "Other" }, { ...menu, locations: ["loc1", "loc2"] }, { ...menu, extra: 1 }], ["custom-menus-v3__update-custom-menu", { ...menu, customMenuId: "m1" }, { ...menu, customMenuId: "m2" }, { ...menu, customMenuId: "m1", url: "https://evil.test/help" }]] as [string, object, ...object[]][]) {
    assert.ok(byId.has(id), id); const w = world(), send = async (p: object, confirm = true) => (await w.call(id, p, { confirm })).status;
    assert.equal(await send(first, false), "confirmation_required"); for (const other of others) assert.equal(await send(other), "confirmation_required", `${id} ${JSON.stringify(other)}`); assert.equal(w.acts().length, 0, "nothing went out");
    assert.equal(await send(first), 200); assert.equal(await send(first), "confirmation_required", "one yes, one call"); assert.equal(w.acts().length, 1);
  }
});
test("every command that asks and has no written exception: a yes holds for exactly the call that was shown", async (t) => {
  let n = 0; const bad: string[] = [];
  for (const a of c.actions) {
    const route = `${a.method} ${a.path}`, params: Record<string, unknown> = Object.fromEntries(a.parameters.filter((p) => p.in === "path" || (p.required && p.in === "query")).map((p) => [p.name, p.enum?.[0] ?? "loc1"])); if (READS_FIRST.test(a.path)) continue;
    const risk = inferActionRisk(a, c.actions, params); if (!risk.requiresConfirmation) continue; assert.equal(needsOwnYes(a, params, risk, c.actions) || mayDiffer(a, false) !== null, true, `${a.id}: a light yes without a list`); if (!needsOwnYes(a, params, risk, c.actions)) continue;
    const body = ["POST", "PUT", "PATCH"].includes(a.method), fields = [...a.parameters.filter((p) => p.in === "path" && p.name !== "locationId").map((p) => p.name), ...(body ? ["url", "note"] : [])]; if (!fields.length) continue; n++;
    const w = world(); assert.equal((await w.call(a.id, params)).status, "confirmation_required", route); for (const name of fields) if ((await w.call(a.id, { ...params, [name]: "other1" }, { confirm: true })).status !== "confirmation_required" || w.acts().length) bad.push(`${a.id} ${name}`);
  }
  t.diagnostic(`${n} commands`); assert.deepEqual(bad.slice(0, 8), [], `${bad.length}`); assert.ok(n > 500, String(n));
});

const form = (id: string, values: object, brief: object | null = null) => { const action = byId.get(id)!, head = formHead({ action, values: values as never, brief: brief as never, name: "Bella", id: "loc1", told: "loc1", what: "Sends it.", kind: "send", restores: false, more: 0 }); return { head, text: formText({ action, values: values as never, id: "loc1", where: "In it:", what: "Sends it.", brief: brief as never, head, after: [], costs: false }) }; };
/** `value` so many names deep: { a1: { a2: … } }. */
const deep = (levels: number, value: unknown): Record<string, unknown> => { let v = value; for (let n = levels; n > 0; n--) v = { [`a${n}`]: v }; return v as Record<string, unknown>; };
test("a value is never called empty because it lies deep: it stands there, or it is named with its length, and the first lines count it", () => {
  const base = { type: "SMS", contactId: "ct1", message: "x" };
  for (const levels of [3, 11, 12, 13, 14, 40, 99, 101, 160]) {
    const { head, text } = form(MESSAGE, { ...base, ...deep(levels, { word: "Zebra", list: [{ z: "Lion" }], password: "Secret-1" }) }); assert.doesNotMatch(text, /\(empty\)|\[object/, String(levels)); assert.match(text, /Zebra/, String(levels)); assert.match(text, /Lion/, String(levels)); assert.doesNotMatch(text, /Secret-1/, String(levels)); assert.match(text, /hidden, 8 characters/, String(levels)); assert.match(head[2], /unknown|Not on GHL's page|below/, String(levels));
    const bare = form(MESSAGE, { ...base, ...deep(levels, { word: "Zebra" }) }).head[2], none = form(MESSAGE, base).head[2]; assert.notEqual(bare, none, `${levels}: the first lines say that there is more`);
  }
  const long = form(MESSAGE, { ...base, ...deep(130, { word: "y".repeat(5_000) }) }).text; assert.match(long, /NOT shown whole, because it is too long for this form: .*\(5,\d+ characters\)/s);
  assert.match(form(MESSAGE, { ...base, ...deep(14, { email: "eve@x.test" }) }).head[1], /eve@x\.test/, "a person stays a person"); assert.match(form("invoices-v3__text2pay-invoice", { currency: "USD", items: [{ name: "a", amount: 50, qty: 1 }], ...deep(20, { fee: 5000 }) }).head.pop()!, /sum NOT CERTAIN.*5,000/); assert.match(form("invoices-v3__text2pay-invoice", { currency: "USD", items: [{ name: "a", amount: 50, qty: 1 }], ...deep(130, { fee: 5000 }) }).head.pop()!, /sum NOT CERTAIN/, "no certain sum beside something that nobody has read");
  assert.match(form(MESSAGE, { ...base, attachments: [], forward: {} }).text, /attachments: \(empty\)/, "what is empty is still called so"); assert.match(form(MESSAGE, { ...base, forward: {} }).text, /forward: \(empty\)/);
});
test("a value counts as said only when the sentence prints it whole, as often as the call has it", async () => {
  const says = 'Sends "Bella" to 3 people.', spoken = ["note"], show = (note: unknown) => form(MESSAGE, { type: "SMS", contactId: "ct1", note }, { says, spoken }).text;
  assert.doesNotMatch(show({ name: "Bella" }).split("The rest of the call").pop()!, /Bella/, "printed"); for (const [note, seen] of [[{ name: "Bel" }, /"Bel"/], [{ name: "Bella", other: "Bella" }, /name: "Bella"/], [{ list: ["Bella", "Eve"] }, /"Bella", "Eve"/], [{ count: 3 }, /: 3/], [{ live: true }, /: true/], [{ deep: { url: "x.y" } }, /"x\.y"/], [{ name: "" }, /name: ""/]] as [object, RegExp][]) assert.match(show(note).split("Sends \"Bella\" to 3 people.").pop()!, seen, JSON.stringify(note));
  const mail = campaign({ scheduleConfig: { sendAt: "2027-01-05 09:00 AM", resend: { enabled: true, waitHours: 48, subject: "Again" } }, recipients: { type: "smart_list", smartListIds: ["sl1"] }, extra: { x: 1 } }), n = (await world().call(CAMPAIGN, mail)).note as string;
  assert.match(n, /with the subject "Again"/); assert.doesNotMatch(n, /scheduleConfig\.resend\.subject/, "printed, so not twice"); assert.match(n, /with smartListIds "sl1"/); assert.doesNotMatch(n, /recipients\.smartListIds/); assert.match(n, /recipients\.type "smart_list"/); assert.match(n, /scheduleConfig\.resend\.waitHours 48/);
  const p = (await world().call(POST, post({ followUpComment: "Look", selectedBestTime: "x", postApprovalDetails: { approver: "u9", approvalStatus: "pending" }, status: "in_review" }))).note as string; assert.match(p, /accountIds "acc_fb"/); assert.match(p, /is user "u9"/); assert.doesNotMatch(p, /approver "u9"/); assert.match(p, /postApprovalDetails\.approvalStatus "pending"/); assert.doesNotMatch(p, /followUpComment/, "printed");
});
