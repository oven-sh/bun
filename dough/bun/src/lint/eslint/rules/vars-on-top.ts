"use on demand";
"use among threads";
import { holdsFor } from "../../../../rust/core.ts";
import { type List, body as astBody } from "../../ast/index.ts";
import { nodeFromAstStmtStmt } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { ambientAncestorsHasAmbientTypescriptAncestor } from "../../utils/oxlint.ts";
import { ExprTag, FnKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require `var` declarations be placed at the top of their containing scope. */
export class VarsOnTop implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("vars-on-top", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Var]);
  }

  static new(given: Lasting<Json[]>): VarsOnTop {
    return new VarsOnTop();
  }

  start(given: File): Pinned<AncestorMemo<true>> | null {
    return AncestorMemo.default();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<VarsOnTop, Pinned<AncestorMemo<true>>>>): void {
    // `const`, `let`
    const at = statement.span().start;
    if (at < cx.base.file.hir.text.length && (cx.base.file.hir.text[at] === 99 || cx.base.file.hir.text[at] === 108)) return;
    const declarations = statement.asVar();
    if (declarations === null) return;
    const varDecl = declarations.first(VarDecl);
    if (varDecl === null || varDecl.varKind() !== VarKind.Var) return;
    const parent = statement.parent();
    const isOxlint = cx.base.file.language.isOxlint;
    let isOnTop: boolean;
    switch (parent.kind) {
      case NodeKind.File: {
        const file = parent.value;
        isOnTop = isVarOnTop(statement, astBody(file), true);
        break;
      }
      case NodeKind.Func: {
        const func = parent.value;
        const statements = func.bodyStatements();
        isOnTop =
          statements !== null &&
          holdsFor(func.kind() !== FnKind.StaticBlock, skipsPrologue => isVarOnTop(statement, statements, skipsPrologue));
        break;
      }
      case NodeKind.Stmt: {
        const container = parent.value;
        // ESLint only checks a namespace's body for an exported declaration.
        const kind = container.kind();
        switch (kind.kind) {
          case StmtKindTag.Module: {
            if (statement.isExported() && isOxlint) {
              // oxlint doesn't report it.
              isOnTop = true;
              break;
            }
            const module = kind.value;
            if (statement.isExported()) {
              isOnTop = isVarOnTop(statement, module.body(), true);
              break;
            }
            isOnTop = false;
            break;
          }
          case StmtKindTag.Block: {
            const body = kind.value;
            if (isOxlint) {
              const parent = container.parent();
              if (parent.kind === NodeKind.Func && parent.value.kind() !== FnKind.StaticBlock) {
                // For oxlint, a block directly in a function's body has a top too.
                isOnTop = isVarOnTop(statement, body, true);
                break;
              }
            }
            isOnTop = false;
            break;
          }
          default:
            isOnTop = false;
        }
        break;
      }
      default:
        isOnTop = false;
    }
    if (isOnTop) return;
    // oxlint doesn't report ambient declarations.
    if (isOxlint && ambientAncestorsHasAmbientTypescriptAncestor(cx.state, nodeFromAstStmtStmt(statement))) return;
    cx.report(statement, TOP).drop();
  }
}

const TOP: Message = Message.new("top", "All 'var' declarations must be at the top of the function scope.");

function looksLikeDirective(statement: Stmt): boolean {
  "use inline";
  const kind = statement.kind();
  if (kind.kind === StmtKindTag.Expr) {
    if (kind.value.tag() === ExprTag.String) return true;
  }
  return false;
}

/**
 * True if only variable declarations come before `node`, one of `statements`. With `skipsPrologue`, leading
 * directives and imports don't count.
 */
function isVarOnTop(node: Stmt, statements: List<Stmt>, skipsPrologue: boolean): boolean {
  let isInPrologue = skipsPrologue;
  for (const statement of statements.each(Stmt)) {
    if (isInPrologue) {
      if (looksLikeDirective(statement) || statement.tag() === StmtTag.Import) continue;
      isInPrologue = false;
    }
    if (statement.tag() !== StmtTag.Var) return node.span().start < statement.span().start;
  }
  return true;
}
