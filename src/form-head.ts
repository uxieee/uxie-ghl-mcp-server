/**
 * The first three lines of the form. Claude Code 2.1.357 shows three lines of a question and then only "(+8 more lines)", in a large
 * window too (tried on 2026-12-24), so everything that decides stands there: where and what; to whom; money, time, whether it can be
 * called back, and the first words. The first two have room in a window of 80 columns. The third may be longer: the facts come first,
 * so a narrow window hides only the end of the words. The whole call stands below (form-text.ts).
 */
import type { CatalogAction } from "./types.js";
import { day, hour, looksLikeKey, num, obj, quote, readable, type Adds, type Brief, type Name, type Params } from "./question.js";
import { moneyOf, onTop } from "./form-money.js";
import { kindOf } from "./weighs.js";
import { isWhom, leaves, plainName, type Leaf } from "./form-text.js";

export const WIDTH = 76, LAST = 134;
/** So much of a name; a longer one is cut inside its quotes, and never pushes other people out of the line. */
const NAME = 30, ACCOUNT = 24;
export type Kind = "send" | "money" | "delete" | "access" | "write";

/** Our own sentence, cut after a word. */
const cut = (s: string, most: number) => (s.length <= most ? s : `${s.slice(0, Math.max(1, s.lastIndexOf(" ", most - 1))).replace(/[,;:]$/, "")}…`);
interface Part { short: string; long?(room: number): string }
/** Every part in its short form; then, from the left, the long forms that still have room. What has no room at all is counted. */
function line(start: string, parts: Part[], join: string, end = "", width = WIDTH): string {
  const more = (n: number) => (n ? `${join}${n} more below` : ""), size = (list: string[], left: number) => (start + list.join(join) + more(left) + end).length;
  let use = parts.length; while (use > 1 && size(parts.slice(0, use).map((p) => p.short), parts.length - use) > width) use--;
  const said = parts.slice(0, use).map((p) => p.short);
  parts.slice(0, use).forEach((p, i) => { const room = said[i].length + width - size(said, parts.length - use), long = p.long?.(room); if (long && long.length <= room) said[i] = long; });
  return start + said.join(join) + more(parts.length - use) + end;
}

/** The words that a person reads in a page or a mail; nobody can read its tags in a form. */
export function wordsOfHtml(html: string): string {
  const signs: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#39": "'", apos: "'" };
  return html.replace(/<!--[\s\S]*?-->|<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&(#?\w{1,8});/g, (all, name: string) => signs[name.toLowerCase()] ?? (/^#\d+$/.test(name) && Number(name.slice(1)) < 0x110000 ? String.fromCodePoint(Number(name.slice(1))) : all)).replace(/\s+/g, " ").trim();
}
const isHtml = (s: string) => /<\/?[a-z][^>]*>/i.test(s);

/** Leaves at the same place in a list count as one: `ccRecipients[0].email`, `ccRecipients[1].email`. */
function together(all: Leaf[]): { path: string[]; name: string; values: unknown[] }[] {
  const by = new Map<string, { path: string[]; name: string; values: unknown[] }>();
  for (const l of all) { const key = l.path.join("."); const g = by.get(key) ?? { path: l.path, name: l.path[l.path.length - 1], values: [] }; g.values.push(...(Array.isArray(l.value) ? l.value : [l.value])); by.set(key, g); }
  return [...by.values()];
}
const SHORT: Record<string, string> = { emailCc: "Cc", emailBcc: "Bcc", cc: "Cc", bcc: "Bcc", "sentTo.email": "the mail", "sentTo.phoneNo": "the text message", "ccRecipients.email": "Cc", "forward.toEmail": "forward" };
/** Also "Eve <eve@x.test>". */
const isAddress = (v: unknown) => typeof v === "string" && (/\S@\S/.test(v) || /^\+?[\d ()-]{7,}$/.test(v));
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
  what: string; kind: Kind;
  /** Whether a command of this server brings a deleted object back. */
  restores: boolean;
  /** One yes covers so many calls more. */
  more: number;
}

export function formHead({ action, values, brief, name, id, told: line1, asked, agency, what, kind, restores, more }: HeadParts): string[] {
  const head = brief?.head ?? {}, told = brief?.head ? brief.spoken ?? [] : [];
  // What the short lines of a question say already is not said twice, and an empty form says nothing here.
  const whole = leaves(values, line1).filter((l) => !(l.value && typeof l.value === "object" && !Array.isArray(l.value))), all = whole.filter((l) => !told.some((s) => l.at === s || l.at.startsWith(`${s}.`) || l.at.startsWith(`${s}[`))), path = new Set(action.parameters.filter((p) => p.in === "path").map((p) => p.name));
  const kindAt = (l: { path: string[] }) => (isWhom(l.path) || (l.path.length === 1 && path.has(l.path[0])) ? 0 : l.path.map(kindOf).find((k) => k >= 0) ?? 3);
  // 1: where, and what happens
  const where = id ? (name && name !== id ? `In ${quote(name, ACCOUNT)}` : `In account ${quote(id, 24)}`) : typeof agency === "string" ? (asked ? `In agency ${quote(agency, 8)} (asked: ${quote(asked, 8)})` : `In the agency ${quote(agency, 24)}`) : asked ? `In the account of the token (asked: ${quote(asked, 24)})` : "In the sub-account of the token";
  const room1 = Math.max(30, WIDTH - where.length - 2), said = head.what ?? (what === action.classed?.why || what === action.classed?.when?.why ? BRIEF[`${action.method} ${action.path.replace(/\{[^}]*\}/g, "{}").replace(/\/$/, "")}`] : undefined) ?? what;
  const lines = [`${where}: ${head.subject === undefined ? cut(said.replace(/\s+/g, " "), room1) : `${said} ${quote(head.subject, Math.max(8, room1 - said.length - 5))}.`}`];
  // 2: to whom
  const people = together(all.filter((l) => kindAt(l) === 0)), isId = (g: { name: string }) => /ids?$/i.test(g.name) || path.has(g.name), also = more > 0 ? ` and up to ${more} more` : "";
  const sendsTo = /\/messages\/?$|\/send\/?$|text2pay|appointments|\/test\/?$|\/schedule\/?$|^\/social-media-posting/.test(action.path), who: Part[] = [];
  const inCall = obj(values.contactDetails).name, names: Name[] = brief?.known?.length ? brief.known : typeof inCall === "string" && inCall ? [{ text: inCall }] : [];
  const named = head.who !== undefined || names.length > 0, first: (Part & { n: number })[] = [], others: (Part & { n?: number; of?: string })[] = [];
  for (const g of people) {
    const key = g.path.join("."), label = SHORT[key] ?? SHORT[g.name] ?? plainName(action, g.path), n = g.values.length, own = g.path[0] === "contactDetails";
    if ((isId(g) && n === 1 && (head.who !== undefined || brief?.named?.includes(g.name))) || (own && (isId(g) || named))) continue;
    // Whatever stands where a message goes to is somebody who gets it, also when it does not look like an address.
    if (n > 0 && (SHORT[key] || SHORT[g.name] || /^(to|emailTo|toNumber)$/.test(g.name) || g.values.some(isAddress))) (own ? others : first).push({ n, short: `${num(n)} in ${label}`, long: (room) => {
      if (n === 1) return `${label} ${list(g, 40)}`;
      let s = `${num(n)} people in ${label}`; const count = s;
      for (let i = 0; i < n; i++) { const next = `${i ? ", " : ": "}${readable(g.path, g.values[i], () => plain(g.values[i], 40))}`; if ((s + next + (i < n - 1 ? ", …" : "")).length > room) return s === count ? count : `${s}, …`; s += next; }
      return s;
    } });
    else if (n !== 1) others.push({ short: n ? `${num(n)} ${label}` : `${label} (empty)` });
    else others.push(isId(g) ? { of: g.name, short: `${label} ${list(g, 24)}` } : { short: label, long: () => `${label} ${list(g, 40)}` });
  }
  // How many people get it comes first: no name and no setting can push that out of the line. The name takes what is left, and stays.
  who.push(...first.sort((a, b) => b.n - a.n));
  const start = sendsTo ? "To: " : "About: ", left = WIDTH - start.length - first.reduce((n, p) => n + p.short.length + 2, 0) - also.length - (others.length ? "; 9 more below".length : 0);
  const known = names.map(({ before = "", text }) => `${before}${text ? quote(text, Math.max(8, Math.min(NAME, left - before.length - 3))) : ""}`);
  if (head.who !== undefined) who.push({ short: head.who + also, long: (room) => {
    const rows = (head.names ?? []).map((n) => quote(n, ACCOUNT)); let s = head.who!;
    for (let i = 0; i < rows.length; i++) { const next = `${i ? ", " : ": "}${rows[i]}`; if ((s + next + (i < rows.length - 1 ? ", …" : "") + also).length > room) return `${s}${i ? ", …" : ""}${also}`; s += next; }
    return s + also;
  } });
  else if (known.length) who.push({ short: known[0] + also, long: (room) => { for (let n = known.length; n > 1; n--) { const s = known.slice(0, n).join(", ") + also; if (s.length <= room) return s; } return known[0] + also; } });
  else if (also && others.length) others[0] = ((p: Part): Part => ({ short: p.short + also, long: (room) => (p.long ? p.long(room - also.length) : p.short) + also }))(others[0]);
  else if (also) who.push({ short: `this one${also}` });
  // The token belongs to the account in the first line; a command for its whole agency says so here.
  if (id && typeof agency === "string") who.push({ short: `agency ${quote(agency, 24)}` });
  who.push(...others.filter((p) => !(id && agency && p.of === "companyId")));
  if (who.length) lines.push(line(start, who, "; "));
  // 3: money, live or test, when, and whether it can be called back
  const facts: Part[] = [], cost = together(all.filter((l) => kindAt(l) === 1)), live = together(all.filter((l) => kindAt(l) === 2)), currency = cost.find((g) => g.name === "currency")?.values[0];
  const unit = typeof currency === "string" && /^[A-Z]{3}$/.test(currency) ? ` ${currency}` : "", amounts = cost.filter((g) => /amount|price|total|budget|fee|cost|charge|bid|cpc|cpm|cpa|spend|credit/i.test(g.path.join(".")) && !/qty|quantity|rate|percent/i.test(g.name) && g.values.every((v) => typeof v === "number" || (typeof v === "string" && /^[\d.,]+$/.test(v)))).flatMap((g) => g.values.map((v) => (typeof v === "number" ? num(v) : v as string)));
  const mode = live.find((g) => /^(live_?mode|isLivePaymentMode)$/i.test(g.name))?.values[0], real = mode === true ? ", real money" : mode === false ? ", a test" : "";
  const again = /^\/invoices\/schedule/.test(action.path), bill = brief?.total ? null : moneyOf(action, values, again), onIt = bill ? "" : onTop(whole);
  const sizes = amounts.map((a) => Number(a.replace(/,/g, ""))), most = sizes.every(Number.isFinite) ? `the largest ${amounts[sizes.indexOf(Math.max(...sizes))]}` : `the first ${amounts[0]}`;
  if (brief?.total) facts.push({ short: `${brief.total.replace(/^total /, "Money: ")}${again ? " each time" : ""}${real}` });
  else if (bill) facts.push({ short: `${bill.short}${real}`, long: (room) => [bill.long, bill.why ?? bill.short].map((s) => `${s}${real}`).find((s) => s.length <= room) ?? "" });
  else if (amounts.length) facts.push({ short: `Money: ${amounts.length > 1 ? `${amounts.length} amounts, ${most}` : amounts[0]}${unit}${onIt}${real}`, long: () => `Money: ${amounts.join(", ")}${unit}${onIt}${real}` });
  else if (kind === "money" && !cost.length) facts.push({ short: `Money: no amount named${real}` });
  for (const g of cost) if (!amounts.length && !bill && !brief?.total && g.name !== "currency") facts.push({ short: plainName(action, g.path), long: () => `${plainName(action, g.path)} ${list(g, 24)}` });
  const time = all.find((l) => /timestamp$|^(scheduleDate|scheduledAt|sendAt|startTime|publishedAt)$/i.test(l.path[l.path.length - 1])), ms = typeof time?.value === "number" ? (time.value < 1e11 ? time.value * 1000 : time.value) : NaN;
  if (head.when) facts.push({ short: `${head.when[0].toUpperCase()}${head.when.slice(1)}` });
  else if (time) facts.push({ short: `${/^start/i.test(time.path[time.path.length - 1]) ? "It starts " : ""}${Number.isFinite(new Date(ms).getTime()) ? shortTime(ms, "UTC") : given(time.value)}` });
  else if (/\/messages\/?$|\/send\/?$|text2pay|\/test\/?$/.test(action.path)) facts.push({ short: "Now" });
  for (const g of live) if (g.values[0] !== mode && !(time && g.path.join(".") === time.path.join("."))) facts.push({ short: plainName(action, g.path), long: () => `${plainName(action, g.path)} ${list(g, 24)}` });
  // What else the call says about money, behind the sum of the bill.
  const beside = bill || brief?.total ? cost.filter((g) => !bill?.said.has(g.path[0]) && g.values.some((v) => typeof v === "number" || (typeof v === "string" && /^[\d.,]+$/.test(v)))) : [];
  if (beside.length) facts.push({ short: `${beside.length} other ${beside.length === 1 ? "amount" : "amounts"} below`, long: () => `Also ${beside.map((g) => `${plainName(action, g.path)} ${list(g, 24)}`).join(", ")}` });
  const back = { send: "Cannot be called back.", money: "Final once paid or sent.", delete: restores ? "Can be restored." : "No command brings it back.", access: "Can be changed again.", write: "" }[kind];
  const third = facts.length ? line("", facts, ". ", back ? `. ${back}` : ".", kind === "money" ? LAST : 120) : back;
  // and the first words
  let words = "";
  const at = (names: string[]) => { for (const n of names) { const l = whole.find((x) => x.path[x.path.length - 1] === n && typeof x.value === "string" && x.value.trim() !== ""); if (l) return l.value as string; } return undefined; };
  const body = at(["html", "rawHTML", "message", "body", "summary", "content"]) ?? brief?.stored, subject = at(["subject", "title"]);
  if (head.text) words = head.text;
  else if (body !== undefined || (subject !== undefined && sendsTo)) {
    const web = body !== undefined && isHtml(body), read = web ? wordsOfHtml(body) : body ?? "", size = body === undefined ? "" : ` (${web ? "from HTML, " : ""}${num(body.length)} characters${looksLikeKey(body) ? ", looks like a key" : ""})`;
    const start = subject === undefined ? "" : `${quote(subject, body === undefined ? 60 : 24)}${body === undefined ? "" : ": "}`, room = LAST - third.length - 1 - start.length - size.length - 3;
    words = `${start}${body === undefined ? "" : read === "" ? `no words to read${size}` : quote(read, Math.max(20, room))}${body === undefined ? "" : size}`;
  } else {
    const rest = together(all.filter((l) => kindAt(l) === 3 && !/(^alt|_i|I)d(entifier)?$|^altType$/.test(l.path[l.path.length - 1])));
    if (rest.length) words = line("", rest.map((g) => ({ short: plainName(action, g.path), long: () => `${plainName(action, g.path)} ${g.values.length > 3 ? `(${g.values.length})` : list(g, 30)}` })), "; ", "", Math.max(30, LAST - third.length - 1));
  }
  lines.push([third, words].filter(Boolean).join(" "));
  return lines.filter(Boolean);
}
