"use on demand";
"use among threads";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { SYMBOL_BIT } from "./tables.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { isGlobalReference } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `new` operators with the `Symbol` object. */
export class NoNewSymbol implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-new-symbol", Kind.Problem).deprecated().reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoNewSymbol {
    return new NoNewSymbol();
  }

  start(file: File): true | null {
    return mentionsBit(file, SYMBOL_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNewSymbol>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.New) return;
    const call = kind.value;
    const callee = call.callee();
    if (callee.isIdent("Symbol") && isGlobalReference(callee)) cx.report(callee, NO_NEW_SYMBOL).drop();
  }
}

const NO_NEW_SYMBOL: Message = Message.new("noNewSymbol", "`Symbol` cannot be called as a constructor.");
