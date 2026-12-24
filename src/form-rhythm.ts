/** How often something comes again: a repeat rule, "every month, 12 times", a late fee every day. Only fields that the page documents. */
import type { CatalogAction } from "./types.js";
import { num, obj, quote, type Params } from "./question.js";
import { fieldAt } from "./weighs.js";

/** `of` is the place of the form that comes again, `at` the places that the words cover. */
export interface Rhythm { text: string; of: string; at: string[] }
const UNIT: Record<string, string> = { yearly: "year", monthly: "month", weekly: "week", daily: "day", hourly: "hour", minutely: "minute", secondly: "second", year: "year", month: "month", week: "week", day: "day", hour: "hour", minute: "minute", hours: "hour", days: "day", weeks: "week", months: "month", minutes: "minute", every_day: "day", every_week: "week", every_month: "month" };
const every = (unit: string, n: number) => (n === 1 ? `every ${unit}` : `every ${num(n)} ${unit}s`);

/** A rule as calendars write it: "FREQ=WEEKLY;COUNT=50". What it does not say plainly is quoted. */
function ofRule(rule: string): string {
  const parts = Object.fromEntries(rule.replace(/^RRULE:/i, "").split(";").map((x) => x.split("=")).map(([k, v]) => [String(k).trim().toUpperCase(), String(v ?? "").trim()])), unit = UNIT[parts.FREQ?.toLowerCase()], n = Number(parts.INTERVAL ?? 1), count = Number(parts.COUNT);
  if (!unit || !Number.isInteger(n) || n < 1) return `repeats ${quote(rule, 40)}`;
  const until = /^(\d{4})(\d\d)(\d\d)/.exec(parts.UNTIL ?? "");
  return `${Number.isInteger(count) && count > 0 ? `${num(count)} times, ` : ""}${every(unit, n)}${until ? ` until ${until[1]}-${until[2]}-${until[3]}` : Number.isInteger(count) && count > 0 ? "" : ", without an end"}`;
}

export function rhythmsOf(action: CatalogAction, values: Params): Rhythm[] {
  const found: Rhythm[] = [], known = (path: string[]) => fieldAt(action, path) !== undefined;
  const walk = (v: unknown, at: string, path: string[], up: { at: string; name: string }[]) => {
    if (Array.isArray(v)) return void v.forEach((x, i) => x && typeof x === "object" && walk(x, `${at}[${i}]`, path, up));
    if (!v || typeof v !== "object" || path.length > 10) return;
    const form = obj(v), place = (name: string) => (at ? `${at}.${name}` : name), name = path[path.length - 1] ?? "", has = (k: string) => form[k] !== undefined && known([...path, k]);
    if (typeof form.rrule === "string" && has("rrule") && form.rrule.trim()) found.push({ text: ofRule(form.rrule), of: at, at: [place("rrule")] });
    const own = /^(rrule|rruleOptions|recurring|frequency)$/.test(name), unitName = ["intervalType", "interval", "unit"].find((k) => has(k) && typeof form[k] === "string" && (UNIT[form[k] as string] || form[k] === "one_time"));
    if (unitName && (own || (unitName === "interval" && ["amount", "price"].some(has)))) {
      const nName = ["intervalCount", "interval"].find((k) => has(k) && typeof form[k] === "number" && (form[k] as number) >= 1), n = nName ? (form[nName] as number) : 1, count = has("count") && typeof form.count === "number" ? form.count : undefined, end = has("endDate") && typeof form.endDate === "string" ? form.endDate : undefined;
      // `schedule.rrule` speaks for the form that holds the schedule; `recurring` for the one around it; a bare `interval` for its own.
      const steps = !own ? 0 : up[up.length - 2]?.name === "schedule" ? 2 : 1, of = steps === 0 ? at : up[up.length - 1 - steps]?.at ?? "";
      found.push({ of, at: [unitName, nName, count !== undefined && "count", end !== undefined && "endDate"].filter((x): x is string => typeof x === "string").map(place),
        text: form[unitName] === "one_time" ? "once" : `${every(UNIT[form[unitName] as string], n)}${count !== undefined ? `, ${num(count)} times` : ""}${end !== undefined ? ` until ${quote(end, 12).slice(1, -1)}` : ""}` });
    }
    for (const [k, x] of Object.entries(form)) if (x && typeof x === "object") walk(x, place(k), [...path, k], [...up, { at: place(k), name: k }]);
  };
  walk(values, "", [], [{ at: "", name: "" }]);
  return found;
}
