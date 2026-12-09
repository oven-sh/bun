"use on demand";
"use among threads";
import { Ctx, isTest, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import { Fixable, Kind, type Meta, On } from "../../rule.ts";
import type { Json } from "../../../sema/json.ts";
import { PreferLowercaseTitleConfig } from "../jest-tests.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Enforce `it`, `test`, `describe`, and `bench` to have descriptions that begin with a lowercase letter. */
export class PreferLowercaseTitle<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: PreferLowercaseTitleConfig,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-lowercase-title", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): PreferLowercaseTitle<RUNNER> {
    return new PreferLowercaseTitle<RUNNER>(PreferLowercaseTitleConfig.new(options), runner);
  }

  start(file: File): true | null {
    return isTest(file, this.runner) || null;
  }

  finish(cx: Pinned<Cx<PreferLowercaseTitle<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, (node, ctx2) => {
      this.value.run(node, ctx2);
    });
  }
}
