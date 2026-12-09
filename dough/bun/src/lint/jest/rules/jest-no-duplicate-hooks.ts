"use on demand";
"use among threads";
import { Ctx, isFor, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { mentionsHook, noDuplicateHooksRunOnce } from "../jest-hooks.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Disallows duplicate hooks in describe blocks. */
export class NoDuplicateHooks<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-duplicate-hooks", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoDuplicateHooks<RUNNER> {
    return new NoDuplicateHooks<RUNNER>(runner);
  }

  start(file: File): true | null {
    "use inline";
    return (isFor(file, this.runner) && mentionsHook(file)) || null;
  }

  finish(cx: Pinned<Cx<NoDuplicateHooks<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    noDuplicateHooksRunOnce(ctx);
  }
}
