"use on demand";
"use among threads";
import { Ctx, isFor, maxOf, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { maxExpectsRunOnce } from "../jest-expect.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";

/** This rule enforces a maximum number of `expect()` calls in a single test. */
export class MaxExpects<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: u32,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "max-expects", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): MaxExpects<RUNNER> {
    return new MaxExpects<RUNNER>(maxOf(options), runner);
  }

  start(file: File): true | null {
    return (isFor(file, this.runner) && mentionsBit(file, EXPECT_BIT)) || null;
  }

  finish(cx: Pinned<Cx<MaxExpects<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    maxExpectsRunOnce(this.value, ctx);
  }
}
