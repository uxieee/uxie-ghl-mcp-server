/**
 * On which accounts, in which network, when: read before a social post goes out. The call holds only ids, and a post on the
 * wrong page is public before anybody sees it.
 */
import type { CatalogAction } from "./types.js";
import { Zones, day, figure, hour, num, obj, ok, oneOf, quote, text, type Brief, type Params, type Question, type Read } from "./question.js";

const S = "/social-media-posting";
const STATUSES = ["draft", "scheduled", "in_review", "published"];
/** GHL's page: one post has one text for all its accounts, and it is cut to the strictest limit among their networks. */
const LIMIT: Record<string, number> = { facebook: 63_206, linkedin: 3_000, instagram: 2_200, tiktok: 2_200, google: 1_500, pinterest: 800, threads: 500, bluesky: 300 };
/** One word, such as a network or the kind of a page. Anything longer is somebody's text. */
const word = (v: unknown) => (/^[\w-]{1,24}$/.test(text(v)) ? text(v) : text(v) ? quote(v, 40) : "");
const QUEUE = { active: "active", paused: "paused", draft: "a draft" };
const ids = (all: string[]) => all.slice(0, 20).map((id) => quote(id)).join(", ") + (all.length > 20 ? ` and ${all.length - 20} more` : "");
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);

/** A moment with its zone, as GHL writes them; null for a time that could be meant in any zone. */
function moment(v: unknown): number | null {
  const t = text(v);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/i.test(t)) return null;
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? null : ms;
}
const at = (ms: number, zone: string | null) => (zone ? `${day(ms, zone)} at ${hour(ms, zone)} in ${zone}, the zone of this account` : `${day(ms, "UTC")} at ${hour(ms, "UTC")} UTC (the zone of this account could not be read)`);

type Accounts = { said: string; networks: string[] } | { refuse: string };
/** The accounts by name. When GHL does not give the list, the ids and the reason: the person can still know them. */
async function named(accountIds: string[], locationId: unknown, read: Read): Promise<Accounts> {
  const a = await read("social-planner-v3__get-account", { locationId });
  const rows = obj(obj(a.data).results).accounts;
  if (!ok(a) || !Array.isArray(rows)) return { said: `accounts whose names are not known (GHL did not give the list): ${ids(accountIds)}`, networks: [] };
  const known = new Map(rows.map((r) => [text(obj(r).id), obj(r)]));
  const strange = accountIds.filter((id) => !known.has(id));
  if (strange.length) return { refuse: `This sub-account has no social account with the id ${ids(strange)}. social-planner-v3__get-account lists them.` };
  const one = (id: string) => { const { platform, type, name, isExpired, active } = known.get(id)!; return `${[word(platform), word(type)].filter(Boolean).join(" ")} ${quote(name)}${isExpired === true ? " (its connection has expired)" : active === false ? " (it is not connected now)" : ""}`; };
  const names = accountIds.slice(0, 20).map(one), rest = accountIds.length - names.length;
  if (rest > 0) names.push(`${rest} more`);
  return { said: names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0], networks: [...new Set(accountIds.map((id) => text(known.get(id)!.platform).toLowerCase()))] };
}

const approves = (params: Params) => (obj(params.postApprovalDetails).approvalStatus === "approved" ? "postApprovalDetails says that the post is approved. Only a person approves a post, in HighLevel." : null);

function refusePost(params: Params, now: number): string | null {
  const status = text(params.status), approved = approves(params);
  if (approved) return approved;
  if (!STATUSES.includes(status)) return `status must be one of ${STATUSES.join(", ")}: GHL does not say what happens without it.`;
  if (status !== "scheduled" && status !== "in_review") return null;
  const ms = moment(params.scheduleDate);
  if (ms === null) return `scheduleDate must be a time with its zone, such as "2027-01-05T08:00:00Z" or "2027-01-05T09:00:00+01:00".`;
  return ms < now ? `scheduleDate is in the past: ${day(ms, "UTC")}, ${hour(ms, "UTC")} UTC.` : null;
}

const post = (zones: Zones, edit: boolean): Question => ({
  refuse: refusePost,
  async ask(params, read): Promise<Brief> {
    const { locationId, status } = params;
    if (status === "draft") return { says: "Turns the post into a draft: it does not go out until somebody schedules it." };
    let to = list(params.accountIds), said = text(params.summary);
    if (edit && (!to.length || !said)) {
      const old = obj(obj(obj((await read("social-planner-v3__get-post", { locationId, id: params.id })).data).results).post);
      to = to.length ? to : list(old.accountIds); said = said || text(old.summary);
      if (!to.length) return { says: "Changes a post. On which accounts it goes out could not be read, and the call does not say it. Look with social-planner-v3__get-post first." };
    }
    if (!to.length) return { refuse: "accountIds is missing, so the call does not say where the post goes." };
    const [accounts, zone] = await Promise.all([named(to, locationId, read), status === "published" ? null : zones.of(String(locationId), read)]);
    if ("refuse" in accounts) return accounts;
    const when = status === "published" ? "at once" : `on ${at(moment(params.scheduleDate)!, zone)}`;
    const strictest = accounts.networks.map((n) => LIMIT[n]).filter(Boolean).sort((a, b) => a - b)[0];
    const what = `${text(params.type) && params.type !== "post" ? `the ${oneOf(params.type, { story: "story", reel: "reel" }, "post")}` : "the post"} ${said ? quote(said) : "without a text"}`;
    return { says: [
      status === "in_review" ? `Asks ${text(obj(params.postApprovalDetails).approver) ? `user ${quote(obj(params.postApprovalDetails).approver)}` : "nobody that the call names"} to approve ${what} for ${accounts.said}, planned ${when}.` : `Publishes ${what} on ${accounts.said}, ${when}.`,
      edit && "It changes a post that exists.",
      strictest !== undefined && said.length > strictest && `The text has ${num(said.length)} characters. GHL cuts it to ${num(strictest)} on all these accounts, the limit of ${accounts.networks.find((n) => LIMIT[n] === strictest)}.`,
      text(params.followUpComment) && `The comment ${quote(params.followUpComment)} follows.`,
      obj(params.communityPostDetails).notifyAllGroupMembers === true && "Every member of the group gets a notification.",
    ].filter(Boolean).join(" ") };
  },
});

const accountsOfImport: Question = {
  async ask(params, read) {
    const to = list(params.accountIds);
    if (!to.length) return { refuse: "accountIds is missing, so the call does not say where the posts go." };
    const accounts = await named(to, params.locationId, read);
    if ("refuse" in accounts) return accounts;
    return { says: `Chooses where every post of the import ${quote(params.fileName)} goes out: ${accounts.said}. The call names ${figure(params.rowsCount)} rows.` };
  },
};

const finishImport: Question = {
  async ask(params, read) {
    const { locationId, id } = params;
    const results = obj(obj((await read("social-planner-v3__get-csv-post", { locationId, id })).data).results), csv = obj(results.csv);
    const n = typeof results.count === "number" ? results.count : csv.count, to = list(csv.accountIds);
    if (typeof n !== "number") return { says: "Schedules every post of an import for publishing. How many they are and where they go could not be read. Look with social-planner-v3__get-csv-post first." };
    const accounts = to.length ? await named(to, locationId, read) : { said: "accounts that GHL does not name" };
    return { says: `Schedules all ${num(n)} posts of the import ${quote(csv.fileName)} for publishing on ${"refuse" in accounts ? `accounts that this sub-account does not list (${ids(to)})` : accounts.said}.` };
  },
};

const queueItem = (edit: boolean): Question => ({
  refuse: (params) => approves(obj(params.modifiedPostPayload)),
  async ask(params, read) {
    const payload = obj(params.modifiedPostPayload), to = list(payload.accountIds), what = text(payload.summary) ? quote(payload.summary) : "a post";
    const accounts = to.length ? await named(to, params.locationId, read) : { said: "accounts that the call does not name" };
    if ("refuse" in accounts) return accounts;
    const live = text(params.sessionId) ? "It waits in the edit session until that is saved." : params.directToQueue === true || edit ? "It is in the live queue at once, and an active queue publishes it by itself." : "";
    return { says: `${edit ? "Changes" : "Adds"} ${what} in a queue, for ${accounts.said}. ${live}`.trim() };
  },
});

/** GHL's help: an active queue publishes by itself, and at its end it begins again. */
const queue = (zones: Zones, save: boolean): Question => ({
  async ask(params, read) {
    const { queueId, locationId, sessionId } = params, status = save ? "active" : text(params.status);
    const [a, slots, zone] = await Promise.all([read("social-planner-v3__fetchQueueById", { queueId, locationId }),
      status === "active" ? read("social-planner-v3__fetchSlots", { queueId, locationId, ...(save && sessionId ? { sessionId } : {}) }) : null, status === "active" ? zones.of(String(locationId), read) : null]);
    const q = obj(obj(obj(a.data).results).queue), name = text(obj(q.category).name);
    const which = !ok(a) ? "a queue that could not be read" : `the queue ${name ? quote(name) : quote(queueId)} (${typeof q.totalPosts === "number" ? `${num(q.totalPosts)} posts` : "number of posts not known"}, now ${oneOf(q.status, QUEUE, "in an unknown state")})`;
    const rows = obj(obj(slots?.data).results).slots;
    const next = Array.isArray(rows) ? rows.map(obj).filter((r) => r.isSkipped !== true).map((r) => moment(r.scheduledDateTime)).filter((ms): ms is number => ms !== null).sort((x, y) => x - y)[0] : undefined;
    const runs = `${next === undefined ? "When the next one goes out could not be read." : `The next one goes out on ${at(next, zone)}.`} An active queue publishes by itself, and at its end it begins again.`;
    if (save && params.keepInDraft === true) return { says: `Puts your changes into ${which} and keeps it as a draft.` };
    if (save) return { says: `Puts your changes into ${which}. A draft queue starts to publish with this. ${runs}` };
    if (status === "active") return { says: `Starts ${which}. ${runs}` };
    return { says: status === "paused" ? `Stops ${which} until somebody starts it again.` : status === "deleted" ? `Deletes ${which}.` : `Changes the times or the rules of ${which}.` };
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
