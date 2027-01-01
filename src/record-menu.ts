import type { Translate } from "./i18n.js";
import { referenceLink } from "./references.js";
import type { RecordLookup, RuleRecord } from "./records.js";
import type { Menu } from "./sdk.js";

/** The menu of the record a link or rule reference under the pointer names. */
export function recordMenu(
  target: Element,
  view: { readonly lookup: RecordLookup; readonly t: Translate; readonly base: string },
): Menu | undefined {
  const record = recordAt(target, view.lookup, view.base);
  if (record === undefined) return undefined;
  const { t } = view,
    query = new URLSearchParams({ kind: record.kind, id: record.id }),
    href = new URL(`${view.base}?${query}`, location.href).href,
    reference = referenceLink(record);
  return {
    title: record.name,
    items: [
      {
        label: t("menu.newTab"),
        icon: "external",
        run: () => void window.open(href, "_blank", "noopener"),
      },
      { label: t("menu.copyLink"), icon: "link", run: () => copy(href, t("menu.copyLink")) },
      ...(reference
        ? [
            {
              label: t("menu.copyReference"),
              icon: "copy" as const,
              detail: reference,
              run: () => copy(reference, t("menu.copyReference")),
            },
          ]
        : []),
    ],
  };
}

function recordAt(target: Element, lookup: RecordLookup, base: string): RuleRecord | undefined {
  const rule = target.closest<HTMLElement & { details?: unknown }>("codex-addon-rule-details");
  if (rule !== null) {
    const { reference } = rule.details as { reference?: { kind: string; id: string } };
    return reference && lookup(reference.kind, reference.id);
  }
  const link = target.closest<HTMLAnchorElement>("a[href]");
  if (link === null) return undefined;
  const url = new URL(link.href),
    section = base.slice(0, base.lastIndexOf("/") + 1);
  if (url.origin !== location.origin || !url.pathname.startsWith(section)) return undefined;
  const id = url.searchParams.get("id"),
    kind = url.searchParams.get("kind") ?? (url.pathname.endsWith("/bestiary") ? "monster" : "");
  return id ? lookup(kind, id) : undefined;
}

/** Copies, or shows the text to copy by hand where the browser refuses. */
function copy(text: string, label: string): void {
  const byHand = (): void => void window.prompt(label, text);
  if (navigator.clipboard === undefined) byHand();
  else navigator.clipboard.writeText(text).catch(byHand);
}
