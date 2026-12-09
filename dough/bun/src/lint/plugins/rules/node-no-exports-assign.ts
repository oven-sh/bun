"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { isAssignmentTarget } from "../../oxlint/import.ts";
import { assignsToGlobalModuleExports, isGlobalExportsAssignmentTarget } from "../oxlint/node.ts";
import { EXPORTS_BIT } from "./tables.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows assignment to `exports`. */
export class NoExportsAssign implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Node, "no-exports-assign", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]);
  }

  static new(given: Lasting<Json[]>): NoExportsAssign {
    return new NoExportsAssign();
  }

  start(file: File): Pinned<AncestorMemo<boolean>> | null {
    return mentionsBit(file, EXPORTS_BIT) ? AncestorMemo.default<boolean>() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoExportsAssign, Pinned<AncestorMemo<boolean>>>>): void {
    const assign = e.asAssign();
    if (assign === null) return;
    const [, target, assignExpr] = assign;
    if (!isGlobalExportsAssignmentTarget(target) || isAssignmentTarget(e, cx.state)) return;
    // `exports = module.exports = {}`, `module.exports = exports = {}`
    if (
      (!assignExpr.isParenthesized() && assignsToGlobalModuleExports(assignExpr)) ||
      (!e.isParenthesized() && isSomeAnd(nodeAsExpr(e.parent()), expr2 => assignsToGlobalModuleExports(expr2)))
    )
      return;
    cx.report(target, NO_EXPORTS_ASSIGN)
      .fix(fixer => pinned(fixerReplace(fixer, target, "module.exports")))
      .drop();
  }
}

const NO_EXPORTS_ASSIGN: Message = Message.new("", "Unexpected assignment to 'exports'.");
