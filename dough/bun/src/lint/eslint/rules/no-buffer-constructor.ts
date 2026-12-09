"use on demand";
"use among threads";
import { ExprKindTag } from "../../../ahead.ts";
import type { Call, Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { BUFFER_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow use of the `Buffer()` constructor. */
export class NoBufferConstructor implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-buffer-constructor", Kind.Problem).deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call, ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoBufferConstructor {
    return new NoBufferConstructor();
  }

  start(file: File): true | null {
    "use inline";
    if (!mentionsBit(file, BUFFER_BIT)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoBufferConstructor>>): void {
    const kind = e.kind();
    let call: Call;
    let expr: string;
    if (kind.kind === ExprKindTag.Call) {
      call = kind.value;
      expr = "Buffer()";
    } else if (kind.kind === ExprKindTag.New) {
      call = kind.value;
      expr = "new Buffer()";
    } else {
      return;
    }
    if (call.callee().isIdent("Buffer")) cx.report(e, DEPRECATED).data("expr", expr).drop();
  }
}

const DEPRECATED: Message = Message.new(
  "deprecated",
  "{{expr}} is deprecated. Use Buffer.from(), Buffer.alloc(), or Buffer.allocUnsafe() instead.",
);
