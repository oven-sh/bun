"use on demand";
"use among threads";
import { Buf, charIn, charInBytes, concat, oneByte, stripPrefix, stripSuffix, textOf, trimAsciiEnd, utf8Of } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isAsciiDigit, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, failureOf, holdsFor, isSomeAnd, orderOf } from "../../../rust/core.ts";
import { isAsciiControl, orderOfOptions } from "../../../rust/formatting.ts";
import { fromU32, minU64 } from "../../../rust/integers.ts";
import { boxed } from "../../../rust/pointers.ts";
import { encodeUtf16Char, isAsciiPunctuation } from "../../../rust/rare.ts";
import { Pulled, Vec, filled, pinned, roomy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray, u64, wrapU64 } from "dough";
import {
  contains,
  containsChar,
  immutableCountChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  isUnicodeSpaceSeparator,
  split,
  splitOnceChar,
} from "../../bun-core/string/immutable.ts";
import { trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSlice_Usize } from "../../collections/index-sort.ts";
import { ThrownDecodeUtf16Error } from "../../common/records.ts";
import {
  AlignmentKind,
  DOC_EMPTY,
  DOC_LINE,
  DOC_SOFTLINE,
  type Doc,
  DocKind,
  Line,
  alignWithSpaces,
  docFromBuf,
  docFromBytes,
  docFromCowU8s,
  docFromString,
  fill,
  group,
  hardline,
  indent,
  print,
} from "../css/doc.ts";
import { hasIndentedDelimiter, parse, trimEndToLastLine } from "../front-matter.ts";
import { type FormatError, ThrownFormatError } from "../index.ts";
import { stringWidthAs } from "../ir/width.ts";
import { Align, Kind, NONE, type Node, ReferenceType, Str, type Tree } from "./ast.ts";
import { MDX_ES_SYNTAX, MDX_JSX, oxfmtParserFor } from "./index.ts";
import { type Syntax, SyntaxKind, leavesParagraph } from "./parse.ts";
import {
  PLAIN,
  type Token,
  TokenKind,
  isIndentedCode,
  isPunctuation as preprocessIsPunctuation,
  isPunctuationUnit,
  orderedItemInfo,
  splitText,
} from "./preprocess.ts";
import { characterReference } from "./strings.ts";
import { type FormatOptions, ProseWrap, flavorIsIgnoreComment, flavorIsOxfmt, quoteStyleIsDouble } from "../options.ts";
import type { Stack } from "../stack.ts";
import { firstChar, lastChar } from "../text.ts";
import { isUnicodePunctuation } from "../../md/helpers.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { DecodeUtf16 } from "../../model/core/char/decode.ts";

/** Code in another language, to be formatted. */
export class Embedded implements Value {
  constructor(
    /** The language given after the fence. */
    readonly language: Bytes,
    readonly code: Bytes,
    /** How many columns of the line are left. */
    readonly width: usize,
  ) {}
}

export class Printer implements Value {
  constructor(
    readonly text: Bytes,
    /** The same text, but always with the front matter: see `parse::blankFrontMatter`. */
    readonly original: Bytes,
    readonly tree: Pinned<Tree>,
    readonly options: Pinned<FormatOptions>,
    /** Formats code in another language. If it returns `null`, the code is left as is. */
    readonly embed: (a: Embedded) => Pinned<Buf> | null,
    /** The document is for a JavaScript template, so no backticks. */
    readonly isInTemplate: boolean,
    readonly isMdx: boolean,
    /** How many columns the current node is indented by. */
    public indentation: usize,
    /** The current node is in a reference whose label is its text, which has to stay unchanged. */
    public isInLabel: boolean,
    /** For oxfmt: `firstListOfRun`'s cache, indexed by list. */
    readonly firstOfRun: Inline<Pinned<Vec<u32>>>,
    readonly stack: Inline<Pinned<Stack>>,
    /** Why a table cell couldn't be printed. */
    public failure: FormatError | null,
  ) {}

  node(this: Pinned<Printer>, id: u32): Pinned<Node> | null {
    return this.tree.get(id);
  }

  kind(this: Pinned<Printer>, id: u32): Kind | null {
    return this.tree.kind(id);
  }

  str(this: Pinned<Printer>, string_: Str): Bytes {
    return this.tree.str(this.text, string_);
  }

  source(this: Pinned<Printer>, node: Pinned<Node>): Bytes {
    "use inline";
    return node.start <= node.end && node.end <= this.original.length ? cut(this.original, node.start, node.end) : NOTHING;
  }

  startLine(this: Pinned<Printer>, node: Pinned<Node>): u32 {
    return this.tree.line(node.start);
  }

  endLine(this: Pinned<Printer>, node: Pinned<Node>): u32 {
    return this.tree.line(node.end);
  }

  column(this: Pinned<Printer>, offset: u32): u32 {
    "use inline";
    return (offset - this.tree.lineStart(offset)) >>> 0;
  }

  hasAncestor(this: Pinned<Printer>, id: u32, isWanted: (a: Pinned<Node>) => boolean): boolean {
    return this.findAncestor(id, isWanted) !== null;
  }

  findAncestor(this: Pinned<Printer>, id: u32, isWanted: (a: Pinned<Node>) => boolean): u32 | null {
    const node = this.node(id);
    if (node === null) return null;
    let ancestor: u32 = node.parent;
    for (;;) {
      const node = this.node(ancestor);
      if (node === null) break;
      if (isWanted(node)) return ancestor;
      ancestor = node.parent;
    }
    return null;
  }

  tokens(this: Pinned<Printer>, sentence: Pinned<Node>): Lasting<Token[]> {
    "use inline";
    const first = sentence.firstAlign;
    const to = first + sentence.number;
    return first <= to && to <= this.tree.tokens.length ? subarray(this.tree.tokens.room, first, to) : [];
  }

  /**
   * The lines of `text`, with `hardline` between them, or with `markAsRoot(literalline)`.
   *
   * If lines aren't indented and nothing has to be trimmed at their ends, the text is printed as is.
   */
  lines(this: Pinned<Printer>, text: Bytes, isLiteral: boolean): Doc {
    const isVerbatim =
      this.indentation === 0 &&
      !this.isInTemplate &&
      !this.options.isInMarkdown &&
      (isLiteral || !(contains(text, letters(" \n")) || contains(text, letters("\t\n"))));
    if (isVerbatim) return docFromBytes(text);
    if (!isVerbatim && !isLiteral) return replaceEndOfLine(text, hardline);
    return replaceEndOfLine(text, () => markAsRoot(literalline()));
  }

  /** Runs `contents` with `width` more columns of indentation. */
  indented(this: Pinned<Printer>, width: usize, contents: (a: Pinned<Printer>) => Doc): Doc {
    "use inline";
    this.indentation += width;
    const result = contents(this);
    this.indentation -= width;
    return result;
  }

  isSetextHeading(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    return this.startLine(node) !== this.endLine(node);
  }

  /** Prettier's `isPrettierIgnore` */
  prettierIgnore(this: Pinned<Printer>, id: u32): Ignore | null {
    const node = this.node(id);
    if (node === null) return null;
    const kind = node.kind;
    let comment: Bytes;
    switch (kind) {
      case Kind.Html: {
        const rest = stripPrefix(this.str(node.value), "<!--");
        if (rest === null) return null;
        const comment2 = stripSuffix(rest, "-->");
        if (comment2 === null) return null;
        comment = trimJsWhitespaceEnd(trimJsWhitespaceStart(comment2));
        break;
      }
      case Kind.EsComment:
        comment = this.str(node.value);
        break;
      case Kind.Paragraph:
        if (this.isMdx && node.firstChild === node.lastChild) {
          const node2 = this.node(node.firstChild);
          if (!(node2 !== null && node2.kind === Kind.EsComment)) return null;
          comment = this.str(node2.value);
          break;
        }
        return null;
      default:
        return null;
    }
    const flavor = this.options.flavor;
    const text = stripSuffix(comment, "");
    if (text !== null && flavorIsIgnoreComment(flavor, text)) return Ignore.Next;
    const rest = stripSuffix(comment, "-start");
    if (rest !== null && flavorIsIgnoreComment(flavor, rest)) return Ignore.Start;
    const suffix = stripSuffix(comment, "-end");
    if (suffix !== null && flavorIsIgnoreComment(flavor, suffix)) return Ignore.End;
    return null;
  }

  /** Prettier's `isAutolink` */
  isAutolink(this: Pinned<Printer>, id: u32): boolean {
    const node = this.node(id);
    if (!(node !== null && node.kind === Kind.Link)) return false;
    if (node.firstChild !== node.lastChild) return false;
    const child = this.node(node.firstChild);
    return child !== null && child.start === node.start && child.end === node.end;
  }

  /** Prettier's `getNthListSiblingIndex`: how many lists of the same kind are right before `list`. */
  nthListSiblingIndex(this: Pinned<Printer>, list: u32): usize {
    "use inline";
    const node = this.node(list);
    return node !== null ? node.firstAlign : 0;
  }

  /** The first list in the run of same-kind lists that `list` is in, or `list` itself. */
  firstListOfRun(this: Pinned<Printer>, list: u32): u32 {
    if (this.firstOfRun.length === 0) this.firstOfRun.become(vecOf(filled(this.tree.nodes.length, NONE)));
    let at: u32 = list;
    let first: u32;
    for (;;) {
      const node = this.node(at);
      if (at < this.firstOfRun.length) {
        const known = this.firstOfRun.room[at];
        if (known !== NONE) {
          first = known;
          break;
        }
      }
      if (node !== null && node.firstAlign > 0) {
        at = node.previous;
      } else {
        first = at;
        break;
      }
    }
    if (list < this.firstOfRun.length) this.firstOfRun.room[list] = first;
    return first;
  }

  /** True if `list` uses `*` or `)`: consecutive lists of the same kind alternate. */
  usesAlternateMarker(this: Pinned<Printer>, list: u32): boolean {
    const index = this.nthListSiblingIndex(list);
    let isFirstAlternate: boolean = false;
    // oxfmt: a list that's left verbatim keeps its own marker.
    if (flavorIsOxfmt(this.options.flavor) && index > 0) {
      const first = this.firstListOfRun(list);
      const firstNode = this.node(first);
      if (firstNode !== null && this.prettierIgnore(firstNode.previous) === Ignore.Next) {
        const marker = this.source(firstNode);
        let count = 0;
        for (const item of marker) {
          if (!isAsciiDigit(item)) break;
          count++;
        }
        isFirstAlternate = count < marker.length && (marker[count] === 42 || marker[count] === 41);
      }
    }
    return isFirstAlternate !== !(index % 2 === 0);
  }

  /** True if there's a hard line break in `id`. */
  hasHardBreak(this: Pinned<Printer>, id: u32): boolean {
    const node = this.node(id);
    let next: u32 = node !== null ? node.firstChild : NONE;
    for (;;) {
      const node = this.node(next);
      if (node === null) break;
      if (node.kind === Kind.Break) return true;
      next = node.firstChild;
      let at = node;
      while (next === NONE && at.parent !== NONE) {
        next = at.next;
        if (at.parent === id && next === NONE) return false;
        const parent = this.node(at.parent);
        if (parent === null) return false;
        at = parent;
      }
    }
    return false;
  }

  /** Prettier's `isLooseListItem` */
  isLooseListItem(this: Pinned<Printer>, id: u32): boolean {
    const node = this.node(id);
    if (!(node !== null && node.kind === Kind.ListItem)) return false;
    if (this.isMdx) return this.isLooseListItemLegacy(node);
    const holds =
      node.spread ||
      (this.kind(node.parent) === Kind.List &&
        isSomeAnd(this.node(node.next), next => next.kind === Kind.ListItem && (this.endLine(node) + 1) >>> 0 < this.startLine(next)));
    return holds;
  }

  /**
   * Prettier's `isLooseListItemLegacy`, with remark-parse 8's view of an item: it's spread if it contains an empty
   * line followed by something, and it ends after the empty lines before the next item.
   */
  isLooseListItemLegacy(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    const source = trimJsWhitespaceEnd(this.source(node));
    // The item's indentation is stripped from its lines first, even from a line with nothing else on it.
    const node2 = this.node(node.firstChild);
    const indent = node2 !== null ? this.column(node2.start) : 0;
    let from: usize = 0;
    for (;;) {
      const at = indexOfCharUsize(cut(source, from), 10);
      if (at === null) break;
      from += at + 1;
      let count = 0;
      for (let i = from; i < source.length; i++) {
        const it = source[i];
        if (!(it === 32 || it === 9)) break;
        count++;
      }
      if (count <= indent) {
        const at = from + count;
        if (at < source.length && source[at] === 10) return true;
      }
    }
    const node3 = this.node(node.next);
    return node3 !== null && (this.endLine(node) + 1) >>> 0 < this.startLine(node3);
  }

  static isInline(kind: Kind): boolean {
    switch (kind) {
      case Kind.LiquidNode:
      case Kind.InlineCode:
      case Kind.Emphasis:
      case Kind.EsComment:
      case Kind.Strong:
      case Kind.Delete:
      case Kind.WikiLink:
      case Kind.Link:
      case Kind.LinkReference:
      case Kind.Image:
      case Kind.ImageReference:
      case Kind.FootnoteReference:
      case Kind.Sentence:
      case Kind.Break:
      case Kind.InlineMath:
        return true;
      default:
        return false;
    }
  }

  static isInlineWrapper(kind: Kind): boolean {
    "use inline";
    return Printer.isInline(kind) || kind === Kind.TableCell || kind === Kind.Paragraph || kind === Kind.Heading;
  }

  shouldPrePrintHardline(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    const kind = this.kind(node.parent);
    const isInWrapper = kind !== null && Printer.isInlineWrapper(kind);
    const isInlineNode = Printer.isInline(node.kind) && !(node.kind === Kind.LiquidNode && !isInWrapper);
    const isInlineHtml = node.kind === Kind.Html && isInWrapper;
    // Prettier treats text that it hasn't split into words as a block.
    const isText = node.kind === Kind.Text && flavorIsOxfmt(this.options.flavor);
    return !isInlineNode && !isInlineHtml && !isText;
  }

  shouldPrePrintDoubleHardline(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    const previous = this.node(node.previous);
    const parent = this.node(node.parent);
    if (!(previous !== null && parent !== null)) return false;
    if (!this.isMdx && this.isSetextHeading(node) && this.startLine(node) < this.endLine(previous)) return false;
    const followsDirectly = (this.endLine(previous) + 1) >>> 0 === this.startLine(node);
    if (this.isLooseListItem(node.previous)) return true;
    const holds =
      node.kind === Kind.List &&
      parent.kind === Kind.ListItem &&
      (previous.kind === Kind.Code ||
        previous.kind === Kind.Paragraph ||
        ((previous.kind as Kind) === Kind.Html && previous.number === 0 && flavorIsOxfmt(this.options.flavor)));
    if (holds && (this.endLine(previous) + 1) >>> 0 < this.startLine(node)) return true;
    const isSiblingNode = previous.kind === node.kind && holdsFor(node.kind, kind => kind === Kind.ListItem || kind === Kind.Definition);
    const isInTightListItem = parent.kind === Kind.ListItem && (node.kind === Kind.List || !this.isLooseListItem(node.parent));
    const isPreviousIgnore = this.prettierIgnore(node.previous) === Ignore.Next;
    const isHtmlAfterHtmlOrParagraph =
      node.kind === Kind.Html &&
      followsDirectly &&
      holdsFor(
        previous.kind,
        kind => kind === Kind.Html || (kind === Kind.Paragraph && (!this.isMdx || parent.kind === Kind.ListItem) && !this.isLazyHtml(node)),
      );
    const isLiquidWithoutBlankLine = (node.kind === Kind.LiquidNode || previous.kind === Kind.LiquidNode) && followsDirectly;
    return !(isSiblingNode || isInTightListItem || isPreviousIgnore || isHtmlAfterHtmlOrParagraph || isLiquidWithoutBlankLine);
  }

  /**
   * oxfmt's `front_matter_risk`: the document's first paragraph starts with `---` or `+++`, and what follows would
   * close front matter when the output is parsed again.
   */
  wouldBeFrontMatter(this: Pinned<Printer>, paragraph: Pinned<Node>): boolean {
    const holds = !flavorIsOxfmt(this.options.flavor) || isSomeAnd(this.kind(paragraph.previous), kind => kind !== Kind.FrontMatter);
    if (holds || this.kind(paragraph.parent) !== Kind.Root) return false;
    const head = paragraph.start <= this.original.length ? cut(this.original, paragraph.start) : NOTHING;
    if (!startsWithText(head, "---") && !startsWithText(head, "+++")) return false;
    if (parse(head) !== null) return true;
    let sibling: u32 = paragraph.next;
    for (;;) {
      const node = this.node(sibling);
      if (node === null) break;
      if (node.kind === Kind.ThematicBreak && startsWithText(head, "---")) return true;
      sibling = node.next;
    }
    return false;
  }

  /**
   * oxfmt: HTML right after a paragraph in a list item, on a line that isn't indented like the item, is in the item
   * only as long as that line stays unindented. See `bun_md`'s `compat::complete_tag_ends_lazy_paragraph`.
   */
  isLazyHtmlInTightItem(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    return this.isLazyHtml(node) && this.kind(node.parent) === Kind.ListItem && !this.isLooseListItem(node.parent);
  }

  /**
   * oxfmt: HTML right after a paragraph in a container, on a line without the container's line prefix. With the
   * prefix before it, only an empty line keeps it from being a line of the paragraph.
   */
  isLazyHtml(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    if (!flavorIsOxfmt(this.options.flavor) || node.kind !== Kind.Html) return false;
    const previous = this.node(node.previous);
    const parent = this.node(node.parent);
    if (!(previous !== null && parent !== null)) return false;
    if (!(previous.kind === Kind.Paragraph && (this.endLine(previous) + 1) >>> 0 === this.startLine(node))) return false;
    const kind = parent.kind;
    if (kind === Kind.ListItem) {
      const node2 = this.node(parent.firstChild);
      return node2 !== null && this.column(node.start) < this.column(node2.start);
    }
    if (kind === Kind.Blockquote) return this.column(node.start) <= this.column(parent.start);
    return false;
  }

  /** Prettier's `printChildren`. `processor` prints a child, or returns `null` to skip it. */
  printChildrenWith(this: Pinned<Printer>, parent: u32, processor: (a: Pinned<Printer>, b: u32) => Doc | null): Doc {
    const parts = pinned(new Vec<Doc>());
    const node = this.node(parent);
    let child: u32 = node !== null ? node.firstChild : NONE;
    for (;;) {
      const node = this.node(child);
      if (node === null) break;
      const result = processor(this, child);
      if (result !== null) {
        if (parts.length !== 0 && this.isLazyHtmlInTightItem(node)) {
          parts.push({ kind: DocKind.Dedent, value: boxed<Doc>(hardline()) });
        } else if (parts.length !== 0 && this.shouldPrePrintHardline(node)) {
          parts.push({ kind: DocKind.Line, value: Line.Hard });
          parts.push({ kind: DocKind.BreakParent });
          if (this.shouldPrePrintDoubleHardline(node)) {
            parts.push({ kind: DocKind.Line, value: Line.Hard });
            parts.push({ kind: DocKind.BreakParent });
          }
        }
        parts.push(result);
      }
      child = node.next;
    }
    return { kind: DocKind.Array, value: parts };
  }

  printChildren(this: Pinned<Printer>, parent: u32): Doc {
    "use inline";
    return this.printChildrenWith(parent, (printer, child) => printer.print(child));
  }

  /** Prints a node: verbatim if it's ignored, as its embedded language, or as Markdown. */
  print(this: Pinned<Printer>, id: u32): Doc {
    if (!this.stack.hasRoom()) return DOC_EMPTY();
    const node = this.node(id);
    if (node === null) return DOC_EMPTY();
    if (this.prettierIgnore(node.previous) === Ignore.Next) return this.printIgnored(id, node);
    const embedded = this.printEmbedded(id, node);
    if (embedded !== null) return embedded;
    return this.printMdast(id, node);
  }

  /** Prettier's `printPrettierIgnored` */
  printIgnored(this: Pinned<Printer>, id: u32, node: Pinned<Node>): Doc {
    let source = this.source(node);
    if (
      node.kind === Kind.List &&
      !this.isMdx &&
      (this.options.proseWrap !== ProseWrap.Always || flavorIsOxfmt(this.options.flavor)) &&
      this.hasAncestor(id, it => it.kind === Kind.Blockquote)
    ) {
      // `/\n>\s*$/`
      const trimmed = trimJsWhitespaceEnd(source);
      const without = stripSuffix(trimmed, "\n>");
      if (without !== null) source = without;
    }
    return docFromBytes(source);
  }

  /** True if whitespace in `id` can't become a line break, because it's in something that stays on one line. */
  isOnSingleLine(this: Pinned<Printer>, id: u32): boolean {
    return this.hasAncestor(id, node => {
      const kind = node.kind;
      return (
        kind === Kind.TableCell ||
        kind === Kind.Link ||
        kind === Kind.WikiLink ||
        (node.kind === Kind.Heading && (this.isMdx || !this.isSetextHeading(node)))
      );
    });
  }

  /** Prettier's `isInSentenceWithCJSpaces` */
  static usesCjSpaces(tokens: Lasting<Token[]>): boolean {
    let withSpace: i32 = 0;
    let without: i32 = 0;
    for (let i = 1; i < tokens.length; i++) {
      const token = tokens[i];
      const at = i + 1;
      if (at >= tokens.length) break;
      const next = tokens[at];
      const x = tokens[i - 1].kind;
      const kind = next.kind;
      const isBetween = (x === TokenKind.CjLetter && kind === TokenKind.NonCjk) || (x === TokenKind.NonCjk && kind === TokenKind.CjLetter);
      const tokenKind = token.kind;
      if (tokenKind === TokenKind.Space && isBetween) withSpace = (withSpace + 1) | 0;
      else if (tokenKind === TokenKind.NoSpace && isBetween) without = (without + 1) | 0;
    }
    return withSpace > without;
  }

  /** Prettier's `lineBreakCanBeConvertedToSpace` */
  lineBreakCanBeSpace(this: Pinned<Printer>, tokens: Lasting<Token[]>, index: usize): boolean {
    let token: Token | null;
    if (index >= 1) {
      const at = index - 1;
      token = at < tokens.length ? tokens[at] : null;
    } else {
      token = null;
    }
    const at = index + 1;
    if (!(token !== null && at < tokens.length)) return true;
    const next = tokens[at];
    const tokenKind = token.kind;
    const tokenKind2 = next.kind;
    if (tokenKind === TokenKind.NonCjk || tokenKind === TokenKind.KLetter) {
      if (tokenKind2 === TokenKind.NonCjk || tokenKind2 === TokenKind.KLetter) return true;
    }
    if (
      (tokenKind === TokenKind.KLetter && tokenKind2 === TokenKind.CjLetter) ||
      (tokenKind === TokenKind.CjLetter && tokenKind2 === TokenKind.KLetter)
    )
      return true;
    if (
      tokenKind === TokenKind.CjkPunctuation ||
      tokenKind2 === TokenKind.CjkPunctuation ||
      (tokenKind === TokenKind.CjLetter && tokenKind2 === TokenKind.CjLetter)
    )
      return false;
    // Between Chinese or Japanese and something else.
    const all = this.str(next.value);
    if (all.length > 0 && isAsciiPunctuation(all[0])) return true;
    const str = this.str(token.value);
    if (str.length > 0 && isAsciiPunctuation(str[str.length - 1])) return true;
    if (token.hasTrailingPunctuation || next.hasLeadingPunctuation) return false;
    return Printer.usesCjSpaces(tokens);
  }

  /** Prettier's `isBreakable`, except for the part that doesn't depend on the whitespace. */
  static isBreakable(tokens: Lasting<Token[]>, index: usize): boolean {
    let token: Token | null;
    if (index >= 1) {
      const at = index - 1;
      token = at < tokens.length ? tokens[at] : null;
    } else {
      token = null;
    }
    const at = index + 1;
    if (!(token !== null && at < tokens.length)) return true;
    const next = tokens[at];
    if (tokens[index].kind === TokenKind.NoSpace) return false;
    const kind = token.kind;
    const nextKind = next.kind;
    if ((kind === TokenKind.KLetter && nextKind === TokenKind.CjLetter) || (kind === TokenKind.CjLetter && nextKind === TokenKind.KLetter))
      return true;
    return !token.isCj() && !next.isCj();
  }

  /** Prettier's `printWhitespace`. `canBreak` means lines are wrapped and this isn't on a single line. */
  printWhitespace(
    this: Pinned<Printer>,
    tokens: Lasting<Token[]>,
    index: usize,
    proseWrap: ProseWrap,
    isLink: boolean,
    canBreak: boolean,
  ): Whitespace {
    const kind = tokens[index].kind;
    if (proseWrap === ProseWrap.Preserve && kind === TokenKind.Newline) return { kind: WhitespaceKind.Hardline };
    const canBeSpace = kind === TokenKind.Space || (kind === TokenKind.Newline && (isLink || this.lineBreakCanBeSpace(tokens, index)));
    const isBreakable =
      proseWrap === ProseWrap.Always && canBreak && (isLink ? kind !== TokenKind.NoSpace : Printer.isBreakable(tokens, index));
    if (isBreakable && canBeSpace) return { kind: WhitespaceKind.Line };
    if (isBreakable && !canBeSpace) return { kind: WhitespaceKind.Softline };
    if (!isBreakable && canBeSpace) return { kind: WhitespaceKind.Text, value: " " };
    return { kind: WhitespaceKind.Text, value: "" };
  }

  /** True if a line that starts with `word` could be parsed as something else: a quote, a list, a heading. */
  static mayStartBlock(word: Bytes): boolean {
    if (
      (word.length >= 1 && word[0] === ch(">")) ||
      (word.length === 1 && (word[0] === ch("*") || word[0] === ch("+") || word[0] === ch("-")))
    )
      return true;
    if (word.length >= 1 && word[0] === ch("#")) return word.length <= 6 && word.every(x => x === ch("#"));
    if (word.length >= 1 && (word[word.length - 1] === ch(")") || word[word.length - 1] === ch("."))) {
      const digits = cut(word, 0, word.length - 1);
      return digits.length !== 0 && digits.every(x => isAsciiDigit(x));
    }
    return false;
  }

  static addWhitespace(parts: Pinned<FillParts>, whitespace: Whitespace): void {
    switch (whitespace.kind) {
      case WhitespaceKind.Text: {
        const text = whitespace.value;
        parts.withContent(docFromString(text));
        return;
      }
      case WhitespaceKind.Line:
        parts.separator(DOC_LINE());
        return;
      case WhitespaceKind.Softline:
        parts.separator(DOC_SOFTLINE());
        return;
      case WhitespaceKind.Hardline:
        parts.hardline();
        return;
    }
  }

  /**
   * The same for a sentence that hasn't been split into words: it's ASCII, and lines aren't wrapped. Each stretch
   * that's printed unchanged is a single text here.
   */
  printPlainSentence(this: Pinned<Printer>, node: Pinned<Node>): Doc {
    const text = this.str(node.value);
    const isPreserved = this.options.proseWrap === ProseWrap.Preserve;
    const parts = pinned(FillParts.new(false));
    // The start of the text that hasn't been printed yet.
    let start: usize = 0;
    let from: usize = 0;
    // The next line break or tab, and the next two spaces, unless they're before `index`.
    let nextBreak: usize = indexOfAny(text, letters("\n\t")) ?? text.length;
    let nextSpaces: usize = indexOf(text, letters("  ")) ?? text.length;
    while (from < text.length) {
      // The next whitespace that isn't a single space.
      if (nextBreak < from) {
        const indexOfAny2 = indexOfAny(cut(text, from), letters("\n\t"));
        nextBreak = indexOfAny2 !== null ? from + indexOfAny2 : text.length;
      }
      if (nextSpaces < from) {
        const indexOf2 = indexOf(cut(text, from), letters("  "));
        nextSpaces = indexOf2 !== null ? from + indexOf2 : text.length;
      }
      const rest = cut(text, from);
      const lineLen = nextBreak - from;
      const len = Math.min(lineLen, nextSpaces - from);
      // A space before a line break or a tab belongs to the same whitespace.
      from += len - bitOf(len === lineLen && len > 0 && rest[len - 1] === ch(" "));
      let count = 0;
      for (let i = from; i < text.length; i++) {
        const byte = text[i];
        if (!(byte === 9 || byte === 10 || byte === 32)) break;
        count++;
      }
      if (count === 0) break;
      const whiteEnd = from + count;
      const whiteStart = from;
      from = whiteEnd;
      if (count === 1 && text[whiteStart] === ch(" ")) continue;
      if (start < whiteStart) parts.withContent(docFromBytes(cut(text, start, whiteStart)));
      start = whiteEnd;
      const hasNewline = containsChar(cut(text, whiteStart, whiteEnd), 10);
      if (!hasNewline || !isPreserved) {
        parts.withContent(docFromString(" "));
        continue;
      }
      // The word at the start of the next line, and whether it's that whole line.
      const word = cut(text, whiteEnd);
      let count2 = 0;
      for (const item of word) {
        if (!!(item === 9 || item === 10 || item === 32)) break;
        count2++;
      }
      const word2 = cut(word, 0, count2);
      const after = cut(text, whiteEnd + word2.length);
      let count3 = 0;
      for (const item of after) {
        if (!(item === 9 || item === 10 || item === 32)) break;
        count3++;
      }
      const after2 = cut(after, 0, count3);
      const isWholeLine = whiteEnd + word2.length === text.length || containsChar(after2, 10);
      if (Printer.mayStartBlock(word2) && !(isText(word2, "-") && isWholeLine)) {
        parts.withContent(docFromString(" "));
        continue;
      }
      parts.hardline();
      // A line that looks like a setext underline is escaped.
      const isFakeSetextLine =
        word2.length !== 0 &&
        isWholeLine &&
        (word2.every(x => x === ch("=")) || word2.every(x => x === ch("-"))) &&
        !node.isAligned &&
        !this.isMdx;
      if (isFakeSetextLine) parts.withContent(docFromString("\\"));
    }
    if (start < text.length) parts.withContent(docFromBytes(cut(text, start)));
    return parts.finish();
  }

  /**
   * True if `tokens[index]`, or the HTML after `sentence` when `index` is past the end, would stop being part of the
   * paragraph if wrapping put it at the start of a line. Prettier breaks the line there anyway. A `=` before a long
   * URL then ends up alone on its line, which turns the lines above it into a heading. A fence turns everything
   * after it into code.
   */
  mustNotStartLine(this: Pinned<Printer>, sentence: Pinned<Node>, tokens: Lasting<Token[]>, index: usize): boolean {
    const html = this.node(sentence.next);
    let word: Bytes;
    if (index < tokens.length) {
      const tokensWord = tokens[index];
      word = this.str(tokensWord.value);
    } else if (index >= tokens.length && html !== null && html.kind === Kind.Html) {
      word = this.str(html.value);
    } else {
      return false;
    }
    const word2 = cut(word, 0, indexOfCharUsize(word, 10) ?? word.length);
    let isCandidate: boolean;
    if (
      (word2.length >= 1 && word2[0] === ch("<")) ||
      (word2.length >= 3 && word2[0] === ch("`") && word2[1] === ch("`") && word2[2] === ch("`")) ||
      (word2.length >= 3 && word2[0] === ch("~") && word2[1] === ch("~") && word2[2] === ch("~")) ||
      (word2.length >= 2 && word2[0] === ch("$") && word2[1] === ch("$"))
    ) {
      isCandidate = true;
    } else if (word2.length >= 1 && (word2[0] === ch("=") || word2[0] === ch("-") || word2[0] === ch("_") || word2[0] === ch("*"))) {
      const first = word2[0];
      const rest: Bytes = cut(word2, 1);
      isCandidate = rest.every(x => x === first);
    } else {
      isCandidate = false;
    }
    const oxfmt = flavorIsOxfmt(this.options.flavor);
    const syntax: Syntax = this.isMdx
      ? { kind: SyntaxKind.Mdx }
      : !(this.isMdx as boolean) && oxfmt
        ? { kind: SyntaxKind.TwoLines }
        : { kind: SyntaxKind.MarkdownTwoLines };
    if (!isCandidate || !leavesParagraph(null, word2, syntax)) return false;
    if (leavesParagraph(null, concat(word2, letters(" a")).bytes(), syntax)) return true;
    // `word` only ends the paragraph if it's alone on its line, which happens if the next word doesn't fit.
    let width: usize = this.indentation + word2.length;
    let at: usize = index + 1;
    for (;;) {
      const at3 = at + 1;
      if (!(at < tokens.length && at3 < tokens.length)) break;
      const more = 1 + stringWidthAs(this.str(tokens[at3].value), this.options.flavor);
      width += more;
      if (width > this.options.lineWidth) return true;
      // Keep measuring if the word after `next` can't be wrapped onto a new line.
      const at4 = at + 2;
      const at5 = at + 3;
      if (at4 < tokens.length && at5 < tokens.length) {
        const then = tokens[at5];
        if (!Printer.mayStartBlock(this.str(then.value))) return false;
      } else if (at4 < tokens.length && !(at5 < tokens.length)) {
        return false;
      } else {
        if (sentence.next === NONE) return false;
      }
      at += 2;
    }
    return true;
  }

  /** Prettier's `printSentence` */
  printSentence(this: Pinned<Printer>, id: u32, node: Pinned<Node>): Doc {
    if (node.number === PLAIN) return this.printPlainSentence(node);
    const tokens = this.tokens(node);
    const canBreak = this.options.proseWrap === ProseWrap.Always && !this.isOnSingleLine(id);
    const emphasis = this.findAncestor(id, it => {
      const kind = it.kind;
      if (kind === Kind.Emphasis || kind === Kind.Strong) return true;
      return false;
    });
    const parts = pinned(FillParts.new(this.options.proseWrap === ProseWrap.Always));
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      if (token.isWord()) {
        parts.withContent(this.printWord(node, tokens, index, emphasis));
        continue;
      }
      const at = index + 1;
      const next = at < tokens.length ? tokens[at] : null;
      const at2 = index + 2;
      const afterNext = at2 < tokens.length ? tokens[at2] : null;
      const isNextFakeSetextLine =
        token.kind === TokenKind.Newline &&
        next !== null &&
        isText(this.str(next.value), "-") &&
        (afterNext === null || (afterNext !== null && afterNext.kind === TokenKind.Newline));
      const joins =
        (next !== null &&
          Printer.mayStartBlock(this.str(next.value)) &&
          !(afterNext !== null && afterNext.kind === TokenKind.NoSpace) &&
          !(this.options.proseWrap === ProseWrap.Preserve && isNextFakeSetextLine)) ||
        (canBreak && this.mustNotStartLine(node, tokens, index + 1));
      const proseWrap = joins ? ProseWrap.Never : this.options.proseWrap;
      Printer.addWhitespace(parts, this.printWhitespace(tokens, index, proseWrap, false, canBreak));
    }
    return parts.finish();
  }

  /** Prettier's `printWord`. `emphasis` is the emphasis or strong emphasis that contains it. */
  printWord(this: Pinned<Printer>, sentence: Pinned<Node>, tokens: Lasting<Token[]>, index: usize, emphasis: u32 | null): Doc {
    const text = this.str(tokens[index].value);
    if (this.isMdx) return this.printWordLegacy(sentence, text, index === 0);
    let previous: Token | null;
    if (index >= 1) {
      const at = index - 1;
      previous = at < tokens.length ? tokens[at] : null;
    } else {
      previous = null;
    }
    const at = index + 1;
    const next = at < tokens.length ? tokens[at] : null;
    if (emphasis === null) {
      // A line that looks like a setext underline is escaped: `Previous line↵␣␣␣␣===`.
      const isFakeSetextLine =
        this.options.proseWrap === ProseWrap.Preserve &&
        (text.every(x => x === ch("=")) || text.every(x => x === ch("-"))) &&
        previous !== null &&
        previous.kind === TokenKind.Newline &&
        (next === null || (next !== null && next.kind === TokenKind.Newline));
      if (isFakeSetextLine) return docFromBuf(concat(letters("\\"), text));
      return docFromBytes(text);
    }
    if (indexOfAny(text, letters("*_")) === null) return docFromBytes(text);
    const units = pinned(new Vec<u16>());
    for (let next: usize = 0; next < text.length;) {
      const found = charInBytes(text, next);
      next = next + found[1];
      const c = found[0];
      for (const item of vecCopied(encodeUtf16Char(c, [0, 0])).all()) {
        units.push(item);
      }
    }
    // At the very start of the emphasis.
    if (index === 0 && (text[0] === 42 || text[0] === 95) && sentence.previous === NONE && sentence.parent === emphasis)
      units.insert(0, 92);
    const f = (token: Token | null, isLast: boolean): u16 | null => {
      if (token === null) return null;
      switch (token.kind) {
        case TokenKind.NoSpace:
          return null;
        case TokenKind.Space:
          return 32;
        case TokenKind.Newline:
          return 10;
        default: {
          const text = this.str(token.value);
          let c: u32;
          if (isLast) {
            const char = lastChar(text);
            if (char === null) return null;
            c = char[0];
          } else {
            const char = firstChar(text);
            if (char === null) return null;
            c = char[0];
          }
          const buffer: Lasting<u16[]> = [0, 0];
          const encoded = encodeUtf16Char(c, buffer);
          if (isLast) return encoded.length > 0 ? encoded[encoded.length - 1] : null;
          return encoded.length > 0 ? encoded[0] : null;
        }
      }
    };
    const before = f(previous, true);
    const f2 = (token: Token | null, isLast: boolean): u16 | null => {
      if (token === null) return null;
      switch (token.kind) {
        case TokenKind.NoSpace:
          return null;
        case TokenKind.Space:
          return 32;
        case TokenKind.Newline:
          return 10;
        default: {
          const text = this.str(token.value);
          let c: u32;
          if (isLast) {
            const char = lastChar(text);
            if (char === null) return null;
            c = char[0];
          } else {
            const char = firstChar(text);
            if (char === null) return null;
            c = char[0];
          }
          const buffer: Lasting<u16[]> = [0, 0];
          const encoded = encodeUtf16Char(c, buffer);
          if (isLast) return encoded.length > 0 ? encoded[encoded.length - 1] : null;
          return encoded.length > 0 ? encoded[0] : null;
        }
      }
    };
    const escaped = pinned(escapeDelimiterRuns(units.all(), before, f2(next, false)));
    const iterator: Pinned<DecodeUtf16> = new DecodeUtf16(escaped.all(), null);
    const vec = pinned(new Vec<u32>());
    for (let next: u32 | ThrownDecodeUtf16Error | null = iterator.next(); next !== null; next = iterator.next()) {
      let result: u32;
      try {
        if (next instanceof ThrownDecodeUtf16Error) throw next;
        result = next;
      } catch (e) {
        if (!(e instanceof ThrownDecodeUtf16Error)) throw e;
        result = 65533;
      }
      vec.push(result);
    }
    return docFromBuf(Buf.ofText(textOf(vec.all())));
  }

  /** Prettier's `printWordLegacy`: every `*` is escaped, and `_` at the ends of a word and next to punctuation. */
  printWordLegacy(this: Pinned<Printer>, sentence: Pinned<Node>, text: Bytes, isFirst: boolean): Doc {
    if (indexOfAny(text, letters("*_")) === null) return docFromBytes(text);
    const chars = pinned(roomy<u32>(text.length + 4));
    for (let next: usize = 0; next < text.length;) {
      const found = charInBytes(text, next);
      next = next + found[1];
      const c = found[0];
      if (c === ch("*")) chars.push(ch("\\"));
      chars.push(c);
    }
    // `(^|punctuation)(_+)|(_+)(punctuation|$)`
    let escaped: string = "";
    let index: usize = 0;
    for (;;) {
      const at = index;
      if (at >= chars.length) break;
      const c = chars.room[at];
      let len: usize;
      if (index === 0 && c === ch("_")) {
        const from = 0 as usize;
        const from2 = Math.min(from, chars.length);
        let count = 0;
        for (let i = from2; i < chars.length; i++) {
          if (chars.room[i] !== ch("_")) break;
          count++;
        }
        len = count;
      } else {
        let punctuation = preprocessIsPunctuation(c);
        if (punctuation) {
          const from = index + 1;
          const from2 = Math.min(from, chars.length);
          let count = 0;
          for (let i = from2; i < chars.length; i++) {
            if (chars.room[i] !== ch("_")) break;
            count++;
          }
          punctuation = count > 0;
        }
        if (punctuation) {
          const from = index + 1;
          const from2 = Math.min(from, chars.length);
          let count = 0;
          for (let i = from2; i < chars.length; i++) {
            if (chars.room[i] !== ch("_")) break;
            count++;
          }
          len = 1 + count;
        } else if (c === ch("_")) {
          const from2 = Math.min(index, chars.length);
          let count = 0;
          for (let i = from2; i < chars.length; i++) {
            if (chars.room[i] !== ch("_")) break;
            count++;
          }
          const at = index + count;
          if (at >= chars.length) {
            len = count;
          } else {
            if (at < chars.length && preprocessIsPunctuation(chars.room[at])) {
              len = count + 1;
            } else if (at < chars.length && count > 1) {
              // The last of them is punctuation itself.
              len = count;
            } else {
              len = 0;
            }
          }
        } else {
          len = 0;
        }
      }
      if (len === 0) {
        escaped += utf8Of(c);
      } else {
        const to = index + len;
        for (let i = index; i < to; i++) {
          const c = chars.room[i];
          if (c === ch("_")) escaped += utf8Of(ch("\\"));
          escaped += utf8Of(c);
        }
      }
      index += Math.max(len, 1);
    }
    // After an autolink, a backslash would become part of it.
    const parent = this.node(sentence.parent);
    if (
      isFirst &&
      (this.isAutolink(sentence.previous) ||
        (parent !== null && parent.kind === Kind.Emphasis && sentence.previous === NONE && this.isAutolink(parent.previous)))
    ) {
      const bytes = bytesNear(escaped);
      let prefix: usize = 0;
      for (;;) {
        const marker = prefix + bitOf(prefix < bytes.length && bytes[prefix] === ch("\\"));
        if (!(marker < bytes.length && (bytes[marker] === 42 || bytes[marker] === 95))) break;
        prefix = marker + 1;
      }
      const at = prefix;
      const x = escaped;
      const first = x.slice(0, at);
      const rest = x.slice(at);
      escaped = first;
      const text = escaped;
      const all = pinned(new Vec<u32>());
      for (let next: usize = 0; next < text.length;) {
        const at = next;
        const found = charIn(text, at);
        next = at + found[1];
        const c = found[0];
        if (c === ch("\\")) continue;
        all.push(c);
      }
      escaped = textOf(all.all());
      escaped += rest;
    }
    return docFromBuf(Buf.ofText(escaped));
  }

  /** The content of a reference whose label is its text: unchanged, except for where its lines break. */
  printSameContent(this: Pinned<Printer>, id: u32, node: Pinned<Node>): Doc {
    const source = this.source(node);
    const tokens = pinned(new Vec<Token>());
    const start = node.start;
    splitText(source, (from, to) => Str.source((start + (from >>> 0)) >>> 0, (start + (to >>> 0)) >>> 0), tokens);
    const canBreak = this.options.proseWrap === ProseWrap.Always && !this.isOnSingleLine(id);
    const parts = pinned(FillParts.new(this.options.proseWrap === ProseWrap.Always));
    const all = tokens.all();
    for (let index = 0; index < all.length; index++) {
      const token = all[index];
      if (token.isWord()) {
        parts.withContent(docFromBytes(this.str(token.value)));
      } else {
        Printer.addWhitespace(parts, this.printWhitespace(tokens.all(), index, this.options.proseWrap, true, canBreak));
      }
    }
    return parts.finish();
  }

  /** Prettier's `prevOrNextWord`: true if a word is right before or after `node`. */
  hasWordNextTo(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    const word = (sibling: u32, isLast: boolean): [boolean, u32] | null => {
      // For the word at that end of the sentence `sibling`: whether it has punctuation there, and the character.
      const sentence = this.node(sibling);
      if (!(sentence !== null && sentence.kind === Kind.Sentence)) return null;
      if (sentence.number === PLAIN) {
        const text = this.str(sentence.value);
        const byte = isLast ? (text.length > 0 ? text[text.length - 1] : null) : text.length > 0 ? text[0] : null;
        if (byte === null) return null;
        return !(byte === 9 || byte === 10 || byte === 32) ? [isAsciiPunctuation(byte), byte] : null;
      }
      const tokens = this.tokens(sentence);
      const word2 = isLast ? (tokens.length > 0 ? tokens[tokens.length - 1] : null) : tokens.length > 0 ? tokens[0] : null;
      if (!(word2 !== null && word2.isWord())) return null;
      const text = this.str(word2.value);
      if (isLast) {
        const hasTrailingPunctuation = word2.hasTrailingPunctuation;
        const char = lastChar(text);
        if (char === null) return null;
        return [hasTrailingPunctuation, char[0]];
      }
      const hasLeadingPunctuation = word2.hasLeadingPunctuation;
      const char = firstChar(text);
      if (char === null) return null;
      return [hasLeadingPunctuation, char[0]];
    };
    const it = word(node.previous, true);
    if (it !== null) {
      const isPunctuation = flavorIsOxfmt(this.options.flavor) ? isUnicodePunctuation(it[1]) : it[0];
      if (!isPunctuation && !isCommonmarkWhitespace(it[1])) return true;
    }
    const it2 = word(node.next, false);
    if (it2 !== null) {
      // oxfmt asks its parser, which counts symbols as punctuation.
      const isPunctuation = flavorIsOxfmt(this.options.flavor) ? isUnicodePunctuation(it2[1]) : it2[0];
      return !isPunctuation && !isCommonmarkWhitespace(it2[1]);
    }
    return false;
  }

  /** Prettier's `printUrl`. `is_in_parentheses` means it can't contain an unescaped `)`. */
  printUrl(this: Pinned<Printer>, url: Bytes, isInParentheses: boolean): Doc {
    if (url.length === 0 && !this.isMdx) return docFromString("<>");
    if (flavorIsOxfmt(this.options.flavor)) return docFromBuf(oxfmtUrl(url, isInParentheses));
    const isDangerous = containsChar(url, ch(" ")) || (isInParentheses && containsChar(url, ch(")")));
    if (!isDangerous) return docFromBytes(url);
    const encoded = pinned(new Buf(url.length + 2));
    encoded.push(ch("<"));
    for (const byte of url) {
      if (byte === ch("<")) {
        encoded.addShort(0x433325n, 3);
      } else if (byte === ch(">")) {
        encoded.addShort(0x453325n, 3);
      } else {
        encoded.push(byte);
      }
    }
    encoded.push(ch(">"));
    return docFromBuf(encoded);
  }

  /** Prettier's `printTitle` */
  printTitle(this: Pinned<Printer>, title: Str, hasSpace: boolean): Doc {
    let title2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: this.str(title) } as Cow<Bytes, Pinned<Buf>>;
    if (cowDeref_U8s(title2).length === 0) return DOC_EMPTY();
    // `title.replaceAll(/\\(?=["')])/g, "")`
    if (this.isMdx && containsChar(cowDeref_U8s(title2), ch("\\"))) {
      const all = cowDeref_U8s(title2);
      const buf = pinned(new Buf());
      for (let item = 0; item < all.length; item++) {
        const allItem = all[item];
        if (allItem === ch("\\")) {
          const all = cowDeref_U8s(title2);
          const at = item + 1;
          if (!!(at < all.length && (all[at] === 34 || all[at] === 39 || all[at] === 41))) continue;
        }
        buf.push(allItem);
      }
      title2 = { kind: CowKind.Owned, value: buf } as Cow<Bytes, Pinned<Buf>>;
    }
    const title3 = cowDeref_U8s(title2);
    const printed = pinned(new Buf(title3.length + 3));
    if (hasSpace) printed.push(ch(" "));
    if (flavorIsOxfmt(this.options.flavor)) {
      const isInParentheses =
        containsChar(title3, ch('"')) && containsChar(title3, ch("'")) && !containsChar(title3, ch("(")) && !containsChar(title3, ch(")"));
      let preferred: u8;
      let alternate: u8;
      if (quoteStyleIsDouble(this.options.quoteStyle)) {
        preferred = ch('"');
        alternate = ch("'");
      } else {
        preferred = ch("'");
        alternate = ch('"');
      }
      const x = immutableCountChar(title3, preferred) > immutableCountChar(title3, alternate);
      let open: u8;
      let close: u8;
      if (isInParentheses) {
        open = ch("(");
        close = ch(")");
      } else if (x) {
        open = alternate;
        close = alternate;
      } else {
        open = preferred;
        close = preferred;
      }
      printed.push(open);
      for (let index = 0; index < title3.length; index++) {
        const byte = title3[index];
        const isEscaped =
          byte === ch("\\") ||
          (byte === ch("&") ? characterReference(cut(title3, index), null) !== null : byte === open && !isInParentheses);
        if (isEscaped) printed.push(ch("\\"));
        printed.push(byte);
      }
      printed.push(close);
      // In a definition a title's lines are printed as is.
      if (!hasSpace || !containsChar(title3, 10)) return docFromBuf(printed);
      const lines = pinned(new Vec<Doc>());
      const iterator = split(printed.bytes(), letters("\n"));
      let count = 0;
      for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
        const i = count++;
        if (i > 0) lines.push(verbatimLine());
        lines.push(docFromBuf(Buf.of(line)));
      }
      return { kind: DocKind.Array, value: lines };
    }
    if (containsChar(title3, ch('"')) && containsChar(title3, ch("'")) && !containsChar(title3, ch(")"))) {
      printed.push(ch("("));
      printed.add(title3);
      printed.push(ch(")"));
      return docFromBuf(printed);
    }
    let preferred: u8;
    let alternate: u8;
    if (quoteStyleIsDouble(this.options.quoteStyle)) {
      preferred = ch('"');
      alternate = ch("'");
    } else {
      preferred = ch("'");
      alternate = ch('"');
    }
    const quote = immutableCountChar(title3, preferred) > immutableCountChar(title3, alternate) ? alternate : preferred;
    printed.push(quote);
    for (const byte of title3) {
      if (byte === ch("\\") || byte === quote) printed.push(ch("\\"));
      printed.push(byte);
    }
    printed.push(quote);
    return docFromBuf(printed);
  }

  /** Prettier's `printLinkReference`: `[label]` */
  printLabel(this: Pinned<Printer>, label: Str): Doc {
    const label2 = this.str(label);
    const printed = pinned(new Buf(label2.length + 2));
    printed.push(ch("["));
    // The collapse-white-space package: every run of whitespace becomes a space.
    let rest = label2;
    while (rest.length !== 0) {
      const trimmed = trimJsWhitespaceStart(rest);
      if (trimmed.length < rest.length) {
        printed.push(ch(" "));
        rest = trimmed;
        continue;
      }
      const char = firstChar(rest);
      const len = char !== null ? char[1] : 1;
      const x = rest[0];
      if (x === 92 || x === 91 || x === 93) printed.push(ch("\\"));
      printed.add(cut(rest, 0, len));
      rest = cut(rest, len);
    }
    printed.push(ch("]"));
    return docFromBuf(printed);
  }

  /** Prettier's `getBracketContent`: the text between `node`'s first `[` and the `]` that closes it. */
  bracketContent(this: Pinned<Printer>, node: Pinned<Node>): Bytes | null {
    const source = this.source(node);
    const first = indexOfCharUsize(source, ch("["));
    if (first === null) return null;
    const index = first + 1;
    let depth: i32 = 1;
    let at: usize = index;
    for (;;) {
      if (at >= source.length) break;
      const byte = source[at];
      switch (byte) {
        case ch("\\"): {
          // The character after it, however many bytes it takes.
          const x = firstChar(cut(source, Math.min(at + 1, source.length)));
          at += 1 + (x !== null ? x[1] : 1);
          continue;
        }
        case ch("["):
          depth = (depth + 1) | 0;
          break;
        case ch("]"):
          depth = (depth - 1) | 0;
          if (depth === 0) return cut(source, first + 1, at);
          break;
      }
      at++;
    }
    return null;
  }

  printImageAlt(this: Pinned<Printer>, node: Pinned<Node>): Doc {
    if (flavorIsOxfmt(this.options.flavor)) return replaceEndOfLine(this.str(node.third), verbatimLine);
    const alt = this.bracketContent(node);
    if (alt !== null && alt.length !== 0 && !this.isMdx) return docFromBytes(alt);
    return docFromBytes(this.str(node.third));
  }

  /**
   * True if `node`, an emphasis or a strong emphasis, has another of its kind right before or after it, or is at an
   * end of one that does. Prettier gives both the same marker: `*a*_b_` becomes `_a__b_`, which is one emphasis, and
   * `**a**__b__` becomes `**a****b**`.
   */
  keepsMarker(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    for (;;) {
      const id = node.previous;
      const node2 = this.node(id);
      if (node2 !== null && node2.kind === node.kind) return true;
      const nodeId = node.next;
      const node3 = this.node(nodeId);
      if (node3 !== null && node3.kind === node.kind) return true;
      const parent = this.node(node.parent);
      if (parent !== null && parent.kind === node.kind && (node.previous === NONE || node.next === NONE)) {
        node = parent;
      } else {
        return false;
      }
    }
  }

  /**
   * True if a `*` delimiter of `node`, an emphasis, touches a literal `*`, and the text around `node` has another
   * `*` run that the literal one could pair with. In `**a*(*)` the first and last `*` are literal because the run of
   * two and the run of one add up to three. Printed as `*_a_(*)`, they would pair up.
   */
  isCutFromLongerRun(this: Pinned<Printer>, node: Pinned<Node>): boolean {
    const { start, end } = node;
    const holds = start > 0 && holdsFor(start - 1, at => at < this.original.length && this.original[at] === ch("*"));
    const holds2 = holds && isSomeAnd(this.kind(node.previous), kind => kind === Kind.Sentence || kind === Kind.Text);
    const isInRun =
      holds2 ||
      (end < this.original.length &&
        this.original[end] === ch("*") &&
        isSomeAnd(this.kind(node.next), kind => kind === Kind.Sentence || kind === Kind.Text));
    if (this.isMdx || !(start < this.original.length && this.original[start] === ch("*")) || !isInRun) return false;
    const bytes: [Bytes, Bytes] =
      start <= this.original.length ? [cut(this.original, 0, start), cut(this.original, start)] : [NOTHING, NOTHING];
    const [before, after] = bytes;
    let count = 0;
    for (let i = before.length - 1; i >= 0; i--) {
      if (before[i] !== ch("*")) break;
      count++;
    }
    const runStart = start - count;
    const from = end - start;
    const after2 = from <= after.length ? cut(after, from) : NOTHING;
    let count2 = 0;
    for (const item of after2) {
      if (item !== ch("*")) break;
      count2++;
    }
    const runEnd = end + count2;
    const iterator = pinned(this.tree.children(node.parent));
    let found: boolean = false;
    for (let id: u32 | null = iterator.iteratorNext(); id !== null; id = iterator.iteratorNext()) {
      const kind = this.kind(id);
      if (!(kind !== null && (kind === Kind.Sentence || kind === Kind.Text))) continue;
      const sibling = this.node(id);
      if (sibling !== null) {
        let isEscaped: boolean = false;
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([sibling.start, sibling.end]);
        const refFrom = ref.value[0];
        const end = ref.value[1];
        let holds: boolean = false;
        for (let item = refFrom; item < end; item++) {
          let isOtherStar: boolean =
            item < this.original.length && this.original[item] === ch("*") && !isEscaped && !(item >= runStart && item < runEnd);
          if (isOtherStar) {
            let byte: u8 | null;
            if (item >= 1) {
              const at = item - 1;
              byte = at < this.original.length ? this.original[at] : null;
            } else {
              byte = null;
            }
            let holds: boolean = byte === null || (byte !== null && (byte === 32 || byte === 9 || byte === 10));
            if (holds) {
              const at = item + 1;
              const byte = at < this.original.length ? this.original[at] : null;
              holds = byte === null || (byte !== null && (byte === 32 || byte === 9 || byte === 10));
            }
            isOtherStar = !holds;
          }
          isEscaped = item < this.original.length && this.original[item] === ch("\\") && !isEscaped;
          if (isOtherStar) {
            holds = true;
            break;
          }
        }
        if (holds) {
          found = true;
          break;
        }
      }
    }
    return found;
  }

  /** Prettier's `printMdast` */
  printMdast(this: Pinned<Printer>, id: u32, node: Pinned<Node>): Doc {
    if (this.isInLabel) return this.printSameContent(id, node);
    switch (node.kind) {
      case Kind.Root:
        if (node.firstChild === NONE) return DOC_EMPTY();
        return { kind: DocKind.Array, value: pinned(vecOf([this.printRoot(id), hardline()])) };
      case Kind.FrontMatter:
        return this.printFrontMatter(node);
      case Kind.Paragraph: {
        const parts = pinned(FillParts.new(this.options.proseWrap === ProseWrap.Always));
        let child: u32 = node.firstChild;
        for (;;) {
          const node = this.node(child);
          if (node === null) break;
          const next = node.next;
          const doc = this.print(child);
          parts.flatten(doc);
          child = next;
        }
        if (this.wouldBeFrontMatter(node)) {
          return { kind: DocKind.Array, value: pinned(vecOf([docFromString("\\"), parts.finish()])) };
        }
        return parts.finish();
      }
      case Kind.Sentence:
        return this.printSentence(id, node);
      case Kind.Emphasis: {
        let style: Bytes;
        if (this.isAutolink(node.firstChild) || this.keepsMarker(node) || this.isCutFromLongerRun(node)) {
          const all = this.source(node);
          style = 1 <= all.length ? cut(all, 0, 1) : letters("_");
        } else {
          const parent = this.node(node.parent);
          const isInStrongNextToWord = parent !== null && parent.kind === Kind.Strong && this.hasWordNextTo(parent);
          const needsAsterisk = this.hasWordNextTo(node) || isInStrongNextToWord || this.hasAncestor(id, it => it.kind === Kind.Emphasis);
          if (needsAsterisk) {
            style = letters("*");
          } else {
            style = letters("_");
          }
        }
        return { kind: DocKind.Array, value: pinned(vecOf([docFromBytes(style), this.printChildren(id), docFromBytes(style)])) };
      }
      case Kind.Strong: {
        const keepsMarker = this.keepsMarker(node);
        let style: Bytes;
        if (keepsMarker) {
          const all = this.source(node);
          style = 2 <= all.length ? cut(all, 0, 2) : letters("**");
        } else {
          style = letters("**");
        }
        return { kind: DocKind.Array, value: pinned(vecOf([docFromBytes(style), this.printChildren(id), docFromBytes(style)])) };
      }
      case Kind.Delete:
        return { kind: DocKind.Array, value: pinned(vecOf([docFromString("~~"), this.printChildren(id), docFromString("~~")])) };
      case Kind.InlineCode:
        return this.printInlineCode(id, node);
      case Kind.WikiLink: {
        const slice = this.str(node.value);
        const hasTabOrLineBreak = indexOfAny(slice, letters("\t\n")) !== null;
        if (this.options.proseWrap === ProseWrap.Preserve || !hasTabOrLineBreak) {
          return { kind: DocKind.Array, value: pinned(vecOf([docFromString("[["), docFromBytes(slice), docFromString("]]")])) };
        }
        const contents = pinned(new Buf(slice.length));
        for (const byte of slice) {
          if (!((byte === 9 || byte === 10) && contents.length > 0 && contents.room[contents.length - 1] === 0)) {
            if (byte === 9 || byte === 10) {
              contents.push(0);
            } else {
              contents.push(byte);
            }
          }
        }
        for (let i = 0; i < contents.length; i++) {
          if (contents.room[i] !== 0) continue;
          contents.room[i] = ch(" ");
        }
        return { kind: DocKind.Array, value: pinned(vecOf([docFromString("[["), docFromBuf(contents), docFromString("]]")])) };
      }
      case Kind.Link: {
        const all = this.source(node);
        if (all.length > 0 && all[0] === ch("<")) {
          const url = this.str(node.value);
          // `<hello@example.com>` has the URL `mailto:hello@example.com`.
          const address = stripPrefix(url, "mailto:");
          const url2 = address !== null && !startsWithText(cut(this.source(node), 1), "mailto:") ? address : url;
          return { kind: DocKind.Array, value: pinned(vecOf([docFromString("<"), docFromBytes(url2), docFromString(">")])) };
        }
        if (all.length > 0 && all[0] === ch("[")) {
          return {
            kind: DocKind.Array,
            value: pinned(
              vecOf([
                docFromString("["),
                this.printChildren(id),
                docFromString("]("),
                this.printUrl(this.str(node.value), true),
                this.printTitle(node.second, true),
                docFromString(")"),
              ]),
            ),
          };
        }
        return docFromBytes(this.source(node));
      }
      case Kind.Image:
        return {
          kind: DocKind.Array,
          value: pinned(
            vecOf([
              docFromString("!["),
              this.printImageAlt(node),
              docFromString("]("),
              this.printUrl(this.str(node.value), true),
              this.printTitle(node.second, true),
              docFromString(")"),
            ]),
          ),
        };
      case Kind.Blockquote: {
        const children = this.indented(2, printer => printer.printChildren(id));
        const children2 = this.contentOfContainer(children);
        return {
          kind: DocKind.Array,
          value: pinned(
            vecOf([
              docFromString("> "),
              { kind: DocKind.Align, first: { kind: AlignmentKind.Text, value: "> " }, second: boxed<Doc>(children2) },
            ]),
          ),
        };
      }
      case Kind.Heading: {
        const children = this.printChildren(id);
        // In MDX a setext heading is printed as `## text`. That form ends at the first line break, so a heading
        // that still has one keeps its underline. Prettier never gets here: remark-parse 8 reads two lines of
        // text above `---` as a paragraph and a thematic break.
        if (this.isSetextHeading(node) && (!this.isMdx || hasLineBreak(children))) {
          const lastLine = cut(this.original, this.tree.lineStart(Math.max(node.end - 1, 0)), node.end);
          const index = indexOfCharUsize(lastLine, ch("="));
          const lastLineIndexOfCharUsize = indexOfCharUsize(lastLine, ch("-"));
          const x = orderOfOptions(lastLineIndexOfCharUsize, index, (x, y) => orderOf(x, y)) < 0 ? index : lastLineIndexOfCharUsize;
          const underline = cut(lastLine, x ?? Math.max(lastLine.length - 1, 0));
          return { kind: DocKind.Array, value: pinned(vecOf([children, hardline(), docFromBytes(underline)])) };
        }
        return {
          kind: DocKind.Array,
          value: pinned(vecOf([docFromBuf(concat(cut(letters("######"), 0, Math.min(node.number, 6)), letters(" "))), children])),
        };
      }
      case Kind.Code:
        return this.printCode(id, node, null);
      case Kind.Html: {
        let text = this.str(node.value);
        if (this.kind(node.parent) === Kind.Root && node.next === NONE) text = trimJsWhitespaceEnd(text);
        if (flavorIsOxfmt(this.options.flavor)) text = stripSuffix(text, "\n") ?? text;
        const isComment = text.length >= 7 && startsWithText(text, "<!--") && endsWithText(text, "-->");
        // In inline content, what follows it is measured from its last line break on.
        const kind = this.kind(node.parent);
        const x = kind !== null && Printer.isInlineWrapper(kind);
        if (!x) return this.lines(text, !isComment);
        if (x && flavorIsOxfmt(this.options.flavor)) return replaceEndOfLine(text, verbatimLine);
        if (x && isComment) return replaceEndOfLine(text, hardline);
        return replaceEndOfLine(text, () => markAsRoot(literalline()));
      }
      case Kind.List:
        return this.printList(id, node);
      case Kind.ListItem:
      case Kind.TableRow:
        return DOC_EMPTY();
      case Kind.Import:
      case Kind.Export:
      case Kind.Jsx:
        return docFromBytes(trimJsWhitespaceEnd(this.str(node.value)));
      case Kind.EsComment:
        return {
          kind: DocKind.Array,
          value: pinned(vecOf([docFromString("{/* "), docFromBytes(this.str(node.value)), docFromString(" */}")])),
        };
      case Kind.ThematicBreak: {
        const list = this.findAncestor(id, it => it.kind === Kind.List);
        let usesAsterisks: boolean;
        if (list !== null) {
          usesAsterisks = !this.usesAlternateMarker(list);
        } else {
          // oxfmt: at the start of a document `---` would start front matter.
          usesAsterisks = flavorIsOxfmt(this.options.flavor) && this.kind(node.parent) === Kind.Root;
          if (usesAsterisks) {
            const kind = this.kind(node.previous);
            usesAsterisks = kind === null || kind === Kind.FrontMatter;
          }
        }
        return docFromString(usesAsterisks ? "***" : "---");
      }
      case Kind.LinkReference: {
        const isInLabel = node.referenceType !== ReferenceType.Full;
        const wasInLabel = this.isInLabel;
        this.isInLabel = isInLabel;
        const children = this.printChildren(id);
        this.isInLabel = wasInLabel as boolean;
        const doc = docFromString("[");
        const doc2 = docFromString("]");
        const referenceType = node.referenceType;
        let doc3: Doc;
        switch (referenceType) {
          case ReferenceType.Full:
            doc3 = this.printLabel(node.value);
            break;
          case ReferenceType.Collapsed:
            doc3 = docFromString("[]");
            break;
          default:
            doc3 = DOC_EMPTY();
            break;
        }
        return { kind: DocKind.Array, value: pinned(vecOf([doc, children, doc2, doc3])) };
      }
      case Kind.ImageReference:
        switch (node.referenceType) {
          case ReferenceType.Full:
            return {
              kind: DocKind.Array,
              value: pinned(vecOf([docFromString("!["), this.printImageAlt(node), docFromString("]"), this.printLabel(node.value)])),
            };
          case ReferenceType.Collapsed:
            if (this.isMdx) {
              return {
                kind: DocKind.Array,
                value: pinned(vecOf([docFromString("!["), this.printImageAlt(node), docFromString("][]")])),
              };
            }
            return {
              kind: DocKind.Array,
              value: pinned(vecOf([docFromString("!"), this.printLabel(node.value), docFromString("[]")])),
            };
          default:
            if (this.isMdx) {
              return {
                kind: DocKind.Array,
                value: pinned(vecOf([docFromString("!["), this.printImageAlt(node), docFromString("]")])),
              };
            }
            return { kind: DocKind.Array, value: pinned(vecOf([docFromString("!"), this.printLabel(node.value)])) };
        }
        break;
      case Kind.Definition: {
        const isNull = node.second.isNull();
        let title: Doc;
        if (isNull) {
          title = DOC_EMPTY();
        } else {
          const proseWrap = this.options.proseWrap;
          title = {
            kind: DocKind.Array,
            value: pinned(vecOf([proseWrap === ProseWrap.Always ? DOC_LINE() : docFromString(" "), this.printTitle(node.second, false)])),
          };
        }
        const printLabel = this.printLabel(node.third);
        const proseWrap = this.options.proseWrap;
        return group({
          kind: DocKind.Array,
          value: pinned(
            vecOf([
              printLabel,
              docFromString(":"),
              indent({
                kind: DocKind.Array,
                value: pinned(
                  vecOf([
                    proseWrap === ProseWrap.Always ? DOC_LINE() : docFromString(" "),
                    this.printUrl(this.str(node.value), false),
                    title,
                  ]),
                ),
              }),
            ]),
          ),
        });
      }
      case Kind.FootnoteReference:
        return {
          kind: DocKind.Array,
          value: pinned(vecOf([docFromString("[^"), docFromBytes(this.str(node.value)), docFromString("]")])),
        };
      case Kind.Directive: {
        // oxfmt's `Block::ContainerDirective`: the two lines are printed verbatim. An empty line after the first
        // and before the second is kept.
        const openingLine = this.startLine(node);
        const opening = this.str(node.value);
        const parts = pinned(vecOf([docFromBytes(opening)]));
        let lastLine: u32 = openingLine;
        const first = this.node(node.firstChild);
        const last = this.node(node.lastChild);
        if (first !== null && last !== null) {
          const isEmptyLine = this.startLine(first) > (openingLine + 1) >>> 0;
          // Its trailing whitespace stays.
          const x = endsWithText(opening, " ") || endsWithText(opening, "\t");
          if (x && isEmptyLine) {
            parts.push({ kind: DocKind.Array, value: pinned(vecOf([markAsRoot(literalline()), hardline()])) });
          } else if (x) {
            parts.push(markAsRoot(literalline()));
          } else {
            parts.push(isEmptyLine ? { kind: DocKind.Array, value: pinned(vecOf([hardline(), hardline()])) } : hardline());
          }
          lastLine = this.endLine(last);
          parts.push(this.printChildren(id));
        }
        if (!node.second.isNull()) {
          const isEmptyLine = this.endLine(node) > (lastLine + 1) >>> 0;
          parts.push(isEmptyLine ? { kind: DocKind.Array, value: pinned(vecOf([hardline(), hardline()])) } : hardline());
          parts.push(docFromBytes(this.str(node.second)));
        }
        return { kind: DocKind.Array, value: parts };
      }
      case Kind.FootnoteDefinition: {
        const node2 = this.node(node.firstChild);
        const onlyParagraph = node2 !== null && node2.kind === Kind.Paragraph && node.firstChild === node.lastChild ? node2 : null;
        let isInline: boolean;
        if (onlyParagraph !== null) {
          switch (this.options.proseWrap) {
            case ProseWrap.Never:
              if (flavorIsOxfmt(this.options.flavor)) {
                isInline = !this.hasHardBreak(node.firstChild);
                break;
              }
              isInline = true;
              break;
            case ProseWrap.Preserve:
              isInline = this.startLine(onlyParagraph) === this.endLine(onlyParagraph);
              break;
            default:
              isInline = false;
              break;
          }
        } else {
          isInline = false;
        }
        let children: Doc;
        if (isInline) {
          children = this.printChildren(id);
        } else {
          const first = node.firstChild;
          const children2 = this.indented(4, printer =>
            printer.printChildrenWith(id, (printer2, child) => {
              const doc = printer2.print(child);
              return child === first ? group({ kind: DocKind.Array, value: pinned(vecOf([DOC_SOFTLINE(), doc])) }) : doc;
            }),
          );
          children = group(alignWithSpaces(4, children2));
        }
        return {
          kind: DocKind.Array,
          value: pinned(vecOf([docFromString("[^"), docFromBytes(this.str(node.value)), docFromString("]: "), children])),
        };
      }
      case Kind.Table:
        return this.printTable(id, node);
      case Kind.TableCell:
        return this.printChildren(id);
      case Kind.Break: {
        const all = this.source(node);
        if (all.length > 0 && all[0] === ch("\\")) {
          return { kind: DocKind.Array, value: pinned(vecOf([docFromString("\\"), hardline()])) };
        }
        return { kind: DocKind.Array, value: pinned(vecOf([docFromString("  "), markAsRoot(literalline())])) };
      }
      case Kind.LiquidNode:
      case Kind.Text:
        return replaceEndOfLine(this.str(node.value), hardline);
      case Kind.Math: {
        const text = this.str(node.value);
        const x = node.third.isNull() || this.str(node.third).length === 0;
        const textX = text.length === 0;
        return {
          kind: DocKind.Array,
          value: pinned(
            vecOf([
              docFromString("$$"),
              x ? DOC_EMPTY() : { kind: DocKind.Array, value: pinned(vecOf([docFromString(" "), docFromBytes(this.str(node.third))])) },
              hardline(),
              textX ? DOC_EMPTY() : { kind: DocKind.Array, value: pinned(vecOf([replaceEndOfLine(text, hardline), hardline()])) },
              docFromString("$$"),
            ]),
          ),
        };
      }
      default:
        return docFromBytes(this.source(node));
    }
  }

  printInlineCode(this: Pinned<Printer>, id: u32, node: Pinned<Node>): Doc {
    const self_ = this.str(node.value);
    let code: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: self_ };
    if (this.options.proseWrap !== ProseWrap.Preserve && containsChar(self_, 10)) {
      const all = pinned(new Buf());
      all.reserve(self_.length);
      for (const item of self_) {
        all.push(item === 10 ? ch(" ") : item);
      }
      code = { kind: CowKind.Owned, value: all } as Cow<Bytes, Pinned<Buf>>;
    }
    if (!this.isMdx && containsChar(cowDeref_U8s(code), ch("|")) && this.hasAncestor(id, it => it.kind === Kind.TableCell)) {
      const escaped = pinned(new Buf(cowDeref_U8s(code).length + 4));
      for (const byte of cowDeref_U8s(code)) {
        if (byte === ch("|")) escaped.push(ch("\\"));
        escaped.push(byte);
      }
      code = { kind: CowKind.Owned, value: escaped } as Cow<Bytes, Pinned<Buf>>;
    }
    const backticks = pinned(Buf.filled(minNotPresentContinuousCount(cowDeref_U8s(code), ch("`")), ch("`")));
    const all = cowDeref_U8s(code);
    let needsPadding: boolean =
      (all.length > 0 && all[0] === ch("`")) || holdsFor(cowDeref_U8s(code), it => it.length > 0 && it[it.length - 1] === ch("`"));
    if (!needsPadding) {
      const all = cowDeref_U8s(code);
      const holds = all.length > 0 && (all[0] === 10 || all[0] === 32);
      const holds2 =
        holds && holdsFor(cowDeref_U8s(code), it => it.length > 0 && holdsFor(it[it.length - 1], byte => byte === 10 || byte === 32));
      needsPadding = holds2 && !cowDeref_U8s(code).every(x => x === 10 || x === 32);
    }
    const padding = needsPadding ? " " : "";
    if (flavorIsOxfmt(this.options.flavor) && containsChar(cowDeref_U8s(code), 10)) {
      const lines = pinned(new Vec<Doc>());
      const iterator = split(cowDeref_U8s(code), letters("\n"));
      let count = 0;
      for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
        const i = count++;
        if (i > 0) lines.push(verbatimLine());
        lines.push(docFromBuf(Buf.of(line)));
      }
      return {
        kind: DocKind.Array,
        value: pinned(
          vecOf([
            docFromBuf(backticks.clone()),
            docFromString(padding),
            { kind: DocKind.Array, value: lines },
            docFromString(padding),
            docFromBuf(backticks),
          ]),
        ),
      };
    }
    return {
      kind: DocKind.Array,
      value: pinned(
        vecOf([docFromBuf(backticks.clone()), docFromString(padding), docFromCowU8s(code), docFromString(padding), docFromBuf(backticks)]),
      ),
    };
  }

  /** The text after the opening fence of the code block `node`. */
  printInfo(this: Pinned<Printer>, node: Pinned<Node>): Doc {
    const f = (text: Str): Doc => {
      const text2 = this.str(text);
      if (!flavorIsOxfmt(this.options.flavor) || !containsChar(text2, ch("\\"))) return docFromBytes(text2);
      // oxfmt: otherwise it would escape what follows it when the output is parsed again.
      const escaped = pinned(new Buf(text2.length + 2));
      for (const byte of text2) {
        if (byte === ch("\\")) escaped.push(ch("\\"));
        escaped.push(byte);
      }
      return docFromBuf(escaped);
    };
    const doc = f(node.second);
    let doc2: Doc;
    if (this.str(node.third).length === 0) {
      doc2 = DOC_EMPTY();
    } else {
      const doc = docFromString(" ");
      const f2 = (text: Str): Doc => {
        const text2 = this.str(text);
        if (!flavorIsOxfmt(this.options.flavor) || !containsChar(text2, ch("\\"))) return docFromBytes(text2);
        const escaped = pinned(new Buf(text2.length + 2));
        for (const byte of text2) {
          if (byte === ch("\\")) escaped.push(ch("\\"));
          escaped.push(byte);
        }
        return docFromBuf(escaped);
      };
      doc2 = { kind: DocKind.Array, value: pinned(vecOf([doc, f2(node.third)])) };
    }
    return { kind: DocKind.Array, value: pinned(vecOf([doc, doc2])) };
  }

  /** The fence character of the code block `node`. */
  fenceUnit(this: Pinned<Printer>, node: Pinned<Node>): u8 {
    // A backtick fence can't have a backtick in its info string. Prettier prints one anyway and breaks the fence.
    const isBacktickInInfo = containsChar(this.str(node.second), ch("`")) || containsChar(this.str(node.third), ch("`"));
    if (this.isInTemplate || isBacktickInInfo) return ch("~");
    return ch("`");
  }

  /**
   * Prints `code` verbatim. Trailing spaces and tabs are part of the code. Prettier and oxfmt put a `hardline` after
   * every line, which trims them.
   */
  verbatimCode(this: Pinned<Printer>, code: Bytes, isIndented: boolean): Doc {
    if (!isIndented && this.indentation === 0 && !this.isInTemplate && !this.options.isInMarkdown) return docFromBytes(code);
    const parts = pinned(new Vec<Doc>());
    let previous = NOTHING;
    const iterator = split(code, letters("\n"));
    let count = 0;
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const i = count++;
      if (i > 0) parts.push(lineBreakAfter(previous));
      parts.push(docFromBytes(line));
      previous = line;
    }
    return { kind: DocKind.Array, value: parts };
  }

  /**
   * `formatted` is set if the code was formatted. It's the code, including the line break after it, and the length
   * of the longest run of the fence character in it.
   */
  printCode(this: Pinned<Printer>, id: u32, node: Pinned<Node>, formatted: [Doc, usize] | null): Doc {
    const line = this.str(node.value);
    if (formatted === null && isIndentedCode(this.original, this.tree, id)) {
      // Whatever is printed next starts with a `hardline`, which would trim the last line. A last line that is
      // only whitespace isn't part of the code, so trimming it is fine.
      const trailingWhitespace = cut(line, trimAsciiEnd(line).length);
      let end: Doc;
      if (trailingWhitespace.length === 0) {
        end = DOC_EMPTY();
      } else {
        if (containsChar(trailingWhitespace, 10)) end = DOC_EMPTY();
        else end = { kind: DocKind.KeepTrailingWhitespace };
      }
      const code: Doc = {
        kind: DocKind.Array,
        value: pinned(vecOf([docFromString("    "), this.verbatimCode(line, true), end])),
      };
      return alignWithSpaces(4, code);
    }
    const styleUnit = this.fenceUnit(node);
    let code: Doc;
    let run: usize;
    if (formatted !== null) {
      code = formatted[0];
      run = formatted[1];
    } else {
      code = { kind: DocKind.Array, value: pinned(vecOf([this.verbatimCode(line, false), lineBreakAfter(line)])) };
      run = maxContinuousCount(line, styleUnit);
    }
    const style = pinned(Buf.filled(Math.max(run + 1, 3), styleUnit));
    return {
      kind: DocKind.Array,
      value: pinned(vecOf([docFromBuf(style.clone()), this.printInfo(node), hardline(), code, docFromBuf(style)])),
    };
  }

  /** Prettier's `embed` */
  printEmbedded(this: Pinned<Printer>, id: u32, node: Pinned<Node>): Doc | null {
    const kind = node.kind;
    if (kind === Kind.Import || kind === Kind.Export || kind === Kind.Jsx) {
      const code = this.str(node.value);
      const formatted = this.embed(
        new Embedded(node.kind === Kind.Jsx ? MDX_JSX : MDX_ES_SYNTAX, code, Math.max(this.options.lineWidth - this.indentation, 0)),
      );
      if (formatted === null) return null;
      return linesOf(trimJsWhitespaceEnd(formatted.bytes()));
    }
    if (node.kind !== Kind.Code || node.second.isNull()) return null;
    const language = this.str(node.second);
    if (language.length === 0) return null;
    const width = Math.max(this.options.lineWidth - this.indentation, 0);
    const code = this.str(node.value);
    const isOxfmt = flavorIsOxfmt(this.options.flavor);
    if (isOxfmt) {
      // Formatting would move the lines that the numbers refer to.
      if (hasLineRanges(this.str(node.third))) return null;
      // Only whitespace, in a language that gets formatted: print an empty line.
      if (trimJsWhitespaceEnd(code).length === 0 && oxfmtParserFor(language) !== null) {
        const style = pinned(Buf.filled(3, this.fenceUnit(node)));
        return {
          kind: DocKind.Array,
          value: pinned(vecOf([docFromBuf(style.clone()), this.printInfo(node), hardline(), hardline(), docFromBuf(style)])),
        };
      }
    }
    const formatted = this.embed(new Embedded(language, code, width));
    if (formatted === null) return null;
    const formatted2 = trimEndToLastLine(formatted.bytes());
    const end = lineBreakAfter(formatted2);
    // Prettier only measures the original code. Embedded Markdown that had `~~~` fences has backtick fences now.
    const unit = this.fenceUnit(node);
    const run = isOxfmt
      ? maxContinuousCount(formatted2, unit)
      : Math.max(maxContinuousCount(formatted2, unit), maxContinuousCount(code, unit));
    const isVerbatim = this.indentation === 0 && !this.isInTemplate && !this.options.isInMarkdown && !containsChar(formatted2, 13);
    const formatted3 = isVerbatim ? docFromBuf(Buf.of(formatted2)) : linesOf(formatted2);
    return markAsRoot(this.printCode(id, node, [{ kind: DocKind.Array, value: pinned(vecOf([formatted3, end])) }, run]));
  }

  /** Prettier's `printEmbedFrontMatter` */
  printFrontMatter(this: Pinned<Printer>, node: Pinned<Node>): Doc {
    const raw = cut(this.original, 0, node.end);
    const frontMatter = parse(this.original);
    if (frontMatter === null) return docFromBytes(raw);
    const language = cut(this.original, frontMatter.explicitLanguage[0], frontMatter.explicitLanguage[1]);
    const isToml = isText(language, "toml") || (language.length === 0 && startsWithText(raw, "+++"));
    const isYaml = isText(language, "yaml") || (language.length === 0 && !isToml);
    const code = trimEndToLastLine(trimJsWhitespaceStart(cut(this.original, frontMatter.value[0], frontMatter.value[1])));
    const formatted =
      code.length === 0 && (isYaml || isToml)
        ? this.embed(new Embedded(NOTHING, NOTHING, 0))
        : hasIndentedDelimiter(raw)
          ? null
          : isYaml
            ? this.embed(new Embedded(letters("yaml"), code, this.options.lineWidth))
            : null;
    if (formatted === null) return docFromBytes(raw);
    const formatted2 = trimEndToLastLine(formatted.bytes());
    const x = formatted2.length === 0;
    return markAsRoot({
      kind: DocKind.Array,
      value: pinned(
        vecOf([
          docFromBytes(cut(raw, 0, 3)),
          docFromBytes(language),
          hardline(),
          x ? DOC_EMPTY() : { kind: DocKind.Array, value: pinned(vecOf([linesOf(formatted2), lineBreakAfter(formatted2)])) },
          docFromBytes(cut(raw, raw.length - 3)),
        ]),
      ),
    });
  }

  /**
   * Prettier's `printRoot`: everything between `<!-- prettier-ignore-start -->` and `<!-- prettier-ignore-end -->`
   * is left as is.
   */
  printRoot(this: Pinned<Printer>, root: u32): Doc {
    const ranges = pinned(new Vec<[u32, u32]>());
    let start: u32 | null = null;
    const iterator = pinned(this.tree.children(root));
    for (let child: u32 | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
      const prettierIgnore = this.prettierIgnore(child);
      if (prettierIgnore !== null && prettierIgnore === Ignore.Start && start === null) {
        start = child as u32 | null;
      } else if (prettierIgnore !== null && prettierIgnore === Ignore.End) {
        const old = start;
        start = null;
        if (old !== null) ranges.push([old, child]);
      }
    }
    const all = ranges.all();
    let ranges2 = vecOf(all).all();
    let isInRange: boolean = false;
    return this.printChildrenWith(root, (printer, child) => {
      const left = ranges2;
      if (left.length > 0) {
        const start = left[0][0];
        const end = left[0][1];
        if (child === start) {
          isInRange = true;
          // Prettier's `printIgnoreComment`
          const printerStart = printer.node(start);
          if (printerStart === null) return null;
          const printerEnd = printer.node(end);
          if (printerEnd === null) return null;
          const comment = printer.node(printerStart.firstChild);
          const printerComment = printer.node(printerEnd.firstChild);
          return {
            kind: DocKind.Array,
            value: pinned(
              vecOf([
                comment !== null
                  ? {
                      kind: DocKind.Array,
                      value: pinned(vecOf([docFromString("{/* "), docFromBytes(printer.str(comment.value)), docFromString(" */}")])),
                    }
                  : docFromBytes(printer.str(printerStart.value)),
                docFromBytes(cut(printer.original, printerStart.end, printerEnd.start)),
                printerComment !== null
                  ? {
                      kind: DocKind.Array,
                      value: pinned(vecOf([docFromString("{/* "), docFromBytes(printer.str(printerComment.value)), docFromString(" */}")])),
                    }
                  : docFromBytes(printer.str(printerEnd.value)),
              ]),
            ),
          };
        }
        if (child === end) {
          isInRange = false;
          const left = ranges2;
          if (left.length > 0) ranges2 = subarray(left, 1);
          return null;
        }
        if (isInRange) return null;
      }
      return printer.print(child);
    });
  }

  /** Prettier's `hasGitDiffFriendlyOrderedList`: `1. 1. 1.` or `0. 0. 0.` */
  isGitDiffFriendly(this: Pinned<Printer>, list: Pinned<Node>): boolean {
    const first = list.firstChild;
    const node = this.node(first);
    if (!(node !== null && node.next !== NONE && list.ordered)) return false;
    const second = node.next;
    if (orderedItemInfo(this.original, this.tree, second)[0] !== 1n) return false;
    if (orderedItemInfo(this.original, this.tree, first)[0] !== 0n) return true;
    const node2 = this.node(second);
    return node2 !== null && node2.next !== NONE && orderedItemInfo(this.original, this.tree, node2.next)[0] === 1n;
  }

  /** Prettier's `printList` */
  printList(this: Pinned<Printer>, id: u32, list: Pinned<Node>): Doc {
    const usesAlternateMarker = this.usesAlternateMarker(id);
    const isGitDiffFriendly = this.isGitDiffFriendly(list);
    // Before indented code, the content has to be indented deeper than the code.
    const code = this.node(list.next);
    let minIndent: usize;
    if (code !== null && isIndentedCode(this.original, this.tree, list.next)) {
      const all = this.str(code.value);
      let sum: usize = 0;
      for (const item of all) {
        if (!(item === 32 || item === 9)) break;
        sum += item === 9 ? 4 : 1;
      }
      minIndent = 4 + sum + 1;
    } else {
      minIndent = 0;
    }
    const minIndent2 = minIndent;
    const tabWidth = Math.max(this.options.indentWidth, 1);
    let index: u64 = 0n;
    return this.printChildrenWith(id, (printer, doc) => {
      let prefix: Pinned<Buf>;
      if (list.ordered) {
        const number =
          index === 0n
            ? u64(list.number)
            : isGitDiffFriendly
              ? 1n
              : printer.isMdx
                ? wrapU64(u64(list.number) + index)
                : minU64(wrapU64(u64(list.number) + index), 0x3b9ac9ffn);
        const prefix2 = pinned(Buf.ofText(String(number)));
        prefix2.add(usesAlternateMarker ? letters(") ") : letters(". "));
        prefix = prefix2;
      } else {
        prefix = Buf.of(usesAlternateMarker ? letters("* ") : letters("- "));
      }
      index = wrapU64(index + 1n);
      if ((list.isAligned || (printer.isMdx && list.checked !== 0)) && list.ordered) {
        // Prettier's `alignListPrefix`. Four or more would make it indented code.
        const additional = (tabWidth - (prefix.length % tabWidth)) % tabWidth;
        prefix.resize(prefix.length + (additional >= 4 ? 0 : additional), ch(" "));
      }
      if (prefix.length < minIndent2 && !printer.isMdx) {
        prefix.truncate(trimAsciiEnd(prefix.bytes()).length);
        const trailing = Math.min(minIndent2 - prefix.length, 4);
        prefix.resize(prefix.length + trailing, ch(" "));
        const leading = Math.min(minIndent2 - prefix.length, 3);
        const all = pinned(new Buf());
        all.reserve(leading);
        for (let i = 0; i < leading; i++) all.push(ch(" "));
        prefix.splice(0, 0, all);
      }
      const node = printer.node(doc);
      if (node === null) return null;
      const first = printer.node(node.firstChild);
      const second = printer.node(node.lastChild);
      const isHtmlOutOfLine =
        !flavorIsOxfmt(printer.options.flavor) &&
        first !== null &&
        second !== null &&
        first.next === node.lastChild &&
        second.kind === Kind.Html &&
        printer.column(first.start) !== printer.column(second.start);
      const len = prefix.length;
      if (isHtmlOutOfLine) {
        return { kind: DocKind.Array, value: pinned(vecOf([docFromBuf(prefix), printer.printListItem(doc, node, len)])) };
      }
      const contents = printer.indented(len, printer => printer.printListItem(doc, node, len));
      const printerContents = printer.contentOfContainer(contents);
      return { kind: DocKind.Array, value: pinned(vecOf([docFromBuf(prefix), alignWithSpaces(len >>> 0, printerContents)])) };
    });
  }

  /** oxfmt: see `verbatimLine`. */
  contentOfContainer(this: Pinned<Printer>, contents: Doc): Doc {
    "use inline";
    if (flavorIsOxfmt(this.options.flavor)) return markAsRoot(contents);
    return contents;
  }

  /** Prettier's `printListItem` */
  printListItem(this: Pinned<Printer>, id: u32, node: Pinned<Node>, listPrefixLen: usize): Doc {
    const prefix = node.checked === 0 ? "" : node.checked === 1 ? "[ ] " : "[x] ";
    const first = node.firstChild;
    const tabWidth = this.options.indentWidth;
    const children = this.printChildrenWith(id, (printer, child) => {
      const kind = printer.kind(child);
      if (kind === null) return null;
      // oxfmt: HTML goes in the column of the item's content, like indented code.
      if (kind === Kind.Html && child !== first && flavorIsOxfmt(printer.options.flavor)) return printer.print(child);
      if ((child === first && (kind as Kind) !== Kind.List) || ((kind as Kind) === Kind.Html && !printer.isMdx)) {
        const doc = printer.indented(prefix.length, printer => printer.print(child));
        return alignWithSpaces(prefix.length >>> 0, doc);
      }
      if (isIndentedCode(printer.original, printer.tree, child)) return printer.print(child);
      // Four or more would make it indented code.
      const alignment = Math.min(Math.max(tabWidth - listPrefixLen, 0), 3);
      const doc = printer.indented(alignment, printer => printer.print(child));
      return { kind: DocKind.Array, value: pinned(vecOf([spaces(alignment), alignWithSpaces(alignment, doc)])) };
    });
    return { kind: DocKind.Array, value: pinned(vecOf([docFromString(prefix), children])) };
  }

  /** Prettier's `printTable` */
  printTable(this: Pinned<Printer>, id: u32, table: Pinned<Node>): Doc {
    const self = this;
    const firstAlign = table.firstAlign;
    const to = firstAlign + table.number;
    const aligns: Lasting<Align[]> =
      firstAlign <= to && to <= self.tree.aligns.length ? subarray(self.tree.aligns.room, firstAlign, to) : [];
    const widths = pinned(new Vec<usize>());
    const rows = pinned(new Vec<Pinned<Vec<[Pinned<Buf>, usize]>>>());
    const iterator = pinned(self.tree.children(id));
    for (let row: u32 | null = iterator.iteratorNext(); row !== null; row = iterator.iteratorNext()) {
      const cells = pinned(new Vec<[Pinned<Buf>, usize]>());
      const children = pinned(self.tree.children(row));
      let count = 0;
      for (let cell: u32 | null = children.iteratorNext(); cell !== null; cell = children.iteratorNext()) {
        const i = count++;
        const text = pinned(new Buf());
        const doc = self.print(cell);
        const result = failureOf(() => print(doc, self.options, letters("\n"), text), ThrownFormatError);
        if (result instanceof ThrownFormatError) {
          const failure = result.error;
          self.failure = failure;
        }
        const width = stringWidthAs(text.bytes(), self.options.flavor);
        // `---`, `:--`, `:-:`, `--:`
        if (widths.length <= i) widths.push(3);
        widths.room[i] = Math.max(widths.room[i], width);
        cells.push([text, width]);
      }
      rows.push(cells);
    }
    const headLen = self.isMdx ? USIZE_MAX : rows.length > 0 ? rows.room[0].length : 0;
    const lines = pinned(new Vec<Doc>());
    const all = rows.all();
    for (let index = 0; index < all.length; index++) {
      const row = all[index];
      const row2 = row.all();
      const vec = pinned(new Vec<Pinned<Buf>>());
      vec.reserve(row2.length);
      for (let i = 0; i < row2.length; i++) {
        const f = (given: [usize, [Pinned<Buf>, usize]]): Pinned<Buf> => {
          const column = given[0];
          const text = given[1][0];
          const width = given[1][1];
          const cellPadding = widths.room[column] - width;
          const x = column < aligns.length ? aligns[column] : Align.None;
          const before = x === Align.Right ? cellPadding : x === Align.Center ? 0 + Math.trunc(cellPadding / 2) : 0;
          const cell = pinned(Buf.filled(before, ch(" ")));
          cell.add(text.bytes());
          cell.resize(cell.length + cellPadding - before, ch(" "));
          return cell;
        };
        vec.push(f([i, row2[i]]));
      }
      const bufs = vec.all();
      const line = pinned(Buf.ofText("| "));
      for (let index = 0; index < bufs.length; index++) {
        const column = bufs[index];
        if (index > 0) line.addShort(0x207c20n, 3);
        line.add(column.bytes());
      }
      line.addShort(0x7c20n, 2);
      if (lines.length !== 0) lines.push({ kind: DocKind.Line, value: Line.Hard });
      lines.push(docFromBuf(line));
      if (index === 0) {
        const all = widths.all();
        const count = Math.min(all.length, headLen);
        const columns: Pulled<Pinned<Buf>> = new Pulled<Pinned<Buf>>(
          [],
          (function* (): Generator<Pinned<Buf>> {
            for (let i = 0; i < count; i++) {
              const width = all[i];
              const align = i < aligns.length ? aligns[i] : Align.None;
              const cell = pinned(Buf.of(oneByte(align === Align.Center || align === Align.Left ? ch(":") : ch("-"))));
              cell.resize(width - 1, ch("-"));
              const align3 = align as Align;
              cell.push(align3 === Align.Center || align3 === Align.Right ? ch(":") : ch("-"));
              yield cell;
            }
          })(),
        );
        const line = pinned(Buf.ofText("| "));
        let count2 = 0;
        while (!!columns.has()) {
          const index = columns.take();
          const i = count2++;
          if (i > 0) line.addShort(0x207c20n, 3);
          line.add(index.bytes());
        }
        line.addShort(0x7c20n, 2);
        if (lines.length !== 0) lines.push({ kind: DocKind.Line, value: Line.Hard });
        lines.push(docFromBuf(line));
      }
    }
    const aligned: Doc = { kind: DocKind.Array, value: lines };
    if (self.options.proseWrap !== ProseWrap.Never) {
      return { kind: DocKind.Array, value: pinned(vecOf([{ kind: DocKind.BreakParent }, aligned])) };
    }
    // Without the padding if it doesn't fit.
    const lines2 = pinned(new Vec<Doc>());
    const bufs = rows.all();
    for (let index = 0; index < bufs.length; index++) {
      const row = bufs[index];
      const row2 = row.all();
      const vec = pinned(new Vec<Pinned<Buf>>());
      vec.reserve(row2.length);
      for (let i = 0; i < row2.length; i++) {
        const f = (given: [usize, [Pinned<Buf>, usize]]): Pinned<Buf> => {
          const text = given[1][0];
          return text.clone();
        };
        vec.push(f([i, row2[i]]));
      }
      const vecBufs = vec.all();
      const line = pinned(Buf.ofText("| "));
      for (let index = 0; index < vecBufs.length; index++) {
        const column = vecBufs[index];
        if (index > 0) line.addShort(0x207c20n, 3);
        line.add(column.bytes());
      }
      line.addShort(0x7c20n, 2);
      if (lines2.length !== 0) lines2.push({ kind: DocKind.Line, value: Line.Hard });
      lines2.push(docFromBuf(line));
      if (index === 0) {
        // The delimiter row has as many cells as the header.
        const all = widths.all();
        const count = Math.min(all.length, headLen);
        const columns: Pulled<Pinned<Buf>> = new Pulled<Pinned<Buf>>(
          [],
          (function* (): Generator<Pinned<Buf>> {
            for (let i = 0; i < count; i++) {
              const width = all[i];
              const align = i < aligns.length ? aligns[i] : Align.None;
              const cell = pinned(Buf.of(oneByte(align === Align.Center || align === Align.Left ? ch(":") : ch("-"))));
              cell.resize(2, ch("-"));
              const align3 = align as Align;
              cell.push(align3 === Align.Center || align3 === Align.Right ? ch(":") : ch("-"));
              yield cell;
            }
          })(),
        );
        const line = pinned(Buf.ofText("| "));
        let count2 = 0;
        while (!!columns.has()) {
          const index = columns.take();
          const i = count2++;
          if (i > 0) line.addShort(0x207c20n, 3);
          line.add(index.bytes());
        }
        line.addShort(0x7c20n, 2);
        if (lines2.length !== 0) lines2.push({ kind: DocKind.Line, value: Line.Hard });
        lines2.push(docFromBuf(line));
      }
    }
    const compact: Doc = { kind: DocKind.Array, value: lines2 };
    return {
      kind: DocKind.Array,
      value: pinned(
        vecOf([
          { kind: DocKind.BreakParent },
          group({ kind: DocKind.IfBreak, breakContents: boxed<Doc>(compact), flatContents: boxed<Doc>(aligned), groupId: 0 }),
        ]),
      ),
    };
  }
}

const enum Ignore {
  Next,
  Start,
  End,
}

function literalline(): Doc {
  "use inline";
  return { kind: DocKind.Array, value: pinned(vecOf([{ kind: DocKind.Line, value: Line.Literal }, { kind: DocKind.BreakParent }])) };
}

function markAsRoot(contents: Doc): Doc {
  return { kind: DocKind.MarkAsRoot, value: boxed<Doc>(contents) };
}

/**
 * oxfmt's `Atom.VerbatimLine`: a line break inside inline content that's printed verbatim. The next line starts at
 * the column of the container's content, which is all the indentation a parser strips.
 */
function verbatimLine(): Doc {
  return { kind: DocKind.DedentToRoot, value: boxed<Doc>(hardline()) };
}

/** True if `doc` prints on more than one line at any line width. */
function hasLineBreak(doc: Doc): boolean {
  const rest = pinned(vecOf([doc]));
  while (rest.length > 0) {
    const doc = rest.pop();
    switch (doc.kind) {
      case DocKind.Line:
        if (doc.value === Line.Hard || doc.value === Line.Literal) return true;
        break;
      case DocKind.Text: {
        const text = doc.value;
        if (containsChar(cowDeref_U8s(text), 10)) return true;
        break;
      }
      case DocKind.Array: {
        const parts = doc.value;
        rest.add(parts.all());
        continue;
      }
      case DocKind.Fill: {
        const parts = doc.value;
        rest.add(parts.all());
        continue;
      }
      case DocKind.Indent: {
        const contents = doc.value;
        rest.push(contents.value);
        continue;
      }
      case DocKind.Align: {
        const contents = doc.second;
        rest.push(contents.value);
        continue;
      }
      case DocKind.Dedent: {
        const contents = doc.value;
        rest.push(contents.value);
        continue;
      }
      case DocKind.DedentToRoot: {
        const contents = doc.value;
        rest.push(contents.value);
        continue;
      }
      case DocKind.MarkAsRoot: {
        const contents = doc.value;
        rest.push(contents.value);
        continue;
      }
      case DocKind.Group:
        rest.push(doc.contents.value);
        continue;
      case DocKind.LineSuffix: {
        const contents = doc.value;
        rest.push(contents.value);
        continue;
      }
      case DocKind.IfBreak: {
        const { breakContents, flatContents } = doc;
        rest.push(breakContents.value);
        rest.push(flatContents.value);
        continue;
      }
    }
  }
  return false;
}

/**
 * Returns the line break to print after `line`, which is printed verbatim. A `hardline` would trim trailing spaces and
 * tabs, so a line that ends with one gets a literal line break.
 */
function lineBreakAfter(line: Bytes): Doc {
  if (line.length > 0 && (line[line.length - 1] === ch(" ") || line[line.length - 1] === 9)) return markAsRoot(literalline());
  return hardline();
}

function spaces(count: usize): Doc {
  "use inline";
  return { kind: DocKind.Text, value: { kind: CowKind.Owned, value: pinned(Buf.filled(count, ch(" "))) } };
}

/** Prettier's `replaceEndOfLine(text, separator)` */
function replaceEndOfLine(text: Bytes, separator: () => Doc): Doc {
  if (!containsChar(text, 10)) return docFromBytes(text);
  const parts = pinned(new Vec<Doc>());
  const iterator = split(text, letters("\n"));
  let count = 0;
  for (let line = iterator.next(); line !== null; line = iterator.next()) {
    const i = count++;
    if (i > 0) parts.push(separator());
    parts.push(docFromBytes(line));
  }
  return { kind: DocKind.Array, value: parts };
}

/**
 * Code that has been formatted, line by line. A line break in a text, which is marked by a `\r`, is a literal
 * line: see `FormatOptions.isInMarkdown`. So is a line break after a space or a tab, because a formatter only
 * prints trailing whitespace that must be kept.
 */
function linesOf(formatted: Bytes): Doc {
  const parts = pinned(new Vec<Doc>());
  let isAfterLiteralLineBreak: boolean = false;
  const iterator = split(formatted, letters("\n"));
  let count = 0;
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const i = count++;
    if (i > 0) parts.push(isAfterLiteralLineBreak ? literalline() : hardline());
    isAfterLiteralLineBreak =
      line.length > 0 && (line[line.length - 1] === 13 || line[line.length - 1] === 32 || line[line.length - 1] === 9);
    parts.push(docFromBuf(Buf.of(stripSuffix(line, "\r") ?? line)));
  }
  return { kind: DocKind.Array, value: parts };
}

/**
 * oxfmt's `printUrl`, which matches Prettier after 3.9: a backslash that would escape something is doubled, an `&`
 * that would start a character reference is escaped, and between `<` and `>` those two characters are escaped.
 */
function oxfmtUrl(url: Bytes, isInParentheses: boolean): Buf {
  let needsBrackets2: boolean = url.some(x => isAsciiControl(x) || x === ch(" ")) || startsWithText(url, "<");
  if (!needsBrackets2) {
    if (isInParentheses) {
      needsBrackets2 = indexOfAny(url, letters("()")) !== null;
    } else {
      let holds: boolean;
      block: {
        let depth: i32 = 0;
        for (const byte of url) {
          if (byte === ch("(")) depth = (depth + 1) | 0;
          else if (byte === ch(")")) depth = (depth - 1) | 0;
          if (!(depth >= 0 && depth <= 3)) {
            holds = false;
            break block;
          }
        }
        holds = depth === 0;
      }
      needsBrackets2 = !holds;
    }
  }
  const printed = pinned(new Buf(url.length + 2));
  if (needsBrackets2) printed.push(ch("<"));
  for (let index = 0; index < url.length; index++) {
    const byte = url[index];
    let isEscaped: boolean;
    switch (byte) {
      case ch("\\"): {
        const at = index + 1;
        isEscaped = at >= url.length || isAsciiPunctuation(url[at]);
        break;
      }
      case ch("&"):
        isEscaped = characterReference(cut(url, index), null) !== null;
        break;
      case ch("<"):
      case ch(">"):
        isEscaped = needsBrackets2;
        break;
      default:
        isEscaped = false;
    }
    if (isEscaped) printed.push(ch("\\"));
    printed.push(byte);
  }
  if (needsBrackets2) printed.push(ch(">"));
  return printed.moved();
}

/** oxfmt's `hasLineRanges`: true if the text after a code block's language refers to lines by number: `{1,3-5}`. */
function hasLineRanges(meta: Bytes): boolean {
  const iterator = split(meta, letters("{"));
  let found: boolean = false;
  let count = 0;
  for (let rest = iterator.iteratorNext(); rest !== null; rest = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    const parts = splitOnceChar(rest, ch("}"));
    if (parts !== null) {
      const ranges = parts[0];
      if (ranges.some(x => isAsciiDigit(x)) && ranges.every(x => isAsciiDigit(x) || x === 44 || x === 45 || x === 32)) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** The longest run of `marker` in `text`. */
function maxContinuousCount(text: Bytes, marker: u8): usize {
  let rest = text;
  const next = (): usize | null => {
    const bytes = rest;
    const index = indexOfCharUsize(rest, marker);
    if (index === null) return null;
    rest = cut(bytes, index);
    let count = 0;
    for (const item of rest) {
      if (item !== marker) break;
      count++;
    }
    rest = cut(rest, count);
    return count;
  };
  let best: usize | null = null;
  let top: usize | null = null;
  for (let item = next(); item !== null; item = next()) {
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  return best ?? 0;
}

/** Prettier's `getMinNotPresentContinuousCount` */
function minNotPresentContinuousCount(text: Bytes, marker: u8): usize {
  let rest = text;
  const next = (): usize | null => {
    const bytes = rest;
    const index = indexOfCharUsize(rest, marker);
    if (index === null) return null;
    rest = cut(bytes, index);
    let count = 0;
    for (const item of rest) {
      if (item !== marker) break;
      count++;
    }
    rest = cut(rest, count);
    return count;
  };
  const present = pinned(new Vec<usize>(64));
  for (let item = next(); item !== null; item = next()) present.push(item);
  sortSlice_Usize(present.all());
  present.dedup((x, y) => x === y);
  const all = present.all();
  const count = all.length;
  let found: [usize, usize] | null = null;
  for (let i = 0; i < count; i++) {
    const count2 = 1 + i;
    const len = all[i];
    if (count2 !== len) {
      found = [count2, len];
      break;
    }
  }
  return found !== null ? found[0] : present.length + 1;
}

/** `[\p{Space_Separator}\t\n\f\r]` */
function isCommonmarkWhitespace(c: u32): boolean {
  return c === 9 || c === 10 || c === 12 || c === 13 || isUnicodeSpaceSeparator(c);
}

/**
 * Collects the parts of a `fill`, where content and separators alternate.
 *
 * If lines aren't wrapped, every separator is a forced line break, and a `fill` prints the same as its parts
 * concatenated. So a plain array is built instead, which is cheaper.
 */
class FillParts implements Value {
  constructor(
    readonly isFill: boolean,
    readonly parts: Inline<Pinned<Vec<Doc>>>,
    /** The content being assembled, for a `fill`. */
    readonly content: Inline<Pinned<Vec<Doc>>>,
  ) {}

  static new(isFill: boolean): FillParts {
    "use inline";
    return new FillParts(isFill, new Vec<Doc>(), new Vec<Doc>());
  }

  withContent(this: Pinned<FillParts>, doc: Doc): void {
    "use inline";
    if (this.isFill) {
      this.content.push(doc);
      return;
    }
    this.parts.push(doc);
  }

  endContent(this: Pinned<FillParts>): void {
    const content = pinned(this.content.taken());
    const x = content.length;
    let doc: Doc;
    if (x === 0) {
      doc = DOC_EMPTY();
    } else if (x === 1) {
      const contentDoc = content.length > 0 ? content.pop() : null;
      doc = contentDoc ?? DOC_EMPTY();
    } else {
      doc = { kind: DocKind.Array, value: content };
    }
    this.parts.push(doc);
  }

  separator(this: Pinned<FillParts>, separator: Doc): void {
    "use inline";
    if (this.isFill) this.endContent();
    this.parts.push(separator);
  }

  hardline(this: Pinned<FillParts>): void {
    if (this.isFill) {
      this.separator(hardline());
      return;
    }
    this.parts.push({ kind: DocKind.Line, value: Line.Hard });
    this.parts.push({ kind: DocKind.BreakParent });
  }

  /** Prettier's `flattenFill`: the parts of a `fill` in `doc` become parts of this one. */
  flatten(this: Pinned<FillParts>, doc: Doc): void {
    // What follows `doc` in the arrays that contain it.
    const outer = pinned(new Vec<Lasting<Doc[]>>());
    for (;;) {
      const x = doc;
      if (x.kind === DocKind.Array) {
        const docs = x.value;
        const docs2 = pinned(docs.taken());
        const x2 = this.parts.length === 0;
        if (this.isFill) {
          outer.push(vecOf(docs2.all()).all());
        } else if (!(this.isFill as boolean) && x2) {
          this.parts.become(docs2);
        } else {
          this.parts.add(docs2.all());
          docs2.length = 0;
        }
      } else {
        const doc2 = doc;
        if (doc2.kind === DocKind.Fill) {
          const parts = doc2.value;
          const all = parts.taken().all();
          for (let index = 0; index < all.length; index++) {
            const part = all[index];
            if (index % 2 === 0) this.withContent(part);
            else this.separator(part);
          }
        } else {
          this.withContent(doc);
        }
      }
      let doc2: Doc;
      for (;;) {
        const last = outer.length - 1;
        let doc: Doc | null | undefined;
        if (outer.length > 0) {
          const left = outer.room[last];
          if (left.length > 0) outer.room[last] = subarray(left, 1);
          doc = left.length > 0 ? left[0] : null;
        } else {
          doc = undefined;
        }
        if (doc !== undefined && doc !== null) {
          doc2 = doc;
          break;
        }
        if (doc !== undefined && doc === null) outer.truncate(outer.length - 1);
        else return;
      }
      doc = doc2;
    }
  }

  finish(this: Pinned<FillParts>): Doc {
    "use inline";
    if (!this.isFill) return { kind: DocKind.Array, value: this.parts };
    this.endContent();
    return fill(this.parts);
  }
}

/** How whitespace is printed. */
const enum WhitespaceKind {
  Text,
  Line,
  Softline,
  Hardline,
}
type Whitespace =
  | { readonly kind: WhitespaceKind.Text; readonly value: string }
  | { readonly kind: WhitespaceKind.Line }
  | { readonly kind: WhitespaceKind.Softline }
  | { readonly kind: WhitespaceKind.Hardline };

/**
 * `printWord`'s handling of `/(\\+|^|.)(\*+|_+)($|.)/g`: escapes a run of `*` or `_` in a word in emphasis that could
 * open or close emphasis. `before` and `after` are the characters next to the word.
 */
function escapeDelimiterRuns(units: Lasting<u16[]>, before: u16 | null, after: u16 | null): Vec<u16> {
  const out = pinned(roomy<u16>(units.length + 4));
  let from: usize = 0;
  outer: while (from <= units.length) {
    // The leftmost match from `index` on.
    const end = units.length + 1;
    for (let start = from; start < end; start++) {
      // `\\+`, `^` or `.`
      let count = 0;
      for (let i = start; i < units.length; i++) {
        if (units[i] !== BACKSLASH) break;
        count++;
      }
      const candidates: usize | null = count > 0 ? count : null;
      const candidates2: usize | null = start === 0 ? 0 : null;
      const candidates3: usize | null = start < units.length ? 1 : null;
      const all: Lasting<(usize | null)[]> = [candidates, candidates2, candidates3];
      for (const precedingLen of all) {
        if (precedingLen === null) continue;
        const runStart = start + precedingLen;
        if (runStart >= units.length) continue;
        const unit = units[runStart];
        const marker = unit === 42 || unit === 95 ? units[runStart] : null;
        if (marker === null) continue;
        let count = 0;
        for (let i = runStart; i < units.length; i++) {
          if (units[i] !== marker) break;
          count++;
        }
        const runEnd = runStart + count;
        const followingLen = bitOf(runEnd < units.length);
        const preceding = subarray(units, start, runStart);
        out.add(subarray(units, from, start));
        const isEscaped = preceding.every(x => x === BACKSLASH) && preceding.length % 2 === 1;
        const canOpenOrClose =
          !isEscaped &&
          canOpenOrCloseEmphasis(
            preceding.length > 0 ? preceding[preceding.length - 1] : before,
            marker,
            runEnd < units.length ? units[runEnd] : after,
          );
        out.add(preceding);
        if (canOpenOrClose) out.push(BACKSLASH);
        out.add(subarray(units, runStart, runEnd + followingLen));
        // An empty match isn't possible: a run has at least one character.
        from = runEnd + followingLen;
        continue outer;
      }
    }
    break;
  }
  out.add(subarray(units, Math.min(from, units.length)));
  return out.moved();
}

const BACKSLASH: u16 = 92;

/** Prettier's `canOpenOrCloseStrongOrEmphasis` */
function canOpenOrCloseEmphasis(preceding: u16 | null, marker: u16, following: u16 | null): boolean {
  if (!(preceding !== null && following !== null)) return false;
  const fromU322 = fromU32(following);
  const fromU323 = fromU32(preceding);
  const followedByWhitespace = fromU322 !== null && isCommonmarkWhitespace(fromU322);
  const precededByWhitespace = fromU323 !== null && isCommonmarkWhitespace(fromU323);
  const followedByPunctuation = isPunctuationUnit(fromU32(following));
  const precededByPunctuation = isPunctuationUnit(fromU32(preceding));
  const isLeftFlanking = !followedByWhitespace && (!followedByPunctuation || precededByWhitespace || precededByPunctuation);
  const isRightFlanking = !precededByWhitespace && (!precededByPunctuation || followedByWhitespace || followedByPunctuation);
  if (marker === 42) return isLeftFlanking || isRightFlanking;
  if (isLeftFlanking) return !isRightFlanking || precededByPunctuation;
  return isRightFlanking;
}
