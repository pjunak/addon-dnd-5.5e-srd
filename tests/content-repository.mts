import assert from "node:assert/strict";
import { test } from "node:test";
import type { RuleRecord } from "../src/records.ts";
import type { ContentRecord } from "../src/sdk.ts";
import { compiledContentRepository } from "./compiled-modules.ts";

const { ContentRepository } = compiledContentRepository;

const record = (
  kind: string,
  id: string,
  name: string,
  extra: Partial<RuleRecord> = {},
): ContentRecord<RuleRecord> => ({ kind, id, value: { kind, id, name, ...extra } });

void test("repository loads every bounded page into one generation snapshot", async () => {
  const controller = new AbortController();
  const cursors: (string | undefined)[] = [];
  const repository = new ContentRepository({
    signal: controller.signal,
    describe: async () => ({
      id: "rules",
      revision: "r1",
      schemaSha256: "a".repeat(64),
      recordCount: 3,
      kinds: { book: 1, spell: 2 },
    }),
    set: {
      get: async () => assert.fail("not used"),
      query: async (options?: { cursor?: string }) => {
        cursors.push(options?.cursor);
        return options?.cursor === undefined
          ? {
              revision: "r1",
              records: [
                record("book", "phb", "Player's Handbook"),
                record("spell", "fireball", "Fireball", { book: "phb" }),
              ],
              nextCursor: "next",
            }
          : { revision: "r1", records: [record("spell", "shield", "Shield", { book: "phb" })] };
      },
    },
  });

  await Promise.all([repository.load(), repository.load()]);
  assert.deepEqual(cursors, [undefined, "next"], "one shared load follows opaque cursors");
  assert.deepEqual(repository.state, { status: "ready", revision: "r1", count: 3 });
  assert.deepEqual(repository.kinds(), ["book", "spell"]);
  assert.equal(repository.get("spell", "shield")?.name, "Shield");
});

void test("repository rejects a catalog/query mismatch without publishing partial data", async () => {
  const controller = new AbortController();
  let revision = "r2";
  const repository = new ContentRepository({
    signal: controller.signal,
    describe: async () => ({
      id: "rules",
      revision: "r1",
      schemaSha256: "a".repeat(64),
      recordCount: 2,
      kinds: { spell: 2 },
    }),
    set: {
      get: async () => assert.fail("not used"),
      query: async () => ({
        revision,
        records: [record("spell", "shield", "Shield"), record("spell", "fireball", "Fireball")],
      }),
    },
  });

  await repository.load();
  assert.equal(repository.state.status, "failed");
  assert.deepEqual(repository.records, []);
  revision = "r1";
  await repository.retry();
  assert.deepEqual(repository.state, { status: "ready", revision: "r1", count: 2 });
});

void test("repository disposal clears indexed content and is idempotent", async () => {
  const controller = new AbortController();
  const repository = new ContentRepository({
    signal: controller.signal,
    describe: async () => ({
      id: "rules",
      revision: "r1",
      schemaSha256: "a".repeat(64),
      recordCount: 1,
      kinds: { spell: 1 },
    }),
    set: {
      get: async () => assert.fail("not used"),
      query: async () => ({ revision: "r1", records: [record("spell", "shield", "Shield")] }),
    },
  });
  await repository.load();
  repository.dispose();
  repository.dispose();
  assert.deepEqual(repository.state, { status: "disposed" });
  assert.deepEqual(repository.records, []);
  assert.equal(repository.get("spell", "shield"), undefined);
});

void test("repository disposed during a load never publishes its records", async () => {
  const controller = new AbortController();
  const page = Promise.withResolvers<void>();
  const repository = new ContentRepository({
    signal: controller.signal,
    describe: async () => ({
      id: "rules",
      revision: "r1",
      schemaSha256: "a".repeat(64),
      recordCount: 1,
      kinds: { spell: 1 },
    }),
    set: {
      get: async () => assert.fail("not used"),
      query: async () => {
        await page.promise;
        return { revision: "r1", records: [record("spell", "shield", "Shield")] };
      },
    },
  });

  const loading = repository.load();
  repository.dispose();
  page.resolve();
  await loading;
  assert.deepEqual(repository.state, { status: "disposed" });
  assert.deepEqual(repository.records, []);
  assert.equal(repository.get("spell", "shield"), undefined);
});
