/**
 * Which calls need a confirmation before they run.
 *
 * A person reads each write and says what it does: data/classed-writes.json. That class decides, and its sentence is what
 * the question shows. A write without a class ASKS. Until 2026-12-23 the words of GHL's description decided for every write
 * nobody had read. Three calls that start a queue of social posts have no such word, and ran without a question.
 *
 * The rules on the method and the path below stay as a second look, so that one wrong class cannot open a delete, a wallet,
 * an advert or a user.
 */
import { quote } from "./question.js";
import { weighedIn } from "./weighs.js";
import type { CatalogAction, ActionRisk, ActionRiskKind, ClassedWrite, WriteClass } from "./types.js";

/**
 * On every write that asks (scripts/build-live.ts, classWrites). For the agent it is a hint; for a build from before
 * December 2026, which knows no classes, it is the gate: its rules read the description, and "send" makes them ask.
 */
export const ASKS_FIRST = "[Asks first: review the preview before you send it.]";
/** On a write that asks only when the call carries one of these parameters. */
export const asksWhen = (when: NonNullable<ClassedWrite["when"]>) => `[Asks first when it carries: ${Object.keys(when.params).join(", ")}.]`;
/** GHL's own description, without the notes the build puts behind it. */
export const ownDescription = (description: string) => description.replace(ASKS_FIRST, "").replace(/\s*\[Asks first when it carries: [^\]]*\]/, "").replace(/\s*\[Side effect: [^\]]*\]\s*$/, "").trim();

/** The kind that each class gates under. */
const CLASS_KIND: Partial<Record<WriteClass, ActionRiskKind>> = { send: "external_send", money: "billing", delete: "delete" };
const NOT_READ_YET = "Nobody has read yet what this command does, so it asks first. Read its description before you confirm.";

/** What the class says about ONE call: the op's own class, unless a parameter of the call makes it less or more. */
function rulingFor(action: CatalogAction, params: Record<string, unknown> = {}): Pick<ClassedWrite, "class" | "confirm" | "why"> | null {
  const c = action.unclassed ? undefined : action.classed;
  // A read is a GET, or a search sent as POST. "read" on anything else is a mistake, so it counts as not read.
  if (!c || (c.class === "read" && !["GET", "POST"].includes(action.method.toUpperCase()))) return null;
  if (c.unless && params[c.unless.param] === c.unless.value) return { class: "write", confirm: false, why: `With ${c.unless.param}: ${JSON.stringify(c.unless.value)} it is an ordinary write.` };
  const more = present(c.when?.params, params).length > 0;
  return more ? { class: c.when!.class, confirm: true, why: c.when!.why } : c;
}

/**
 * `all` is the catalogue the action came from. GHL publishes most endpoints twice (a v2 and a v3
 * spec at the same method + path), and the two descriptions are worded differently, so the
 * text-reading rules below gated one twin and not the other: purchase-phone-number ran ungated
 * under its v2 id while its v3 twin asked first. With `all`, the STRICTER twin's gate wins.
 */
export function inferActionRisk(action: CatalogAction, all: CatalogAction[] = [], params?: Record<string, unknown>): ActionRisk {
  const own = baseRisk(action, params);
  if (own.requiresConfirmation) return own;
  const twin = all.find((a) => a.id !== action.id && a.method === action.method && a.path === action.path
    && baseRisk(a, params).requiresConfirmation);
  if (!twin) return own;
  const strict = baseRisk(twin, params);
  return {
    level: "high",
    kinds: [...new Set([...own.kinds, ...strict.kinds])],
    notes: [...strict.notes, `Same endpoint as ${twin.id}, which needs confirmation; the stricter gate applies.`],
    requiresConfirmation: true,
  };
}

function baseRisk(action: CatalogAction, params?: Record<string, unknown>): ActionRisk {
  const method = action.method.toUpperCase();
  const ruling = rulingFor(action, params);
  // A search or a check that GHL sends as POST. Only a class opens it, whatever family it belongs to (the wallet lists).
  if (ruling?.class === "read" && !ruling.confirm && method === "POST") {
    return { level: "low", kinds: ["read"], notes: [ruling.why], requiresConfirmation: false };
  }
  // A write that a person has read is not judged by its words: GHL's longer descriptions say "send only the fields to
  // change" or "send null to remove". Its method and its path are still judged below.
  const text = ruling && method !== "GET" ? "" : `${action.id} ${action.summary} ${ownDescription(action.description)}`.toLowerCase();
  const kinds = new Set<ActionRiskKind>();
  // The first note is the sentence that the question shows.
  const notes: string[] = ruling ? [ruling.why] : method === "GET" ? [] : [NOT_READ_YET];

  if (method === "GET") {
    kinds.add("read");
  } else {
    kinds.add("write");
    notes.push(`${method} can change GHL account data.`);
  }

  if (method === "DELETE" || /\b(delete|remove|archive)\b/.test(text)) {
    kinds.add("delete");
    notes.push("Can delete, remove, archive, or otherwise destroy records.");
  }

  if (method !== "GET" && /\b(send|message|sms|email|call|publish|post|webhook|notification)\b/.test(text)) {
    kinds.add("external_send");
    notes.push("Can create externally visible communication or published content.");
  }

  if (/\b(payment|payments|invoice|billing|subscription|coupon|order|charge|refund|saas|payouts?|commissions?|wallet|credits?)\b/.test(text)) {
    kinds.add("billing");
    notes.push(
      method === "GET"
        ? "Reads payment, billing, subscription, invoice, coupon, order, or SaaS commerce data."
        : "Touches payment, billing, subscription, invoice, coupon, order, or SaaS commerce data."
    );
  }

  if (/\b(cancel|void|disable|disconnect|revoke)\b/.test(text)) {
    notes.push("Can cancel, disable, disconnect, revoke, or otherwise interrupt an active setup.");
  }

  // The v3 twins carry the `ad-publishing-v3` category, and agents see those first, so the test
  // must name both families: matching `ad-manager` alone left 28 live-spend writes ungated (2026-10-29).
  // CONSEQUENCE, NOT KEYWORDS. The rules above read the description text, which misses
  // anything whose consequence is not spelled out in prose. Measured against the catalog,
  // 18 ad-manager mutations slipped through ungated — including fb-resume-campaign and
  // fb-upsert-campaign, which start and change LIVE ad spend — while blogs__create-blog-post
  // was gated because "post" appears in it. Advertising mutations are gated by what they
  // touch, regardless of how their summary is worded.
  if (method !== "GET" && /^(ad-manager|ad-publishing)/.test(action.category)) {
    kinds.add("billing");
    notes.push(
      "Touches a live advertising account: campaigns, ad sets, ads, audiences, or pixels. Can start, change, or stop real ad spend."
    );
  }

  // The wallet families move money or credits, and the prose does not always say so: a
  // complimentary-credit grant is `add-complimentary-credits` with a description that names no
  // billing word, so it landed as a plain write (2026-11-08, the post-push review). Matched by
  // category and path, as the ad-manager rule above is, so every non-GET wallet operation is gated
  // whatever its wording. Reads sent as POST (the transaction lists) are gated too, on purpose:
  // the rule is the consequence family, and an exception needs its own reviewed ruling.
  const walletFamily = /^wallet/.test(action.category)
    || (/^saas/.test(action.category) && /wallet/i.test(action.path))
    || /\/wallet\//.test(action.path);
  if (method !== "GET" && walletFamily) {
    kinds.add("billing");
    notes.push("Touches a wallet balance or credits: a grant or change is real money or real credit in a sub-account.");
  }

  // Same reasoning for anything that puts something live or takes it down, where the verb
  // lives in the action id rather than the description. `_` counts as a break: the verb often comes right after `__`.
  if (method !== "GET" && /(?:\b|_)(resume|activate|launch|enable|go-live)\b/.test(action.id.toLowerCase())) {
    kinds.add("external_send");
    notes.push("Makes something live or resumes a paused system.");
  }

  // Calls the live-docs rebuild added (W3, 2026-10-29) whose consequence is in the PATH, not the prose: running a
  // managed agent, applying changes to or building a client-portal app, rewriting a location's permissions, and acting
  // in public on a social platform. gate-diff listed them as new ungated writes.
  let forced = false;
  if (method !== "GET") {
    const p = action.path.toLowerCase();
    if (/\/(execute|apk-builds|publish)$|\/changes\/apply$|\/promote[^/]*$/.test(p)) { kinds.add("external_send"); notes.push("Runs, publishes or ships something live."); }
    // Users carry a role, permissions, a password and the sub-accounts they may enter; `/features` is what GHL's v3 docs
    // call `/permissions` since December 2026.
    if (/\/permissions$|^\/locations\/[^/]+\/features$|^\/users(\/\{[^}]+\})?\/?$/.test(p)) { forced = true; notes.push("Changes who can do what in the account."); }
    if (/\/comments\/\{[^}]+\}\/\{[^}]+\}\/like$/.test(p)) { kinds.add("external_send"); notes.push("Acts in public on a connected social account."); }
  }

  if (ruling) {
    const kind = CLASS_KIND[ruling.class];
    if (kind) kinds.add(kind);
    if (ruling.class !== "read") kinds.add("write"); // a GET can change something too
  }

  const requiresConfirmation =
    ruling?.confirm === true ||
    method !== "GET" && (!ruling || forced || kinds.has("delete") || kinds.has("external_send") || kinds.has("billing"));

  const level = requiresConfirmation
    ? "high"
    : kinds.has("write")
      ? "medium"
      : "low";

  return {
    level,
    kinds: [...kinds],
    notes,
    requiresConfirmation,
  };
}

/**
 * The risk of ONE call: the action's static risk, raised by what this call's params put on the wire.
 *
 * Conversation AI agent create/update (POST /conversation-ai/agents, PUT /conversation-ai/agents/{id}) is a plain
 * medium write by its id and prose, but proven live 2026-10-29 (knowledge/sniffs/convai-wave-2026-10-29/
 * live-outbound-runtime-L5-L7.json, steps 5-7): `mode: "auto-pilot"` ARMS the agent's outbound triggers, and GHL then
 * texts contacts on CRM events with no workflow. Matched by method + path so every twin id is covered. Only an absent
 * mode or the literal "off" leaves the static risk; "suggestive" was never measured, and unknown counts as armed.
 * `params` is the flat execute_action object; `mode` is not a path or query param, so it is the body value as sent.
 */
export function inferCallRisk(action: CatalogAction, params: Record<string, unknown>, all: CatalogAction[] = []): ActionRisk {
  const risk = inferActionRisk(action, all, params);
  const method = action.method.toUpperCase();
  // The payment mode of a calendar decides whether the next booking takes real money.
  if (["POST", "PUT"].includes(method) && /^\/calendars(\/\{[^}/]+\})?\/?$/.test(action.path) && params.isLivePaymentMode !== undefined) {
    return { ...risk, level: "high", requiresConfirmation: true, raised: true, kinds: [...new Set<ActionRiskKind>([...risk.kinds, "billing"])],
      notes: ["Sets whether the calendar takes real payments or test payments.", ...risk.notes] };
  }
  // A sub-account update is an ordinary write, until it carries the keys of its mail or phone provider, or a snapshot
  // that loads over what is there.
  const heavy = method === "PUT" && /^\/locations\/\{[^}/]+\}\/?$/.test(action.path)
    ? ["mailgun", "twilio", "snapshot"].filter((k) => params[k] !== undefined) : [];
  if (heavy.length) {
    return { ...risk, level: "high", requiresConfirmation: true, raised: true, notes: [`Sets ${heavy.join(" and ")} of the sub-account: provider keys or a snapshot, not a plain field.`, ...risk.notes] };
  }
  const agentWrite = ["POST", "PUT", "PATCH"].includes(method) && /^\/conversation-ai\/agents(\/\{[^}/]+\})?\/?$/.test(action.path);
  if (!agentWrite || params.mode === undefined || params.mode === "off") return risk;
  return {
    level: "high",
    kinds: [...new Set<ActionRiskKind>([...risk.kinds, "external_send"])],
    notes: [
      `mode ${quote(typeof params.mode === "string" ? params.mode : JSON.stringify(params.mode), 40)} switches the agent on: an agent with enabled outbound triggers will start texting contacts on CRM events, with no workflow involved. Check its outbound triggers first; mode "off" does not need confirmation.`,
      ...risk.notes,
    ],
    requiresConfirmation: true,
    raised: true,
  };
}

type Params = Record<string, unknown>;
/** The same text for the same value, in whatever order its fields are written. */
const plain = (v: unknown): unknown => (Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, plain((v as Params)[k])])) : v);
/** The parameters of the call with which it does more: those of the list that are there and do not have a harmless value. */
const present = (list: Record<string, (string | number | boolean)[]> | undefined, params: Params) => Object.entries(list ?? {}).filter(([name, harmless]) => params[name] !== undefined && !(harmless as unknown[]).includes(params[name])).map(([name]) => name);
const twinsOf = (action: CatalogAction, all: CatalogAction[]) => [action, ...all.filter((a) => a.id !== action.id && a.method === action.method && a.path === action.path)];

/** These reach people, cost, open access or destroy: one yes covers one call, unless the class file writes an exception (`light`). */
const OWN_YES = new Set<WriteClass | undefined>(["send", "money", "access", "delete"]);
export const classIn = ({ classed: c }: CatalogAction, params: Params) => (present(c?.when?.params, params).length ? c!.when!.class : c?.class);

/**
 * One yes for one call (sends.ts). The class decides, not a list of commands or fields: a list misses one. A write that nobody has
 * read counts as such, and so does a twin of one, a call that its parameters make stronger, and one that asks only because of the
 * rules on its method and path.
 */
export function needsOwnYes(action: CatalogAction, params: Params, risk: ActionRisk, all: CatalogAction[] = []): boolean {
  return risk.raised === true || twinsOf(action, all).some((a) => (a.classed ? a.classed.strict === true || (OWN_YES.has(classIn(a, params)) && (!a.classed.light || a.classed.light.notWith?.some((n) => params[n] !== undefined))) || (!a.classed.confirm && !present(a.classed.when?.params, params).length) : a.method.toUpperCase() !== "GET"));
}

/** The fields that may differ between two calls under one light yes, or null for an ordinary write, where the values that weigh decide. */
export const mayDiffer = (action: CatalogAction, own: boolean): string[] | null => (own ? action.parameters.filter((p) => p.in === "path").map((p) => p.name) : action.classed?.light?.may ?? null);

/**
 * What a light yes covers besides the command: its sentence, the parameters that made it ask, and the values that must stay the same.
 * Under a written exception that is everything but the fields it names, so a field that nobody thought of counts too. `own`: the
 * object was made by this server. For an ordinary write it is every value about people, money or being live (weighs.ts).
 */
export function reachOf(action: CatalogAction, params: Params, risk: ActionRisk, all: CatalogAction[] = [], own = false): string {
  const asked = [...new Set(twinsOf(action, all).flatMap((a) => present(a.classed?.when?.params, params)))].sort(), may = mayDiffer(action, own);
  const same: [string, unknown][] = may ? Object.entries(params).filter(([name]) => !may.includes(name)) : weighedIn(action, params).map(({ at, value }) => [at, value]);
  return JSON.stringify([risk.notes[0], asked, same.map(([at, value]) => [at, plain(value)]).sort(([a], [b]) => (String(a) < String(b) ? -1 : 1))]);
}

export function requiresActionConfirmation(risk: ActionRisk): boolean {
  return risk.requiresConfirmation;
}
