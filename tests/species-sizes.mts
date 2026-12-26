import assert from "node:assert/strict";
import { test } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseJsonFixture, type UncheckedJsonObject } from "./fixture-types.ts";

const root = fileURLToPath(new URL("../data/", import.meta.url));
const species: UncheckedJsonObject[] = readdirSync(root, { recursive: true, encoding: "utf8" })
  .filter((path) => /[\\/]species[\\/].*\.json$/u.test(path))
  .map((path) => parseJsonFixture(readFileSync(join(root, path), "utf8")));
const selectable = ["human", "tiefling"];

void test("every source-defined species size alternative has explicit mechanical options", () => {
  assert.deepEqual(
    species
      .filter((record) => record.sizeOptions)
      .map((record) => record.id)
      .sort((left: string, right: string) => left.localeCompare(right)),
    selectable.sort((left: string, right: string) => left.localeCompare(right)),
  );
  for (const record of species) {
    if (selectable.includes(record.id)) {
      assert.deepEqual(
        [...record.sizeOptions].sort((left: string, right: string) => left.localeCompare(right)),
        ["Medium", "Small"],
        record.id,
      );
      assert.equal(record.sizeOptions.join(" or "), record.size, record.id);
      assert.equal(
        record.grants?.choices?.some((choice: UncheckedJsonObject) => choice.id === "size") ??
          false,
        false,
        "size choice identity is reserved by sizeOptions",
      );
    } else {
      assert.ok(["Small", "Medium"].includes(record.size), record.id);
      assert.equal(record.sizeOptions, undefined, record.id);
    }
  }
});
