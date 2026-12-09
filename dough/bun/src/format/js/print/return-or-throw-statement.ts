"use on demand";
"use among threads";
import { Ref } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type BlockIndent, type IfGroupBreaks, blockIndent, group, ifGroupBreaks, softBlockIndent, space } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { AstNodesKind, exprAsChainElement, exprAstParent, stmtAsAstNodes } from "../ast-nodes.ts";
import { CommentList } from "../comments.ts";
import { exprFmt } from "../format.ts";
import { expressionNeedsParentheses } from "../parentheses/expression.ts";
import { isPrintedAsMemberChain } from "./call-like-expression/index.ts";
import { OptionalSemicolon } from "./semicolon.ts";
import { DanglingIndentMode, type FormatDanglingComments, FormatDanglingCommentsKind, asTrailingComments } from "../trivia.ts";
import { headOfMemberChain } from "../utils/member-chain/index.ts";
import {
  commentsOfOutermostNode,
  hasLeadingOwnLineComment,
  isCastTarget,
  isCastTargetThatHidesItsKind,
  isChainExpressionWithoutComments,
} from "../utils/typecast.ts";
import { flavorIsOxfmt } from "../../options.ts";
import { Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import type { Stmt } from "../../../lint/ast/stmt.ts";
import type { Span } from "../../../lint/span.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";

export function writeReturnStatement(statement: Stmt, argument: Expr | null, f: Pinned<IrFormatterFormatter>): void {
  writeReturnOrThrow("return", statement, argument, f);
}

export function writeThrowStatement(statement: Stmt, argument: Expr, f: Pinned<IrFormatterFormatter>): void {
  writeReturnOrThrow("throw", statement, argument, f);
}

function writeReturnOrThrow(keyword: string, statement: Stmt, argument: Expr | null, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  write(f, keyword);
  if (argument !== null) write(f, space(), new FormatAdjacentArgument(argument));
  new OptionalSemicolon().fmt(f);
  const comments = commentsThatCountForTheWidth(statement, f);
  if (!comments.isEmpty()) {
    const dangling: FormatDanglingComments = {
      isFormatDanglingComments: true,
      kind: FormatDanglingCommentsKind.Comments,
      comments,
      indent: DanglingIndentMode.None,
    };
    // `throw a // comment⏎;/* comment */`: the second comment starts a new line because it follows a line comment.
    const trailing = f.comments().ofNode(stmtAsAstNodes(statement)).trailing;
    const others = trailing.slice(comments.len(), trailing.len());
    write(f, space(), dangling as FormatDanglingComments, asTrailingComments(others));
  }
}

/**
 * `return a // comment⏎;`: the `;` is on a later line, so the comment is inside the statement. oxfmt prints it after
 * the `;` as ordinary text, which has to fit on the line. Prettier prints it like any other trailing comment of the
 * statement.
 */
function commentsThatCountForTheWidth(statement: Stmt, f: Pinned<IrFormatterFormatter>): CommentList {
  if (!flavorIsOxfmt(f.options().flavor) || f.isQuiet()) return CommentList.empty();
  const comments = f.comments().ofNode(stmtAsAstNodes(statement)).trailing;
  const iterator = pinned(comments.iter());
  let count = 0;
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    if (!(comment.span().end <= statement.span().end && !comment.hasNewlineBefore())) break;
    count++;
  }
  return comments.slice(0, count);
}

/**
 * The argument of `return` or `throw`, which has to start on the keyword's line. If it breaks or starts with a
 * comment, it's wrapped in parentheses. Prettier's `printArgumentNode`.
 */
class FormatAdjacentArgument implements Value {
  constructor(readonly value: Expr) {}

  fmt(f: Pinned<IrFormatterFormatter>): void {
    const argument = this.value;
    const kind = argument.kind();
    const isBinaryish = kind.kind === ExprKindTag.Binary && kind.op !== BinOp.Comma;
    // Prettier sees a `ParenthesizedExpression`, whatever is inside.
    // `return (/** @type {T} */ (a, b));`: oxfmt looks inside the type cast's parentheses, and wraps the whole
    // thing in a sequence's parentheses.
    if (!f.isQuiet() && hasArgumentLeadingComments(argument, f)) {
      write(f, "(", blockIndent(argument), ")");
      return;
    }
    if (isCastTargetThatHidesItsKind(argument, f)) {
      exprFmt(argument, f);
      return;
    }
    let holds = isBinaryish;
    if (!holds) {
      holds = f.options().experimentalTernaries;
      if (holds) {
        const kind = argument.kind();
        holds = kind.kind === ExprKindTag.Cond && (kind.yes.kind().kind === ExprKindTag.Cond || kind.no.kind().kind === ExprKindTag.Cond);
      }
    }
    if (holds) {
      group<[IfGroupBreaks<string>, BlockIndent<Expr>, IfGroupBreaks<string>]>([
        ifGroupBreaks("("),
        softBlockIndent(argument),
        ifGroupBreaks(")"),
      ]).fmt(f);
      return;
    }
    if (argument.binaryOp() === BinOp.Comma && isCastTarget(argument, f)) {
      group<[string, BlockIndent<Expr>, string]>(["(", softBlockIndent(argument), ")"]).fmt(f);
      return;
    }
    exprFmt(argument, f);
  }
}

/**
 * Prettier's `hasNakedLeftSide`, plus `a<T>`. Prettier doesn't check for it and turns `return (// comment⏎a)<T>;` into
 * `return // comment⏎a<T>;`.
 */
function hasNakedLeftSide(e: Expr): boolean {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Assign:
    case ExprKindTag.Binary:
    case ExprKindTag.Cond:
    case ExprKindTag.Call:
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.NonNull:
    case ExprKindTag.Satisfies:
    case ExprKindTag.Instantiation:
      return true;
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
      return !e.isAngleBracketAssertion();
    case ExprKindTag.Unary: {
      const op = kind.op;
      if (op === UnOp.PostInc || op === UnOp.PostDec) return true;
      return false;
    }
    default:
      return false;
  }
}

/**
 * Prettier's `getLeftSide`. It takes the first of a few properties that the node has, so it also descends into the
 * operand of `!a`, `await a` and `<T>a`, the callee of `new A()` and the first `${}` of a template.
 */
function leftSide(e: Expr): Expr | null {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Comma) {
        const list = pinned(e.sequence());
        return list.length > 0 ? list.room[0] : null;
      }
      return kind.left;
    case ExprKindTag.Template:
      return kind.value.getExprs().first(Expr);
    case ExprKindTag.Assign:
      return kind.target;
    case ExprKindTag.Cond:
      return kind.test;
    case ExprKindTag.Call:
      return kind.value.callee();
    case ExprKindTag.New:
      return kind.value.callee();
    case ExprKindTag.TaggedTemplate:
      return kind.value.callee();
    case ExprKindTag.Dot:
      return kind.obj;
    case ExprKindTag.Index:
      return kind.obj;
    case ExprKindTag.Unary:
      return kind.operand;
    case ExprKindTag.Await:
      return kind.value;
    case ExprKindTag.Spread:
      return kind.value;
    case ExprKindTag.Yield:
      return kind.value;
    case ExprKindTag.NonNull:
      return kind.value;
    case ExprKindTag.As:
      return kind.expr;
    case ExprKindTag.AsConst:
      return kind.value;
    case ExprKindTag.Satisfies:
      return kind.expr;
    case ExprKindTag.Instantiation:
      return kind.expr;
    default:
      return null;
  }
}

/**
 * `return !(// comment⏎a) && b;`: Prettier finds the comment because its `getLeftSide` descends into the operand of
 * `!`, and wraps the argument in parentheses. oxfmt stops at `!a`.
 */
function leftEdgeDescendsIntoOperands(f: Pinned<IrFormatterFormatter>): boolean {
  "use inline";
  return !flavorIsOxfmt(f.options().flavor);
}

/**
 * `return a⏎// comment⏎.b;`: in Prettier the comment leads `a.b`. In oxfmt it leads the name `b`, but still counts.
 * Not after `yield`, where only oxfmt runs this check.
 */
function ownLineCommentBeforePropertyCounts(argument: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor) && exprAstParent(argument).kind !== AstNodesKind.YieldExpression;
}

/** See `ownLineCommentBeforePropertyCounts`. */
function hasOwnLineCommentBeforeProperty(e: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.Dot) return false;
  const name = kind.name;
  const comments = f.comments().ofName(name.span().start).leading;
  const iterator = pinned(comments.iter());
  let found: boolean = false;
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    if (comment.hasNewlineBefore() && (comment.hasNewlineAfter() || comment.isMultilineBlock())) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Prettier's `returnArgumentHasLeadingComment`: true if a leading comment of `argument` ends its line or spans several
 * lines, or a leading comment of anything down its left edge ends its line. Also true if
 * `hasCommentRightAfterKeyword` is.
 */
export function hasArgumentLeadingComments(argument: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  return hasCommentOnLeftEdge(argument, true, f);
}

/**
 * True if a comment would put a line break between the keyword and `argument`. That ends a `return` or a `yield` early
 * and is a syntax error after `throw`. In `return (/* two⏎lines * / a).b;` Prettier misses the comment and drops the
 * parentheses.
 */
export function hasCommentRightAfterKeyword(argument: Expr, f: Pinned<IrFormatterFormatter>): boolean {
  return hasCommentOnLeftEdge(argument, false, f);
}

/**
 * If `matchesPrettier` is set, a comment that ends its line counts even if it isn't printed right after the keyword,
 * like the one in `return a⏎// comment⏎.b();`.
 */
function hasCommentOnLeftEdge(argument: Expr, matchesPrettier: boolean, f: Pinned<IrFormatterFormatter>): boolean {
  const isCast = isCastTarget(argument, f);
  if (argument.tag() === ExprTag.Jsx && !isCast) {
    if (hasLeadingOwnLineComment(argument, f)) return true;
  } else {
    const comments = commentsOfOutermostNode(argument, f).leading;
    const iterator = pinned(comments.iter());
    let found: boolean = false;
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.hasNewlineAfter() || comment.isMultilineBlock()) {
        found = true;
        break;
      }
    }
    if (found) return true;
  }
  if (isCast || !hasNakedLeftSide(argument)) return false;
  const looksAtProperties = matchesPrettier && ownLineCommentBeforePropertyCounts(argument, f);
  // The member access or the call in a `ChainExpression`.
  if (isChainExpressionWithoutComments(argument, f) || looksAtProperties) {
    const comments = f.comments().ofNode(exprAsChainElement(argument)).leading;
    const iterator = pinned(comments.iter());
    let found: boolean = false;
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
      if (comment.hasNewlineAfter() || comment.isMultilineBlock()) {
        found = true;
        break;
      }
    }
    if (found || (looksAtProperties && hasOwnLineCommentBeforeProperty(argument, f))) return true;
  }
  // A sequence or an assignment is printed in parentheses.
  const kind = argument.kind();
  let isRightAfterKeyword = !(kind.kind === ExprKindTag.Assign || (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma));
  // The head of the member chain being walked. It's printed first. Every `.b`, `[b]`, `!` and `()` applied to it is
  // printed after it, along with its comments.
  let chainHead: Expr | null = null;
  let current = argument;
  for (;;) {
    const left = leftSide(current);
    if (left === null) break;
    if (!(hasNakedLeftSide(current) || (matchesPrettier && leftEdgeDescendsIntoOperands(f)))) break;
    const more = hasNakedLeftSide(current);
    isRightAfterKeyword &&= more;
    if (!isRightAfterKeyword && !matchesPrettier) return false;
    if (isRightAfterKeyword && chainHead === null) {
      const kind = current.kind();
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        if (isPrintedAsMemberChain(current, call, f)) chainHead = headOfMemberChain(current, f);
      }
    }
    if (chainHead !== null && chainHead.eq2(left)) chainHead = null as Expr | null;
    const isPrintedFirst = isRightAfterKeyword && chainHead === null;
    const isCast = isCastTarget(left, f);
    // Each `ParenthesizedExpression` around it is a separate step.
    let hasCommentBeforeParentheses = f.comments().hasTypeCastComments();
    if (hasCommentBeforeParentheses) {
      const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(left.parens());
      let found: boolean = false;
      for (;;) {
        const left = ref.value;
        if (left.length === 0) break;
        ref.value = subarray(left, 1);
        const item = left[0];
        const comments = f.comments().ofCastParens(item.start).leading;
        const iterator = pinned(comments.iter());
        let holds: boolean = false;
        for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
          if ((comment.hasNewlineAfter() && (matchesPrettier || isPrintedFirst)) || (comment.isMultilineBlock() && isPrintedFirst)) {
            holds = true;
            break;
          }
        }
        if (holds) {
          found = true;
          break;
        }
      }
      hasCommentBeforeParentheses = found;
    }
    let holds = hasCommentBeforeParentheses;
    if (!holds) {
      if (left.tag() === ExprTag.Jsx) {
        holds = hasLeadingOwnLineComment(left, f);
      } else {
        const comments = f.comments().ofNode(exprAsChainElement(left)).leading;
        const isRightAfterKeyword = isPrintedFirst && !isCast;
        const iterator = pinned(comments.iter());
        let found: boolean = false;
        for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
          if (
            (comment.hasNewlineAfter() && (matchesPrettier || isRightAfterKeyword)) ||
            (comment.isMultilineBlock() && isRightAfterKeyword)
          ) {
            found = true;
            break;
          }
        }
        holds = found || (looksAtProperties && hasOwnLineCommentBeforeProperty(left, f));
      }
    }
    if (holds) return true;
    isRightAfterKeyword = isRightAfterKeyword && !isCast && !expressionNeedsParentheses(left, f);
    current = left;
  }
  return false;
}
