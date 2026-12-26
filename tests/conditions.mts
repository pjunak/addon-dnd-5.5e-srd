import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseJsonFixture, type UncheckedJsonObject } from "./fixture-types.ts";
const read = (path: string): UncheckedJsonObject =>
  parseJsonFixture(readFileSync(new URL("../" + path, import.meta.url), "utf8"));

void test("condition facts follow published 2024 rules without changing record or book identity", () => {
  const record = read("data/srd/rules/conditions-conditions.json");
  assert.equal(record.kind, "rule");
  assert.equal(record.book, "srd");
  assert.equal(
    read("data/srd/rulesets/dnd-2024.json").constants.character.conditionRules,
    record.id,
  );
  const definitions = record.conditionDefinitions,
    byID = Object.fromEntries(definitions.map((d: UncheckedJsonObject) => [d.id, d]));
  assert.equal(definitions.length, 15);
  assert.equal(Object.keys(byID).length, 15);
  const properties = read("contracts/rule-record.schema.json").properties.conditionDefinitions.items
    .properties;
  for (const definition of definitions) {
    assert.ok(definition.name && definition.summary);
    for (const key of Object.keys(definition)) assert.ok(key in properties, key);
    assert.equal(definition.maximumLevel, definition.id === "exhaustion" ? 6 : 1);
    assert.equal(definition.reduceOnLongRest, definition.id === "exhaustion" ? true : undefined);
  }
  assert.equal(byID.exhaustion.d20PenaltyPerLevel, 2);
  assert.equal(byID.exhaustion.speedPenaltyPerLevel, 5);
  assert.equal(byID.exhaustion.terminalLevel, 6);
  assert.equal(byID.stunned.speedZero, undefined, "2024 Stunned does not stop movement");
  assert.equal(byID.prone.speedZero, undefined, "Crawling is not zero Speed");
  assert.deepEqual(
    definitions
      .filter((d: UncheckedJsonObject) => d.speedZero)
      .map((d: UncheckedJsonObject) => d.id),
    ["grappled", "paralyzed", "petrified", "restrained", "unconscious"],
  );
  assert.doesNotMatch(record.text, /exceeds 10|Spell Save DCs Affected/);
  // Roll facts cover only the character's own rolls that each summary states.
  assert.deepEqual(byID.poisoned.rolls, [
    { on: "attack", mode: "disadvantage" },
    { on: "check", mode: "disadvantage" },
  ]);
  assert.deepEqual(byID.restrained.rolls[1], {
    on: "save",
    mode: "disadvantage",
    abilities: ["DEX"],
  });
  assert.ok(byID.frightened.rolls.every((roll: UncheckedJsonObject) => roll.when));
  assert.deepEqual(
    definitions.filter((d: UncheckedJsonObject) => d.rolls).map((d: UncheckedJsonObject) => d.id),
    [
      "blinded",
      "frightened",
      "grappled",
      "incapacitated",
      "invisible",
      "poisoned",
      "prone",
      "restrained",
    ],
  );
  // Incapacitated, and each condition that includes it, ends Concentration.
  assert.deepEqual(
    definitions
      .filter((d: UncheckedJsonObject) => d.endsConcentration)
      .map((d: UncheckedJsonObject) => d.id),
    ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"],
  );
  const rollKeys = Object.keys(properties.rolls.items.properties);
  for (const definition of definitions)
    for (const roll of definition.rolls ?? [])
      for (const key of Object.keys(roll)) assert.ok(rollKeys.includes(key), key);
});
