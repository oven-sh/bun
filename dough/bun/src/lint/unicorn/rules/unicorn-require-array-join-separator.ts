"use on demand";
"use among threads";
import { holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter } from "../../fix.ts";
import { asMemberExpression, getMemberExpr, isMethodCall } from "../../oxlint/ast-util.ts";
import { findNextTokenWithin } from "../../oxlint/text.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { isPrototypeProperty } from "../unicorn.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce using the separator argument with `Array#join()`. */
export class RequireArrayJoinSeparator implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "require-array-join-separator", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["join", "call"]);
  }

  static new(given: Lasting<Json[]>): RequireArrayJoinSeparator {
    return new RequireArrayJoinSeparator();
  }

  start(file: File): [Name, Name] | null {
    const name = findName(file, "join");
    if (name === null) return null;
    return [name, fileNameOf(file, "call")];
  }

  onExpr(e: Expr, cx: Pinned<Cx<RequireArrayJoinSeparator, [Name, Name]>>): void {
    const call = e.asCall();
    if (call === null) return;
    const memberName = call.callee().memberName();
    if (
      (memberName !== null && holdsFor(memberName.name, name => !(name.eq2(cx.state[0]) || name.eq2(cx.state[1])))) ||
      call.args().getLen(Expr) > 1 ||
      call.isOptional()
    )
      return;
    const member = getMemberExpr(call.callee());
    if (member === null) return;
    const calleeEnd = member.span().end;
    const callEnd = e.span().end;
    const firstArg = call.args().first(Expr);
    if (firstArg === null) {
      // `foo.join()`
      if (member.tag() === ExprTag.Dot && isMethodCall(call, null, ["join"], 0, 0)) {
        const gone = pinned(
          cx.report(Span.new(calleeEnd, callEnd), REQUIRE_ARRAY_JOIN_SEPARATOR).fix((fixer): Pinned<Fix> | null => {
            const openParen = findNextTokenWithin(fixer, Span.new(calleeEnd, callEnd), letters("("));
            if (openParen === null) return null;
            return pinned(fixerInsertAfter(fixer, Span.empty((openParen + 1) >>> 0), '","'));
          }),
        );
        gone.drop();
        return;
      }
      return;
    }
    // `[].join.call(foo)`, `Array.prototype.join.call(foo)`
    if (firstArg.tag() !== ExprTag.Spread && !member.isOptional() && isMethodCall(call, null, ["call"], 1, 1)) {
      const memberObject = member.object();
      const expr2 = memberObject !== null ? asMemberExpression(memberObject) : null;
      if (expr2 !== null && isPrototypeProperty(expr2, "join", "Array")) {
        const gone = pinned(
          cx
            .report(Span.new(calleeEnd, callEnd), REQUIRE_ARRAY_JOIN_SEPARATOR)
            .fix(fixer => pinned(fixerInsertAfter(fixer, firstArg.outerSpan(), ', ","'))),
        );
        gone.drop();
      }
    }
  }
}

const REQUIRE_ARRAY_JOIN_SEPARATOR: Message = Message.new("", "Enforce using the separator argument with Array#join()");
