"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, cut } from "../../../../rust/bytes.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, isSameList, pinned } from "../../../../rust/vec.ts";
import { ch, floatOf, int } from "dough";
import { immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { Held } from "../../../model/held.ts";
import "../../../model/rustc-hash.ts";
import { SYM_FLAGS_CLASS, SYM_FLAGS_INTERFACE } from "../../bind/index.ts";
import { aliasOfType, aliasSymbolOfType } from "../alias.ts";
import { declaredType, isInstantiating, typeFromNode } from "../decl.ts";
import { Enclosing } from "../enclosing-declaration.ts";
import {
  atoms as check_Atoms,
  baseOfLiteral,
  checkerFlags,
  checkerHir,
  checkerTypes,
  data,
  intern,
  isArray,
  isErrorType,
  isTuple,
} from "../index.ts";
import { instantiate } from "../instantiate.ts";
import {
  ALLOW_UNIQUE_ES_SYMBOL_TYPE,
  MULTILINE_OBJECT_LITERALS,
  NO_TRUNCATION,
  NO_TYPE_REDUCTION,
  USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE,
  USE_FULLY_QUALIFIED_TYPE,
  USE_STRUCTURAL_FALLBACK,
  USE_TYPE_OF_FUNCTION,
  WRITE_ARRAY_AS_GENERIC_TYPE,
  WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL,
  toValidUtf8,
  typeToStringWith,
} from "../print.ts";
import {
  baseConstraintOf,
  condCheck,
  condExtends,
  isAssignable,
  mappedKeys,
  mappedModifiersType,
  mappedNameType,
  mappedTemplate,
  mappedTypeParam,
} from "../relate.ts";
import { MANY, servicesExprOf, servicesList, servicesList2, servicesScopeAt } from "../services.ts";
import { KeyKind, type Services } from "./symbols.ts";
import {
  ELEMENT_FLAGS_REQUIRED,
  ELEMENT_FLAGS_VARIABLE,
  ELEMENT_FLAGS_VARIADIC,
  IndexInfoData,
  type LiteralValue,
  LiteralValueKind,
  NodeRef,
  OBJECT_FLAGS_ANONYMOUS,
  OBJECT_FLAGS_ARRAY_LITERAL,
  OBJECT_FLAGS_CLASS,
  OBJECT_FLAGS_EVOLVING_ARRAY,
  OBJECT_FLAGS_FRESH_LITERAL,
  OBJECT_FLAGS_INSTANTIATED,
  OBJECT_FLAGS_INSTANTIATION_EXPRESSION_TYPE,
  OBJECT_FLAGS_INTERFACE,
  OBJECT_FLAGS_JS_LITERAL,
  OBJECT_FLAGS_MAPPED,
  OBJECT_FLAGS_OBJECT_LITERAL,
  OBJECT_FLAGS_OBJECT_REST_TYPE,
  OBJECT_FLAGS_REFERENCE,
  OBJECT_FLAGS_REVERSE_MAPPED,
  OBJECT_FLAGS_SINGLE_SIGNATURE_TYPE,
  OBJECT_FLAGS_TUPLE,
  type ObjectFlags,
  Relation,
  SignatureKind,
  type Structure,
  StructureKind,
  type SymbolRef,
  TYPE_FORMAT_FLAGS_ALLOW_UNIQUE_ES_SYMBOL_TYPE,
  TYPE_FORMAT_FLAGS_MULTILINE_OBJECT_LITERALS,
  TYPE_FORMAT_FLAGS_NO_TRUNCATION,
  TYPE_FORMAT_FLAGS_NO_TYPE_REDUCTION,
  TYPE_FORMAT_FLAGS_USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE,
  TYPE_FORMAT_FLAGS_USE_FULLY_QUALIFIED_TYPE,
  TYPE_FORMAT_FLAGS_USE_STRUCTURAL_FALLBACK,
  TYPE_FORMAT_FLAGS_USE_TYPE_OF_FUNCTION,
  TYPE_FORMAT_FLAGS_WRITE_ARRAY_AS_GENERIC_TYPE,
  TYPE_FORMAT_FLAGS_WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL,
  TupleInfo,
  type TypeFlags,
  type TypeFormatFlags,
  TypeOp,
  TypeTest,
} from "./vocabulary.ts";
import {
  apparentType,
  baseTypes,
  checkerHasThisType,
  membersForIndexInfos,
  signatures as shapeSignatures,
  typeArguments,
} from "../shape.ts";
import { awaitedOrNone, getWidenedType, isArrayLike, isFreshObjectLiteralType, isObjectLiteralType } from "../symbols.ts";
import { EXPR_ID_NONE, type ExprId, type MemberId, TypeNodeKindTag } from "../../hir.ts";
import { memberIdToNode } from "../../node.ts";
import {
  BOOLEAN,
  ENUM_LITERAL,
  EnumValueKind,
  IndexInfo,
  Intrinsic,
  OBJECT_FLAGS_HAS_UNRESOLVED,
  OriginKind,
  type SigId,
  TF_UNION,
  TYPE_ID_BLANK,
  TYPE_PARAMETER,
  TypeDataKind,
  type TypeId,
} from "../../types.ts";
import { listDeref } from "../../util.ts";

export function servicesTypeFlags(self: Pinned<Services>, ty: TypeId): TypeFlags {
  return checkerFlags(self.c, ty) & 0x1fffffff;
}

/** typescript-eslint's `getTypeFlags`: for a union, the combined flags of its constituents. */
export function servicesFlagsOfConstituents(self: Pinned<Services>, ty: TypeId): TypeFlags {
  const flags = checkerFlags(self.c, ty);
  if ((flags & TF_UNION) === 0) return flags & 0x1fffffff;
  const types = servicesConstituents(self, ty);
  if (types.length > MANY) {
    const known = self.flagsOfMany.lookUp(ty);
    if (known !== undefined) {
      return known;
    }
  }
  let sum: u32 = 0;
  for (const type2 of types) sum = (sum | checkerFlags(self.c, type2)) >>> 0;
  const flags2 = sum & 0x1fffffff;
  if (types.length > MANY) self.flagsOfMany.insert(ty, flags2);
  return flags2;
}

/** `type.objectFlags`, derived from the type's data. */
export function servicesObjectFlags(self: Pinned<Services>, ty: TypeId): ObjectFlags {
  let flags: ObjectFlags = 0;
  const data2 = data(self.c, ty);
  switch (data2.it.kind) {
    case TypeDataKind.Ref: {
      const target = data2.it.target;
      const targetFlags = self.c.files.flags(target);
      if (checkerHasThisType(self.c, target)) flags = (flags | OBJECT_FLAGS_REFERENCE) >>> 0;
      if (declaredType(self.c, target) === ty) {
        if ((targetFlags & SYM_FLAGS_CLASS) !== 0) flags = (flags | OBJECT_FLAGS_CLASS) >>> 0;
        else if ((targetFlags & SYM_FLAGS_INTERFACE) !== 0) flags = (flags | OBJECT_FLAGS_INTERFACE) >>> 0;
      }
      if (checkerTypes(self.c).isArrayLiteral(ty)) flags = (flags | OBJECT_FLAGS_ARRAY_LITERAL) >>> 0;
      break;
    }
    case TypeDataKind.Tuple:
      flags = (flags | (OBJECT_FLAGS_REFERENCE | OBJECT_FLAGS_TUPLE)) >>> 0;
      if (checkerTypes(self.c).isArrayLiteral(ty)) flags = (flags | OBJECT_FLAGS_ARRAY_LITERAL) >>> 0;
      break;
    case TypeDataKind.Anon: {
      const { origin, mapper } = data2.it;
      flags = (flags | (origin.kind === OriginKind.Mapped ? OBJECT_FLAGS_MAPPED : OBJECT_FLAGS_ANONYMOUS)) >>> 0;
      if (isInstantiating(self.c, mapper)) flags = (flags | OBJECT_FLAGS_INSTANTIATED) >>> 0;
      if ((origin.kind === OriginKind.ObjectLiteral && origin.third) || (origin.kind === OriginKind.WidenedLiteral && origin.third))
        flags = (flags | OBJECT_FLAGS_JS_LITERAL) >>> 0;
      break;
    }
    case TypeDataKind.Fns: {
      const mapper = data2.it.mapper;
      flags = (flags | OBJECT_FLAGS_ANONYMOUS) >>> 0;
      if (isInstantiating(self.c, mapper)) flags = (flags | OBJECT_FLAGS_INSTANTIATED) >>> 0;
      break;
    }
    case TypeDataKind.Synth: {
      const shape = data2.it.value;
      flags = (flags | OBJECT_FLAGS_ANONYMOUS) >>> 0;
      if (shape.instantiationExpression !== null) flags = (flags | OBJECT_FLAGS_INSTANTIATION_EXPRESSION_TYPE) >>> 0;
      if (shape.isObjectRestType) flags = (flags | OBJECT_FLAGS_OBJECT_REST_TYPE) >>> 0;
      if (shape.isJsLiteral) flags = (flags | OBJECT_FLAGS_JS_LITERAL) >>> 0;
      if (shape.singleSignatureArguments !== null) flags = (flags | OBJECT_FLAGS_SINGLE_SIGNATURE_TYPE) >>> 0;
      if (isInstantiating(self.c, shape.mapper)) flags = (flags | OBJECT_FLAGS_INSTANTIATED) >>> 0;
      break;
    }
    case TypeDataKind.ReverseMapped:
      flags = (flags | (OBJECT_FLAGS_ANONYMOUS | OBJECT_FLAGS_REVERSE_MAPPED)) >>> 0;
      break;
    case TypeDataKind.EvolvingArray:
      flags = (flags | OBJECT_FLAGS_EVOLVING_ARRAY) >>> 0;
      break;
    default:
      return flags;
  }
  if (isObjectLiteralType(self.c, ty)) flags = (flags | OBJECT_FLAGS_OBJECT_LITERAL) >>> 0;
  if (isFreshObjectLiteralType(self.c, ty)) flags = (flags | OBJECT_FLAGS_FRESH_LITERAL) >>> 0;
  return flags;
}

/** `type.types` */
export function servicesConstituents(self: Pinned<Services>, ty: TypeId): Lasting<TypeId[]> {
  const data2 = data(self.c, ty);
  if (data2.it.kind === TypeDataKind.Union || data2.it.kind === TypeDataKind.Intersection) {
    const types = data2.it.value;
    return types;
  }
  return [];
}

export function servicesTypeArguments(self: Pinned<Services>, ty: TypeId): Lasting<TypeId[]> {
  "use inline";
  const data2 = data(self.c, ty);
  if (data2.it.kind === TypeDataKind.Ref || data2.it.kind === TypeDataKind.Tuple) return typeArguments(self.c, ty);
  return [];
}

/** True if `ty` is an enum's declared type, whose stored alias is the enum itself. */
function servicesIsEnumUnion(self: Pinned<Services>, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self.c, ty) & (TF_UNION | ENUM_LITERAL)) === (TF_UNION | ENUM_LITERAL);
}

/** `type.aliasSymbol`. For the declared type of an enum with several members, it's the enum. */
export function servicesAliasSymbol(self: Pinned<Services>, ty: TypeId): SymbolRef | null {
  // `getUnresolvedSymbolForEntityName`
  const data2 = data(self.c, ty);
  if (data2.it.kind === TypeDataKind.UnresolvedName) {
    const name = data2.it.name;
    const path = check_Atoms(self.c).bytes(name);
    const lastIndex = immutableLastIndexOfChar(path, ch("."));
    const last = lastIndex !== null ? cut(path, lastIndex + 1) : path;
    const lastIntern = check_Atoms(self.c).intern(last);
    return self.namedSymbol({ kind: KeyKind.Undeclared, value: name }, lastIntern);
  }
  const alias = aliasSymbolOfType(self.c, ty);
  if (alias === null) return null;
  return self.symbol(alias);
}

export function servicesAliasTypeArguments(self: Pinned<Services>, ty: TypeId): Lasting<TypeId[]> {
  if (servicesIsEnumUnion(self, ty)) return [];
  const data2 = data(self.c, ty);
  if (data2.it.kind === TypeDataKind.UnresolvedName) {
    const args = data2.it.args;
    return servicesList<TypeId>(self, args);
  }
  const alias = aliasOfType(self.c, ty);
  if (alias !== null) {
    const arguments_ = alias[1];
    return servicesList<TypeId>(self, arguments_.all());
  }
  return [];
}

export function servicesLiteralValue(self: Pinned<Services>, ty: TypeId): LiteralValue | null {
  const atoms = check_Atoms(self.c);
  const data2 = data(self.c, ty);
  switch (data2.it.kind) {
    case TypeDataKind.StringLit:
      return { kind: LiteralValueKind.String, value: atoms.bytes(data2.it.value) };
    case TypeDataKind.EnumLit:
      if (data2.it.value.kind === EnumValueKind.String) return { kind: LiteralValueKind.String, value: atoms.bytes(data2.it.value.value) };
      if (data2.it.value.kind === EnumValueKind.Number) {
        const bits = data2.it.value.value;
        return { kind: LiteralValueKind.Number, value: floatOf(bits) };
      }
      break;
    case TypeDataKind.NumberLit:
      return { kind: LiteralValueKind.Number, value: floatOf(data2.it.bits) };
    case TypeDataKind.BigIntLit: {
      const text = data2.it.text;
      return { kind: LiteralValueKind.BigInt, negative: data2.it.negative, base10: atoms.bytes(text) };
    }
  }
  return null;
}

export function servicesIntrinsicName(self: Pinned<Services>, ty: TypeId): string | null {
  const it = data(self.c, ty).it;
  switch (it.kind) {
    case TypeDataKind.Intrinsic: {
      const intrinsic = it.value;
      switch (intrinsic) {
        case Intrinsic.Any:
        case Intrinsic.Auto:
        case Intrinsic.Wildcard:
        case Intrinsic.NonInferrableAny:
          return "any";
        case Intrinsic.Error:
        case Intrinsic.Unresolved:
          return "error";
        case Intrinsic.IntrinsicMarker:
          return "intrinsic";
        case Intrinsic.Unknown:
          return "unknown";
        case Intrinsic.Never:
        case Intrinsic.SilentNever:
        case Intrinsic.UnreachableNever:
        case Intrinsic.ImplicitNever:
        case Intrinsic.UniqueLiteral:
          return "never";
        case Intrinsic.Void:
          return "void";
        case Intrinsic.Undefined:
        case Intrinsic.Missing:
        case Intrinsic.UndefinedWidening:
          return "undefined";
        case Intrinsic.Null:
        case Intrinsic.NullWidening:
          return "null";
        case Intrinsic.String:
          return "string";
        case Intrinsic.Number:
          return "number";
        case Intrinsic.BigInt:
          return "bigint";
        case Intrinsic.Symbol:
          return "symbol";
        default:
          return "object";
      }
    }
    case TypeDataKind.UnresolvedName:
      return "error";
    case TypeDataKind.BoolLit:
      if (it.value) return "true";
      if (!(it.value as boolean)) return "false";
      break;
  }
  if ((checkerFlags(self.c, ty) & BOOLEAN) !== 0) return "boolean";
  return null;
}

export function servicesTupleInfo(self: Pinned<Services>, ty: TypeId): TupleInfo | null {
  const data2 = data(self.c, ty);
  if (data2.it.kind !== TypeDataKind.Tuple) return null;
  const flags = data2.it.flags;
  const readonly = data2.it.readonly;
  const elementFlags = pinned(new Buf());
  elementFlags.reserve(flags.length);
  for (const flag of flags) elementFlags.push(int(flag.low & 255n) & 15 & 15);
  let count = 0;
  for (const item of elementFlags.bytes()) {
    if ((item & (ELEMENT_FLAGS_REQUIRED | ELEMENT_FLAGS_VARIADIC)) === 0) continue;
    count++;
  }
  const minLength = count >>> 0;
  const fixedLength =
    (positionFrom(0, elementFlags.length, i => (elementFlags.room[i] & ELEMENT_FLAGS_VARIABLE) !== 0) ?? elementFlags.length) >>> 0;
  let combinedFlags: u8 = 0;
  for (const item of elementFlags.bytes()) combinedFlags |= item;
  return new TupleInfo(servicesList2(self, elementFlags.bytes()), minLength, fixedLength, combinedFlags, readonly);
}

export function servicesStructure(self: Pinned<Services>, ty: TypeId): Structure {
  const data2 = data(self.c, ty);
  switch (data2.it.kind) {
    case TypeDataKind.Cond: {
      const { file, node } = data2.it;
      const kind = checkerHir(self.c, file).types[node].kind;
      if (kind.kind !== TypeNodeKindTag.Cond) return { kind: StructureKind.Other };
      const { check_, yes, no } = kind;
      // `root.isDistributive`: the check type is written as a naked type parameter.
      const declared = typeFromNode(self.c, file, check_);
      const isDistributive = (checkerFlags(self.c, declared) & TYPE_PARAMETER) !== 0;
      const check = condCheck(self.c, ty);
      const extends_ = condExtends(self.c, ty);
      const rootTrueType = typeFromNode(self.c, file, yes);
      const rootFalseType = typeFromNode(self.c, file, no);
      return { kind: StructureKind.Conditional, check_: check, extends_, isDistributive, rootTrueType, rootFalseType };
    }
    case TypeDataKind.IndexedAccess:
      return { kind: StructureKind.IndexedAccess, object: data2.it.obj, index: data2.it.index };
    case TypeDataKind.Keyof:
      return { kind: StructureKind.Index, ty: data2.it.value };
    case TypeDataKind.Anon:
      if (data2.it.origin.kind === OriginKind.Mapped) {
        const { first: file, second: node } = data2.it.origin;
        const kind = checkerHir(self.c, file).types[node].kind;
        if (kind.kind !== TypeNodeKindTag.Mapped) return { kind: StructureKind.Other };
        const mapped = kind.value;
        const list2 = checkerHir(self.c, file).mapped;
        const mapped2 = (list2 !== null ? list2.all() : [])[mapped];
        return {
          kind: StructureKind.Mapped,
          typeParameter: mappedTypeParam(self.c, ty),
          constraint: mappedKeys(self.c, ty),
          nameType: mappedNameType(self.c, ty),
          template: mappedTemplate(self.c, ty),
          readonly: mapped2.readonly,
          optional: mapped2.optional,
        };
      }
      break;
    case TypeDataKind.Template: {
      const texts = data2.it.texts;
      const types = data2.it.types;
      const atoms = check_Atoms(self.c);
      const texts2 = pinned(new Vec<Bytes>(64));
      texts2.reserve(texts.length);
      for (const text of texts) texts2.push(atoms.bytes(text));
      return {
        kind: StructureKind.TemplateLiteral,
        texts: servicesList<Bytes>(self, texts2.all()),
        types: servicesList<TypeId>(self, types),
      };
    }
    case TypeDataKind.StringMapping:
      return { kind: StructureKind.StringMapping, ty: data2.it.ty };
  }
  return { kind: StructureKind.Other };
}

export function servicesTypeOp(self: Pinned<Services>, op: TypeOp, ty: TypeId): TypeId | null {
  if (servicesConstituents(self, ty).length <= MANY) return servicesTypeOpUncached(self, op, ty);
  const known = self.opsOnMany.lookUp([op, ty]);
  if (known !== undefined) {
    return known;
  }
  const found = servicesTypeOpUncached(self, op, ty);
  self.opsOnMany.insert_2([op, ty], found);
  return found;
}

function servicesTypeOpUncached(self: Pinned<Services>, op: TypeOp, ty: TypeId): TypeId | null {
  const c = self.c;
  switch (op) {
    case TypeOp.Apparent:
      return apparentType(c, ty);
    case TypeOp.BaseConstraint:
      return baseConstraintOf(c, ty);
    case TypeOp.Awaited:
      return awaitedOrNone(c, ty);
    case TypeOp.Widened:
      return getWidenedType(c, ty);
    case TypeOp.BaseTypeOfLiteral:
      return baseOfLiteral(c, ty);
    case TypeOp.NonNullable:
      return c.nonNullable(ty);
    case TypeOp.Target: {
      const data2 = data(c, ty);
      if (data2.it.kind === TypeDataKind.Ref) return declaredType(c, data2.it.target);
      if (data2.it.kind === TypeDataKind.Tuple) return ty;
      return null;
    }
    case TypeOp.ThisType: {
      const again = data(c, ty);
      const it = again.it;
      if (it.kind === TypeDataKind.Ref && checkerHasThisType(c, it.target)) {
        return intern(c, new Held({ kind: TypeDataKind.ThisParam, value: it.target }));
      }
      return null;
    }
    default:
      return mappedModifiersType(c, ty);
  }
}

export function servicesTypeTest(self: Pinned<Services>, test: TypeTest, ty: TypeId): boolean {
  const c = self.c;
  switch (test) {
    case TypeTest.Array:
      return isArray(c, ty);
    case TypeTest.Tuple:
      return isTuple(c, ty);
    case TypeTest.ArrayLike:
      return isArrayLike(c, ty);
    case TypeTest.Error:
      return isErrorType(c, ty);
    case TypeTest.Unresolved:
      return ty === TYPE_ID_BLANK || (checkerTypes(c).objectFlags(ty) & OBJECT_FLAGS_HAS_UNRESOLVED) === OBJECT_FLAGS_HAS_UNRESOLVED;
    default: {
      const data2 = data(c, ty);
      return (data2.it.kind === TypeDataKind.Ref || data2.it.kind === TypeDataKind.Tuple) && checkerTypes(c).deferred(ty) === null;
    }
  }
}

export function servicesIsRelated(self: Pinned<Services>, relation: Relation, source: TypeId, target: TypeId): boolean {
  if (relation === Relation.Assignable) return isAssignable(self.c, source, target);
  const data2 = data(self.c, source);
  const data3 = data(self.c, target);
  if (data2.it.kind === TypeDataKind.Tuple && data3.it.kind === TypeDataKind.Tuple) {
    const a = data2.it.flags;
    const aIsReadonly = data2.it.readonly;
    const b = data3.it.flags;
    const bIsReadonly = data3.it.readonly;
    return aIsReadonly === bIsReadonly && isSameList(a, b, (x, y) => x.equals(y));
  }
  return false;
}

/** `getBaseTypes`, which is only defined for the declared type of a class or interface. */
export function servicesBaseTypes(self: Pinned<Services>, ty: TypeId): Lasting<TypeId[]> {
  const data2 = data(self.c, ty);
  if (data2.it.kind !== TypeDataKind.Ref) return [];
  const target = data2.it.target;
  if (declaredType(self.c, target) !== ty) return [];
  const bases = baseTypes(self.c, target);
  return servicesList<TypeId>(self, listDeref(bases));
}

export function servicesIndexInfosOfType(self: Pinned<Services>, ty: TypeId): Lasting<IndexInfoData[]> {
  const members = membersForIndexInfos(self.c, ty);
  if (members === null) return [];
  const infos = pinned(new Vec<IndexInfoData>(64));
  for (const info of members.indexInfos()) {
    const value = instantiate(self.c, info.value, members.mapper);
    infos.push(
      servicesIndexInfo(self, new IndexInfo(info.key, value, info.readonly, info.isEnumNumberIndexInfo, info.declaration, info.components)),
    );
  }
  return servicesList(self, infos.all());
}

function servicesIndexInfo(self: Pinned<Services>, info: IndexInfo): IndexInfoData {
  const { key: x, value: x2, readonly: x3 } = info;
  const declaration = info.declaration;
  const nodeRef =
    declaration !== null
      ? new NodeRef(declaration[0], checkerHir(self.c, declaration[0]).node<MemberId>(declaration[1], memberIdToNode))
      : null;
  return new IndexInfoData(/* keyType */ x, /* ty */ x2, /* isReadonly */ x3, /* declaration */ nodeRef);
}

export function servicesSignaturesOfType(self: Pinned<Services>, ty: TypeId, kind: SignatureKind): Lasting<SigId[]> {
  const known = self.manySignatures.lookUp([ty, kind]);
  if (known !== undefined) {
    return known;
  }
  const signatures = shapeSignatures(self.c, ty, kind === SignatureKind.Construct);
  const signatures2 = servicesList(self, listDeref<SigId>(signatures));
  if (signatures2.length > MANY) self.manySignatures.insertLasting([ty, kind], signatures2);
  return signatures2;
}

export function servicesTypeToString(self: Pinned<Services>, ty: TypeId, enclosing: NodeRef | null, flags: TypeFormatFlags): Buf {
  let sum: u32 = 0;
  for (const item of FLAGS) {
    const other = item[0];
    if ((flags & other) >>> 0 !== other) continue;
    sum = (sum | item[1]) >>> 0;
  }
  let enclosing2: [Enclosing, ExprId] | null;
  if (enclosing !== null) {
    const f = (node: NodeRef): [Enclosing, ExprId] | null => {
      const scope = servicesScopeAt(self, node);
      if (scope === null) return null;
      return [Enclosing.atScope(node.file, scope), servicesExprOf(self, node) ?? EXPR_ID_NONE];
    };
    enclosing2 = f(enclosing);
  } else {
    enclosing2 = null;
  }
  return toValidUtf8(typeToStringWith(self.c, ty, enclosing2, sum));
}

const FLAGS: Lasting<[TypeFormatFlags, u32][]> = [
  [TYPE_FORMAT_FLAGS_NO_TRUNCATION, NO_TRUNCATION],
  [TYPE_FORMAT_FLAGS_WRITE_ARRAY_AS_GENERIC_TYPE, WRITE_ARRAY_AS_GENERIC_TYPE],
  [TYPE_FORMAT_FLAGS_USE_STRUCTURAL_FALLBACK, USE_STRUCTURAL_FALLBACK],
  [TYPE_FORMAT_FLAGS_USE_FULLY_QUALIFIED_TYPE, USE_FULLY_QUALIFIED_TYPE],
  [TYPE_FORMAT_FLAGS_MULTILINE_OBJECT_LITERALS, MULTILINE_OBJECT_LITERALS],
  [TYPE_FORMAT_FLAGS_WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL, WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL],
  [TYPE_FORMAT_FLAGS_USE_TYPE_OF_FUNCTION, USE_TYPE_OF_FUNCTION],
  [TYPE_FORMAT_FLAGS_USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE, USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE],
  [TYPE_FORMAT_FLAGS_NO_TYPE_REDUCTION, NO_TYPE_REDUCTION],
  [TYPE_FORMAT_FLAGS_ALLOW_UNIQUE_ES_SYMBOL_TYPE, ALLOW_UNIQUE_ES_SYMBOL_TYPE],
];
