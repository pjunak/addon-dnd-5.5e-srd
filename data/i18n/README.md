# Record translation overlays — `<locale>.json` or `<locale>.<part>.json`

The Compendium browser applies these overlays in the reader's interface
language, and `dnd5e.rules-data` consumers can query them as `kind: "i18n"`.
Full shape, validation and the fallback rules: [`../SCHEMA.md`](../SCHEMA.md)
→ `i18n`. Minimal template:

```json
{
  "id": "cs",
  "kind": "i18n",
  "name": "Čeština",
  "entries": {
    "spell:shield.name": "Štít",
    "class:wizard.name": "Kouzelník",
    "class:wizard.text": "…"
  }
}
```

- `id` is the BCP 47 language tag (`cs`, `pt-BR`), optionally with a part
  (`cs.spells`) to split a translation over the 2 MiB record limit; `name` is required, as on
  every record. There is no `book`.
- `entries` — record-field overlays with `name` / `text` / `lore` / `excerpt`, keyed
  `"<kind>:<id>.<field>"` (e.g. `"spell:shield.name"`). Ids are unique only
  within a kind, and some ids exist in two kinds (`armor:shield` vs
  `spell:shield`), so the kind is always part of the key.
- Everything falls back per field to the English base record, and a regional
  tag (`pt-BR`) falls back to its base language (`pt`) first; partial
  overlays are fine. IDs, kinds and mechanics never change.
- Add-on UI text is separate: it lives in `../../locales/<locale>.json`, which
  the host serves through `ui.i18n`.
- The file ships in the content set like any record (this README is not a
  record — only `*.json` files are).
