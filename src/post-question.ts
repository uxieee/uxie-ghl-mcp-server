/**
 * On which accounts, in which network, when: read before a social post goes out. The call holds only ids, and a post on the
 * wrong page is public before anybody sees it.
 */
import type { CatalogAction } from "./types.js";
import { shortTime } from "./form-head.js";
import { COUNT, FORM, IDS, NAME, TEXT, YES_NO, Zones, among, day, hour, num, obj, ok, oneOf, quote, text, wrong, type Brief, type NoNeed, type Params, type Question, type Read } from "./question.js";

const S = "/social-media-posting";
const STATUSES = ["draft", "scheduled", "in_review", "published"];
/** GHL's page: one post has one text for all its accounts, and it is cut to the strictest limit among their networks. */
const LIMIT: Record<string, number> = { facebook: 63_206, linkedin: 3_000, instagram: 2_200, tiktok: 2_200, google: 1_500, pinterest: 800, threads: 500, bluesky: 300 };
/** One word, such as a network or the kind of a page. Anything longer is somebody's text. */
const word = (v: unknown) => (/^[\w-]{1,24}$/.test(text(v)) ? text(v) : text(v) ? quote(v, 40) : "");
/** The fields in which GHL's page takes details for one network, with our word for it. */
const DETAILS: Record<string, string> = { facebookPostDetails: "facebook", instagramPostDetails: "instagram", linkedinPostDetails: "linkedin", gmbPostDetails: "google", tiktokPostDetails: "tiktok", pinterestPostDetails: "pinterest", youtubePostDetails: "youtube", communityPostDetails: "community" };
const QUEUE = { active: "active", paused: "paused", draft: "a draft" };
const ids = (all: string[]) => all.slice(0, 20).map((id) => quote(id)).join(", ") + (all.length > 20 ? ` and ${all.length - 20} more` : "");
/** The accounts that GHL has stored; none when it is not a plain list. The accounts of a call go through `IDS`. */
const stored = (v: unknown): string[] => (IDS.is(v) ? (v as string[]) : []);

/** A moment with its zone, as GHL writes them; null for a time that could be meant in any zone. */
function moment(v: unknown): number | null {
  if (typeof v !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(v)) return null;
  // Date.parse makes 2 March of 30 February.
  if (Number(v.slice(8, 10)) > new Date(Date.UTC(Number(v.slice(0, 4)), Number(v.slice(5, 7)), 0)).getUTCDate() || v.slice(11, 13) > "23") return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : ms;
}
const at = (ms: number, zone: string | null) => (zone ? `${day(ms, zone)} at ${hour(ms, zone)} in ${zone}, the zone of this account` : `${day(ms, "UTC")} at ${hour(ms, "UTC")} UTC (the zone of this account could not be read)`);

type Accounts = { said: string; short: string; names?: string[]; networks: string[] } | { refuse: string };
/** The accounts by name. When GHL does not give the list, the ids and the reason: the person can still know them. */
async function named(accountIds: string[], locationId: unknown, read: Read): Promise<Accounts> {
  const a = await read("social-planner-v3__get-account", { locationId });
  const rows = obj(obj(a.data).results).accounts;
  if (!ok(a) || !Array.isArray(rows)) return { said: `accounts whose names are not known (GHL did not give the list): ${ids(accountIds)}`, short: `${num(accountIds.length)} ${accountIds.length === 1 ? "account" : "accounts"}, names not known`, networks: [] };
  const known = new Map(rows.map((r) => [obj(r).id, obj(r)]));
  const strange = accountIds.filter((id) => !known.has(id));
  if (strange.length) return { refuse: `This sub-account has no social account with the id ${ids(strange)}. social-planner-v3__get-account lists them.` };
  const one = (id: string) => { const { platform, type, name, isExpired, active } = known.get(id)!; return `${[word(platform), word(type)].filter(Boolean).join(" ")} ${quote(name)}${isExpired === true ? " (its connection has expired)" : active === false ? " (it is not connected now)" : ""}`; };
  const names = accountIds.slice(0, 20).map(one), rest = accountIds.length - names.length;
  if (rest > 0) names.push(`${rest} more`);
  return { said: names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0], ...shortly(accountIds.map((id) => known.get(id)!)), networks: [...new Set(accountIds.map((id) => text(known.get(id)!.platform).toLowerCase()))] };
}

/** The networks first, then the accounts: `facebook, instagram, 2 accounts, 1 not connected: "Bella Bistro", "bella.bistro"`. */
function shortly(rows: Params[]): { short: string; names: string[] } {
  const networks = [...new Set(rows.map((r) => word(r.platform) || "a network without a name"))], broken = rows.filter((r) => r.isExpired === true || r.active === false).length;
  return { short: `${networks.length > 4 ? `${num(networks.length)} networks` : networks.join(", ")}, ${num(rows.length)} ${rows.length === 1 ? "account" : "accounts"}${broken ? `, ${num(broken)} not connected` : ""}`, names: rows.map((r) => text(r.name)).filter(Boolean) };
}

/** What a post says of itself, exactly: the fields that the question repeats. `at` is where the post stands in the call. */
function wrongPost(at: string, post: Params): string | null {
  const own = wrong(at, post, { postApprovalDetails: FORM }) ?? wrong(`${at}postApprovalDetails.`, obj(post.postApprovalDetails), { approvalStatus: among("pending", "approved", "rejected", "not_required"), approver: NAME });
  if (own) return own;
  return obj(post.postApprovalDetails).approvalStatus === "approved" ? `${at}postApprovalDetails says that the post is approved. Only a person approves a post, in HighLevel.` : null;
}

/** What the call sets about its approval, or nothing. */
function approval(post: Params): string {
  const { approvalStatus, approver } = obj(post.postApprovalDetails);
  return [approvalStatus !== undefined && `The call sets its approval to ${approvalStatus}.`, approver !== undefined && `The one who approves is user ${quote(approver)}.`].filter(Boolean).join(" ");
}

function refusePost(params: Params, now: number, edit: boolean): string | null {
  const { status, scheduleDate } = params;
  const first = wrongPost("", params) ?? wrong("", params, { status: among(...STATUSES) }, ["status"]);
  if (first) return first;
  if (status === "draft") return null;
  // A name that the caller made up is not repeated: it could be a sentence of its own.
  if (Object.keys(params).some((k) => /postdetails\W*$/i.test(k) && !Object.hasOwn(DETAILS, k))) return `The call has details for a network that GHL's page does not name. It names ${Object.keys(DETAILS).join(", ")}.`;
  const formats = Object.keys(DETAILS).filter((k) => params[k] !== undefined);
  const more = wrong("", params, { accountIds: IDS, summary: TEXT, type: among("post", "story", "reel"), followUpComment: TEXT, selectedBestTime: TEXT, ...Object.fromEntries(formats.map((k) => [k, FORM])) }, edit ? [] : ["accountIds"])
    ?? wrong("communityPostDetails.", obj(params.communityPostDetails), { notifyAllGroupMembers: YES_NO })
    ?? formats.map((k) => wrong(`${k}.`, obj(params[k]), { type: among("post", "story", "reel", "video", "short") })).find(Boolean);
  if (more) return more;
  if (status === "published") return scheduleDate === undefined ? null : "status is published, which goes out at once, and the call has a scheduleDate too. Leave scheduleDate out, or use the status scheduled.";
  const ms = moment(scheduleDate);
  if (ms === null) return `scheduleDate must be a time with its zone, such as "2027-01-05T08:00:00Z" or "2027-01-05T09:00:00+01:00", exactly.`;
  return ms < now ? `scheduleDate is in the past: ${day(ms, "UTC")}, ${hour(ms, "UTC")} UTC.` : null;
}

const post = (zones: Zones, edit: boolean): Question => ({
  refuse: (params, now) => refusePost(params, now, edit),
  async ask(params, read): Promise<Brief | NoNeed> {
    const { locationId, status, type } = params;
    if (status === "draft") {
      const now = obj(obj(obj((await read("social-planner-v3__get-post", { locationId, id: params.id })).data).results).post).status;
      return now === "draft" ? { noNeed: true } : { says: `Turns ${now === "scheduled" || now === "published" || now === "in_review" ? `a post with the status ${now}` : "the post"} into a draft: it does not go out until somebody schedules it.`, spoken: ["status"] };
    }
    let to = params.accountIds as string[] | undefined, said = params.summary as string | undefined;
    // What the call does not have stays as it is stored. What it has goes out, an empty text too.
    if (edit && (to === undefined || said === undefined)) {
      const old = obj(obj(obj((await read("social-planner-v3__get-post", { locationId, id: params.id })).data).results).post);
      if (to === undefined) { to = stored(old.accountIds); if (!to.length) return { says: "Changes a post. On which accounts it goes out could not be read, and the call does not say it. Look with social-planner-v3__get-post first." }; }
      if (said === undefined && typeof old.summary === "string") said = old.summary;
    }
    const [accounts, zone] = await Promise.all([named(to!, locationId, read), status === "published" ? null : zones.of(locationId as string, read)]);
    if ("refuse" in accounts) return accounts;
    const when = status === "published" ? "at once" : `on ${at(moment(params.scheduleDate)!, zone)}`;
    const strictest = accounts.networks.map((n) => LIMIT[n]).filter(Boolean).sort((a, b) => a - b)[0];
    const what = `the ${type ?? "post"} ${said ? quote(said) : said === "" ? "with an empty text" : "without a text in the call"}`;
    const formats = Object.keys(DETAILS).filter((k) => obj(params[k]).type !== undefined && obj(params[k]).type !== type).map((k) => `${DETAILS[k]} as ${obj(params[k]).type}`);
    return { spoken: ["status", "accountIds", "summary", "scheduleDate", "type", "followUpComment", "selectedBestTime", "postApprovalDetails.approvalStatus", "postApprovalDetails.approver", "communityPostDetails.notifyAllGroupMembers", ...Object.keys(DETAILS).map((k) => `${k}.type`)], head: { covers: ["status", "accountIds", "scheduleDate", "communityPostDetails.notifyAllGroupMembers", edit ? "id" : "type"], what: status === "in_review" ? `Asks for approval of a ${type ?? "post"}.` : edit ? "Changes a post, which then goes out." : `Publishes a ${type ?? "post"}.`, who: `${obj(params.communityPostDetails).notifyAllGroupMembers === true ? "every member of the group, " : ""}${accounts.short}`, names: accounts.names, when: status === "published" ? "at once" : shortTime(moment(params.scheduleDate)!, zone ?? "UTC") }, ...(params.summary === undefined && said && { stored: said }), says: [
      status === "in_review" ? `Asks for approval of ${what} for ${accounts.said}, planned ${when}.` : `Publishes ${what} on ${accounts.said}, ${when}.`,
      approval(params) || (status === "in_review" && "The call does not say who approves."),
      edit && "It changes a post that exists.",
      formats.length > 0 && `The call sets another kind for single networks: ${formats.join(", ")}.`,
      strictest !== undefined && !!said && said.length > strictest && `The text has ${num(said.length)} characters. GHL cuts it to ${num(strictest)} on all these accounts, the limit of ${accounts.networks.find((n) => LIMIT[n] === strictest)}.`,
      params.followUpComment !== undefined && `The comment ${quote(params.followUpComment)} follows.`,
      params.selectedBestTime !== undefined && `The call also names a best time: ${quote(params.selectedBestTime)}.`,
      obj(params.communityPostDetails).notifyAllGroupMembers === true && "Every member of the group gets a notification.",
    ].filter(Boolean).join(" ") };
  },
});

const accountsOfImport: Question = {
  refuse: (params) => wrong("", params, { accountIds: IDS, fileName: NAME, rowsCount: COUNT }, ["accountIds", "fileName", "rowsCount"]),
  async ask(params, read) {
    const accounts = await named(params.accountIds as string[], params.locationId, read);
    if ("refuse" in accounts) return accounts;
    return { spoken: ["accountIds", "fileName", "rowsCount"], says: `Chooses where every post of the import ${quote(params.fileName)} goes out: ${accounts.said}. The call names ${num(params.rowsCount as number)} rows.` };
  },
};

const finishImport: Question = {
  async ask(params, read) {
    const { locationId, id } = params;
    const results = obj(obj((await read("social-planner-v3__get-csv-post", { locationId, id })).data).results), csv = obj(results.csv);
    const n = typeof results.count === "number" ? results.count : csv.count, to = stored(csv.accountIds);
    if (typeof n !== "number") return { says: "Schedules every post of an import for publishing. How many they are and where they go could not be read. Look with social-planner-v3__get-csv-post first." };
    const accounts = to.length ? await named(to, locationId, read) : { said: "accounts that GHL does not name" };
    return { says: `Schedules all ${num(n)} posts of the import ${quote(csv.fileName)} for publishing on ${"refuse" in accounts ? `accounts that this sub-account does not list (${ids(to)})` : accounts.said}.` };
  },
};

const queueItem = (edit: boolean): Question => ({
  refuse(params) {
    const payload = obj(params.modifiedPostPayload), at = "modifiedPostPayload.";
    return wrong("", params, { modifiedPostPayload: FORM, sessionId: NAME, variations: { what: "a list of versions, each with its text in `content`", is: (v) => Array.isArray(v) && v.length > 0 && v.every((x) => TEXT.is(obj(x).content)) } }) ?? wrongPost(at, payload) ?? wrong(at, payload, { accountIds: IDS, summary: TEXT });
  },
  async ask(params, read) {
    const { accountIds, summary } = obj(params.modifiedPostPayload), { directToQueue, sessionId, variations } = params;
    const accounts = accountIds === undefined ? { said: "accounts that the call does not name" } : await named(accountIds as string[], params.locationId, read);
    if ("refuse" in accounts) return accounts;
    // Whatever stands in directToQueue, only `false` is known to keep the post out of the live queue.
    const live = (directToQueue !== undefined && directToQueue !== false) || (edit && sessionId === undefined);
    return { spoken: ["directToQueue", "sessionId", "variations", ...["accountIds", "summary", "postApprovalDetails.approvalStatus", "postApprovalDetails.approver"].map((k) => `modifiedPostPayload.${k}`)], says: [`${edit ? "Changes" : "Adds"} ${summary === undefined ? "a post, without a text in the call," : `the post ${quote(summary)}`} in a queue, for ${accounts.said}.`,
      approval(obj(params.modifiedPostPayload)),
      variations !== undefined && `Other versions of the text in the call: ${(variations as unknown[]).map((v) => quote(obj(v).content, 60)).join(", ")}.`,
      live ? "It is in the live queue at once, and an active queue publishes it by itself." : sessionId !== undefined ? `It waits in the edit session ${quote(sessionId)} until that is saved.` : "The call names no edit session and no directToQueue, so it is not known whether the post is live at once."].filter(Boolean).join(" ") };
  },
});

/** GHL's help: an active queue publishes by itself, and at its end it begins again. */
const queue = (zones: Zones, save: boolean): Question => ({
  refuse: (params) => (save ? wrong("", params, { sessionId: NAME, keepInDraft: YES_NO }, ["sessionId"]) : wrong("", params, { status: among("active", "paused", "deleted") })),
  async ask(params, read) {
    const { queueId, locationId, sessionId } = params, status = save ? (params.keepInDraft === true ? "draft" : "active") : params.status;
    const newTimes = !save && (params.timeSlots !== undefined || params.skipDateTime !== undefined), newRules = !save && (params.enableFuturePosts !== undefined || params.prioritizeNewContent !== undefined);
    const [a, slots, zone] = await Promise.all([read("social-planner-v3__fetchQueueById", { queueId, locationId }),
      status === "active" ? read("social-planner-v3__fetchSlots", { queueId, locationId, ...(save && { sessionId }) }) : null, status === "active" ? zones.of(locationId as string, read) : null]);
    const q = obj(obj(obj(a.data).results).queue), name = text(obj(q.category).name);
    const which = !ok(a) ? "a queue that could not be read" : `the queue ${name ? quote(obj(q.category).name) : quote(queueId)} (${typeof q.totalPosts === "number" ? `${num(q.totalPosts)} posts` : "number of posts not known"}, now ${oneOf(q.status, QUEUE, "in an unknown state")})`;
    const rows = obj(obj(slots?.data).results).slots;
    const next = Array.isArray(rows) ? rows.map(obj).filter((r) => r.isSkipped !== true).map((r) => moment(r.scheduledDateTime)).filter((ms): ms is number => ms !== null).sort((x, y) => x - y)[0] : undefined;
    const runs = `${newTimes ? "When the next one goes out is not known, because the times change." : next === undefined ? "When the next one goes out could not be read." : `The next one goes out on ${at(next, zone)}.`} An active queue publishes by itself, and at its end it begins again.`;
    if (status === "draft") return { spoken: ["keepInDraft"], says: `Puts your changes into ${which} and keeps it as a draft.` };
    if (save) return { spoken: ["keepInDraft"], says: `Puts your changes into ${which}. A draft queue starts to publish with this. ${runs}` };
    const changes = [newTimes && "times", newRules && "rules"].filter(Boolean).join(" and "), also = changes ? ` The call also changes its ${changes}.` : "";
    if (status === "active") return { spoken: ["status"], says: `Starts ${which}. ${runs}${also}` };
    return { spoken: ["status"], says: status === "paused" ? `Stops ${which} until somebody starts it again.${also}` : status === "deleted" ? `Deletes ${which}.` : `Changes the ${changes || "settings"} of ${which}.` };
  },
});

export function postQuestions(zones: Zones): (action: CatalogAction) => Question | undefined {
  const by: Record<string, Question> = {
    [`POST ${S}/{locationId}/posts`]: post(zones, false), [`PUT ${S}/{locationId}/posts/{id}`]: post(zones, true),
    [`POST ${S}/{locationId}/set-accounts`]: accountsOfImport, [`PATCH ${S}/{locationId}/csv/{id}`]: finishImport,
    [`POST ${S}/category/queues/{queueId}/create/item`]: queueItem(false), [`PUT ${S}/category/queues/{queueId}/items/{itemId}`]: queueItem(true),
    [`PUT ${S}/category/queues/{queueId}`]: queue(zones, false), [`POST ${S}/category/queues/{queueId}/edit/save`]: queue(zones, true),
  };
  return (action) => by[`${action.method} ${action.path}`];
}
