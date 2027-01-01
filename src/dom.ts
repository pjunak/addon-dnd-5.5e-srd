export type RecordLink = (kind: string, id: string) => string;
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}
export function button(text: string, action: () => void, className = ""): HTMLButtonElement {
  const node = el("button", className, text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}
export function link(text: string, href: string, className = ""): HTMLAnchorElement {
  const node = el("a", className, text);
  node.href = href;
  return node;
}
/**
 * Rules text through the host's Markdown renderer. `resolve` finds the record a
 * `[[Name|hint]]` means, old and English names included.
 */
export function prose(
  source: string,
  resolve: (label: string, hint: string) => { kind: string; id: string } | undefined,
): HTMLElement {
  const node = document.createElement("codex-addon-markdown") as HTMLElement & {
    source: string;
    resolve: typeof resolve;
  };
  node.className = "comp-prose";
  node.source = source;
  node.resolve = resolve;
  return node;
}
/**
 * A host rule-details link. Without a `summary` the host shows this add-on's
 * preview card for the record; pass one only to explain something else.
 */
export function ruleLink(text: string, kind: string, id: string, summary = ""): HTMLElement {
  const node = document.createElement("codex-addon-rule-details") as HTMLElement & {
    details: unknown;
  };
  node.details = {
    label: text,
    reference: { kind, id },
    ...(summary ? { summary: summary.slice(0, 800) } : {}),
  };
  node.textContent = text;
  return node;
}
