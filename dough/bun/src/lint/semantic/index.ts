"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, kept } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, u64 } from "dough";
import { HAS_MODIFYING_WRITE, HAS_READ, HAS_WRITE, ReferenceSiteKind, References } from "../../ahead.ts";
import { sortSliceUnstable, sortSliceUnstableByKey } from "../../collections/index-sort.ts";
import { u32Hash, usizeCmp } from "../../common/answers.ts";
import { OfBytes2 } from "../../common/manuals.ts";
import {
  Alias,
  Class,
  Enum,
  EnumMember,
  ExportSpec,
  Func,
  Import,
  ImportEquals,
  ImportSpec,
  Interface,
  Module,
  ModuleNameKind,
  Param,
  TypeParam,
} from "../ast/decl.ts";
import { Expr, ExprKindTag } from "../ast/expr.ts";
import { type Iter, ident, name } from "../ast/index.ts";
import type { Ident, Name } from "../ast/name.ts";
import { type Packed, nodeFile, nodePacked, nodeParent, nodeSpan } from "../ast/node.ts";
import { Pat } from "../ast/pat.ts";
import { Stmt, StmtKindTag, VarDecl } from "../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../ast/ty.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { GlobalVariable, global as globalsGlobal } from "../linter/globals/index.ts";
import type { File } from "../runner.ts";
import type { RawReference } from "./references.ts";
import { type Block, BlockKind, NONE, type ScopeData, ScopeTree } from "./scopes.ts";
import { Variable, type VariableKind, VariableKindTag, enclosingClass, hasFileArguments, isClassName } from "./variable.ts";
import { TYPE, VALUE, Variables, type VariablesVariable, isCatchParameter, nameOfDeclaration, rootOfPattern } from "./variables.ts";
import { Span } from "../span.ts";
import { skipTrivia } from "../tokens/index.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ATOM_NONE, KNOWN_arguments, type SemaAtom } from "../../sema/atom.ts";
import { type Decl, DeclKind, PatParentKind, type ScopeId } from "../../sema/bind/index.ts";
import { FnKind } from "../../sema/hir.ts";
import { Scrap } from "../../../rust/scraps.ts";

export function optionSemanticSymbolEq(self: SemanticSymbol | null, other: SemanticSymbol | null): boolean {
  "use inline";
  return self === null || other === null ? self === null && other === null : self.eq(other);
}

export function optionSemanticSymbolHash(self: SemanticSymbol | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) self.hash(other);
}

/** A set of `DeclarationKind`s. */
type DeclarationKinds = u16;

export type ReferenceFlags = u8;

/** Everything that's known about a file's scopes. */
export class ReferenceIndex implements Value {
  constructor(
    /** The analysis that matches the config. */
    readonly analysis: Inline<Pinned<Analysis>>,
    /**
     * With an oxlint config: typescript-eslint's analysis, [alongside oxc's](self#two-analyses).
     * Computed on first use.
     */
    public lazyEslintAnalysis: Pinned<Analysis> | null,
    /** True if `lazyEslintAnalysis` is the active analysis. */
    public usesEslintScopes: boolean,
    /**
     * A cache of recent `File.global` results, with each name in the slot given by its atom.
     * Results that depend on the file's comments aren't cached. Empty until the first lookup.
     */
    readonly globals: Inline<Pinned<Vec<[SemaAtom, GlobalVariable | null]>>>,
  ) {}

  static default(): ReferenceIndex {
    "use inline";
    return new ReferenceIndex(
      Analysis.default(),
      /* lazyEslintAnalysis */ null,
      /* usesEslintScopes */ false,
      /* globals */ new Vec<[u32, GlobalVariable | null]>(),
    );
  }

  eslintAnalysis(this: Pinned<ReferenceIndex>): Pinned<Analysis> {
    "use cold";
    return (this.lazyEslintAnalysis ??= Analysis.default());
  }
}

/** Each part is computed the first time it's needed. */
class Analysis implements Value {
  constructor(
    public scopes: Pinned<ScopeTree> | null,
    public variables: Pinned<Variables> | null,
    public references: Pinned<References> | null,
    /**
     * `MARKED_USED` and `MARKED_EXPORTED` bits, indexed like `Variables.list`. Empty until
     * something is marked.
     */
    readonly marks: Inline<Pinned<Buf>>,
    /** See `File.markGlobalUsed`. */
    readonly markedGlobals: Inline<Pinned<HashSet<Bytes, typeof OfBytes2>>>,
  ) {}

  static default(): Analysis {
    "use inline";
    return new Analysis(
      /* scopes */ null,
      /* variables */ null,
      /* references */ null,
      /* marks */ new Buf(),
      /* markedGlobals */ HashSet.default2(OfBytes2),
    );
  }
}

/**
 * While this guard is alive, scope queries on the file use typescript-eslint's analysis:
 * `File.withEslintScopes`.
 */
class EslintScopesGuard implements Value {
  constructor(
    readonly file: File,
    public previous: boolean,
  ) {}

  drop(this: Pinned<EslintScopesGuard>): void {
    "use inline";
    useEslintScopes(this.file, this.previous);
  }

  [Symbol.dispose](this: Pinned<EslintScopesGuard>): void {
    "use inline";
    this.drop();
  }
}

const MARKED_USED: u8 = 1 << 0;

const MARKED_EXPORTED: u8 = 1 << 1;

export function semantic(self: File): Pinned<Analysis> {
  "use inline";
  const index = self.lazy.references;
  if (!index.usesEslintScopes) return index.analysis;
  return index.eslintAnalysis();
}

/**
 * True if the active scopes are oxc's, where those differ from typescript-eslint's:
 * `LanguageOptions.hasOxcScopes`.
 */
export function hasOxcScopes(self: File): boolean {
  return self.language.hasOxcScopes && !self.lazy.references.usesEslintScopes;
}

/**
 * Switches scope queries to typescript-eslint's [analysis](self#two-analyses), or back to
 * oxc's. The two only differ with an oxlint config. Returns the previous setting.
 */
export function useEslintScopes(self: File, enable: boolean): boolean {
  "use inline";
  const enable2 = enable && self.language.hasOxcScopes;
  const old = self.lazy.references.usesEslintScopes;
  self.lazy.references.usesEslintScopes = enable2;
  return old;
}

/** `File.useEslintScopes` for the lifetime of the returned guard. */
export function withEslintScopes(self: File): EslintScopesGuard {
  "use inline";
  return new EslintScopesGuard(self, useEslintScopes(self, true));
}

export function scopeTree(self: File): Pinned<ScopeTree> {
  "use inline";
  const index = self.lazy.references;
  const computed = index.analysis.scopes;
  if (computed !== null && !index.usesEslintScopes) return computed;
  return computeScopeTree(self);
}

function computeScopeTree(self: File): Pinned<ScopeTree> {
  "use cold";
  const analysis = semantic(self);
  return (analysis.scopes ??= ScopeTree.new(self));
}

export function variables(self: File): Pinned<Variables> {
  "use inline";
  const index = self.lazy.references;
  const computed = index.analysis.variables;
  if (computed !== null && !index.usesEslintScopes) return computed;
  return computeVariables(self);
}

function computeVariables(self: File): Pinned<Variables> {
  "use cold";
  const analysis = semantic(self);
  return (analysis.variables ??= Variables.new(self, scopeTree(self)));
}

export function referenceList(self: File): Pinned<References> {
  "use inline";
  const index = self.lazy.references;
  const computed = index.analysis.references;
  if (computed !== null && !index.usesEslintScopes) return computed;
  return computeReferences(self);
}

function computeReferences(self: File): Pinned<References> {
  "use cold";
  const analysis = semantic(self);
  return (analysis.references ??= References.new(self, scopeTree(self), variables(self)));
}

/**
 * Something the file declares in a scope: a variable, function, class, parameter, import, type,
 * namespace or enum. Also a function's `arguments`, which nothing declares.
 */
export class SemanticSymbol implements Value {
  constructor(
    readonly file: File,
    /** Index into `Variables.list`. */
    readonly index: u32,
  ) {}

  indexedIndex(): u32 {
    return this.index;
  }

  /**
   * Returns the variable this symbol is for code in `from`. Inside a class declaration that it names, that's the one
   * in the class's scope.
   */
  variableIn(from: Scope): Variable {
    const class_ = enclosingClass(this, from);
    const kind: VariableKind =
      class_ !== null ? { kind: VariableKindTag.NameInClass, class_, outer: this } : { kind: VariableKindTag.Declared, value: this };
    return new Variable(this.file, kind);
  }

  eq(other: SemanticSymbol): boolean {
    return this.index === other.index;
  }

  hash(state: Pinned<FxHasher>): void {
    state.writeU32(this.index);
  }

  /** The symbol that `decl` declares. `null` if it declares nothing that a name can refer to. */
  static declaredBy(file: File, decl: Decl): SemanticSymbol | null {
    const name = nameOfDeclaration(file, decl);
    if (name === null) return null;
    const pos = name[1];
    const withDeclaredAt = variables(file).withDeclaredAt(pos);
    if (withDeclaredAt === null) return null;
    return SemanticSymbol.at(file, withDeclaredAt);
  }

  /** The symbol at `index` in `Variables.list`. */
  static at(file: File, index: u32): SemanticSymbol {
    return new SemanticSymbol(file, index);
  }

  variable(): VariablesVariable | null {
    "use inline";
    const all = variables(this.file).list;
    const at = this.index;
    return at < all.length ? all.room[at] : null;
  }

  getName(): Name {
    "use inline";
    const variable = this.variable();
    return name(this.file, variable !== null ? variable.name : KNOWN_arguments);
  }

  /**
   * typescript-eslint's `variable.isValueVariable`: everything except an interface, a type alias
   * and a type parameter. It's also true for an `import type` and for a namespace that only
   * contains types.
   */
  isValueVariable(): boolean {
    const variable = this.variable();
    return variable !== null && (variable.flags & VALUE) !== 0;
  }

  /**
   * typescript-eslint's `variable.isTypeVariable`: an interface, a type alias, a type
   * parameter, a class, an enum and its members, a namespace, an import.
   */
  isTypeVariable(): boolean {
    const variable = this.variable();
    return variable !== null && (variable.flags & TYPE) !== 0;
  }

  /**
   * The `arguments` of a non-arrow function, unless the function declares something with that
   * name. It has no declarations. In ESLint it's the first variable in the function's scope.
   */
  isImplicitArguments(): boolean {
    "use inline";
    const variable = this.variable();
    return variable !== null && Variables.isImplicit(variable);
  }

  hasReferenceMark(marks: u32): boolean {
    "use inline";
    return referenceList(this.file).hasMark(this.index, marks);
  }

  /** True if one of its [`references`](Symbol::references) reads it. This is one load. */
  hasReads(): boolean {
    "use inline";
    return this.hasReferenceMark(HAS_READ);
  }

  /** True if one of its references writes it, which can be its declaration. This is one load. */
  hasWrites(): boolean {
    "use inline";
    return this.hasReferenceMark(HAS_WRITE);
  }

  /**
   * True if one of its references writes it and isn't [`isInit`](Reference::is_init), i.e.
   * ESLint's `getModifyingReferences(variable.references)` isn't empty. This is one load.
   */
  hasModifyingReferences(): boolean {
    "use inline";
    return this.hasReferenceMark(HAS_MODIFYING_WRITE);
  }

  /** The number of [`declarations`](Symbol::declarations). This is one load. */
  declarationCount(): usize {
    "use inline";
    const variable = this.variable();
    return variable !== null ? variable.count : 0;
  }

  /** The kinds of its declarations. This is one load. */
  declarationKinds(): DeclarationKinds {
    "use inline";
    const variable = this.variable();
    return variable !== null ? variable.kinds : 0;
  }

  /** The scope it's declared in. */
  scope(): Scope {
    "use inline";
    const variable = this.variable();
    return Scope.new(this.file, variable !== null ? variable.scope : 0);
  }

  mark(mark: u8): void {
    const analysis = semantic(this.file);
    const marks = analysis.marks;
    if (marks.length === 0) marks.resize(variables(this.file).list.length, 0);
    const at = this.index;
    if (at < marks.length) marks.room[at] |= mark;
  }

  hasMark(mark: u8): boolean {
    const analysis = semantic(this.file);
    const marks = analysis.marks;
    const at = this.index;
    return at < marks.length && (marks.room[at] & mark) !== 0;
  }

  /** Sets ESLint's `variable.eslintUsed`, which `no-unused-vars` reads. */
  markUsed(): void {
    this.mark(MARKED_USED);
  }

  /** ESLint's `variable.eslintUsed`. */
  isMarkedUsed(): boolean {
    return this.hasMark(MARKED_USED);
  }

  /**
   * Sets ESLint's `variable.eslintExported` and `variable.eslintUsed`, as an `/* exported * /`
   * comment does.
   */
  markExported(): void {
    this.mark(MARKED_USED | MARKED_EXPORTED);
  }

  /** ESLint's `variable.eslintExported`. */
  isMarkedExported(): boolean {
    return this.hasMark(MARKED_EXPORTED);
  }
}

/** One of the places where a `Symbol` is declared. */
export const enum DeclarationTag {
  /** An identifier bound by `var`, `let`, `const`, `using`, `catch`, or a loop. */
  Var,
  /** An identifier bound by a parameter. */
  Param,
  Fn,
  Class,
  Interface,
  TypeAlias,
  Enum,
  EnumMember,
  Module,
  TypeParam,
  ImportDefault,
  ImportNamespace,
  ImportSpec,
  ImportEquals,
  /** Nothing that a name can refer to. */
  Other,
}
export type Declaration =
  | { readonly kind: DeclarationTag.Var; readonly value: Pat }
  | { readonly kind: DeclarationTag.Param; readonly value: Pat }
  | { readonly kind: DeclarationTag.Fn; readonly value: Func }
  | { readonly kind: DeclarationTag.Class; readonly value: Class }
  | { readonly kind: DeclarationTag.Interface; readonly value: Interface }
  | { readonly kind: DeclarationTag.TypeAlias; readonly value: Alias }
  | { readonly kind: DeclarationTag.Enum; readonly value: Enum }
  | { readonly kind: DeclarationTag.EnumMember; readonly value: EnumMember }
  | { readonly kind: DeclarationTag.Module; readonly value: Module }
  | { readonly kind: DeclarationTag.TypeParam; readonly value: TypeParam }
  | { readonly kind: DeclarationTag.ImportDefault; readonly value: Import }
  | { readonly kind: DeclarationTag.ImportNamespace; readonly value: Import }
  | { readonly kind: DeclarationTag.ImportSpec; readonly value: ImportSpec }
  | { readonly kind: DeclarationTag.ImportEquals; readonly value: ImportEquals }
  | { readonly kind: DeclarationTag.Other };

/** ESLint's `def.type`. */
export const enum DeclarationKind {
  Variable,
  Parameter,
  FunctionName,
  ClassName,
  CatchClause,
  ImportBinding,
  TsEnumName,
  TsEnumMember,
  TsModuleName,
  /** An interface, a type alias, a type parameter. */
  Type,
}

export const DECLARATION_KINDS_CATCH_CLAUSE: DeclarationKinds = 16;

export const DECLARATION_KINDS_CLASS_NAME: DeclarationKinds = 8;

export const DECLARATION_KINDS_FUNCTION_NAME: DeclarationKinds = 4;

export const DECLARATION_KINDS_IMPORT_BINDING: DeclarationKinds = 32;

export const DECLARATION_KINDS_PARAMETER: DeclarationKinds = 2;

export const DECLARATION_KINDS_TS_ENUM_MEMBER: DeclarationKinds = 128;

export const DECLARATION_KINDS_TS_ENUM_NAME: DeclarationKinds = 64;

export const DECLARATION_KINDS_TS_MODULE_NAME: DeclarationKinds = 0x100;

export const DECLARATION_KINDS_TYPE: DeclarationKinds = 0x200;

export const DECLARATION_KINDS_VARIABLE: DeclarationKinds = 1;

/**
 * The write is the initializer or a default of the declaration: ESLint's
 * `reference.init`.
 */
export const REFERENCE_FLAGS_INIT: ReferenceFlags = 1 << 3;

export const REFERENCE_FLAGS_READ: ReferenceFlags = 1 << 0;

/**
 * typescript-eslint's `isTypeReference`: it can refer to a type. `let x: T`,
 * `implements T`, `export { T }`. Not `typeof x` in a type and not the `x` of `x is T`,
 * which refer to values.
 */
export const REFERENCE_FLAGS_TYPE: ReferenceFlags = 1 << 2;

/**
 * typescript-eslint's `isValueReference`: it can refer to a value. `export { a }` and
 * `export default a` can refer to either.
 */
export const REFERENCE_FLAGS_VALUE: ReferenceFlags = 1 << 4;

export const REFERENCE_FLAGS_WRITE: ReferenceFlags = 1 << 1;

export function newDeclaration(file: File, decl: Decl): Declaration {
  switch (decl.kind) {
    case DeclKind.Var: {
      const pat = decl.value;
      return { kind: DeclarationTag.Var, value: Pat.new(file, pat) };
    }
    case DeclKind.Param: {
      const pat = decl.value;
      return { kind: DeclarationTag.Param, value: Pat.new(file, pat) };
    }
    case DeclKind.Fn:
      return { kind: DeclarationTag.Fn, value: Func.new(file, decl.value) };
    case DeclKind.Class:
      return { kind: DeclarationTag.Class, value: Class.new(file, decl.value) };
    case DeclKind.Interface:
      return { kind: DeclarationTag.Interface, value: Interface.new(file, decl.value) };
    case DeclKind.Alias:
      return { kind: DeclarationTag.TypeAlias, value: Alias.new(file, decl.value) };
    case DeclKind.Enum:
      return { kind: DeclarationTag.Enum, value: Enum.new(file, decl.value) };
    case DeclKind.EnumMember:
      return { kind: DeclarationTag.EnumMember, value: EnumMember.new(file, decl.value) };
    case DeclKind.Module:
      return { kind: DeclarationTag.Module, value: Module.new(file, decl.value) };
    case DeclKind.TypeParam:
      return { kind: DeclarationTag.TypeParam, value: TypeParam.new(file, decl.value) };
    case DeclKind.ImportDefault:
      return { kind: DeclarationTag.ImportDefault, value: Import.new(file, decl.value) };
    case DeclKind.ImportNamespace:
      return { kind: DeclarationTag.ImportNamespace, value: Import.new(file, decl.value) };
    case DeclKind.ImportSpec:
      return { kind: DeclarationTag.ImportSpec, value: ImportSpec.new(file, decl.value) };
    case DeclKind.ImportEquals:
      return { kind: DeclarationTag.ImportEquals, value: ImportEquals.new(file, decl.value) };
    default:
      return { kind: DeclarationTag.Other };
  }
}

/** ESLint's `def.type`. `null` for `Declaration.Other`. */
export function declarationKind_586(self: Declaration): DeclarationKind | null {
  let declarationKind: DeclarationKind;
  switch (self.kind) {
    case DeclarationTag.Var:
      if (declarationIsCatchParameter(self)) {
        declarationKind = DeclarationKind.CatchClause;
        break;
      }
      declarationKind = DeclarationKind.Variable;
      break;
    case DeclarationTag.Param:
      declarationKind = DeclarationKind.Parameter;
      break;
    case DeclarationTag.Fn:
      declarationKind = DeclarationKind.FunctionName;
      break;
    case DeclarationTag.Class:
      declarationKind = DeclarationKind.ClassName;
      break;
    case DeclarationTag.Interface:
    case DeclarationTag.TypeAlias:
    case DeclarationTag.TypeParam:
      declarationKind = DeclarationKind.Type;
      break;
    case DeclarationTag.Enum:
      declarationKind = DeclarationKind.TsEnumName;
      break;
    case DeclarationTag.EnumMember:
      declarationKind = DeclarationKind.TsEnumMember;
      break;
    case DeclarationTag.Module:
      declarationKind = DeclarationKind.TsModuleName;
      break;
    case DeclarationTag.ImportDefault:
    case DeclarationTag.ImportNamespace:
    case DeclarationTag.ImportSpec:
    case DeclarationTag.ImportEquals:
      declarationKind = DeclarationKind.ImportBinding;
      break;
    case DeclarationTag.Other:
      return null;
  }
  return declarationKind;
}

/** True if it is, or is part of, the `e` in `catch (e)`. */
export function declarationIsCatchParameter(self: Declaration): boolean {
  if (self.kind === DeclarationTag.Var) {
    const pat = self.value;
    const root = rootOfPattern(pat.file, pat.id);
    if (root.kind === PatParentKind.Var) {
      const d = root.value;
      return isCatchParameter(pat.file, d);
    }
    return false;
  }
  return false;
}

/** The span of the name: ESLint's `def.name` without a type annotation. */
export function declarationNameSpan(self: Declaration): Span | null {
  let span: Span;
  switch (self.kind) {
    case DeclarationTag.Var:
      span = self.value.span();
      break;
    case DeclarationTag.Param:
      span = self.value.span();
      break;
    case DeclarationTag.Fn: {
      const func = self.value;
      const name = func.getName();
      if (name === null) return null;
      span = name.span();
      break;
    }
    case DeclarationTag.Class: {
      const class_ = self.value;
      const name = class_.getName();
      if (name === null) return null;
      span = name.span();
      break;
    }
    case DeclarationTag.Interface:
      span = self.value.getName().span();
      break;
    case DeclarationTag.TypeAlias:
      span = self.value.getName().span();
      break;
    case DeclarationTag.Enum:
      span = self.value.getName().span();
      break;
    case DeclarationTag.EnumMember: {
      const it = self.value;
      const key = it.key();
      if (key === null) return null;
      span = key.innerSpan(it.file);
      break;
    }
    case DeclarationTag.Module: {
      const name = self.value.getName();
      if (name.kind === ModuleNameKind.Ident || name.kind === ModuleNameKind.String) span = name.value.span();
      else return null;
      break;
    }
    case DeclarationTag.TypeParam:
      span = self.value.getName().span();
      break;
    case DeclarationTag.ImportDefault: {
      const ident = self.value.default();
      if (ident === null) return null;
      span = ident.span();
      break;
    }
    case DeclarationTag.ImportNamespace: {
      const namespace = self.value.namespace();
      if (namespace === null) return null;
      span = namespace.span();
      break;
    }
    case DeclarationTag.ImportSpec:
      span = self.value.local().span();
      break;
    case DeclarationTag.ImportEquals:
      span = self.value.getName().span();
      break;
    case DeclarationTag.Other:
      return null;
  }
  return span;
}

/**
 * The node that declares it: ESLint's `def.node`. For a `Var` it's the `VarDecl`, even for a
 * `catch` parameter, where ESLint has the `CatchClause`. For a `Param` it's the `Func`.
 */
export function declarationNode(self: Declaration): Node | null {
  let node2: Node;
  switch (self.kind) {
    case DeclarationTag.Var: {
      const pat = self.value;
      const root = rootOfPattern(pat.file, pat.id);
      if (root.kind === PatParentKind.Var) {
        const d = root.value;
        node2 = { kind: NodeKind.VarDecl, value: VarDecl.new(pat.file, d) };
      } else {
        return null;
      }
      break;
    }
    case DeclarationTag.Param: {
      const pat = self.value;
      const root = rootOfPattern(pat.file, pat.id);
      if (root.kind === PatParentKind.Param) {
        const p = root.value;
        const func = Param.new(pat.file, p).func();
        if (func === null) return null;
        node2 = { kind: NodeKind.Func, value: func };
      } else {
        return null;
      }
      break;
    }
    case DeclarationTag.Fn: {
      const func = self.value;
      node2 = { kind: NodeKind.Func, value: func };
      break;
    }
    case DeclarationTag.Class: {
      const class_ = self.value;
      node2 = { kind: NodeKind.Class, value: class_ };
      break;
    }
    case DeclarationTag.Interface:
      node2 = { kind: NodeKind.Stmt, value: self.value.stmt() };
      break;
    case DeclarationTag.TypeAlias:
      node2 = { kind: NodeKind.Stmt, value: self.value.stmt() };
      break;
    case DeclarationTag.Enum:
      node2 = { kind: NodeKind.Stmt, value: self.value.stmt() };
      break;
    case DeclarationTag.EnumMember:
      node2 = { kind: NodeKind.EnumMember, value: self.value };
      break;
    case DeclarationTag.Module:
      node2 = { kind: NodeKind.Stmt, value: self.value.stmt() };
      break;
    case DeclarationTag.TypeParam:
      node2 = { kind: NodeKind.TypeParam, value: self.value };
      break;
    case DeclarationTag.ImportDefault:
      node2 = { kind: NodeKind.Stmt, value: self.value.stmt() };
      break;
    case DeclarationTag.ImportNamespace:
      node2 = { kind: NodeKind.Stmt, value: self.value.stmt() };
      break;
    case DeclarationTag.ImportSpec:
      node2 = { kind: NodeKind.ImportSpec, value: self.value };
      break;
    case DeclarationTag.ImportEquals:
      node2 = { kind: NodeKind.Stmt, value: self.value.stmt() };
      break;
    case DeclarationTag.Other:
      return null;
  }
  return node2;
}

/**
 * ESLint's `def.parent`: the `Stmt` of the `var`, `let`, `const` or `using`, or of the
 * import. `null` for everything else.
 */
export function declarationParent(self: Declaration): Node | null {
  switch (self.kind) {
    case DeclarationTag.Var:
      if (!declarationIsCatchParameter(self)) {
        const astNodeNode = declarationNode(self);
        if (astNodeNode === null) return null;
        return nodeParent(astNodeNode);
      }
      break;
    case DeclarationTag.ImportDefault:
      return { kind: NodeKind.Stmt, value: self.value.stmt() };
    case DeclarationTag.ImportNamespace:
      return { kind: NodeKind.Stmt, value: self.value.stmt() };
    case DeclarationTag.ImportSpec:
      return { kind: NodeKind.Stmt, value: self.value.import().stmt() };
    case DeclarationTag.ImportEquals:
      return { kind: NodeKind.Stmt, value: self.value.stmt() };
  }
  return null;
}

/**
 * An occurrence of a name that refers to something.
 *
 * A name that's assigned several values at once counts as that many references, as in ESLint:
 * `[a = 1] = b` writes `1` and then `b`.
 */
export class Reference implements Value {
  constructor(
    readonly file: File,
    /** An element of `References.all`. */
    readonly raw: Pinned<RawReference>,
  ) {}

  /** `reference.resolved` */
  variable(): Variable | null {
    const symbol = this.symbol();
    if (symbol !== null && isClassName(symbol)) return symbol.variableIn(this.scope());
    let kind: VariableKind;
    if (symbol !== null) {
      kind = { kind: VariableKindTag.Declared, value: symbol };
    } else if (symbol === null && this.raw.name === KNOWN_arguments && hasFileArguments(this.file)) {
      kind = { kind: VariableKindTag.FileArguments };
    } else {
      if (this.global() === null) return null;
      kind = { kind: VariableKindTag.Global, value: this.getName() };
    }
    return new Variable(this.file, kind);
  }

  eq(other: Reference): boolean {
    return this.raw === other.raw;
  }

  /** The symbol it refers to. `null` if nothing in the file declares it, so it's a global or an error. */
  symbol(): SemanticSymbol | null {
    "use inline";
    const variable = this.raw.variable;
    return variable !== NONE ? SemanticSymbol.at(this.file, variable) : null;
  }

  /**
   * The global variable that ESLint resolves it to: whatever the config, the ECMAScript version,
   * a `/* global * /` comment or a TypeScript library defines under its name. `null` if the file
   * declares what it refers to, or if nothing defines it, in which case `no-undef` reports it.
   */
  global(): GlobalVariable | null {
    if (this.raw.variable !== NONE) return null;
    const global2 = globalNamed(this.file, this.getName());
    if (global2 === null) return null;
    return (this.isValue() && global2.accepts(false)) || (this.isType() && global2.accepts(true)) ? global2 : null;
  }

  flags(): ReferenceFlags {
    return this.raw.flags;
  }

  isRead(): boolean {
    "use inline";
    return (this.flags() & REFERENCE_FLAGS_READ) !== 0;
  }

  isWrite(): boolean {
    "use inline";
    return (this.flags() & REFERENCE_FLAGS_WRITE) !== 0;
  }

  isReadOnly(): boolean {
    "use inline";
    return this.isRead() && !this.isWrite();
  }

  isWriteOnly(): boolean {
    "use inline";
    return this.isWrite() && !this.isRead();
  }

  /** typescript-eslint's `isTypeReference`. See `ReferenceFlags.TYPE`. */
  isType(): boolean {
    "use inline";
    return (this.flags() & REFERENCE_FLAGS_TYPE) !== 0;
  }

  /** typescript-eslint's `isValueReference`. See `ReferenceFlags.VALUE`. */
  isValue(): boolean {
    "use inline";
    return (this.flags() & REFERENCE_FLAGS_VALUE) !== 0;
  }

  /** ESLint's `reference.init`. */
  isInit(): boolean {
    "use inline";
    return (this.flags() & REFERENCE_FLAGS_INIT) !== 0;
  }

  /** The identifier, if it's an expression. */
  expr(): Expr | null {
    "use inline";
    const site = this.raw.site;
    if (site.kind === ReferenceSiteKind.Expr) {
      const e = site.value;
      return Expr.new(this.file, e);
    }
    return null;
  }

  /**
   * The node that the name is, or is the first part of:
   * - an `Expr` that is an identifier
   * - the `Pat` that is the name of a declaration with a value
   * - the `Type` that is a `TypeKind.Ref` or a `TypeKind.Predicate`
   * - the `Stmt` of `import x = a.b` or of `export as namespace a`
   * - the `ExportSpec` of `export { a }`
   * - the `Expr` that is the tag `<A-b>` or `<a:b>`, an `ExprKind.String`. In TypeScript
   *   `<a:b>` is two references, to `a` and to `b`, and `<this>` is a reference too.
   */
  node(): Node {
    const file = this.file;
    const site = this.raw.site;
    switch (site.kind) {
      case ReferenceSiteKind.Expr:
        return { kind: NodeKind.Expr, value: Expr.new(file, site.value) };
      case ReferenceSiteKind.Pat:
        return { kind: NodeKind.Pat, value: Pat.new(file, site.value) };
      case ReferenceSiteKind.TypeName:
        return { kind: NodeKind.Type, value: TypeNode.new(file, site.value) };
      case ReferenceSiteKind.Predicate:
        return { kind: NodeKind.Type, value: TypeNode.new(file, site.value) };
      case ReferenceSiteKind.ImportEquals:
        return { kind: NodeKind.Stmt, value: ImportEquals.new(file, site.value).stmt() };
      case ReferenceSiteKind.ExportAsNamespace:
        return { kind: NodeKind.Stmt, value: Stmt.new(file, site.value) };
      case ReferenceSiteKind.JsxName:
        return { kind: NodeKind.Expr, value: Expr.new(file, site.value) };
      case ReferenceSiteKind.ExportSpec:
        return { kind: NodeKind.ExportSpec, value: ExportSpec.new(file, site.value) };
      case ReferenceSiteKind.Declaration: {
        const index = site.value;
        const self = SemanticSymbol.at(file, index);
        const file2 = self.file;
        const variable = self.variable();
        const all: Lasting<Decl[]> = variable !== null ? variables(file2).declarationsOf(variable) : [];
        const self2 = SemanticSymbol.at(file, index);
        const file3 = self2.file;
        const variable2 = self2.variable();
        const decls: Lasting<Decl[]> = variable2 !== null ? variables(file3).declarationsOf(variable2) : [];
        let first: Declaration | null = null;
        for (const decl of decls) {
          first = newDeclaration(file3, decl);
          break;
        }
        const node2: Node | null = first !== null ? declarationNode(first) : null;
        return node2 ?? { kind: NodeKind.File, value: file };
      }
    }
    unreachable();
  }

  /**
   * True if it's JSX's implicit use of `React`, or of the names set by `jsxPragma` and
   * `jsxFragmentName`. typescript-eslint makes the declaration's own name the reference.
   */
  isJsxPragma(): boolean {
    "use inline";
    if (this.raw.site.kind === ReferenceSiteKind.Declaration) return true;
    return false;
  }

  /** The name at its position in the source: ESLint's `reference.identifier`. */
  ident(): Ident {
    "use inline";
    return ident(this.file, this.raw.name, this.raw.pos);
  }

  getName(): Name {
    return name(this.file, this.raw.name);
  }

  span(): Span {
    "use inline";
    return this.ident().span();
  }

  /**
   * ESLint's `reference.writeExpr`, i.e. the assigned value: the right side of the assignment
   * (also for part of a destructuring pattern), a declaration's initializer or default, or what
   * a `for`-`in` or `for`-`of` iterates over. `null` for `a++`.
   */
  writeExpr(): Expr | null {
    return Expr.some(this.file, this.raw.write);
  }

  /** ESLint's `reference.from`: the scope it's in. */
  scope(): Scope {
    return Scope.new(this.file, this.raw.from);
  }

  spannedSpan(): Span {
    "use inline";
    return this.span();
  }

  /** `Some` if the name is a separate node. */
  packedNode(): Packed | null {
    "use inline";
    const site = this.raw.site;
    if (site.kind === ReferenceSiteKind.Expr || site.kind === ReferenceSiteKind.Pat) return nodePacked(this.node());
    return null;
  }
}

/** ESLint's `scope.type`. */
export const enum ScopeKind {
  /**
   * The whole file. In a script, top-level declarations belong to it. In a module or in CommonJS
   * it declares nothing.
   */
  Global,
  /** The top level of a module. Its parent is the global scope. */
  Module,
  /** A function's parameters and body. Also the top level of a CommonJS file. */
  Function,
  /** Only the name of a named function expression. The function's scope is inside it. */
  FunctionExpressionName,
  /** `{ }`, unless it's a function's body. */
  Block,
  /** Starts at the `{` of a `switch`. */
  Switch,
  /** A `catch` clause. It declares the parameter, and the block is a scope inside it. */
  Catch,
  /** The body of a `with`. */
  With,
  /**
   * A `for`, `for`-`in` or `for`-`of` whose head declares something with `let`, `const` or
   * `using`. Other loops have no scope.
   */
  For,
  Class,
  /** A class field's initializer. */
  ClassFieldInitializer,
  /** `static { }` */
  ClassStaticBlock,
  /** `namespace N { }`, `declare module "m" { }`, `declare global { }` */
  TsModule,
  TsEnum,
  /** An interface or type alias with type parameters. Without them it has no scope. */
  Type,
  /** `A extends B ? C : D`, without `D`. It declares whatever `infer` declares. */
  ConditionalType,
  /** A function type, a constructor type, a signature. */
  FunctionType,
  /** `{ [K in T]: U }` */
  MappedType,
}

/** A region of the file in which names are declared. */
export class Scope implements Value {
  constructor(
    readonly file: File,
    /** Index into `ScopeTree.scopes`. */
    readonly id: ScopeId,
  ) {}

  eq(other: Scope): boolean {
    return this.eq2(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  index(): u32 {
    return this.id;
  }

  /** `scope.set.get(name)` */
  variable(name: Name): Variable | null {
    const file = this.file;
    const node = this.node();
    let variableKind: VariableKind | null;
    if (node.kind === NodeKind.Class) {
      const class_ = node.value;
      const outer = class_.symbol();
      const symbol2 = outer !== null && outer.getName().eq2(name) && !outer.scope().eq2(this) ? outer : null;
      variableKind = symbol2 !== null ? { kind: VariableKindTag.NameInClass, class_, outer: symbol2 } : null;
    } else {
      variableKind = null;
    }
    let variableKind2: VariableKind | null;
    if (variableKind !== null) {
      variableKind2 = variableKind;
    } else {
      const name2 = this.getName(name);
      variableKind2 = name2 !== null ? { kind: VariableKindTag.Declared, value: name2 } : null;
    }
    let variableKind3: VariableKind | null;
    if (variableKind2 !== null) {
      variableKind3 = variableKind2;
    } else {
      const isArguments = name.atom === KNOWN_arguments && hasFileArguments(file);
      variableKind3 = isArguments && this.eq2(topLevelScope(file)) ? { kind: VariableKindTag.FileArguments } : null;
    }
    let kind: VariableKind | null;
    if (variableKind3 !== null) {
      kind = variableKind3;
    } else {
      const isDefined = this.kind() === ScopeKind.Global && globalNamed(file, name) !== null;
      kind = isDefined ? { kind: VariableKindTag.Global, value: name } : null;
    }
    if (kind === null) return null;
    return new Variable(file, kind);
  }

  /**
   * eslint-utils' `findVariable(scope, name)`, ESLint's `getVariableByName`. Walks outward from this scope and
   * returns the first variable with that name.
   */
  findVariable(name: Name): Variable | null {
    const iterator = pinned(this.chain());
    let found: Variable | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const variable = next.variable(name);
      if (variable !== null) {
        found = variable;
        break;
      }
    }
    return found;
  }

  eq2(other: Scope): boolean {
    return this.id === other.id;
  }

  hash2(state: Pinned<FxHasher>): void {
    u32Hash(this.id, state);
  }

  static new(file: File, id: ScopeId): Scope {
    return new Scope(file, id);
  }

  data(): ScopeData {
    "use inline";
    const scopes = scopeTree(this.file).scopes;
    const at = this.id;
    return at < scopes.length ? scopes.room[at] : scopes.room[0];
  }

  kind(): ScopeKind {
    "use inline";
    return this.data().kind;
  }

  /** The enclosing scope. `null` for the global scope. */
  parent(): Scope | null {
    "use inline";
    const parent = this.data().parent;
    return parent !== NONE ? Scope.new(this.file, parent) : null;
  }

  /** Itself, its parent, and so on. */
  chain(): Successors<Scope> {
    "use inline";
    return new Successors<Scope>(this, scope => scope.parent());
  }

  /** True if `other` is this scope or inside it. */
  contains(other: Scope): boolean {
    "use inline";
    return scopeTree(this.file).contains(this.id, other.id);
  }

  /**
   * The node that creates it: ESLint's `scope.block`.
   * - `Global`, `Module`, and `Function` at the top level of CommonJS: the `File`
   * - `Function`, `FunctionExpressionName`, `FunctionType`, `ClassStaticBlock`: the `Func`
   * - `Class`: the `Class`
   * - `ClassFieldInitializer`: the `Expr` that is the initializer
   * - `ConditionalType`, `MappedType`: the `Type`
   * - everything else: the `Stmt`. For `Catch` it's the `try` statement, because a `catch`
   *   clause isn't a node.
   */
  node(): Node {
    const file = this.file;
    const block = this.data().block;
    switch (block.kind) {
      case BlockKind.File:
        return { kind: NodeKind.File, value: file };
      case BlockKind.Stmt:
        return { kind: NodeKind.Stmt, value: Stmt.new(file, block.value) };
      case BlockKind.Fn:
        return { kind: NodeKind.Func, value: Func.new(file, block.value) };
      case BlockKind.Class:
        return { kind: NodeKind.Class, value: Class.new(file, block.value) };
      case BlockKind.Expr:
        return { kind: NodeKind.Expr, value: Expr.new(file, block.value) };
      case BlockKind.Type:
        return { kind: NodeKind.Type, value: TypeNode.new(file, block.value) };
    }
  }

  /** The range of ESLint's `scope.block`. */
  span(): Span {
    const file = this.file;
    const kind = this.kind();
    const node = this.node();
    switch (kind) {
      case ScopeKind.Catch:
        if (node.kind === NodeKind.Stmt) {
          const s = node.value;
          const kind = s.kind();
          if (kind.kind === StmtKindTag.Try && kind.handler !== null) {
            const block = kind.block;
            const handler = kind.handler;
            return Span.new(skipTrivia(file.hir.text, block.span().end), handler.span().end);
          }
          return s.span();
        }
        break;
      case ScopeKind.Block:
        if (node.kind === NodeKind.Stmt) {
          const s = node.value;
          // The HIR positions the block after `finally` at the keyword.
          const at = s.id;
          if (at < file.hir.stmts.length) {
            const raw = file.hir.stmts[at];
            const rawAt = raw.start;
            if (!(rawAt < file.hir.text.length && file.hir.text[rawAt] === ch("{")))
              return Span.new(skipTrivia(file.hir.text, raw.loc.pos), raw.loc.end);
          }
          return s.span();
        }
        break;
      case ScopeKind.ClassStaticBlock:
        if (node.kind === NodeKind.Func) return nodeSpan(node.value.owner());
        break;
    }
    if (node.kind === NodeKind.Func) {
      const f = node.value;
      const owner = f.owner();
      switch (owner.kind) {
        case NodeKind.Stmt:
          return owner.value.spanWithoutExport();
        case NodeKind.Expr: {
          const e = owner.value;
          const kind = f.kind();
          if (kind === FnKind.Expr || kind === FnKind.Arrow) return e.span();
          break;
        }
        case NodeKind.Type:
          return owner.value.span();
        case NodeKind.Member: {
          const m = owner.value;
          if (this.kind() === ScopeKind.FunctionType) return m.span();
          break;
        }
      }
      return f.spanFromParams();
    }
    if (node.kind === NodeKind.Class) {
      const owner = node.value.owner();
      if (owner.kind === NodeKind.Stmt) return owner.value.spanWithoutExport();
      return nodeSpan(owner);
    }
    switch (kind) {
      case ScopeKind.TsModule:
      case ScopeKind.TsEnum:
      case ScopeKind.Type:
        if (node.kind === NodeKind.Stmt) return node.value.spanWithoutExport();
        break;
    }
    return nodeSpan(node);
  }

  getAtom(name: SemaAtom): SemanticSymbol | null {
    const variables2 = variables(this.file).get(this.id, name);
    return variables2 !== null ? SemanticSymbol.at(this.file, variables2) : null;
  }

  resolveAtom(name: SemaAtom): SemanticSymbol | null {
    const tree = scopeTree(this.file);
    const wantedFlags = VALUE | TYPE;
    const found = variables(this.file).resolve(tree, this.id, name, 0xffffffff, wantedFlags);
    return found !== null ? SemanticSymbol.at(this.file, found) : null;
  }

  /** The symbol declared in it as `name`: ESLint's `scope.set.get(name)`. */
  get(name: string): SemanticSymbol | null {
    return this.getBytes(bytesNear(name));
  }

  getBytes(name: Bytes): SemanticSymbol | null {
    return this.getAtom(this.file.atoms.intern(name));
  }

  getName(name: Name): SemanticSymbol | null {
    return this.getAtom(name.atom);
  }

  /**
   * Resolves `name` from here: it can be declared in this scope or an enclosing one, as a value
   * or as a type. ESLint's `getVariableByName`, eslint-utils' `findVariable`.
   */
  resolve(name: string): SemanticSymbol | null {
    return this.resolveBytes(bytesNear(name));
  }

  resolveBytes(name: Bytes): SemanticSymbol | null {
    return this.resolveAtom(this.file.atoms.intern(name));
  }

  resolveName(name: Name): SemanticSymbol | null {
    return this.resolveAtom(name.atom);
  }

  /**
   * The scope that a `var` here is hoisted to: the nearest `Function`, `Module`, `Global`,
   * `TsModule`, `ClassFieldInitializer` or `ClassStaticBlock`. ESLint's `scope.variableScope`.
   */
  variableScope(): Scope {
    "use inline";
    return Scope.new(this.file, this.data().variableScope);
  }

  /**
   * True if `scope.type === "module"`. Meant for rules that use this to check whether something is at the top level
   * of the file. Without an ESLint or oxlint config, the function scope around a CommonJS file counts too. The user
   * didn't choose `sourceType` then, and `import/no-commonjs` and `import/no-amd` are meant for exactly the files
   * that have no `import`.
   */
  isTopLevelOfModule(): boolean {
    const kind = this.kind();
    if (kind === ScopeKind.Module) return true;
    if (kind === ScopeKind.Function) return this.file.language.hasNoForeignConfig && this.node().kind === NodeKind.File;
    return false;
  }

  /** True if strict mode applies: in a module, in a class, or under a `"use strict"` directive. */
  isStrict(): boolean {
    "use inline";
    return this.data().isStrict;
  }
}

/**
 * Sets ESLint's `variable.eslintUsed` on a variable that the file doesn't declare, which isn't
 * a `Symbol`. `no-unused-vars` reads it for variables defined by a `/* global * /` comment.
 */
export function markGlobalUsed(self: File, name: Bytes): void {
  const analysis = semantic(self);
  const marked = analysis.markedGlobals;
  if (!marked.has(name)) marked.insert(kept(name));
}

/** See `File.markGlobalUsed`. */
export function isGlobalMarkedUsed(self: File, name: Bytes): boolean {
  const analysis = semantic(self);
  return analysis.markedGlobals.has(name);
}

/**
 * The global scope: ESLint's `scopeManager.globalScope`, `sourceCode.getScope(program)`. The
 * top-level declarations of a module or CommonJS file are in `File.topLevelScope`, which
 * is inside it.
 */
export function fileScope(self: File): Scope {
  return Scope.new(self, 0);
}

/**
 * True if some block contains a declaration whose symbol belongs to the enclosing function: a
 * `var`, or for oxc a function declaration outside strict code.
 */
export function hasHoistedBlockDeclarations(self: File): boolean {
  "use inline";
  return variables(self).hasHoistedBlockDeclarations;
}

/** The scope in which a name written at `pos` is declared. */
export function scopeAt(self: File, pos: u32): Scope {
  "use inline";
  return Scope.new(self, scopeTree(self).scopeAt(pos));
}

/**
 * The scope of top-level declarations: the `Module` scope, CommonJS's `Function` scope, or the
 * global scope for a script.
 */
export function topLevelScope(self: File): Scope {
  const all = scopeTree(self).scopes.all();
  let count = 0;
  for (const item of all) {
    if (item.block.kind !== BlockKind.File) break;
    count++;
  }
  return Scope.new(self, Math.max(count - 1, 0) >>> 0);
}

/** `File.global` for a name in the file, with a small cache of recent results. */
export function globalNamed(self: File, name: Name): GlobalVariable | null {
  const atom = name.atom;
  const cache = self.lazy.references.globals;
  if (cache.length === 0) {
    keptGlobals ??= pinned(new Scrap<[SemaAtom, GlobalVariable | null]>(true));
    cache.become(keptGlobals.filled(CACHE_SIZE, [ATOM_NONE, null]));
  }
  const at = atom % CACHE_SIZE;
  if (cache.room[at][0] === atom) return cache.room[at][1];
  const global = globalsGlobal(self, name.bytes());
  if (global === null || global.comments.length === 0)
    cache.room[at] = [
      atom,
      global !== null
        ? new GlobalVariable(
            global.isWritable,
            global.implicitSetting,
            /* comments */ [],
            global.isType,
            global.isValue,
            global.isInLib,
            global.isOnlyInLib,
            global.isInferred,
            global.isExported,
          )
        : null,
    ];
  return global;
}

const CACHE_SIZE: usize = 64;

let keptGlobals: PerThread<Pinned<Scrap<[SemaAtom, GlobalVariable | null]>> | null> = null;

/** An exclusive upper bound for every `Symbol.key` in the file. */
export function symbolKeyLimit(self: File): usize {
  "use inline";
  return variables(self).list.length;
}

/** The reference whose name starts at `offset`. The first one, if there are [several](Reference). */
export function referenceAt(self: File, offset: u32): Reference | null {
  const raw = referenceList(self).at(offset);
  if (raw === null) return null;
  return new Reference(self, raw);
}

/**
 * ESLint's `sourceCode.getScope(node)`: the innermost scope whose node is this node or
 * contains it. For a node that creates a scope, that scope. For the file, the global scope.
 */
export function nodeScope(self: Node): Scope {
  const file = nodeFile(self);
  const tree = scopeTree(file);
  let own: Scope | null;
  switch (self.kind) {
    case NodeKind.File:
      own = fileScope(file);
      break;
    case NodeKind.Func:
      own = self.value.scope();
      break;
    case NodeKind.Class:
      own = self.value.scope();
      break;
    case NodeKind.Expr: {
      const kind = self.value.kind();
      if (kind.kind === ExprKindTag.Fn) own = kind.value.scope();
      else if (kind.kind === ExprKindTag.Class) own = kind.value.scope();
      else own = null;
      break;
    }
    case NodeKind.Stmt: {
      const kind = self.value.kind();
      if (kind.kind === StmtKindTag.Fn) own = kind.value.scope();
      else if (kind.kind === StmtKindTag.Class) own = kind.value.scope();
      else own = null;
      break;
    }
    case NodeKind.Type: {
      const kind = self.value.kind();
      if (kind.kind === TypeKindTag.Fn) own = kind.value.scope();
      else own = null;
      break;
    }
    case NodeKind.Member: {
      // A signature or a static block. A method is in the class's scope.
      const func = self.value.func();
      const scope2 = func !== null ? func.scope() : null;
      own = scope2 !== null && scope2.kind() !== ScopeKind.Function ? scope2 : null;
      break;
    }
    default:
      own = null;
  }
  if (own !== null) return own;
  let block: Block | null;
  switch (self.kind) {
    case NodeKind.Stmt:
      block = { kind: BlockKind.Stmt, value: self.value.id };
      break;
    case NodeKind.Type:
      block = { kind: BlockKind.Type, value: self.value.id };
      break;
    case NodeKind.Expr:
      block = { kind: BlockKind.Expr, value: self.value.id };
      break;
    default:
      block = null;
  }
  const span = nodeSpan(self);
  const scope = tree.scopeOfNode(span.start, span.end, block);
  // Like ESLint, which never returns a function expression's name scope.
  if (scope < tree.scopes.length && tree.scopes.room[scope].kind === ScopeKind.FunctionExpressionName)
    return Scope.new(file, (scope + 1) >>> 0);
  return Scope.new(file, scope);
}

/**
 * ESLint's `sourceCode.getDeclaredVariables(node)`:
 * - the `Stmt` of a `var`, `let`, `const`, `using`, or a `VarDecl`: what it declares
 * - a `Func`, or its `Stmt`, `Expr` or `Type`: its name and its parameters
 * - a `Class`, or its `Stmt` or `Expr`: its name
 * - the `Stmt` of a `try`: the parameter of the `catch`
 * - the `Stmt` of an import, or an `ImportSpec`: what it imports
 * - the `Stmt` of an interface, a type alias, an enum or a namespace: its name
 * - an `EnumMember`, a `TypeParam`, the `Type` of a mapped type: what it declares
 */
export function nodeDeclaredSymbols(self: Node): Vec<SemanticSymbol> {
  const file = nodeFile(self);
  let found: Pinned<Vec<SemanticSymbol>> = new Vec<SemanticSymbol>();
  const add = (symbol: SemanticSymbol | null): void => {
    if (symbol !== null) found.push(symbol);
  };
  const function_ = (f: Func, add: (a: SemanticSymbol | null) => void): void => {
    add(f.symbol());
    const thisParam = f.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator: Pinned<Iter<Param>> = f.params().intoIter();
    for (const param of all) {
      param.pat().forEachBinding(pat => {
        add(pat.symbol());
      });
    }
    for (let param: Param | null = iterator.next(Param); param !== null; param = iterator.next(Param)) {
      param.pat().forEachBinding(pat => {
        add(pat.symbol());
      });
    }
  };
  switch (self.kind) {
    case NodeKind.Func:
      function_(self.value, add);
      break;
    case NodeKind.Class:
      add(self.value.symbol());
      break;
    case NodeKind.VarDecl:
      self.value.pat().forEachBinding(pat => {
        add(pat.symbol());
      });
      break;
    case NodeKind.EnumMember:
      add(SemanticSymbol.declaredBy(file, { kind: DeclKind.EnumMember, value: self.value.id }));
      break;
    case NodeKind.TypeParam:
      add(self.value.symbol());
      break;
    case NodeKind.ImportSpec: {
      const s = self.value;
      add(nodeScope({ kind: NodeKind.ImportSpec, value: s }).getName(s.local().name));
      break;
    }
    case NodeKind.Expr: {
      const kind = self.value.kind();
      if (kind.kind === ExprKindTag.Fn) function_(kind.value, add);
      else if (kind.kind === ExprKindTag.Class) add(kind.value.symbol());
      break;
    }
    case NodeKind.Type: {
      const kind = self.value.kind();
      if (kind.kind === TypeKindTag.Fn) {
        function_(kind.value, add);
      } else if (kind.kind === TypeKindTag.Mapped) {
        const mapped = kind.value;
        add(mapped.param().symbol());
      }
      break;
    }
    case NodeKind.Stmt: {
      const kind = self.value.kind();
      switch (kind.kind) {
        case StmtKindTag.Var: {
          const declarations = kind.value;
          for (const d of declarations.each(VarDecl)) {
            d.pat().forEachBinding(pat => {
              add(pat.symbol());
            });
          }
          break;
        }
        case StmtKindTag.Try:
          if (kind.param !== null) {
            kind.param.pat().forEachBinding(pat => {
              add(pat.symbol());
            });
            break;
          }
          break;
        case StmtKindTag.Fn:
          function_(kind.value, add);
          break;
        case StmtKindTag.Class:
          add(kind.value.symbol());
          break;
        case StmtKindTag.Interface:
          add(SemanticSymbol.declaredBy(file, { kind: DeclKind.Interface, value: kind.value.id }));
          break;
        case StmtKindTag.TypeAlias:
          add(SemanticSymbol.declaredBy(file, { kind: DeclKind.Alias, value: kind.value.id }));
          break;
        case StmtKindTag.Enum:
          add(SemanticSymbol.declaredBy(file, { kind: DeclKind.Enum, value: kind.value.id }));
          break;
        case StmtKindTag.Module:
          add(SemanticSymbol.declaredBy(file, { kind: DeclKind.Module, value: kind.value.id }));
          break;
        case StmtKindTag.ImportEquals: {
          const it = kind.value;
          add(nodeScope(self).getName(it.getName().name));
          break;
        }
        case StmtKindTag.Import: {
          const it = kind.value;
          const scope = nodeScope(self);
          const iterator: Pinned<Iter<ImportSpec>> = it.named().iter();
          const ident = it.default();
          const all: Lasting<Ident[]> = ident !== null ? [ident] : [];
          const namespace = it.namespace();
          const idents: Lasting<Ident[]> = namespace !== null ? [namespace] : [];
          for (const local of all) add(scope.getName(local.name));
          for (const local of idents) add(scope.getName(local.name));
          for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
            const local = next.local();
            add(scope.getName(local.name));
          }
          break;
        }
      }
      break;
    }
  }
  // Keep each one once, at its first position: `var a, a`, `function f(a, a) {}`.
  const all = found.all();
  const first = pinned(new Vec<[u32, usize]>());
  first.reserve(all.length);
  for (let i = 0; i < all.length; i++) first.push([all[i].index, i]);
  sortSliceUnstable<u32, usize>(first.all());
  first.dedup((x, y) => x[0] === y[0]);
  if (first.length < found.length) {
    sortSliceUnstableByKey<[u32, usize], usize>(first.all(), it => it[1], usizeCmp);
    const all = first.all();
    const vec = pinned(new Vec<SemanticSymbol>());
    vec.reserve(all.length);
    for (const item of all) vec.push(found.room[item[1]]);
    found = vec;
  }
  return found.moved();
}

export class OfSemanticScope {
  static hashOne(self: Scope): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(semanticScope: Scope, other: Scope): boolean {
    "use inline";
    return semanticScope.eq2(other);
  }
}

// From src/lint/semantic/mod.rs:
// A rule ported from one that asks "what does this name resolve to" or "what is written to this
// variable" can use [`Variable`], which matches ESLint's `Variable` one to one. It undoes the
// first two differences above, and has the `arguments` from the third:
