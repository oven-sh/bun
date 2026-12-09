"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Checks for erasing operations, e.g., `x * 0`. */
export class ErasingOp implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "erasing-op", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.Mul, BinOp.BitAnd, BinOp.Div]);
  }

  static new(given: Lasting<Json[]>): ErasingOp {
    return new ErasingOp();
  }

  onBinary(e: Expr, cx: Pinned<Cx<ErasingOp>>): void {
    const binary2 = e.asBinary();
    if (binary2 === null) return;
    const [op, left, right] = binary2;
    const isDivision = op === BinOp.Div;
    if (isDivision && isNumber0(right)) return;
    const all: Lasting<Expr[]> = [left, right];
    const count = Math.min(2, isDivision ? 1 : 2);
    for (let i = 0; i < count; i++) {
      if (!isNumber0(all[i])) continue;
      cx.report(e, ERASING_OP)
        .fixDangerously(fixer => pinned(fixerReplace(fixer, e, "0")))
        .drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ERASING_OP: Message = Message.new("", "Unexpected erasing operation. This expression will always evaluate to zero.");

function isNumber0(e: Expr): boolean {
  const kind = getInnerExpression(e).kind();
  if (kind.kind === ExprKindTag.Number && kind.value === 0) return true;
  return false;
}
