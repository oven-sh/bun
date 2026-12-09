"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { at4 } from "../../../../rust/lists.ts";
import { Ptr } from "../../../../rust/pointers.ts";
import { int, u64 } from "dough";
import { partsHashOne, u32Hash } from "../../../common/answers.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import type { SemaAtom } from "../../atom.ts";
import { type ClassId, type ExprId, type FnId, type MemberId, type ParamId, type TypeParamId, classIdCmp, fnIdCmp } from "../../hir.ts";
import { type FileId, fileIdCmp } from "../../program.ts";
import type { EnumValue, SigId, TypeId } from "../../types.ts";

export class ToGaveUpOfQueryStatistics extends Ptr<[u32, u32, u32, u32, u32]> {
  constructor(private readonly it: Pinned<QueryStatistics>) {
    super();
  }

  get(): [u32, u32, u32, u32, u32] {
    return this.it.gaveUp;
  }

  set(x: [u32, u32, u32, u32, u32]): void {
    this.it.gaveUp = x;
  }
}

export class ToMembersGaveUpOfQueryStatistics extends Ptr<[u32, u32, u32, u32, u32]> {
  constructor(private readonly it: Pinned<QueryStatistics>) {
    super();
  }

  get(): [u32, u32, u32, u32, u32] {
    return this.it.membersGaveUp;
  }

  set(x: [u32, u32, u32, u32, u32]): void {
    this.it.membersGaveUp = x;
  }
}

export function memberNameEq(self: MemberName, other: MemberName): boolean {
  return equalsMemberName(self, other);
}

function classDeclarationEq(self: ClassDeclaration, other: ClassDeclaration): boolean {
  return equalsClassDeclaration(self, other);
}

export function equalsMemberName(memberName: MemberName, memberName2: MemberName): boolean {
  switch (memberName.kind) {
    case MemberNameKind.String:
      return memberName2.kind === MemberNameKind.String && memberName.value === memberName2.value;
    case MemberNameKind.Symbol:
      return memberName2.kind === MemberNameKind.Symbol && memberName.value === memberName2.value;
    case MemberNameKind.Private:
      return memberName2.kind === MemberNameKind.Private && memberName.value === memberName2.value;
  }
}

export function equalsClassDeclaration(classDeclaration: ClassDeclaration, classDeclaration2: ClassDeclaration): boolean {
  switch (classDeclaration.kind) {
    case ClassDeclarationKind.Class:
      return classDeclaration2.kind === ClassDeclarationKind.Class && classDeclaration.value.equals(classDeclaration2.value);
    case ClassDeclarationKind.Function:
      return classDeclaration2.kind === ClassDeclarationKind.Function && classDeclaration.value.equals(classDeclaration2.value);
  }
}

export function equalsClassParent(classParent: ClassParent, classParent2: ClassParent): boolean {
  switch (classParent.kind) {
    case ClassParentKind.Declared:
      return classParent2.kind === ClassParentKind.Declared && equalsClassDeclaration(classParent.value, classParent2.value);
    case ClassParentKind.Library:
      return classParent2.kind === ClassParentKind.Library && equalsClassDeclaration(classParent.value, classParent2.value);
  }
}

export function objectMemberKindEq(self: ObjectMemberKind, other: ObjectMemberKind): boolean {
  return self === other;
}

export function gaveUpFmt(self: GaveUp, f: Formatter): true | null {
  "use inline";
  const x = "Unresolved ErrorType FlowAnalysisDisabled UnreachedNode OutOfStack";
  let x2: usize;
  switch (self) {
    case GaveUp.Unresolved:
      x2 = 0;
      break;
    case GaveUp.ErrorType:
      x2 = 11;
      break;
    case GaveUp.FlowAnalysisDisabled:
      x2 = 21;
      break;
    case GaveUp.UnreachedNode:
      x2 = 42;
      break;
    default:
      x2 = 56;
      break;
  }
  f.add(x.slice(x2).split(" ")[0]);
  return true;
}

export const enum GaveUp {
  Unresolved,
  ErrorType,
  FlowAnalysisDisabled,
  UnreachedNode,
  OutOfStack,
}

export function gaveUpIsFunctionOfKey(self: GaveUp): boolean {
  "use inline";
  if (self === GaveUp.Unresolved || self === GaveUp.FlowAnalysisDisabled || self === GaveUp.OutOfStack) return false;
  return true;
}

export const enum QueryLimit {
  ConstructorParentsFollowed,
  FunctionsGivenThis,
  TermsReadForProduct,
  DeclaredSignatureDepth,
}

export const QUERY_LIMIT_ALL: [QueryLimit, QueryLimit, QueryLimit, QueryLimit] = [
  QueryLimit.ConstructorParentsFollowed,
  QueryLimit.FunctionsGivenThis,
  QueryLimit.TermsReadForProduct,
  QueryLimit.DeclaredSignatureDepth,
];

export type QueryLimits = [u64, u64, u64, u64];

export function queryLimitsGet(self: QueryLimits, limit: QueryLimit): u64 {
  return at4(self, limit);
}

export class QueryStatistics implements Value {
  constructor(
    readonly limitHits: Inline<Lasting<u32[]>, 4>,
    public gaveUp: [u32, u32, u32, u32, u32],
    public membersGaveUp: [u32, u32, u32, u32, u32],
    readonly closedCycles: u32,
  ) {}

  copy(): QueryStatistics {
    return new QueryStatistics(this.limitHits.slice(), this.gaveUp, this.membersGaveUp, this.closedCycles);
  }

  static default(): QueryStatistics {
    "use inline";
    const pair: [u32, u32, u32, u32] = [0, 0, 0, 0];
    return new QueryStatistics(
      /* limitHits */ [pair[0], pair[1], pair[2], pair[3]],
      /* gaveUp */ [0, 0, 0, 0, 0],
      /* membersGaveUp */ [0, 0, 0, 0, 0],
      /* closedCycles */ 0,
    );
  }
}

export const enum WrittenTypeKind {
  Written,
  Unwritten,
  GaveUp,
}
export type WrittenType =
  | { readonly kind: WrittenTypeKind.Written; readonly value: TypeId }
  | { readonly kind: WrittenTypeKind.Unwritten }
  | { readonly kind: WrittenTypeKind.GaveUp; readonly value: GaveUp };

export function writtenTypeWritten(self: WrittenType): TypeId | null {
  "use inline";
  if (self.kind === WrittenTypeKind.Written) return self.value;
  return null;
}

export function writtenTypeFromResult(result: TypeId | ThrownGaveUp): WrittenType {
  "use inline";
  if (!(result instanceof ThrownGaveUp)) return { kind: WrittenTypeKind.Written, value: result };
  const reason = result.error;
  return { kind: WrittenTypeKind.GaveUp, value: reason };
}

export function writtenTypeAndThen(self: WrittenType, next: (a: TypeId) => TypeId | ThrownGaveUp): WrittenType {
  "use inline";
  if (self.kind === WrittenTypeKind.Written) return writtenTypeFromResult(next(self.value));
  return self;
}

export class PositionTypes implements Value {
  constructor(
    readonly written: WrittenType,
    readonly checked: TypeId | ThrownGaveUp,
  ) {}

  withChecked(value: TypeId | ThrownGaveUp): PositionTypes {
    "use inline";
    return new PositionTypes(this.written, value);
  }

  static unwritten(checked: TypeId | ThrownGaveUp): PositionTypes {
    return new PositionTypes({ kind: WrittenTypeKind.Unwritten }, checked);
  }
}

export class ClassRef implements Value {
  constructor(
    readonly file: FileId,
    readonly class_: ClassId,
  ) {}

  equals(classRef: ClassRef): boolean {
    return this.file === classRef.file && this.class_ === classRef.class_;
  }

  cmp(other: ClassRef): int {
    "use inline";
    const cmp = fileIdCmp(this.file, other.file);
    if (cmp === 0) return classIdCmp(this.class_, other.class_);
    return cmp;
  }

  hash(state: Pinned<FxHasher>): void {
    "use inline";
    u32Hash(this.file, state);
    u32Hash(this.class_, state);
  }
}

export function functionRefCmp(self: FunctionRef, other: FunctionRef): int {
  "use inline";
  const cmp = fileIdCmp(self.file, other.file);
  if (cmp === 0) return fnIdCmp(self.function_, other.function_);
  return cmp;
}

export class FunctionRef implements Value {
  constructor(
    readonly file: FileId,
    readonly function_: FnId,
  ) {}

  equals(functionRef: FunctionRef): boolean {
    return this.file === functionRef.file && this.function_ === functionRef.function_;
  }

  eq(other: FunctionRef): boolean {
    return this.equals(other);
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

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    u32Hash(this.file, state);
    u32Hash(this.function_, state);
  }
}

export class TypeParameterRef implements Value {
  constructor(
    readonly file: FileId,
    readonly parameter: TypeParamId,
  ) {}

  equals(typeParameterRef: TypeParameterRef): boolean {
    return this.file === typeParameterRef.file && this.parameter === typeParameterRef.parameter;
  }
}

export class TypeArgument implements Value {
  constructor(
    readonly parameter: TypeId,
    readonly argument: TypeId,
  ) {}
}

export class EnumConstant implements Value {
  constructor(
    readonly value: EnumValue,
    readonly readsOtherFileOrVariable: boolean,
    readonly restsOnInexactPower: boolean,
  ) {}

  valueKnownToBuild(): EnumValue | null {
    "use inline";
    const isKnown = !this.readsOtherFileOrVariable && !this.restsOnInexactPower;
    return isKnown ? this.value : null;
  }
}

export function memberNameHash_197(self: MemberName, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case MemberNameKind.String: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case MemberNameKind.Symbol: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case MemberNameKind.Private: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
  }
}

export const enum MemberNameKind {
  String,
  Symbol,
  Private,
}
export type MemberName =
  | { readonly kind: MemberNameKind.String; readonly value: SemaAtom }
  | { readonly kind: MemberNameKind.Symbol; readonly value: SemaAtom }
  | { readonly kind: MemberNameKind.Private; readonly value: SemaAtom };

export function objectMemberKindFmt(self: ObjectMemberKind, f: Formatter): true | null {
  "use inline";
  const x = "Field Method Getter Setter GetterAndSetter";
  let x2: usize;
  switch (self) {
    case ObjectMemberKind.Field:
      x2 = 0;
      break;
    case ObjectMemberKind.Method:
      x2 = 6;
      break;
    case ObjectMemberKind.Getter:
      x2 = 13;
      break;
    case ObjectMemberKind.Setter:
      x2 = 20;
      break;
    default:
      x2 = 27;
      break;
  }
  f.add(x.slice(x2).split(" ")[0]);
  return true;
}

export function objectMemberKindHash_221(self: ObjectMemberKind, state: Pinned<FxHasher>): void {
  state.writeU8(self);
}

export const enum ObjectMemberKind {
  Field,
  Method,
  Getter,
  Setter,
  GetterAndSetter,
}

export class ObjectMember implements Value {
  constructor(
    readonly name: MemberName,
    readonly kind: ObjectMemberKind,
    readonly types: PositionTypes,
    readonly isOptional: boolean,
    readonly isReadonly: boolean,
  ) {}
}

export class ListedMember implements Value {}

export function indexKeyFmt(self: IndexKey, f: Formatter): true | null {
  "use inline";
  let x: string;
  switch (self) {
    case IndexKey.String:
      x = "String";
      break;
    case IndexKey.Number:
      x = "Number";
      break;
    case IndexKey.Symbol:
      x = "Symbol";
      break;
    default:
      x = "Pattern";
      break;
  }
  f.add(x);
  return true;
}

export const enum IndexKey {
  String,
  Number,
  Symbol,
  Pattern,
}

export class IndexSignature implements Value {
  constructor(
    readonly key: IndexKey,
    readonly types: PositionTypes,
  ) {}
}

export const enum MemberLookupKind {
  Member,
  Index,
  Absent,
}
export type MemberLookup =
  | { readonly kind: MemberLookupKind.Member; readonly value: ObjectMember }
  | { readonly kind: MemberLookupKind.Index; readonly value: IndexSignature }
  | { readonly kind: MemberLookupKind.Absent };

export class CallTarget implements Value {
  constructor(
    readonly signature: SigId,
    readonly declaration: FunctionRef | null,
    readonly result: PositionTypes,
  ) {}
}

export class SignatureParameter implements Value {
  constructor(
    readonly types: PositionTypes,
    readonly isOptional: boolean,
    readonly isRest: boolean,
  ) {}
}

export class SignatureShape implements Value {
  constructor(
    readonly thisType: PositionTypes,
    readonly parameters: Lasting<SignatureParameter[]>,
    readonly result: PositionTypes,
    readonly hasTypeParameters: boolean,
  ) {}

  withResult(value: PositionTypes): SignatureShape {
    "use inline";
    return new SignatureShape(this.thisType, this.parameters, /* result */ value, this.hasTypeParameters);
  }
}

export function classDeclarationCmp(self: ClassDeclaration, other: ClassDeclaration): int {
  if (self.kind === ClassDeclarationKind.Class && other.kind === ClassDeclarationKind.Class) {
    const self0 = self.value;
    const arg10 = other.value;
    return self0.cmp(arg10);
  }
  if (self.kind === ClassDeclarationKind.Function && other.kind === ClassDeclarationKind.Function) {
    const self0 = self.value;
    const arg10 = other.value;
    return functionRefCmp(self0, arg10);
  }
  return orderOf(self.kind, other.kind);
}

export function classDeclarationHash_323(self: ClassDeclaration, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  if (self.kind === ClassDeclarationKind.Class) {
    self.value.hash(state);
    return;
  }
  self.value.hash2(state);
}

export const enum ClassDeclarationKind {
  Class,
  Function,
}
export type ClassDeclaration =
  | { readonly kind: ClassDeclarationKind.Class; readonly value: ClassRef }
  | { readonly kind: ClassDeclarationKind.Function; readonly value: FunctionRef };

export function classDeclarationFile(self: ClassDeclaration): FileId {
  "use inline";
  if (self.kind === ClassDeclarationKind.Class) return self.value.file;
  return self.value.file;
}

export const enum ClassParentKind {
  Declared,
  Library,
}
export type ClassParent =
  | { readonly kind: ClassParentKind.Declared; readonly value: ClassDeclaration }
  | { readonly kind: ClassParentKind.Library; readonly value: ClassDeclaration };

export const enum ClassMemberSourceKind {
  Member,
  ParameterProperty,
  ThisStore,
  PrototypeStore,
  StaticStore,
}
export type ClassMemberSource =
  | { readonly kind: ClassMemberSourceKind.Member; readonly value: MemberId }
  | { readonly kind: ClassMemberSourceKind.ParameterProperty; readonly value: ParamId }
  | { readonly kind: ClassMemberSourceKind.ThisStore; readonly value: ExprId }
  | { readonly kind: ClassMemberSourceKind.PrototypeStore; readonly value: ExprId }
  | { readonly kind: ClassMemberSourceKind.StaticStore; readonly value: ExprId };

export class ClassMember implements Value {
  constructor(
    readonly name: MemberName,
    readonly kind: ObjectMemberKind,
    readonly source: ClassMemberSource,
    readonly types: PositionTypes,
    readonly isStatic: boolean,
    readonly isOptional: boolean,
  ) {}

  withSource(value: ClassMemberSource): ClassMember {
    "use inline";
    return new ClassMember(this.name, this.kind, /* source */ value, this.types, this.isStatic, this.isOptional);
  }

  withIsOptional(value: boolean): ClassMember {
    "use inline";
    return new ClassMember(this.name, this.kind, this.source, this.types, this.isStatic, /* isOptional */ value);
  }
}

export class MemberForm implements Value {
  constructor(
    readonly isReadOnly: boolean,
    readonly isNotEnumerable: boolean,
    readonly isNotConfigurable: boolean,
  ) {}

  withIsReadOnly(value: boolean): MemberForm {
    "use inline";
    return new MemberForm(value, this.isNotEnumerable, this.isNotConfigurable);
  }

  withIsNotEnumerable(value: boolean): MemberForm {
    "use inline";
    return new MemberForm(this.isReadOnly, value, this.isNotConfigurable);
  }

  withIsNotConfigurable(value: boolean): MemberForm {
    "use inline";
    return new MemberForm(this.isReadOnly, this.isNotEnumerable, value);
  }

  equals(memberForm: MemberForm): boolean {
    return (
      this.isReadOnly === memberForm.isReadOnly &&
      this.isNotEnumerable === memberForm.isNotEnumerable &&
      this.isNotConfigurable === memberForm.isNotConfigurable
    );
  }

  static default(): MemberForm {
    return new MemberForm(false, false, false);
  }
}

export class ClassShape implements Value {
  constructor(
    readonly declaration: ClassDeclaration,
    readonly members: Lasting<ClassMember[]>,
    readonly namesStoredInPrototype: Lasting<MemberName[]>,
    readonly hasComputedInstanceName: boolean,
  ) {}
}

export class ThrownGaveUp implements Value {
  constructor(readonly error: GaveUp) {}
}

export class OfAnswersMemberName {
  static hashOne(self: MemberName): u64 {
    "use inline";
    return partsHashOne<MemberName>(self, memberNameHash_197);
  }

  static eq(self: MemberName, other: MemberName): boolean {
    "use inline";
    return memberNameEq(self, other);
  }
}

export class OfClassDeclaration {
  static hashOne(self: ClassDeclaration): u64 {
    "use inline";
    return partsHashOne<ClassDeclaration>(self, classDeclarationHash_323);
  }

  static eq(self: ClassDeclaration, other: ClassDeclaration): boolean {
    "use inline";
    return classDeclarationEq(self, other);
  }
}

export class OfFunctionRef {
  static hashOne(self: FunctionRef): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: FunctionRef, other: FunctionRef): boolean {
    "use inline";
    return self.eq(other);
  }
}
