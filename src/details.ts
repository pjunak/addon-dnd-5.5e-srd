import { valueLabelPrefix } from "./browse.js";
import { el, link, ruleLink } from "./dom.js";
import { renderMarkdown, type RecordLink } from "./markdown.js";
import {
  compareRecords,
  creatureGroup,
  normalizeSearch,
  scalarText,
  sourcesOf,
  type RecordLookup,
  type RuleRecord,
} from "./records.js";
import type { Translate } from "./i18n.js";

function withoutRepeatedTitle(text: string, name: string): string {
  const source = text.replace(/\r\n/gu, "\n"),
    heading = /^#\s+(.+?)\s*\n+/u.exec(source);
  return heading && normalizeSearch(heading[1]!) === normalizeSearch(name)
    ? source.slice(heading[0].length)
    : source;
}
export function featureSections(
  record: RuleRecord,
  records: readonly RuleRecord[],
): {
  body: string;
  features: readonly { level: number; name: string; id: string; text: string }[];
} {
  const lines = withoutRepeatedTitle(record.text ?? "", record.name).split("\n"),
    body: string[] = [];
  const features = records
    .filter(
      (f) =>
        f.kind === "feature" &&
        !f.category &&
        (record.kind === "class"
          ? f.classId === record.id && !f.subclassId
          : f.subclassId === record.id),
    )
    .map((f) => ({ level: Number(f.level) || 0, name: f.name, id: f.id, text: f.text ?? "" }));
  for (let i = 0; i < lines.length;) {
    const match = /^###\s+Level\s+(\d+):\s*(.+?)\s*$/iu.exec(lines[i]!);
    if (!match) {
      body.push(lines[i++]!);
      continue;
    }
    const text: string[] = [];
    i++;
    while (i < lines.length && !/^(?:#{1,2}\s+\S|###\s+Level\s+\d+:)/iu.test(lines[i]!))
      text.push(lines[i++]!);
    const name = match[2]!,
      shared: Record<string, string> = {
        "ability score improvement": "ability-score-improvement",
        "epic boon": "epic-boon",
      };
    features.push({
      level: Number(match[1]),
      name,
      id: shared[name.toLowerCase()] ?? "",
      text: text.join("\n").trim(),
    });
  }
  features.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  return { body: body.join("\n").trim(), features };
}
const metadata: Readonly<Record<string, readonly string[]>> = {
  class: ["hitDie", "savingThrows", "spellcasting", "weaponMastery", "subclassLevel"],
  subclass: ["classId", "subclassLevel", "spellcasting"],
  feature: ["classId", "subclassId", "level", "category"],
  species: ["creatureType", "size", "speeds", "senses", "resistances", "lineages"],
  background: ["abilityScores", "originFeat", "skillProficiencies", "toolProficiency"],
  feat: ["category", "prerequisites", "repeatable"],
  spell: ["classes", "castingTime", "range", "components", "material", "duration"],
  armor: ["armorType", "baseAC", "strReq", "stealthDisadvantage", "cost", "weight"],
  weapon: ["category", "damage", "properties", "mastery", "range", "cost", "weight"],
  "magic-item": ["itemType", "rarity", "attunement", "cost", "weight"],
  tool: ["type", "ability", "cost", "weight"],
  gear: ["cost", "weight"],
  pack: ["cost", "weight"],
  mount: ["category", "speed", "capacity", "cost"],
  poison: ["delivery", "rarity", "cost"],
  rule: ["category", "tags"],
};
const references: Readonly<Record<string, string>> = {
  classId: "class",
  classes: "class",
  subclassId: "subclass",
  feat: "feat",
  originFeat: "feat",
  tool: "tool",
};
const labelAliases: Readonly<Record<string, string>> = {
  savingThrows: "saves",
  weaponMastery: "mastery",
  prerequisites: "prereq",
  stealthDisadvantage: "stealth",
  feat: "originFeat",
  speeds: "speed",
  creatureType: "type",
};
const titleCase = (value: string): string =>
  value.replace(/(^|[\s-])([a-z])/gu, (_, gap: string, c: string) => gap + c.toUpperCase());
function distance(value: unknown): string {
  return `${scalarText(value)} ft.`;
}
function rangePair(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const pair = value as Record<string, unknown>;
  return `${scalarText(pair.normal)}/${scalarText(pair.long)} ft.`;
}
/**
 * Weapon properties with the range and ammunition the property needs; `show`
 * writes each property's name, such as a link.
 */
export function weaponProperties(
  record: RuleRecord,
  show: (property: string, name: string) => string = (_, name) => name,
): string {
  const properties = Array.isArray(record.properties) ? record.properties : [];
  return properties
    .map((property) => {
      const name = show(scalarText(property), titleCase(scalarText(property)));
      const detail =
        property === "ammunition"
          ? [rangePair(record.rangeNormalLong), scalarText(record.ammunitionType)]
          : property === "thrown"
            ? [rangePair(record.thrownRange)]
            : [];
      const shown = detail.filter(Boolean).join("; ");
      return shown ? `${name} (${shown})` : name;
    })
    .join(", ");
}
/** Walking speed first; other speeds named. "speed" means equal to the walking speed. */
function speeds(value: Record<string, unknown>): string {
  const walk = value.walk;
  return Object.entries(value)
    .map(([mode, speed]) => {
      const feet = distance(speed === "speed" ? walk : speed);
      return mode === "walk" ? feet : `${titleCase(mode)} ${feet}`;
    })
    .sort((a, b) => Number(/^\D/u.test(a)) - Number(/^\D/u.test(b)))
    .join(", ");
}
/** Statistic lines the Monster Manual records print as leading pseudo-traits. */
const statisticTraits = new Set([
  "Saving Throws",
  "Skills",
  "Resistances",
  "Vulnerabilities",
  "Immunities",
  "Damage Resistances",
  "Damage Vulnerabilities",
  "Damage Immunities",
  "Condition Immunities",
  "Gear",
  "Senses",
  "Languages",
]);
export function isStatisticTrait(name: string): boolean {
  return statisticTraits.has(name);
}
const words = (key: string): string =>
  titleCase(key.replace(/([a-z])([A-Z])/gu, "$1 $2")).replace(/ (Of|And|The) /gu, (w) =>
    w.toLowerCase(),
  );
/** Arrays of type names are title-cased; free text (`capitalise` false) stays as written. */
function listText(value: unknown, capitalise = true): string {
  if (Array.isArray(value))
    return value
      .map((item) => (capitalise ? titleCase(scalarText(item)) : scalarText(item)))
      .join(", ");
  if (value && typeof value === "object")
    return Object.entries(value)
      .map(([key, bonus]) => `${words(key)} ${scalarText(bonus)}`)
      .join(", ");
  return scalarText(value);
}
export interface MonsterStatistic {
  readonly label: string;
  readonly value: string;
  /** The line is one of the record's printed traits rather than built from fields. */
  readonly printed: boolean;
}
/** Saving throws, skills, defences, senses and languages, printed or from fields. */
export function monsterStatistics(record: RuleRecord, t: Translate): readonly MonsterStatistic[] {
  const printed = (Array.isArray(record.traits) ? record.traits : [])
    .filter(
      (trait): trait is { name: string; text?: unknown } =>
        !!trait && typeof trait === "object" && isStatisticTrait(String(trait.name)),
    )
    .map((trait) => ({ label: trait.name, value: scalarText(trait.text), printed: true }));
  const has = (label: string): boolean => printed.some((line) => line.label === label);
  const senses = [
    // Field senses are "Darkvision 60"; the printed form says feet.
    listText(record.senses, false).replace(/(\d)(?=,|$)/gu, "$1 ft."),
    typeof record.passivePerception === "number"
      ? `${t("label.passivePerception")} ${record.passivePerception}`
      : "",
  ]
    .filter(Boolean)
    .join("; ");
  const immunities = [listText(record.damageImmunities), listText(record.conditionImmunities)]
    .filter(Boolean)
    .join("; ");
  const fromFields: [string, string, string][] = [
    ["Saving Throws", t("label.saves"), listText(record.savingThrows)],
    ["Skills", t("label.monsterSkills"), listText(record.skills)],
    ["Resistances", t("label.resistances"), listText(record.resistances)],
    ["Vulnerabilities", t("label.vulnerabilities"), listText(record.vulnerabilities)],
    ["Immunities", t("label.immunities"), immunities],
    ["Senses", t("label.senses"), senses],
    ["Languages", t("label.languages"), listText(record.languages, false)],
  ];
  return [
    ...printed,
    ...fromFields
      .filter(([printedLabel, , value]) => value && !has(printedLabel))
      .map(([, label, value]) => ({ label, value, printed: false })),
  ];
}
function display(value: unknown, t: Translate): string {
  if (typeof value === "boolean") return t(value ? "misc.yes" : "filter.no");
  if (Array.isArray(value)) return value.map((item) => display(item, t)).join(", ");
  if (value && typeof value === "object")
    return Object.entries(value)
      .map(([key, item]) => `${key}: ${display(item, t)}`)
      .join(" · ");
  return scalarText(value);
}
export function metadataValue(record: RuleRecord, field: string, t: Translate): string {
  const value = record[field];
  if (field === "baseAC")
    return record.armorType === "shield"
      ? `+${scalarText(record.acBonus) || "0"}`
      : `${scalarText(value) || "—"}${record.dexCap === 0 ? "" : record.dexCap == null ? " + Dex" : ` + Dex (max ${scalarText(record.dexCap)})`}`;
  if (field === "damage")
    return [
      scalarText(value),
      scalarText(record.damageType),
      record.versatileDamage ? `(${scalarText(record.versatileDamage)})` : "",
    ]
      .filter(Boolean)
      .join(" ");
  if (field === "properties" && record.kind === "weapon") return weaponProperties(record);
  if (field === "creatureType" && record.kind === "species") return scalarText(value) || "Humanoid";
  if (field === "speeds" && value && typeof value === "object")
    return speeds(value as Record<string, unknown>);
  if (field === "senses" && value && typeof value === "object")
    return Object.entries(value)
      .map(([sense, range]) => `${titleCase(sense)} ${distance(range)}`)
      .join(", ");
  if (field === "resistances" && Array.isArray(value))
    return value.map((item) => titleCase(scalarText(item))).join(", ");
  if (field === "stealthDisadvantage") return value ? t("misc.disadvantage") : "";
  if (field === "strReq")
    return value && value !== "0"
      ? scalarText(value).startsWith("Str")
        ? scalarText(value)
        : `Str ${scalarText(value)}`
      : "";
  if (field === "lineages" && Array.isArray(value))
    return value
      .map((v) => (v && typeof v === "object" ? scalarText(v.name) : ""))
      .filter(Boolean)
      .join(", ");
  if (field === "spellcasting" && value && typeof value === "object") {
    const casting = value as Record<string, unknown>;
    return [
      scalarText(casting.ability),
      t(`cast.${scalarText(casting.type)}`),
      casting.ritual ? t("label.ritual") : "",
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (field === "weaponMastery" && value && typeof value === "object")
    return scalarText((value as Record<string, unknown>).count);
  if (field === "prerequisites" && value && typeof value === "object") {
    const prereq = value as Record<string, unknown>;
    return typeof prereq.text === "string"
      ? prereq.text
      : prereq.level
        ? t("label.levelN", { n: scalarText(prereq.level) })
        : display(value, t);
  }
  if (["repeatable", "attunement"].includes(field) && !value) return "";
  const prefix = valueLabelPrefix(record.kind, field);
  if (prefix && value) {
    const key = `${prefix}.${scalarText(value)}`,
      label = t(key);
    return label === key ? display(value, t) : label;
  }
  return display(value, t);
}
export function recordSummary(record: RuleRecord, t: Translate): string {
  if (record.kind === "spell")
    return `${record.level === 0 ? t("spell.cantrip") : t("spell.lvl", { n: scalarText(record.level) })} · ${scalarText(record.school)}`;
  if (record.kind === "monster")
    return `CR ${scalarText(record.cr) || "—"} · ${scalarText(record.type) || scalarText(record.creatureType)}`;
  if (record.kind === "class") return t(record.spellcasting ? "misc.caster" : "misc.martial");
  if (record.kind === "feature" && record.level)
    return t("label.levelN", { n: scalarText(record.level) });
  return (
    scalarText(record.rarity) ||
    scalarText(record.category) ||
    scalarText(record.armorType) ||
    scalarText(record.cost)
  );
}
export function renderDetail(
  record: RuleRecord,
  records: readonly RuleRecord[],
  lookup: RecordLookup,
  t: Translate,
  recordLink: RecordLink,
): HTMLElement {
  const root = el("article", "codex-reading-flow"),
    heading = el("div", "page-header"),
    title = el("h1", "", record.name);
  title.append(el("span", "codex-count", t(`kindName.${record.kind}`)));
  heading.append(title);
  root.append(heading);
  const badges = el("div", "codex-badge-row"),
    summary = recordSummary(record, t);
  if (record.kind === "monster") {
    if (record.type)
      badges.append(el("span", "codex-badge codex-badge-accent", scalarText(record.type)));
    if (record.alignment) badges.append(el("span", "codex-badge", scalarText(record.alignment)));
    if (record.speed)
      badges.append(el("span", "codex-badge", `${t("label.speed")}: ${scalarText(record.speed)}`));
  } else if (summary) badges.append(el("span", "codex-badge codex-badge-accent", summary));
  for (const field of ["ritual", "concentration"])
    if (record[field]) badges.append(el("span", "codex-badge", t(`label.${field}`)));
  for (const id of sourcesOf(record)) {
    const book = lookup("book", id);
    badges.append(
      book
        ? link(book.name, recordLink("book", id), "codex-badge")
        : el("span", "codex-badge", t("source.unavailable", { id })),
    );
  }
  root.append(badges);
  const group = creatureGroup(record, records);
  if (group.length) {
    const cluster = el("div", "codex-cluster");
    cluster.append(el("span", "codex-kicker", scalarText(record.group)));
    for (const block of group)
      if (block.id === record.id) {
        const current = el("span", "codex-badge codex-badge-accent", block.name);
        current.setAttribute("aria-current", "true");
        cluster.append(current);
      } else cluster.append(ruleLink(block.name, block.kind, block.id));
    root.append(cluster);
  }
  const facts = el("dl", "codex-fact-grid codex-fact-grid-spaced");
  const fact = (label: string, value: string | HTMLElement): void => {
    const box = el("div", "codex-fact"),
      dd = el("dd", "codex-fact-value");
    dd.append(value);
    const term = el("dt", "codex-fact-label");
    term.append(
      ruleLink(
        label,
        record.kind,
        record.id,
        `${record.name} · ${label}: ${dd.textContent ?? ""}\n${record.text ?? ""}`,
      ),
    );
    box.append(term, dd);
    facts.append(box);
  };
  for (const field of metadata[record.kind] ?? []) {
    const value = record[field];
    const kind = references[field];
    let rendered: string | HTMLElement = metadataValue(record, field, t);
    if (!rendered) continue;
    if (kind) {
      const spans = el("span");
      for (const id of Array.isArray(value) ? value : [value]) {
        if (spans.childNodes.length) spans.append(", ");
        const target = typeof id === "string" ? lookup(kind, id) : undefined;
        spans.append(target ? ruleLink(target.name, kind, target.id) : display(id, t));
      }
      rendered = spans;
    }
    fact(
      field === "classId"
        ? t("kindName.class")
        : field === "subclassId"
          ? t("kindName.subclass")
          : t(`label.${labelAliases[field] ?? field}`),
      rendered,
    );
  }
  if (record.kind === "class") {
    const subclasses = records
        .filter((r) => r.kind === "subclass" && r.classId === record.id)
        .slice()
        .sort(compareRecords),
      span = el("span");
    for (const sub of subclasses) {
      if (span.childNodes.length) span.append(", ");
      span.append(ruleLink(sub.name, sub.kind, sub.id));
    }
    if (subclasses.length) fact(t("kind.subclasses"), span);
  }
  if (record.kind === "monster") {
    const headline = el("div", "codex-cluster codex-section"),
      abilities = el("div", "codex-cluster");
    const tile = (
      label: string,
      value: string,
      subtitle: string,
      className: string,
    ): HTMLElement => {
      const box = el("div", `codex-tile ${className}`),
        term = el("div", "codex-tile-label");
      term.append(
        ruleLink(label, record.kind, record.id, `${record.name} · ${label}: ${value} ${subtitle}`),
      );
      box.append(term, el("div", "codex-tile-value", value));
      if (subtitle) box.append(el("div", "codex-meta", subtitle));
      return box;
    };
    for (const [field, label] of [
      ["ac", "baseAC"],
      ["hp", "hp"],
      ["cr", "cr"],
    ]) {
      const value = scalarText(record[field!]) || "—",
        space = value.indexOf(" ");
      headline.append(
        tile(
          t(`label.${label}`),
          space < 0 ? value : value.slice(0, space),
          space < 0 ? "" : value.slice(space + 1),
          "codex-tile-capped codex-tile-accent",
        ),
      );
    }
    const stats =
      record.stats && typeof record.stats === "object"
        ? (record.stats as Record<string, unknown>)
        : {};
    for (const ability of ["STR", "DEX", "CON", "INT", "WIS", "CHA"]) {
      const score = stats[ability],
        modifier = Math.floor((Number(score) - 10) / 2);
      abilities.append(
        tile(
          t(`ability.${ability}`),
          score === undefined || !Number.isFinite(modifier)
            ? "—"
            : `${modifier >= 0 ? "+" : ""}${modifier}`,
          scalarText(score) || "—",
          "codex-tile-compact",
        ),
      );
    }
    root.append(headline, abilities);
    for (const line of monsterStatistics(record, t))
      if (!line.printed) fact(line.label, line.value);
    if (Array.isArray(record.traits))
      for (const trait of record.traits) {
        if (trait && typeof trait === "object" && typeof trait.name === "string")
          fact(trait.name, renderMarkdown(String(trait.text ?? ""), records));
      }
  }
  if (facts.childNodes.length) root.append(facts);
  if (typeof record.lore === "string" && record.lore.trim()) {
    const lore = renderMarkdown(record.lore, records);
    lore.classList.add("comp-lore");
    root.append(lore);
  }
  if (["class", "subclass"].includes(record.kind)) {
    const { body, features } = featureSections(record, records);
    root.append(renderMarkdown(body, records));
    if (features.length) root.append(el("h2", "", t("label.features")));
    for (const feature of features) {
      const h = el("h3", "", feature.level ? `${t("label.levelN", { n: feature.level })}: ` : "");
      h.append(feature.id ? ruleLink(feature.name, "feature", feature.id) : feature.name);
      root.append(h, renderMarkdown(withoutRepeatedTitle(feature.text, feature.name), records));
    }
  } else root.append(renderMarkdown(withoutRepeatedTitle(record.text ?? "", record.name), records));
  const relatedField = (
    {
      spell: "school",
      feat: "category",
      feature: record.category ? "category" : record.subclassId ? "subclassId" : "classId",
      subclass: "classId",
      weapon: "category",
      armor: "armorType",
      mount: "category",
      monster: "creatureType",
    } as Record<string, string>
  )[record.kind];
  const related =
    relatedField && record[relatedField]
      ? records
          .filter(
            (r) =>
              r.kind === record.kind &&
              r.id !== record.id &&
              !group.includes(r) &&
              r[relatedField] === record[relatedField],
          )
          .slice()
          .sort(compareRecords)
          .slice(0, 12)
      : [];
  if (related.length) {
    root.append(el("h2", "codex-kicker", t("related.title")));
    const cluster = el("div", "codex-cluster");
    for (const other of related) cluster.append(ruleLink(other.name, other.kind, other.id));
    root.append(cluster);
  }
  return root;
}
