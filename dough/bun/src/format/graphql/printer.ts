"use on demand";
"use among threads";
import { Buf, stripSuffix, trimAsciiEnd, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText, startsWithText, storeWtf8 } from "../../../rust/bytes.ts";
import { USIZE_MAX, holdsFor, orderOf } from "../../../rust/core.ts";
import { partitionPoint, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, latin1, letters, subarray } from "dough";
import { contains, containsChar, indexOfAny, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { type Attached, Placement } from "./comments.ts";
import {
  HAS_ALIAS,
  IS_BLOCK,
  IS_SHORTHAND,
  Kind,
  MUTATION,
  SUBSCRIPTION,
  type Tree,
  kindIsType,
  kindIsValue,
  readEscape,
} from "./parser.ts";
import {
  Condition,
  Group,
  LineMode,
  PrintMode,
  type Tag,
  TagKind,
  type TextWidth,
  textWidthMultiline,
  textWidthSingle,
} from "../ir/element.ts";
import { type FormatElement, FormatElementKind, type IrFormatterFormatter } from "../ir/formatter.ts";
import { flavorIsIgnoreComment, lineEndingAsBytes, lineEndingResolve } from "../options.ts";
import { hasNewlineBackwards, isFollowedByEmptyLine, isNextLineEmpty, isPreviousLineEmpty } from "../text.ts";
import { Span } from "../../lint/span.ts";

/** Writes the elements of a document. */
export class Builder implements Value {
  constructor(
    public text: Bytes,
    readonly tree: Pinned<Tree>,
    readonly attached: Lasting<Attached[]>,
    readonly f: Pinned<IrFormatterFormatter>,
    /** The document is for a JavaScript template literal, where `\`, `` ` `` and `${` have to be escaped. */
    readonly isInTemplate: boolean,
  ) {}

  push(this: Pinned<Builder>, element: FormatElement): void {
    this.f.writeElement(element);
  }

  tag(this: Pinned<Builder>, tag: Tag): void {
    this.push({ kind: FormatElementKind.Tag, value: tag });
  }

  token(this: Pinned<Builder>, text: string): void {
    this.f.writeToken(text);
  }

  line(this: Pinned<Builder>, mode: LineMode): void {
    this.push({ kind: FormatElementKind.Line, value: mode });
  }

  hardline(this: Pinned<Builder>): void {
    this.line(LineMode.Hard);
  }

  group(this: Pinned<Builder>, content: (a: Pinned<Builder>) => void): void {
    "use inline";
    this.tag({ kind: TagKind.StartGroup, value: Group.new() });
    content(this);
    this.tag({ kind: TagKind.EndGroup });
  }

  indent(this: Pinned<Builder>, content: (a: Pinned<Builder>) => void): void {
    "use inline";
    this.tag({ kind: TagKind.StartIndent });
    content(this);
    this.tag({ kind: TagKind.EndIndent });
  }

  /** Writes `text` if the enclosing group is printed in `mode`. */
  tokenIf(this: Pinned<Builder>, mode: PrintMode, text: string): void {
    "use inline";
    this.tag({ kind: TagKind.StartConditionalContent, value: Condition.new(mode) });
    this.token(text);
    this.tag({ kind: TagKind.EndConditionalContent });
  }

  needsEscapes(this: Pinned<Builder>, text: Bytes): boolean {
    "use inline";
    return this.isInTemplate && (indexOfAny(text, letters("\\`")) !== null || contains(text, letters("${")));
  }

  /** Prettier's `uncookTemplateElementValue` */
  static escapeForTemplate(text: Bytes, out: Pinned<Buf>): void {
    for (let index = 0; index < text.length; index++) {
      const byte = text[index];
      if (byte === 92 || byte === 96 || (byte === ch("$") && holdsFor(index + 1, at => at < text.length && text[at] === ch("{"))))
        out.push(ch("\\"));
      out.push(byte);
    }
  }

  /** Writes `text`, which must be on one line. It isn't copied if it's a part of the source text. */
  withText(this: Pinned<Builder>, text: Bytes): void {
    if (this.needsEscapes(text)) {
      const escaped = pinned(new Buf(text.length + 8));
      Builder.escapeForTemplate(text, escaped);
      const width = textWidthSingle(this.f.stringWidth(escaped.bytes()));
      this.f.writeText(escaped.bytes(), width);
      return;
    }
    const width = textWidthSingle(this.f.stringWidth(text));
    this.f.writeText(text, width);
  }

  slice(this: Pinned<Builder>, span: Span): Bytes {
    "use inline";
    return span.start <= span.end && span.end <= this.text.length ? cut(this.text, span.start, span.end) : NOTHING;
  }

  /** Writes the source text at `span`, which must be on one line. */
  source(this: Pinned<Builder>, span: Span): void {
    this.withText(this.slice(span));
  }

  commentsOf(this: Pinned<Builder>, id: u32): Lasting<Attached[]> {
    if (this.attached.length === 0) return [];
    const start = partitionPoint(this.attached, 0, this.attached.length, it => it.node < id);
    const all = this.attached;
    let count = 0;
    for (let i = start; i < all.length; i++) {
      if (all[i].node !== id) break;
      count++;
    }
    return subarray(this.attached, start, start + count);
  }

  commentSpan(this: Pinned<Builder>, attached: Attached): Span {
    "use inline";
    const at = attached.comment;
    return at < this.tree.comments.length ? this.tree.comments.room[at] : Span.default();
  }

  /** Prettier's `printComment` */
  comment(this: Pinned<Builder>, span: Span): void {
    const len = trimAsciiEnd(this.slice(span)).length >>> 0;
    this.source(Span.new(span.start, (span.start + len) >>> 0));
  }

  /** Prettier's `printLeadingComment` */
  leadingComment(this: Pinned<Builder>, span: Span): void {
    this.comment(span);
    // An empty line after it is kept.
    if (isFollowedByEmptyLine(this.text, span.end)) {
      this.line(LineMode.Empty);
      return;
    }
    this.hardline();
  }

  /** Prettier's `printTrailingComments` */
  trailingComments(this: Pinned<Builder>, comments: Lasting<Attached[]>): void {
    let isAfterLineSuffix: boolean = false;
    for (const attached of comments) {
      if (attached.placement !== Placement.Trailing) continue;
      const span = this.commentSpan(attached);
      this.tag({ kind: TagKind.StartLineSuffix });
      const isOnOwnLine = isAfterLineSuffix || hasNewlineBackwards(this.text, span.start);
      if (isOnOwnLine && isPreviousLineEmpty(this.text, span.start)) {
        this.line(LineMode.Empty);
      } else if (isOnOwnLine) {
        this.hardline();
      } else {
        this.push({ kind: FormatElementKind.Space });
      }
      this.comment(span);
      this.tag({ kind: TagKind.EndLineSuffix });
      if (!isOnOwnLine) {
        this.push({ kind: FormatElementKind.ExpandParent });
      }
      isAfterLineSuffix = true;
    }
  }

  /** Prettier's `printDanglingComments` with `indent: true` */
  danglingComments(this: Pinned<Builder>, id: u32): void {
    const comments = this.commentsOf(id);
    if (!comments.some(x => x.placement === Placement.Dangling)) return;
    this.indent(b => {
      for (const attached of comments) {
        if (attached.placement !== Placement.Dangling) continue;
        b.hardline();
        b.comment(b.commentSpan(attached));
      }
    });
  }

  /**
   * Writes a node with a `prettier-ignore` comment verbatim. Prettier treats that text like any other string: its
   * line breaks don't break the groups around it, and its whole width counts toward the current line.
   */
  ignored(this: Pinned<Builder>, span: Span): void {
    const text = this.slice(span);
    const width: TextWidth | null = textWidthSingle(this.f.stringWidth(text));
    const lineEnding = lineEndingAsBytes(lineEndingResolve(this.f.options().lineEnding, this.f.sourceText()));
    const needsEscapes = this.needsEscapes(text);
    if (!needsEscapes && isText(lineEnding, "\n") && !containsChar(text, 13)) {
      this.f.writeText(text, width);
      return;
    }
    const normalized = pinned(new Buf(text.length + 16));
    const iterator = split(text, letters("\n"));
    let count = 0;
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const i = count++;
      if (i > 0) normalized.add(lineEnding);
      const line2 = stripSuffix(line, "\r") ?? line;
      if (needsEscapes) {
        Builder.escapeForTemplate(line2, normalized);
      } else {
        normalized.add(line2);
      }
    }
    this.f.writeText(normalized.bytes(), width);
  }

  /** Prints a node with its comments. */
  print(this: Pinned<Builder>, id: u32): void {
    if (!this.f.context.hasStackLeft()) return;
    const comments = this.commentsOf(id);
    if (comments.length === 0) {
      this.printNode(id);
      return;
    }
    for (const attached of comments) {
      if (attached.placement !== Placement.Leading) continue;
      this.leadingComment(this.commentSpan(attached));
    }
    const flavor = this.f.options().flavor;
    const isIgnored = comments.some(x => {
      const comment = this.slice(this.commentSpan(x));
      const content: Bytes = 1 <= comment.length ? cut(comment, 1) : NOTHING;
      return flavorIsIgnoreComment(flavor, trimJsWhitespace(content));
    });
    if (isIgnored) {
      this.ignored(this.tree.span(id));
    } else {
      this.printNode(id);
    }
    this.trailingComments(comments);
  }

  /** Prints the document without the line break at its end, which is what Prettier's `textToDoc` returns. */
  printDefinitions(this: Pinned<Builder>): void {
    "use inline";
    this.sequence(this.tree.withChildren(this.tree.root()));
  }

  /** Prettier's `printGraphqlComments`, for a text that's only comments and whitespace. */
  printCommentLines(this: Pinned<Builder>): void {
    let hasComment: boolean = false;
    let isAfterBlankLine: boolean = false;
    let start: u32 = 0;
    const iterator = split(this.text, letters("\n"));
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const comment = trimJsWhitespace(line);
      if (comment.length !== 0) {
        if (hasComment) {
          if (hasComment && isAfterBlankLine) {
            this.line(LineMode.Empty);
          } else {
            this.hardline();
          }
        }
        hasComment = true;
        const commentStart = (start + ((line.length - trimJsWhitespaceStart(line).length) >>> 0)) >>> 0;
        this.source(Span.new(commentStart, (commentStart + (comment.length >>> 0)) >>> 0));
      }
      isAfterBlankLine = comment.length === 0;
      start = (start + (((line.length >>> 0) + 1) >>> 0)) >>> 0;
    }
  }

  printOptional(this: Pinned<Builder>, id: u32 | null): void {
    "use inline";
    if (id !== null) {
      this.print(id);
    }
  }

  children(this: Pinned<Builder>, id: u32): Children {
    return new Children(this.tree, this.tree.withChildren(id));
  }

  /** Prettier's `printSequence`, joined by line breaks: an empty line after a node is kept. */
  sequence(this: Pinned<Builder>, nodes: Lasting<u32[]>): void {
    for (let index = 0; index < nodes.length; index++) {
      const id = nodes[index];
      this.print(id);
      if (index + 1 < nodes.length) {
        if (isNextLineEmpty(this.text, this.tree.span(id).end)) {
          this.line(LineMode.Empty);
        } else {
          this.hardline();
        }
      }
    }
  }

  /** `{`, `nodes` on their own lines, `}` */
  block(this: Pinned<Builder>, nodes: Lasting<u32[]>): void {
    this.token("{");
    this.indent(b => {
      b.hardline();
      b.sequence(nodes);
    });
    this.hardline();
    this.token("}");
  }

  /** `(a, b)`, or each on its own line without the commas. `keeps_empty_lines` selects Prettier's `printSequence`. */
  parenthesized(this: Pinned<Builder>, nodes: Lasting<u32[]>, keepsEmptyLines: boolean): void {
    if (nodes.length === 0) return;
    this.group(b => {
      b.token("(");
      b.indent(b2 => {
        b2.line(LineMode.Soft);
        b2.list(nodes, keepsEmptyLines);
      });
      b.line(LineMode.Soft);
      b.token(")");
    });
  }

  /** `a, b`, or each on its own line. */
  list(this: Pinned<Builder>, nodes: Lasting<u32[]>, keepsEmptyLines: boolean): void {
    for (let index = 0; index < nodes.length; index++) {
      const id = nodes[index];
      this.print(id);
      if (index + 1 === nodes.length) break;
      // An empty line is also a forced line break.
      if (keepsEmptyLines && isNextLineEmpty(this.text, this.tree.span(id).end)) {
        this.line(LineMode.Empty);
      } else {
        this.tokenIf(PrintMode.Flat, ", ");
        this.line(LineMode.Soft);
      }
    }
  }

  /** Prettier's `printDescription` */
  description(this: Pinned<Builder>, children: Pinned<Children>, owner: Kind): void {
    const description = children.nextOf(Kind.StringValue);
    if (description === null) return;
    this.print(description);
    const node = this.tree.node(description);
    const isBlock = node !== null && (node.flags & IS_BLOCK) !== 0;
    if (owner === Kind.InputValueDefinition && !isBlock) {
      this.line(LineMode.SoftOrSpace);
      return;
    }
    this.hardline();
  }

  /** Prettier's `printDirectives` */
  directives(this: Pinned<Builder>, children: Pinned<Children>, owner: Kind): void {
    const directives = children.allOf(Kind.Directive);
    if (directives.length === 0) return;
    if (owner === Kind.FragmentDefinition || owner === Kind.OperationDefinition) {
      this.group(b => {
        b.line(LineMode.SoftOrSpace);
        for (let index = 0; index < directives.length; index++) {
          const directive = directives[index];
          if (index > 0) b.line(LineMode.SoftOrSpace);
          b.print(directive);
        }
      });
      return;
    }
    this.token(" ");
    this.group(b => {
      b.indent(b2 => {
        b2.line(LineMode.Soft);
        for (let index = 0; index < directives.length; index++) {
          const directive = directives[index];
          if (index > 0) b2.line(LineMode.SoftOrSpace);
          b2.print(directive);
        }
      });
    });
  }

  operation(this: Pinned<Builder>, flags: u8): void {
    "use inline";
    this.token(flags === MUTATION ? "mutation" : flags === SUBSCRIPTION ? "subscription" : "query");
  }

  stringValue(this: Pinned<Builder>, span: Span, isBlock: boolean): void {
    const raw = this.slice(span);
    if (isBlock) {
      const to = Math.max(raw.length - 3, 0);
      this.blockString(3 <= to && to <= raw.length ? cut(raw, 3, to) : NOTHING);
      return;
    }
    // Without escapes, it's printed verbatim.
    if (!containsChar(raw, ch("\\"))) {
      this.source(span);
      return;
    }
    // Of the decoded characters, only three are escaped again.
    const value = pinned(new Buf(raw.length));
    value.push(ch('"'));
    const to = Math.max(raw.length - 1, 0);
    let rest: Bytes = 1 <= to && to <= raw.length ? cut(raw, 1, to) : NOTHING;
    for (;;) {
      const at = indexOfCharUsize(rest, ch("\\"));
      if (at === null) break;
      value.add(cut(rest, 0, at));
      const [character, len]: [u32, usize] = readEscape(cut(rest, at)) ?? [ch("\\"), 1];
      switch (character) {
        case ch('"'):
          value.addShort(0x225cn, 2);
          break;
        case ch("\\"):
          value.addShort(0x5c5cn, 2);
          break;
        case 10:
          value.addShort(0x6e5cn, 2);
          break;
        default: {
          const room = zeros(4);
          const length = storeWtf8(room, character);
          value.addText(latin1(room.subarray(0, length)));
        }
      }
      const from = at + len;
      rest = from <= rest.length ? cut(rest, from) : NOTHING;
    }
    value.add(rest);
    value.push(ch('"'));
    this.withText(value.bytes());
  }

  /** `content` is the text between the `"""`. */
  blockString(this: Pinned<Builder>, content: Bytes): void {
    // graphql-js's `dedentBlockStringLines`
    let rest: Bytes | null = content;
    const next = (): Bytes | null => {
      const text = rest;
      if (text === null) return null;
      const at = indexOfAny(text, letters("\n\r"));
      if (at === null) {
        rest = null;
        return text;
      }
      const len = startsWithText(cut(text, at), "\r\n") ? 2 : 1;
      rest = cut(text, at + len);
      return cut(text, 0, at);
    };
    let best: usize | null = null;
    let top: usize | null = null;
    let count = 0;
    for (let line = next(); line !== null; line = next()) {
      if (!(count++ >= 1)) continue;
      if (leadingSpaceOrTabLen(line) === line.length) continue;
      const spaceOrTabLen = leadingSpaceOrTabLen(line);
      if (top === null || orderOf(spaceOrTabLen, top) < 0) {
        best = spaceOrTabLen;
        top = spaceOrTabLen;
      }
    }
    const commonIndent = best ?? USIZE_MAX;
    let rest2: Bytes | null = content;
    const next2 = (): Bytes | null => {
      const text = rest2;
      if (text === null) return null;
      const at = indexOfAny(text, letters("\n\r"));
      if (at === null) {
        rest2 = null;
        return text;
      }
      const len = startsWithText(cut(text, at), "\r\n") ? 2 : 1;
      rest2 = cut(text, at + len);
      return cut(text, 0, at);
    };
    let found: usize | null = null;
    let count2 = 0;
    for (let line = next2(); line !== null; line = next2()) {
      if (leadingSpaceOrTabLen(line) !== line.length) {
        found = count2;
        break;
      }
      count2++;
    }
    const first = found ?? 0;
    let rest3: Bytes | null = content;
    const next3 = (): Bytes | null => {
      const text = rest3;
      if (text === null) return null;
      const at = indexOfAny(text, letters("\n\r"));
      if (at === null) {
        rest3 = null;
        return text;
      }
      const len = startsWithText(cut(text, at), "\r\n") ? 2 : 1;
      rest3 = cut(text, at + len);
      return cut(text, 0, at);
    };
    let sum: [usize, Bytes] | null = null;
    let count3 = 0;
    for (let line = next3(); line !== null; line = next3()) {
      const i = count3++;
      if (leadingSpaceOrTabLen(line) === line.length) continue;
      sum = [i, line];
    }
    const count4 = sum !== null ? sum[0] + 1 - first : 0;
    let rest4: Bytes | null = content;
    const next4 = (): Bytes | null => {
      const text = rest4;
      if (text === null) return null;
      const at = indexOfAny(text, letters("\n\r"));
      if (at === null) {
        rest4 = null;
        return text;
      }
      const len = startsWithText(cut(text, at), "\r\n") ? 2 : 1;
      rest4 = cut(text, at + len);
      return cut(text, 0, at);
    };
    // Flush pending line-suffix comments. Otherwise they'd be printed inside the string, as in Prettier.
    this.push({ kind: FormatElementKind.LineSuffixBoundary });
    this.token('"""');
    // `""" a """` is printed as is. The padding is part of the value, and Prettier drops it. On its own line, the
    // leading whitespace would turn into indentation and the trailing whitespace would be invisible.
    const isPadded =
      leadingSpaceOrTabLen(content) > 0 ||
      (content.length > 0 && (content[content.length - 1] === 32 || content[content.length - 1] === 9));
    if (count4 === 1 && isPadded && indexOfAny(content, letters("\r\n")) === null) {
      this.withText(content);
      this.token('"""');
      return;
    }
    let isAtQuotes: boolean = count4 === 1 && first === 0 && leadingSpaceOrTabLen(content) > 0;
    let emptyLines: usize = 0;
    let isLineEnded: boolean = false;
    let count5 = 0;
    let count6 = 0;
    let count7 = 0;
    while (count5 < count4) {
      const line = next4();
      if (line === null) break;
      const i = count7++;
      if (!(count6++ >= first)) continue;
      count5++;
      let line2: Bytes;
      if (i === 0) {
        line2 = line;
      } else {
        const from = Math.min(commonIndent, line.length);
        line2 = from <= line.length ? cut(line, from) : NOTHING;
      }
      if (line2.length === 0) {
        emptyLines++;
        continue;
      }
      const old = isAtQuotes;
      isAtQuotes = false;
      if (!old) this.lineBreaks(emptyLines, isLineEnded);
      emptyLines = 0;
      this.withText(line2);
      // Trailing spaces and tabs are part of the value too. A `hardline` trims them, as in Prettier. A line break
      // printed as text doesn't, and the `hardline` after it then only indents.
      isLineEnded = line2.length > 0 && (line2[line2.length - 1] === 32 || line2[line2.length - 1] === 9);
      if (isLineEnded) this.f.writeText(letters("\n"), textWidthMultiline(0));
    }
    this.hardline();
    this.token('"""');
  }

  /**
   * Ends the current line and prints `empty_lines` empty lines. `is_line_ended` is true if the current line's line
   * break is already printed.
   */
  lineBreaks(this: Pinned<Builder>, emptyLines: usize, isLineEnded: boolean): void {
    if (emptyLines !== 0) {
      if (emptyLines === 1) {
        this.line(LineMode.Empty);
        return;
      }
      // For consecutive line breaks, the printer never writes more than one empty line.
      this.f.writeText(Buf.filled(emptyLines + bitOf(!isLineEnded), 10).bytes(), textWidthMultiline(0));
    }
    this.hardline();
  }

  /** Prints a node without its comments: Prettier's `genericPrint`. */
  printNode(this: Pinned<Builder>, id: u32): void {
    const node = this.tree.node(id);
    if (node === null) return;
    const kind = node.kind;
    const children = pinned(this.children(id));
    switch (kind) {
      case Kind.Document:
        this.sequence(children.rest);
        this.hardline();
        return;
      case Kind.OperationDefinition: {
        this.description(children, kind);
        const hasOperation = node.flags !== IS_SHORTHAND;
        const name = children.nextOf(Kind.Name);
        const variables = children.allOf(Kind.VariableDefinition);
        if (hasOperation) {
          this.operation(node.flags);
          if (name !== null || variables.length !== 0) this.token(" ");
          this.printOptional(name);
        }
        this.parenthesized(variables, false);
        this.directives(children, kind);
        if (hasOperation) this.token(" ");
        this.printOptional(children.nextOf(Kind.SelectionSet));
        return;
      }
      case Kind.FragmentDefinition:
        this.description(children, kind);
        this.token("fragment ");
        this.printOptional(children.nextOf(Kind.Name));
        this.parenthesized(children.allOf(Kind.VariableDefinition), false);
        this.token(" on ");
        this.printOptional(children.nextOf(Kind.NamedType));
        this.directives(children, kind);
        this.token(" ");
        this.printOptional(children.nextOf(Kind.SelectionSet));
        return;
      case Kind.SelectionSet:
        this.block(children.rest);
        return;
      case Kind.Field:
        this.group(b => {
          if ((node.flags & HAS_ALIAS) !== 0) {
            b.printOptional(children.nextOf(Kind.Name));
            b.token(": ");
          }
          b.printOptional(children.nextOf(Kind.Name));
          b.parenthesized(children.allOf(Kind.Argument), true);
          b.directives(children, kind);
          const selectionSet = children.nextOf(Kind.SelectionSet);
          if (selectionSet !== null) {
            b.token(" ");
            b.print(selectionSet);
            return;
          }
        });
        return;
      case Kind.Name:
      case Kind.IntValue:
      case Kind.FloatValue:
      case Kind.EnumValue:
      case Kind.BooleanValue:
      case Kind.NullValue:
        this.source(node.span);
        return;
      case Kind.StringValue:
        this.stringValue(node.span, (node.flags & IS_BLOCK) !== 0);
        return;
      case Kind.Variable:
        this.token("$");
        this.printOptional(children.nextOf(Kind.Name));
        return;
      case Kind.ListValue:
        this.group(b => {
          b.token("[");
          b.danglingComments(id);
          if (children.rest.length !== 0) {
            b.indent(b2 => {
              b2.line(LineMode.Soft);
              b2.list(children.rest, false);
            });
          }
          b.line(LineMode.Soft);
          b.token("]");
        });
        return;
      case Kind.ObjectValue:
        this.group(b => {
          const hasSpace = b.f.options().bracketSpacing && children.rest.length !== 0;
          b.token(hasSpace ? "{ " : "{");
          b.danglingComments(id);
          if (children.rest.length !== 0) {
            b.indent(b2 => {
              b2.line(LineMode.Soft);
              b2.list(children.rest, false);
            });
          }
          b.line(LineMode.Soft);
          if (hasSpace) b.tokenIf(PrintMode.Flat, " ");
          b.token("}");
        });
        return;
      case Kind.ObjectField:
      case Kind.Argument:
      case Kind.FragmentArgument:
        this.printOptional(children.nextOf(Kind.Name));
        this.token(": ");
        this.printOptional(children.nextIf(kindIsValue));
        return;
      case Kind.Directive:
        this.token("@");
        this.printOptional(children.nextOf(Kind.Name));
        this.parenthesized(children.allOf(Kind.Argument), true);
        return;
      case Kind.NamedType:
        this.printOptional(children.nextOf(Kind.Name));
        return;
      case Kind.VariableDefinition:
      case Kind.InputValueDefinition: {
        this.description(children, kind);
        this.printOptional(
          children.nextIf(it => {
            if (it === Kind.Variable || it === Kind.Name) return true;
            return false;
          }),
        );
        this.token(": ");
        this.printOptional(children.nextIf(kindIsType));
        const defaultValue = children.nextIf(kindIsValue);
        if (defaultValue !== null) {
          this.token(" = ");
          this.print(defaultValue);
        }
        this.directives(children, kind);
        return;
      }
      case Kind.ObjectTypeExtension:
      case Kind.ObjectTypeDefinition:
      case Kind.InputObjectTypeExtension:
      case Kind.InputObjectTypeDefinition:
      case Kind.InterfaceTypeExtension:
      case Kind.InterfaceTypeDefinition: {
        const kind2 = kind as Kind;
        if (kind2 === Kind.ObjectTypeDefinition || kind2 === Kind.InputObjectTypeDefinition || kind2 === Kind.InterfaceTypeDefinition) {
          this.description(children, kind);
        } else {
          this.token("extend ");
        }
        const kind3 = kind as Kind;
        this.token(
          kind3 === Kind.ObjectTypeDefinition || kind3 === Kind.ObjectTypeExtension
            ? "type "
            : kind3 === Kind.InputObjectTypeDefinition || kind3 === Kind.InputObjectTypeExtension
              ? "input "
              : "interface ",
        );
        this.printOptional(children.nextOf(Kind.Name));
        const interfaces = children.allOf(Kind.NamedType);
        if (interfaces.length !== 0) {
          this.token(" implements ");
          this.indent(b => {
            b.group(b2 => {
              for (let index = 0; index < interfaces.length; index++) {
                const interface_ = interfaces[index];
                if (index > 0) {
                  b2.token(" &");
                  b2.line(LineMode.SoftOrSpace);
                }
                b2.print(interface_);
              }
            });
          });
        }
        this.directives(children, kind);
        if (children.rest.length !== 0) {
          this.token(" ");
          this.block(children.rest);
          return;
        }
        return;
      }
      case Kind.FieldDefinition:
        this.description(children, kind);
        this.printOptional(children.nextOf(Kind.Name));
        this.parenthesized(children.allOf(Kind.InputValueDefinition), true);
        this.token(": ");
        this.printOptional(children.nextIf(kindIsType));
        this.directives(children, kind);
        return;
      case Kind.DirectiveDefinition: {
        this.description(children, kind);
        this.token("directive @");
        this.printOptional(children.nextOf(Kind.Name));
        this.parenthesized(children.allOf(Kind.InputValueDefinition), true);
        this.directives(children, kind);
        if ((node.flags & IS_BLOCK) !== 0) this.token(" repeatable");
        this.token(" on ");
        const all = children.rest;
        for (let index = 0; index < all.length; index++) {
          const location = all[index];
          if (index > 0) this.token(" | ");
          this.print(location);
        }
        return;
      }
      case Kind.DirectiveExtension:
        this.token("extend ");
        this.token("directive @");
        this.printOptional(children.nextOf(Kind.Name));
        this.directives(children, kind);
        return;
      case Kind.EnumTypeExtension:
      case Kind.EnumTypeDefinition:
        this.description(children, kind);
        if ((kind as Kind) === Kind.EnumTypeExtension) this.token("extend ");
        this.token("enum ");
        this.printOptional(children.nextOf(Kind.Name));
        this.directives(children, kind);
        if (children.rest.length !== 0) {
          this.token(" ");
          this.block(children.rest);
          return;
        }
        return;
      case Kind.EnumValueDefinition:
        this.description(children, kind);
        this.printOptional(children.nextOf(Kind.Name));
        this.directives(children, kind);
        return;
      case Kind.SchemaExtension:
      case Kind.SchemaDefinition:
        this.description(children, kind);
        this.token((kind as Kind) === Kind.SchemaExtension ? "extend schema" : "schema");
        this.directives(children, kind);
        if (children.rest.length !== 0) {
          this.token(" ");
          this.block(children.rest);
          return;
        }
        return;
      case Kind.OperationTypeDefinition:
        this.operation(node.flags);
        this.token(": ");
        this.printOptional(children.nextOf(Kind.NamedType));
        return;
      case Kind.FragmentSpread:
        this.token("...");
        this.printOptional(children.nextOf(Kind.Name));
        this.parenthesized(children.allOf(Kind.FragmentArgument), true);
        this.directives(children, kind);
        return;
      case Kind.InlineFragment: {
        this.token("...");
        const typeCondition = children.nextOf(Kind.NamedType);
        if (typeCondition !== null) {
          this.token(" on ");
          this.print(typeCondition);
        }
        this.directives(children, kind);
        this.token(" ");
        this.printOptional(children.nextOf(Kind.SelectionSet));
        return;
      }
      case Kind.UnionTypeExtension:
      case Kind.UnionTypeDefinition:
        this.group(b => {
          b.description(children, kind);
          b.group(b2 => {
            if ((kind as Kind) === Kind.UnionTypeExtension) b2.token("extend ");
            b2.token("union ");
            b2.printOptional(children.nextOf(Kind.Name));
            b2.directives(children, kind);
            if (children.rest.length === 0) return;
            b2.token(" =");
            b2.tokenIf(PrintMode.Flat, " ");
            b2.indent(b => {
              b.tag({ kind: TagKind.StartConditionalContent, value: Condition.new(PrintMode.Expanded) });
              b.line(LineMode.SoftOrSpace);
              b.token("| ");
              b.tag({ kind: TagKind.EndConditionalContent });
              const all = children.rest;
              for (let index = 0; index < all.length; index++) {
                const member = all[index];
                if (index > 0) {
                  b.line(LineMode.SoftOrSpace);
                  b.token("| ");
                }
                b.print(member);
              }
            });
          });
        });
        return;
      case Kind.ScalarTypeExtension:
      case Kind.ScalarTypeDefinition:
        this.description(children, kind);
        if ((kind as Kind) === Kind.ScalarTypeExtension) this.token("extend ");
        this.token("scalar ");
        this.printOptional(children.nextOf(Kind.Name));
        this.directives(children, kind);
        return;
      case Kind.NonNullType:
        this.printOptional(children.nextIf(kindIsType));
        this.token("!");
        return;
      default:
        this.token("[");
        this.printOptional(children.nextIf(kindIsType));
        this.token("]");
        return;
    }
  }
}

/** The children of a node that haven't been written yet. */
class Children implements Value {
  constructor(
    public tree: Pinned<Tree>,
    public rest: Lasting<u32[]>,
  ) {}

  /** Takes the next child if `is_wanted` accepts its kind. */
  nextIf(this: Pinned<Children>, isWanted: (a: Kind) => boolean): u32 | null {
    if (this.rest.length === 0) return null;
    const first = this.rest[0];
    const rest = subarray(this.rest, 1);
    if (!isWanted(this.tree.kind(first))) return null;
    this.rest = rest;
    return first;
  }

  nextOf(this: Pinned<Children>, kind: Kind): u32 | null {
    "use inline";
    return this.nextIf(it => it === kind);
  }

  /** Takes the run of children of `kind` that comes next. */
  allOf(this: Pinned<Children>, kind: Kind): Lasting<u32[]> {
    const all = this.rest;
    let count = 0;
    for (const item of all) {
      if (this.tree.kind(item) !== kind) break;
      count++;
    }
    const all2 = subarray(this.rest, 0, count);
    const rest = subarray(this.rest, count);
    this.rest = rest;
    return all2;
  }
}

function leadingSpaceOrTabLen(line: Bytes): usize {
  "use inline";
  let count = 0;
  for (const item of line) {
    if (!(item === 32 || item === 9)) break;
    count++;
  }
  return count;
}
