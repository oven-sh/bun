"use on demand";
"use among threads";
import { Ctx, isFor, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { NoLargeSnapshotsConfig, mayHaveSnapshot } from "../jest-matchers.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Disallow large snapshots. */
export class NoLargeSnapshots<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: NoLargeSnapshotsConfig,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-large-snapshots", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): NoLargeSnapshots<RUNNER> {
    return new NoLargeSnapshots<RUNNER>(NoLargeSnapshotsConfig.new(options), runner);
  }

  start(file: File): true | null {
    "use inline";
    return (isFor(file, this.runner) && mayHaveSnapshot(file)) || null;
  }

  finish(cx: Pinned<Cx<NoLargeSnapshots<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    this.value.runOnce(ctx);
  }
}
