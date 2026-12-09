"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { NodeKind } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Node } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { BinOp, FLAGS_ACCESSOR, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule applies when the comparison operator is applied two or more times in a row. */
export class BadComparisonSequence implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "bad-comparison-sequence", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withBinaries([BinOp.EqEq, BinOp.NotEq, BinOp.EqEqEq, BinOp.NotEqEq])
      .withBinaries([BinOp.Lt, BinOp.Le, BinOp.Gt, BinOp.Ge]);
  }

  static new(given: Lasting<Json[]>): BadComparisonSequence {
    return new BadComparisonSequence();
  }

  start(given: File): Pinned<AncestorMemo<boolean>> | null {
    return AncestorMemo.default();
  }

  onBinary(e: Expr, cx: Pinned<Cx<BadComparisonSequence, Pinned<AncestorMemo<boolean>>>>): void {
    const comparisonResult = badComparisonSequence(e);
    if (comparisonResult !== null && cx.state.find({ kind: NodeKind.Expr, value: e }, hasNoBadComparisonInParent) === true) {
      const right = e.right();
      const span = right !== null ? right.outerSpan() : null;
      const comparedAgainst = span ?? Span.default();
      const gone = pinned(
        cx
          .report(comparisonResult, BAD_COMPARISON_SEQUENCE)
          .firstLabel_2("This comparison expression produces a boolean")
          .label(comparedAgainst, "That boolean is then compared with this operand"),
      );
      gone.drop();
    }
  }
}

const BAD_COMPARISON_SEQUENCE: Message = Message.new("", "Bad comparison sequence");

/**
 * In `a === b === c === d` only the whole expression is reported. The search stops at parentheses, statements and
 * declarations.
 */
function hasNoBadComparisonInParent(child: Node, parent: Node): boolean | null {
  if (child.kind === NodeKind.Expr && child.value.isParenthesized()) return true;
  switch (parent.kind) {
    case NodeKind.Stmt:
      return true;
    case NodeKind.Member: {
      const member = parent.value;
      if (member.kind() === MemberKind.Property && (member.flags() & FLAGS_ACCESSOR) === 0 && !member.isSignature()) return true;
      break;
    }
    case NodeKind.Expr:
      if (badComparisonSequence(parent.value) !== null) return false;
      break;
  }
  return null;
}

const enum ComparisonSequenceComparison {
  Equality,
  Compare,
}

function comparisonKind(e: Expr): ComparisonSequenceComparison | null {
  const binaryOp = e.binaryOp();
  if (binaryOp === null) return null;
  switch (binaryOp) {
    case BinOp.EqEq:
    case BinOp.NotEq:
    case BinOp.EqEqEq:
    case BinOp.NotEqEq:
      return ComparisonSequenceComparison.Equality;
    case BinOp.Lt:
    case BinOp.Le:
    case BinOp.Gt:
    case BinOp.Ge:
      return ComparisonSequenceComparison.Compare;
    default:
      return null;
  }
}

/** Returns the comparison on the left whose result is compared again. */
function badComparisonSequence(e: Expr): Expr | null {
  const kind = comparisonKind(e);
  if (kind === null) return null;
  const left = e.left();
  return left !== null && comparisonKind(left) === kind && !left.isParenthesized() ? left : null;
}
