/** Every single value of a call with its place, and which of them a sentence has really printed. */
import { quote, withoutSecrets, type Params } from "./question.js";

/** So deep goes the form. No page of GHL comes near it; what lies deeper stands there as text, never as "(empty)". */
export const DEEP = 100;
/** They say in which account, not what. */
const PLACES = new Set(["locationId", "companyId", "altId", "subAccountId"]);
/** An account field needs no second mention only when it says what the first line of the question says. */
export const isTold = (name: string, v: unknown, where: string | undefined) => (PLACES.has(name) && where !== undefined && v === where) || (name === "altType" && v === "location");

export interface Leaf { at: string; path: string[]; value: unknown }
/** A list of plain values is one leaf. `id` is the account that the first line names. */
export function leaves(values: Params, id: string | undefined): Leaf[] {
  const found: Leaf[] = [];
  const walk = (v: unknown, at: string, path: string[], deep: number) => {
    const inside = v && typeof v === "object" ? Object.entries(v) : [];
    if (!inside.length || (Array.isArray(v) && v.every((x) => x === null || typeof x !== "object"))) { found.push({ at, path, value: v }); return; }
    if (deep > DEEP) { found.push({ at, path, value: JSON.stringify(withoutSecrets(v, path)) }); return; }
    for (const [name, inner] of inside) walk(inner, Array.isArray(v) ? `${at}[${name}]` : at ? `${at}.${name}` : name, Array.isArray(v) ? path : [...path, name], deep + 1);
  };
  for (const [name, v] of Object.entries(values)) if (!isTold(name, v, id)) walk(v, name, [name], 1);
  return found;
}

const isUnder = (at: string, place: string) => at === place || at.startsWith(`${place}.`) || at.startsWith(`${place}[`);
/**
 * The places that the sentence has said: under one of those that it speaks of (`spoken`), and printed there whole, in quotes, as often as
 * the call has the text. Only a text can be recognised. A number or a "true" may stand in the sentence for something else, and a time
 * or an id stands there in other words, so all of these are shown once more.
 */
export function printed(says: string, spoken: string[], all: Leaf[]): Set<string> {
  const mine = all.filter((l) => spoken.some((place) => isUnder(l.at, place))).map((l) => ({ at: l.at, texts: [l.value].flat() })).filter((l) => l.texts.length > 0 && l.texts.every((v) => typeof v === "string"));
  const wanted = new Map<string, number>(); for (const l of mine) for (const v of l.texts) wanted.set(v as string, (wanted.get(v as string) ?? 0) + 1);
  const stands = (v: string) => says.split(quote(v, Infinity)).length - 1 >= wanted.get(v)!;
  return new Set(mine.filter((l) => l.texts.every((v) => stands(v as string))).map((l) => l.at));
}
