import assert from "node:assert/strict";
import { test } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RuleRecord } from "../src/records.ts";
import { catalogI18n } from "./catalog-i18n.ts";
import { compiledI18n, compiledPreview } from "./compiled-modules.ts";
import { parseJsonFixture } from "./fixture-types.ts";

const { recordPreview, rulesBody } = compiledPreview;
const root = fileURLToPath(new URL("../data/", import.meta.url));
const records = readdirSync(root, { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith(".json"))
  .map((path) => parseJsonFixture(readFileSync(join(root, path), "utf8")) as RuleRecord)
  .filter((record) => record.kind !== "i18n");
const index = new Map(records.map((record) => [`${record.kind}:${record.id}`, record]));
const lookup = (kind: string, id: string): RuleRecord | undefined => index.get(`${kind}:${id}`);
const english = compiledI18n.translator(catalogI18n("en"));
const card = (kind: string, id: string, t = english) => recordPreview(lookup(kind, id)!, lookup, t);
const facts = (items: readonly { label: string; value: string; note?: string }[] | undefined) =>
  Object.fromEntries(
    (items ?? []).map((item) => [
      item.label,
      item.note ? `${item.value} (${item.note})` : item.value,
    ]),
  );

void test("every record's card stays within the wiki-links.v1 preview limits", () => {
  const plain = (value: unknown, max: number): boolean =>
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= max &&
    /^\P{Cc}+$/u.test(value);
  for (const record of records) {
    const preview = recordPreview(record, lookup, english);
    const where = `${record.kind}:${record.id}`;
    const size = Buffer.byteLength(JSON.stringify({ contractVersion: "wiki-links.v1", preview }));
    assert.ok(size <= 48_000, `${where}: ${size} bytes`);
    assert.ok(plain(preview.title, 200), where);
    for (const [key, max] of [
      ["kind", 80],
      ["subtitle", 300],
      ["footnote", 120],
    ] as const)
      assert.ok(preview[key] === undefined || plain(preview[key], max), `${where}: ${key}`);
    for (const [key, max] of [
      ["tiles", 12],
      ["scores", 12],
      ["pairs", 16],
      ["steps", 40],
    ] as const) {
      const list = preview[key] ?? [];
      assert.ok(list.length <= max, `${where}: ${key}`);
      for (const item of list)
        assert.ok(
          plain(item.label, 60) &&
            plain(item.value, 1_000) &&
            (item.note === undefined || plain(item.note, 120)),
          `${where}: ${key} ${item.label}`,
        );
    }
    assert.ok((preview.badges ?? []).length <= 8, where);
    for (const badge of preview.badges ?? []) assert.ok(plain(badge.label, 60), where);
    assert.ok(preview.body === undefined || preview.body.length <= 12_000, where);
  }
});

void test("a spell card puts its header in tiles and keeps the rules", () => {
  const fireball = card("spell", "fireball");
  assert.equal(fireball.subtitle, "Level 3 · Evocation");
  assert.deepEqual(facts(fireball.tiles), {
    "Casting Time": "Action",
    Range: "150 feet",
    Components: "V, S, M",
    Duration: "Instantaneous",
  });
  assert.equal(facts(fireball.pairs)["Material"], "a ball of bat guano and sulfur");
  assert.match(fireball.body ?? "", /^A bright streak/u);
  assert.match(fireball.body ?? "", /\*\*8d6 Fire damage\*\*/u);
  assert.equal(fireball.more, false);
  // A reaction's trigger is the casting time's note, not part of the tile value.
  const shield = card("spell", "shield");
  assert.match(facts(shield.tiles)["Casting Time"]!, /^Reaction \(which you take when/u);
});

void test("a monster card shows the stat block: tiles, scores, statistics, traits and actions", () => {
  const aboleth = card("monster", "aboleth");
  assert.equal(aboleth.subtitle, "Large Aberration, Lawful Evil");
  assert.deepEqual(facts(aboleth.tiles), {
    "Armor Class": "17",
    "Hit Points": "150 (20d10 + 40)",
    Speed: "10 ft., Swim 40 ft.",
    "Challenge Rating": "10 (XP 5,900; PB +4)",
  });
  assert.deepEqual(
    aboleth.scores?.map((score) => `${score.label} ${score.value}`),
    ["STR +5", "DEX -1", "CON +2", "INT +4", "WIS +2", "CHA +4"],
  );
  assert.equal(facts(aboleth.pairs)["Senses"], "Darkvision 120 ft.; Passive Perception 20");
  assert.match(aboleth.body ?? "", /\*\*\*Amphibious\.\*\*\* The aboleth can breathe/u);
  assert.match(aboleth.body ?? "", /Multiattack/u);
  assert.doesNotMatch(aboleth.body ?? "", /Saving Throws|Primordial horror|drowned caverns/u);
  assert.equal(aboleth.more, false);
});

void test("equipment, class, subclass and species cards come from their fields", () => {
  const longbow = card("weapon", "longbow");
  assert.equal(longbow.subtitle, "Martial · Ranged");
  assert.equal(
    facts(longbow.pairs)["Properties"],
    "[[Ammunition|rule:phb-weapon-property-ammunition]] (150/600 ft.; Arrow), " +
      "[[Heavy|rule:phb-weapon-property-heavy]], [[Two-Handed|rule:phb-weapon-property-two-handed]]",
  );
  assert.equal(longbow.body, undefined);
  // Mastery and properties open their definitions; the price sits in the corner.
  const staffWeapon = card("weapon", "quarterstaff");
  assert.deepEqual(facts(staffWeapon.tiles), {
    Damage: "1d6 bludgeoning (1d8)",
    "Weapon Mastery": "[[Topple|rule:phb-weapon-mastery-topple]]",
    Weight: "4 lb.",
  });
  assert.equal(staffWeapon.footnote, "Cost: 2 SP");
  const topple = card("rule", "phb-weapon-mastery-topple");
  assert.equal(topple.subtitle, "Weapon Mastery");
  assert.match(topple.body ?? "", /^If you hit a creature with this weapon, you can force/u);
  assert.equal(card("rule", "phb-weapon-property-heavy").body?.includes("Improvised"), false);
  const parchment = card("gear", "parchment");
  assert.equal(parchment.tiles, undefined);
  assert.equal(parchment.footnote, "Cost: 1 SP");
  assert.equal("source" in parchment, false);
  const staff = card("magic-item", "staff-of-power");
  assert.deepEqual(staff.badges, [
    { label: "Very Rare", tone: "special" },
    { label: "Requires Attunement", tone: "accent" },
  ]);
  assert.equal(facts(staff.pairs)["Attunement"], "Sorcerer / Warlock / Wizard");
  const fighter = card("class", "fighter");
  assert.equal(facts(fighter.tiles)["Hit Die"], "d10");
  assert.equal(fighter.steps?.length, 20);
  assert.deepEqual(fighter.steps?.[0], {
    label: "1",
    value: "Fighting Style, Second Wind, Weapon Mastery",
  });
  assert.equal(fighter.body, undefined);
  assert.equal(
    card("subclass", "champion").steps?.[0]?.value,
    "Improved Critical, Remarkable Athlete",
  );
  const elf = card("species", "elf");
  assert.equal(elf.subtitle, "Humanoid");
  assert.deepEqual(facts(elf.tiles), {
    Size: "Medium",
    Speed: "30 ft.",
    Senses: "Darkvision 60 ft.",
  });
});

void test("the body runs headings in, stops at a paragraph and says when there is more", () => {
  assert.deepEqual(
    rulesBody("# Thing\n\n### Darkvision\n\nYou see.\n\n## Actions\n\nText.", "Thing", 100),
    {
      body: "***Darkvision.*** You see.\n\n## Actions\n\nText.",
      cut: false,
    },
  );
  const long = rulesBody("First paragraph.\n\nSecond paragraph that does not fit.", "X", 20);
  assert.deepEqual(long, { body: "First paragraph.", cut: true });
  const sentence = rulesBody("One. Two. Three is long.", "X", 10);
  assert.deepEqual(sentence, { body: "One. Two. …", cut: true });
  const rule = card("rule", "phb-guide-combat");
  assert.equal(rule.more, true);
});

void test("tables and their captions stay on the page", () => {
  assert.deepEqual(
    rulesBody(
      "Pick one.\n\n##### Focuses\n\n| Focus | Cost |\n| --- | --- |\n| Orb | 20 GP |\n\nThen cast.",
      "X",
      1_000,
    ),
    { body: "Pick one.\n\nThen cast.", cut: true },
  );
  const focus = card("gear", "arcane-focus");
  assert.match(focus.body ?? "", /^An Arcane Focus .* Spellcasting Focus\.$/u);
  assert.equal(focus.more, true);
});

void test("cards follow the interface language", () => {
  const czech = card("spell", "fireball", compiledI18n.translator(catalogI18n("cs")));
  assert.equal(czech.kind, "Kouzlo");
  assert.ok(czech.tiles?.some((tile) => tile.label === "Doba sesílání"));
});
