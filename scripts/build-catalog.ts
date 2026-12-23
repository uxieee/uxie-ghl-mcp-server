/**
 * Builds data/catalog.json from GHL's LIVE API docs (W3, 2026-10-29) — the v3 tree and the dated (2021-07-28) tree, as
 * twins. The rules live in scripts/build-live.ts; this file fetches, converts each op page's embedded OpenAPI doc with
 * extractActions, and writes the catalogue only when the build passes.
 *
 *   npm run build-catalog                         fetch fresh (about 1,600 pages, 1–2 minutes)
 *   npm run build-catalog -- --offline            rebuild from .cache/live-docs/ only
 *   npm run build-catalog -- --accept-undocumented  add newly undocumented previous ops to data/undocumented.json
 *   npm run build-catalog -- --reclass            no fetch: apply a changed data/classed-writes.json or a changed rule
 *
 * Until 2026-10-29 the source was GitHub's GoHighLevel/highlevel-api-docs, which stopped moving in June while the live
 * docs gained the Workflows and Courses APIs (203 operations behind).
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import { TREES, cachedFetch, listOps, fetchOpSpec, deprecatedOps, llmsFullUrl, type Tree, type OpenAPIDoc } from "./live-docs.js";
import { buildFromLive, classWrites, type UndocumentedEntry } from "./build-live.js";
import type { ClassedWrite } from "../src/types.js";

// 95% of the 2026-12-22 build (1,822 actions, 97 categories; 1,002 and 758 operations listed), so a partial read cannot
// pass. Raise them with every rebuild that grows.
const MIN_ACTIONS = 1730;
const MIN_CATEGORIES = 92;
export const FLOORS: Record<Tree, number> = { v3: 951, "2021-07-28": 720 };
const data = (f: string) => fileURLToPath(new URL(`../data/${f}`, import.meta.url));
const readJSON = <T>(f: string, fallback: T): T => (existsSync(data(f)) ? JSON.parse(readFileSync(data(f), "utf8")) : fallback);

interface CatalogAction {
  id: string;
  category: string;
  method: string;
  path: string;
  summary: string;
  description: string;
  tags: string[];
  scopes: string[];
  parameters: ParameterInfo[];
  requestBody: RequestBodyInfo | null;
  versionHeader: string | null;
}

interface ParameterInfo {
  name: string;
  in: string;
  required: boolean;
  description: string;
  type: string;
  enum?: string[];
}

interface RequestBodyInfo {
  required: boolean;
  contentType: string;
  schema: Record<string, unknown>;
}


function resolveRef(spec: any, ref: string): any {
  if (!ref.startsWith("#/")) return {};
  const parts = ref.replace("#/", "").split("/");
  let current = spec;
  for (const part of parts) {
    current = current?.[part];
    if (!current) return {};
  }
  return current;
}

type Form = Record<string, any>;
/** What a caller must know about a field. Titles, `readOnly`, `x-…` and the like are left out. */
const KEPT = ["description", "enum", "default", "example", "format", "nullable", "deprecated", "minimum", "exclusiveMinimum", "maximum", "minLength", "maxLength", "pattern", "minItems", "maxItems"];
const SCALAR = ["string", "number", "integer", "boolean"];
const kindOf = (v: unknown) => (v === null || v === undefined ? undefined : Array.isArray(v) ? "array" : typeof v);

/** One schema with its `$ref` followed and the parts of its `allOf` joined; `seen` are the references above it. */
function join(spec: any, raw: Form, seen: string[]): { form: Form; seen: string[]; again?: string } {
  const { $ref, allOf, ...own } = raw ?? {};
  let form: Form = {};
  const add = (more: Form) => {
    const required = [...new Set([...(form.required ?? []), ...(more.required ?? [])])];
    form = { ...form, ...more, ...((form.properties || more.properties) && { properties: { ...form.properties, ...more.properties } }), ...(required.length && { required }) };
  };
  if ($ref) {
    if (seen.includes($ref)) return { form: own, seen, again: $ref.split("/").pop() };
    seen = [...seen, $ref];
    const r = join(spec, resolveRef(spec, $ref), seen);
    if (r.again) return r;
    seen = r.seen; add(r.form);
  }
  for (const part of allOf ?? []) {
    const r = join(spec, part, seen);
    if (r.again) return { ...r, form: { ...r.form, ...own } };
    seen = r.seen; add(r.form);
  }
  add(own);
  return { form, seen };
}

/**
 * The form of a request as an agent needs it: every level, with references followed. GHL wraps a nested object in `allOf`, puts
 * the form of a list behind a `$ref` and offers alternatives with `oneOf`; until December 2026 those fields were shown as
 * "string", 259 of them (bl-1593).
 */
function formOf(spec: any, raw: Form, above: string[] = []): Form {
  const { form: s, seen, again } = join(spec, raw, above);
  if (again) return { type: "object", description: `The same form as ${again} above, which contains itself.` };
  const parts = Object.fromEntries(["oneOf", "anyOf"].filter((k) => s[k]).map((k) => [k, s[k].map((x: Form) => formOf(spec, x, seen))]));
  const example = s.example ?? s.examples?.[0];
  let type = s.type ?? (s.properties || s.additionalProperties ? "object" : s.items ? "array" : kindOf(s.enum?.[0]) ?? (Object.keys(parts).length ? undefined : kindOf(example)));
  // GHL's type and GHL's example disagree on 45 fields. A text with an object as its example takes that object. "object" without
  // fields and with a plain example stands for a value of several types, so no type is named and the example speaks.
  const shown = kindOf(example);
  if (SCALAR.includes(type) && (shown === "object" || shown === "array")) type = shown;
  else if (type === "object" && !s.properties && SCALAR.includes(shown!)) type = undefined;
  return {
    ...(type && { type }),
    ...Object.fromEntries(KEPT.filter((k) => s[k] !== undefined).map((k) => [k, s[k]])),
    ...(example !== undefined && { example }),
    ...(s.properties && { properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, formOf(spec, v as Form, seen)])) }),
    ...(s.required?.length && { required: s.required }),
    ...(s.items && { items: formOf(spec, s.items, seen) }),
    ...parts,
    ...(s.additionalProperties && typeof s.additionalProperties === "object" && { additionalProperties: formOf(spec, s.additionalProperties, seen) }),
  };
}

export function extractActions(spec: any, category: string): CatalogAction[] {
  const actions: CatalogAction[] = [];
  const paths = spec.paths || {};

  for (const [path, methods] of Object.entries(paths)) {
    for (const [method, details] of Object.entries(methods as Record<string, any>)) {
      if (!["get", "post", "put", "delete", "patch"].includes(method)) continue;

      const operationId = details.operationId || `${method}-${path.replace(/[^a-zA-Z0-9]/g, "-")}`;
      const id = `${category}__${operationId}`;

      // Extract scopes from security
      const scopes: string[] = [];
      if (details.security) {
        for (const sec of details.security) {
          for (const vals of Object.values(sec)) {
            scopes.push(...(vals as string[]));
          }
        }
      }

      // Extract parameters
      const parameters: ParameterInfo[] = (details.parameters || []).map((p: any) => ({
        name: p.name,
        in: p.in,
        required: p.required || false,
        description: p.description || "",
        type: p.schema?.type || "string",
        ...(p.schema?.enum && { enum: p.schema.enum }),
      }));

      // Check for a GHL API "Version" date header. Match case-insensitively:
      // GHL's v3 specs declare a lowercase `version` header on some endpoints,
      // and some specs pin the value via `schema.default` rather than an enum.
      const versionParam = (details.parameters || []).find(
        (p: any) => p.in === "header" && String(p.name).toLowerCase() === "version"
      );
      const versionHeader: string | null =
        versionParam?.schema?.enum?.[0] ?? versionParam?.schema?.default ?? null;

      // Extract request body schema (flattened)
      let requestBody: RequestBodyInfo | null = null;
      if (details.requestBody) {
        const content = details.requestBody.content || {};
        const contentType = Object.keys(content)[0] || "application/json";
        const rawSchema = content[contentType]?.schema || {};
        const { description: _whole, example: _all, ...schema } = formOf(spec, rawSchema);
        requestBody = {
          required: details.requestBody.required || false,
          contentType,
          schema,
        };
      }

      actions.push({
        id,
        category,
        method: method.toUpperCase(),
        path,
        summary: details.summary || "",
        description: details.description || "",
        tags: details.tags || [],
        scopes,
        // Drop header params the transport supplies itself. `version` was already stripped;
        // `Authorization` must be too — the executor only routes path/query, so a required
        // Authorization param made 75 actions unreachable (knowledge-base, store, saas-api,
        // proposals, links, social-planner-v3), and supplying it to satisfy the check pushed
        // the caller's PIT into the REQUEST BODY, where it was echoed back in responses.
        parameters: parameters.filter(
          (p) =>
            !(p.in === "header" &&
              ["version", "authorization"].includes(p.name.toLowerCase()))
        ),
        requestBody,
        versionHeader,
      });
    }
  }

  return actions;
}

/** The files that decide what asks and what is refused. Their hash ties a build to its catalogue. */
const RULE_FILES = ["src/risk.ts", "src/account-limit.ts", "src/owner-check.ts"];
export function rulesIdOf(): string {
  const h = createHash("sha256");
  for (const f of RULE_FILES) h.update(f).update(readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), "utf8").replace(/\r\n/g, "\n"));
  return h.digest("hex").slice(0, 16);
}
function writeCatalog(catalog: object) {
  const rulesId = rulesIdOf();
  writeFileSync(data("catalog.json"), JSON.stringify({ ...catalog, rulesId }, null, 2));
  writeFileSync(fileURLToPath(new URL("../src/rules-id.ts", import.meta.url)),
    `// Written by npm run build-catalog (also with -- --reclass). Do not edit.\n// The hash of ${RULE_FILES.join(", ")}; data/catalog.json carries the same one, and stdio.ts refuses to start when they differ.\nexport const RULES_ID = "${rulesId}";\n`);
}

async function main() {
  if (process.argv.includes("--reclass")) {
    const catalog = readJSON("catalog.json", null as any);
    const actions = classWrites(catalog.actions, readJSON<Record<string, ClassedWrite>>("classed-writes.json", {}));
    writeCatalog({ ...catalog, actions });
    console.log(`Classes applied; ${actions.filter((a) => a.unclassed).length} writes are unclassed and ask first`);
    return;
  }
  const offline = process.argv.includes("--offline");
  const acceptUndocumented = process.argv.includes("--accept-undocumented");
  const get = cachedFetch({ dir: fileURLToPath(new URL("../.cache/live-docs/", import.meta.url)), offline });
  let fetchedAt = new Date().toISOString();
  const trees = {} as Record<Tree, { ops: Awaited<ReturnType<typeof listOps>>["ops"]; specs: Map<string, OpenAPIDoc>; sha256: string }>;
  const deprecated = {} as Record<Tree, Map<string, string | null>>;
  const fetchFailures: string[] = [];
  for (const t of TREES) {
    const { ops, sha256 } = await listOps(t, get);
    console.log(`${t}: ${ops.length} operations listed; fetching their pages${offline ? " from the cache" : ""}…`);
    const specs = new Map<string, OpenAPIDoc>();
    await Promise.all(ops.map(async (o) => {
      try { specs.set(o.url, await fetchOpSpec(o, get)); } catch (e) { fetchFailures.push(`${o.url}: ${(e as Error).message}`); }
    }));
    trees[t] = { ops, specs, sha256 };
    deprecated[t] = deprecatedOps(await get(llmsFullUrl(t)));
    console.log(`${t}: ${specs.size} pages read, ${deprecated[t].size} marked DEPRECATED`);
  }
  const previous = readJSON("catalog.json", null as any);
  if (!previous) throw new Error("data/catalog.json is missing: the build needs the previous catalogue to keep every id");
  // The same pages as before, read from the cache: they were fetched when the catalogue says, not now.
  const samePages = offline && previous.source?.llms && TREES.every((t) => previous.source.llms[t] === trees[t].sha256);
  if (samePages) fetchedAt = previous.source.fetchedAt;
  const result = buildFromLive({
    trees, deprecated, previous, fetchedAt, floors: FLOORS, today: fetchedAt.slice(0, 10), acceptUndocumented,
    undocumented: readJSON<UndocumentedEntry[]>("undocumented.json", []),
    headerHolds: readJSON<string[]>("header-holds.json", []),
    idOverrides: readJSON<Record<string, string>>("id-overrides.json", {}),
    classed: readJSON<Record<string, ClassedWrite>>("classed-writes.json", {}),
  });
  const failures = [...fetchFailures, ...result.failures];
  const r = result.report;
  console.log(`\nreport: ${JSON.stringify(r.counts)}`);
  console.log(`  new ids: ${r.newIds.length}, carried over: ${r.carried.length}, param aliases: ${r.aliases.length}, header changes: ${r.headerChanges.length}`);
  if (failures.length || !result.catalog) {
    console.error(`\nCatalog build FAILED — nothing written (${failures.length} problem(s)):`);
    for (const f of failures.slice(0, 50)) console.error(`- ${f}`);
    process.exit(1);
  }
  const catalog = applyCatalogOverrides(result.catalog);
  assertCatalogCompleteness(catalog.totalActions, catalog.categories.length);
  writeCatalog(catalog);
  writeFileSync(data("undocumented.json"), `${JSON.stringify(result.undocumented, null, 2)}\n`);
  // The report tells what a new set of pages changed; the same pages again have nothing to tell.
  if (!samePages) writeFileSync(data("build-report.json"), `${JSON.stringify(r, null, 2)}\n`);
  console.log(`\nCatalog written: ${catalog.totalActions} actions across ${catalog.categories.length} categories (data/build-report.json has the details)`);
}

export function assertCatalogCompleteness(totalActions: number, totalCategories: number) {
  const failures: string[] = [];
  if (totalActions < MIN_ACTIONS) {
    failures.push(`expected at least ${MIN_ACTIONS} actions, got ${totalActions}`);
  }
  if (totalCategories < MIN_CATEGORIES) {
    failures.push(`expected at least ${MIN_CATEGORIES} categories, got ${totalCategories}`);
  }
  if (failures.length > 0) {
    throw new Error(`Catalog build produced an unexpectedly small catalog: ${failures.join("; ")}`);
  }
}

const isMain = process.argv[1]
  ? import.meta.url === new URL(process.argv[1], "file:").href
  : false;

if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
