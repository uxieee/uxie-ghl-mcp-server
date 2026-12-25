// A HighLevel for the tests of sends: it answers by method and path, and remembers what reached it.
import { readFileSync } from "node:fs";
import { applyCatalogOverrides } from "../../src/catalog-overrides.js";
import { buildSearchIndex } from "../../src/search.js";
import { registerTools } from "../../src/tools.js";
import type { Catalog } from "../../src/types.js";

export const c: Catalog = applyCatalogOverrides(JSON.parse(readFileSync(new URL("../../data/catalog.json", import.meta.url), "utf8")));
export const byId = new Map(c.actions.map((a) => [a.id, a]));
const index = buildSearchIndex(c.actions, {});

export type Sent = { raw: unknown; method: string; path: string; query: URLSearchParams; headers: Record<string, string>; body: any };
type Reply = { status?: number; body?: unknown; lost?: boolean; error?: Error; hang?: boolean; after?: Promise<void> };
/** A HighLevel that answers by method and path; `sent` holds every request, reads too. */
export function world(replies: Record<string, Reply | ((s: Sent) => Reply)> = {}, more: object = {}) {
  const sent: Sent[] = []; const clock = { now: Date.parse("2026-12-28T10:00:00Z") }; let n = 0;
  const base: typeof replies = {
    "POST /emails/locations/loc1/campaigns/recipients/estimate": (s) => ({ body: { type: s.body.type, count: s.body.type === "all" ? 1245 : 1240 } }),
    "POST /emails/locations/loc1/campaigns/emails/cmp1/validate": { body: { ready: true, errors: [], warnings: [] } },
    "GET /contacts/ct1": { body: { contact: { id: "ct1", firstName: "Ana", lastName: "Ruiz", email: "ana@x.test" } } },
    "GET /locations/loc1": { body: { location: { id: "loc1", timezone: "Europe/Berlin" } } },
    "GET /social-media-posting/loc1/accounts": { body: { results: { accounts: [
      { id: "acc_fb", name: "Bella Bistro", platform: "facebook", type: "page", isExpired: false, active: true }, { id: "acc_ig", name: "bella.bistro", platform: "instagram", type: "profile", isExpired: true, active: true }], groups: [] } } },
    ...replies,
  };
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const u = new URL(url); const s: Sent = { raw: init?.body, method: init?.method ?? "GET", path: u.pathname, query: u.searchParams, headers: (init?.headers ?? {}) as Record<string, string>, body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body };
    sent.push(s);
    const r = base[`${s.method} ${s.path}`]; const a = typeof r === "function" ? r(s) : r ?? { body: { ok: true } };
    if (a.lost) throw new TypeError("fetch failed");
    if (a.error) throw a.error;
    if (a.after) await a.after;
    if (a.hang) await new Promise((_, no) => init.signal!.addEventListener("abort", () => no(init.signal!.reason)));
    return new Response(a.body === undefined ? "" : JSON.stringify(a.body), { status: a.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const tools = new Map<string, any>(); const texts = new Map<string, any>();
  registerTools({ registerTool: (name: string, m: unknown, h: any) => { tools.set(name, h); texts.set(name, m); } } as never, {
    catalog: c, searchIndex: index, actionById: byId, categorySummary: "", getToken: () => "pit-test",
    rateLimiter: { check: () => true } as never, actionTips: {}, now: () => clock.now, newKey: () => `key-${++n}`, ...more,
  } as never);
  const once = async (action_id: string, params: object, more: object = {}, extra: object = {}) => (await tools.get("execute_action")({ action_id, params: structuredClone(params), result_offset: 0, ...more }, extra)).structuredContent;
  const served = async <T>(work: () => Promise<T>): Promise<T> => { const real = globalThis.fetch; globalThis.fetch = fetchImpl; try { return await work(); } finally { globalThis.fetch = real; } };
  /** One call after the other: five seconds pass before each, as when somebody reads what came back. */
  const call = async (action_id: string, params: object, more: object = {}, extra: object = {}) => { clock.now += 5_000; return served(() => once(action_id, params, more, extra)); };
  /** Calls that an agent sends in one message: they arrive together. */
  const together = async (calls: [action_id: string, params: object, more?: object][]) => { clock.now += 5_000; return served(() => Promise.all(calls.map(([id, params, more]) => once(id, params, more)))); };
  /** Calls of one message in a client that runs them one after another, `gap` milliseconds apart. */
  const inRow = async (gap: number, calls: [action_id: string, params: object, more?: object][]) => { const all: any[] = []; for (const [id, params, more] of calls) { clock.now += gap; all.push(await served(() => once(id, params, more))); } return all; };
  /** What an agent does with the user's yes: the question first, then the same call with confirm=true. */
  const go = async (id: string, params: object) => { const q = await call(id, params); return q.status === "confirmation_required" ? call(id, params, { confirm: true }) : q; };
  const writes = (part: string) => sent.filter((s) => s.method !== "GET" && s.path.endsWith(part));
  /** What reached GHL and changed something there: no read before a question. */
  const acts = () => sent.filter((s) => s.method !== "GET");
  /** Another tool of the server: search_actions, describe_action. */
  const ask = async (name: string, args: object) => (await tools.get(name)(args, {})).structuredContent;
  return { ask, sent, acts, clock, call, together, inRow, go, writes, texts };
}
/** The commands whose question is read from GHL first, so that they need more than ids in a test. */
export const READS_FIRST = /^\/emails\/.*\/campaigns\/.*\/(schedule|resume)$|^\/social-media-posting\/(\{locationId\}\/(posts(\/\{id\})?|set-accounts|csv\/\{id\})|category\/queues\/\{queueId\}(\/edit\/save|\/create\/item|\/items\/\{itemId\})?)$/;
export const CAMPAIGN = "emails-v3__schedule-campaign", POST = "social-planner-v3__create-post", MESSAGE = "conversations-v3__send-a-new-message";
export const campaign = (over: object = {}) => ({ locationId: "loc1", campaignId: "cmp1", scheduleType: "scheduled", timeZone: "America/New_York", userId: "u1",
  emailMeta: { subject: "Our news", fromName: "Bella", fromEmail: "hi@bella.test" }, recipients: { type: "smart_list", smartListIds: ["sl1"] }, scheduleConfig: { sendAt: "2027-01-05 09:00 AM" }, ...over });
export const post = (over: object = {}) => ({ locationId: "loc1", accountIds: ["acc_fb"], summary: "Soup today", type: "post", status: "scheduled", scheduleDate: "2027-01-05T08:00:00Z", userId: "u1", ...over });
export const message = { type: "SMS", contactId: "ct1", message: "Hello" };

