import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { searchActions, SearchIndex } from "./search.js";
import { type ExecuteOptions, executeAction, previewActionRequest, sentValues, WRITE_TIMEOUT_MS } from "./executor.js";
import { lookFor } from "./look.js";
import { SWITCH_OFF, type AskPerson, type Said } from "./ask-person.js";
import { MOST_PER_YES, Sends, keyHeaderOf, routeOf, strayKey, type Call, type Ticket } from "./sends.js";
import { Zones, quote, type Adds, type Brief, type GoOn, type Read } from "./question.js";
import { alsoHolds, holds, nameQuestion, objectQuestion } from "./name-question.js";
import { bringsBack, callBack, formText, whereItActs } from "./form-text.js";
import { formHead } from "./form-head.js";
import { blogQuestion } from "./blog-question.js";
import { campaignQuestions } from "./campaign-question.js";
import { postQuestions } from "./post-question.js";
import { PER_HIT, WHOLE, partAt, partNames, shorten, type Form } from "./forms.js";
import { TokenProofs, type AccountsRegistry } from "./accounts.js";
import { accountInRequest, accountLimitProblem, isAbsent, selectorsOf, type SentParts } from "./account-limit.js";
import { needsOwnerCheck, ownerProblem } from "./owner-check.js";
import { accountOf } from "./token-account.js";
import { RateLimiter } from "./rate-limiter.js";
import type { RateBudget } from "./rate-budget.js";
import type { ActionTip } from "./action-tips.js";
import { WORKFLOWS_ACCESS } from "./instructions.js";
import type { Catalog, CatalogAction, ActionRisk } from "./types.js";
import { filterResponseData, projectResponseFields, countArrayItems, paginateResponseData, smartStringify, truncateString } from "./response-shaping.js";
import { v4Notes, type V4 } from "./v4.js";
import { locationShapeOf, twinIdOf, categoryFamily, collapseTwins, preferTwin } from "./twins.js";
import { classIn, inferActionRisk, inferCallRisk, mayDiffer, needsOwnYes, reachOf, requiresActionConfirmation } from "./risk.js";

export interface ToolDeps {
  catalog: Catalog;
  searchIndex: SearchIndex;
  actionById: Map<string, CatalogAction>;
  categorySummary: string;
  getToken: () => string;
  /** Present only when the server was started with an accounts file (multi sub-account). */
  accounts?: AccountsRegistry;
  /** GHL_ALLOWED_LOCATIONS, for a server started with one token; an accounts registry carries its own. */
  allowedLocations?: string[];
  /** The retired Worker's flat limiter. The npm server uses rateBudget instead. */
  rateLimiter?: RateLimiter;
  /** GHL's documented limits per account (rate-budget.ts, W3). */
  rateBudget?: RateBudget;
  actionTips: Record<string, ActionTip>;
  /** HighLevel's API version 4 (v4.ts). Without it every call goes out on the version of its command. */
  v4?: V4;
  /** GHL_ASK_PERSON=1: a call that needs its own yes gets it from the person, in a form of their client (ask-person.ts). */
  askPerson?: AskPerson;
  /** For tests: the clock and the keys of sends.ts. */
  now?: () => number;
  newKey?: () => string;
}

/** The request a call would become, or null when it cannot be built; executeAction then refuses it for the same reason. */
function sentParts(action: CatalogAction, params: Record<string, unknown>, baseUrl: string): SentParts | null {
  try { return previewActionRequest(action, params, baseUrl); } catch { return null; }
}

/** The old command, with the names of the new one beside its own: for the words of a question, not for a rule. */
function withNames(action: CatalogAction, to: CatalogAction): CatalogAction {
  const names = (a: CatalogAction) => (a.requestBody?.schema?.properties ?? {}) as Record<string, unknown>;
  return { ...action, parameters: [...action.parameters, ...to.parameters.filter((p) => ["query", "path"].includes(p.in) && !action.parameters.some((q) => q.name === p.name))],
    requestBody: action.requestBody || to.requestBody ? { ...(action.requestBody ?? to.requestBody!), schema: { ...(action.requestBody ?? to.requestBody!).schema, properties: { ...names(to), ...names(action) } } } : null };
}

export function registerTools(server: McpServer, deps: ToolDeps) {
  const { catalog, searchIndex, actionById, categorySummary, getToken, rateLimiter, rateBudget, actionTips, accounts, allowedLocations, v4 } = deps;
  const tokenLimit = allowedLocations?.length ? new Set(allowedLocations) : null;
  const now = deps.now ?? Date.now;
  const sends = new Sends(now, deps.newKey);
  const proofs = new TokenProofs(catalog.baseUrl);
  const zones = new Zones(), forCampaign = campaignQuestions(zones), forPost = postQuestions(zones);
  const questionFor = (a: CatalogAction) => forCampaign(a) ?? forPost(a) ?? blogQuestion(a) ?? nameQuestion(a);
  /** Open forms whose yes covers several calls: the others wait for that answer. `again` when no form came of it. */
  const forms = new Map<string, Promise<Said | "again">>();
  /** However a call ends, the same call must not wait for it any longer. */
  const releasing = <A, E, R>(run: (args: A, extra: E, taken: Ticket[]) => Promise<R>) => async (args: A, extra: E): Promise<R> => { const taken: Ticket[] = []; try { return await run(args, extra, taken); } finally { for (const t of taken) t.release(); } };
  const clock = (at: number) => `${new Date(at).toISOString().slice(11, 16)} UTC`;

  // Tool 1: List all categories
  server.registerTool(
    "list_categories",
    {
      description:
        "List all available GHL API categories. Call this first to understand what's available. Returns category names and action counts.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => ({
      content: [
        {
          type: "text" as const,
          text: categorySummary,
        },
      ],
    })
  );

  // Tool 0: list_locations — only exists when an accounts file is configured.
  // Reads the file's own entries; makes no API call, so it cannot hit the 403 that GHL's
  // /locations/search returns for a sub-account PIT.
  if (accounts) {
    server.registerTool(
      "list_locations",
      {
        description:
          "List the GHL sub-accounts (locations) this server holds a token for. Call this before execute_action when you do not already know which sub-account to operate on, and pass the chosen id as execute_action's locationId. `binding` reports whether the configured token has been proven to reach that location yet.",
        inputSchema: {},
        annotations: { readOnlyHint: true },
      },
      async () => {
        const structuredContent = {
          locations: accounts.list(),
          note:
            accounts.size === 1
              ? "One sub-account configured; locationId may be omitted."
              : "Pass locationId on execute_action to choose one. An id with no configured token is refused rather than silently sent with another account's token.",
        };
        return {
          structuredContent,
          content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }],
        };
      }
    );
  }

  // Tool 1b: describe_action — the middle step of search -> describe -> execute.
  // search_actions now returns stubs; this is where the full schema for the ONE action the
  // agent chose gets fetched. Splitting it this way took a discovery cycle from ~63 KB to ~5 KB.
  server.registerTool(
    "describe_action",
    {
      description:
        "Get the full schema for ONE action id returned by search_actions: every path/query/header/body parameter with types, enums and required flags, the request-body schema with its nested forms, required scopes, risk metadata, and any known gotcha for this endpoint. Call this after search_actions and before execute_action whenever the action takes parameters you are unsure of. Very long forms come with some parts marked `shortened`: call again with `field` for such a part.",
      inputSchema: {
        action_id: z
          .string()
          .describe("Action ID from search_actions, e.g. 'contacts__create-contact'."),
        field: z
          .string()
          .optional()
          .describe("Only this part of the request body, in full. For the parts that the first answer marks `shortened`, e.g. 'instagramPostDetails' or 'modifiedPostPayload.media'."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ action_id, field }) => {
      // A version 4 name shows the form of version 4. What it does and what it asks is known from the command whose job it does.
      // On a service that stays on version 3 the call goes out as that old command, so its form is the one to show.
      const named4 = actionById.has(action_id) ? undefined : v4?.get(action_id), off = named4 && (v4!.isOff(named4) || (v4!.ruleOf(named4.id) && !v4!.targetOf(v4!.ruleOf(named4.id)!)));
      const action = actionById.get(action_id) ?? (off ? v4!.ruleOf(action_id) ?? undefined : named4), rule = action && (v4?.ruleOf(action.id) ?? action), target = action && v4?.targetOf(action);
      if (named4 && !action) {
        const structuredContent = { error: `${named4.id} exists only in HighLevel's API version 4, and this server keeps that service on version 3.`, nextStep: `The person who set up this folder can switch it on for this folder with the setting GHL_API_V3_AREAS=-${named4.category.replace(/-v\d+$/, "")}.` };
        return { structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }] };
      }
      if (!action) {
        const near = [...(v4?.actions ?? []), ...catalog.actions]
          .filter((a: CatalogAction) => a.id.includes(action_id.split("__").pop() ?? action_id))
          .slice(0, 5)
          .map((a) => a.id);
        const structuredContent = {
          error: `Unknown action_id "${action_id.slice(0, 80)}".`,
          didYouMean: near,
          nextStep: "Call search_actions to find a valid action id.",
        };
        return {
          structuredContent,
          content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }],
        };
      }

      const schema = action.requestBody?.schema as Form | undefined;
      if (field) {
        const part = schema ? partAt(schema, field) : null;
        const shown = part && shorten(part, WHOLE, field.replace(/\[\]/g, ""));
        const structuredContent = shown
          ? { id: action.id, field, form: shown.form, ...(shown.cut.length && { shortened: shown.cut }) }
          : { error: `${action.id} has no field "${field.slice(0, 80)}" in its request body.`, fields: schema ? partNames(schema) : [] };
        return { structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }] };
      }
      const body = schema && shorten(schema, WHOLE);

      const risk = inferActionRisk(rule!, catalog.actions);
      const tip = actionTips[rule!.id];
      const structuredContent = {
        id: action.id,
        category: action.category,
        method: action.method,
        path: action.path,
        summary: action.summary,
        description: action.description,
        // MCP-standard-shaped safety hints, so a caller can reason about consequence
        // without re-deriving it from the method string.
        kind: risk.kinds.includes("write") ? "write" : "read",
        readOnly: !risk.kinds.includes("write"),
        destructive: action.method === "DELETE",
        requiresConfirmation: risk.requiresConfirmation,
        risk,
        scopes: action.scopes,
        versionHeader: action.versionHeader,
        parameters: action.parameters.map((p: CatalogAction["parameters"][number]) => ({
          name: p.name,
          in: p.in,
          required: p.required,
          type: p.type,
          description: p.description,
          ...(p.enum && { enum: p.enum }),
        })),
        requestBody: action.requestBody
          ? { required: action.requestBody.required, schema: body!.form, ...(body!.cut.length && { shortened: body!.cut }) }
          : null,
        ...(tip?.note && { note: tip.note }),
        // GHL's own marks (W3): DEPRECATED in its live docs, what a 403 means, documented only under one tree, …
        ...(action.deprecated && { deprecated: action.deprecated }),
        ...(action.notes?.length && { notes: action.notes }),
        ...(target && target !== action && { version4: { id: target.id, method: target.method, path: target.path, note: "This call goes out as this version 4 command. describe_action with its id shows the form of version 4; both names work." } }),
        ...(rule !== action && { alsoAvailableAs: rule!.id }),
        ...(off && { version3: `${named4!.id} is the version 4 name. This server keeps this service on version 3, so the call goes out as ${action.id}: this is its form.` }),
        // Search collapses twins, but an agent can reach describe_action with either id
        // directly — it should learn the other exists here too, not only via search.
        ...(twinIdOf(action, catalog.actions) && {
          alsoAvailableAs: twinIdOf(action, catalog.actions),
          twinNote:
            "The same method+path is published twice by GHL (a v2 spec and a v3 twin). Either id works; they usually differ only in the Version header.",
        }),
        nextStep:
          !risk.kinds.includes("write")
            ? "Call execute_action with these params."
            : risk.requiresConfirmation
              ? "Call execute_action without confirm: the answer is a question. Ask the user, and only after their yes send the same call with confirm=true."
              : "Call execute_action with dry_run=true first to preview the routed request.",
      };
      return {
        structuredContent,
        content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }],
      };
    }
  );

  // Tool 2: Search actions by intent
  server.registerTool(
    "search_actions",
    {
      description:
        "Search for GHL API actions by describing what you want to do in plain English. Returns structured results with action IDs, params, request body schemas, notes, pagination, cross-category hints, and risk metadata. Call this before execute_action.",
      inputSchema: {
        intent: z
          .string()
          .max(200)
          .default("")
          .describe(
            "What you want to do, in plain English. E.g. 'create a contact', 'list invoices', 'send SMS'. Can be empty when category plus include_all=true is used."
          ),
        category: z
          .string()
          .optional()
          .describe(
            "Filter to a specific category. Use list_categories to see options."
          ),
        offset: z
          .number()
          .int()
          .min(0)
          .default(0)
          .describe("Skip this many results for pagination. Use with limit."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(10)
          .describe("Max results to return per page. Use offset to continue."),
        include_all: z
          .boolean()
          .default(false)
          .describe("When true and category is provided, enumerate every action in that category (paginated by offset/limit). intent can be empty in this mode."),
        // DEFAULT TRUE since 2026-08-24. Measured: full results cost ~15,800 tokens for a
        // 10-hit search because every hit carried its whole OpenAPI schema. Stubs cost ~2,100.
        // Callers that genuinely need the schema call describe_action on the one id they chose.
        compact: z
          .boolean()
          .default(true)
          .describe("Return compact stubs (id/method/path/summary/category/risk/note/kind). Default true — call describe_action for the full parameter and request-body schema of the one action you choose. Set false only to inline full schemas for every hit (expensive)."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ intent, category, offset, limit, include_all, compact }) => {
      // Validate category if provided
      if (category && !catalog.categories.includes(category)) {
        const structuredContent = {
          results: [],
          notes: [`Unknown category "${category.slice(0, 50)}". Use list_categories to see available categories.`],
          pagination: { offset, limit, returned: 0, total: 0 },
          crossCategoryHints: [],
        };
        return {
          structuredContent,
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(structuredContent, null, 2),
            },
          ],
        };
      }

      if (include_all && !category) {
        const structuredContent = {
          results: [],
          notes: ["include_all=true requires a category so the result set stays bounded. Use list_categories first, then pass category plus include_all=true."],
          pagination: { offset, limit, returned: 0, total: 0 },
          crossCategoryHints: [],
        };
        return {
          structuredContent,
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(structuredContent, null, 2),
            },
          ],
        };
      }

      let actions = catalog.actions;
      if (category) {
        actions = actions.filter((a) => a.category === category);
      }

      const allCategoryActions = include_all
        ? actions
            .slice()
            .sort((a, b) => a.id.localeCompare(b.id))
        : [];
      // ONE ranked pass over the whole catalog, then slice. A category-filtered query used to
      // rank `actions` and then rank `catalog.actions` AGAIN just to build cross-category
      // hints — scoring all 1207 entries twice per call. Ranking the full set once and
      // partitioning it gives the same two answers for half the work.
      //
      // COLLAPSE v2/v3 TWINS: 536 method+path pairs exist twice (410 byte-identical), so an
      // un-collapsed search spent half its rows showing the agent the same operation and made
      // it choose. include_all is deliberately left alone — it is an explicit enumeration.
      let results: CatalogAction[];
      let crossCategoryHints: string[] = [];
      let matchedTotal = 0;

      if (include_all) {
        results = allCategoryActions.slice(offset, offset + limit);
        matchedTotal = allCategoryActions.length;
      } else {
        // Rank once over everything, collapse twins, then partition by the category filter.
        const seen = new Set<string>();
        const ranked = collapseTwins(
          searchActions(searchIndex, catalog.actions, intent, (offset + limit) * 2 + 20)
        ).filter((a) => { const to = v4?.targetOf(a)?.id ?? a.id; return seen.has(to) ? false : (seen.add(to), true); }); // two old commands can be one in version 4
        // Match the category FAMILY, not the exact string: `contacts` and `contacts-v3` are
        // the same endpoints. Comparing exact names made a twin of an already-returned result
        // show up under crossCategoryHints as if it were somewhere else to look.
        const inCategory = category
          ? ranked.filter((a) => categoryFamily(a.category) === categoryFamily(category))
          : ranked;
        matchedTotal = inCategory.length;
        results = inCategory.slice(offset, offset + limit);
        if (category) {
          crossCategoryHints = ranked
            .filter((a) => categoryFamily(a.category) !== categoryFamily(category))
            .slice(0, 3)
            .map((a) => `${a.id} (${a.category})`);
        }
      }

      const notes = buildIntentGuidance(intent, category, results);
      if (include_all && category) {
        notes.push(
          `Showing ${results.length} action(s) from category "${category}"${allCategoryActions.length > results.length ? ` (use offset=${offset + results.length} to continue through ${allCategoryActions.length} total actions)` : ""}.`
        );
      }

      if (results.length === 0) {
        notes.unshift(category
          ? `No actions found for "${intent.slice(0, 100)}" in category "${category}".${crossCategoryHints.length > 0 ? " Remove the category filter to see cross-category hints." : " Try removing the category filter or using broader keywords."}`
          : `No actions found for "${intent.slice(0, 100)}". Try broader keywords or use list_categories to browse.`);
        const structuredContent = {
          results: [],
          notes,
          pagination: { offset, limit, returned: 0, total: include_all ? allCategoryActions.length : 0 },
          crossCategoryHints,
        };
        return {
          structuredContent,
          content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }],
        };
      }

      const formatted = results.map((a) => {
        // ACTION_TIPS are keyed by action id, and 14 of the 21 entries key the v2 id while
        // an untipped -v3 twin exists. Since search now prefers the v3 twin, look the tip up
        // under BOTH ids or every hand-written correction would be silently discarded.
        const tip = actionTips[a.id] ?? actionTips[twinIdOf(a, catalog.actions)];
        const risk = inferActionRisk(a, catalog.actions), old = a, target = v4?.targetOf(a);
        if (target) a = target;
        return {
          id: a.id,
          method: a.method,
          path: a.path,
          summary: a.summary,
          category: a.category,
          // A search stub carries only what the agent cannot derive from the row itself.
          // The full risk object repeated `kinds:["write"]` and the prose "POST can change
          // GHL account data." on every hit — restating the method printed two fields above,
          // for ~120 B x every result. `kind` and the confirmation flag are the signal;
          // describe_action still returns the full risk object with its notes.
          kind: risk.kinds.includes("write") ? "write" : "read",
          ...(risk.requiresConfirmation && { requiresConfirmation: true }),
          ...(a.deprecated && { deprecated: true }),
          ...(tip?.note && { note: tip.note }),
          ...(target && target !== old ? { alsoAvailableAs: old.id } : twinIdOf(a, catalog.actions) && { alsoAvailableAs: twinIdOf(a, catalog.actions) }),
          ...(compact ? {} : {
            parameters: a.parameters.map((p) => ({
              name: p.name,
              in: p.in,
              required: p.required,
              type: p.type,
              description: p.description,
              ...(p.enum && { enum: p.enum }),
            })),
            requestBody: a.requestBody
              ? { required: a.requestBody.required, schema: shorten(a.requestBody.schema, PER_HIT).form }
              : null,
            scopes: a.scopes,
          }),
        };
      });

      const structuredContent = {
        results: formatted,
        notes,
        // `total` and `nextOffset` used to be undefined in keyword mode, so they vanished
        // from the JSON and the agent could not tell whether more results existed — the same
        // tool answered with two different contracts depending on which mode it ran in.
        pagination: {
          offset,
          limit,
          returned: results.length,
          total: matchedTotal,
          hasMore: offset + results.length < matchedTotal,
          nextOffset:
            offset + results.length < matchedTotal ? offset + results.length : undefined,
        },
        crossCategoryHints,
      };

      // One copy, not two. This block used to also emit a pretty-printed JSON text duplicate
      // of structuredContent, doubling the cost of the single most-called tool.
      return {
        structuredContent,
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(structuredContent),
          },
        ],
      };
    }
  );

  // Tool 3: Execute an action
  server.registerTool(
    "execute_action",
    {
      description:
        "Execute a GHL API action by its ID. Get the action ID and required params from search_actions first. Params are a flat object and are routed automatically. Use dry_run=true to preview any non-GET action. A call that sends, publishes, charges, deletes or changes access answers with a question first and does nothing. Ask the user, and only after the user's yes send the same call with confirm=true; without that question confirm=true sends nothing. For several such calls, collect their questions first and ask the user once: one yes of the user to all of them is enough, and each call then needs its own confirm=true. Status \"unknown\" means that no answer came: it may be done, so look before you send again.",
      inputSchema: {
        action_id: z
          .string()
          .describe(
            "The action ID from search_actions, e.g. 'contacts__create-contact'"
          ),
        params: z
          .record(z.string(), z.unknown())
          .default({})
          .describe(
            "GHL parameters as a flat object; routed to path/query/header/body automatically. The result_* options are TOP-LEVEL, not part of this."
          ),
        confirm: z
          .boolean()
          .default(false)
          .describe(
            "Only after the user's yes to the question that this call returned (status confirmation_required, or a dry_run). Setting it at once sends nothing and returns the question."
          ),
        locationId: z
          .string()
          .optional()
          .describe(
            "Which configured GHL sub-account to operate on. Omit when only one is configured. Required when several are. Call list_locations to see them. An id with no configured token is refused — this server never substitutes another account's token."
          ),
        dry_run: z
          .boolean()
          .default(false)
          .describe(
            "Preview the routed method, URL path, query params, body, and risk notes; nothing is sent. For an email campaign or a social post the server first reads from GHL how many people or which accounts. Recommended before any POST, PUT, PATCH, or DELETE."
          ),
        result_filter: z
          .string()
          .max(100)
          .optional()
          .describe(
            "Keyword filter over string fields in returned items (case-insensitive)."
          ),
        result_fields: z
          .string()
          .max(500)
          .optional()
          .describe(
            "Comma-separated fields to keep, e.g. 'id,name'. Applies to list items and to single records."
          ),
        result_offset: z
          .number()
          .int()
          .min(0)
          .default(0)
          .describe(
            "Start index for paginating array responses."
          ),
        result_limit: z
          .number()
          .int()
          .min(0)
          .max(100)
          .optional()
          .describe(
            "Max items to return from array responses. Use 0 for count-only (returns total + field names without data). E.g. result_limit=10 for first page, result_offset=10 result_limit=10 for second page."
          ),
      },
      annotations: { openWorldHint: true },
    },
    releasing(async ({ action_id, params, confirm, dry_run, locationId, result_filter, result_fields, result_offset, result_limit }, extra, taken) => {
      const arrived = now();
      const asRule = actionById.has(action_id) ? null : v4?.asRule(action_id, params), action = asRule?.action ?? actionById.get(action_id);
      if (asRule) params = asRule.params;
      if (!action) {
        const structuredContent = buildExecuteStructured({
          action: null,
          status: "error",
          ok: false,
          error: `Unknown action: ${quote(action_id, 100)}. Use search_actions to find valid action IDs.`,
        });
        return {
          isError: true,
          structuredContent,
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(structuredContent, null, 2),
            },
          ],
        };
      }

      // LLMs sometimes nest result_* params inside params — rescue them
      if ("result_filter" in params) {
        if (!result_filter) result_filter = String(params.result_filter);
        delete params.result_filter;
      }
      if ("result_fields" in params) {
        if (!result_fields) result_fields = String(params.result_fields);
        delete params.result_fields;
      }
      if ("result_offset" in params) {
        if (!result_offset) result_offset = Number(params.result_offset) || 0;
        delete params.result_offset;
      }
      if ("result_limit" in params) {
        if (result_limit == null) {
          const n = Number(params.result_limit);
          if (n >= 0) result_limit = n;
        }
        delete params.result_limit;
      }

      // ── multi sub-account resolution ────────────────────────────────────────────────
      // Pick the token, inject the location the way THIS action expresses it, and refuse
      // outright when the action carries no location at all and the binding is unproven.
      let selectedAccount: { id: string; name: string; token: string } | null = null;
      if (isAbsent(locationId)) locationId = undefined;
      if (accounts) {
        try {
          selectedAccount = accounts.resolve(locationId);
        } catch (err) {
          const structuredContent = {
            action: { id: action.id },
            status: "error",
            ok: false,
            error: err instanceof Error ? err.message : "Could not resolve a sub-account",
            nextStep: "Call list_locations, then retry with an explicit locationId.",
          };
          return {
            isError: true,
            structuredContent,
            content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }],
          };
        }

      }
      // A server with one token cannot choose, but under a limit it knows: the account asked for, or the only allowed one.
      const selectedId = selectedAccount?.id
        ?? (tokenLimit ? (locationId ? (tokenLimit.has(locationId) ? locationId : null) : tokenLimit.size === 1 ? [...tokenLimit][0] : null) : null);

      // A blank selector says nothing; sent as it is it could mean "all".
      const shape = locationShapeOf(action);
      for (const name of [...selectorsOf(action).map((s) => s.name), "locationId", ...(shape === "altId" ? ["altType"] : [])]) if (name in params && isAbsent(params[name])) delete params[name];
      // The executor routes by the catalog's `in`, and anything undeclared falls through to the body, so one
      // assignment covers a query, a path and a body-only location.
      // A server with one token puts in the account that the agent asked for, so that HighLevel sees it too.
      const chosen = selectedId ?? locationId;
      if (chosen && shape === "locationId") params.locationId ??= chosen;
      if (chosen && shape === "altId") { params.altId ??= chosen; params.altType ??= "location"; }
      // A page that names both locationId and altId, and an altType that can only be "location" (catalog-overrides.ts).
      else if (chosen && action.parameters.some((p) => p.name === "altType" && p.enum?.length === 1)) { params.altId ??= chosen; params.altType ??= "location"; }
      if (params.altId !== undefined && action.parameters.some((p) => p.name === "altType" && p.enum?.length === 1)) params.altType ??= "location";

      // Judged on the final call, after every default and before anything leaves (account-limit.ts).
      const allowed = accounts?.allowedIds ?? tokenLimit;
      // The request of version 4 is made once here, before every check, and only this one can go out. A call under an old name whose old
      // request cannot be built is refused as ever. Under a new name the old request may lack the account, which version 4 does not take:
      // then the checks look at the request of version 4 itself, and an account that nobody named is an unknown one, not a good one.
      const old = sentParts(action, params, catalog.baseUrl);
      let wired = old || asRule ? v4?.wire(action, params) ?? null : null, onThree = "";
      // A call under an old name that version 4 cannot do in the same way keeps its version 3 request. Decided here, so every check and every question speaks of the request that goes out.
      if (wired && old && !asRule) { const why = wired.refuse ?? v4!.stays(action, params); if (why) { wired = null; onThree = why; } }
      const sent = old ?? (wired && wired.refuse === undefined ? sentParts(wired.action, wired.params, catalog.baseUrl) : null);
      const problem = accountLimitProblem({ action, params, sent,
        selectedId, pinned: shape === "locationId", requestedId: accounts ? null : locationId, allowed, outside: accounts?.outsideIds ?? new Set() });
      if (problem) {
        const structuredContent = { action: { id: action.id }, status: "error", ok: false, error: `${problem} Nothing was sent.`,
          nextStep: "Correct the sub-account ids in the call, or ask the person who set up this folder to widen its limit." };
        return { isError: true, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }] };
      }

      const newer = asRule ? v4!.onlyInV4(action_id, action, params) : [];
      if (newer.length) {
        const structuredContent = buildExecuteStructured({ action: null, status: "error", ok: false,
          error: `This server sends ${action.category.replace(/-v\d+$/, "")} on version 3 of HighLevel's API, and ${newer.map((n) => quote(n, 40)).join(", ")} ${newer.length === 1 ? "exists" : "exist"} only in version 4. Nothing was sent. describe_action ${action.id} shows what version 3 takes.` });
        return { isError: true, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }] };
      }

      let risk = inferCallRisk(action, params, catalog.actions);
      const stray = strayKey(action, params), keyName = keyHeaderOf(action);
      const oddKey = keyName && params[keyName] !== undefined && (typeof params[keyName] !== "string" || isAbsent(params[keyName]));
      if (stray || oddKey) {
        const structuredContent = buildExecuteStructured({ action: summarizeAction(action, risk), status: "error", ok: false,
          error: `${oddKey ? `${keyName} must be one line of plain text` : keyName ? `The key of this command is called ${keyName}, not ${stray}` : `This command takes no Idempotency-Key: its page names none, and the key would land in the request body`}. Nothing was sent.` });
        return { isError: true, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }] };
      }

      // A value that version 4 cannot carry stops the call before anybody is asked.
      const asSent = (p: Record<string, unknown>) => {
        const w = wired ? v4!.wire(action, p) : null;
        if (w && w.refuse !== undefined) throw new Error(`${w.refuse} Nothing was sent.`);
        // Another call has learned in the meantime that this service is not open on version 4. What was asked about is not what would go out now.
        if (wired && !w && writes) throw new Error("HighLevel's API version 4 is not open for this service, so it went back to version 3 while this call was on its way. Nothing was sent. Send the same call again: its question shows the request of version 3.");
        return w ?? { action, params: p };
      };
      if (wired && wired.refuse !== undefined) {
        const structuredContent = buildExecuteStructured({ action: summarizeAction(action, risk), status: "error", ok: false, error: `${wired.refuse} Nothing was sent.` });
        return { isError: true, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }] };
      }
      // The question first, a lost answer, one key per send: sends.ts.
      // From the request itself, not from the parameters: the question must speak of the very values that go out.
      let values: Record<string, unknown> = params, unbuilt: string | null = null;
      try { values = sentValues(action, params, catalog.baseUrl); } catch (e) {
        unbuilt = (e as Error).message.slice(0, 300);
        // Under a version 4 name the old request may lack the account, and nothing else. Then the question speaks of its other values, as they go out.
        if (asRule && sent && params.locationId === undefined) try { const { locationId: _none, ...rest } = sentValues(action, { ...params, locationId: "none" }, catalog.baseUrl); values = rest; unbuilt = null; } catch { /* something else is missing too: refused below */ }
      }
      // The account that the request itself names. When another one was chosen, the token or the question would speak of the wrong one.
      const named = accountInRequest(action, values), says = named.id ?? named.loose, other = named.conflict ?? (chosen && says !== undefined && says !== chosen ? `${quote(chosen, 64)} was chosen, but ${quote(named.field, 64)} names ${quote(says, 64)}` : null);
      if (named.odd || other) {
        const structuredContent = { action: { id: action.id }, status: "error", ok: false, error: `${named.odd ?? `Conflicting locations: ${other}`}. Nothing was sent.`, nextStep: selectorsOf(action).some((s) => s.name === "location_id") ? "Name one sub-account: pass locationId at the top level, and the same id as location_id in params. This command needs both." : "Name one sub-account: pass locationId at the top level, and leave it out of params." };
        return { isError: true, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }] };
      }
      // Version 4 often takes no account in the request: then HighLevel does not compare it with the token, so the server does.
      let unsaid = !!wired && wired.refuse === undefined && named.id !== undefined && !accountInRequest(wired.action, sentValues(wired.action, wired.params, catalog.baseUrl)).id;
      // A request that names no account acts where the token belongs, or its object. Is that the one that was meant?
      const meantId = selectedId ?? locationId ?? named.loose ?? (named.inner || unsaid ? named.id : undefined), apiToken = selectedAccount?.token ?? getToken();
      const placed = (n: typeof named) => accountOf({ action, named: n, meant: meantId, name: selectedAccount?.name, token: apiToken, limited: !!allowed, accounts, proofs });
      let place: Awaited<ReturnType<typeof placed>> = sent ? await placed(unsaid ? { ...named, inner: true } : named) : {};
      // The old request names the account, and that of version 4 cannot, also when the call came under its new name. A token that is not proven to be the one of this account (an agency has one for all) sends the old request, as it always did.
      // Under the new name that way is closed where the old request would do something else than the new page says (it clears a value, it replaces a list).
      if (unsaid && old && (place.refuse !== undefined || place.unknown) && !(asRule && (v4!.onlyInV4(action_id, action, params, true).length || v4!.stays(action, params)))) { wired = null; unsaid = false; onThree = "version 4 takes the sub-account of the token, and nobody can say that this token belongs to it"; place = await placed(named); }
      if (place.refuse !== undefined) {
        const structuredContent = { action: { id: action.id }, status: "error", ok: false, error: place.refuse, nextStep: place.next };
        return { isError: true, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }] };
      }
      // Nobody can say in which account a change would land: that is for a person to decide, for each call.
      const unknownPlace = place.unknown;
      if (unknownPlace && risk.kinds.includes("write") && !risk.requiresConfirmation) risk = { ...risk, level: "high", requiresConfirmation: true };
      const requiresConfirmation = requiresActionConfirmation(risk);
      const writes = requiresConfirmation || risk.kinds.includes("write");
      const did = risk.kinds.includes("external_send") ? "sent" : "done";
      const own = sends.isOwn(action, params);
      const call: Call = {
        arrived, route: routeOf(action), params,
        account: JSON.stringify([selectedId ?? locationId ?? null, params.companyId ?? null, ...selectorsOf(action).map((s) => params[s.name] ?? null)]),
        reason: requiresConfirmation ? reachOf(action, values, risk, catalog.actions, own) : null,
        strict: !requiresConfirmation || ((!!unknownPlace || needsOwnYes(action, values, risk, catalog.actions)) && !own),
      };
      // The same request under two names is one call: a yes, a lost answer and a key of the one count for the other.
      if (wired && wired.refuse === undefined && wired.action !== action) call.same = { route: routeOf(wired.action), params: wired.params, account: selectedId ?? "the one token" };
      const signal = extra?.signal;
      const keyHeader = writes ? keyName : undefined;
      if (keyHeader) { call.keyHeader = keyHeader; if (params[keyHeader] !== undefined) call.ownKey = (params[keyHeader] as string).trim(); }
      const used = sends.keyOfAnother(call);
      if (used !== null) {
        const structuredContent = buildExecuteStructured({ action: summarizeAction(action, risk), status: "error", ok: false,
          error: `The ${keyHeader} ${quote(call.ownKey)} went out at ${clock(used)} with another call, so GHL would give the answer of that one or refuse. Use a new key, or leave it out: the server sets one. Nothing was sent.` });
        return { isError: true, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }] };
      }
      const stop = (status: string, more: { note: string } | { error: string }) => {
        const structuredContent = buildExecuteStructured({ action: summarizeAction(action, risk), status, ok: false, ...more });
        return { ...("error" in more && { isError: true as const }), structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }] };
      };
      const declined = () => stop("declined", { note: "The person said no to this call in the form of their client. Nothing was sent. Do not send it again unless they ask for it." });
      const unanswered = () => stop("not_answered", { note: "Nobody answered the form that this call opened in the client. Nothing was sent. Tell the user, and send the call again only when they are there." });
      const group = deps.askPerson && requiresConfirmation && !call.strict && !dry_run ? sends.groupOf(call) : null;
      if (writes && !dry_run) for (let first: Promise<unknown> | undefined; (first = sends.claimed(call) ?? (group ? forms.get(group) : undefined)); ) {
        const said = await first;
        if (said === "no") return declined();
        if (said === "nothing") return unanswered();
      }
      const kept = writes && !dry_run ? sends.shared(call, signal) : null;
      const before = writes ? sends.before(call) : null;
      // With GHL_ASK_PERSON the agent's confirm=true is no yes. The call is claimed now, so that the same one waits for the answer too.
      const person = requiresConfirmation && !kept ? deps.askPerson : undefined, openYes = person && !dry_run ? sends.openYes(call) : null, byPerson = !!person && !dry_run && !openYes;
      let settle: ((said: Said | "again") => void) | undefined;
      if (byPerson && group) {
        const form = new Promise<Said | "again">((done) => { settle = (said) => { if (forms.get(group) === form) forms.delete(group); done(said); }; });
        forms.set(group, form);
        taken.push({ giveBack() {}, release: () => settle!("again") });
      }
      const usedUp = writes ? sends.usedUp(call) : 0;
      let ticket = openYes ?? (byPerson ? sends.byPerson(call) : person ? null : writes && !dry_run && !kept ? sends.take(call, confirm) : null), asks = requiresConfirmation;
      if (ticket) taken.push(ticket);

      // The selected account's token when multi-account is configured; otherwise the single connection token.
      const opts = rateBudget ? { budget: rateBudget, key: selectedAccount?.id ?? "single" } : {};
      // What only GHL can say: how many people, which accounts (question.ts). A repeat of a lost send with its key goes on without
      // it for as long as the ticket of that first send holds. A yes to a later question is checked like any other.
      const repeat = !!before?.key && !!ticket && ticket.askedAt! <= before.at;
      // The account that the call speaks of, chosen by the server or named by the agent; what a read shows must belong to it.
      // An account that the agent only asked for, and that no field of the request carries, is not known to be the one of the token.
      const here = (named.inner || unsaid) && unknownPlace ? undefined : named.id ?? (unknownPlace ? undefined : selectedId ?? place.known?.id), asked = here ? undefined : meantId, hereName = selectedAccount?.name ?? place.known?.name;
      const question = kept || repeat ? undefined : questionFor(action) ?? (byPerson ? objectQuestion(action, catalog.actions, here ?? asked) : undefined);
      const meant = here ?? asked, ours = (id: string) => (meant ? id === meant : !allowed || allowed.has(id));
      const { agency } = named, where = whereItActs(here, hereName, agency, asked, unknownPlace), told = here ?? agency;
      let brief: Brief | Adds | null = null, remark: string | undefined;
      const lostAt = before?.lost ? `The same call went out at ${clock(before.at)} and its answer was lost, so it may be ${did} already.` : "";
      const readGhl: Read = async (id, p, timeoutMs) => {
        const a = actionById.get(id);
        if (!a || !apiToken) return { status: 0, data: a ? "there is no GHL API token" : `${id} is not in the catalogue` };
        try { return await executeAction(a, p, apiToken, catalog.baseUrl, { ...opts, ...(timeoutMs && { timeoutMs }) }); } catch (e) { return { status: 0, data: (e as Error).message }; }
      };
      if (question) {
        const no = unbuilt ?? question.refuse?.(values, now());
        const said = no ? { refuse: no } : !requiresConfirmation ? null : ticket && !byPerson ? await question.again?.(values, readGhl, now(), ticket.shown as Brief) ?? null : await question.ask(values, readGhl, now(), ours);
        if (said && "remark" in said) remark = said.remark;
        else if (said && "noNeed" in said) { if (!unknownPlace) { asks = false; call.reason = null; call.strict = true; if (!dry_run) ticket = sends.take(call, confirm); if (ticket) taken.push(ticket); } }
        else brief = said;
        if (brief?.refuse !== undefined) {
          ticket?.giveBack();
          const structuredContent = buildExecuteStructured({ action: summarizeAction(action, risk), status: "error", ok: false, error: [brief.refuse, "Nothing was sent.", lostAt && `${lostAt} Look first: ${lookFor(action, params, catalog.actions)}.`].filter(Boolean).join(" ") });
          return { isError: true, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }] };
        }
        if (brief && !byPerson) ticket = null; // asked again
      }
      // The names of version 4 are known too, so that a new field is shown and not only counted.
      const spoken = wired && wired.refuse === undefined && wired.action !== action ? withNames(action, wired.action) : action;
      // An id that only the address of version 4 has, such as the knowledge base beside its file.
      const spokenValues = spoken === action ? values : { ...values, ...Object.fromEntries(spoken.parameters.filter((p) => p.in === "path" && values[p.name] === undefined && params[p.name] !== undefined).map((p) => [p.name, params[p.name]])) };
      const words = () => `${(brief?.says ? [brief.says, alsoHolds(spoken, spokenValues, brief.spoken ?? [], brief.says, told)] : [risk.notes[0], brief?.adds, holds(spoken, spokenValues, told)]).filter(Boolean).join(" ")}`;
      const earlier = () => [
        before?.lost && `${lostAt} ${before.key ? "It carries the same key again, so GHL gives the first result and does not do it twice." : `Look first: ${lookFor(action, params, catalog.actions)}.`}`,
        before?.done && asks && `The same call was ${did} at ${clock(before.at)}. ${before.sameKey ? "It carries the same key again, so GHL gives the first result and does nothing new. To do it once more, leave the key out." : "A yes now does it once more."}`];
      if (byPerson && asks) {
        if (!person.can()) return stop("error", { error: `This server runs with GHL_ASK_PERSON=1: a person must say yes to this call in a form of their client, and this client cannot show one. Nothing was sent. ${SWITCH_OFF}` });
        for (let open = true; open; ) {
          const byClass = risk.raised && risk.kinds.includes("billing") ? "money" : risk.raised ? "send" : classIn(action, values), kind = !byClass || byClass === "read" ? "send" : byClass;
          const back = bringsBack(action, catalog.actions), others = call.strict ? 0 : MOST_PER_YES - 1, differ = mayDiffer(action, own);
          const said = await person!.ask(formText({ action: spoken, values: spokenValues, id: told, where, what: risk.notes[0], brief, costs: kind === "money" || /\/conversations\/messages\/?$/.test(action.path),
            head: formHead({ action: spoken, values: spokenValues, brief, name: hereName, id: here, told, agency, asked, unknown: !!unknownPlace, what: risk.notes[0], kind, restores: !!back, more: others }),
            after: [callBack(kind, back, action), others > 0 && !!differ && `Your yes covers this call and up to ${others} more in this sub-account within 30 minutes. Only ${differ.join(", ")} may differ in them.`,
              usedUp > 0 && `${usedUp} such calls went out under your last yes.`, ...earlier()] }), signal);
          if (said !== "yes") { settle?.(said); return said === "no" ? declined() : unanswered(); }
          // The world may have changed while the form was open: a group that has grown asks again, with the new number.
          const more: Brief | GoOn | null = brief?.says ? await questionFor(action)?.again?.(values, readGhl, now(), brief) ?? null : null;
          open = false;
          if (more && "remark" in more) remark = more.remark;
          else if (more?.refuse !== undefined) return stop("error", { error: `${more.refuse} Nothing was sent.` });
          else if (more) { brief = more; open = true; }
        }
        ticket = sends.granted(call, ticket!, brief ?? undefined);
        settle?.("yes");
      }
      if (dry_run || (writes && !kept && !ticket)) {
        try {
          const key = keyHeader && sends.key(call);
          const out = asSent(key ? { ...params, [keyHeader!]: key } : params);
          const preview = { ...previewActionRequest(out.action, out.params, catalog.baseUrl), ...(v4 && { version: out.action.versionHeader }) };
          const status = dry_run ? "dry_run" : "confirmation_required";
          const lost = before?.lost, may = mayDiffer(action, own);
          const note = [
            asks && `Confirmation required before execution. ${where} ${words()}`,
            onThree && `It goes out on version 3 of HighLevel's API: ${onThree.replace(/\.$/, "")}.`,
            ...earlier(),
            asks && usedUp > 0 && `${usedUp} such calls went out under the last yes, and one yes covers no more. Tell the user the number, and ask whether to go on.`,
            asks && confirm && !dry_run && !lost && !brief?.changed && !usedUp && "confirm=true came before anybody can have read this question, so nothing was sent.",
            asks && !call.strict && may && `One yes covers up to ${MOST_PER_YES} calls of this command in this sub-account for 30 minutes. Only ${may.join(", ")} may differ between them, so show the user ${may.length > 1 ? "these" : "this"} for every call that you plan, all of them. Then send confirm=true with each.`,
            asks && person ? "Send the call without asking first: it opens a form in the client, and the person answers there."
              : asks ? "Ask the user. Only after their yes, call execute_action again with the same action_id and params plus confirm=true."
              : lost ? "Only when it is not done, call execute_action again with the same action_id and params plus confirm=true."
              : "Dry run only. No request was sent to GHL.",
          ].filter(Boolean).join(" ");
          if (writes && !(person && asks)) sends.ask(call, brief ?? undefined); // a preview takes no yes of a person away
          const structuredContent = buildExecuteStructured({
            action: summarizeAction(action, risk),
            status,
            ok: false,
            data: preview,
            note,
          });
          return {
            structuredContent,
            content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }],
          };
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message.slice(0, 200) : "Unknown error";
          const structuredContent = buildExecuteStructured({
            action: summarizeAction(action, risk),
            status: "error",
            ok: false,
            error: msg,
          });
          return {
            isError: true,
            structuredContent,
            content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }],
          };
        }
      }

      if (!apiToken) {
        const structuredContent = buildExecuteStructured({
          action: summarizeAction(action, risk),
          status: "error",
          ok: false,
          error: "No GHL API token found. Pass your token via the X-GHL-Token header, Authorization: Bearer <token> (remote), or GHL_API_TOKEN env var (local).",
        });
        ticket?.giveBack();
        return {
          isError: true,
          structuredContent,
          content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }],
        };
      }

      if (!rateBudget && rateLimiter && !kept && !rateLimiter.check()) {
        ticket?.giveBack();
        const structuredContent = buildExecuteStructured({
          action: summarizeAction(action, risk),
          status: "rate_limited",
          ok: false,
          error: "Rate limit exceeded (max 60 execute calls per minute). Please wait before retrying.",
        });
        return {
          isError: true,
          structuredContent,
          content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }],
        };
      }

      try {
        // Under a limit, a call that takes only an object's id goes on when a read shows the object in the chosen account.
        const notOurs = allowed && selectedId && !kept && needsOwnerCheck(action) ? await ownerProblem(action, params, selectedId, apiToken, catalog, opts) : null;
        if (notOurs || (!kept && signal?.aborted)) ticket?.giveBack();
        if (notOurs) {
          const structuredContent = buildExecuteStructured({ action: summarizeAction(action, risk), status: "error", ok: false,
            error: `GHL_ALLOWED_LOCATIONS limits this server, and this call does not show whose object it changes. ${notOurs} The change was not sent.` });
          return { isError: true, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }] };
        }
        // An old command named the contact beside its note. Version 4 takes the note alone, so the server looks that they belong together.
        const pair = !kept && writes && wired ? v4?.pairOf(action, params) : null, holdsPair = (data: unknown, p: { objectKey: string; recordId: unknown }) => { const body = data as Record<string, any> | null, relations = (body?.note ?? body)?.relations; return Array.isArray(relations) && relations.some((r) => r?.objectKey === p.objectKey && r?.recordId === p.recordId); };
        if (pair) {
          const seen = await executeAction(pair.read, pair.params, apiToken, catalog.baseUrl, opts);
          if (v4!.notOpen(pair.read, seen)) { ticket?.giveBack(); return stop("error", { error: "HighLevel's API version 4 is not open for notes yet. Nothing was changed. From now on notes go out on version 3: send the same call again." }); }
          if (seen.status >= 300 || !holdsPair(seen.data, pair)) {
            ticket?.giveBack();
            const structuredContent = buildExecuteStructured({ action: summarizeAction(action, risk), status: "error", ok: false,
              error: `${seen.status >= 300 ? `The note could not be read (HTTP ${seen.status || "none"}), so nobody knows if it belongs to this ${pair.objectKey}.` : `This note does not belong to the ${pair.objectKey} ${quote(pair.recordId, 64)}.`} Nothing was changed.` });
            return { isError: true, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }] };
          }
        }
        if (!kept && signal?.aborted) throw new Error("The call was stopped before anything was sent.");
        // The last step before the send: the form may have been open for minutes, and reads take time. A time can be in the past now.
        const late = ticket && !kept ? question?.refuse?.(values, now()) : null;
        if (late) {
          ticket!.giveBack();
          const structuredContent = buildExecuteStructured({ action: summarizeAction(action, risk), status: "error", ok: false, error: `${late} Nothing was sent.` });
          return { isError: true, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }] };
        }
        const key = keyHeader && !kept ? sends.key(call) : undefined;
        const outgoing = key ? { ...sends.paramsFor(call), [keyHeader!]: key } : params;
        if (wired && writes && !v4!.wire(action, outgoing)) ticket?.giveBack();
        const out = asSent(outgoing), area = out.action.category.replace(/-v\d+$/, ""); let closed = "", again3 = false;
        const run = async (o: ExecuteOptions) => {
          const first = await executeAction(out.action, out.params, apiToken, catalog.baseUrl, o);
          if (!v4?.notOpen(out.action, first)) return first;
          // HighLevel refuses the version and not the call: nothing was done. A read goes on by itself. A write does not: on version 3 it is another request, so it gets
          // its own preview and its own yes.
          if (!old || out.action === action) closed = `HighLevel's API version 4 is not open for ${area} yet. Nothing was done.${out.action === action ? " This command exists only there." : " On version 3 this call has to name the sub-account: pass locationId."}`;
          else if (writes) closed = `HighLevel's API version 4 is not open for ${area} yet. Nothing was done. From now on this service goes out on version 3: send the same call again${requiresConfirmation ? " without confirm, and ask the user again: its question shows the request of version 3" : ""}.`;
          else if (v4!.onlyInV4(out.action.id, action, params).length) closed = `HighLevel's API version 4 is not open for ${area} yet, and version 3 does not have ${v4!.onlyInV4(out.action.id, action, params).map((n) => quote(n, 40)).join(", ")}. Nothing was read. Leave it out, and send the call again.`;
          else { closed = `HighLevel's API version 4 is not open for ${area} yet, so this went out on version 3.`; again3 = true; return executeAction(action, outgoing, apiToken, catalog.baseUrl, o); }
          return { ...first, status: 400 }; // a 501 would count as "nobody knows"
        };
        let { result, unknown } = kept ? await kept.outcome
          : ticket ? await sends.send(call, ticket, key, signal, () => run({ ...opts, timeoutMs: WRITE_TIMEOUT_MS }))
          : { result: await run(opts), unknown: false };
        const version = v4Notes(action, again3 ? action : out.action, result, writes);
        // The old request may lack the account that version 4 does not take: then there is nothing to ask again.
        if (version.retry && !old) { version.retry = false; version.note = version.note!.replace("so this read went out on version 3", "so nothing was read"); }
        const lost3 = version.retry ? v4!.onlyInV4(out.action.id, action, params, true) : [];
        if (lost3.length) { version.retry = false; version.note = version.note!.replace("so this read went out on version 3", `and version 3 does not have ${lost3.map((n) => quote(n, 40)).join(", ")}, so nothing was read`); }
        if (closed) version.note = [closed, again3 ? undefined : version.note].filter(Boolean).join(" ");
        if ("note" in out && out.note) version.note = [version.note, out.note].filter(Boolean).join(" ");
        // A read may be asked again on version 3, and the answer says so. A write never is.
        if (version.retry) { result = await executeAction(action, params, apiToken, catalog.baseUrl, opts); }
        const askedFor = !writes && wired && !again3 && !version.retry && result.status < 300 ? v4?.pairOf(action, params) : null;
        if (askedFor && !holdsPair(result.data, askedFor)) return stop("error", { error: `This note does not belong to the ${askedFor.objectKey} ${quote(askedFor.recordId, 64)}.` });
        const rateLimit = result.rateLimit;
        const again = kept?.running ? `The same call was on its way since ${clock(kept.at)}. This is its answer, and nothing was sent twice.` : kept ? `Already sent at ${clock(kept.at)}: the client had stopped waiting for this answer. Nothing was sent again.` : undefined;
        if (unknown) {
          const sentKey = sends.before(call)?.key;
          const structuredContent = buildExecuteStructured({ rateLimit, action: summarizeAction(action, risk), status: "unknown", ok: false, data: result.data,
            note: [again, remark, `Nobody knows if it was ${did}.`, sentKey
              ? `Send the same call again${requiresConfirmation && !person ? " with confirm=true" : ""}: it carries the same key (${keyHeader}: ${sentKey}), so GHL gives the first result and does not do it twice.`
              : `Look first: ${lookFor(action, params, catalog.actions)}. A list can show it late: wait a moment and look twice. Send again only when it is not there.`].filter(Boolean).join(" ") });
          return { structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }] };
        }

        let data = result.data;
        let filter: { term: string; matched: number; total: number } | null = null;
        let pagination: { offset: number; showing: number; total: number } | null = null;
        const actionNote = [again, remark, unknownPlace && where.replace(/:$/, "."), version.note, onThree && `This went out on version 3 of HighLevel's API: ${onThree.replace(/\.$/, "")}.`, actionTips[action.id]?.note].filter(Boolean).join(" ") || undefined;

        // Apply result_filter to narrow array responses
        if (result_filter && typeof data === "object" && data !== null) {
          const filtered = filterResponseData(data, result_filter);
          if (filtered.total > 0) {
            data = filtered.data;
            filter = { term: result_filter, matched: filtered.matched, total: filtered.total };
          }
        }

        // Apply pagination to slice array responses
        const needsPagination = result_offset > 0 || result_limit != null;
        if (needsPagination && typeof data === "object" && data !== null) {
          // Count-only mode: result_limit=0 returns just the count
          if (result_limit === 0) {
            const countInfo = countArrayItems(data);
            const countResponse = countInfo.total > 0
              ? { totalItems: countInfo.total, fieldsPerItem: countInfo.sampleKeys }
              : data;
            const structuredContent = buildExecuteStructured({
              rateLimit,
              action: summarizeAction(action, risk),
              status: result.status,
              ok: result.status >= 200 && result.status < 300 && !version.failed,
              data: countResponse,
              note: actionNote,
              filter,
              pagination: { offset: result_offset, showing: 0, total: countInfo.total },
            });
            return {
              structuredContent,
              content: [{
                type: "text" as const,
                text: JSON.stringify(structuredContent, null, 2),
              }],
            };
          }

          const paged = paginateResponseData(data, result_offset, result_limit);
          if (paged.total > 0) {
            data = paged.data;
            pagination = { offset: paged.offset, showing: paged.showing, total: paged.total };
          }
        }

        // Apply field projection to reduce item size
        if (result_fields && typeof data === "object" && data !== null) {
          data = projectResponseFields(data, result_fields);
        }

        const header = buildResponseHeader(action.method, action.path, result.status, actionNote, filter, pagination);
        const maxOutputLen = 8000 - header.length;

        let output: string;
        if (typeof data === "string") {
          output = truncateString(data, maxOutputLen);
        } else if (needsPagination && pagination) {
          // Pagination is active — avoid silent item drops from smart truncation.
          // Use compact JSON if pretty doesn't fit; only hard-truncate as last resort.
          const pretty = JSON.stringify(data, null, 2);
          if (pretty.length <= maxOutputLen) {
            output = pretty;
          } else {
            const compact = JSON.stringify(data);
            if (compact.length <= maxOutputLen) {
              output = compact;
            } else {
              output = truncateString(compact, maxOutputLen)
                + `\nTip: use result_fields to reduce item size, or a smaller result_limit.`;
            }
          }
        } else {
          output = smartStringify(data, maxOutputLen);
        }

        const structuredContent = buildExecuteStructured({
              rateLimit,
          action: summarizeAction(action, risk),
          status: result.status,
          ok: result.status >= 200 && result.status < 300 && !version.failed,
          data,
          note: actionNote,
          filter,
          pagination,
        });
        return {
          structuredContent,
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                ...structuredContent,
                data: toTextFallbackData(data, output),
              }, null, 2),
            },
          ],
        };
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message.slice(0, 200) : "Unknown error";
        const structuredContent = buildExecuteStructured({
          action: summarizeAction(action, risk),
          status: "error",
          ok: false,
          error: msg,
        });
        return {
          isError: true,
          structuredContent,
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(structuredContent, null, 2),
            },
          ],
        };
      }
    })
  );
}

// ── Response filtering ─────────────────────────────────────────────

export function buildCatalogData(catalog: Catalog) {
  // Action lookup map (O(1) instead of linear scan)
  const actionById = new Map(
    catalog.actions.map((a) => [a.id, a])
  );

  // Pre-computed category summary
  const counts: Record<string, number> = {};
  for (const action of catalog.actions) {
    counts[action.category] = (counts[action.category] || 0) + 1;
  }
  // 38 of the 42 "-v3" categories are a duplicate of a base category, so a bare list of 83
  // made an agent browsing categories choose between `contacts` and `contacts-v3` with no
  // basis. Pair them on one line instead, and state the real number of distinct operations.
  const distinctOps = new Set(catalog.actions.map((a) => `${a.method} ${a.path}`)).size;
  const names = new Set(Object.keys(counts));
  const lines: string[] = [];
  for (const cat of [...names].sort((a, b) => a.localeCompare(b))) {
    if (cat.endsWith("-v3") && names.has(cat.slice(0, -3))) continue; // folded into its base
    const twin = `${cat}-v3`;
    // The "+v3" marker is explained once in the header rather than repeated 38 times —
    // spelling it out per line cost more bytes than the 83-line list it replaced.
    lines.push(
      names.has(twin) ? `${cat}: ${counts[cat]} (+v3)` : `${cat}: ${counts[cat]}`
    );
  }
  const categorySummary =
    `${distinctOps} distinct operations across ${lines.length} categories. "(+v3)" means the same endpoints are also published under <category>-v3; search returns one row per operation and names the other id.\n\n` +
    lines.join("\n");

  return { actionById, categorySummary };
}

function buildResponseHeader(
  method: string,
  path: string,
  status: number,
  note: string | undefined,
  filter: { term: string; matched: number; total: number } | null,
  pagination: { offset: number; showing: number; total: number } | null
): string {
  let header = `${method} ${path} → ${status}`;
  if (note) header += `\nNote: ${note}`;
  if (filter) {
    header += `\nFiltered: ${filter.matched} of ${filter.total} items matching "${filter.term}"`;
  }
  if (pagination) {
    const start = pagination.offset + 1;
    const end = pagination.offset + pagination.showing;
    header += `\nShowing items ${start}-${end} of ${pagination.total}`;
  }
  header += "\n\n";
  return header;
}

function buildIntentGuidance(
  intent: string,
  category: string | undefined,
  results: CatalogAction[]
): string[] {
  const normalized = intent.toLowerCase();
  const notes: string[] = [];
  const pushNote = (note: string) => {
    if (!notes.includes(note)) notes.push(note);
  };

  const mentionsConversationAi =
    normalized.includes("conversation ai") ||
    normalized.includes("conversation bot") ||
    normalized.includes("conversation bots") ||
    normalized.includes("conversation agent") ||
    normalized.includes("conversation agents");
  if (mentionsConversationAi) {
    pushNote(
      "Conversation AI agents, their actions, follow-ups, working hours and settings are in the public API (conversation-ai-v3__*). The newer features (outbound agents, campaigns, rich replies, multi-LLM, MCP servers) are configured through GHL's internal builder, not the public API. The voice-ai endpoints are a different product surface."
    );
  }

  const asksForWorkflowInternals =
    normalized.includes("workflow") &&
    /(step|steps|trigger|triggers|condition|conditions|detail|details|ai agent|ai agents)/.test(normalized);
  if (asksForWorkflowInternals || category === "workflows") {
    pushNote(
      `GHL's public Workflows API is workflows-v3__* (create, get and update the definition, publish, search, logs). ${WORKFLOWS_ACCESS} Without it only the workflow list (workflows__get-workflow) is public.`
    );
  }

  const asksForPipelineWrites =
    (normalized.includes("pipeline") || normalized.includes("stage")) &&
    /(create|add|update|edit|delete)/.test(normalized);
  if (asksForPipelineWrites) {
    pushNote(
      "Pipelines and stages are now writable via the API (added 2026-06-26): opportunities-v3__create-pipeline, opportunities-v3__update-pipeline, and opportunities-v3__delete-pipeline. Deleting a pipeline permanently removes every opportunity in it."
    );
  }

  const v3Bases = new Set(
    results
      .filter((result) => result.category.endsWith("-v3"))
      .map((result) => result.category.slice(0, -3))
  );
  const mixesV2AndV3 = results.some((result) => v3Bases.has(result.category));
  if (mixesV2AndV3) {
    pushNote(
      "Results include both legacy (v2) and v3 variants of the same API. Categories ending in -v3 are GHL API v3 (Version header v3, camelCase params) — prefer them; the unsuffixed twin is the older spec kept for compatibility."
    );
  }

  if (
    normalized.includes("template") &&
    /(create|add|new)/.test(normalized) &&
    (normalized.includes("sms") || normalized.includes("email"))
  ) {
    pushNote(
      "Email templates CAN be created via the API: emails-v3__create-email-template / emails-v3__import-email-template (GHL marks the older emails__create-template builder endpoint deprecated). SMS template creation has no public endpoint — /locations/{locationId}/templates supports list and delete only."
    );
  }

  if (
    normalized.includes("sender domain") ||
    normalized.includes("a2p") ||
    normalized.includes("signing key") ||
    normalized.includes("signing keys") ||
    normalized.includes("webhook key")
  ) {
    pushNote(
      "Sub-account security settings such as sender domain, A2P registration, and webhook signing keys are UI-only in GHL."
    );
  }

  if (
    (normalized.includes("conversation history") || normalized.includes("get messages for contact") || normalized.includes("read messages for contact")) &&
    !mentionsConversationAi
  ) {
    pushNote(
      "To read conversation history, first use conversations__search-conversation to locate the thread for the contact, then use conversations__get-messages with that conversationId."
    );
  }

  if (
    normalized.includes("stripe") &&
    (normalized.includes("product") ||
      normalized.includes("coupon") ||
      normalized.includes("payment") ||
      normalized.includes("subscription"))
  ) {
    pushNote(
      "For commerce setup, use GHL's products__* and payments__* endpoints. Stripe is the underlying rail, but direct Stripe API access is usually not needed for normal GHL configuration."
    );
  }

  if (
    mentionsConversationAi &&
    results.some((result) => result.category === "voice-ai")
  ) {
    pushNote(
      "If you only need Voice AI, use the voice-ai__* actions shown here. They do not expose Conversation AI bots."
    );
  }

  return notes;
}

/**
 * One row per (method, path). GHL publishes most operations twice — a v2 spec in `apps/`
 * and a v3 twin in `apps/v3/` — which the catalog faithfully carries as two actions.
 *
 * Preference order is deliberately NOT "category ends in -v3": many actions sitting in -v3
 * categories do not actually carry a `Version: v3` header (94 of them in ad-publishing-v3),
 * so trusting the category name would tell agents to prefer a twin that is not v3 at all.
 * The real header wins first.
 */
/** The id of the other action sharing this method+path, if the catalog carries a twin. */

function summarizeAction(action: CatalogAction, risk: ActionRisk) {
  return {
    id: action.id,
    method: action.method,
    path: action.path,
    summary: action.summary,
    category: action.category,
    risk,
  };
}

function buildExecuteStructured(input: {
  action: ReturnType<typeof summarizeAction> | null;
  status: number | string;
  ok: boolean;
  data?: unknown;
  note?: string;
  filter?: { term: string; matched: number; total: number } | null;
  pagination?: { offset: number; showing: number; total: number } | null;
  error?: string;
  /** GHL's rate limits, only when they run low or GHL answered 429 (W3). */
  rateLimit?: unknown;
}) {
  return {
    ...(input.rateLimit ? { rateLimit: input.rateLimit } : {}),
    action: input.action,
    status: input.status,
    ok: input.ok,
    data: input.data ?? null,
    note: input.note ?? null,
    filter: input.filter ?? null,
    pagination: input.pagination ?? null,
    error: input.error ?? null,
  };
}

function toTextFallbackData(data: unknown, output: string): unknown {
  if (typeof data === "string") return output;
  try {
    return JSON.parse(output);
  } catch {
    return output;
  }
}
