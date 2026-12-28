import type { RuleSource } from "./sources.js";
import {
  applySupplements,
  parseSupplement,
  supplementKind,
  type Supplement,
} from "./supplements.js";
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

interface LoadedSource {
  readonly revision: string;
  readonly records: readonly RuleRecord[];
  readonly supplements: readonly { readonly id: string; readonly supplement: Supplement }[];
  readonly overlays: readonly Overlay[];
  readonly identities: readonly string[];
}

/** One list of the rules of every source: this add-on's own, further books and homebrew. */
export class ContentRepository {
  readonly #own: RuleSource;
  readonly #others: (() => Promise<readonly RuleSource[]>) | undefined;
  readonly #signal: AbortSignal;
  readonly #listeners = new Set<() => void>();
  #state: RepositoryState = Object.freeze({ status: "idle" });
  #records: readonly RuleRecord[] = Object.freeze([]);
  #byIdentity = new Map<string, RuleRecord>();
  #overlays: ReadonlyMap<string, Overlay> = new Map();
  #unavailable: readonly string[] = Object.freeze([]);
  #localized = new Map<string, LocalizedRecords>();
  #loadPromise: Promise<void> | undefined;

  constructor(options: {
    readonly own: RuleSource;
    readonly others?: () => Promise<readonly RuleSource[]>;
    readonly signal: AbortSignal;
  }) {
    this.#own = options.own;
    this.#others = options.others;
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

  /** Add-ons whose rules could not be read; the page names them. */
  get unavailable(): readonly string[] {
    return this.#unavailable;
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
    this.#clear();
    this.#state = Object.freeze({ status: "disposed" });
    this.#publish();
    this.#listeners.clear();
  }

  async #loadAll(): Promise<void> {
    try {
      this.#signal.throwIfAborted();
      const own = this.#read(this.#own);
      const others = this.#readOthers();
      // The add-on's own rules must load; other sources only add to them.
      const loaded: LoadedSource[] = [await own];
      const unavailable: string[] = [];
      const identities = new Set(loaded[0]!.identities);
      for (const { addonId, source } of await others) {
        if (!source || source.identities.some((key) => identities.has(key))) {
          unavailable.push(addonId);
          continue;
        }
        for (const key of source.identities) identities.add(key);
        loaded.push(source);
      }
      this.#signal.throwIfAborted();
      if (this.#state.status === "disposed") {
        return;
      }
      const supplements = loaded
        .flatMap((source) => source.supplements)
        .sort((left, right) => (left.id < right.id ? -1 : 1));
      const records = applySupplements(
        loaded.flatMap((source) => source.records),
        supplements.map((entry) => entry.supplement),
      );
      this.#records = Object.freeze(records);
      this.#byIdentity = new Map(
        records.map((record) => [identity(record.kind, record.id), record]),
      );
      this.#overlays = mergeOverlays(loaded.flatMap((source) => source.overlays));
      this.#unavailable = Object.freeze(unavailable);
      this.#localized.clear();
      this.#state = Object.freeze({
        status: "ready",
        revision: loaded.map((source) => source.revision).join("+"),
        count: records.length,
      });
    } catch (cause: unknown) {
      if (this.#state.status === "disposed" || this.#signal.aborted) {
        return;
      }
      this.#clear();
      this.#state = Object.freeze({ status: "failed", message: safeMessage(cause) });
    }
    this.#publish();
  }

  /** Each other source, or none where it could not be read. */
  async #readOthers(): Promise<readonly { addonId: string; source?: LoadedSource }[]> {
    if (!this.#others) return [];
    let sources: readonly RuleSource[];
    try {
      sources = await this.#others();
    } catch {
      return [{ addonId: "dnd5e.rules-data" }];
    }
    return Promise.all(
      sources.map(async (source) => {
        try {
          return { addonId: source.addonId, source: await this.#read(source) };
        } catch {
          return { addonId: source.addonId };
        }
      }),
    );
  }

  async #read(source: RuleSource): Promise<LoadedSource> {
    const description = await source.describe();
    const records: RuleRecord[] = [];
    const supplements: LoadedSource["supplements"][number][] = [];
    const overlays: Overlay[] = [];
    const identities = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    let revision: string | undefined;
    do {
      this.#signal.throwIfAborted();
      const page = await source.query({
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
        if (record.kind === supplementKind) {
          supplements.push({ id: record.id, supplement: parseSupplement(record) });
        } else if (record.kind === overlayKind) {
          // A malformed overlay is left out; English stays readable.
          try {
            overlays.push(parseOverlay(record));
          } catch {
            continue;
          }
        } else if (record["unlisted"] !== true) {
          records.push(Object.freeze(record));
        }
      }
      if (identities.size > description.recordCount) {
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
    if (identities.size !== description.recordCount || revision !== description.revision) {
      throw new Error("Content query does not match its catalog description");
    }
    return {
      revision: description.revision,
      records,
      supplements,
      overlays,
      identities: [...identities].filter((key) => !key.startsWith(`${overlayKind}\u0000`)),
    };
  }

  #clear(): void {
    this.#records = Object.freeze([]);
    this.#byIdentity.clear();
    this.#overlays = new Map();
    this.#unavailable = Object.freeze([]);
    this.#localized.clear();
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

/** Overlays of one language from several sources become one. */
function mergeOverlays(overlays: readonly Overlay[]): ReadonlyMap<string, Overlay> {
  const merged = new Map<string, Overlay>();
  for (const overlay of overlays) {
    const entries = [...(merged.get(overlay.locale)?.entries ?? []), ...overlay.entries];
    merged.set(overlay.locale, { locale: overlay.locale, entries: new Map(entries) });
  }
  return merged;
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
