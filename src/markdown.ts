import { Marked, type Token, type Tokens } from "./vendor/marked.js";
import { el, link, ruleLink } from "./dom.js";
import type { RuleRecord } from "./records.js";
import { resolveWiki } from "./references.js";
export { resolveWiki } from "./references.js";

const markdown = new Marked({ gfm: true, breaks: true });
export type RecordLink = (kind: string, id: string) => string;
export function safeLink(href: string): string | undefined {
  return !/\p{Cc}/u.test(href) && /^(?:https?:\/\/|mailto:|\/addons\/)/iu.test(href)
    ? href
    : undefined;
}
export function renderMarkdown(source: string, records: readonly RuleRecord[]): HTMLElement {
  const root = el("div", "md-view");
  const plain = (parent: HTMLElement, text: string): void => {
    const pattern = /\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/gu;
    let start = 0;
    for (const match of text.matchAll(pattern)) {
      parent.append(text.slice(start, match.index));
      const record = resolveWiki(records, match[1]!, match[2]);
      parent.append(
        record ? ruleLink(match[1]!, record.kind, record.id) : document.createTextNode(match[0]),
      );
      start = match.index + match[0].length;
    }
    parent.append(text.slice(start));
  };
  const render = (parent: HTMLElement, tokens: readonly Token[]): void => {
    for (const token of tokens) {
      const child = (tag: keyof HTMLElementTagNameMap, children: readonly Token[]): HTMLElement => {
        const node = el(tag);
        render(node, children);
        parent.append(node);
        return node;
      };
      switch (token.type) {
        case "space":
          break;
        case "heading": {
          const heading = token as Tokens.Heading;
          child(`h${Math.max(2, heading.depth)}` as "h2", heading.tokens);
          break;
        }
        case "paragraph":
          child("p", (token as Tokens.Paragraph).tokens);
          break;
        case "strong":
        case "em":
        case "del":
          child(token.type, (token as Tokens.Strong).tokens);
          break;
        case "blockquote":
          child("blockquote", (token as Tokens.Blockquote).tokens);
          break;
        case "list": {
          const list = token as Tokens.List,
            node = el(list.ordered ? "ol" : "ul");
          if (list.ordered && typeof list.start === "number")
            node.setAttribute("start", String(list.start));
          for (const item of list.items) {
            const li = el("li");
            render(li, item.tokens);
            node.append(li);
          }
          parent.append(node);
          break;
        }
        case "table": {
          const table = token as Tokens.Table,
            scroll = el("div", "comp-table-scroll"),
            node = el("table");
          scroll.tabIndex = 0;
          const head = el("thead"),
            body = el("tbody");
          const row = (
            cells: readonly Tokens.TableCell[],
            tag: "th" | "td",
          ): HTMLTableRowElement => {
            const tr = el("tr");
            for (const cell of cells) {
              const td = el(tag);
              if (cell.align) td.style.textAlign = cell.align;
              render(td, cell.tokens);
              tr.append(td);
            }
            return tr;
          };
          head.append(row(table.header, "th"));
          for (const cells of table.rows) body.append(row(cells, "td"));
          node.append(head, body);
          scroll.append(node);
          parent.append(scroll);
          break;
        }
        case "link": {
          const tokenLink = token as Tokens.Link,
            href = safeLink(tokenLink.href);
          const node = href ? link("", href) : el("span");
          if (href?.startsWith("http")) {
            node.setAttribute("target", "_blank");
            node.setAttribute("rel", "noopener noreferrer");
          }
          if (tokenLink.title) node.title = tokenLink.title;
          render(node, tokenLink.tokens);
          parent.append(node);
          break;
        }
        case "image": {
          const img = token as Tokens.Image;
          parent.append(img.text);
          break;
        }
        case "code": {
          const pre = el("pre");
          pre.append(el("code", "", (token as Tokens.Code).text));
          parent.append(pre);
          break;
        }
        case "codespan":
          parent.append(el("code", "", (token as Tokens.Codespan).text));
          break;
        case "br":
        case "hr":
          parent.append(el(token.type));
          break;
        case "checkbox": {
          const input = el("input");
          input.type = "checkbox";
          input.disabled = true;
          input.checked = (token as Tokens.Checkbox).checked;
          parent.append(input);
          break;
        }
        case "html": {
          const text = (token as Tokens.HTML).text;
          if (/^<br\s*\/?>$/iu.test(text.trim())) parent.append(el("br"));
          else parent.append(text);
          break;
        }
        default:
          if ("tokens" in token && Array.isArray(token.tokens)) render(parent, token.tokens);
          else
            plain(
              parent,
              "text" in token && typeof token.text === "string" ? token.text : token.raw,
            );
      }
    }
  };
  render(root, markdown.lexer(source));
  return root;
}
