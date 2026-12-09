"use on demand";
"use among threads";
import { ConsistentTestItConfig } from "../jest-tests.ts";
import { Ctx, isFor, mentionsTest, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import { Fixable, Kind, type Meta, On } from "../../rule.ts";
import type { Json } from "../../../sema/json.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Enforce consistent use of either the `it` or `test` keyword for defining tests. */
export class ConsistentTestIt<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: ConsistentTestItConfig,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "consistent-test-it", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): ConsistentTestIt<RUNNER> {
    return new ConsistentTestIt<RUNNER>(ConsistentTestItConfig.new(options), runner);
  }

  start(file: File): true | null {
    "use inline";
    return (isFor(file, this.runner) && mentionsTest(file)) || null;
  }

  finish(cx: Pinned<Cx<ConsistentTestIt<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    this.value.runOnce(ctx);
  }
}
