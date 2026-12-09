"use on demand";
"use among threads";
import { type Bytes, isSame } from "../../../../rust/bytes.ts";
import { u64 } from "dough";
import { u32Hash } from "../../../common/answers.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import {
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_ASSIGNMENT,
  SYM_FLAGS_BLOCK_SCOPED_VARIABLE,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CONSTRUCTOR,
  SYM_FLAGS_CONST_ENUM,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_FUNCTION_SCOPED_VARIABLE,
  SYM_FLAGS_GET_ACCESSOR,
  SYM_FLAGS_INTERFACE,
  SYM_FLAGS_METHOD,
  SYM_FLAGS_MODULE_EXPORTS,
  SYM_FLAGS_NAMESPACE_MODULE,
  SYM_FLAGS_OBJECT_LITERAL,
  SYM_FLAGS_PARAMETER,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_REGULAR_ENUM,
  SYM_FLAGS_REPLACEABLE_BY_METHOD,
  SYM_FLAGS_SET_ACCESSOR,
  SYM_FLAGS_SIGNATURE,
  SYM_FLAGS_TRANSIENT,
  SYM_FLAGS_TYPE_ALIAS,
  SYM_FLAGS_TYPE_LITERAL,
  SYM_FLAGS_TYPE_PARAMETER,
  SYM_FLAGS_VALUE_MODULE,
  type SymFlags,
} from "../../bind/index.ts";
import {
  type CaseId,
  type ClassId,
  type EnumMemberId,
  type ExportSpecId,
  type ExprId,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_CONST,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_IN,
  FLAGS_OUT,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_STATIC,
  type Flags,
  type FnId,
  type ImportSpecId,
  type MappedModifier,
  type MemberId,
  type NameId,
  type ParamId,
  type PatElemId,
  type PatId,
  type PatPropId,
  type PropId,
  type StmtId,
  type TupleElemId,
  type TypeNodeId,
  type TypeParamId,
  type VarDeclId,
} from "../../hir.ts";
import type { Node, Part } from "../../node.ts";
import type { FileId } from "../../program.ts";
import {
  ANY,
  BIGINT,
  BIGINT_LIKE,
  BIGINT_LITERAL,
  BOOLEAN,
  BOOLEAN_LIKE,
  BOOLEAN_LITERAL,
  CONDITIONAL,
  ENUM_LIKE,
  ENUM_LITERAL,
  ES_SYMBOL,
  ES_SYMBOL_LIKE,
  INDEX,
  INDEXED_ACCESS,
  INSTANTIABLE_NON_PRIMITIVE,
  LITERAL,
  NEVER,
  NON_PRIMITIVE,
  NULL,
  NULLABLE,
  NUMBER,
  NUMBER_LIKE,
  NUMBER_LITERAL,
  OBJECT,
  PRIMITIVE,
  STRING,
  STRING_LIKE,
  STRING_LITERAL,
  STRING_MAPPING,
  SUBSTITUTION,
  TEMPLATE_LITERAL,
  TF_INTERSECTION,
  TF_UNION,
  TYPE_PARAMETER,
  TYPE_VARIABLE,
  type TypeId,
  UNDEFINED,
  UNION_OR_INTERSECTION,
  UNIQUE_ES_SYMBOL,
  UNKNOWN,
  VOID,
  VOID_LIKE,
} from "../../types.ts";

export const SYMBOL_FLAGS_FUNCTION_SCOPED_VARIABLE: SymbolFlags = 1 << 0;
const SYMBOL_FLAGS_BLOCK_SCOPED_VARIABLE: SymbolFlags = 1 << 1;
export const SYMBOL_FLAGS_PROPERTY: SymbolFlags = 1 << 2;
export const SYMBOL_FLAGS_ENUM_MEMBER: SymbolFlags = 1 << 3;
export const SYMBOL_FLAGS_FUNCTION: SymbolFlags = 1 << 4;
export const SYMBOL_FLAGS_CLASS: SymbolFlags = 1 << 5;
export const SYMBOL_FLAGS_INTERFACE: SymbolFlags = 1 << 6;
const SYMBOL_FLAGS_CONST_ENUM: SymbolFlags = 1 << 7;
const SYMBOL_FLAGS_REGULAR_ENUM: SymbolFlags = 1 << 8;
export const SYMBOL_FLAGS_VALUE_MODULE: SymbolFlags = 1 << 9;
const SYMBOL_FLAGS_NAMESPACE_MODULE: SymbolFlags = 1 << 10;
export const SYMBOL_FLAGS_TYPE_LITERAL: SymbolFlags = 1 << 11;
export const SYMBOL_FLAGS_OBJECT_LITERAL: SymbolFlags = 1 << 12;
export const SYMBOL_FLAGS_METHOD: SymbolFlags = 1 << 13;
const SYMBOL_FLAGS_CONSTRUCTOR: SymbolFlags = 1 << 14;
export const SYMBOL_FLAGS_GET_ACCESSOR: SymbolFlags = 1 << 15;
const SYMBOL_FLAGS_SET_ACCESSOR: SymbolFlags = 1 << 16;
export const SYMBOL_FLAGS_SIGNATURE: SymbolFlags = 1 << 17;
export const SYMBOL_FLAGS_TYPE_PARAMETER: SymbolFlags = 1 << 18;
export const SYMBOL_FLAGS_TYPE_ALIAS: SymbolFlags = 1 << 19;
const SYMBOL_FLAGS_EXPORT_VALUE: SymbolFlags = 1 << 20;
export const SYMBOL_FLAGS_ALIAS: SymbolFlags = 1 << 21;
export const SYMBOL_FLAGS_TRANSIENT: SymbolFlags = 1 << 25;
const SYMBOL_FLAGS_ASSIGNMENT: SymbolFlags = 1 << 26;
const SYMBOL_FLAGS_MODULE_EXPORTS: SymbolFlags = 1 << 27;

const SYMBOL_FLAGS: Lasting<[SymFlags, SymbolFlags][]> = [
  [SYM_FLAGS_FUNCTION_SCOPED_VARIABLE, SYMBOL_FLAGS_FUNCTION_SCOPED_VARIABLE],
  [SYM_FLAGS_BLOCK_SCOPED_VARIABLE, SYMBOL_FLAGS_BLOCK_SCOPED_VARIABLE],
  [SYM_FLAGS_PROPERTY, SYMBOL_FLAGS_PROPERTY],
  [SYM_FLAGS_ENUM_MEMBER, SYMBOL_FLAGS_ENUM_MEMBER],
  [SYM_FLAGS_FUNCTION, SYMBOL_FLAGS_FUNCTION],
  [SYM_FLAGS_CLASS, SYMBOL_FLAGS_CLASS],
  [SYM_FLAGS_INTERFACE, SYMBOL_FLAGS_INTERFACE],
  [SYM_FLAGS_CONST_ENUM, SYMBOL_FLAGS_CONST_ENUM],
  [SYM_FLAGS_REGULAR_ENUM, SYMBOL_FLAGS_REGULAR_ENUM],
  [SYM_FLAGS_VALUE_MODULE, SYMBOL_FLAGS_VALUE_MODULE],
  [SYM_FLAGS_NAMESPACE_MODULE, SYMBOL_FLAGS_NAMESPACE_MODULE],
  [SYM_FLAGS_TYPE_LITERAL, SYMBOL_FLAGS_TYPE_LITERAL],
  [SYM_FLAGS_OBJECT_LITERAL, SYMBOL_FLAGS_OBJECT_LITERAL],
  [SYM_FLAGS_METHOD, SYMBOL_FLAGS_METHOD],
  [SYM_FLAGS_CONSTRUCTOR, SYMBOL_FLAGS_CONSTRUCTOR],
  [SYM_FLAGS_GET_ACCESSOR, SYMBOL_FLAGS_GET_ACCESSOR],
  [SYM_FLAGS_SET_ACCESSOR, SYMBOL_FLAGS_SET_ACCESSOR],
  [SYM_FLAGS_SIGNATURE, SYMBOL_FLAGS_SIGNATURE],
  [SYM_FLAGS_TYPE_PARAMETER, SYMBOL_FLAGS_TYPE_PARAMETER],
  [SYM_FLAGS_TYPE_ALIAS, SYMBOL_FLAGS_TYPE_ALIAS],
  [SYM_FLAGS_EXPORT_VALUE, SYMBOL_FLAGS_EXPORT_VALUE],
  [SYM_FLAGS_ALIAS, SYMBOL_FLAGS_ALIAS],
  [SYM_FLAGS_TRANSIENT, SYMBOL_FLAGS_TRANSIENT],
  [SYM_FLAGS_ASSIGNMENT, SYMBOL_FLAGS_ASSIGNMENT],
  [SYM_FLAGS_MODULE_EXPORTS, SYMBOL_FLAGS_MODULE_EXPORTS],
  [SYM_FLAGS_PARAMETER, SYMBOL_FLAGS_FUNCTION_SCOPED_VARIABLE],
  [SYM_FLAGS_REPLACEABLE_BY_METHOD, 0],
];

const SYMBOL_FLAGS_AT_HAND: Inline<Lasting<[u32, u32][]>, 27> = SYMBOL_FLAGS.slice();

export function equalsLiteralValue(literalValue: LiteralValue, literalValue2: LiteralValue): boolean {
  switch (literalValue.kind) {
    case LiteralValueKind.String:
      return literalValue2.kind === LiteralValueKind.String && isSame(literalValue.value, literalValue2.value);
    case LiteralValueKind.Number:
      return literalValue2.kind === LiteralValueKind.Number && literalValue.value === literalValue2.value;
    case LiteralValueKind.BigInt:
      return (
        literalValue2.kind === LiteralValueKind.BigInt &&
        literalValue.negative === literalValue2.negative &&
        isSame(literalValue.base10, literalValue2.base10)
      );
  }
}

export function typeOpEq(self: TypeOp, other: TypeOp): boolean {
  return self === other;
}

export function signatureKindEq(self: SignatureKind, other: SignatureKind): boolean {
  return self === other;
}

/** The `ts.CheckFlags` of a property the checker created. */
export type CheckFlags = u32;

/** `ts.ElementFlags`: the kind of a tuple type's element. */
type ElementFlags = u8;

/** `ts.ModifierFlags`, with TypeScript's values. */
export type ModifierFlags = u32;

/** The `ts.NodeFlags` that rules look at. */
export type NodeFlags = u32;

/**
 * `ts.TypeFlags`. The names and meanings are TypeScript's, but the values differ from
 * TypeScript 5's.
 */
export type TypeFlags = u32;

/** The `ts.TypeFormatFlags` that change what `typeToString` prints. */
export type TypeFormatFlags = u32;

/** The `ts.ObjectFlags` that describe what kind of object type a type is. */
export type ObjectFlags = u32;

/** `ts.SymbolFlags`, with TypeScript's values. */
export type SymbolFlags = u32;

export function symbolFlagsFrom(flags: SymFlags): SymbolFlags {
  "use inline";
  let sum: u32 = 0;
  for (const item of SYMBOL_FLAGS) {
    const other = item[0];
    if ((flags & other) >>> 0 !== other) continue;
    sum = (sum | item[1]) >>> 0;
  }
  return sum;
}

export function symFlagsFrom(flags: SymbolFlags): SymFlags {
  let sum: u32 = 0;
  for (let i = 0; i < 25; i++) {
    const item = SYMBOL_FLAGS_AT_HAND[i];
    const other = item[1];
    if ((flags & other) >>> 0 !== other) continue;
    sum = (sum | item[0]) >>> 0;
  }
  return sum;
}

/** Extracts the modifiers from a HIR node's flags. */
export function modifierFlagsFrom(flags: Flags): ModifierFlags {
  "use inline";
  let sum: u32 = 0;
  for (const item of MODIFIERS) {
    const other = item[0];
    if ((flags & other) >>> 0 !== other) continue;
    sum = (sum | item[1]) >>> 0;
  }
  return sum;
}

const MODIFIER_FLAGS_PUBLIC: ModifierFlags = 1 << 0;
export const MODIFIER_FLAGS_PRIVATE: ModifierFlags = 1 << 1;
export const MODIFIER_FLAGS_PROTECTED: ModifierFlags = 1 << 2;
export const MODIFIER_FLAGS_READONLY: ModifierFlags = 1 << 3;
const MODIFIER_FLAGS_OVERRIDE: ModifierFlags = 1 << 4;
const MODIFIER_FLAGS_EXPORT: ModifierFlags = 1 << 5;
const MODIFIER_FLAGS_ABSTRACT: ModifierFlags = 1 << 6;
const MODIFIER_FLAGS_AMBIENT: ModifierFlags = 1 << 7;
export const MODIFIER_FLAGS_STATIC: ModifierFlags = 1 << 8;
const MODIFIER_FLAGS_ACCESSOR: ModifierFlags = 1 << 9;
const MODIFIER_FLAGS_ASYNC: ModifierFlags = 1 << 10;
const MODIFIER_FLAGS_DEFAULT: ModifierFlags = 1 << 11;
const MODIFIER_FLAGS_CONST: ModifierFlags = 1 << 12;
const MODIFIER_FLAGS_IN: ModifierFlags = 1 << 13;
const MODIFIER_FLAGS_OUT: ModifierFlags = 1 << 14;

const MODIFIERS: Lasting<[Flags, ModifierFlags][]> = [
  [FLAGS_PUBLIC, MODIFIER_FLAGS_PUBLIC],
  [FLAGS_PRIVATE, MODIFIER_FLAGS_PRIVATE],
  [FLAGS_PROTECTED, MODIFIER_FLAGS_PROTECTED],
  [FLAGS_READONLY, MODIFIER_FLAGS_READONLY],
  [FLAGS_OVERRIDE, MODIFIER_FLAGS_OVERRIDE],
  [FLAGS_EXPORT, MODIFIER_FLAGS_EXPORT],
  [FLAGS_ABSTRACT, MODIFIER_FLAGS_ABSTRACT],
  [FLAGS_AMBIENT, MODIFIER_FLAGS_AMBIENT],
  [FLAGS_STATIC, MODIFIER_FLAGS_STATIC],
  [FLAGS_ACCESSOR, MODIFIER_FLAGS_ACCESSOR],
  [FLAGS_ASYNC, MODIFIER_FLAGS_ASYNC],
  [FLAGS_DEFAULT, MODIFIER_FLAGS_DEFAULT],
  [FLAGS_CONST, MODIFIER_FLAGS_CONST],
  [FLAGS_IN, MODIFIER_FLAGS_IN],
  [FLAGS_OUT, MODIFIER_FLAGS_OUT],
];

export const TYPE_FORMAT_FLAGS_ALLOW_UNIQUE_ES_SYMBOL_TYPE: TypeFormatFlags = 1 << 20;
export const TYPE_FORMAT_FLAGS_USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE: TypeFormatFlags = 1 << 14;

/** The flags `typeToString(type)` uses when none are passed. */
export const TYPE_FORMAT_FLAGS_DEFAULT: TypeFormatFlags =
  TYPE_FORMAT_FLAGS_ALLOW_UNIQUE_ES_SYMBOL_TYPE | TYPE_FORMAT_FLAGS_USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE;

export function signatureKindHash_353(self: SignatureKind, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

/** `ts.SignatureKind` */
export const enum SignatureKind {
  Call,
  Construct,
}

/** `ts.IndexKind` */
export const enum IndexKind {
  String,
  Number,
}

/** `ts.TypePredicateKind` */
export const enum TypePredicateKind {
  /** `this is T` */
  This,
  /** `x is T` */
  Identifier,
  /** `asserts this`, `asserts this is T` */
  AssertsThis,
  /** `asserts x`, `asserts x is T` */
  AssertsIdentifier,
}

/** A node of TypeScript's syntax tree, in a file of the program. */
export class NodeRef implements Value {
  constructor(
    readonly file: FileId,
    readonly node: Node,
  ) {}

  equals(nodeRef: NodeRef): boolean {
    return this.file === nodeRef.file && this.node === nodeRef.node;
  }

  eq(other: NodeRef): boolean {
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
    u32Hash(this.node, state);
  }
}

/** A node in the current file, identified by its HIR id. */
export const enum RowKind {
  File,
  Expr,
  /** The expression with the parentheses around it. */
  Parenthesized,
  Stmt,
  Type,
  Pat,
  PatProp,
  PatElem,
  Fn,
  Class,
  Param,
  TypeParam,
  Member,
  Prop,
  VarDecl,
  Case,
  EnumMember,
  ImportSpec,
  ExportSpec,
  TupleElem,
  Name,
  /** The innermost node that starts at this offset and is a name or a literal. */
  NameAt,
}
export type Row =
  | { readonly kind: RowKind.File }
  | { readonly kind: RowKind.Expr; readonly value: ExprId }
  | { readonly kind: RowKind.Parenthesized; readonly value: ExprId }
  | { readonly kind: RowKind.Stmt; readonly value: StmtId }
  | { readonly kind: RowKind.Type; readonly value: TypeNodeId }
  | { readonly kind: RowKind.Pat; readonly value: PatId }
  | { readonly kind: RowKind.PatProp; readonly value: PatPropId }
  | { readonly kind: RowKind.PatElem; readonly value: PatElemId }
  | { readonly kind: RowKind.Fn; readonly value: FnId }
  | { readonly kind: RowKind.Class; readonly value: ClassId }
  | { readonly kind: RowKind.Param; readonly value: ParamId }
  | { readonly kind: RowKind.TypeParam; readonly value: TypeParamId }
  | { readonly kind: RowKind.Member; readonly value: MemberId }
  | { readonly kind: RowKind.Prop; readonly value: PropId }
  | { readonly kind: RowKind.VarDecl; readonly value: VarDeclId }
  | { readonly kind: RowKind.Case; readonly value: CaseId }
  | { readonly kind: RowKind.EnumMember; readonly value: EnumMemberId }
  | { readonly kind: RowKind.ImportSpec; readonly value: ImportSpecId }
  | { readonly kind: RowKind.ExportSpec; readonly value: ExportSpecId }
  | { readonly kind: RowKind.TupleElem; readonly value: TupleElemId }
  | { readonly kind: RowKind.Name; readonly value: NameId }
  | { readonly kind: RowKind.NameAt; readonly value: u32 };

/** A `Row`, or a node derived from one, like its name or its body. */
export class Location implements Value {
  constructor(
    readonly row: Row,
    readonly part: Part | null,
  ) {}

  static from(row: Row): Location {
    return new Location(row, null);
  }

  static withPart(row: Row, part: Part): Location {
    return new Location(row, part);
  }
}

/**
 * A symbol, valid for the lifetime of one `Services`. Equal numbers mean the
 * same symbol.
 */
export type SymbolRef = u32;

/** A child that TypeScript's syntax tree exposes as a named field of the node. */
export const enum Child {
  /** `node.name` */
  Name,
  /** `node.propertyName` */
  PropertyName,
  /** `node.expression` */
  Expression,
  /** `node.initializer` */
  Initializer,
  /** `node.type` */
  Type,
  /** `node.constraint` of a type parameter */
  Constraint,
  /** `node.default` of a type parameter */
  Default,
}

export function typeOpHash_464(self: TypeOp, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

/** A function from a type to a type. */
export const enum TypeOp {
  /** `getApparentType` */
  Apparent,
  /** `getBaseConstraintOfType` */
  BaseConstraint,
  /** `getAwaitedType` */
  Awaited,
  /** `getWidenedType` */
  Widened,
  /** `getBaseTypeOfLiteralType` */
  BaseTypeOfLiteral,
  /** `getNonNullableType` */
  NonNullable,
  /** `reference.target` */
  Target,
  /** `InterfaceType.thisType` */
  ThisType,
  /** `getModifiersTypeFromMappedType` */
  ModifiersTypeOfMapped,
}

/** A boolean test on a type. */
export const enum TypeTest {
  /** `isArrayType`: `T[]`, `readonly T[]` */
  Array,
  /** `isTupleType` */
  Tuple,
  /** `isArrayLikeType` */
  ArrayLike,
  /** `isErrorType` */
  Error,
  /**
   * The checker gave up because of a cycle or a limit. The type has `TypeFlags.ANY`, and
   * nothing should be reported for it.
   */
  Unresolved,
  /** `isNonDeferredTypeReference` */
  NonDeferredTypeReference,
}

/** A relation between two types. */
export const enum Relation {
  Assignable,
  /**
   * `a.target === b.target` for two tuple types. TypeScript shares one target among all tuple
   * types with the same element kinds and labels.
   */
  SameTupleTarget,
}

/** A function from a symbol to a symbol. */
export const enum SymbolOp {
  /** `getAliasedSymbol` */
  Aliased,
  /** `getImmediateAliasedSymbol` */
  ImmediateAliased,
  /** `getExportSymbolOfSymbol` */
  ExportSymbol,
  /** `getMergedSymbol` */
  Merged,
}

export const CHECK_FLAGS_CONTAINS_PRIVATE: CheckFlags = 1 << 10;
export const CHECK_FLAGS_CONTAINS_PROTECTED: CheckFlags = 1 << 9;
export const CHECK_FLAGS_HAS_LITERAL_TYPE: CheckFlags = 1 << 7;
export const CHECK_FLAGS_HAS_NON_UNIFORM_TYPE: CheckFlags = 1 << 6;

/** An instantiation of a declared member. */
export const CHECK_FLAGS_INSTANTIATED: CheckFlags = 1 << 0;

/** A property of a mapped type. */
export const CHECK_FLAGS_MAPPED: CheckFlags = 1 << 18;

export const CHECK_FLAGS_READONLY: CheckFlags = 1 << 3;

/** Some constituents of the union don't have it. */
export const CHECK_FLAGS_READ_PARTIAL: CheckFlags = 1 << 4;

export const CHECK_FLAGS_REVERSE_MAPPED: CheckFlags = 1 << 13;
export const CHECK_FLAGS_STRIP_OPTIONAL: CheckFlags = 1 << 19;

/** A property of a union or an intersection. */
export const CHECK_FLAGS_SYNTHETIC_PROPERTY: CheckFlags = 1 << 1;

/** The same, where all the constituents' properties are methods. */
export const CHECK_FLAGS_SYNTHETIC_METHOD: CheckFlags = 1 << 2;

export const CHECK_FLAGS_SYNTHETIC: CheckFlags = CHECK_FLAGS_SYNTHETIC_PROPERTY | CHECK_FLAGS_SYNTHETIC_METHOD;
export const CHECK_FLAGS_WRITE_PARTIAL: CheckFlags = 1 << 5;

/** `T?` */
export const ELEMENT_FLAGS_OPTIONAL: ElementFlags = 1 << 1;

/** `T` */
export const ELEMENT_FLAGS_REQUIRED: ElementFlags = 1 << 0;

/** `...T[]` */
export const ELEMENT_FLAGS_REST: ElementFlags = 1 << 2;

/** `...T` */
export const ELEMENT_FLAGS_VARIADIC: ElementFlags = 1 << 3;

export const ELEMENT_FLAGS_VARIABLE: ElementFlags = ELEMENT_FLAGS_REST | ELEMENT_FLAGS_VARIADIC;
export const NODE_FLAGS_AMBIENT: NodeFlags = 1 << 25;
export const NODE_FLAGS_CONST: NodeFlags = 1 << 1;
export const NODE_FLAGS_USING: NodeFlags = 1 << 2;
export const NODE_FLAGS_AWAIT_USING: NodeFlags = NODE_FLAGS_CONST | NODE_FLAGS_USING;

/** `declare global {}` */
export const NODE_FLAGS_GLOBAL_AUGMENTATION: NodeFlags = 1 << 11;

export const NODE_FLAGS_IN_WITH_STATEMENT: NodeFlags = 1 << 26;
export const NODE_FLAGS_LET: NodeFlags = 1 << 0;

/** `namespace a {}`, not `module a {}`. */
export const NODE_FLAGS_NAMESPACE: NodeFlags = 1 << 5;

export const NODE_FLAGS_OPTIONAL_CHAIN: NodeFlags = 1 << 6;
export const TYPE_FLAGS_ANY: TypeFlags = ANY;
export const TYPE_FLAGS_BIG_INT: TypeFlags = BIGINT;
export const TYPE_FLAGS_BIG_INT_LIKE: TypeFlags = BIGINT_LIKE;
export const TYPE_FLAGS_BIG_INT_LITERAL: TypeFlags = BIGINT_LITERAL;

/** `boolean`, which is also the `UNION` of `false` and `true`. */
export const TYPE_FLAGS_BOOLEAN: TypeFlags = BOOLEAN;

export const TYPE_FLAGS_BOOLEAN_LIKE: TypeFlags = BOOLEAN_LIKE;
export const TYPE_FLAGS_BOOLEAN_LITERAL: TypeFlags = BOOLEAN_LITERAL;

/** `T extends U ? X : Y` */
export const TYPE_FLAGS_CONDITIONAL: TypeFlags = CONDITIONAL;

const TYPE_FLAGS_DEFINITELY_FALSY: TypeFlags = STRING_LITERAL | NUMBER_LITERAL | BIGINT_LITERAL | BOOLEAN_LITERAL | VOID | UNDEFINED | NULL;
export const TYPE_FLAGS_ENUM_LIKE: TypeFlags = ENUM_LIKE;

/** Always combined with `STRING_LITERAL`, `NUMBER_LITERAL` or `UNION`. */
export const TYPE_FLAGS_ENUM_LITERAL: TypeFlags = ENUM_LITERAL;

export const TYPE_FLAGS_ES_SYMBOL: TypeFlags = ES_SYMBOL;
export const TYPE_FLAGS_ES_SYMBOL_LIKE: TypeFlags = ES_SYMBOL_LIKE;

/** `keyof T` */
export const TYPE_FLAGS_INDEX: TypeFlags = INDEX;

/** `T[K]` */
export const TYPE_FLAGS_INDEXED_ACCESS: TypeFlags = INDEXED_ACCESS;

export const TYPE_FLAGS_INSTANTIABLE_NON_PRIMITIVE: TypeFlags = INSTANTIABLE_NON_PRIMITIVE;
const TYPE_FLAGS_INSTANTIABLE_PRIMITIVE: TypeFlags = INDEX | TEMPLATE_LITERAL | STRING_MAPPING;
export const TYPE_FLAGS_INSTANTIABLE: TypeFlags = TYPE_FLAGS_INSTANTIABLE_NON_PRIMITIVE | TYPE_FLAGS_INSTANTIABLE_PRIMITIVE;
export const TYPE_FLAGS_INTERSECTION: TypeFlags = TF_INTERSECTION;

export const TYPE_FLAGS_INTRINSIC: TypeFlags =
  ANY | UNKNOWN | STRING | NUMBER | BIGINT | BOOLEAN | BOOLEAN_LITERAL | ES_SYMBOL | VOID | UNDEFINED | NULL | NEVER | NON_PRIMITIVE;

export const TYPE_FLAGS_LITERAL: TypeFlags = LITERAL;
export const TYPE_FLAGS_NEVER: TypeFlags = NEVER;

/** `object` */
export const TYPE_FLAGS_NON_PRIMITIVE: TypeFlags = NON_PRIMITIVE;

export const TYPE_FLAGS_NULL: TypeFlags = NULL;
export const TYPE_FLAGS_NUMBER: TypeFlags = NUMBER;
export const TYPE_FLAGS_NUMBER_LIKE: TypeFlags = NUMBER_LIKE;
export const TYPE_FLAGS_NUMBER_LITERAL: TypeFlags = NUMBER_LITERAL;
export const TYPE_FLAGS_OBJECT: TypeFlags = OBJECT;
export const TYPE_FLAGS_OBJECT_FLAGS_TYPE: TypeFlags = ANY | NULLABLE | NEVER | OBJECT | TF_UNION | TF_INTERSECTION;
export const TYPE_FLAGS_POSSIBLY_FALSY: TypeFlags = TYPE_FLAGS_DEFINITELY_FALSY | STRING | NUMBER | BIGINT | BOOLEAN;
export const TYPE_FLAGS_PRIMITIVE: TypeFlags = PRIMITIVE;
export const TYPE_FLAGS_STRING: TypeFlags = STRING;
export const TYPE_FLAGS_STRING_LIKE: TypeFlags = STRING_LIKE;
export const TYPE_FLAGS_STRING_LITERAL: TypeFlags = STRING_LITERAL;

/** `Uppercase<T>` and the like. */
export const TYPE_FLAGS_STRING_MAPPING: TypeFlags = STRING_MAPPING;

export const TYPE_FLAGS_STRING_OR_NUMBER_LITERAL: TypeFlags = STRING_LITERAL | NUMBER_LITERAL;
export const TYPE_FLAGS_SUBSTITUTION: TypeFlags = SUBSTITUTION;
export const TYPE_FLAGS_TEMPLATE_LITERAL: TypeFlags = TEMPLATE_LITERAL;
export const TYPE_FLAGS_TYPE_PARAMETER: TypeFlags = TYPE_PARAMETER;
export const TYPE_FLAGS_TYPE_VARIABLE: TypeFlags = TYPE_VARIABLE;
export const TYPE_FLAGS_UNDEFINED: TypeFlags = UNDEFINED;
export const TYPE_FLAGS_UNION: TypeFlags = TF_UNION;
export const TYPE_FLAGS_UNION_OR_INTERSECTION: TypeFlags = UNION_OR_INTERSECTION;
export const TYPE_FLAGS_UNIQUE_ES_SYMBOL: TypeFlags = UNIQUE_ES_SYMBOL;
export const TYPE_FLAGS_UNKNOWN: TypeFlags = UNKNOWN;
export const TYPE_FLAGS_VOID: TypeFlags = VOID;
export const TYPE_FLAGS_VOID_LIKE: TypeFlags = VOID_LIKE;
export const TYPE_FORMAT_FLAGS_MULTILINE_OBJECT_LITERALS: TypeFormatFlags = 1 << 10;
export const TYPE_FORMAT_FLAGS_NO_TRUNCATION: TypeFormatFlags = 1 << 0;
export const TYPE_FORMAT_FLAGS_NO_TYPE_REDUCTION: TypeFormatFlags = 1 << 29;
export const TYPE_FORMAT_FLAGS_USE_FULLY_QUALIFIED_TYPE: TypeFormatFlags = 1 << 6;
export const TYPE_FORMAT_FLAGS_USE_STRUCTURAL_FALLBACK: TypeFormatFlags = 1 << 3;
export const TYPE_FORMAT_FLAGS_USE_TYPE_OF_FUNCTION: TypeFormatFlags = 1 << 12;

/** `Array<T>` for `T[]`. */
export const TYPE_FORMAT_FLAGS_WRITE_ARRAY_AS_GENERIC_TYPE: TypeFormatFlags = 1 << 1;

export const TYPE_FORMAT_FLAGS_WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL: TypeFormatFlags = 1 << 11;
export const OBJECT_FLAGS_ANONYMOUS: ObjectFlags = 1 << 4;
export const OBJECT_FLAGS_ARRAY_LITERAL: ObjectFlags = 1 << 14;

/** The declared type of a class. */
export const OBJECT_FLAGS_CLASS: ObjectFlags = 1 << 0;

export const OBJECT_FLAGS_EVOLVING_ARRAY: ObjectFlags = 1 << 8;
export const OBJECT_FLAGS_FRESH_LITERAL: ObjectFlags = 1 << 13;

/** An instantiation of an anonymous or a mapped type. */
export const OBJECT_FLAGS_INSTANTIATED: ObjectFlags = 1 << 6;

/** The type of `f<T>`. */
export const OBJECT_FLAGS_INSTANTIATION_EXPRESSION_TYPE: ObjectFlags = 1 << 23;

/** The declared type of an interface. */
export const OBJECT_FLAGS_INTERFACE: ObjectFlags = 1 << 1;

export const OBJECT_FLAGS_JS_LITERAL: ObjectFlags = 1 << 12;
export const OBJECT_FLAGS_MAPPED: ObjectFlags = 1 << 5;

/** The type of an object literal. */
export const OBJECT_FLAGS_OBJECT_LITERAL: ObjectFlags = 1 << 7;

export const OBJECT_FLAGS_OBJECT_REST_TYPE: ObjectFlags = 1 << 22;

/** A reference to a generic class, interface, array or tuple type. */
export const OBJECT_FLAGS_REFERENCE: ObjectFlags = 1 << 2;

export const OBJECT_FLAGS_REVERSE_MAPPED: ObjectFlags = 1 << 10;
export const OBJECT_FLAGS_SINGLE_SIGNATURE_TYPE: ObjectFlags = 1 << 27;

/** In TypeScript this is set on a tuple type's target. Here a tuple type is its own target. */
export const OBJECT_FLAGS_TUPLE: ObjectFlags = 1 << 3;

export const SYMBOL_FLAGS_ACCESSOR: SymbolFlags = SYMBOL_FLAGS_GET_ACCESSOR | SYMBOL_FLAGS_SET_ACCESSOR;
export const SYMBOL_FLAGS_ENUM: SymbolFlags = SYMBOL_FLAGS_REGULAR_ENUM | SYMBOL_FLAGS_CONST_ENUM;
export const SYMBOL_FLAGS_MODULE: SymbolFlags = SYMBOL_FLAGS_VALUE_MODULE | SYMBOL_FLAGS_NAMESPACE_MODULE;
export const SYMBOL_FLAGS_OPTIONAL: SymbolFlags = 1 << 24;
export const SYMBOL_FLAGS_PROTOTYPE: SymbolFlags = 1 << 22;

export const SYMBOL_FLAGS_TYPE: SymbolFlags =
  SYMBOL_FLAGS_CLASS |
  SYMBOL_FLAGS_INTERFACE |
  SYMBOL_FLAGS_ENUM |
  SYMBOL_FLAGS_ENUM_MEMBER |
  SYMBOL_FLAGS_TYPE_LITERAL |
  SYMBOL_FLAGS_TYPE_PARAMETER |
  SYMBOL_FLAGS_TYPE_ALIAS;

export const SYMBOL_FLAGS_VARIABLE: SymbolFlags = SYMBOL_FLAGS_FUNCTION_SCOPED_VARIABLE | SYMBOL_FLAGS_BLOCK_SCOPED_VARIABLE;

export const SYMBOL_FLAGS_VALUE: SymbolFlags =
  SYMBOL_FLAGS_VARIABLE |
  SYMBOL_FLAGS_PROPERTY |
  SYMBOL_FLAGS_ENUM_MEMBER |
  SYMBOL_FLAGS_OBJECT_LITERAL |
  SYMBOL_FLAGS_FUNCTION |
  SYMBOL_FLAGS_CLASS |
  SYMBOL_FLAGS_ENUM |
  SYMBOL_FLAGS_VALUE_MODULE |
  SYMBOL_FLAGS_METHOD |
  SYMBOL_FLAGS_GET_ACCESSOR |
  SYMBOL_FLAGS_SET_ACCESSOR;

/** A list of symbols that belongs to a symbol. */
export const enum SymbolTable {
  /** `getExportsOfModule` */
  ExportsOfModule,
  /** `symbol.members` */
  Members,
}

/** `type.value` of a literal type. */
export const enum LiteralValueKind {
  String,
  Number,
  /** `PseudoBigInt` */
  BigInt,
}
export type LiteralValue =
  | { readonly kind: LiteralValueKind.String; readonly value: Bytes }
  | { readonly kind: LiteralValueKind.Number; readonly value: number }
  | { readonly kind: LiteralValueKind.BigInt; readonly negative: boolean; readonly base10: Bytes };

/** A type's components, where they aren't just a list of types. */
export const enum StructureKind {
  /** `check extends extends ? .. : ..` */
  Conditional,
  /** `object[index]` */
  IndexedAccess,
  /** `keyof ty` */
  Index,
  /** `{ [type_parameter in constraint as name_type]: template }` */
  Mapped,
  /** `` `${types[0]}..` ``, with one more text than types. */
  TemplateLiteral,
  /** `Uppercase<ty>` */
  StringMapping,
  Other,
}
export type Structure =
  | {
      readonly kind: StructureKind.Conditional;
      readonly check_: TypeId;
      readonly extends_: TypeId;
      readonly isDistributive: boolean;
      readonly rootTrueType: TypeId;
      readonly rootFalseType: TypeId;
    }
  | { readonly kind: StructureKind.IndexedAccess; readonly object: TypeId; readonly index: TypeId }
  | { readonly kind: StructureKind.Index; readonly ty: TypeId }
  | {
      readonly kind: StructureKind.Mapped;
      readonly typeParameter: TypeId;
      readonly constraint: TypeId;
      readonly nameType: TypeId | null;
      readonly template: TypeId;
      readonly readonly: MappedModifier;
      readonly optional: MappedModifier;
    }
  | { readonly kind: StructureKind.TemplateLiteral; readonly texts: Lasting<Bytes[]>; readonly types: Lasting<TypeId[]> }
  | { readonly kind: StructureKind.StringMapping; readonly ty: TypeId }
  | { readonly kind: StructureKind.Other };

/** `TupleType`: the fields of a tuple type's target. */
export class TupleInfo implements Value {
  constructor(
    readonly elementFlags: Bytes,
    /** The number of elements that are `REQUIRED` or `VARIADIC`. */
    readonly minLength: u32,
    /** The number of elements before the first `VARIABLE` one. */
    readonly fixedLength: u32,
    /** The union of all `elementFlags`. */
    readonly combinedFlags: ElementFlags,
    readonly readonly: boolean,
  ) {}
}

/** `ts.IndexInfo` */
export class IndexInfoData implements Value {
  constructor(
    readonly keyType: TypeId,
    readonly ty: TypeId,
    readonly isReadonly: boolean,
    readonly declaration: NodeRef | null,
  ) {}
}

/** `ts.TypePredicate` */
export class TypePredicateData implements Value {
  constructor(
    readonly kind: TypePredicateKind,
    readonly parameterIndex: u32 | null,
    readonly ty: TypeId | null,
  ) {}
}

/** The fields of a `ts.Symbol`. */
export class SymbolInfo implements Value {
  constructor(
    /** `symbol.name`, spelled the way TypeScript spells it: `__type`, `__@iterator`, `__#1@#x`. */
    readonly name: Bytes,
    readonly flags: SymbolFlags,
    readonly checkFlags: CheckFlags,
  ) {}

  withName(value: Bytes): SymbolInfo {
    "use inline";
    return new SymbolInfo(value, this.flags, this.checkFlags);
  }

  withFlags(value: SymbolFlags): SymbolInfo {
    "use inline";
    return new SymbolInfo(this.name, value, this.checkFlags);
  }

  withCheckFlags(value: CheckFlags): SymbolInfo {
    "use inline";
    return new SymbolInfo(this.name, this.flags, value);
  }
}

/** The fields of a `ts.Signature`. */
export class SignatureInfo implements Value {
  constructor(
    readonly parameters: Lasting<SymbolRef[]>,
    readonly typeParameters: Lasting<TypeId[]>,
    readonly thisParameter: SymbolRef | null,
    readonly declaration: NodeRef | null,
  ) {}
}

/** A file's facts from `ts.SourceFile` and `ts.Program`. */
export class FileInfo implements Value {
  constructor(
    /** `sourceFile.fileName` */
    public fileName: Bytes,
    /** `program.isSourceFileDefaultLibrary` */
    readonly isDefaultLibrary: boolean,
    /** `program.isSourceFileFromExternalLibrary` */
    readonly isFromExternalLibrary: boolean,
    readonly isDeclarationFile: boolean,
    readonly isJavascript: boolean,
    /**
     * `program.sourceFileToPackageName`: the name of the `node_modules` package the file belongs
     * to.
     */
    readonly packageName: Bytes | null,
  ) {}
}

/** The `ts.CompilerOptions` that rules read. Options implied by `strict` are already resolved. */
export class CompilerOptions implements Value {
  constructor(
    public strictNullChecks: boolean,
    readonly strictFunctionTypes: boolean,
    readonly strictBindCallApply: boolean,
    readonly strictPropertyInitialization: boolean,
    readonly noImplicitAny: boolean,
    readonly noImplicitThis: boolean,
    readonly noImplicitReturns: boolean,
    readonly noImplicitOverride: boolean,
    readonly useUnknownInCatchVariables: boolean,
    readonly noUncheckedIndexedAccess: boolean,
    readonly noPropertyAccessFromIndexSignature: boolean,
    readonly noFallthroughCasesInSwitch: boolean,
    readonly exactOptionalPropertyTypes: boolean,
    readonly isolatedModules: boolean,
    readonly isolatedDeclarations: boolean,
    readonly verbatimModuleSyntax: boolean,
    readonly experimentalDecorators: boolean,
    readonly emitDecoratorMetadata: boolean,
    readonly allowSyntheticDefaultImports: boolean,
    readonly esModuleInterop: boolean,
    readonly allowJs: boolean,
    readonly checkJs: boolean,
    /** `ts.sys.useCaseSensitiveFileNames` */
    readonly useCaseSensitiveFileNames: boolean,
  ) {}

  static default(): Pinned<CompilerOptions> {
    "use inline";
    return new CompilerOptions(
      /* strictNullChecks */ false,
      /* strictFunctionTypes */ false,
      /* strictBindCallApply */ false,
      /* strictPropertyInitialization */ false,
      /* noImplicitAny */ false,
      /* noImplicitThis */ false,
      /* noImplicitReturns */ false,
      /* noImplicitOverride */ false,
      /* useUnknownInCatchVariables */ false,
      /* noUncheckedIndexedAccess */ false,
      /* noPropertyAccessFromIndexSignature */ false,
      /* noFallthroughCasesInSwitch */ false,
      /* exactOptionalPropertyTypes */ false,
      /* isolatedModules */ false,
      /* isolatedDeclarations */ false,
      /* verbatimModuleSyntax */ false,
      /* experimentalDecorators */ false,
      /* emitDecoratorMetadata */ false,
      /* allowSyntheticDefaultImports */ false,
      /* esModuleInterop */ false,
      /* allowJs */ false,
      /* checkJs */ false,
      /* useCaseSensitiveFileNames */ false,
    );
  }
}

export class OfNodeRef {
  static hashOne(self: NodeRef): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: NodeRef, other: NodeRef): boolean {
    "use inline";
    return self.eq(other);
  }
}
