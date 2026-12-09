"use on demand";
"use among threads";
import { Ctx, isTest, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { NoRestrictedMatchersConfig } from "../jest-matchers.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Ban specific matchers & modifiers from being used, and can suggest alternatives. */
export class NoRestrictedMatchers<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: NoRestrictedMatchersConfig,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-restricted-matchers", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): NoRestrictedMatchers<RUNNER> {
    return new NoRestrictedMatchers<RUNNER>(NoRestrictedMatchersConfig.new(options), runner);
  }

  start(file: File): true | null {
    return (!this.value.isEmpty() && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<NoRestrictedMatchers<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, (node, ctx2) => {
      this.value.run(node, ctx2);
    });
  }
}
