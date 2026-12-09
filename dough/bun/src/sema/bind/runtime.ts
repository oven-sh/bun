"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { int, subarray, u64 } from "dough";
import { atomEq, partsHashOne, u32Hash } from "../../common/answers.ts";
import { type Intern, type SemaAtom, dirname, exports, filename, module, require } from "../atom.ts";
import { type MetadataReference, equalsMetadataReference } from "./decorator-metadata.ts";
import { type BoundInGrowable, type Decl, type ScopeId, type SymbolId, symbolIdSome } from "./index.ts";
import { hasSloppyLabeledFunction, isBlockFunctionDeclaration } from "./runtime/block-functions.ts";
import { FunctionPosition, statementPosition } from "./runtime/declaration-kinds.ts";
import { computeDeclarations } from "./runtime/declarations.ts";
import { computePrivateNames } from "./runtime/private-names.ts";
import { computeReferences } from "./runtime/references.ts";
import { computeStability } from "./runtime/stability.ts";
import { RuntimeTablesInGrowable } from "./runtime/storage.ts";
import type { PathInPlace } from "../fold/inputs.ts";
import {
  type BinOp,
  type ClassId,
  type EnumId,
  type ExprId,
  ExprKindTag,
  FLAGS_REST,
  type FnId,
  type ImportEqualsId,
  type MemberId,
  type ModuleId,
  PatKindTag,
  type StmtId,
  type UnOp,
  exprIdIsNone,
} from "../hir.ts";
import { fileInSkipTypeAssertions } from "../hir/expr-flags.ts";
import type { FileInInArena, NodeData } from "../node.ts";

export function equalsCodeUnit(codeUnit: CodeUnit, codeUnit2: CodeUnit): boolean {
  switch (codeUnit.kind) {
    case CodeUnitKind.File:
      return codeUnit2.kind === CodeUnitKind.File;
    case CodeUnitKind.Function:
      return codeUnit2.kind === CodeUnitKind.Function && codeUnit.value === codeUnit2.value;
    case CodeUnitKind.FieldInitializer:
      return codeUnit2.kind === CodeUnitKind.FieldInitializer && codeUnit.value === codeUnit2.value;
  }
}

export function equalsImplicitReferenceKind(
  implicitReferenceKind: ImplicitReferenceKind,
  implicitReferenceKind2: ImplicitReferenceKind,
): boolean {
  switch (implicitReferenceKind.kind) {
    case ImplicitReferenceKindTag.JsxFactory:
      return implicitReferenceKind2.kind === ImplicitReferenceKindTag.JsxFactory;
    case ImplicitReferenceKindTag.JsxFragment:
      return implicitReferenceKind2.kind === ImplicitReferenceKindTag.JsxFragment;
    case ImplicitReferenceKindTag.DefinedPath:
      return implicitReferenceKind2.kind === ImplicitReferenceKindTag.DefinedPath;
    case ImplicitReferenceKindTag.DecoratorMetadata:
      return (
        implicitReferenceKind2.kind === ImplicitReferenceKindTag.DecoratorMetadata &&
        equalsMetadataReference(implicitReferenceKind.value, implicitReferenceKind2.value)
      );
  }
}

export function equalsBinding(binding: Binding, binding2: Binding): boolean {
  switch (binding.kind) {
    case BindingTag.Symbol:
      return binding2.kind === BindingTag.Symbol && binding.value === binding2.value;
    case BindingTag.Arguments:
      return binding2.kind === BindingTag.Arguments && equalsCodeUnit(binding.value, binding2.value);
    case BindingTag.CommonJs:
      return binding2.kind === BindingTag.CommonJs && binding.value === binding2.value;
    case BindingTag.Free:
      return binding2.kind === BindingTag.Free;
  }
}

export function equalsStoreKind(storeKind: StoreKind, storeKind2: StoreKind): boolean {
  switch (storeKind.kind) {
    case StoreKindTag.Assign:
      return storeKind2.kind === StoreKindTag.Assign;
    case StoreKindTag.CompoundAssign:
      return storeKind2.kind === StoreKindTag.CompoundAssign && storeKind.value === storeKind2.value;
    case StoreKindTag.Update:
      return storeKind2.kind === StoreKindTag.Update && storeKind.value === storeKind2.value;
    case StoreKindTag.Destructure:
      return storeKind2.kind === StoreKindTag.Destructure;
    case StoreKindTag.ForIn:
      return storeKind2.kind === StoreKindTag.ForIn;
    case StoreKindTag.ForOf:
      return storeKind2.kind === StoreKindTag.ForOf;
  }
}

export type FunctionFlags = u16;

export type PrivateNameId = u32;

export class RuntimeBindOptions implements Value {
  constructor(
    readonly jsxFactoryRoot: SemaAtom | null,
    readonly jsxFragmentRoot: SemaAtom | null,
    readonly jsxPaths: [SemaAtom | null, SemaAtom | null],
    readonly emitsDecoratorMetadata: boolean,
    readonly hoistsTopLevelVariables: boolean,
    readonly objectPrototypeTakesNames: boolean,
  ) {}

  equals(runtimeBindOptions: RuntimeBindOptions): boolean {
    return (
      this.jsxFactoryRoot === runtimeBindOptions.jsxFactoryRoot &&
      this.jsxFragmentRoot === runtimeBindOptions.jsxFragmentRoot &&
      this.jsxPaths[0] === runtimeBindOptions.jsxPaths[0] &&
      this.jsxPaths[1] === runtimeBindOptions.jsxPaths[1] &&
      this.emitsDecoratorMetadata === runtimeBindOptions.emitsDecoratorMetadata &&
      this.hoistsTopLevelVariables === runtimeBindOptions.hoistsTopLevelVariables &&
      this.objectPrototypeTakesNames === runtimeBindOptions.objectPrototypeTakesNames
    );
  }

  static default(): RuntimeBindOptions {
    "use inline";
    return new RuntimeBindOptions(
      /* jsxFactoryRoot */ null,
      /* jsxFragmentRoot */ null,
      /* jsxPaths */ [null, null],
      /* emitsDecoratorMetadata */ false,
      /* hoistsTopLevelVariables */ false,
      /* objectPrototypeTakesNames */ false,
    );
  }
}

export const enum CommonJsVariable {
  Module,
  Exports,
  Require,
  Filename,
  Dirname,
}

export function commonJsVariableName(self: CommonJsVariable): SemaAtom {
  "use inline";
  switch (self) {
    case CommonJsVariable.Module:
      return module;
    case CommonJsVariable.Exports:
      return exports;
    case CommonJsVariable.Require:
      return require;
    case CommonJsVariable.Filename:
      return filename;
    default:
      return dirname;
  }
}

export const enum CodeUnitKind {
  File,
  Function,
  FieldInitializer,
}
export type CodeUnit =
  | { readonly kind: CodeUnitKind.File }
  | { readonly kind: CodeUnitKind.Function; readonly value: FnId }
  | { readonly kind: CodeUnitKind.FieldInitializer; readonly value: MemberId };

export const enum BindingTag {
  Symbol,
  Arguments,
  CommonJs,
  Free,
}
export type Binding =
  | { readonly kind: BindingTag.Symbol; readonly value: SymbolId }
  | { readonly kind: BindingTag.Arguments; readonly value: CodeUnit }
  | { readonly kind: BindingTag.CommonJs; readonly value: CommonJsVariable }
  | { readonly kind: BindingTag.Free };

export function bindingFromSymbol(symbol: SymbolId): Binding {
  "use inline";
  const symbolId = symbolIdSome(symbol);
  return symbolId !== null ? { kind: BindingTag.Symbol, value: symbolId } : { kind: BindingTag.Free };
}

export function bindingKindCmp(self: BindingKind, other: BindingKind): int {
  return orderOf(self, other);
}

export const enum BindingKind {
  NoBinding,
  Import,
  TypeScriptContainer,
  Var,
  Let,
  Const,
  SimpleCatchParameter,
  Class,
  ClassInnerName,
  Function,
  FunctionName,
  Parameter,
}

export function bindingKindIsImmutable(self: BindingKind): boolean {
  "use inline";
  if (self === BindingKind.Import || self === BindingKind.Const || self === BindingKind.ClassInnerName || self === BindingKind.FunctionName)
    return true;
  return false;
}

export const enum InitialState {
  Uninitialized,
  Undefined,
  Initialized,
}

export const enum BindingStability {
  NoBinding,
  Stable,
  Linked,
  Stored,
  NotInitializedOnce,
  VisibleToEval,
  MappedArgument,
  ContainerMember,
}

export const enum BindingInitializerKind {
  Class,
  Function,
  Namespace,
  Enum,
  Expression,
  PatternProperty,
  EntityName,
  Import,
  Opaque,
}
export type BindingInitializer =
  | { readonly kind: BindingInitializerKind.Class; readonly value: ClassId }
  | { readonly kind: BindingInitializerKind.Function; readonly value: FnId }
  | { readonly kind: BindingInitializerKind.Namespace; readonly value: ModuleId }
  | { readonly kind: BindingInitializerKind.Enum; readonly value: EnumId }
  | { readonly kind: BindingInitializerKind.Expression; readonly value: ExprId }
  | { readonly kind: BindingInitializerKind.PatternProperty; readonly source: ExprId; readonly path: Pinned<Vec<SemaAtom>> }
  | { readonly kind: BindingInitializerKind.EntityName; readonly value: ImportEqualsId }
  | { readonly kind: BindingInitializerKind.Import }
  | { readonly kind: BindingInitializerKind.Opaque };

export function bindingInitializerFunction(self: BindingInitializer, hir: Pinned<FileInInArena>): FnId | null {
  if (self.kind === BindingInitializerKind.Function) return self.value;
  if (self.kind === BindingInitializerKind.Expression) {
    const value = self.value;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
    if (kind.kind === ExprKindTag.Fn) return kind.value;
    return null;
  }
  return null;
}

export const enum ImplicitReferenceKindTag {
  JsxFactory,
  JsxFragment,
  DefinedPath,
  DecoratorMetadata,
}
export type ImplicitReferenceKind =
  | { readonly kind: ImplicitReferenceKindTag.JsxFactory }
  | { readonly kind: ImplicitReferenceKindTag.JsxFragment }
  | { readonly kind: ImplicitReferenceKindTag.DefinedPath }
  | { readonly kind: ImplicitReferenceKindTag.DecoratorMetadata; readonly value: MetadataReference };

export const enum StoreKindTag {
  Assign,
  CompoundAssign,
  Update,
  Destructure,
  ForIn,
  ForOf,
}
export type StoreKind =
  | { readonly kind: StoreKindTag.Assign }
  | { readonly kind: StoreKindTag.CompoundAssign; readonly value: BinOp }
  | { readonly kind: StoreKindTag.Update; readonly value: UnOp }
  | { readonly kind: StoreKindTag.Destructure }
  | { readonly kind: StoreKindTag.ForIn }
  | { readonly kind: StoreKindTag.ForOf };

export class SymbolStore implements Value {
  constructor(
    readonly symbol: SymbolId,
    readonly target: ExprId,
    readonly kind: StoreKind,
  ) {}
}

export class EarlyRedeclaration implements Value {
  constructor(
    readonly earlier: Decl,
    readonly later: Decl,
  ) {}
}

export class EvalScope implements Value {
  constructor(readonly scope: ScopeId) {}
}

export class AnnexBFunction implements Value {
  constructor(
    readonly function_: FnId,
    readonly blockSymbol: SymbolId,
    readonly varSymbol: SymbolId,
  ) {}
}

export class ParameterVarCopy implements Value {
  constructor(
    readonly function_: FnId,
    readonly parameter: SymbolId,
    readonly variable: SymbolId,
  ) {}
}

export class ImplicitReference implements Value {
  constructor(
    readonly node: NodeData,
    readonly kind: ImplicitReferenceKind,
    readonly name: SemaAtom,
    readonly binding: Binding,
  ) {}
}

export const enum PrivateMembersKind {
  Field,
  Method,
  Accessor,
  AutoAccessor,
}
export type PrivateMembers =
  | { readonly kind: PrivateMembersKind.Field; readonly value: MemberId }
  | { readonly kind: PrivateMembersKind.Method; readonly value: MemberId }
  | { readonly kind: PrivateMembersKind.Accessor; readonly getter: MemberId | null; readonly setter: MemberId | null }
  | { readonly kind: PrivateMembersKind.AutoAccessor; readonly value: MemberId };

export class PrivateName implements Value {
  constructor(
    readonly class_: ClassId,
    readonly firstMember: MemberId,
    readonly members: PrivateMembers,
  ) {}

  withMembers(value: PrivateMembers): PrivateName {
    "use inline";
    return new PrivateName(this.class_, this.firstMember, value);
  }
}

export class PrivateReference implements Value {
  constructor(
    readonly reference: ExprId,
    readonly name: SemaAtom,
    readonly class_: ClassId | null,
  ) {}
}

export class RuntimeInput implements Value {
  constructor(
    public hir: Pinned<FileInInArena>,
    readonly bound: BoundInGrowable,
    readonly idents: Lasting<[ExprId, ScopeId][]>,
    readonly options: RuntimeBindOptions,
    readonly atoms: Intern,
    readonly namesInPlace: Lasting<PathInPlace[]>,
  ) {}
}

export function compute(input: Pinned<RuntimeInput>, privateReferences: Pinned<Vec<PrivateReference>>): void {
  input.bound.runtime.tables = RuntimeTablesInGrowable.default();
  input.bound.runtime.tables.hoistsTopLevelVariables = input.options.hoistsTopLevelVariables;
  input.bound.runtime.tables.jsxPaths = input.options.jsxPaths;
  input.bound.runtime.tables.firstAppendedSymbol = input.bound.symbols.length;
  const scopes = pinned(computeDeclarations(input));
  computeReferences(input, scopes);
  input.bound.runtime.tables!.appendedSymbolEnd = input.bound.symbols.length;
  computePrivateNames(input, privateReferences);
  computeStability(input);
  const hasSloppyLabel = hasSloppyLabeledFunction(input.hir, input.bound, scopes.strictScopes.all());
  const runtime = input.bound.runtime.tables!;
  runtime.dependsOnSloppyMode ||= hasSloppyLabel;
  runtime.strictScopes.become(scopes.strictScopes.moved());
}

export function hasImplicitBlock(hir: Pinned<FileInInArena>, bound: BoundInGrowable, statement: StmtId, function_: FnId): boolean {
  "use inline";
  return isBlockFunctionDeclaration(hir, function_) && statementPosition(hir, bound, statement) === FunctionPosition.ImplicitBlock;
}

export function hasSimpleParameterList(hir: Pinned<FileInInArena>, function_: FnId): boolean {
  const range = hir.fns[function_].params.range();
  const parameters = subarray(hir.params, range[0], range[1]);
  return parameters.every(x => {
    return hir.pats[x.pat].kind.kind === PatKindTag.Ident && exprIdIsNone(x.default_) && (x.flags & FLAGS_REST) === 0;
  });
}

export function hasMappedArguments(hir: Pinned<FileInInArena>, unit: CodeUnit): boolean {
  "use inline";
  switch (unit.kind) {
    case CodeUnitKind.File:
      return !hir.isStrict;
    case CodeUnitKind.Function: {
      const function_ = unit.value;
      return !hir.fns[function_].isStrict && hasSimpleParameterList(hir, function_);
    }
    case CodeUnitKind.FieldInitializer:
      return false;
  }
}

export const FUNCTION_FLAGS_HANDS_ARGUMENTS_ON: FunctionFlags = 1 << 5;

export const FUNCTION_FLAGS_HAS_ARGUMENTS_VARIABLE: FunctionFlags = 1 << 3;

export const FUNCTION_FLAGS_HAS_DIRECT_EVAL: FunctionFlags = 1 << 2;

export const FUNCTION_FLAGS_HAS_PARAMETER_EXPRESSIONS: FunctionFlags = 1 << 0;

export const FUNCTION_FLAGS_HAS_REST_PATTERN_OR_DEFAULT: FunctionFlags = 1 << 4;

export const FUNCTION_FLAGS_MAY_READ_ABOVE_ARGUMENTS: FunctionFlags = 1 << 7;

/** A function expression whose body or parameters mention its own name. */
export const FUNCTION_FLAGS_MENTIONS_OWN_NAME: FunctionFlags = 1 << 8;

export const FUNCTION_FLAGS_READS_ELEMENTS_OF_ARGUMENTS: FunctionFlags = 1 << 6;

export const FUNCTION_FLAGS_USES_ARGUMENTS: FunctionFlags = 1 << 1;

export class OfPrivateNameId {
  static hashOne(self: PrivateNameId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}
