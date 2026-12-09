"use on demand";
"use among threads";
import { numberFract } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace2 } from "../../fix.ts";
import { getInnerExpression, getMemberExpr } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const SUBSTR_OR_SUBSTRING_BITS: Lasting<u32[]> = bitsOfNames(["substr", "substring"]);

/** Prefer `String#slice()` over `String#substr()` and `String#substring()`. */
export class PreferStringSlice implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-string-slice", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return PREFER_STRING_SLICE_ON;
  }

  static new(given: Lasting<Json[]>): PreferStringSlice {
    return new PreferStringSlice();
  }

  narrow(file: File): On {
    if (SUBSTR_OR_SUBSTRING_BITS.some(x => mentionsBit(file, x))) return PREFER_STRING_SLICE_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferStringSlice>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    const memberExpr = getMemberExpr(callExpr.callee());
    const expr2 = memberExpr !== null && !memberExpr.isPrivateMember() ? memberExpr : null;
    const property = expr2 !== null ? expr2.memberName() : null;
    if (property === null) return;
    if (!property.name.isAny(["substr", "substring"])) return;
    const gone = pinned(
      cx
        .report(property, PREFER_STRING_SLICE)
        .data("method_name", property)
        .fix(fixer => {
          const args = callExpr.args();
          const isSafe = property.name.is("substr")
            ? args.getLen(Expr) < 2 && !args.some(Expr, arg => arg.tag() === ExprTag.Spread)
            : isSafeSubstringArguments(args);
          return isSafe ? pinned(fixerReplace2(fixer, property, "slice")) : null;
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_STRING_SLICE: Message = Message.new("", "Prefer String#slice() over String#{{method_name}}()");
const PREFER_STRING_SLICE_ON: Pinned<On> = On.new().methodCalls(["substr", "substring"]);

/** At most two non-negative integers, in ascending order. */
function isSafeSubstringArguments(arguments_: List<Expr>): boolean {
  let previous: number = 0;
  if (!(arguments_.getLen(Expr) <= 2)) return false;
  let found: boolean = true;
  for (const it of arguments_.each(Expr)) {
    const kind = getInnerExpression(it).kind();
    if (kind.kind === ExprKindTag.Number) {
      const value = kind.value;
      if (value >= previous && numberFract(+value) === 0) {
        previous = value;
        continue;
      }
    }
    found = false;
    break;
  }
  return found;
}
