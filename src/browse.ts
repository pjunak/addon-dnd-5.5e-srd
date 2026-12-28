import {
  compareRecords,
  matchesSearch,
  normalizeSearch,
  scalarText,
  searchTerms,
  sourcesOf,
  type RecordLookup,
  type RuleRecord,
} from "./records.js";
import type { Translate } from "./i18n.js";
import { namesOf } from "./supplements.js";

export const kinds = [
  ["class", "classes"],
  ["subclass", "subclasses"],
  ["feature", "features"],
  ["species", "species"],
  ["background", "backgrounds"],
  ["feat", "feats"],
  ["spell", "spells"],
  ["armor", "armor"],
  ["weapon", "weapons"],
  ["gear", "gear"],
  ["tool", "tools"],
  ["pack", "packs"],
  ["mount", "mounts"],
  ["poison", "poisons"],
  ["magic-item", "magicItems"],
  ["monster", "monsters"],
  ["rule", "rules"],
] as const;
export const domains = [
  { id: "characters", kinds: ["class", "subclass", "species", "background", "feat", "feature"] },
  { id: "magic", kinds: ["spell", "magic-item"] },
  { id: "equipment", kinds: ["weapon", "armor", "gear", "tool", "pack", "mount", "poison"] },
  { id: "bestiary", kinds: ["monster"] },
  { id: "rules", kinds: ["rule"] },
];
export interface Selection {
  kind: string;
  id: string;
  search: string;
  filters: Record<string, string>;
  sort: string;
}
export function emptySelection(kind = ""): Selection {
  return { kind, id: "", search: "", filters: {}, sort: "" };
}
const filterFields: Readonly<Record<string, readonly string[]>> = {
  class: ["caster"],
  species: ["size"],
  background: ["abilityScores"],
  armor: ["armorType"],
  gear: ["cost"],
  tool: ["type", "ability", "cost"],
  pack: ["cost"],
  poison: ["delivery", "rarity"],
  spell: ["level", "school", "classes", "ritual", "concentration"],
  subclass: ["classId"],
  feature: ["classId", "scope", "category"],
  feat: ["category"],
  weapon: ["category"],
  "magic-item": ["itemType", "rarity", "attunement"],
  mount: ["category"],
  rule: ["category"],
  monster: ["crValue", "creatureType"],
};
export function fieldsFor(kind: string): readonly string[] {
  return [...(filterFields[kind] ?? []), "book"];
}
export function sortsFor(kind: string): readonly string[] {
  if (["spell", "feature"].includes(kind)) return ["level", "name"];
  if (kind === "monster") return ["crValue", "name"];
  if (["armor", "weapon", "gear", "tool", "pack", "mount", "poison", "magic-item"].includes(kind))
    return ["name", "cost"];
  return ["name"];
}
export function parseSelection(
  query: readonly (readonly [string, string])[],
  bestiary = false,
): Selection {
  const p = new Map(
    query.filter(([key], index) => query.findIndex(([other]) => other === key) === index),
  );
  const selection = emptySelection(bestiary ? "monster" : (p.get("kind") ?? ""));
  if (
    selection.kind &&
    !kinds.some(([kind]) => kind === selection.kind) &&
    selection.kind !== "book"
  )
    selection.kind = "invalid";
  selection.id = p.get("id") ?? "";
  selection.search = p.get("q") ?? "";
  selection.sort = sortsFor(selection.kind).includes(p.get("sort") ?? "") ? p.get("sort")! : "";
  for (const field of fieldsFor(selection.kind))
    if (p.get(field)) selection.filters[field] = p.get(field)!;
  return selection;
}
export function selectionHref(base: string, selection: Selection): string {
  const p = new URLSearchParams();
  if (selection.kind) p.set("kind", selection.kind);
  if (selection.id) p.set("id", selection.id);
  if (selection.search) p.set("q", selection.search);
  if (selection.sort) p.set("sort", selection.sort);
  for (const field of fieldsFor(selection.kind))
    if (selection.filters[field]) p.set(field, selection.filters[field]);
  return base + (p.size ? `?${p}` : "");
}
export function costToCopper(value: unknown): number | undefined {
  const match = /^([\d,.]+)\s*(cp|sp|ep|gp|pp)$/iu.exec(scalarText(value).trim());
  if (!match) return undefined;
  return (
    Number(match[1]!.replace(/,/gu, "")) *
    ({ cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 }[match[2]!.toLowerCase()] ?? 1)
  );
}
export function valuesFor(record: RuleRecord, field: string): readonly string[] {
  if (field === "book") return sourcesOf(record);
  if (field === "caster") return [record.spellcasting ? "caster" : "martial"];
  if (field === "scope") return [record.subclassId ? "subclass" : "class"];
  if (field === "cost") {
    const copper = costToCopper(record.cost);
    return copper === undefined
      ? []
      : [copper < 100 ? "t1" : copper < 1000 ? "t2" : copper < 10000 ? "t3" : "t4"];
  }
  const value = record[field];
  if (["ritual", "concentration", "attunement"].includes(field)) return [value ? "yes" : "no"];
  return (Array.isArray(value) ? value : [value])
    .filter((v) => v !== null && v !== undefined && v !== "" && typeof v !== "object")
    .map(String);
}
export function matchesFilters(
  record: RuleRecord,
  filters: Readonly<Record<string, string>>,
  except = "",
): boolean {
  return Object.entries(filters).every(
    ([field, value]) => field === except || !value || valuesFor(record, field).includes(value),
  );
}
export function selectedRecords(
  records: readonly RuleRecord[],
  selection: Selection,
): readonly RuleRecord[] {
  const sort = selection.sort || sortsFor(selection.kind)[0];
  const search = normalizeSearch(selection.search),
    terms = searchTerms(selection.search);
  const matches = records.filter(
    (record) =>
      (!selection.kind || record.kind === selection.kind) &&
      matchesSearch(record, terms) &&
      matchesFilters(record, selection.filters),
  );
  // Name matches rank first: exact, then prefix, then anywhere, then prose only.
  const scores = new Map<RuleRecord, number>();
  if (search)
    for (const record of matches) {
      const ranks = namesOf(record).map((value) => {
        const name = normalizeSearch(value);
        return name === search ? 0 : name.startsWith(search) ? 1 : name.includes(search) ? 2 : 3;
      });
      scores.set(record, Math.min(...ranks));
    }
  const score = (record: RuleRecord): number => scores.get(record) ?? 0;
  return matches.sort(
    (a, b) =>
      score(a) - score(b) ||
      (sort === "name"
        ? 0
        : sort === "cost"
          ? (costToCopper(a.cost) ?? Infinity) - (costToCopper(b.cost) ?? Infinity)
          : (Number(a[sort!]) || 0) - (Number(b[sort!]) || 0)) ||
      compareRecords(a, b),
  );
}
export function fieldLabel(field: string, t: Translate): string {
  const aliases: Record<string, string> = {
    caster: "filter.type",
    abilityScores: "filter.ability",
    crValue: "filter.cr",
    book: "filter.book",
    classes: "kindName.class",
    classId: "kindName.class",
    scope: "filter.scope",
    school: "filter.school",
    delivery: "filter.delivery",
    type: "filter.type",
    ability: "filter.ability",
  };
  return t(aliases[field] ?? `label.${field}`);
}
/** The catalog key prefix that names a field's values, or "" when values name themselves. */
export function valueLabelPrefix(kind: string, field: string): string {
  if (field === "armorType") return "armor";
  if (field === "range" && kind === "weapon") return "weapon";
  if (field !== "category") return "";
  if (kind === "feature") return "featureCat";
  return kind === "feat" || kind === "weapon" ? kind : "";
}
export function optionLabel(
  field: string,
  value: string,
  lookup: RecordLookup,
  t: Translate,
  kind = "",
): string {
  if (["book", "classes", "classId"].includes(field))
    return lookup(field === "book" ? "book" : "class", value)?.name ?? value;
  if (field === "level") return value === "0" ? t("spell.cantrip") : t("spell.lvl", { n: value });
  if (field === "cost") return t(`costTier.${value}`);
  if (value === "yes") return t("misc.yes");
  if (value === "no") return t("filter.no");
  if (field === "caster") return t(`misc.${value}`);
  if (field === "scope") return t(`kindName.${value}`);
  if (field === "crValue")
    return `CR ${value === "0.125" ? "1/8" : value === "0.25" ? "1/4" : value === "0.5" ? "1/2" : value}`;
  const prefix = valueLabelPrefix(kind, field);
  const label = prefix ? t(`${prefix}.${value}`) : value;
  return label === `${prefix}.${value}` ? value : label;
}
