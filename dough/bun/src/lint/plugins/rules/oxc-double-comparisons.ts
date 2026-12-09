"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { bytesNear } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Codegen } from "../../oxlint/codegen.ts";
import { isSameExpression } from "../../oxlint/same-expression.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { BinOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule checks for double comparisons in logical expressions. */
export class DoubleComparisons implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "double-comparisons", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.Or, BinOp.And]);
  }

  static new(given: Lasting<Json[]>): DoubleComparisons {
    return new DoubleComparisons();
  }

  onBinary(e: Expr, cx: Pinned<Cx<DoubleComparisons>>): void {
    const binary2 = e.asBinary();
    if (binary2 === null) return;
    const [op, left, right] = binary2;
    const comparison = asComparison(right);
    if (comparison === null) return;
    const [rkind, rlhs, rrhs] = comparison;
    // In `a || b || c` the operand before `c` is `b`.
    const leftBinExpr = left.binaryOp() === op && !left.isParenthesized() ? left.right() : left;
    if (leftBinExpr === null) return;
    const binOp = asComparison(leftBinExpr);
    if (binOp === null) return;
    const [lkind, llhs, lrhs] = binOp;
    let rhsOperator: BinOp;
    if (oxcDoubleComparisonsIsSame(llhs, rlhs) && oxcDoubleComparisonsIsSame(lrhs, rrhs)) rhsOperator = rkind;
    else if (oxcDoubleComparisonsIsSame(llhs, rrhs) && oxcDoubleComparisonsIsSame(lrhs, rlhs)) rhsOperator = compareInverseOperator(rkind);
    else return;
    let newOp: string;
    matched: {
      switch (lkind) {
        case BinOp.EqEq:
        case BinOp.EqEqEq:
          if (op === BinOp.Or && rhsOperator === BinOp.Lt) {
            newOp = "<=";
            break matched;
          }
          if (op === BinOp.Or && rhsOperator === BinOp.Gt) {
            newOp = ">=";
            break matched;
          }
          break;
        case BinOp.Lt:
          if (op === BinOp.Or && (rhsOperator === BinOp.EqEq || rhsOperator === BinOp.EqEqEq)) {
            newOp = "<=";
            break matched;
          }
          if (op === BinOp.Or && rhsOperator === BinOp.Gt) {
            newOp = "!=";
            break matched;
          }
          break;
        case BinOp.Gt:
          if (op === BinOp.Or && (rhsOperator === BinOp.EqEq || rhsOperator === BinOp.EqEqEq)) {
            newOp = ">=";
            break matched;
          }
          if (op === BinOp.Or && rhsOperator === BinOp.Lt) {
            newOp = "!=";
            break matched;
          }
          break;
        case BinOp.Le:
          if (op === BinOp.And && rhsOperator === BinOp.Ge) {
            newOp = "==";
            break matched;
          }
          break;
        case BinOp.Ge:
          if (op === BinOp.And && rhsOperator === BinOp.Le) {
            newOp = "==";
            break matched;
          }
          break;
      }
      return;
    }
    const newOp2 = newOp;
    const span = leftBinExpr.span().to(right.span());
    const report = pinned(cx.report(span, DOUBLE_COMPARISONS).data("operator", newOp2));
    const gone = pinned(
      report.suggestWith(SIMPLIFY, [["operator", bytesNear(newOp2)]], (fixer: File): Pinned<Fix> => {
        const codegen = pinned(Codegen.default());
        codegen.printExpression(llhs);
        codegen.code.push(ch(" "));
        codegen.code.addText(newOp2);
        codegen.code.push(ch(" "));
        codegen.printExpression(lrhs);
        return fixerReplace<Span, Pinned<Buf>>(fixer, span, codegen.code);
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const DOUBLE_COMPARISONS: Message = Message.new("", "Unexpected double comparisons.");
const SIMPLIFY: Message = Message.new("", "This logical expression can be simplified. Try using the `{{operator}}` operator instead.");

/** Returns the operator and the operands if `e` is one of the comparisons the rule covers and isn't parenthesized. */
function asComparison(e: Expr): [BinOp, Expr, Expr] | null {
  const binary = e.asBinary();
  if (binary !== null) {
    const op = binary[0];
    let holds: boolean;
    switch (op) {
      case BinOp.EqEq:
      case BinOp.EqEqEq:
      case BinOp.Lt:
      case BinOp.Gt:
      case BinOp.Le:
      case BinOp.Ge:
        holds = true;
        break;
      default:
        holds = false;
    }
    return holds && !e.isParenthesized() ? binary : null;
  }
  return null;
}

function oxcDoubleComparisonsIsSame(left: Expr, right: Expr): boolean {
  "use inline";
  return !left.isParenthesized() && !right.isParenthesized() && isSameExpression(left, right);
}

function compareInverseOperator(op: BinOp): BinOp {
  "use inline";
  switch (op) {
    case BinOp.Lt:
      return BinOp.Gt;
    case BinOp.Le:
      return BinOp.Ge;
    case BinOp.Gt:
      return BinOp.Lt;
    case BinOp.Ge:
      return BinOp.Le;
    default:
      return op;
  }
}
