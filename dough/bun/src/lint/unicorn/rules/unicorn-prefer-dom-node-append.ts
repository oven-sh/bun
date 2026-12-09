"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace2 } from "../../fix.ts";
import { getMemberExpr } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { isExpressionStatement } from "../unicorn.ts";
import { isVisiblyDomNode } from "../../utils/visible.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const APPEND_CHILD_BIT: u32 = bitOfName("appendChild");

/** Enforces the use of, for example, `document.body.append(div);` over `document.body.appendChild(div);` for DOM nodes. */
export class PreferDomNodeAppend implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-dom-node-append", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return PREFER_DOM_NODE_APPEND_ON;
  }

  static new(given: Lasting<Json[]>): PreferDomNodeAppend {
    return new PreferDomNodeAppend();
  }

  narrow(file: File): On {
    if (mentionsBit(file, APPEND_CHILD_BIT)) return PREFER_DOM_NODE_APPEND_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferDomNodeAppend>>): void {
    const callExpr = e.asCall();
    if (callExpr !== null && callExpr.args().getLen(Expr) === 1 && !callExpr.isOptional()) {
      const memberExpr = getMemberExpr(callExpr.callee());
      const exprKind = memberExpr !== null ? memberExpr.kind() : null;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Dot) {
        const { obj, name } = exprKind;
        if (name.name.is("appendChild")) {
          const args = callExpr.args().first(Expr);
          if (args !== null && args.tag() !== ExprTag.Spread) {
            // `appendChild` returns the child, but `append` returns `undefined`. And an XML library's nodes may not
            // have an `append` method.
            const gone = pinned(
              cx.report(name, PREFER_DOM_NODE_APPEND).fixWhereSafe(
                () => isExpressionStatement(e) && isVisiblyDomNode(obj),
                fixer => pinned(fixerReplace2(fixer, name, "append")),
              ),
            );
            gone.drop();
          }
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_DOM_NODE_APPEND: Message = Message.new("", "Prefer `Node#append()` over `Node#appendChild()` for DOM nodes.");
const PREFER_DOM_NODE_APPEND_ON: Pinned<On> = On.new().methodCalls(["appendChild"]);
