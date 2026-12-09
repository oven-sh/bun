"use on demand";
"use among threads";
import { Ctx, isTest, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import { Fixable, Kind, type Meta, On } from "../../rule.ts";
import type { Json } from "../../../sema/json.ts";
import { LENGTH_BIT } from "../../tables.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";
import { preferToHaveLengthRun } from "../jest-matchers.ts";

/**
 * In order to have a better failure message, `toHaveLength()` should be used upon asserting expectations on objects length
 * property.
 */
export class PreferToHaveLength<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-to-have-length", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferToHaveLength<RUNNER> {
    return new PreferToHaveLength<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && mentionsBit(file, LENGTH_BIT) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<PreferToHaveLength<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, preferToHaveLengthRun);
  }
}
