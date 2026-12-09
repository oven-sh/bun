"use on demand";
"use among threads";
import {
  Buf,
  charIn,
  concat,
  stripPrefix,
  stripPrefixBytes,
  stripSuffix,
  trimAscii,
  trimAsciiEnd,
  trimAsciiStart,
} from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiAlphanumeric, isSame, isText, lower } from "../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase, isAsciiCode } from "../../../rust/formatting.ts";
import { at2, at4, lastPositionFrom, positionFrom, with4 } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, mappedList, partitionPoint, pinned, reversePart, roomy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters, subarray } from "dough";
import {
  containsChar,
  immutableCountChar,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOfAny,
  indexOfCharUsize,
  isRegexpWordByte,
  split,
} from "../../bun-core/string/immutable.ts";
import {
  jsWhitespaceLen,
  trimJsWhitespace,
  trimJsWhitespaceEnd,
  trimJsWhitespaceStart,
} from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { reverseU32AndUsizeCmpOrd2, u32Cmp } from "../../common/answers.ts";
import { OfU32 } from "../../common/manuals.ts";
import { inferParserByTypeAttribute } from "../html/embed.ts";
import { slice } from "../html/preprocess.ts";
import { AttributePosition, type FormatOptions, HtmlWhitespaceSensitivity, type SvelteOptions, SveltePart } from "../options.ts";
import type { Stack } from "../stack.ts";
import {
  type AstValue,
  type Comment,
  DirectiveKindTag,
  type Element,
  ElementKind,
  type Expression,
  ExpressionKind,
  type Pattern,
  Span,
  type SvelteAstKind,
  SvelteAstKindKind,
  type Tree,
  ValueKind,
  cloneKind,
  valueParts,
} from "./ast.ts";
import {
  Brace,
  type Code,
  CodeKind,
  DOC_EMPTY,
  type Doc,
  DocKind,
  Js,
  JsKind,
  Parser,
  cloneDoc,
  dedent,
  docIsEmpty,
  docIsFragmentWhitespace,
  docIsLine,
  docText,
  group,
  indent,
  owned,
  trimLeft,
  trimRight,
} from "./doc.ts";
import { RESERVED_WORDS, closingTagOmitted } from "./parser.ts";
import { BOM, hasNewline, hasNewlineBackwards, isPreviousLineEmpty, skipNewline, skipSpaces } from "../text.ts";
import { isIdentifierName } from "../../lint/utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";

const SELF_CLOSING_TAGS: Lasting<Bytes[]> = [
  letters("area"),
  letters("base"),
  letters("br"),
  letters("col"),
  letters("embed"),
  letters("hr"),
  letters("img"),
  letters("input"),
  letters("link"),
  letters("meta"),
  letters("param"),
  letters("source"),
  letters("track"),
  letters("wbr"),
];

/**
 * `type` values that mark a script as code, beyond those that `inferParserByTypeAttribute` knows: the other
 * names for JavaScript and TypeScript, and Partytown's type, which runs the script in a worker.
 */
const SCRIPT_CODE_TYPES: Lasting<Bytes[]> = [
  letters("application/ecmascript"),
  letters("application/typescript"),
  letters("application/x-ecmascript"),
  letters("application/x-javascript"),
  letters("javascript"),
  letters("js"),
  letters("jsx"),
  letters("text/ecmascript"),
  letters("text/javascript1.0"),
  letters("text/javascript1.1"),
  letters("text/javascript1.2"),
  letters("text/javascript1.3"),
  letters("text/javascript1.4"),
  letters("text/javascript1.5"),
  letters("text/jscript"),
  letters("text/livescript"),
  letters("text/partytown"),
  letters("text/ts"),
  letters("text/typescript"),
  letters("text/x-ecmascript"),
  letters("text/x-javascript"),
  letters("ts"),
  letters("typescript"),
];

const BLOCK_ELEMENTS: Lasting<Bytes[]> = [
  letters("address"),
  letters("article"),
  letters("aside"),
  letters("blockquote"),
  letters("details"),
  letters("dialog"),
  letters("dd"),
  letters("div"),
  letters("dl"),
  letters("dt"),
  letters("fieldset"),
  letters("figcaption"),
  letters("figure"),
  letters("footer"),
  letters("form"),
  letters("h1"),
  letters("h2"),
  letters("h3"),
  letters("h4"),
  letters("h5"),
  letters("h6"),
  letters("header"),
  letters("hgroup"),
  letters("hr"),
  letters("li"),
  letters("main"),
  letters("nav"),
  letters("ol"),
  letters("p"),
  letters("pre"),
  letters("section"),
  letters("table"),
  letters("ul"),
];

export function isBlockElementName(name: Bytes): boolean {
  return BLOCK_ELEMENTS.some(other => isSame(other, name));
}

/** `[\t\n\f\r ]` */
function isCollapsible(byte: u8): boolean {
  "use inline";
  switch (byte) {
    case 9:
    case 10:
    case 12:
    case 13:
    case 32:
      return true;
    default:
      return false;
  }
}

/** `isOnlyHtmlCollapseWhitespace` */
function isOnlyCollapsible(text: Bytes): boolean {
  "use inline";
  return text.every(x => isCollapsible(x));
}

/** `startsWithLinebreak` */
function startsWithLinebreak(text: Bytes, lines: usize): boolean {
  for (let i = 0; i < lines; i++) {
    let count = 0;
    for (const item of text) {
      if (!(item === 9 || item === 12 || item === 13 || item === 32)) break;
      count++;
    }
    if (count <= text.length && text.length - count >= 1 && text[count] === 10) {
      const rest = cut(text, count + 1);
      text = rest;
    } else {
      return false;
    }
  }
  return true;
}

/** `endsWithLinebreak` */
function endsWithLinebreak(text: Bytes, lines: usize): boolean {
  for (let i = 0; i < lines; i++) {
    const x = text.length;
    let count = 0;
    for (let i2 = text.length - 1; i2 >= 0; i2--) {
      const it = text[i2];
      if (!(it === 9 || it === 12 || it === 13 || it === 32)) break;
      count++;
    }
    const x2 = cut(text, 0, x - count);
    if (x2.length >= 1 && x2[x2.length - 1] === 10) {
      const rest = cut(x2, 0, x2.length - 1);
      text = rest;
    } else {
      return false;
    }
  }
  return true;
}

function startsWithWhiteSpace(text: Bytes): boolean {
  "use inline";
  return text.length > 0 && isCollapsible(text[0]);
}

function endsWithWhiteSpace(text: Bytes): boolean {
  "use inline";
  return text.length > 0 && isCollapsible(text[text.length - 1]);
}

/** `printWhitespace` */
function printWhitespace(text: Bytes): Doc {
  // `/\n\r?[\t\n\f\r ]*\n\r?/`
  const first = indexOfCharUsize(text, 10);
  let hasTwo: boolean;
  if (first !== null) {
    const rest = cut(text, first + 1);
    let count = 0;
    for (const item of rest) {
      if (!isCollapsible(item)) break;
      count++;
    }
    hasTwo = containsChar(cut(rest, 0, count), 10);
  } else {
    hasTwo = false;
  }
  if (hasTwo) return { kind: DocKind.List, value: pinned(vecOf([{ kind: DocKind.Hardline }, { kind: DocKind.Hardline }])) };
  if (!hasTwo && first !== null) return { kind: DocKind.Hardline };
  if (!hasTwo && first === null && text.length !== 0) return { kind: DocKind.Line };
  return DOC_EMPTY();
}

/** `text.split("\n")`, joined with `literalline`. */
function verbatimLines(text: Cow<Bytes, Pinned<Buf>>): Doc {
  const parts = pinned(new Vec<Doc>());
  let start: usize = 0;
  for (;;) {
    const index = indexOfCharUsize(cut(cowDeref_U8s(text), start), 10);
    const end: usize | null = index !== null ? start + index : null;
    parts.push({ kind: DocKind.Text, value: slice(text, start, end ?? cowDeref_U8s(text).length) });
    if (end !== null) start = end + 1;
    else return { kind: DocKind.List, value: parts };
    parts.push({ kind: DocKind.Literalline });
  }
}

/** `replaceEndOfLineWith(text, literalline)` */
function replaceEndOfLine(text: Cow<Bytes, Pinned<Buf>>): Doc {
  const parts = pinned(new Vec<Doc>());
  let start: usize = 0;
  for (;;) {
    const index = indexOfCharUsize(cut(cowDeref_U8s(text), start), 10);
    const end: usize | null = index !== null ? start + index : null;
    const lineEnd = end ?? cowDeref_U8s(text).length;
    const withoutReturn = lineEnd - bitOf(endsWithText(cut(cowDeref_U8s(text), start, lineEnd), "\r"));
    if (start > 0) parts.push({ kind: DocKind.Literalline });
    parts.push({ kind: DocKind.Text, value: slice(text, start, withoutReturn) });
    if (end !== null) start = end + 1;
    else return { kind: DocKind.List, value: parts };
  }
}

/** `splitTextToDocs` */
function splitTextToDocs(text: Cow<Bytes, Pinned<Buf>>): Vec<Doc> {
  const docs = pinned(new Vec<Doc>());
  let at: usize = 0;
  while (at < cowDeref_U8s(text).length) {
    const start = at;
    if (isCollapsible(cowDeref_U8s(text)[at])) {
      while (at < cowDeref_U8s(text).length && isCollapsible(cowDeref_U8s(text)[at])) at++;
      docs.push({ kind: DocKind.Line });
    } else {
      while (at < cowDeref_U8s(text).length && !isCollapsible(cowDeref_U8s(text)[at])) at++;
      docs.push({ kind: DocKind.Text, value: slice(text, start, at) });
    }
  }
  if (startsWithLinebreak(cowDeref_U8s(text), 1) && docs.length > 0) docs.room[0] = { kind: DocKind.Hardline } as Doc;
  if (startsWithLinebreak(cowDeref_U8s(text), 2)) docs.insert(0, { kind: DocKind.Hardline });
  if (endsWithLinebreak(cowDeref_U8s(text), 1)) {
    const last = docs.length - 1;
    if (docs.length > 0) docs.room[last] = { kind: DocKind.Hardline } as Doc;
  }
  if (endsWithLinebreak(cowDeref_U8s(text), 2)) docs.push({ kind: DocKind.Hardline });
  return docs.moved();
}

/**
 * Prints a text node under `<!-- prettier-ignore -->`. The plugin prints the component's source from the node's
 * start to its end. That includes the whitespace at both ends, which is also printed around it, so it grows with
 * every run. It also includes any `<style>` in that range, which has already been printed elsewhere.
 */
function printTextVerbatim(raw: Cow<Bytes, Pinned<Buf>>): Doc {
  const start = cowDeref_U8s(raw).length - trimAsciiStart(cowDeref_U8s(raw)).length;
  const end = Math.max(trimAsciiEnd(cowDeref_U8s(raw)).length, start);
  // Whitespace at the ends is printed as for any other text.
  const all = cowDeref_U8s(raw);
  const ends = pinned(concat(cut(cowDeref_U8s(raw), 0, start), letters("a"), cut(all, end)));
  const docs = pinned(splitTextToDocs({ kind: CowKind.Owned, value: ends }));
  const docs2 = docs.all();
  for (let i = 0; i < docs2.length; i++) {
    if (docs2[i].kind === DocKind.Text) {
      const next = verbatimLines(slice(raw, start, end));
      docs2[i] = next;
    }
  }
  return { kind: DocKind.Fill, value: docs };
}

/**
 * Normalizes the text of a `class`: spaces and tabs after a word collapse into one space, and those at the end of a
 * line are removed.
 */
function withCollapsedSpaces(raw: Bytes, isLast: boolean): Buf {
  const out = pinned(new Buf(raw.length));
  let from: usize = 0;
  while (from < raw.length) {
    const byte = raw[from];
    out.push(byte);
    from++;
    // `([^ \t\n])(([ \t]+$)|([ \t]+(\r?\n))|[ \t]+)`
    if (byte === 32 || byte === 9 || byte === 10) continue;
    let count = 0;
    for (let i = from; i < raw.length; i++) {
      const byte = raw[i];
      if (!(byte === 32 || byte === 9)) break;
      count++;
    }
    if (count === 0) continue;
    const x = cut(raw, from + count);
    if (x.length === 0) out.add(cut(raw, from));
    else if (x.length >= 1 && x[0] === 10) out.push(10);
    else if (x.length >= 2 && x[0] === 13 && x[1] === 10) out.addShort(0xa0dn, 2);
    else out.push(ch(" "));
    const x2 = cut(raw, from + count);
    from += count + (x2.length >= 1 && x2[0] === 10 ? 1 : x2.length >= 2 && x2[0] === 13 && x2[1] === 10 ? 2 : 0);
  }
  // `/([^ \t\n])[ \t]+$/`
  const x = out.length;
  let count = 0;
  for (let i = out.length - 1; i >= 0; i--) {
    const byte = out.room[i];
    if (!(byte === 32 || byte === 9)) break;
    count++;
  }
  const trimmedLen = x - count;
  if (trimmedLen < out.length && trimmedLen > 0 && out.room[trimmedLen - 1] !== 10) {
    out.truncate(trimmedLen);
    if (!isLast) out.push(ch(" "));
  }
  return out.moved();
}

/** `preformattedBody` */
export function preformattedBody(content: Bytes): Doc {
  if (content.length === 0) return DOC_EMPTY();
  let body = content;
  // `/^[\t\f\r ]*\n/`, `/\n[\t\f\r ]*$/`
  if (startsWithLinebreak(body, 1)) {
    const index = indexOfCharUsize(body, 10);
    body = cut(body, index !== null ? index + 1 : 0);
  }
  if (endsWithLinebreak(body, 1)) body = cut(body, 0, immutableLastIndexOfChar(body, 10) ?? body.length);
  // The writer would mistake a line break at the end of a string for one of its own.
  const x = body.length;
  let count = 0;
  for (let i = body.length - 1; i >= 0; i--) {
    if (body[i] !== 10) break;
    count++;
  }
  const without = x - count;
  const parts = pinned(vecOf<Doc>([{ kind: DocKind.Literalline }, docText(cut(body, 0, without))]));
  for (let i = without; i < body.length; i++) parts.push({ kind: DocKind.Literalline });
  parts.push({ kind: DocKind.Hardline });
  return { kind: DocKind.List, value: parts };
}

/** The kind of node that a value belongs to. */
const enum Owner {
  Attribute,
  /** A `RegularElement`'s `class` attribute. */
  ElementClass,
  StyleDirective,
}

/** A node's parent in the tree. */
class Parent implements Value {
  constructor(
    /** The fragment that contains it. */
    readonly fragment: u32,
    /** The element that owns the fragment. */
    readonly element: u32 | null,
  ) {}
}

export class Printer implements Value {
  constructor(
    readonly tree: Inline<Pinned<Tree>>,
    /** `options.originalText` */
    readonly text: Bytes,
    readonly options: Pinned<FormatOptions>,
    readonly svelte: SvelteOptions,
    /** Prints a pattern. This is `expandNode` without the type annotation. */
    readonly expand: (a: Bytes) => Pinned<Buf>,
    public ignoreNext: boolean,
    public ignoreRange: boolean,
    /** Number of enclosing nodes that make `isPreTagContent` true. */
    public preDepth: u32,
    /** The same for `isInsideQuotedAttribute`. */
    public quotedDepth: u32,
    readonly stack: Pinned<Stack>,
    /** `comments` of the module, the instance and the style sheet. */
    readonly comments: Inline<Lasting<Pinned<Vec<[u32, boolean]>>[]>, 3>,
    /** Each attribute's `comments`, split into leading and trailing. */
    readonly attributeComments: Inline<Pinned<HashMap<u32, [Pinned<Vec<Comment>>, Pinned<Vec<Comment>>], typeof OfU32>>>,
    /** The comments in the start tags of elements without attributes. */
    readonly elementComments: Inline<Pinned<HashMap<u32, Pinned<Vec<Comment>>, typeof OfU32>>>,
    /** Elements whose start tag ends with a comment that runs to the end of the line or is printed there. */
    readonly endsTagWithLineComment: Inline<Pinned<HashSet<u32, typeof OfU32>>>,
  ) {}

  static new(
    tree: Pinned<Tree>,
    text: Bytes,
    given: [Pinned<FormatOptions>, SvelteOptions],
    expand: (a: Bytes) => Pinned<Buf>,
    stack: Pinned<Stack>,
  ): Printer {
    const [options, svelte] = given;
    const pair: [Pinned<Vec<[u32, boolean]>>, Pinned<Vec<[u32, boolean]>>, Pinned<Vec<[u32, boolean]>>] = [
      pinned(new Vec<[u32, boolean]>()),
      pinned(new Vec<[u32, boolean]>()),
      pinned(new Vec<[u32, boolean]>()),
    ];
    return new Printer(
      tree.moved(),
      text,
      options,
      svelte,
      expand,
      /* ignoreNext */ false,
      /* ignoreRange */ false,
      /* preDepth */ 0,
      /* quotedDepth */ 0,
      stack,
      /* comments */ [pair[0], pair[1], pair[2]],
      /* attributeComments */ HashMap.default2(OfU32),
      /* elementComments */ HashMap.default2(OfU32),
      /* endsTagWithLineComment */ HashSet.default2(OfU32),
    );
  }

  bracketSameLine(this: Pinned<Printer>): boolean {
    return this.options.bracketSameLine;
  }

  /** `getUnencodedText` for a `Text`. */
  raw(this: Pinned<Printer>, id: u32): Cow<Bytes, Pinned<Buf>> | null {
    "use inline";
    const kind = this.tree.nodes.room[id].kind;
    if (kind.kind === SvelteAstKindKind.Text) return kind.raw;
    return null;
  }

  element(this: Pinned<Printer>, id: u32): Pinned<Element> | null {
    "use inline";
    const kind = this.tree.nodes.room[id].kind;
    if (kind.kind === SvelteAstKindKind.Element) return kind.value;
    return null;
  }

  isEmptyText(this: Pinned<Printer>, id: u32): boolean {
    const cow = this.raw(id);
    return cow !== null && isOnlyCollapsible(cowDeref_U8s(cow));
  }

  /** True if `id` is a comment whose trimmed text is `directive`. */
  isDirective(this: Pinned<Printer>, id: u32, directive: Bytes): boolean {
    const kind = this.tree.nodes.room[id].kind;
    if (kind.kind === SvelteAstKindKind.Comment) {
      if (isSame(trimJsWhitespace(kind.data), directive)) return true;
    }
    return false;
  }

  isIgnoreDirective(this: Pinned<Printer>, id: u32): boolean {
    return this.isDirective(id, letters("prettier-ignore"));
  }

  isIgnoreStartDirective(this: Pinned<Printer>, id: u32): boolean {
    return this.isDirective(id, letters("prettier-ignore-start"));
  }

  isIgnoreEndDirective(this: Pinned<Printer>, id: u32): boolean {
    return this.isDirective(id, letters("prettier-ignore-end"));
  }

  /** True for a comment other than `prettier-ignore-start` and `prettier-ignore-end`. */
  isPlainComment(this: Pinned<Printer>, id: u32): boolean {
    "use inline";
    return (
      this.tree.nodes.room[id].kind.kind === SvelteAstKindKind.Comment && !this.isIgnoreStartDirective(id) && !this.isIgnoreEndDirective(id)
    );
  }

  textStartsWithLinebreak(this: Pinned<Printer>, id: u32, lines: usize): boolean {
    const cow = this.raw(id);
    return cow !== null && startsWithLinebreak(cowDeref_U8s(cow), lines);
  }

  textEndsWithLinebreak(this: Pinned<Printer>, id: u32, lines: usize): boolean {
    const cow = this.raw(id);
    return cow !== null && endsWithLinebreak(cowDeref_U8s(cow), lines);
  }

  textStartsWithWhiteSpace(this: Pinned<Printer>, id: u32): boolean {
    const cow = this.raw(id);
    return cow !== null && startsWithWhiteSpace(cowDeref_U8s(cow));
  }

  textEndsWithWhiteSpace(this: Pinned<Printer>, id: u32): boolean {
    const cow = this.raw(id);
    return cow !== null && endsWithWhiteSpace(cowDeref_U8s(cow));
  }

  trimTextLeft(this: Pinned<Printer>, id: u32): void {
    const kind = this.tree.nodes.room[id].kind;
    if (kind.kind === SvelteAstKindKind.Text) {
      let raw = kind.raw;
      const all = cowDeref_U8s(raw);
      let start = 0;
      for (const item of all) {
        if (!isCollapsible(item)) break;
        start++;
      }
      raw = slice(raw, start, cowDeref_U8s(raw).length);
      this.tree.nodes.room[id].kind = { kind: SvelteAstKindKind.Text, raw } as SvelteAstKind;
    }
  }

  trimTextRight(this: Pinned<Printer>, id: u32): void {
    const kind = this.tree.nodes.room[id].kind;
    if (kind.kind === SvelteAstKindKind.Text) {
      let raw = kind.raw;
      const all = cowDeref_U8s(raw);
      let count = 0;
      for (let i = all.length - 1; i >= 0; i--) {
        if (!isCollapsible(all[i])) break;
        count++;
      }
      raw = slice(raw, 0, cowDeref_U8s(raw).length - count);
      this.tree.nodes.room[id].kind = { kind: SvelteAstKindKind.Text, raw } as SvelteAstKind;
    }
  }

  /** `trimChildren` */
  trimChildren(this: Pinned<Printer>, fragment: u32): void {
    const children = pinned(vecCopied(this.tree.withFragment(fragment)));
    if (children.length < 1) return;
    const last = children.length - 1;
    const all = children.all();
    const firstNonEmpty = positionFrom(0, all.length, i => !this.isEmptyText(all[i]));
    const childrenAll = children.all();
    const lastNonEmpty = lastPositionFrom(0, childrenAll.length, i => !this.isEmptyText(childrenAll[i]));
    const to = (firstNonEmpty ?? last) + 1;
    for (let i = 0; i < to; i++) {
      const child = children.room[i];
      this.trimTextLeft(child);
    }
    const from = lastNonEmpty ?? 0;
    for (let i = from; i < children.length; i++) {
      const child = children.room[i];
      this.trimTextRight(child);
    }
  }

  isBlockElement(this: Pinned<Printer>, id: u32): boolean {
    const element = this.element(id);
    if (element === null) return false;
    let holds = element.kind === ElementKind.RegularElement;
    if (holds) {
      switch (this.options.htmlWhitespaceSensitivity) {
        case HtmlWhitespaceSensitivity.Strict:
          holds = false;
          break;
        case HtmlWhitespaceSensitivity.Ignore:
          holds = true;
          break;
        default:
          holds = isBlockElementName(element.name);
          break;
      }
    }
    return holds;
  }

  /** `isInlineElement`, with `isPreTagContent` taken from the printer's current position. */
  isInlineElement(this: Pinned<Printer>, id: u32): boolean {
    const element = this.element(id);
    return element !== null && element.kind === ElementKind.RegularElement && !this.isBlockElement(id) && this.preDepth === 0;
  }

  /** `getAttributeTextValue` */
  attributeTextValue(this: Pinned<Printer>, attributes: Lasting<u32[]>, name: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    let found: AstValue | null = null;
    for (const attribute of attributes) {
      const kind = this.tree.nodes.room[attribute].kind;
      let value: AstValue | null;
      switch (kind.kind) {
        case SvelteAstKindKind.Attribute: {
          const { name: its, value: value2 } = kind;
          if (isSame(its, name)) {
            value = value2;
            break;
          }
          value = null;
          break;
        }
        case SvelteAstKindKind.Directive: {
          const its = kind.name;
          if (isSame(its, name)) {
            value = { kind: ValueKind.True };
            break;
          }
          value = null;
          break;
        }
        case SvelteAstKindKind.StyleDirective: {
          const its = kind.name;
          if (isSame(its, name)) {
            value = { kind: ValueKind.True };
            break;
          }
          value = null;
          break;
        }
        default:
          value = null;
      }
      if (value !== null) {
        found = value;
        break;
      }
    }
    if (found === null) return null;
    if (found.kind === ValueKind.True || found.kind === ValueKind.Tag) return null;
    const parts = found.value;
    const all = parts.all();
    let cow: Cow<Bytes, Pinned<Buf>> | null = null;
    for (const item of all) {
      const raw = this.raw(item);
      if (raw !== null) {
        cow = raw;
        break;
      }
    }
    return cow;
  }

  /** `getLangAttribute` */
  lang(this: Pinned<Printer>, attributes: Lasting<u32[]>): Bytes | null {
    const cow = this.attributeTextValue(attributes, letters("lang"));
    const value = cow !== null && cowDeref_U8s(cow).length !== 0 ? cow : this.attributeTextValue(attributes, letters("type"));
    if (value === null) return null;
    return stripPrefix(cowDeref_U8s(value), "text/") ?? cowDeref_U8s(value);
  }

  /**
   * The value of the `type` attribute, whose name is matched case-insensitively. It's either text or a string
   * literal in braces.
   */
  typeAttributeText(this: Pinned<Printer>, attributes: Lasting<u32[]>): Bytes | null {
    let found: AstValue | null = null;
    for (const attribute of attributes) {
      const kind = this.tree.nodes.room[attribute].kind;
      const value = kind.kind === SvelteAstKindKind.Attribute && eqIgnoreAsciiCase(kind.name, letters("type")) ? kind.value : null;
      if (value !== null) {
        found = value;
        break;
      }
    }
    if (found === null) return null;
    const loneMustacheTag = this.loneMustacheTag(found);
    const kind = loneMustacheTag !== null ? this.tree.nodes.room[loneMustacheTag].kind : null;
    if (kind !== null && kind.kind === SvelteAstKindKind.ExpressionTag) {
      const it = kind.value;
      if (it.kind === ExpressionKind.StringLiteral) {
        const string_ = it.span.of(this.text);
        const to = string_.length - 1;
        return 1 <= to && to <= string_.length ? cut(string_, 1, to) : null;
      }
    }
    if (kind !== null) return null;
    if (found.kind === ValueKind.True || found.kind === ValueKind.Tag) return null;
    const parts = found.value;
    const all = parts.all();
    let bytes: Bytes | null = null;
    for (const item of all) {
      const f = (given: u32): Bytes | null => {
        const cow = this.raw(given);
        if (cow === null) return null;
        return cowDeref_U8s(cow);
      };
      const f2 = f(item);
      if (f2 !== null) {
        bytes = f2;
        break;
      }
    }
    return bytes;
  }

  /**
   * True if a script with these attributes contains code: it has a `lang`, no `type`, or a `type` that means code.
   * Anything after a `;` in the `type` is ignored, and so is case.
   */
  hasCodeType(this: Pinned<Printer>, attributes: Lasting<u32[]>): boolean {
    const lang = this.attributeTextValue(attributes, letters("lang"));
    const kind2 = this.typeAttributeText(attributes);
    if (!(kind2 !== null && (lang === null || cowDeref_U8s(lang).length === 0))) return true;
    const end = immutableIndexOfChar(kind2, ch(";")) ?? kind2.length;
    const kind = pinned(mappedBytes(trimAscii(cut(kind2, 0, end)), lower));
    const holds =
      kind.length === 0 ||
      isSomeAnd(
        inferParserByTypeAttribute(kind.bytes()),
        inferParserByTypeAttribute2 => isText(inferParserByTypeAttribute2, "babel") || isText(inferParserByTypeAttribute2, "typescript"),
      );
    return holds || SCRIPT_CODE_TYPES.some(other => isSame(other, kind.bytes()));
  }

  /** `isNodeSupportedLanguage` */
  isSupportedLanguage(this: Pinned<Printer>, attributes: Lasting<u32[]>): boolean {
    "use inline";
    const lang = this.lang(attributes);
    return !(
      lang !== null &&
      (isText(lang, "coffee") || isText(lang, "coffeescript") || isText(lang, "styl") || isText(lang, "stylus") || isText(lang, "sass"))
    );
  }

  /** `isLoneMustacheTag`, but returns the tag. */
  loneMustacheTag(this: Pinned<Printer>, value: AstValue): u32 | null {
    switch (value.kind) {
      case ValueKind.True:
        return null;
      case ValueKind.Tag:
        return value.value;
      case ValueKind.Parts: {
        const parts = value.value;
        if (parts.length === 1) {
          const only = parts.room[0];
          if (this.tree.nodes.room[only].kind.kind === SvelteAstKindKind.ExpressionTag) return only;
        }
        return null;
      }
    }
  }

  /**
   * True if `expression` is the identifier `name` without comments. The plugin turns `a={a /* b * /}` and
   * `a={/* b * / a}` into `{a}`.
   */
  isName(this: Pinned<Printer>, expression: Expression, name: Bytes): boolean {
    return expression.kind === ExpressionKind.Identifier && isSame(expression.span.of(this.text), name) && !this.hasComments(expression);
  }

  /**
   * True if `name`, which is short for `name={name}`, can be written out that way. The plugin turns `class:a-b`
   * into `class:a-b={a-b}` and `class:if` into `class:if={if}`.
   */
  static isVariable(name: Bytes): boolean {
    "use inline";
    return isIdentifierName(name) && !RESERVED_WORDS.some(other => isSame(other, name));
  }

  /** `isOrCanBeConvertedToShorthand` */
  canBeShorthand(this: Pinned<Printer>, name: Bytes, value: AstValue): boolean {
    const tag = this.loneMustacheTag(value);
    if (tag === null) return false;
    const kind = this.tree.nodes.room[tag].kind;
    return kind.kind === SvelteAstKindKind.ExpressionTag && this.isName(kind.value, name);
  }

  /** `shouldHugStart`, `shouldHugEnd` */
  shouldHug(this: Pinned<Printer>, id: u32, isSupportedLanguage: boolean, isStart: boolean): boolean {
    const element = this.element(id);
    if (element === null) return false;
    if (!isSupportedLanguage) return true;
    if (element.kind === ElementKind.SvelteBoundary || this.isBlockElement(id)) return false;
    const children = this.tree.withFragment(element.fragment);
    const child = isStart ? (children.length > 0 ? children[0] : null) : children.length > 0 ? children[children.length - 1] : null;
    if (child === null) return true;
    if (this.options.htmlWhitespaceSensitivity === HtmlWhitespaceSensitivity.Ignore) return false;
    if (isStart) return !this.textStartsWithWhiteSpace(child);
    return !this.textEndsWithWhiteSpace(child);
  }

  /** `checkWhitespaceAtStartOfSvelteBlock`: 0 for none, 1 for a space, 2 for a line. */
  whiteSpaceAtStartOfBlock(this: Pinned<Printer>, fragment: u32): u8 {
    const all = this.tree.withFragment(fragment);
    if (all.length === 0) return 0;
    const first = all[0];
    if (this.textStartsWithLinebreak(first, 1)) return 2;
    if (this.textStartsWithWhiteSpace(first)) return 1;
    const start = this.tree.nodes.room[first].start;
    const until = Math.min(start + 1, this.text.length);
    const openingEnd = immutableLastIndexOfChar(cut(this.text, 0, until), ch("}"));
    if (openingEnd !== null && openingEnd > 0 && start > openingEnd + 1) {
      const between = cut(this.text, openingEnd + 1, start);
      if (isOnlyCollapsible(between)) return 1 + bitOf(startsWithLinebreak(between, 1));
    }
    return 0;
  }

  /** `checkWhitespaceAtEndOfSvelteBlock` */
  whiteSpaceAtEndOfBlock(this: Pinned<Printer>, fragment: u32): u8 {
    const all = this.tree.withFragment(fragment);
    if (all.length === 0) return 0;
    const last = all[all.length - 1];
    if (this.textEndsWithLinebreak(last, 1)) return 2;
    if (this.textEndsWithWhiteSpace(last)) return 1;
    const end = Math.min(this.tree.nodes.room[last].end, this.text.length);
    const found = indexOfCharUsize(cut(this.text, end), ch("{"));
    if (found !== null && found > 0) {
      const between = cut(this.text, end, end + found);
      if (isOnlyCollapsible(between)) return 1 + bitOf(endsWithLinebreak(between, 1));
    }
    return 0;
  }

  /** `canOmitSoftlineBeforeClosingTag` */
  canOmitSoftlineBeforeClosingTag(this: Pinned<Printer>, id: u32, parent: Parent): boolean {
    if (!this.bracketSameLine()) return false;
    // `hugsStartOfNextNode`
    const at = this.tree.nodes.room[id].end;
    const hugsNext = at < this.text.length && !isCollapsible(this.text[at]);
    // `isLastChildWithinParentBlockElement`
    const element = parent.element;
    let isLastInBlock: boolean = element !== null && this.isBlockElement(element);
    if (isLastInBlock) {
      const all = this.tree.withFragment(parent.fragment);
      let found: u32 | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        const item = all[i];
        if (!this.isEmptyText(item)) {
          found = item;
          break;
        }
      }
      isLastInBlock = found === id;
    }
    return !hugsNext || isLastInBlock;
  }

  /** Index of the sibling that ends at `start`. */
  previousSibling(this: Pinned<Printer>, siblings: Lasting<u32[]>, start: u32): usize | null {
    const at = partitionPoint(siblings, 0, siblings.length, given => this.tree.nodes.room[given].end < start);
    return at < siblings.length && this.tree.nodes.room[siblings[at]].end === start ? at : null;
  }

  /** `getLeadingComment` */
  leadingComment(this: Pinned<Printer>, id: u32, parent: Parent): u32 | null {
    const siblings = this.tree.withFragment(parent.fragment);
    let start: u32 = this.tree.nodes.room[id].start;
    for (;;) {
      const at = this.previousSibling(siblings, start);
      if (at === null) break;
      const previous = siblings[at];
      if (this.isPlainComment(previous)) return previous;
      if (!this.isEmptyText(previous) || this.tree.nodes.room[previous].start >= start) return null;
      start = this.tree.nodes.room[previous].start;
    }
    return null;
  }

  /** `printRaw` */
  printRaw(this: Pinned<Printer>, fragment: u32, stripsLineBreaks: boolean): Bytes {
    const children = this.tree.withFragment(fragment);
    if (!(children.length > 0 && children.length > 0)) return NOTHING;
    const first = children[0];
    const last = children[children.length - 1];
    const start = this.tree.nodes.room[first].start;
    const end = this.tree.nodes.room[last].end;
    let raw: Bytes = start <= end && end <= this.text.length ? cut(this.text, start, end) : NOTHING;
    if (!stripsLineBreaks) return raw;
    if (startsWithLinebreak(raw, 1)) {
      const index = indexOfCharUsize(raw, 10);
      raw = cut(raw, index !== null ? index + 1 : 0);
    }
    if (endsWithLinebreak(raw, 1)) {
      raw = cut(raw, 0, immutableLastIndexOfChar(raw, 10) ?? raw.length);
      raw = stripSuffix(raw, "\r") ?? raw;
    }
    return raw;
  }

  /** `getText(node, options, true)` */
  jsText(this: Pinned<Printer>, start: u32, end: u32): Cow<Bytes, Pinned<Buf>> {
    return { kind: CowKind.Borrowed, value: new Span(start, end).of(this.text) };
  }

  /**
   * True if there's a comment between `start` and `end`, a range that holds only parentheses, whitespace and
   * comments.
   */
  hasCommentBetween(this: Pinned<Printer>, start: u32, end: u32): boolean {
    const gap = start <= end && end <= this.text.length ? cut(this.text, start, end) : null;
    return gap !== null && containsChar(gap, ch("/"));
  }

  /**
   * True if there's a comment before or after the part of `expression` that the plugin prints: `{a /* b * /}`,
   * `{/* b * / (a)}`. The plugin does print the one in `{/* b * / a}`.
   */
  hasCommentsAround(this: Pinned<Printer>, expression: Expression): boolean {
    "use inline";
    return (
      this.hasCommentBetween(expression.outer.start, expression.from) || this.hasCommentBetween(expression.span.end, expression.outer.end)
    );
  }

  /** True if there's a comment before or after `expression`. For callers that print something else in its place. */
  hasComments(this: Pinned<Printer>, expression: Expression): boolean {
    "use inline";
    return (
      this.hasCommentBetween(expression.outer.start, expression.span.start) ||
      this.hasCommentBetween(expression.span.end, expression.outer.end)
    );
  }

  js(this: Pinned<Printer>, expression: Expression): Js {
    // The plugin drops these comments.
    let start: u32;
    let end: u32;
    if (this.hasCommentsAround(expression)) {
      start = expression.outer.start;
      end = expression.outer.end;
    } else {
      start = expression.from;
      end = expression.span.end;
    }
    return new Js(
      this.jsText(start, end),
      JsKind.Expression,
      /* hasSingleQuotes */ false,
      /* isOnOneLine */ false,
      /* removeParentheses */ false,
      /* forbidsTrailingComment */ false,
      /* follows */ null,
    );
  }

  static code(js: Js): Doc {
    "use inline";
    return { kind: DocKind.Code, value: boxed<Code>({ kind: CodeKind.Js, value: js }) };
  }

  /** Prints an expression with the default options. */
  printJs(this: Pinned<Printer>, expression: Expression): Doc {
    return Printer.code(this.js(expression));
  }

  /** `printSvelteBlockJS` */
  printBlockJs(this: Pinned<Printer>, expression: Expression): Doc {
    const base = this.js(expression);
    return Printer.code(
      new Js(
        base.text,
        base.kind,
        base.hasSingleQuotes,
        /* isOnOneLine */ true,
        base.removeParentheses,
        base.forbidsTrailingComment,
        base.follows,
      ),
    );
  }

  /** `printJsExpression` */
  printJsInBraces(this: Pinned<Printer>, expression: Expression): Doc {
    const doc: Doc = { kind: DocKind.Token, value: "{" };
    const base = this.js(expression);
    return {
      kind: DocKind.List,
      value: pinned(
        vecOf([
          doc,
          Printer.code(
            new Js(
              base.text,
              base.kind,
              base.hasSingleQuotes,
              base.isOnOneLine,
              base.removeParentheses,
              base.forbidsTrailingComment,
              /* follows */ Brace.InValue,
            ),
          ),
          { kind: DocKind.Token, value: "}" },
        ]),
      ),
    };
  }

  /** `expandNode` */
  expandNode(this: Pinned<Printer>, pattern: Pattern | null): Doc {
    if (pattern === null) return DOC_EMPTY();
    const annotation = pattern.annotation;
    let end: usize;
    if (annotation !== null) {
      // The pattern ends before the `:`.
      const before = cut(this.text, pattern.span.start, annotation.start);
      const before2 = trimJsWhitespaceEnd(before);
      const before3 = trimJsWhitespaceEnd(stripSuffix(before2, ":") ?? before2);
      end = pattern.span.start + before3.length;
    } else {
      end = pattern.span.end;
    }
    const source = cut(this.text, pattern.span.start, Math.max(end, pattern.span.start));
    const expanded = this.expand(source);
    const patternAnnotation = pattern.annotation;
    if (patternAnnotation !== null) {
      expanded.addShort(0x203an, 2);
      expanded.add(patternAnnotation.of(this.text));
    }
    if (containsChar(expanded.bytes(), 10)) return verbatimLines({ kind: CowKind.Owned, value: expanded });
    return owned(expanded);
  }

  /** `removeAndGetLeadingComments` */
  removeAndGetLeadingComments(this: Pinned<Printer>, current: u32): Vec<[u32, boolean]> {
    const root = this.tree.fragment;
    const siblings = pinned(vecCopied(this.tree.withFragment(root)));
    const comments = pinned(new Vec<u32>());
    const newlines = pinned(new Vec<u32 | null>());
    let start: u32 = this.tree.nodes.room[current].start;
    for (;;) {
      const at = this.previousSibling(siblings.all(), start);
      if (at === null) break;
      const previous = siblings.room[at];
      if (this.isPlainComment(previous)) {
        comments.push(previous);
        if (comments.length !== newlines.length) newlines.push(null);
      } else if (this.isEmptyText(previous)) {
        newlines.push(previous);
      } else {
        break;
      }
      if (this.tree.nodes.room[previous].start >= start) break;
      start = this.tree.nodes.room[previous].start;
    }
    newlines.resize(comments.length, null);
    // The plugin calls `siblings.splice(siblings.indexOf(it), 1)` for each. Where no whitespace follows a
    // comment, the index is -1, which removes the markup's last node.
    const all = comments.all();
    const set = pinned(HashSet.default2<u32, typeof OfU32>(OfU32));
    for (const value of all) set.insert(value);
    // When the comments move elsewhere, this whitespace can be all that separates two words:
    // `a<!-- b -->\n<script>`, `c`. The plugin removes it even then.
    if (this.svelte.sortOrder === null) {
      for (const value of newlines.all()) {
        if (value === null) continue;
        set.insert(value);
      }
    }
    this.tree.fragments.room[root].retain(it => !set.has(it));
    const commentsAll = comments.all();
    const newlinesAll = newlines.all();
    const count = Math.min(commentsAll.length, newlinesAll.length);
    const result = pinned(new Vec<[u32, boolean]>());
    result.reserve(count);
    for (let i = 0; i < count; i++) {
      const comment = commentsAll[i];
      const text = newlinesAll[i];
      const cow = text !== null ? this.raw(text) : null;
      const lines = cow !== null ? immutableCountChar(cowDeref_U8s(cow), 10) : 0;
      result.push([comment, lines > 1]);
    }
    reversePart(result.room, 0, result.length);
    return result.moved();
  }

  /** `path.map(printWithPrependedAttributeLine(node, options, print), "attributes")` */
  printAttributes(this: Pinned<Printer>, owner: u32, attributes: Lasting<u32[]>, hasThis: boolean): Vec<Doc> {
    const line = this.attributeLine(attributes, hasThis);
    const docs = pinned(roomy<Doc>(attributes.length));
    for (const attribute of attributes) {
      const printed = this.printAttribute(attribute, owner);
      const printed2 = this.printComments(attribute, printed);
      docs.push({ kind: DocKind.List, value: pinned(vecOf([cloneDoc(line), printed2])) });
    }
    return docs.moved();
  }

  /** `attachAttributeComments` */
  attachAttributeComments(this: Pinned<Printer>): void {
    if (this.tree.comments.length === 0) return;
    const comments = pinned(this.tree.comments.taken());
    const end = this.tree.nodes.length;
    for (let id = 0; id < end; id++) {
      // The plugin skips `<svelte:options>` and drops the comments in it.
      const element = this.element(id);
      if (element === null) continue;
      const tagEnd = element.startTagEnd;
      const start = (this.tree.nodes.room[id].start + 2) >>> 0;
      const from = partitionPoint(comments.room, 0, comments.length, it => it.span.start < start);
      let count = 0;
      for (let i = from; i < comments.length; i++) {
        if (comments.room[i].span.end > tagEnd) break;
        count++;
      }
      const all = pinned(vecCopied<Comment>(subarray(comments.room, from, from + count)));
      if (all.length === 0) continue;
      const lastComment = all.room[all.length - 1];
      const attributes = pinned(element.attributes.clone());
      let isAtEndOfLine: boolean;
      if (attributes.length === 0) {
        isAtEndOfLine = !lastComment.isBlock;
      } else {
        const last = attributes.room[attributes.length - 1];
        // `printTrailingComment` uses a line suffix for these, and for every comment after one.
        const found = all.all().some(item => {
          if (item.span.start < this.tree.nodes.room[last].end) return false;
          return !item.isBlock || hasNewlineBackwards(this.text, item.span.start);
        });
        isAtEndOfLine = found;
      }
      if (isAtEndOfLine) this.endsTagWithLineComment.insert(id);
      if (!(attributes.length > 0 && attributes.length > 0)) {
        // The plugin drops these.
        this.elementComments.insert(id, all);
        continue;
      }
      const first = attributes.room[0];
      const last = attributes.room[attributes.length - 1];
      const start2 = (this.tree.nodes.room[id].start + 2) >>> 0;
      const end2 = this.tree.nodes.room[first].start;
      const from2 = partitionPoint(comments.room, 0, comments.length, it => it.span.start < start2);
      let count2 = 0;
      for (let i = from2; i < comments.length; i++) {
        if (comments.room[i].span.end > end2) break;
        count2++;
      }
      const found = pinned(
        vecOf<[u32, usize, Pinned<Vec<Comment>>]>([[first, 0, vecCopied<Comment>(subarray(comments.room, from2, from2 + count2))]]),
      );
      const attributesAll = attributes.all();
      const count3 = Math.min(attributesAll.length, attributes.length - 1);
      for (let i = 0; i < count3; i++) {
        const before = attributesAll[i];
        const after = attributes.room[1 + i];
        const start = this.tree.nodes.room[before].end;
        const end = this.tree.nodes.room[after].start;
        // The comments that start at or after `start` and end at or before `end`.
        const from2 = partitionPoint(comments.room, 0, comments.length, it => it.span.start < start);
        let count = 0;
        for (let i2 = from2; i2 < comments.length; i2++) {
          if (comments.room[i2].span.end > end) break;
          count++;
        }
        const comments2 = pinned(vecCopied(subarray(comments.room, from2, from2 + count)));
        found.push([after, 0, comments2]);
      }
      // The plugin searches for the next `>`, which can be inside a comment.
      const start3 = this.tree.nodes.room[last].end;
      const from3 = partitionPoint(comments.room, 0, comments.length, it => it.span.start < start3);
      let count4 = 0;
      for (let i = from3; i < comments.length; i++) {
        if (comments.room[i].span.end > tagEnd) break;
        count4++;
      }
      found.push([last, 1, vecCopied<Comment>(subarray(comments.room, from3, from3 + count4))]);
      const foundComments = found.all();
      for (const [attribute, which, comments] of foundComments) {
        if (comments.length !== 0) {
          const ones = this.attributeComments.findOrInsertWith(attribute, () => [new Vec<Comment>(), new Vec<Comment>()]);
          at2(this.attributeComments.rows.values.room[ones], which).add(comments.all());
        }
      }
    }
  }

  /** Prints a comment's text. The plugin's `printComment`. */
  printJsComment(this: Pinned<Printer>, comment: Comment): Doc {
    const source = comment.span.of(this.text);
    return docText(comment.isBlock ? source : (stripSuffix(source, "\r") ?? source));
  }

  /** Prettier's `printComments`, for an attribute. */
  printComments(this: Pinned<Printer>, attribute: u32, printed: Doc): Doc {
    const i = this.attributeComments.find(attribute);
    const comments =
      i !== null
        ? this.attributeComments.rows.remove_3<
            [Pinned<Vec<Comment>>, Pinned<Vec<Comment>>],
            Vec<[Pinned<Vec<Comment>>, Pinned<Vec<Comment>>]>,
            [Pinned<Vec<Comment>>, Pinned<Vec<Comment>>]
          >(i)
        : null;
    if (comments === null) return printed;
    const [leading, trailing] = comments;
    const parts = pinned(new Vec<Doc>());
    // `printLeadingComment`
    for (const comment of leading.all()) {
      const { start, end } = comment.span;
      parts.push(this.printJsComment(comment));
      const isBlock = comment.isBlock;
      const newline = hasNewline(this.text, end);
      parts.push(
        !isBlock
          ? { kind: DocKind.Hardline }
          : isBlock && !newline
            ? { kind: DocKind.Token, value: " " }
            : isBlock && newline && hasNewlineBackwards(this.text, start)
              ? { kind: DocKind.Hardline }
              : { kind: DocKind.Line },
      );
      if (hasNewline(this.text, skipNewline(this.text, skipSpaces(this.text, end)))) parts.push({ kind: DocKind.Hardline });
    }
    parts.push(printed);
    // `printTrailingComment`. `previous` is whether the previous comment got a line suffix, and whether it's a
    // block comment.
    let previous: [boolean, boolean] | null = null;
    for (const comment of trailing.all()) {
      const start = comment.span.start;
      const contents = this.printJsComment(comment);
      const followsLineComment = previous !== null && previous[0] === true && previous[1] === false;
      let hasLineSuffix: boolean;
      if (followsLineComment || hasNewlineBackwards(this.text, start)) {
        const emptyLine: Doc = isPreviousLineEmpty(this.text, start) ? { kind: DocKind.Hardline } : DOC_EMPTY();
        const suffix: Doc = { kind: DocKind.List, value: pinned(vecOf([{ kind: DocKind.Hardline }, emptyLine, contents])) };
        parts.push({ kind: DocKind.LineSuffix, value: boxed<Doc>(suffix) });
        hasLineSuffix = true;
      } else {
        if (!comment.isBlock || isSomeAnd(previous, it => it[0])) {
          const suffix: Doc = { kind: DocKind.List, value: pinned(vecOf([{ kind: DocKind.Token, value: " " }, contents])) };
          parts.push({ kind: DocKind.LineSuffix, value: boxed<Doc>(suffix) });
          if (!comment.isBlock) parts.push({ kind: DocKind.BreakParent });
          hasLineSuffix = true;
        } else {
          parts.push({ kind: DocKind.Token, value: " " });
          parts.push(contents);
          hasLineSuffix = false;
        }
      }
      previous = [hasLineSuffix, comment.isBlock];
    }
    return { kind: DocKind.List, value: parts };
  }

  /**
   * The doc before the `>` of `id`'s start tag. That's `usual`, unless a comment that ends its line comes right
   * before the `>`. In that case the plugin prints the `>` before the comment whenever they're on the same line:
   * `<b a>c</b // d`.
   */
  lineBeforeEndOfTag(this: Pinned<Printer>, id: u32, usual: Doc): Doc {
    if (this.endsTagWithLineComment.has(id)) {
      return dedent({ kind: DocKind.Hardline });
    }
    return usual;
  }

  /** Prints the comments in the start tag of `id`, which has no attributes. */
  printElementComments(this: Pinned<Printer>, id: u32): Vec<Doc> {
    const i = this.elementComments.find(id);
    const comments2 = i !== null ? pinned(this.elementComments.rows.remove_2(i)) : null;
    const comments = comments2 ?? pinned(new Vec<Comment>());
    const all = comments.all();
    const vec = pinned(new Vec<Doc>());
    vec.reserve(all.length);
    for (const item of all) {
      const end: Doc = item.isBlock ? DOC_EMPTY() : { kind: DocKind.BreakParent };
      vec.push({ kind: DocKind.List, value: pinned(vecOf([{ kind: DocKind.Line }, this.printJsComment(item), end])) });
    }
    return vec.moved();
  }

  /** `getAttributeLine` */
  attributeLine(this: Pinned<Printer>, attributes: Lasting<u32[]>, hasThis: boolean): Doc {
    "use inline";
    const count = attributes.length;
    const isOnePerLine = this.options.attributePosition === AttributePosition.Multiline;
    if (isOnePerLine && (count > 1 || (count > 0 && hasThis))) return { kind: DocKind.Hardline };
    return { kind: DocKind.Line };
  }

  /** `embedTag`. `comments` is `previousComments`. */
  embedTag(
    this: Pinned<Printer>,
    given: [u32, string],
    attributes: Lasting<u32[]>,
    content: Span,
    comments: Lasting<[u32, boolean][]>,
    isTopLevel: boolean,
  ): Doc {
    const [id, tag] = given;
    const content2 = content.of(this.text);
    const start = content.start;
    const lang = this.lang(attributes) ?? NOTHING;
    // There is no plugin for Pug.
    const parser: Parser | null =
      tag === "script" && (isText(lang, "typescript") || isText(lang, "ts"))
        ? Parser.TypeScript
        : tag === "script" && (endsWithText(lang, "json") || endsWithText(lang, "importmap"))
          ? Parser.Json
          : tag === "script"
            ? Parser.BabelTs
            : tag === "style" && isText(lang, "less")
              ? Parser.Less
              : tag === "style" && (isText(lang, "sass") || isText(lang, "scss"))
                ? Parser.Scss
                : tag === "style"
                  ? Parser.Css
                  : null;
    const isIgnored = comments.length > 0 && this.isIgnoreDirective(comments[comments.length - 1][0]);
    const parser2: Parser | null = parser !== null ? (this.isSupportedLanguage(attributes) && !isIgnored ? parser : null) : null;
    let body: Doc;
    if (parser2 !== null && parser2 === Parser.BabelTs && !this.hasCodeType(attributes)) {
      // The plugin parses every script as JavaScript: `<p>{{a}}</p>` in a `text/template` is JSX, which gets a
      // `;`, and `x^2 + y^2` in a `math/tex` becomes `x ^ (2 + y) ^ 2;`.
      body = verbatimLines({ kind: CowKind.Borrowed, value: content2 });
    } else {
      if (parser2 !== null && trimJsWhitespace(content2).length !== 0) {
        body = { kind: DocKind.Code, value: boxed<Code>({ kind: CodeKind.Body, content: content2, parser: parser2, start }) };
      } else if (parser2 !== null && content2.length === 0) {
        body = DOC_EMPTY();
      } else if (parser2 !== null) {
        body = { kind: DocKind.Hardline };
      } else {
        body = preformattedBody(content2);
      }
    }
    // The plugin prints this before anything else, when no `prettier-ignore` is in effect yet.
    const lhs = this.ignoreNext;
    this.ignoreNext = false;
    const lhs2 = this.ignoreRange;
    this.ignoreRange = false;
    const inTag = pinned(this.printAttributes(id, attributes, false));
    this.ignoreNext = lhs;
    this.ignoreRange = lhs2;
    inTag.add(this.printElementComments(id).all());
    inTag.push(this.lineBeforeEndOfTag(id, this.bracketSameLine() ? DOC_EMPTY() : dedent({ kind: DocKind.Softline })));
    const openingTag = group(
      vecOf([
        { kind: DocKind.Token, value: "<" },
        { kind: DocKind.Token, value: tag },
        indent(vecOf([group(inTag)])),
        { kind: DocKind.Token, value: ">" },
      ]),
    );
    const result = group(
      vecOf([
        openingTag,
        body,
        { kind: DocKind.Token, value: "</" },
        { kind: DocKind.Token, value: tag },
        { kind: DocKind.Token, value: ">" },
      ]),
    );
    if (!isTopLevel) return result;
    const parts = pinned(new Vec<Doc>());
    for (const [comment, hasEmptyLineAfter] of comments) {
      const kind = this.tree.nodes.room[comment].kind;
      if (kind.kind === SvelteAstKindKind.Comment) {
        const data = kind.data;
        parts.push({ kind: DocKind.Token, value: "<!--" });
        parts.push(docText(data));
        parts.push({ kind: DocKind.Token, value: "-->" });
        parts.push({ kind: DocKind.Hardline });
      }
      if (hasEmptyLineAfter) parts.push({ kind: DocKind.Hardline });
    }
    parts.push(result);
    if (this.svelte.sortOrder !== null) parts.push({ kind: DocKind.Hardline });
    return { kind: DocKind.List, value: parts };
  }

  /** `embed`'s result for a top-level script or style sheet. */
  embedTopLevel(this: Pinned<Printer>, id: u32, which: usize): Doc {
    const kind = this.tree.nodes.room[id].kind;
    let tag: string;
    let attributes: Pinned<Vec<u32>>;
    let content: Span;
    if (kind.kind === SvelteAstKindKind.Script) {
      const { attributes: attributes2, content: content2 } = kind;
      tag = "script";
      attributes = attributes2.clone();
      content = content2;
    } else if (kind.kind === SvelteAstKindKind.StyleSheet) {
      const { attributes: attributes2, content: content2 } = kind;
      tag = "style";
      attributes = attributes2.clone();
      content = content2;
    } else {
      return DOC_EMPTY();
    }
    const comments = this.comments[which];
    this.comments[which] = new Vec<[u32, boolean]>();
    return this.embedTag([id, tag], attributes.all(), content, comments.all(), true);
  }

  /** `embed`'s result for an element, or `null` if `embed` doesn't handle it. */
  embedElement(this: Pinned<Printer>, id: u32, parent: Parent): Doc | null {
    const element = this.element(id);
    if (element === null) return null;
    if (element.kind !== ElementKind.RegularElement) return null;
    const name = element.name;
    if (!(isText(name, "script") || isText(name, "style") || isText(name, "template"))) return null;
    const attributes = pinned(element.attributes.clone());
    const { fragment, name: x } = element;
    let tag: string;
    if (isText(x, "script")) {
      tag = "script";
    } else if (isText(x, "style")) {
      tag = "style";
    } else {
      done3: {
        if (isText(x, "template")) {
          const lang = this.lang(attributes.all());
          if (lang !== null && isText(lang, "pug")) {
            tag = "template";
            break done3;
          }
        }
        return null;
      }
    }
    const children = this.tree.withFragment(fragment);
    let content: Span;
    if (children.length > 0 && children.length > 0) {
      const first = children[0];
      const last = children[children.length - 1];
      content = new Span(this.tree.nodes.room[first].start, this.tree.nodes.room[last].end);
    } else {
      content = Span.default();
    }
    const leadingComment = this.leadingComment(id, parent);
    const all: Lasting<[u32, boolean][]> = leadingComment !== null ? [[leadingComment, false]] : [];
    const comments = pinned(vecOf(all));
    return this.embedTag([id, tag], attributes.all(), content, comments.all(), false);
  }

  /** Prints an ignored node verbatim. Returns `null` if the node isn't ignored. */
  printIgnored(this: Pinned<Printer>, id: u32, parent: Parent | null): Doc | null {
    const isIgnored = this.ignoreNext || (this.ignoreRange && !this.isIgnoreEndDirective(id));
    if (!isIgnored || this.isEmptyText(id)) return null;
    this.ignoreNext = false;
    const raw = this.raw(id);
    return raw !== null && this.preDepth === 0
      ? printTextVerbatim(raw)
      : raw === null && parent !== null
        ? this.printElementVerbatim(id, parent)
        : this.printVerbatim(id);
  }

  /** Prints the node's source text unchanged. */
  printVerbatim(this: Pinned<Printer>, id: u32): Doc {
    const start = this.tree.nodes.room[id].start;
    const end = this.tree.nodes.room[id].end;
    return verbatimLines({ kind: CowKind.Borrowed, value: new Span(start, end).of(this.text) });
  }

  /**
   * Same as `printVerbatim`, for a node in a fragment. An element without an end tag extends to the next tag,
   * so it includes the whitespace before that tag. That whitespace is trimmed here and printed as a line, unless
   * it's insignificant at that position.
   */
  printElementVerbatim(this: Pinned<Printer>, id: u32, parent: Parent): Doc {
    const start = this.tree.nodes.room[id].start;
    const end = this.tree.nodes.room[id].end;
    const source: Bytes = new Span(start, end).of(this.text);
    const trimmed = trimAsciiEnd(source);
    if (this.preDepth > 0 || trimmed.length === source.length) return this.printVerbatim(id);
    const printed = verbatimLines({ kind: CowKind.Borrowed, value: trimmed });
    const element = parent.element;
    const isInBlock = element !== null ? this.isBlockElement(element) : parent.fragment === this.tree.fragment;
    const all = this.tree.withFragment(parent.fragment);
    let found: u32 | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (!this.isEmptyText(item)) {
        found = item;
        break;
      }
    }
    const isLast = found === id;
    if (this.isBlockElement(id) || (isInBlock && isLast)) return printed;
    return { kind: DocKind.List, value: pinned(vecOf([printed, { kind: DocKind.Line }])) };
  }

  /** `printComment` */
  printComment(this: Pinned<Printer>, id: u32): Doc {
    const kind = this.tree.nodes.room[id].kind;
    if (kind.kind !== SvelteAstKindKind.Comment) return DOC_EMPTY();
    return group(vecOf([{ kind: DocKind.Token, value: "<!--" }, docText(kind.data), { kind: DocKind.Token, value: "-->" }]));
  }

  /** `["|", join("|", node.modifiers)]` */
  static printModifiers(modifiers: Lasting<Bytes[]>): Doc {
    const parts = pinned(roomy<Doc>(modifiers.length * 2));
    for (const modifier of modifiers) {
      parts.push({ kind: DocKind.Token, value: "|" });
      parts.push(docText(modifier));
    }
    return { kind: DocKind.List, value: parts };
  }

  /** `printAttributeNodeValue` */
  printAttributeValue(this: Pinned<Printer>, value: AstValue, owner: Owner): Doc {
    const parts = valueParts(value);
    const docs = pinned(roomy<Doc>(parts.length));
    for (let index = 0; index < parts.length; index++) docs.push(this.printInValue(parts[index], owner, index + 1 === parts.length));
    return { kind: DocKind.List, value: docs };
  }

  /** Prints a `Text` or `ExpressionTag` in `owner`'s value. `isLast` means it's the value's last part. */
  printInValue(this: Pinned<Printer>, id: u32, owner: Owner, isLast: boolean): Doc {
    const ignored = this.printIgnored(id, null);
    if (ignored !== null) return ignored;
    const kind = this.tree.nodes.room[id].kind;
    switch (kind.kind) {
      case SvelteAstKindKind.Text: {
        const raw = kind.raw;
        if (this.preDepth === 0) return this.printText(raw);
        const raw2 = kind.raw;
        switch (owner) {
          case Owner.ElementClass:
            return replaceEndOfLine({ kind: CowKind.Owned, value: withCollapsedSpaces(cowDeref_U8s(raw2), isLast) });
          case Owner.Attribute:
            return replaceEndOfLine(raw2);
          default: {
            const cow: Cow<Bytes, Pinned<Buf>> = raw2.kind === CowKind.Borrowed
              ? { kind: CowKind.Borrowed, value: raw2.value }
              : { kind: CowKind.Owned, value: pinned(Buf.of(raw2.value.bytes())) };
            return { kind: DocKind.Text, value: cow };
          }
        }
        break;
      }
      case SvelteAstKindKind.ExpressionTag: {
        const expression = kind.value;
        const doc: Doc = { kind: DocKind.Token, value: "{" };
        const base = this.js(expression);
        return {
          kind: DocKind.List,
          value: pinned(
            vecOf([
              doc,
              Printer.code(
                new Js(
                  base.text,
                  base.kind,
                  /* hasSingleQuotes */ this.quotedDepth > 0,
                  base.isOnOneLine,
                  base.removeParentheses,
                  base.forbidsTrailingComment,
                  /* follows */ Brace.InValue,
                ),
              ),
              { kind: DocKind.Token, value: "}" },
            ]),
          ),
        };
      }
      default:
        return DOC_EMPTY();
    }
  }

  /** Prints a `Text` that isn't in `<pre>` or the like. */
  printText(this: Pinned<Printer>, raw: Cow<Bytes, Pinned<Buf>>): Doc {
    if (isOnlyCollapsible(cowDeref_U8s(raw))) return printWhitespace(cowDeref_U8s(raw));
    return { kind: DocKind.Fill, value: splitTextToDocs(raw) };
  }

  /** Prints `name`, `=` and the value, in quotes if it needs them. */
  printNameAndValue(this: Pinned<Printer>, prefix: Pinned<Vec<Doc>>, value: AstValue, owner: Owner): Doc {
    const hasQuotes = this.loneMustacheTag(value) === null;
    const isAttribute = owner !== Owner.StyleDirective;
    this.preDepth = (this.preDepth + bitOf(isAttribute)) >>> 0;
    this.quotedDepth = (this.quotedDepth + bitOf(hasQuotes)) >>> 0;
    const printed = this.printAttributeValue(value, owner);
    this.preDepth = (this.preDepth - bitOf(isAttribute)) >>> 0;
    this.quotedDepth = (this.quotedDepth - bitOf(hasQuotes)) >>> 0;
    prefix.push({ kind: DocKind.Token, value: "=" });
    if (hasQuotes) {
      prefix.push({ kind: DocKind.Token, value: '"' });
      prefix.push(printed);
      prefix.push({ kind: DocKind.Token, value: '"' });
    } else {
      prefix.push(printed);
    }
    return { kind: DocKind.List, value: prefix };
  }

  /** Prints one entry of `owner`'s attribute list. */
  printAttribute(this: Pinned<Printer>, id: u32, owner: u32): Doc {
    const ignored = this.printIgnored(id, null);
    if (ignored !== null) return ignored;
    // `["=", ...printJsExpression()]`
    const allowsShorthand = this.svelte.allowsShorthand;
    // The plugin puts every value in double quotes, so `a='"'` becomes `a="""`. And `<script lang=ts'>`, which
    // Svelte treats as TypeScript, becomes `lang="ts'"`, which it doesn't, because it matches on the source text.
    const kind = this.tree.nodes.room[owner].kind;
    const kind2 = this.tree.nodes.room[id].kind;
    const quotes =
      (kind.kind === SvelteAstKindKind.Script || kind.kind === SvelteAstKindKind.StyleSheet) &&
      kind2.kind === SvelteAstKindKind.Attribute &&
      endsWithText(kind2.name, "lang")
        ? letters("\"'")
        : letters('"');
    const kind3 = this.tree.nodes.room[id].kind;
    if (kind3.kind === SvelteAstKindKind.Attribute || kind3.kind === SvelteAstKindKind.StyleDirective) {
      const found = valueParts(kind3.value).some(item => {
        const cow = this.raw(item);
        if (cow === null) return false;
        return indexOfAny(cowDeref_U8s(cow), quotes) !== null;
      });
      if (found) return this.printVerbatim(id);
    }
    const svelteAstKind = cloneKind(this.tree.nodes.room[id].kind);
    switch (svelteAstKind.kind) {
      case SvelteAstKindKind.Attribute: {
        const name = svelteAstKind.name;
        const value = svelteAstKind.value;
        if (this.canBeShorthand(name, value)) {
          return {
            kind: DocKind.List,
            value: allowsShorthand
              ? pinned(vecOf([{ kind: DocKind.Token, value: "{" }, docText(name), { kind: DocKind.Token, value: "}" }]))
              : pinned(vecOf([docText(name), { kind: DocKind.Token, value: "={" }, docText(name), { kind: DocKind.Token, value: "}" }])),
          };
        }
        if (value.kind === ValueKind.True) return docText(name);
        const isElementClass =
          isText(name, "class") && isSomeAnd(this.element(owner), element => element.kind === ElementKind.RegularElement);
        const owner2 = isElementClass ? Owner.ElementClass : Owner.Attribute;
        return this.printNameAndValue(vecOf([docText(name)]), value, owner2);
      }
      case SvelteAstKindKind.SpreadAttribute: {
        const expression = svelteAstKind.value;
        return {
          kind: DocKind.List,
          value: pinned(vecOf([{ kind: DocKind.Token, value: "{..." }, this.printJs(expression), { kind: DocKind.Token, value: "}" }])),
        };
      }
      case SvelteAstKindKind.AttachTag: {
        const expression = svelteAstKind.value;
        return {
          kind: DocKind.List,
          value: pinned(
            vecOf([{ kind: DocKind.Token, value: "{@attach " }, this.printJs(expression), { kind: DocKind.Token, value: "}" }]),
          ),
        };
      }
      case SvelteAstKindKind.StyleDirective: {
        const name = svelteAstKind.name;
        const modifiers = svelteAstKind.modifiers;
        const value = svelteAstKind.value;
        const prefix = pinned(
          vecOf<Doc>([{ kind: DocKind.Token, value: "style:" }, docText(name), Printer.printModifiers(modifiers.all())]),
        );
        if (this.canBeShorthand(name, value) || value.kind === ValueKind.True) {
          if (!allowsShorthand && Printer.isVariable(name)) {
            prefix.push({ kind: DocKind.Token, value: "={" });
            prefix.push(docText(name));
            prefix.push({ kind: DocKind.Token, value: "}" });
          }
          return { kind: DocKind.List, value: prefix };
        }
        return this.printNameAndValue(prefix, value, Owner.StyleDirective);
      }
      case SvelteAstKindKind.Directive: {
        const kind = svelteAstKind.what;
        const name = svelteAstKind.name;
        const modifiers = svelteAstKind.modifiers;
        const expression = svelteAstKind.expression;
        const isOwnName = expression !== null && this.isName(expression, name);
        const allowsShorthand2 = allowsShorthand || !Printer.isVariable(name);
        let prefix: string;
        let value: Doc;
        switch (kind.kind) {
          case DirectiveKindTag.On:
            prefix = "on:";
            value =
              expression !== null
                ? { kind: DocKind.List, value: pinned(vecOf([{ kind: DocKind.Token, value: "=" }, this.printJsInBraces(expression)])) }
                : DOC_EMPTY();
            break;
          case DirectiveKindTag.Bind:
            if (isOwnName && allowsShorthand2) {
              prefix = "bind:";
              value = DOC_EMPTY();
              break;
            }
            prefix = "bind:";
            value = this.printBinding(expression);
            break;
          case DirectiveKindTag.Class:
            if (isOwnName && allowsShorthand2) {
              prefix = "class:";
              value = DOC_EMPTY();
              break;
            }
            prefix = "class:";
            value =
              expression !== null
                ? { kind: DocKind.List, value: pinned(vecOf([{ kind: DocKind.Token, value: "=" }, this.printJsInBraces(expression)])) }
                : DOC_EMPTY();
            break;
          case DirectiveKindTag.Let:
            if (isOwnName) {
              prefix = "let:";
              value = DOC_EMPTY();
              break;
            }
            prefix = "let:";
            value =
              expression !== null
                ? { kind: DocKind.List, value: pinned(vecOf([{ kind: DocKind.Token, value: "=" }, this.printJsInBraces(expression)])) }
                : DOC_EMPTY();
            break;
          case DirectiveKindTag.Transition:
            if (kind.first && kind.second) {
              prefix = "transition:";
              value =
                expression !== null
                  ? {
                      kind: DocKind.List,
                      value: pinned(vecOf([{ kind: DocKind.Token, value: "=" }, this.printJsInBraces(expression)])),
                    }
                  : DOC_EMPTY();
              break;
            }
            if (kind.first && !kind.second) {
              prefix = "in:";
              value =
                expression !== null
                  ? {
                      kind: DocKind.List,
                      value: pinned(vecOf([{ kind: DocKind.Token, value: "=" }, this.printJsInBraces(expression)])),
                    }
                  : DOC_EMPTY();
              break;
            }
            prefix = "out:";
            value =
              expression !== null
                ? { kind: DocKind.List, value: pinned(vecOf([{ kind: DocKind.Token, value: "=" }, this.printJsInBraces(expression)])) }
                : DOC_EMPTY();
            break;
          case DirectiveKindTag.Use:
            prefix = "use:";
            value =
              expression !== null
                ? { kind: DocKind.List, value: pinned(vecOf([{ kind: DocKind.Token, value: "=" }, this.printJsInBraces(expression)])) }
                : DOC_EMPTY();
            break;
          case DirectiveKindTag.Animate:
            prefix = "animate:";
            value =
              expression !== null
                ? { kind: DocKind.List, value: pinned(vecOf([{ kind: DocKind.Token, value: "=" }, this.printJsInBraces(expression)])) }
                : DOC_EMPTY();
            break;
        }
        // The plugin only prints the modifiers of `on:` and the transitions.
        const modifiers2 = Printer.printModifiers(modifiers.all());
        return {
          kind: DocKind.List,
          value: pinned(vecOf([{ kind: DocKind.Token, value: prefix }, docText(name), modifiers2, value])),
        };
      }
      default:
        return DOC_EMPTY();
    }
  }

  /** Prints `=` and the expression of a `bind:`, which has `surroundWithSoftline`. */
  printBinding(this: Pinned<Printer>, expression: Expression | null): Doc {
    if (expression === null) return DOC_EMPTY();
    const base = this.js(expression);
    const js = Printer.code(
      new Js(
        base.text,
        base.kind,
        base.hasSingleQuotes,
        base.isOnOneLine,
        /* removeParentheses */ expression.kind === ExpressionKind.Sequence,
        base.forbidsTrailingComment,
        /* follows */ Brace.InValue,
      ),
    );
    return {
      kind: DocKind.List,
      value: pinned(
        vecOf([
          { kind: DocKind.Token, value: "={" },
          group(vecOf([indent(vecOf([{ kind: DocKind.Softline }, group(vecOf([js])), dedent({ kind: DocKind.Softline })]))])),
          { kind: DocKind.Token, value: "}" },
        ]),
      ),
    };
  }

  /** `printSvelteBlockChildren` */
  printBlockFragment(this: Pinned<Printer>, fragment: u32): Doc {
    const all = this.tree.withFragment(fragment);
    const first = all.length > 0 ? all[0] : null;
    const withFragment = this.tree.withFragment(fragment);
    if (!(first !== null && withFragment.length > 0)) return DOC_EMPTY();
    const last = withFragment[withFragment.length - 1];
    // The plugin indents it even in `<pre>`.
    if (this.preDepth > 0) return this.printPre(new Parent(fragment, null));
    const atStart = this.whiteSpaceAtStartOfBlock(fragment);
    const atEnd = this.whiteSpaceAtEndOfBlock(fragment);
    const startLine: Doc = atStart === 0 ? DOC_EMPTY() : atStart === 2 || atEnd === 2 ? { kind: DocKind.Hardline } : { kind: DocKind.Line };
    const endLine: Doc = atEnd === 0 ? DOC_EMPTY() : atStart === 2 || atEnd === 2 ? { kind: DocKind.Hardline } : { kind: DocKind.Line };
    this.trimTextLeft(first);
    this.trimTextRight(last);
    const parent = new Parent(fragment, null);
    const children = this.printChildren(parent);
    return {
      kind: DocKind.List,
      value: pinned(vecOf([indent(vecOf([startLine, { kind: DocKind.Group, value: boxed<Doc>(children) }])), endLine])),
    };
  }

  /** `printIfBlockAlternate` */
  printIfBlockAlternate(this: Pinned<Printer>, alternate: u32, parts: Pinned<Vec<Doc>>): void {
    let alternate2: u32 | null = alternate;
    for (;;) {
      const fragment = alternate2;
      alternate2 = null;
      if (fragment === null) break;
      const all = this.tree.withFragment(fragment);
      if (all.length === 1) {
        const only = all[0];
        const kind = this.tree.nodes.room[only].kind;
        if (kind.kind === SvelteAstKindKind.IfBlock && kind.isElseIf) {
          const { test, consequent, alternate: next } = kind;
          parts.push({ kind: DocKind.Token, value: "{:else if " });
          parts.push(this.printBlockJs(test));
          parts.push({ kind: DocKind.Token, value: "}" });
          parts.push(this.printBlockFragment(consequent));
          alternate2 = next;
          continue;
        }
      }
      parts.push({ kind: DocKind.Token, value: "{:else}" });
      parts.push(this.printBlockFragment(fragment));
    }
  }

  /** `printPre` */
  printPre(this: Pinned<Printer>, parent: Parent): Doc {
    const children = pinned(vecCopied(this.tree.withFragment(parent.fragment)));
    const result = pinned(new Vec<Doc>());
    for (const child of children.all()) {
      if (this.raw(child) === null) {
        result.push(this.print(child, parent));
        continue;
      }
      const start = this.tree.nodes.room[child].start;
      const end = this.tree.nodes.room[child].end;
      const source = start <= end && end <= this.text.length ? cut(this.text, start, end) : NOTHING;
      const iterator = split(source, letters("\n"));
      let count = 0;
      for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
        const i = count++;
        if (i > 0) result.push({ kind: DocKind.Literalline });
        result.push(docText(stripSuffix(line, "\r") ?? line));
      }
    }
    return { kind: DocKind.List, value: result };
  }

  /** `printChildren` */
  printChildren(this: Pinned<Printer>, parent: Parent): Doc {
    const children = pinned(vecCopied<u32>(this.tree.withFragment(parent.fragment)));
    if (this.preDepth > 0) {
      // `prepareChildren`
      return { kind: DocKind.List, value: mappedList<u32, Doc>(children.all(), item => this.print(item, parent)) };
    }
    const all = children.all();
    const prepared = pinned(new Vec<u32>());
    for (const item of all) {
      const cow = this.raw(item);
      if (!(cow === null || cowDeref_U8s(cow).length !== 0)) continue;
      prepared.push(item);
    }
    if (prepared.length === 0) return DOC_EMPTY();
    const docs = pinned(roomy<Doc>(prepared.length));
    let handlesWhiteSpaceOfPreviousText: boolean = false;
    const preparedAll = prepared.all();
    for (let index = 0; index < preparedAll.length; index++) {
      const child = preparedAll[index];
      const previous = index >= 1 ? prepared.room[index - 1] : null;
      const at = index + 1;
      const next = at < prepared.length ? prepared.room[at] : null;
      if (this.raw(child) !== null) {
        // `handleTextChild`
        handlesWhiteSpaceOfPreviousText = false;
        if (previous !== null && next !== null) {
          if (this.textStartsWithWhiteSpace(child) && !this.isEmptyText(child)) {
            const startsWithLinebreak = this.textStartsWithLinebreak(child, 1);
            if (this.isInlineElement(previous) && !startsWithLinebreak) {
              this.trimTextLeft(child);
              const last = docs.length > 0 ? docs.pop() : null;
              if (last !== null) docs.push(group(vecOf<Doc>([last, { kind: DocKind.Line }])));
            }
            if (this.isBlockElement(previous) && !startsWithLinebreak) this.trimTextLeft(child);
          }
          if (this.textEndsWithWhiteSpace(child)) {
            if (this.isInlineElement(next) && !this.textEndsWithLinebreak(child, 1)) {
              // The plugin only checks the first condition, and turns `<div></div>hello <b>` into
              // `hello<b>`.
              handlesWhiteSpaceOfPreviousText = !this.isBlockElement(previous) || !this.isEmptyText(child);
              this.trimTextRight(child);
            }
            if (this.isBlockElement(next) && !this.textEndsWithLinebreak(child, 2)) {
              handlesWhiteSpaceOfPreviousText = !this.isBlockElement(previous);
              this.trimTextRight(child);
            }
          }
        } else if (
          previous !== null &&
          next === null &&
          this.isBlockElement(previous) &&
          this.textStartsWithWhiteSpace(child) &&
          !this.isEmptyText(child) &&
          !this.textStartsWithLinebreak(child, 1)
        ) {
          // The plugin doesn't trim the last text: `<p>a</p> b` becomes `<p>a</p>`, a line break and ` b`.
          // Formatting that output again removes the space. Here it's removed on the first pass.
          this.trimTextLeft(child);
        }
        docs.push(this.print(child, parent));
      } else if (this.isBlockElement(child)) {
        // `handleBlockChild`
        if (
          previous !== null &&
          !this.isBlockElement(previous) &&
          (this.raw(previous) === null || handlesWhiteSpaceOfPreviousText || !this.textEndsWithWhiteSpace(previous))
        ) {
          docs.push({ kind: DocKind.Softline });
        }
        docs.push(this.print(child, parent));
        if (next !== null) {
          let raw = this.raw(next) === null;
          if (!raw) {
            let isEmptyText = !this.isEmptyText(next);
            if (!isEmptyText) {
              const at = index + 2;
              isEmptyText = at < prepared.length && this.isInlineElement(prepared.room[at]);
            }
            raw = isEmptyText && !this.textStartsWithLinebreak(next, 1);
          }
          if (raw) docs.push({ kind: DocKind.Softline });
        }
        handlesWhiteSpaceOfPreviousText = false;
      } else if (this.isInlineElement(child)) {
        // `handleInlineChild`
        const printed = this.print(child, parent);
        docs.push(handlesWhiteSpaceOfPreviousText ? group(vecOf([{ kind: DocKind.Line }, printed])) : printed);
        handlesWhiteSpaceOfPreviousText = false;
      } else {
        docs.push(this.print(child, parent));
        handlesWhiteSpaceOfPreviousText = false;
      }
    }
    if (prepared.length > 1 && prepared.all().some(x => this.isBlockElement(x))) docs.push({ kind: DocKind.BreakParent });
    return { kind: DocKind.List, value: docs };
  }

  /** Prints an element that `embed` doesn't handle. */
  printElement(this: Pinned<Printer>, id: u32, parent: Parent): Doc {
    const element2 = this.element(id);
    if (element2 === null) return DOC_EMPTY();
    const element = pinned(element2.clone());
    const { name, kind } = element;
    // In `<tr><td>a<tr><td>b`, Svelte lets the second row close the cell but nests it in the first row. The
    // plugin adds every end tag, and then the second row closes the first.
    let holds = kind === ElementKind.RegularElement;
    if (holds) {
      holds = this.tree.withFragment(element.fragment).some(x => {
        const it = this.element(x);
        return it !== null && it.kind === ElementKind.RegularElement && closingTagOmitted(name, it.name);
      });
    }
    if (holds) return this.printElementVerbatim(id, parent);
    const isPre =
      kind === ElementKind.RegularElement && (eqIgnoreAsciiCase(name, letters("pre")) || eqIgnoreAsciiCase(name, letters("textarea")));
    this.preDepth = (this.preDepth + bitOf(isPre)) >>> 0;
    const printed = this.printElementInner(id, element, parent);
    this.preDepth = (this.preDepth - bitOf(isPre)) >>> 0;
    return printed;
  }

  printElementInner(this: Pinned<Printer>, id: u32, element: Pinned<Element>, parent: Parent): Doc {
    const { name, kind } = element;
    const bracketSameLine = this.bracketSameLine();
    const isPre = this.preDepth > 0;
    const isSupportedLanguage = !isText(name, "template") || this.isSupportedLanguage(element.attributes.all());
    const children = pinned(vecCopied(this.tree.withFragment(element.fragment)));
    // The plugin treats whitespace as empty even in `<pre>`.
    let isEmpty: boolean;
    if (isPre) {
      isEmpty = children.all().every(x => {
        const cow = this.raw(x);
        return cow !== null && cowDeref_U8s(cow).length === 0;
      });
    } else {
      isEmpty = children.all().every(x => this.isEmptyText(x));
    }
    const isDoctype = eqIgnoreAsciiCase(name, letters("!doctype"));
    const end = this.tree.nodes.room[id].end;
    let x: u8 | null;
    if (end >= 2) {
      const at = end - 2;
      x = at < this.text.length ? this.text[at] : null;
    } else {
      x = null;
    }
    const didSelfClose = x === ch("/");
    // Svelte treats these as void too. The plugin prints `<keygen></keygen>`, which Svelte rejects.
    const isSelfClosing =
      isEmpty &&
      (didSelfClose ||
        kind === ElementKind.SvelteWindow ||
        SELF_CLOSING_TAGS.some(other => isSame(other, name)) ||
        isText(name, "command") ||
        isText(name, "keygen") ||
        isDoctype);
    const elementThis = element.this_;
    let this_: Expression | null;
    if (elementThis !== null) this_ = kind === ElementKind.SvelteComponent || kind === ElementKind.SvelteElement ? elementThis : null;
    else this_ = null;
    const attributes = pinned(this.printAttributes(id, element.attributes.all(), this_ !== null));
    const inTag = pinned(roomy<Doc>(attributes.length + 2));
    const source = element.multipartThisAttribute;
    if (source !== null && this_ !== null) {
      // The plugin prints only the first part, which is all that Svelte looks at: `this="h"`.
      const line = this.attributeLine(element.attributes.all(), true);
      inTag.push({ kind: DocKind.List, value: pinned(vecOf([line, docText(source.of(this.text))])) });
    } else if (this_ !== null) {
      const line = this.attributeLine(element.attributes.all(), true);
      const kind2 = this_.kind;
      const value =
        kind2 === ExpressionKind.Text
          ? this.printThisText(this_.span)
          : kind2 === ExpressionKind.StringLiteral && (kind as ElementKind) === ElementKind.SvelteElement && !this.hasComments(this_)
            ? this.printTagName(this_)
            : this.printJsInBraces(this_);
      inTag.push({ kind: DocKind.List, value: pinned(vecOf([line, { kind: DocKind.Token, value: "this=" }, value])) });
    }
    inTag.add(attributes.all());
    inTag.add(this.printElementComments(id).all());
    const hasOwnLine = this.endsTagWithLineComment.has(id);
    if (isSelfClosing) {
      const last = this.lineBeforeEndOfTag(id, bracketSameLine || isDoctype ? DOC_EMPTY() : dedent({ kind: DocKind.Line }));
      inTag.push(last);
      const parts = pinned(vecOf<Doc>([{ kind: DocKind.Token, value: "<" }, docText(name), indent(vecOf<Doc>([group(inTag)]))]));
      const x = bracketSameLine && !isDoctype && !hasOwnLine;
      parts.push({ kind: DocKind.Token, value: x ? " />" : !x && isDoctype ? ">" : "/>" });
      return group(parts);
    }
    const first = children.length > 0 ? children.room[0] : null;
    const last = children.length > 0 ? children.room[children.length - 1] : null;
    const hugsStart = this.shouldHug(id, isSupportedLanguage, true);
    const hugsEnd = this.shouldHug(id, isSupportedLanguage, false);
    const isInline = this.isInlineElement(id);
    // This has to be computed before the text is trimmed.
    const hasLineInIt = isInline && first !== null && this.textStartsWithWhiteSpace(first);
    const inner = new Parent(element.fragment, id);
    const last2 = this.lineBeforeEndOfTag(
      id,
      (hugsStart && !isEmpty) || bracketSameLine || isPre ? DOC_EMPTY() : dedent({ kind: DocKind.Softline }),
    );
    inTag.push(last2);
    const parts = pinned(vecOf<Doc>([{ kind: DocKind.Token, value: "<" }, docText(name), indent(vecOf<Doc>([group(inTag)]))]));
    if (!isSupportedLanguage && !isEmpty) {
      parts.push({ kind: DocKind.Token, value: ">" });
      parts.push(group(vecOf([{ kind: DocKind.Hardline }, docText(this.printRaw(element.fragment, true)), { kind: DocKind.Hardline }])));
      parts.push({
        kind: DocKind.List,
        value: vecOf<Doc>([{ kind: DocKind.Token, value: "</" }, docText(name), { kind: DocKind.Token, value: ">" }]),
      });
      return group(parts);
    }
    if (hugsStart && hugsEnd) {
      const body = this.printBody(inner, [isEmpty, hasLineInIt]);
      const hugged = pinned(
        vecOf<Doc>([
          { kind: DocKind.Softline },
          group(
            vecOf<Doc>([
              { kind: DocKind.Token, value: ">" },
              body,
              {
                kind: DocKind.List,
                value: vecOf<Doc>([{ kind: DocKind.Token, value: "</" }, docText(name), { kind: DocKind.Token, value: "" }]),
              },
            ]),
          ),
        ]),
      );
      const omitsSoftline = (isEmpty && !bracketSameLine) || this.canOmitSoftlineBeforeClosingTag(id, parent);
      parts.push(isEmpty ? group(hugged) : group(vecOf<Doc>([indent(hugged)])));
      parts.push(omitsSoftline ? DOC_EMPTY() : { kind: DocKind.Softline });
      parts.push({ kind: DocKind.Token, value: ">" });
      return group(parts);
    }
    const separatorStart: Doc = { kind: DocKind.Softline };
    const separatorEnd: Doc = { kind: DocKind.Softline };
    let separatorStart2 = separatorStart as Doc;
    let separatorEnd2 = separatorEnd as Doc;
    if (isPre) {
      const next = DOC_EMPTY();
      separatorStart2 = DOC_EMPTY();
      separatorEnd2 = next;
    } else {
      let didSetEndSeparator: boolean = false;
      if (!hugsStart && first !== null && this.raw(first) !== null) {
        if (
          this.textStartsWithLinebreak(first, 1) &&
          last !== first &&
          (!isInline || (last !== null && this.textEndsWithWhiteSpace(last)))
        ) {
          separatorStart2 = { kind: DocKind.Hardline } as Doc;
          separatorEnd2 = { kind: DocKind.Hardline } as Doc;
          didSetEndSeparator = true;
        } else if (isInline) {
          separatorStart2 = { kind: DocKind.Line } as Doc;
        }
        this.trimTextLeft(first);
      }
      if (!hugsEnd && last !== null && this.raw(last) !== null) {
        if (isInline && !didSetEndSeparator) separatorEnd2 = { kind: DocKind.Line } as Doc;
        this.trimTextRight(last);
      }
    }
    const body = this.printBody(inner, [isEmpty, hasLineInIt]);
    if (hugsStart) {
      parts.push(indent(vecOf([{ kind: DocKind.Softline }, group(vecOf([{ kind: DocKind.Token, value: ">" }, body]))])));
      parts.push(separatorEnd2);
      parts.push({
        kind: DocKind.List,
        value: pinned(vecOf([{ kind: DocKind.Token, value: "</" }, docText(name), { kind: DocKind.Token, value: ">" }])),
      });
    } else if (hugsEnd) {
      const doc: Doc = { kind: DocKind.Token, value: ">" };
      const indent2 = indent(
        vecOf([
          separatorStart2,
          group(
            vecOf([
              body,
              {
                kind: DocKind.List,
                value: pinned(vecOf([{ kind: DocKind.Token, value: "</" }, docText(name), { kind: DocKind.Token, value: "" }])),
              },
            ]),
          ),
        ]),
      );
      const canOmitSoftlineBeforeClosingTag = this.canOmitSoftlineBeforeClosingTag(id, parent);
      parts.push(doc);
      parts.push(indent2);
      parts.push(canOmitSoftlineBeforeClosingTag ? DOC_EMPTY() : { kind: DocKind.Softline });
      parts.push({ kind: DocKind.Token, value: ">" });
    } else if (isEmpty) {
      parts.push({ kind: DocKind.Token, value: ">" });
      parts.push(body);
      parts.push({
        kind: DocKind.List,
        value: pinned(vecOf([{ kind: DocKind.Token, value: "</" }, docText(name), { kind: DocKind.Token, value: ">" }])),
      });
    } else {
      parts.push({ kind: DocKind.Token, value: ">" });
      parts.push(indent(vecOf([separatorStart2, body])));
      parts.push(separatorEnd2);
      parts.push({
        kind: DocKind.List,
        value: pinned(vecOf([{ kind: DocKind.Token, value: "</" }, docText(name), { kind: DocKind.Token, value: ">" }])),
      });
    }
    return group(parts);
  }

  /** Prints `this="a"`. The plugin puts every text in double quotes, so `this='a"b'` becomes `this="a"b"`. */
  printThisText(this: Pinned<Printer>, source: Span): Doc {
    let before: u8 | null;
    if (source.start >= 1) {
      const at = source.start - 1;
      before = at < this.text.length ? this.text[at] : null;
    } else {
      before = null;
    }
    const value = source.of(this.text);
    const quote: Doc = {
      kind: DocKind.Token,
      value: !containsChar(value, ch('"')) ? '"' : before !== null && before === ch("'") ? "'" : "",
    };
    return { kind: DocKind.List, value: pinned(vecOf([cloneDoc(quote), docText(source.of(this.text)), quote])) };
  }

  /**
   * Prints the value of `<svelte:element this=..>` when it's a string literal. The plugin prints `{"a"}` if the
   * string comes right after the `{` and `"a"` otherwise, and it inserts the string's value unescaped:
   * `this={'a"b'}` becomes `this={"a"b"}`, and the `&amp;` in `this={ "a&amp;b" }`, which isn't an entity there,
   * becomes one.
   */
  printTagName(this: Pinned<Printer>, tag: Expression): Doc {
    const bytes = tag.span.of(this.text);
    let value: Bytes;
    if (bytes.length >= 2) {
      const inner = cut(bytes, 1, bytes.length - 1);
      value = inner;
    } else {
      value = NOTHING;
    }
    if (!value.every(x => !isAsciiCode(x) || isAsciiAlphanumeric(x) || x === 45 || x === 95 || x === 58 || x === 46))
      return this.printJsInBraces(tag);
    let x: u8 | null;
    if (tag.span.start >= 1) {
      const at = tag.span.start - 1;
      x = at < this.text.length ? this.text[at] : null;
    } else {
      x = null;
    }
    const isInBraces = x === ch("{");
    return {
      kind: DocKind.List,
      value: pinned(
        vecOf([
          { kind: DocKind.Token, value: isInBraces ? '{"' : '"' },
          docText(value),
          { kind: DocKind.Token, value: isInBraces ? '"}' : '"' },
        ]),
      ),
    };
  }

  /** `body()` */
  printBody(this: Pinned<Printer>, inner: Parent, given: [boolean, boolean]): Doc {
    const [isEmpty, hasLineInIt] = given;
    if (isEmpty) {
      // With `bracketSameLine` the plugin has a line here even in `<pre>`, and it breaks together with the
      // start tag.
      if (this.preDepth > 0) return DOC_EMPTY();
      const bracketSameLine = this.bracketSameLine();
      if (hasLineInIt) return { kind: DocKind.Line };
      if (!hasLineInIt && bracketSameLine) return { kind: DocKind.Softline };
      return DOC_EMPTY();
    }
    if (this.preDepth > 0) return this.printPre(inner);
    return this.printChildren(inner);
  }

  /** `print`, for a node in a fragment. */
  print(this: Pinned<Printer>, id: u32, parent: Parent): Doc {
    if (!this.stack.hasRoom()) return DOC_EMPTY();
    const embedded = this.embedElement(id, parent);
    if (embedded !== null) return embedded;
    const all: Lasting<(u32 | null)[]> = [this.tree.module, this.tree.instance, this.tree.css];
    const which = positionFrom(0, 3, i => all[i] === id);
    if (which !== null) return this.embedTopLevel(id, which);
    const ignored = this.printIgnored(id, parent);
    if (ignored !== null) return ignored;
    // `["{..", printJS(..), "}"]`
    const element = this.element(id);
    if (element !== null) {
      if (element.kind === ElementKind.SvelteOptions) return group(vecOf([this.printOptionsTag(id)]));
      return this.printElement(id, parent);
    }
    const svelteAstKind = cloneKind(this.tree.nodes.room[id].kind);
    switch (svelteAstKind.kind) {
      case SvelteAstKindKind.Text: {
        const raw = svelteAstKind.raw;
        if (this.preDepth > 0) return { kind: DocKind.Text, value: raw };
        return this.printText(raw);
      }
      case SvelteAstKindKind.Comment: {
        const isTopLevel = parent.fragment === this.tree.fragment;
        if (this.isIgnoreStartDirective(id) && isTopLevel) this.ignoreRange = true;
        else if (this.isIgnoreEndDirective(id) && isTopLevel) this.ignoreRange = false;
        else if (this.isIgnoreDirective(id)) this.ignoreNext = true;
        return this.printComment(id);
      }
      case SvelteAstKindKind.ExpressionTag: {
        const expression = svelteAstKind.value;
        const base = this.js(expression);
        const js = Printer.code(
          new Js(
            base.text,
            base.kind,
            /* hasSingleQuotes */ this.quotedDepth > 0,
            base.isOnOneLine,
            base.removeParentheses,
            base.forbidsTrailingComment,
            /* follows */ Brace.InMarkup,
          ),
        );
        return {
          kind: DocKind.List,
          value: pinned(vecOf([{ kind: DocKind.Token, value: "{" }, js, { kind: DocKind.Token, value: "}" }])),
        };
      }
      case SvelteAstKindKind.HtmlTag: {
        const expression = svelteAstKind.value;
        const js = this.printJs(expression);
        return {
          kind: DocKind.List,
          value: pinned(vecOf([{ kind: DocKind.Token, value: "{@html " }, js, { kind: DocKind.Token, value: "}" }])),
        };
      }
      case SvelteAstKindKind.RenderTag: {
        const expression = svelteAstKind.value;
        const js = this.printJs(expression);
        return {
          kind: DocKind.List,
          value: pinned(vecOf([{ kind: DocKind.Token, value: "{@render " }, js, { kind: DocKind.Token, value: "}" }])),
        };
      }
      case SvelteAstKindKind.ConstTag: {
        const declarator = svelteAstKind.first;
        const js = Printer.code(
          new Js(
            this.jsText(declarator.start, declarator.end),
            JsKind.Expression,
            /* hasSingleQuotes */ false,
            /* isOnOneLine */ false,
            /* removeParentheses */ true,
            /* forbidsTrailingComment */ false,
            /* follows */ null,
          ),
        );
        return {
          kind: DocKind.List,
          value: pinned(vecOf([{ kind: DocKind.Token, value: "{@const " }, js, { kind: DocKind.Token, value: "}" }])),
        };
      }
      case SvelteAstKindKind.DeclarationTag: {
        const declaration = svelteAstKind.value;
        const js = Printer.code(
          new Js(
            this.jsText(declaration.start, declaration.end),
            JsKind.Statement,
            /* hasSingleQuotes */ false,
            /* isOnOneLine */ false,
            /* removeParentheses */ false,
            /* forbidsTrailingComment */ true,
            /* follows */ null,
          ),
        );
        return {
          kind: DocKind.List,
          value: pinned(vecOf([{ kind: DocKind.Token, value: "{" }, js, { kind: DocKind.Token, value: "}" }])),
        };
      }
      case SvelteAstKindKind.DebugTag: {
        const identifiers = svelteAstKind.value;
        // It holds only names, commas and comments, and the plugin drops the comments.
        const start = this.tree.nodes.room[id].start;
        const end = this.tree.nodes.room[id].end;
        if (start <= end && end <= this.text.length && containsChar(cut(this.text, start, end), ch("/"))) return this.printVerbatim(id);
        const parts = pinned(vecOf<Doc>([{ kind: DocKind.Token, value: "{@debug" }]));
        const spans = identifiers.all();
        for (let index = 0; index < spans.length; index++) {
          const identifier = spans[index];
          parts.push({ kind: DocKind.Token, value: index === 0 ? " " : ", " });
          parts.push(docText(identifier.of(this.text)));
        }
        parts.push({ kind: DocKind.Token, value: "}" });
        return { kind: DocKind.List, value: parts };
      }
      case SvelteAstKindKind.IfBlock: {
        const { test, consequent } = svelteAstKind;
        const alternate = svelteAstKind.alternate;
        const parts = pinned(
          vecOf<Doc>([{ kind: DocKind.Token, value: "{#if " }, this.printBlockJs(test), { kind: DocKind.Token, value: "}" }]),
        );
        parts.push(this.printBlockFragment(consequent));
        if (alternate !== null) this.printIfBlockAlternate(alternate, parts);
        parts.push({ kind: DocKind.Token, value: "{/if}" });
        return group(vecOf<Doc>([{ kind: DocKind.List, value: parts }, { kind: DocKind.BreakParent }]));
      }
      case SvelteAstKindKind.EachBlock: {
        const expression = svelteAstKind.expression;
        const context = svelteAstKind.context;
        const index = svelteAstKind.index;
        const key = svelteAstKind.key;
        const body = svelteAstKind.body;
        const fallback = svelteAstKind.fallback;
        // Without an `as`, Svelte resumes where the expression ends, which is before any `)` or comment. The
        // plugin prints `{#each (a = 1)}`.
        const base = this.js(expression);
        const list = Printer.code(
          new Js(
            base.text,
            base.kind,
            base.hasSingleQuotes,
            /* isOnOneLine */ true,
            /* removeParentheses */ context === null,
            /* forbidsTrailingComment */ context === null,
            base.follows,
          ),
        );
        const parts = pinned(vecOf<Doc>([{ kind: DocKind.Token, value: "{#each " }, list]));
        if (context !== null) {
          parts.push({ kind: DocKind.Token, value: " as" });
          parts.push(this.expandNode(context));
        }
        if (index !== null) {
          parts.push({ kind: DocKind.Token, value: ", " });
          parts.push(docText(index));
        }
        if (key !== null) {
          parts.push({ kind: DocKind.Token, value: " (" });
          parts.push(this.printBlockJs(key));
          parts.push({ kind: DocKind.Token, value: ")" });
        }
        parts.push({ kind: DocKind.Token, value: "}" });
        parts.push(this.printBlockFragment(body));
        if (fallback !== null) {
          parts.push({ kind: DocKind.Token, value: "{:else}" });
          parts.push(this.printBlockFragment(fallback));
        }
        parts.push({ kind: DocKind.Token, value: "{/each}" });
        return group(vecOf<Doc>([{ kind: DocKind.List, value: parts }, { kind: DocKind.BreakParent }]));
      }
      case SvelteAstKindKind.AwaitBlock: {
        const expression = svelteAstKind.expression;
        const value = svelteAstKind.value;
        const error = svelteAstKind.error;
        const pending = svelteAstKind.pending;
        const then = svelteAstKind.then;
        const catch_ = svelteAstKind.catch_;
        // Whitespace counts as content in `<pre>`.
        // The plugin also drops an empty `{:catch}`, but without one Svelte rethrows the error. And dropping
        // an empty `{:then a /* b */}` would lose the comment.
        const hasComment = value !== null && value.hasComments;
        const x = then !== null ? (this.tree.withFragment(then).some(x => this.preDepth > 0 || !this.isEmptyText(x)) ? then : null) : null;
        const hasNonEmptyThen = x !== null;
        const pending2 =
          pending !== null ? (this.tree.withFragment(pending).some(x => this.preDepth > 0 || !this.isEmptyText(x)) ? pending : null) : null;
        const then2 = then !== null && (hasNonEmptyThen || hasComment) ? then : null;
        const x2 =
          catch_ !== null ? (this.tree.withFragment(catch_).some(x => this.preDepth > 0 || !this.isEmptyText(x)) ? catch_ : null) : null;
        const hasNonEmptyCatch = x2 !== null;
        const block = pinned(new Vec<Doc>());
        const head = pinned(vecOf<Doc>([{ kind: DocKind.Token, value: "{#await " }, this.printBlockJs(expression)]));
        if (pending2 === null && then2 !== null) {
          const pattern = this.expandNode(value);
          const word = " then" as string;
          head.push({ kind: DocKind.Token, value: word });
          head.push(pattern);
          head.push({ kind: DocKind.Token, value: "}" });
          block.push(group(head));
          block.push(hasNonEmptyThen ? this.printBlockFragment(then2) : DOC_EMPTY());
        } else if (pending2 === null && then2 === null && catch_ !== null) {
          const pattern = this.expandNode(error);
          const word = " catch" as string;
          head.push({ kind: DocKind.Token, value: word });
          head.push(pattern);
          head.push({ kind: DocKind.Token, value: "}" });
          block.push(group(head));
          block.push(hasNonEmptyCatch ? this.printBlockFragment(catch_) : DOC_EMPTY());
        } else {
          const word = "" as string;
          const pattern = DOC_EMPTY();
          head.push({ kind: DocKind.Token, value: word });
          head.push(pattern);
          head.push({ kind: DocKind.Token, value: "}" });
          block.push(group(head));
          if (pending2 !== null) block.push(this.printBlockFragment(pending2));
          if (then2 !== null) {
            const pattern = this.expandNode(value);
            const head = pinned(new Vec<Doc>());
            const word = "{:then" as string;
            head.push({ kind: DocKind.Token, value: word });
            head.push(pattern);
            head.push({ kind: DocKind.Token, value: "}" });
            block.push(group(head));
            block.push(hasNonEmptyThen ? this.printBlockFragment(then2) : DOC_EMPTY());
          }
        }
        if (catch_ !== null && (pending2 !== null || then2 !== null)) {
          const pattern = this.expandNode(error);
          const head = pinned(new Vec<Doc>());
          const word = "{:catch" as string;
          head.push({ kind: DocKind.Token, value: word });
          head.push(pattern);
          head.push({ kind: DocKind.Token, value: "}" });
          block.push(group(head));
          block.push(hasNonEmptyCatch ? this.printBlockFragment(catch_) : DOC_EMPTY());
        }
        block.push({ kind: DocKind.Token, value: "{/await}" });
        return group(block);
      }
      case SvelteAstKindKind.KeyBlock: {
        const { expression, fragment } = svelteAstKind;
        const parts = pinned(
          vecOf<Doc>([
            { kind: DocKind.Token, value: "{#key " },
            this.printBlockJs(expression),
            { kind: DocKind.Token, value: "}" },
            this.printBlockFragment(fragment),
            { kind: DocKind.Token, value: "{/key}" },
          ]),
        );
        return group(vecOf<Doc>([{ kind: DocKind.List, value: parts }, { kind: DocKind.BreakParent }]));
      }
      case SvelteAstKindKind.SnippetBlock: {
        const { expression, endOfParameters, body } = svelteAstKind;
        // The plugin reads up to the first `)` after the last parameter, which can be inside a comment:
        // `a(b /* () */)`.
        const head = Printer.code(
          new Js(
            this.jsText(expression.start, endOfParameters),
            JsKind.Function,
            /* hasSingleQuotes */ false,
            /* isOnOneLine */ false,
            /* removeParentheses */ false,
            /* forbidsTrailingComment */ false,
            /* follows */ null,
          ),
        );
        return {
          kind: DocKind.List,
          value: pinned(
            vecOf([
              { kind: DocKind.Token, value: "{#snippet " },
              head,
              { kind: DocKind.Token, value: "}" },
              this.printBlockFragment(body),
              { kind: DocKind.Token, value: "{/snippet}" },
            ]),
          ),
        };
      }
      default:
        return DOC_EMPTY();
    }
  }

  /** Prints `<svelte:options>`. */
  printOptionsTag(this: Pinned<Printer>, id: u32): Doc {
    const element = this.element(id);
    const attributes = element !== null ? pinned(element.attributes.clone()) : pinned(new Vec<u32>());
    const inTag = pinned(this.printAttributes(id, attributes.all(), false));
    inTag.add(this.printElementComments(id).all());
    let bracketSameLine = this.bracketSameLine();
    if (bracketSameLine) {
      bracketSameLine = !this.endsTagWithLineComment.has(id);
    }
    if (!bracketSameLine) inTag.push(this.lineBeforeEndOfTag(id, dedent({ kind: DocKind.Line })));
    return {
      kind: DocKind.List,
      value: pinned(
        vecOf([
          { kind: DocKind.Token, value: "<svelte:options" },
          indent(vecOf([group(inTag)])),
          { kind: DocKind.Token, value: bracketSameLine ? " />" : "/>" },
        ]),
      ),
    };
  }

  /**
   * Called when the markup comes first in the file. A leading U+FEFF is written as an entity, because it would
   * otherwise be read as a byte order mark.
   */
  keepTextAtStartOfFile(this: Pinned<Printer>): void {
    const root = this.tree.fragment;
    const first = this.tree.withFragment(root).find(item => !this.isEmptyText(item)) ?? null;
    const x = first !== null ? this.tree.nodes.room[first].kind : null;
    if (x !== null && x.kind === SvelteAstKindKind.Text) {
      let raw = x.raw;
      const rest = stripPrefixBytes(trimAsciiStart(cowDeref_U8s(raw)), BOM);
      if (rest !== null) {
        raw = { kind: CowKind.Owned, value: pinned(concat(letters("&#xFEFF;"), rest)) } as Cow<Bytes, Pinned<Buf>>;
        this.tree.nodes.room[first!].kind = { kind: SvelteAstKindKind.Text, raw } as SvelteAstKind;
      }
    }
  }

  /**
   * Called when the markup comes last in the file. If it ends with a character that's whitespace in JavaScript but
   * text in HTML, like a no-break space, that character is written as an entity, because Svelte calls `trimEnd()`.
   * The plugin lets Svelte trim it.
   */
  keepTextAtEndOfFile(this: Pinned<Printer>): void {
    const root = this.tree.fragment;
    const all = this.tree.withFragment(root);
    let found: u32 | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (!this.isEmptyText(item)) {
        found = item;
        break;
      }
    }
    const last = found;
    const x = last !== null ? this.tree.nodes.room[last].kind : null;
    if (!(x !== null && x.kind === SvelteAstKindKind.Text)) return;
    let raw = x.raw;
    const text = trimAsciiEnd(cowDeref_U8s(raw));
    let len: usize | null = null;
    for (let item = 1; item < 4; item++) {
      if (text.length >= item && jsWhitespaceLen(cut(text, text.length - item)) === item) {
        len = item;
        break;
      }
    }
    if (len === null) return;
    const at = text.length - len;
    const bytes = cut(text, at);
    let x2: u32 | null;
    if (isUtf8(bytes)) {
      const it = latin1(bytes);
      let found: u32 | null = null;
      for (let next: usize = 0; next < it.length;) {
        const char = charIn(it, next);
        next = next + char[1];
        found = char[0];
        break;
      }
      x2 = found;
    } else {
      x2 = null;
    }
    let entity: string;
    if (x2 !== null && x2 === 160) {
      entity = "&nbsp;";
    } else if (x2 !== null) {
      entity = `&#x${x2.toString(16).toUpperCase()};`;
    } else {
      return;
    }
    const after = pinned(Buf.of(cut(cowDeref_U8s(raw), text.length)));
    if (raw.kind === CowKind.Borrowed) {
      raw = { kind: CowKind.Owned, value: pinned(Buf.of(raw.value)) } as Cow<Bytes, Pinned<Buf>>;
      this.tree.nodes.room[last!].kind = { kind: SvelteAstKindKind.Text, raw } as SvelteAstKind;
    }
    if (raw.kind === CowKind.Borrowed) unreachable();
    const it = raw.value;
    it.truncate(at);
    it.addText(entity);
    it.add(after.bytes());
  }

  /** The `"Fragment"` case of `print`. */
  printRootFragment(this: Pinned<Printer>): Doc {
    const fragment = this.tree.fragment;
    if (this.tree.withFragment(fragment).every(x => this.isEmptyText(x))) return DOC_EMPTY();
    this.trimChildren(fragment);
    const parent = new Parent(fragment, null);
    const output = pinned(vecOf([this.printChildren(parent)]));
    trimLeft(output, docIsFragmentWhitespace);
    trimRight(output, docIsFragmentWhitespace);
    if (output.all().every(x => docIsEmpty(x))) return DOC_EMPTY();
    output.push({ kind: DocKind.Hardline });
    return group(output);
  }

  /** `mergeAdjacentTextNodesInFragment` */
  mergeAdjacentTexts(this: Pinned<Printer>): void {
    const root = this.tree.fragment;
    const nodes = pinned(this.tree.fragments.room[root].moved());
    this.tree.fragments.room[root].become(new Vec<u32>());
    const merged = pinned(roomy<u32>(nodes.length));
    for (const node of nodes.all()) {
      const raw = this.raw(node);
      let cow: Cow<Bytes, Pinned<Buf>> | null;
      if (raw !== null) {
        const rawCow: Cow<Bytes, Pinned<Buf>> = raw.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: raw.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(raw.value.bytes())) };
        cow = rawCow;
      } else {
        cow = null;
      }
      if (cow === null) {
        merged.push(node);
        continue;
      }
      if (merged.length > 0 && this.raw(merged.room[merged.length - 1]) !== null) {
        const current = merged.room[merged.length - 1];
        // The plugin always trims, and turns `a <script></script>b` into `ab`.
        if (startsWithWhiteSpace(cowDeref_U8s(cow))) this.trimTextRight(current);
        this.tree.nodes.room[current].end = this.tree.nodes.room[node].end;
        const kind = this.tree.nodes.room[current].kind;
        if (kind.kind === SvelteAstKindKind.Text) {
          let raw = kind.raw;
          if (cowDeref_U8s(raw).length === 0) {
            raw = cow;
            this.tree.nodes.room[current].kind = { kind: SvelteAstKindKind.Text, raw } as SvelteAstKind;
          } else {
            if (raw.kind === CowKind.Borrowed) {
              raw = { kind: CowKind.Owned, value: pinned(Buf.of(raw.value)) } as Cow<Bytes, Pinned<Buf>>;
              this.tree.nodes.room[current].kind = { kind: SvelteAstKindKind.Text, raw } as SvelteAstKind;
            }
            if (raw.kind === CowKind.Borrowed) unreachable();
            raw.value.add(cowDeref_U8s(cow));
          }
        }
      } else {
        merged.push(node);
      }
    }
    this.tree.fragments.room[root].become(merged);
  }

  /** `extractRegionEndTrailAfterHoistedEnd`. Returns the whitespace and the comment. */
  extractRegionEndTrail(this: Pinned<Printer>, hoistedEnd: u32): [u32 | null, u32] | null {
    const root = this.tree.fragment;
    const nodes = this.tree.withFragment(root);
    const index = positionFrom(0, nodes.length, i => this.tree.nodes.room[nodes[i]].start >= hoistedEnd);
    if (index === null) return null;
    let whiteSpace: u32 | null = null;
    const end = Math.min(index + 2, nodes.length);
    for (let at = index; at < end; at++) {
      const child = nodes[at];
      if (this.isEmptyText(child)) {
        whiteSpace = child;
        continue;
      }
      const kind = this.tree.nodes.room[child].kind;
      if (kind.kind !== SvelteAstKindKind.Comment) return null;
      if (!isEndregionComment(kind.data)) return null;
      // The whitespace stays: see `removeAndGetLeadingComments`.
      this.tree.fragments.room[root].remove(at);
      return [whiteSpace, child];
    }
    return null;
  }

  /** `doc` followed by `printRegionEndTrailDoc(trail)`. */
  withRegionEndTrail(this: Pinned<Printer>, doc: Doc, trail: [u32 | null, u32] | null): Doc {
    if (trail === null) return doc;
    const [whiteSpace, comment] = trail;
    const pieces = pinned(new Vec<Doc>());
    const raw = whiteSpace !== null ? this.raw(whiteSpace) : null;
    if (raw !== null) {
      const raw2 = stripPrefix(cowDeref_U8s(raw), "\r\n") ?? stripPrefix(cowDeref_U8s(raw), "\n") ?? cowDeref_U8s(raw);
      pieces.push(printWhitespace(raw2));
    }
    pieces.push(this.printComment(comment));
    pieces.push({ kind: DocKind.Hardline });
    return group(vecOf([doc, group(pieces)]));
  }

  /** `stripSvelteOptionsComment` */
  stripOptionsComment(this: Pinned<Printer>, options: u32): Doc | null {
    const root = this.tree.fragment;
    const start = this.tree.nodes.room[options].start;
    const nodes = this.tree.withFragment(root);
    for (let index = 0; index < nodes.length; index++) {
      const node = nodes[index];
      if (!this.isPlainComment(node)) continue;
      const isBeforeOptions =
        this.tree.nodes.room[node].end === start ||
        holdsFor(
          index + 1,
          at => at < nodes.length && holdsFor(nodes[at], next => this.isEmptyText(next) && this.tree.nodes.room[next].end === start),
        );
      if (!isBeforeOptions) continue;
      const printed = this.printComment(node);
      // The whitespace stays: see `removeAndGetLeadingComments`.
      this.tree.fragments.room[root].remove(index);
      return printed;
    }
    return null;
  }

  /** For `svelteSortOrder: "none"`. Puts the scripts, the style sheet and the options back where they were. */
  putTopLevelPartsBack(this: Pinned<Printer>): void {
    const root = this.tree.fragment;
    const children = pinned(this.tree.fragments.room[root].moved());
    this.tree.fragments.room[root].become(new Vec<u32>());
    const options = this.tree.options;
    if (options !== null) {
      children.push(options);
      sortSliceByKey(children.all(), given => this.tree.nodes.room[given].start, u32Cmp);
    }
    const all: Lasting<(u32 | null)[]> = [this.tree.module, this.tree.instance, this.tree.css];
    const parts = pinned(new Vec<u32>());
    for (const item of all) {
      if (item === null) continue;
      parts.push(item);
    }
    // A part that was already inserted by its end can still be matched by its start.
    const byStart = pinned(parts.clone());
    let index: usize = 0;
    while (index < children.length) {
      const start = this.tree.nodes.room[children.room[index]].start;
      const end = this.tree.nodes.room[children.room[index]].end;
      const all = parts.all();
      const at = lastPositionFrom(0, all.length, i => this.tree.nodes.room[all[i]].end === start);
      if (at !== null) {
        children.insert(index, parts.remove(at));
      } else if (index === children.length - 1) {
        const all = byStart.all();
        let part: u32 | null = null;
        for (let i = all.length - 1; i >= 0; i--) {
          const item = all[i];
          if (this.tree.nodes.room[item].start === end) {
            part = item;
            break;
          }
        }
        if (part !== null) children.push(part);
      }
      index++;
    }
    // Everything up to here is what the plugin does. It drops a part that has no neighbor, as in a component
    // that's only a script, and it can insert a part twice. Make sure each part is printed exactly once.
    for (const part of byStart.all()) {
      const all = children.all();
      let count = 0;
      for (const item of all) {
        if (item !== part) continue;
        count++;
      }
      if (count !== 1) {
        children.retain(given => given !== part);
        const start = this.tree.nodes.room[part].start;
        const at = partitionPoint(children.room, 0, children.length, given => this.tree.nodes.room[given].start < start);
        children.insert(at, part);
        // Restore the whitespace before it, which was trimmed when it was the end of the markup.
        const before = at >= 1 ? this.tree.nodes.room[children.room[at - 1]].end : null;
        if (before !== null && before < start) {
          const raw: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: letters("\n") };
          const whitespaceNode = this.tree.add({ kind: SvelteAstKindKind.Text, raw }, before, start);
          children.insert(at, whitespaceNode);
        }
      }
    }
    this.tree.fragments.room[root].become(children);
  }

  /** `printTopLevelParts`, preceded by what `embed` does to the root. */
  printRoot(this: Pinned<Printer>): Doc {
    this.attachAttributeComments();
    // `assignCommentsToNodes`
    const hoisted = this.tree.module;
    const hoisted2 = this.tree.instance;
    const hoisted3 = this.tree.css;
    const all: Lasting<(u32 | null)[]> = [hoisted, hoisted2, hoisted3];
    for (let which = 0; which < 3; which++) {
      const part = all[which];
      if (part !== null) {
        const next = pinned(this.removeAndGetLeadingComments(part));
        this.comments[which] = next;
      }
    }
    const hasPragma = printHasPragma(this.text);
    const order = this.svelte.sortOrder;
    if (order === null) {
      this.putTopLevelPartsBack();
      this.mergeAdjacentTexts();
      this.keepTextAtStartOfFile();
      this.keepTextAtEndOfFile();
      const result = this.printRootFragment();
      if (this.options.insertPragma && !hasPragma) {
        return {
          kind: DocKind.List,
          value: pinned(vecOf([{ kind: DocKind.Token, value: "<!-- @format -->" }, { kind: DocKind.Hardline }, result])),
        };
      }
      // `hoistedEndsDescending`
      return result;
    }
    const all2: Lasting<(u32 | null)[]> = [this.tree.options];
    const ends = pinned(new Vec<[usize, u32]>());
    let count = 0;
    for (const item of [hoisted, hoisted2, hoisted3] as const) {
      const i = count++;
      const f = ([which, part]: [usize, u32 | null]): [usize, u32] | null => {
        if (part === null) return null;
        return [which, this.tree.nodes.room[part].end];
      };
      const f2 = f([i, item]);
      if (f2 === null) continue;
      ends.push(f2);
    }
    for (const item of all2) {
      const i = count++;
      const f = ([which, part]: [usize, u32 | null]): [usize, u32] | null => {
        if (part === null) return null;
        return [which, this.tree.nodes.room[part].end];
      };
      const f2 = f([i, item]);
      if (f2 === null) continue;
      ends.push(f2);
    }
    // Ties on the end offset are ordered options, module, instance, style sheet.
    sortSliceByKey(
      ends.all(),
      ([which, end]: [usize, u32]): [u32, usize] => {
        return [end, (which + 1) % 4];
      },
      reverseU32AndUsizeCmpOrd2,
    );
    let trails: [[u32 | null, u32] | null, [u32 | null, u32] | null, [u32 | null, u32] | null, [u32 | null, u32] | null] = [
      null,
      null,
      null,
      null,
    ];
    const endsAll = ends.all();
    for (const [which, end] of endsAll) {
      const next = this.extractRegionEndTrail(end);
      trails = with4(trails, which, next);
    }
    const scripts = pinned(new Vec<Doc>());
    const styles = pinned(new Vec<Doc>());
    const options = pinned(new Vec<Doc>());
    const markup = pinned(new Vec<Doc>());
    const all3: Lasting<(u32 | null)[]> = [hoisted, hoisted2, hoisted3];
    for (let which = 0; which < 3; which++) {
      const part = all3[which];
      if (part !== null) {
        const doc = this.embedTopLevel(part, which);
        const doc2 = this.withRegionEndTrail(doc, at4(trails, which));
        if (which === 2) styles.push(doc2);
        else scripts.push(doc2);
      }
    }
    const id = this.tree.options;
    if (id !== null) {
      const comment = this.stripOptionsComment(id);
      let doc = group(vecOf([this.printOptionsTag(id), { kind: DocKind.Hardline }]));
      if (comment !== null) doc = group(vecOf([comment, { kind: DocKind.Hardline }, doc]));
      options.push(this.withRegionEndTrail(doc, trails[3]));
    }
    this.mergeAdjacentTexts();
    const svelteParts: Lasting<SveltePart[]> = [order[0], order[1], order[2], order[3]];
    let found: SveltePart | null = null;
    for (const sveltePart of svelteParts) {
      let holds: boolean;
      switch (sveltePart) {
        case SveltePart.Options:
          holds = options.length !== 0;
          break;
        case SveltePart.Scripts:
          holds = scripts.length !== 0;
          break;
        case SveltePart.Styles:
          holds = styles.length !== 0;
          break;
        default:
          holds = true;
          break;
      }
      if (holds) {
        found = sveltePart;
        break;
      }
    }
    if (found === SveltePart.Markup) this.keepTextAtStartOfFile();
    const svelteParts2: Lasting<SveltePart[]> = [order[0], order[1], order[2], order[3]];
    let sveltePart: SveltePart | null = null;
    for (let i = 4 - 1; i >= 0; i--) {
      const part = svelteParts2[i];
      let holds: boolean;
      switch (part) {
        case SveltePart.Options:
          holds = options.length !== 0;
          break;
        case SveltePart.Scripts:
          holds = scripts.length !== 0;
          break;
        case SveltePart.Styles:
          holds = styles.length !== 0;
          break;
        default:
          holds = true;
          break;
      }
      if (holds) {
        sveltePart = part;
        break;
      }
    }
    if (sveltePart === SveltePart.Markup) this.keepTextAtEndOfFile();
    const html = this.printRootFragment();
    if (!(html.kind === DocKind.Token && html.value === "")) markup.push(html);
    const docs = pinned(new Vec<Doc>());
    const svelteParts3: Lasting<SveltePart[]> = [order[0], order[1], order[2], order[3]];
    for (const part of svelteParts3) {
      let docs2: Pinned<Vec<Doc>>;
      switch (part) {
        case SveltePart.Options:
          docs2 = options;
          break;
        case SveltePart.Scripts:
          docs2 = scripts;
          break;
        case SveltePart.Markup:
          docs2 = markup;
          break;
        default:
          docs2 = styles;
          break;
      }
      docs.add(docs2.all());
      docs2.length = 0;
    }
    if (this.options.isInMarkdown) {
      const last = docs.length > 0 ? docs.pop() : null;
      if (last !== null) {
        const last2 = pinned(vecOf<Doc>([last]));
        trimRight(last2, docIsLine);
        docs.add(last2.all());
        last2.length = 0;
      }
    }
    const joined = pinned(roomy<Doc>(docs.length * 2));
    const docs2 = docs.all();
    for (let index = 0; index < docs2.length; index++) {
      const doc = docs2[index];
      if (index > 0) joined.push({ kind: DocKind.Hardline });
      joined.push(doc);
    }
    // After the pragma comment, the plugin omits the empty lines between the parts.
    if (this.options.insertPragma && !hasPragma) {
      const doc = group(joined);
      return {
        kind: DocKind.List,
        value: pinned(vecOf([{ kind: DocKind.Token, value: "<!-- @format -->" }, { kind: DocKind.Hardline }, doc])),
      };
    }
    return group(joined);
  }
}

/** `/#\s*endregion\b/i.test(data)` */
function isEndregionComment(data: Bytes): boolean {
  let rest = data;
  for (;;) {
    const at = indexOfCharUsize(rest, ch("#"));
    if (at === null) break;
    rest = cut(rest, at + 1);
    const word = trimJsWhitespaceStart(rest);
    if (9 <= word.length && eqIgnoreAsciiCase(cut(word, 0, 9), letters("endregion")) && (9 >= word.length || !isRegexpWordByte(word[9])))
      return true;
  }
  return false;
}

/** `hasPragma`: `/^\s*<!--\s*@(format|prettier)\W/` */
export function printHasPragma(text: Bytes): boolean {
  const comment = stripPrefix(trimJsWhitespaceStart(text), "<!--");
  if (comment === null) return false;
  const word = stripPrefix(trimJsWhitespaceStart(comment), "@");
  if (word === null) return false;
  const rest = stripPrefix(word, "format") ?? stripPrefix(word, "prettier");
  const byte = rest !== null ? (rest.length > 0 ? rest[0] : null) : null;
  return byte !== null && !isRegexpWordByte(byte);
}
