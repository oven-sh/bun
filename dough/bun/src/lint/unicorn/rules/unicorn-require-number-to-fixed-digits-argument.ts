"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertBefore } from "../../fix.ts";
import { getMemberExpr } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce using the digits argument with `Number#toFixed()`. */
export class RequireNumberToFixedDigitsArgument implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "require-number-to-fixed-digits-argument", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["toFixed"]);
  }

  static new(given: Lasting<Json[]>): RequireNumberToFixedDigitsArgument {
    return new RequireNumberToFixedDigitsArgument();
  }

  start(file: File): Name | null {
    return findName(file, "toFixed");
  }

  onExpr(e: Expr, cx: Pinned<Cx<RequireNumberToFixedDigitsArgument, Name>>): void {
    const call = e.asCall();
    if (call === null) return;
    const member = getMemberExpr(call.callee());
    if (member === null) return;
    const dot = member.asDot();
    if (!(dot !== null && dot[1].name.eq2(cx.state))) return;
    const obj = dot[0];
    if (!call.args().isEmpty(Expr) || call.isOptional() || (obj.tag() === ExprTag.New && !obj.isParenthesized())) return;
    // Starts at the end of `a.toFixed`, so it includes anything between that and the `(`.
    const parentheses = Span.after(member.span(), e.span().end);
    const gone = pinned(
      cx
        .report(parentheses, MISSING_DIGITS_ARGUMENT)
        .fix(fixer => pinned(fixerInsertBefore(fixer, Span.empty(Math.max(parentheses.end - 1, 0)), "0"))),
    );
    gone.drop();
  }
}

const MISSING_DIGITS_ARGUMENT: Message = Message.new("", "Number method .toFixed() should have an argument");
