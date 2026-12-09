"use on demand";
"use among threads";
import { Ctx, isFor, meta, runnerOf } from "../jest.ts";
import type { Cx } from "../../context.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind, type Meta, On } from "../../rule.ts";
import { RequireHookConfig } from "../jest-hooks.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { pinned } from "../../../../rust/vec.ts";

/**
 * This rule flags any expression that is either at the toplevel of a test file or directly within the body of a `describe`,
 * _except_ for the following
 */
export class RequireHook<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: RequireHookConfig,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "require-hook", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): RequireHook<RUNNER> {
    return new RequireHook<RUNNER>(RequireHookConfig.new(options), runner);
  }

  start(file: File): true | null {
    return (isFor(file, this.runner) && (file.hasExprs([ExprTag.Call]) || file.hasStmts([StmtTag.Var]))) || null;
  }

  finish(cx: Pinned<Cx<RequireHook<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    this.value.runOnce(ctx);
  }
}
