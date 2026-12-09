"use on demand";
"use among threads";
import { ExportSpec } from "../../ast/decl.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { DeclarationKind, declarationKind_586, declarationParent, newDeclaration, nodeScope, variables } from "../../semantic/index.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid the use of mutable exports with `var` or `let`. */
export class NoMutableExports implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-mutable-exports", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Var, StmtTag.ExportDefault, StmtTag.ExportNamed]);
  }

  static new(given: Lasting<Json[]>): NoMutableExports {
    return new NoMutableExports();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoMutableExports>>): void {
    switch (stmt.tag()) {
      case StmtTag.Var:
        if (stmt.isExported()) {
          checkDeclaration(stmt, stmt, cx);
          return;
        }
        return;
      case StmtTag.ExportDefault: {
        const kind = stmt.kind();
        if (kind.kind === StmtKindTag.ExportDefault) {
          const name = kind.value.asIdent();
          if (name !== null) {
            checkDeclarationsInScope(stmt, name, cx);
            return;
          }
        }
        return;
      }
      case StmtTag.ExportNamed: {
        const kind = stmt.kind();
        if (kind.kind === StmtKindTag.ExportNamed) {
          const export_ = kind.value;
          if (!export_.hasFrom()) {
            // For oxlint the name in `export { type a }` and `export type { a }` refers to a type.
            const isOxlint = cx.base.file.language.isOxlint;
            for (const specifier of export_.items().each(ExportSpec)) {
              if (!(isOxlint && (export_.isTypeOnly() || specifier.isTypeOnly())))
                checkDeclarationsInScope(stmt, specifier.local().name, cx);
            }
            return;
          }
        }
        return;
      }
      default:
        return;
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const MUTABLE: Message = Message.new("", "Exporting mutable '{{kind}}' binding, use 'const' instead.");

/** `export`: the exporting statement, which is the node oxlint runs the rule on. */
function checkDeclaration(declaration: Stmt, export_: Stmt, cx: Pinned<Cx<NoMutableExports>>): void {
  const declarationKind = declaration.kind();
  if (declarationKind.kind !== StmtKindTag.Var) return;
  const declarators = declarationKind.value;
  const varDecl = declarators.first(VarDecl);
  const varKind = varDecl !== null ? varDecl.varKind() : null;
  let kind: string;
  if (varKind !== null && varKind === VarKind.Var) kind = "var";
  else if (varKind !== null && varKind === VarKind.Let) kind = "let";
  else return;
  cx.report(declaration.spanWithoutExport(), MUTABLE).calledWith(export_).data("kind", kind).drop();
}

function checkDeclarationsInScope(export_: Stmt, name: Name, cx: Pinned<Cx<NoMutableExports>>): void {
  const symbol = nodeScope({ kind: NodeKind.Stmt, value: export_ }).getName(name);
  if (symbol === null) return;
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  for (const item of all) {
    const declaration = newDeclaration(file, item);
    if (declarationKind_586(declaration) === DeclarationKind.Variable) {
      const node = declarationParent(declaration);
      if (node !== null && node.kind === NodeKind.Stmt) {
        const parent = node.value;
        checkDeclaration(parent, export_, cx);
      }
    }
  }
}
