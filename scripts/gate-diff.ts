/**
 * Which confirmation gates a catalogue rebuild or a changed class moved (W3, 2026-10-29). Lists:
 *   weakened  — an id in both catalogues whose gate went from required to not, or lost a risk kind
 *   tightened — an id in both that did not ask and asks now
 *   open      — a write only the new catalogue has that runs without asking, because its class lets it
 *   unclassed — writes nobody has classed yet; they ask first, and the tests fail until somebody reads them
 * Each weakened or open line needs a written reason: the sentence in data/classed-writes.json.
 *
 * Both catalogues are judged by the risk.ts of this checkout, so a changed RULE does not show here; its tests do that. A
 * catalogue from before 2026-12-23 has classes for few writes, so nearly all of its writes count as asking.
 *
 *   npx tsx scripts/gate-diff.ts [old-catalog.json]   (default: main's data/catalog.json via git)
 */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inferActionRisk } from "../src/risk.js";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import type { Catalog } from "../src/types.js";

type WriteRow = { id: string; method: string; path: string; summary: string };

export interface GateDiff {
  weakened: { id: string; from: string[]; to: string[]; wasGated: boolean; isGated: boolean }[];
  tightened: WriteRow[];
  open: (WriteRow & { why: string })[];
  unclassed: string[];
}

export function gateDiff(oldCat: Catalog, newCat: Catalog): GateDiff {
  const before = new Map(oldCat.actions.map((a) => [a.id, inferActionRisk(a, oldCat.actions)]));
  const out: GateDiff = { weakened: [], tightened: [], open: [], unclassed: newCat.actions.filter((a) => a.unclassed).map((a) => a.id) };
  for (const a of newCat.actions) {
    const now = inferActionRisk(a, newCat.actions);
    const was = before.get(a.id);
    if (!was) {
      if (a.method !== "GET" && !now.requiresConfirmation) out.open.push({ id: a.id, method: a.method, path: a.path, summary: a.summary, why: a.classed?.why ?? "" });
      continue;
    }
    if (!was.requiresConfirmation && now.requiresConfirmation) out.tightened.push({ id: a.id, method: a.method, path: a.path, summary: a.summary });
    const lost = was.kinds.filter((k) => !now.kinds.includes(k));
    if ((was.requiresConfirmation && !now.requiresConfirmation) || lost.length) {
      out.weakened.push({ id: a.id, from: was.kinds, to: now.kinds, wasGated: was.requiresConfirmation, isGated: now.requiresConfirmation });
    }
  }
  return out;
}

const isMain = process.argv[1] ? import.meta.url === new URL(process.argv[1], "file:").href : false;
if (isMain) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const oldRaw = process.argv[2] ? readFileSync(process.argv[2], "utf8")
    : execFileSync("git", ["-C", root, "show", "main:data/catalog.json"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const oldCat = applyCatalogOverrides(JSON.parse(oldRaw));
  const newCat = applyCatalogOverrides(JSON.parse(readFileSync(new URL("../data/catalog.json", import.meta.url), "utf8")));
  const d = gateDiff(oldCat, newCat);
  console.log(`weakened: ${d.weakened.length}`);
  for (const w of d.weakened) console.log(`  ${w.id}  gated ${w.wasGated}→${w.isGated}  kinds ${w.from.join(",")} → ${w.to.join(",")}`);
  console.log(`tightened: ${d.tightened.length}`);
  for (const w of d.tightened) console.log(`  ${w.method.padEnd(6)} ${w.path}  ${w.id}  — ${w.summary}`);
  console.log(`new writes that do not ask: ${d.open.length}`);
  for (const w of d.open) console.log(`  ${w.method.padEnd(6)} ${w.path}  ${w.id}  — ${w.why}`);
  console.log(`unclassed writes, asking first: ${d.unclassed.length}`);
  for (const id of d.unclassed) console.log(`  ${id}`);
}
