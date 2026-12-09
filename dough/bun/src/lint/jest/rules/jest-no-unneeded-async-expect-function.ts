"use on demand";
"use among threads";
import { Ctx, isTest, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { File } from "../../runner.ts";
import { Fixable, Kind, type Meta, On } from "../../rule.ts";
import type { Json } from "../../../sema/json.ts";
import { mentionsBit } from "../../source.ts";
import { noUnneededAsyncExpectFunctionRun } from "../jest-matchers.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Disallows unnecessary async function wrapper for expected promises. */
export class NoUnneededAsyncExpectFunction<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "no-unneeded-async-expect-function", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoUnneededAsyncExpectFunction<RUNNER> {
    return new NoUnneededAsyncExpectFunction<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && isTest(file, this.runner) && file.hasExprs([ExprTag.Await])) || null;
  }

  finish(cx: Pinned<Cx<NoUnneededAsyncExpectFunction<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, noUnneededAsyncExpectFunctionRun);
  }
}
