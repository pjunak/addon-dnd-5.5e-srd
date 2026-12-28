# D&D 5.5e Compendium (SRD) add-on

This public repository contains the `dnd-2024-compendium` data add-on for TTRPG
Codex: the open rules (SRD 5.2.1) as a per-record JSON tree, a localized browse
UI, wiki-link kinds, and the versioned `dnd5e.rules-data` service consumed by
compatible rules engines.

**Only open text belongs here.** Never add text, names or tables from a book
that is not in the SRD, not even in a test, comment or commit message. Content
from owned books belongs in a separate private add-on.

The Add-on API v3 package declares one immutable `rules` content set and exposes
it through the brokered `dnd5e.rules-data` v3 content service. There is no
server module or worker. TypeScript is the authored runtime language; `web/`
contains ignored compiler output generated for the reviewed package.

## Read by task

1. [`README.md`](README.md) for setup, behavior or tests.
2. [`data/SCHEMA.md`](data/SCHEMA.md) for record or provider-contract changes.
3. [`NOTICE.md`](NOTICE.md) before changing where rules text comes from.
4. Character Sheets' `docs/RULES_EDGE_CASES.md` and the Engine's
   `contract/README.md` when changing fields the rules engine consumes.
5. The host's [add-on guide](https://github.com/pjunak/ttrpg-codex/blob/main/examples/addons/AUTHORING.md)
   for host integration or package work.

Do not duplicate the host authoring guide here.

## Architecture

```text
addon.json             API-v3 manifest, content set, routes, and service
contracts/             content record and broker method JSON Schemas
src/index.ts           composition root and lifecycle registration
src/content-repository.ts  generation snapshot and local identity index
src/sources.ts         own content and every other rules-data provider
src/supplements.ts     applies what other sources add to entries
src/records.ts         pure normalized querying and stable ordering
src/overlays.ts        pure record translation overlays (data/i18n)
src/element.ts         DOM-safe compendium and bestiary route element
src/index.css          route styling compiled into the package
web/                   ignored compiler output; never hand-edit or commit
locales/               UI message catalogs (message-catalog.v1; English complete)
data/books/            sourcebook identity records
data/i18n/             optional record-field translation overlays
data/srd/<kind>/       committed per-record content
sources/srd-5.2.1/     the official text, kept unchanged for the text check
tools/package.ts       package staging, checksums, and ZIP output
tools/srd-text.mts     fails when rules text is not SRD text
tests/                 data, provider, lifecycle, and browse contracts
```

Each content record has a singular `kind`, stable `id`, and valid `book`.
Identity is `(kind, id)`. A missing `kind` may be interpreted from the top
directory—which is a book ID in this layout—so the integrity test deliberately
rejects it.

## Boundaries that protect maintainability

- `src/index.ts` composes. `ContentRepository` owns paginated loading, atomic
  publication, identity indexing, and cleanup. DOM components do not fetch.
- Querying and ordering stay pure. Rendering uses DOM nodes and `textContent`;
  package prose never becomes executable through `innerHTML`.
- Rules-data v3 is a generic immutable-content contract with fixed `catalog`,
  `get`, and `query` methods. Domain projections belong in consumers.
- A replacement or disposal must prevent stale generations from publishing or
  retaining records. Do not bypass the generation-scoped `context.content` API.
- Content service consumers depend on the contract, never this add-on ID or its
  package paths.
- `locales/` holds the UI message catalogs, which the host inspects, serves and
  translates through `ui.i18n` (`src/i18n.ts`). `data/i18n/` holds record
  overlays (`kind: "i18n"`), which `src/overlays.ts` applies over the English
  records in the browser and service consumers can query. Do not mix the two
  systems or remove English source text.
- Optional consumers and providers remain independent. This addon must browse
  usefully without an engine or sheets; engines and sheets must degrade
  gracefully when this addon is absent.
- The rules-data service permits compatible source packages to coexist. This
  repository defines the instance's complete `dnd-2024` profile and declares
  supported rulesets; it never relies on an engine-owned base. The host owns
  sourcebook eligibility, including empty filtered catalogs.
- Rules text is the SRD's wording, with “GM” written as “DM”. `check:source`
  compares it with `sources/`; summaries of our own go in `excerpt` and
  `summary` fields. Use the SRD's names, for example Acid Arrow.
- A canonical record may declare `availableIn` for a genuine reprint. Keep its
  `book` as provenance; the host retains it while any listed source group is
  enabled. Do not duplicate the record to make a second toggle own it.

## Adding or changing content

- Add `data/srd/<kind-directory>/<id>.json` with matching `id`, singular
  `kind`, and `"book": "srd"`.
- Add browse labels only when introducing a new kind.
- Keep documented field shapes and IDs stable; saved choices reference them.
  An ID follows the open name and never the name or code of a closed book. Fix a
  wrong one and let the owner repair affected characters by hand.
- Class progression labels do not replace feature-record identity. Keep
  progression/feature alignment green in `tests/data-integrity.mts`.

## UI and localization

- Use host contribution surfaces, design tokens, and DOM-safe rendering.
  `check:source` runs the host's style check (`tools/codex/`, refreshed by
  `npm run sync:codex-sdk`): host tokens by name only, no literal type sizes.
- Render coherent loading, empty, unavailable, retry, and error states.
- English UI lives in `locales/en.json` and defines the keys; keep
  `locales/cs.json` complete (a test checks it) and translate manifest strings
  in its `manifest` section, not `config.labels`.
- Record overlays must preserve IDs, kinds, and structural mechanics. See
  `data/SCHEMA.md` for allowed overlay fields.
- Keep the `compendium` and `bestiary` contribution paths and the rules-data
  contract stable. Add wiki support only through a documented v3 host surface.

## Working loop

Use Node 26.

```text
npm run check:fast     # source and SRD text guards, types, Oxlint, Prettier
npm run check          # build plus all data, provider and browse tests
npm run package        # dist/dnd-2024-compendium-<version>.zip
npm run sync:engine-grants  # after bumping the Engine pin in tools/engine-grants.mts
go run github.com/pjunak/ttrpg-codex/cmd/codex-addon-inspect@<HOST_INSPECTOR version in .github/workflows/test.yml> dist/dnd-2024-compendium-<version>.zip
```

`npm run check:dependencies` audits the lockfile (needs network). `web/` and
`dist/` are ignored build output; packaging is deterministic, so unchanged
content gives the same ZIP hash. Successful `main` builds publish the inspected
ZIP as a GitHub release; DMs install it through Settings → Add-ons. Tasks for all repositories live in the host's
`docs/BACKLOG.md`. Ask before pushing.

## Scope

- This is structured reference content and browse/search, not combat
  automation.
- Fixed printed progression tables take precedence over formulas.
- Add filters only when the underlying field has enough coverage to avoid
  misleading users.
