"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { unnecessaryLengthOrInfinityArgument } from "../unicorn.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Disallows passing `.length` or `Infinity` as the `deleteCount` or `skipCount` argument of `Array#splice()` or
 * `Array#toSpliced()`. With `SLICE`: as the second argument of `slice(...)`.
 */
export class NoUnnecessaryArraySpliceCountFalse implements Value {
  static get META(): Pinned<Meta> {
    "use inline";
    return Meta.oxlint(Plugin.Unicorn, "no-unnecessary-array-splice-count", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_False);
  }

  static new(given: Lasting<Json[]>): NoUnnecessaryArraySpliceCountFalse {
    return new NoUnnecessaryArraySpliceCountFalse();
  }

  start(file: File): [Name, Name] | null {
    const methods = NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_False.length > 0 ? NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_False[0] : null;
    const methods2 =
      NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_False.length > 0
        ? NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_False[NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_False.length - 1]
        : null;
    const hasAny = NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_False.some(x => findName(file, x) !== null);
    return hasAny ? [fileNameOf(file, methods ?? ""), fileNameOf(file, methods2 ?? "")] : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUnnecessaryArraySpliceCountFalse, [Name, Name]>>): void {
    const call = e.asCall();
    if (call !== null && call.args().getLen(Expr) === 2) {
      const memberName = call.callee().memberName();
      if (memberName !== null) {
        const name = memberName.name;
        if (name.eq2(cx.state[0]) || name.eq2(cx.state[1])) {
          const argument = unnecessaryLengthOrInfinityArgument(call, NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_False);
          if (argument !== null) {
            const { first, second, argStr } = argument;
            const gone = pinned(
              cx
                .report(second.outerSpan(), DELETE_COUNT)
                .data("arg_str", argStr)
                .fix(fixer => pinned(fixerRemove(fixer, Span.after(first.outerSpan(), second.outerSpan().end)))),
            );
            gone.drop();
          }
        }
      }
    }
  }
}

/**
 * Disallows passing `.length` or `Infinity` as the `deleteCount` or `skipCount` argument of `Array#splice()` or
 * `Array#toSpliced()`. With `SLICE`: as the second argument of `slice(...)`.
 */
export class NoUnnecessaryArraySpliceCountTrue implements Value {
  static get META(): Pinned<Meta> {
    "use inline";
    return Meta.oxlint(Plugin.Unicorn, "no-unnecessary-slice-end", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_True);
  }

  static new(given: Lasting<Json[]>): NoUnnecessaryArraySpliceCountTrue {
    return new NoUnnecessaryArraySpliceCountTrue();
  }

  start(file: File): [Name, Name] | null {
    const methods = NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_True.length > 0 ? NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_True[0] : null;
    const methods2 =
      NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_True.length > 0
        ? NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_True[NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_True.length - 1]
        : null;
    const hasAny = NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_True.some(x => findName(file, x) !== null);
    return hasAny ? [fileNameOf(file, methods ?? ""), fileNameOf(file, methods2 ?? "")] : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUnnecessaryArraySpliceCountTrue, [Name, Name]>>): void {
    const call = e.asCall();
    if (call !== null && call.args().getLen(Expr) === 2) {
      const memberName = call.callee().memberName();
      if (memberName !== null) {
        const name = memberName.name;
        if (name.eq2(cx.state[0]) || name.eq2(cx.state[1])) {
          const argument = unnecessaryLengthOrInfinityArgument(call, NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_True);
          if (argument !== null) {
            const { first, second, argStr } = argument;
            const gone = pinned(
              cx
                .report(second.outerSpan(), END)
                .data("arg_str", argStr)
                .fix(fixer => pinned(fixerRemove(fixer, Span.after(first.outerSpan(), second.outerSpan().end)))),
            );
            gone.drop();
          }
        }
      }
    }
  }
}

const DELETE_COUNT: Message = Message.new("", "Passing `{{arg_str}}` as the `deleteCount` argument is unnecessary.");
const END: Message = Message.new("", "Passing `{{arg_str}}` as the `end` argument is unnecessary.");

const NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_False: Lasting<string[]> = ((): Lasting<string[]> => {
  if (false) return ["slice"];
  return ["splice", "toSpliced"];
})();

const NO_UNNECESSARY_ARRAY_SPLICE_COUNT_METHODS_True: Lasting<string[]> = ((): Lasting<string[]> => {
  if (true) return ["slice"];
  return ["splice", "toSpliced"];
})();
