"use on demand";
"use among threads";
import { Ctx, isFor, mentionBits, mentionsAny, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { SNAPSHOT_MATCHERS, type SnapshotHintMode, newSnapshotHintMode, snapshotHintModeRunOnce } from "../jest-matchers.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";

const SNAPSHOT_MATCHERS_BITS: [u32, u32] = mentionBits(SNAPSHOT_MATCHERS);
const START_TABLE_22: Lasting<u32[]> = [SNAPSHOT_MATCHERS_BITS[0], SNAPSHOT_MATCHERS_BITS[1]];

/** Enforces including a hint string with snapshot matchers (toMatchSnapshot and toThrowErrorMatchingSnapshot). */
export class PreferSnapshotHint<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: SnapshotHintMode,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "prefer-snapshot-hint", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): PreferSnapshotHint<RUNNER> {
    "use inline";
    return new PreferSnapshotHint<RUNNER>(newSnapshotHintMode(options), runner);
  }

  start(file: File): true | null {
    return (isFor(file, this.runner) && mentionsBit(file, EXPECT_BIT) && mentionsAny(file, START_TABLE_22)) || null;
  }

  finish(cx: Pinned<Cx<PreferSnapshotHint<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    snapshotHintModeRunOnce(this.value, ctx);
  }
}
