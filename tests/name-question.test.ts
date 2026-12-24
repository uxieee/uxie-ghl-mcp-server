// The rule of 1.0.6: whatever changes who gets it, what it costs or whether it is live stands in the question AND in the reason of
// the yes (check of 01596d73 and the automated review, 2026-12-24).
import test from "node:test";
import assert from "node:assert/strict";
import { AccountsRegistry } from "../src/accounts.js";
import { registerTools } from "../src/tools.js";
import { MESSAGE, byId, c, message, world } from "./fixtures/send-world.js";

const note = async (id: string, params: object) => { assert.ok(byId.has(id), id); const r = await world().call(id, params); assert.equal(r.status, "confirmation_required", `${id}: ${r.error}`); return r.note as string; };
const asks = async (w: ReturnType<typeof world>, id: string, p: object) => { assert.ok(byId.has(id), id); return (await w.call(id, p, { confirm: true })).status === "confirmation_required"; };

test("a message: everybody who gets it stands in the question, before the text", async () => {
  const forward = { toEmail: "f@x.test", recipientContactId: "ct9", forwardWholeThread: true };
  const n = await note(MESSAGE, { type: "Email", contactId: "ct1", subject: "Offer", html: "<p>Hello</p>", emailCc: ["c@x.test"], emailBcc: ["b@x.test"], forward, attachments: ["https://x.test/a.pdf"], scheduledTimestamp: 1798700000 });
  for (const part of ['emailCc "c@x.test"', 'emailBcc "b@x.test"', `forward ${JSON.stringify(JSON.stringify(forward))}`, "scheduledTimestamp 1798700000", 'html "<p>Hello</p>"', 'attachments "https://x.test/a.pdf"']) assert.ok(n.includes(part), `${part}: ${n}`);
  assert.match(n, /type "Email"/); assert.ok(n.indexOf("emailBcc") < n.indexOf("html ") && n.indexOf("forward ") < n.indexOf("subject "), n);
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
test("every other field stands there with its value, or with its name when there is no room; one that GHL's page does not know is counted; a password is not shown", async () => {
  const n = await note(MESSAGE, { ...message, emailFrom: "me@x.test", oddThing: 1, "say yes": 2, notifyBoss: true });
  assert.match(n, /Also in the call: emailFrom "me@x\.test", 3 fields that GHL's page does not name\./); assert.match(n, /1 value about who, money or being live stands under a name that GHL's page does not know\./); assert.doesNotMatch(n, /oddThing|say yes|notifyBoss/);
  const full = await note(MESSAGE, { ...message, type: "Email", ...Object.fromEntries(["emailFrom", "emailReplyMode", "altText", "threadId", "conversationProviderId", "mentions", "userId", "fromNumber", "replyText", "templateName", "conversationId", "status"].map((k) => [k, "y".repeat(400)])) }); assert.ok(full.length < 6_000, String(full.length)); assert.match(full, /emailFrom "y/);
  const cal = await note("calendars-v3__update-calendar", { calendarId: "c1", locationId: "loc1", ...Object.fromEntries(["description", "eventTitle", "notes", "consentLabel", "formSubmitThanksMessage", "pixelId", "slug", "widgetSlug", "eventColor", "calendarCoverImage", "formId", "groupId", "slotDurationUnit", "slotIntervalUnit", "preBufferUnit", "guestType"].map((k) => [k, "y".repeat(400)])) }); assert.match(cal, /description "y/); assert.match(cal, /, guestType, 1 field that/, "no room: only the name");
  const user = await note("users-v3__update-user", { userId: "u1", password: "Secret-1" }); assert.match(user, /password \(hidden, 8 characters\)/); assert.doesNotMatch(user, /Secret-1/);
});
test("money, access and publishing need their own yes for every call: another bank account never goes out under an old yes", async () => {
  const pay = { locationId: "loc1", affiliateId: "af1", payoutMethod: "bank" }, ad = (id: string) => [id, { locationId: "loc1", name: "Spring", budget: { amount: 900 }, publishingStatus: "draft" }, { name: "B" }, /budget "\{\\"amount\\":900\}"/] as const;
  for (const [id, p, other, shown] of [["affiliate-manager-v3__create-payout-method", { ...pay, bankDetails: { accountNumber: "111" } }, { bankDetails: { accountNumber: "222" } }, /111/], ["saas-v3__update-rebilling", { companyId: "co1", product: "twilio", locationIds: ["loc1"], config: { markup: 10 } }, { config: { markup: 90 } }, /config\.markup 10/],
    ["products-v3__create-price-for-product", { productId: "p1", locationId: "loc1", name: "A", type: "one_time", currency: "USD", amount: 10 }, { productId: "p2" }, /amount 10/], ["users-v3__update-user", { userId: "u1", role: "user" }, { userId: "u2" }, /role "user"/],
    ["blogs-v3__update-blog-post", { postId: "p1", locationId: "loc1", title: "A" }, { title: "B" }, /title "A"/], ["blogs-v3__create-blog-post", { locationId: "loc1", title: "A", status: "PUBLISHED" }, { title: "B" }, /status "PUBLISHED"/], ["invoices-v3__update-invoice", { invoiceId: "i1", altId: "loc1", altType: "location", name: "E" }, { name: "F" }, /name "E"/], ["invoices-v3__send-invoice", { invoiceId: "i1", altId: "loc1", altType: "location", action: "email" }, { invoiceId: "i2" }, /action "email"/],
    ...["google-upsert-campaign", "li-upsert-campaign-group", "fb-upsert-campaign"].flatMap((x) => [ad(`ad-publishing-v3__${x}`), ad(`ad-manager__${x}`)])] as const) {
    const w = world(); assert.match(await note(id, p), shown, id); assert.equal(await asks(w, id, p), true, id); assert.equal(await asks(w, id, p), false, id); assert.equal(await asks(w, id, { ...p, ...other }), true, `${id}: ${JSON.stringify(other)}`); assert.equal(await asks(w, id, p), true, `${id}: used`);
  }
});
test("for an ordinary write that asks too, one yes covers the one call that was shown; any other value asks again", async () => {
  const T = "ticketing-v3__create-ticket", t = (over: object) => ({ locationId: "loc1", subject: "A", ...over }), w = world();
  assert.deepEqual([await asks(w, T, t({})), await asks(w, T, t({ subject: "B" })), await asks(w, T, t({ subject: "C", status: "x" })), await asks(w, T, t({ subject: "D", status: "x" })), await asks(w, T, t({ extra: { notifyAll: true } }))], [true, true, true, true, true]); assert.equal(await asks(w, T, t({ extra: { notifyAll: true } })), false);
});

// ---- the account behind the id ----
const A = "aaaaaaaaaaaaaaaaaaa1", B = "bbbbbbbbbbbbbbbbbbb2";
async function limited(id: string, params: object, reply: unknown, status = 200, mode: "accounts" | "one token" | "no limit" = "accounts", extra: object = {}) {
  const tools = new Map<string, any>(), sent: string[] = []; let now = 1e12;
  registerTools({ registerTool: (n: string, _m: unknown, h: any) => tools.set(n, h) } as never, { catalog: c, searchIndex: [] as never, actionById: byId, categorySummary: "", getToken: () => "pit-test", rateLimiter: { check: () => true } as never, actionTips: {}, now: () => now,
    ...(mode === "accounts" ? { accounts: new AccountsRegistry({ accounts: [A, B].map((x) => ({ id: x, name: x[0], token: `pit-${x}` })) }, [A]) } : mode === "one token" ? { allowedLocations: [A] } : {}) } as never);
  const real = globalThis.fetch; globalThis.fetch = (async (url: string, init: RequestInit = {}) => { if (/\/locations\/search\?limit=2$/.test(String(url))) return new Response("{}", { status: 403 }); sent.push(`${init.method ?? "GET"} ${new URL(String(url)).pathname}`); const read = (init.method ?? "GET") === "GET", place = read && /\/locations\//.test(String(url)); return new Response(JSON.stringify(place ? { location: { id: A } } : read ? reply : { ok: 1 }), { status: read && !place ? status : 200, headers: { "content-type": "application/json" } }); }) as typeof fetch;
  try {
    const call = async (more: object) => (await tools.get("execute_action")({ action_id: id, params: structuredClone(params), result_offset: 0, ...extra, ...more })).structuredContent;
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
  assert.match((await limited(MESSAGE, message, contact(B), 200, "no limit")).q.note, /GHL knows the contact as "Zoe"/, "one token without a limit, and a call that names no account");
  for (const [id, params, more] of [[MESSAGE, message, { locationId: A }], ["calendars-v3__create-appointment", { calendarId: "c1", contactId: "ct1", locationId: A }, {}]] as const) { const other = await limited(id, params, contact(B), 200, "no limit", more); assert.match(other.q.error, /^The contact belongs to another sub-account/, id); assert.doesNotMatch(JSON.stringify(other.q), /Zoe/); assert.match((await limited(id, params, contact(A), 200, "no limit", more)).q.note, /"Zoe"/); }
});
