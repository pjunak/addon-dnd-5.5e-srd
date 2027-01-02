# Record schemas

The canonical shape of every content record. Compatible headless rules engines
consume these through the generic `dnd5e.rules-data` service. Current runtime
semantics are documented by the sibling `addon-dnd-engine` repository.

The record files are the truth. Keep this document and the provider integrity
tests synchronized whenever a structured field changes.

## Character engine fields

The complete `constants.character` profile declares `maximumLevel`,
`minimumHpGain`, `standardArray`, `rollDice`, `rollSides`, `rollKeep`,
`distanceUnit` and `uniqueAttunement`. These govern creation, per-level HP,
recorded dice and duplicate attunement. The D&D 2024 profile is
`rulesetVersion` 4, the first version the Engine accepts.

Magic items may declare `characterEffects: [{target, key?, mode, value, limit?}]`. The
engine's [typed effects contract](../../addon-dnd-engine/contract/README.md)
owns the vocabulary. `characterMechanics` says how much of the item the record
expresses: `"complete"` for everything that changes the sheet's numbers, and
`"narrative"` for an item that changes none and declares no effects. Without
it, the declared part applies and the sheet tells the player that the rest is
in the item's text. Declare what the item always does while it is in effect;
leave anything conditional or rolled to the text.

A magic item may also declare `grants` for what fixed numbers cannot
express. The grants reuse the feature vocabulary, limited to an allowlist the
Engine's [item grants contract](../../addon-dnd-engine/contract/README.md#item-grants)
owns; any other field or key makes the item's source need correction:

- `advantages`: `on`, `mode`, `abilities`, `skills`, `when`.
- `castingAbility`: `{fixed}` or `{id, choose}`.
- `resources`: `key`, `name`, `fixed` (1–100), `recharge` (`short`, `long` or
  a list of `{on, amount}`, where `on` may be `dawn` and `amount` a roll such as
  `{"roll": "1d6+1"}`; an empty list never recharges).
- `spells`: `ids`, or `id` + `choose` + a numeric `spellLevel`/`maxSpellLevel`
  + `from`. A leveled spell needs `resource` (one of the item's own keys, or
  `{key, cost}`) or `atWill`; cantrips need neither. `ids` may add the item's
  own `castAtLevel` and `saveDC`. No `free`,
  `alwaysPrepared`, `classId`, `maxSpellLevel: "class"` or `levelReplacements`.
- `activations`: `id`, `name`, `condition`, `modifiers` targeting `advantage`,
  `sense`, `senseBonus`, `flySpeed` (and the other speeds), `resistance`,
  `conditionImmunity` or `damageImmunity`. No `extends`, `while`, `exclusiveGroup` or `resource`.
- `resistances`, `damageImmunities`, `conditionImmunities`, `languages`.
- `speeds`: `fly`, `swim`, `climb`, `burrow`, in feet or `"speed"`.
- `senses` and `senseBonuses` in feet.
- `acBonuses`: `add`, `requires`; `acFormulas`: `id`, `name`, `base`,
  `addAbilities`, `requires` (an Armor Class without armor).
- `conditions`: `{id, name, summary}`, a condition the item grants; its level
  on the sheet is the number of active items granting it.

Local IDs and keys are kebab-case. An equipped item's uses, picks and toggles
belong to its inventory instance, and its spells never use spell slots:

```jsonc
"characterMechanics": "complete",
"grants": {
  "resources": [{ "key": "uses", "name": "Divine Guidance", "fixed": 1, "recharge": "long" }],
  "spells": [{ "ids": ["bless"], "resource": "uses" }],
  "castingAbility": { "id": "casting", "choose": ["INT", "WIS", "CHA"] },
  "conditions": [{ "id": "fate-touched", "name": "Fate-Touched", "summary": "…" }]
}
```

Charges are one resource with a spell entry per level the item casts it at:

```jsonc
"grants": {
  "resources": [{ "key": "charges", "name": "Charges", "fixed": 7,
    "recharge": [{ "on": "dawn", "amount": { "roll": "1d6+1" } }] }],
  "spells": [
    { "ids": ["fireball"], "resource": "charges", "saveDC": 15 },
    { "ids": ["fireball"], "resource": { "key": "charges", "cost": 2 }, "castAtLevel": 4, "saveDC": 15 }
  ]
}
```

An item that comes in several kinds lists them in `variants`, and the owner
picks the one their copy is; `byWearer` holds what only some species gain. Both
take `characterEffects` and `grants`, which join the item's own
([contract](../../addon-dnd-engine/contract/README.md#kinds-of-one-item-and-its-wearer)):

```jsonc
"variants": [{ "id": "hill", "name": "Hill Giant", "characterEffects": [
  { "target": "abilityScore", "key": "STR", "mode": "minimum", "value": 21 }] }, …],
"byWearer": [{ "notSpecies": ["dwarf"], "grants": { "senses": { "darkvision": 60 } } }]
```

A magic item may declare `baseItem`, the weapon, armor or ammunition it is; the Engine's
[magic weapons and armor contract](../../addon-dnd-engine/contract/README.md#magic-weapons-and-armor)
owns the shape and its rules. `kind` is `weapon`, `armor` or `ammunition`. The base records
are either `ids` or every record of that kind matching all of `categories`,
`ranges` and `properties` (weapons), `armorTypes` (armor, including `shield`)
and `except`. `bonus` is a number from 1 to 10, or a list the owner picks from
on the sheet, along with the base when several records match. On a weapon it
adds to attack and damage rolls, on armor and shields to AC. The record schema
checks the shape at install. Every magic weapon, armor and staff declares it (a
staff is a Quarterstaff). The +1/+2/+3 weapon, armor and shield are one record
each for every base type and bonus, as the SRD prints them:

```jsonc
"characterMechanics": "complete",
"baseItem": { "kind": "weapon", "categories": ["simple", "martial"], "bonus": [1, 2, 3] }
```

A weapon's `changes` are what it has instead of its base (`damageType`,
`addProperties`, `thrownRange`), and `extraDamage` lists what its hits add:
`damage` (dice or a number), `damageType` (the weapon's when left out) and
`when`, the condition in a few words:

```jsonc
"baseItem": {
  "kind": "weapon", "ids": ["longsword"], "bonus": 2,
  "changes": { "damageType": "radiant", "addProperties": ["finesse"] },
  "extraDamage": [{ "damage": "1d8", "damageType": "radiant", "when": "against Undead" }]
}
```

Magic ammunition has `"kind": "ammunition"` with `ids` or `except`, `bonus` and
`extraDamage`. Its base records are the gear records with an `ammunitionType`;
the sheet lists it, like plain ammunition, under each weapon that names that
type.

`spellcasting.levelReplacements` is the number of known/prepared spell
replacements available per class level after first level. Its absence grants
no level-up replacement action. Bard, Sorcerer and Warlock declare one, based on
the published [2024 class rules](https://www.dndbeyond.com/sources/dnd/br-2024/character-classes).
Eldritch Knight and Arcane Trickster declare one on their subclass
`spellcasting`, which overrides the class value.
Daily preparation is a separate character decision workflow; it must not be
inferred from this field.

`spellcasting.preparationChange` says when a class that changes its list after
resting may do so: `on: "longRest"` and `count`, either `"all"` (Cleric, Druid,
Wizard, Artificer change the whole list) or a positive number of spells
(Paladin and Ranger replace one). Classes that change only on level up declare
`levelReplacements` instead. The Engine reports both for display; it does not
restrict when the prepared list changes.

The 2024 Dwarf record has no 2014 lineage choice. Its fixed senses, HP contribution,
poison resistance and conditional Stonecunning resource/activation are explicit
source fields. See the [published species](https://www.dndbeyond.com/species/1751436-dwarf).
Duplicate attunement policy follows the [2024 magic-item rules](https://www.dndbeyond.com/sources/dnd/br-2024/magic-items).

**Contract boundaries.** The Add-on API v3 manifest declares the `rules`
content set with `contracts/rule-record.schema.json`. The same inspected index
is published as the nonexclusive `dnd5e.rules-data` service version `3.0.0` using
the host-owned content transport. Consumers discover the contract and call its
generic `catalog`, `get`, and `query` methods; they never receive a provider
object or depend on this add-on ID.

The manifest defines the website's `dnd-2024` ruleset through the complete
`ruleset/dnd-2024` record. Other source packages must declare support for that
ID. The host applies sourcebook choices equally to browsing and engine access;
`groups.catalogKind: "book"` supplies human-readable labels from book records.
Effective catalogs can be empty and their revision changes with source choices.
Optional books start off pending explicit operator review. Existing character
decisions and saved snapshots are not rewritten by source selection.

**Storage & loading.** Content is a **per-record JSON tree**, book-first — one file per
record: `data/<book>/<kind-dir>/<id>.json` (e.g. `data/srd/classes/wizard.json`;
subclasses stay nested under the owning class: `data/srd/subclasses/<classId>/<id>.json`). `data/books/` and
`data/i18n/` sit top-level (addon-level metadata, not book content). Each file is the
**full record** as pretty JSON, and every record must carry its own `kind`
field. The manifest declares `data` as the root of its `rules` content set, so
the **HOST** validates and indexes the tree before activation. The browser reads it
through its generation-scoped content handle, and service consumers reach the
same immutable index through the broker. There is no add-on server code or
worker. Adding a record means adding its JSON file and bumping the content
revision for the next package. See [`../README.md`](../README.md) for the full
layout.

**Pictures (reserved).** Records may retain an `image` field for future
package-asset support, but the v3 browser does not currently resolve or render
those paths and the package builder does not include an `images/` tree. No
images ship today.

**Conventions.** Every record has a stable safe-token `id` (a few published IDs
are camelCase; it is the slug of the open name and changes only to correct it), **unique within its kind** — the browser
keeps the kind with the ID, so `spell:shield` and `armor:shield` do not collide
— plus `kind`, `name` (English source text), an optional informational
`edition` (a printing year from `'2024'` to `'2026'`; it is not consistent
across books, nothing reads it on content records, and only the `ruleset`
record's edition reaches the Engine), and **`book`** (the
id of a `data/books/<id>.json` record — the printed sourcebook this record comes from;
mandatory on every content record and enforced by `tests/data-integrity.mts`;
only `book` records currently omit it), plus optional Markdown `text`. A genuine
reprint may add `availableIn: ["other-book"]`; `book` remains the canonical
provenance. The host uses both fields for the current source-selection policy: a record
remains eligible while its canonical book or any declared reprint is enabled. Do not duplicate an entity to model a reprint. Ability ids are
`STR DEX CON INT WIS CHA`. The records exercise the hard
rules cases (multiclass saves, always-prepared domain spells, parsed 2024 prepared counts,
lineage grants, half-feat ASIs, …).

**Rules text and lore.** A record's prose is split by purpose, so the hover
card can stay short while the page stays complete:

- Structured fields (level, casting time, rarity, AC, size, …) are the only
  place their facts live. `text` never restates them: no title heading, spell
  header lines, item type/rarity line, statistics block or species
  Creature Type/Size/Speed lines.
- `text` is the rules: what the thing does. The hover card and the page show it.
- `lore` (optional, Markdown, non-empty when present) is description,
  history, flavour and sales pitches. Only the page shows it, before `text`.
  Write it as its own field, placed before `text` in the file.

A record may have an empty `text` when its fields say everything (weapons) or
its features are separate records (subclasses).

---

## `class`
```jsonc
{
  "id": "wizard", "kind": "class", "name": "Wizard", "edition": "2024",
  "hitDie": "d6",
  "primaryAbility": ["INT"],               // multiclass prerequisite display
  "savingThrows": ["INT", "WIS"],          // only the origin class's saves apply
  "startingProficiencies": {               // used when this is the origin class
    "armor": [],                           // light | medium | heavy | shield
    "weapons": ["simple"],                 // simple | martial | martial-light |
                                           // martial-finesse-or-light | weapon IDs
    "tools": [],                           // fixed tool IDs
    "toolChoice": { "count": 1, "from": ["lute","lyre"] }, // optional; concrete tool IDs
    "skills": { "choose": 2, "from": ["arcana","history","insight","investigation","medicine","religion"] }
  },
  "multiclassProficiencies": { "armor": [], "weapons": [], "tools": [],
    "skills": { "choose": 1, "from": ["arcana","history"] } },
                                            // reduced grants for a non-origin class
  "weaponMastery": { "count": 2,           // kinds of weapons at level 1
    "progression": [{ "level": 4, "count": 3 }] },  // optional printed increases
  "tableColumns": [                        // printed per-level class table values
    { "key": "rage-damage", "name": "Rage Damage",
      "progression": [{ "level": 1, "value": 2 }, { "level": 9, "value": 3 }] }
  ],                                       // a value is a number or a die ("1d6")
  "subclassLevel": 3,
  "abilityScoreImprovementLevels": [6, 14], // optional class-specific extras; common levels live in the profile
  "spellcasting": {                        // null for a non-caster
    "ability": "INT", "type": "full",      // full | half | third | pact
    "prepares": "spellbook",               // "spellbook" (Wizard) | "list"
    "ritual": true,
    "startLevel": 1,                       // Retained printed metadata; not an independent sheets input.
    "prepared": true,                      // Retained printed metadata; limits come from progression.
    "preparationChange": { "on": "longRest", "count": "all" } // optional; see engine fields
  },
  "acFormulas": [],                        // e.g. Barbarian Unarmored Defense
  "attunementLimit": [                     // optional class-specific maximum
    { "level": 1, "max": 3 }, { "level": 14, "max": 5 }
  ],
  "classResources": [                      // Rage, Flash of Genius, and similar pools
    { "key": "example", "name": "Example", "minLevel": 1,
      "abilityMod": "INT", "min": 1,
      "recharge": [
        { "on": "short", "amount": 1, "minLevel": 14 },
        { "on": "long", "amount": "full" }
      ] }
  ],
  "progression": [                         // per character level IN THIS CLASS (abbreviated to L2)
    { "level": 1, "features": ["Spellcasting", "Ritual Adept", "Arcane Recovery"],
      "cantripsKnown": 3, "preparedSpells": 4 },
    { "level": 2, "features": ["Scholar"], "cantripsKnown": 3, "preparedSpells": 5 }
    // … feature strings provide printed order and a label fallback; feature
    //   records are authoritative for identity and level.
    // The labels "<class name> Subclass" (at `subclassLevel`) and
    // "Subclass Feature" are reserved: engines treat them as the printed
    // subclass-choice slot and placeholders, replaced by the chosen subclass
    // and its own features once one is selected.
  ],
  "grants": { "choices": [ /* generic choice records */ ] },
  "text": "…"
}
```
Current caster records have twenty progression rows with printed
`preparedSpells` values; classes that learn cantrips also carry
`cantripsKnown`. No shipped class record currently carries `spellSlots`.
Sheets supports that optional array (indexed by spell level minus one) as the
most specific single-caster authority, then falls back to the resolved ruleset
table. Pact slots always use `constants.pactMagic`.

## `book`  (sourcebook provenance — the values `record.book` may take)
```jsonc
{
  "id": "srd", "kind": "book", "name": "System Reference Document 5.2.1", "edition": "2025",
  "text": "…one-line description…"
  // book records carry no `book` field themselves.
  // The browse UI reads these for the source facet + detail badges; a new
  // sourcebook = one new record here + its content records tagged with the id.
}
```

## `subclass`
```jsonc
{
  "id": "life-domain", "kind": "subclass", "name": "Life Domain", "classId": "cleric",
  "subclassLevel": 3,
  "spells": [                              // domain/oath spells; always prepared
    { "level": 3, "ids": ["bless","cure-wounds"], "alwaysPrepared": true }
  ],
  "spellcasting": null,                    // third-caster subclasses declare their own shape
  "features": [ { "level": 3, "id": "disciple-of-life", "name": "Disciple of Life" } ],
  "grants": {
    "languages": ["draconic"],
    "savingThrows": ["WIS"],
    "armor": ["light"],
    "weapons": ["longsword"],
    "tools": ["disguise-kit"],
    "resistances": ["cold"],
    "damageImmunities": ["poison"],
    "conditionImmunities": ["frightened"],
    "resources": [
      { "key": "example", "name": "Example", "fixed": 1, "recharge": "long" }
    ],
    "choices": [
      { "id": "language", "type": "language", "count": 1,
        "from": ["elvish", "giant"] }
    ]
  },
  "activations": [
    { "id": "example-mode", "name": "Example Mode",
      "restrictions": { "noArmor": true, "noShield": true },
      "modifiers": [
        { "target": "armorClass", "addAbility": "CHA" },
        { "target": "speed", "add": 10 }
      ] }
  ],
  "text": "…"
}
```

Classes, subclasses, features, species/lineages, backgrounds, and feats may use
the same source-generic `grants` vocabulary. Fixed fields are additive.
The record schema enforces that vocabulary at install: `$defs.grants` is the
Engine's `contracts/grants.schema.json` at the version pinned in
`tools/engine-grants.mts`, applied to every record's `grants` and
`lineages[].grants`, and magic items may use only the allowlisted keys above.
After bumping the pin, `npm run sync:engine-grants` refreshes the copy;
`npm run check` fails while it differs.
`choices[].type` additionally supports `skillProficiency`, `expertise`,
`skillExpertise` (one choice grants both proficiency and Expertise),
`skillProficiencyOrExpertise` (proficiency, or Expertise when the skill is
already proficient), `toolProficiency`, `proficiency`, `weaponMastery`,
`savingThrowProficiency`,
`weaponProficiency`, `armorProficiency`, `damageResistance`,
`conditionImmunity`, `feat`, and `enumerated`.

A mixed `proficiency` choice uses `skill:<canonical-skill-id>` and
`tool:<proficiency-id>` entries in `from`. Tool proficiency IDs can name a
catalog tool or a specific instrument/game variant; choosing one variant
must not grant an entire family. Counts apply independently to each acquisition
of a repeatable feat. Consumers own acquisition IDs, not content records.

Typed `skillProficiency` and `toolProficiency` choices use unprefixed IDs;
`toolProficiency` supports the same individual instrument/game IDs as mixed
choices. A species can grant an explicitly selected feat with
`{id: "versatile", type: "feat", count: 1, category: "origin"}`. Category filtering
uses the eligible provider catalog; a recommendation in prose is not a default.

An `expertise` choice requires an existing skill proficiency. Omit `from` for
any proficient skill, or supply canonical skill IDs for a restricted pool.
Use separate stable choice IDs for separately acquired grants; the enclosing
feature's `level` determines its class-level availability. Consumers must keep
the current choice eligible through its own Expertise grant while excluding
Expertise already granted elsewhere. `skillExpertise` also grants proficiency
and therefore does not require an earlier proficiency.

An optional `default` must be a member of `from`; sheets applies it until the
player explicitly chooses another value. This models rules with a normal
result and a conditional replacement without introducing sourcebook-specific
consumer logic.
Filtered spell choices may likewise declare a single `default` spell id. The
default is granted until an explicit replacement is selected.

`choicePackages` maps an enumerated choice to bundled grant fields. It is used
when one runtime choice changes several mechanics together:

```jsonc
{ "choicePackages": [
  { "choiceId": "allegiance", "options": {
    "first": { "resistances": ["psychic"],
      "spells": [ { "ids": ["minor-illusion"], "alwaysPrepared": true } ] }
  } }
] }
```

Class, subclass and feature packages may also contribute `choices`. The
Builder discovers only the selected branch, using the same package resolution
as calculation. Choice IDs in those records remain globally unique. Packages
are one level deep; nested packages are not interpreted. Source levels and
subclass ownership still govern availability, and switching branches withdraws
only the former branch's dependent selections through the ordinary save policy.

A spell grant may declare `classId` when its spells count as that class's
spells despite coming from another class's list. The Engine retains this as
`source.classId` alongside the original granting record identity; `from.class`
continues to restrict the selection pool and `castingAbility` supplies the
ability. This does not add ordinary class cantrip slots or change acquisition IDs.
`changeOn: "classLevel"` on a choice records its source replacement condition.
Adding `levelReplacements: 1` to a class-owned feat choice opts into one bounded
replacement at each later level in that class. Spell-choice grants can likewise
declare `levelReplacements: 1`; their owning feature/class, acquisition level,
list and casting ability stay independent. The current bounded contract accepts
one replacement per granting choice and current class level, without banking
unused levels. The Engine owns the typed ledger and command; providers declare
facts rather than editing saves. Fighter's original style and the
Blessed/Druidic Warrior cantrips declare this allowance. Champion's additional
style and switching Paladin/Ranger's entire alternative do not.

Conditional speed uses `speedBonuses: [{add: 10 | column: "<class column>",
requires: {noArmor, noShield, notArmorTypes: ["heavy"]}}]`; a `column` reads the
granting class's `tableColumns` at that class's level. `skillBonuses` and
`saveBonuses` entries add `add` (a number or `"halfProficiency"`) and/or
`addAbility` with an optional `min`; `skills`/`abilities` narrow them and
`notProficient: true` limits a skill bonus to skills without proficiency.
A feature's `abilityScoreBonus: {assign: {STR: 4}, cap: 25}` is a fixed
increase applied from that feature's level. `hpPerClassLevel` adds maximum HP
per level of the granting class, `initiativeBonuses` uses the bonus shape above
and `senseBonuses: {darkvision: 60}` extends a range (or grants it).
`attackModifiers: [{ability?, attackBonus?, damageBonus? | damageBonusColumn?,
damageDie? | damageDieColumn?, match?: [{unarmed, range, category, property,
attackAbility}], requires?}]` change computed attacks (Martial Arts, Archery);
an activation modifier with `target: "attack"` takes the same fields (Rage).
The ruleset's `constants.unarmedStrike: {name, damage, damageType}` gives every
character an unarmed attack. A melee weapon modifier such as Sacred Weapon
also needs `unarmed: false` to exclude that attack. The player still chooses
which eligible weapon benefits at the table.

Passive numeric grants use `hpPerLevel`, `hpBonus` and `speedBonus`.
They apply from each selected class, subclass, feature, species/lineage,
background or feat acquisition. `hpBonus` is added once after all recorded
level gains; `hpPerLevel` applies to every character level. Speed bonuses are
summed once before worn-armor penalties and explicit item/DM adjustments.
`grants.senses` maps a sense ID to its granted range; overlapping grants use
the greatest range, followed by explicit typed adjustments.

Armor-dependent bonuses use a separate passive declaration:
`acBonuses: [{add: 1, requires: {armorTypes: ["light", "medium", "heavy"]}}]`.
Omitting `requires` makes the bonus unconditional. A supplied condition must
contain exactly one nonempty `armorTypes` list drawn from those three types;
unsupported conditions are inactive. Only equipped, positive-quantity body
armor qualifies, including a declared armor record in another catalog kind.
A shield alone does not qualify. These bonuses add to the eligible base AC
and shield bonus; they never need a player toggle. Saved explanations retain
the source, condition and applied/inactive status.

Activations are explicit, player-controlled self states. Supported modifier
targets are `armorClass`, `speed`, `weaponAbility`, `concentrationSave`,
`resistance`, `damageImmunity`, `conditionImmunity`, `flySpeed`,
`swimSpeed`, `climbSpeed`, `burrowSpeed` (a number or `"speed"`, optionally
`multiply`), `advantage`, `spellSaveDC`, `sense` and `attack`. An
activation's `resource` is a resource key or `{key, cost}`, and an
`exclusiveGroup` lets only one of its members be on. An activation with
`extends` (an activation ID or a list) has no toggle: its modifiers apply
while that activation is on, from its feature's level and any `minLevel`
(Mindless Rage extends Rage, Stormborn extends Wrath of the Sea). An
activation with `while` (an activation ID or a list) is an option chosen each
time that activation is used: it keeps its own toggle and `exclusiveGroup`,
but applies only while one of those activations is on, and the same choice
returns with it (Rage of the Wilds while Rage, Elemental Epitome while
Elemental Attunement). An activation with `perWeapon: true` affects one held
weapon that its modifiers `match`, with a toggle for each such weapon (Sacred
Weapon, Pact of the Blade); it needs Rules Engine 6.10.0. Targeted creature effects and encounter automation
remain prose.

### Class feature mechanics

These fields structure the class, subclass and feature records; the
[Engine contract](../../addon-dnd-engine/contract/README.md) owns their
calculation, and `tests/class-features.mts` checks every link.

- `grants.speeds` (`fly`, `swim`, `climb`, `burrow`: feet or `"speed"`) grants
  special movement; Beast stat blocks declare the same keys in `speeds`.
- `grants.advantages` (`on`: `save`, `check`, `initiative`, `concentration`,
  `deathSave`; optional `abilities`, `skills`, armor `requires`, and `when`
  for a situational advantage that marks no roll).
- `grants.senseBonuses` (`{darkvision: 60}`) and the activation modifier
  `senseBonus` (`{target: "senseBonus", key, add}`) extend a sense range, or
  grant it when the character has none. Both apply before `sense` minimums
  (Umbral Sight).
- `grants.saveDCs` (`name`, `abilities`) for a feature's own DC, such as a
  Monk's Focus; `grants.attacks` for weapons a feature creates (Psychic
  Blades); `grants.criticalRange`; `grants.attunementLimit`; and attack
  modifiers matching `{attack: "<attack id>"}` or adding `attackBonusAbility`.
- Spell grants may be `atWill` or `ritualOnly`, spend a `resource` (key or
  `{key, cost}`), use `maxSpellLevel: "class"` (what the granting class can
  cast) and filter `from.ritual`. `grants.spellLists` adds class lists to the
  granting class's preparation (Magical Secrets) and `grants.spellbookBonus`
  steps (`[{level, count, school?}]`, count as the total from that class
  level) add spellbook spells (the wizard Savants). A step's `school`, spelt
  as in spell records (`"Evocation"`), requires that many spellbook spells of
  the school; every step of one grant names the same school, the one its
  prose names.
- A subclass may print `tableColumns` (Superiority and Psionic Energy dice).
  Resources may combine `perLevel`, `abilityMod` (with `multiplier`),
  `fixed` and `add` (Healing Light, Arcane Ward).
- Option features (`category`) may declare `repeatable: true` and
  `prerequisite.feature` (another option), beside `prerequisite.level`.
- A choice with `optionKind` offers records of another kind: `from`,
  `fromByLevel` and `filter`/`filterByLevel` (`creatureType`, `maxCr`, `fly`,
  `rarity`, `itemTypes`, `notItemTypes`). Wild Shape's known forms and an
  Artificer's plans use it; `grants.choiceOverrides` lets a subclass replace
  those limits (Circle Forms).

Feat `grants` may also declare `weaponMasterySlots` as a non-negative integer.
The engine sums that generic grant when the active profile enables Weapon
Mastery; it never recognizes a feat by id.

Each class Weapon Mastery feature declares one `weaponMastery` choice. Its
`count` and optional `countByLevel` (class level → total count from that level)
restate the class's `weaponMastery` column; the integrity test keeps them
equal. An omitted `from` offers every `weapon` record, which is the Simple or
Martial rule; Barbarian (melee weapons) and Rogue (its weapon proficiencies)
list their pools. `changeOn: "longRest"` records the drill swap. Weapon
Master pairs its `weaponMasterySlots` with a one-weapon choice of the same type.
A multiclass character keeps every class's choice and slots.

## `feature`  (class & subclass features — ADDITIVE, promoted from prose)
```jsonc
{
  "id": "barbarian-rage",              // UNIQUE within kind; namespaced <classId>-<slug> / <subclassId>-<slug>
  "kind": "feature", "name": "Rage", "edition": "2024",
  "classId": "barbarian",              // owning class (present on subclass features too); null on shared generics
  "subclassId": "path-of-the-berserker", // ONLY on subclass features
  "level": 3,                          // level the feature is gained (null on shared generics)
  "localId": "rage",                   // un-prefixed slug; for subclass features == subclass.features[].id (join key)
  "category": "metamagic",             // OPTIONAL option-pool tag: metamagic | maneuver | invocation (else absent)
  "prerequisite": { "cost": "2 Sorcery Points" }, // OPTIONAL { level } | { feature } | { cost } | { text }
  "shared": true,                      // ONLY on the generic slot records (ability-score-improvement, epic-boon)
  "excerpt": "Advantage on Strength attack rolls; attacks against you have Advantage until your next turn.",
                                       // OPTIONAL at-a-glance play facts; see "Excerpts" below
  "text": "…markdown body (the `### Level N:` heading stripped)…"
}
```

Feature records are **additive**: the full prose ALSO remains in the owning
class/subclass record's `text`, so detail pages still render the whole article.
Feature record ids are the stable identities. Sheets gathers class features
from records filtered by owner and record level. `progression[].features`
provides printed order and a fallback label only when no matching record exists
at any level; it does not override a record's level. Subclass joins use the
record id/local id owned by that subclass. `tests/data-integrity.mts` keeps the
record/table relationship consistent and limits recordless strings to the
known generic labels. Repeated printed features with distinct records remain
distinct by id.

### Excerpts

`excerpt` is an optional single short sentence or two (plain text, ≤ 300
characters, no Markdown or line breaks) of the facts a player needs at the
table most often: numbers, dice, action economy, durations, what the thing adds
to which roll. It is a display summary for character sheets — the full prose
stays in `text`, mechanics stay in the structured fields, and consumers never
parse an excerpt. A record without one simply shows no summary line. Engines
carry it inside saved evidence `facts`, so sheets can render it offline.
`feature`, `feat` and `subclass` records may declare it.

## `species`
```jsonc
{
  "id": "elf", "kind": "species", "name": "Elf", "edition": "2024",
  "size": "Medium",
  "speeds": { "walk": 30 },                // fly/swim/climb optional
  "senses": { "darkvision": 60 },          // highest distance wins
  "resistances": [],                      // lower-case damage types
  "creatureType": "Fey",                  // optional; omitted means Humanoid
  "lineages": [
    { "id": "high-elf", "name": "High Elf",
      "grants": {
        "spells": [
          { "id": "he-cantrip", "choose": 1, "spellLevel": 0,
            "from": { "class": ["wizard"] }, "alwaysPrepared": true }
        ]
      }
    }
  ],
  "traits": [ { "name": "Fey Ancestry", "text": "…" } ],
  "grants": {
    "acBonus": 1,
    "spells": [ /* same grant entries as a lineage */ ],
    "resources": [
      { "key": "shifting", "name": "Shifting", "proficiencyBonus": true, "recharge": "long" }
    ],
    "choices": [
      { "id": "skill", "type": "skillProficiency", "count": 1, "from": ["arcana"] },
      { "id": "tool", "type": "toolProficiency", "count": 1, "from": ["tinkers-tools"] },
      { "id": "mixed", "type": "proficiency", "count": 1,
        "from": ["skill:arcana", "tool:tinkers-tools"] }
    ]
  },
  "text": "…"
}
```

Species with a choice declare `sizeOptions: ["Medium", "Small"]`; `size`
remains the readable alternatives summary. Fixed-size species retain only
`size`. Options are distinct canonical size labels (Tiny, Small, Medium,
Large, Huge, Gargantuan); at least two are required. The Engine creates the
single `species:<id>:size` choice, so that local choice ID is reserved.
There is no default and consumers never parse the summary/prose for mechanics.
The selection stays in the existing authored choices array; current stored
characters are not rewritten when the source package changes.

`grants.carryingSizeSteps` counts the character as that many sizes larger
for carrying capacity only. The largest grant applies, capped at Gargantuan.
The Goliath's Powerful Build grants one step and leaves its actual size alone.

## `background`
```jsonc
{
  "id": "sage", "kind": "background", "name": "Sage", "edition": "2024",
  "abilityScores": ["INT","CON","WIS"],    // choose +2/+1 or +1/+1/+1
  "originFeat": "magic-initiate-wizard",   // feat id, category "origin"
  "skillProficiencies": ["arcana","history"],
  "toolProficiency": "calligraphers-supplies",
  "toolProficiencyChoice": {               // alternative to fixed toolProficiency
    "count": 1, "fromCategory": "artisans-tools",
    "from": ["alchemists-supplies","tinkers-tools"]
  },
  "equipment": ["Quarterstaff","Calligrapher's Tools","Book","Robe","10 gp"],
  "text": "…"
}
```

When `toolProficiencyChoice` is present, its explicit `from` pool owns the
mechanics. `toolProficiency` may retain a readable library summary; consumers
must not grant that summary as a fixed tool. Counts and choices remain distinct
from a feat supplied by the same background.

## `feat`
```jsonc
{
  "id": "fey-touched", "kind": "feat", "name": "Fey Touched", "edition": "2024",
  "category": "general",                   // origin | general | fightingStyle | epicBoon | dragonmark | darkGift
  "prerequisites": { "level": 4 },        // structured predicates; {} = none
  "repeatable": false,                     // true, or { "by": "choice", "choice": "<local-choice-id>" }
  "grants": {
    "abilityScoreIncrease": { "choose": 1, "amount": 1, "from": ["INT","WIS","CHA"] },
    "castingAbility": { "id": "gift-casting", "choose": ["INT","WIS","CHA"] },
    // A half-feat can instead bind spellcasting to the ability it increases:
    // "castingAbility": { "fromAbilityScoreIncrease": true },
    "spellList": ["detect-magic"],          // expands every caster class list on the sheet
    "prepareSpellListOf": "dragonmark",    // prepare lists from owned feats in this category
    "spellSlot": { "count": 1,
      "level": { "divisor": 2, "round": "up", "min": 1, "max": 5 },
      "recharge": [ { "on": "short" }, { "on": "long" } ],
      "restriction": "dragonmark" },
    "spells": [
      { "level": 1, "ids": ["misty-step"],
        "alwaysPrepared": true, "free": "1/long" },
      { "id": "fey-pick", "choose": 1, "spellLevel": 1,
        "from": { "school": ["divination","enchantment"] },
        "alwaysPrepared": true, "free": "1/long" },
      { "id": "broad-pick", "choose": 1, "maxSpellLevel": 8,
        "from": { "class": ["sorcerer"], "ids": ["plane-shift"] },
        "alwaysPrepared": true }
      // `from.castingTime` is an intersection filter layered over the
      // class/school/id union. `castAtLevelByLevel` records fixed upcasting.
    ],
    "proficiencies": {}
  },
  "modifiers": [ { "target": "initiative", "add": "PB" } ],  // structured passive stat
                                           //   modifiers the engine applies ('PB' or a flat number).
                                           //   Currently only target 'initiative' (Alert); a feat
                                           //   without the field gets no bonus.
  "excerpt": "…",                          // OPTIONAL at-a-glance play facts; see the feature "Excerpts" section
  "text": "…"
}
```
Conditional repeatability uses `{ "by": "choice", "choice": "<local-choice-id>" }`.
The ID must identify exactly one `grants.choices` entry of type `enumerated`,
with count 1 and a nonempty explicit `from` array of unique string IDs. Each
acquisition chooses a different value. This bounds the number of acquisitions
even before their choices are finished. Earlier acquisitions reserve their valid
picks; invalid later picks remain repairable. Unknown conditional policy shapes
cannot authorize repetition. Boolean `true` remains unrestricted repetition.
Elemental Adept declares its Energy Mastery choice this way; damage resolution
remains reference prose, and narrative prerequisites still require adjudication.

Sheets resolves fixed and filtered `choose` spell grants using the stable grant
id and `grantChoices`. `castingAbility` is either `{ "fixed": "CON" }` or the
choice shape above, or derives from the owning feat's selected ASI. The
selected value is stored separately from spell picks.
`from.class`, `from.school`, and `from.ids` are unioned after the exact
`spellLevel` or inclusive `maxSpellLevel` bound is applied.
`from.castingTime` then filters that result. A grant may carry
`castAtLevelByLevel: [{ "level": 11, "castAtLevel": 2 }]`; sheets publishes the
highest unlocked value with the granted spell.

## `spell`  (full records — combat AUTOMATION stays out of scope)
```jsonc
{
  "id": "fireball", "kind": "spell", "name": "Fireball", "edition": "2024",
  "level": 3,                              // 0 = cantrip
  "school": "Evocation",
  "classes": ["wizard","sorcerer"],        // class ids that have it on their list
  "ritual": false, "concentration": false,
  "castingTime": "Action", "range": "150 feet",
  "components": ["V","S","M"], "material": "a ball of bat guano and sulfur",
  "duration": "Instantaneous",
  "text": "…full Markdown prose…"          // shipped records carry the full body
}
```

## Worn-item display placement

An equipment record may declare `bodyPlacements`, a nonempty distinct list drawn
from `head`, `body`, `wrists`, `legs`, `feet`, `face`, `neck`, `shoulders`,
`waist`, `gloves` and `other`. It identifies source-compatible display groups.
It does not establish armor type, AC, item mechanics, attunement requirements,
anatomy or exclusive capacity. Rings use `other`; no numbered ring grid exists.
Consumers use explicit facts rather than names or browse tags. Missing facts
mean no declared placement, not permission to guess one.

The SRD records declare it for body armor, clothing, lenses, boots, bracers and
other source-explicit wearables. Unsupported magic mechanics remain unsupported even when placement
is declared. Held-or-worn items without a source-compatible display group stay
unplaced, and no trousers/greaves or other catalog items are invented to
populate an empty display group.
The Engine's [placement contract](../../addon-dnd-engine/contract/README.md#body-placement)
owns validation, saved guidance and custom-item authority.

## `armor`
```jsonc
{
  "id": "breastplate", "kind": "armor", "name": "Breastplate", "edition": "2024",
  "armorType": "medium",                   // light | medium | heavy | shield
  "baseAC": 14,                            // shield uses acBonus instead
  "dexCap": 2,                             // null = full DEX (light); 0 = none (heavy); N = medium cap
  "acBonus": 0,                            // shield = +2, stacked on the chosen base
  "strReq": 0,                             // 0 or printed text such as "Str 13"
  "stealthDisadvantage": false,
  "text": ""
}
```

## `weapon`
```jsonc
{
  "id": "longsword", "kind": "weapon", "name": "Longsword", "edition": "2024",
  "category": "martial",                   // simple | martial
  "range": "melee",                        // melee | ranged
  "damage": "1d8", "damageType": "slashing",
  "properties": ["versatile"],             // finesse,light,heavy,thrown,two-handed,versatile,reach,ammunition,loading
  "versatileDamage": "1d10",               // when 'versatile'
  "thrownRange": null,                     // { "normal": 20, "long": 60 } when 'thrown'
  "rangeNormalLong": null,                 // { "normal": 150, "long": 600 } for ranged weapons
  "ammunitionType": "Arrow",               // with 'ammunition': the ammunitionType of the gear it shoots
  "mastery": "Sap",                        // Cleave,Graze,Nick,Push,Sap,Slow,Topple,Vex
  "text": ""                               // only rules the fields cannot hold (Lance)
}
```

## `skill`
```jsonc
{ "id": "stealth", "kind": "skill", "name": "Stealth", "ability": "DEX" }
```

## `monster`  (data/srd/monsters/)
```jsonc
{
  "id": "aboleth", "kind": "monster", "name": "Aboleth", "edition": "2024", "book": "srd",
  "size": "Large", "type": "Large Aberration",                // size + creature type (alignment stays in its own field)
  "creatureType": "Aberration", "alignment": "Lawful Evil",
  "ac": 17, "hp": "150 (20d10 + 40)", "speed": "10 ft., Swim 40 ft.",
  "stats": { "STR": 21, "DEX": 9, "CON": 15, "INT": 18, "WIS": 15, "CHA": 18 },
  "cr": "10 (XP 5,900; PB +4)", "crValue": 10,                // display string + numeric facet
  "group": "Goblins",                                         // only for a creature with several stat blocks: the heading they share
  "statBlockRole": "companion",                               // optional; companion records use crValue:null
  "traits": [ { "name": "Amphibious", "text": "…" } ],
  "text": "…stat-block prose…"                                 // actions/spellcasting stay prose
}
```
Browse-only today; no engine consumes creatures. Combat automation belongs in a
separate addon.

## Condition definitions

Optional `constants.character.conditionRules` selects one `rule` record by ID.
That record declares a closed `conditionDefinitions` array of distinct
`{id,name,summary,maximumLevel}` entries. IDs are stable lowercase slugs;
levels are 1–20 (a payload bound, not an edition rule). Optional `speedZero`,
`speedPenaltyPerLevel`, `d20PenaltyPerLevel` and `terminalLevel` declare the
bounded supported effects. Penalties are nonnegative integers (at most 100);
the terminal level cannot exceed the maximum. Optional `rolls` (at most ten)
names the character's own rolls the condition affects:
`{on, mode, abilities?, when?}` with `on` one of `save`, `check`, `attack`,
`initiative`, `concentration` or `deathSave`, `mode` `advantage` or
`disadvantage`, `abilities` narrowing saves or checks, and `when` a short
situation ("while the source of fear is in sight") that keeps the effect
listed but unmarked. Optional `endsConcentration: true` marks a condition
that ends the character's Concentration. Effects on rolls made against the
character are not declared. The record schema and Engine
reject unsupported fields instead of interpreting prose as mechanics.
Optional `labelKey` explicitly permits UI translation; names without it remain
authored source labels. The stored ID and mechanics never depend on a translation.

Optional `reduceOnLongRest: true` reduces a nonterminal authored level by one
on a completed long rest, removing the condition at zero. Update the Engine
and Character Sheets to support this field before installing this data.
The 2024 source declares fifteen conditions. Exhaustion alone uses this flag.
It has six levels, a two-point D20 penalty and five-foot Speed reduction per level. Stunned
does not set Speed to zero. The `conditions-conditions` record holds them all
as short summaries of the SRD 5.2.1 conditions. Missing definitions grant no fallback options; source and immunity
handling belong to the [Engine contract](../../addon-dnd-engine/contract/README.md#authored-conditions).

## `rule` (reference prose and optional condition facts)
```jsonc
{
  "id": "conditions-grappled", "kind": "rule", "name": "Grappled", "edition": "2024",
  "category": "conditions",            // the rules topic subdir (or frontmatter category)
  "tags": ["rule", "condition"],
  "source": "https://…",               // optional upstream reference url
  "bastionFacility": {                 // optional typed bastion-facility summary
    "level": 9, "prerequisite": "…",
    "space": "Cramped", "hirelings": 1, "order": "Empower"
  },
  "renownPerks": [],                    // optional typed renown thresholds
  "circleMagic": {                     // optional Circle Magic summary
    "primaryCaster": 1,
    "secondaryCasters": {
      "minimum": 1, "rangeFeet": 30,
      "requiresSpellcastingOrPactMagic": true
    },
    "eligibleSpell": {
      "requiresSpellSlot": true,
      "castingTime": ["action", "1 minute or longer"]
    },
    "options": [
      { "id": "augment", "rangeIncreaseFeetPerSecondaryCaster": 1000 },
      { "id": "distribute", "sharedConcentration": true }
    ]
  },
  "text": "…markdown prose…"
  // id is PATH-SCOPED (rules nest in topic subdirs) to avoid cross-topic collisions.
}
```

Each weapon property and mastery has its own short rule record (category
`weapon-property` or `weapon-mastery`, id `srd-weapon-property-<name>` or
`srd-weapon-mastery-<name>`), so a weapon's card links to its definitions.

## `ruleset`  (machine-facing system constants; not browse content)
One complete record per edition (`data/srd/rulesets/dnd-2024.json`). A
compatible engine finds it with the rules-data service's generic `query`
method (kind `ruleset`); the selected sources must publish exactly one.
There is no engine-owned base or inheritance: another edition must
publish every computation and Builder field in its own provider.
```jsonc
{
  "id": "dnd-2024", "kind": "ruleset", "name": "D&D 2024 Core Rules", "edition": "2024",
  "rulesetVersion": 4,                    // shape version of THIS record kind
  "constants": {
    "abilityCap": 20, "abilityCapHard": 30,   // hard cap = Epic Boon ceiling
    "attunementLimit": 3,
    "scrollCopyGpPerLevel": 50,
    "proficiencyBonus": { "1": 2, /*…*/ "20": 6 },  // by total character level
    "spellSaveDCBase": 8,                 // spell save DC = base + proficiency + ability mod
    "passiveCheckBase": 10,               // passive score = base + skill total
    "unarmoredArmorClassBase": 10,        // unarmored AC = base + DEX mod
    "fixedHitDieBonus": 1,                // fixed HP per level = half the hit die + this
    "pointBuy": { "budget": 27, "min": 8, "max": 15, "cost": { "8": 0, /*…*/ "15": 9 } },
    "multiclassSlots": { "1": [2], /*…*/ "20": [4,3,3,3,3,2,2,1,1] },
    "casterFractions": { "half": "up", "third": "down" },
    "pactMagic": { "tiers": [ { "level": 1, "slots": 1 }, /*…*/ { "level": 17, "slots": 4 } ],
                   "slotLevelCap": 5 },       // slot level = min(cap, ceil(L/2))
    "spellbook": { "baseKnown": 6, "knownPerLevel": 2 },
    "rest": { "longRestHitDice": "all" },     // 2024: ALL hit dice back (2014: half)
    "unarmedStrike": { "name": "Unarmed Strike", "damage": "1", "damageType": "bludgeoning" },
    "meleeReach": { "base": 5, "reachBonus": 5 },   // melee reach; the Reach property adds reachBonus
    "carrying": { "capacityPerStrength": 15,   // carrying capacity = Strength score × this, in lb
                   "coinsPerLb": 50 },          // coins that weigh one pound
    "concentration": { "saveAbility": "CON", "minimumDC": 10, // save after damage: the higher of
                       "damageDivisor": 2, "maximumDC": 30 }, // minimumDC and damage / divisor, capped
    "currency": { "worthIn": "gp",                  // coin a character's total worth is shown in
                  "coinValues": { "cp": 1, "sp": 10, "ep": 50, "gp": 100, "pp": 1000 } } // in one common unit
  },
  "capabilities": { "weaponMastery": true },
  "builder": {
    "abilityScoreAdvancement": {
      "baseLevels": [4, 8, 12, 16, 19],
      "budget": 2, "perAbilityMax": 2,
      "featCategories": [],
      "categoriesByLevel": {},
      "categoryAbilityCaps": { "epicBoon": 30 }
    },
    "backgroundAbilityGrant": { "budget": 3, "perAbilityMax": 2 },
    "speciesAbilityGrant": false,
    "languages": { "known": ["common"], "choose": 2, "from": ["draconic", "elvish"] }
  }
}
```
`builder.languages` is optional: the languages every character knows and how
many more are chosen at creation. It needs Rules Engine 6.10.0.
Feat prerequisites use the Engine's predicate vocabulary, combined by listing
several keys (all must hold) or with `all`/`any`: `level` (character level),
`abilities` (`{"STR": 13}`), `classes` (`{"wizard": 1}`), `feature` (an
acquired feature ID), `spellcastingFeature: true` (a class Spellcasting or Pact
Magic feature), `feat` and `featCategory` (an earlier feat), `withoutFeatCategory`
(no earlier feat of that category, e.g. one Dragonmark), `armorTraining`
(`light`, `medium`, `heavy`, `shield`) and `weaponTraining` (`simple`, `martial`).
Only a genuinely narrative requirement uses `{"text": "…"}`, which needs a DM
waiver. A campaign-setting requirement is the decision to enable the book.

An empty `featCategories` list with no level overrides leaves advancement
categories unrestricted; prerequisites still apply. For restricted profiles,
`categoriesByLevel` adds categories at the specified **class** level. Feat
`prerequisites.level` uses the **character** level when the feat is acquired,
so this profile relies on each Epic Boon's level-19 prerequisite instead
of a class-level category gate. Structured `any: [{feature: "<id>"}, ...]`
predicates require an acquired feature identity, not a display-name match or
any source of spells.

The record schema holds every `ruleset` record to the Engine's ruleset
validation, so the host refuses a profile the Engine could not evaluate when
the package is installed: `rulesetVersion` 4 or later, no `extends`,
`proficiencyBonus` and `multiclassSlots` rows 1–20, `rest.longRestHitDice`
`"all"` or `"half"`, `capabilities.weaponMastery`, a six-value standard array,
roll dice 1–20 with 2–100 sides, and the bounds of every other constant. Rules
that compare two fields (`abilityCapHard` at least `abilityCap`, `rollKeep` at
most `rollDice`, standard-array scores within `abilityCapHard`, ascending pact
tiers, a point-buy cost for every score, category caps between the two ability
caps, worth in a listed coin) are checked in `tests/data-integrity.mts`, which
mirrors the Engine's complete validation. For
spell slots the authority order is: an optional printed single-caster
`progression[].spellSlots` row, then the complete provider profile. Current
class records omit the optional printed slot rows.

## Equipment (Chapter 5) — browse-only kinds

Cost/weight are normalized DISPLAY strings ("25 GP",
"1 lb."); mechanics stay in the prose (`text`), apart from the numeric
`weightLb` and `container` fields below, which the Engine reads for carrying.
Character Sheets lists these records through the Engine, which reads them with
the rules-data `query` method.

### `gear` (data/srd/gear/) · `tool` (data/srd/tools/) · `pack` (data/srd/packs/)
```jsonc
{ "id": "acid", "kind": "gear", "name": "Acid", "edition": "2024",
  "cost": "25 GP", "weight": "1 lb.",  // both optional (omitted when absent/zero)
  "text": "…prose…" }                   // utilize/craft + pack contents live in the prose
```
Equipment of any kind (gear, tools, armor, weapons, mounts, magic items) may
carry the numeric `weightLb` the Engine adds up for carrying; it agrees with
the display `weight` (`0` for "—" and for items the source lists without a
weight). A missing `weightLb` means the weight is unknown (variant tables such
as focuses), not zero. Ammunition is one record per type with its
`ammunitionType` (`Arrow`, `Bolt`, `Firearm Bullet`, `Sling Bullet`, `Needle`);
it is sold by the number, so `weight` reads "1 lb. for 20" and `weightLb` is one
piece's. A `container` declares what an item
holds: `capacityLb` (positive) and/or `weightless: true` when its contents do
not count toward the carrier (Bag of Holding). Volume-only containers (Barrel,
Chest) declare no capacity.

Tools additionally carry two structured facet fields (browse filters):
```jsonc
{ "type": "Artisan's Tools",  // or "Other Tools" — the SRD tools table split
  "ability": "Strength" }     // the tool's associated ability (full name)
```

### `mount` (data/srd/mounts/)
```jsonc
{ "id": "airship", "kind": "mount", "name": "Airship", "edition": "2024",
  "category": "Vehicle",               // frontmatter `type` verbatim: Mount | Vehicle | …
  "cost": "40000 GP", "tags": ["vehicle"],
  "vehicle": { "ac": 16, "hp": 600, "damageThreshold": 20,
    "flySpeed": 100, "hover": true, "crew": 10, "passengers": 40,
    "cargoTons": 2, "crewStations": [ { "id": "helm", "count": 1 } ] },
  "text": "…speed / crew / cargo / AC / HP as prose…" }
```

### `poison` (data/srd/poisons/)
```jsonc
{ "id": "assassins-blood", "kind": "poison", "name": "Assassin’s Blood", "edition": "2024",
  "rarity": "Rare",
  "delivery": "Ingested",              // Injury | Ingested | Inhaled | Contact (browse filter)
  "cost": "150 GP", "tags": ["Poison", "Consumable"],
  "text": "…save DC / damage / condition as prose…" }
```

### `magic-item` (data/srd/magic-items/)
```jsonc
{ "id": "amulet-of-health", "kind": "magic-item", "name": "Amulet of Health", "edition": "2024",
  "itemType": "Wondrous Item",         // frontmatter `type` verbatim (may carry a parenthetical)
  "rarity": "Rare", "attunement": true,
  "tags": ["neck", "jewelry", "wondrous-item"],
  "text": "…prose…" }
```

### `supplement` — what one source adds to another's entries

A book often says more about an entry the SRD already has: its own name for a
spell, its lore, or its class on the spell's list. The entry exists once, in the
source that owns it, and the book ships a supplement:
```jsonc
{ "id": "more-spell-list", "kind": "supplement", "name": "Tinker spells", "book": "more",
  "target": { "kind": "spell", "ids": ["fireball", "shield"] },
  "set": { "lore": "…" },               // replaces whole top-level fields
  "add": { "classes": ["tinker"] } }    // appends what a top-level list lacks
```
`set` and `add` never name `id`, `kind` or `book`: the entry keeps its owner and
identity, so saved characters and links do not change. Supplements apply in ID
order, `set` before `add`. An entry no enabled source has is ignored, and turning
the supplement's book off removes the change. The Engine applies the same rules
([contract](../../addon-dnd-engine/contract/README.md#supplements)). A renamed
entry still answers to its first name in search and links. The open rules ship no
supplements; they are for sources that build on them.

### Records of other sources

The browser lists the records of every active `dnd5e.rules-data` provider
together. Two optional fields let a provider steer that:

- `unlisted: true` on a record keeps it out of the list, search and links while
  sheets can still use it, such as homebrew the DM has not revealed.
- `ownLinks: ["magic-item"]` on a `book` record names the kinds of that book
  whose links its own add-on answers. The host leaves a link with two answers
  unresolved, so the Compendium then stays silent.

A provider that cannot be read, or that repeats an entry another source has, is
left out as a whole and named on the page.

### `i18n` (data/i18n/) — record translation overlays, NOT browse content
A language has one or more records, which ship in the `rules` content set like every
record and, like every record, need a `name`. It has no `book`, so source selection
never hides it. The `entries` map may be partial; fields absent from it fall
back to the English base record.
```jsonc
{ "id": "cs", "kind": "i18n", "name": "Čeština", // id = the BCP 47 language tag, or a part: "cs.spells"
  "entries": {                          // record-field overlays
    "spell:shield.name": "Štít",        // "<kind>:<id>.<field>"
    "class:wizard.name": "Kouzelník",
    "class:wizard.text": "…" } }        // fields: name | text | lore | excerpt
```
**Entry keys.** Keys are **kind-qualified**: `"<kind>:<id>.<field>"`
(fields `name` | `text` | `lore` | `excerpt`). Ids are unique only *within* a kind and several ids
exist in two kinds (`armor:shield` vs `spell:shield`, `class:druid` vs
`monster:druid`, …), so the kind is always part of the key. Record IDs may
contain dots, so the field is the text after the last dot. Keys never target
another `i18n` record. An entry for a record that is not in the effective
index (a disabled book, another provider's record) is ignored.

**Validation.** `contracts/rule-record.schema.json` checks the language tag,
key grammar and non-empty string values when the host inspects the package;
`tests/data-integrity.mts` checks that every key names an existing record
field with an English value. One overlay is one content record of at most 2 MiB, so a
full translation is split into parts (`cs.spells`, `cs.monsters`); their entries are
read as one. Another data add-on that provides `dnd5e.rules-data` can ship them too.

**Applying an overlay** (the browser does this; service consumers do the same):

1. Merge each language's parts, then pick the overlays for the reader's language tag: the exact tag, then each
   shorter base tag (`pt-BR`, then `pt`). English needs no overlay.
2. For each record and each field (`name`, `text`, `lore`, `excerpt`) the record has as a string,
   use the first overlay in that order whose `entries` has
   `"<kind>:<id>.<field>"`; otherwise keep the English value.
3. Never change `id`, `kind` or any other field. Identity, saved choices and
   wiki links keep using the English record's ID.

The Compendium browser loads overlays with the rest of the set, keeps them
out of browse, search and wiki results, and shows `name`/`text`/`lore` in the host's
`ui.i18n` interface language (`src/overlays.ts`). Search matches both the
translated and the English name, and `[[English Name|kind]]` links still
resolve. Host search and campaign wiki-link results stay English.

**Service consumers.** Overlays are ordinary `dnd5e.rules-data` records; the
contract and its methods are unchanged. Consumers that query by `kind` never
see them: the Engine and Homebrew do, and Sheets reads records through the
Engine. Only the catalog's `kinds` counts list `i18n`. A consumer that wants
translated fields asks for them explicitly, from the same provider as the
records it translates:

```jsonc
{ "setId": "rules", "kind": "i18n", "limit": 200 }  // query: every language and part
```

and applies the steps above. A missing overlay, or a missing entry, means
English. The add-on's UI catalogs are separate: `locales/<locale>.json` holds
interface messages that the host serves through `ui.i18n`. Overlays carry
record content only.

### Prescribed origin feat choices

An origin declaring `originFeat` may also declare `originFeatChoices`, a map from that feat's local enumerated choice ID to a member of its finite `from` pool. For example, `{"originFeat":"magic-initiate","originFeatChoices":{"spell-list":"wizard"}}` fixes the list for that acquisition only. Consumers constrain its options and apply the declared default; other acquisitions retain their own choices.

Magic Initiate uses `repeatable: {"by":"choice","choice":"spell-list"}` and three `choicePackages` for Cleric, Druid and Wizard. Each package declares both cantrips and the level-one spell from the same single list. The host and Sheets do not contain feat-specific list rules.

### Item attunement prerequisites

An item may declare `attunementPrerequisites` using the Engine's generic
prerequisite vocabulary. `{"classes":{"wizard":1}}` requires at least one
Wizard level; multiple entries require all named classes. `any`/ `all` compose
predicates, and `{"spellcaster":true}` requires an intrinsic class/trait spell
capability rather than an item. Unsupported requirements use `{"text":"…"}`
and require explicit DM adjudication; omission is not a way to encode a
restriction. 

Prerequisite eligibility does not declare an item's effects implemented; that
is what `characterMechanics` says.
