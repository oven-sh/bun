"use on demand";
"use among threads";
import { trimAscii, trimAsciiEnd } from "../../../../rust/buf.ts";
import { type Bytes, cut, endsWithText, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexOf, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { buildersText, emptyLine, hardLineBreak } from "../../ir/builders.ts";
import { textWidthSingle } from "../../ir/element.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { nodeAsAstNodes, stmtAsAstNodes } from "../ast-nodes.ts";
import { stmtFmt } from "../format.ts";
import { OptionalSemicolon } from "./semicolon.ts";
import { expressionStatementNeedsSemicolon, followsTypeCastComment } from "./statements.ts";
import { ImportRun } from "../sort-imports/oxfmt/run.ts";
import { sourceTextByteAt, sourceTextLinesAfter, sourceTextTextFor } from "../source-text.ts";
import { asLeadingComments, commentBeforeSemicolonKeepsItsLine, danglingComments, leadingComments } from "../trivia.ts";
import { FormatLiteralStringToken, StringLiteralParentKind } from "../utils/string.ts";
import { flavorIsOxfmt, semicolonsIsAsNeeded } from "../../options.ts";
import { isNextLineEmpty as formatTextIsNextLineEmpty } from "../../text.ts";
import { type CommentsComment, withoutSemicolon } from "../../../lint/ast/comments.ts";
import { type List, body } from "../../../lint/ast/index.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../../lint/ast/stmt.ts";
import { NodeKind } from "../../../lint/ast/walk.ts";
import type { File } from "../../../lint/runner.ts";

export function writeProgram(file: File, f: Pinned<IrFormatterFormatter>): void {
  const source = file.hir.text;
  // Prettier strips the BOM before formatting, so it has no width.
  if (startsWithText(source, "\xef\xbb\xbf")) f.writeText(cut(source, 0, 3), textWidthSingle(0));
  writeHashbang(false, f);
  // The program only owns comments if there's no statement to attach them to.
  const program = nodeAsAstNodes({ kind: NodeKind.File, value: file });
  write(f, leadingComments(program), new FormatStatements(body(file)), danglingComments(program));
  // In a file with only directives and comments, oxfmt's empty line after the last directive is printed after the
  // comments.
  const last = body(file).last(Stmt);
  if (last !== null) {
    if (isDirectiveBeforeEmptyLine(last, f)) {
      const from = last.span().end;
      if (from <= source.length && holdsFor(cut(source, from), tail => trimAscii(tail).length !== 0)) {
        emptyLine().fmt(f);
        return;
      }
    }
  }
  hardLineBreak().fmt(f);
}

/** `#!/usr/bin/env bun`. `isLast` means nothing is printed after it, not even a line break. */
export function writeHashbang(isLast: boolean, f: Pinned<IrFormatterFormatter>): void {
  const source = f.sourceText();
  const start = startsWithText(source, "\xef\xbb\xbf") ? 3 : 0;
  if (!(start <= source.length && startsWithText(cut(source, start), "#!"))) return;
  const rest = cut(source, start);
  const len = indexOfAny(rest, letters("\n\r")) ?? rest.length;
  // U+2028 and U+2029 also end the line.
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of [letters("\xe2\x80\xa8"), letters("\xe2\x80\xa9")] as const) {
    const index = indexOf(cut(rest, 0, len), item);
    if (index === null) continue;
    if (top === null || orderOf(index, top) < 0) {
      best = index;
      top = index;
    }
  }
  const len2 = best ?? len;
  buildersText(trimAsciiEnd(cut(rest, 0, len2))).fmt(f);
  if (isLast) return;
  if (sourceTextLinesAfter(f.sourceText(), (start + len2) >>> 0) > 1) {
    emptyLine().fmt(f);
    return;
  }
  hardLineBreak().fmt(f);
}

/** Prettier's `isNextLineEmpty` */
export function isNextLineEmpty(source: Bytes, position: u32): boolean {
  return formatTextIsNextLineEmpty(source, position);
}

/** True if Prettier's `locEnd` of `statement` is before its final `;`. */
export function endsBeforeSemicolon(statement: Stmt): boolean {
  let statement2 = statement;
  for (;;) {
    const kind = statement2.kind();
    switch (kind.kind) {
      case StmtKindTag.If: {
        const yes = kind.yes;
        const no = kind.no;
        statement2 = no ?? yes;
        break;
      }
      case StmtKindTag.For:
        statement2 = kind.body;
        break;
      case StmtKindTag.ForIn:
        statement2 = kind.body;
        break;
      case StmtKindTag.ForOf:
        statement2 = kind.body;
        break;
      case StmtKindTag.While:
        statement2 = kind.body;
        break;
      case StmtKindTag.With:
        statement2 = kind.body;
        break;
      case StmtKindTag.Labeled:
        statement2 = kind.body;
        break;
      case StmtKindTag.Expr:
      case StmtKindTag.Import:
      case StmtKindTag.ExportNamed:
      case StmtKindTag.ExportStar:
      case StmtKindTag.ExportDefault:
      case StmtKindTag.Return:
      case StmtKindTag.Throw:
      case StmtKindTag.DoWhile:
      case StmtKindTag.Break:
      case StmtKindTag.Continue:
      case StmtKindTag.Debugger:
      case StmtKindTag.Var:
        return true;
      default:
        return false;
    }
  }
}

/** True if there's an empty line after `statement`. */
function isNextLineEmptyAfter(statement: Stmt, f: Pinned<IrFormatterFormatter>): boolean {
  const source = f.sourceText();
  const span = statement.span();
  if (isNextLineEmpty(source, span.end)) return true;
  // `a // comment\n\n;`
  // An `ExportNamedDeclaration` around a declaration.
  const text = sourceTextTextFor(source, span);
  return (
    text.length >= 2 &&
    (text[text.length - 2] === 10 ||
      text[text.length - 2] === 13 ||
      text[text.length - 2] === ch(" ") ||
      text[text.length - 2] === 9 ||
      text[text.length - 2] === ch("/") ||
      text[text.length - 2] === 168 ||
      text[text.length - 2] === 169) &&
    text[text.length - 1] === ch(";") &&
    (endsBeforeSemicolon(statement) || statement.isExported() || emptyLineBeforeSemicolonIsAfterAnyStatement(f)) &&
    isNextLineEmpty(source, withoutSemicolon(f.file(), span).end)
  );
}

/** `type A = 1⏎⏎;(b)`: the `;` belongs to the type alias. oxfmt keeps the empty line anyway. */
function emptyLineBeforeSemicolonIsAfterAnyStatement(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * Prettier's `printStatementSequence`: the statements of a file, block or function body, each on its own line. Keeps
 * an empty line after a statement and drops empty statements.
 */
export class FormatStatements implements Value {
  constructor(readonly value: List<Stmt>) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    let previous: Stmt | null = null;
    const imports = pinned(ImportRun.new(f));
    for (const statement of this.value.each(Stmt)) {
      if (statement.tag() === StmtTag.Empty) continue;
      const previousStatement = previous;
      previous = statement as Stmt | null;
      if (previousStatement !== null) {
        imports.beforeSeparator(statement, true, f);
        const comment = ownLineCommentBeforeSemicolon(previousStatement, f);
        const isNextLineEmpty =
          comment !== null
            ? f.linesBefore(comment.span()) > 1
            : !followsSemicolonAndSpaces(statement, f) && isNextLineEmptyAfter(previousStatement, f);
        if (isNextLineEmpty) emptyLine().fmt(f);
        else hardLineBreak().fmt(f);
      }
      imports.beforeStatement(statement, f);
      writeSemicolonBeforeTypeCastComment(statement, f);
      stmtFmt(statement, f);
    }
    imports.finish(f);
    if (previous !== null && isDirectiveBeforeEmptyLine(previous, f)) {
      if (previous.parent().kind === NodeKind.Func) emptyLine().fmt(f);
    }
  }
}

/**
 * `a ⏎ /* comment * /; ⏎⏎ b`: see `commentBeforeSemicolonKeepsItsLine`. The comment is printed on its own line
 * after `a;`, so an empty line between the two is kept only if there's one before the comment. A comment on `a`'s line
 * can come first: `a // comment ⏎ // comment ⏎; ⏎⏎ b`
 */
function ownLineCommentBeforeSemicolon(statement: Stmt, f: Pinned<IrFormatterFormatter>): CommentsComment | null {
  if (f.isQuiet() || !commentBeforeSemicolonKeepsItsLine(f)) return null;
  const end = statement.span().end;
  if (end < 1) return null;
  const semicolon = end - 1;
  if (sourceTextByteAt(f.sourceText(), semicolon) !== ch(";")) return null;
  const iterator = pinned(f.comments().commentsDirectlyBefore(semicolon).iter());
  let found: CommentsComment | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.hasNewlineBefore()) {
      found = next;
      break;
    }
  }
  return found;
}

/**
 * `a()⏎⏎; [b].c()`: oxfmt looks for an empty line before a statement, and skips over a `;` only if it's right before
 * the statement.
 */
function followsSemicolonAndSpaces(statement: Stmt, f: Pinned<IrFormatterFormatter>): boolean {
  if (!(flavorIsOxfmt(f.options().flavor) && !f.comments().hasCommentBefore(statement.span().start))) return false;
  const all = f.file().hir.text;
  const to = statement.span().start;
  if (to <= all.length) {
    const before = cut(all, 0, to);
    const code = trimAsciiEnd(before);
    return code.length < before.length && endsWithText(code, ";") && indexOfAny(cut(before, code.length), letters("\r\n")) === null;
  }
  return false;
}

/**
 * `function a() { "use strict";⏎⏎}`: oxfmt keeps the empty line after the last directive no matter what follows, even
 * nothing.
 */
function isDirectiveBeforeEmptyLine(last: Stmt, f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return flavorIsOxfmt(f.options().flavor) && last.directive() !== null && isNextLineEmptyAfter(last, f);
}

/**
 * Prettier's `shouldExpressionStatementPrintOwnComments`: without semicolons, a statement's leading `;` goes before a
 * type cast comment, which has to stay next to its `(`.
 */
function writeSemicolonBeforeTypeCastComment(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  if (!f.isQuiet() && semicolonsIsAsNeeded(f.options().semicolons)) writeSemicolonBeforeTypeCastCommentOf(statement, f);
}

function writeSemicolonBeforeTypeCastCommentOf(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use cold";
  const kind = statement.kind();
  if (kind.kind !== StmtKindTag.Expr) return;
  const expression = kind.value;
  const node = stmtAsAstNodes(statement);
  const splitLast = f.comments().ofNode(node).leading.splitLast();
  if (splitLast !== null) {
    const rest = splitLast[1];
    if (
      followsTypeCastComment(statement.span().start, f) &&
      (!f.comments().isIgnored(node) || semicolonGoesBeforeIgnoredStatementCastComment(f)) &&
      expressionStatementNeedsSemicolon(statement, expression, f)
    ) {
      write(f, asLeadingComments(rest), ";");
    }
  }
}

/**
 * `// prettier-ignore ⏎ /** @type {T} * / (a).b()` without semicolons: Prettier prints the `;` right before the copied
 * text, between the comment and its `(`. oxfmt keeps the two together: `;/** @type {T} * / (a).b()`
 */
function semicolonGoesBeforeIgnoredStatementCastComment(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `"use strict";` */
export function writeDirective(statement: Stmt, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  const kind = statement.kind();
  if (kind.kind !== StmtKindTag.Expr) return;
  const expression = kind.value;
  write(f, FormatLiteralStringToken.new(expression.text(), false, StringLiteralParentKind.Directive), new OptionalSemicolon());
}
