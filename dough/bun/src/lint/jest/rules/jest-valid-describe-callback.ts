"use on demand";
"use among threads";
import { Ctx, isTest, mentionsDescribe, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { pinned } from "../../../../rust/vec.ts";
import { validDescribeCallbackRun } from "../jest-tests.ts";

/** Enforce that the second argument to `describe()` is a valid callback function. */
export class ValidDescribeCallback<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "valid-describe-callback", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): ValidDescribeCallback<RUNNER> {
    return new ValidDescribeCallback<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsDescribe(file) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<ValidDescribeCallback<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, validDescribeCallbackRun);
  }
}
