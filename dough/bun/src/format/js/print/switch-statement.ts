"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Line, emptyLine, group, hardLineBreak, inBlockIndent, indent, softBlockIndent, space } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, stmtAsAstNodes } from "../ast-nodes.ts";
import { caseFmt } from "../format.ts";
import { writeMatchStatement } from "./flow.ts";
import { FormatStatements, isNextLineEmpty } from "./program.ts";
import {
  commentsStayBetweenHeadAndBody,
  danglingComments,
  formatDanglingCommentsFmt,
  formatDanglingCommentsWithBlockIndent,
} from "../trivia.ts";
import { FormatNodeWithoutTrailingComments } from "../utils/index.ts";
import { writeCommentsBeforeToken, writeSpaceBeforeBody } from "../utils/statement-body.ts";
import { commentsOfExpression } from "../utils/typecast.ts";
import type { Expr } from "../../../lint/ast/expr.ts";
import type { List } from "../../../lint/ast/index.ts";
import { Case, Stmt, StmtKindTag } from "../../../lint/ast/stmt.ts";

export function writeSwitchStatement(statement: Stmt, discriminant: Expr, cases: List<Case>, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  if (f.file().isFlow && writeMatchStatement(statement, discriminant, cases, f)) return;
  write(f, "switch", space(), "(", group(softBlockIndent(discriminant)), ")", space(), "{");
  if (cases.isEmpty(Case)) {
    const node: AstNodes = { kind: AstNodesKind.SwitchStatement, value: statement };
    if (f.comments().ofNode(node).dangling.isEmpty()) hardLineBreak().fmt(f);
    else formatDanglingCommentsFmt(formatDanglingCommentsWithBlockIndent(danglingComments(node)), f);
    write(f, "}");
    return;
  }
  const formatCases = (f2: Pinned<IrFormatterFormatter>): void => {
    let previous: Case | null = null;
    for (const case_ of cases.each(Case)) {
      if (previous !== null) {
        if (isNextLineEmpty(f2.sourceText(), previous.span().end)) emptyLine().fmt(f2);
        else hardLineBreak().fmt(f2);
      }
      caseFmt(case_, f2);
      previous = case_ as Case | null;
    }
  };
  inBlockIndent(f, formatCases);
  write(f, "}");
}

/** `case a: ..`, `default: ..` */
export function writeSwitchCase(case_: Case, f: Pinned<IrFormatterFormatter>): void {
  const consequent = case_.body();
  const all = pinned(new Vec<Stmt>());
  for (const it of consequent.each(Stmt)) {
    if (it.kind().kind === StmtKindTag.Empty) continue;
    all.push(it);
  }
  let statements = all.all();
  const left = statements;
  if (left.length > 0) statements = subarray(left, 1);
  const firstStatement = left.length > 0 ? left[0] : null;
  let onlyBlock: Stmt | null;
  if (firstStatement !== null) {
    let kind = firstStatement.kind().kind === StmtKindTag.Block;
    if (kind) {
      const left = statements;
      if (left.length > 0) statements = subarray(left, 1);
      kind = left.length === 0;
    }
    onlyBlock = kind ? firstStatement : null;
  } else {
    onlyBlock = null;
  }
  // If a block is the only statement, its `{` goes on the `case`'s line.
  if (onlyBlock !== null) {
    if (!f.isQuiet() && commentsStayBetweenHeadAndBody(f)) {
      writeSwitchCaseWithCommentsInPlace(case_, onlyBlock, f);
      return;
    }
  }
  const test = case_.test();
  if (test !== null) write(f, "case", space(), test, ":");
  else write(f, "default:");
  // `default: // comment`
  const node: AstNodes = { kind: AstNodesKind.SwitchCase, value: case_ };
  if (!f.isQuiet() && !f.comments().ofNode(node).dangling.isEmpty()) write(f, space(), danglingComments(node));
  if (firstStatement === null) return;
  if (onlyBlock !== null) {
    write(f, space(), new FormatStatements(consequent));
    return;
  }
  indent<[Line, FormatStatements]>([hardLineBreak(), new FormatStatements(consequent)]).fmt(f);
}

/**
 * See [`commentsStayBetweenHeadAndBody`]: a `case` whose only statement is `block`. The comments before the `:` and
 * before the `{` keep their lines.
 *
 * ```js
 * case a: // comment
 * {
 * }
 * case b
 * // comment
 * : {
 * }
 * ```
 */
function writeSwitchCaseWithCommentsInPlace(case_: Case, block: Stmt, f: Pinned<IrFormatterFormatter>): void {
  let followsLineComment: boolean = false;
  const test = case_.test();
  if (test !== null) {
    write(f, "case", space(), new FormatNodeWithoutTrailingComments<Expr>(test));
    followsLineComment = writeCommentsBeforeToken(commentsOfExpression(test, f).trailing, f);
    write(f, ":");
  } else {
    write(f, "default:");
  }
  if (followsLineComment) hardLineBreak().fmt(f);
  else writeSpaceBeforeBody(stmtAsAstNodes(block), f);
  new FormatStatements(case_.body()).fmt(f);
}
