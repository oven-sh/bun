"use on demand";
"use among threads";
import { utf8Of } from "../../../../rust/buf.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { orderOfFloats } from "../../../../rust/integers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, int, subarray } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { isSameExpression, isSameInnerExpression } from "../../oxlint/same-expression.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Checks for redundant or logically impossible comparisons. */
export class ConstComparisons implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "const-comparisons", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.And, BinOp.Or]).withBinaries([BinOp.Lt, BinOp.Le, BinOp.Gt, BinOp.Ge]).finish();
  }

  static new(given: Lasting<Json[]>): ConstComparisons {
    return new ConstComparisons();
  }

  start(file: File): Pinned<Vec<Expr>> | null {
    "use inline";
    return file.hasExprs([ExprTag.Binary]) ? new Vec<Expr>() : null;
  }

  onBinary(e: Expr, cx: Pinned<Cx<ConstComparisons, Pinned<Vec<Expr>>>>): void {
    const binary2 = e.asBinary();
    if (binary2 === null) return;
    const [op, left, right] = binary2;
    if (!(op === BinOp.And || op === BinOp.Or)) {
      if (isSameInnerExpression(left, right)) cx.state.push(e);
      return;
    }
    if ((op as BinOp) === BinOp.Or) {
      checkRedundantLogicalExpression(left, right, true, cx);
      return;
    }
    // All the `&&` in `a && b && c` are checked together, starting from the outermost.
    const iterator = nodeAncestors({ kind: NodeKind.Expr, value: e });
    const iterator2 = pinned(nodeAncestors({ kind: NodeKind.Expr, value: e }));
    let found: Node | null = null;
    for (let it = iterator2.next(); it !== null; it = iterator2.next()) {
      if (it.kind === NodeKind.Expr) {
        switch (it.value.tag()) {
          case ExprTag.As:
          case ExprTag.AsConst:
          case ExprTag.Satisfies:
          case ExprTag.NonNull:
          case ExprTag.Instantiation:
            continue;
        }
      }
      found = it;
      break;
    }
    if (!(found !== null && found.kind === NodeKind.Expr && found.value.binaryOp() === BinOp.And)) checkLogicalExpressions(e, cx);
  }

  finish(cx: Pinned<Cx<ConstComparisons, Pinned<Vec<Expr>>>>): void {
    for (const e of cx.state.all()) {
      const binary = e.asBinary();
      if (binary !== null) {
        const [op, left] = binary;
        const isConstTruthy = op === BinOp.Le || op === BinOp.Ge;
        const x = pinned(
          cx
            .report(e, CONSTANT_COMPARISON)
            .data("evaluates_to", isConstTruthy ? "true" : "false")
            .data("left", slice(cx.base.file, left.outerSpan()))
            .data("how_often", isConstTruthy ? "always" : "never"),
        );
        x.data("relation", op === BinOp.Lt ? "less then" : op === BinOp.Gt ? "greater than" : "equal to").drop();
      }
    }
  }
}

const REDUNDANT_LEFT_HAND_SIDE: Message = Message.new("", "Left-hand side of `&&` operator has no effect.");

const REDUNDANT_RIGHT_HAND_SIDE: Message = Message.new("", "Right-hand side of `&&` operator has no effect.");

const IMPOSSIBLE: Message = Message.new("", "Unexpected constant comparison");

const CONSTANT_COMPARISON: Message = Message.new("", "This comparison will always evaluate to {{evaluates_to}}");

const IDENTICAL_EXPRESSIONS_LOGICAL_OPERATOR: Message = Message.new("", "Both sides of the logical operator are the same");

const EQUIVALENT_EXPRESSIONS_LOGICAL_OPERATOR: Message = Message.new("", "Both sides of the logical operator are equivalent");

const COMPLEMENTARY_EXPRESSIONS_LOGICAL_OPERATOR: Message = Message.new("", "Unexpected constant comparison");

/** `expr op constant` */
class ComparisonToConst implements Value {
  constructor(
    readonly op: CmpOp,
    readonly expr: Expr,
    readonly constant: number,
    /** The constant as written. */
    readonly literal: Expr,
    readonly whole: Expr,
  ) {}
}

const enum StepKind {
  Visit,
  /** Marks the point between the operands of the `&&` with this index. */
  EndOfLeft,
}
type Step = { readonly kind: StepKind.Visit; readonly value: Expr } | { readonly kind: StepKind.EndOfLeft; readonly value: usize };

class And implements Value {
  constructor(
    readonly left: Expr,
    readonly right: Expr,
    /** The range in the root's list of comparisons that are joined by `&&` in `left`. */
    readonly leftComparisons: [usize, usize],
  ) {}

  withLeftComparisons(value: [usize, usize]): And {
    "use inline";
    return new And(this.left, this.right, value);
  }
}

/**
 * Checks every `&&` in `root`, which is one itself, for `x < 42 && x < 42` and `x < 42 && x > 42`. Each right operand
 * is compared with all the comparisons joined by `&&` in the left operand. Those are a range of the list of
 * comparisons in `root`, which is built first.
 */
function checkLogicalExpressions(root: Expr, cx: Pinned<Cx<ConstComparisons, Pinned<Vec<Expr>>>>): void {
  const steps = pinned(new Vec<Step>(128));
  steps.push({ kind: StepKind.Visit, value: root });
  const found = pinned(new Vec<ComparisonToConst>(192));
  // Outer before inner, the order oxlint visits them in, because several can report at the same offset.
  const ands = pinned(new Vec<And>(160));
  while (steps.length > 0) {
    const step = steps.pop();
    if (step.kind === StepKind.Visit) {
      const e = getInnerExpression(step.value);
      const binary = e.asBinary();
      if (binary !== null && binary[0] === BinOp.And) {
        const [, left, right] = binary;
        steps.push({ kind: StepKind.Visit, value: right });
        steps.push({ kind: StepKind.EndOfLeft, value: ands.length });
        steps.push({ kind: StepKind.Visit, value: left });
        ands.push(new And(left, right, [found.length, found.length]));
      } else {
        const comparison = comparisonToConst(e);
        if (comparison !== null) found.push(comparison);
      }
    } else {
      const index = step.value;
      if (index < ands.length) ands.room[index] = ands.room[index].withLeftComparisons([ands.room[index].leftComparisons[0], found.length]);
    }
  }
  for (const and of ands.all()) {
    const from = and.leftComparisons[0];
    const to = and.leftComparisons[1];
    if (from <= to && to <= found.length) {
      const leftComparisons = subarray(found.room, from, to);
      if (leftComparisons.length !== 0) {
        const comparison = comparisonToConst(getInnerExpression(and.right));
        if (comparison !== null) checkRightOperand(leftComparisons, comparison, and.right, cx);
      }
    }
    checkRedundantLogicalExpression(and.left, and.right, false, cx);
  }
}

function checkRightOperand(
  leftComparisons: Lasting<ComparisonToConst[]>,
  right: ComparisonToConst,
  rightOperand: Expr,
  cx: Pinned<Cx<ConstComparisons, Pinned<Vec<Expr>>>>,
): void {
  for (const left of leftComparisons) {
    const ordering = orderOfFloats(left.constant, right.constant);
    if (ordering === null) return;
    const op = left.op;
    const rightOp = right.op;
    if ((op === CmpOp.Le || op === CmpOp.Ge) && (rightOp === CmpOp.Le || rightOp === CmpOp.Ge) && ordering === 0) return;
    if (left.expr.isParenthesized() || right.expr.isParenthesized() || !isSameExpression(left.expr, right.expr)) return;
    if (cmpOpDirection(left.op) === cmpOpDirection(right.op)) {
      const leftSpan = left.whole.span();
      const rightSpan = rightOperand.outerSpan();
      let report: Pinned<Report>;
      let other: Span;
      if (leftSideIsUseless(left.op, ordering)) {
        report = pinned(cx.report(rightSpan, REDUNDANT_LEFT_HAND_SIDE));
        other = leftSpan;
      } else {
        report = pinned(cx.report(leftSpan, REDUNDANT_RIGHT_HAND_SIDE));
        other = rightSpan;
      }
      const gone = pinned(
        report
          .firstLabel_2("If this evaluates to `true`")
          .label(other, "This will always evaluate to true.")
          .data("lhs_str", left.whole.text())
          .data("rhs_str", slice(cx.base.file, rightSpan)),
      );
      gone.drop();
    } else if (!comparisonIsPossible(cmpOpDirection(left.op), ordering)) {
      const report = pinned(
        cx.report(left.whole, IMPOSSIBLE).labelsWith(labels => {
          const all = left.expr.text();
          const literal = left.literal.text();
          labels.first_2(`Requires that \`${asUtf8(all)} ${cmpOpSign(left.op)} ${asUtf8(literal)}\` `);
          const whole = right.whole;
          const expr2 = left.expr.text();
          const literal2 = right.literal.text();
          labels.push_2(whole, `Requires that \`${asUtf8(expr2)} ${cmpOpSign(right.op)} ${asUtf8(literal2)}\` `);
        }),
      );
      const gone = pinned(
        report.helpWith(() => {
          const all = left.literal.text();
          const rhsStr = right.literal.text();
          const exprStr = left.expr.text();
          let sign: u32;
          if (ordering < 0) {
            sign = ch("<");
          } else if (ordering > 0) {
            sign = ch(">");
          } else {
            return `\`${asUtf8(exprStr)}\` cannot simultaneously be greater than and less than \`${asUtf8(all)}\``;
          }
          return `since \`${asUtf8(all)}\` ${utf8Of(sign)} \`${asUtf8(rhsStr)}\`, the expression evaluates to false for any value of \`${asUtf8(exprStr)}\``;
        }),
      );
      gone.drop();
    }
  }
}

function checkRedundantLogicalExpression(
  left: Expr,
  right: Expr,
  isOr: boolean,
  cx: Pinned<Cx<ConstComparisons, Pinned<Vec<Expr>>>>,
): void {
  if (isSameInnerExpression(left, right)) {
    const gone = pinned(
      cx
        .report(left.outerSpan(), IDENTICAL_EXPRESSIONS_LOGICAL_OPERATOR)
        .firstLabel_2("If this expression evaluates to true")
        .label(right.outerSpan(), "This expression will always evaluate to true"),
    );
    gone.drop();
    return;
  }
  const innerLeft = getInnerExpression(left);
  const innerRight = getInnerExpression(right);
  const relation = equalityRelation(innerLeft, innerRight);
  if (relation !== null) {
    if (relation === EqualityRelation.Equivalent) {
      const gone = pinned(
        cx
          .report(left.outerSpan(), EQUIVALENT_EXPRESSIONS_LOGICAL_OPERATOR)
          .firstLabel_2("If this expression evaluates to true")
          .label(right.outerSpan(), "This equivalent expression will always evaluate to true"),
      );
      gone.drop();
    } else {
      let help: string;
      let leftLabel: string;
      let rightLabel: string;
      if (isOr) {
        help = "This logical expression will always evaluate to true";
        leftLabel = "If this expression evaluates to false";
        rightLabel = "This expression must evaluate to true";
      } else {
        help = "This logical expression will always evaluate to false";
        leftLabel = "If this expression evaluates to true";
        rightLabel = "This expression cannot also evaluate to true";
      }
      cx.report(left.outerSpan(), COMPLEMENTARY_EXPRESSIONS_LOGICAL_OPERATOR)
        .helpString(help)
        .firstLabel_2(leftLabel)
        .label(right.outerSpan(), rightLabel)
        .drop();
    }
    return;
  }
  // `foo && !foo`, `foo || !foo`
  const holds =
    innerLeft.unaryOp() === UnOp.Not &&
    isSomeAnd(innerLeft.operand(), operand => !operand.isParenthesized() && isSameExpression(operand, innerRight));
  if (
    holds ||
    (innerRight.unaryOp() === UnOp.Not &&
      isSomeAnd(innerRight.operand(), operand => !operand.isParenthesized() && isSameExpression(operand, innerLeft)))
  ) {
    let help: string;
    let leftLabel: string;
    let rightLabel: string;
    if (isOr) {
      help = "This logical expression will always evaluate to true";
      leftLabel = "If this expression evaluates to false";
      rightLabel = "This expression must evaluate to true";
    } else {
      help = "This logical expression will always evaluate to false";
      leftLabel = "If this expression evaluates to true";
      rightLabel = "This expression cannot also evaluate to true";
    }
    cx.report(left.outerSpan(), COMPLEMENTARY_EXPRESSIONS_LOGICAL_OPERATOR)
      .helpString(help)
      .firstLabel_2(leftLabel)
      .label(right.outerSpan(), rightLabel)
      .drop();
  }
}

/** Returns a comparison between a number and something else. `42 < x` is normalized to `x > 42`. */
function comparisonToConst(e: Expr): ComparisonToConst | null {
  const op = e.binaryOp();
  if (op === null) return null;
  const cmpOp = cmpOpFromBinaryOp(op);
  if (cmpOp === null) return null;
  const left = e.left();
  if (left === null) return null;
  const right = e.right();
  if (right === null) return null;
  const leftLiteral = getInnerExpression(left);
  const rightLiteral = getInnerExpression(right);
  const constant = leftLiteral.asNumber();
  if (constant !== null) return new ComparisonToConst(cmpOpReverse(cmpOp), /* expr */ right, constant, leftLiteral, /* whole */ e);
  const rightLiteralConstant = rightLiteral.asNumber();
  if (rightLiteralConstant === null) return null;
  return new ComparisonToConst(cmpOp, /* expr */ left, rightLiteralConstant, rightLiteral, /* whole */ e);
}

const enum EqualityRelation {
  Equivalent,
  Inverse,
}

function equalityInverseOperator(op: BinOp): BinOp | null {
  "use inline";
  switch (op) {
    case BinOp.EqEq:
      return BinOp.NotEq;
    case BinOp.NotEq:
      return BinOp.EqEq;
    case BinOp.EqEqEq:
      return BinOp.NotEqEq;
    case BinOp.NotEqEq:
      return BinOp.EqEqEq;
    default:
      return null;
  }
}

function equalityRelation(left: Expr, right: Expr): EqualityRelation | null {
  const leftOp = left.binaryOp();
  if (leftOp === null) return null;
  const rightOp = right.binaryOp();
  if (rightOp === null) return null;
  const inverseOfLeft = equalityInverseOperator(leftOp);
  if (inverseOfLeft === null) return null;
  if (equalityInverseOperator(rightOp) === null) return null;
  const leftLeft = left.left();
  if (leftLeft === null) return null;
  const leftRight = left.right();
  if (leftRight === null) return null;
  const rightLeft = right.left();
  if (rightLeft === null) return null;
  const rightRight = right.right();
  if (rightRight === null) return null;
  const sameOrder = isSameInnerExpression(leftLeft, rightLeft) && isSameInnerExpression(leftRight, rightRight);
  if (!sameOrder && !(isSameInnerExpression(leftLeft, rightRight) && isSameInnerExpression(leftRight, rightLeft))) return null;
  if (leftOp === rightOp) return EqualityRelation.Equivalent;
  if (inverseOfLeft === rightOp) return EqualityRelation.Inverse;
  return null;
}

function leftSideIsUseless(leftCmpOp: CmpOp, ordering: int): boolean {
  if (ordering === 0) {
    if (leftCmpOp === CmpOp.Le || leftCmpOp === CmpOp.Ge) return true;
    return false;
  }
  if (ordering < 0) return cmpOpDirection(leftCmpOp) === CmpOpDirection.Greater;
  // Equal constants with an inclusive comparison.
  return cmpOpDirection(leftCmpOp) === CmpOpDirection.Lesser;
}

function comparisonIsPossible(leftCmpDirection: CmpOpDirection, ordering: int): boolean {
  "use inline";
  if (leftCmpDirection === CmpOpDirection.Lesser) return ordering === 1;
  return ordering === -1;
}

const enum CmpOpDirection {
  Lesser,
  Greater,
}

const enum CmpOp {
  Lt,
  Le,
  Ge,
  Gt,
}

function cmpOpFromBinaryOp(op: BinOp): CmpOp | null {
  "use inline";
  switch (op) {
    case BinOp.Lt:
      return CmpOp.Lt;
    case BinOp.Le:
      return CmpOp.Le;
    case BinOp.Gt:
      return CmpOp.Gt;
    case BinOp.Ge:
      return CmpOp.Ge;
    default:
      return null;
  }
}

function cmpOpSign(self: CmpOp): string {
  "use inline";
  switch (self) {
    case CmpOp.Lt:
      return "<";
    case CmpOp.Le:
      return "<=";
    case CmpOp.Ge:
      return ">=";
    default:
      return ">";
  }
}

function cmpOpReverse(self: CmpOp): CmpOp {
  "use inline";
  switch (self) {
    case CmpOp.Lt:
      return CmpOp.Gt;
    case CmpOp.Le:
      return CmpOp.Ge;
    case CmpOp.Ge:
      return CmpOp.Le;
    default:
      return CmpOp.Lt;
  }
}

function cmpOpDirection(self: CmpOp): CmpOpDirection {
  "use inline";
  if (self === CmpOp.Lt || self === CmpOp.Le) return CmpOpDirection.Lesser;
  return CmpOpDirection.Greater;
}
