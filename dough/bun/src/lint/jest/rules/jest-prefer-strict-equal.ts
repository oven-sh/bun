"use on demand";
"use among threads";
import { Ctx, isTest, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";
import { preferStrictEqualRun } from "../jest-matchers.ts";

const TO_EQUAL_BIT: u32 = bitOfName("toEqual");

/** This rule triggers a warning if `toEqual()` is used to assert equality. */
export class PreferStrictEqual<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-strict-equal", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferStrictEqual<RUNNER> {
    return new PreferStrictEqual<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && mentionsBit(file, TO_EQUAL_BIT) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<PreferStrictEqual<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, preferStrictEqualRun);
  }
}
