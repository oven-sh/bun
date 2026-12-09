"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Cx } from "../../context.ts";
import { Ctx, isTest, mentionsAny, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import { noInterpolationInSnapshotsRun } from "../jest-matchers.ts";
import { EXPECT_BIT, INLINE_SNAPSHOT_MATCHERS_BITS } from "../tables.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Json } from "../../../sema/json.ts";

const MATCHERS: [u32, u32] = INLINE_SNAPSHOT_MATCHERS_BITS;
const START_TABLE_16: Lasting<u32[]> = [MATCHERS[0], MATCHERS[1]];

/** Prevents the use of string interpolations in snapshots. */
export class NoInterpolationInSnapshots<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-interpolation-in-snapshots", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoInterpolationInSnapshots<RUNNER> {
    return new NoInterpolationInSnapshots<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && mentionsAny(file, START_TABLE_16) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<NoInterpolationInSnapshots<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, noInterpolationInSnapshotsRun);
  }
}
