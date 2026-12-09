"use on demand";
"use among threads";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { TypeParam } from "../../ast/decl.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  type Scope,
  declarationNameSpan,
  newDeclaration,
  nodeScope,
  variables,
} from "../../semantic/index.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unsafe declaration merging. */
export class NoUnsafeDeclarationMerging implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unsafe-declaration-merging", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Class, StmtTag.Interface]);
  }

  static new(given: Lasting<Json[]>): NoUnsafeDeclarationMerging {
    return new NoUnsafeDeclarationMerging();
  }

  start(file: File): true | null {
    // Only needed if a class and an interface share a name.
    const all = file.stmtsOf(StmtTag.Class);
    const classes = pinned(new Vec<Name>(96));
    for (const item of all) {
      const f = (it: Stmt): Ident | null => {
        const class2 = it.asClass();
        if (class2 === null) return null;
        return class2.getName();
      };
      const ident = f(Stmt.fromRaw(file, item));
      if (ident === null) continue;
      classes.push(ident.name);
    }
    let left = mappedList<u32, Stmt>(file.stmtsOf(StmtTag.Interface), item => Stmt.fromRaw(file, item)).all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const interface2 = left2[0].asInterface();
      if (interface2 === null) continue;
      const name = interface2.getName().name;
      if (classes.all().some(other => other.eq2(name))) {
        found = true;
        break;
      }
    }
    return found ? true : null;
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoUnsafeDeclarationMerging>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Class) {
      const class_ = kind.value;
      // Whatever merges with the class is in the scope around the class's own scope.
      const name = class_.getName();
      if (name !== null) {
        const scope2 = class_.scope();
        const scope: Scope | null = scope2 !== null ? scope2.parent() : null;
        if (scope !== null) {
          checkUnsafeDeclaration(
            scope,
            name,
            it => {
              if (it.kind === DeclarationTag.Interface) return true;
              return false;
            },
            cx,
          );
          return;
        }
      }
      return;
    }
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      // Upstream looks in the interface's scope. With type parameters that's the interface's own scope, which
      // only declares those. oxlint looks in the scope around it.
      const own = nodeScope({ kind: NodeKind.Stmt, value: statement });
      const isEmpty = interface_.typeParams().isEmpty(TypeParam);
      let scope: Scope | null;
      if (isEmpty) {
        scope = own;
      } else {
        const parent = own.parent();
        scope = parent !== null && cx.base.file.language.isOxlint ? parent : null;
      }
      if (scope !== null) {
        checkUnsafeDeclaration(
          scope,
          interface_.getName(),
          it => {
            if (it.kind === DeclarationTag.Class) return true;
            return false;
          },
          cx,
        );
      }
    }
  }
}

const UNSAFE_MERGING: Message = Message.new("unsafeMerging", "Unsafe declaration merging between classes and interfaces.");

function checkUnsafeDeclaration(
  scope: Scope,
  name: Ident,
  isUnsafeKind: (a: Declaration) => boolean,
  cx: Pinned<Cx<NoUnsafeDeclarationMerging>>,
): void {
  const variable = scope.getName(name.name);
  if (variable === null) return;
  // oxlint compares a declaration with the name's first declaration, which is also what it points at.
  if (cx.base.file.language.isOxlint) {
    const file = variable.file;
    const variable2 = variable.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    const variableFile = variable.file;
    const variable3 = variable.variable();
    const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
    let first: Declaration | null = null;
    for (const decl of decls) {
      first = newDeclaration(variableFile, decl);
      break;
    }
    if (first !== null && isUnsafeKind(first)) {
      const reportSpan = declarationNameSpan(first);
      if (reportSpan !== null) cx.report(reportSpan, UNSAFE_MERGING).label(name, "").drop();
    }
    return;
  }
  const file = variable.file;
  const variable2 = variable.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  const variableFile = variable.file;
  const variable3 = variable.variable();
  const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
  if (decls.length > 1) {
    const file = variable.file;
    const variable2 = variable.variable();
    const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    if (decls2.some(x => isUnsafeKind(newDeclaration(file, x)))) {
      cx.report(name, UNSAFE_MERGING).hint("TypeScript doesn't check that the class sets the interface's properties.").drop();
    }
  }
}
