/**
 * What the person reads in the form of GHL_ASK_PERSON (ask-person.ts). They see nothing else: no preview, no chat. The first three lines
 * say what decides (form-head.ts), because a client may hide the rest. Below them stands the whole of the call: where, what, to whom,
 * what it costs, live or test and when, whether it can be called back, and every other value. What has no room is named with its length.
 */
import type { CatalogAction } from "./types.js";
import { isTold } from "./name-question.js";
import { day, hour, num, quote, readable, type Adds, type Brief, type Params } from "./question.js";
import { isShare, kindOf, pageNames } from "./weighs.js";

/** Claude's chat keeps 4,000 characters of a form and may cut the rest without a word (claude.com/docs, 2026-12-24). */
const MOST = 3_900;
/** So much of the room stays free for the sentences around the values, and so much of a text that is too long is shown. */
const SENTENCES = 600, BEGINNING = 300;
/** Whom or what a call is about, by its id: it belongs to the people, before the money. */
const WHOM = /^(contactId|contactIds|contacts|contactDetails|email|phone|phoneNumber|calendarId|appointmentId|locationIds)$/;

export const isWhom = (path: string[]) => path.some((n) => WHOM.test(n));
export interface Leaf { at: string; path: string[]; value: unknown }
/** Every single value of the call with its place; a list of plain values is one. `id` is the account that the first line names. */
export function leaves(values: Params, id: string | undefined): Leaf[] {
  const found: Leaf[] = [];
  const walk = (v: unknown, at: string, path: string[]) => {
    const inside = v && typeof v === "object" ? Object.entries(v) : [];
    if (!inside.length || path.length > 12 || (Array.isArray(v) && v.every((x) => x === null || typeof x !== "object"))) { found.push({ at, path, value: v }); return; }
    for (const [name, inner] of inside) walk(inner, Array.isArray(v) ? `${at}[${name}]` : at ? `${at}.${name}` : name, Array.isArray(v) ? path : [...path, name]);
  };
  for (const [name, v] of Object.entries(values)) if (!isTold(name, v, id)) walk(v, name, [name]);
  return found;
}

/** `items[0].amount` is "items 1 amount". A name that GHL's page does not know stands in quotes: the caller may have made it up. */
function label(leaf: Leaf, known: Set<string>): string {
  let rest = leaf.at; const words: string[] = [];
  for (const name of leaf.path) {
    rest = rest.slice(rest.indexOf(name) + name.length);
    const rows = [...(/^(\[\d+\])+/.exec(rest)?.[0] ?? "").matchAll(/\d+/g)].map((m) => ` ${Number(m[0]) + 1}`).join("");
    words.push(`${known.has(name) ? name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase() : `${quote(name, 60)}${leaf.path.length === 1 ? " (not on GHL's page)" : ""}`}${rows}`);
  }
  return words.join(" ");
}

/** The same name in the first lines, where a place in a list does not matter. */
export const plainName = (action: CatalogAction, path: string[]) => label({ at: path.join("."), path, value: undefined }, pageNames(action)).replace(/ \(not on GHL's page\)$/, "");

function said(leaf: Leaf): string {
  const name = leaf.path[leaf.path.length - 1], v = leaf.value;
  if (Array.isArray(v)) return v.length ? v.map((x) => readable(leaf.path, x, () => (typeof x === "string" ? quote(x, Infinity) : String(x)))).join(", ") : "(empty)";
  return v && typeof v === "object" ? "(empty)" : readable(leaf.path, v, () => plainly(name, v));
}
/** One plain value, whole. */
function plainly(name: string, v: unknown): string {
  if (typeof v === "string") return quote(v, Infinity);
  if (typeof v === "boolean" && /^(live_?mode|isLivePaymentMode)$/i.test(name)) return v ? "true (real money)" : "false (a test, no real money)";
  if (typeof v === "number" && /timestamp$/i.test(name)) { const ms = v < 1e11 ? v * 1000 : v; return Number.isFinite(new Date(ms).getTime()) ? `${v} (${day(ms, "UTC")}, ${hour(ms, "UTC")} UTC)` : String(v); }
  return typeof v === "number" ? num(v) === String(v) || !Number.isInteger(v) ? String(v) : `${v}` : String(v);
}

export interface FormParts {
  action: CatalogAction; values: Params;
  /** The line about the sub-account, and what the command does. */
  where: string; what: string;
  /** The account that the first line names. */
  id?: string;
  brief: Brief | Adds | null;
  /** The first three lines. */
  head: string[];
  /** Whether it can be called back, and what is known about the same call before. */
  after: (string | false | undefined)[];
  /** Say that no amount is named, for a call that can cost something. */
  costs: boolean;
}

export function formText({ action, values, id, head, where, what, brief, after, costs }: FormParts): string {
  const known = new Set([...pageNames(action), "the text that is stored"]), object = new Set(action.parameters.filter((p) => p.in === "path").map((p) => p.name)), says = brief?.says ?? "", spoken = brief?.spoken ?? [];
  // A sentence of ours cuts a long text and a long list; such a value stands below once more, whole.
  const isSaid = (l: Leaf) => spoken.some((s) => l.at === s || l.at.startsWith(`${s}.`) || l.at.startsWith(`${s}[`))
    && ![l.value].flat().some((v) => typeof v === "string" && !says.includes(quote(v, Infinity)) && ([...v].length > 59 || (Array.isArray(l.value) && l.value.length > 10)));
  const group: string[][] = [[], [], [], []], cut: string[] = []; let room = MOST - SENTENCES - head.join("\n").length - where.length - what.length - says.length;
  const all = [...leaves(values, id).filter((l) => !isSaid(l)), ...(brief?.stored && !says.includes(quote(brief.stored, Infinity)) ? [{ at: "the text that is stored", path: ["the text that is stored"], value: brief.stored }] : [])].map((leaf) => {
    const kind = isWhom(leaf.path) || object.has(leaf.at) ? 0 : leaf.path.map(kindOf).find((k) => k >= 0) ?? 3;
    return { value: leaf.value, kind: kind === 0 && /amount|price|total|qty/i.test(leaf.path[leaf.path.length - 1]) ? 1 : kind, name: label(leaf, known), text: `${said(leaf)}${typeof leaf.value === "number" && isShare(action, leaf.path) ? "%" : ""}` };
  });
  // People, money and live first; of the rest the short ones first, so that one long page does not push out ten short facts.
  for (const { kind, name, text, value } of [...all].sort((a, b) => a.kind - b.kind || (a.kind === 3 ? a.text.length - b.text.length : 0))) {
    const line = `${name}: ${text}`;
    if (line.length <= room) { room -= line.length + 2; group[kind].push(line); continue; }
    cut.push(`${name} (${Array.isArray(value) ? `${num(value.length)} entries, ` : ""}${num(text.length)} characters)`); room -= Math.min(room, 2 * name.length + 60);
    if (room > BEGINNING + 60) { const begins = `${name}, the beginning: ${quote(typeof value === "string" ? value : text, BEGINNING)}`; room -= begins.length + 2; group[kind].push(begins); }
  }
  const people = [brief?.adds, group[0].join("; ")].filter(Boolean).join(" ");
  return [
    ...head, "Everything in this call:", where, says || what,
    people && `Who or what: ${people}`,
    brief?.total || group[1].length ? `Money: ${[brief?.total && `${brief.total} (from GHL)`, ...group[1]].filter(Boolean).join("; ")}` : costs && !says && "Money: the call names no amount. What GHL itself charges, for a text message for example, is not shown here.",
    group[2].length > 0 && `Live, status and time: ${group[2].join("; ")}`,
    ...after.filter((x) => !(x && says.includes("called back") && x.startsWith("Can it be called back?"))),
    group[3].length > 0 && `The rest of the call: ${group[3].join("; ")}`,
    cut.length > 0 && `NOT shown whole, because it is too long for this form: ${cut.join("; ")}.`,
  ].filter(Boolean).join("\n");
}

/** The command that brings a deleted object back. */
export function bringsBack(action: CatalogAction, all: CatalogAction[]): string | undefined {
  const bare = (p: string) => p.replace(/\{[^}]*\}/g, "{}").replace(/\/$/, "");
  return action.method === "DELETE" ? all.find((a) => bare(a.path) === `${bare(action.path)}/restore`)?.id : undefined;
}
/** An access that is taken away for good: a user, an app, a connection. A person in a folder or a right can be set again. */
export const gone = (action: CatalogAction) => action.method === "DELETE" && !/\/(users|permissions)\/?(\{[^}]*\})?\/?$|\/enrollments?\b/.test(action.path.replace(/^\/users\//, "/"));
/** Whether it can be called back, by what the command does. */
export function callBack(kind: "send" | "money" | "delete" | "access" | "write", back: string | undefined, action?: CatalogAction): string {
  if (kind === "access" && action && gone(action)) return "Can it be called back? No. This server has no command that brings it back.";
  if (kind === "delete") return back ? `Can it be called back? Yes, with ${back}.` : "Can it be called back? This server has no command for that.";
  return { send: "Can it be called back? No. What people have got or seen stays with them.", money: "Can it be called back? Not what has gone out, and not money that has moved.",
    access: "Can it be called back? It can be changed again, but not what happens until then.", write: "" }[kind];
}

/**
 * The first line of every question. The name comes from the server's own list of accounts, never from the call. `agency` stands in a
 * field that the page documents; `asked` is an account that only the agent speaks of. `unknown` says why nobody can tell the account.
 */
export function whereItActs(id: string | undefined, name: string | undefined, agency: unknown, asked?: string, unknown?: string): string {
  if (unknown && asked) return `In a sub-account that is NOT KNOWN. ${name && name !== asked ? `${quote(name)} (${quote(asked, 60).slice(1, -1)})` : quote(asked, 60)} is meant, but the request names no sub-account, and ${unknown}:`;
  const whole = typeof agency === "string" ? `, for the agency ${quote(agency, 60)}` : "";
  if (id) return name && name !== id ? `In the sub-account ${quote(name)} (${quote(id, 60).slice(1, -1)})${whole}:` : `In the sub-account ${quote(id, 60)} (this server does not know its name)${whole}:`;
  return whole ? `In the agency ${quote(agency, 60)}, not in one sub-account${asked ? `. The agent asked for ${quote(asked, 60)}, but the request does not carry that` : ""}:` : asked ? `In the sub-account of the token. The agent asked for ${quote(asked, 60)}, but the request does not carry that:` : "In the sub-account of the token (the call and the settings of this server do not name it):";
}
