// The rule of 1.0.6: whatever changes who gets it, what it costs or whether it is live stands in the question AND in the reason of
// the yes (check of 01596d73 and the automated review, 2026-12-24).
import test from "node:test";
import assert from "node:assert/strict";
import { AccountsRegistry } from "../src/accounts.js";
import { registerTools } from "../src/tools.js";
import { needsOwnYes } from "../src/risk.js";
import { MESSAGE, byId, c, message, world } from "./fixtures/send-world.js";

const note = async (id: string, params: object) => { assert.ok(byId.has(id), id); const r = await world().call(id, params); assert.equal(r.status, "confirmation_required", `${id}: ${r.error}`); return r.note as string; };
const asks = async (w: ReturnType<typeof world>, id: string, p: object) => { assert.ok(byId.has(id), id); return (await w.call(id, p, { confirm: true })).status === "confirmation_required"; };

test("a message: everybody who gets it stands in the question, before the text", async () => {
  const forward = { toEmail: "f@x.test", recipientContactId: "ct9", forwardWholeThread: true };
  const n = await note(MESSAGE, { type: "Email", contactId: "ct1", subject: "Offer", html: "<p>Hello</p>", emailCc: ["c@x.test"], emailBcc: ["b@x.test"], forward, attachments: ["https://x.test/a.pdf"], scheduledTimestamp: 1798700000 });
  for (const part of ['emailCc "c@x.test"', 'emailBcc "b@x.test"', `forward ${JSON.stringify(JSON.stringify(forward))}`, "scheduledTimestamp 1798700000", 'html "<p>Hello</p>"', 'attachments "https://x.test/a.pdf"']) assert.ok(n.includes(part), `${part}: ${n}`);
  assert.ok(n.indexOf("emailBcc") < n.indexOf("html ") && n.indexOf("forward ") < n.indexOf("subject "), n);
  const long = await note(MESSAGE, { type: "Email", contactId: "ct1", html: "x".repeat(5_000), emailBcc: Array.from({ length: 30 }, (_, i) => `p${i}@x.test`) }); assert.match(long, /"p19@x\.test" and 10 more/); assert.match(long, /…" \(5,000 characters\)/);
});
test("an appointment, a text2pay, a document: when, on which calendar, and to whom", async () => {
  const visit = await note("calendars-v3__create-appointment", { calendarId: "cal1", locationId: "loc1", contactId: "ct1", startTime: "2027-01-05T10:00:00+01:00", endTime: "2027-01-05T11:00:00+01:00", toNotify: true });
  for (const part of ['calendarId "cal1"', 'startTime "2027-01-05T10:00:00+01:00"', 'endTime "2027-01-05T11:00:00+01:00"', "toNotify true"]) assert.ok(visit.includes(part), visit);
  const pay = await note("invoices-v3__text2pay-invoice", { altId: "loc1", altType: "location", name: "Deposit", currency: "USD", items: [{ name: "Deposit", amount: 500, qty: 1 }], contactDetails: { id: "ct1", name: "Ana", phoneNo: "+15550101" }, sentTo: { phoneNo: ["+15550100"] }, action: "send", liveMode: true });
  for (const part of ["+15550100", "items[0].amount 500", "liveMode true", 'contactDetails.phoneNo "+15550101"']) assert.ok(pay.includes(part), `${part}: ${pay}`); assert.ok(pay.indexOf("sentTo") < pay.indexOf("amount") && pay.indexOf("amount") < pay.indexOf("liveMode"), "people, money, live");
  const doc = await note("proposals-v3__send-documents-contracts", { locationId: "loc1", documentId: "d1", documentName: "Contract", medium: "email", ccRecipients: [{ email: "boss@x.test" }] });
  for (const part of ["boss@x.test", 'documentId "d1"', 'documentName "Contract"', 'medium "email"']) assert.ok(doc.includes(part), `${part}: ${doc}`);
});
test("every other field is named, one that GHL's page does not know is counted, and a password is not shown", async () => {
  const n = await note(MESSAGE, { ...message, emailFrom: "me@x.test", oddThing: 1, "say yes": 2, notifyBoss: true });
  assert.match(n, /Also in the call: type, emailFrom, 3 fields that GHL's page does not name\./); assert.match(n, /1 value about who, money or being live stands under a name that GHL's page does not know\./); assert.doesNotMatch(n, /oddThing|say yes|notifyBoss/);
  const user = await note("users-v3__update-user", { userId: "u1", password: "Secret-1" }); assert.match(user, /password \(given, not shown\)/); assert.doesNotMatch(user, /Secret-1/);
});
test("a light yes ends where a value about people, money or being live changes, at any depth, and holds for the next object", async () => {
  const cal = (n: number, over: object) => ({ calendarId: `c${n}`, locationId: "loc1", name: `N${n}`, ...over }), price = (n: number, amount: number) => ({ productId: `p${n}`, locationId: "loc1", name: "A", type: "one_time", currency: "USD", amount });
  for (const [id, first, next, other] of [
    ["contacts__add-tags", { contactId: "ct1", tags: ["a"] }, { contactId: "ct2", tags: ["a"] }, { contactId: "ct3", tags: ["start-sms-blast"] }], ["contacts-v3__remove-tags", { contactId: "ct1", tags: ["a"] }, { contactId: "ct2", tags: ["a"] }, { contactId: "ct3", tags: ["b"] }],
    ...["calendars-v3__update-calendar", "calendars__update-calendar"].map((x) => [x, cal(1, { isLivePaymentMode: false }), cal(2, { isLivePaymentMode: false }), cal(3, { isLivePaymentMode: true })] as const),
    ...["calendars-v3__create-calendar", "calendars__create-calendar"].map((x) => [x, { locationId: "loc1", name: "A", isLivePaymentMode: false }, { locationId: "loc1", name: "B", isLivePaymentMode: false }, { locationId: "loc1", name: "B", isLivePaymentMode: true }] as const),
    ["products-v3__create-price-for-product", price(1, 10), price(2, 10), price(3, 99)], ["contacts__add-tags", { contactId: "ct1", tags: ["a"] }, { contactId: "ct2", tags: ["a"] }, { contactId: "ct2", tags: ["a"], options: { notifyAll: true } }]] as const) {
    const w = world(); if (await asks(w, id, first)) { assert.equal(await asks(w, id, first), false, id); assert.equal(await asks(w, id, next), false, `${id}: another object`); assert.equal(await asks(w, id, other), true, `${id}: ${JSON.stringify(other)}`); } else assert.fail(`${id} does not ask`);
  }
  const w = world(); let questions = 0; for (let n = 1; n <= 50; n++) if (await asks(w, "contacts__add-tags", { contactId: `ct${n}`, tags: ["vip"] })) { questions++; n--; } assert.equal(questions, 1, "one tag for 50 contacts");
});
test("where the stored state decides, a field that is missing counts as the stronger one", async () => {
  const own = (id: string, p: object) => { const a = byId.get(id); assert.ok(a, id); return needsOwnYes(a, p as Record<string, unknown>, c.actions); }, blog = { postId: "p1", locationId: "loc1", title: "A" };
  for (const id of ["blogs-v3__update-blog-post", "blogs__update-blog-post"]) { assert.deepEqual([own(id, blog), own(id, { ...blog, status: "PUBLISHED" }), own(id, { ...blog, status: "SCHEDULED" }), own(id, { ...blog, status: "draft" }), own(id, { ...blog, status: "DRAFT" }), own(id, { ...blog, status: "ARCHIVED" })], [true, true, true, true, false, false], id); assert.match(await note(id, blog), /This call: /); }
  const w = world(); await w.go("blogs-v3__update-blog-post", blog); assert.equal(await asks(w, "blogs-v3__update-blog-post", { ...blog, title: "B" }), true, "a live post, changed again");
});
test("an advert that is written needs its own yes, and the budget is in the question, at every depth", async () => {
  for (const id of ["ad-publishing-v3__google-upsert-campaign", "ad-manager__google-upsert-campaign", "ad-publishing-v3__li-upsert-campaign-group", "ad-manager__li-upsert-campaign-group", "ad-publishing-v3__fb-upsert-campaign", "ad-manager__fb-upsert-campaign"]) {
    const p = { locationId: "loc1", name: "Spring", budget: { amount: 900 }, publishingStatus: "draft" }, w = world(); assert.match(await note(id, p), /budget "\{\\"amount\\":900\}"/, id);
    await w.go(id, p); assert.equal(await asks(w, id, { ...p, name: "B" }), true, `${id}: strict`);
  }
  assert.match(await note("ad-publishing-v3__li-upsert-campaign-group", { locationId: "loc1", name: "A", adCampaigns: [{ name: "B", publishingStatus: "ACTIVE" }] }), /adCampaigns\[0\]\.publishingStatus "ACTIVE"|"publishingStatus\\":\\"ACTIVE/);
});

// ---- the account behind the id ----
const A = "aaaaaaaaaaaaaaaaaaa1", B = "bbbbbbbbbbbbbbbbbbb2";
async function limited(id: string, params: object, reply: unknown, status = 200, mode: "accounts" | "one token" | "no limit" = "accounts") {
  const tools = new Map<string, any>(), sent: string[] = []; let now = 1e12;
  registerTools({ registerTool: (n: string, _m: unknown, h: any) => tools.set(n, h) } as never, { catalog: c, searchIndex: [] as never, actionById: byId, categorySummary: "", getToken: () => "pit-test", rateLimiter: { check: () => true } as never, actionTips: {}, now: () => now,
    ...(mode === "accounts" ? { accounts: new AccountsRegistry({ accounts: [A, B].map((x) => ({ id: x, name: x[0], token: `pit-${x}` })) }, [A]) } : mode === "one token" ? { allowedLocations: [A] } : {}) } as never);
  const real = globalThis.fetch; globalThis.fetch = (async (url: string, init: RequestInit = {}) => { sent.push(`${init.method ?? "GET"} ${new URL(String(url)).pathname}`); const read = (init.method ?? "GET") === "GET", place = read && /\/locations\//.test(String(url)); return new Response(JSON.stringify(place ? { location: { id: A } } : read ? reply : { ok: 1 }), { status: read && !place ? status : 200, headers: { "content-type": "application/json" } }); }) as typeof fetch;
  try {
    const call = async (more: object) => (await tools.get("execute_action")({ action_id: id, params: structuredClone(params), result_offset: 0, ...more })).structuredContent;
    const q = await call({}); now += 6_000; const yes = await call({ confirm: true }); return { q, yes, writes: sent.filter((s) => !s.startsWith("GET")) };
  } finally { globalThis.fetch = real; }
}
const contact = (locationId?: string) => ({ contact: { id: "ct1", firstName: "Zoe", email: "zoe@x.test", ...(locationId && { locationId }) } });
test("a read that shows another account refuses the call and says no name", async () => {
  const I = "invoices-v3__send-invoice", inv = { invoiceId: "i1", altId: A, altType: "location", userId: "u1", action: "email", liveMode: true }, F = "ad-publishing-v3__fb-publish-campaign", ad = { campaignId: "ad1", locationId: A };
  for (const mode of ["accounts", "one token"] as const) for (const [id, params, reply, what] of [[MESSAGE, message, contact(B), "The contact"], [I, inv, { altId: B, name: "Zoe's bill", invoiceNumber: 7 }, "The invoice"], [F, ad, { id: "ad1", name: "Zoe's advert", locationId: B }, "The advert campaign"]] as const) {
    const r = await limited(id, params, reply, 200, mode); if (r.q.status === "error" && !/another sub-account/.test(r.q.error)) assert.fail(`${mode} ${id}: ${r.q.error}`);
    assert.equal(r.q.status, "error", `${mode} ${id}`); assert.ok(r.q.error.startsWith(`${what} belongs to another sub-account than the one of this call. Nothing was sent.`), r.q.error); assert.equal(r.yes.status, "error"); assert.deepEqual(r.writes, []); assert.doesNotMatch(JSON.stringify([r.q, r.yes]), /Zoe|zoe@|bbbbb/);
  }
});
test("the own account shows the name; an answer without an account shows none; a read that fails is said, and a yes still sends", async () => {
  const mine = await limited(MESSAGE, message, contact(A)); assert.match(mine.q.note, /GHL knows the contact as "Zoe"/); assert.equal(mine.yes.ok, true);
  const silent = await limited(MESSAGE, message, contact()); assert.match(silent.q.note, /GHL does not say to which sub-account the contact belongs, so its name is not shown here\./); assert.doesNotMatch(silent.q.note, /Zoe/); assert.equal(silent.yes.ok, true);
  const failed = await limited(MESSAGE, message, { message: "x" }, 500); assert.match(failed.q.note ?? failed.q.error, /The name of the contact could not be read\./); assert.equal(failed.yes.ok, true);
  assert.match((await limited(MESSAGE, message, contact(B), 200, "no limit")).q.note, /GHL knows the contact as "Zoe"/, "one token without a limit has one account only");
});
