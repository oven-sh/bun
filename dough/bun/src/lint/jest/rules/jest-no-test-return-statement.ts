"use on demand";
"use among threads";
import { Ctx, isFor, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { EXPECT_BIT } from "../tables.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { mentionsBit } from "../../source.ts";
import { noTestReturnStatementRunOnce } from "../jest-tests.ts";
import { pinned } from "../../../../rust/vec.ts";

/** Disallow explicitly returning from tests. */
export class NoTestReturnStatement<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-test-return-statement", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoTestReturnStatement<RUNNER> {
    return new NoTestReturnStatement<RUNNER>(runner);
  }

  start(file: File): true | null {
    return (isFor(file, this.runner) && mentionsBit(file, EXPECT_BIT) && file.hasStmts([StmtTag.Return])) || null;
  }

  finish(cx: Pinned<Cx<NoTestReturnStatement<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    noTestReturnStatementRunOnce(ctx);
  }
}
