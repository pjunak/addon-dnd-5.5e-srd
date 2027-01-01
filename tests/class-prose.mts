import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Marked, type Tokens } from "marked";
import { parseJsonFixture } from "./fixture-types.ts";

const markdown = new Marked({ gfm: true, breaks: false });
const labels = [
  "Primary Ability",
  "Hit Point Die",
  "Saving Throw Proficiencies",
  "Skill Proficiencies",
  "Weapon Proficiencies",
  "Armor Training",
  "Starting Equipment",
];

for (const id of ["barbarian", "cleric", "druid", "monk", "sorcerer", "warlock", "wizard"]) {
  void test(id + " Core Traits retain readable two-column rules", async () => {
    const record = parseJsonFixture(
      await readFile(new URL("../data/srd/classes/" + id + ".json", import.meta.url), "utf8"),
    );
    const tokens = markdown.lexer(record.text);
    const title = tokens.findIndex(
      (token) => token.type === "heading" && token.text === "Core " + record.name + " Traits",
    );
    assert.ok(title >= 0, "Core Traits must have a readable section heading");
    const table = tokens.slice(title + 1).find((token) => token.type !== "space");
    assert.equal(
      table?.type,
      "table",
      "Traits must be a real table, not flattened pipe paragraphs",
    );
    assert.ok(table?.type === "table");
    const tableToken = table as Tokens.Table;
    assert.deepEqual(
      tableToken.header.map((cell) => cell.text),
      ["Trait", "Details"],
    );
    const rows = new Map(
      tableToken.rows.map((cells) => {
        assert.equal(cells.length, 2);
        assert.ok(cells[1].text.trim(), "Every trait must retain its value");
        return [cells[0].text.replaceAll("**", ""), cells[1].text];
      }),
    );
    const expected = ["druid", "monk"].includes(id) ? [...labels, "Tool Proficiencies"] : labels;
    assert.deepEqual(
      [...rows.keys()].sort((left, right) => left.localeCompare(right)),
      expected.sort((left: string, right: string) => left.localeCompare(right)),
    );
    assert.equal(rows.size, tableToken.rows.length, "No duplicate or dropped traits");
    assert.equal(
      rows.get("Hit Point Die"),
      record.hitDie.toUpperCase() + " per " + record.name + " level",
    );
    assert.match(rows.get("Starting Equipment")!, /^Choose A or B: \(A\) .+; or \(B\) \d+ GP$/u);
    if (id === "monk")
      assert.equal(
        rows.get("Tool Proficiencies"),
        "Choose one type of Artisan's Tools or Musical Instrument (see Equipment)",
      );
    if (id === "druid") assert.equal(rows.get("Tool Proficiencies"), "Herbalism Kit");
    assert.ok(
      tokens.some((token) => token.type === "heading" && /^Becoming an? /u.test(token.text)),
      "The following class instructions remain present",
    );
    assert.doesNotMatch(record.text, /^\s*\|\s*$/mu, "No stranded pipe-only paragraphs");
    const progression = tokens.filter(
      (token) => token.type === "table" && token.header[0].text === "Level",
    ) as Tokens.Table[];
    assert.equal(progression.length, 1);
    for (const table of progression) {
      assert.deepEqual(
        table.rows.map((row) => Number(row[0].text)),
        Array.from({ length: 20 }, (_, i) => i + 1),
        "Every source progression level remains readable",
      );
      assert.ok(
        table.rows.every(
          (row) => row.length === table.header.length && row.every((cell) => cell.text.trim()),
        ),
      );
    }
  });
}
