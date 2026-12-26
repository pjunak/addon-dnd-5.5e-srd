import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createArchive, packageFiles } from "../tools/package-archive.ts";

void test("package identity ignores checkout times and empty folders but follows content", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "compendium-package-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "source"),
    web = join(source, "web");
  await mkdir(web, { recursive: true });
  await writeFile(join(source, "addon.json"), "{}\n");
  await writeFile(join(web, "index.js"), 'export const source = "first";\n');
  const first = join(root, "first.zip"),
    second = join(root, "second.zip"),
    changed = join(root, "changed.zip");
  await createArchive(source, first);
  for (const file of await packageFiles(source))
    await utimes(file, new Date("2001-02-03T00:00:00Z"), new Date("2001-02-03T00:00:00Z"));
  await mkdir(join(source, "empty-checkout-directory"));
  await createArchive(source, second);
  assert.deepEqual(
    await readFile(second),
    await readFile(first),
    "Unchanged package content must have one build identity",
  );
  await writeFile(join(web, "index.js"), 'export const source = "changed";\n');
  await createArchive(source, changed);
  assert.notDeepEqual(
    await readFile(changed),
    await readFile(first),
    "Changed content must change the package identity",
  );
});
