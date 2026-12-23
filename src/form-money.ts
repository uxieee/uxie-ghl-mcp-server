/**
 * The money in the form: what the customer is asked for, with its parts ("20 x 50 = 1,000 USD"). A number that can be too low never
 * stands there without a word. What cannot be worked out for certain is said, with the parts.
 *
 * What we know from GHL's page: each item has `amount` (the price of one), `qty` and perhaps `taxes`; `discount` is
 * `{ type: percentage | fixed, value }`, perhaps for some products only. It does not say whether the tax is taken before or after the
 * discount.
 */
import { num, obj, quote, type Params } from "./question.js";

/** `long` is the whole sentence, `short` the one for a line with no room; neither can be read as too little. */
export interface Money { short: string; long: string }

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const code = (v: unknown) => (typeof v === "string" && /^[A-Z]{3}$/i.test(v) ? v.toUpperCase() : "");
/** To the cent; a sum below one cent keeps its places, because "0" would be too low. */
const cents = (n: number) => { const c = Math.round((n + Number.EPSILON) * 100) / 100; return n > 0 && c < 0.01 ? Math.round(n * 1e6) / 1e6 : c; };
/** `num` alone keeps three places, so 0.0625 would become 0.063: a price per message is small. */
const figure = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 6 });
const asGiven = (v: unknown) => (isNumber(v) ? figure(v) : v === undefined || v === null ? "?" : quote(typeof v === "string" ? v : JSON.stringify(v), 12));
const some = (v: unknown) => v !== undefined && v !== null && v !== false && v !== 0 && v !== "" && !(Array.isArray(v) && v.length === 0);
const list = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0]);

/** The items of a bill, or null when the call has none. */
function itemsOf(values: Params): Params[] | null {
  const rows = Object.entries(values).find(([name, v]) => /items$/i.test(name) && Array.isArray(v) && v.length > 0 && v.some((r) => ["amount", "price", "qty", "quantity"].some((k) => obj(r)[k] !== undefined)))?.[1];
  if (rows) return (rows as unknown[]).map(obj);
  return [values.amount, values.price].some(some) && [values.qty, values.quantity].some(some) ? [values] : null;
}

/** For a call that lists what is to be paid. `each`: the bill comes again and again. */
export function moneyOf(values: Params, each = false): Money | null {
  const rows = itemsOf(values);
  if (!rows) return null;
  const read = rows.map((r) => ({ price: r.amount ?? r.price, n: r.qty ?? r.quantity, currency: code(r.currency) || code(values.currency), taxed: some(r.taxes) || some(r.automaticTaxCategoryId), inside: r.taxInclusive === true, cut: Object.keys(r).some((k) => r !== values && /discount/i.test(k) && some(r[k])) }));
  const currencies = [...new Set(read.map((r) => r.currency))], unit = currencies.length === 1 && currencies[0] ? ` ${currencies[0]}` : "", every = each ? " each time" : "";
  const part = (r: (typeof read)[number], alone: boolean) => `${asGiven(r.n)} x ${asGiven(r.price)}${alone && r.currency ? ` ${r.currency}` : ""}`;
  // The discount of the whole bill.
  const d = obj(values.discount), value = d.value, off = some(value), percent = d.type === "percentage", fixed = d.type === "fixed";
  const minus = !off ? "" : percent && isNumber(value) ? ` - ${figure(value)}%` : fixed && isNumber(value) ? ` - ${figure(value)}` : " - a discount";
  const tax = read.some((r) => r.taxed) || some(values.automaticTaxesEnabled) || some(values.taxes) || some(values.isTaxesEnabled), inside = read.every((r) => r.inside);
  const charges = some(obj(values.miscellaneousCharges).charges) || some(values.shipping) || some(values.shippingCharges);
  const doubts = [
    read.some((r) => r.price === undefined || r.price === null) && "a price is missing", read.some((r) => r.n === undefined || r.n === null) && "a quantity is missing", read.some((r) => [r.price, r.n].some((v) => v !== undefined && v !== null && !isNumber(v))) && "a price or a quantity is no number", read.some((r) => (isNumber(r.price) && r.price < 0) || (isNumber(r.n) && r.n < 0)) && "a number is below zero",
    currencies.length > 1 && `it is in ${num(currencies.length)} currencies`, read.some((r) => r.cut) && "single items have a discount", off && !(percent || fixed) && "the kind of the discount is not clear", off && !isNumber(value) && "the discount is no number",
    off && some(d.validOnProductIds) && "the discount is for some products only", off && tax && !inside && "tax and discount come together", tax && read.some((r) => r.inside) && !inside && "some prices hold the tax and some do not",
  ].filter((x): x is string => typeof x === "string");
  const sum = read.reduce((t, r) => t + (isNumber(r.price) && isNumber(r.n) ? r.price * r.n : 0), 0), less = !off || !isNumber(value) ? 0 : percent ? (sum * value) / 100 : value, total = cents(sum - less);
  if (!doubts.length && (less < 0 || total < 0)) doubts.push("the discount is more than the sum");
  const mixed = currencies.length > 1, some3 = read.slice(0, 3).map((r) => part(r, mixed)).join(" + ") + (read.length > 3 ? ` + ${num(read.length - 3)} more` : "");
  const plus = [tax && !inside && "tax", charges && "charges"].filter((x): x is string => typeof x === "string");
  if (doubts.length) return { short: `Money: the sum is NOT CERTAIN, ${doubts[0]}`, long: `Money: the sum is NOT CERTAIN, ${doubts[0]}: ${some3}${mixed ? "" : unit}${minus}${plus.length ? `, plus ${list(plus)}` : ""}${every}` };
  const end = (items: string) => `${figure(total)}${unit}${every}${items}${plus.length ? `, plus ${list(plus)}` : ""}${tax && inside ? ", tax included" : ""}`;
  // One seat at its price needs no sum.
  const bare = read.length === 1 && read[0].n === 1 && !off;
  return { short: `Money: ${end(bare ? "" : ` for ${num(read.length)} ${read.length === 1 ? "item" : "items"}`)}`, long: bare ? `Money: ${end("")}` : `Money: ${read.length > 3 ? `${num(read.length)} items` : some3}${minus} = ${end("")}` };
}

/** For amounts that stand alone in a call (a budget, a price): what may come on top or off, and has no room in the line. */
export function onTop(paths: { path: string[]; value: unknown }[]): string {
  const on = (re: RegExp) => paths.some((l) => l.path.some((n) => re.test(n)) && some(l.value));
  const words = [on(/^(qty|quantity)$/i) && "a quantity", on(/^(taxes|tax|isTaxesEnabled|automaticTaxesEnabled|automaticTaxCategoryId)$/i) && "tax", on(/^discount/i) && "a discount", on(/shipping|miscellaneousCharges/i) && "charges"].filter((x): x is string => typeof x === "string");
  return words.length ? `, but the call also has ${list(words)}` : "";
}
