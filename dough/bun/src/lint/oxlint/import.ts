"use on demand";
"use among threads";
import { holdsFor } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { ExportSpec, type Import, ImportSpec, Modifier } from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../ast/expr.ts";
import { type Iter, body } from "../ast/index.ts";
import { type Ident, type Name, OfNameName } from "../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { isSpecificId, scopeOwner } from "./ast-util.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { skipTrivia } from "../tokens/index.ts";
import type { AncestorMemo } from "../utils/ancestor-memo.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ExprTag, FLAGS_AMBIENT, FLAGS_DEFAULT, FLAGS_EXPORT } from "../../sema/hir.ts";

/**
 * `node.scope_id() == ctx.scoping().root_scope_id()`: true if no ancestor of `node` creates a scope in `oxc_semantic`.
 * `memo` must only be used for this function.
 */
export function isInRootScope(node: Node, memo: Pinned<AncestorMemo<true>>): boolean {
  "use inline";
  return (
    memo.find(node, (child, parent) => {
      return scopeOwner(child, parent) !== null || null;
    }) === null
  );
}

/**
 * A memoized `Expr.isAssignmentTarget`, for a rule that calls it on many expressions. The plain version walks up
 * through all the enclosing array and object literals every time.
 */
export function isAssignmentTarget(e: Expr, memo: Pinned<AncestorMemo<boolean>>): boolean {
  const decide = (child: Node, parent: Node): boolean | null => {
    if (child.kind === NodeKind.Expr && child.value.isParenthesized()) return false;
    if (child.kind !== NodeKind.Expr) {
      // Continue from a property to its object.
      if (parent.kind === NodeKind.Expr) return null;
      return false;
    }
    const at = child.value;
    switch (parent.kind) {
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === ExprKindTag.Assign) return kind.target.eq2(at);
        if (kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Spread) return null;
        return false;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        if (prop.value()?.eq2(at) === true && !prop.isJsxAttribute()) return null;
        break;
      }
      case NodeKind.Stmt: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (!(kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf)) return false;
        const kind2 = kind.left.kind();
        if (kind2.kind === StmtKindTag.Expr && kind2.value.eq2(at)) return true;
        return false;
      }
    }
    return false;
  };
  return memo.find({ kind: NodeKind.Expr, value: e }, decide) ?? false;
}

/** `CallExpression.isRequireCall`: `require("a")`, `` require(`a${b}`) `` */
export function isRequireCall(call: Call): boolean {
  const callee = call.callee();
  const args = call.args();
  if (!(args.getLen(Expr) === 1 && callee.isIdent("require") && !callee.isParenthesized())) return false;
  const it = args.first(Expr);
  return it !== null && holdsFor(it.tag(), tag => (tag === ExprTag.String || tag === ExprTag.Template) && !it.isParenthesized());
}

/** `CallExpression.commonJsRequire`: the `"a"` in `require("a")`. */
export function commonJsRequire(call: Call): Expr | null {
  const args = call.args();
  const it = args.first(Expr);
  if (!(it !== null && args.getLen(Expr) === 1 && it.tag() === ExprTag.String && !it.isParenthesized())) return null;
  return isSpecificId(call.callee(), "require") ? it : null;
}

/** `AstKind.ExportDeclaration`: `export` before a declaration, not `export default`. */
export function isExportDeclaration(stmt: Stmt): boolean {
  const tag = stmt.tag();
  let holds: boolean;
  switch (tag) {
    case StmtTag.Var:
    case StmtTag.Fn:
    case StmtTag.Class:
    case StmtTag.Interface:
    case StmtTag.TypeAlias:
    case StmtTag.Enum:
    case StmtTag.Module:
    case StmtTag.ImportEquals:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds && (stmt.flags() & (FLAGS_EXPORT | FLAGS_DEFAULT)) >>> 0 === FLAGS_EXPORT;
}

/** `ExportDeclaration.exportKind().isType()` */
export function isTypeExportDeclaration(stmt: Stmt): boolean {
  const tag = stmt.tag();
  return (
    tag === StmtTag.Interface || tag === StmtTag.TypeAlias || (stmt.tag() !== StmtTag.ImportEquals && (stmt.flags() & FLAGS_AMBIENT) !== 0)
  );
}

/** The imported name of an `ImportEntry`, with the node that has its span. */
export const enum ImportImportNameKind {
  /** `import { a as b }` */
  Name,
  /** `import * as b`: the `b`. */
  NamespaceObject,
  /** `import b`: the `b`. */
  Default,
}
export type ImportImportName =
  | { readonly kind: ImportImportNameKind.Name; readonly value: ImportSpec }
  | { readonly kind: ImportImportNameKind.NamespaceObject; readonly value: Ident }
  | { readonly kind: ImportImportNameKind.Default; readonly value: Ident };

/** A name declared by a top-level `import`. */
export class ImportEntry implements Value {
  constructor(
    readonly declaration: Import,
    readonly importName: ImportImportName,
  ) {}

  localName(): Ident {
    const importName = this.importName;
    if (importName.kind === ImportImportNameKind.Name) return importName.value.local();
    return importName.value;
  }

  isType(): boolean {
    return this.declaration.isTypeOnly() || (this.importName.kind === ImportImportNameKind.Name && this.importName.value.isTypeOnly());
  }
}

/**
 * The names for which `export { name }` is a re-export: `name` is imported, and not as a namespace. Such an export is
 * in `indirectExportEntries`.
 */
function reexportedImports(file: File): HashSet<Name, typeof OfNameName> {
  // If a name is imported twice, the first import wins.
  const isReexported = pinned(HashMap.default2<Name, boolean, typeof OfNameName>(OfNameName));
  for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    const declaration: Import | null = kind.kind === StmtKindTag.Import ? kind.value : null;
    if (declaration === null) continue;
    const ident = declaration.default();
    const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
    const namespace = declaration.namespace();
    const importImportNames: Lasting<ImportImportName[]> =
      namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
    const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
    for (const entry of all) {
      const entry2 = new ImportEntry(declaration, entry);
      const isNamespace = entry2.importName.kind === ImportImportNameKind.NamespaceObject;
      const default_ = !isNamespace;
      isReexported.findOrInsert(entry2.localName().name, default_);
    }
    for (const entry of importImportNames) {
      const entry2 = new ImportEntry(declaration, entry);
      const isNamespace = entry2.importName.kind === ImportImportNameKind.NamespaceObject;
      const default_ = !isNamespace;
      isReexported.findOrInsert(entry2.localName().name, default_);
    }
    for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
      const entry = new ImportEntry(declaration, { kind: ImportImportNameKind.Name, value: next });
      const isNamespace = entry.importName.kind === ImportImportNameKind.NamespaceObject;
      const default_ = !isNamespace;
      isReexported.findOrInsert(entry.localName().name, default_);
    }
  }
  const iterator = pinned(isReexported.intoIter());
  const set = pinned(HashSet.default2<Name, typeof OfNameName>(OfNameName));
  for (let next: [Name, boolean] | null = iterator.next(); next !== null; next = iterator.next()) {
    if (!next[1]) continue;
    const value = next[0];
    set.insert(value);
  }
  return set.moved();
}

/** The span of oxc's `ExportNamedDeclaration` or `ExportDefaultDeclaration`, which starts at the `export`: `@a export class B {}`. */
export function exportDeclarationSpan(stmt: Stmt): Span {
  "use inline";
  return stmt.exportSpan() ?? stmt.span();
}

/** The `default` in `export default ..`. */
export function defaultKeywordSpan(stmt: Stmt): Span {
  const result = stmt.modifiers().find(Modifier, modifier => modifier.flag() === FLAGS_DEFAULT);
  const keyword = result !== null ? result.span() : null;
  if (keyword !== null) return keyword;
  const start = skipTrivia(stmt.file.hir.text, (stmt.span().start + ("export".length >>> 0)) >>> 0);
  return Span.new(start, (start + ("default".length >>> 0)) >>> 0);
}

/**
 * `ModuleRecord.exportDefault`: the `default` in the first `export default ..` or `export { a as default }`. If
 * there's none, the `default` in the first re-export.
 */
export function exportDefault(file: File): Span | null {
  let indirect: Span | null = null;
  let reexportedImportsOfFile: Pinned<HashSet<Name, typeof OfNameName>> | null = null as Pinned<HashSet<Name, typeof OfNameName>> | null;
  for (const stmt of body(file).each(Stmt)) {
    const kind = stmt.kind();
    switch (kind.kind) {
      case StmtKindTag.ExportDefault:
        return defaultKeywordSpan(stmt);
      case StmtKindTag.Fn:
      case StmtKindTag.Class:
      case StmtKindTag.Interface:
        if (stmt.isDefaultExport()) return defaultKeywordSpan(stmt);
        break;
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        for (const specifier of export_.items().each(ExportSpec)) {
          if (!specifier.exported().name.is("default")) continue;
          if (!export_.hasFrom()) {
            const name = specifier.local().name;
            if (reexportedImportsOfFile === null) reexportedImportsOfFile = reexportedImports(file);
            const places = reexportedImportsOfFile.places;
            const state = fxBuildHasherBuildHasher();
            name.hash2(state);
            if (places.find(state.finish(), i => reexportedImportsOfFile!.all.room[i].eq2(name)) === null)
              return specifier.exported().span();
          }
          indirect = indirect ?? specifier.exported().span();
        }
        continue;
      }
      case StmtKindTag.ExportStar:
        if (kind.alias !== null) {
          const alias = kind.alias;
          if (alias.name.is("default")) {
            indirect = indirect ?? alias.span();
            continue;
          }
        }
        break;
    }
  }
  return indirect;
}
