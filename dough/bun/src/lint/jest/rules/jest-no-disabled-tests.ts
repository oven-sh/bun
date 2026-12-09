"use on demand";
"use among threads";
import { Ctx, isTest, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { noDisabledTestsRun } from "../jest-tests.ts";
import { pinned } from "../../../../rust/vec.ts";

/** This rule raises a warning about disabled tests. */
export class NoDisabledTests<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-disabled-tests", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoDisabledTests<RUNNER> {
    return new NoDisabledTests<RUNNER>(runner);
  }

  start(file: File): true | null {
    return isTest(file, this.runner) || null;
  }

  finish(cx: Pinned<Cx<NoDisabledTests<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, noDisabledTestsRun);
  }
}
