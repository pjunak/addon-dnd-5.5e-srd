import type { AddonContext } from "./sdk.js";

export type I18n = AddonContext["i18n"];
export type Translate = (key: string, values?: Readonly<Record<string, string | number>>) => string;

/** Translates through the host's ui.i18n; a numeric `n` picks the plural form. */
export function translator(i18n: I18n): Translate {
  return (key, values = {}) => i18n.message({ text: key, key, args: values });
}
