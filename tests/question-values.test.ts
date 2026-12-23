// The rule behind every question that is read from GHL: it is made from the very values that go out. So an odd value of a field
// that the question speaks of is either refused, or it goes out unchanged and the question for it is another one: two calls that
// send different things never get the same words. Trimming, defaults, filters, "the first of the list" and lower case all break this.
import test from "node:test";
import assert from "node:assert/strict";
import { sentValues } from "../src/executor.js";
import { CAMPAIGN, POST, byId, campaign, post, world } from "./fixtures/send-world.js";

type P = Record<string, any>;
type Case = [name: string, id: string, params: P, fields: string[], replies?: P];
const QUEUE = "/social-media-posting/category/queues/q1", queue = { queueId: "q1", locationId: "loc1" };
const queueReplies = { [`GET ${QUEUE}`]: { body: { results: { queue: { status: "draft", totalPosts: 3, category: { name: "Tips" } } } } }, [`POST ${QUEUE}/slots`]: { body: { results: { slots: [{ scheduledDateTime: "2027-01-05T08:00:00Z" }] } } } };
const stored = { "GET /social-media-posting/loc1/posts/p1": { body: { results: { post: { accountIds: ["acc_ig"], summary: "Old text" } } } } }, noNames = { "GET /social-media-posting/loc1/accounts": { status: 401 } };
const batch = { batchSize: 100, interval: 2, intervalUnit: "hours", windowStart: "09:00 AM", windowEnd: "05:00 PM", skipDays: ["Sat", "Sun"] }, sendAt = "2027-01-05 09:00 AM";
const full = post({ type: "reel", followUpComment: "Book", selectedBestTime: "x", facebookPostDetails: { type: "story" }, communityPostDetails: { notifyAllGroupMembers: true } });
const postFields = ["status", "accountIds", "summary", "scheduleDate", "type", "followUpComment", "selectedBestTime", "facebookPostDetails", "facebookPostDetails.type", "communityPostDetails", "communityPostDetails.notifyAllGroupMembers"];
const item = { ...queue, sessionId: "s1", directToQueue: true, variations: [{ content: "a" }], modifiedPostPayload: { accountIds: ["acc_fb"], summary: "Tip", postApprovalDetails: { approvalStatus: "pending" } } };
const itemFields = ["directToQueue", "variations", "modifiedPostPayload", "modifiedPostPayload.accountIds", "modifiedPostPayload.summary", "modifiedPostPayload.postApprovalDetails", "modifiedPostPayload.postApprovalDetails.approvalStatus"];
const CASES: Case[] = [
  ["a campaign", CAMPAIGN, campaign({ recipients: { type: "smart_list", smartListIds: ["sl1"], freezeList: true }, scheduleConfig: { sendAt, resend: { enabled: true, waitHours: 12, subject: "Again" } } }),
    ["scheduleType", "timeZone", "emailMeta", "emailMeta.subject", "emailMeta.fromName", "emailMeta.fromEmail", "recipients", "recipients.type", "recipients.freezeList", "scheduleConfig", "scheduleConfig.sendAt", "scheduleConfig.resend", "scheduleConfig.resend.enabled", "scheduleConfig.resend.waitHours", "scheduleConfig.resend.subject"]],
  ["a campaign in groups", CAMPAIGN, campaign({ scheduleType: "batch", sendDays: ["Mon", "Tue"], scheduleConfig: { sendAt, batch } }), ["sendDays", "scheduleConfig.batch", ...Object.keys(batch).map((k) => `scheduleConfig.batch.${k}`)]],
  ["a campaign for a feed", CAMPAIGN, campaign({ scheduleType: "rss", sendDays: ["Mon"], scheduleConfig: undefined, rssConfig: { rssFeedURL: "https://x.test/F", repeatAfter: "every_week", startAtDay: "Monday", repeatAfterTime: "09:00 AM", firstExecutionDate: "2027-01-04 10:00:00" } }), ["sendDays", "rssConfig", ...["rssFeedURL", "repeatAfter", "startAtDay", "repeatAfterTime", "firstExecutionDate"].map((k) => `rssConfig.${k}`)]],
  ["a campaign for a feed, monthly", CAMPAIGN, campaign({ scheduleType: "rss", scheduleConfig: undefined, rssConfig: { rssFeedURL: "https://x.test/F", repeatAfter: "every_month", startAtMonthDay: "15", repeatAfterTime: "09:00 AM" } }), ["rssConfig.startAtMonthDay"]],
  ["a test of subjects", CAMPAIGN, campaign({ abTestConfig: { testType: "subjectLine", variationCount: 2, variations: [{ subject: "Soup" }, { subject: "Bread" }] } }), ["abTestConfig", "abTestConfig.testType", "abTestConfig.variationCount", "abTestConfig.variations", "abTestConfig.variations.1", "abTestConfig.variations.1.subject"]],
  ["the old campaign command", "emails__schedule-campaign-v-2", campaign(), ["scheduleType", "timeZone", "emailMeta.subject", "recipients.type", "scheduleConfig.sendAt"]],
  ["a post", POST, full, postFields], ["a post whose names are not known", POST, full, ["accountIds"], noNames],
  ["a published post", POST, { ...full, status: "published", scheduleDate: undefined }, postFields.filter((f) => f !== "scheduleDate")],
  ["a post for approval", POST, { ...full, status: "in_review", postApprovalDetails: { approver: "u2", approvalStatus: "pending" } }, ["status", "postApprovalDetails", "postApprovalDetails.approver", "postApprovalDetails.approvalStatus"]],
  ["a changed post", "social-planner-v3__edit-post", { ...full, id: "p1" }, postFields, stored],
  ["the accounts of an import", "social-planner-v3__set-accounts", { locationId: "loc1", accountIds: ["acc_fb"], fileName: "Jan.csv", rowsCount: 6 }, ["accountIds", "fileName", "rowsCount"]],
  ["a new post in a queue", "social-planner-v3__createQueueItem", item, itemFields], ["a new post in an edit session", "social-planner-v3__createQueueItem", { ...item, directToQueue: undefined }, ["sessionId", ...itemFields.slice(1)]],
  ["a changed post in a queue", "social-planner-v3__updateQueueItem", { ...item, directToQueue: undefined, itemId: "i1" }, ["sessionId", ...itemFields.slice(1)]],
  ["the start of a queue", "social-planner-v3__updateQueue", { ...queue, status: "active" }, ["status"], queueReplies], ["saved changes of a queue", "social-planner-v3__saveEditSession", { ...queue, sessionId: "s1", keepInDraft: true }, ["keepInDraft"], queueReplies],
];

const at = (o: P, path: string) => path.split(".").reduce((x, k) => x?.[k], o);
function put(o: P, path: string, v: unknown): P { const c = structuredClone(o), keys = path.split("."), last = keys.pop()!; const holder = keys.reduce((x, k) => x[k], c); if (v === undefined) delete holder[last]; else holder[last] = v; return c; }
/** A form with fields of its own: the question speaks of some of those, not of the form. */
const holds = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
/** What an agent, a form or a bug makes of a value. */
function odd(v: any): unknown[] {
  const any = [null, "", "  ", 0, 1, 1.5, -1, true, false, "true", "false", [], [null], [""], [" "], {}, { a: 1 }, "x", "\u200b"];
  const made = typeof v === "string" ? [` ${v}`, `${v} `, `${v}\n`, v.toUpperCase(), v.toLowerCase(), `${v}\u200b`, [v], { value: v }]
    : typeof v === "number" ? [String(v), v + 1, v + 0.5, [v]] : typeof v === "boolean" ? [String(v), Number(v), [v], "yes"]
    : Array.isArray(v) ? [v[0], v.map((x) => (typeof x === "string" ? ` ${x} ` : x)), [...v, " "], [...v, null], [...v, 7], [...v, ...v], [" ", ...v], v.map((x) => (typeof x === "string" ? x.toUpperCase() : x)), { 0: v[0] }, String(v)]
    : [[v], JSON.stringify(v)];
  return [...any, ...made].filter((x, i, all) => JSON.stringify(x) !== JSON.stringify(v) && all.findIndex((y) => JSON.stringify(y) === JSON.stringify(x)) === i);
}

test("an odd value is refused, or it goes out unchanged under a question of its own", async () => {
  let refused = 0, shown = 0;
  for (const [name, id, params, fields, replies = {}] of CASES) {
    const ask = async (p: P) => { const w = world(replies); return { w, r: await w.call(id, p) }; };
    const isWrite = (s: { method: string; path: string }) => s.method === byId.get(id)!.method && s.path === new URL(`https://x${byId.get(id)!.path.replace(/\{(\w+)\}/g, (_, k) => params[k])}`).pathname;
    const base = await ask(params); assert.equal(base.r.status, "confirmation_required", `${name}: ${base.r.error}`);
    for (const field of fields) {
      assert.notEqual(at(params, field), undefined, `${name} has ${field}`);
      const without = (await ask(put(params, field, undefined))).r.note;
      for (const v of odd(at(params, field))) {
        const what = `${name}, ${field} = ${JSON.stringify(v)}`, p = put(params, field, v), { w, r } = await ask(p);
        if (r.status === "error") { refused++; assert.ok(!w.sent.some(isWrite), what); assert.equal((await w.call(id, p, { confirm: true })).status, "error", what); assert.ok(!w.sent.some(isWrite), what); continue; }
        shown++; assert.equal(r.status, "confirmation_required", `${what}: went on without a question`);
        // `false` is what GHL's page says of a switch that is not there, so it may share its words with "not in the call".
        if (field === "directToQueue") { assert.equal(/live queue at once/.test(r.note), v !== false, what); } else { assert.notEqual(r.note, base.r.note, `${what}: the same words as for ${JSON.stringify(at(params, field))}`); if (v !== false && !holds(at(params, field))) assert.notEqual(r.note, without, `${what}: the same words as without it`); }
        assert.equal((await w.call(id, p, { confirm: true })).ok, true, what);
        assert.deepEqual(at(w.sent.find(isWrite)!.body, field), v, `${what}: it goes out as it was asked about`);
      }
    }
  }
  assert.ok(refused > 1_500 && shown > 150, `${refused} refused, ${shown} shown`);
});

test("a queued post with directToQueue is live, whatever else the call says", async () => {
  for (const directToQueue of [true, "true", "false", 1, 0, null, "", {}]) for (const sessionId of ["s1", undefined]) assert.match((await world().call("social-planner-v3__createQueueItem", { ...item, directToQueue, sessionId })).note, /live queue at once/, JSON.stringify([directToQueue, sessionId]));
  assert.match((await world().call("social-planner-v3__createQueueItem", { ...item, directToQueue: false })).note, /waits in the edit session "s1"/); assert.match((await world().call("social-planner-v3__createQueueItem", { ...item, directToQueue: undefined, sessionId: undefined })).note, /not known whether the post is live/);
  assert.match((await world().call("social-planner-v3__updateQueueItem", { ...item, directToQueue: undefined, sessionId: undefined, itemId: "i1" })).note, /live queue at once/);
});

test("the stored accounts and text stand in only for what the call does not have", async () => {
  const EDIT = "social-planner-v3__edit-post", p = { ...post({ id: "p1" }) } as P; delete p.accountIds; delete p.summary;
  assert.match((await world(stored).call(EDIT, p)).note, /"Old text" on instagram/);
  for (const accountIds of [[], "acc_fb", [7], [" "], null]) { const r = await world(stored).call(EDIT, { ...p, accountIds }); assert.equal(r.status, "error"); assert.match(r.error, /^accountIds must be a list of ids/); }
  assert.match((await world(stored).call(EDIT, { ...p, summary: "" })).note, /with an empty text on instagram/);
});

test("the reads before the question and the send name the same account and object, however they are written", async () => {
  for (const locationId of [" loc1 ", "loc1/x", 7]) {
    const w = world({}); const p = post({ locationId, status: "published", scheduleDate: undefined }), first = await w.call(POST, p); if (first.status === "error") continue;
    await w.call(POST, p, { confirm: true }); const folder = (path: string) => path.split("/")[2]; assert.ok(w.sent.length > 1); assert.equal(new Set(w.sent.map((s) => folder(s.path))).size, 1, JSON.stringify(w.sent.map((s) => s.path)));
  }
});

test("the values are those of the request: old names, numbers in the path, and what JSON drops", () => {
  const action = { id: "x", category: "x", method: "POST", path: "/x/{newId}", summary: "", description: "", tags: [], scopes: [], versionHeader: null, requestBody: { required: true, contentType: "application/json", schema: {} }, paramAliases: { oldId: "newId" },
    parameters: [{ name: "newId", in: "path", required: true, description: "", type: "string" }, { name: "deep", in: "query", required: false, description: "", type: "boolean" }] };
  assert.deepEqual(sentValues(action as never, { oldId: 7, deep: true, gone: undefined, list: [undefined], n: NaN, text: " a " }), { newId: "7", deep: "true", list: [null], n: null, text: " a " });
});
