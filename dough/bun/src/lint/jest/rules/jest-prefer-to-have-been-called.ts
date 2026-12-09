"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import {
  Ctx,
  type KnownMemberExpressionProperty,
  type PossibleJestNode,
  isTest,
  mentionBits,
  mentionsAny,
  meta,
  parseExpectJestFnCall,
  runOnJestNodes,
  runnerOf,
} from "../jest.ts";
import { EXPECT_BIT } from "../tables.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

const TO_HAVE_BEEN_CALLED_TIMES_ETC_BITS: [u32, u32] = mentionBits(["toHaveBeenCalledTimes", "toBeCalledTimes"]);
const START_TABLE_25: Lasting<u32[]> = [TO_HAVE_BEEN_CALLED_TIMES_ETC_BITS[0], TO_HAVE_BEEN_CALLED_TIMES_ETC_BITS[1]];

/** Suggests using `toHaveBeenCalled()` or `not.toHaveBeenCalled()` over `toHaveBeenCalledTimes(0)` or `toBeCalledTimes(0)`. */
export class PreferToHaveBeenCalled<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-to-have-been-called", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferToHaveBeenCalled<RUNNER> {
    return new PreferToHaveBeenCalled<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && mentionsAny(file, START_TABLE_25) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<PreferToHaveBeenCalled<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, run);
  }
}

const PREFER_TO_HAVE_BEEN_CALLED: Message = Message.new("", "Prefer `toHaveBeenCalled()` over `toHaveBeenCalledTimes(0)`");

function isZeroArg(expr: Expr): boolean {
  const kind = getInnerExpression(expr).kind();
  if (kind.kind === ExprKindTag.Number) return kind.value === 0;
  if (kind.kind === ExprKindTag.BigInt) return kind.value.is("0");
  return false;
}

function run(jestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const parsedExpectCall = parseExpectJestFnCall(ctx.file, jestNode);
  if (parsedExpectCall === null) return;
  const matcher = parsedExpectCall.matcher();
  if (matcher !== null && (matcher.isNameEqual("toHaveBeenCalledTimes") || matcher.isNameEqual("toBeCalledTimes"))) {
    const expr = parsedExpectCall.args.first(Expr);
    if (expr !== null && isZeroArg(expr)) {
      const gone = pinned(
        ctx.withReport(jestNode.node, PREFER_TO_HAVE_BEEN_CALLED).fix((fixer: File): Pinned<Fix> => {
          const callEnd = jestNode.node.span().end;
          const all = parsedExpectCall.modifierIndices.all();
          let notModifier: KnownMemberExpressionProperty | null = null;
          for (const item of all) {
            if (item >= parsedExpectCall.members.length) continue;
            const member = parsedExpectCall.members.room[item];
            if (member.isNameEqual("not")) {
              notModifier = member;
              break;
            }
          }
          if (notModifier !== null) return pinned(fixerReplace(fixer, Span.new(notModifier.span.start, callEnd), "toHaveBeenCalled()"));
          return pinned(fixerReplace(fixer, Span.new(matcher.span.start, callEnd), "not.toHaveBeenCalled()"));
        }),
      );
      gone.drop();
    }
  }
}
