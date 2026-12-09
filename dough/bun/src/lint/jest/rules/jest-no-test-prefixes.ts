"use on demand";
"use among threads";
import { Ctx, isTest, mentionBits_5, mentionsAny, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import { Fixable, Kind, type Meta, On } from "../../rule.ts";
import type { Json } from "../../../sema/json.ts";
import { noTestPrefixesRun } from "../jest-tests.ts";
import { pinned } from "../../../../rust/vec.ts";

const FIT_OR_FDESCRIBE_ETC_BITS: [u32, u32, u32, u32, u32] = mentionBits_5(["fit", "fdescribe", "xit", "xtest", "xdescribe"]);

const START_TABLE_17: Lasting<u32[]> = [
  FIT_OR_FDESCRIBE_ETC_BITS[0],
  FIT_OR_FDESCRIBE_ETC_BITS[1],
  FIT_OR_FDESCRIBE_ETC_BITS[2],
  FIT_OR_FDESCRIBE_ETC_BITS[3],
  FIT_OR_FDESCRIBE_ETC_BITS[4],
];

/** Require using `.only` and `.skip` over `f` and `x`. */
export class NoTestPrefixes<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "no-test-prefixes", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoTestPrefixes<RUNNER> {
    return new NoTestPrefixes<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsAny(file, START_TABLE_17) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<NoTestPrefixes<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, noTestPrefixesRun);
  }
}
