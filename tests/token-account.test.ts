// 1.0.7: in which sub-account does a call act that names none? The table: whose token x a limit or none x the kind of the command, each
// with the right answer and with the reads that the server makes for it itself. Every id, name and token here is made up.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AccountsRegistry } from "../src/accounts.js";
import { isAgencysOwn, selectorsOf } from "../src/account-limit.js";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import { buildSearchIndex } from "../src/search.js";
import { registerTools } from "../src/tools.js";
import type { Catalog } from "../src/types.js";

const A = "aaaaaaaaaaaaaaaaaaa1", B = "bbbbbbbbbbbbbbbbbbb2";
const catalog: Catalog = applyCatalogOverrides(JSON.parse(readFileSync(new URL("../data/catalog.json", import.meta.url), "utf8")));
const searchIndex = buildSearchIndex(catalog.actions, {}), actionById = new Map(catalog.actions.map((a) => [a.id, a]));

/** What GHL says about the token: to the read of the account, and to the search of all accounts. */
const TOKENS = {
  "of the account": [200, 403], "of the account, refused with 401": [200, 401], "of another account": [403, 403], "of an agency": [200, 200],
  "search: full quota": [200, 429], "search: fault": [200, 500], "search: no answer": [200, 0], "search: only this account": [200, "own"], "search: no list": [200, "odd"],
  "without the scope": [401, 401], "account: full quota": [429, 403], "account: no answer": [0, 0], "account: another one in the answer": ["other", 403],
} as Record<string, [number | string, number | string]>;
type Setup = "accounts file" | "one token";
interface World { setup: Setup; limit?: string[]; token: string; person?: (form: string) => "yes" | "no" }
function world({ setup, limit, token, person }: World) {
  const tools = new Map<string, any>(), sent: { method: string; path: string }[] = [], forms: string[] = []; let clock = 1_800_000_000_000, state = TOKENS[token];
  const accounts = setup === "accounts file" ? new AccountsRegistry({ accounts: [A, B].map((id) => ({ id, name: `Client ${id[0].toUpperCase()}`, token: `pit-${id}` })) }, limit) : undefined;
  registerTools({ registerTool: (n: string, _m: unknown, h: any) => tools.set(n, h) } as never, { catalog, searchIndex, actionById, categorySummary: "", getToken: () => "pit-one", rateLimiter: { check: () => true } as never, actionTips: {}, now: () => (clock += 6_000),
    ...(accounts ? { accounts } : limit && { allowedLocations: limit }), ...(person && { askPerson: { can: () => true, ask: async (form: string) => { forms.push(form); return person(form); } } as never }) });
  const answer = (code: number | string, path: string) => {
    if (code === 0) throw new Error("offline");
    const body = path.startsWith("/locations/search") ? (code === "odd" ? {} : { locations: code === "own" ? [{ id: A, name: "Ours" }] : [{ id: A, name: "Ours" }, { id: "somebodyelse00000001", name: "Secret Client" }] }) : { location: { id: code === "other" ? B : path.split("/")[2], name: "Bella Dental" } };
    return new Response(JSON.stringify(typeof code === "number" && code !== 200 ? { message: "no" } : body), { status: typeof code === "number" ? code : 200, headers: { "content-type": "application/json" } });
  };
  const call = async (id: string, params: Record<string, unknown>, more: Record<string, unknown> = {}) => {
    assert.ok(actionById.has(id), id); const real = globalThis.fetch, from = sent.length;
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      const u = new URL(String(url)), path = u.pathname + u.search; sent.push({ method: init.method ?? "GET", path });
      return /^\/locations\/search\?limit=2$/.test(path) ? answer(state[1], path) : /^\/locations\/[^/]+$/.test(path) ? answer(state[0], path) : new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    try {
      const r = (await tools.get("execute_action")({ action_id: id, params: structuredClone(params), confirm: false, result_offset: 0, ...more })).structuredContent, mine = sent.slice(from), own = mine.filter((s) => /^\/locations\/(search\?limit=2|[^/]+)$/.test(s.path));
      return { status: r.status, error: String(r.error ?? ""), next: String(r.nextStep ?? ""), note: String(r.note ?? ""), reads: own.length, went: mine.length - own.length, all: JSON.stringify(r) };
    } finally { globalThis.fetch = real; }
  };
  return { call, sent, forms, accounts, tokenIsNow: (t: string) => { state = TOKENS[t]; }, tool: (name: string) => tools.get(name)({}) };
}

const FIELD_READ = ["contacts__get-contacts", { limit: 1 }], FIELD_WRITE = ["contacts-v3__create-contact", { firstName: "T" }], READ = ["contacts-v3__get-contact", { contactId: "ct1" }], WRITE = ["contacts-v3__update-contact", { contactId: "ct1", firstName: "T" }],
  ASKS = ["contacts-v3__delete-contact", { contactId: "ct1" }], AGENCY = ["companies-v3__get-company", { companyId: "co1" }] as const;
const COMMANDS = { "with a field, a read": FIELD_READ, "with a field, a write": FIELD_WRITE, "without, a read": READ, "without, a write": WRITE, "without, one that asks": ASKS, "of the agency": AGENCY } as unknown as Record<string, [string, Record<string, unknown>]>;

/** goes: it is sent. says so: sent, and the answer says that the account is not known. asks: a question. !: the question says that the account is not known. */
type Answer = "goes" | "says so" | "asks" | "asks!" | "refused";
type Row = [answer: Answer, reads: number];
/** For the commands without a field: a read, a write, one that asks today. The others are the same for every token. */
const PROVEN: Row[] = [["goes", 2], ["goes", 2], ["asks", 2]], NOBODY_KNOWS: Row[] = [["says so", 2], ["asks!", 2], ["asks!", 2]], STOPPED2: Row[] = [["refused", 2], ["refused", 2], ["refused", 2]], STOPPED1: Row[] = [["refused", 1], ["refused", 1], ["refused", 1]];
const TABLE: Record<string, { free: Row[]; limited: Row[] }> = {
  "of the account": { free: PROVEN, limited: PROVEN }, "of the account, refused with 401": { free: PROVEN, limited: PROVEN },
  "of another account": { free: STOPPED1, limited: STOPPED1 }, "of an agency": { free: NOBODY_KNOWS, limited: STOPPED2 },
  ...Object.fromEntries(["search: full quota", "search: fault", "search: no answer", "search: only this account", "search: no list"].map((t) => [t, { free: NOBODY_KNOWS, limited: STOPPED2 }])),
  ...Object.fromEntries(["without the scope", "account: full quota", "account: no answer", "account: another one in the answer"].map((t) => [t, { free: STOPPED1, limited: STOPPED1 }])),
};
const seen = (r: { status: unknown; note: string; went: number }): Answer | string => (r.status === "error" ? "refused" : r.status === "confirmation_required" ? (/NOT KNOWN/.test(r.note) ? "asks!" : "asks") : r.status === 200 ? (/NOT KNOWN/.test(r.note) ? "says so" : "goes") : String(r.status));

test("the table: whose token, a limit or none, and the kind of the command", async (t) => {
  let n = 0;
  for (const token of Object.keys(TOKENS)) for (const setup of ["accounts file", "one token"] as Setup[]) for (const limit of [undefined, [A]]) {
    const [read, write, asks] = TABLE[token][limit ? "limited" : "free"], reach = TOKENS[token][0] === 200;
    const right: Row[] = [["goes", 0], ["goes", 0], read, write, asks,
      // The agency's own commands stay as they were: refused under a limit, tried on the accounts file, and nothing for one token.
      limit ? ["refused", 0] : setup === "one token" ? ["goes", 0] : [reach ? "goes" : "refused", 1]];
    for (const [i, [kind, [id, params]]] of Object.entries(COMMANDS).entries()) {
      const what = `${token} | ${setup} | ${limit ? "limit" : "no limit"} | ${kind}`, w = world({ setup, limit, token }), r = await w.call(id, params, { locationId: A }); n++;
      assert.deepEqual([seen(r), r.reads], right[i], `${what}: ${r.error || r.note}`); assert.equal(r.went, ["goes", "says so"].includes(right[i][0]) ? 1 : 0, `${what}: only what goes is sent`);
      assert.doesNotMatch(r.all, /pit-|Secret Client|somebodyelse/, `${what}: no token, and nothing about other clients`); if (r.status === "error" && r.reads) assert.match(r.error, /Nothing was sent\.$/, what);
    }
  }
  t.diagnostic(`${n} cases`); assert.equal(n, 13 * 4 * 6);
});

test("without a named account and without a limit nothing changes for one token: no read, and the question says that the token decides", async () => {
  for (const token of Object.keys(TOKENS)) { const w = world({ setup: "one token", token }), read = await w.call(...COMMANDS["without, a read"]), write = await w.call(...COMMANDS["without, a write"]), asks = await w.call(...COMMANDS["without, one that asks"]);
    assert.deepEqual([seen(read), read.reads, seen(write), write.reads, seen(asks), asks.reads], ["goes", 0, "goes", 0, "asks", 0], token); assert.match(asks.note, /In the sub-account of the token/); assert.doesNotMatch(read.note + write.note, /NOT KNOWN/); }
});
test("a clear answer is kept until the server stops, calls at the same time share it, and one that may pass is asked again", async () => {
  const w = world({ setup: "one token", limit: [A], token: "of the account" }), many = await Promise.all(Array.from({ length: 8 }, () => w.call(...COMMANDS["without, a read"], { locationId: A }))); assert.ok(many.every((r) => r.status === 200)); assert.equal(w.sent.filter((s) => s.path.startsWith("/locations/")).length, 2, "one read of each");
  w.tokenIsNow("account: no answer"); assert.deepEqual([seen(await w.call(...COMMANDS["without, a write"], { locationId: A })), w.sent.filter((s) => s.path.startsWith("/locations/")).length], ["goes", 2]);
  for (const [first, then, reads] of [["account: no answer", "goes", [1, 2]], ["account: full quota", "goes", [1, 2]], ["without the scope", "goes", [1, 2]], ["search: full quota", "goes", [2, 1]], ["search: no answer", "goes", [2, 1]], ["search: fault", "goes", [2, 1]], ["search: only this account", "refused", [2, 0]], ["search: no list", "refused", [2, 0]], ["of another account", "refused", [1, 0]], ["of an agency", "refused", [2, 0]]] as [string, string, number[]][]) for (const setup of ["accounts file", "one token"] as Setup[]) {
    const x = world({ setup, limit: [A], token: first }), one = await x.call(...COMMANDS["without, a read"], { locationId: A }); x.tokenIsNow("of the account"); const two = await x.call(...COMMANDS["without, a read"], { locationId: A });
    assert.deepEqual([seen(one), seen(two), one.reads, two.reads], ["refused", then, ...reads], `${first}, ${setup}`); }
  const agency = world({ setup: "accounts file", token: "of the account" }); await agency.call(...COMMANDS["of the agency"], { locationId: A }); assert.equal((await agency.call(...COMMANDS["without, a read"], { locationId: A })).reads, 1, "the read of the account is not made twice");
  const two = world({ setup: "accounts file", token: "of the account" }); await two.call(...COMMANDS["without, a read"], { locationId: A }); assert.equal((await two.call(...COMMANDS["without, a read"], { locationId: B })).reads, 2, "each account for itself");
});
test("what the refusals say: whose token, that nothing was sent, and what helps", async () => {
  const say = async (token: string, setup: Setup, limit?: string[]) => { const r = await world({ setup, limit, token }).call(...COMMANDS["without, a write"], { locationId: A }); return `${r.error} | ${r.next}`; };
  assert.match(await say("of another account", "one token"), /^The token of this server belongs to another sub-account than "a+1"\. .*Nothing was sent\. \| Use the token of that sub-account\.$/); assert.match(await say("of another account", "accounts file"), /^The token configured for "Client A" \("a+1"\) cannot reach that location: the accounts file maps it to the wrong sub-account\. /);
  assert.match(await say("without the scope", "one token"), /lacks the locations read scope.* \| Give the token the scope locations\.readonly/); assert.match(await say("account: no answer", "one token"), /could not reach GHL.* \| Try again in a moment\.$/); assert.match(await say("account: full quota", "accounts file"), /GHL answered 429.* \| Try again/); assert.match(await say("account: another one in the answer", "one token"), /another location/);
  assert.match(await say("of an agency", "accounts file", [A]), /^GHL_ALLOWED_LOCATIONS limits this server, but the token is for the whole agency, and this request names no sub-account\. .*"Client A".* \| Give this sub-account its own token/); assert.match(await say("search: full quota", "one token", [A]), /did not say whether the token is for one sub-account or for the whole agency \(HTTP 429\).* \| Try again in a moment\. If it stays so: give this sub-account its own token/);
});
test("a limit with several accounts: a call that names none is refused until one is chosen", async () => {
  const w = world({ setup: "one token", limit: [A, B], token: "of the account" }), none = await w.call(...COMMANDS["without, a read"]); assert.deepEqual([none.status, none.reads, none.went], ["error", 0, 0]); assert.match(none.next, /Pass locationId/); assert.equal((await w.call(...COMMANDS["without, a read"], { locationId: A })).status, 200);
  const one = await world({ setup: "one token", limit: [A], token: "of the account" }).call(...COMMANDS["without, a read"]); assert.deepEqual([one.status, one.reads], [200, 2], "the only allowed one is meant");
});
test("an account in a field that the page does not have counts as the one that is meant, and an id that is none is never sent", async () => {
  const w = world({ setup: "one token", token: "of another account" }), r = await w.call("contacts-v3__update-contact", { contactId: "ct1", firstName: "T", locationId: A }); assert.deepEqual([r.status, r.reads, r.went], ["error", 1, 0]); assert.match(r.error, /belongs to another sub-account/);
  for (const bad of ["..", ".", "a/b", "a?b=1", "a b", "%2e%2e", "a#b"]) { const x = world({ setup: "one token", token: "of the account" }), y = await x.call(...COMMANDS["without, a write"], { locationId: bad }); assert.deepEqual([y.status, x.sent.length], ["error", 0], bad); }
});
test("with an agency token, a nested account alone is still NOT KNOWN", async () => {
  const send = { altId: A, altType: "location", action: "email", liveMode: true, userId: "u1" };
  const w = world({ setup: "one token", token: "of an agency" });
  const first = await w.call("invoices-v3__create-new-estimate", { name: "n", sendEstimateDetails: send });
  assert.equal(first.status, "confirmation_required", first.note);
  assert.match(first.note, /NOT KNOWN/);
  assert.doesNotMatch(first.note, /In the sub-account "a+1"/);
  const q = world({ setup: "one token", token: "of an agency" });
  const queue = await q.call("social-planner-v3__createQueueItem", { queueId: "q1", sessionId: "s1", modifiedPostPayload: { locationId: A, summary: "Hi", accountIds: ["acc1"] } });
  assert.equal(queue.status, "confirmation_required", queue.note);
  assert.match(queue.note, /NOT KNOWN/);
});
test("the question names the proven account; with an agency token it says NOT KNOWN, wants a yes for each call, and then goes on", async () => {
  const own = await world({ setup: "one token", token: "of the account" }).call(...COMMANDS["without, one that asks"], { locationId: A }); assert.match(own.note, /In the sub-account "Bella Dental" \(a+1\):/, "with the name that GHL gives");
  const w = world({ setup: "accounts file", token: "of an agency" }), [id, params] = COMMANDS["without, a write"], first = await w.call(id, params, { locationId: A }); assert.match(first.note, /^Confirmation required before execution\. In a sub-account that is NOT KNOWN\. "Client A" \(a+1\) is meant, but the request names no sub-account, and the token is for the whole agency:/); assert.doesNotMatch(first.note, /One yes covers/);
  const yes = await w.call(id, params, { locationId: A, confirm: true }); assert.equal(yes.status, 200); assert.match(yes.note, /NOT KNOWN/); assert.equal((await w.call(id, { ...params, contactId: "ct2" }, { locationId: A, confirm: true })).status, "confirmation_required", "another person, another yes");
  const twice = world({ setup: "accounts file", token: "of the account" }); assert.equal((await twice.call(id, params, { locationId: A })).status, 200, "with a token of the account it asks nothing, as before");
});
test("the form of GHL_ASK_PERSON says it in its first line", async () => {
  const w = world({ setup: "accounts file", token: "of an agency", person: () => "no" }), r = await w.call(...COMMANDS["without, a write"], { locationId: A }); assert.equal(r.status, "declined"); assert.match(w.forms[0], /^In an UNKNOWN account \(meant: "Client A"\): /); assert.match(w.forms[0], /\nIn a sub-account that is NOT KNOWN\. /); assert.ok(w.forms[0].split("\n")[0].length <= 90, w.forms[0].split("\n")[0]);
  const o = world({ setup: "one token", token: "of the account", person: () => "yes" }); assert.equal((await o.call(...COMMANDS["without, one that asks"], { locationId: A })).status, 200); assert.match(o.forms[0], /^In "Bella Dental": /); const quiet = world({ setup: "one token", token: "of an agency", person: () => "yes" }); assert.equal((await quiet.call(...COMMANDS["without, a read"], { locationId: A })).status, 200); assert.equal(quiet.forms.length, 0, "no form before a harmless read");
});
test("a preview proves the account too, and sends nothing else", async () => {
  for (const [token, status] of [["of the account", "dry_run"], ["of an agency", "dry_run"], ["of another account", "error"]]) { const r = await world({ setup: "one token", token }).call(...COMMANDS["without, a write"], { locationId: A, dry_run: true }); assert.deepEqual([r.status, r.went], [status, 0], token); if (token === "of an agency") assert.match(r.note, /NOT KNOWN/); }
});
test("list_locations shows a wrong binding only when GHL has refused the account", async () => {
  for (const [token, binding] of [["of the account", "verified"], ["of an agency", "verified"], ["of another account", "mismatched"], ["account: full quota", "unverified"], ["account: no answer", "unverified"], ["without the scope", "unverified"]]) { const w = world({ setup: "accounts file", token }); await w.call(...COMMANDS["without, a read"], { locationId: A }); assert.equal((await w.tool("list_locations")).structuredContent.locations[0].binding, binding, token); }
});
test("every command of the catalogue without a field for the account is refused for an agency token under a limit; not one of them is sent", async () => {
  const none = catalog.actions.filter((a) => !isAgencysOwn(a) && !selectorsOf(a).some((s) => s.kind === "one" || s.kind === "alt") && !/last-visited-at|updateAndSchedule/.test(a.path)); assert.ok(none.length > 300, String(none.length));
  for (const setup of ["accounts file", "one token"] as Setup[]) { const w = world({ setup, limit: [A], token: "of an agency" });
    for (const a of none) { const r = await w.call(a.id, Object.fromEntries(a.parameters.filter((p) => p.in === "path" || (p.required && p.in === "query")).map((p) => [p.name, "v1"])), { locationId: A }); assert.deepEqual([r.status, r.went], ["error", 0], `${setup} ${a.id}: ${r.note}`); assert.match(r.error, /the token is for the whole agency/, a.id); } }
});
