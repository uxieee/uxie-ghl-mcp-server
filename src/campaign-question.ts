/**
 * How many people, from whom, when: read before an email campaign is scheduled. Without a number nothing is sent.
 * GHL's page asks for the same: "call Estimate Recipients and confirm that count with the user".
 */
import type { CatalogAction } from "./types.js";
import { Zones, day, hour, isZone, momentIn, num, obj, ok, quote, text, type Brief, type Params, type Question, type Read } from "./question.js";

const NEW = "/emails/locations/{locationId}/campaigns/emails/{campaignId}/schedule";
const OLD = "/emails/public/v2/locations/{locationId}/campaigns/{campaignId}/schedule";
const RESUME = "/emails/locations/{locationId}/campaigns/emails/{campaignId}/resume";
/** The count at the yes comes on top of the 45 seconds for the send, and many clients stop at 60. */
const RECOUNT_MS = 10_000;
const TYPES = ["immediate", "scheduled", "smart_send", "batch", "rss"];

/** "2027-01-05 09:00 AM" on a clock in the zone of the call; null when it is not such a time. */
function sendAt(params: Params): number | null {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d{1,2}):(\d\d) ?([AP])M$/i.exec(text(obj(params.scheduleConfig).sendAt));
  if (!m) return null;
  const [, y, mo, d, h, min, half] = m;
  const [month, date, hours] = [Number(mo), Number(d), Number(h)];
  if (month < 1 || month > 12 || date < 1 || date > new Date(Date.UTC(Number(y), month, 0)).getUTCDate() || hours < 1 || hours > 12 || Number(min) > 59) return null;
  return momentIn(text(params.timeZone), Number(y), month, date, (hours % 12) + (half.toUpperCase() === "P" ? 12 : 0), Number(min));
}

function refuse(params: Params, now: number): string | null {
  const type = text(params.scheduleType), recipients = obj(params.recipients);
  if (!TYPES.includes(type)) return `scheduleType must be one of ${TYPES.join(", ")}.`;
  if (!isZone(text(params.timeZone))) return `timeZone must be the name of a time zone, for example "Europe/Berlin".`;
  if (!text(recipients.type)) return "recipients.type is missing, so the call does not say who gets this.";
  if (Array.isArray(recipients.smartListIds) && recipients.smartListIds.length > 1) return "recipients names more than one smart list, and GHL uses only the first. Send one campaign for each, or use custom_segment.";
  if (type === "immediate" || type === "rss") return null;
  const at = sendAt(params);
  if (at === null) return `scheduleConfig.sendAt must be a time such as "2027-01-05 09:00 AM", in the timeZone of the call.`;
  return at < now ? `scheduleConfig.sendAt is in the past: ${day(at, text(params.timeZone))}, ${hour(at, text(params.timeZone))} in ${text(params.timeZone)}.` : null;
}

async function count(params: Params, recipients: unknown, read: Read, timeoutMs?: number): Promise<number | string> {
  const a = await read("emails-v3__estimate-recipients", { ...obj(recipients), locationId: params.locationId }, timeoutMs);
  const n = obj(a.data).count;
  if (ok(a) && typeof n === "number" && Number.isInteger(n) && n >= 0) return n;
  return ok(a) ? "GHL's answer has no number" : text(a.data).replace(/\.$/, "") || `HTTP ${a.status}`;
}
const uncounted = (why: string): Brief => ({ refuse: `Nobody knows how many people get this: ${why}.` });
const NOBODY: Brief = { refuse: "Nobody is in this group now." };

function time(params: Params, zone: string | null): string {
  const type = text(params.scheduleType), own = text(params.timeZone), config = obj(params.scheduleConfig), rss = obj(params.rssConfig);
  if (type === "immediate") return "at once";
  if (type === "rss") return `for new entries of the feed ${quote(rss.rssFeedURL)}, ${text(rss.repeatAfter).replace("_", " ") || "again and again"} at ${text(rss.repeatAfterTime) || "a time that the call does not name"} in ${own}, until somebody stops it`;
  const at = sendAt(params)!, batch = obj(config.batch);
  const here = zone && zone !== own ? ` (${day(at, zone) === day(at, own) ? "" : `${day(at, zone)}, `}${hour(at, zone)} in ${zone}, the zone of this account)` : zone ? "" : " (the zone of this account could not be read)";
  const clock = `${day(at, own)} at ${hour(at, own)} in ${own}${here}`;
  return type === "batch" ? `in groups of ${text(String(batch.batchSize ?? "?"))} every ${String(batch.interval ?? "?")} ${text(batch.intervalUnit)}, from ${clock}` : `${type === "smart_send" ? "by smart send from" : "on"} ${clock}`;
}

function schedule(zones: Zones, old: boolean): Question {
  return {
    refuse,
    async ask(params, read) {
      const meta = obj(params.emailMeta), recipients = obj(params.recipients), everybody = recipients.type === "all";
      const [n, all, check, zone] = await Promise.all([
        count(params, recipients, read), everybody ? null : count(params, { type: "all" }, read),
        read("emails-v3__validate-email-campaign", { locationId: params.locationId, campaignId: params.campaignId, ...Object.fromEntries(["subject", "fromName", "fromEmail"].filter((k) => typeof meta[k] === "string").map((k) => [k, meta[k]])) }),
        zones.of(String(params.locationId), read),
      ]);
      if (typeof n === "string") return uncounted(n);
      if (n === 0) return NOBODY;
      const later = text(params.scheduleType) !== "immediate", resend = obj(obj(params.scheduleConfig).resend), ab = obj(params.abTestConfig);
      const faults = [...(Array.isArray(obj(check.data).errors) ? (obj(check.data).errors as unknown[]) : []), ...(Array.isArray(obj(check.data).warnings) ? (obj(check.data).warnings as unknown[]) : [])].map((f) => [text(obj(f).message), text(obj(f).detail)].filter(Boolean).join(" ")).filter(Boolean);
      return { count: n, says: [
        `Sends ${quote(meta.subject)} from ${quote(meta.fromName)}, ${text(meta.fromEmail) || "no address given"}, to at most ${num(n)}${typeof all === "number" ? ` of ${num(all)}` : ""} people, ${time(params, zone)}.`,
        "What has gone out cannot be called back.",
        everybody ? "That is everybody in this account." : n === all ? "That is everybody in this account: check that the group is the right one." : typeof all === "string" && "How many people the account has could not be read.",
        later && (recipients.freezeList === false ? "The list stays open: who matches it later gets the mail too." : "The list is frozen now: who matches it later does not get the mail."),
        resend.enabled === true && `A second mail goes to those who do not open the first, after ${String(resend.waitHours ?? "?")} hours.`,
        Object.keys(ab).length > 0 && `It is an A/B test with ${String(ab.variationCount ?? "?")} versions.`,
        faults.length ? `GHL's check of the content says: ${faults.slice(0, 5).join(" ")}${faults.length > 5 ? ` And ${faults.length - 5} more.` : ""}` : !ok(check) && "GHL's check of the content could not be read.",
        old && "This is GHL's older command. emails-v3__schedule-campaign does the same and takes a key, so that a repeat does not send twice.",
      ].filter(Boolean).join(" ") };
    },
    async again(params, read, now, shown) {
      const n = await count(params, params.recipients, read, RECOUNT_MS);
      if (typeof n === "string") return uncounted(n);
      const was = shown.refuse === undefined ? shown.count ?? 0 : 0;
      if (n === 0) return NOBODY;
      if (Math.abs(n - was) <= Math.max(5, was * 0.02)) return null;
      const next = await this.ask(params, read, now);
      return next.refuse === undefined ? { ...next, changed: true, says: `The number has changed since the question: it was ${num(was)}. ${next.says}` } : next;
    },
  };
}

const resume: Question = {
  async ask(params, read) {
    const { locationId, campaignId } = params;
    const c = await read("emails-v3__get-email-campaign", { locationId, campaignId });
    if (!ok(c)) return { says: "Sending to real people starts again. Which campaign this is could not be read, and the call does not say how many people still get it." };
    const { subject, name, fromName, fromEmail, status, sourceId } = obj(c.data);
    const s = text(sourceId) ? obj(obj((await read("emails-v3__get-campaign-stats", { locationId, source: "email-campaigns", sourceId })).data).stats) : {};
    return { says: [`Sending starts again: ${quote(subject)} from ${quote(fromName)}, ${text(fromEmail)} (campaign ${quote(name)}, status ${text(status) || "not known"}).`,
      typeof s.sent === "number" ? `${num(s.sent)} mails have gone out so far.` : "How many mails have gone out could not be read.", "GHL does not say how many people still get it. What has gone out cannot be called back."].join(" ") };
  },
};

export function campaignQuestions(zones: Zones): (action: CatalogAction) => Question | undefined {
  const by: Record<string, Question> = { [NEW]: schedule(zones, false), [OLD]: schedule(zones, true), [RESUME]: resume };
  return (action) => (action.method === "POST" ? by[action.path] : undefined);
}
