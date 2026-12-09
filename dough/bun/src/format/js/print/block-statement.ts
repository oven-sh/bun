"use on demand";
"use among threads";
import { blockIndent, hardLineBreak } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { type AstNodes, AstNodesKind, astParent } from "../ast-nodes.ts";
import { stmtFinalizer } from "../fields.ts";
import { FormatStatements } from "./program.ts";
import { danglingComments, formatDanglingCommentsFmt, formatDanglingCommentsWithBlockIndent } from "../trivia.ts";
import { flavorIsOxfmt } from "../../options.ts";
import type { List } from "../../../lint/ast/index.ts";
import { Stmt, StmtTag } from "../../../lint/ast/stmt.ts";

/** `{ .. }` */
export function writeBlockStatement(statement: Stmt, body: List<Stmt>, f: Pinned<IrFormatterFormatter>): void {
  "use noinline";
  write(f, "{");
  if (isEmptyBlock(body)) {
    const dangling = f.comments().ofNode({ kind: AstNodesKind.BlockStatement, value: statement }).dangling;
    if (!dangling.isEmpty()) {
      formatDanglingCommentsFmt(
        formatDanglingCommentsWithBlockIndent(danglingComments({ kind: AstNodesKind.BlockStatement, value: statement })),
        f,
      );
    } else if (isNonCollapsible(astParent(statement), f)) {
      hardLineBreak().fmt(f);
    }
  } else {
    blockIndent(new FormatStatements(body)).fmt(f);
  }
  write(f, "}");
}

/** True if the block contains only empty statements. */
export function isEmptyBlock(block: List<Stmt>): boolean {
  return block.every(Stmt, stmt => stmt.tag() === StmtTag.Empty);
}

/** True if an empty block in `parent` is printed as `{\n}` instead of `{}`. */
function isNonCollapsible(parent: AstNodes, f: Pinned<IrFormatterFormatter>): boolean {
  switch (parent.kind) {
    case AstNodesKind.FunctionBody:
      // `function a() { {} }`: a statement in the body, not the body.
      return !emptyBlockInFunctionBodyCollapses(f);
    case AstNodesKind.ForStatement:
    case AstNodesKind.WhileStatement:
    case AstNodesKind.DoWhileStatement:
    case AstNodesKind.TSModuleDeclaration:
    case AstNodesKind.TSGlobalDeclaration:
      return false;
    case AstNodesKind.CatchClause: {
      const statement = parent.value;
      return stmtFinalizer(statement) !== null;
    }
    default:
      return true;
  }
}

function emptyBlockInFunctionBodyCollapses(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}
