// Hover cards for wiki references (wiki-links.v1 `preview`). A card shows what a
// reader needs at the table: structured facts, then the rules text. Lore and
// anything else only the page shows set `more`.
import type { WikiPreview, WikiPreviewFact } from "./codex/browser-sdk.js";
import {
  isStatisticTrait,
  metadataValue,
  monsterStatistics,
  recordSummary,
  weaponProperties,
} from "./details.js";
import type { Translate } from "./i18n.js";
import { scalarText, type RecordLookup, type RuleRecord } from "./records.js";

type Tone = NonNullable<NonNullable<WikiPreview["badges"]>[number]["tone"]>;
interface Card {
  title: string;
  kind?: string;
  subtitle?: string;
  badges: { label: string; tone: Tone }[];
  tiles: WikiPreviewFact[];
  scores: WikiPreviewFact[];
  pairs: WikiPreviewFact[];
  steps: WikiPreviewFact[];
  body: string;
  more: boolean;
}

/** Body length a card shows before it stops at a paragraph and points to the page. */
const bodyLength: Readonly<Record<string, number>> = { monster: 8_000, species: 2_500 };
const defaultBodyLength = 1_500;

/** One line of plain text within the contract's limit; empty when there is nothing. */
function line(value: unknown, max: number): string {
  const text = scalarText(value)
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
function fact(label: string, value: unknown, note?: unknown): WikiPreviewFact | undefined {
  const shown = line(value, 1_000);
  if (!shown) return undefined;
  const small = line(note, 120);
  return { label: line(label, 60), value: shown, ...(small ? { note: small } : {}) };
}
const present = <T>(items: readonly (T | undefined)[]): T[] =>
  items.filter((item): item is T => item !== undefined);

/** `### Name` followed by a paragraph becomes a run-in `***Name.***` lead. */
function runIn(markdown: string): string {
  return markdown.replace(
    /^#{3,6}[ \t]+(.+?)[ \t]*\n+(?=[^\n#|>\-*\d\s])/gmu,
    (_, name: string) => `***${name}${/[.!?:]$/u.test(name) ? "" : "."}*** `,
  );
}

const headingLine = /^#{1,6}\s/u;
const isHeading = (block: string): boolean =>
  block.split("\n").every((line) => headingLine.test(line));
/** A Markdown table, with any heading lines right above it as its caption. */
function isTable(block: string): boolean {
  const rows = block.split("\n").filter((line) => !headingLine.test(line));
  return rows.length > 0 && rows.every((line) => line.trimStart().startsWith("|"));
}

/**
 * Whole paragraphs up to `max` characters; `cut` when something was left out.
 * Tables and their captions stay on the page, since a card is read at a glance.
 */
export function rulesBody(text: string, name: string, max: number): { body: string; cut: boolean } {
  let source = text.replace(/\r\n/gu, "\n").trim();
  const title = /^#{1,3}\s+(.+?)\s*\n+/u.exec(source);
  if (title && title[1]!.trim().toLowerCase() === name.trim().toLowerCase())
    source = source.slice(title[0].length);
  const all = runIn(source)
    .split(/\n{2,}/u)
    .map((block) => block.trim())
    .filter(Boolean);
  const blocks = all.filter(
    (block, index) => !isTable(block) && !(isHeading(block) && isTable(all[index + 1] ?? "")),
  );
  const tables = blocks.length < all.length;
  const kept: string[] = [];
  let length = 0;
  for (const block of blocks) {
    if (length + block.length > max) {
      if (!kept.length) {
        // One long paragraph: stop at the last sentence that fits.
        const end = block.slice(0, max).search(/[.!?](?=[^.!?]*$)/u);
        kept.push(`${block.slice(0, end > 0 ? end + 1 : max).trimEnd()} …`);
      }
      return { body: kept.join("\n\n"), cut: true };
    }
    kept.push(block);
    length += block.length + 2;
  }
  return { body: kept.join("\n\n"), cut: tables };
}

const rarityTones: Readonly<Record<string, Tone>> = {
  common: "neutral",
  uncommon: "positive",
  rare: "info",
  "very rare": "special",
  legendary: "accent",
  artifact: "danger",
};
function rarityBadge(rarity: unknown): { label: string; tone: Tone } | undefined {
  const label = line(rarity, 60);
  if (!label) return undefined;
  const key = Object.keys(rarityTones)
    .sort((a, b) => b.length - a.length)
    .find((name) => label.toLowerCase().startsWith(name));
  return { label, tone: (key && rarityTones[key]) || "neutral" };
}
const names = (ids: unknown, kind: string, lookup: RecordLookup): string =>
  (Array.isArray(ids) ? ids : [ids])
    .filter((id): id is string => typeof id === "string" && id !== "")
    .map((id) => lookup(kind, id)?.name ?? id)
    .join(", ");
/** Who may attune, from the structured predicate (data/SCHEMA.md, attunement prerequisites). */
function attunedBy(record: RuleRecord, lookup: RecordLookup, t: Translate): string {
  const describe = (value: unknown): string => {
    if (!value || typeof value !== "object") return "";
    const predicate = value as Record<string, unknown>;
    if (typeof predicate.text === "string") return predicate.text;
    if (predicate.spellcaster === true) return t("misc.spellcaster");
    if (Array.isArray(predicate.any))
      return predicate.any.map(describe).filter(Boolean).join(" / ");
    if (predicate.classes && typeof predicate.classes === "object")
      return names(Object.keys(predicate.classes), "class", lookup);
    return "";
  };
  return describe(record.attunementPrerequisites) || scalarText(record.attunementRequirement);
}
/** Levels with their features as compact steps ("3" → "Improved Critical, …"). */
function levelSteps(rows: readonly { level: number; name: string }[]): WikiPreviewFact[] {
  const byLevel = new Map<number, string[]>();
  for (const row of rows)
    if (row.level > 0 && row.name)
      byLevel.set(row.level, [...(byLevel.get(row.level) ?? []), row.name]);
  return present(
    [...byLevel]
      .sort(([a], [b]) => a - b)
      .slice(0, 40)
      .map(([level, features]) => fact(String(level), features.join(", "))),
  );
}
/** Weapon property and mastery definitions (PHB rule records) a card links to. */
function weaponTerm(
  lookup: RecordLookup,
  group: "property" | "mastery",
  key: string,
  name: string,
): string {
  const id = `srd-weapon-${group}-${key.toLowerCase().replace(/[^a-z0-9]+/gu, "-")}`;
  return lookup("rule", id) ? `[[${name}|rule:${id}]]` : name;
}
const ruleTerms: Readonly<Record<string, string>> = {
  "weapon-property": "label.weaponProperty",
  "weapon-mastery": "label.mastery",
};
const field = (record: RuleRecord, name: string, t: Translate, label = `label.${name}`) =>
  fact(t(label), metadataValue(record, name, t));

function fill(card: Card, record: RuleRecord, lookup: RecordLookup, t: Translate): void {
  const value = (name: string): string => metadataValue(record, name, t);
  switch (record.kind) {
    case "spell": {
      card.subtitle = line(recordSummary(record, t), 300);
      if (record.ritual) card.badges.push({ label: t("label.ritual"), tone: "info" });
      if (record.concentration)
        card.badges.push({ label: t("label.concentration"), tone: "accent" });
      // "Reaction, which you take when …": the tile keeps the action, the trigger
      // is its note, or a line of its own when too long for a note.
      const [time, trigger = ""] = scalarText(record.castingTime).split(/, (?=which )/u);
      card.tiles = present([
        fact(t("label.castingTime"), time, trigger.length <= 120 ? trigger : ""),
        field(record, "range", t),
        fact(
          t("label.components"),
          Array.isArray(record.components) ? record.components.join(", ") : "",
        ),
        field(record, "duration", t),
      ]);
      card.pairs = present([
        fact(t("label.castingTime"), trigger.length > 120 ? trigger : ""),
        field(record, "material", t),
        fact(t("label.classes"), names(record.classes, "class", lookup)),
      ]);
      return;
    }
    case "monster": {
      card.subtitle = line(
        [record.type, record.alignment]
          .map((v) => scalarText(v))
          .filter(Boolean)
          .join(", "),
        300,
      );
      const split = (text: string): [string, string] => {
        const at = text.indexOf(" ");
        return at < 0
          ? [text, ""]
          : [text.slice(0, at), text.slice(at + 1).replace(/^\((.*)\)$/u, "$1")];
      };
      const [hp, dice] = split(scalarText(record.hp));
      const [cr, xp] = split(scalarText(record.cr) || scalarText(record.crValue));
      card.tiles = present([
        fact(t("label.baseAC"), record.ac),
        fact(t("label.hp"), hp, dice),
        fact(t("label.speed"), record.speed),
        fact(t("label.cr"), cr, xp),
      ]);
      const stats =
        record.stats && typeof record.stats === "object"
          ? (record.stats as Record<string, unknown>)
          : {};
      card.scores = present(
        ["STR", "DEX", "CON", "INT", "WIS", "CHA"].map((ability) => {
          const score = Number(stats[ability]);
          if (!Number.isFinite(score)) return undefined;
          const modifier = Math.floor((score - 10) / 2);
          return fact(t(`ability.${ability}`), `${modifier >= 0 ? "+" : ""}${modifier}`, score);
        }),
      );
      card.pairs = present(
        monsterStatistics(record, t)
          .slice(0, 16)
          .map((stat) => fact(stat.label, stat.value)),
      );
      return;
    }
    case "magic-item": {
      card.subtitle = line(record.itemType, 300);
      const rarity = rarityBadge(record.rarity);
      if (rarity) card.badges.push(rarity);
      if (record.attunement) card.badges.push({ label: t("label.attunement"), tone: "accent" });
      card.pairs = present([
        fact(t("label.attunedBy"), record.attunement ? attunedBy(record, lookup, t) : ""),
      ]);
      card.tiles = present([field(record, "weight", t)]);
      return;
    }
    case "weapon": {
      const mastery = scalarText(record.mastery);
      card.subtitle = line([value("category"), value("range")].filter(Boolean).join(" · "), 300);
      card.tiles = present([
        field(record, "damage", t),
        fact(t("label.mastery"), mastery && weaponTerm(lookup, "mastery", mastery, mastery)),
        field(record, "weight", t),
      ]);
      card.pairs = present([
        fact(
          t("label.properties"),
          weaponProperties(record, (key, name) => weaponTerm(lookup, "property", key, name)),
        ),
      ]);
      return;
    }
    case "armor":
      card.subtitle = line(value("armorType"), 300);
      card.tiles = present([
        field(record, "baseAC", t),
        field(record, "strReq", t),
        field(record, "stealthDisadvantage", t, "label.stealth"),
        field(record, "weight", t),
      ]);
      return;
    case "class": {
      const casting = value("spellcasting");
      card.tiles = present([
        field(record, "hitDie", t),
        fact(
          t("label.primaryAbility"),
          Array.isArray(record.primaryAbility) ? record.primaryAbility.join(" / ") : "",
        ),
        field(record, "savingThrows", t, "label.saves"),
        casting ? fact(t("label.spellcasting"), casting) : undefined,
      ]);
      const start = record.startingProficiencies;
      const proficiencies =
        start && typeof start === "object" ? (start as Record<string, unknown>) : {};
      const labels = (items: unknown, prefix: string): string =>
        (Array.isArray(items) ? items : [])
          .map((item) => {
            const key = `${prefix}.${scalarText(item)}`,
              label = t(key);
            return label === key ? scalarText(item) : label;
          })
          .join(", ");
      card.pairs = present([
        fact(t("label.armorTraining"), labels(proficiencies.armor, "armor")),
        fact(t("label.weapons"), labels(proficiencies.weapons, "weapon")),
      ]);
      card.steps = levelSteps(
        (Array.isArray(record.progression) ? record.progression : []).flatMap((row: unknown) => {
          const entry = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
          return (Array.isArray(entry.features) ? entry.features : []).map((name: unknown) => ({
            level: Number(entry.level) || 0,
            name: scalarText(name),
          }));
        }),
      );
      card.body = "";
      card.more = true;
      return;
    }
    case "subclass": {
      card.subtitle = line(names(record.classId, "class", lookup), 300);
      card.steps = levelSteps(
        (Array.isArray(record.features) ? record.features : []).map((feature: unknown) => {
          const entry =
            feature && typeof feature === "object" ? (feature as Record<string, unknown>) : {};
          return { level: Number(entry.level) || 0, name: scalarText(entry.name) };
        }),
      );
      card.body = scalarText(record.excerpt) || card.body;
      card.more = true;
      return;
    }
    case "feature": {
      const owner = record.subclassId
        ? names(record.subclassId, "subclass", lookup)
        : names(record.classId, "class", lookup);
      card.subtitle = line(
        [
          owner,
          record.level ? t("label.levelN", { n: scalarText(record.level) }) : value("category"),
        ]
          .filter(Boolean)
          .join(" · "),
        300,
      );
      return;
    }
    case "feat":
      card.subtitle = line(value("category"), 300);
      if (record.repeatable) card.badges.push({ label: t("label.repeatable"), tone: "neutral" });
      card.pairs = present([field(record, "prerequisites", t, "label.prereq")]);
      return;
    case "species":
      card.subtitle = line(value("creatureType"), 300);
      card.tiles = present([
        field(record, "size", t),
        field(record, "speeds", t, "label.speed"),
        field(record, "senses", t),
      ]);
      card.pairs = present([field(record, "resistances", t), field(record, "lineages", t)]);
      return;
    case "background":
      card.tiles = present([
        fact(
          t("label.abilityScores"),
          Array.isArray(record.abilityScores) ? record.abilityScores.join(", ") : "",
        ),
        fact(t("label.originFeat"), names(record.originFeat, "feat", lookup)),
      ]);
      card.pairs = present([
        fact(t("label.skillProficiencies"), names(record.skillProficiencies, "skill", lookup)),
        fact(t("label.toolProficiency"), names(record.toolProficiency, "tool", lookup)),
      ]);
      return;
    case "tool":
      card.subtitle = line(record.type, 300);
      card.tiles = present([field(record, "ability", t), field(record, "weight", t)]);
      return;
    case "gear":
    case "pack":
      card.tiles = present([field(record, "weight", t)]);
      return;
    case "mount":
      card.subtitle = line(record.category, 300);
      return;
    case "poison": {
      card.subtitle = line(record.delivery, 300);
      const rarity = rarityBadge(record.rarity);
      if (rarity) card.badges.push(rarity);
      return;
    }
    case "rule": {
      const term = ruleTerms[scalarText(record.category)];
      if (term) card.subtitle = t(term);
      // The card explains the term; the page has the whole chapter.
      const section = scalarText(record.text).split(/\n(?=##?\s)/u)[0] ?? "";
      if (section.length < scalarText(record.text).trim().length) card.more = true;
      card.body = section;
      return;
    }
  }
}

/** The card for `record`, within the wiki-links.v1 preview limits. */
export function recordPreview(record: RuleRecord, lookup: RecordLookup, t: Translate): WikiPreview {
  const card: Card = {
    title: line(record.name, 200),
    kind: line(t(`kindName.${record.kind}`), 80),
    badges: [],
    tiles: [],
    scores: [],
    pairs: [],
    steps: [],
    body: scalarText(record.text),
    more: typeof record.lore === "string" && record.lore.trim() !== "",
  };
  fill(card, record, lookup, t);
  let markdown = card.body;
  if (record.kind === "monster") {
    // Traits the stat block prints, unless the text already has its own Traits section.
    const traits = (Array.isArray(record.traits) ? record.traits : []).filter(
      (trait: unknown): trait is { name: string; text?: unknown } =>
        !!trait &&
        typeof trait === "object" &&
        typeof (trait as { name?: unknown }).name === "string" &&
        !isStatisticTrait((trait as { name: string }).name),
    );
    if (traits.length && !/^#{1,3}\s+Traits\s*$/mu.test(markdown))
      markdown = [
        `## ${t("label.traits")}`,
        ...traits.map((trait) => `***${trait.name}.*** ${scalarText(trait.text)}`),
        markdown,
      ].join("\n\n");
  }
  const { body, cut } = rulesBody(
    markdown,
    record.name,
    bodyLength[record.kind] ?? defaultBodyLength,
  );
  // The price rarely matters at a glance, so it sits in the corner.
  const cost = metadataValue(record, "cost", t),
    footnote = cost ? line(`${t("label.cost")}: ${cost}`, 120) : "";
  return {
    title: card.title || record.id,
    ...(card.kind ? { kind: card.kind } : {}),
    ...(card.subtitle ? { subtitle: card.subtitle } : {}),
    ...(card.badges.length ? { badges: card.badges.slice(0, 8) } : {}),
    ...(card.tiles.length ? { tiles: card.tiles.slice(0, 12) } : {}),
    ...(card.scores.length ? { scores: card.scores.slice(0, 12) } : {}),
    ...(card.pairs.length ? { pairs: card.pairs.slice(0, 16) } : {}),
    ...(card.steps.length ? { steps: card.steps.slice(0, 40) } : {}),
    ...(body ? { body: body.replace(/[^\P{Cc}\n\t]/gu, " ").slice(0, 12_000) } : {}),
    more: card.more || cut,
    ...(footnote ? { footnote } : {}),
  };
}
