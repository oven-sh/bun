"use on demand";
"use among threads";
import { Ctx, isTest, mentionsAny, metaWithRiskyFix, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT, START_TABLE_21 } from "../tables.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";
import { preferComparisonMatcherRun } from "../jest-matchers.ts";

/** This rule checks for comparisons in tests that could be replaced with one of the following built-in comparison matchers */
export class PreferComparisonMatcher<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return metaWithRiskyFix(runner, "prefer-comparison-matcher", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferComparisonMatcher<RUNNER> {
    return new PreferComparisonMatcher<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && mentionsAny(file, START_TABLE_21) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<PreferComparisonMatcher<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, preferComparisonMatcherRun);
  }
}
