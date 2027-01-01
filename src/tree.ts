import { domains, kinds, optionLabel, type Selection } from "./browse.js";
import { button, el, link } from "./dom.js";
import { createCompendiumIcon, kindIconName, type CompendiumIconName } from "./icons.js";
import {
  compareRecords,
  compareStrength,
  grantsFeature,
  recordLookup,
  scalarText,
  sourcesOf,
  type RuleRecord,
} from "./records.js";
import type { RecordLink } from "./markdown.js";
import type { Translate } from "./i18n.js";

export interface LibraryNode {
  id: string;
  label: string;
  count: number;
  icon?: CompendiumIconName;
  kind?: string;
  recordId?: string;
  children?: readonly LibraryNode[];
}
const groups: Readonly<Record<string, string>> = {
  spell: "level",
  feat: "category",
  feature: "category",
  armor: "armorType",
  weapon: "category",
  gear: "category",
  tool: "type",
  mount: "category",
  poison: "delivery",
  "magic-item": "itemType",
  monster: "creatureType",
  rule: "category",
};
export function libraryTree(
  records: readonly RuleRecord[],
  t: Translate,
  mode: "domains" | "sources",
): readonly LibraryNode[] {
  const lookup = recordLookup(records);
  const leaf = (record: RuleRecord, prefix: string): LibraryNode => ({
    id: `${prefix}:${record.kind}:${record.id}`,
    label: record.name,
    count: 1,
    kind: record.kind,
    recordId: record.id,
  });
  /** Stat blocks printed under one creature sit together, weakest first. */
  const creatures = (members: readonly RuleRecord[], prefix: string): readonly LibraryNode[] => {
    const together = new Map<string, RuleRecord[]>();
    for (const r of members) {
      const group = scalarText(r.group) || `\u0000${r.id}`;
      together.set(group, [...(together.get(group) ?? []), r]);
    }
    return [...together]
      .map(([group, blocks]): LibraryNode =>
        blocks.length === 1
          ? leaf(blocks[0]!, prefix)
          : {
              id: `${prefix}:group:${group}`,
              label: group,
              count: blocks.length,
              children: blocks.sort(compareStrength).map((r) => leaf(r, `${prefix}:${group}`)),
            },
      )
      .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true }));
  };
  const ownedFeatures = (record: RuleRecord): readonly RuleRecord[] =>
    records
      .filter((r) => grantsFeature(record, r))
      .slice()
      .sort((a, b) => Number(a.level) - Number(b.level) || compareRecords(a, b));
  const branch = (kind: string, pool: readonly RuleRecord[], prefix: string): LibraryNode => {
    const entry = kinds.find(([id]) => id === kind),
      members = pool
        .filter((r) => r.kind === kind)
        .slice()
        .sort(compareRecords),
      id = `${prefix}:${kind}`;
    let children: readonly LibraryNode[] = members.map((record) => leaf(record, id));
    if (kind === "class" && mode === "domains")
      children = members.map((record) => {
        const subNodes = records
          .filter((r) => r.kind === "subclass" && r.classId === record.id)
          .slice()
          .sort(compareRecords)
          .map((sub) => {
            const features = ownedFeatures(sub).map((f) => leaf(f, `${id}:${sub.id}`));
            return { ...leaf(sub, id), count: 1 + features.length, children: features };
          });
        const features = ownedFeatures(record),
          levels = [...new Set(features.map((f) => Number(f.level) || 0))].sort((a, b) => a - b);
        const sections: LibraryNode[] = [];
        if (subNodes.length)
          sections.push({
            id: `${id}:${record.id}:subclasses`,
            label: t("kind.subclasses"),
            count: subNodes.reduce((n, node) => n + node.count, 0),
            children: subNodes,
          });
        if (features.length)
          sections.push({
            id: `${id}:${record.id}:features`,
            label: t("kind.features"),
            count: features.length,
            children: levels.map((level) => {
              const children = features
                .filter((f) => (Number(f.level) || 0) === level)
                .map((f) => leaf(f, `${id}:${record.id}`));
              return {
                id: `${id}:${record.id}:level:${level}`,
                label: level ? t("label.levelN", { n: level }) : t("tree.group.other"),
                count: children.length,
                children,
              };
            }),
          });
        return {
          ...leaf(record, id),
          count: 1 + sections.reduce((n, node) => n + node.count, 0),
          children: sections,
        };
      });
    else if (groups[kind]) {
      const field = groups[kind]!,
        values = [...new Set(members.map((r) => scalarText(r[field])))].sort((a, b) =>
          a.localeCompare(b, "en", { numeric: true }),
        );
      children = values.map((value) => {
        const subset = members.filter((r) => scalarText(r[field]) === value);
        return {
          id: `${id}:${value}`,
          label: value ? optionLabel(field, value, lookup, t, kind) : t("tree.group.other"),
          count: subset.length,
          children:
            kind === "monster"
              ? creatures(subset, `${id}:${value}`)
              : subset.map((r) => leaf(r, `${id}:${value}`)),
        };
      });
    }
    return {
      id,
      label: t(`kind.${entry?.[1] ?? kind}`),
      icon: kindIconName(kind),
      count:
        kind === "class" && mode === "domains"
          ? children.reduce((n, node) => n + node.count, 0)
          : members.length,
      kind,
      children,
    };
  };
  if (mode === "sources")
    return records
      .filter((r) => r.kind === "book")
      .slice()
      .sort(compareRecords)
      .map((book) => {
        const pool = records.filter((r) => sourcesOf(r).includes(book.id));
        return {
          id: `source:${book.id}`,
          label: book.name,
          kind: "book",
          recordId: book.id,
          count: pool.length,
          children: kinds
            .map(([kind]) => branch(kind, pool, `source:${book.id}`))
            .filter((node) => node.count),
        };
      });
  const owners = new Map(
    records
      .filter((r) => r.kind === "class" || r.kind === "subclass")
      .map((r) => [`${r.kind}:${r.id}`, r]),
  );
  const listedByOwner = (feature: RuleRecord): boolean => {
    const owner = owners.get(
      feature.subclassId
        ? `subclass:${scalarText(feature.subclassId)}`
        : `class:${scalarText(feature.classId)}`,
    );
    return (
      owner !== undefined &&
      grantsFeature(owner, feature) &&
      owners.has(`class:${scalarText(feature.classId)}`)
    );
  };
  const classIds = new Set(records.filter((r) => r.kind === "class").map((r) => r.id));
  return domains.map((domain) => {
    const children = domain.kinds
      .map((kind) => {
        const pool =
          kind === "subclass"
            ? records.filter((r) => !classIds.has(String(r.classId)))
            : kind === "feature"
              ? records.filter((r) => !listedByOwner(r))
              : records;
        const node = branch(kind, pool, `domain:${domain.id}`);
        return kind === "feature" || kind === "subclass"
          ? {
              ...node,
              icon: kindIconName(kind),
              label: t(kind === "feature" ? "tree.otherFeatures" : "tree.otherSubclasses"),
            }
          : node;
      })
      .filter((node) => node.count);
    return {
      id: `domain:${domain.id}`,
      label: t(`tree.domain.${domain.id}`),
      count: children.reduce((n, node) => n + node.count, 0),
      children,
    };
  });
}
export function renderTree(
  nodes: readonly LibraryNode[],
  selection: Selection,
  expanded: Map<string, boolean>,
  recordLink: RecordLink,
  rerender: (focusId: string) => void,
  t: Translate,
): HTMLElement {
  const active = (node: LibraryNode): boolean =>
    node.kind === selection.kind && (node.recordId ?? "") === selection.id;
  const containsActive = (node: LibraryNode): boolean =>
    active(node) || !!node.children?.some(containsActive);
  const render = (rows: readonly LibraryNode[], root = false, source = ""): HTMLUListElement => {
    const list = el("ul", root ? "comp-tree" : "");
    for (const node of rows) {
      const li = el("li"),
        children = node.children ?? [],
        isActive = active(node);
      const row = el("div", `comp-tree-row${isActive ? " is-active" : ""}`);
      const open = expanded.get(node.id) ?? containsActive(node);
      const toggleOpen = (): void => {
        expanded.set(node.id, !open);
        rerender(node.id);
      };
      if (children.length) {
        const toggle = button("", toggleOpen, "comp-tree-caret");
        toggle.append(
          createCompendiumIcon(open ? "chevron-down" : "chevron-right", "", open ? "▾" : "▸"),
        );
        toggle.setAttribute(
          "aria-label",
          t(open ? "tree.collapse" : "tree.expand", { name: node.label }),
        );
        toggle.setAttribute("aria-expanded", String(open));
        toggle.dataset.treeNode = node.id;
        row.append(toggle);
      } else row.append(el("span", "comp-tree-spacer"));
      let href = node.kind ? recordLink(node.kind, node.recordId ?? "") : "";
      if (source && node.kind && node.kind !== "book") {
        const [base, query] = href.split("?"),
          params = new URLSearchParams(query);
        params.set("book", source);
        href = `${base}?${params}`;
      }
      const title = node.kind
        ? link("", href, "comp-tree-label")
        : button("", toggleOpen, "comp-tree-label");
      if (node.icon) title.append(createCompendiumIcon(node.icon, "comp-tree-icon"));
      title.append(document.createTextNode(node.label));
      if (isActive) title.setAttribute("aria-current", "page");
      row.append(title, el("span", "comp-tree-count", node.count > 1 ? String(node.count) : ""));
      li.append(row);
      if (children.length && open) {
        // Follow a deep link without expanding hundreds of unrelated siblings.
        const visible = expanded.get(node.id) === true ? children : children.filter(containsActive);
        li.append(render(visible, false, node.kind === "book" ? (node.recordId ?? "") : source));
        if (visible.length < children.length)
          li.append(
            button(
              t("tree.showAll", { n: children.length }),
              () => {
                expanded.set(node.id, true);
                rerender(node.id);
              },
              "comp-tree-reveal",
            ),
          );
      }
      list.append(li);
    }
    return list;
  };
  return render(nodes, true);
}
