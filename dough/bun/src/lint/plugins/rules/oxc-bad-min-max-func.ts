"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { numberMax, numberMin, shownFloat64 } from "../../../../rust/formatting.ts";
import { debugFloat } from "../../../../rust/texts.ts";
import { pinned } from "../../../../rust/vec.ts";
import { floatOf } from "dough";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { getMemberExpr, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { Chain } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const MATH_BIT: u32 = bitOfName("Math");
const MIN_BIT: u32 = bitOfName("min");
const MAX_BIT: u32 = bitOfName("max");

/**
 * Checks whether the clamp function `Math.min(Math.max(x, y), z)` always evaluates to a constant result because the arguments are
 * in the wrong order.
 */
export class BadMinMaxFunc implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "bad-min-max-func", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["min", "max"]);
  }

  static new(given: Lasting<Json[]>): BadMinMaxFunc {
    return new BadMinMaxFunc();
  }

  start(file: File): true | null {
    return (mentionsBit(file, MATH_BIT) && mentionsBit(file, MIN_BIT) && mentionsBit(file, MAX_BIT)) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<BadMinMaxFunc>>): void {
    const call = e.asCall();
    if (call === null) return;
    const outMinMax = minMax(call);
    if (outMinMax === null) return;
    // In oxlint's AST an optional chain isn't a call.
    for (const it of call.args().each(Expr)) {
      if (!(!it.isParenthesized() && it.chain() === Chain.No)) continue;
      const call2 = it.asCall();
      if (call2 === null) continue;
      const innerMinMax = minMax(call2);
      if (innerMinMax === null) continue;
      let constantResult: number;
      if (outMinMax.kind === MinMaxKind.Max && innerMinMax.kind === MinMaxKind.Min && outMinMax.value > innerMinMax.value) {
        constantResult = outMinMax.value;
      } else if (outMinMax.kind === MinMaxKind.Min && innerMinMax.kind === MinMaxKind.Max && outMinMax.value < innerMinMax.value) {
        constantResult = outMinMax.value;
      } else {
        continue;
      }
      const constantResult2 = constantResult;
      const gone = pinned(
        cx
          .report(e, BAD_MIN_MAX_FUNC)
          .helpWith(
            () =>
              `This evaluates to ${debugFloat(shownFloat64(constantResult2, null))} because of the incorrect \`Math.min\`/\`Math.max\` combination`,
          ),
      );
      gone.drop();
    }
  }
}

const BAD_MIN_MAX_FUNC: Message = Message.new("", "Math.min and Math.max combination leads to constant result");

const enum MinMaxKind {
  Min,
  Max,
}
type MinMax = { readonly kind: MinMaxKind.Min; readonly value: number } | { readonly kind: MinMaxKind.Max; readonly value: number };

/** Returns whether the call is `Math.min` or `Math.max`, with its result over the arguments that are numbers. */
function minMax(call: Call): MinMax | null {
  const member = getMemberExpr(call.callee());
  if (member === null) return null;
  const memberObject = member.object();
  if (!(memberObject !== null && memberObject.isIdent("Math") && !memberObject.isParenthesized())) return null;
  const iterator: Pinned<Iter<Expr>> = call.args().iter();
  const propertyName = staticPropertyName(member);
  if (propertyName === null) return null;
  const bytes = propertyName.bytes();
  if (isText(bytes, "max")) {
    let sum = floatOf(0xfff0000000000000n);
    for (let it: Expr | null = iterator.next(Expr); it !== null; it = iterator.next(Expr)) {
      if (it.isParenthesized()) continue;
      const kind = it.kind();
      const x = kind.kind === ExprKindTag.Number ? kind.value : null;
      if (x === null) continue;
      sum = numberMax(+sum, +x);
    }
    return { kind: MinMaxKind.Max, value: sum };
  }
  if (isText(bytes, "min")) {
    let sum = floatOf(0x7ff0000000000000n);
    for (let it = iterator.next(Expr); it !== null; it = iterator.next(Expr)) {
      if (it.isParenthesized()) continue;
      const kind = it.kind();
      const x = kind.kind === ExprKindTag.Number ? kind.value : null;
      if (x === null) continue;
      sum = numberMin(+sum, +x);
    }
    return { kind: MinMaxKind.Min, value: sum };
  }
  return null;
}
