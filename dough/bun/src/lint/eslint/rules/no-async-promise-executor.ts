"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { PROMISE_BIT } from "../../tables.ts";
import { isGlobalByName } from "../../utils/oxlint.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow using an async function as a Promise executor. */
export class NoAsyncPromiseExecutor implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-async-promise-executor", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoAsyncPromiseExecutor {
    return new NoAsyncPromiseExecutor();
  }

  start(file: File): true | null {
    "use inline";
    if (!mentionsBit(file, PROMISE_BIT)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoAsyncPromiseExecutor>>): void {
    const call = e.asNew();
    if (call === null) return;
    const callee = call.callee();
    if (!callee.isIdent("Promise")) return;
    const executor = call.args().first(Expr);
    if (executor === null) return;
    if (executor.asFn()?.isAsync() !== true || !isGlobalByName(callee)) return;
    const start = executor.span().start;
    const gone = pinned(
      cx
        .report(Span.new(start, (start + ("async".length >>> 0)) >>> 0), ASYNC)
        .hint("If it throws, the promise never settles. Await outside new Promise()."),
    );
    gone.drop();
  }
}

const ASYNC: Message = Message.new("async", "Promise executor functions should not be async.");
