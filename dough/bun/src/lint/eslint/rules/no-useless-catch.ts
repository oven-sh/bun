"use on demand";
"use among threads";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary `catch` clauses. */
export class NoUselessCatch implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-useless-catch", Kind.Suggestion).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Try]);
  }

  static new(given: Lasting<Json[]>): NoUselessCatch {
    return new NoUselessCatch();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoUselessCatch>>): void {
    const kind = stmt.kind();
    if (!(kind.kind === StmtKindTag.Try && kind.param !== null && kind.handler !== null)) return;
    const param = kind.param;
    const handler = kind.handler;
    const finalizer = kind.finalizer;
    const name = param.pat().asIdent();
    if (name === null) return;
    const block = handler.asBlock();
    const first = block !== null ? block.first(Stmt) : null;
    if (first === null) return;
    const firstKind = first.kind();
    if (firstKind.kind !== StmtKindTag.Throw) return;
    const argument = firstKind.value;
    if (argument.asIdent()?.eq2(name) !== true) return;
    // oxlint points at the parameter, and doesn't look through parentheses.
    if (cx.base.file.language.isOxlint) {
      if (!argument.isParenthesized()) {
        const message = finalizer !== null ? UNNECESSARY_CATCH_CLAUSE : UNNECESSARY_CATCH;
        cx.report(param.pat(), message).firstLabel_2("is caught here").label(first, "and re-thrown here").drop();
      }
      return;
    }
    const clause = stmt.catchClauseSpan();
    if (clause !== null && finalizer !== null) {
      cx.report(clause, UNNECESSARY_CATCH_CLAUSE).hint("It only rethrows. Remove the catch.").drop();
      return;
    }
    cx.report(stmt, UNNECESSARY_CATCH).hint("It only rethrows. Remove the try and catch.").drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const UNNECESSARY_CATCH_CLAUSE: Message = Message.new("unnecessaryCatchClause", "Unnecessary catch clause.");
const UNNECESSARY_CATCH: Message = Message.new("unnecessaryCatch", "Unnecessary try/catch wrapper.");
