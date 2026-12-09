"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { bitOf, subarray } from "dough";
import { query, query_VecU8Fn } from "../../ahead.ts";
import { u32Hash } from "../../common/answers.ts";
import type { File } from "../runner.ts";
import type { TsNode } from "./node.ts";
import { IndexInfo, SignatureList } from "./signature.ts";
import { SymbolList, TsSymbol } from "./symbol.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import {
  ELEMENT_FLAGS_VARIABLE,
  IndexKind,
  type LiteralValue,
  LiteralValueKind,
  type ObjectFlags,
  Relation,
  SignatureKind,
  StructureKind,
  type SymbolRef,
  TYPE_FLAGS_BIG_INT_LITERAL,
  TYPE_FLAGS_INTERSECTION,
  TYPE_FLAGS_NUMBER_LITERAL,
  TYPE_FLAGS_STRING_LITERAL,
  TYPE_FLAGS_STRING_OR_NUMBER_LITERAL,
  TYPE_FLAGS_UNION,
  TYPE_FLAGS_UNION_OR_INTERSECTION,
  TYPE_FORMAT_FLAGS_DEFAULT,
  type TupleInfo,
  type TypeFlags,
  type TypeFormatFlags,
  TypeOp,
  TypeTest,
} from "../../sema/check/services/vocabulary.ts";
import type { MappedModifier } from "../../sema/hir.ts";
import { TYPE_ID_NUMBER, TYPE_ID_STRING, type TypeId } from "../../sema/types.ts";

/**
 * `ts.Type`
 *
 * Types are interned, so two are `==` exactly when TypeScript has one object for both.
 */
export class Type implements Value {
  constructor(
    readonly file: File,
    readonly id: TypeId,
  ) {}

  eq(other: Type): boolean {
    return this.eq2(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  index(): u32 {
    return this.id;
  }

  eq2(other: Type): boolean {
    return this.id === other.id;
  }

  hash2(state: Pinned<FxHasher>): void {
    u32Hash(this.id, state);
  }

  /** `checker.getApparentType(type)`: `String` for `string`, the constraint for a type parameter. */
  getApparentType(): Type {
    return this.op(TypeOp.Apparent) ?? this;
  }

  /** `checker.getBaseTypeOfLiteralType(type)` */
  getBaseTypeOfLiteralType(): Type {
    return this.op(TypeOp.BaseTypeOfLiteral) ?? this;
  }

  /** `checker.getNonNullableType(type)`, `type.getNonNullableType()` */
  getNonNullableType(): Type {
    return this.op(TypeOp.NonNullable) ?? this;
  }

  /** `checker.getWidenedType(type)` */
  getWidenedType(): Type {
    return this.op(TypeOp.Widened) ?? this;
  }

  /** `checker.getAwaitedType(type)` */
  getAwaitedType(): Type | null {
    return this.op(TypeOp.Awaited);
  }

  /** `checker.getBaseConstraintOfType(type)`. `null` if it isn't a type variable or has no constraint. */
  getBaseConstraintOfType(): Type | null {
    return this.op(TypeOp.BaseConstraint);
  }

  /** `type.getConstraint()`, which is `checker.getBaseConstraintOfType(type)`. */
  getConstraint(): Type | null {
    return this.op(TypeOp.BaseConstraint);
  }

  /** `getModifiersTypeFromMappedType(type)`, `type.modifiersType`: the `T` in `{ [P in keyof T]: .. }`. */
  getModifiersTypeFromMappedType(): Type | null {
    return this.op(TypeOp.ModifiersTypeOfMapped);
  }

  /** `InterfaceType.thisType` */
  thisType(): Type | null {
    return this.op(TypeOp.ThisType);
  }

  /** `checker.isArrayLikeType(type)` */
  isArrayLikeType(): boolean {
    "use inline";
    return query<boolean>(this.file, q => q.typeTest(TypeTest.ArrayLike, this.id));
  }

  /** `checker.isArrayType(type)`: `T[]` or `readonly T[]`. */
  isArrayType(): boolean {
    "use inline";
    return query<boolean>(this.file, q => q.typeTest(TypeTest.Array, this.id));
  }

  /** `tsutils.isIntrinsicErrorType(type)`: the type of anything that has an error. It has `TypeFlags.ANY`. */
  isError(): boolean {
    "use inline";
    return query<boolean>(this.file, q => q.typeTest(TypeTest.Error, this.id));
  }

  /** `isNonDeferredTypeReference(type)` */
  isNonDeferredTypeReference(): boolean {
    "use inline";
    return query<boolean>(this.file, q => q.typeTest(TypeTest.NonDeferredTypeReference, this.id));
  }

  /** `checker.isTupleType(type)` */
  isTupleType(): boolean {
    "use inline";
    return query<boolean>(this.file, q => q.typeTest(TypeTest.Tuple, this.id));
  }

  /**
   * True if the checker gave up on it because of a cycle or a limit. It has `TypeFlags.ANY`. TypeScript has
   * no such type, so there's nothing to report for it.
   */
  isUnresolved(): boolean {
    "use inline";
    return query<boolean>(this.file, q => q.typeTest(TypeTest.Unresolved, this.id));
  }

  /** `type.isIntersection()` */
  isIntersection(): boolean {
    "use inline";
    return (this.flags() & TYPE_FLAGS_INTERSECTION) !== 0;
  }

  /** `type.isNumberLiteral()` */
  isNumberLiteral(): boolean {
    "use inline";
    return (this.flags() & TYPE_FLAGS_NUMBER_LITERAL) !== 0;
  }

  /** `type.isStringLiteral()` */
  isStringLiteral(): boolean {
    "use inline";
    return (this.flags() & TYPE_FLAGS_STRING_LITERAL) !== 0;
  }

  /** `type.isUnion()`. `boolean` and an enum with several members are unions. */
  isUnion(): boolean {
    "use inline";
    return (this.flags() & TYPE_FLAGS_UNION) !== 0;
  }

  /** `type.isUnionOrIntersection()` */
  isUnionOrIntersection(): boolean {
    "use inline";
    return (this.flags() & TYPE_FLAGS_UNION_OR_INTERSECTION) !== 0;
  }

  static new(file: File, id: TypeId): Type {
    return new Type(file, id);
  }

  list(ids: Lasting<TypeId[]>): TypeList {
    return TypeList.new(this.file, ids);
  }

  op(op: TypeOp): Type | null {
    "use inline";
    const id: TypeId | null = query(this.file, q => q.typeOp(op, this.id));
    if (id === null) return null;
    return Type.new(this.file, id);
  }

  /**
   * `type.flags`, `type.getFlags()`. These are the type's own flags: a union has `UNION`, not its constituents'
   * flags. For those, use `utils::getTypeFlags`.
   */
  flags(): TypeFlags {
    "use inline";
    return query<TypeFlags>(this.file, q => q.typeFlags(this.id));
  }

  /** `utils::getTypeFlags` */
  flagsOfConstituents(): TypeFlags {
    "use inline";
    return query<TypeFlags>(this.file, q => q.flagsOfConstituents(this.id));
  }

  /** `tsutils.isTypeFlagSet(type, flags)`, on the type's own flags. */
  hasFlags(flags: TypeFlags): boolean {
    "use inline";
    return (this.flags() & flags) !== 0;
  }

  /** `type.objectFlags`. Empty for anything but an object type. */
  objectFlags(): ObjectFlags {
    "use inline";
    return query<ObjectFlags>(this.file, q => q.objectFlags(this.id));
  }

  /** `type.symbol`, `type.getSymbol()` */
  symbol(): TsSymbol | null {
    "use inline";
    const id: SymbolRef | null = query(this.file, q => q.symbolOfType(this.id));
    if (id === null) return null;
    return TsSymbol.new(this.file, id);
  }

  /** `type.getSymbol()` */
  getSymbol(): TsSymbol | null {
    "use inline";
    return this.symbol();
  }

  /** `type.aliasSymbol`: the type alias it was written as. */
  aliasSymbol(): TsSymbol | null {
    "use inline";
    const id: SymbolRef | null = query(this.file, q => q.aliasSymbol(this.id));
    if (id === null) return null;
    return TsSymbol.new(this.file, id);
  }

  /** `type.aliasTypeArguments`. Empty where TypeScript has `undefined`. */
  aliasTypeArguments(): TypeList {
    "use inline";
    return this.list(query(this.file, q => q.aliasTypeArguments(this.id)));
  }

  /**
   * `type.types` of a union or an intersection. Empty for any other type.
   *
   * See `tsutils::unionConstituents`, which yields the type itself if it
   * isn't a union.
   */
  types(): TypeList {
    "use inline";
    return this.list(query(this.file, q => q.constituents(this.id)));
  }

  /** `type.value` of a string, number or bigint literal type, including an enum member's. */
  value(): LiteralValue | null {
    "use inline";
    return query<LiteralValue | null>(this.file, q => q.literalValue(this.id));
  }

  /** `type.value` of a string literal type. */
  stringValue(): Bytes | null {
    const literalValue = this.value();
    if (literalValue === null) return null;
    if (literalValue.kind === LiteralValueKind.String) return literalValue.value;
    return null;
  }

  /** `type.value` of a number literal type. */
  numberValue(): number | null {
    const literalValue = this.value();
    if (literalValue === null) return null;
    if (literalValue.kind === LiteralValueKind.Number) return literalValue.value;
    return null;
  }

  /** `type.intrinsicName`: `"any"`, `"error"`, `"unknown"`, `"string"`, `"true"`, `"false"`, .. */
  intrinsicName(): string | null {
    "use inline";
    return query<string | null>(this.file, q => q.intrinsicName(this.id));
  }

  /**
   * `reference.target`: the generic class or interface it instantiates. A type without type arguments is its own
   * target. So is a tuple type here: see `Type.tupleTarget`.
   */
  target(): Type | null {
    return this.op(TypeOp.Target);
  }

  /** `type.target === other.target` */
  hasSameTargetAs(other: Type): boolean {
    const isTupleType = this.isTupleType();
    const otherIsTupleType = other.isTupleType();
    if (isTupleType && otherIsTupleType) return query<boolean>(this.file, q => q.isRelated(Relation.SameTupleTarget, this.id, other.id));
    if (!isTupleType && !otherIsTupleType) {
      if (this.target() === null) return false;
      const target = this.target();
      const otherTarget = other.target();
      return target === null || otherTarget === null ? target === null && otherTarget === null : target.eq2(otherTarget);
    }
    return false;
  }

  /** `reference.target` of a tuple type. */
  tupleTarget(): TupleInfo | null {
    "use inline";
    const info = query(this.file, q => q.tupleInfo(this.id));
    if (info === null) return null;
    return info;
  }

  /** `checkType`, `objectType`, `templateType` and the like. */
  structure(): TypeStructure {
    const query2 = query(this.file, q => q.structure(this.id));
    switch (query2.kind) {
      case StructureKind.Conditional: {
        const { check_, extends_, rootTrueType, rootFalseType } = query2;
        return {
          kind: TypeStructureKind.Conditional,
          checkType: Type.new(this.file, check_),
          extendsType: Type.new(this.file, extends_),
          rootTrueType: Type.new(this.file, rootTrueType),
          rootFalseType: Type.new(this.file, rootFalseType),
        };
      }
      case StructureKind.IndexedAccess: {
        const { object, index } = query2;
        return { kind: TypeStructureKind.IndexedAccess, objectType: Type.new(this.file, object), indexType: Type.new(this.file, index) };
      }
      case StructureKind.Index: {
        const of = query2.ty;
        return { kind: TypeStructureKind.Index, ty: Type.new(this.file, of) };
      }
      case StructureKind.Mapped: {
        const { typeParameter, constraint } = query2;
        const nameType = query2.nameType;
        const { template, readonly, optional } = query2;
        return {
          kind: TypeStructureKind.Mapped,
          typeParameter: Type.new(this.file, typeParameter),
          constraintType: Type.new(this.file, constraint),
          nameType: nameType !== null ? Type.new(this.file, nameType) : null,
          templateType: Type.new(this.file, template),
          readonly,
          optional,
        };
      }
      case StructureKind.TemplateLiteral: {
        const types = query2.types;
        return { kind: TypeStructureKind.TemplateLiteral, types: this.list(types) };
      }
      case StructureKind.StringMapping: {
        const of = query2.ty;
        return { kind: TypeStructureKind.StringMapping, ty: Type.new(this.file, of) };
      }
      case StructureKind.Other:
        return { kind: TypeStructureKind.Other };
    }
  }

  /** `type.isLiteral()`: a string, number or bigint literal type. Not `true` and `false`. */
  isLiteral(): boolean {
    "use inline";
    return (this.flags() & (TYPE_FLAGS_STRING_OR_NUMBER_LITERAL | TYPE_FLAGS_BIG_INT_LITERAL)) !== 0;
  }

  /** `isArrayOrTupleType(type)` */
  isArrayOrTupleType(): boolean {
    "use inline";
    return this.isArrayType() || this.isTupleType();
  }

  /** `checker.isTypeAssignableTo(type, target)` */
  isAssignableTo(target: Type): boolean {
    "use inline";
    return query<boolean>(this.file, q => q.isRelated(Relation.Assignable, this.id, target.id));
  }

  /**
   * `checker.getTypeArguments(type)` of a reference to a class, an interface, an array or a tuple type. As in
   * TypeScript, the `this` type can follow the written arguments.
   */
  getTypeArguments(): TypeList {
    "use inline";
    return this.list(query(this.file, q => q.typeArguments(this.id)));
  }

  /**
   * `checker.getBaseTypes(type)`, `type.getBaseTypes()`: what the class or interface extends. Empty unless it's the
   * declared type of a class or interface.
   */
  getBaseTypes(): TypeList {
    "use inline";
    return this.list(query(this.file, q => q.baseTypes(this.id)));
  }

  /** `type.getProperties()`, `checker.getPropertiesOfType(type)` */
  getProperties(): SymbolList {
    "use inline";
    return SymbolList.new(
      this.file,
      query(this.file, q => q.propertiesOfType(this.id)),
    );
  }

  /** `type.getProperty(name)`, `checker.getPropertyOfType(type, name)` */
  getProperty(name: Bytes): TsSymbol | null {
    "use inline";
    const id: SymbolRef | null = query(this.file, q => q.propertyOfType(this.id, name));
    if (id === null) return null;
    return TsSymbol.new(this.file, id);
  }

  /** `checker.getTypeOfPropertyOfType(type, name)` */
  getTypeOfProperty(name: Bytes): Type | null {
    "use inline";
    const id: TypeId | null = query(this.file, q => q.typeOfPropertyOfType(this.id, name));
    if (id === null) return null;
    return Type.new(this.file, id);
  }

  /** `checker.getIndexInfoOfType(type, kind)`: the index signature whose key is exactly `string` or `number`. */
  getIndexInfo(kind: IndexKind): IndexInfo | null {
    const key = kind === IndexKind.String ? TYPE_ID_STRING : TYPE_ID_NUMBER;
    const file = this.file;
    const infos = query(file, q => q.indexInfosOfType(this.id));
    let found: IndexInfo | null = null;
    for (const info of infos) {
      const item = IndexInfo.new(file, info);
      if (item.keyType().id === key) {
        found = item;
        break;
      }
    }
    return found;
  }

  /** `type.getStringIndexType()` */
  getStringIndexType(): Type | null {
    "use inline";
    const indexInfo = this.getIndexInfo(IndexKind.String);
    return indexInfo !== null ? indexInfo.ty() : null;
  }

  /** `type.getNumberIndexType()` */
  getNumberIndexType(): Type | null {
    "use inline";
    const indexInfo = this.getIndexInfo(IndexKind.Number);
    return indexInfo !== null ? indexInfo.ty() : null;
  }

  /** `checker.getSignaturesOfType(type, kind)` */
  getSignatures(kind: SignatureKind): SignatureList {
    "use inline";
    return SignatureList.new(
      this.file,
      query(this.file, q => q.signaturesOfType(this.id, kind)),
    );
  }

  /** `type.getCallSignatures()` */
  getCallSignatures(): SignatureList {
    return this.getSignatures(SignatureKind.Call);
  }

  /** `type.getConstructSignatures()` */
  getConstructSignatures(): SignatureList {
    return this.getSignatures(SignatureKind.Construct);
  }

  /** `checker.typeToString(type)` */
  toText(): Buf {
    "use inline";
    return query_VecU8Fn(this.file, q => q.typeToString(this.id, null, TYPE_FORMAT_FLAGS_DEFAULT));
  }

  /** `checker.typeToString(type, enclosingDeclaration, flags)` */
  toTextWith(enclosing: TsNode | null, flags: TypeFormatFlags): Buf {
    "use inline";
    const enclosing2 = enclosing !== null ? enclosing.raw : null;
    return query_VecU8Fn(this.file, q => q.typeToString(this.id, enclosing2, flags));
  }
}

/** A list of types, such as a union's constituents or type arguments. */
export class TypeList implements Value {
  constructor(
    readonly file: File,
    readonly ids: Lasting<TypeId[]>,
    /** The only element, if `ids` is empty. */
    readonly one: TypeId | null,
  ) {}

  static new(file: File, ids: Lasting<TypeId[]>): TypeList {
    return new TypeList(file, ids, null);
  }

  /** `[ty]` */
  static getOne(ty: Type): TypeList {
    return new TypeList(ty.file, [], ty.id);
  }

  len(): usize {
    "use inline";
    return this.ids.length + bitOf(this.one !== null);
  }

  isEmpty(): boolean {
    return this.len() === 0;
  }

  get(i: usize): Type | null {
    "use inline";
    const id = i < this.ids.length ? this.ids[i] : this.one !== null && i === 0 ? this.one : null;
    if (id === null) return null;
    return Type.new(this.file, id);
  }

  first(): Type | null {
    "use inline";
    return this.get(0);
  }

  last(): Type | null {
    const len = this.len();
    if (len < 1) return null;
    return this.get(len - 1);
  }

  iter(): TypeIter {
    "use inline";
    const ids = this.ids;
    return new TypeIter(this.file, ids, this.one);
  }

  contains(ty: Type): boolean {
    const iterator = pinned(this.iter());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.eq2(ty)) {
        found = true;
        break;
      }
    }
    return found;
  }

  intoIter(): TypeIter {
    return this.iter();
  }
}

export class TypeIter implements Value {
  constructor(
    readonly file: File,
    public ids: Lasting<TypeId[]>,
    public one: TypeId | null,
  ) {}

  next(this: Pinned<TypeIter>): Type | null {
    "use inline";
    const left = this.ids;
    if (left.length > 0) this.ids = subarray(left, 1);
    let id: TypeId | null;
    if (left.length > 0) {
      id = left[0];
    } else {
      const old = this.one;
      this.one = null;
      id = old;
    }
    if (id === null) return null;
    return Type.new(this.file, id);
  }

  sizeHint(this: Pinned<TypeIter>): [usize, usize | null] {
    "use inline";
    const len = this.ids.length + bitOf(this.one !== null);
    return [len, len];
  }
}

/** `target.hasRestElement` */
export function tupleTargetHasRestElement(self: TupleInfo): boolean {
  return (self.combinedFlags & ELEMENT_FLAGS_VARIABLE) !== 0;
}

/** The parts of a type that is neither a union, an intersection nor an object type. */
export const enum TypeStructureKind {
  /** `ts.ConditionalType`: `checkType extends extendsType ? .. : ..` */
  Conditional,
  /** `ts.IndexedAccessType`: `objectType[indexType]` */
  IndexedAccess,
  /** `ts.IndexType`: `keyof type` */
  Index,
  /** `ts.MappedType`: `{ [typeParameter in constraintType as nameType]: templateType }` */
  Mapped,
  /** `ts.TemplateLiteralType`. `texts` has one more element than `types`. */
  TemplateLiteral,
  /** `ts.StringMappingType`: `Uppercase<type>` */
  StringMapping,
  Other,
}
export type TypeStructure =
  | {
      readonly kind: TypeStructureKind.Conditional;
      readonly checkType: Type;
      readonly extendsType: Type;
      readonly rootTrueType: Type;
      readonly rootFalseType: Type;
    }
  | { readonly kind: TypeStructureKind.IndexedAccess; readonly objectType: Type; readonly indexType: Type }
  | { readonly kind: TypeStructureKind.Index; readonly ty: Type }
  | {
      readonly kind: TypeStructureKind.Mapped;
      readonly typeParameter: Type;
      readonly constraintType: Type;
      readonly nameType: Type | null;
      readonly templateType: Type;
      readonly readonly: MappedModifier;
      readonly optional: MappedModifier;
    }
  | { readonly kind: TypeStructureKind.TemplateLiteral; readonly types: TypeList }
  | { readonly kind: TypeStructureKind.StringMapping; readonly ty: Type }
  | { readonly kind: TypeStructureKind.Other };
