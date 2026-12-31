# @uxieee/ghl-mcp

GoHighLevel's public API as an MCP server: **every operation in GHL's live API docs** (the v3 tree
and the dated 2021-07-28 tree, as twins), rebuilt from the docs with `npm run build-catalog`. The
server states the current count in its instructions.

Built for agents: ranked search over the whole API, a describe step so schemas cost you nothing
until you want one, confirmation gates on anything that spends money or sends a message, and
**one connection across many sub-accounts**.

```bash
claude mcp add ghl -e GHL_API_TOKEN=pit-your-token -- npx -y @uxieee/ghl-mcp
```

---

> ### ⚠️ The hosted Cloudflare Worker has been retired
>
> `https://ghl-mcp-server.xanderjohnrazonroque.workers.dev/mcp` was switched off on 2026-09-24.
> It still accepts a connection, but every tool call now returns only a link to this repository,
> and nothing is sent to GoHighLevel. If your agent sent you here, you are in the right place.
>
> **Why it was retired:** the Worker could only ever hold one token per connection, so reaching ten sub-accounts
> meant ten registrations — ten copies of the same tool schemas loaded into every session. It
> also meant your token travelled to a third-party host on every request. The npm package fixes
> both: many sub-accounts on one connection, and credentials that never leave your machine.
>
> **Migrating** is one line — see [From the hosted Worker](#from-the-hosted-worker).

---

## Install

Nothing to clone or build. With npm 9 or newer, `npx` looks for a newer version each time your client starts the server. A server that
runs already, an older npm, or a copy that is installed in the folder or globally stays on its version: then restart the client, or
write `@uxieee/ghl-mcp@latest`. The client shows which version runs (`serverInfo.version`, right since 1.0.6).

### One sub-account

```bash
claude mcp add ghl -e GHL_API_TOKEN=pit-your-token -- npx -y @uxieee/ghl-mcp
```

### Many sub-accounts

Tokens live in a file, and the MCP config holds only a **path** — never a credential.

```bash
npx -y @uxieee/ghl-mcp accounts add     # repeat per sub-account
claude mcp add ghl -e GHL_ACCOUNTS_FILE="$HOME/.ghl/accounts.json" -- npx -y @uxieee/ghl-mcp
```

`accounts add` asks for two things and **verifies them against GHL before writing anything**:

```
Private Integration Token (pit-…): ****
Location id: ****

Checking the token really reaches that sub-account… yes — "Riverside Dental Co".
Added "Riverside Dental Co".
```

- **200** → the pairing is real, and the sub-account's name comes back from GHL rather than you typing it
- **403** → that token has no access to that location; the id and token belong to different sub-accounts
- **401** → the token is revoked or invalid

Nothing is written unless it verifies. A mistyped location id is not a syntax error — it is a
silent write to the wrong client — so it is checked at the point you enter it.

```
npx -y @uxieee/ghl-mcp doctor                 # what is configured, what is missing
npx -y @uxieee/ghl-mcp accounts list          # names and ids; never prints tokens
npx -y @uxieee/ghl-mcp accounts remove <id>
```

Every command accepts `--json`, and `accounts add` accepts `--token` / `--location`, so an
agent can drive setup without an interactive prompt. See
[Setting this up with an AI agent](#setting-this-up-with-an-ai-agent).

### Setting this up with an AI agent

Most people install this alongside an agent, so the setup is built for the pair of you. The
agent cannot fetch either value — both live behind a browser login — so its job is to work out
what is missing, tell you exactly where to click, and verify what you paste back.

**Point your agent at this and it can drive the whole thing:**

```bash
npx -y @uxieee/ghl-mcp doctor --json
```

That returns the current state and an ordered `nextSteps` array. On a fresh machine:

```json
{
  "ok": false,
  "mode": "unconfigured",
  "file": "/Users/you/.ghl/accounts.json",
  "fileExists": false,
  "checks": [
    { "name": "node", "ok": true,  "detail": "v24.13.0" },
    { "name": "mode", "ok": false, "detail": "nothing configured" }
  ],
  "accounts": [],
  "nextSteps": [
    "Ask the person for a Private Integration Token: in GoHighLevel, open the sub-account, Settings > Private Integrations > Create, tick the scopes needed, copy the pit-… value.",
    "Ask for that sub-account's location id: it is the long id in the browser URL while they are in it — app.gohighlevel.com/v2/location/<THIS>/dashboard",
    "Then run: ghl-mcp accounts add --token <pit-…> --location <id> --json",
    "For a single sub-account with no file, set GHL_API_TOKEN instead."
  ]
}
```

On a machine that is already set up, `mode` is `multi` (or `single`), every account is
re-verified against GHL, and `nextSteps` is empty when nothing needs doing.

You paste the two values; the agent runs:

```bash
npx -y @uxieee/ghl-mcp accounts add --token pit-… --location <id> --json
```

```json
{ "ok": true, "action": "added", "name": "Riverside Dental Co",
  "locationId": "ve9EPM428h8vShlRW1KT", "total": 1 }
```

The `name` comes back **from GHL**, so it is proof the token reaches that sub-account rather
than something either of you typed. Failures are structured too, with a non-zero exit:

| | |
|---|---|
| `"the token is not valid (401)"` | revoked or mistyped token |
| `"this token has no access to that location (403)"` | the id and token belong to **different** sub-accounts |
| `"not a Private Integration Token"` | it does not start with `pit-` |

**Nothing is written unless it verifies.** A mistyped location id is not a syntax error — it is
a silent write to the wrong client — so it is caught here rather than in three weeks.

Re-run `doctor --json` afterwards to confirm, and any time something stops working: it
re-verifies every configured token against GHL and names the ones that have gone stale.

Every command takes `--json`, and `accounts list --json` never includes a token.

### Pointing a folder at one client

One accounts file, narrowed per folder. The agent names the client; it never types an id:

```bash
cd ~/Work/Clients/Riverside
npx -y @uxieee/ghl-mcp scope "Riverside Dental" "Riverside Med Spa" --json
```

```json
{ "ok": true, "file": "…/Riverside/.mcp.json", "created": true,
  "scopedTo": [ {"name": "Riverside Dental", "id": "…"},
                {"name": "Riverside Med Spa", "id": "…"} ],
  "preserved": ["playwright"] }
```

That writes the folder's `.mcp.json`, **merging** rather than replacing, so other MCP servers
in that folder survive (`preserved` lists them). The server started from it sees those two
sub-accounts and no others.

Why by name: a mistyped id fails loudly, since the server refuses to start on an id that is
not in the accounts file. But pasting a **different real** id fails silently forever, because
both ids are valid and the folder simply points at the wrong client. Naming removes the chance
instead of catching it afterwards. An ambiguous name is refused with the candidates listed
rather than guessed, and nothing is written.

```bash
npx -y @uxieee/ghl-mcp scope --list     # what this folder currently sees
npx -y @uxieee/ghl-mcp scope --all      # your own folder: every sub-account
```

`--all` omits the allowlist entirely rather than listing every id, so sub-accounts you add
later are picked up without re-scoping.

### Getting the two values

| | Where |
|---|---|
| **Private Integration Token** | In the sub-account: *Settings → Private Integrations → Create*. Tick the scopes you want; the token can do nothing you do not grant. |
| **Location id** | The long string in the browser URL while you are in that sub-account: `app.gohighlevel.com/v2/location/`**`<THIS>`**`/dashboard` |

A PIT is bound to **one** sub-account — passing another location's id returns
`403 "The token does not have access to this location"`. That is why many sub-accounts means
many tokens. An *agency* PIT cannot substitute: agency scopes cover locations, users, snapshots
and SaaS, but there is no `contacts`, `conversations`, `opportunities` or `calendars` scope to
grant, so an agency token structurally cannot read sub-account data.

## Scoping a shared file per project

One file of credentials, narrowed per folder. A client project sees only that client; your own
workspace sees everything.

```bash
# your workspace — everything
claude mcp add ghl -e GHL_ACCOUNTS_FILE="$HOME/.ghl/accounts.json" -- npx -y @uxieee/ghl-mcp

# inside a client folder — that client only
claude mcp add ghl \
  -e GHL_ACCOUNTS_FILE="$HOME/.ghl/accounts.json" \
  -e GHL_ALLOWED_LOCATIONS="ve9EPM428h8vShlRW1KT" \
  -- npx -y @uxieee/ghl-mcp
```

The tokens and names of scoped-out accounts are dropped at load, so they cannot appear in `list_locations`
or be selected. Only their ids are kept, to refuse a call that contains one. An id in `GHL_ALLOWED_LOCATIONS` that is **not** in the accounts
file is a startup error, so a typo cannot silently narrow your access instead. The finished call is
checked before it is sent: one that names a sub-account outside the limit, that cannot be read plainly, or that works on
the whole agency without naming an allowed one in its own field is refused. Set to nothing, the setting stops the start.

The limit cannot see whose object an id belongs to. So give a client's folder the token of that one sub-account, not an
agency token: since 1.0.7 the server asks GHL whose token it is, and refuses an agency token for each command that names no
sub-account. That needs the scope `locations.readonly` (View Locations) on the token.

Putting this in a `.mcp.json` at a parent folder applies it to every folder beneath, which is
usually what you want for an agency directory holding several clients.

## A person says yes in the client

With `GHL_ASK_PERSON=1` the server does not take the agent's word for a yes. Every call that must ask opens a form in your
client, and only your "yes" there sends it. "No", a closed form, or no answer within 10 minutes: nothing is sent.

- **The first three lines say what decides:** the sub-account and what happens; to whom, with long lists counted; money, how often,
  when, live or test, and whether it can be called back. Behind that stand the first words of the text, where there is room; the
  subject of a campaign stands in the first line. Money is a list with names and units; at a bill or a charge the form says "sum NOT
  CERTAIN", and only a plain bill in one currency shows a sum. Whatever these lines do not name is counted ("7 more below"). The whole
  call stands below. Claude Code shows only the first three lines and then "(+8 more lines)"; `ctrl+o` shows the call.
- **One yes can cover up to 50 calls** for the commands with a written exception (one tag for many contacts). The form then says "and
  up to 49 more". After 50 it comes again.
- After your yes the server checks the time and the number of people once more.

```bash
claude mcp add ghl -e GHL_ACCOUNTS_FILE="$HOME/.ghl/accounts.json" -e GHL_ASK_PERSON=1 -- npx -y @uxieee/ghl-mcp
```

- **Switch it on** where a person sits in front of the client and the calls matter: work in the accounts of real clients.
- **Leave it off** where nobody can answer: scheduled runs, `claude -p`, agents that work through the night. Every such call would end
  with nothing sent. It is off when you do not set it.
- **Your client must be able to show the form** (MCP calls this elicitation). Claude Code can, in the terminal. With a client that
  cannot, the server refuses these calls and says so. It does not go back to asking the agent.
- **A hook can answer the form for you** (`Elicitation` in Claude Code). It can come from your own settings, but also from a project folder
  that you open, or from a plugin. Then no person has said yes. Look at the hooks (`/hooks`) of a folder that is not yours.

## API version 4

HighLevel published version 4 of its API in December 2026. This server knows both versions.

- **Nothing changes in how you ask.** The old names of the commands still work, and so do the new ones (`contacts-v4__patch-contact`). A call
  under either name gets the same question, the same limit to your sub-accounts, and one yes.
- **The server writes the request of version 4 itself**, only at the send: other addresses, other field names, no sub-account where
  version 4 takes the one of the token.
- **A call that version 4 cannot do in the same way goes out on version 3**, and the answer says why: a field that is gone (`gender`), a search with two
  letters, a token of an agency. Under a new name (`-v4__`) the call stops instead, and the answer says what to do. Only a token that is not
  proven has the same way back under both names, where the old request does the same.
- **The answer is the one of HighLevel, unchanged, also under an old name.** Version 4 often leaves out the word around one object: a new tag is
  `{id, name}` and no longer `{tag: {id, name}}`. The same holds for a custom field, a custom value and others. If a script of yours reads
  such a key, read both forms, or keep that service on version 3 with the switch below.
- **What version 4 does not have stays on version 3.** On 25 December 2026 that is 163 of 1,822 commands, all email commands among them.
- **Four services name new permissions** on HighLevel's pages: `notes.readonly` and `notes.write` for notes, `wallet.readonly` and `wallet.write`
  for the wallet, `recurring-tasks.readonly` and `recurring-tasks.write` for recurring tasks, and `reputation/review-requests.*` for the new review requests. The token of our test account could make a note on version 4; we did not check whether it has the new permission. So notes stay on version 3 by themselves, and `GHL_API_V3_AREAS=-notes` moves them.
  Without them a read goes out on version 3 and says so. A write is not tried a second time: the answer names the permission.
- **Twenty services stay on version 3 for now.** Ten of them because of HighLevel or your token: social posts, courses and phone numbers, which HighLevel has not opened yet; agent health, a switch in the Labs of an account; projects,
  which need HighLevel's plan of 497 dollars; ads and social listening, which could not be tried; the wallet, recurring tasks and notes, because of the new permissions. And ten, because no change
  there was tried live on version 4 yet: the record of the sub-account (its settings), funnel redirects (they need a domain),
  support tickets (they need HighLevel's plan of 497 dollars and a Lab; the first read of their lists also makes default lists that stay), custom menus and users (real people of an agency), four services for a token of an agency or an app, and the record of the agency (`companies`), which a token of a sub-account may not read.
  Each one moves in a later release, after its live proof.
- **New in version 4 since 31 December 2026: Field Services**, 83 commands for firms that drive to their customers: requests, jobs, visits, free times,
  staff, service areas, checklists, notes and prices. Version 3 has none of them, so they always go out as version 4. The same holds for six commands of the
  Help desk: search tickets, reply, read and write internal notes, activity, and the time left to answer. HighLevel offers both only on its plan of 497 dollars, and the Help desk also needs its Lab. **We have run none of these 89.**
  In the search they stand lower than the usual commands, unless your question speaks of a job, a visit, a technician or a ticket.
- **What speaks version 4 now**, 996 of the 1,822 old commands: contacts, conversations, opportunities and pipelines, calendars, tags, custom fields and custom values,
  workflows, invoices and estimates, payments, products and the store; and since 1.2.0 events, documents and contracts, objects and their links to other records, blogs, trigger links, the media library, brand boards, chat widgets,
  countdown timers, affiliates, knowledge bases, phone agents (Voice AI) and forms; and since 1.3.0 chat bots (Conversation AI), the agents of the Agent Studio, the tests of prompts, and the apps of the client portal.
- **The switch** is `GHL_API_V3_AREAS`. `+contacts` keeps contacts on version 3 too, `-funnels` sends the redirects of funnels as version 4, and the other services stay as
  they are; put commas between several. A list without signs takes the place of the whole default list. `all` keeps everything on version 3, and
  an empty value sends everything as version 4.
  The names of the services that stay on version 3 now: `social-planner`, `courses`, `phone-system`, `self-healing`, `ad-publishing`, `projects`, `social-listening`, `wallet`, `tasks`, `notes`, `locations-v4`, `funnels`, `ticketing`, `custom-menus`, `users`, `marketplace`, `oauth`, `saas-api`, `snapshots`, `companies`.
  Recurring tasks stand in two of them: `-tasks,-locations`.

## The tools

```
search_actions    ranked search -> compact stubs, one row per operation
describe_action   full parameters + request body for the ONE id you chose; `field` returns one part of a very long form
execute_action    routes and calls GHL; dry_run, confirm, response shaping, locationId
list_categories   60 category families
list_locations    configured sub-accounts (only when an accounts file is set)
```

**Three steps, not two.** `search_actions` returns stubs; `describe_action` returns the schema for
the single action you picked. Inlining every hit's schema cost ~15,800 tokens per search; the
split cycle costs about a fifth of that. `compact:false` restores the old behaviour if you
genuinely want every schema.

**One row per operation.** GHL publishes most endpoints twice — a v2 spec and a v3 twin at the
same method and path — so an uncollapsed search spent half its results showing the same thing
twice. Search returns one row and names the other id as `alsoAvailableAs`; either works. Do not
assume a `-v3` **category** means the v3 header: when a rebuild leaves some `-v3` actions without it,
the server's instructions say how many, so prefer the id search hands you.

### Response shaping

Top-level arguments on `execute_action`, **not** inside `params`:

| | |
|---|---|
| `result_filter` | keyword filter over string fields in returned items |
| `result_fields` | comma-separated fields to keep — works on lists *and* single records |
| `result_offset` / `result_limit` | paginate array responses; `result_limit=0` returns just a count |
| `dry_run` | preview the routed request without calling GHL |
| `confirm` | only after the user's yes. A call that can send, publish, start, schedule, charge, enrol, delete or change access, and a write nobody has read yet, first answers with a question that says in one sentence what it does |
| `locationId` | which sub-account to operate on |

### What the server does for you

- **Routes parameters** to path, query or body per the endpoint's own spec, and passes
  undocumented body keys through so spec gaps do not block valid requests.
- **Treats "required" as advisory.** GHL's OpenAPI marks fields required that the API accepts
  without — `conversations__send-a-new-message` demands `status`, an *inbound*-message enum, on
  an outbound send. Missing fields come back as a warning and GHL adjudicates. Only a missing
  **path** parameter is fatal, because it cannot be turned into a URL.
- **Keeps GHL's real error text.** Validation failures arrive as an array of per-field messages;
  they are preserved rather than flattened, because that is what an agent needs to fix its call.
- **Checks that the question was shown.** `confirm=true` without it, or sooner than 5 seconds after the last question that the
  server showed, sends nothing and returns the question; the 5 seconds then start again. A yes to a call that sends, costs money,
  gives access or deletes covers that one call, for 30 minutes. 36 such operations have a written exception: one yes covers up to 50
  calls that differ only in the fields that the question names. One tag for 50 contacts costs one question; another tag, or contact
  51, asks again. Several questions can be collected and answered with one yes. A restart forgets them.
  - **What this can do:** it stops a `confirm=true` that comes without a question, it stops a second send, and it binds a yes to a
    message, a post, a charge or a delete to that one call.
  - **What it cannot do:** it does not know whether a person said yes. The server sees calls, not the conversation. An agent that
    gets the question, waits 5 seconds and sends `confirm=true` on its own goes through. Only a question that your client itself
    shows to you can stop that: see [A person says yes in the client](#a-person-says-yes-in-the-client). Or keep the permission
    prompt of your client on for `execute_action`.
- **Counts before a campaign.** The question for an email campaign says how many people get it, from GHL's own count. Without a
  number nothing is sent.
- **Names the accounts before a post.** The question for a social post, an import or a queue says on which pages and profiles it goes
  out, and when. A post as `draft` needs no question.
- **Tells a lost answer from a failure.** A write with no answer, or with a 5xx, has the status `unknown`, and the note names
  the command that shows whether it was done. The server never repeats it by itself. The same call within ten minutes asks first.
- **Sets one key per send** (`Idempotency-Key`) on the 25 operations whose page names it, and uses it again after a lost answer.
- **Injects the sub-account** the way each endpoint expects — `locationId` in query, path or body
  (1,232 actions), or the `altId` + `altType` pair (186).
- **Refuses to guess.** An unknown `locationId` is an error, never quietly served with another
  account's token. If `params.locationId` or `altId` disagrees with the top-level one, the call is refused
  rather than letting one pick the credential and the other pick the target.
- **Knows whose token it is.** 337 actions name no sub-account anywhere, so nothing can be injected and
  GHL has nothing to reject — a mis-keyed token would succeed against whichever sub-account it
  really belongs to. Before running one, the server checks that the token reaches the sub-account that is meant, and
  refuses if it cannot; since 1.0.7 also with one token, when the agent names a `locationId`. An agency token reaches every
  sub-account: under `GHL_ALLOWED_LOCATIONS` such an action is refused, and without a limit a change asks first and
  says that the sub-account is not known. At most two reads for each sub-account while the server runs.

## Known GHL platform gaps

Limitations of GHL's public API, not of this server. Search results say so explicitly, so an
agent stops instead of hunting for endpoints that do not exist.

- **Workflows** — GHL has a public Workflows API (`workflows-v3__*`: create, definition, publish, search,
  logs), but access depends on each sub-account. A 403 `WORKFLOW_API_NOT_ENABLED_FOR_LOCATION` means the switch
  "Workflows API & MCP" (Settings, Labs) is off for it or its agency; the token and scopes are fine. Without it, only
  the workflow list (`workflows__get-workflow`) is public.
- **SMS template creation** — no public endpoint; `/locations/{locationId}/templates` supports
  list and delete. Email templates *can* be created (`emails-v3__create-email-template`; GHL marks
  the older `emails__create-template` builder deprecated).
- **Custom-field folders** — the container must be made in the UI. Once it exists, fields move
  into it with `parentId`.
- **Sub-account security settings** — sender domains, A2P registration and webhook signing keys
  are UI-only.

Pipelines and stages *are* fully writable — `opportunities-v3__create-pipeline` / `update` /
`delete`.

## Useful to know

- **Conversation history**: `conversations__search-conversation` for the thread, then
  `conversations__get-messages` with the returned `conversationId`.
- **Custom-field options**: use `options: ["A","B"]` for SINGLE_OPTIONS, MULTIPLE_OPTIONS, RADIO
  and CHECKBOX. The spec may still mention `textBoxListOptions`; GHL validates `options`.
- **Commerce**: `products__*` and `payments__*` are the source of truth. Stripe ids appear in
  payloads but direct Stripe access is rarely needed.
- **Enumerate a category**: `search_actions` with `category` plus `include_all=true`.

## From the hosted Worker

The hosted Worker no longer runs GoHighLevel actions. Replace the URL registration with the
package. Your token does not change.

```bash
claude mcp remove ghl-api                                  # or whatever you named it
claude mcp add ghl -e GHL_API_TOKEN=pit-your-token -- npx -y @uxieee/ghl-mcp
```

If you had several registrations for several sub-accounts, that is the case for
[many sub-accounts](#many-sub-accounts) — one registration replaces all of them.

| | Worker | npm package |
|---|---|---|
| Sub-accounts per connection | one | many |
| Token leaves your machine | yes, each request | no |
| Updates | we deploy | `npx` fetches latest |
| Needs Node locally | no | yes |

## Development

```bash
npm install
npm test          # 38 tests
npm run typecheck
npm run build     # -> dist/
npm run build-catalog   # regenerate from GHL's published OpenAPI specs
```

The catalog is generated from
[GoHighLevel/highlevel-api-docs](https://github.com/GoHighLevel/highlevel-api-docs). Set
`GHL_DOCS_REF` to build from a preview branch.

## Security

- Tokens are never logged, never returned in a response, and never included in a `dry_run`
  preview — previews build with a placeholder.
- The accounts file is written `0600` in a `0700` directory.
- MCP config holds a path, not a credential.
- Rate limiting is per token and smooths accidental loops; it is not an enforcement boundary.

This talks to GHL's **public, documented** API with a token you issue and scope yourself.

## License

MIT
