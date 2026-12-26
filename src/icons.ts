import type { UIIconName } from "./codex/ui-controls.js";

export type CompendiumIconName =
  | "class"
  | "subclass"
  | "feature"
  | "species"
  | "background"
  | "feat"
  | "spell"
  | "armor"
  | "weapon"
  | "gear"
  | "tool"
  | "pack"
  | "mount"
  | "poison"
  | "magic-item"
  | "monster"
  | "rule"
  | "library";

const COMPENDIUM_ICON_SET = new Set<string>([
  "class",
  "subclass",
  "feature",
  "species",
  "background",
  "feat",
  "spell",
  "armor",
  "weapon",
  "gear",
  "tool",
  "pack",
  "mount",
  "poison",
  "magic-item",
  "monster",
  "rule",
  "library",
]);

export function kindIconName(kind: string): CompendiumIconName {
  if (kind === "book") return "rule";
  return COMPENDIUM_ICON_SET.has(kind) ? (kind as CompendiumIconName) : "library";
}

export function createCompendiumIcon(
  name: CompendiumIconName | UIIconName,
  className = "",
  fallbackText = "",
): HTMLSpanElement {
  const root = document.createElement("span");
  root.className = className ? `comp-icon ${className}` : "comp-icon";
  root.dataset.uiIcon = name;
  root.dataset.compIcon = name;
  root.setAttribute("aria-hidden", "true");
  if (fallbackText) root.textContent = fallbackText;
  return root;
}
