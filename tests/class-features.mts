// Class feature mechanics over the REAL data/ tree: every structured link a
// class, subclass or feature declares names something that exists, so a
// renamed resource or activation cannot silently stop working on the sheet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJsonFixture, type UncheckedJsonObject } from "./fixture-types.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const records: { rec: UncheckedJsonObject; path: string }[] = [];
(function walk(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith(".json"))
      records.push({
        rec: parseJsonFixture(readFileSync(full, "utf8")),
        path: relative(ROOT, full),
      });
  }
})(ROOT);
const ofKind = (kind: string): UncheckedJsonObject[] =>
  records.filter(({ rec }) => rec.kind === kind).map(({ rec }) => rec);
const ids = (kind: string): Set<string> => new Set(ofKind(kind).map((rec) => rec.id));
const spells = ids("spell");
const skills = new Set(ofKind("skill").map((rec) => rec.id));
const compareText = (left: string, right: string): number => left.localeCompare(right);

/** A class's own records: the class, its subclasses and its features. */
function classScope(classId: string): UncheckedJsonObject[] {
  return [
    ...ofKind("class").filter((rec) => rec.id === classId),
    ...ofKind("subclass").filter((rec) => rec.classId === classId),
    ...ofKind("feature").filter((rec) => rec.classId === classId),
  ];
}

/** grants plus every choice-package branch, which merge into grants. */
function grantBlocks(rec: UncheckedJsonObject): UncheckedJsonObject[] {
  const grants = rec.grants ?? {};
  const branches = (grants.choicePackages ?? []).flatMap((pkg: UncheckedJsonObject) =>
    Object.values(pkg.options ?? {}),
  );
  return [grants, ...branches];
}

function activations(rec: UncheckedJsonObject): UncheckedJsonObject[] {
  return [
    ...(rec.activations ?? []),
    ...grantBlocks(rec).flatMap((block) => block.activations ?? []),
  ];
}

const resourceKey = (value: unknown): string =>
  typeof value === "string" ? value : String((value as UncheckedJsonObject | undefined)?.key ?? "");

void test("class features: activations and spells spend resources their class declares", () => {
  const bad: string[] = [];
  for (const cls of ofKind("class")) {
    const scope = classScope(cls.id);
    const keys = new Set<string>();
    for (const rec of scope) {
      for (const resource of rec.classResources ?? []) keys.add(resource.key);
      for (const block of grantBlocks(rec))
        for (const resource of block.resources ?? []) keys.add(resource.key);
    }
    for (const rec of scope) {
      for (const activation of activations(rec))
        if (activation.resource !== undefined && !keys.has(resourceKey(activation.resource)))
          bad.push(
            `${rec.id}: activation ${activation.id} spends ${resourceKey(activation.resource)}`,
          );
      for (const block of [...grantBlocks(rec), { spells: rec.spells ?? [] }])
        for (const spell of block.spells ?? [])
          if (spell.resource !== undefined && !keys.has(resourceKey(spell.resource)))
            bad.push(`${rec.id}: spell grant spends ${resourceKey(spell.resource)}`);
    }
  }
  assert.deepEqual(bad, []);
});

void test("class features: extensions, while options, overrides and option prerequisites name existing records", () => {
  const bad: string[] = [];
  const features = new Map(ofKind("feature").map((rec) => [rec.id, rec]));
  for (const cls of ofKind("class")) {
    const scope = classScope(cls.id);
    const activationIds = new Set(scope.flatMap((rec) => activations(rec).map((a) => a.id)));
    const choiceIds = new Set(
      scope.flatMap((rec) =>
        grantBlocks(rec).flatMap((block) =>
          (block.choices ?? []).map((c: UncheckedJsonObject) => c.id),
        ),
      ),
    );
    for (const rec of scope) {
      for (const activation of activations(rec))
        for (const field of ["extends", "while"])
          for (const target of [activation[field] ?? []].flat())
            if (!activationIds.has(target))
              bad.push(`${rec.id}: ${field} names unknown activation ${target}`);
      for (const block of grantBlocks(rec))
        for (const override of block.choiceOverrides ?? [])
          if (!choiceIds.has(override.choiceId))
            bad.push(`${rec.id}: overrides unknown choice ${override.choiceId}`);
      const required = rec.prerequisite?.feature;
      if (required !== undefined) {
        const target = features.get(required);
        if (!target || target.category !== rec.category)
          bad.push(`${rec.id}: requires ${required}, which is not a ${rec.category} option`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

void test("class features: spell grants, record choices and advantages use known values", () => {
  const bad: string[] = [];
  const rolls = new Set(["save", "check", "initiative", "concentration", "deathSave"]);
  const abilities = new Set(["STR", "DEX", "CON", "INT", "WIS", "CHA"]);
  for (const cls of ofKind("class")) {
    for (const rec of classScope(cls.id)) {
      for (const block of [...grantBlocks(rec), { spells: rec.spells ?? [] }]) {
        for (const spell of block.spells ?? []) {
          for (const id of spell.ids ?? [])
            if (!spells.has(id)) bad.push(`${rec.id}: unknown spell ${id}`);
          if (
            spell.maxSpellLevel !== undefined &&
            spell.maxSpellLevel !== "class" &&
            typeof spell.maxSpellLevel !== "number"
          )
            bad.push(`${rec.id}: maxSpellLevel ${spell.maxSpellLevel}`);
        }
        for (const choice of block.choices ?? []) {
          if (!choice.optionKind) continue;
          const known = ids(choice.optionKind);
          for (const id of [choice.from ?? [], ...Object.values(choice.fromByLevel ?? {})].flat())
            if (!known.has(id))
              bad.push(`${rec.id}: ${choice.id} offers unknown ${choice.optionKind} ${id}`);
        }
        const advantages = [
          ...(block.advantages ?? []),
          ...activations({ activations: block.activations ?? [] }).flatMap((a) =>
            (a.modifiers ?? []).filter((m: UncheckedJsonObject) => m.target === "advantage"),
          ),
        ];
        for (const advantage of advantages) {
          if (!rolls.has(advantage.on)) bad.push(`${rec.id}: advantage on ${advantage.on}`);
          for (const skill of advantage.skills ?? [])
            if (!skills.has(skill)) bad.push(`${rec.id}: skill ${skill}`);
          for (const ability of advantage.abilities ?? [])
            if (!abilities.has(ability)) bad.push(`${rec.id}: ability ${ability}`);
        }
        for (const [mode, value] of Object.entries(block.speeds ?? {}))
          if (
            !["fly", "swim", "climb", "burrow"].includes(mode) ||
            (value !== "speed" && typeof value !== "number")
          )
            bad.push(`${rec.id}: speed ${mode}=${String(value)}`);
      }
      for (const activation of activations(rec))
        for (const modifier of activation.modifiers ?? [])
          if (modifier.target === "advantage" && !rolls.has(modifier.on))
            bad.push(`${rec.id}: activation advantage on ${modifier.on}`);
    }
  }
  assert.deepEqual(bad, []);
});

void test("class features: spellbook bonus steps rise by level and name the school their prose names", () => {
  const schools = new Set(ofKind("spell").map((rec) => rec.school));
  const bad: string[] = [];
  for (const rec of [...ofKind("class"), ...ofKind("subclass"), ...ofKind("feature")]) {
    for (const block of grantBlocks(rec)) {
      const steps = (block.spellbookBonus ?? []) as UncheckedJsonObject[];
      if (!steps.length) continue;
      steps.forEach((step, index) => {
        const previous = steps[index - 1];
        if (!Number.isInteger(step.level) || !Number.isInteger(step.count) || step.count < 1)
          bad.push(`${rec.id}: step ${JSON.stringify(step)}`);
        if (previous && (step.level <= previous.level || step.count < previous.count))
          bad.push(`${rec.id}: step at level ${step.level} does not rise`);
        if (step.school !== undefined && !schools.has(step.school))
          bad.push(`${rec.id}: unknown school ${step.school}`);
      });
      const named = new Set(steps.map((step) => step.school));
      const prose = /from the (\w+) school/.exec(String(rec.text ?? ""))?.[1];
      if (named.size !== 1 || (prose !== undefined && !named.has(prose)))
        bad.push(`${rec.id}: schools ${[...named].join(", ")} vs prose ${prose}`);
    }
  }
  assert.deepEqual(bad, []);
});

void test("monsters: every Beast declares structured speeds matching its speed text", () => {
  const bad: string[] = [];
  for (const beast of ofKind("monster").filter(
    (rec) => String(rec.creatureType).toLowerCase() === "beast",
  )) {
    const speeds = beast.speeds ?? {};
    for (const part of String(beast.speed)
      .split(",")
      .map((text) => text.trim())) {
      const match = /^(?:(walk|fly|swim|climb|burrow)\s+)?(\d+)\s*ft/i.exec(part);
      if (!match || speeds[(match[1] ?? "walk").toLowerCase()] !== Number(match[2]))
        bad.push(`${beast.id}: "${part}" vs ${JSON.stringify(speeds)}`);
    }
  }
  assert.deepEqual(bad, []);
});

void test("subclass spell tables in feature text list the structured subclass spells", () => {
  const spellIds = new Map(ofKind("spell").map((rec) => [String(rec.name).toLowerCase(), rec.id]));
  // A spell table has two columns under a class-level header; flavor roll
  // tables (Feywild Gifts) and spell-slot tables (Spellcasting) are not one.
  const header = /^\|[^|\n]*Level[^|\n]*\|[^|\n]*\|$/i;
  const row = /^\|\s*(\d+)(?:st|nd|rd|th)?\s*\|([^|\n]*)\|\s*$/gm;
  const bad: string[] = [];
  for (const feature of ofKind("feature")) {
    if (!feature.subclassId || !/spell/i.test(feature.name ?? "")) continue;
    const subclass = ofKind("subclass").find(
      (rec) => rec.id === feature.subclassId && rec.classId === feature.classId,
    );
    const steps = (subclass?.spells ?? []) as UncheckedJsonObject[];
    if (!steps.length) continue;
    const tables = String(feature.text ?? "")
      .split(/\n{2,}/)
      .filter((block) => header.test(block.split("\n", 1)[0]?.trim() ?? ""));
    // Levels without a table row (a later feature's spell) need no prose.
    for (const [, level, cell] of tables.join("\n\n").matchAll(row)) {
      const prose = cell
        .replace(/\*/g, "")
        .split(",")
        .map((name) => spellIds.get(name.trim().toLowerCase()) ?? "?" + name.trim())
        .sort(compareText);
      const data = steps
        .filter((step) => step.level === Number(level))
        .flatMap((step): string[] => step.ids)
        .sort(compareText);
      if (JSON.stringify(prose) !== JSON.stringify(data))
        bad.push(`${feature.id} level ${level}: ${prose.join(", ")} vs ${data.join(", ")}`);
    }
  }
  assert.deepEqual(bad, []);
});
