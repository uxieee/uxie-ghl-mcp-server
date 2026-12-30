import { indexOf, questionOf, scoreOf, type WordIndex } from "./find-words.js";
import { ownDescription } from "./risk.js";
import type { CatalogAction } from "./types.js";

/** Built once at startup, reused on every query. */
export interface SearchIndex {
  words: WordIndex<CatalogAction>;
}

/**
 * Build the search index once at startup.
 * @param searchBoosts Extra terms keyed by action ID (from action-tips).
 */
export function buildSearchIndex(
  actions: CatalogAction[],
  searchBoosts?: Record<string, string[]>
): SearchIndex {
  return {
    words: indexOf(actions, (action) => [
      [action.summary, 3],
      [action.id, 2],
      [(searchBoosts?.[action.id] ?? []).join(" "), 2],
      [`${action.category} ${action.tags.join(" ")}`, 1.5],
      [action.path, 1],
      [ownDescription(action.description), 0.8],
      // Parameter names, their enum values and the names in the body: "send an SMS" stands only in
      // requestBody.schema.properties.type.enum of conversations__send-a-new-message.
      [[...action.parameters.flatMap((p) => [p.name, ...(p.enum ?? []).map(String)]), ...bodyPropertyNames(action)].join(" "), 0.7],
    ]),
  };
}

/** Property names (and their enum values) from an action's request-body schema. */
function bodyPropertyNames(action: CatalogAction): string[] {
  const schema = action.requestBody?.schema as Record<string, unknown> | undefined;
  const props = schema?.properties as Record<string, unknown> | undefined;
  if (!props || typeof props !== "object") return [];
  const out: string[] = [];
  for (const [name, def] of Object.entries(props)) {
    out.push(name);
    const e = (def as Record<string, unknown> | null)?.["enum"];
    if (Array.isArray(e)) out.push(...e.map(String));
  }
  return out;
}

/** The words that ask for something to be taken away. Without one of them a delete stands lower. */
const TAKES_AWAY = /\b(delete|remove|erase|clear|cancel|void|revoke|detach|unlink|disconnect|uninstall|take (it |them )?(away|out|down|off)|get rid of)\b/i;

/** The best actions for a question in plain words. */
export function searchActions(
  index: SearchIndex,
  actions: CatalogAction[],
  intent: string,
  limit: number = 10
): CatalogAction[] {
  const question = questionOf(intent);
  if (!question.length) return [];
  // By id, not by object: a caller may pass a copy of the list.
  const here = new Map(actions.map((a) => [a.id, a])), away = TAKES_AWAY.test(intent);
  return index.words.docs
    .filter((d) => here.has(d.row.id))
    .map((d) => ({ action: here.get(d.row.id) as CatalogAction, score: scoreOf(index.words, d, question) * (d.row.method === "DELETE" && !away ? 0.4 : 1) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.action.path.length - b.action.path.length)
    .slice(0, limit)
    .map((s) => s.action);
}
