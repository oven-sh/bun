"use on demand";
"use among threads";
import { Expr } from "../../ast/expr.ts";
import { Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { isPromise } from "../oxlint/promise.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const FINALLY_BIT: u32 = bitOfName("finally");

/** Disallow return statements in a `finally()` callback of a promise. */
export class NoReturnInFinally implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "no-return-in-finally", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["finally"]);
  }

  static new(given: Lasting<Json[]>): NoReturnInFinally {
    return new NoReturnInFinally();
  }

  start(file: File): true | null {
    return mentionsBit(file, FINALLY_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoReturnInFinally>>): void {
    const it = e.asCall();
    const callExpr = it !== null ? (isPromise(it)?.is("finally") === true ? it : null) : null;
    if (callExpr === null) return;
    for (const arg of callExpr.args().each(Expr)) {
      if (arg.isParenthesized()) continue;
      const fn = arg.asFn();
      if (fn === null) continue;
      const statements = fn.bodyStatements();
      if (statements === null) continue;
      // Only the first `return`, and only those directly in the body.
      const returnStmt = statements.find(Stmt, stmt => stmt.tag() === StmtTag.Return);
      if (returnStmt !== null) cx.report(returnStmt, NO_RETURN_IN_FINALLY).drop();
    }
  }
}

const NO_RETURN_IN_FINALLY: Message = Message.new("", "Don't return in a finally callback");
