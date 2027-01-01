import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import type { RuleRecord } from "../src/records.ts";
import type { LibraryNode } from "../src/tree.ts";
import {
  compiledBrowse,
  compiledDetails,
  compiledI18n,
  compiledMarkdown,
  compiledTree,
} from "./compiled-modules.ts";
import { catalogI18n, catalogMessages, readCatalog } from "./catalog-i18n.ts";
import { parseJsonFixture } from "./fixture-types.ts";

const {
  costToCopper,
  emptySelection,
  matchesFilters,
  parseSelection,
  selectedRecords,
  selectionHref,
  valuesFor,
} = compiledBrowse;
const { featureSections, metadataValue } = compiledDetails;
const { translator } = compiledI18n;
const { resolveWiki, safeLink } = compiledMarkdown;
const { libraryTree } = compiledTree;
const records: RuleRecord[] = [
  {
    kind: "spell",
    id: "shield",
    name: "Shield",
    book: "phb",
    availableIn: ["hb"],
    level: 1,
    school: "Abjuration",
    classes: ["wizard"],
    ritual: false,
    text: "Protection.",
  },
  {
    kind: "spell",
    id: "ward",
    name: "Ward",
    book: "phb",
    level: 2,
    school: "Abjuration",
    classes: ["wizard"],
    ritual: true,
    effect: { description: "Shield against psychic damage" },
  },
  { kind: "armor", id: "shield", name: "Shield", book: "phb", cost: "10 GP" },
  { kind: "book", id: "phb", name: "Player’s Handbook" },
  { kind: "book", id: "hb", name: "House Rules" },
];
void test("a creature's stat blocks sit together in the tree, weakest first", () => {
  const monster = (id: string, name: string, crValue: number, group?: string): RuleRecord => ({
    kind: "monster",
    id,
    name,
    crValue,
    creatureType: "Fey",
    ...(group ? { group } : {}),
  });
  const pool = [
    monster("imp", "Imp", 1),
    monster("boss", "Chief Boggart", 1, "Boggarts"),
    monster("scout", "Boggart Scout", 0.25, "Boggarts"),
    monster("lone", "Lone Sprite", 0, "Sprites"),
  ];
  const bestiary = libraryTree(pool, translator(catalogI18n("en")), "domains").find(
    (node) => node.id === "domain:bestiary",
  )!;
  assert.deepEqual(
    bestiary.children![0]!.children![0]!.children!.map((node) => [
      node.label,
      node.children?.map((child) => child.label),
    ]),
    [
      ["Boggarts", ["Boggart Scout", "Chief Boggart"]],
      ["Imp", undefined],
      ["Lone Sprite", undefined],
    ],
  );
});
void test("each feature is listed once: under the class or subclass that grants it, or with the others", () => {
  const feature = (id: string, fields: Partial<RuleRecord>): RuleRecord => ({
    kind: "feature",
    id,
    name: id,
    ...fields,
  });
  const pool: RuleRecord[] = [
    { kind: "class", id: "warden", name: "Warden" },
    { kind: "subclass", id: "stone", name: "Stone", classId: "warden" },
    feature("guard", { classId: "warden", level: 1 }),
    feature("stoneskin", { classId: "warden", subclassId: "stone", level: 3 }),
    // Options to choose, and features whose class or subclass is not here.
    feature("quake", { classId: "warden", subclassId: "stone", level: 3, category: "tremor" }),
    feature("lost", { classId: "warden", subclassId: "missing", level: 3 }),
    feature("foreign", { classId: "missing", subclassId: "stone", level: 3 }),
    feature("unplaced", { classId: "warden" }),
  ];
  const listed = (node: LibraryNode): readonly string[] => [
    ...(node.kind === "feature" && node.recordId ? [node.recordId] : []),
    ...(node.children ?? []).flatMap(listed),
  ];
  const trees = libraryTree(pool, translator(catalogI18n("en")), "domains");
  const under = (kind: string) =>
    trees.flatMap((domain) =>
      (domain.children ?? []).filter((node) => node.id.endsWith(`:${kind}`)).flatMap(listed),
    );
  assert.deepEqual(under("class").toSorted(), ["guard", "stoneskin"]);
  assert.deepEqual(under("feature").toSorted(), ["foreign", "lost", "quake", "unplaced"]);
});
void test("deep search intersects all terms and sorts exact names before prose hits", () => {
  assert.deepEqual(
    selectedRecords(records, { ...emptySelection("spell"), search: "shield" }).map(
      (r: RuleRecord) => r.id,
    ),
    ["shield", "ward"],
  );
  assert.deepEqual(
    selectedRecords(records, { ...emptySelection(), search: "psychic ward" }).map(
      (r: RuleRecord) => r.id,
    ),
    ["ward"],
  );
  assert.deepEqual(
    selectedRecords(records, {
      ...emptySelection("spell"),
      filters: { classes: "wizard", ritual: "yes", level: "2" },
    }).map((r: RuleRecord) => r.id),
    ["ward"],
  );
});
void test("source facets include real reprints without duplicate identities or changing provenance", () => {
  assert.deepEqual(
    selectedRecords(records, { ...emptySelection(), filters: { book: "hb" } }).map(
      (r: RuleRecord) => r.id,
    ),
    ["shield"],
  );
  assert.deepEqual(valuesFor(records[0], "book"), ["phb", "hb"]);
  assert.equal(records[0].book, "phb");
  assert.equal(matchesFilters(records[0], { book: "hb", ritual: "yes" }, "ritual"), true);
  const extra = libraryTree(records, translator(catalogI18n("en")), "sources").find(
    (node) => node.recordId === "hb",
  );
  assert.ok(extra);
  assert.equal(extra.count, 1);
});
void test("durable typed routes round-trip filters and keep colliding record IDs distinct", () => {
  const selection = {
    ...emptySelection("spell"),
    id: "shield",
    search: "magic & fire",
    filters: { book: "hb", level: "1", ritual: "no" },
    sort: "name",
  };
  const href = selectionHref("/addons/dnd-5-5e-srd/compendium", selection);
  assert.deepEqual(parseSelection([...new URLSearchParams(href.split("?")[1])]), selection);
  assert.equal(
    parseSelection([
      ["kind", "spell"],
      ["kind", "armor"],
    ]).kind,
    "spell",
  );
  assert.equal(parseSelection([["kind", "invalid"]]).kind, "invalid");
  assert.equal(parseSelection([["kind", "armor"]], true).kind, "monster");
  assert.equal(
    (
      parseSelection([
        ["kind", "spell"],
        ["secret", "value"],
      ]).filters as Record<string, string>
    )["secret"],
    undefined,
  );
});
void test("cost facets preserve currency units and boundary values", () => {
  assert.equal(costToCopper("1,500 GP"), 150000);
  assert.equal(costToCopper("2 EP"), 100);
  assert.equal(costToCopper("Varies"), undefined);
  assert.deepEqual(
    ["9 CP", "1 GP", "10 GP", "100 GP"].map(
      (cost) => valuesFor({ ...records[2], cost }, "cost")[0],
    ),
    ["t1", "t2", "t3", "t4"],
  );
});
void test("class reading composes owned and generic features in level order", () => {
  const wizard = {
    kind: "class",
    id: "wizard",
    name: "Wizard",
    text: "# Wizard\n\nIntroduction.\n\n### Level 4: Ability Score Improvement\n\nChoose a feat.\n\n## Progression\n\nTable.",
  };
  const result = featureSections(wizard, [
    {
      kind: "feature",
      id: "arcane",
      name: "Arcane Recovery",
      classId: "wizard",
      level: 1,
      text: "Recover slots.",
    },
    { kind: "feature", id: "pool", name: "Pool option", classId: "wizard", category: "invocation" },
    {
      kind: "feature",
      id: "subclass",
      name: "Subclass feature",
      classId: "wizard",
      subclassId: "evoker",
    },
  ]);
  assert.deepEqual(
    result.features.map((f: { level: number; id: string }) => [f.level, f.id]),
    [
      [1, "arcane"],
      [4, "ability-score-improvement"],
    ],
  );
  assert.match(result.body, /Introduction/);
  assert.match(result.body, /## Progression/);
  assert.doesNotMatch(result.body, /Choose a feat/);
});
void test("Markdown links stay on safe targets and never guess ambiguous wiki names", () => {
  assert.equal(
    safeLink("/addons/dnd-5-5e-srd/compendium?kind=spell&id=shield"),
    "/addons/dnd-5-5e-srd/compendium?kind=spell&id=shield",
  );
  assert.equal(safeLink("https://example.test/rules"), "https://example.test/rules");
  assert.equal(safeLink("javascript:alert(1)"), undefined);
  assert.equal(safeLink("#/compendium/spell:shield"), undefined);
  assert.equal(safeLink("//elsewhere.test/addons/x"), undefined);
  assert.equal(resolveWiki(records, "Shield"), undefined);
  assert.equal(resolveWiki(records, "Shield", "spell"), records[0]);
});
void test("reference facts retain armor dexterity rules, damage types and prerequisites", async () => {
  const load = async (path: string): Promise<RuleRecord> =>
    parseJsonFixture(
      await readFile(new URL(`../data/srd/${path}.json`, import.meta.url), "utf8"),
    ) as RuleRecord;
  const t = translator(catalogI18n("en"));
  assert.equal(metadataValue(await load("armor/shield"), "baseAC", t), "+2");
  assert.equal(metadataValue(await load("armor/leather-armor"), "baseAC", t), "11 + Dex");
  assert.equal(metadataValue(await load("armor/chain-mail"), "baseAC", t), "16");
  assert.equal(
    metadataValue(await load("armor/chain-mail"), "stealthDisadvantage", t),
    "Disadvantage",
  );
  assert.match(
    metadataValue(await load("weapons/longsword"), "damage", t),
    /1d8.*[Ss]lashing.*1d10/u,
  );
  assert.match(metadataValue(await load("feats/grappler"), "prerequisites", t), /4/u);
  assert.equal(
    metadataValue(await load("classes/wizard"), "spellcasting", t),
    "INT · full caster · Ritual",
  );
  // Facts the rules text no longer restates.
  assert.equal(
    metadataValue(await load("weapons/longbow"), "properties", t),
    "Ammunition (150/600 ft.; Arrow), Heavy, Two-Handed",
  );
  assert.equal(
    metadataValue(await load("weapons/javelin"), "properties", t),
    "Thrown (30/120 ft.)",
  );
  assert.equal(metadataValue(await load("weapons/longbow"), "range", t), "Ranged");
  const elf = await load("species/elf");
  assert.equal(metadataValue(elf, "creatureType", t), "Humanoid");
  assert.equal(metadataValue(elf, "speeds", t), "30 ft.");
  assert.equal(metadataValue(elf, "senses", t), "Darkvision 60 ft.");
});
void test("Czech interface translates controls and falls back without altering authored rules", () => {
  const t = translator(catalogI18n("cs"));
  assert.equal(t("filter.resultsFor", { n: 3 }), "3 výsledky");
  assert.equal(t("filter.resultsFor", { n: 5 }), "5 výsledků");
  assert.equal(t("filter.book"), "Příručka");
  assert.equal(t("costTier.t4"), "100 zl a více");
});
void test("the Czech catalog translates every English text in the same section", () => {
  const english = readCatalog("en"),
    czech = readCatalog("cs");
  const czechMessages = catalogMessages(czech);
  for (const [section, messages] of Object.entries(english.sections))
    for (const key of Object.keys(messages)) {
      assert.ok(czechMessages.has(key), `missing Czech text: ${key}`);
      assert.ok(Object.hasOwn(czech.sections[section] ?? {}, key), `${key} is not in ${section}`);
    }
  assert.equal(
    czechMessages.size - Object.keys(czech.sections["manifest"] ?? {}).length,
    catalogMessages(english).size,
  );
});
