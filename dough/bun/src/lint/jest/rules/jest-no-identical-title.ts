"use on demand";
"use among threads";
import { Ctx, isFor, mentionsDescribe, mentionsTest, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { noIdenticalTitleRunOnce } from "../jest-tests.ts";
import { pinned } from "../../../../rust/vec.ts";

/** This rule looks at the title of every test and test suite. */
export class NoIdenticalTitle<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-identical-title", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoIdenticalTitle<RUNNER> {
    return new NoIdenticalTitle<RUNNER>(runner);
  }

  start(file: File): true | null {
    "use inline";
    return (isFor(file, this.runner) && (mentionsTest(file) || mentionsDescribe(file))) || null;
  }

  finish(cx: Pinned<Cx<NoIdenticalTitle<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    noIdenticalTitleRunOnce(ctx);
  }
}
