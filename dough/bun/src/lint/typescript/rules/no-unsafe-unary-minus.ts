"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import {
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_BIG_INT_LIKE,
  TYPE_FLAGS_NEVER,
  TYPE_FLAGS_NUMBER_LIKE,
} from "../../../sema/check/services/vocabulary.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require unary negation to take a number. */
export class NoUnsafeUnaryMinus implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unsafe-unary-minus", Kind.Problem).withPresets(PRESETS_RECOMMENDED_TYPE_CHECKED).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Unary]);
  }

  check(node: Expr, cx: Pinned<Cx<NoUnsafeUnaryMinus>>): void {
    const kind = node.kind();
    if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus)) return;
    const argType = getConstrainedTypeAtLocation(kind.operand);
    const allowed = TYPE_FLAGS_ANY | TYPE_FLAGS_NEVER | TYPE_FLAGS_BIG_INT_LIKE | TYPE_FLAGS_NUMBER_LIKE;
    const iterator = pinned(unionConstituents(argType).iter());
    let part: Type | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!next.hasFlags(allowed)) {
        part = next;
        break;
      }
    }
    if (part === null) return;
    // tsgolint's message has the first union part that isn't a number or bigint, typescript-eslint's has the whole
    // type.
    const reported = cx.base.file.language.isOxlint ? part : argType;
    cx.report(node, UNARY_MINUS).data<Pinned<Buf>>("type", reported.toText()).drop();
  }

  static new(given: Lasting<Json[]>): NoUnsafeUnaryMinus {
    return new NoUnsafeUnaryMinus();
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnsafeUnaryMinus>>): void {
    this.check(node, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const UNARY_MINUS: Message = Message.new(
  "unaryMinus",
  "Argument of unary negation should be assignable to number | bigint but is {{type}} instead.",
);
