"use on demand";
"use among threads";
import { Ctx, isTest, mentionBits, mentionsAny, metaWithRiskyFix, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";
import { preferCalledWithRun } from "../jest-matchers.ts";

const TO_BE_CALLED_OR_TO_HAVE_BEEN_CALLED_BITS: [u32, u32] = mentionBits(["toBeCalled", "toHaveBeenCalled"]);
const START_TABLE_20: Lasting<u32[]> = [TO_BE_CALLED_OR_TO_HAVE_BEEN_CALLED_BITS[0], TO_BE_CALLED_OR_TO_HAVE_BEEN_CALLED_BITS[1]];

/** Suggest using `toBeCalledWith()` or `toHaveBeenCalledWith()` */
export class PreferCalledWith<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return metaWithRiskyFix(runner, "prefer-called-with", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferCalledWith<RUNNER> {
    return new PreferCalledWith<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && mentionsAny(file, START_TABLE_20) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<PreferCalledWith<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, preferCalledWithRun);
  }
}
