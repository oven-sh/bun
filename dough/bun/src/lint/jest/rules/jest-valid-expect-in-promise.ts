"use on demand";
"use among threads";
import { Ctx, isTest, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { THEN_OR_CATCH_ETC_BITS } from "../../tables.ts";
import { findName, mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";
import { validExpectInPromiseRun } from "../jest-expect.ts";

/**
 * Ensures that `expect` calls inside promise chains (`.then()`, `.catch()`, `.finally()`) are properly awaited or returned
 * from the test.
 */
export class ValidExpectInPromise<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "valid-expect-in-promise", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): ValidExpectInPromise<RUNNER> {
    return new ValidExpectInPromise<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (
      (findName(file, "expect") !== null && THEN_OR_CATCH_ETC_BITS.some(x => mentionsBit(file, x)) && isTest(file, this.runner)) || null
    );
  }

  finish(cx: Pinned<Cx<ValidExpectInPromise<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, validExpectInPromiseRun);
  }
}
