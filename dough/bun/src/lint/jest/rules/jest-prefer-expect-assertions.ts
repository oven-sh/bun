"use on demand";
"use among threads";
import { Ctx, isFor, mayHavePossibleJestCallNode, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { PreferExpectAssertionsConfig } from "../jest-expect.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Enforces that every test has either `expect.assertions(<number>)` or `expect.hasAssertions()` as its first expression. */
export class PreferExpectAssertions<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: PreferExpectAssertionsConfig,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-expect-assertions", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): PreferExpectAssertions<RUNNER> {
    return new PreferExpectAssertions<RUNNER>(PreferExpectAssertionsConfig.new(options), runner);
  }

  start(file: File): true | null {
    "use inline";
    return (isFor(file, this.runner) && mayHavePossibleJestCallNode(file)) || null;
  }

  finish(cx: Pinned<Cx<PreferExpectAssertions<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    this.value.runOnce(ctx);
  }
}
