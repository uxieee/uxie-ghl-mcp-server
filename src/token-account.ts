/**
 * In which sub-account does a call act that names none? About 200 commands have no field for it: "change the contact X". HighLevel
 * takes the account from the token, or from the object. So the server asks HighLevel once whose token it is (accounts.ts, TokenProofs):
 *
 *  - the token of ONE sub-account: it is the one that was meant, or the call is refused. The first line of the question names it.
 *  - an AGENCY token, or an answer that does not say which: nobody knows. Under GHL_ALLOWED_LOCATIONS such a call is refused, because the
 *    limit could not hold. Without a limit a write asks first and says that the account is not known, and a read says it with its answer,
 *    so that a setup with an agency token keeps working (decided 2026-12-23).
 *  - the token does not reach the account, or HighLevel does not say whether it does: refused, with a limit and without.
 *
 * Nothing is asked when the request names its account in a field of the page (HighLevel compares it with the token), for the commands of
 * the agency itself, and when nobody said which account is meant: then the token decides, and the question says so.
 */
import { isAgencysOwn, selectorsOf, type NamedAccount } from "./account-limit.js";
import type { AccountsRegistry, TokenProofs } from "./accounts.js";
import { needsOwnerCheck } from "./owner-check.js";
import { quote } from "./question.js";
import type { CatalogAction } from "./types.js";

export interface AccountInput {
  action: CatalogAction;
  named: NamedAccount;
  /** The account that the call is meant for: chosen by the server, or only asked for. */
  meant: string | undefined;
  /** Its name in the accounts file. */
  name?: string;
  token: string;
  limited: boolean;
  accounts?: AccountsRegistry;
  proofs: TokenProofs;
}
/** `known`: the account is `meant`, proven. `unknown`: why nobody can say it. `refuse`: the call may not go out. */
export type AccountAnswer = { known?: { id: string; name: string }; unknown?: string; refuse?: undefined } | { refuse: string; next: string };

const NOTHING = "Nothing was sent.";
const OWN_TOKEN = "Give this sub-account its own token: there, under Settings, Private Integrations.";

export async function accountOf({ action, named, meant, name, token, limited, accounts, proofs }: AccountInput): Promise<AccountAnswer> {
  if ((named.id !== undefined && !named.inner) || !token) return {};
  // As before 1.0.7: a command of the agency, and one whose object is read in the allowed account before the send.
  // An account that stands only inside a form is not that: HighLevel may still act where the token belongs.
  const less = !named.inner && (isAgencysOwn(action) || named.agency !== undefined || (limited && needsOwnerCheck(action)));
  if (less && !accounts) return {};
  const fields = selectorsOf(action).map((s) => s.name), here = fields.length ? ` It can go into ${fields.map((f) => quote(f, 40)).join(" or ")}.` : "";
  if (meant === undefined) return limited ? { refuse: `GHL_ALLOWED_LOCATIONS limits this server, and this request does not say in which sub-account it acts. ${NOTHING}`, next: `Pass locationId at the top level.${here}` } : {};
  const said = `${name && name !== meant ? `${quote(name)} (${quote(meant, 64)})` : quote(meant, 64)}`;
  // It stands in the address of the read.
  if (!/^[\w-]+$/.test(meant)) return { refuse: `${said} is no id of a sub-account. ${NOTHING}`, next: "Pass the id of the sub-account as locationId." };

  const reach = await proofs.reaches(token, meant);
  accounts?.bind(meant, reach);
  if (!reach.ok) {
    const why = `This request names no sub-account, so GHL would do it in the one that the token belongs to. ${NOTHING}`;
    if (reach.status === 403) return accounts
      ? { refuse: `The token configured for ${said} cannot reach that location: the accounts file maps it to the wrong sub-account. ${why}`, next: "Fix the id or the token in the accounts file, and restart the client." }
      : { refuse: `The token of this server belongs to another sub-account than ${said}. ${why}`, next: "Use the token of that sub-account." };
    return { refuse: `Could not verify that the token belongs to ${said}: ${reach.why}. ${why}`, next: reach.status === 401 ? "Give the token the scope locations.readonly (View Locations), or a new token." : "Try again in a moment." };
  }
  if (less) return {};

  const kind = await proofs.kindOf(token, meant);
  if (kind.kind === "one") return { known: { id: meant, name: name ?? reach.name } };
  const unknown = kind.kind === "unclear" ? `GHL did not say whether the token is for one sub-account or for the whole agency (${kind.why})` : "the token is for the whole agency";
  if (!limited) return { unknown };
  return { refuse: `GHL_ALLOWED_LOCATIONS limits this server, but ${unknown}, and this request names no sub-account. So nobody can say whether it stays in ${said}. ${NOTHING}`,
    next: `${kind.kind === "agency" ? OWN_TOKEN : `Try again in a moment. If it stays so: ${OWN_TOKEN[0].toLowerCase()}${OWN_TOKEN.slice(1)}`}${here}` };
}
