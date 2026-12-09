"use on demand";
"use among threads";
import { Ctx, isTest, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { mentionsBit } from "../../source.ts";
import { noConditionalExpectRun } from "../jest-expect.ts";
import { pinned } from "../../../../rust/vec.ts";

/** This rule prevents the use of `expect` in conditional blocks, such as `if` and `catch`. */
export class NoConditionalExpect<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-conditional-expect", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoConditionalExpect<RUNNER> {
    return new NoConditionalExpect<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<NoConditionalExpect<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    noConditionalExpectRun(ctx);
  }
}
