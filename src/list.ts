import {
  emptySelection,
  fieldsFor,
  fieldLabel,
  kinds,
  matchesFilters,
  optionLabel,
  selectedRecords,
  selectionHref,
  sortsFor,
  valuesFor,
  type Selection,
} from "./browse.js";
import { button, el, link, ruleLink } from "./dom.js";
import { recordSummary } from "./details.js";
import { createCompendiumIcon, kindIconName } from "./icons.js";
import type { Translate } from "./i18n.js";
import type { RecordLink } from "./markdown.js";
import {
  matchesSearch,
  searchTerms,
  sourcesOf,
  type RecordLookup,
  type RuleRecord,
} from "./records.js";

export interface BrowseView {
  readonly records: readonly RuleRecord[];
  readonly lookup: RecordLookup;
  readonly selection: Selection;
  readonly t: Translate;
  readonly base: string;
  readonly href: RecordLink;
  readonly update: (selection: Selection) => void;
  readonly visible: number;
  readonly showAll: (count: number) => void;
}
export function renderBrowse(pane: HTMLElement, view: BrowseView, book?: RuleRecord): void {
  const { records, lookup, selection, t, base, href, update } = view,
    kind = book ? "" : selection.kind;
  const kindName = (kind: string): string =>
    t(`kind.${kinds.find(([id]) => id === kind)?.[1] ?? kind}`);
  const entry = kinds.find(([id]) => id === kind);
  if (kind && !entry) {
    pane.append(el("h1", "", t("misc.notFound")));
    return;
  }
  const pool = records.filter(
    (r) =>
      kinds.some(([kind]) => kind === r.kind) &&
      (!kind || r.kind === kind) &&
      (!book || sourcesOf(r).includes(book.id)),
  );
  const books = new Set(records.filter((r) => r.kind === "book").map((r) => r.id));
  const terms = searchTerms(selection.search),
    searched = pool.filter((r) => matchesSearch(r, terms));
  const unavailableBook = !!selection.filters.book && !books.has(selection.filters.book);
  const matches = unavailableBook ? [] : selectedRecords(pool, { ...selection, kind });
  const header = el("div", "page-header"),
    title = el("h1", "comp-page-title");
  title.append(
    createCompendiumIcon(kind ? kindIconName(kind) : "library", "comp-heading-icon"),
    document.createTextNode(book?.name ?? (kind ? kindName(kind) : t("page.title"))),
  );
  if (kind)
    title.append(
      el(
        "span",
        "codex-count",
        matches.length === pool.length ? String(pool.length) : `${matches.length} / ${pool.length}`,
      ),
    );
  header.append(title);
  pane.append(header);
  if (!kind) pane.append(el("p", "codex-copy", t("page.intro")));
  const toolbar = el("div", "codex-toolbar"),
    input = el("input", "edit-input");
  input.type = "search";
  input.value = selection.search;
  input.maxLength = 500;
  toolbar.dataset.uiToolbar = "";
  input.dataset.ui = "search";
  input.dataset.compendiumSearch = "";
  input.placeholder = t(kind ? "filter.searchPlaceholder" : "filter.searchAll");
  input.setAttribute("aria-label", input.placeholder);
  input.addEventListener("codex-query", () => update({ ...selection, search: input.value }));
  const searchField = el("div", "codex-filter-control"),
    searchLabel = el("label", "", input.placeholder);
  input.id = `compendium-${crypto.randomUUID()}`;
  searchLabel.htmlFor = input.id;
  searchField.dataset.uiField = "";
  searchField.dataset.uiKey = "search";
  searchField.append(searchLabel, input);
  toolbar.append(searchField);
  if (kind)
    for (const field of fieldsFor(kind)) {
      const values = [
          ...new Set(
            pool.flatMap((r) =>
              valuesFor(r, field).filter((value) => field !== "book" || books.has(value)),
            ),
          ),
        ].sort((a, b) => a.localeCompare(b, "en", { numeric: true })),
        current = selection.filters[field] ?? "";
      if (values.length < 2 && !current) continue;
      if (current && !values.includes(current)) values.push(current);
      const control = el("div", "codex-filter-control"),
        title = el("label", "", fieldLabel(field, t)),
        select = el("select", "edit-input codex-select-inline");
      select.id = `compendium-${crypto.randomUUID()}`;
      title.htmlFor = select.id;
      control.append(title);
      control.dataset.uiField = "";
      control.dataset.uiKey = field;
      if (values.length >= 12) select.dataset.ui = "combobox";
      select.setAttribute("aria-label", fieldLabel(field, t));
      select.dataset.filter = field;
      select.append(el("option", "", t("filter.all")));
      select.options[0]!.value = "";
      const candidates =
        unavailableBook && field !== "book"
          ? []
          : searched.filter((r) => matchesFilters(r, selection.filters, field));
      for (const value of values) {
        const unavailable = field === "book" && !books.has(value);
        const count = unavailable
          ? 0
          : candidates.filter((r) => valuesFor(r, field).includes(value)).length;
        const label = unavailable
          ? t("source.unavailable", { id: value })
          : optionLabel(field, value, lookup, t, kind);
        const option = el("option", "", `${label} (${count})`);
        option.value = value;
        option.disabled = !count && current !== value;
        select.append(option);
      }
      select.value = current;
      select.addEventListener("change", () =>
        update({ ...selection, filters: { ...selection.filters, [field]: select.value } }),
      );
      control.append(select);
      toolbar.append(control);
    }
  const sorts = sortsFor(kind);
  if (kind && sorts.length > 1) {
    const control = el("label", "codex-filter-control", t("sort.by")),
      select = el("select", "edit-input codex-select-inline");
    select.dataset.sort = "";
    control.dataset.uiField = "";
    control.dataset.uiKey = "sort";
    for (const sort of sorts) {
      const option = el("option", "", sort === "name" ? t("sort.name") : fieldLabel(sort, t));
      option.value = sort;
      select.append(option);
    }
    select.value = selection.sort || sorts[0]!;
    select.addEventListener("change", () => update({ ...selection, sort: select.value }));
    control.append(select);
    toolbar.append(control);
  }
  if (selection.search || Object.values(selection.filters).some(Boolean))
    toolbar.append(
      button(t("filter.clear"), () =>
        update({ ...emptySelection(selection.kind), id: selection.id }),
      ),
    );
  pane.append(toolbar);
  const row = (record: RuleRecord): HTMLElement => {
    const node = el("div", "codex-link-row"),
      copy = link("", href(record.kind, record.id), "codex-list-copy");
    const details = ruleLink(record.name, record.kind, record.id);
    details.setAttribute("compact", "");
    copy.append(el("span", "", record.name));
    const summary = recordSummary(record, t),
      source =
        (record.book ? lookup("book", record.book)?.name : undefined) ??
        (record.book ? t("source.unavailable", { id: record.book }) : "");
    copy.append(el("span", "codex-meta", [summary, source].filter(Boolean).join(" · ")));
    node.append(copy, details);
    return node;
  };
  if (kind || selection.search) {
    const count = el(
      "p",
      "codex-muted comp-results-count",
      t("filter.resultsFor", { n: matches.length }),
    );
    count.setAttribute("role", "status");
    pane.append(count);
    if (!matches.length) {
      const empty = el(
        "p",
        "codex-muted",
        t(unavailableBook ? "source.chooseAvailable" : "filter.noMatch"),
      );
      empty.dataset.uiState = "empty";
      pane.append(empty);
    }
  }
  if (kind) {
    const grid = el("div", "codex-auto-grid");
    grid.append(...matches.slice(0, view.visible).map(row));
    pane.append(grid);
    if (matches.length > view.visible)
      pane.append(
        button(t("filter.showAll", { n: matches.length }), () => view.showAll(matches.length)),
      );
  } else if (selection.search) {
    for (const [kind] of kinds) {
      const group = matches.filter((r) => r.kind === kind);
      if (!group.length) continue;
      const section = el("section", "codex-section"),
        head = el("div", "codex-section-head");
      head.append(el("h2", "", kindName(kind)));
      const pick: Selection = {
        ...emptySelection(kind),
        search: selection.search,
        filters: book ? { book: book.id } : {},
      };
      head.append(
        link(
          t("filter.seeAll", { n: group.length }),
          selectionHref(base.replace(/bestiary$/u, "compendium"), pick),
          "codex-push-end",
        ),
      );
      const rows = el("div", "codex-auto-grid");
      rows.append(...group.slice(0, 8).map(row));
      section.append(head, rows);
      pane.append(section);
    }
  } else {
    const grid = el("div", "codex-auto-grid codex-auto-grid-tiles codex-section");
    for (const [kind, label] of kinds) {
      const count = pool.filter((r) => r.kind === kind).length;
      if (book && !count) continue;
      const pick: Selection = { ...emptySelection(kind), filters: book ? { book: book.id } : {} };
      const tile = link(
        "",
        selectionHref(base.replace(/bestiary$/u, "compendium"), pick),
        "codex-link-tile",
      );
      const tileIcon = el("span", "codex-tile-icon");
      tileIcon.setAttribute("aria-hidden", "true");
      tileIcon.append(createCompendiumIcon(kindIconName(kind)));
      tile.append(
        tileIcon,
        el("span", "codex-link-title", t(`kind.${label}`)),
        el("span", "codex-meta", String(count)),
      );
      grid.append(tile);
    }
    pane.append(grid);
  }
}
