/**
 * Multi sub-account support.
 *
 * A GoHighLevel Private Integration Token is hard-bound to ONE sub-account — proven: passing
 * another location's id returns 403 "The token does not have access to this location". GHL's
 * own MCP server only does multi-account over OAuth; its list_locations returns
 * "dependencies are not configured" for any PIT, agency-scoped or not.
 *
 * So multi-account here means holding N PITs and choosing one per call. Every request GHL
 * receives is byte-identical to a single-token connection, which is what makes this safe:
 * no privilege is gained that GHL had not already granted to that individual token.
 *
 * Secrets live in a FILE, not in the MCP client config. Claude Code writes header and env
 * values verbatim into ~/.claude.json, so a token map placed there would ship every PIT on
 * every request — including tools/list — and land them in a file people paste into bug
 * reports. A path is not a secret. This mirrors the sibling internal MCP's GHL_TOK_FILE.
 */

export interface Account {
  /** The GHL sub-account (location) id this token belongs to. */
  id: string;
  /** Human label, used by list_locations so the agent can offer a choice. */
  name: string;
  token: string;
}

export interface AccountsFile {
  accounts: Account[];
  /** Optional id used when the caller omits locationId and more than one account exists. */
  default?: string;
}


/**
 * Ask GHL whether this token reaches this location, and what the location is called.
 *
 * The single place that call is made. `AccountsRegistry.verify` uses it to re-check a
 * configured account's binding; the `accounts add` CLI uses it to refuse a pairing before
 * writing it. Two copies of this would be two definitions of what "verified" means, on the
 * write path and the read path of the same file.
 *
 * A PIT is bound to one sub-account, so the status code IS the answer: 200 for its own
 * location, 403 for any other, 401 once revoked.
 */
export async function probeLocation(
  token: string,
  locationId: string,
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; name: string } | { ok: false; status: number; why: string }> {
  let res: Response;
  try {
    res = await fetchImpl(`${baseUrl}/locations/${locationId}`, asks(token));
  } catch (e) {
    // A network failure is not evidence about the token. Callers must not treat it as one.
    return { ok: false, status: 0, why: `could not reach GHL (${(e as Error).message})` };
  }
  if (res.status === 401) return { ok: false, status: 401, why: "the token is not valid (401) — it may have been revoked, or it lacks the locations read scope" };
  if (res.status === 403) {
    return { ok: false, status: 403,
      why: "this token has no access to that location (403) — either the id and the token belong to different sub-accounts, or the token lacks the locations read scope" };
  }
  if (!res.ok) return { ok: false, status: res.status, why: `GHL answered ${res.status}` };
  // The 200 is the verdict; the name is a bonus. A body that cannot be read must not turn a
  // good binding into a failure, so fall back to the id rather than throwing.
  try {
    const body = (await res.json()) as { location?: { id?: string; name?: string }; name?: string };
    const other = body?.location?.id;
    if (typeof other === "string" && other !== locationId) return { ok: false, status: res.status, why: "GHL answered with another location" };
    return { ok: true, name: body?.location?.name || body?.name || locationId };
  } catch {
    return { ok: true, name: locationId };
  }
}

/** What a token is for. "unclear": GHL's answer shows neither; `passing`: it may show it a moment later. */
export type TokenKind = { kind: "one" | "agency" } | { kind: "unclear"; why: string; passing?: true };

/**
 * An agency token may read each account of the agency, so `probeLocation` lets it pass and proves nothing about a call that names no
 * account. Only an agency token may search the accounts (GHL's page marks the search so, and it needs the scope that the read before
 * has just shown). So a refusal means: the token of one sub-account. A list that holds ANOTHER account means: an agency token. That is
 * why two rows are asked for. Everything else, a list with only this account too, is no proof.
 */
export async function probeKind(token: string, locationId: string, baseUrl: string, fetchImpl: typeof fetch = fetch): Promise<TokenKind> {
  let res: Response;
  try { res = await fetchImpl(`${baseUrl}/locations/search?limit=2`, asks(token)); } catch { return { kind: "unclear", why: "no answer", passing: true }; }
  if (res.status === 401 || res.status === 403) return { kind: "one" };
  if (res.status !== 200) return { kind: "unclear", why: `HTTP ${res.status}`, ...((res.status === 429 || res.status >= 500) && { passing: true as const }) };
  try {
    const rows = ((await res.json()) as { locations?: { id?: unknown; _id?: unknown }[] }).locations;
    if (Array.isArray(rows) && rows.some((r) => [r?.id, r?._id].some((id) => typeof id === "string" && id !== locationId))) return { kind: "agency" };
  } catch { /* no list */ }
  return { kind: "unclear", why: "the list of accounts shows no other one" };
}
/** One read of the server itself; without an answer it ends, and the call that waits for it is refused. */
const asks = (token: string): RequestInit => ({ headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });

/**
 * What GHL has said about the tokens of this server: at most two reads for each account while it runs, and none before a call needs
 * them. After "not valid", a full quota, a fault or no answer the next call asks again; every other answer is kept.
 */
export class TokenProofs {
  private readonly reached = new Map<string, ReturnType<typeof probeLocation>>();
  private readonly kinds = new Map<string, Promise<TokenKind>>();
  constructor(private readonly baseUrl: string) {}

  private once<T>(known: Map<string, Promise<T>>, key: string, ask: () => Promise<T>, clear: (answer: T) => boolean): Promise<T> {
    const have = known.get(key);
    if (have) return have;
    const answer = ask().then((a) => { if (!clear(a)) known.delete(key); return a; });
    known.set(key, answer); // calls at the same time share it
    return answer;
  }
  /** Whether the token reaches the account. */
  reaches(token: string, locationId: string) { return this.once(this.reached, `${locationId} ${token}`, () => probeLocation(token, locationId, this.baseUrl), (a) => a.ok || a.status === 403); }
  /** Whether it is for this account only. Ask `reaches` first. */
  kindOf(token: string, locationId: string) { return this.once(this.kinds, `${locationId} ${token}`, () => probeKind(token, locationId, this.baseUrl), (a) => !("passing" in a)); }
}

/**
 * The accounts file's shape rules, in one place.
 *
 * The CLI writes this file and the server reads it. When only the reader enforced the rules,
 * the writer could produce a file the server then refused to start on — a failure that
 * surfaces at the worst possible moment, on the next session start rather than at the point
 * of the mistake. Returns a human-readable problem, or null when the file is good.
 */
export function validateAccountsFile(file: AccountsFile): string | null {
  if (!Array.isArray(file.accounts) || file.accounts.length === 0) {
    return "accounts file must contain a non-empty `accounts` array";
  }
  const seen = new Set<string>();
  for (let i = 0; i < file.accounts.length; i++) {
    const a = file.accounts[i];
    if (!a?.id || !a?.token) return `accounts[${i}] needs both an "id" and a "token"`;
    if (!a.token.startsWith("pit-")) {
      return `accounts[${i}] ("${a.name || a.id}") token does not look like a PIT (should start with "pit-")`;
    }
    if (seen.has(a.id)) return `accounts contains ${a.id} twice`;
    seen.add(a.id);
  }
  return null;
}

export type BindingState = "unverified" | "verified" | "mismatched";

export class AccountsRegistry {
  private readonly byId = new Map<string, Account>();
  private readonly defaultId?: string;
  /** The GHL_ALLOWED_LOCATIONS of this server, or null when it is not scoped. */
  readonly allowedIds: ReadonlySet<string> | null;
  /** The ids, and only the ids, of the configured accounts outside it, so that a call naming one can be refused. */
  readonly outsideIds: ReadonlySet<string>;
  /** locationId -> binding outcome. Process-lifetime only; no storage, no Durable Object. */
  private readonly binding = new Map<string, BindingState>();

  /**
   * @param allowed Optional per-project allowlist of location ids. One shared accounts file
   *   can then be scoped down per folder: a client project sees only that client, while your
   *   own workspace sees everything. This restores the isolation that per-project token files
   *   gave — an agent working in one client's folder cannot reach another's data — without
   *   going back to one registration per client.
   */
  constructor(file: AccountsFile, allowed?: string[]) {
    // Shape rules live in validateAccountsFile so the CLI that WRITES this file enforces the
    // same ones the server that READS it does.
    const problem = validateAccountsFile(file);
    if (problem) throw new Error(problem);
    const allowSet = allowed && allowed.length > 0 ? new Set(allowed) : null;
    this.allowedIds = allowSet;
    this.outsideIds = new Set(allowSet ? file.accounts.map((a) => a.id).filter((id) => !allowSet.has(id)) : []);
    if (allowSet) {
      const known = new Set(file.accounts.map((a) => a?.id));
      const unknown = [...allowSet].filter((id) => !known.has(id));
      if (unknown.length > 0) {
        // A typo here would silently narrow access instead of erroring, so fail loudly.
        throw new Error(
          `allowed locations not present in the accounts file: ${unknown.join(", ")}`
        );
      }
    }
    for (const a of file.accounts) {
      if (allowSet && !allowSet.has(a.id)) continue; // scoped out for this project
      this.byId.set(a.id, { ...a, name: a.name || a.id });
    }
    if (this.byId.size === 0) {
      throw new Error("the allowed-locations filter excluded every configured account");
    }
    // A default that is scoped out for this project is simply not the default here.
    if (file.default && !this.byId.has(file.default)) {
      if (!allowSet) {
        throw new Error(`default "${file.default}" is not one of the configured accounts`);
      }
      this.defaultId = this.byId.size === 1 ? [...this.byId.keys()][0] : undefined;
    } else {
      this.defaultId = file.default;
    }
  }

  get size(): number {
    return this.byId.size;
  }

  list(): Array<{ id: string; name: string; binding: BindingState; isDefault: boolean }> {
    return [...this.byId.values()].map((a) => ({
      id: a.id,
      name: a.name,
      binding: this.binding.get(a.id) ?? "unverified",
      isDefault: a.id === this.defaultId || this.byId.size === 1,
    }));
  }

  /**
   * Choose an account. Never falls back to a different token than the one asked for —
   * an unknown id is an error, because silently using another client's token is the
   * failure this whole mechanism exists to prevent.
   */
  resolve(locationId?: string): Account {
    if (locationId) {
      const hit = this.byId.get(locationId);
      if (!hit) {
        throw new Error(
          `No token configured for location "${locationId}". Call list_locations to see the ${this.byId.size} configured sub-account(s), or add one with \`npx @uxieee/ghl-mcp accounts add\` (/uxie-ghl-factory:public-add-account) and restart the client. This server will not substitute another account's token.`
        );
      }
      return hit;
    }
    if (this.byId.size === 1) return [...this.byId.values()][0];
    if (this.defaultId) return this.byId.get(this.defaultId)!;
    throw new Error(
      `${this.byId.size} sub-accounts are configured, so locationId is required. Call list_locations to choose one.`
    );
  }

  getBinding(locationId: string): BindingState {
    return this.binding.get(locationId) ?? "unverified";
  }

  /**
   * What GHL said when the token of an account was tried on it, for list_locations.
   *
   * A mis-keyed entry is silent for the actions that take no location parameter at all: nothing is injected, nothing is
   * checked, and the call succeeds against whichever sub-account the token actually belongs to. The agent believes it wrote
   * to client A; it wrote to client B. So tools.ts tries the token before such a call. GET /locations/{id} answers 200 for
   * a token's own location and 403 for any other. Nothing else is proof of a bad binding: an outage must not mark an account.
   */
  bind(locationId: string, answer: { ok: true } | { ok: false; status: number }): BindingState {
    const state: BindingState = answer.ok ? "verified" : answer.status === 403 ? "mismatched" : "unverified";
    this.binding.set(locationId, state);
    return state;
  }
}

export function parseAccountsFile(raw: string, allowed?: string[]): AccountsRegistry {
  let parsed: AccountsFile;
  try {
    parsed = JSON.parse(raw) as AccountsFile;
  } catch (err) {
    throw new Error(`accounts file is not valid JSON: ${(err as Error).message}`);
  }
  return new AccountsRegistry(parsed, allowed);
}
