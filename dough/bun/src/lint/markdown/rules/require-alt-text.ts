"use on demand";
"use among threads";
import { NOTHING, cut, isText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { at2, with2 } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, wrapI64 } from "dough";
import { meta } from "../../../ahead.ts";
import { indexOfAny, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { isAllJsWhitespace, jsWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { OfUsize } from "../../../common/manuals.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, Indices, type Node, ThrownOutOfRange, length } from "../document.ts";
import { type Context, Listener, kindsOf, walk } from "../listen.ts";
import { Tag, stripHtmlComments } from "../util.ts";
import { Regex } from "../../regex/index.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { toLowerCase } from "../../utils/text.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import type { Json } from "../../../sema/json.ts";

/** Require alternative text for images */
export class RequireAltText implements Value {
  static get LISTENERS(): Lasting<Listener[]> {
    return REQUIRE_ALT_TEXT_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return meta("require-alt-text").recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): RequireAltText {
    return new RequireAltText();
  }

  on(listener: usize, node: Node, given: true, cx: Pinned<Context>): true | ThrownOutOfRange {
    if (listener === 0) {
      if (isAllJsWhitespace(node.alt())) cx.reportNode(node, ALT_TEXT_REQUIRED, []);
      return true;
    }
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
        const x2: usize = 3 <= rest.length && eqIgnoreAsciiCase(cut(rest, 0, 3), letters("img")) ? 3 : 0;
        const nameEnd = name + x2;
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
      const img = cut(cowDeref_U8s(text), tag.start, tag.end);
      const ariaHidden = ARIA_HIDDEN.deref().execAt(img, 0);
      if (ariaHidden !== null && isText(cowDeref_U8s(toLowerCase(ariaHidden.bytes(1))), "true")) continue;
      // `alt=""` marks the image as decorative. An `alt` with only whitespace counts as missing.
      const it = ALT.deref().execAt(img, 0);
      const isMissing = it === null || (it.bytes(1).length !== 0 && isAllJsWhitespace(it.bytes(1)));
      if (isMissing) {
        const start = indices.at(tag.start);
        const locs = cx.locs(start, wrapI64(start + length(img)));
        if (locs instanceof ThrownOutOfRange) return locs;
        cx.report(locs, ALT_TEXT_REQUIRED, []);
      }
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<RequireAltText, Pinned<Document>>>): void {
    walk(this, cx, RequireAltText);
  }
}

const ALT_TEXT_REQUIRED: Message = Message.new("altTextRequired", "Alternative text for image is required.");

const ARIA_HIDDEN: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/\\saria-hidden(?:\\s*=\\s*['\"]([^'\"]*)['\"])?/iu")));

const ALT: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/\\salt(?:\\s*=\\s*['\"]([^'\"]*)['\"])?/iu")));

const REQUIRE_ALT_TEXT_LISTENERS: Lasting<Listener[]> = [
  Listener.new("image, imageReference", kindsOf([Kind.Image, Kind.ImageReference])),
  Listener.new("html", kindsOf([Kind.Html])),
];
