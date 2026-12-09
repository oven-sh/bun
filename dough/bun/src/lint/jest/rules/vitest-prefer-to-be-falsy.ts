"use on demand";
"use among threads";
import { Ctx, isTest, mentionsAny, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { START_TABLE_21, START_TABLE_23 } from "../tables.ts";
import { pinned } from "../../../../rust/vec.ts";
import { preferToBeSimplyBoolRun } from "../jest-matchers.ts";

/** Prefer `toBeFalsy()` over `toBe(false)`, or `toBeTruthy()` over `toBe(true)`. */
export class PreferToBeFalsy<RUNNER extends Exact<number>, TRUTHY extends Exact<boolean>> implements Value {
  constructor(
    readonly runner: RUNNER,
    readonly truthy: TRUTHY,
  ) {}

  static META<RUNNER extends Exact<number>, TRUTHY extends Exact<boolean>>(runner: RUNNER, truthy: TRUTHY): Pinned<Meta> {
    "use inline";
    return meta(runner, truthy ? "prefer-to-be-truthy" : "prefer-to-be-falsy", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>, TRUTHY extends Exact<boolean>>(
    given: Lasting<Json[]>,
    runner: RUNNER,
    truthy: TRUTHY,
  ): PreferToBeFalsy<RUNNER, TRUTHY> {
    return new PreferToBeFalsy<RUNNER, TRUTHY>(runner, truthy);
  }

  start(file: File): true | null {
    return (mentionsAny(file, START_TABLE_23) && mentionsAny(file, START_TABLE_21) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<PreferToBeFalsy<RUNNER, TRUTHY>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, (node, ctx2) => {
      preferToBeSimplyBoolRun(node, ctx2, this.truthy);
    });
  }
}
