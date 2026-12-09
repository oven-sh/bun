"use on demand";
"use among threads";
import { Ctx, isTest, mentionBits, mentionsAny, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";
import { requireToThrowMessageRun } from "../jest-matchers.ts";

const TO_THROW_OR_TO_THROW_ERROR_BITS: [u32, u32] = mentionBits(["toThrow", "toThrowError"]);
const START_TABLE_28: Lasting<u32[]> = [TO_THROW_OR_TO_THROW_ERROR_BITS[0], TO_THROW_OR_TO_THROW_ERROR_BITS[1]];

/** This rule triggers a warning if `toThrow()` or `toThrowError()` is used without an error message. */
export class RequireToThrowMessage<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "require-to-throw-message", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): RequireToThrowMessage<RUNNER> {
    return new RequireToThrowMessage<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && mentionsAny(file, START_TABLE_28) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<RequireToThrowMessage<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, requireToThrowMessageRun);
  }
}
