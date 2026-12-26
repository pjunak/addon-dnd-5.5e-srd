import { readFileSync } from "node:fs";
import type { I18n } from "../src/i18n.ts";

type Message = string | Readonly<Record<string, string>>;
interface Catalog {
  readonly locale: string;
  readonly sections: Readonly<Record<string, Readonly<Record<string, Message>>>>;
}

export function readCatalog(locale: string): Catalog {
  return JSON.parse(
    readFileSync(new URL(`../locales/${locale}.json`, import.meta.url), "utf8"),
  ) as Catalog;
}

export function catalogMessages(catalog: Catalog): Map<string, Message> {
  return new Map(Object.values(catalog.sections).flatMap((section) => Object.entries(section)));
}

/** The host's ui.i18n over this package's own catalogs, falling back to English. */
export function catalogI18n(locale: string): I18n {
  const messages = [locale, "en"].map((tag) => catalogMessages(readCatalog(tag)));
  const fill = (text: string, args: Readonly<Record<string, string | number>>): string =>
    text.replace(/\{(\w+)\}/gu, (match, name: string) =>
      Object.hasOwn(args, name) ? String(args[name]) : match,
    );
  const pick = (message: Message, count: number | undefined): string =>
    typeof message === "string"
      ? message
      : ((count === undefined ? undefined : message[new Intl.PluralRules(locale).select(count)]) ??
        message["other"]!);
  const lookup = (key: string): Message | undefined =>
    messages.map((catalog) => catalog.get(key)).find((message) => message !== undefined);
  const i18n: I18n = {
    locale,
    t: (key, args = {}) => {
      const message = lookup(key);
      return message === undefined ? key : fill(pick(message, undefined), args);
    },
    plural: (key, count, args = {}) => {
      const message = lookup(key);
      return message === undefined ? key : fill(pick(message, count), { n: count, ...args });
    },
    message: ({ text, key, args = {} }) => {
      const message = key === undefined ? undefined : lookup(key);
      const count = args["n"];
      return message === undefined
        ? text
        : fill(pick(message, typeof count === "number" ? count : undefined), args);
    },
    onChange: () => () => {},
  };
  return i18n;
}
