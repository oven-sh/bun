"use on demand";
"use among threads";
import { type Stmt, StmtTag, hasWithStatements } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `with` statements. */
export class NoWith implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-with", Kind.Suggestion).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Block]);
  }

  static new(given: Lasting<Json[]>): NoWith {
    return new NoWith();
  }

  start(file: File): true | null {
    return hasWithStatements(file) ? true : null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoWith>>): void {
    if (stmt.asWith() !== null) {
      const start = stmt.span().start;
      // Before ESLint 10 it's the whole statement.
      const end = cx.base.file.language.eslintMajor < 10 ? stmt.span().end : (start + ("with".length >>> 0)) >>> 0;
      cx.report(Span.new(start, end), UNEXPECTED_WITH).drop();
    }
  }
}

const UNEXPECTED_WITH: Message = Message.new("unexpectedWith", "Unexpected use of 'with' statement.");
