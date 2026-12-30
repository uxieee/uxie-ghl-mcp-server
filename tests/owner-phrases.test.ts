import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ACTION_TIPS, getSearchBoosts } from "../src/action-tips.js";
import { applyCatalogOverrides } from "../src/catalog-overrides.js";
import { OWNER_PHRASES } from "../src/owner-phrases.js";
import { buildSearchIndex, searchActions } from "../src/search.js";
import type { Catalog } from "../src/types.js";

const catalog = JSON.parse(readFileSync(new URL("../data/catalog.json", import.meta.url), "utf8")) as Catalog;
applyCatalogOverrides(catalog);
const index = buildSearchIndex(catalog.actions, getSearchBoosts(ACTION_TIPS));
const top = (q: string, n = 10) => searchActions(index, catalog.actions, q, n).map((a) => a.id);

test("every command with a phrase stands in the catalogue, once, and no phrase says the same twice", () => {
  const ids = new Set(catalog.actions.map((a) => a.id)), seen = OWNER_PHRASES.flatMap((p) => p.ids), said = OWNER_PHRASES.flatMap((p) => p.say);
  for (const id of seen) assert.ok(ids.has(id), id);
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(new Set(said).size, said.length);
});

test("a phrase finds its command under the first ten", () => {
  for (const { ids, say } of OWNER_PHRASES) for (const q of say) assert.ok(top(q).some((id) => ids.includes(id)), `${q}: ${top(q, 4)}`);
});

// Questions in other words than the phrases. They were written before the first run, and no phrase was changed for them.
const OTHER: [string, RegExp][] = [
  ["I need a tracked link that tells me who clicked", /^links(-v3)?__create-link$/],
  ["change where my trigger link goes to", /^links(-v3)?__update-link$/],
  ["show all my trigger links", /^links(-v3)?__get-links$/],
  ["connect a contact with a custom object record", /^associations(-v3)?__create-relation$/],
  ["rename my custom object", /^objects(-v3)?__update-custom-object$/],
  ["change the colours of my chat widget", /^chat-widget(-v3)?__(update|patch)/i],
  ["move the chat bubble to the left side", /^chat-widget(-v3)?__(update|patch)/i],
  ["add a consent checkbox to the website chat", /^chat-widget(-v3)?__(update|patch)/i],
  ["put a new colleague into the account", /^users(-v3)?__create-user$/],
  ["send a pdf to a customer in the chat", /^conversations(-v3)?__send-a-new-message$/],
  ["bill a client every month", /^invoices(-v3)?__create-invoice-schedule$/],
  ["make a bill out of my quote", /^invoices(-v3)?__create-invoice-from-estimate$/],
  ["throw old pictures into the trash", /^medias(-v3)?__(bulk-delete-media-objects|delete-media-content)$/],
  ["how many people opened my newsletter", /^emails(-v3)?__get-campaign-stats/],
  ["what costs me the most in my wallet", /^wallet-v3__get-top-usage-products$/],
];
test("an owner who says it in other words still finds most of them", () => {
  const miss = OTHER.filter(([q, want]) => !top(q).some((id) => want.test(id))).map(([q]) => q);
  // Measured on 30 December 2026: 11 of the 15 are found (9 without the phrases). A floor, and no goal: do not write a phrase for one of these.
  assert.ok(miss.length <= 4, miss.join(" | "));
});

// What was found before the phrases came stays found.
const BEFORE: [string, RegExp][] = [
  ["send an SMS", /^conversations(-v3)?__send-a-new-message$/],
  ["book an appointment", /^calendars(-v3)?__create-appointment$/],
  ["create a contact", /^contacts(-v3)?__create-contact$/],
  ["create an invoice", /^invoices(-v3)?__create-invoice$/],
  ["list pipelines", /^opportunities(-v3)?__get-pipelines$/],
  ["create a custom value", /^locations(-v3)?__create-custom-value/],
  ["publish a social post", /^social-(media-posting|planner-v3)__create-post$/],
  ["create a chat widget", /^chat-widget(-v3)?__create-?chat-?widget$/i],
];
test("plain questions find what they found before", () => {
  for (const [q, want] of BEFORE) assert.ok(top(q).some((id) => want.test(id)), `${q}: ${top(q, 5)}`);
});
