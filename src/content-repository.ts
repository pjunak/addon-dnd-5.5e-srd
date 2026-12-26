import type { ContentSet, ContentSetDescription } from "./sdk.js";
import type { RuleRecord } from "./records.js";
import {
  localizeRecords,
  overlayChain,
  overlayKind,
  parseOverlay,
  type Overlay,
} from "./overlays.js";

/** The records in one interface language, with their identity index. */
export interface LocalizedRecords {
  readonly records: readonly RuleRecord[];
  get(kind: string, id: string): RuleRecord | undefined;
}

export type RepositoryState =
  | { readonly status: "idle" | "loading" }
  | { readonly status: "ready"; readonly revision: string; readonly count: number }
  | { readonly status: "failed"; readonly message: string }
  | { readonly status: "disposed" };

export class ContentRepository {
  readonly #set: ContentSet<RuleRecord>;
  readonly #describe: () => Promise<ContentSetDescription>;
  readonly #signal: AbortSignal;
  readonly #listeners = new Set<() => void>();
  #state: RepositoryState = Object.freeze({ status: "idle" });
  #records: readonly RuleRecord[] = Object.freeze([]);
  #byIdentity = new Map<string, RuleRecord>();
  #overlays: ReadonlyMap<string, Overlay> = new Map();
  #localized = new Map<string, LocalizedRecords>();
  #loadPromise: Promise<void> | undefined;

  constructor(options: {
    readonly set: ContentSet<RuleRecord>;
    readonly describe: () => Promise<ContentSetDescription>;
    readonly signal: AbortSignal;
  }) {
    this.#set = options.set;
    this.#describe = options.describe;
    this.#signal = options.signal;
  }

  get state(): RepositoryState {
    return this.#state;
  }

  /** English browse records; `i18n` overlays are kept apart. */
  get records(): readonly RuleRecord[] {
    return this.#records;
  }

  /** The valid overlays by language tag. Invalid overlays are left out. */
  get overlays(): ReadonlyMap<string, Overlay> {
    return this.#overlays;
  }

  /**
   * The records with name and text translated for `locale`, falling back
   * field by field to English. Stable per locale until the next load, so
   * views can cache on the array's identity.
   */
  localized(locale: string): LocalizedRecords {
    let view = this.#localized.get(locale);
    if (view) return view;
    const chain = overlayChain(locale, this.#overlays);
    if (chain.length === 0) {
      view = { records: this.#records, get: (kind, id) => this.get(kind, id) };
    } else {
      const records = localizeRecords(this.#records, chain);
      const index = new Map(records.map((record) => [identity(record.kind, record.id), record]));
      view = { records, get: (kind, id) => index.get(identity(kind, id)) };
    }
    view = Object.freeze(view);
    if (this.#state.status === "ready") this.#localized.set(locale, view);
    return view;
  }

  get(kind: string, id: string): RuleRecord | undefined {
    return this.#byIdentity.get(identity(kind, id));
  }

  kinds(): readonly string[] {
    return Object.freeze([...new Set(this.#records.map((record) => record.kind))].sort());
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  load(): Promise<void> {
    if (this.#state.status === "disposed") {
      return Promise.reject(new DOMException("Compendium generation is disposed", "AbortError"));
    }
    if (this.#state.status === "ready") {
      return Promise.resolve();
    }
    if (this.#loadPromise !== undefined) {
      return this.#loadPromise;
    }
    this.#state = Object.freeze({ status: "loading" });
    this.#publish();
    const load = this.#loadAll().finally(() => {
      if (this.#loadPromise === load) {
        this.#loadPromise = undefined;
      }
    });
    this.#loadPromise = load;
    return load;
  }

  retry(): Promise<void> {
    if (this.#state.status === "failed") {
      this.#state = Object.freeze({ status: "idle" });
    }
    return this.load();
  }

  dispose(): void {
    if (this.#state.status === "disposed") {
      return;
    }
    this.#records = Object.freeze([]);
    this.#byIdentity.clear();
    this.#overlays = new Map();
    this.#localized.clear();
    this.#state = Object.freeze({ status: "disposed" });
    this.#publish();
    this.#listeners.clear();
  }

  async #loadAll(): Promise<void> {
    try {
      this.#signal.throwIfAborted();
      const description = await this.#describe();
      const records: RuleRecord[] = [];
      const overlays = new Map<string, Overlay>();
      let total = 0;
      const identities = new Set<string>();
      const cursors = new Set<string>();
      let cursor: string | undefined;
      let revision: string | undefined;
      do {
        this.#signal.throwIfAborted();
        const page = await this.#set.query({
          limit: 200,
          signal: this.#signal,
          ...(cursor === undefined ? {} : { cursor }),
        });
        if (revision !== undefined && revision !== page.revision) {
          throw new Error("Content revision changed while loading");
        }
        revision = page.revision;
        for (const envelope of page.records) {
          const record = validateRecord(envelope.value, envelope.kind, envelope.id);
          const key = identity(record.kind, record.id);
          if (identities.has(key)) {
            throw new Error(`Duplicate compendium record ${record.kind}:${record.id}`);
          }
          identities.add(key);
          total += 1;
          if (record.kind !== overlayKind) {
            records.push(Object.freeze(record));
            continue;
          }
          // A malformed overlay is left out; English stays readable.
          try {
            const overlay = parseOverlay(record);
            overlays.set(overlay.locale, overlay);
          } catch {
            continue;
          }
        }
        if (total > description.recordCount) {
          throw new Error("Content query returned more records than its catalog declares");
        }
        cursor = page.nextCursor;
        if (cursor !== undefined && cursors.has(cursor)) {
          throw new Error("Content query repeated a pagination cursor");
        }
        if (cursor !== undefined) {
          cursors.add(cursor);
        }
      } while (cursor !== undefined);

      if (total !== description.recordCount || revision !== description.revision) {
        throw new Error("Content query does not match its catalog description");
      }
      this.#signal.throwIfAborted();
      if (this.#state.status === "disposed") {
        return;
      }
      this.#records = Object.freeze(records);
      this.#byIdentity = new Map(
        records.map((record) => [identity(record.kind, record.id), record]),
      );
      this.#overlays = overlays;
      this.#localized.clear();
      this.#state = Object.freeze({
        status: "ready",
        revision: description.revision,
        count: records.length,
      });
    } catch (cause: unknown) {
      if (this.#state.status === "disposed" || this.#signal.aborted) {
        return;
      }
      this.#records = Object.freeze([]);
      this.#byIdentity.clear();
      this.#overlays = new Map();
      this.#localized.clear();
      this.#state = Object.freeze({ status: "failed", message: safeMessage(cause) });
    }
    this.#publish();
  }

  #publish(): void {
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch {
        // A view cannot stop repository publication for the other mounted route.
      }
    }
  }
}

function validateRecord(value: RuleRecord, kind: string, id: string): RuleRecord {
  if (
    value === null ||
    typeof value !== "object" ||
    value.kind !== kind ||
    value.id !== id ||
    typeof value.name !== "string" ||
    value.name.trim().length === 0
  ) {
    throw new Error("Host returned an invalid compendium record");
  }
  return value;
}

function identity(kind: string, id: string): string {
  return `${kind}\u0000${id}`;
}

function safeMessage(cause: unknown): string {
  if (cause instanceof Error && cause.message.length > 0 && cause.message.length <= 300) {
    return cause.message;
  }
  return "The compendium could not be loaded";
}
