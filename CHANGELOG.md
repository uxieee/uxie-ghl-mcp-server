# Changelog

## 1.0.7 — Unreleased

In short:

- A command that names no sub-account ("change the contact X") now runs only where it was meant to. The server asks GHL
  once whose token it holds.

The details:

- **Whose token is it?** 337 actions have no field for the sub-account, so GHL takes the one of the token. Until now the
  server compared that only with an accounts file. Now also with one token, when the agent passes a `locationId` or the
  limit holds one id: a token of another sub-account is refused before anything is sent, and the question names the
  sub-account that GHL has confirmed.
- **An agency token** reaches every sub-account, so that check says nothing about it. Under `GHL_ALLOWED_LOCATIONS` it is now
  refused for each action that names no sub-account; the message says to give the sub-account its own token. Without a
  limit such a change asks first, says that the sub-account is NOT KNOWN, and one yes covers one call. A read runs, and its
  answer says the same.
- Every answer of GHL that does not show clearly which kind of token it is counts as an agency token. The table stands in
  `docs/multi-sub-account.md`. The cost: at most two reads for each sub-account while the server runs, and none for the
  1,418 actions that name their sub-account.
- The token needs the scope `locations.readonly` (View Locations). Without it such a call is refused when a `locationId`
  is passed, and the message names the scope.
- A full quota (429) or a fault of GHL no longer marks an account of the accounts file as wrong until the next start.
- **The days of an invoice.** GHL takes plain days, and stores the issue date as the first and the due date as the last moment
  of the day in the time zone of the sub-account. In Manila the 24th reads 2026-12-23T16:00:00.000Z, so who sends back the
  first ten characters moves the date by a day. The descriptions of create and update invoice say so (tried live). Those of a
  text2pay invoice and of an estimate say that it is not tried there. In the form of `GHL_ASK_PERSON` line 3 says it when an
  update moves a date in this way: "Moves the issue date one day back, from 2026-12-24". The question in the chat does not,
  because it reads nothing from GHL there.
- **The first lines of the form** (`GHL_ASK_PERSON`), smaller points:
  - The fields of a form that GHL's page leaves open, such as the `attributes` of a workflow step, are no longer called "not on
    GHL's page". They stand there as values.
  - The largest row of a bill comes first, also in a sum: "3 x 7,000 + 2 x 9 + 1 x 5 = 21,023 USD".
  - What has no room is counted in persons, not in lists: "14 more people and 1 more below". Until now a list of 40 people counted
    as one.
- **A second account inside a call.** Three fields inside a form name a sub-account too: `sendEstimateDetails.altId` of an estimate and
  its template, and `modifiedPostPayload.locationId` of a queued post. When one names another sub-account than the call itself, the
  call is refused, also without a limit. When the call itself names no sub-account, that nested field is the account of the call: the
  token is checked against it, and a token of another sub-account is refused before anything is sent. With an agency token the
  question still says that the sub-account is NOT KNOWN, because the nested field is not a proven account.
- **The bid of a Google campaign is in micros, like its budget:** 1500000 is shown as 1.5.
- **A repeat rule with days says how often it is:** `BYDAY=MO,WE,FR` is "3 times a week: Mon, Wed, Fri", no longer "every week". A part
  of the rule that has no plain word is named as it is, for example `BYHOUR 9,12,15`.
- **What you saw is what goes out.** One yes covers one call, exactly as the question showed it, for every command that asks. The only
  exceptions are the written ones of 1.0.6 (one tag for 50 contacts). Until now an ordinary write that asks, such as a menu link or an
  email template, was bound only to its values about people, money and being live: its address could change after the yes. On 462
  recorded calls this makes 47 questions of 41; the six are new texts of an email template.
- **What goes out is what you see.**
  - A value more than 12 levels deep stood in the form as "(empty)", and the first lines did not count it. Now the form goes 100
    levels deep. What lies deeper stands there as text, without its secrets, or is named with its length.
  - The form and the question left out a value when a sentence of the server spoke of its place, also when the sentence did not print
    it. Now only a text that the sentence prints whole is left out, as often as the call has it. Numbers, times and ids that a
    sentence says in other words stand there once more.

Not proven:

- An agency token was not tried live. The live look used the token of the test account: that token read its own account, and the list of all accounts was refused.
- A nested account inside a call was checked by tests, not by a live write of an estimate or a queued post.

## 1.0.6 — 2026-12-24

In short:

- You are asked before each send, charge, change of access or delete. Until now an agent could skip the question.
- One yes covers up to 50 equal calls where that makes sense: one tag for many contacts, for example.
- When GHL gives no answer, the status is "unknown", not an error. Look first, then send again.
- The question for an email campaign says how many people get it. Without a number nothing is sent.
- If you like, the question comes as a form to you and not to the agent: `GHL_ASK_PERSON=1`. It is off by default.

The details:

- **The form of a request is complete.** 259 fields of 136 commands were shown as text with one example, although GHL takes an
  object there: who gets a campaign (`recipients`), its times (`scheduleConfig`), the details of each social network, the
  settings of a phone agent's action. An agent had to guess. The build now follows references, joined parts, lists and
  alternatives on every level, and keeps `default`, limits and required fields. Example: the list of a campaign is frozen when
  it is scheduled (`freezeList`, default `true`).
  - `describe_action` shows the whole form up to about 12,000 characters. In a longer one it names the largest nested parts
    with their fields; `field` returns such a part in full, for example `field: "instagramPostDetails"`.
  - Alternatives carry GHL's name for each: to attach a social account you choose between `Facebook`, `Instagram` and seven
    more.
  - What the page says about the form as a whole is shown, on 19 commands. Example: a private space needs `userIds`.
  - On 43 fields GHL says "object" and gives a plain text or number as the example. No type is shown there; the example is.
  - A pipeline stage shows `color`, `showInFunnel` and `showInPieChart`. Our own rules about stages had hidden them.
- **`confirm=true` counts only after the question was shown.** Until now nobody checked it: an agent could send `confirm=true`
  at once, and in our own records most did. Now such a call sends nothing and returns the question. This changes how a call
  runs, for every command that asks:
  - One yes for one call: every command that sends or publishes, costs money or sets a price, gives or takes access, or
    deletes. The yes holds for exactly these parameters, once, within 30 minutes. The kind of the command decides, not a list
    of commands, so a new one counts too.
  - 36 operations have a written exception, with a reason, in `data/classed-writes.json`: one yes covers up to 50 calls that
    differ only in the fields it names. One tag for 50 contacts costs one question; another tag, an unknown field, or contact
    51 asks again. Also here: opportunities put in the same stage, one workflow or course offer for many contacts, the lessons
    of one course, questions and answers for one knowledge base, and new invoices and estimates, which are drafts until a
    command with its own yes sends them. An estimate that goes out at once (`sendEstimateDetails`) has no exception. Access
    has none, and money only these two.
  - An ordinary write that asks: one yes covers up to 50 calls of the command, until a value changes that says who gets
    something, what it costs or whether it is live. The names of the fields decide that, on every level.
  - The yes counts for a call that arrives 5 seconds or more after the last question that the server showed, for this call or
    another. A call that comes sooner gets its question again, and the 5 seconds start again. So calls that an agent sends in
    one message all get the question, also when the client runs them one after another, unless it needs more than 5 seconds
    from one to the next. Once you had the time to read a question, a new one in between does not take your yes away.
  - It cannot know whether a person said yes. An agent that takes the question, waits and confirms on its own goes through.
    The README says what this check can and cannot do. With `GHL_ASK_PERSON=1` the person answers instead.
  - Several questions can be collected and answered with one yes of the user. They stay open side by side.
  - What the server created itself since it started, it may delete under one yes per command.
  - A restart of the server forgets every yes.
- **New setting `GHL_ASK_PERSON=1`: a person says yes in the client.** Every call that must ask opens a form (MCP
  elicitation), and only a yes there sends it. No, a closed form or no answer: nothing is sent (status `declined` or
  `not_answered`). A client that cannot show a form gets a refusal that says how to switch it off. Off by default: scheduled
  runs and `claude -p` have nobody to answer.
  - The first three lines of the form say in which sub-account, what happens, to whom, money, how often, when, by which channel,
    live or test, whether it can be called back, and the first words. Every value of the call that they do not name is counted
    ("7 more below"), and every address and phone number counts as a person. The whole call stands below; a text that is too long is
    named with its length.
  - Where one yes covers several calls, the form says "and up to 49 more", and comes again after 50.
- **A lost answer is not an error any more.** A write that gets no answer, or a 5xx, has the status `unknown`. The note names
  the command that shows whether it was done. The same call within ten minutes asks first and says when the first one went
  out. After a lost answer the server never sends again by itself. When no connection stood at all, the answer is an error and
  says that nothing was sent.
- **One key per send.** On the 25 operations whose page names `Idempotency-Key`, the server sets one, shows it, and uses it
  again after a lost answer, so that GHL gives the first result. Your own key wins. On a command whose page names no key, a
  key is refused: it would land in the request body. A key that went out with another call is refused too: GHL would give the
  answer of that one.
- **The same call twice at the same time goes out once.** While the first one is on its way, the second one waits and gets the
  same answer. This holds for every write.
- **A question names what the call is about.** First the sub-account, by its name; then every value about who gets it (also
  `emailCc`, `emailBcc`, `forward`), then what it costs, then whether it is live; then ids, names, texts and times; then
  everything else in the call. Long texts are cut, a password is not shown, and when there is no more room the rest is only
  named. Fields that GHL's page does not know are counted.
  - Before a message, an appointment, an invoice, a test mail, a workflow or a Facebook campaign goes out or live, the server
    reads the name behind the id once: "GHL knows the contact as …". When the read shows that a contact, an invoice, its
    schedule or a campaign belongs to another sub-account than the one of the call, the call is refused, without the name.
    When the read fails, the question says so.
  - The sub-account in the first line is the one of the token that the server chose, or the one in a field that GHL's page
    documents for this command. An account in any other field only shows what the agent wants: "the account of the token (asked: …)".
    A call that names two accounts is refused, also without `GHL_ALLOWED_LOCATIONS`. A server with one token puts the `locationId`
    that you pass at the top level into the request, when the command has a field for it.
  - `altId` and `altType` are refused in a write whose page does not document them, and so is an `altType` that the page does not
    allow. Every write in the catalogue allows only `location`.
  - No password, key, token or credential stands in a question or a form, at any depth; its length does. A value that looks like a
    key is hidden only as a whole, and never as a recipient, an id or a text: there the form shows it and says what it looks like.
  - The line about money is a list: every amount, count and percentage of the call with its name and unit. What has no room is counted
    ("3 more amounts below"). At a bill or a charge it says "sum NOT CERTAIN"; a sum with its parts, "20 x 50 - 10% = 900 USD", stands
    there only for a plain bill in one currency with nothing else in it that costs.
  - Only fields that GHL's page documents decide what the first lines say: the unit, a sum, real or a test, the time, the words. Other
    fields of the call are shown or counted ("2 unknown fields below").
  - Several addresses in one text of Cc or Bcc are counted one by one, and a piece that is no address counts too.
- **The client shows which version runs.** Until now the server said 0.1.0 for every version.
- **Before an email campaign is scheduled, the question says how many people get it.** The server reads the number from GHL,
  with the recipients of the call, and the size of the whole account next to it: "at most 1,240 of 1,245 people". The question
  also names the sender, the time in both zones, and what GHL's own check of the content finds.
  - No number, no send. Also refused: an empty group, a time in the past, two smart lists (GHL uses only the first), an A/B
    test in groups, and groups with another kind of sending than `batch` (GHL sends all at once).
  - After the yes the server counts once more. It asks again when the group has grown by more than 2 percent, rounded down: on
    a list of 40 one more person asks again. When it is smaller, the answer to the send says the number.
  - Every text that GHL or the caller wrote stands in quotes, on one line and cut, so that it cannot pass for the question.
  - This costs three reads for the question, four the first time, and one at the yes. A preview (`dry_run`) reads too.
- **Before a social post goes out, the question says where and when.** The server reads the connected accounts from GHL and
  names each one with its network, and says when a connection has expired. The time is in the zone of the sub-account. The
  same holds for a changed post, an import from a file, and a queue: how many posts it has, when the next one goes out, and
  that it begins again at its end.
  - The same holds for a blog post: a draft that stays a draft needs no question.
  - A post with `status: "draft"` goes on without a question, and so does a change to a draft that stays a draft. Until now
    they asked.
  - Refused: an account that the sub-account does not have, a missing status (GHL does not say what happens then), a time
    without its zone or in the past, and a post that says that it is approved: only a person approves.
  - One text for several networks is cut to the strictest limit among them. The question says so when it happens.
  - When GHL does not give the list, the question shows the ids and says that the names are not known.
- **These questions are made from the very values that go out.** A field that the question speaks of must be exactly what
  GHL's page describes. A value with a space too much, a number as text, an empty list or a wrong case is refused and named;
  it is never corrected in silence. A field that is not in the call is not a value.
- **A write waits 45 seconds for GHL, a read 15 as before.** It was 15 for both, and a slow answer to a write is worth waiting
  for.
  - A client that stops waiting earlier does not stop the send. When it tells the server, the server keeps the answer for 30
    minutes, and the same call then returns it and sends nothing.
- **A rebuild from the saved pages changes only what the rules change.** The day on which a parameter left GHL's docs stays,
  and so does the date of the catalogue.

## 1.0.5 — 2026-12-24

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
  - A blank or empty account field counts as missing. Under a limit an empty id in the path is refused.
  - `GHL_ALLOWED_LOCATIONS` set to nothing stops the start. It used to mean no limit.
  - The client's own data stays free: a field called `location_id` may hold the name of a shop.
  - Without a limit no call is refused that was not refused before, except one with an id that is blank or only dots (below).
  - The limit works with a single `GHL_API_TOKEN` too; it was ignored there. With one allowed account, that account is filled
    in.
  - Fixed on the way: on inbound and outbound messages `altId` is a message id, and the server no longer fills it with the
    account id.
  - What it still cannot see: whose object an id belongs to. With an agency token, HighLevel alone checks that. A token of one
    sub-account stays the safest choice for a client's folder.
- **Security: calls that post, send or charge ran without a question.** Until now the words of GHL's description decided
  whether a write asks. Some calls that act on people or money do not have such a word. Example: three calls that start or
  change a queue of social posts (`updateQueue`, `saveEditSession`, `updateQueueItem`). An active queue publishes posts by
  itself, again and again.
  - **1.0.4, the version on npm until now, has this fault.** Of its 705 writes, 166 ran without a question that ask now, and
    23 more that ask now with certain fields. Among them: the three queue calls under their v3 ids; adding a contact to a
    workflow or a campaign; adding tags; buying a phone number under its dated id; creating or changing Facebook, Google and
    LinkedIn campaigns under their v3 ids; changing prices; moving an opportunity to another stage; changing users and
    connected accounts. If you use 1.0.4, update.
  - **All 1,084 writes are read now**, one by one, and each has a class and a sentence in `data/classed-writes.json`. The
    question shows the sentence: what the call does to people, to money or to the account.
  - **A write without a class asks.** It does not matter what its description says. The tests fail until somebody has read it.
  - **Asks now, and did not in the builds before this one: 108 ids, 55 operations.** Social queues; tags on a contact; a new
    opportunity, its status, and an upsert of one, which can create it; service bookings; estimates, which can go to the
    customer as they are saved, their templates, and the mark that the customer looked at one; prices, stock and reviews of
    the store; shipping prices; redirects; where a trigger link goes; a chat widget on a website; a Conversation AI agent,
    its hours, its follow-ups and its answers (FAQ); a version of an agent; repeating tasks; a course import; commissions of
    affiliates; a change of a custom value under its old path, or of a template in the old email builder.
  - **An update of a calendar always asks.** Opening hours that you leave out are emptied. Send the slot fields along too; on
    a class calendar they were reset once. GHL's page does not say so; the question does.
  - **Asks only when the call carries more: 32 ids, 19 operations.** `tags` on a new or changed contact; taking do-not-disturb
    away; the stage, pipeline or status of an opportunity; the price of a service, also inside its `variations`; `visibility`
    of a chapter or lesson; `isActive` and the messages of a new calendar; a product that goes in the store, its prices and
    taxes; the emails of the store to buyers; a new name for a tag; a ticket status or priority that becomes the standard one;
    the `status` of an Agent Studio agent; a new chat widget that becomes the standard one; a website crawl with `autoTrain`,
    which teaches the agent every page. The description names these parameters.
  - **The old and the new address of one act have the same class,** and so have an estimate and an invoice. The class comes
    from what the act does.
  - **Does not ask any more: 19 ids that only read**, but are sent as POST: wallet transactions, task search, comments, slots
    of a queue, keyword ideas, shipping prices, users by email.
  - **Does not ask any more: 22 ids that are harmless,** as their pages say: a new custom value; a new email template and a
    copy of one; a new link folder and its name; the order of pipelines and of ticket categories, priorities and statuses; a
    new ticket priority or status; a new smart filter; a new lost reason and its name; the label of a phone agent's version
    and the title of its draft.
  - **Still asks, because the page leaves something open:** links moved to another folder (does their address stay?), a copy
    of an email campaign (are the people copied too?), and a new ticket category (customers can choose it unless
    `visibleForContacts` is false).
  - **What does not ask, on purpose.** These are ordinary writes, and a question for each would only teach everybody to
    confirm without reading:
    - a contact and a record of a custom object or a company: creating them and changing their fields; also the other fields
      of an opportunity (name, value, owner, custom fields). An automation of the sub-account can start on them; their
      descriptions say so;
    - the fields of the sub-account, such as its name, phone number and time zone; not the keys of its mail or phone provider,
      nor a snapshot;
    - when people can book: working hours, availability schedules, blocked times, and which calendar uses which hours;
    - the details of a service without its price, places, rooms and equipment; the countries of a shipping zone;
    - the texts, pictures and order of courses, chapters, lessons and products, also of those that are live;
    - notes, tasks, followers, comments for the team, companies, links between records, projects;
    - new fields, folders, tags, trigger links, pipelines, brand boards, countdown timers, and files;
    - a draft of a social queue, an uploaded list of posts, an empty knowledge base, a chat agent that is off.
    New calendars, chapters, lessons and products: GHL's page names no standard for their visibility, and the description says
    so. Say in the call whether they are visible.
  - **An id that is blank, "." or ".." is refused, also encoded.** Such an id is folded away on the way to GHL, and the call
    reaches another address. Some calls that do not ask could reach one that asks.
  - **A test lists the GETs whose words speak of an act** (57, each read). A new one fails the tests until somebody has read it.
- **A build and its catalogue belong together.** Both carry the id of the confirmation rules, and the server does not start
  when they differ. An older build asks for every new write. After a `git pull`, run `npm run build`.
- **Rebuilt from the docs of 2026-12-22.** 1,822 actions (was 1,614). GHL's v3 docs list 1,002
  operations (was 822), the dated docs 758 (was 741).
  - **Added, 208: 80 reads and 128 writes.** Events (45), opportunities (33: pipeline permissions, copy and restore, smart
    filters, lost reasons, forecast), help desk tickets (19), social listening (19), email campaigns and templates (16),
    Self Healing (15), Performance AI prompt tests (14), Voice AI versions and actions (14), trigger-link folders (14),
    custom values at their new path and sub-account features (8), Managed Agent builds and publishing (4), reviews (3),
    webhook keys (2), trends (2). Links, opportunities, webhook keys and trends count both trees.
  - **All 128 new writes are classed.** Example: starting a Performance AI test run is charged, and its description does not
    say so.
  - **Moved by GHL, 7.** In the v3 docs custom values went from `/customValues` to `/custom-values` and sub-account
    permissions from `/permissions` to `/features`. The old ids stay, marked deprecated with the replacement. GHL also marks
    the new `/custom-values` paths as deprecated ("scheduled for removal") and names nothing after them, so both custom-value
    paths carry the mark; the note on the old ones says to use the new ones.
  - **Left the docs, 4:** restore a note and update note attachments, in both trees. They stay, marked undocumented.
  - **Deprecated marks** now show the replacement when GHL writes it as a link or in backticks, and reach ids that only the
    other tree still documents.
  - **Workflows API:** access depends on each sub-account. The texts name the Labs switch behind the 403.
  - **Asks for confirmation now, and did not before (44 ids, counted before the reading of all writes above):**
    - access: create and update a user, both access-token calls, the external-auth migration, connecting a social account
      (8 ids), the snapshot share link;
    - other sub-accounts: create and update a custom menu link, create a sub-account;
    - messages: create and update an appointment, unless `toNotify` is `false`; add a contact to a workflow or a campaign;
      finish a social CSV import, which schedules its posts;
    - live phone agents: create and update a Voice AI agent or one of its actions.
    - Also: updating a sub-account when the call carries `mailgun`, `twilio` or `snapshot`, and creating or updating a calendar
      when it carries `isLivePaymentMode`.
  - **Does not ask, although GHL's longer descriptions would have made it (4 ids):** opportunity search, and the ordinary
    write update-contact. (Changed above: update-calendar and the custom values of the old path ask now.) Six new POST calls that only read (campaign preview, validation and estimate, forecast reports) do not ask either.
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
