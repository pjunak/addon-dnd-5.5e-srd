// Proves that the rules text in data/srd is text of the open SRD, so nothing
// from a closed book slips into this public repository.
//   node tools/srd-text.mts
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const sources = fileURLToPath(new URL("../sources/srd-5.2.1/", import.meta.url));
const records = fileURLToPath(new URL("../data/srd/", import.meta.url));

/** Five words in a row found in the SRD count as SRD text. */
const RUN = 5;
const REQUIRED = 0.93;

/** Equipment whose text only restates table columns. */
const ownKinds = new Set(["armor", "mount"]);

/** Short texts written for this repository. */
const ownText = new Set([
  "feature:ability-score-improvement",
  "feature:epic-boon",
  "rule:conditions-conditions",
  "ruleset:dnd-2024",
]);

function words(text: string): string[] {
  const plain = text
    .replace(/\bDM(s?)\b/gu, "GM$1")
    .replace(/[’‘]/gu, "'")
    .replace(/\[\[([^\]|\\]+)(?:\\?\|[^\]]*)?\]\]/gu, "$1")
    .replace(/<[^>]+>|&\w+;/gu, " ")
    // Ability score rows, which the SRD's own tables lay out differently.
    .replace(/^\|.*\bsave\b.*\|$/gmu, " ")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/(?<=[a-z])'(?=[a-z])/gu, "");
  return plain.match(/[a-z0-9]+/gu) ?? [];
}

const known = new Set<string>();
for (const file of readdirSync(sources).filter((name) => name.endsWith(".md"))) {
  const list = words(readFileSync(join(sources, file), "utf8"));
  for (let i = 0; i + RUN <= list.length; i++) known.add(list.slice(i, i + RUN).join(" "));
}

/** The share of words inside runs the SRD also has, and the words outside. */
function coverage(text: string): { share: number; missing: string } {
  const list = words(text);
  if (list.length < RUN) return { share: 1, missing: "" };
  const found = new Set<number>();
  for (let i = 0; i + RUN <= list.length; i++)
    if (known.has(list.slice(i, i + RUN).join(" "))) for (let j = i; j < i + RUN; j++) found.add(j);
  return {
    share: found.size / list.length,
    missing: list.filter((_, i) => !found.has(i)).join(" "),
  };
}

interface Prose {
  readonly kind: string;
  readonly id: string;
  readonly text?: string;
  readonly lore?: string;
  readonly traits?: readonly { readonly name: string; readonly text?: string }[];
}

/** Statistics a stat block prints as numbers rather than sentences. */
const statistic = /^(?:saving throws|skills|senses|languages|gear)$/iu;
const problems: string[] = [];
let checked = 0;
for (const path of readdirSync(records, { recursive: true, encoding: "utf8" })) {
  if (!path.endsWith(".json")) continue;
  const record = JSON.parse(readFileSync(join(records, path), "utf8")) as Prose;
  const where = `${record.kind}:${record.id}`;
  const parts: [string, string | undefined][] = [
    ["text", ownText.has(where) || ownKinds.has(record.kind) ? undefined : record.text],
    ["lore", record.lore],
    ...(record.traits ?? [])
      .filter((trait) => !statistic.test(trait.name))
      .map((trait): [string, string | undefined] => [`trait ${trait.name}`, trait.text]),
  ];
  for (const [field, text] of parts) {
    if (!text) continue;
    checked++;
    const { share, missing } = coverage(text);
    if (share < REQUIRED)
      problems.push(
        `${where} ${field}: ${Math.round(share * 100)}% SRD text; not found: ${missing.slice(0, 200)}`,
      );
  }
}
if (problems.length > 0) {
  console.error(`Rules text that is not in SRD 5.2.1:\n${problems.join("\n")}`);
  process.exitCode = 1;
} else {
  console.log(`SRD text check passed: ${checked} texts.`);
}
