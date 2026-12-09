"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { isPromiseWithContext } from "../oxlint/promise.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { THEN_OR_CATCH_ETC_BITS } from "../../tables.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer `await` to `then()`/`catch()`/`finally()` for reading Promise values. */
export class PreferAwaitToThen implements Value {
  constructor(readonly strict: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "prefer-await-to-then", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["then", "catch", "finally"]);
  }

  static new(options: Lasting<Json[]>): PreferAwaitToThen {
    "use inline";
    return new PreferAwaitToThen(objectBoolOr(optionsObject(options, 0), "strict", false));
  }

  start(file: File): Pinned<AncestorMemo<true>> | null {
    return THEN_OR_CATCH_ETC_BITS.some(x => mentionsBit(file, x)) ? AncestorMemo.default<true>() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferAwaitToThen, Pinned<AncestorMemo<true>>>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    if (isPromiseWithContext(callExpr)?.isAny(["then", "catch", "finally"]) !== true) return;
    // In oxlint's AST parentheses and an optional chain are nodes in between.
    const parent = e.parent();
    if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Return && !e.isParenthesized() && !e.isChainRoot()) return;
    const isYieldOrAwait = (given: Node, ancestor: Node): true | null => {
      let holds: boolean = false;
      if (ancestor.kind === NodeKind.Expr) {
        const tag = ancestor.value.tag();
        if (tag === ExprTag.Yield || tag === ExprTag.Await) holds = true;
      }
      return holds ? true : null;
    };
    if (!this.strict && cx.state.find({ kind: NodeKind.Expr, value: e }, isYieldOrAwait) !== null) return;
    const callee = callExpr.callee();
    const propertyInfo = staticPropertyInfo(callee);
    const property = propertyInfo !== null && !callee.isParenthesized() ? propertyInfo : null;
    cx.report(property !== null ? property[0] : e.span(), PREFER_AWAIT_TO_THEN).drop();
  }
}

const PREFER_AWAIT_TO_THEN: Message = Message.new("", "Prefer await to then()/catch()/finally()");
