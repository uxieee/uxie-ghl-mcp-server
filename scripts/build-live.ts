/**
 * The catalogue, built from GHL's live docs (W3, 2026-10-29). Pure: what the trees say + the previous catalogue in,
 * the new catalogue and a report out. scripts/build-catalog.ts fetches and writes.
 *
 * Families: a `-v3` category belongs to the v3 tree; every other category to the dated tree (2021-07-28).
 * - A previous action whose opKey its family's tree still lists keeps its id and category — so every tip, override key
 *   and id a user saved survives. A matched dated op keeps the Version header it sent (139 send 2021-04-15, proven);
 *   a matched v3 op takes the documented header unless data/header-holds.json holds its path prefix.
 * - A new op takes the category its matched siblings in the same service already use (ad-publishing → ad-manager in the
 *   dated tree), else <service>[-v3]; its id is <category>__<slug> (the URL slug — the embedded operationIds are camelCase
 *   and would rename everything).
 * - A previous action its family's tree no longer lists is carried over unchanged: "documented only under <tree>" when
 *   the other tree has it, else it must be on data/undocumented.json — or the build fails (acceptUndocumented appends it).
 * - An op that is not a GET and that data/classed-writes.json does not name is marked `unclassed`: it asks for confirmation
 *   (risk.ts), and tests/unclassed-writes.test.ts fails until a person has read and named it (classWrites).
 * - Nothing is ever dropped. Any failure returns catalog: null, so a partial read can never ship as a smaller catalogue.
 */
import { extractActions } from "./build-catalog.js";
import { opKey, type ListedOp, type OpenAPIDoc, type Tree, DOCS } from "./live-docs.js";
import { WORKFLOWS_ACCESS } from "../src/instructions.js";
import { ASKS_FIRST, asksWhen, ownDescription } from "../src/risk.js";
import type { Catalog, CatalogAction, ClassedWrite } from "../src/types.js";

export interface UndocumentedEntry { id: string; opKey: string; since: string; note: string }
export interface TreeInput { ops: ListedOp[]; specs: Map<string, OpenAPIDoc>; sha256: string }
export interface BuildInput {
  trees: Record<Tree, TreeInput>;
  deprecated: Record<Tree, Map<string, string | null>>;
  previous: Catalog;
  undocumented: UndocumentedEntry[];
  acceptUndocumented: boolean;
  today: string;
  fetchedAt: string;
  floors: Record<Tree, number>;
  /** Path prefixes whose v3 ops keep their previous Version header (GHL refused the documented one live). */
  headerHolds?: string[];
  /** "<tree> <opKey>" → id, for a NEW op whose slug id is already taken (data/id-overrides.json; a collision fails the build until named here). */
  idOverrides?: Record<string, string>;
  /** Action id → what a person read a new write to do (data/classed-writes.json). */
  classed?: Record<string, ClassedWrite>;
}
export interface BuildReport {
  counts: Record<string, number>;
  newIds: string[];
  carried: { id: string; why: string }[];
  aliases: { id: string; aliases: Record<string, string> }[];
  headerChanges: { id: string; from: string | null; to: string | null }[];
  /** Non-path params a kept action had that GHL's docs no longer list — carried over, optional, noted. */
  droppedParams: { id: string; params: string[] }[];
}

const TREES: Tree[] = ["v3", "2021-07-28"];
const familyOf = (category: string): Tree => (category.endsWith("-v3") ? "v3" : "2021-07-28");
const placeholders = (path: string) => [...path.replace(/\\([{}])/g, "$1").matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
const WORKFLOWS_NOTE = `${WORKFLOWS_ACCESS} (ours, 2026-12-22)`;

/**
 * Gives every write its class from data/classed-writes.json; one that the file does not name is marked `unclassed`. Throws on
 * an entry that would do nothing (an id the catalogue lacks) or lie (a consequence with confirm:false).
 */
export function classWrites(actions: CatalogAction[], classed: Record<string, ClassedWrite>): CatalogAction[] {
  const ids = new Set(actions.map((a) => a.id));
  for (const [id, c] of Object.entries(classed)) {
    if (!ids.has(id)) throw new Error(`data/classed-writes.json names ${id}, which is not in the catalogue`);
    if (!c.confirm && c.class !== "read" && c.class !== "write") throw new Error(`data/classed-writes.json: ${id} is classed ${c.class} with confirm:false`);
    const kinds = [c.class, c.when?.class], own = kinds.some((k) => k === "send" || k === "delete" || k === "money" || k === "access"), later = c.light?.later ? classed[c.light.later] : undefined;
    if (c.light && (!own || kinds.includes("access"))) throw new Error(`data/classed-writes.json: ${id} has "light", which is for a write that sends, costs or deletes; access has no exception`);
    if (c.light && kinds.includes("money") && !(later && (later.class === "money" || later.class === "send") && !later.light)) throw new Error(`data/classed-writes.json: ${id} moves money, so it has "light" only as a draft that a command with its own yes sends: name that one in "later"`);
    if (c.light && c.class === "delete" && ["PUT", "PATCH"].includes(actions.find((x) => x.id === id)!.method)) throw new Error(`data/classed-writes.json: ${id} replaces the whole and clears what the call leaves out, so it has no exception`);
    if (c.light && (!c.light.why || !c.light.may.length)) throw new Error(`data/classed-writes.json: ${id} has "light" without a reason, or without the fields that may differ`);
    const a = actions.find((x) => x.id === id)!, strange = [...(c.light?.may ?? []), ...(c.light?.notWith ?? [])].filter((n) => !a.parameters.some((p) => p.name === n) && !Object.hasOwn((a.requestBody?.schema?.properties ?? {}) as object, n));
    if (strange.length) throw new Error(`data/classed-writes.json: the exception of ${id} names ${strange.join(", ")}, which the command does not have`);
    if ((c.per || c.strict) && (own || !(c.confirm || c.when))) throw new Error(`data/classed-writes.json: ${id} has "per" or "strict", which are for an ordinary write that asks`);
    if (c.look && !ids.has(c.look.action)) throw new Error(`data/classed-writes.json: ${id} says to look with ${c.look.action}, which is not in the catalogue`);
    if (c.when && (c.confirm || c.class !== "write")) throw new Error(`data/classed-writes.json: ${id} has "when", which is for a write that does not ask by itself`);
  }
  return actions.map(({ unclassed: _u, classed: _c, ...a }) => {
    const c = classed[a.id];
    const open = !c && a.method !== "GET";
    // Taken off first, so that applying the classes twice does not write it twice.
    a.description = [ownDescription(a.description), c?.sideEffect && `[Side effect: ${c.sideEffect}]`, c?.when && asksWhen(c.when), (c?.confirm || open) && ASKS_FIRST].filter(Boolean).join(" ");
    if (c) return { ...a, classed: { class: c.class, confirm: c.confirm, ...(c.strict && { strict: true as const }), ...(c.light && { light: c.light }), ...(c.per && { per: c.per }), why: c.why, ...(c.look && { look: c.look }), ...(c.unless && { unless: c.unless }), ...(c.when && { when: c.when }) } };
    return open ? { ...a, unclassed: true as const } : a;
  });
}

export function buildFromLive(input: BuildInput): { catalog: Catalog | null; report: BuildReport; failures: string[]; undocumented: UndocumentedEntry[] } {
  const failures: string[] = [];
  const report: BuildReport = { counts: {}, newIds: [], carried: [], aliases: [], headerChanges: [], droppedParams: [] };
  const holds = input.headerHolds ?? [];

  // previous actions by (family, opKey) — several may share one (twin categories of one family); all keep their ids
  const byKey = new Map<string, CatalogAction[]>();
  for (const a of input.previous.actions) {
    const k = `${familyOf(a.category)} ${opKey(a.method, a.path)}`;
    byKey.set(k, [...(byKey.get(k) ?? []), a]);
  }
  const listed: Record<Tree, Set<string>> = { v3: new Set(), "2021-07-28": new Set() };
  for (const t of TREES) for (const o of input.trees[t].ops) listed[t].add(opKey(o.method, o.path));

  // The category a service's new ops should join: the one its matched ops already use most.
  const homeOf = new Map<string, string>();
  for (const t of TREES) {
    const votes = new Map<string, Map<string, number>>();
    for (const o of input.trees[t].ops) for (const p of byKey.get(`${t} ${opKey(o.method, o.path)}`) ?? []) {
      const m = votes.get(o.service) ?? new Map(); m.set(p.category, (m.get(p.category) ?? 0) + 1); votes.set(o.service, m);
    }
    for (const [svc, m] of votes) homeOf.set(`${t} ${svc}`, [...m].sort((a, b) => b[1] - a[1])[0][0]);
  }

  const out: CatalogAction[] = [];
  for (const t of TREES) {
    const tree = input.trees[t];
    report.counts[`${t} ops`] = tree.ops.length;
    if (tree.ops.length < input.floors[t]) failures.push(`${t}: ${tree.ops.length} ops, floor ${input.floors[t]}`);
    for (const o of tree.ops) {
      const spec = tree.specs.get(o.url);
      if (!spec) { failures.push(`no spec for ${o.url}`); continue; }
      const fresh = extractActions(spec, "x").find((a) => a.method === o.method.toUpperCase() && opKey(a.method, a.path) === opKey(o.method, o.path));
      if (!fresh) { failures.push(`shape changed: ${o.url} does not describe ${o.method} ${o.path}`); continue; }
      const key = opKey(o.method, o.path);
      // Undeclared placeholders: 11 ops answered "missing path param" at call time because GHL never declared them.
      for (const name of placeholders(fresh.path)) {
        if (!fresh.parameters.some((p) => p.in === "path" && p.name === name)) {
          fresh.parameters.push({ name, in: "path", required: true, type: "string", description: "path parameter (undeclared in GHL docs)" });
        }
      }
      const dep = input.deprecated[t].get(key);
      // On the pages that name this 403; the plain workflow list has no such limit.
      const notes = t === "v3" && fresh.description.includes("WORKFLOW_API_NOT_ENABLED_FOR_LOCATION") ? [WORKFLOWS_NOTE] : [];
      const shape = (id: string, category: string, versionHeader: string | null, aliases?: Record<string, string>, marks: Pick<CatalogAction, "unclassed" | "classed"> = {}): CatalogAction => ({
        ...fresh, id, category, versionHeader,
        ...(spec["x-agency-token"] ? { agencyToken: true as const } : {}),
        ...(dep !== undefined ? { deprecated: { replacement: dep } } : {}),
        ...(notes.length ? { notes } : {}),
        ...(aliases && Object.keys(aliases).length ? { paramAliases: aliases } : {}),
        ...marks,
      });
      const matches = byKey.get(`${t} ${key}`) ?? [];
      if (matches.length) {
        for (const p of matches) {
          const held = t === "v3" && holds.some((h) => fresh.path.startsWith(h));
          const header = t === "v3" && !held ? fresh.versionHeader : p.versionHeader;
          if (header !== p.versionHeader) report.headerChanges.push({ id: p.id, from: p.versionHeader, to: header });
          const oldNames = placeholders(p.path); const newNames = placeholders(fresh.path);
          const aliases: Record<string, string> = {};
          // Carry earlier aliases forward (old → whatever the slot is called now), or the next rebuild forgets them.
          for (const [from, to] of Object.entries(p.paramAliases ?? {})) {
            const slot = oldNames.indexOf(to);
            const now = slot >= 0 ? newNames[slot] : undefined;
            if (now && now !== from) aliases[from] = now;
          }
          oldNames.forEach((n, i) => { if (newNames[i] && newNames[i] !== n) aliases[n] = newNames[i]; });
          if (Object.keys(aliases).length) report.aliases.push({ id: p.id, aliases });
          const action = shape(p.id, p.category, header, aliases, { ...(p.unclassed && { unclassed: p.unclassed }), ...(p.classed && { classed: p.classed }) });
          // Params GHL stopped documenting are kept, optional, so a caller's filter is not silently dropped ("Nothing removed").
          const dropped = p.parameters.filter((q) => q.in !== "path" && !action.parameters.some((x) => x.name === q.name && x.in === q.in));
          if (dropped.length) {
            action.parameters = [...action.parameters, ...dropped.map((q) => ({ ...q, required: false,
              // The day it was first missed stays, however often the catalogue is rebuilt.
              description: /\(no longer in GHL's docs since [^)]*\)/.test(q.description) ? q.description : `${q.description ? `${q.description} ` : ""}(no longer in GHL's docs since ${input.today}; kept so existing calls still send it)` }))];
            report.droppedParams.push({ id: p.id, params: dropped.map((q) => q.name) });
          }
          out.push(action);
        }
      } else {
        const category = homeOf.get(`${t} ${o.service}`) ?? `${o.service}${t === "v3" ? "-v3" : ""}`;
        const id = input.idOverrides?.[`${t} ${key}`] ?? `${category}__${o.slug}`;
        report.newIds.push(id);
        out.push(shape(id, category, fresh.versionHeader));
      }
    }
  }

  // Carry over every previous action its family's tree no longer lists. Nothing is removed (spec rule 7).
  const undocumented = [...input.undocumented];
  const listedIds = new Set(undocumented.map((u) => u.id));
  for (const p of input.previous.actions) {
    const fam = familyOf(p.category); const key = opKey(p.method, p.path);
    if (listed[fam].has(key)) continue;
    const other: Tree = fam === "v3" ? "2021-07-28" : "v3";
    if (listed[other].has(key)) {
      // The other tree's page is now the only one, so its DEPRECATED mark counts for this id too.
      const dep = input.deprecated[other].get(key);
      // So does its form: the twin was built from that page a moment ago.
      const twin = out.find((a) => familyOf(a.category) === other && opKey(a.method, a.path) === key);
      out.push({ ...p, ...(twin?.requestBody && { requestBody: twin.requestBody }), ...(dep !== undefined ? { deprecated: { replacement: dep } } : {}),
        notes: [...(p.notes ?? []).filter((n) => !/^documented only under/.test(n)), `documented only under ${other}`] });
      report.carried.push({ id: p.id, why: `documented only under ${other}` });
      continue;
    }
    let entry = undocumented.find((u) => u.id === p.id);
    if (!entry && input.acceptUndocumented) { entry = { id: p.id, opKey: key, since: input.today, note: "not in either live docs tree" }; undocumented.push(entry); }
    if (!entry && !listedIds.has(p.id)) { failures.push(`${p.id} (${key}) is not in the live docs and not on data/undocumented.json — add it or pass --accept-undocumented`); continue; }
    out.push({ ...p, notes: [...(p.notes ?? []).filter((n) => !/^undocumented since/.test(n)), `undocumented since ${entry!.since}`] });
    report.carried.push({ id: p.id, why: `undocumented since ${entry!.since}` });
  }

  const seen = new Map<string, number>();
  for (const a of out) seen.set(a.id, (seen.get(a.id) ?? 0) + 1);
  for (const [id, n] of seen) if (n > 1) failures.push(`id collision: ${id} (${n} actions)`);

  let marked = out;
  try { marked = classWrites(out, input.classed ?? {}); } catch (e) { failures.push((e as Error).message); }

  report.counts.actions = out.length;
  report.counts.unclassed = marked.filter((a) => a.unclassed).length;
  report.counts.opKeys = new Set(out.map((a) => opKey(a.method, a.path))).size;
  report.counts.new = report.newIds.length;
  report.counts.carried = report.carried.length;
  if (failures.length) return { catalog: null, report, failures, undocumented };
  const catalog: Catalog = {
    generatedAt: input.fetchedAt,
    source: { site: `${DOCS.replace(/^https:\/\//, "")}`, fetchedAt: input.fetchedAt, llms: Object.fromEntries(TREES.map((t) => [t, input.trees[t].sha256])) },
    baseUrl: input.previous.baseUrl || "https://services.leadconnectorhq.com",
    totalActions: out.length,
    categories: [...new Set(out.map((a) => a.category))].sort(),
    actions: marked,
  };
  return { catalog, report, failures, undocumented };
}
