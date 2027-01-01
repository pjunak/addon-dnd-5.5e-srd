import { ContentRepository } from "./content-repository.js";
import { defineCompendiumElement, registerRuntime } from "./element.js";
import type { AddonContext, Disposable } from "./sdk.js";
import { provideReferences } from "./references.js";
import { translator } from "./i18n.js";
import { otherSources, ownSource } from "./sources.js";

export async function activate(context: AddonContext): Promise<Disposable> {
  context.capabilities.require("ui.contributions");
  context.capabilities.require("ui.controls.v1");
  context.capabilities.require("ui.i18n");
  context.capabilities.require("ui.markdown");
  context.capabilities.require("ui.menu.v1");
  context.signal.throwIfAborted();

  const repository = new ContentRepository({
    own: ownSource(context),
    others: () => otherSources(context),
    signal: context.signal,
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
