// Keeps the record schema's `$defs.grants` an exact copy of the Engine's
// grants vocabulary (contracts/grants.schema.json) at the pinned Engine
// version, so records whose grants the Engine would report fail at install.
//   node tools/engine-grants.mts check   fail when the copy differs
//   node tools/engine-grants.mts sync    rewrite the copy
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const engine = "github.com/pjunak/addon-dnd-engine";
const version = "v0.0.0-20261123221943-03cc68bf6ea3";
const root = fileURLToPath(new URL("../", import.meta.url));
const target = resolve(root, "contracts/rule-record.schema.json");
const mode = process.argv[2];
if (mode !== "check" && mode !== "sync") {
  console.error("usage: node tools/engine-grants.mts check|sync");
  process.exit(2);
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Moves the Engine's root-relative references under `$defs.grants`. */
function nest(value: Json): Json {
  if (Array.isArray(value)) return value.map(nest);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      key === "$ref" && typeof entry === "string" && entry.startsWith("#/$defs/")
        ? `#/$defs/grants/$defs/${entry.slice("#/$defs/".length)}`
        : nest(entry),
    ]),
  );
}

const download = JSON.parse(
  execFileSync("go", ["mod", "download", "-json", `${engine}@${version}`], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
  }),
) as { Dir?: string; Error?: string };
if (!download.Dir) throw new Error(download.Error ?? `could not download ${engine}@${version}`);
const { $schema: _, ...vocabulary } = JSON.parse(
  readFileSync(resolve(download.Dir, "contracts/grants.schema.json"), "utf8"),
) as Record<string, Json>;
const expected = nest({
  $comment: `Copied from ${engine}@${version} contracts/grants.schema.json by tools/engine-grants.mts; do not edit.`,
  ...vocabulary,
});
const schema = JSON.parse(readFileSync(target, "utf8")) as { $defs: Record<string, Json> };
if (JSON.stringify(schema.$defs.grants) === JSON.stringify(expected)) {
  console.log(`Record grants match ${engine}@${version}.`);
} else if (mode === "sync") {
  schema.$defs.grants = expected;
  writeFileSync(target, `${JSON.stringify(schema, null, 2)}\n`);
  console.log(`Copied the grants vocabulary from ${engine}@${version}.`);
} else {
  console.error(
    `contracts/rule-record.schema.json $defs.grants differs from ${engine}@${version}.\n` +
      "Run npm run sync:engine-grants after changing the Engine version.",
  );
  process.exitCode = 1;
}
