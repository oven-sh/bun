"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertBefore } from "../../fix.ts";
import { getInnerExpression, getMemberExpr, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isDecorator } from "../unicorn.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule makes sure you always use `new` when throwing an error. */
export class ThrowNewError implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "throw-new-error", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): ThrowNewError {
    return new ThrowNewError();
  }

  onExpr(e: Expr, cx: Pinned<Cx<ThrowNewError>>): void {
    const callee = e.callee();
    if (callee === null) return;
    const ident = callee.asIdent();
    let name: Name | null;
    if (ident !== null) {
      name = ident;
    } else {
      const memberName = callee.memberName();
      name = memberName !== null ? memberName.name : null;
    }
    if (name === null) return;
    const bytes = name.bytes();
    if (
      !(
        (bytes.length >= 6 &&
          bytes[0] >= ch("A") &&
          bytes[0] <= ch("Z") &&
          bytes[bytes.length - 5] === ch("E") &&
          bytes[bytes.length - 4] === ch("r") &&
          bytes[bytes.length - 3] === ch("r") &&
          bytes[bytes.length - 2] === ch("o") &&
          bytes[bytes.length - 1] === ch("r")) ||
        isText(bytes, "Error")
      ) ||
      (callee.tag() === ExprTag.Dot && (callee.isPrivateMember() || callee.isChainRoot())) ||
      isDataTaggedError(callee) ||
      isDecorator(e)
    )
      return;
    const report = pinned(cx.report(e, THROW_NEW_ERROR));
    let reportLives = true;
    try {
      // `class A extends B.CError() {}`
      if (e.isParenthesized() || e.parent().kind !== NodeKind.Class) {
        reportLives = false;
        report.fix(fixer => pinned(fixerInsertBefore(fixer, e, "new "))).drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const THROW_NEW_ERROR: Message = Message.new("", "Require `new` when throwing an error.");

/** `Data.TaggedError` */
function isDataTaggedError(callee: Expr): boolean {
  const member = getMemberExpr(callee);
  return (
    member !== null &&
    staticPropertyName(member)?.is("TaggedError") === true &&
    isSomeAnd(member.object(), object2 => getInnerExpression(object2).isIdent("Data"))
  );
}
