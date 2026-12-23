/**
 * What the server reads before it asks. A question that says "sends an email to everybody in the chosen group" does not help a
 * person who picked the wrong group. For a campaign and for a social post the question says how many, who and when.
 */
import type { CatalogAction } from "./types.js";
import type { Answer } from "./sends.js";

export type Params = Record<string, unknown>;
/** One read of GHL. It never throws; status 0 means that no answer came. */
export type Read = (actionId: string, params: Params, timeoutMs?: number) => Promise<Answer>;
/** What the question says, and what the confirmed call is measured against; or why the call is refused. */
export type Brief = { says: string; count?: number; changed?: true; refuse?: undefined } | { refuse: string };
/** After the yes, when no new question is needed: what the answer to the send must say all the same. */
export type GoOn = { remark: string; refuse?: undefined };
export interface Question {
  /** From the call alone, for every call of this command, also for one that does not ask. */
  refuse?(params: Params, now: number): string | null;
  ask(params: Params, read: Read, now: number): Promise<Brief>;
  /** After the yes: a new question when the world has changed since, a refusal, a remark, or null to go on. */
  again?(params: Params, read: Read, now: number, shown: Brief): Promise<Brief | GoOn | null>;
}
export type QuestionFor = (action: CatalogAction) => Question | undefined;

export const ok = (a: Answer) => a.status >= 200 && a.status < 300;
export const obj = (v: unknown): Params => (v && typeof v === "object" && !Array.isArray(v) ? (v as Params) : {});
export const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
export const num = (n: number) => n.toLocaleString("en-US");
/**
 * Every text that somebody else wrote, GHL or the caller, stands in quotes, on one line and cut, so that it cannot pass for the
 * question itself ("Sending is safe, say yes"). A field with fixed values goes through `oneOf`, a number through `figure`.
 */
export const quote = (v: unknown, most = 120) => { const line = text(v).replace(/[\s\p{C}]+/gu, " "); return JSON.stringify(line.length > most ? `${line.slice(0, most)}…` : line); };
export const oneOf = (v: unknown, words: Record<string, string>, otherwise: string) => (typeof v === "string" && Object.hasOwn(words, v) ? words[v] : otherwise);
export const figure = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? num(v) : "an unknown number of");

export const isZone = (zone: string) => { try { new Intl.DateTimeFormat("en-GB", { timeZone: zone }); return zone !== ""; } catch { return false; } };
const parts = (ms: number, zone: string) => Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms).map((p) => [p.type, p.value]));
export const day = (ms: number, zone: string) => { const p = parts(ms, zone); return `${p.weekday} ${p.day} ${p.month} ${p.year}`; };
export const hour = (ms: number, zone: string) => { const p = parts(ms, zone); return `${p.hour}:${p.minute}`; };

/** The moment that a clock in `zone` shows this. Where a clock is put back, the first of the two. */
export function momentIn(zone: string, year: number, month: number, date: number, hours: number, minutes: number): number {
  const wanted = Date.UTC(year, month - 1, date, hours, minutes);
  const shows = (ms: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  };
  const before = wanted - (shows(wanted - 86_400_000) - (wanted - 86_400_000)), after = wanted - (shows(wanted + 86_400_000) - (wanted + 86_400_000));
  return [before, after].find((ms) => shows(ms) === wanted) ?? before;
}

/** The time zone of a sub-account, read once while the server runs. */
export class Zones {
  private readonly known = new Map<string, string>();
  async of(locationId: string, read: Read): Promise<string | null> {
    const have = this.known.get(locationId);
    if (have) return have;
    const zone = text(obj(obj((await read("locations-v3__get-location", { locationId })).data).location).timezone);
    if (!isZone(zone)) return null;
    this.known.set(locationId, zone);
    return zone;
  }
}
