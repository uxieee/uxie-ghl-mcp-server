/**
 * The single source of truth for the server's instructions.
 *
 * These lived in BOTH src/index.ts (remote Worker) and src/stdio.ts (local stdio) as
 * duplicated literals, and had already drifted on the rate limit. Both import this now, so
 * drift is not possible.
 */
import type { Catalog } from "./types.js";

/**
 * What a 403 from the public Workflows API means. One text for the instructions, the tips, the search note and the
 * catalogue's notes. GHL opened the API to chosen sub-accounts in October 2026 and put it behind a Labs switch on
 * 2026-12-18, so it can answer in one client's account and refuse in the next.
 */
export const WORKFLOWS_ACCESS =
  "Access depends on each sub-account: a 403 WORKFLOW_API_NOT_ENABLED_FOR_LOCATION means the switch \"Workflows API & MCP\" (Settings, Labs) is off for it or its agency, not that the token or scope is wrong.";

/**
 * Counts are computed from the catalogue the server ships with, never typed: the typed operation and missing-header
 * counts went stale the day the catalogue was rebuilt from GHL's live docs (W3, 2026-10-29).
 */
/** `personAnswers`: the server runs with GHL_ASK_PERSON=1 (ask-person.ts). */
export function serverInstructions(catalog: Catalog, personAnswers = false): string {
  const ops = new Set(catalog.actions.map((a) => `${a.method} ${a.path.replace(/\{[^}]*\}/g, "{}")}`)).size;
  const lacking = catalog.actions.filter((a) => a.category.endsWith("-v3") && a.versionHeader !== "v3").length;
  return [
    `GoHighLevel API MCP \u2014 ${ops} distinct operations, GHL API v2, v3 and v4, built from GHL's live API docs.`,
    "Flow: search_actions (find it) -> describe_action (its schema) -> execute_action (call it).",
    "If skills of the plugin uxie-ghl-factory are available to you, open ghl-orientation first for a business question, a report, or when you do not know which command fits. These commands are the second step.",
    "search_actions returns compact stubs. Call describe_action on the ONE id you chose; do not set compact=false, which inlines a schema per hit. A part of a long form marked `shortened` comes in full with describe_action's `field`.",
    `GHL publishes most endpoints twice (a v2 spec and a v3 twin at the same method+path). Search returns one row per operation and names the other as alsoAvailableAs; either id works.${lacking ? ` A -v3 CATEGORY does not guarantee the v3 header \u2014 ${lacking} lack it \u2014 so prefer the id search gives you.` : ""}`,
    "describe_action shows GHL's own marks: deprecated (with the replacement GHL names) and notes such as what a 403 means or undocumented since a date. Prefer an op that is not deprecated.",
    "execute_action extras are TOP-LEVEL, not inside params: result_filter, result_fields, result_offset, result_limit (0 = count only), dry_run, confirm, locationId.",
    "A call that can send, publish, start, schedule, charge, enrol, delete or change access answers with a question first and does nothing. Ask the user; only after the user's yes send the same call with confirm=true. confirm=true at once, or in the same message as the question, sends nothing. For several such calls collect the questions and ask the user once; all of them stay open for 30 minutes. A yes covers that one call. For some commands (one tag for many contacts, for example) it covers up to 50 calls in this sub-account; the question then says so, and what may differ. Some ordinary writes ask only when they carry certain params (tags, prices, visibility); their description names them. A write that nobody has read yet asks too.",
    ...(personAnswers ? ["This server runs with GHL_ASK_PERSON=1: a call that must ask opens a form in the client, and the person answers there. Do not ask them in the chat first; confirm=true changes nothing for such a call. Status \"declined\" (they said no) and \"not_answered\" mean that nothing was sent: do not send it again unless they ask for it. For some commands one yes in the form covers up to 50 calls; send them one after another."] : []),
    "Conversation AI agents: create with a mode other than \"off\", and every update without mode \"off\", need confirm=true: an agent with enabled outbound triggers will start texting contacts on CRM events, with no workflow.",
    "Status \"unknown\": GHL gave no answer, so the call may be done. Do what its note says (look first, or send the same call again when it has a key); never send it again blindly.",
    "The server sets an Idempotency-Key on the commands whose page names one, and repeats it after a lost answer. Your own key, given as a normal param, wins.",
    "A spec-required field you omit returns a WARNING, not an error: GHL marks fields required that the API accepts without. The call is sent and GHL decides. Only a missing PATH param is fatal.",
    "Undocumented body keys pass through, so spec gaps do not block valid requests.",
    "Rate limits are GHL's: 100 requests per 10 seconds and 200,000 per day per sub-account. A rate-limited call waits once and retries once when GHL says it may; a spent daily quota is reported with its reset time.",
    "Pipelines are writable (opportunities-v3__create-pipeline / update / delete).",
    `Workflows have a public API (workflows-v3__*). ${WORKFLOWS_ACCESS}`,
    "Commerce: products__* and payments__* are the source of truth; direct Stripe access is rarely needed.",
  ].join("\n");
}

/**
 * Appended by the hosted Cloudflare Worker only (src/index.ts). Users of the npm package have
 * already migrated, so telling them to migrate would be noise — and noise in the instructions
 * is paid on every session.
 */
export const WORKER_DEPRECATION_NOTICE =
  "NOTICE: this hosted endpoint is being retired in a few weeks. Move to the npm package: " +
  "`claude mcp add ghl -e GHL_API_TOKEN=pit-... -- npx -y @uxieee/ghl-mcp`. It also supports " +
  "many sub-accounts on one connection, and your token stays on your machine. See " +
  "https://github.com/uxieee/uxie-ghl-mcp-server";
