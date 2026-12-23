// The server as a client starts it, over stdio: calls that arrive together cannot get past the question (check of 8849a100, 2026-12-23).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = fileURLToPath(new URL("..", import.meta.url)), built = join(root, "dist", "stdio.js");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

for (const entry of [join(root, "src", "stdio.ts"), ...(existsSync(built) && existsSync(join(root, "dist", "name-question.js")) ? [built] : [])]) test(`${entry.endsWith(".ts") ? "the source" : "the build"} over stdio: 40 tags and 4 times the same message, sent together with confirm=true`, async () => {
  mkdirSync(join(root, ".cache"), { recursive: true }); const dir = mkdtempSync(join(root, ".cache", "test-together-")), log = join(dir, "sent.txt");
  const client = new Client({ name: "test", version: "1" });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "--import", join(root, "tests", "fixtures", "no-network.mjs"), entry], cwd: root, stderr: "ignore", env: { PATH: process.env.PATH!, GHL_API_TOKEN: "pit-test", FAKE_LOG: log } }));
    assert.equal(client.getServerVersion()?.version, JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version, "the client can show what runs");
    const sent = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((l) => l && !l.startsWith("GET")) : []);
    const send = (calls: [string, object][]) => Promise.all(calls.map(async ([action_id, params]) => ((await client.callTool({ name: "execute_action", arguments: { action_id, params, confirm: true } })) as any).structuredContent.status));
    const tags = Array.from({ length: 40 }, (_, n): [string, object] => ["contacts__add-tags", { contactId: `ct${n}`, tags: ["vip"] }]), message = Array.from({ length: 4 }, (): [string, object] => ["conversations-v3__send-a-new-message", { type: "SMS", contactId: "ct1", message: "Hi" }]);
    assert.deepEqual(new Set(await send([...tags, ...message])), new Set(["confirmation_required"])); assert.deepEqual(sent(), []);
    await wait(5_600); assert.deepEqual(new Set(await send([...tags, ...message])), new Set([200]));
    assert.equal(sent().filter((l) => l.endsWith("/tags")).length, 40); assert.equal(sent().filter((l) => l.endsWith("/messages")).length, 1, "the same message goes once, for all four");
  } finally { await client.close(); rmSync(dir, { recursive: true, force: true }); }
});
