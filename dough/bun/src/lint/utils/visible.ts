"use on demand";
"use among threads";
import { pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { ExportSpec, type Interface } from "../ast/decl.ts";
import { Expr, ExprKindTag } from "../ast/expr.ts";
import { body, isDeclarationFile } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import { nodeAncestors } from "../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../ast/stmt.ts";
import { type TypeKind, TypeKindTag, type TypeNode } from "../ast/ty.ts";
import { NodeKind } from "../ast/walk.ts";
import type { File } from "../runner.ts";
import { type Declaration, DeclarationTag, newDeclaration, nodeScope, variables } from "../semantic/index.ts";
import type { Decl } from "../../sema/bind/index.ts";
import { BinOp, ExprTag, Keyword } from "../../sema/hir.ts";

const PROPERTIES: [string, string, string] = ["body", "documentElement", "head"];
const IS_VISIBLY_DOM_NODE_TABLE: Lasting<string[]> = [PROPERTIES[0], PROPERTIES[1], PROPERTIES[2]];

const METHODS: [string, string, string, string, string] = [
  "createDocumentFragment",
  "createElement",
  "createElementNS",
  "getElementById",
  "querySelector",
];

const IS_VISIBLY_DOM_NODE_TABLE_2: Lasting<string[]> = [METHODS[0], METHODS[1], METHODS[2], METHODS[3], METHODS[4]];

/**
 * True for `export let a` directly inside a `namespace`. Any file can write `Namespace.a = 1`, which doesn't count as
 * a reference to `a`.
 */
export function isExportedFromNamespace(statement: Stmt): boolean {
  if (!statement.isExported()) return false;
  const parent = statement.parent();
  return parent.kind === NodeKind.Stmt && parent.value.asModule() !== null;
}

/** True for an `import` or an `export`. Either one makes the file a module. */
function makesAModule(statement: Stmt): boolean {
  let isExported = statement.isExported();
  if (!isExported) {
    switch (statement.tag()) {
      case StmtTag.Import:
      case StmtTag.ExportNamed:
      case StmtTag.ExportStar:
      case StmtTag.ExportDefault:
      case StmtTag.ExportAssign:
        isExported = true;
        break;
      default:
        isExported = false;
    }
  }
  return isExported;
}

/** True if the file is still a module after every `export {}` is removed. */
export function isModuleWithoutEmptyExports(file: File): boolean {
  let found: boolean = false;
  for (const it of body(file).each(Stmt)) {
    if (makesAModule(it)) {
      const kind = it.kind();
      if (!(kind.kind === StmtKindTag.ExportNamed && !kind.value.hasFrom() && kind.value.items().isEmpty(ExportSpec))) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/**
 * True if the file declares `interface`'s name more than once. Replacing the interface with a type alias would then be
 * a duplicate declaration.
 */
export function isDeclaredAgain(interface_: Interface): boolean {
  const scope = nodeScope({ kind: NodeKind.Stmt, value: interface_.stmt() });
  const symbol = scope.resolveName(interface_.getName().name);
  return symbol !== null && symbol.declarationCount() > 1;
}

/**
 * True if nothing in the file merges with `interface`. No other interface, class or namespace has its name, and it
 * isn't somewhere other files usually extend it: a declaration file, a `namespace` or a `declare module`. Callers need
 * this because a type alias doesn't merge, and a property doesn't merge with a method. Another file can still extend
 * an interface at the top level of a script. That isn't visible from this file, but the type checker reports the
 * conflict as soon as the fix is applied.
 */
export function isOnlyDeclaration(interface_: Interface): boolean {
  const statement = interface_.stmt();
  if (!(!isDeclaredAgain(interface_) && !isDeclarationFile(statement.file))) return false;
  const enclosingNodes = pinned(nodeAncestors({ kind: NodeKind.Stmt, value: statement }));
  let found: boolean = false;
  for (let it = enclosingNodes.next(); it !== null; it = enclosingNodes.next()) {
    if (it.kind === NodeKind.Stmt && it.value.asModule() !== null) {
      found = true;
      break;
    }
  }
  return !found;
}

/**
 * Returns `e` without type wrappers like `as T`. If `e` is a variable that is declared once with an initializer and
 * never reassigned, returns the initializer instead.
 */
export function visibleValue(e: Expr): Expr {
  const e2 = e.skipTypeWrappers();
  const it = e2.symbol();
  const it2 = it !== null && it.declarationCount() === 1 && !it.hasModifyingReferences() ? it : null;
  let declaration: Declaration | null;
  if (it2 !== null) {
    const file = it2.file;
    const variable = it2.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const file2 = it2.file;
    const variable2 = it2.variable();
    const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
    let found: Declaration | null = null;
    for (const decl of decls) {
      found = newDeclaration(file2, decl);
      break;
    }
    declaration = found;
  } else {
    declaration = null;
  }
  if (!(declaration !== null && declaration.kind === DeclarationTag.Var)) return e2;
  const pat = declaration.value;
  // Skip names bound by a destructuring pattern.
  const parent = pat.parent();
  if (parent.kind !== NodeKind.VarDecl) return e2;
  const declarator = parent.value;
  const declaratorParent = declarator.parent();
  if (declaratorParent.kind === NodeKind.Stmt && isExportedFromNamespace(declaratorParent.value)) return e2;
  const init = declarator.init();
  return init !== null ? init.skipTypeWrappers() : e2;
}

/** Returns the keyword type of a variable or parameter that is declared once, e.g. `string` for `a: string`. */
function declaredKeyword(e: Expr): Keyword | null {
  const symbol2 = e.symbol();
  if (!(symbol2 !== null && symbol2.declarationCount() === 1)) return null;
  const file = symbol2.file;
  const variable = symbol2.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const file2 = symbol2.file;
  const variable2 = symbol2.variable();
  const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
  let found: Declaration | null = null;
  for (const decl of decls) {
    found = newDeclaration(file2, decl);
    break;
  }
  if (found === null) return null;
  let ty: TypeNode | null;
  if (found.kind === DeclarationTag.Var) {
    const pat = found.value;
    const parent = pat.parent();
    if (parent.kind === NodeKind.VarDecl) ty = parent.value.ty();
    else ty = null;
  } else if (found.kind === DeclarationTag.Param) {
    const pat = found.value;
    const parent = pat.parent();
    if (parent.kind === NodeKind.Param) ty = parent.value.ty();
    else ty = null;
  } else {
    ty = null;
  }
  const typeKind: TypeKind | null = ty !== null ? ty.kind() : null;
  if (typeKind !== null && typeKind.kind === TypeKindTag.Keyword) return typeKind.value;
  return null;
}

/**
 * Returns the specifier of the module that `e` refers to: `"fs"` for `fs` after `import fs from "fs"`,
 * `import * as fs from "fs"` or `const fs = require("fs")`.
 */
export function visibleModule(e: Expr): Name | null {
  const it = e.symbol();
  let declaration: Declaration | null;
  if (it !== null) {
    const file = it.file;
    const variable = it.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const file2 = it.file;
    const variable2 = it.variable();
    const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
    let found: Declaration | null = null;
    for (const decl of decls) {
      found = newDeclaration(file2, decl);
      break;
    }
    declaration = found;
  } else {
    declaration = null;
  }
  if (declaration !== null && (declaration.kind === DeclarationTag.ImportDefault || declaration.kind === DeclarationTag.ImportNamespace)) {
    const import_ = declaration.value;
    return import_.spec();
  }
  const kind = visibleValue(e).kind();
  if (kind.kind !== ExprKindTag.Call) return null;
  const call = kind.value;
  const args = call.args().first(Expr);
  const exprKind = args !== null ? args.kind() : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.String) {
    const name = exprKind.value;
    if (isGlobal(call.callee(), "require")) return name;
  }
  return null;
}

/** True if `e` is the identifier `name` and nothing in the file declares it, so it refers to the global. */
export function isGlobal(e: Expr, name: string): boolean {
  "use inline";
  return e.isIdent(name) && e.symbol() === null;
}

/**
 * True for an array literal, `new Array(..)`, `Array(..)`, `Array.from(..)`, `Array.of(..)`, or a variable that is
 * always one of these.
 */
export function isVisiblyArray(e: Expr): boolean {
  const kind = visibleValue(e).kind();
  switch (kind.kind) {
    case ExprKindTag.Array:
      return true;
    case ExprKindTag.New: {
      const call = kind.value;
      return isGlobal(call.callee(), "Array");
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      const callKind = call.callee().kind();
      if (callKind.kind === ExprKindTag.Dot) {
        const obj = callKind.obj;
        return callKind.name.name.isAny(["from", "of"]) && isGlobal(obj, "Array");
      }
      return isGlobal(call.callee(), "Array");
    }
    default:
      return false;
  }
}

/**
 * True for an [array](is_visibly_array), a [string](is_visibly_string), `new Set(..)`, `new Map(..)`, or a variable
 * that is always one of these.
 */
export function isVisiblyIterable(e: Expr): boolean {
  if (isVisiblyArray(e) || isVisiblyString(e)) return true;
  const kind = visibleValue(e).kind();
  if (kind.kind === ExprKindTag.New) {
    const call = kind.value;
    const callee = call.callee();
    if (isGlobal(callee, "Set") || isGlobal(callee, "Map")) return true;
  }
  return false;
}

/**
 * True for a string literal, a template literal, `String(..)`, a `+` with either kind of literal as an operand, a
 * variable that is always one of these, or a variable or parameter declared as `string`.
 */
export function isVisiblyString(e: Expr): boolean {
  if (declaredKeyword(e) === Keyword.String) return true;
  const value = visibleValue(e);
  const kind = value.kind();
  switch (kind.kind) {
    case ExprKindTag.String:
      return !value.isJsxText();
    case ExprKindTag.Template:
      return true;
    case ExprKindTag.Call: {
      const call = kind.value;
      return isGlobal(call.callee(), "String");
    }
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Add) {
        const { left, right } = kind;
        const it = left.skipTypeWrappers();
        const tag = it.tag();
        if (tag === ExprTag.String || tag === ExprTag.Template) return true;
        const skipTypeWrappers = right.skipTypeWrappers();
        const skipTypeWrappersTag = skipTypeWrappers.tag();
        return skipTypeWrappersTag === ExprTag.String || skipTypeWrappersTag === ExprTag.Template;
      }
      break;
  }
  return false;
}

/**
 * True for `document`, `document.body`, `document.createElement(..)`, `document.querySelector(..)` and the like, or a
 * variable that is always one of these. `document` is matched by name only, because a file that declares its own
 * `document` gets it from a DOM library.
 */
export function isVisiblyDomNode(e: Expr): boolean {
  const kind = visibleValue(e).kind();
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return kind.value.is("document");
    case ExprKindTag.Dot: {
      const { obj, name } = kind;
      return obj.isIdent("document") && name.name.isAny(IS_VISIBLY_DOM_NODE_TABLE);
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      const callKind = call.callee().kind();
      if (callKind.kind === ExprKindTag.Dot) {
        const { obj, name } = callKind;
        if (obj.isIdent("document") && name.name.isAny(IS_VISIBLY_DOM_NODE_TABLE_2)) return true;
      }
      return false;
    }
    default:
      return false;
  }
}

/** Result of `visibleRegexp`. */
export const enum VisibleRegExp {
  /** A literal without the `g` flag. */
  NotGlobal,
  /** A literal with the `g` flag, or `new RegExp(..)`, whose flags aren't checked. */
  MaybeGlobal,
}

/**
 * Returns `Some` for a regular expression literal, `new RegExp(..)`, `RegExp(..)`, or a variable that is always one
 * of these.
 */
export function visibleRegexp(e: Expr): VisibleRegExp | null {
  const kind = visibleValue(e).kind();
  if (kind.kind === ExprKindTag.Regex) {
    const regex = kind.value;
    return containsChar(regex.flags(), ch("g")) ? VisibleRegExp.MaybeGlobal : VisibleRegExp.NotGlobal;
  }
  if (kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    return isGlobal(call.callee(), "RegExp") ? VisibleRegExp.MaybeGlobal : null;
  }
  return null;
}
