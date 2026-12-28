import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import type { ContentRepository, RepositoryState } from "../src/content-repository.ts";
import type { RuleRecord } from "../src/records.ts";
import { catalogI18n } from "./catalog-i18n.ts";
import { compiledI18n, compiledReferences } from "./compiled-modules.ts";
import { parseJsonFixture, type UncheckedJsonObject } from "./fixture-types.ts";

const { provideReferences, resolveWiki } = compiledReferences;

const records = [
  { kind: "spell", id: "shield", name: "Shield", book: "phb", text: "A defensive spell." },
  { kind: "armor", id: "shield", name: "Shield", book: "phb" },
  {
    kind: "spell",
    id: "fireball",
    name: "Fireball",
    book: "phb",
    level: 3,
    school: "Evocation",
    castingTime: "Action",
    text: "Fire damage.",
  },
] satisfies RuleRecord[];
type Repository = Pick<ContentRepository, "load" | "records" | "state" | "localized">;
const language = () => ({ locale: "en", t: compiledI18n.translator(catalogI18n("en")) });
const provide = (repository: Repository, raw: unknown, signal: AbortSignal) =>
  provideReferences(repository, raw, signal, language);
const localized = () => ({
  records,
  get: (kind: string, id: string) => records.find((r) => r.kind === kind && r.id === id),
});

interface ResolveResult {
  readonly matches: readonly {
    readonly index: number;
    readonly target: { readonly query: unknown };
  }[];
}

interface SearchResult {
  readonly matches: readonly { readonly label: string; readonly hint?: string }[];
}
void test("wiki kinds preserve typed IDs and leave ambiguous names unresolved", () => {
  assert.equal(resolveWiki(records, "Shield"), undefined);
  assert.equal(resolveWiki(records, "SHÍELD", "spell"), records[0]);
  assert.equal(resolveWiki(records, "my ward", "spell:shield"), records[0]);
  assert.equal(resolveWiki(records, "Shield", "armor:shield"), records[1]);
  assert.equal(resolveWiki(records, "Shield", "spell:"), undefined);
  assert.equal(resolveWiki(records, "Shield", "character"), undefined);
  // Typed straight apostrophes find the books' typographic ones.
  const tools = { kind: "tool", id: "thieves-tools", name: "Thieves’ Tools", book: "phb" };
  assert.equal(resolveWiki([tools], "Thieves' Tools", "tool"), tools);
});
void test("provider loads only for wiki/search, returns ordered references, and honors cancellation", async () => {
  let loads = 0;
  let state: RepositoryState = { status: "ready", revision: "test", count: records.length };
  const repository = {
      records,
      get state(): RepositoryState {
        return state;
      },
      load: async () => {
        loads++;
      },
      localized,
    } satisfies Repository,
    signal = new AbortController().signal;
  const request = (references: readonly Record<string, string>[]) => ({
    contractVersion: "wiki-links.v1",
    operation: "resolve",
    references,
  });
  await provide(repository, request([]), signal);
  assert.equal(loads, 0);
  await assert.rejects(
    provide(repository, request([{ path: "#/compendium" }]), signal),
    /Invalid reference/,
  );
  const result = (await provide(
    repository,
    request([
      { label: "Shield", hint: "" },
      { label: "Shield", hint: "spell" },
      { label: "custom", hint: "armor:shield" },
    ]),
    signal,
  )) as ResolveResult;
  assert.deepEqual(
    result.matches.map((match: { index: number; target: { query: unknown } }) => [
      match.index,
      match.target.query,
    ]),
    [
      [
        1,
        [
          ["kind", "spell"],
          ["id", "shield"],
        ],
      ],
      [
        2,
        [
          ["kind", "armor"],
          ["id", "shield"],
        ],
      ],
    ],
  );
  const search = (await provide(
    repository,
    { contractVersion: "wiki-links.v1", operation: "search", query: "shield", limit: 20 },
    signal,
  )) as SearchResult;
  assert.equal(search.matches.length, 2);
  assert.ok(search.matches.every((match: { label: string }) => match.label === "Shield"));
  assert.deepEqual(
    new Set(search.matches.map((match) => match.hint)),
    new Set(["armor:shield", "spell:shield"]),
  );
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    provide(repository, request([{ label: "Fireball", hint: "" }]), aborted.signal),
    { name: "AbortError" },
  );
  await assert.rejects(
    provide(
      repository,
      { contractVersion: "wiki-links.v1", operation: "search", query: "shield", limit: 9999 },
      signal,
    ),
  );
  state = { status: "failed", message: "test failure" };
  await assert.rejects(
    provide(repository, request([{ label: "Fireball", hint: "spell" }]), signal),
    /unavailable/,
  );
  await assert.rejects(
    provide(
      repository,
      { contractVersion: "wiki-links.v1", operation: "search", query: "shield", limit: 20 },
      signal,
    ),
    /unavailable/,
  );
});
void test("resolve descriptions are one line of plain text", async () => {
  const pen = {
    kind: "gear",
    id: "ink-pen",
    name: "Ink Pen",
    book: "phb",
    text: "Using [[Ink|gear]], an Ink Pen writes.\n\n##### Pens\n\n| Pen | Cost |\n| --- | --- |\n| [[Quill\\|gear]] | 1 CP |\n\n***Note.*** Keep it dry.",
  } satisfies RuleRecord;
  const repository = {
    records: [pen],
    state: { status: "ready", revision: "test", count: 1 },
    load: async () => {},
    localized: () => ({ records: [pen], get: () => pen }),
  } satisfies Repository;
  const result = (await provide(
    repository,
    {
      contractVersion: "wiki-links.v1",
      operation: "resolve",
      references: [{ label: "Ink Pen", hint: "gear" }],
    },
    new AbortController().signal,
  )) as { matches: readonly { description: string }[] };
  assert.equal(result.matches[0]?.description, "Using Ink, an Ink Pen writes. Note. Keep it dry.");
});
void test("manifest declares the complete supported wiki kinds", async () => {
  const manifest = parseJsonFixture(
    await readFile(new URL("../addon.json", import.meta.url), "utf8"),
  );
  const declaration = manifest.contributions.find(
    (item: UncheckedJsonObject) => item.surface === "wiki-kind",
  );
  for (const record of records) assert.ok(declaration.config.kinds.includes(record.kind));
  // Search hints are rejected by the host unless their kind is declared.
  assert.deepEqual(declaration.config.kinds, compiledReferences.wikiKinds);
  assert.equal(declaration.config.search, true);
  assert.equal(declaration.config.preview, true);
});
void test("preview answers with the resolved record's card, or without one", async () => {
  const repository = {
      records,
      state: { status: "ready", revision: "test", count: records.length },
      load: async () => {},
      localized,
    } satisfies Repository,
    signal = new AbortController().signal;
  const preview = (label: string, hint: string) =>
    provide(
      repository,
      { contractVersion: "wiki-links.v1", operation: "preview", reference: { label, hint } },
      signal,
    ) as Promise<{ contractVersion: string; preview?: Record<string, unknown> }>;
  const card = (await preview("Fireball", "spell")).preview;
  assert.equal(card?.title, "Fireball");
  assert.equal(card?.kind, "Spell");
  assert.equal(card?.subtitle, "Level 3 · Evocation");
  assert.deepEqual(card?.tiles, [{ label: "Casting Time", value: "Action" }]);
  assert.equal(card?.body, "Fire damage.");
  // Ambiguous or unknown references have no card.
  assert.deepEqual(await preview("Shield", ""), { contractVersion: "wiki-links.v1" });
  assert.deepEqual(await preview("Nothing", "spell"), { contractVersion: "wiki-links.v1" });
  await assert.rejects(
    provide(
      repository,
      { contractVersion: "wiki-links.v1", operation: "preview", reference: { label: 1 } },
      signal,
    ),
    /Invalid reference/,
  );
});

void test("a source that answers its own links keeps them", async () => {
  const own = [
    { kind: "book", id: "homebrew", name: "Homebrew", ownLinks: ["magic-item"] },
    { kind: "magic-item", id: "hb.lamp", name: "Odd Lamp", book: "homebrew" },
    { kind: "spell", id: "hb.glint", name: "Glint", book: "homebrew" },
  ] satisfies RuleRecord[];
  const repository: Repository = {
    records: own,
    load: async () => {},
    state: { status: "ready", revision: "test", count: own.length },
    localized: () => ({ records: own, get: () => undefined }),
  };
  const { matches } = (await provide(
    repository,
    {
      contractVersion: "wiki-links.v1",
      operation: "resolve",
      references: [
        { label: "Odd Lamp", hint: "magic-item:hb.lamp" },
        { label: "Glint", hint: "" },
      ],
    },
    new AbortController().signal,
  )) as ResolveResult;
  assert.deepEqual(
    matches.map((match) => match.index),
    [1],
  );
});
