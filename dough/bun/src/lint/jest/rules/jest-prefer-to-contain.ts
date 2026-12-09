"use on demand";
"use among threads";
import { Ctx, isTest, metaWithRiskyFix, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";
import { preferToContainRun } from "../jest-matchers.ts";

const INCLUDES_BIT: u32 = bitOfName("includes");

/**
 * In order to have a better failure message, `toContain()` should be used upon asserting expectations on an array containing
 * an object.
 */
export class PreferToContain<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return metaWithRiskyFix(runner, "prefer-to-contain", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferToContain<RUNNER> {
    return new PreferToContain<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && mentionsBit(file, INCLUDES_BIT) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<PreferToContain<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, preferToContainRun);
  }
}
