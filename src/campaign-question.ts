/**
 * How many people, from whom, when: read before an email campaign is scheduled. Without a number nothing is sent.
 * GHL's page asks for the same: "call Estimate Recipients and confirm that count with the user".
 */
import type { CatalogAction } from "./types.js";
import { city, shortTime } from "./form-head.js";
import { COUNT, FORM, NAME, TEXT, YES_NO, ZONE, Zones, among, day, hour, like, listOf, momentIn, num, obj, ok, oneOf, quote, text, wrong, type Brief, type Head, type Params, type Question, type Read } from "./question.js";

const NEW = "/emails/locations/{locationId}/campaigns/emails/{campaignId}/schedule";
const OLD = "/emails/public/v2/locations/{locationId}/campaigns/{campaignId}/schedule";
const RESUME = "/emails/locations/{locationId}/campaigns/emails/{campaignId}/resume";
/** The count at the yes comes on top of the 45 seconds for the send, and many clients stop at 60. */
const RECOUNT_MS = 10_000;
const TYPES = ["immediate", "scheduled", "smart_send", "batch", "rss"];
const KINDS = ["contact", "tag", "segment", "smart_list", "custom_segment", "all"];
const RHYTHM = { every_day: "every day", every_week: "every week", every_month: "every month" };
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const STATUS = Object.fromEntries(["sent", "failed", "archived", "draft", "processing", "scheduled", "cancelled", "paused"].map((s) => [s, s]));
const CLOCK = like(/^(0[1-9]|1[0-2]):[0-5]\d [AP]M$/, `a time such as "09:00 AM"`);
/** So much of what GHL's check of the content says; the whole of it is one read away. */
const FAULTS_MOST = 400;

/** "2027-01-05 09:00 AM", as GHL's page writes it, on a clock in the zone of the call; null when it is not such a time. */
function sendAt(params: Params): number | null {
  const v = obj(params.scheduleConfig).sendAt, m = typeof v === "string" ? /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d) ([AP])M$/.exec(v) : null;
  if (!m) return null;
  const [year, month, date, hours, minutes] = m.slice(1, 6).map(Number);
  if (month < 1 || month > 12 || date < 1 || date > new Date(Date.UTC(year, month, 0)).getUTCDate() || hours < 1 || hours > 12 || minutes > 59) return null;
  return momentIn(params.timeZone as string, year, month, date, (hours % 12) + (m[6] === "P" ? 12 : 0), minutes);
}

/** Every field that the question speaks of is what GHL's page says, exactly; and nothing that GHL is known not to do. */
function refuse(params: Params, now: number): string | null {
  const type = params.scheduleType, own = params.timeZone as string;
  const top = wrong("", params, { scheduleType: among(...TYPES), timeZone: ZONE, emailMeta: FORM, recipients: FORM, abTestConfig: FORM, rssConfig: FORM, sendDays: listOf(...DAYS) }, ["scheduleType", "timeZone", "emailMeta", "recipients", ...(type === "rss" ? ["rssConfig"] : [])])
    ?? wrong("emailMeta.", obj(params.emailMeta), { subject: TEXT, fromName: TEXT, fromEmail: NAME }, ["subject", "fromName", "fromEmail"])
    ?? wrong("recipients.", obj(params.recipients), { type: among(...KINDS), freezeList: YES_NO }, ["type"]);
  if (top) return top;
  const recipients = obj(params.recipients), config = obj(params.scheduleConfig), ab = obj(params.abTestConfig);
  if (recipients.type === "smart_list" && Array.isArray(recipients.smartListIds) && recipients.smartListIds.length > 1) return "recipients names more than one smart list, and GHL uses only the first. Send one campaign for each, or use custom_segment.";
  if (params.abTestConfig !== undefined) {
    if (type === "batch") return "scheduleType is batch and there is an A/B test, but GHL does not send a test in groups: all would go out at once. Use scheduled for the test, or leave out abTestConfig.";
    if (type === "rss") return "scheduleType is rss and there is an A/B test. GHL refuses that.";
    const versions = Array.isArray(ab.variations) ? ab.variations : [];
    const test = wrong("abTestConfig.", ab, { testType: among("emailContent", "subjectLine"), variationCount: COUNT }, ["testType", "variationCount"]);
    if (test) return test;
    if (versions.length !== ab.variationCount) return "abTestConfig.variationCount must be the number of entries in abTestConfig.variations, exactly.";
    const subject = ab.testType === "subjectLine" && versions.map((v, i) => wrong(`abTestConfig.variations[${i}].`, obj(v), { subject: TEXT }, ["subject"])).find(Boolean);
    if (subject) return subject;
  }
  if (type === "rss" && config.batch !== undefined) return "scheduleConfig.batch asks for groups, but GHL does not use scheduleConfig for a feed: all would go out at once. Leave it out.";
  if (type === "rss") {
    const rss = obj(params.rssConfig);
    return wrong("rssConfig.", rss, { rssFeedURL: NAME, repeatAfter: among(...Object.keys(RHYTHM)), repeatAfterTime: CLOCK, startAtDay: among(...WEEKDAYS), startAtMonthDay: like(/^([1-9]|[12]\d|3[01])$/, `a day of the month such as "15"`), firstExecutionDate: NAME }, ["rssFeedURL", "repeatAfter", "repeatAfterTime", ...(rss.repeatAfter === "every_week" ? ["startAtDay"] : rss.repeatAfter === "every_month" ? ["startAtMonthDay"] : [])]);
  }
  if (type !== "batch" && config.batch !== undefined) return `scheduleConfig.batch asks for groups, but GHL uses it only with scheduleType batch. With ${type} all would go out at once. Use batch, or leave scheduleConfig.batch out.`;
  if (params.scheduleConfig !== undefined && (typeof params.scheduleConfig !== "object" || !params.scheduleConfig || Array.isArray(params.scheduleConfig))) return "scheduleConfig must be an object with fields, exactly.";
  const more = wrong("scheduleConfig.", config, { resend: FORM, ...(type === "batch" && { batch: FORM }) }, type === "batch" ? ["batch"] : [])
    ?? wrong("scheduleConfig.resend.", obj(config.resend), { enabled: YES_NO, ...(obj(config.resend).enabled === true && { waitHours: COUNT, subject: TEXT }) }, obj(config.resend).enabled === true ? ["waitHours"] : config.resend ? ["enabled"] : [])
    ?? (type === "batch" ? wrong("scheduleConfig.batch.", obj(config.batch), { batchSize: COUNT, interval: COUNT, intervalUnit: among("minutes", "hours", "days"), windowStart: CLOCK, windowEnd: CLOCK, skipDays: listOf(...DAYS) }, ["batchSize", "interval", "intervalUnit"]) : null);
  if (more || type === "immediate") return more;
  const at = sendAt(params);
  if (at === null) return `scheduleConfig.sendAt must be a time such as "2027-01-05 09:00 AM", exactly, in the timeZone of the call.`;
  return at < now ? `scheduleConfig.sendAt is in the past: ${day(at, own)}, ${hour(at, own)} in ${own}.` : null;
}

async function count(params: Params, recipients: unknown, read: Read, timeoutMs?: number): Promise<number | string> {
  const a = await read("emails-v3__estimate-recipients", { ...obj(recipients), locationId: params.locationId }, timeoutMs);
  const n = obj(a.data).count;
  if (ok(a) && typeof n === "number" && Number.isInteger(n) && n >= 0) return n;
  return ok(a) ? "GHL's answer has no number" : a.status === 0 ? text(a.data).replace(/\.$/, "") : `GHL answered ${quote(a.data, 300)}`;
}
const uncounted = (why: string): Brief => ({ refuse: `Nobody knows how many people get this: ${why}.` });
const NOBODY: Brief = { refuse: "Nobody is in this group now." };

/** What the sentence says of the call. */
const SPOKEN = ["scheduleType", "timeZone", "sendDays", "recipients", "emailMeta.subject", "emailMeta.fromName", "emailMeta.fromEmail", "emailMeta.replyToAddress", "scheduleConfig.sendAt", "scheduleConfig.batch", "scheduleConfig.resend", "abTestConfig.testType", "abTestConfig.variationCount", "abTestConfig.variations", "abTestConfig.testSize",
  ...["rssFeedURL", "repeatAfter", "repeatAfterTime", "startAtDay", "startAtMonthDay", "firstExecutionDate"].map((k) => `rssConfig.${k}`)];
/** Who is in the group, by the ids that the call gives: the number alone does not show that it is the wrong list. */
function group(recipients: Params): string {
  const { type } = recipients, ids = { contact: "contactIds", tag: "tagIds", segment: "segment", smart_list: "smartListIds", custom_segment: "conditions", all: "" }[type as string] ?? "", v = recipients[ids];
  if (!ids) return "";
  const said = Array.isArray(v) && v.every((x) => typeof x === "string") ? `${v.slice(0, 10).map((x) => quote(x, 60)).join(", ")}${v.length > 10 ? ` and ${num(v.length - 10)} more` : ""}` : typeof v === "string" ? quote(v, 60) : v === undefined ? "nothing" : quote(JSON.stringify(v), 300);
  return `The group is of the kind ${String(type)}, with ${ids} ${said}.`;
}

/** After `refuse`, so each value is what its rule says. */
function time(params: Params, zone: string | null): string {
  const type = params.scheduleType, own = params.timeZone as string, config = obj(params.scheduleConfig), rss = obj(params.rssConfig);
  const only = params.sendDays && (type === "batch" || type === "rss") ? `, only on ${(params.sendDays as string[]).join(", ")}` : "";
  if (type === "immediate") return "at once";
  if (type === "rss") return `for new entries of the feed ${quote(rss.rssFeedURL)}, ${RHYTHM[rss.repeatAfter as keyof typeof RHYTHM]}${rss.startAtDay ? ` from a ${rss.startAtDay}` : ""}${rss.startAtMonthDay ? ` from day ${rss.startAtMonthDay}` : ""} at ${rss.repeatAfterTime} in ${own}${only}${rss.firstExecutionDate ? `, the first time ${quote(rss.firstExecutionDate)}` : ""}, until somebody stops it`;
  const at = sendAt(params)!, batch = obj(config.batch);
  const here = zone && zone !== own ? ` (${day(at, zone) === day(at, own) ? "" : `${day(at, zone)}, `}${hour(at, zone)} in ${zone}, the zone of this account)` : zone ? "" : " (the zone of this account could not be read)";
  const clock = `${day(at, own)} at ${hour(at, own)} in ${own}${here}`;
  return type === "batch" ? `in groups of ${num(batch.batchSize as number)} every ${num(batch.interval as number)} ${batch.intervalUnit}${batch.windowStart ? `, not before ${batch.windowStart}` : ""}${batch.windowEnd ? `, not after ${batch.windowEnd}` : ""}${batch.skipDays ? `, not on ${(batch.skipDays as string[]).join(", ")}` : ""}${only}, from ${clock}` : `${type === "smart_send" ? "by smart send from" : "on"} ${clock}`;
}

/** The same in few words, for the first lines of the form. */
function shortly(params: Params, zone: string | null, n: number, all: number | string | null): Head {
  const type = params.scheduleType, own = params.timeZone as string, meta = obj(params.emailMeta), recipients = obj(params.recipients), at = sendAt(params);
  const ids = Object.entries(recipients).filter(([k]) => k !== "type" && k !== "freezeList").flatMap(([, v]) => (Array.isArray(v) ? v : [v])).filter((v): v is string => typeof v === "string");
  const when = type === "immediate" ? "at once" : type === "rss" ? "for each new entry of a feed, until it is stopped" : `${type === "batch" ? "in groups, from " : type === "smart_send" ? "from " : ""}${shortTime(at!, own)}${zone && zone !== own ? ` (${hour(at!, zone)} ${city(zone)})` : ""}`;
  const config = obj(params.scheduleConfig), resend = obj(config.resend), again = type !== "rss" && resend.enabled === true, ab = obj(params.abTestConfig), batch = obj(config.batch);
  const facts = [again && { text: `Second mail after ${num(resend.waitHours as number)} hours if not opened`, at: ["enabled", "waitHours"].map((k) => `scheduleConfig.resend.${k}`) }, type === "batch" && { text: `Groups of ${num(batch.batchSize as number)} every ${num(batch.interval as number)} ${batch.intervalUnit}`, at: ["batchSize", "interval", "intervalUnit"].map((k) => `scheduleConfig.batch.${k}`) },
    params.abTestConfig !== undefined && { text: `A/B test, ${num(ab.variationCount as number)} versions`, at: ["abTestConfig.variationCount"] }].filter((x) => x !== false);
  return { what: "Sends the email campaign", subject: meta.subject as string, when, facts, covers: ["emailMeta.subject", "emailMeta.fromName", "emailMeta.fromEmail", "scheduleType", "timeZone", "scheduleConfig.sendAt", "recipients.type", ...["contactIds", "tagIds", "segment", "smartListIds"].map((k) => `recipients.${k}`), "campaignId"], text: `From ${quote(meta.fromName, 20)}, ${quote(meta.fromEmail, 30)}.`,
    who: `at most ${num(n)}${typeof all === "number" ? ` of ${num(all)}` : ""} people (${recipients.type === "all" ? "everybody" : `${String(recipients.type).replace("_", " ")}${ids.length === 1 ? ` ${quote(ids[0], 24)}` : ids.length ? `, ${num(ids.length)} ids` : ""}`})` };
}

function schedule(zones: Zones, old: boolean): Question {
  const ask = async (params: Params, read: Read): Promise<Brief> => {
      const meta = obj(params.emailMeta), recipients = obj(params.recipients), everybody = recipients.type === "all";
      const [n, all, check, zone] = await Promise.all([
        count(params, recipients, read), everybody ? null : count(params, { type: "all" }, read),
        read("emails-v3__validate-email-campaign", { locationId: params.locationId, campaignId: params.campaignId, subject: meta.subject, fromName: meta.fromName, fromEmail: meta.fromEmail }),
        zones.of(params.locationId as string, read),
      ]);
      if (typeof n === "string") return uncounted(n);
      if (n === 0) return NOBODY;
      const type = params.scheduleType, resend = type === "rss" ? {} : obj(obj(params.scheduleConfig).resend), ab = obj(params.abTestConfig);
      const faults = ["errors", "warnings"].flatMap((k) => { const v = obj(check.data)[k]; return Array.isArray(v) ? v : []; }).map((f) => [text(obj(f).message), text(obj(f).detail)].filter(Boolean).join(" ")).filter(Boolean);
      const subjects = ab.testType === "subjectLine" ? (ab.variations as unknown[]).map((v) => quote(obj(v).subject, 80)) : [];
      return { count: n, spoken: SPOKEN, head: shortly(params, zone, n, all), says: [
        `Sends ${quote(meta.subject)} from ${quote(meta.fromName)}, ${quote(meta.fromEmail)}, to at most ${num(n)}${typeof all === "number" ? ` of ${num(all)}` : ""} people, ${time(params, zone)}.`,
        group(recipients), meta.replyToAddress !== undefined && `Answers go to ${quote(meta.replyToAddress)}.`,
        "What has gone out cannot be called back.",
        everybody ? "That is everybody in this account." : n === all ? "That is everybody in this account: check that the group is the right one." : typeof all === "string" && "How many people the account has could not be read.",
        type !== "immediate" && (recipients.freezeList === false ? "The list stays open: who matches it later gets the mail too." : "The list is frozen now: who matches it later does not get the mail."),
        resend.enabled === true && `A second mail goes to those who do not open the first, after ${num(resend.waitHours as number)} hours${resend.subject === undefined ? "" : `, with the subject ${quote(resend.subject)}`}.`,
        params.abTestConfig !== undefined && `It is an A/B test with ${num(ab.variationCount as number)} versions${typeof ab.testSize === "number" ? `, sent first to ${num(ab.testSize)} percent of the group` : ""}${subjects.length ? `, with the subjects ${subjects.join(", ")}` : " of the content"}.`,
        faults.length ? `GHL's check of the content found ${faults.length === 1 ? "1 point" : `${faults.length} points`}: ${quote(faults.join(" / "), FAULTS_MOST)}.` : !ok(check) && "GHL's check of the content could not be read.",
        old && "This is GHL's older command. emails-v3__schedule-campaign does the same and takes a key, so that a repeat does not send twice.",
      ].filter(Boolean).join(" ") };
  };
  return {
    refuse, ask,
    async again(params, read, _now, shown) {
      const n = await count(params, params.recipients, read, RECOUNT_MS);
      if (typeof n === "string") return uncounted(n);
      const was = shown.refuse === undefined ? shown.count ?? 0 : 0;
      if (n === 0) return NOBODY;
      // More people than the person said yes to: 2 percent, rounded down, so on a list of 40 one more asks again. Fewer do not.
      if (n - was <= Math.floor(was * 0.02)) return n === was ? null : { remark: `At the send ${num(n)} people were in the group; the question said ${num(was)}.` };
      const next = await ask(params, read);
      return next.refuse === undefined ? { ...next, head: { ...next.head, who: `now ${num(n)} people, no longer ${num(was)}` }, changed: true, says: `The number has changed since the question: it was ${num(was)}. ${next.says}` } : next;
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
    return { says: [`Sending starts again: ${quote(subject)} from ${quote(fromName)}, ${quote(fromEmail)} (campaign ${quote(name)}, status ${oneOf(status, STATUS, "not known")}).`,
      typeof s.sent === "number" ? `${num(s.sent)} mails have gone out so far.` : "How many mails have gone out could not be read.", "GHL does not say how many people still get it. What has gone out cannot be called back."].join(" ") };
  },
};

export function campaignQuestions(zones: Zones): (action: CatalogAction) => Question | undefined {
  const by: Record<string, Question> = { [NEW]: schedule(zones, false), [OLD]: schedule(zones, true), [RESUME]: resume };
  return (action) => (action.method === "POST" ? by[action.path] : undefined);
}
