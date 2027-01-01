import type { RuleRecord } from "./records.js";

/** The content kind of record translation overlays (data/SCHEMA.md → i18n). */
export const overlayKind = "i18n";
/** The record fields an overlay may translate. */
const overlayFields = ["name", "text", "lore", "excerpt"] as const;
export type OverlayField = (typeof overlayFields)[number];

/** One language's validated overlay: `"<kind>:<id>.<field>"` → translated text. */
export interface Overlay {
  readonly locale: string;
  readonly entries: ReadonlyMap<string, string>;
}

/** A language tag, then optionally a part name: a large translation is several records. */
const idOfOverlay = /^([a-z]{2,3}(?:-[A-Za-z0-9]{1,8})*)(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)?$/u;
const kindPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const idPattern = /^[A-Za-z0-9]+(?:[-_.][A-Za-z0-9]+)*$/u;

/** The entry key that translates `field` of the record `kind:id`. */
function overlayKey(kind: string, id: string, field: OverlayField): string {
  return `${kind}:${id}.${field}`;
}

/**
 * Splits an entry key. Record IDs may contain dots, so the field is the part
 * after the last dot; the kind is the part before the first colon.
 */
export function parseOverlayKey(
  key: string,
): { readonly kind: string; readonly id: string; readonly field: OverlayField } | undefined {
  const colon = key.indexOf(":"),
    dot = key.lastIndexOf(".");
  if (colon < 1 || dot <= colon + 1) return undefined;
  const kind = key.slice(0, colon),
    id = key.slice(colon + 1, dot),
    field = key.slice(dot + 1);
  if (
    !kindPattern.test(kind) ||
    kind === overlayKind ||
    !idPattern.test(id) ||
    !(overlayFields as readonly string[]).includes(field)
  )
    return undefined;
  return { kind, id, field: field as OverlayField };
}

/** Validates an `i18n` record; throws a TypeError naming the first problem. */
export function parseOverlay(value: unknown): Overlay {
  if (!isObject(value) || value["kind"] !== overlayKind)
    throw new TypeError("An overlay must be an i18n record");
  const id = value["id"],
    locale = typeof id === "string" ? idOfOverlay.exec(id)?.[1] : undefined;
  if (locale === undefined)
    throw new TypeError("An overlay's id must be a BCP 47 language tag, optionally with a part");
  const name = value["name"];
  if (typeof name !== "string" || !name.trim())
    throw new TypeError(`Overlay ${locale} needs a name`);
  const raw = value["entries"];
  if (!isObject(raw)) throw new TypeError(`Overlay ${locale} needs an entries object`);
  const entries = new Map<string, string>();
  for (const [key, text] of Object.entries(raw)) {
    if (!parseOverlayKey(key))
      throw new TypeError(`Overlay ${locale} has an invalid key ${key.slice(0, 100)}`);
    if (typeof text !== "string" || !text.trim())
      throw new TypeError(`Overlay ${locale} has an empty value for ${key}`);
    entries.set(key, text);
  }
  return Object.freeze({ locale, entries });
}

/**
 * The overlays that apply to `locale`, most specific first: the exact tag,
 * then each shorter base tag ("pt-BR", then "pt"). English records are the
 * final fallback and need no overlay.
 */
export function overlayChain(
  locale: string,
  overlays: ReadonlyMap<string, Overlay>,
): readonly Overlay[] {
  const chain: Overlay[] = [];
  const parts = locale.split("-");
  for (let length = parts.length; length > 0; length--) {
    const tag = parts.slice(0, length).join("-");
    const overlay =
      overlays.get(tag) ??
      [...overlays.values()].find((o) => o.locale.toLowerCase() === tag.toLowerCase());
    if (overlay && !chain.includes(overlay)) chain.push(overlay);
  }
  return chain;
}

const english = new WeakMap<RuleRecord, RuleRecord>();

/** The English record a localized record was made from, or the record itself. */
export function baseRecord(record: RuleRecord): RuleRecord {
  return english.get(record) ?? record;
}

/**
 * `record` with each overlay field taken from the first overlay in `chain`
 * that translates it, falling back field by field to the English value. A
 * record no overlay touches is returned unchanged. Only string fields the
 * record already has are replaced, so IDs, kinds and mechanics never change.
 */
function localizeRecord(record: RuleRecord, chain: readonly Overlay[]): RuleRecord {
  let localized: Record<string, unknown> | undefined;
  for (const field of overlayFields) {
    if (typeof record[field] !== "string") continue;
    const key = overlayKey(record.kind, record.id, field);
    const text = chain.find((overlay) => overlay.entries.has(key))?.entries.get(key);
    if (text === undefined) continue;
    localized ??= { ...record };
    localized[field] = text;
  }
  if (!localized) return record;
  const result = Object.freeze(localized) as RuleRecord;
  english.set(result, record);
  return result;
}

export function localizeRecords(
  records: readonly RuleRecord[],
  chain: readonly Overlay[],
): readonly RuleRecord[] {
  return chain.length === 0
    ? records
    : Object.freeze(records.map((record) => localizeRecord(record, chain)));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
