"use on demand";
"use among threads";
import { Ctx, isTest, mentionsAny, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT, START_TABLE_21 } from "../tables.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";
import { preferEqualityMatcherRun } from "../jest-matchers.ts";

/**
 * Jest has built-in matchers for expecting equality, which allow for more readable tests and error messages if an
 * expectation fails.
 */
export class PreferEqualityMatcher<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-equality-matcher", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferEqualityMatcher<RUNNER> {
    return new PreferEqualityMatcher<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && mentionsAny(file, START_TABLE_21) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<PreferEqualityMatcher<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, preferEqualityMatcherRun);
  }
}
