"use on demand";
"use among threads";
import { numberAbs } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { floatOf } from "dough";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { asMemberExpression, getInnerExpression, isMethodCall, staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Json } from "../../../sema/json.ts";

const FLAT_BIT: u32 = bitOfName("flat");

/** Disallows passing `1` to `Array.prototype.flat`. */
export class NoUnnecessaryArrayFlatDepth implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-unnecessary-array-flat-depth", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return NO_UNNECESSARY_ARRAY_FLAT_DEPTH_ON;
  }

  static new(given: Lasting<Json[]>): NoUnnecessaryArrayFlatDepth {
    return new NoUnnecessaryArrayFlatDepth();
  }

  narrow(file: File): On {
    if (mentionsBit(file, FLAT_BIT)) return NO_UNNECESSARY_ARRAY_FLAT_DEPTH_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUnnecessaryArrayFlatDepth>>): void {
    const call = e.asCall();
    if (!(call !== null && !call.isOptional())) return;
    const args = call.args().first(Expr);
    const depth = args !== null ? getInnerExpression(args) : null;
    if (depth === null) return;
    const kind = depth.kind();
    if (
      !(kind.kind === ExprKindTag.Number && numberAbs(+(kind.value - 1)) < floatOf(0x3cb0000000000000n)) ||
      !isMethodCall(call, null, ["flat"], 1, 1)
    )
      return;
    const member = asMemberExpression(call.callee());
    const property = member !== null ? staticPropertyInfo(member) : null;
    const span = property !== null ? property[0] : e.span();
    const gone = pinned(
      cx
        .report(span, UNNECESSARY_DEPTH)
        .suggest(REMOVE_ARGUMENT, fixer => pinned(fixerRemove(fixer, Span.new(depth.span().start, Math.max(e.span().end - 1, 0))))),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const UNNECESSARY_DEPTH: Message = Message.new("", "Passing `1` as the `depth` argument is unnecessary.");
const REMOVE_ARGUMENT: Message = Message.new("", "Remove the argument");
const NO_UNNECESSARY_ARRAY_FLAT_DEPTH_ON: Pinned<On> = On.new().methodCalls(["flat"]);
