"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, cut, isSame } from "../../../../rust/bytes.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { containsChar, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { optionsStr } from "../../options.ts";
import { getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { isSameExpression, isSameInnerExpression, isSameMemberExpression } from "../../oxlint/same-expression.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { staticStringValue } from "../unicorn.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { type BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefers ternary expressions over simple `if`/`else` statements. */
export class PreferTernary implements Value {
  constructor(readonly onlySingleLine: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-ternary", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.If]);
  }

  static new(options: Lasting<Json[]>): PreferTernary {
    "use inline";
    return new PreferTernary(optionsStr(options, 0) === "only-single-line");
  }

  start(given: File): Pinned<Vec<u32>> | null | undefined {
    return null;
  }

  onStmt(ifStatement: Stmt, cx: Pinned<Cx<PreferTernary, Pinned<Vec<u32>> | null>>): void {
    const ifStatementIf = ifStatement.asIf();
    if (!(ifStatementIf !== null && ifStatementIf[2] !== null)) return;
    const test = ifStatementIf[0];
    const yes = ifStatementIf[1];
    const no = ifStatementIf[2];
    const consequent = getNodeBodyStatement(yes);
    const alternate = getNodeBodyStatement(no);
    if (!isMergeable(consequent, alternate) || isTernaryExpression(test) || isElseIfBranch(ifStatement)) return;
    let onlySingleLine = !this.onlySingleLine;
    if (!onlySingleLine) {
      const span = consequent.kind === BodyNodeKind.Expression ? consequent.value.span() : consequent.value.span();
      const len = span.len();
      let holds: boolean;
      if (len <= 0x100) {
        holds = !containsChar(slice(cx.base.file, span), 10);
      } else {
        cx.state ??= lineFeeds(cx.base.file.hir.text);
        const lineFeeds2 = cx.state;
        const at = partitionPoint(lineFeeds2.room, 0, lineFeeds2.length, it => it < span.start);
        holds = at >= lineFeeds2.length || lineFeeds2.room[at] >= span.end;
      }
      onlySingleLine = holds;
      if (onlySingleLine) {
        const span = alternate.kind === BodyNodeKind.Expression ? alternate.value.span() : alternate.value.span();
        if (span.len() <= 0x100) {
          onlySingleLine = !containsChar(slice(cx.base.file, span), 10);
        } else {
          cx.state ??= lineFeeds(cx.base.file.hir.text);
          const lineFeeds2 = cx.state;
          const at = partitionPoint(lineFeeds2.room, 0, lineFeeds2.length, it => it < span.start);
          onlySingleLine = at >= lineFeeds2.length || lineFeeds2.room[at] >= span.end;
        }
      }
      if (onlySingleLine) {
        const span = getInnerExpression(test).span();
        if (span.len() <= 0x100) {
          // A long span isn't scanned, because an `if` can be in a function that another `if`
          // returns, which would make this quadratic.
          onlySingleLine = !containsChar(slice(cx.base.file, span), 10);
        } else {
          cx.state ??= lineFeeds(cx.base.file.hir.text);
          const lineFeeds2 = cx.state;
          const at = partitionPoint(lineFeeds2.room, 0, lineFeeds2.length, it => it < span.start);
          onlySingleLine = at >= lineFeeds2.length || lineFeeds2.room[at] >= span.end;
        }
      }
    }
    if (onlySingleLine) cx.report(ifStatement, PREFER_TERNARY).drop();
  }
}

const PREFER_TERNARY: Message = Message.new("", "Prefer ternary expressions over simple `if-else` statements.");

function lineFeeds(text: Bytes): Vec<u32> {
  const all = pinned(new Vec<u32>());
  let at: usize = 0;
  while (at <= text.length) {
    const rest = cut(text, at);
    const index = indexOfCharUsize(rest, 10);
    if (index === null) break;
    all.push((at + index) >>> 0);
    at += index + 1;
  }
  return all.moved();
}

const enum BodyNodeKind {
  Statement,
  /** An expression statement's expression, without `as T` and the like. */
  Expression,
}
type BodyNode =
  { readonly kind: BodyNodeKind.Statement; readonly value: Stmt } | { readonly kind: BodyNodeKind.Expression; readonly value: Expr };

/** A branch's body: the only non-empty statement in its braces. */
function getNodeBodyStatement(statement: Stmt): BodyNode {
  let statement2 = statement;
  for (;;) {
    const expression = statement2.asExpr();
    if (expression !== null) return { kind: BodyNodeKind.Expression, value: getInnerExpression(expression) };
    const body = statement2.asBlock();
    if (body === null) return { kind: BodyNodeKind.Statement, value: statement2 };
    const left = pinned(body.iter());
    let single: Stmt | null = null;
    for (let next = left.next(Stmt); next !== null; next = left.next(Stmt)) {
      if (next.tag() === StmtTag.Empty) continue;
      single = next;
      break;
    }
    let stmt: Stmt | null = null;
    for (let next = left.next(Stmt); next !== null; next = left.next(Stmt)) {
      if (next.tag() === StmtTag.Empty) continue;
      stmt = next;
      break;
    }
    if (single !== null && stmt === null) statement2 = single;
    else return { kind: BodyNodeKind.Statement, value: statement2 };
  }
}

function isElseIfBranch(ifStatement: Stmt): boolean {
  const parent = ifStatement.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.If && kind.no !== null && kind.no.eq(ifStatement)) return true;
  }
  return false;
}

function isTernaryExpression(expression: Expr): boolean {
  return getInnerExpression(expression).tag() === ExprTag.Cond;
}

/**
 * True if both return, throw, yield, await or assign to the same target, and neither value is a
 * ternary expression.
 */
function isMergeable(consequent: BodyNode, alternate: BodyNode): boolean {
  if (consequent.kind === BodyNodeKind.Statement && alternate.kind === BodyNodeKind.Statement) {
    const consequent2 = consequent.value;
    const alternate2 = alternate.value;
    const kind = consequent2.kind();
    const kind2 = alternate2.kind();
    if (kind.kind === StmtKindTag.Return && kind2.kind === StmtKindTag.Return) {
      const consequent = kind.value;
      const alternate = kind2.value;
      return !(consequent !== null && isTernaryExpression(consequent)) && !(alternate !== null && isTernaryExpression(alternate));
    }
    if (kind.kind === StmtKindTag.Throw && kind2.kind === StmtKindTag.Throw) {
      const consequent = kind.value;
      const alternate = kind2.value;
      return !isTernaryExpression(consequent) && !isTernaryExpression(alternate);
    }
    return false;
  }
  if (consequent.kind === BodyNodeKind.Expression && alternate.kind === BodyNodeKind.Expression) {
    const consequent2 = consequent.value;
    const alternate2 = alternate.value;
    const kind = consequent2.kind();
    const kind2 = alternate2.kind();
    if (kind.kind === ExprKindTag.Yield && kind2.kind === ExprKindTag.Yield) {
      const expression = kind.value;
      const star = kind.star;
      const otherValue = kind2.value;
      const otherStar = kind2.star;
      return (
        star === otherStar &&
        !(expression !== null && isTernaryExpression(expression)) &&
        !(otherValue !== null && isTernaryExpression(otherValue))
      );
    }
    if (kind.kind === ExprKindTag.Await && kind2.kind === ExprKindTag.Await) {
      const consequent = kind.value;
      const alternate = kind2.value;
      return !isTernaryExpression(consequent) && !isTernaryExpression(alternate);
    }
    if (kind.kind === ExprKindTag.Assign && kind2.kind === ExprKindTag.Assign) {
      const op = kind.op !== 255 ? (kind.op as BinOp) : null;
      const { target, value } = kind;
      const otherOp = kind2.op !== 255 ? (kind2.op as BinOp) : null;
      const { target: otherTarget, value: otherValue } = kind2;
      return (
        op === otherOp && !isTernaryExpression(value) && !isTernaryExpression(otherValue) && isSameAssignmentTarget(target, otherTarget)
      );
    }
    return false;
  }
  return false;
}

function isSameAssignmentTarget(left: Expr, right: Expr): boolean {
  const left2 = left.asIdent();
  const right2 = right.asIdent();
  if (left2 !== null && right2 !== null) return left2.eq2(right2);
  const tag = left.tag();
  if (tag === ExprTag.Dot || tag === ExprTag.Index) {
    const rightTag = right.tag();
    if (rightTag === ExprTag.Dot || rightTag === ExprTag.Index) {
      const leftName = memberStaticPropertyName(left);
      const rightName = memberStaticPropertyName(right);
      const leftObject = left.object();
      const rightObject = right.object();
      if (leftName !== null && rightName !== null && leftObject !== null && rightObject !== null)
        return isSame(cowDeref_U8s(leftName), cowDeref_U8s(rightName)) && isSameInnerExpression(leftObject, rightObject);
      // `(a as T) = b`
      return isSameMemberExpression(left, right);
    }
  }
  const operand = left.operand();
  let expr: Expr | null;
  if (operand !== null) {
    const tag = left.tag();
    expr = tag === ExprTag.As || tag === ExprTag.AsConst || tag === ExprTag.Satisfies || tag === ExprTag.NonNull ? operand : null;
  } else {
    expr = null;
  }
  const rightOperand = right.operand();
  let expr2: Expr | null;
  if (rightOperand !== null) {
    const tag = right.tag();
    expr2 = tag === ExprTag.As || tag === ExprTag.AsConst || tag === ExprTag.Satisfies || tag === ExprTag.NonNull ? rightOperand : null;
  } else {
    expr2 = null;
  }
  if (expr !== null && expr2 !== null) {
    if (!expr.isParenthesized() && !expr2.isParenthesized() && isSameExpression(expr, expr2)) return true;
  }
  return false;
}

/** Also handles `a["b" + "c"]`. */
function memberStaticPropertyName(member: Expr): Cow<Bytes, Pinned<Buf>> | null {
  const name = staticPropertyName(member);
  const kind = member.kind();
  if (name !== null) return { kind: CowKind.Borrowed, value: name.bytes() };
  if (name === null && kind.kind === ExprKindTag.Index) {
    const stringValue = staticStringValue(kind.index);
    return stringValue !== null ? { kind: CowKind.Owned, value: stringValue } : null;
  }
  return null;
}
