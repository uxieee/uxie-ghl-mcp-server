# Changelog

## 1.0.5 — unreleased (2026-10-29)

**The catalogue is built from GHL's live API docs**, not the GitHub docs repo, which stopped moving in June.

- **Security: the account limit had holes. The ones we found are closed.** `GHL_ALLOWED_LOCATIONS` is there so that one client's
  folder cannot reach another client. It chose the token, but it did not check every place where a call can name an account,
  so with a token that reaches several accounts a limited server could still act on one outside its limit. Every version
  with this setting is affected.
  - The finished call is checked now: parameters, path, query, headers and body, before anything is sent. A call that names
    an account outside the limit is refused, and so is one that cannot be read plainly.
  - No other configured account's id may appear anywhere in a call. Only the ids of those accounts are kept for this, not
    their names or tokens.
  - Calls on the whole agency are refused under a limit, unless a field documented for it holds exactly an allowed account.
    An allowed id in a name, a note or a link does not count. Users and custom menu links by id are refused, because the call
    cannot show whose they are. A new menu link may show in allowed accounts only, and a snapshot link may go to them only.
  - Three invoice calls take no account at all: update and schedule, and the last visit of an invoice or an estimate. Under a
    limit the server reads the object in the chosen account first, and goes on only when it is there.
  - A blank or empty account field counts as missing, and an empty id in the path is refused.
  - `GHL_ALLOWED_LOCATIONS` set to nothing stops the start. It used to mean no limit.
  - The client's own data stays free: a field called `location_id` may hold the name of a shop.
  - Also without a limit: an `altId`, or a single location id, that is not the chosen account is refused.
  - The limit works with a single `GHL_API_TOKEN` too; it was ignored there. With one allowed account, that account is filled
    in.
  - Fixed on the way: on inbound and outbound messages `altId` is a message id, and the server no longer fills it with the
    account id.
  - What it still cannot see: whose object an id belongs to. With an agency token, HighLevel alone checks that. A token of one
    sub-account stays the safest choice for a client's folder.
- **A build and its catalogue belong together.** Both carry the id of the confirmation rules, and the server does not start
  when they differ. An older build asks for every new write. After a `git pull`, run `npm run build`.
- **Rebuild 2026-12-22 (no version bump, nothing published).** 1,822 actions (was 1,614). GHL's v3 docs list 1,002
  operations (was 822), the dated docs 758 (was 741).
  - **Added, 208: 80 reads and 128 writes.** Events (45), opportunities (33: pipeline permissions, copy and restore, smart
    filters, lost reasons, forecast), help desk tickets (19), social listening (19), email campaigns and templates (16),
    Self Healing (15), Performance AI prompt tests (14), Voice AI versions and actions (14), trigger-link folders (14),
    custom values at their new path and sub-account features (8), Managed Agent builds and publishing (4), reviews (3),
    webhook keys (2), trends (2). Links, opportunities, webhook keys and trends count both trees.
  - **A new write asks first until somebody has read it.** The build marks it `unclassed`; `data/classed-writes.json` then
    says what it does (read, write, send, money, delete or access), and that class gates it, whatever its description says.
    All 128 are classed, and so are the old operations below. Example: starting a Performance AI test run is charged, and
    its description does not say so.
  - **Moved by GHL, 7.** In the v3 docs custom values went from `/customValues` to `/custom-values` and sub-account
    permissions from `/permissions` to `/features`. The old ids stay, marked deprecated with the replacement. GHL also marks
    the new `/custom-values` paths as deprecated ("scheduled for removal") and names nothing after them, so both custom-value
    paths carry the mark; the note on the old ones says to use the new ones.
  - **Left the docs, 4:** restore a note and update note attachments, in both trees. They stay, marked undocumented.
  - **Deprecated marks** now show the replacement when GHL writes it as a link or in backticks, and reach ids that only the
    other tree still documents.
  - **Workflows API:** access depends on each sub-account. The texts name the Labs switch behind the 403.
  - **Asks for confirmation now, and did not before (44 ids):**
    - access: create and update a user, both access-token calls, the external-auth migration, connecting a social account
      (8 ids), the snapshot share link;
    - other sub-accounts: create and update a custom menu link, create a sub-account;
    - messages: create and update an appointment, unless `toNotify` is `false`; add a contact to a workflow or a campaign;
      finish a social CSV import, which schedules its posts;
    - live phone agents: create and update a Voice AI agent or one of its actions.
    - Also: updating a sub-account when the call carries `mailgun`, `twilio` or `snapshot`, and creating or updating a calendar
      when it carries `isLivePaymentMode`.
  - **Does not ask, although GHL's longer descriptions would have made it (10 ids):** opportunity search, and the ordinary
    writes update-contact, update-calendar, and create and update a custom value (old path). Six new POST calls that only read (campaign preview, validation and estimate, forecast reports) do not ask either.
  - **GETs that do more than read.** Reading the Social Listening notification settings can turn the weekly digest off, so it
    asks. Five others start a small refresh or create the help desk's default lists; their descriptions say so.
  - **Header parameters are sent as headers.** They went into the body, so an `Idempotency-Key` never arrived; 12 operations
    require one, paid AI runs among them. A retry sends the same key. No parameter can replace `Authorization`, `Version` or
    `Host`.
  - `npm run build-catalog -- --reclass` applies a changed class without fetching.
- **Rebuild 2026-11-06 (delta on the 2026-10-29 build; no version bump, nothing published).** 1,614 actions (was 1,603).
  - **Added, 11:** Wallet v3 (9: balance, transactions, billing and usage summaries, usage records, complimentary
    credits) and Count Contacts in both trees (`contacts-v3__count-contacts`, `contacts__count-contacts`).
  - **Deprecated by GHL, 4:** the Saas v3 wallet operations that get or update a location's wallet balance and
    list location or agency wallet transactions. `describe_action` shows GHL's replacement note.
  - **Scope added, 4:** the create-association and add-remove-contact-from-business operations (both trees) now list
    `contacts.write`.
  - **Text and metadata updated, 70:** GHL changed descriptions, summaries, parameter or request-body metadata on
    these operations. No operation was removed.
  - **Checked, not in the catalogue: `companyName` on `PUT /contacts/{contactId}`.** The 2026-11-03 GHL changelog calls
    it a new request property. The live spec does not: `companyName` appears once, in the 200 response
    (`UpdateContactsSuccessfulResponseDtoV3`, `contact`), and the PUT request body has no such field. The catalogue
    stores request bodies, parameters and scopes only, so no entry changes. The `POST /contacts/search` response media
    type addition is response-side for the same reason. The build's cached copy matches the live page, so the source
    does not lag. Whether the catalogue should model response fields is open (bl-781).

- **Coverage.** Every operation in the live v3 docs (812) and the dated 2021-07-28 tree (740), as twins: 1,603 actions,
  396 new. New coverage includes Courses, Projects, Client Portal AI, Affiliates, Workflows, countdown timers,
  brand-board design kits, Conversation AI working hours and managed agents. Every previous action id still works.
- **Nothing removed.** 33 actions GHL no longer documents stay in the catalogue. They are listed in
  `data/undocumented.json` and noted in `describe_action`. Query parameters GHL stopped documenting on
  existing actions (37) are kept as optional and noted.
- **Version headers fixed.** 30 operations (store, marketplace, funnels, conversations, phone-system) sent no `Version`
  header and failed with 401 on every call. They now send `v3`, checked live.
- **GHL's own marks reach the agent.** `describe_action` shows `deprecated` (with the replacement GHL names) and notes
  such as what a 403 from the Workflows API means. Search prefers a twin that isn't deprecated.
- **Fixes.**
  - 11 operations whose path placeholders GHL never declared can be called now.
  - Path parameters GHL renamed still accept their old names.
- **Proven rules survive a rebuild.** The pipeline rules are applied on top of GHL's docs:
  - stage `position` is required;
  - give every stage a probability;
  - on update, `locationId` goes in the query.
- **Confirmation gates.** Payouts and commissions, managed-agent execution, client-portal app apply and builds,
  location permission changes, and liking social comments now ask for confirmation.
- **Rate limits as GHL documents them.**
  - Each sub-account gets its own budget from GHL's `X-RateLimit-*` headers: 100 requests per 10 s, plus the daily
    quota. This replaces a flat 60 per minute shared by every account.
  - A rate-limited call waits once and retries once, and only when GHL's gateway sent the 429 or GHL says it is
    retryable.
  - A spent daily quota is reported with its reset time.
- **Instructions** state the current operation count instead of a typed one.
