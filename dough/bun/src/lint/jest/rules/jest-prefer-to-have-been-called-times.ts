"use on demand";
"use among threads";
import { Ctx, isTest, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import { Fixable, Kind, type Meta, On } from "../../rule.ts";
import type { Json } from "../../../sema/json.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";
import { preferToHaveBeenCalledTimesRun } from "../jest-matchers.ts";

const TO_HAVE_LENGTH_BIT: u32 = bitOfName("toHaveLength");
const CALLS_BIT: u32 = bitOfName("calls");

/**
 * In order to have a better failure message, [`toHaveBeenCalledTimes` should be used instead of directly checking the length
 * of
 * `mock.calls`](https://github.com/jest-community/eslint-plugin-jest/blob/v29.5.0/docs/rules/prefer-to-have-been-called-times.md).
 */
export class PreferToHaveBeenCalledTimes<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-to-have-been-called-times", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferToHaveBeenCalledTimes<RUNNER> {
    return new PreferToHaveBeenCalledTimes<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (
      (mentionsBit(file, EXPECT_BIT) &&
        mentionsBit(file, TO_HAVE_LENGTH_BIT) &&
        mentionsBit(file, CALLS_BIT) &&
        isTest(file, this.runner)) ||
      null
    );
  }

  finish(cx: Pinned<Cx<PreferToHaveBeenCalledTimes<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, preferToHaveBeenCalledTimesRun);
  }
}
