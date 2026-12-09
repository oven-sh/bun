"use on demand";
"use among threads";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { callExprMethodCalleeInfo, getMemberExpr, isComputed, isMethodCall } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const REMOVE_CHILD_BIT: u32 = bitOfName("removeChild");

/** Prefers the use of `child.remove()` over `parentNode.removeChild(child)`. */
export class PreferDomNodeRemove implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-dom-node-remove", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return PREFER_DOM_NODE_REMOVE_ON;
  }

  static new(given: Lasting<Json[]>): PreferDomNodeRemove {
    return new PreferDomNodeRemove();
  }

  narrow(file: File): On {
    if (mentionsBit(file, REMOVE_CHILD_BIT)) return PREFER_DOM_NODE_REMOVE_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferDomNodeRemove>>): void {
    const call = e.asCall();
    if (!(call !== null && !call.isOptional())) return;
    if (isMethodCall(call, null, ["removeChild"], 1, 1)) {
      const member = getMemberExpr(call.callee());
      if (member !== null && !isComputed(member)) {
        const memberObject = member.object();
        if (!(memberObject !== null && isNonDomNode(memberObject))) {
          const it = call.args().first(Expr);
          if (it !== null && it.tag() !== ExprTag.Spread && !isNonDomNode(it)) {
            const exprMethodCalleeInfo = callExprMethodCalleeInfo(call);
            if (exprMethodCalleeInfo !== null) {
              const span = exprMethodCalleeInfo[0];
              cx.report(span, PREFER_DOM_NODE_REMOVE).drop();
            }
          }
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_DOM_NODE_REMOVE: Message = Message.new("", "Prefer `childNode.remove()` over `parentNode.removeChild(childNode)`.");

/** True for an expression that can never be a DOM node. */
function isNonDomNode(e: Expr): boolean {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Array:
    case ExprKindTag.Fn:
    case ExprKindTag.Class:
    case ExprKindTag.Object:
    case ExprKindTag.Template:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
    case ExprKindTag.String:
      return true;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Void) return true;
      break;
    case ExprKindTag.Ident:
      return kind.value.is("undefined");
  }
  return false;
}

const PREFER_DOM_NODE_REMOVE_ON: Pinned<On> = On.new().methodCalls(["removeChild"]);
