/**
 * The money in the form is a LIST: every number that stands under a name of cost, count, percentage or fee, each with its own name and
 * unit, and every currency. Where people expect a sum (a bill, a charge) it says "sum NOT CERTAIN"; at a coupon or a ticket that would
 * only teach them to pass over it. What has no room is counted ("3 more amounts below"), never left
 * out in silence (the checks of 8cc876b2, 2caaf89d and 9374d521: a line that picks one number is wrong for the next command).
 *
 * A sum stands there only when ALL of this is true: the list of items that the page of the command documents, each row with one price
 * and one count, one currency everywhere in the call, and no other cost in it but the discount and the tax that we know:
 * `discount` is `{ type: percentage | fixed, value }` for the whole bill, and tax comes on top unless `taxInclusive` is true. The page
 * does not say whether the tax is taken before or after the discount, so with both there is no sum.
 */
import type { CatalogAction } from "./types.js";
import { num, obj, quote, type Params } from "./question.js";
import { plainName } from "./form-text.js";
import { DEEP } from "./leaves.js";
import { fieldAt, isShare, kindOf, wordsOf } from "./weighs.js";
import type { Rhythm } from "./form-rhythm.js";

type Kind = "amount" | "percent" | "count" | "currency";
/** `at` is the place of the leaf (form-text.ts), `row` its place in the documented list of items. */
interface Entry { kind: Kind; path: string[]; at: string; value: unknown; unit: string; row?: number; /** "up", "down": what a change does. */ way?: string; /** The price of one unit: it needs no name. */ single?: boolean }
export interface Money {
  /** The sentence, in so many characters. What does not fit is counted in it. */
  say(room: number): string;
  /** The places of the values that it lists or counts. */
  at: Set<string>;
  /** The places that belong to an amount (its kind, how often) which this text only counts. */
  quiet(text: string): string[];
  /** Whether it is a sum. */
  sum: boolean;
}

const set = (words: string) => new Set(words.split(" "));
const AMOUNT = set("amount price prices pricing budget bid cpc cpm cpa spend cost fee fees charge charges total payout deposit commission"), COUNT = set("qty quantity units credits count duration period cycles days months weight height width length");
/** A number under such a name alone can be a percentage or an amount. */
const EITHER = set("discount discounts tax taxes tip tips deposit commission coupon markup");
const PRICE = ["amount", "price"], QTY = ["qty", "quantity"];
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** A number that somebody wrote as a text. */
const isFigure = (v: unknown) => typeof v === "string" && /^\s*[-+]?\d[\d.,]*\s*%?\s*$/.test(v);
const isCode = (v: unknown): v is string => typeof v === "string" && /^\s*[a-z]{3}\s*$/i.test(v);
const code = (v: string) => v.trim().toUpperCase();
const isObject = (v: unknown): v is Params => !!v && typeof v === "object" && !Array.isArray(v);
/** To the cent; a sum below one cent keeps its places, because "0" would be too low. */
const cents = (n: number) => { const c = Math.round((n + Number.EPSILON) * 100) / 100; return n > 0 && c < 0.01 ? Math.round(n * 1e6) / 1e6 : c; };
/** `num` alone keeps three places, so 0.0625 would become 0.063: a price per message is small. */
const figure = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 6 });
const asGiven = (v: unknown) => (isNumber(v) ? figure(v) : v === undefined || v === null ? "?" : quote(typeof v === "string" ? v : JSON.stringify(v), 14));
/** Something that a call really sets: `false`, an empty text and an empty list ask for nothing. */
const some = (v: unknown): boolean => v !== undefined && v !== null && v !== false && v !== "" && !(typeof v === "object" && Object.keys(v).length === 0);

// ── what a number is ─────────────────────────────────────────────────────────────────────────────────────────────

/** From the last word of the last name upwards: "totalCycles" is a count, "setupFee" and "budget.value" are amounts. */
function byName(path: string[]): Exclude<Kind, "currency"> | "either" | undefined {
  for (const name of [...path].reverse()) {
    if (/percent/i.test(name) || wordsOf(name).filter(Boolean).pop() === "rate") return "percent";
    if (/number_?of/i.test(name)) return "count";
    if (/minor_?units|cents$/i.test(name)) return "amount";
    for (const w of wordsOf(name).reverse()) { if (EITHER.has(w)) return "either"; if (COUNT.has(w)) return "count"; if (AMOUNT.has(w)) return "amount"; }
  }
  return undefined;
}
/**
 * What the field beside it says: `discountType` speaks of `discountValue`, a plain `type` of everything in its form that has no nearer
 * one. Only a field that the page documents there decides, with a word that the page allows: HighLevel does not look at another, and a
 * caller could turn 5,000 into "5,000%". "open": the call does not say plainly which it is.
 */
function byType(action: CatalogAction, path: string[], around: { form: Params; path: string[] }[]): "percent" | "amount" | "open" | undefined {
  return typeBeside(action, path, around)?.says;
}
function typeBeside(action: CatalogAction, path: string[], around: { form: Params; path: string[]; at?: string }[]): { says: "percent" | "amount" | "open"; way?: string; at?: string } | undefined {
  for (const { form, path: at, at: place } of [...around].reverse()) {
    const below = path.slice(at.length)[0] ?? "", page = obj(at.length ? pageForm(action, at) : pageForm(action, []));
    const speaks = (name: string) => /type$/i.test(name) && below.toLowerCase().startsWith(name.slice(0, -4).replace(/_$/, "").toLowerCase()) && below !== name;
    for (const [name, field] of Object.entries(page).filter(([name]) => speaks(name))) {
      const words = Array.isArray(obj(field).enum) ? (obj(field).enum as unknown[]) : [], v = form[name];
      const share = (x: unknown) => /percent/i.test(String(x)), amount = (x: unknown) => /fixed|amount|price/i.test(String(x));
      if (words.includes(v) && (share(v) || amount(v))) return { says: share(v) ? "percent" : "amount", way: /INCREASE/i.test(String(v)) ? "up" : /REDUCE|DECREASE/i.test(String(v)) ? "down" : /^SET_NEW/i.test(String(v)) ? "set to" : undefined, at: place ? `${place}.${name}` : name };
      // Not said, or in a word that the page does not have: where it allows only an amount, it is one.
      if (words.some(share) || (!words.length && share(v))) return { says: "open" };
      if (words.some(amount)) return { says: "amount" };
    }
    // A number that the page does not know either: what stands beside it is only a hint.
    if (!fieldAt(action, path) && Object.keys(form).some((name) => speaks(name) && /percent/i.test(String(form[name])))) return { says: "open" };
  }
  return undefined;
}
/** The fields that the page documents inside a form. */
function pageForm(action: CatalogAction, path: string[]): Params {
  if (!path.length) return obj(obj(action.requestBody?.schema).properties);
  const field = obj(fieldAt(action, path)), inner = obj(field.items);
  return obj(field.properties ?? inner.properties ?? obj(field.additionalProperties).properties);
}

/** The kind and the unit of one value under a name of cost, or null when it is no number and no currency. `loose`: a figure in a text counts too. */
function read(action: CatalogAction, path: string[], v: unknown, around: { form: Params; path: string[]; at?: string }[], loose: boolean): { kind: Kind; unit: string; micros?: true } | null {
  const last = path[path.length - 1], page = obj(fieldAt(action, path)), type = page.type === "array" ? obj(page.items).type : page.type, says = typeof page.description === "string" ? page.description : "";
  // The currency of a form stands in a field that the page documents there; in a form that the page does not know at all, in its own.
  const coin = (form: Params, at: string[]) => { const page = pageForm(action, at); return Object.entries(form).find(([name, x]) => wordsOf(name).includes("currency") && isCode(x) && (page[name] !== undefined || (at.length > 0 && !fieldAt(action, at)))); };
  if (typeof v === "string" && wordsOf(last).includes("currency")) return v.trim() ? { kind: "currency", unit: "" } : null;
  const named = byName(path);
  if (typeof v === "string" && !(loose && isFigure(v))) {
    if (!v.trim() || /ids?$/i.test(last)) return null;
    // A text counts when it is a figure under such a name, or when the page or the name wants a number there.
    const own = byName([last]) ?? (/^value$/i.test(last) ? named : undefined), wants = type === "number" || type === "integer";
    if (!(wants || (own && (isFigure(v) || (type === undefined && !/types?$/i.test(last)))) || (named && isFigure(v) && page.type === "array"))) return null;
  } else if (typeof v !== "number" && typeof v !== "string") return null;
  if (named === "count") return { kind: "count", unit: "" };
  const beside = byType(action, path, around);
  if (beside === "percent") return { kind: "percent", unit: "%" };
  if (beside === undefined && (named === "percent" || isShare(action, path))) return { kind: "percent", unit: "%" };
  if (beside === "open" || (beside === undefined && named === "either")) return { kind: "amount", unit: " (% or amount?)" };
  const small = /minor_?units|cents$/i.test(last) ? "cents" : /\bin (micros|cents)\b/i.exec(says)?.[1].toLowerCase();
  if (small === "cents") return { kind: "amount", unit: " cents" };
  if (named === undefined && beside === undefined && !small && !(/value$/i.test(last) && coin(around[around.length - 1].form, around[around.length - 1].path))) return { kind: "count", unit: "" };
  // The nearest currency around it: a row in JPY stays in JPY, whatever the bill says.
  for (const { form, path: at } of [...around].reverse()) { const own = coin(form, at); if (own) return { kind: "amount", unit: ` ${code(own[1] as string)}`, ...(small && { micros: true as const }) }; }
  return { kind: "amount", unit: "", ...(small && { micros: true as const }) };
}

// ── the list ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The list of items that the page documents for this command, with the names of the price and the count in it. */
function billOf(action: CatalogAction): { list: string; price: string; n: string } | null {
  for (const [name, field] of Object.entries(obj(obj(action.requestBody?.schema).properties))) {
    const inside = obj(obj(obj(field).items).properties), price = PRICE.find((k) => inside[k]), n = QTY.find((k) => inside[k]);
    if (price && n) return { list: name, price, n };
    // The page of an estimate template shows no fields of an item.
    if (name === "items" && obj(field).type === "array" && !Object.keys(inside).length) return { list: name, price: "amount", n: "qty" };
  }
  return null;
}
/** Short, but its own: "late fees", "items taxes rate". */
function nameOf(action: CatalogAction, path: string[]): string {
  const plain = (p: string[]) => plainName(action, p).replace(/ ?\b(configuration|config)\b/g, "").replace(/\bmiscellaneous\b/g, "misc.").replace(/(.) value$/, "$1").replace(/\b(\w+) \1\b/g, "$1").trim();
  const all = plain(path); return all.length <= 30 ? all : plain(path.slice(-2)).length <= 34 ? plain(path.slice(-2)) : plain(path.slice(-1));
}

/** `each`: the bill comes again and again. `stored`: the total that GHL has for it. `rhythms`: how often a form of the call comes again. */
export function moneyOf(action: CatalogAction, values: Params, { each = false, stored, rhythms = [] }: { each?: boolean; stored?: string; rhythms?: Rhythm[] } = {}): Money | null {
  const bill = billOf(action), found: Entry[] = [], others: string[][] = []; let strange = false; const alsoAt = new Set<string>(), mates = new Map<string, string[]>(), beats = new Set(rhythms.flatMap((r) => r.at)), top = rhythms.find((r) => r.of === "");
  const walk = (v: unknown, at: string, path: string[], around: { form: Params; path: string[]; at: string }[], row?: number) => {
    if (path.length > DEEP) { strange = true; return; } // it is counted with the other values
    if (Array.isArray(v)) { v.forEach((x, i) => (x && typeof x === "object" ? walk(x, `${at}[${i}]`, path, around, path.length === 1 && path[0] === bill?.list ? i : row) : leaf(x, at, path, around, row))); return; }
    if (isObject(v)) { for (const [name, x] of Object.entries(v)) walk(x, at ? `${at}.${name}` : name, [...path, name], [...around, { form: v, path, at }], row); return; }
    leaf(v, at, path, around, row);
  };
  const leaf = (v: unknown, at: string, path: string[], around: { form: Params; path: string[]; at: string }[], row?: number) => {
    if (beats.has(at)) return; // form-rhythm.ts says it in words
    const known = fieldAt(action, path) !== undefined; strange ||= !known && some(v);
    // A number with a currency beside it is money, whatever its name. In a call with a bill a number that the page does not name may be
    // meant as a cost.
    const near = around[around.length - 1]?.form ?? {}, cost = path.some((name) => kindOf(name) === 1) || (path.length > 1 && Object.keys({ ...pageForm(action, path.slice(0, -1)), ...near }).some((name) => wordsOf(name).includes("currency"))), loose = !!bill && !known, e = cost || (loose && (typeof v === "number" || isFigure(v))) ? read(action, path, v, around, loose) : null;
    if (e) {
      const { micros, ...rest } = e, beside = e.kind === "amount" || e.kind === "percent" ? typeBeside(action, path, around) : undefined, often = /^(amount|price|value|unitCost)$/i.test(path[path.length - 1]) && row === undefined ? rhythms.find((r) => r.of === around[around.length - 1]?.at && !(bill && r.of === "")) : undefined;
      const with1 = [...(beside?.at ? [beside.at] : []), ...(often?.at ?? [])]; for (const x of with1) alsoAt.add(x); if (with1.length) mates.set(at, with1);
      found.push({ ...rest, path, at, value: micros && typeof v === "number" ? v / 1e6 : v, unit: `${rest.unit}${often ? ` ${often.text}` : ""}`, ...(row !== undefined && { row }), ...(beside?.way && { way: beside.way }), ...(e.kind === "amount" && /\bper unit\b/i.test(String(fieldAt(action, path)?.description ?? "")) && { single: true }) });
    } else if (path.some((name) => kindOf(name) === 1) && some(v)) others.push(path);
  };
  walk(values, "", [], []);
  if (!found.length && !stored) return null;
  const every = bill && top ? ` ${top.text}` : each ? " each time" : ""; if (bill) for (const x of top?.at ?? []) alsoAt.add(x);
  const at = new Set([...found.map((e) => e.at), ...alsoAt]), sum = bill && !stored && !strange ? sumOf(values, bill, found, others) : null;
  if (sum) return { at, sum: true, quiet: () => [], say: (room) => { const long = `Money: ${sum.long(every)}`; return long.length <= room ? long : `Money: ${sum.short(every)}`; } };

  // Rows first, as "20 x 50 USD", the largest one in front: it must not be the one that has no room; then the amounts, the largest first; percentages; counts; a currency that no amount carries.
  const rows = bill && Array.isArray(values[bill.list]) ? (values[bill.list] as unknown[]).map(obj) : [], pieces: { name: string; text: string; n: number }[] = [], taken = new Set<Entry>(), sizeOf = new Map<(typeof pieces)[number], number>();
  rows.forEach((r, i) => {
    const own = (name: string) => found.find((e) => e.row === i && e.path.length === 2 && e.path[1] === name && e.at === `${bill!.list}[${i}].${name}`), price = own(bill!.price), n = own(bill!.n);
    if (!price && !n) return;
    for (const e of [price, n]) if (e) taken.add(e);
    const unit = price?.unit ?? found.find((e) => e.kind === "currency" && e.row === i)?.unit ?? "";
    const piece = { name: nameOf(action, [bill!.list]), text: `${asGiven(n?.value)} x ${asGiven(price?.value)}${unit}`, n: Number(!!price) + Number(!!n) };
    pieces.push(piece); sizeOf.set(piece, isNumber(price?.value) && isNumber(n?.value) ? Math.abs(price.value * n.value) : Infinity);
  });
  pieces.sort((a, b) => (sizeOf.get(b)! - sizeOf.get(a)!) || 0);
  const size = (e: Entry) => (isNumber(e.value) ? Math.abs(e.value) : Infinity), rest = found.filter((e) => !taken.has(e) && e.kind !== "currency"), order: Kind[] = ["amount", "percent", "count"];
  for (const e of [...rest].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (a.kind === "amount" ? (size(b) || 0) - (size(a) || 0) || 0 : 0))) pieces.push(e.single ? { name: "", text: `${asGiven(e.value)}${e.unit} for each unit`, n: 1 } : { name: `${nameOf(action, e.path)}${e.way ? ` ${e.way}` : ""}`, text: `${asGiven(e.value)}${e.unit}`, n: 1 });
  const carried = (s: string) => new Set([...s.matchAll(/\b[A-Z]{3}\b/g)].map((m) => m[0]));
  const coins = [...new Map(found.filter((e) => e.kind === "currency").map((e) => [isCode(e.value) ? code(e.value) : String(e.value), e])).entries()];
  const total = pieces.reduce((t, p) => t + p.n, 0), start = `Money: ${stored ? `${stored}${every}` : ""}`;
  if (!found.length) return { at, sum: false, quiet: () => [], say: () => start };
  const say = (room: number) => {
    const plain = !(bill || stored || found.some((e) => e.single && !e.unit.includes("%"))), head = plain ? start : `${start}${stored ? ", in the call " : ""}sum NOT CERTAIN${stored ? "" : every}: `, more = (n: number, first: boolean) => (n ? `${first ? "" : ", "}${num(n)} ${first ? "" : "more "}${n === 1 ? "amount" : "amounts"} below` : "");
    let s = "", shown = 0, name = "";
    // A currency counts as said when an amount beside it carries it.
    const open = (text: string) => { const has = carried(text); return coins.filter(([c]) => !has.has(c)); };
    const fits = (text: string, left: number) => { const rest = open(text).length + left; return (head + text + more(rest, text === "")).length <= room; };
    for (const p of pieces) { const next = `${s}${s ? ", " : ""}${p.name === name || p.name === "" ? "" : `${p.name} `}${p.text}`; if (!fits(next, total - shown - p.n)) break; s = next; shown += p.n; name = p.name; }
    let left = open(s);
    // A currency alone says nothing while an amount is still hidden.
    if (shown === total) for (const [c, e] of left) { const next = `${s}${s ? ", " : ""}${nameOf(action, e.path)} ${isCode(e.value) ? c : asGiven(e.value)}`; if ((head + next + more(total - shown + left.length - 1, false)).length > room) break; s = next; left = left.filter(([x]) => x !== c); }
    return head + s + more(total - shown + left.length, s === "");
  };
  // An amount that the text shows has said what belongs to it.
  const shown = (text: string, e: Entry) => text.includes(`${asGiven(e.value)}${e.unit}`), quiet = (text: string) => { const said = new Set(found.filter((e) => shown(text, e)).flatMap((e) => mates.get(e.at) ?? [])); return [...new Set(found.flatMap((e) => mates.get(e.at) ?? []))].filter((x) => !said.has(x)); };
  return { at, sum: false, say, quiet };
}

// ── the sum ──────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The sum with its parts, or null when one of its conditions is not met. `others`: what is under a name of cost and is no number. Every
 * place is a whole one: a cost inside a tax, or a form where a switch belongs, is none of ours. A setup fee comes only with the first bill.
 */
function sumOf(values: Params, bill: { list: string; price: string; n: string }, found: Entry[], others: string[][]): { long(every: string): string; short(every: string): string } | null {
  const inRow = (...names: string[]) => names.map((name) => `${bill.list}.${name}`), numbers = new Set([...inRow(bill.price, bill.n, "currency", "taxes.rate"), "currency", "discount.value"]);
  const words = new Set([...inRow("priceId", "automaticTaxCategoryId", "taxInclusive", "taxes._id", "taxes.name", "taxes.calculation", "taxes.description", "taxes.taxId"), "automaticTaxesEnabled", "discount.type", "paymentMethods.stripe.enableBankDebitOnly"]);
  if (!found.every((e) => numbers.has(e.path.join("."))) || !others.every((path) => words.has(path.join(".")))) return null;
  const list = values[bill.list], rows = Array.isArray(list) ? list.map(obj) : [], coins = new Set(found.filter((e) => e.kind === "currency").map((e) => (isCode(e.value) ? code(e.value) : "?")));
  if (!rows.length || coins.size !== 1 || coins.has("?") || !rows.every((r) => [r[bill.price], r[bill.n]].every((v) => isNumber(v) && v >= 0))) return null;
  const isSwitch = (v: unknown) => v === undefined || v === null || typeof v === "boolean", taxesOf = (r: Params) => (Array.isArray(r.taxes) ? r.taxes.map(obj) : []);
  if (!rows.every((r) => isSwitch(r.taxInclusive) && taxesOf(r).every((t) => isNumber(t.rate) && t.rate >= 0 && (t.calculation === undefined || t.calculation === "exclusive"))) || !isSwitch(values.automaticTaxesEnabled)) return null;
  const unit = ` ${[...coins][0]}`, d = obj(values.discount), off = some(d.value) && d.value !== 0, percent = d.type === "percentage";
  if (off && (!isNumber(d.value) || d.value < 0 || !(percent || d.type === "fixed"))) return null;
  const taxed = rows.some((r) => some(r.taxes) || some(r.automaticTaxCategoryId)) || some(values.automaticTaxesEnabled), inside = rows.every((r) => r.taxInclusive === true);
  if (taxed && !inside && (off || rows.some((r) => r.taxInclusive === true))) return null;
  const whole = rows.reduce((t, r) => t + (r[bill.price] as number) * (r[bill.n] as number), 0), value = off ? (d.value as number) : 0, total = cents(whole - (percent ? (whole * value) / 100 : value));
  if (total < 0) return null;
  const rates = [...new Set(found.filter((e) => e.kind === "percent" && e.path[0] === bill.list).map((e) => `${asGiven(e.value)}%`))], tax = taxed ? (inside ? ", tax included" : `, plus tax${rates.length ? ` ${rates.join(" and ")}` : ""}`) : "";
  const each = (r: Params) => (r[bill.price] as number) * (r[bill.n] as number), parts = [...rows].sort((a, b) => each(b) - each(a)).map((r) => `${figure(r[bill.n] as number)} x ${figure(r[bill.price] as number)}`).join(" + "), minus = off ? ` - ${figure(value)}${percent ? "%" : ""}` : "", items = `${num(rows.length)} ${rows.length === 1 ? "item" : "items"}`;
  // One seat at its price needs no sum.
  const bare = rows.length === 1 && rows[0][bill.n] === 1 && !off, end = (every: string) => `${figure(total)}${unit}${every}`;
  return { long: (every) => `${bare ? "" : `${rows.length > 3 ? items : parts}${minus} = `}${end(every)}${tax}`, short: (every) => `${end(every)} for ${items}${tax}` };
}
