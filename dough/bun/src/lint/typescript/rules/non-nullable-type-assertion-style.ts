"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { saturatingAddU32 } from "../../../../rust/integers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Fixable, Kind as LintRuleKind, Message, Meta, On, PRESETS_STYLISTIC_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isTypeFlagSet, isUnionType, unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { OperatorPrecedence, getOperatorPrecedence, operatorPrecedenceCmp, tsSyntaxKind } from "../../utils/ts-utils/precedence.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import {
  TYPE_FLAGS_ANY,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_TYPE_PARAMETER,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_UNKNOWN,
  type TypeFlags,
} from "../../../sema/check/services/vocabulary.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";

/** Enforce non-null assertions over explicit type assertions. */
export class NonNullableTypeAssertionStyle implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("non-nullable-type-assertion-style", LintRuleKind.Suggestion)
      .withFixable(Fixable.Code)
      .withPresets(PRESETS_STYLISTIC_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.As]);
  }

  static new(given: Lasting<Json[]>): NonNullableTypeAssertionStyle {
    return new NonNullableTypeAssertionStyle();
  }

  onExpr(node: Expr, cx: Pinned<Cx<NonNullableTypeAssertionStyle>>): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.As) return;
    const { expr, ty } = kind;
    const original = expr.ty();
    if (isLoose(original)) return;
    const asserted = ty.ty();
    if (isLoose(asserted)) return;
    if (!sameTypeWithoutNullish(asserted, original)) return;
    const gone = pinned(
      cx.report(node, PREFER_NON_NULL_ASSERTION).fix((fixer: File): Pinned<Fix> => {
        const precedence = getOperatorPrecedence(tsSyntaxKind(expr), SemaNodeKind.Unknown, false);
        // tsgolint 7.0 keeps the parentheses of `(a) as B` and the `<B>` of `<B>a`, because it only changes what
        // follows the operand.
        if (fixer.language.isOxlint) {
          const outer = expr.outerSpan();
          const end = Math.max(node.span().end, outer.end);
          // `a as B===c` must not become `a!===c`, which parses as `a !== =c`.
          const after = isText(slice(fixer, Span.new(end, saturatingAddU32(end, 1))), "=") ? letters("! ") : letters("!");
          if (expr.isParenthesized() || operatorPrecedenceCmp(precedence, OperatorPrecedence.Unary) > 0)
            return fixerReplace<Span, Bytes>(fixer, Span.new(outer.end, end), after);
          return fixerReplace<Span, Pinned<Buf>>(
            fixer,
            Span.new(outer.start, end),
            concat(letters("("), slice(fixer, outer), letters(")"), after),
          );
        }
        const x = operatorPrecedenceCmp(precedence, OperatorPrecedence.Unary) > 0;
        const text = x ? pinned(concat(expr.text(), letters("!"))) : pinned(concat(letters("("), expr.text(), letters(")!")));
        return fixerReplace<Expr, Pinned<Buf>>(fixer, node, text);
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_NON_NULL_ASSERTION: Message = Message.new(
  "preferNonNullAssertion",
  "Use a ! assertion to more succinctly remove null and undefined from the type.",
);

const NULLISH: TypeFlags = TYPE_FLAGS_NULL | TYPE_FLAGS_UNDEFINED;

function isLoose(ty: Type): boolean {
  return isTypeFlagSet(ty, TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN);
}

function couldBeNullish(ty: Type): boolean {
  if (!isSafeToRecurse(init())) return true;
  if (isTypeFlagSet(ty, TYPE_FLAGS_TYPE_PARAMETER)) {
    const constraint = ty.getConstraint();
    return constraint === null || couldBeNullish(constraint);
  }
  if (isUnionType(ty)) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (couldBeNullish(next)) {
        found = true;
        break;
      }
    }
    return found;
  }
  return isTypeFlagSet(ty, NULLISH);
}

function sameTypeWithoutNullish(asserted: Type, original: Type): boolean {
  const assertedTypes = unionConstituents(asserted);
  const originalTypes = unionConstituents(original);
  const iterator = pinned(originalTypes.iter());
  let count = 0;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isTypeFlagSet(next, NULLISH)) continue;
    count++;
  }
  if (count === originalTypes.len()) return false;
  const assertedTypesIterator = pinned(assertedTypes.iter());
  let found: boolean = true;
  for (let assertedType = assertedTypesIterator.next(); assertedType !== null; assertedType = assertedTypesIterator.next()) {
    let couldBeNullish2 = !couldBeNullish(assertedType);
    if (couldBeNullish2) {
      const iterator = pinned(originalTypes.iter());
      let holds: boolean = false;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (isTypeFlagSet(next, NULLISH)) continue;
        if (next.eq2(assertedType)) {
          holds = true;
          break;
        }
      }
      couldBeNullish2 = holds;
    }
    if (!couldBeNullish2) {
      found = false;
      break;
    }
  }
  if (!found) return false;
  const originalTypesIterator = pinned(originalTypes.iter());
  let holds: boolean = true;
  for (let next = originalTypesIterator.next(); next !== null; next = originalTypesIterator.next()) {
    if (isTypeFlagSet(next, NULLISH)) continue;
    if (!assertedTypes.contains(next)) {
      holds = false;
      break;
    }
  }
  return holds;
}
