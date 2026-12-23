/**
 * The money in the form: what the customer is asked for, with its parts ("20 x 50 = 1,000 USD"). A number that can be too low never
 * stands there without a word. What cannot be worked out for certain is said, with the parts and the largest number that the call holds.
 *
 * Only the fields that HighLevel's page documents for the command make the sum: it does not look at others, and a caller could put a
 * small list before the real one. Any other cost makes the sum uncertain.
 *
 * What we know from the page: each item has `amount` (the price of one), `qty` and perhaps `taxes`; `discount` is
 * `{ type: percentage | fixed, value }`, perhaps for some products only. It does not say whether the tax is taken before or after the
 * discount.
 */
import type { CatalogAction } from "./types.js";
import { num, obj, quote, type Params } from "./question.js";
import { kindOf } from "./weighs.js";

/** `long` is the whole sentence, `short` the one for a line with no room; between them `why`. None can be read as too little. `said`: the fields in it. */
export interface Money { short: string; why?: string; long: string; said: Set<string> }

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** Also a number that is written as a text: only to find the largest one. */
const sizeOf = (v: unknown) => (isNumber(v) ? v : typeof v === "string" && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN);
const code = (v: unknown) => (typeof v === "string" && /^[A-Z]{3}$/i.test(v) ? v.toUpperCase() : "");
/** To the cent; a sum below one cent keeps its places, because "0" would be too low. */
const cents = (n: number) => { const c = Math.round((n + Number.EPSILON) * 100) / 100; return n > 0 && c < 0.01 ? Math.round(n * 1e6) / 1e6 : c; };
/** `num` alone keeps three places, so 0.0625 would become 0.063: a price per message is small. */
const figure = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 6 });
const asGiven = (v: unknown) => (isNumber(v) ? figure(v) : v === undefined || v === null ? "?" : quote(typeof v === "string" ? v : JSON.stringify(v), 12));
const some = (v: unknown) => v !== undefined && v !== null && v !== false && v !== 0 && v !== "" && !(Array.isArray(v) && v.length === 0);
const list = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0]);

const PRICE = ["amount", "price"], COUNT = ["qty", "quantity"], TAX = /^(taxes|tax|isTaxesEnabled|automaticTaxesEnabled|automaticTaxCategoryId|taxInclusive)$/i;
const given = (row: Params, names: string[]) => names.filter((k) => row[k] !== undefined && row[k] !== null);
/** Of two fields for one thing, the one with the larger number. */
const larger = (row: Params, names: string[]) => given(row, names).sort((a, b) => (sizeOf(row[b]) || 0) - (sizeOf(row[a]) || 0))[0] ?? names[0];
const isBill = (v: unknown): v is unknown[] => Array.isArray(v) && v.some((r) => given(obj(r), [...PRICE, ...COUNT]).length > 0);

/** The list of items that the page documents for this command, with the names of the price and the quantity in it. */
function billOf(action: CatalogAction): { list: string; price: string; n: string } | null {
  for (const [name, field] of Object.entries(obj(obj(action.requestBody?.schema).properties))) {
    const inside = obj(obj(obj(field).items).properties), price = PRICE.find((k) => inside[k]), n = COUNT.find((k) => inside[k]);
    if (price && n) return { list: name, price, n };
    // The page of an estimate template shows no fields of an item.
    if (name === "items" && obj(field).type === "array" && !Object.keys(inside).length) return { list: name, price: "amount", n: "qty" };
  }
  return null;
}
/** Every number under a name that speaks of cost, at any depth. */
function costsIn(v: unknown, path: string[], leave: (path: string[]) => boolean): number[] {
  if (leave(path) || path.length > 12) return [];
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => costsIn(x, Array.isArray(v) ? path : [...path, k], leave));
  return path.some((n) => kindOf(n) === 1) && !/ids?$/i.test(path[path.length - 1]) && Math.abs(sizeOf(v)) > 0 ? [sizeOf(v)] : [];
}

/** For a command whose page documents a list of items to be paid. `each`: the bill comes again and again. */
export function moneyOf(action: CatalogAction, values: Params, each = false): Money | null {
  const bill = billOf(action), lists = Object.entries(values).filter((e): e is [string, unknown[]] => isBill(e[1]));
  if (!bill || !lists.length) return null;
  const page = obj(obj(action.requestBody?.schema).properties), known = (name: string) => page[name] !== undefined;
  const rows = (isBill(values[bill.list]) ? (values[bill.list] as unknown[]) : lists[0][1]).map(obj);
  const read = rows.map((r) => ({ price: r[larger(r, PRICE)], n: r[larger(r, COUNT)], odd: [...given(r, PRICE), ...given(r, COUNT)].some((k) => k !== bill.price && k !== bill.n), currency: code(r.currency) || code(values.currency), taxed: some(r.taxes) || some(r.automaticTaxCategoryId), inside: r.taxInclusive === true, cut: Object.keys(r).some((k) => /discount/i.test(k) && some(r[k])) }));
  const currencies = [...new Set(lists.flatMap(([, l]) => l.map((r) => code(obj(r).currency) || code(values.currency))))], unit = currencies.length === 1 && currencies[0] ? ` ${currencies[0]}` : "", every = each ? " each time" : "";
  const mixed = currencies.length > 1, part = (r: (typeof read)[number]) => `${asGiven(r.n)} x ${asGiven(r.price)}${mixed && r.currency ? ` ${r.currency}` : ""}`;
  // The discount of the whole bill.
  const d = obj(values.discount), value = d.value, off = some(value), percent = d.type === "percentage", fixed = d.type === "fixed";
  const minus = !off ? "" : percent && isNumber(value) ? ` - ${figure(value)}%` : fixed && isNumber(value) ? ` - ${figure(value)}` : " - a discount";
  const tax = read.some((r) => r.taxed) || some(values.automaticTaxesEnabled) || some(values.taxes) || some(values.isTaxesEnabled), inside = read.every((r) => r.inside);
  // What comes later, or by the customer's own choice, is said and not added.
  const late = obj(values.lateFeesConfiguration), later = ["lateFeesConfiguration", "tipsConfiguration", "paymentSchedule"].filter(known);
  const outside = costsIn(values, [], (path) => path.some((n) => TAX.test(n)) || [...lists.map(([name]) => name), "discount", ...later].includes(path[0]));
  outside.push(...rows.flatMap((r) => costsIn(r, [], (path) => [...PRICE, ...COUNT].includes(path[0]) || path.some((n) => TAX.test(n) || /discount/i.test(n)))));
  // Charges with a number stand among the costs outside the items; without one they are only said.
  const { miscellaneousCharges, shipping, shippingCharges } = values, charges = (some(obj(miscellaneousCharges).charges) || some(shipping) || some(shippingCharges)) && !costsIn({ miscellaneousCharges, shipping, shippingCharges }, [], () => false).length;
  const has = (names: string[]) => rows.every((r) => given(r, names).length > 0);
  const doubts = [
    !has(PRICE) && "a price is missing", !has(COUNT) && "a quantity is missing", mixed && `in ${num(currencies.length)} currencies`, lists.length > 1 && `${num(lists.length)} lists of items`, !isBill(values[bill.list]) && "a list of items that HighLevel's page does not name",
    read.some((r) => r.odd) && "a price or a quantity in an unknown field", outside.length > 0 && "a cost outside the items",
    read.some((r) => [r.price, r.n].some((v) => v !== undefined && v !== null && !isNumber(v))) && "a price or a quantity is no number", read.some((r) => (isNumber(r.price) && r.price < 0) || (isNumber(r.n) && r.n < 0)) && "a number is below zero",
    read.some((r) => r.cut) && "single items have a discount", off && !known("discount") && "HighLevel's page names no discount here", off && !(percent || fixed) && "the kind of the discount is not clear", off && !isNumber(value) && "the discount is no number",
    off && some(d.validOnProductIds) && "a discount for some products only", off && tax && !inside && "tax and discount together", tax && read.some((r) => r.inside) && !inside && "tax in some prices only",
  ].filter((x): x is string => typeof x === "string");
  const sumOf = (l: unknown[]) => l.map(obj).reduce((t, r) => t + sizeOf(r[larger(r, PRICE)]) * sizeOf(r[larger(r, COUNT)]), 0), sum = sumOf(rows), less = !off || !isNumber(value) ? 0 : percent ? (sum * value) / 100 : value, total = cents(sum - less);
  if (!doubts.length && (less < 0 || total < 0)) doubts.push("the discount is more than the sum");
  const parts = read.slice(0, 3).map(part).join(" + ") + (read.length > 3 ? ` + ${num(read.length - 3)} more` : "");
  const plus = [tax && !inside && "tax", charges && "charges", some(late.value) && late.enable !== false && "late fees", some(obj(values.tipsConfiguration).tipsEnabled) && "tips"].filter((x): x is string => typeof x === "string"), more = plus.length ? `, plus ${list(plus)}` : "";
  const said = new Set([bill.list, "currency", ...(off ? ["discount"] : []), ...(plus.includes("late fees") ? ["lateFeesConfiguration"] : []), ...(plus.includes("tips") ? ["tipsConfiguration"] : []), ...Object.keys(values).filter((k) => TAX.test(k))]);
  if (doubts.length) {
    // With a number missing or below zero, or in two currencies, no number is the largest.
    const sizes = [...lists.map(([, l]) => sumOf(l)), ...outside], largest = !mixed && has(PRICE) && has(COUNT) && sizes.every((n) => n >= 0) ? `largest ${figure(cents(Math.max(...sizes)))}${unit}${every}${more}` : "", why = `Money: sum NOT CERTAIN, ${doubts[0]}${largest && `; ${largest}`}`;
    return { said, short: `Money: sum NOT CERTAIN${largest && `, ${largest}`}`, why, long: `${why}: ${parts}${mixed || largest ? "" : unit}${minus}${largest ? "" : `${more}${every}`}` };
  }
  const end = (items: string) => `${figure(total)}${unit}${every}${items}${more}${tax && inside ? ", tax included" : ""}`;
  // One seat at its price needs no sum.
  const bare = read.length === 1 && read[0].n === 1 && !off;
  return { said, short: `Money: ${end(bare ? "" : ` for ${num(read.length)} ${read.length === 1 ? "item" : "items"}`)}`, long: bare ? `Money: ${end("")}` : `Money: ${read.length > 3 ? `${num(read.length)} items` : parts}${minus} = ${end("")}` };
}

/** For amounts that stand alone in a call (a budget, a price): what may come on top or off, and has no room in the line. */
export function onTop(paths: { path: string[]; value: unknown }[]): string {
  const on = (re: RegExp) => paths.some((l) => l.path.some((n) => re.test(n)) && some(l.value));
  const words = [on(/^(qty|quantity)$/i) && "a quantity", on(/^(taxes|tax|isTaxesEnabled|automaticTaxesEnabled|automaticTaxCategoryId)$/i) && "tax", on(/^discount/i) && "a discount", on(/shipping|miscellaneousCharges/i) && "charges"].filter((x): x is string => typeof x === "string");
  return words.length ? `, but the call also has ${list(words)}` : "";
}
