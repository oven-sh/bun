"use on demand";
"use among threads";
import { Ctx, isTest, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import { Fixable, Kind, type Meta, On } from "../../rule.ts";
import type { Json } from "../../../sema/json.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { mentionsBit } from "../../source.ts";
import { paddingAroundBlocksRun } from "../jest-tests.ts";
import { pinned } from "../../../../rust/vec.ts";

const AFTER_ALL_BIT: u32 = bitOfName("afterAll");

/** This rule enforces a line of padding before and after 1 or more `afterAll` statements. */
export class PaddingAroundAfterAllBlocks<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "padding-around-after-all-blocks", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): PaddingAroundAfterAllBlocks<RUNNER> {
    return new PaddingAroundAfterAllBlocks<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, AFTER_ALL_BIT) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<PaddingAroundAfterAllBlocks<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    paddingAroundBlocksRun(ctx, false);
  }
}
