"use on demand";
"use among threads";
import { Ctx, isFor, mayHavePossibleJestCallNode, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { maxNumberOfTopLevelDescribes, requireTopLevelDescribeRunOnce } from "../jest-tests.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Requires test cases and hooks to be inside a top-level `describe` block. */
export class RequireTopLevelDescribe<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: u32,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "require-top-level-describe", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): RequireTopLevelDescribe<RUNNER> {
    return new RequireTopLevelDescribe<RUNNER>(maxNumberOfTopLevelDescribes(options), runner);
  }

  start(file: File): true | null {
    "use inline";
    return (isFor(file, this.runner) && mayHavePossibleJestCallNode(file)) || null;
  }

  finish(cx: Pinned<Cx<RequireTopLevelDescribe<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    requireTopLevelDescribeRunOnce(this.value, ctx);
  }
}
