"use on demand";
"use among threads";
import { bytesOf16, bytesOf64, zeros } from "../../rust/buf.ts";
import { type Bytes, cut, isSame } from "../../rust/bytes.ts";
import { Ref, caught, orderOf, unreachable } from "../../rust/core.ts";
import { maxU64, usizeOfInt } from "../../rust/integers.ts";
import { ThrownUsize, allFrom, at5 } from "../../rust/lists.ts";
import { identityOf } from "../../rust/pointers.ts";
import { recordsOf } from "../../rust/records.ts";
import { Absent } from "../../rust/system.ts";
import { fullFence } from "../../rust/threads.ts";
import { Vec, isSameList, pinned, roomy, searchBy, vecCopied } from "../../rust/vec.ts";
import { Wide, bytesOf128 } from "../../rust/wide.ts";
import { Ordered, Relaxed, bitOf, copyOver, int, load32, load64, subarray, u64, wrapU64 } from "dough";
import {
  HashIndex,
  LOCAL,
  ThrownVacancy,
  TypesByAtom,
  WindowedSlots,
  fxHash,
  isLocalNumber,
  sharedSortBy,
  spreadInWindow,
  spreadInWindow_SigData,
  spreadOf,
  windowOfAtom,
  windowOfFileIndex,
  windowOfHash,
  windowOfHash_SigData,
  windowOfHashed,
  windowOfMapper as semaUtilWindowOfMapper,
  windowOfType,
} from "../ahead.ts";
import {
  arenaBoxCopyFromSliceIn,
  arenaBoxCopyFromSliceIn2,
  arenaBoxEmpty,
  arenaBoxFrom_134,
  arenaBoxHash,
  arenaBoxNewIn,
  babyVecHash,
} from "../bun-alloc/index.ts";
import {
  atomAtomsEq,
  atomAtomsHash,
  atomEq,
  boolHash,
  boolHash2,
  boxTypesTypeIdsHash,
  discriminantHeldHeldTypeDataHash,
  discriminantHeldTypeDataHash,
  elemFlagssEq,
  elemFlagssHash,
  indexComponentsHash,
  parts2Eq,
  partsHashOne,
  sigIdsHash,
  sigParamsEq,
  sigParamsHash,
  typeKeyAndOptionProvenanceKeyHash,
  typesPropsEq,
  typesPropsHash,
  u128Hash,
  u16Hash,
  u32Hash,
  u32Hash2,
  u64Hash,
  u64Hash2,
  u8Hash,
  u8Hash2,
  usizeHash,
  usizeHash2,
} from "../common/answers.ts";
import {
  ownCloneIn,
  ownHash2,
  ownVisit,
  ownVisit_2,
  ownVisit_3,
  ownVisit_4,
  ownWrite_2,
  ownWrite_3,
  ownWrite_4,
  throughhash2_void,
} from "../common/traits.ts";
import { alloc } from "../model/alloc/mimalloc-arena.ts";
import { CreatedType, Held } from "../model/held.ts";
import { FxHasher, fxBuildHasherBuildHasher } from "../model/rustc-hash.ts";
import {
  Segmented,
  Segmented2,
  segmentedWrite_MapperRecordAtomicU32Session,
  segmentedWrite_MapperRecordCellU32MimallocArena,
  segmentedWrite_SigDataAtomicU32Session,
  segmentedWrite_SigDataCellU32MimallocArena,
} from "../model/sema/util/memory.ts";
import { sortByU32 } from "../model/sort-by-number.ts";
import type { HashMap } from "../model/std/collections/hash/map.ts";
import { ATOM_NONE, type Interner, type SemaAtom, atomIsNone, atomIsOwn, atomIsSome, hashOf } from "./atom.ts";
import type { SymbolId } from "./bind/index.ts";
import type { Predicate } from "./check/decl.ts";
import type { Mentioned as Check_Mentioned } from "./check/index.ts";
import type { CachedMembers, Resolved } from "./check/shape.ts";
import type { ExprId, FnId, MemberId, ParamId, PropId, TypeNodeId, TypeParamId } from "./hir.ts";
import type { Vacancy } from "./local.ts";
import { type FileId, Sym, symVisit_KeyWriter, symVisit_Ranking } from "./program.ts";
import type { Session } from "./session.ts";
import type { UtilWindow } from "./util.ts";
import { AppendVec, type Placeholder, Placeholders, placeholdersTakeFirst } from "./util/memory.ts";
import { GuardedBy3 } from "../threading/guarded.ts";
import { Strip } from "../../rust/shelves.ts";
import type { T } from "../ast/lexer-tables.ts";

const CLASS_OF_TYPE_TABLE: Inline<Lasting<usize[]>, 27> = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 2, 3, 4, 4, 5, 5, 5, 5, 6, 6, 6, 0, 0, 0];

const FLAGS_OF_TABLE_2: Inline<Lasting<u32[]>, 24> = [
  1, 1, 1, 1, 2, 262144, 262144, 262144, 262144, 262144, 16, 4, 4, 4, 8, 8, 32, 64, 128, 512, 131072, 1, 1, 1,
];

export const TYPE_ID_FALSE: TypeId = 15;

export const TYPE_ID_TRUE: TypeId = 16;

const NEW_IN_TABLE: Lasting<u32[]> = [TYPE_ID_FALSE, TYPE_ID_TRUE];

function equalsIndexComponent(indexComponent: IndexComponent, indexComponent2: IndexComponent): boolean {
  switch (indexComponent.kind) {
    case IndexComponentKind.Property:
      return (
        indexComponent2.kind === IndexComponentKind.Property &&
        indexComponent.first === indexComponent2.first &&
        indexComponent.second === indexComponent2.second
      );
    case IndexComponentKind.Member:
      return (
        indexComponent2.kind === IndexComponentKind.Member &&
        indexComponent.first === indexComponent2.first &&
        indexComponent.second === indexComponent2.second
      );
  }
}

export function equalsInstantiationExpression(
  instantiationExpression: InstantiationExpression,
  instantiationExpression2: InstantiationExpression,
): boolean {
  switch (instantiationExpression.kind) {
    case InstantiationExpressionKind.Expr:
      return (
        instantiationExpression2.kind === InstantiationExpressionKind.Expr &&
        instantiationExpression.first === instantiationExpression2.first &&
        instantiationExpression.second === instantiationExpression2.second
      );
    case InstantiationExpressionKind.TypeNode:
      return (
        instantiationExpression2.kind === InstantiationExpressionKind.TypeNode &&
        instantiationExpression.first === instantiationExpression2.first &&
        instantiationExpression.second === instantiationExpression2.second
      );
  }
}

function equalsMarker(marker: Marker, marker2: Marker): boolean {
  switch (marker.kind) {
    case MarkerKind.Super:
      return marker2.kind === MarkerKind.Super;
    case MarkerKind.Sub:
      return marker2.kind === MarkerKind.Sub;
    case MarkerKind.Other:
      return marker2.kind === MarkerKind.Other;
    case MarkerKind.SuperForCheck:
      return marker2.kind === MarkerKind.SuperForCheck;
    case MarkerKind.SubForCheck:
      return marker2.kind === MarkerKind.SubForCheck;
    case MarkerKind.Restrictive:
      return marker2.kind === MarkerKind.Restrictive && marker.value === marker2.value;
    case MarkerKind.TupleElement:
      return marker2.kind === MarkerKind.TupleElement && marker.value === marker2.value;
    case MarkerKind.TupleThis:
      return marker2.kind === MarkerKind.TupleThis;
  }
}

function equalsObjectLiteralCheck(objectLiteralCheck: ObjectLiteralCheck, objectLiteralCheck2: ObjectLiteralCheck): boolean {
  switch (objectLiteralCheck.kind) {
    case ObjectLiteralCheckKind.ForParent:
      return objectLiteralCheck2.kind === ObjectLiteralCheckKind.ForParent;
    case ObjectLiteralCheckKind.ForAssignmentDeclaration:
      return objectLiteralCheck2.kind === ObjectLiteralCheckKind.ForAssignmentDeclaration;
    case ObjectLiteralCheckKind.ForThis:
      return objectLiteralCheck2.kind === ObjectLiteralCheckKind.ForThis;
    case ObjectLiteralCheckKind.ForThisParameter:
      return objectLiteralCheck2.kind === ObjectLiteralCheckKind.ForThisParameter && objectLiteralCheck.value === objectLiteralCheck2.value;
  }
}

export function equalsPropSource(propSource: PropSource, propSource2: PropSource): boolean {
  switch (propSource.kind) {
    case PropSourceKind.Type:
      return propSource2.kind === PropSourceKind.Type && propSource.value === propSource2.value;
    case PropSourceKind.Literal:
      return (
        propSource2.kind === PropSourceKind.Literal && propSource.first === propSource2.first && propSource.second === propSource2.second
      );
    case PropSourceKind.Symbol:
      return propSource2.kind === PropSourceKind.Symbol && propSource.value.equals(propSource2.value);
    case PropSourceKind.Intersected:
      return (
        propSource2.kind === PropSourceKind.Intersected &&
        propSource.first === propSource2.first &&
        typesPropsEq(propSource.second, propSource2.second)
      );
    case PropSourceKind.Mapped:
      return (
        propSource2.kind === PropSourceKind.Mapped &&
        propSource.first === propSource2.first &&
        propSource.second === propSource2.second &&
        (propSource.third === null || propSource2.third === null
          ? propSource.third === null && propSource2.third === null
          : typesPropsEq(propSource.third, propSource2.third))
      );
    case PropSourceKind.Copy:
      return (
        propSource2.kind === PropSourceKind.Copy &&
        propSource.first === propSource2.first &&
        typesPropsEq(propSource.second, propSource2.second) &&
        propSource.third === propSource2.third
      );
    case PropSourceKind.ReverseMapped:
      return (
        propSource2.kind === PropSourceKind.ReverseMapped &&
        propSource.first === propSource2.first &&
        typesPropsEq(propSource.second, propSource2.second)
      );
  }
}

function equalsSigData(sigData: SigData, sigData2: SigData): boolean {
  switch (sigData.kind) {
    case SigDataKind.Decl:
      return (
        sigData2.kind === SigDataKind.Decl &&
        sigData.file === sigData2.file &&
        sigData.func === sigData2.func &&
        sigData.mapper === sigData2.mapper
      );
    case SigDataKind.DefaultConstruct:
      return (
        sigData2.kind === SigDataKind.DefaultConstruct &&
        sigData.class_.equals(sigData2.class_) &&
        sigData.base === sigData2.base &&
        sigData.mapper === sigData2.mapper
      );
    case SigDataKind.Construct:
      return (
        sigData2.kind === SigDataKind.Construct &&
        sigData.class_.equals(sigData2.class_) &&
        sigData.file === sigData2.file &&
        sigData.func === sigData2.func &&
        sigData.mapper === sigData2.mapper
      );
    case SigDataKind.Synth:
      return sigData2.kind === SigDataKind.Synth && sigData.value.equals(sigData2.value);
    case SigDataKind.WithReturn:
      return sigData2.kind === SigDataKind.WithReturn && sigData.sig === sigData2.sig && sigData.ret === sigData2.ret;
  }
}

export function equalsTypeData(typeData: TypeData, typeData2: TypeData): boolean {
  switch (typeData.kind) {
    case TypeDataKind.Intrinsic:
      return typeData2.kind === TypeDataKind.Intrinsic && typeData.value === typeData2.value;
    case TypeDataKind.UnresolvedName:
      return (
        typeData2.kind === TypeDataKind.UnresolvedName && typeData.name === typeData2.name && atomAtomsEq(typeData.args, typeData2.args)
      );
    case TypeDataKind.StringLit:
      return typeData2.kind === TypeDataKind.StringLit && typeData.value === typeData2.value && typeData.fresh === typeData2.fresh;
    case TypeDataKind.NumberLit:
      return typeData2.kind === TypeDataKind.NumberLit && typeData.bits === typeData2.bits && typeData.fresh === typeData2.fresh;
    case TypeDataKind.BigIntLit:
      return (
        typeData2.kind === TypeDataKind.BigIntLit &&
        typeData.text === typeData2.text &&
        typeData.negative === typeData2.negative &&
        typeData.fresh === typeData2.fresh
      );
    case TypeDataKind.BoolLit:
      return typeData2.kind === TypeDataKind.BoolLit && typeData.value === typeData2.value && typeData.fresh === typeData2.fresh;
    case TypeDataKind.EnumLit:
      return (
        typeData2.kind === TypeDataKind.EnumLit &&
        typeData.member.equals(typeData2.member) &&
        equalsEnumValue(typeData.value, typeData2.value) &&
        typeData.fresh === typeData2.fresh
      );
    case TypeDataKind.Enum:
      return typeData2.kind === TypeDataKind.Enum && typeData.symbol.equals(typeData2.symbol) && typeData.fresh === typeData2.fresh;
    case TypeDataKind.EvolvingArray:
      return typeData2.kind === TypeDataKind.EvolvingArray && typeData.value === typeData2.value;
    case TypeDataKind.UniqueSymbol:
      return (
        typeData2.kind === TypeDataKind.UniqueSymbol &&
        equalsUniqueSymbolDeclaration(typeData.symbol, typeData2.symbol) &&
        typeData.name === typeData2.name
      );
    case TypeDataKind.TypeParam:
      return (
        typeData2.kind === TypeDataKind.TypeParam &&
        typeData.first === typeData2.first &&
        typeData.second === typeData2.second &&
        typeData.third === typeData2.third
      );
    case TypeDataKind.ThisParam:
      return typeData2.kind === TypeDataKind.ThisParam && typeData.value.equals(typeData2.value);
    case TypeDataKind.Marker:
      return typeData2.kind === TypeDataKind.Marker && equalsMarker(typeData.value, typeData2.value);
    case TypeDataKind.Union:
      return typeData2.kind === TypeDataKind.Union && isSameList<u32>(typeData.value, typeData2.value, (x, y) => x === y);
    case TypeDataKind.Intersection:
      return typeData2.kind === TypeDataKind.Intersection && isSameList<u32>(typeData.value, typeData2.value, (x, y) => x === y);
    case TypeDataKind.Ref:
      return (
        typeData2.kind === TypeDataKind.Ref &&
        typeData.target.equals(typeData2.target) &&
        equalsTypeArguments(typeData.args, typeData2.args)
      );
    case TypeDataKind.Tuple:
      return (
        typeData2.kind === TypeDataKind.Tuple &&
        equalsTypeArguments(typeData.elems, typeData2.elems) &&
        elemFlagssEq(typeData.flags, typeData2.flags) &&
        typeData.readonly === typeData2.readonly
      );
    case TypeDataKind.Anon:
      return (
        typeData2.kind === TypeDataKind.Anon && equalsOrigin(typeData.origin, typeData2.origin) && typeData.mapper === typeData2.mapper
      );
    case TypeDataKind.Fns:
      return (
        typeData2.kind === TypeDataKind.Fns &&
        isSameList<[u32, u32]>(typeData.decls, typeData2.decls, (x, y) => x[0] === y[0] && x[1] === y[1]) &&
        typeData.mapper === typeData2.mapper
      );
    case TypeDataKind.Synth:
      return typeData2.kind === TypeDataKind.Synth && typeData.value.eq(typeData2.value);
    case TypeDataKind.ReverseMapped:
      return (
        typeData2.kind === TypeDataKind.ReverseMapped &&
        typeData.source === typeData2.source &&
        typeData.mapped === typeData2.mapped &&
        typeData.of === typeData2.of
      );
    case TypeDataKind.Cond:
      return (
        typeData2.kind === TypeDataKind.Cond &&
        typeData.file === typeData2.file &&
        typeData.node === typeData2.node &&
        typeData.mapper === typeData2.mapper &&
        typeData.distributedOver === typeData2.distributedOver &&
        typeData.forConstraint === typeData2.forConstraint
      );
    case TypeDataKind.IndexedAccess:
      return (
        typeData2.kind === TypeDataKind.IndexedAccess &&
        typeData.obj === typeData2.obj &&
        typeData.index === typeData2.index &&
        typeData.undefined_ === typeData2.undefined_
      );
    case TypeDataKind.Keyof:
      return typeData2.kind === TypeDataKind.Keyof && typeData.value === typeData2.value;
    case TypeDataKind.Substitution:
      return (
        typeData2.kind === TypeDataKind.Substitution && typeData.base === typeData2.base && typeData.constraint === typeData2.constraint
      );
    case TypeDataKind.Template:
      return (
        typeData2.kind === TypeDataKind.Template &&
        atomAtomsEq(typeData.texts, typeData2.texts) &&
        atomAtomsEq(typeData.types, typeData2.types)
      );
    case TypeDataKind.StringMapping:
      return typeData2.kind === TypeDataKind.StringMapping && typeData.what === typeData2.what && typeData.ty === typeData2.ty;
  }
}

export function equalsEnumValue(enumValue: EnumValue, enumValue2: EnumValue): boolean {
  switch (enumValue.kind) {
    case EnumValueKind.String:
      return enumValue2.kind === EnumValueKind.String && enumValue.value === enumValue2.value;
    case EnumValueKind.Number:
      return enumValue2.kind === EnumValueKind.Number && enumValue.value === enumValue2.value;
  }
}

export function equalsOrigin(origin: Origin, origin2: Origin): boolean {
  switch (origin.kind) {
    case OriginKind.TypeLiteral:
      return origin2.kind === OriginKind.TypeLiteral && origin.first === origin2.first && origin.second === origin2.second;
    case OriginKind.Mapped:
      return origin2.kind === OriginKind.Mapped && origin.first === origin2.first && origin.second === origin2.second;
    case OriginKind.ObjectLiteral:
      return (
        origin2.kind === OriginKind.ObjectLiteral &&
        origin.first === origin2.first &&
        origin.second === origin2.second &&
        origin.third === origin2.third &&
        origin.part3 === origin2.part3 &&
        equalsObjectLiteralCheck(origin.part4, origin2.part4) &&
        origin.part5 === origin2.part5 &&
        origin.part6 === origin2.part6
      );
    case OriginKind.WidenedLiteral:
      return (
        origin2.kind === OriginKind.WidenedLiteral &&
        origin.first === origin2.first &&
        origin.second === origin2.second &&
        origin.third === origin2.third &&
        origin.part3 === origin2.part3 &&
        equalsObjectLiteralCheck(origin.part4, origin2.part4) &&
        origin.part5 === origin2.part5
      );
    case OriginKind.ClassStatic:
      return origin2.kind === OriginKind.ClassStatic && origin.value.equals(origin2.value);
    case OriginKind.Function:
      return origin2.kind === OriginKind.Function && origin.value.equals(origin2.value);
    case OriginKind.EnumObject:
      return origin2.kind === OriginKind.EnumObject && origin.value.equals(origin2.value);
    case OriginKind.Module:
      return origin2.kind === OriginKind.Module && origin.value.equals(origin2.value);
    case OriginKind.Namespace:
      return (
        origin2.kind === OriginKind.Namespace &&
        origin.module.equals(origin2.module) &&
        origin.withDefault === origin2.withDefault &&
        origin.isDefaultOnly === origin2.isDefaultOnly &&
        origin.originatingImport.equals(origin2.originatingImport)
      );
    case OriginKind.GlobalThis:
      return origin2.kind === OriginKind.GlobalThis;
  }
}

function equalsTypeArguments(typeArguments: TypeArguments, typeArguments2: TypeArguments): boolean {
  switch (typeArguments.kind) {
    case TypeArgumentsKind.Given:
      return (
        typeArguments2.kind === TypeArgumentsKind.Given && isSameList<u32>(typeArguments.value, typeArguments2.value, (x, y) => x === y)
      );
    case TypeArgumentsKind.Deferred:
      return typeArguments2.kind === TypeArgumentsKind.Deferred && typeArguments.value.equals(typeArguments2.value);
  }
}

function equalsUnionOrigin(unionOrigin: UnionOrigin, unionOrigin2: UnionOrigin): boolean {
  switch (unionOrigin.kind) {
    case UnionOriginKind.None:
      return unionOrigin2.kind === UnionOriginKind.None;
    case UnionOriginKind.Union:
      return unionOrigin2.kind === UnionOriginKind.Union && atomAtomsEq(unionOrigin.value, unionOrigin2.value);
    case UnionOriginKind.Intersection:
      return unionOrigin2.kind === UnionOriginKind.Intersection && atomAtomsEq(unionOrigin.value, unionOrigin2.value);
    case UnionOriginKind.Keyof:
      return unionOrigin2.kind === UnionOriginKind.Keyof && unionOrigin.value === unionOrigin2.value;
  }
}

export function equalsUniqueSymbolDeclaration(
  uniqueSymbolDeclaration: UniqueSymbolDeclaration,
  uniqueSymbolDeclaration2: UniqueSymbolDeclaration,
): boolean {
  switch (uniqueSymbolDeclaration.kind) {
    case UniqueSymbolDeclarationKind.Variable:
      return (
        uniqueSymbolDeclaration2.kind === UniqueSymbolDeclarationKind.Variable &&
        uniqueSymbolDeclaration.value.equals(uniqueSymbolDeclaration2.value)
      );
    case UniqueSymbolDeclarationKind.Member:
      return (
        uniqueSymbolDeclaration2.kind === UniqueSymbolDeclarationKind.Member &&
        uniqueSymbolDeclaration.first === uniqueSymbolDeclaration2.first &&
        uniqueSymbolDeclaration.second === uniqueSymbolDeclaration2.second
      );
    case UniqueSymbolDeclarationKind.SymbolConstructor:
      return uniqueSymbolDeclaration2.kind === UniqueSymbolDeclarationKind.SymbolConstructor;
  }
}

export function getArgsOfTypeData(typeData: TypeData): TypeArguments {
  switch (typeData.kind) {
    case TypeDataKind.Ref:
      return typeData.args;
    default:
      unreachable();
  }
}

export function getBitsOfTypeData(typeData: TypeData): u64 {
  switch (typeData.kind) {
    case TypeDataKind.NumberLit:
      return typeData.bits;
    default:
      unreachable();
  }
}

export function getElemsOfTypeData(typeData: TypeData): TypeArguments {
  switch (typeData.kind) {
    case TypeDataKind.Tuple:
      return typeData.elems;
    default:
      unreachable();
  }
}

export function getFileOfTypeData(typeData: TypeData): u32 {
  switch (typeData.kind) {
    case TypeDataKind.Cond:
      return typeData.file;
    default:
      unreachable();
  }
}

export function getFirstOfPropSource(propSource: PropSource): u32 {
  switch (propSource.kind) {
    case PropSourceKind.Literal:
    case PropSourceKind.Intersected:
    case PropSourceKind.Mapped:
    case PropSourceKind.Copy:
    case PropSourceKind.ReverseMapped:
      return propSource.first;
    default:
      unreachable();
  }
}

export function getFirstOfOrigin(origin: Origin): u32 {
  switch (origin.kind) {
    case OriginKind.TypeLiteral:
    case OriginKind.Mapped:
    case OriginKind.ObjectLiteral:
    case OriginKind.WidenedLiteral:
      return origin.first;
    default:
      unreachable();
  }
}

function getIsBoundOfDestination(destination: Destination): boolean {
  switch (destination.kind) {
    case DestinationKind.Own:
      return destination.isBound;
    default:
      unreachable();
  }
}

export function getMapperOfTypeData(typeData: TypeData): u32 {
  switch (typeData.kind) {
    case TypeDataKind.Anon:
    case TypeDataKind.Fns:
    case TypeDataKind.Cond:
      return typeData.mapper;
    default:
      unreachable();
  }
}

export function getNameOfTypeData(typeData: TypeData): u32 {
  switch (typeData.kind) {
    case TypeDataKind.UnresolvedName:
    case TypeDataKind.UniqueSymbol:
      return typeData.name;
    default:
      unreachable();
  }
}

export function getNodeOfTypeData(typeData: TypeData): u32 {
  switch (typeData.kind) {
    case TypeDataKind.Cond:
      return typeData.node;
    default:
      unreachable();
  }
}

export function getOriginOfTypeData(typeData: TypeData): Origin {
  switch (typeData.kind) {
    case TypeDataKind.Anon:
      return typeData.origin;
    default:
      unreachable();
  }
}

export function getSecondOfOrigin(origin: Origin): u32 {
  switch (origin.kind) {
    case OriginKind.TypeLiteral:
    case OriginKind.Mapped:
    case OriginKind.ObjectLiteral:
    case OriginKind.WidenedLiteral:
      return origin.second;
    default:
      unreachable();
  }
}

export function getTyOfTypeData(typeData: TypeData): u32 {
  switch (typeData.kind) {
    case TypeDataKind.StringMapping:
      return typeData.ty;
    default:
      unreachable();
  }
}

function getValueOfOriginKey(originKeys: OriginKey): Lasting<u32[]> {
  switch (originKeys.kind) {
    case OriginKeyKind.Union:
    case OriginKeyKind.Intersection:
      return originKeys.value;
    default:
      unreachable();
  }
}

export function getValueOfPropSource(propSource: PropSource): u32 {
  switch (propSource.kind) {
    case PropSourceKind.Type:
      return propSource.value;
    default:
      unreachable();
  }
}

export function getValueOfTypeData(typeData: TypeData): u32 {
  switch (typeData.kind) {
    case TypeDataKind.StringLit:
    case TypeDataKind.EvolvingArray:
    case TypeDataKind.Keyof:
      return typeData.value;
    default:
      unreachable();
  }
}

export function getValueOfTypeData_2(typeData: TypeData): EnumValue {
  switch (typeData.kind) {
    case TypeDataKind.EnumLit:
      return typeData.value;
    default:
      unreachable();
  }
}

function getValueOfDestination(destination: Destination): Placeholder {
  switch (destination.kind) {
    case DestinationKind.Published:
      return destination.value;
    default:
      unreachable();
  }
}

export function getValueOfEnumValue(enumValue: EnumValue): u32 {
  switch (enumValue.kind) {
    case EnumValueKind.String:
      return enumValue.value;
    default:
      unreachable();
  }
}

export function getValueOfEnumValue_2(enumValue: EnumValue): u64 {
  switch (enumValue.kind) {
    case EnumValueKind.Number:
      return enumValue.value;
    default:
      unreachable();
  }
}

export function getValueOfTypeArguments(typeArgumentss: TypeArguments): Lasting<TypeId[]> {
  switch (typeArgumentss.kind) {
    case TypeArgumentsKind.Given:
      return typeArgumentss.value;
    default:
      unreachable();
  }
}

export function getValueOfUnionOrigin(unionOrigins: UnionOrigin): Lasting<u32[]> {
  switch (unionOrigins.kind) {
    case UnionOriginKind.Union:
    case UnionOriginKind.Intersection:
      return unionOrigins.value;
    default:
      unreachable();
  }
}

export function optionProvenanceKeyHash(self: Pinned<ProvenanceKey> | null, other: Pinned<FxHasher>): void {
  "use inline";
  other.writeIsize(bitOf(self !== null));
  if (self !== null) self.hash(other);
}

export function ptrTypesPropEq(self: Pinned<Prop> | null, other: Pinned<Prop> | null): boolean {
  return self === other;
}

export function ptrTypesPropHash(self: Pinned<Prop> | null, other: Pinned<FxHasher>): void {
  other.writeUsize(identityOf(self));
}

export function enumValueEq(self: EnumValue, other: EnumValue): boolean {
  return equalsEnumValue(self, other);
}

export function withFirstOfPropSource(propSource: PropSource, value: u32): PropSource {
  switch (propSource.kind) {
    case PropSourceKind.Literal:
      return { kind: PropSourceKind.Literal, first: value, second: propSource.second };
    case PropSourceKind.Intersected:
      return { kind: PropSourceKind.Intersected, first: value, second: propSource.second };
    case PropSourceKind.Mapped:
      return { kind: PropSourceKind.Mapped, first: value, second: propSource.second, third: propSource.third };
    case PropSourceKind.Copy:
      return { kind: PropSourceKind.Copy, first: value, second: propSource.second, third: propSource.third };
    case PropSourceKind.ReverseMapped:
      return { kind: PropSourceKind.ReverseMapped, first: value, second: propSource.second };
    default:
      unreachable();
  }
}

function withSigOfSigData(sigData: SigData, value: u32): SigData {
  switch (sigData.kind) {
    case SigDataKind.WithReturn:
      return { kind: SigDataKind.WithReturn, sig: value, ret: sigData.ret };
    default:
      unreachable();
  }
}

export function visitorFile<T extends VisitorFile>(self: T, file: FileId): void {
  "use inline";
  if (self instanceof Ranking) return self.fileFileId(file);
  return self.file(file);
}

export type VisitorFile = Ranking | { file(file: FileId): void };

function visitorIsDone<T extends Visitor>(self: T): boolean {
  "use inline";
  if ("isDone" in self) return self.isDone!();
  return isDone(self);
}

type Visitor = object & {
  isDone?(): boolean;
};

export type AccessFlags = u16;

export type IndexFlags = u8;

export type PropFlags = u32;

/**
 * The `ObjectFlags` that are derived from a type's constituents, plus five that are specific
 * to this checker.
 */
export type ObjectFlags = u16;

function _12InternalBitFlagsHash_FirstNumber<U extends { write(bytes: Bytes): void }>(self: u16, state: U): void {
  "use inline";
  state.write(bytesOf16(self));
}

export function _8InternalBitFlagsHash_FxHasher(self: Wide, state: Pinned<FxHasher>): void {
  state.write(bytesOf128(self));
}

export type TypeId = u32;

export type SigId = u32;

export type MapperId = u32;

/** An interned list of `IndexComponent`s. */
export type ComponentsId = u32;

let idsHere: PerThread<Pinned<Strip<u32>> | null> = null;

let pairsHere: PerThread<Pinned<Strip<[u32, u32]>> | null> = null;

/** For a record to hold. It never changes. */
const keptIds = (ids: Lasting<u32[]>): Lasting<u32[]> => (idsHere ??= pinned(new Strip<u32>())).copy(ids);

const keptPairs = (pairs: Lasting<[u32, u32][]>): Lasting<[u32, u32][]> => (pairsHere ??= pinned(new Strip<[u32, u32]>())).copy(pairs);

function hashOfIds(ids: Lasting<u32[]>, state: Pinned<FxHasher>): void {
  state.writeUsize(ids.length);
  for (const id of ids) u32Hash(id, state);
}

function hashOfPairs(pairs: Lasting<[u32, u32][]>, state: Pinned<FxHasher>): void {
  state.writeUsize(pairs.length);
  for (const pair of pairs) {
    u32Hash(pair[0], state);
    u32Hash(pair[1], state);
  }
}

export const TYPE_ID_BLANK: TypeId = 0;

const FILE_ID_BLANK: FileId = 0;

function intrinsicHash<U extends { write(bytes: Bytes): void }>(self: Intrinsic, state: U): void {
  "use inline";
  state.write(bytesOf64(u64(usizeOfInt(self))));
}

function intrinsicHash_FxHasher(self: Intrinsic, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

function intrinsicHash_TypesContentHash(self: Intrinsic, state: Pinned<ContentHash>): void {
  state.writeUsize(usizeOfInt(self));
}

export const enum Intrinsic {
  /** Unknown to the resolver. Behaves like `any`, and propagates. */
  Unresolved,
  Any,
  /**
   * `errorType`: the type of an erroneous expression or type node. It has `TypeFlagsAny` and
   * behaves like `any`, except where `isErrorType` is checked.
   */
  Error,
  /**
   * `autoType`: the declared type of a variable whose type at each reference is determined by
   * control flow analysis of its assignments. It has `TypeFlagsAny`.
   */
  Auto,
  Unknown,
  Never,
  /**
   * `silentNeverType`: the `never` that a reference is narrowed to from the incomplete type of a
   * loop under analysis. It has `TypeFlagsNever`, and operations on it yield `silentNeverType`
   * again without reporting anything.
   */
  SilentNever,
  /**
   * `unreachableNeverType`: the control flow type of a reference after an unreachable
   * assignment, or after a call that never returns. It has `TypeFlagsNever`.
   * `getFlowTypeOfReference` converts it to the declared type.
   */
  UnreachableNever,
  /**
   * `implicitNeverType`: the element type of `[]` under `strictNullChecks`. It has
   * `TypeFlagsNever`. `isEmptyLiteralType` recognizes it.
   */
  ImplicitNever,
  /**
   * `uniqueLiteralType`: the type `uniqueLiteralMapper` substitutes for a type parameter. It has
   * `TypeFlagsNever`, and `createUnionOrIntersectionProperty` doesn't count it as a `never`.
   */
  UniqueLiteral,
  Void,
  /** `undefinedType` */
  Undefined,
  /** The `undefined` of a missing property or element. `missingType` */
  Missing,
  /**
   * `undefinedWideningType` without strictNullChecks: the type of the expression `undefined`,
   * which `getWidenedType` turns into `any`. Under strictNullChecks it's `undefinedType`
   * (`createWideningType`), and this one isn't used.
   */
  UndefinedWidening,
  /** `nullType` */
  Null,
  /** `nullWideningType`, which works the same way. */
  NullWidening,
  String,
  Number,
  BigInt,
  Symbol,
  /** `object` */
  Object,
  /** `intrinsicMarkerType`: the type of the keyword `intrinsic`. It has `TypeFlagsAny`. */
  IntrinsicMarker,
  /**
   * `wildcardType`: the type `getPermissiveInstantiation` substitutes for a type parameter. It
   * has `TypeFlagsAny`.
   */
  Wildcard,
  /**
   * `nonInferrableAnyType`: the type of a binding pattern's name when it's referenced within the
   * pattern while the pattern's implied type is being computed. It has `TypeFlagsAny` and
   * `ObjectFlagsContainsWideningType`, even under strictNullChecks.
   */
  NonInferrableAny,
}

export function componentsIdIsLocal(self: ComponentsId): boolean {
  return isLocalNumber(self);
}

export function mapperIdIsLocal(self: MapperId): boolean {
  return isLocalNumber(self);
}

function sigIdIsLocal(self: SigId): boolean {
  return isLocalNumber(self);
}

export function typeIdIsLocal(self: TypeId): boolean {
  return isLocalNumber(self);
}

export function mapperIdPack(self: MapperId): u32 {
  return (self + 1) >>> 0;
}

export function typeIdPack(self: TypeId): u32 {
  return (self + 1) >>> 0;
}

export function mapperIdUnpack(raw: u32): MapperId {
  return (raw - 1) >>> 0;
}

export function typeIdUnpack(raw: u32): TypeId {
  return (raw - 1) >>> 0;
}

/**
 * `TupleElementInfo.labeledDeclaration`: the named tuple member or the parameter that labels an
 * element. The file and the position distinguish it from another one with the same name.
 * `getTupleKey` writes the node, so `[x: T]` written twice has two targets.
 */
export class LabeledDeclaration implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly file: FileId,
    readonly pos: u32,
  ) {}
}

/** nil */
export const LABELED_DECLARATION_NONE: LabeledDeclaration = new LabeledDeclaration(ATOM_NONE, 0, 0);

/** `TupleElementInfo.labeledDeclaration` is stored in the bits above the flags. */
const ELEM_FLAGS_NAME_SHIFT: u32 = 8;

const ELEM_FLAGS_FILE_SHIFT: u32 = 40;

const ELEM_FLAGS_POS_SHIFT: u32 = 72;

/** Returns `name` in `[name: T]`, or `NONE` if the element has no label. */
export function elemFlagsLabel(self: Wide): SemaAtom {
  "use inline";
  const label = int(self.shr(ELEM_FLAGS_NAME_SHIFT).low & 0xffffffffn);
  if (label === 0) return ATOM_NONE;
  return (label - 1) >>> 0;
}

export function elemFlagsLabeledDeclaration(self: Wide): LabeledDeclaration {
  "use inline";
  return new LabeledDeclaration(
    elemFlagsLabel(self),
    int(self.shr(ELEM_FLAGS_FILE_SHIFT).low & 0xffffffffn),
    int(self.shr(ELEM_FLAGS_POS_SHIFT).low & 0xffffffffn),
  );
}

/** Returns the same flags with `label` as the label. */
export function elemFlagsWithLabel(self: Wide, label: LabeledDeclaration): Wide {
  "use inline";
  const flags = self.and(new Wide(255n, 0n));
  if (atomIsNone(label.name)) return flags;
  return elemFlagsFromBitsRetain(
    flags
      .or(new Wide(u64((label.name + 1) >>> 0), 0n).shl(ELEM_FLAGS_NAME_SHIFT))
      .or(new Wide(u64(label.file), 0n).shl(ELEM_FLAGS_FILE_SHIFT))
      .or(new Wide(u64(label.pos), 0n).shl(ELEM_FLAGS_POS_SHIFT)),
  );
}

export function enumValueHash_368(self: EnumValue, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(self.kind);
  if (self.kind === EnumValueKind.String) {
    const self0 = self.value;
    u32Hash(self0, state);
    return;
  }
  const self0 = self.value;
  state.writeU64(self0);
}

export const enum EnumValueKind {
  String,
  Number,
}
export type EnumValue =
  { readonly kind: EnumValueKind.String; readonly value: SemaAtom } | { readonly kind: EnumValueKind.Number; readonly value: u64 };

function stringMappingKindHash<U extends { write(bytes: Bytes): void }>(self: StringMappingKind, state: U): void {
  "use inline";
  state.write(bytesOf64(u64(usizeOfInt(self))));
}

function stringMappingKindHash_FxHasher(self: StringMappingKind, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

function stringMappingKindHash_TypesContentHash(self: StringMappingKind, state: Pinned<ContentHash>): void {
  state.writeUsize(usizeOfInt(self));
}

export const enum StringMappingKind {
  Uppercase,
  Lowercase,
  Capitalize,
  Uncapitalize,
}

function objectLiteralCheckHash(self: ObjectLiteralCheck, state: Pinned<FirstNumber>): void {
  state.write(bytesOf64(u64(usizeOfInt(self.kind))));
  if (self.kind === ObjectLiteralCheckKind.ForThisParameter) {
    const self0 = self.value;
    u32Hash2(self0, state);
  }
}

function objectLiteralCheckHash_FxHasher(self: ObjectLiteralCheck, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(self.kind);
  if (self.kind === ObjectLiteralCheckKind.ForThisParameter) {
    const self0 = self.value;
    u32Hash(self0, state);
  }
}

function objectLiteralCheckHash_TypesContentHash(self: ObjectLiteralCheck, state: Pinned<ContentHash>): void {
  state.writeUsize(usizeOfInt(self.kind));
  if (self.kind === ObjectLiteralCheckKind.ForThisParameter) {
    const self0 = self.value;
    u32Hash(self0, state);
  }
}

function objectLiteralCheckHash_TypesWordWriter(self: ObjectLiteralCheck, state: Pinned<WordWriter>): void {
  "use inline";
  state.write(bytesOf64(u64(usizeOfInt(self.kind))));
  if (self.kind === ObjectLiteralCheckKind.ForThisParameter) {
    const self0 = self.value;
    u32Hash2(self0, state);
  }
}

/** `checkObjectLiteral` creates a type on every call. This identifies the call that created an object literal's type. */
export const enum ObjectLiteralCheckKind {
  /** `checkExpression`, for the parent of the literal. */
  ForParent,
  /** `checkExpressionForMutableLocation`, for `getAssignmentDeclarationInitializerType`. */
  ForAssignmentDeclaration,
  /** `checkExpressionCached`, for `getContextualThisParameterType`, where the parent has left no `links.resolvedType`. */
  ForThis,
  /**
   * The same for the `this` parameter of this member, or for a type query of `this` in its signature. Both are
   * resolved while the literal is being checked.
   */
  ForThisParameter,
}
export type ObjectLiteralCheck =
  | { readonly kind: ObjectLiteralCheckKind.ForParent }
  | { readonly kind: ObjectLiteralCheckKind.ForAssignmentDeclaration }
  | { readonly kind: ObjectLiteralCheckKind.ForThis }
  | { readonly kind: ObjectLiteralCheckKind.ForThisParameter; readonly value: FnId };

function originHash(self: Origin, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case OriginKind.TypeLiteral: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case OriginKind.Mapped: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case OriginKind.ObjectLiteral: {
      const { first: self0, second: self1, third: self2, part3: self3, part4: self4, part5: self5, part6: self6 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      state.writeU8(bitOf(self2));
      state.writeU8(bitOf(self3));
      objectLiteralCheckHash_FxHasher(self4, state);
      u16Hash(self5, state);
      state.writeU8(bitOf(self6));
      return;
    }
    case OriginKind.WidenedLiteral: {
      const { first: self0, second: self1, third: self2, part3: self3, part4: self4, part5: self5 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      state.writeU8(bitOf(self2));
      state.writeU8(bitOf(self3));
      objectLiteralCheckHash_FxHasher(self4, state);
      state.writeU8(bitOf(self5));
      return;
    }
    case OriginKind.ClassStatic:
      self.value.hash2(state);
      return;
    case OriginKind.Function:
      self.value.hash2(state);
      return;
    case OriginKind.EnumObject:
      self.value.hash2(state);
      return;
    case OriginKind.Module:
      self.value.hash2(state);
      return;
    case OriginKind.Namespace: {
      const { module: self0, withDefault: self1, isDefaultOnly: self2, originatingImport: self3 } = self;
      self0.hash2(state);
      state.writeU8(bitOf(self1));
      state.writeU8(bitOf(self2));
      self3.hash2(state);
      return;
    }
    default:
      return;
  }
}

/** The syntax node or declaration whose type is an anonymous object type. */
export const enum OriginKind {
  /** `{ a: T }` */
  TypeLiteral,
  /** `{ [K in T]: U }` */
  Mapped,
  /**
   * `{ a: 1 }`, as the type of the expression (`ObjectFlagsObjectLiteral`). The fields after the node:
   * 1. `ObjectFlagsJSLiteral`.
   * 2. `isConstContext(node)` when the type was created. If true, its properties are `readonly`. The members are a
   *    function of the type, so resolving them doesn't request a contextual type.
   * 3. The call of `checkObjectLiteral` that created the type.
   * 4. `CONTAINS_WIDENING_TYPE` and `NON_INFERRABLE_TYPE`, propagated from the member types when the type was created.
   * 5. `ObjectFlagsFreshLiteral`.
   */
  ObjectLiteral,
  /**
   * `getWidenedTypeOfObjectLiteral` of it. The first three fields after the node are the same. The
   * last one is `ObjectFlagsNonInferrableType`, which widening preserves.
   */
  WidenedLiteral,
  /** The constructor function of a class, with its static members. */
  ClassStatic,
  /** A function declaration with all its overloads, and the namespace merged with it. */
  Function,
  EnumObject,
  /** A module or namespace, as a value. */
  Module,
  /**
   * The type of the symbol `cloneTypeAsModuleType` creates for an `import * as ns` that doesn't
   * resolve to the module itself (`resolveESModuleSymbol`): the properties and index signatures
   * of `module` (a module, or its `export =` target), no call or construct signatures, and, if
   * `withDefault`, a `default` that overrides theirs and is `module` itself.
   * With `isDefaultOnly` it has only that `default` (`getTypeWithSyntheticDefaultOnly`).
   * `originatingImport` is the alias `ns`. Each such import creates its own symbol, and so its
   * own type.
   */
  Namespace,
  /** `globalThis` */
  GlobalThis,
}
export type Origin =
  | { readonly kind: OriginKind.TypeLiteral; readonly first: FileId; readonly second: TypeNodeId }
  | { readonly kind: OriginKind.Mapped; readonly first: FileId; readonly second: TypeNodeId }
  | {
      readonly kind: OriginKind.ObjectLiteral;
      readonly first: FileId;
      readonly second: ExprId;
      readonly third: boolean;
      readonly part3: boolean;
      readonly part4: ObjectLiteralCheck;
      readonly part5: ObjectFlags;
      readonly part6: boolean;
    }
  | {
      readonly kind: OriginKind.WidenedLiteral;
      readonly first: FileId;
      readonly second: ExprId;
      readonly third: boolean;
      readonly part3: boolean;
      readonly part4: ObjectLiteralCheck;
      readonly part5: boolean;
    }
  | { readonly kind: OriginKind.ClassStatic; readonly value: Sym }
  | { readonly kind: OriginKind.Function; readonly value: Sym }
  | { readonly kind: OriginKind.EnumObject; readonly value: Sym }
  | { readonly kind: OriginKind.Module; readonly value: Sym }
  | {
      readonly kind: OriginKind.Namespace;
      readonly module: Sym;
      readonly withDefault: boolean;
      readonly isDefaultOnly: boolean;
      readonly originatingImport: Sym;
    }
  | { readonly kind: OriginKind.GlobalThis };

function uniqueSymbolDeclarationHash(self: UniqueSymbolDeclaration, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  if (self.kind === UniqueSymbolDeclarationKind.Variable) {
    self.value.hash2(state);
    return;
  }
  if (self.kind === UniqueSymbolDeclarationKind.Member) {
    const { first: self0, second: self1 } = self;
    u32Hash(self0, state);
    u32Hash(self1, state);
  }
}

/** `UniqueESSymbolType.symbol` */
export const enum UniqueSymbolDeclarationKind {
  /** A `const`. */
  Variable,
  /**
   * A `readonly` property of a class, an interface or a type literal. It has no `Sym`, so this is
   * `symbol.Declarations[0]`.
   */
  Member,
  /** A property of the global `SymbolConstructor`, identified only by its name. */
  SymbolConstructor,
}
export type UniqueSymbolDeclaration =
  | { readonly kind: UniqueSymbolDeclarationKind.Variable; readonly value: Sym }
  | { readonly kind: UniqueSymbolDeclarationKind.Member; readonly first: FileId; readonly second: MemberId }
  | { readonly kind: UniqueSymbolDeclarationKind.SymbolConstructor };

function typeArgumentsHash(self: TypeArguments, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  if (self.kind === TypeArgumentsKind.Given) {
    const self0 = self.value;
    hashOfIds(self0, state);
    return;
  }
  self.value.hash(state);
}

/**
 * `TypeReference.resolvedTypeArguments`. Callers read them through `Checker.typeArguments`
 * (`getTypeArguments`).
 */
export const enum TypeArgumentsKind {
  /** `createTypeReference` */
  Given,
  /** `createDeferredTypeReference` */
  Deferred,
}
export type TypeArguments =
  | {
      readonly kind: TypeArgumentsKind.Given;
      readonly value: Lasting<TypeId[]>;
    }
  | { readonly kind: TypeArgumentsKind.Deferred; readonly value: DeferredTypeArguments };

/**
 * `TypeReference.node` and `mapper`: the type reference to a generic class or interface, the array
 * type node or the tuple type node at `node`, in the declaration of a type alias, and the mapper
 * for the type parameters enclosing the node. The resolved type arguments are in
 * `Program.resolvedTypeArguments`.
 */
export class DeferredTypeArguments implements Value {
  constructor(
    readonly file: FileId,
    readonly node: TypeNodeId,
    readonly mapper: MapperId,
  ) {}

  equals(deferredTypeArguments: DeferredTypeArguments): boolean {
    return (
      this.file === deferredTypeArguments.file && this.node === deferredTypeArguments.node && this.mapper === deferredTypeArguments.mapper
    );
  }

  hash(state: Pinned<FxHasher>): void {
    "use inline";
    u32Hash(this.file, state);
    u32Hash(this.node, state);
    u32Hash(this.mapper, state);
  }

  visit<V extends { mapper(id: MapperId): void } & VisitorFile>(visitor: V): void {
    const { file, mapper } = this;
    fileIdVisit(file, visitor);
    mapperIdVisit(mapper, visitor);
  }

  visit_2<V extends { mapper(id: MapperId): void } & VisitorFile>(visitor: V, plain: (keyWriter: V, value: TypeNodeId) => void): void {
    const { file, node, mapper } = this;
    fileIdVisit(file, visitor);
    typeNodeIdVisit(node, visitor, plain);
    mapperIdVisit(mapper, visitor);
  }

  visit_3(visitor: Pinned<MentionsOwn>): void {
    mapperIdVisit(this.mapper, visitor);
  }

  visit_4(visitor: Pinned<Mentioned>): void {
    mapperIdVisit(this.mapper, visitor);
  }

  cloneIn(): DeferredTypeArguments {
    return this;
  }
}

/** Copies `actual` into `arena`, which must belong to the calling thread. */
export function typeArgumentsGivenIn(actual: Lasting<TypeId[]>): TypeArguments {
  "use inline";
  return {
    kind: TypeArgumentsKind.Given,
    value: keptIds(actual),
  };
}

export function typeArgumentsDeferredIn(file: FileId, node: TypeNodeId, mapper: MapperId): TypeArguments {
  "use inline";
  return { kind: TypeArgumentsKind.Deferred, value: new DeferredTypeArguments(file, node, mapper) };
}

/** Returns `null` if they're deferred. */
export function typeArgumentsActual(self: TypeArguments): Lasting<TypeId[]> | null {
  if (self.kind === TypeArgumentsKind.Given) {
    const actual = self.value;
    return actual;
  }
  return null;
}

/** `t.AsTypeReference().node != nil` */
export function typeArgumentsAsDeferred(self: TypeArguments): DeferredTypeArguments | null {
  "use inline";
  if (self.kind === TypeArgumentsKind.Given) return null;
  return self.value;
}

function typeArgumentsDefault(): TypeArguments {
  "use inline";
  return {
    kind: TypeArgumentsKind.Given,
    value: [],
  };
}

function markerHash(self: Marker, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  if (self.kind === MarkerKind.Restrictive) {
    const self0 = self.value;
    u32Hash(self0, state);
    return;
  }
  if (self.kind === MarkerKind.TupleElement) {
    const self0 = self.value;
    state.writeU32(self0);
  }
}

/** A type parameter that has no declaration. */
export const enum MarkerKind {
  Super,
  Sub,
  Other,
  SuperForCheck,
  SubForCheck,
  /** `getRestrictiveTypeParameter`: the type parameter without a constraint. */
  Restrictive,
  /**
   * `createTupleTargetType`: `typeParameters` and `thisType`. All targets share them, because only
   * a mapper ever observes them.
   */
  TupleElement,
  TupleThis,
}
export type Marker =
  | { readonly kind: MarkerKind.Super }
  | { readonly kind: MarkerKind.Sub }
  | { readonly kind: MarkerKind.Other }
  | { readonly kind: MarkerKind.SuperForCheck }
  | { readonly kind: MarkerKind.SubForCheck }
  | { readonly kind: MarkerKind.Restrictive; readonly value: TypeId }
  | { readonly kind: MarkerKind.TupleElement; readonly value: u32 }
  | { readonly kind: MarkerKind.TupleThis };

export const ACCESS_FLAGS_ALLOW_MISSING: AccessFlags = 1 << 4;

export const ACCESS_FLAGS_CONTEXTUAL: AccessFlags = 1 << 8;

export const ACCESS_FLAGS_EXPRESSION_POSITION: AccessFlags = 1 << 5;

export const ACCESS_FLAGS_INCLUDE_UNDEFINED: AccessFlags = 1 << 0;

export const ACCESS_FLAGS_NO_INDEX_SIGNATURES: AccessFlags = 1 << 1;

export const ACCESS_FLAGS_SUPPRESS_NO_IMPLICIT_ANY_ERROR: AccessFlags = 1 << 7;

export const ACCESS_FLAGS_WRITING: AccessFlags = 1 << 2;

export const ELEM_FLAGS_OPTIONAL: Wide = new Wide(2n, 0n);

export const ELEM_FLAGS_REQUIRED: Wide = new Wide(1n, 0n);

export const ELEM_FLAGS_REST: Wide = new Wide(4n, 0n);

/** `...T` where `T` is a type parameter. */
export const ELEM_FLAGS_VARIADIC: Wide = new Wide(8n, 0n);

export const INDEX_FLAGS_NO_INDEX_SIGNATURES: IndexFlags = 1 << 1;

export const INDEX_FLAGS_NO_REDUCIBLE_CHECK: IndexFlags = 1 << 2;

export const PROP_FLAGS_ABSTRACT: PropFlags = 1 << 17;

export const PROP_FLAGS_ACCESSOR: PropFlags = 8;

/**
 * A member of an object literal as `checkObjectLiteral` recreates it when checking under a
 * pushed contextual type: a symbol with the newly computed type and the `ValueDeclaration`
 * of the member. The parent of that declaration is the literal, so
 * `shouldCheckAsExcessProperty` accepts it, unlike a property copied by a spread, which is
 * also a `PropSource.Copy`.
 */
export const PROP_FLAGS_DECLARED_IN_LITERAL: PropFlags = 0x400;

/**
 * Set on a member that a class or an interface inherited, if the member's mapper maps to type references with so
 * many levels that instantiating them might reach the limit of depth. See `composeForMember`.
 */
export const PROP_FLAGS_HAS_DEEP_MAPPER: PropFlags = 1 << 19;

export const PROP_FLAGS_HAS_LITERAL_TYPE: PropFlags = 1 << 16;

export const PROP_FLAGS_HAS_NON_UNIFORM_TYPE: PropFlags = 1 << 15;

/**
 * The `children` property synthesized from the body of a JSX element. The parent of its
 * declaration is the attributes node (`createJsxAttributesTypeFromAttributesProperty`), so
 * `shouldCheckAsExcessProperty` accepts it like an attribute in the source, unlike a
 * property copied by a spread. `jsxAttributesType` sets it only when the attributes type
 * is fresh.
 */
export const PROP_FLAGS_JSX_CHILDREN: PropFlags = 0x200;

export const PROP_FLAGS_PRIVATE: PropFlags = 16;

export const PROP_FLAGS_PROTECTED: PropFlags = 32;

/**
 * A property without any of these is accessible everywhere except through `super`
 * (`checkPropertyAccessibilityAtLocation`). For accessors it depends on which accessor is
 * used, so they're always inspected.
 */
export const PROP_FLAGS_MAY_BE_OUT_OF_REACH: PropFlags =
  PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED | PROP_FLAGS_ABSTRACT | PROP_FLAGS_ACCESSOR;

export const PROP_FLAGS_METHOD: PropFlags = 4;

/**
 * Set on a member that a class or an interface inherited, if `instantiateSymbol` returned the
 * member itself (`m.MapsThisOnly() && isThisless(symbol)`). It then does so for every heir.
 */
export const PROP_FLAGS_THISLESS: PropFlags = 1 << 18;

/** What `THISLESS` and `HAS_DEEP_MAPPER` say doesn't distinguish two copies of a member. */
export const PROP_FLAGS_OF_INHERITANCE: PropFlags = PROP_FLAGS_THISLESS | PROP_FLAGS_HAS_DEEP_MAPPER;

export const PROP_FLAGS_OPTIONAL: PropFlags = 1;

export const PROP_FLAGS_READONLY: PropFlags = 2;

/** `CheckFlags` of the property `createUnionOrIntersectionProperty` creates for a union. */
export const PROP_FLAGS_READ_PARTIAL: PropFlags = 1 << 13;

/**
 * For a property of an object literal type that's no longer fresh. If the property's type is
 * an object literal type, that type isn't fresh either (`getRegularTypeOfObjectLiteral`,
 * `transformTypeOfMembers`).
 */
export const PROP_FLAGS_REGULAR: PropFlags = 0x800;

/**
 * The name looks numeric but is a string: `{ "0": x }`, the elements of a tuple, a mapped
 * key that is a string literal. It replaces `nameType` and the name node, which
 * `getLiteralTypeFromProperty` uses.
 */
export const PROP_FLAGS_STRING_NAME: PropFlags = 0x100;

/**
 * For a property of a widened object literal. The object literal types in its type are
 * widened too.
 */
export const PROP_FLAGS_WIDEN: PropFlags = 128;

/**
 * `OPTIONAL`, but `undefined` isn't added to the symbol's type. The `?` is on a declaration
 * after `symbol.ValueDeclaration`, which is the one `isOptionalDeclaration` checks, or on a
 * parameter property, whose type already includes it.
 */
export const PROP_FLAGS_WITHOUT_OPTIONALITY: PropFlags = 0x1000;

/** A setter without a getter. */
export const PROP_FLAGS_WRITE_ONLY: PropFlags = 64;

export const PROP_FLAGS_WRITE_PARTIAL: PropFlags = 1 << 14;

/** The type implied by a binding pattern counts too. */
export const OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL: ObjectFlags = 8;

/**
 * Under strictNullChecks only `nonInferrableAnyType` has it. For the type of an object literal,
 * `Origin.ObjectLiteral` or `Shape.containsWideningType` stores it.
 */
export const OBJECT_FLAGS_CONTAINS_WIDENING_TYPE: ObjectFlags = 16;

/**
 * It references a type parameter, so instantiation may change it. Exact, except for
 * `Shape.hasNoInstantiableSymbol`.
 */
export const OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES: ObjectFlags = 1;

export const OBJECT_FLAGS_HAS_MARKER: ObjectFlags = 4;

/**
 * An intersection of object types that are each their own apparent type. That covers every object type except
 * a mapped type with type variables, which `getResolvedApparentTypeOfMappedType` may replace. They don't all
 * have the same apparent type (`canBecomeOneReference`).
 */
export const OBJECT_FLAGS_HAS_ONLY_OWN_APPARENT_TYPES: ObjectFlags = 0x400;

/**
 * Is or contains a mapped type with `Provenance.storedUnder` for which
 * `couldContainTypeVariables` holds. Instantiation changes it even though it references no
 * type parameter, because `getObjectTypeInstantiation` looks it up under its own key, which
 * has another type. The same goes for a conditional type that stores an alias, because
 * `getConditionalTypeInstantiation` looks it up under the key without one, and for a union
 * with `Provenance.hasOtherInstantiation`.
 */
export const OBJECT_FLAGS_HAS_OTHER_INSTANTIATION: ObjectFlags = 0x100;

/**
 * Is or contains a reverse mapped type. `couldContainTypeVariables` is true for every one,
 * and `instantiateReverseMappedType` instantiates the mapped type it was inferred through,
 * which references the inferred type parameter. The result is the same type or an
 * equivalent copy, so `COULD_CONTAIN_TYPE_VARIABLES` isn't set for it. But under
 * `InferenceContext.mapper`, mapping that type parameter fixes it, so `fixingMapper` checks
 * this flag.
 */
export const OBJECT_FLAGS_HAS_REVERSE_MAPPED: ObjectFlags = 64;

/** Is or contains `Unresolved`. */
export const OBJECT_FLAGS_HAS_UNRESOLVED: ObjectFlags = 2;

/** An intersection, or `ObjectFlagsContainsIntersections`. */
export const OBJECT_FLAGS_MAY_BE_REDUCED: ObjectFlags = 128;

/**
 * Is or contains an instantiated anonymous type with a type argument that has
 * `NON_INFERRABLE_TYPE`. `instantiateAnonymousType` gives it the flag if that's a type
 * argument of its alias. If the alias is the type node's, only the checker knows it, so
 * `Checker.isNonInferrable` checks. It propagates like `NON_INFERRABLE_TYPE`.
 */
export const OBJECT_FLAGS_NON_INFERRABLE_BY_ALIAS: ObjectFlags = 0x200;

/** `ObjectFlagsNonInferrableType` */
export const OBJECT_FLAGS_NON_INFERRABLE_TYPE: ObjectFlags = 32;

/** `ObjectFlagsPropagatingFlags` */
const OBJECT_FLAGS_PROPAGATING_FLAGS: ObjectFlags = 8 | 16 | 32 | 0x200;

/**
 * `ObjectFlagsRequiresWidening`. `getPropagatingFlagsOfTypes` propagates the two to a
 * reference, a union, an intersection and the type of a literal, and to nothing else.
 */
export const OBJECT_FLAGS_REQUIRES_WIDENING: ObjectFlags = 8 | 16;

export function heldHash(self: Pinned<Held>, state: Pinned<FxHasher>): void {
  state.writeIsize(self.it.kind);
  switch (self.it.kind) {
    case TypeDataKind.Intrinsic: {
      const self0 = self.it.value;
      intrinsicHash_FxHasher(self0, state);
      return;
    }
    case TypeDataKind.UnresolvedName: {
      const self0 = self.it.name;
      const self1 = self.it.args;
      u32Hash(self0, state);
      boxTypesTypeIdsHash(self1, state);
      return;
    }
    case TypeDataKind.StringLit: {
      const { value: self0, fresh: self1 } = self.it;
      u32Hash(self0, state);
      state.writeU8(bitOf(self1));
      return;
    }
    case TypeDataKind.NumberLit: {
      const { bits: self0, fresh: self1 } = self.it;
      state.writeU64(self0);
      state.writeU8(bitOf(self1));
      return;
    }
    case TypeDataKind.BigIntLit: {
      const { text: self0, negative: self1, fresh: self2 } = self.it;
      u32Hash(self0, state);
      state.writeU8(bitOf(self1));
      state.writeU8(bitOf(self2));
      return;
    }
    case TypeDataKind.BoolLit: {
      const { value: self0, fresh: self1 } = self.it;
      state.writeU8(bitOf(self0));
      state.writeU8(bitOf(self1));
      return;
    }
    case TypeDataKind.EnumLit: {
      const { member: self0, value: self1, fresh: self2 } = self.it;
      self0.hash2(state);
      enumValueHash_368(self1, state);
      state.writeU8(bitOf(self2));
      return;
    }
    case TypeDataKind.Enum: {
      const { symbol: self0, fresh: self1 } = self.it;
      self0.hash2(state);
      state.writeU8(bitOf(self1));
      return;
    }
    case TypeDataKind.EvolvingArray: {
      const self0 = self.it.value;
      u32Hash(self0, state);
      return;
    }
    case TypeDataKind.UniqueSymbol: {
      const { symbol: self0, name: self1 } = self.it;
      uniqueSymbolDeclarationHash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case TypeDataKind.TypeParam: {
      const { first: self0, second: self1, third: self2 } = self.it;
      u32Hash(self0, state);
      u32Hash(self1, state);
      u32Hash(self2, state);
      return;
    }
    case TypeDataKind.ThisParam:
      self.it.value.hash2(state);
      return;
    case TypeDataKind.Marker: {
      const self0 = self.it.value;
      markerHash(self0, state);
      return;
    }
    case TypeDataKind.Union: {
      const self0 = self.it.value;
      hashOfIds(self0, state);
      return;
    }
    case TypeDataKind.Intersection: {
      const self0 = self.it.value;
      hashOfIds(self0, state);
      return;
    }
    case TypeDataKind.Ref: {
      const { target: self0, args: self1 } = self.it;
      self0.hash2(state);
      typeArgumentsHash(self1, state);
      return;
    }
    case TypeDataKind.Tuple: {
      const self0 = self.it.elems;
      const self1 = self.it.flags;
      const self2 = self.it.readonly;
      typeArgumentsHash(self0, state);
      elemFlagssHash(self1, state);
      state.writeU8(bitOf(self2));
      return;
    }
    case TypeDataKind.Anon: {
      const { origin: self0, mapper: self1 } = self.it;
      originHash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case TypeDataKind.Fns: {
      const { decls: self0, mapper: self1 } = self.it;
      hashOfPairs(self0, state);
      u32Hash(self1, state);
      return;
    }
    case TypeDataKind.Synth:
      self.it.value.hash(state);
      return;
    case TypeDataKind.ReverseMapped: {
      const { source: self0, mapped: self1, of: self2 } = self.it;
      u32Hash(self0, state);
      u32Hash(self1, state);
      u32Hash(self2, state);
      return;
    }
    case TypeDataKind.Cond: {
      const { file: self0, node: self1, mapper: self2, distributedOver: self3, forConstraint: self4 } = self.it;
      u32Hash(self0, state);
      u32Hash(self1, state);
      u32Hash(self2, state);
      u32Hash(self3, state);
      u32Hash(self4, state);
      return;
    }
    case TypeDataKind.IndexedAccess: {
      const { obj: self0, index: self1, undefined_: self2 } = self.it;
      u32Hash(self0, state);
      u32Hash(self1, state);
      state.writeU8(bitOf(self2));
      return;
    }
    case TypeDataKind.Keyof: {
      const self0 = self.it.value;
      u32Hash(self0, state);
      return;
    }
    case TypeDataKind.Substitution: {
      const { base: self0, constraint: self1 } = self.it;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case TypeDataKind.Template: {
      const self0 = self.it.texts;
      const self1 = self.it.types;
      atomAtomsHash(self0, state);
      boxTypesTypeIdsHash(self1, state);
      return;
    }
    case TypeDataKind.StringMapping: {
      const { what: self0, ty: self1 } = self.it;
      stringMappingKindHash_FxHasher(self0, state);
      u32Hash(self1, state);
      return;
    }
  }
}

export const enum TypeDataKind {
  Intrinsic,
  /**
   * The type of a type reference whose name doesn't resolve
   * (`getUnresolvedSymbolForEntityName`, `getTypeFromTypeAliasReference`): an intrinsic type
   * with `TypeFlagsAny` and an alias. `isErrorType` is true for it, but it isn't `errorType`, and
   * it's printed as written in the source. `name` is the whole entity name, `A.B.C`.
   */
  UnresolvedName,
  StringLit,
  NumberLit,
  BigIntLit,
  BoolLit,
  EnumLit,
  /**
   * A computed member of an enum (the symbol is the member), or an enum without members (the symbol is the enum).
   * `createComputedEnumType`
   */
  Enum,
  /**
   * `let a = []` during control flow analysis of a reference to it: an array of the types
   * assigned to its elements so far.
   * Only exists during control flow analysis. The final result is an ordinary array.
   */
  EvolvingArray,
  /** `UniqueESSymbolType`: the unique symbol of one declaration. */
  UniqueSymbol,
  /**
   * With `IDENTITY`, the type parameter as declared. Otherwise the type parameter of a signature
   * inside an instantiated type (`cloneTypeParameter`): a distinct type, whose constraint and
   * default are the declared ones instantiated with the mapper. The mapper maps the type
   * parameters enclosing the signature, and none of the signature's own.
   */
  TypeParam,
  /** The `this` type of a class or an interface. */
  ThisParam,
  Marker,
  /** Sorted by `CompareTypes`. */
  Union,
  Intersection,
  /** An instance of a class or an interface. */
  Ref,
  Tuple,
  Anon,
  /** Function-likes that together are one function value: an expression, a function type, or the overloads of a method. */
  Fns,
  /** An object type that was computed: a spread, a rest, `Pick<T, K>`. */
  Synth,
  /**
   * The type for which `{ [P in keyof T]: X }` (`mapped`) yields `source`. `of` is the `T`. Its
   * members are resolved on demand. `createReverseMappedType`
   */
  ReverseMapped,
  /** A deferred `check extends E ? X : Y`. */
  Cond,
  IndexedAccess,
  Keyof,
  /**
   * `SubstitutionType`: `base`, which is known to satisfy `constraint`. With the constraint
   * `unknown` it's `NoInfer<base>`.
   */
  Substitution,
  Template,
  StringMapping,
}
export type TypeData =
  | { readonly kind: TypeDataKind.Intrinsic; readonly value: Intrinsic }
  | { readonly kind: TypeDataKind.UnresolvedName; readonly name: SemaAtom; readonly args: Lasting<TypeId[]> }
  | { readonly kind: TypeDataKind.StringLit; readonly value: SemaAtom; readonly fresh: boolean }
  | { readonly kind: TypeDataKind.NumberLit; readonly bits: u64; readonly fresh: boolean }
  | { readonly kind: TypeDataKind.BigIntLit; readonly text: SemaAtom; readonly negative: boolean; readonly fresh: boolean }
  | { readonly kind: TypeDataKind.BoolLit; readonly value: boolean; readonly fresh: boolean }
  | { readonly kind: TypeDataKind.EnumLit; readonly member: Sym; readonly value: EnumValue; readonly fresh: boolean }
  | { readonly kind: TypeDataKind.Enum; readonly symbol: Sym; readonly fresh: boolean }
  | { readonly kind: TypeDataKind.EvolvingArray; readonly value: TypeId }
  | { readonly kind: TypeDataKind.UniqueSymbol; readonly symbol: UniqueSymbolDeclaration; readonly name: SemaAtom }
  | { readonly kind: TypeDataKind.TypeParam; readonly first: FileId; readonly second: TypeParamId; readonly third: MapperId }
  | { readonly kind: TypeDataKind.ThisParam; readonly value: Sym }
  | { readonly kind: TypeDataKind.Marker; readonly value: Marker }
  | { readonly kind: TypeDataKind.Union; readonly value: Lasting<TypeId[]> }
  | { readonly kind: TypeDataKind.Intersection; readonly value: Lasting<TypeId[]> }
  | { readonly kind: TypeDataKind.Ref; readonly target: Sym; readonly args: TypeArguments }
  | { readonly kind: TypeDataKind.Tuple; readonly elems: TypeArguments; readonly flags: Lasting<Wide[]>; readonly readonly: boolean }
  | { readonly kind: TypeDataKind.Anon; readonly origin: Origin; readonly mapper: MapperId }
  | {
      readonly kind: TypeDataKind.Fns;
      readonly decls: Lasting<[FileId, FnId][]>;
      readonly mapper: MapperId;
    }
  | { readonly kind: TypeDataKind.Synth; readonly value: Pinned<Shape> }
  | { readonly kind: TypeDataKind.ReverseMapped; readonly source: TypeId; readonly mapped: TypeId; readonly of: TypeId }
  | {
      readonly kind: TypeDataKind.Cond;
      readonly file: FileId;
      readonly node: TypeNodeId;
      readonly mapper: MapperId;
      readonly distributedOver: MapperId;
      readonly forConstraint: MapperId;
    }
  | { readonly kind: TypeDataKind.IndexedAccess; readonly obj: TypeId; readonly index: TypeId; readonly undefined_: boolean }
  | { readonly kind: TypeDataKind.Keyof; readonly value: TypeId }
  | { readonly kind: TypeDataKind.Substitution; readonly base: TypeId; readonly constraint: TypeId }
  | { readonly kind: TypeDataKind.Template; readonly texts: Lasting<SemaAtom[]>; readonly types: Lasting<TypeId[]> }
  | { readonly kind: TypeDataKind.StringMapping; readonly what: StringMappingKind; readonly ty: TypeId };

/** Convert from a bits value exactly. */
function elemFlagsFromBitsRetain(bits: Wide): Wide {
  return bits;
}

export function propSourceHash_729(self: PropSource, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case PropSourceKind.Type: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case PropSourceKind.Literal: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case PropSourceKind.Symbol:
      self.value.hash2(state);
      return;
    case PropSourceKind.Intersected: {
      const self0 = self.first;
      const self1 = self.second;
      u32Hash(self0, state);
      typesPropsHash(self1, state);
      return;
    }
    case PropSourceKind.Mapped: {
      const { first: self0, second: self1, third: self2 } = self;
      u32Hash(self0, state);
      state.writeU8(bitOf(self1));
      state.writeIsize(bitOf(self2 !== null));
      if (self2 !== null) typesPropsHash(self2, state);
      return;
    }
    case PropSourceKind.Copy: {
      const self0 = self.first;
      const self1 = self.second;
      const self2 = self.third;
      u32Hash(self0, state);
      typesPropsHash(self1, state);
      state.writeU8(bitOf(self2));
      return;
    }
    case PropSourceKind.ReverseMapped: {
      const self0 = self.first;
      const self1 = self.second;
      u32Hash(self0, state);
      typesPropsHash(self1, state);
      return;
    }
  }
}

/** Where a property's type comes from. */
export const enum PropSourceKind {
  /** Synthesized, with no declaration. */
  Type,
  /** A property of an object literal. */
  Literal,
  /**
   * A member of a class, an interface or a type literal, a parameter property, an export of a
   * module or a namespace, a member of an enum, or a property declared by `f.name = value`,
   * `this.name = value` or `Object.defineProperty(f, "name", descriptor)`. A late bound symbol
   * is identified by the symbol the binder created for its first declaration.
   */
  Symbol,
  /**
   * A property of the given intersection or union. It combines the properties of that name from
   * several of its constituents.
   */
  Intersected,
  /**
   * A property of the given mapped type (`containingType`). Its type is that type's template
   * instantiated with `Prop.mapper`, which is the mapped type's mapper plus its type parameter
   * mapped to `keyType`. `typeOfMappedProp` resolves it on demand (`getTypeOfMappedSymbol`).
   * `resolveMappedTypeMembers` may instead store only the mapped type's mapper in `Prop.mapper`
   * and put `keyType` in `Prop.nameType` (see `Types.separateKey`). `Checker.mapperOfProp`
   * combines them.
   * The flag is `CheckFlagsStripOptional`: `-?` removes `undefined` from the type.
   * The last field holds the symbols whose `Declarations` it has, those of `modifiersProp`
   * (`addMemberForKeyTypeWorker`), following the same rule as `Copy`, or `null` if it has none.
   */
  Mapped,
  /**
   * A symbol derived from others (`createSymbolWithType`, `getSpreadSymbol`, `getSpreadType`):
   * its own type, and the symbols whose `Declarations` it has, concatenated in order. None of
   * those is synthesized, a copy or `Intersected`. The flag means it also has the first one's
   * `ValueDeclaration` and `Parent`. `Checker.copyOf` creates it.
   */
  Copy,
  /**
   * A property of the given reverse mapped type (`CheckFlagsReverseMapped`).
   * `typeOfReverseMappedProp` infers its type on demand (`getTypeOfReverseMappedSymbol`).
   * The second field holds the symbols whose `Declarations` it has, those of the source's
   * property, following the same rule as `Copy`. It has no `ValueDeclaration`.
   */
  ReverseMapped,
}
export type PropSource =
  | { readonly kind: PropSourceKind.Type; readonly value: TypeId }
  | { readonly kind: PropSourceKind.Literal; readonly first: FileId; readonly second: PropId }
  | { readonly kind: PropSourceKind.Symbol; readonly value: Sym }
  | { readonly kind: PropSourceKind.Intersected; readonly first: TypeId; readonly second: Lasting<Pinned<Prop>[]> }
  | {
      readonly kind: PropSourceKind.Mapped;
      readonly first: TypeId;
      readonly second: boolean;
      readonly third: Lasting<Pinned<Prop>[]> | null;
    }
  | { readonly kind: PropSourceKind.Copy; readonly first: TypeId; readonly second: Lasting<Pinned<Prop>[]>; readonly third: boolean }
  | { readonly kind: PropSourceKind.ReverseMapped; readonly first: TypeId; readonly second: Lasting<Pinned<Prop>[]> };

export class Prop implements Value {
  constructor(
    public name: SemaAtom,
    public flags: PropFlags,
    public source: PropSource,
    /** The mapper to instantiate the type from `source` with. */
    public mapper: MapperId,
    /**
     * `links.nameType` of a symbol made from another one (`getSpreadSymbol`, `getSpreadType`,
     * `createSymbolWithType`), if it's an enum member. `source` no longer leads to it, and the name
     * is only its spelling. `TypeId.UNRESOLVED` means `name`, `STRING_NAME` and `source` determine
     * it. For a mapped type's property this can be `keyType` instead. See `Types.separateKey`.
     */
    public nameType: TypeId,
  ) {}

  become(this: Pinned<Prop>, other: Prop): void {
    this.name = other.name;
    this.flags = other.flags;
    this.source = other.source;
    this.mapper = other.mapper;
    this.nameType = other.nameType;
  }

  moved(): Prop {
    return new Prop(this.name, this.flags, this.source, this.mapper, this.nameType);
  }

  equals(this: Pinned<Prop>, prop: Pinned<Prop>): boolean {
    return (
      this.name === prop.name &&
      this.flags === prop.flags &&
      equalsPropSource(this.source, prop.source) &&
      this.mapper === prop.mapper &&
      this.nameType === prop.nameType
    );
  }

  eq(this: Pinned<Prop>, other: Pinned<Prop>): boolean {
    return this.equals(other);
  }

  hash(this: Pinned<Prop>, other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(this: Pinned<Prop>): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(this: Pinned<Prop>, state: Pinned<FxHasher>): void {
    u32Hash(this.name, state);
    u32Hash(this.flags, state);
    propSourceHash_729(this.source, state);
    u32Hash(this.mapper, state);
    u32Hash(this.nameType, state);
  }

  /** Returns the last field of `PropSource.Mapped`. */
  declaredByModifiersProperty(this: Pinned<Prop>): Lasting<Pinned<Prop>[]> {
    "use inline";
    const source = this.source;
    if (source.kind === PropSourceKind.Mapped && source.third !== null) {
      const declared = source.third;
      return declared;
    }
    return [];
  }

  /**
   * Hashes the property without the items of the lists in `source`. Equal properties still have equal hashes, and
   * hashing a property of a hundred-member union costs the same as hashing any other.
   */
  hashWithoutLists(this: Pinned<Prop>, hasher: Pinned<FxHasher>): void {
    u32Hash(this.name, hasher);
    u32Hash(this.flags, hasher);
    u32Hash(this.mapper, hasher);
    u32Hash(this.nameType, hasher);
    hasher.writeIsize(this.source.kind);
    const source = this.source;
    switch (source.kind) {
      case PropSourceKind.Type:
        u32Hash(source.value, hasher);
        return;
      case PropSourceKind.Literal: {
        const { first: file, second: propertyId } = source;
        u32Hash(file, hasher);
        u32Hash(propertyId, hasher);
        return;
      }
      case PropSourceKind.Symbol:
        source.value.hash2(hasher);
        return;
      case PropSourceKind.Intersected: {
        const containingType = source.first;
        const parts = source.second;
        u32Hash(containingType, hasher);
        hasher.writeUsize(parts.length);
        return;
      }
      case PropSourceKind.Mapped: {
        const { first: containingType, second: stripsOptional } = source;
        u32Hash(containingType, hasher);
        hasher.writeU8(bitOf(stripsOptional));
        return;
      }
      case PropSourceKind.Copy: {
        const ty = source.first;
        const declared = source.second;
        u32Hash(ty, hasher);
        hasher.writeUsize(declared.length);
        return;
      }
      case PropSourceKind.ReverseMapped: {
        const containingType = source.first;
        u32Hash(containingType, hasher);
        return;
      }
    }
  }

  /** Returns the `FxHasher` hash from `hashWithoutLists`. */
  fxHashWithoutLists(this: Pinned<Prop>): u64 {
    "use inline";
    const hasher = pinned(FxHasher.default());
    this.hashWithoutLists(hasher);
    return hasher.finish();
  }

  visit<V extends { mapper(id: MapperId): void; ty(id: TypeId): void; file(file: FileId): void } & VisitorFile & Visitor>(
    this: Pinned<Prop>,
    visitor: V,
  ): void {
    const { source, mapper, nameType } = this;
    propSourceVisit(source, visitor);
    mapperIdVisit(mapper, visitor);
    typeIdVisit(nameType, visitor);
  }

  visit_2<
    V extends { atom(atom: SemaAtom): void; mapper(id: MapperId): void; ty(id: TypeId): void } & VisitorFile,
    OfV extends { plain(keyWriter: V, value2: PropFlags): void },
    OfV_ extends {
      plain(keyWriter: V, value2: int): void;
      plain3(keyWriter: V, value2: PropId): void;
      plain2(keyWriter: V, value2: boolean): void;
    },
  >(
    this: Pinned<Prop>,
    visitor: V,
    ofV: OfV,
    ofV2: OfV_,
    visit: (self: Lasting<Pinned<Prop>[]>, visitor: V) => void,
    plainV: (keyWriter: V, value: SymbolId) => void,
  ): void {
    const { name, flags, source, mapper, nameType } = this;
    atomVisit(name, visitor);
    propFlagsVisit(flags, visitor, ofV.plain);
    propSourceVisit2(source, visitor, ofV2, visit, plainV);
    mapperIdVisit(mapper, visitor);
    typeIdVisit(nameType, visitor);
  }

  visit_3<V extends { atom(atom: SemaAtom): void; mapper(id: MapperId): void; ty(id: TypeId): void } & Visitor>(
    this: Pinned<Prop>,
    visitor: V,
  ): void {
    const { name, source, mapper, nameType } = this;
    atomVisit(name, visitor);
    propSourceVisit3(source, visitor);
    mapperIdVisit(mapper, visitor);
    typeIdVisit(nameType, visitor);
  }

  cloneIn(this: Pinned<Prop>): Prop {
    const { name, flags, source, mapper, nameType } = this;
    return new Prop(name, flags, propSourceCloneIn(source), mapper, nameType);
  }
}

export function indexComponentHash(self: IndexComponent, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  if (self.kind === IndexComponentKind.Property) {
    const { first: self0, second: self1 } = self;
    u32Hash(self0, state);
    u32Hash(self1, state);
    return;
  }
  const { first: self0, second: self1 } = self;
  u32Hash(self0, state);
  u32Hash(self1, state);
}

/** `ElementWithComputedPropertyName` */
export const enum IndexComponentKind {
  /** A member of an object literal. */
  Property,
  /** A member of a class, an interface or a type literal. */
  Member,
}
export type IndexComponent =
  | { readonly kind: IndexComponentKind.Property; readonly first: FileId; readonly second: PropId }
  | { readonly kind: IndexComponentKind.Member; readonly first: FileId; readonly second: MemberId };

export class IndexInfo implements Value {
  constructor(
    readonly key: TypeId,
    readonly value: TypeId,
    readonly readonly: boolean,
    /**
     * True for `enumNumberIndexInfo`, the reverse mapping from a number to an enum member's name.
     * `keyof` and inference skip it, even in a type that got it from an enum object
     * (`getRestType`).
     */
    readonly isEnumNumberIndexInfo: boolean,
    /** The index signature that declares it (`getIndexInfosOfIndexSymbol`). */
    readonly declaration: [FileId, MemberId] | null,
    /**
     * The declarations with computed names that it's built from (`getObjectLiteralIndexInfo`). See
     * `TypeStore.components`.
     */
    readonly components: ComponentsId,
  ) {}

  withValue(value: TypeId): IndexInfo {
    "use inline";
    return new IndexInfo(this.key, value, this.readonly, this.isEnumNumberIndexInfo, this.declaration, this.components);
  }

  withIsEnumNumberIndexInfo(value: boolean): IndexInfo {
    "use inline";
    return new IndexInfo(this.key, this.value, this.readonly, /* isEnumNumberIndexInfo */ value, this.declaration, this.components);
  }

  withReadonly(value: boolean): IndexInfo {
    "use inline";
    return new IndexInfo(this.key, this.value, /* readonly */ value, this.isEnumNumberIndexInfo, this.declaration, this.components);
  }

  equals(indexInfo: IndexInfo): boolean {
    return (
      this.key === indexInfo.key &&
      this.value === indexInfo.value &&
      this.readonly === indexInfo.readonly &&
      this.isEnumNumberIndexInfo === indexInfo.isEnumNumberIndexInfo &&
      (this.declaration === null || indexInfo.declaration === null
        ? this.declaration === null && indexInfo.declaration === null
        : this.declaration[0] === indexInfo.declaration[0] && this.declaration[1] === indexInfo.declaration[1]) &&
      this.components === indexInfo.components
    );
  }

  hash(state: Pinned<FxHasher>): void {
    u32Hash(this.key, state);
    u32Hash(this.value, state);
    state.writeU8(bitOf(this.readonly));
    state.writeU8(bitOf(this.isEnumNumberIndexInfo));
    const declaration = this.declaration;
    state.writeIsize(bitOf(declaration !== null));
    if (declaration !== null) {
      u32Hash(declaration[0], state);
      u32Hash(declaration[1], state);
    }
    u32Hash(this.components, state);
  }

  /** `newIndexInfo(keyType, valueType, isReadonly, nil, nil)` */
  static new(key: TypeId, value: TypeId, readonly: boolean): IndexInfo {
    return new IndexInfo(key, value, readonly, /* isEnumNumberIndexInfo */ false, /* declaration */ null, COMPONENTS_ID_NONE);
  }

  visit<V extends { ty(id: TypeId): void; components(id: ComponentsId): void }>(
    visitor: V,
    visit: (self: [FileId, MemberId] | null, visitor: V) => void,
  ): void {
    const { key, value, declaration, components } = this;
    typeIdVisit(key, visitor);
    typeIdVisit(value, visitor);
    visit(declaration, visitor);
    componentsIdVisit(components, visitor);
  }

  visit_2<V extends { ty(id: TypeId): void; components(id: ComponentsId): void }>(
    visitor: V,
    plain: (keyWriter: V, value: boolean) => void,
    visit: (self: [FileId, MemberId], visitor: V) => void,
  ): void {
    const { key, value: value2, readonly, isEnumNumberIndexInfo, declaration, components } = this;
    typeIdVisit(key, visitor);
    typeIdVisit(value2, visitor);
    boolVisit_KeyWriter(readonly, visitor, plain);
    boolVisit_KeyWriter(isEnumNumberIndexInfo, visitor, plain);
    optionVisit3<[FileId, MemberId], V>(declaration, visitor, visit, plain);
    componentsIdVisit(components, visitor);
  }

  visit_3<V extends { ty(id: TypeId): void; components(id: ComponentsId): void }>(visitor: V): void {
    const { key, value, components } = this;
    typeIdVisit(key, visitor);
    typeIdVisit(value, visitor);
    componentsIdVisit(components, visitor);
  }

  cloneIn(): IndexInfo {
    return this;
  }
}

function instantiationExpressionHash(self: InstantiationExpression, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  if (self.kind === InstantiationExpressionKind.Expr) {
    const { first: self0, second: self1 } = self;
    u32Hash(self0, state);
    u32Hash(self1, state);
    return;
  }
  const { first: self0, second: self1 } = self;
  u32Hash(self0, state);
  u32Hash(self1, state);
}

/** `InstantiationExpressionType.node`: `f<T>`, or `typeof f<T>` or `typeof import("m").f<T>`. */
export const enum InstantiationExpressionKind {
  Expr,
  TypeNode,
}
export type InstantiationExpression =
  | { readonly kind: InstantiationExpressionKind.Expr; readonly first: FileId; readonly second: ExprId }
  | { readonly kind: InstantiationExpressionKind.TypeNode; readonly first: FileId; readonly second: TypeNodeId };

function constructedByHash(self: [FileId, FnId] | null, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(bitOf(self !== null));
  if (self !== null) {
    u32Hash(self[0], state);
    u32Hash(self[1], state);
  }
}

/** The members of an object type. */
export class Shape implements Value {
  constructor(
    /**
     * `symbol.Declarations[0]` of a synthesized type that has the symbol of an object literal
     * (`getSpreadType`, `getWidenedTypeOfObjectLiteral`), or of a binding element (`getRestType`):
     * the file and the position, which `CompareTypes` sorts by, and the object literal, if it is
     * one.
     */
    public symbolDeclaredAt: [FileId, u32, ExprId] | null,
    /**
     * `t.symbol` of a type that `getRestType` creates for a destructuring assignment. It's the
     * destructured type's symbol.
     */
    public symbol: Sym | null,
    /** In declaration order, own before inherited. */
    readonly props: Inline<Pinned<Vec<Pinned<Prop>>>>,
    readonly call: Inline<Pinned<Vec<SigId>>>,
    readonly construct: Inline<Pinned<Vec<SigId>>>,
    readonly index: Inline<Pinned<Vec<IndexInfo>>>,
    public literal: Literalness,
    /**
     * For a type that `literal` marks as the type of an expression. True if
     * `ObjectFlagsFreshLiteral` has been removed (`getRegularTypeOfObjectLiteral`).
     */
    public isRegular: boolean,
    /**
     * `ObjectFlagsContainsWideningType` for a type `checkObjectLiteral` creates by value. True if a
     * member in the source has it, even one that a later spread overrides.
     */
    public containsWideningType: boolean,
    /** `ObjectFlagsJSLiteral` */
    public isJsLiteral: boolean,
    /** `ObjectFlagsObjectRestType` */
    public isObjectRestType: boolean,
    /** For a type created by `getInstantiationExpressionType`. */
    public instantiationExpression: InstantiationExpression | null,
    /**
     * `t.target` of an instantiation of such a type. `getObjectTypeInstantiation` instantiates the
     * members of the type as created.
     */
    public instantiationTarget: TypeId | null,
    /**
     * For a type created by `createDefaultPropertyWrapperForModule`: `originalSymbol`, the module,
     * which is the `Parent` of its `default`.
     */
    public defaultOf: Sym | null,
    /**
     * For a type created by `getSpreadType` or `getRestType`, which create a new type on every
     * call: the spread's left and right operands, or the destructured type and `never`.
     */
    public createdFrom: [TypeId, TypeId] | null,
    /**
     * The number of types `getSpreadType` had created for the same object literal before this
     * one. `mapType` iterates over a union of named unions by its origin, which isn't the order
     * of `CompareTypes`.
     */
    public spreadRank: u32,
    /**
     * The intersection whose properties this has. It has nothing else of the intersection. The
     * signatures and index signatures are elsewhere (see `structuredMembers`).
     */
    public propertiesOf: TypeId | null,
    /**
     * For a type created by `getSignatureInstantiation` with `inferredTypeParameters`
     * (`ObjectFlagsSingleSignatureType`), which creates a new type on every call: the outer type
     * parameters of the signature's declaration instantiated with `t.mapper`, as a tuple.
     */
    public singleSignatureArguments: TypeId | null,
    /**
     * `t.symbol` is nil (`getTypeFromObjectBindingPattern`), or isn't a function, a method, a
     * class, a type literal or an object literal (`getOrCreateTypeFromSignature` for a call
     * signature). `couldContainTypeVariables` is false no matter what the members mention, so the
     * type is never instantiated, and nothing is inferred to it. It has no implicit index signature
     * (`isObjectTypeWithInferableIndex`).
     */
    public hasNoInstantiableSymbol: boolean,
    /**
     * For a type created by `getTypeFromObjectBindingPattern`, which creates a new type on every
     * call, and for the `getWidenedTypeOfObjectLiteral` of such a type: the pattern's file and
     * position.
     */
    public patternAt: [FileId, u32] | null,
    public constructedBy: [FileId, FnId] | null,
    /**
     * `t.mapper` of a type that `getObjectTypeInstantiation` instantiates no matter what its members
     * mention, because it has the symbol of an object literal (`getSpreadType`,
     * `getWidenedTypeOfObjectLiteral`), `ObjectFlagsObjectRestType` or
     * `ObjectFlagsInstantiationExpressionType`. It maps the declaration's
     * `links.outerTypeParameters`, to themselves in the type as created, and each list of type
     * arguments is a distinct type. `IDENTITY` means there are none.
     */
    public mapper: MapperId,
  ) {}

  moved(): Shape {
    return new Shape(
      this.symbolDeclaredAt,
      this.symbol,
      this.props.moved(),
      this.call.moved(),
      this.construct.moved(),
      this.index.moved(),
      this.literal,
      this.isRegular,
      this.containsWideningType,
      this.isJsLiteral,
      this.isObjectRestType,
      this.instantiationExpression,
      this.instantiationTarget,
      this.defaultOf,
      this.createdFrom,
      this.spreadRank,
      this.propertiesOf,
      this.singleSignatureArguments,
      this.hasNoInstantiableSymbol,
      this.patternAt,
      this.constructedBy,
      this.mapper,
    );
  }

  become(this: Pinned<Shape>, other: Shape): void {
    this.symbolDeclaredAt = other.symbolDeclaredAt;
    this.symbol = other.symbol;
    this.props.become(other.props);
    this.call.become(other.call);
    this.construct.become(other.construct);
    this.index.become(other.index);
    this.literal = other.literal;
    this.isRegular = other.isRegular;
    this.containsWideningType = other.containsWideningType;
    this.isJsLiteral = other.isJsLiteral;
    this.isObjectRestType = other.isObjectRestType;
    this.instantiationExpression = other.instantiationExpression;
    this.instantiationTarget = other.instantiationTarget;
    this.defaultOf = other.defaultOf;
    this.createdFrom = other.createdFrom;
    this.spreadRank = other.spreadRank;
    this.propertiesOf = other.propertiesOf;
    this.singleSignatureArguments = other.singleSignatureArguments;
    this.hasNoInstantiableSymbol = other.hasNoInstantiableSymbol;
    this.patternAt = other.patternAt;
    this.constructedBy = other.constructedBy;
    this.mapper = other.mapper;
  }

  equals(this: Pinned<Shape>, shape: Pinned<Shape>): boolean {
    return (
      (this.symbolDeclaredAt === null || shape.symbolDeclaredAt === null
        ? this.symbolDeclaredAt === null && shape.symbolDeclaredAt === null
        : this.symbolDeclaredAt[0] === shape.symbolDeclaredAt[0] &&
          this.symbolDeclaredAt[1] === shape.symbolDeclaredAt[1] &&
          this.symbolDeclaredAt[2] === shape.symbolDeclaredAt[2]) &&
      (this.symbol === null || shape.symbol === null ? this.symbol === null && shape.symbol === null : this.symbol.equals(shape.symbol)) &&
      isSameList(this.props.all(), shape.props.all(), (x, y) => x.equals(y)) &&
      isSameList(this.call.all(), shape.call.all(), (x, y) => x === y) &&
      isSameList(this.construct.all(), shape.construct.all(), (x, y) => x === y) &&
      isSameList(this.index.all(), shape.index.all(), (x, y) => x.equals(y)) &&
      this.literal === shape.literal &&
      this.isRegular === shape.isRegular &&
      this.containsWideningType === shape.containsWideningType &&
      this.isJsLiteral === shape.isJsLiteral &&
      this.isObjectRestType === shape.isObjectRestType &&
      (this.instantiationExpression === null || shape.instantiationExpression === null
        ? this.instantiationExpression === null && shape.instantiationExpression === null
        : equalsInstantiationExpression(this.instantiationExpression, shape.instantiationExpression)) &&
      this.instantiationTarget === shape.instantiationTarget &&
      (this.defaultOf === null || shape.defaultOf === null
        ? this.defaultOf === null && shape.defaultOf === null
        : this.defaultOf.equals(shape.defaultOf)) &&
      (this.createdFrom === null || shape.createdFrom === null
        ? this.createdFrom === null && shape.createdFrom === null
        : this.createdFrom[0] === shape.createdFrom[0] && this.createdFrom[1] === shape.createdFrom[1]) &&
      this.spreadRank === shape.spreadRank &&
      this.propertiesOf === shape.propertiesOf &&
      this.singleSignatureArguments === shape.singleSignatureArguments &&
      this.hasNoInstantiableSymbol === shape.hasNoInstantiableSymbol &&
      (this.patternAt === null || shape.patternAt === null
        ? this.patternAt === null && shape.patternAt === null
        : this.patternAt[0] === shape.patternAt[0] && this.patternAt[1] === shape.patternAt[1]) &&
      (this.constructedBy === null || shape.constructedBy === null
        ? this.constructedBy === null && shape.constructedBy === null
        : this.constructedBy[0] === shape.constructedBy[0] && this.constructedBy[1] === shape.constructedBy[1]) &&
      this.mapper === shape.mapper
    );
  }

  eq(this: Pinned<Shape>, other: Pinned<Shape>): boolean {
    return this.equals(other);
  }

  hash(this: Pinned<Shape>, state: Pinned<FxHasher>): void {
    const symbolDeclaredAt = this.symbolDeclaredAt;
    state.writeIsize(bitOf(symbolDeclaredAt !== null));
    if (symbolDeclaredAt !== null) {
      u32Hash(symbolDeclaredAt[0], state);
      state.writeU32(symbolDeclaredAt[1]);
      u32Hash(symbolDeclaredAt[2], state);
    }
    const symbol2 = this.symbol;
    state.writeIsize(bitOf(symbol2 !== null));
    if (symbol2 !== null) symbol2.hash2(state);
    babyVecHash(this.props, state, ownHash2);
    babyVecHash(this.call, state, u32Hash);
    babyVecHash(this.construct, state, u32Hash);
    babyVecHash(this.index, state, throughhash2_void);
    literalnessHash_FxHasher(this.literal, state);
    state.writeU8(bitOf(this.isRegular));
    state.writeU8(bitOf(this.containsWideningType));
    state.writeU8(bitOf(this.isJsLiteral));
    state.writeU8(bitOf(this.isObjectRestType));
    const instantiationExpression = this.instantiationExpression;
    state.writeIsize(bitOf(instantiationExpression !== null));
    if (instantiationExpression !== null) instantiationExpressionHash(instantiationExpression, state);
    const instantiationTarget = this.instantiationTarget;
    state.writeIsize(bitOf(instantiationTarget !== null));
    if (instantiationTarget !== null) u32Hash(instantiationTarget, state);
    const defaultOf = this.defaultOf;
    state.writeIsize(bitOf(defaultOf !== null));
    if (defaultOf !== null) defaultOf.hash2(state);
    const createdFrom = this.createdFrom;
    state.writeIsize(bitOf(createdFrom !== null));
    if (createdFrom !== null) {
      u32Hash(createdFrom[0], state);
      u32Hash(createdFrom[1], state);
    }
    state.writeU32(this.spreadRank);
    const propertiesOf = this.propertiesOf;
    state.writeIsize(bitOf(propertiesOf !== null));
    if (propertiesOf !== null) u32Hash(propertiesOf, state);
    const singleSignatureArguments = this.singleSignatureArguments;
    state.writeIsize(bitOf(singleSignatureArguments !== null));
    if (singleSignatureArguments !== null) u32Hash(singleSignatureArguments, state);
    state.writeU8(bitOf(this.hasNoInstantiableSymbol));
    const patternAt = this.patternAt;
    state.writeIsize(bitOf(patternAt !== null));
    if (patternAt !== null) {
      u32Hash(patternAt[0], state);
      state.writeU32(patternAt[1]);
    }
    constructedByHash(this.constructedBy, state);
    u32Hash(this.mapper, state);
  }

  /**
   * Returns a shape with no members. `arena` must belong to the calling thread, which is the only
   * one that may add members.
   */
  static newIn(): Shape {
    "use inline";
    return new Shape(
      /* symbolDeclaredAt */ null,
      /* symbol */ null,
      /* props */ new Vec<Pinned<Prop>>(),
      /* call */ new Vec<u32>(),
      /* construct */ new Vec<u32>(),
      new Vec<IndexInfo>(),
      Literalness.No,
      /* isRegular */ false,
      /* containsWideningType */ false,
      /* isJsLiteral */ false,
      /* isObjectRestType */ false,
      /* instantiationExpression */ null,
      /* instantiationTarget */ null,
      /* defaultOf */ null,
      /* createdFrom */ null,
      /* spreadRank */ 0,
      /* propertiesOf */ null,
      /* singleSignatureArguments */ null,
      /* hasNoInstantiableSymbol */ false,
      /* patternAt */ null,
      /* constructedBy */ null,
      MAPPER_ID_IDENTITY,
    );
  }

  /**
   * True if every field except the four lists still has its `newIn` value. The destructuring lists every field, so
   * adding a field without updating this function is a compile error.
   */
  isPlain(this: Pinned<Shape>): boolean {
    const {
      symbolDeclaredAt,
      symbol,
      literal,
      isRegular,
      containsWideningType,
      isJsLiteral,
      isObjectRestType,
      instantiationExpression,
      instantiationTarget,
      defaultOf: defaultOf2,
      createdFrom,
      spreadRank,
      propertiesOf,
      singleSignatureArguments,
      hasNoInstantiableSymbol,
      patternAt,
      constructedBy,
      mapper,
    } = this;
    let holds: boolean = symbolDeclaredAt === null && symbol === null && literal === Literalness.No;
    if (holds) {
      const all: Lasting<boolean[]> = [isRegular, containsWideningType, isJsLiteral, isObjectRestType, hasNoInstantiableSymbol];
      holds = all.every(x => !x);
    }
    return (
      holds &&
      instantiationExpression === null &&
      instantiationTarget === null &&
      defaultOf2 === null &&
      createdFrom === null &&
      spreadRank === 0 &&
      propertiesOf === null &&
      singleSignatureArguments === null &&
      patternAt === null &&
      constructedBy === null &&
      mapper === MAPPER_ID_IDENTITY
    );
  }

  visit<
    V extends { mapper(id: MapperId): void; ty(id: TypeId): void; sig(id: SigId): void; file(file: FileId): void } & Visitor & VisitorFile,
  >(
    this: Pinned<Shape>,
    visitor: V,
    visit: (self: [FileId, u32, ExprId] | null, visitor: V) => void,
    visit2: (self: Sym | null, visitor: V) => void,
    visit3: (self: TypeId | null, visitor: V) => void,
    visit4: (self: [TypeId, TypeId] | null, visitor: V) => void,
    visit5: (self: [FileId, u32] | null, visitor: V) => void,
    visit6: (self: Lasting<IndexInfo[]>, visitor: V) => void,
  ): void {
    const {
      symbolDeclaredAt,
      symbol,
      props,
      call,
      construct,
      index,
      instantiationExpression,
      instantiationTarget,
      defaultOf: defaultOf2,
      createdFrom,
      propertiesOf,
      singleSignatureArguments,
      patternAt,
      constructedBy,
      mapper,
    } = this;
    visit(symbolDeclaredAt, visitor);
    visit2(symbol, visitor);
    babyVecVisit(props, visitor, (self, visitor) => fnsVisit_AtomAtomMentionsOwn(self, visitor, ownVisit));
    babyVecVisit(call, visitor, (self, visitor) => fnsVisit_ElemFlagsCheckMentioned<SigId, V>(self, visitor, sigIdVisit));
    babyVecVisit(construct, visitor, (self, visitor) => fnsVisit_ElemFlagsCheckMentioned<SigId, V>(self, visitor, sigIdVisit));
    babyVecVisit(index, visitor, visit6);
    optionVisit<InstantiationExpression, V>(instantiationExpression, visitor, instantiationExpressionVisit);
    visit3(instantiationTarget, visitor);
    visit2(defaultOf2, visitor);
    visit4(createdFrom, visitor);
    visit3(propertiesOf, visitor);
    visit3(singleSignatureArguments, visitor);
    visit5(patternAt, visitor);
    constructedByVisit(constructedBy, visitor, (self, visitor) =>
      fnAndFnVisit_FileIdFnIdCheckMentioned<FileId, FnId, V>(self, visitor, fileIdVisit),
    );
    mapperIdVisit(mapper, visitor);
  }

  visit_2<
    V extends { ty(id: TypeId): void; mapper(id: MapperId): void } & VisitorFile,
    OfV extends {
      plain2(keyWriter: V, value2: boolean): void;
      plain(keyWriter: V, value2: Literalness): void;
      plain3(keyWriter: V, value2: u32): void;
    },
  >(
    this: Pinned<Shape>,
    visitor: V,
    ofV: OfV,
    visit: (self: [TypeId, TypeId] | null, visitor: V) => void,
    visit2: (self: Lasting<Pinned<Prop>[]>, visitor: V) => void,
    visit3: (self: Lasting<SigId[]>, visitor: V) => void,
    visit4: (self: Lasting<IndexInfo[]>, visitor: V) => void,
    visit5: (self: [FileId, FnId], visitor: V) => void,
    visit6: (self: [FileId, u32, ExprId], visitor: V) => void,
    visit7: (sym: Sym, visitor: V) => void,
    visit8: (instantiationExpression: InstantiationExpression, visitor: V) => void,
  ): void {
    const {
      symbolDeclaredAt,
      symbol,
      props,
      call,
      construct,
      index,
      literal,
      isRegular,
      containsWideningType,
      isJsLiteral,
      isObjectRestType,
      instantiationExpression: instantiationExpression2,
      instantiationTarget,
      defaultOf: defaultOf2,
      createdFrom,
      spreadRank,
      propertiesOf,
      singleSignatureArguments,
      hasNoInstantiableSymbol,
      patternAt,
      constructedBy,
      mapper,
    } = this;
    optionVisit3<[FileId, u32, ExprId], V>(symbolDeclaredAt, visitor, visit6, ofV.plain2);
    optionVisit3<Sym, V>(symbol, visitor, visit7, ofV.plain2);
    babyVecVisit(props, visitor, visit2);
    babyVecVisit(call, visitor, visit3);
    babyVecVisit(construct, visitor, visit3);
    babyVecVisit(index, visitor, visit4);
    literalnessVisit(literal, visitor, ofV.plain);
    boolVisit_KeyWriter(isRegular, visitor, ofV.plain2);
    boolVisit_KeyWriter(containsWideningType, visitor, ofV.plain2);
    boolVisit_KeyWriter(isJsLiteral, visitor, ofV.plain2);
    boolVisit_KeyWriter(isObjectRestType, visitor, ofV.plain2);
    optionVisit4<InstantiationExpression, V>(instantiationExpression2, visitor, visit8, ofV.plain2);
    optionVisit3<TypeId, V>(instantiationTarget, visitor, typeIdVisit, ofV.plain2);
    optionVisit3<Sym, V>(defaultOf2, visitor, visit7, ofV.plain2);
    visit(createdFrom, visitor);
    u32Visit_KeyWriter(spreadRank, visitor, ofV.plain3);
    optionVisit3<TypeId, V>(propertiesOf, visitor, typeIdVisit, ofV.plain2);
    optionVisit3<TypeId, V>(singleSignatureArguments, visitor, typeIdVisit, ofV.plain2);
    boolVisit_KeyWriter(hasNoInstantiableSymbol, visitor, ofV.plain2);
    optionVisit3<[FileId, u32], V>(
      patternAt,
      visitor,
      (self, visitor) =>
        fnAndFnVisit_FileIdFnIdKeyWriter<FileId, u32, V>(self, visitor, fileIdVisit, (self, visitor) =>
          u32Visit_KeyWriter(self, visitor, ofV.plain3),
        ),
      ofV.plain2,
    );
    constructedByVisit(constructedBy, visitor, visit5);
    mapperIdVisit(mapper, visitor);
  }

  visit_3<
    V extends {
      atom(atom: SemaAtom): void;
      mapper(id: MapperId): void;
      ty(id: TypeId): void;
      sig(id: SigId): void;
      components(id: ComponentsId): void;
    } & Visitor,
  >(this: Pinned<Shape>, visitor: V, visit: (self: [TypeId, TypeId] | null, visitor: V) => void): void {
    const { props, call, construct, index, instantiationTarget, createdFrom, propertiesOf, singleSignatureArguments, mapper } = this;
    babyVecVisit(props, visitor, (self, visitor) => fnsVisit_AtomAtomMentionsOwn(self, visitor, ownVisit_3));
    babyVecVisit(call, visitor, (self, visitor) => fnsVisit_AtomAtomMentionsOwn<SigId, V>(self, visitor, sigIdVisit));
    babyVecVisit(construct, visitor, (self, visitor) => fnsVisit_AtomAtomMentionsOwn<SigId, V>(self, visitor, sigIdVisit));
    babyVecVisit(index, visitor, (self, visitor) => fnsVisit_AtomAtomMentionsOwn(self, visitor, ownVisit_3));
    optionVisit<TypeId, V>(instantiationTarget, visitor, typeIdVisit);
    visit(createdFrom, visitor);
    optionVisit<TypeId, V>(propertiesOf, visitor, typeIdVisit);
    optionVisit<TypeId, V>(singleSignatureArguments, visitor, typeIdVisit);
    mapperIdVisit(mapper, visitor);
  }

  visit2<V>(this: Pinned<Shape>, visitor: V, visit: (typesShape: Pinned<Shape>, visitor: V) => void): void {
    visit(this, visitor);
  }

  cloneIn(this: Pinned<Shape>): Pinned<Shape> {
    return arenaBoxNewIn<Pinned<Shape>>(this.cloneIn2());
  }

  cloneIn2(this: Pinned<Shape>): Shape {
    const {
      symbolDeclaredAt,
      symbol,
      props,
      call,
      construct,
      index,
      literal,
      isRegular,
      containsWideningType,
      isJsLiteral,
      isObjectRestType,
      instantiationExpression,
      instantiationTarget,
      defaultOf: defaultOf2,
      createdFrom,
      spreadRank,
      propertiesOf,
      singleSignatureArguments,
      hasNoInstantiableSymbol,
      patternAt,
      constructedBy,
      mapper,
    } = this;
    return new Shape(
      optionCloneIn(symbolDeclaredAt, fnAndFnAndFnCloneIn_FileIdU32ExprId),
      optionCloneIn(symbol, ownCloneIn),
      babyVecCloneIn_TypesProp(props),
      babyVecCloneIn(call, atomCloneIn),
      babyVecCloneIn(construct, atomCloneIn),
      babyVecCloneIn(index, ownCloneIn),
      literal,
      isRegular,
      containsWideningType,
      isJsLiteral,
      isObjectRestType,
      optionCloneIn(instantiationExpression, instantiationExpressionCloneIn),
      optionCloneIn(instantiationTarget, atomCloneIn),
      optionCloneIn(defaultOf2, ownCloneIn),
      optionCloneIn(createdFrom, fnAndFnCloneIn_FileIdFnId),
      u32CloneIn(spreadRank),
      optionCloneIn(propertiesOf, atomCloneIn),
      optionCloneIn(singleSignatureArguments, atomCloneIn),
      hasNoInstantiableSymbol,
      optionCloneIn(patternAt, fnAndFnCloneIn_FileIdFnId),
      constructedByCloneIn(constructedBy),
      mapper,
    );
  }
}

/**
 * The resolved members of an object type. The other `Shape` fields only distinguish one synthesized type from another,
 * and are read from the type itself.
 */
export class Listed implements Value {
  constructor(
    /** This field and the next five are documented on `Shape`. */
    public props: Lasting<Pinned<Prop>[]>,
    public call: Lasting<SigId[]>,
    public construct: Lasting<SigId[]>,
    public index: Lasting<IndexInfo[]>,
    /** `TypeId.UNRESOLVED` means none. */
    readonly propertiesOf: TypeId,
    readonly literal: Literalness,
    /** True if `Shape.symbolDeclaredAt` was `Some`. */
    readonly hasSymbolDeclaredAt: boolean,
    /** True if the `Shape` was plain (`Shape.isPlain`). */
    readonly isPlain: boolean,
    /** True if the lists belong to a `Shape` that's stored elsewhere (`Listed.lentBy`). */
    readonly isLent: boolean,
  ) {}

  moved(): Listed {
    return new Listed(
      this.props,
      this.call,
      this.construct,
      this.index,
      this.propertiesOf,
      this.literal,
      this.hasSymbolDeclaredAt,
      this.isPlain,
      this.isLent,
    );
  }

  static from(shape: Pinned<Shape>): Listed {
    const isPlain2 = shape.isPlain();
    const props = listedItemsOwn(arenaBoxFrom_134(pinned(shape.props.moved())));
    const call = listedItemsOwn(arenaBoxFrom_134(pinned(shape.call.moved())));
    const construct = listedItemsOwn(arenaBoxFrom_134(pinned(shape.construct.moved())));
    const index = listedItemsOwn(arenaBoxFrom_134(pinned(shape.index.moved())));
    const propertiesOf = shape.propertiesOf ?? TYPE_ID_BLANK;
    const literal = shape.literal;
    const hasSymbolDeclaredAt = shape.symbolDeclaredAt !== null;
    return new Listed(props, call, construct, index, propertiesOf, literal, hasSymbolDeclaredAt, isPlain2, /* isLent */ false);
  }

  /** `Listed.from` without a copy of the lists. */
  static lentBy(shape: Pinned<Shape>): Listed {
    const isPlain2 = shape.isPlain();
    const props = listedItemsLent(shape.props.all());
    const call = listedItemsLent(shape.call.all());
    const construct = listedItemsLent(shape.construct.all());
    const index = listedItemsLent(shape.index.all());
    const propertiesOf = shape.propertiesOf ?? TYPE_ID_BLANK;
    const literal = shape.literal;
    const hasSymbolDeclaredAt = shape.symbolDeclaredAt !== null;
    return new Listed(props, call, construct, index, propertiesOf, literal, hasSymbolDeclaredAt, isPlain2, /* isLent */ true);
  }

  /** `props`, `call`, `construct` and `index` of a copy, to change them. */
  listsMut(this: Pinned<Listed>): [Lasting<Pinned<Prop>[]>, Lasting<SigId[]>, Lasting<SigId[]>, Lasting<IndexInfo[]>] {
    "use inline";
    if (this.isLent) unreachable();
    return [this.props, this.call, this.construct, this.index];
  }

  getPropertiesOf(this: Pinned<Listed>): TypeId | null {
    return this.propertiesOf !== TYPE_ID_BLANK ? this.propertiesOf : null;
  }

  prop(this: Pinned<Listed>, name: SemaAtom): Pinned<Prop> | null {
    return this.props.find(item => item.name === name) ?? null;
  }

  /** True if this was built from a `Shape` equal to `shape`. `shape` must be plain (`Shape.isPlain`). */
  wasBuiltFrom(this: Pinned<Listed>, shape: Pinned<Shape>): boolean {
    return (
      this.isPlain &&
      isSameList(this.props, shape.props.all(), (x, y) => x.equals(y)) &&
      isSameList(this.call, shape.call.all(), (x, y) => x === y) &&
      isSameList(this.construct, shape.construct.all(), (x, y) => x === y) &&
      isSameList(this.index, shape.index.all(), (x, y) => x.equals(y))
    );
  }

  visit(this: Pinned<Listed>, visitor: Pinned<IsBound>): void {
    const props = this.props;
    const call = this.call;
    const construct = this.construct;
    const index = this.index;
    const propertiesOf = this.propertiesOf;
    fnsVisit_AtomAtomMentionsOwn(props, visitor, ownVisit);
    fnsVisit_ElemFlagsCheckMentioned<SigId, Pinned<IsBound>>(call, visitor, sigIdVisit);
    fnsVisit_ElemFlagsCheckMentioned<SigId, Pinned<IsBound>>(construct, visitor, sigIdVisit);
    fnsVisit_AtomAtomMentionsOwn(index, visitor, indexInfoVisit_IsBound);
    typeIdVisit(propertiesOf, visitor);
  }

  cloneIn(this: Pinned<Listed>): Listed {
    "use inline";
    return new Listed(
      listedItemsOwn(cloneIn_TypesProp(this.props)),
      listedItemsOwn(fnsCloneIn_AtomAtom(this.call, atomCloneIn)),
      listedItemsOwn(fnsCloneIn_AtomAtom(this.construct, atomCloneIn)),
      listedItemsOwn(fnsCloneIn_AtomAtom(this.index, ownCloneIn)),
      this.propertiesOf,
      this.literal,
      this.hasSymbolDeclaredAt,
      this.isPlain,
      /* isLent */ false,
    );
  }
}

function listedItemsOwn<T_>(list: Lasting<T_[]>): Lasting<T_[]> {
  return list;
}

function listedItemsLent<T_>(list: Lasting<T_[]>): Lasting<T_[]> {
  return list;
}

function literalnessHash<U extends { write(bytes: Bytes): void }>(self: Literalness, state: U): void {
  "use inline";
  state.write(bytesOf64(u64(usizeOfInt(self))));
}

function literalnessHash_FxHasher(self: Literalness, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

function literalnessHash_TypesContentHash(self: Literalness, state: Pinned<ContentHash>): void {
  state.writeUsize(usizeOfInt(self));
}

/**
 * Records whether a synthesized object type is still the type of an object literal expression, or
 * which other distinguishing kind it was created as.
 */
export const enum Literalness {
  No,
  Literal,
  /** An object literal with a spread, so its other properties aren't known. */
  WithSpread,
  /**
   * The properties in the source between two spreads, before they are merged into a
   * `WithSpread`.
   */
  Written,
  /** The attributes of a JSX element. Names that contain a hyphen are ignored. */
  JsxAttributes,
  /**
   * An object literal checked without its context-sensitive functions
   * (`ObjectFlagsNonInferrableType`). With no members and no symbol, it's such a function
   * (`anyFunctionType`). With one call signature and nothing else, it's such a function without
   * context-sensitive parameters, retained for its return type (`returnOnlyType`).
   */
  Partial,
  /**
   * The type implied by a binding pattern, used as the contextual type of its initializer
   * (`patternForType`). No expression has it.
   */
  Pattern,
  /**
   * The same with computed names that are only known at run time, so its other properties aren't
   * known.
   * `ObjectFlagsObjectLiteralPatternWithComputedProperties`
   */
  PatternWithComputedNames,
  /**
   * The type `import()` yields for a module that gets a synthesized `default`
   * (`getTypeWithSyntheticDefaultImportType`). Its symbol is a type literal without members, so
   * `IsEmptyAnonymousObjectType` treats it as `{}`.
   */
  SyntheticDefault,
  /**
   * The same before `getWidenedType`, for a module whose type `getSpreadType` spreads. It's never
   * fresh.
   */
  SyntheticDefaultLiteral,
  /**
   * `emptyObjectType`. It has no symbol. A type that `getRestType` or
   * `getWidenedTypeOfObjectLiteral` creates without members is `No`.
   */
  EmptyObject,
  /**
   * `unknownEmptyObjectType`: the `{}` that `unknown` narrows to when it's neither `null` nor
   * `undefined`. It has no symbol.
   */
  OfUnknown,
  /** `autoArrayType` where there is no global `Array`. It has no symbol. */
  AutoArray,
  /**
   * The type `createEmptyObjectTypeFromStringLiteral` creates for an inference from a string
   * literal to `keyof T`. It has no symbol.
   */
  OfLiteralKeyof,
  /**
   * `emptyTypeLiteralType`: `{}` written as a type. Its symbol is a type literal without
   * declarations.
   */
  EmptyTypeLiteral,
}

/** True if it's the type of an object literal expression itself, not a type derived from one. */
export function literalnessIsOfExpression(self: Literalness): boolean {
  "use inline";
  switch (self) {
    case Literalness.Literal:
    case Literalness.WithSpread:
    case Literalness.Written:
    case Literalness.JsxAttributes:
    case Literalness.Partial:
    case Literalness.SyntheticDefaultLiteral:
      return true;
    default:
      return false;
  }
}

/** `patternForType[t] != nil` for a type that no expression has. */
export function literalnessIsOfPattern(self: Literalness): boolean {
  "use inline";
  if (self === Literalness.Pattern || self === Literalness.PatternWithComputedNames) return true;
  return false;
}

/** `Shape.literal` and `Shape.isRegular` of what `getWidenedTypeOfObjectLiteral` makes of it. */
export function literalnessWidened(self: Literalness): [Literalness, boolean] {
  "use inline";
  // `ObjectFlagsNonInferrableType` stays.
  // `t.symbol` stays.
  if (self === Literalness.Partial) return [Literalness.Partial, true];
  if (self === Literalness.SyntheticDefaultLiteral) return [Literalness.SyntheticDefault, false];
  return [Literalness.No, false];
}

export class SigParam implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly ty: TypeId,
    readonly optional: boolean,
    readonly rest: boolean,
    /**
     * For a rest parameter. True if `Signature.minArgumentCount` is beyond its position, so it takes
     * at least one argument. `combineUnionOrIntersectionMemberSignatures` stores the greater of two
     * minimum argument counts, and the parameter at that position may be the rest parameter of
     * the other signature: `((...a: number[]) => void) | ((a: string) => void)`.
     */
    readonly isRequiredRest: boolean,
    /**
     * `symbol.ValueDeclaration`, or `null` for a parameter that the checker synthesizes
     * (`combineUnionOrIntersectionParameters`, `newParameter`), which has a name but no declaration.
     */
    readonly declaration: [FileId, ParamId] | null,
  ) {}

  withTy(value: TypeId): SigParam {
    "use inline";
    return new SigParam(this.name, /* ty */ value, this.optional, this.rest, this.isRequiredRest, this.declaration);
  }

  equals(sigParam: SigParam): boolean {
    return (
      this.name === sigParam.name &&
      this.ty === sigParam.ty &&
      this.optional === sigParam.optional &&
      this.rest === sigParam.rest &&
      this.isRequiredRest === sigParam.isRequiredRest &&
      (this.declaration === null || sigParam.declaration === null
        ? this.declaration === null && sigParam.declaration === null
        : this.declaration[0] === sigParam.declaration[0] && this.declaration[1] === sigParam.declaration[1])
    );
  }

  hash(state: Pinned<FxHasher>): void {
    u32Hash(this.name, state);
    u32Hash(this.ty, state);
    state.writeU8(bitOf(this.optional));
    state.writeU8(bitOf(this.rest));
    state.writeU8(bitOf(this.isRequiredRest));
    const declaration = this.declaration;
    state.writeIsize(bitOf(declaration !== null));
    if (declaration !== null) {
      u32Hash(declaration[0], state);
      u32Hash(declaration[1], state);
    }
  }

  /** `ast.IsBindingPattern(symbol.ValueDeclaration.Name())`, or the name is missing. */
  isNamedByPattern(): boolean {
    "use inline";
    return atomIsNone(this.name) && this.declaration !== null;
  }

  visit<V extends { ty(id: TypeId): void }>(visitor: V, visit: (self: [FileId, ParamId] | null, visitor: V) => void): void {
    const { ty, declaration } = this;
    typeIdVisit(ty, visitor);
    visit(declaration, visitor);
  }

  visit_2<V extends { atom(atom: SemaAtom): void; ty(id: TypeId): void }>(
    visitor: V,
    plain: (keyWriter: V, value: boolean) => void,
    visit: (self: [FileId, ParamId], visitor: V) => void,
  ): void {
    const { name, ty, optional, rest, isRequiredRest, declaration } = this;
    atomVisit(name, visitor);
    typeIdVisit(ty, visitor);
    boolVisit_KeyWriter(optional, visitor, plain);
    boolVisit_KeyWriter(rest, visitor, plain);
    boolVisit_KeyWriter(isRequiredRest, visitor, plain);
    optionVisit3<[FileId, ParamId], V>(declaration, visitor, visit, plain);
  }

  visit_3(visitor: Pinned<MentionsOwn>): void {
    const { name, ty } = this;
    atomVisit(name, visitor);
    typeIdVisit(ty, visitor);
  }

  visit_4(visitor: Pinned<Mentioned>): void {
    "use inline";
    const { name, ty } = this;
    atomVisit(name, visitor);
    typeIdVisit(ty, visitor);
  }
}

/**
 * Synthesized. `this` is its `this` type. The first entry of `of` is the signature it's a clone
 * of, whose declaration it shares. With more than one entry, `of` is `Signature.composite`
 * (`createUnionSignature`, `combineUnionOrIntersectionMemberSignatures`) and `isUnion` is
 * `composite.isUnion`. Then `ret` is `TypeId.UNRESOLVED`, and `sigReturn` resolves it from
 * their return types.
 */
export class SynthSig implements Value {
  constructor(
    public typeParams: Lasting<TypeId[]>,
    readonly params: Lasting<SigParam[]>,
    readonly ret: TypeId,
    readonly this_: TypeId | null,
    readonly of: Lasting<SigId[]>,
    readonly isUnion: boolean,
  ) {}

  equals(this: Pinned<SynthSig>, synthSig: Pinned<SynthSig>): boolean {
    return (
      atomAtomsEq(this.typeParams, synthSig.typeParams) &&
      sigParamsEq(this.params, synthSig.params) &&
      this.ret === synthSig.ret &&
      this.this_ === synthSig.this_ &&
      atomAtomsEq(this.of, synthSig.of) &&
      this.isUnion === synthSig.isUnion
    );
  }

  hash(this: Pinned<SynthSig>, state: Pinned<FxHasher>): void {
    boxTypesTypeIdsHash(this.typeParams, state);
    sigParamsHash(this.params, state);
    u32Hash(this.ret, state);
    const this2 = this.this_;
    state.writeIsize(bitOf(this2 !== null));
    if (this2 !== null) u32Hash(this2, state);
    sigIdsHash(this.of, state);
    state.writeU8(bitOf(this.isUnion));
  }
}

export function sigDataHash(self: SigData, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case SigDataKind.Decl: {
      const { file: self0, func: self1, mapper: self2 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      u32Hash(self2, state);
      return;
    }
    case SigDataKind.DefaultConstruct: {
      const { class_: self0, base: self1, mapper: self2 } = self;
      self0.hash2(state);
      state.writeIsize(bitOf(self1 !== null));
      if (self1 !== null) u32Hash(self1, state);
      u32Hash(self2, state);
      return;
    }
    case SigDataKind.Construct: {
      const { class_: self0, file: self1, func: self2, mapper: self3 } = self;
      self0.hash2(state);
      u32Hash(self1, state);
      u32Hash(self2, state);
      u32Hash(self3, state);
      return;
    }
    case SigDataKind.Synth:
      self.value.hash(state);
      return;
    case SigDataKind.WithReturn: {
      const { sig: self0, ret: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
  }
}

export const enum SigDataKind {
  /** As declared, with `mapper` applied. */
  Decl,
  /**
   * The implicit constructor of a class that declares none: `new (...) => instance`.
   * `base` is the construct signature of the base constructor type that
   * `getDefaultConstructSignatures` cloned, with the `extends` clause's type arguments, or `null`
   * if the base constructor type has none.
   */
  DefaultConstruct,
  /** The construct signature of a class, built from its constructor `func`. */
  Construct,
  Synth,
  /**
   * `sig` with the return type `ret`: a construct signature of an intersection that contains
   * mixin constructors (`cloneSignature` with `resolvedReturnType` set). `sig` is never one of
   * these itself.
   */
  WithReturn,
}
export type SigData =
  | { readonly kind: SigDataKind.Decl; readonly file: FileId; readonly func: FnId; readonly mapper: MapperId }
  | { readonly kind: SigDataKind.DefaultConstruct; readonly class_: Sym; readonly base: SigId | null; readonly mapper: MapperId }
  | { readonly kind: SigDataKind.Construct; readonly class_: Sym; readonly file: FileId; readonly func: FnId; readonly mapper: MapperId }
  | { readonly kind: SigDataKind.Synth; readonly value: Pinned<SynthSig> }
  | { readonly kind: SigDataKind.WithReturn; readonly sig: SigId; readonly ret: TypeId };

export const ANY: u32 = 1 << 0;

export const UNKNOWN: u32 = 1 << 1;

export const UNDEFINED: u32 = 1 << 2;

export const NULL: u32 = 1 << 3;

export const VOID: u32 = 1 << 4;

export const STRING: u32 = 1 << 5;

export const NUMBER: u32 = 1 << 6;

export const BIGINT: u32 = 1 << 7;

export const BOOLEAN: u32 = 1 << 8;

export const ES_SYMBOL: u32 = 1 << 9;

export const STRING_LITERAL: u32 = 1 << 10;

export const NUMBER_LITERAL: u32 = 1 << 11;

export const BIGINT_LITERAL: u32 = 1 << 12;

export const BOOLEAN_LITERAL: u32 = 1 << 13;

export const UNIQUE_ES_SYMBOL: u32 = 1 << 14;

export const ENUM_LITERAL: u32 = 1 << 15;

export const ENUM: u32 = 1 << 16;

export const NON_PRIMITIVE: u32 = 1 << 17;

export const NEVER: u32 = 1 << 18;

export const TYPE_PARAMETER: u32 = 1 << 19;

export const OBJECT: u32 = 1 << 20;

export const INDEX: u32 = 1 << 21;

export const TEMPLATE_LITERAL: u32 = 1 << 22;

export const STRING_MAPPING: u32 = 1 << 23;

export const SUBSTITUTION: u32 = 1 << 24;

export const INDEXED_ACCESS: u32 = 1 << 25;

export const CONDITIONAL: u32 = 1 << 26;

export const TF_UNION: u32 = 1 << 27;

export const TF_INTERSECTION: u32 = 1 << 28;

export const NULLABLE: u32 = UNDEFINED | NULL;

export const TYPE_VARIABLE: u32 = TYPE_PARAMETER | INDEXED_ACCESS;

export const UNION_OR_INTERSECTION: u32 = TF_UNION | TF_INTERSECTION;

export const SINGLETON: u32 = ANY | UNKNOWN | STRING | NUMBER | BOOLEAN | BIGINT | ES_SYMBOL | VOID | NULLABLE | NEVER | NON_PRIMITIVE;

export const LITERAL: u32 = STRING_LITERAL | NUMBER_LITERAL | BIGINT_LITERAL | BOOLEAN_LITERAL;

export const UNIT: u32 = ENUM | LITERAL | UNIQUE_ES_SYMBOL | NULLABLE;

export const STRING_LIKE: u32 = STRING | STRING_LITERAL | TEMPLATE_LITERAL | STRING_MAPPING;

export const NUMBER_LIKE: u32 = NUMBER | NUMBER_LITERAL | ENUM;

export const BIGINT_LIKE: u32 = BIGINT | BIGINT_LITERAL;

export const BOOLEAN_LIKE: u32 = BOOLEAN | BOOLEAN_LITERAL;

export const ENUM_LIKE: u32 = ENUM | ENUM_LITERAL;

export const ES_SYMBOL_LIKE: u32 = ES_SYMBOL | UNIQUE_ES_SYMBOL;

export const VOID_LIKE: u32 = VOID | UNDEFINED;

export const PRIMITIVE: u32 = STRING_LIKE | NUMBER_LIKE | BIGINT_LIKE | BOOLEAN_LIKE | ENUM_LIKE | ES_SYMBOL_LIKE | VOID_LIKE | NULL;

export const DEFINITELY_NON_NULLABLE: u32 =
  STRING_LIKE | NUMBER_LIKE | BIGINT_LIKE | BOOLEAN_LIKE | ENUM_LIKE | ES_SYMBOL_LIKE | OBJECT | NON_PRIMITIVE;

export const DISJOINT_DOMAINS: u32 =
  NON_PRIMITIVE | STRING_LIKE | NUMBER_LIKE | BIGINT_LIKE | BOOLEAN_LIKE | ES_SYMBOL_LIKE | VOID_LIKE | NULL;

export const INSTANTIABLE_NON_PRIMITIVE: u32 = TYPE_PARAMETER | INDEXED_ACCESS | CONDITIONAL | SUBSTITUTION;

export const INSTANTIABLE: u32 = INSTANTIABLE_NON_PRIMITIVE | INDEX | TEMPLATE_LITERAL | STRING_MAPPING;

export const STRUCTURED_OR_INSTANTIABLE: u32 =
  OBJECT | TF_UNION | TF_INTERSECTION | INSTANTIABLE_NON_PRIMITIVE | INDEX | TEMPLATE_LITERAL | STRING_MAPPING;

export const INCLUDES_MASK: u32 =
  ANY | UNKNOWN | PRIMITIVE | NEVER | OBJECT | TF_UNION | TF_INTERSECTION | NON_PRIMITIVE | TEMPLATE_LITERAL | STRING_MAPPING;

export const INCLUDES_MISSING_TYPE: u32 = TYPE_PARAMETER;

export const INCLUDES_EMPTY_OBJECT: u32 = CONDITIONAL;

export const INCLUDES_WILDCARD: u32 = INDEXED_ACCESS;

export const INCLUDES_UNRESOLVED: u32 = 1 << 30;

/** `TypeFlagsIncludesError` */
export const INCLUDES_ERROR: u32 = (1 << 31) >>> 0;

/**
 * Distinguishes two types with the same constituents. It's part of a type's interning key, as in
 * `getUnionKey` and `getAliasKey`. `data` doesn't include it, so a named union is a
 * `TypeData.Union` of its members like any other.
 */
export class Provenance implements Value {
  constructor(
    /** `Type.alias` */
    readonly alias: [Sym, Lasting<TypeId[]>] | null,
    /** `UnionType.origin` */
    readonly origin: UnionOrigin,
    /** True if `alias` is the enum whose declared type this is (`enumType.flags |= TypeFlagsEnumLiteral`). */
    public isEnum: boolean,
    /**
     * For a mapped type that `instantiateConstituent` created: the key under which
     * `getObjectTypeInstantiation` stores the result of that `instantiateMappedType`. `null` means
     * it's the type's own key: its type arguments and its alias. Also for a result that's a union
     * of such types and couldn't contain type variables, and for a mapped type that's no longer
     * under its key (`InstantiationKey.nesting`).
     */
    readonly storedUnder: InstantiationKey | null,
    /**
     * `ObjectFlagsArrayLiteral`: the clone of a type reference that `createArrayLiteralType`
     * creates (`cloneTypeReference`), once per reference.
     */
    readonly isArrayLiteral: boolean,
    /**
     * `patternForType[t] != nil` for the clone of a tuple type that
     * `getTypeFromArrayBindingPattern` creates with `includePatternInType`.
     */
    readonly isArrayPattern: boolean,
    /**
     * `couldContainTypeVariables`, for a union that `getUnionTypeWorker` creates with an alias and
     * an `origin` of one type, a named union that has every member. `instantiateTypeWorker` doesn't
     * return it unchanged, because it doesn't compare any alias with `alias`, and `getUnionTypeEx`
     * of the one type is that type. Also for a union or an intersection with a constituent that has
     * `ObjectFlags.HAS_OTHER_INSTANTIATION`, if `alias` has no type arguments and isn't declared at
     * the top level of a file (`isNonGenericTopLevelType`).
     */
    readonly hasOtherInstantiation: boolean,
  ) {}

  equals(this: Pinned<Provenance>, provenance: Pinned<Provenance>): boolean {
    return (
      (this.alias === null || provenance.alias === null
        ? this.alias === null && provenance.alias === null
        : this.alias[0].equals(provenance.alias[0]) && atomAtomsEq(this.alias[1], provenance.alias[1])) &&
      equalsUnionOrigin(this.origin, provenance.origin) &&
      this.isEnum === provenance.isEnum &&
      (this.storedUnder === null || provenance.storedUnder === null
        ? this.storedUnder === null && provenance.storedUnder === null
        : this.storedUnder.equals(provenance.storedUnder)) &&
      this.isArrayLiteral === provenance.isArrayLiteral &&
      this.isArrayPattern === provenance.isArrayPattern &&
      this.hasOtherInstantiation === provenance.hasOtherInstantiation
    );
  }

  eq(this: Pinned<Provenance>, other: Pinned<Provenance>): boolean {
    return this.equals(other);
  }

  static default(): Provenance {
    "use inline";
    return new Provenance(
      /* alias */ null,
      unionOriginDefault(),
      /* isEnum */ false,
      /* storedUnder */ null,
      /* isArrayLiteral */ false,
      /* isArrayPattern */ false,
      /* hasOtherInstantiation */ false,
    );
  }

  hash(this: Pinned<Provenance>, state: Pinned<FxHasher>): void {
    const alias = this.alias;
    state.writeIsize(bitOf(alias !== null));
    if (alias !== null) {
      alias[0].hash2(state);
      boxTypesTypeIdsHash(alias[1], state);
    }
    unionOriginHash(this.origin, state);
    state.writeU8(bitOf(this.isEnum));
    const storedUnder = this.storedUnder;
    state.writeIsize(bitOf(storedUnder !== null));
    if (storedUnder !== null) storedUnder.hash(state);
    state.writeU8(bitOf(this.isArrayLiteral));
    state.writeU8(bitOf(this.isArrayPattern));
    state.writeU8(bitOf(this.hasOtherInstantiation));
  }

  visit<V extends { ty(id: TypeId): void }>(
    this: Pinned<Provenance>,
    visitor: V,
    visit: (self: [Sym, Lasting<TypeId[]>], visitor: V) => void,
    visit2: (self: Lasting<TypeId[]>, visitor: V) => void,
    visit3: (instantiationKey: InstantiationKey, visitor: V) => void,
  ): void {
    "use inline";
    const { alias, origin, storedUnder } = this;
    optionVisit2(alias, visitor, visit);
    unionOriginVisit(origin, visitor, visit2);
    optionVisit(storedUnder, visitor, visit3);
  }

  visit_2(this: Pinned<Provenance>, visitor: Pinned<KeyWriter>): void {
    const { alias, origin, isEnum, storedUnder, isArrayLiteral, isArrayPattern, hasOtherInstantiation } = this;
    optionVisit3(alias, visitor, fnAndFnVisit_SymArenaBoxTypesTypeIdsKeyWriter2, keyWriterPlain_Bool);
    unionOriginVisit2(origin, visitor, keyWriterPlain_DiscriminantMarker, keyWriterPlain_Usize);
    boolVisit_KeyWriter(isEnum, visitor, keyWriterPlain_Bool);
    optionVisit4(storedUnder, visitor, instantiationKeyVisit_KeyWriter, keyWriterPlain_Bool);
    boolVisit_KeyWriter(isArrayLiteral, visitor, keyWriterPlain_Bool);
    boolVisit_KeyWriter(isArrayPattern, visitor, keyWriterPlain_Bool);
    boolVisit_KeyWriter(hasOtherInstantiation, visitor, keyWriterPlain_Bool);
  }

  visit2<V>(this: Pinned<Provenance>, visitor: V, visit: (provenance: Pinned<Provenance>, visitor: V) => void): void {
    "use inline";
    visit(this, visitor);
  }
}

/** `getTypeInstantiationKey`, for `ObjectType.instantiations` of a mapped type. */
export class InstantiationKey implements Value {
  constructor(
    /** `typeArguments`, as `newMapper`. */
    readonly typeArguments: MapperId,
    /**
     * `newAlias`, with its type arguments as a tuple. `null` means it's
     * `instantiateTypeAlias(target.alias, newMapper)`.
     */
    readonly alias: [Sym, TypeId] | null,
    /** `ObjectFlagsCouldContainTypeVariables` of the stored type. */
    readonly couldContainTypeVariables: boolean,
    /**
     * Number of `getObjectTypeInstantiation` calls with this key that were further up the stack
     * from the one that created the type. None of them found an entry, and each assigns
     * `instantiations[key]` when it returns, so the type that stays under the key is the one with 0.
     */
    readonly nesting: u8,
  ) {}

  equals(instantiationKey: InstantiationKey): boolean {
    return (
      this.typeArguments === instantiationKey.typeArguments &&
      (this.alias === null || instantiationKey.alias === null
        ? this.alias === null && instantiationKey.alias === null
        : this.alias[0].equals(instantiationKey.alias[0]) && this.alias[1] === instantiationKey.alias[1]) &&
      this.couldContainTypeVariables === instantiationKey.couldContainTypeVariables &&
      this.nesting === instantiationKey.nesting
    );
  }

  hash(state: Pinned<FxHasher>): void {
    u32Hash(this.typeArguments, state);
    const alias = this.alias;
    state.writeIsize(bitOf(alias !== null));
    if (alias !== null) {
      alias[0].hash2(state);
      u32Hash(alias[1], state);
    }
    state.writeU8(bitOf(this.couldContainTypeVariables));
    state.writeU8(this.nesting);
  }

  visit<V extends { mapper(id: MapperId): void }>(visitor: V, visit: (self: [Sym, TypeId] | null, visitor: V) => void): void {
    const { typeArguments, alias } = this;
    mapperIdVisit(typeArguments, visitor);
    visit(alias, visitor);
  }

  visit_2<V extends { mapper(id: MapperId): void }>(
    visitor: V,
    visit: (self: [Sym, TypeId] | null, visitor: V) => void,
    plainV: (keyWriter: V, value: boolean) => void,
    plainV2: (keyWriter: V, value: u8) => void,
  ): void {
    const { typeArguments, alias, couldContainTypeVariables, nesting } = this;
    mapperIdVisit(typeArguments, visitor);
    visit(alias, visitor);
    boolVisit_KeyWriter(couldContainTypeVariables, visitor, plainV);
    u8Visit_KeyWriter(nesting, visitor, plainV2);
  }
}

export function unionOriginDefault(): UnionOrigin {
  return { kind: UnionOriginKind.None };
}

function unionOriginHash(self: UnionOrigin, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case UnionOriginKind.Union: {
      const self0 = self.value;
      boxTypesTypeIdsHash(self0, state);
      return;
    }
    case UnionOriginKind.Intersection: {
      const self0 = self.value;
      boxTypesTypeIdsHash(self0, state);
      return;
    }
    case UnionOriginKind.Keyof: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    default:
      return;
  }
}

export const enum UnionOriginKind {
  None,
  /** The named unions it was built from, and its remaining members, sorted by `CompareTypes`. */
  Union,
  /** The intersection it is the normal form of. */
  Intersection,
  /** The `keyof T` it is the keys of. */
  Keyof,
}
export type UnionOrigin =
  | { readonly kind: UnionOriginKind.None }
  | { readonly kind: UnionOriginKind.Union; readonly value: Lasting<TypeId[]> }
  | { readonly kind: UnionOriginKind.Intersection; readonly value: Lasting<TypeId[]> }
  | { readonly kind: UnionOriginKind.Keyof; readonly value: TypeId };

/**
 * `TypeData` with its lists borrowed, for `Types.internKey`. Most requested types already exist,
 * and the lists are copied to the arena only if the type is new.
 */
export const enum TypeKeyKind {
  /** The data of another type. */
  Data,
  Union,
  Intersection,
  Ref,
  Tuple,
  Fns,
}
export type TypeKey =
  | { readonly kind: TypeKeyKind.Data; readonly value: Pinned<Held> }
  | { readonly kind: TypeKeyKind.Union; readonly value: Lasting<TypeId[]> }
  | { readonly kind: TypeKeyKind.Intersection; readonly value: Lasting<TypeId[]> }
  | { readonly kind: TypeKeyKind.Ref; readonly target: Sym; readonly args: Lasting<TypeId[]> }
  | { readonly kind: TypeKeyKind.Tuple; readonly elems: Lasting<TypeId[]>; readonly flags: Lasting<Wide[]>; readonly readonly: boolean }
  | { readonly kind: TypeKeyKind.Fns; readonly decls: Lasting<[FileId, FnId][]>; readonly mapper: MapperId };

/** Hashes what `#[derive(Hash)]` hashes for the `TypeData`: the discriminant, then the fields. */
export function typeKeyHash_1581(self: TypeKey, state: Pinned<FxHasher>): void {
  const given = GIVEN.kind;
  switch (self.kind) {
    case TypeKeyKind.Data: {
      const data = self.value;
      heldHash(data, state);
      return;
    }
    case TypeKeyKind.Union: {
      const members = self.value;
      state.writeIsize(HASH_UNION.it.kind);
      state.writeUsize(members.length);
      for (const member of members) u32Hash(member, state);
      return;
    }
    case TypeKeyKind.Intersection: {
      const members = self.value;
      state.writeIsize(HASH_INTERSECTION.it.kind);
      state.writeUsize(members.length);
      for (const member of members) u32Hash(member, state);
      return;
    }
    case TypeKeyKind.Ref: {
      const target = self.target;
      const args = self.args;
      state.writeIsize(REF.it.kind);
      target.hash2(state);
      state.writeIsize(given);
      state.writeUsize(args.length);
      for (const arg of args) u32Hash(arg, state);
      return;
    }
    case TypeKeyKind.Tuple: {
      const elems = self.elems;
      const flags = self.flags;
      const readonly = self.readonly;
      const empty = pinned(new Held({ kind: TypeDataKind.Tuple, elems: typeArgumentsDefault(), flags: arenaBoxEmpty<Wide>(), readonly }));
      state.writeIsize(empty.it.kind);
      state.writeIsize(given);
      state.writeUsize(elems.length);
      for (const elem of elems) u32Hash(elem, state);
      state.writeUsize(flags.length);
      for (const flag of flags) _8InternalBitFlagsHash_FxHasher(flag, state);
      state.writeU8(bitOf(readonly));
      return;
    }
    case TypeKeyKind.Fns: {
      const decls = self.decls;
      const mapper = self.mapper;
      state.writeIsize(FNS.it.kind);
      state.writeUsize(decls.length);
      for (const decl of decls) {
        u32Hash(decl[0], state);
        u32Hash(decl[1], state);
      }
      u32Hash(mapper, state);
      return;
    }
  }
}

function NO_TYPE_ARGUMENTS(): TypeArguments {
  return {
    kind: TypeArgumentsKind.Given,
    value: [],
  };
}

const GIVEN: TypeArguments = NO_TYPE_ARGUMENTS();

const HASH_UNION: Pinned<Held> = new Held({ kind: TypeDataKind.Union, value: [] });

const HASH_INTERSECTION: Pinned<Held> = new Held({ kind: TypeDataKind.Intersection, value: [] });

const REF: Pinned<Held> = new Held({ kind: TypeDataKind.Ref, target: new Sym(FILE_ID_BLANK, 0), args: NO_TYPE_ARGUMENTS() });

export const MAPPER_ID_IDENTITY: MapperId = 0;

const FNS: Pinned<Held> = new Held({ kind: TypeDataKind.Fns, decls: [], mapper: MAPPER_ID_IDENTITY });

function areSameItems(a: Lasting<[u32, u32][]>, b: Lasting<[u32, u32][]>): boolean {
  if (a.length !== b.length) return false;
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, a.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  return allFrom(from, end, i => parts2Eq<u32, u32>(a[i], b[i], atomEq, atomEq));
}

function areSameItems_TypesTypeId(a: Lasting<TypeId[]>, b: Lasting<TypeId[]>): boolean {
  "use inline";
  if (a.length !== b.length) return false;
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, a.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  return allFrom(from, end, i => atomEq(a[i], b[i]));
}

function typeKeyIs(self: TypeKey, data: Pinned<Held>): boolean {
  let key: Lasting<TypeId[]>;
  let shortList: Lasting<TypeId[]>;
  arm: {
    switch (self.kind) {
      case TypeKeyKind.Data:
        return self.value.equals(data);
      case TypeKeyKind.Union:
        if (data.it.kind === TypeDataKind.Union) {
          const key2 = self.value;
          const list = data.it.value;
          key = key2;
          shortList = list;
          break arm;
        }
        break;
      case TypeKeyKind.Intersection:
        if (data.it.kind === TypeDataKind.Intersection) {
          const key2 = self.value;
          const list = data.it.value;
          key = key2;
          shortList = list;
          break arm;
        }
        break;
      case TypeKeyKind.Ref:
        if (data.it.kind === TypeDataKind.Ref && data.it.args.kind === TypeArgumentsKind.Given) {
          const target = self.target;
          const args = self.args;
          const dataTarget = data.it.target;
          const shortList = data.it.args.value;
          return target.equals(dataTarget) && areSameItems_TypesTypeId(args, shortList);
        }
        break;
      case TypeKeyKind.Tuple:
        if (data.it.kind === TypeDataKind.Tuple && data.it.elems.kind === TypeArgumentsKind.Given) {
          const elems = self.elems;
          const flags = self.flags;
          const readonly = self.readonly;
          const shortList = data.it.elems.value;
          const dataFlags = data.it.flags;
          const dataReadonly = data.it.readonly;
          return (
            readonly === dataReadonly &&
            isSameList(elems, shortList, (x, y) => x === y) &&
            isSameList(flags, dataFlags, (x, y) => x.equals(y))
          );
        }
        break;
      case TypeKeyKind.Fns:
        if (data.it.kind === TypeDataKind.Fns) {
          const decls = self.decls;
          const mapper = self.mapper;
          const { decls: list, mapper: dataMapper } = data.it;
          return mapper === dataMapper && areSameItems(decls, list);
        }
        break;
    }
    return false;
  }
  return isSameList<u32>(key, shortList, (x, y) => x === y);
}

function typeKeyToData(self: TypeKey): Held {
  switch (self.kind) {
    case TypeKeyKind.Data: {
      const data = self.value;
      return heldCloneIn(data);
    }
    case TypeKeyKind.Union: {
      const members = self.value;
      return new Held({ kind: TypeDataKind.Union, value: keptIds(members) });
    }
    case TypeKeyKind.Intersection: {
      const members = self.value;
      return new Held({ kind: TypeDataKind.Intersection, value: keptIds(members) });
    }
    case TypeKeyKind.Ref: {
      const target = self.target;
      const args = self.args;
      return new Held({ kind: TypeDataKind.Ref, target, args: typeArgumentsGivenIn(args) });
    }
    case TypeKeyKind.Tuple: {
      const elems = self.elems;
      const flags = self.flags;
      const readonly = self.readonly;
      return new Held({
        kind: TypeDataKind.Tuple,
        elems: typeArgumentsGivenIn(elems),
        flags: arenaBoxCopyFromSliceIn<Wide>(flags),
        readonly,
      });
    }
    case TypeKeyKind.Fns: {
      const decls = self.decls;
      const mapper = self.mapper;
      return new Held({ kind: TypeDataKind.Fns, decls: keptPairs(decls), mapper });
    }
  }
}

/** Same result as `Follow.isBound` on the `TypeData` for this key. */
function typeKeyIsBound(self: TypeKey, own: Pinned<OwnStore>): boolean {
  switch (self.kind) {
    case TypeKeyKind.Data: {
      const data = self.value;
      return FollowIsBound(data, own, followIsBoundToUnimportedFile_HeldHeldTypeData2);
    }
    case TypeKeyKind.Union: {
      const types = self.value;
      return FollowIsBound<Lasting<TypeId[]>>(types, own, areTypesBound);
    }
    case TypeKeyKind.Intersection: {
      const types = self.value;
      return FollowIsBound<Lasting<TypeId[]>>(types, own, areTypesBound);
    }
    case TypeKeyKind.Tuple: {
      const elems = self.elems;
      const flags = self.flags;
      return (
        FollowIsBound<Lasting<TypeId[]>>(elems, own, areTypesBound) ||
        FollowIsBound<Lasting<Wide[]>>(flags, own, followIsBoundToUnimportedFile_ElemFlagss2)
      );
    }
    case TypeKeyKind.Ref: {
      const target = self.target;
      const args = self.args;
      return FollowIsBound(target, own, followIsBoundToUnimportedFile_Sym2) || FollowIsBound<Lasting<TypeId[]>>(args, own, areTypesBound);
    }
    case TypeKeyKind.Fns: {
      const decls = self.decls;
      const mapper = self.mapper;
      return (
        decls.some(x => FollowIsBound<FileId>(x[0], own, followIsBoundToUnimportedFile_FileId2)) ||
        FollowIsBound<MapperId>(mapper, own, followIsBoundToUnimportedFile_MapperId2)
      );
    }
  }
}

/**
 * Same result as `Follow.mentionsOwn` on the `TypeData` for this key. Tuple `flags` are
 * skipped because an element's label is always a declared name, never a task-local atom.
 */
function typeKeyMentionsOwn(self: TypeKey): boolean {
  let types: Lasting<TypeId[]>;
  switch (self.kind) {
    case TypeKeyKind.Data: {
      const data = self.value;
      return mentionsOwn(data, heldHeldVisit_MentionsOwn2);
    }
    case TypeKeyKind.Union: {
      const types2 = self.value;
      types = types2;
      break;
    }
    case TypeKeyKind.Intersection: {
      const types2 = self.value;
      types = types2;
      break;
    }
    case TypeKeyKind.Ref: {
      const types2 = self.args;
      types = types2;
      break;
    }
    case TypeKeyKind.Tuple: {
      const types2 = self.elems;
      types = types2;
      break;
    }
    case TypeKeyKind.Fns:
      return mapperIdIsLocal(self.mapper);
  }
  return types.some(x => typeIdIsLocal(x));
}

function originKeyHash(self: OriginKey, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case OriginKeyKind.Union: {
      const self0 = self.value;
      state.writeUsize(self0.length);
      for (const item of self0) u32Hash(item, state);
      return;
    }
    case OriginKeyKind.Intersection: {
      const self0 = self.value;
      state.writeUsize(self0.length);
      for (const item of self0) u32Hash(item, state);
      return;
    }
    case OriginKeyKind.Keyof: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    default:
      return;
  }
}

/** `UnionOrigin` with its list borrowed. The variants are in the same order, so it hashes like one. */
export const enum OriginKeyKind {
  None,
  Union,
  Intersection,
  Keyof,
}
export type OriginKey =
  | { readonly kind: OriginKeyKind.None }
  | { readonly kind: OriginKeyKind.Union; readonly value: Lasting<TypeId[]> }
  | { readonly kind: OriginKeyKind.Intersection; readonly value: Lasting<TypeId[]> }
  | { readonly kind: OriginKeyKind.Keyof; readonly value: TypeId };

export function originKeyFrom(origin: UnionOrigin): OriginKey {
  switch (origin.kind) {
    case UnionOriginKind.None:
      return { kind: OriginKeyKind.None };
    case UnionOriginKind.Union: {
      const types = origin.value;
      return { kind: OriginKeyKind.Union, value: types };
    }
    case UnionOriginKind.Intersection: {
      const types = origin.value;
      return { kind: OriginKeyKind.Intersection, value: types };
    }
    case UnionOriginKind.Keyof:
      return { kind: OriginKeyKind.Keyof, value: origin.value };
  }
}

/** `Provenance` with its lists borrowed. The fields are in the same order, so it hashes like one. */
export class ProvenanceKey implements Value {
  constructor(
    readonly alias: [Sym, Lasting<TypeId[]>] | null,
    readonly origin: OriginKey,
    public isEnum: boolean,
    readonly storedUnder: InstantiationKey | null,
    readonly isArrayLiteral: boolean,
    readonly isArrayPattern: boolean,
    readonly hasOtherInstantiation: boolean,
  ) {}

  hash(this: Pinned<ProvenanceKey>, state: Pinned<FxHasher>): void {
    const alias = this.alias;
    state.writeIsize(bitOf(alias !== null));
    if (alias !== null) {
      alias[0].hash2(state);
      const all = alias[1];
      state.writeUsize(all.length);
      for (const item of all) u32Hash(item, state);
    }
    originKeyHash(this.origin, state);
    state.writeU8(bitOf(this.isEnum));
    const storedUnder = this.storedUnder;
    state.writeIsize(bitOf(storedUnder !== null));
    if (storedUnder !== null) storedUnder.hash(state);
    state.writeU8(bitOf(this.isArrayLiteral));
    state.writeU8(bitOf(this.isArrayPattern));
    state.writeU8(bitOf(this.hasOtherInstantiation));
  }

  isDefault(this: Pinned<ProvenanceKey>): boolean {
    "use inline";
    const holds = this.alias === null && this.origin.kind === OriginKeyKind.None;
    return (
      holds && !this.isEnum && this.storedUnder === null && !this.isArrayLiteral && !this.isArrayPattern && !this.hasOtherInstantiation
    );
  }

  is(this: Pinned<ProvenanceKey>, provenance: Pinned<Provenance>): boolean {
    const alias = this.alias;
    const provenanceAlias = provenance.alias;
    let isSameAlias: boolean;
    if (alias === null && provenanceAlias === null) {
      isSameAlias = true;
    } else if (alias !== null && provenanceAlias !== null) {
      const [alias2, arguments_] = alias;
      const [dataAlias, list] = provenanceAlias;
      isSameAlias = alias2.equals(dataAlias) && isSameList(arguments_, list, (x, y) => x === y);
    } else {
      isSameAlias = false;
    }
    const origin = this.origin;
    const provenanceOrigin = provenance.origin;
    let isSameOrigin: boolean;
    if (origin.kind === OriginKeyKind.None && provenanceOrigin.kind === UnionOriginKind.None) {
      isSameOrigin = true;
    } else if (
      (origin.kind === OriginKeyKind.Union && provenanceOrigin.kind === UnionOriginKind.Union) ||
      (origin.kind === OriginKeyKind.Intersection && provenanceOrigin.kind === UnionOriginKind.Intersection)
    ) {
      const key = getValueOfOriginKey(origin);
      isSameOrigin = isSameList(key, getValueOfUnionOrigin(provenanceOrigin), (x, y) => x === y);
    } else if (origin.kind === OriginKeyKind.Keyof && provenanceOrigin.kind === UnionOriginKind.Keyof) {
      const key = origin.value;
      isSameOrigin = key === provenanceOrigin.value;
    } else {
      isSameOrigin = false;
    }
    return (
      isSameAlias &&
      isSameOrigin &&
      this.isEnum === provenance.isEnum &&
      (this.storedUnder === null || provenance.storedUnder === null
        ? this.storedUnder === null && provenance.storedUnder === null
        : this.storedUnder.equals(provenance.storedUnder)) &&
      this.isArrayLiteral === provenance.isArrayLiteral &&
      this.isArrayPattern === provenance.isArrayPattern &&
      this.hasOtherInstantiation === provenance.hasOtherInstantiation
    );
  }

  /** Same result as `Follow.isBound` on the `Provenance` for this key. */
  isBound(this: Pinned<ProvenanceKey>, own: Pinned<OwnStore>): boolean {
    const alias = this.alias;
    let holds: boolean =
      alias !== null &&
      (FollowIsBound(alias[0], own, followIsBoundToUnimportedFile_Sym2) || FollowIsBound<Lasting<TypeId[]>>(alias[1], own, areTypesBound));
    if (!holds) {
      const origin = this.origin;
      let holds2: boolean;
      switch (origin.kind) {
        case OriginKeyKind.None:
          holds2 = false;
          break;
        case OriginKeyKind.Union: {
          const types = origin.value;
          holds2 = FollowIsBound<Lasting<TypeId[]>>(types, own, areTypesBound);
          break;
        }
        case OriginKeyKind.Intersection: {
          const types = origin.value;
          holds2 = FollowIsBound<Lasting<TypeId[]>>(types, own, areTypesBound);
          break;
        }
        case OriginKeyKind.Keyof:
          holds2 = FollowIsBound<TypeId>(origin.value, own, followIsBoundToUnimportedFile_TypesTypeId2);
          break;
      }
      holds = holds2;
    }
    return holds || FollowIsBound<InstantiationKey | null>(this.storedUnder, own, followIsBoundToUnimportedFile_OptionInstantiationKey2);
  }

  /** Same result as `Follow.mentionsOwn` on the `Provenance` for this key. */
  mentionsOwn(this: Pinned<ProvenanceKey>): boolean {
    const alias = this.alias;
    let holds: boolean = alias !== null && alias[1].some(x => typeIdIsLocal(x));
    if (!holds) {
      const origin = this.origin;
      let holds2: boolean;
      switch (origin.kind) {
        case OriginKeyKind.None:
          holds2 = false;
          break;
        case OriginKeyKind.Union: {
          const types = origin.value;
          holds2 = types.some(x => typeIdIsLocal(x));
          break;
        }
        case OriginKeyKind.Intersection: {
          const types = origin.value;
          holds2 = types.some(x => typeIdIsLocal(x));
          break;
        }
        case OriginKeyKind.Keyof:
          holds2 = typeIdIsLocal(origin.value);
          break;
      }
      holds = holds2;
    }
    return holds || mentionsOwn(this.storedUnder, optionVisit_InstantiationKeyMentionsOwn2);
  }

  toProvenance(this: Pinned<ProvenanceKey>): Provenance {
    const alias = this.alias;
    const syms: [Sym, Lasting<TypeId[]>] | null = alias !== null ? [alias[0], arenaBoxCopyFromSliceIn(alias[1])] : null;
    const origin = this.origin;
    let unionOrigin: UnionOrigin;
    switch (origin.kind) {
      case OriginKeyKind.None:
        unionOrigin = { kind: UnionOriginKind.None };
        break;
      case OriginKeyKind.Union: {
        const types = origin.value;
        unionOrigin = { kind: UnionOriginKind.Union, value: arenaBoxCopyFromSliceIn<TypeId>(types) };
        break;
      }
      case OriginKeyKind.Intersection: {
        const types = origin.value;
        unionOrigin = { kind: UnionOriginKind.Intersection, value: arenaBoxCopyFromSliceIn<TypeId>(types) };
        break;
      }
      case OriginKeyKind.Keyof:
        unionOrigin = { kind: UnionOriginKind.Keyof, value: origin.value };
        break;
    }
    return new Provenance(
      /* alias */ syms,
      unionOrigin,
      this.isEnum,
      this.storedUnder,
      this.isArrayLiteral,
      this.isArrayPattern,
      this.hasOtherInstantiation,
    );
  }
}

/**
 * Flags that `getUnionTypeEx`, `getIntersectionTypeEx` and `createTypeReferenceEx` set on a type only when they create
 * it, so the first request for the type decides them. A record is created with them already set
 * (`Types.asFirstRequest`). `FROM_TYPE_NODE` is also set later (`Types.markFromTypeNode`): which task requests a published type first depends on timing.
 */
export type FirstRequest = u8;

export const FIRST_REQUEST_NONE: FirstRequest = 0;

/** `ObjectFlagsFromTypeNode` */
export const FIRST_REQUEST_FROM_TYPE_NODE: FirstRequest = 1;

/** `ObjectFlagsPrimitiveUnion` isn't set even though every member is primitive. */
export const FIRST_REQUEST_WITHOUT_PRIMITIVE_UNION: FirstRequest = 1 << 1;

/**
 * `ObjectFlagsIsConstrainedTypeVariable` is set. With `NO_CONSTRAINED_TYPE_VARIABLE`, the
 * request decided that it isn't.
 */
export const FIRST_REQUEST_CONSTRAINED_TYPE_VARIABLE: FirstRequest = 1 << 2;

export const FIRST_REQUEST_NO_CONSTRAINED_TYPE_VARIABLE: FirstRequest = 1 << 3;

function firstRequestHas(self: FirstRequest, flag: FirstRequest): boolean {
  return (self & flag) !== 0;
}

export class TypeRecord implements Value {
  readonly idAt: Inline<Lasting<TypeId[]>, 1>;

  get id(): TypeId {
    return this.idAt[0];
  }

  set id(x: TypeId) {
    this.idAt[0] = x;
  }

  readonly isFromTypeNodeAt: Inline<Lasting<boolean[]>, 1>;

  get isFromTypeNode(): boolean {
    return this.isFromTypeNodeAt[0];
  }

  set isFromTypeNode(x: boolean) {
    this.isFromTypeNodeAt[0] = x;
  }

  readonly constrainedTypeVariableAt: Inline<Bytes, 1> = new Uint8Array(1);

  get constrainedTypeVariable(): u8 {
    return this.constrainedTypeVariableAt[0];
  }

  set constrainedTypeVariable(x: u8) {
    this.constrainedTypeVariableAt[0] = x;
  }

  constructor(
    readonly created: Inline<Pinned<CreatedType>>,
    /**
     * A union or an intersection without type variables whose alias type arguments could contain
     * some: `type Brand<T> = number & {}`. `instantiateTypeWithAlias` instantiates it, and
     * `couldContainTypeVariables` is false for it.
     */
    public hasTypeVariablesInAliasOnly: boolean,
    /** See `Types.markFromTypeNode`. */
    isFromTypeNode: boolean,
    /** See `Types.setConstrainedTypeVariable`: 0 until then, 1 for false, 2 for true. */
    constrainedTypeVariable: u8,
    /** `FirstRequest.WITHOUT_PRIMITIVE_UNION` */
    public isWithoutPrimitiveUnion: boolean,
    id: TypeId,
  ) {
    this.idAt = [id];
    this.isFromTypeNodeAt = [isFromTypeNode];
    this.constrainedTypeVariableAt[0] = constrainedTypeVariable;
  }

  become(this: Pinned<TypeRecord>, other: TypeRecord): void {
    this.created.become(other.created);
    this.hasTypeVariablesInAliasOnly = other.hasTypeVariablesInAliasOnly;
    this.isFromTypeNode = other.isFromTypeNode;
    this.constrainedTypeVariable = other.constrainedTypeVariable;
    this.isWithoutPrimitiveUnion = other.isWithoutPrimitiveUnion;
    this.id = other.id;
  }

  moved(): TypeRecord {
    return new TypeRecord(
      this.created.moved(),
      this.hasTypeVariablesInAliasOnly,
      this.isFromTypeNode,
      this.constrainedTypeVariable,
      this.isWithoutPrimitiveUnion,
      this.id,
    );
  }

  /**
   * `objectFlags` are those that `Types.newRecord` returned with the record. `memberFlagsOf` must return a
   * constituent's `Summary.memberFlags`.
   */
  summary(this: Pinned<TypeRecord>, objectFlags: ObjectFlags, memberFlagsOf: (a: TypeId) => u32): TypeSummary {
    const flags = Types.flagsOf(this.created);
    const class_ = this.instantiationClass(objectFlags);
    const isModuleObject =
      this.created.first.it.kind === TypeDataKind.Anon &&
      (this.created.first.it.origin.kind === OriginKind.Module || this.created.first.it.origin.kind === OriginKind.Namespace);
    const again = this.created.first;
    let memberFlags: u32;
    matched: {
      let members: Lasting<TypeId[]>;
      arm: {
        switch (again.it.kind) {
          case TypeDataKind.Union:
            members = again.it.value;
            break arm;
          case TypeDataKind.Intersection:
            members = again.it.value;
            break arm;
          case TypeDataKind.Anon:
            if (again.it.origin.kind === OriginKind.Mapped) {
              memberFlags = (flags | IS_MAPPED_TYPE) >>> 0;
              break matched;
            }
            memberFlags = (flags | IS_PLAIN_OBJECT) >>> 0;
            break matched;
          case TypeDataKind.Ref:
          case TypeDataKind.Tuple:
          case TypeDataKind.Fns:
          case TypeDataKind.Synth:
          case TypeDataKind.ReverseMapped:
            memberFlags = (flags | IS_PLAIN_OBJECT) >>> 0;
            break matched;
          case TypeDataKind.StringLit:
            if (again.it.fresh) {
              memberFlags = (flags | HAS_FRESH_LITERAL) >>> 0;
              break matched;
            }
            break;
          case TypeDataKind.NumberLit:
            if (again.it.fresh) {
              memberFlags = (flags | HAS_FRESH_LITERAL) >>> 0;
              break matched;
            }
            break;
          case TypeDataKind.BigIntLit:
            if (again.it.fresh) {
              memberFlags = (flags | HAS_FRESH_LITERAL) >>> 0;
              break matched;
            }
            break;
          case TypeDataKind.BoolLit:
            if (again.it.fresh) {
              memberFlags = (flags | HAS_FRESH_LITERAL) >>> 0;
              break matched;
            }
            break;
          case TypeDataKind.EnumLit:
            if (again.it.fresh) {
              memberFlags = (flags | HAS_FRESH_LITERAL) >>> 0;
              break matched;
            }
            break;
          case TypeDataKind.Enum:
            if (again.it.fresh) {
              memberFlags = (flags | HAS_FRESH_LITERAL) >>> 0;
              break matched;
            }
            break;
        }
        memberFlags = flags;
        break matched;
      }
      const all = members;
      let sum: u32 = 0;
      for (const item of all) sum = (sum | memberFlagsOf(item)) >>> 0;
      memberFlags = sum & ~(IS_PLAIN_OBJECT | IS_MAPPED_TYPE);
    }
    return new TypeSummary(flags, objectFlags, class_, memberFlags, isModuleObject);
  }

  instantiationClass(this: Pinned<TypeRecord>, objectFlags: ObjectFlags): InstantiationClass {
    "use inline";
    const isChanged = OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES | OBJECT_FLAGS_HAS_OTHER_INSTANTIATION;
    if ((objectFlags & isChanged) === 0 && !this.hasTypeVariablesInAliasOnly) return InstantiationClass.Unchanged;
    if (
      this.created.first.it.kind === TypeDataKind.TypeParam ||
      this.created.first.it.kind === TypeDataKind.ThisParam ||
      this.created.first.it.kind === TypeDataKind.Marker
    )
      return InstantiationClass.TypeParameter;
    return InstantiationClass.Other;
  }

  isSame(this: Pinned<TypeRecord>, other: Pinned<TypeRecord>): boolean {
    return this.created.equals(other.created);
  }

  static hole(): TypeRecord {
    "use inline";
    return new TypeRecord(
      /* created */ new CreatedType(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Unresolved }), null),
      /* hasTypeVariablesInAliasOnly */ false,
      /* isFromTypeNode */ false,
      /* constrainedTypeVariable */ 0,
      /* isWithoutPrimitiveUnion */ false,
      TYPE_ID_BLANK,
    );
  }
}

export class MapperRecord implements Value {
  constructor(
    readonly pairs: Lasting<[TypeId, TypeId][]>,
    readonly flags: ObjectFlags,
  ) {}
}

/**
 * A type's position in `Types.contentOrder`. Computed from the interning key the first time something asks for it,
 * which never happens for most types. It contains no ids, so it's the same in every task, at every thread count and in
 * every run.
 */
export class Rank implements Value {
  constructor(
    /**
     * One more than the greatest height of any type the key mentions, directly or through a mapper, a signature, an
     * alias or an origin. 1 if it mentions none. So a type sorts after every type it's built from.
     */
    readonly height: u32,
    /**
     * The last piece of syntax the key mentions, directly or through the types in it: the file number in the high 32
     * bits, the number of a node or symbol in that file in the low 32. 0 if it mentions none. tsgo creates a type when
     * it reaches the syntax that needs it, so of two types, the one that mentions later syntax usually has the
     * higher id there.
     */
    readonly lastSyntax: u64,
    /**
     * A hash of the key with every id replaced by what it refers to: a type by its own `content`, a mapper, a
     * signature or a component list by its contents, an atom by its text, and a symbol or node by its file and its
     * number in the file.
     */
    readonly content: u64,
  ) {}
}

/** The rank hasn't been computed. A computed rank has a height of at least 1. */
const RANK_NONE: Rank = new Rank(0, 0n, 0n);

/** The facts about a type that are read most often. The record itself is read for its `TypeData`. */
class TypeSummary implements Value {
  constructor(
    readonly flags: u32,
    readonly objectFlags: ObjectFlags,
    readonly class_: InstantiationClass,
    readonly memberFlags: u32,
    readonly isModuleObject: boolean,
  ) {}

  /** Returns the initial value of `Summary.facts`. */
  facts(): u8 {
    "use inline";
    if (this.isModuleObject) return IS_MODULE_OBJECT;
    return 0;
  }
}

/** How `instantiateTypeWithAlias` handles a type. */
export const enum InstantiationClass {
  /** Neither the type nor its alias type arguments could contain type variables. */
  Unchanged,
  /** Looked up in the mapper. */
  TypeParameter,
  Other,
}

/** Placeholder for an id with no type. */
const TYPE_SUMMARY_NOTHING: TypeSummary = new TypeSummary(
  /* flags */ 0,
  /* objectFlags */ 0,
  InstantiationClass.Unchanged,
  /* memberFlags */ 0,
  /* isModuleObject */ false,
);

/** Set when the type is created. See `Types.isModuleObject`. */
const IS_MODULE_OBJECT: u8 = 1 << 7;

const COULD_CONTAIN_TYPE_VARIABLES_COMPUTED: u8 = 1;

const COULD_CONTAIN_TYPE_VARIABLES: u8 = 1 << 1;

const GENERIC_OBJECT_FLAGS_COMPUTED: u8 = 1 << 2;

const IS_GENERIC_OBJECT_TYPE: u8 = 1 << 3;

const IS_GENERIC_INDEX_TYPE: u8 = 1 << 4;

const HAS_GENERIC_ARGUMENTS_COMPUTED: u8 = 1 << 5;

const HAS_GENERIC_ARGUMENTS: u8 = 1 << 6;

/**
 * A type's `TypeRecord.summary` and the place of its `Rank`. Four per cache line.
 *
 * The fields are atomic because `set` writes to a `Summary` that `TypeStore.reserveIds` has already added to the
 * shared table. `Relaxed` is enough for the fields `set` writes, because a thread only gets a type's id through
 * something that orders the creator's earlier writes before the read (see `AppendVec`). The rank is written later, by
 * any thread. See `Types.setRank`.
 */
class Summary implements Value {
  readonly flagsAt: Inline<Lasting<u32[]>, 1>;

  get flags(): u32 {
    return this.flagsAt[0];
  }

  set flags(x: u32) {
    this.flagsAt[0] = x;
  }

  readonly memberFlagsAt: Inline<Lasting<u32[]>, 1>;

  get memberFlags(): u32 {
    return this.memberFlagsAt[0];
  }

  set memberFlags(x: u32) {
    this.memberFlagsAt[0] = x;
  }

  readonly objectFlagsAt: Inline<Lasting<u16[]>, 1>;

  get objectFlags(): u16 {
    return this.objectFlagsAt[0];
  }

  set objectFlags(x: u16) {
    this.objectFlagsAt[0] = x;
  }

  readonly class_At: Inline<Bytes, 1> = new Uint8Array(1);

  get class_(): u8 {
    return this.class_At[0];
  }

  set class_(x: u8) {
    this.class_At[0] = x;
  }

  readonly factsAt: Inline<Bytes, 1> = new Uint8Array(1);

  get facts(): u8 {
    return this.factsAt[0];
  }

  set facts(x: u8) {
    this.factsAt[0] = x;
  }

  readonly rankAt: Inline<Lasting<u32[]>, 1>;

  get rank(): u32 {
    return this.rankAt[0];
  }

  set rank(x: u32) {
    this.rankAt[0] = x;
  }

  constructor(
    flags: u32,
    /** See `Types.memberFlags`. The top three bits aren't type flags (see `HAS_FRESH_LITERAL`). */
    memberFlags: u32,
    /** `ObjectFlags.bits` */
    objectFlags: u16,
    /** An `InstantiationClass` as a `u8`. */
    class_: u8,
    /**
     * Facts the checker has learned about the type since it was created, plus one bit set at
     * creation. See `fact` for the bits and `Types.addFacts` for what may be stored here. Facts
     * learned about a task-local type aren't published with it.
     */
    facts: u8,
    /**
     * 0 if the rank hasn't been computed, else one more than its index in `TypeStore.ranks`, or in `OwnStore.ranks`
     * for a task-local type.
     */
    rank: u32,
  ) {
    this.flagsAt = [flags];
    this.memberFlagsAt = [memberFlags];
    this.objectFlagsAt = [objectFlags];
    this.class_At[0] = class_;
    this.factsAt[0] = facts;
    this.rankAt = [rank];
  }

  become(this: Pinned<Summary>, other: Summary): void {
    this.flags = other.flags;
    this.memberFlags = other.memberFlags;
    this.objectFlags = other.objectFlags;
    this.class_ = other.class_;
    this.facts = other.facts;
    this.rank = other.rank;
  }

  moved(): Summary {
    return new Summary(this.flags, this.memberFlags, this.objectFlags, this.class_, this.facts, this.rank);
  }

  /** The type has no rank yet. */
  static new(summary: TypeSummary): Summary {
    "use inline";
    return new Summary(summary.flags, summary.memberFlags, summary.objectFlags, summary.class_, summary.facts(), /* rank */ 0);
  }

  /** Must be called before any other thread can get the type's id. */
  set(this: Pinned<Summary>, summary: TypeSummary): void {
    const given = summary.flags;
    this.flagsAt[0] = given;
    const summaryGiven = summary.memberFlags;
    this.memberFlagsAt[0] = summaryGiven;
    const given2 = summary.objectFlags;
    this.objectFlagsAt[0] = given2;
    const given3 = summary.class_;
    this.class_At[0] = given3;
    const given4 = summary.facts();
    this.factsAt[0] = given4;
  }

  getFlags(this: Pinned<Summary>): u32 {
    return this.flagsAt[0];
  }

  getObjectFlags(this: Pinned<Summary>): ObjectFlags {
    return this.objectFlagsAt[0];
  }

  isPlainObject(this: Pinned<Summary>): boolean {
    return (this.memberFlagsAt[0] & IS_PLAIN_OBJECT) !== 0;
  }

  /**
   * Returns `ObjectFlagsCouldContainTypeVariables`, or `null` if
   * `ObjectFlagsCouldContainTypeVariablesComputed` isn't set.
   */
  couldContainTypeVariables(this: Pinned<Summary>): boolean | null {
    "use inline";
    const facts = this.factsAt[0];
    return (facts & COULD_CONTAIN_TYPE_VARIABLES_COMPUTED) !== 0 ? (facts & COULD_CONTAIN_TYPE_VARIABLES) !== 0 : null;
  }
}

/** Inverse of `as u8`. */
function instantiationClassFromU8(number: u8): InstantiationClass {
  "use inline";
  if (number === 0) return InstantiationClass.Unchanged;
  if (number === 1) return InstantiationClass.TypeParameter;
  return InstantiationClass.Other;
}

/**
 * One of three extra bits in `Summary.memberFlags`, which no type flag uses. See
 * `Types.hasFreshLiteral`.
 */
const HAS_FRESH_LITERAL: u32 = 1 << 29;

/** The type itself is an object type other than a mapped type or an evolving array type. */
const IS_PLAIN_OBJECT: u32 = 1 << 30;

/** The type itself is a mapped type. */
const IS_MAPPED_TYPE: u32 = (1 << 31) >>> 0;

function arenaBoxIsSame(self: Lasting<IndexComponent[]>, other: Lasting<IndexComponent[]>): boolean {
  "use inline";
  return isSameList<IndexComponent>(self, other, (x, y) => equalsIndexComponent(x, y));
}

function arenaBoxHole(): Lasting<IndexComponent[]> {
  return arenaBoxEmpty<IndexComponent>();
}

function mapperRecordIsSame(self: MapperRecord, other: MapperRecord): boolean {
  return isSameList<[u32, u32]>(self.pairs, other.pairs, (x, y) => x[0] === y[0] && x[1] === y[1]);
}

function mapperRecordHole(): MapperRecord {
  "use inline";
  return new MapperRecord([], 0);
}

function sigDataIsSame(self: SigData, other: SigData): boolean {
  return equalsSigData(self, other);
}

function sigDataHole(): SigData {
  return { kind: SigDataKind.WithReturn, sig: 0xffffffff, ret: TYPE_ID_BLANK };
}

/**
 * The published records of one kind. `find` is lock-free and doesn't write.
 *
 * `add` is for the constants, before the first task. After `TypeStore.shareRecords`, tasks add records while other
 * tasks read:
 * - A task reserves a range of ids under a lock (`reserve`), then assigns them to its records one at a time. A single
 *   counter shared by all threads would be written on every creation. Ids from different threads would also
 *   interleave, so every table keyed by id would have cells from several threads in one cache line.
 * - An id is final as soon as it's assigned, and doesn't reflect when its record was created. So nothing may depend on
 *   id order, which is why types are ordered by `Types.contentOrder`.
 * - `publishRecord` keeps at most one record per key at any time, so there's nothing to merge.
 */
class Interned<V, U> implements Value {
  constructor(
    public index: WindowedSlots,
    /**
     * Arena-allocated so that a task can borrow them for as long as it may live (see `Segmented.getLayered`). The
     * slot for an id at or above `firstPublishedId` contains `Record.hole` until `publishRecord` fills it.
     */
    public items: Pinned<Segmented<V, U>>,
    /** First id that `publishRecord` may fill. `u32::MAX` until `startPublishing` is called. */
    public firstPublishedId: u32,
  ) {}

  moved(): Interned<V, U> {
    return new Interned<V, U>(this.index, this.items, this.firstPublishedId);
  }

  become(this: Pinned<Interned<V, U>>, other: Interned<V, U>): void {
    this.index = other.index;
    this.items = other.items;
    this.firstPublishedId = other.firstPublishedId;
  }

  static newIn<V, U>(session: Pinned<Session>): Interned<V, U> {
    const items = pinned(Segmented.newIn<V, U>(session));
    return new Interned<V, U>(new WindowedSlots(), alloc(items), 0xffffffff);
  }

  /** Returns the record for `id`, which must be a published id. */
  getIndexComponents(
    this: Pinned<Interned<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>,
    id: u32,
  ): Lasting<IndexComponent[]> {
    "use inline";
    return this.items.getIndexComponents(id);
  }

  /** Returns the record for `id`, which must be a published id. */
  get<V>(this: Pinned<Interned<V, V>>, id: u32): V {
    "use inline";
    return this.items.get<V>(id);
  }

  /** Returns the record for `id`, which must be a published id. */
  getTypeRecord(this: Pinned<Interned<Pinned<TypeRecord>, TypeRecord>>, id: u32): Pinned<TypeRecord> {
    return this.items.get_2(id);
  }

  /** `spread` is the hash of the key being looked up. */
  findIndexComponents(
    this: Pinned<Interned<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>,
    spread: u64,
    isMatch: (a: Lasting<IndexComponent[]>) => boolean,
  ): u32 | null {
    const isMatch2 = (i: u32): boolean => isMatch(this.getIndexComponents(i));
    return this.index.find(spread, isMatch2);
  }

  /** `spread` is the hash of the key being looked up. */
  find<V>(this: Pinned<Interned<V, V>>, spread: u64, isMatch: (a: V) => boolean): u32 | null {
    const isMatch2 = (i: u32): boolean => isMatch(this.get<V>(i));
    return this.index.find(spread, isMatch2);
  }

  /** `spread` is the hash of the key being looked up. */
  findTypeRecord(
    this: Pinned<Interned<Pinned<TypeRecord>, TypeRecord>>,
    spread: u64,
    isMatch: (a: Pinned<TypeRecord>) => boolean,
  ): u32 | null {
    const isMatch2 = (i: u32): boolean => isMatch(this.getTypeRecord(i));
    return this.index.find(spread, isMatch2);
  }

  /**
   * After this call, tasks add records with `reserve` and `publishRecord`, and nothing else may add to
   * `items`.
   */
  startPublishing(this: Pinned<Interned<V, U>>): void {
    this.firstPublishedId = this.items.getLen();
  }

  /** Reserves `count` consecutive ids for the caller. */
  reserve(
    this: Pinned<Interned<V, U>>,
    count: u32,
    whenReserved: () => void,
    write: (segmented: Pinned<Segmented<V, U>>, index: u32, value: V) => void,
    hole: () => V,
  ): Placeholders {
    return this.items.addPlaceholders(count, whenReserved, hole, write);
  }

  /** Reserves `count` consecutive ids for the caller. */
  reserveTypeRecord(this: Pinned<Interned<Pinned<TypeRecord>, TypeRecord>>, count: u32, whenReserved: () => void): Placeholders {
    "use inline";
    return this.items.addPlaceholders(
      count,
      whenReserved,
      () => {
        return TypeRecord.hole();
      },
      ownWrite_2,
    );
  }

  /**
   * Publishes `record` unless another thread has published an equal one since the caller's lookup. Returns the id of
   * the published record. Every id in `record` must be published. `id` must come from `reserve` and be used for this
   * record only. `spread` is the record's lookup hash.
   *
   * The index lookup and insert run under the shard's lock, so if two threads race on the same key, one adds its id
   * and the other thread finds it. The losing thread's record stays in its slot, and nothing refers to it.
   */
  publishRecordIndexComponents(
    this: Pinned<Interned<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>,
    spread: u64,
    id: Placeholder,
    record: Lasting<IndexComponent[]>,
  ): u32 {
    const id2 = id.index;
    const storedRecord = this.items.replaceIndexComponents(id, record);
    return this.index.findOrAdd(
      spread,
      other => arenaBoxIsSame(storedRecord, this.getIndexComponents(other)),
      () => id2,
    );
  }

  /**
   * Publishes `record` unless another thread has published an equal one since the caller's lookup. Returns the id of
   * the published record. Every id in `record` must be published. `id` must come from `reserve` and be used for this
   * record only. `spread` is the record's lookup hash.
   *
   * The index lookup and insert run under the shard's lock, so if two threads race on the same key, one adds its id
   * and the other thread finds it. The losing thread's record stays in its slot, and nothing refers to it.
   */
  publishRecord<V>(
    this: Pinned<Interned<V, V>>,
    spread: u64,
    id: Placeholder,
    record: V,
    isSame: (mapperRecord: V, other: V) => boolean,
  ): u32 {
    const id2 = id.index;
    const storedRecord = this.items.replace(id, record);
    return this.index.findOrAdd(
      spread,
      other => isSame(storedRecord, this.get<V>(other)),
      () => id2,
    );
  }

  /**
   * Publishes `record` unless another thread has published an equal one since the caller's lookup. Returns the id of
   * the published record. Every id in `record` must be published. `id` must come from `reserve` and be used for this
   * record only. `spread` is the record's lookup hash.
   *
   * The index lookup and insert run under the shard's lock, so if two threads race on the same key, one adds its id
   * and the other thread finds it. The losing thread's record stays in its slot, and nothing refers to it.
   */
  publishRecordTypeRecord(
    this: Pinned<Interned<Pinned<TypeRecord>, TypeRecord>>,
    spread: u64,
    id: Placeholder,
    record: Pinned<TypeRecord>,
  ): u32 {
    const id2 = id.index;
    const storedRecord = this.items.replaceTypeRecord(id, record);
    return this.index.findOrAdd(
      spread,
      other => storedRecord.isSame(this.getTypeRecord(other)),
      () => id2,
    );
  }

  /** Assigns the next id to `item`, which must not be present yet. `spread` is its lookup hash. */
  add(
    this: Pinned<Interned<V, U>>,
    spread: u64,
    segmented: V,
    write: (segmented: Pinned<Segmented<V, U>>, index: u32, value: V) => void,
  ): u32 {
    return this.index.findOrAdd(
      spread,
      given => false,
      () => this.items.push(segmented, write),
    );
  }
}

/** The kinds of records. */
export const enum Kind {
  Atom,
  Components,
  Mapper,
  Sig,
  Type,
}

function bitsHas(self: Pinned<Vec<u64>>, index: usize): boolean {
  "use inline";
  const at = Math.trunc(index / 64);
  return at < self.length && ((self.room[at] >> u64(index % 64)) & 1n) !== 0n;
}

function bitsSet(self: Pinned<Vec<u64>>, index: usize): void {
  "use inline";
  if (Math.trunc(index / 64) >= self.length) self.resize(Math.trunc(index / 64) + 1, 0n);
  self.room[Math.trunc(index / 64)] |= wrapU64(1n << u64(index % 64));
}

class IdSet implements Value {
  /** For each run of ids, 0 or one more than the index of its first word. */
  private readonly wordsOfRuns: Inline<Pinned<Vec<u32>>> = new Vec<u32>();
  private readonly words: Inline<Pinned<Vec<u64>>> = new Vec<u64>();

  static new(): IdSet {
    return new IdSet();
  }

  has(this: Pinned<IdSet>, id: u32): boolean {
    const run = Math.trunc(id / ID_SET_IDS_PER_RUN);
    if (run >= this.wordsOfRuns.length) return false;
    const afterFirstWord = this.wordsOfRuns.room[run];
    if (afterFirstWord === 0) return false;
    return ((this.words.room[afterFirstWord - 1 + Math.trunc((id % ID_SET_IDS_PER_RUN) / 64)] >> u64(id % 64)) & 1n) !== 0n;
  }

  set(this: Pinned<IdSet>, id: u32): void {
    const run = Math.trunc(id / ID_SET_IDS_PER_RUN);
    if (run >= this.wordsOfRuns.length) this.wordsOfRuns.resize(run + 1, 0);
    if (this.wordsOfRuns.room[run] === 0) {
      this.wordsOfRuns.room[run] = (this.words.length + 1) >>> 0;
      this.words.resize(this.words.length + ID_SET_WORDS_PER_RUN, 0n);
    }
    this.words.room[this.wordsOfRuns.room[run] - 1 + Math.trunc((id % ID_SET_IDS_PER_RUN) / 64)] |= wrapU64(1n << u64(id % 64));
  }

  clear(this: Pinned<IdSet>): void {
    "use inline";
    this.wordsOfRuns.length = 0;
    this.words.length = 0;
  }
}

const ID_SET_IDS_PER_RUN: u32 = 0x400;

const ID_SET_WORDS_PER_RUN: u32 = 16;

/** The task-local records of one kind. Their ids have `LOCAL` set, above the index bits. */
class OwnRecords<V, U> implements Value {
  constructor(
    /** They never move. */
    readonly records: Inline<Pinned<Segmented2<V, U>>>,
    /** Lookup index for the task-local records. */
    readonly found: Inline<Pinned<HashIndex>>,
    /**
     * One bit per record, set if the record is bound. A bound record references a node or a symbol
     * of a file that nothing imports, or a record that does. It's never published, so the HIR of
     * such a file can be freed with its task. Empty for atoms.
     */
    readonly bound: Inline<Pinned<Vec<u64>>>,
  ) {}

  moved(): OwnRecords<V, U> {
    return new OwnRecords<V, U>(this.records.moved(), this.found.moved(), this.bound.moved());
  }

  /**
   * `published` contains the published records of the same kind. Pass `null` if `getLayered`
   * doesn't need to find them. `arena` must be `OwnStore.arena`.
   */
  static newIn<V, U>(published: Pinned<Segmented<V, U>> | null): OwnRecords<V, U> {
    const records = pinned(Segmented2.newIn<V, U>());
    if (published !== null) records.layerOver(published.elements());
    return new OwnRecords<V, U>(records.moved(), HashIndex.default(), new Vec<u64>());
  }

  push(
    this: Pinned<OwnRecords<V, U>>,
    record: V,
    isBound: boolean,
    write: (segmented: Pinned<Segmented2<V, U>>, index: u32, value: V) => void,
  ): void {
    "use inline";
    this.noteBound(this.records.push(record, write), isBound);
  }

  private noteBound(this: Pinned<OwnRecords<V, U>>, index: u32, isBound: boolean): void {
    if (index % 64 === 0) this.bound.push(0n);
    if (isBound) bitsSet(this.bound, index);
  }

  isBound(this: Pinned<OwnRecords<V, U>>, index: u32): boolean {
    "use inline";
    return bitsHas(this.bound, index);
  }

  clear_2(this: Pinned<OwnRecords<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>): void {
    const { records, found, bound } = this;
    records.clear();
    found.clear();
    bound.length = 0;
  }

  clear<V>(this: Pinned<OwnRecords<V, V>>): void {
    const { records, found, bound } = this;
    records.clear();
    found.clear();
    bound.length = 0;
  }

  clear_3(this: Pinned<OwnRecords<Pinned<TypeRecord>, TypeRecord>>): void {
    const { records, found, bound } = this;
    records.clear();
    found.clear();
    bound.length = 0;
  }
}

/** Controls whether a task publishes the records it creates. */
export const enum Sharing {
  /** The task finds records that other tasks publish. Records it creates stay task-local. */
  Finds,
  /** The task publishes each record as it creates it, unless the record is bound. */
  Publishes,
}

/** Where a new record goes. */
const enum DestinationKind {
  /** The task's own records. */
  Own,
  /** The published records, under this id. */
  Published,
}
type Destination =
  | { readonly kind: DestinationKind.Own; readonly isBound: boolean }
  | { readonly kind: DestinationKind.Published; readonly value: Placeholder };

/** Returns the record's id. `own` is its id if it's task-local. */
function destinationId(self: Destination, own: u32): u32 {
  "use inline";
  if (self.kind === DestinationKind.Own) return own;
  return self.value.index;
}

/**
 * All task-local records: atoms, lists of index components, mappers, signatures, types. A field of
 * `Task`. No other task sees it. A record that the task publishes is created in the shared store
 * instead, and these are dropped with the task.
 */
export class OwnStore implements Value {
  /** What `Types.newRecord` returns. It's copied to where it belongs before the next call. */
  readonly newestRecord: Inline<Pinned<TypeRecord>> = TypeRecord.hole();

  constructor(
    readonly types: Inline<Pinned<OwnRecords<Pinned<TypeRecord>, TypeRecord>>>,
    /**
     * The files that the task has visited and that nothing imports, indexed by `FileId`. No other
     * task can reference a node or a symbol of such a file. If it's empty, nothing is bound.
     */
    readonly unimportedFiles: Inline<Pinned<Vec<u64>>>,
    /** Files the task has visited, indexed by `FileId`. */
    readonly visitedFiles: Inline<Pinned<Vec<u64>>>,
    readonly atoms: Inline<Pinned<OwnRecords<Bytes, Bytes>>>,
    readonly components: Inline<Pinned<OwnRecords<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>>,
    readonly mappers: Inline<Pinned<OwnRecords<MapperRecord, MapperRecord>>>,
    readonly sigs: Inline<Pinned<OwnRecords<SigData, SigData>>>,
    readonly summaries: Inline<Pinned<Segmented2<Pinned<Summary>, Summary>>>,
    /** See `Summary.rank`. */
    readonly ranks: Inline<Pinned<Vec<Rank>>>,
    /**
     * Ids the task has reserved but not used yet, by pool (`ID_POOLS`). Only used with
     * `Sharing.Publishes`.
     */
    readonly ids: Inline<Lasting<Placeholders[]>, 11>,
    /**
     * By kind, the records this task published that reference a node or symbol in one of `visitedFiles`, directly or
     * through another record. Indexed by id.
     */
    readonly ofVisitedFiles: Inline<Lasting<Pinned<IdSet>[]>, 5>,
    /** Number of ids the task has used for published records, by kind. */
    readonly published: Inline<Lasting<u32[]>, 5>,
    public sharing: Sharing,
    /** See `Types.isUnresolvedName`. */
    public hasUnresolvedNames: boolean,
    /** See `Types.asFirstRequest`. */
    public firstRequest: u8,
  ) {}

  /**
   * `arena` must belong to the thread that runs the task. `published` is the store the task
   * reads besides its own records, and the only store a `Types` may pair with this one.
   */
  static newIn(published: Pinned<TypeStore>): OwnStore {
    const summaries = pinned(Segmented2.newIn<Pinned<Summary>, Summary>());
    summaries.layerOver(published.summaries.elements());
    const atoms = pinned(OwnRecords.newIn<Bytes, Bytes>(null));
    const components = pinned(OwnRecords.newIn<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>(published.components.items));
    const mappers = pinned(OwnRecords.newIn<MapperRecord, MapperRecord>(published.mappers.items));
    const sigs = pinned(OwnRecords.newIn<SigData, SigData>(published.sigs.items));
    const types = pinned(OwnRecords.newIn<Pinned<TypeRecord>, TypeRecord>(published.types.items));
    const ids: Lasting<Placeholders[]> = [
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
    ];
    const published2: Lasting<u32[]> = [0, 0, 0, 0, 0];
    const ofVisitedFiles = pinned(IdSet.new());
    const ofVisitedFiles2 = pinned(IdSet.new());
    const ofVisitedFiles3 = pinned(IdSet.new());
    const ofVisitedFiles4 = pinned(IdSet.new());
    const ofVisitedFiles5 = pinned(IdSet.new());
    return new OwnStore(
      types.moved(),
      /* unimportedFiles */ new Vec<u64>(),
      /* visitedFiles */ new Vec<u64>(),
      atoms.moved(),
      components.moved(),
      mappers.moved(),
      sigs.moved(),
      summaries.moved(),
      /* ranks */ new Vec<Rank>(),
      ids.slice(),
      [ofVisitedFiles, ofVisitedFiles2, ofVisitedFiles3, ofVisitedFiles4, ofVisitedFiles5],
      published2.slice(),
      Sharing.Finds,
      /* hasUnresolvedNames */ false,
      FIRST_REQUEST_NONE,
    );
  }

  /** Must be called before the task creates anything. */
  setSharing(this: Pinned<OwnStore>, sharing: Sharing): void {
    this.sharing = sharing;
  }

  /** Counts an atom the task is about to publish, so that `created` includes it. */
  countPublishedAtom(this: Pinned<OwnStore>): void {
    this.published[0] = (this.published[0] + 1) >>> 0;
  }

  /**
   * Resets the store to what `newIn` returned. The record tables keep their addresses and
   * part of their memory.
   */
  clear(this: Pinned<OwnStore>): void {
    // Destructures every field, so adding a field without handling it here is a compile error.
    const { atoms, components, mappers, sigs, types, unimportedFiles } = this;
    const ids = this.ids;
    const published = this.published;
    const { visitedFiles, summaries, ranks } = this;
    atoms.clear();
    components.clear_2();
    mappers.clear();
    sigs.clear();
    types.clear_3();
    summaries.clear();
    ranks.length = 0;
    unimportedFiles.length = 0;
    this.hasUnresolvedNames = false;
    this.firstRequest = FIRST_REQUEST_NONE;
    this.sharing = Sharing.Finds;
    copyOver(ids, 0, [
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
      Placeholders.default(),
    ]);
    copyOver(published, 0, [0, 0, 0, 0, 0]);
    visitedFiles.length = 0;
    for (const records of this.ofVisitedFiles) records.clear();
  }

  /** Call this before the task visits `file`. */
  addVisitedFile(this: Pinned<OwnStore>, file: FileId): void {
    bitsSet(this.visitedFiles, file);
  }

  /**
   * Call this before the task visits `file`, which nothing imports. From now on every record that
   * references `file` is bound.
   */
  addUnimportedFile(this: Pinned<OwnStore>, file: FileId): void {
    bitsSet(this.unimportedFiles, file);
  }

  hasUnimportedFiles(this: Pinned<OwnStore>): boolean {
    return this.unimportedFiles.length !== 0;
  }

  isTypeBound(this: Pinned<OwnStore>, id: TypeId): boolean {
    return isLocalNumber(id) && this.types.isBound((id & ~LOCAL) >>> 0);
  }

  isSigBound(this: Pinned<OwnStore>, id: SigId): boolean {
    return isLocalNumber(id) && this.sigs.isBound((id & ~LOCAL) >>> 0);
  }

  isMapperBound(this: Pinned<OwnStore>, id: MapperId): boolean {
    return isLocalNumber(id) && this.mappers.isBound((id & ~LOCAL) >>> 0);
  }

  isFileBound(this: Pinned<OwnStore>, file: FileId): boolean {
    return bitsHas(this.unimportedFiles, file);
  }

  hasVisited(this: Pinned<OwnStore>, file: FileId): boolean {
    return bitsHas(this.visitedFiles, file);
  }

  /** See `Follow.isOfVisitedFile`. */
  isOfVisitedFile(this: Pinned<OwnStore>, kind: Kind, id: u32): boolean {
    return !isLocalNumber(id) && this.ofVisitedFiles[kind].has(id);
  }

  /** True if nothing has been created. */
  isEmpty(this: Pinned<OwnStore>): boolean {
    "use inline";
    const lengths = this.lengths();
    return lengths[0] === 0 && lengths[1] === 0 && lengths[2] === 0 && lengths[3] === 0 && lengths[4] === 0;
  }

  /** Returns a task-local atom's text. */
  atomBytes(this: Pinned<OwnStore>, atom: SemaAtom): Bytes {
    "use inline";
    return this.atoms.records.get((atom & ~LOCAL) >>> 0);
  }

  /** Returns the task-local atom for `text`, if there is one. `spread` is the hash of `text`. */
  findAtom(this: Pinned<OwnStore>, spread: u64, text: Bytes): SemaAtom | null {
    const isMatch = (id: u32): boolean => isSame(this.atoms.records.get((id & ~LOCAL) >>> 0), text);
    return this.atoms.found.find(spread, isMatch);
  }

  /** Returns the task-local atom for `text`, creating it if needed. `text` must not be published. */
  internAtom(this: Pinned<OwnStore>, spread: u64, text: Bytes): SemaAtom {
    const atom = this.findAtom(spread, text);
    if (atom !== null) return atom;
    const text2 = arenaBoxCopyFromSliceIn2(text);
    const index = this.atoms.records.push(text2, ownWrite_4);
    this.atoms.found.add(spread, (index | LOCAL) >>> 0);
    return (index | LOCAL) >>> 0;
  }

  /** Returns the number of task-local records of each kind, in `KINDS` order. */
  lengths(this: Pinned<OwnStore>): [usize, usize, usize, usize, usize] {
    return [
      this.atoms.records.getLen(),
      this.components.records.getLen(),
      this.mappers.records.getLen(),
      this.sigs.records.getLen(),
      this.types.records.getLen(),
    ];
  }

  /**
   * Number of records of each kind the task has created, task-local or published, in `KINDS` order. Callers compare
   * two results to tell whether a computation created a record.
   */
  created(this: Pinned<OwnStore>): [usize, usize, usize, usize, usize] {
    const own = this.lengths();
    const kind = 0 as usize;
    const x = at5(own, kind) + this.published[kind];
    const kind2 = 1 as usize;
    const x2 = at5(own, kind2) + this.published[kind2];
    const kind3 = 2 as usize;
    const x3 = at5(own, kind3) + this.published[kind3];
    const kind4 = 3 as usize;
    const x4 = at5(own, kind4) + this.published[kind4];
    const kind5 = 4 as usize;
    return [x, x2, x3, x4, at5(own, kind5) + this.published[kind5]];
  }
}

/**
 * Looks up `key` among the task-local records and the published ones, or else creates a new
 * record.
 * - `isMatch` returns true if a record matches `key`.
 * - `make` builds the record for `key` and returns it with its destination (`Types.destinationOf`). Its
 *   second argument is the id the record gets if it's task-local, its third what `isBound` returned.
 * - `isBound` returns `Follow.isBound` of the record for `key`.
 * - `mentionsOwn` returns true if `key` is known to reference a task-local record. No published
 *   record does.
 *
 * A bound record is never published, and a task with `Sharing.Publishes` keeps only its bound
 * records. So for that task the key determines which of the two indexes can contain the record,
 * and only that index is searched.
 */
function internRecord_ArenaBoxIndexComponentsIndexComponentsFnFnFnFn(
  given: [Pinned<Interned<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>, Pinned<OwnStore>],
  recordsOf2: (a: Pinned<OwnStore>) => Pinned<OwnRecords<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>,
  given2: [u64, Lasting<IndexComponent[]>],
  isBound: (a: Lasting<IndexComponent[]>) => boolean,
  mentionsOwn: (a: Lasting<IndexComponent[]>) => boolean,
  isMatch: (a: Lasting<IndexComponent[]>, b: Lasting<IndexComponent[]>) => boolean,
  make: (a: Lasting<IndexComponent[]>, b: u32, c: boolean) => [Lasting<IndexComponent[]>, Destination],
): u32 {
  const [published, own] = given;
  const [spread, key] = given2;
  const mine = recordsOf2(own);
  const keyIsBound = isBound(key);
  const keepsAll = own.sharing !== Sharing.Publishes;
  let vacancy: Vacancy | null = null;
  if (keyIsBound || keepsAll) {
    const isRecord = (id: u32): boolean => isMatch(mine.records.getLayeredIndexComponents(id), key);
    const id = mine.found.findOrVacancy(spread, isRecord);
    if (!(id instanceof ThrownVacancy)) return id;
    vacancy = id.error;
  }
  const known = keyIsBound || (keepsAll && mentionsOwn(key)) ? null : published.findIndexComponents(spread, record => isMatch(record, key));
  if (known !== null) return known;
  const index = mine.records.getLen();
  const indexComponents = make(key, (index | LOCAL) >>> 0, keyIsBound);
  if (indexComponents[1].kind === DestinationKind.Own) {
    const record = indexComponents[0];
    const isBound = getIsBoundOfDestination(indexComponents[1]);
    mine.push(record, isBound, ownWrite_3);
    if (vacancy !== null) mine.found.fill(vacancy, spread, (index | LOCAL) >>> 0);
    else mine.found.add(spread, (index | LOCAL) >>> 0);
    return (index | LOCAL) >>> 0;
  }
  const record = indexComponents[0];
  const id = getValueOfDestination(indexComponents[1]);
  return published.publishRecordIndexComponents(spread, id, record);
}

/**
 * Looks up `key` among the task-local records and the published ones, or else creates a new
 * record.
 * - `isMatch` returns true if a record matches `key`.
 * - `make` builds the record for `key` and returns it with its destination (`Types.destinationOf`). Its
 *   second argument is the id the record gets if it's task-local, its third what `isBound` returned.
 * - `isBound` returns `Follow.isBound` of the record for `key`.
 * - `mentionsOwn` returns true if `key` is known to reference a task-local record. No published
 *   record does.
 *
 * A bound record is never published, and a task with `Sharing.Publishes` keeps only its bound
 * records. So for that task the key determines which of the two indexes can contain the record,
 * and only that index is searched.
 */
function internRecord_MapperRecordTypesTypeIdAndTypesTypeIdsFnFnFnFn(
  given: [Pinned<Interned<MapperRecord, MapperRecord>>, Pinned<OwnStore>],
  recordsOf2: (a: Pinned<OwnStore>) => Pinned<OwnRecords<MapperRecord, MapperRecord>>,
  given2: [u64, Lasting<[TypeId, TypeId][]>],
  isBound: (a: Lasting<[TypeId, TypeId][]>) => boolean,
  mentionsOwn: (a: Lasting<[TypeId, TypeId][]>) => boolean,
  isMatch: (a: MapperRecord, b: Lasting<[TypeId, TypeId][]>) => boolean,
  make: (a: Lasting<[TypeId, TypeId][]>, b: u32, c: boolean) => [MapperRecord, Destination],
): u32 {
  const [published, own] = given;
  const [spread, key] = given2;
  const mine = recordsOf2(own);
  const keyIsBound = isBound(key);
  const keepsAll = own.sharing !== Sharing.Publishes;
  let vacancy: Vacancy | null = null;
  if (keyIsBound || keepsAll) {
    const isRecord = (id: u32): boolean => isMatch(mine.records.getLayered<MapperRecord, MapperRecord>(id), key);
    const id = mine.found.findOrVacancy(spread, isRecord);
    if (!(id instanceof ThrownVacancy)) return id;
    vacancy = id.error;
  }
  const known = keyIsBound || (keepsAll && mentionsOwn(key)) ? null : published.find(spread, record => isMatch(record, key));
  if (known !== null) return known;
  const index = mine.records.getLen();
  const mapperRecord = make(key, (index | LOCAL) >>> 0, keyIsBound);
  if (mapperRecord[1].kind === DestinationKind.Own) {
    const record = mapperRecord[0];
    const isBound = getIsBoundOfDestination(mapperRecord[1]);
    mine.push(record, isBound, segmentedWrite_MapperRecordCellU32MimallocArena);
    if (vacancy !== null) mine.found.fill(vacancy, spread, (index | LOCAL) >>> 0);
    else mine.found.add(spread, (index | LOCAL) >>> 0);
    return (index | LOCAL) >>> 0;
  }
  const record = mapperRecord[0];
  const id = getValueOfDestination(mapperRecord[1]);
  return published.publishRecord(spread, id, record, mapperRecordIsSame);
}

/**
 * Looks up `key` among the task-local records and the published ones, or else creates a new
 * record.
 * - `isMatch` returns true if a record matches `key`.
 * - `make` builds the record for `key` and returns it with its destination (`Types.destinationOf`). Its
 *   second argument is the id the record gets if it's task-local, its third what `isBound` returned.
 * - `isBound` returns `Follow.isBound` of the record for `key`.
 * - `mentionsOwn` returns true if `key` is known to reference a task-local record. No published
 *   record does.
 *
 * A bound record is never published, and a task with `Sharing.Publishes` keeps only its bound
 * records. So for that task the key determines which of the two indexes can contain the record,
 * and only that index is searched.
 */
function internRecord_SigDataSigDataFnFnFnFn(
  given: [Pinned<Interned<SigData, SigData>>, Pinned<OwnStore>],
  recordsOf2: (a: Pinned<OwnStore>) => Pinned<OwnRecords<SigData, SigData>>,
  given2: [u64, SigData],
  isBound: (a: SigData) => boolean,
  mentionsOwn: (a: SigData) => boolean,
  isMatch: (a: SigData, b: SigData) => boolean,
  make: (a: SigData, b: u32, c: boolean) => [SigData, Destination],
): u32 {
  const [published, own] = given;
  const [spread, key] = given2;
  const mine = recordsOf2(own);
  const keyIsBound = isBound(key);
  const keepsAll = own.sharing !== Sharing.Publishes;
  let vacancy: Vacancy | null = null;
  if (keyIsBound || keepsAll) {
    const isRecord = (id: u32): boolean => isMatch(mine.records.getLayered<SigData, SigData>(id), key);
    const id = mine.found.findOrVacancy(spread, isRecord);
    if (!(id instanceof ThrownVacancy)) return id;
    vacancy = id.error;
  }
  const known = keyIsBound || (keepsAll && mentionsOwn(key)) ? null : published.find(spread, record => isMatch(record, key));
  if (known !== null) return known;
  const index = mine.records.getLen();
  const sigData = make(key, (index | LOCAL) >>> 0, keyIsBound);
  if (sigData[1].kind === DestinationKind.Own) {
    const record = sigData[0];
    const isBound = getIsBoundOfDestination(sigData[1]);
    mine.push(record, isBound, segmentedWrite_SigDataCellU32MimallocArena);
    if (vacancy !== null) mine.found.fill(vacancy, spread, (index | LOCAL) >>> 0);
    else mine.found.add(spread, (index | LOCAL) >>> 0);
    return (index | LOCAL) >>> 0;
  }
  const record = sigData[0];
  const id = getValueOfDestination(sigData[1]);
  return published.publishRecord(spread, id, record, sigDataIsSame);
}

/**
 * Looks up `key` among the task-local records and the published ones, or else creates a new
 * record.
 * - `isMatch` returns true if a record matches `key`.
 * - `make` builds the record for `key` and returns it with its destination (`Types.destinationOf`). Its
 *   second argument is the id the record gets if it's task-local, its third what `isBound` returned.
 * - `isBound` returns `Follow.isBound` of the record for `key`.
 * - `mentionsOwn` returns true if `key` is known to reference a task-local record. No published
 *   record does.
 *
 * A bound record is never published, and a task with `Sharing.Publishes` keeps only its bound
 * records. So for that task the key determines which of the two indexes can contain the record,
 * and only that index is searched.
 */
function internRecord<K_>(
  given: [Pinned<Interned<Pinned<TypeRecord>, TypeRecord>>, Pinned<OwnStore>],
  recordsOf2: (a: Pinned<OwnStore>) => Pinned<OwnRecords<Pinned<TypeRecord>, TypeRecord>>,
  given2: [u64, K_],
  isBound: (a: K_) => boolean,
  mentionsOwn: (a: K_) => boolean,
  isMatch: (a: Pinned<TypeRecord>, b: K_) => boolean,
  make: (a: K_, b: u32, c: boolean) => [Pinned<TypeRecord>, Destination],
): u32 {
  const [published, own] = given;
  const [spread, key] = given2;
  const mine = recordsOf2(own);
  const keyIsBound = isBound(key);
  const keepsAll = own.sharing !== Sharing.Publishes;
  let vacancy: Vacancy | null = null;
  if (keyIsBound || keepsAll) {
    const isRecord = (id: u32): boolean => isMatch(mine.records.getLayered<Pinned<TypeRecord>, TypeRecord>(id), key);
    const id = mine.found.findOrVacancy(spread, isRecord);
    if (!(id instanceof ThrownVacancy)) return id;
    vacancy = id.error;
  }
  const known = keyIsBound || (keepsAll && mentionsOwn(key)) ? null : published.findTypeRecord(spread, record => isMatch(record, key));
  if (known !== null) return known;
  const index = mine.records.getLen();
  const typeRecord = make(key, (index | LOCAL) >>> 0, keyIsBound);
  if (typeRecord[1].kind === DestinationKind.Own) {
    const record = typeRecord[0];
    const isBound = getIsBoundOfDestination(typeRecord[1]);
    mine.push(record, isBound, ownWrite_2);
    if (vacancy !== null) mine.found.fill(vacancy, spread, (index | LOCAL) >>> 0);
    else mine.found.add(spread, (index | LOCAL) >>> 0);
    return (index | LOCAL) >>> 0;
  }
  const record = typeRecord[0];
  const id = getValueOfDestination(typeRecord[1]);
  return published.publishRecordTypeRecord(spread, id, record);
}

/** The results of one pass over a mapper's pairs. */
class Survey implements Value {
  constructor(
    /** The mapper's lookup hash. Its window is the youngest type's window. */
    readonly spread: u64,
    /**
     * True if the type parameters are sorted by id without duplicates. That order makes equal sets of pairs intern as
     * one mapper and lets `map` search.
     */
    readonly isInOrder: boolean,
    /** True if one of the types is task-local. */
    readonly mentionsOwn: boolean,
  ) {}
}

function survey(pairs: Lasting<[TypeId, TypeId][]>): Survey {
  const hasher = pinned(FxHasher.default());
  hasher.writeUsize(pairs.length);
  let youngest: u32 = 0;
  let all: u32 = 0;
  let isInOrder: boolean = true;
  let before: u32 | null = null;
  for (const pair of pairs) {
    hasher.writeU64(wrapU64(u64(pair[0]) << 32n) | u64(pair[1]));
    youngest = Math.max(Math.max(youngest, pair[0]), pair[1]);
    all = (all | (pair[0] | pair[1])) >>> 0;
    isInOrder &&= before === null || before < pair[0];
    before = pair[0];
  }
  return new Survey(spreadOf(windowOfType(youngest), hasher.finish()), isInOrder, (all & LOCAL) !== 0);
}

/** Returns the window of the youngest of `types`. */
function windowOfYoungest(types: Lasting<TypeId[]>): UtilWindow | null {
  "use inline";
  if (types.length === 0) return null;
  const first = types[0];
  const rest = subarray(types, 1);
  let id: u32 = first;
  for (const item of rest) id = Math.max(id, item);
  return windowOfType(id);
}

/**
 * Returns the window of `mapper`. An instantiation is younger than what it instantiates, and so is its mapper. With
 * the identity mapper, nothing is instantiated, and the window is the one `declared` returns.
 */
function windowOfMapper(mapper: MapperId, declared: () => UtilWindow): UtilWindow {
  "use inline";
  if (mapper === MAPPER_ID_IDENTITY) return declared();
  return semaUtilWindowOfMapper(mapper);
}

function windowOfSymbol(symbol: Sym): UtilWindow {
  return windowOfFileIndex(symbol.file, symbol.id);
}

function windowOfReference(target: Sym, args: Lasting<TypeId[]>): UtilWindow {
  return windowOfYoungest(args) ?? windowOfSymbol(target);
}

function windowOfFunctions(decls: Lasting<[FileId, FnId][]>, mapper: MapperId): UtilWindow {
  return windowOfMapper(mapper, () => {
    if (decls.length > 0) {
      const first = decls[0];
      return windowOfFileIndex(first[0], first[1]);
    }
    return windowOfType(0);
  });
}

function indexComponentsWindow(self: Lasting<IndexComponent[]>): UtilWindow {
  return windowOfHash<Lasting<IndexComponent[]>>(self, indexComponentsHash);
}

export function sigDataWindow(self: SigData): UtilWindow {
  switch (self.kind) {
    case SigDataKind.Decl: {
      const { file, func } = self;
      return windowOfMapper(self.mapper, () => windowOfFileIndex(file, func));
    }
    case SigDataKind.Construct: {
      const { file, func } = self;
      return windowOfMapper(self.mapper, () => windowOfFileIndex(file, func));
    }
    case SigDataKind.DefaultConstruct: {
      const class_ = self.class_;
      return windowOfMapper(self.mapper, () => windowOfSymbol(class_));
    }
    case SigDataKind.WithReturn:
      return windowOfType(self.ret);
    case SigDataKind.Synth:
      return windowOfHash_SigData(self);
  }
}

function heldWindow(self: Pinned<Held>): UtilWindow {
  "use inline";
  return heldWindowBy(self, () => fxHash(self, heldHash));
}

/** `hash` returns `fxHash(self)`. */
function heldWindowBy(self: Pinned<Held>, hash: () => u64): UtilWindow {
  let members: Lasting<TypeId[]>;
  arm: {
    switch (self.it.kind) {
      case TypeDataKind.Ref:
        if (self.it.args.kind === TypeArgumentsKind.Given) {
          const target = self.it.target;
          const args = self.it.args.value;
          return windowOfReference(target, args);
        }
        break;
      case TypeDataKind.ThisParam: {
        const symbol = self.it.value;
        return windowOfSymbol(symbol);
      }
      case TypeDataKind.TypeParam: {
        const { first: file, second: param, third: mapper } = self.it;
        return windowOfMapper(mapper, () => windowOfFileIndex(file, param));
      }
      case TypeDataKind.Cond: {
        const { file, node } = self.it;
        return windowOfMapper(self.it.mapper, () => windowOfFileIndex(file, node));
      }
      case TypeDataKind.Anon:
        return windowOfMapper(self.it.mapper, () => windowOfHashed(hash()));
      case TypeDataKind.Fns: {
        const { decls, mapper } = self.it;
        return windowOfFunctions(decls, mapper);
      }
      case TypeDataKind.Union:
        members = self.it.value;
        break arm;
      case TypeDataKind.Intersection:
        members = self.it.value;
        break arm;
      case TypeDataKind.Tuple:
        if (self.it.elems.kind === TypeArgumentsKind.Given) {
          const elems = self.it.elems.value;
          const types = elems;
          return windowOfYoungest(types) ?? windowOfType(0);
        }
        break;
      case TypeDataKind.IndexedAccess:
        return windowOfType(Math.max(self.it.obj, self.it.index));
      case TypeDataKind.Substitution:
        return windowOfType(Math.max(self.it.base, self.it.constraint));
      case TypeDataKind.ReverseMapped: {
        const { source, mapped, of } = self.it;
        return windowOfType(Math.max(Math.max(source, mapped), of));
      }
      case TypeDataKind.Keyof: {
        const operand = self.it.value;
        return windowOfType(operand);
      }
      case TypeDataKind.StringMapping: {
        const operand = self.it.ty;
        return windowOfType(operand);
      }
      case TypeDataKind.EvolvingArray: {
        const operand = self.it.value;
        return windowOfType(operand);
      }
      case TypeDataKind.StringLit:
        return windowOfAtom(self.it.value);
    }
    return windowOfHashed(hash());
  }
  const types = members;
  return windowOfYoungest(types) ?? windowOfType(0);
}

function pairWindow(self: Pinned<CreatedType>): UtilWindow {
  "use inline";
  return heldWindow(self.first);
}

/**
 * `spreadInWindow(created)`. The data, whose hash may decide on the window, is hashed once: a property of a union of n
 * types lists n properties.
 */
function spreadOfOwnedKey(created: Pinned<CreatedType>): u64 {
  const hasher = pinned(FxHasher.default());
  heldHash(created.first, hasher);
  const hashOfData = hasher.finish();
  const arenaBox = created.second;
  hasher.writeIsize(bitOf(arenaBox !== null));
  if (arenaBox !== null) arenaBoxHash(arenaBox, hasher, throughhash2_void);
  return spreadOf(
    heldWindowBy(created.first, () => hashOfData),
    hasher.finish(),
  );
}

function typeKeyAndOptionProvenanceKeyWindow(self: [TypeKey, Pinned<ProvenanceKey> | null]): UtilWindow {
  const x = self[0];
  switch (x.kind) {
    case TypeKeyKind.Data: {
      const data = x.value;
      return heldWindow(data);
    }
    case TypeKeyKind.Union: {
      const members = x.value;
      return windowOfYoungest(members) ?? windowOfType(0);
    }
    case TypeKeyKind.Intersection: {
      const members = x.value;
      return windowOfYoungest(members) ?? windowOfType(0);
    }
    case TypeKeyKind.Ref: {
      const target = x.target;
      const args = x.args;
      return windowOfReference(target, args);
    }
    case TypeKeyKind.Tuple: {
      const elems = x.elems;
      return windowOfYoungest(elems) ?? windowOfType(0);
    }
    case TypeKeyKind.Fns: {
      const decls = x.decls;
      return windowOfFunctions(decls, x.mapper);
    }
  }
}

/**
 * Sorts `pairs` (`Survey.isInOrder`) and removes duplicates, keeping the first pair for each type
 * parameter. Returns the number of pairs kept, which are at the start of `pairs`.
 */
function putInOrder(pairs: Lasting<[TypeId, TypeId][]>): usize {
  // The sort must be stable, so that which of two pairs for the same parameter is kept doesn't
  // depend on the other ids.
  sortByU32<[TypeId, TypeId]>(pairs, typeId => typeId[0]);
  let kept: usize = 0;
  const end = pairs.length;
  for (let at = 0; at < end; at++) {
    if (kept === 0 || pairs[kept - 1][0] !== pairs[at][0]) {
      pairs[kept] = pairs[at];
      kept++;
    }
  }
  return kept;
}

/**
 * The shared store: the published types, signatures, type mappers and lists of index components.
 * A lookup is lock-free and doesn't write. Tasks add records at any time (see `Interned`). The records that a task
 * doesn't publish are in its `OwnStore`.
 *
 * - A record consists of its interning key and flags computed from the key, so it doesn't depend
 *   on which task created it.
 * - Anything that changes a type's behavior is in its interning key, or is computed from the key.
 */
export class TypeStore implements Value {
  readonly hasUnresolvedNamesAt: Inline<Lasting<boolean[]>, 1>;

  get hasUnresolvedNames(): boolean {
    return this.hasUnresolvedNamesAt[0];
  }

  set hasUnresolvedNames(x: boolean) {
    this.hasUnresolvedNamesAt[0] = x;
  }

  constructor(
    public session: Pinned<Session>,
    readonly types: Inline<Pinned<Interned<Pinned<TypeRecord>, TypeRecord>>>,
    /** Arena-allocated, like `Interned.items`. */
    public summaries: Pinned<Segmented<Pinned<Summary>, Summary>>,
    /** Arena-allocated too. See `Summary.rank`. */
    public ranks: Pinned<AppendVec<Rank>>,
    readonly sigs: Inline<Pinned<Interned<SigData, SigData>>>,
    readonly mappers: Inline<Pinned<Interned<MapperRecord, MapperRecord>>>,
    readonly components: Inline<Pinned<Interned<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>>,
    /**
     * The string literal types, regular and fresh, indexed by their value. There is one for nearly
     * every string in a program. They aren't in the hash index of `types`.
     */
    readonly stringLiterals: Inline<Lasting<TypesByAtom[]>, 2>,
    /** See `Types.isUnresolvedName`. */
    hasUnresolvedNames: boolean,
    /** Provides the text of published atoms, which ranks are computed from. */
    public texts: Pinned<Interner>,
    /**
     * Id ranges that tasks have returned, by pool, for `reserveIds` to hand out again. The lock
     * is also held while new ids are reserved.
     */
    readonly spareIds: Inline<Pinned<GuardedBy3<Lasting<Pinned<Vec<Placeholders>>[]>, 11>>>,
  ) {
    this.hasUnresolvedNamesAt = [hasUnresolvedNames];
  }

  moved(): TypeStore {
    return new TypeStore(
      this.session,
      this.types.moved(),
      this.summaries,
      this.ranks,
      this.sigs.moved(),
      this.mappers.moved(),
      this.components.moved(),
      this.stringLiterals.slice(),
      this.hasUnresolvedNames,
      this.texts,
      this.spareIds.moved(),
    );
  }

  become(this: Pinned<TypeStore>, other: TypeStore): void {
    this.session = other.session;
    this.types.become(other.types);
    this.summaries = other.summaries;
    this.ranks = other.ranks;
    this.sigs.become(other.sigs);
    this.mappers.become(other.mappers);
    this.components.become(other.components);
    copyOver(this.stringLiterals, 0, other.stringLiterals);
    this.hasUnresolvedNames = other.hasUnresolvedNames;
    this.texts = other.texts;
    this.spareIds.become(other.spareIds);
  }

  /** `texts` must be the program's interner. */
  static newIn(session: Pinned<Session>, texts: Pinned<Interner>): TypeStore {
    const summaries = pinned(Segmented.newIn<Pinned<Summary>, Summary>(session));
    const sessionIn = pinned(Interned.newIn<Pinned<TypeRecord>, TypeRecord>(session));
    const summariesAlloc = alloc(summaries);
    const store = pinned(
      new TypeStore(
        session,
        /* types */ sessionIn.moved(),
        summariesAlloc,
        /* ranks */ AppendVec.new<Rank, 10>(10),
        /* sigs */ Interned.newIn(session),
        /* mappers */ Interned.newIn(session),
        Interned.newIn(session),
        /* stringLiterals */ [new TypesByAtom(), new TypesByAtom()],
        /* hasUnresolvedNames */ false,
        texts,
        /* spareIds */ GuardedBy3.default().moved(),
      ),
    );
    // The identity mapper comes first, because a type's flags include its mapper's.
    const noPairs = new MapperRecord([], 0);
    const leftVal = store.mappers.add(survey([]).spread, noPairs, segmentedWrite_MapperRecordAtomicU32Session);
    const rightVal = MAPPER_ID_IDENTITY as u32;
    if (leftVal !== rightVal) {
      const kind = new Absent();
      unreachable();
    }
    for (let i = 0; i < WELL_KNOWN.length; i++) {
      const data = WELL_KNOWN[i];
      const data2 = pinned(heldCloneIn(data));
      const leftVal = store.publishConstant(data2);
      if (leftVal !== i) {
        const kind: Absent = new Absent();
        unreachable();
      }
    }
    const booleans = keptIds(NEW_IN_TABLE);
    const storeLeftVal = store.publishConstant(new Held({ kind: TypeDataKind.Union, value: booleans }));
    const rightVal2 = TYPE_ID_BOOLEAN as u32;
    if (storeLeftVal !== rightVal2) {
      const kind = new Absent();
      unreachable();
    }
    const base = pinned(Shape.newIn());
    const data = pinned(
      new Held({
        kind: TypeDataKind.Synth,
        value: arenaBoxNewIn<Pinned<Shape>>(
          new Shape(
            base.symbolDeclaredAt,
            base.symbol,
            base.props.moved(),
            base.call.moved(),
            base.construct.moved(),
            base.index.moved(),
            Literalness.EmptyObject,
            base.isRegular,
            base.containsWideningType,
            base.isJsLiteral,
            base.isObjectRestType,
            base.instantiationExpression,
            base.instantiationTarget,
            base.defaultOf,
            base.createdFrom,
            base.spreadRank,
            base.propertiesOf,
            base.singleSignatureArguments,
            base.hasNoInstantiableSymbol,
            base.patternAt,
            base.constructedBy,
            base.mapper,
          ),
        ),
      }),
    );
    const leftVal2 = store.publishConstant(data);
    const rightVal3 = TYPE_ID_EMPTY_OBJECT as u32;
    if (leftVal2 !== rightVal3) {
      const kind = new Absent();
      unreachable();
    }
    const base2 = pinned(Shape.newIn());
    const data2 = pinned(
      new Held({
        kind: TypeDataKind.Synth,
        value: arenaBoxNewIn<Pinned<Shape>>(
          new Shape(
            base2.symbolDeclaredAt,
            base2.symbol,
            base2.props.moved(),
            base2.call.moved(),
            base2.construct.moved(),
            base2.index.moved(),
            Literalness.OfUnknown,
            base2.isRegular,
            base2.containsWideningType,
            base2.isJsLiteral,
            base2.isObjectRestType,
            base2.instantiationExpression,
            base2.instantiationTarget,
            base2.defaultOf,
            base2.createdFrom,
            base2.spreadRank,
            base2.propertiesOf,
            base2.singleSignatureArguments,
            base2.hasNoInstantiableSymbol,
            base2.patternAt,
            base2.constructedBy,
            base2.mapper,
          ),
        ),
      }),
    );
    const leftVal3 = store.publishConstant(data2);
    const rightVal4 = TYPE_ID_UNKNOWN_EMPTY_OBJECT as u32;
    if (leftVal3 !== rightVal4) {
      const kind = new Absent();
      unreachable();
    }
    const base3 = pinned(Shape.newIn());
    const data3 = pinned(
      new Held({
        kind: TypeDataKind.Synth,
        value: arenaBoxNewIn<Pinned<Shape>>(
          new Shape(
            base3.symbolDeclaredAt,
            base3.symbol,
            base3.props.moved(),
            base3.call.moved(),
            base3.construct.moved(),
            base3.index.moved(),
            Literalness.EmptyTypeLiteral,
            base3.isRegular,
            base3.containsWideningType,
            base3.isJsLiteral,
            base3.isObjectRestType,
            base3.instantiationExpression,
            base3.instantiationTarget,
            base3.defaultOf,
            base3.createdFrom,
            base3.spreadRank,
            base3.propertiesOf,
            base3.singleSignatureArguments,
            base3.hasNoInstantiableSymbol,
            base3.patternAt,
            base3.constructedBy,
            base3.mapper,
          ),
        ),
      }),
    );
    const leftVal4 = store.publishConstant(data3);
    const rightVal5 = TYPE_ID_EMPTY_TYPE_LITERAL as u32;
    if (leftVal4 !== rightVal5) {
      const kind = new Absent();
      unreachable();
    }
    const noComponents = arenaBoxEmpty<IndexComponent>();
    const leftVal5 = store.components.add(
      spreadInWindow(noComponents, indexComponentsWindow, indexComponentsHash),
      noComponents,
      ownWrite_3,
    );
    const rightVal6 = COMPONENTS_ID_NONE as u32;
    if (leftVal5 !== rightVal6) {
      const kind = new Absent();
      unreachable();
    }
    return store.moved();
  }

  /**
   * Publishes a type whose id every task of the program knows. Call it before the first step, on
   * one thread. Everything it references must be published.
   */
  publishConstant(this: Pinned<TypeStore>, data: Pinned<Held>): TypeId {
    const created = pinned(new CreatedType(data.moved(), null));
    const spread = spreadInWindow(created, pairWindow, throughhash2_void);
    const id = this.types.findTypeRecord(spread, record => record.created.equals(created));
    if (id !== null) return id;
    const own = pinned(OwnStore.newIn(this));
    const [record, objectFlags]: [Pinned<TypeRecord>, ObjectFlags] = Types.new(this, own).newRecord(created, this.types.items.getLen());
    const summary = record.summary(objectFlags, member => {
      const summary2 = this.summaries.get_2(member);
      return summary2.memberFlagsAt[0];
    });
    const id2 = this.types.add(spread, record, ownWrite_2);
    this.summaries.push(Summary.new(summary), ownWrite_2);
    return id2;
  }

  /**
   * After this call, a task with `Sharing.Publishes` publishes each record as it creates it (see `Interned`). Call it
   * after the last `publishConstant` and before the first task.
   */
  shareRecords(this: Pinned<TypeStore>): void {
    this.components.startPublishing();
    this.mappers.startPublishing();
    this.sigs.startPublishing();
    this.types.startPublishing();
  }

  /** See `Program.release`. */
  release(this: Pinned<TypeStore>): void {
    copyOver(this.spareIds.getMut(), 0, [
      pinned(new Vec<Placeholders>()),
      pinned(new Vec<Placeholders>()),
      pinned(new Vec<Placeholders>()),
      pinned(new Vec<Placeholders>()),
      pinned(new Vec<Placeholders>()),
      pinned(new Vec<Placeholders>()),
      pinned(new Vec<Placeholders>()),
      pinned(new Vec<Placeholders>()),
      pinned(new Vec<Placeholders>()),
      pinned(new Vec<Placeholders>()),
      pinned(new Vec<Placeholders>()),
    ]);
  }

  /**
   * Returns the id for the next `kind` record that `own`'s task publishes. `class` is `classOfType` for a type and
   * 0 for any other kind.
   */
  nextId(this: Pinned<TypeStore>, kind: Kind, class_: usize, own: Pinned<OwnStore>): Placeholder {
    const pool = kind + class_;
    const old = own.ids[pool];
    own.ids[pool] = Placeholders.default();
    let ids = old;
    if (ids.isEmpty()) ids = this.reserveIds(kind, pool);
    const ref = new Ref<Placeholders>(ids);
    const next = placeholdersTakeFirst(ref);
    ids = ref.value;
    own.ids[pool] = ids;
    own.published[kind] = (own.published[kind] + 1) >>> 0;
    return next!;
  }

  /** Reserves a range of ids for one task: a range that another task returned, or else new ids. */
  reserveIds(this: Pinned<TypeStore>, kind: Kind, pool: usize): Placeholders {
    "use cold";
    const spare = this.spareIds.lock();
    let spareLives = true;
    try {
      const list = spare.unsynchronizedValue[pool];
      const ids = list.length > 0 ? list.pop() : null;
      if (ids !== null) return ids;
      let next: u32;
      switch (kind) {
        case Kind.Atom:
          return Placeholders.default();
        case Kind.Components:
          next = this.components.items.getLen();
          break;
        case Kind.Mapper:
          next = this.mappers.items.getLen();
          break;
        case Kind.Sig:
          next = this.sigs.items.getLen();
          break;
        default:
          next = this.types.items.getLen();
          break;
      }
      // Reserving under the lock keeps the ids consecutive and keeps a type and its summary at the same index. The
      // first range is cut short so that every later one starts at a multiple of its length.
      // Shorter at first, so that the threads of a small program share segments.
      const count = at5(ID_RANGE_LENS, kind) >>> (next < 0x8000 && kind !== Kind.Components ? 2 : 0);
      const count2 = (count - (next % count)) >>> 0;
      // The memory of new ids is new to the process, and every task asks for a dozen ranges when it begins.
      spareLives = false;
      const unlock = (): void => {
        spare.drop();
        return;
      };
      switch (kind as Kind) {
        case Kind.Atom:
          return Placeholders.default();
        case Kind.Components:
          return this.components.reserve(count2, unlock, ownWrite_3, arenaBoxHole);
        case Kind.Mapper:
          return this.mappers.reserve(count2, unlock, segmentedWrite_MapperRecordAtomicU32Session, mapperRecordHole);
        case Kind.Sig:
          return this.sigs.reserve(count2, unlock, segmentedWrite_SigDataAtomicU32Session, sigDataHole);
        default: {
          const nothing = (): Pinned<Summary> => Summary.new(TYPE_SUMMARY_NOTHING);
          let firstSummary: u32 | null = null as u32 | null;
          const ids = this.types.reserveTypeRecord(count2, () => {
            firstSummary = this.summaries.addPlaceholders(count2, unlock, nothing, ownWrite_2).first();
          });
          return ids;
        }
      }
    } finally {
      if (spareLives) spare.drop();
    }
  }

  /**
   * Called at the end of a task. Makes the ids it reserved but didn't use available to later
   * tasks.
   */
  reclaimIds(this: Pinned<TypeStore>, own: Pinned<OwnStore>): void {
    if (own.sharing !== Sharing.Publishes) return;
    using spare = this.spareIds.lock();
    const all = own.ids;
    const unsynchronizedValue = spare.unsynchronizedValue;
    for (let i = 0; i < 11; i++) {
      const spare = unsynchronizedValue[i];
      const left = all[i];
      all[i] = Placeholders.default();
      if (!left.isEmpty()) spare.push(left);
    }
  }
}

/**
 * Number of types a task had created at some point, task-local and published. See
 * `Types.firstNewTypeId`.
 */
export class NewTypes implements Value {
  constructor(
    readonly own: u32,
    readonly published: u32,
  ) {}

  equals(newTypes: NewTypes): boolean {
    return this.own === newTypes.own && this.published === newTypes.published;
  }
}

/**
 * The shared store together with the task-local store, which is all that a task sees.
 * `Checker.types` creates one.
 */
export class Types implements Value {
  constructor(
    readonly published: Pinned<TypeStore>,
    readonly own: Pinned<OwnStore>,
  ) {}

  static new(published: Pinned<TypeStore>, own: Pinned<OwnStore>): Types {
    return new Types(published, own);
  }

  /** Returns a copy of `items` to store in a type, a signature or a table value. */
  list(items: Lasting<IndexComponent[]>): Lasting<IndexComponent[]> {
    "use inline";
    return arenaBoxCopyFromSliceIn<IndexComponent>(items);
  }

  get(id: TypeId): Pinned<Held> {
    "use inline";
    return this.record(id).created.first;
  }

  /**
   * `t.AsTypeReference().node != nil`: returns the components of the deferred type reference `id`,
   * whether or not it's resolved.
   */
  deferred(id: TypeId): DeferredTypeArguments | null {
    const x = this.get(id);
    if (x.it.kind === TypeDataKind.Ref || x.it.kind === TypeDataKind.Tuple) {
      const args = x.it.kind === TypeDataKind.Ref ? x.it.args : x.it.kind === TypeDataKind.Tuple ? x.it.elems : unreachable();
      return typeArgumentsAsDeferred(args);
    }
    return null;
  }

  /** Returns a union's members, an empty list for `never`, and any other type as a single element. */
  parts(id: TypeId): Lasting<TypeId[]> {
    const record = this.record(id);
    if (record.created.first.it.kind === TypeDataKind.Union) {
      const members = record.created.first.it.value;
      return members;
    }
    if (
      record.created.first.it.kind === TypeDataKind.Intrinsic &&
      (record.created.first.it.value === Intrinsic.Never ||
        record.created.first.it.value === Intrinsic.SilentNever ||
        record.created.first.it.value === Intrinsic.UnreachableNever ||
        record.created.first.it.value === Intrinsic.ImplicitNever ||
        record.created.first.it.value === Intrinsic.UniqueLiteral)
    )
      return [];
    return record.idAt;
  }

  /**
   * Most programs have no `TypeData.UnresolvedName`, and then this returns false without
   * inspecting the type.
   */
  isUnresolvedName(id: TypeId): boolean {
    return (this.own.hasUnresolvedNames || this.published.hasUnresolvedNamesAt[0]) && this.get(id).it.kind === TypeDataKind.UnresolvedName;
  }

  summary(id: TypeId): Pinned<Summary> {
    "use inline";
    return this.own.summaries.getLayered<Pinned<Summary>, Summary>(id);
  }

  flags(id: TypeId): u32 {
    "use inline";
    const summary = this.own.summaries.getLayered<Pinned<Summary>, Summary>(id);
    return summary.flagsAt[0];
  }

  objectFlags(id: TypeId): ObjectFlags {
    "use inline";
    const summary = this.own.summaries.getLayered<Pinned<Summary>, Summary>(id);
    return summary.objectFlagsAt[0];
  }

  instantiationClass(id: TypeId): InstantiationClass {
    const summary = this.own.summaries.getLayered<Pinned<Summary>, Summary>(id);
    return instantiationClassFromU8(summary.class_At[0]);
  }

  /**
   * Returns `Type.flags` ORed together for every type that `maybeTypeOfKind` visits in `id`. For
   * a union or an intersection that's the `memberFlags` of its constituents, without its own
   * flags. For any other type it's the type's flags.
   */
  memberFlags(id: TypeId): u32 {
    return this.memberFlagsAndMore(id) & ~(HAS_FRESH_LITERAL | IS_PLAIN_OBJECT | IS_MAPPED_TYPE);
  }

  /** True if `id` is a fresh literal type or contains one among the types `memberFlags` covers. */
  hasFreshLiteral(id: TypeId): boolean {
    "use inline";
    return (this.memberFlagsAndMore(id) & HAS_FRESH_LITERAL) !== 0;
  }

  /** True if `id` is an object type other than a mapped type or an evolving array type. */
  isPlainObject(id: TypeId): boolean {
    "use inline";
    return (this.memberFlagsAndMore(id) & IS_PLAIN_OBJECT) !== 0;
  }

  isMappedType(id: TypeId): boolean {
    "use inline";
    return (this.memberFlagsAndMore(id) & IS_MAPPED_TYPE) !== 0;
  }

  /** True if `id` is an object type other than an evolving array type. */
  isObjectType(id: TypeId): boolean {
    "use inline";
    return (this.memberFlagsAndMore(id) & (IS_PLAIN_OBJECT | IS_MAPPED_TYPE)) !== 0;
  }

  memberFlagsAndMore(id: TypeId): u32 {
    "use inline";
    const summary = this.own.summaries.getLayered<Pinned<Summary>, Summary>(id);
    return summary.memberFlagsAt[0];
  }

  /**
   * `Relaxed` is enough here and in `addFacts`. A fact lives in one byte and is written in one
   * store, so a reader sees all of it or none of it, and doesn't read any other memory based on
   * it.
   */
  facts(id: TypeId): u8 {
    "use inline";
    const summary = this.own.summaries.getLayered<Pinned<Summary>, Summary>(id);
    return summary.factsAt[0];
  }

  /**
   * Only for a fact that's a function of `id`'s interning key and the program, and is computed
   * without resolving anything. Computing it must not create a type, signature or mapper, run a
   * query or advance a counter. A task then can't tell whether it read the fact or computed it,
   * so it doesn't matter which task wrote it or when, even into a published type.
   */
  addFacts(id: TypeId, facts: u8): void {
    const summary = this.own.summaries.getLayered<Pinned<Summary>, Summary>(id);
    if ((id & LOCAL) === 0) {
      const old = Relaxed.or(summary.factsAt, 0, facts);
      return;
    }
    const given = summary.factsAt[0] | facts;
    summary.factsAt[0] = given;
  }

  /** True if `id` is the type of a module or namespace used as a value. */
  isModuleObject(id: TypeId): boolean {
    "use inline";
    return (this.facts(id) & IS_MODULE_OBJECT) !== 0;
  }

  /** See `addFacts`. */
  setCouldContainTypeVariables(id: TypeId, couldContain: boolean): void {
    "use inline";
    this.addFacts(id, COULD_CONTAIN_TYPE_VARIABLES_COMPUTED | (couldContain ? COULD_CONTAIN_TYPE_VARIABLES : 0));
  }

  /**
   * Returns `ObjectFlagsIsGenericObjectType` and `ObjectFlagsIsGenericIndexType`, or `null` if
   * `setGenericObjectFlags` hasn't been called.
   */
  genericObjectFlags(id: TypeId): [boolean, boolean] | null {
    const facts = this.facts(id);
    return (facts & GENERIC_OBJECT_FLAGS_COMPUTED) !== 0
      ? [(facts & IS_GENERIC_OBJECT_TYPE) !== 0, (facts & IS_GENERIC_INDEX_TYPE) !== 0]
      : null;
  }

  /**
   * See `addFacts`. Don't call this for a type in which `getGenericObjectFlags` reaches a
   * mapped type, because it resolves the mapped type's constraint type.
   */
  setGenericObjectFlags(id: TypeId, given: [boolean, boolean]): void {
    "use inline";
    const [object, index] = given;
    let facts: u8 = GENERIC_OBJECT_FLAGS_COMPUTED;
    if (object) facts |= IS_GENERIC_OBJECT_TYPE;
    if (index) facts |= IS_GENERIC_INDEX_TYPE;
    this.addFacts(id, facts);
  }

  /**
   * Returns `Checker.hasGenericArguments`, or `null` if `setHasGenericArguments` hasn't
   * been called.
   */
  hasGenericArguments(id: TypeId): boolean | null {
    const facts = this.facts(id);
    return (facts & HAS_GENERIC_ARGUMENTS_COMPUTED) !== 0 ? (facts & HAS_GENERIC_ARGUMENTS) !== 0 : null;
  }

  /** See `addFacts`. */
  setHasGenericArguments(id: TypeId, hasGenericArguments: boolean): void {
    "use inline";
    this.addFacts(id, HAS_GENERIC_ARGUMENTS_COMPUTED | (hasGenericArguments ? HAS_GENERIC_ARGUMENTS : 0));
  }

  /**
   * Returns the destination of `record`, a `kind` record the task is about to create. `class` is the same as for
   * `TypeStore.nextId`. `isBound` is `record.isBound(this.own)`.
   */
  destinationOfLasting(kind: Kind, class_: usize, record: Lasting<IndexComponent[]>, isBound: boolean): Destination {
    if (isBound || this.own.sharing !== Sharing.Publishes) return { kind: DestinationKind.Own, isBound };
    const id = this.published.nextId(kind, class_, this.own);
    if (isOfVisitedFile(record, this.own, fnsVisit_IndexComponentIsOfVisitedFile2)) this.own.ofVisitedFiles[kind].set(id.index);
    return { kind: DestinationKind.Published, value: id };
  }

  /**
   * Returns the destination of `record`, a `kind` record the task is about to create. `class` is the same as for
   * `TypeStore.nextId`. `isBound` is `record.isBound(this.own)`.
   */
  destinationOf<U>(
    kind: Kind,
    class_: usize,
    record: U,
    isBound: boolean,
    visit: (self: U, visitor: Pinned<IsOfVisitedFile>) => void,
  ): Destination {
    "use inline";
    if (isBound || this.own.sharing !== Sharing.Publishes) return { kind: DestinationKind.Own, isBound };
    const id = this.published.nextId(kind, class_, this.own);
    if (isOfVisitedFile<U>(record, this.own, visit)) this.own.ofVisitedFiles[kind].set(id.index);
    return { kind: DestinationKind.Published, value: id };
  }

  /**
   * Calls `newRecord` for a type that `internRecord` creates, and returns the record with its destination.
   * `ownId` is the type's id if it stays task-local. `isBound` is the same as for `destinationOf`. The summary is
   * stored here, before the record is published, because a task that finds the type may read its summary
   * immediately.
   */
  newRecordOfTask(created: Pinned<CreatedType>, ownId: u32, isBound: boolean): [Pinned<TypeRecord>, Destination] {
    const class_ = classOfType(created.first);
    const home = this.destinationOf(Kind.Type, class_, created, isBound, fnAndFnVisit_HeldHeldTypeDataOptionArenaBoxProvenanceIsOf27n97p2);
    const [record, objectFlags]: [Pinned<TypeRecord>, ObjectFlags] = this.newRecord(created, destinationId(home, ownId));
    const summary = record.summary(objectFlags, member => this.memberFlagsAndMore(member));
    const isUnresolvedName = record.created.first.it.kind === TypeDataKind.UnresolvedName;
    if (home.kind === DestinationKind.Own) {
      const index = this.own.summaries.push(Summary.new(summary), ownWrite_2);
      if (isUnresolvedName) this.own.hasUnresolvedNames = true;
    } else {
      const id = home.value;
      this.published.summaries.get_2(id.index).set(summary);
      if (isUnresolvedName) this.published.hasUnresolvedNamesAt[0] = true;
    }
    return [record, home];
  }

  /** `Type.flags` */
  static flagsOf(created: Pinned<CreatedType>): u32 {
    const it = created.first.it;
    switch (it.kind) {
      case TypeDataKind.UnresolvedName:
        return ANY;
      case TypeDataKind.Intrinsic: {
        const intrinsic = it.value;
        return FLAGS_OF_TABLE_2[intrinsic];
      }
      case TypeDataKind.StringLit:
        return STRING_LITERAL;
      case TypeDataKind.NumberLit:
        return NUMBER_LITERAL;
      case TypeDataKind.BigIntLit:
        return BIGINT_LITERAL;
      case TypeDataKind.BoolLit:
        return BOOLEAN_LITERAL;
      case TypeDataKind.UniqueSymbol:
        return UNIQUE_ES_SYMBOL;
      case TypeDataKind.EnumLit:
        if (it.value.kind === EnumValueKind.String) return ENUM_LITERAL | STRING_LITERAL;
        if (it.value.kind === EnumValueKind.Number) return ENUM_LITERAL | NUMBER_LITERAL;
        break;
      case TypeDataKind.Enum:
        return ENUM;
      case TypeDataKind.TypeParam:
      case TypeDataKind.ThisParam:
      case TypeDataKind.Marker:
        return TYPE_PARAMETER;
      case TypeDataKind.Keyof:
        return INDEX;
      case TypeDataKind.Template:
        return TEMPLATE_LITERAL;
      case TypeDataKind.StringMapping:
        return STRING_MAPPING;
      case TypeDataKind.Substitution:
        return SUBSTITUTION;
      case TypeDataKind.IndexedAccess:
        return INDEXED_ACCESS;
      case TypeDataKind.Cond:
        // `getUnionTypeFromSortedList`: two boolean literal types, fresh or not.
        return CONDITIONAL;
      case TypeDataKind.Union: {
        const members = it.value;
        if (members.length === 2) {
          const all = members;
          if (all.every(x => x === TYPE_ID_FALSE || x === TYPE_ID_TRUE || x === TYPE_ID_FRESH_FALSE || x === TYPE_ID_FRESH_TRUE))
            return TF_UNION | BOOLEAN;
        }
        const second = created.second;
        if (second !== null && second.isEnum) return TF_UNION | ENUM_LITERAL;
        return TF_UNION;
      }
      case TypeDataKind.Intersection:
        return TF_INTERSECTION;
    }
    return OBJECT;
  }

  objectFlagsOf(data: Pinned<Held>): ObjectFlags {
    let t: Lasting<TypeId[]>;
    let args: TypeArguments;
    let mapper: MapperId;
    let t2: TypeId;
    arm4: {
      arm3: {
        arm2: {
          arm: {
            switch (data.it.kind) {
              case TypeDataKind.Intrinsic:
                switch (data.it.value) {
                  case Intrinsic.Unresolved:
                    return OBJECT_FLAGS_HAS_UNRESOLVED;
                  case Intrinsic.Auto:
                  case Intrinsic.SilentNever:
                    return OBJECT_FLAGS_NON_INFERRABLE_TYPE;
                  case Intrinsic.NullWidening:
                  case Intrinsic.UndefinedWidening:
                  case Intrinsic.NonInferrableAny:
                    // `createWideningType`
                    return OBJECT_FLAGS_CONTAINS_WIDENING_TYPE;
                }
                break;
              case TypeDataKind.TypeParam: {
                const enclosingMapper = data.it.third;
                // A type parameter whose constraint depends on an unresolved type is flagged as such. A
                // marker in its mapper isn't propagated, because `reportUnreliableMapper` is applied to
                // the parameter, not to the contents of its mapper.
                return OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES | (this.mapperFlags(enclosingMapper) & OBJECT_FLAGS_HAS_UNRESOLVED);
              }
              case TypeDataKind.ThisParam:
                return OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES;
              case TypeDataKind.Marker:
                if (
                  data.it.value.kind === MarkerKind.Restrictive ||
                  data.it.value.kind === MarkerKind.TupleElement ||
                  data.it.value.kind === MarkerKind.TupleThis
                )
                  return OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES;
                return OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES | OBJECT_FLAGS_HAS_MARKER;
              case TypeDataKind.UnresolvedName:
                // `instantiateType` returns a type with `TypeFlagsAny` unchanged, regardless of its
                // alias type arguments.
                return 0;
              case TypeDataKind.Union: {
                const t2 = data.it.value;
                t = t2;
                break arm;
              }
              case TypeDataKind.Intersection: {
                const t2 = data.it.value;
                t = t2;
                break arm;
              }
              case TypeDataKind.Ref:
                args = data.it.args;
                break arm2;
              case TypeDataKind.Tuple:
                args = data.it.elems;
                break arm2;
              case TypeDataKind.Anon:
                if (data.it.origin.kind === OriginKind.ObjectLiteral) {
                  const objectFlags = data.it.origin.part5;
                  const mapper = data.it.mapper;
                  const stored = OBJECT_FLAGS_CONTAINS_WIDENING_TYPE | OBJECT_FLAGS_NON_INFERRABLE_TYPE;
                  return (
                    (this.mapperFlags(mapper) & (~OBJECT_FLAGS_PROPAGATING_FLAGS & 0xffff)) |
                    OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL |
                    (objectFlags & stored)
                  );
                }
                mapper = data.it.mapper;
                break arm3;
              case TypeDataKind.Fns:
                mapper = data.it.mapper;
                break arm3;
              case TypeDataKind.Cond:
                return this.mapperFlags(data.it.mapper) & (~OBJECT_FLAGS_PROPAGATING_FLAGS & 0xffff);
              case TypeDataKind.Synth: {
                const shape = data.it.value;
                const literal = shape.literal;
                let isPlain2: boolean;
                switch (literal) {
                  case Literalness.No:
                  case Literalness.EmptyObject:
                  case Literalness.OfUnknown:
                  case Literalness.AutoArray:
                  case Literalness.EmptyTypeLiteral:
                  case Literalness.SyntheticDefault:
                    isPlain2 = true;
                    break;
                  default:
                    isPlain2 = false;
                }
                let flags: ObjectFlags = isPlain2 ? 0 : OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL;
                let propertyFlags: ObjectFlags = 0;
                for (const p of shape.props.all()) {
                  const source = p.source;
                  if (
                    source.kind === PropSourceKind.Type ||
                    source.kind === PropSourceKind.Copy ||
                    source.kind === PropSourceKind.ReverseMapped
                  ) {
                    const t =
                      source.kind === PropSourceKind.Type
                        ? source.value
                        : source.kind === PropSourceKind.Copy
                          ? source.first
                          : source.kind === PropSourceKind.ReverseMapped
                            ? source.first
                            : unreachable();
                    let typeFlags: ObjectFlags = this.objectFlags(t);
                    // `getWidenedProperty` widens it when the property is read.
                    if ((p.flags & PROP_FLAGS_WIDEN) !== 0) typeFlags &= ~OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL & 0xffff;
                    propertyFlags |= typeFlags;
                  }
                  const other = this.mapperFlags(p.mapper);
                  flags |= other;
                  const key = this.separateKey(p);
                  if (key !== null) {
                    const other = this.objectFlags(key);
                    flags |= other;
                  }
                }
                flags |= propertyFlags;
                for (const item of shape.index.all()) {
                  const self = this.objectFlags(item.key);
                  const other = this.objectFlags(item.value);
                  flags |= self | other;
                }
                const all = shape.call.all();
                const shapeAll = shape.construct.all();
                for (const s of all) {
                  const other = this.sigFlags(s);
                  flags |= other;
                }
                for (const s of shapeAll) {
                  const other = this.sigFlags(s);
                  flags |= other;
                }
                const other = this.mapperFlags(shape.mapper) & (~OBJECT_FLAGS_PROPAGATING_FLAGS & 0xffff);
                flags |= other;
                const nonInferrable = OBJECT_FLAGS_NON_INFERRABLE_TYPE | OBJECT_FLAGS_NON_INFERRABLE_BY_ALIAS;
                flags &= ~nonInferrable & 0xffff;
                const shapeLiteral = shape.literal;
                if (shapeLiteral === Literalness.Partial) {
                  flags |= OBJECT_FLAGS_NON_INFERRABLE_TYPE;
                } else if (shapeLiteral === Literalness.JsxAttributes) {
                  // `createJsxAttributesTypeFromAttributesProperty`
                  flags |= propertyFlags & nonInferrable;
                }
                if (shape.containsWideningType) flags |= OBJECT_FLAGS_CONTAINS_WIDENING_TYPE;
                else flags &= ~OBJECT_FLAGS_CONTAINS_WIDENING_TYPE & 0xffff;
                if (isPlain2) flags &= ~OBJECT_FLAGS_REQUIRES_WIDENING & 0xffff;
                if (shape.hasNoInstantiableSymbol) flags &= ~OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES & 0xffff;
                return flags;
              }
              case TypeDataKind.ReverseMapped: {
                const { source, mapped, of } = data.it;
                // `mapped` and `of` always reference the inferred type parameter, which doesn't make
                // the inferred type generic. Instantiating one whose source is unchanged yields the
                // same type, or a copy with the same members (`instantiateReverseMappedType`). An
                // unresolved type in them makes its members unresolved, and a marker in them is still
                // encountered.
                const self = this.objectFlags(mapped);
                const createdWith = self | this.objectFlags(of);
                return (
                  (this.objectFlags(source) & (~OBJECT_FLAGS_PROPAGATING_FLAGS & 0xffff)) |
                  (createdWith & (OBJECT_FLAGS_HAS_UNRESOLVED | OBJECT_FLAGS_HAS_MARKER)) |
                  OBJECT_FLAGS_HAS_REVERSE_MAPPED
                );
              }
              case TypeDataKind.IndexedAccess: {
                const { obj, index } = data.it;
                const self = this.objectFlags(obj);
                return (self | this.objectFlags(index)) & (~OBJECT_FLAGS_PROPAGATING_FLAGS & 0xffff);
              }
              case TypeDataKind.Substitution: {
                const { base, constraint } = data.it;
                // `couldContainTypeVariables`: instantiating one resolves it.
                const self = this.objectFlags(base);
                return (
                  ((self | this.objectFlags(constraint)) & (~OBJECT_FLAGS_PROPAGATING_FLAGS & 0xffff)) |
                  OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES
                );
              }
              case TypeDataKind.Keyof: {
                const t = data.it.value;
                t2 = t;
                break arm4;
              }
              case TypeDataKind.StringMapping:
                t2 = data.it.ty;
                break arm4;
              case TypeDataKind.Template: {
                const types = data.it.types;
                let sum: u16 = 0;
                for (const id of types) sum |= this.objectFlags(id);
                return sum & (~OBJECT_FLAGS_PROPAGATING_FLAGS & 0xffff);
              }
            }
            return 0;
          }
          // `getPropagatingFlagsOfTypes(types, TypeFlagsNullable)`
          const all = t;
          let sum: u16 = 0;
          for (const item of all) {
            const summary = this.own.summaries.getLayered<Pinned<Summary>, Summary>(item);
            const objectFlags = summary.objectFlagsAt[0];
            sum =
              (summary.flagsAt[0] & NULLABLE) !== 0 ? sum | (objectFlags & (~OBJECT_FLAGS_PROPAGATING_FLAGS & 0xffff)) : sum | objectFlags;
          }
          return sum;
        }
        if (args.kind === TypeArgumentsKind.Given) {
          const actual = args.value;
          const ids = actual;
          let sum: u16 = 0;
          for (const id of ids) sum |= this.objectFlags(id);
          return sum;
        }
        const deferred = args.value;
        // `couldContainTypeVariables`: `t.AsTypeReference().node != nil`. `createDeferredTypeReference` doesn't
        // set any propagating flags.
        return this.mapperFlags(deferred.mapper) & (~OBJECT_FLAGS_PROPAGATING_FLAGS & 0xffff);
      }
      // The mapper is omitted at creation unless the origin has enclosing type parameters.
      const typeArguments = this.mapperFlags(mapper);
      let flags: ObjectFlags = typeArguments & (~OBJECT_FLAGS_PROPAGATING_FLAGS & 0xffff);
      const nonInferrable = OBJECT_FLAGS_NON_INFERRABLE_TYPE | OBJECT_FLAGS_NON_INFERRABLE_BY_ALIAS;
      if ((typeArguments & nonInferrable) !== 0) flags |= OBJECT_FLAGS_NON_INFERRABLE_BY_ALIAS;
      if (data.it.kind === TypeDataKind.Anon && data.it.origin.kind === OriginKind.WidenedLiteral && data.it.origin.part5)
        flags |= OBJECT_FLAGS_NON_INFERRABLE_TYPE;
      return flags;
    }
    return this.objectFlags(t2) & (~OBJECT_FLAGS_PROPAGATING_FLAGS & 0xffff);
  }

  sigFlags(sig: SigId): ObjectFlags {
    const sig2 = this.sig(sig);
    switch (sig2.kind) {
      case SigDataKind.Decl:
        return this.mapperFlags(sig2.mapper);
      case SigDataKind.DefaultConstruct:
        return this.mapperFlags(sig2.mapper);
      case SigDataKind.Construct:
        return this.mapperFlags(sig2.mapper);
      case SigDataKind.Synth: {
        const params = sig2.value.params;
        const { ret, this_ } = sig2.value;
        const of = sig2.value.of;
        let sum: u16 = this.objectFlags(ret);
        for (const param of params) sum |= this.objectFlags(param.ty);
        let flags: ObjectFlags = sum;
        if (this_ !== null) {
          const other = this.objectFlags(this_);
          flags |= other;
        }
        let sum2: u16 = flags;
        for (const item of of) sum2 |= this.sigFlags(item);
        return sum2;
      }
      case SigDataKind.WithReturn: {
        const { sig, ret } = sig2;
        const self = this.sigFlags(sig);
        return self | this.objectFlags(ret);
      }
    }
  }

  record(id: TypeId): Pinned<TypeRecord> {
    "use inline";
    return this.own.types.records.getLayered<Pinned<TypeRecord>, TypeRecord>(id);
  }

  mapperRecord(id: MapperId): MapperRecord {
    "use inline";
    return this.own.mappers.records.getLayered<MapperRecord, MapperRecord>(id);
  }

  /**
   * True if a union or an intersection with `key` and `origin` gets
   * `ObjectFlags.HAS_OTHER_INSTANTIATION` from a constituent.
   */
  hasConstituentWithOtherInstantiation(key: TypeKey, origin: OriginKey): boolean {
    let typeIds: Lasting<TypeId[]>;
    if (key.kind === TypeKeyKind.Data && (key.value.it.kind === TypeDataKind.Union || key.value.it.kind === TypeDataKind.Intersection)) {
      const members = key.value.it.value;
      typeIds = members;
    } else if (key.kind === TypeKeyKind.Union || key.kind === TypeKeyKind.Intersection) {
      const members = key.value;
      typeIds = members;
    } else {
      typeIds = [];
    }
    const originTypeIds: Lasting<TypeId[]> =
      origin.kind === OriginKeyKind.Union || origin.kind === OriginKeyKind.Intersection ? origin.value : [];
    let found: boolean = false;
    outer: {
      for (const member of typeIds) {
        if ((this.objectFlags(member) & OBJECT_FLAGS_HAS_OTHER_INSTANTIATION) === OBJECT_FLAGS_HAS_OTHER_INSTANTIATION) {
          found = true;
          break outer;
        }
      }
      for (const originType of originTypeIds) {
        if ((this.objectFlags(originType) & OBJECT_FLAGS_HAS_OTHER_INSTANTIATION) === OBJECT_FLAGS_HAS_OTHER_INSTANTIATION) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  }

  /**
   * True if the members of an intersection are references to one target, and all but one at most are deferred.
   * `getTypeWithThisArgument` recreates every reference, so with the same type arguments they become one type:
   * the apparent type of `A & [number]` is `[number]` after `type A = [number]`. The type arguments aren't
   * resolved here.
   */
  canBecomeOneReference(members: Lasting<TypeId[]>): boolean {
    const found = members.every(item => {
      const x = this.get(members[0]);
      const x2 = this.get(item);
      if (x.it.kind === TypeDataKind.Ref && x2.it.kind === TypeDataKind.Ref) return x.it.target.equals(x2.it.target);
      if (x.it.kind === TypeDataKind.Tuple && x2.it.kind === TypeDataKind.Tuple) {
        const a = x.it.flags;
        const aReadonly = x.it.readonly;
        const b = x2.it.flags;
        const bReadonly = x2.it.readonly;
        return aReadonly === bReadonly && isSameList(a, b, (x, y) => x.equals(y));
      }
      return false;
    });
    if (!found) return false;
    let count = 0;
    for (const member of members) {
      if (this.deferred(member) !== null) continue;
      count++;
    }
    return count <= 1;
  }

  newRecord(created: Pinned<CreatedType>, id: u32): [Pinned<TypeRecord>, ObjectFlags] {
    const data = created.first;
    const mayBeReduced =
      data.it.kind === TypeDataKind.Intersection
        ? true
        : data.it.kind === TypeDataKind.Union
          ? data.it.value.some(x => (this.flags(x) & TF_INTERSECTION) !== 0)
          : false;
    const again = data;
    const it = again.it;
    let hasOnlyOwnApparentTypes: boolean = false;
    if (it.kind === TypeDataKind.Intersection) {
      const members = it.value;
      const all = members;
      let found: boolean = true;
      for (const item of all) {
        const x = this.get(item);
        let holds: boolean;
        switch (x.it.kind) {
          case TypeDataKind.Anon:
            if (x.it.origin.kind === OriginKind.Mapped) {
              holds = (this.objectFlags(item) & OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES) !== OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES;
              break;
            }
            holds = true;
            break;
          case TypeDataKind.Ref:
          case TypeDataKind.Tuple:
          case TypeDataKind.Fns:
          case TypeDataKind.Synth:
          case TypeDataKind.ReverseMapped:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (!holds) {
          found = false;
          break;
        }
      }
      if (found && !this.canBecomeOneReference(members)) hasOnlyOwnApparentTypes = true;
    }
    let flags: ObjectFlags = this.objectFlagsOf(data);
    const second = created.second;
    const syms = second !== null ? second.alias : null;
    const hasTypeVariablesInAlias =
      syms !== null && syms[1].some(x => (this.objectFlags(x) & OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES) !== 0);
    const again2 = data;
    const isUnionOrIntersection = again2.it.kind === TypeDataKind.Union || again2.it.kind === TypeDataKind.Intersection;
    // `getObjectTypeInstantiation` doesn't omit any outer type parameter for a target with alias
    // type arguments.
    if (hasTypeVariablesInAlias && !isUnionOrIntersection) flags |= OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES;
    const provenance = created.second;
    if (provenance !== null) {
      // `instantiateTypeWorker` instantiates a union through its origin.
      const origin = provenance.origin;
      if (origin.kind === UnionOriginKind.Union || origin.kind === UnionOriginKind.Intersection) {
        const types = origin.value;
        for (const t of types) {
          const other = this.objectFlags(t) & OBJECT_FLAGS_HAS_OTHER_INSTANTIATION;
          flags |= other;
        }
      }
      const key = provenance.storedUnder;
      if (key !== null) {
        if (key.couldContainTypeVariables) flags |= OBJECT_FLAGS_HAS_OTHER_INSTANTIATION;
        else flags &= ~OBJECT_FLAGS_HAS_OTHER_INSTANTIATION & 0xffff;
      }
      // `isNonGenericTopLevelType`, see `hasOtherInstantiation`. It's never called on a result
      // of `getObjectTypeInstantiation`, which sets the flag from the type arguments.
      if (isUnionOrIntersection && provenance.alias !== null && provenance.alias[1].length === 0)
        flags &= ~OBJECT_FLAGS_HAS_OTHER_INSTANTIATION & 0xffff;
      if (provenance.hasOtherInstantiation) flags |= OBJECT_FLAGS_HAS_OTHER_INSTANTIATION;
      if (provenance.alias !== null) {
        const again3 = data;
        if (again3.it.kind === TypeDataKind.Cond) flags |= OBJECT_FLAGS_HAS_OTHER_INSTANTIATION;
      }
      // `createArrayLiteralType`, `getTypeFromArrayBindingPattern`
      if (provenance.isArrayLiteral || provenance.isArrayPattern) flags |= OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL;
    }
    // Unlike the other flags, these two aren't propagated from the type's constituents.
    if (mayBeReduced) flags |= OBJECT_FLAGS_MAY_BE_REDUCED;
    else flags &= ~OBJECT_FLAGS_MAY_BE_REDUCED & 0xffff;
    if (hasOnlyOwnApparentTypes) flags |= OBJECT_FLAGS_HAS_ONLY_OWN_APPARENT_TYPES;
    else flags &= ~OBJECT_FLAGS_HAS_ONLY_OWN_APPARENT_TYPES & 0xffff;
    const firstRequest = this.own.firstRequest;
    const constrainedTypeVariable = firstRequestHas(firstRequest, FIRST_REQUEST_CONSTRAINED_TYPE_VARIABLE)
      ? 2
      : bitOf(firstRequestHas(firstRequest, FIRST_REQUEST_NO_CONSTRAINED_TYPE_VARIABLE));
    const record = this.own.newestRecord;
    record.created.become(created);
    record.hasTypeVariablesInAliasOnly =
      hasTypeVariablesInAlias &&
      isUnionOrIntersection &&
      (flags & OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES) !== OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES;
    record.isFromTypeNode = firstRequestHas(firstRequest, FIRST_REQUEST_FROM_TYPE_NODE);
    record.constrainedTypeVariable = constrainedTypeVariable;
    record.isWithoutPrimitiveUnion = firstRequestHas(firstRequest, FIRST_REQUEST_WITHOUT_PRIMITIVE_UNION);
    record.id = id;
    return [record, flags];
  }

  /**
   * Runs `create` so that a type it creates has `flags` set from the start. `create` must request one type and
   * evaluate nothing else, because any other type it created would get the flags too. A type that already exists is
   * unchanged.
   */
  asFirstRequest(flags: FirstRequest, create: () => TypeId): TypeId {
    "use inline";
    const previous = this.own.firstRequest;
    this.own.firstRequest = flags;
    const id = create();
    this.own.firstRequest = previous;
    return id;
  }

  /**
   * Compares `a.id` with `b.id` for `isDeeplyNestedType`, which treats a higher id as a sign of a newer instantiation,
   * one caused by recursion. Only the heights are compared. The instantiations of a recursion
   * that steps from one literal type to the next all have the same height, and comparing their hashes would count
   * only about half of them. The caller orders two types with the same height.
   */
  nestingOrder(a: TypeId, b: TypeId): int {
    "use inline";
    return orderOf(this.rank(a).height, this.rank(b).height);
  }

  /**
   * True if the key of `whole` mentions `part`, directly or through the types in it. tsgo creates a type after every
   * type it's built from, so `part` has the lower id there. Only types higher than `part` can mention it, and the
   * others aren't entered.
   */
  isBuiltFrom(whole: TypeId, part: TypeId): boolean {
    const floor = this.rank(part).height;
    const entered = pinned(new Vec<u32>(64));
    const waiting = pinned(new Vec<u32>(64));
    waiting.push(whole);
    while (waiting.length > 0) {
      const next = waiting.pop();
      const mentioned = pinned(new Mentioned(this, new Vec<u32>(64)));
      visitTypeAsContent_TypesMentionedFalse(this.record(next).created, mentioned);
      for (const id of mentioned.found.all()) {
        if (id === part) return true;
        if (this.rank(id).height > floor && !entered.all().includes(id)) {
          entered.push(id);
          waiting.push(id);
        }
      }
    }
    return false;
  }

  /** Returns `null` if the rank hasn't been computed. */
  knownRank(id: TypeId): Rank | null {
    const summary = this.own.summaries.getLayered<Pinned<Summary>, Summary>(id);
    const place = Ordered.load(summary.rankAt, 0);
    if (place === 0) return null;
    if ((id & LOCAL) !== 0) return this.own.ranks.room[place - 1];
    return this.published.ranks.get((place - 1) >>> 0);
  }

  /**
   * Any thread may call this at any time, because every thread computes the same rank for a type. The place is
   * stored last, so a thread that reads it also reads the rank.
   */
  setRank(id: TypeId, rank: Rank): void {
    const isOwn = (id & LOCAL) !== 0;
    const index = isOwn ? this.own.ranks.length : this.published.ranks.push(rank);
    if (isOwn) this.own.ranks.push(rank);
    const summary = this.own.summaries.getLayered<Pinned<Summary>, Summary>(id);
    const given = (index + 1) >>> 0;
    Relaxed.store(summary.rankAt, 0, given);
  }

  rank(id: TypeId): Rank {
    "use inline";
    const rank = this.knownRank(id);
    if (rank !== null) return rank;
    return this.rankOnFirstUse(id);
  }

  /**
   * Computes and stores the rank of `id`, after the ranks of the types its key mentions. Uses a list instead of
   * recursion, because a program can nest a key to any depth.
   */
  rankOnFirstUse(id: TypeId): Rank {
    "use cold";
    const unranked = pinned(new Vec<u32>(64));
    unranked.push(id);
    let last = RANK_NONE;
    while (unranked.length > 0) {
      const next = unranked.room[unranked.length - 1];
      const summary = this.own.summaries.getLayered<Pinned<Summary>, Summary>(next);
      // Every type has flags. An id that's reserved but not used yet doesn't, and it has no rank.
      const known = summary.flagsAt[0] === 0 ? RANK_NONE : this.knownRank(next);
      if (known !== null) {
        last = known;
        if (unranked.length > 0) unranked.pop();
        continue;
      }
      const rank = caught(() => this.rankOfType(this.record(next).created), ThrownSmallVecTypesTypeIds4);
      if (!(rank instanceof ThrownSmallVecTypesTypeIds4)) {
        this.setRank(next, rank);
      } else {
        const mentioned = rank.error;
        unranked.add(mentioned.all());
      }
    }
    return last;
  }

  /**
   * The order used where tsgo compares ids: the final tie-break of `CompareTypes`, and the swap of an identity
   * comparison in `getRelationKey`. Orders types by `Rank`: height, then last syntax, then hash. The result depends
   * only on the program, whereas id order depends on which task created what first. It's a total order, because two
   * types with equal ranks are ordered by `compareContents`.
   */
  contentOrder(a: TypeId, b: TypeId): int {
    if (a === b) return 0;
    const rank = this.rank(a);
    const y = this.rank(b);
    const order = orderOf(rank.height, y.height);
    const order2 = order !== 0 ? order : orderOf(rank.lastSyntax, y.lastSyntax);
    const order3 = order2 !== 0 ? order2 : orderOf(rank.content, y.content);
    return order3 !== 0 ? order3 : this.compareContents(a, b);
  }

  /**
   * Compares the written-out keys of `a` and `b` item by item. Where both keys mention a type, those types are
   * compared with `contentOrder`. Their heights are lower than `a`'s and `b`'s, so the recursion terminates. Two
   * keys that are equal throughout are the same key, and a task sees only one type per key.
   */
  compareContents(a: TypeId, b: TypeId): int {
    "use cold";
    const writtenKey = pinned(this.writtenKey(a));
    const y = pinned(this.writtenKey(b));
    let order = orderOf(writtenKey.length, y.length);
    const all = writtenKey.all();
    const keyItems = y.all();
    const count = Math.min(all.length, keyItems.length);
    for (let i = 0; i < count; i++) {
      const item = all[i];
      const keyItem = keyItems[i];
      if (order !== 0) break;
      if (item.kind === KeyItemKind.Word && keyItem.kind === KeyItemKind.Word) order = orderOf(item.value, keyItem.value);
      else if (item.kind === KeyItemKind.Type && keyItem.kind === KeyItemKind.Type) order = this.contentOrder(item.value, keyItem.value);
      else if (item.kind === KeyItemKind.Word && keyItem.kind === KeyItemKind.Type) order = -1;
      else order = 1;
    }
    // Equal keys shouldn't reach this point. The id tie-break keeps this a total order if they
    // do.
    return order !== 0 ? order : orderOf(a, b);
  }

  writtenKey(id: TypeId): Vec<KeyItem> {
    const writer = pinned(new KeyWriter(this, new Vec<KeyItem>()));
    visit5(this.record(id).created, writer, heldHeldVisit_KeyWriter2, optionVisit_ArenaBoxProvenanceKeyWriter2);
    return writer.keyItems.moved();
  }

  /** Returns an atom's text, published or task-local. */
  text(atom: SemaAtom): Bytes {
    if (atomIsOwn(atom)) return this.own.atomBytes(atom);
    return this.published.texts.bytes(atom);
  }

  /** Returns `Err` with the types that `created` mentions and that have no rank yet, if there are any. */
  rankOfType(created: Pinned<CreatedType>): Rank {
    const ranking = pinned(Ranking.new(this));
    visitTypeAsContent(created, ranking);
    if (ranking.unranked.length !== 0) throw new ThrownSmallVecTypesTypeIds4(ranking.unranked);
    return new Rank((ranking.height + 1) >>> 0, ranking.lastSyntax, ranking.content.value);
  }

  /**
   * `Shape.hasNoInstantiableSymbol` is part of a type's identity only where it makes a
   * difference: to `couldContainTypeVariables`, or, for a type without signatures, to
   * `isObjectTypeWithInferableIndex`.
   */
  dropFlagWithoutEffect(data: Pinned<Held>): void {
    if (data.it.kind !== TypeDataKind.Synth) return;
    const shape = data.it.value;
    if (!shape.hasNoInstantiableSymbol || (shape.call.length === 0 && shape.construct.length === 0)) return;
    shape.hasNoInstantiableSymbol = false;
    const flags = this.objectFlagsOf(data);
    if (data.it.kind === TypeDataKind.Synth) {
      const shape = data.it.value;
      shape.hasNoInstantiableSymbol = (flags & OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES) !== 0;
    }
  }

  intern(data: Pinned<Held>): TypeId {
    this.dropFlagWithoutEffect(data);
    const it = data.it;
    const literal: [SemaAtom, TypesByAtom] | null =
      it.kind === TypeDataKind.StringLit && !atomIsOwn(it.value) ? [it.value, this.published.stringLiterals[bitOf(it.fresh)]] : null;
    if (literal !== null) {
      const [value, known] = literal;
      const id = known.get(value);
      if (id !== null) {
        // Another task may have just inserted it (see below). The fence makes that task's earlier writes visible.
        fullFence();
        return id;
      }
    }
    const id = this.internNew(new CreatedType(data.moved(), null));
    if (literal !== null) {
      const [value, known] = literal;
      if (!typeIdIsLocal(id)) known.insert(value, id);
    }
    return id;
  }

  /** `intern` for a type that has an alias or an origin. */
  internWith(data: Pinned<Held>, provenance: Pinned<Provenance>): TypeId {
    if (provenance.equals(Provenance.default())) return this.intern(data);
    return this.internNew(new CreatedType(data.moved(), arenaBoxNewIn<Pinned<Provenance>>(provenance)));
  }

  /** `intern` for a type with lists. Doesn't allocate if the type exists. */
  internKey(key: TypeKey): TypeId {
    return this.internBorrowed(key, null);
  }

  /** `internWith` for a type with lists. Doesn't allocate if the type exists. */
  internKeyWith(key: TypeKey, provenance: Pinned<ProvenanceKey>): TypeId {
    return this.internBorrowed(key, !provenance.isDefault() ? provenance : null);
  }

  internBorrowed(key: TypeKey, provenance: Pinned<ProvenanceKey> | null): TypeId {
    // They have no lists, and `intern` treats them specially.
    if (key.kind === TypeKeyKind.Data && provenance === null) {
      const data = key.value;
      if (data.it.kind === TypeDataKind.StringLit || data.it.kind === TypeDataKind.BigIntLit) return this.intern(heldCloneIn(data));
    }
    const spread = spreadInWindow<[TypeKey, Pinned<ProvenanceKey> | null]>(
      [key, provenance],
      typeKeyAndOptionProvenanceKeyWindow,
      typeKeyAndOptionProvenanceKeyHash,
    );
    return internRecord<[TypeKey, Pinned<ProvenanceKey> | null]>(
      [this.published.types, this.own],
      own => own.types,
      [spread, [key, provenance]],
      given => {
        const [data, givenProvenance] = given;
        return (
          this.own.hasUnimportedFiles() &&
          (typeKeyIsBound(data, this.own) || (givenProvenance !== null && givenProvenance.isBound(this.own)))
        );
      },
      given => {
        const [data, provenance] = given;
        return typeKeyMentionsOwn(data) || (provenance !== null && provenance.mentionsOwn());
      },
      (record, [data, provenance]) => {
        const holds =
          typeKeyIs(data, record.created.first) &&
          ((provenance === null && record.created.second === null) ||
            (provenance !== null && record.created.second !== null && provenance.is(record.created.second)));
        return holds;
      },
      (given, id, isBound) => {
        const [data, provenance] = given;
        const provenance2 = provenance !== null ? arenaBoxNewIn<Pinned<Provenance>>(provenance.toProvenance()) : null;
        const created = pinned(new CreatedType(typeKeyToData(data), provenance2));
        return this.newRecordOfTask(created, id, isBound);
      },
    );
  }

  provenance(id: TypeId): Pinned<Provenance> | null {
    const typerecord = this.record(id);
    return typerecord.created.second;
  }

  /** `t.objectFlags&ObjectFlagsArrayLiteral != 0` */
  isArrayLiteral(id: TypeId): boolean {
    "use inline";
    const provenance = this.provenance(id);
    return provenance !== null && provenance.isArrayLiteral;
  }

  /** See `Provenance.isArrayPattern`. */
  isArrayPattern(id: TypeId): boolean {
    "use inline";
    const provenance = this.provenance(id);
    return provenance !== null && provenance.isArrayPattern;
  }

  internNew(created: Pinned<CreatedType>): TypeId {
    const spread = spreadOfOwnedKey(created);
    return internRecord<Pinned<CreatedType>>(
      [this.published.types, this.own],
      own => own.types,
      [spread, created],
      created => FollowIsBound(created, this.own, followIsBoundToUnimportedFile_PairHeldHeldTypeDataOptionArenaBoxProvenance2),
      created => mentionsOwn(created, fnAndFnVisit_HeldHeldTypeDataOptionArenaBoxProvenanceMent2s6sfr2),
      (record, created) => record.created.equals(created),
      (created, id, isBound) => this.newRecordOfTask(created, id, isBound),
    );
  }

  /**
   * Returns a snapshot for `isNewSince`. Comparing two snapshots shows whether the task
   * created a type in between.
   */
  firstNewTypeId(): NewTypes {
    "use inline";
    return new NewTypes(this.own.types.records.getLen(), this.own.published[4]);
  }

  /**
   * `ObjectFlagsFromTypeNode`: `id` is the type of a type node. `firstNewTypeId` was taken
   * before the node was resolved. `createTypeReferenceEx` sets the flags only on a type that it
   * creates, so a task-local type that an instantiation created earlier is unchanged; a bound or a published type gets the flag all the same.
   */
  markFromTypeNode(id: TypeId, firstNewTypeId: NewTypes): void {
    if ((id & LOCAL) === 0 || this.isNewSince(id, firstNewTypeId) || this.own.types.isBound((id & ~LOCAL) >>> 0)) {
      const typerecord = this.record(id);
      // A store would take the record's cache line away from the threads that read it.
      if (!typerecord.isFromTypeNodeAt[0]) typerecord.isFromTypeNodeAt[0] = true;
    }
  }

  isFromTypeNode(id: TypeId): boolean {
    const typerecord = this.record(id);
    return typerecord.isFromTypeNodeAt[0];
  }

  /**
   * Records whether `getIntersectionTypeEx` requested `ObjectFlagsIsConstrainedTypeVariable` for
   * the intersection `id`. It sets the flags only on a type that it creates, so the first request
   * decides. A published type is unchanged.
   */
  setConstrainedTypeVariable(id: TypeId, isConstrained: boolean): void {
    if ((id & LOCAL) !== 0) {
      const typerecord = this.record(id);
      if (typerecord.constrainedTypeVariableAt[0] === 0) {
        const given = 1 + bitOf(isConstrained);
        typerecord.constrainedTypeVariableAt[0] = given;
      }
    }
  }

  /** Returns `null` if no request has decided yet. */
  isConstrainedTypeVariable(id: TypeId): boolean | null {
    const typerecord = this.record(id);
    const state = typerecord.constrainedTypeVariableAt[0];
    if (state === 0) return null;
    return state === 2;
  }

  /** True if the task has created `id` since `firstNewTypeId` was taken. */
  isNewSince(id: TypeId, firstNewTypeId: NewTypes): boolean {
    "use inline";
    return (id & LOCAL) !== 0 && (id & ~LOCAL) >>> 0 >= firstNewTypeId.own;
  }

  /** `FirstRequest.WITHOUT_PRIMITIVE_UNION` */
  isWithoutPrimitiveUnion(id: TypeId): boolean {
    "use inline";
    return this.record(id).isWithoutPrimitiveUnion;
  }

  sig(id: SigId): SigData {
    "use inline";
    return this.own.sigs.records.getLayered<SigData, SigData>(id);
  }

  /**
   * Returns the signature that `sig` is transitively a clone of, which is the one that has the
   * declaration (`Signature.declaration`).
   */
  sigOrigin(sig: SigId): SigId {
    for (;;) {
      const sig2 = this.sig(sig);
      if (sig2.kind === SigDataKind.WithReturn) {
        sig = sig2.sig;
      } else {
        if (sig2.kind === SigDataKind.Synth) {
          const of = sig2.value.of;
          if (of.length !== 0) {
            sig = of[0];
            continue;
          }
        }
        return sig;
      }
    }
  }

  internSynthSig(synth: Pinned<SynthSig>): SigId {
    "use inline";
    return this.internSig({ kind: SigDataKind.Synth, value: alloc<Pinned<SynthSig>>(synth) });
  }

  internSig(data: SigData): SigId {
    // A clone of a clone takes everything except its return type from the original.
    const x = data;
    if (x.kind === SigDataKind.WithReturn) {
      let sig: u32 = x.sig;
      const sig2 = this.sig(sig);
      if (sig2.kind === SigDataKind.WithReturn) {
        sig = sig2.sig;
        data = withSigOfSigData(data, sig);
      }
    }
    return internRecord_SigDataSigDataFnFnFnFn(
      [this.published.sigs, this.own],
      own => own.sigs,
      [spreadInWindow_SigData(data), data],
      data => FollowIsBound<SigData>(data, this.own, followIsBoundToUnimportedFile_SigData2),
      data => mentionsOwn(data, sigDataVisit_MentionsOwn2),
      (record, data) => equalsSigData(record, data),
      (data2, given, isBound) => {
        const home = this.destinationOf(Kind.Sig, 0, data2, isBound, sigDataVisit_IsOfVisitedFile2);
        return [data2, home];
      },
    );
  }

  /** `IndexInfo.components` */
  components(id: ComponentsId): Lasting<IndexComponent[]> {
    "use inline";
    return this.own.components.records.getLayeredIndexComponents(id);
  }

  internComponents(list: Lasting<IndexComponent[]>): ComponentsId {
    if (list.length === 0) return COMPONENTS_ID_NONE;
    return internRecord_ArenaBoxIndexComponentsIndexComponentsFnFnFnFn(
      [this.published.components, this.own],
      own => own.components,
      [spreadInWindow(list, indexComponentsWindow, indexComponentsHash), list],
      list => FollowIsBound<Lasting<IndexComponent[]>>(list, this.own, followIsBoundToUnimportedFile_IndexComponents2),
      given => false,
      (record, list) => isSameList(record, list, (x, y) => equalsIndexComponent(x, y)),
      (list2, given2, isBound) => {
        const list3 = this.list(list2);
        const home = this.destinationOfLasting(Kind.Components, 0, list3, isBound);
        return [list3, home];
      },
    );
  }

  /**
   * `pairs` need not be sorted. A parameter mapped to itself is preserved, because it records that
   * the origin depends on it.
   */
  mapper(pairs: Pinned<Vec<[TypeId, TypeId]>>): MapperId {
    if (pairs.length === 0) return MAPPER_ID_IDENTITY;
    if (!survey(pairs.all()).isInOrder) {
      const len = putInOrder(pairs.all());
      pairs.truncate(len);
    }
    return this.mapperOf(pairs.all());
  }

  /** The same for borrowed pairs. Doesn't allocate for sorted pairs whose mapper already exists. */
  mapperOf(pairs: Lasting<[TypeId, TypeId][]>): MapperId {
    "use inline";
    if (pairs.length === 0) return MAPPER_ID_IDENTITY;
    const found = survey(pairs);
    if (found.isInOrder) return this.mapperInOrder(pairs, found);
    return this.mapperOfUnordered(pairs);
  }

  mapperOfUnordered(pairs: Lasting<[TypeId, TypeId][]>): MapperId {
    "use cold";
    const pairs2 = pinned(vecCopied(pairs, 64));
    const len = putInOrder(pairs2.all());
    return this.mapperOf(subarray(pairs2.room, 0, len));
  }

  /** `found` is `survey(pairs)`. */
  mapperInOrder(pairs: Lasting<[TypeId, TypeId][]>, found: Survey): MapperId {
    return internRecord_MapperRecordTypesTypeIdAndTypesTypeIdsFnFnFnFn(
      [this.published.mappers, this.own],
      own => own.mappers,
      [found.spread, pairs],
      pairs2 =>
        found.mentionsOwn &&
        FollowIsBound<Lasting<[TypeId, TypeId][]>>(pairs2, this.own, followIsBoundToUnimportedFile_TypesTypeIdAndTypesTypeIds2),
      given => found.mentionsOwn,
      (record, pairs2) => areSameItems(record.pairs, pairs2),
      (pairs3, given2, isBound) => {
        // Only a task-local type can be bound.
        let flags: u16 = 0;
        for (const item of pairs3) flags |= this.objectFlags(item[1]);
        const pairs4: Lasting<[TypeId, TypeId][]> = keptPairs(pairs3);
        const home = this.destinationOf<Lasting<[TypeId, TypeId][]>>(
          Kind.Mapper,
          0,
          pairs4,
          isBound,
          fnsVisit_TypesTypeIdAndTypesTypeIdIsOfVisitedFile2,
        );
        return [new MapperRecord(pairs4, flags), home];
      },
    );
  }

  mapping(id: MapperId): Lasting<[TypeId, TypeId][]> {
    return this.mapperRecord(id).pairs;
  }

  /** Returns the flags of the types that `id` maps to. */
  mapperFlags(id: MapperId): ObjectFlags {
    return this.mapperRecord(id).flags;
  }

  map(id: MapperId, param: TypeId): TypeId | null {
    const mapping = this.mapping(id);
    if (mapping.length <= 4) {
      const result = mapping.find(item => item[0] === param) ?? null;
      return result !== null ? result[1] : null;
    }
    const result = searchBy(mapping, x => {
      return orderOf(x[0], param);
    });
    return !(result instanceof ThrownUsize) ? mapping[result][1] : null;
  }

  /**
   * Returns `keyType` of `prop` if `prop` is a mapped type's property that stores the key in `Prop.nameType`
   * instead of in its mapper. In that form `Prop.mapper` is the mapped type's own mapper, and that's how the form
   * is recognized, because a mapper that includes the key is a different mapper. Returns `null` for any other
   * property, and when `Prop.mapper` includes the key.
   *
   * Without this form, a mapped type with 300 keys would create 300 mappers, even though only a few properties ever
   * have their types requested. The forms map one to one, so properties that are equal in one form are equal in the
   * other form:
   * - The key stays separate as long as the mapper is the one `resolveMappedTypeMembers` stored in the property.
   * - Code that composes that mapper with another one composes `Checker.mapperOfProp` instead. If the result is a
   *   different mapper, the property gets it, and `Prop.nameType` reverts to its ordinary meaning.
   */
  separateKey(prop: Pinned<Prop>): TypeId | null {
    const source = prop.source;
    if (source.kind === PropSourceKind.Mapped) {
      const mappedType = source.first;
      if (prop.nameType !== TYPE_ID_BLANK) {
        const it = this.get(mappedType).it;
        if (it.kind === TypeDataKind.Anon) {
          if (it.mapper === prop.mapper) return prop.nameType;
        }
        return null;
      }
    }
    return null;
  }
}

const WELL_KNOWN: Lasting<Held[]> = recordsOf<Held>([
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Unresolved })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Any })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Unknown })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Never })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Void })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Undefined })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Missing })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.UndefinedWidening })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Null })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.NullWidening })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.String })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Number })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.BigInt })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Symbol })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Object })),
  pinned(new Held({ kind: TypeDataKind.BoolLit, value: false, fresh: false })),
  pinned(new Held({ kind: TypeDataKind.BoolLit, value: true, fresh: false })),
  pinned(new Held({ kind: TypeDataKind.BoolLit, value: false, fresh: true })),
  pinned(new Held({ kind: TypeDataKind.BoolLit, value: true, fresh: true })),
  pinned(new Held({ kind: TypeDataKind.Marker, value: { kind: MarkerKind.Super } })),
  pinned(new Held({ kind: TypeDataKind.Marker, value: { kind: MarkerKind.Sub } })),
  pinned(new Held({ kind: TypeDataKind.Marker, value: { kind: MarkerKind.Other } })),
  pinned(new Held({ kind: TypeDataKind.Marker, value: { kind: MarkerKind.SuperForCheck } })),
  pinned(new Held({ kind: TypeDataKind.Marker, value: { kind: MarkerKind.SubForCheck } })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.SilentNever })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.UnreachableNever })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.ImplicitNever })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Auto })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Error })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.IntrinsicMarker })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.Wildcard })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.NonInferrableAny })),
  pinned(new Held({ kind: TypeDataKind.Intrinsic, value: Intrinsic.UniqueLiteral })),
]);

export const TYPE_ID_ANY: TypeId = 0 + 1;

export const TYPE_ID_AUTO: TypeId = 27;

export const TYPE_ID_BIGINT: TypeId = 12;

export const TYPE_ID_ERROR: TypeId = 28;

export const TYPE_ID_FRESH_FALSE: TypeId = 17;

export const TYPE_ID_FRESH_TRUE: TypeId = 18;

export const TYPE_ID_IMPLICIT_NEVER: TypeId = 26;

export const TYPE_ID_INTRINSIC_MARKER: TypeId = 29;

export const TYPE_ID_MARKER_OTHER: TypeId = 21;

export const TYPE_ID_MARKER_SUB: TypeId = 20;

export const TYPE_ID_MARKER_SUB_FOR_CHECK: TypeId = 23;

export const TYPE_ID_MARKER_SUPER: TypeId = 19;

export const TYPE_ID_MARKER_SUPER_FOR_CHECK: TypeId = 22;

export const TYPE_ID_MISSING: TypeId = 6;

export const TYPE_ID_NEVER: TypeId = 3;

export const TYPE_ID_NON_INFERRABLE_ANY: TypeId = 31;

export const TYPE_ID_NULL: TypeId = 8;

export const TYPE_ID_NULL_WIDENING: TypeId = 9;

export const TYPE_ID_NUMBER: TypeId = 11;

export const TYPE_ID_OBJECT: TypeId = 14;

export const TYPE_ID_SILENT_NEVER: TypeId = 24;

export const TYPE_ID_STRING: TypeId = 10;

export const TYPE_ID_SYMBOL: TypeId = 13;

export const TYPE_ID_UNDEFINED: TypeId = 5;

export const TYPE_ID_UNDEFINED_WIDENING: TypeId = 7;

export const TYPE_ID_UNIQUE_LITERAL: TypeId = 32;

export const TYPE_ID_UNKNOWN: TypeId = 2;

export const TYPE_ID_UNREACHABLE_NEVER: TypeId = 25;

export const TYPE_ID_VOID: TypeId = 4;

export const TYPE_ID_WILDCARD: TypeId = 30;

/** `false | true` */
export const TYPE_ID_BOOLEAN: TypeId = 33;

/** `emptyObjectType`, see `Literalness.EmptyObject` */
export const TYPE_ID_EMPTY_OBJECT: TypeId = 34;

/** `unknownEmptyObjectType`, see `Literalness.OfUnknown` */
export const TYPE_ID_UNKNOWN_EMPTY_OBJECT: TypeId = 35;

/** `emptyTypeLiteralType`, see `Literalness.EmptyTypeLiteral` */
export const TYPE_ID_EMPTY_TYPE_LITERAL: TypeId = 36;

/**
 * Returns the ordinary variant of `undefined` or `null`. They have variants that flags, facts
 * and relations don't distinguish.
 */
export function typeIdPlain(self: TypeId): TypeId {
  "use inline";
  if (self === TYPE_ID_MISSING || self === TYPE_ID_UNDEFINED_WIDENING) return TYPE_ID_UNDEFINED;
  if (self === TYPE_ID_NULL_WIDENING) return TYPE_ID_NULL;
  return self;
}

/** `TypeFlagsAny` */
export function typeIdIsAny(self: TypeId): boolean {
  "use inline";
  if (
    self === TYPE_ID_ANY ||
    self === TYPE_ID_ERROR ||
    self === TYPE_ID_AUTO ||
    self === TYPE_ID_INTRINSIC_MARKER ||
    self === TYPE_ID_WILDCARD ||
    self === TYPE_ID_NON_INFERRABLE_ANY
  )
    return true;
  return false;
}

/**
 * `TypeFlagsNever`: `neverType`, `silentNeverType`, `unreachableNeverType`,
 * `implicitNeverType` or `uniqueLiteralType`.
 */
export function typeIdIsNever(self: TypeId): boolean {
  "use inline";
  if (
    self === TYPE_ID_NEVER ||
    self === TYPE_ID_SILENT_NEVER ||
    self === TYPE_ID_UNREACHABLE_NEVER ||
    self === TYPE_ID_IMPLICIT_NEVER ||
    self === TYPE_ID_UNIQUE_LITERAL
  )
    return true;
  return false;
}

/** `TypeFlagsUndefined` */
export function typeIdIsUndefined(self: TypeId): boolean {
  "use inline";
  return typeIdPlain(self) === TYPE_ID_UNDEFINED;
}

/** `TypeFlagsNull` */
export function typeIdIsNull(self: TypeId): boolean {
  "use inline";
  return typeIdPlain(self) === TYPE_ID_NULL;
}

/** The empty list. */
export const COMPONENTS_ID_NONE: ComponentsId = 0;

/**
 * Number of ids `TypeStore.reserveIds` reserves per call, in `KINDS` order. Atoms are numbered one at a time because
 * a task creates few of them.
 */
const ID_RANGE_LENS: [u32, u32, u32, u32, u32] = [0, 32, 0x200, 0x100, 0x400];

/**
 * Returns the id pool class of a type. Most tables keyed by type only have entries for one sort of type: type
 * parameters, unions, intersections or references. A reserved id range covers exactly one page of cells in those
 * tables. So each range only contains one sort of type, and a table only touches the pages for the sorts it stores.
 */
function classOfType(data: Pinned<Held>): usize {
  return CLASS_OF_TYPE_TABLE[data.it.kind];
}

/** True if nothing that is still to come changes what the visitor has found. */
function isDone<Self>(self: Self): boolean {
  return false;
}

/**
 * True if it references a node or symbol of a file the task has visited, or a record published by this task that
 * does.
 */
export function isOfVisitedFile<Self>(
  self: Self,
  own: Pinned<OwnStore>,
  visit: (self: Self, visitor: Pinned<IsOfVisitedFile>) => void,
): boolean {
  "use inline";
  const visitor2 = pinned(new IsOfVisitedFile(own, false));
  visit(self, visitor2);
  return visitor2.isOfVisitedFile;
}

/**
 * True if it references a node or a symbol of a file that nothing imports, or a task-local
 * record that does. Such a value is never published.
 */
export function FollowIsBound<Self>(
  self: Self,
  own: Pinned<OwnStore>,
  isBoundToUnimportedFile: (self: Self, own: Pinned<OwnStore>) => boolean,
): boolean {
  "use inline";
  return own.hasUnimportedFiles() && isBoundToUnimportedFile(self, own);
}

export function isBoundToUnimportedFile<Self>(
  self: Self,
  own: Pinned<OwnStore>,
  visit: (self: Self, visitor: Pinned<IsBound>) => void,
): boolean {
  "use cold";
  const visitor2 = pinned(new IsBound(own, false));
  visit(self, visitor2);
  return visitor2.isBound;
}

/** True if it references a task-local record. */
function mentionsOwn<Self>(self: Self, visit: (heldHeld: Self, visitor: Pinned<MentionsOwn>) => void): boolean {
  "use inline";
  const visitor2 = pinned(new MentionsOwn(false));
  visit(self, visitor2);
  return visitor2.value;
}

function boolVisit_KeyWriter<V>(self: boolean, visitor: V, plain: (keyWriter: V, value: boolean) => void): void {
  plain(visitor, self);
}

function exprIdVisit<V>(self: ExprId, visitor: V, plain: (keyWriter: V, value: ExprId) => void): void {
  plain(visitor, self);
}

function fnIdVisit<V>(self: FnId, visitor: V, plain: (keyWriter: V, value: FnId) => void): void {
  plain(visitor, self);
}

function intrinsicVisit<V>(self: Intrinsic, visitor: V, plain: (keyWriter: V, value: Intrinsic) => void): void {
  plain(visitor, self);
}

function literalnessVisit<V>(self: Literalness, visitor: V, plain: (keyWriter: V, value: Literalness) => void): void {
  plain(visitor, self);
}

function memberIdVisit<V>(self: MemberId, visitor: V, plain: (keyWriter: V, value: MemberId) => void): void {
  plain(visitor, self);
}

function objectLiteralCheckVisit<V extends { plain_2(value2: ObjectLiteralCheck): void }>(self: ObjectLiteralCheck, visitor: V): void {
  visitor.plain_2(self);
}

function paramIdVisit<V>(self: ParamId, visitor: V, plain: (keyWriter: V, value: ParamId) => void): void {
  plain(visitor, self);
}

function propFlagsVisit<V>(self: PropFlags, visitor: V, plain: (keyWriter: V, value: PropFlags) => void): void {
  plain(visitor, self);
}

function propIdVisit<V>(self: PropId, visitor: V, plain: (keyWriter: V, value: PropId) => void): void {
  plain(visitor, self);
}

function stringMappingKindVisit<V>(self: StringMappingKind, visitor: V, plain: (keyWriter: V, value: StringMappingKind) => void): void {
  plain(visitor, self);
}

function typeNodeIdVisit<V>(self: TypeNodeId, visitor: V, plain: (keyWriter: V, value: TypeNodeId) => void): void {
  plain(visitor, self);
}

function typeParamIdVisit<V>(self: TypeParamId, visitor: V, plain: (keyWriter: V, value: TypeParamId) => void): void {
  plain(visitor, self);
}

function objectFlagsVisit<V>(self: ObjectFlags, visitor: V, plain: (keyWriter: V, value: ObjectFlags) => void): void {
  plain(visitor, self);
}

function u32Visit_KeyWriter<V>(self: u32, visitor: V, plain: (keyWriter: V, value: u32) => void): void {
  plain(visitor, self);
}

function u64Visit_KeyWriter<V>(self: u64, visitor: V, plain: (keyWriter: V, value: u64) => void): void {
  plain(visitor, self);
}

function u8Visit_KeyWriter<V>(self: u8, visitor: V, plain: (keyWriter: V, value: u8) => void): void {
  plain(visitor, self);
}

export function heldVisit<
  V extends { ty(id: TypeId): void; file(file: FileId): void; mapper(id: MapperId): void; sig(id: SigId): void } & Visitor & VisitorFile,
>(
  heldHeld: Pinned<Held>,
  visitor: V,
  visit: (self: Lasting<Wide[]>, visitor: V) => void,
  visit2: (self: [FileId, u32, ExprId] | null, visitor: V) => void,
  visit3: (self: Sym | null, visitor: V) => void,
  visit4: (self: TypeId | null, visitor: V) => void,
  visit5: (self: [TypeId, TypeId] | null, visitor: V) => void,
  visit6: (self: [FileId, u32] | null, visitor: V) => void,
  visit7: (self: Lasting<[FileId, FnId][]>, visitor: V) => void,
  visit8: (self: Lasting<IndexInfo[]>, visitor: V) => void,
): void {
  switch (heldHeld.it.kind) {
    case TypeDataKind.Intrinsic:
      return;
    case TypeDataKind.UnresolvedName: {
      const args = heldHeld.it.args;
      fnsVisit_ElemFlagsCheckMentioned<TypeId, V>(args, visitor, typeIdVisit);
      return;
    }
    case TypeDataKind.StringLit:
    case TypeDataKind.NumberLit:
    case TypeDataKind.BigIntLit:
    case TypeDataKind.BoolLit:
      return;
    case TypeDataKind.EnumLit:
      heldHeld.it.member.visit(visitor);
      return;
    case TypeDataKind.Enum:
      heldHeld.it.symbol.visit(visitor);
      return;
    case TypeDataKind.EvolvingArray:
      typeIdVisit(heldHeld.it.value, visitor);
      return;
    case TypeDataKind.UniqueSymbol:
      uniqueSymbolDeclarationVisit(heldHeld.it.symbol, visitor);
      return;
    case TypeDataKind.TypeParam: {
      const { first: a, third: c } = heldHeld.it;
      fileIdVisit(a, visitor);
      mapperIdVisit(c, visitor);
      return;
    }
    case TypeDataKind.ThisParam:
      heldHeld.it.value.visit(visitor);
      return;
    case TypeDataKind.Marker:
      markerVisit(heldHeld.it.value, visitor);
      return;
    case TypeDataKind.Union: {
      const a = heldHeld.it.value;
      fnsVisit_ElemFlagsCheckMentioned<TypeId, V>(a, visitor, typeIdVisit);
      return;
    }
    case TypeDataKind.Intersection: {
      const a = heldHeld.it.value;
      fnsVisit_ElemFlagsCheckMentioned<TypeId, V>(a, visitor, typeIdVisit);
      return;
    }
    case TypeDataKind.Ref: {
      const { target, args } = heldHeld.it;
      target.visit(visitor);
      typeArgumentsVisit(args, visitor, ownVisit, (self, visitor) =>
        fnsVisit_ElemFlagsCheckMentioned<TypeId, V>(self, visitor, typeIdVisit),
      );
      return;
    }
    case TypeDataKind.Tuple: {
      const elems = heldHeld.it.elems;
      const flags = heldHeld.it.flags;
      typeArgumentsVisit(elems, visitor, ownVisit, (self, visitor) =>
        fnsVisit_ElemFlagsCheckMentioned<TypeId, V>(self, visitor, typeIdVisit),
      );
      visit(flags, visitor);
      return;
    }
    case TypeDataKind.Anon: {
      const { origin, mapper } = heldHeld.it;
      originVisit(origin, visitor);
      mapperIdVisit(mapper, visitor);
      return;
    }
    case TypeDataKind.Fns: {
      const { decls, mapper } = heldHeld.it;
      visit7(decls, visitor);
      mapperIdVisit(mapper, visitor);
      return;
    }
    case TypeDataKind.Synth:
      heldHeld.it.value.visit(visitor, visit2, visit3, visit4, visit5, visit6, visit8);
      return;
    case TypeDataKind.ReverseMapped: {
      const { source, mapped, of } = heldHeld.it;
      typeIdVisit(source, visitor);
      typeIdVisit(mapped, visitor);
      typeIdVisit(of, visitor);
      return;
    }
    case TypeDataKind.Cond: {
      const { file, mapper, distributedOver, forConstraint } = heldHeld.it;
      fileIdVisit(file, visitor);
      mapperIdVisit(mapper, visitor);
      mapperIdVisit(distributedOver, visitor);
      mapperIdVisit(forConstraint, visitor);
      return;
    }
    case TypeDataKind.IndexedAccess: {
      const { obj, index } = heldHeld.it;
      typeIdVisit(obj, visitor);
      typeIdVisit(index, visitor);
      return;
    }
    case TypeDataKind.Keyof:
      typeIdVisit(heldHeld.it.value, visitor);
      return;
    case TypeDataKind.Substitution: {
      const { base, constraint } = heldHeld.it;
      typeIdVisit(base, visitor);
      typeIdVisit(constraint, visitor);
      return;
    }
    case TypeDataKind.Template: {
      const types = heldHeld.it.types;
      fnsVisit_ElemFlagsCheckMentioned<TypeId, V>(types, visitor, typeIdVisit);
      return;
    }
    case TypeDataKind.StringMapping:
      typeIdVisit(heldHeld.it.ty, visitor);
      return;
  }
}

function heldVisit2<
  V extends {
    atom(atom: SemaAtom): void;
    ty(id: TypeId): void;
    mapper(id: MapperId): void;
    plain_2(value2: ObjectLiteralCheck): void;
  } & VisitorFile,
  OfV extends {
    plain(keyWriter: V, value2: int): void;
    plain4(keyWriter: V, value2: Intrinsic): void;
    plain9(keyWriter: V, value2: usize): void;
    plain2(keyWriter: V, value2: boolean): void;
    plain5(keyWriter: V, value2: u64): void;
    plain8(keyWriter: V, value2: int): void;
    plain3(keyWriter: V, value2: TypeParamId): void;
    plain6(keyWriter: V, value2: StringMappingKind): void;
  },
  OfV_ extends {
    plain3(keyWriter: V, value2: u32): void;
    plain8(keyWriter: V, value2: int): void;
    plain2(keyWriter: V, value2: boolean): void;
    plain(keyWriter: V, value2: Literalness): void;
  },
  U extends {
    plain8(keyWriter: V, value2: int): void;
    plain3(keyWriter: V, value2: TypeNodeId): void;
    plain(keyWriter: V, value2: int): void;
    plain2(keyWriter: V, value2: boolean): void;
    plain7(keyWriter: V, value2: ObjectFlags): void;
  },
>(
  heldHeld: Pinned<Held>,
  visitor: V,
  ofV: OfV,
  ofV2: OfV_,
  ofV3: U,
  visit: (typesTypeArguments: TypeArguments, visitor: V) => void,
  visit2: (self: Lasting<Wide[]>, visitor: V) => void,
  visit3: (self: [TypeId, TypeId] | null, visitor: V) => void,
  visit4: (self: Lasting<[FileId, FnId][]>, visitor: V) => void,
  visit5: (self: Lasting<Pinned<Prop>[]>, visitor: V) => void,
  visit6: (self: Lasting<SigId[]>, visitor: V) => void,
  visit7: (self: Lasting<IndexInfo[]>, visitor: V) => void,
  visit8: (self: [FileId, FnId], visitor: V) => void,
  plainV: (keyWriter: V, value: SymbolId) => void,
  plainV2: (keyWriter: V, value: MemberId) => void,
  plainV3: (keyWriter: V, value: int) => void,
  plainV4: (keyWriter: V, value: ExprId) => void,
): void {
  ofV.plain(visitor, heldHeld.it.kind);
  switch (heldHeld.it.kind) {
    case TypeDataKind.Intrinsic:
      intrinsicVisit(heldHeld.it.value, visitor, ofV.plain4);
      return;
    case TypeDataKind.UnresolvedName: {
      const name = heldHeld.it.name;
      const args = heldHeld.it.args;
      atomVisit(name, visitor);
      fnsVisit_AtomAtomKeyWriter<TypeId, V>(args, visitor, typeIdVisit, ofV.plain9);
      return;
    }
    case TypeDataKind.StringLit: {
      const { value, fresh } = heldHeld.it;
      atomVisit(value, visitor);
      boolVisit_KeyWriter(fresh, visitor, ofV.plain2);
      return;
    }
    case TypeDataKind.NumberLit: {
      const { bits, fresh } = heldHeld.it;
      u64Visit_KeyWriter(bits, visitor, ofV.plain5);
      boolVisit_KeyWriter(fresh, visitor, ofV.plain2);
      return;
    }
    case TypeDataKind.BigIntLit: {
      const { text, negative, fresh } = heldHeld.it;
      atomVisit(text, visitor);
      boolVisit_KeyWriter(negative, visitor, ofV.plain2);
      boolVisit_KeyWriter(fresh, visitor, ofV.plain2);
      return;
    }
    case TypeDataKind.BoolLit: {
      const { value, fresh } = heldHeld.it;
      boolVisit_KeyWriter(value, visitor, ofV.plain2);
      boolVisit_KeyWriter(fresh, visitor, ofV.plain2);
      return;
    }
    case TypeDataKind.EnumLit: {
      const { member, value, fresh } = heldHeld.it;
      member.visit_2(visitor, plainV);
      enumValueVisit(value, visitor, ofV.plain8, ofV.plain5);
      boolVisit_KeyWriter(fresh, visitor, ofV.plain2);
      return;
    }
    case TypeDataKind.Enum: {
      const { symbol, fresh } = heldHeld.it;
      symbol.visit_2(visitor, plainV);
      boolVisit_KeyWriter(fresh, visitor, ofV.plain2);
      return;
    }
    case TypeDataKind.EvolvingArray:
      typeIdVisit(heldHeld.it.value, visitor);
      return;
    case TypeDataKind.UniqueSymbol: {
      const { symbol, name } = heldHeld.it;
      uniqueSymbolDeclarationVisit2(symbol, visitor, ofV3.plain8, plainV2, plainV);
      atomVisit(name, visitor);
      return;
    }
    case TypeDataKind.TypeParam: {
      const { first: a, second: b, third: c } = heldHeld.it;
      fileIdVisit(a, visitor);
      typeParamIdVisit(b, visitor, ofV.plain3);
      mapperIdVisit(c, visitor);
      return;
    }
    case TypeDataKind.ThisParam:
      heldHeld.it.value.visit_2(visitor, plainV);
      return;
    case TypeDataKind.Marker:
      markerVisit2(heldHeld.it.value, visitor, plainV3, ofV2.plain3);
      return;
    case TypeDataKind.Union: {
      const a = heldHeld.it.value;
      fnsVisit_AtomAtomKeyWriter<TypeId, V>(a, visitor, typeIdVisit, ofV.plain9);
      return;
    }
    case TypeDataKind.Intersection: {
      const a = heldHeld.it.value;
      fnsVisit_AtomAtomKeyWriter<TypeId, V>(a, visitor, typeIdVisit, ofV.plain9);
      return;
    }
    case TypeDataKind.Ref: {
      const { target, args } = heldHeld.it;
      target.visit_2(visitor, plainV);
      visit(args, visitor);
      return;
    }
    case TypeDataKind.Tuple: {
      const elems = heldHeld.it.elems;
      const flags = heldHeld.it.flags;
      const readonly = heldHeld.it.readonly;
      visit(elems, visitor);
      visit2(flags, visitor);
      boolVisit_KeyWriter(readonly, visitor, ofV.plain2);
      return;
    }
    case TypeDataKind.Anon: {
      const { origin, mapper } = heldHeld.it;
      originVisit2(origin, visitor, ofV3, plainV4, plainV);
      mapperIdVisit(mapper, visitor);
      return;
    }
    case TypeDataKind.Fns: {
      const { decls, mapper } = heldHeld.it;
      visit4(decls, visitor);
      mapperIdVisit(mapper, visitor);
      return;
    }
    case TypeDataKind.Synth: {
      const a = heldHeld.it.value;
      a.visit_2(
        visitor,
        ofV2,
        visit3,
        visit5,
        visit6,
        visit7,
        visit8,
        (self, visitor) => fnAndFnAndFnVisit_FileIdU32ExprIdKeyWriter(self, visitor, ofV2.plain3, plainV4),
        (sym, visitor) => sym.visit_2(visitor, plainV),
        (instantiationExpression, visitor) =>
          instantiationExpressionVisit2(instantiationExpression, visitor, ofV2.plain8, plainV4, ofV3.plain3),
      );
      return;
    }
    case TypeDataKind.ReverseMapped: {
      const { source, mapped, of } = heldHeld.it;
      typeIdVisit(source, visitor);
      typeIdVisit(mapped, visitor);
      typeIdVisit(of, visitor);
      return;
    }
    case TypeDataKind.Cond: {
      const { file, node, mapper, distributedOver, forConstraint } = heldHeld.it;
      fileIdVisit(file, visitor);
      typeNodeIdVisit(node, visitor, ofV3.plain3);
      mapperIdVisit(mapper, visitor);
      mapperIdVisit(distributedOver, visitor);
      mapperIdVisit(forConstraint, visitor);
      return;
    }
    case TypeDataKind.IndexedAccess: {
      const { obj, index, undefined_ } = heldHeld.it;
      typeIdVisit(obj, visitor);
      typeIdVisit(index, visitor);
      boolVisit_KeyWriter(undefined_, visitor, ofV.plain2);
      return;
    }
    case TypeDataKind.Keyof:
      typeIdVisit(heldHeld.it.value, visitor);
      return;
    case TypeDataKind.Substitution: {
      const { base, constraint } = heldHeld.it;
      typeIdVisit(base, visitor);
      typeIdVisit(constraint, visitor);
      return;
    }
    case TypeDataKind.Template: {
      const texts = heldHeld.it.texts;
      const types = heldHeld.it.types;
      fnsVisit_AtomAtomKeyWriter<SemaAtom, V>(texts, visitor, atomVisit, ofV.plain9);
      fnsVisit_AtomAtomKeyWriter<TypeId, V>(types, visitor, typeIdVisit, ofV.plain9);
      return;
    }
    case TypeDataKind.StringMapping: {
      const { what: kind, ty } = heldHeld.it;
      stringMappingKindVisit(kind, visitor, ofV.plain6);
      typeIdVisit(ty, visitor);
      return;
    }
  }
}

function heldVisit3<
  V extends {
    atom(atom: SemaAtom): void;
    ty(id: TypeId): void;
    mapper(id: MapperId): void;
    sig(id: SigId): void;
    components(id: ComponentsId): void;
  } & Visitor,
>(
  heldHeld: Pinned<Held>,
  visitor: V,
  visit: (typesTypeArguments: TypeArguments, visitor: V) => void,
  visit2: (self: Lasting<Wide[]>, visitor: V) => void,
  visit3: (self: [TypeId, TypeId] | null, visitor: V) => void,
): void {
  switch (heldHeld.it.kind) {
    case TypeDataKind.Intrinsic:
      return;
    case TypeDataKind.UnresolvedName: {
      const name = heldHeld.it.name;
      const args = heldHeld.it.args;
      atomVisit(name, visitor);
      fnsVisit_AtomAtomMentionsOwn(args, visitor, typeIdVisit);
      return;
    }
    case TypeDataKind.StringLit:
      atomVisit(heldHeld.it.value, visitor);
      return;
    case TypeDataKind.NumberLit:
      return;
    case TypeDataKind.BigIntLit:
      atomVisit(heldHeld.it.text, visitor);
      return;
    case TypeDataKind.BoolLit:
      return;
    case TypeDataKind.EnumLit:
      enumValueVisit2(heldHeld.it.value, visitor);
      return;
    case TypeDataKind.Enum:
      return;
    case TypeDataKind.EvolvingArray:
      typeIdVisit(heldHeld.it.value, visitor);
      return;
    case TypeDataKind.UniqueSymbol:
      atomVisit(heldHeld.it.name, visitor);
      return;
    case TypeDataKind.TypeParam:
      mapperIdVisit(heldHeld.it.third, visitor);
      return;
    case TypeDataKind.ThisParam:
      return;
    case TypeDataKind.Marker:
      markerVisit(heldHeld.it.value, visitor);
      return;
    case TypeDataKind.Union: {
      const a = heldHeld.it.value;
      fnsVisit_AtomAtomMentionsOwn(a, visitor, typeIdVisit);
      return;
    }
    case TypeDataKind.Intersection: {
      const a = heldHeld.it.value;
      fnsVisit_AtomAtomMentionsOwn(a, visitor, typeIdVisit);
      return;
    }
    case TypeDataKind.Ref:
      visit(heldHeld.it.args, visitor);
      return;
    case TypeDataKind.Tuple: {
      const elems = heldHeld.it.elems;
      const flags = heldHeld.it.flags;
      visit(elems, visitor);
      visit2(flags, visitor);
      return;
    }
    case TypeDataKind.Anon:
      mapperIdVisit(heldHeld.it.mapper, visitor);
      return;
    case TypeDataKind.Fns:
      mapperIdVisit(heldHeld.it.mapper, visitor);
      return;
    case TypeDataKind.Synth:
      heldHeld.it.value.visit_3(visitor, visit3);
      return;
    case TypeDataKind.ReverseMapped: {
      const { source, mapped, of } = heldHeld.it;
      typeIdVisit(source, visitor);
      typeIdVisit(mapped, visitor);
      typeIdVisit(of, visitor);
      return;
    }
    case TypeDataKind.Cond: {
      const { mapper, distributedOver, forConstraint } = heldHeld.it;
      mapperIdVisit(mapper, visitor);
      mapperIdVisit(distributedOver, visitor);
      mapperIdVisit(forConstraint, visitor);
      return;
    }
    case TypeDataKind.IndexedAccess: {
      const { obj, index } = heldHeld.it;
      typeIdVisit(obj, visitor);
      typeIdVisit(index, visitor);
      return;
    }
    case TypeDataKind.Keyof:
      typeIdVisit(heldHeld.it.value, visitor);
      return;
    case TypeDataKind.Substitution: {
      const { base, constraint } = heldHeld.it;
      typeIdVisit(base, visitor);
      typeIdVisit(constraint, visitor);
      return;
    }
    case TypeDataKind.Template: {
      const texts = heldHeld.it.texts;
      const types = heldHeld.it.types;
      fnsVisit_AtomAtomMentionsOwn(texts, visitor, atomVisit);
      fnsVisit_AtomAtomMentionsOwn(types, visitor, typeIdVisit);
      return;
    }
    case TypeDataKind.StringMapping:
      typeIdVisit(heldHeld.it.ty, visitor);
      return;
  }
}

export function indexComponentVisit<V extends VisitorFile>(self: IndexComponent, visitor: V): void {
  if (self.kind === IndexComponentKind.Property) {
    fileIdVisit(self.first, visitor);
    return;
  }
  fileIdVisit(self.first, visitor);
}

function indexComponentVisit2<V extends VisitorFile>(
  self: IndexComponent,
  visitor: V,
  plainV: (keyWriter: V, value: int) => void,
  plainV2: (keyWriter: V, value: PropId) => void,
  plainV3: (keyWriter: V, value: MemberId) => void,
): void {
  plainV(visitor, self.kind);
  if (self.kind === IndexComponentKind.Property) {
    const { first: a, second: b } = self;
    fileIdVisit(a, visitor);
    propIdVisit(b, visitor, plainV2);
    return;
  }
  const { first: a, second: b } = self;
  fileIdVisit(a, visitor);
  memberIdVisit(b, visitor, plainV3);
}

function instantiationExpressionVisit<V extends VisitorFile>(self: InstantiationExpression, visitor: V): void {
  if (self.kind === InstantiationExpressionKind.Expr) {
    fileIdVisit(self.first, visitor);
    return;
  }
  fileIdVisit(self.first, visitor);
}

function instantiationExpressionVisit2<V extends VisitorFile>(
  self: InstantiationExpression,
  visitor: V,
  plainV: (keyWriter: V, value: int) => void,
  plainV2: (keyWriter: V, value: ExprId) => void,
  plainV3: (keyWriter: V, value: TypeNodeId) => void,
): void {
  plainV(visitor, self.kind);
  if (self.kind === InstantiationExpressionKind.Expr) {
    const { first: a, second: b } = self;
    fileIdVisit(a, visitor);
    exprIdVisit(b, visitor, plainV2);
    return;
  }
  const { first: a, second: b } = self;
  fileIdVisit(a, visitor);
  typeNodeIdVisit(b, visitor, plainV3);
}

function markerVisit<V extends { ty(id: TypeId): void }>(self: Marker, visitor: V): void {
  switch (self.kind) {
    case MarkerKind.Super:
    case MarkerKind.Sub:
    case MarkerKind.Other:
    case MarkerKind.SuperForCheck:
    case MarkerKind.SubForCheck:
      return;
    case MarkerKind.Restrictive:
      typeIdVisit(self.value, visitor);
      return;
    case MarkerKind.TupleElement:
    case MarkerKind.TupleThis:
      return;
  }
}

function markerVisit2<V extends { ty(id: TypeId): void }>(
  self: Marker,
  visitor: V,
  plainV: (keyWriter: V, value: int) => void,
  plainV2: (keyWriter: V, value: u32) => void,
): void {
  plainV(visitor, self.kind);
  switch (self.kind) {
    case MarkerKind.Super:
    case MarkerKind.Sub:
    case MarkerKind.Other:
    case MarkerKind.SuperForCheck:
    case MarkerKind.SubForCheck:
      return;
    case MarkerKind.Restrictive:
      typeIdVisit(self.value, visitor);
      return;
    case MarkerKind.TupleElement:
      u32Visit_KeyWriter(self.value, visitor, plainV2);
      return;
    case MarkerKind.TupleThis:
      return;
  }
}

function propSourceVisit<V extends { ty(id: TypeId): void; file(file: FileId): void; mapper(id: MapperId): void } & VisitorFile & Visitor>(
  propSource: PropSource,
  visitor: V,
): void {
  switch (propSource.kind) {
    case PropSourceKind.Type:
      typeIdVisit(propSource.value, visitor);
      return;
    case PropSourceKind.Literal:
      fileIdVisit(propSource.first, visitor);
      return;
    case PropSourceKind.Symbol:
      propSource.value.visit(visitor);
      return;
    case PropSourceKind.Intersected: {
      const a = propSource.first;
      const b = propSource.second;
      typeIdVisit(a, visitor);
      fnsVisit_AtomAtomMentionsOwn(b, visitor, ownVisit);
      return;
    }
    case PropSourceKind.Mapped: {
      const { first: a, third: c } = propSource;
      typeIdVisit(a, visitor);
      optionVisit(c, visitor, (self, visitor) => fnsVisit_AtomAtomMentionsOwn(self, visitor, ownVisit));
      return;
    }
    case PropSourceKind.Copy: {
      const a = propSource.first;
      const b = propSource.second;
      typeIdVisit(a, visitor);
      fnsVisit_AtomAtomMentionsOwn(b, visitor, ownVisit);
      return;
    }
    case PropSourceKind.ReverseMapped: {
      const a = propSource.first;
      const b = propSource.second;
      typeIdVisit(a, visitor);
      fnsVisit_AtomAtomMentionsOwn(b, visitor, ownVisit);
      return;
    }
  }
}

function propSourceVisit2<
  V extends { ty(id: TypeId): void } & VisitorFile,
  OfV extends {
    plain(keyWriter: V, value2: int): void;
    plain3(keyWriter: V, value2: PropId): void;
    plain2(keyWriter: V, value2: boolean): void;
  },
>(
  propSource: PropSource,
  visitor: V,
  ofV: OfV,
  visit: (self: Lasting<Pinned<Prop>[]>, visitor: V) => void,
  plainV: (keyWriter: V, value: SymbolId) => void,
): void {
  ofV.plain(visitor, propSource.kind);
  switch (propSource.kind) {
    case PropSourceKind.Type:
      typeIdVisit(propSource.value, visitor);
      return;
    case PropSourceKind.Literal: {
      const { first: a, second: b } = propSource;
      fileIdVisit(a, visitor);
      propIdVisit(b, visitor, ofV.plain3);
      return;
    }
    case PropSourceKind.Symbol:
      propSource.value.visit_2(visitor, plainV);
      return;
    case PropSourceKind.Intersected: {
      const a = propSource.first;
      const b = propSource.second;
      typeIdVisit(a, visitor);
      visit(b, visitor);
      return;
    }
    case PropSourceKind.Mapped: {
      const { first: a, second: b, third: c } = propSource;
      typeIdVisit(a, visitor);
      boolVisit_KeyWriter(b, visitor, ofV.plain2);
      optionVisit4(c, visitor, visit, ofV.plain2);
      return;
    }
    case PropSourceKind.Copy: {
      const a = propSource.first;
      const b = propSource.second;
      const c = propSource.third;
      typeIdVisit(a, visitor);
      visit(b, visitor);
      boolVisit_KeyWriter(c, visitor, ofV.plain2);
      return;
    }
    case PropSourceKind.ReverseMapped: {
      const a = propSource.first;
      const b = propSource.second;
      typeIdVisit(a, visitor);
      visit(b, visitor);
      return;
    }
  }
}

function propSourceVisit3<V extends { ty(id: TypeId): void; atom(atom: SemaAtom): void; mapper(id: MapperId): void } & Visitor>(
  propSource: PropSource,
  visitor: V,
): void {
  switch (propSource.kind) {
    case PropSourceKind.Type:
      typeIdVisit(propSource.value, visitor);
      return;
    case PropSourceKind.Literal:
    case PropSourceKind.Symbol:
      return;
    case PropSourceKind.Intersected: {
      const a = propSource.first;
      const b = propSource.second;
      typeIdVisit(a, visitor);
      fnsVisit_AtomAtomMentionsOwn(b, visitor, ownVisit_3);
      return;
    }
    case PropSourceKind.Mapped: {
      const { first: a, third: c } = propSource;
      typeIdVisit(a, visitor);
      optionVisit(c, visitor, (self, visitor) => fnsVisit_AtomAtomMentionsOwn(self, visitor, ownVisit_3));
      return;
    }
    case PropSourceKind.Copy: {
      const a = propSource.first;
      const b = propSource.second;
      typeIdVisit(a, visitor);
      fnsVisit_AtomAtomMentionsOwn(b, visitor, ownVisit_3);
      return;
    }
    case PropSourceKind.ReverseMapped: {
      const a = propSource.first;
      const b = propSource.second;
      typeIdVisit(a, visitor);
      fnsVisit_AtomAtomMentionsOwn(b, visitor, ownVisit_3);
      return;
    }
  }
}

export function sigDataVisit<
  V extends { mapper(id: MapperId): void; file(file: FileId): void; ty(id: TypeId): void; sig(id: SigId): void } & VisitorFile & Visitor,
>(
  sigData: SigData,
  visitor: V,
  visit: (self: SigId | null, visitor: V) => void,
  visit2: (self: TypeId | null, visitor: V) => void,
  visit3: (sigParam: SigParam, visitor: V) => void,
): void {
  switch (sigData.kind) {
    case SigDataKind.Decl: {
      const { file, mapper } = sigData;
      fileIdVisit(file, visitor);
      mapperIdVisit(mapper, visitor);
      return;
    }
    case SigDataKind.DefaultConstruct: {
      const { class_, base, mapper } = sigData;
      class_.visit(visitor);
      visit(base, visitor);
      mapperIdVisit(mapper, visitor);
      return;
    }
    case SigDataKind.Construct: {
      const { class_, file, mapper } = sigData;
      class_.visit(visitor);
      fileIdVisit(file, visitor);
      mapperIdVisit(mapper, visitor);
      return;
    }
    case SigDataKind.Synth: {
      const typeParams = sigData.value.typeParams;
      const params = sigData.value.params;
      const { ret, this_ } = sigData.value;
      const of = sigData.value.of;
      fnsVisit_ElemFlagsCheckMentioned<TypeId, V>(typeParams, visitor, typeIdVisit);
      fnsVisit_AtomAtomMentionsOwn(params, visitor, visit3);
      typeIdVisit(ret, visitor);
      visit2(this_, visitor);
      fnsVisit_ElemFlagsCheckMentioned<SigId, V>(of, visitor, sigIdVisit);
      return;
    }
    case SigDataKind.WithReturn: {
      const { sig, ret } = sigData;
      sigIdVisit(sig, visitor);
      typeIdVisit(ret, visitor);
      return;
    }
  }
}

function sigDataVisit2<
  V extends { mapper(id: MapperId): void; sig(id: SigId): void; ty(id: TypeId): void } & VisitorFile,
  OfV extends {
    plain(keyWriter: V, value2: int): void;
    plain3(keyWriter: V, value2: FnId): void;
    plain2(keyWriter: V, value2: boolean): void;
    plain9(keyWriter: V, value2: usize): void;
  },
>(
  sigData: SigData,
  visitor: V,
  ofV: OfV,
  visit: (self: Lasting<SigParam[]>, visitor: V) => void,
  visit2: (self: Lasting<SigId[]>, visitor: V) => void,
  plainV: (keyWriter: V, value: SymbolId) => void,
): void {
  ofV.plain(visitor, sigData.kind);
  switch (sigData.kind) {
    case SigDataKind.Decl: {
      const { file, func, mapper } = sigData;
      fileIdVisit(file, visitor);
      fnIdVisit(func, visitor, ofV.plain3);
      mapperIdVisit(mapper, visitor);
      return;
    }
    case SigDataKind.DefaultConstruct: {
      const { class_, base, mapper } = sigData;
      class_.visit_2(visitor, plainV);
      optionVisit4<SigId, V>(base, visitor, sigIdVisit, ofV.plain2);
      mapperIdVisit(mapper, visitor);
      return;
    }
    case SigDataKind.Construct: {
      const { class_, file, func, mapper } = sigData;
      class_.visit_2(visitor, plainV);
      fileIdVisit(file, visitor);
      fnIdVisit(func, visitor, ofV.plain3);
      mapperIdVisit(mapper, visitor);
      return;
    }
    case SigDataKind.Synth: {
      const typeParams = sigData.value.typeParams;
      const params = sigData.value.params;
      const { ret, this_ } = sigData.value;
      const of = sigData.value.of;
      const isUnion = sigData.value.isUnion;
      fnsVisit_AtomAtomKeyWriter<TypeId, V>(typeParams, visitor, typeIdVisit, ofV.plain9);
      visit(params, visitor);
      typeIdVisit(ret, visitor);
      optionVisit3<TypeId, V>(this_, visitor, typeIdVisit, ofV.plain2);
      visit2(of, visitor);
      boolVisit_KeyWriter(isUnion, visitor, ofV.plain2);
      return;
    }
    case SigDataKind.WithReturn: {
      const { sig, ret } = sigData;
      sigIdVisit(sig, visitor);
      typeIdVisit(ret, visitor);
      return;
    }
  }
}

function sigDataVisit3<V extends { mapper(id: MapperId): void; sig(id: SigId): void; ty(id: TypeId): void } & Visitor>(
  sigData: SigData,
  visitor: V,
  visit: (self: Lasting<SigParam[]>, visitor: V) => void,
): void {
  switch (sigData.kind) {
    case SigDataKind.Decl:
      mapperIdVisit(sigData.mapper, visitor);
      return;
    case SigDataKind.DefaultConstruct: {
      const { base, mapper } = sigData;
      optionVisit<SigId, V>(base, visitor, sigIdVisit);
      mapperIdVisit(mapper, visitor);
      return;
    }
    case SigDataKind.Construct:
      mapperIdVisit(sigData.mapper, visitor);
      return;
    case SigDataKind.Synth: {
      const typeParams = sigData.value.typeParams;
      const params = sigData.value.params;
      const { ret, this_ } = sigData.value;
      const of = sigData.value.of;
      fnsVisit_AtomAtomMentionsOwn(typeParams, visitor, typeIdVisit);
      visit(params, visitor);
      typeIdVisit(ret, visitor);
      optionVisit<TypeId, V>(this_, visitor, typeIdVisit);
      fnsVisit_AtomAtomMentionsOwn(of, visitor, sigIdVisit);
      return;
    }
    case SigDataKind.WithReturn: {
      const { sig, ret } = sigData;
      sigIdVisit(sig, visitor);
      typeIdVisit(ret, visitor);
      return;
    }
  }
}

function enumValueVisit<V extends { atom(atom: SemaAtom): void }>(
  self: EnumValue,
  visitor: V,
  plainV: (keyWriter: V, value: int) => void,
  plainV2: (keyWriter: V, value: u64) => void,
): void {
  plainV(visitor, self.kind);
  if (self.kind === EnumValueKind.String) {
    atomVisit(self.value, visitor);
    return;
  }
  u64Visit_KeyWriter(self.value, visitor, plainV2);
}

function enumValueVisit2<V extends { atom(atom: SemaAtom): void }>(self: EnumValue, visitor: V): void {
  "use inline";
  if (self.kind === EnumValueKind.String) {
    atomVisit(self.value, visitor);
    return;
  }
}

function originVisit<V extends { file(file: FileId): void } & VisitorFile>(self: Origin, visitor: V): void {
  switch (self.kind) {
    case OriginKind.TypeLiteral:
      fileIdVisit(self.first, visitor);
      return;
    case OriginKind.Mapped:
      fileIdVisit(self.first, visitor);
      return;
    case OriginKind.ObjectLiteral:
      fileIdVisit(self.first, visitor);
      return;
    case OriginKind.WidenedLiteral:
      fileIdVisit(self.first, visitor);
      return;
    case OriginKind.ClassStatic:
      self.value.visit(visitor);
      return;
    case OriginKind.Function:
      self.value.visit(visitor);
      return;
    case OriginKind.EnumObject:
      self.value.visit(visitor);
      return;
    case OriginKind.Module:
      self.value.visit(visitor);
      return;
    case OriginKind.Namespace: {
      const { module, originatingImport } = self;
      module.visit(visitor);
      originatingImport.visit(visitor);
      return;
    }
    case OriginKind.GlobalThis:
      return;
  }
}

function originVisit2<
  V extends { plain_2(value2: ObjectLiteralCheck): void } & VisitorFile,
  OfV extends {
    plain(keyWriter: V, value2: int): void;
    plain3(keyWriter: V, value2: TypeNodeId): void;
    plain2(keyWriter: V, value2: boolean): void;
    plain7(keyWriter: V, value2: ObjectFlags): void;
  },
>(
  self: Origin,
  visitor: V,
  ofV: OfV,
  plainV: (keyWriter: V, value: ExprId) => void,
  plainV2: (keyWriter: V, value: SymbolId) => void,
): void {
  ofV.plain(visitor, self.kind);
  switch (self.kind) {
    case OriginKind.TypeLiteral: {
      const { first: a, second: b } = self;
      fileIdVisit(a, visitor);
      typeNodeIdVisit(b, visitor, ofV.plain3);
      return;
    }
    case OriginKind.Mapped: {
      const { first: a, second: b } = self;
      fileIdVisit(a, visitor);
      typeNodeIdVisit(b, visitor, ofV.plain3);
      return;
    }
    case OriginKind.ObjectLiteral: {
      const { first: a, second: b, third: c, part3: d, part4: e, part5: f, part6: g } = self;
      fileIdVisit(a, visitor);
      exprIdVisit(b, visitor, plainV);
      boolVisit_KeyWriter(c, visitor, ofV.plain2);
      boolVisit_KeyWriter(d, visitor, ofV.plain2);
      objectLiteralCheckVisit(e, visitor);
      objectFlagsVisit(f, visitor, ofV.plain7);
      boolVisit_KeyWriter(g, visitor, ofV.plain2);
      return;
    }
    case OriginKind.WidenedLiteral: {
      const { first: a, second: b, third: c, part3: d, part4: e, part5: f } = self;
      fileIdVisit(a, visitor);
      exprIdVisit(b, visitor, plainV);
      boolVisit_KeyWriter(c, visitor, ofV.plain2);
      boolVisit_KeyWriter(d, visitor, ofV.plain2);
      objectLiteralCheckVisit(e, visitor);
      boolVisit_KeyWriter(f, visitor, ofV.plain2);
      return;
    }
    case OriginKind.ClassStatic:
      self.value.visit_2(visitor, plainV2);
      return;
    case OriginKind.Function:
      self.value.visit_2(visitor, plainV2);
      return;
    case OriginKind.EnumObject:
      self.value.visit_2(visitor, plainV2);
      return;
    case OriginKind.Module:
      self.value.visit_2(visitor, plainV2);
      return;
    case OriginKind.Namespace: {
      const { module, withDefault, isDefaultOnly, originatingImport } = self;
      module.visit_2(visitor, plainV2);
      boolVisit_KeyWriter(withDefault, visitor, ofV.plain2);
      boolVisit_KeyWriter(isDefaultOnly, visitor, ofV.plain2);
      originatingImport.visit_2(visitor, plainV2);
      return;
    }
    case OriginKind.GlobalThis:
      return;
  }
}

function typeArgumentsVisit<V>(
  typesTypeArguments: TypeArguments,
  visitor: V,
  visit: (deferredTypeArguments: DeferredTypeArguments, visitor: V) => void,
  visit2: (self: Lasting<TypeId[]>, visitor: V) => void,
): void {
  "use inline";
  if (typesTypeArguments.kind === TypeArgumentsKind.Given) {
    const a = typesTypeArguments.value;
    visit2(a, visitor);
    return;
  }
  visit(typesTypeArguments.value, visitor);
}

function typeArgumentsVisit_KeyWriter(self: TypeArguments, visitor: Pinned<KeyWriter>): void {
  visitor.plain<int>(self.kind, discriminantHeldHeldTypeDataHash);
  if (self.kind === TypeArgumentsKind.Given) {
    const a = self.value;
    fnsVisit_TypesTypeIdKeyWriter2(a, visitor);
    return;
  }
  self.value.visit_2(visitor, keyWriterPlain_TypeNodeId);
}

function typeArgumentsVisit_MentionsOwn(self: TypeArguments, visitor: Pinned<MentionsOwn>): void {
  if (self.kind === TypeArgumentsKind.Given) {
    const a = self.value;
    fnsVisit_TypesTypeIdMentionsOwn2(a, visitor);
    return;
  }
  self.value.visit_3(visitor);
}

function typeArgumentsVisit_Ranking(self: TypeArguments, visitor: Pinned<Ranking>): void {
  "use inline";
  visitor.plain<int>(self.kind, discriminantHeldTypeDataHash, discriminantHeldHeldTypeDataHash);
  if (self.kind === TypeArgumentsKind.Given) {
    const a = self.value;
    fnsVisit_TypesTypeIdRanking2(a, visitor);
    return;
  }
  self.value.visit_2(visitor, rankingPlain_TypeNodeId);
}

function unionOriginVisit<V extends { ty(id: TypeId): void }>(
  unionOrigin: UnionOrigin,
  visitor: V,
  visit: (self: Lasting<TypeId[]>, visitor: V) => void,
): void {
  switch (unionOrigin.kind) {
    case UnionOriginKind.None:
      return;
    case UnionOriginKind.Union: {
      const a = unionOrigin.value;
      visit(a, visitor);
      return;
    }
    case UnionOriginKind.Intersection: {
      const a = unionOrigin.value;
      visit(a, visitor);
      return;
    }
    case UnionOriginKind.Keyof:
      typeIdVisit(unionOrigin.value, visitor);
      return;
  }
}

function unionOriginVisit2<V extends { ty(id: TypeId): void }>(
  self: UnionOrigin,
  visitor: V,
  plainV: (keyWriter: V, value: int) => void,
  plainV2: (keyWriter: V, value: usize) => void,
): void {
  plainV(visitor, self.kind);
  switch (self.kind) {
    case UnionOriginKind.None:
      return;
    case UnionOriginKind.Union: {
      const a = self.value;
      fnsVisit_AtomAtomKeyWriter<TypeId, V>(a, visitor, typeIdVisit, plainV2);
      return;
    }
    case UnionOriginKind.Intersection: {
      const a = self.value;
      fnsVisit_AtomAtomKeyWriter<TypeId, V>(a, visitor, typeIdVisit, plainV2);
      return;
    }
    case UnionOriginKind.Keyof:
      typeIdVisit(self.value, visitor);
      return;
  }
}

function uniqueSymbolDeclarationVisit<V extends { file(file: FileId): void } & VisitorFile>(
  self: UniqueSymbolDeclaration,
  visitor: V,
): void {
  switch (self.kind) {
    case UniqueSymbolDeclarationKind.Variable:
      self.value.visit(visitor);
      return;
    case UniqueSymbolDeclarationKind.Member:
      fileIdVisit(self.first, visitor);
      return;
    case UniqueSymbolDeclarationKind.SymbolConstructor:
      return;
  }
}

function uniqueSymbolDeclarationVisit2<V extends VisitorFile>(
  self: UniqueSymbolDeclaration,
  visitor: V,
  plainV: (keyWriter: V, value: int) => void,
  plainV2: (keyWriter: V, value: MemberId) => void,
  plainV3: (keyWriter: V, value: SymbolId) => void,
): void {
  plainV(visitor, self.kind);
  switch (self.kind) {
    case UniqueSymbolDeclarationKind.Variable:
      self.value.visit_2(visitor, plainV3);
      return;
    case UniqueSymbolDeclarationKind.Member: {
      const { first: a, second: b } = self;
      fileIdVisit(a, visitor);
      memberIdVisit(b, visitor, plainV2);
      return;
    }
    case UniqueSymbolDeclarationKind.SymbolConstructor:
      return;
  }
}

function atomVisit<V extends { atom(atom: SemaAtom): void }>(self: SemaAtom, visitor: V): void {
  "use inline";
  visitor.atom(self);
}

function componentsIdVisit<V extends { components(id: ComponentsId): void }>(self: ComponentsId, visitor: V): void {
  "use inline";
  visitor.components(self);
}

export function mapperIdVisit<V extends { mapper(id: MapperId): void }>(self: MapperId, visitor: V): void {
  "use inline";
  visitor.mapper(self);
}

export function sigIdVisit<V extends { sig(id: SigId): void }>(self: SigId, visitor: V): void {
  "use inline";
  visitor.sig(self);
}

export function typeIdVisit<V extends { ty(id: TypeId): void }>(self: TypeId, visitor: V): void {
  "use inline";
  visitor.ty(self);
}

export function fileIdVisit<V extends VisitorFile>(self: FileId, visitor: V): void {
  visitorFile(visitor, self);
}

export function optionVisit2<T_, V>(self: T_ | null, visitor: V, visit: (provenance: T_, visitor: V) => void): void {
  if (self !== null) visit(self, visitor);
}

function optionVisit4<T_, V>(
  self: T_ | null,
  visitor: V,
  visit: (provenance: T_, visitor: V) => void,
  plain: (keyWriter: V, value: boolean) => void,
): void {
  "use inline";
  plain(visitor, self !== null);
  if (self !== null) visit(self, visitor);
}

function optionVisit<T_, V>(self: T_ | null, visitor: V, visit: (self: T_, visitor: V) => void): void {
  "use inline";
  if (self !== null) visit(self, visitor);
}

function optionVisit3<T_, V>(
  self: T_ | null,
  visitor: V,
  visit: (self: T_, visitor: V) => void,
  plain: (keyWriter: V, value: boolean) => void,
): void {
  plain(visitor, self !== null);
  if (self !== null) visit(self, visitor);
}

function fnsVisit_AtomAtomKeyWriter<T_, V>(
  self: Lasting<T_[]>,
  visitor: V,
  visit: (atomAtom: T_, visitor: V) => void,
  plain: (keyWriter: V, value: usize) => void,
): void {
  plain(visitor, self.length);
  for (const it of self) {
    if (isDone(visitor)) return;
    visit(it, visitor);
  }
}

export function fnsVisit_AtomAtomMentionsOwn<T_, V extends Visitor>(
  self: Lasting<T_[]>,
  visitor: V,
  visit: (atomAtom: T_, visitor: V) => void,
): void {
  "use inline";
  for (const it of self) {
    if (visitorIsDone(visitor)) return;
    visit(it, visitor);
  }
}

function fnsVisit_ElemFlagsCheckMentioned<T_, V extends Visitor>(
  self: Lasting<T_[]>,
  visitor: V,
  visit: (elemFlags: T_, visitor: V) => void,
): void {
  for (const it of self) {
    if (visitorIsDone(visitor)) return;
    visit(it, visitor);
  }
}

function fnsVisit_ElemFlagsRanking<T_>(
  self: Lasting<T_[]>,
  visitor: Pinned<Ranking>,
  visit: (elemFlags: T_, visitor: Pinned<Ranking>) => void,
): void {
  "use inline";
  visitor.plain<usize>(self.length, usizeHash, usizeHash2);
  for (const it of self) {
    if (isDone(visitor)) return;
    visit(it, visitor);
  }
}

function visit_IndexComponentTypesMentionedFalse(self: Lasting<IndexComponent[]>, visitor: Pinned<Mentioned>): void {
  "use inline";
  for (const it of self) if (isDone(visitor)) return;
}

function babyVecVisit<T_, V>(babyVec: Pinned<Vec<T_>>, visitor: V, visit: (self: Lasting<T_[]>, visitor: V) => void): void {
  "use inline";
  visit(babyVec.all(), visitor);
}

function vecVisit(self: Pinned<Vec<[TypeId, TypeId]>>, visitor: Pinned<KeyWriter>): void {
  "use inline";
  fnsVisit_AtomAtomKeyWriter<[TypeId, TypeId], Pinned<KeyWriter>>(
    self.all(),
    visitor,
    fnAndFnVisit_TypesTypeIdTypesTypeIdKeyWriter2,
    keyWriterPlain_Usize,
  );
}

/** Visits the entries in arbitrary order, so don't use it for a content hash. */
function hashMapVisit(self: Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>, visitor: Pinned<IsBound>): void {
  const iterator = pinned(self.iter<u32, u32>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [key, typesTypeId] = next;
    typeIdVisit(key, visitor);
    typeIdVisit(typesTypeId, visitor);
  }
}

function fnAndFnAndFnVisit_FileIdU32ExprIdCheckMentioned<V extends VisitorFile>(self: [FileId, u32, ExprId], visitor: V): void {
  fileIdVisit(self[0], visitor);
}

function fnAndFnAndFnVisit_FileIdU32ExprIdKeyWriter<V extends VisitorFile>(
  self: [FileId, u32, ExprId],
  visitor: V,
  plainV: (keyWriter: V, value: u32) => void,
  plainV2: (keyWriter: V, value: ExprId) => void,
): void {
  "use inline";
  fileIdVisit(self[0], visitor);
  u32Visit_KeyWriter(self[1], visitor, plainV);
  exprIdVisit(self[2], visitor, plainV2);
}

function fnAndFnVisit_AtomAtomHashMapHashMapTypesTypeIdTypesTypeId2nj25p<A, B_, V>(
  self: [A, B_],
  visitor: V,
  visit: (hashMapHashMap: B_, visitor: V) => void,
): void {
  visit(self[1], visitor);
}

function fnAndFnVisit_FileIdFnIdCheckMentioned<A, B_, V>(self: [A, B_], visitor: V, visit: (fileId: A, visitor: V) => void): void {
  visit(self[0], visitor);
}

export function fnAndFnVisit_FileIdFnIdKeyWriter<A, B_, V>(
  self: [A, B_],
  visitor: V,
  visitA: (fileId: A, visitor: V) => void,
  visitB_: (fnId: B_, visitor: V) => void,
): void {
  "use inline";
  visitA(self[0], visitor);
  visitB_(self[1], visitor);
}

function visit5<V>(
  self: Pinned<CreatedType>,
  visitor: V,
  visit: (heldHeld: Pinned<Held>, visitor: V) => void,
  visit2: (self: Pinned<Provenance> | null, visitor: V) => void,
): void {
  "use inline";
  visit(self.first, visitor);
  visit2(self.second, visitor);
}

function fnAndFnVisit_MapperIdMapperIdIsBound<A, B_, V>(
  self: [A, B_],
  visitor: V,
  visitA: (mapperId: A, visitor: V) => void,
  visitB_: (mapperId: B_, visitor: V) => void,
): void {
  visitA(self[0], visitor);
  visitB_(self[1], visitor);
}

function visit6<B_>(self: [TypeId, B_], visitor: Pinned<IsBound>): void {
  typeIdVisit(self[0], visitor);
}

function elemFlagsVisit_CheckMentioned(self: Wide, visitor: Pinned<Check_Mentioned>): void {
  "use inline";
  const label = elemFlagsLabeledDeclaration(self);
  if (atomIsSome(label.name)) visitor.file(label.file);
}

function elemFlagsVisit<V extends { file(file: FileId): void }>(self: Wide, visitor: V): void {
  const label = elemFlagsLabeledDeclaration(self);
  if (atomIsSome(label.name)) visitor.file(label.file);
}

function elemFlagsVisit2<V extends { atom(atom: SemaAtom): void } & VisitorFile>(
  self: Wide,
  visitor: V,
  plainV: (keyWriter: V, value: Wide) => void,
  plainV2: (keyWriter: V, value: u32) => void,
): void {
  const label = elemFlagsLabeledDeclaration(self);
  plainV(visitor, elemFlagsWithLabel(self, LABELED_DECLARATION_NONE));
  visitor.atom(label.name);
  if (atomIsSome(label.name)) {
    visitorFile(visitor, label.file);
    plainV2(visitor, label.pos);
  }
}

function elemFlagsVisit_MentionsOwn(self: Wide, visitor: Pinned<MentionsOwn>): void {
  const label = elemFlagsLabeledDeclaration(self);
  visitor.atom(label.name);
  if (atomIsSome(label.name)) return;
}

function elemFlagsVisit_TypesMentionedFalse(self: Wide, visitor: Pinned<Mentioned>): void {
  "use inline";
  const label = elemFlagsLabeledDeclaration(self);
  visitor.atom(label.name);
  if (atomIsSome(label.name)) return;
}

function constructedByVisit<V>(constructedBy: [FileId, FnId] | null, visitor: V, visit: (self: [FileId, FnId], visitor: V) => void): void {
  "use inline";
  if (constructedBy !== null) visit(constructedBy, visitor);
}

function atomCloneIn(self: SemaAtom): SemaAtom {
  return self;
}

function constructedByCloneIn(self: [FileId, FnId] | null): [FileId, FnId] | null {
  return self;
}

function elemFlagsCloneIn(self: Wide): Wide {
  return self;
}

function instantiationExpressionCloneIn(self: InstantiationExpression): InstantiationExpression {
  return self;
}

function u32CloneIn(self: u32): u32 {
  return self;
}

function u64CloneIn(self: u64): u64 {
  return self;
}

function optionCloneIn<T_>(self: T_ | null, cloneIn: (self: T_) => T_): T_ | null {
  "use inline";
  return self !== null ? cloneIn(self) : null;
}

function fnAndFnCloneIn_FileIdFnId(self: [u32, u32]): [u32, u32] {
  return [self[0], self[1]];
}

function fnAndFnAndFnCloneIn_FileIdU32ExprId(self: [FileId, u32, ExprId]): [FileId, u32, ExprId] {
  "use inline";
  return [self[0], self[1], self[2]];
}

function fnsCloneIn_AtomAtom<T_>(self: Lasting<T_[]>, cloneIn: (atomAtom: T_) => T_): Lasting<T_[]> {
  "use inline";
  const count = self.length;
  const list = pinned(roomy<T_>(count));
  for (const item of self) list.push(cloneIn(item));
  return list.all();
}

function cloneIn_TypesProp(self: Lasting<Pinned<Prop>[]>): Lasting<Pinned<Prop>[]> {
  "use inline";
  const count = self.length;
  const list = pinned(roomy<Pinned<Prop>>(count));
  for (const item of self) list.push(item.cloneIn());
  return list.all();
}

function babyVecCloneIn<T_>(self: Pinned<Vec<T_>>, cloneIn: (indexInfo: T_) => T_): Vec<T_> {
  "use inline";
  const all = self.all();
  const vec = pinned(new Vec<T_>());
  vec.reserve(all.length);
  for (const item of all) vec.push(cloneIn(item));
  return vec.moved();
}

function babyVecCloneIn_TypesProp(self: Pinned<Vec<Pinned<Prop>>>): Vec<Pinned<Prop>> {
  const all = self.all();
  const vec = pinned(new Vec<Pinned<Prop>>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item.cloneIn());
  return vec.moved();
}

function heldCloneIn(self: Pinned<Held>): Held {
  switch (self.it.kind) {
    case TypeDataKind.Intrinsic:
      return new Held({ kind: TypeDataKind.Intrinsic, value: self.it.value });
    case TypeDataKind.UnresolvedName: {
      const name = self.it.name;
      const args = self.it.args;
      return new Held({
        kind: TypeDataKind.UnresolvedName,
        name: name,
        args: fnsCloneIn_TypesTypeId2(args),
      });
    }
    case TypeDataKind.StringLit: {
      const { value, fresh } = self.it;
      return new Held({ kind: TypeDataKind.StringLit, value: value, fresh: fresh });
    }
    case TypeDataKind.NumberLit: {
      const { bits, fresh } = self.it;
      return new Held({ kind: TypeDataKind.NumberLit, bits: u64CloneIn(bits), fresh: fresh });
    }
    case TypeDataKind.BigIntLit: {
      const { text, negative, fresh } = self.it;
      return new Held({
        kind: TypeDataKind.BigIntLit,
        text: text,
        negative: negative,
        fresh: fresh,
      });
    }
    case TypeDataKind.BoolLit: {
      const { value, fresh } = self.it;
      return new Held({ kind: TypeDataKind.BoolLit, value: value, fresh: fresh });
    }
    case TypeDataKind.EnumLit: {
      const { member, value, fresh } = self.it;
      return new Held({ kind: TypeDataKind.EnumLit, member: member.cloneIn(), value: value, fresh: fresh });
    }
    case TypeDataKind.Enum: {
      const { symbol, fresh } = self.it;
      return new Held({ kind: TypeDataKind.Enum, symbol: symbol.cloneIn(), fresh: fresh });
    }
    case TypeDataKind.EvolvingArray:
      return new Held({ kind: TypeDataKind.EvolvingArray, value: self.it.value });
    case TypeDataKind.UniqueSymbol: {
      const { symbol, name } = self.it;
      return new Held({ kind: TypeDataKind.UniqueSymbol, symbol: symbol, name: name });
    }
    case TypeDataKind.TypeParam: {
      const { first: a, second: b, third: c } = self.it;
      return new Held({ kind: TypeDataKind.TypeParam, first: a, second: b, third: c });
    }
    case TypeDataKind.ThisParam:
      return new Held({ kind: TypeDataKind.ThisParam, value: self.it.value.cloneIn() });
    case TypeDataKind.Marker:
      return new Held({ kind: TypeDataKind.Marker, value: self.it.value });
    case TypeDataKind.Union:
      return new Held({ kind: TypeDataKind.Union, value: self.it.value });
    case TypeDataKind.Intersection:
      return new Held({ kind: TypeDataKind.Intersection, value: self.it.value });
    case TypeDataKind.Ref: {
      const { target, args } = self.it;
      return new Held({ kind: TypeDataKind.Ref, target: target.cloneIn(), args: typeArgumentsCloneIn(args) });
    }
    case TypeDataKind.Tuple: {
      const elems = self.it.elems;
      const flags = self.it.flags;
      const readonly = self.it.readonly;
      return new Held({
        kind: TypeDataKind.Tuple,
        elems: typeArgumentsCloneIn(elems),
        flags: fnsCloneIn_ElemFlags2(flags),
        readonly: readonly,
      });
    }
    case TypeDataKind.Anon: {
      const { origin, mapper } = self.it;
      return new Held({ kind: TypeDataKind.Anon, origin: origin, mapper: mapper });
    }
    case TypeDataKind.Fns: {
      const { decls, mapper } = self.it;
      return new Held({ kind: TypeDataKind.Fns, decls: decls, mapper: mapper });
    }
    case TypeDataKind.Synth:
      return new Held({ kind: TypeDataKind.Synth, value: self.it.value.cloneIn() });
    case TypeDataKind.ReverseMapped: {
      const { source, mapped, of } = self.it;
      return new Held({
        kind: TypeDataKind.ReverseMapped,
        source: source,
        mapped: mapped,
        of: of,
      });
    }
    case TypeDataKind.Cond: {
      const { file, node, mapper, distributedOver, forConstraint } = self.it;
      return new Held({
        kind: TypeDataKind.Cond,
        file: file,
        node: node,
        mapper: mapper,
        distributedOver: distributedOver,
        forConstraint: forConstraint,
      });
    }
    case TypeDataKind.IndexedAccess: {
      const { obj, index, undefined_ } = self.it;
      return new Held({
        kind: TypeDataKind.IndexedAccess,
        obj: obj,
        index: index,
        undefined_: undefined_,
      });
    }
    case TypeDataKind.Keyof:
      return new Held({ kind: TypeDataKind.Keyof, value: self.it.value });
    case TypeDataKind.Substitution: {
      const { base, constraint } = self.it;
      return new Held({ kind: TypeDataKind.Substitution, base: base, constraint: constraint });
    }
    case TypeDataKind.Template: {
      const texts = self.it.texts;
      const types = self.it.types;
      return new Held({
        kind: TypeDataKind.Template,
        texts: fnsCloneIn_AtomAtom2(texts),
        types: fnsCloneIn_TypesTypeId2(types),
      });
    }
    case TypeDataKind.StringMapping: {
      const { what: kind, ty } = self.it;
      return new Held({ kind: TypeDataKind.StringMapping, what: kind, ty: ty });
    }
  }
}

export function propSourceCloneIn(self: PropSource): PropSource {
  switch (self.kind) {
    case PropSourceKind.Type:
      return { kind: PropSourceKind.Type, value: self.value };
    case PropSourceKind.Literal: {
      const { first: a, second: b } = self;
      return { kind: PropSourceKind.Literal, first: a, second: b };
    }
    case PropSourceKind.Symbol:
      return { kind: PropSourceKind.Symbol, value: self.value.cloneIn() };
    case PropSourceKind.Intersected: {
      const a = self.first;
      const b = self.second;
      return { kind: PropSourceKind.Intersected, first: a, second: cloneIn_TypesProp(b) };
    }
    case PropSourceKind.Mapped: {
      const { first: a, second: b, third: c } = self;
      return {
        kind: PropSourceKind.Mapped,
        first: a,
        second: b,
        third: optionCloneIn<Lasting<Pinned<Prop>[]>>(c, cloneIn_TypesProp),
      };
    }
    case PropSourceKind.Copy: {
      const a = self.first;
      const b = self.second;
      const c = self.third;
      return { kind: PropSourceKind.Copy, first: a, second: cloneIn_TypesProp(b), third: c };
    }
    case PropSourceKind.ReverseMapped: {
      const a = self.first;
      const b = self.second;
      return { kind: PropSourceKind.ReverseMapped, first: a, second: cloneIn_TypesProp(b) };
    }
  }
}

function typeArgumentsCloneIn(self: TypeArguments): TypeArguments {
  "use inline";
  if (self.kind === TypeArgumentsKind.Given) {
    return { kind: TypeArgumentsKind.Given, value: self.value };
  }
  return { kind: TypeArgumentsKind.Deferred, value: self.value.cloneIn() };
}

/** See `Follow.isOfVisitedFile`. */
export class IsOfVisitedFile implements Value {
  constructor(
    public own: Pinned<OwnStore>,
    public isOfVisitedFile: boolean,
  ) {}

  isDone(this: Pinned<IsOfVisitedFile>): boolean {
    return this.isOfVisitedFile;
  }

  id(this: Pinned<IsOfVisitedFile>, kind: Kind, id: u32): void {
    "use inline";
    if ((id & LOCAL) === 0 && !this.isOfVisitedFile) this.isOfVisitedFile = this.own.ofVisitedFiles[kind].has(id);
  }

  components(this: Pinned<IsOfVisitedFile>, id: ComponentsId): void {
    "use inline";
    this.id(Kind.Components, id);
  }

  mapper(this: Pinned<IsOfVisitedFile>, id: MapperId): void {
    "use inline";
    this.id(Kind.Mapper, id);
  }

  sig(this: Pinned<IsOfVisitedFile>, id: SigId): void {
    "use inline";
    this.id(Kind.Sig, id);
  }

  ty(this: Pinned<IsOfVisitedFile>, id: TypeId): void {
    "use inline";
    this.id(Kind.Type, id);
  }

  file(this: Pinned<IsOfVisitedFile>, file: FileId): void {
    this.isOfVisitedFile = this.isOfVisitedFile || bitsHas(this.own.visitedFiles, file);
  }
}

/** See `Follow.isBound`. */
export class IsBound implements Value {
  constructor(
    public own: Pinned<OwnStore>,
    public isBound: boolean,
  ) {}

  isDone(this: Pinned<IsBound>): boolean {
    return this.isBound;
  }

  components(this: Pinned<IsBound>, id: ComponentsId): void {
    "use inline";
    const more = componentsIdIsLocal(id) && this.own.components.isBound((id & ~LOCAL) >>> 0);
    this.isBound ||= more;
  }

  mapper(this: Pinned<IsBound>, id: MapperId): void {
    "use inline";
    const more = mapperIdIsLocal(id) && this.own.mappers.isBound((id & ~LOCAL) >>> 0);
    this.isBound ||= more;
  }

  sig(this: Pinned<IsBound>, id: SigId): void {
    "use inline";
    const more = sigIdIsLocal(id) && this.own.sigs.isBound((id & ~LOCAL) >>> 0);
    this.isBound ||= more;
  }

  ty(this: Pinned<IsBound>, id: TypeId): void {
    "use inline";
    const more = typeIdIsLocal(id) && this.own.types.isBound((id & ~LOCAL) >>> 0);
    this.isBound ||= more;
  }

  file(this: Pinned<IsBound>, file: FileId): void {
    "use inline";
    const more = bitsHas(this.own.unimportedFiles, file);
    this.isBound ||= more;
  }
}

/** See `Follow.mentionsOwn`. */
class MentionsOwn implements Value {
  constructor(public value: boolean) {}

  isDone(this: Pinned<MentionsOwn>): boolean {
    return this.value;
  }

  atom(this: Pinned<MentionsOwn>, atom: SemaAtom): void {
    this.value ||= atomIsOwn(atom);
  }

  components(this: Pinned<MentionsOwn>, id: ComponentsId): void {
    this.value ||= componentsIdIsLocal(id);
  }

  mapper(this: Pinned<MentionsOwn>, id: MapperId): void {
    this.value ||= mapperIdIsLocal(id);
  }

  sig(this: Pinned<MentionsOwn>, id: SigId): void {
    this.value ||= sigIdIsLocal(id);
  }

  ty(this: Pinned<MentionsOwn>, id: TypeId): void {
    this.value ||= typeIdIsLocal(id);
  }
}

/** A multiply-and-fold hash of a record's content, independent of the task that created it. */
export class ContentHash implements Value {
  constructor(public value: u64) {}

  copy(): ContentHash {
    return new ContentHash(this.value);
  }

  add(this: Pinned<ContentHash>, word: u64): void {
    this.value = fold(this.value ^ word, 0x9e3779b97f4a7c15n);
  }

  write(this: Pinned<ContentHash>, bytes: Bytes): void {
    const length = bytes.length;
    const count = Math.trunc(length / 8);
    const rest = cut(bytes, length - (length % 8));
    for (let i = 0; i < count; i++) {
      const word = bytes.subarray(i * 8, (i + 1) * 8);
      this.add(load64(word, 0));
    }
    const last = zeros(8);
    last.set(rest);
    this.add(load64(last, 0) ^ wrapU64(u64(bytes.length) << 56n));
  }

  writeU8(this: Pinned<ContentHash>, i: u8): void {
    this.add(u64(i));
  }

  writeU32(this: Pinned<ContentHash>, i: u32): void {
    this.add(u64(i));
  }

  writeU64(this: Pinned<ContentHash>, i: u64): void {
    this.add(i);
  }

  writeUsize(this: Pinned<ContentHash>, i: usize): void {
    this.add(u64(i));
  }
}

export function fold(a: u64, b: u64): u64 {
  "use inline";
  const product = new Wide(a, 0n).mul(new Wide(b, 0n));
  return product.low ^ product.high;
}

const CONTENT_HASH_START: Pinned<ContentHash> = new ContentHash(0x243f6a8885a308d3n);

/** Visits a type's key for a hash that doesn't depend on ids. A union is visited as a set. */
function visitTypeAsContent(created: Pinned<CreatedType>, content: Pinned<Ranking>): void {
  const data = created.first;
  const createdData = created.first;
  if (created.first.it.kind === TypeDataKind.Union) {
    const members = created.first.it.value;
    content.plain<int>(data.it.kind, discriminantHeldTypeDataHash, discriminantHeldHeldTypeDataHash);
    content.unordered<TypeId>(members, typeIdVisit);
  } else {
    heldVisit2(
      createdData,
      content,
      OfRanking4,
      OfRanking3,
      OfRanking7,
      typeArgumentsVisit_Ranking,
      fnsVisit_ElemFlagsRanking2,
      optionVisit_TypesTypeIdAndTypesTypeIdRanking2,
      fnsVisit_FileIdAndFnIdRanking2,
      fnsVisit_TypesPropRanking2,
      fnsVisit_SigIdRanking2,
      fnsVisit_IndexInfoRanking2,
      fnAndFnVisit_FileIdFnIdRanking2,
      rankingPlain_SymbolId,
      rankingPlain_MemberId,
      rankingPlain_DiscriminantMarker,
      rankingPlain_ExprId,
    );
  }
  content.plain<boolean>(created.second !== null, boolHash, boolHash2);
  const provenance = created.second;
  if (provenance !== null) {
    const { alias, origin, isEnum, storedUnder, isArrayLiteral, isArrayPattern, hasOtherInstantiation } = provenance;
    optionVisit3<[Sym, Lasting<TypeId[]>], Pinned<Ranking>>(
      alias,
      content,
      fnAndFnVisit_SymArenaBoxTypesTypeIdsRanking2,
      rankingPlain_Bool,
    );
    if (origin.kind === UnionOriginKind.Union) {
      const types = origin.value;
      content.plain<int>(origin.kind, discriminantHeldTypeDataHash, discriminantHeldHeldTypeDataHash);
      content.unordered<TypeId>(types, typeIdVisit);
    } else {
      unionOriginVisit2(origin, content, rankingPlain_DiscriminantUnionOrigin, rankingPlain_Usize);
    }
    boolVisit_KeyWriter(isEnum, content, rankingPlain_Bool);
    optionVisit4<InstantiationKey, Pinned<Ranking>>(storedUnder, content, instantiationKeyVisit_Ranking, rankingPlain_Bool);
    boolVisit_KeyWriter(isArrayLiteral, content, rankingPlain_Bool);
    boolVisit_KeyWriter(isArrayPattern, content, rankingPlain_Bool);
    boolVisit_KeyWriter(hasOtherInstantiation, content, rankingPlain_Bool);
  }
}

/** Visits a type's key for a hash that doesn't depend on ids. A union is visited as a set. */
function visitTypeAsContent_TypesMentionedFalse(created: Pinned<CreatedType>, content: Pinned<Mentioned>): void {
  const data = created.first;
  if (created.first.it.kind === TypeDataKind.Union) {
    const members = created.first.it.value;
    content.unordered<TypeId>(members, typeIdVisit);
  } else {
    heldVisit3(
      data,
      content,
      typesTypeArgumentsVisit_TypesMentionedFalse2,
      fnsVisit_ElemFlagsTypesMentionedFalse2,
      optionVisit_TypesTypeIdAndTypesTypeIdTypesMentionedFalse2,
    );
  }
  const provenance = created.second;
  if (provenance !== null) {
    const { alias, origin, storedUnder } = provenance;
    optionVisit<[Sym, Lasting<TypeId[]>], Pinned<Mentioned>>(alias, content, fnAndFnVisit_SymArenaBoxTypesTypeIdsTypesMentionedFalse2);
    if (origin.kind === UnionOriginKind.Union) {
      const types = origin.value;
      content.unordered<TypeId>(types, typeIdVisit);
    } else {
      unionOriginVisit(origin, content, fnsVisit_TypesTypeIdTypesMentionedFalse2);
    }
    optionVisit<InstantiationKey, Pinned<Mentioned>>(storedUnder, content, instantiationKeyVisit_TypesMentionedFalse);
  }
}

/** Collects the types a key mentions, directly or through a mapper, a signature or a component list. */
class Mentioned implements Value {
  constructor(
    readonly types: Types,
    readonly found: Inline<Pinned<Vec<TypeId>>>,
  ) {}

  unordered<T_>(this: Pinned<Mentioned>, items: Lasting<T_[]>, visit: (typesTypeId: T_, visitor: Pinned<Mentioned>) => void): void {
    "use inline";
    for (const item of items) visit(item, this);
  }

  atom(this: Pinned<Mentioned>, atom: SemaAtom): void {
    "use inline";
  }

  components(this: Pinned<Mentioned>, id: ComponentsId): void {
    visit_IndexComponentTypesMentionedFalse(this.types.components(id), this);
  }

  mapper(this: Pinned<Mentioned>, id: MapperId): void {
    "use inline";
    this.unordered(this.types.mapping(id), fnAndFnVisit_TypesTypeIdTypesTypeIdTypesMentionedFalse2);
  }

  sig(this: Pinned<Mentioned>, id: SigId): void {
    sigDataVisit3(this.types.sig(id), this, fnsVisit_SigParamTypesMentionedFalse2);
  }

  ty(this: Pinned<Mentioned>, id: TypeId): void {
    this.found.push(id);
  }
}

/** Computes a `Rank`. */
export class Ranking implements Value {
  constructor(
    readonly types: Types,
    /** Becomes `Rank.content`. */
    readonly content: Inline<Pinned<ContentHash>>,
    /** Greatest height of any type visited. */
    public height: u32,
    /** Running maximum for `Rank.lastSyntax`. */
    public lastSyntax: u64,
    /** The file from the last `file` call. The `plain` value after a file is the number of a node or symbol in it. */
    public file: FileId | null,
    /** The types visited that have no rank. If there are any, the other fields are meaningless. */
    readonly unranked: Inline<Pinned<Vec<TypeId>>>,
  ) {}

  static new(types: Types): Ranking {
    "use inline";
    return new Ranking(
      types,
      CONTENT_HASH_START.copy(),
      /* height */ 0,
      /* lastSyntax */ 0n,
      /* file */ null,
      /* unranked */ new Vec<u32>(64),
    );
  }

  unordered<T_>(this: Pinned<Ranking>, items: Lasting<T_[]>, visit: (typesTypeId: T_, visitor: Pinned<Ranking>) => void): void {
    let sum: u64 = 0n;
    for (const item of items) {
      const one = pinned(Ranking.new(this.types));
      visit(item, one);
      sum = wrapU64(sum + one.content.value);
      this.height = Math.max(this.height, one.height);
      this.lastSyntax = maxU64(this.lastSyntax, one.lastSyntax);
      if (one.unranked.length !== 0) this.unranked.add(one.unranked.all());
    }
    this.content.add(u64(items.length));
    this.content.add(sum);
  }

  atom(this: Pinned<Ranking>, atom: SemaAtom): void {
    "use inline";
    const text = hashOf(this.types.text(atom));
    this.content.add(text ^ u64(bitOf(atomIsNone(atom))));
  }

  components(this: Pinned<Ranking>, id: ComponentsId): void {
    fnsVisit_ElemFlagsRanking(this.types.components(id), this, indexComponentVisit_Ranking2);
  }

  /**
   * Pairs are stored in type parameter id order, which a rank must not depend on, so they're
   * hashed as a set.
   */
  mapper(this: Pinned<Ranking>, id: MapperId): void {
    "use inline";
    const pairs = this.types.mapping(id);
    this.unordered(pairs, fnAndFnVisit_TypesTypeIdTypesTypeIdRanking2);
  }

  sig(this: Pinned<Ranking>, id: SigId): void {
    sigDataVisit2(this.types.sig(id), this, OfRanking6, fnsVisit_SigParamRanking2, fnsVisit_SigIdRanking2, rankingPlain_SymbolId);
  }

  ty(this: Pinned<Ranking>, id: TypeId): void {
    "use inline";
    const rank = this.types.knownRank(id);
    if (rank === null) {
      this.unranked.push(id);
      return;
    }
    this.content.add(rank.content);
    this.height = Math.max(this.height, rank.height);
    this.lastSyntax = maxU64(this.lastSyntax, rank.lastSyntax);
  }

  fileFileId(this: Pinned<Ranking>, file: FileId): void {
    "use inline";
    this.content.add(u64(file));
    this.file = file;
  }

  plain<T_>(
    this: Pinned<Ranking>,
    value: T_,
    hashT_: (self: T_, other: Pinned<ContentHash>) => void,
    hashT_2: (self: T_, other: Pinned<FirstNumber>) => void,
  ): void {
    hashT_(value, this.content);
    const file = this.file;
    this.file = null;
    if (file !== null) {
      const number = pinned(new FirstNumber(null));
      hashT_2(value, number);
      // File numbers start at 1 here so that a real position is never 0.
      const syntaxPosition: u64 = wrapU64((u64(file) + 1n) << 32n) | number.finish();
      this.lastSyntax = maxU64(this.lastSyntax, syntaxPosition);
    }
  }

  plain_2(this: Pinned<Ranking>, value: ObjectLiteralCheck): void {
    "use inline";
    objectLiteralCheckHash_TypesContentHash(value, this.content);
    const file = this.file;
    this.file = null;
    if (file !== null) {
      const number = pinned(new FirstNumber(null));
      objectLiteralCheckHash(value, number);
      // File numbers start at 1 here so that a real position is never 0.
      const syntaxPosition: u64 = wrapU64((u64(file) + 1n) << 32n) | number.finish();
      this.lastSyntax = maxU64(this.lastSyntax, syntaxPosition);
    }
  }
}

/** A `Hasher` that captures the first number `Hash` writes. */
class FirstNumber implements Value {
  constructor(public value: u32 | null) {}

  write(this: Pinned<FirstNumber>, bytes: Bytes): void {
    "use inline";
    if (this.value === null) {
      const number = zeros(4);
      const len = Math.min(bytes.length, 4);
      number.set(cut(bytes, 0, len));
      this.value = load32(number, 0);
    }
  }

  finish(this: Pinned<FirstNumber>): u64 {
    return u64(this.value ?? 0);
  }
}

/** One item of a type's written-out key, for `Types.compareContents`. */
const enum KeyItemKind {
  Word,
  Type,
}
type KeyItem = { readonly kind: KeyItemKind.Word; readonly value: u64 } | { readonly kind: KeyItemKind.Type; readonly value: TypeId };

/** Writes out a key as a list of `KeyItem`. As in `Rank.content`, the words never contain an id. */
export class KeyWriter implements Value {
  constructor(
    readonly types: Types,
    readonly keyItems: Inline<Pinned<Vec<KeyItem>>>,
  ) {}

  atom(this: Pinned<KeyWriter>, atom: SemaAtom): void {
    "use inline";
    this.keyItems.push({ kind: KeyItemKind.Word, value: u64(bitOf(atomIsNone(atom))) });
    new WordWriter(this.keyItems).write(this.types.text(atom));
  }

  components(this: Pinned<KeyWriter>, id: ComponentsId): void {
    fnsVisit_AtomAtomKeyWriter<IndexComponent, Pinned<KeyWriter>>(
      this.types.components(id),
      this,
      indexComponentVisit_KeyWriter2,
      keyWriterPlain_Usize,
    );
  }

  /** Pairs are stored in type parameter id order, so they're re-sorted by `contentOrder`. */
  mapper(this: Pinned<KeyWriter>, id: MapperId): void {
    const types = this.types;
    const pairs = pinned(vecCopied(types.mapping(id)));
    sharedSortBy(pairs.all(), (typeId, typeId2) => types.contentOrder(typeId[0], typeId2[0]));
    vecVisit(pairs, this);
  }

  sig(this: Pinned<KeyWriter>, id: SigId): void {
    sigDataVisit2(this.types.sig(id), this, OfKeyWriter6, fnsVisit_SigParamKeyWriter2, fnsVisit_SigIdKeyWriter2, keyWriterPlain_SymbolId);
  }

  ty(this: Pinned<KeyWriter>, id: TypeId): void {
    this.keyItems.push({ kind: KeyItemKind.Type, value: id });
  }

  file(this: Pinned<KeyWriter>, file: FileId): void {
    this.keyItems.push({ kind: KeyItemKind.Word, value: u64(file) });
  }

  plain<T_>(this: Pinned<KeyWriter>, value: T_, hash: (self: T_, other: Pinned<WordWriter>) => void): void {
    "use inline";
    hash(value, pinned(new WordWriter(this.keyItems)));
  }

  plain_2(this: Pinned<KeyWriter>, value: ObjectLiteralCheck): void {
    objectLiteralCheckHash_TypesWordWriter(value, pinned(new WordWriter(this.keyItems)));
  }
}

/** A `Hasher` that records what `Hash` writes as words. */
class WordWriter implements Value {
  constructor(public value: Pinned<Vec<KeyItem>>) {}

  write(this: Pinned<WordWriter>, bytes: Bytes): void {
    this.value.push({ kind: KeyItemKind.Word, value: u64(bytes.length) });
    const count = Math.trunc((bytes.length + 8 - 1) / 8);
    for (let i = 0; i < count; i++) {
      const chunk = cut(bytes, i * 8, Math.min(i * 8 + 8, bytes.length));
      const word = zeros(8);
      word.set(chunk);
      this.value.push({ kind: KeyItemKind.Word, value: load64(word, 0) });
    }
  }
}

export class ThrownPropSource {
  constructor(readonly error: PropSource) {}
}

class ThrownSmallVecTypesTypeIds4 {
  constructor(readonly error: Pinned<Vec<u32>>) {}
}

export class ThrownTypesTypeId implements Value {
  constructor(readonly error: u32) {}
}

export class OfSigId {
  static hashOne(self: SigId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfTypesTypeId {
  static hashOne(self: TypeId): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

export class OfTypesProp {
  static hashOne(self: Pinned<Prop>): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: Pinned<Prop>, other: Pinned<Prop>): boolean {
    "use inline";
    return self.eq(other);
  }
}

class OfKeyWriter2 {
  static plain(keyWriter: Pinned<KeyWriter>, value2: PropFlags): void {
    "use inline";
    return keyWriter.plain<PropFlags>(value2, u32Hash2);
  }
}

class OfRanking2 {
  static plain(ranking: Pinned<Ranking>, value2: PropFlags): void {
    "use inline";
    return ranking.plain<PropFlags>(value2, u32Hash, u32Hash2);
  }
}

class OfKeyWriter3 {
  static plain(keyWriter: Pinned<KeyWriter>, value2: Literalness): void {
    "use inline";
    return keyWriter.plain<Literalness>(value2, literalnessHash);
  }

  static plain2(keyWriter: Pinned<KeyWriter>, value2: boolean): void {
    "use inline";
    return keyWriter.plain<boolean>(value2, boolHash2);
  }

  static plain3(keyWriter: Pinned<KeyWriter>, value2: u32): void {
    "use inline";
    return keyWriter.plain<u32>(value2, u32Hash2);
  }

  static plain8(keyWriter: Pinned<KeyWriter>, value2: int): void {
    "use inline";
    return keyWriter.plain<int>(value2, discriminantHeldHeldTypeDataHash);
  }
}

class OfRanking3 {
  static plain(ranking: Pinned<Ranking>, value2: Literalness): void {
    "use inline";
    return ranking.plain<Literalness>(value2, literalnessHash_TypesContentHash, literalnessHash);
  }

  static plain2(ranking: Pinned<Ranking>, value2: boolean): void {
    "use inline";
    return ranking.plain<boolean>(value2, boolHash, boolHash2);
  }

  static plain3(ranking: Pinned<Ranking>, value2: u32): void {
    "use inline";
    return ranking.plain<u32>(value2, u32Hash, u32Hash2);
  }

  static plain8(ranking: Pinned<Ranking>, value2: int): void {
    "use inline";
    return ranking.plain<int>(value2, discriminantHeldTypeDataHash, discriminantHeldHeldTypeDataHash);
  }
}

class OfKeyWriter4 {
  static plain(keyWriter: Pinned<KeyWriter>, value2: int): void {
    "use inline";
    return keyWriter.plain<int>(value2, discriminantHeldHeldTypeDataHash);
  }

  static plain4(keyWriter: Pinned<KeyWriter>, value2: Intrinsic): void {
    "use inline";
    return keyWriter.plain<Intrinsic>(value2, intrinsicHash);
  }

  static plain2(keyWriter: Pinned<KeyWriter>, value2: boolean): void {
    "use inline";
    return keyWriter.plain<boolean>(value2, boolHash2);
  }

  static plain5(keyWriter: Pinned<KeyWriter>, value2: u64): void {
    "use inline";
    return keyWriter.plain<u64>(value2, u64Hash2);
  }

  static plain3(keyWriter: Pinned<KeyWriter>, value2: TypeParamId): void {
    "use inline";
    return keyWriter.plain<TypeParamId>(value2, u32Hash2);
  }

  static plain6(keyWriter: Pinned<KeyWriter>, value2: StringMappingKind): void {
    "use inline";
    return keyWriter.plain<StringMappingKind>(value2, stringMappingKindHash);
  }

  static plain9(keyWriter: Pinned<KeyWriter>, value2: usize): void {
    "use inline";
    return keyWriter.plain<usize>(value2, usizeHash2);
  }

  static plain8(keyWriter: Pinned<KeyWriter>, value2: int): void {
    "use inline";
    return keyWriter.plain<int>(value2, discriminantHeldHeldTypeDataHash);
  }
}

class OfRanking4 {
  static plain(ranking: Pinned<Ranking>, value2: int): void {
    "use inline";
    return ranking.plain<int>(value2, discriminantHeldTypeDataHash, discriminantHeldHeldTypeDataHash);
  }

  static plain4(ranking: Pinned<Ranking>, value2: Intrinsic): void {
    "use inline";
    return ranking.plain<Intrinsic>(value2, intrinsicHash_TypesContentHash, intrinsicHash);
  }

  static plain2(ranking: Pinned<Ranking>, value2: boolean): void {
    "use inline";
    return ranking.plain<boolean>(value2, boolHash, boolHash2);
  }

  static plain5(ranking: Pinned<Ranking>, value2: u64): void {
    "use inline";
    return ranking.plain<u64>(value2, u64Hash, u64Hash2);
  }

  static plain3(ranking: Pinned<Ranking>, value2: TypeParamId): void {
    "use inline";
    return ranking.plain<TypeParamId>(value2, u32Hash, u32Hash2);
  }

  static plain6(ranking: Pinned<Ranking>, value2: StringMappingKind): void {
    "use inline";
    return ranking.plain<StringMappingKind>(value2, stringMappingKindHash_TypesContentHash, stringMappingKindHash);
  }

  static plain9(ranking: Pinned<Ranking>, value2: usize): void {
    "use inline";
    return ranking.plain<usize>(value2, usizeHash, usizeHash2);
  }

  static plain8(ranking: Pinned<Ranking>, value2: int): void {
    "use inline";
    return ranking.plain<int>(value2, discriminantHeldTypeDataHash, discriminantHeldHeldTypeDataHash);
  }
}

class OfKeyWriter5 {
  static plain(keyWriter: Pinned<KeyWriter>, value2: int): void {
    "use inline";
    return keyWriter.plain<int>(value2, discriminantHeldHeldTypeDataHash);
  }

  static plain3(keyWriter: Pinned<KeyWriter>, value2: PropId): void {
    "use inline";
    return keyWriter.plain<PropId>(value2, u32Hash2);
  }

  static plain2(keyWriter: Pinned<KeyWriter>, value2: boolean): void {
    "use inline";
    return keyWriter.plain<boolean>(value2, boolHash2);
  }
}

class OfRanking5 {
  static plain(ranking: Pinned<Ranking>, value2: int): void {
    "use inline";
    return ranking.plain<int>(value2, discriminantHeldTypeDataHash, discriminantHeldHeldTypeDataHash);
  }

  static plain3(ranking: Pinned<Ranking>, value2: PropId): void {
    "use inline";
    return ranking.plain<PropId>(value2, u32Hash, u32Hash2);
  }

  static plain2(ranking: Pinned<Ranking>, value2: boolean): void {
    "use inline";
    return ranking.plain<boolean>(value2, boolHash, boolHash2);
  }
}

class OfKeyWriter6 {
  static plain(keyWriter: Pinned<KeyWriter>, value2: int): void {
    "use inline";
    return keyWriter.plain<int>(value2, discriminantHeldHeldTypeDataHash);
  }

  static plain3(keyWriter: Pinned<KeyWriter>, value2: FnId): void {
    "use inline";
    return keyWriter.plain<FnId>(value2, u32Hash2);
  }

  static plain2(keyWriter: Pinned<KeyWriter>, value2: boolean): void {
    "use inline";
    return keyWriter.plain<boolean>(value2, boolHash2);
  }

  static plain9(keyWriter: Pinned<KeyWriter>, value2: usize): void {
    "use inline";
    return keyWriter.plain<usize>(value2, usizeHash2);
  }
}

class OfRanking6 {
  static plain(ranking: Pinned<Ranking>, value2: int): void {
    "use inline";
    return ranking.plain<int>(value2, discriminantHeldTypeDataHash, discriminantHeldHeldTypeDataHash);
  }

  static plain3(ranking: Pinned<Ranking>, value2: FnId): void {
    "use inline";
    return ranking.plain<FnId>(value2, u32Hash, u32Hash2);
  }

  static plain2(ranking: Pinned<Ranking>, value2: boolean): void {
    "use inline";
    return ranking.plain<boolean>(value2, boolHash, boolHash2);
  }

  static plain9(ranking: Pinned<Ranking>, value2: usize): void {
    "use inline";
    return ranking.plain<usize>(value2, usizeHash, usizeHash2);
  }
}

class OfKeyWriter7 {
  static plain3(keyWriter: Pinned<KeyWriter>, value2: TypeNodeId): void {
    "use inline";
    return keyWriter.plain<TypeNodeId>(value2, u32Hash2);
  }

  static plain(keyWriter: Pinned<KeyWriter>, value2: int): void {
    "use inline";
    return keyWriter.plain<int>(value2, discriminantHeldHeldTypeDataHash);
  }

  static plain2(keyWriter: Pinned<KeyWriter>, value2: boolean): void {
    "use inline";
    return keyWriter.plain<boolean>(value2, boolHash2);
  }

  static plain7(keyWriter: Pinned<KeyWriter>, value2: ObjectFlags): void {
    "use inline";
    return keyWriter.plain<ObjectFlags>(value2, _12InternalBitFlagsHash_FirstNumber);
  }

  static plain8(keyWriter: Pinned<KeyWriter>, value2: int): void {
    "use inline";
    return keyWriter.plain<int>(value2, discriminantHeldHeldTypeDataHash);
  }
}

class OfRanking7 {
  static plain3(ranking: Pinned<Ranking>, value2: TypeNodeId): void {
    "use inline";
    return ranking.plain<TypeNodeId>(value2, u32Hash, u32Hash2);
  }

  static plain(ranking: Pinned<Ranking>, value2: int): void {
    "use inline";
    return ranking.plain<int>(value2, discriminantHeldTypeDataHash, discriminantHeldHeldTypeDataHash);
  }

  static plain2(ranking: Pinned<Ranking>, value2: boolean): void {
    "use inline";
    return ranking.plain<boolean>(value2, boolHash, boolHash2);
  }

  static plain7(ranking: Pinned<Ranking>, value2: ObjectFlags): void {
    "use inline";
    return ranking.plain<ObjectFlags>(value2, _12InternalBitFlagsHash_FirstNumber, _12InternalBitFlagsHash_FirstNumber);
  }

  static plain8(ranking: Pinned<Ranking>, value2: int): void {
    "use inline";
    return ranking.plain<int>(value2, discriminantHeldTypeDataHash, discriminantHeldHeldTypeDataHash);
  }
}

export function followIsBoundToUnimportedFile_TypesTypeId2(self: TypeId, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<TypeId>(self, own, typeIdVisit);
}

export function isPredicateBound(self: Predicate | null, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<Predicate | null>(self, own, optionVisit_PredicateIsBound2);
}

export function areCachedMembersBound(self: CachedMembers, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<CachedMembers>(self, own, ownVisit);
}

export function isKeyPropertyBound(
  self: [SemaAtom, Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>] | null,
  own: Pinned<OwnStore>,
): boolean {
  "use inline";
  return isBoundToUnimportedFile<[SemaAtom, Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>] | null>(
    self,
    own,
    optionVisit_AtomAtomAndHashMapHashMapTypesTypeIdTypesTyp19y06z2,
  );
}

export function isResolvedBound(self: Resolved, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<Resolved>(self, own, ownVisit);
}

export function followIsBoundToUnimportedFile_MapperId2(self: MapperId, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<MapperId>(self, own, mapperIdVisit);
}

export function followIsBoundToUnimportedFile_FileId2(self: FileId, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<FileId>(self, own, fileIdVisit);
}

function fnsVisit_IndexComponentIsOfVisitedFile2(self: Lasting<IndexComponent[]>, visitor: Pinned<IsOfVisitedFile>): void {
  return fnsVisit_AtomAtomMentionsOwn<IndexComponent, Pinned<IsOfVisitedFile>>(self, visitor, indexComponentVisit);
}

function fnAndFnVisit_SymArenaBoxTypesTypeIdsKeyWriter2(self: [Sym, Lasting<TypeId[]>], visitor: Pinned<KeyWriter>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<Sym, Lasting<TypeId[]>, Pinned<KeyWriter>>(
    self,
    visitor,
    symVisit_KeyWriter,
    fnsVisit_TypesTypeIdKeyWriter2,
  );
}

function keyWriterPlain_Bool(keyWriter: Pinned<KeyWriter>, value: boolean): void {
  return keyWriter.plain<boolean>(value, boolHash2);
}

function keyWriterPlain_Usize(keyWriter: Pinned<KeyWriter>, value: usize): void {
  return keyWriter.plain<usize>(value, usizeHash2);
}

function instantiationKeyVisit_KeyWriter(instantiationKey: InstantiationKey, visitor: Pinned<KeyWriter>): void {
  return instantiationKey.visit_2(visitor, optionVisit_SymAndTypesTypeIdKeyWriter2, keyWriterPlain_Bool, keyWriterPlain_U8);
}

function indexInfoVisit_IsBound(indexInfo: IndexInfo, visitor: Pinned<IsBound>): void {
  return indexInfo.visit(visitor, optionVisit_FileIdAndMemberIdIsBound2);
}

function fnsVisit_TypesTypeIdKeyWriter2(self: Lasting<TypeId[]>, visitor: Pinned<KeyWriter>): void {
  return fnsVisit_AtomAtomKeyWriter<TypeId, Pinned<KeyWriter>>(self, visitor, typeIdVisit, keyWriterPlain_Usize);
}

function keyWriterPlain_TypeNodeId(keyWriter: Pinned<KeyWriter>, value: TypeNodeId): void {
  return keyWriter.plain<TypeNodeId>(value, u32Hash2);
}

function fnsVisit_TypesTypeIdMentionsOwn2(self: Lasting<TypeId[]>, visitor: Pinned<MentionsOwn>): void {
  return fnsVisit_AtomAtomMentionsOwn<TypeId, Pinned<MentionsOwn>>(self, visitor, typeIdVisit);
}

function fnsVisit_TypesTypeIdRanking2(self: Lasting<TypeId[]>, visitor: Pinned<Ranking>): void {
  return fnsVisit_AtomAtomKeyWriter<TypeId, Pinned<Ranking>>(self, visitor, typeIdVisit, rankingPlain_Usize);
}

function rankingPlain_TypeNodeId(ranking: Pinned<Ranking>, value: TypeNodeId): void {
  return ranking.plain<TypeNodeId>(value, u32Hash, u32Hash2);
}

function fnAndFnVisit_TypesTypeIdTypesTypeIdKeyWriter2(self: [TypeId, TypeId], visitor: Pinned<KeyWriter>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<TypeId, TypeId, Pinned<KeyWriter>>(self, visitor, typeIdVisit, typeIdVisit);
}

function fnsVisit_ElemFlagsRanking2(self: Lasting<Wide[]>, visitor: Pinned<Ranking>): void {
  return fnsVisit_ElemFlagsRanking<Wide>(self, visitor, elemFlagsVisit_Ranking2);
}

function optionVisit_TypesTypeIdAndTypesTypeIdRanking2(self: [TypeId, TypeId] | null, visitor: Pinned<Ranking>): void {
  "use inline";
  return optionVisit4<[TypeId, TypeId], Pinned<Ranking>>(self, visitor, fnAndFnVisit_TypesTypeIdTypesTypeIdRanking2, rankingPlain_Bool);
}

function fnsVisit_FileIdAndFnIdRanking2(self: Lasting<[FileId, FnId][]>, visitor: Pinned<Ranking>): void {
  "use inline";
  return fnsVisit_AtomAtomKeyWriter<[FileId, FnId], Pinned<Ranking>>(self, visitor, fnAndFnVisit_FileIdFnIdRanking2, rankingPlain_Usize);
}

function fnsVisit_TypesPropRanking2(self: Lasting<Pinned<Prop>[]>, visitor: Pinned<Ranking>): void {
  return fnsVisit_ElemFlagsRanking<Pinned<Prop>>(self, visitor, typesPropVisit_Ranking);
}

function fnsVisit_SigIdRanking2(self: Lasting<SigId[]>, visitor: Pinned<Ranking>): void {
  return fnsVisit_ElemFlagsRanking<SigId>(self, visitor, sigIdVisit);
}

function fnsVisit_IndexInfoRanking2(self: Lasting<IndexInfo[]>, visitor: Pinned<Ranking>): void {
  return fnsVisit_ElemFlagsRanking<IndexInfo>(self, visitor, indexInfoVisit_Ranking);
}

function fnAndFnVisit_FileIdFnIdRanking2(self: [FileId, FnId], visitor: Pinned<Ranking>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<FileId, FnId, Pinned<Ranking>>(self, visitor, fileIdVisit, fnIdVisit_Ranking2);
}

export function rankingPlain_SymbolId(ranking: Pinned<Ranking>, value: SymbolId): void {
  return ranking.plain<SymbolId>(value, u32Hash, u32Hash2);
}

function rankingPlain_MemberId(ranking: Pinned<Ranking>, value: MemberId): void {
  return ranking.plain<MemberId>(value, u32Hash, u32Hash2);
}

function rankingPlain_DiscriminantMarker(ranking: Pinned<Ranking>, value: int): void {
  return ranking.plain<int>(value, discriminantHeldTypeDataHash, discriminantHeldHeldTypeDataHash);
}

function rankingPlain_ExprId(ranking: Pinned<Ranking>, value: ExprId): void {
  return ranking.plain<ExprId>(value, u32Hash, u32Hash2);
}

function fnAndFnVisit_SymArenaBoxTypesTypeIdsRanking2(self: [Sym, Lasting<TypeId[]>], visitor: Pinned<Ranking>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<Sym, Lasting<TypeId[]>, Pinned<Ranking>>(
    self,
    visitor,
    symVisit_Ranking,
    fnsVisit_TypesTypeIdRanking2,
  );
}

function rankingPlain_Bool(ranking: Pinned<Ranking>, value: boolean): void {
  return ranking.plain<boolean>(value, boolHash, boolHash2);
}

function rankingPlain_DiscriminantUnionOrigin(ranking: Pinned<Ranking>, value: int): void {
  return ranking.plain<int>(value, discriminantHeldTypeDataHash, discriminantHeldHeldTypeDataHash);
}

function rankingPlain_Usize(ranking: Pinned<Ranking>, value: usize): void {
  return ranking.plain<usize>(value, usizeHash, usizeHash2);
}

function instantiationKeyVisit_Ranking(instantiationKey: InstantiationKey, visitor: Pinned<Ranking>): void {
  return instantiationKey.visit_2(visitor, optionVisit_SymAndTypesTypeIdRanking2, rankingPlain_Bool, rankingPlain_U8);
}

function typesTypeArgumentsVisit_TypesMentionedFalse2(typesTypeArguments: TypeArguments, visitor: Pinned<Mentioned>): void {
  return typeArgumentsVisit<Pinned<Mentioned>>(typesTypeArguments, visitor, ownVisit_4, fnsVisit_TypesTypeIdTypesMentionedFalse2);
}

function fnsVisit_ElemFlagsTypesMentionedFalse2(self: Lasting<Wide[]>, visitor: Pinned<Mentioned>): void {
  return fnsVisit_ElemFlagsCheckMentioned<Wide, Pinned<Mentioned>>(self, visitor, elemFlagsVisit_TypesMentionedFalse);
}

function optionVisit_TypesTypeIdAndTypesTypeIdTypesMentionedFalse2(self: [TypeId, TypeId] | null, visitor: Pinned<Mentioned>): void {
  return optionVisit<[TypeId, TypeId], Pinned<Mentioned>>(self, visitor, fnAndFnVisit_TypesTypeIdTypesTypeIdTypesMentionedFalse2);
}

function fnAndFnVisit_SymArenaBoxTypesTypeIdsTypesMentionedFalse2(self: [Sym, Lasting<TypeId[]>], visitor: Pinned<Mentioned>): void {
  "use inline";
  return fnAndFnVisit_AtomAtomHashMapHashMapTypesTypeIdTypesTypeId2nj25p<Sym, Lasting<TypeId[]>, Pinned<Mentioned>>(
    self,
    visitor,
    fnsVisit_TypesTypeIdTypesMentionedFalse2,
  );
}

function fnsVisit_TypesTypeIdTypesMentionedFalse2(self: Lasting<TypeId[]>, visitor: Pinned<Mentioned>): void {
  return fnsVisit_AtomAtomMentionsOwn<TypeId, Pinned<Mentioned>>(self, visitor, typeIdVisit);
}

function instantiationKeyVisit_TypesMentionedFalse(instantiationKey: InstantiationKey, visitor: Pinned<Mentioned>): void {
  return instantiationKey.visit(visitor, optionVisit_SymAndTypesTypeIdTypesMentionedFalse2);
}

function fnAndFnVisit_TypesTypeIdTypesTypeIdTypesMentionedFalse2(self: [TypeId, TypeId], visitor: Pinned<Mentioned>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<TypeId, TypeId, Pinned<Mentioned>>(self, visitor, typeIdVisit, typeIdVisit);
}

function fnsVisit_SigParamTypesMentionedFalse2(self: Lasting<SigParam[]>, visitor: Pinned<Mentioned>): void {
  return fnsVisit_ElemFlagsCheckMentioned<SigParam, Pinned<Mentioned>>(self, visitor, ownVisit_4);
}

export function followIsBoundToUnimportedFile_TypesTypeIdAndTypesTypeId2(self: [TypeId, TypeId], own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<[TypeId, TypeId]>(self, own, fnAndFnVisit_TypesTypeIdTypesTypeIdIsBound2);
}

export function fnsCloneIn_ElemFlags2(self: Lasting<Wide[]>): Lasting<Wide[]> {
  return fnsCloneIn_AtomAtom<Wide>(self, elemFlagsCloneIn);
}

function followIsBoundToUnimportedFile_HeldHeldTypeData2(self: Pinned<Held>, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<Pinned<Held>>(self, own, heldHeldVisit_IsBound2);
}

export function areTypesBound(self: Lasting<TypeId[]>, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<Lasting<TypeId[]>>(self, own, fnsVisit_TypesTypeIdIsBound2);
}

function followIsBoundToUnimportedFile_ElemFlagss2(self: Lasting<Wide[]>, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<Lasting<Wide[]>>(self, own, fnsVisit_ElemFlagsIsBound2);
}

function followIsBoundToUnimportedFile_Sym2(self: Sym, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<Sym>(self, own, ownVisit);
}

function heldHeldVisit_MentionsOwn2(heldHeld: Pinned<Held>, visitor: Pinned<MentionsOwn>): void {
  return heldVisit3<Pinned<MentionsOwn>>(
    heldHeld,
    visitor,
    typeArgumentsVisit_MentionsOwn,
    fnsVisit_ElemFlagsMentionsOwn2,
    optionVisit_TypesTypeIdAndTypesTypeIdMentionsOwn2,
  );
}

function followIsBoundToUnimportedFile_OptionInstantiationKey2(self: InstantiationKey | null, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<InstantiationKey | null>(self, own, optionVisit_InstantiationKeyIsBound2);
}

function optionVisit_InstantiationKeyMentionsOwn2(self: InstantiationKey | null, visitor: Pinned<MentionsOwn>): void {
  return optionVisit<InstantiationKey, Pinned<MentionsOwn>>(self, visitor, instantiationKeyVisit_MentionsOwn);
}

export function areSigsBound(self: Lasting<SigId[]>, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<Lasting<SigId[]>>(self, own, fnsVisit_SigIdIsBound2);
}

export function fnsVisit_ElemFlagsCheckMentioned2(self: Lasting<Wide[]>, visitor: Pinned<Check_Mentioned>): void {
  return fnsVisit_ElemFlagsCheckMentioned<Wide, Pinned<Check_Mentioned>>(self, visitor, elemFlagsVisit_CheckMentioned);
}

export function optionVisit_FileIdAndU32AndExprIdCheckMentioned2(
  self: [FileId, u32, ExprId] | null,
  visitor: Pinned<Check_Mentioned>,
): void {
  "use inline";
  return optionVisit<[FileId, u32, ExprId], Pinned<Check_Mentioned>>(self, visitor, fnAndFnAndFnVisit_FileIdU32ExprIdCheckMentioned);
}

export function optionVisit_SymCheckMentioned2(self: Sym | null, visitor: Pinned<Check_Mentioned>): void {
  return optionVisit<Sym, Pinned<Check_Mentioned>>(self, visitor, ownVisit);
}

export function optionVisit_TypesTypeIdCheckMentioned2(self: TypeId | null, visitor: Pinned<Check_Mentioned>): void {
  return optionVisit<TypeId, Pinned<Check_Mentioned>>(self, visitor, typeIdVisit);
}

export function optionVisit_TypesTypeIdAndTypesTypeIdCheckMentioned2(
  self: [TypeId, TypeId] | null,
  visitor: Pinned<Check_Mentioned>,
): void {
  return optionVisit2<[TypeId, TypeId], Pinned<Check_Mentioned>>(self, visitor, fnAndFnVisit_TypesTypeIdTypesTypeIdCheckMentioned2);
}

export function optionVisit_FileIdAndU32CheckMentioned2(self: [FileId, u32] | null, visitor: Pinned<Check_Mentioned>): void {
  return optionVisit<[FileId, u32], Pinned<Check_Mentioned>>(self, visitor, fnAndFnVisit_FileIdFnIdCheckMentioned2);
}

export function fnsVisit_FileIdAndFnIdCheckMentioned2(self: Lasting<[FileId, FnId][]>, visitor: Pinned<Check_Mentioned>): void {
  return fnsVisit_AtomAtomMentionsOwn<[FileId, FnId], Pinned<Check_Mentioned>>(self, visitor, fnAndFnVisit_FileIdFnIdCheckMentioned2);
}

export function fnsVisit_IndexInfoCheckMentioned2(self: Lasting<IndexInfo[]>, visitor: Pinned<Check_Mentioned>): void {
  return fnsVisit_AtomAtomMentionsOwn<IndexInfo, Pinned<Check_Mentioned>>(self, visitor, indexInfoVisit_CheckMentioned);
}

export function optionVisit_SigIdCheckMentioned2(self: SigId | null, visitor: Pinned<Check_Mentioned>): void {
  return optionVisit<SigId, Pinned<Check_Mentioned>>(self, visitor, sigIdVisit);
}

export function sigParamVisit_CheckMentioned(sigParam: SigParam, visitor: Pinned<Check_Mentioned>): void {
  return sigParam.visit(visitor, optionVisit_FileIdAndParamIdCheckMentioned2);
}

function fnAndFnVisit_HeldHeldTypeDataOptionArenaBoxProvenanceIsOf27n97p2(
  self: Pinned<CreatedType>,
  visitor: Pinned<IsOfVisitedFile>,
): void {
  return visit5<Pinned<IsOfVisitedFile>>(self, visitor, heldHeldVisit_IsOfVisitedFile2, optionVisit_ArenaBoxProvenanceIsOfVisitedFile2);
}

function heldHeldVisit_KeyWriter2(heldHeld: Pinned<Held>, visitor: Pinned<KeyWriter>): void {
  "use inline";
  return heldVisit2<Pinned<KeyWriter>, typeof OfKeyWriter4, typeof OfKeyWriter3, typeof OfKeyWriter7>(
    heldHeld,
    visitor,
    OfKeyWriter4,
    OfKeyWriter3,
    OfKeyWriter7,
    typeArgumentsVisit_KeyWriter,
    fnsVisit_ElemFlagsKeyWriter2,
    optionVisit_TypesTypeIdAndTypesTypeIdKeyWriter2,
    fnsVisit_FileIdAndFnIdKeyWriter2,
    fnsVisit_TypesPropKeyWriter2,
    fnsVisit_SigIdKeyWriter2,
    fnsVisit_IndexInfoKeyWriter2,
    fnAndFnVisit_FileIdFnIdKeyWriter2,
    keyWriterPlain_SymbolId,
    keyWriterPlain_MemberId,
    keyWriterPlain_DiscriminantMarker,
    keyWriterPlain_ExprId,
  );
}

function optionVisit_ArenaBoxProvenanceKeyWriter2(self: Pinned<Provenance> | null, visitor: Pinned<KeyWriter>): void {
  "use inline";
  return optionVisit4<Pinned<Provenance>, Pinned<KeyWriter>>(self, visitor, ownVisit_2, keyWriterPlain_Bool);
}

function followIsBoundToUnimportedFile_PairHeldHeldTypeDataOptionArenaBoxProvenance2(
  self: Pinned<CreatedType>,
  own: Pinned<OwnStore>,
): boolean {
  return isBoundToUnimportedFile<Pinned<CreatedType>>(self, own, fnAndFnVisit_HeldHeldTypeDataOptionArenaBoxProvenanceIsBound2);
}

function fnAndFnVisit_HeldHeldTypeDataOptionArenaBoxProvenanceMent2s6sfr2(self: Pinned<CreatedType>, visitor: Pinned<MentionsOwn>): void {
  return visit5<Pinned<MentionsOwn>>(self, visitor, heldHeldVisit_MentionsOwn2, optionVisit_ArenaBoxProvenanceMentionsOwn2);
}

function followIsBoundToUnimportedFile_SigData2(self: SigData, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<SigData>(self, own, sigDataVisit_IsBound2);
}

function sigDataVisit_MentionsOwn2(sigData: SigData, visitor: Pinned<MentionsOwn>): void {
  return sigDataVisit3<Pinned<MentionsOwn>>(sigData, visitor, fnsVisit_SigParamMentionsOwn2);
}

function sigDataVisit_IsOfVisitedFile2(sigData: SigData, visitor: Pinned<IsOfVisitedFile>): void {
  return sigDataVisit<Pinned<IsOfVisitedFile>>(
    sigData,
    visitor,
    optionVisit_SigIdIsOfVisitedFile2,
    optionVisit_TypesTypeIdIsOfVisitedFile2,
    sigParamVisit_IsOfVisitedFile,
  );
}

function followIsBoundToUnimportedFile_IndexComponents2(self: Lasting<IndexComponent[]>, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<Lasting<IndexComponent[]>>(self, own, fnsVisit_IndexComponentIsBound2);
}

function followIsBoundToUnimportedFile_TypesTypeIdAndTypesTypeIds2(self: Lasting<[TypeId, TypeId][]>, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<Lasting<[TypeId, TypeId][]>>(self, own, fnsVisit_TypesTypeIdAndTypesTypeIdIsBound2);
}

export function areParamsBound(self: Lasting<SigParam[]>, own: Pinned<OwnStore>): boolean {
  return isBoundToUnimportedFile<Lasting<SigParam[]>>(self, own, fnsVisit_SigParamIsBound2);
}

function fnsCloneIn_TypesTypeId2(self: Lasting<TypeId[]>): Lasting<TypeId[]> {
  return fnsCloneIn_AtomAtom<TypeId>(self, atomCloneIn);
}

function fnsCloneIn_AtomAtom2(self: Lasting<SemaAtom[]>): Lasting<SemaAtom[]> {
  return fnsCloneIn_AtomAtom<SemaAtom>(self, atomCloneIn);
}

function indexComponentVisit_Ranking2(indexComponent: IndexComponent, visitor: Pinned<Ranking>): void {
  return indexComponentVisit2<Pinned<Ranking>>(
    indexComponent,
    visitor,
    rankingPlain_DiscriminantMarker,
    rankingPlain_PropId,
    rankingPlain_MemberId,
  );
}

function fnAndFnVisit_TypesTypeIdTypesTypeIdRanking2(self: [TypeId, TypeId], visitor: Pinned<Ranking>): void {
  "use inline";
  return fnAndFnVisit_MapperIdMapperIdIsBound<TypeId, TypeId, Pinned<Ranking>>(self, visitor, typeIdVisit, typeIdVisit);
}

function fnsVisit_SigParamRanking2(self: Lasting<SigParam[]>, visitor: Pinned<Ranking>): void {
  return fnsVisit_ElemFlagsRanking<SigParam>(self, visitor, sigParamVisit_Ranking);
}

function indexComponentVisit_KeyWriter2(indexComponent: IndexComponent, visitor: Pinned<KeyWriter>): void {
  return indexComponentVisit2<Pinned<KeyWriter>>(
    indexComponent,
    visitor,
    keyWriterPlain_DiscriminantMarker,
    keyWriterPlain_PropId,
    keyWriterPlain_MemberId,
  );
}

function fnsVisit_SigParamKeyWriter2(self: Lasting<SigParam[]>, visitor: Pinned<KeyWriter>): void {
  return fnsVisit_AtomAtomKeyWriter<SigParam, Pinned<KeyWriter>>(self, visitor, sigParamVisit_KeyWriter, keyWriterPlain_Usize);
}

function fnsVisit_SigIdKeyWriter2(self: Lasting<SigId[]>, visitor: Pinned<KeyWriter>): void {
  return fnsVisit_AtomAtomKeyWriter<SigId, Pinned<KeyWriter>>(self, visitor, sigIdVisit, keyWriterPlain_Usize);
}

export function keyWriterPlain_SymbolId(keyWriter: Pinned<KeyWriter>, value: SymbolId): void {
  return keyWriter.plain<SymbolId>(value, u32Hash2);
}

export function fnAndFnVisit_FileIdFnIdIsOfVisitedFile2(self: [FileId, FnId], visitor: Pinned<IsOfVisitedFile>): void {
  return fnAndFnVisit_FileIdFnIdCheckMentioned<FileId, FnId, Pinned<IsOfVisitedFile>>(self, visitor, fileIdVisit);
}

export function optionVisit_TypesTypeIdIsBound2(self: TypeId | null, visitor: Pinned<IsBound>): void {
  return optionVisit2<TypeId, Pinned<IsBound>>(self, visitor, typeIdVisit);
}

function optionVisit_PredicateIsBound2(self: Predicate | null, visitor: Pinned<IsBound>): void {
  return optionVisit<Predicate, Pinned<IsBound>>(self, visitor, ownVisit);
}

function fnsVisit_TypesTypeIdIsBound2(self: Lasting<TypeId[]>, visitor: Pinned<IsBound>): void {
  return fnsVisit_ElemFlagsCheckMentioned<TypeId, Pinned<IsBound>>(self, visitor, typeIdVisit);
}

function optionVisit_AtomAtomAndHashMapHashMapTypesTypeIdTypesTyp19y06z2(
  self: [SemaAtom, Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>] | null,
  visitor: Pinned<IsBound>,
): void {
  "use inline";
  return optionVisit<[SemaAtom, Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>], Pinned<IsBound>>(
    self,
    visitor,
    fnAndFnVisit_AtomAtomHashMapHashMapTypesTypeIdTypesTypeId2nj25p2,
  );
}

function optionVisit_SymAndTypesTypeIdKeyWriter2(self: [Sym, TypeId] | null, visitor: Pinned<KeyWriter>): void {
  "use inline";
  return optionVisit3<[Sym, TypeId], Pinned<KeyWriter>>(self, visitor, fnAndFnVisit_SymTypesTypeIdKeyWriter2, keyWriterPlain_Bool);
}

function keyWriterPlain_U8(keyWriter: Pinned<KeyWriter>, value: u8): void {
  return keyWriter.plain<u8>(value, u8Hash2);
}

function optionVisit_FileIdAndMemberIdIsBound2(self: [FileId, MemberId] | null, visitor: Pinned<IsBound>): void {
  return optionVisit2<[FileId, MemberId], Pinned<IsBound>>(self, visitor, fnAndFnVisit_FileIdFnIdIsBound2);
}

function elemFlagsVisit_Ranking2(elemFlags: Wide, visitor: Pinned<Ranking>): void {
  return elemFlagsVisit2<Pinned<Ranking>>(elemFlags, visitor, rankingPlain_U128, rankingPlain_U32);
}

function typesPropVisit_Ranking(typesProp: Pinned<Prop>, visitor: Pinned<Ranking>): void {
  "use inline";
  return typesProp.visit_2(visitor, OfRanking2, OfRanking5, fnsVisit_TypesPropRanking2, rankingPlain_SymbolId);
}

function indexInfoVisit_Ranking(indexInfo: IndexInfo, visitor: Pinned<Ranking>): void {
  return indexInfo.visit_2(visitor, rankingPlain_Bool, fnAndFnVisit_FileIdMemberIdRanking2);
}

function fnIdVisit_Ranking2(fnId: FnId, visitor: Pinned<Ranking>): void {
  return fnIdVisit<Pinned<Ranking>>(fnId, visitor, rankingPlain_FnId);
}

function optionVisit_SymAndTypesTypeIdRanking2(self: [Sym, TypeId] | null, visitor: Pinned<Ranking>): void {
  "use inline";
  return optionVisit4<[Sym, TypeId], Pinned<Ranking>>(self, visitor, fnAndFnVisit_SymTypesTypeIdRanking2, rankingPlain_Bool);
}

function rankingPlain_U8(ranking: Pinned<Ranking>, value: u8): void {
  return ranking.plain<u8>(value, u8Hash, u8Hash2);
}

function optionVisit_SymAndTypesTypeIdTypesMentionedFalse2(self: [Sym, TypeId] | null, visitor: Pinned<Mentioned>): void {
  return optionVisit<[Sym, TypeId], Pinned<Mentioned>>(self, visitor, fnAndFnVisit_SymTypesTypeIdTypesMentionedFalse2);
}

function fnAndFnVisit_TypesTypeIdTypesTypeIdIsBound2(self: [TypeId, TypeId], visitor: Pinned<IsBound>): void {
  "use inline";
  return fnAndFnVisit_MapperIdMapperIdIsBound<TypeId, TypeId, Pinned<IsBound>>(self, visitor, typeIdVisit, typeIdVisit);
}

function heldHeldVisit_IsBound2(heldHeld: Pinned<Held>, visitor: Pinned<IsBound>): void {
  "use inline";
  return heldVisit<Pinned<IsBound>>(
    heldHeld,
    visitor,
    fnsVisit_ElemFlagsIsBound2,
    optionVisit_FileIdAndU32AndExprIdIsBound2,
    optionVisit_SymIsBound2,
    optionVisit_TypesTypeIdIsBound2,
    optionVisit_TypesTypeIdAndTypesTypeIdIsBound2,
    optionVisit_FileIdAndU32IsBound2,
    fnsVisit_FileIdAndFnIdIsBound2,
    fnsVisit_IndexInfoIsBound2,
  );
}

function fnsVisit_ElemFlagsIsBound2(self: Lasting<Wide[]>, visitor: Pinned<IsBound>): void {
  return fnsVisit_AtomAtomMentionsOwn<Wide, Pinned<IsBound>>(self, visitor, elemFlagsVisit);
}

function fnsVisit_ElemFlagsMentionsOwn2(self: Lasting<Wide[]>, visitor: Pinned<MentionsOwn>): void {
  return fnsVisit_AtomAtomMentionsOwn<Wide, Pinned<MentionsOwn>>(self, visitor, elemFlagsVisit_MentionsOwn);
}

function optionVisit_TypesTypeIdAndTypesTypeIdMentionsOwn2(self: [TypeId, TypeId] | null, visitor: Pinned<MentionsOwn>): void {
  return optionVisit2<[TypeId, TypeId], Pinned<MentionsOwn>>(self, visitor, fnAndFnVisit_TypesTypeIdTypesTypeIdMentionsOwn2);
}

function optionVisit_InstantiationKeyIsBound2(self: InstantiationKey | null, visitor: Pinned<IsBound>): void {
  return optionVisit<InstantiationKey, Pinned<IsBound>>(self, visitor, instantiationKeyVisit_IsBound);
}

function instantiationKeyVisit_MentionsOwn(instantiationKey: InstantiationKey, visitor: Pinned<MentionsOwn>): void {
  return instantiationKey.visit(visitor, optionVisit_SymAndTypesTypeIdMentionsOwn2);
}

function fnsVisit_SigIdIsBound2(self: Lasting<SigId[]>, visitor: Pinned<IsBound>): void {
  return fnsVisit_ElemFlagsCheckMentioned<SigId, Pinned<IsBound>>(self, visitor, sigIdVisit);
}

function fnAndFnVisit_TypesTypeIdTypesTypeIdCheckMentioned2(self: [TypeId, TypeId], visitor: Pinned<Check_Mentioned>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<TypeId, TypeId, Pinned<Check_Mentioned>>(self, visitor, typeIdVisit, typeIdVisit);
}

function fnAndFnVisit_FileIdFnIdCheckMentioned2(self: [FileId, FnId], visitor: Pinned<Check_Mentioned>): void {
  return fnAndFnVisit_FileIdFnIdCheckMentioned<FileId, FnId, Pinned<Check_Mentioned>>(self, visitor, fileIdVisit);
}

function indexInfoVisit_CheckMentioned(indexInfo: IndexInfo, visitor: Pinned<Check_Mentioned>): void {
  return indexInfo.visit(visitor, optionVisit_FileIdAndMemberIdCheckMentioned2);
}

function optionVisit_FileIdAndParamIdCheckMentioned2(self: [FileId, ParamId] | null, visitor: Pinned<Check_Mentioned>): void {
  return optionVisit<[FileId, ParamId], Pinned<Check_Mentioned>>(self, visitor, fnAndFnVisit_FileIdFnIdCheckMentioned2);
}

function heldHeldVisit_IsOfVisitedFile2(heldHeld: Pinned<Held>, visitor: Pinned<IsOfVisitedFile>): void {
  "use inline";
  return heldVisit<Pinned<IsOfVisitedFile>>(
    heldHeld,
    visitor,
    fnsVisit_ElemFlagsIsOfVisitedFile2,
    optionVisit_FileIdAndU32AndExprIdIsOfVisitedFile2,
    optionVisit_SymIsOfVisitedFile2,
    optionVisit_TypesTypeIdIsOfVisitedFile2,
    optionVisit_TypesTypeIdAndTypesTypeIdIsOfVisitedFile2,
    optionVisit_FileIdAndU32IsOfVisitedFile2,
    fnsVisit_FileIdAndFnIdIsOfVisitedFile2,
    fnsVisit_IndexInfoIsOfVisitedFile2,
  );
}

function optionVisit_ArenaBoxProvenanceIsOfVisitedFile2(self: Pinned<Provenance> | null, visitor: Pinned<IsOfVisitedFile>): void {
  return optionVisit2<Pinned<Provenance>, Pinned<IsOfVisitedFile>>(self, visitor, provenanceVisit_IsOfVisitedFile);
}

function fnsVisit_ElemFlagsKeyWriter2(self: Lasting<Wide[]>, visitor: Pinned<KeyWriter>): void {
  return fnsVisit_AtomAtomKeyWriter<Wide, Pinned<KeyWriter>>(self, visitor, elemFlagsVisit_KeyWriter2, keyWriterPlain_Usize);
}

function optionVisit_TypesTypeIdAndTypesTypeIdKeyWriter2(self: [TypeId, TypeId] | null, visitor: Pinned<KeyWriter>): void {
  "use inline";
  return optionVisit3<[TypeId, TypeId], Pinned<KeyWriter>>(
    self,
    visitor,
    fnAndFnVisit_TypesTypeIdTypesTypeIdKeyWriter2,
    keyWriterPlain_Bool,
  );
}

function fnsVisit_FileIdAndFnIdKeyWriter2(self: Lasting<[FileId, FnId][]>, visitor: Pinned<KeyWriter>): void {
  "use inline";
  return fnsVisit_AtomAtomKeyWriter<[FileId, FnId], Pinned<KeyWriter>>(
    self,
    visitor,
    fnAndFnVisit_FileIdFnIdKeyWriter2,
    keyWriterPlain_Usize,
  );
}

function fnsVisit_TypesPropKeyWriter2(self: Lasting<Pinned<Prop>[]>, visitor: Pinned<KeyWriter>): void {
  "use inline";
  return fnsVisit_AtomAtomKeyWriter<Pinned<Prop>, Pinned<KeyWriter>>(self, visitor, typesPropVisit_KeyWriter, keyWriterPlain_Usize);
}

function fnsVisit_IndexInfoKeyWriter2(self: Lasting<IndexInfo[]>, visitor: Pinned<KeyWriter>): void {
  return fnsVisit_AtomAtomKeyWriter<IndexInfo, Pinned<KeyWriter>>(self, visitor, indexInfoVisit_KeyWriter, keyWriterPlain_Usize);
}

function fnAndFnVisit_FileIdFnIdKeyWriter2(self: [FileId, FnId], visitor: Pinned<KeyWriter>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<FileId, FnId, Pinned<KeyWriter>>(self, visitor, fileIdVisit, fnIdVisit_KeyWriter2);
}

function keyWriterPlain_MemberId(keyWriter: Pinned<KeyWriter>, value: MemberId): void {
  return keyWriter.plain<MemberId>(value, u32Hash2);
}

function keyWriterPlain_DiscriminantMarker(keyWriter: Pinned<KeyWriter>, value: int): void {
  return keyWriter.plain<int>(value, discriminantHeldHeldTypeDataHash);
}

function keyWriterPlain_ExprId(keyWriter: Pinned<KeyWriter>, value: ExprId): void {
  return keyWriter.plain<ExprId>(value, u32Hash2);
}

function fnAndFnVisit_HeldHeldTypeDataOptionArenaBoxProvenanceIsBound2(self: Pinned<CreatedType>, visitor: Pinned<IsBound>): void {
  return visit5<Pinned<IsBound>>(self, visitor, heldHeldVisit_IsBound2, optionVisit_ArenaBoxProvenanceIsBound2);
}

function optionVisit_ArenaBoxProvenanceMentionsOwn2(self: Pinned<Provenance> | null, visitor: Pinned<MentionsOwn>): void {
  return optionVisit2<Pinned<Provenance>, Pinned<MentionsOwn>>(self, visitor, provenanceVisit_MentionsOwn);
}

function sigDataVisit_IsBound2(sigData: SigData, visitor: Pinned<IsBound>): void {
  return sigDataVisit<Pinned<IsBound>>(sigData, visitor, optionVisit_SigIdIsBound2, optionVisit_TypesTypeIdIsBound2, sigParamVisit_IsBound);
}

function fnsVisit_SigParamMentionsOwn2(self: Lasting<SigParam[]>, visitor: Pinned<MentionsOwn>): void {
  return fnsVisit_AtomAtomMentionsOwn<SigParam, Pinned<MentionsOwn>>(self, visitor, ownVisit_3);
}

function optionVisit_SigIdIsOfVisitedFile2(self: SigId | null, visitor: Pinned<IsOfVisitedFile>): void {
  return optionVisit<SigId, Pinned<IsOfVisitedFile>>(self, visitor, sigIdVisit);
}

function optionVisit_TypesTypeIdIsOfVisitedFile2(self: TypeId | null, visitor: Pinned<IsOfVisitedFile>): void {
  return optionVisit<TypeId, Pinned<IsOfVisitedFile>>(self, visitor, typeIdVisit);
}

function sigParamVisit_IsOfVisitedFile(sigParam: SigParam, visitor: Pinned<IsOfVisitedFile>): void {
  return sigParam.visit(visitor, optionVisit_FileIdAndParamIdIsOfVisitedFile2);
}

function fnsVisit_IndexComponentIsBound2(self: Lasting<IndexComponent[]>, visitor: Pinned<IsBound>): void {
  return fnsVisit_AtomAtomMentionsOwn<IndexComponent, Pinned<IsBound>>(self, visitor, indexComponentVisit);
}

function fnsVisit_TypesTypeIdAndTypesTypeIdIsBound2(self: Lasting<[TypeId, TypeId][]>, visitor: Pinned<IsBound>): void {
  return fnsVisit_AtomAtomMentionsOwn<[TypeId, TypeId], Pinned<IsBound>>(self, visitor, fnAndFnVisit_TypesTypeIdTypesTypeIdIsBound2);
}

function fnsVisit_TypesTypeIdAndTypesTypeIdIsOfVisitedFile2(self: Lasting<[TypeId, TypeId][]>, visitor: Pinned<IsOfVisitedFile>): void {
  return fnsVisit_ElemFlagsCheckMentioned<[TypeId, TypeId], Pinned<IsOfVisitedFile>>(
    self,
    visitor,
    fnAndFnVisit_TypesTypeIdTypesTypeIdIsOfVisitedFile2,
  );
}

function fnsVisit_SigParamIsBound2(self: Lasting<SigParam[]>, visitor: Pinned<IsBound>): void {
  return fnsVisit_AtomAtomMentionsOwn<SigParam, Pinned<IsBound>>(self, visitor, sigParamVisit_IsBound);
}

function rankingPlain_PropId(ranking: Pinned<Ranking>, value: PropId): void {
  return ranking.plain<PropId>(value, u32Hash, u32Hash2);
}

function sigParamVisit_Ranking(sigParam: SigParam, visitor: Pinned<Ranking>): void {
  return sigParam.visit_2(visitor, rankingPlain_Bool, fnAndFnVisit_FileIdParamIdRanking2);
}

function keyWriterPlain_PropId(keyWriter: Pinned<KeyWriter>, value: PropId): void {
  return keyWriter.plain<PropId>(value, u32Hash2);
}

function sigParamVisit_KeyWriter(sigParam: SigParam, visitor: Pinned<KeyWriter>): void {
  return sigParam.visit_2(visitor, keyWriterPlain_Bool, fnAndFnVisit_FileIdParamIdKeyWriter2);
}

function fnAndFnVisit_FileIdFnIdIsBound2(self: [FileId, FnId], visitor: Pinned<IsBound>): void {
  return fnAndFnVisit_FileIdFnIdCheckMentioned<FileId, FnId, Pinned<IsBound>>(self, visitor, fileIdVisit);
}

function optionVisit_SigIdIsBound2(self: SigId | null, visitor: Pinned<IsBound>): void {
  return optionVisit2<SigId, Pinned<IsBound>>(self, visitor, sigIdVisit);
}

function fnAndFnVisit_AtomAtomHashMapHashMapTypesTypeIdTypesTypeId2nj25p2(
  self: [SemaAtom, Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>],
  visitor: Pinned<IsBound>,
): void {
  "use inline";
  return fnAndFnVisit_AtomAtomHashMapHashMapTypesTypeIdTypesTypeId2nj25p<
    SemaAtom,
    Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>,
    Pinned<IsBound>
  >(self, visitor, hashMapVisit);
}

function fnsVisit_TypesTypeIdIsOfVisitedFile2(self: Lasting<TypeId[]>, visitor: Pinned<IsOfVisitedFile>): void {
  return fnsVisit_ElemFlagsCheckMentioned<TypeId, Pinned<IsOfVisitedFile>>(self, visitor, typeIdVisit);
}

function fnAndFnVisit_SymTypesTypeIdKeyWriter2(self: [Sym, TypeId], visitor: Pinned<KeyWriter>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<Sym, TypeId, Pinned<KeyWriter>>(self, visitor, symVisit_KeyWriter, typeIdVisit);
}

function rankingPlain_U128(ranking: Pinned<Ranking>, value: Wide): void {
  return ranking.plain<Wide>(value, u128Hash, u128Hash);
}

function rankingPlain_U32(ranking: Pinned<Ranking>, value: u32): void {
  return ranking.plain<u32>(value, u32Hash, u32Hash2);
}

function fnAndFnVisit_FileIdMemberIdRanking2(self: [FileId, MemberId], visitor: Pinned<Ranking>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<FileId, MemberId, Pinned<Ranking>>(self, visitor, fileIdVisit, memberIdVisit_Ranking2);
}

function rankingPlain_FnId(ranking: Pinned<Ranking>, value: FnId): void {
  return ranking.plain<FnId>(value, u32Hash, u32Hash2);
}

function fnAndFnVisit_SymTypesTypeIdRanking2(self: [Sym, TypeId], visitor: Pinned<Ranking>): void {
  "use inline";
  return fnAndFnVisit_MapperIdMapperIdIsBound<Sym, TypeId, Pinned<Ranking>>(self, visitor, symVisit_Ranking, typeIdVisit);
}

function fnAndFnVisit_SymTypesTypeIdTypesMentionedFalse2(self: [Sym, TypeId], visitor: Pinned<Mentioned>): void {
  return fnAndFnVisit_AtomAtomHashMapHashMapTypesTypeIdTypesTypeId2nj25p<Sym, TypeId, Pinned<Mentioned>>(self, visitor, typeIdVisit);
}

function optionVisit_FileIdAndU32AndExprIdIsBound2(self: [FileId, u32, ExprId] | null, visitor: Pinned<IsBound>): void {
  "use inline";
  return optionVisit2<[FileId, u32, ExprId], Pinned<IsBound>>(self, visitor, fnAndFnAndFnVisit_FileIdU32ExprIdCheckMentioned);
}

function optionVisit_SymIsBound2(self: Sym | null, visitor: Pinned<IsBound>): void {
  return optionVisit2<Sym, Pinned<IsBound>>(self, visitor, ownVisit);
}

function optionVisit_TypesTypeIdAndTypesTypeIdIsBound2(self: [TypeId, TypeId] | null, visitor: Pinned<IsBound>): void {
  return optionVisit<[TypeId, TypeId], Pinned<IsBound>>(self, visitor, fnAndFnVisit_TypesTypeIdTypesTypeIdIsBound2);
}

function optionVisit_FileIdAndU32IsBound2(self: [FileId, u32] | null, visitor: Pinned<IsBound>): void {
  return optionVisit2<[FileId, u32], Pinned<IsBound>>(self, visitor, fnAndFnVisit_FileIdFnIdIsBound2);
}

function fnsVisit_FileIdAndFnIdIsBound2(self: Lasting<[FileId, FnId][]>, visitor: Pinned<IsBound>): void {
  return fnsVisit_ElemFlagsCheckMentioned<[FileId, FnId], Pinned<IsBound>>(self, visitor, fnAndFnVisit_FileIdFnIdIsBound2);
}

function fnsVisit_IndexInfoIsBound2(self: Lasting<IndexInfo[]>, visitor: Pinned<IsBound>): void {
  return fnsVisit_AtomAtomMentionsOwn<IndexInfo, Pinned<IsBound>>(self, visitor, indexInfoVisit_IsBound);
}

function fnAndFnVisit_TypesTypeIdTypesTypeIdMentionsOwn2(self: [TypeId, TypeId], visitor: Pinned<MentionsOwn>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<TypeId, TypeId, Pinned<MentionsOwn>>(self, visitor, typeIdVisit, typeIdVisit);
}

function instantiationKeyVisit_IsBound(instantiationKey: InstantiationKey, visitor: Pinned<IsBound>): void {
  return instantiationKey.visit(visitor, optionVisit_SymAndTypesTypeIdIsBound2);
}

function optionVisit_SymAndTypesTypeIdMentionsOwn2(self: [Sym, TypeId] | null, visitor: Pinned<MentionsOwn>): void {
  return optionVisit<[Sym, TypeId], Pinned<MentionsOwn>>(self, visitor, fnAndFnVisit_SymTypesTypeIdMentionsOwn2);
}

function optionVisit_FileIdAndMemberIdCheckMentioned2(self: [FileId, MemberId] | null, visitor: Pinned<Check_Mentioned>): void {
  return optionVisit<[FileId, MemberId], Pinned<Check_Mentioned>>(self, visitor, fnAndFnVisit_FileIdFnIdCheckMentioned2);
}

function fnsVisit_ElemFlagsIsOfVisitedFile2(self: Lasting<Wide[]>, visitor: Pinned<IsOfVisitedFile>): void {
  return fnsVisit_AtomAtomMentionsOwn<Wide, Pinned<IsOfVisitedFile>>(self, visitor, elemFlagsVisit);
}

function optionVisit_FileIdAndU32AndExprIdIsOfVisitedFile2(self: [FileId, u32, ExprId] | null, visitor: Pinned<IsOfVisitedFile>): void {
  "use inline";
  return optionVisit2<[FileId, u32, ExprId], Pinned<IsOfVisitedFile>>(self, visitor, fnAndFnAndFnVisit_FileIdU32ExprIdCheckMentioned);
}

function optionVisit_SymIsOfVisitedFile2(self: Sym | null, visitor: Pinned<IsOfVisitedFile>): void {
  return optionVisit2<Sym, Pinned<IsOfVisitedFile>>(self, visitor, ownVisit);
}

function optionVisit_TypesTypeIdAndTypesTypeIdIsOfVisitedFile2(self: [TypeId, TypeId] | null, visitor: Pinned<IsOfVisitedFile>): void {
  return optionVisit2<[TypeId, TypeId], Pinned<IsOfVisitedFile>>(self, visitor, fnAndFnVisit_TypesTypeIdTypesTypeIdIsOfVisitedFile2);
}

function optionVisit_FileIdAndU32IsOfVisitedFile2(self: [FileId, u32] | null, visitor: Pinned<IsOfVisitedFile>): void {
  return optionVisit2<[FileId, u32], Pinned<IsOfVisitedFile>>(self, visitor, fnAndFnVisit_FileIdFnIdIsOfVisitedFile2);
}

function fnsVisit_FileIdAndFnIdIsOfVisitedFile2(self: Lasting<[FileId, FnId][]>, visitor: Pinned<IsOfVisitedFile>): void {
  return fnsVisit_ElemFlagsCheckMentioned<[FileId, FnId], Pinned<IsOfVisitedFile>>(self, visitor, fnAndFnVisit_FileIdFnIdIsOfVisitedFile2);
}

function fnsVisit_IndexInfoIsOfVisitedFile2(self: Lasting<IndexInfo[]>, visitor: Pinned<IsOfVisitedFile>): void {
  return fnsVisit_AtomAtomMentionsOwn<IndexInfo, Pinned<IsOfVisitedFile>>(self, visitor, indexInfoVisit_IsOfVisitedFile);
}

function provenanceVisit_IsOfVisitedFile(provenance: Pinned<Provenance>, visitor: Pinned<IsOfVisitedFile>): void {
  return provenance.visit(
    visitor,
    fnAndFnVisit_SymBoxTypesTypeIdsIsOfVisitedFile2,
    fnsVisit_TypesTypeIdIsOfVisitedFile2,
    instantiationKeyVisit_IsOfVisitedFile,
  );
}

function elemFlagsVisit_KeyWriter2(elemFlags: Wide, visitor: Pinned<KeyWriter>): void {
  return elemFlagsVisit2<Pinned<KeyWriter>>(elemFlags, visitor, keyWriterPlain_U128, keyWriterPlain_U32);
}

function typesPropVisit_KeyWriter(typesProp: Pinned<Prop>, visitor: Pinned<KeyWriter>): void {
  "use inline";
  return typesProp.visit_2(visitor, OfKeyWriter2, OfKeyWriter5, fnsVisit_TypesPropKeyWriter2, keyWriterPlain_SymbolId);
}

function indexInfoVisit_KeyWriter(indexInfo: IndexInfo, visitor: Pinned<KeyWriter>): void {
  return indexInfo.visit_2(visitor, keyWriterPlain_Bool, fnAndFnVisit_FileIdMemberIdKeyWriter2);
}

function fnIdVisit_KeyWriter2(fnId: FnId, visitor: Pinned<KeyWriter>): void {
  return fnIdVisit<Pinned<KeyWriter>>(fnId, visitor, keyWriterPlain_FnId);
}

function optionVisit_ArenaBoxProvenanceIsBound2(self: Pinned<Provenance> | null, visitor: Pinned<IsBound>): void {
  return optionVisit2<Pinned<Provenance>, Pinned<IsBound>>(self, visitor, provenanceVisit_IsBound);
}

function provenanceVisit_MentionsOwn(provenance: Pinned<Provenance>, visitor: Pinned<MentionsOwn>): void {
  return provenance.visit(
    visitor,
    fnAndFnVisit_SymArenaBoxTypesTypeIdsMentionsOwn2,
    fnsVisit_TypesTypeIdMentionsOwn2,
    instantiationKeyVisit_MentionsOwn,
  );
}

function sigParamVisit_IsBound(sigParam: SigParam, visitor: Pinned<IsBound>): void {
  return sigParam.visit(visitor, optionVisit_FileIdAndParamIdIsBound2);
}

function optionVisit_FileIdAndParamIdIsOfVisitedFile2(self: [FileId, ParamId] | null, visitor: Pinned<IsOfVisitedFile>): void {
  return optionVisit2<[FileId, ParamId], Pinned<IsOfVisitedFile>>(self, visitor, fnAndFnVisit_FileIdFnIdIsOfVisitedFile2);
}

function fnAndFnVisit_TypesTypeIdTypesTypeIdIsOfVisitedFile2(self: [TypeId, TypeId], visitor: Pinned<IsOfVisitedFile>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<TypeId, TypeId, Pinned<IsOfVisitedFile>>(self, visitor, typeIdVisit, typeIdVisit);
}

function fnAndFnVisit_FileIdParamIdRanking2(self: [FileId, ParamId], visitor: Pinned<Ranking>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<FileId, ParamId, Pinned<Ranking>>(self, visitor, fileIdVisit, paramIdVisit_Ranking2);
}

function fnAndFnVisit_FileIdParamIdKeyWriter2(self: [FileId, ParamId], visitor: Pinned<KeyWriter>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<FileId, ParamId, Pinned<KeyWriter>>(self, visitor, fileIdVisit, paramIdVisit_KeyWriter2);
}

function fnAndFnVisit_SymBoxTypesTypeIdsIsBound2(self: [Sym, Lasting<TypeId[]>], visitor: Pinned<IsBound>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<Sym, Lasting<TypeId[]>, Pinned<IsBound>>(self, visitor, ownVisit, fnsVisit_TypesTypeIdIsBound2);
}

function fnAndFnVisit_SymBoxTypesTypeIdsIsOfVisitedFile2(self: [Sym, Lasting<TypeId[]>], visitor: Pinned<IsOfVisitedFile>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<Sym, Lasting<TypeId[]>, Pinned<IsOfVisitedFile>>(
    self,
    visitor,
    ownVisit,
    fnsVisit_TypesTypeIdIsOfVisitedFile2,
  );
}

function memberIdVisit_Ranking2(memberId: MemberId, visitor: Pinned<Ranking>): void {
  return memberIdVisit<Pinned<Ranking>>(memberId, visitor, rankingPlain_MemberId);
}

function optionVisit_SymAndTypesTypeIdIsBound2(self: [Sym, TypeId] | null, visitor: Pinned<IsBound>): void {
  return optionVisit<[Sym, TypeId], Pinned<IsBound>>(self, visitor, fnAndFnVisit_SymTypesTypeIdIsBound2);
}

function fnAndFnVisit_SymTypesTypeIdMentionsOwn2(self: [Sym, TypeId], visitor: Pinned<MentionsOwn>): void {
  return fnAndFnVisit_AtomAtomHashMapHashMapTypesTypeIdTypesTypeId2nj25p<Sym, TypeId, Pinned<MentionsOwn>>(self, visitor, typeIdVisit);
}

function indexInfoVisit_IsOfVisitedFile(indexInfo: IndexInfo, visitor: Pinned<IsOfVisitedFile>): void {
  return indexInfo.visit(visitor, optionVisit_FileIdAndMemberIdIsOfVisitedFile2);
}

function instantiationKeyVisit_IsOfVisitedFile(instantiationKey: InstantiationKey, visitor: Pinned<IsOfVisitedFile>): void {
  return instantiationKey.visit(visitor, optionVisit_SymAndTypesTypeIdIsOfVisitedFile2);
}

function keyWriterPlain_U128(keyWriter: Pinned<KeyWriter>, value: Wide): void {
  return keyWriter.plain<Wide>(value, u128Hash);
}

function keyWriterPlain_U32(keyWriter: Pinned<KeyWriter>, value: u32): void {
  return keyWriter.plain<u32>(value, u32Hash2);
}

function fnAndFnVisit_FileIdMemberIdKeyWriter2(self: [FileId, MemberId], visitor: Pinned<KeyWriter>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<FileId, MemberId, Pinned<KeyWriter>>(self, visitor, fileIdVisit, memberIdVisit_KeyWriter2);
}

function keyWriterPlain_FnId(keyWriter: Pinned<KeyWriter>, value: FnId): void {
  return keyWriter.plain<FnId>(value, u32Hash2);
}

function provenanceVisit_IsBound(provenance: Pinned<Provenance>, visitor: Pinned<IsBound>): void {
  return provenance.visit(visitor, fnAndFnVisit_SymBoxTypesTypeIdsIsBound2, fnsVisit_TypesTypeIdIsBound2, instantiationKeyVisit_IsBound);
}

function fnAndFnVisit_SymArenaBoxTypesTypeIdsMentionsOwn2(self: [Sym, Lasting<TypeId[]>], visitor: Pinned<MentionsOwn>): void {
  "use inline";
  return fnAndFnVisit_AtomAtomHashMapHashMapTypesTypeIdTypesTypeId2nj25p<Sym, Lasting<TypeId[]>, Pinned<MentionsOwn>>(
    self,
    visitor,
    fnsVisit_TypesTypeIdMentionsOwn2,
  );
}

function optionVisit_FileIdAndParamIdIsBound2(self: [FileId, ParamId] | null, visitor: Pinned<IsBound>): void {
  return optionVisit2<[FileId, ParamId], Pinned<IsBound>>(self, visitor, fnAndFnVisit_FileIdFnIdIsBound2);
}

function paramIdVisit_Ranking2(paramId: ParamId, visitor: Pinned<Ranking>): void {
  return paramIdVisit<Pinned<Ranking>>(paramId, visitor, rankingPlain_ParamId);
}

function paramIdVisit_KeyWriter2(paramId: ParamId, visitor: Pinned<KeyWriter>): void {
  return paramIdVisit<Pinned<KeyWriter>>(paramId, visitor, keyWriterPlain_ParamId);
}

function fnAndFnVisit_SymTypesTypeIdIsBound2(self: [Sym, TypeId], visitor: Pinned<IsBound>): void {
  "use inline";
  return fnAndFnVisit_MapperIdMapperIdIsBound<Sym, TypeId, Pinned<IsBound>>(self, visitor, ownVisit, typeIdVisit);
}

function optionVisit_FileIdAndMemberIdIsOfVisitedFile2(self: [FileId, MemberId] | null, visitor: Pinned<IsOfVisitedFile>): void {
  return optionVisit2<[FileId, MemberId], Pinned<IsOfVisitedFile>>(self, visitor, fnAndFnVisit_FileIdFnIdIsOfVisitedFile2);
}

function optionVisit_SymAndTypesTypeIdIsOfVisitedFile2(self: [Sym, TypeId] | null, visitor: Pinned<IsOfVisitedFile>): void {
  return optionVisit2<[Sym, TypeId], Pinned<IsOfVisitedFile>>(self, visitor, fnAndFnVisit_SymTypesTypeIdIsOfVisitedFile2);
}

function memberIdVisit_KeyWriter2(memberId: MemberId, visitor: Pinned<KeyWriter>): void {
  return memberIdVisit<Pinned<KeyWriter>>(memberId, visitor, keyWriterPlain_MemberId);
}

function rankingPlain_ParamId(ranking: Pinned<Ranking>, value: ParamId): void {
  return ranking.plain<ParamId>(value, u32Hash, u32Hash2);
}

function keyWriterPlain_ParamId(keyWriter: Pinned<KeyWriter>, value: ParamId): void {
  return keyWriter.plain<ParamId>(value, u32Hash2);
}

function fnAndFnVisit_SymTypesTypeIdIsOfVisitedFile2(self: [Sym, TypeId], visitor: Pinned<IsOfVisitedFile>): void {
  "use inline";
  return fnAndFnVisit_FileIdFnIdKeyWriter<Sym, TypeId, Pinned<IsOfVisitedFile>>(self, visitor, ownVisit, typeIdVisit);
}
