"use on demand";
"use among threads";
import { concat } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { endOfTokenBefore, slice } from "../../ast/index.ts";
import { TypeNode } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerRemove } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { typesGetAccessedPropertyName } from "../../types/index.ts";
import { intersectionConstituents, unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isStaticMemberAccessOfValue_ExprExprStr } from "../../utils/ts-utils/member-access.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce using type parameter when calling `Array#reduce` instead of using a type assertion. */
export class PreferReduceTypeParameter implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-reduce-type-parameter", Kind.Problem)
      .withFixable(Fixable.Code)
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): PreferReduceTypeParameter {
    return new PreferReduceTypeParameter();
  }

  onExpr(node: Expr, cx: Pinned<Cx<PreferReduceTypeParameter>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.Call) return;
    const call = kind.value;
    const secondArg = call.args().get(1, Expr);
    if (secondArg === null) return;
    // `assertedType` is `null` for `as const`, where the asserted type is the expression's own type.
    let expression: Expr;
    const secondArgKind = secondArg.kind();
    let typeAnnotation: Span;
    let assertedType: TypeNode | null;
    if (secondArgKind.kind === ExprKindTag.As) {
      const { expr, ty } = secondArgKind;
      expression = expr;
      typeAnnotation = ty.span();
      assertedType = ty;
    } else if (secondArgKind.kind === ExprKindTag.AsConst) {
      const expr = secondArgKind.value;
      const keyword = secondArg.constKeywordSpan();
      if (keyword !== null) {
        expression = expr;
        typeAnnotation = keyword;
        assertedType = null;
      } else {
        return;
      }
    } else {
      return;
    }
    const expression2 = expression;
    const typeAnnotation22 = typeAnnotation;
    const assertedType2 = assertedType;
    const callee = call.callee();
    // ESLint wraps the callee of `(a?.reduce)()` in a `ChainExpression`.
    if (callee.isChainRoot()) return;
    const calleeKind = callee.kind();
    if (!(calleeKind.kind === ExprKindTag.Dot || calleeKind.kind === ExprKindTag.Index)) return;
    const obj = calleeKind.obj;
    const isOxlint = cx.base.file.language.isOxlint;
    if (isOxlint) {
      // tsgolint uses the checker's `getAccessedPropertyName`.
      // Not `(a?.reduce)(f, x)`, where the parentheses end the chain.
      if (!(
        !callee.isChainRoot() &&
        isSomeAnd(typesGetAccessedPropertyName(callee.file, callee), accessedPropertyName => isText(accessedPropertyName, "reduce"))
      ))
        return;
    } else if (!isStaticMemberAccessOfValue_ExprExprStr(callee, ["reduce"])) return;
    // The fix would be a type error.
    const isAssertionNecessary = assertedType2 !== null && !expression2.ty().isAssignableTo(assertedType2.ty());
    if (isAssertionNecessary || !isArrayType(getConstrainedTypeAtLocation(obj))) return;
    const gone = pinned(
      cx.report(secondArg, PREFER_TYPE_PARAMETER).fix((fixer: File): Pinned<Vec<Pinned<Fix>>> => {
        const outer = secondArg.span();
        let fixes: Pinned<Vec<Pinned<Fix>>>;
        let typeAnnotation: Span;
        if (isOxlint) {
          // tsgolint produces `reduce<const>(..)`, which doesn't parse.
          if (assertedType2 === null) return new Vec<Pinned<Fix>>();
          // In tsgolint a node starts where the previous token ends, and parentheses are nodes. So it removes
          // `<T>` starting at the end of the previous token, or everything from the end of the operand to the end
          // of `as T`.
          const inner = expression2.outerSpan();
          let typeAnnotation2 = assertedType2.outerSpan();
          const next = endOfTokenBefore(fixer, typeAnnotation2.start);
          typeAnnotation2 = typeAnnotation2.withStart(next);
          const isAngleBracketAssertion = secondArg.isAngleBracketAssertion();
          let assertion: Span;
          if (isAngleBracketAssertion) {
            const greaterThanEnd = endOfTokenBefore(fixer, inner.start);
            assertion = Span.new(endOfTokenBefore(fixer, outer.start), greaterThanEnd);
          } else {
            assertion = Span.new(inner.end, typeAnnotation2.end);
          }
          fixes = vecOf([pinned(fixerRemove(fixer, assertion))]);
          typeAnnotation = typeAnnotation2;
        } else {
          const inner = expression2.span();
          const fixes2 = pinned(
            vecOf([
              pinned(fixerRemove(fixer, Span.new(outer.start, inner.start))),
              pinned(fixerRemove(fixer, Span.new(inner.end, outer.end))),
            ]),
          );
          fixes = fixes2;
          typeAnnotation = typeAnnotation22;
        }
        if (call.typeArgs().isEmpty(TypeNode)) {
          const typeArgument = pinned(concat(letters("<"), slice(fixer, typeAnnotation), letters(">")));
          fixes.push(fixerInsertAfter(fixer, callee, typeArgument));
        }
        return fixes;
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_TYPE_PARAMETER: Message = Message.new(
  "preferTypeParameter",
  "Unnecessary assertion: Array#reduce accepts a type parameter for the default value.",
);

function isArrayType(ty: Type): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = true;
  for (let unionPart = iterator.next(); unionPart !== null; unionPart = iterator.next()) {
    const iterator2 = pinned(intersectionConstituents(unionPart).iter());
    let holds: boolean = true;
    for (let t = iterator2.next(); t !== null; t = iterator2.next()) {
      if (!(t.isArrayType() || t.isTupleType())) {
        holds = false;
        break;
      }
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}
