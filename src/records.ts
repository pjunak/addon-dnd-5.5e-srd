import { namesOf } from "./supplements.js";

export interface RuleRecord {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly book?: string;
  readonly availableIn?: readonly string[];
  readonly edition?: string;
  readonly text?: string;
  readonly [field: string]: unknown;
}

export function scalarText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return "";
}

const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

/** Finds a record by its `(kind, id)` identity. */
export type RecordLookup = (kind: string, id: string) => RuleRecord | undefined;

/** An identity index over a record list, for callers without a repository. */
export function recordLookup(records: readonly RuleRecord[]): RecordLookup {
  const index = new Map(records.map((record) => [`${record.kind}\u0000${record.id}`, record]));
  return (kind, id) => index.get(`${kind}\u0000${id}`);
}

/** Folds case, accents and typographic apostrophes, so "Thieves' Tools" finds "Thieves\u2019 Tools". */
/**
 * The features a class or subclass grants by level, the same ones the Rules
 * Engine gives a character. An entry with a category is an option to choose.
 */
export function grantsFeature(owner: RuleRecord, feature: RuleRecord): boolean {
  return (
    feature.kind === "feature" &&
    !feature.category &&
    feature.level != null &&
    (owner.kind === "class"
      ? feature.classId === owner.id && !feature.subclassId
      : feature.classId === owner.classId && feature.subclassId === owner.id)
  );
}
export function normalizeSearch(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2018\u2019\u02bc]/gu, "'")
    .trim()
    .toLocaleLowerCase("en");
}

export function compareRecords(left: RuleRecord, right: RuleRecord): number {
  return (
    collator.compare(left.name, right.name) ||
    left.kind.localeCompare(right.kind) ||
    left.id.localeCompare(right.id)
  );
}

/** The stat blocks printed under one creature, such as Goblins, weakest first; empty for a creature with one. */
export function creatureGroup(
  record: RuleRecord,
  records: readonly RuleRecord[],
): readonly RuleRecord[] {
  const group = scalarText(record.group);
  if (record.kind !== "monster" || !group) return [];
  const members = records.filter((r) => r.kind === "monster" && scalarText(r.group) === group);
  return members.length > 1 ? members.sort(compareStrength) : [];
}
export function compareStrength(left: RuleRecord, right: RuleRecord): number {
  return Number(left.crValue ?? 0) - Number(right.crValue ?? 0) || compareRecords(left, right);
}

/** A search's normalized terms; every one must appear in a matching record. */
export function searchTerms(search: string): readonly string[] {
  return normalizeSearch(search).split(/\s+/u).filter(Boolean);
}

const searchCache = new WeakMap<RuleRecord, string>();
export function matchesSearch(record: RuleRecord, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  let text = searchCache.get(record);
  if (text === undefined) {
    // A translated or renamed record also matches its other names.
    text = normalizeSearch([flattenText(record), ...namesOf(record).slice(1)].join(" "));
    searchCache.set(record, text);
  }
  return terms.every((term) => text.includes(term));
}

function flattenText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(flattenText).join(" ");
  if (typeof value === "object") return Object.values(value).map(flattenText).join(" ");
  return scalarText(value);
}

export function sourcesOf(record: RuleRecord): readonly string[] {
  return [...new Set([...(record.book ? [record.book] : []), ...(record.availableIn ?? [])])];
}
