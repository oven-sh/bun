"use on demand";
"use among threads";
import { Vec, isSameList, pinned, roomy } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { checkerUnion, intersection, typeOfExpr, typeOfSymbol } from "../../../ahead.ts";
import type { SemaAtom } from "../../atom.ts";
import {
  IndexSignature,
  type MemberLookup,
  MemberLookupKind,
  MemberNameKind,
  ObjectMember,
  PositionTypes,
  ThrownGaveUp,
  type WrittenType,
  WrittenTypeKind,
} from "./answers.ts";
import type { Queries } from "./inferred-from-use.ts";
import { indexSignature, memberName, memberOfProp } from "./member-types.ts";
import { askWritten, list as queriesList, resolved, typeShape, withoutNullish } from "./queries.ts";
import type { TypeShape } from "./type-shape.ts";
import { declaredType, typeFromNode } from "../decl.ts";
import { reducedApparentType } from "../errors-access.ts";
import { checkerHir, data } from "../index.ts";
import {
  applicableIndexInfo,
  applicableIndexInfoForName,
  checkerMembers,
  getPropertyOfType,
  membersForIndexInfos,
  propertyNameOfType,
  reduced,
  structured,
  typeArguments,
} from "../shape.ts";
import type { ExprId } from "../../hir.ts";
import { MemberKeyKind, fileInMemberKey } from "../../hir/expr-flags.ts";
import type { Sym } from "../../program.ts";
import { type IndexInfo, MAPPER_ID_IDENTITY, type Origin, OriginKind, TypeDataKind, type TypeId, typeIdIsNever } from "../../types.ts";

const RECEIVER_KIND_TABLE: Inline<Lasting<ReceiverKind[]>, 27> = [
  3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 2, 2, 2, 1, 3, 0, 3, 3,
];

const enum ReceiverKind {
  Object,
  Class,
  Container,
  Other,
}

const enum UsesReceiverArguments {
  No,
  Yes,
}

const enum LookupKeyKind {
  Name,
  Type,
}
type LookupKey =
  { readonly kind: LookupKeyKind.Name; readonly value: SemaAtom } | { readonly kind: LookupKeyKind.Type; readonly value: TypeId };

function receiverKind(shape: TypeShape): ReceiverKind {
  return RECEIVER_KIND_TABLE[shape.kind.kind];
}

function lookupWrittenType(lookup: MemberLookup): WrittenType {
  switch (lookup.kind) {
    case MemberLookupKind.Member:
      return lookup.value.types.written;
    case MemberLookupKind.Index:
      return lookup.value.types.written;
    case MemberLookupKind.Absent:
      return { kind: WrittenTypeKind.Unwritten };
  }
}

function replaceWrittenType(lookup: MemberLookup, written: WrittenType): MemberLookup {
  switch (lookup.kind) {
    case MemberLookupKind.Member: {
      const member = lookup.value;
      const types = new PositionTypes(written, member.types.checked);
      return {
        kind: MemberLookupKind.Member,
        value: new ObjectMember(member.name, member.kind, types, member.isOptional, member.isReadonly),
      };
    }
    case MemberLookupKind.Index: {
      const signature = lookup.value;
      const types = new PositionTypes(written, signature.types.checked);
      return { kind: MemberLookupKind.Index, value: new IndexSignature(signature.key, types) };
    }
    case MemberLookupKind.Absent:
      return { kind: MemberLookupKind.Absent };
  }
}

/**
 * The type whose members `ty` has: the declared type of `this`, or what is left of a union whose other members
 * are `never`. `(A | B) & A` is `A | (B & A)`.
 */
export function resolveObjectType(self: Pinned<Queries>, ty: TypeId): TypeId {
  const data2 = data(self.c, ty);
  if (data2.it.kind === TypeDataKind.ThisParam) {
    const symbol = data2.it.value;
    return declaredType(self.c, symbol);
  }
  if (data2.it.kind === TypeDataKind.Union) return reduced(self.c, ty);
  return ty;
}

export function computeObjectMembers(self: Pinned<Queries>, ty: TypeId): Lasting<ObjectMember[]> | ThrownGaveUp {
  const ty2 = resolveObjectType(self, ty);
  const shape = typeShape(self, ty2);
  if (shape instanceof ThrownGaveUp) return shape;
  if (!shape.hasMembers()) return [];
  const members = checkerMembers(self.c, ty2);
  if (members === null) return [];
  const skipsPrivateNames = receiverKind(shape) === ReceiverKind.Object;
  const props = members.resolved.shape.props;
  const list = pinned(roomy<ObjectMember>(props.length));
  for (const prop of props) {
    const isPrivate = memberName(self, prop.name).kind === MemberNameKind.Private;
    if (isPrivate && skipsPrivateNames) continue;
    list.push(memberOfProp(self, prop, members.mapper, members.mapper));
  }
  return queriesList(self, list.all());
}

export function computeIndexSignatures(self: Pinned<Queries>, ty: TypeId): Lasting<IndexSignature[]> | ThrownGaveUp {
  const ty2 = resolveObjectType(self, ty);
  const result = typeShape(self, ty2);
  if (result instanceof ThrownGaveUp) return result;
  if (!result.hasMembers()) return [];
  const members = checkerMembers(self.c, ty2);
  if (members === null) return [];
  const members2 = structured(self.c, members);
  if (members2.indexInfos().length === 0) return [];
  const list = pinned(roomy<IndexSignature>(members2.indexInfos().length));
  for (const info of members2.indexInfos()) {
    if (!info.isEnumNumberIndexInfo) list.push(indexSignature(self, ty2, info, members2.mapper, members2.mapper));
  }
  return queriesList(self, list.all());
}

export function computeFindMember(self: Pinned<Queries>, receiver: TypeId, name: SemaAtom): MemberLookup | ThrownGaveUp {
  const result = lookupMember(self, receiver, name, UsesReceiverArguments.Yes);
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function computeMemberAccess(self: Pinned<Queries>, access: ExprId): MemberLookup | ThrownGaveUp {
  const file = self.file;
  const exprId = fileInMemberKey(checkerHir(self.c, file), access);
  if (exprId === null) return { kind: MemberLookupKind.Absent };
  const [object, key] = exprId;
  const objectType = typeOfExpr(self.c, file, object);
  const receiver = withoutNullish(self, objectType);
  if (receiver instanceof ThrownGaveUp) return receiver;
  if (typeIdIsNever(receiver)) return { kind: MemberLookupKind.Absent };
  if (key.kind === MemberKeyKind.Name || key.kind === MemberKeyKind.PrivateName) {
    const name = key.value;
    const member = lookupMember(self, receiver, name, UsesReceiverArguments.No);
    if (member instanceof ThrownGaveUp) return member;
    return member;
  }
  const index = key.value;
  const computedMember = findComputedMember(self, receiver, index, UsesReceiverArguments.No);
  if (computedMember instanceof ThrownGaveUp) return computedMember;
  return computedMember;
}

function lookupMember(
  self: Pinned<Queries>,
  receiver: TypeId,
  name: SemaAtom,
  arguments_: UsesReceiverArguments,
): MemberLookup | ThrownGaveUp {
  "use inline";
  const receiver2 = resolved(self, receiver);
  if (receiver2 instanceof ThrownGaveUp) return receiver2;
  return findMemberByKey(self, receiver2, { kind: LookupKeyKind.Name, value: name }, arguments_);
}

function findComputedMember(
  self: Pinned<Queries>,
  receiver: TypeId,
  index: ExprId,
  arguments_: UsesReceiverArguments,
): MemberLookup | ThrownGaveUp {
  const shape = typeShape(self, receiver);
  if (shape instanceof ThrownGaveUp) return shape;
  if (receiverKind(shape) === ReceiverKind.Container) return { kind: MemberLookupKind.Absent };
  const file = self.file;
  const name = self.c.literalKey(file, index);
  if (name !== null) {
    const member = lookupMember(self, receiver, name, arguments_);
    if (member instanceof ThrownGaveUp) return member;
    return member;
  }
  const key = typeOfExpr(self.c, file, index);
  const key2 = resolved(self, key);
  if (key2 instanceof ThrownGaveUp) return key2;
  const name2 = propertyNameOfType(self.c, key2);
  if (name2 !== null) {
    const member = lookupMember(self, receiver, name2, arguments_);
    if (member instanceof ThrownGaveUp) return member;
    return member;
  }
  return findMemberByKey(self, receiver, { kind: LookupKeyKind.Type, value: key2 }, arguments_);
}

function findMemberByKey(self: Pinned<Queries>, receiver: TypeId, key: LookupKey, arguments_: UsesReceiverArguments): MemberLookup {
  const found = findMemberInType(self, receiver, key);
  if (arguments_ === UsesReceiverArguments.Yes) return found;
  return removeReceiverArguments(self, found, receiver, key);
}

function findMemberInType(self: Pinned<Queries>, ty: TypeId, key: LookupKey): MemberLookup {
  if (key.kind === LookupKeyKind.Name) {
    const name = key.value;
    const propertyOfType = getPropertyOfType(self.c, ty, name);
    if (propertyOfType !== null) {
      const [prop, mapper] = propertyOfType;
      return { kind: MemberLookupKind.Member, value: memberOfProp(self, prop, mapper, mapper) };
    }
    if (memberName(self, name).kind === MemberNameKind.Private) return { kind: MemberLookupKind.Absent };
  }
  const members = membersForIndexInfos(self.c, ty);
  if (members === null) return { kind: MemberLookupKind.Absent };
  const info =
    key.kind === LookupKeyKind.Name
      ? applicableIndexInfoForName(self.c, members, key.value)
      : applicableIndexInfo(self.c, members, key.value);
  if (info !== null) return indexLookup(self, ty, info);
  return { kind: MemberLookupKind.Absent };
}

function indexLookup(self: Pinned<Queries>, owner: TypeId, info: IndexInfo): MemberLookup {
  "use inline";
  const signature = indexSignature(self, owner, info, MAPPER_ID_IDENTITY, MAPPER_ID_IDENTITY);
  return { kind: MemberLookupKind.Index, value: signature };
}

function removeReceiverArguments(self: Pinned<Queries>, found: MemberLookup, receiver: TypeId, key: LookupKey): MemberLookup {
  "use inline";
  const instantiated = lookupWrittenType(found);
  if (instantiated.kind === WrittenTypeKind.Written) {
    const written = askWritten(self, queries => declaredWrittenType(queries, receiver, key, instantiated));
    return replaceWrittenType(found, written);
  }
  return found;
}

function declaredWrittenType(self: Pinned<Queries>, receiver: TypeId, key: LookupKey, instantiated: WrittenType): WrittenType {
  const apparent = reducedApparentType(self.c, receiver);
  const declared = declaredForm(self, apparent);
  if (declared === null) return { kind: WrittenTypeKind.Unwritten };
  if (declared === apparent) return instantiated;
  const result = resolved(self, declared);
  if (!(result instanceof ThrownGaveUp)) return lookupWrittenType(findMemberInType(self, result, key));
  const reason = result.error;
  return { kind: WrittenTypeKind.GaveUp, value: reason };
}

function declaredForm(self: Pinned<Queries>, ty: TypeId): TypeId | null {
  const data2 = data(self.c, ty);
  switch (data2.it.kind) {
    case TypeDataKind.Ref:
      return referenceDeclaredForm(self, ty, data2.it.target);
    case TypeDataKind.Anon:
      return originDeclaredForm(self, ty, data2.it.origin);
    case TypeDataKind.Union: {
      const parts = data2.it.value;
      const all = parts;
      const forms2 = pinned(new Vec<u32>(64));
      const found = all.every(item => {
        const form = declaredForm(self, item);
        if (form !== null) forms2.push(form);
        return form !== null;
      });
      const forms = found ? forms2 : null;
      if (forms === null) return null;
      return isSameList<u32>(forms.all(), parts, (x, y) => x === y) ? ty : checkerUnion(self.c, forms.all());
    }
    case TypeDataKind.Intersection: {
      const parts = data2.it.value;
      const all = parts;
      const forms = pinned(new Vec<u32>(64));
      for (const item of all) {
        const form = declaredForm(self, item);
        if (form === null) continue;
        forms.push(form);
      }
      if (forms.length === 0) return null;
      return isSameList<u32>(forms.all(), parts, (x, y) => x === y) ? ty : intersection(self.c, forms.all());
    }
    default:
      return null;
  }
}

function referenceDeclaredForm(self: Pinned<Queries>, reference: TypeId, target: Sym): TypeId {
  const declared = declaredType(self.c, target);
  const parameters = typeArguments(self.c, declared);
  const all = typeArguments(self.c, reference);
  if (all.length >= parameters.length && isSameList(subarray(all, 0, parameters.length), parameters, (x, y) => x === y)) return reference;
  return declared;
}

function originDeclaredForm(self: Pinned<Queries>, ty: TypeId, origin: Origin): TypeId {
  if (origin.kind === OriginKind.TypeLiteral || origin.kind === OriginKind.Mapped) {
    const { first: file, second: node } = origin;
    return typeFromNode(self.c, file, node);
  }
  if (origin.kind === OriginKind.ClassStatic || origin.kind === OriginKind.Function) {
    const symbol = origin.value;
    return typeOfSymbol(self.c, symbol);
  }
  return ty;
}
