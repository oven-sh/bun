"use on demand";
"use among threads";
import { Ctx, isFor, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { NoStandaloneExpectConfig } from "../jest-expect.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Prevents `expect` statements outside of a `test` or `it` block. */
export class NoStandaloneExpect<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: NoStandaloneExpectConfig,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-standalone-expect", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): NoStandaloneExpect<RUNNER> {
    return new NoStandaloneExpect<RUNNER>(NoStandaloneExpectConfig.new(options), runner);
  }

  start(file: File): true | null {
    return (isFor(file, this.runner) && mentionsBit(file, EXPECT_BIT)) || null;
  }

  finish(cx: Pinned<Cx<NoStandaloneExpect<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    this.value.runOnce(ctx);
  }
}
