"use on demand";
"use among threads";
import { Buf, concat, stripSuffix, trimAsciiEnd } from "../../../../rust/buf.ts";
import { type Bytes, cut, endsWithText, isSame } from "../../../../rust/bytes.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { contains, immutableLastIndexOfChar, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { containsJsLineBreak, jsWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { wtf8LenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Lines, type Model, type Node, NodeKind, SpecifierKind, Which, attributeKeySpan } from "./babel.ts";
import { Prop } from "../../../lint/ast/decl.ts";
import { slice } from "../../../lint/ast/index.ts";
import type { Ident } from "../../../lint/ast/name.ts";
import { Span } from "../../../lint/span.ts";

export function equalsPieceKind(pieceKind: PieceKind, pieceKind2: PieceKind): boolean {
  switch (pieceKind.kind) {
    case PieceKindTag.Interpreter:
      return pieceKind2.kind === PieceKindTag.Interpreter;
    case PieceKindTag.Directive:
      return pieceKind2.kind === PieceKindTag.Directive && pieceKind.value === pieceKind2.value;
    case PieceKindTag.Import:
      return pieceKind2.kind === PieceKindTag.Import && pieceKind.value === pieceKind2.value;
    case PieceKindTag.Comment:
      return pieceKind2.kind === PieceKindTag.Comment && pieceKind.value === pieceKind2.value;
  }
}

/** `_buf._last` after a string has been appended. */
const LAST_IS_TEXT: i32 = -1;

/** `_buf._last` after a word. */
const LAST_IS_WORD: i32 = -3;

export const enum PieceKindTag {
  Interpreter,
  Directive,
  Import,
  Comment,
}
export type PieceKind =
  | { readonly kind: PieceKindTag.Interpreter }
  | { readonly kind: PieceKindTag.Directive; readonly value: u32 }
  | { readonly kind: PieceKindTag.Import; readonly value: u32 }
  | { readonly kind: PieceKindTag.Comment; readonly value: u32 };

/** Where a statement, or a comment between statements, is in the output. */
export class Piece implements Value {
  constructor(
    readonly kind: PieceKind,
    readonly start: u32,
    readonly end: u32,
  ) {}
}

const enum SkipNewLines {
  /** `COMMENT_SKIP_NEWLINE.DEFAULT` */
  Default,
  All,
  Leading,
  Trailing,
}

/** Controls whether the file's interpreter line and directives are printed as part of the program. */
export const enum Prologue {
  Included,
  Omitted,
}

const enum GeneratorJoin {
  /** `printSequence`: statements. */
  Sequence,
  /** `printList`: separated by commas. */
  List,
}

export class Printer implements Value {
  constructor(
    readonly model: Pinned<Model>,
    /** `importAttributesKeyword` */
    readonly attributesKeyword: Bytes,
    /** The line ending. */
    readonly endOfLine: Bytes,
    readonly out: Inline<Pinned<Buf>>,
    public last: i32,
    public queued: u8,
    /** The queued `;` belongs to a statement that's already an empty line. */
    public isQueuedHidden: boolean,
    /** The end of the last empty line. Nothing before it is trimmed. */
    public protectedLen: usize,
    public current: Node | null,
    public indent: u32,
    public noLineTerminator: boolean,
    readonly printedComments: Inline<Pinned<Vec<boolean>>>,
    public lastCommentLine: i32,
    public innerCommentsState: u8,
    readonly pieces: Inline<Pinned<Vec<Piece>>>,
    /** A comment isn't printed verbatim, or isn't between statements. */
    public hasChangedComment: boolean,
    /** Babel's output can't be parsed. */
    public hasFailed: boolean,
  ) {}

  moved(): Printer {
    return new Printer(
      this.model,
      this.attributesKeyword,
      this.endOfLine,
      this.out.moved(),
      this.last,
      this.queued,
      this.isQueuedHidden,
      this.protectedLen,
      this.current,
      this.indent,
      this.noLineTerminator,
      this.printedComments.moved(),
      this.lastCommentLine,
      this.innerCommentsState,
      this.pieces.moved(),
      this.hasChangedComment,
      this.hasFailed,
    );
  }

  static new(model: Pinned<Model>, attributesKeyword: Bytes, endOfLine: Bytes): Printer {
    "use inline";
    return new Printer(
      model,
      attributesKeyword,
      endOfLine,
      /* out */ new Buf(0x400),
      /* last */ 0,
      /* queued */ 0,
      /* isQueuedHidden */ false,
      /* protectedLen */ 0,
      /* current */ null,
      /* indent */ 0,
      /* noLineTerminator */ false,
      vecOf(filled(model.comments.length, false)),
      /* lastCommentLine */ 0,
      /* innerCommentsState */ 0,
      /* pieces */ new Vec<Piece>(),
      /* hasChangedComment */ false,
      /* hasFailed */ false,
    );
  }

  /**
   * `generate(file(program(body, directives, "module", interpreter))).code`, with the statements that represent
   * empty lines replaced.
   */
  generate(this: Pinned<Printer>, prologue: Prologue, body: Lasting<Node[]>): Printer {
    if (prologue === Prologue.Included && this.model.interpreter !== null) this.print({ kind: NodeKind.Interpreter }, false, 0);
    // `Program`
    const directives = prologue === Prologue.Included ? this.model.directives.length : 0;
    if (directives > 0) {
      const newline = body.length === 0 ? 1 : 2;
      const nodes = pinned(new Vec<Node>());
      nodes.reserve(directives);
      for (let i = 0; i < directives; i++) nodes.push({ kind: NodeKind.Directive, value: i });
      this.printSequence(nodes.all(), newline);
      if (this.model.commentsOf({ kind: NodeKind.Directive, value: (directives - 1) >>> 0 }, Which.Trailing).isEmpty())
        this.newline(newline);
    }
    this.printSequence(body, 0);
    this.lastCommentLine = 0;
    // `Buffer.get`
    const last = this.last;
    if (this.queued !== ch(" ")) this.flush();
    if (last === 10) {
      const trimmed = trimAsciiEnd(this.out.bytes()).length;
      this.out.truncate(Math.max(trimmed, this.protectedLen));
    }
    return this.moved();
  }

  code(this: Pinned<Printer>): Bytes {
    return this.out.bytes();
  }

  flush(this: Pinned<Printer>): void {
    "use inline";
    if (this.queued !== 0) {
      if (!this.isQueuedHidden) this.out.push(this.queued);
      this.last = this.queued;
      this.queued = 0;
      this.isQueuedHidden = false;
    }
  }

  bufferAppend(this: Pinned<Printer>, text: Bytes): void {
    this.flush();
    this.out.add(text);
    this.last = LAST_IS_TEXT;
  }

  bufferAppendChar(this: Pinned<Printer>, char: u8): void {
    this.flush();
    if (char === 10) this.out.add(this.endOfLine);
    else this.out.push(char);
    this.last = char;
  }

  getLastChar(this: Pinned<Printer>, checksQueue: boolean): i32 {
    "use inline";
    if (checksQueue && this.queued !== 0) return this.queued;
    return this.last;
  }

  getNewlineCount(this: Pinned<Printer>): i32 {
    "use inline";
    return bitOf(this.queued === 0 && this.last === 10);
  }

  hasContent(this: Pinned<Printer>): boolean {
    return this.last !== 0;
  }

  getCurrentColumn(this: Pinned<Printer>): u32 {
    const lastIndex = immutableLastIndexOfChar(this.out.bytes(), 10);
    const line = lastIndex !== null ? cut(this.out.room, lastIndex + 1, this.out.length) : this.out.bytes();
    return (wtf8LenUtf16(line) + bitOf(this.queued !== 0)) >>> 0;
  }

  semicolon(this: Pinned<Printer>, isForced: boolean): void {
    "use inline";
    if (isForced) this.appendChar(ch(";"), false);
    else this.queue(ch(";"));
    this.noLineTerminator = false;
  }

  space(this: Pinned<Printer>): void {
    "use inline";
    const last = this.getLastChar(true);
    if (last !== 0 && last !== 32 && last !== 10) this.queue(ch(" "));
  }

  word(this: Pinned<Printer>, text: Bytes): void {
    this.maybePrintInnerComments();
    const last = this.getLastChar(false);
    if (last === LAST_IS_WORD || (last === 47 && text.length > 0 && text[0] === ch("/"))) this.queue(ch(" "));
    this.append(text);
    this.last = LAST_IS_WORD;
    this.noLineTerminator = false;
  }

  token(this: Pinned<Printer>, text: Bytes): void {
    this.maybePrintInnerComments();
    this.append(text);
    this.noLineTerminator = false;
  }

  tokenChar(this: Pinned<Printer>, char: u8): void {
    this.maybePrintInnerComments();
    this.appendChar(char, false);
    this.noLineTerminator = false;
  }

  newline(this: Pinned<Printer>, count: i32): void {
    const end = (Math.min(count, 2) - this.getNewlineCount()) | 0;
    for (let i = 0; i < end; i++) this.newlineChar();
  }

  /** `_newline` */
  newlineChar(this: Pinned<Printer>): void {
    "use inline";
    if (this.queued === ch(" ")) this.queued = 0;
    this.appendChar(10, true);
  }

  append(this: Pinned<Printer>, text: Bytes): void {
    "use inline";
    this.maybeIndent();
    this.bufferAppend(text);
  }

  appendChar(this: Pinned<Printer>, char: u8, isWithoutIndent: boolean): void {
    "use inline";
    if (!isWithoutIndent) this.maybeIndent();
    this.bufferAppendChar(char);
  }

  queue(this: Pinned<Printer>, char: u8): void {
    this.flush();
    this.queued = char;
    this.last = LAST_IS_TEXT;
  }

  shouldIndent(this: Pinned<Printer>): u32 {
    "use inline";
    if (this.getLastChar(true) === 10) return this.indent;
    return 0;
  }

  maybeIndent(this: Pinned<Printer>): void {
    const indent = this.shouldIndent();
    if (indent > 0) {
      this.out.resize(this.out.length + indent, ch(" "));
      this.last = LAST_IS_TEXT;
    }
  }

  print(this: Pinned<Printer>, node: Node, noLineTerminatorAfter: boolean, trailingCommentsLineOffset: i32): void {
    this.innerCommentsState = 0;
    const parent = this.current;
    this.current = node;
    this.printComments(Which.Leading, node, 0);
    const start = this.out.length + bitOf(this.queued !== 0 && !this.isQueuedHidden);
    this.printNode(node);
    let kind: PieceKind | null;
    switch (node.kind) {
      case NodeKind.Interpreter:
        kind = { kind: PieceKindTag.Interpreter };
        break;
      case NodeKind.Directive: {
        const index = node.value;
        kind = { kind: PieceKindTag.Directive, value: index };
        break;
      }
      case NodeKind.Import: {
        const index = node.value;
        kind = { kind: PieceKindTag.Import, value: index };
        break;
      }
      default:
        kind = null;
    }
    if (kind !== null) {
      const kind2 = kind as PieceKind;
      const x = start >>> 0;
      let x2: usize;
      if (node.kind === NodeKind.Interpreter) {
        const span = this.model.span(node);
        x2 = start + (span !== null ? span.len() : 0);
      } else {
        x2 = this.out.length + bitOf(this.queued === ch(";"));
      }
      this.pieces.push(new Piece(kind2, x, x2 >>> 0));
    }
    if (noLineTerminatorAfter && !this.noLineTerminator) {
      // Babel wraps the node in parentheses, which isn't valid for an import's source.
      const trailing = this.model.list(this.model.commentsOf(node, Which.Trailing));
      const more = trailing.some(x => !this.model.comments.room[x].isBlock || containsJsLineBreak(this.model.commentValue(x)));
      this.hasFailed ||= more;
      this.noLineTerminator = true;
      this.printTrailingComments(node, 0);
    } else {
      this.printTrailingComments(node, trailingCommentsLineOffset);
    }
    this.current = parent;
    this.innerCommentsState = 0;
  }

  printJoin(this: Pinned<Printer>, nodes: Lasting<Node[]>, join: GeneratorJoin, trailingCommentsLineOffset: i32): void {
    for (let index = 0; index < nodes.length; index++) {
      const node = nodes[index];
      if (join === GeneratorJoin.Sequence && index === 0 && this.hasContent()) this.newline(1);
      this.print(node, false, trailingCommentsLineOffset);
      if (join === GeneratorJoin.List) {
        if (index + 1 < nodes.length) {
          this.tokenChar(ch(","));
          this.space();
        }
        continue;
      }
      const at = index + 1;
      let nextLine: i32 | null;
      if (at < nodes.length) {
        const next = nodes[at];
        const lines = this.model.lines(next);
        nextLine = lines !== null ? lines.start : 0;
      } else {
        nextLine = null;
      }
      if (nextLine !== null) {
        if (this.lastCommentLine > 0 && nextLine >= this.lastCommentLine) {
          this.newline(Math.max((nextLine - this.lastCommentLine) | 0, 1));
          continue;
        }
      }
      this.newline(1);
    }
  }

  printSequence(this: Pinned<Printer>, nodes: Lasting<Node[]>, trailingCommentsLineOffset: i32): void {
    this.printJoin(nodes, GeneratorJoin.Sequence, trailingCommentsLineOffset);
  }

  printList(this: Pinned<Printer>, nodes: Lasting<Node[]>): void {
    this.printJoin(nodes, GeneratorJoin.List, 0);
  }

  printTrailingComments(this: Pinned<Printer>, node: Node, lineOffset: i32): void {
    this.printComments(Which.Inner, node, lineOffset);
    if (this.model.commentsOf(node, Which.Trailing).isEmpty()) {
      this.lastCommentLine = 0;
      return;
    }
    this.printComments(Which.Trailing, node, lineOffset);
  }

  maybePrintInnerComments(this: Pinned<Printer>): void {
    "use inline";
    const state = this.innerCommentsState;
    const x = state & 3;
    if (x === 0) {
      this.innerCommentsState = 5;
      return;
    }
    if (x === 1) this.printInnerComments((state & 4) !== 0);
  }

  printInnerComments(this: Pinned<Printer>, isIndented: boolean): void {
    const node = this.current;
    if (!(node !== null && !this.model.commentsOf(node, Which.Inner).isEmpty())) {
      this.innerCommentsState = 2;
      return;
    }
    const hasSpace = this.getLastChar(true) === 32;
    if (isIndented) this.indent = (this.indent + 2) >>> 0;
    const printed = this.printCommentsAs(1, Which.Inner, node, 0);
    if (printed === 2) this.innerCommentsState = 2;
    if (printed !== 0 && hasSpace) this.space();
    if (isIndented) this.indent = (this.indent - 2) >>> 0;
  }

  /** 0: no, 1: yes, 2: later. */
  shouldPrintComment(this: Pinned<Printer>, comment: u32): u8 {
    if (this.printedComments.room[comment]) return 0;
    const text = this.model.commentValue(comment);
    if (this.noLineTerminator && (containsJsLineBreak(text) || contains(text, letters("*/")))) return 2;
    this.printedComments.room[comment] = true;
    return 1;
  }

  printComment(this: Pinned<Printer>, id: u32, skipNewLines: SkipNewLines): void {
    const comment = this.model.comments.room[id];
    const noLineTerminator = this.noLineTerminator;
    const printsNewLines = comment.isBlock && skipNewLines !== SkipNewLines.All && !noLineTerminator;
    if (printsNewLines && this.hasContent() && (skipNewLines as SkipNewLines) !== SkipNewLines.Leading) this.newline(1);
    const lastChar = this.getLastChar(true);
    if (lastChar >= 0 && lastChar <= 255 && lastChar === ch("/")) this.queue(ch(" "));
    else if (!(lastChar >= 0 && lastChar <= 255 && (lastChar === ch("[") || lastChar === ch("{") || lastChar === ch("(")))) this.space();
    const sourceText = slice(this.model.file, comment.span);
    const current = this.current;
    const isBetweenStatements =
      current !== null &&
      (current.kind === NodeKind.Interpreter ||
        current.kind === NodeKind.Directive ||
        current.kind === NodeKind.Import ||
        current.kind === NodeKind.Empty);
    const x = comment.isBlock && containsJsLineBreak(sourceText);
    let adjusted: Pinned<Buf> | null;
    if (x) {
      let indentSize: u32 = this.getCurrentColumn();
      if (this.shouldIndent() > 0) indentSize = (indentSize + this.indent) >>> 0;
      adjusted = adjustMultilineComment(sourceText, comment.hasLoc ? comment.startColumn : 0, indentSize);
    } else if (!x && !comment.isBlock && noLineTerminator) {
      adjusted = concat(letters("/*"), this.model.commentValue(id), letters("*/"));
    } else {
      adjusted = null;
    }
    const value = adjusted !== null ? adjusted.bytes() : sourceText;
    this.hasChangedComment ||= !isBetweenStatements || !isSame(value, sourceText);
    this.maybeIndent();
    this.flush();
    const start = this.out.length >>> 0;
    this.bufferAppend(value);
    this.pieces.push(new Piece({ kind: PieceKindTag.Comment, value: id }, start, this.out.length >>> 0));
    if (!comment.isBlock && !noLineTerminator) this.newlineChar();
    if (printsNewLines && (skipNewLines as SkipNewLines) !== SkipNewLines.Trailing) this.newline(1);
  }

  printComments(this: Pinned<Printer>, which: Which, node: Node, lineOffset: i32): void {
    "use inline";
    const kind = which === Which.Leading ? 0 : 2;
    this.printCommentsAs(kind, which, node, lineOffset);
  }

  /** `_printComments`. `kind` is `COMMENT_TYPE`: 0 for leading, 1 for inner, 2 for trailing. */
  printCommentsAs(this: Pinned<Printer>, kind: u8, which: Which, node: Node, lineOffset: i32): u8 {
    const model = this.model;
    const comments = model.list(model.commentsOf(node, which));
    if (comments.length === 0) return 2;
    const nodeLines = model.lines(node);
    let hasLoc = nodeLines !== null;
    const nodeLines2 = nodeLines ?? Lines.default();
    let lastLine: i32 = 0;
    let leadingCommentNewline: i32 = 0;
    const noLineTerminator = this.noLineTerminator;
    const len = comments.length;
    for (let index = 0; index < comments.length; index++) {
      const id = comments[index];
      const comment = model.comments.room[id];
      const shouldPrint = this.shouldPrintComment(id);
      if (shouldPrint === 2) return bitOf(index !== 0);
      if (hasLoc && comment.hasLoc && shouldPrint === 1) {
        let offset: i32;
        switch (kind) {
          case 0:
            if (index > 0) {
              offset = (comment.startLine - lastLine) | 0;
              break;
            }
            if (this.hasContent() && (!comment.isBlock || comment.startLine !== comment.endLine)) leadingCommentNewline = 1;
            offset = leadingCommentNewline;
            break;
          case 1:
            offset = (comment.startLine - (index === 0 ? nodeLines2.start : lastLine)) | 0;
            break;
          default:
            offset = (comment.startLine - (index === 0 ? (nodeLines2.end - lineOffset) | 0 : lastLine)) | 0;
        }
        lastLine = comment.endLine;
        if (offset > 0 && !noLineTerminator) this.newline(offset);
        this.printComment(id, SkipNewLines.All);
        if (index + 1 === len && kind !== 2) {
          const count =
            kind === 0 ? Math.max((nodeLines2.start - lastLine) | 0, leadingCommentNewline) : Math.min((nodeLines2.end - lastLine) | 0, 1);
          if (count > 0 && !noLineTerminator) this.newline(count);
          lastLine = kind === 0 ? nodeLines2.start : nodeLines2.end;
        }
        continue;
      }
      hasLoc = false;
      if (shouldPrint !== 1) continue;
      let skip: SkipNewLines;
      if (len === 1) {
        const isSingleLine = comment.hasLoc ? comment.startLine === comment.endLine : !containsJsLineBreak(model.commentValue(id));
        const isStatement = node.kind === NodeKind.Import || node.kind === NodeKind.Empty || node.kind === NodeKind.NewLine;
        if (isSingleLine && !isStatement && kind !== 1) skip = SkipNewLines.All;
        else skip = SkipNewLines.Default;
      } else if (kind === 1) {
        if (index === 0) skip = SkipNewLines.Leading;
        else if (index === len - 1) skip = SkipNewLines.Trailing;
        else skip = SkipNewLines.Default;
      } else {
        skip = SkipNewLines.Default;
      }
      this.printComment(id, skip);
    }
    if (kind === 2 && hasLoc && lastLine !== 0) this.lastCommentLine = lastLine;
    return 2;
  }

  printNode(this: Pinned<Printer>, node: Node): void {
    const model = this.model;
    switch (node.kind) {
      case NodeKind.Interpreter: {
        const interpreter = model.interpreter;
        const span = interpreter !== null ? interpreter[0] : Span.default();
        this.token(slice(model.file, span));
        this.newlineChar();
        return;
      }
      case NodeKind.Directive: {
        const index = node.value;
        this.print({ kind: NodeKind.DirectiveLiteral, value: index }, false, 0);
        this.semicolon(false);
        return;
      }
      case NodeKind.DirectiveLiteral: {
        const index = node.value;
        this.token(slice(model.file, model.directives.room[index].literal));
        return;
      }
      case NodeKind.Import: {
        const index = node.value;
        this.importDeclaration(index);
        return;
      }
      case NodeKind.Specifier: {
        const index = node.value;
        this.importSpecifier(index);
        return;
      }
      case NodeKind.Imported: {
        const index = node.value;
        this.moduleExportName(model.specifiers.room[index].imported);
        return;
      }
      case NodeKind.Local: {
        const index = node.value;
        this.moduleExportName(model.specifiers.room[index].local);
        return;
      }
      case NodeKind.Source:
      case NodeKind.AttributeKey:
      case NodeKind.AttributeValue: {
        const text = slice(model.file, model.span(node) ?? Span.default());
        if (text.length > 0 && (text[0] === 34 || text[0] === 39)) {
          this.token(text);
          return;
        }
        this.word(text);
        return;
      }
      case NodeKind.Attribute: {
        const start = node.value;
        this.print({ kind: NodeKind.AttributeKey, value: start }, false, 0);
        this.tokenChar(ch(":"));
        this.space();
        this.print({ kind: NodeKind.AttributeValue, value: start }, false, 0);
        return;
      }
      case NodeKind.Empty:
        this.semicolon(true);
        return;
      case NodeKind.NewLine:
        this.print({ kind: NodeKind.NewLineLiteral }, false, 0);
        this.semicolon(false);
        this.isQueuedHidden = true;
        return;
      case NodeKind.NewLineLiteral:
        this.maybePrintInnerComments();
        this.flush();
        this.out.add(this.endOfLine);
        this.out.add(this.endOfLine);
        this.protectedLen = this.out.length;
        this.last = LAST_IS_TEXT;
        this.noLineTerminator = false;
        return;
    }
  }

  /** An `Identifier`, or a `StringLiteral`. */
  moduleExportName(this: Pinned<Printer>, name: Ident): void {
    if (name.isString()) {
      this.token(slice(this.model.file, name.span()));
      return;
    }
    this.word(name.bytes());
  }

  importSpecifier(this: Pinned<Printer>, index: u32): void {
    const specifier = pinned(this.model.specifiers.room[index].copy());
    switch (specifier.kind) {
      case SpecifierKind.Default:
        this.print({ kind: NodeKind.Local, value: index }, false, 0);
        return;
      case SpecifierKind.Namespace:
        this.tokenChar(ch("*"));
        this.space();
        this.word(letters("as"));
        this.space();
        this.print({ kind: NodeKind.Local, value: index }, false, 0);
        return;
      default:
        if (specifier.isType) {
          this.word(letters("type"));
          this.space();
        }
        this.print({ kind: NodeKind.Imported, value: index }, false, 0);
        // `imported.name` of a string is undefined.
        if (specifier.imported.isString() || !isSame(specifier.local.bytes(), specifier.imported.bytes())) {
          this.space();
          this.word(letters("as"));
          this.space();
          this.print({ kind: NodeKind.Local, value: index }, false, 0);
          return;
        }
        return;
    }
  }

  /** Same as `importDeclaration`, for when no import has a comment in it. */
  importDeclarationWithoutComments(this: Pinned<Printer>, index: u32): void {
    const model = this.model;
    const declaration = pinned(model.declarations.room[index].copy());
    this.flush();
    const out = this.out;
    out.addShort(0x2074726f706d69n, 7);
    if (declaration.isType) out.addShort(0x2065707974n, 5);
    else if (declaration.import_.isDeferred() && declaration.span !== null) out.addShort(0x207265666564n, 6);
    const specifiers = model.specifiersOf(declaration);
    let isInBraces: boolean = false;
    for (let at = 0; at < specifiers.length; at++) {
      const specifier = specifiers[at];
      const modelSpecifier = model.specifiers.room[specifier];
      if (at > 0) out.addShort(0x202cn, 2);
      switch (modelSpecifier.kind) {
        case SpecifierKind.Default:
          break;
        case SpecifierKind.Namespace:
          out.addShort(0x207361202an, 5);
          break;
        default: {
          const old = isInBraces;
          isInBraces = true;
          if (!old) out.addShort(0x207bn, 2);
          if (modelSpecifier.isType) out.addShort(0x2065707974n, 5);
          const isString = modelSpecifier.imported.isString();
          if (isString || !isSame(modelSpecifier.local.bytes(), modelSpecifier.imported.bytes())) {
            const all = isString ? slice(model.file, modelSpecifier.imported.span()) : modelSpecifier.imported.bytes();
            out.add(all);
            out.addShort(0x20736120n, 4);
          }
          break;
        }
      }
      out.add(modelSpecifier.local.bytes());
    }
    if (isInBraces) out.addShort(0x7d20n, 2);
    else if (declaration.isType && specifiers.length === 0) out.addShort(0x7d7bn, 2);
    if (specifiers.length !== 0 || declaration.isType) out.addShort(0x206d6f726620n, 6);
    out.add(slice(model.file, model.sourceSpan(declaration)));
    const attributes = declaration.import_.attributes();
    if (attributes !== null && declaration.hasAttributes) {
      const isLegacy = endsWithText(this.attributesKeyword, "-legacy");
      out.push(ch(" "));
      out.add(stripSuffix(this.attributesKeyword, "-legacy") ?? this.attributesKeyword);
      out.add(isLegacy ? letters(" ") : letters(" { "));
      let isFirst: boolean = true;
      for (const attribute of attributes.entries().each(Prop)) {
        const key = attributeKeySpan(model.file, attribute);
        const value = attribute.value();
        if (!(key !== null && value !== null)) continue;
        const old = isFirst;
        isFirst = false;
        if (!old) out.addShort(0x202cn, 2);
        out.add(slice(model.file, key));
        out.addShort(0x203an, 2);
        out.add(slice(model.file, value.span()));
      }
      if (!isLegacy) out.addShort(0x7d20n, 2);
    }
    this.last = LAST_IS_TEXT;
    this.semicolon(false);
  }

  importDeclaration(this: Pinned<Printer>, index: u32): void {
    const model = this.model;
    if (!model.hasCommentsInImports) {
      this.importDeclarationWithoutComments(index);
      return;
    }
    const declaration = pinned(model.declarations.room[index].copy());
    this.word(letters("import"));
    this.space();
    if (declaration.isType) {
      printerNoIndentInnerCommentsHere(this);
      this.word(letters("type"));
      this.space();
    } else if (declaration.import_.isDeferred() && declaration.span !== null) {
      printerNoIndentInnerCommentsHere(this);
      this.word(letters("defer"));
      this.space();
    }
    const specifiers = model.specifiersOf(declaration);
    const hasSpecifiers = specifiers.length !== 0;
    let count = 0;
    for (const specifier of specifiers) {
      if (model.specifiers.room[specifier].kind === SpecifierKind.Named) break;
      count++;
    }
    for (let at = 0; at < count; at++) {
      const specifier = specifiers[at];
      this.print({ kind: NodeKind.Specifier, value: specifier }, false, 0);
      if (at + 1 < specifiers.length) {
        this.tokenChar(ch(","));
        this.space();
      }
    }
    if (count < specifiers.length) {
      this.tokenChar(ch("{"));
      this.space();
      const nodes = pinned(new Vec<Node>());
      nodes.reserve(Math.max(specifiers.length - count, 0));
      for (let i = count; i < specifiers.length; i++) nodes.push({ kind: NodeKind.Specifier, value: specifiers[i] });
      this.printList(nodes.all());
      this.space();
      this.tokenChar(ch("}"));
    } else if (declaration.isType && !hasSpecifiers) {
      this.tokenChar(ch("{"));
      this.tokenChar(ch("}"));
    }
    if (hasSpecifiers || declaration.isType) {
      this.space();
      this.word(letters("from"));
      this.space();
    }
    const source: Node = { kind: NodeKind.Source, value: model.sourceSpan(declaration).start };
    const declarationAttributes = declaration.import_.attributes();
    const attributes = declarationAttributes !== null && declaration.hasAttributes ? declarationAttributes : null;
    if (attributes !== null) {
      this.print(source, true, 0);
      this.space();
      // `_printAttributes`
      this.word(stripSuffix(this.attributesKeyword, "-legacy") ?? this.attributesKeyword);
      this.space();
      const nodes = pinned(new Vec<Node>());
      for (const entry of attributes.entries().each(Prop)) {
        if (attributeKeySpan(model.file, entry) === null) continue;
        nodes.push({ kind: NodeKind.Attribute, value: entry.span().start });
      }
      if (endsWithText(this.attributesKeyword, "-legacy")) {
        this.printList(nodes.all());
      } else {
        this.token(letters("{"));
        this.space();
        this.printList(nodes.all());
        this.space();
        this.token(letters("}"));
      }
    } else {
      this.print(source, false, 0);
    }
    this.semicolon(false);
  }
}

function printerNoIndentInnerCommentsHere(self: Pinned<Printer>): void {
  "use alone";
  "use among threads";
  self.innerCommentsState &= 251;
}

/**
 * `adjustMultilineComment`: strips up to `offset` whitespace characters from the start of every line of `comment` but
 * the first, and puts `indentSize` spaces there.
 */
function adjustMultilineComment(comment: Bytes, offset: u32, indentSize: u32): Buf {
  const out = pinned(new Buf(comment.length));
  let rest = comment;
  for (;;) {
    const at = indexOfCharUsize(rest, 10);
    if (at === null) break;
    out.add(cut(rest, 0, at + 1));
    out.resize(out.length + indentSize, ch(" "));
    rest = cut(rest, at + 1);
    // `\n\s{1,offset}`, which can also match line breaks.
    for (let i = 0; i < offset; i++) {
      const len = jsWhitespaceLen(rest);
      if (len === 0) break;
      rest = cut(rest, len);
    }
  }
  out.add(rest);
  return out.moved();
}
