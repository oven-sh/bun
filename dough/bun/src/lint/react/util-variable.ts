"use on demand";
"use among threads";
import { pinned } from "../../../rust/vec.ts";
import type { Expr } from "../ast/expr.ts";
import type { Name } from "../ast/name.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import {
  type Declaration,
  DeclarationTag,
  Scope,
  type SemanticSymbol,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  nodeScope,
  scopeTree,
  variables,
} from "../semantic/index.ts";
import type { Variable } from "../semantic/variable.ts";
import type { Decl } from "../../sema/bind/index.ts";

/** `getVariableFromContext`. In each scope it also searches the first child scope, and that scope's first child. */
export function variableFromContext(node: Node, name: Name): Variable | null {
  const from = nodeScope(node);
  const iterator = pinned(from.chain());
  let found: Variable | null = null;
  for (;;) {
    const iteratorScope = iterator.iteratorNext();
    if (iteratorScope === null) break;
    const variable = iteratorScope.variable(name);
    let variable2: Variable | null;
    if (variable !== null) {
      variable2 = variable;
    } else {
      const f = (): Variable | null => {
        const { file, id } = iteratorScope;
        const scopes = scopeTree(file).scopes;
        const next = (id + 1) >>> 0;
        const last = iteratorScope.data().last;
        let next2 = next;
        const next3 = (): Scope | null => {
          while (next2 <= last) {
            const child = next2;
            if (child >= scopes.length) return null;
            const data = scopes.room[child];
            next2 = (data.last + 1) >>> 0;
            if (data.parent === id) return Scope.new(file, child);
          }
          return null;
        };
        const { file: file2, id: id2 } = iteratorScope;
        const scopes2 = scopeTree(file2).scopes;
        const next4 = (id2 + 1) >>> 0;
        const iteratorScopeLast = iteratorScope.data().last;
        let next5: u32 = next4;
        const next6 = (): Scope | null => {
          while (next5 <= iteratorScopeLast) {
            const child = next5;
            if (child >= scopes2.length) return null;
            const data = scopes2.room[child];
            next5 = (data.last + 1) >>> 0;
            if (data.parent === id2) return Scope.new(file2, child);
          }
          return null;
        };
        let scope2: Scope | null = null;
        for (let item = next6(); item !== null; item = next6()) {
          scope2 = item;
          break;
        }
        const child = scope2;
        if (child === null) return null;
        const childName = child.getName(name);
        let symbol2: SemanticSymbol | null;
        if (childName !== null) {
          symbol2 = childName;
        } else {
          const f = (): SemanticSymbol | null => {
            const { file, id } = child;
            const scopes = scopeTree(file).scopes;
            const next = (id + 1) >>> 0;
            const last = child.data().last;
            let next2 = next;
            const next10 = (): Scope | null => {
              while (next2 <= last) {
                const child = next2;
                if (child >= scopes.length) return null;
                const data = scopes.room[child];
                next2 = (data.last + 1) >>> 0;
                if (data.parent === id) return Scope.new(file, child);
              }
              return null;
            };
            const { file: file2, id: id2 } = child;
            const scopes2 = scopeTree(file2).scopes;
            const next11 = (id2 + 1) >>> 0;
            const childLast = child.data().last;
            let next12: u32 = next11;
            const next13 = (): Scope | null => {
              while (next12 <= childLast) {
                const child = next12;
                if (child >= scopes2.length) return null;
                const data = scopes2.room[child];
                next12 = (data.last + 1) >>> 0;
                if (data.parent === id2) return Scope.new(file2, child);
              }
              return null;
            };
            let scope2: Scope | null = null;
            for (let item = next13(); item !== null; item = next13()) {
              scope2 = item;
              break;
            }
            if (scope2 === null) return null;
            return scope2.getName(name);
          };
          symbol2 = f();
        }
        if (symbol2 === null) return null;
        return symbol2.variableIn(from);
      };
      variable2 = f();
    }
    if (variable2 !== null) {
      found = variable2;
      break;
    }
  }
  return found;
}

/** Same, but only if the file declares the variable. */
export function getVariableFromContext(node: Node, name: Name): SemanticSymbol | null {
  "use inline";
  const variable = variableFromContext(node, name);
  if (variable === null) return null;
  return variable.symbol();
}

/** The result of `findVariableByName`. */
export const enum FoundKind {
  /** An `ImportBinding`'s `defs[0].node`, which is the specifier. */
  Import,
  /** `defs[0].node.init` */
  Init,
}
export type Found =
  { readonly kind: FoundKind.Import; readonly value: Declaration } | { readonly kind: FoundKind.Init; readonly value: Expr };

export function findVariableByName(node: Node, name: Name): Found | null {
  const variableFromContext = getVariableFromContext(node, name);
  if (variableFromContext === null) return null;
  const file = variableFromContext.file;
  const variable = variableFromContext.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const nodeVariableFromContext = getVariableFromContext(node, name);
  if (nodeVariableFromContext === null) return null;
  const nodeVariableFromContextFile = nodeVariableFromContext.file;
  const variable2 = nodeVariableFromContext.variable();
  const decls: Lasting<Decl[]> = variable2 !== null ? variables(nodeVariableFromContextFile).declarationsOf(variable2) : [];
  let declaration: Declaration | null = null;
  for (const decl of decls) {
    declaration = newDeclaration(nodeVariableFromContextFile, decl);
    break;
  }
  if (declaration === null) return null;
  if (
    declaration.kind === DeclarationTag.ImportDefault ||
    declaration.kind === DeclarationTag.ImportNamespace ||
    declaration.kind === DeclarationTag.ImportSpec ||
    declaration.kind === DeclarationTag.ImportEquals
  ) {
    return { kind: FoundKind.Import, value: declaration };
  }
  const declarationNode = lintSemanticDeclarationNode(declaration);
  if (declarationNode === null) return null;
  if (declarationNode.kind === NodeKind.VarDecl) {
    const init = declarationNode.value.init();
    return init !== null ? { kind: FoundKind.Init, value: init } : null;
  }
  return null;
}

export function getLatestVariableDefinition(variable: SemanticSymbol): Declaration | null {
  const file = variable.file;
  const variable2 = variable.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  const variableFile = variable.file;
  const variable3 = variable.variable();
  const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
  let found: Declaration | null = null;
  for (let i = decls.length - 1; i >= 0; i--) {
    found = newDeclaration(variableFile, decls[i]);
    break;
  }
  return found;
}
