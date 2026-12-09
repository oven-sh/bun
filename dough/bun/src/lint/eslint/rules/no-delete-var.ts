"use on demand";
"use among threads";
import { ExprKindTag } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow deleting variables. */
export class NoDeleteVar implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-delete-var", Kind.Suggestion).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Unary]);
  }

  static new(given: Lasting<Json[]>): NoDeleteVar {
    return new NoDeleteVar();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoDeleteVar>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete && kind.operand.tag() === ExprTag.Ident) cx.report(e, UNEXPECTED).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Variables should not be deleted.");
