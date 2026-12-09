"use on demand";
"use among threads";
import { Ctx, isTest, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { NoHooksConfig, mentionsHook } from "../jest-hooks.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Disallows Jest setup and teardown hooks, such as `beforeAll`. */
export class NoHooks<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: NoHooksConfig,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-hooks", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): NoHooks<RUNNER> {
    return new NoHooks<RUNNER>(NoHooksConfig.new(options), runner);
  }

  start(file: File): true | null {
    return (mentionsHook(file) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<NoHooks<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, (node, ctx2) => {
      this.value.run(node, ctx2);
    });
  }
}
