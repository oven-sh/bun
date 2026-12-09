"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, startsWithText } from "../../../../rust/bytes.ts";
import { at2, with2 } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, wrapI64 } from "dough";
import { meta } from "../../../ahead.ts";
import { indexOfAny, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { jsWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { OfBuf, OfUsize } from "../../../common/manuals.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, Indices, type Node, ThrownOutOfRange, length } from "../document.ts";
import { type Context, Listener, kindsOf, walk } from "../listen.ts";
import { Tag, stripHtmlComments, tagNameLen } from "../util.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow HTML tags */
export class NoHtml implements Value {
  constructor(
    readonly allowed: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly allowedIgnoreCase: boolean,
  ) {}

  moved(): NoHtml {
    return new NoHtml(this.allowed.moved(), this.allowedIgnoreCase);
  }

  static get LISTENERS(): Lasting<Listener[]> {
    return NO_HTML_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("no-html");
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  normalize(this: Pinned<NoHtml>, name: Bytes): Cow<Bytes, Pinned<Buf>> {
    if (this.allowedIgnoreCase) return toLowerCase(name);
    return { kind: CowKind.Borrowed, value: name };
  }

  static new(options: Lasting<Json[]>): NoHtml {
    const options2 = optionsObject(options, 0);
    const rule = pinned(new NoHtml(HashSet.default2(OfBuf), objectBoolOr(options2, "allowedIgnoreCase", false)));
    const allowed = pinned(objectStrings(options2, "allowed"));
    const all = allowed.all();
    const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const item of all) {
      const normalize = rule.normalize(bytesNear(item));
      const value: Pinned<Buf> = normalize.kind === CowKind.Borrowed ? Buf.of(normalize.value) : normalize.value;
      set.insert(value);
    }
    rule.allowed.become(set);
    return rule.moved();
  }

  on(this: Pinned<NoHtml>, given: usize, node: Node, given2: true, cx: Pinned<Context>): true | ThrownOutOfRange {
    const text = stripHtmlComments(node.text());
    const indices = pinned(Indices.new(cowDeref_U8s(text), node.startIndex()));
    const result = cowDeref_U8s(text);
    const deadEndQuotes = pinned(HashSet.default2<usize, typeof OfUsize>(OfUsize));
    const x = result.length;
    let noQuoteFrom: [usize, usize] = [x, x];
    let plain: [usize, usize] = [0, 0];
    const seen = pinned(new Vec<usize>());
    const closing = (from: usize): usize | null => {
      seen.length = 0;
      let found: usize | null;
      for (;;) {
        if (!(from >= plain[0] && from <= plain[1])) {
          const rest = from <= result.length ? cut(result, from) : NOTHING;
          plain = [from, from + (indexOfAny(rest, letters(">\"'")) ?? rest.length)];
        }
        const at = plain[1];
        if (at < result.length && result[at] === ch(">")) {
          found = at;
          break;
        }
        let quote: u8;
        done: {
          if (at < result.length) {
            const quote2 = result[at];
            if (!deadEndQuotes.has(at)) {
              quote = quote2;
              break done;
            }
          }
          found = null;
          break;
        }
        seen.push(at);
        const at3 = bitOf(quote === ch('"'));
        const end = at + 1 < at2(noQuoteFrom, at3) ? indexOfCharUsize(cut(result, at + 1), quote) : null;
        if (end !== null) {
          from = at + 1 + end + 1;
        } else {
          noQuoteFrom = with2(noQuoteFrom, at3, Math.min(at2(noQuoteFrom, at3), at + 1));
          found = null;
          break;
        }
      }
      if (found === null) deadEndQuotes.extendVec(seen);
      return found;
    };
    let from: usize = 0;
    const next = (): Tag | null => {
      for (;;) {
        const x = from;
        if (from > result.length) return null;
        const index = indexOfCharUsize(cut(result, from), ch("<"));
        if (index === null) return null;
        const start = x + index;
        from = start + 1;
        const name = from + 0;
        const rest = cut(result, name);
        const nameEnd = name + tagNameLen(rest);
        if (nameEnd === name) continue;
        const rest2 = cut(result, nameEnd);
        const blank = jsWhitespaceLen(rest2);
        let end: usize | null;
        if (blank >= 1) {
          end = closing(nameEnd + blank);
        } else if (rest2.length >= 1 && rest2[0] === ch(">")) {
          end = nameEnd;
        } else if (rest2.length >= 1 && rest2[0] === ch("/")) {
          const rest = cut(rest2, 1);
          const blanks = 0;
          end = blanks < rest.length && rest[blanks] === ch(">") ? nameEnd + 1 + blanks : null;
        } else {
          end = null;
        }
        if (end !== null) {
          from = end + 1;
          return new Tag(start, [name, nameEnd], end + 1);
        }
      }
    };
    for (let tag = next(); tag !== null; tag = next()) {
      const name = cut(cowDeref_U8s(text), tag.name[0], tag.name[1]);
      const value = cowDeref_U8s(this.normalize(name));
      if (this.allowed.hasBytes(value)) continue;
      let rest: Bytes | null = cut(cowDeref_U8s(text), tag.start, tag.end);
      const next2 = (): Bytes | null => {
        const text = rest;
        if (text === null) return null;
        const at = indexOfAny(text, letters("\r\n"));
        if (at === null) {
          rest = null;
          return text;
        }
        const len = 1 + bitOf(startsWithText(cut(text, at), "\r\n"));
        rest = cut(text, at + len);
        return cut(text, 0, at);
      };
      let rest2: Bytes | null = cut(cowDeref_U8s(text), tag.start, tag.end);
      const next3 = (): Bytes | null => {
        const text = rest2;
        if (text === null) return null;
        const at = indexOfAny(text, letters("\r\n"));
        if (at === null) {
          rest2 = null;
          return text;
        }
        const len = 1 + bitOf(startsWithText(cut(text, at), "\r\n"));
        rest2 = cut(text, at + len);
        return cut(text, 0, at);
      };
      let found: Bytes | null = null;
      for (let item = next3(); item !== null; item = next3()) {
        found = item;
        break;
      }
      const firstLine = found ?? NOTHING;
      const start = indices.at(tag.start);
      const locs = cx.locs(start, wrapI64(start + length(firstLine)));
      if (locs instanceof ThrownOutOfRange) return locs;
      cx.report(locs, DISALLOWED_ELEMENT, [["name", name]]);
    }
    return true;
  }

  start(this: Pinned<NoHtml>, file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(this: Pinned<NoHtml>, cx: Pinned<Cx<Pinned<NoHtml>, Pinned<Document>>>): void {
    walk(this, cx, NoHtml);
  }
}

const DISALLOWED_ELEMENT: Message = Message.new("disallowedElement", 'HTML element "{{name}}" is not allowed.');

const NO_HTML_LISTENERS: Lasting<Listener[]> = [Listener.new("html", kindsOf([Kind.Html]))];
