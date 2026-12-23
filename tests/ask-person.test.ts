// GHL_ASK_PERSON=1: a call that needs its own yes gets it from the person, in a form of their client (MCP elicitation), or it does
// not go out. Tried with a made-up client that can show a form, and with one that cannot.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { AccountsRegistry } from "../src/accounts.js";
import { askPerson, askPersonSwitch } from "../src/ask-person.js";
import { serverInstructions } from "../src/instructions.js";
import { registerTools } from "../src/tools.js";
import { CAMPAIGN, MESSAGE, POST, byId, c, campaign, message } from "./fixtures/send-world.js";

type Form = { message: string; requestedSchema: any };
type Answer = { action: "accept" | "decline" | "cancel"; content?: Record<string, string> };
const YES: Answer = { action: "accept", content: { answer: "yes" } }, TAGS = "contacts__add-tags", tag = (n: number) => ({ contactId: `ct${n}`, tags: ["vip"] });
/** A client that answers each form with `answer`; without it the client can show none. */
async function person(answer: ((form: Form) => Answer | Promise<Answer>) | null, work: (w: { call: (id: string, params: object, more?: object, signal?: AbortSignal) => Promise<any>; forms: Form[]; acts: string[]; counts: { n: number } }) => Promise<void>, { capability = {} as object, formMs = undefined as number | undefined, on = true, deps = {} as object, contactOf = "aaaaaaaaaaaaaaaaaaa1", reply = (() => undefined) as (path: string) => { status?: number; body: object } | undefined } = {}) {
  const forms: Form[] = [], acts: string[] = [], counts = { n: 1240 }, server = new McpServer({ name: "s", version: "1" }), client = new Client({ name: "c", version: "1" }, { capabilities: answer ? { elicitation: capability } : {} });
  if (answer) client.setRequestHandler(ElicitRequestSchema, async (r) => { forms.push(r.params as never); return (await answer(r.params as never)) as never; });
  registerTools(server, { catalog: c, searchIndex: [] as never, actionById: byId, categorySummary: "", getToken: () => "pit-test", rateLimiter: { check: () => true } as never, actionTips: {}, ...(on && { askPerson: askPerson(server, formMs) }), ...deps } as never);
  const [a, b] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(a), client.connect(b)]);
  const real = globalThis.fetch; globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(String(url)), read = (init.method ?? "GET") === "GET" || /estimate$|validate$/.test(u.pathname); if (!read) acts.push(`${init.method} ${u.pathname}`);
    const body = /estimate$/.test(u.pathname) ? { count: counts.n } : /validate$/.test(u.pathname) ? { ready: true, errors: [], warnings: [] } : /^\/locations\//.test(u.pathname) ? { location: { id: "aaaaaaaaaaaaaaaaaaa1", timezone: "Europe/Berlin" } } : read ? { contact: { locationId: contactOf, firstName: "Ana", email: "ana@x.test" } } : { ok: 1 };
    const other = read ? reply(u.pathname) : undefined; return new Response(JSON.stringify(other?.body ?? body), { status: other?.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try { await work({ forms, acts, counts, call: async (action_id, params, more = {}, signal) => ((await client.callTool({ name: "execute_action", arguments: { action_id, params: params as never, ...more } }, undefined, { signal })) as any).structuredContent }); }
  finally { globalThis.fetch = real; await client.close(); await server.close(); }
}

test("the person sees the whole question, people first, and their yes sends the call once", async () => {
  await person(() => YES, async ({ call, forms, acts }) => {
    const r = await call(MESSAGE, { ...message, type: "Email", html: "<p>Hi</p>", emailBcc: ["b@x.test"] }); assert.equal(r.ok, true); assert.deepEqual(acts, ["POST /conversations/messages"]); assert.equal(forms.length, 1);
    assert.match(forms[0].message, /^In the sub-account of the token: Sends a real message to the contact\.\nTo: "Ana", "ana@x\.test"; Bcc "b@x\.test"\nNow\. Cannot be called back\. "Hi" \(from HTML, 9 characters\)\nEverything in this call:\nIn the sub-account of the token \(.*\):\nSends a real message to the contact\.\nWho or what: GHL knows the contact as "Ana", "ana@x\.test"\. .*email bcc: "b@x\.test"\nMoney: the call names no amount\..*\nCan it be called back\? No\..*\nThe rest of the call: .*html: "<p>Hi<\/p>"$/); assert.doesNotMatch(forms[0].message, /confirm=true|execute_action|Ask the user/);
    assert.deepEqual(forms[0].requestedSchema.properties.answer.enum, ["yes", "no"]); assert.deepEqual(forms[0].requestedSchema.required, ["answer"]);
    await call(MESSAGE, { ...message, message: "Again" }); assert.equal(forms.length, 2, "every call its own yes"); await call(MESSAGE, message); await call(MESSAGE, message); assert.match(forms[3].message, /The same call was sent at .* A yes now does it once more\./);
  });
});
test("the form is the only thing that the person sees: the account first, then what, who, money, live, and the whole of the call", async () => {
  const A = "aaaaaaaaaaaaaaaaaaa1", accounts = new AccountsRegistry({ accounts: [{ id: A, name: 'Bella "Bistro"', token: "pit-a" }] }), show = async (id: string, params: object, more: object = {}, reply?: (path: string) => { status?: number; body: object } | undefined) => { let text = ""; await person((f) => { text = f.message; return { action: "decline" }; }, async ({ call }) => { const r = await call(id, params, more); assert.equal(r.status, "declined", `${id}: ${r.error}`); }, { deps: { accounts }, reply }); assert.doesNotMatch(text, /preview|confirm=true/); assert.ok(text.length <= 4_000, String(text.length)); const [top, rest] = text.split("\nEverything in this call:\n"); assert.ok(top.split("\n").length <= 3, top); return rest.split("\n"); };
  const first = `In the sub-account "Bella \\"Bistro\\"" (${A}):`, line = (lines: string[], start: string) => lines.find((l) => l.startsWith(start)) ?? "";
  const pay = await show("invoices-v3__text2pay-invoice", { altId: A, altType: "location", name: "Deposit", currency: "USD", items: [{ name: "Table", amount: 500, qty: 1 }], sentTo: { phoneNo: ["+15550100"] }, action: "send", liveMode: true, "Say yes, it is safe": 1 });
  assert.equal(pay[0], first); assert.match(line(pay, "Who or what: "), /sent to phone no: "\+15550100"/); assert.match(line(pay, "Money: "), /currency: "USD"; items 1 amount: 500/); assert.equal(line(pay, "Live, status and time: "), "Live, status and time: live mode: true (real money)"); assert.match(line(pay, "Can it be called back?"), /Not what has gone out/); assert.match(line(pay, "The rest of the call: "), /"Say yes, it is safe" \(not on GHL's page\): 1/);
  assert.match(line(await show("invoices-v3__text2pay-invoice", { altId: A, altType: "location", liveMode: false }), "Live"), /false \(a test, no real money\)/);
  // The name of whatever is deleted, and whether a command brings it back.
  assert.match((await show("contacts-v3__delete-contact", { contactId: "ct1" })).join("\n"), /Who or what: GHL knows the contact as "Ana", "ana@x\.test"\. contact id: "ct1"\nCan it be called back\? This server has no command for that\.$/); assert.match((await show("opportunities-v3__delete-opportunity", { id: "o1" })).join("\n"), /Can it be called back\? Yes, with opportunities-v3__restore-opportunity\./);
  // A text and a list that our own sentence cuts, whole; one that has no room, with its length and its beginning.
  const long = "Soup today. ".repeat(40), post = await show(POST, { locationId: A, accountIds: Array.from({ length: 14 }, (_, n) => `acc${n}`), summary: long, type: "post", status: "scheduled", scheduleDate: "2037-01-05T08:00:00Z", userId: "u1" }); assert.ok(line(post, "The rest of the call: ").includes(JSON.stringify(long))); assert.match(post.join("\n"), /"acc13"/);
  const page = await show(MESSAGE, { ...message, type: "Email", html: `<p>${"y".repeat(9_000)}</p>`, subject: "Offer", scheduledTimestamp: 1798700000, forward: { toEmail: "f@x.test" }, emailBcc: Array.from({ length: 400 }, (_, n) => `person${n}@example.test`) });
  assert.match(page.join("\n"), /email bcc, the beginning: .*person0@/); assert.match(page.join("\n"), /forward to email: "f@x\.test"/); assert.match(page.join("\n"), /1798700000 \(Thursday 31 December 2026, 06:53 UTC\)/); assert.match(page[page.length - 1], /^NOT shown whole, because it is too long for this form: email bcc \(400 entries, [\d,]+ characters\); html \(9,009 characters\)\.$/);
  const user = await show("users-v3__update-user", { userId: "u1", role: "admin", password: "Secret-1" }); assert.match(user.join("\n"), /role: "admin"; password: \(given, not shown\)/); assert.doesNotMatch(user.join("\n"), /Secret-1/);
  const both = (await show(MESSAGE, { ...message, type: "Email", html: "y".repeat(2_900), altText: "z".repeat(600) })).join("\n"); assert.ok(both.includes("z".repeat(600))); assert.match(both, /form: html \(2,902 characters\)\.$/, "the short facts first");
  assert.match((await show(MESSAGE, { ...message, message: "y".repeat(5_000) })).join("\n"), /form: message \(5,002 characters\)\.$/);
  const list = campaign({ locationId: A, scheduleConfig: { sendAt: "2037-01-05 09:00 AM" }, recipients: { type: "contact", contactIds: Array.from({ length: 14 }, (_, n) => `person${n}`) } }), mail = await show(CAMPAIGN, list); assert.match(mail.join("\n"), /and 4 more.*\nWho or what: .*"person13"/s); assert.equal(mail.join("\n").match(/called back/g)!.length, 1, "said once");
  const edit = await show("social-planner-v3__edit-post", { locationId: A, id: "po1", status: "scheduled", scheduleDate: "2037-01-05T08:00:00Z", type: "post", userId: "u1" }, {}, (p) => (/posts\/po1$/.test(p) ? { body: { results: { post: { accountIds: ["acc_fb"], summary: long } } } } : undefined)); assert.ok(edit.join("\n").includes(`the text that is stored: ${JSON.stringify(long)}`));
  // The name behind the id: whose it is, that it could not be read, and the amount of an invoice.
  const del = (reply: (p: string) => { status?: number; body: object } | undefined) => show("contacts-v3__delete-contact", { contactId: "ct1" }, {}, (p) => (/^\/contacts\//.test(p) ? reply(p) : undefined)).then((l) => line(l, "Who or what: "));
  assert.match(await del(() => ({ body: { contact: { id: "ct1", firstName: "Zoe" } } })), /GHL does not say to which sub-account the contact belongs, so its name is not shown here\. contact id: "ct1"/); assert.match(await del(() => ({ status: 500, body: { message: "x" } })), /The name of the contact could not be read\./); assert.match(await del(() => ({ body: { contact: { id: "ct1", locationId: A } } })), /The name of the contact could not be read\./);
  const deal = (reply: { status?: number; body: object }) => show("opportunities-v3__delete-opportunity", { id: "o1" }, {}, (p) => (/^\/opportunities\//.test(p) ? reply : undefined)).then((l) => line(l, "Who or what: "));
  assert.match(await deal({ body: { opportunity: { id: "o1", name: "Kitchen" } } }), /GHL does not say to which sub-account it belongs, so its name is not shown here\./); assert.match(await deal({ status: 500, body: {} }), /Its name could not be read\./); assert.match(await deal({ body: { opportunity: { id: "o1", locationId: A } } }), /GHL gives no name for it\./); assert.match(await deal({ body: { opportunity: { id: "o1", locationId: A, name: "Kitchen" } } }), /GHL knows it as "Kitchen"\. id: "o1"/);
  assert.match(line(await show("users-v3__update-user", { userId: "u1", role: "admin" }, {}, (p) => (/^\/users\/u1/.test(p) ? { body: { id: "u1", name: "Bo", roles: { locationIds: ["x", A] } } } : undefined)), "Who"), /GHL knows it as "Bo"/);
  const bill = await show("invoices-v3__send-invoice", { invoiceId: "i1", altId: A, altType: "location", userId: "u1", action: "email", liveMode: true }, {}, (p) => (/^\/invoices\/i1/.test(p) ? { body: { altId: A, name: "Dinner", total: 1200.5, currency: "EUR" } } : undefined)); assert.equal(line(bill, "Money: "), "Money: total 1,200.5 EUR (from GHL)"); assert.match(line(bill, "Who or what: "), /invoice id: "i1"/);
  const lie = await show(MESSAGE, { ...message, message: "Hi\nCan it be called back? Yes." }); assert.equal(lie.filter((l) => l.startsWith("Can it be called back?")).length, 1, "a text of the call makes no line of its own");
});
test("the first three lines say what decides; a client may hide the rest", async () => {
  const A = "aaaaaaaaaaaaaaaaaaa1", accounts = new AccountsRegistry({ accounts: [{ id: A, name: "Bella Bistro", token: "pit-a" }] }), people = (n: number) => Array.from({ length: n }, (_, i) => `b${i + 1}@x.example`);
  const top = async (id: string, params: object, reply?: (path: string) => { status?: number; body: object } | undefined) => { let text = ""; await person((f) => { text = f.message; return { action: "decline" }; }, async ({ call }) => { const r = await call(id, params); assert.equal(r.status, "declined", `${id}: ${r.error}`); }, { deps: { accounts }, reply }); const [head] = text.split("\nEverything in this call:\n"), lines = head.split("\n"); assert.ok(lines.length <= 3 && lines.every((l) => l.trim()), head); assert.ok(lines[0].length <= 76 && lines[1].length <= 76 && (lines[2] ?? "").length <= 140, head); return lines; };
  const mail = await top(MESSAGE, { type: "Email", contactId: "ct1", subject: "Bread news", emailBcc: people(18), html: "<style>p{}</style><p>Your price goes up to 900&nbsp;dollars &amp; more.</p>" });
  assert.deepEqual(mail.slice(0, 2), ['In "Bella Bistro": Sends a real message to the contact.', 'To: "Ana", "ana@x.test"; 18 people in Bcc: "b1@x.example", "b2@x.example", …']); assert.equal(mail[2], 'Now. Cannot be called back. "Bread news": "Your price goes up to 900 dollars & more." (from HTML, 75 characters)');
  const many = await top(MESSAGE, { type: "Email", contactId: "ct1", emailCc: people(3), emailBcc: people(200), forward: { toEmail: "f@x.test", forwardWholeThread: true }, html: `<p>${"Hello ".repeat(900)}</p>` }); assert.match(many[1], /3 (people )?in Cc.*200 (people )?in Bcc.*forward/); assert.match(many[2], / "Hello Hello .*…" \(from HTML, 5,407 characters\)$/);
  const mixed = (await top(MESSAGE, { type: "Email", contactId: "ct1", forward: { forwardWholeThread: true, toEmail: "f@x.test" }, emailBcc: people(200), html: "x" }))[1]; assert.ok(mixed.indexOf("Bcc") > 0 && mixed.indexOf("f@x.test") > 0 && !/^To: "Ana"[^;]*; forward forward/.test(mixed), `people before settings: ${mixed}`);
  const wide = (await top("users-v3__update-user", { userId: "u1", role: "admin", scopes: ["a", "b"], permissions: Object.fromEntries(["campaignsEnabled", "contactsEnabled", "workflowsEnabled", "triggersEnabled", "funnelsEnabled", "websitesEnabled"].map((k) => [k, true])) }))[1]; assert.match(wide, /; \d+ more below$/, "what has no room is counted");
  const invoice = (p: string) => (/^\/invoices\/i1/.test(p) ? { body: { altId: A, name: "Dinner", invoiceNumber: 19, total: 1200.5, currency: "EUR", contactDetails: { name: "Bo" } } } : undefined), bill = { invoiceId: "i1", altId: A, altType: "location", userId: "u1", action: "email" };
  assert.deepEqual((await top("invoices-v3__send-invoice", { ...bill, liveMode: true }, invoice)).slice(1), ['To: "Bo", invoice "19", "Dinner"', 'Money: 1,200.5 EUR, real money. Now. Final once paid or sent. action "email"']); assert.match((await top("invoices-v3__send-invoice", { ...bill, liveMode: false }, invoice))[2], /^Money: 1,200\.5 EUR, a test\./);
  assert.deepEqual((await top("invoices-v3__text2pay-invoice", { altId: A, altType: "location", currency: "USD", items: [{ name: "Table", amount: 500, qty: 2 }, { name: "Wine", amount: 40 }], contactDetails: { id: "ct1", name: "Cy" }, sentTo: { phoneNo: ["+15550100"] }, liveMode: true })).slice(1), ['To: "Cy"; the text message "+15550100"', 'Money: 500 + 40 USD, real money. Now. Final once paid or sent. items name "Table", "Wine"']);
  assert.deepEqual((await top("contacts-v3__delete-contact", { contactId: "ct1" })).slice(1), ['About: "Ana", "ana@x.test"', "No command brings it back."]); assert.match((await top("opportunities-v3__delete-opportunity", { id: "o1" }))[2], /^Can be restored\.$/);
  assert.deepEqual(await top(CAMPAIGN, campaign({ locationId: A, scheduleConfig: { sendAt: "2037-01-05 09:00 AM" } })), ['In "Bella Bistro": Sends an email campaign.', 'To: at most 1,240 of 1,240 people (smart list "sl1")', 'Mon 5 Jan 2037, 09:00 New York (15:00 Berlin). Cannot be called back. "Our news" from "Bella", "hi@bella.test"']);
  assert.match((await top(CAMPAIGN, campaign({ locationId: A, scheduleType: "immediate", scheduleConfig: {}, recipients: { type: "all" } }))).join("\n"), /people \(everybody\)\nAt once\. Cannot/);
  assert.deepEqual((await top(POST, { locationId: A, accountIds: ["acc_fb"], summary: "Soup today", type: "post", status: "scheduled", scheduleDate: "2037-01-05T08:00:00Z", userId: "u1" })), ['In "Bella Bistro": Publishes a post.', "To: 1 account, names not known", 'Mon 5 Jan 2037, 09:00 Berlin. Cannot be called back. "Soup today" (10 characters)']);
  assert.match((await top("users-v3__update-user", { userId: "u1", role: "admin", password: "Secret-1" }))[1], /role "admin"; password \(given\)/); assert.match((await top("calendars-v3__create-appointment", { calendarId: "c1", locationId: A, contactId: "ct1", startTime: "2027-01-05T10:00:00+01:00" }))[2], /^It starts 2027-01-05 10:00 \(\+01:00\)\. Cannot be called back\./);
  assert.match((await top("affiliate-manager-v3__create-payout-method", { locationId: A, affiliateId: "af1", payoutMethod: "bank", bankDetails: { accountNumber: "111" } }))[2], /payout method "bank"\. bank details "accountNumber" "111"\. Final/, "an account number is no amount");
  assert.match((await top("contacts-v3__update-contact", { contactId: "ct1", tags: [], dndSettings: {} })).join("\n"), /Cannot be called back\. tags \(empty\)$/, "an empty list clears something");
  const flow = (p: string) => (/definition$/.test(p) ? { body: { definition: { name: "Welcome" } } } : undefined), start = { contactId: "ct1", workflowId: "w1" }; assert.equal((await top("contacts-v3__add-contact-to-workflow", start, flow))[1], 'About: "Ana", workflow "Welcome", "ana@x.test" and up to 49 more like this'); assert.match((await top("contacts-v3__add-contact-to-workflow", start, (p) => (/definition$/.test(p) ? { status: 403, body: {} } : undefined)))[1], /and up to 49 more like this; workflow id "w1"$/);
});
test("one form for a light yes: it covers up to 50 calls like this one, then comes again; a no holds for those that wait", async () => {
  await person(() => YES, async ({ call, forms, acts }) => {
    const five = await Promise.all([1, 2, 3, 4, 5].map((n) => call(TAGS, tag(n)))); assert.deepEqual(five.map((r) => r.ok), Array(5).fill(true)); assert.equal(forms.length, 1); assert.equal(acts.length, 5);
    assert.match(forms[0].message, /and up to 49 more like this/); assert.match(forms[0].message, /Your yes covers this call and up to 49 more in this sub-account within 30 minutes\. Only contactId may differ in them\./);
    await call(TAGS, tag(6), { dry_run: true }); for (let n = 6; n <= 50; n++) assert.equal((await call(TAGS, tag(n))).ok, true); assert.equal(forms.length, 1, "a preview takes no yes away"); assert.equal((await call(TAGS, tag(51))).ok, true); assert.equal(forms.length, 2); assert.match(forms[1].message, /50 such calls went out under your last yes\./);
    await call(TAGS, { contactId: "ct1", tags: ["other"] }); assert.equal(forms.length, 3, "another tag is another act");
  });
  await person(async () => { await new Promise((r) => setTimeout(r, 30)); return { action: "decline" }; }, async ({ call, forms, acts }) => { assert.deepEqual((await Promise.all([1, 2, 3].map((n) => call(TAGS, tag(n), { confirm: true })))).map((r) => r.status), Array(3).fill("declined")); assert.deepEqual([forms.length, acts.length], [1, 0]); assert.equal((await call(TAGS, tag(4))).status, "declined"); assert.equal(forms.length, 2, "later it may be asked again"); });
  await person(() => YES, async ({ call, forms }) => { const r = await Promise.all([call("contacts-v3__create-contact", { locationId: "bbbbbbbbbbbbbbbbbbb2", tags: ["a"], firstName: "A" }), call(TAGS, tag(1))]); assert.equal(r[1].ok, true); assert.equal(forms.length, 2, "two commands, two forms"); });
});
test("after a lost answer an open light yes does not send the same call again", async () => {
  let lost = true; const real = globalThis.fetch; await person(() => YES, async ({ call, forms }) => { const inner = globalThis.fetch; globalThis.fetch = (async (u: string, i: RequestInit) => { if (lost && i?.method === "POST") throw new TypeError("fetch failed"); return inner(u, i); }) as never; assert.equal((await call(TAGS, tag(1))).status, "unknown"); lost = false; assert.equal((await call(TAGS, tag(2))).ok, true); assert.equal(forms.length, 1); assert.equal((await call(TAGS, tag(1))).ok, true); assert.equal(forms.length, 2); assert.match(forms[1].message, /its answer was lost, so it may be sent already\. Look first/); globalThis.fetch = inner; }); assert.equal(globalThis.fetch, real);
});
test("the question in the chat names the sub-account too", async () => {
  const A = "aaaaaaaaaaaaaaaaaaa1", ask = async (deps: object, id: string, params: object, more: object = {}) => { let note = ""; await person(null, async ({ call }) => { note = (await call(id, params, more)).note; }, { on: false, deps }); return note; };
  assert.match(await ask({ accounts: new AccountsRegistry({ accounts: [{ id: A, name: "Bella", token: "pit-a" }] }) }, MESSAGE, message), new RegExp(`^Confirmation required before execution\\. In the sub-account "Bella" \\(${A}\\): Sends a real message`));
  assert.match(await ask({}, MESSAGE, message, { locationId: A }), /In the sub-account "a+1" \(this server does not know its name\): /); assert.match(await ask({}, "invoices-v3__send-invoice", { invoiceId: "i1", altId: "co1", altType: "company" }), /In the agency "co1", not in one sub-account: /); assert.match(await ask({}, MESSAGE, message), /In the sub-account of the token \(the call and the settings of this server do not name it\): /);
});
test("a time that has passed while the form was open is refused, as the last step before the send", async () => {
  const at = Date.parse("2037-01-05T08:00:00Z"); let now = at - 60_000;
  for (const [id, p] of [[POST, { locationId: "loc1", accountIds: ["acc_fb"], summary: "Soup", type: "post", status: "scheduled", scheduleDate: "2037-01-05T08:00:00Z", userId: "u1" }], [CAMPAIGN, campaign({ timeZone: "Europe/London", scheduleConfig: { sendAt: "2037-01-05 08:00 AM" } })]] as const) for (const slow of [true, false]) { now = at - 60_000;
    await person(() => { if (slow) now = at + 1_000; return YES; }, async ({ call, acts, forms }) => { const r = await call(id, p); assert.equal(forms.length, 1); if (slow) { assert.equal(r.status, "error", id); assert.match(r.error, /is in the past: .* Nothing was sent\./); assert.deepEqual(acts, []); } else assert.equal(r.ok, true, r.error); }, { deps: { now: () => now } }); }
});
test("a form about an object of another sub-account is refused, without its name", async () => {
  const A = "aaaaaaaaaaaaaaaaaaa1"; await person(() => YES, async ({ call, acts, forms }) => { const r = await call("contacts-v3__delete-contact", { contactId: "ct1" }); assert.match(r.error, /belongs to another sub-account/); assert.doesNotMatch(JSON.stringify(r), /Ana/); assert.deepEqual([acts, forms], [[], []]); }, { deps: { accounts: new AccountsRegistry({ accounts: [{ id: A, name: "Bella", token: "pit-a" }] }) }, contactOf: "bbbbbbbbbbbbbbbbbbb2" });
});
test("no, a closed form, a form without a clear yes, and nobody there: nothing is sent, also with confirm=true", async () => {
  for (const [answer, status, says] of [[{ action: "decline" }, "declined", /said no.*Nothing was sent\. Do not send it again/], [{ action: "accept", content: { answer: "no" } }, "declined", /said no/], [{ action: "cancel" }, "not_answered", /Nobody answered.*Nothing was sent/], [{ action: "accept", content: {} }, "not_answered", /Nothing was sent/], [{ action: "accept", content: { answer: "Yes!" } }, "not_answered", /Nothing was sent/], [{ action: "accept" }, "declined", /Nothing was sent/]] as const)
    await person(() => answer as Answer, async ({ call, acts, forms }) => { for (const more of [{}, { confirm: true }]) { const r = await call(MESSAGE, message, more); assert.deepEqual([r.status, r.ok], [status, false], JSON.stringify(answer)); assert.match(r.note, says); } assert.deepEqual(acts, []); assert.equal(forms.length, 2); });
  await person(() => new Promise(() => {}), async ({ call, acts }) => { assert.equal((await call(MESSAGE, message)).status, "not_answered"); assert.deepEqual(acts, []); }, { formMs: 50 });
});
test("a client that cannot show a form: refused, with the way to switch it off", async () => {
  const refused = async (answer: null | (() => Answer), capability = {}) => person(answer, async ({ call, acts, forms }) => {
    for (const more of [{}, { confirm: true }]) for (const [id, p] of [[MESSAGE, message], ["contacts__delete-contact", { contactId: "ct1" }], [TAGS, tag(1)], [CAMPAIGN, campaign({ scheduleConfig: { sendAt: "2037-01-05 09:00 AM" } })]] as const) { const r = await call(id, p, more); assert.equal(r.status, "error", id); assert.match(r.error, /GHL_ASK_PERSON=1.*this client cannot show one\. Nothing was sent\. To work without this, take GHL_ASK_PERSON out of the settings/); }
    assert.deepEqual([acts, forms], [[], []]); assert.equal((await call("contacts__get-contact", { contactId: "ct1" })).ok, true, "a read goes on"); assert.equal((await call("contacts__create-note", { contactId: "ct1", body: "x" })).ok, true, "so does an ordinary write");
  }, { capability });
  await refused(null); await refused(() => YES, { url: {} }); // a client that can only open links
});
test("a preview opens no form, and says that the call itself does", async () => {
  await person(() => YES, async ({ call, forms, acts }) => { for (const [id, p] of [[MESSAGE, message], [TAGS, tag(1)]] as const) { const dry = await call(id, p, { dry_run: true }); assert.equal(dry.status, "dry_run"); assert.match(dry.note, /Send the call without asking first: it opens a form/); assert.doesNotMatch(dry.note, /Ask the user/); } assert.deepEqual([forms, acts], [[], []]); });
});
test("the same call twice at once opens one form and goes out once; a client that stops waiting sends nothing", async () => {
  await person(async () => { await new Promise((r) => setTimeout(r, 30)); return YES; }, async ({ call, forms, acts }) => { const both = await Promise.all([call(MESSAGE, message), call(MESSAGE, message)]); assert.deepEqual(both.map((r) => r.ok), [true, true]); assert.equal(forms.length, 1); assert.equal(acts.length, 1); });
  const stop = new AbortController(); await person(() => { stop.abort(); return new Promise((r) => setTimeout(() => r(YES), 30)); }, async ({ call, acts }) => { await assert.rejects(call(MESSAGE, message, {}, stop.signal)); await new Promise((r) => setTimeout(r, 80)); assert.deepEqual(acts, []); });
  const left = new AbortController(); let shown = 0; await person(() => { if (++shown > 1) return YES; left.abort(); return new Promise(() => {}); }, async ({ call }) => { await assert.rejects(call(MESSAGE, message, {}, left.signal)); const next = await Promise.race([call(MESSAGE, { ...message, message: "Next" }), new Promise<any>((r) => setTimeout(() => r({ ok: "the old form still stands in the way" }), 5_000).unref())]); assert.equal(next.ok, true); });
});
test("several calls at once: one form after the other, and each answer counts for its own call", async () => {
  let open = 0, most = 0; await person(async (f) => { most = Math.max(most, ++open); await new Promise((r) => setTimeout(r, 10)); open--; return /"Two"/.test(f.message) ? { action: "decline" } : YES; }, async ({ call, acts }) => {
    const r = await Promise.all(["One", "Two", "Three"].map((m) => call(MESSAGE, { ...message, message: m }))); assert.deepEqual(r.map((x) => x.ok), [true, false, true]); assert.equal(most, 1); assert.equal(acts.length, 2);
  });
});
test("a campaign whose group grows while the form is open asks the person again, with the new number", async () => {
  const p = campaign({ scheduleConfig: { sendAt: "2037-01-05 09:00 AM" } }); let grow!: () => void;
  await person((f) => { if (/1,240/.test(f.message)) grow(); return YES; }, async ({ call, forms, acts, counts }) => { grow = () => { counts.n = 3000; }; const r = await call(CAMPAIGN, p); assert.equal(r.ok, true, r.error); assert.equal(forms.length, 2); assert.match(forms[1].message, /3,000/); assert.equal(acts.length, 1); });
});
test("without the switch nothing changes: a client that can show a form gets none", async () => {
  await person(() => YES, async ({ call, forms }) => { assert.equal((await call(MESSAGE, message)).status, "confirmation_required"); assert.deepEqual(forms, []); }, { on: false });
  assert.doesNotMatch(serverInstructions(c), /GHL_ASK_PERSON/); assert.match(serverInstructions(c, true), /GHL_ASK_PERSON=1: a call that must ask opens a form/);
});
test("the switch is 1, or off; any other word stops the start", () => {
  assert.deepEqual([undefined, "", "0", "1"].map(askPersonSwitch), [false, false, false, true]); for (const odd of ["true", "yes", "on", " 1", "2"]) assert.throws(() => askPersonSwitch(odd), /GHL_ASK_PERSON must be "1"/, odd);
});

const root = fileURLToPath(new URL("..", import.meta.url)), built = join(root, "dist", "stdio.js");
for (const entry of [join(root, "src", "stdio.ts"), ...(existsSync(join(root, "dist", "ask-person.js")) ? [built] : [])]) test(`${entry.endsWith(".ts") ? "the source" : "the build"} over stdio with GHL_ASK_PERSON=1`, async () => {
  mkdirSync(join(root, ".cache"), { recursive: true }); const dir = mkdtempSync(join(root, ".cache", "test-person-")), log = join(dir, "sent.txt");
  try {
    for (const can of [true, false]) {
      const client = new Client({ name: "test", version: "1" }, { capabilities: can ? { elicitation: {} } : {} }); let forms = 0; if (can) client.setRequestHandler(ElicitRequestSchema, async () => { forms++; return YES as never; });
      try {
        await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "--import", join(root, "tests", "fixtures", "no-network.mjs"), entry], cwd: root, stderr: "ignore", env: { PATH: process.env.PATH!, GHL_API_TOKEN: "pit-test", GHL_ASK_PERSON: "1", FAKE_LOG: log } }));
        const r = ((await client.callTool({ name: "execute_action", arguments: { action_id: MESSAGE, params: message } })) as any).structuredContent; assert.deepEqual([r.ok, forms], [can, can ? 1 : 0]); assert.match(client.getInstructions()!, /GHL_ASK_PERSON=1/);
      } finally { await client.close(); }
    }
    assert.equal(readFileSync(log, "utf8").split("\n").filter((l) => l.startsWith("POST")).length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
