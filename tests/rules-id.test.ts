// 2026-12-23: a dist/ built before the December catalogue read it with the old rules and ran 44 new writes without asking.
// Two answers: rules and catalogue carry one id and the server does not start when they differ; and for a build that knows
// nothing of ids, every write that asks says so in words the old rules gate on.
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { rulesIdOf } from "../scripts/build-catalog.js";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import { inferActionRisk } from "../src/risk.js";
import { RULES_ID } from "../src/rules-id.js";
import { inferActionRisk as oldRisk } from "./fixtures/risk-2026-11.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const catalogFile = join(root, "data", "catalog.json");
const A = "aaaaaaaaaaaaaaaaaaa1", C = "ccccccccccccccccccc3";

/** A copy of the server beside the repo's node_modules, so that its catalogue can be changed. */
function copy<T>(change: (catalog: any) => void, use: (dir: string) => T): T {
  mkdirSync(join(root, ".cache"), { recursive: true });
  const dir = mkdtempSync(join(root, ".cache", "test-rules-"));
  const done = () => rmSync(dir, { recursive: true, force: true });
  try {
    cpSync(join(root, "src"), join(dir, "src"), { recursive: true }); mkdirSync(join(dir, "data"));
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    const catalog = JSON.parse(readFileSync(catalogFile, "utf8")); change(catalog);
    writeFileSync(join(dir, "data", "catalog.json"), JSON.stringify(catalog)); cpSync(join(root, "data", "catalog-v4.json"), join(dir, "data", "catalog-v4.json"));
    const out = use(dir);
    if (out instanceof Promise) return out.finally(done) as T;
    done(); return out;
  } catch (e) { done(); throw e; }
}
const start = (dir: string) => spawnSync(process.execPath, ["--import", "tsx", join(dir, "src", "stdio.ts")], { cwd: dir, input: "", encoding: "utf8", timeout: 20000, env: { PATH: process.env.PATH, GHL_API_TOKEN: "pit-test" } });

test("the id in src/rules-id.ts and in the catalogue is the hash of the rules as they are now", () => {
  assert.equal(RULES_ID, rulesIdOf(), "a rule changed: run npm run build-catalog -- --reclass");
  assert.equal(JSON.parse(readFileSync(catalogFile, "utf8")).rulesId, RULES_ID);
});

test("the server refuses to start on a catalogue of other rules, or of none", () => {
  for (const change of [(c: any) => { c.rulesId = "0000000000000000"; }, (c: any) => { delete c.rulesId; }]) copy(change, (dir) => {
    const r = start(dir);
    assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /npm run build/); assert.equal(r.stdout, "");
  });
  copy(() => {}, (dir) => assert.equal(start(dir).status, 0, "and starts on its own"));
});

test("a build from before December asks for every write that asks today", () => {
  const c = applyCatalogOverrides(JSON.parse(readFileSync(catalogFile, "utf8")));
  const loose = c.actions.filter((a) => a.method !== "GET" && inferActionRisk(a, c.actions).requiresConfirmation && !oldRisk(a, c.actions).requiresConfirmation).map((a) => a.id);
  assert.deepEqual(loose, []);
});

test("a limit that is set but holds no id stops the start, instead of meaning no limit", () => {
  for (const GHL_ALLOWED_LOCATIONS of ["", ",", " ", " , "]) {
    const r = spawnSync(process.execPath, ["--import", "tsx", join(root, "src", "stdio.ts")], { cwd: root, input: "", encoding: "utf8", timeout: 20000, env: { PATH: process.env.PATH, GHL_API_TOKEN: "pit-test", GHL_ALLOWED_LOCATIONS } });
    assert.equal(r.status, 1, JSON.stringify(GHL_ALLOWED_LOCATIONS)); assert.match(r.stderr, /GHL_ALLOWED_LOCATIONS/);
  }
});

async function connect(env: Record<string, string>, entry: string) {
  const client = new Client({ name: "t", version: "0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: entry.endsWith(".ts") ? ["--import", "tsx", entry] : [entry], cwd: root, env: { PATH: process.env.PATH!, ...env }, stderr: "pipe" }));
  return client;
}

test("src/stdio.ts gives the server the limit from GHL_ALLOWED_LOCATIONS, with an accounts file and with one token; so does the build", async () => {
  mkdirSync(join(root, ".cache"), { recursive: true });
  const dir = mkdtempSync(join(root, ".cache", "test-stdio-"));
  try {
    const accounts = join(dir, "accounts.json");
    writeFileSync(accounts, JSON.stringify({ accounts: [A, C].map((id) => ({ id, name: id, token: `pit-${id}` })) }));
    const built = join(root, "dist", "stdio.js");
    const entries = [join(root, "src", "stdio.ts"), ...(existsSync(built) && existsSync(join(root, "dist", "rules-id.js")) ? [built] : [])];
    for (const entry of entries) for (const env of [{ GHL_ACCOUNTS_FILE: accounts }, { GHL_API_TOKEN: "pit-test" }] as Record<string, string>[]) {
      // A preview: nothing can leave, whatever the answer.
      const ask = async (extra: Record<string, string>) => {
        const client = await connect({ ...env, ...extra }, entry);
        try { return await client.callTool({ name: "execute_action", arguments: { action_id: "contacts-v3__create-contact", params: { firstName: "T", locationIds: [C] }, locationId: A, dry_run: true } }) as any; } finally { await client.close(); }
      };
      const limited = await ask({ GHL_ALLOWED_LOCATIONS: A });
      assert.equal(limited.isError, true, entry); assert.match(limited.structuredContent.error, new RegExp(`GHL_ALLOWED_LOCATIONS.*${C}`));
      assert.notEqual((await ask({})).isError, true, "without the setting there is no limit");
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
