/**
 * What changes who gets it, what it costs, or whether it is live. Such a value is in the question, and a light yes holds only for
 * calls with the same one: a yes to test payments is no yes to real ones (the rule of 1.0.6, 2026-12-24).
 *
 * The names of the fields decide, at every depth, so a field that GHL adds tomorrow counts too. Where a name does not show it (a
 * workflow, the plan of a customer) `per` in data/classed-writes.json names it.
 */
import type { CatalogAction } from "./types.js";
import { obj, type Params } from "./question.js";

const list = (words: string) => words.split(" ");
const WHO = list("cc bcc to forward recipient recipients emails audience notify notification notifications send sends invite invitation invitations share transfer locations role permissions scopes password unsubscribed subscribed redirect collaborators");
const COST = list("amount price prices pricing budget bid bidding cpc cpm cpa spend cost fee fees charge charges currency discount tax taxes taxable total qty quantity credits rate rates percentage commission bank iban paypal deposit payment payments pay payout tip tips coupon coupons units trial billing rebilling subscription markup");
const LIVE = list("live active enable enabled disabled status visibility visible publish published publishing draft mode archived deleted default schedule scheduled paused suspended available auto trigger triggers");
const WORDS = [new Set(WHO), new Set(COST), new Set(LIVE)];
/** The client's own content: a design or a custom field may call anything "status". */
const CONTENT = new Set(["editorContent", "dnd", "customFields", "definition", "nodes", "edges", "elements", "content"]);

export const wordsOf = (name: string) => name.replace(/live_?chat/gi, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z\d]+/);
/** `assignedTo` is a member of the team, not one who gets something. */
export const kindOf = (name: string) => (/^assigned/i.test(name) ? -1 : WORDS.findIndex((words) => wordsOf(name).some((w) => words.has(w))));
export const weighs = (name: string) => kindOf(name) >= 0;

const names = new WeakMap<CatalogAction, Set<string>>();
/** Every name that GHL's page uses for this command, at any depth. Only such a name may stand in a question. */
export function pageNames(action: CatalogAction): Set<string> {
  const have = names.get(action);
  if (have) return have;
  const found = new Set(action.parameters.map((p) => p.name));
  const walk = (form: Params, deep: number) => {
    if (deep > 12) return;
    for (const [name, inner] of Object.entries(obj(form.properties))) { found.add(name); walk(obj(inner), deep + 1); }
    for (const inner of [form.items, form.additionalProperties, ...[form.oneOf, form.anyOf].flatMap((x) => (Array.isArray(x) ? x : []))]) if (inner && typeof inner === "object") walk(obj(inner), deep + 1);
  };
  walk(obj(action.requestBody?.schema), 0);
  names.set(action, found);
  return found;
}

/** What the page says about one field, by its names from the top; undefined when it does not know it. */
export const fieldAt = (action: CatalogAction, path: string[]): Params | undefined => fieldsAt(action, path)[0];
/** With each alternative that the page gives for it: "a text, or an object". */
function fieldsAt(action: CatalogAction, path: string[]): Params[] {
  const inner = (form: Params): Params[] => [form, ...[form.items, form.additionalProperties, ...[form.oneOf, form.anyOf, form.allOf].flatMap((x) => (Array.isArray(x) ? x : []))].flatMap((x) => (x && typeof x === "object" ? inner(obj(x)) : []))];
  let here: Params[] = [{ properties: { ...Object.fromEntries(action.parameters.map((p) => [p.name, p as unknown])), ...obj(obj(action.requestBody?.schema).properties) } }];
  for (const name of path) { here = here.flatMap(inner).flatMap((form) => { const own = obj(form.properties)[name] ?? (form.additionalProperties && !form.properties ? form.additionalProperties : undefined); return own && typeof own === "object" ? [obj(own)] : []; }); if (!here.length) return []; }
  return here;
}

/**
 * A place inside a form that the page names and does not describe, such as the `attributes` of a workflow step. Its fields are no
 * unknown ones: the page leaves them to the caller.
 */
export function inOpenForm(action: CatalogAction, path: string[]): boolean {
  if (fieldAt(action, path)) return false;
  for (let n = path.length - 1; n > 0; n--) {
    const fields = fieldsAt(action, path.slice(0, n)).map((f) => (f.type === "array" ? obj(f.items) : f));
    if (fields.length) return fields.some((f) => (f.type === undefined || f.type === "object") && !Object.keys(obj(f.properties)).length && ![f.oneOf, f.anyOf, f.allOf].some(Array.isArray));
  }
  return false;
}

/** A number that the page calls a percentage, and not "amount or percentage". */
export const isShare = (action: CatalogAction, path: string[]) => { const says = fieldAt(action, path)?.description; return typeof says === "string" && /percent/i.test(says) && !/amount or percent|percent\w* or (an? )?(fixed )?amount/i.test(says); };

export interface Weighed { at: string; value: unknown; /** People (0), money (1), live (2), or named by `per` (3). */ kind: number; /** GHL's page names it. */ named: boolean; /** It stands in a form that the page leaves open. */ open?: true }
/** The values of the call that weigh, people first, with their place: `items[0].amount`. A form under such a name counts as one value. */
export function weighedIn(action: CatalogAction, values: Params): Weighed[] {
  const known = pageNames(action), per = new Set(action.classed?.per), found: Weighed[] = [];
  const walk = (v: unknown, at: string, named: boolean, deep: number, names: string[]) => {
    if (!v || typeof v !== "object" || deep > 12) return;
    for (const [name, inner] of Object.entries(v)) {
      const row = Array.isArray(v), path = row ? names : [...names, name], place = row ? `${at}[${name}]` : at ? `${at}.${name}` : name, ok = named && (row || known.has(name));
      if (!row && (weighs(name) || (deep === 0 && per.has(name)))) found.push({ at: place, value: inner, kind: weighs(name) ? kindOf(name) : 3, named: ok, ...(!ok && inOpenForm(action, path) && { open: true as const }) });
      else if (row || !CONTENT.has(name)) walk(inner, place, ok, deep + 1, path);
    }
  };
  walk(values, "", true, 0, []);
  return found.sort((a, b) => a.kind - b.kind);
}
