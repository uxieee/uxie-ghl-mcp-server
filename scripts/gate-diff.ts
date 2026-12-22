/**
 * Which confirmation gates a catalogue rebuild changed (W3, 2026-10-29). risk.ts gates partly on description words, so
 * new descriptions can quietly ungate a write. Lists:
 *   weakened  — an id in both catalogues whose gate went from required to not, or lost a risk kind
 *   tightened — an id in both that did not ask and asks now. Longer descriptions do this by accident (20 ids in the
 *               December 2026 rebuild, a search among them), so each needs a class in data/classed-writes.json or a rule
 *   newWrites — every id only in the new catalogue that writes (non-GET) without asking for confirmation
 *   classedOpen — the same, but let through on purpose by a confirm:false entry in data/classed-writes.json
 *   unclassed — the new catalogue's writes nobody has classed yet; they ask first
 * Each weakened or newWrites line needs a ruling: a risk.ts rule with a test, or a written reason it stands.
 *
 * Both catalogues are judged by the risk.ts of this checkout, so a changed RULE does not show here; its tests do that.
 *
 *   npx tsx scripts/gate-diff.ts [old-catalog.json]   (default: main's data/catalog.json via git)
 */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inferActionRisk } from "../src/risk.js";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import type { Catalog, ClassedWrite } from "../src/types.js";

type WriteRow = { id: string; method: string; path: string; summary: string };

export interface GateDiff {
  weakened: { id: string; from: string[]; to: string[]; wasGated: boolean; isGated: boolean }[];
  tightened: WriteRow[];
  newWrites: WriteRow[];
  classedOpen: WriteRow[];
  unclassed: string[];
}

export function gateDiff(oldCat: Catalog, newCat: Catalog, classed: Record<string, ClassedWrite> = {}): GateDiff {
  const before = new Map(oldCat.actions.map((a) => [a.id, inferActionRisk(a, oldCat.actions)]));
  const out: GateDiff = { weakened: [], tightened: [], newWrites: [], classedOpen: [], unclassed: newCat.actions.filter((a) => a.unclassed).map((a) => a.id) };
  for (const a of newCat.actions) {
    const now = inferActionRisk(a, newCat.actions);
    const was = before.get(a.id);
    if (!was) {
      if (a.method !== "GET" && !now.requiresConfirmation) {
        (classed[a.id]?.confirm === false ? out.classedOpen : out.newWrites).push({ id: a.id, method: a.method, path: a.path, summary: a.summary });
      }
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
  const classes: Record<string, ClassedWrite> = JSON.parse(readFileSync(new URL("../data/classed-writes.json", import.meta.url), "utf8"));
  const d = gateDiff(oldCat, newCat, classes);
  console.log(`weakened: ${d.weakened.length}`);
  for (const w of d.weakened) console.log(`  ${w.id}  gated ${w.wasGated}→${w.isGated}  kinds ${w.from.join(",")} → ${w.to.join(",")}`);
  console.log(`tightened: ${d.tightened.length}`);
  for (const w of d.tightened) console.log(`  ${w.method.padEnd(6)} ${w.path}  ${w.id}  — ${classes[w.id]?.class ?? "NO CLASS: by a rule or by its words"}`);
  console.log(`new ungated writes: ${d.newWrites.length}`);
  for (const w of d.newWrites) console.log(`  ${w.method.padEnd(6)} ${w.path}  ${w.id}  — ${w.summary}`);
  console.log(`new writes classed as reads, no confirmation: ${d.classedOpen.length}`);
  for (const w of d.classedOpen) console.log(`  ${w.method.padEnd(6)} ${w.path}  ${w.id}  — ${classes[w.id].why}`);
  console.log(`unclassed writes, asking first: ${d.unclassed.length}`);
  for (const id of d.unclassed) console.log(`  ${id}`);
}
