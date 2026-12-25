/**
 * What the server remembers about its own calls while it runs: the questions it has shown, the sends whose answer nobody saw,
 * and the keys that make a repeat safe. It is in memory only, so a restart forgets it.
 *
 * Why (1.0.6, 2026-12-23): `confirm=true` was a promise that nobody checked. In 463 recorded calls 16 came with it, and 15 of
 * them had shown no question before. A lost answer was called an error, and an error invites a second send.
 *
 * A question opens a ticket for 30 minutes and one account.
 *  - Strict (everything else; risk.ts, needsOwnYes): for exactly these parameters, one use.
 *  - Light (only the written exceptions): for this command and this reason, and for 50 calls at most, so that one tag for 50 contacts
 *    costs one question.
 * It counts only for a call that arrives 5 seconds or more after the last question that went back, for this call or another. A call
 * that comes earlier gets its question again, and so starts the 5 seconds again. A client may run the calls of one message one
 * after another (Claude Code: 1.3 to 2 seconds apart, measured on 2026-12-24): twelve calls with confirm=true, or four questions
 * and then their four confirms, take longer than 5 seconds, and still nobody has read a question. When 5 seconds have gone by without
 * a new question, all that are open count as read, and stay so: eight messages under one yes of the user all go out, also when a new
 * question comes in between.
 */
import type { CatalogAction } from "./types.js";

const MINUTE = 60_000;
export const TICKET_MS = 30 * MINUTE;
/** Nobody reads a question and says yes in less. */
export const READ_MS = 5_000;
/** So many calls go out under one light yes; then the question comes again, with this number. */
export const MOST_PER_YES = 50;
/** So long after a lost answer the same call asks first. */
export const LOOK_FIRST_MS = 10 * MINUTE;
/** GHL's pages name 24 hours for most keys, and no page names less. */
const KEY_MS = 24 * 60 * MINUTE;

/** GHL took the call, or not: it never said. */
export class NoAnswer extends Error {}

type Params = Record<string, unknown>;
export interface Answer { status: number; data: unknown; rateLimit?: unknown }
export interface Outcome { result: Answer; unknown: boolean }
/**
 * One call, as a person would tell it apart from another. `reason` is what a light yes covers besides the command: the sentence of
 * its question and what makes the act a stronger one (risk.ts, reachOf). It is null when the call does not ask. `same`: the request itself,
 * when several commands make the same one (v4.ts): then that tells calls apart, and not the name that the agent used.
 */
export interface Call { arrived: number; route: string; account: string; params: Params; reason: string | null; strict: boolean; keyHeader?: string; ownKey?: string; same?: { route: string; account: string; params: Params } }
/** `shown` is what its question said, for a question that was read from GHL (question.ts). */
export interface Ticket { giveBack(): void; release(): void; shown?: unknown; askedAt?: number }
interface Past { route: string; sent: string; at: number; state: "running" | "unknown" | "known"; status?: number; key?: string; params: Params; asked?: "shown" | "read"; work?: Promise<Outcome>; kept?: true }

/** The same for a v2 id and its v3 twin, whatever they call their parameters. */
export const routeOf = (a: Pick<CatalogAction, "method" | "path">) => `${a.method.toUpperCase()} ${pathOf(a)}`;
const pathOf = (a: Pick<CatalogAction, "path">) => a.path.replace(/\{[^}]*\}/g, "{}").replace(/\/$/, "");

const isKeyName = (name: string) => name.toLowerCase().replace(/[-_]/g, "") === "idempotencykey";
/** An answer to a call that another call waits for too, or whose client had left. */
export interface Shared { at: number; running: boolean; outcome: Promise<Outcome> }
/** The header under which this command takes a key, as its page writes it. */
export const keyHeaderOf = (a: CatalogAction) => a.parameters.find((p) => p.in === "header" && isKeyName(p.name))?.name;
/** A key in the call that would land in the body, where GHL does not look for it. */
export function strayKey(a: CatalogAction, params: Params): string | undefined {
  const known = new Set([...a.parameters.map((p) => p.name), ...Object.keys((a.requestBody?.schema?.properties ?? {}) as object)]);
  return Object.keys(params).find((name) => isKeyName(name) && !known.has(name));
}

/** The same text for the same content, in whatever order an agent writes it. */
const plain = (v: unknown): unknown => (Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, plain((v as Params)[k])])) : v);
const idOf = (route: string, account: string, params: Params, keyHeader?: string) => JSON.stringify([route, account, plain(Object.fromEntries(Object.entries(params).filter(([k]) => k !== keyHeader)))]);
/** What a yes is bound to: the request itself. */
const exact = (c: Call) => { const { route, account, params } = c.same ?? c; return idOf(route, account, params, c.keyHeader); };
/** Under what a send is remembered: the request, and the command that asked for it. A service can go from version 4 back to version 3 between two calls (v4.ts), and then only the second one finds the first send. */
const names = (c: Call) => [...new Set([exact(c), idOf(c.route, c.account, c.params, c.keyHeader)])];
/** A repeat that carries the key of the lost send. An agent that sets another key makes it a new send. */
const repeats = (c: Call, p?: Past) => p?.state === "unknown" && p.key !== undefined && p.sent === exact(c) && (c.ownKey === undefined || c.ownKey === p.key);
const ticketOf = (c: Call) => (c.strict ? exact(c) : JSON.stringify([c.route, c.account, c.reason, c.same?.route ?? null]));      // a light yes was given to one request, so it ends when the service goes back to version 3

/** The ids on the first level of an answer that has any: `{ id }`, `{ contact: { id } }`, `{ results: { post: { _id } } }`. */
function idsIn(data: unknown): string[] {
  for (let level = [data], deep = 0; deep < 3; deep++) {
    const objects = level.filter((x): x is Params => !!x && typeof x === "object" && !Array.isArray(x));
    const ids = objects.flatMap((o) => [o.id, o._id]).filter((x): x is string => typeof x === "string" && x !== "");
    if (ids.length) return ids;
    level = objects.flatMap((o) => Object.values(o));
  }
  return [];
}
/** Where an object that is created at one address is deleted at another. */
const HOME: Record<string, string> = { "/calendars/events/appointments": "/calendars/events", "/calendars/events/block-slots": "/calendars/events" };
/** Nobody knows whether these answer with an object that was there before. */
const NOT_SURELY_NEW = new Set(["/conversations", "/calendars/{}/notifications"]);

export class Sends {
  private readonly questions = new Map<string, { until: number; shown?: unknown; sent: number; read?: true; }>();
  /** When the last question went back, for any call. */
  private lastAsked = -Infinity;
  private readonly past = new Map<string, Past>();
  private readonly keys = new Map<string, { key: string; until: number }>();
  /** Which call a key went out with. */
  private readonly keyUsed = new Map<string, { id: string; at: number }>();
  private readonly made = new Set<string>();
  /** Calls between their yes and their send: the server may still read something. The same call waits here to see what comes of it. */
  private readonly claims = new Map<string, Promise<void>>();

  private pastOf(c: Call): Past | undefined { for (const id of names(c)) { const p = this.past.get(id); if (p) return p; } return undefined; }

  constructor(private readonly now: () => number = Date.now, private readonly newKey: () => string = () => crypto.randomUUID()) {}

  /** The question for this call was shown, or its preview. The wait starts now, also when it was shown before. */
  ask(c: Call, shown?: unknown): void {
    this.forget();
    this.quiet(c.arrived);
    const t = this.now(), p = this.pastOf(c);
    if (c.reason !== null || p?.state === "unknown") this.lastAsked = t;
    this.questions.set(ticketOf(c), { until: t + TICKET_MS, shown, sent: 0 });
    if (p?.state === "unknown") p.asked = "shown";
  }

  /** A call that arrives 5 seconds or more after the last question: whoever sends it had the time to read all that are open. */
  private quiet(arrived: number): void {
    if (arrived < this.lastAsked + READ_MS) return;
    for (const q of this.questions.values()) q.read = true;
    for (const p of this.past.values()) if (p.asked) p.asked = "read";
  }

  /** May this call go out? Null means: show the question. A strict ticket is used up here; `giveBack` when nothing was sent. */
  take(c: Call, confirmed: boolean): Ticket | null {
    this.quiet(c.arrived);
    const p = this.pastOf(c);
    const lost = p?.state === "unknown" && !repeats(c, p) && this.now() - p.at < LOOK_FIRST_MS;
    if (lost && !(confirmed && p.asked === "read")) return null;
    if (c.reason === null) return { giveBack() {}, release: this.claim(c) };
    const id = ticketOf(c), q = this.questions.get(id);
    if (!confirmed || !q?.read || q.until < this.now() || q.sent >= MOST_PER_YES) return null;
    if (c.strict) this.questions.delete(id); else q.sent++;
    return { giveBack: () => { if (c.strict) this.questions.set(id, q); else q.sent--; }, release: this.claim(c), shown: q.shown, askedAt: q.until - TICKET_MS };
  }

  /** With GHL_ASK_PERSON (ask-person.ts): the call is claimed before the person is asked. */
  byPerson(c: Call): Ticket { return { giveBack() {}, release: this.claim(c) }; }
  /** The person said yes in the form. A light yes covers more calls like this one, 50 in all. */
  granted(c: Call, t: Ticket, shown?: unknown): Ticket {
    if (c.strict) return t;
    const q = { until: this.now() + TICKET_MS, shown, sent: 1, read: true as const };
    this.questions.set(ticketOf(c), q);
    return { ...t, giveBack() { q.sent--; } };
  }
  /** A light yes that a person gave before, when it still covers this call; with GHL_ASK_PERSON only a form gives one. After a lost answer the same call asks again. */
  openYes(c: Call): Ticket | null {
    const q = c.strict || c.reason === null ? undefined : this.questions.get(ticketOf(c)), p = this.pastOf(c);
    if (!q || q.until < this.now() || q.sent >= MOST_PER_YES || (p?.state === "unknown" && !repeats(c, p) && this.now() - p.at < LOOK_FIRST_MS)) return null;
    q.sent++;
    return { giveBack() { q.sent--; }, release: this.claim(c), shown: q.shown };
  }
  /** Calls that one light yes would cover; while a form for one of them is open, the others wait for its answer. */
  groupOf(c: Call): string { return ticketOf(c); }

  /** So many calls have gone out under the light yes for this one that it has ended. */
  usedUp(c: Call): number { const q = c.strict || c.reason === null ? undefined : this.questions.get(ticketOf(c)); return q && q.until >= this.now() && q.sent >= MOST_PER_YES ? q.sent : 0; }

  private claim(c: Call): () => void {
    const ids = names(c); let open!: () => void;
    const claim = new Promise<void>((done) => { open = done; });
    for (const id of ids) this.claims.set(id, claim);
    return () => { for (const id of ids) if (this.claims.get(id) === claim) this.claims.delete(id); open(); };
  }

  /** While the same call stands between its yes and its send: what to wait for. */
  claimed(c: Call): Promise<void> | undefined { for (const id of names(c)) { const x = this.claims.get(id); if (x) return x; } return undefined; }

  /** What is known about the same call before this one, for its question. */
  before(c: Call): { at: number; lost: boolean; done: boolean; key?: string; sameKey: boolean } | null {
    const p = this.pastOf(c);
    if (!p || this.now() - p.at >= (p.state === "unknown" ? KEY_MS : TICKET_MS)) return null;
    return { at: p.at, lost: p.state === "unknown", done: p.state === "known" && p.status! < 300, ...(repeats(c, p) && { key: p.key }), sameKey: c.ownKey !== undefined && c.ownKey === p.key };
  }

  /** When the agent's key went out with another call: GHL would give that call's answer, or refuse this one. */
  keyOfAnother(c: Call): number | null {
    const u = c.ownKey === undefined ? undefined : this.keyUsed.get(c.ownKey);
    return u && u.id !== exact(c) && this.now() - u.at < KEY_MS ? u.at : null;
  }

  /** The key for this call: the agent's own, the one from its question or its lost send, or a new one. */
  key(c: Call): string {
    const id = exact(c), k = this.keys.get(id);
    if (k && k.until >= this.now() && (c.ownKey ?? k.key) === k.key) return k.key;
    const key = c.ownKey ?? this.newKey();
    this.keys.set(id, { key, until: this.now() + TICKET_MS });
    return key;
  }

  /** A repeat with the same key must carry the same bytes, so it carries the parameters in their first order. */
  paramsFor(c: Call): Params { const p = this.pastOf(c); return repeats(c, p) && p!.route === c.route ? p!.params : c.params; }

  /**
   * The answer to the same call when it is still on its way, for both; or when its client had stopped waiting, then once. Nothing
   * is sent for it.
   */
  shared(c: Call, signal?: AbortSignal): Shared | null {
    const p = this.pastOf(c), running = p?.state === "running";
    if (!p?.work || !(running || p.kept) || this.now() - p.at > TICKET_MS || (c.ownKey !== undefined && c.ownKey !== p.key)) return null;
    const work = p.work;
    delete p.kept;
    if (!running) delete p.work;
    return { at: p.at, running, outcome: this.wait(p, work, signal) };
  }

  /** Sends once. A client that stops waiting does not stop it. */
  send(c: Call, ticket: Ticket, key: string | undefined, signal: AbortSignal | undefined, run: () => Promise<Answer>): Promise<Outcome> {
    const id = exact(c), ids = names(c), earlier = this.pastOf(c), remember = (p?: Past) => { for (const x of ids) if (p) this.past.set(x, p); else this.past.delete(x); };
    if (key) this.keyUsed.set(key, { id, at: this.now() });
    const p: Past = { route: c.route, sent: id, at: this.now(), state: "running", params: this.paramsFor(c), ...(key && { key }) };
    remember(p);
    const work = run().catch((e: unknown): Answer => {
      if (e instanceof NoAnswer) return { status: 0, data: e.message };
      // Nothing left this machine.
      remember(earlier);
      if (key && !earlier) this.keyUsed.delete(key);
      ticket.giveBack();
      throw e;
    }).then((result): Outcome => {
      // 409 to a repeat says that the first one is still running, or is done. It is no refusal of the first.
      const unknown = result.status === 0 || result.status >= 500 || (!!key && earlier?.state === "unknown" && earlier.key === key && result.status === 409);
      p.state = unknown ? "unknown" : "known";
      p.status = result.status;
      if (!p.kept) delete p.work; // else it waits here for the client that left
      if (key && unknown) { this.keys.set(id, { key, until: this.now() + KEY_MS }); ticket.giveBack(); }
      if (!unknown) this.keys.delete(id); // "cancel, then schedule again" with an old key would only get the old answer
      const [method, path] = c.route.split(" ");
      if (method === "POST" && result.status < 300 && !unknown && !NOT_SURELY_NEW.has(path)) for (const made of idsIn(result.data)) this.made.add(`${HOME[path] ?? path} ${made}`);
      return { result, unknown };
    });
    p.work = work;
    ticket.release();
    return this.wait(p, work, signal);
  }

  /** The call deletes one object that this server created itself since it started. */
  isOwn(a: CatalogAction, params: Params): boolean {
    const last = /^(.*)\/\{([^}]+)\}\/?$/.exec(a.path);
    return a.method.toUpperCase() === "DELETE" && !!last && this.made.has(`${pathOf({ path: last[1] })} ${String(params[last[2]])}`);
  }

  private async wait(p: Past, work: Promise<Outcome>, signal?: AbortSignal): Promise<Outcome> {
    const keep = () => { p.kept = true; };
    if (signal?.aborted) keep(); else signal?.addEventListener("abort", keep, { once: true });
    try { return await work; } finally { signal?.removeEventListener("abort", keep); }
  }

  private forget(): void {
    const t = this.now();
    for (const [k, q] of this.questions) if (q.until < t) this.questions.delete(k);
    for (const [k, v] of this.keys) if (v.until < t) this.keys.delete(k);
    for (const [k, v] of this.keyUsed) if (t - v.at > KEY_MS) this.keyUsed.delete(k);
    for (const [k, p] of this.past) if (p.state !== "running" && t - p.at > KEY_MS) this.past.delete(k);
  }
}
