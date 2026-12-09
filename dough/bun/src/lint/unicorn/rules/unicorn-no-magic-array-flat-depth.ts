"use on demand";
"use among threads";
import { numberAbs } from "../../../../rust/formatting.ts";
import { floatOf, letters } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { isMethodCall } from "../../oxlint/ast-util.ts";
import { findNextTokenWithin } from "../../oxlint/text.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow magic numbers for `Array.prototype.flat` depth. */
export class NoMagicArrayFlatDepth implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-magic-array-flat-depth", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["flat"]);
  }

  static new(given: Lasting<Json[]>): NoMagicArrayFlatDepth {
    return new NoMagicArrayFlatDepth();
  }

  start(file: File): Name | null {
    return findName(file, "flat");
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoMagicArrayFlatDepth, Name>>): void {
    const call = e.asCall();
    if (call === null) return;
    const memberName = call.callee().memberName();
    if ((memberName !== null && !memberName.name.eq2(cx.state)) || call.isOptional()) return;
    const depth = call.args().first(Expr);
    if (depth === null) return;
    const kind = depth.kind();
    if (
      !(kind.kind === ExprKindTag.Number && numberAbs(+(kind.value - 1)) >= floatOf(0x3cb0000000000000n)) ||
      !isMethodCall(call, null, ["flat"], 1, 1)
    )
      return;
    // A comment between the parentheses explains the number.
    const file = cx.base.file;
    const callEnd = e.span().end;
    const openParen = findNextTokenWithin(file, Span.after(call.callee().outerSpan(), callEnd), letters("("));
    if (openParen !== null && commentsIn(file, Span.new(openParen, callEnd)).next() === null)
      cx.report(depth, NO_MAGIC_ARRAY_FLAT_DEPTH).drop();
  }
}

const NO_MAGIC_ARRAY_FLAT_DEPTH: Message = Message.new("", "Magic number for `Array.prototype.flat` depth is not allowed.");
