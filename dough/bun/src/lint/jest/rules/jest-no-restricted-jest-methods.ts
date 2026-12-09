"use on demand";
"use among threads";
import { Ctx, VITEST, isTest, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { NoRestrictedTestMethodsConfig } from "../jest-mocks.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Restrict the use of specific `jest` and `vi` methods. */
export class NoRestrictedJestMethods<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: NoRestrictedTestMethodsConfig,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, runner === VITEST ? "no-restricted-vi-methods" : "no-restricted-jest-methods", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): NoRestrictedJestMethods<RUNNER> {
    return new NoRestrictedJestMethods<RUNNER>(NoRestrictedTestMethodsConfig.new(options), runner);
  }

  start(file: File): true | null {
    return (!this.value.isEmpty() && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<NoRestrictedJestMethods<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, (node, ctx2) => {
      this.value.run(node, ctx2);
    });
  }
}
