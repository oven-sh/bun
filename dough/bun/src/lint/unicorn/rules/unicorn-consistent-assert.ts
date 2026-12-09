"use on demand";
"use among threads";
import { holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertAfter } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { DeclarationTag, Reference, newDeclaration, nodeDeclaredSymbols, referenceList, variables } from "../../semantic/index.ts";
import { findName } from "../../source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces consistent usage of the `assert` module. */
export class ConsistentAssert implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "consistent-assert", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]);
  }

  static new(given: Lasting<Json[]>): ConsistentAssert {
    return new ConsistentAssert();
  }

  start(file: File): true | null {
    "use inline";
    const modules = "node:assert";
    const modules2 = "assert/strict";
    const modules3 = "node:assert/strict";
    const all: Lasting<string[]> = ["assert", modules, modules2, modules3];
    return all.some(x => findName(file, x) !== null) || null;
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<ConsistentAssert>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Import) return;
    const import_ = kind.value;
    const isAssertModule = import_.spec().isAny(["assert", "node:assert"]);
    if (!isAssertModule && !import_.spec().isAny(["assert/strict", "node:assert/strict"])) return;
    const file = cx.base.file;
    for (const symbol of nodeDeclaredSymbols({ kind: NodeKind.Stmt, value: stmt }).all()) {
      const symbolFile = symbol.file;
      const variable = symbol.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(symbolFile).declarationsOf(variable) : [];
      const found = decls.some(item => {
        const declaration = newDeclaration(symbolFile, item);
        if (declaration.kind === DeclarationTag.ImportDefault) return declaration.value.stmt().eq(stmt);
        if (declaration.kind === DeclarationTag.ImportSpec) {
          const specifier = declaration.value;
          const imported = specifier.imported();
          // Not `{ "strict" as assert }`.
          const holds =
            specifier.import().stmt().eq(stmt) &&
            (imported.name.is("default") || (isAssertModule && imported.name.is("strict"))) &&
            holdsFor(slice(file, imported.span()), it => !(it.length > 0 && (it[0] === 39 || it[0] === 34)));
          return holds;
        }
        return false;
      });
      if (!found) continue;
      const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      for (const item of ofVariable) {
        const reference: Expr | null = new Reference(symbol.file, list[item]).expr();
        if (reference === null) continue;
        // oxlint reports the callee of the call that directly contains the reference, so also the `foo` in
        // `foo(assert)`.
        const parent = reference.parent();
        let ident: Expr;
        if (reference.isParenthesized()) {
          ident = reference;
        } else if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Call) {
          const call = parent.value;
          const callee = call.callee();
          if (callee !== null && callee.tag() === ExprTag.Ident && !callee.isParenthesized()) ident = callee;
          else continue;
        } else {
          continue;
        }
        const ident2 = ident;
        const gone = pinned(
          cx
            .report(ident2, INCONSISTENT_ASSERT_USAGE)
            .calledWith(stmt)
            .data("assert_identifier", ident2.text())
            .fix(fixer => pinned(fixerInsertAfter(fixer, ident2, ".ok"))),
        );
        gone.drop();
      }
    }
  }
}

const INCONSISTENT_ASSERT_USAGE: Message = Message.new("", "Inconsistent assert usage.");
