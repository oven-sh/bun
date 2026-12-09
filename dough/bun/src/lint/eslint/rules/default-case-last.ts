"use on demand";
"use among threads";
import { Case, type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce `default` clauses in `switch` statements to be last. */
export class DefaultCaseLast implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("default-case-last", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Switch]);
  }

  static new(given: Lasting<Json[]>): DefaultCaseLast {
    return new DefaultCaseLast();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<DefaultCaseLast>>): void {
    const stmtSwitch = stmt.asSwitch();
    if (stmtSwitch === null) return;
    const cases = stmtSwitch[1];
    const default_ = cases.find(Case, case2 => case2.isDefault());
    if (default_ !== null && cases.last(Case)?.eq(default_) !== true) {
      const whole = default_.span();
      // oxlint reports at the keyword.
      const end = cx.base.file.language.isOxlint ? (whole.start + ("default".length >>> 0)) >>> 0 : whole.end;
      cx.report(Span.new(whole.start, end), NOT_LAST).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NOT_LAST: Message = Message.new("notLast", "Default clause should be the last clause.");
