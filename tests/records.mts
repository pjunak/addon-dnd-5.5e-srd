import assert from "node:assert/strict";
import { test } from "node:test";
import type { RuleRecord } from "../src/records.ts";
import { compiledBrowse, compiledRecords } from "./compiled-modules.ts";

const { normalizeSearch } = compiledRecords;
const { emptySelection, selectedRecords } = compiledBrowse;

const records: RuleRecord[] = [
  { id: "shield", kind: "spell", name: "Shield", book: "phb", text: "Invisible protection" },
  { id: "fireball", kind: "spell", name: "Fireball", book: "phb", text: "A fiery explosion" },
  { id: "shield", kind: "armor", name: "Shield", book: "phb" },
  { id: "zlutocerny", kind: "rule", name: "Žlutočerný test", book: "dmg" },
];

void test("browse query is kind-aware, accent-insensitive, and deterministic", () => {
  assert.equal(normalizeSearch("  ŽLUTOČERNÝ  "), "zlutocerny");
  assert.equal(normalizeSearch("Thieves’ Tools"), normalizeSearch("Thieves' Tools"));
  assert.deepEqual(
    selectedRecords(records, { ...emptySelection("spell"), search: "fiery" }).map(
      (record: RuleRecord) => record.id,
    ),
    ["fireball"],
  );
  assert.deepEqual(
    selectedRecords(records, { ...emptySelection(), search: "shield" }).map(
      (record: RuleRecord) => `${record.kind}:${record.id}`,
    ),
    ["armor:shield", "spell:shield"],
  );
});
