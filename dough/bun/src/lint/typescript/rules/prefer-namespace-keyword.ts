"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { Modifier, ModuleNameKind } from "../../ast/decl.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Require using `namespace` keyword over `module` keyword to declare custom TypeScript modules. */
export class PreferNamespaceKeyword implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-namespace-keyword", Kind.Suggestion).withFixable(Fixable.Code).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Module]);
  }

  static new(given: Lasting<Json[]>): PreferNamespaceKeyword {
    return new PreferNamespaceKeyword();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<PreferNamespaceKeyword>>): void {
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Module) return;
    const module = kind.value;
    const moduleName = module.getName();
    if (moduleName.kind !== ModuleNameKind.Ident) return;
    const name = moduleName.value;
    // The `B` in `module A.B {}` is part of `A`'s declaration.
    if (!module.usesModuleKeyword() || stmt.span().start === name.start) return;
    const last = stmt.modifiers().last(Modifier);
    const start = last !== null ? skipTrivia(cx.base.file.hir.text, last.span().end) : stmt.span().start;
    const keyword = Span.new(start, (start + ("module".length >>> 0)) >>> 0);
    cx.report(stmt.spanWithoutExport(), USE_NAMESPACE)
      .fix(fixer => pinned(fixerReplace(fixer, keyword, "namespace")))
      .drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const USE_NAMESPACE: Message = Message.new("useNamespace", "Use 'namespace' instead of 'module' to declare custom TypeScript modules.");
