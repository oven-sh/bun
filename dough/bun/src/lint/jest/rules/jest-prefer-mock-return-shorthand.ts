"use on demand";
"use among threads";
import { Ctx, isFor, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import { Fixable, Kind, type Meta, On } from "../../rule.ts";
import type { Json } from "../../../sema/json.ts";
import { pinned } from "../../../../rust/vec.ts";
import { preferMockReturnShorthandRunOnce, preferMockReturnShorthandShouldRun } from "../jest-mocks.ts";

/**
 * When working with mocks of functions that return simple values, Jest provides some API sugar functions to reduce the
 * amount of boilerplate you have to write.
 */
export class PreferMockReturnShorthand<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-mock-return-shorthand", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferMockReturnShorthand<RUNNER> {
    return new PreferMockReturnShorthand<RUNNER>(runner);
  }

  start(file: File): true | null {
    "use inline";
    return (isFor(file, this.runner) && preferMockReturnShorthandShouldRun(file)) || null;
  }

  finish(cx: Pinned<Cx<PreferMockReturnShorthand<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    preferMockReturnShorthandRunOnce(ctx);
  }
}
