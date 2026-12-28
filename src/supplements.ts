import { baseRecord } from "./overlays.js";
import type { RuleRecord } from "./records.js";

/** The content kind that completes another source's entries (data/SCHEMA.md → supplement). */
export const supplementKind = "supplement";

/** One source's additions to entries another source owns. */
export interface Supplement {
  readonly kind: string;
  readonly ids: readonly string[];
  readonly set: Readonly<Record<string, unknown>>;
  readonly add: Readonly<Record<string, readonly unknown[]>>;
}

const identityFields = ["id", "kind", "book"];

/** Validates a `supplement` record; throws a TypeError naming the record. */
export function parseSupplement(record: RuleRecord): Supplement {
  const target = record["target"],
    set = record["set"] ?? {},
    add = record["add"] ?? {};
  if (
    !isObject(target) ||
    typeof target["kind"] !== "string" ||
    target["kind"] === supplementKind ||
    !Array.isArray(target["ids"]) ||
    !target["ids"].every((id) => typeof id === "string") ||
    !isObject(set) ||
    !isObject(add) ||
    !Object.values(add).every(Array.isArray) ||
    identityFields.some((field) => field in set || field in add)
  )
    throw new TypeError(`Supplement ${record.id} is invalid`);
  return {
    kind: target["kind"],
    ids: target["ids"] as string[],
    set,
    add: add as Record<string, unknown[]>,
  };
}

const originalNames = new WeakMap<RuleRecord, string>();

/**
 * The records with every supplement applied in order: `set` replaces whole
 * fields, `add` appends what a list does not have yet. The Engine applies the
 * same rules. Entries no source has are ignored.
 */
export function applySupplements(
  records: readonly RuleRecord[],
  supplements: readonly Supplement[],
): readonly RuleRecord[] {
  const byTarget = new Map<string, Supplement[]>();
  for (const supplement of supplements)
    for (const id of supplement.ids) {
      const key = `${supplement.kind}\u0000${id}`,
        list = byTarget.get(key);
      if (list) list.push(supplement);
      else byTarget.set(key, [supplement]);
    }
  if (byTarget.size === 0) return records;
  return records.map((record) => {
    const changes = byTarget.get(`${record.kind}\u0000${record.id}`);
    if (!changes) return record;
    const fields: Record<string, unknown> = { ...record };
    for (const change of changes) {
      Object.assign(fields, change.set);
      for (const [field, values] of Object.entries(change.add)) {
        const current = fields[field] ?? [];
        if (!Array.isArray(current))
          throw new TypeError(`A supplement does not fit ${record.kind}:${record.id}`);
        const have = new Set(current.map((value) => JSON.stringify(value)));
        fields[field] = [...current, ...values.filter((value) => !have.has(JSON.stringify(value)))];
      }
    }
    const result = Object.freeze(fields) as RuleRecord;
    if (result.name !== record.name) originalNames.set(result, record.name);
    return result;
  });
}

/** Every name a record answers to: as shown, in English, and before a supplement renamed it. */
export function namesOf(record: RuleRecord): readonly string[] {
  const english = baseRecord(record),
    original = originalNames.get(english);
  return [...new Set([record.name, english.name, ...(original === undefined ? [] : [original])])];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
