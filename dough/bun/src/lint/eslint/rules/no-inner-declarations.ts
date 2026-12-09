"use on demand";
"use among threads";
import { nodeAsFunc } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectStr, optionsIsEmpty, optionsObject, optionsStr } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isStrictMode } from "../../utils/oxlint.ts";
import { FnKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow variable or `function` declarations in nested blocks. */
export class NoInnerDeclarations implements Value {
  constructor(
    readonly isBoth: boolean,
    readonly allowsBlockScopedFunctions: boolean,
    readonly hasOptions: boolean,
    /** An oxlint option. */
    readonly allowsNamespaces: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-inner-declarations", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Fn, StmtTag.Var]);
  }

  /**
   * oxlint 1.87's rule. Without options it allows no function in a block. Anything in a namespace isn't at the root,
   * exported or not. It reports at the keyword.
   */
  checkAsOxlint(statement: Stmt, cx: Pinned<Cx<NoInnerDeclarations, Pinned<AncestorMemo<FnKind>>>>): void {
    const statementKind = statement.kind();
    let kind: string;
    let keyword: string;
    if (statementKind.kind === StmtKindTag.Fn && statementKind.value.hasBody()) {
      const func = statementKind.value;
      if (!this.isBoth && this.hasOptions && this.allowsBlockScopedFunctions) {
        const scope = func.scope();
        const outerScope = scope !== null ? scope.parent() : null;
        if (outerScope !== null && isStrictMode(outerScope, cx.base.file)) return;
      }
      kind = "function";
      keyword = "function";
    } else {
      if (statementKind.kind !== StmtKindTag.Var) return;
      const declarations = statementKind.value;
      if (!this.isBoth) return;
      const varDecl = declarations.first(VarDecl);
      if (varDecl === null || varDecl.varKind() !== VarKind.Var) return;
      kind = "variable";
      keyword = "var";
    }
    const parent = statement.parent();
    const isInNamespace = parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Module;
    const isAllowed = isInNamespace ? this.allowsNamespaces : isAtRoot(statement);
    if (!isAllowed) {
      const body = getAllowedBodyDescription(statement, cx);
      const start = statement.spanWithoutExport().start;
      cx.report(Span.new(start, (start + (keyword.length >>> 0)) >>> 0), MOVE_DECL_TO_ROOT)
        .data("type", kind)
        .data("body", body)
        .drop();
    }
  }

  function(statement: Stmt, cx: Pinned<Cx<NoInnerDeclarations, Pinned<AncestorMemo<FnKind>>>>): void {
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Fn) return;
    const func = kind.value;
    if (!func.hasBody() || isAtRoot(statement)) return;
    if (this.allowsBlockScopedFunctions && cx.base.file.language.ecmaVersion >= 2015) {
      const scope = func.scope();
      const scope2 = scope !== null ? scope.parent() : null;
      if (scope2 !== null && scope2.isStrict()) return;
    }
    const body = getAllowedBodyDescription(statement, cx);
    cx.report(statement, MOVE_DECL_TO_ROOT).data("type", "function").data("body", body).drop();
  }

  static new(options: Lasting<Json[]>): NoInnerDeclarations {
    "use inline";
    return new NoInnerDeclarations(
      /* isBoth */ optionsStr(options, 0) === "both",
      /* allowsBlockScopedFunctions */ objectStr(optionsObject(options, 1), "blockScopedFunctions") !== "disallow",
      !optionsIsEmpty(options),
      /* allowsNamespaces */ objectStr(optionsObject(options, 1), "namespaces") === "allow",
    );
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new().withStmts([StmtTag.Fn]);
    if (this.isBoth) on = on.withStmts([StmtTag.Var]);
    return on.copy();
  }

  start(given: File): Pinned<AncestorMemo<FnKind>> | null {
    return AncestorMemo.default();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoInnerDeclarations, Pinned<AncestorMemo<FnKind>>>>): void {
    if (cx.base.file.language.isOxlint) {
      this.checkAsOxlint(statement, cx);
      return;
    }
    const tag = statement.tag();
    if (tag === StmtTag.Fn) {
      this.function(statement, cx);
      return;
    }
    if (tag === StmtTag.Var) {
      const kind = statement.kind();
      if (kind.kind !== StmtKindTag.Var) return;
      const declarations = kind.value;
      const varDecl = declarations.first(VarDecl);
      if (varDecl !== null && varDecl.varKind() === VarKind.Var && !isAtRoot(statement)) {
        const body = getAllowedBodyDescription(statement, cx);
        cx.report(statement, MOVE_DECL_TO_ROOT).data("type", "variable").data("body", body).drop();
      }
    }
  }
}

const MOVE_DECL_TO_ROOT: Message = Message.new("moveDeclToRoot", "Move {{type}} declaration to {{body}} root.");

/** True if it's directly in the file, a function body or a static block, or it's exported. */
function isAtRoot(statement: Stmt): boolean {
  "use inline";
  const parent = statement.parent();
  return parent.kind === NodeKind.File || parent.kind === NodeKind.Func || statement.isExported();
}

/** ESLint's `getAllowedBodyDescription`. */
function getAllowedBodyDescription(statement: Stmt, cx: Pinned<Cx<NoInnerDeclarations, Pinned<AncestorMemo<FnKind>>>>): string {
  const enclosingFunction = cx.state.find({ kind: NodeKind.Stmt, value: statement }, (given, parent) => {
    const func = nodeAsFunc(parent);
    return func !== null ? func.kind() : null;
  });
  if (enclosingFunction !== null && enclosingFunction === FnKind.StaticBlock) return "class static block body";
  if (enclosingFunction !== null) return "function body";
  return "program";
}
