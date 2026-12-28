import type { AddonContext, ContentQueryResult, ContentSetDescription } from "./sdk.js";
import type { RuleRecord } from "./records.js";

/** One add-on's rules records, read page by page. */
export interface RuleSource {
  readonly addonId: string;
  describe(): Promise<ContentSetDescription>;
  query(options: {
    readonly limit: number;
    readonly cursor?: string;
    readonly signal: AbortSignal;
  }): Promise<ContentQueryResult<RuleRecord>>;
}

const contract = "dnd5e.rules-data";
const setId = "rules";
const deadlineMs = 10_000;

/** The add-on's own content, which must load. */
export function ownSource(context: AddonContext): RuleSource {
  const set = context.content.set<RuleRecord>(setId);
  return {
    addonId: context.addon.id,
    describe: async () =>
      described((await context.content.catalog({ signal: context.signal })).sets, setId),
    query: (options) => set.query(options),
  };
}

/** Every other active add-on that serves rules records, such as further books or homebrew. */
export async function otherSources(context: AddonContext): Promise<readonly RuleSource[]> {
  const handle = await context.services.connect(contract, {
    range: "^3.0.0",
    cardinality: "many",
    signal: context.signal,
  });
  return handle.providers.map(({ addonId }) => {
    const call = <T>(method: string, params: unknown): Promise<T> =>
      handle.call<T>(method, params, {
        providerAddonId: addonId,
        deadlineMs,
        signal: context.signal,
      });
    return {
      addonId,
      describe: async () =>
        described(
          (await call<{ sets: readonly ContentSetDescription[] }>("catalog", {})).sets,
          setId,
        ),
      query: ({ limit, cursor }) =>
        call("query", { setId, limit, ...(cursor === undefined ? {} : { cursor }) }),
    };
  });
}

function described(sets: readonly ContentSetDescription[], id: string): ContentSetDescription {
  const found = sets.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`Compendium content set ${id} is unavailable`);
  return found;
}
