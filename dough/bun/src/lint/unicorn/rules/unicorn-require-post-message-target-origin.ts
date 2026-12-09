"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter } from "../../fix.ts";
import { getMemberExpr, isComputed, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { Chain, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce using the `targetOrigin` argument with `window.postMessage()`. */
export class RequirePostMessageTargetOrigin implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "require-post-message-target-origin", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["postMessage"]);
  }

  static new(given: Lasting<Json[]>): RequirePostMessageTargetOrigin {
    return new RequirePostMessageTargetOrigin();
  }

  start(file: File): Name | null {
    return findName(file, "postMessage");
  }

  onExpr(e: Expr, cx: Pinned<Cx<RequirePostMessageTargetOrigin, Name>>): void {
    const call = e.asCall();
    if (call === null) return;
    const memberExpr = getMemberExpr(call.callee());
    const member = memberExpr !== null ? memberExpr.asDot() : null;
    if (!(member !== null && member[1].name.eq2(cx.state))) return;
    const [obj, , chain] = member;
    if (call.args().getLen(Expr) !== 1 || call.isOptional()) return;
    const message = call.args().first(Expr);
    if (!(message !== null && message.tag() !== ExprTag.Spread)) return;
    if ((chain === Chain.Start && obj.tag() !== ExprTag.Ident) || isMessagePortExpression(obj)) return;
    const end = Span.empty(message.outerSpan().end);
    const gone = pinned(
      cx.report(end, MISSING_TARGET_ORIGIN).suggest(MISSING_TARGET_ORIGIN, (fixer: File): Pinned<Fix> => {
        const ident = obj.asIdent();
        const name = ident !== null && !obj.isParenthesized() ? ident : null;
        const window = name !== null ? name.bytes() : letters("self");
        return fixerInsertAfter<Span, Pinned<Buf>>(fixer, end, concat(letters(", "), window, letters(".location.origin")));
      }),
    );
    gone.drop();
  }
}

const MISSING_TARGET_ORIGIN: Message = Message.new("", "Missing the `targetOrigin` argument.");

/** `port`, `channel.port1`, `event.ports[0]`, and any property of one of those. */
function isMessagePortExpression(e: Expr): boolean {
  let current = e;
  for (;;) {
    if (current.asIdent()?.isAny(["port", "port1", "port2", "messagePort"]) === true) return true;
    const memberExpr = getMemberExpr(current);
    if (memberExpr === null) return false;
    const f = (it: Expr): [Expr, Expr] | null => {
      const object2 = it.object();
      if (object2 === null) return null;
      return [it, object2];
    };
    const expr = f(memberExpr);
    if (expr === null) return false;
    const [member, object] = expr;
    const all: Lasting<string[]> = ["port1", "port2"];
    const names = all;
    if (staticPropertyName(member)?.isAny(names) === true) return true;
    let computed = isComputed(member);
    if (computed) {
      const member = getMemberExpr(object);
      if (member !== null) {
        const all: Lasting<string[]> = ["ports"];
        computed = staticPropertyName(member)?.isAny(all) === true;
      } else {
        computed = false;
      }
    }
    if (computed) return true;
    current = object;
  }
}
