"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { inSoftBlockIndent, space } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, stmtAsAstNodes } from "../ast-nodes.ts";
import { CommentList } from "../comments.ts";
import { FormatTypeAnnotation, formatNode, stmtFmt } from "../format.ts";
import { commentsStayBetweenHeadAndBody } from "../trivia.ts";
import { FormatNodeWithoutTrailingComments, FormatNodeWithoutTrailingComments2 } from "../utils/index.ts";
import { writeCommentsBeforeKeyword, writeSpaceBeforeBody } from "../utils/statement-body.ts";
import type { Stmt, VarDecl } from "../../../lint/ast/stmt.ts";

/**
 * Prints `part`, which is followed by `catch` or `finally`, and the space before that keyword.
 *
 * See [`commentsStayBetweenHeadAndBody`]: oxfmt keeps the comments between the two on their lines. They're
 * `node`'s trailing comments, which `part` prints, plus `commentsBeforeKeyword`.
 */
function writePartBeforeKeyword(
  part: Stmt,
  node: AstNodes,
  commentsBeforeKeyword: (a: Pinned<IrFormatterFormatter>) => CommentList,
  f: Pinned<IrFormatterFormatter>,
): void {
  if (f.isQuiet() || !commentsStayBetweenHeadAndBody(f)) {
    write(f, part, space());
    return;
  }
  new FormatNodeWithoutTrailingComments<Stmt>(part).fmt(f);
  const trailing = f.comments().ofNode(node).trailing;
  if (writeCommentsBeforeKeyword(trailing, commentsBeforeKeyword(f), f)) space().fmt(f);
}

/**
 * Prints `part`, which is followed by `catch` or `finally`, and the space before that keyword.
 *
 * See [`commentsStayBetweenHeadAndBody`]: oxfmt keeps the comments between the two on their lines. They're
 * `node`'s trailing comments, which `part` prints, plus `commentsBeforeKeyword`.
 */
function writePartBeforeKeyword_FormatCatchClauseFn(
  part: FormatCatchClause,
  node: AstNodes,
  commentsBeforeKeyword: (a: Pinned<IrFormatterFormatter>) => CommentList,
  f: Pinned<IrFormatterFormatter>,
): void {
  if (f.isQuiet() || !commentsStayBetweenHeadAndBody(f)) {
    write(f, part, space());
    return;
  }
  new FormatNodeWithoutTrailingComments2<FormatCatchClause>(part).fmt(f);
  const trailing = f.comments().ofNode(node).trailing;
  if (writeCommentsBeforeKeyword(trailing, commentsBeforeKeyword(f), f)) space().fmt(f);
}

export function writeTryStatement(
  statement: Stmt,
  block: Stmt,
  param: VarDecl | null,
  handler: Stmt | null,
  finalizer: Stmt | null,
  f: Pinned<IrFormatterFormatter>,
): void {
  "use noinline";
  write(f, "try");
  writeSpaceBeforeBody(stmtAsAstNodes(block), f);
  // oxfmt prints an ignored clause's comments like any other leading comments: `} // prettier-ignore⏎catch ( e ) {}`
  const beforeCatch = (f2: Pinned<IrFormatterFormatter>): CommentList => {
    const owned = f2.comments().ofNode({ kind: AstNodesKind.CatchClause, value: statement });
    if (owned.isIgnored) return CommentList.empty();
    return owned.leading;
  };
  const beforeFinally = (f2: Pinned<IrFormatterFormatter>): CommentList =>
    f2.comments().ofNode({ kind: AstNodesKind.TryStatement, value: statement }).dangling;
  if (handler !== null) writePartBeforeKeyword(block, stmtAsAstNodes(block), beforeCatch, f);
  else writePartBeforeKeyword(block, stmtAsAstNodes(block), beforeFinally, f);
  if (handler !== null) {
    const catchClause = new FormatCatchClause(statement, param, handler);
    if (finalizer !== null) writePartBeforeKeyword_FormatCatchClauseFn(catchClause, catchClause.node(), beforeFinally, f);
    else catchClause.fmt(f);
  }
  if (finalizer !== null) {
    write(f, "finally");
    writeSpaceBeforeBody(stmtAsAstNodes(finalizer), f);
    stmtFmt(finalizer, f);
  }
}

/** `catch (e) {}` */
class FormatCatchClause implements Value {
  constructor(
    /** The `try` statement. */
    readonly statement: Stmt,
    readonly param: VarDecl | null,
    readonly body: Stmt,
  ) {}

  node(): AstNodes {
    return { kind: AstNodesKind.CatchClause, value: this.statement };
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    formatNode(this.node(), f, f2 => {
      writeCatchClause(this.param, this.body, f2);
    });
  }
}

function writeCatchClause(param: VarDecl | null, body: Stmt, f: Pinned<IrFormatterFormatter>): void {
  write(f, "catch");
  if (param !== null) {
    const node: AstNodes = { kind: AstNodesKind.CatchParameter, value: param };
    const parameter = (f2: Pinned<IrFormatterFormatter>): void => {
      formatNode(node, f2, f3 => {
        const pat = param.pat();
        const ty = param.ty();
        write(f3, pat, ty !== null ? new FormatTypeAnnotation(ty) : null);
      });
    };
    if (!f.isQuiet() && hasCommentWithLineBreak(node, f)) {
      write(f, space(), "(");
      inSoftBlockIndent(f, parameter);
      write(f, ")");
    } else {
      write(f, space(), "(");
      parameter(f);
      write(f, ")");
    }
  }
  writeSpaceBeforeBody(stmtAsAstNodes(body), f);
  stmtFmt(body, f);
}

/** True if a comment on the catch parameter `node` is a line comment or has a line break between it and the parameter. */
function hasCommentWithLineBreak(node: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  const owned = f.comments().ofNode(node);
  const leading = pinned(owned.leading.iter());
  const trailing = pinned(owned.trailing.iter());
  let found: boolean = false;
  for (let comment = leading.next(); comment !== null; comment = leading.next()) {
    if (comment.isLine() || comment.hasNewlineAfter()) {
      found = true;
      break;
    }
  }
  if (found) return true;
  let holds: boolean = false;
  for (let comment = trailing.next(); comment !== null; comment = trailing.next()) {
    if (comment.isLine() || comment.hasNewlineBefore()) {
      holds = true;
      break;
    }
  }
  return holds;
}
