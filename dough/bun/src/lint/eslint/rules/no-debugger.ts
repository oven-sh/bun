"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { NodeKind } from "../../../ahead.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the use of `debugger`. */
export class NoDebugger implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-debugger", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Debugger]);
  }

  static new(given: Lasting<Json[]>): NoDebugger {
    return new NoDebugger();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoDebugger>>): void {
    const report = pinned(cx.report(stmt, UNEXPECTED));
    let reportLives = true;
    try {
      // oxlint suggests removing it, or replacing it with a block where a statement is required.
      if (cx.base.file.language.isOxlint) {
        const parent = stmt.parent();
        let isBody: boolean;
        done2: {
          if (parent.kind === NodeKind.Stmt) {
            const parent2 = parent.value;
            switch (parent2.tag()) {
              case StmtTag.If:
              case StmtTag.While:
              case StmtTag.For:
              case StmtTag.ForIn:
              case StmtTag.ForOf:
                isBody = true;
                break done2;
            }
          }
          isBody = false;
        }
        const isBody22 = isBody;
        reportLives = false;
        report.fix(fixer => pinned(fixerReplace(fixer, stmt, isBody22 ? "{}" : ""))).drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected 'debugger' statement.");
