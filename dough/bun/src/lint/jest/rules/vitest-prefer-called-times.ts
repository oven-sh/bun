"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { NOTHING, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ExprExpr as Expr } from "../../../ahead.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import {
  Ctx,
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
import { Fixable, Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Json } from "../../../sema/json.ts";

const TO_BE_CALLED_ONCE_ETC_BITS: [u32, u32] = mentionBits(["toBeCalledOnce", "toHaveBeenCalledOnce"]);
const START_TABLE_19: Lasting<u32[]> = [TO_BE_CALLED_ONCE_ETC_BITS[0], TO_BE_CALLED_ONCE_ETC_BITS[1]];

/**
 * This rule aims to enforce the use of `toBeCalledTimes(1)` or `toHaveBeenCalledTimes(1)` over `toBeCalledOnce()` or
 * `toHaveBeenCalledOnce()`.
 */
export class PreferCalledTimes<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-called-times", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferCalledTimes<RUNNER> {
    return new PreferCalledTimes<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && mentionsAny(file, START_TABLE_19) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<PreferCalledTimes<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, run);
  }
}

const PREFER_CALLED_TIMES: Message = Message.new(
  "",
  "Use `toBeCalledTimes(1)` or `toHaveBeenCalledTimes(1)` instead of `toBeCalledOnce()` or `toHaveBeenCalledOnce()`",
);

function run(jestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
  const parsedExpectCall = parseExpectJestFnCall(ctx.file, jestNode);
  if (parsedExpectCall === null) return;
  const matcher = parsedExpectCall.matcher();
  const bytes = matcher !== null ? matcher.getName() : null;
  let methodText: string;
  if (bytes !== null && isText(bytes, "toBeCalledOnce")) methodText = "toBeCalledTimes";
  else if (bytes !== null && isText(bytes, "toHaveBeenCalledOnce")) methodText = "toHaveBeenCalledTimes";
  else return;
  const methodText2 = methodText;
  const gone = pinned(
    ctx.withReport(jestNode.node, PREFER_CALLED_TIMES).fix((fixer: File): Pinned<Fix> => {
      const expectArguments = parsedExpectCall.expectArguments;
      const expectArgument = expectArguments !== null ? expectArguments.first(Expr) : null;
      const [expect, rest] = parsedExpectCall.expectPrefixAndSuffix(ctx.runner);
      const code = pinned(concat(expect, letters("("), expectArgument !== null ? slice(fixer, expectArgument.outerSpan()) : NOTHING, rest));
      for (const modifier of parsedExpectCall.modifierIndices.all()) {
        if (modifier >= parsedExpectCall.members.length) continue;
        const parsedExpectCallModifier = parsedExpectCall.members.room[modifier];
        code.push(ch("."));
        code.add(slice(fixer, parsedExpectCallModifier.span));
      }
      code.push(ch("."));
      code.addText(methodText2);
      code.addShort(0x293128n, 3);
      return fixerReplace<Expr, Pinned<Buf>>(fixer, jestNode.node, code);
    }),
  );
  gone.drop();
}
