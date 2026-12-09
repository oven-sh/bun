"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { PROCESS_BIT } from "../../tables.ts";
import { isProcessExitCall } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the use of `process.exit()`. */
export class NoProcessExit implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Node, "no-process-exit", Kind.Suggestion).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): NoProcessExit {
    return new NoProcessExit();
  }

  start(file: File): true | null {
    return mentionsBit(file, PROCESS_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoProcessExit>>): void {
    "use inline";
    if (isProcessExitCall(e)) cx.report(e, NO_PROCESS_EXIT).drop();
  }
}

const NO_PROCESS_EXIT: Message = Message.new("noProcessExit", "Don't use process.exit(); throw an error instead.");
