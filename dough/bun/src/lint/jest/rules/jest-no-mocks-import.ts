"use on demand";
"use among threads";
import { Ctx, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { mentionsBit } from "../../source.ts";
import { noMocksImportRunOnce } from "../jest-mocks.ts";
import { pinned } from "../../../../rust/vec.ts";

/** This rule reports imports from a path containing a `__mocks__` component. */
export class NoMocksImport<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-mocks-import", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoMocksImport<RUNNER> {
    return new NoMocksImport<RUNNER>(runner);
  }

  start(file: File): true | null {
    return file.hasStmts([StmtTag.Import]) || mentionsBit(file, REQUIRE_BIT) || null;
  }

  finish(cx: Pinned<Cx<NoMocksImport<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    noMocksImportRunOnce(ctx);
  }
}
