/**
 * Which calls need a confirmation before they run.
 *
 * Gated on what an action TOUCHES, not on how its description is worded: anything that
 * spends money, sends something a human will receive, or destroys data. A description-only
 * heuristic both over-fires on harmless reads and misses a destructive endpoint with a mild
 * summary.
 */
import type { CatalogAction, ActionRisk, ActionRiskKind, WriteClass } from "./types.js";

/**
 * On every write that asks (scripts/build-live.ts, classWrites). For the agent it is a hint; for a build from before
 * December 2026, which knows no classes, it is the gate: its rules read the description, and "send" makes them ask.
 */
export const ASKS_FIRST = "[Asks first: review the preview before you send it.]";
/** GHL's own description, without the notes the build puts behind it. */
export const ownDescription = (description: string) => description.replace(ASKS_FIRST, "").replace(/\s*\[Side effect: [^\]]*\]\s*$/, "").trim();

/** What each class of data/classed-writes.json adds: the kind it gates under and the sentence the agent reads. */
const CLASS_RISK: Record<WriteClass, { kind?: ActionRiskKind; note: string }> = {
  read: { note: "Classed as a read: it changes nothing." },
  write: { note: "Classed as a plain write: it changes records, and its doc page names no send, charge or delete." },
  send: { kind: "external_send", note: "Classed as a send: it reaches people, or starts or stops something live." },
  money: { kind: "billing", note: "Classed as money: it spends or moves money or credit, or sets a price or budget." },
  delete: { kind: "delete", note: "Classed as destructive: it deletes, cancels or overwrites." },
  access: { note: "Classed as access: it changes who can do what in the account." },
};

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
    notes: [...own.notes, ...strict.notes, `Same endpoint as ${twin.id}, which needs confirmation; the stricter gate applies.`],
    requiresConfirmation: true,
  };
}

function baseRisk(action: CatalogAction, params?: Record<string, unknown>): ActionRisk {
  const method = action.method.toUpperCase();
  // A ruling with confirm:false (data/classed-writes.json; the ids are pinned in tests/unclassed-writes.test.ts).
  // A write that asks `unless` one parameter has one exact value is an ordinary write when the call carries it.
  const unless = action.classed?.unless;
  const quiet = Boolean(unless && params && params[unless.param] === unless.value);
  const cleared = action.unclassed ? null : quiet ? "write" : action.classed?.confirm === false ? action.classed.class : null;
  if (cleared === "read" && method === "POST") {
    return { level: "low", kinds: ["read"], notes: [CLASS_RISK.read.note], requiresConfirmation: false };
  }
  // An ordinary write a person has read is not judged by its words again: GHL's longer descriptions say "send only the
  // fields to change" or "send null to remove", which gated update-contact. Its method and path are still judged below.
  const text = cleared === "write" ? "" : `${action.id} ${action.summary} ${ownDescription(action.description)}`.toLowerCase();
  const kinds = new Set<ActionRiskKind>();
  const notes: string[] = [];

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

  // A write the rebuild added and nobody has read yet asks, whatever its words say: the words let a billing write through
  // once. After that the class a person gave it (data/classed-writes.json) gates it. See scripts/build-live.ts, classWrites.
  if (action.unclassed) {
    forced = true;
    notes.push("New in GHL's docs and nobody has classed it yet, so it asks first.");
  }
  if (action.classed && !quiet) {
    const c = CLASS_RISK[action.classed.class];
    if (c.kind) kinds.add(c.kind);
    if (action.classed.class !== "read") kinds.add("write"); // a GET can change something too
    notes.push(c.note);
  }

  const requiresConfirmation =
    (action.classed?.confirm === true && !quiet) ||
    method !== "GET" && (
      forced ||
      kinds.has("delete") ||
      kinds.has("external_send") ||
      kinds.has("billing") ||
      /\b(cancel|publish|remove|delete|send|payment|billing|charge|refund)\b/.test(text)
    );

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
    return { ...risk, level: "high", requiresConfirmation: true, kinds: [...new Set<ActionRiskKind>([...risk.kinds, "billing"])],
      notes: [...risk.notes, "Sets whether the calendar takes real payments or test payments."] };
  }
  // A sub-account update is an ordinary write, until it carries the keys of its mail or phone provider, or a snapshot
  // that loads over what is there.
  const heavy = method === "PUT" && /^\/locations\/\{[^}/]+\}\/?$/.test(action.path)
    ? ["mailgun", "twilio", "snapshot"].filter((k) => params[k] !== undefined) : [];
  if (heavy.length) {
    return { ...risk, level: "high", requiresConfirmation: true, notes: [...risk.notes, `Sets ${heavy.join(" and ")} of the sub-account: provider keys or a snapshot, not a plain field.`] };
  }
  const agentWrite = ["POST", "PUT", "PATCH"].includes(method) && /^\/conversation-ai\/agents(\/\{[^}/]+\})?\/?$/.test(action.path);
  if (!agentWrite || params.mode === undefined || params.mode === "off") return risk;
  return {
    level: "high",
    kinds: [...new Set<ActionRiskKind>([...risk.kinds, "external_send"])],
    notes: [
      ...risk.notes,
      `mode "${String(params.mode)}" switches the agent on: an agent with enabled outbound triggers will start texting contacts on CRM events, with no workflow involved. Check its outbound triggers first; mode "off" or omitting mode does not need confirmation.`,
    ],
    requiresConfirmation: true,
  };
}

export function requiresActionConfirmation(risk: ActionRisk): boolean {
  return risk.requiresConfirmation;
}
