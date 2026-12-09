"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Func, Param } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { ERR_OR_ERROR_BITS } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag, FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CALLBACK_OR_CB_BITS: Lasting<u32[]> = bitsOfNames(["callback", "cb"]);

/** Prefer `async`/`await` over callback functions for handling asynchronous code. */
export class PreferAwaitToCallbacks implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "prefer-await-to-callbacks", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]).funcs();
  }

  static new(given: Lasting<Json[]>): PreferAwaitToCallbacks {
    return new PreferAwaitToCallbacks();
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    const mentionsCallback = CALLBACK_OR_CB_BITS.some(x => mentionsBit(file, x));
    if (mentionsCallback || ERR_OR_ERROR_BITS.some(x => mentionsBit(file, x))) on = on.withExprs([ExprTag.Call]);
    if (mentionsCallback) on = on.funcs();
    return on.copy();
  }

  start(given: File): Pinned<AncestorMemo<true>> | null {
    return AncestorMemo.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferAwaitToCallbacks, Pinned<AncestorMemo<true>>>>): void {
    const call = e.asCall();
    if (call === null) return;
    const callee = call.callee();
    const calleeName = getInnerExpression(callee).asIdent();
    if (calleeName !== null && calleeName.isAny(["callback", "cb"])) {
      cx.report(e, PREFER_AWAIT_TO_CALLBACKS).drop();
      return;
    }
    const lastArg = call.args().last(Expr);
    if (lastArg === null) return;
    const fn = lastArg.asFn();
    const firstParam = fn !== null ? fn.params().first(Param) : null;
    if (!(firstParam !== null && !firstParam.isRest())) return;
    const ident = firstParam.pat().asIdent();
    if (!(ident !== null && ident.isAny(["err", "error"])) || lastArg.isParenthesized()) return;
    const member = !callee.isParenthesized() ? callee : null;
    const calleePropertyName = member !== null ? staticPropertyName(member) : null;
    if (calleePropertyName !== null && calleePropertyName.isAny(["on", "once", "addEventListener", "removeEventListener"])) return;
    const object2 = member !== null ? member.object() : null;
    const isLodash = object2 !== null && object2.asIdent()?.isAny(["_", "lodash", "underscore"]) === true && !object2.isParenthesized();
    const arguments_ = call.args().getLen(Expr);
    const callsArrayMethod =
      calleePropertyName !== null && calleePropertyName.isAny(ARRAY_METHODS) && (arguments_ === 1 || (arguments_ === 2 && isLodash));
    const isArrayMethod = calleeName !== null && calleeName.isAny(ARRAY_METHODS) && arguments_ === 2;
    if (callsArrayMethod || isArrayMethod) return;
    const isYieldOrAwait = (given: Node, ancestor: Node): true | null => {
      let holds: boolean = false;
      if (ancestor.kind === NodeKind.Expr) {
        const tag = ancestor.value.tag();
        if (tag === ExprTag.Yield || tag === ExprTag.Await) holds = true;
      }
      return holds ? true : null;
    };
    if (cx.state.find({ kind: NodeKind.Expr, value: e }, isYieldOrAwait) === null) {
      cx.report(lastArg, PREFER_AWAIT_TO_CALLBACKS).calledWith(e).drop();
    }
  }

  onFunc(func: Func, cx: Pinned<Cx<PreferAwaitToCallbacks, Pinned<AncestorMemo<true>>>>): void {
    // Not the signatures in an interface or a type.
    const kind = func.kind();
    let isFunction: boolean;
    switch (kind) {
      case FnKind.Decl:
      case FnKind.Expr:
      case FnKind.Arrow:
        isFunction = true;
        break;
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor: {
        const owner = func.owner();
        isFunction = !(owner.kind === NodeKind.Member && owner.value.isSignature());
        break;
      }
      default:
        isFunction = false;
    }
    if (isFunction) {
      const iterator = pinned(func.params().iter());
      let param: Param | null = null;
      for (let next = iterator.nextBack(Param); next !== null; next = iterator.nextBack(Param)) {
        if (!next.isRest()) {
          param = next;
          break;
        }
      }
      if (param !== null) {
        const ident = param.pat().asIdent();
        if (ident !== null && ident.isAny(["callback", "cb"])) cx.report(param, PREFER_AWAIT_TO_CALLBACKS).drop();
      }
    }
  }
}

const PREFER_AWAIT_TO_CALLBACKS: Message = Message.new("", "Prefer `async`/`await` to the callback pattern");
const ARRAY_METHODS: Lasting<string[]> = ["map", "every", "forEach", "some", "find", "filter"];
