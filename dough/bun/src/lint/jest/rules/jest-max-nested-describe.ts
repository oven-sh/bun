"use on demand";
"use among threads";
import { Ctx, isFor, maxOf, mentionsDescribe, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { maxNestedDescribeRunOnce } from "../jest-tests.ts";
import { pinned } from "../../../../rust/vec.ts";

/** This rule enforces a maximum depth to nested `describe()` calls. */
export class MaxNestedDescribe<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: u32,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "max-nested-describe", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): MaxNestedDescribe<RUNNER> {
    return new MaxNestedDescribe<RUNNER>(maxOf(options), runner);
  }

  start(file: File): true | null {
    "use inline";
    return (isFor(file, this.runner) && mentionsDescribe(file)) || null;
  }

  finish(cx: Pinned<Cx<MaxNestedDescribe<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    maxNestedDescribeRunOnce(this.value, ctx);
  }
}
