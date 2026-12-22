/**
 * Whose object is it? Three invoice operations (six ids, both docs trees) take only the object's id: GHL documents no field
 * for the account, so an agency token could change an invoice of any client. Under GHL_ALLOWED_LOCATIONS the object is read
 * from the chosen account first, with the documented read that does take the account, and the call goes on only when that
 * read shows it. Sending an extra altId along would prove nothing: nothing says GHL looks at it there.
 */
import { executeAction, type ExecuteOptions } from "./executor.js";
import type { CatalogAction } from "./types.js";

interface OwnerRead { read: string; id: string; what: string; list?: string }
const READS: Record<string, OwnerRead> = {
  "POST /invoices/schedule/{scheduleId}/updateAndSchedule": { read: "/invoices/schedule/{scheduleId}", id: "scheduleId", what: "invoice schedule" },
  "PATCH /invoices/stats/last-visited-at": { read: "/invoices/{invoiceId}", id: "invoiceId", what: "invoice" },
  "PATCH /invoices/estimate/stats/last-visited-at": { read: "/invoices/estimate/list", id: "estimateId", what: "estimate", list: "estimates" }, // no read by id is documented
};
const PAGE = 100, PAGES = 5;

const readOf = (action: Pick<CatalogAction, "method" | "path">): OwnerRead | undefined => READS[`${action.method} ${action.path}`];
export const needsOwnerCheck = (action: Pick<CatalogAction, "method" | "path">) => readOf(action) !== undefined;

/** Why the object is not shown to be the account's, or null. Only reads are sent. */
export async function ownerProblem(action: CatalogAction, params: Record<string, unknown>, accountId: string, token: string,
  catalog: { actions: CatalogAction[]; baseUrl: string }, opts: ExecuteOptions = {}): Promise<string | null> {
  const r = readOf(action);
  if (!r) return null;
  const id = params[r.id];
  if (typeof id !== "string" || !id.trim()) return `${r.id} must be the id of one ${r.what}.`;
  const reads = catalog.actions.filter((a) => a.method === "GET" && a.path === r.read);
  const read = reads.find((a) => a.category === action.category) ?? reads[0];
  if (!read) return `The read that shows whose ${r.what} it is is not in the catalogue.`;

  // The list was asked for with the allowed altId, so a row that names no account belongs to it; one that names another does not.
  const mine = (o: unknown, listed: boolean) => {
    const x = (o ?? {}) as Record<string, unknown>;
    return x._id === id && (x.altId === accountId || (listed && x.altId === undefined)) && (x.altType === undefined || x.altType === "location");
  };
  for (let page = 0; page < (r.list ? PAGES : 1); page++) {
    const { status, data } = await executeAction(read, { altId: accountId, altType: "location", ...(r.list ? { limit: String(PAGE), offset: String(page * PAGE) } : { [r.id]: id }) }, token, catalog.baseUrl, opts);
    if (status !== 200) return `Could not read the ${r.what} in ${accountId} to see whose it is (HTTP ${status}). The token needs the scope for ${read.id}.`;
    if (!r.list) return mine(data, false) ? null : `${r.what} ${id} is not shown to belong to ${accountId}.`;
    const rows = (data as Record<string, unknown> | null)?.[r.list];
    if (!Array.isArray(rows)) break;
    if (rows.some((o) => mine(o, true))) return null;
    if (rows.length < PAGE) break;
  }
  return `${r.what} ${id} is not among the ${r.list ? `newest ${PAGE * PAGES} ` : ""}${r.what}s of ${accountId}.`;
}
