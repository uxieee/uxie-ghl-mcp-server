/**
 * What an owner says for a command whose own text does not say it. HighLevel's summaries are often two words ("Update
 * Link", "Create Note"), so a question such as "change a trigger link" or "link two records" met other commands first.
 *
 * Only for the search: nothing here is shown. Each phrase has to be true: the command does this, by a field or a
 * parameter that stands in the catalogue. A thing that a command does not name in its form gets no phrase.
 * `ids`: the command under version 2 and its twin under version 3.
 */
export const OWNER_PHRASES: { ids: string[]; say: string[] }[] = [
  // ── trigger links: the summaries say "link" alone
  { ids: ["links__get-links", "links-v3__get-links"], say: ["list trigger links"] },
  { ids: ["links__create-link", "links-v3__create-link"], say: ["create a trigger link", "new trigger link", "link that a workflow can start from"] },
  { ids: ["links__get-link-by-id", "links-v3__get-link-by-id"], say: ["read one trigger link"] },
  { ids: ["links__update-link", "links-v3__update-link"], say: ["change a trigger link", "new address for a trigger link"] },
  { ids: ["links__delete-link", "links-v3__delete-link"], say: ["delete a trigger link"] },
  // ── records of own objects, what they are linked to, and their notes
  { ids: ["associations__create-relation", "associations-v3__create-relation"], say: ["link two records", "link a contact to a record or a company"] },
  { ids: ["associations__get-relations-by-record-id", "associations-v3__get-relations-by-record-id"], say: ["list what a record is linked to", "linked records of a contact"] },
  { ids: ["associations__delete-relation", "associations-v3__delete-relation"], say: ["take a link between two records away", "unlink two records"] },
  { ids: ["associations__create-association", "associations-v3__create-association"], say: ["label for the link between two kinds of record", "one contact in several companies with a label"] },
  { ids: ["objects__create-note", "objects-v3__create-note"], say: ["create a note at a record", "note on a contact, a deal or a custom object record"] },
  { ids: ["objects__update-note-relations", "objects-v3__update-note-relations"], say: ["link a note to more records"] },
  { ids: ["objects__update-custom-object", "objects-v3__update-custom-object"], say: ["change the names, the text and the search fields of a kind of object", "rename a custom object"] },
  { ids: ["objects__get-object-by-location-id", "objects-v3__get-object-by-location-id"], say: ["list the kinds of objects of an account"] },
  { ids: ["objects__create-custom-object-schema", "objects-v3__create-custom-object-schema"], say: ["create a kind of object with its first field"] },
  { ids: ["objects__get-object-schema-by-key", "objects-v3__get-object-schema-by-key"], say: ["read a kind of object with its fields"] },
  { ids: ["custom-fields__create-custom-field", "custom-fields-v3__create-custom-field"], say: ["create the fields of a kind of object, in a folder"] },
  { ids: ["custom-fields__update-custom-field", "custom-fields-v3__update-custom-field"], say: ["change a field of a kind of object", "add a choice to a field of a kind of object"] },
  // ── chat widget: every setting of the widget goes through these two
  {
    ids: ["chat-widget__update-chat-widget", "chat-widget-v3__updateChatWidget", "chat-widget__patch-chat-widget", "chat-widget-v3__patchChatWidget"],
    say: ["save the settings of the chat widget", "theme colours and typography", "placement, position and size of the widget", "agency branding and support contact", "legal notice, compliance and consent checkbox",
      "contact form of the chat", "redirect after the chat (call-to-action)", "notification sound, voice notes and attachments in live chat", "deferred loading: load the widget on interaction", "SMS or email chat", "voice AI widget: avatar or visualiser",
      "title, intro and welcome text of the chat window", "language of the widget", "which widget is the first one (default) of the account", "one widget with several channels (all in one)"],
  },
  // ── conversations
  { ids: ["conversations__send-a-new-message", "conversations-v3__send-a-new-message"], say: ["attach files to a message", "send a file or a recorded voice note by its address"] },
  { ids: ["conversations__get-email-by-id", "conversations-v3__get-email-by-id"], say: ["read one e-mail in full", "delivery status of an e-mail"] },
  { ids: ["conversations__get-messages", "conversations-v3__get-messages"], say: ["messages of a chat with their attachments"] },
  // ── contacts, companies, team
  { ids: ["contacts__get-contact", "contacts-v3__get-contact"], say: ["read one contact's record", "see if DND or an opt-out blocks a channel for a contact"] },
  { ids: ["businesses__get-business", "businesses-v3__get-business"], say: ["read one business or company record"] },
  { ids: ["businesses__create-business", "businesses-v3__create-business"], say: ["create a business (company) record"] },
  { ids: ["users__create-user", "users-v3__create-user"], say: ["add a team member", "new staff login"] },
  { ids: ["locations__get-location", "locations-v3__get-location"], say: ["read the business profile of the sub-account"] },
  // ── media library
  { ids: ["medias__bulk-update-media-objects", "medias-v3__bulk-update-media-objects"], say: ["rename several files or folders at once"] },
  { ids: ["medias__bulk-delete-media-objects", "medias-v3__bulk-delete-media-objects"], say: ["delete several files at once", "move files to the bin (trash) of the media library"] },
  // ── money and store
  { ids: ["invoices__create-invoice-schedule", "invoices-v3__create-invoice-schedule"], say: ["create a recurring invoice with its frequency and end rule"] },
  { ids: ["invoices__create-invoice-from-estimate", "invoices-v3__create-invoice-from-estimate"], say: ["turn an estimate into an invoice"] },
  { ids: ["store__get-store-settings", "store-v3__get-store-settings"], say: ["read the store settings and the shipping origin"] },
  { ids: ["wallet-v3__get-top-usage-products"], say: ["which HighLevel services cost the most from the wallet", "what uses up the wallet"] },
  // ── deals
  { ids: ["opportunities__search-opportunities-advanced", "opportunities-v3__search-opportunities-advanced"], say: ["list view of the deals of all pipelines", "deals of a board by stage"] },
  { ids: ["opportunities__get-opportunity", "opportunities-v3__get-opportunity"], say: ["read one deal"] },
  // ── the rest
  { ids: ["affiliate-manager__get-affiliate", "affiliate-manager-v3__get-affiliate"], say: ["read one partner"] },
  { ids: ["affiliate-manager__update-customer-state", "affiliate-manager-v3__update-customer-state"], say: ["hold a lead of a partner back and let it free"] },
  { ids: ["emails__get-campaign-stats"], say: ["numbers of an email campaign: sent, opened, clicked, bounced"] },
  { ids: ["events-management-v3__create-schedule-session"], say: ["a part of the programme only for some tickets"] },
  { ids: ["agent-studio-v3__start-managed-agent-build"], say: ["create an agent from a description in words", "let the AI build a managed agent"] },
  { ids: ["social-media-posting__get-account", "social-planner-v3__get-account"], say: ["which social accounts are connected"] },
];
