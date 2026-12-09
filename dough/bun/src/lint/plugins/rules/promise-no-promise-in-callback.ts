"use on demand";
"use among threads";
import { type Func, Param } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { staticPropertyName } from "../../oxlint/ast-util.ts";
import { PROMISE_CALLS, isPromise } from "../oxlint/promise.ts";
import { THEN_OR_CATCH_ETC_BITS, ERR_OR_ERROR_BITS } from "./tables.ts";
import { Kind, Message, Meta, type On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows the use of Promises within error-first callback functions. */
export class NoPromiseInCallback implements Value {
  constructor(readonly exemptDeclarations: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "no-promise-in-callback", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return PROMISE_CALLS.copy();
  }

  static new(options: Lasting<Json[]>): NoPromiseInCallback {
    "use inline";
    return new NoPromiseInCallback(objectBoolOr(optionsObject(options, 0), "exemptDeclarations", false));
  }

  start(file: File): Pinned<AncestorMemo<true>> | null {
    return ERR_OR_ERROR_BITS.some(x => mentionsBit(file, x)) && THEN_OR_CATCH_ETC_BITS.some(x => mentionsBit(file, x))
      ? AncestorMemo.default<true>()
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoPromiseInCallback, Pinned<AncestorMemo<true>>>>): void {
    const self = this;
    const callExpr = e.asCall();
    if (!(callExpr !== null && isPromise(callExpr) !== null)) return;
    // A function that returns a promise is most likely part of a promise chain. In oxlint's AST parentheses and an
    // optional chain are nodes in between.
    const parent = e.parent();
    if (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Return && !e.isParenthesized() && !e.isChainRoot()) return;
    const isCallback = (given: Node, ancestor: Node): true | null => {
      if (ancestor.kind === NodeKind.Func) {
        const func = ancestor.value;
        if (isCallbackFunction(func, self.exemptDeclarations)) return true;
      }
      return null;
    };
    if (cx.state.find({ kind: NodeKind.Expr, value: e }, isCallback) !== null) {
      cx.report(callExpr.callee().outerSpan(), NO_PROMISE_IN_CALLBACK).drop();
    }
  }
}

const NO_PROMISE_IN_CALLBACK: Message = Message.new("", "Avoid using promises inside of callbacks.");

function isCallbackFunction(func: Func, exemptDeclarations: boolean): boolean {
  return (
    isErrorFirstCallback(func) && !(exemptDeclarations && func.kind() === FnKind.Decl && func.hasBody()) && !isWithinPromiseHandler(func)
  );
}

function isErrorFirstCallback(func: Func): boolean {
  const params = func.params().first(Param);
  const firstParameter = params !== null && !params.isRest() ? params : null;
  const name = firstParameter !== null ? firstParameter.pat().asIdent() : null;
  return name !== null && name.isAny(["err", "error"]);
}

/** True if it's an argument of `then` or `catch`. */
function isWithinPromiseHandler(func: Func): boolean {
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return false;
  const e = owner.value;
  const expr = nodeAsExpr(e.parent());
  const callExpr = expr !== null ? expr.asCall() : null;
  if (!(callExpr !== null && !e.isParenthesized())) return false;
  const callee = callExpr.callee();
  const calleeName = callee.asIdent() ?? staticPropertyName(callee);
  return !callee.eq2(e) && !callee.isParenthesized() && calleeName !== null && calleeName.isAny(["then", "catch"]);
}
