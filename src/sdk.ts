// The host's public browser types live unchanged in src/codex/ (copied and
// checked by tools/codex-sdk.mts). This module only names them for the
// Compendium and narrows the route context it reads.
import type { ContributionElementContext } from "./codex/browser-sdk.js";

export type {
  AddonContext,
  ContentCatalog,
  ContentQueryResult,
  ContentRecord,
  ContentSet,
  ContentSetDescription,
  Disposable,
} from "./codex/browser-sdk.js";

/** `addon-route-context.v1`, given to route and wiki elements. */
export interface RouteHostContext {
  readonly contractVersion: "addon-route-context.v1";
  readonly locale: string;
  readonly query: readonly (readonly [string, string])[];
}

export type ContributionContext = ContributionElementContext<RouteHostContext | undefined>;
