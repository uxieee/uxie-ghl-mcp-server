#!/usr/bin/env node
/**
 * Local stdio entry point for the GHL MCP server.
 * Runs on the user's machine — token stays local, never sent over the network.
 *
 * Usage:
 *   GHL_API_TOKEN=pit-xxx npx tsx src/stdio.ts
 *
 * Or in Claude Code:
 *   claude mcp add ghl-local -e GHL_API_TOKEN=pit-xxx -- npx tsx src/stdio.ts
 *
 * Or in Codex CLI:
 *   codex mcp add ghl-local --env GHL_API_TOKEN=pit-xxx -- npx tsx src/stdio.ts
 *
 * Or in opencode (opencode.json):
 *   { "mcp": { "uxie-ghl": { "type": "local",
 *       "command": ["npx", "tsx", "src/stdio.ts"],
 *       "environment": { "GHL_API_TOKEN": "pit-xxx" } } } }
 */

import { serverInstructions } from "./instructions.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { buildSearchIndex } from "./search.js";
import { registerTools, buildCatalogData } from "./tools.js";
import { askPerson, askPersonSwitch } from "./ask-person.js";
import { RateBudget } from "./rate-budget.js";
import { ACTION_TIPS, getSearchBoosts } from "./action-tips.js";
import { applyCatalogOverrides } from "./catalog-overrides.js";
import { RULES_ID } from "./rules-id.js";
import type { Catalog } from "./types.js";
import { makeV4, strangeAreas, v3Areas, V3_BY_DEFAULT, v3Wishes } from "./v4.js";
import { parseAccountsFile, type AccountsRegistry } from "./accounts.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
/** What runs here, for the client to show. */
const { version } = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf-8")) as { version: string };
const catalogPath = join(__dirname, "..", "data", "catalog.json");
const typedCatalog: Catalog = applyCatalogOverrides(
  JSON.parse(readFileSync(catalogPath, "utf-8"))
);

// A build of other rules would read this catalogue without knowing what it says must ask (rules-id.ts).
if (typedCatalog.rulesId !== RULES_ID) {
  console.error("Error: this build and data/catalog.json do not belong together, so it cannot know which calls must ask first. Run: npm run build");
  process.exit(1);
}

// Multi sub-account: a PATH to a secrets file, never the secrets themselves. Claude Code
// writes env values verbatim into ~/.claude.json, so putting N tokens there would ship every
// PIT on every request and park them in a file people paste into bug reports.
const accountsPath = process.env.GHL_ACCOUNTS_FILE || "";
// Optional per-project scope. One shared accounts file, narrowed per folder: a client
// project sees only that client, your own workspace sees everything.
const allowedLocations = (process.env.GHL_ALLOWED_LOCATIONS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
// Set but empty is a limit somebody meant to give, not the wish for none.
if (process.env.GHL_ALLOWED_LOCATIONS !== undefined && allowedLocations.length === 0) {
  console.error("Error: GHL_ALLOWED_LOCATIONS is set but holds no sub-account id, so it is not clear which accounts this server may reach. Put the ids in, separated by commas, or remove the setting for no limit.");
  process.exit(1);
}
// A person answers a form of the client before a call that needs its own yes (ask-person.ts).
let personAnswers = false;
try { personAnswers = askPersonSwitch(process.env.GHL_ASK_PERSON); } catch (err) { console.error(`Error: ${(err as Error).message}`); process.exit(1); }
let accounts: AccountsRegistry | undefined;
if (accountsPath) {
  try {
    accounts = parseAccountsFile(readFileSync(accountsPath, "utf-8"), allowedLocations);
  } catch (err) {
    console.error(`Error reading GHL_ACCOUNTS_FILE (${accountsPath}): ${(err as Error).message}`);
    process.exit(1);
  }
}

const apiToken = process.env.GHL_API_TOKEN || "";
if (!accounts && !apiToken) {
  console.error("Error: set GHL_ACCOUNTS_FILE (multi sub-account) or GHL_API_TOKEN (single).");
  console.error("");
  console.error("  GHL_ACCOUNTS_FILE — path to a JSON file, chmod 600:");
  console.error('    { "accounts": [ { "id": "<locationId>", "name": "Client", "token": "pit-..." } ],');
  console.error('      "default": "<locationId>" }');
  console.error("");
  console.error("Set it when adding to Claude Code, Codex CLI, or opencode:");
  console.error(
    "  claude mcp add ghl -e GHL_API_TOKEN=pit-xxx -- npx tsx src/stdio.ts"
  );
  console.error(
    "  codex mcp add ghl --env GHL_API_TOKEN=pit-xxx -- npx tsx src/stdio.ts"
  );
  console.error(
    '  opencode: add to opencode.json under mcp -> { "type": "local", "command": ["npx", "tsx", "src/stdio.ts"], "environment": { "GHL_API_TOKEN": "pit-xxx" } }'
  );
  process.exit(1);
}

// HighLevel's API version 4 (v4.ts). The commands that are new in it stand beside the others.
const catalog4 = JSON.parse(readFileSync(join(__dirname, "..", "data", "catalog-v4.json"), "utf-8")) as Catalog;
const strange = strangeAreas(process.env.GHL_API_V3_AREAS, [typedCatalog, catalog4]);
if (strange.length) console.error(`GHL_API_V3_AREAS names no service with ${strange.map((x) => JSON.stringify(x.slice(0, 40))).join(", ")}, so that word changes nothing. The README has the names.`);
const v4 = makeV4(typedCatalog, catalog4, v3Areas(process.env.GHL_API_V3_AREAS, V3_BY_DEFAULT), v3Wishes(process.env.GHL_API_V3_AREAS));
typedCatalog.actions.push(...v4.actions.filter((a) => !v4.ruleOf(a.id) && !v4.isOff(a)));
const searchIndex = buildSearchIndex(typedCatalog.actions, getSearchBoosts(ACTION_TIPS));
const { actionById, categorySummary } = buildCatalogData(typedCatalog);
// GHL's documented limits, one budget per account (W3, 2026-10-29) — not a flat 60/min shared by every account.
const rateBudget = new RateBudget();

const server = new McpServer(
  { name: "ghl-mcp-server", version },
  {
    instructions: serverInstructions(typedCatalog, personAnswers),
  }
);

registerTools(server, {
  catalog: typedCatalog,
  searchIndex,
  actionById,
  categorySummary,
  getToken: () => apiToken,
  accounts,
  allowedLocations,
  rateBudget,
  ...(personAnswers && { askPerson: askPerson(server) }),
  actionTips: ACTION_TIPS,
  v4,
});

const transport = new StdioServerTransport();
await server.connect(transport);
