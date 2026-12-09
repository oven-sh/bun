"use on demand";
"use among threads";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `continue` statements. */
export class NoContinue implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-continue", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Continue]);
  }

  static new(given: Lasting<Json[]>): NoContinue {
    return new NoContinue();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoContinue>>): void {
    const whole = stmt.span();
    // oxlint reports at the keyword.
    const end = cx.base.file.language.isOxlint ? (whole.start + ("continue".length >>> 0)) >>> 0 : whole.end;
    cx.report(Span.new(whole.start, end), UNEXPECTED).calledWith(stmt).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected use of continue statement.");
