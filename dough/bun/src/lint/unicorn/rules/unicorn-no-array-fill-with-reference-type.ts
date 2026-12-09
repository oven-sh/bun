"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { getConstVariableInitializer, getInnerExpression, getMemberExpr, isMethodCall } from "../../oxlint/ast-util.ts";
import { isRegexpCallee } from "../../oxlint/regex-flags.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const FILL_BIT: u32 = bitOfName("fill");

/** Disallows using reference values as `Array#fill()` values. */
export class NoArrayFillWithReferenceType implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-array-fill-with-reference-type", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return NO_ARRAY_FILL_WITH_REFERENCE_TYPE_ON;
  }

  static new(given: Lasting<Json[]>): NoArrayFillWithReferenceType {
    return new NoArrayFillWithReferenceType();
  }

  narrow(file: File): On {
    if (mentionsBit(file, FILL_BIT)) return NO_ARRAY_FILL_WITH_REFERENCE_TYPE_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoArrayFillWithReferenceType>>): void {
    const call = e.asCall();
    if (!(call !== null && !call.isOptional())) return;
    if (!isMethodCall(call, null, ["fill"], 1, null)) return;
    const memberExpr = getMemberExpr(call.callee());
    if (memberExpr === null || memberExpr.isOptional()) return;
    const fillValue = call.args().first(Expr);
    if (!(fillValue !== null && fillValue.tag() !== ExprTag.Spread)) return;
    if (
      isReferenceExpression(fillValue) ||
      isSomeAnd(getConstVariableInitializer(getInnerExpression(fillValue)), constVariableInitializer =>
        isReferenceExpression(constVariableInitializer),
      )
    ) {
      cx.report(fillValue.outerSpan(), NO_REFERENCE_FILL_VALUE).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_REFERENCE_FILL_VALUE: Message = Message.new("", "Do not use a reference value as the fill value.");

function isReferenceExpression(fillValue: Expr): boolean {
  const kind = getInnerExpression(fillValue).kind();
  if (kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Class) return true;
  if (kind.kind === ExprKindTag.New) {
    const new_ = kind.value;
    return !isRegexpCallee(getInnerExpression(new_.callee()));
  }
  return false;
}

const NO_ARRAY_FILL_WITH_REFERENCE_TYPE_ON: Pinned<On> = On.new().methodCalls(["fill"]);
