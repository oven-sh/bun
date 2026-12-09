"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { numberIsFinite } from "../../../../rust/formatting.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Ident, Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, getMemberExpr } from "../../oxlint/ast-util.ts";
import { isSameInnerExpression } from "../../oxlint/same-expression.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow confusing uses of `Array#with()`. */
export class NoConfusingArrayWith implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-confusing-array-with", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["with"]);
  }

  static new(given: Lasting<Json[]>): NoConfusingArrayWith {
    return new NoConfusingArrayWith();
  }

  start(file: File): Name | null {
    return findName(file, "with");
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoConfusingArrayWith, Name>>): void {
    const call = e.asCall();
    if (call === null) return;
    const member = getMemberExpr(call.callee());
    if (member === null) return;
    const memberName = member.memberName();
    if (memberName === null || !memberName.name.eq2(cx.state) || call.isOptional()) return;
    const property = plainMemberName(member);
    if (property === null) return;
    const object = member.object();
    const index = call.args().first(Expr);
    if (!(object !== null && index !== null)) return;
    if (!property.name.is("with") || index.tag() === ExprTag.Spread) return;
    const it = getStaticNumberValue(index);
    if (it !== null && numberIsFinite(+it) && Math.trunc(+it) < 0) {
      cx.report(property, NEGATIVE_INDEX).drop();
      return;
    }
    if (isLengthMemberFor(index, object)) cx.report(property, LENGTH_INDEX).drop();
  }
}

const NEGATIVE_INDEX: Message = Message.new("", "Avoid using a negative index with `Array#with()`.");
const LENGTH_INDEX: Message = Message.new("", "Avoid using `.length` as the index in `Array#with()`.");

/** The `name` in `a.name`, but not in `a?.name`, `a.#name` or `a["name"]`. */
function plainMemberName(member: Expr): Ident | null {
  "use inline";
  const memberName = member.memberName();
  return memberName !== null && !member.isOptional() && !member.isPrivateMember() ? memberName : null;
}

function getStaticNumberValue(expression: Expr): number | null {
  let at = expression;
  let isNegated: boolean = false as boolean;
  for (;;) {
    const kind = getInnerExpression(at).kind();
    switch (kind.kind) {
      case ExprKindTag.Number: {
        const value = kind.value;
        return isNegated ? -value : value;
      }
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Plus) {
          at = kind.operand;
          continue;
        }
        if (kind.op === UnOp.Minus) {
          const operand = kind.operand;
          const next = !isNegated;
          at = operand;
          isNegated = next;
          continue;
        }
        break;
    }
    return null;
  }
}

function isLengthMemberFor(index: Expr, object: Expr): boolean {
  const member = getMemberExpr(index);
  return (
    member !== null &&
    plainMemberName(member)?.name.is("length") === true &&
    isSomeAnd(member.object(), object2 => isSameInnerExpression(object2, object))
  );
}
