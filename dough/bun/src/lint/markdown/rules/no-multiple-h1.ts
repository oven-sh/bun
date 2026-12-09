"use on demand";
"use among threads";
import { NOTHING, cut } from "../../../../rust/bytes.ts";
import { Ref, caught } from "../../../../rust/core.ts";
import { filled, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch } from "dough";
import { meta } from "../../../ahead.ts";
import { indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, Indices, type Node, ThrownOutOfRange } from "../document.ts";
import { type Context, Listener, kindsOf, walk3 } from "../listen.ts";
import { HtmlHeading, closingHeadingTag, frontMatterHasTitle, frontMatterTitle, stripHtmlComments } from "../util.ts";
import { optionsObject } from "../../options.ts";
import type { Regex } from "../../regex/index.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow multiple H1 headings in the same document */
export class NoMultipleH1 implements Value {
  constructor(readonly title: Pinned<Regex> | null | ThrownVecU8) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return NO_MULTIPLE_H1_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return NO_MULTIPLE_H1_META;
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoMultipleH1 {
    return new NoMultipleH1(
      caught((): Pinned<Regex> | null => frontMatterTitle(NO_MULTIPLE_H1_META, optionsObject(options, 0)), ThrownVecU8),
    );
  }

  static validate(options: Lasting<Json[]>): void {
    "use inline";
    const result = NoMultipleH1.new(options).title;
    if (result instanceof ThrownVecU8) throw result;
  }

  on(listener: usize, node: Node, count: Ref<u32>, cx: Pinned<Context>): true | ThrownOutOfRange {
    if (listener === 0) {
      const value = node.value() ?? NOTHING;
      const title = this.title;
      if (!(title instanceof ThrownVecU8)) {
        const more = bitOf(frontMatterHasTitle(value, title));
        count.value = (count.value + more) >>> 0;
      }
    } else if (listener === 1) {
      const text = stripHtmlComments(node.value() ?? NOTHING);
      // Like upstream, these index into the value, which isn't the source text if the HTML is in a container.
      const indices = pinned(Indices.new(cowDeref_U8s(text), node.startIndex()));
      // `/<h1[^>]*>[\s\S]*?<\/h1\s*>/giu`
      const html = cowDeref_U8s(text);
      const closing: Lasting<([usize, usize] | null)[]> = filled(6, [0, 0]);
      let from: usize = 0;
      const next = (): HtmlHeading | null => {
        for (;;) {
          const x = from;
          if (from > html.length) return null;
          const index = indexOfCharUsize(cut(html, from), ch("<"));
          if (index === null) return null;
          const start = x + index;
          from = start + 1;
          const x2 = cut(html, from);
          if (!(x2.length >= 2 && (x2[0] === ch("h") || x2[0] === ch("H")) && x2[1] >= ch("1") && x2[1] <= ch("6"))) continue;
          const digit = x2[1];
          const rest = cut(x2, 2);
          const x3 = (digit - ch("0")) & 255;
          if (!(x3 >= 1 && x3 <= 1)) continue;
          const x4 = from + 2;
          const restIndexOfCharUsize = indexOfCharUsize(rest, ch(">"));
          if (restIndexOfCharUsize === null) return null;
          const childrenStart = x4 + restIndexOfCharUsize + 1;
          const at = (digit - ch("1")) & 255;
          const item = closing[at];
          if (item !== null && item[0] < childrenStart) {
            const next = closingHeadingTag(html, childrenStart, digit);
            closing[at] = next;
          }
          const closingItem = closing[at];
          if (closingItem !== null) {
            const [childrenEnd, end] = closingItem;
            from = end;
            return new HtmlHeading(start, end, [childrenStart, childrenEnd]);
          }
        }
      };
      for (let found = next(); found !== null; found = next()) {
        count.value = (count.value + 1) >>> 0;
        if (count.value > 1) {
          const locs = cx.locs(indices.at(found.start), indices.at(found.end));
          if (locs instanceof ThrownOutOfRange) return locs;
          cx.report(locs, MULTIPLE_H1, []);
        }
      }
    } else if (node.depth() === 1) {
      count.value = (count.value + 1) >>> 0;
      if (count.value > 1) cx.reportNode(node, MULTIPLE_H1, []);
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoMultipleH1, Pinned<Document>>>): void {
    walk3(this, cx, NoMultipleH1);
  }
}

const MULTIPLE_H1: Message = Message.new("multipleH1", "Unexpected additional H1 heading found.");
const NO_MULTIPLE_H1_META: Pinned<Meta> = meta("no-multiple-h1").recommended();

const NO_MULTIPLE_H1_LISTENERS: Lasting<Listener[]> = [
  Listener.new("yaml, toml, json", kindsOf([Kind.FrontMatter])),
  Listener.new("html", kindsOf([Kind.Html])),
  Listener.new("heading", kindsOf([Kind.Heading])),
];
