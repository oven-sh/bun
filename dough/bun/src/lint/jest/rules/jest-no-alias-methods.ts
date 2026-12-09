"use on demand";
"use among threads";
import { ALIASES, noAliasMethodsRun } from "../jest-matchers.ts";
import { Ctx, isTest, mentionBits_11, mentionsAny, meta, runOnJestNodes, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import { Fixable, Kind, type Meta, On } from "../../rule.ts";
import type { Json } from "../../../sema/json.ts";
import { mentionsBit } from "../../source.ts";
import { pinned } from "../../../../rust/vec.ts";

const ALIASES_BITS: Lasting<u32[]> = mentionBits_11(ALIASES);

/** Enforces Jest's canonical matcher names instead of aliases. */
export class NoAliasMethods<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "no-alias-methods", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoAliasMethods<RUNNER> {
    return new NoAliasMethods<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (mentionsBit(file, EXPECT_BIT) && mentionsAny(file, ALIASES_BITS) && isTest(file, this.runner)) || null;
  }

  finish(cx: Pinned<Cx<NoAliasMethods<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, noAliasMethodsRun);
  }
}
