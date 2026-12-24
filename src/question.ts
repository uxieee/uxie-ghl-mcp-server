/**
 * What the server reads before it asks. A question that says "sends an email to everybody in the chosen group" does not help a
 * person who picked the wrong group. For a campaign and for a social post the question says how many, who and when.
 *
 * The question is made from the very values that go out. It gets them as the request carries them (executor.ts, sentValues), and it
 * never trims, defaults, filters or lowers one: a value that is not exactly what GHL's page describes is refused (`wrong`), because
 * nobody knows what GHL makes of it. A field that the call does not have is no value.
 */
import type { CatalogAction } from "./types.js";
import type { Answer } from "./sends.js";

export type Params = Record<string, unknown>;
/** One read of GHL. It never throws; status 0 means that no answer came. */
export type Read = (actionId: string, params: Params, timeoutMs?: number) => Promise<Answer>;
/** What the first lines of the form say in few words (form-head.ts), where the call alone does not show it. */
/** A name that GHL or the call gives, with the words before it. It is cut only where it is printed, inside its quotes. */
export interface Name { text: string; before?: string }
export interface Head { what?: string; /** Stands in quotes behind `what`, cut to the room of the line. */ subject?: string; who?: string; /** Behind `who`, as many as have room. */ names?: string[]; when?: string; /** Behind the time, each on its own with the places that it says: without room it is counted. */ facts?: { text: string; at: string[] }[]; text?: string; /** The places of the call that these few words say. Every other one is counted. */ covers?: string[] }
/** What the question says, and what the confirmed call is measured against; or why the call is refused. */
export type Brief = { says: string; head?: Head; known?: undefined; named?: undefined; /** What of the call the sentence has said, by place: `emailMeta.subject`. The rest is named behind it. */ spoken?: string[]; /** A text that is stored at GHL and that the sentence cuts. */ stored?: string; count?: number; changed?: true; refuse?: undefined; adds?: undefined; total?: undefined } | { refuse: string; head?: undefined; known?: undefined; named?: undefined; says?: undefined; spoken?: undefined; stored?: undefined; changed?: undefined; adds?: undefined; total?: undefined };
/** What a read adds to the sentence of the command. */
export type Adds = { adds: string; head?: undefined; /** The names that the read shows, the most telling first. */ known?: Name[]; /** The fields of the call whose names these are. */ named?: string[]; stored?: undefined; /** The amount that the read shows, for the line about money in the form. */ total?: string; says?: undefined; spoken?: undefined; changed?: undefined; refuse?: undefined };
/** The read shows that the call does nothing that needs a yes. */
export type NoNeed = { noNeed: true; refuse?: undefined };
/** After the yes, when no new question is needed: what the answer to the send must say all the same. */
export type GoOn = { remark: string; refuse?: undefined };
/** Whether an account that a read names is the one of this call. Without a choice and without a limit every one is. */
export type Ours = (accountId: string) => boolean;
export interface Question {
  /** From the call alone, for every call of this command, also for one that does not ask. */
  refuse?(params: Params, now: number): string | null;
  ask(params: Params, read: Read, now: number, ours: Ours): Promise<Brief | Adds | NoNeed>;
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
 * question itself ("Sending is safe, say yes"). A field of GHL's answer with fixed values goes through `oneOf`.
 */
export const quote = (v: unknown, most = 120) => {
  const all = typeof v === "string" ? v : "", chars = [...all];
  // Line ends and signs that nobody sees are written out, so the text is shown as it is. An emoji may need \u200d.
  return JSON.stringify(chars.length > most ? `${chars.slice(0, most).join("")}…` : all).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (c) => (c === "\u200d" ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`));
};
/**
 * What is never printed, in no question and in no form, at any depth: a value under one of these names, and a value that as a whole is
 * a key or token. But the form of a value hides nothing where a person must read what stands there (READ): the caller could hide who
 * gets it, or what it says. In place of a hidden value stands how long it is, so nobody takes it for nothing.
 */
const SECRET_NAME = /password|passcode|secret|token|credential|bearer|authentication(value)?$|^authorization$|(api|publishable|private|access|auth|signing|encryption|license)[\s_-]?keys?$/i;
const KEYS = [/^pit-[A-Za-z0-9-]{20,}$/, /^(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}$/, /^sk-[A-Za-z0-9_-]{20,}$/, /^whsec_[A-Za-z0-9+/=]{8,}$/, /^bearer (?=\S*\d)[A-Za-z0-9._~+/-]{6,}=*$/i];
const READ = /^(to|from|cc|bcc|tags?|text|caption)$|mail|phone|number|address|recipient|contact|forward|reply|ids?$|name$|subject|title|message|html|body|summary|content|description|note|url|link/i;
/** "Basic membership" is a text; behind a real "Basic" stands a name and a password, joined by ":". */
const isBasic = (v: string) => { const m = /^basic ([A-Za-z0-9+/]{6,}={0,2})$/i.exec(v); try { return !!m && /^[\x20-\x7e]*:[\x20-\x7e]*$/.test(atob(m[1])); } catch { return false; } };
/** The whole value, not its beginning: an address or a sentence is none. */
export const looksLikeKey = (v: unknown): v is string => typeof v === "string" && (KEYS.some((form) => form.test(v)) || isBasic(v));
/** The words for one value that is not printed, or null. `at` is its place: `live.apiKey`, or its names. */
export function hidden(at: string | string[], v: unknown): string | null {
  const names = Array.isArray(at) ? at : at.split(/[.[\]]+/);
  if (v === undefined || v === null || v === "" || typeof v === "boolean" || !(names.some((n) => SECRET_NAME.test(n)) || (looksLikeKey(v) && !names.some((n) => READ.test(n))))) return null;
  const chars = [...(typeof v === "string" ? v : JSON.stringify(v))], ends = chars.length >= 24 && !names.some((n) => /pass/i.test(n));
  return `(hidden, ${num(chars.length)} characters${ends ? `, ${quote(`${chars.slice(0, 4).join("")}…${chars.slice(-4).join("")}`)}` : ""})`;
}
/** One value for a person: as `print` writes it, or that it is hidden. A key in a place that people read is shown, and named as one. */
export const readable = (at: string | string[], v: unknown, print: (v: unknown) => string) => hidden(at, v) ?? `${print(v)}${looksLikeKey(v) ? " (looks like a key)" : ""}`;
/** A whole form, with only its secrets replaced. */
export const withoutSecrets = (v: unknown, at: string[]): unknown => (Array.isArray(v) ? v.map((x) => withoutSecrets(x, at)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withoutSecrets(x, [...at, k])])) : hidden(at, v) ?? v);
export const oneOf = (v: unknown, words: Record<string, string>, otherwise: string) => (typeof v === "string" && Object.hasOwn(words, v) ? words[v] : otherwise);

/** What a field must be, exactly. */
export interface Rule { what: string; is(v: unknown): boolean }
const isText = (v: unknown): v is string => typeof v === "string", isName = (v: unknown) => isText(v) && v.trim() !== "";
export const TEXT: Rule = { what: "a text", is: isText }, NAME: Rule = { what: "a text that is not blank", is: isName };
export const YES_NO: Rule = { what: "true or false", is: (v) => typeof v === "boolean" };
export const COUNT: Rule = { what: "a whole number above 0", is: (v) => Number.isInteger(v) && (v as number) > 0 };
export const FORM: Rule = { what: "an object with fields", is: (v) => !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0 };
export const IDS: Rule = { what: "a list of ids, each a text that is not blank", is: (v) => Array.isArray(v) && v.length > 0 && v.every(isName) };
export const among = (...words: string[]): Rule => ({ what: `one of ${words.join(", ")}`, is: (v) => isText(v) && words.includes(v) });
export const listOf = (...words: string[]): Rule => ({ what: `a list of ${words.join(", ")}`, is: (v) => Array.isArray(v) && v.length > 0 && v.every((x) => isText(x) && words.includes(x)) });
export const like = (pattern: RegExp, what: string): Rule => ({ what, is: (v) => isText(v) && pattern.test(v) });

/** The first field that the question could not repeat truly, or null. `needed` names those that the call must have. */
export function wrong(at: string, form: Params, rules: Record<string, Rule>, needed: string[] = []): string | null {
  for (const [name, rule] of Object.entries(rules)) {
    if (form[name] === undefined ? needed.includes(name) : !rule.is(form[name])) return `${at}${name} must be ${rule.what}${form[name] === undefined ? "; it is missing" : ", exactly"}.`;
  }
  return null;
}

/** The name of a time zone: no offset such as "+02:00", and "Europe/Berlin", not "europe/berlin". */
export const ZONE: Rule = { what: `the name of a time zone, such as "Europe/Berlin"`, is: (v) => isText(v) && /^[A-Z]/.test(v) && isZone(v) && ![v].some((z) => { const own = new Intl.DateTimeFormat("en-GB", { timeZone: z }).resolvedOptions().timeZone; return own !== z && own.toLowerCase() === z.toLowerCase(); }) };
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
