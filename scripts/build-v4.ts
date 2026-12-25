/**
 * Builds data/catalog-v4.json: every command of HighLevel's API version 4, from the live docs.
 *
 *   npx tsx scripts/build-v4.ts             fetch fresh (about 960 pages)
 *   npx tsx scripts/build-v4.ts --offline   from .cache/live-docs/ only
 *
 * Each command carries `was`: the version 3 commands whose job it does, from data/v4-was.json. The rules that decide what asks,
 * and how strongly, look at `was` and not at the new address (src/was.ts), so a new address cannot lose a question.
 * Any page that cannot be read fails the build: nothing is written.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { extractActions } from "./build-catalog.js";
import { V4, cachedFetch, deprecatedOps, fetchOpSpec, listOps, llmsFullUrl, opKey, type ListedOp, type OpenAPIDoc } from "./live-docs.js";
import { classWrites } from "./build-live.js";
import { slotKey } from "../src/v4.js";
import type { Catalog, CatalogAction, ClassedWrite, Slot } from "../src/types.js";

const data = (f: string) => fileURLToPath(new URL(`../data/${f}`, import.meta.url));
/** 95% of the count of 2026-12-25 (957), so that a partial read cannot pass. */
const FLOOR = 909;
const placeholders = (path: string) => [...path.replace(/\\([{}])/g, "$1").matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
const slotOf = (text: string): Slot => { const [method, path] = text.split(" "); return { method, path }; };

/** Pure: the pages of version 4 and the table in, the actions out. */
export function actionsOfV4(ops: ListedOp[], specs: Map<string, OpenAPIDoc>, deprecated: Map<string, string | null>, table: Record<string, string[]>): { actions: CatalogAction[]; failures: string[] } {
  const failures: string[] = [], actions: CatalogAction[] = [], used = new Set<string>();
  const rows = new Map(Object.entries(table).map(([to, from]) => [opKey(...(to.split(" ") as [string, string])), { to, from }]));
  for (const o of ops) {
    const spec = specs.get(o.url);
    if (!spec) { failures.push(`no spec for ${o.url}`); continue; }
    const fresh = extractActions(spec, "x").find((a) => opKey(a.method, a.path) === opKey(o.method, o.path));
    if (!fresh) { failures.push(`shape changed: ${o.url} does not describe ${o.method} ${o.path}`); continue; }
    for (const name of placeholders(fresh.path)) if (!fresh.parameters.some((p) => p.in === "path" && p.name === name)) {
      fresh.parameters.push({ name, in: "path", required: true, type: "string", description: "path parameter (undeclared in GHL docs)" });
    }
    const key = opKey(o.method, o.path), row = rows.get(key), dep = deprecated.get(key), category = `${o.service}-v4`;
    if (!row) failures.push(`${o.method} ${o.path} has no row in data/v4-was.json: say which version 3 command it replaces, or [] when it is new`);
    else used.add(row.to);
    actions.push({ ...fresh, id: `${category}__${o.slug}`, category, versionHeader: V4, was: (row?.from ?? []).map(slotOf),
      ...(spec["x-agency-token"] ? { agencyToken: true as const } : {}), ...(dep !== undefined ? { deprecated: { replacement: dep } } : {}) });
  }
  for (const { to } of rows.values()) if (!used.has(to)) failures.push(`data/v4-was.json names ${to}, which version 4 does not list any more`);
  const seen = new Set<string>();
  for (const a of actions) { if (seen.has(a.id)) failures.push(`id collision: ${a.id}`); seen.add(a.id); }
  if (actions.length < FLOOR) failures.push(`${actions.length} commands, the least is ${FLOOR}`);
  return { actions, failures };
}

/** A command that is new in version 4 has no version 3 command to be judged by. A person reads it and gives it its own class. */
export function classNew(actions: CatalogAction[], old: CatalogAction[], classed: Record<string, ClassedWrite>): CatalogAction[] {
  const known = new Set(old.map((a) => slotKey(a.method, a.path))), isNew = (a: CatalogAction) => !(a.was ?? []).some((s) => known.has(slotKey(s.method, s.path)));
  const marked = new Map(classWrites(actions.filter(isNew), classed).map((a) => [a.id, a]));
  const unread = [...marked.values()].filter((a) => a.unclassed).map((a) => a.id);
  if (unread.length) throw new Error(`nobody has read ${unread.join(", ")}: name it in data/classed-writes-v4.json`);
  return actions.map((a) => marked.get(a.id) ?? a);
}

async function main() {
  const offline = process.argv.includes("--offline"), get = cachedFetch({ dir: fileURLToPath(new URL("../.cache/live-docs/", import.meta.url)), offline });
  const { ops, sha256 } = await listOps(V4, get), specs = new Map<string, OpenAPIDoc>(), lost: string[] = [];
  console.log(`v4: ${ops.length} commands listed; reading their pages…`);
  await Promise.all(ops.map(async (o) => { try { specs.set(o.url, await fetchOpSpec(o, get)); } catch (e) { lost.push(`${o.url}: ${(e as Error).message}`); } }));
  const table = existsSync(data("v4-was.json")) ? JSON.parse(readFileSync(data("v4-was.json"), "utf8")) as Record<string, string[]> : {};
  const { actions: plain, failures } = actionsOfV4(ops, specs, deprecatedOps(await get(llmsFullUrl(V4))), table), all = [...lost, ...failures];
  let actions = plain;
  try { actions = classNew(plain, (JSON.parse(readFileSync(data("catalog.json"), "utf8")) as Catalog).actions, JSON.parse(readFileSync(data("classed-writes-v4.json"), "utf8"))); } catch (e) { all.push((e as Error).message); }
  if (all.length) {
    console.error(`Build FAILED, nothing written (${all.length} problems):\n${all.slice(0, 60).map((f) => `- ${f}`).join("\n")}`);
    process.exit(1);
  }
  const old = existsSync(data("catalog-v4.json")) ? JSON.parse(readFileSync(data("catalog-v4.json"), "utf8")) as Catalog : null;
  const same = offline && old?.source && "llms" in old.source && old.source.llms.v4 === sha256, fetchedAt = same && old.source && "fetchedAt" in old.source ? old.source.fetchedAt : new Date().toISOString();
  const catalog: Catalog = { generatedAt: fetchedAt, source: { site: "marketplace.gohighlevel.com/docs", fetchedAt, llms: { v4: sha256 } }, baseUrl: "https://services.leadconnectorhq.com",
    totalActions: actions.length, categories: [...new Set(actions.map((a) => a.category))].sort(), actions: actions.sort((a, b) => (a.id < b.id ? -1 : 1)) };
  // HighLevel's pages show sample addresses, some of them of real companies. Nothing of them goes into our package: each one gets the host example.com.
  const sample = (text: string) => text.replace(/([A-Za-z0-9._%+-]+)@(?!example\.(?:com|org|net)\b)(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g, "$1@example.com");
  writeFileSync(data("catalog-v4.json"), sample(JSON.stringify(catalog, null, 2)));
  console.log(`Written: ${actions.length} commands in ${catalog.categories.length} services`);
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], "file:").href) main().catch((e) => { console.error(e); process.exit(1); });
