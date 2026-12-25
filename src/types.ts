export interface CatalogAction {
  id: string;
  category: string;
  method: string;
  path: string;
  summary: string;
  description: string;
  tags: string[];
  scopes: string[];
  parameters: ParameterInfo[];
  requestBody: RequestBodyInfo | null;
  versionHeader: string | null;
  /** GHL marks the op DEPRECATED in its live docs (llms-full.txt); `replacement` is the op its prose names, if any. A field, never description text: risk.ts gates on description words. */
  deprecated?: { replacement: string | null };
  /** Facts an agent should see with the op: what a 403 means, documented only under one tree, undocumented since … */
  notes?: string[];
  /** A write that data/classed-writes.json does not name: nobody has read it, so it asks. risk.ts asks for every write without `classed`, marked or not. */
  unclassed?: true;
  /** What a person read the op to do, copied in from data/classed-writes.json by the build. */
  classed?: Pick<ClassedWrite, "class" | "confirm" | "strict" | "light" | "per" | "why" | "look" | "unless" | "when">;
  /** GHL's docs accept an agency token for it, so the token alone does not hold the call inside one sub-account. */
  agencyToken?: true;
  /** Version 4 only: the version 3 commands whose job it does, the nearest one first. The rules decide by them (was.ts). [] = new in version 4. */
  was?: Slot[];
  /** Old path-placeholder name → the name GHL's live docs use now; the executor accepts either. */
  paramAliases?: Record<string, string>;
}

/** Method and path of a command. */
export interface Slot { method: string; path: string }

export interface ParameterInfo {
  name: string;
  in: string;
  required: boolean;
  description: string;
  type: string;
  enum?: string[];
}

export interface RequestBodyInfo {
  required: boolean;
  contentType: string;
  schema: Record<string, unknown>;
}

export interface Catalog {
  generatedAt: string;
  /** The rules this catalogue was classed for (src/rules-id.ts). A server with other rules does not start on it. */
  rulesId?: string;
  /**
   * Where the catalogue was built from. Since W3 (2026-10-29): GHL's live docs, with the sha256 of each tree's llms.txt.
   * 2026-09-24 → 2026-10-29: a commit of GitHub's highlevel-api-docs (repo/ref/sha/committedAt).
   */
  source?: { site: string; fetchedAt: string; llms: Record<string, string> } | { repo: string; ref: string; sha: string | null; committedAt: string | null };
  baseUrl: string;
  totalActions: number;
  categories: string[];
  actions: CatalogAction[];
}

/**
 * What an operation does, as read from its doc page: `read` changes nothing (a search sent as POST), `write` changes
 * records and its page names no more than that, `send` reaches people or starts or stops something live, `money` spends or
 * moves money or credit or sets a price or budget, `delete` destroys, `access` changes who can do what.
 */
export type WriteClass = "read" | "write" | "send" | "money" | "delete" | "access";

/** One entry of data/classed-writes.json, keyed by action id. */
export interface ClassedWrite {
  class: WriteClass; confirm: boolean;
  /** What the call does to a person, to money or to the account, in one plain sentence. The question shows it. */
  why: string;
  by: string; date: string;
  /** One yes covers one call, whatever stands in `light`. */
  strict?: true;
  /**
   * The written exception (risk.ts): one yes may cover several calls. Without it one yes covers one call, exactly as it was shown. `why`
   * says why that is one act, `may` names the only fields that may differ between them, `notWith` the fields with which it does not
   * hold. `access` has no exception; `money` only for a draft that `later`, a command that needs its own yes, sends.
   */
  light?: { why: string; may: string[]; notWith?: string[]; later?: string };
  /** What stands first in the question, too: what changes who gets it, what it costs or whether it is live, where the name of the field does not show it (weighs.ts). */
  per?: string[];
  /** The command that shows whether it was done, when no answer came: `with` are the parameters both take, `then` ends the sentence. */
  look?: { action: string; with?: string[]; then?: string };
  /** For a read that also starts or creates something small: what. The build adds it to the description. */
  sideEffect?: string;
  /** The one parameter value with which the write does not do it, so the call then runs without asking. */
  unless?: { param: string; value: string | number | boolean };
  /**
   * The parameters with which an ordinary write does more, so the call then asks: tags on a new contact start automations.
   * Each has the values that do NOT do it (a lesson with visibility "draft"); an empty list means that every value asks.
   */
  when?: { params: Record<string, (string | number | boolean)[]>; class: WriteClass; why: string };
}

/** What a call TOUCHES — the basis for confirmation gating. See risk.ts. */
export type ActionRiskKind = "read" | "write" | "external_send" | "billing" | "delete";

export interface ActionRisk {
  level: "low" | "medium" | "high";
  kinds: ActionRiskKind[];
  notes: string[];
  requiresConfirmation: boolean;
  /** The parameters of this call made it a stronger act than its command is: real payments, an agent that is switched on, provider keys. */
  raised?: true;
}
