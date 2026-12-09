"use on demand";
"use among threads";
import { Ctx, isFor, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { pinned } from "../../../../rust/vec.ts";
import { preferEachRunOnce, shouldRun } from "../jest-tests.ts";

/** This rule enforces using `each` rather than manual loops. */
export class PreferEach<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "prefer-each", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferEach<RUNNER> {
    return new PreferEach<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (isFor(file, this.runner) && shouldRun(file)) || null;
  }

  finish(cx: Pinned<Cx<PreferEach<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    preferEachRunOnce(ctx);
  }
}
