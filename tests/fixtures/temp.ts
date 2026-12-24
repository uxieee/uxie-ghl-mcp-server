import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const made = new Set<string>();
/** Removed for good: a folder of a test may hold a real id. */
export const removeTemp = (dir: string) => { if (made.delete(dir)) rmSync(dir, { recursive: true, force: true }); };
process.on("exit", () => { for (const dir of [...made]) removeTemp(dir); });
/** A temporary folder that is gone when the test process ends, also after a failure. */
export function tempDir(prefix: string): string { const dir = mkdtempSync(join(tmpdir(), prefix)); made.add(dir); return dir; }
