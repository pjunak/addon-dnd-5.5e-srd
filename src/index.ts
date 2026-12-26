import { ContentRepository } from "./content-repository.js";
import { defineCompendiumElement, registerRuntime } from "./element.js";
import type { RuleRecord } from "./records.js";
import type { AddonContext, Disposable } from "./sdk.js";
import { provideReferences } from "./references.js";
import { translator } from "./i18n.js";

const contentSetId = "rules";

export async function activate(context: AddonContext): Promise<Disposable> {
  context.capabilities.require("ui.contributions");
  context.capabilities.require("ui.controls.v1");
  context.capabilities.require("ui.i18n");
  context.signal.throwIfAborted();

  const set = context.content.set<RuleRecord>(contentSetId);
  const repository = new ContentRepository({
    set,
    signal: context.signal,
    describe: async () => {
      const catalog = await context.content.catalog({ signal: context.signal });
      const description = catalog.sets.find((candidate) => candidate.id === contentSetId);
      if (description === undefined) {
        throw new Error(`Compendium content set ${contentSetId} is unavailable`);
      }
      return description;
    },
  });
  const unregister = registerRuntime(context.addon.generation, {
    repository,
    signal: context.signal,
    ui: context.ui,
    i18n: context.i18n,
  });
  const tag = defineCompendiumElement(context.addon.generation);

  const handles = [
    context.ui.bind("compendium.route", { kind: "element", tag }),
    context.ui.bind("bestiary.route", { kind: "element", tag }),
    context.ui.bind("compendium.wiki", {
      kind: "model-provider",
      provide: (request, invocation) =>
        provideReferences(repository, request, invocation.signal, () => ({
          locale: context.i18n.locale,
          t: translator(context.i18n),
        })),
    }),
  ];
  let disposed = false;
  return Object.freeze({
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const handle of handles.reverse()) {
        handle.dispose();
      }
      repository.dispose();
      unregister();
    },
  });
}
