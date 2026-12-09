"use on demand";
"use among threads";
import { Buf, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText, startsWithText } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { at2, with2 } from "../../../../rust/lists.ts";
import { Vec, filled, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { meta } from "../../../ahead.ts";
import { containsChar, indexOf, indexOfAny, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import {
  jsWhitespaceLen,
  jsWhitespaceLenBack,
  trimJsWhitespaceEnd,
  trimJsWhitespaceStart,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { OfBuf, OfUsize } from "../../../common/manuals.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { Kind } from "../../../format/markdown/ast.ts";
import type { Cx } from "../../context.ts";
import { Document, type Node, type ThrownOutOfRange } from "../document.ts";
import { type Context, KINDS_ALL, Listener, Within, kindsOf, walk2 } from "../listen.ts";
import { Slugger } from "../slugger.ts";
import { HtmlHeading, Tag, closingHeadingTag, patternOption, stripHtmlComments, tagNameLen } from "../util.ts";
import { objectBoolOr, objectStr, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { decodeUri, toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow link fragments that do not reference valid headings */
export class NoMissingLinkFragments implements Value {
  constructor(
    readonly ignoreCase: boolean,
    readonly allowPattern: Pinned<Regex> | null | ThrownVecU8,
  ) {}

  static get LISTENERS(): Lasting<Listener[]> {
    return NO_MISSING_LINK_FRAGMENTS_LISTENERS;
  }

  static get META(): Pinned<Meta> {
    return NO_MISSING_LINK_FRAGMENTS_META;
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): NoMissingLinkFragments {
    const options2 = optionsObject(options, 0);
    const allowPattern = objectStr(options2, "allowPattern") ?? "";
    const ignoreCase = objectBoolOr(options2, "ignoreCase", true);
    return new NoMissingLinkFragments(
      ignoreCase,
      caught((): Pinned<Regex> | null => patternOption(NO_MISSING_LINK_FRAGMENTS_META, allowPattern, "u"), ThrownVecU8),
    );
  }

  static validate(options: Lasting<Json[]>): void {
    "use inline";
    const result = NoMissingLinkFragments.new(options).allowPattern;
    if (result instanceof ThrownVecU8) throw result;
  }

  on(listener: usize, node: Node, state: Pinned<Seen>, cx: Pinned<Context>): true | ThrownOutOfRange {
    switch (listener) {
      case 0:
        state.headingText.length = 0;
        break;
      case 1:
        if (node.kind() !== Kind.Html) {
          const value = node.value() ?? NOTHING;
          state.headingText.add(value);
        }
        break;
      case 2: {
        const text = state.headingText.bytes();
        const slug = pinned(state.slugger.slug(customHeadingId(text) ?? text));
        state.fragmentIds.insert(slug);
        break;
      }
      case 3: {
        const html = stripHtmlComments(node.value() ?? NOTHING);
        const result = cowDeref_U8s(html);
        let from: usize = 0;
        const next = (): Bytes | null => {
          for (;;) {
            const x = from;
            if (from > result.length) return null;
            const index = indexOfCharUsize(cut(result, from), ch("<"));
            if (index === null) return null;
            const start = x + index;
            const rest = cut(result, start);
            const tag = cut(rest, 0, indexOfCharUsize(rest, ch(">")) ?? rest.length);
            from = start + tag.length + 1;
            if (containsChar(tag, ch("="))) {
              const found = HTML_ID_NAME.deref().execAt(tag, 0);
              if (found !== null) return found.bytes(1);
            }
          }
        };
        for (let id = next(); id !== null; id = next()) {
          const slug = pinned(state.slugger.slug(id));
          state.fragmentIds.insert(slug);
        }
        const bytes = cowDeref_U8s(html);
        const closing: Lasting<([usize, usize] | null)[]> = filled(6, [0, 0]);
        let from2: usize = 0;
        const next2 = (): HtmlHeading | null => {
          for (;;) {
            const x = from2;
            if (from2 > bytes.length) return null;
            const index = indexOfCharUsize(cut(bytes, from2), ch("<"));
            if (index === null) return null;
            const start = x + index;
            from2 = start + 1;
            const x2 = cut(bytes, from2);
            if (!(x2.length >= 2 && (x2[0] === ch("h") || x2[0] === ch("H")) && x2[1] >= ch("1") && x2[1] <= ch("6"))) continue;
            const digit = x2[1];
            const rest = cut(x2, 2);
            const x3 = (digit - ch("0")) & 255;
            if (!(x3 >= 1 && x3 <= 6)) continue;
            const x4 = from2 + 2;
            const restIndexOfCharUsize = indexOfCharUsize(rest, ch(">"));
            if (restIndexOfCharUsize === null) return null;
            const childrenStart = x4 + restIndexOfCharUsize + 1;
            const at = (digit - ch("1")) & 255;
            const item = closing[at];
            if (item !== null && item[0] < childrenStart) {
              const next = closingHeadingTag(bytes, childrenStart, digit);
              closing[at] = next;
            }
            const closingItem = closing[at];
            if (closingItem !== null) {
              const [childrenEnd, end] = closingItem;
              from2 = end;
              return new HtmlHeading(start, end, [childrenStart, childrenEnd]);
            }
          }
        };
        for (let found = next2(); found !== null; found = next2()) {
          const children = cut(cowDeref_U8s(html), found.children[0], found.children[1]);
          const text = pinned(new Buf());
          let from2: usize = 0;
          const deadEndQuotes = pinned(HashSet.default2<usize, typeof OfUsize>(OfUsize));
          const x = children.length;
          let noQuoteFrom: [usize, usize] = [x, x];
          let plain: [usize, usize] = [0, 0];
          const seen = pinned(new Vec<usize>());
          const closing = (from2: usize): usize | null => {
            seen.length = 0;
            let found: usize | null;
            for (;;) {
              if (!(from2 >= plain[0] && from2 <= plain[1])) {
                const rest = from2 <= children.length ? cut(children, from2) : NOTHING;
                plain = [from2, from2 + (indexOfAny(rest, letters(">\"'")) ?? rest.length)];
              }
              const at = plain[1];
              if (at < children.length && children[at] === ch(">")) {
                found = at;
                break;
              }
              let quote: u8;
              done: {
                if (at < children.length) {
                  const childrenQuote = children[at];
                  if (!deadEndQuotes.has(at)) {
                    quote = childrenQuote;
                    break done;
                  }
                }
                found = null;
                break;
              }
              seen.push(at);
              const at3 = bitOf(quote === ch('"'));
              const end = at + 1 < at2(noQuoteFrom, at3) ? indexOfCharUsize(cut(children, at + 1), quote) : null;
              if (end !== null) {
                from2 = at + 1 + end + 1;
              } else {
                noQuoteFrom = with2(noQuoteFrom, at3, Math.min(at2(noQuoteFrom, at3), at + 1));
                found = null;
                break;
              }
            }
            if (found === null) deadEndQuotes.extendVec(seen);
            return found;
          };
          let from3: usize = 0;
          const next = (): Tag | null => {
            for (;;) {
              const x = from3;
              if (from3 > children.length) return null;
              const index = indexOfCharUsize(cut(children, from3), ch("<"));
              if (index === null) return null;
              const start = x + index;
              from3 = start + 1;
              const at = from3;
              const isClosing = at < children.length && children[at] === ch("/");
              const name = from3 + bitOf(isClosing);
              const rest = cut(children, name);
              const nameEnd = name + tagNameLen(rest);
              if (nameEnd === name) continue;
              const rest2 = cut(children, nameEnd);
              const blank = jsWhitespaceLen(rest2);
              let end: usize | null;
              if (blank >= 1) {
                end = closing(nameEnd + blank);
              } else if (rest2.length >= 1 && rest2[0] === ch(">")) {
                end = nameEnd;
              } else if (rest2.length >= 1 && rest2[0] === ch("/")) {
                const rest = cut(rest2, 1);
                const blanks = rest.length - trimJsWhitespaceStart(rest).length;
                end = blanks < rest.length && rest[blanks] === ch(">") ? nameEnd + 1 + blanks : null;
              } else {
                end = null;
              }
              if (end !== null) {
                from3 = end + 1;
                return new Tag(start, [name, nameEnd], end + 1);
              }
            }
          };
          for (let tag = next(); tag !== null; tag = next()) {
            text.add(cut(children, from2, tag.start));
            from2 = tag.end;
          }
          text.add(cut(children, from2));
          const slug = pinned(state.slugger.slug(text.bytes()));
          state.fragmentIds.insert(slug);
        }
        break;
      }
      case 4:
        if (node.url().length > 1 && startsWithText(node.url(), "#")) state.relevantNodes.push(node);
        break;
      default:
        for (const node of state.relevantNodes.all()) {
          const fragment = cut(node.url(), 1);
          const char = containsChar(fragment, ch("%"));
          let decoded: Cow<Bytes, Pinned<Buf>>;
          if (char) {
            const uri = decodeUri(fragment, NOTHING);
            decoded = uri !== null ? { kind: CowKind.Owned, value: uri } : { kind: CowKind.Borrowed, value: fragment };
          } else {
            decoded = { kind: CowKind.Borrowed, value: fragment };
          }
          const allowed = this.allowPattern;
          if (
            (!(allowed instanceof ThrownVecU8) && allowed !== null && allowed.test(cowDeref_U8s(decoded))) ||
            (startsWithText(cowDeref_U8s(decoded), "L") && GITHUB_LINE_REFERENCE.deref().test(cowDeref_U8s(decoded)))
          )
            continue;
          const normalized: Cow<Bytes, Pinned<Buf>> = this.ignoreCase
            ? toLowerCase(cowDeref_U8s(decoded))
            : { kind: CowKind.Borrowed, value: cowDeref_U8s(decoded) };
          if (!isText(cowDeref_U8s(normalized), "top")) {
            const result: Bytes = cowDeref_U8s(normalized);
            if (!state.fragmentIds.hasBytes(result)) cx.reportNode(node, INVALID_FRAGMENT, [["fragment", fragment]]);
          }
        }
    }
    return true;
  }

  start(file: File): Pinned<Document> | null {
    return Document.of(file);
  }

  finish(cx: Pinned<Cx<NoMissingLinkFragments, Pinned<Document>>>): void {
    "use inline";
    walk2(this, cx, NoMissingLinkFragments, Seen.default);
  }
}

const INVALID_FRAGMENT: Message = Message.new(
  "invalidFragment",
  "Link fragment '#{{fragment}}' does not reference a heading or anchor in this document.",
);

const GITHUB_LINE_REFERENCE: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/^L\\d+(?:C\\d+)?(?:-L\\d+(?:C\\d+)?)?$/u")));

/** Upstream's regex starts with `(?<!<)` instead of `^` and has the `g` flag. See `html_ids`. */
const HTML_ID_NAME: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/^<[^>]+\\s(?:id|name)\\s*=\\s*[\"']?(?<id>[^\"'\\s>]+)[\"']?/iu")));

/** The `id` group of the match of `/\{#(?<id>[^}\s]+)\}\s*$/u` in `text`. */
function customHeadingId(text: Bytes): Bytes | null {
  const before = stripSuffix(trimJsWhitespaceEnd(text), "}");
  if (before === null) return null;
  // Walk back over the characters that an id can contain.
  let start: usize = before.length;
  while (start > 0 && before[start - 1] !== ch("}")) {
    if (jsWhitespaceLenBack(cut(before, 0, start)) === 0) start--;
    else break;
  }
  const run = cut(before, start);
  const index = indexOf(run, letters("{#"));
  if (index === null) return null;
  const id = cut(run, index + 2);
  return id.length !== 0 ? id : null;
}

class Seen implements Value {
  constructor(
    /** Doesn't include `top`, which is always valid. */
    readonly fragmentIds: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    readonly slugger: Inline<Pinned<Slugger>>,
    readonly relevantNodes: Inline<Pinned<Vec<Node>>>,
    readonly headingText: Inline<Pinned<Buf>>,
  ) {}

  static default(): Pinned<Seen> {
    return Seen.default2();
  }

  static default2(): Seen {
    "use inline";
    return new Seen(
      /* fragmentIds */ HashSet.default2(OfBuf),
      Slugger.default(),
      /* relevantNodes */ new Vec<Node>(),
      /* headingText */ new Buf(),
    );
  }
}

const NO_MISSING_LINK_FRAGMENTS_META: Pinned<Meta> = meta("no-missing-link-fragments").recommended();

const NO_MISSING_LINK_FRAGMENTS_LISTENERS: Lasting<Listener[]> = [
  Listener.new("heading", kindsOf([Kind.Heading])),
  Listener.new("heading *:not(html)", KINDS_ALL).within2(Within.Heading),
  Listener.new("heading:exit", kindsOf([Kind.Heading])),
  Listener.new("html", kindsOf([Kind.Html])),
  Listener.new("definition, link", kindsOf([Kind.Definition, Kind.Link])),
  Listener.new("root:exit", kindsOf([Kind.Root])),
];
