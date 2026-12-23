// Loaded with --import before the server: nothing leaves this machine. Each request is written to FAKE_LOG, and answered after a while.
import { appendFileSync } from "node:fs";
globalThis.fetch = async (url, init = {}) => {
  appendFileSync(process.env.FAKE_LOG, `${init.method ?? "GET"} ${new URL(String(url)).pathname}\n`);
  await new Promise((r) => setTimeout(r, 200));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
};
