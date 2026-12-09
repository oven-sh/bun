"use on demand";
"use among threads";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";

/**
 * True if ESTree has an `ExpressionStatement` for `statement`. The head of a `for` and the object
 * of a `with` are statements here and bare expressions there.
 */
export function isExpressionStatement(statement: Stmt): boolean {
  "use inline";
  return statement.tag() === StmtTag.Expr && !statement.isWrapper();
}
