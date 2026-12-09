"use on demand";
"use among threads";
import { Buf, orderOfBytes, stripPrefix, trimAscii, trimAsciiEnd, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiBlank } from "../../../rust/bytes.ts";
import { Ref, isSomeAnd } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { ThrownUsize, allFrom } from "../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { immutableCountChar, immutableLastIndexOfChar, isRegexpWordByte, split } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { sortSlice_U8s } from "../../collections/index-sort.ts";
import type { Scratch } from "../css/index.ts";
import {
  printerPrintAngularControlFlowBlock,
  printerPrintAngularControlFlowBlockParameters,
  printerPrintAngularIcuCase,
  printerPrintAngularIcuExpression,
  printerPrintAngularLetDeclaration,
} from "./angular-print.ts";
import {
  type Attribute,
  FLAGS_HAS_DANGLING_SPACES,
  FLAGS_HAS_END_SPAN,
  FLAGS_HAS_LEADING_SPACES,
  FLAGS_HAS_TRAILING_SPACES,
  FLAGS_IS_DANGLING_SPACE_SENSITIVE,
  FLAGS_IS_INDENTATION_SENSITIVE,
  FLAGS_IS_LEADING_SPACE_SENSITIVE,
  FLAGS_IS_SELF_CLOSING,
  FLAGS_IS_TRAILING_SPACE_SENSITIVE,
  FLAGS_IS_WHITESPACE_SENSITIVE,
  FLAGS_PRESERVES_CONTENT,
  Kind,
  type StartTagComment,
} from "./ast.ts";
import { type Cursor, CursorKind, type Target, TargetKind, equalsTarget } from "./cursor.ts";
import { printerEmbed, printerEmbedAttribute } from "./embed.ts";
import { type Options, ParserKind } from "./index.ts";
import { Tags } from "./tag.ts";
import {
  type Tree,
  htmlTrimPreserveIndentation,
  isPreLike,
  isScriptLikeTag,
  isTextLike,
  minIndentation,
  shouldUnquoteAttributeValue,
  unescapeQuoteEntities,
} from "./utilities.ts";
import type { Writer } from "./writer.ts";
import { CursorMark, type GroupId } from "../ir/element.ts";
import { AttributePosition, EmbeddedLanguageFormatting } from "../options.ts";
import { startsWithWhiteSpace } from "../text.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";

export class Printer implements Value {
  constructor(
    readonly tree: Pinned<Tree>,
    readonly options: Pinned<Options>,
    readonly out: Inline<Pinned<Writer>>,
    /** The number of ancestors of the node being printed. */
    public ancestors: usize,
    readonly stackCheck: StackCheck,
    public isNestedTooDeeply: boolean,
    /** Cached `isVueSfcWithTypescriptScript`. */
    public hasTypescriptScript: boolean | null,
    /** Cached `hasTsxScriptBlock` from oxfmt. */
    public hasTsxScript: boolean | null,
    readonly cursor: Cursor,
    /** Reused for formatting style sheets. */
    readonly cssScratch: Inline<Pinned<Scratch>>,
  ) {}

  tags(this: Pinned<Printer>): Tags {
    return new Tags(this.tree, this.options);
  }

  formatsEmbedded(this: Pinned<Printer>): boolean {
    "use inline";
    if (this.options.format.embeddedLanguageFormatting === EmbeddedLanguageFormatting.Auto) return true;
    return false;
  }

  /** `endsWithLineBreak` is false if `stripTrailingHardline` is called on the document. */
  printRoot(this: Pinned<Printer>, endsWithLineBreak: boolean): void {
    const root = this.tree.root;
    this.out.startGroup();
    this.printChildren(root);
    this.out.endGroup();
    if (endsWithLineBreak) this.out.hardline();
  }

  /** Calls `print`, which prints `target`, and marks where the part of the text around the cursor starts and ends. */
  withCursorMarks(this: Pinned<Printer>, target: Target, print: (a: Pinned<Printer>) => void): void {
    const cursor = this.cursor;
    let startsBefore: boolean;
    let startsAfter: boolean;
    let endsBefore: boolean;
    let endsAfter: boolean;
    switch (cursor.kind) {
      case CursorKind.Nowhere:
        print(this);
        return;
      case CursorKind.In: {
        const node = cursor.value;
        startsBefore = equalsTarget(node, target);
        startsAfter = false;
        endsBefore = false;
        endsAfter = equalsTarget(node, target);
        break;
      }
      case CursorKind.Between: {
        const { before, after } = cursor;
        startsBefore = false;
        startsAfter = before !== null && equalsTarget(before, target);
        endsBefore = after !== null && equalsTarget(after, target);
        endsAfter = false;
        break;
      }
    }
    if (startsBefore) this.out.cursorMark(CursorMark.RegionStart);
    if (endsBefore) this.out.cursorMark(CursorMark.RegionEnd);
    print(this);
    if (startsAfter) this.out.cursorMark(CursorMark.RegionStart);
    if (endsAfter) this.out.cursorMark(CursorMark.RegionEnd);
  }

  /**
   * The effect of Prettier's `mainPrint`: uses `embed`'s output for the node if there is one, and `genericPrint`
   * otherwise.
   */
  printNode(this: Pinned<Printer>, id: u32): void {
    "use inline";
    this.withCursorMarks({ kind: TargetKind.Node, value: id }, (printer: Pinned<Printer>): void => {
      printer.printNodeWithoutMarks(id);
    });
  }

  printNodeWithoutMarks(this: Pinned<Printer>, id: u32): void {
    if (!isSafeToRecurse(this.stackCheck)) {
      this.isNestedTooDeeply = true;
      return;
    }
    if (this.formatsEmbedded() && printerEmbed(this, id)) return;
    this.genericPrint(id);
  }

  genericPrint(this: Pinned<Printer>, id: u32): void {
    const tags = this.tags();
    const node = this.tree.nodes.room[id];
    switch (node.kind) {
      case Kind.Root:
        this.printRoot(true);
        return;
      case Kind.FrontMatter:
        this.out.text(node.span.of(this.options.originalText));
        return;
      case Kind.Element:
      case Kind.IeConditionalComment:
        this.printElement(id);
        return;
      case Kind.AngularControlFlowBlock:
        printerPrintAngularControlFlowBlock(this, id);
        return;
      case Kind.AngularControlFlowBlockParameters:
        printerPrintAngularControlFlowBlockParameters(this, id);
        return;
      case Kind.AngularControlFlowBlockParameter:
        this.out.text(trimAscii(cowDeref_U8s(node.value)));
        return;
      case Kind.AngularLetDeclaration:
        printerPrintAngularLetDeclaration(this, id);
        return;
      case Kind.AngularIcuExpression:
        printerPrintAngularIcuExpression(this, id);
        return;
      case Kind.AngularIcuCase:
        printerPrintAngularIcuCase(this, id);
        return;
      case Kind.IeConditionalStartComment:
      case Kind.IeConditionalEndComment:
        this.out.builtText(out => {
          tags.openingTagStart(id, out);
        });
        this.out.builtText(out => {
          tags.closingTagEnd(id, out);
        });
        return;
      case Kind.Interpolation:
        this.out.builtText(out => {
          tags.openingTagStart(id, out);
        });
        this.withAncestor(printer => {
          const iterator = pinned(printer.tree.children(id));
          for (let child: u32 | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) printer.printNode(child);
        });
        this.out.builtText(out => {
          tags.closingTagEnd(id, out);
        });
        return;
      case Kind.Text:
        this.printText(id);
        return;
      case Kind.DocType: {
        this.out.startGroup();
        this.out.builtText(out => {
          tags.openingTagStart(id, out);
        });
        this.out.token(" ");
        // `.replace(/^html\b/i, "html").replaceAll(/\s+/g, " ")`
        let value = cowDeref_U8s(node.value);
        if (
          value.length >= 4 &&
          eqIgnoreAsciiCase(cut(value, 0, 4), letters("html")) &&
          !(4 < value.length && isRegexpWordByte(value[4]))
        ) {
          this.out.token("html");
          value = cut(value, 4);
        }
        while (value.length !== 0) {
          const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, value.length]);
          const from = ref.value[0];
          const end = ref.value[1];
          let found: usize | null = null;
          for (let item = from; item < end; item++) {
            if (startsWithWhiteSpace(cut(value, item))) {
              found = item;
              break;
            }
          }
          const len = found ?? value.length;
          this.out.text(cut(value, 0, len));
          const rest = trimJsWhitespaceStart(cut(value, len));
          if (rest.length < value.length - len) this.out.token(" ");
          value = rest;
        }
        this.out.endGroup();
        this.out.builtText(out => {
          tags.closingTagEnd(id, out);
        });
        return;
      }
      case Kind.Comment:
        this.out.builtText(out => {
          tags.openingTagPrefix(id, out);
        });
        this.out.text(node.span.of(this.options.originalText));
        this.out.builtText(out => {
          tags.closingTagSuffix(id, out);
        });
        // It has been merged into a text.
        return;
      default:
        return;
    }
  }

  withAncestor(this: Pinned<Printer>, print: (a: Pinned<Printer>) => void): void {
    "use inline";
    this.ancestors++;
    print(this);
    this.ancestors--;
  }

  printText(this: Pinned<Printer>, id: u32): void {
    const tags = this.tags();
    const node = this.tree.nodes.room[id];
    const text = cowDeref_U8s(node.value);
    const parent = this.tree.parentOf(id);
    if (parent === null) return;
    if (parent.kind === Kind.Interpolation) {
      // The line break at the end isn't a literal one: `/\n[^\S\n]*$/`
      const textLen = trimJsWhitespaceEnd(text).length;
      const at = immutableLastIndexOfChar(cut(text, textLen), 10);
      if (at !== null) {
        this.out.text(cut(text, 0, textLen + at));
        this.out.hardline();
        return;
      }
      this.out.text(text);
      return;
    }
    if (parent.has(FLAGS_IS_WHITESPACE_SENSITIVE)) {
      // All separators in the `fill` are forced line breaks, so a plain array prints the same.
      this.out.builtText(out => {
        tags.openingTagPrefix(id, out);
      });
      if (parent.has(FLAGS_IS_INDENTATION_SENSITIVE)) {
        this.out.text(text);
      } else {
        const value = htmlTrimPreserveIndentation(text);
        const dedent = minIndentation(value);
        const iterator = split(value, letters("\n"));
        let count = 0;
        for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
          const i = count++;
          if (i > 0) this.out.hardline();
          this.out.text(dedent <= line.length ? cut(line, dedent) : NOTHING);
        }
      }
      this.out.builtText(out => {
        tags.closingTagSuffix(id, out);
      });
      return;
    }
    // The first and last parts of the `fill` include the borrowed markers. A single part isn't a `fill`: `cleanDoc`
    // unwraps it in a JavaScript template, where the part can be more than a string.
    let rest: Bytes | null = text;
    const next = (): Bytes | null => {
      const text = rest;
      if (text === null) return null;
      let count = 0;
      for (const item of text) {
        if (isAsciiBlank(item)) break;
        count++;
      }
      const after = cut(text, count);
      rest = after.length !== 0 ? trimAsciiStart(after) : null;
      return cut(text, 0, count);
    };
    let rest2: Bytes | null = text;
    const next2 = (): Bytes | null => {
      const text = rest2;
      if (text === null) return null;
      let count = 0;
      for (const item of text) {
        if (isAsciiBlank(item)) break;
        count++;
      }
      const after = cut(text, count);
      rest2 = after.length !== 0 ? trimAsciiStart(after) : null;
      return cut(text, 0, count);
    };
    let found: Bytes | null = null;
    let count = 0;
    for (let item = next2(); item !== null; item = next2()) {
      if (!(count++ >= 1)) continue;
      found = item;
      break;
    }
    const isFill = found !== null;
    if (isFill) {
      this.out.startFill();
      this.out.startItem();
    }
    this.out.builtText(out => {
      tags.openingTagPrefix(id, out);
    });
    let rest3: Bytes | null = text;
    const next3 = (): Bytes | null => {
      const text = rest3;
      if (text === null) return null;
      let count = 0;
      for (const item of text) {
        if (isAsciiBlank(item)) break;
        count++;
      }
      const after = cut(text, count);
      rest3 = after.length !== 0 ? trimAsciiStart(after) : null;
      return cut(text, 0, count);
    };
    let count2 = 0;
    for (let index = next3(); index !== null; index = next3()) {
      const i = count2++;
      if (i > 0) {
        this.out.endItem();
        this.out.startItem();
        this.out.line();
        this.out.endItem();
        this.out.startItem();
      }
      this.out.text(index);
    }
    this.out.builtText(out => {
      tags.closingTagSuffix(id, out);
    });
    if (isFill) {
      this.out.endItem();
      this.out.endFill();
    }
  }

  /** `getEndLocation` */
  endLocation(this: Pinned<Printer>, id: u32): u32 {
    let end: u32 = this.tree.nodes.room[id].span.end;
    // An element can be unclosed.
    while (this.tree.nodes.room[id].kind === Kind.Element && !this.tree.nodes.room[id].has(FLAGS_HAS_END_SPAN)) {
      const last = this.tree.lastChild(id);
      if (last === null) break;
      id = last;
      end = Math.max(end, this.tree.nodes.room[id].span.end);
    }
    return end;
  }

  printChild(this: Pinned<Printer>, child: u32): void {
    if (!this.tree.hasPrettierIgnore(child)) {
      this.printNode(child);
      return;
    }
    const tags = this.tags();
    let start: usize = this.tree.nodes.room[child].span.start;
    const prev = this.tree.prev(child);
    if (prev !== null && tags.needsToBorrowNextOpeningTagStartMarker(prev)) {
      const more = tags.lenOf((tags2, out) => {
        tags2.openingTagStartMarker(child, out);
      });
      start += more;
    }
    let end: usize = this.endLocation(child);
    // Prettier only checks whether the next sibling borrows the marker. The parent borrows it from its last child,
    // so Prettier prints it twice: `<a><b></b>></a>`.
    if (tags.lendsClosingTagEndMarker(child)) {
      end = Math.max(
        end -
          tags.lenOf((tags2, out) => {
            tags2.closingTagEndMarker(child, out);
          }),
        0,
      );
    }
    this.out.builtText(out => {
      tags.openingTagPrefix(child, out);
    });
    this.out.text(
      trimAsciiEnd(start <= end && end <= this.options.originalText.length ? cut(this.options.originalText, start, end) : NOTHING),
    );
    this.out.builtText(out => {
      tags.closingTagSuffix(child, out);
    });
  }

  betweenLine(this: Pinned<Printer>, prev: u32, next: u32): BetweenLine {
    const tags = this.tags();
    const { tree, options } = this;
    const prevNode = tree.nodes.room[prev];
    const nextNode = tree.nodes.room[next];
    if (isTextLike(prevNode) && isTextLike(nextNode)) {
      if (prevNode.has(FLAGS_IS_TRAILING_SPACE_SENSITIVE)) {
        if (!prevNode.has(FLAGS_HAS_TRAILING_SPACES)) return BetweenLine.Nothing;
        if (tree.preferHardlineAsLeadingSpaces(next, options)) return BetweenLine.Hardline;
        return BetweenLine.Line;
      }
      if (tree.preferHardlineAsLeadingSpaces(next, options)) return BetweenLine.Hardline;
      return BetweenLine.Softline;
    }
    if (
      (tags.needsToBorrowNextOpeningTagStartMarker(prev) &&
        (tree.hasPrettierIgnore(next) ||
          tree.hasChildren(next) ||
          nextNode.has(FLAGS_IS_SELF_CLOSING) ||
          (nextNode.kind === Kind.Element && nextNode.hasAttrs()))) ||
      (prevNode.kind === Kind.Element && prevNode.has(FLAGS_IS_SELF_CLOSING) && tags.needsToBorrowPrevClosingTagEndMarker(next))
    )
      return BetweenLine.Nothing;
    if (nextNode.kind === Kind.Comment && nextNode.has(FLAGS_IS_LEADING_SPACE_SENSITIVE) && !nextNode.has(FLAGS_HAS_LEADING_SPACES))
      return BetweenLine.Softline;
    if (!nextNode.has(FLAGS_IS_LEADING_SPACE_SENSITIVE) || tree.preferHardlineAsLeadingSpaces(next, options)) return BetweenLine.Hardline;
    const holds =
      tags.needsToBorrowPrevClosingTagEndMarker(next) &&
      isSomeAnd(
        tree.lastChild(prev),
        last =>
          tags.needsToBorrowParentClosingTagStartMarker(last) &&
          isSomeAnd(tree.lastChild(last), lastChild => tags.needsToBorrowParentClosingTagStartMarker(lastChild)),
      );
    if (holds) return BetweenLine.Hardline;
    if (nextNode.has(FLAGS_HAS_LEADING_SPACES)) return BetweenLine.Line;
    return BetweenLine.Softline;
  }

  writeBetweenLine(this: Pinned<Printer>, line: BetweenLine): void {
    switch (line) {
      case BetweenLine.Nothing:
        return;
      case BetweenLine.Line:
        this.out.line();
        return;
      case BetweenLine.Softline:
        this.out.softline();
        return;
      default:
        this.out.hardline();
        return;
    }
  }

  printChildren(this: Pinned<Printer>, parent: u32): void {
    "use inline";
    this.withAncestor(printer => {
      printer.printChildrenOf(parent);
    });
  }

  printChildrenOf(this: Pinned<Printer>, parent: u32): void {
    const { tree, options } = this;
    if (tree.forceBreakChildren(parent)) {
      this.out.breakParent();
      const iterator = pinned(tree.children(parent));
      for (let child: u32 | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
        const prev = tree.prev(child);
        if (prev !== null) {
          const line = this.betweenLine(prev, child);
          this.writeBetweenLine(line);
          if (line !== BetweenLine.Nothing && tree.forceNextEmptyLine(prev, options)) this.out.hardline();
        }
        this.printChild(child);
      }
      return;
    }
    // The line between a child and its previous sibling, if it was already computed for that sibling.
    let knownLine: BetweenLine | null = null;
    // The group id of the previous child, if this child needs it.
    let prevGroupId: GroupId | null = null;
    const iterator = pinned(tree.children(parent));
    for (let child: u32 | null = iterator.iteratorNext(); child !== null; child = iterator.iteratorNext()) {
      const prev = tree.prev(child);
      const prevLine2 = knownLine;
      knownLine = null;
      if (isTextLike(tree.nodes.room[child])) {
        if (prev !== null && isTextLike(tree.nodes.room[prev])) {
          const line = this.betweenLine(prev, child);
          if (line !== BetweenLine.Nothing) {
            if (tree.forceNextEmptyLine(prev, options)) {
              this.out.hardline();
              this.out.hardline();
            } else {
              this.writeBetweenLine(line);
            }
          }
        }
        this.printChild(child);
        continue;
      }
      const next = tree.next(child);
      const prevLine = prev !== null ? (prevLine2 !== null ? prevLine2 : this.betweenLine(prev, child)) : BetweenLine.Nothing;
      const nextLine = next !== null ? this.betweenLine(child, next) : BetweenLine.Nothing;
      knownLine = nextLine;
      // Write what comes before the groups, and remember what goes at the start of the outer group.
      let leadingLine: boolean | null = null;
      if (prev !== null && prevLine !== BetweenLine.Nothing) {
        if (tree.forceNextEmptyLine(prev, options)) {
          this.out.hardline();
          this.out.hardline();
        } else if (prevLine === BetweenLine.Hardline) {
          this.out.hardline();
        } else {
          leadingLine = isTextLike(tree.nodes.room[prev]);
        }
      }
      this.out.startGroup();
      if (leadingLine !== null && leadingLine) {
        this.writeBetweenLine(prevLine);
      } else if (leadingLine !== null && !leadingLine) {
        this.out.startIf(false, prevGroupId);
        this.out.softline();
        this.out.endIf();
      }
      const forcesNextEmptyLine = nextLine !== BetweenLine.Nothing && tree.forceNextEmptyLine(child, options);
      const isTrailingLine = nextLine !== BetweenLine.Nothing && !forcesNextEmptyLine && nextLine !== BetweenLine.Hardline;
      // Only an element after it checks whether the group is broken.
      prevGroupId = next !== null && isTrailingLine && !isTextLike(tree.nodes.room[next]) ? this.out.newGroupId() : null;
      this.out.startGroupWith(false, prevGroupId);
      this.printChild(child);
      if (isTrailingLine) this.writeBetweenLine(nextLine);
      this.out.endGroup();
      this.out.endGroup();
      if (next !== null && isTextLike(tree.nodes.room[next])) {
        if (forcesNextEmptyLine) {
          this.out.hardline();
          this.out.hardline();
        } else if (nextLine === BetweenLine.Hardline) {
          this.out.hardline();
        }
      }
    }
  }

  printElement(this: Pinned<Printer>, id: u32): void {
    const tags = this.tags();
    const { tree, options } = this;
    const node = tree.nodes.room[id];
    if (node.has(FLAGS_PRESERVES_CONTENT)) {
      // The tags already include the markers they borrow. Prettier prints those markers again around them:
      // `<b>a</b>><pre>` with strict whitespace sensitivity, and
      // `<span>><!--[if a]><p>b<![endif]--></span</span>`.
      this.out.startGroup();
      this.printOpeningTag(id);
      this.out.endGroup();
      this.out.text(tags.nodeContent(id));
      this.out.builtText(out => {
        if (tags.isVerbatimWithoutEndTag(id)) {
          tags.closingTagSuffix(id, out);
          return;
        }
        tags.closingTag(id, out);
      });
      return;
    }
    const first = tree.firstChild(id);
    const last = tree.lastChild(id);
    if (!(first !== null && last !== null)) {
      this.out.startGroup();
      this.out.startGroup();
      this.printOpeningTag(id);
      this.out.endGroup();
      if (node.has(FLAGS_HAS_DANGLING_SPACES | FLAGS_IS_DANGLING_SPACE_SENSITIVE)) this.out.line();
      this.out.builtText(out => {
        tags.closingTag(id, out);
      });
      this.out.endGroup();
      return;
    }
    const firstNode = tree.nodes.room[first];
    const lastNode = tree.nodes.room[last];
    const hasSensitiveLeadingSpaces = firstNode.has(FLAGS_HAS_LEADING_SPACES | FLAGS_IS_LEADING_SPACE_SENSITIVE);
    const hasSensitiveTrailingSpaces = lastNode.has(FLAGS_HAS_TRAILING_SPACES | FLAGS_IS_TRAILING_SPACE_SENSITIVE);
    const holds = first === last && (firstNode.kind === Kind.Interpolation || firstNode.kind === Kind.AngularIcuExpression);
    const shouldHugContent =
      holds &&
      firstNode.has(FLAGS_IS_LEADING_SPACE_SENSITIVE) &&
      !firstNode.has(FLAGS_HAS_LEADING_SPACES) &&
      lastNode.has(FLAGS_IS_TRAILING_SPACE_SENSITIVE) &&
      !lastNode.has(FLAGS_HAS_TRAILING_SPACES);
    const attrGroupId = shouldHugContent ? this.out.newGroupId() : null;
    this.out.startGroup();
    this.out.startGroupWith(false, attrGroupId);
    this.printOpeningTag(id);
    this.out.endGroup();
    if (tree.forceBreakContent(id, options)) this.out.breakParent();
    // `printChildrenDoc`
    let isIndented = attrGroupId === null;
    if (isIndented) {
      const holds =
        (isScriptLikeTag(node, options) || tree.isVueCustomBlock(id, options)) &&
        isSomeAnd(tree.parentOf(id), parentOf => parentOf.kind === Kind.Root);
      isIndented = !(holds && options.parser.kind === ParserKind.Vue && !options.format.vueIndentScriptAndStyle);
    }
    const outerIndentLevel = attrGroupId !== null ? this.out.startIndentIfBreak(attrGroupId) : undefined;
    if (isIndented) this.out.startIndent();
    // `printLineBeforeChildren`
    if (attrGroupId !== null) {
      this.out.softlineIfBreak(attrGroupId);
    } else if (hasSensitiveLeadingSpaces) {
      this.out.line();
    } else if (firstNode.kind === Kind.Text && node.has(FLAGS_IS_WHITESPACE_SENSITIVE | FLAGS_IS_INDENTATION_SENSITIVE)) {
      this.out.softlineDedentedToRoot();
    } else {
      this.out.softline();
    }
    this.printChildren(id);
    if (attrGroupId !== null && outerIndentLevel !== undefined) this.out.endIndentIfBreak(attrGroupId, outerIndentLevel);
    if (isIndented) this.out.endIndent();
    // `printLineAfterChildren`
    const next = tree.next(id);
    const parent = tree.parent(id);
    const needsToBorrow =
      next !== null
        ? tags.needsToBorrowPrevClosingTagEndMarker(next)
        : next === null && parent !== null && tags.needsToBorrowLastChildClosingTagEndMarker(parent);
    if (needsToBorrow) {
      if (hasSensitiveTrailingSpaces) this.out.token(" ");
    } else if (!(isPreLike(node) && tags.needsToBorrowParentClosingTagStartMarker(last))) {
      if (attrGroupId !== null) {
        this.out.softlineIfBreak(attrGroupId);
      } else if (hasSensitiveTrailingSpaces) {
        this.out.line();
      } else {
        let holds: boolean =
          lastNode.kind === Kind.Comment ||
          ((lastNode.kind as Kind) === Kind.Text && node.has(FLAGS_IS_WHITESPACE_SENSITIVE | FLAGS_IS_INDENTATION_SENSITIVE));
        if (holds) {
          // `\n[\t ]{n}$`, where `n` is the indentation of the element.
          const width = options.format.indentWidth * Math.max(this.ancestors - 1, 0);
          const value = cowDeref_U8s(lastNode.value);
          let holds2: boolean = value.length > width;
          if (holds2) {
            const from = value.length - width;
            holds2 = allFrom(from, value.length, i => {
              const byte = value[i];
              return byte === 9 || byte === 32;
            });
          }
          holds = holds2 && value[value.length - width - 1] === 10;
        }
        if (!holds) this.out.softline();
      }
    }
    this.out.builtText(out => {
      tags.closingTag(id, out);
    });
    this.out.endGroup();
  }

  printOpeningTag(this: Pinned<Printer>, id: u32): void {
    const tags = this.tags();
    this.out.builtText(out => {
      tags.openingTagStart(id, out);
    });
    this.printAttributes(id);
    if (!this.tree.nodes.room[id].has(FLAGS_IS_SELF_CLOSING)) {
      this.out.builtText(out => {
        tags.openingTagEnd(id, out);
      });
    }
  }

  printAttributes(this: Pinned<Printer>, id: u32): void {
    const tags = this.tags();
    const { tree, options } = this;
    const node = tree.nodes.room[id];
    const isSelfClosing = node.has(FLAGS_IS_SELF_CLOSING);
    const attributes = tree.withAttrs(id);
    const comments = tree.withStartTagComments(id);
    if (attributes.length === 0 && comments.length === 0) {
      if (isSelfClosing) this.out.token(" ");
      return;
    }
    const prev = tree.prevOf(id);
    const ignored: IgnoredAttributes =
      prev !== null && prev.kind === Kind.Comment
        ? ignoredAttributesFromComment(cowDeref_U8s(prev.value))
        : { kind: IgnoredAttributesKind.None };
    const holds =
      node.kind === Kind.Element &&
      node.isFullName(letters("script")) &&
      attributes.length === 1 &&
      attributes[0].isFullName(letters("src"));
    const forceNotToBreakAttrContent = holds && !tree.hasChildren(id) && comments.length === 0;
    const shouldForceBreak = comments.some(x => x.isSingleLine);
    const shouldPrintAttributePerLine =
      shouldForceBreak ||
      (options.format.attributePosition === AttributePosition.Multiline && attributes.length > 1 && !tree.isVueSfcBlock(id, options));
    this.out.startIndent();
    if (forceNotToBreakAttrContent) this.out.token(" ");
    else if (shouldForceBreak) this.out.hardline();
    else this.out.line();
    // In source order.
    let attributes2 = attributes;
    let comments2 = comments;
    let isFirst: boolean = true;
    for (;;) {
      const left = attributes2;
      const left2 = comments2;
      let next: InStartTag | null;
      done: {
        if (left.length > 0 && left2.length > 0) {
          const attr = left[0];
          const comment = left2[0];
          if (comment.span.start < attr.span.start) {
            const left = comments2;
            if (left.length > 0) comments2 = subarray(left, 1);
            next = left.length > 0 ? { kind: InStartTagKind.Comment, value: left[0] } : null;
            break done;
          }
        }
        if (left.length > 0) {
          const left2 = attributes2;
          if (left2.length > 0) attributes2 = subarray(left2, 1);
          next = left2.length > 0 ? { kind: InStartTagKind.Attribute, value: left2[0] } : null;
        } else {
          const left = comments2;
          if (left.length > 0) comments2 = subarray(left, 1);
          next = left.length > 0 ? { kind: InStartTagKind.Comment, value: left[0] } : null;
        }
      }
      if (next === null) break;
      const nextInStartTag = next;
      const old = isFirst;
      isFirst = false;
      if (!old) {
        if (shouldPrintAttributePerLine) this.out.hardline();
        else this.out.line();
      }
      switch (nextInStartTag.kind) {
        case InStartTagKind.Attribute: {
          const attr = nextInStartTag.value;
          if (ignoredAttributesHas(ignored, attr)) {
            this.out.text(attr.span.of(options.originalText));
            break;
          }
          const nextInStartTagAttr = nextInStartTag.value;
          this.withCursorMarks({ kind: TargetKind.InStartTag, value: nextInStartTagAttr.span }, (printer: Pinned<Printer>): void => {
            printer.printAttribute(id, nextInStartTagAttr);
          });
          break;
        }
        case InStartTagKind.Comment: {
          const comment = nextInStartTag.value;
          // `printStartTagComment`
          this.withCursorMarks({ kind: TargetKind.InStartTag, value: comment.span }, (printer: Pinned<Printer>): void => {
            if (comment.isSingleLine) {
              printer.out.token("//");
              printer.out.text(trimJsWhitespaceEnd(comment.value));
              return;
            }
            printer.out.token("/*");
            printer.out.text(comment.value);
            printer.out.token("*/");
          });
          break;
        }
      }
    }
    this.out.endIndent();
    const firstChild = tree.firstChild(id);
    const holds2 =
      (firstChild !== null && tags.needsToBorrowParentOpeningTagEndMarker(firstChild)) ||
      (isSelfClosing && isSomeAnd(tree.parent(id), parent => tags.needsToBorrowLastChildClosingTagEndMarker(parent)));
    if (holds2 || forceNotToBreakAttrContent || options.format.bracketSameLine) {
      if (isSelfClosing) {
        this.out.token(" ");
        return;
      }
      return;
    }
    if (isSelfClosing) {
      this.out.line();
      return;
    }
    this.out.softline();
  }

  writeRawName(this: Pinned<Printer>, given: [Bytes, Bytes]): void {
    const [namespace, name] = given;
    if (namespace.length !== 0) {
      this.out.text(namespace);
      this.out.token(":");
    }
    this.out.text(name);
  }

  printAttribute(this: Pinned<Printer>, element: u32, attr: Pinned<Attribute>): void {
    if (this.formatsEmbedded() && printerEmbedAttribute(this, element, attr)) return;
    this.writeRawName(attr.rawName());
    const value = attr.value;
    if (value === null) return;
    const cow = unescapeQuoteEntities(value);
    this.out.token("=");
    if (shouldUnquoteAttributeValue(attr, this.options)) {
      this.out.textReplacing(cowDeref_U8s(cow), ch("'"), letters("&apos;"));
      return;
    }
    // `getPreferredQuote(value, '"')`
    if (immutableCountChar(cowDeref_U8s(cow), ch('"')) > immutableCountChar(cowDeref_U8s(cow), ch("'"))) {
      this.out.token("'");
      this.out.textReplacing(cowDeref_U8s(cow), ch("'"), letters("&apos;"));
      this.out.token("'");
      return;
    }
    this.out.token('"');
    this.out.textReplacing(cowDeref_U8s(cow), ch('"'), letters("&quot;"));
    this.out.token('"');
  }
}

/** The return value of `printBetweenLine`. */
const enum BetweenLine {
  Nothing,
  Line,
  Softline,
  Hardline,
}

/** `getPrettierIgnoreAttributeCommentData` */
const enum IgnoredAttributesKind {
  None,
  All,
  /** The names, sorted. */
  Named,
}
type IgnoredAttributes =
  | { readonly kind: IgnoredAttributesKind.None }
  | { readonly kind: IgnoredAttributesKind.All }
  | { readonly kind: IgnoredAttributesKind.Named; readonly value: Pinned<Vec<Bytes>> };

function ignoredAttributesFromComment(value: Bytes): IgnoredAttributes {
  // `/^prettier-ignore-attribute(?:\s+(.+))?$/s`
  const rest = stripPrefix(trimJsWhitespace(value), "prettier-ignore-attribute");
  if (rest === null) return { kind: IgnoredAttributesKind.None };
  if (rest.length === 0) return { kind: IgnoredAttributesKind.All };
  if (startsWithWhiteSpace(rest)) {
    const rest2 = trimJsWhitespaceStart(rest);
    const names = pinned(new Vec<Bytes>());
    let rest3 = rest2;
    while (rest3.length !== 0) {
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest3.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: usize | null = null;
      for (let item = from; item < end; item++) {
        if (startsWithWhiteSpace(cut(rest3, item))) {
          found = item;
          break;
        }
      }
      const len = found ?? rest3.length;
      names.push(cut(rest3, 0, len));
      rest3 = trimJsWhitespaceStart(cut(rest3, len));
    }
    sortSlice_U8s(names.all());
    return { kind: IgnoredAttributesKind.Named, value: names };
  }
  return { kind: IgnoredAttributesKind.None };
}

function ignoredAttributesHas(self: IgnoredAttributes, attr: Pinned<Attribute>): boolean {
  switch (self.kind) {
    case IgnoredAttributesKind.None:
      return false;
    case IgnoredAttributesKind.All:
      return true;
    case IgnoredAttributesKind.Named: {
      const names = self.value;
      const [namespace, name] = attr.rawName();
      const colon = namespace.length === 0 ? NOTHING : letters(":");
      return !(
        searchBy(names.all(), it => {
          const all = pinned(new Buf());
          all.reserve(it.length);
          for (const item of it) all.push(item);
          const buf = pinned(new Buf());
          for (const item of namespace) buf.push(item);
          for (const item of colon) buf.push(item);
          for (const item of name) buf.push(item);
          return orderOfBytes(all.bytes(), buf.bytes());
        }) instanceof ThrownUsize
      );
    }
  }
}

/** An attribute or a comment in a start tag. */
const enum InStartTagKind {
  Attribute,
  Comment,
}
type InStartTag =
  | { readonly kind: InStartTagKind.Attribute; readonly value: Pinned<Attribute> }
  | { readonly kind: InStartTagKind.Comment; readonly value: StartTagComment };
