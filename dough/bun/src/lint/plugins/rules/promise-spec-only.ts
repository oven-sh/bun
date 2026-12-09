"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { Vec, mappedList } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { PROMISE_STATIC_METHODS } from "../oxlint/promise.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import { PROMISE_BIT } from "../../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow use of non-standard Promise static methods. */
export class SpecOnly implements Value {
  constructor(readonly allowedMethods: Pinned<Vec<string>>) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Promise, "spec-only", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index]);
  }

  static new(options: Lasting<Json[]>): SpecOnly {
    return new SpecOnly(mappedList<string, string>(objectStrings(optionsObject(options, 0), "allowedMethods").all(), item => item));
  }

  start(file: File): Name | null {
    return mentionsBit(file, PROMISE_BIT) ? fileNameOf(file, "Promise") : null;
  }

  onExpr(memberExpr: Expr, cx: Pinned<Cx<SpecOnly, Name>>): void {
    const promise = cx.state;
    const memberExprObject = memberExpr.object();
    if (memberExprObject === null) return;
    const ident = getInnerExpression(memberExprObject).asIdent();
    if (!(ident !== null && ident.eq2(promise))) return;
    const name = staticPropertyName(memberExpr);
    const index = memberExpr.index();
    let propName: Bytes;
    if (name !== null) {
      propName = name.bytes();
    } else if (name === null && index !== null && index.tag() === ExprTag.Regex && !index.isParenthesized()) {
      // For `Promise[/a/]` oxlint uses `/a/` as the name.
      propName = index.text();
    } else {
      return;
    }
    const holds = !PROMISE_STATIC_METHODS.some(x => isText(propName, x)) && !this.allowedMethods.all().some(x => isText(propName, x));
    if (holds && !memberExpr.isJsxTagName() && !memberExpr.isInTypeQuery()) {
      cx.report(memberExpr, SPEC_ONLY).data("prop_name", propName).drop();
    }
  }
}

const SPEC_ONLY: Message = Message.new("", "Avoid using non-standard `Promise.{{prop_name}}` method.");
