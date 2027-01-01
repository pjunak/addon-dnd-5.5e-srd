import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parseJsonFixture } from "./fixture-types.ts";

const manifest = parseJsonFixture(
  await readFile(new URL("../addon.json", import.meta.url), "utf8"),
);

const { version: packageVersion } = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

interface MutableBrowserGlobals {
  HTMLElement?: unknown;
  customElements?: unknown;
}

interface SmokeBinding {
  id: string;
  binding: { kind: string; tag?: string };
  disposed: boolean;
}

void test("manifest publishes immutable rules data without a worker", () => {
  assert.equal(manifest.packageFormat, 1);
  assert.equal(manifest.version, packageVersion);
  assert.equal(manifest.compatibility.addonApi, "^3.0.0");
  assert.equal(manifest.runtime.worker, undefined);
  assert.equal(manifest.runtime.ui.entry, "web/index.js");
  assert.deepEqual(manifest.content, [
    {
      id: "rules",
      root: "data",
      schema: "contracts/rule-record.schema.json",
      revision: packageVersion,
      groups: {
        field: "book",
        additionalField: "availableIn",
        catalogKind: "book",
        label: "Sourcebooks",
      },
    },
  ]);
  assert.deepEqual(manifest.services.provides, [
    {
      contract: "dnd5e.rules-data",
      version: "3.0.0",
      transport: "content",
      schema: "contracts/rules-data.service.json",
    },
  ]);
  assert.deepEqual(manifest.services.consumes, [
    {
      contract: "dnd5e.rules-data",
      range: "^3.0.0",
      cardinality: "many",
      required: false,
      selection: "all-compatible",
    },
  ]);
  assert.deepEqual(manifest.rules.supports, ["dnd-2024"]);
  assert.equal(manifest.rules.defines.id, "dnd-2024");
  assert.equal(manifest.rules.defines.contract, manifest.services.provides[0].contract);
});

void test("compiled entry binds both routes and cleans up without loading content", async () => {
  const globals = globalThis as unknown as MutableBrowserGlobals;
  const originalHTMLElement = globals.HTMLElement;
  const originalCustomElements = globals.customElements;
  const definitions = new Map<string, unknown>();
  globals.HTMLElement = class {};
  globals.customElements = {
    define: (name: string, constructor: unknown) => definitions.set(name, constructor),
    get: (name: string) => definitions.get(name),
  };
  try {
    const moduleUrl = new URL("../web/index.js", import.meta.url);
    moduleUrl.searchParams.set("smoke", "1");
    const { activate } = (await import(moduleUrl.href)) as {
      activate: (context: unknown) => Promise<{ dispose(): void }>;
    };
    const controller = new AbortController();
    const bindings: SmokeBinding[] = [];
    let catalogCalls = 0;
    const context = {
      addon: { id: manifest.id, version: manifest.version, generation: "a".repeat(64) },
      signal: controller.signal,
      capabilities: {
        has: (capability: string) => capability === "ui.contributions",
        require: (capability: string) =>
          assert.ok(
            ["ui.contributions", "ui.controls.v1", "ui.i18n", "ui.markdown", "ui.menu.v1"].includes(
              capability,
            ),
          ),
      },
      content: {
        catalog: async () => {
          catalogCalls += 1;
          return { sets: [] };
        },
        set: (id: string) => {
          assert.equal(id, "rules");
          return {
            get: async () => assert.fail("not used"),
            query: async () => assert.fail("not used"),
          };
        },
      },
      ui: {
        bind: (id: string, binding: SmokeBinding["binding"]) => {
          const entry = { id, binding, disposed: false };
          bindings.push(entry);
          return {
            dispose: () => {
              entry.disposed = true;
            },
          };
        },
      },
    };

    const disposable = await activate(context);
    assert.deepEqual(
      bindings.map((entry: SmokeBinding) => entry.id),
      ["compendium.route", "bestiary.route", "compendium.wiki"],
    );
    assert.ok(
      bindings
        .filter((entry: SmokeBinding) => entry.binding.kind === "element")
        .every(
          (entry: SmokeBinding) => entry.binding.tag === `dnd-5-5e-srd-page-${"a".repeat(64)}`,
        ),
    );
    assert.equal(bindings[2].binding.kind, "model-provider");
    assert.equal(catalogCalls, 0, "content stays lazy until a route is mounted");
    assert.ok(definitions.has(`dnd-5-5e-srd-page-${"a".repeat(64)}`));

    disposable.dispose();
    assert.ok(bindings.every((entry: SmokeBinding) => entry.disposed));
  } finally {
    if (originalHTMLElement === undefined) delete globals.HTMLElement;
    else globals.HTMLElement = originalHTMLElement;
    if (originalCustomElements === undefined) delete globals.customElements;
    else globals.customElements = originalCustomElements;
  }
});
