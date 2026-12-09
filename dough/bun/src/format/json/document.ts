"use on demand";
"use among threads";
import { Buf, trimAscii, trimAsciiEnd, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isText, startsWithText } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { containsChar, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import {
  Condition,
  Group,
  type GroupId,
  GroupMode,
  Interned,
  LineMode,
  PrintMode,
  type Tag,
  TagKind,
  Text,
  newGroupId,
  textWidthFromText,
  textWidthMultiline,
  textWidthSingle,
} from "../ir/element.ts";
import { type FormatElement, FormatElementKind, type Storage } from "../ir/formatter.ts";
import { stringWidth } from "../ir/width.ts";
import { formatTrimmedNumber } from "../js/utils/number.ts";
import { type Attached, Placement, commentsOf } from "./comments.ts";
import type { Config } from "./index.ts";
import {
  BLANK_AFTER,
  BREAK_AFTER_OPEN,
  CONCISE,
  Comment,
  Kind,
  MATRIX,
  type Node,
  OWNER_NONE,
  type Owner,
  QUOTED,
  REWRITTEN,
  type Tree,
  UNQUOTED,
  ownerNode,
  ownerProperty,
} from "./parser.ts";
import { QuoteStyle, flavorIsIgnoreComment, flavorIsOxfmt, quoteStyleAsByte, quoteStyleAsStr } from "../options.ts";
import { hasNewline, hasNewlineBackwards, isFollowedByEmptyLine, isPreviousLineEmpty, makeString } from "../text.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Token } from "../../model/format/ir/element.ts";

/** A value's parent, which determines what's written after it. */
const enum ParentKind {
  Root,
  /** `breaksAfterColon` means the value is on the line after the name. */
  Property,
  Element,
}
type Parent =
  | { readonly kind: ParentKind.Root }
  | { readonly kind: ParentKind.Property; readonly name: u32; readonly breaksAfterColon: boolean }
  | { readonly kind: ParentKind.Element };

/** An open container. */
export class Frame implements Value {
  constructor(
    readonly node: u32,
    readonly parent: Parent,
    readonly isFirst: boolean,
    /** The last element or the value of the last property, unless it's a hole. */
    readonly previous: u32 | null,
  ) {}

  withIsFirst(value: boolean): Frame {
    "use inline";
    return new Frame(this.node, this.parent, /* isFirst */ value, this.previous);
  }

  withPrevious(value: u32 | null): Frame {
    "use inline";
    return new Frame(this.node, this.parent, this.isFirst, /* previous */ value);
  }
}

class Builder implements Value {
  constructor(
    public text: Bytes,
    readonly nodes: Lasting<Node[]>,
    readonly comments: Lasting<Comment[]>,
    readonly attached: Lasting<Attached[]>,
    readonly config: Pinned<Config>,
    readonly storage: Pinned<Storage>,
    public groupCount: u32,
  ) {}

  push(this: Pinned<Builder>, element: FormatElement): void {
    this.storage.pool.push(element);
  }

  token(this: Pinned<Builder>, text: string): void {
    const token = Token.new(text);
    if (token !== null) this.push({ kind: FormatElementKind.Token, value: token });
  }

  line(this: Pinned<Builder>, mode: LineMode): void {
    this.push({ kind: FormatElementKind.Line, value: mode });
  }

  tag(this: Pinned<Builder>, tag: Tag): void {
    this.push({ kind: FormatElementKind.Tag, value: tag });
  }

  startGroup(this: Pinned<Builder>, shouldBreak: boolean, id: GroupId | null): void {
    const mode = shouldBreak ? GroupMode.Expand : GroupMode.Flat;
    this.tag({ kind: TagKind.StartGroup, value: Group.new().withWithMode(mode).withWithId(id) });
  }

  /** `,` if the group breaks. `null` means the enclosing group. */
  commaIfGroupBreaks(this: Pinned<Builder>, id: GroupId | null): void {
    this.tag({ kind: TagKind.StartConditionalContent, value: Condition.new(PrintMode.Expanded).withWithGroupId(id) });
    this.token(",");
    this.tag({ kind: TagKind.EndConditionalContent });
  }

  slice(this: Pinned<Builder>, start: u32, end: u32): Bytes {
    "use inline";
    return start <= end && end <= this.text.length ? cut(this.text, start, end) : NOTHING;
  }

  /** A slice of the source. Its line breaks are written as is, without indentation. */
  source(this: Pinned<Builder>, start: u32, end: u32): void {
    const width = textWidthFromText(this.slice(start, end), this.config.indentWidth);
    this.push({ kind: FormatElementKind.SourceText, value: new Text(start, Math.max(end - start, 0), width) });
  }

  /** The text that `write` appends, which is on one line. */
  built(this: Pinned<Builder>, write: (a: Pinned<Buf>) => void): void {
    "use inline";
    const start = this.storage.text.length;
    write(this.storage.text);
    this.builtFrom(start);
  }

  /** The text in `storage.text` from `start` on, which is on one line. */
  builtFrom(this: Pinned<Builder>, start: usize): void {
    const text = start <= this.storage.text.length ? cut(this.storage.text.room, start, this.storage.text.length) : NOTHING;
    const len = text.length >>> 0;
    const width = textWidthSingle(stringWidth(text));
    this.push({ kind: FormatElementKind.OwnedText, value: new Text(start >>> 0, len, width) });
  }

  /**
   * A node with a `prettier-ignore` comment, copied from the source. To Prettier that's a string like any other: its
   * line breaks don't break the groups around it, and all of it counts toward the line's width.
   */
  ignored(this: Pinned<Builder>, start: u32, end: u32): void {
    const text = this.text;
    const lineEnding = this.config.lineEnding;
    const source = start <= end && end <= text.length ? cut(text, start, end) : NOTHING;
    this.built(out => {
      const iterator = split(source, letters("\n"));
      let count = 0;
      for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
        const i = count++;
        if (i > 0) out.add(lineEnding);
        out.add(line);
      }
    });
  }

  comment(this: Pinned<Builder>, attached: Attached): Comment {
    const at = attached.comment;
    return at < this.comments.length
      ? this.comments[at]
      : new Comment(
          /* start */ 0,
          /* end */ 0,
          /* isBlock */ true,
          /* enclosing */ OWNER_NONE,
          /* preceding */ OWNER_NONE,
          /* following */ OWNER_NONE,
        );
  }

  /** True if every line of a multi-line block comment starts with a `*`. Its lines are then indented like the code. */
  isIndentable(this: Pinned<Builder>, comment: Comment): boolean {
    const source = this.slice(comment.start, comment.end);
    if (!(comment.isBlock && containsChar(source, 10))) return false;
    const iterator = split(source, letters("\n"));
    let found: boolean = true;
    let count = 0;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!(count++ >= 1)) continue;
      if (!startsWithText(trimAsciiStart(next), "*")) {
        found = false;
        break;
      }
    }
    return found;
  }

  /** Prettier's `printComment` */
  writeComment(this: Pinned<Builder>, comment: Comment): void {
    const { start, end } = comment;
    if (!comment.isBlock) {
      const len = trimAsciiEnd(this.slice(start, end)).length >>> 0;
      this.source(start, (start + len) >>> 0);
      return;
    }
    if (!this.isIndentable(comment)) {
      // oxfmt's `write_comment_text`: trailing whitespace is stripped from the first line.
      const index = indexOfCharUsize(this.slice(start, end), 10);
      const firstLine = index !== null && flavorIsOxfmt(this.config.flavor) ? index : null;
      if (firstLine !== null) {
        const lineEnd = (start + (firstLine >>> 0)) >>> 0;
        const trimmedLen = trimAsciiEnd(this.slice(start, lineEnd)).length >>> 0;
        this.source(start, (start + trimmedLen) >>> 0);
        this.source(lineEnd, end);
        return;
      }
      this.source(start, end);
      return;
    }
    const text = this.text;
    const source: Bytes = start <= end && end <= text.length ? cut(text, start, end) : NOTHING;
    const isJsdoc = startsWithText(source, "/**") && !(3 < source.length && source[3] === ch("*"));
    let at: u32 = start;
    const iterator = split(source, letters("\n"));
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(next);
    let lines = all.all();
    let isFirst: boolean = true;
    for (;;) {
      const left = lines;
      if (left.length > 0) lines = subarray(left, 1);
      if (left.length === 0) break;
      const line = left[0];
      const lineStart = at;
      at = (at + (((line.length >>> 0) + 1) >>> 0)) >>> 0;
      const indentationLen = (line.length - trimAsciiStart(line).length) >>> 0;
      const trimmed = trimAscii(line);
      const old = isFirst;
      isFirst = false;
      if (old) {
        this.source(lineStart, (lineStart + (trimAsciiEnd(line).length >>> 0)) >>> 0);
        continue;
      }
      this.line(LineMode.Hard);
      this.token(" ");
      this.source((lineStart + indentationLen) >>> 0, (((lineStart + indentationLen) >>> 0) + (trimmed.length >>> 0)) >>> 0);
      // In Markdown, two spaces at the end of a line are a line break. A line break inside a text keeps the
      // spaces before it, and the one that follows only indents.
      if (isJsdoc && !isText(trimmed, "*") && endsWithText(line, "  ") && lines.length > 0) {
        const start = this.storage.text.length >>> 0;
        this.storage.text.addShort(0xa2020n, 3);
        this.push({ kind: FormatElementKind.OwnedText, value: new Text(start, 3, textWidthMultiline(2)) });
      }
    }
  }

  hasComment(this: Pinned<Builder>, owner: Owner, test: (a: Pinned<Builder>, b: Placement, c: Comment) => boolean): boolean {
    "use inline";
    return commentsOf(this.attached, owner).some(x => test(this, x.placement, this.comment(x)));
  }

  /** Prettier's `hasNodeIgnoreComment` */
  isIgnored(this: Pinned<Builder>, owner: Owner): boolean {
    return this.hasComment(owner, (this_, given, comment) => {
      const end = comment.isBlock ? Math.max(comment.end - 2, 0) : comment.end;
      const text = trimJsWhitespace(this_.slice((comment.start + 2) >>> 0, end));
      return flavorIsIgnoreComment(this_.config.flavor, text);
    });
  }

  /**
   * Prettier's `printLeadingComments`. `ignored` is the owner's span if it's copied from the source. Comments inside
   * it are already part of that text.
   */
  leading(this: Pinned<Builder>, owner: Owner, ignored: [u32, u32] | null): void {
    const attached = this.attached;
    for (const it of commentsOf(attached, owner)) {
      if (it.placement !== Placement.Leading) continue;
      const comment = this.comment(it);
      if (ignored !== null && comment.start >= ignored[0] && comment.end <= ignored[1]) continue;
      this.writeComment(comment);
      const { start, end } = comment;
      if (isFollowedByEmptyLine(this.text, end)) this.line(LineMode.Empty);
      else if (!comment.isBlock) this.line(LineMode.Hard);
      else if (!hasNewline(this.text, end)) this.push({ kind: FormatElementKind.Space });
      else if (hasNewlineBackwards(this.text, start)) this.line(LineMode.Hard);
      else this.line(LineMode.SoftOrSpace);
    }
  }

  /** Prettier's `printTrailingComments` */
  trailing(this: Pinned<Builder>, owner: Owner, ignored: [u32, u32] | null): void {
    const attached = this.attached;
    // For the previous comment: whether it was printed as a line suffix, and whether it's a block comment.
    let previous: [boolean, boolean] | null = null;
    for (const it of commentsOf(attached, owner)) {
      if (it.placement !== Placement.Trailing) continue;
      const comment = this.comment(it);
      const isPrinted = ignored !== null && comment.start >= ignored[0] && comment.end <= ignored[1];
      const start = comment.start;
      const isAfterLineSuffix = previous !== null && previous[0];
      const isAfterLineComment = previous !== null && previous[0] === true && previous[1] === false;
      if (isAfterLineComment || hasNewlineBackwards(this.text, start)) {
        // On its own line, after the node it belongs to.
        previous = [true, comment.isBlock];
        if (!isPrinted) {
          this.tag({ kind: TagKind.StartLineSuffix });
          this.line(isPreviousLineEmpty(this.text, start) ? LineMode.Empty : LineMode.Hard);
          this.writeComment(comment);
          this.tag({ kind: TagKind.EndLineSuffix });
        }
      } else if (!comment.isBlock || isAfterLineSuffix) {
        previous = [true, comment.isBlock];
        if (!isPrinted) {
          this.tag({ kind: TagKind.StartLineSuffix });
          this.push({ kind: FormatElementKind.Space });
          this.writeComment(comment);
          this.tag({ kind: TagKind.EndLineSuffix });
          this.push({ kind: FormatElementKind.ExpandParent });
        }
      } else {
        previous = [false, true];
        if (!isPrinted) {
          this.push({ kind: FormatElementKind.Space });
          this.writeComment(comment);
        }
      }
    }
  }

  /** Prettier's `printDanglingComments` */
  dangling(this: Pinned<Builder>, owner: Owner): void {
    const attached = this.attached;
    let isFirst: boolean = true;
    for (const it of commentsOf(attached, owner)) {
      if (it.placement !== Placement.Dangling) continue;
      const old = isFirst;
      isFirst = false;
      if (!old) this.line(LineMode.Hard);
      this.writeComment(this.comment(it));
    }
  }

  /** Prettier's `printDanglingCommentsInList` */
  danglingInList(this: Pinned<Builder>, owner: Owner): void {
    if (!this.hasComment(owner, (given, placement, given2) => placement === Placement.Dangling)) return;
    this.tag({ kind: TagKind.StartIndent });
    this.line(LineMode.Soft);
    this.dangling(owner);
    this.tag({ kind: TagKind.EndIndent });
    const hasLineComment = this.hasDanglingLineComment(owner);
    this.line(hasLineComment ? LineMode.Hard : LineMode.Soft);
  }

  hasDanglingLineComment(this: Pinned<Builder>, owner: Owner): boolean {
    return this.hasComment(owner, (given, placement, comment) => placement === Placement.Dangling && !comment.isBlock);
  }

  /** Anything but an object, an array or a sign, without its comments. */
  scalar(this: Pinned<Builder>, node: Node): void {
    const text = this.text;
    const source = node.start <= node.end && node.end <= text.length ? cut(text, node.start, node.end) : NOTHING;
    switch (node.kind) {
      case Kind.String:
        if (node.has(REWRITTEN)) {
          const quote = source.length > 0 && source[0] === ch('"') ? QuoteStyle.Single : QuoteStyle.Double;
          const to = Math.max(source.length - 1, 0);
          const content: Bytes = 1 <= to && to <= source.length ? cut(source, 1, to) : NOTHING;
          const start = this.storage.text.length;
          makeString(content, quoteStyleAsByte(quote), this.storage.text);
          const escaped = start <= this.storage.text.length ? cut(this.storage.text.room, start, this.storage.text.length) : NOTHING;
          const len = escaped.length >>> 0;
          const width = textWidthFromText(escaped, this.config.indentWidth);
          this.push({ kind: FormatElementKind.OwnedText, value: new Text(start >>> 0, len, width) });
          return;
        }
        break;
      case Kind.Number:
        if (node.has(REWRITTEN)) {
          this.built(out => {
            out.add(cowDeref_U8s(formatTrimmedNumber(source)));
          });
          return;
        }
        break;
      case Kind.Template:
        this.push({ kind: FormatElementKind.LineSuffixBoundary });
        this.source(node.start, node.end);
        return;
    }
    this.source(node.start, node.end);
  }

  /** Prettier's `printKey` */
  withName(this: Pinned<Builder>, index: u32): void {
    if (index >= this.nodes.length) return;
    const node = this.nodes[index];
    const owner = ownerNode(index);
    if (node.has(UNQUOTED)) {
      this.leading(owner, null);
      this.source((node.start + 1) >>> 0, Math.max(node.end - 1, 0));
      this.trailing(owner, null);
      return;
    }
    if (node.has(QUOTED)) {
      this.leading(owner, null);
      const quote = quoteStyleAsStr(this.config.nameQuote);
      this.token(quote);
      this.scalar(node);
      this.token(quote);
      this.trailing(owner, null);
      return;
    }
    this.scalarWithComments(index);
  }

  scalarWithComments(this: Pinned<Builder>, index: u32): void {
    if (index >= this.nodes.length) return;
    const node = this.nodes[index];
    const owner = ownerNode(index);
    const ignored: [u32, u32] | null = this.isIgnored(owner) ? [node.start, node.end] : null;
    this.leading(owner, ignored);
    if (ignored !== null) {
      const [start, end] = ignored;
      this.ignored(start, end);
    } else {
      this.scalar(node);
    }
    this.trailing(owner, ignored);
  }

  /** Writes what comes after the value at `index` and after what's around it. */
  finishValue(this: Pinned<Builder>, index: u32, parent: Parent, ignored: [u32, u32] | null): void {
    "use inline";
    this.trailing(ownerNode(index), ignored);
    this.finishParent(parent);
  }

  /** Prettier's `isConciselyPrintedArray`, for an array of numbers. */
  isConcise(this: Pinned<Builder>, array: Node, first: u32): boolean {
    let index: u32 = first;
    while (index < array.next) {
      if (index >= this.nodes.length) break;
      const element = this.nodes[index];
      const hasCommentOnOperand =
        element.kind === Kind.Unary && this.hasComment(ownerNode((index + 1) >>> 0), (given, given2, given3) => true);
      const hasLineCommentAfter = this.hasComment(
        ownerNode(index),
        (this_, placement, comment) =>
          placement === Placement.Trailing && !comment.isBlock && !hasNewlineBackwards(this_.text, comment.start),
      );
      if (hasCommentOnOperand || hasLineCommentAfter) return false;
      index = element.next;
    }
    return true;
  }

  /** An array of numbers: each line gets as many as fit. `index` is the array's. */
  conciseArray(this: Pinned<Builder>, index: u32, array: Node, id: GroupId): void {
    this.tag({ kind: TagKind.StartFill });
    let elementIndex: u32 = (index + 1) >>> 0;
    for (;;) {
      if (!(elementIndex < this.nodes.length && elementIndex < array.next)) break;
      const element = this.nodes[elementIndex];
      const isLast = element.next === array.next;
      this.tag({ kind: TagKind.StartEntry });
      this.signOrScalar(elementIndex);
      if (!isLast) this.token(",");
      else if (this.config.trailingComma) this.commaIfGroupBreaks(id);
      this.tag({ kind: TagKind.EndEntry });
      if (!isLast) {
        const hasLeadingLineComment = this.hasComment(
          ownerNode(element.next),
          (given, placement, comment) => placement === Placement.Leading && !comment.isBlock,
        );
        this.tag({ kind: TagKind.StartEntry });
        const has = element.has(BLANK_AFTER);
        this.line(has ? LineMode.Empty : !has && hasLeadingLineComment ? LineMode.Hard : LineMode.SoftOrSpace);
        this.tag({ kind: TagKind.EndEntry });
      }
      elementIndex = element.next;
    }
    this.tag({ kind: TagKind.EndFill });
  }

  /** Anything but an object or an array, with its comments. */
  signOrScalar(this: Pinned<Builder>, index: u32): void {
    if (!(index < this.nodes.length && this.nodes[index].kind === Kind.Unary)) {
      this.scalarWithComments(index);
      return;
    }
    const node = this.nodes[index];
    const owner = ownerNode(index);
    const ignored: [u32, u32] | null = this.isIgnored(owner) ? [node.start, node.end] : null;
    this.leading(owner, ignored);
    if (ignored !== null) {
      const [start, end] = ignored;
      this.ignored(start, end);
    } else {
      this.source(node.start, (node.start + 1) >>> 0);
      // Prettier wraps an operand with a comment in parentheses.
      const hasComment = this.hasComment(ownerNode((index + 1) >>> 0), (given, given2, given3) => true);
      if (hasComment) {
        this.startGroup(false, null);
        this.token("(");
        this.tag({ kind: TagKind.StartIndent });
        this.line(LineMode.Soft);
      }
      this.scalarWithComments((index + 1) >>> 0);
      if (hasComment) {
        this.tag({ kind: TagKind.EndIndent });
        this.line(LineMode.Soft);
        this.token(")");
        this.tag({ kind: TagKind.EndGroup });
      }
    }
    this.trailing(owner, ignored);
  }

  close(this: Pinned<Builder>, frame: Frame): void {
    const at = frame.node;
    if (at >= this.nodes.length) return;
    const node = this.nodes[at];
    if (node.kind === Kind.Object) {
      this.tag({ kind: TagKind.EndIndent });
      if (this.config.trailingComma) this.commaIfGroupBreaks(null);
      this.line(this.config.bracketSpacing ? LineMode.SoftOrSpace : LineMode.Soft);
      this.token("}");
    } else {
      if (frame.previous === null) {
        // The comma after a hole is what makes it an element.
        this.token(",");
      } else if (this.config.trailingComma) {
        this.commaIfGroupBreaks(null);
      }
      this.dangling(ownerNode(frame.node));
      this.tag({ kind: TagKind.EndIndent });
      this.line(LineMode.Soft);
      this.token("]");
    }
    this.tag({ kind: TagKind.EndGroup });
    this.finishValue(frame.node, frame.parent, null);
  }

  /** Writes all the nodes. */
  values(this: Pinned<Builder>, frames: Pinned<Vec<Frame>>): void {
    frames.length = 0;
    const nodes = this.nodes;
    let index: u32 = 0;
    for (;;) {
      while (frames.length > 0) {
        const frame = frames.room[frames.length - 1];
        const at = frame.node;
        if (!(at >= nodes.length || nodes[at].next === index)) break;
        this.close(frame);
        if (frames.length > 0) frames.pop();
      }
      if (index >= nodes.length) return;
      // What comes before the value.
      let parent: Parent = { kind: ParentKind.Root };
      const last = frames.length - 1;
      if (frames.length > 0) {
        const at = frames.room[last].node;
        const isObject = at < nodes.length && nodes[at].kind === Kind.Object;
        const previous = frames.room[last].previous;
        const node2 = previous !== null ? (previous < nodes.length ? nodes[previous] : null) : null;
        const isAfterBlank = node2 !== null && node2.has(BLANK_AFTER);
        const old = frames.room[last].isFirst;
        frames.room[last] = frames.room[last].withIsFirst(false);
        if (!old) {
          this.token(",");
          this.line(!isAfterBlank ? LineMode.SoftOrSpace : isAfterBlank && isObject ? LineMode.Empty : LineMode.SoftOrSpaceEmpty);
        }
        if (!isObject) {
          const isHole = index < nodes.length && nodes[index].kind === Kind.Hole;
          frames.room[last] = frames.room[last].withPrevious(!isHole ? index : null);
          if (isHole) {
            index = (index + 1) >>> 0;
            continue;
          }
          parent = { kind: ParentKind.Element } as Parent;
          this.startGroup(false, null);
        } else {
          const name = index;
          index = (index + 1) >>> 0;
          frames.room[last] = frames.room[last].withPrevious(index);
          if (!(name < nodes.length && index < nodes.length)) return;
          const nameNode = nodes[name];
          const value = nodes[index];
          const nameProperty = ownerProperty(name);
          if (this.isIgnored(nameProperty)) {
            const span = nameNode.start;
            const span2 = value.end;
            this.leading(nameProperty, [span, span2]);
            this.ignored(span, span2);
            this.trailing(nameProperty, [span, span2]);
            index = value.next;
            continue;
          }
          this.leading(nameProperty, null);
          this.startGroup(false, null);
          this.startGroup(false, null);
          this.withName(name);
          this.tag({ kind: TagKind.EndGroup });
          this.token(":");
          // Prettier's `hasLeadingOwnLineComment`, or a comment whose lines are indented
          const breaksAfterColon = this.hasComment(
            ownerNode(index),
            (this_, placement, comment) =>
              placement === Placement.Leading && (hasNewline(this_.text, comment.end) || this_.isIndentable(comment)),
          );
          if (breaksAfterColon) {
            this.startGroup(false, null);
            this.tag({ kind: TagKind.StartIndent });
            this.line(LineMode.SoftOrSpace);
          } else {
            this.push({ kind: FormatElementKind.Space });
          }
          parent = { kind: ParentKind.Property, name, breaksAfterColon } as Parent;
        }
      }
      if (index >= nodes.length) return;
      const node = nodes[index];
      const owner = ownerNode(index);
      if (!node.isContainer()) {
        // Its own comments are written with it.
        this.signOrScalar(index);
        this.finishParent(parent);
        index = node.next;
        continue;
      }
      if (this.isIgnored(owner)) {
        const { start: span, end: span2 } = node;
        this.leading(owner, [span, span2]);
        this.ignored(span, span2);
        this.finishValue(index, parent, [span, span2]);
        index = node.next;
        continue;
      }
      this.leading(owner, null);
      const isObject = node.kind === Kind.Object;
      if (node.count === 0) {
        this.startGroup(false, null);
        this.token(isObject ? "{" : "[");
        this.danglingInList(owner);
        this.token(isObject ? "}" : "]");
        this.tag({ kind: TagKind.EndGroup });
        this.finishValue(index, parent, null);
        index = (index + 1) >>> 0;
        continue;
      }
      if (isObject) {
        this.startGroup(this.config.preservesWrap && node.has(BREAK_AFTER_OPEN), null);
        this.token("{");
        this.tag({ kind: TagKind.StartIndent });
        this.line(this.config.bracketSpacing ? LineMode.SoftOrSpace : LineMode.Soft);
      } else {
        this.groupCount = (this.groupCount + 1) >>> 0;
        const id = this.groupCount !== 0 ? newGroupId(this.groupCount) : null;
        this.startGroup(node.has(MATRIX) || this.hasDanglingLineComment(owner), id);
        this.token("[");
        this.tag({ kind: TagKind.StartIndent });
        this.line(LineMode.Soft);
        if (id !== null && node.has(CONCISE) && this.isConcise(node, (index + 1) >>> 0)) {
          this.conciseArray(index, node, id);
          this.dangling(owner);
          this.tag({ kind: TagKind.EndIndent });
          this.line(LineMode.Soft);
          this.token("]");
          this.tag({ kind: TagKind.EndGroup });
          this.finishValue(index, parent, null);
          index = node.next;
          continue;
        }
      }
      frames.push(new Frame(/* node */ index, parent, /* isFirst */ true, /* previous */ null));
      index = (index + 1) >>> 0;
    }
  }

  /** Closes what's around a value. */
  finishParent(this: Pinned<Builder>, parent: Parent): void {
    switch (parent.kind) {
      case ParentKind.Root:
        return;
      case ParentKind.Element:
        this.tag({ kind: TagKind.EndGroup });
        return;
      case ParentKind.Property: {
        const name = parent.name;
        if (parent.breaksAfterColon) {
          this.tag({ kind: TagKind.EndIndent });
          this.tag({ kind: TagKind.EndGroup });
        }
        this.tag({ kind: TagKind.EndGroup });
        this.trailing(ownerProperty(name), null);
        return;
      }
    }
  }
}

/** Writes `tree`'s document to `storage`. */
export function build(
  text: Bytes,
  tree: Pinned<Tree>,
  attached: Lasting<Attached[]>,
  config: Pinned<Config>,
  frames: Pinned<Vec<Frame>>,
  storage: Pinned<Storage>,
): Interned {
  storage.clear();
  const start = storage.pool.length;
  const builder = pinned(new Builder(text, tree.nodes.all(), tree.comments.all(), attached, config, storage, /* groupCount */ 0));
  // Prettier's `addAlignmentToDoc`. The line break makes the indentation take effect.
  const levels = Math.trunc(config.alignment / Math.max(config.indentWidth, 1));
  const spaces = config.alignment % Math.max(config.indentWidth, 1);
  if (spaces > 0) builder.tag({ kind: TagKind.StartAlign, value: spaces });
  for (let i = 0; i < levels; i++) builder.tag({ kind: TagKind.StartIndent });
  if (config.alignment > 0) builder.line(LineMode.Hard);
  builder.dangling(OWNER_NONE);
  builder.values(frames);
  builder.line(LineMode.Hard);
  for (let i = 0; i < levels; i++) builder.tag({ kind: TagKind.EndIndent });
  if (spaces > 0) builder.tag({ kind: TagKind.EndAlign });
  return new Interned(start, (builder.storage.pool.length - start) >>> 0);
}
