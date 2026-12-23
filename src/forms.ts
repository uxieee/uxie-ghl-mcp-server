/**
 * How much of a request's form one answer carries. The catalogue holds every level since December 2026; a social post has ten
 * networks in it and is 37,000 characters long. An answer shows the whole form when it is short. Otherwise the largest
 * nested parts are named with their fields, and describe_action with `field` returns such a part in full.
 */
export type Form = Record<string, any>;

/** Characters of JSON: about 3,000 tokens for one command, and 750 for each hit of a search with compact=false. */
export const WHOLE = 12_000;
export const PER_HIT = 3_000;
/** A nested part shorter than this is worth more than the hint that would stand in its place. */
const SMALL = 800;

const size = (f: unknown) => JSON.stringify(f)?.length ?? 0;

/** The named parts one level down: the fields of an object or of a list's rows, or the numbered alternatives. */
function partsOf(form: Form): Record<string, Form> {
  const alternatives = form.oneOf ?? form.anyOf;
  if (alternatives) return Object.fromEntries(alternatives.map((f: Form, i: number) => [String(i + 1), f]));
  return form.properties ?? (form.items ? partsOf(form.items) : {});
}

function withParts(form: Form, parts: Record<string, Form>): Form {
  for (const k of ["oneOf", "anyOf"]) if (form[k]) return { ...form, [k]: Object.values(parts) };
  if (form.properties) return { ...form, properties: parts };
  return { ...form, items: withParts(form.items, parts) };
}

/** `name*` is required. */
function fieldsOf(form: Form): string[] {
  const holder = form.properties ? form : form.items ?? form;
  return Object.keys(partsOf(form)).map((k) => (holder.required?.includes(k) ? `${k}*` : k));
}

function stub(form: Form, path: string): Form {
  const { type, description, required } = form;
  const alternatives = form.oneOf ?? form.anyOf ?? form.items?.oneOf ?? form.items?.anyOf;
  return {
    ...(type && { type }), ...(description && { description }), ...(required && form.properties && { required }),
    ...(alternatives ? { alternatives: alternatives.map((f: Form, i: number) => `${i + 1}${f.title ? ` ${f.title}` : ""}: ${fieldsOf(f).join(", ") || f.type || "?"}`) } : { fields: fieldsOf(form) }),
    shortened: `describe_action with field: "${path}"`,
  };
}

/** The form in at most about `budget` characters. `cut` collects the paths of the parts that were shortened. */
export function shorten(form: Form, budget: number, path = "", cut: string[] = []): { form: Form; cut: string[] } {
  let total = size(form);
  if (total <= budget) return { form, cut };
  const parts = { ...partsOf(form) };
  const largestFirst = Object.keys(parts).filter((k) => Object.keys(partsOf(parts[k])).length && size(parts[k]) > SMALL).sort((a, b) => size(parts[b]) - size(parts[a]));
  for (const k of largestFirst) {
    if (total <= budget) break;
    const at = path ? `${path}.${k}` : k;
    const before = size(parts[k]);
    const room = budget - (total - before);
    if (room > 2 * size(stub(parts[k], at))) parts[k] = shorten(parts[k], room, at, cut).form;
    else { parts[k] = stub(parts[k], at); cut.push(at); }
    total += size(parts[k]) - before;
  }
  return { form: withParts(form, parts), cut };
}

/** The part at a path such as "modifiedPostPayload.media" or "actionParameters.3"; a list's rows need no step of their own. */
export function partAt(form: Form, path: string): Form | null {
  let at: Form | undefined = form;
  for (const step of path.replace(/\[\]/g, "").split(".")) { at = Object.hasOwn(partsOf(at!), step) ? partsOf(at!)[step] : undefined; if (!at) return null; }
  return at!;
}
export const partNames = (form: Form) => Object.keys(partsOf(form));
