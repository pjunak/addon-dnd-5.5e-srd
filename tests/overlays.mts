import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { RuleRecord } from "../src/records.ts";
import type { ContentRecord } from "../src/sdk.ts";
import {
  compiledBrowse,
  compiledContentRepository,
  compiledReferences,
  compiledOverlays,
} from "./compiled-modules.ts";
import { parseJsonFixture } from "./fixture-types.ts";

const { ContentRepository } = compiledContentRepository;
const { baseRecord, localizeRecords, overlayChain, parseOverlay, parseOverlayKey } =
  compiledOverlays;
const { resolveWiki } = compiledReferences;
const { emptySelection, selectedRecords } = compiledBrowse;

// A tiny fixture; real translations ship separately.
const czech = {
  id: "cs",
  kind: "i18n",
  name: "Čeština",
  entries: {
    "spell:shield.name": "Štít",
    "spell:shield.text": "Ochrana.",
    "armor:shield.name": "Pavéza",
    "rule:a.b.text": "Tečky.",
    "spell:missing.name": "Nikde",
  },
};
const czechia = {
  id: "cs-CZ",
  kind: "i18n",
  name: "Čeština (Česko)",
  entries: { "spell:shield.text": "Ochrana v Česku." },
};
const english: RuleRecord[] = [
  { kind: "spell", id: "shield", name: "Shield", book: "phb", level: 1, text: "Protection." },
  { kind: "armor", id: "shield", name: "Shield", book: "phb", acBonus: 2, text: "A shield." },
  { kind: "spell", id: "fireball", name: "Fireball", book: "phb", text: "Fire." },
  { kind: "rule", id: "a.b", name: "Dotted", book: "phb", text: "Dots." },
];
const envelope = (value: Record<string, unknown>): ContentRecord<RuleRecord> => ({
  kind: String(value["kind"]),
  id: String(value["id"]),
  value: value as unknown as RuleRecord,
});
function repositoryOf(values: readonly Record<string, unknown>[]) {
  const kinds: Record<string, number> = {};
  for (const value of values)
    kinds[String(value["kind"])] = (kinds[String(value["kind"])] ?? 0) + 1;
  return new ContentRepository({
    signal: new AbortController().signal,
    own: {
      addonId: "own",
      describe: async () => ({
        id: "rules",
        revision: "r1",
        schemaSha256: "a".repeat(64),
        recordCount: values.length,
        kinds,
      }),
      query: async () => ({ revision: "r1", records: values.map(envelope) }),
    },
  });
}

void test("overlay keys are kind-qualified and the field follows the last dot", () => {
  assert.deepEqual(parseOverlayKey("spell:shield.name"), {
    kind: "spell",
    id: "shield",
    field: "name",
  });
  assert.deepEqual(parseOverlayKey("rule:a.b.text"), { kind: "rule", id: "a.b", field: "text" });
  for (const key of [
    "shield.name",
    "spell:shield",
    "spell:shield.cost",
    "spell:.name",
    ":shield.name",
    "Spell:shield.name",
    "i18n:cs.name",
    "spell:sh ield.name",
  ])
    assert.equal(parseOverlayKey(key), undefined, key);
});

void test("the record schema accepts exactly the keys the loader accepts", () => {
  const schema = parseJsonFixture(
    readFileSync(new URL("../contracts/rule-record.schema.json", import.meta.url), "utf8"),
  );
  const keys = new RegExp(schema.$defs.i18n.properties.entries.propertyNames.pattern, "u");
  const locale = new RegExp(schema.$defs.i18n.properties.id.pattern, "u");
  for (const key of [
    "spell:shield.name",
    "rule:a.b.text",
    "magic-item:bag-of-holding.text",
    "feat:alert.excerpt",
  ])
    assert.ok(keys.test(key) && parseOverlayKey(key), key);
  for (const key of ["shield.name", "spell:shield.cost", "Spell:shield.name", "spell:.name"])
    assert.ok(!keys.test(key) && !parseOverlayKey(key), key);
  for (const tag of ["cs", "pt-BR", "zh-Hant-TW", "cs.spells"]) assert.ok(locale.test(tag), tag);
  for (const tag of ["CS", "c", "cs_CZ", "cs-", "cs.", "cs.a.b"]) assert.ok(!locale.test(tag), tag);
  assert.ok(
    schema.allOf.some(
      (rule: { if?: { properties?: { kind?: { const?: string } } } }) =>
        rule.if?.properties?.kind?.const === "i18n",
    ),
  );
});

void test("a malformed overlay is rejected with its first problem", () => {
  const bad: [unknown, RegExp][] = [
    [{ ...czech, kind: "spell" }, /i18n record/u],
    [{ ...czech, id: "Czech" }, /language tag/u],
    [{ ...czech, name: " " }, /needs a name/u],
    [{ ...czech, entries: [] }, /entries object/u],
    [{ ...czech, entries: { "shield.name": "Štít" } }, /invalid key/u],
    [{ ...czech, entries: { "spell:shield.cost": "1" } }, /invalid key/u],
    [{ ...czech, entries: { "spell:shield.name": "" } }, /empty value/u],
    [{ ...czech, entries: { "spell:shield.name": 7 } }, /empty value/u],
  ];
  for (const [value, message] of bad) assert.throws(() => parseOverlay(value), message);
  assert.equal(parseOverlay(czech).entries.get("armor:shield.name"), "Pavéza");
});

void test("translations apply per kind and fall back field by field to English", () => {
  const overlays = new Map([czech, czechia].map((o) => [o.id, parseOverlay(o)]));
  const exact = localizeRecords(english, overlayChain("cs-CZ", overlays));
  const [spell, armor, fireball, dotted] = exact;
  assert.equal(spell!.name, "Štít", "the base language fills what the exact one lacks");
  assert.equal(spell!.text, "Ochrana v Česku.", "the exact language wins");
  assert.equal(armor!.name, "Pavéza", "armor:shield is not spell:shield");
  assert.equal(armor!.text, "A shield.", "an untranslated field stays English");
  assert.equal(armor!["acBonus"], 2, "mechanics never change");
  assert.equal(fireball, english[2], "an untouched record keeps its identity");
  assert.equal(dotted!.text, "Tečky.");
  assert.equal(baseRecord(spell!), english[0]);
  assert.ok(Object.isFrozen(spell));
  assert.deepEqual(
    overlayChain("cs", overlays).map((o: { locale: string }) => o.locale),
    ["cs"],
  );
  assert.equal(localizeRecords(english, overlayChain("de", overlays)), english);
  assert.equal(localizeRecords(english, overlayChain("en", overlays)), english);
});

void test("a language split into parts reads as one translation", async () => {
  const repository = repositoryOf([
    ...english,
    { ...czech, id: "cs.spells", entries: { "spell:shield.name": "Štít" } },
    { ...czech, id: "cs.armor", entries: { "armor:shield.name": "Pavéza" } },
  ]);
  await repository.load();
  const cs = repository.localized("cs");
  assert.deepEqual([...repository.overlays.keys()], ["cs"]);
  assert.equal(cs.get("spell", "shield")?.name, "Štít");
  assert.equal(cs.get("armor", "shield")?.name, "Pavéza");
});

void test("repository keeps overlays out of browse records and serves each language", async () => {
  const repository = repositoryOf([...english, czech]);
  await repository.load();
  assert.deepEqual(repository.state, { status: "ready", revision: "r1", count: 4 });
  assert.ok(repository.records.every((r: RuleRecord) => r.kind !== "i18n"));
  assert.deepEqual(repository.kinds(), ["armor", "rule", "spell"]);
  assert.deepEqual([...repository.overlays.keys()], ["cs"]);

  const cs = repository.localized("cs");
  assert.equal(repository.localized("cs"), cs, "one stable view per language");
  assert.equal(cs.get("spell", "shield")?.name, "Štít");
  assert.equal(cs.get("armor", "shield")?.name, "Pavéza");
  assert.equal(cs.get("spell", "fireball")?.name, "Fireball");
  assert.equal(cs.get("spell", "missing"), undefined, "entries for absent records are ignored");
  assert.equal(repository.get("spell", "shield")?.name, "Shield", "English stays the base");
  assert.equal(repository.localized("en").records, repository.records);

  // English links and searches keep working in a translated view.
  assert.equal(resolveWiki(cs.records, "Shield", "spell")?.name, "Štít");
  assert.equal(resolveWiki(cs.records, "Štít", "spell")?.id, "shield");
  assert.equal(resolveWiki(cs.records, "Shield"), undefined, "still ambiguous across kinds");
  const found = (search: string): string[] =>
    selectedRecords(cs.records, { ...emptySelection("spell"), search }).map(
      (r: RuleRecord) => r.id,
    );
  assert.deepEqual(found("štít"), ["shield"]);
  assert.deepEqual(found("shield"), ["shield"]);

  repository.dispose();
  assert.equal(repository.overlays.size, 0);
});

void test("repository leaves out a bad overlay and still loads English", async () => {
  const repository = repositoryOf([
    ...english,
    { ...czech, entries: { "spell:shield.cost": "1 GP" } },
  ]);
  await repository.load();
  assert.equal(repository.state.status, "ready");
  assert.equal(repository.overlays.size, 0);
  assert.equal(repository.localized("cs").get("spell", "shield")?.name, "Shield");
});
