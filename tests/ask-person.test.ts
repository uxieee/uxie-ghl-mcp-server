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
    if (/\/locations\/search\?limit=2$/.test(String(url))) return new Response("{}", { status: 403 }); // the token of one sub-account (token-account.ts)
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
    assert.match(forms[0].message, /^In the sub-account of the token: Sends a real message to the contact\.\nTo: Bcc "b@x\.test"; "Ana", "ana@x\.test"\nNow by Email\. Cannot be called back\. 1 more below\. "Hi" \(from HTML, 9 characters\)\nEverything in this call:\nIn the sub-account of the token \(.*\):\nSends a real message to the contact\.\nWho or what: GHL knows the contact as "Ana", "ana@x\.test"\. .*email bcc: "b@x\.test"\nMoney: the call names no amount\..*\nCan it be called back\? No\..*\nThe rest of the call: .*html: "<p>Hi<\/p>"$/); assert.doesNotMatch(forms[0].message, /confirm=true|execute_action|Ask the user/);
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
  const user = await show("users-v3__update-user", { userId: "u1", role: "admin", password: "Secret-1" }); assert.match(user.join("\n"), /role: "admin"; password: \(hidden, 8 characters\)/); assert.doesNotMatch(user.join("\n"), /Secret-1/);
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
  const top = async (id: string, params: object, reply?: (path: string) => { status?: number; body: object } | undefined) => { let text = ""; await person((f) => { text = f.message; return { action: "decline" }; }, async ({ call }) => { const r = await call(id, params); assert.equal(r.status, "declined", `${id}: ${r.error}`); }, { deps: { accounts }, reply }); const [head] = text.split("\nEverything in this call:\n"), lines = head.split("\n"); assert.ok(lines.length <= 3 && lines.every((l) => l.trim()), head); assert.ok(lines.slice(0, -1).every((l) => l.length <= 76) && lines[lines.length - 1].length <= 140, head); return lines; };
  const mail = await top(MESSAGE, { type: "Email", contactId: "ct1", subject: "Bread news", emailBcc: people(18), html: "<style>p{}</style><p>Your price goes up to 900&nbsp;dollars &amp; more.</p>" });
  assert.deepEqual(mail.slice(0, 2), ['In "Bella Bistro": Sends a real message to the contact.', 'To: 18 people in Bcc: "b1@x.example", "b2@x.example", …; "Ana", "ana@x.test"']); assert.equal(mail[2], 'Now by Email. Cannot be called back. "Bread news": "Your price goes up to 900 dollars & more." (from HTML, 75 characters)');
  const many = await top(MESSAGE, { type: "Email", contactId: "ct1", emailCc: people(3), emailBcc: people(200), forward: { toEmail: "f@x.test", forwardWholeThread: true }, html: `<p>${"Hello ".repeat(900)}</p>` }); assert.match(many[1], /^To: 200 (people )?in Bcc.*3 (people )?in Cc.*forward/); assert.match(many[2], / "Hello Hello .*…" \(from HTML, 5,407 characters\)$/);
  const mixed = (await top(MESSAGE, { type: "Email", contactId: "ct1", forward: { forwardWholeThread: true, toEmail: "f@x.test" }, emailBcc: people(200), html: "x" }))[1]; assert.match(mixed, /^To: 200 (people )?in Bcc[^;]*; (1 in forward|forward "f@x\.test")/, "people before settings");
  const wide = (await top("users-v3__update-user", { userId: "u1", role: "admin", scopes: ["a", "b"], permissions: Object.fromEntries(["campaignsEnabled", "contactsEnabled", "workflowsEnabled", "triggersEnabled", "funnelsEnabled", "websitesEnabled"].map((k) => [k, true])) }))[1]; assert.match(wide, /; \d+ more below$/, "what has no room is counted");
  const invoice = (p: string) => (/^\/invoices\/i1/.test(p) ? { body: { altId: A, name: "Dinner", invoiceNumber: 19, total: 1200.5, currency: "EUR", contactDetails: { name: "Bo" } } } : undefined), bill = { invoiceId: "i1", altId: A, altType: "location", userId: "u1", action: "email" };
  assert.deepEqual((await top("invoices-v3__send-invoice", { ...bill, liveMode: true }, invoice)).slice(1), ['To: "Bo", invoice "19", "Dinner"', 'Money: 1,200.5 EUR, real money. Now. Final once paid or sent. action "email"; user id "u1"']); assert.match((await top("invoices-v3__send-invoice", { ...bill, liveMode: false }, invoice))[2], /^Money: 1,200\.5 EUR, a test\./);
  assert.deepEqual((await top("invoices-v3__text2pay-invoice", { altId: A, altType: "location", currency: "USD", items: [{ name: "Table", amount: 500, qty: 2 }, { name: "Wine", amount: 40, qty: 1 }], contactDetails: { id: "ct1", name: "Cy" }, sentTo: { phoneNo: ["+15550100"] }, liveMode: true })).slice(1), ['To: the text message "+15550100"; "Cy"', 'Money: 2 x 500 + 1 x 40 = 1,040 USD, real money. Now. Final once paid or sent. items name "Table", "Wine"']);
  assert.deepEqual((await top("contacts-v3__delete-contact", { contactId: "ct1" })).slice(1), ['About: "Ana", "ana@x.test"', "No command brings it back."]); assert.match((await top("opportunities-v3__delete-opportunity", { id: "o1" }))[2], /^Can be restored\.$/);
  assert.deepEqual(await top(CAMPAIGN, campaign({ locationId: A, scheduleConfig: { sendAt: "2037-01-05 09:00 AM" } })), ['In "Bella Bistro": Sends the email campaign "Our news".', 'To: at most 1,240 of 1,240 people (smart list "sl1")', 'Mon 5 Jan 2037, 09:00 New York (15:00 Berlin). Cannot be called back. 1 more below. From "Bella", "hi@bella.test".']);
  assert.match((await top(CAMPAIGN, campaign({ locationId: A, scheduleType: "immediate", scheduleConfig: {}, recipients: { type: "all" } }))).join("\n"), /people \(everybody\)\nAt once\. Cannot/);
  assert.deepEqual((await top(POST, { locationId: A, accountIds: ["acc_fb"], summary: "Soup today", type: "post", status: "scheduled", scheduleDate: "2037-01-05T08:00:00Z", userId: "u1" })), ['In "Bella Bistro": Publishes a post.', "To: 1 account, names not known", 'Mon 5 Jan 2037, 09:00 Berlin. Cannot be called back. 1 more below. "Soup today" (10 characters)']);
  assert.match((await top("users-v3__update-user", { userId: "u1", role: "admin", password: "Secret-1" }))[1], /role "admin"; password \(hidden, 8 characters\)/); assert.match((await top("calendars-v3__create-appointment", { calendarId: "c1", locationId: A, contactId: "ct1", startTime: "2027-01-05T10:00:00+01:00" }))[2], /^It starts 2027-01-05 10:00 \(\+01:00\)\. Cannot be called back\./);
  assert.match((await top("affiliate-manager-v3__create-payout-method", { locationId: A, affiliateId: "af1", payoutMethod: "bank", bankDetails: { accountNumber: "111" } }))[2], /payout method "bank"\. bank details "accountNumber" "111"\. Final/, "an account number is no amount");
  assert.match((await top("contacts-v3__update-contact", { contactId: "ct1", tags: [], dndSettings: {} })).join("\n"), /Cannot be called back\. tags \(empty\)$/, "an empty list clears something");
  // The amount is what the customer pays, as far as the call shows it; what changes it is named.
  const pay = async (items: object[], more: object = {}) => (await top("invoices-v3__text2pay-invoice", { altId: A, altType: "location", currency: "EUR", items, ...more })).pop()!;
  assert.match(await pay([{ name: "Menu", amount: 12, qty: 10 }]), /^Money: 10 x 12 = 120 EUR\. /); assert.match(await pay([{ name: "Menu", amount: 0.1, qty: 3 }]), /^Money: 3 x 0\.1 = 0\.3 EUR\. /); assert.match(await pay([{ name: "Menu", amount: 12, qty: "ten" }]), /^Money: sum NOT CERTAIN: items "ten" x 12 EUR\. /);
  assert.match(await pay([{ name: "Menu", amount: 12, qty: 10, taxes: [{ _id: "t1", rate: 19 }] }], { discount: { type: "percentage", value: 5 } }), /^Money: sum NOT CERTAIN: items 10 x 12 EUR, items taxes rate 19%, discount 5%\. /); assert.match(await pay([{ name: "Menu", amount: 12, qty: 1, taxes: [] }], { discount: { value: 0, type: "percentage" }, automaticTaxesEnabled: false }), /^Money: 12 EUR\. /);
  assert.match(await pay([{ amount: 12, currency: "EUR", qty: 1 }, { amount: 5, currency: "USD", qty: 1 }]), /^Money: sum NOT CERTAIN: items 1 x 12 EUR, 1 x 5 USD\. /, "two currencies are never added");
  const keys = await top("payments-v3__create-config", { locationId: A, live: { apiKey: "LIVE-SECRET-1", publishableKey: "LIVE-PUB-2" }, test: { apiKey: "TEST-SECRET-3", publishableKey: "TEST-PUB-4" } }); assert.match(keys.join("\n"), /live api key \(hidden, 13 characters\)/); assert.doesNotMatch(keys.join("\n"), /SECRET|PUB-/);
  const flow = (p: string) => (/definition$/.test(p) ? { body: { definition: { name: "Welcome" } } } : undefined), start = { contactId: "ct1", workflowId: "w1" }; assert.equal((await top("contacts-v3__add-contact-to-workflow", start, flow))[1], 'About: "Ana", workflow "Welcome", "ana@x.test" and up to 49 more'); assert.match((await top("contacts-v3__add-contact-to-workflow", start, (p) => (/definition$/.test(p) ? { status: 403, body: {} } : undefined)))[1], /and up to 49 more; workflow id "w1"$/);
});
test("one form for a light yes: it covers up to 50 calls like this one, then comes again; a no holds for those that wait", async () => {
  await person(() => YES, async ({ call, forms, acts }) => {
    const five = await Promise.all([1, 2, 3, 4, 5].map((n) => call(TAGS, tag(n)))); assert.deepEqual(five.map((r) => r.ok), Array(5).fill(true)); assert.equal(forms.length, 1); assert.equal(acts.length, 5);
    assert.match(forms[0].message, /and up to 49 more/); assert.match(forms[0].message, /Your yes covers this call and up to 49 more in this sub-account within 30 minutes\. Only contactId may differ in them\./);
    await call(TAGS, tag(6), { dry_run: true }); for (let n = 6; n <= 50; n++) assert.equal((await call(TAGS, tag(n))).ok, true); assert.equal(forms.length, 1, "a preview takes no yes away"); assert.equal((await call(TAGS, tag(51))).ok, true); assert.equal(forms.length, 2); assert.match(forms[1].message, /50 such calls went out under your last yes\./);
    await call(TAGS, { contactId: "ct1", tags: ["other"] }); assert.equal(forms.length, 3, "another tag is another act");
  });
  await person(async () => { await new Promise((r) => setTimeout(r, 30)); return { action: "decline" }; }, async ({ call, forms, acts }) => { assert.deepEqual((await Promise.all([1, 2, 3].map((n) => call(TAGS, tag(n), { confirm: true })))).map((r) => r.status), Array(3).fill("declined")); assert.deepEqual([forms.length, acts.length], [1, 0]); assert.equal((await call(TAGS, tag(4))).status, "declined"); assert.equal(forms.length, 2, "later it may be asked again"); });
  await person(() => YES, async ({ call, forms }) => { const r = await Promise.all([call("contacts-v3__create-contact", { locationId: "bbbbbbbbbbbbbbbbbbb2", tags: ["a"], firstName: "A" }), call(TAGS, tag(1))]); assert.equal(r[1].ok, true); assert.equal(forms.length, 2, "two commands, two forms"); });
});
test("after a lost answer an open light yes does not send the same call again", async () => {
  let lost = true; const real = globalThis.fetch; await person(() => YES, async ({ call, forms }) => { const inner = globalThis.fetch; globalThis.fetch = (async (u: string, i: RequestInit) => { if (lost && i?.method === "POST") throw new TypeError("fetch failed"); return inner(u, i); }) as never; assert.equal((await call(TAGS, tag(1))).status, "unknown"); lost = false; assert.equal((await call(TAGS, tag(2))).ok, true); assert.equal(forms.length, 1); assert.equal((await call(TAGS, tag(1))).ok, true); assert.equal(forms.length, 2); assert.match(forms[1].message, /its answer was lost, so it may be sent already\. Look first/); globalThis.fetch = inner; }); assert.equal(globalThis.fetch, real);
});
test("no secret stands in a form or in a question, whatever it is called and wherever it is", async () => {
  const A = "aaaaaaaaaaaaaaaaaaa1", hidden = "HIDE-ME-9", calls: [string, object][] = [["payments-v3__create-config", { locationId: A, live: { apiKey: hidden, publishableKey: hidden }, test: { apiKey: hidden } }], ["users-v3__update-user", { userId: "u1", password: hidden, role: "admin" }], ["conversation-ai-v3__create-action", { agentId: "ag1", type: "customWebhook", name: "x", details: { headers: [{ key: "Authorization", value: `Bearer ${hidden}` }], authentication: { value: hidden } } }],
    ["marketplace-v3__migrateConnection", { appId: "a1", locationId: A, accessToken: hidden, basicCredentials: { username: "me", password: hidden } }], [MESSAGE, { ...message, credential: hidden, odd: { client_secret: hidden, list: [{ privateKey: hidden }] } }]];
  for (const [id, params] of calls) { assert.ok(byId.has(id), id); let form = ""; await person((f) => { form = f.message; return { action: "decline" }; }, async ({ call }) => { await call(id, params); }); assert.ok(form.length > 50, id); assert.doesNotMatch(form, /HIDE-ME/, `${id}: ${form}`); await person(null, async ({ call }) => { const r = await call(id, params); assert.equal(r.status, "confirmation_required", `${id}: ${r.error}`); assert.doesNotMatch(r.note, /HIDE-ME/, `${id}: ${r.note}`); }, { on: false }); }
});
test("the first line names the account of the request; when another one was chosen, nothing goes out", async () => {
  const A = "aaaaaaaaaaaaaaaaaaa1", B = "bbbbbbbbbbbbbbbbbbb2", two = new AccountsRegistry({ accounts: [{ id: A, name: "Bella", token: "pit-a" }, { id: B, name: "Other", token: "pit-b" }] }), I = "invoices-v3__send-invoice", bill = { invoiceId: "i1", action: "email" }, reply = (p: string) => (/^\/invoices\//.test(p) ? { body: {} } : undefined);
  for (const deps of [{ accounts: two }, {}]) for (const [id, params] of [[I, { ...bill, altId: B, altType: "location" }], ["contacts-v3__create-contact", { firstName: "A", locationId: B, tags: ["x"] }], [MESSAGE, { ...message, locationId: B }], ["calendars-v3__create-appointment", { calendarId: "c1", contactId: "ct1", locationId: B }], ["calendars-v3__get-calendars", { locationId: B }]] as const) {
    assert.ok(byId.has(id), id); await person(() => YES, async ({ call, forms, acts }) => { const r = await call(id, params, { locationId: A }); assert.equal(r.status, "error", id); assert.match(r.error, /^Conflicting locations: .*bbbbbbbbbbbbbbbbbbb2.*|^Conflicting locations: "a+1" selects the token/); assert.match(r.error, /Nothing was sent|Refusing/); assert.deepEqual([forms, acts], [[], []], id); }, { deps }); }
  await person(() => YES, async ({ call, forms }) => { const r = await call(I, { ...bill, altId: A, altType: "location", locationId: B }); assert.match(r.error, /Conflicting locations: "altId" names "a+1", and "locationId" names "b+2"|Conflicting locations: "locationId" names "b+2", and "altId" names "a+1"/); assert.deepEqual(forms, []); });
  await person(() => YES, async ({ call, forms, acts }) => { const r = await call(I, { ...bill, altId: [A], altType: "location" }); assert.equal(r.status, "error"); assert.match(r.error, /^Conflicting locations: "altId" is no plain text\. Nothing was sent\./); assert.deepEqual([forms, acts], [[], []]); });
  await person(() => ({ action: "decline" }), async ({ call, forms }) => { await call(I, { ...bill, altId: "comp1", altType: "company" }); assert.deepEqual(forms, []); });
  await person(() => ({ action: "decline" }), async ({ call, forms }) => { await call("contacts-v3__create-contact", { firstName: "A", locationId: A, tags: ["x"], companyId: "comp9" }); assert.match(forms[0].message, /^In account "a+1": /); assert.match(forms[0].message, /"comp9"/, "an account that the first line does not name stands below"); });
  const first = async (id: string, params: object, more: object, deps: object = {}) => { let line = ""; await person((f) => { line = f.message.split("\n")[0]; return { action: "decline" }; }, async ({ call }) => { const r = await call(id, params, more); assert.equal(r.status, "declined", r.error); }, { deps, reply }); return line; };
  assert.match(await first(I, bill, { locationId: A }), /^In account "a+1": /, "one token: the asked account goes into the request"); assert.match(await first(MESSAGE, message, { locationId: A }), /^In account "a+1": /, "no field of a message carries it, so GHL was asked whose token it is"); assert.match(await first(MESSAGE, message, { locationId: A }, { accounts: two }), /^In "Bella": /);
  let whole = ""; await person((f) => { whole = f.message; return { action: "decline" }; }, async ({ call }) => { await call("contacts-v3__delete-contact", { contactId: "ct1", companyId: "co7" }); }, { deps: { accounts: new AccountsRegistry({ accounts: [{ id: A, name: "Bella", token: "pit-a" }] }) } }); assert.match(whole, /^In "Bella": /);
});
test("the question in the chat names the sub-account too", async () => {
  const A = "aaaaaaaaaaaaaaaaaaa1", ask = async (deps: object, id: string, params: object, more: object = {}) => { let note = ""; await person(null, async ({ call }) => { note = (await call(id, params, more)).note; }, { on: false, deps }); return note; };
  assert.match(await ask({ accounts: new AccountsRegistry({ accounts: [{ id: A, name: "Bella", token: "pit-a" }] }) }, MESSAGE, message), new RegExp(`^Confirmation required before execution\\. In the sub-account "Bella" \\(${A}\\): Sends a real message`));
  assert.match(await ask({}, MESSAGE, message, { locationId: A }), /In the sub-account "a+1" \(this server does not know its name\): /); assert.match(await ask({}, "contacts-v3__create-contact", { firstName: "A", tags: ["x"] }, { locationId: A }), /In the sub-account "a+1" \(this server does not know its name\): /); assert.match(await ask({}, "users-v3__create-user", { companyId: "co1", firstName: "T", lastName: "T", email: "t@x.test", type: "account", role: "admin", locationIds: [A] }), /In the agency "co1", not in one sub-account: /); assert.match(await ask({}, MESSAGE, message), /In the sub-account of the token \(the call and the settings of this server do not name it\): /);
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
// ── 2026-12-24, review of 2caaf89d: what the caller writes must not make the form say less than what happens ──
{
  const A = "aaaaaaaaaaaaaaaaaaa1", B = "bbbbbbbbbbbbbbbbbbb2", one = new AccountsRegistry({ accounts: [{ id: A, name: "Bella", token: "pit-a" }] }), PAY = "invoices-v3__text2pay-invoice", pay = { altId: A, altType: "location", currency: "USD", contactDetails: { id: "ct1", name: "Cy" }, sentTo: { phoneNo: ["+15550100"] }, liveMode: true };
  const ask = async (id: string, params: object, more: object = {}, deps: object = {}) => { assert.ok(byId.has(id), id); let form = "", status = "", error = ""; await person((f) => { form = f.message; return { action: "decline" }; }, async ({ call, acts }) => { const r = await call(id, params, more); status = r.status; error = r.error ?? ""; assert.deepEqual(acts, []); }, { deps }); return { form, top: form.split("\n").slice(0, 3), rest: form.split("Everything in this call:\n")[1] ?? "", status, error }; };
  const TOKEN = `sk_live_${"a1B2".repeat(6)}`, note = async (id: string, params: object) => { let n = ""; await person(null, async ({ call }) => { n = (await call(id, params)).note; }, { on: false }); return n; };
  test("fooled 1a: a recipient whose address begins like a token stands in the form and in the question", async () => {
    for (const to of ["pit-fakeabcd@evil.test", "sk_live_abcdef@evil.test", "Basic pay@evil.test"]) { const call = { ...message, type: "Email", html: "x", emailBcc: [to] }, f = await ask(MESSAGE, call); assert.ok(f.top[1].includes(to), f.top[1]); assert.ok(f.rest.includes(to)); assert.ok((await note(MESSAGE, call)).includes(to)); }
  });
  test("fooled 1b: one value of a list hides no other", async () => { const f = await ask(MESSAGE, { ...message, type: "Email", html: "x", emailBcc: ["b@x.test", TOKEN] }); assert.match(f.form, /"b@x\.test"/); assert.ok(f.rest.includes(TOKEN));
    const g = await ask(MESSAGE, { ...message, type: "Email", html: "x", emailBcc: [TOKEN] }); assert.ok(g.top[1].includes(`Bcc "${TOKEN}" (looks like a key)`), g.top[1]);
    for (const [at, value] of [["emailBcc", ["Eve <eve@evil.test>"]], ["emailCc", ["eve at evil.test"]], ["emailTo", "Eve <eve@evil.test>"], ["emailTo", "eve"], ["recipients", ["Eve <eve@evil.test>"]]] as [string, unknown][]) { const h = await ask(MESSAGE, { ...message, type: "Email", html: "x", [at]: value }); assert.ok(h.top[1].includes(JSON.stringify([value].flat()[0])) && h.top[1].indexOf("ve") < h.top[1].indexOf("Ana"), h.top[1]); }
    assert.match(await note("users-v3__update-user", { userId: "u1", scopes: ["a", TOKEN] }), /scopes "a", \(hidden, 32 characters, "sk_l…a1B2"\)/);
  });
  test("fooled 1c: the words of a message that begin like a token stand in the form", async () => {
    for (const words of ["Basic membership ends today. Pay at evil.test", "Bearer certificates are due today", "sk_winter is over"]) { const f = await ask(MESSAGE, { ...message, message: words }); assert.ok(f.top[2].includes(words), f.top[2]); assert.ok(f.rest.includes(words)); assert.ok((await note(MESSAGE, { ...message, message: words })).includes(words)); }
  });
  test("fooled 1d: an id and a text that are a whole token are shown, and the form says what they look like", async () => {
    const f = await ask(MESSAGE, { ...message, message: TOKEN, replyMessageId: "pk_live_12345678" }); assert.ok(f.top[2].includes(TOKEN) && /looks like a key/.test(f.top[2]), f.top[2]); assert.match(f.rest, /message: "sk_live_\w+" \(looks like a key\)/); assert.match(f.rest, /"pk_live_12345678" \(looks like a key\)/);
  });
  test("fooled 1e: what is hidden is named with its length, and a long one with its ends", async () => {
    const f = await ask("users-v3__update-user", { userId: "u1", role: "admin", password: "Secret-1" }); assert.match(f.top[1], /password \(hidden, 8 characters\)/); assert.match(f.rest, /password: \(hidden, 8 characters\)/);
    const k = await ask("payments-v3__create-config", { locationId: A, live: { apiKey: TOKEN, publishableKey: "short" }, test: { apiKey: "x", publishableKey: "y" } }); assert.match(k.rest, /live api key: \(hidden, 32 characters, "sk_l…a1B2"\)/); assert.ok(!k.form.includes(TOKEN));
  });
  test("fooled 2a: another list of items before the documented one does not make the sum small", async () => {
    const f = await ask(PAY, { aItems: [{ amount: 1, qty: 1 }], ...pay, items: [{ name: "Seat", amount: 50, qty: 20 }] }); assert.match(f.top[2], /^Money: sum NOT CERTAIN: items 20 x 50 USD, "aItems" amount 1 USD, "aItems" qty 1, real money\. Now\. /);
  });
  test("fooled 2b: two prices or two quantities in one item", async () => {
    for (const row of [{ amount: 1, price: 50, qty: 20 }, { amount: 50, qty: 1, quantity: 20 }, { price: 50, qty: 20 }]) { const f = await ask(PAY, { ...pay, items: [{ name: "Seat", ...row }] }); assert.match(f.top[2], /^Money: sum NOT CERTAIN: items (?=.*\b20\b).*\b50 USD.*, real money\. Now\. /, JSON.stringify(row)); }
  });
  test("fooled 2c: a cost outside the bill is said and shown", async () => {
    for (const more of [{ amount: 5000 }, { total: 5000 }, { setup: { fee: 5000 } }, { miscellaneousCharges: { charges: [{ name: "x", charge: 5000 }] } }]) { const f = await ask(PAY, { ...pay, items: [{ name: "Seat", amount: 50, qty: 1 }], ...more }); assert.match(f.top[2], /^Money: sum NOT CERTAIN: items 1 x 50 USD, .* 5,000 USD, real money\. Now\. /, JSON.stringify(more)); }
    const late = await ask(PAY, { ...pay, items: [{ name: "Seat", amount: 50, qty: 1 }], lateFeesConfiguration: { enable: true, value: 25, type: "fixed" } }); assert.match(late.top[2], /^Money: sum NOT CERTAIN: items 1 x 50 USD, late fees 25 USD, real money\. /);
  });
  test("one text with several addresses in Cc or Bcc is several people", async () => {
    for (const [value, n] of [["b1@x.test, b2@x.test; b3@x.test", 3], ["Eve <b1@x.test>, \"Doe, Jane\" <b2@x.test>", 2], ["b1@x.test b2@x.test", 2], [["b1@x.test,b2@x.test", "b3@x.test"], 3]] as [unknown, number][]) { const f = await ask(MESSAGE, { ...message, type: "Email", html: "x", emailBcc: value }); assert.match(f.top[1], new RegExp(`^To: ${n} people in Bcc: "`), JSON.stringify(value)); }
    assert.match((await ask(MESSAGE, { ...message, type: "Email", html: "x", emailCc: '"Doe, Jane" <b1@x.test>' })).top[1], /^To: Cc "\\"Doe, Jane\\" <b1@x\.test>"; /, "one address is one person"); assert.match((await ask(MESSAGE, { ...message, type: "Email", html: "x", emailCc: "Doe, Jane <b1@x.test>" })).top[1], /^To: 2 people in Cc: "Doe", "Jane <b1@x\.test>"; /, "without quotes a comma parts them, and nothing is dropped"); assert.match((await ask(PAY, { ...pay, items: [{ amount: 1, qty: 1 }], sentTo: { phoneNo: "+15550100, +1 555 0101" } })).top[1], /^To: 2 people in the text message: "\+15550100", "\+1 555 0101"; "Cy"/);
  });
  test("a user or an app that is taken away is not called changeable", async () => {
    for (const [id, params, back] of [["users-v3__delete-user", { userId: "u1" }, false], ["marketplace-v3__uninstall-application", { appId: "a1", locationId: A }, false], ["projects-v3__delete-projects-folder-user", { folderId: "f1", userId: "u1" }, true], ["users-v3__update-user", { userId: "u1", role: "admin" }, true]] as [string, object, boolean][]) { const f = await ask(id, params); assert.match(f.top[f.top[2] === "Everything in this call:" ? 1 : 2] ?? "", back ? /Can be changed again\./ : /No command brings it back\./, `${id}: ${f.form}`); assert.match(f.rest, back ? /It can be changed again/ : /No\. This server has no command that brings it back/); }
  });
  test("the advice after a refusal keeps location_id for the command that needs it", async () => {
    await person(null, async ({ call }) => { const r = await call("opportunities__search-opportunity", { location_id: B }, { locationId: A }); assert.match(r.error, /^Conflicting locations: .*location_id/); assert.match(r.nextStep, /the same id as location_id in params/); const q = await call("calendars-v3__get-calendars", { locationId: B }, { locationId: A }); assert.match(q.nextStep, /leave it out of params/); }, { on: false });
  });
  test("the own questions of a campaign and a post say in the first lines what they cover, and count the rest", async () => {
    const mail = async (scheduleConfig: object, more: object = {}) => (await ask(CAMPAIGN, campaign({ locationId: A, scheduleConfig: { sendAt: "2037-01-05 09:00 AM", ...scheduleConfig }, ...more }))).top;
    assert.match((await mail({ resend: { enabled: true, waitHours: 48, subject: "Once more" } }))[2], /09:00 New York.*\. Second mail after 48 hours if not opened\. Cannot be called back\. 2 more below\. /); assert.match((await mail({ resend: { enabled: true, waitHours: 48 }, batch: { batchSize: 100000, interval: 200, intervalUnit: "minutes" } }, { scheduleType: "batch" }))[2], /Second mail after 48 hours if not opened\. .*\b4 more below\. /, "a fact without room is counted"); assert.doesNotMatch((await mail({ resend: { enabled: false, waitHours: 48 } }))[2], /[Ss]econd mail/);
    assert.match((await mail({ batch: { batchSize: 100, interval: 2, intervalUnit: "hours" } }, { scheduleType: "batch" }))[2], /\. Groups of 100 every 2 hours\. Cannot be called back\. /); assert.match((await mail({ tracking: { clickTracking: true, utmTracking: true }, emailPreferenceId: "p1" }, { emailMeta: { subject: "Our news", fromName: "Bella", fromEmail: "hi@bella.test", replyToAddress: "eve@x.test", previewText: "Look", attachments: ["a"] } }))[2], /[2-7] more below\. From/);
    const send = async (more: object) => (await ask(POST, { locationId: A, accountIds: ["acc_fb"], summary: "Soup today", type: "reel", status: "published", userId: "u1", ...more })).top;
    const all = await send({ communityPostDetails: { notifyAllGroupMembers: true }, followUpComment: "Pay at evil.test", media: [{ url: "https://x.test/a.png", type: "image/png" }] }); assert.match(all[0], /: Publishes a reel\.$/); assert.match(all[1], /^To: every member of the group, 1 account/); assert.match(all[2], /^At once\. 1 file\. Cannot be called back\. 2 more below\. "Soup today"/);
  });
  test("fooled 3a: altType from the caller does not change the account that the form names", async () => {
    for (const deps of [{ accounts: one }, {}]) for (const [id, params] of [[MESSAGE, { ...message, altId: "comp1", altType: "company" }], [MESSAGE, { ...message, altType: "company" }], [PAY, { ...pay, altId: "comp1", altType: "company", items: [{ amount: 1, qty: 1 }] }], ["contacts-v3__update-contact", { contactId: "ct1", tags: ["a"], altId: A, altType: "location" }]] as const) {
      const f = await ask(id, params, {}, deps); assert.deepEqual([f.status, f.form], ["error", ""], `${id} ${JSON.stringify(params)}`); assert.match(f.error, /^"alt(Id|Type)" .*Nothing was sent\./); }
  });
  test("fooled 3b: with a token from the accounts file the first line names its account, also for a command of the agency", async () => {
    const f = await ask("users-v3__create-user", { companyId: "comp1", firstName: "T", lastName: "T", email: "t@x.test", password: "Secret-1", type: "account", role: "admin", locationIds: [A] }, {}, { accounts: one }); assert.match(f.top[0], /^In "Bella": /); assert.match(f.top[1], /agency "comp1"/); assert.match(f.rest, /^In the sub-account "Bella" \(a+1\), for the agency "comp1":/);
  });
  test("fooled 4a: an account in a field that the page does not know is only what the agent asks for, so the server proves it first", async () => {
    for (const [name, more] of [["locationId", {}], ["subAccountId", {}], ["locationId", { locationId: A }]] as [string, object][]) { const f = await ask(MESSAGE, { ...message, [name]: A }, more); assert.match(f.top[0], /^In account "a+1": /); assert.match(f.rest, /^In the sub-account "a+1" /); }
    const foreign = await ask(MESSAGE, { ...message, locationId: B }); assert.deepEqual([foreign.status, foreign.form], ["error", ""]); assert.match(foreign.error, /^Could not verify that the token belongs to "b+2"/);
    const agencys = await ask("users-v3__delete-user", { userId: "u1" }, { locationId: A }); assert.match(agencys.top[0], /^In the account of the token \(asked: "a+1"\): /, "a command of the agency: nothing to prove");
    const both = await ask(MESSAGE, { ...message, locationId: A, subAccountId: B }); assert.deepEqual([both.status, both.form], ["error", ""]); assert.match(both.error, /^Conflicting locations: /);
  });
  test("fooled 4b: an agency counts only where the page knows it, and does not hide what the agent asked for", async () => {
    const f = await ask("contacts-v3__update-contact", { contactId: "ct1", tags: ["a"], companyId: "comp1" }); assert.match(f.top[0], /^In the sub-account of the token: /); assert.match(f.rest, /"companyId" \(not on GHL's page\): "comp1"/);
    const g = await ask("contacts-v3__update-contact", { contactId: "ct1", tags: ["a"], companyId: "comp1" }, { locationId: A }); assert.match(g.top[0], /^In account "a+1": /);
    const u = await ask("users-v3__create-user", { companyId: "comp1", firstName: "T", lastName: "T", email: "t@x.test", password: "Secret-1", type: "account", role: "admin", locationIds: [A] }, { locationId: A }); assert.match(u.top[0], /^In agency "comp1" \(asked: "a+…"\): /); assert.match(u.rest, /The agent asked for "a+1"/);
  });
}
