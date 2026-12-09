"use on demand";
"use among threads";
import { NodeKind } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import type { Node } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require `require()` calls to be placed at top-level module scope. */
export class GlobalRequire implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Node, "global-require", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().functionCalls(["require"]);
  }

  static new(given: Lasting<Json[]>): GlobalRequire {
    return new GlobalRequire();
  }

  start(file: File): Pinned<AncestorMemo<true>> | null {
    return mentionsBit(file, REQUIRE_BIT) ? AncestorMemo.default<true>() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<GlobalRequire, Pinned<AncestorMemo<true>>>>): void {
    const it = e.callee();
    if (
      it !== null &&
      it.isIdent("require") &&
      !it.isParenthesized() &&
      cx.state.find({ kind: NodeKind.Expr, value: e }, (child, parent) => !isAcceptableParent(child, parent) || null) !== null &&
      it.symbol() === null
    ) {
      cx.report(e, GLOBAL_REQUIRE).drop();
    }
  }
}

const GLOBAL_REQUIRE: Message = Message.new("", "Unexpected require().");

function isAcceptableParent(child: Node, parent: Node): boolean {
  // oxc's AST has a node for parentheses and one around an optional chain.
  if (child.kind === NodeKind.Expr && (child.value.isParenthesized() || child.value.isChainRoot())) return false;
  switch (parent.kind) {
    case NodeKind.Expr:
      switch (parent.value.tag()) {
        case ExprTag.Assign:
        case ExprTag.Dot:
        case ExprTag.Index:
        case ExprTag.Call:
        case ExprTag.Cond:
          return true;
        default:
          return false;
      }
      break;
    case NodeKind.VarDecl: {
      const declarator = parent.value;
      const declaratorParent = declarator.parent();
      if (declaratorParent.kind === NodeKind.Stmt) {
        const stmt = declaratorParent.value;
        if (stmt.tag() === StmtTag.Var) return true;
      }
      return false;
    }
    case NodeKind.Stmt: {
      const stmt = parent.value;
      return stmt.tag() === StmtTag.Expr || (stmt.tag() === StmtTag.Var && !stmt.isExported());
    }
    case NodeKind.File:
      return true;
    default:
      return false;
  }
}
