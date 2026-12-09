"use on demand";
"use among threads";
import { Ref } from "../../../../rust/core.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Node } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Config, isObviouslyUsed, noUnusedExpressionsCheck } from "../../eslint/rules/no-unused-expressions.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unused expressions. */
export class NoUnusedExpressions implements Value {
  constructor(readonly config: Config) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unused-expressions", Kind.Suggestion).recommended().withExtendsBaseRule("no-unused-expressions").hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Expr]);
  }

  static new(options: Lasting<Json[]>): NoUnusedExpressions {
    return new NoUnusedExpressions(Config.new(options));
  }

  start(given: File): [Node, u32] | null | undefined {
    return null;
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoUnusedExpressions, [Node, u32] | null>>): void {
    if (isObviouslyUsed(statement)) return;
    const old = cx.state;
    cx.state = null as [Node, u32] | null;
    let prologue = old;
    const ref = new Ref<[Node, u32] | null>(prologue);
    noUnusedExpressionsCheck(this.config, statement, ref, cx);
    prologue = ref.value;
    cx.state = prologue;
  }
}
