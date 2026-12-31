import type { CatalogAction } from "./types.js";
import type { RateBudget, RateLimitInfo } from "./rate-budget.js";
import { quote } from "./question.js";
import { NoAnswer } from "./sends.js";

const GHL_BASE_URL = "https://services.leadconnectorhq.com";
const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
/** A read can be asked again. A write whose answer is lost costs a look and perhaps a second send, so it gets more time. */
const READ_TIMEOUT_MS = 15_000;
export const WRITE_TIMEOUT_MS = 45_000;
// 4xx bodies carry the per-field reasons an agent needs to fix its call; 200 chars cut them off.
const MAX_ERROR_HINT_LEN = 1000;
const MAX_BODY_SIZE = 1_048_576; // 1MB

/**
 * Executes a GHL API action by making the actual HTTP request.
 */
export interface RequestPreview {
  method: string;
  url: string;
  path: string;
  query: Record<string, string>;
  /** The header parameters of the call (an Idempotency-Key, for example). Never the token. */
  headers?: Record<string, string>;
  body: Record<string, unknown>;
  contentType: string | null;
  /** Spec-said-required-but-absent fields. The request is sent regardless; GHL adjudicates. */
  warnings?: string[];
}

export interface ExecuteOptions {
  /** GHL's rate budget (rate-budget.ts) and the key it is kept under — the selected account, or "single". */
  budget?: RateBudget;
  key?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** How long to wait for GHL's answer; 15 seconds unless a write asks for more. */
  timeoutMs?: number;
}

/** Set by this server or by fetch. A parameter with one of these names is never sent, whatever its spelling. */
const RESERVED_HEADERS = new Set(["authorization", "version", "host", "accept", "content-type", "content-length", "cookie", "connection", "transfer-encoding"]);

function headerValue(name: string, value: unknown): string {
  const text = ["string", "number", "boolean"].includes(typeof value) ? String(value).trim() : "";
  if (!/^[\x20-\x7e]+$/.test(text)) throw new Error(`Header parameter "${name}" must be one non-empty line of plain text.`);
  return text;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * One call to GHL. With a budget, it waits AT MOST ONCE per call — before sending (the window is spent) or after a 429
 * — so a tool call never runs longer than one window plus the request timeouts. A 429 is retried only when GHL's
 * gateway sent it (it carries X-RateLimit-* headers) or the body says retryable:true; never when it says
 * retryable:false, and never when the daily quota is spent (W3, 2026-10-29).
 */
export async function executeAction(
  action: CatalogAction,
  params: Record<string, unknown>,
  apiToken: string,
  baseUrl: string = GHL_BASE_URL,
  opts: ExecuteOptions = {}
): Promise<{ status: number; data: unknown; rateLimit?: RateLimitInfo }> {
  const request = buildGhlRequest(action, params, apiToken, baseUrl);
  const { budget, key = "single", fetchImpl = fetch, sleep = realSleep, timeoutMs = READ_TIMEOUT_MS } = opts;
  let waited = false;

  if (budget) {
    const d = budget.before(key);
    if (d.action === "refuse") {
      const mins = d.resetMs == null ? null : Math.ceil(d.resetMs / 60000);
      return { status: 429, data: `GHL rate limit: the daily quota for this sub-account is spent${mins == null ? "" : `; it resets in about ${mins} min`}. Nothing was sent.`, rateLimit: budget.info(key) };
    }
    if (d.action === "wait") { await sleep(d.ms); waited = true; }
  }

  for (let attempt = 0; ; attempt++) {
    budget?.sent(key);
    const { response, body } = await send(request, fetchImpl, timeoutMs);
    budget?.observe(key, response.headers);
    if (response.status === 429 && budget && attempt === 0 && !waited) {
      const retry = retryDelay(response, body, budget, key);
      if (retry != null) { await sleep(retry); waited = true; continue; }
    }
    const result = toResult(response, body, action);
    if (budget && (response.status === 429 || budget.isLow(key))) result.rateLimit = budget.info(key);
    return result;
  }
}

/** Errors from before a connection stood: no byte of the call left. */
const NEVER_LEFT = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"]);

async function send(request: ReturnType<typeof buildGhlRequest>, fetchImpl: typeof fetch, timeoutMs: number): Promise<{ response: Response; body: string }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(new Error(`GHL gave no answer within ${timeoutMs / 1000} seconds`)),
    timeoutMs
  );
  try {
    const response = await fetchImpl(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal: controller.signal,
    });
    // A fetch-like response may offer only json() (some callers and test doubles); read whichever exists.
    const body = typeof response.text === "function" ? await response.text()
      : JSON.stringify(await (response as unknown as { json: () => Promise<unknown> }).json());
    return { response, body };
  } catch (err) {
    const { message, cause } = err as Error & { cause?: { code?: string } };
    if (cause?.code && NEVER_LEFT.has(cause.code)) throw new Error(`GHL could not be reached (${cause.code}). Nothing was sent.`);
    throw new NoAnswer(`${message}${cause?.code ? ` (${cause.code})` : ""}.`);
  } finally {
    clearTimeout(timeoutId);
  }
}

/** ms to wait before the one retry, or null when this 429 must not be retried. */
function retryDelay(response: Response, body: string, budget: RateBudget, key: string): number | null {
  let retryable: unknown;
  try { retryable = (JSON.parse(body) as Record<string, unknown>)?.retryable; } catch { /* not JSON */ }
  if (retryable === false) return null;
  const info = budget.info(key);
  if (info.dailyRemaining === 0) return null;
  // X-RateLimit-* rides on EVERY response, so its presence proves nothing. Only a spent window (Remaining 0) is the
  // gateway refusing before the call ran; a 429 with room left may come from the service after a write landed, so it is
  // never resent unless GHL says retryable:true (W3 review, 2026-10-29).
  const gateway = response.headers.get("x-ratelimit-remaining") === "0";
  const after = Number(response.headers.get("retry-after"));
  if (Number.isFinite(after) && after > 0 && (retryable === true || gateway)) return Math.min(after * 1000, 10_000);
  if (!gateway) return null;
  const d = budget.before(key);
  return d.action === "wait" ? d.ms : d.action === "go" ? 1000 : null;
}

function toResult(response: Response, body: string, action: CatalogAction): { status: number; data: unknown; rateLimit?: RateLimitInfo } {
  const contentType = response.headers.get("content-type") || "";
  // Sanitize error responses
  if (!response.ok) {
    let errorHint = "";
    try {
      if (contentType.includes("application/json")) {
        const errorBody = JSON.parse(body) as Record<string, unknown>;
        // GHL (NestJS) returns `message` as an ARRAY of per-field validation errors on a
        // 422. Collapsing that with String() comma-joined them and the old 200-char slice
        // cut the tail — discarding the single most useful signal for self-correction.
        const parts: string[] = [];
        // Version 4 answers {error: {code, message, details: {messages}, resolution}}.
        const inner = errorBody.error !== null && typeof errorBody.error === "object" ? errorBody.error as Record<string, unknown> : null;
        const raw = inner ? [...new Set([inner.message, ...((inner.details as { messages?: unknown[] } | undefined)?.messages ?? []), inner.resolution, inner.code, ...[errorBody.message].flat()].filter(Boolean).map(String))] : errorBody.message ?? errorBody.error;
        if (Array.isArray(raw)) parts.push(...raw.map((m) => String(m)));
        else if (raw != null) parts.push(String(raw));
        for (const extra of ["errors", "details"] as const) {
          const v = errorBody[extra];
          if (v == null) continue;
          parts.push(typeof v === "string" ? v : JSON.stringify(v));
        }
        const msg = parts.filter(Boolean).join("; ");
        if (msg) errorHint = ` — ${msg.slice(0, MAX_ERROR_HINT_LEN)}`;
      }
    } catch {
      // Ignore parse errors on error responses
    }
    // Workflows (GHL's docs): the daily quota is shared by every token on the sub-account, and a separate 10 s budget
    // per sub-account is shared across tokens, reads and writes counted apart — no header reports it.
    const wfNote = response.status === 429 && /^\/workflows(\/|$)/.test(action.path)
      ? " (Workflows API: the daily quota and a per-sub-account 10-second budget are shared by every token on the sub-account; reads and writes are counted separately.)"
      : "";
    return { status: response.status, data: `GHL API error (HTTP ${response.status})${errorHint}${wfNote}` };
  }
  let data: unknown = body;
  if (contentType.includes("application/json")) {
    try { data = JSON.parse(body); } catch { data = body; }
  }
  return { status: response.status, data };
}

export function previewActionRequest(
  action: CatalogAction,
  params: Record<string, unknown>,
  baseUrl: string = GHL_BASE_URL
): RequestPreview {
  const request = buildGhlRequest(action, params, "pit-preview-token", baseUrl);
  const url = new URL(request.url);
  return {
    method: request.method,
    url: `${url.origin}${url.pathname}${url.search}`,
    path: url.pathname,
    query: Object.fromEntries(url.searchParams.entries()),
    ...(Object.keys(request.headerParams).length > 0 && { headers: request.headerParams }),
    body: request.bodyParams,
    contentType: request.contentType,
    ...(request.warnings.length > 0 && { warnings: request.warnings }),
  };
}

/** A path placeholder GHL renamed (W3): a caller may still use the old name; it goes where the new one goes, never into the body. */
function withNewNames(action: CatalogAction, params: Record<string, unknown>): Record<string, unknown> {
  if (!action.paramAliases) return params;
  params = { ...params };
  for (const [oldName, newName] of Object.entries(action.paramAliases)) {
    if (params[oldName] !== undefined && params[newName] === undefined) params[newName] = params[oldName];
    delete params[oldName];
  }
  return params;
}

/** The values of a call as its request carries them, by name: what a question about the call may speak of (question.ts). */
export function sentValues(action: CatalogAction, params: Record<string, unknown>, baseUrl: string = GHL_BASE_URL): Record<string, unknown> {
  const { query, body } = previewActionRequest(action, params, baseUrl), given = withNewNames(action, params);
  const path = Object.fromEntries(action.parameters.filter((p) => p.in === "path").map((p) => [p.name, String(given[p.name])]));
  return { ...JSON.parse(JSON.stringify(body)), ...query, ...path };
}

function buildGhlRequest(
  action: CatalogAction,
  params: Record<string, unknown>,
  apiToken: string,
  baseUrl: string = GHL_BASE_URL
): {
  method: string;
  url: string;
  headers: Record<string, string>;
  headerParams: Record<string, string>;
  body: BodyInit | undefined;
  bodyParams: Record<string, unknown>;
  /** Spec-said-required-but-absent fields. Advisory: the request is sent regardless. */
  warnings: string[];
  contentType: string | null;
} {
  params = withNewNames(action, params);

  // Validate HTTP method (normalize case)
  const method = action.method.toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    throw new Error(`Disallowed HTTP method: ${method}`);
  }

  // Validate action path — prevent SSRF (catalog is a build artifact, but defense in depth)
  if (
    !action.path.startsWith("/") ||
    action.path.includes("://") ||
    action.path.includes("@") ||
    action.path.includes("#")
  ) {
    throw new Error("Invalid action path in catalog");
  }

  // Detect likely param name typos
  const knownParamNames = new Set(action.parameters.map((p) => p.name));
  const bodyProps = getBodySchemaProperties(action);
  const allKnownNames = new Set([
    ...knownParamNames,
    ...(bodyProps ?? []),
  ]);
  for (const key of Object.keys(params)) {
    if (!allKnownNames.has(key)) {
      // Check for case-insensitive match (common typo: locationid vs locationId)
      const match = [...allKnownNames].find(
        (known) => known.toLowerCase() === key.toLowerCase()
      );
      if (match) {
        throw new Error(
          `Unknown parameter "${key}" — did you mean "${match}"?`
        );
      }
    }
  }

  // Required-ness is ADVISORY, not a gate. The catalog's `required` arrays come from GHL's
  // OpenAPI specs, which are wrong often enough that enforcing them client-side blocked
  // requests GHL would have accepted — e.g. conversations__send-a-new-message declares
  // `status` (an INBOUND-message enum) required on an outbound send. This mirrors the
  // passthrough philosophy already applied to undocumented body keys: let GHL adjudicate,
  // and hand its verdict back. Only an unresolved PATH placeholder is a hard error, because
  // that literally cannot be turned into a URL.
  const warnings: string[] = [];

  // An id that is blank, or a step to another folder ("." and ".."), names nothing: fetch folds it away, and the call lands on
  // another address, which may be one that asks first. An id with such a step inside is refused too.
  const badPath = action.parameters.filter((p) => p.in === "path" && params[p.name] !== undefined && !namesOneThing(String(params[p.name]))).map((p) => p.name);
  if (badPath.length > 0) {
    throw new Error(`Not an id: ${badPath.join(", ")}. A path parameter names one thing; it cannot be blank, "." or "..".`);
  }

  const missingPath = action.parameters
    .filter((p) => p.in === "path" && params[p.name] === undefined)
    .map((p) => p.name);
  if (missingPath.length > 0) {
    throw new Error(
      `Missing required path parameter(s): ${missingPath.join(", ")} — these form the URL and cannot be omitted.`
    );
  }

  const missing = action.parameters
    .filter((p) => p.required && p.in !== "path" && params[p.name] === undefined)
    .map((p) => `${p.name} (${p.in})`);
  if (missing.length > 0) {
    warnings.push(
      `Spec marks these required but they were not supplied: ${missing.join(", ")}. Sent anyway; GHL will reject if it genuinely needs them.`
    );
  }

  const requiredBodyFields = getRequiredBodyFields(action);
  const missingBodyFields = requiredBodyFields.filter(
    (name) => params[name] === undefined
  );
  if (missingBodyFields.length > 0) {
    warnings.push(
      `Spec marks these body fields required but they were not supplied: ${missingBodyFields.join(", ")}. Sent anyway; GHL will reject if it genuinely needs them.`
    );
  }

  // Classify params into path, query, header, and body buckets
  let url = `${baseUrl}${action.path}`;
  const queryParams: Record<string, string> = {};
  const headerParams: Record<string, string> = {};
  const usedParams = new Set<string>();

  // Substitute path parameters
  for (const param of action.parameters) {
    const value = params[param.name];
    if (value === undefined) continue;

    if (param.in === "path") {
      url = url.replace(`{${param.name}}`, encodeURIComponent(String(value)));
      usedParams.add(param.name);
    } else if (param.in === "query") {
      queryParams[param.name] = String(value);
      usedParams.add(param.name);
    } else if (param.in === "header") {
      usedParams.add(param.name);
      if (RESERVED_HEADERS.has(param.name.toLowerCase())) warnings.push(`Not sent: ${param.name}. This server sets that header itself.`);
      else headerParams[param.name] = headerValue(param.name, value);
    }
  }

  // Check for ALL unresolved path placeholders
  const unresolved = [...url.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
  if (unresolved.length > 0) {
    throw new Error(
      `Missing required path parameter(s): ${unresolved.join(", ")}`
    );
  }

  // Append query parameters
  const qs = new URLSearchParams(queryParams).toString();
  if (qs) url += `?${qs}`;

  // Build headers
  const headers: Record<string, string> = {
    ...headerParams,
    Authorization: `Bearer ${apiToken}`,
    Accept: "application/json",
  };

  if (action.versionHeader) {
    headers["Version"] = action.versionHeader;
  }

  // Build request body.
  // Pass through all remaining keys so bad upstream OpenAPI schemas do not block
  // valid GHL requests such as `parentId` or `options`.
  let body: BodyInit | undefined;
  let contentType: string | null = null;
  // A DELETE carries a body only when its spec declares one: GHL's remove-tags,
  // remove-followers and coupon deletes, among others, read their arguments from it, and a
  // body on the other DELETEs would be a guess.
  const bodyParams: Record<string, unknown> = {};
  const sendsBody =
    ["POST", "PUT", "PATCH"].includes(method) ||
    (method === "DELETE" && Boolean(action.requestBody));
  const leftover = Object.entries(params).filter(([key]) => !usedParams.has(key));
  if (sendsBody) {
    for (const [key, val] of leftover) bodyParams[key] = val;
    oldNames(action, bodyParams);
    const list = listBody(action, bodyParams);
    if (list) {
      warnings.push(`This route takes a list, so GHL gets the list itself: ${list.length} ${list.length === 1 ? "entry" : "entries"}.`);
      contentType = "application/json";
      body = JSON.stringify(list);
      assertBodySize(body.length);
      headers["Content-Type"] = contentType;
    } else if (Object.keys(bodyParams).length > 0) {
      contentType = action.requestBody?.contentType || "application/json";
      body = encodeRequestBody(bodyParams, contentType, headers);
    }
  } else if (leftover.length > 0) {
    warnings.push(
      `Not sent: ${leftover.map(([key]) => quote(key, 40)).join(", ")}. A ${method} to this route has no body and these are not path or query parameters.`
    );
  }

  return { method, url, headers, headerParams, body, bodyParams, contentType, warnings };
}

/**
 * HighLevel says of some commands that `field_value` is an old name and is ignored: it answers yes, and the value is gone (seen live, 26 December 2026).
 * So such a call is refused, with the name that counts. Its own page says for which commands this is so.
 */
function oldNames(action: CatalogAction, bodyParams: Record<string, unknown>): void {
  const field = ((action.requestBody?.schema as Record<string, any> | undefined)?.properties?.customFields ?? {}) as { description?: string };
  if (!/`field_value`[^.]{0,80} is ignored/.test(field.description ?? "") || !Array.isArray(bodyParams.customFields)) return;
  if (bodyParams.customFields.some((f) => f !== null && typeof f === "object" && "field_value" in f)) throw new Error('HighLevel ignores the old name "field_value" in customFields of this command: the value would be lost without a word. Call it "fieldValue".');
}

/**
 * The body of a route that takes a list (the notifications of a calendar): the list under `body` or `items`, or one entry whose fields stand beside the path parameters.
 * An object there answers 422 at GHL. Null for every other route.
 */
function listBody(action: CatalogAction, bodyParams: Record<string, unknown>): unknown[] | null {
  if ((action.requestBody?.schema as Record<string, unknown> | undefined)?.type !== "array") return null;
  const keys = Object.keys(bodyParams);
  if (keys.length === 1 && ["body", "items"].includes(keys[0])) {
    const given = bodyParams[keys[0]];
    if (Array.isArray(given)) return given;
    if (given && typeof given === "object") return [given];
  }
  // A list beside other fields: nobody can say what of it is meant, and GHL would get one wrong entry.
  if (keys.some((k) => ["body", "items"].includes(k))) throw new Error(`This route takes a list alone. Give it as "body", and nothing beside it: ${keys.filter((k) => !["body", "items"].includes(k)).map((k) => quote(k, 40)).join(", ") || "body and items"} does not belong there.`);
  return keys.length > 0 ? [bodyParams] : null;
}

/** Decoded as often as it can be, so that "%2e%2e" and "%252e." count as the dots they become. */
function namesOneThing(value: string): boolean {
  let v = value;
  for (let i = 0; i < 5; i++) {
    let next: string;
    try { next = decodeURIComponent(v); } catch { break; }
    if (next === v) break;
    v = next;
  }
  return v.trim() !== "" && !v.split(/[/\\]/).some((part) => /^\s*\.{1,2}\s*$/.test(part));
}

/**
 * Extract known property names from an action's request body schema.
 * Used only for typo hints — valid extra keys still pass through at runtime.
 */
function getBodySchemaProperties(action: CatalogAction): Set<string> | null {
  const schema = action.requestBody?.schema;
  if (!schema) return null;

  const props = (schema as Record<string, unknown>).properties;
  if (!props || typeof props !== "object") return null;

  return new Set(Object.keys(props as Record<string, unknown>));
}

function getRequiredBodyFields(action: CatalogAction): string[] {
  const required = action.requestBody?.schema?.required;
  if (!Array.isArray(required)) return [];
  return required.filter((entry): entry is string => typeof entry === "string");
}

function encodeRequestBody(
  bodyParams: Record<string, unknown>,
  contentType: string,
  headers: Record<string, string>
): BodyInit {
  if (contentType.includes("multipart/form-data")) {
    assertBodySize(JSON.stringify(bodyParams).length);
    const form = new FormData();
    for (const [key, val] of Object.entries(bodyParams)) {
      appendFormDataValue(form, key, val);
    }
    return form;
  }

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const form = new URLSearchParams();
    for (const [key, val] of Object.entries(bodyParams)) {
      appendUrlEncodedValue(form, key, val);
    }
    const encoded = form.toString();
    assertBodySize(encoded.length);
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    return form;
  }

  const body = JSON.stringify(bodyParams);
  assertBodySize(body.length);
  headers["Content-Type"] = contentType || "application/json";
  return body;
}

function appendFormDataValue(form: FormData, key: string, val: unknown) {
  if (val === undefined || val === null) return;
  if (val instanceof Blob) {
    form.append(key, val);
    return;
  }
  if (Array.isArray(val)) {
    // One field alone reads as a plain text, and HighLevel then refuses the list ("must be an array").
    // With [] behind its name it takes the one field for a list. Files keep their name.
    const name = val.length === 1 && !(val[0] instanceof Blob) && !key.endsWith("[]") ? `${key}[]` : key;
    for (const item of val) appendFormDataValue(form, name, item);
    return;
  }
  if (typeof val === "object") {
    form.append(key, JSON.stringify(val));
    return;
  }
  form.append(key, String(val));
}

function appendUrlEncodedValue(
  form: URLSearchParams,
  key: string,
  val: unknown
) {
  if (val === undefined || val === null) return;
  if (Array.isArray(val)) {
    for (const item of val) appendUrlEncodedValue(form, key, item);
    return;
  }
  form.append(key, typeof val === "object" ? JSON.stringify(val) : String(val));
}

function assertBodySize(size: number) {
  if (size > MAX_BODY_SIZE) {
    throw new Error(`Request body too large (${size} bytes, max ${MAX_BODY_SIZE})`);
  }
}
