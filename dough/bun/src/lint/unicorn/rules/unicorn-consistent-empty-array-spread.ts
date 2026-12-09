"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * When spreading a ternary in an array, we can use both `[]` and `''` as fallbacks, but it's better to have consistent
 * types in both branches.
 */
export class ConsistentEmptyArraySpread implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "consistent-empty-array-spread", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Spread]);
  }

  static new(given: Lasting<Json[]>): ConsistentEmptyArraySpread {
    return new ConsistentEmptyArraySpread();
  }

  onExpr(spread: Expr, cx: Pinned<Cx<ConsistentEmptyArraySpread>>): void {
    const kind = spread.kind();
    if (kind.kind !== ExprKindTag.Spread) return;
    const conditional = kind.value;
    const conditionalKind = conditional.kind();
    if (conditionalKind.kind !== ExprKindTag.Cond) return;
    const yes = conditionalKind.yes;
    const alternate = getInnerExpression(conditionalKind.no);
    const kind2 = getInnerExpression(yes).kind();
    const alternateKind = alternate.kind();
    let replacement: string;
    if (kind2.kind === ExprKindTag.Array && alternateKind.kind === ExprKindTag.String && alternateKind.value.bytes().length === 0) {
      replacement = "[]";
    } else if (kind2.kind === ExprKindTag.String && alternateKind.kind === ExprKindTag.Array && alternateKind.value.isEmpty(Expr)) {
      replacement = "''";
    } else {
      return;
    }
    const replacement2 = replacement;
    const it = nodeAsExpr(spread.parent());
    if (it !== null && it.tag() === ExprTag.Array && !it.isAssignmentTarget()) {
      const gone = pinned(
        cx
          .report(conditional, CONSISTENT_EMPTY_ARRAY_SPREAD)
          .suggest(CONSISTENT_EMPTY_ARRAY_SPREAD, fixer => pinned(fixerReplace(fixer, alternate, replacement2))),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const CONSISTENT_EMPTY_ARRAY_SPREAD: Message = Message.new("", "Prefer consistent types when spreading a ternary in an array literal.");
