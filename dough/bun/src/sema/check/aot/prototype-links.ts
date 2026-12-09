"use on demand";
"use among threads";
import { ThrownUsize, allFrom, anyFrom } from "../../../../rust/lists.ts";
import { type Aim, oneOf } from "../../../../rust/pointers.ts";
import { makeOnce } from "../../../../rust/threads.ts";
import { Vec, partitionPoint, pinned, searchBy, sortPart } from "../../../../rust/vec.ts";
import { bitOf, subarray, u64 } from "dough";
import { thisContainer } from "../../../ahead.ts";
import type { UnlinkedFiles } from "../../../aot/modules/unlinked-files.ts";
import { fnIdAndU32AndExprIdCmpOrd2, partsHashOne, u32AndFnIdCmpOrd2, u32Cmp, u32Hash } from "../../../common/answers.ts";
import { OfSymbolIdAndMaybeAtomAtom } from "../../../common/manuals.ts";
import { ownNext_2 } from "../../../common/traits.ts";
import { allocSliceCopy } from "../../../model/alloc/mimalloc-arena.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import {
  EntryKind,
  HashMap,
  IntoKeys,
  entryAndModify,
  hashMapHashMapFnIdPrototypeLinksFxBuildHasherDefault_Default,
} from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { type SemaAtom, __proto__, apply, call as atomCall, prototype } from "../../atom.ts";
import { type BoundInInArena, DeclKind, ParentKind, PatParentKind, type SymbolId } from "../../bind/index.ts";
import { BindingInitializerKind, BindingKind, BindingTag } from "../../bind/runtime.ts";
import {
  type ClassDeclaration,
  ClassDeclarationKind,
  type ClassParent,
  ClassParentKind,
  type ClassRef,
  FunctionRef,
  classDeclarationHash_323,
  equalsClassDeclaration,
} from "./answers.ts";
import { findPrototypeObjectHeldBy } from "./class-stores.ts";
import { isDeadExpression } from "./compiled-file.ts";
import {
  type FunctionAtPath,
  findFunctionAtPath,
  findOnlyCall,
  findOperandsOfCopyingCall,
  functionsAtPaths,
} from "./constructor-evidence.ts";
import type { LinkedFunctions } from "./constructor-function-parents.ts";
import type { Queries } from "./inferred-from-use.ts";
import { checkerBound, checkerHir, exprsByKind } from "../index.ts";
import { ThrownClassIdAndBool } from "../records.ts";
import {
  BinOp,
  type Branches,
  EMPTY_ID_LIST,
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_REST,
  FN_ID_NONE,
  type FnId,
  FnKind,
  OfExprId,
  type OfFnId,
  PatKindTag,
  type PropId,
  type Span,
  exprIdFrom,
  fileInBranches,
  fnIdCmp,
  propIdFrom,
} from "../../hir.ts";
import { type MemberKey, MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../hir/expr-flags.ts";
import { isProtoSetter } from "../../hir/runtime-syntax.ts";
import type { FileInInArena } from "../../node.ts";
import type { FileId } from "../../program.ts";
import { sharedSortByKey, sharedSortUnstableByKey } from "../../util.ts";
import { GuardedBy } from "../../../threading/guarded.ts";

export abstract class NamedValues {
  abstract findNamedValue(a: u32, b: u32): NamedValue | null;
  abstract findLibraryDeclaration(a: u32, b: u32): ClassDeclaration | null;
}

export function equalsLinkEnd(linkEnd: LinkEnd, linkEnd2: LinkEnd): boolean {
  switch (linkEnd.kind) {
    case LinkEndKind.Declaration:
      return linkEnd2.kind === LinkEndKind.Declaration && equalsClassDeclaration(linkEnd.value, linkEnd2.value);
    case LinkEndKind.LibraryDeclaration:
      return linkEnd2.kind === LinkEndKind.LibraryDeclaration && equalsClassDeclaration(linkEnd.value, linkEnd2.value);
    case LinkEndKind.Parameter:
      return linkEnd2.kind === LinkEndKind.Parameter && linkEnd.function_ === linkEnd2.function_ && linkEnd.index === linkEnd2.index;
    case LinkEndKind.Value:
      return linkEnd2.kind === LinkEndKind.Value;
  }
}

function linkEndEq(self: LinkEnd, other: LinkEnd): boolean {
  return equalsLinkEnd(self, other);
}

export const enum PrototypeOperationKind {
  SetPrototype,
  CreateObject,
  LinkClasses,
  CopyProperties,
  CallFunction,
  DefineProperty,
  DefineProperties,
  /** `__publicField(this, "name", value)`: defines a field that the object has and stores one that it lacks. */
  DefineField,
}
export type PrototypeOperation =
  | { readonly kind: PrototypeOperationKind.SetPrototype; readonly object: u32; readonly parent: u32 }
  | { readonly kind: PrototypeOperationKind.CreateObject; readonly parent: u32 }
  | { readonly kind: PrototypeOperationKind.LinkClasses; readonly child: u32; readonly parent: u32 }
  | { readonly kind: PrototypeOperationKind.CopyProperties; readonly target: u32 }
  | { readonly kind: PrototypeOperationKind.CallFunction; readonly receiver: u32 }
  | { readonly kind: PrototypeOperationKind.DefineProperty; readonly object: u32; readonly key: u32; readonly descriptor: u32 }
  | { readonly kind: PrototypeOperationKind.DefineProperties; readonly object: u32; readonly descriptors: u32 }
  | { readonly kind: PrototypeOperationKind.DefineField; readonly object: u32; readonly key: u32; readonly value: u32 };

export const enum NamedValueKind {
  Class,
  Function,
  PrototypeOperation,
}
export type NamedValue =
  | { readonly kind: NamedValueKind.Class; readonly value: ClassRef }
  | { readonly kind: NamedValueKind.Function; readonly value: FunctionRef }
  | { readonly kind: NamedValueKind.PrototypeOperation; readonly value: PrototypeOperation };

export function findLibraryDeclaration(self: UnlinkedFiles, given: FileId, given2: ExprId): ClassDeclaration | null {
  return null;
}

export function linkEndHash_78(self: LinkEnd, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case LinkEndKind.Declaration: {
      const self0 = self.value;
      classDeclarationHash_323(self0, state);
      return;
    }
    case LinkEndKind.LibraryDeclaration: {
      const self0 = self.value;
      classDeclarationHash_323(self0, state);
      return;
    }
    case LinkEndKind.Parameter: {
      const { function_: self0, index: self1 } = self;
      u32Hash(self0, state);
      state.writeU32(self1);
      return;
    }
    default:
      return;
  }
}

export const enum LinkEndKind {
  Declaration,
  LibraryDeclaration,
  Parameter,
  /** A parent that an expression names, which is no declaration in sight. */
  Value,
}
export type LinkEnd =
  | { readonly kind: LinkEndKind.Declaration; readonly value: ClassDeclaration }
  | { readonly kind: LinkEndKind.LibraryDeclaration; readonly value: ClassDeclaration }
  | { readonly kind: LinkEndKind.Parameter; readonly function_: FnId; readonly index: u32 }
  | { readonly kind: LinkEndKind.Value };

export function linkEndAsParent(self: LinkEnd): ClassParent | null {
  switch (self.kind) {
    case LinkEndKind.Declaration: {
      const declaration = self.value;
      return { kind: ClassParentKind.Declared, value: declaration };
    }
    case LinkEndKind.LibraryDeclaration: {
      const declaration = self.value;
      return { kind: ClassParentKind.Library, value: declaration };
    }
    case LinkEndKind.Parameter:
    case LinkEndKind.Value:
      return null;
  }
}

export class PrototypeLink implements Value {
  constructor(
    readonly child: LinkEnd,
    readonly parent: LinkEnd | null,
    /** The prototype object is a literal that names no parent: another statement may name one. */
    readonly isPlainLiteral: boolean,
  ) {}

  withParent(value: LinkEnd | null): PrototypeLink {
    "use inline";
    return new PrototypeLink(this.child, value, this.isPlainLiteral);
  }

  equals(prototypeLink: PrototypeLink): boolean {
    return (
      equalsLinkEnd(this.child, prototypeLink.child) &&
      (this.parent === null || prototypeLink.parent === null
        ? this.parent === null && prototypeLink.parent === null
        : equalsLinkEnd(this.parent, prototypeLink.parent)) &&
      this.isPlainLiteral === prototypeLink.isPlainLiteral
    );
  }

  eq(other: PrototypeLink): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    "use inline";
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    linkEndHash_78(this.child, state);
    const prototypeLinksLinkEnd = this.parent;
    state.writeIsize(bitOf(prototypeLinksLinkEnd !== null));
    if (prototypeLinksLinkEnd !== null) linkEndHash_78(prototypeLinksLinkEnd, state);
    state.writeU8(bitOf(this.isPlainLiteral));
  }
}

export class FunctionCall implements Value {
  constructor(
    readonly call: ExprId,
    readonly callee: FunctionRef,
  ) {}
}

export class PrototypeLinks implements Value {
  readonly linkedFunctionsAt: Inline<Lasting<(LinkedFunctions | null)[]>, 1>;

  get linkedFunctions(): LinkedFunctions | null {
    return this.linkedFunctionsAt[0];
  }

  set linkedFunctions(x: LinkedFunctions | null) {
    this.linkedFunctionsAt[0] = x;
  }

  readonly declarationsUsedLikeConstructorsAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get declarationsUsedLikeConstructors(): Lasting<SymbolId[]> | null {
    return this.declarationsUsedLikeConstructorsAt[0];
  }

  set declarationsUsedLikeConstructors(x: Lasting<SymbolId[]> | null) {
    this.declarationsUsedLikeConstructorsAt[0] = x;
  }

  readonly declarationsNamedByNewAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get declarationsNamedByNew(): Lasting<SymbolId[]> | null {
    return this.declarationsNamedByNewAt[0];
  }

  set declarationsNamedByNew(x: Lasting<SymbolId[]> | null) {
    this.declarationsNamedByNewAt[0] = x;
  }

  readonly methodsCalledOffNewObjectsAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get methodsCalledOffNewObjects(): Lasting<SemaAtom[]> | null {
    return this.methodsCalledOffNewObjectsAt[0];
  }

  set methodsCalledOffNewObjects(x: Lasting<SemaAtom[]> | null) {
    this.methodsCalledOffNewObjectsAt[0] = x;
  }

  readonly functionsNamedThroughVariablesAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get functionsNamedThroughVariables(): Lasting<FnId[]> | null {
    return this.functionsNamedThroughVariablesAt[0];
  }

  set functionsNamedThroughVariables(x: Lasting<FnId[]> | null) {
    this.functionsNamedThroughVariablesAt[0] = x;
  }

  readonly functionsConstructedAtPathsAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get functionsConstructedAtPaths(): Lasting<FnId[]> | null {
    return this.functionsConstructedAtPathsAt[0];
  }

  set functionsConstructedAtPaths(x: Lasting<FnId[]> | null) {
    this.functionsConstructedAtPathsAt[0] = x;
  }

  readonly initializersAtPathsAt: Inline<Lasting<(Lasting<[u32, u32][]> | null)[]>, 1>;

  get initializersAtPaths(): Lasting<[FnId, FnId][]> | null {
    return this.initializersAtPathsAt[0];
  }

  set initializersAtPaths(x: Lasting<[FnId, FnId][]> | null) {
    this.initializersAtPathsAt[0] = x;
  }

  readonly constructorSymbolsAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get constructorSymbols(): Lasting<SymbolId[]> | null {
    return this.constructorSymbolsAt[0];
  }

  set constructorSymbols(x: Lasting<SymbolId[]> | null) {
    this.constructorSymbolsAt[0] = x;
  }

  readonly constructorMemberNamesAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get constructorMemberNames(): Lasting<SemaAtom[]> | null {
    return this.constructorMemberNamesAt[0];
  }

  set constructorMemberNames(x: Lasting<SemaAtom[]> | null) {
    this.constructorMemberNamesAt[0] = x;
  }

  readonly parametersSeenToBeConstructorsAt: Inline<Lasting<(Lasting<[u32, u32][]> | null)[]>, 1>;

  get parametersSeenToBeConstructors(): Lasting<[FnId, u32][]> | null {
    return this.parametersSeenToBeConstructorsAt[0];
  }

  set parametersSeenToBeConstructors(x: Lasting<[FnId, u32][]> | null) {
    this.parametersSeenToBeConstructorsAt[0] = x;
  }

  readonly parametersUsedLikeConstructorsAt: Inline<Lasting<(Lasting<[u32, u32][]> | null)[]>, 1>;

  get parametersUsedLikeConstructors(): Lasting<[FnId, u32][]> | null {
    return this.parametersUsedLikeConstructorsAt[0];
  }

  set parametersUsedLikeConstructors(x: Lasting<[FnId, u32][]> | null) {
    this.parametersUsedLikeConstructorsAt[0] = x;
  }

  readonly functionsHandingThisOnAt: Inline<Lasting<(Lasting<u32[]> | null)[]>, 1>;

  get functionsHandingThisOn(): Lasting<FnId[]> | null {
    return this.functionsHandingThisOnAt[0];
  }

  set functionsHandingThisOn(x: Lasting<FnId[]> | null) {
    this.functionsHandingThisOnAt[0] = x;
  }

  constructor(
    readonly linksOfDeclarations: Lasting<PrototypeLink[]>,
    readonly linksOfParameters: Lasting<[FnId, PrototypeLink][]>,
    readonly calls: Lasting<FunctionCall[]>,
    readonly callsPassingParameters: Lasting<[FnId, FunctionCall][]>,
    readonly callsPassingThis: Lasting<[FnId, FunctionCall][]>,
    readonly copiedLiterals: Lasting<[FnId, ExprId][]>,
    readonly functionsSharingPrototypeObjects: Lasting<FnId[]>,
    linkedFunctions: LinkedFunctions | null,
    declarationsUsedLikeConstructors: Lasting<SymbolId[]> | null,
    declarationsNamedByNew: Lasting<SymbolId[]> | null,
    methodsCalledOffNewObjects: Lasting<SemaAtom[]> | null,
    functionsNamedThroughVariables: Lasting<FnId[]> | null,
    functionsConstructedAtPaths: Lasting<FnId[]> | null,
    initializersAtPaths: Lasting<[FnId, FnId][]> | null,
    constructorSymbols: Lasting<SymbolId[]> | null,
    constructorMemberNames: Lasting<SemaAtom[]> | null,
    parametersSeenToBeConstructors: Lasting<[FnId, u32][]> | null,
    parametersUsedLikeConstructors: Lasting<[FnId, u32][]> | null,
    functionsHandingThisOn: Lasting<FnId[]> | null,
    readonly linksOfParametersFollowed: Inline<
      Pinned<
        GuardedBy<Pinned<HashMap<FnId, Lasting<PrototypeLink[]>, typeof OfFnId>>, HashMap<FnId, Lasting<PrototypeLink[]>, typeof OfFnId>>
      >
    >,
  ) {
    this.linkedFunctionsAt = [linkedFunctions];
    this.declarationsUsedLikeConstructorsAt = [declarationsUsedLikeConstructors];
    this.declarationsNamedByNewAt = [declarationsNamedByNew];
    this.methodsCalledOffNewObjectsAt = [methodsCalledOffNewObjects];
    this.functionsNamedThroughVariablesAt = [functionsNamedThroughVariables];
    this.functionsConstructedAtPathsAt = [functionsConstructedAtPaths];
    this.initializersAtPathsAt = [initializersAtPaths];
    this.constructorSymbolsAt = [constructorSymbols];
    this.constructorMemberNamesAt = [constructorMemberNames];
    this.parametersSeenToBeConstructorsAt = [parametersSeenToBeConstructors];
    this.parametersUsedLikeConstructorsAt = [parametersUsedLikeConstructors];
    this.functionsHandingThisOnAt = [functionsHandingThisOn];
  }

  linksOfParametersOf(this: Pinned<PrototypeLinks>, function_: FnId): Lasting<[FnId, PrototypeLink][]> {
    return entriesOf(this.linksOfParameters, function_);
  }

  callsPassingParametersOf(this: Pinned<PrototypeLinks>, function_: FnId): Lasting<[FnId, FunctionCall][]> {
    return entriesOf(this.callsPassingParameters, function_);
  }

  linksOfParametersFollowedOf(this: Pinned<PrototypeLinks>, function_: FnId): Lasting<PrototypeLink[]> | null {
    const made = this.linksOfParametersFollowed.lock();
    try {
      return made.unsynchronizedValue.get(function_);
    } finally {
      made.drop();
    }
  }

  keepLinksOfParametersFollowed(this: Pinned<PrototypeLinks>, function_: FnId, links: Lasting<PrototypeLink[]>): void {
    using made = this.linksOfParametersFollowed.lock();
    made.unsynchronizedValue.findOrInsert(function_, links);
  }

  callsPassingThisOf(this: Pinned<PrototypeLinks>, function_: FnId): Lasting<[FnId, FunctionCall][]> {
    return entriesOf(this.callsPassingThis, function_);
  }

  sharesPrototypeObject(this: Pinned<PrototypeLinks>, function_: FnId): boolean {
    "use inline";
    return !(searchBy(this.functionsSharingPrototypeObjects, x => fnIdCmp(x, function_)) instanceof ThrownUsize);
  }

  copiedLiteralsOf(this: Pinned<PrototypeLinks>, function_: FnId): Lasting<[FnId, ExprId][]> {
    return entriesOf<ExprId>(this.copiedLiterals, function_);
  }
}

function entriesOf<T>(entries: Lasting<[FnId, T][]>, function_: FnId): Lasting<[FnId, T][]> {
  if (entries.length === 0) return entries;
  const start = partitionPoint(entries, 0, entries.length, entry => u32Cmp(entry[0], function_) < 0);
  const rest = subarray(entries, start);
  let count = 0;
  for (const item of rest) {
    if (item[0] !== function_) break;
    count++;
  }
  return subarray(rest, 0, count);
}

export class LinksOfFile implements Value {
  readonly linksAt: Inline<Lasting<(Pinned<PrototypeLinks> | null)[]>, 1>;

  get links(): Pinned<PrototypeLinks> | null {
    return this.linksAt[0];
  }

  set links(x: Pinned<PrototypeLinks> | null) {
    this.linksAt[0] = x;
  }

  readonly functionsAtPathsAt: Inline<Lasting<(Lasting<FunctionAtPath[]> | null)[]>, 1>;

  get functionsAtPaths(): Lasting<FunctionAtPath[]> | null {
    return this.functionsAtPathsAt[0];
  }

  set functionsAtPaths(x: Lasting<FunctionAtPath[]> | null) {
    this.functionsAtPathsAt[0] = x;
  }

  constructor(links: Pinned<PrototypeLinks> | null, functionsAtPaths: Lasting<FunctionAtPath[]> | null) {
    this.linksAt = [links];
    this.functionsAtPathsAt = [functionsAtPaths];
  }

  moved(): LinksOfFile {
    return new LinksOfFile(this.links, this.functionsAtPaths);
  }

  become(this: Pinned<LinksOfFile>, other: LinksOfFile): void {
    this.links = other.links;
    this.functionsAtPaths = other.functionsAtPaths;
  }

  static default(): Pinned<LinksOfFile> {
    return LinksOfFile.default2();
  }

  static default2(): LinksOfFile {
    return new LinksOfFile(null, null);
  }
}

export function listIn<T>(items: Lasting<T[]>): Lasting<T[]> {
  "use inline";
  if (items.length === 0) return [];
  return allocSliceCopy<T>(items);
}

class EndFinder implements Value {
  constructor(
    readonly file: FileId,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly namedValues: NamedValues,
    readonly paths: Lasting<FunctionAtPath[]>,
  ) {}

  findFunctionAtPath(expression: ExprId): FunctionRef | null {
    "use inline";
    const function_ = findFunctionAtPath(this.paths, this.hir, this.bound, expression);
    if (function_ === null) return null;
    return new FunctionRef(this.file, function_);
  }

  findParameter(reference: ExprId): LinkEnd | null {
    const binding = this.bound.binding(reference);
    if (binding.kind !== BindingTag.Symbol) return null;
    const symbol = binding.value;
    if (this.bound.bindingKind(symbol) !== BindingKind.Parameter || !this.bound.isStableBesideEvals(symbol)) return null;
    const decls = this.bound.symbol(symbol).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return null;
    const pattern = item.value;
    const item2 = this.bound.patParent[pattern];
    if (item2.kind !== PatParentKind.Param) return null;
    const parameter = item2.value;
    const isPlainName = this.hir.pats[pattern].kind.kind === PatKindTag.Ident && (this.hir.params[parameter].flags & FLAGS_REST) === 0;
    const function_ = this.bound.paramFn[parameter];
    if (!isPlainName || function_ === FN_ID_NONE) return null;
    const positionOf = this.hir.fns[function_].params.positionOf(parameter);
    if (positionOf === null) return null;
    const index = positionOf >>> 0;
    return { kind: LinkEndKind.Parameter, function_, index };
  }

  findReferencedParameter(expression: ExprId): LinkEnd | null {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    if (this.hir.exprs[expression2].kind.kind === ExprKindTag.Ident) return this.findParameter(expression2);
    return null;
  }

  findEnd(expression: ExprId): LinkEnd | null {
    const namedValue = this.namedValues.findNamedValue(this.file, expression);
    if (namedValue !== null && namedValue.kind === NamedValueKind.Class) {
      const class_ = namedValue.value;
      return { kind: LinkEndKind.Declaration, value: { kind: ClassDeclarationKind.Class, value: class_ } };
    }
    if (namedValue !== null && namedValue.kind === NamedValueKind.Function) {
      const function_ = namedValue.value;
      return { kind: LinkEndKind.Declaration, value: { kind: ClassDeclarationKind.Function, value: function_ } };
    }
    if (namedValue !== null && namedValue.kind === NamedValueKind.PrototypeOperation) return null;
    const declaration = this.namedValues.findLibraryDeclaration(this.file, expression);
    const declaration2: LinkEnd | null = declaration !== null ? { kind: LinkEndKind.LibraryDeclaration, value: declaration } : null;
    let declaration3: LinkEnd | null;
    if (declaration2 !== null) {
      declaration3 = declaration2;
    } else {
      const f = (): LinkEnd | null => {
        const function_ = this.findFunctionAtPath(expression);
        if (function_ === null) return null;
        return { kind: LinkEndKind.Declaration, value: { kind: ClassDeclarationKind.Function, value: function_ } };
      };
      declaration3 = f();
    }
    return declaration3 ?? this.findReferencedParameter(expression);
  }

  /** What every call of the file passes for a parameter, through parameters of the callers. */
  findOnlyEndPassed(calls: Lasting<FunctionCall[]>, parameter: LinkEnd): LinkEnd | null {
    let end = parameter;
    const followed = pinned(HashSet.default2<LinkEnd, typeof OfPrototypeLinksLinkEnd>(OfPrototypeLinksLinkEnd));
    for (;;) {
      const linkEnd = end;
      if (linkEnd.kind !== LinkEndKind.Parameter) break;
      const { function_, index } = linkEnd;
      if (!followed.insert(end)) return null;
      const call = findOnlyCall(this.hir, this.bound, function_);
      if (call !== null) {
        const range = this.hir.calls[call].args.range();
        const all = this.hir.ids;
        const [from, to] = range;
        const count = Math.min(to - from, index + 1);
        if (anyFrom(0, count, i => this.isSpread(exprIdFrom(all[from + i])))) return null;
        if (index >= count) return null;
        const linkEnd = this.findEnd(exprIdFrom(all[from + index]));
        if (linkEnd === null) return null;
        end = linkEnd;
        continue;
      }
      const callee: FunctionRef = new FunctionRef(this.file, function_);
      let passed: LinkEnd | null = null;
      for (const call of calls) {
        if (!call.callee.equals(callee)) continue;
        const argument = this.findEndAt(call.call, index);
        if (argument === null) return null;
        if (passed !== null && !equalsLinkEnd(passed, argument)) return null;
        passed = argument;
      }
      if (passed === null) return null;
      end = passed;
    }
    return end;
  }

  /** A variable of the program, or a path of names that begins at one. */
  isPathOfNames(expression: ExprId): boolean {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    const kind = this.hir.exprs[expression2].kind;
    if (kind.kind === ExprKindTag.Ident) {
      if (this.bound.binding(expression2).kind === BindingTag.Symbol) return true;
      return false;
    }
    if (kind.kind === ExprKindTag.Dot) return this.isPathOfNames(kind.obj);
    return false;
  }

  /** `expression` is a constructor that a name, or a path of names, holds. */
  findValue(expression: ExprId): LinkEnd | null {
    return this.isPathOfNames(expression) ? { kind: LinkEndKind.Value } : null;
  }

  /** `Base.prototype`, `lib.Base.prototype` */
  findOwnerThatIsValue(expression: ExprId): LinkEnd | null {
    const key = fileInMemberKey(this.hir, fileInSkipTypeAssertions(this.hir, expression));
    if (key === null) return null;
    if (key[1].kind === MemberKeyKind.Name) {
      const owner = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (name === prototype) return this.findValue(owner);
    }
    return null;
  }

  /** `Object.create(Base.prototype)`, `new Base()` */
  findValueAboveCreatedObject(created: ExprId): LinkEnd | null {
    const created2 = fileInSkipTypeAssertions(this.hir, created);
    const kind = this.hir.exprs[created2].kind;
    if (kind.kind === ExprKindTag.New) {
      const site = kind.value;
      return this.findValue(this.hir.calls[site].callee);
    }
    const callee = this.findCallee(created2);
    if (callee === null) return null;
    if (!(callee.kind === NamedValueKind.PrototypeOperation && callee.value.kind === PrototypeOperationKind.CreateObject)) return null;
    const argument = this.findArgument(created2, callee.value.parent);
    if (argument === null) return null;
    return this.findOwnerThatIsValue(argument);
  }

  findOwnerOfPrototypeObject(expression: ExprId): LinkEnd | null {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    const kind = this.hir.exprs[expression2].kind;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.And) {
      const left = kind.left;
      const owner = this.findOwnerOfPrototypeObject(kind.right);
      if (owner === null) return null;
      const end = this.findEnd(left);
      return end !== null && equalsLinkEnd(end, owner) ? owner : null;
    }
    const key = fileInMemberKey(this.hir, expression2);
    if (key === null) return null;
    if (key[1].kind === MemberKeyKind.Name) {
      const owner = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (name === prototype) return this.findEnd(owner);
    }
    return null;
  }

  isSpread(argument: ExprId): boolean {
    "use inline";
    if (this.hir.exprs[argument].kind.kind === ExprKindTag.Spread) return true;
    return false;
  }

  /** True if an argument ahead of any spread one may be an end of a link, a parameter or `this`, by its form. */
  hasLinkableArgument(call: ExprId): boolean {
    const kind = this.hir.exprs[call].kind;
    const arguments_ = kind.kind === ExprKindTag.Call ? this.hir.calls[kind.value].args : EMPTY_ID_LIST;
    const range = arguments_.range();
    const all = this.hir.ids;
    const [from, to] = range;
    let found: boolean = false;
    for (let i = from; i < to; i++) {
      const item = exprIdFrom(all[i]);
      if (this.isSpread(item)) break;
      if (this.isLinkable(item)) {
        found = true;
        break;
      }
    }
    return found;
  }

  isLinkable(argument: ExprId): boolean {
    const kind = this.hir.exprs[fileInSkipTypeAssertions(this.hir, argument)].kind;
    let holds: boolean;
    switch (kind.kind) {
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Template:
      case ExprKindTag.Regex:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Null:
      case ExprKindTag.Object:
      case ExprKindTag.Array:
        holds = true;
        break;
      default:
        holds = false;
    }
    return !holds;
  }

  findArgument(call: ExprId, index: u32): ExprId | null {
    const kind = this.hir.exprs[call].kind;
    const arguments_ = kind.kind === ExprKindTag.Call ? this.hir.calls[kind.value].args : EMPTY_ID_LIST;
    const range = arguments_.range();
    const all = this.hir.ids;
    const [from, to] = range;
    const count = Math.min(to - from, index + 1);
    if (anyFrom(0, count, i => this.isSpread(exprIdFrom(all[from + i])))) return null;
    return index < count ? exprIdFrom(all[from + index]) : null;
  }

  findEndAt(call: ExprId, index: u32): LinkEnd | null {
    "use inline";
    const argument = this.findArgument(call, index);
    if (argument === null) return null;
    return this.findEnd(argument);
  }

  findOwnerOfPrototypeObjectAt(call: ExprId, index: u32): LinkEnd | null {
    "use inline";
    const argument = this.findArgument(call, index);
    if (argument === null) return null;
    return this.findOwnerOfPrototypeObject(argument);
  }

  findPositionOfArgument(call: ExprId, argument: ExprId): u32 | null {
    const kind = this.hir.exprs[call].kind;
    const arguments_ = kind.kind === ExprKindTag.Call ? this.hir.calls[kind.value].args : EMPTY_ID_LIST;
    const range = arguments_.range();
    const all = this.hir.ids;
    const [from, to] = range;
    let found: boolean = false;
    for (let i = from; i < to; i++) {
      const item = exprIdFrom(all[i]);
      if (item === argument) break;
      if (this.isSpread(item)) {
        found = true;
        break;
      }
    }
    if (found || this.isSpread(argument)) return null;
    let count = 0;
    for (let i = from; i < to; i++) {
      if (exprIdFrom(all[i]) === argument) break;
      count++;
    }
    const kind2 = this.hir.exprs[call].kind;
    const arguments2 = kind2.kind === ExprKindTag.Call ? this.hir.calls[kind2.value].args : EMPTY_ID_LIST;
    const [from2, to2]: [usize, usize] = arguments2.range();
    return count < to2 - from2 ? count >>> 0 : null;
  }

  findCallee(call: ExprId): NamedValue | null {
    "use inline";
    const kind = this.hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    return this.namedValues.findNamedValue(this.file, this.hir.calls[site].callee);
  }

  findCalledMember(call: ExprId): [ExprId, MemberKey] | null {
    const kind = this.hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    return fileInMemberKey(this.hir, fileInSkipTypeAssertions(this.hir, this.hir.calls[site].callee));
  }

  isLiteralWithoutParent(value: ExprId): boolean {
    const kind = this.hir.exprs[fileInSkipTypeAssertions(this.hir, value)].kind;
    if (kind.kind !== ExprKindTag.Object) return false;
    const properties = kind.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    return allFrom(from, end, i => !isProtoSetter(this.hir.props[propIdFrom(i)]));
  }

  findParentInLiteral(properties: Span<PropId>): LinkEnd | null {
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    let parent: u32 | null = null;
    for (let i = from; i < end; i++) {
      const item = propIdFrom(i);
      if (isProtoSetter(this.hir.props[item])) {
        parent = item;
        break;
      }
    }
    if (parent === null) return null;
    return this.findOwnerOfPrototypeObject(this.hir.props[parent].value);
  }

  findArmForDeclaration(test: ExprId, arms: Branches): ExprId | null {
    const kind = this.hir.exprs[test].kind;
    if (kind.kind !== ExprKindTag.Binary) return null;
    const { op, left, right } = kind;
    let arm: ExprId;
    if (op === BinOp.EqEq || op === BinOp.EqEqEq) arm = arms.no;
    else if (op === BinOp.NotEq || op === BinOp.NotEqEq) arm = arms.yes;
    else return null;
    const kind2 = this.hir.exprs[left].kind;
    const kind3 = this.hir.exprs[right].kind;
    const x = kind2.kind === ExprKindTag.Null;
    const x2 = kind3.kind === ExprKindTag.Null;
    let compared: ExprId;
    if (!x && x2) compared = left;
    else if (x && !x2) compared = right;
    else return null;
    return this.findEnd(compared) !== null ? arm : null;
  }

  findInitializerOfVariable(reference: ExprId): ExprId | null {
    const binding = this.bound.binding(reference);
    if (binding.kind !== BindingTag.Symbol) return null;
    const symbol = binding.value;
    if (this.bound.bindingKind(symbol) === BindingKind.Parameter || !this.bound.isStableBesideEvals(symbol)) return null;
    const bindingInitializer = this.bound.bindingInitializer(this.hir, symbol);
    if (bindingInitializer.kind === BindingInitializerKind.Expression) return bindingInitializer.value;
    return null;
  }

  findParentOfCreatedObject(created: ExprId): LinkEnd | null {
    let value: ExprId = created;
    const followed = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
    for (;;) {
      value = fileInSkipTypeAssertions(this.hir, value);
      const kind = this.hir.exprs[value].kind;
      let exprId: ExprId;
      matched: {
        switch (kind.kind) {
          case ExprKindTag.Ident: {
            const initializer = this.findInitializerOfVariable(value);
            if (initializer === null) return null;
            const isName = this.hir.exprs[fileInSkipTypeAssertions(this.hir, initializer)].kind.kind === ExprKindTag.Ident;
            if (isName || !followed.insert(initializer)) return null;
            exprId = initializer;
            break matched;
          }
          case ExprKindTag.New: {
            const site = kind.value;
            return this.findEnd(this.hir.calls[site].callee);
          }
          case ExprKindTag.Object: {
            const properties = kind.value;
            return this.findParentInLiteral(properties);
          }
          case ExprKindTag.Binary:
            if (kind.op === BinOp.Comma) {
              exprId = kind.right;
              break matched;
            }
            break;
          case ExprKindTag.Cond: {
            const { test, branches } = kind;
            const armForDeclaration = this.findArmForDeclaration(test, fileInBranches(this.hir, branches));
            if (armForDeclaration === null) return null;
            exprId = armForDeclaration;
            break matched;
          }
        }
        const callee = this.findCallee(value);
        if (callee === null) {
          const operandsOfCopyingCall = findOperandsOfCopyingCall(this.hir, value);
          if (operandsOfCopyingCall === null) return null;
          const construction = operandsOfCopyingCall[0];
          return this.findEnd(this.hir.calls[construction].callee);
        }
        if (
          callee !== null &&
          callee.kind === NamedValueKind.PrototypeOperation &&
          (callee.value.kind === PrototypeOperationKind.CreateObject || callee.value.kind === PrototypeOperationKind.SetPrototype)
        ) {
          const parent = callee.value.parent;
          return this.findOwnerOfPrototypeObjectAt(value, parent);
        }
        if (
          callee !== null &&
          callee.kind === NamedValueKind.PrototypeOperation &&
          callee.value.kind === PrototypeOperationKind.CopyProperties
        ) {
          const target = callee.value.target;
          const argument = this.findArgument(value, target);
          if (argument === null) return null;
          exprId = argument;
        } else {
          return null;
        }
      }
      value = exprId;
    }
  }

  findEndsOfArguments(call: FunctionCall): EndsOfArguments {
    const kind = this.hir.exprs[call.call].kind;
    const arguments_ = kind.kind === ExprKindTag.Call ? this.hir.calls[kind.value].args : EMPTY_ID_LIST;
    const range = arguments_.range();
    const all = this.hir.ids;
    const [from, to] = range;
    const callee = call.callee.function_;
    const vec = pinned(new Vec<LinkEnd | null>());
    for (let i = from; i < to; i++) {
      const argument = exprIdFrom(all[i]);
      if (this.isSpread(argument)) break;
      vec.push(this.findEnd(argument) ?? this.findValue(argument));
    }
    return new EndsOfArguments(callee, vec.moved());
  }
}

export class EndsOfArguments implements Value {
  constructor(
    readonly callee: FnId,
    readonly ends: Inline<Pinned<Vec<LinkEnd | null>>>,
  ) {}

  applyTo(this: Pinned<EndsOfArguments>, link: PrototypeLink): PrototypeLink | null {
    const end = link.child;
    let child: LinkEnd | null;
    switch (end.kind) {
      case LinkEndKind.Declaration:
      case LinkEndKind.LibraryDeclaration:
      case LinkEndKind.Value:
        child = end;
        break;
      case LinkEndKind.Parameter: {
        const { function_, index } = end;
        if (function_ === this.callee) {
          child = index < this.ends.length ? this.ends.room[index] : null;
          break;
        }
        child = null;
        break;
      }
    }
    if (child === null) return null;
    const linkEnd = link.parent;
    let parent: LinkEnd | null;
    if (linkEnd !== null) {
      let linkEnd2: LinkEnd | null;
      switch (linkEnd.kind) {
        case LinkEndKind.Declaration:
        case LinkEndKind.LibraryDeclaration:
        case LinkEndKind.Value:
          linkEnd2 = linkEnd;
          break;
        case LinkEndKind.Parameter: {
          const { function_, index } = linkEnd;
          if (function_ === this.callee) {
            linkEnd2 = index < this.ends.length ? this.ends.room[index] : null;
            break;
          }
          linkEnd2 = null;
          break;
        }
      }
      parent = linkEnd2;
    } else {
      parent = null;
    }
    return new PrototypeLink(child, parent, link.isPlainLiteral);
  }
}

class CallPassingThis implements Value {
  constructor(
    readonly this_: ExprId,
    readonly call: FunctionCall,
  ) {}
}

class LinkCollector implements Value {
  constructor(
    readonly ends: EndFinder,
    readonly ownersOfSharedPrototypeObjects: Inline<Pinned<HashMap<LinkEnd, LinkEnd | null, typeof OfPrototypeLinksLinkEnd>>>,
    readonly links: Inline<Pinned<Vec<PrototypeLink>>>,
    readonly knownLinks: Inline<Pinned<HashSet<PrototypeLink, typeof OfPrototypeLink>>>,
    readonly firstLinks: Inline<Pinned<HashMap<LinkEnd, u32, typeof OfPrototypeLinksLinkEnd>>>,
    readonly plainLiterals: Inline<Pinned<Vec<[LinkEnd, u32]>>>,
    readonly calls: Inline<Pinned<Vec<FunctionCall>>>,
    readonly callsPassingParameters: Inline<Pinned<Vec<[FnId, FunctionCall]>>>,
    readonly callsPassingThis: Inline<Pinned<Vec<CallPassingThis>>>,
    readonly variablesGivenReceivers: Inline<Pinned<Vec<[SymbolId, ExprId]>>>,
    readonly namesGivenReceivers: Inline<Pinned<Vec<[SemaAtom, ExprId]>>>,
    readonly copiedLiterals: Inline<Pinned<Vec<[FnId, ExprId]>>>,
    /** `findCallee` of the calls of each stable binding, or of a member of it. */
    readonly calleesByName: Inline<Pinned<HashMap<[SymbolId, SemaAtom | null], NamedValue | null, typeof OfSymbolIdAndMaybeAtomAtom>>>,
  ) {}

  static new(ends: EndFinder): LinkCollector {
    "use inline";
    return new LinkCollector(
      ends,
      /* ownersOfSharedPrototypeObjects */ HashMap.default2(OfPrototypeLinksLinkEnd),
      /* links */ new Vec<PrototypeLink>(),
      /* knownLinks */ HashSet.default2(OfPrototypeLink),
      /* firstLinks */ HashMap.default2(OfPrototypeLinksLinkEnd),
      /* plainLiterals */ new Vec<[LinkEnd, u32]>(),
      /* calls */ new Vec<FunctionCall>(),
      /* callsPassingParameters */ new Vec<[u32, FunctionCall]>(),
      /* callsPassingThis */ new Vec<CallPassingThis>(),
      /* variablesGivenReceivers */ new Vec<[u32, u32]>(),
      /* namesGivenReceivers */ new Vec<[u32, u32]>(),
      /* copiedLiterals */ new Vec<[u32, u32]>(),
      /* calleesByName */ HashMap.default2(OfSymbolIdAndMaybeAtomAtom),
    );
  }

  findCallee(this: Pinned<LinkCollector>, call: ExprId): NamedValue | null {
    const ends = this.ends;
    const kind = ends.hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    const callee = ends.hir.calls[site].callee;
    const endsKind = ends.hir.exprs[callee].kind;
    let root: u32;
    let member: u32 | null;
    if (endsKind.kind === ExprKindTag.Dot) {
      const { obj, name } = endsKind;
      root = obj;
      member = name;
    } else {
      root = callee;
      member = null;
    }
    if (ends.hir.exprs[root].kind.kind === ExprKindTag.Ident) {
      const binding = ends.bound.binding(root);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        if (ends.bound.isStableBinding(symbol)) {
          return this.calleesByName.getOrInsertWith([symbol, member], () => ends.findCallee(call));
        }
      }
    }
    return ends.findCallee(call);
  }

  addLink(this: Pinned<LinkCollector>, at: ExprId, child: LinkEnd | null, parent: LinkEnd | null): void {
    if (child === null) return;
    const position = this.ends.hir.exprs[at].pos;
    const x = this.firstLinks.findOrInsert(child, position);
    this.firstLinks.rows.values.room[x] = Math.min(position, this.firstLinks.rows.values.room[x]);
    this.add(child, parent, false);
  }

  addPlainLiteral(this: Pinned<LinkCollector>, at: ExprId, child: LinkEnd | null): void {
    "use inline";
    if (child === null) return;
    this.plainLiterals.push([child, this.ends.hir.exprs[at].pos]);
    this.add(child, null, true);
  }

  add(this: Pinned<LinkCollector>, child: LinkEnd, parent: LinkEnd | null, isPlainLiteral: boolean): void {
    const link = new PrototypeLink(child, parent, isPlainLiteral);
    if (this.knownLinks.insert(link)) this.links.push(link);
  }

  addLinksThatLiteralsReplace(this: Pinned<LinkCollector>): void {
    const all = this.plainLiterals.taken().all();
    for (const [child, position] of all) {
      const equalsPrototypeLinksLinkEnd2 = this.firstLinks.lookUp(child);
      if (equalsPrototypeLinksLinkEnd2 !== undefined && equalsPrototypeLinksLinkEnd2 < position) this.add(child, null, false);
    }
  }

  addCopiedLiterals(this: Pinned<LinkCollector>, owner: LinkEnd | null, call: ExprId, target: u32): void {
    const ends = this.ends;
    if (!(owner !== null && owner.kind === LinkEndKind.Declaration && owner.value.kind === ClassDeclarationKind.Function)) return;
    const owner2 = owner.value.value;
    if (owner2.file !== ends.file) return;
    const kind = ends.hir.exprs[call].kind;
    const arguments_ = kind.kind === ExprKindTag.Call ? ends.hir.calls[kind.value].args : EMPTY_ID_LIST;
    const range = arguments_.range();
    const all = ends.hir.ids;
    const [from, to] = range;
    const from2 = from + (target + 1);
    for (let i = from2; i < to; i++) {
      const source = exprIdFrom(all[i]);
      const source2 = fileInSkipTypeAssertions(ends.hir, source);
      if (ends.hir.exprs[source2].kind.kind === ExprKindTag.Object) this.copiedLiterals.push([owner2.function_, source2]);
    }
  }

  visitCallPassingReceiver(this: Pinned<LinkCollector>, call: ExprId, receiver: u32): void {
    const ends = this.ends;
    const endsReceiver = ends.findArgument(call, receiver);
    if (endsReceiver === null) return;
    const this_ = fileInSkipTypeAssertions(ends.hir, endsReceiver);
    if (ends.hir.exprs[this_].kind.kind !== ExprKindTag.This) return;
    const calledMember = ends.findCalledMember(call);
    if (calledMember === null) return;
    const function_ = calledMember[0];
    const namedValue = ends.namedValues.findNamedValue(ends.file, function_);
    if (namedValue !== null && namedValue.kind === NamedValueKind.Function) {
      const callee = namedValue.value;
      const call2 = new FunctionCall(call, callee);
      this.callsPassingThis.push(new CallPassingThis(this_, call2));
      return;
    }
    const key = fileInMemberKey(ends.hir, function_);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const name = getValueOfMemberKey(key[1]);
      this.namesGivenReceivers.push([name, this_]);
      return;
    }
    if (ends.hir.exprs[function_].kind.kind === ExprKindTag.Ident) {
      const binding = ends.bound.binding(function_);
      if (binding.kind === BindingTag.Symbol) {
        const variable = binding.value;
        const bindingInitializer = ends.bound.bindingInitializer(ends.hir, variable);
        if (bindingInitializer.kind === BindingInitializerKind.Expression) {
          const initializer = bindingInitializer.value;
          this.addNameGivenReceiver(initializer, this_);
        }
        this.variablesGivenReceivers.push([variable, this_]);
      }
    }
  }

  addNameGivenReceiver(this: Pinned<LinkCollector>, read: ExprId, this_: ExprId): void {
    "use inline";
    const key = fileInMemberKey(this.ends.hir, read);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const name = getValueOfMemberKey(key[1]);
      this.namesGivenReceivers.push([name, this_]);
    }
  }

  visitStoreToVariable(this: Pinned<LinkCollector>, target: ExprId, value: ExprId): void {
    const ends = this.ends;
    if (ends.hir.exprs[target].kind.kind !== ExprKindTag.Ident) return;
    const binding = ends.bound.binding(target);
    if (binding.kind !== BindingTag.Symbol) return;
    const variable = binding.value;
    const end = this.variablesGivenReceivers.length;
    for (let index = 0; index < end; index++) {
      const [given, this_] = this.variablesGivenReceivers.room[index];
      if (given === variable) this.addNameGivenReceiver(value, this_);
    }
  }

  /** Calls by a name on an object other than `this` say nothing of the receiver. */
  dropNamesCalledOnObjects(this: Pinned<LinkCollector>, calls: Lasting<ExprId[]>): void {
    for (const call of calls) {
      if (this.namesGivenReceivers.length === 0) return;
      const calledMember = this.ends.findCalledMember(call);
      if (!(calledMember !== null && calledMember[1].kind === MemberKeyKind.Name)) continue;
      const object = calledMember[0];
      const called = getValueOfMemberKey(calledMember[1]);
      if (this.ends.hir.exprs[object].kind.kind !== ExprKindTag.This) {
        this.namesGivenReceivers.retain(([name]) => {
          return name !== called;
        });
      }
    }
  }

  visitFunctionCall(this: Pinned<LinkCollector>, call: FunctionCall): void {
    const ends = this.ends;
    this.calls.push(call);
    const firstOfCall = this.callsPassingParameters.length;
    const kind = ends.hir.exprs[call.call].kind;
    const arguments_ = kind.kind === ExprKindTag.Call ? ends.hir.calls[kind.value].args : EMPTY_ID_LIST;
    const range = arguments_.range();
    const all = ends.hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const argument = exprIdFrom(all[i]);
      if (ends.isSpread(argument)) break;
      const referencedParameter = ends.findReferencedParameter(argument);
      if (!(referencedParameter !== null && referencedParameter.kind === LinkEndKind.Parameter)) continue;
      const function_ = referencedParameter.function_;
      const ofCall = subarray(this.callsPassingParameters.room, firstOfCall, this.callsPassingParameters.length);
      if (ofCall.every(x => x[0] !== function_)) this.callsPassingParameters.push([function_, call]);
    }
  }

  visitOperation(this: Pinned<LinkCollector>, call: ExprId, operation: PrototypeOperation): void {
    const ends = this.ends;
    switch (operation.kind) {
      case PrototypeOperationKind.SetPrototype: {
        const { object, parent } = operation;
        const child = ends.findOwnerOfPrototypeObjectAt(call, object);
        const above = ends.findOwnerOfPrototypeObjectAt(call, parent);
        let above2: LinkEnd | null;
        if (above !== null) {
          above2 = above;
        } else {
          const f = (): LinkEnd | null => {
            const argument = ends.findArgument(call, parent);
            if (argument === null) return null;
            return ends.findOwnerThatIsValue(argument);
          };
          above2 = f();
        }
        this.addLink(call, child, above2);
        return;
      }
      case PrototypeOperationKind.LinkClasses: {
        const { child, parent } = operation;
        const endsChild = ends.findEndAt(call, child);
        const above = ends.findEndAt(call, parent);
        let above2: LinkEnd | null;
        if (above !== null) {
          above2 = above;
        } else {
          const f = (): LinkEnd | null => {
            const argument = ends.findArgument(call, parent);
            if (argument === null) return null;
            return ends.findValue(argument);
          };
          above2 = f();
        }
        this.addLink(call, endsChild, above2);
        return;
      }
      case PrototypeOperationKind.CopyProperties: {
        const target = operation.target;
        const owner = ends.findOwnerOfPrototypeObjectAt(call, target);
        this.addCopiedLiterals(owner, call, target);
        return;
      }
      case PrototypeOperationKind.CallFunction:
        this.visitCallPassingReceiver(call, operation.receiver);
        return;
      case PrototypeOperationKind.CreateObject:
      case PrototypeOperationKind.DefineProperties:
      case PrototypeOperationKind.DefineProperty:
      case PrototypeOperationKind.DefineField:
        return;
    }
  }

  findCalleeAtPath(this: Pinned<LinkCollector>, call: ExprId, object: ExprId): FunctionRef | null {
    const kind = this.ends.hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    return this.ends.findFunctionAtPath(this.ends.hir.calls[site].callee);
  }

  visitCall(this: Pinned<LinkCollector>, call: ExprId): void {
    if (!this.ends.hasLinkableArgument(call)) return;
    const callee = this.findCallee(call);
    if (callee !== null && callee.kind === NamedValueKind.PrototypeOperation) {
      const operation = callee.value;
      this.visitOperation(call, operation);
      return;
    }
    if (callee !== null && callee.kind === NamedValueKind.Function) {
      const callee2 = callee.value;
      this.visitFunctionCall(new FunctionCall(call, callee2));
      return;
    }
    if (callee !== null && callee.kind === NamedValueKind.Class) return;
    const calledMember = this.ends.findCalledMember(call);
    if (calledMember !== null && calledMember[1].kind === MemberKeyKind.Name) {
      const name = getValueOfMemberKey(calledMember[1]);
      if (name === atomCall || name === apply) {
        this.visitCallPassingReceiver(call, 0);
        return;
      }
    }
    if (calledMember !== null && calledMember[1].kind === MemberKeyKind.Name) {
      const member = calledMember[0];
      const callee = this.findCalleeAtPath(call, member);
      if (callee !== null) this.visitFunctionCall(new FunctionCall(call, callee));
    }
  }

  visitStoreOfSharedPrototypeObject(this: Pinned<LinkCollector>, target: ExprId, value: ExprId): void {
    const ends = this.ends;
    const value2 = fileInSkipTypeAssertions(ends.hir, value);
    // `var proto = Constructor.prototype; factory.prototype = proto;`
    const prototypeObjectHeldBy = findPrototypeObjectHeldBy(ends.hir, ends.bound, value2) ?? value2;
    const key = fileInMemberKey(ends.hir, prototypeObjectHeldBy);
    if (key === null || key[1].kind !== MemberKeyKind.Name || getValueOfMemberKey(key[1]) !== prototype) return;
    const sharer = ends.findOwnerOfPrototypeObject(target);
    if (sharer !== null) {
      const owner = ends.findOwnerOfPrototypeObject(prototypeObjectHeldBy);
      const known = this.ownersOfSharedPrototypeObjects.entry(sharer);
      const entry = entryAndModify<LinkEnd, LinkEnd | null>(known, known2 => {
        known2.value = null;
      });
      let linkEnd: Aim<LinkEnd | null>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        const at = it.at;
        linkEnd = oneOf(it.rows.values.room, at);
      } else {
        const it = entry.value;
        const at = it.rows.add(it.hash, it.key, owner);
        linkEnd = oneOf(it.rows.values.room, at);
      }
    }
  }

  findParentOfCreatedObject(this: Pinned<LinkCollector>, value: ExprId): LinkEnd | null {
    const parent = this.ends.findParentOfCreatedObject(value);
    if (parent === null) return null;
    const owner = this.ownersOfSharedPrototypeObjects.lookUp(parent);
    if (owner !== undefined) {
      return owner;
    }
    return parent;
  }

  visitStore(this: Pinned<LinkCollector>, target: ExprId, value: ExprId): void {
    const ends = this.ends;
    const key = fileInMemberKey(ends.hir, target);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (name === prototype) {
      const child = ends.findEnd(object);
      if (ends.isLiteralWithoutParent(value)) {
        this.addPlainLiteral(target, child);
      } else {
        const parent = this.findParentOfCreatedObject(value) ?? ends.findValueAboveCreatedObject(value);
        this.addLink(target, child, parent);
      }
      const copy_ = fileInSkipTypeAssertions(ends.hir, value);
      const callee = ends.findCallee(copy_);
      if (callee !== null && callee.kind === NamedValueKind.PrototypeOperation) {
        const operation = callee.value;
        if (operation.kind === PrototypeOperationKind.CopyProperties) {
          this.addCopiedLiterals(child, copy_, operation.target);
          return;
        }
      }
      return;
    }
    if (name === __proto__) {
      const child = ends.findOwnerOfPrototypeObject(object);
      this.addLink(target, child, ends.findOwnerOfPrototypeObject(value));
    }
  }
}

export function prototypeLinks(self: Pinned<Queries>, file: FileId): Pinned<PrototypeLinks> {
  const linksoffile = self.c.p.aotLinksOf(file);
  makeOnce(linksoffile.linksAt, 0, () => pinned(computePrototypeLinks(self, file)));
  return linksoffile.linksAt[0]!;
}

export function endFinder(self: Pinned<Queries>, file: FileId): EndFinder {
  const paths = functionsAtPaths(self, file);
  return new EndFinder(file, checkerHir(self.c, file), checkerBound(self.c, file), self.inputs.namedValues, paths);
}

function findFunctionOfThis(self: Pinned<Queries>, file: FileId, this_: ExprId): FnId | null {
  const container = thisContainer(self.c, file, this_);
  if (container === null) return null;
  const function_ = container instanceof ThrownClassIdAndBool ? null : container;
  if (function_ === null) return null;
  const kind = checkerHir(self.c, file).fns[function_].kind;
  if (kind === FnKind.Decl || kind === FnKind.Expr) return function_;
  return null;
}

function computePrototypeLinks(self: Pinned<Queries>, file: FileId): PrototypeLinks {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  // The search for ends goes through the same index.
  const expressions = exprsByKind(self.c, file);
  const collector = pinned(LinkCollector.new(endFinder(self, file)));
  if (bound.runtime.isComputed()) {
    for (const call of expressions.of(ExprTag.Call)) {
      if (bound.parentOfExpr(call).kind !== ParentKind.None && !isDeadExpression(self.c, file, call)) collector.visitCall(call);
    }
    const all = expressions.of(ExprTag.Assign);
    for (const item of all) {
      const kind = hir.exprs[item].kind;
      const exprId: [ExprId, ExprId] | null =
        kind.kind === ExprKindTag.Assign &&
        kind.op === 255 &&
        bound.parentOfExpr(item).kind !== ParentKind.None &&
        !isDeadExpression(self.c, file, item)
          ? [kind.target, kind.value]
          : null;
      if (exprId === null) continue;
      const target = exprId[0];
      collector.visitStoreOfSharedPrototypeObject(target, exprId[1]);
    }
    for (const item of all) {
      const kind = hir.exprs[item].kind;
      const exprId: [ExprId, ExprId] | null =
        kind.kind === ExprKindTag.Assign &&
        kind.op === 255 &&
        bound.parentOfExpr(item).kind !== ParentKind.None &&
        !isDeadExpression(self.c, file, item)
          ? [kind.target, kind.value]
          : null;
      if (exprId === null) continue;
      const [target, value] = exprId;
      collector.visitStore(target, value);
      collector.visitStoreToVariable(target, value);
    }
    collector.addLinksThatLiteralsReplace();
    collector.dropNamesCalledOnObjects(expressions.of(ExprTag.Call));
  }
  const ownersOfSharedPrototypeObjects = pinned(collector.ownersOfSharedPrototypeObjects.moved());
  const links = pinned(collector.links.moved());
  const calls = pinned(collector.calls.moved());
  const callsPassingParameters = pinned(collector.callsPassingParameters.moved());
  const callsPassingThis = pinned(collector.callsPassingThis.moved());
  const namesGivenReceivers = pinned(collector.namesGivenReceivers.moved());
  const copiedLiterals = pinned(collector.copiedLiterals.moved());
  const all = callsPassingThis.all();
  const receiversPassed = pinned(new Vec<[u32, u32]>());
  for (const item of all) {
    if (item.call.callee.file !== file) continue;
    const f = (passing: CallPassingThis): [FnId, FnId] | null => {
      const passingFunction = passing.call.callee.function_;
      const f2 = (this_: ExprId): FnId | null => {
        const container = thisContainer(self.c, file, this_);
        if (container === null) return null;
        const result = container;
        if (result instanceof ThrownClassIdAndBool) return null;
        return result;
      };
      const fnId = f2(passing.this_);
      if (fnId === null) return null;
      return [passingFunction, fnId];
    };
    const fnId = f(item);
    if (fnId === null) continue;
    receiversPassed.push(fnId);
  }
  sortPart(receiversPassed.room, 0, receiversPassed.length, (x, y) => fnIdCmp(x[0], y[0]) || fnIdCmp(x[1], y[1]));
  receiversPassed.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  const namesGivenReceiversAll = namesGivenReceivers.all();
  const receiversPassedByName = pinned(new Vec<[u32, u32]>());
  for (const item of namesGivenReceiversAll) {
    const f = ([name, this_]: [SemaAtom, ExprId]): [SemaAtom, FnId] | null => {
      const f2 = (this2: ExprId): FnId | null => {
        const container = thisContainer(self.c, file, this2);
        if (container === null) return null;
        const result = container;
        if (result instanceof ThrownClassIdAndBool) return null;
        return result;
      };
      const fnId = f2(this_);
      if (fnId === null) return null;
      return [name, fnId];
    };
    const atom = f(item);
    if (atom === null) continue;
    receiversPassedByName.push(atom);
  }
  sharedSortUnstableByKey<[SemaAtom, FnId], [u32, FnId]>(receiversPassedByName.all(), entry => [entry[0], entry[1]], u32AndFnIdCmpOrd2);
  receiversPassedByName.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  const linksOfDeclarations = pinned(new Vec<PrototypeLink>());
  const linksOfParameters = pinned(new Vec<[u32, PrototypeLink]>());
  for (const link of links.all()) {
    const child = link.child;
    switch (child.kind) {
      case LinkEndKind.Declaration:
        linksOfDeclarations.push(link);
        break;
      case LinkEndKind.LibraryDeclaration:
      case LinkEndKind.Value:
        break;
      case LinkEndKind.Parameter:
        linksOfParameters.push([child.function_, link]);
        break;
    }
  }
  const callPassingThiss = callsPassingThis.all();
  const callsPassingThis2 = pinned(new Vec<[u32, FunctionCall]>());
  for (const item of callPassingThiss) {
    const f = (passing: CallPassingThis): [FnId, FunctionCall] | null => {
      const caller = findFunctionOfThis(self, file, passing.this_);
      if (caller === null) return null;
      return [caller, passing.call];
    };
    const fnId = f(item);
    if (fnId === null) continue;
    callsPassingThis2.push(fnId);
  }
  const sharers = pinned(new IntoKeys<LinkEnd, LinkEnd | null>(ownersOfSharedPrototypeObjects.intoIter()));
  const functionsSharingPrototypeObjects = pinned(new Vec<u32>());
  for (let sharer = sharers.next(ownNext_2); sharer !== null; sharer = sharers.next(ownNext_2)) {
    const fnId =
      sharer.kind === LinkEndKind.Declaration && sharer.value.kind === ClassDeclarationKind.Function && sharer.value.value.file === file
        ? sharer.value.value.function_
        : null;
    if (fnId === null) continue;
    functionsSharingPrototypeObjects.push(fnId);
  }
  sortPart(functionsSharingPrototypeObjects.room, 0, functionsSharingPrototypeObjects.length, (x, y) => fnIdCmp(x, y));
  sharedSortByKey<[FnId, PrototypeLink], FnId>(linksOfParameters.all(), entry => entry[0], u32Cmp);
  sharedSortByKey<[FnId, FunctionCall], FnId>(callsPassingParameters.all(), entry => entry[0], u32Cmp);
  sharedSortByKey<[FnId, FunctionCall], [FnId, u32, ExprId]>(
    callsPassingThis2.all(),
    given => {
      const [caller, call] = given;
      return [caller, hir.exprs[call.call].pos, call.call];
    },
    fnIdAndU32AndExprIdCmpOrd2,
  );
  sharedSortByKey<[FnId, ExprId], [FnId, u32, ExprId]>(
    copiedLiterals.all(),
    given => {
      const [function_, literal] = given;
      return [function_, hir.exprs[literal].pos, literal];
    },
    fnIdAndU32AndExprIdCmpOrd2,
  );
  return new PrototypeLinks(
    listIn(linksOfDeclarations.all()),
    listIn(linksOfParameters.all()),
    listIn(calls.all()),
    listIn(callsPassingParameters.all()),
    listIn(callsPassingThis2.all()),
    listIn(copiedLiterals.all()),
    listIn(functionsSharingPrototypeObjects.all()),
    /* linkedFunctions */ null,
    /* declarationsUsedLikeConstructors */ null,
    /* declarationsNamedByNew */ null,
    /* methodsCalledOffNewObjects */ null,
    /* functionsNamedThroughVariables */ null,
    /* functionsConstructedAtPaths */ null,
    /* initializersAtPaths */ null,
    /* constructorSymbols */ null,
    /* constructorMemberNames */ null,
    /* parametersSeenToBeConstructors */ null,
    /* parametersUsedLikeConstructors */ null,
    /* functionsHandingThisOn */ null,
    /* linksOfParametersFollowed */ GuardedBy.default<
      Pinned<HashMap<FnId, Lasting<PrototypeLink[]>, typeof OfFnId>>,
      HashMap<FnId, Lasting<PrototypeLink[]>, typeof OfFnId>
    >(hashMapHashMapFnIdPrototypeLinksFxBuildHasherDefault_Default).moved(),
  );
}

export class OfPrototypeLinksLinkEnd {
  static hashOne(self: LinkEnd): u64 {
    "use inline";
    return partsHashOne<LinkEnd>(self, linkEndHash_78);
  }

  static eq(self: LinkEnd, other: LinkEnd): boolean {
    "use inline";
    return linkEndEq(self, other);
  }
}

class OfPrototypeLink {
  static hashOne(self: PrototypeLink): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: PrototypeLink, other: PrototypeLink): boolean {
    "use inline";
    return self.eq(other);
  }
}
