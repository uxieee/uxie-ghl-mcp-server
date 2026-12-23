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
import { askPerson, askPersonSwitch } from "../src/ask-person.js";
import { serverInstructions } from "../src/instructions.js";
import { registerTools } from "../src/tools.js";
import { CAMPAIGN, MESSAGE, byId, c, campaign, message } from "./fixtures/send-world.js";

type Form = { message: string; requestedSchema: any };
type Answer = { action: "accept" | "decline" | "cancel"; content?: Record<string, string> };
const YES: Answer = { action: "accept", content: { answer: "yes" } }, TAGS = "contacts__add-tags", tag = (n: number) => ({ contactId: `ct${n}`, tags: ["vip"] });
/** A client that answers each form with `answer`; without it the client can show none. */
async function person(answer: ((form: Form) => Answer | Promise<Answer>) | null, work: (w: { call: (id: string, params: object, more?: object, signal?: AbortSignal) => Promise<any>; forms: Form[]; acts: string[]; counts: { n: number } }) => Promise<void>, { capability = {} as object, formMs = undefined as number | undefined, on = true } = {}) {
  const forms: Form[] = [], acts: string[] = [], counts = { n: 1240 }, server = new McpServer({ name: "s", version: "1" }), client = new Client({ name: "c", version: "1" }, { capabilities: answer ? { elicitation: capability } : {} });
  if (answer) client.setRequestHandler(ElicitRequestSchema, async (r) => { forms.push(r.params as never); return (await answer(r.params as never)) as never; });
  registerTools(server, { catalog: c, searchIndex: [] as never, actionById: byId, categorySummary: "", getToken: () => "pit-test", rateLimiter: { check: () => true } as never, actionTips: {}, ...(on && { askPerson: askPerson(server, formMs) }) } as never);
  const [a, b] = InMemoryTransport.createLinkedPair(); await Promise.all([server.connect(a), client.connect(b)]);
  const real = globalThis.fetch; globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(String(url)), read = (init.method ?? "GET") === "GET" || /estimate$|validate$/.test(u.pathname); if (!read) acts.push(`${init.method} ${u.pathname}`);
    const body = /estimate$/.test(u.pathname) ? { count: counts.n } : /validate$/.test(u.pathname) ? { ready: true, errors: [], warnings: [] } : /^\/locations\//.test(u.pathname) ? { location: { timezone: "Europe/Berlin" } } : read ? { contact: { firstName: "Ana", email: "ana@x.test" } } : { ok: 1 };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try { await work({ forms, acts, counts, call: async (action_id, params, more = {}, signal) => ((await client.callTool({ name: "execute_action", arguments: { action_id, params: params as never, ...more } }, undefined, { signal })) as any).structuredContent }); }
  finally { globalThis.fetch = real; await client.close(); await server.close(); }
}

test("the person sees the whole question, people first, and their yes sends the call once", async () => {
  await person(() => YES, async ({ call, forms, acts }) => {
    const r = await call(MESSAGE, { ...message, type: "Email", html: "<p>Hi</p>", emailBcc: ["b@x.test"] }); assert.equal(r.ok, true); assert.deepEqual(acts, ["POST /conversations/messages"]); assert.equal(forms.length, 1);
    assert.match(forms[0].message, /^Sends a real message to the contact\. GHL knows the contact as "Ana", "ana@x\.test"\. This call: emailBcc "b@x\.test".*html "<p>Hi<\/p>"/); assert.doesNotMatch(forms[0].message, /confirm=true|execute_action|Ask the user/);
    assert.deepEqual(forms[0].requestedSchema.properties.answer.enum, ["yes", "no"]); assert.deepEqual(forms[0].requestedSchema.required, ["answer"]);
    await call(MESSAGE, { ...message, message: "Again" }); assert.equal(forms.length, 2, "every call its own yes"); await call(MESSAGE, message); await call(MESSAGE, message); assert.match(forms[3].message, /The same call was sent at .* A yes now does it once more\./);
  });
});
test("no, a closed form, a form without a clear yes, and nobody there: nothing is sent, also with confirm=true", async () => {
  for (const [answer, status, says] of [[{ action: "decline" }, "declined", /said no.*Nothing was sent\. Do not send it again/], [{ action: "accept", content: { answer: "no" } }, "declined", /said no/], [{ action: "cancel" }, "not_answered", /Nobody answered.*Nothing was sent/], [{ action: "accept", content: {} }, "not_answered", /Nothing was sent/], [{ action: "accept", content: { answer: "Yes!" } }, "not_answered", /Nothing was sent/], [{ action: "accept" }, "declined", /Nothing was sent/]] as const)
    await person(() => answer as Answer, async ({ call, acts, forms }) => { for (const more of [{}, { confirm: true }]) { const r = await call(MESSAGE, message, more); assert.deepEqual([r.status, r.ok], [status, false], JSON.stringify(answer)); assert.match(r.note, says); } assert.deepEqual(acts, []); assert.equal(forms.length, 2); });
  await person(() => new Promise(() => {}), async ({ call, acts }) => { assert.equal((await call(MESSAGE, message)).status, "not_answered"); assert.deepEqual(acts, []); }, { formMs: 50 });
});
test("a client that cannot show a form: refused, with the way to switch it off", async () => {
  const refused = async (answer: null | (() => Answer), capability = {}) => person(answer, async ({ call, acts, forms }) => {
    for (const more of [{}, { confirm: true }]) for (const [id, p] of [[MESSAGE, message], ["contacts__delete-contact", { contactId: "ct1" }], [CAMPAIGN, campaign({ scheduleConfig: { sendAt: "2037-01-05 09:00 AM" } })]] as const) { const r = await call(id, p, more); assert.equal(r.status, "error", id); assert.match(r.error, /GHL_ASK_PERSON=1.*this client cannot show one\. Nothing was sent\. To work without this, take GHL_ASK_PERSON out of the settings/); }
    assert.deepEqual([acts, forms], [[], []]); assert.equal((await call("contacts__get-contact", { contactId: "ct1" })).ok, true, "a read goes on"); assert.equal((await call("contacts__create-note", { contactId: "ct1", body: "x" })).ok, true, "so does an ordinary write");
  }, { capability });
  await refused(null); await refused(() => YES, { url: {} }); // a client that can only open links
});
test("a call whose yes covers several still asks in the chat, and a preview opens no form", async () => {
  await person(() => YES, async ({ call, forms, acts }) => {
    const r = await call(TAGS, tag(1)); assert.equal(r.status, "confirmation_required"); assert.match(r.note, /Ask the user\. Only after their yes/);
    const dry = await call(MESSAGE, message, { dry_run: true }); assert.equal(dry.status, "dry_run"); assert.match(dry.note, /Send the call without asking first: it opens a form/); assert.doesNotMatch(dry.note, /confirm=true/); assert.deepEqual([forms, acts], [[], []]);
  });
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
  assert.doesNotMatch(serverInstructions(c), /GHL_ASK_PERSON/); assert.match(serverInstructions(c, true), /GHL_ASK_PERSON=1: a call that needs a yes of its own opens a form/);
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
