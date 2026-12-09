"use on demand";
"use among threads";
import { concat } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { u32Cmp } from "../../common/answers.ts";
import { KNOWN_undefined, type SemaAtom, globalThis } from "../atom.ts";
import {
  type Decl,
  DeclKind,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_BLOCK_SCOPED_VARIABLE,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_EXPORT_ONLY,
  SYM_FLAGS_MERGED,
  SYM_FLAGS_MODULE_MEMBER,
  SYM_FLAGS_VALUE,
  type ScopeId,
  type ScopeKind,
  ScopeKindTag,
  type SymFlags,
  scopeIdIsSome,
  symbolIdIsNone,
  symbolIdIsSome,
  symbolIdSome,
} from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { declaredType } from "./decl.ts";
import { enclosingScopeOfExpr } from "./enclosing-declaration.ts";
import { errorRangeOfDeclaration } from "./errors.ts";
import { aliasesImportHidingGlobalValue, aliasesIsAmbientConstEnum } from "./errors-aliases.ts";
import { checkReferenceInParameter } from "./errors-decl.ts";
import { jsxNamespace } from "./errors-jsx.ts";
import { isolatedModulesLikeFlagName } from "./errors-modules.ts";
import { isValidTypeOnlyAliasUseSite } from "./errors-names-and-exports.ts";
import { checkResolvedBlockScopedVariable, isBlockScopedNameDeclaredBeforeUse } from "./errors-order.ts";
import type { Checker } from "./flow.ts";
import { atoms, checkerBound, checkerHir, data, exprsByKind, isAny, isNullish, isUnion, parts } from "./index.ts";
import { isAssignable } from "./relate.ts";
import { ArgKind, error, errorAt } from "./sink.ts";
import { getErrorRangeForNode } from "./spans.ts";
import {
  type Enum,
  type EnumId,
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FileKind,
  type TextRange,
  TypeNodeKindTag,
  type VarDeclId,
  arenaFewMapGet,
  exprIdIsNone,
  fileInIsInJsdoc,
  firstIdentifier,
  nonNullEndsIn,
} from "../hir.ts";
import {
  type FileInInArena,
  Kind,
  NODE_NONE,
  type Node,
  NodeDataKind,
  Part,
  enumMemberIdToNode,
  exprIdToNode,
  kindIsClassElement,
  kindIsFunctionLikeDeclaration,
  nodeIsNone,
  nodeIsSome,
  nodeToNode,
  nodeWith,
  varDeclIdToNode,
} from "../node.ts";
import { type FileId, type Files, type Sym, type SymbolTable, SymbolTableKind, jsxRuntimeOf } from "../program.ts";
import { filesModuleOptions } from "../program/projects.ts";
import { ThrownU32AndMemberId } from "../records.ts";
import { JsxEmit, isJsxFileName } from "../resolve.ts";
import { OriginKind, TYPE_ID_NUMBER, TYPE_ID_STRING, TYPE_ID_UNKNOWN, TypeDataKind, type TypeId } from "../types.ts";
import { listDeref } from "../util.ts";
import { valueOfOtherDeclaration } from "../../ahead.ts";

export function equalsLocation(location: Location, location2: Location): boolean {
  switch (location.kind) {
    case LocationKind.Member:
      return location2.kind === LocationKind.Member && location.first === location2.first && location.second === location2.second;
    case LocationKind.Variable:
      return location2.kind === LocationKind.Variable && location.first === location2.first && location.second === location2.second;
    case LocationKind.Expr:
      return location2.kind === LocationKind.Expr && location.first === location2.first && location.second === location2.second;
  }
}

/** `isInRightSideOfImportOrExportAssignment` */
function isInRightSideOfImportOrExportAssignment(hir: Pinned<FileInInArena>, node: Node): boolean {
  while (hir.withKind(hir.parent(node)) === Kind.QualifiedName) node = hir.parent(node);
  const parent = hir.parent(node);
  // Its other identifier is its name.
  const withKind = hir.withKind(parent);
  if (withKind === Kind.ImportEqualsDeclaration) return hir.withName(parent) !== node;
  if (withKind === Kind.ExportAssignment) return hir.expression(parent) === node;
  return false;
}

export function checkEnumsAndNames(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  if (hir.hasErrors || hir.kind === FileKind.Json) return;
  // `checkEnumDeclaration`, `initializeChecker` and `checkAndReportErrorForUsingTypeAsValue` apply to declaration
  // files too. The other passes only support source files.
  if ((hir.kind as FileKind) === FileKind.Declaration) {
    checkBuiltInGlobalNames(self, file);
    checkUmdGlobals(self, file);
    return;
  }
  checkBuiltInGlobalNames(self, file);
  checkNamesFromOtherFiles(self, file);
  checkUmdGlobals(self, file);
  checkJsxFactories(self, file);
}

/**
 * `checkConstEnumAccess` for `e`, for the other `NonNullExpression`s if `e` is a run of `!`, and for each
 * parenthesized expression and `JsxExpression` around it. They all have the same type.
 */
export function checkConstEnumAccess(self: Checker, file: FileId, e: ExprId, ty: TypeId): void {
  const hir = checkerHir(self, file);
  const files = self.files;
  const tyData = data(self, ty);
  if (!(tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.EnumObject)) return;
  const symbol = tyData.it.origin.value;
  // `resolveName(node, GetFirstIdentifier(node).Text(), SymbolFlagsAlias, nil, false, true)`
  const first = firstIdentifier(hir, e);
  const kind = hir.exprs[first].kind;
  let resolvesToImport: boolean;
  if (kind.kind === ExprKindTag.Ident && moduleOptions(self, file).verbatimModuleSyntax) {
    const name = kind.value;
    const scope = enclosingScopeOfExpr(self, file, first);
    const lookup = (table: SymbolTable, entry: Sym | null, meaning: SymFlags): Sym | null => {
      const isGlobal = table.kind === SymbolTableKind.Globals;
      // `excludeGlobals`
      return entry !== null && !isGlobal && files.means(entry, meaning) ? entry : null;
    };
    const found = files.resolveWith(file, scope, name, SYM_FLAGS_ALIAS, false, lookup);
    if (!(found instanceof ThrownU32AndMemberId) && found !== null) resolvesToImport = true;
    else resolvesToImport = false;
  } else {
    resolvesToImport = false;
  }
  const flagName = isolatedModulesLikeFlagName(files);
  let node: Node = hir.node<ExprId>(e, exprIdToNode);
  // Each one's parent is a `NonNullExpression`.
  const all = nonNullEndsIn(hir, e);
  for (const [, end] of all) {
    const start = getErrorRangeForNode(self, file, node)[0];
    errorAt(self, [file, start, end], 2475, []);
    if (
      moduleOptions(self, file).isolatedModulesReported &&
      aliasesIsAmbientConstEnum(self, symbol) &&
      !isValidTypeOnlyAliasUseSite(hir, node)
    ) {
      errorAt(self, [file, start, end], 2748, [{ kind: ArgKind.Bytes, value: flagName }]);
    }
  }
  for (;;) {
    const parent = hir.parent(node);
    // A `TypeQuery`'s other children are types.
    const withKind = hir.withKind(parent);
    let holds: boolean =
      (withKind === Kind.PropertyAccessExpression || withKind === Kind.ElementAccessExpression) && hir.expression(parent) === node;
    if (!holds) {
      const withKind = hir.withKind(node);
      holds = (withKind === Kind.Identifier || withKind === Kind.QualifiedName) && isInRightSideOfImportOrExportAssignment(hir, node);
    }
    const ok = holds || holdsFor(hir.withKind(parent), withKind => withKind === Kind.TypeQuery || withKind === Kind.ExportSpecifier);
    if (!ok) error<Node>(self, file, node, 2475, [], nodeToNode);
    // Imports of ambient `const` enums are checked in `checkAliasSymbol`.
    if (
      (moduleOptions(self, file).isolatedModulesReported || (moduleOptions(self, file).verbatimModuleSyntax && ok && !resolvesToImport)) &&
      aliasesIsAmbientConstEnum(self, symbol) &&
      !isValidTypeOnlyAliasUseSite(hir, node)
    ) {
      error<Node>(self, file, node, 2748, [{ kind: ArgKind.Bytes, value: flagName }], nodeToNode);
    }
    const withKind2 = hir.withKind(parent);
    if (!(withKind2 === Kind.ParenthesizedExpression || withKind2 === Kind.JsxExpression)) return;
    node = parent;
  }
}

/** `initializeChecker`, `addUndefinedToGlobalsOrErrorOnRedeclaration`: 2397 */
function checkBuiltInGlobalNames(self: Checker, file: FileId): void {
  const bound = checkerBound(self, file);
  const files = self.files;
  // A script can't declare `globalThis`, with any meaning.
  if (!files.module(file).isModule()) {
    const symbol = bound.lookup(bound.scopes[0].locals, globalThis);
    if (symbol !== null) {
      // The table has a placeholder for a symbol that `mergeSymbol` rejected (`Files.redirectNameTo`).
      const all = files.rejectedMerges.all();
      let rejected: Sym | null = null;
      outer: for (const part of all) {
        if (!part.target.equals(files.globalThisSymbol)) continue;
        for (const sourcePart of part.sourceParts) {
          if (sourcePart.file === file && symbolIdIsNone(bound.symbol(sourcePart.id).parent)) {
            rejected = sourcePart;
            break outer;
          }
        }
      }
      const symbol2 = rejected !== null ? rejected.id : symbol;
      for (const decl of bound.symbol(symbol2).decls) {
        const name = globalThis;
        const errorRange = errorRangeOfDeclaration(self, file, decl);
        if (errorRange !== null) {
          const start = errorRange[0];
          errorAt(self, [file, start, 0], 2397, [{ kind: ArgKind.Atom, value: name }]);
        }
      }
    }
  }
  const symbol = files.globals.get(KNOWN_undefined);
  if (symbol !== null) {
    const all = listDeref<[FileId, Decl]>(files.declsOf(files.canonical(symbol)));
    for (const [of, decl] of all) {
      const isType =
        decl.kind === DeclKind.Class || decl.kind === DeclKind.Interface || decl.kind === DeclKind.Alias || decl.kind === DeclKind.Enum;
      // `IsTypeDeclaration`
      if (of === file && !isType) {
        const name = KNOWN_undefined;
        const errorRange = errorRangeOfDeclaration(self, file, decl);
        if (errorRange !== null) {
          const start = errorRange[0];
          errorAt(self, [file, start, 0], 2397, [{ kind: ArgKind.Atom, value: name }]);
        }
      }
    }
  }
}

/** `Resolve`, at an enum declaration: 1281. */
function checkNamesFromOtherFiles(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  if (!moduleOptions(self, file).isolatedModules || (hir.enums !== null ? hir.enums.all() : []).length === 0) return;
  const list = hir.enums;
  const all: Lasting<Enum[]> = list !== null ? list.all() : [];
  const enumSymbol = bound.enumSymbol;
  const all2: Lasting<u32[]> = enumSymbol !== null ? enumSymbol.all() : [];
  const count = Math.min(all.length, all2.length);
  const merged = pinned(new Vec<TextRange>());
  for (let i = 0; i < count; i++) {
    const item = all[i];
    const symbol2 = all2[i];
    if (!(symbolIdIsSome(symbol2) && (bound.symbol(symbol2).flags & SYM_FLAGS_MERGED) !== 0)) continue;
    merged.push(hir.stmts[item.stmt].loc);
  }
  if (merged.length === 0) return;
  // A name that the file declares farther out.
  const index = exprsByKind(self, file);
  const indexAll = index.of(ExprTag.Ident);
  const declared = pinned(new Vec<[u32, u32]>());
  for (const item of indexAll) {
    const f = (given: ExprId): [ExprId, ScopeId] | null => {
      const pos = hir.exprs[given].pos;
      if (!merged.all().some(x => x.pos <= pos && pos < x.end)) return null;
      if (symbolIdSome(bound.symbolOfExpr(given)) === null) return null;
      if (valueOfOtherDeclaration(self, file, given) === null) return null;
      return [given, enclosingScopeOfExpr(self, file, given)];
    };
    const exprId = f(item);
    if (exprId === null) continue;
    declared.push(exprId);
  }
  const freeIdents = bound.freeIdents;
  const declaredAll = declared.all();
  const freeIdentsCount = freeIdents.length;
  const count2 = freeIdentsCount + declaredAll.length;
  for (let i = 0; i < count2; i++) {
    const [e, scope]: [ExprId, ScopeId] = i < freeIdentsCount ? freeIdents[i] : declaredAll[i - freeIdentsCount];
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Ident) continue;
    const name = kind.value;
    if (bound.isUnchecked(e)) continue;
    let at: ScopeId = scope;
    while (scopeIdIsSome(at)) {
      const s = bound.scopes[at];
      at = s.parent;
      if (symbolIdIsNone(s.symbol) || s.kind.kind === ScopeKindTag.File || (bound.symbol(s.symbol).flags & SYM_FLAGS_MERGED) === 0)
        continue;
      // In an enum only its members are in scope. In a namespace, everything is except the members of an enum
      // it's merged with (`SymbolFlagsModuleMember`).
      const expected =
        (s.kind as ScopeKind).kind === ScopeKindTag.Enum ? SYM_FLAGS_ENUM_MEMBER : (SYM_FLAGS_VALUE & SYM_FLAGS_MODULE_MEMBER) >>> 0;
      const found = files.export(files.sym(file, s.symbol), name);
      if (found === null) continue;
      const flags = files.flags(found);
      // `getSymbol`: an alias is matched by its target's meaning, and an unresolved alias matches any
      // meaning.
      const isIntended = (files.symbolFlags(found) & expected) !== 0;
      if (!isIntended || (flags & SYM_FLAGS_EXPORT_ONLY) !== 0) continue;
      const start = hir.exprs[e].pos;
      const kind = s.kind as ScopeKind;
      if (kind.kind === ScopeKindTag.Enum) {
        const en = kind.value;
        const list = hir.enums;
        if (((list !== null ? list.all() : [])[en].flags & FLAGS_AMBIENT) >>> 0 !== FLAGS_AMBIENT) {
          const decls = listDeref<[FileId, Decl]>(files.declsOf(found));
          if (decls.length > 0 && decls[0][0] !== file) {
            const option = isolatedModulesLikeFlagName(files);
            const atoms2 = atoms(self);
            const list = hir.enums;
            const of = atoms2.bytes((list !== null ? list.all() : [])[en].name);
            const member = atoms(self).bytes(name);
            const qualified = pinned(concat(of, letters("."), member));
            errorAt(self, [file, start, 0], 1281, [
              { kind: ArgKind.Atom, value: name },
              { kind: ArgKind.Bytes, value: option },
              { kind: ArgKind.Bytes, value: qualified.bytes() },
            ]);
          }
        }
      }
      break;
    }
  }
}

/** `maybeMappedType` */
export function maybeMappedType(self: Checker, file: FileId, node: Node, symbol: Sym): boolean {
  const hir = checkerHir(self, file);
  for (;;) {
    node = hir.parent(node);
    const withKind = hir.withKind(node);
    if (!(withKind === Kind.ComputedPropertyName || withKind === Kind.PropertySignature)) break;
  }
  const data = hir.data(node);
  if (data.kind !== NodeDataKind.Type) return false;
  const t = data.value;
  const kind = hir.types[t].kind;
  if (kind.kind !== TypeNodeKindTag.Object || kind.value.len !== 1) return false;
  const symbol2 = self.files.resolveAliasIfNeeded(symbol);
  if (symbol2 === null) return false;
  const ty = declaredType(self, symbol2);
  if (!isUnion(self, ty)) return false;
  // `allTypesAssignableToKindEx(t, TypeFlagsStringOrNumberLiteral, strict)`. Strict mode rejects `any`,
  // `unknown`, `void`, `undefined` and `null` by flag, so every kind of `undefined` and `null` counts.
  for (const part of parts(self, ty)) {
    if (isAny(self, part) || part === TYPE_ID_UNKNOWN || isNullish(self, part)) return false;
    if (!isAssignable(self, part, TYPE_ID_NUMBER) && !isAssignable(self, part, TYPE_ID_STRING)) return false;
  }
  return true;
}

/** `onSuccessfullyResolvedSymbol`: 2686. A module's UMD global name is only for scripts. */
function checkUmdGlobals(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  const all = bound.freeIdents;
  for (const [e, scope] of all) {
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      if (
        !bound.isUnchecked(e) &&
        !fileInIsInJsdoc(hir, hir.exprs[e].pos) &&
        resolvesToUmdGlobal(files, file, scope, name, SYM_FLAGS_VALUE)
      ) {
        errorAt(self, [file, hir.exprs[e].pos, 0], 2686, [{ kind: ArgKind.Atom, value: name }]);
      }
    }
  }
}

/**
 * `markJsxAliasReferenced`, where a name it looks up resolves: the JSX factory at every tag name, plus the
 * fragment factory at an opening fragment.
 */
function checkJsxFactories(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  const options = moduleOptions(self, file);
  // `jsxFactoryRefErr`: otherwise `Resolve` doesn't report anything.
  const list = hir.jsx;
  if ((list !== null ? list.all() : []).length === 0 || options.jsx !== JsxEmit.React) return;
  // `getJsxNamespaceContainerForImplicitImport`
  const path = files.module(file).path.pretty;
  const jsxRuntime = jsxRuntimeOf(options, hir, files.atoms);
  const implicitImport =
    jsxRuntime !== null && isJsxFileName(path) ? files.moduleOfSpecifier(file, atoms(self).intern(jsxRuntime.bytes())) : null;
  if (implicitImport !== null) return;
  const factory = jsxNamespace(options, atoms(self), hir, false);
  const fragmentFactory = jsxNamespace(options, atoms(self), hir, true);
  const looksUpFragmentFactory = fragmentFactory !== factory && !isText(atoms(self).bytes(fragmentFactory), "null");
  const index = exprsByKind(self, file);
  for (const e of index.of(ExprTag.Jsx)) {
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Jsx) continue;
    const jsx = kind.value;
    if (bound.isUnchecked(e)) continue;
    const scope = arenaFewMapGet(bound.exprScope, e, u32Cmp) ?? 0;
    const list = hir.jsx;
    const isOpeningFragment = exprIdIsNone((list !== null ? list.all() : [])[jsx].tag);
    const jsxFactoryLocation = isOpeningFragment
      ? nodeWith(hir.node<ExprId>(e, exprIdToNode), Part.Opening)
      : hir.node<ExprId>((hir.jsx !== null ? hir.jsx.all() : [])[jsx].tag, exprIdToNode);
    const names = isOpeningFragment && looksUpFragmentFactory ? fragmentFactory : null;
    for (const name of [names, factory] as const) {
      if (name === null) continue;
      const meaning = SYM_FLAGS_VALUE;
      const result = files.resolveName(file, scope, name, meaning);
      if (result !== null) onSuccessfullyResolvedSymbol(self, file, jsxFactoryLocation, scope, result, meaning);
    }
  }
}

/**
 * `onSuccessfullyResolvedSymbol` for `result`, which a name looked up from `scope` resolved to, at an
 * `errorLocation` that isn't an identifier expression. Identifier expressions are checked by the passes over a
 * file's identifiers. 1361 and 1362 at a tag name are reported by `checkTypeOnlyJsxFactory`, and the first
 * name of an import alias is a valid use site.
 */
export function onSuccessfullyResolvedSymbol(
  self: Checker,
  file: FileId,
  errorLocation: Node,
  scope: ScopeId,
  result: Sym,
  meaning: SymFlags,
): void {
  const hir = checkerHir(self, file);
  const files = self.files;
  const classesAndEnums = SYM_FLAGS_CLASS | SYM_FLAGS_ENUM;
  if (
    (meaning & SYM_FLAGS_BLOCK_SCOPED_VARIABLE) !== 0 ||
    ((meaning & classesAndEnums) !== 0 && (meaning & SYM_FLAGS_VALUE) === SYM_FLAGS_VALUE)
  ) {
    const exportOrLocalSymbol = files.exportSymbolOfValueSymbolIfExported(result);
    if ((files.flags(exportOrLocalSymbol) & (SYM_FLAGS_BLOCK_SCOPED_VARIABLE | classesAndEnums)) !== 0)
      checkResolvedBlockScopedVariable(self, file, exportOrLocalSymbol, errorLocation);
  }
  if ((meaning & SYM_FLAGS_VALUE) !== SYM_FLAGS_VALUE) return;
  const name = files.symbol(result).name;
  if (!fileInIsInJsdoc(hir, hir.start(errorLocation)) && resolvesToUmdGlobal(files, file, scope, name, meaning)) {
    error<Node>(self, file, errorLocation, 2686, [{ kind: ArgKind.Atom, value: name }], nodeToNode);
  }
  const associatedDeclaration = associatedDeclarationForContainingInitializerOrBindingName(hir, errorLocation);
  if (nodeIsSome(associatedDeclaration)) checkReferenceInParameter(self, file, errorLocation, result, associatedDeclaration);
  aliasesImportHidingGlobalValue(self, file, result, meaning);
}

/** The `location` of `evaluate`. Declarations are classified as before or after it. */
export const enum LocationKind {
  Member,
  Variable,
  Expr,
}
export type Location =
  | { readonly kind: LocationKind.Member; readonly first: FileId; readonly second: EnumMemberId }
  | { readonly kind: LocationKind.Variable; readonly first: FileId; readonly second: VarDeclId }
  | { readonly kind: LocationKind.Expr; readonly first: FileId; readonly second: ExprId };

export function locationFile(self: Location): FileId {
  return self.first;
}

/** `hir` must be the HIR of `file()`. */
export function locationNode(self: Location, hir: Pinned<FileInInArena>): Node {
  switch (self.kind) {
    case LocationKind.Member: {
      const member = self.second;
      return hir.node<EnumMemberId>(member, enumMemberIdToNode);
    }
    case LocationKind.Variable: {
      const d = self.second;
      return hir.node<VarDeclId>(d, varDeclIdToNode);
    }
    case LocationKind.Expr: {
      const e = self.second;
      return hir.node<ExprId>(e, exprIdToNode);
    }
  }
}

export function isAmbientEnum(hir: Pinned<FileInInArena>, en: EnumId): boolean {
  "use inline";
  const list = hir.enums;
  return ((list !== null ? list.all() : [])[en].flags & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT || hir.kind === FileKind.Declaration;
}

/** `isBlockScopedNameDeclaredBeforeUse` */
export function isDeclaredBeforeUse(c: Checker, given: [FileId, Node], usage: Location): boolean {
  const [of, declaration] = given;
  const file = locationFile(usage);
  const used = locationNode(usage, checkerHir(c, file));
  // The order across files is undetermined.
  return of !== file || isBlockScopedNameDeclaredBeforeUse(c, file, declaration, used);
}

/**
 * `onSuccessfullyResolvedSymbol`: true if `name`, resolved from `scope` of `file`, a module, is a module's UMD global
 * name, which is only for scripts.
 */
function resolvesToUmdGlobal(files: Files, file: FileId, scope: ScopeId, name: SemaAtom, meaning: SymFlags): boolean {
  // `getSymbol`: an alias is matched by its target's meaning, which is every meaning if it can't be resolved.
  if (!(!filesModuleOptions(files, file).allowUmdGlobalAccess && files.module(file).isModule())) return false;
  const global = umdGlobal(files, name);
  return (
    global !== null && files.resolveName(file, scope, name, meaning)?.equals(global) === true && (files.symbolFlags(global) & meaning) !== 0
  );
}

/**
 * `Resolve`: `associatedDeclarationForContainingInitializerOrBindingName` of a name looked up from `location`. `NONE`
 * if it has none, or if it's already `withinDeferredContext` at that point.
 */
function associatedDeclarationForContainingInitializerOrBindingName(hir: Pinned<FileInInArena>, location: Node): Node {
  let lastLocation: Node = NODE_NONE;
  while (nodeIsSome(location)) {
    if (getIsDeferredContext(hir, location, lastLocation)) return NODE_NONE;
    const withKind = hir.withKind(location);
    if (withKind === Kind.Decorator) {
      if (hir.withKind(hir.parent(location)) === Kind.Parameter) location = hir.parent(location);
      const parent = hir.withKind(hir.parent(location));
      if (kindIsClassElement(parent) || parent === Kind.ClassDeclaration) location = hir.parent(location);
    } else if (withKind === Kind.Parameter || withKind === Kind.BindingElement) {
      if (nodeIsSome(lastLocation)) {
        const holds =
          lastLocation === hir.initializer(location) ||
          (lastLocation === hir.withName(location) &&
            holdsFor(
              hir.withKind(lastLocation),
              withKind => withKind === Kind.ObjectBindingPattern || withKind === Kind.ArrayBindingPattern,
            ));
        if (holds && hir.withKind(hir.getRootDeclaration(location)) === Kind.Parameter) return location;
      }
    }
    lastLocation = location;
    location = hir.parent(location);
  }
  return NODE_NONE;
}

/** `getIsDeferredContext` */
function getIsDeferredContext(hir: Pinned<FileInInArena>, location: Node, lastLocation: Node): boolean {
  const kind = hir.withKind(location);
  const isInName = nodeIsSome(lastLocation) && lastLocation === hir.withName(location);
  if (!(kind === Kind.ArrowFunction || kind === Kind.FunctionExpression))
    return (
      (kind as Kind) === Kind.TypeQuery ||
      ((kindIsFunctionLikeDeclaration(kind) || ((kind as Kind) === Kind.PropertyDeclaration && !hir.isStatic(location))) && !isInName)
    );
  return (
    !isInName &&
    ((hir.flags(location) & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0 || nodeIsNone(hir.getImmediatelyInvokedFunctionExpression(location)))
  );
}

/** The global symbol named `name`, if it's declared only by `export as namespace name`. */
function umdGlobal(files: Files, name: SemaAtom): Sym | null {
  const filesSymbol = files.globals.get(name);
  if (filesSymbol === null) return null;
  let flags: boolean = (files.flags(filesSymbol) & SYM_FLAGS_ALIAS) !== 0;
  if (flags) {
    flags = listDeref<[FileId, Decl]>(files.declsOf(filesSymbol)).every(x => {
      return x[1].kind === DeclKind.UmdGlobal;
    });
  }
  return flags ? filesSymbol : null;
}

const PRIMITIVE_TYPE_NAMES: Lasting<Bytes[]> = [
  letters("any"),
  letters("string"),
  letters("number"),
  letters("boolean"),
  letters("never"),
  letters("unknown"),
];

/** `isPrimitiveTypeName` */
export function isPrimitiveTypeName(name: Bytes): boolean {
  "use inline";
  return (
    isSame(name, PRIMITIVE_TYPE_NAMES[0]) ||
    isSame(name, PRIMITIVE_TYPE_NAMES[1]) ||
    isSame(name, PRIMITIVE_TYPE_NAMES[2]) ||
    isSame(name, PRIMITIVE_TYPE_NAMES[3]) ||
    isSame(name, PRIMITIVE_TYPE_NAMES[4]) ||
    isSame(name, PRIMITIVE_TYPE_NAMES[5])
  );
}
