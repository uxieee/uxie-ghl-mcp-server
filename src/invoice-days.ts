/**
 * The days of an invoice (bl-1618, proven live 2026-12-24). The call wants plain days. GHL stores issueDate as the first and dueDate as
 * the last moment of the day in the time zone of the ACCOUNT: 24 December in Manila reads back as 2026-12-23T16:00:00.000Z. Who cuts that
 * to ten characters and sends it moves the date: the issue date back in an account east of UTC, the due date on in one west of it.
 */
import { quote, type Params } from "./question.js";
import type { CatalogAction } from "./types.js";

const STORED = "stores issueDate as the first and dueDate as the last moment of that day in the time zone of the sub-account";
const KNOWN = `GHL ${STORED}, so for a date that you have read (2026-12-23T16:00:00.000Z is 24 December in Manila) send back the day in that zone, never the first ten characters.`;
const alike = (second: string) => `issueDate and ${second} are plain days here too. An invoice ${STORED.replace("that day", "the day")}; if this command does the same is not tried, so turn a date that you have read into the day in that zone before you send it back.`;
/** Create and update were tried. The others only have the same field. */
const SAYS: Record<string, string> = {
  "POST /invoices": KNOWN, "PUT /invoices/{invoiceId}": KNOWN,
  "POST /invoices/text2pay": alike("dueDate"), "POST /invoices/estimate": alike("expiryDate"), "PUT /invoices/estimate/{estimateId}": alike("expiryDate"),
};
export function sayDays(action: CatalogAction): CatalogAction {
  const says = SAYS[`${action.method} ${action.path.replace(/\/$/, "")}`];
  return says && !action.description.includes(says) ? { ...action, description: `${action.description} ${says}`.trim() } : action;
}

const DAY = 86_400_000, MINUTE = 60_000, dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/**
 * The day of which this moment is the first one, told from the moment alone: midnight at 16:00 UTC is midnight eight hours east. Clocks
 * stand between 12 hours west and 14 hours east of UTC, so between 10:00 and 12:00 UTC it can be both, and nobody can say.
 */
function dayBeginning(ms: number): string | null {
  const minutes = (((ms % DAY) + DAY) % DAY) / MINUTE;
  return !Number.isInteger(minutes) || (minutes >= 600 && minutes <= 720) ? null : dayOf(minutes > 720 ? ms + DAY : ms);
}
const FIELDS = [{ name: "issueDate", words: "issue date", last: false }, { name: "dueDate", words: "due date", last: true }];

/** The days of the call that move the stored date by one day, and that are what is left when the stored moment is cut to ten characters. */
export function movedDays(action: CatalogAction, values: Params, stored: Params): { adds: string; text: string; at: string[] }[] {
  if (`${action.method} ${action.path}` !== "PUT /invoices/{invoiceId}") return [];
  return FIELDS.flatMap(({ name, words, last }) => {
    const sent = values[name], had = stored[name], ms = typeof had === "string" && /T.*Z$/.test(had) ? Date.parse(had) : NaN;
    if (typeof sent !== "string" || !Number.isFinite(ms) || sent !== dayOf(ms)) return [];
    const first = dayBeginning(last ? ms + 1 : ms), day = first && (last ? dayOf(Date.parse(first) - DAY) : first);
    if (!day || day === sent) return [];
    return [{ at: [name], text: `Moves the ${words} one day ${sent < day ? "back" : "on"}, from ${day}`,
      adds: `${name} ${quote(sent)} is one day ${sent < day ? "before" : "after"} the day that GHL has stored, ${day} in the time zone of the sub-account: was the stored time only cut?` }];
  });
}
