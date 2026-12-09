"use on demand";
"use among threads";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { runsWhileModuleIsEvaluated } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Disallow `import()` that runs while the module is evaluated.
 *
 * An `import()` that tells Vitest which module to mock is allowed. See `vi.mock()` in its API reference.
 */
export class NoEagerDynamicImport implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-eager-dynamic-import", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.ImportCall]);
  }

  static new(given: Lasting<Json[]>): NoEagerDynamicImport {
    return new NoEagerDynamicImport();
  }

  start(given: File): Pinned<AncestorMemo<true>> | null {
    return AncestorMemo.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoEagerDynamicImport, Pinned<AncestorMemo<true>>>>): void {
    if (!isVitestMockTarget(e) && runsWhileModuleIsEvaluated({ kind: NodeKind.Expr, value: e }, cx.state)) {
      cx.report(e, EAGER_IMPORT).drop();
    }
  }
}

const EAGER_IMPORT: Message = Message.new(
  "eagerImport",
  "This `import()` runs as soon as the module is imported. Call it where it is needed, or use an `import` statement.",
);

/** `vi.mock(e)`, `vi.doMock(e, factory)`, `vi.unmock(e)`, `vi.doUnmock(e)` */
function isVitestMockTarget(e: Expr): boolean {
  const expr = nodeAsExpr(e.parent());
  const call = expr !== null ? expr.asCall() : null;
  if (call === null) return false;
  const args = call.args().first(Expr);
  if (!(args !== null && args.eq2(e))) return false;
  const kind = call.callee().kind();
  return kind.kind === ExprKindTag.Dot && kind.obj.isIdent("vi") && kind.name.name.isAny(["mock", "doMock", "unmock", "doUnmock"]);
}
