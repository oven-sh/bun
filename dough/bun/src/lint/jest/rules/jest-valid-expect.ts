"use on demand";
"use among threads";
import { Ctx, JEST, isFor, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { ValidExpectConfig } from "../jest-expect.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Checks that `expect()` is called correctly. */
export class ValidExpect<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: ValidExpectConfig,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "valid-expect", Kind.Problem).getHasSuggestions().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): ValidExpect<RUNNER> {
    "use inline";
    return new ValidExpect<RUNNER>(ValidExpectConfig.new(options, runner !== JEST), runner);
  }

  start(file: File): true | null {
    return (isFor(file, this.runner) && mentionsBit(file, EXPECT_BIT)) || null;
  }

  finish(cx: Pinned<Cx<ValidExpect<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    this.value.runOnce(ctx);
  }
}
