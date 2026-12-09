"use on demand";
"use among threads";
import { Ctx, isTest, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { ExpectExpectConfig } from "../jest-expect.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { pinned } from "../../../../rust/vec.ts";

/**
 * This rule triggers when there is no call made to `expect` in a test, ensure that there is at least one `expect` call made
 * in a test.
 */
export class ExpectExpect<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: ExpectExpectConfig,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "expect-expect", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): ExpectExpect<RUNNER> {
    "use inline";
    return new ExpectExpect<RUNNER>(ExpectExpectConfig.new(options, runnerOf(runner)), runner);
  }

  start(file: File): true | null {
    return isTest(file, this.runner) || null;
  }

  finish(cx: Pinned<Cx<ExpectExpect<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    this.value.runOnce(ctx);
  }
}
