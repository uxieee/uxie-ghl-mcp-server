import { sayDays } from "./invoice-days.js";
import type { Catalog, CatalogAction, RequestBodyInfo } from "./types.js";

function mergeRequestBodySchema(
  requestBody: RequestBodyInfo | null,
  extraProperties: Record<string, unknown>
): RequestBodyInfo | null {
  if (!requestBody) return requestBody;

  const schema = requestBody.schema ?? {};
  const existingProperties =
    typeof schema.properties === "object" && schema.properties !== null
      ? (schema.properties as Record<string, unknown>)
      : {};

  return {
    ...requestBody,
    schema: {
      ...schema,
      type: "object",
      properties: {
        ...existingProperties,
        ...extraProperties,
      },
    },
  };
}

// Pipeline rules proven live (2026-07-31, 2026-09-28) that GHL's docs do not carry: its live spec lists stages as plain
// strings and puts locationId in the update body. Applied ON TOP of whatever upstream says, keyed by method+path, so a
// new source can never retire them (W3, 2026-10-29). The hand-authored actions below are the rules' single source.
const PIPELINE_NOTE = "Proven live 2026-09-28: every stage needs `position` (else 422, nothing created), and give every stage a stageWinProbability (if one is missing GHL replaces them all with an even ramp).";
const slotKey = (method: string, path: string) => `${method} ${path.replace(/\{[^}]*\}/g, "{}")}`;
function patchPipeline(action: CatalogAction, proven: CatalogAction): CatalogAction {
  const provenProps = (proven.requestBody?.schema?.properties ?? {}) as Record<string, unknown>;
  // The proven query params REPLACE any same-named one (a rebuild may carry it over with a "no longer in GHL's docs"
  // note), so the patched action is identical however many times the catalogue is rebuilt.
  const queryFromProven = proven.parameters.filter((p) => p.in === "query");
  const movedToQuery = new Set(queryFromProven.map((p) => p.name));
  let requestBody = action.requestBody;
  if (requestBody) {
    const schema = requestBody.schema as { properties?: Record<string, unknown>; required?: string[] };
    const properties = Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([k]) => !movedToQuery.has(k)));
    if (provenProps.stages) {
      // Our rules win; what the page alone knows about a stage (its colour, its place in the charts) stays.
      const stages = provenProps.stages as typeof PIPELINE_STAGE_SCHEMA;
      const documented = (properties.stages as { items?: { properties?: object } } | undefined)?.items?.properties;
      properties.stages = { ...stages, items: { ...stages.items, properties: { ...documented, ...stages.items.properties } } };
    }
    requestBody = { ...requestBody, schema: { ...schema, type: "object", properties,
      ...(schema.required ? { required: schema.required.filter((k) => !movedToQuery.has(k)) } : {}) } };
  }
  return { ...action, parameters: [...action.parameters.filter((p) => !(p.in === "query" && movedToQuery.has(p.name))), ...queryFromProven], requestBody,
    notes: [...(action.notes ?? []).filter((n) => n !== PIPELINE_NOTE), PIPELINE_NOTE] };
}

/** Fields that HighLevel asks for and its page does not name, on every version. Live 25 December 2026: the list of orders answers 422, "altType should not be empty". */
const FORGOTTEN: Record<string, CatalogAction["parameters"]> = {
  "GET /payments/orders": [{ name: "altType", in: "query", required: true, type: "string", enum: ["location"], description: "Always \"location\". HighLevel's page forgets it, and answers 422 without it." }],
  // Live 26 December 2026: one order without it answers 422 too, and the list of the product reviews wants one state and gives only the reviews in it.
  "GET /payments/orders/{}": [{ name: "altType", in: "query", required: true, type: "string", enum: ["location"], description: "Always \"location\". HighLevel's page forgets it, and answers 422 without it." }],
  "GET /products/reviews": [{ name: "status", in: "query", required: true, type: "string", enum: ["pending", "approved", "unapproved", "deleted"], description: "Which reviews: one state for each call. HighLevel's page forgets it, and answers 422 without it. A new review can be pending, so ask for each state that you need." }],
};
export function withForgotten(action: CatalogAction): CatalogAction {
  const more = (FORGOTTEN[slotKey(action.method, action.path)] ?? []).filter((p) => !action.parameters.some((q) => q.name === p.name));
  return more.length ? { ...action, parameters: [...action.parameters, ...more] } : action;
}

/** The files of a digital product stand on its price. HighLevel's page says "a list of texts", and HighLevel answers 422 to a text (live 26 December 2026). */
const FILES = { type: "array", description: "The files that a buyer gets: one object for each file, no text. The price needs isDigitalProduct true. An empty list takes the files away.",
  items: { type: "object", required: ["id", "name", "url", "type"], properties: { id: { type: "string", description: "A word of your own, once in the list." }, name: { type: "string" }, url: { type: "string" }, type: { type: "string", description: "For example application/pdf, or url for a link." }, size: { type: "number", description: "In bytes. Needed for everything but a link." } } } };
/** What a page of HighLevel names wrongly in the body, on every version. */
export function withRightBody(action: CatalogAction): CatalogAction {
  const props = action.requestBody?.schema?.properties as Record<string, unknown> | undefined;
  // The page names only form data here, and says: in form data send `answers` as one JSON text. That form is for files. Answers alone go out as plain JSON, the whole list in one piece.
  if (slotKey(action.method, action.path) === "PUT /field-services/checklist-submissions/{}") return { ...action, requestBody: { ...action.requestBody!, contentType: "application/json" } };
  return props?.digitalDelivery && slotKey("", action.path).startsWith(" /products/{}/price") ? { ...action, requestBody: { ...action.requestBody!, schema: { ...action.requestBody!.schema, properties: { ...props, digitalDelivery: FILES } } } } : action;
}

function overrideAction(action: CatalogAction): CatalogAction {
  action = withRightBody(withForgotten(action));
  const proven = HAND_AUTHORED_ACTIONS.find((h) => h.requestBody && slotKey(h.method, h.path) === slotKey(action.method, action.path));
  if (proven && proven !== action) action = patchPipeline(action, proven);

  // The GHL changelog (2026-07-07) added cursor pagination to this endpoint,
  // but the published specs don't carry the params yet. Match by method+path so
  // both the v2 and v3 variants pick it up regardless of operationId.
  if (
    action.method === "GET" &&
    action.path === "/ad-publishing/facebook/pages" &&
    !action.parameters.some((p) => p.name === "after")
  ) {
    return {
      ...action,
      parameters: [
        ...action.parameters,
        {
          name: "after",
          in: "query",
          required: false,
          description:
            "Cursor for pagination — pass the `after` value returned by the previous page (added 2026-07-07, not yet in the published OpenAPI spec).",
          type: "string",
        },
        {
          name: "limit",
          in: "query",
          required: false,
          description: "Max pages to return per request (added 2026-07-07).",
          type: "number",
        },
      ],
    };
  }

  // conversation-ai update-agent (v2 and v3 share the path) rejects sleepTime and
  // sleepTimeUnit whenever sleepEnabled is false — 422, not a silent ignore. The published
  // schema advertises all three as independent, so the pairing has to be stated on the
  // fields themselves. Matched by method+path so both variants pick it up.
  if (action.method === "PUT" && action.path === "/conversation-ai/agents/{agentId}") {
    const sleepNote =
      " Send this ONLY when sleepEnabled is true — the endpoint answers 422 if it is present while sleep is disabled (verified live 2026-07-31).";
    const props = (action.requestBody?.schema?.properties ?? {}) as Record<string, { description?: string }>;
    const patched: Record<string, unknown> = {};
    // GHL's live docs (2026-10-29) mark sleepEnabled deprecated; say so where the agent reads the field.
    const se = props.sleepEnabled;
    if (se && !se.description?.includes("deprecated")) patched.sleepEnabled = { ...se, description: `${se.description ?? ""} Marked deprecated in GHL's docs (2026-10-29).`.trim() };
    for (const field of ["sleepTime", "sleepTimeUnit"]) {
      const existing = props[field];
      if (existing && !existing.description?.includes("422")) {
        patched[field] = { ...existing, description: `${existing.description ?? ""}${sleepNote}`.trim() };
      }
    }
    if (Object.keys(patched).length > 0) {
      return { ...action, requestBody: mergeRequestBodySchema(action.requestBody, patched) };
    }
  }

  switch (action.id) {
    // The upstream specs (both v2 and v3) omit `options` and `parentId` from the
    // custom-field payloads even though the live API accepts them.
    case "locations__create-custom-field":
    case "locations-v3__create-custom-field":
      return {
        ...action,
        requestBody: mergeRequestBodySchema(action.requestBody, {
          options: {
            type: "array",
            description:
              "Use a flat array of strings for SINGLE_OPTIONS, MULTIPLE_OPTIONS, RADIO, and CHECKBOX field types.",
            items: { type: "string" },
            example: ["Option A", "Option B"],
          },
          parentId: {
            type: "string",
            description:
              "Assign the field to an existing folder. For contact/opportunity fields, create the folder in the GHL UI first, then pass its parentId here.",
            example: "folder_123",
          },
        }),
      };
    case "locations__update-custom-field":
    case "locations-v3__update-custom-field":
      return {
        ...action,
        requestBody: mergeRequestBodySchema(action.requestBody, {
          options: {
            type: "array",
            description:
              "Use a flat array of strings to replace the existing options for SINGLE_OPTIONS, MULTIPLE_OPTIONS, RADIO, and CHECKBOX fields.",
            items: { type: "string" },
            example: ["Option A", "Option B"],
          },
          parentId: {
            type: "string",
            description:
              "Move the field into an existing folder. Contact/opportunity folders themselves still have to be created in the GHL UI.",
            example: "folder_123",
          },
        }),
      };
    default:
      return action;
  }
}

const PIPELINE_STAGE_SCHEMA = {
  type: "array",
  description:
    "Pipeline stages in display order. At least one stage is required. Stage names must be unique within the pipeline (case-insensitive).",
  items: {
    type: "object",
    required: ["name", "position"],
    properties: {
      name: { type: "string", description: "Stage name." },
      position: {
        type: "number",
        description:
          "0-based display order. REQUIRED: without it GHL answers 422 \"stages.N.position should not be empty\" and creates nothing (measured live 2026-09-28).",
      },
      stageWinProbability: {
        type: "number",
        description:
          "Win probability 0-100. Give EVERY stage one: if any stage omits it, GHL discards all of them and stores an even ramp ((i + 1) / (n + 1) * 100) whatever useOpportunityProbability says (measured live 2026-09-28: 11, missing, 33 was stored as 25, 50, 75).",
      },
    },
  },
};

/**
 * Pipeline CRUD landed in the live GHL API on 2026-06-26 (changelog +
 * marketplace endpoint docs) but has not yet been published to the OpenAPI
 * specs the catalog is built from. Hand-authored from the official docs at
 * marketplace.gohighlevel.com/docs/ghl/opportunities/{create,get,update,delete}-pipeline.
 * appendMissingActions() skips each one as soon as the upstream spec carries it.
 */
const HAND_AUTHORED_ACTIONS: CatalogAction[] = [
  {
    id: "opportunities-v3__create-pipeline",
    category: "opportunities-v3",
    method: "POST",
    path: "/opportunities/pipelines",
    summary: "Create Pipeline",
    description:
      "Creates a new opportunity pipeline with stages (API addition of 2026-06-26; hand-authored from the official endpoint docs because it is not yet in the published OpenAPI specs). Pipeline names must be unique per location (case-insensitive).",
    tags: ["Pipelines"],
    scopes: [],
    parameters: [],
    requestBody: {
      required: true,
      contentType: "application/json",
      schema: {
        type: "object",
        required: ["name", "stages"],
        properties: {
          name: {
            type: "string",
            description:
              "Pipeline name. Must be unique within the location (case-insensitive).",
          },
          stages: PIPELINE_STAGE_SCHEMA,
          useOpportunityProbability: {
            type: "boolean",
            description:
              "Enable manual win probability. Independently of this switch, give every stage a stageWinProbability: one missing value makes GHL rewrite them all to an even ramp.",
          },
          locationId: {
            type: "string",
            description: "Sub-account (location) ID the pipeline belongs to.",
          },
        },
      },
    },
    versionHeader: "v3",
  },
  {
    id: "opportunities-v3__get-pipeline",
    category: "opportunities-v3",
    method: "GET",
    path: "/opportunities/pipelines/{pipelineId}",
    summary: "Get Pipeline",
    description:
      "Retrieves a single pipeline by ID, including all its stages and configuration (API addition of 2026-06-26; hand-authored from the official endpoint docs).",
    tags: ["Pipelines"],
    scopes: [],
    parameters: [
      {
        name: "pipelineId",
        in: "path",
        required: true,
        description: "ID of the pipeline to retrieve.",
        type: "string",
      },
    ],
    requestBody: null,
    versionHeader: "v3",
  },
  {
    id: "opportunities-v3__update-pipeline",
    category: "opportunities-v3",
    method: "PUT",
    path: "/opportunities/pipelines/{pipelineId}",
    summary: "Update Pipeline",
    description:
      "Updates a pipeline's name and stages (API addition of 2026-06-26; hand-authored from the official endpoint docs). The stages array is a full replacement: include each existing stage's id to keep it, omit the id to create a new stage, and leave a stage out to remove it. Opportunities in removed stages migrate to the lowest-position remaining stage. You cannot remove all stages.",
    tags: ["Pipelines"],
    scopes: [],
    parameters: [
      {
        name: "pipelineId",
        in: "path",
        required: true,
        description: "ID of the pipeline to update.",
        type: "string",
      },
      {
        // Declared as a QUERY param on purpose. Undeclared keys fall through to the
        // request body (see executor.ts), and this endpoint answers 422 when locationId
        // is in the body — costing a round trip to discover. Verified live 2026-07-31.
        name: "locationId",
        in: "query",
        required: false,
        description:
          "Sub-account (location) ID. Goes in the QUERY STRING — unlike create-pipeline, this endpoint rejects locationId in the request body with 422.",
        type: "string",
      },
    ],
    requestBody: {
      required: true,
      contentType: "application/json",
      schema: {
        type: "object",
        required: ["name", "stages"],
        properties: {
          name: {
            type: "string",
            description:
              "Pipeline name. Must be unique within the location (case-insensitive).",
          },
          stages: {
            ...PIPELINE_STAGE_SCHEMA,
            description:
              "Full replacement array of stages. Include an existing stage's id to keep it; omit the id to create a new stage; leave a stage out to delete it (its opportunities move to the lowest-position remaining stage).",
            items: {
              type: "object",
              required: ["name", "position"],
              properties: {
                position: {
                  type: "number",
                  description:
                    "0-based display order. Required on every stage, as on create (the same route refuses a stage without it).",
                },
                id: {
                  type: "string",
                  description:
                    "Existing stage ID. Include it to preserve the stage (and its opportunities); omit for new stages.",
                },
                name: { type: "string", description: "Stage name." },
                stageWinProbability: {
                  type: "number",
                  description:
                    "Win probability 0-100. Give EVERY stage one: if any stage omits it, GHL discards all of them and stores an even ramp ((i + 1) / (n + 1) * 100) whatever useOpportunityProbability says (measured live 2026-09-28: 11, missing, 33 was stored as 25, 50, 75).",
                },
              },
            },
          },
          useOpportunityProbability: {
            type: "boolean",
            description:
              "Enable manual win probability. Independently of this switch, give every stage a stageWinProbability: one missing value makes GHL rewrite them all to an even ramp.",
          },
        },
      },
    },
    versionHeader: "v3",
  },
  {
    id: "opportunities-v3__delete-pipeline",
    category: "opportunities-v3",
    method: "DELETE",
    path: "/opportunities/pipelines/{pipelineId}",
    summary: "Delete Pipeline",
    description:
      "PERMANENTLY deletes a pipeline AND every opportunity in it, across all stages. This is irreversible (API addition of 2026-06-26; hand-authored from the official endpoint docs).",
    tags: ["Pipelines"],
    scopes: [],
    parameters: [
      {
        name: "pipelineId",
        in: "path",
        required: true,
        description: "ID of the pipeline to delete.",
        type: "string",
      },
    ],
    requestBody: null,
    versionHeader: "v3",
  },
];

function appendMissingActions(actions: CatalogAction[]): CatalogAction[] {
  const seen = new Set(actions.map((a) => `${a.method} ${a.path}`));
  const missing = HAND_AUTHORED_ACTIONS.filter(
    (a) => !seen.has(`${a.method} ${a.path}`)
  );
  return missing.length > 0 ? [...actions, ...missing] : actions;
}

export function applyCatalogOverrides(catalog: Catalog): Catalog {
  const actions = appendMissingActions(catalog.actions.map((a) => sayDays(overrideAction(a))));
  return {
    ...catalog,
    totalActions: actions.length,
    categories: [...new Set(actions.map((a) => a.category))].sort(),
    actions,
  };
}
