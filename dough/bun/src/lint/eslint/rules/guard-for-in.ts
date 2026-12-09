"use on demand";
"use among threads";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Require `for-in` loops to include an `if` statement. */
export class GuardForIn implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("guard-for-in", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.ForIn]);
  }

  static new(given: Lasting<Json[]>): GuardForIn {
    return new GuardForIn();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<GuardForIn>>): void {
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.ForIn) {
      const expr = kind.expr;
      if (!isGuarded(kind.body)) {
        const whole = stmt.span();
        // oxlint reports the head, which it assumes ends one byte after the object.
        const end = cx.base.file.language.isOxlint ? (expr.outerSpan().end + 1) >>> 0 : whole.end;
        cx.report(Span.new(whole.start, end), WRAP).drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const WRAP: Message = Message.new(
  "wrap",
  "The body of a for-in should be wrapped in an if statement to filter unwanted properties from the prototype.",
);

/** True for `continue`, or a block that contains only a `continue`. */
function isContinue(stmt: Stmt): boolean {
  const kind = stmt.kind();
  if (kind.kind === StmtKindTag.Continue) return true;
  if (kind.kind === StmtKindTag.Block) {
    const statements = kind.value;
    if (statements.getLen(Stmt) !== 1) return false;
    const stmt = statements.first(Stmt);
    return stmt !== null && stmt.tag() === StmtTag.Continue;
  }
  return false;
}

function isGuarded(body: Stmt): boolean {
  const kind = body.kind();
  if (kind.kind === StmtKindTag.Empty || kind.kind === StmtKindTag.If) return true;
  if (kind.kind === StmtKindTag.Block) {
    const statements = kind.value;
    const stmt = statements.first(Stmt);
    const stmtKind = stmt !== null ? stmt.kind() : null;
    if (stmtKind === null) return true;
    if (stmtKind !== null && stmtKind.kind === StmtKindTag.If) {
      const yes = stmtKind.yes;
      return statements.getLen(Stmt) === 1 || isContinue(yes);
    }
    return false;
  }
  return false;
}
