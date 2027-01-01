import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { parseJsonFixture, type UncheckedJsonObject } from "./fixture-types.ts";
const data = new URL("../data/", import.meta.url);
const record = (path: string): UncheckedJsonObject =>
  parseJsonFixture(readFileSync(new URL(path, data), "utf8"));

void test("body placement declarations are bounded source facts with separate mechanics", () => {
  const schema = parseJsonFixture(
    readFileSync(new URL("../contracts/rule-record.schema.json", import.meta.url), "utf8"),
  ).properties.bodyPlacements;
  assert.equal(schema.uniqueItems, true);
  assert.equal(schema.minItems, 1);
  const counts: Record<string, number> = {};
  for (const path of readdirSync(data, { recursive: true, encoding: "utf8" }).filter((p) =>
    p.endsWith(".json"),
  )) {
    const row = record(path.replaceAll("\\", "/"));
    if (!row.bodyPlacements) continue;
    assert.ok(["armor", "gear", "magic-item"].includes(row.kind), path);
    assert.ok(
      Array.isArray(row.bodyPlacements) &&
        row.bodyPlacements.length > 0 &&
        row.bodyPlacements.length <= schema.maxItems,
      path,
    );
    assert.equal(new Set(row.bodyPlacements).size, row.bodyPlacements.length, path);
    for (const value of row.bodyPlacements) assert.ok(schema.items.enum.includes(value), path);
    counts[row.book] = (counts[row.book] ?? 0) + 1;
  }
  assert.deepEqual(counts, { srd: 107 });
  assert.deepEqual(record("srd/magic-items/goggles-of-night.json").bodyPlacements, ["face"]);
  assert.equal(
    record("srd/magic-items/eyes-of-minute-seeing.json").characterMechanics,
    undefined,
    "Placement cannot claim complete item mechanics",
  );
  assert.deepEqual(record("srd/magic-items/ring-of-protection.json").bodyPlacements, ["other"]);
  assert.deepEqual(record("srd/magic-items/amulet-of-health.json").bodyPlacements, ["neck"]);
  assert.deepEqual(record("srd/magic-items/wings-of-flying.json").bodyPlacements, ["shoulders"]);
  assert.deepEqual(record("srd/armor/plate-armor.json").bodyPlacements, ["body"]);
  assert.deepEqual(record("srd/gear/travelers-clothes.json").bodyPlacements, ["body"]);
  for (const path of [
    "srd/armor/shield.json",
    "srd/gear/holy-symbol.json",
    "srd/magic-items/animated-shield.json",
    "srd/magic-items/bag-of-devouring.json",
    "srd/magic-items/bowl-of-commanding-water-elementals.json",
  ]) {
    assert.equal(
      record(path).bodyPlacements,
      undefined,
      "Misleading tags must not establish placement: " + path,
    );
  }
  assert.ok(
    schema.items.enum.includes("legs"),
    "Other providers can declare trousers or greaves without invented catalog items",
  );
});
