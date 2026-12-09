"use on demand";
"use among threads";
import { startsWithText } from "../../../../rust/bytes.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isScript } from "../../utils/oxlint.ts";
import { ExprTag, FnKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow top-level `await` in modules. */
export class NoTopLevelAwait implements Value {
  constructor(readonly ignoreBin: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Node, "no-top-level-await", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Await]).withStmts([StmtTag.ForOf, StmtTag.Var]);
  }

  static new(options: Lasting<Json[]>): NoTopLevelAwait {
    "use inline";
    return new NoTopLevelAwait(objectBoolOr(optionsObject(options, 0), "ignoreBin", false));
  }

  start(file: File): Pinned<AncestorMemo<true>> | null {
    return !(this.ignoreBin && startsWithText(file.hir.text, "#!")) && !isScript(file) ? AncestorMemo.default<true>() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoTopLevelAwait, Pinned<AncestorMemo<true>>>>): void {
    "use inline";
    nodeNoTopLevelAwaitCheck({ kind: NodeKind.Expr, value: e }, cx);
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoTopLevelAwait, Pinned<AncestorMemo<true>>>>): void {
    const tag = stmt.tag();
    if (tag === StmtTag.ForOf) {
      const kind = stmt.kind();
      if (kind.kind === StmtKindTag.ForOf && kind.isAwait) {
        nodeNoTopLevelAwaitCheck({ kind: NodeKind.Stmt, value: stmt }, cx);
        return;
      }
      return;
    }
    if (tag === StmtTag.Var) {
      const stmtVar = stmt.asVar();
      const varDecl = stmtVar !== null ? stmtVar.first(VarDecl) : null;
      if (varDecl !== null && varDecl.varKind() === VarKind.AwaitUsing) nodeNoTopLevelAwaitCheck({ kind: NodeKind.Stmt, value: stmt }, cx);
    }
  }
}

const NO_TOP_LEVEL_AWAIT: Message = Message.new("", "Top-level `await` prevents this module from being loaded with `require(esm)`.");

function nodeNoTopLevelAwaitCheck(node: Node, cx: Pinned<Cx<NoTopLevelAwait, Pinned<AncestorMemo<true>>>>): void {
  if (
    cx.state.find(node, (given, parent) => {
      return parent.kind === NodeKind.Func && parent.value.kind() !== FnKind.StaticBlock ? true : null;
    }) === null
  ) {
    cx.report(node, NO_TOP_LEVEL_AWAIT).drop();
  }
}
