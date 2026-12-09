"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText, startsWith, startsWithText } from "../../rust/bytes.ts";
import { wrappingSub } from "../../rust/core.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { letters, subarray } from "dough";
import { count, immutableLastIndexOfChar, indexOfAny } from "../bun-core/string/immutable.ts";
import { jsWhitespaceLen, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../bun-core/string/immutable/whitespace.ts";
import { wtf8LenUtf16, wtf8OffsetOfUtf16Index } from "../bun-core/string/immutable/wtf8-text.ts";
import { formatWith, formatWithCursor as formatCursorFormatWithCursor } from "./cursor.ts";
import { FormatErrorKind, ThrownFormatError } from "./index.ts";
import { hardLineBreak } from "./ir/builders.ts";
import { TagKind } from "./ir/element.ts";
import { FormatElementKind, type IrFormatterFormatter } from "./ir/formatter.ts";
import type { Scratch } from "./ir/run.ts";
import {
  type AstNodes,
  AstNodesKind,
  ExpressionStatementKind,
  astNodesAncestors,
  astNodesRaw,
  astNodesSpan,
  equalsAstNodes,
  nodeAsAstNodes,
  typeParametersOf,
} from "./js/ast-nodes.ts";
import { formatFile } from "./js/index.ts";
import { isNotJsSourceElement } from "./js/print/flow.ts";
import { endsBeforeSemicolon } from "./js/print/program.ts";
import { FormatOptions, LineEnding, lineEndingAsBytes, lineEndingResolve } from "./options.ts";
import { BOM } from "./text.ts";
import { withoutSemicolon } from "../lint/ast/comments.ts";
import { type Class, FnBodyKind, Modifier, TypeParam } from "../lint/ast/decl.ts";
import type { Expr } from "../lint/ast/expr.ts";
import { body, hasBom } from "../lint/ast/index.ts";
import { nodeFile, nodeSpan } from "../lint/ast/node.ts";
import { Stmt, StmtKindTag } from "../lint/ast/stmt.ts";
import { type Node, NodeKind, nodeForEachChild } from "../lint/ast/walk.ts";
import type { File } from "../lint/runner.ts";
import { Span } from "../lint/span.ts";
import { FnKind } from "../sema/hir.ts";

/**
 * Appends `file`'s text to `out`, with the part selected by `options.rangeStart` and
 * `options.rangeEnd` formatted. If neither is set, the whole file is formatted.
 *
 * `parse` is called at most once, with a slice of the text. It must parse the slice the way `file`
 * was parsed, as a file with the same name, and pass the result to its second argument.
 *
 * Returns the new position, within the appended text, of the cursor at `options.cursorOffset` in
 * `file`'s text. It's in UTF-16 code units like the option. Returns `null` if there's no cursor.
 */
export function formatWithCursor(
  file: File,
  options: Pinned<FormatOptions>,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
  parse: (a: Bytes, b: (a: File) => void) => void,
): u32 | null {
  const text = file.hir.text;
  if (options.isMdxEsSyntax) {
    let found: boolean = true;
    for (const statement of body(file).each(Stmt)) {
      if (!statement.isExported()) {
        const kind = statement.kind();
        if (!(kind.kind === StmtKindTag.Import || kind.kind === StmtKindTag.ExportNamed || kind.kind === StmtKindTag.ExportDefault)) {
          found = false;
          break;
        }
      }
    }
    if (!found) throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxError });
  }
  const first = startsWith(text, BOM) ? BOM.length : 0;
  const x = Offsets.new(text, first, options);
  const { start, end } = x;
  const cursor = x.cursor;
  if (start >= end && text.length > first) {
    out.add(text);
    return options.cursorOffset;
  }
  if (start <= first && end >= text.length) return formatCursorFormatWithCursor(file, options, scratch, out);
  if (file.hasParseErrors) throw new ThrownFormatError({ kind: FormatErrorKind.SyntaxError });
  const range = calculateRange(file, start >>> 0, end >>> 0) ?? Span.empty(first);
  const { start: start2, end: end2 } = range;
  if (!(start2 <= text.length && start2 <= end2 && end2 <= text.length && end2 <= text.length)) {
    throw new ThrownFormatError({ kind: FormatErrorKind.InvalidDocument });
  }
  const before = cut(text, 0, start2);
  const slice = cut(text, start2, end2);
  const after = cut(text, end2);
  const formatted = pinned(new Buf());
  // The cursor's offset in `formatted`, if it's inside the range.
  let cursorInFormatted: usize | null = null;
  if (trimJsWhitespaceStart(slice).length !== 0) {
    const alignment = alignmentSize(first <= before.length ? cut(before, first) : NOTHING, options.indentWidth);
    const cursorInSlice: usize | null = cursor !== null && start2 < cursor && cursor <= end2 ? cursor - start2 : null;
    const base = pinned(options.clone());
    const cursorOffset = cursorInSlice !== null ? wtf8LenUtf16(cursorInSlice <= slice.length ? cut(slice, 0, cursorInSlice) : slice) : null;
    const sliceOptions = pinned(
      new FormatOptions(
        base.indentStyle,
        base.indentWidth,
        LineEnding.Lf,
        base.lineWidth,
        base.quoteStyle,
        base.jsxQuoteStyle,
        base.quoteProperties,
        base.trailingCommas,
        base.semicolons,
        base.arrowParentheses,
        base.bracketSpacing,
        base.bracketSameLine,
        base.attributePosition,
        base.expand,
        base.experimentalOperatorPosition,
        base.experimentalTernaries,
        base.embeddedLanguageFormatting,
        base.proseWrap,
        base.htmlWhitespaceSensitivity,
        base.vueIndentScriptAndStyle,
        base.svelte,
        base.filepath,
        base.parser,
        /* rangeStart */ null,
        /* rangeEnd */ null,
        cursorOffset,
        base.insertPragma,
        base.requirePragma,
        base.checkIgnorePragma,
        base.isInMarkdown,
        base.isMdxJsx,
        base.isMdxEsSyntax,
        base.embeddedHtml,
        base.htmlTemplateDepth,
        base.isInHtmlFile,
        base.formatJavascript,
        base.parseJavascript,
        base.parseParts,
        base.inHtml,
        base.flavor,
        base.sortPackageJson,
        base.sortImports,
        base.jsdoc,
        base.tailwind,
        base.toml,
        base.debugComments,
        base.isReduced,
      ),
    );
    let result: u32 | null | ThrownFormatError = new ThrownFormatError({ kind: FormatErrorKind.SyntaxError });
    parse(slice, sliceFile => {
      let result2: u32 | null | ThrownFormatError;
      try {
        result2 = formatWith(sliceFile, sliceOptions, scratch, formatted, alignment > 0, (file, f) => {
          writeAligned(file, alignment, f);
        });
      } catch (e) {
        if (!(e instanceof ThrownFormatError)) throw e;
        result2 = e;
      }
      result = result2;
    });
    const index = result;
    if (index instanceof ThrownFormatError) throw index;
    cursorInFormatted = index !== null ? offsetOfUtf16Index(formatted.bytes(), index) : null;
    formatted.truncate(trimJsWhitespaceEnd(formatted.bytes()).length);
  }
  // Assemble everything with `\n`, and convert the line endings at the end.
  const whole = pinned(new Buf(text.length + formatted.length));
  let cursorInWhole: usize | null = null;
  writeWithLineEnding(before, letters("\n"), whole);
  if (cursor !== null && cursor <= start2)
    cursorInWhole = whole.length - normalizedLen(cursor <= before.length ? cut(before, cursor) : NOTHING);
  if (cursorInFormatted !== null) cursorInWhole = whole.length + cursorInFormatted;
  whole.add(formatted.bytes());
  if (cursor !== null && cursor > end2)
    cursorInWhole = whole.length + normalizedLen(end2 <= cursor && cursor <= text.length ? cut(text, end2, cursor) : NOTHING);
  writeWithLineEnding(after, letters("\n"), whole);
  const lineEnding = lineEndingAsBytes(lineEndingResolve(options.lineEnding, cut(text, first)));
  const outStart = out.length;
  const cursorInWhole2 = cursorInWhole !== null ? Math.min(cursorInWhole, whole.length) : null;
  const at = cursorInWhole2 ?? 0;
  const upToCursor = cut(whole.room, 0, at);
  const rest = cut(whole.room, at, whole.length);
  writeWithLineEnding(upToCursor, lineEnding, out);
  const cursorInOut = cursorInWhole2 !== null ? wtf8LenUtf16(cut(out.room, outStart, out.length)) : null;
  writeWithLineEnding(rest, lineEnding, out);
  return cursorInOut;
}

/** Length of `text` once every `\r\n` is replaced with `\n`. */
export function normalizedLen(text: Bytes): usize {
  "use inline";
  return text.length - count(text, letters("\r\n"));
}

/** `rangeStart`, `rangeEnd` and `cursorOffset`, converted from UTF-16 code units to byte offsets. */
export class Offsets implements Value {
  constructor(
    readonly start: usize,
    readonly end: usize,
    readonly cursor: usize | null,
  ) {}

  /**
   * Prettier's `normalizeInputAndOptions`. `first` is the offset just past `text`'s byte order
   * mark.
   */
  static new(text: Bytes, first: usize, options: Pinned<FormatOptions>): Offsets {
    // Once `\r\n` becomes `\n`, an offset between the two bytes lands after the line break.
    const f = (index: u32 | null): usize | null => {
      // An offset inside the byte order mark or past the end of the text counts as unset.
      if (index === null) return null;
      const at = offsetOfUtf16Index(text, index);
      let x: usize | null;
      if (at !== null) {
        const from = wrappingSub(at, 1);
        const to = at + 1;
        x = from <= to && to <= text.length && isText(cut(text, from, to), "\r\n") ? at + 1 : at;
      } else {
        x = null;
      }
      return x !== null && x >= first ? x : null;
    };
    const start = f(options.rangeStart) ?? first;
    const f2 = (index: u32 | null): usize | null => {
      if (index === null) return null;
      const at = offsetOfUtf16Index(text, index);
      let x: usize | null;
      if (at !== null) {
        const from = wrappingSub(at, 1);
        const to = at + 1;
        x = from <= to && to <= text.length && isText(cut(text, from, to), "\r\n") ? at + 1 : at;
      } else {
        x = null;
      }
      return x !== null && x >= first ? x : null;
    };
    const end = f2(options.rangeEnd) ?? text.length;
    const f3 = (index: u32 | null): usize | null => {
      if (index === null) return null;
      const at = offsetOfUtf16Index(text, index);
      let x: usize | null;
      if (at !== null) {
        const from = wrappingSub(at, 1);
        const to = at + 1;
        x = from <= to && to <= text.length && isText(cut(text, from, to), "\r\n") ? at + 1 : at;
      } else {
        x = null;
      }
      return x !== null && x >= first ? x : null;
    };
    return new Offsets(start, end, f3(options.cursorOffset));
  }
}

/** Returns `null` if `index` is past the end of `text`. */
function offsetOfUtf16Index(text: Bytes, index: u32): usize | null {
  "use inline";
  return index <= wtf8LenUtf16(text) ? wtf8OffsetOfUtf16Index(text, index) : null;
}

/** Prettier's `getAlignmentSize` for the leading whitespace of `before`'s last line. */
export function alignmentSize(before: Bytes, tabWidth: u32): usize {
  const lineBreak = 10 as u8;
  const lastIndex = immutableLastIndexOfChar(before, lineBreak);
  const x = lastIndex !== null ? lastIndex + 1 : 0;
  const lineBreak2 = 13 as u8;
  const indexOfChar = immutableLastIndexOfChar(before, lineBreak2);
  const lineStart = Math.max(x, indexOfChar !== null ? indexOfChar + 1 : 0);
  const rest = cut(before, lineStart);
  const tabWidth2 = Math.max(tabWidth, 1);
  let rest2 = rest;
  let size: usize = 0;
  for (;;) {
    const len = jsWhitespaceLen(rest2);
    if (len === 0) return size;
    size = rest2[0] === 9 ? size + tabWidth2 - (size % tabWidth2) : size + 1;
    rest2 = cut(rest2, len);
  }
}

/** Appends `text` with each `\r\n`, `\r` and `\n` replaced by `lineEnding`. */
export function writeWithLineEnding(text: Bytes, lineEnding: Bytes, out: Pinned<Buf>): void {
  for (;;) {
    const at = indexOfAny(text, letters("\r\n"));
    if (at === null) break;
    out.add(cut(text, 0, at));
    out.add(lineEnding);
    const len = startsWithText(cut(text, at), "\r\n") ? 2 : 1;
    text = cut(text, at + len);
  }
  out.add(text);
}

/**
 * Writes `file`'s document with every line indented by `alignment` extra columns. Prettier's
 * `addAlignmentToDoc`.
 */
function writeAligned(file: File, alignment: usize, f: Pinned<IrFormatterFormatter>): void {
  const tabWidth = Math.max(f.options().indentWidth, 1);
  const levels = Math.trunc(alignment / tabWidth);
  const spaces = alignment % tabWidth;
  if (spaces > 0) f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartAlign, value: spaces } });
  for (let i = 0; i < levels; i++) f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndent } });
  // This line break makes the indentation apply to the first line too. It's trimmed from the
  // result.
  if (alignment > 0) hardLineBreak().fmt(f);
  formatFile(file, f);
  for (let i = 0; i < levels; i++) f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndent } });
  if (spaces > 0) f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndAlign } });
}

const enum Edge {
  Start,
  End,
}

/**
 * True if a node at `span` is a candidate for `offset`. A range doesn't start in a node that
 * ends at its start, and doesn't end in a node that starts at its end.
 */
function edgeIsIn(self: Edge, offset: u32, span: Span): boolean {
  "use inline";
  if (self === Edge.Start) return span.start <= offset && offset < span.end;
  return span.start < offset && offset <= span.end;
}

/** Prettier's `locStart`, which includes leading decorators. */
function locStart(node: AstNodes): u32 {
  let class_: Class | null;
  switch (node.kind) {
    case AstNodesKind.Program: {
      const file = node.value;
      // Babel's `Program` starts at the start of the text, typescript-estree's at the first
      // token.
      const first = hasBom(file) ? BOM.length : 0;
      const isJs = file.isJs;
      const statement = body(file).first(Stmt);
      if (isJs) return first;
      if (!isJs && statement !== null) return locStart(nodeAsAstNodes({ kind: NodeKind.Stmt, value: statement }));
      return astNodesSpan(node).end;
    }
    case AstNodesKind.Class:
      class_ = node.value;
      break;
    case AstNodesKind.ExportNamedDeclaration: {
      const statement = node.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Class) class_ = kind.value;
      else class_ = null;
      break;
    }
    case AstNodesKind.ExportDefaultDeclaration: {
      const statement = node.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Class) class_ = kind.value;
      else class_ = null;
      break;
    }
    default:
      class_ = null;
  }
  const start = astNodesSpan(node).start;
  if (class_ !== null) {
    const iterator = class_.modifiers().iter();
    let expr: Expr | null = null;
    for (const modifier of class_.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      expr = decorator;
      break;
    }
    if (expr !== null) return Math.min(start, astNodesSpan({ kind: AstNodesKind.Decorator, value: expr }).start);
  }
  return start;
}

function fullSpan(node: AstNodes): Span {
  "use inline";
  return Span.new(locStart(node), astNodesSpan(node).end);
}

/** Prettier's `locEnd`, where a statement ends before its `;`. */
function locEnd(node: AstNodes): u32 {
  const span = astNodesSpan(node);
  let endsBeforeSemicolon2: boolean;
  switch (node.kind) {
    case AstNodesKind.ExportNamedDeclaration:
    case AstNodesKind.ExportDefaultDeclaration:
    case AstNodesKind.ExportAllDeclaration:
      endsBeforeSemicolon2 = true;
      break;
    case AstNodesKind.ExpressionStatement:
      if (node.value.kind === ExpressionStatementKind.Stmt) {
        const statement = node.value.value;
        endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
        break;
      }
      endsBeforeSemicolon2 = false;
      break;
    case AstNodesKind.Directive: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.ImportDeclaration: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.ReturnStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.ThrowStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.DoWhileStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.BreakStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.ContinueStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.DebuggerStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.VariableDeclaration: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.IfStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.ForStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.ForInStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.ForOfStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.WhileStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.WithStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    case AstNodesKind.LabeledStatement: {
      const statement = node.value;
      endsBeforeSemicolon2 = endsBeforeSemicolon(statement);
      break;
    }
    default:
      endsBeforeSemicolon2 = false;
  }
  if (endsBeforeSemicolon2) return withoutSemicolon(nodeFile(astNodesRaw(node)), span).end;
  return span.end;
}

/**
 * Prettier's `isJsSourceElement`. True if the node's ESTree type is `Directive` or
 * `TSExportAssignment`, starts with `TSDeclare`, or ends with `Statement` or `Declaration`.
 */
function isSourceElement(node: AstNodes): boolean {
  if (isNotJsSourceElement(node)) return false;
  switch (node.kind) {
    case AstNodesKind.Directive:
    case AstNodesKind.BlockStatement:
    case AstNodesKind.EmptyStatement:
    case AstNodesKind.DebuggerStatement:
    case AstNodesKind.VariableDeclaration:
    case AstNodesKind.ReturnStatement:
    case AstNodesKind.IfStatement:
    case AstNodesKind.ForStatement:
    case AstNodesKind.ForInStatement:
    case AstNodesKind.ForOfStatement:
    case AstNodesKind.WhileStatement:
    case AstNodesKind.DoWhileStatement:
    case AstNodesKind.WithStatement:
    case AstNodesKind.SwitchStatement:
    case AstNodesKind.TryStatement:
    case AstNodesKind.ThrowStatement:
    case AstNodesKind.BreakStatement:
    case AstNodesKind.ContinueStatement:
    case AstNodesKind.LabeledStatement:
    case AstNodesKind.ImportDeclaration:
    case AstNodesKind.ExportAllDeclaration:
    case AstNodesKind.ExportNamedDeclaration:
    case AstNodesKind.ExportDefaultDeclaration:
    case AstNodesKind.TSInterfaceDeclaration:
    case AstNodesKind.TSTypeAliasDeclaration:
    case AstNodesKind.TSEnumDeclaration:
    case AstNodesKind.TSModuleDeclaration:
    case AstNodesKind.TSGlobalDeclaration:
    case AstNodesKind.TSImportEqualsDeclaration:
    case AstNodesKind.TSExportAssignment:
    case AstNodesKind.TSNamespaceExportDeclaration:
    case AstNodesKind.TSCallSignatureDeclaration:
    case AstNodesKind.TSConstructSignatureDeclaration:
    case AstNodesKind.TSTypeParameterDeclaration:
      return true;
    case AstNodesKind.ExpressionStatement:
      if (node.value.kind === ExpressionStatementKind.Stmt) return true;
      break;
    case AstNodesKind.Function: {
      const func = node.value;
      if (func.owner().kind === NodeKind.Stmt) return true;
      return false;
    }
    case AstNodesKind.Class: {
      const class_ = node.value;
      if (class_.owner().kind === NodeKind.Stmt) return true;
      return false;
    }
    case AstNodesKind.FunctionBody: {
      const func = node.value;
      // A function body's `BlockStatement`.
      return func.body().kind === FnBodyKind.Block && func.kind() !== FnKind.StaticBlock;
    }
  }
  return false;
}

/** True if the node exists in ESTree and Prettier attaches comments to it. */
function isInEstree(node: AstNodes): boolean {
  switch (node.kind) {
    case AstNodesKind.Program:
    case AstNodesKind.FormalParameters:
    case AstNodesKind.ChainExpression:
      return false;
    case AstNodesKind.ExpressionStatement:
      if (node.value.kind === ExpressionStatementKind.ArrowBody) return false;
      break;
    case AstNodesKind.FunctionBody: {
      const func = node.value;
      if (func.body().kind === FnBodyKind.Block) return true;
      return false;
    }
  }
  return true;
}

/** The declaration inside `statement`, if `statement` is `export` followed by a declaration. */
function exportedDeclaration(statement: Stmt): AstNodes | null {
  if (!statement.isExported()) return null;
  switch (statement.kind().kind) {
    case StmtKindTag.Var:
      return { kind: AstNodesKind.VariableDeclaration, value: statement };
    case StmtKindTag.Interface:
      return { kind: AstNodesKind.TSInterfaceDeclaration, value: statement };
    case StmtKindTag.TypeAlias:
      return { kind: AstNodesKind.TSTypeAliasDeclaration, value: statement };
    case StmtKindTag.Enum:
      return { kind: AstNodesKind.TSEnumDeclaration, value: statement };
    case StmtKindTag.Module:
      return { kind: AstNodesKind.TSModuleDeclaration, value: statement };
    case StmtKindTag.ImportEquals:
      return { kind: AstNodesKind.TSImportEqualsDeclaration, value: statement };
    default:
      return null;
  }
}

/**
 * Prettier's `findNodeAtOffset`. Returns the innermost statement or declaration that contains
 * `offset`, followed by its ancestors from the inside out, excluding the file.
 */
function findNodeAtOffset(file: File, offset: u32, edge: Edge): Pinned<Vec<AstNodes>> | null {
  // Siblings don't overlap, so there's only one path down.
  let innermost: Node = { kind: NodeKind.File, value: file };
  for (;;) {
    let next: Node | null = null as Node | null;
    nodeForEachChild(innermost, child => {
      const span = nodeSpan(child);
      const estree = fullSpan(nodeAsAstNodes(child));
      if (next === null && edgeIsIn(edge, offset, Span.new(Math.min(span.start, estree.start), Math.max(span.end, estree.end)))) {
        next = child;
        return;
      }
    });
    const child = next;
    if (child !== null) innermost = child;
    else break;
  }
  // ESTree nodes that don't have a separate node in this AST.
  const node = innermost;
  const inner: AstNodes | null =
    node.kind === NodeKind.Func
      ? { kind: AstNodesKind.FunctionBody, value: node.value }
      : node.kind === NodeKind.Stmt
        ? exportedDeclaration(node.value)
        : null;
  const parametersOf = typeParametersOf(innermost);
  const list = parametersOf !== null && !parametersOf.isEmpty(TypeParam) ? parametersOf : null;
  const typeParameters: AstNodes | null = list !== null ? { kind: AstNodesKind.TSTypeParameterDeclaration, value: innermost } : null;
  const all: Lasting<AstNodes[]> = typeParameters !== null ? [typeParameters] : [];
  const astNodess: Lasting<AstNodes[]> = inner !== null ? [inner] : [];
  const iterator = pinned(astNodesAncestors(nodeAsAstNodes(innermost)));
  const vec = pinned(new Vec<AstNodes>());
  vec.add(all);
  vec.add(astNodess);
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) vec.push(next);
  let left = vec.all();
  let first: AstNodes | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const node = left2[0];
    if (!(isInEstree(node) && edgeIsIn(edge, offset, fullSpan(node)))) continue;
    if (isSourceElement(node)) {
      first = node;
      break;
    }
  }
  if (first === null) return null;
  const vec2 = pinned(new Vec<AstNodes>(320));
  for (const item of [first] as const) vec2.push(item);
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const node = left2[0];
    if (!(isInEstree(node) && edgeIsIn(edge, offset, fullSpan(node)))) continue;
    vec2.push(node);
  }
  return vec2;
}

/**
 * Prettier's `findSiblingAncestors`. Widens each node to an ancestor as long as it stays within
 * the other's side of the range.
 */
function findSiblingAncestors(file: AstNodes, startPath: Lasting<AstNodes[]>, endPath: Lasting<AstNodes[]>): [AstNodes, AstNodes] | null {
  if (startPath.length === 0) return null;
  let startNode = startPath[0];
  const startAncestors = subarray(startPath, 1);
  if (endPath.length === 0) return null;
  let endNode = endPath[0];
  const endAncestors = subarray(endPath, 1);
  if (equalsAstNodes(startNode, endNode)) return [startNode, endNode];
  // Prettier's `dropRootParents` only drops the file if other ancestors remain.
  const startAncestors2: Lasting<AstNodes[]> = startAncestors.length === 0 ? [file] : startAncestors;
  const endAncestors2: Lasting<AstNodes[]> = endAncestors.length === 0 ? [file] : endAncestors;
  const start = locStart(startNode);
  let sum: AstNodes | null = null;
  for (const item of endAncestors2) {
    if (!(locStart(item) >= start)) break;
    sum = item;
  }
  if (sum !== null) endNode = sum;
  const end = locEnd(endNode);
  for (const ancestor of startAncestors2) {
    if (!(locEnd(ancestor) <= end)) break;
    startNode = ancestor;
    if (equalsAstNodes(startNode, endNode)) break;
  }
  return [startNode, endNode];
}

/** Prettier's `calculateRange`. Returns the span to format so that `start..end` is covered. */
function calculateRange(file: File, start: u32, end: u32): Span | null {
  const text = file.hir.text;
  // Trim whitespace from both ends of the range.
  if (!(start <= end && end <= text.length)) return null;
  const selected = cut(text, start, end);
  const trimmed = trimJsWhitespaceStart(selected);
  const isAllWhiteSpace = trimmed.length === 0;
  if (!isAllWhiteSpace) {
    start = (start + ((selected.length - trimmed.length) >>> 0)) >>> 0;
    end = (start + (trimJsWhitespaceEnd(trimmed).length >>> 0)) >>> 0;
  }
  const startPath = findNodeAtOffset(file, start, Edge.Start);
  if (startPath === null) return null;
  let endPath: Pinned<Vec<AstNodes>>;
  if (isAllWhiteSpace) {
    endPath = startPath.clone();
  } else {
    const nodeAtOffset = findNodeAtOffset(file, end, Edge.End);
    if (nodeAtOffset === null) return null;
    endPath = nodeAtOffset;
  }
  const root: AstNodes = { kind: AstNodesKind.Program, value: file };
  const siblingAncestors = findSiblingAncestors(root, startPath.all(), endPath.all());
  if (siblingAncestors === null) return null;
  const [startNode, endNode] = siblingAncestors;
  return Span.new(Math.min(locStart(startNode), locStart(endNode)), Math.max(astNodesSpan(startNode).end, astNodesSpan(endNode).end));
}
