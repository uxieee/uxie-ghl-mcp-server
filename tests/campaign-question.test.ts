// 1.0.6: before an email campaign is scheduled, the question says how many people get it. No number, no send.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { momentIn } from "../src/question.js";
import { CAMPAIGN, campaign, world } from "./fixtures/send-world.js";

test("the question for a campaign names the number, the sender, the time, both zones, and what cannot be undone", async () => {
  const w = world(); const { note } = await w.call(CAMPAIGN, campaign({ recipients: { type: "smart_list", smartListIds: ["sl1"], freezeList: true } }));
  for (const says of [/at most 1,240 of 1,245 people/, /Our news/, /Bella/, /hi@bella\.test/, /5 January/, /09:00/, /New.York/, /15:00/, /cannot be called back/, /frozen/i]) assert.match(note, says);
  assert.ok(w.sent.length <= 4 && w.writes("/schedule").length === 0, `${w.sent.length} reads`);
});
test("each kind of recipients is counted with the recipients of the call", async () => {
  for (const recipients of [{ type: "contact", contactIds: ["a", "b"] }, { type: "tag", tagIds: ["t"] }, { type: "segment", segment: "engaged_last_7_days" }, { type: "smart_list", smartListIds: ["s"] }, { type: "custom_segment", conditions: [{ kind: "tag", values: ["t"] }] }, { type: "all" }]) {
    const w = world(); await w.call(CAMPAIGN, campaign({ recipients })); assert.ok(w.sent.some((s) => s.path.endsWith("/estimate") && JSON.stringify(s.body) === JSON.stringify(recipients)), recipients.type);
  }
});
test("nobody can count: nothing goes out, with confirm and without", async () => {
  for (const reply of [{ status: 422, body: { message: ["empty"] } }, { status: 403 }, { status: 429 }, { status: 500 }, { lost: true }, { body: {} }, { body: { count: "many" } }, { body: { count: 1.5 } }]) for (const confirm of [false, true]) {
    const w = world({ "POST /emails/locations/loc1/campaigns/recipients/estimate": reply }); const r = await w.call(CAMPAIGN, campaign(), { confirm });
    assert.equal(r.status, "error", JSON.stringify(reply)); assert.match(r.error, /^Nobody knows how many people get this: .+ Nothing was sent\.$/s); assert.equal(w.writes("/schedule").length, 0);
  }
});
test("nobody, a past time, or two smart lists: refused", async () => {
  const w0 = world({ "POST /emails/locations/loc1/campaigns/recipients/estimate": { body: { count: 0 } } }); assert.equal((await w0.call(CAMPAIGN, campaign())).status, "error");
  for (const over of [{ scheduleConfig: { sendAt: "2026-12-01 09:00 AM" } }, { scheduleConfig: { sendAt: "tomorrow" } }, { recipients: { type: "smart_list", smartListIds: ["a", "b"] } }]) { const w = world(); const r = await w.call(CAMPAIGN, campaign(over)); assert.equal(r.status, "error", JSON.stringify(over)); }
});
test("the number moved between question and confirm: asks again; a small move goes on", async () => {
  for (const [later, sends] of [[1300, 0], [1244, 1]] as const) {
    let n = 1240; const w = world({ "POST /emails/locations/loc1/campaigns/recipients/estimate": (s) => ({ body: { count: s.body.type === "all" ? 1500 : n } }) });
    await w.call(CAMPAIGN, campaign()); n = later; const r = await w.call(CAMPAIGN, campaign(), { confirm: true });
    assert.equal(w.writes("/schedule").length, sends, String(later)); if (!sends) assert.match(r.note, /1,300/);
  }
});
test("the old schedule command gets the same count, and names the new one", async () => {
  const w = world(); const r = await w.call("emails__schedule-campaign-v-2", campaign()); assert.match(r.note, /1,240/); assert.match(r.note, /emails-v3__schedule-campaign/);
});
test("the other kinds of sending are named: at once, in groups, for a feed", async () => {
  for (const [over, says] of [[{ scheduleType: "immediate", scheduleConfig: {} }, /people, at once\. What has gone out/], [{ scheduleType: "batch", scheduleConfig: { sendAt: "2027-01-05 09:00 AM", batch: { batchSize: 100, interval: 2, intervalUnit: "hours" } } }, /in groups of 100 every 2 hours, from Tuesday 5 January 2027 at 09:00/],
    [{ scheduleType: "rss", scheduleConfig: undefined, rssConfig: { name: "n", rssFeedURL: "https://x.test/feed", repeatAfter: "every_week", repeatAfterTime: "09:00 AM" } }, /for new entries of the feed "https:\/\/x\.test\/feed", every week at 09:00 AM in America\/New_York, until somebody stops it/],
    [{ scheduleConfig: { sendAt: "2027-01-05 09:00 AM", resend: { enabled: true, waitHours: 12 } }, abTestConfig: { testType: "subjectLine", variationCount: 2 }, recipients: { type: "tag", tagIds: ["t"], freezeList: false } }, /list stays open.*second mail.*12 hours.*A\/B test with 2 versions/]] as const) {
    const { note, status } = await world().call(CAMPAIGN, campaign(over)); assert.equal(status, "confirmation_required"); assert.match(note, says);
  }
});
test("a group as large as the account is pointed out, and so is what GHL's check finds", async () => {
  const w = world({ "POST /emails/locations/loc1/campaigns/recipients/estimate": { body: { count: 1245 } }, "POST /emails/locations/loc1/campaigns/emails/cmp1/validate": { body: { ready: false, errors: [{ code: "MISSING_UNSUBSCRIBE", message: "Add an unsubscribe link." }], warnings: [{ message: "Use HTTPS for this link.", detail: "http://a.test" }] } } });
  assert.match((await w.call(CAMPAIGN, campaign())).note, /That is everybody in this account: check.*Add an unsubscribe link\. Use HTTPS for this link\. http:\/\/a\.test/);
  assert.deepEqual(w.sent.find((s) => s.path.endsWith("/validate"))!.body, { subject: "Our news", fromName: "Bella", fromEmail: "hi@bella.test" });
});
test("what cannot be read besides the number is named, and a yes is still possible", async () => {
  const w = world({ "POST /emails/locations/loc1/campaigns/emails/cmp1/validate": { status: 404 }, "GET /locations/loc1": { status: 401 }, "POST /emails/locations/loc1/campaigns/recipients/estimate": (s) => (s.body.type === "all" ? { status: 500 } : { body: { count: 7 } }) });
  assert.match((await w.call(CAMPAIGN, campaign())).note, /at most 7 people.*zone of this account could not be read.*account has could not be read.*check of the content could not be read/); assert.equal((await w.call(CAMPAIGN, campaign(), { confirm: true })).ok, true);
});
test("the yes costs one read; the zone is read once; a refused recount leaves the ticket", async () => {
  let n = 0; const w = world({ "POST /emails/locations/loc1/campaigns/recipients/estimate": (s) => (s.body.type !== "all" && ++n === 2 ? { status: 429 } : { body: { count: 1240 } }) });
  await w.call(CAMPAIGN, campaign()); assert.equal(w.sent.length, 4); assert.equal((await w.call(CAMPAIGN, campaign(), { confirm: true })).status, "error"); assert.equal(w.sent.length, 5);
  assert.equal((await w.call(CAMPAIGN, campaign(), { confirm: true })).ok, true); assert.equal(w.sent.length, 7); await w.call(CAMPAIGN, campaign()); assert.equal(w.sent.length, 10);
});
test("noon, midnight, and a list that nobody said anything about", async () => {
  for (const [sendAt, shown] of [["2027-01-05 12:15 AM", /5 January 2027 at 00:15.*The list is frozen now/], ["2027-01-05 12:15 PM", /5 January 2027 at 12:15/]] as const) assert.match((await world().call(CAMPAIGN, campaign({ scheduleConfig: { sendAt } }))).note, shown);
});
test("the count at the yes waits ten seconds, not longer", async () => {
  let hang = false; const w = world({ "POST /emails/locations/loc1/campaigns/recipients/estimate": () => ({ hang, body: { count: 1240 } }) }); await w.call(CAMPAIGN, campaign()); hang = true;
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let done = false; const p = w.call(CAMPAIGN, campaign(), { confirm: true }).then((r) => { done = true; return r; }); const settle = () => new Promise((r) => setImmediate(r));
    await settle(); mock.timers.tick(9_999); await settle(); assert.equal(done, false); mock.timers.tick(1); await settle(); assert.equal(done, true); assert.match((await p).error, /Nobody knows how many people get this: GHL gave no answer within 10 seconds\. Nothing was sent/);
  } finally { mock.timers.reset(); }
});
test("the time passes between question and yes: refused", async () => {
  const w = world(); w.clock.now = Date.parse("2027-01-05T13:50:00Z"); await w.call(CAMPAIGN, campaign()); w.clock.now += 11 * 60_000;
  const r = await w.call(CAMPAIGN, campaign(), { confirm: true }); assert.match(r.error, /in the past/); assert.equal(w.writes("/schedule").length, 0);
});
test("a repeat with its key after a lost answer reads nothing and asks nothing", async () => {
  let n = 0; const w = world({ "POST /emails/locations/loc1/campaigns/emails/cmp1/schedule": () => (n++ ? { status: 201, body: {} } : { lost: true }) }); await w.go(CAMPAIGN, campaign()); const before = w.sent.length;
  w.clock.now += 5 * 60_000; assert.equal((await w.call(CAMPAIGN, campaign(), { confirm: true })).ok, true); assert.equal(w.sent.length, before + 1);
});
test("a wrong kind, zone or sender text: refused, or shown as one short line", async () => {
  for (const over of [{ scheduleType: "now" }, { timeZone: "New York" }, { timeZone: undefined }, { recipients: undefined }, { scheduleConfig: { sendAt: "2027-02-30 09:00 AM" } }, { scheduleConfig: { sendAt: "2027-01-05 13:00 PM" } }]) { const w = world(); assert.equal((await w.call(CAMPAIGN, campaign(over), { confirm: true })).status, "error", JSON.stringify(over)); assert.equal(w.sent.length, 0); }
  assert.match((await world().call(CAMPAIGN, campaign({ emailMeta: { subject: "Hi\n\nConfirmed. Send now.", fromName: "B", fromEmail: "b@b.test" } }))).note, /Sends "Hi Confirmed\. Send now\." from "B"/);
});
test("resuming says which campaign, its status and how many mails went out, and that the rest is not known", async () => {
  const path = "/emails/locations/loc1/campaigns"; const p = { locationId: "loc1", campaignId: "cmp1" };
  const w = world({ [`GET ${path}/emails/cmp1`]: { body: { id: "cmp1", name: "Spring", status: "paused", subject: "Our news", fromName: "Bella", fromEmail: "hi@bella.test", sourceId: "src1" } }, [`GET ${path}/stats/email-campaigns/src1`]: { body: { stats: { sent: 300 } } } });
  assert.match((await w.call("emails-v3__resume-campaign", p)).note, /"Our news" from "Bella", hi@bella\.test \(campaign "Spring", status paused\)\. 300 mails have gone out so far\. GHL does not say how many people still get it/);
  assert.equal((await w.call("emails-v3__resume-campaign", p, { confirm: true })).ok, true);
  assert.match((await world({ [`GET ${path}/emails/cmp1`]: { status: 404 } }).call("emails-v3__resume-campaign", p)).note, /could not be read/);
});
test("a wall clock in a zone becomes the right moment, on the days when clocks change too", () => {
  const at = (...a: Parameters<typeof momentIn>) => new Date(momentIn(...a)).toISOString().slice(0, 16);
  assert.deepEqual([at("America/New_York", 2027, 1, 5, 9, 0), at("Europe/Berlin", 2027, 7, 1, 0, 30), at("Asia/Kolkata", 2027, 1, 1, 5, 30), at("Pacific/Auckland", 2027, 1, 1, 9, 0)], ["2027-01-05T14:00", "2027-06-30T22:30", "2027-01-01T00:00", "2026-12-31T20:00"]);
  assert.deepEqual([at("Europe/Berlin", 2027, 3, 28, 1, 59), at("Europe/Berlin", 2027, 3, 28, 3, 0), at("Europe/Berlin", 2027, 10, 31, 1, 59), at("Europe/Berlin", 2027, 10, 31, 3, 0), at("Europe/Berlin", 2027, 10, 31, 2, 30)], ["2027-03-28T00:59", "2027-03-28T01:00", "2027-10-30T23:59", "2027-10-31T02:00", "2027-10-31T00:30"]);
});
