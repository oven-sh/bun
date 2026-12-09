"use on demand";
"use among threads";
import { Ctx, isTest, metaWithRiskyFix, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";
import { preferExpectResolvesRun } from "../jest-matchers.ts";

/** Prefer `await expect(...).resolves` over `expect(await ...)` when testing promises. */
export class PreferExpectResolves<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return metaWithRiskyFix(runner, "prefer-expect-resolves", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferExpectResolves<RUNNER> {
    return new PreferExpectResolves<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && isTest(file, this.runner) && file.hasExprs([ExprTag.Await])) || null;
  }

  finish(cx: Pinned<Cx<PreferExpectResolves<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, preferExpectResolvesRun);
  }
}
