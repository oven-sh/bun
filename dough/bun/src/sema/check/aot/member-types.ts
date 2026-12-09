"use on demand";
"use among threads";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { checkerUnion, filter, intersection, symbolOfIdentifier, typeOfSymbol } from "../../../ahead.ts";
import { memberTrust } from "../../../model/sema/check/aot/queries.ts";
import { type SemaAtom, SymbolNameKind } from "../../atom.ts";
import { type Decl, DeclKind, MemberOwnerKind, PatParentKind } from "../../bind/index.ts";
import {
  GaveUp,
  IndexKey,
  IndexSignature,
  type MemberName,
  MemberNameKind,
  ObjectMember,
  ObjectMemberKind,
  PositionTypes,
  ThrownGaveUp,
  type WrittenType,
  WrittenTypeKind,
  writtenTypeAndThen,
  writtenTypeFromResult,
} from "./answers.ts";
import type { Queries } from "./inferred-from-use.ts";
import { ask, askWritten, canonicalSymbol, files, noteInferredMember, resolved } from "./queries.ts";
import { fileTrust, isTypeFunctionFile, trustIsTrusted } from "./trust.ts";
import { mentionsUntrustedAlias, writtenForm } from "./written-type.ts";
import { typeFromNode } from "../decl.ts";
import { atoms, checkerBound, checkerHir, data, isStackLow, isUnion, parts } from "../index.ts";
import { instantiate } from "../instantiate.ts";
import { mappedDecl, syntheticOrigin } from "../mapped.ts";
import { isAssignable, mappedModifiersType, mappedNameType, mappedOrigin, mappedTypeParam } from "../relate.ts";
import { applicableIndexInfo, declarationsOfProperty, membersForIndexInfos, propertyNameOfType, typeOfProp } from "../shape.ts";
import {
  type ExprId,
  ExprKindTag,
  MemberKind,
  TYPE_NODE_ID_NONE,
  type TypeNodeId,
  VarKind,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeNodeIdSome,
} from "../../hir.ts";
import type { FileId, Sym } from "../../program.ts";
import {
  COMPONENTS_ID_NONE,
  type IndexInfo,
  MAPPER_ID_IDENTITY,
  type MapperId,
  PROP_FLAGS_ACCESSOR,
  PROP_FLAGS_METHOD,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_READONLY,
  PROP_FLAGS_WRITE_ONLY,
  type Prop,
  type PropFlags,
  PropSourceKind,
  TYPE_ID_NEVER,
  TYPE_ID_NUMBER,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_UNDEFINED,
  TypeDataKind,
  type TypeId,
  UniqueSymbolDeclarationKind,
  typeIdIsNever,
  typeIdIsUndefined,
} from "../../types.ts";
import { listDeref } from "../../util.ts";

const enum AnnotationKind {
  Node,
  Signature,
  Missing,
}
type Annotation =
  | { readonly kind: AnnotationKind.Node; readonly value: TypeNodeId }
  | { readonly kind: AnnotationKind.Signature }
  | { readonly kind: AnnotationKind.Missing };

class AnnotatedDeclaration implements Value {
  constructor(
    readonly file: FileId,
    readonly decl: Decl,
    readonly node: TypeNodeId,
  ) {}
}

class WrittenParts implements Value {
  constructor(
    readonly types: Inline<Pinned<Vec<TypeId>>>,
    public gaveUp: GaveUp | null,
    public hasUnwritten: boolean,
  ) {}

  static default(): WrittenParts {
    return new WrittenParts(new Vec<u32>(64), null, false);
  }

  add(this: Pinned<WrittenParts>, part: WrittenType): void {
    switch (part.kind) {
      case WrittenTypeKind.Written: {
        const ty = part.value;
        this.types.push(ty);
        return;
      }
      case WrittenTypeKind.Unwritten:
        this.hasUnwritten = true;
        return;
      case WrittenTypeKind.GaveUp: {
        const reason = part.value;
        if (this.gaveUp === null) this.gaveUp = reason;
        return;
      }
    }
  }

  isEveryPartWritten(this: Pinned<WrittenParts>): boolean {
    "use inline";
    return this.types.length !== 0 && !this.hasUnwritten && this.gaveUp === null;
  }

  stateWithoutType(this: Pinned<WrittenParts>): WrittenType {
    "use inline";
    const gaveUp = this.gaveUp;
    return gaveUp !== null ? { kind: WrittenTypeKind.GaveUp, value: gaveUp } : { kind: WrittenTypeKind.Unwritten };
  }
}

function writtenAsChecked(written: WrittenType, checked: TypeId | ThrownGaveUp): WrittenType {
  if (written.kind === WrittenTypeKind.Written && !(checked instanceof ThrownGaveUp)) {
    const form = written.value;
    if (form !== checked) return { kind: WrittenTypeKind.Unwritten };
  }
  if (written.kind === WrittenTypeKind.Written && checked instanceof ThrownGaveUp) {
    const reason = checked.error;
    return { kind: WrittenTypeKind.GaveUp, value: reason };
  }
  return written;
}

function memberKind(flags: PropFlags): ObjectMemberKind {
  "use inline";
  if ((flags & PROP_FLAGS_METHOD) !== 0) return ObjectMemberKind.Method;
  if ((flags & PROP_FLAGS_ACCESSOR) === 0) return ObjectMemberKind.Field;
  if ((flags & PROP_FLAGS_WRITE_ONLY) !== 0) return ObjectMemberKind.Setter;
  if ((flags & PROP_FLAGS_READONLY) !== 0) return ObjectMemberKind.Getter;
  return ObjectMemberKind.GetterAndSetter;
}

function indexKey(key: TypeId): IndexKey {
  "use inline";
  if (key === TYPE_ID_STRING) return IndexKey.String;
  if (key === TYPE_ID_NUMBER) return IndexKey.Number;
  if (key === TYPE_ID_SYMBOL) return IndexKey.Symbol;
  return IndexKey.Pattern;
}

export function memberName(self: Pinned<Queries>, name: SemaAtom): MemberName {
  const symbolNameKind = atoms(self.c).symbolNameKind(name);
  if (symbolNameKind !== null && symbolNameKind === SymbolNameKind.Symbol) return { kind: MemberNameKind.Symbol, value: name };
  if (symbolNameKind !== null && symbolNameKind === SymbolNameKind.Private) return { kind: MemberNameKind.Private, value: name };
  return { kind: MemberNameKind.String, value: name };
}

export function symbolMemberName(self: Pinned<Queries>, file: FileId, key: ExprId): SemaAtom | null {
  const kind = checkerHir(self.c, file).exprs[key].kind;
  if (kind.kind !== ExprKindTag.Ident) return null;
  const name = kind.value;
  const named = symbolOfIdentifier(self.c, file, key, name);
  if (named === null) return null;
  const named2: Sym | null = files(self).resolveAliasIfNeeded(named);
  if (named2 === null) return null;
  const ty = typeOfSymbol(self.c, named2);
  const data2 = data(self.c, ty);
  if (!(data2.it.kind === TypeDataKind.UniqueSymbol && data2.it.symbol.kind === UniqueSymbolDeclarationKind.Variable)) return null;
  const variable = data2.it.symbol.value;
  const namesSymbol = canonicalSymbol(self, named2.file, named2.id).equals(canonicalSymbol(self, variable.file, variable.id));
  if (namesSymbol || isConstantWithWrittenType(self, named2)) return propertyNameOfType(self.c, ty);
  return null;
}

/** `const key: typeof symbols.key = symbols.key;` */
function isConstantWithWrittenType(self: Pinned<Queries>, named: Sym): boolean {
  const hir = checkerHir(self.c, named.file);
  const bound = checkerBound(self.c, named.file);
  const decls = bound.symbol(named.id).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Var)) return false;
  const pattern = item.value;
  const boundItem = bound.patParent[pattern];
  if (boundItem.kind !== PatParentKind.Var) return false;
  const declaration = boundItem.value;
  const declaration2 = hir.varDecls[declaration];
  return !hir.isJs && declaration2.kind === VarKind.Const && typeNodeIdIsSome(declaration2.ty);
}

export function memberOfProp(self: Pinned<Queries>, prop: Pinned<Prop>, writtenOuter: MapperId, checkedOuter: MapperId): ObjectMember {
  return new ObjectMember(
    memberName(self, prop.name),
    memberKind(prop.flags),
    typesOfProp(self, prop, writtenOuter, checkedOuter),
    /* isOptional */ (prop.flags & PROP_FLAGS_OPTIONAL) !== 0,
    /* isReadonly */ (prop.flags & PROP_FLAGS_READONLY) !== 0,
  );
}

function typesOfProp(self: Pinned<Queries>, prop: Pinned<Prop>, writtenOuter: MapperId, checkedOuter: MapperId): PositionTypes {
  const written = askWritten(self, queries => writtenOfProp(queries, prop, writtenOuter));
  let checked: TypeId | ThrownGaveUp;
  {
    const result = ask<TypeId | ThrownGaveUp>(self, queries => {
      const withoutOptionalUndefined = typeWithoutOptionalUndefined(queries, prop, checkedOuter);
      if (withoutOptionalUndefined instanceof ThrownGaveUp) return withoutOptionalUndefined;
      return withoutOptionalUndefined;
    });
    checked = result;
  }
  return new PositionTypes(written, checked);
}

export function indexSignature(
  self: Pinned<Queries>,
  owner: TypeId,
  info: IndexInfo,
  writtenMapper: MapperId,
  checkedMapper: MapperId,
): IndexSignature {
  const key = indexKey(info.key);
  const written = askWritten(self, queries => writtenOfIndexInfo(queries, owner, info, writtenMapper));
  let checked: TypeId | ThrownGaveUp;
  {
    const result = ask<TypeId | ThrownGaveUp>(self, queries => {
      const valueType = indexValueType(queries, info, checkedMapper);
      if (valueType instanceof ThrownGaveUp) return valueType;
      return valueType;
    });
    checked = result;
  }
  return new IndexSignature(key, new PositionTypes(written, checked));
}

function writtenOfIndexInfo(self: Pinned<Queries>, owner: TypeId, info: IndexInfo, mapper: MapperId): WrittenType {
  if (isStackLow(self.c)) return { kind: WrittenTypeKind.GaveUp, value: GaveUp.Unresolved };
  const declaration = info.declaration;
  if (declaration === null) {
    if (info.components !== COMPONENTS_ID_NONE) return { kind: WrittenTypeKind.Unwritten };
    return writtenOfMappedMember(
      self,
      owner,
      (queries, modifiersType) => writtenOfIndexKey(queries, modifiersType, info.key),
      queries2 => {
        const result = indexValueType(queries2, info, mapper);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      },
    );
  }
  const [file, member] = declaration;
  const node = checkerHir(self.c, file).members[member].ty;
  if (!trustIsTrusted(fileTrust(self, file)) || typeNodeIdIsNone(node)) return { kind: WrittenTypeKind.Unwritten };
  const form = writtenForm(self, file, node);
  if (form instanceof ThrownGaveUp) {
    const reason = form.error;
    return { kind: WrittenTypeKind.GaveUp, value: reason };
  }
  if (form === typeFromNode(self.c, file, node)) return writtenTypeFromResult(indexValueType(self, info, mapper));
  const ty = instantiate(self.c, form, mapper);
  return writtenTypeFromResult(resolved(self, ty));
}

function writtenOfIndexKey(self: Pinned<Queries>, owner: TypeId, key: TypeId): WrittenType {
  const members = membersForIndexInfos(self.c, owner);
  if (members === null) return { kind: WrittenTypeKind.Unwritten };
  const info = applicableIndexInfo(self.c, members, key);
  if (info === null) return { kind: WrittenTypeKind.Unwritten };
  const written = writtenOfIndexInfo(self, owner, info, MAPPER_ID_IDENTITY);
  return writtenAsChecked(written, indexValueType(self, info, MAPPER_ID_IDENTITY));
}

function indexValueType(self: Pinned<Queries>, info: IndexInfo, mapper: MapperId): TypeId | ThrownGaveUp {
  "use inline";
  const ty = instantiate(self.c, info.value, mapper);
  const result = resolved(self, ty);
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

function writtenOfMappedMember(
  self: Pinned<Queries>,
  mapped: TypeId,
  writtenOfOrigin: (a: Pinned<Queries>, b: TypeId) => WrittenType,
  computeType: (a: Pinned<Queries>) => TypeId | ThrownGaveUp,
): WrittenType {
  const origin = mappedOrigin(self.c, mapped);
  if (origin === null) return { kind: WrittenTypeKind.Unwritten };
  const [file, node] = origin;
  const template = mappedDecl(self.c, file, node).ty;
  const isTemplateTrusted = isTypeFunctionFile(self, file) && (typeNodeIdIsNone(template) || !mentionsUntrustedAlias(self, file, template));
  if (!isTemplateTrusted) return { kind: WrittenTypeKind.Unwritten };
  const modifiersType = mappedModifiersType(self.c, mapped);
  if (modifiersType === null) return writtenTypeFromResult(computeType(self));
  if (hasRemappingNameType(self, mapped)) return { kind: WrittenTypeKind.Unwritten };
  return writtenTypeAndThen(writtenOfOrigin(self, modifiersType), given => {
    const result = computeType(self);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  });
}

function hasRemappingNameType(self: Pinned<Queries>, mapped: TypeId): boolean {
  const nameType = mappedNameType(self.c, mapped);
  if (nameType === null) return false;
  const key = mappedTypeParam(self.c, mapped);
  return !isAssignable(self.c, nameType, key);
}

function writtenOfMappedProp(self: Pinned<Queries>, mapped: TypeId, prop: Pinned<Prop>, outer: MapperId): WrittenType {
  return writtenOfMappedMember(
    self,
    mapped,
    (queries, given) => {
      const origin = syntheticOrigin(queries.c, mapped, prop);
      if (origin !== null) return writtenOfSource(queries, origin);
      return { kind: WrittenTypeKind.Unwritten };
    },
    queries => {
      const result = typeWithoutOptionalUndefined(queries, prop, outer);
      if (result instanceof ThrownGaveUp) return result;
      return result;
    },
  );
}

function writtenOfProp(self: Pinned<Queries>, prop: Pinned<Prop>, outer: MapperId): WrittenType {
  if (isStackLow(self.c)) return { kind: WrittenTypeKind.GaveUp, value: GaveUp.Unresolved };
  const source = prop.source;
  switch (source.kind) {
    case PropSourceKind.Type:
      return { kind: WrittenTypeKind.Unwritten };
    case PropSourceKind.Literal:
    case PropSourceKind.ReverseMapped:
      noteInferredMember(self);
      return { kind: WrittenTypeKind.Unwritten };
    case PropSourceKind.Symbol: {
      const symbol = source.value;
      return writtenOfSymbol(self, prop, symbol, outer);
    }
    case PropSourceKind.Intersected: {
      const whole = source.first;
      const parts = source.second;
      return writtenOfParts(self, prop, whole, parts, outer);
    }
    case PropSourceKind.Mapped: {
      const mapped = source.first;
      return writtenOfMappedProp(self, mapped, prop, outer);
    }
    case PropSourceKind.Copy: {
      const declared = source.second;
      return writtenOfCopy(self, prop, declared, outer);
    }
  }
}

function writtenOfSource(self: Pinned<Queries>, source: Pinned<Prop>): WrittenType {
  const written2 = writtenOfProp(self, source, MAPPER_ID_IDENTITY);
  if (written2.kind !== WrittenTypeKind.Written) return written2;
  const form = written2.value;
  const written = instantiateForm(self, source, form, MAPPER_ID_IDENTITY);
  const checked = typeWithoutOptionalUndefined(self, source, MAPPER_ID_IDENTITY);
  return writtenAsChecked(written, checked);
}

function writtenOfCopy(self: Pinned<Queries>, prop: Pinned<Prop>, declared: Lasting<Pinned<Prop>[]>, outer: MapperId): WrittenType {
  const sources = pinned(WrittenParts.default());
  for (const source of declared) sources.add(writtenOfSource(self, source));
  if (!sources.isEveryPartWritten()) return sources.stateWithoutType();
  const checked = typeWithoutOptionalUndefined(self, prop, outer);
  if (checked instanceof ThrownGaveUp) {
    const reason = checked.error;
    return { kind: WrittenTypeKind.GaveUp, value: reason };
  }
  if (checkerUnion(self.c, sources.types.all()) === checked) return { kind: WrittenTypeKind.Written, value: checked };
  return { kind: WrittenTypeKind.Unwritten };
}

function writtenOfParts(
  self: Pinned<Queries>,
  prop: Pinned<Prop>,
  whole: TypeId,
  parts: Lasting<Pinned<Prop>[]>,
  outer: MapperId,
): WrittenType {
  const written = pinned(WrittenParts.default());
  for (const part of parts) written.add(writtenOfProp(self, part, MAPPER_ID_IDENTITY));
  if (!written.isEveryPartWritten()) return written.stateWithoutType();
  if (isUnion(self.c, whole)) return { kind: WrittenTypeKind.Written, value: checkerUnion(self.c, written.types.all()) };
  const written2: WrittenType = { kind: WrittenTypeKind.Written, value: intersection(self.c, written.types.all()) };
  return writtenAsChecked(written2, typeWithoutOptionalUndefined(self, prop, outer));
}

function writtenOfSymbol(self: Pinned<Queries>, prop: Pinned<Prop>, symbol: Sym, outer: MapperId): WrittenType {
  const declarations = declarationsOfProperty(self.c, symbol);
  let isInferred: boolean = false;
  let isEverySignature: boolean = true;
  let isEveryNode: boolean = true;
  let firstNode: AnnotatedDeclaration | null = null;
  outer2: for (const declaration of listDeref<[FileId, Decl]>(declarations)) {
    const [file, decl] = declaration;
    const annotation = annotationOf(self, file, decl);
    switch (annotation.kind) {
      case AnnotationKind.Node: {
        const node = annotation.value;
        isEverySignature = false;
        if (firstNode === null) firstNode = new AnnotatedDeclaration(file, decl, node);
        break;
      }
      case AnnotationKind.Signature:
        isEveryNode = false;
        break;
      case AnnotationKind.Missing:
        isInferred = true;
        isEverySignature = false;
        isEveryNode = false;
        break outer2;
    }
  }
  if (isInferred) noteInferredMember(self);
  if (!trustIsTrusted(memberTrust(self, declarations))) return { kind: WrittenTypeKind.Unwritten };
  if (isEverySignature) {
    const ty = typeOfProp(self.c, prop, outer);
    return writtenTypeFromResult(resolved(self, ty));
  }
  const kind = memberKind(prop.flags);
  let annotated: AnnotatedDeclaration | null | ThrownGaveUp;
  if (kind === ObjectMemberKind.Field || kind === ObjectMemberKind.Method) annotated = firstNode !== null && isEveryNode ? firstNode : null;
  else annotated = accessorAnnotation(self, listDeref(declarations));
  if (!(!(annotated instanceof ThrownGaveUp) && annotated !== null)) {
    if (!(annotated instanceof ThrownGaveUp) && annotated === null) return { kind: WrittenTypeKind.Unwritten };
    if (!(annotated instanceof ThrownGaveUp)) unreachable();
    const reason = annotated.error;
    return { kind: WrittenTypeKind.GaveUp, value: reason };
  }
  const form = writtenForm(self, annotated.file, annotated.node);
  if (form instanceof ThrownGaveUp) {
    const reason = form.error;
    return { kind: WrittenTypeKind.GaveUp, value: reason };
  }
  if (isClassDeclaration(self, annotated.file, annotated.decl)) return { kind: WrittenTypeKind.Written, value: form };
  if (form === typeFromNode(self.c, annotated.file, annotated.node)) {
    return writtenTypeFromResult(typeWithoutOptionalUndefined(self, prop, outer));
  }
  return instantiateForm(self, prop, form, outer);
}

function instantiateForm(self: Pinned<Queries>, prop: Pinned<Prop>, form: TypeId, outer: MapperId): WrittenType {
  const ty = instantiate(self.c, form, prop.mapper);
  const ty2 = instantiate(self.c, ty, outer);
  const result = resolved(self, ty2);
  if (!(result instanceof ThrownGaveUp)) {
    const ty = result;
    return { kind: WrittenTypeKind.Written, value: withoutOptionalUndefined(self, prop, ty) };
  }
  const reason = result.error;
  return { kind: WrittenTypeKind.GaveUp, value: reason };
}

function accessorAnnotation(self: Pinned<Queries>, declarations: Lasting<[FileId, Decl][]>): AnnotatedDeclaration | null | ThrownGaveUp {
  let getter: AnnotatedDeclaration | null = null;
  let setter: AnnotatedDeclaration | null = null;
  for (const [file, decl] of declarations) {
    const annotation = annotationOf(self, file, decl);
    if (annotation.kind !== AnnotationKind.Node) continue;
    const node = annotation.value;
    const annotated: AnnotatedDeclaration = new AnnotatedDeclaration(file, decl, node);
    const isGetter = decl.kind === DeclKind.Member && checkerHir(self.c, file).members[decl.value].kind === MemberKind.Getter;
    if (isGetter) {
      if (getter === null) getter = annotated;
    } else if (setter === null) {
      setter = annotated;
    }
  }
  if (!(getter !== null && setter !== null)) return getter ?? setter;
  const readType = writtenForm(self, getter.file, getter.node);
  if (readType instanceof ThrownGaveUp) return readType;
  const writeType = writtenForm(self, setter.file, setter.node);
  if (writeType instanceof ThrownGaveUp) return writeType;
  return readType === writeType ? getter : null;
}

function isClassDeclaration(self: Pinned<Queries>, file: FileId, decl: Decl): boolean {
  return (
    decl.kind === DeclKind.ParameterProperty ||
    (decl.kind === DeclKind.Member && checkerBound(self.c, file).memberOwner[decl.value].kind === MemberOwnerKind.Class)
  );
}

function annotationOf(self: Pinned<Queries>, file: FileId, decl: Decl): Annotation {
  const hir = checkerHir(self.c, file);
  let node: TypeNodeId;
  if (decl.kind === DeclKind.Member) {
    const member = decl.value;
    const member2 = hir.members[member];
    switch (member2.kind) {
      case MemberKind.Property:
        node = member2.ty;
        break;
      case MemberKind.Method:
        return { kind: AnnotationKind.Signature };
      case MemberKind.Getter:
        node = hir.fns[member2.func].ret;
        break;
      case MemberKind.Setter:
        node = hir.fns[member2.func].effectiveSetAccessorTypeAnnotationNode(hir);
        break;
      default:
        node = TYPE_NODE_ID_NONE;
    }
  } else if (decl.kind === DeclKind.ParameterProperty) {
    const parameter = decl.value;
    node = hir.params[parameter].ty;
  } else {
    node = TYPE_NODE_ID_NONE;
  }
  const typeNodeId = typeNodeIdSome(node);
  return typeNodeId !== null ? { kind: AnnotationKind.Node, value: typeNodeId } : { kind: AnnotationKind.Missing };
}

function typeWithoutOptionalUndefined(self: Pinned<Queries>, prop: Pinned<Prop>, outer: MapperId): TypeId | ThrownGaveUp {
  "use inline";
  const ty = typeOfProp(self.c, prop, outer);
  const ty2 = resolved(self, ty);
  if (ty2 instanceof ThrownGaveUp) return ty2;
  return withoutOptionalUndefined(self, prop, ty2);
}

function withoutOptionalUndefined(self: Pinned<Queries>, prop: Pinned<Prop>, ty: TypeId): TypeId {
  if ((prop.flags & PROP_FLAGS_OPTIONAL) === 0) return ty;
  const parts2 = parts(self.c, ty);
  let defined: TypeId;
  if (parts2.length === 2) {
    const first = parts2[0];
    const second = parts2[1];
    const firstIsUndefined = typeIdIsUndefined(first);
    const secondIsUndefined = typeIdIsUndefined(second);
    if (!firstIsUndefined && !secondIsUndefined) defined = ty;
    else if (firstIsUndefined && !secondIsUndefined) defined = second;
    else if (!firstIsUndefined && secondIsUndefined) defined = first;
    else defined = TYPE_ID_NEVER;
  } else {
    defined = filter(self.c, ty, (given, member) => !typeIdIsUndefined(member));
  }
  if (typeIdIsNever(defined)) return TYPE_ID_UNDEFINED;
  return defined;
}
