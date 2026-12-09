"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { ExprExpr as Expr } from "../../../ahead.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import {
  Ctx,
  MemberExpressionElementKind,
  type PossibleJestNode,
  Runner,
  isTest,
  mentionBits,
  mentionsAny,
  meta,
  parseExpectJestFnCall,
  runOnJestNodes,
  runnerOf,
} from "../jest.ts";
import { EXPECT_BIT } from "../tables.ts";
import { findNextTokenWithin } from "../../oxlint/text.ts";
import { Fixable, Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const MATCHERS: [string, string] = ["toBeCalledTimes", "toHaveBeenCalledTimes"];
const RUN_TABLE_8: Lasting<string[]> = [MATCHERS[0], MATCHERS[1]];
const MATCHERS_BITS: [u32, u32] = mentionBits(MATCHERS);
const START_TABLE_18: Lasting<u32[]> = [MATCHERS_BITS[0], MATCHERS_BITS[1]];

/**
 * Substitute `toBeCalledTimes(1)` and `toHaveBeenCalledTimes(1)` with `toBeCalledOnce()` and `toHaveBeenCalledOnce()`
 * respectively.
 */
export class PreferCalledOnce<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-called-once", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferCalledOnce<RUNNER> {
    return new PreferCalledOnce<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && mentionsAny(file, START_TABLE_18) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<PreferCalledOnce<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, run);
  }
}

const PREFER_CALLED_ONCE: Message = Message.new("", "The use of `toBeCalledTimes(1)` and `toHaveBeenCalledTimes(1)` is discouraged.");

function run(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const callEnd = possibleJestNode.node.span().end;
  const parsedExpect = parseExpectJestFnCall(ctx.file, possibleJestNode);
  if (parsedExpect === null) return;
  const arguments_ = parsedExpect.matcherArguments;
  if (arguments_ !== null && arguments_.getLen(Expr) === 1) {
    const calledTimesValue = arguments_.first(Expr);
    if (calledTimesValue !== null && calledTimesValue.tag() === ExprTag.Number) {
      if (isText(calledTimesValue.text(), "1") && !calledTimesValue.isParenthesized()) {
        const matcherToBeFixed = parsedExpect.members.all().find(item => RUN_TABLE_8.some(x => item.isNameEqual(x))) ?? null;
        if (matcherToBeFixed !== null) {
          const matcherSpan = matcherToBeFixed.span;
          // The matcher name without `Times`. Bun has no `toBeCalledOnce`.
          const runner = ctx.runner;
          const withoutSuffix =
            runner === Runner.Bun && matcherToBeFixed.element.kind === MemberExpressionElementKind.IdentName
              ? letters("toHaveBeenCalled")
              : slice(ctx.file, Span.new(matcherSpan.start, Math.max(matcherSpan.end - 5, 0)));
          const report = pinned(ctx.withReport(Span.new(matcherSpan.start, callEnd), PREFER_CALLED_ONCE));
          const gone = pinned(
            report.data<Bytes>("without_suffix", withoutSuffix).fix(fixer => {
              const comma = findNextTokenWithin(fixer, Span.after(calledTimesValue.span(), callEnd), letters(","));
              const fixes = pinned(
                vecOf<Pinned<Fix>>([
                  fixerReplace<Span, Pinned<Buf>>(fixer, matcherSpan, concat(withoutSuffix, letters("Once"))),
                  pinned(fixerRemove(fixer, calledTimesValue)),
                ]),
              );
              if (comma !== null) fixes.push(pinned(fixerRemove(fixer, Span.new(comma, (comma + 1) >>> 0))));
              return fixes;
            }),
          );
          gone.drop();
        }
      }
    }
  }
}
