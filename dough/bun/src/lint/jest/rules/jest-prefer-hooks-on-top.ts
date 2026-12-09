"use on demand";
"use among threads";
import { Ctx, isFor, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { mentionsHook, preferHooksOnTopRunOnce } from "../jest-hooks.ts";
import { pinned } from "../../../../rust/vec.ts";

/**
 * While hooks can be setup anywhere in a test file, they are always called in a specific order, which means it can be
 * confusing if they're intermixed with test cases.
 */
export class PreferHooksOnTop<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "prefer-hooks-on-top", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferHooksOnTop<RUNNER> {
    return new PreferHooksOnTop<RUNNER>(runner);
  }

  start(file: File): true | null {
    "use inline";
    return (isFor(file, this.runner) && mentionsHook(file)) || null;
  }

  finish(cx: Pinned<Cx<PreferHooksOnTop<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    preferHooksOnTopRunOnce(ctx);
  }
}
