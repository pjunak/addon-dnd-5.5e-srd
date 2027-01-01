import { emptySelection, kinds, selectedRecords } from "./browse.js";
import { normalizeSearch, type RuleRecord } from "./records.js";
import type { ContentRepository } from "./content-repository.js";
import type { Translate } from "./i18n.js";
import { namesOf } from "./supplements.js";
import { recordPreview } from "./preview.js";

type ReferenceRepository = Pick<ContentRepository, "load" | "records" | "state" | "localized">;
/** The reader's interface language, for preview cards. */
export interface ReferenceLanguage {
  readonly locale: string;
  readonly t: Translate;
}

interface Target {
  readonly route: string;
  readonly query: readonly (readonly [string, string])[];
}
const knownKind = (kind: string): boolean => kind === "book" || kinds.some(([id]) => kind === id);
/** The manifest's wiki-kind list; a search hint must name one of these. */
export const wikiKinds: readonly string[] = [
  "class",
  "subclass",
  "feature",
  "species",
  "background",
  "feat",
  "spell",
  "armor",
  "weapon",
  "gear",
  "tool",
  "pack",
  "mount",
  "poison",
  "magic-item",
  "monster",
  "rule",
  "book",
];
/** `kind:id` lets a writer link other words to exactly this record. */
const hint = (record: RuleRecord): { hint?: string } =>
  wikiKinds.includes(record.kind) && /^[^[\]|\p{Cc}]+$/u.test(record.id)
    ? { hint: `${record.kind}:${record.id}` }
    : {};
/** The link a note uses for this record, when its name can stand in one. */
export function referenceLink(record: RuleRecord): string | undefined {
  const target = hint(record).hint;
  return target !== undefined && /^[^[\]|\n]{1,200}$/u.test(record.name)
    ? `[[${record.name}|${target}]]`
    : undefined;
}
const target = (kind: string, id: string): Target => ({
  route: "compendium.route",
  query: [...(kind ? [["kind", kind] as const] : []), ...(id ? [["id", id] as const] : [])],
});

export function resolveWiki(
  records: readonly RuleRecord[],
  label: string,
  hint = "",
): RuleRecord | undefined {
  label = normalizeSearch(label);
  hint = hint.trim();
  const colon = hint.indexOf(":"),
    kind = colon < 0 ? hint : hint.slice(0, colon),
    id = colon < 0 ? "" : hint.slice(colon + 1);
  if (hint && (!knownKind(kind) || (colon >= 0 && !id))) return undefined;
  const matches = records.filter(
    (record) =>
      (!kind || record.kind === kind) &&
      (id
        ? record.id === id
        : // English and original labels keep resolving after a translation or a rename.
          [...namesOf(record), record.id].some((value) => normalizeSearch(value) === label)),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

const linkable = new WeakMap<readonly RuleRecord[], readonly RuleRecord[]>();
/**
 * The records this add-on answers links to. A source whose add-on answers for
 * some kinds itself says so on its book record (`ownLinks`), because the host
 * leaves a link with two answers unresolved.
 */
function linkedRecords(records: readonly RuleRecord[]): readonly RuleRecord[] {
  let result = linkable.get(records);
  if (!result) {
    const own = new Set(
      records.flatMap((record) =>
        record.kind === "book" && Array.isArray(record["ownLinks"])
          ? record["ownLinks"].map((kind) => `${record.id}\u0000${String(kind)}`)
          : [],
      ),
    );
    result = own.size
      ? records.filter((record) => !own.has(`${record.book ?? ""}\u0000${record.kind}`))
      : records;
    linkable.set(records, result);
  }
  return result;
}

export async function provideReferences(
  repository: ReferenceRepository,
  raw: unknown,
  signal: AbortSignal,
  language: () => ReferenceLanguage,
): Promise<unknown> {
  signal.throwIfAborted();
  if (!object(raw) || raw["contractVersion"] !== "wiki-links.v1")
    throw new TypeError("Invalid wiki request");
  if (raw["operation"] === "preview") {
    const reference = raw["reference"];
    if (!validReference(reference)) throw new TypeError("Invalid reference");
    await ready(repository, signal);
    const { locale, t } = language();
    const view = repository.localized(locale);
    const record = resolveWiki(linkedRecords(view.records), reference["label"], reference["hint"]);
    return {
      contractVersion: "wiki-links.v1",
      ...(record ? { preview: recordPreview(record, (kind, id) => view.get(kind, id), t) } : {}),
    };
  }
  if (raw["operation"] === "search") {
    const query = raw["query"],
      limit = raw["limit"];
    if (
      typeof query !== "string" ||
      query.length > 200 ||
      typeof limit !== "number" ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 20
    )
      throw new TypeError("Invalid reference search");
    if (!query.trim()) return { contractVersion: "wiki-links.v1", matches: [] };
    await ready(repository, signal);
    const selection = { ...emptySelection(), search: query };
    return {
      contractVersion: "wiki-links.v1",
      matches: selectedRecords(linkedRecords(repository.records), selection)
        .slice(0, limit)
        .map((record, index) => ({
          index,
          label: record.name,
          description: [record.kind, record.book?.toUpperCase()].filter(Boolean).join(" · "),
          ...hint(record),
          target: target(record.kind, record.id),
        })),
    };
  }
  const references = raw["references"];
  if (raw["operation"] !== "resolve" || !Array.isArray(references) || references.length > 100)
    throw new TypeError("Invalid reference batch");
  for (const reference of references)
    if (!validReference(reference)) throw new TypeError("Invalid reference");
  if (references.length > 0) await ready(repository, signal);
  return {
    contractVersion: "wiki-links.v1",
    matches: references.flatMap((reference, index) => {
      const record = resolveWiki(
        linkedRecords(repository.records),
        reference["label"] as string,
        reference["hint"] as string,
      );
      return record
        ? [
            {
              index,
              label: record.name,
              description: plainDescription(record.text ?? ""),
              target: target(record.kind, record.id),
            },
          ]
        : [];
    }),
  };
}
/** One line of plain text: wiki links read as their words; headings and tables stay on the page. */
function plainDescription(markdown: string): string {
  return markdown
    .split(/\r?\n/u)
    .filter((line) => !/^\s*[#|]/u.test(line))
    .join(" ")
    .replace(/\[\[([^\]|\\]+)(?:\\?\|[^\]]*)?\]\]/gu, "$1")
    .replace(/[*_`]+/gu, "")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 500);
}
async function ready(repository: ReferenceRepository, signal: AbortSignal): Promise<void> {
  await repository.load();
  signal.throwIfAborted();
  // The repository reports failures as view state rather than rejecting load().
  if (repository.state.status !== "ready")
    throw new Error("Compendium reference data is unavailable");
}
function validReference(value: unknown): value is { label: string; hint: string } {
  return (
    object(value) &&
    typeof value["label"] === "string" &&
    value["label"].length <= 200 &&
    typeof value["hint"] === "string" &&
    value["hint"].length <= 300
  );
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
