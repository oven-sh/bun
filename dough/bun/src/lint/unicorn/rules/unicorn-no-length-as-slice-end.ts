"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { asMemberExpression, getMemberExpr, staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { isSameExpression } from "../../oxlint/same-expression.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow using `length` as the end argument of a `slice` call. */
export class NoLengthAsSliceEnd implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-length-as-slice-end", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["slice"]);
  }

  static new(given: Lasting<Json[]>): NoLengthAsSliceEnd {
    return new NoLengthAsSliceEnd();
  }

  start(file: File): Name | null {
    "use inline";
    const name = findName(file, "slice");
    return name !== null && findName(file, "length") !== null ? name : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoLengthAsSliceEnd, Name>>): void {
    const callExpr = e.asCall();
    if (callExpr !== null && callExpr.args().getLen(Expr) === 2) {
      const memberName = callExpr.callee().memberName();
      if ((memberName === null || memberName.name.eq2(cx.state)) && !callExpr.isOptional()) {
        const first = callExpr.args().first(Expr);
        const second = callExpr.args().get(1, Expr);
        if (first !== null && second !== null && first.tag() !== ExprTag.Spread) {
          const secondArgument = getMemberExpr(second);
          if (secondArgument !== null) {
            const dot = secondArgument.asDot();
            if (dot !== null) {
              const [objectOfLength, name] = dot;
              if (name.name.is("length")) {
                const callee = asMemberExpression(callExpr.callee());
                if (callee !== null) {
                  const propertyInfo = staticPropertyInfo(callee);
                  if (propertyInfo !== null) {
                    const [callSpan, method] = propertyInfo;
                    if (method.is("slice")) {
                      const object = callee.object();
                      if (
                        object !== null &&
                        !object.isParenthesized() &&
                        !objectOfLength.isParenthesized() &&
                        isSameExpression(object, objectOfLength)
                      ) {
                        // oxlint panics if the callee is parenthesized.
                        const span = Span.new(first.outerSpan().end, second.outerSpan().end);
                        const gone = pinned(
                          cx
                            .report(callSpan, NO_LENGTH_AS_SLICE_END)
                            .firstLabel_2("`.slice` called here.")
                            .label(secondArgument, "Invalid argument here")
                            .fix(fixer => pinned(fixerRemove(fixer, span))),
                        );
                        gone.drop();
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}

const NO_LENGTH_AS_SLICE_END: Message = Message.new("", "Passing `length` as the end argument of a `slice` call is unnecessary.");
