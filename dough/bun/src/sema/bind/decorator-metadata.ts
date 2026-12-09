"use on demand";
"use among threads";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { int, subarray } from "dough";
import { KNOWN_Object, type SemaAtom } from "../atom.ts";
import {
  type ClassId,
  EMPTY_SPAN,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_REST,
  type FnId,
  type IdList,
  Keyword,
  type MemberId,
  MemberKind,
  type ModifierId,
  ModifierKindTag,
  type NameId,
  PropKeyKind,
  type Span,
  type TypeNodeId,
  TypeNodeKindTag,
  classIdCmp,
  fileInParamModifiers,
  fnIdIsNone,
  fnIdSome,
  modifierIdFrom,
  paramIdFrom,
  typeNodeIdCmp,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import { hasRuntimeMember } from "../hir/runtime-syntax.ts";
import { type FileInInArena, type NodeData, NodeDataKind } from "../node.ts";

const NAME_TABLE: Inline<Lasting<u32[]>, 9> = [32, 36, 37, 33, 38, 30, 40, 39, 42];

export function equalsMetadataReference(metadataReference: MetadataReference, metadataReference2: MetadataReference): boolean {
  switch (metadataReference.kind) {
    case MetadataReferenceKind.TypeName:
      return metadataReference2.kind === MetadataReferenceKind.TypeName && metadataReference.value === metadataReference2.value;
    case MetadataReferenceKind.Global:
      return (
        metadataReference2.kind === MetadataReferenceKind.Global &&
        metadataReference.first === metadataReference2.first &&
        metadataReference.second === metadataReference2.second
      );
  }
}

export const enum MetadataKind {
  None,
  Never,
  Unknown,
  Any,
  Void,
  Null,
  Undefined,
  Function,
  Array,
  Boolean,
  String,
  Object,
  Number,
  BigInt,
  Symbol,
  Promise,
  Name,
  QualifiedName,
}
export type Metadata =
  | { readonly kind: MetadataKind.None }
  | { readonly kind: MetadataKind.Never }
  | { readonly kind: MetadataKind.Unknown }
  | { readonly kind: MetadataKind.Any }
  | { readonly kind: MetadataKind.Void }
  | { readonly kind: MetadataKind.Null }
  | { readonly kind: MetadataKind.Undefined }
  | { readonly kind: MetadataKind.Function }
  | { readonly kind: MetadataKind.Array }
  | { readonly kind: MetadataKind.Boolean }
  | { readonly kind: MetadataKind.String }
  | { readonly kind: MetadataKind.Object }
  | { readonly kind: MetadataKind.Number }
  | { readonly kind: MetadataKind.BigInt }
  | { readonly kind: MetadataKind.Symbol }
  | { readonly kind: MetadataKind.Promise }
  | { readonly kind: MetadataKind.Name; readonly value: TypeNodeId }
  | { readonly kind: MetadataKind.QualifiedName; readonly value: TypeNodeId };

function metadataGlobalCmp(self: MetadataGlobal, other: MetadataGlobal): int {
  return orderOf(self, other);
}

export const enum MetadataGlobal {
  Object,
  String,
  Number,
  Function,
  Boolean,
  Array,
  BigInt,
  Symbol,
  Promise,
}

export function metadataReferenceCmp(self: MetadataReference, other: MetadataReference): int {
  if (self.kind === MetadataReferenceKind.TypeName && other.kind === MetadataReferenceKind.TypeName) {
    const self0 = self.value;
    const arg10 = other.value;
    return typeNodeIdCmp(self0, arg10);
  }
  if (self.kind === MetadataReferenceKind.Global && other.kind === MetadataReferenceKind.Global) {
    const { first: self0, second: self1 } = self;
    const { first: arg10, second: arg11 } = other;
    const cmp = classIdCmp(self0, arg10);
    if (cmp === 0) return metadataGlobalCmp(self1, arg11);
    return cmp;
  }
  return orderOf(self.kind, other.kind);
}

export const enum MetadataReferenceKind {
  TypeName,
  Global,
}
export type MetadataReference =
  | { readonly kind: MetadataReferenceKind.TypeName; readonly value: TypeNodeId }
  | { readonly kind: MetadataReferenceKind.Global; readonly first: ClassId; readonly second: MetadataGlobal };

const enum SerializedMetadataKind {
  Undefined,
  Global,
  GuardedGlobal,
  GuardedName,
  GuardedQualifiedName,
}
type SerializedMetadata =
  | { readonly kind: SerializedMetadataKind.Undefined }
  | { readonly kind: SerializedMetadataKind.Global; readonly value: MetadataGlobal }
  | { readonly kind: SerializedMetadataKind.GuardedGlobal; readonly value: MetadataGlobal }
  | { readonly kind: SerializedMetadataKind.GuardedName; readonly value: TypeNodeId }
  | { readonly kind: SerializedMetadataKind.GuardedQualifiedName; readonly value: TypeNodeId };

export const enum DesignKey {
  Type,
  ParameterTypes,
  ReturnType,
}

export const enum DesignValueKind {
  Type,
  Types,
}
export type DesignValue =
  | { readonly kind: DesignValueKind.Type; readonly value: Metadata }
  | { readonly kind: DesignValueKind.Types; readonly value: Pinned<Vec<Metadata>> };

class VisitedTypeName implements Value {
  constructor(
    readonly annotated: NodeData,
    readonly node: TypeNodeId,
  ) {}
}

const enum MergeKind {
  Union,
  Intersection,
}

const enum StepKind {
  Collect,
  CollectPart,
  Merge,
  SetArray,
  SetIndexedAccess,
  SaveResult,
  ResetResult,
  FinishConditional,
}
type Step =
  | { readonly kind: StepKind.Collect; readonly value: TypeNodeId }
  | { readonly kind: StepKind.CollectPart; readonly first: MergeKind; readonly second: TypeNodeId }
  | { readonly kind: StepKind.Merge; readonly first: MergeKind; readonly second: Metadata }
  | { readonly kind: StepKind.SetArray }
  | { readonly kind: StepKind.SetIndexedAccess }
  | { readonly kind: StepKind.SaveResult }
  | { readonly kind: StepKind.ResetResult }
  | { readonly kind: StepKind.FinishConditional; readonly no: TypeNodeId };

export function metadataGlobalName(self: MetadataGlobal): SemaAtom {
  return NAME_TABLE[self];
}

export function metadataSerialized(self: Metadata): SerializedMetadata {
  switch (self.kind) {
    case MetadataKind.None:
    case MetadataKind.Any:
    case MetadataKind.Unknown:
    case MetadataKind.Object:
      return { kind: SerializedMetadataKind.Global, value: MetadataGlobal.Object };
    case MetadataKind.Never:
    case MetadataKind.Undefined:
    case MetadataKind.Null:
    case MetadataKind.Void:
      return { kind: SerializedMetadataKind.Undefined };
    case MetadataKind.String:
      return { kind: SerializedMetadataKind.Global, value: MetadataGlobal.String };
    case MetadataKind.Number:
      return { kind: SerializedMetadataKind.Global, value: MetadataGlobal.Number };
    case MetadataKind.Function:
      return { kind: SerializedMetadataKind.Global, value: MetadataGlobal.Function };
    case MetadataKind.Boolean:
      return { kind: SerializedMetadataKind.Global, value: MetadataGlobal.Boolean };
    case MetadataKind.Array:
      return { kind: SerializedMetadataKind.Global, value: MetadataGlobal.Array };
    case MetadataKind.Promise:
      return { kind: SerializedMetadataKind.Global, value: MetadataGlobal.Promise };
    case MetadataKind.BigInt:
      return { kind: SerializedMetadataKind.GuardedGlobal, value: MetadataGlobal.BigInt };
    case MetadataKind.Symbol:
      return { kind: SerializedMetadataKind.GuardedGlobal, value: MetadataGlobal.Symbol };
    case MetadataKind.Name: {
      const node = self.value;
      return { kind: SerializedMetadataKind.GuardedName, value: node };
    }
    case MetadataKind.QualifiedName: {
      const node = self.value;
      return { kind: SerializedMetadataKind.GuardedQualifiedName, value: node };
    }
  }
}

export function serializedMetadataGlobals(self: SerializedMetadata): [MetadataGlobal | null, MetadataGlobal | null] {
  switch (self.kind) {
    case SerializedMetadataKind.Undefined:
      return [null, null];
    case SerializedMetadataKind.Global: {
      const global = self.value;
      return [global, null];
    }
    case SerializedMetadataKind.GuardedGlobal: {
      const global = self.value;
      return [global, MetadataGlobal.Object];
    }
    case SerializedMetadataKind.GuardedName:
    case SerializedMetadataKind.GuardedQualifiedName:
      return [MetadataGlobal.Object, null];
  }
}

export function entityNames(hir: Pinned<FileInInArena>, node: TypeNodeId): Span<NameId> {
  "use inline";
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Ref) return EMPTY_SPAN;
  return kind.name;
}

export function isLegacyDecoratedMember(hir: Pinned<FileInInArena>, member: MemberId): boolean {
  return isDecoratableMember(hir, member) && (hasDecorators(hir, hir.members[member].modifiers) || hasParameterDecorator(hir, member));
}

export function isFieldMovedByLegacyDecorators(hir: Pinned<FileInInArena>, member: MemberId): boolean {
  "use inline";
  const node = hir.members[member];
  return node.kind === MemberKind.Property && (node.flags & FLAGS_ACCESSOR) === 0 && isLegacyDecoratedMember(hir, member);
}

export function hasDecorators(hir: Pinned<FileInInArena>, modifiers: Span<ModifierId>): boolean {
  const from = modifiers.start;
  const end = (modifiers.start + modifiers.len) >>> 0;
  return anyFrom(from, end, i => {
    const modifier = modifierIdFrom(i);
    return hir.modifiers[modifier].kind.kind === ModifierKindTag.Decorator;
  });
}

export function isDecoratableMember(hir: Pinned<FileInInArena>, member: MemberId): boolean {
  "use inline";
  const node = hir.members[member];
  return node.key.kind !== PropKeyKind.Private && node.kind !== MemberKind.StaticBlock && hasRuntimeMember(hir, member);
}

export function hasParameterDecorator(hir: Pinned<FileInInArena>, member: MemberId): boolean {
  const node = hir.members[member];
  const kind = node.kind;
  if (kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter || kind === MemberKind.Constructor) {
    const fnId = fnIdSome(node.func);
    const parameters = fnId !== null ? hir.fns[fnId].params : EMPTY_SPAN;
    const from = parameters.start;
    const end = (parameters.start + parameters.len) >>> 0;
    return anyFrom(from, end, i => hasDecorators(hir, fileInParamModifiers(hir, paramIdFrom(i))));
  }
  return false;
}

export function firstName(hir: Pinned<FileInInArena>, node: TypeNodeId): SemaAtom | null {
  const names = entityNames(hir, node);
  const range = names.range();
  const names2 = hir.names;
  const [rangeFrom, to] = range;
  return rangeFrom < to ? names2[rangeFrom].text : null;
}

function isSameVariant(a: Metadata, b: Metadata): boolean {
  return a.kind === b.kind;
}

function finishMerge(hir: Pinned<FileInInArena>, kind: MergeKind, current: Ref<Metadata>): Metadata | null {
  const x = current.value;
  switch (x.kind) {
    case MetadataKind.Name: {
      const node = x.value;
      return firstName(hir, node) === KNOWN_Object ? { kind: MetadataKind.Object } : null;
    }
    case MetadataKind.Any:
    case MetadataKind.Object:
      return { kind: MetadataKind.Object };
    case MetadataKind.Unknown:
      if (kind === MergeKind.Union) return { kind: MetadataKind.Object };
      current.value = { kind: MetadataKind.None } as Metadata;
      return null;
    case MetadataKind.Never:
      if (kind === MergeKind.Intersection) return { kind: MetadataKind.Never };
      current.value = { kind: MetadataKind.None } as Metadata;
      return null;
    case MetadataKind.Null:
    case MetadataKind.Undefined:
      current.value = { kind: MetadataKind.None } as Metadata;
      return null;
    default:
      return null;
  }
}

function merge(hir: Pinned<FileInInArena>, kind: MergeKind, result: Ref<Metadata>, left: Metadata): void {
  if (left.kind === MetadataKind.None) {
    if (kind === MergeKind.Intersection && result.value.kind === MetadataKind.Unknown) {
      result.value = { kind: MetadataKind.Undefined } as Metadata;
    }
    return;
  }
  if (!isSameVariant(result.value, left)) {
    const x = result.value;
    let metadata: Metadata;
    switch (x.kind) {
      case MetadataKind.Undefined:
      case MetadataKind.Null:
        metadata = left;
        break;
      case MetadataKind.Never:
        if (kind === MergeKind.Union) metadata = left;
        else metadata = { kind: MetadataKind.Never };
        break;
      case MetadataKind.Unknown:
        if (kind === MergeKind.Union) metadata = { kind: MetadataKind.Object };
        else metadata = left;
        break;
      default:
        metadata = { kind: MetadataKind.Object };
    }
    result.value = metadata as Metadata;
    return;
  }
  const x = result.value;
  if (x.kind === MetadataKind.Name && left.kind === MetadataKind.Name) {
    const current = x.value;
    const previous = left.value;
    if (firstName(hir, current) !== firstName(hir, previous)) result.value = { kind: MetadataKind.Object } as Metadata;
  }
}

function keywordMetadata(keyword: Keyword, current: Metadata): Metadata {
  switch (keyword) {
    case Keyword.Any:
      return { kind: MetadataKind.Any };
    case Keyword.Unknown:
      return { kind: MetadataKind.Unknown };
    case Keyword.Never:
      return { kind: MetadataKind.Never };
    case Keyword.Void:
      return { kind: MetadataKind.Void };
    case Keyword.Undefined:
      return { kind: MetadataKind.Undefined };
    case Keyword.Null:
      return { kind: MetadataKind.Null };
    case Keyword.String:
      return { kind: MetadataKind.String };
    case Keyword.Number:
      return { kind: MetadataKind.Number };
    case Keyword.Boolean:
      return { kind: MetadataKind.Boolean };
    case Keyword.BigInt:
      return { kind: MetadataKind.BigInt };
    case Keyword.Symbol:
      return { kind: MetadataKind.Symbol };
    case Keyword.Object:
    case Keyword.This:
      return { kind: MetadataKind.Object };
    default:
      return current;
  }
}

function pushMergedParts(hir: Pinned<FileInInArena>, kind: MergeKind, parts: IdList<TypeNodeId>, steps: Pinned<Vec<Step>>): void {
  const range = parts.range();
  const all = hir.ids;
  const [from, to] = range;
  let vecParts = subarray(all, from, to);
  const left = vecParts;
  if (left.length > 0) vecParts = subarray(left, 1);
  const first = left.length > 0 ? left[0] : null;
  for (let i = vecParts.length - 1; i >= 0; i--) steps.push({ kind: StepKind.CollectPart, first: kind, second: vecParts[i] });
  if (first !== null) steps.push({ kind: StepKind.Collect, value: first });
}

export class MetadataCollector implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly visited: Inline<Pinned<Vec<VisitedTypeName>>>,
  ) {}

  static new(hir: Pinned<FileInInArena>): MetadataCollector {
    return new MetadataCollector(hir, new Vec<VisitedTypeName>());
  }

  getVisited(this: Pinned<MetadataCollector>): Lasting<VisitedTypeName[]> {
    return this.visited.all();
  }

  collectMember(this: Pinned<MetadataCollector>, member: MemberId): Vec<[DesignKey, DesignValue]> {
    const hir = this.hir;
    const data = hir.members[member];
    const isDecorated = hasDecorators(hir, data.modifiers);
    switch (data.kind) {
      case MemberKind.Property: {
        if (!isDecorated) return new Vec<[DesignKey, DesignValue]>(64);
        const metadata = this.collectAnnotation({ kind: NodeDataKind.Member, value: member }, data.ty);
        if ((data.flags & (FLAGS_AMBIENT | FLAGS_ACCESSOR)) !== 0) return new Vec<[DesignKey, DesignValue]>(64);
        const vec = pinned(new Vec<[DesignKey, DesignValue]>(64));
        vec.push([DesignKey.Type, { kind: DesignValueKind.Type, value: metadata }]);
        return vec.moved();
      }
      case MemberKind.Method: {
        if (fnIdIsNone(data.func)) return new Vec<[DesignKey, DesignValue]>(64);
        const parameters = pinned(this.collectParameters(data.func, isDecorated));
        const result = this.collectResult(member, isDecorated);
        const vec = pinned(new Vec<[DesignKey, DesignValue]>(64));
        vec.push([DesignKey.Type, { kind: DesignValueKind.Type, value: { kind: MetadataKind.Function } }]);
        vec.push([DesignKey.ParameterTypes, { kind: DesignValueKind.Types, value: parameters }]);
        vec.push([DesignKey.ReturnType, { kind: DesignValueKind.Type, value: result }]);
        return vec.moved();
      }
      case MemberKind.Getter: {
        if (fnIdIsNone(data.func)) return new Vec<[DesignKey, DesignValue]>(64);
        const result = this.collectResult(member, isDecorated);
        const vec = pinned(new Vec<[DesignKey, DesignValue]>(64));
        vec.push([DesignKey.Type, { kind: DesignValueKind.Type, value: result }]);
        vec.push([DesignKey.ParameterTypes, { kind: DesignValueKind.Types, value: new Vec<Metadata>(64) }]);
        return vec.moved();
      }
      case MemberKind.Setter: {
        if (fnIdIsNone(data.func)) return new Vec<[DesignKey, DesignValue]>(64);
        const parameters = pinned(this.collectParameters(data.func, isDecorated));
        const first = parameters.length > 0 ? parameters.room[0] : null;
        const entries = pinned(new Vec<[DesignKey, DesignValue]>(64));
        entries.push([DesignKey.ParameterTypes, { kind: DesignValueKind.Types, value: parameters }]);
        if (first !== null) entries.push([DesignKey.Type, { kind: DesignValueKind.Type, value: first }]);
        return entries.moved();
      }
      default:
        return new Vec<[DesignKey, DesignValue]>(64);
    }
  }

  collectConstructor(this: Pinned<MetadataCollector>, class_: ClassId, constructor_: FnId): Vec<Metadata> {
    "use inline";
    const isClassDecorated = hasDecorators(this.hir, this.hir.classes[class_].modifiers);
    return this.collectParameters(constructor_, isClassDecorated);
  }

  collectParameters(this: Pinned<MetadataCollector>, function_: FnId, isOwnerDecorated: boolean): Vec<Metadata> {
    const hir = this.hir;
    let isAnnotationRead = isOwnerDecorated;
    const metadata = pinned(new Vec<Metadata>(64));
    const self = hir.fns[function_].params;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i = from; i < end; i++) {
      const parameter = paramIdFrom(i);
      const more = hasDecorators(hir, fileInParamModifiers(hir, parameter));
      isAnnotationRead ||= more;
      const data = hir.params[parameter];
      const isRest = (data.flags & FLAGS_REST) !== 0;
      metadata.push(
        isAnnotationRead && !isRest
          ? this.collectAnnotation({ kind: NodeDataKind.Param, value: parameter }, data.ty)
          : { kind: MetadataKind.None },
      );
    }
    return metadata.moved();
  }

  collectResult(this: Pinned<MetadataCollector>, member: MemberId, isOwnerDecorated: boolean): Metadata {
    if (!isOwnerDecorated) return { kind: MetadataKind.None };
    const hir = this.hir;
    const function_ = hir.fns[hir.members[member].func];
    if (typeNodeIdIsSome(function_.ret)) return this.collectAnnotation({ kind: NodeDataKind.Member, value: member }, function_.ret);
    if ((function_.flags & FLAGS_ASYNC) !== 0) return { kind: MetadataKind.Promise };
    return { kind: MetadataKind.Undefined };
  }

  collectAnnotation(this: Pinned<MetadataCollector>, annotated: NodeData, annotation: TypeNodeId): Metadata {
    if (typeNodeIdIsNone(annotation)) return { kind: MetadataKind.None };
    const hir = this.hir;
    let result: Metadata = { kind: MetadataKind.None } as Metadata;
    const savedResults = pinned(new Vec<Metadata>(64));
    const steps = pinned(new Vec<Step>(128));
    steps.push({ kind: StepKind.Collect, value: annotation });
    while (steps.length > 0) {
      const step = steps.pop();
      switch (step.kind) {
        case StepKind.Collect: {
          const node = step.value;
          const ref = new Ref<Metadata>(result);
          this.collectNode(annotated, node, ref, steps);
          result = ref.value;
          break;
        }
        case StepKind.CollectPart: {
          const { first: kind, second: part } = step;
          let left = result;
          const ref = new Ref<Metadata>(left);
          const finished = finishMerge(hir, kind, ref);
          left = ref.value;
          if (finished !== null) {
            result = finished;
          } else {
            steps.push({ kind: StepKind.Merge, first: kind, second: left });
            steps.push({ kind: StepKind.Collect, value: part });
          }
          break;
        }
        case StepKind.Merge: {
          const { first: kind, second: left } = step;
          const ref = new Ref<Metadata>(result);
          merge(hir, kind, ref, left);
          result = ref.value;
          break;
        }
        case StepKind.SetArray:
          result = { kind: MetadataKind.Array } as Metadata;
          break;
        case StepKind.SetIndexedAccess: {
          const isUntouched = result.kind === MetadataKind.None;
          result = isUntouched ? { kind: MetadataKind.Array } : { kind: MetadataKind.Object };
          break;
        }
        case StepKind.SaveResult:
          savedResults.push(result);
          result = { kind: MetadataKind.None } as Metadata;
          break;
        case StepKind.ResetResult:
          result = { kind: MetadataKind.None } as Metadata;
          break;
        case StepKind.FinishConditional: {
          const no = step.no;
          let left = result;
          result = (savedResults.length > 0 ? savedResults.pop() : null)!;
          const ref = new Ref<Metadata>(left);
          const finished = finishMerge(hir, MergeKind.Intersection, ref);
          left = ref.value;
          if (finished !== null) {
            result = finished;
          } else {
            steps.push({ kind: StepKind.Merge, first: MergeKind.Intersection, second: left });
            steps.push({ kind: StepKind.Collect, value: no });
          }
          break;
        }
      }
    }
    return result;
  }

  collectNode(
    this: Pinned<MetadataCollector>,
    annotated: NodeData,
    node: TypeNodeId,
    result: Ref<Metadata>,
    steps: Pinned<Vec<Step>>,
  ): void {
    const hir = this.hir;
    const kind = hir.types[node].kind;
    switch (kind.kind) {
      case TypeNodeKindTag.Keyword: {
        const keyword = kind.value;
        result.value = keywordMetadata(keyword, result.value);
        return;
      }
      case TypeNodeKindTag.StringLit:
      case TypeNodeKindTag.Template:
        result.value = { kind: MetadataKind.String } as Metadata;
        return;
      case TypeNodeKindTag.NumberLit:
        result.value = { kind: MetadataKind.Number } as Metadata;
        return;
      case TypeNodeKindTag.BigIntLit:
        result.value = { kind: MetadataKind.BigInt } as Metadata;
        return;
      case TypeNodeKindTag.BoolLit:
        result.value = { kind: MetadataKind.Boolean } as Metadata;
        return;
      case TypeNodeKindTag.Ref: {
        const name = kind.name;
        this.visited.push(new VisitedTypeName(annotated, node));
        result.value = name.len === 1 ? { kind: MetadataKind.Name, value: node } : { kind: MetadataKind.QualifiedName, value: node };
        return;
      }
      case TypeNodeKindTag.Array: {
        const element = kind.value;
        steps.push({ kind: StepKind.SetArray });
        steps.push({ kind: StepKind.Collect, value: element });
        return;
      }
      case TypeNodeKindTag.Tuple:
      case TypeNodeKindTag.Readonly:
        result.value = { kind: MetadataKind.Array } as Metadata;
        return;
      case TypeNodeKindTag.Fn:
        result.value = { kind: MetadataKind.Function } as Metadata;
        return;
      case TypeNodeKindTag.Object:
        result.value = { kind: MetadataKind.Object } as Metadata;
        return;
      case TypeNodeKindTag.Mapped:
        result.value = { kind: MetadataKind.Object } as Metadata;
        return;
      case TypeNodeKindTag.Keyof:
        result.value = { kind: MetadataKind.Object } as Metadata;
        return;
      case TypeNodeKindTag.Typeof:
        result.value = { kind: MetadataKind.Object } as Metadata;
        return;
      case TypeNodeKindTag.Import:
        if (kind.isTypeof) {
          result.value = { kind: MetadataKind.Object } as Metadata;
          return;
        }
        if (!(kind.isTypeof as boolean)) {
          const name = kind.name;
          const x = result.value;
          const isName = x.kind === MetadataKind.Name || x.kind === MetadataKind.QualifiedName;
          if (isName && !name.isEmpty()) {
            result.value = { kind: MetadataKind.Object } as Metadata;
            return;
          }
          return;
        }
        unreachable();
      case TypeNodeKindTag.IndexedAccess: {
        const obj = kind.obj;
        steps.push({ kind: StepKind.SetIndexedAccess });
        steps.push({ kind: StepKind.Collect, value: obj });
        return;
      }
      case TypeNodeKindTag.JSDoc:
        steps.push({ kind: StepKind.Collect, value: kind.ty });
        return;
      case TypeNodeKindTag.Union: {
        const parts = kind.value;
        pushMergedParts(hir, MergeKind.Union, parts, steps);
        return;
      }
      case TypeNodeKindTag.Intersection: {
        const parts = kind.value;
        pushMergedParts(hir, MergeKind.Intersection, parts, steps);
        return;
      }
      case TypeNodeKindTag.Cond: {
        const { check_, extends_, yes } = kind;
        steps.push({ kind: StepKind.FinishConditional, no: kind.no });
        steps.push({ kind: StepKind.Collect, value: yes });
        steps.push({ kind: StepKind.ResetResult });
        steps.push({ kind: StepKind.Collect, value: extends_ });
        steps.push({ kind: StepKind.SaveResult });
        steps.push({ kind: StepKind.Collect, value: check_ });
        return;
      }
      case TypeNodeKindTag.Infer:
      case TypeNodeKindTag.UniqueSymbol:
      case TypeNodeKindTag.Unique:
      case TypeNodeKindTag.Predicate:
      case TypeNodeKindTag.Heritage:
      case TypeNodeKindTag.Error:
        return;
    }
  }
}
