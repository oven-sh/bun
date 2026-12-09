"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, trimAsciiEnd, trimAsciiStart } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isAsciiLetter,
  isAsciiUpper,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { trailingOnesU64 } from "../../../rust/integers.ts";
import { allFrom, anyFrom, lastPositionFrom } from "../../../rust/lists.ts";
import { type Aim, ToRef, aim } from "../../../rust/pointers.ts";
import { Vec, partitionPoint, pinned, vecOf } from "../../../rust/vec.ts";
import { addressOfBytes, bitOf, ch, copyOver, letters, subarray, u64, wrapU64 } from "dough";
import { contains, containsChar, indexOf, indexOfAny, indexOfCharUsize, lastIndexOf, split } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { u32Cmp } from "../../common/answers.ts";
import { parse as formatFrontMatterParse } from "../front-matter.ts";
import { Align, Kind, NONE, ReferenceType, STR_EMPTY, STR_NO, Str, Tree } from "./ast.ts";
import { Printer } from "./printer.ts";
import {
  findClosingRun,
  findMathEnd,
  isGfmAtext,
  parseEmailLiteral,
  parseProtocolLiteral,
  parseWwwLiteral,
  pushTitle,
  pushWithoutNul,
} from "./spans.ts";
import { normalizeIdentifier, pushLowercase, unescape } from "./strings.ts";
import { ThrownParserParserError } from "../../md/parser.ts";
import { Options, renderWithExtensions } from "../../md/root.ts";
import {
  BLOCK_CLOSED,
  BLOCK_DIRECTIVE,
  BLOCK_EXTENSION,
  BLOCK_FENCED_CODE,
  BLOCK_FOOTNOTE,
  BLOCK_HTML_UNTIL_TEXT,
  BLOCK_SETEXT_HEADER,
  BlockType,
  type Definition,
  ExtensionSpan,
  Extensions,
  type LeafStart,
  Reference,
  Renderer,
  RendererImpl,
  type SpanDetail,
  type SpanStart,
  SpanType,
  TextType,
  VerbatimLine,
} from "../../md/types.ts";

class ParseBuilderAsRendererImpl extends RendererImpl {
  constructor(readonly it: Pinned<Builder>) {
    super();
  }

  enterBlock(a: BlockType, b: u32, c: u32): true | ThrownParserParserError {
    return this.it.enterBlock(a, b, c);
  }

  leaveBlock(a: BlockType, b: u32): true | ThrownParserParserError {
    return this.it.leaveBlock(a, b);
  }

  enterSpan(a: SpanType, b: Pinned<SpanDetail>): true | ThrownParserParserError {
    return this.it.enterSpan(a, b);
  }

  leaveSpan(a: SpanType): true | ThrownParserParserError {
    return this.it.leaveSpan(a);
  }

  text(a: TextType, b: Bytes): true | ThrownParserParserError {
    return this.it.rendererImplText(a, b);
  }

  wantsSource(): boolean {
    return this.it.wantsSource();
  }

  lineStarts(a: Lasting<u32[]>): void {
    this.it.lineStarts(a);
  }

  containerSource(a: u32, b: u32, c: u32): void {
    this.it.containerSource(a, b, c);
  }

  leafSource(a: BlockType, b: Lasting<VerbatimLine[]>): boolean {
    return this.it.leafSource(a, b);
  }

  inlineSource(a: u32, b: u32): void {
    this.it.inlineSource(a, b);
  }

  extensionSpan(a: u32, b: Bytes): true | ThrownParserParserError {
    return this.it.extensionSpan(a, b);
  }

  definition(a: Pinned<Definition>): void {
    this.it.definition(a);
  }
}

/** A part of a line that belongs to a leaf block. */
class Segment implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    /** The virtual spaces before `start`. They become spaces in a value. */
    readonly virtualSpaces: u8,
  ) {}
}

export const enum SyntaxKind {
  Markdown,
  /** The same with oxfmt's `:::` containers. */
  WithDirectives,
  /** The same, used to parse two lines on their own: see `leavesParagraph`, which isn't called again for them. */
  TwoLines,
  /** `Markdown`, used to parse two lines on their own. */
  MarkdownTwoLines,
  /** See `parseContent`. */
  Plain,
  /** MDX as Prettier parses it, with remark-parse 8: `import` and `export`, and any tag starts HTML, which is JSX. */
  Mdx,
  /** CommonMark as specified, optionally with the GFM extensions and math, and without any of Prettier's additions. */
  CommonMark,
}
export type Syntax =
  | { readonly kind: SyntaxKind.Markdown }
  | { readonly kind: SyntaxKind.WithDirectives }
  | { readonly kind: SyntaxKind.TwoLines }
  | { readonly kind: SyntaxKind.MarkdownTwoLines }
  | { readonly kind: SyntaxKind.Plain }
  | { readonly kind: SyntaxKind.Mdx }
  | { readonly kind: SyntaxKind.CommonMark; readonly gfm: boolean; readonly math: boolean };

/**
 * Prettier parses a text with spaces in place of the front matter. That only makes a difference if something follows
 * the front matter on its last line. In that case this returns the text with the spaces.
 */
export function blankFrontMatter(text: Bytes): Pinned<Buf> | null {
  const frontMatter = formatFrontMatterParse(text);
  if (frontMatter === null) return null;
  const end = frontMatter.end;
  if (end >= text.length || (end < text.length && text[end] === 10)) return null;
  const blanked = pinned(Buf.of(text));
  for (let i = 0; i < end; i++) {
    if (blanked.room[i] === 10) continue;
    blanked.room[i] = ch(" ");
  }
  return blanked;
}

/**
 * Fills `tree` with the syntax tree of `text`, in which every line break is `\n`. Returns the root. `original` is the
 * same text, or the input of `blankFrontMatter` if `text` is its output.
 */
export function parse(text: Bytes, original: Bytes, syntax: Syntax, tree: Pinned<Tree>): u32 | null {
  const frontMatter = formatFrontMatterParse(original);
  if (frontMatter === null) return parseLines(text, tree, syntax, 0);
  const at = frontMatter.end;
  const isBlanked = !(at >= original.length || (at < original.length && original[at] === 10));
  const firstLine = isBlanked ? frontMatter.end - 3 : frontMatter.end + 1;
  const root = parseLines(text, tree, syntax, firstLine);
  if (root === null) return null;
  const node = tree.add(Kind.FrontMatter, 0, frontMatter.end >>> 0);
  tree.prepend(root, node);
  return root;
}

/**
 * `isPlain` means CommonMark with strikethrough, footnotes and task lists, and nothing else: no tables, math, Liquid,
 * wiki links or autolink literals.
 */
export function parseContent(text: Bytes, tree: Pinned<Tree>, isPlain2: boolean): u32 | null {
  "use inline";
  const syntax: Syntax = isPlain2 ? { kind: SyntaxKind.Plain } : { kind: SyntaxKind.Markdown };
  return parseLines(text, tree, syntax, 0);
}

function isSpace(byte: u8): boolean {
  "use inline";
  if (byte === 32 || byte === 9) return true;
  return false;
}

function lineEndIn(text: Bytes, offset: usize): usize {
  "use inline";
  const rest = offset <= text.length ? cut(text, offset) : NOTHING;
  return offset + (indexOfCharUsize(rest, 10) ?? rest.length);
}

/** Caches `liquidEnd`'s searches so they aren't repeated from every `{{`. */
class LeafMemo implements Value {
  constructor(
    /**
     * For `}}` and for `%}`: where the search started, and the first match from there. `usize::MAX` means there's
     * none. 0 means it hasn't been searched.
     */
    readonly closing: Inline<Lasting<[usize, usize][]>, 2>,
    /** The start of a line that starts a container, with no such line between it and `noContainerFrom`. */
    public container: usize,
    public noContainerFrom: usize,
  ) {}

  copy(): LeafMemo {
    return new LeafMemo(this.closing.slice(), this.container, this.noContainerFrom);
  }

  become(this: Pinned<LeafMemo>, other: LeafMemo): void {
    copyOver(this.closing, 0, other.closing);
    this.container = other.container;
    this.noContainerFrom = other.noContainerFrom;
  }

  static default(): LeafMemo {
    "use inline";
    const pair: [[usize, usize], [usize, usize]] = [
      [0, 0],
      [0, 0],
    ];
    return new LeafMemo([pair[0], pair[1]], 0, 0);
  }
}

/** The end of the `{{ .. }}` or `{% .. %}` that starts a line, if nothing follows it on its last line. */
function liquidEnd(start: LeafStart, memo: Pinned<LeafMemo>): u32 | null {
  const { off, text } = start;
  const at = off + 1;
  if (at >= text.length) return null;
  const c = text[at];
  let closing: Bytes;
  let kind: usize;
  if (c === ch("{")) {
    closing = letters("}}");
    kind = 0;
  } else if (c === ch("%")) {
    closing = letters("%}");
    kind = 1;
  } else {
    return null;
  }
  let lineEnd: usize = lineEndIn(text, off);
  const from = off + 2;
  const known = pinned(memo.copy());
  // It can span several lines only outside containers.
  let at2: usize;
  if (start.isInContainer) {
    if (!(from <= lineEnd && lineEnd <= text.length)) return null;
    const index = indexOf(cut(text, from, lineEnd), closing);
    if (index === null) return null;
    at2 = from + index;
  } else {
    const [searchedFrom, found] = known.closing[kind];
    if (found === 0 || from < searchedFrom || from > found) {
      if (from > text.length) return null;
      const index = indexOf(cut(text, from), closing);
      known.closing[kind] = [from, index !== null ? from + index : USIZE_MAX];
      memo.become(known.copy());
    }
    at2 = known.closing[kind][1];
  }
  if (at2 === USIZE_MAX) return null;
  const end = at2 + 2;
  const to = lineEndIn(text, end);
  if (!allFrom(end, to, i => isSpace(text[i]))) return null;
  // No line inside it may start a container.
  if (lineEnd >= known.noContainerFrom && lineEnd < known.container) return end < known.container ? end >>> 0 : null;
  const firstLineEnd = lineEnd;
  while (lineEnd < end) {
    if (start.startsContainer(((lineEnd >>> 0) + 1) >>> 0)) {
      known.noContainerFrom = firstLineEnd;
      known.container = lineEnd + 1;
      memo.become(known.copy());
      return null;
    }
    lineEnd = lineEndIn(text, lineEnd + 1);
  }
  return end >>> 0;
}

/**
 * Prettier's `tokenizeEsSyntax`: `import` or `export` at the start of a line that isn't in a container, up to the next
 * empty line.
 */
function esSyntaxEnd(start: LeafStart): u32 | null {
  if (start.isInContainer || start.indent > 0 || start.interruptsParagraph) return null;
  const rest = cut(start.text, start.off);
  if (!(startsWithText(rest, "import") || startsWithText(rest, "export")) || !(6 < rest.length && isAsciiBlank(rest[6]))) return null;
  const len = indexOf(rest, letters("\n\n")) ?? rest.length;
  return (start.off + (len >>> 0)) >>> 0;
}

const LIQUID: u32 = 0;
const ES_COMMENT: u32 = 1;
const MATH: u32 = 2;
const WIKI_LINK: u32 = 3;
const EMAIL: u32 = 4;
const URL: u32 = 5;
const WWW: u32 = 6;
const CHECK: u32 = 7;

/**
 * The bytes that start math, a wiki link, Liquid or an MDX comment, and the ones that give away an email address or a
 * URL.
 */
const SPAN_BYTES: Bytes = bytesOf("$[{@:.");

/** Caches searches in a text so they aren't repeated from every marker. Positions are memory addresses. */
class SpanMemo implements Value {
  constructor(
    /** The text's `SpanStart.serial`. */
    public serial: u32,
    /** The text between the two positions could be an email address's name, but isn't one. */
    public noAddress: [usize, usize],
    /** There's no `}}` or `%}` between the two positions. */
    readonly noLiquidEnd: Inline<Lasting<[usize, usize][]>, 2>,
    /** There's no `]` and no line break between the two positions. */
    public noBracket: [usize, usize],
  ) {}

  copy(): SpanMemo {
    return new SpanMemo(this.serial, this.noAddress, this.noLiquidEnd.slice(), this.noBracket);
  }

  become(this: Pinned<SpanMemo>, other: SpanMemo): void {
    this.serial = other.serial;
    this.noAddress = other.noAddress;
    copyOver(this.noLiquidEnd, 0, other.noLiquidEnd);
    this.noBracket = other.noBracket;
  }

  static default(): SpanMemo {
    "use inline";
    const pair: [[usize, usize], [usize, usize]] = [
      [0, 0],
      [0, 0],
    ];
    return new SpanMemo(/* serial */ 0, /* noAddress */ [0, 0], /* noLiquidEnd */ [pair[0], pair[1]], /* noBracket */ [0, 0]);
  }
}

/** Prettier's `tokenizeEsComment`: `{/* .. * /}` on one line. Returns the range of its content, and its end. */
function esComment(bytes: Bytes, start: usize): [[usize, usize], usize] | null {
  const from = start + 1;
  let count = 0;
  for (let i = from; i < bytes.length; i++) {
    if (!isAsciiBlank(bytes[i])) break;
    count++;
  }
  const open = from + count;
  if (!startsWithText(cut(bytes, open), "/*")) return null;
  const valueStart = open + 2;
  const lineEnd = lineEndIn(bytes, valueStart);
  // The last `*/` on the line that's followed by `}`.
  let limit: usize = lineEnd;
  for (;;) {
    const lastIndex = lastIndexOf(cut(bytes, valueStart, limit), letters("*/"));
    if (lastIndex === null) return null;
    const close = valueStart + lastIndex;
    const from2 = close + 2;
    let count = 0;
    for (let i = from2; i < bytes.length; i++) {
      if (!isAsciiBlank(bytes[i])) break;
      count++;
    }
    const brace = from2 + count;
    if (brace < bytes.length && bytes[brace] === ch("}")) {
      const text = cut(bytes, valueStart, close);
      const leading = text.length - trimJsWhitespaceStart(text).length;
      const len = trimJsWhitespaceEnd(trimJsWhitespaceStart(text)).length;
      return [[valueStart + leading, valueStart + leading + len], brace + 1];
    }
    limit = close + 1;
  }
}

/** The email address that starts at `beg`. */
function emailAt(bytes: Bytes, beg: usize): ExtensionSpan | null {
  if (beg > 0 && (bytes[beg - 1] === ch("/") || isGfmAtext(bytes[beg - 1]))) return null;
  const end = parseEmailLiteral(bytes, beg);
  if (end === null) return null;
  return new ExtensionSpan(beg, end, EMAIL);
}

/** The start of the text that ends at `end` and could be an email address's name. */
function atextStart(start: SpanStart, end: usize): usize {
  const before = cut(start.content, Math.min(start.from, end), end);
  let count = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    if (!isGfmAtext(before[i])) break;
    count++;
  }
  return end - count;
}

/**
 * The span that contains a byte of `SPAN_BYTES`, in the text of a paragraph, heading or cell.
 * For `canStartWithCheck`, see `Builder.canStartWithCheck`.
 */
function spanAt(start: SpanStart, syntax: Syntax, canStartWithCheck: boolean, memo: Pinned<SpanMemo>): ExtensionSpan | null {
  const { content: bytes, pos: index } = start;
  // micromark-extension-gfm-task-list-item: `[ ]` or `[x]`, followed by whitespace and something else.
  // remark-parse 7, which parses MDX, requires a space or tab after it.
  if (index === 0 && canStartWithCheck && bytes.length >= 4 && bytes[0] === ch("[") && bytes[2] === ch("]")) {
    const value = bytes[1];
    const after = bytes[3];
    if (
      (value === 32 || value === 9 || value === 120 || value === 88) &&
      ((after === 10 && syntax.kind !== SyntaxKind.Mdx) || (isSpace(after) && anyFrom(3, bytes.length, i => !isSpace(bytes[i]))))
    )
      return new ExtensionSpan(0, 3, CHECK);
  }
  if (syntax.kind === SyntaxKind.Plain) return null;
  const isMdx = (syntax as Syntax).kind === SyntaxKind.Mdx;
  const isCommonMark = syntax.kind === SyntaxKind.CommonMark;
  let known: Pinned<SpanMemo> = memo.copy();
  if (known.serial !== start.serial) {
    const pair: [[usize, usize], [usize, usize]] = [
      [0, 0],
      [0, 0],
    ];
    known = new SpanMemo(start.serial, /* noAddress */ [0, 0], /* noLiquidEnd */ [pair[0], pair[1]], /* noBracket */ [0, 0]);
  }
  const byte = bytes[index];
  switch (byte) {
    case ch("$"): {
      // Only a whole run counts. Its first `$` can be escaped.
      // `![` starts an image, whatever follows.
      if (index > 0 && bytes[index - 1] === ch("$")) {
        const to = index - 1;
        let count = 0;
        for (let i = to - 1; i >= 0; i--) {
          if (bytes[i] !== ch("\\")) break;
          count++;
        }
        if (count % 2 === 0) return null;
      }
      let size = 0;
      for (let i = index; i < bytes.length; i++) {
        if (bytes[i] !== ch("$")) break;
        size++;
      }
      const end = isMdx ? findMathEnd(bytes, index) : size < 2 && !isCommonMark ? null : findClosingRun(bytes, index + size, ch("$"), size);
      return end !== null ? new ExtensionSpan(index, end, MATH) : null;
    }
    case ch("["): {
      // `[[target]]`
      const targetStart = index + 2;
      const at = index + 1;
      if (!(at < bytes.length && bytes[at] === ch("[")) || isCommonMark) return null;
      if (index > 0 && bytes[index - 1] === ch("!")) {
        const to = index - 1;
        let count = 0;
        for (let i = to - 1; i >= 0; i--) {
          if (bytes[i] !== ch("\\")) break;
          count++;
        }
        if (count % 2 === 0) return null;
      }
      const [from, until] = known.noBracket;
      const x = addressOfBytes(bytes) + targetStart;
      const isKnown = x >= from && x <= until;
      let targetEnd: usize = isKnown
        ? Math.min(until, addressOfBytes(bytes) + bytes.length) - (addressOfBytes(bytes) + 0)
        : Math.min(targetStart, bytes.length);
      if (targetEnd < bytes.length) {
        const it = bytes[targetEnd];
        if (!(it === 93 || it === 10)) {
          const len = indexOfAny(cut(bytes, targetEnd), letters("]\n"));
          targetEnd = len !== null ? targetEnd + len : bytes.length;
        }
      }
      if (!isKnown) {
        known.noBracket = [addressOfBytes(bytes) + targetStart, addressOfBytes(bytes) + targetEnd];
        memo.become(known.copy());
      } else if (addressOfBytes(bytes) + targetEnd > until) {
        known.noBracket = [known.noBracket[0], addressOfBytes(bytes) + targetEnd];
        memo.become(known.copy());
      }
      if (!startsWithText(cut(bytes, targetEnd), "]]")) return null;
      if (allFrom(targetStart, targetEnd, i => isSpace(bytes[i]))) return null;
      return new ExtensionSpan(index, targetEnd + 2, WIKI_LINK);
    }
    case ch("{"): {
      if (isMdx) {
        const comment = esComment(bytes, index);
        if (comment !== null) {
          const end = comment[1];
          return new ExtensionSpan(index, end, ES_COMMENT);
        }
      }
      const at = index + 1;
      if (at >= bytes.length) return null;
      const c = bytes[at];
      let closing: Bytes;
      let which: usize;
      if (c === ch("{")) {
        closing = letters("}}");
        which = 0;
      } else if (c === ch("%")) {
        closing = letters("%}");
        which = 1;
      } else {
        return null;
      }
      const [from, until] = known.noLiquidEnd[which];
      if (from !== 0 && from <= addressOfBytes(bytes) + index && addressOfBytes(bytes) + bytes.length <= until) return null;
      const len = indexOf(cut(bytes, index + 2), closing);
      if (len === null) {
        known.noLiquidEnd[which] = [addressOfBytes(bytes) + index, addressOfBytes(bytes) + bytes.length];
        memo.become(known.copy());
        return null;
      }
      return new ExtensionSpan(index, index + 2 + len + 2, LIQUID);
    }
  }
  if (start.isAfterOpenBracket) return null;
  switch (byte) {
    case ch("@"):
      return emailAt(bytes, atextStart(start, index));
    case ch(":"): {
      // `http://`, `https://`
      if (!startsWithText(cut(bytes, index + 1), "//")) return null;
      const before = cut(bytes, Math.min(start.from, index), index);
      let found: Bytes | null = null;
      for (const item of [letters("https"), letters("http")] as const) {
        if (before.length >= item.length && eqIgnoreAsciiCase(cut(before, before.length - item.length), item)) {
          found = item;
          break;
        }
      }
      if (found === null) return null;
      const len = found.length;
      const beg = index - len;
      if (beg > 0 && isAsciiLetter(bytes[beg - 1])) return null;
      const end = parseProtocolLiteral(bytes, beg);
      if (end === null) return null;
      return new ExtensionSpan(beg, end, URL);
    }
    case ch("."): {
      // `www.`
      if (index < 3) return null;
      const beg = index - 3;
      const beg2: usize | null = beg >= start.from ? index - 3 : null;
      if (beg2 === null) return null;
      if (!eqIgnoreAsciiCase(cut(bytes, beg2, index), letters("www"))) return null;
      // An email address that starts with it, or has it in its name, takes precedence.
      const x = addressOfBytes(bytes) + beg2;
      if (!(x >= known.noAddress[0] && x < known.noAddress[1])) {
        const nameStart = atextStart(start, beg2);
        let count = 0;
        for (let i = index; i < bytes.length; i++) {
          if (!isGfmAtext(bytes[i])) break;
          count++;
        }
        const nameEnd = index + count;
        if (nameEnd < bytes.length && bytes[nameEnd] === ch("@")) {
          const email = emailAt(bytes, nameStart);
          if (email !== null) return email;
        }
        known.noAddress = [addressOfBytes(bytes) + nameStart, addressOfBytes(bytes) + nameEnd];
        memo.become(known.copy());
      }
      if (beg2 > 0) {
        switch (bytes[beg2 - 1]) {
          case 40:
          case 42:
          case 95:
          case 91:
          case 93:
          case 126:
          case 32:
          case 9:
          case 10:
            break;
          default:
            return null;
        }
      }
      const end = parseWwwLiteral(bytes, beg2);
      if (end === null) return null;
      return new ExtensionSpan(beg2, end, WWW);
    }
  }
  // No autolink literals in what can still become a link's text.
  return null;
}

/** An open container. */
class Open implements Value {
  constructor(
    readonly node: u32,
    /** The line that its last child ends on, for detecting blank lines between children. 0 means it has no child. */
    readonly lastChildLine: u32,
  ) {}

  withLastChildLine(value: u32): Open {
    "use inline";
    return new Open(this.node, value);
  }
}

/** Fenced code or HTML that hasn't been closed. Where it ends depends on what follows. */
class Unended implements Value {
  constructor(
    readonly node: u32,
    readonly isHtml: boolean,
    readonly firstSegment: usize,
  ) {}
}

class Builder implements Value {
  constructor(
    /** The whole text. */
    readonly text: Bytes,
    /** Where the parser's input starts in it. */
    readonly base: u32,
    readonly isMdx: boolean,
    readonly isForOxfmt: boolean,
    readonly hasNul: boolean,
    /** The replacement for a NUL in the tree: U+FFFD, as CommonMark specifies. oxfmt prints the source text. */
    readonly nul: Bytes,
    readonly tree: Pinned<Tree>,
    /** The open containers, root first. */
    readonly open: Inline<Pinned<Vec<Open>>>,
    /** How many of them are block quotes. */
    public openBlockquotes: u32,
    /** The parser's last report about a container, and a leaf block's lines. */
    public source: [u32, u32, u32],
    readonly lines: Inline<Pinned<Vec<VerbatimLine>>>,
    /** The definitions that aren't in the tree yet, by start offset. */
    readonly definitions: Inline<Pinned<Vec<[u32, u32]>>>,
    public nextDefinition: usize,
    public areDefinitionsSorted: boolean,
    readonly segments: Inline<Pinned<Vec<Segment>>>,
    public unended: Unended | null,
    /** The containers that have ended since the last leaf block, each with the start of the line that ended it. */
    readonly ended: Inline<Pinned<Vec<[u32, u32]>>>,
    /** The open nodes extend to the very end of the text: see `Builder.extendsToTheEnd`. */
    public isExtendedToTheEnd: boolean,
    /** The open paragraph, heading or cell, and the open spans in it. */
    readonly spans: Inline<Pinned<Vec<u32>>>,
    /** The parser's last report about a position within a line. */
    public inlineRange: [u32, u32],
    /** Where the opening marker of each of `spans` ends. */
    readonly markerEnds: Inline<Pinned<Vec<u32>>>,
    /** The text that isn't a node yet: its range, its decoded value, and whether that equals the source text. */
    public textRange: [u32, u32] | null,
    readonly textValue: Inline<Pinned<Buf>>,
    public textMatchesSource: boolean,
    /** The text content of the open image. */
    readonly alt: Inline<Pinned<Buf>>,
    /** Where its last part ends. */
    public altEnd: u32,
    /**
     * True if the next text is where a task's `[x]` is looked for: the text of a paragraph that's the first thing in a
     * list item, not counting definitions.
     */
    readonly canStartWithCheck: Aim<boolean>,
    /** The open paragraph starts with one. */
    public startsWithCheck: boolean,
    /**
     * The syntax `leavesParagraph` parses two lines with. If `null`, lines that are paragraph text only because
     * they're indented aren't handled specially.
     */
    readonly twoLines: Syntax | null,
    /** A pending line break. How it's printed depends on the node after it. */
    public guardedBreak: GuardedBreak | null,
    /** For oxfmt: the current line is one that it prints verbatim. */
    public isOnVerbatimLine: boolean,
  ) {}

  /** The end of the line that `offset` is on. */
  lineEnd(this: Pinned<Builder>, offset: u32): u32 {
    "use inline";
    const rest = offset <= this.text.length ? cut(this.text, offset) : NOTHING;
    return (offset + ((indexOfCharUsize(rest, 10) ?? rest.length) >>> 0)) >>> 0;
  }

  /** The column of `offset`. A tab advances to the next multiple of four. */
  column(this: Pinned<Builder>, offset: u32): u32 {
    const start = this.tree.lineStart(offset);
    const before = start <= offset && offset <= this.text.length ? cut(this.text, start, offset) : NOTHING;
    let sum: u32 = 0;
    for (const item of before) sum = item === 9 ? Math.trunc(((sum + 4) >>> 0) / 4) * 4 : (sum + 1) >>> 0;
    return sum;
  }

  /**
   * The start of the `indent` columns of whitespace before `beg`, and how many of those columns are the rest of a
   * tab that starts before that position.
   */
  indentationStart(this: Pinned<Builder>, beg: u32, indent: u32): [u32, u8] {
    if (indent === 0) return [beg, 0];
    if (beg >= indent) {
      const start = beg - indent;
      if (start <= beg && beg <= this.text.length && cut(this.text, start, beg).every(x => x === ch(" "))) return [start, 0];
    }
    const target = Math.max(this.column(beg) - indent, 0);
    const offset = this.tree.lineStart(beg);
    let offset2: u32 = offset;
    let column: u32 = 0;
    while (offset2 < beg && column < target) {
      column = offset2 < this.text.length && this.text[offset2] === 9 ? Math.trunc(((column + 4) >>> 0) / 4) * 4 : (column + 1) >>> 0;
      offset2 = (offset2 + 1) >>> 0;
    }
    return [offset2, Math.min((column - Math.min(target, column)) >>> 0, 3)];
  }

  segment(this: Pinned<Builder>, line: VerbatimLine): Segment {
    "use inline";
    const [start, virtualSpaces]: [u32, u8] = this.indentationStart(line.beg, line.indent);
    return new Segment(start, line.end, virtualSpaces);
  }

  parent(this: Pinned<Builder>): u32 {
    "use inline";
    return this.open.length > 0 ? this.open.room[this.open.length - 1].node : NONE;
  }

  setEnd(this: Pinned<Builder>, node: u32, end: u32): void {
    "use inline";
    const node2 = this.tree.getMut(node);
    if (node2 !== null) node2.end = end;
  }

  isInBlockquote(this: Pinned<Builder>): boolean {
    return this.openBlockquotes > 0;
  }

  /**
   * Adds `node`, which starts at `start`, to the open container. A blank line before it makes a list or an item
   * `spread`.
   */
  append(this: Pinned<Builder>, node: u32, start: u32): void {
    if (this.open.length === 0) return;
    const parent = this.open.room[this.open.length - 1].node;
    const lastChildLine = this.open.room[this.open.length - 1].lastChildLine;
    this.tree.append(parent, node);
    if (lastChildLine > 0 && this.tree.line(start) > (lastChildLine + 1) >>> 0) {
      const parent2 = this.tree.getMut(parent);
      if (parent2 !== null) parent2.spread = true;
    }
  }

  /** Records that the open container's last child ends at `end`. */
  noteChildEnd(this: Pinned<Builder>, end: u32): void {
    const last = this.open.length - 1;
    if (this.open.length > 0) {
      const kind = this.tree.kind(this.open.room[last].node);
      if (kind !== null && (kind === Kind.List || kind === Kind.ListItem)) {
        const next = this.tree.line(end);
        this.open.room[last] = this.open.room[last].withLastChildLine(next);
      }
    }
  }

  /** Adds the definitions that start before `offset` to the open container. */
  addDefinitionsBefore(this: Pinned<Builder>, offset: u32): void {
    // The ones in front of a setext heading were reported first, out of order.
    const old = this.areDefinitionsSorted;
    this.areDefinitionsSorted = true;
    if (!old) sortSliceByKey(this.definitions.all(), it => it[0], u32Cmp);
    for (;;) {
      const at = this.nextDefinition;
      if (at >= this.definitions.length) break;
      const start = this.definitions.room[at][0];
      const node = this.definitions.room[at][1];
      if (start >= offset) break;
      this.nextDefinition++;
      this.endUnended(null);
      this.ended.length = 0;
      this.append(node, start);
      const node2 = this.tree.get(node);
      const end = node2 !== null ? node2.end : start;
      this.noteChildEnd(end);
    }
  }

  addLeaf(this: Pinned<Builder>, kind: Kind, start: u32, end: u32): u32 {
    "use inline";
    this.addDefinitionsBefore(start);
    this.endUnended(null);
    this.ended.length = 0;
    const node = this.tree.add(kind, start, end);
    this.append(node, start);
    this.noteChildEnd(end);
    return node;
  }

  /** The value of a string where escapes and character references are decoded. `null` if it's empty. */
  stringValue(this: Pinned<Builder>, start: u32, end: u32): Str {
    const raw = start <= end && end <= this.text.length ? cut(this.text, start, end) : NOTHING;
    if (raw.length === 0) return STR_NO;
    if (indexOfAny(raw, letters("\\&\u0000")) !== null) {
      return this.tree.owned(out => {
        unescape(raw, out);
      });
    }
    return Str.source(start, end);
  }

  /** Joins the lines `segments[first..]` with line breaks, and removes them from `segments`. */
  joinedValue(this: Pinned<Builder>, first: usize): Str {
    const segments: Lasting<Segment[]> = first <= this.segments.length ? subarray(this.segments.room, first, this.segments.length) : [];
    if (!(segments.length > 0 && segments.length > 0)) return STR_EMPTY;
    const firstSegment = segments[0];
    const lastSegment = segments[segments.length - 1];
    // Nothing was stripped from the lines, so the value is a plain range of the text.
    const holds =
      segments.every(x => x.virtualSpaces === 0) &&
      holdsFor(Math.min(segments.length, segments.length - 1), count =>
        allFrom(0, count, i => (segments[i].end + 1) >>> 0 === segments[1 + i].start),
      );
    const isPlain2 =
      holds &&
      firstSegment.start <= lastSegment.end &&
      !(
        this.hasNul &&
        containsChar(
          firstSegment.start <= lastSegment.end && lastSegment.end <= this.text.length
            ? cut(this.text, firstSegment.start, lastSegment.end)
            : NOTHING,
          0,
        )
      );
    let value: Str;
    if (isPlain2) {
      value = Str.source(firstSegment.start, lastSegment.end);
    } else {
      const { text, nul } = this;
      value = this.tree.owned(out => {
        for (let index = 0; index < segments.length; index++) {
          const segment = segments[index];
          if (index > 0) out.push(10);
          const count = segment.virtualSpaces;
          for (let i = 0; i < count; i++) out.push(ch(" "));
          const line = segment.start <= segment.end && segment.end <= text.length ? cut(text, segment.start, segment.end) : NOTHING;
          pushWithoutNul(line, nul, out);
        }
      });
    }
    this.segments.truncate(first);
    return value;
  }

  /**
   * micromark treats what follows the text's last line break as a line. Lists continue onto it, block quotes don't.
   * So unclosed code and HTML, and the lists they're in, include that line break.
   */
  extendsToTheEnd(this: Pinned<Builder>, lastLineEnd: u32): boolean {
    "use inline";
    return lastLineEnd + 1 === this.text.length && !this.isInBlockquote();
  }

  /**
   * If `lineStart` is set, the line that starts there has a container's marker, which ends the code or HTML. By
   * then the node has already taken the line break before it.
   */
  endUnended(this: Pinned<Builder>, lineStart: u32 | null): void {
    const old = this.unended;
    this.unended = null;
    if (old === null) return;
    const { node, isHtml, firstSegment } = old;
    const end = lineStart ?? (lineStart === null && this.isExtendedToTheEnd ? this.text.length >>> 0 : null);
    if (end !== null) {
      this.segments.push(new Segment(end, end, 0));
      this.setEnd(node, end);
    }
    // Without a closing fence, the line break at the end isn't part of the value.
    if (!isHtml) {
      const it =
        firstSegment <= this.segments.length
          ? this.segments.length - firstSegment > 0
            ? this.segments.room[this.segments.length - 1]
            : null
          : null;
      if (it !== null && it.start === it.end && it.virtualSpaces === 0) this.segments.length > 0 ? this.segments.pop() : null;
    }
    const value = this.joinedValue(firstSegment);
    const node2 = this.tree.getMut(node);
    if (node2 !== null) node2.value = value;
  }

  /** A paragraph, or a setext heading of depth `setextDepth`. */
  paragraph(this: Pinned<Builder>, lines: Lasting<VerbatimLine[]>, setextDepth: u32 | null): void {
    const all = pinned(new Vec<VerbatimLine>());
    for (const line of lines) {
      if (line.beg > line.end) continue;
      all.push(line);
    }
    let allLines = all.all();
    const left = allLines;
    if (left.length > 0) allLines = subarray(left, 1);
    if (left.length === 0) return;
    const first = left[0];
    const ref: Gc<Ref<Lasting<VerbatimLine[]>>> = new Ref<Lasting<VerbatimLine[]>>(allLines);
    const refLeft = ref.value;
    if (refLeft.length > 0) ref.value = subarray(refLeft, 0, refLeft.length - 1);
    const last = refLeft.length > 0 ? refLeft[refLeft.length - 1] : first;
    let node: u32;
    if (setextDepth === null) {
      const end = this.lineEnd(last.end);
      node = this.addLeaf(Kind.Paragraph, first.beg, end);
    } else {
      this.addDefinitionsBefore(first.beg);
      // The heading starts where the definitions right before it start.
      let start: u32 = first.beg;
      const parent = this.tree.get(this.parent());
      let previous: u32 = parent !== null ? parent.lastChild : NONE;
      for (;;) {
        const definition = this.tree.get(previous);
        if (!(definition !== null && definition.kind === Kind.Definition)) break;
        if ((this.tree.line(definition.end) + 1) >>> 0 !== this.tree.line(start)) break;
        start = definition.start;
        previous = definition.previous;
      }
      const end = this.lineEnd((this.lineEnd(last.end) + 1) >>> 0);
      const node2 = this.addLeaf(Kind.Heading, first.beg, end);
      const node3 = this.tree.getMut(node2);
      if (node3 !== null) {
        node3.start = start;
        node3.number = setextDepth;
      }
      node = node2;
    }
    this.spans.push(node);
    aim<boolean>(this.canStartWithCheck, setextDepth === null && this.isFirstContentOfItem(node));
  }

  isFirstContentOfItem(this: Pinned<Builder>, paragraph: u32): boolean {
    if (this.tree.kind(this.parent()) !== Kind.ListItem) return false;
    const node = this.tree.get(paragraph);
    let previous: u32 = node !== null ? node.previous : NONE;
    for (;;) {
      const sibling = this.tree.get(previous);
      if (sibling === null) break;
      if (sibling.kind !== Kind.Definition) return false;
      previous = sibling.previous;
    }
    return true;
  }

  /** mdast-util-gfm-task-list-item: the first whitespace character after `[x]` isn't part of the paragraph. */
  stripSpaceAfterCheck(this: Pinned<Builder>, paragraph: u32): void {
    const node = this.tree.get(paragraph);
    const head = node !== null ? node.firstChild : NONE;
    const node2 = this.tree.get(head);
    if (!(node2 !== null && node2.kind === Kind.Text)) return;
    const { value, start } = node2;
    const all = this.tree.str(this.text, value);
    const rest = pinned(Buf.of(1 <= all.length ? cut(all, 1) : NOTHING));
    if (rest.length === 0) {
      this.tree.detach(head);
      return;
    }
    const rest2 = this.tree.owned(out => {
      out.add(rest.bytes());
    });
    const head2 = this.tree.getMut(head);
    if (head2 !== null) {
      head2.value = rest2;
      head2.start = (start + 1) >>> 0;
    }
    const paragraph2 = this.tree.getMut(paragraph);
    if (paragraph2 !== null) paragraph2.start = (start + 1) >>> 0;
  }

  atxHeading(this: Pinned<Builder>, line: VerbatimLine, depth: u32): void {
    let markerEnd: u32 = line.beg;
    while (markerEnd > 0 && isSpace(this.text[markerEnd - 1])) markerEnd = (markerEnd - 1) >>> 0;
    const end = this.lineEnd(line.end);
    const node = this.addLeaf(Kind.Heading, Math.max(markerEnd - depth, 0), end);
    const node2 = this.tree.getMut(node);
    if (node2 !== null) node2.number = depth;
    this.spans.push(node);
  }

  /** `infoStart` is where the text after the opening fence starts. */
  fencedCode(this: Pinned<Builder>, lines: Lasting<VerbatimLine[]>, infoStart: u32, isClosed: boolean): void {
    let fenceEnd: u32 = infoStart;
    while (fenceEnd > 0 && isSpace(this.text[fenceEnd - 1])) fenceEnd = (fenceEnd - 1) >>> 0;
    const marker = this.text[Math.max(fenceEnd - 1, 0)];
    let start: u32 = fenceEnd;
    while (start > 0 && this.text[start - 1] === marker) start = (start - 1) >>> 0;
    const infoEnd = this.lineEnd(infoStart);
    const lastLineEnd = lines.length > 0 ? lines[lines.length - 1].end : infoEnd;
    const end = isClosed ? this.lineEnd((lastLineEnd + 1) >>> 0) : lastLineEnd;
    const kind = marker === ch("$") ? Kind.Math : Kind.Code;
    const node = this.addLeaf(kind, start, end);
    const info = cut(this.text, infoStart, infoEnd);
    const kind2 = kind as Kind;
    let x: usize;
    if (kind2 === Kind.Code) {
      let count = 0;
      for (const item of info) {
        if (isSpace(item)) break;
        count++;
      }
      x = count;
    } else {
      x = 0;
    }
    const langLen = x >>> 0;
    let count = 0;
    for (let i = langLen; i < info.length; i++) {
      if (!isSpace(info[i])) break;
      count++;
    }
    const whitespaceLen = count >>> 0;
    const lang = this.stringValue(infoStart, (infoStart + langLen) >>> 0);
    const meta = this.stringValue((((infoStart + langLen) >>> 0) + whitespaceLen) >>> 0, infoEnd);
    const node2 = this.tree.getMut(node);
    if (node2 !== null) {
      node2.second = lang;
      node2.third = meta;
    }
    const firstSegment = this.segments.length;
    for (const line of lines) {
      const segment = this.segment(line);
      this.segments.push(segment);
    }
    if (isClosed) {
      const value = this.joinedValue(firstSegment);
      const node2 = this.tree.getMut(node);
      if (node2 !== null) node2.value = value;
      return;
    }
    this.isExtendedToTheEnd = this.extendsToTheEnd(lastLineEnd);
    this.unended = new Unended(node, false, firstSegment);
  }

  indentedCode(this: Pinned<Builder>, lines: Lasting<VerbatimLine[]>): void {
    if (lines.length === 0) return;
    const first = lines[0];
    // At the end of a line, micromark checks if that same line, not the next one, continues without its containers'
    // markers. So code that starts on the line that ends a container ends with that line.
    const lineStart = this.tree.lineStart(first.beg);
    if (lines.length > 1 && !this.isForOxfmt && this.ended.all().some(x => x[1] === lineStart)) {
      this.indentedCode(subarray(lines, 0, 1));
      let count = 0;
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (line.beg < line.end) break;
        count++;
      }
      this.indentedCode(subarray(lines, 1 + count));
      return;
    }
    const start = this.indentationStart(first.beg, (first.indent + 4) >>> 0)[0];
    // A blank line that is indented enough is part of the code, even at its end.
    const codeColumn = Math.max(this.column(first.beg) - first.indent, 0);
    const x = lastPositionFrom(0, lines.length, i => {
      const line = lines[i];
      return line.beg < line.end || this.column(line.end) >= codeColumn;
    });
    const count = x !== null ? x + 1 : 1;
    const lines2 = subarray(lines, 0, count);
    const end = lines2.length > 0 ? lines2[lines2.length - 1].end : first.end;
    const node = this.addLeaf(Kind.Code, start, end);
    const firstSegment = this.segments.length;
    for (const line of lines2) {
      const segment = this.segment(line);
      this.segments.push(segment);
    }
    // A line break at the end isn't part of the value.
    const holds =
      count > 1 &&
      this.segments.length > 0 &&
      holdsFor(this.segments.room[this.segments.length - 1], it => it.start === it.end && it.virtualSpaces === 0);
    if (holds) this.segments.length > 0 ? this.segments.pop() : null;
    const value = this.joinedValue(firstSegment);
    const node2 = this.tree.getMut(node);
    if (node2 !== null) {
      node2.value = value;
      node2.number = bitOf(this.isForOxfmt);
    }
  }

  /** A block that `liquidEnd` or `esSyntaxEnd` found. */
  extension(this: Pinned<Builder>, line: VerbatimLine): void {
    const source = line.beg <= line.end && line.end <= this.text.length ? cut(this.text, line.beg, line.end) : NOTHING;
    let kind: Kind;
    let len: usize;
    if (source.length > 0 && source[0] === ch("i")) {
      kind = Kind.Import;
      len = source.length;
    } else if (source.length > 0 && source[0] === ch("e")) {
      kind = Kind.Export;
      len = source.length;
    } else {
      const x = source.length;
      let count = 0;
      for (let i = source.length - 1; i >= 0; i--) {
        if (!isSpace(source[i])) break;
        count++;
      }
      kind = Kind.LiquidNode;
      len = x - count;
    }
    const end = (line.beg + (len >>> 0)) >>> 0;
    const node = this.addLeaf(kind, line.beg, end);
    const node2 = this.tree.getMut(node);
    if (node2 !== null) node2.value = Str.source(line.beg, end);
  }

  html(this: Pinned<Builder>, lines: Lasting<VerbatimLine[]>, isUnended: boolean, isEndedByText: boolean): void {
    if (!(lines.length > 0 && lines.length > 0)) return;
    const first = lines[0];
    const last = lines[lines.length - 1];
    const start = this.indentationStart(first.beg, first.indent)[0];
    const node = this.addLeaf(Kind.Html, start, last.end);
    const node2 = this.tree.getMut(node);
    if (node2 !== null) node2.number = bitOf(isEndedByText && this.isForOxfmt);
    const firstSegment = this.segments.length;
    for (const line of lines) {
      const segment = this.segment(line);
      this.segments.push(segment);
    }
    if (isUnended) {
      this.isExtendedToTheEnd = this.extendsToTheEnd(last.end);
      this.unended = new Unended(node, true, firstSegment);
      return;
    }
    const value = this.joinedValue(firstSegment);
    const node3 = this.tree.getMut(node);
    if (node3 !== null) node3.value = value;
  }

  table(this: Pinned<Builder>, lines: Lasting<VerbatimLine[]>): void {
    if (!(lines.length > 0 && lines.length > 0)) return;
    const head = lines[0];
    const last = lines[lines.length - 1];
    const end = this.lineEnd(last.end);
    const node = this.addLeaf(Kind.Table, head.beg, end);
    const firstAlign = this.tree.aligns.length;
    const node2 = this.tree.getMut(node);
    if (node2 !== null) node2.firstAlign = firstAlign;
    this.spans.push(node);
  }

  tableRow(this: Pinned<Builder>): void {
    const start = this.inlineRange[0];
    const end = this.lineEnd(this.inlineRange[1]);
    const row = this.tree.add(Kind.TableRow, start, end);
    this.tree.append(this.spans.length > 0 ? this.spans.room[this.spans.length - 1] : NONE, row);
    this.spans.push(row);
  }

  /**
   * A cell includes the pipe before it. The first cell also includes what's before it in the row, and the last
   * what's after it.
   */
  tableCell(this: Pinned<Builder>, align: Align | null): void {
    const row = this.spans.length > 0 ? this.spans.room[this.spans.length - 1] : NONE;
    const row2 = this.tree.get(row);
    const start = row2 !== null && row2.firstChild === NONE ? row2.start : Math.max(this.inlineRange[0] - 1, 0);
    const cell = this.tree.add(Kind.TableCell, start, this.inlineRange[1]);
    this.tree.append(row, cell);
    this.spans.push(cell);
    if (align !== null) {
      this.tree.aligns.push(align);
      const node = this.tree.get(row);
      const table = node !== null ? node.parent : NONE;
      const table2 = this.tree.getMut(table);
      if (table2 !== null) table2.number = (table2.number + 1) >>> 0;
    }
  }

  endTableRow(this: Pinned<Builder>): void {
    const x = this.spans.length > 0 ? this.spans.pop() : null;
    const row = x ?? NONE;
    const node = this.tree.get(row);
    if (node === null) return;
    const { start, end, lastChild } = node;
    // A row that's only a pipe still has a cell.
    if (lastChild === NONE) {
      const cell = this.tree.add(Kind.TableCell, start, end);
      this.tree.append(row, cell);
      return;
    }
    this.setEnd(lastChild, end);
  }

  /**
   * The start of the content of the item whose marker ends at `markerEnd`: after one to four columns of whitespace.
   * If there are more, the rest is indented code. If nothing follows, the whitespace isn't part of it.
   */
  itemContentStart(this: Pinned<Builder>, markerEnd: u32): u32 {
    const lineEnd = this.lineEnd(markerEnd);
    const rest = cut(this.text, markerEnd, lineEnd);
    let count = 0;
    for (const item of rest) {
      if (!isSpace(item)) break;
      count++;
    }
    if (count === rest.length) return markerEnd;
    const start = this.column(markerEnd);
    const width = (this.column((markerEnd + (count >>> 0)) >>> 0) - start) >>> 0;
    if (width <= 4) return (markerEnd + (count >>> 0)) >>> 0;
    return (markerEnd + 1) >>> 0;
  }

  /**
   * Called when a container starts whose marker is at `marker`, after `indent` columns of whitespace.
   * `isNextItem` means it's the next item of the open list.
   */
  beforeContainer(this: Pinned<Builder>, marker: u32, indent: u32, markerEnd: u32, isNextItem: boolean): void {
    this.addDefinitionsBefore(marker);
    const lineStart = this.tree.lineStart(marker);
    const ended = pinned(this.ended.taken());
    const takesLineBreak = this.unended !== null && ended.length !== 0 && ended.all().every(x => x[1] === lineStart);
    this.endUnended(takesLineBreak ? lineStart : null);
    if (isNextItem) {
      // With no line break between them, mdast-util-from-markdown ends an item where the next item's marker ends.
      if (takesLineBreak) {
        const previousItem = ended.length > 0 ? ended.room[ended.length - 1][0] : NONE;
        const all = ended.all();
        for (const [node] of all) this.setEnd(node, lineStart);
        this.setEnd(previousItem, this.itemContentStart(markerEnd));
      }
      return;
    }
    // micromark ends the containers here, and then moves their ends back over line breaks and indentation. A block
    // quote's marker blocks that.
    if (takesLineBreak || this.isInBlockquote()) {
      const end = this.indentationStart(marker, indent)[0];
      for (const item of ended.all()) {
        if (item[1] !== lineStart) continue;
        const node = item[0];
        if (takesLineBreak || this.tree.kind(node) !== Kind.ListItem) this.setEnd(node, end);
      }
    }
  }

  enterContainer(this: Pinned<Builder>, kind: Kind, start: u32, end: u32): u32 {
    const node = this.tree.add(kind, start, end);
    this.append(node, start);
    this.openBlockquotes = (this.openBlockquotes + bitOf(kind === Kind.Blockquote)) >>> 0;
    this.open.push(new Open(node, 0));
    return node;
  }

  leaveContainer(this: Pinned<Builder>): void {
    const [endedBy, end, isEndedByColons] = this.source;
    this.addDefinitionsBefore(end);
    if (this.open.length === 0) return;
    const open = this.open.pop();
    const node = open.node;
    const more = bitOf(this.tree.kind(node) === Kind.Blockquote);
    this.openBlockquotes = (this.openBlockquotes - more) >>> 0;
    if (isEndedByColons !== 0 && this.tree.kind(node) === Kind.Directive) {
      const lineEnd = this.lineEnd(endedBy);
      const line = endedBy <= lineEnd && lineEnd <= this.text.length ? cut(this.text, endedBy, lineEnd) : NOTHING;
      const colons = (indexOfCharUsize(line, ch(":")) ?? 0) >>> 0;
      const node2 = this.tree.getMut(node);
      if (node2 !== null) node2.second = Str.source((endedBy + colons) >>> 0, lineEnd);
      this.noteChildEnd(lineEnd);
      this.setEnd(node, lineEnd);
      return;
    }
    this.noteChildEnd(end);
    const len = this.text.length >>> 0;
    const endedBy2 =
      endedBy === 0xffffffff && this.text.length > 0 && this.text[this.text.length - 1] === 10
        ? len
        : endedBy === 0xffffffff
          ? (len + 1) >>> 0
          : endedBy;
    let nodeEnd: u32 = end;
    // An empty line with a block quote's marker belongs to the lists in the quote, but not to their items.
    if (this.tree.kind(node) !== Kind.ListItem && this.tree.kind(node) !== Kind.Blockquote && this.isInBlockquote())
      nodeEnd = Math.max(nodeEnd, (endedBy2 - 1) >>> 0);
    if (this.isExtendedToTheEnd) nodeEnd = len;
    this.setEnd(node, nodeEnd);
    this.ended.push([node, endedBy2]);
  }

  /**
   * The source text from `start` to `end` in the open block, without what precedes its lines in the file, except
   * their indentation.
   */
  pushContentBetween(this: Pinned<Builder>, start: u32, end: u32, out: Pinned<Buf>): void {
    let from: u32 = start;
    for (;;) {
      const rest: Bytes = from <= end && end <= this.text.length ? cut(this.text, from, end) : NOTHING;
      const len = indexOfCharUsize(rest, 10) ?? rest.length;
      const lineEnd = (from + (len >>> 0)) >>> 0;
      out.add(from <= lineEnd && lineEnd <= this.text.length ? cut(this.text, from, lineEnd) : NOTHING);
      const next = partitionPoint(this.lines.room, 0, this.lines.length, line => line.beg <= lineEnd);
      if (!(next < this.lines.length && lineEnd < end)) return;
      const line = this.lines.room[next];
      out.push(10);
      from = this.indentationStart(line.beg, line.indent)[0];
    }
  }

  isOnOneLine(this: Pinned<Builder>, start: u32, end: u32): boolean {
    return start <= end && end <= this.text.length && !containsChar(cut(this.text, start, end), 10);
  }

  /** The string from `start` to `end`, not decoded. */
  raw(this: Pinned<Builder>, start: u32, end: u32): Str {
    if (this.isOnOneLine(start, end) && !(this.hasNul && containsChar(cut(this.text, start, end), 0))) return Str.source(start, end);
    const bytes = pinned(new Buf());
    this.pushContentBetween(start, end, bytes);
    const nul = this.nul;
    return this.tree.owned(out => {
      pushWithoutNul(bytes.bytes(), nul, out);
    });
  }

  /** `bytes` with backslash escapes and character references decoded. */
  decoded(this: Pinned<Builder>, bytes: Bytes): Str {
    const nul = this.nul;
    return this.tree.owned(out => {
      const decoded = pinned(new Buf());
      unescape(bytes, decoded);
      pushWithoutNul(decoded.bytes(), nul, out);
    });
  }

  title(this: Pinned<Builder>, raw: Bytes): Str {
    const nul = this.nul;
    return this.tree.owned(out => {
      const title = pinned(new Buf());
      pushTitle(raw, title);
      pushWithoutNul(title.bytes(), nul, out);
    });
  }

  /** The `label` and `identifier` of a reference whose label spans `start` to `end`. */
  label(this: Pinned<Builder>, start: u32, end: u32): [Str, Str] {
    const bytes = pinned(new Buf());
    this.pushContentBetween(start, end, bytes);
    const normalized = pinned(normalizeIdentifier(bytes.bytes()));
    return [
      this.decoded(bytes.bytes()),
      this.tree.owned(out => {
        pushLowercase(normalized.bytes(), out);
      }),
    ];
  }

  /**
   * The value of code or math between its fences: one space is stripped from each end if both ends have one and
   * there's something else between them.
   */
  codeValue(this: Pinned<Builder>, start: u32, end: u32): Str {
    const end2 = Math.max(end, start);
    const isOnOneLine = this.isOnOneLine(start, end2);
    const joined = pinned(new Buf());
    let bytes: Bytes;
    if (isOnOneLine) {
      bytes = cut(this.text, start, end2);
    } else {
      this.pushContentBetween(start, end2, joined);
      bytes = joined.bytes();
    }
    const holds = bytes.length >= 2 && holdsFor(bytes[0], byte => byte === 32 || byte === 10);
    const padding = bitOf(
      holds && holdsFor(bytes[bytes.length - 1], byte => byte === 32 || byte === 10) && bytes.some(x => !(x === 32 || x === 10)),
    );
    const code = cut(bytes, padding, bytes.length - padding);
    // In a table, `\|` is a pipe.
    const isInCell = this.spans.all().some(x => this.tree.kind(x) === Kind.TableCell);
    if (!this.isMdx && isInCell && contains(code, letters("\\|"))) {
      return this.tree.owned(out => {
        let rest = code;
        for (;;) {
          const at = indexOf(rest, letters("\\|"));
          if (at === null) break;
          out.add(cut(rest, 0, at));
          out.push(ch("|"));
          rest = cut(rest, at + 2);
        }
        out.add(rest);
      });
    }
    if (isOnOneLine && !(this.hasNul && containsChar(code, 0))) return Str.source((start + padding) >>> 0, (end2 - padding) >>> 0);
    const nul = this.nul;
    return this.tree.owned(out => {
      pushWithoutNul(code, nul, out);
    });
  }

  isInImage(this: Pinned<Builder>): boolean {
    if (this.spans.length === 0) return false;
    const it = this.spans.room[this.spans.length - 1];
    const kind = this.tree.kind(it);
    return kind !== null && (kind === Kind.Image || kind === Kind.ImageReference);
  }

  /** Turns the pending text into a node. */
  endText(this: Pinned<Builder>): void {
    const old = this.textRange;
    this.textRange = null;
    if (old === null) return;
    const [start, end] = old;
    let value: Str;
    if (this.textMatchesSource) {
      value = Str.source(start, end);
    } else {
      const textValue = this.textValue;
      value = this.tree.owned(out => {
        out.add(textValue.bytes());
      });
    }
    this.textValue.length = 0;
    const node = this.tree.add(Kind.Text, start, end);
    const node2 = this.tree.getMut(node);
    if (node2 !== null) node2.value = value;
    this.tree.append(this.spans.length > 0 ? this.spans.room[this.spans.length - 1] : NONE, node);
  }

  /** From here on the pending text differs from the source, and `textValue` holds it. */
  copyText(this: Pinned<Builder>): void {
    const textRange = this.textRange;
    if (textRange !== null) {
      const [start, end] = textRange;
      if (this.textMatchesSource) {
        const text = this.text;
        this.textValue.add(cut(text, start, end));
      }
    }
    this.textMatchesSource = false;
  }

  /** `value` is the decoded form of the source text at `this.inlineRange`. */
  addText(this: Pinned<Builder>, value: Bytes, matchesSource: boolean): void {
    const [start, end] = this.inlineRange;
    const textRange = this.textRange;
    if (textRange !== null) {
      const [from, to] = textRange;
      if (!(this.textMatchesSource && matchesSource && to === start)) {
        this.copyText();
        this.textValue.add(value);
      }
      this.textRange = [from, end];
      return;
    }
    this.textRange = [start, end];
    this.textMatchesSource = matchesSource;
    if (!matchesSource) this.textValue.add(value);
  }

  /** The line break at `this.inlineRange`, if how it's printed depends on what follows it. */
  withGuardedBreak(this: Pinned<Builder>, kind: LineBreak): GuardedBreak | null {
    if (this.twoLines === null) return null;
    const next = partitionPoint(this.lines.room, 0, this.lines.length, line => line.beg <= this.inlineRange[0]);
    if (next < 1) return null;
    const at = next - 1;
    if (at >= this.lines.length) return null;
    if (next >= this.lines.length) return null;
    const above = this.lines.room[at];
    const line = this.lines.room[next];
    if (!(line.beg <= line.end && line.end <= this.text.length)) return null;
    const lineText = cut(this.text, line.beg, line.end);
    if (lineText.length === 0) return null;
    const x = lineText[0];
    let mayStartBlock: boolean;
    switch (x) {
      case 62:
      case 61:
      case 45:
      case 42:
      case 95:
      case 43:
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
      case 35:
      case 96:
      case 126:
      case 60:
      case 36:
      case 123:
      case 58:
      case 91:
      case 124:
        mayStartBlock = true;
        break;
      default:
        mayStartBlock = false;
    }
    // oxfmt's `may_open_block`
    if (!mayStartBlock || (line.indent < 4 && !looksLikeDelimiterRow(lineText))) {
      this.isOnVerbatimLine = isLineShapeStart(lineText);
      return null;
    }
    // Prettier escapes these or keeps them off the start of a line, and so does this printer.
    if (!this.isForOxfmt) {
      let count = 0;
      for (const item of lineText) {
        if (isSpace(item)) break;
        count++;
      }
      const word = cut(lineText, 0, count);
      const marks = trimAsciiEnd(lineText);
      if (Printer.mayStartBlock(word) || marks.every(x => x === ch("=")) || marks.every(x => x === ch("-"))) return null;
    }
    return new GuardedBreak(/* breakRange */ this.inlineRange, kind, [above.beg, above.end], [line.beg, line.end]);
  }

  /** `follower` comes next, which settles how the line break before it is printed. */
  endGuardedBreak(this: Pinned<Builder>, follower: Follower): void {
    const it = this.guardedBreak;
    this.guardedBreak = null;
    const twoLines = this.twoLines;
    if (!(it !== null && twoLines !== null)) return;
    const text = this.text;
    const [from, to] = it.line;
    const line = from <= to && to <= text.length ? cut(text, from, to) : NOTHING;
    let printed: Pinned<Buf>;
    let line2: Bytes;
    if (follower === Follower.Code) {
      const from2 = it.line[0];
      const rest = from2 <= text.length ? cut(text, from2) : NOTHING;
      printed = withPrintedBackticks(rest, line.length);
      line2 = printed.bytes();
    } else {
      line2 = line;
    }
    const isVerbatimLine =
      isLineShapeStart(line2) ||
      (follower === Follower.Text && (startsWithText(line2, "```") || startsWithText(line2, "~~~") || startsWithText(line2, "$$")));
    const isHard = it.kind.kind === LineBreakKind.Hard;
    // Only oxfmt prints some lines verbatim.
    const stays = isHard || (this.isForOxfmt && (this.isOnVerbatimLine || isVerbatimLine));
    this.isOnVerbatimLine = isVerbatimLine;
    // After a line break that stays, the line above isn't considered.
    let above: Bytes | null;
    if (!stays) {
      const [from2, to] = it.above;
      above = from2 <= to && to <= text.length ? cut(text, from2, to) : NOTHING;
    } else {
      above = null;
    }
    const endsParagraph = leavesParagraph(above, line2, twoLines);
    const kind = it.kind;
    if (kind.kind === LineBreakKind.Soft) {
      const matchesSource = kind.matchesSource;
      // A line that looks like a setext underline is escaped.
      const marks: Bytes = trimAsciiEnd(line2);
      const isUnderline = marks.every(x => x === ch("=")) || marks.every(x => x === ch("-"));
      const savedRange = this.inlineRange;
      this.inlineRange = it.breakRange;
      if (endsParagraph && !stays && !isUnderline) {
        // Words are sliced from the source text, which has a line break here.
        this.addVerbatimSpaces(letters(" "));
      } else {
        this.addText(letters("\n"), matchesSource);
      }
      this.inlineRange = savedRange;
    }
    if (endsParagraph && stays && (follower === Follower.Text || follower === Follower.Verbatim)) {
      const savedRange = this.inlineRange;
      this.inlineRange = [savedRange[0], savedRange[0]];
      this.addVerbatimSpaces(letters("    "));
      this.inlineRange = savedRange;
    }
  }

  /** `spaces`, printed verbatim. */
  addVerbatimSpaces(this: Pinned<Builder>, spaces: Bytes): void {
    const node = this.addSpan(Kind.Html);
    const value = this.tree.owned(out => {
      out.add(spaces);
    });
    const node2 = this.tree.getMut(node);
    if (node2 !== null) {
      node2.value = value;
    }
  }

  addSpan(this: Pinned<Builder>, kind: Kind): u32 {
    this.endText();
    const node = this.tree.add(kind, this.inlineRange[0], this.inlineRange[1]);
    this.tree.append(this.spans.length > 0 ? this.spans.room[this.spans.length - 1] : NONE, node);
    return node;
  }

  /** A node that starts with the marker at `self.inline_range`. */
  enter(this: Pinned<Builder>, kind: Kind): u32 {
    "use inline";
    const node = this.addSpan(kind);
    this.spans.push(node);
    this.markerEnds.push(this.inlineRange[1]);
    return node;
  }

  /** An autolink literal or an email address. */
  literalAutolink(this: Pinned<Builder>, prefix: Bytes, content: Bytes): void {
    if (this.isInImage()) {
      this.alt.add(content);
      return;
    }
    const [start, end] = this.inlineRange;
    const node = this.addSpan(Kind.Link);
    const text = this.tree.add(Kind.Text, start, end);
    this.tree.append(node, text);
    const value = this.raw(start, end);
    const nul = this.nul;
    const url =
      prefix.length === 0
        ? value
        : this.tree.owned(out => {
            out.add(prefix);
            pushWithoutNul(content, nul, out);
          });
    const text2 = this.tree.getMut(text);
    if (text2 !== null) text2.value = value;
    const node2 = this.tree.getMut(node);
    if (node2 !== null) {
      node2.value = url;
    }
  }

  wantsSource(this: Pinned<Builder>): boolean {
    return true;
  }

  lineStarts(this: Pinned<Builder>, starts: Lasting<u32[]>): void {
    const base = this.base;
    for (const start of starts) {
      this.tree.lineStarts.push((start + base) >>> 0);
    }
    // What follows the last line break is also a line, an empty one.
    if (this.text.length === 0 || endsWithText(this.text, "\n")) {
      this.tree.lineStarts.push(this.text.length >>> 0);
    }
  }

  containerSource(this: Pinned<Builder>, beg: u32, end: u32, indent: u32): void {
    "use inline";
    const beg2 = beg === 0xffffffff ? beg : (beg + this.base) >>> 0;
    this.source = [beg2, (end + this.base) >>> 0, indent];
  }

  leafSource(this: Pinned<Builder>, blockType: BlockType, lines: Lasting<VerbatimLine[]>): boolean {
    this.lines.length = 0;
    const base = this.base;
    for (const line of lines) {
      if (line.beg > line.end) continue;
      this.lines.push(new VerbatimLine((line.beg + base) >>> 0, (line.end + base) >>> 0, line.indent));
    }
    if (blockType === BlockType.Code || blockType === BlockType.Html || blockType === BlockType.Hr) return true;
    return false;
  }

  inlineSource(this: Pinned<Builder>, beg: u32, end: u32): void {
    "use inline";
    this.inlineRange = [(beg + this.base) >>> 0, (end + this.base) >>> 0];
  }

  definition(this: Pinned<Builder>, definition: Pinned<Definition>): void {
    const start = (definition.beg + this.base) >>> 0;
    const end = (definition.end + this.base) >>> 0;
    const node = this.tree.add(Kind.Definition, start, end);
    // Including the indentation of its continuation lines.
    const labelWithIndentation = pinned(new Buf());
    let rawLabel = definition.label;
    if (containsChar(rawLabel, 10)) {
      const iterator = split(rawLabel, letters("\n"));
      let count = 0;
      for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
        const i = count++;
        if (i > 0 && i < definition.lines.length) {
          const line = definition.lines[i];
          const beg = (line.beg + this.base) >>> 0;
          const indentationStart = this.indentationStart(beg, line.indent)[0];
          labelWithIndentation.push(10);
          labelWithIndentation.add(indentationStart <= beg && beg <= this.text.length ? cut(this.text, indentationStart, beg) : NOTHING);
        }
        labelWithIndentation.add(part);
      }
      rawLabel = labelWithIndentation.bytes();
    }
    const normalized = pinned(normalizeIdentifier(rawLabel));
    const identifier = this.tree.owned(out => {
      pushLowercase(normalized.bytes(), out);
    });
    const label = this.decoded(rawLabel);
    const url = this.decoded(definition.dest);
    const title = definition.title.length === 0 ? STR_NO : this.title(definition.title);
    const node2 = this.tree.getMut(node);
    if (node2 !== null) {
      node2.identifier = identifier;
      node2.third = label;
      node2.value = url;
      node2.second = title;
    }
    this.definitions.push([start, node]);
  }

  enterBlock(this: Pinned<Builder>, blockType: BlockType, data: u32, flags: u32): true | ThrownParserParserError {
    const [marker, markerEnd, indent] = this.source;
    const lines = pinned(this.lines.taken());
    switch (blockType) {
      case BlockType.Doc:
        break;
      case BlockType.Quote:
        if ((flags & BLOCK_FOOTNOTE) !== 0) {
          this.beforeContainer(marker, indent, markerEnd, false);
          const node = this.enterContainer(Kind.FootnoteDefinition, marker, markerEnd);
          const labelStart = (marker + 2) >>> 0;
          const labelEnd = Math.max(markerEnd - 2, 0);
          const raw = labelStart <= labelEnd && labelEnd <= this.text.length ? cut(this.text, labelStart, labelEnd) : NOTHING;
          const identifier = pinned(normalizeIdentifier(raw));
          const lowercase = this.tree.owned(out => {
            pushLowercase(identifier.bytes(), out);
          });
          const label =
            indexOfAny(raw, letters("\\&")) !== null
              ? this.tree.owned(out => {
                  unescape(raw, out);
                })
              : Str.source(labelStart, labelEnd);
          const node2 = this.tree.getMut(node);
          if (node2 !== null) {
            node2.value = label;
            node2.identifier = lowercase;
          }
          break;
        }
        if ((flags & BLOCK_DIRECTIVE) !== 0) {
          this.beforeContainer(marker, indent, markerEnd, false);
          const node = this.enterContainer(Kind.Directive, marker, markerEnd);
          const node2 = this.tree.getMut(node);
          if (node2 !== null) {
            node2.value = Str.source(marker, markerEnd);
            node2.second = STR_NO;
          }
          break;
        }
        this.beforeContainer(marker, indent, markerEnd, false);
        this.enterContainer(Kind.Blockquote, marker, (marker + 1) >>> 0);
        break;
      case BlockType.Ul:
      case BlockType.Ol: {
        this.beforeContainer(marker, indent, markerEnd, false);
        const node = this.enterContainer(Kind.List, marker, (marker + 1) >>> 0);
        const node2 = this.tree.getMut(node);
        if (node2 !== null) {
          node2.ordered = (blockType as BlockType) === BlockType.Ol;
          node2.number = data;
        }
        break;
      }
      case BlockType.Li: {
        const parent = this.tree.get(this.parent());
        const isNextItem = parent !== null && parent.firstChild !== NONE;
        if (isNextItem) this.beforeContainer(marker, indent, markerEnd, true);
        this.enterContainer(Kind.ListItem, marker, markerEnd);
        break;
      }
      case BlockType.Hr:
        if (lines.length > 0) {
          const line = lines.room[0];
          const end = this.lineEnd(line.end);
          this.addLeaf(Kind.ThematicBreak, line.beg, end);
        }
        break;
      case BlockType.H:
        if ((flags & BLOCK_SETEXT_HEADER) !== 0) {
          this.paragraph(lines.all(), data);
          break;
        }
        if (lines.length > 0) {
          const line = lines.room[0];
          this.atxHeading(line, data);
        }
        break;
      case BlockType.P:
        this.paragraph(lines.all(), null);
        break;
      case BlockType.Code:
        if ((flags & BLOCK_FENCED_CODE) !== 0) {
          this.fencedCode(lines.all(), (data + this.base) >>> 0, (flags & BLOCK_CLOSED) !== 0);
          break;
        }
        this.indentedCode(lines.all());
        break;
      case BlockType.Html:
        if ((flags & BLOCK_EXTENSION) !== 0) {
          if (lines.length > 0) {
            const line = lines.room[0];
            this.extension(line);
          }
          break;
        }
        this.html(
          lines.all(),
          (flags & (BLOCK_HTML_UNTIL_TEXT | BLOCK_CLOSED)) === BLOCK_HTML_UNTIL_TEXT,
          (flags & BLOCK_HTML_UNTIL_TEXT) !== 0,
        );
        break;
      case BlockType.Table:
        this.table(lines.all());
        break;
      case BlockType.Thead:
      case BlockType.Tbody:
        break;
      case BlockType.Tr:
        this.tableRow();
        break;
      case BlockType.Th: {
        const x = data & 3;
        let align: Align;
        switch (x) {
          case 0:
            align = Align.None;
            break;
          case 1:
            align = Align.Left;
            break;
          case 2:
            align = Align.Center;
            break;
          default:
            align = Align.Right;
        }
        this.tableCell(align);
        break;
      }
      default:
        this.tableCell(null);
        break;
    }
    // A paragraph's content is sliced from them.
    this.lines.become(lines);
    return true;
  }

  leaveBlock(this: Pinned<Builder>, blockType: BlockType, data: u32): true | ThrownParserParserError {
    switch (blockType) {
      case BlockType.Quote:
      case BlockType.Ul:
      case BlockType.Ol:
      case BlockType.Li:
        this.leaveContainer();
        break;
      case BlockType.Doc:
        this.addDefinitionsBefore(0xffffffff);
        this.endUnended(null);
        break;
      case BlockType.P:
      case BlockType.H:
      case BlockType.Table:
      case BlockType.Th:
      case BlockType.Td: {
        this.endGuardedBreak(Follower.Other);
        this.isOnVerbatimLine = false;
        this.endText();
        aim<boolean>(this.canStartWithCheck, false);
        const node = this.spans.length > 0 ? this.spans.pop() : null;
        const old = this.startsWithCheck;
        this.startsWithCheck = false;
        if (old && node !== null) this.stripSpaceAfterCheck(node);
        break;
      }
      case BlockType.Tr:
        this.endTableRow();
        break;
    }
    return true;
  }

  enterSpan(this: Pinned<Builder>, spanType: SpanType, detail: Pinned<SpanDetail>): true | ThrownParserParserError {
    if (this.isInImage()) return true;
    this.endGuardedBreak(
      spanType === SpanType.Latexmath || spanType === SpanType.LatexmathDisplay
        ? Follower.Verbatim
        : spanType === SpanType.Code
          ? Follower.Code
          : Follower.Other,
    );
    const isImage = spanType === SpanType.Img;
    const reference = detail.reference;
    let kind: Kind;
    matched: {
      switch (spanType) {
        case SpanType.Em:
        case SpanType.U:
          kind = Kind.Emphasis;
          break matched;
        case SpanType.Strong:
          kind = Kind.Strong;
          break matched;
        case SpanType.Del:
          kind = Kind.Delete;
          break matched;
        case SpanType.Code:
          kind = Kind.InlineCode;
          break matched;
        case SpanType.Latexmath:
        case SpanType.LatexmathDisplay:
          kind = Kind.InlineMath;
          break matched;
        case SpanType.Wikilink:
          kind = Kind.WikiLink;
          break matched;
      }
      if (reference === Reference.Footnote) {
        kind = Kind.FootnoteReference;
        break matched;
      }
      if (reference === Reference.None && isImage) {
        kind = Kind.Image;
        break matched;
      }
      if (reference === Reference.None) {
        kind = Kind.Link;
        break matched;
      }
      if (isImage) {
        kind = Kind.ImageReference;
        break matched;
      }
      kind = Kind.LinkReference;
    }
    const node = this.enter(kind);
    switch (kind as Kind) {
      case Kind.Link:
      case Kind.Image: {
        let url: Str;
        if (detail.autolinkEmail) {
          url = this.tree.owned(out => {
            out.addShort(0x3a6f746c69616dn, 7);
            out.add(detail.href);
          });
        } else if (detail.autolink) {
          const nul = this.nul;
          url = this.tree.owned(out => {
            pushWithoutNul(detail.href, nul, out);
          });
        } else if (detail.href.length === 0) {
          url = STR_EMPTY;
        } else {
          url = this.decoded(detail.href);
        }
        const title = detail.title.length === 0 ? STR_NO : this.title(detail.title);
        const node2 = this.tree.getMut(node);
        if (node2 !== null) {
          node2.value = url;
          node2.second = title;
        }
        break;
      }
      case Kind.LinkReference:
      case Kind.ImageReference: {
        const node2 = this.tree.getMut(node);
        if (node2 !== null) {
          const reference = detail.reference;
          node2.referenceType =
            reference === Reference.Full
              ? ReferenceType.Full
              : reference === Reference.Collapsed
                ? ReferenceType.Collapsed
                : ReferenceType.Shortcut;
        }
        break;
      }
      case Kind.FootnoteReference: {
        const normalized = pinned(normalizeIdentifier(detail.href));
        const label = this.decoded(detail.href);
        const identifier = this.tree.owned(out => {
          pushLowercase(normalized.bytes(), out);
        });
        const node2 = this.tree.getMut(node);
        if (node2 !== null) {
          node2.value = label;
          node2.identifier = identifier;
        }
        break;
      }
    }
    return true;
  }

  leaveSpan(this: Pinned<Builder>, spanType: SpanType): true | ThrownParserParserError {
    if (this.isInImage() && spanType !== SpanType.Img) return true;
    this.endGuardedBreak(Follower.Other);
    this.endText();
    const node = this.spans.length > 0 ? this.spans.pop() : null;
    const markerEnd = this.markerEnds.length > 0 ? this.markerEnds.pop() : null;
    if (!(node !== null && markerEnd !== null)) return true;
    const [closingStart, end] = this.inlineRange;
    this.setEnd(node, end);
    const node2 = this.tree.get(node);
    if (node2 === null) return true;
    const { kind, referenceType } = node2;
    if (kind === Kind.Image || kind === Kind.ImageReference) {
      let alt = pinned(this.alt.taken());
      // remark-parse 8 uses the source text between the brackets, whatever it is. oxfmt prints that.
      if (this.isMdx || this.isForOxfmt) {
        const rawAlt = pinned(new Buf());
        this.pushContentBetween(markerEnd, closingStart, rawAlt);
        alt.length = 0;
        if (this.isMdx) {
          unescape(rawAlt.bytes(), alt);
        } else {
          alt = rawAlt;
        }
      }
      const third = this.tree.owned(out => {
        out.add(alt.bytes());
      });
      this.alt.become(alt);
      this.alt.length = 0;
      const node2 = this.tree.getMut(node);
      if (node2 !== null) node2.third = third;
    }
    if (kind === Kind.InlineCode) {
      const value = this.codeValue(markerEnd, closingStart);
      const node2 = this.tree.getMut(node);
      if (node2 !== null) {
        node2.value = value;
      }
    } else if (kind === Kind.LinkReference || kind === Kind.ImageReference) {
      // `][label]`, or the text is the label.
      let label: Str;
      let identifier: Str;
      if (referenceType === ReferenceType.Full) {
        const str = this.label((closingStart + 2) >>> 0, Math.max(end - 1, 0));
        label = str[0];
        identifier = str[1];
      } else {
        const label2 = this.label(markerEnd, closingStart);
        label = label2[0];
        identifier = label2[1];
      }
      const node2 = this.tree.getMut(node);
      if (node2 !== null) {
        node2.value = label;
        node2.identifier = identifier;
      }
    }
    return true;
  }

  rendererImplText(this: Pinned<Builder>, textType: TextType, content: Bytes): true | ThrownParserParserError {
    if (this.isInImage()) {
      switch (textType) {
        case TextType.Normal:
        case TextType.Code:
        case TextType.Html:
        case TextType.Latexmath:
          this.alt.add(content);
          break;
        case TextType.NullChar:
          this.alt.add(this.nul);
          break;
        case TextType.Entity:
          unescape(content, this.alt);
          break;
        case TextType.Softbr:
          if (this.altEnd === this.inlineRange[0]) {
            let count = 0;
            for (let i = this.alt.length - 1; i >= 0; i--) {
              if (!isSpace(this.alt.room[i])) break;
              count++;
            }
            this.alt.truncate(this.alt.length - count);
          }
          this.alt.push(10);
          break;
        default:
          break;
      }
      this.altEnd = this.inlineRange[1];
      return true;
    }
    this.endGuardedBreak(
      textType === TextType.Normal || textType === TextType.NullChar || textType === TextType.Entity
        ? Follower.Text
        : textType === TextType.Html
          ? Follower.Verbatim
          : Follower.Other,
    );
    switch (textType) {
      case TextType.Normal: {
        if (this.hasNul && containsChar(content, 0)) {
          // In an autolink.
          const out = pinned(new Buf());
          pushWithoutNul(content, this.nul, out);
          this.addText(out.bytes(), false);
          break;
        }
        const matchesSource = Math.max(this.inlineRange[1] - this.inlineRange[0], 0) === content.length;
        this.addText(content, matchesSource);
        break;
      }
      case TextType.Code:
      case TextType.Latexmath:
        break;
      case TextType.NullChar:
        // A code span's value is sliced from the text when it ends.
        this.addText(this.nul, false);
        break;
      case TextType.Entity:
        this.addText(NOTHING, false);
        unescape(content, this.textValue);
        break;
      case TextType.Softbr: {
        // The whitespace before it isn't part of the text.
        const textRange = this.textRange;
        let soFar: Bytes;
        done: {
          if (textRange !== null) {
            const [start, end] = textRange;
            if (this.textMatchesSource) {
              soFar = cut(this.text, start, end);
              break done;
            }
          }
          soFar = this.textValue.bytes();
        }
        let count = 0;
        for (let i = soFar.length - 1; i >= 0; i--) {
          if (!isSpace(soFar[i])) break;
          count++;
        }
        if (count > 0) {
          this.copyText();
          this.textValue.truncate(this.textValue.length - count);
          if (this.textValue.length === 0) this.textRange = null as [u32, u32] | null;
        }
        this.guardedBreak = this.withGuardedBreak({ kind: LineBreakKind.Soft, matchesSource: count === 0 });
        if (this.guardedBreak === null) this.addText(letters("\n"), count === 0);
        break;
      }
      case TextType.Br:
        this.addSpan(Kind.Break);
        this.guardedBreak = this.withGuardedBreak({ kind: LineBreakKind.Hard });
        break;
      default: {
        const node = this.addSpan(Kind.Html);
        const value = this.raw(this.inlineRange[0], this.inlineRange[1]);
        const node2 = this.tree.getMut(node);
        if (node2 !== null) node2.value = value;
        break;
      }
    }
    return true;
  }

  extensionSpan(this: Pinned<Builder>, tag: u32, content: Bytes): true | ThrownParserParserError {
    this.endGuardedBreak(tag === LIQUID || tag === MATH ? Follower.Verbatim : Follower.Other);
    const [start, end] = this.inlineRange;
    let kind: Kind;
    let value: Str;
    switch (tag) {
      case CHECK: {
        const parent = this.parent();
        const item = this.tree.getMut(parent);
        if (item !== null) item.checked = 1 < content.length && (content[1] === 120 || content[1] === 88) ? 2 : 1;
        this.startsWithCheck = true;
        return true;
      }
      case EMAIL:
        this.literalAutolink(letters("mailto:"), content);
        return true;
      case URL:
        this.literalAutolink(NOTHING, content);
        return true;
      case WWW:
        this.literalAutolink(letters("http://"), content);
        return true;
      case LIQUID:
        kind = Kind.LiquidNode;
        value = this.raw(start, end);
        break;
      case WIKI_LINK:
        kind = Kind.WikiLink;
        value = this.raw((start + 2) >>> 0, Math.max(end - 2, 0));
        break;
      case MATH: {
        let count = 0;
        for (const item of content) {
          if (item !== ch("$")) break;
          count++;
        }
        const size = count >>> 0;
        kind = Kind.InlineMath;
        value = this.codeValue((start + size) >>> 0, Math.max(end - size, 0));
        break;
      }
      default: {
        const comment = esComment(content, 0);
        const [from, to]: [usize, usize] = comment !== null ? comment[0] : [0, 0];
        kind = Kind.EsComment;
        value = this.tree.owned(out => {
          out.add(cut(content, from, to));
        });
      }
    }
    if (this.isInImage()) {
      if (kind !== Kind.EsComment) {
        const str = pinned(Buf.of(this.tree.str(this.text, value)));
        this.alt.add(str.bytes());
      }
      return true;
    }
    const node = this.addSpan(kind);
    const node2 = this.tree.getMut(node);
    if (node2 !== null) node2.value = value;
    return true;
  }
}

/**
 * A line break before a line that is paragraph text only because it's indented. Prettier always strips the
 * indentation, so a fence starts a code block, `***` becomes a thematic break, and `<div>` starts HTML.
 */
class GuardedBreak implements Value {
  constructor(
    readonly breakRange: [u32, u32],
    readonly kind: LineBreak,
    /** The line before it, and the line after it without its indentation. */
    readonly above: [u32, u32],
    readonly line: [u32, u32],
  ) {}
}

const enum LineBreakKind {
  /** `matches_source` means nothing was removed before it. */
  Soft,
  Hard,
}
type LineBreak = { readonly kind: LineBreakKind.Soft; readonly matchesSource: boolean } | { readonly kind: LineBreakKind.Hard };

/** The kind of node that follows a [`GuardedBreak`]. */
const enum Follower {
  Text,
  /** HTML, Liquid, math: nodes that are printed verbatim. */
  Verbatim,
  /** A code span, whose backticks are recounted. */
  Code,
  Other,
}

/**
 * The first `len` bytes of `rest`, a line that starts with a code span, with as few backticks in front as the span's
 * content allows.
 */
function withPrintedBackticks(rest: Bytes, len: usize): Buf {
  const at = 0 as usize;
  let count = 0;
  for (let i = at; i < rest.length; i++) {
    if (rest[i] !== ch("`")) break;
    count++;
  }
  let lengths: u64 = 0n;
  let at2: usize = count;
  for (;;) {
    const skipped = indexOfCharUsize(cut(rest, at2), ch("`"));
    if (skipped === null) break;
    at2 += skipped;
    const at = at2;
    let count2 = 0;
    for (let i = at; i < rest.length; i++) {
      if (rest[i] !== ch("`")) break;
      count2++;
    }
    if (count2 === count) break;
    lengths |= wrapU64(1n << u64(Math.min(Math.max(count2, 1), 64) - 1));
    at2 += count2;
  }
  const line = pinned(Buf.filled(trailingOnesU64(lengths) + 1, ch("`")));
  line.add(count <= len && len <= rest.length ? cut(rest, count, len) : NOTHING);
  return line.moved();
}

/** oxfmt's `is_line_shape_start`: `:::` that doesn't start a container, VitePress's `<<<`, a component's tag. */
function isLineShapeStart(line: Bytes): boolean {
  if (startsWithText(line, ":::")) {
    let count = 0;
    for (const item of line) {
      if (item !== ch(":")) break;
      count++;
    }
    const all = trimAsciiStart(cut(line, count));
    return !(
      all.length > 0 && holdsFor(all[0], byte => isAsciiAlphanumeric(byte) || byte === 95 || byte === 123 || byte === 91 || byte >= 128)
    );
  }
  const tag = stripPrefix(line, "<");
  if (tag === null) return false;
  if (startsWithText(tag, "<<")) return true;
  const tag2 = stripPrefix(tag, "/") ?? tag;
  let count = 0;
  for (const item of tag2) {
    if (!(isAsciiAlphanumeric(item) || item === ch("-"))) break;
    count++;
  }
  const name = cut(tag2, 0, count);
  if (name.length === 0) return false;
  const first = name[0];
  return isAsciiUpper(first) || (isAsciiLetter(first) && containsChar(name, ch("-")));
}

/** True if `line` may be a table's delimiter row. */
function looksLikeDelimiterRow(line: Bytes): boolean {
  let found: boolean = true;
  for (const item of line) {
    let holds: boolean;
    switch (item) {
      case 124:
      case 58:
      case 45:
      case 32:
      case 9:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * True if `line` would no longer be part of the paragraph if it started in the first column. `above` is the line
 * before it, which only matters for a table's delimiter row. Without it, a matching header is assumed.
 */
export function leavesParagraph(above: Bytes | null, line: Bytes, syntax: Syntax): boolean {
  let fittingHeader: Pinned<Buf>;
  let first: Bytes;
  if (!looksLikeDelimiterRow(line)) {
    first = letters("a");
  } else if (above !== null) {
    first = above;
  } else {
    const all = pinned(new Buf());
    all.reserve(line.length);
    for (const item of line) {
      all.push(item === 58 || item === 45 ? ch("a") : item);
    }
    fittingHeader = all;
    first = fittingHeader.bytes();
  }
  const text = pinned(concat(first, letters("\n"), line, letters("\n")));
  const tree = pinned(Tree.default());
  const root = parseLines(text.bytes(), tree, syntax, 0);
  if (root === null) return false;
  const node = tree.get(root);
  const first2 = node !== null ? node.firstChild : NONE;
  const treeFirst = tree.get(first2);
  return !(treeFirst !== null && treeFirst.kind === Kind.Paragraph && treeFirst.next === NONE);
}

/**
 * Fills `tree` with the syntax tree of `text`, in which every line break is `\n`, starting at `first_line`, which is
 * the start of a line. Returns the root.
 */
export function parseLines(text: Bytes, tree: Pinned<Tree>, syntax: Syntax, firstLine: usize): u32 | null {
  tree.clear();
  if (text.length >= 0x40000000) return null;
  const root = tree.add(Kind.Root, 0, text.length >>> 0);
  // The parser only reports line starts for the input it's given.
  const firstLine2 = Math.min(firstLine, text.length);
  let from: usize = 0;
  while (from < firstLine2) {
    tree.lineStarts.push(from >>> 0);
    const len = indexOfCharUsize(cut(text, from, firstLine2), 10);
    from = len !== null ? from + len + 1 : firstLine2;
  }
  const isPlain2 = syntax.kind === SyntaxKind.Plain;
  const isMdx = syntax.kind === SyntaxKind.Mdx;
  const options = pinned(Options.default());
  options.tables = !isPlain2;
  options.mathBlocks = !isPlain2;
  options.footnotes = true;
  options.noSingleTilde = true;
  const usesOxfmtSyntax = syntax.kind === SyntaxKind.WithDirectives || syntax.kind === SyntaxKind.TwoLines;
  options.directives = usesOxfmtSyntax;
  // See `tag::CHECK`.
  options.tasklists = false;
  options.micromark = true;
  options.mdx = isMdx;
  options.micromarkToTheLetter = !usesOxfmtSyntax;
  if (syntax.kind === SyntaxKind.CommonMark) {
    const { gfm, math } = syntax;
    options.tables = gfm;
    options.strikethrough = gfm;
    options.footnotes = gfm;
    options.mathBlocks = math;
    options.noSingleTilde = false;
    options.micromark = false;
    options.micromarkToTheLetter = false;
  }
  const leafMemo: Gc<Ref<Pinned<LeafMemo>>> = new Ref<Pinned<LeafMemo>>(LeafMemo.default());
  const leaf = (start: LeafStart): u32 | null => {
    if (isMdx) return esSyntaxEnd(start);
    return liquidEnd(start, leafMemo.value);
  };
  const memo = pinned(SpanMemo.default());
  const canStartWithCheck: Gc<Ref<boolean>> = new Ref<boolean>(false);
  const span = (start: SpanStart): ExtensionSpan | null => spanAt(start, syntax, canStartWithCheck.value, memo);
  let leafBytes: Bytes;
  switch (syntax.kind) {
    case SyntaxKind.Plain:
    case SyntaxKind.CommonMark:
      leafBytes = NOTHING;
      break;
    case SyntaxKind.Mdx:
      leafBytes = letters("ie");
      break;
    case SyntaxKind.Markdown:
    case SyntaxKind.WithDirectives:
    case SyntaxKind.TwoLines:
    case SyntaxKind.MarkdownTwoLines:
      leafBytes = letters("{");
      break;
  }
  let spanBytes: Bytes;
  if (syntax.kind === SyntaxKind.Plain) {
    spanBytes = letters("[");
  } else if (syntax.kind === SyntaxKind.CommonMark) {
    const { gfm, math } = syntax;
    if (!gfm && !math) {
      spanBytes = NOTHING;
    } else if (!gfm && math) {
      spanBytes = letters("$");
    } else if (gfm && !math) {
      spanBytes = letters("[@:.");
    } else {
      spanBytes = letters("$[@:.");
    }
  } else {
    spanBytes = SPAN_BYTES;
  }
  const extensions = new Extensions(leafBytes, leaf, spanBytes, span);
  const hasNul = containsChar(text, 0);
  const builder = pinned(
    new Builder(
      text,
      /* base */ firstLine2 >>> 0,
      isMdx,
      /* isForOxfmt */ syntax.kind === SyntaxKind.WithDirectives,
      hasNul,
      /* nul */ syntax.kind === SyntaxKind.WithDirectives ? letters("\u0000") : letters("\xef\xbf\xbd"),
      tree,
      vecOf([new Open(root, 0)]),
      /* openBlockquotes */ 0,
      /* source */ [0, 0, 0],
      /* lines */ new Vec<VerbatimLine>(),
      /* definitions */ new Vec<[u32, u32]>(),
      /* nextDefinition */ 0,
      /* areDefinitionsSorted */ false,
      /* segments */ new Vec<Segment>(),
      /* unended */ null,
      /* ended */ new Vec<[u32, u32]>(),
      /* isExtendedToTheEnd */ false,
      /* spans */ new Vec<u32>(),
      /* inlineRange */ [0, 0],
      /* markerEnds */ new Vec<u32>(),
      /* textRange */ null,
      /* textValue */ new Buf(),
      /* textMatchesSource */ false,
      /* alt */ new Buf(),
      /* altEnd */ 0,
      new ToRef<boolean>(canStartWithCheck),
      /* startsWithCheck */ false,
      syntax.kind === SyntaxKind.WithDirectives
        ? { kind: SyntaxKind.TwoLines }
        : syntax.kind === SyntaxKind.Markdown
          ? { kind: SyntaxKind.MarkdownTwoLines }
          : null,
      /* guardedBreak */ null,
      /* isOnVerbatimLine */ false,
    ),
  );
  const render = renderWithExtensions(cut(text, firstLine2), options, new Renderer(new ParseBuilderAsRendererImpl(builder)), extensions);
  const result = render instanceof ThrownParserParserError ? null : true;
  if (result === null) return null;
  return root;
}
