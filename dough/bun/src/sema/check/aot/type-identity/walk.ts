"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../../../rust/core.ts";
import { orderOfOptions } from "../../../../../rust/formatting.ts";
import { Vec, filled, pinned, roomy, sortPart, vecOf } from "../../../../../rust/vec.ts";
import { bitOf, bitsOf, u64 } from "dough";
import "../../../../model/rustc-hash.ts";
import { HashMap } from "../../../../model/std/collections/hash/map.ts";
import { type BoundInInArena, type Decl, type ScopeId, ScopeKindTag } from "../../../bind/index.ts";
import { aliasOfType, aliasSymbolOfType, storedAlias } from "../../alias.ts";
import { GaveUp, type ObjectMemberKind, ThrownGaveUp, type WrittenType, WrittenTypeKind, gaveUpIsFunctionOfKey } from "../answers.ts";
import type { BuiltinTypeClass } from "../builtin-types.ts";
import type { Queries } from "../inferred-from-use.ts";
import { resolveObjectType } from "../object-members.ts";
import {
  acceptedPrimitives,
  atomBytes,
  files,
  findKnownIdentity,
  indexSignatures,
  objectMembers,
  rememberIdentity,
  typeShape,
} from "../queries.ts";
import { Trust } from "../trust.ts";
import { type ObjectOrigin, ObjectOriginKind, type TypeIdentity } from "../type-identity.ts";
import { Description, type NameKey, Tag, classDescription, leaf, leafBytes, leafWord, memberNameKey, nameKeyCmp } from "./description.ts";
import { declarationOfSignatures } from "../type-relations.ts";
import { type ShapeKind, ShapeKindTag, type TupleElement } from "../type-shape.ts";
import { checkerBound, checkerHir, checkerTypes, data as check_Data, isStackLow } from "../../index.ts";
import { typeArguments } from "../../shape.ts";
import { type TypeNodeId, exprIdIsSome } from "../../../hir.ts";
import type { FileId, Sym } from "../../../program.ts";
import {
  Literalness,
  OfTypesTypeId,
  OriginKind,
  PROP_FLAGS_DECLARED_IN_LITERAL,
  PROP_FLAGS_WIDEN,
  PropSourceKind,
  type Shape,
  TypeDataKind,
  type TypeId,
} from "../../../types.ts";
import { listDeref } from "../../../util.ts";

export function computeTypeIdentity(self: Pinned<Queries>, ty: TypeId): TypeIdentity | ThrownGaveUp {
  const result = Walk.default().describe(self, ty);
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function computeObjectOrigin(self: Pinned<Queries>, ty: TypeId): ObjectOrigin {
  const ty2 = resolveObjectType(self, ty);
  const data = check_Data(self.c, ty2);
  if (data.it.kind === TypeDataKind.Ref) {
    const target = data.it.target;
    return { kind: ObjectOriginKind.Symbol, value: files(self).canonical(target) };
  }
  const syms = storedAlias(self.c, ty2);
  const alias = syms !== null ? syms[0] : aliasSymbolOfType(self.c, ty2);
  if (alias !== null && isTopLevelAlias(self, alias)) return { kind: ObjectOriginKind.Symbol, value: alias };
  if (data.it.kind === TypeDataKind.Synth) {
    const shape = data.it.value;
    if (isMadeByACheckOfALiteral(shape)) {
      const symbolDeclaredAt = shape.symbolDeclaredAt;
      if (symbolDeclaredAt !== null) {
        const [file, , expression] = symbolDeclaredAt;
        if (exprIdIsSome(expression)) return { kind: ObjectOriginKind.ObjectLiteral, file, expression };
      }
    }
  }
  if (data.it.kind !== TypeDataKind.Anon) return { kind: ObjectOriginKind.Computed };
  const origin = data.it.origin;
  switch (origin.kind) {
    case OriginKind.TypeLiteral: {
      const { first: file, second: node } = origin;
      return { kind: ObjectOriginKind.TypeLiteral, file, node };
    }
    case OriginKind.Mapped: {
      const { first: file, second: node } = origin;
      return { kind: ObjectOriginKind.MappedType, file, node };
    }
    case OriginKind.ObjectLiteral: {
      const { first: file, second: expression } = origin;
      return { kind: ObjectOriginKind.ObjectLiteral, file, expression };
    }
    case OriginKind.WidenedLiteral: {
      const { first: file, second: expression } = origin;
      return { kind: ObjectOriginKind.ObjectLiteral, file, expression };
    }
    case OriginKind.ClassStatic: {
      const symbol = origin.value;
      return { kind: ObjectOriginKind.Symbol, value: symbol };
    }
    case OriginKind.Function: {
      const symbol = origin.value;
      return { kind: ObjectOriginKind.Symbol, value: symbol };
    }
    case OriginKind.EnumObject: {
      const symbol = origin.value;
      return { kind: ObjectOriginKind.Symbol, value: symbol };
    }
    case OriginKind.Module: {
      const symbol = origin.value;
      return { kind: ObjectOriginKind.Symbol, value: symbol };
    }
    case OriginKind.Namespace: {
      const symbol = origin.module;
      return { kind: ObjectOriginKind.Symbol, value: symbol };
    }
    case OriginKind.GlobalThis:
      return { kind: ObjectOriginKind.Computed };
  }
}

function isMadeByACheckOfALiteral(shape: Pinned<Shape>): boolean {
  const all = shape.props.all();
  const holds =
    shape.createdFrom === null &&
    shape.props.all().every(item => (item.flags & PROP_FLAGS_DECLARED_IN_LITERAL) !== 0 || item.source.kind === PropSourceKind.Literal);
  const holds2 =
    holds &&
    (shape.literal === Literalness.Literal || shape.literal === Literalness.Partial
      ? shape.props.length !== 0
      : shape.literal === Literalness.No && all.some(x => (x.flags & PROP_FLAGS_WIDEN) !== 0));
  return holds2;
}

function isTopLevelScope(bound: Pinned<BoundInInArena>, scope: ScopeId): boolean {
  let scope2: ScopeId = scope;
  for (;;) {
    if (scope2 >= bound.scopes.length) break;
    const enclosing = bound.scopes[scope2];
    const kind = enclosing.kind;
    if (kind.kind === ScopeKindTag.File) return true;
    if (kind.kind === ScopeKindTag.Module) scope2 = enclosing.parent;
    else return false;
  }
  return false;
}

function isTopLevelAlias(queries: Pinned<Queries>, alias: Sym): boolean {
  const declarations = files(queries).declsOf(alias);
  let holds = listDeref<[FileId, Decl]>(declarations).length !== 0;
  if (holds) {
    holds = listDeref<[FileId, Decl]>(declarations).every(x => {
      const file = x[0];
      const hir = checkerHir(queries.c, file);
      const bound = checkerBound(queries.c, file);
      return isTopLevelScope(bound, bound.scopeOfDeclaration(hir, x[1]));
    });
  }
  return holds;
}

const enum VisitKind {
  Pending,
  Described,
}
type Visit =
  { readonly kind: VisitKind.Pending; readonly index: usize } | { readonly kind: VisitKind.Described; readonly value: [u64, u64] };

class Walk implements Value {
  constructor(
    readonly visits: Inline<Pinned<HashMap<TypeId, Visit, typeof OfTypesTypeId>>>,
    readonly pending: Inline<Pinned<Vec<TypeId>>>,
    public lowestReference: usize | null,
    public isRefining: boolean,
  ) {}

  static default(): Walk {
    "use inline";
    return new Walk(
      /* visits */ HashMap.default2(OfTypesTypeId),
      /* pending */ new Vec<u32>(),
      /* lowestReference */ null,
      /* isRefining */ false,
    );
  }

  describe(this: Pinned<Walk>, queries: Pinned<Queries>, ty: TypeId): [u64, u64] | ThrownGaveUp {
    if (isStackLow(queries.c)) return new ThrownGaveUp(GaveUp.Unresolved);
    const ty2 = resolveObjectType(queries, ty);
    const visit = this.visits.get(ty2);
    if (visit !== null && visit.kind === VisitKind.Pending) {
      const index = visit.index;
      this.lowestReference = lowerReference(this.lowestReference, index);
      return leaf(Tag.BackReference);
    }
    if (visit !== null && visit.kind === VisitKind.Described) return visit.value;
    const key = findKnownIdentity(queries, ty2);
    if (key !== null) return key;
    const result = this.describeUnvisited(queries, ty2);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }

  describeUnvisited(this: Pinned<Walk>, queries: Pinned<Queries>, ty: TypeId): [u64, u64] | ThrownGaveUp {
    const index = this.pending.length;
    const unstableAnswers = queries.unstableAnswers;
    const enclosingReference = this.lowestReference;
    this.lowestReference = null as usize | null;
    this.visits.insert(ty, { kind: VisitKind.Pending, index });
    this.pending.push(ty);
    const described = this.describeShape(queries, ty);
    const lowestReference = this.lowestReference;
    this.lowestReference = enclosingReference;
    if (!(described instanceof ThrownGaveUp) && lowestReference === null) {
      this.pending.truncate(index);
      this.visits.insert(ty, { kind: VisitKind.Described, value: described });
      if (!this.isRefining) rememberIdentity(queries, ty, described, unstableAnswers);
      return described;
    }
    if (!(described instanceof ThrownGaveUp) && lowestReference !== null && lowestReference === index) {
      const describeComponent = this.describeComponent(queries, index, unstableAnswers);
      if (describeComponent instanceof ThrownGaveUp) return describeComponent;
      return describeComponent;
    }
    if (!(described instanceof ThrownGaveUp) && lowestReference !== null) {
      this.lowestReference = lowerReference(enclosingReference, lowestReference);
      return described;
    }
    if (!(described instanceof ThrownGaveUp)) unreachable();
    const reason = described.error;
    for (const member of this.pending.drainFrom(index)) {
      const i = this.visits.find(member);
      if (i !== null) this.visits.rows.remove_3<Visit, Vec<Visit>, Visit>(i);
    }
    return new ThrownGaveUp(reason);
  }

  describeComponent(this: Pinned<Walk>, queries: Pinned<Queries>, first: usize, unstableAnswers: u64): [u64, u64] | ThrownGaveUp {
    const members = pinned(this.pending.splitOff(first));
    const wasRefining = this.isRefining;
    this.isRefining = true;
    const refined = this.refineComponent(queries, members.all());
    this.isRefining = wasRefining;
    if (!(refined instanceof ThrownGaveUp)) {
      const all = members.all();
      const refinedAll = refined.all();
      const count = Math.min(all.length, refinedAll.length);
      for (let i = 0; i < count; i++) {
        const member = all[i];
        const key = refinedAll[i];
        this.visits.insert(member, { kind: VisitKind.Described, value: key });
        if (!this.isRefining) rememberIdentity(queries, member, key, unstableAnswers);
      }
      return refined.room[0];
    }
    const reason = refined.error;
    for (const member of members.all()) {
      const i = this.visits.find(member);
      if (i !== null) this.visits.rows.remove_3<Visit, Vec<Visit>, Visit>(i);
    }
    return new ThrownGaveUp(reason);
  }

  refineComponent(this: Pinned<Walk>, queries: Pinned<Queries>, members: Lasting<TypeId[]>): Pinned<Vec<[u64, u64]>> | ThrownGaveUp {
    const keys: Pinned<Vec<[u64, u64]>> = vecOf(filled(members.length, leaf(Tag.BackReference)));
    let classes: Pinned<Vec<[u64, u64]>> = vecOf([leaf(Tag.BackReference)]);
    for (;;) {
      const all = keys.all();
      const count = Math.min(members.length, all.length);
      for (let i = 0; i < count; i++) {
        const member = members[i];
        const key = all[i];
        this.visits.insert(member, { kind: VisitKind.Described, value: key });
      }
      const keysAll = keys.all();
      const count2 = Math.min(members.length, keysAll.length);
      for (let i = 0; i < count2; i++) {
        const member = members[i];
        const result = this.describeShape(queries, member);
        if (result instanceof ThrownGaveUp) return result;
        keysAll[i] = result;
      }
      const classCount = classes.length;
      classes = keys.clone();
      sortPart(classes.room, 0, classes.length, (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return orderOf(x2, x3) || orderOf(x4, x5);
      });
      classes.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
      if (classes.length === classCount) break;
    }
    const component = pinned(Description.new(Tag.Cyclic));
    component.keys(classes.all());
    const component2 = component.lanes.value;
    const all = keys.all();
    for (let i = 0; i < all.length; i++) {
      const description = pinned(Description.new(Tag.Cyclic));
      description.key(all[i]);
      description.key(component2);
      all[i] = description.lanes.value;
    }
    return keys;
  }

  describeShape(this: Pinned<Walk>, queries: Pinned<Queries>, ty: TypeId): [u64, u64] | ThrownGaveUp {
    const shape = typeShape(queries, ty);
    if (shape instanceof ThrownGaveUp) return shape;
    const key = this.describeKind(queries, ty, shape.kind);
    if (key instanceof ThrownGaveUp) return key;
    if (shape.trust === Trust.Trusted) return key;
    const description = pinned(Description.new(Tag.Untrusted));
    description.key(key);
    return description.lanes.value;
  }

  describeKind(this: Pinned<Walk>, queries: Pinned<Queries>, ty: TypeId, kind: ShapeKind): [u64, u64] | ThrownGaveUp {
    switch (kind.kind) {
      case ShapeKindTag.Anything: {
        const reason = kind.value;
        return leafWord(Tag.Anything, u64(reason));
      }
      case ShapeKindTag.TypeVariable: {
        const result = this.describeTypeVariable(queries, ty, kind.constraint);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      }
      case ShapeKindTag.Never:
        return leaf(Tag.Never);
      case ShapeKindTag.Undefined:
        return leaf(Tag.Undefined);
      case ShapeKindTag.Null:
        return leaf(Tag.Null);
      case ShapeKindTag.Boolean:
        return leaf(Tag.Boolean);
      case ShapeKindTag.BooleanLiteral:
        return leafWord(Tag.BooleanLiteral, u64(bitOf(kind.value)));
      case ShapeKindTag.Number:
        return leaf(Tag.Number);
      case ShapeKindTag.NumberLiteral:
        return leafWord(Tag.NumberLiteral, bitsOf(kind.value));
      case ShapeKindTag.NumericEnumMember:
        return leafWord(Tag.NumericEnumMember, bitsOf(kind.value));
      case ShapeKindTag.BigInt:
        return leaf(Tag.BigInt);
      case ShapeKindTag.BigIntLiteral: {
        const { digits, isNegative } = kind;
        const description = pinned(Description.new(Tag.BigIntLiteral));
        description.word(u64(bitOf(isNegative)));
        description.bytes(atomBytes(queries, digits));
        return description.lanes.value;
      }
      case ShapeKindTag.String:
        return leaf(Tag.String);
      case ShapeKindTag.StringLiteral: {
        const atom = kind.value;
        return leafBytes(Tag.StringLiteral, atomBytes(queries, atom));
      }
      case ShapeKindTag.TemplateLiteral: {
        const texts = kind.texts;
        const types = kind.types;
        const description = pinned(Description.new(Tag.TemplateLiteral));
        description.word(u64(texts.length));
        for (const text of texts) description.bytes(atomBytes(queries, text));
        const result = this.describeList(queries, description, types);
        if (result instanceof ThrownGaveUp) return result;
        return description.lanes.value;
      }
      case ShapeKindTag.Symbol:
        return leaf(Tag.Symbol);
      case ShapeKindTag.AnyObject:
        return leaf(Tag.AnyObject);
      case ShapeKindTag.Function: {
        const signatures = kind.value;
        const declaration = declarationOfSignatures(queries, signatures.declared);
        const description = pinned(Description.new(Tag.Function));
        description.word(u64(bitOf(declaration !== null)));
        if (declaration !== null) {
          description.file(queries, declaration.file);
          description.word(u64(declaration.function_));
        }
        return description.lanes.value;
      }
      case ShapeKindTag.ClassConstructor: {
        const class_ = kind.value;
        return pinned(classDescription(queries, Tag.ClassConstructor, class_)).lanes.value;
      }
      case ShapeKindTag.Array: {
        const element = kind.element;
        const description = pinned(Description.new(Tag.Array));
        const result = this.describePart(queries, element);
        if (result instanceof ThrownGaveUp) return result;
        description.written(result);
        return description.lanes.value;
      }
      case ShapeKindTag.Tuple: {
        const elements = kind.elements;
        const result = this.describeTuple(queries, elements);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      }
      case ShapeKindTag.Builtin: {
        const class_ = kind.class_;
        const arguments_ = kind.arguments_;
        const result = this.describeBuiltin(queries, class_, arguments_);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      }
      case ShapeKindTag.Class: {
        const class_ = kind.value;
        const description = pinned(classDescription(queries, Tag.Class, class_));
        const result = acceptedPrimitives(queries, ty);
        if (result instanceof ThrownGaveUp) return result;
        description.word(u64(result));
        return description.lanes.value;
      }
      case ShapeKindTag.ConstructorFunctionInstance: {
        const function_ = kind.value;
        const description = pinned(Description.new(Tag.ConstructorFunctionInstance));
        description.file(queries, function_.file);
        description.word(u64(function_.function_));
        return description.lanes.value;
      }
      case ShapeKindTag.Object: {
        const result = this.describeObject(queries, ty);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      }
      case ShapeKindTag.Union: {
        const members = kind.value;
        const result = this.describeUnion(queries, members);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      }
      case ShapeKindTag.Int32: {
        const base = kind.base;
        const description = pinned(Description.new(Tag.Int32));
        const result = this.describePart(queries, base);
        if (result instanceof ThrownGaveUp) return result;
        description.written(result);
        return description.lanes.value;
      }
    }
  }

  describeList(
    this: Pinned<Walk>,
    queries: Pinned<Queries>,
    description: Pinned<Description>,
    types: Lasting<TypeId[]>,
  ): true | ThrownGaveUp {
    description.word(u64(types.length));
    for (const ty of types) {
      const result = this.describePart(queries, ty);
      if (result instanceof ThrownGaveUp) return result;
      description.written(result);
    }
    return true;
  }

  describePart(this: Pinned<Walk>, queries: Pinned<Queries>, ty: TypeId): [u64, u64] | null | ThrownGaveUp {
    const key = this.describe(queries, ty);
    if (!(key instanceof ThrownGaveUp)) return key;
    const reason = key.error;
    const part = unknownPart(reason);
    if (part instanceof ThrownGaveUp) return part;
    return part;
  }

  describeWritten(this: Pinned<Walk>, queries: Pinned<Queries>, written: WrittenType): [u64, u64] | null | ThrownGaveUp {
    switch (written.kind) {
      case WrittenTypeKind.Written: {
        const result = this.describePart(queries, written.value);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      }
      case WrittenTypeKind.Unwritten:
        return null;
      case WrittenTypeKind.GaveUp: {
        const reason = written.value;
        const result = unknownPart(reason);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      }
    }
  }

  describeTypeVariable(this: Pinned<Walk>, queries: Pinned<Queries>, ty: TypeId, constraint: TypeId | null): [u64, u64] | ThrownGaveUp {
    const description = pinned(Description.new(Tag.TypeVariable));
    const data2 = check_Data(queries.c, ty);
    if (data2.it.kind === TypeDataKind.TypeParam) {
      const { first: file, second: parameter } = data2.it;
      description.word(1n);
      description.file(queries, file);
      description.word(u64(parameter));
    } else {
      description.word(0n);
    }
    let x: [u64, u64] | null;
    if (constraint !== null) {
      const result = this.describePart(queries, constraint);
      if (result instanceof ThrownGaveUp) return result;
      x = result;
    } else {
      x = null;
    }
    description.written(x);
    return description.lanes.value;
  }

  describeTuple(this: Pinned<Walk>, queries: Pinned<Queries>, elements: Lasting<TupleElement[]>): [u64, u64] | ThrownGaveUp {
    const description = pinned(Description.new(Tag.Tuple));
    description.word(u64(elements.length));
    for (const element of elements) {
      description.word(u64(element.kind));
      const result = this.describePart(queries, element.ty);
      if (result instanceof ThrownGaveUp) return result;
      description.written(result);
    }
    return description.lanes.value;
  }

  describeBuiltin(
    this: Pinned<Walk>,
    queries: Pinned<Queries>,
    class_: BuiltinTypeClass,
    arguments_: Lasting<TypeId[]>,
  ): [u64, u64] | ThrownGaveUp {
    const description = pinned(Description.new(Tag.Builtin));
    description.word(u64(class_.class_));
    description.word(u64(class_.typeName));
    const result = this.describeList(queries, description, arguments_);
    if (result instanceof ThrownGaveUp) return result;
    return description.lanes.value;
  }

  describeUnion(this: Pinned<Walk>, queries: Pinned<Queries>, members: Lasting<TypeId[]>): [u64, u64] | ThrownGaveUp {
    const keys = pinned(roomy<[u64, u64] | null>(members.length));
    for (const member of members) {
      const result = this.describePart(queries, member);
      if (result instanceof ThrownGaveUp) return result;
      keys.push(result);
    }
    sortPart(keys.room, 0, keys.length, (x, y) =>
      orderOfOptions(x, y, (x2, y2) => {
        const x3 = x2[0];
        const x4 = y2[0];
        const x5 = x2[1];
        const x6 = y2[1];
        return orderOf(x3, x4) || orderOf(x5, x6);
      }),
    );
    keys.dedup((x, y) => (x === null || y === null ? x === null && y === null : x[0] === y[0] && x[1] === y[1]));
    const description = pinned(Description.new(Tag.Union));
    description.word(u64(keys.length));
    for (const key of keys.all()) description.written(key);
    return description.lanes.value;
  }

  describeObject(this: Pinned<Walk>, queries: Pinned<Queries>, ty: TypeId): [u64, u64] | ThrownGaveUp {
    const objectOrigin = computeObjectOrigin(queries, ty);
    switch (objectOrigin.kind) {
      case ObjectOriginKind.Symbol: {
        const symbol = objectOrigin.value;
        const result = this.describeNamed(queries, ty, symbol);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      }
      case ObjectOriginKind.TypeLiteral: {
        const result = this.describeTypeNode(queries, Tag.TypeLiteral, [objectOrigin.file, objectOrigin.node], ty);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      }
      case ObjectOriginKind.MappedType: {
        const result = this.describeTypeNode(queries, Tag.MappedType, [objectOrigin.file, objectOrigin.node], ty);
        if (result instanceof ThrownGaveUp) return result;
        return result;
      }
      case ObjectOriginKind.ObjectLiteral: {
        const { file, expression } = objectOrigin;
        const description = pinned(Description.new(Tag.ObjectLiteral));
        description.file(queries, file);
        description.word(u64(expression));
        const result = this.describeMapping(queries, description, ty);
        if (result instanceof ThrownGaveUp) return result;
        return description.lanes.value;
      }
      case ObjectOriginKind.Computed: {
        const data2 = check_Data(queries.c, ty);
        if (data2.it.kind !== TypeDataKind.Intersection) {
          const result = this.describeStructure(queries, ty);
          if (result instanceof ThrownGaveUp) return result;
          return result;
        }
        const parts = data2.it.value;
        const description = pinned(Description.new(Tag.Intersection));
        const result = this.describeList(queries, description, parts);
        if (result instanceof ThrownGaveUp) return result;
        return description.lanes.value;
      }
    }
  }

  describeNamed(this: Pinned<Walk>, queries: Pinned<Queries>, ty: TypeId, symbol: Sym): [u64, u64] | ThrownGaveUp {
    const description = pinned(Description.new(Tag.NamedObject));
    description.symbol(queries, symbol);
    if (check_Data(queries.c, ty).it.kind === TypeDataKind.Ref) {
      const arguments_ = typeArguments(queries.c, ty);
      const result = this.describeList(queries, description, arguments_);
      if (result instanceof ThrownGaveUp) return result;
    } else {
      const alias = aliasOfType(queries.c, ty);
      const arguments_ = alias !== null ? alias[1] : pinned(new Vec<u32>(64));
      const result = this.describeList(queries, description, arguments_.all());
      if (result instanceof ThrownGaveUp) return result;
    }
    return description.lanes.value;
  }

  describeTypeNode(
    this: Pinned<Walk>,
    queries: Pinned<Queries>,
    tag: Tag,
    given: [FileId, TypeNodeId],
    ty: TypeId,
  ): [u64, u64] | ThrownGaveUp {
    const [file, node] = given;
    const description = pinned(Description.new(tag));
    description.file(queries, file);
    description.word(u64(node));
    const result = this.describeMapping(queries, description, ty);
    if (result instanceof ThrownGaveUp) return result;
    return description.lanes.value;
  }

  describeMapping(this: Pinned<Walk>, queries: Pinned<Queries>, description: Pinned<Description>, ty: TypeId): true | ThrownGaveUp {
    const data2 = check_Data(queries.c, ty);
    if (data2.it.kind !== TypeDataKind.Anon) {
      description.word(0n);
      return true;
    }
    const mapper = data2.it.mapper;
    const mapping = checkerTypes(queries.c).mapping(mapper);
    const pairs = pinned(roomy<[[u64, u64] | null, [u64, u64] | null]>(mapping.length));
    for (const [source, target] of mapping) {
      const source2 = this.describePart(queries, source);
      if (source2 instanceof ThrownGaveUp) return source2;
      const describePart = this.describePart(queries, target);
      if (describePart instanceof ThrownGaveUp) return describePart;
      pairs.push([source2, describePart]);
    }
    sortPart(
      pairs.room,
      0,
      pairs.length,
      (x, y) =>
        orderOfOptions(x[0], y[0], (x2, y2) => {
          const x3 = x2[0];
          const x4 = y2[0];
          const x5 = x2[1];
          const x6 = y2[1];
          return orderOf(x3, x4) || orderOf(x5, x6);
        }) ||
        orderOfOptions(x[1], y[1], (x2, y2) => {
          const x3 = x2[0];
          const x4 = y2[0];
          const x5 = x2[1];
          const x6 = y2[1];
          return orderOf(x3, x4) || orderOf(x5, x6);
        }),
    );
    description.word(u64(pairs.length));
    const all = pairs.all();
    for (const [source, target] of all) {
      description.written(source);
      description.written(target);
    }
    return true;
  }

  describeStructure(this: Pinned<Walk>, queries: Pinned<Queries>, ty: TypeId): [u64, u64] | ThrownGaveUp {
    const members = objectMembers(queries, ty);
    if (members instanceof ThrownGaveUp) return members;
    const signatures = indexSignatures(queries, ty);
    if (signatures instanceof ThrownGaveUp) return signatures;
    const primitives = acceptedPrimitives(queries, ty);
    if (primitives instanceof ThrownGaveUp) return primitives;
    const description = pinned(Description.new(Tag.Object));
    description.word(u64(primitives));
    description.word(u64(members.length));
    const described = pinned(roomy<[NameKey, ObjectMemberKind, boolean, [u64, u64] | null]>(members.length));
    for (const member of members) {
      const name = memberNameKey(queries, member.name);
      const written = this.describeWritten(queries, member.types.written);
      if (written instanceof ThrownGaveUp) return written;
      described.push([name, member.kind, member.isOptional, written]);
    }
    sortPart(described.room, 0, described.length, (x, y) => nameKeyCmp(x[0], y[0]));
    const all = described.all();
    for (const [name, kind, isOptional, written] of all) description.member(name, kind, isOptional, written);
    const indexKeys = pinned(roomy<[u8, [u64, u64] | null]>(signatures.length));
    for (const signature of signatures) {
      const written = this.describeWritten(queries, signature.types.written);
      if (written instanceof ThrownGaveUp) return written;
      indexKeys.push([signature.key, written]);
    }
    sortPart(indexKeys.room, 0, indexKeys.length, (x, y) => {
      return (
        orderOf(x[0], y[0]) ||
        orderOfOptions(x[1], y[1], (x2, y2) => {
          const x3 = x2[0];
          const x4 = y2[0];
          const x5 = x2[1];
          const x6 = y2[1];
          return orderOf(x3, x4) || orderOf(x5, x6);
        })
      );
    });
    description.word(u64(indexKeys.length));
    const indexKeysAll = indexKeys.all();
    for (const [key, written] of indexKeysAll) {
      description.word(u64(key));
      description.written(written);
    }
    return description.lanes.value;
  }
}

function lowerReference(left: usize | null, right: usize | null): usize | null {
  "use inline";
  if (left !== null && right !== null) return Math.min(left, right);
  if (!(right === null || left === null)) unreachable();
  const reference = right === null ? left : left === null ? right : unreachable();
  return reference;
}

function unknownPart(reason: GaveUp): [u64, u64] | null | ThrownGaveUp {
  "use inline";
  if (gaveUpIsFunctionOfKey(reason)) return null;
  return new ThrownGaveUp(reason);
}
