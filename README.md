# D&D 5.5e Compendium (SRD)

The open rules of fifth edition's 2024 version, as structured data and a
browser for [TTRPG Codex](https://github.com/pjunak/ttrpg-codex). Everything a
site needs to look up rules and build characters is here: 12 classes with one
subclass each, 9 species, 4 backgrounds, 17 feats, 339 spells, 258 magic items,
330 creatures, equipment and the rules of play. No rulebook is required.

The rules come from the System Reference Document 5.2.1, which Wizards of the
Coast published under the Creative Commons Attribution 4.0 licence; see
[NOTICE.md](NOTICE.md). The add-on is not affiliated with or endorsed by
Wizards of the Coast.

It defines the website's D&D 5.5e (2024) ruleset. Other source add-ons can be
installed beside it, each with several books. Settings → Add-ons controls the
books available to both browsing and rules engines. The add-on contains no
server code and starts no worker process.

Search, facets and common states use the host's required `ui.controls.v1`
[shared UI contract](https://github.com/pjunak/ttrpg-codex/blob/main/docs/reference/UI_FOUNDATIONS.md). Small lists
stay native selects; long lists offer searchable choices. Browsing and result
semantics remain in this package.

## Architecture

| Area | Owner |
|---|---|
| Authored rules data | Per-record JSON below `data/` |
| Data validation and immutable index | TTRPG Codex package inspector |
| Browser loading and local index | `src/content-repository.ts` |
| Search, facets, sorting and typed links | `src/records.ts` and `src/browse.ts` |
| Campaign wiki links, host search and preview cards | `src/references.ts`, `src/preview.ts` |
| Library tree, result lists and reading view | `src/tree.ts`, `src/list.ts`, `src/details.ts` |
| DOM Markdown and UI message catalogs | `src/markdown.ts`, `src/i18n.ts`, `locales/` |
| Other sources and what they add to open entries | `src/sources.ts`, `src/supplements.ts` |
| Record translation overlays | `src/overlays.ts`, `data/i18n/` |
| Route UI and lifecycle | `src/element.ts` and `src/index.ts` |
| Consumer access | Brokered `dnd5e.rules-data` v3 content service |
| Package construction | `tools/package.ts` |

The browser shows the rules of every active source in one list: its own content
set through the generation-scoped `context.content` API, and every other
`dnd5e.rules-data` provider, such as further books or homebrew, through the
service broker (`src/sources.ts`). A book can also complete open entries with
its own names or lore ([supplements](data/SCHEMA.md), `src/supplements.ts`). A
source that cannot be read is named on the page; the open rules still work. The
browser never fetches package paths or holds host-internal
objects. The same inspected immutable index is exposed to compatible rules
engines through the service broker's fixed `catalog`, `get`, and `query`
methods. Consumers select the `dnd5e.rules-data` contract and never identify
this package directly.

The package contributes two routes:

- `Compendium` provides the topic/source library, cross-kind deep
  search, counted facets and sorting. Source filtering includes genuine
  `availableIn` reprints without duplicating records.
- `Bestiary` opens the same browser constrained to monsters.

Both routes declare optional sidebar links and use a custom element definition
per package generation. Ordinary host refresh retains the mounted browser;
replacement uses the new constructor, and disabling/reactivating a generation
gets a fresh repository. Failed loads wait for an explicit Retry.

On phones, a sticky native library disclosure stays above the reading content.
Its bounded topic/source panel does not move the page when opened. Escape
returns focus to the disclosure, leaving it closes the panel, and following a
library link focuses the new reading heading. Organizing or expanding the tree
retains the reading DOM and position; a new record reveals its path. Resizing
to desktop restores the full sidebar without leaving focus in hidden content.

Markdown tables keep words intact at enlarged text sizes; wide tables scroll
inside their keyboard-focusable container without widening the page.
Record details render Markdown, tables, source links, related records, monster
stat blocks, and class/subclass features in level order. The interface texts,
including the manifest's names and labels, live in `message-catalog.v1` files
(`locales/en.json`, `locales/cs.json`) that the host serves and translates
through `ui.i18n`. Record names and text follow the same interface language
when a `data/i18n/` overlay translates them, field by field over the unchanged
English records ([`data/SCHEMA.md`](data/SCHEMA.md) → `i18n`). The Markdown
parser is bundled in `web/`; there are no browser CDN dependencies.

The host-owned route query carries navigation state. For example,
`/addons/dnd-2024-compendium/compendium?kind=spell&id=shield` distinguishes the
spell from the armor with the same ID. `q`, `book`, per-kind facets and `sort`
survive detail navigation and Back; refresh does not reset an unchanged view.
Typed links in both Compendium Markdown and campaign articles/previews use
`[[Shield|spell]]` or `[[My ward|spell:shield]]`. Untyped `[[Fireball]]` resolves
only when its name/ID identifies one record; `[[Shield]]` stays unresolved
because both armor and a spell use that name. Inside a Markdown table row,
escape the pipe (`[[Shield\|spell]]`) so it does not split the cell. The `wiki-kind` model provider
shares the lazy content repository and contributes up to 20 results to host
search and to the writer's "Link to…" search. Each result carries its
`kind:id` hint, so a writer links the selected words to that exact record
(this needs host 2.0 with search hints). It returns public local route targets; the host handles URLs, role visibility,
core-link priority, cancellation, retries and generation replacement. No host
internals or additional data permissions are used.

Hovering or opening a linked record shows a preview card (`src/preview.ts`,
the host's wiki-links `preview` operation): the record's fields as facts,
ability scores or levels, then its rules `text`, stopped at a paragraph after
about 1,500 characters (whole stat blocks for monsters). `lore` and anything
else only the page shows are left out; the card then links to the full entry.
A price sits in the card's corner, and a weapon's properties and mastery link
to their definitions (the `weapon-property` and `weapon-mastery` rule records).
The Compendium's own links use the same card.

## Content model

`data/` is the maintained source of truth; `sources/srd-5.2.1/` keeps the
official text it is checked against. Records are organized by
sourcebook and then kind:

```text
data/books/<book-id>.json
data/<book-id>/<kind-directory>/<record-id>.json
```

Every JSON record has a singular `kind`, stable `id`, non-empty `name`, and—
except for `book` records—a valid `book`. Identity is `(kind, id)`. A genuine
reprint uses `availableIn` while retaining the original `book`; it is not
duplicated. Detailed record shapes live in [`data/SCHEMA.md`](data/SCHEMA.md).

An ID is the slug of the record's open name, and a rule's ID starts with `srd-`.
Saved characters and links refer to IDs, so change one only to correct it.

The manifest preserves `book` and `availableIn` as source-group metadata. The
host indexes the complete set and applies the instance's enabled-book policy
to browser and service reads. A record stays available while any of its listed
source groups is enabled. This does not change its identity. Source filters and
book links use the effective book catalog. A disabled or missing book remains
visible as unavailable provenance, without a dead link. A saved filter for that
book stays selected with zero matches and an explanation until the reader
chooses an available source or clears the filters.

## Build and package

Use Node.js 26:

```powershell
npm ci
npm run check
npm run package
```

`npm run build` compiles the TypeScript sources to ignored `web/` output.
`npm run package` performs that build itself before creating
`dist/dnd-2024-compendium-4.0.0.zip` with only the manifest, notices,
contracts, content, locale catalog, and compiled browser assets. It generates a complete
SHA-256 inventory before creating the archive. File order, timestamps and modes
are fixed so identical content produces the same ZIP hash. `web/`, `dist/` and dependencies remain untracked;
builds must leave tracked source unchanged.

Validate the resulting archive with the host's inspector (no host checkout
needed), at the version CI pins as `HOST_INSPECTOR` in
`.github/workflows/test.yml`:

```text
go run github.com/pjunak/ttrpg-codex/cmd/codex-addon-inspect@<version> dist/dnd-2024-compendium-<version>.zip
```

The inspector compiles the manifest, content schema, and service schemas;
verifies every checksum; validates every content record; and reports exact
kind counts. Installed-package tests use a disposable host and the reviewed archive;
deployment to a campaign is a separate operation.

## Tests

The complete repository gate is:

```text
npm run check
```

This rejects authored JavaScript, type-checks browser source plus Node tools and
tests without generated output, applies type-aware lint against their explicit
TypeScript projects and checks formatting, builds the UI, and runs all tests.
Use `npm run check:fast` before a full build, or `npm test` for a focused
rerun after a successful build. Tests cover package declarations, generation lifecycle, paginated
content loading, search and the entire real-data integrity graph. The host's installed add-on smoke test
also browses and searches a built package; see its CONTRIBUTING guide.

Run `npm run check:dependencies` separately when network access is available to
audit the committed npm lockfile for high-severity dependency findings.

## Maintaining content

Add one JSON file with a stable identity and provenance, then run the full
gate. Add a `book` record before using a new source ID. Preserve IDs because
downstream saved choices can reference them. Do not rewrite structured
mechanics from prose when the printed table already provides an exact value.

`tools/srd-text.mts` compares every rules text with the official one and fails
when it finds other wording, so text from a closed book cannot enter this
public repository. Our own short summaries belong in `excerpt` and `summary`
fields; the few longer texts of our own are listed in that file.

## Release boundary

The v3 package is intentionally not installed from a GitHub source zip. Build
the reviewed package archive, inspect it, back up campaign data, and upload it
through the reviewed activation lifecycle. Bump the add-on version and content revision
together whenever a release changes immutable records.

## Install and update from tested commits

Successful main builds publish the inspected ZIP to a permanent
[commit release](https://github.com/pjunak/addon-dnd-5.5e-srd/releases). Each release identifies
the source commit even when the package version is unchanged. CI uses GitHub's
automatic repository token; it does not deploy to anyone's server.

In your website, open **Settings → Add-ons → Add add-on → GitHub**, enter
`pjunak/addon-dnd-5.5e-srd` and use **Latest published package**. For an installed ZIP, use
**Update source** to link the same repository. **Check for updates** offers the
latest tested package; **Download and review** leads to explicit permission and
compatibility review before **Approve and activate**. Publishing never forces
an update on an installation.

## Licence

The code is under the [MIT licence](LICENSE). The rules text in `data/` and
`sources/` is under Creative Commons Attribution 4.0; [NOTICE.md](NOTICE.md) has
the required credit.
