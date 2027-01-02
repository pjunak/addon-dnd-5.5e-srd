// Data-integrity tests over the REAL data/ tree (no harness, no mocked fetch).
// Run: node --test tests/data-integrity.mts
//
// Guards the invariants that keep class `progression[].features` display/order
// strings synchronized with authoritative per-feature record identity and
// level. Sheets gathers records first and uses a progression string only as a
// label fallback when no matching record exists.
//
// Path-agnostic on purpose: records are discovered by walking data/**/*.json and
// grouping by each record's `kind` field (the same rule the host's content
// loader applies), so directory reorganizations don't touch this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJsonFixture, type UncheckedJsonObject } from "./fixture-types.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const compareText = (left: string, right: string): number => left.localeCompare(right);

/** Every parsed record in the tree, with its repo-relative path. */
function loadAll(): { rec: UncheckedJsonObject; path: string }[] {
  const out: { rec: UncheckedJsonObject; path: string }[] = [];
  (function walk(dir: string): void {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && e.name.endsWith(".json")) {
        let rec: UncheckedJsonObject;
        try {
          rec = parseJsonFixture(readFileSync(full, "utf8"));
        } catch (err) {
          assert.fail(
            `unparseable JSON: ${relative(ROOT, full)} — ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        out.push({ rec, path: relative(ROOT, full) });
      }
    }
  })(ROOT);
  return out;
}

const ALL = loadAll();
const classes = ALL.filter((r) => r.rec.kind === "class").map((r) => r.rec);
// Core class features: owned by a class, not a subclass, not an option-pool
// entry (Metamagic options etc.), not a shared generic slot.
const classFeatures = ALL.map((r) => r.rec).filter(
  (r) =>
    r.kind === "feature" &&
    r.classId &&
    !r.subclassId &&
    !r.category &&
    !r.shared &&
    typeof r.level === "number",
);

const slug = (s: unknown): string =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// Progression strings with no backing record that are LEGITIMATE table labels:
// the shared generic slots, the per-class subclass-choice label, and
// parenthesized upgrade labels ("Indomitable (2 uses)", "Mystic Arcanum
// (Level 7 Spell)") whose base feature record lives at its original level.
const GENERIC = new Set(["ability-score-improvement", "epic-boon", "subclass-feature"]);
const isAllowedLabel = (name: string): boolean =>
  GENERIC.has(slug(name)) || /^[A-Za-z' ]+ Subclass$/.test(name) || /\(.+\)\s*$/.test(name);

void test("data: every record carries an explicit kind (C)", () => {
  const missing = ALL.filter((r) => !r.rec.kind || typeof r.rec.kind !== "string");
  assert.deepEqual(
    missing.map((r) => r.path),
    [],
    'records without a "kind" field silently disappear from wiki-links and browse',
  );
});

void test("data: (kind, id) is unique across the whole tree (D)", () => {
  const seen = new Map();
  const dupes = [];
  for (const { rec, path } of ALL) {
    if (rec.id == null) continue;
    const key = `${rec.kind}:${rec.id}`;
    if (seen.has(key)) dupes.push(`${key} in ${seen.get(key)} AND ${path}`);
    else seen.set(key, path);
  }
  assert.deepEqual(dupes, [], "the host id-index silently keeps only the last duplicate");
});

void test("data: every content record carries a valid book (E: provenance)", () => {
  const books = new Set(ALL.filter((r) => r.rec.kind === "book").map((r) => r.rec.id));
  assert.ok(books.size >= 1, "book records exist under data/books/");
  const bad = ALL.filter((r) => r.rec.kind !== "book" && r.rec.kind !== "i18n")
    .filter((r) => !books.has(r.rec.book))
    .map((r) => `${r.path} (book: ${JSON.stringify(r.rec.book)})`);
  assert.deepEqual(
    bad,
    [],
    "every content record must name its source book (a data/books/<id>.json record)",
  );
});

void test("data: i18n overlays translate name/text of records that exist", () => {
  // SCHEMA.md → i18n. The record schema checks the key grammar at install;
  // this checks that every key names a real record and a field it has.
  const byIdentity = new Map(ALL.map(({ rec }) => [`${rec.kind}:${rec.id}`, rec]));
  const bad: string[] = [];
  for (const { rec, path } of ALL.filter((r) => r.rec.kind === "i18n")) {
    if (!/^[a-z]{2,3}(?:-[A-Za-z0-9]{1,8})*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(String(rec.id)))
      bad.push(`${path}: id is not a language tag`);
    if (!path.startsWith("i18n/")) bad.push(`${path}: overlays live in data/i18n/`);
    const entries: unknown = rec.entries;
    if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
      bad.push(`${path}: entries must be an object`);
      continue;
    }
    for (const [key, value] of Object.entries(entries)) {
      const dot = key.lastIndexOf("."),
        target = byIdentity.get(key.slice(0, dot)),
        field = key.slice(dot + 1);
      if (!target || target.kind === "i18n" || !["name", "text", "lore", "excerpt"].includes(field))
        bad.push(`${path}: ${key} names no record field`);
      else if (typeof target[field] !== "string") bad.push(`${path}: ${key} has no English base`);
      if (typeof value !== "string" || !value.trim()) bad.push(`${path}: ${key} is empty`);
    }
  }
  assert.deepEqual(bad, []);
});

void test("data: a line break inside prose is deliberate", () => {
  // Markdown joins single line breaks, so a new paragraph needs a blank line
  // and a break within one needs two trailing spaces.
  const block = /^\s*(?:[-*+]\s|\d+[.)]\s|[|#>]|```|---)/u;
  const bad: string[] = [];
  const check = (path: string, text: string): void => {
    const lines = text.split("\n");
    let fenced = false;
    for (const [index, line] of lines.entries()) {
      if (line.startsWith("```")) fenced = !fenced;
      const next = lines[index + 1] ?? "";
      if (fenced || !line.trim() || !next.trim() || /^\s*[|#>]/u.test(line) || block.test(next))
        continue;
      if (!line.endsWith("  ")) bad.push(`${path}: ${line.slice(-40)} ⏎ ${next.slice(0, 40)}`);
    }
  };
  for (const { rec, path } of ALL)
    for (const text of [rec.text, rec.lore]) if (typeof text === "string") check(path, text);
  assert.deepEqual(bad, []);
});

void test("data: typed wiki links in table rows escape their pipe", () => {
  // GFM splits table cells on every unescaped "|", so a row must write
  // [[Cone of Cold\|spell]]; the cell then holds the ordinary link.
  const delimiter = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/u;
  const unescaped = /\[\[[^\]\n|]*[^\]\n|\\]\|[^\]\n]+\]\]/u;
  const bad: string[] = [];
  const check = (path: string, text: string): void => {
    const lines = text.split("\n");
    let table = false;
    lines.forEach((line, index) => {
      if (delimiter.test(line) && index > 0 && lines[index - 1]!.includes("|")) {
        if (unescaped.test(lines[index - 1]!)) bad.push(`${path}: ${lines[index - 1]}`);
        table = true;
      } else if (!line.includes("|")) table = false;
      else if (table && unescaped.test(line)) bad.push(`${path}: ${line}`);
    });
  };
  const walk = (path: string, value: unknown): void => {
    if (typeof value === "string") check(path, value);
    else if (value && typeof value === "object")
      for (const item of Object.values(value)) walk(path, item);
  };
  for (const { rec, path } of ALL) walk(path, rec);
  assert.deepEqual(bad, []);
});

void test("data: excerpts are short single-line play facts on sheet-visible kinds", () => {
  // `excerpt` is the character-sheet card summary (SCHEMA.md "Excerpts"):
  // plain text, bounded, never a second prose body.
  const bad = ALL.filter((r) => r.rec.excerpt !== undefined)
    .filter(
      (r) =>
        !["feature", "feat", "subclass"].includes(String(r.rec.kind)) ||
        typeof r.rec.excerpt !== "string" ||
        r.rec.excerpt.trim().length === 0 ||
        r.rec.excerpt.length > 300 ||
        /[\n\r#|*_`]/.test(r.rec.excerpt),
    )
    .map((r) => r.path);
  assert.deepEqual(bad, [], "excerpts stay plain, single-line and at most 300 characters");
});

void test("progression: every class feature record appears at its level (A: completeness)", () => {
  const missing = [];
  for (const f of classFeatures) {
    const cls = classes.find((c) => c.id === f.classId);
    assert.ok(cls, `feature ${f.id} names unknown classId ${f.classId}`);
    const row = (cls.progression || []).find((p: UncheckedJsonObject) => p.level === f.level);
    if (!row || !(row.features || []).includes(f.name)) {
      missing.push(`${f.classId} L${f.level}: "${f.name}" (${f.id}) not in progression`);
    }
  }
  assert.deepEqual(
    missing,
    [],
    "feature records are the canon — the progression table must list each at its level",
  );
});

void test("progression: no feature string sits at the wrong level", () => {
  const wrong = [];
  for (const cls of classes) {
    for (const row of cls.progression || []) {
      for (const name of row.features || []) {
        const matches = classFeatures.filter(
          (f) => f.classId === cls.id && slug(f.name) === slug(name),
        );
        if (matches.length && !matches.some((f) => f.level === row.level)) {
          wrong.push(
            `${cls.id} L${row.level}: "${name}" — record says level ${matches.map((f) => f.level).join("/")}`,
          );
        }
      }
    }
  }
  assert.deepEqual(wrong, [], "a progression string must match a same-class record at ITS level");
});

void test("progression: no unknown feature strings", () => {
  const orphans = [];
  for (const cls of classes) {
    for (const row of cls.progression || []) {
      for (const name of row.features || []) {
        const owned = classFeatures.some(
          (f) => f.classId === cls.id && slug(f.name) === slug(name),
        );
        if (!owned && !isAllowedLabel(name)) {
          orphans.push(`${cls.id} L${row.level}: "${name}" has no ${cls.id} feature record`);
        }
      }
    }
  }
  assert.deepEqual(
    orphans,
    [],
    'catches foreign/stale strings (e.g. monk "Weapon Mastery", playtest names) — either add the record or extend isAllowedLabel consciously',
  );
});

void test("class Expertise grants preserve acquisition levels, counts and restricted skill pools", () => {
  const expected: [string, string, number, number][] = [
    ["rogue-expertise", "rogue", 1, 2],
    ["rogue-expertise-6", "rogue", 6, 2],
    ["bard-expertise", "bard", 2, 2],
    ["bard-expertise-9", "bard", 9, 2],
    ["ranger-deft-explorer", "ranger", 2, 1],
    ["ranger-expertise", "ranger", 9, 2],
    ["wizard-scholar", "wizard", 2, 1],
  ];
  const ids = new Set<string>();
  for (const [id, classId, level, count] of expected) {
    const record = classFeatures.find((feature) => feature.id === id);
    assert.ok(record, id);
    assert.equal(record.classId, classId, id);
    assert.equal(record.level, level, id);
    const choices =
      record.grants?.choices?.filter(
        (choice: UncheckedJsonObject) => choice.type === "expertise",
      ) ?? [];
    assert.equal(choices.length, 1, id + " must grant an explicit Expertise choice");
    const choice = choices[0];
    assert.ok(choice.id && !ids.has(choice.id), id + " needs a stable unique choice ID");
    ids.add(choice.id);
    assert.equal(choice.count, count, id);
    assert.deepEqual(
      choice.from,
      id === "wizard-scholar"
        ? ["arcana", "history", "investigation", "medicine", "nature", "religion"]
        : undefined,
      id,
    );
  }
  const explorer = classFeatures.find((feature) => feature.id === "ranger-deft-explorer");
  assert.ok(explorer);
  const languages = explorer.grants.choices.find(
    (choice: UncheckedJsonObject) => choice.type === "language",
  );
  assert.ok(languages);
  assert.equal(languages.count, 2);
  assert.deepEqual(languages.from, [
    "abyssal",
    "celestial",
    "common",
    "common-sign-language",
    "deep-speech",
    "draconic",
    "druidic",
    "dwarvish",
    "elvish",
    "giant",
    "gnomish",
    "goblin",
    "halfling",
    "infernal",
    "orc",
    "primordial",
    "sylvan",
    "thieves-cant",
    "undercommon",
  ]);
  assert.doesNotMatch(explorer.text, /Advantage|track creatures/);
});

// ── Cross-record references must resolve within the compendium (F) ──
// A dangling id is a broken cross-link, or a choice the Builder cannot offer.
const idsOf = (kind: string): Set<string> =>
  new Set(ALL.filter((r) => r.rec.kind === kind).map((r) => r.rec.id as string));
const SKILL_CHOICES = new Set([
  "skillProficiency",
  "skillExpertise",
  "skillProficiencyOrExpertise",
  "expertise",
]);

/** A record another record names, and where it names it. */
interface Reference {
  readonly kind: string;
  readonly id: string;
  readonly at: string;
}

/**
 * Every record one record names, as `(kind, id)`. Grants use one vocabulary
 * wherever they appear: on the record, on a species lineage and in each
 * choice-package branch. A subclass names its features by local ID within the
 * subclass, so those references use the `subclass-feature` kind with
 * `subclassId/localId`.
 */
function references(record: UncheckedJsonObject): Reference[] {
  const found: Reference[] = [];
  // A non-string ID is kept as JSON, so it fails to resolve instead of vanishing.
  const add = (kind: string, id: unknown, at: string): void => {
    if (id === undefined || id === null) return;
    found.push({ kind, id: typeof id === "string" ? id : JSON.stringify(id), at });
  };
  const each = (kind: string, ids: unknown, at: string): void => {
    for (const id of Array.isArray(ids) ? ids : []) add(kind, id, at);
  };
  const grants = (block: UncheckedJsonObject | undefined, at: string): void => {
    if (!block) return;
    for (const [index, spell] of (block.spells ?? []).entries()) {
      const where = `${at}.spells[${index}]`;
      each("spell", spell.ids, where);
      each("spell", spell.from?.ids, where);
      each("class", spell.from?.class, where);
      add("class", spell.classId, where);
      add("spell", spell.default, where);
    }
    each("spell", block.spellList, `${at}.spellList`);
    each("class", block.spellLists, `${at}.spellLists`);
    for (const choice of block.choices ?? []) {
      const where = `${at}.choices.${choice.id}`;
      const pool: unknown[] = [
        ...(choice.from ?? []),
        ...Object.values(choice.fromByLevel ?? {}).flat(),
      ];
      if (choice.optionKind) each(choice.optionKind, pool, where);
      else if (choice.type === "feat") each("feat", pool, where);
      else if (choice.type === "weaponMastery") each("weapon", pool, where);
      else if (SKILL_CHOICES.has(choice.type)) each("skill", pool, where);
      else if (choice.type === "proficiency")
        each(
          "skill",
          pool.flatMap((value) => /^skill:(.*)$/.exec(String(value))?.[1] ?? []),
          where,
        );
    }
    for (const pkg of block.choicePackages ?? [])
      for (const [option, branch] of Object.entries(pkg.options ?? {}))
        grants(branch as UncheckedJsonObject, `${at}.choicePackages.${pkg.choiceId}.${option}`);
  };
  // The prerequisite vocabulary feats and attunement share; `any`/`all` nest it.
  const prerequisites = (predicate: UncheckedJsonObject | undefined, at: string): void => {
    if (!predicate) return;
    add("feat", predicate.feat, at);
    add("feature", predicate.feature, at);
    each("class", Object.keys(predicate.classes ?? {}), `${at}.classes`);
    for (const key of ["any", "all"])
      for (const [index, inner] of (predicate[key] ?? []).entries())
        prerequisites(inner, `${at}.${key}[${index}]`);
  };
  switch (record.kind) {
    case "class":
      for (const field of ["startingProficiencies", "multiclassProficiencies"])
        each(
          "skill",
          (record[field]?.skills?.from ?? []).filter((id: string) => id !== "any"),
          `${field}.skills`,
        );
      break;
    case "subclass":
      add("class", record.classId, "classId");
      add("class", record.spellcasting?.spellListClassId, "spellcasting.spellListClassId");
      for (const [index, row] of (record.spells ?? []).entries())
        each("spell", row.ids, `spells[${index}]`);
      for (const feature of record.features ?? [])
        add("subclass-feature", `${record.id}/${feature.id}`, "features");
      break;
    case "feature":
      add("class", record.classId, "classId");
      add("subclass", record.subclassId, "subclassId");
      add("feature", record.prerequisite?.feature, "prerequisite");
      break;
    case "spell":
      each("class", record.classes, "classes");
      break;
    case "background":
      add("feat", record.originFeat, "originFeat");
      break;
    case "feat":
      prerequisites(record.prerequisites, "prerequisites");
      break;
    case "magic-item":
      prerequisites(record.attunementPrerequisites, "attunementPrerequisites");
      add("monster", record.companionId, "companionId");
      for (const [index, part] of [
        ...(record.variants ?? []),
        ...(record.byWearer ?? []),
      ].entries()) {
        each("species", part.species, `parts[${index}]`);
        each("species", part.notSpecies, `parts[${index}]`);
        grants(part.grants, `parts[${index}].grants`);
      }
      break;
    case "rule":
      add("rule", record.factionId, "factionId");
      break;
    case "ruleset":
      add("rule", record.constants?.character?.conditionRules, "conditionRules");
      break;
  }
  grants(record.grants, "grants");
  for (const lineage of record.lineages ?? [])
    grants(lineage.grants, `lineages.${lineage.id}.grants`);
  return found;
}

void test("refs: every cross-record reference resolves (F: referential integrity)", () => {
  const known = new Set(ALL.map(({ rec }) => `${rec.kind}:${rec.id}`));
  for (const { rec } of ALL)
    if (rec.kind === "feature" && rec.subclassId)
      known.add(`subclass-feature:${rec.subclassId}/${rec.localId}`);
  const dangling = ALL.flatMap(({ rec, path }) =>
    references(rec)
      .filter((ref) => !known.has(`${ref.kind}:${ref.id}`))
      .map((ref) => `${path} ${ref.at}: ${ref.kind} ${ref.id}`),
  );
  assert.deepEqual(dangling, [], "add the missing record or correct the reference");
});

void test("refs: the walker reads every field that names a record", () => {
  const named = (record: UncheckedJsonObject): string[] =>
    references(record)
      .map((ref) => `${ref.kind}:${ref.id}`)
      .sort(compareText);
  const grants = (prefix: string): UncheckedJsonObject => ({
    spells: [
      {
        ids: [`${prefix}-fixed`],
        from: { ids: [`${prefix}-pick`], class: [`${prefix}-list`] },
        classId: `${prefix}-counts-as`,
        default: `${prefix}-default`,
      },
    ],
    spellList: [`${prefix}-expanded`],
    spellLists: [`${prefix}-lists`],
    choices: [
      {
        id: "plan",
        type: "enumerated",
        optionKind: "magic-item",
        from: [`${prefix}-item`],
        fromByLevel: { "6": [`${prefix}-later-item`] },
      },
      { id: "feat", type: "feat", from: [`${prefix}-feat`] },
      { id: "mastery", type: "weaponMastery", from: [`${prefix}-weapon`] },
      { id: "skill", type: "skillProficiencyOrExpertise", from: [`${prefix}-skill`] },
      { id: "mixed", type: "proficiency", from: [`skill:${prefix}-mixed`, "tool:lute"] },
      { id: "tongue", type: "language", from: ["elvish"] },
      { id: "style", type: "enumerated", from: ["guardian"] },
    ],
  });
  const fromGrants = (prefix: string): string[] => [
    `class:${prefix}-counts-as`,
    `class:${prefix}-list`,
    `class:${prefix}-lists`,
    `feat:${prefix}-feat`,
    `magic-item:${prefix}-item`,
    `magic-item:${prefix}-later-item`,
    `skill:${prefix}-mixed`,
    `skill:${prefix}-skill`,
    `spell:${prefix}-default`,
    `spell:${prefix}-expanded`,
    `spell:${prefix}-fixed`,
    `spell:${prefix}-pick`,
    `weapon:${prefix}-weapon`,
  ];
  const sorted = (values: string[]): string[] => [...values].sort(compareText);
  // Lineage spells are arrays like every other grant; the old check read `.ids`.
  assert.deepEqual(
    named({
      kind: "species",
      grants: grants("own"),
      lineages: [{ id: "high", grants: grants("lineage") }],
    }),
    sorted([...fromGrants("own"), ...fromGrants("lineage")]),
  );
  assert.deepEqual(
    named({
      kind: "feat",
      grants: { choicePackages: [{ choiceId: "list", options: { wizard: grants("branch") } }] },
      prerequisites: {
        feat: "earlier-feat",
        any: [{ feature: "fighting-style" }, { all: [{ classes: { wizard: 1 } }] }],
      },
    }),
    sorted([
      ...fromGrants("branch"),
      "class:wizard",
      "feat:earlier-feat",
      "feature:fighting-style",
    ]),
  );
  assert.deepEqual(
    named({
      kind: "subclass",
      id: "life",
      classId: "cleric",
      spellcasting: { spellListClassId: "wizard" },
      spells: [{ level: 3, ids: ["bless"] }],
      features: [{ level: 3, id: "disciple", name: "Disciple" }],
    }),
    ["class:cleric", "class:wizard", "spell:bless", "subclass-feature:life/disciple"],
  );
  assert.deepEqual(
    named({
      kind: "feature",
      classId: "warlock",
      subclassId: "fiend",
      prerequisite: { feature: "pact" },
    }),
    ["class:warlock", "feature:pact", "subclass:fiend"],
  );
  assert.deepEqual(
    named({
      kind: "class",
      startingProficiencies: { skills: { from: ["arcana", "any"] } },
      multiclassProficiencies: { skills: { from: ["history"] } },
    }),
    ["skill:arcana", "skill:history"],
  );
  assert.deepEqual(named({ kind: "spell", classes: ["bard"] }), ["class:bard"]);
  assert.deepEqual(named({ kind: "background", originFeat: "alert" }), ["feat:alert"]);
  assert.deepEqual(
    named({
      kind: "magic-item",
      companionId: "wonder",
      attunementPrerequisites: { any: [{ classes: { druid: 1 } }, { spellcaster: true }] },
    }),
    ["class:druid", "monster:wonder"],
  );
  assert.deepEqual(named({ kind: "rule", factionId: "harpers" }), ["rule:harpers"]);
  assert.deepEqual(
    named({ kind: "ruleset", constants: { character: { conditionRules: "conditions" } } }),
    ["rule:conditions"],
  );
});

// ── Structured fields the browse facets / rules engine read must be populated (G) ──
// Catches scrape drop-outs like magic-item rarity:null (breaks the rarity facet
// + badge) and weapon damage:"" (blowgun shipped with empty damage fields).
void test("refs: required structured fields are populated (G)", () => {
  const REQ: Record<string, string[]> = {
    "magic-item": ["rarity"],
    weapon: ["damage", "damageType"],
    spell: ["school"],
    armor: ["armorType"],
  };
  const empty = (v: unknown): boolean => v == null || v === "";
  const bad = [];
  for (const { rec, path } of ALL)
    for (const f of REQ[rec.kind] || []) if (empty(rec[f])) bad.push(`${path}: ${f}`);
  for (const { rec, path } of ALL) {
    if (rec.kind !== "monster") continue;
    const companion = rec.statBlockRole === "companion";
    if (!(typeof rec.crValue === "number" || (companion && rec.crValue === null)))
      bad.push(`${path}: crValue`);
    // Only a companion's AC is a formula of its owner's modifier.
    if (!(typeof rec.ac === "number" || (companion && typeof rec.ac === "string")))
      bad.push(`${path}: ac`);
  }
  assert.deepEqual(bad, [], "a browse facet / engine field is empty — the scrape dropped it");
});

// ── Engine-consumed enums & shapes (H) ──────────────────────────────
// The standalone rules engine routes on
// these exact values: `armorType === 'shield'` picks the acBonus path, and
// caster math divides by the 'full'|'half'|'third'|'pact' fraction. A wrong
// enum value is a silent rules bug (the 2024 shield shipped as armorType
// "heavy" with acBonus 0, and Paladin/Ranger as "full" casters) — these
// guards make that drift a CI failure.

void test("engine: armorType is a known enum; shields carry a real acBonus (H1)", () => {
  const TYPES = new Set(["light", "medium", "heavy", "shield"]);
  const bad = [];
  for (const { rec, path } of ALL) {
    if (rec.kind !== "armor") continue;
    if (!TYPES.has(rec.armorType)) bad.push(`${path}: armorType ${JSON.stringify(rec.armorType)}`);
    if (rec.armorType === "shield" && !(typeof rec.acBonus === "number" && rec.acBonus >= 1)) {
      bad.push(`${path}: shield needs acBonus >= 1 (got ${JSON.stringify(rec.acBonus)})`);
    }
  }
  assert.deepEqual(
    bad,
    [],
    "engine.js routes shields by armorType === 'shield' and reads their acBonus",
  );
});

void test("engine: class spellcasting.type is a known caster fraction (H2)", () => {
  const TYPES = new Set(["full", "half", "third", "pact"]);
  const bad = [];
  for (const { rec, path } of ALL) {
    if (rec.kind !== "class" || rec.spellcasting == null) continue;
    if (!TYPES.has(rec.spellcasting.type))
      bad.push(`${path}: spellcasting.type ${JSON.stringify(rec.spellcasting.type)}`);
  }
  // The 2024 half casters — both shipped as "full" once; pin them explicitly.
  for (const id of ["paladin", "ranger"]) {
    const cls = classes.find((c) => c.id === id);
    assert.ok(cls && cls.spellcasting, `class record for ${id} with spellcasting exists`);
    if (cls.spellcasting.type !== "half")
      bad.push(
        `${id}: spellcasting.type must be 'half' (got ${JSON.stringify(cls.spellcasting.type)})`,
      );
  }
  assert.deepEqual(bad, [], "caster math divides by the 'full'|'half'|'third'|'pact' fraction");
});

void test("engine: every caster declares when its prepared spells change", () => {
  const casters = ALL.map(({ rec }) => rec).filter(
    (rec) => (rec.kind === "class" || rec.kind === "subclass") && rec.spellcasting != null,
  );
  const changes: Record<string, UncheckedJsonObject> = Object.fromEntries(
    casters
      .filter((rec) => rec.spellcasting.preparationChange !== undefined)
      .map((rec) => [rec.id, rec.spellcasting.preparationChange]),
  );
  const onLevelUp = casters
    .filter((rec) => rec.spellcasting.levelReplacements !== undefined)
    .map((rec) => rec.id)
    .sort(compareText);
  for (const rec of casters)
    assert.ok(
      rec.id in changes !== onLevelUp.includes(rec.id),
      `${rec.id}: declare exactly one of preparationChange or levelReplacements`,
    );
  for (const [id, change] of Object.entries(changes))
    assert.ok(
      change.on === "longRest" &&
        (change.count === "all" || (Number.isInteger(change.count) && change.count > 0)),
      `${id}: preparationChange needs on "longRest" and count "all" or a positive number`,
    );
  // Published 2024 rules: these replace the whole list or one spell per long rest.
  for (const id of ["cleric", "druid", "wizard"])
    assert.equal(changes[id]?.count, "all", `${id} changes its whole list`);
  for (const id of ["paladin", "ranger"]) assert.equal(changes[id]?.count, 1, `${id} replaces one`);
  // These replace one spell whenever they gain a level in their class.
  assert.deepEqual(onLevelUp, ["bard", "sorcerer", "warlock"]);
  for (const id of onLevelUp) {
    const casting = casters.find((rec) => rec.id === id)?.spellcasting;
    assert.equal(casting?.levelReplacements, 1, `${id} replaces one spell per level`);
  }
});

void test("engine: subclass spellcasting is the schema shape, not the scrape shape (H3)", () => {
  const bad = [];
  for (const { rec, path } of ALL) {
    if (rec.kind !== "subclass" || rec.spellcasting == null) continue;
    const sc = rec.spellcasting;
    if (typeof sc.type !== "string") bad.push(`${path}: spellcasting.type missing`);
    if (typeof sc.ability !== "string") bad.push(`${path}: spellcasting.ability missing`);
    for (const k of ["progression", "has_spellbook", "spell_list_override", "known_spells_table"]) {
      if (k in sc) bad.push(`${path}: scrape-only key spellcasting.${k}`);
    }
  }
  assert.deepEqual(
    bad,
    [],
    "EK/AT carry {ability, type, startLevel} per SCHEMA.md — the scrape shape ({progression, has_spellbook, …}) is invisible to the engine",
  );
});

void test("engine: feat category is the documented camelCase enum (H4)", () => {
  const CATS = new Set([
    "origin",
    "general",
    "fightingStyle",
    "epicBoon",
    "dragonmark",
    "darkGift",
  ]);
  const bad = ALL.filter((r) => r.rec.kind === "feat" && !CATS.has(r.rec.category)).map(
    (r) => `${r.path}: category ${JSON.stringify(r.rec.category)}`,
  );
  assert.deepEqual(bad, [], "feat categories must use the documented camelCase enum");
});

// ── Prose & display-string hygiene (I) ─────────────────────────────
// The scrape left absolute-path markdown links ("[Backpack](/equipment/399-…)")
// that 404 inside the host, and literal "null" cost strings on section-heading
// pseudo-records. Cross-references use [[Name|kind]] wiki-links; costs are
// display strings ("25 GP", "Varies").

void test("engine: grant choice defaults belong to their option pool (H5)", () => {
  const bad: string[] = [];
  const inspect = (grants: UncheckedJsonObject | undefined, path: string): void => {
    for (const choice of (grants && grants.choices) || []) {
      if (
        choice.default !== undefined &&
        (!Array.isArray(choice.from) || !choice.from.includes(choice.default))
      ) {
        bad.push(
          `${path}: choice ${JSON.stringify(choice.id)} has invalid default ${JSON.stringify(choice.default)}`,
        );
      }
    }
  };
  for (const { rec, path } of ALL) {
    inspect(rec.grants, path);
    for (const lineage of rec.lineages || []) {
      inspect(lineage.grants, `${path} lineage ${lineage.id}`);
    }
  }
  assert.deepEqual(bad, [], "a choice default must be one of its declared options");
});

void test("prose: no dead absolute-path markdown links (I1)", () => {
  const bad = [];
  for (const { rec, path } of ALL) {
    const hits: string[] = [];
    (function scan(v: unknown): void {
      if (typeof v === "string") {
        const m = v.match(/\]\(\/[^)]*\)/);
        if (m) hits.push(m[0]);
      } else if (Array.isArray(v)) v.forEach(scan);
      else if (v && typeof v === "object") Object.values(v).forEach(scan);
    })(rec);
    if (hits.length) bad.push(`${path}: ${hits[0]}`);
  }
  assert.deepEqual(
    bad,
    [],
    "absolute links 404 in the host — use [[Name|kind]] wiki-links or plain text",
  );
});

void test("prose: Markdown tables keep one row per line and every cell (I3)", () => {
  // The scrape once emitted a table as a lone "|" line followed by one cell
  // per line, which renders as one broken cell, and glued footnotes on as a
  // second header/delimiter inside the table. GFM also drops cells beyond
  // the header's width. Wiki links ([[Name|kind]]) and escaped pipes are not
  // cell separators. Spanning group labels above a header have no GFM form
  // and are left as authored.
  const cells = (line: string): number =>
    line
      .replace(/\[\[[^\]\n]*\]\]/g, "x")
      .replace(/\\\|/g, "x")
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|").length;
  const delimiter = /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/;
  const bad: string[] = [];
  const check = (text: string, where: string): void => {
    const lines = text.split("\n");
    if (lines.some((line) => /^\s*\|\s*$/.test(line))) bad.push(`${where}: lone "|" line`);
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]!.trimStart().startsWith("|")) continue;
      const block: string[] = [];
      while (i < lines.length && lines[i]!.trimStart().startsWith("|")) block.push(lines[i++]!);
      const delimiters = block.flatMap((line, j) => (delimiter.test(line) ? [j] : []));
      const at = delimiters[0];
      if (at === undefined || at === 0 || /^\s*\|\s*$/.test(block[0]!)) {
        if (block.some((line) => !/^\s*\|\s*$/.test(line)))
          bad.push(`${where}: rows without a header`);
        continue;
      }
      if (delimiters.length > 1) bad.push(`${where}: a second header inside one table`);
      const width = cells(block[at - 1]!);
      if (cells(block[at]!) !== width) bad.push(`${where}: header and delimiter widths differ`);
      const wide = block.slice(at + 1).find((line) => cells(line) > width);
      if (wide) bad.push(`${where}: row wider than its header: ${wide.slice(0, 60)}`);
    }
  };
  for (const { rec, path } of ALL) {
    (function scan(v: unknown, field: string): void {
      if (typeof v === "string") check(v, `${path} ${field}`);
      else if (Array.isArray(v)) v.forEach((x, i) => scan(x, `${field}[${i}]`));
      else if (v && typeof v === "object")
        for (const [k, x] of Object.entries(v)) scan(x, field ? `${field}.${k}` : k);
    })(rec, "");
  }
  assert.deepEqual(bad, [], "write each table row on one line under a header of its full width");
});

void test("prose: every cost is a sane display string (I2)", () => {
  // Grammar: "<number> <coin>" (commas/decimals ok), "… for 20" when sold by the number,
  // or the literal "Varies" (Gaming Set / Musical Instrument variant tables).
  const COST = /^\d[\d,]*(\.\d+)? (CP|SP|EP|GP|PP)( for \d+)?$/i;
  const bad = [];
  for (const { rec, path } of ALL) {
    if (!("cost" in rec)) continue;
    const v = rec.cost;
    if (typeof v !== "string" || (!COST.test(v) && v !== "Varies")) {
      bad.push(`${path}: cost ${JSON.stringify(v)}`);
    }
  }
  assert.deepEqual(
    bad,
    [],
    'cost is a display string — "25 GP" / "Varies"; the scrape shipped literal "null"s',
  );
});

const ABILITIES = ["STR", "DEX", "CON", "INT", "WIS", "CHA"];
const LEVELS = Array.from({ length: 20 }, (_, index) => String(index + 1));

/** The Engine's average of a damage expression: a die like "1d4", or a number. */
function averageDamage(value: unknown): number {
  if (typeof value !== "string") return 0;
  const dice = /^(\d+)d(\d+)$/.exec(value);
  if (dice) return (Number(dice[1]) * (Number(dice[2]) + 1)) / 2;
  const flat = Number(value);
  return Number.isFinite(flat) ? flat : 0;
}

/**
 * What the Engine's ruleset validation (addon-dnd-engine
 * internal/rules/ruleset.go, `Validate`) refuses, including the rules that
 * compare two fields, which the record schema cannot express. Where the Engine
 * reads an absent field as zero, the field must be present here.
 */
function rulesetProblems(ruleset: UncheckedJsonObject): string[] {
  const problems: string[] = [];
  const check = (ok: unknown, problem: string): void => {
    if (!ok) problems.push(problem);
  };
  const isObject = (value: unknown): value is UncheckedJsonObject =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  const atLeast = (value: unknown, minimum: number): value is number =>
    Number.isInteger(value) && (value as number) >= minimum;
  const blank = (value: unknown): boolean => typeof value !== "string" || value.trim() === "";
  const stableId = (value: unknown): boolean =>
    typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(value);
  const category = (value: unknown): boolean =>
    typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value);

  check(!("extends" in ruleset), "ruleset inheritance is not supported");
  check(
    stableId(ruleset.rulesetId ?? ruleset.id) &&
      typeof ruleset.edition === "string" &&
      ruleset.edition.length <= 80 &&
      ruleset.edition.trim() === ruleset.edition,
    "ruleset identity is invalid",
  );
  check(atLeast(ruleset.rulesetVersion, 4), "ruleset version predates the core formula constants");
  const c: UncheckedJsonObject = isObject(ruleset.constants) ? ruleset.constants : {};
  check(
    LEVELS.every((level) => atLeast(c.proficiencyBonus?.[level], 0)),
    "proficiency bonus row is missing",
  );
  check(
    ["spellSaveDCBase", "passiveCheckBase", "unarmoredArmorClassBase", "fixedHitDieBonus"].every(
      (field) => atLeast(c[field], 0),
    ),
    "ruleset formula bases are invalid",
  );
  if (c.unarmedStrike !== undefined)
    check(
      !blank(c.unarmedStrike.name) &&
        !blank(c.unarmedStrike.damageType) &&
        averageDamage(c.unarmedStrike.damage) > 0,
      "ruleset unarmed strike is invalid",
    );
  if (c.meleeReach !== undefined)
    check(
      atLeast(c.meleeReach.base, 1) && atLeast(c.meleeReach.reachBonus, 0),
      "ruleset melee reach is invalid",
    );
  if (c.currency !== undefined) {
    const coins = Object.entries(isObject(c.currency.coinValues) ? c.currency.coinValues : {});
    check(
      coins.length >= 1 &&
        coins.length <= 20 &&
        coins.every(([coin, value]) => stableId(coin) && atLeast(value, 1)) &&
        coins.some(([coin]) => coin === c.currency.worthIn),
      "ruleset currency is invalid",
    );
  }
  if (c.carrying !== undefined) {
    const { capacityPerStrength: capacity, coinsPerLb: coins } = c.carrying;
    check(
      typeof capacity === "number" &&
        capacity > 0 &&
        capacity <= 1000 &&
        typeof coins === "number" &&
        coins > 0 &&
        coins <= 100000,
      "ruleset carrying is invalid",
    );
  }
  if (c.concentration !== undefined) {
    const { saveAbility, minimumDC, damageDivisor, maximumDC } = c.concentration;
    check(
      ABILITIES.includes(saveAbility) &&
        atLeast(minimumDC, 1) &&
        atLeast(damageDivisor, 1) &&
        atLeast(maximumDC, minimumDC),
      "ruleset concentration is invalid",
    );
  }
  if (c.character !== undefined) {
    const p = c.character;
    check(
      typeof p.uniqueAttunement === "boolean" &&
        atLeast(p.maximumLevel, 1) &&
        p.maximumLevel <= 20 &&
        atLeast(p.minimumHpGain, 0) &&
        p.minimumHpGain <= 100 &&
        Array.isArray(p.standardArray) &&
        p.standardArray.length === 6 &&
        atLeast(p.rollDice, 1) &&
        p.rollDice <= 20 &&
        atLeast(p.rollSides, 2) &&
        p.rollSides <= 100 &&
        atLeast(p.rollKeep, 1) &&
        p.rollKeep <= p.rollDice &&
        !blank(p.distanceUnit) &&
        p.distanceUnit.length <= 30,
      "character policy is invalid",
    );
    check(
      Array.isArray(p.standardArray) &&
        p.standardArray.every((score: unknown) => atLeast(score, 1) && score <= c.abilityCapHard),
      "character standard array is invalid",
    );
  }
  check(
    atLeast(c.abilityCap, 1) &&
      atLeast(c.abilityCapHard, c.abilityCap) &&
      atLeast(c.attunementLimit, 0) &&
      typeof c.scrollCopyGpPerLevel === "number" &&
      c.scrollCopyGpPerLevel >= 0,
    "ruleset numeric constants are invalid",
  );
  const pointBuy: UncheckedJsonObject = isObject(c.pointBuy) ? c.pointBuy : {};
  const scores = Array.from(
    { length: Math.max(0, Math.min(100, pointBuy.max - pointBuy.min + 1) || 0) },
    (_, index) => String(pointBuy.min + index),
  );
  check(
    atLeast(pointBuy.budget, 0) &&
      atLeast(pointBuy.min, 0) &&
      atLeast(pointBuy.max, pointBuy.min) &&
      isObject(pointBuy.cost) &&
      scores.every((score) => atLeast(pointBuy.cost[score], 0)),
    "point-buy policy is invalid",
  );
  check(
    LEVELS.every((level) => {
      const row = c.multiclassSlots?.[level];
      return Array.isArray(row) && row.length > 0 && row.every((slots) => atLeast(slots, 0));
    }),
    "multiclass slot row is missing",
  );
  check(
    ["up", "down"].includes(c.casterFractions?.half) &&
      ["up", "down"].includes(c.casterFractions?.third),
    "caster fractions are invalid",
  );
  const tiers = c.pactMagic?.tiers;
  check(
    Array.isArray(tiers) &&
      tiers.length > 0 &&
      atLeast(c.pactMagic.slotLevelCap, 1) &&
      tiers.every(
        (tier: UncheckedJsonObject, index: number) =>
          atLeast(tier.level, index === 0 ? 1 : tiers[index - 1].level + 1) &&
          atLeast(tier.slots, 0),
      ),
    "pact magic policy is invalid",
  );
  check(
    atLeast(c.spellbook?.baseKnown, 0) &&
      atLeast(c.spellbook?.knownPerLevel, 0) &&
      ["all", "half"].includes(c.rest?.longRestHitDice),
    "spellbook or rest policy is invalid",
  );
  check(
    typeof ruleset.capabilities?.weaponMastery === "boolean",
    "weapon mastery capability is required",
  );
  const advancement: UncheckedJsonObject = ruleset.builder?.abilityScoreAdvancement ?? {};
  const baseLevels = advancement.baseLevels;
  check(
    Array.isArray(baseLevels) &&
      baseLevels.every((level) => atLeast(level, 1) && level <= 20) &&
      new Set(baseLevels).size === baseLevels.length,
    "ability advancement levels are invalid",
  );
  check(
    atLeast(advancement.budget, 1) &&
      atLeast(advancement.perAbilityMax, 1) &&
      advancement.perAbilityMax <= advancement.budget,
    "ability advancement budget is invalid",
  );
  check((advancement.featCategories ?? []).every(category), "feat category is invalid");
  check(
    Object.entries(advancement.categoriesByLevel ?? {}).every(
      ([level, categories]) =>
        LEVELS.includes(level) && Array.isArray(categories) && categories.every(category),
    ),
    "level-specific feat category is invalid",
  );
  check(
    Object.entries(advancement.categoryAbilityCaps ?? {}).every(
      ([name, cap]) => category(name) && atLeast(cap, c.abilityCap) && cap <= c.abilityCapHard,
    ),
    "feat category ability cap is invalid",
  );
  for (const grant of ["backgroundAbilityGrant", "speciesAbilityGrant"]) {
    const value = ruleset.builder?.[grant];
    check(
      value === false ||
        (isObject(value) &&
          atLeast(value.budget, 1) &&
          atLeast(value.perAbilityMax, 1) &&
          value.perAbilityMax <= value.budget),
      `${grant} must be false or a valid budget`,
    );
  }
  const languages = ruleset.builder?.languages;
  check(
    languages === undefined ||
      (atLeast(languages.choose, 0) &&
        languages.choose <= languages.from.length &&
        new Set([...languages.known, ...languages.from]).size ===
          languages.known.length + languages.from.length),
    "languages must be distinct and offer enough options",
  );
  return problems;
}

void test("ruleset: one profile per edition that the Engine accepts (J)", () => {
  // This provider owns its records and validates their public v3 shape here.
  // Consumer compatibility is exercised separately through the brokered
  // dnd5e.rules-data contract; tests must not import sibling implementation.
  const rulesets = ALL.filter((r) => r.rec.kind === "ruleset");
  assert.ok(rulesets.length >= 1, "expected a ruleset record (data/srd/rulesets/dnd-2024.json)");
  const editions = new Set();
  for (const { rec, path } of rulesets) {
    assert.ok(!editions.has(rec.edition), `duplicate ruleset for edition ${rec.edition}`);
    editions.add(rec.edition);
    assert.deepEqual(rulesetProblems(rec), [], path);
    // Stricter than the Engine for this profile's own published tables.
    const c = rec.constants;
    for (const level of LEVELS)
      assert.ok(
        c.multiclassSlots[level].every((slots: number) => slots > 0),
        `${path}: multiclassSlots row ${level} has non-positive entries`,
      );
    assert.ok(
      c.pactMagic.tiers.every((tier: UncheckedJsonObject) => tier.slots > 0) &&
        c.pactMagic.slotLevelCap <= 9,
      `${path}: pact tiers need positive slots and a slot level of at most 9`,
    );
    const baseLevels = rec.builder.abilityScoreAdvancement.baseLevels;
    assert.ok(
      baseLevels.every(
        (level: number, index: number) => index === 0 || level > baseLevels[index - 1],
      ),
      `${path}: Builder base advancement levels ascend`,
    );
  }
});

void test("ruleset: the checks refuse each profile the Engine refuses", () => {
  const profile = ALL.find((entry) => entry.rec.kind === "ruleset")!.rec;
  const cases: [string, (ruleset: UncheckedJsonObject) => void][] = [
    ["ruleset inheritance is not supported", (r) => (r.extends = "dnd-2014")],
    ["ruleset identity is invalid", (r) => (r.edition = " 2024")],
    ["ruleset version predates the core formula constants", (r) => (r.rulesetVersion = 3)],
    ["proficiency bonus row is missing", (r) => delete r.constants.proficiencyBonus["20"]],
    ["ruleset unarmed strike is invalid", (r) => (r.constants.unarmedStrike.damage = "0")],
    ["ruleset melee reach is invalid", (r) => (r.constants.meleeReach.base = 0)],
    ["ruleset currency is invalid", (r) => (r.constants.currency.worthIn = "dp")],
    ["ruleset carrying is invalid", (r) => (r.constants.carrying.coinsPerLb = 0)],
    ["ruleset concentration is invalid", (r) => (r.constants.concentration.maximumDC = 9)],
    ["character policy is invalid", (r) => r.constants.character.standardArray.pop()],
    ["character policy is invalid", (r) => (r.constants.character.rollDice = 21)],
    ["character policy is invalid", (r) => (r.constants.character.rollSides = 1)],
    ["character policy is invalid", (r) => (r.constants.character.rollKeep = 5)],
    ["character standard array is invalid", (r) => (r.constants.character.standardArray[0] = 31)],
    ["ruleset numeric constants are invalid", (r) => (r.constants.abilityCap = 31)],
    ["ruleset numeric constants are invalid", (r) => (r.constants.attunementLimit = -1)],
    ["ruleset numeric constants are invalid", (r) => (r.constants.scrollCopyGpPerLevel = -50)],
    ["point-buy policy is invalid", (r) => delete r.constants.pointBuy.cost["15"]],
    ["multiclass slot row is missing", (r) => (r.constants.multiclassSlots["7"] = [])],
    ["caster fractions are invalid", (r) => (r.constants.casterFractions.half = "sideways")],
    ["pact magic policy is invalid", (r) => r.constants.pactMagic.tiers.reverse()],
    ["spellbook or rest policy is invalid", (r) => (r.constants.spellbook.baseKnown = -1)],
    ["spellbook or rest policy is invalid", (r) => (r.constants.rest.longRestHitDice = "some")],
    ["weapon mastery capability is required", (r) => delete r.capabilities.weaponMastery],
    [
      "ability advancement levels are invalid",
      (r) => r.builder.abilityScoreAdvancement.baseLevels.push(4),
    ],
    [
      "ability advancement budget is invalid",
      (r) => (r.builder.abilityScoreAdvancement.perAbilityMax = 3),
    ],
    [
      "feat category ability cap is invalid",
      (r) => (r.builder.abilityScoreAdvancement.categoryAbilityCaps.epicBoon = 31),
    ],
    [
      "speciesAbilityGrant must be false or a valid budget",
      (r) => (r.builder.speciesAbilityGrant = true),
    ],
    [
      "languages must be distinct and offer enough options",
      (r) => r.builder.languages.from.push("common"),
    ],
  ];
  for (const [problem, mutate] of cases) {
    const ruleset = structuredClone(profile);
    mutate(ruleset);
    assert.ok(rulesetProblems(ruleset).includes(problem), problem);
  }
});

void test("ruleset: the record schema applies the Engine's rules at install", () => {
  // The host validates every record against this schema when the package is
  // inspected, so a ruleset the Engine would refuse cannot install.
  const schema = parseJsonFixture(
    readFileSync(new URL("../contracts/rule-record.schema.json", import.meta.url), "utf8"),
  );
  const branch = schema.allOf.find(
    (entry: UncheckedJsonObject) => entry.if.properties.kind.const === "ruleset",
  );
  assert.deepEqual(branch.if, { required: ["kind"], properties: { kind: { const: "ruleset" } } });
  assert.deepEqual(branch.then, { $ref: "#/$defs/ruleset" });
  const { ruleset, rulesetConstants: constants } = schema.$defs;
  assert.equal(ruleset.properties.rulesetVersion.minimum, 4);
  assert.deepEqual(ruleset.properties.capabilities.required, ["weaponMastery"]);
  assert.deepEqual(constants.properties.rest.properties.longRestHitDice.enum, ["all", "half"]);
  const character = constants.properties.character;
  assert.ok(
    character.required.includes("standardArray") && character.required.includes("rollKeep"),
  );
  const { standardArray, rollDice, rollSides } = character.properties;
  assert.deepEqual(
    [standardArray.minItems, standardArray.maxItems, rollDice.minimum, rollDice.maximum],
    [6, 6, 1, 20],
  );
  assert.deepEqual([rollSides.minimum, rollSides.maximum], [2, 100]);
});

void test("grants: the record schema applies the Engine's grants vocabulary at install", () => {
  // tools/engine-grants.mts keeps $defs.grants a copy of the Engine's
  // contracts/grants.schema.json. The host validates every record with it, so
  // grants the Engine would report as broken rules data cannot install.
  const schema = parseJsonFixture(
    readFileSync(new URL("../contracts/rule-record.schema.json", import.meta.url), "utf8"),
  );
  assert.deepEqual(schema.properties.grants, { $ref: "#/$defs/grants" });
  assert.deepEqual(schema.properties.lineages.items.properties.grants, { $ref: "#/$defs/grants" });
  const vocabulary = schema.$defs.grants;
  assert.equal(vocabulary.additionalProperties, false);
  const item = schema.allOf.find(
    (entry: UncheckedJsonObject) => entry.if.properties.kind.const === "magic-item",
  );
  // The magic-item allowlist documented in data/SCHEMA.md, for the item itself
  // and for each of its kinds and wearer parts.
  const limited = { $ref: "#/$defs/itemGrants" };
  assert.deepEqual(item.then.properties.grants, limited);
  for (const field of ["variants", "byWearer"])
    assert.deepEqual(item.then.properties[field].items.properties.grants, {
      allOf: [{ $ref: "#/$defs/grants" }, limited],
    });
  assert.deepEqual(
    new Set(schema.$defs.itemGrants.propertyNames.enum),
    new Set([
      "acBonuses",
      "acFormulas",
      "activations",
      "advantages",
      "castingAbility",
      "conditionImmunities",
      "conditions",
      "damageImmunities",
      "languages",
      "resistances",
      "resources",
      "senseBonuses",
      "senses",
      "speeds",
      "spells",
    ]),
  );
  const keys = new Set(Object.keys(vocabulary.properties));
  const unknown: string[] = [];
  const inspect = (grants: UncheckedJsonObject | undefined, path: string): void => {
    for (const key of Object.keys(grants ?? {}))
      if (!keys.has(key)) unknown.push(`${path}: ${key}`);
  };
  for (const { rec, path } of ALL) {
    inspect(rec.grants, path);
    for (const lineage of rec.lineages || []) {
      inspect(lineage.grants, `${path} lineage ${lineage.id}`);
    }
  }
  assert.deepEqual(unknown, []);
});

void test("magic items: spells an item casts at a higher level name that level", () => {
  const levels = new Map(
    ALL.filter(({ rec }) => rec.kind === "spell").map(({ rec }) => [String(rec.id), rec.level]),
  );
  const wrong: string[] = [];
  for (const { rec, path } of ALL) {
    if (rec.kind !== "magic-item") continue;
    for (const part of [rec, ...(rec.variants ?? [])]) {
      const seen = new Set<string>();
      for (const spell of part.grants?.spells ?? [])
        for (const id of spell.ids ?? []) {
          const level = spell.castAtLevel ?? levels.get(id);
          if (spell.castAtLevel !== undefined && level <= levels.get(id))
            wrong.push(`${path}: ${id} at level ${level}`);
          if (seen.has(`${id}@${level}`)) wrong.push(`${path}: ${id} twice`);
          seen.add(`${id}@${level}`);
        }
    }
  }
  assert.deepEqual(wrong, []);
});

void test("builder: class-specific advancement levels are structured (K)", () => {
  const profile = ALL.find((entry) => entry.rec.kind === "ruleset")!.rec;
  const baseLevels = new Set(profile.builder.abilityScoreAdvancement.baseLevels);
  for (const cls of classes) {
    const printed = (cls.progression || [])
      .filter((row: UncheckedJsonObject) =>
        (row.features || []).includes("Ability Score Improvement"),
      )
      .map((row: UncheckedJsonObject) => row.level as number)
      .filter((level: number) => !baseLevels.has(level));
    assert.deepEqual(
      [...(cls.abilityScoreImprovementLevels || [])].sort((a: number, b: number) => a - b),
      printed.sort((a: number, b: number) => a - b),
      `${cls.id}: extra advancement levels must be explicit provider data`,
    );
  }
});

void test("Powerful Build affects carrying size and Sacred Weapon excludes unarmed strikes", () => {
  const goliath = ALL.find(({ rec }) => rec.kind === "species" && rec.id === "goliath")!.rec;
  assert.equal(goliath.size, "Medium");
  assert.equal(goliath.grants.carryingSizeSteps, 1);
  const sacred = ALL.find(
    ({ rec }) => rec.kind === "feature" && rec.id === "oath-of-devotion-sacred-weapon",
  )!.rec;
  assert.deepEqual(sacred.activations[0].modifiers[0].match, [{ range: "melee", unarmed: false }]);
  const pact = ALL.find(
    ({ rec }) => rec.kind === "feature" && rec.id === "invocation-pact-of-the-blade",
  )!.rec;
  for (const { activations } of [sacred, pact]) assert.equal(activations[0].perWeapon, true);
});

void test("Unrestricted advancements preserve the Fighting Style feature prerequisites", () => {
  const profile = ALL.find(({ rec }) => rec.kind === "ruleset" && rec.id === "dnd-2024")!.rec;
  assert.deepEqual(profile.builder.abilityScoreAdvancement.featCategories, []);
  assert.deepEqual(profile.builder.abilityScoreAdvancement.categoriesByLevel, {});
  const styles = ALL.map(({ rec }) => rec).filter(
    (rec) => rec.kind === "feat" && rec.book === "srd" && rec.category === "fightingStyle",
  );
  assert.deepEqual(styles.map((rec) => rec.id).sort(compareText), [
    "archery",
    "defense",
    "great-weapon-fighting",
    "two-weapon-fighting",
  ]);
  const features = ["fighter-fighting-style", "paladin-fighting-style", "ranger-fighting-style"];
  for (const feat of styles) {
    assert.deepEqual(
      feat.prerequisites,
      { any: features.map((feature) => ({ feature })) },
      feat.id,
    );
    assert.equal(feat.repeatable, false, feat.id);
  }
  for (const feature of features)
    assert.equal(
      ALL.find(({ rec }) => rec.kind === "feature" && rec.id === feature)?.rec.name,
      "Fighting Style",
      feature,
    );
});

void test("class features grant distinct Fighting Styles and cantrip alternatives", () => {
  const feature = (id: string): UncheckedJsonObject =>
    ALL.find(({ rec }) => rec.kind === "feature" && rec.id === id)!.rec;
  const classStyles: [string, string, number][] = [
    ["fighter-fighting-style", "fighter", 1],
    ["champion-additional-fighting-style", "fighter", 7],
    ["paladin-fighting-style", "paladin", 2],
    ["ranger-fighting-style", "ranger", 2],
  ];
  for (const [id, classId, level] of classStyles) {
    const record = feature(id);
    assert.equal(record.classId, classId);
    assert.equal(record.level, level);
    const grants = record.grants;
    if (classId === "fighter") {
      assert.equal(grants.choices.length, 1);
      assert.deepEqual(grants.choices[0], {
        id: id + "-feat",
        type: "feat",
        count: 1,
        category: "fightingStyle",
        ...(level === 1 ? { changeOn: "classLevel", levelReplacements: 1 } : {}),
      });
      assert.equal(record.subclassId, level === 7 ? "champion" : undefined);
    } else {
      const alternative = classId === "paladin" ? "blessed-warrior" : "druidic-warrior";
      assert.deepEqual(grants.choices, [
        {
          id: id + "-option",
          type: "enumerated",
          count: 1,
          prompt: "Fighting Style training",
          from: ["fighting-style", alternative],
        },
      ]);
      assert.equal(grants.choicePackages.length, 1);
      const branch = grants.choicePackages[0];
      assert.equal(branch.choiceId, id + "-option");
      assert.deepEqual(Object.keys(branch.options), ["fighting-style", alternative]);
      assert.deepEqual(branch.options["fighting-style"], {
        choices: [{ id: id + "-feat", type: "feat", count: 1, category: "fightingStyle" }],
      });
      assert.deepEqual(branch.options[alternative], {
        castingAbility: { fixed: classId === "paladin" ? "CHA" : "WIS" },
        spells: [
          {
            id: alternative + "-cantrips",
            choose: 2,
            spellLevel: 0,
            from: { class: [classId === "paladin" ? "cleric" : "druid"] },
            classId,
            alwaysPrepared: true,
            levelReplacements: 1,
          },
        ],
      });
      assert.equal(
        grants.spells,
        undefined,
        "The alternative must not be active before its selection",
      );
    }
  }
});

void test("passive feats declare source-owned ranges, fixed bonuses and worn-armor conditions", () => {
  const feat = (id: string): UncheckedJsonObject =>
    ALL.find(({ rec }) => rec.kind === "feat" && rec.id === id)!.rec;
  assert.deepEqual(feat("defense").grants.acBonuses, [
    { add: 1, requires: { armorTypes: ["light", "medium", "heavy"] } },
  ]);
  assert.deepEqual(feat("boon-of-truesight").grants.senses, { truesight: 60 });
  for (const id of ["defense", "boon-of-truesight"]) {
    assert.equal(feat(id).book, "srd");
    assert.equal(feat(id).repeatable, false);
  }
});

void test("Epic Boons declare character-level eligibility and the printed ability pools", () => {
  const boons = ALL.map(({ rec }) => rec).filter(
    (rec) => rec.kind === "feat" && rec.book === "srd" && rec.category === "epicBoon",
  );
  assert.equal(boons.length, 7);
  const spellcasting = ALL.map(({ rec }) => rec)
    .filter((rec) => rec.kind === "feature" && rec.name === "Spellcasting")
    .map((rec) => rec.id)
    .sort(compareText);
  assert.equal(
    spellcasting.length,
    7,
    "Review the exact Spellcasting feature identities when source coverage changes",
  );
  for (const feat of boons) {
    const from =
      feat.id === "boon-of-irresistible-offense"
        ? ["STR", "DEX"]
        : feat.id === "boon-of-spell-recall"
          ? ["INT", "WIS", "CHA"]
          : ["STR", "DEX", "CON", "INT", "WIS", "CHA"];
    assert.deepEqual(
      feat.grants.abilityScoreIncrease,
      { choose: 1, amount: 1, from, cap: 30 },
      feat.id,
    );
    assert.equal(feat.prerequisites.level, 19, feat.id);
    if (feat.id === "boon-of-spell-recall") {
      assert.deepEqual(Object.keys(feat.prerequisites).sort(compareText), ["any", "level"]);
      assert.deepEqual(
        feat.prerequisites.any
          .map((row: UncheckedJsonObject) => row.feature as string)
          .sort(compareText),
        spellcasting,
      );
      assert.match(feat.text, /^\*Prerequisite: Level 19\+, Spellcasting Feature\*/);
    } else assert.deepEqual(feat.prerequisites, { level: 19 }, feat.id);
  }
});

void test("Skilled declares three repeatable mixed skill/tool choices with concrete tool variants", () => {
  const feat = ALL.find(({ rec }) => rec.kind === "feat" && rec.id === "skilled")!.rec;
  assert.equal(feat.repeatable, true);
  const profile = ALL.find(({ rec }) => rec.kind === "ruleset" && rec.id === "dnd-2024")!.rec;
  assert.deepEqual(
    profile.builder.abilityScoreAdvancement.featCategories,
    [],
    "unrestricted advancements include eligible Origin feats",
  );
  assert.deepEqual(feat.prerequisites, {});
  assert.equal(feat.grants.proficiencies, undefined);
  const [choice] = feat.grants.choices;
  assert.equal(feat.grants.choices.length, 1);
  assert.equal(choice.id, "proficiencies");
  assert.equal(choice.type, "proficiency");
  assert.equal(choice.count, 3);
  assert.deepEqual(
    choice.from
      .filter((id: string) => id.startsWith("skill:"))
      .map((id: string) => id.slice(6))
      .sort(compareText),
    [...idsOf("skill")].sort(compareText),
  );
  const tools = ALL.map(({ rec }) => rec)
    .filter(
      (record) =>
        record.kind === "tool" &&
        record.book === "srd" &&
        !["gaming-set", "musical-instrument"].includes(record.id),
    )
    .map((record) => record.id);
  const variants = [
    "dice",
    "dragonchess",
    "playing-cards",
    "three-dragon-ante",
    "bagpipes",
    "drum",
    "dulcimer",
    "flute",
    "horn",
    "lute",
    "lyre",
    "pan-flute",
    "shawm",
    "viol",
  ];
  assert.deepEqual(
    choice.from
      .filter((id: string) => id.startsWith("tool:"))
      .map((id: string) => id.slice(5))
      .sort(compareText),
    [...tools, ...variants].sort(compareText),
  );
  assert.equal(
    new Set(choice.from).size,
    55,
    "18 skills and 37 individual tool proficiencies; no whole instrument/game family grants",
  );
});

void test("Thieves' Cant grants its fixed language and one different table language", () => {
  const feature = classFeatures.find((r) => r.id === "rogue-thieves-cant");
  assert.ok(feature);
  assert.equal(feature.classId, "rogue");
  assert.equal(feature.level, 1);
  assert.deepEqual(feature.grants.languages, ["thieves-cant"]);
  const choice = feature.grants.choices[0];
  assert.equal(choice.id, "rogue-thieves-cant-language");
  assert.equal(choice.type, "language");
  assert.equal(choice.count, 1);
  const explorer = classFeatures.find((r) => r.id === "ranger-deft-explorer");
  assert.ok(explorer);
  const tableChoice = explorer.grants.choices.find(
    (c: UncheckedJsonObject) => c.type === "language",
  );
  assert.ok(tableChoice);
  const tables = tableChoice.from;
  assert.deepEqual(
    choice.from,
    tables.filter((id: string) => id !== "thieves-cant"),
  );
  assert.equal(
    new Set(choice.from).size,
    18,
    "the standard and rare tables exclude the fixed language",
  );
  assert.doesNotMatch(feature.text, /Tools|secret mix/);
});

void test("Human declares an explicit skill and an eligible Origin feat without an automatic recommendation", () => {
  const human = ALL.find(({ rec }) => rec.kind === "species" && rec.id === "human")!.rec;
  assert.deepEqual(human.grants.choices, [
    { id: "skillful", type: "skillProficiency", count: 1 },
    { id: "versatile", type: "feat", count: 1, category: "origin" },
  ]);
});

void test("backgrounds declare concrete gaming, instrument and artisan tool choices", () => {
  const games = ["dice", "dragonchess", "playing-cards", "three-dragon-ante"];
  const backgroundChoices: [string, string[]][] = [["soldier", games]];
  for (const [id, from] of backgroundChoices) {
    const rec = ALL.find(({ rec }) => rec.kind === "background" && rec.id === id)!.rec;
    assert.deepEqual(rec.toolProficiencyChoice, { count: 1, from }, id);
  }
  for (const { rec } of ALL.filter(({ rec }) => rec.kind === "background" && rec.book === "srd")) {
    if (rec.toolProficiency?.startsWith("Choose "))
      assert.ok(
        rec.toolProficiencyChoice?.from.length,
        rec.id + " must declare its advertised choice",
      );
  }
});

void test("Class and background tool proficiencies name concrete tool IDs", () => {
  const variants = [
    "dice",
    "dragonchess",
    "playing-cards",
    "three-dragon-ante",
    "bagpipes",
    "drum",
    "dulcimer",
    "flute",
    "horn",
    "lute",
    "lyre",
    "pan-flute",
    "shawm",
    "viol",
  ];
  const known = new Set([...idsOf("tool"), ...variants]);
  for (const { rec } of ALL) {
    const lists: string[] = [];
    if (rec.kind === "class")
      for (const field of ["startingProficiencies", "multiclassProficiencies"]) {
        lists.push(...(rec[field]?.tools ?? []), ...(rec[field]?.toolChoice?.from ?? []));
        for (const armor of rec[field]?.armor ?? [])
          assert.ok(
            ["light", "medium", "heavy", "shield"].includes(armor),
            `${rec.id} ${field} armor ${armor}`,
          );
      }
    if (rec.kind === "background") {
      if (rec.toolProficiencyChoice) lists.push(...rec.toolProficiencyChoice.from);
      else if (rec.toolProficiency) lists.push(rec.toolProficiency);
    }
    for (const tool of lists) assert.ok(known.has(tool), `${rec.kind} ${rec.id}: ${tool}`);
  }
});

void test("conditional feat repetition declares a finite single-choice pool", () => {
  for (const { rec: feat } of ALL.filter(
    ({ rec }) => rec.kind === "feat" && typeof rec.repeatable === "object",
  )) {
    assert.deepEqual(Object.keys(feat.repeatable).sort(compareText), ["by", "choice"], feat.id);
    assert.equal(feat.repeatable.by, "choice", feat.id);
    const choices = feat.grants.choices.filter(
      (choice: UncheckedJsonObject) => choice.id === feat.repeatable.choice,
    );
    assert.equal(choices.length, 1, feat.id);
    const [choice] = choices;
    assert.equal(choice.type, "enumerated");
    assert.equal(choice.count, 1);
    assert.ok(
      choice.from.length > 0 &&
        choice.from.every((id: unknown) => typeof id === "string" && id.length > 0),
    );
    assert.equal(new Set(choice.from).size, choice.from.length);
  }
});

void test("Magic Initiate binds every spell to one distinct source-declared list", () => {
  const feat = ALL.find(({ rec }) => rec.kind === "feat" && rec.id === "magic-initiate")!.rec;
  assert.deepEqual(feat.repeatable, { by: "choice", choice: "spell-list" });
  assert.deepEqual(feat.grants.choices[0].from, ["cleric", "druid", "wizard"]);
  assert.equal(feat.grants.spells, undefined);
  const packages = feat.grants.choicePackages[0];
  assert.equal(packages.choiceId, "spell-list");
  for (const list of feat.grants.choices[0].from) {
    const spells = packages.options[list].spells;
    assert.deepEqual(
      spells.map((spell: UncheckedJsonObject) => [spell.choose, spell.spellLevel]),
      [
        [2, 0],
        [1, 1],
      ],
    );
    assert.ok(
      spells.every(
        (spell: UncheckedJsonObject) =>
          spell.from.class.length === 1 && spell.from.class[0] === list,
      ),
    );
    assert.equal(spells[1].free, "1/long");
  }
  const originSpellLists: [string, string][] = [
    ["acolyte", "cleric"],
    ["sage", "wizard"],
  ];
  for (const [id, list] of originSpellLists) {
    const origin = ALL.find(({ rec }) => rec.kind === "background" && rec.id === id)!.rec;
    assert.deepEqual(origin.originFeatChoices, { "spell-list": list });
  }
});

void test("data: restricted attunement has explicit source-owned predicates", () => {
  const classRequirements: Record<string, string[]> = {
    "holy-avenger": ["paladin"],
    "hat-of-many-spells": ["wizard"],
    "necklace-of-prayer-beads": ["cleric", "druid", "paladin"],
    "robe-of-the-archmagi": ["sorcerer", "warlock", "wizard"],
    "staff-of-charming": ["bard", "cleric", "druid", "sorcerer", "warlock", "wizard"],
    "staff-of-fire": ["druid", "sorcerer", "warlock", "wizard"],
    "staff-of-frost": ["druid", "sorcerer", "warlock", "wizard"],
    "staff-of-healing": ["bard", "cleric", "druid"],
    "staff-of-power": ["sorcerer", "warlock", "wizard"],
    "staff-of-swarming-insects": ["bard", "cleric", "druid", "sorcerer", "warlock", "wizard"],
    "staff-of-the-magi": ["sorcerer", "warlock", "wizard"],
    "staff-of-the-woodlands": ["druid"],
    "talisman-of-pure-good": ["cleric", "paladin"],
  };
  const restricted = ALL.map((row) => row.rec).filter(
    (rec) =>
      rec.book === "srd" && rec.kind === "magic-item" && rec.attunementPrerequisites !== undefined,
  );
  assert.equal(restricted.length, 21);
  for (const rec of restricted) {
    assert.equal(rec.attunement, true, rec.id);
    const classes = classRequirements[rec.id];
    if (classes) {
      const expected =
        classes.length === 1
          ? { classes: { [classes[0]]: 1 } }
          : { any: classes.map((id: string) => ({ classes: { [id]: 1 } })) };
      assert.deepEqual(rec.attunementPrerequisites, expected, rec.id);
      for (const id of classes)
        assert.ok(
          ALL.some((row) => row.rec.kind === "class" && row.rec.id === id),
          id,
        );
    } else if (rec.id === "dwarven-thrower") {
      assert.equal(typeof rec.attunementPrerequisites.text, "string");
      assert.match(rec.attunementPrerequisites.text, /Belt of Dwarvenkind/);
    } else {
      assert.deepEqual(rec.attunementPrerequisites, { spellcaster: true }, rec.id);
    }
  }
});

void test("classes and subclasses declare the level at which the subclass is chosen", () => {
  // The engine reads this from records instead of assuming a level.
  for (const { rec, path } of ALL.filter((r) => ["class", "subclass"].includes(r.rec.kind)))
    assert.ok(
      Number.isInteger(rec.subclassLevel) && rec.subclassLevel >= 1 && rec.subclassLevel <= 20,
      `${path}: subclassLevel required`,
    );
});

void test("classes declare a hit die and leave Pact Magic slots to the ruleset", () => {
  for (const { rec, path } of ALL.filter((r) => r.rec.kind === "class")) {
    assert.match(String(rec.hitDie), /^d(4|6|8|10|12)$/u, `${path}: hitDie must be d4-d12`);
    // Pact Magic slots come from constants.pactMagic; a class resource for
    // them would show the same slots twice.
    for (const resource of rec.classResources ?? [])
      assert.ok(
        !/pact[- ]?(magic )?slots?/iu.test(`${resource.key} ${resource.name}`),
        `${path}: ${resource.key} duplicates the ruleset's Pact Magic slots`,
      );
  }
});

void test("class table columns ascend by level and feature column references resolve", () => {
  for (const cls of classes) {
    for (const column of cls.tableColumns ?? []) {
      const levels = column.progression.map((step: UncheckedJsonObject) => step.level);
      assert.deepEqual(
        levels,
        [...levels].sort((a, b) => a - b),
        `${cls.id} ${column.key}`,
      );
      assert.ok(levels.length > 0 && levels.every((level: number) => level >= 1 && level <= 20));
    }
  }
  for (const feature of classFeatures) {
    for (const bonus of feature.grants?.speedBonuses ?? []) {
      if (bonus.column === undefined) continue;
      const owner = classes.find((cls) => cls.id === feature.classId);
      assert.ok(
        owner?.tableColumns?.some((column: UncheckedJsonObject) => column.key === bonus.column),
        `${feature.id} reads ${bonus.column}`,
      );
    }
  }
});

void test("class Weapon Mastery features offer the class table's slots from eligible weapons", () => {
  const weapons = ALL.map((r) => r.rec).filter((r) => r.kind === "weapon");
  const weaponIds = (eligible: (weapon: UncheckedJsonObject) => boolean): string[] =>
    weapons
      .filter(eligible)
      .map((weapon) => weapon.id as string)
      .sort(compareText);
  // An omitted pool offers every weapon record: the Simple or Martial rule.
  const pools: Record<string, string[]> = {
    barbarian: weaponIds((weapon) => weapon.range === "melee"),
    rogue: weaponIds(
      (weapon) =>
        weapon.category === "simple" ||
        weapon.properties.includes("finesse") ||
        weapon.properties.includes("light"),
    ),
  };
  for (const cls of classes) {
    const choices = classFeatures
      .filter((feature) => feature.classId === cls.id)
      .flatMap((feature) =>
        (feature.grants?.choices ?? [])
          .filter((choice: UncheckedJsonObject) => choice.type === "weaponMastery")
          .map((choice: UncheckedJsonObject) => ({ feature, choice })),
      );
    const mastery = cls.weaponMastery ?? { count: 0 };
    if (mastery.count === 0) {
      assert.deepEqual(choices, [], `${cls.id} has no Weapon Mastery column`);
      continue;
    }
    assert.equal(choices.length, 1, `${cls.id} needs one Weapon Mastery choice`);
    const { feature, choice } = choices[0];
    assert.equal(feature.level, 1, feature.id);
    assert.equal(choice.count, mastery.count, feature.id);
    const steps = mastery.progression ?? [];
    assert.deepEqual(
      choice.countByLevel,
      steps.length === 0
        ? undefined
        : Object.fromEntries([
            ["1", mastery.count],
            ...steps.map((step: UncheckedJsonObject) => [String(step.level), step.count]),
          ]),
      `${feature.id} must follow the class Weapon Mastery column`,
    );
    assert.deepEqual(
      choice.from && [...choice.from].sort(compareText),
      pools[cls.id],
      `${feature.id} weapon pool`,
    );
    assert.equal(choice.changeOn, "longRest", feature.id);
  }
  const barbarian = classes.find((cls) => cls.id === "barbarian")!;
  const primal = classFeatures.find((feature) => feature.id === "barbarian-primal-knowledge")!;
  assert.deepEqual(primal.grants?.choices, [
    {
      id: "barbarian-primal-knowledge-skill",
      type: "skillProficiency",
      count: 1,
      from: barbarian.startingProficiencies.skills.from,
    },
  ]);
});

test("record text has no UTF-8 decoded as Windows-1252", () => {
  // "â€™" and similar runs appear when a UTF-8 source was read as cp1252.
  const mojibake = /â€|Ã[\u0080-¿]|Â[ -¿]/;
  const damaged = ALL.filter((r) => mojibake.test(JSON.stringify(r.rec))).map((r) => r.path);
  assert.deepEqual(damaged, []);
});

test("spell casting times use one spelling and carry ritual casting in `ritual`", () => {
  // The sheet tags Action, Bonus Action and Reaction; longer times read "1 minute".
  const start = /^(?:Action|Bonus Action|Reaction|\d+ (?:minute|hour)s?)(?=$|[ ,])/;
  const cut = /\b(?:the|a|an|by|of|to|with)$/;
  const bad = ALL.filter((r) => r.rec.kind === "spell")
    .map((r) => r.rec)
    .filter((spell) => {
      const time = String(spell.castingTime ?? "");
      return !start.test(time) || /\bor ritual$/i.test(time) || cut.test(time);
    })
    .map((spell) => `${spell.id}: ${spell.castingTime}`);
  assert.deepEqual(bad, []);
});

void test("equipment: numeric weights agree with the display weight", () => {
  const pounds = (display: string): number => {
    if (display === "—") return 0;
    // Ammunition is weighed by the amount it is sold in; weightLb is one piece's.
    const many = /^(.+) for (\d+)$/.exec(display);
    if (many) return pounds(many[1]!) / Number(many[2]);
    const match = /^(\d+(?:,\d{3})*|1\/2|1\/4|1½) lb\.$/.exec(display);
    assert.ok(match, `unparsed weight ${display}`);
    if (match[1] === "1½") return 1.5;
    return match[1] === "1/2"
      ? 0.5
      : match[1] === "1/4"
        ? 0.25
        : Number(match[1]!.replace(/,/g, ""));
  };
  for (const { rec, path } of ALL) {
    if (typeof rec.weight === "string")
      assert.equal(rec.weightLb, pounds(rec.weight), `${path}: weightLb`);
    else if (rec.weightLb !== undefined) assert.equal(rec.weightLb, 0, `${path}: weight display`);
    if (rec.container !== undefined)
      assert.ok(typeof rec.weightLb === "number", `${path}: a container needs its own weight`);
  }
  const byId = (kind: string, id: string): UncheckedJsonObject =>
    ALL.find(({ rec }) => rec.kind === kind && rec.id === id)!.rec;
  assert.deepEqual(byId("gear", "backpack").container, { capacityLb: 30 });
  assert.deepEqual(byId("magic-item", "bag-of-holding").container, {
    capacityLb: 500,
    weightless: true,
  });
  assert.equal(byId("gear", "ammunition").weightLb, undefined);
});

void test("magic gear: every baseItem names records of its kind", () => {
  // The Engine resolves a magic item's base from these fields; a declaration
  // that matches no record would leave the item with no weapon or armor.
  const schema = parseJsonFixture(
    readFileSync(new URL("../contracts/rule-record.schema.json", import.meta.url), "utf8"),
  );
  const item = schema.allOf.find(
    (entry: UncheckedJsonObject) => entry.if.properties.kind.const === "magic-item",
  );
  assert.deepEqual(item.then.properties.baseItem, { $ref: "#/$defs/baseItem" });
  const lists = (value: unknown): string[] => (Array.isArray(value) ? value : []);
  const recordKind = (kind: string): string => (kind === "ammunition" ? "gear" : kind);
  const declared: Record<string, string[]> = {};
  for (const { rec, path } of ALL) {
    const base = rec.baseItem;
    if (base === undefined) continue;
    assert.equal(rec.kind, "magic-item", `${path}: only magic items have a base`);
    if (base.bonus !== undefined)
      assert.notEqual(rec.characterMechanics, "narrative", `${path}: a bonus is mechanical`);
    const matches = ALL.map((entry) => entry.rec).filter((candidate) => {
      if (base.kind === "ammunition" && !candidate.ammunitionType) return false;
      if (candidate.kind !== recordKind(base.kind)) return false;
      const armorType = String(candidate.armorType ?? "");
      if (base.kind === "armor" && !["light", "medium", "heavy", "shield"].includes(armorType))
        return false;
      if (base.ids) return lists(base.ids).includes(candidate.id);
      return (
        !lists(base.except).includes(candidate.id) &&
        (!base.categories || lists(base.categories).includes(candidate.category)) &&
        (!base.ranges || lists(base.ranges).includes(candidate.range)) &&
        (!base.armorTypes || lists(base.armorTypes).includes(armorType)) &&
        lists(base.properties).every((property) => lists(candidate.properties).includes(property))
      );
    });
    for (const id of [...lists(base.ids), ...lists(base.except)])
      assert.ok(
        ALL.some(({ rec: other }) => other.kind === recordKind(base.kind) && other.id === id),
        `${path}: ${base.kind} ${id} does not exist`,
      );
    assert.ok(matches.length > 0, `${path}: no ${base.kind} matches its baseItem`);
    declared[rec.id] = matches.map((match) => String(match.id)).sort(compareText);
  }
  // Every magic weapon, armor, ammunition and staff has a base.
  for (const { rec, path } of ALL) {
    const itemType = String(rec.itemType ?? "");
    if (rec.kind !== "magic-item") continue;
    if (/^(?:Weapon|Armor) \(|^Staff$/.test(itemType))
      assert.ok(declared[String(rec.id)], `${path}: ${itemType} needs a baseItem`);
  }
  // Every weapon that needs ammunition names a type that some gear is.
  const types = new Set(
    ALL.filter(({ rec }) => rec.kind === "gear").map(({ rec }) => rec.ammunitionType),
  );
  for (const { rec, path } of ALL)
    if (rec.kind === "weapon" && lists(rec.properties).includes("ammunition"))
      assert.ok(rec.ammunitionType && types.has(rec.ammunitionType), `${path}: ammunitionType`);
  assert.deepEqual(declared["ammunition-1-2-or-3"], [
    "arrows",
    "bolts",
    "bullets-firearm",
    "bullets-sling",
    "needles",
  ]);
  assert.deepEqual(declared["elven-chain"], ["chain-mail", "chain-shirt"]);
  assert.deepEqual(declared["staff-of-power"], ["quarterstaff"]);
  assert.ok(!declared["mithral-armor"]!.includes("hide-armor"));
  assert.ok(!declared["flame-tongue"]!.includes("longbow"));
  assert.deepEqual(declared["shield-1-2-or-3"], ["shield"]);
  assert.ok(declared["weapon-1-2-or-3"]!.includes("longsword"));
  assert.ok(declared["armor-1-2-or-3"]!.includes("plate-armor"));
  assert.ok(!declared["armor-1-2-or-3"]!.includes("shield"));
});

void test("data: rules text does not restate structured fields (SCHEMA.md, Rules text and lore)", () => {
  const plain = (value: string): string =>
    value
      .toLowerCase()
      .replace(/[*_’']/g, "")
      .replace(/\s+/g, " ")
      .trim();
  const restated: Record<string, RegExp> = {
    spell: /^\*\*(?:Casting Time|Range|Components|Duration):\*\*/m,
    // Only the opening line: variant entries inside a record keep their own type lines.
    "magic-item":
      /^\*(?:Wondrous Item|Armor|Weapon|Ring|Rod|Staff|Wand|Potion|Scroll)\b[^*\n]*\*\n/,
    weapon: /^\*\*(?:Damage|Properties|Mastery):\*\*/m,
    armor: /^\*\*(?:Armor Class|Strength|Stealth):\*\*/m,
    species: /^\s*(?:- )?\*{0,2}(?:Creature Type|Size|Speed):\*{0,2} /m,
    background: /^\*\*(?:Ability Scores|Feat|Skill Proficiencies|Tool Proficienc(?:y|ies)):\*\*/m,
  };
  const bad: string[] = [];
  for (const { rec, path } of ALL) {
    if (typeof rec.text !== "string") continue;
    const heading = /^#{1,3}\s+(.+?)\s*$/m.exec(rec.text.trimStart());
    if (heading?.index === 0 && plain(heading[1]!) === plain(String(rec.name)))
      bad.push(`${path}: title heading`);
    if (restated[rec.kind]?.test(rec.text)) bad.push(`${path}: restated fields`);
    if (/\[Area of Effect\](?!\()/.test(rec.text) && rec.kind !== "rule")
      bad.push(`${path}: bare [Area of Effect] tag`);
    if (rec.lore !== undefined && (typeof rec.lore !== "string" || !rec.lore.trim()))
      bad.push(`${path}: empty lore`);
  }
  assert.deepEqual(bad, []);
});

test("IDs follow the open names", () => {
  const hyphenated = (name: string): string => slug(name.replace(/['’]/gu, "-"));
  const joined = (name: string): string => slug(name.replace(/['’]/gu, ""));
  const composed = new Set(["feature", "rule", "ruleset", "skill", "book"]);
  const wrong = ALL.map((r) => r.rec)
    .filter((rec) =>
      composed.has(String(rec.kind))
        ? /^(?:phb|dmg|mm)-/u.test(String(rec.id))
        : ![hyphenated(String(rec.name)), joined(String(rec.name))].includes(String(rec.id)),
    )
    .map((rec) => `${rec.kind}:${rec.id} (${rec.name})`);
  assert.deepEqual(wrong, []);
});
