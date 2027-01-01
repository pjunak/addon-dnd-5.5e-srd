import type { ContentRepository } from "./content-repository.js";
import { emptySelection, kinds, parseSelection, selectionHref, type Selection } from "./browse.js";
import { button, el, link } from "./dom.js";
import { createCompendiumIcon } from "./icons.js";
import { renderDetail } from "./details.js";
import { translator, type I18n, type Translate } from "./i18n.js";
import { libraryTree, renderTree, type LibraryNode } from "./tree.js";
import { renderBrowse, type BrowseView } from "./list.js";
import { recordMenu } from "./record-menu.js";
import type { AddonContext, ContributionContext } from "./sdk.js";

interface Runtime {
  repository: ContentRepository;
  signal: AbortSignal;
  ui: AddonContext["ui"];
  i18n: I18n;
}
/** Shown once the generation is gone, when no translator can be asked. */
const unavailableText = "Compendium is unavailable.";
function runtimes(): Map<string, Runtime> {
  const shared = globalThis as typeof globalThis & { __codexCompendiumV3?: Map<string, Runtime> };
  return (shared.__codexCompendiumV3 ??= new Map());
}
export function registerRuntime(generation: string, runtime: Runtime): () => void {
  runtimes().set(generation, runtime);
  return () => {
    if (runtimes().get(generation) === runtime) runtimes().delete(generation);
  };
}
export function defineCompendiumElement(generation: string): string {
  // Custom element definitions cannot be replaced when a reviewed package changes.
  const tag = `dnd-5-5e-srd-page-${generation}`;
  if (customElements.get(tag)) return tag;
  class CompendiumPageElement extends HTMLElement {
    #repository!: ContentRepository;
    #i18n: I18n | undefined;
    #stopLanguage: (() => void) | undefined;
    #controls: ReturnType<AddonContext["ui"]["enhance"]> | undefined;
    #ui: AddonContext["ui"] | undefined;
    #signal!: AbortSignal;
    #connection: AbortController | undefined;
    #context: ContributionContext | undefined;
    #selection = emptySelection();
    #locale = "en";
    #unsubscribe: (() => void) | undefined;
    #expanded = new Map([
      ["domain:characters", true],
      ["domain:magic", true],
    ]);
    #treeMode: "domains" | "sources" = "domains";
    // The tree depends only on the records, language and mode, not on the
    // selection or expanded nodes, so it is rebuilt only when those change.
    #tree:
      | {
          readonly records: ContentRepository["records"];
          readonly locale: string;
          readonly mode: "domains" | "sources";
          readonly nodes: readonly LibraryNode[];
        }
      | undefined;
    #visible = 100;
    #mobile = globalThis.matchMedia("(max-width: 768px)");
    #drawerOpen = false;
    #resize = (): void => {
      const drawer = this.querySelector<HTMLDetailsElement>(".comp-tree-drawer");
      if (!drawer) return;
      const active = document.activeElement,
        summary = drawer.querySelector("summary")!;
      drawer.open = !this.#mobile.matches || this.#drawerOpen;
      if (!drawer.open && active instanceof Node && drawer.contains(active))
        summary.focus({ preventScroll: true });
      else if (!this.#mobile.matches && active === summary)
        drawer.querySelector<HTMLAnchorElement>("nav a")?.focus({ preventScroll: true });
    };
    #abort = (): void => this.#render();
    #libraryTree(): readonly LibraryNode[] {
      const locale = this.#language,
        records = this.#repository.localized(locale).records,
        mode = this.#treeMode;
      const current = this.#tree;
      if (current?.records === records && current.locale === locale && current.mode === mode)
        return current.nodes;
      const nodes = libraryTree(records, this.#t, mode);
      this.#tree = { records, locale, mode, nodes };
      return nodes;
    }
    /** The interface language; record overlays and catalogs follow it. */
    get #language(): string {
      return this.#i18n && !this.#signal?.aborted ? this.#i18n.locale : this.#locale;
    }
    get #t(): Translate {
      // A closed generation answers no more SDK calls.
      return this.#i18n && !this.#signal?.aborted ? translator(this.#i18n) : (key) => key;
    }
    get #bestiary(): boolean {
      return this.#context?.contribution.id === "bestiary.route";
    }
    get #base(): string {
      return `/addons/${this.#context?.addon.id ?? "dnd-5-5e-srd"}/${this.#bestiary ? "bestiary" : "compendium"}`;
    }
    set codexContribution(context: ContributionContext) {
      this.#context = context;
      const selection = parseSelection(context.host?.query ?? [], this.#bestiary),
        locale = context.host?.locale ?? "en";
      if (
        selectionHref(this.#base, selection) === selectionHref(this.#base, this.#selection) &&
        locale === this.#locale
      )
        return;
      if (
        selectionHref(this.#base, { ...selection, id: "" }) !==
        selectionHref(this.#base, { ...this.#selection, id: "" })
      )
        this.#visible = 100;
      if (selection.kind !== this.#selection.kind || selection.id !== this.#selection.id) {
        // A new record reveals its own path; explicit open branches stay open.
        for (const [id, open] of this.#expanded) if (!open) this.#expanded.delete(id);
      }
      const drawer = this.querySelector<HTMLDetailsElement>(".comp-tree-drawer");
      const fromLibrary = this.#mobile.matches && !!drawer?.contains(document.activeElement);
      if (this.#mobile.matches) {
        this.#drawerOpen = false;
        if (drawer) drawer.open = false;
      }
      this.#selection = selection;
      this.#locale = locale;
      if (this.isConnected) {
        this.#render();
        if (fromLibrary) {
          const heading = this.querySelector<HTMLHeadingElement>(".comp-reading-pane h1");
          if (heading) {
            heading.tabIndex = -1;
            heading.focus();
          }
        }
      }
    }
    connectedCallback(): void {
      const runtime = runtimes().get(generation);
      if (!runtime) {
        // Without a runtime there is no translator either.
        this.textContent = unavailableText;
        return;
      }
      this.#repository = runtime.repository;
      this.#i18n = runtime.i18n;
      // More catalogs can arrive after a language change; rebuild the texts.
      this.#stopLanguage = runtime.i18n.onChange(() => {
        this.#tree = undefined;
        this.#render();
      });
      this.#signal = runtime.signal;
      this.classList.add("dnd-compendium");
      this.#ui = runtime.ui;
      this.#controls = runtime.ui.enhance(this);
      this.#connection = new AbortController();
      runtime.ui.provideMenu(
        this,
        (target) => {
          const localized = this.#repository.localized(this.#language);
          return recordMenu(target, {
            lookup: (kind, id) => localized.get(kind, id),
            t: this.#t,
            base: this.#base.replace(/bestiary$/u, "compendium"),
          });
        },
        { signal: this.#connection.signal },
      );
      this.#unsubscribe = this.#repository.subscribe(() => this.#render());
      this.#signal.addEventListener("abort", this.#abort);
      this.#mobile.addEventListener("change", this.#resize);
      this.#render();
      if (!this.#signal.aborted && this.#repository.state.status === "idle")
        void this.#repository.load();
    }
    disconnectedCallback(): void {
      this.#connection?.abort();
      this.#controls?.dispose();
      this.#controls = undefined;
      this.#unsubscribe?.();
      this.#unsubscribe = undefined;
      this.#stopLanguage?.();
      this.#stopLanguage = undefined;
      this.#signal?.removeEventListener("abort", this.#abort);
      this.#mobile.removeEventListener("change", this.#resize);
    }
    #href = (kind: string, id: string): string => {
      const selection =
        kind === this.#selection.kind
          ? { ...this.#selection, id }
          : { ...emptySelection(kind), id };
      const base =
        this.#bestiary && kind !== "monster"
          ? this.#base.replace(/bestiary$/u, "compendium")
          : this.#base;
      return selectionHref(base, selection);
    };
    #update = (selection: Selection): void => {
      this.#selection = selection;
      this.#visible = 100;
      // Filtering replaces the list entry. Record anchors push history so Back
      // restores that exact list, including its search and selected facets.
      this.#ui?.navigate(selectionHref(this.#base, selection), { replace: true });
      this.#render();
    };
    #render(): void {
      if (!this.isConnected || !this.#repository) return;
      const language = this.#language;
      this.lang = language;
      const repository = this.#repository,
        signal = this.#signal;
      const active = document.activeElement,
        searchFocused =
          active instanceof HTMLInputElement &&
          active.dataset.compendiumSearch !== undefined &&
          this.contains(active);
      const position = searchFocused ? active.selectionStart : null;
      const oldDrawer = this.querySelector<HTMLDetailsElement>(".comp-tree-drawer"),
        drawerTop = oldDrawer?.scrollTop ?? 0;
      if (oldDrawer && this.#mobile.matches) this.#drawerOpen = oldDrawer.open;
      this.replaceChildren();
      const status = repository.state;
      if (signal.aborted || status.status === "disposed") {
        this.append(
          el("p", "codex-notice", signal.aborted ? unavailableText : this.#t("misc.unavailable")),
        );
        return;
      }
      if (status.status !== "ready") {
        const message = el("div", "codex-notice");
        message.dataset.uiState = status.status === "failed" ? "error" : "loading";
        message.append(
          el("p", "", this.#t(status.status === "failed" ? "misc.loadError" : "misc.loading")),
        );
        if (status.status === "failed")
          message.append(
            button(this.#t("misc.retry"), () => {
              void repository.retry();
            }),
          );
        this.append(message);
        return;
      }
      const shell = el("div", "dnd-compendium-library"),
        pane = el("section", "comp-reading-pane");
      const drawer = el("details", "comp-tree-drawer"),
        summary = el("summary", "", this.#t("tree.title"));
      drawer.open = !this.#mobile.matches || this.#drawerOpen;
      drawer.addEventListener("toggle", () => {
        if (this.#mobile.matches) this.#drawerOpen = drawer.open;
      });
      drawer.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !this.#mobile.matches || !drawer.open) return;
        event.preventDefault();
        event.stopPropagation();
        drawer.open = this.#drawerOpen = false;
        summary.focus({ preventScroll: true });
      });
      drawer.addEventListener("focusout", (event) => {
        if (
          this.#mobile.matches &&
          event.relatedTarget instanceof Node &&
          !drawer.contains(event.relatedTarget)
        )
          drawer.open = this.#drawerOpen = false;
      });
      const tree = el("nav", "comp-tree-panel");
      tree.setAttribute("aria-label", this.#t("tree.title"));
      drawer.append(summary, tree);
      shell.append(drawer, pane);
      this.append(shell);
      this.#renderTree();
      if (repository.unavailable.length > 0) {
        const notice = el(
          "p",
          "codex-notice",
          this.#t("source.partial", { names: repository.unavailable.join(", ") }),
        );
        notice.dataset.uiState = "error";
        pane.append(notice);
      }
      const { kind, id } = this.#selection;
      const localized = repository.localized(language),
        lookup = (kind: string, id: string) => localized.get(kind, id);
      const view: BrowseView = {
        records: localized.records,
        lookup,
        selection: this.#selection,
        t: this.#t,
        base: this.#base,
        href: this.#href,
        update: this.#update,
        visible: this.#visible,
        showAll: (count) => {
          this.#visible = count;
          this.#render();
        },
      };
      if (id) {
        const record = lookup(kind, id);
        pane.append(this.#breadcrumbs(record?.name ?? this.#t("misc.notFound")));
        if (!record) pane.append(el("h1", "", this.#t("misc.notFound")));
        else if (kind === "book") renderBrowse(pane, view, record);
        else pane.append(renderDetail(record, localized.records, lookup, this.#t, this.#href));
      } else {
        if (kind) pane.append(this.#breadcrumbs(this.#kindName(kind)));
        renderBrowse(pane, view);
      }
      this.#controls?.refresh();
      drawer.scrollTop = drawerTop;
      if (searchFocused) {
        const input = this.querySelector<HTMLInputElement>("[data-compendium-search]");
        input?.focus({ preventScroll: true });
        if (position !== null)
          try {
            input?.setSelectionRange(position, position);
          } catch {
            /* Search inputs can omit selection support. */
          }
      }
    }
    #renderTree(focusTree = "", focusMode = ""): void {
      const tree = this.querySelector<HTMLElement>(".comp-tree-panel");
      if (!tree) return;
      // Tree disclosures and organization do not replace the reader or disturb
      // an open rule detail, text selection, or the current reading position.
      const top = tree.scrollTop,
        drawer = tree.parentElement!,
        drawerTop = drawer.scrollTop;
      const head = el("div", "comp-tree-heading"),
        names = el("div");
      names.append(
        el("span", "", this.#t("tree.eyebrow")),
        el("strong", "", this.#t("tree.title")),
      );
      const home = link("", this.#base.replace(/bestiary$/u, "compendium"));
      home.append(createCompendiumIcon("overview", "", "⌂"));
      home.setAttribute("aria-label", this.#t("tree.home"));
      head.append(names, home);
      const modes = el("div", "codex-tab-strip comp-tree-modes");
      modes.setAttribute("role", "group");
      modes.setAttribute("aria-label", this.#t("tree.mode.label"));
      for (const mode of ["domains", "sources"] as const) {
        const pick = button(
          this.#t(`tree.mode.${mode}`),
          () => {
            this.#treeMode = mode;
            this.#renderTree("", mode);
          },
          `codex-tab${mode === this.#treeMode ? " is-active" : ""}`,
        );
        pick.dataset.treeMode = mode;
        pick.setAttribute("aria-pressed", String(mode === this.#treeMode));
        modes.append(pick);
      }
      tree.replaceChildren(
        head,
        modes,
        renderTree(
          this.#libraryTree(),
          this.#selection,
          this.#expanded,
          this.#href,
          (id) => this.#renderTree(id),
          this.#t,
        ),
      );
      this.#controls?.refresh();
      tree.scrollTop = top;
      drawer.scrollTop = drawerTop;
      const target = focusMode
        ? tree.querySelector<HTMLButtonElement>(`[data-tree-mode="${focusMode}"]`)
        : [...tree.querySelectorAll<HTMLButtonElement>("[data-tree-node]")].find(
            (node) => node.dataset.treeNode === focusTree,
          );
      target?.focus({ preventScroll: true });
    }
    #breadcrumbs(name: string): HTMLElement {
      const nav = el("nav", "comp-breadcrumb");
      nav.setAttribute("aria-label", this.#t("nav.breadcrumb"));
      nav.append(link(this.#t("page.title"), this.#base.replace(/bestiary$/u, "compendium")));
      if (this.#selection.id && this.#selection.kind !== "book")
        nav.append(
          " › ",
          link(this.#kindName(this.#selection.kind), this.#href(this.#selection.kind, "")),
        );
      nav.append(" › ", el("span", "", name));
      return nav;
    }
    #kindName(kind: string): string {
      return this.#t(`kind.${kinds.find(([id]) => id === kind)?.[1] ?? kind}`);
    }
  }
  customElements.define(tag, CompendiumPageElement);
  return tag;
}
