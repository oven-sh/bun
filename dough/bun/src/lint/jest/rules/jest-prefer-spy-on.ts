"use on demand";
"use among threads";
import { Ctx, isFor, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { pinned } from "../../../../rust/vec.ts";
import { preferSpyOnRunOnce, preferSpyOnShouldRun } from "../jest-mocks.ts";

/**
 * When mocking a function by overwriting a property you have to manually restore the original implementation when cleaning
 * up.
 */
export class PreferSpyOn<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-spy-on", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferSpyOn<RUNNER> {
    return new PreferSpyOn<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (isFor(file, this.runner) && preferSpyOnShouldRun(file, runnerOf(this.runner))) || null;
  }

  finish(cx: Pinned<Cx<PreferSpyOn<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    preferSpyOnRunOnce(ctx);
  }
}
