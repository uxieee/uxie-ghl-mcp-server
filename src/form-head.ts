/**
 * The first three lines of the form. Claude Code 2.1.357 shows three lines of a question and then only "(+8 more lines)", in a large
 * window too (tried on 2026-12-24), so everything that decides stands there: where and what; to whom; money, time, whether it can be
 * called back, and the first words. The first two have room in a window of 80 columns. The third may be longer: the facts come first,
 * so a narrow window hides only the end of the words. The whole call stands below (form-text.ts).
 *
 * It is a ledger. Each piece names the places of the call that it covers; what no piece covers is counted ("7 more below"), before the
 * words, so that nobody takes three lines for the whole. Every address and phone number is a person, whatever its field is called.
 */
import type { CatalogAction } from "./types.js";
import { day, hour, looksLikeKey, num, obj, quote, readable, type Adds, type Brief, type Name, type Params } from "./question.js";
import { moneyOf } from "./form-money.js";
import { rhythmsOf } from "./form-rhythm.js";
import { fieldAt, inOpenForm, isShare, kindOf, wordsOf } from "./weighs.js";
import { gone, isWhom, plainName } from "./form-text.js";
import { leaves, type Leaf } from "./leaves.js";

export const WIDTH = 76, LAST = 134;
/** So much of a name; a longer one is cut inside its quotes, and never pushes other people out of the line. */
const NAME = 30, ACCOUNT = 24;
export type Kind = "send" | "money" | "delete" | "access" | "write";

/** Our own sentence, cut after a word. */
const cut = (s: string, most: number) => (s.length <= most ? s : `${s.slice(0, Math.max(1, s.lastIndexOf(" ", most - 1))).replace(/[,;:]$/, "")}…`);
/** A piece of a line, and the places of the call that it covers. `long` is used where there is room. */
interface Bit { short: string; long?(room: number): string; at: string[]; /** So many people get it, or so many other values. */ people?: number; values?: number; /** It takes only the room that the others leave. */ late?: true }
/** The pieces in order, as many as have room in their short form (one at least); then, from the left, their long forms. */
function fill(all: Bit[], join: string, room: number): { text: string; left: string[]; bits: Bit[] } {
  const bits = all.filter((p) => !p.late), late = all.filter((p) => p.late);
  if (late.length && bits.length) { const a = fill(bits, join, room), free = room - a.text.length - join.length, b = free > 0 && late[0].short.length <= free ? fill(late, join, free) : { text: "", left: late.flatMap((p) => p.at), bits: late }; return { text: [a.text, b.text].filter(Boolean).join(join), left: [...a.left, ...b.left], bits: [...a.bits, ...b.bits] }; }
  if (late.length) return fill(late.map(({ late: _, ...p }) => p), join, room);
  const size = (list: string[]) => list.join(join).length; let use = bits.length; while (use > 1 && size(bits.slice(0, use).map((p) => p.short)) > room) use--;
  const said = bits.slice(0, use).map((p) => p.short);
  bits.slice(0, use).forEach((p, i) => { const own = said[i].length + room - size(said), long = p.long?.(own); if (long && long.length <= own) said[i] = long; });
  return { text: said.join(join), left: bits.slice(use).flatMap((p) => p.at), bits: bits.slice(use) };
}
/** A label short enough for a line: the last names of the place, no word twice. */
function labelOf(action: CatalogAction, path: string[]): string {
  const say = (p: string[]) => plainName(action, p).replace(/\s+/g, " ").replace(/\b(\w+) \1\b/g, "$1").trim();
  for (let from = 0; from < path.length - 1; from++) { const s = say(path.slice(from)); if (s.length <= 34) return s; } return say(path.slice(-1));
}
const below = (n: number) => `${num(n)} more below`;
/** Persons, not lists: a list of 40 addresses without room is "40 more people below". */
function peopleBelow(left: Bit[]): string {
  const people = left.reduce((n, p) => n + (p.people ?? 0), 0), others = left.reduce((n, p) => n + (p.people ? 0 : p.values ?? 1), 0), who = `${num(people)} more ${people === 1 ? "person" : "people"}`;
  return people ? (others ? `${who} and ${below(others)}` : `${who} below`) : below(others);
}
/** Ids of persons, by the name of the list. */
const PERSONS = /^(users?|contacts?|members?|mentions?|followers?|students?|attendees?|guests?|participants?|customers?|owners?|recipients?|collaborators?|people|persons?)$/, ofPersons = (name: string) => wordsOf(name).some((w) => PERSONS.test(w));

/** The words that a person reads in a page or a mail; nobody can read its tags in a form. */
export function wordsOfHtml(html: string): string {
  const signs: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#39": "'", apos: "'" };
  return html.replace(/<!--[\s\S]*?-->|<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&(#?\w{1,8});/g, (all, name: string) => signs[name.toLowerCase()] ?? (/^#\d+$/.test(name) && Number(name.slice(1)) < 0x110000 ? String.fromCodePoint(Number(name.slice(1))) : all)).replace(/\s+/g, " ").trim();
}
const isHtml = (s: string) => /<\/?[a-z][^>]*>/i.test(s);

/** Where a message goes to. One text may hold several, "a@x.test, b@x.test": each piece of it counts and is shown, also one that is no address. */
const GETS = /^(to|emailTo|toNumber|emailCc|emailBcc|cc|bcc|toEmail|sentTo|email|phoneNo|additionalEmailIds|additionalPhoneNumbers)$/;
function addressesIn(v: unknown): unknown[] {
  if (typeof v !== "string") return [v];
  // A comma inside quotes belongs to a name: "Doe, Jane" <b@x.test>. A piece with several addresses ends behind each of them.
  const pieces = (v.match(/(?:"[^"]*"|[^",;|\n\t])+|"/g) ?? []).flatMap((x) => ((x.match(/@/g) ?? []).length > 1 ? x.match(/\S*@\S+|(?:(?!\S*@)\S+\s*)+(?:\S*@\S+)?/g) ?? [x] : (x.match(/\+/g) ?? []).length > 1 ? x.split(/\s+(?=\+)/) : [x])).map((x) => x.trim()).filter(Boolean);
  return pieces.length > 1 ? pieces : [v];
}

interface Group { path: string[]; name: string; values: unknown[]; at: string[] }
/** Leaves at the same place in a list count as one: `ccRecipients[0].email`, `ccRecipients[1].email`. */
function together(all: Leaf[]): Group[] {
  const by = new Map<string, Group>();
  for (const l of all) { const key = l.path.join("."); const g = by.get(key) ?? { path: l.path, name: l.path[l.path.length - 1], values: [], at: [] }; g.at.push(l.at); g.values.push(...[l.value].flat().flatMap((v) => (GETS.test(g.name) || isAddress(v) ? addressesIn(v) : [v]))); by.set(key, g); }
  return [...by.values()];
}
const SHORT: Record<string, string> = { emailCc: "Cc", emailBcc: "Bcc", cc: "Cc", bcc: "Bcc", "sentTo.email": "the mail", "sentTo.emailCc": "Cc", "sentTo.emailBcc": "Bcc", "sentTo.phoneNo": "the text message", "ccRecipients.email": "Cc", "forward.toEmail": "forward",
  "contactDetails.email": "their mail", "contactDetails.phoneNo": "their phone", "contactDetails.additionalEmails.email": "their other mails", additionalEmailIds: "additional emails", additionalPhoneNumbers: "additional phones" };
const PHONE = /phone|mobile|tonumber|sms/i;
/** Also "Eve <eve@x.test>"; no link and no sentence. */
const isMail = (v: unknown) => typeof v === "string" && v.length < 2_000 && !v.includes("://") && /^[^@]{0,80}[^\s@<>"]@[^\s@<>"]+/.test(v) && !/[.!?] \S/.test(v.replace(/<[^>]*>/g, ""));
const isAddress = (v: unknown) => isMail(v) || (typeof v === "string" && /^\+[\d ().-]{7,}$/.test(v.trim()));
/** The value of a field that is somebody to reach: by its form, or a number under a name of phones. */
const reaches = (l: { path: string[]; value: unknown }) => [l.value].flat().some((v) => isAddress(v) || (PHONE.test(l.path[l.path.length - 1]) && /^\s*\d[\d ().-]{5,}$/.test(String(v))));
/** The one who sends: an address too, but nobody who gets it. */
const SENDER = /^(email|sent)?_?from|^reply_?to|^sender/i;
const plain = (v: unknown, most: number) => (typeof v === "string" ? quote(v, most) : String(v));
/** The values of a place, a secret only by its length; an empty list clears something, so it is said. */
const list = (g: { path: string[]; values: unknown[] }, most: number) => (g.values.length ? g.values.map((v) => readable(g.path, v, () => plain(v, most))).join(", ") : "(empty)");
/** `day` and `hour`, short enough for a line: "Tue 5 Jan 2027, 09:00 Berlin". */
export const city = (zone: string) => zone.split("/").pop()!.replace(/_/g, " ");
export const shortTime = (ms: number, zone: string) => { const [w, d, m, y] = day(ms, zone).split(" "); return `${w.slice(0, 3)} ${d} ${m.slice(0, 3)} ${y}, ${hour(ms, zone)} ${city(zone)}`; };
/** A time as a call writes it, readable; anything else in quotes. */
const given = (v: unknown) => { const m = typeof v === "string" ? /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/.exec(v) : null; return m ? `${m[1]} ${m[2]} (${m[3] === "Z" ? "UTC" : m[3] ?? "no zone"})` : plain(v, 30); };

/** The commonest calls, short enough for a line of 80 columns, so that what they set off is not cut away. */
const BRIEF: Record<string, string> = {
  "POST /contacts/{}/tags": "Adds tags. Can text or email them", "POST /contacts/{}/workflow/{}": "Starts a workflow. Can text or email them", "POST /contacts/{}/campaigns/{}": "Starts a campaign. Can text or email them",
  "POST /contacts": "Adds a contact with tags. Can text them", "POST /opportunities": "Adds an opportunity. Can text or email", "POST /opportunities/upsert": "Saves an opportunity. Can text or email",
  "PUT /opportunities/{}": "Moves an opportunity. Can text or email", "PUT /opportunities/{}/status": "Sets won, lost or open. Can text or email", "POST /calendars/events/appointments": "Books a visit. Can text or email them",
};
export interface HeadParts {
  action: CatalogAction; values: Params; brief: Brief | Adds | null;
  /** The name of the sub-account from the server's own list, its id, and the agency. */
  name?: string; id?: string; agency?: unknown;
  /** What the first line names, so that no other line must; and an account that only the agent speaks of. */
  told?: string; asked?: string;
  /** Nobody can say in which account it acts; `asked` is the one that is meant. */
  unknown?: boolean;
  what: string; kind: Kind;
  /** Whether a command of this server brings a deleted object back. */
  restores: boolean;
  /** One yes covers so many calls more. */
  more: number;
}

const ENDS = /^(delete|deleted|remove|removed|overwrite|erase|trashed)$/;
const HTML = ["html", "rawHTML"], WORDS = ["message", "body", "summary", "content"];

export function formHead({ action, values, brief, name, id, told: line1, asked, unknown: noPlace, agency, what, kind, restores, more }: HeadParts): string[] {
  const head = brief?.head ?? {}, page = new Map<string, boolean>();
  const onPage = (path: string[]) => { const key = path.join("."); let has = page.get(key); if (has === undefined) page.set(key, (has = fieldAt(action, path) !== undefined)); return has; };
  // Every value of the call but the account of line 1. An empty form asks for nothing.
  const all = leaves(values, line1).filter((l) => !(l.value && typeof l.value === "object" && !Array.isArray(l.value)) && !(l.value === asked && !onPage(l.path)) && !(l.path[l.path.length - 1] === "altType" && l.value === "location" && onPage(l.path)));
  const ledger = new Set<string>(), under = (at: string, place: string) => at === place || at.startsWith(`${place}.`) || at.startsWith(`${place}[`);
  /** The leaves that no piece has covered yet. */
  const open = () => all.filter((l) => !ledger.has(l.at)), cover = (at: string[]) => at.forEach((x) => ledger.add(x));
  const inPath = new Set(action.parameters.filter((p) => p.in === "path").map((p) => p.name)), last = (l: { path: string[] }) => l.path[l.path.length - 1], isId = (n: string) => /(_i|I)ds?$|^_?ids?$/.test(n) || inPath.has(n);
  const rhythms = rhythmsOf(action, values), money = moneyOf(action, values, { each: /^\/invoices\/schedule/.test(action.path), stored: brief?.total?.replace(/^total /, ""), rhythms });

  // 1: where, and what happens
  const where = noPlace ? `In an UNKNOWN account (meant: ${quote(name ?? asked, 20)})` : id ? (name && name !== id ? `In ${quote(name, ACCOUNT)}` : `In account ${quote(id, 24)}`) : typeof agency === "string" ? (asked ? `In agency ${quote(agency, 8)} (asked: ${quote(asked, 8)})` : `In the agency ${quote(agency, 24)}`) : asked ? `In the account of the token (asked: ${quote(asked, 24)})` : "In the sub-account of the token";
  const room1 = Math.max(30, WIDTH - where.length - 2), said = head.what ?? (what === action.classed?.why || what === action.classed?.when?.why ? BRIEF[`${action.method} ${action.path.replace(/\{[^}]*\}/g, "{}").replace(/\/$/, "")}`] : undefined) ?? what;
  const lines = [`${where}: ${head.subject === undefined ? cut(said.replace(/\s+/g, " "), room1) : `${said} ${quote(head.subject, Math.max(8, room1 - said.length - 5))}.`}`];
  // What the own question of this command puts into its few words (campaign-question.ts, post-question.ts).
  for (const l of all) if (head.covers?.some((place) => under(l.at, place))) ledger.add(l.at);

  // A delete inside another command, `deleted: true` or "bulk-delete-products", stands before everything else in line 3.
  const facts: Bit[] = [], ends = open().filter((l) => onPage(l.path) && !/method|filter/i.test(l.path.join(".")) && (l.value === true ? wordsOf(last(l)).some((w) => ENDS.test(w)) : typeof l.value === "string" && Array.isArray(fieldAt(action, l.path)?.enum) && wordsOf(l.value).some((w) => ENDS.test(w))));
  for (const g of together(ends)) { facts.push({ at: g.at, short: `DELETES or removes: ${labelOf(action, g.path)} ${list(g, 24)}` }); cover(g.at); }

  // 2: to whom
  const also = more > 0 ? ` and up to ${more} more` : "", sendsTo = /\/messages\/?$|\/send\/?$|text2pay|appointments|\/test\/?$|\/schedule\/?$|^\/social-media-posting/.test(action.path);
  const kindAt = (l: Leaf) => (money?.at.has(l.at) ? 1 : reaches(l) || isWhom(l.path) || (l.path.length === 1 && inPath.has(l.path[0])) ? 0 : l.path.map(kindOf).find((k) => k >= 0) ?? 3);
  const inCall = onPage(["contactDetails", "name"]) ? obj(values.contactDetails).name : undefined, names: Name[] = brief?.known?.length ? brief.known : typeof inCall === "string" && inCall ? [{ text: inCall }] : [];
  // The read has given the name behind these ids; the name in the call is the name.
  for (const l of open()) if ((names.length && ((!brief?.known?.length && l.at === "contactDetails.name") || l.at === "contactDetails.id")) || (brief?.named?.includes(last(l)) && ![l.value].flat()[1])) ledger.add(l.at);
  const first: (Bit & { n: number })[] = [], others: Bit[] = [];
  for (const g of together(open().filter((l) => kindAt(l) === 0))) {
    const key = g.path.join("."), label = SHORT[key] ?? SHORT[g.name] ?? labelOf(action, g.path), n = g.values.length;
    if (typeof agency === "string" && id && g.name === "companyId" && g.values.every((v) => v === agency)) continue;
    // Whatever stands where a message goes to is somebody who gets it, also when it does not look like an address.
    const gets = !SENDER.test(g.name) && (SHORT[key] || SHORT[g.name] || /^(to|emailTo|toNumber)$/.test(g.name) || g.at.some((at) => reaches(all.find((l) => l.at === at)!)));
    if (n > 0 && gets) first.push({ n, people: n, at: g.at, short: `${num(n)} in ${label}`, long: (room) => {
      if (n === 1) return `${label} ${list(g, 40)}`;
      let s = `${num(n)} people in ${label}`; const count = s;
      for (let i = 0; i < n; i++) { const next = `${i ? ", " : ": "}${readable(g.path, g.values[i], () => plain(g.values[i], 40))}`; if ((s + next + (i < n - 1 ? ", …" : "")).length > room) return s === count ? count : `${s}, …`; s += next; }
      return s;
    } });
    else if (n !== 1) others.push({ at: g.at, values: Math.max(1, n), short: n ? `${num(n)} ${label}` : `${label} (empty)` });
    else others.push(isId(g.name) ? { at: g.at, short: `${label} ${list(g, 24)}` } : { at: g.at, short: label, long: () => `${label} ${list(g, 40)}` });
  }
  // How many people get it comes first: no name and no setting can push that out of the line. The name takes what is left, and stays.
  const who: Bit[] = [...first.sort((a, b) => Number(/^their /.test(SHORT[a.at[0]] ?? "")) - Number(/^their /.test(SHORT[b.at[0]] ?? "")) || b.n - a.n)];
  const start = sendsTo ? "To: " : "About: ", left = WIDTH - start.length - first.reduce((n, p) => n + p.short.length + 2, 0) - also.length - (others.length ? "; 9 more below".length : 0);
  const known = names.map(({ before = "", text }) => `${before}${text ? quote(text, Math.max(8, Math.min(NAME, left - before.length - 3))) : ""}`);
  if (head.who !== undefined) who.push({ at: [], short: head.who + also, long: (room) => {
    const rows = (head.names ?? []).map((n) => quote(n, ACCOUNT)); let s = head.who!;
    for (let i = 0; i < rows.length; i++) { const next = `${i ? ", " : ": "}${rows[i]}`; if ((s + next + (i < rows.length - 1 ? ", …" : "") + also).length > room) return `${s}${i ? ", …" : ""}${also}`; s += next; }
    return s + also;
  } });
  else if (known.length) who.push({ at: [], short: known[0] + also, long: (room) => { for (let n = known.length; n > 1; n--) { const s = known.slice(0, n).join(", ") + also; if (s.length <= room) return s; } return known[0] + also; } });
  else if (also && others.length) others[0] = ((p: Bit): Bit => ({ ...p, short: p.short + also, long: (room) => (p.long ? p.long(room - also.length) : p.short) + also }))(others[0]);
  else if (also) who.push({ at: [], short: `this one${also}` });
  // The token belongs to the account in the first line; a command for its whole agency says so here.
  if (id && typeof agency === "string") { who.push({ at: [], short: `agency ${quote(agency, 24)}` }); for (const l of open()) if (last(l) === "companyId" && l.value === agency) ledger.add(l.at); }
  who.push(...others);
  if (who.length) {
    // The number of what has no room needs room itself.
    let row = fill(who, "; ", WIDTH - start.length); for (let i = 0; i < 3 && row.bits.length; i++) row = fill(who, "; ", WIDTH - start.length - peopleBelow(row.bits).length - 2);
    lines.push(`${start}${row.text}${row.bits.length ? `; ${peopleBelow(row.bits)}` : ""}`); cover(who.flatMap((p) => p.at));
  }

  // 3: money, how often, when, by what, live or a test
  const live = open().filter((l) => kindAt(l) === 2);
  // Only the fields that the page documents say whether it is real, when it goes and what it says; one real one is enough.
  const modes = together(all).filter((g) => /^(live_?mode|isLivePaymentMode)$/i.test(g.name) && onPage(g.path)), given1 = modes.flatMap((g) => g.values), clear = given1.length > 0 && given1.every((v) => typeof v === "boolean" && v === given1[0]);
  const real = given1.some((v) => v === true) ? ", real money" : clear ? ", a test" : "", modeAt = clear ? modes.flatMap((g) => g.at) : [];
  const cost = together(open().filter((l) => kindAt(l) === 1 && !money?.at.has(l.at)));
  // A plan or a price that the call names by its id costs something, and nobody can see here how much.
  const plans = money ? [] : cost.filter((g) => /^(saasPlanId|planId|priceId)$/.test(g.name)).concat(together(open().filter((l) => /^(saasPlanId|planId)$/.test(last(l)) && kindAt(l) !== 1)));
  if (money) facts.push({ at: [...money.at, ...modeAt], short: `${money.say(0)}${real}`, long: (room) => `${money.say(room - real.length)}${real}` });
  else if (plans.length) { const said2 = plans.sort((a, b) => Number(/plan/i.test(b.name)) - Number(/plan/i.test(a.name))).map((g) => `${/plan/i.test(g.name) ? "plan" : "price"} ${list(g, 24)}`).join(", "); facts.push({ at: [...plans.flatMap((g) => g.at), ...modeAt], short: `Money: ${said2}, how much is not known here${real}` }); }
  else if (kind === "money" && !cost.length) facts.push({ at: modeAt, short: `Money: no amount named${real}` });
  else if (modeAt.length) facts.push({ at: modeAt, short: real.slice(2, 3).toUpperCase() + real.slice(3) });
  const only = open().filter((l) => /^(validOn)?productIds$/i.test(last(l)) && Array.isArray(l.value) && l.value.length > 0 && onPage(l.path));
  if (money && only.length && !ends.length) facts.push({ at: only.map((l) => l.at), short: `Only for ${num(only.reduce((n, l) => n + (l.value as unknown[]).length, 0))} ${only.length === 1 && (only[0].value as unknown[]).length === 1 ? "product" : "products"}` });
  const covered = () => new Set([...ledger, ...facts.flatMap((f) => f.at)]), rest3 = () => { const has = covered(); return all.filter((l) => !has.has(l.at)); };

  const time = rest3().find((l) => onPage(l.path) && /timestamp$|^(scheduleDate|scheduledAt|sendAt|startTime|publishedAt|executeAt)$/i.test(last(l))), inSeconds = time !== undefined && /\bseconds\b/i.test(String(fieldAt(action, time.path)?.description ?? "")) && !/millisecond/i.test(String(fieldAt(action, time.path)?.description ?? ""));
  const ms = typeof time?.value === "number" ? (time.value < 1e11 ? time.value * 1000 : time.value) : NaN, odd = inSeconds && typeof time!.value === "number" && time!.value >= 1e11;
  // By which channel, where the call says it: the words of the other one do not go out.
  const channel = rest3().find((l) => l.path.length === 1 && typeof l.value === "string" && onPage(l.path) && (/^channel$/.test(last(l)) || (last(l) === "type" && /\/messages\/?$/.test(action.path)))), by = channel && typeof channel.value === "string" ? ` by ${/^[A-Za-z_]{2,20}$/.test(channel.value) ? channel.value : quote(channel.value, 20)}` : "";
  const goesNow = /\/messages\/?$|\/send\/?$|text2pay|\/test\/?$/.test(action.path), comes = rhythms.filter((r) => r.at.some((x) => !covered().has(x))), often = comes.length ? `, ${comes[0].text}` : "", oftenAt = comes[0]?.at ?? [];
  if (head.when) facts.push({ at: [], short: `${head.when[0].toUpperCase()}${head.when.slice(1)}` });
  else if (time) facts.push({ at: [time.at, ...oftenAt, ...(channel ? [channel.at] : [])], short: `${odd ? `Time NOT CERTAIN, ${time.value} is no number of seconds,` : `${/^start/i.test(last(time)) ? "It starts " : ""}${Number.isFinite(new Date(ms).getTime()) ? shortTime(ms, "UTC") : given(time.value)}`}${by}${often}` });
  else if (goesNow || by || often) facts.push({ at: [...oftenAt, ...(channel ? [channel.at] : [])], short: `${goesNow ? `Now${by}` : by ? `${by.slice(1, 2).toUpperCase()}${by.slice(2)}` : ""}${often && (goesNow || by) ? often : often ? `${often[2].toUpperCase()}${often.slice(3)}` : ""}` });
  for (const f of head.facts ?? []) facts.push({ at: f.at, short: f.text });
  // A template and files go out beside the words, or in their place.
  for (const g of together(rest3().filter((l) => /^(whatsapp)?templateId$/i.test(last(l)) && onPage(l.path)))) facts.push({ at: g.at, short: `Template ${list(g, 24)}` });
  const files = rest3().filter((l) => onPage(l.path) && l.path.some((n) => /^(attachments?|files?|media|medias|images?|imageUrls?|mediaUrls?|videos?)$/i.test(n))), fileCount = new Set(files.flatMap((l) => (Array.isArray(l.value) ? l.value.map((_, i) => `${l.at}[${i}]`) : [/\]/.test(l.at) ? l.at.slice(0, l.at.lastIndexOf("]") + 1) : l.path.slice(0, l.path.findIndex((n) => /^(attachments?|files?|media|medias|images?|imageUrls?|mediaUrls?|videos?)$/i.test(n)) + 1).join(".")]))).size;
  if (fileCount) facts.push({ at: files.map((l) => l.at), short: `${num(fileCount)} ${fileCount === 1 ? "file" : "files"}` });
  const has = covered();
  for (const g of together(live.filter((l) => !has.has(l.at)))) facts.push({ late: true, at: g.at, short: labelOf(action, g.path), long: () => `${labelOf(action, g.path)} ${list(g, 24)}` });
  // What is under a name of cost and is no number: a way to pay, a switch for tax. The amounts take the room first.
  for (const g of together(rest3().filter((l) => kindAt(l) === 1 && !isId(last(l))))) facts.push({ late: true, at: g.at, short: labelOf(action, g.path), long: () => `${labelOf(action, g.path)} ${list(g, 24)}` });
  // What the page does not know: HighLevel may pass over it, and a caller may count on that you do not see it.
  const unknown = rest3().filter((l) => kindAt(l) === 3 && !onPage(l.path) && !inOpenForm(action, l.path) && l.value !== null && l.value !== "");
  if (unknown.length) facts.push({ at: unknown.map((l) => l.at), short: `${unknown.length} unknown ${unknown.length === 1 ? "field" : "fields"} below`, long: () => `Not on GHL's page: ${together(unknown).map((g) => labelOf(action, g.path)).join(", ")}` });

  // and the words, of the channel that is used
  const mail = /mail/i.test(by), text3 = (names: string[]) => { for (const n of names) { const l = rest3().find((x) => onPage(x.path) && last(x) === n && typeof x.value === "string" && x.value.trim() !== ""); if (l) return l; } return undefined; };
  const body = text3(by && !mail ? WORDS : [...HTML, ...WORDS]), subject = by && !mail ? undefined : text3(["subject", "title"]), stored = body ? undefined : brief?.stored, bodyText = body ? (body.value as string) : stored, subjectText = subject && (bodyText !== undefined || sendsTo) ? (subject.value as string) : undefined;
  const back = { send: "Cannot be called back.", money: "Final once paid or sent.", delete: restores ? "Can be restored." : "No command brings it back.", access: gone(action) ? "No command brings it back." : "Can be changed again.", write: "" }[kind] ?? "";
  const hasWords = head.text !== undefined || bodyText !== undefined || subjectText !== undefined, wordsAt = head.text !== undefined ? [] : [...(body ? [body.at] : []), ...(subjectText !== undefined && subject ? [subject.at] : [])];
  // The facts leave room for the end of the sentence, for the count, and for the beginning of the words.
  const f = facts.length ? fill(facts, ". ", LAST - back.length - 18 - (head.text !== undefined ? -14 : hasWords ? 24 : 0) + (money ? 12 : 0)) : { text: "", left: [] as string[] };
  if (money) f.left.push(...money.quiet(f.text));
  const third = [f.text && `${f.text}.`, back].filter(Boolean).join(" ");
  cover(facts.flatMap((x) => x.at)); cover(wordsAt);
  const others3 = together(open()).sort((a, b) => Number(isId(a.name)) - Number(isId(b.name))), countOf = (g: Group) => (ofPersons(g.name) ? Math.max(g.at.length, g.values.length) : g.at.length);
  if (hasWords) {
    const count = f.left.length + others3.reduce((n, g) => n + countOf(g), 0), so = [third, count ? `${below(count)}.` : ""].filter(Boolean).join(" ");
    let words = head.text ?? "";
    if (head.text === undefined) {
      const web = bodyText !== undefined && isHtml(bodyText), read = web ? wordsOfHtml(bodyText) : bodyText ?? "", size = bodyText === undefined ? "" : ` (${web ? "from HTML, " : ""}${num(bodyText.length)} characters${looksLikeKey(bodyText) ? ", looks like a key" : ""})`;
      const begin = subjectText === undefined ? "" : `${quote(subjectText, bodyText === undefined ? 60 : 24)}${bodyText === undefined ? "" : ": "}`, room = LAST - so.length - 1 - begin.length - size.length - 3;
      words = `${begin}${bodyText === undefined ? "" : read === "" ? `no words to read${size}` : quote(read, Math.max(20, room))}${bodyText === undefined ? "" : size}`;
    }
    lines.push([so, words].filter(Boolean).join(" "));
  } else {
    // No words: the other values by name. How many have no room stands before them.
    const bits: Bit[] = others3.map((g) => ({ at: g.at, values: countOf(g), short: ofPersons(g.name) && g.values.length > 1 ? `${num(g.values.length)} ${labelOf(action, g.path)}` : labelOf(action, g.path), long: () => `${labelOf(action, g.path)} ${g.values.length > 3 ? `(${g.values.length})` : list(g, 30)}${g.values.length === 1 && typeof g.values[0] === "number" && isShare(action, g.path) ? "%" : ""}` }));
    const row = bits.length ? fill(bits, "; ", Math.max(30, LAST - third.length - 18)) : { text: "", left: [] as string[], bits: [] as Bit[] }, count = f.left.length + row.bits.reduce((n, p) => n + (p.values ?? 1), 0);
    lines.push([third, count ? `${below(count)}${row.text ? ":" : "."}` : "", row.text].filter(Boolean).join(" "));
  }
  return lines.filter(Boolean);
}
