/**
 * GHL_ASK_PERSON=1: the question goes to the person and not to the agent. The server asks the client to show a form (MCP calls this
 * "elicitation"), and only a yes in that form sends. The ticket of sends.ts stops an agent that forgets to ask; this also stops one
 * that says yes by itself. A program can still answer a form for the person, a hook of the client for example.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export type Said = "yes" | "no" | "nothing";
export interface AskPerson {
  /** Whether this client can show a form. */
  can(): boolean;
  /** One form at a time. Anything but a clear yes is none; `nothing` when the form was closed or nobody came. */
  ask(question: string, signal?: AbortSignal): Promise<Said>;
}
/** So long a form stays open. */
export const FORM_MS = 10 * 60_000;
export const SWITCH_OFF = "To work without this, take GHL_ASK_PERSON out of the settings of this server and start it again; then the agent asks in the chat.";

/** "1" is on; not set, empty or "0" is off. Any other word could mean both, so the server does not start with it. */
export function askPersonSwitch(value: string | undefined): boolean {
  if (value === undefined || value === "" || value === "0") return false;
  if (value === "1") return true;
  throw new Error('GHL_ASK_PERSON must be "1" (a person answers a form in the client before a message, a charge or a delete goes out), or "0", or not set.');
}

export function askPerson(server: McpServer, formMs = FORM_MS): AskPerson {
  let last: Promise<unknown> = Promise.resolve();
  const show = async (question: string, signal?: AbortSignal): Promise<Said> => {
    if (signal?.aborted) return "nothing";
    try {
      const a = await server.server.elicitInput({ mode: "form", message: question,
        requestedSchema: { type: "object", properties: { answer: { type: "string", title: "Do this now?", enum: ["yes", "no"] } }, required: ["answer"] } }, { timeout: formMs, signal });
      return a.action === "accept" ? (a.content?.answer === "yes" ? "yes" : "no") : a.action === "decline" ? "no" : "nothing";
    } catch { return "nothing"; } // the time is over, the client is gone, or its answer is no answer to this form
  };
  return {
    // A client from before the two modes had names says only `elicitation: {}`, and means the form.
    can() { const e = server.server.getClientCapabilities()?.elicitation; return !!e && (e.form !== undefined || !("url" in e)); },
    ask(question, signal) { const turn = last.then(() => show(question, signal)); last = turn; return turn; },
  };
}
