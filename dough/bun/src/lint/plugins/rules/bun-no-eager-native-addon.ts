"use on demand";
"use among threads";
import { endsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { staticString } from "../../oxlint/ast-util.ts";
import { runsWhileModuleIsEvaluated } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow loading a native addon while the module is evaluated. */
export class NoEagerNativeAddon implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-eager-native-addon", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.ImportCall, ExprTag.Call]).withStmts([StmtTag.Import, StmtTag.ExportNamed, StmtTag.ExportStar]);
  }

  static new(given: Lasting<Json[]>): NoEagerNativeAddon {
    return new NoEagerNativeAddon();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.ImportCall]).withStmts([StmtTag.Import, StmtTag.ExportNamed, StmtTag.ExportStar]));
    if (mentionsBit(file, REQUIRE_BIT)) return on.withExprs([ExprTag.Call]);
    return on.copy();
  }

  start(given: File): Pinned<AncestorMemo<true>> | null {
    return AncestorMemo.default();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoEagerNativeAddon, Pinned<AncestorMemo<true>>>>): void {
    const kind = statement.kind();
    let specifier: Name | null;
    switch (kind.kind) {
      case StmtKindTag.Import: {
        const import_ = kind.value;
        if (!import_.isTypeOnly()) {
          specifier = import_.spec();
          break;
        }
        specifier = null;
        break;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        if (!export_.isTypeOnly()) {
          specifier = export_.spec();
          break;
        }
        specifier = null;
        break;
      }
      case StmtKindTag.ExportStar:
        if (!kind.typeOnly) {
          const spec = kind.spec;
          specifier = spec;
          break;
        }
        specifier = null;
        break;
      default:
        specifier = null;
    }
    if (specifier !== null && isNativeAddon(specifier)) {
      const span = statement.moduleSpecifierSpan();
      if (span !== null) cx.report(span, EAGER_ADDON).data("specifier", specifier.bytes()).drop();
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoEagerNativeAddon, Pinned<AncestorMemo<true>>>>): void {
    const tag = e.tag();
    if (tag === ExprTag.ImportCall) {
      const kind = e.kind();
      if (kind.kind === ExprKindTag.ImportCall) {
        checkCall(e, kind.args.first(Expr), cx);
        return;
      }
      return;
    }
    if (tag === ExprTag.Call) {
      const call = e.asCall();
      if (call !== null && call.callee().isIdent("require")) checkCall(e, call.args().first(Expr), cx);
    }
  }
}

const EAGER_ADDON: Message = Message.new(
  "eagerAddon",
  "The native addon `{{specifier}}` loads as soon as the module is imported. Load it inside the function that needs it.",
);

function isNativeAddon(specifier: Name): boolean {
  return endsWithText(specifier.bytes(), ".node");
}

/** `e` is `require(specifier)` or `import(specifier)`. */
function checkCall(e: Expr, specifier: Expr | null, cx: Pinned<Cx<NoEagerNativeAddon, Pinned<AncestorMemo<true>>>>): void {
  const specifier2 = specifier !== null ? staticString(specifier) : null;
  if (specifier2 !== null && isNativeAddon(specifier2) && runsWhileModuleIsEvaluated({ kind: NodeKind.Expr, value: e }, cx.state)) {
    cx.report(e, EAGER_ADDON).data("specifier", specifier2.bytes()).drop();
  }
}
