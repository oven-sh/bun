"use on demand";
"use among threads";
import { Ctx, isFor, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { comments } from "../../tokens/index.ts";
import { noCommentedOutTestsRunOnce } from "../jest-tests.ts";
import { pinned } from "../../../../rust/vec.ts";

/** This rule raises a warning about commented-out tests. */
export class NoCommentedOutTests<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-commented-out-tests", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoCommentedOutTests<RUNNER> {
    return new NoCommentedOutTests<RUNNER>(runner);
  }

  start(file: File): true | null {
    return isFor(file, this.runner) && comments(file).next() !== null ? true : null;
  }

  finish(cx: Pinned<Cx<NoCommentedOutTests<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    noCommentedOutTestsRunOnce(ctx);
  }
}
