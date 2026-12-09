"use on demand";
"use among threads";
import { Ctx, isTest, mentionBits_3, mentionsAny, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { noFocusedTestsRun } from "../jest-tests.ts";
import { pinned } from "../../../../rust/vec.ts";

const ONLY_OR_FIT_ETC_BITS: [u32, u32, u32] = mentionBits_3(["only", "fit", "fdescribe"]);
const START_TABLE_15: Lasting<u32[]> = [ONLY_OR_FIT_ETC_BITS[0], ONLY_OR_FIT_ETC_BITS[1], ONLY_OR_FIT_ETC_BITS[2]];

/**
 * This rule reminds you to remove `.only` from your tests by raising a warning whenever you are using the exclusivity
 * feature.
 */
export class NoFocusedTests<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "no-focused-tests", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoFocusedTests<RUNNER> {
    return new NoFocusedTests<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsAny(file, START_TABLE_15) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<NoFocusedTests<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, noFocusedTestsRun);
  }
}
