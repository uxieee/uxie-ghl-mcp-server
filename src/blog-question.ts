/**
 * A blog post that is a draft and stays one: nobody sees it, so it needs no question, like a social post. The status in the call says
 * it for a new post. For a change the stored status decides, so the server reads it first.
 */
import type { CatalogAction } from "./types.js";
import { obj, ok, oneOf, quote, text, type Adds, type NoNeed, type Params, type Question } from "./question.js";

/** With one of these a draft may still go out, or away, by itself. */
const MORE = ["publishedAt", "scheduledAt", "archived"];
const staysDraft = (params: Params) => MORE.every((k) => params[k] === undefined || params[k] === false);
const STATUS = { DRAFT: "a draft", PUBLISHED: "published", SCHEDULED: "planned", ARCHIVED: "archived", DELETED: "deleted" };

const create: Question = { async ask(params) { return params.status === "DRAFT" && staysDraft(params) ? { noNeed: true } : { adds: "" }; } };
const update: Question = {
  async ask(params, read): Promise<Adds | NoNeed> {
    const { postId, locationId } = params;
    if (postId === undefined || locationId === undefined) return { adds: "" };
    const a = await read("blogs-v3__get-blog-post-by-id", { postId, locationId }), data = obj(a.data), inner = obj(data.data);
    const post = [data.blogPost, inner.blogPost, data.post, inner, data].map(obj).find((p) => typeof p.status === "string" && [undefined, postId].includes((p._id ?? p.id) as string | undefined));
    if (!ok(a) || !post) return { adds: "Whether the post is live now could not be read." };
    if (post.status === "DRAFT" && (params.status === undefined || params.status === "DRAFT") && staysDraft(params)) return { noNeed: true };
    const title = text(post.title) ? quote(post.title, 60) : "";
    return { adds: `GHL knows the post as ${[title, `now ${oneOf(post.status, STATUS, "in an unknown state")}`].filter(Boolean).join(", ")}.`, ...(title && { known: [{ text: text(post.title) }], named: ["postId"] }) };
  },
};

export function blogQuestion(action: CatalogAction): Question | undefined {
  return action.method === "POST" && action.path === "/blogs/posts" ? create : action.method === "PUT" && action.path === "/blogs/posts/{postId}" ? update : undefined;
}
