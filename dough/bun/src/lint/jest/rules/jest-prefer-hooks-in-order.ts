"use on demand";
"use among threads";
import { Ctx, isFor, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { mentionsHook, preferHooksInOrderRunOnce } from "../jest-hooks.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Ensures that hooks are in the order that they are called in. */
export class PreferHooksInOrder<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "prefer-hooks-in-order", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PreferHooksInOrder<RUNNER> {
    return new PreferHooksInOrder<RUNNER>(runner);
  }

  start(file: File): true | null {
    "use inline";
    return (isFor(file, this.runner) && mentionsHook(file)) || null;
  }

  finish(cx: Pinned<Cx<PreferHooksInOrder<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    preferHooksInOrderRunOnce(ctx);
  }
}
