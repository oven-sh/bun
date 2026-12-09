"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { asMemberExpression, asMethodDefinition, asObjectProperty, staticPropertyName } from "../../oxlint/ast-util.ts";
import { isJsx } from "../react.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { estreeTypeName } from "../../utils/estree-compat.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const IS_MOUNTED_BIT: u32 = bitOfName("isMounted");
const IS_MOUNTED_BIT_2: u32 = bitOfName("#isMounted");

/** Disallow usage of isMounted */
export class NoIsMounted implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-is-mounted", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): NoIsMounted {
    return new NoIsMounted();
  }

  start(file: File): Pinned<AncestorMemo<true>> | null {
    // oxlint only checks files that can contain JSX, and skips `this.#isMounted()`.
    const isCandidate = file.language.isOxlint
      ? isJsx(file) && mentionsBit(file, IS_MOUNTED_BIT)
      : mentionsBit(file, IS_MOUNTED_BIT) || mentionsBit(file, IS_MOUNTED_BIT_2);
    return isCandidate ? AncestorMemo.default<true>() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoIsMounted, Pinned<AncestorMemo<true>>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const callee = e.callee();
    if (callee === null) return;
    // oxlint accepts `this["isMounted"]` but not `this[isMounted]`. Its AST has a node for parentheses.
    if (isOxlint) {
      const member = asMemberExpression(callee);
      const name = member !== null ? staticPropertyName(member) : null;
      if (!(name !== null && name.is("isMounted"))) return;
    } else if (!isMemberCalled(callee, "isMounted")) return;
    const calleeObject = callee.object();
    if (!(calleeObject !== null && calleeObject.tag() === ExprTag.This && !(isOxlint && calleeObject.isParenthesized()))) return;
    if (
      cx.state.find({ kind: NodeKind.Expr, value: e }, (given: Node, parent: Node): true | null => {
        let holds: boolean;
        if (isOxlint) {
          // oxlint doesn't count a pattern's property.
          holds = asObjectProperty(parent) !== null || asMethodDefinition(parent) !== null;
        } else {
          const typeName = estreeTypeName(parent);
          if (typeName === "Property" || typeName === "MethodDefinition") holds = true;
          else holds = false;
        }
        return holds ? true : null;
      }) === null
    ) {
      return;
    }
    // oxlint reports the call.
    if (isOxlint) cx.report(e, OXLINT).drop();
    else cx.report(callee, NO_IS_MOUNTED).drop();
  }
}

const NO_IS_MOUNTED: Message = Message.new("noIsMounted", "Do not use isMounted");
const OXLINT: Message = Message.new("", "Do not use `isMounted`.");
