"use on demand";
"use among threads";
import { FnBodyKind } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Ident, Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { getMemberExpr } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** It warns when you use a non-function value as the second argument of `removeEventListener`. */
export class NoInvalidRemoveEventListener implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-invalid-remove-event-listener", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["removeEventListener"]);
  }

  static new(given: Lasting<Json[]>): NoInvalidRemoveEventListener {
    return new NoInvalidRemoveEventListener();
  }

  start(file: File): Name | null {
    return findName(file, "removeEventListener");
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoInvalidRemoveEventListener, Name>>): void {
    const call = e.asCall();
    if (call === null) return;
    const memberName = call.callee().memberName();
    if (memberName !== null && !memberName.name.eq2(cx.state)) return;
    const listener = call.args().get(1, Expr);
    if (listener === null) return;
    if (call.isOptional() || listener.isParenthesized()) return;
    const kind = listener.kind();
    let isInvalid: boolean;
    if (kind.kind === ExprKindTag.Fn) {
      isInvalid = true;
    } else if (kind.kind === ExprKindTag.Call && !listener.isChainRoot()) {
      const bound = kind.value;
      isInvalid = staticMemberName(bound.callee())?.name.is("bind") === true;
    } else {
      isInvalid = false;
    }
    if (isInvalid) {
      const name = staticMemberName(call.callee());
      if (name !== null && name.name.is("removeEventListener")) {
        const args = call.args().first(Expr);
        if (args !== null && args.tag() !== ExprTag.Spread) {
          // For a long function, only its head.
          const kind = listener.kind();
          let listenerSpan: Span;
          if (kind.kind === ExprKindTag.Fn && listener.span().len() > 20) {
            const func = kind.value;
            const body = func.body();
            let end: u32 | null;
            if (!func.isArrow()) {
              const paramsSpan = func.paramsSpan();
              end = paramsSpan !== null ? paramsSpan.end : null;
            } else if (body.kind === FnBodyKind.Expr) {
              end = body.value.outerSpan().start;
            } else {
              const bodySpan = func.bodySpan();
              end = bodySpan !== null ? bodySpan.start : null;
            }
            const whole = listener.span();
            listenerSpan = Span.new(whole.start, end ?? whole.end);
          } else {
            listenerSpan = listener.span();
          }
          cx.report(name, INVALID_CALL)
            .firstLabel_2("`removeEventListener` called here.")
            .label(listenerSpan, "Invalid argument here")
            .drop();
        }
      }
    }
  }
}

const INVALID_CALL: Message = Message.new("", "Invalid `removeEventListener` call.");

/** The name token in `a.name`, but not in `a.#name`. */
function staticMemberName(callee: Expr): Ident | null {
  const memberExpr = getMemberExpr(callee);
  if (!(memberExpr !== null && !memberExpr.isPrivateMember())) return null;
  return memberExpr.memberName();
}
