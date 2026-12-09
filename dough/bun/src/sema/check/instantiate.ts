"use on demand";
"use among threads";
import { Ref, USIZE_MAX, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { saturatingAddU32, usizeOf } from "../../../rust/integers.ts";
import { lastPositionFrom } from "../../../rust/lists.ts";
import { type Aim, ToPlace, aim, aimed } from "../../../rust/pointers.ts";
import { Records, recordsOf, recordsOver } from "../../../rust/records.ts";
import { Vec, filled, isSameList, pinned, roomy, sortPart, vecCopied, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, copyOver, ctz64, subarray, u64, wrapU64 } from "dough";
import { checkCrossProductUnion, contentOrder, intersection, isArrayLike, mapType } from "../../ahead.ts";
import { arenaBoxFrom_134 } from "../../bun-alloc/index.ts";
import { typesPropsEq } from "../../common/answers.ts";
import { ThrownU64 } from "../../common/records.ts";
import { type Cow, CowKind, cowDeref } from "../../model/alloc/borrow.ts";
import { alloc } from "../../model/alloc/mimalloc-arena.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { Held } from "../../model/held.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { FnOwnerKind, type ScopeId, ScopeKindTag, scopeIdIsSome } from "../bind/index.ts";
import {
  type NewAlias,
  NewAliasKind,
  instantiateIndexedAccess,
  instantiateUnionOrIntersection,
  storedAlias,
  withNewAlias,
} from "./alias.ts";
import { isContextSensitive, typeOfSignature } from "./call.ts";
import { takesContext } from "./context.ts";
import {
  allTypeParamsOfSymbol,
  deferredTypeReference,
  isInstantiating,
  isOwnTypeParameterPossiblyReferenced,
  sigDecl,
  sigReturn,
  sigTypeParams,
} from "./decl.ts";
import { enclosingScopeOfExpr } from "./enclosing-declaration.ts";
import type { Checker } from "./flow.ts";
import {
  QueryKind,
  RECENT_SIGS,
  type Scope,
  arrayElement,
  beginScope,
  checkerBound,
  checkerFlags,
  checkerHir,
  checkerTypes,
  clonedTypeParam,
  data as check_Data,
  endScopeAs,
  endScopeByCounters,
  errorAtCurrentNode,
  hasTypeVariables,
  instantiationTooDeep,
  intern,
  internKey,
  isAny,
  isCurrentNodePartOfTypeNode,
  isResolving,
  isStackLow,
  isTypeVariable,
  isUnion,
  markTaintedByLimit,
  nonCacheableMark,
  resetInstantiationCountIfIdle,
  serialOfOutermost,
  storedInCycleSince,
  synth,
  treesOfAnyFile,
  tuple,
  tupleAs,
  typeParam,
} from "./index.ts";
import { adoptedTypeParamsOf, listParts, mayMentionTypeParameter, reverseMappedType } from "./infer.ts";
import { FixedMapper, cacheWithFixedMapper, cachedWithFixedMapper, deriveSettled, isMapperIdle } from "./links.ts";
import {
  conditionalType,
  indexTypeOfType,
  instantiateMappedType,
  isGeneric,
  keyof,
  mapperOfProp,
  stringMapping,
  templateType,
} from "./mapped.ts";
import { ThrownTaskOpen } from "./records.ts";
import { isAssignable, mappedOrigin } from "./relate.ts";
import { checkerHasThisType, isThislessForThisMapper, noInfer, noteNoMembersInPlace, substitutionType, typeArguments } from "./shape.ts";
import { type Stored, storedHeldBack } from "./task.ts";
import {
  ExprKindTag,
  type FnId,
  FnKind,
  type PropId,
  type Span,
  type TypeParamId,
  exprIdIsNone,
  typeNodeIdIsNone,
  typeParamIdFrom,
} from "../hir.ts";
import type { FileId, Sym } from "../program.ts";
import {
  ANY,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  FIRST_REQUEST_NONE,
  type FirstRequest,
  IndexInfo,
  InstantiationClass,
  MAPPER_ID_IDENTITY,
  type MapperId,
  MarkerKind,
  NEVER,
  OfTypesTypeId,
  OriginKind,
  PRIMITIVE,
  PROP_FLAGS_HAS_DEEP_MAPPER,
  PROP_FLAGS_THISLESS,
  type Prop,
  type PropSource,
  PropSourceKind,
  Shape,
  type SigData,
  SigDataKind,
  type SigId,
  SigParam,
  SynthSig,
  TYPE_ID_BLANK,
  TYPE_ID_ERROR,
  TYPE_ID_NUMBER,
  TYPE_ID_UNIQUE_LITERAL,
  TYPE_ID_UNKNOWN,
  TYPE_ID_WILDCARD,
  TYPE_PARAMETER,
  TypeDataKind,
  type TypeId,
  TypeKeyKind,
  UNKNOWN,
  elemFlagsLabeledDeclaration,
  elemFlagsWithLabel,
  equalsPropSource,
  fnsCloneIn_ElemFlags2,
  getFirstOfPropSource,
  getValueOfPropSource,
  mapperIdIsLocal,
  typeArgumentsActual,
  typeArgumentsDeferredIn,
  typeIdIsLocal,
  typeIdIsNever,
  withFirstOfPropSource,
} from "../types.ts";
import { listDeref, listEq } from "../util.ts";

function filled8U32u32(x: [u32, u32]): Lasting<[u32, u32][]> {
  "use inline";
  return pinned(new Room8U32u32(new Array<[u32, u32]>(8).fill(x))).all;
}

/**
 * `Checker.typeParametersIn` of each type asked about and of each type under one. A type never changes, and refers only
 * to types created before it.
 */
export class TypeParametersIn implements Value {
  constructor(
    readonly ranges: Inline<Pinned<HashMap<TypeId, [u32, u32, u32], typeof OfTypesTypeId>>>,
    readonly pool: Inline<Pinned<Vec<TypeId>>>,
  ) {}

  static default(): TypeParametersIn {
    "use inline";
    return new TypeParametersIn(HashMap.default2(OfTypesTypeId), new Vec<u32>());
  }

  keep(this: Pinned<TypeParametersIn>, found: Pinned<TypeParametersUnder>): [u32, u32, u32] {
    const from = this.pool.length;
    for (const parameter of found.mentioned.all()) this.pool.push(parameter);
    const middle = this.pool.length;
    for (const parameter of found.own.all()) this.pool.push(parameter);
    const range = this.pool.length;
    this.ranges.insert(found.ty, [from, middle, range]);
    return [from, middle, range];
  }
}

/** A type whose list is being made. */
class TypeParametersUnder implements Value {
  constructor(
    public ty: TypeId,
    /** Those still to visit. */
    readonly parts: Inline<Pinned<Vec<TypeId>>>,
    readonly mentioned: Inline<Pinned<Vec<TypeId>>>,
    readonly own: Inline<Pinned<Vec<TypeId>>>,
  ) {}

  moved(): TypeParametersUnder {
    return new TypeParametersUnder(this.ty, this.parts.moved(), this.mentioned.moved(), this.own.moved());
  }

  become(this: Pinned<TypeParametersUnder>, other: TypeParametersUnder): void {
    this.ty = other.ty;
    this.parts.become(other.parts);
    this.mentioned.become(other.mentioned);
    this.own.become(other.own);
  }

  noteMentioned(this: Pinned<TypeParametersUnder>, parameter: TypeId): void {
    "use inline";
    if (!this.mentioned.all().includes(parameter)) this.mentioned.push(parameter);
  }

  noteOwn(this: Pinned<TypeParametersUnder>, parameter: TypeId): void {
    "use inline";
    if (!this.own.all().includes(parameter)) this.own.push(parameter);
  }
}

/**
 * A direct-mapped cache of results keyed by two numbers, not both 0. It belongs to one checker and
 * sits in front of a slower lookup. A new entry overwrites whatever occupied its slot.
 */
export class Recent implements Value {
  constructor(
    /**
     * The two key numbers, the result and a tag. Initially empty, then a power-of-two number of
     * entries.
     */
    readonly slots: Inline<Pinned<Vec<[u32, u32, u32, u32]>>>,
    /** A hash shifted right by this amount is a slot index. */
    public shift: u32,
    /** Number of entries inserted since the table last grew. */
    public added: usize,
  ) {}

  static default(): Recent {
    "use inline";
    return new Recent(new Vec<[u32, u32, u32, u32]>(), 0, 0);
  }

  slot(this: Pinned<Recent>, a: u32, b: u32): usize {
    "use inline";
    const both: u64 = wrapU64(u64(a) << 32n) | u64(b);
    return usizeOf(wrapU64(both * 0x9e3779b97f4a7c15n) >> u64(this.shift));
  }

  get(this: Pinned<Recent>, a: u32, b: u32): u32 | null {
    "use inline";
    const at = this.slot(a, b);
    if (at < this.slots.length) {
      const x = this.slots.room[at][0];
      const y = this.slots.room[at][1];
      const answer = this.slots.room[at][2];
      if (x === a && y === b) return answer;
    }
    return null;
  }

  put(this: Pinned<Recent>, a: u32, b: u32, answer: u32): void {
    "use inline";
    this.putTagged(a, b, answer, 0);
  }

  putTagged(this: Pinned<Recent>, a: u32, b: u32, answer: u32, tag: u32): void {
    "use inline";
    if (this.added === this.slots.length && this.added < RECENT_MAX_SLOTS) this.grow();
    this.added++;
    const slot = this.slot(a, b);
    this.slots.room[slot] = [a, b, answer, tag];
  }

  /** Most files need few slots, and the few that need many dominate the time. */
  grow(this: Pinned<Recent>): void {
    "use cold";
    const old = this.slots.length;
    const len = Math.max(old * 4, 64);
    this.slots.resize(len, [0, 0, 0, 0]);
    this.shift = (64 - ctz64(u64(len))) >>> 0;
    this.added = 0;
    // What was in slot `at` goes to one of the four from `4 * at`.
    for (let at = old - 1; at >= 0; at--) {
      const entry = this.slots.room[at];
      this.slots.room[at] = [0, 0, 0, 0];
      if (entry[0] !== 0 || entry[1] !== 0) this.slots.room[this.slot(entry[0], entry[1])] = entry;
    }
  }
}

const RECENT_MAX_SLOTS: usize = 1 << 14;

/**
 * `activeMappers`. tsgo caches the instantiations under a mapper for as long as an instantiation
 * with that mapper is in progress (`activeTypeMappersCaches`), and a hit in that cache doesn't add
 * to `instantiationCount`. The results are cached elsewhere here. This records what that cache
 * would hold, for the count.
 */
export class ActiveMappers implements Value {
  constructor(
    readonly mappers: Inline<Pinned<Vec<MapperId>>>,
    readonly activations: Inline<Pinned<Records<Activation>>>,
    public pushed: u32,
    readonly recentMapped: Inline<Pinned<Recent>>,
  ) {}

  static default(): ActiveMappers {
    "use inline";
    return new ActiveMappers(/* mappers */ new Vec<u32>(), new Records<Activation>(), /* pushed */ 0, /* recentMapped */ Recent.default());
  }

  /** `findActiveMapper` */
  find(this: Pinned<ActiveMappers>, mapper: MapperId): usize | null {
    "use inline";
    const all = this.mappers.all();
    return lastPositionFrom(0, all.length, i => all[i] === mapper);
  }

  /** 0 if there is none. */
  serialOfOutermost(this: Pinned<ActiveMappers>): u32 {
    "use inline";
    return this.activations.length > 0 ? this.activations.room[0].serial : 0;
  }

  /** True if an `instantiateCached` with `mapper` is in progress. */
  isActive(this: Pinned<ActiveMappers>, mapper: MapperId): boolean {
    return this.find(mapper) !== null;
  }

  /** True if no `instantiateCached` is in progress. */
  isEmpty(this: Pinned<ActiveMappers>): boolean {
    return this.mappers.length === 0;
  }

  /** `pushActiveMapper` */
  push(this: Pinned<ActiveMappers>, mapper: MapperId): void {
    "use inline";
    this.pushed = Math.max((this.pushed + 1) >>> 0, 1);
    const depth = this.mappers.length;
    this.mappers.push(mapper);
    if (depth < this.activations.length) {
      const activation = this.activations.room[depth];
      activation.serial = this.pushed;
      activation.params.count = 0;
      return;
    }
    this.activations.push(new Activation(this.pushed, SeenParams.default()));
  }

  /** `popActiveMapper` */
  pop(this: Pinned<ActiveMappers>): void {
    "use inline";
    if (this.mappers.length > 0) this.mappers.pop();
    const at = this.mappers.length;
    if (at < this.activations.length) {
      const activation = this.activations.room[at];
      if (activation.params.many !== null) activation.params.many = null;
    }
  }
}

class Activation implements Value {
  constructor(
    /** Unique, and never 0. Entries of `recentInstantiations` made under it are tagged with it. */
    public serial: u32,
    /** The type parameters instantiated under it. */
    readonly params: Inline<Pinned<SeenParams>>,
  ) {}

  moved(): Activation {
    return new Activation(this.serial, this.params.moved());
  }

  become(this: Pinned<Activation>, other: Activation): void {
    this.serial = other.serial;
    this.params.become(other.params);
  }
}

class SeenParams implements Value {
  constructor(
    readonly few: Inline<Lasting<u32[]>, 16>,
    public count: usize,
    public many: Pinned<HashSet<TypeId, typeof OfTypesTypeId>> | null,
  ) {}

  moved(): SeenParams {
    return new SeenParams(this.few.slice(), this.count, this.many);
  }

  become(this: Pinned<SeenParams>, other: SeenParams): void {
    copyOver(this.few, 0, other.few);
    this.count = other.count;
    this.many = other.many;
  }

  static default(): SeenParams {
    "use inline";
    return new SeenParams(new Array<u32>(16).fill(TYPE_ID_BLANK), 0, null);
  }

  insert(this: Pinned<SeenParams>, param: TypeId): boolean {
    "use inline";
    if (this.many !== null) return this.insertAmongMany(param);
    const all = this.few;
    const to = this.count;
    for (let i = 0; i < to; i++) {
      const seen = all[i];
      if (seen === param) return false;
    }
    const at = this.count;
    if (at < 16) {
      this.few[at] = param;
      this.count++;
      return true;
    }
    return this.insertAmongMany(param);
  }

  insertAmongMany(this: Pinned<SeenParams>, param: TypeId): boolean {
    "use noinline";
    const few = this.few;
    if (this.many === null) {
      const set = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
      for (const value of few) set.insert(value);
      this.many = set;
    }
    const many = this.many;
    return many.insert(param);
  }
}

/**
 * The one field that instantiating a property replaces, with its new value. It lets an
 * uninstantiated property be compared with an instantiated one without copying it.
 */
export const enum PropInstantiationKind {
  /** The type in `PropSource.Type` or `PropSource.Copy`. */
  Type,
  /** `Prop.mapper`, with any other source. */
  Mapper,
  /**
   * `Prop.mapper` of a mapped type's property whose key was stored separately
   * (`Types.separateKey`). This mapper includes the key.
   */
  MapperWithKey,
}
export type PropInstantiation =
  | { readonly kind: PropInstantiationKind.Type; readonly value: TypeId }
  | { readonly kind: PropInstantiationKind.Mapper; readonly value: MapperId }
  | { readonly kind: PropInstantiationKind.MapperWithKey; readonly value: MapperId };

/** Instantiates `prop`, the property it was computed for. */
export function propInstantiationApplyTo(self: PropInstantiation, prop: Pinned<Prop>): void {
  const source = prop.source;
  if (self.kind === PropInstantiationKind.Type && (source.kind === PropSourceKind.Type || source.kind === PropSourceKind.Copy)) {
    const new_ = self.value;
    const ty: Aim<TypeId> =
      source.kind === PropSourceKind.Type
        ? new ToPlace<u32>(
            () => getValueOfPropSource(prop.source),
            x => {
              prop.source = { kind: PropSourceKind.Type, value: x } as PropSource;
            },
          )
        : source.kind === PropSourceKind.Copy
          ? new ToPlace<u32>(
              () => getFirstOfPropSource(prop.source),
              x => {
                prop.source = withFirstOfPropSource(prop.source, x);
              },
            )
          : unreachable();
    aim<u32>(ty, new_);
    return;
  }
  if (self.kind === PropInstantiationKind.Type) return;
  if (self.kind === PropInstantiationKind.Mapper) {
    prop.mapper = self.value;
    return;
  }
  if (self.kind !== PropInstantiationKind.MapperWithKey) unreachable();
  prop.mapper = self.value;
  prop.nameType = TYPE_ID_BLANK;
}

/**
 * True if `applyTo(own)` and `other.applyTo(theirs)` would make `own` and `theirs` equal.
 * They have the same name.
 */
export function propInstantiationYieldsSamePropAs(
  self: PropInstantiation,
  own: Pinned<Prop>,
  other: PropInstantiation,
  theirs: Pinned<Prop>,
): boolean {
  let holds: boolean =
    own.flags === theirs.flags &&
    (self.kind === PropInstantiationKind.MapperWithKey ? TYPE_ID_BLANK : own.nameType) ===
      (other.kind === PropInstantiationKind.MapperWithKey ? TYPE_ID_BLANK : theirs.nameType);
  if (holds) {
    const mapperId =
      self.kind === PropInstantiationKind.Mapper || self.kind === PropInstantiationKind.MapperWithKey ? self.value : own.mapper;
    const otherMapperId =
      other.kind === PropInstantiationKind.Mapper || other.kind === PropInstantiationKind.MapperWithKey ? other.value : theirs.mapper;
    holds = mapperId === otherMapperId;
  }
  let holds2 = holds;
  if (holds2) {
    if (self.kind === PropInstantiationKind.Type && other.kind === PropInstantiationKind.Type) {
      const new_ = self.value;
      const otherNew = other.value;
      holds2 = new_ === otherNew;
      if (holds2) {
        const source = own.source;
        const theirsSource = theirs.source;
        if (source.kind === PropSourceKind.Type && theirsSource.kind === PropSourceKind.Type) {
          holds2 = true;
        } else if (source.kind === PropSourceKind.Copy && theirsSource.kind === PropSourceKind.Copy) {
          const declared = source.second;
          const hasValueDeclaration = source.third;
          const otherDeclared = theirsSource.second;
          const otherHasValueDeclaration = theirsSource.third;
          holds2 = hasValueDeclaration === otherHasValueDeclaration && typesPropsEq(declared, otherDeclared);
        } else {
          holds2 = false;
        }
      }
    } else if (self.kind === PropInstantiationKind.Type || other.kind === PropInstantiationKind.Type) {
      holds2 = false;
    } else {
      holds2 = equalsPropSource(own.source, theirs.source);
    }
  }
  return holds2;
}

/**
 * True if `applyTo(source)` would make `source` equal to `instantiated`, which has the same
 * name.
 */
export function propInstantiationMakes(self: PropInstantiation, instantiated: Pinned<Prop>, source: Pinned<Prop>): boolean {
  const nameType = self.kind === PropInstantiationKind.MapperWithKey ? TYPE_ID_BLANK : source.nameType;
  let holds: boolean = instantiated.flags === source.flags && instantiated.nameType === nameType;
  if (holds) {
    if (self.kind === PropInstantiationKind.Mapper || self.kind === PropInstantiationKind.MapperWithKey) {
      const mapper = self.value;
      holds = instantiated.mapper === mapper && equalsPropSource(instantiated.source, source.source);
    } else {
      const new_ = self.value;
      holds = instantiated.mapper === source.mapper;
      if (holds) {
        const instantiatedSource = instantiated.source;
        const source2 = source.source;
        if (instantiatedSource.kind === PropSourceKind.Type && source2.kind === PropSourceKind.Type) {
          holds = instantiatedSource.value === new_;
        } else if (instantiatedSource.kind === PropSourceKind.Copy && source2.kind === PropSourceKind.Copy) {
          const ty = instantiatedSource.first;
          const declared = instantiatedSource.second;
          const hasValueDeclaration = instantiatedSource.third;
          const declaredOfSource = source2.second;
          const sourceHasValueDeclaration = source2.third;
          holds = ty === new_ && hasValueDeclaration === sourceHasValueDeclaration && typesPropsEq(declared, declaredOfSource);
        } else {
          holds = false;
        }
      }
    }
  }
  return holds;
}

export function mapperFrom(self: Checker, params: Lasting<TypeId[]>, args: Lasting<TypeId[]>): MapperId {
  const pairs = pinned(new Vec<[u32, u32]>(64));
  const count = Math.min(params.length, args.length);
  for (let i = 0; i < count; i++) {
    const param = params[i];
    const arg = args[i];
    pairs.push([param, arg]);
  }
  return checkerTypes(self).mapperOf(pairs.all());
}

/**
 * Returns `mapper`'s pairs sorted by type parameter declaration, like `typeParameters` and
 * `outerTypeParameters`. A mapper stores them in `arrival_order`, which depends on the
 * schedule, so nothing observable may depend on the stored order. That includes evaluation
 * order: a creation stamp is exact only if a transaction evaluates in the same order as
 * sequential execution.
 */
export function mappingInDeclarationOrder(
  self: Checker,
  mapper: MapperId,
): Cow<Lasting<[TypeId, TypeId][]>, Pinned<Vec<[TypeId, TypeId]>>> {
  const stored = checkerTypes(self).mapping(mapper);
  let holds: boolean = stored.length <= 1;
  if (!holds) {
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, stored.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: boolean = true;
    for (let item = from; item < end; item++) {
      const param = stored[item - 1][0];
      const again2 = check_Data(self, param);
      const x: [u8, u32, u32] = again2.it.kind === TypeDataKind.TypeParam ? [0, again2.it.first, again2.it.second] : [1, 0, 0];
      const storedParam = stored[item][0];
      const again3 = check_Data(self, storedParam);
      const x2: [u8, u32, u32] = again3.it.kind === TypeDataKind.TypeParam ? [0, again3.it.first, again3.it.second] : [1, 0, 0];
      const x3 = x[0];
      const x4 = x2[0];
      const x5 = x[1];
      const x6 = x2[1];
      const x7 = x[2];
      const x8 = x2[2];
      if (!((orderOf(x3, x4) || orderOf(x5, x6) || orderOf(x7, x8)) < 0)) {
        found = false;
        break;
      }
    }
    holds = found;
  }
  if (holds) return { kind: CowKind.Borrowed, value: stored };
  const pairs = pinned(vecCopied(stored));
  // Clones of one declaration, and the `this` types of nested classes, share a key.
  sortPart(pairs.room, 0, pairs.length, (x, y) => {
    const param = x[0];
    const paramData = check_Data(self, param);
    const paramDataX: [u8, u32, u32] =
      paramData.it.kind === TypeDataKind.TypeParam ? [0, paramData.it.first, paramData.it.second] : [1, 0, 0];
    const param2 = y[0];
    const data2 = check_Data(self, param2);
    const x2: [u8, u32, u32] = data2.it.kind === TypeDataKind.TypeParam ? [0, data2.it.first, data2.it.second] : [1, 0, 0];
    const paramDataXX = paramDataX[0];
    const x3 = x2[0];
    const x4 = paramDataX[1];
    const x5 = x2[1];
    const x6 = paramDataX[2];
    const x7 = x2[2];
    const order = orderOf(paramDataXX, x3) || orderOf(x4, x5) || orderOf(x6, x7);
    return order !== 0 ? order : contentOrder(self, x[0], y[0]);
  });
  return { kind: CowKind.Owned, value: pairs };
}

function instantiatesOnlyTypeParameters(self: Checker, pairs: Lasting<[TypeId, TypeId][]>): boolean {
  "use inline";
  const types = checkerTypes(self);
  return (
    self.instantiationDepth < 100 &&
    self.instantiationCount + pairs.length < 0x4c4b40 &&
    pairs.every(x => types.instantiationClass(x[1]) !== InstantiationClass.Other)
  );
}

/** Returns the mapper that applies `first`, then `second`. See `unresolvedMembers`. */
export function compose(self: Checker, first: MapperId, second: MapperId): MapperId {
  "use inline";
  if (first === MAPPER_ID_IDENTITY) return second;
  if (second === MAPPER_ID_IDENTITY) return first;
  return composeTwo(self, first, second);
}

/**
 * `compose` of the mapper of an inherited member and that of the type that has the member.
 * `resolveObjectTypeMembers` instantiates one base type after another. If each has an argument with one level more than
 * the one before, `T[][]..`, all levels are never instantiated at once, so they don't count as depth.
 */
export function composeForMember(self: Checker, prop: Pinned<Prop>, first: MapperId, second: MapperId): MapperId {
  "use inline";
  if ((prop.flags & PROP_FLAGS_HAS_DEEP_MAPPER) === 0) return compose(self, first, second);
  return composeByLevels(self, first, second);
}

function composeByLevels(self: Checker, first: MapperId, second: MapperId): MapperId {
  "use cold";
  if (first === MAPPER_ID_IDENTITY || second === MAPPER_ID_IDENTITY) return compose(self, first, second);
  if (self.indexInfosInInstantiation.length === 0) {
    const known = self.composedByLevels.get(first, second);
    if (known !== null) return known;
  }
  const scope = beginScope(self);
  const hits = self.instantiationLimitHits;
  const pairs = pinned(mappingByLevels(self, first, second));
  const all = checkerTypes(self).mapping(second);
  for (const [param, value] of all) if (checkerTypes(self).map(first, param) === null) pairs.push([param, value]);
  const composed = checkerTypes(self).mapperOf(pairs.all());
  const isFinal = endScopeOfLevels(self, scope, hits);
  // Same rule as for `recentInstantiations`.
  if (isFinal && (mapperIdIsLocal(first) || mapperIdIsLocal(second) || !mapperIdIsLocal(composed)))
    self.composedByLevels.put(first, second, composed);
  return composed;
}

/** True if nothing provisional was read since `scope` began, when `instantiationLimitHits` was `hits`. */
function endScopeOfLevels(self: Checker, scope: Scope, hits: u64): boolean {
  return (
    !(endScopeByCounters(self, scope) instanceof ThrownTaskOpen) &&
    self.instantiationLimitHits === hits &&
    self.indexInfosInInstantiation.length === 0
  );
}

/** `mapMapper`, as `composeForMember`. */
export function mapMapperForMember(self: Checker, first: MapperId, second: MapperId, isFirstDeep: boolean): MapperId {
  if (second === MAPPER_ID_IDENTITY || !isFirstDeep) return mapMapper(self, first, second);
  const pairs = pinned(mappingByLevels(self, first, second));
  return checkerTypes(self).mapperOf(pairs.all());
}

/** True if `mapper` maps to a type reference with so many levels that `instantiationDepth` might reach its limit. */
export function mapsToDeepReferences(self: Checker, mapper: MapperId): boolean {
  const all = checkerTypes(self).mapping(mapper);
  let found: boolean = false;
  for (const item of all) {
    const room = pinned(
      new Successors<TypeId>(item[1], given => {
        const typeIds = argumentsOfOpenReference(self, given);
        if (typeIds === null) return null;
        let found: u32 | null = null;
        for (const typeId of typeIds) {
          if (argumentsOfOpenReference(self, typeId) !== null) {
            found = typeId;
            break;
          }
        }
        return found;
      }),
    );
    let found2: u32 | null = null;
    let count = 0;
    for (let next: TypeId | null = room.iteratorNext(); next !== null; next = room.iteratorNext()) {
      if (!(count++ >= 32)) continue;
      found2 = next;
      break;
    }
    if (found2 !== null) {
      found = true;
      break;
    }
  }
  return found;
}

/** The arguments of a type reference that mentions type parameters, if it's instantiated by its arguments alone. */
function argumentsOfOpenReference(self: Checker, ty: TypeId): Lasting<TypeId[]> | null {
  if (checkerTypes(self).instantiationClass(ty) !== InstantiationClass.Other) return null;
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.Ref) {
    const args = it.args;
    if (storedAlias(self, ty) === null) return typeArgumentsActual(args);
  }
  return null;
}

function mappingByLevels(self: Checker, first: MapperId, second: MapperId): Vec<[TypeId, TypeId]> {
  "use cold";
  const mapping = mappingInDeclarationOrder(self, first);
  const instantiated = pinned(HashMap.default2<TypeId, TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
  const all = cowDeref<[TypeId, TypeId]>(mapping);
  const vec = pinned(new Vec<[u32, u32]>(64));
  vec.reserve(all.length);
  for (const [param, value] of all) {
    const new_ =
      value === param ? (checkerTypes(self).map(second, param) ?? param) : instantiateByLevels(self, value, second, instantiated);
    vec.push([param, new_]);
  }
  return vec.moved();
}

/** `instantiate` from the innermost level of nested type references outward. */
function instantiateByLevels(
  self: Checker,
  ty: TypeId,
  mapper: MapperId,
  instantiated: Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>,
): TypeId {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Ref) return instantiate(self, ty, mapper);
  const target = tyData.it.target;
  const args = argumentsOfOpenReference(self, ty);
  if (!(args !== null && !isStackLow(self))) return instantiate(self, ty, mapper);
  if (self.indexInfosInInstantiation.length === 0) {
    const known = self.instantiatedByLevels.get(ty, mapper);
    if (known !== null) return known;
  }
  const finish = instantiated.lookUp(ty);
  if (finish !== undefined) {
    const known = finish;
    return known;
  }
  const scope = beginScope(self);
  const hits = self.instantiationLimitHits;
  const newArgs = pinned(new Vec<u32>(64));
  newArgs.reserve(args.length);
  for (const arg of args) newArgs.push(instantiateByLevels(self, arg, mapper, instantiated));
  const new_ = internKey(self, { kind: TypeKeyKind.Ref, target, args: newArgs.all() });
  const isFinal = endScopeOfLevels(self, scope, hits);
  if (isFinal && (typeIdIsLocal(ty) || mapperIdIsLocal(mapper) || !typeIdIsLocal(new_))) self.instantiatedByLevels.put(ty, mapper, new_);
  instantiated.insert(ty, new_);
  return new_;
}

/** `compose` of two mappers that aren't the identity. */
function composeTwo(self: Checker, first: MapperId, second: MapperId): MapperId {
  const cachedMapper = self.recentComposed.get(first, second);
  if (cachedMapper !== null) return cachedMapper;
  const result = self.p.composed.getOrHash(self.task, [first, second]);
  if (!(result instanceof ThrownU64)) {
    const cachedMapper = result;
    self.recentComposed.put(first, second, cachedMapper);
    return cachedMapper;
  }
  const spread = result.error;
  const scope = beginScope(self);
  self.unresolvedMembers.push([second, scope.frames]);
  const {
    unresolvedMembersHits: hits,
    membersInPlaceHits: inPlace,
    membersInPlaceHitAt: hitAt,
    lowestUnresolvedMembersHit: lowestBelow,
  } = self;
  self.lowestUnresolvedMembersHit = 0xffffffff;
  const pairs = pinned(new Vec<[u32, u32]>(64));
  for (const item of cowDeref<[TypeId, TypeId]>(mappingInDeclarationOrder(self, first))) {
    const param = item[0];
    pairs.push([param, instantiate(self, item[1], second)]);
  }
  const mapping = checkerTypes(self).mapping(second);
  for (const [param, value] of mapping) if (checkerTypes(self).map(first, param) === null) pairs.push([param, value]);
  const composed = checkerTypes(self).mapperOf(pairs.all());
  if (self.unresolvedMembers.length > 0) self.unresolvedMembers.pop();
  const lowest = self.lowestUnresolvedMembersHit;
  self.lowestUnresolvedMembersHit = lowestBelow;
  // `resolveObjectTypeMembers` installs the members with the base types it has instantiated,
  // regardless of which members were installed in the meantime. See `membersInPlaceHits`.
  const marks = wrapU64(self.membersInPlaceHits - inPlace);
  const cacheableMark = nonCacheableMark(self);
  const isOpen = !(cacheableMark[0] === wrapU64(scope.counters[0] + marks) && cacheableMark[1] === scope.counters[1]);
  if (
    !isOpen &&
    marks !== 0n &&
    marks === wrapU64(self.unresolvedMembersHits - hits) &&
    lowest >= self.unresolvedMembers.length &&
    self.lowestTaint >= scope.frames
  ) {
    // Only the members of this type reference were read unresolved. No caller has seen
    // the marks.
    self.unresolvedMembersHits = hits;
    self.membersInPlaceHits = inPlace;
    self.cycles = scope.counters[0];
    self.membersInPlaceHitAt = hitAt;
    self.lowestTaint = USIZE_MAX;
  } else {
    self.lowestUnresolvedMembersHit = Math.min(lowestBelow, lowest);
  }
  const endScope = endScopeAs(self, scope, isOpen);
  if (!(endScope instanceof ThrownTaskOpen)) {
    const storedMapper = self.p.composed.insertAbsent(self.task, spread, [first, second], composed, endScope);
    // Same rule as for `recentInstantiations`.
    if (mapperIdIsLocal(first) || mapperIdIsLocal(second) || !mapperIdIsLocal(storedMapper))
      self.recentComposed.put(first, second, storedMapper);
    return storedMapper;
  }
  return composed;
}

/** Applies `first`, then `second`, but only for the parameters `first` maps. */
export function mapMapper(self: Checker, first: MapperId, second: MapperId): MapperId {
  if (first === MAPPER_ID_IDENTITY || second === MAPPER_ID_IDENTITY) return first;
  const mapped = self.activeMappers.recentMapped.get(first, second);
  if (mapped !== null) return mapped;
  const types = checkerTypes(self);
  const stored = types.mapping(first);
  const few = filled8U32u32([TYPE_ID_BLANK, TYPE_ID_BLANK]);
  if (stored.length > 8) return mapMapperInDeclarationOrder(self, first, second);
  const pairs = subarray(few, 0, stored.length);
  let changed: boolean = false;
  let instantiated: usize | null = null;
  const count = Math.min(pairs.length, stored.length);
  for (let at = 0; at < count; at++) {
    const [param, value] = stored[at];
    let new_: TypeId;
    if (value === param) {
      new_ = types.map(second, param) ?? param;
    } else if (types.instantiationClass(value) === InstantiationClass.Unchanged) {
      new_ = value;
    } else if (instantiated === null) {
      instantiated = at as usize | null;
      new_ = value;
    } else {
      return mapMapperInDeclarationOrder(self, first, second);
    }
    changed ||= new_ !== value;
    pairs[at] = [param, new_];
  }
  if (instantiated !== null) {
    const new_ = instantiate(self, pairs[instantiated][1], second);
    changed ||= new_ !== pairs[instantiated][1];
    pairs[instantiated] = [pairs[instantiated][0], new_];
  }
  const mapped2 = changed ? types.mapperOf(pairs) : first;
  if (instantiated === null) self.activeMappers.recentMapped.put(first, second, mapped2);
  return mapped2;
}

function mapMapperInDeclarationOrder(self: Checker, first: MapperId, second: MapperId): MapperId {
  "use noinline";
  const mapping = mappingInDeclarationOrder(self, first);
  const pairs = pinned(roomy<[u32, u32]>(cowDeref<[TypeId, TypeId]>(mapping).length, 64));
  let changed: boolean = false;
  const all = cowDeref<[TypeId, TypeId]>(mapping);
  for (const [param, value] of all) {
    const new_ = value === param ? (checkerTypes(self).map(second, param) ?? param) : instantiate(self, value, second);
    changed ||= new_ !== value;
    pairs.push([param, new_]);
  }
  if (!changed) return first;
  return checkerTypes(self).mapperOf(pairs.all());
}

/**
 * Runs `worker` inside `instantiateTypeWithAlias`'s bookkeeping. `worker` instantiates with
 * `mapper` and neither reads nor writes `Program.instantiations`.
 */
export function inInstantiation(self: Checker, mapper: MapperId, worker: (a: Checker) => TypeId): TypeId {
  if ((self.instantiationDepth >= 100 || self.instantiationCount >= 0x4c4b40) && !resetInstantiationCountIfIdle(self))
    return instantiationTooDeep(self);
  const isActive = self.activeMappers.isActive(mapper);
  self.instantiationCount = (self.instantiationCount + 1) >>> 0;
  self.instantiationDepth = (self.instantiationDepth + 1) >>> 0;
  if (!isActive) self.activeMappers.push(mapper);
  self.instantiationsComputed = wrapU64(self.instantiationsComputed + 1n);
  const result = worker(self);
  if (!isActive) self.activeMappers.pop();
  self.instantiationDepth = (self.instantiationDepth - 1) >>> 0;
  return result;
}

/**
 * `instantiateType(baseType, mapper)` in `resolveObjectTypeMembers` of a tuple with the
 * elements `flags`, and `instantiateIndexInfos` for the members of the result. Here `Array`'s
 * members are instantiated lazily, so nothing is created. This only counts the calls, and
 * fails where the innermost of them would.
 */
export function countInstantiationOfTupleBaseType(self: Checker, flags: Lasting<Wide[]>): void {
  // `getTupleBaseType`: a variadic element `T` is `T[number]`.
  const elements = flags.length;
  let count = 0;
  for (const flag of flags) {
    if (!flag.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) continue;
    count++;
  }
  const variadic = count >>> 0;
  // `Array<..>`, the union if there is more than one element, the elements, and the type
  // parameters in `T[number]`.
  let levels: u32;
  let calls: u32;
  if (elements === 0) {
    levels = 0;
    calls = 0;
  } else if (elements === 1) {
    levels = 1;
    calls = 2;
  } else {
    levels = 2;
    calls = (2 + elements) >>> 0;
  }
  const levels2 = (levels + bitOf(variadic !== 0)) >>> 0;
  if (((self.instantiationDepth + levels2) >>> 0 >= 100 || self.instantiationCount >= 0x4c4b40) && !resetInstantiationCountIfIdle(self))
    instantiationTooDeep(self);
  self.instantiationCount = saturatingAddU32(self.instantiationCount, (((calls + variadic) >>> 0) + 1) >>> 0);
}

export function instantiateAll(self: Checker, types: Lasting<TypeId[]>, mapper: MapperId): Vec<TypeId> {
  "use inline";
  const instantiated = pinned(new Vec<u32>(64));
  if (types.length > 8) instantiated.reserve(types.length);
  for (const t of types) instantiated.push(instantiate(self, t, mapper));
  return instantiated.moved();
}

/** `instantiateAll`, returning a list that can be stored. */
export function instantiateList(self: Checker, types: Lasting<TypeId[]>, mapper: MapperId): Lasting<TypeId[]> {
  const count = types.length;
  const list = pinned(roomy<u32>(count));
  for (const type2 of types) list.push(instantiate(self, type2, mapper));
  return list.all();
}

/** `getInstantiatedSymbol` */
export function instantiateProp(self: Checker, prop: Pinned<Prop>, mapper: MapperId): void {
  propInstantiationApplyTo(instantiationOfProp(self, prop, mapper), prop);
}

/** Returns what `instantiateProp` would change in `prop`. */
export function instantiationOfProp(self: Checker, prop: Pinned<Prop>, mapper: MapperId): PropInstantiation {
  const source = prop.source;
  let ty: TypeId;
  arm: {
    switch (source.kind) {
      case PropSourceKind.Type:
        ty = source.value;
        break arm;
      case PropSourceKind.Copy:
        ty = source.first;
        break arm;
      case PropSourceKind.Mapped:
        if (mapper !== MAPPER_ID_IDENTITY && mapsToClosedTypes(self, prop.mapper)) {
          const ty = checkerTypes(self).separateKey(prop);
          if (ty === null || isClosedType(self, ty)) {
            // FOR SPEED: a mapped type's property keeps its mapper if that maps only to types
            // without type variables. Its type is the template under that mapper, which has an
            // entry for every type parameter the template mentions, so there's nothing left for
            // `mapper` to replace. An interface that extends `Omit<..>` has hundreds of these, each
            // with its own mapper, and every intersection that contains the interface maps its
            // `this` again.
            return { kind: PropInstantiationKind.Mapper, value: prop.mapper };
          }
        }
        if (mapper !== MAPPER_ID_IDENTITY && checkerTypes(self).separateKey(prop) !== null) {
          const withKey = mapperOfProp(self, prop);
          const composed = compose(self, withKey, mapper);
          if (composed === withKey) return { kind: PropInstantiationKind.Mapper, value: prop.mapper };
          return { kind: PropInstantiationKind.MapperWithKey, value: composed };
        }
        break;
    }
    return { kind: PropInstantiationKind.Mapper, value: composeForMember(self, prop, prop.mapper, mapper) };
  }
  return { kind: PropInstantiationKind.Type, value: instantiate(self, ty, mapper) };
}

/** True if no mapper changes `ty`. */
function isClosedType(self: Checker, ty: TypeId): boolean {
  "use inline";
  return checkerTypes(self).instantiationClass(ty) === InstantiationClass.Unchanged;
}

/** True if no mapper changes any of the types that `mapper` maps to. */
function mapsToClosedTypes(self: Checker, mapper: MapperId): boolean {
  const types = checkerTypes(self);
  return types.mapping(mapper).every(x => types.instantiationClass(x[1]) === InstantiationClass.Unchanged);
}

/**
 * `instantiateType(t, c.restrictiveMapper)` and `instantiateType(t, c.permissiveMapper)`, with
 * `map` as the mapper. A deferred type records the mapping of each of its outer type
 * parameters, so a mapper reaches the type parameters `anyTypeIn` finds and no others.
 * `getObjectTypeInstantiation` maps the outer type parameters, so those declared by a
 * signature in `t` are left as they are. tsgo makes the call once per `t`. `mayCache` is
 * called after `map` was used, and returns whether `map` will return the same results from now
 * on.
 */
function instantiateTypeParameters(
  self: Checker,
  t: TypeId,
  fixed: FixedMapper,
  map: (a: Checker, b: TypeId) => TypeId,
  mayCache: (a: Checker) => boolean,
): TypeId {
  if ((checkerFlags(self, t) & (PRIMITIVE | ANY | UNKNOWN | NEVER)) !== 0) return t;
  const cachedType = cachedWithFixedMapper(self, fixed, t);
  if (cachedType !== null) return cachedType;
  const forgotten = self.links.restrictiveResets;
  const typeId = deriveSettled(
    self,
    c => deriveInstantiationOfTypeParameters(c, t, map),
    (c2, [, mapper]) => {
      return isMapperIdle(c2, mapper) && mayCache(c2) && c2.links.restrictiveResets === forgotten;
    },
  );
  const instantiated = typeId[0][0];
  const stored = typeId[1];
  if (stored !== null) cacheWithFixedMapper(self, fixed, t, instantiated, stored);
  return instantiated;
}

/** Also returns the mapper. */
function deriveInstantiationOfTypeParameters(self: Checker, t: TypeId, map: (a: Checker, b: TypeId) => TypeId): [TypeId, MapperId] {
  const [from, middle, to]: [u32, u32, u32] = typeParametersIn(self, t);
  if (from === middle) return [t, MAPPER_ID_IDENTITY];
  const pool = self.typeParametersIn.pool;
  const mentioned = subarray(pool.room, from, middle);
  const own = subarray(pool.room, middle, to);
  const pairs = pinned(new Vec<[u32, u32]>(64));
  for (const part of mentioned) {
    const mapped = map(self, part);
    if (part !== mapped && !own.includes(part)) pairs.push([part, mapped]);
  }
  const mapper = checkerTypes(self).mapperOf(pairs.all());
  return [instantiate(self, t, mapper), mapper];
}

/**
 * Where `TypeParametersIn.pool` lists what `anyTypeIn(t, true, ..)` meets: from the first number to the second the
 * type parameters, in the order in which it first meets them, and from there to the third those that signatures made
 * by the checker declare.
 */
function typeParametersIn(self: Checker, t: TypeId): [u32, u32, u32] {
  if (
    !mayMentionTypeParameter(self, t) &&
    (checkerFlags(self, t) & TYPE_PARAMETER) === 0 &&
    check_Data(self, t).it.kind !== TypeDataKind.Synth
  )
    return [0, 0, 0];
  const finish = self.typeParametersIn.ranges.find(t);
  if (finish !== null) {
    const known = self.typeParametersIn.ranges.rows.values.room[finish];
    return known;
  }
  const signatures = pinned(new Vec<u32>(64));
  const walk = pinned(recordsOver(recordsOf<TypeParametersUnder>([beginListingTypeParameters(self, t, signatures)])));
  for (;;) {
    const last = walk.length - 1;
    if (walk.length === 0) unreachable();
    const innermost = walk.room[last];
    // The last listed first, like `anyTypeIn`.
    const part = innermost.parts.length > 0 ? innermost.parts.pop() : null;
    let range: [u32, u32, u32];
    if (part !== null) {
      const known = self.typeParametersIn.ranges.lookUp(part);
      if (known !== undefined) {
        range = known;
      } else {
        if ((checkerFlags(self, part) & TYPE_PARAMETER) !== 0) {
          innermost.noteMentioned(part);
          continue;
        }
        if (mayMentionTypeParameter(self, part) || check_Data(self, part).it.kind === TypeDataKind.Synth) {
          walk.push(beginListingTypeParameters(self, part, signatures));
          continue;
        }
        continue;
      }
    } else {
      const done = (walk.length > 0 ? pinned(walk.pop()) : null)!;
      const range2 = self.typeParametersIn.keep(done);
      if (walk.length === 0) return range2;
      range = range2;
    }
    const [from, middle, to] = range;
    const walkLast = walk.length - 1;
    if (walk.length === 0) unreachable();
    const outer = walk.room[walkLast];
    const pool = self.typeParametersIn.pool;
    for (let i = from; i < middle; i++) outer.noteMentioned(pool.room[i]);
    for (let i = middle; i < to; i++) outer.noteOwn(pool.room[i]);
  }
}

function beginListingTypeParameters(self: Checker, ty: TypeId, signatures: Pinned<Vec<SigId>>): TypeParametersUnder {
  const under = pinned(
    new TypeParametersUnder(ty, /* parts */ new Vec<u32>(64), /* mentioned */ new Vec<u32>(64), /* own */ new Vec<u32>(64)),
  );
  if ((checkerFlags(self, ty) & TYPE_PARAMETER) !== 0) {
    under.mentioned.push(ty);
  } else {
    const tyData = check_Data(self, ty);
    if (tyData.it.kind === TypeDataKind.Synth) {
      const shape = tyData.it.value;
      const all = shape.call.all();
      const shapeAll = shape.construct.all();
      for (const sig of all) {
        const sig2 = checkerTypes(self).sig(sig);
        if (sig2.kind === SigDataKind.Synth) {
          const typeParams = sig2.value.typeParams;
          for (const typeParam of typeParams) under.noteOwn(typeParam);
        }
      }
      for (const sig of shapeAll) {
        const sig2 = checkerTypes(self).sig(sig);
        if (sig2.kind === SigDataKind.Synth) {
          const typeParams = sig2.value.typeParams;
          for (const typeParam of typeParams) under.noteOwn(typeParam);
        }
      }
    }
  }
  if (mayMentionTypeParameter(self, ty)) listParts(self, ty, true, under.parts, signatures);
  return under.moved();
}

/**
 * `getRestrictiveInstantiation`, with `getRestrictiveTypeParameter`. Restrictive type
 * parameters map to themselves, so the restrictive instantiation of a restrictive instantiation is itself.
 */
function restrictiveInstantiation(self: Checker, t: TypeId): TypeId {
  if (self.pinnedRestrictiveInstantiations.rows.keys.length !== 0) {
    const pinned = self.pinnedRestrictiveInstantiations.lookUp(t);
    if (pinned !== undefined) {
      return pinned;
    }
  }
  const outerFlag = self.leftARenamedParamUnchanged;
  self.leftARenamedParamUnchanged = false;
  const map = (c: Checker, param: TypeId): TypeId => {
    const it = check_Data(c, param).it;
    switch (it.kind) {
      case TypeDataKind.TypeParam: {
        if (c.unresolvedRenamedParams.has(param)) {
          // `tp.constraint == nil && getConstraintDeclaration(tp) == nil`
          c.leftARenamedParamUnchanged = true;
          // `getConstraintDeclaration(tp) == nil`
          // A clone may have been assigned a constraint (`tp.constraint == nil`):
          // `syntheticParam` of `reportErrorResults`.
          return param;
        }
        if (it.third === MAPPER_ID_IDENTITY) {
          const { first: file, second: tp } = it;
          if (typeNodeIdIsNone(checkerHir(c, file).typeParams[tp].constraint)) return param;
        }
        break;
      }
      case TypeDataKind.Marker:
        if (
          it.value.kind === MarkerKind.Super ||
          it.value.kind === MarkerKind.Other ||
          it.value.kind === MarkerKind.SuperForCheck ||
          it.value.kind === MarkerKind.Restrictive
        )
          return param;
        break;
    }
    return intern(c, new Held({ kind: TypeDataKind.Marker, value: { kind: MarkerKind.Restrictive, value: param } }));
  };
  // A result with such a type parameter goes in `pinnedRestrictiveInstantiations`, for as
  // long as it's valid.
  const ty = instantiateTypeParameters(self, t, FixedMapper.Restrictive, map, c => !c.leftARenamedParamUnchanged);
  // Only `getConstraintOfDistributiveConditionalType` reads this set.
  if (check_Data(self, ty).it.kind === TypeDataKind.Cond) self.restrictiveInstantiations.insert(ty);
  const old = self.leftARenamedParamUnchanged;
  self.leftARenamedParamUnchanged = outerFlag;
  if (old) {
    self.pinnedRestrictiveInstantiations.insert(t, ty);
    self.pinnedRestrictiveInstantiations.insert(ty, ty);
  }
  return ty;
}

/** `getPermissiveInstantiation` */
export function permissiveInstantiation(self: Checker, t: TypeId): TypeId {
  "use inline";
  const map = (given: Checker, given2: TypeId): TypeId => TYPE_ID_WILDCARD;
  return instantiateTypeParameters(self, t, FixedMapper.Permissive, map, given => true);
}

/** `instantiateType(t, c.uniqueLiteralMapper)` */
export function uniqueLiteralFilledInstantiation(self: Checker, t: TypeId): TypeId {
  "use inline";
  const map = (given: Checker, given2: TypeId): TypeId => TYPE_ID_UNIQUE_LITERAL;
  return instantiateTypeParameters(self, t, FixedMapper.UniqueLiteral, map, given => true);
}

export function isAssignableRestrictive(self: Checker, source: TypeId, target: TypeId): boolean {
  "use inline";
  const source2 = restrictiveInstantiation(self, source);
  const target2 = restrictiveInstantiation(self, target);
  return isAssignable(self, source2, target2);
}

export function isAssignablePermissive(self: Checker, source: TypeId, target: TypeId): boolean {
  const source2 = permissiveInstantiation(self, source);
  const target2 = permissiveInstantiation(self, target);
  return isAssignable(self, source2, target2);
}

/** `instantiateTypeWithAlias` */
export function instantiate(self: Checker, ty: TypeId, mapper: MapperId): TypeId {
  "use inline";
  if (mapper === MAPPER_ID_IDENTITY) return ty;
  return instantiateWith(self, ty, mapper);
}

function instantiateWith(self: Checker, ty: TypeId, mapper: MapperId): TypeId {
  return instantiateAs(self, ty, mapper, false, false);
}

/**
 * Same as `instantiate`, but caches the result in `Program.instantiations` if it's slow to compute again. Use it
 * where tsgo caches the result permanently: the type of an instantiated symbol (`links.resolvedType`) and a type
 * alias instantiation (`links.instantiations`). A program can re-read more of these than `recentInstantiations`
 * holds, and from other files, which another checker may check.
 */
function instantiateAndCache(self: Checker, ty: TypeId, mapper: MapperId): TypeId {
  if (mapper === MAPPER_ID_IDENTITY) return ty;
  return instantiateAs(self, ty, mapper, false, true);
}

function instantiateAndCacheAfterRecentMiss(self: Checker, ty: TypeId, mapper: MapperId): TypeId {
  if (mapper === MAPPER_ID_IDENTITY) return ty;
  return instantiateAs(self, ty, mapper, true, true);
}

function instantiateAs<IS_CACHED_BY_TSGO extends Exact<boolean>, HAS_MISSED_RECENT extends Exact<boolean>>(
  self: Checker,
  ty: TypeId,
  mapper: MapperId,
  hasMissedRecent: HAS_MISSED_RECENT,
  isCachedByTsgo: IS_CACHED_BY_TSGO,
): TypeId {
  "use inline";
  const class_ = checkerTypes(self).instantiationClass(ty);
  if (class_ === InstantiationClass.Unchanged) return ty;
  // This comes before any cache, because at the limit tsgo fails every instantiation, even a
  // type parameter's.
  if (self.instantiationDepth >= 100 || self.instantiationCount >= 0x4c4b40) {
    if (!resetInstantiationCountIfIdle(self)) return instantiationTooDeep(self);
  }
  const active = self.activeMappers.find(mapper);
  if ((class_ as InstantiationClass) === InstantiationClass.TypeParameter) {
    const seen = active !== null ? self.activeMappers.activations.room[active].params : null;
    if (seen === null || seen.insert(ty)) self.instantiationCount = (self.instantiationCount + 1) >>> 0;
    return checkerTypes(self).map(mapper, ty) ?? ty;
  }
  const serial = active !== null ? self.activeMappers.activations.room[active].serial : 0;
  if (!hasMissedRecent && self.indexInfosInInstantiation.length === 0) {
    const slot = self.recentInstantiations.slot(ty, mapper);
    const x: [u32, Aim<u32>] | null =
      slot < self.recentInstantiations.slots.length &&
      self.recentInstantiations.slots.room[slot][0] === ty &&
      self.recentInstantiations.slots.room[slot][1] === mapper
        ? [
            self.recentInstantiations.slots.room[slot][2],
            new ToPlace<u32>(
              () => self.recentInstantiations.slots.room[slot][3],
              x2 => {
                self.recentInstantiations.slots.room[slot] = [
                  self.recentInstantiations.slots.room[slot][0],
                  self.recentInstantiations.slots.room[slot][1],
                  self.recentInstantiations.slots.room[slot][2],
                  x2,
                ];
              },
            ),
          ]
        : null;
    if (x !== null) {
      const [known, tag] = x;
      if (serial === 0 || aimed<u32>(tag) !== serial) {
        aim<u32>(tag, serial);
        self.instantiationCount = (self.instantiationCount + 1) >>> 0;
      }
      return known;
    }
  }
  self.instantiationCount = (self.instantiationCount + 1) >>> 0;
  return instantiateCached(self, ty, mapper, serial, isCachedByTsgo);
}

/**
 * `instantiate` of the type parameter `param` with a mapper that tsgo creates for this one call, so it isn't an
 * active mapper. `target` is the type it maps `param` to, if any. No mapper is created here.
 */
export function instantiateTypeParameterOnce(self: Checker, param: TypeId, target: TypeId | null): TypeId {
  if ((self.instantiationDepth >= 100 || self.instantiationCount >= 0x4c4b40) && !resetInstantiationCountIfIdle(self))
    return instantiationTooDeep(self);
  self.instantiationCount = (self.instantiationCount + 1) >>> 0;
  return target ?? param;
}

/** Returns `instantiate(ty, mapper)` if nothing has to be computed for it. */
export function instantiationIfKnown(self: Checker, ty: TypeId, mapper: MapperId): TypeId | null {
  if (mapper === MAPPER_ID_IDENTITY) return ty;
  const instantiationClass = checkerTypes(self).instantiationClass(ty);
  if (instantiationClass === InstantiationClass.Unchanged) return ty;
  if (instantiationClass === InstantiationClass.TypeParameter) return checkerTypes(self).map(mapper, ty) ?? ty;
  if (self.indexInfosInInstantiation.length !== 0) return null;
  const slot = self.recentInstantiations.slot(ty, mapper);
  const x: [u32, Aim<u32>] | null =
    slot < self.recentInstantiations.slots.length &&
    self.recentInstantiations.slots.room[slot][0] === ty &&
    self.recentInstantiations.slots.room[slot][1] === mapper
      ? [
          self.recentInstantiations.slots.room[slot][2],
          new ToPlace<u32>(
            () => self.recentInstantiations.slots.room[slot][3],
            x2 => {
              self.recentInstantiations.slots.room[slot] = [
                self.recentInstantiations.slots.room[slot][0],
                self.recentInstantiations.slots.room[slot][1],
                self.recentInstantiations.slots.room[slot][2],
                x2,
              ];
            },
          ),
        ]
      : null;
  if (x !== null) {
    const known = x[0];
    return known;
  }
  return self.p.instantiations.get(self.task, [ty, mapper]);
}

/**
 * `getTypeOfInstantiatedSymbol`. `links.resolvedType` caches the result, so only the first
 * request for a symbol's type reaches `instantiateType`, adds to `instantiationCount` and can
 * fail at a limit. There's no symbol here, so a cached result is treated as a symbol whose
 * type is already resolved.
 */
export function typeOfInstantiatedSymbol(self: Checker, declared: TypeId, mapper: MapperId): TypeId {
  if (self.indexInfosInInstantiation.length === 0) {
    const slot = self.recentInstantiations.slot(declared, mapper);
    const x: [u32, Aim<u32>] | null =
      slot < self.recentInstantiations.slots.length &&
      self.recentInstantiations.slots.room[slot][0] === declared &&
      self.recentInstantiations.slots.room[slot][1] === mapper
        ? [
            self.recentInstantiations.slots.room[slot][2],
            new ToPlace<u32>(
              () => self.recentInstantiations.slots.room[slot][3],
              x2 => {
                self.recentInstantiations.slots.room[slot] = [
                  self.recentInstantiations.slots.room[slot][0],
                  self.recentInstantiations.slots.room[slot][1],
                  self.recentInstantiations.slots.room[slot][2],
                  x2,
                ];
              },
            ),
          ]
        : null;
    if (x !== null) {
      const known = x[0];
      return known;
    }
  }
  const instantiationCount = self.instantiationCount;
  const computed = self.instantiationsComputed;
  const ty = instantiateAndCacheAfterRecentMiss(self, declared, mapper);
  if (self.instantiationsComputed === computed && self.instantiationCount < 0x4c4b40) self.instantiationCount = instantiationCount;
  return ty;
}

/**
 * Returns `links.resolvedType` of the symbol that `instantiateSymbol` creates from `sym` for `prop`, if
 * `assignResolvedTypeOfInstantiatedSymbol` has stored one.
 */
export function linkOfInstantiatedSymbol(self: Checker, prop: Pinned<Prop>, sym: Sym, outer: MapperId): TypeId | null {
  const mapper = compose(self, prop.mapper, outer);
  const links = self.instantiatedSymbolLinks.lookUp(sym);
  if (links !== undefined) {
    const link = links.all().find(item => item[0] === mapper) ?? null;
    if (link !== null) return link[1];
  }
  return self.p.instantiatedSymbolTypes.get(self.task, [sym, mapper]);
}

/**
 * True if `resolveObjectTypeMembers` calls `instantiateSymbol` for `sym`. It doesn't if every type argument is the type
 * parameter itself, as in `this.p`.
 */
function isMemberInstantiated(self: Checker, sym: Sym, mapper: MapperId): boolean {
  return (
    checkerTypes(self)
      .mapping(mapper)
      .some(x => x[0] !== x[1]) && !isThislessForThisMapper(self, sym)
  );
}

/** True if `linkOfInstantiatedSymbol` may find something. */
export function hasLinksOfInstantiatedSymbols(self: Checker): boolean {
  "use inline";
  return self.instantiatedSymbolLinks.rows.keys.length !== 0 || self.p.hasInstantiatedSymbolTypesAt[0];
}

/**
 * `getTypeOfVariableOrParameterOrProperty` assigns `links.resolvedType` only if it's nil, but returns its own result.
 * `getTypeOfInstantiatedSymbol` assigns that result, here `targetType`, to the instantiated symbol.
 */
function keepTypeOfInstantiatedSymbol(self: Checker, prop: Pinned<Prop>, sym: Sym, outer: MapperId, targetType: TypeId, work: u64): void {
  "use cold";
  const stored: Stored | null = storedInCycleSince(self, wrapU64(work + 1n));
  if (stored === null) return;
  if ((prop.flags & PROP_FLAGS_THISLESS) !== 0) return;
  const mapper = compose(self, prop.mapper, outer);
  if (!isMemberInstantiated(self, sym, mapper)) return;
  const ty = instantiate(self, targetType, mapper);
  self.p.hasInstantiatedSymbolTypesAt[0] = true;
  self.p.instantiatedSymbolTypes.rewrite(self.task, [sym, mapper], ty, stored);
}

/**
 * The assignment in `getTypeOfInstantiatedSymbol`, after a `getTypeOfSymbol(links.target)`
 * that made a query. `this.work` was `work` before. When `pushTypeResolution` fails,
 * `getTypeOfAccessors` returns `errorType` without assigning it.
 */
export function assignResolvedTypeOfInstantiatedSymbol(
  self: Checker,
  prop: Pinned<Prop>,
  sym: Sym,
  outer: MapperId,
  targetType: TypeId,
  work: u64,
): void {
  "use noinline";
  const assigned = self.p.symbolTypes.get(self.task, sym);
  if (assigned !== null && assigned !== targetType) {
    keepTypeOfInstantiatedSymbol(self, prop, sym, outer, targetType, work);
    return;
  }
  const isUnassigned = self.foundCycle && isResolving(self, { kind: QueryKind.Symbol, value: sym }) && assigned === null;
  if (!isUnassigned) {
    if (self.instantiatedSymbolLinks.find(sym) === null) return;
  }
  if ((prop.flags & PROP_FLAGS_THISLESS) !== 0) return;
  const mapper = compose(self, prop.mapper, outer);
  if (!isMemberInstantiated(self, sym, mapper)) return;
  // If `sym`'s type is assigned, the link is just its instantiation, so drop whatever a
  // nested request stored.
  const resolvedType = isUnassigned ? instantiate(self, targetType, mapper) : null;
  const links = self.instantiatedSymbolLinks.getOrInsertWith(sym, () => new Vec<[u32, u32]>());
  links.retain(link => link[0] !== mapper);
  if (resolvedType !== null) links.push([mapper, resolvedType]);
  if (links.length === 0) {
    const i = self.instantiatedSymbolLinks.find(sym);
    if (i !== null) self.instantiatedSymbolLinks.rows.remove_2(i);
  }
}

/**
 * `getTypeAliasInstantiation` without an alias. `declared` is the symbol's declared type.
 * `links.instantiations` is read no matter what's in progress.
 */
export function typeAliasInstantiation(self: Checker, declared: TypeId, mapper: MapperId): TypeId {
  "use inline";
  if (self.indexInfosInInstantiation.length !== 0) {
    const known = self.p.instantiations.get(self.task, [declared, mapper]);
    if (known !== null) return known;
  }
  return instantiateAndCache(self, declared, mapper);
}

/**
 * `instantiate` for a type that mentions type parameters, isn't one itself and isn't in the
 * cache of recent results. `serial` is the serial of `mapper`'s activation, or 0 if it isn't
 * active.
 */
function instantiateCached(self: Checker, ty: TypeId, mapper: MapperId, serial: u32, isCachedByTsgo: boolean): TypeId {
  "use noinline";
  let absent: u64 | null = null;
  const data = check_Data(self, ty);
  const skipsTable = skipsInstantiationsTable(data, isCachedByTsgo);
  if (self.indexInfosInInstantiation.length > 0) {
    const innermost = self.indexInfosInInstantiation.room[self.indexInfosInInstantiation.length - 1];
    const x = innermost.instantiations.find([ty, mapper]);
    if (x !== null) {
      const known = innermost.instantiations.rows.values.room[x][0];
      const isMarked = innermost.instantiations.rows.values.room[x][1];
      // A cache hit records the same marks as recomputing it would.
      if (isMarked) noteNoMembersInPlace(self);
      return known;
    }
  } else if (!skipsTable) {
    const known = self.p.instantiations.getOrHash(self.task, [ty, mapper]);
    if (!(known instanceof ThrownU64)) {
      self.recentInstantiations.putTagged(ty, mapper, known, serial);
      return known;
    }
    const spread = known.error;
    absent = spread;
  }
  if (self.instantiationLimitHits !== 0n) {
    const x = self.instantiationsUpToALimit.find([ty, mapper]);
    if (x !== null) {
      const under = self.instantiationsUpToALimit.rows.values.room[x][0];
      const known = self.instantiationsUpToALimit.rows.values.room[x][1];
      const taintedUnder = self.instantiationsUpToALimit.rows.values.room[x][2];
      if ((under === 0 || under === serial) && (taintedUnder === null || taintedUnder === serialOfOutermost(self))) {
        // A cache hit records the same marks as recomputing it would.
        self.instantiationLimitHits = wrapU64(self.instantiationLimitHits + 1n);
        if (taintedUnder !== null) markTaintedByLimit(self);
        return known;
      }
    }
  }
  const hitsBefore = self.instantiationLimitHits;
  const limitsBefore = self.limits;
  const inPlaceBefore = self.membersInPlaceHits;
  if (self.instantiationDepth === 0 && self.stack.length === 0) resetInstantiationCountIfIdle(self);
  self.instantiationDepth = (self.instantiationDepth + 1) >>> 0;
  if (self.leavesDepthLimitUnreported) self.instantiationChain.push([ty, mapper]);
  if (serial === 0) self.activeMappers.push(mapper);
  const cyclesBefore = self.cycles;
  const scope = beginScope(self);
  self.instantiationsComputed = wrapU64(self.instantiationsComputed + 1n);
  // See `instantiationsInProgress`. A call that stores nothing in the table doesn't need to be listed.
  const isListed = !skipsTable && self.task.writesImmediately();
  const isInner = isListed && self.instantiationsInProgress.all().some(other => other[0] === ty && other[1] === mapper);
  if (isListed) self.instantiationsInProgress.push([ty, mapper]);
  const result = instantiateUncached(self, ty, data, mapper);
  const typesTypeId = storedAlias(self, ty) !== null ? withNewAlias(self, ty, mapper, result, null) : result;
  if (isListed) self.instantiationsInProgress.length > 0 ? self.instantiationsInProgress.pop() : null;
  if (serial === 0) self.activeMappers.pop();
  if (self.leavesDepthLimitUnreported) self.instantiationChain.length > 0 ? self.instantiationChain.pop() : null;
  self.instantiationDepth = (self.instantiationDepth - 1) >>> 0;
  // tsgo's only instantiation cache is the active mappers' one. So a result that contains the
  // limit's error type is recomputed by a caller that has more depth left.
  const hitTheLimit = self.instantiationLimitHits !== hitsBefore;
  // See `IndexInfosInInstantiation.instantiations`. Until the index signatures are
  // instantiated, the results are cached only there.
  const marks = wrapU64(self.membersInPlaceHits - inPlaceBefore);
  if (!hitTheLimit) {
    const cacheableMark = nonCacheableMark(self);
    if (cacheableMark[0] === wrapU64(scope.counters[0] + marks) && cacheableMark[1] === scope.counters[1]) {
      const last = self.indexInfosInInstantiation.length - 1;
      if (self.indexInfosInInstantiation.length > 0) {
        const innermost = self.indexInfosInInstantiation.room[last];
        const cacheEntry = marks !== 0n;
        innermost.instantiations.insert([ty, mapper], [typesTypeId, cacheEntry]);
      }
    }
  }
  const endScope = endScopeByCounters(self, scope);
  if (!(endScope instanceof ThrownTaskOpen)) {
    if (!hitTheLimit && self.indexInfosInInstantiation.length === 0) {
      // `data.instantiations[key] = result`. When two instantiations with the same key
      // nest, the outer one assigns last.
      const table = self.p.instantiations;
      const stored2 = isInner ? storedHeldBack(endScope) : endScope;
      if (!skipsTable) {
        if (absent !== null) table.rewriteAbsent(self.task, absent, [ty, mapper], typesTypeId, stored2);
        else table.rewrite(self.task, [ty, mapper], typesTypeId, stored2);
      }
      // The table stores nothing task-local under a shared key.
      if (typeIdIsLocal(ty) || mapperIdIsLocal(mapper) || !typeIdIsLocal(typesTypeId))
        self.recentInstantiations.putTagged(ty, mapper, typesTypeId, serial);
      return typesTypeId;
    }
  }
  const isTainted = self.limits !== limitsBefore;
  // `getObjectTypeInstantiation`, `getConditionalTypeInstantiation` and
  // `getTypeAliasInstantiation` store a result that contains the limit's error type
  // like any other, at any depth, so the next caller doesn't reach the limit and 2589
  // is reported once. `type A = [F<X>]; type B = F<X>;` meet at the object type in
  // `F`, not at `F<X>`, whose key has the alias `B`. The entry is valid until the end
  // of the file, because no activation has the serial number 0.
  const holds =
    self.instantiationDepth === 0 ||
    holdsFor(check_Data(self, ty), data2 => data2.it.kind === TypeDataKind.Anon || data2.it.kind === TypeDataKind.Cond);
  const hasInstantiations = holds || checkerTypes(self).deferred(ty) !== null;
  const isStored = hasInstantiations && self.instantiationCount < 0x4c4b40 && !isTainted;
  // Otherwise `cache[key] = result`, which `popActiveMapper` clears.
  if (self.cycles === cyclesBefore && hitTheLimit && (isStored || serial !== 0)) {
    const under = isStored ? 0 : serial;
    const taintedUnder = isTainted ? serialOfOutermost(self) : null;
    self.instantiationsUpToALimit.insert([ty, mapper], [under, typesTypeId, taintedUnder]);
  }
  return typesTypeId;
}

/**
 * Returns true if instantiations of `ty` skip `Program.instantiations`.
 *
 * - A reference, object type, function type or conditional type always skips it. Instantiating one maps its type
 *   arguments and looks up the type that has them, as `getObjectTypeInstantiation` and
 *   `getConditionalTypeInstantiation` do. A second cache in front of that lookup costs more than it saves.
 * - A union never skips it: rebuilding one is slow and the same unions are requested often. A synthesized object
 *   type is copied, so it doesn't skip it either.
 * - Anything else skips it unless `isCachedByTsgo`: see `instantiateAndCache`.
 */
function skipsInstantiationsTable(data: Pinned<Held>, isCachedByTsgo: boolean): boolean {
  "use inline";
  switch (data.it.kind) {
    case TypeDataKind.Ref:
    case TypeDataKind.Fns:
    case TypeDataKind.Cond:
      return true;
    case TypeDataKind.Anon:
      if (data.it.origin.kind !== OriginKind.Mapped) return true;
      break;
    case TypeDataKind.Union:
    case TypeDataKind.Synth:
    case TypeDataKind.ReverseMapped:
      return false;
  }
  return !isCachedByTsgo;
}

/**
 * True if `getOuterTypeParameters` of the object literal that `literalProp` is a property of
 * returns only type parameters declared in its enclosing declarations. A context sensitive
 * function adds those of its contextual signature (`assignContextualParameterTypes`).
 */
function hasOnlyDeclaredOuterTypeParams(self: Checker, file: FileId, literalProp: PropId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const literal = bound.propOwner[literalProp];
  if (exprIdIsNone(literal) || hir.exprs[literal].kind.kind !== ExprKindTag.Object) return false;
  let scope: ScopeId = enclosingScopeOfExpr(self, file, literal);
  while (scopeIdIsSome(scope)) {
    const enclosing = bound.scopes[scope];
    const kind = enclosing.kind;
    if (kind.kind === ScopeKindTag.Fn) {
      const func = kind.value;
      const owner = bound.fns[func].owner;
      if (owner.kind === FnOwnerKind.Expr) {
        const owner2 = owner.value;
        if (isContextSensitive(self, file, owner2)) return false;
      }
    }
    scope = enclosing.parent;
  }
  return true;
}

/**
 * `getObjectTypeInstantiation` for a deferred type reference: only the mapping of the type
 * parameters enclosing the node changes. `alias` is the alias passed in, or else
 * `instantiateTypeAlias(t.alias, m)`.
 */
export function instantiateDeferredTypeReference(
  self: Checker,
  ty: TypeId,
  mapper: MapperId,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId {
  const deferred = checkerTypes(self).deferred(ty);
  if (deferred === null) return ty;
  const { file, node } = deferred;
  const new_ = mapMapper(self, deferred.mapper, mapper);
  const arguments_ = typeArgumentsDeferredIn(file, node, new_);
  const tyData = check_Data(self, ty);
  let reference: Pinned<Held>;
  if (tyData.it.kind === TypeDataKind.Ref) {
    reference = new Held({ kind: TypeDataKind.Ref, target: tyData.it.target, args: arguments_ });
  } else if (tyData.it.kind === TypeDataKind.Tuple) {
    const flags = tyData.it.flags;
    const readonly = tyData.it.readonly;
    reference = new Held({
      kind: TypeDataKind.Tuple,
      elems: arguments_,
      flags: fnsCloneIn_ElemFlags2(flags),
      readonly,
    });
  } else {
    return ty;
  }
  const syms = storedAlias(self, ty);
  let instantiated: Pinned<Vec<u32>>;
  let alias2: [Sym, Lasting<TypeId[]>] | null;
  if (alias === null && syms !== null) {
    const [symbol, typeArguments] = syms;
    instantiated = instantiateAll(self, typeArguments, mapper);
    alias2 = [symbol, instantiated.all()];
  } else {
    alias2 = alias;
  }
  return deferredTypeReference(self, reference, alias2);
}

function instantiateUncached(self: Checker, ty: TypeId, data: Pinned<Held>, mapper: MapperId): TypeId {
  const it = data.it;
  arm: {
    switch (it.kind) {
      case TypeDataKind.Ref: {
        if (checkerTypes(self).deferred(ty) !== null) break arm;
        const target = it.target;
        const resolvedTypeArguments = typeArguments(self, ty);
        const args = pinned(new Vec<u32>(64));
        if (resolvedTypeArguments.length > 8) args.reserve(resolvedTypeArguments.length);
        let isChanged: boolean = false;
        for (const t of resolvedTypeArguments) {
          const new_ = instantiate(self, t, mapper);
          isChanged ||= new_ !== t;
          args.push(new_);
        }
        if (!isChanged) return ty;
        return internKey(self, { kind: TypeKeyKind.Ref, target, args: args.all() });
      }
      case TypeDataKind.Tuple: {
        if (checkerTypes(self).deferred(ty) !== null) break arm;
        const flags = it.flags;
        const readonly = it.readonly;
        const resolvedTypeArguments = typeArguments(self, ty);
        const elems = pinned(instantiateAll(self, resolvedTypeArguments, mapper));
        if (isSameList<u32>(elems.all(), resolvedTypeArguments, (x, y) => x === y)) return ty;
        return normalizedTuple(self, elems.all(), flags, readonly);
      }
      case TypeDataKind.Union:
      case TypeDataKind.Intersection:
        // `instantiateTypeWorker`: an unchanged type is returned as is, unreduced if it was.
        return instantiateUnionOrIntersection(self, ty, mapper, null);
      case TypeDataKind.Anon: {
        const { origin, mapper: own } = it;
        const new_ = mapMapper(self, own, mapper);
        // A declared type has no mapper in tsgo. Here it has one of identity pairs.
        const provenance = checkerTypes(self).provenance(ty);
        const isUnderItsOwnKey = provenance === null || provenance.storedUnder === null;
        if (new_ === own && (isUnderItsOwnKey || !isInstantiating(self, mapper))) return ty;
        if (origin.kind === OriginKind.Mapped) {
          const { first: file, second: node } = origin;
          // `newAlias`: `instantiateTypeAlias(t.alias, m)`
          const syms = storedAlias(self, ty);
          const instantiatedAlias: [Sym, Pinned<Vec<TypeId>>] | null =
            syms !== null ? [syms[0], instantiateAll(self, syms[1], mapper)] : null;
          const alias: NewAlias =
            instantiatedAlias !== null
              ? { kind: NewAliasKind.Given, first: instantiatedAlias[0], second: instantiatedAlias[1].all() }
              : { kind: NewAliasKind.OfNode };
          return instantiateMappedType(self, file, node, new_, alias);
        }
        return intern(self, new Held({ kind: TypeDataKind.Anon, origin, mapper: new_ }));
      }
      case TypeDataKind.Fns: {
        const { decls, mapper: own } = it;
        const new_ = mapMapper(self, own, mapper);
        return internKey(self, { kind: TypeKeyKind.Fns, decls: decls, mapper: new_ });
      }
      case TypeDataKind.Synth: {
        // `getObjectTypeInstantiation`: `newMapper` maps `links.outerTypeParameters`, and
        // `instantiateAnonymousType` instantiates the members of `target` with it, whatever
        // else they mention. If it maps them to what they're already mapped to, the type is
        // its own instantiation. See `Shape.mapper`.
        let shape = it.value;
        let mapper2: MapperId = mapper;
        let target: TypeId | null = null;
        if (shape.instantiationExpression !== null || shape.mapper !== MAPPER_ID_IDENTITY) {
          const newMapper = mapMapper(self, shape.mapper, mapper2);
          if (newMapper === shape.mapper) return ty;
          const created = shape.instantiationTarget ?? ty;
          const createdData = check_Data(self, created);
          if (createdData.it.kind === TypeDataKind.Synth) {
            const asCreated = createdData.it.value;
            if (newMapper === asCreated.mapper) return created;
            shape = asCreated;
            mapper2 = newMapper;
            target = created;
          }
        }
        const scope = beginScope(self);
        const base = pinned(Shape.newIn());
        const new_ = pinned(
          new Shape(
            base.symbolDeclaredAt,
            base.symbol,
            base.props.moved(),
            base.call.moved(),
            base.construct.moved(),
            base.index.moved(),
            shape.literal,
            shape.isRegular,
            shape.containsWideningType,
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
        );
        for (const p of shape.props.all()) {
          const p2 = pinned(p.cloneIn());
          const source = p2.source;
          if (source.kind === PropSourceKind.Literal && hasOnlyDeclaredOuterTypeParams(self, source.first, source.second)) {
            // `getObjectTypeInstantiation` maps the literal's outer type parameters and
            // nothing else. `p.mapper` has an entry for each of them.
            p2.mapper = mapMapper(self, p2.mapper, mapper2);
          } else {
            instantiateProp(self, p2, mapper2);
          }
          new_.props.push(p2);
        }
        for (const item of shape.index.all()) {
          new_.index.push(
            new IndexInfo(
              instantiate(self, item.key, mapper2),
              instantiate(self, item.value, mapper2),
              item.readonly,
              item.isEnumNumberIndexInfo,
              item.declaration,
              item.components,
            ),
          );
        }
        new_.call.reserve(shape.call.length);
        for (const item of shape.call.all()) {
          new_.call.push(instantiateSig(self, item, mapper2));
        }
        new_.construct.reserve(shape.construct.length);
        for (const item of shape.construct.all()) {
          new_.construct.push(instantiateSig(self, item, mapper2));
        }
        new_.symbolDeclaredAt = shape.symbolDeclaredAt;
        new_.symbol = shape.symbol;
        new_.spreadRank = shape.spreadRank;
        const createdFrom = shape.createdFrom;
        const typeId: [TypeId, TypeId] | null =
          createdFrom !== null ? [instantiate(self, createdFrom[0], mapper2), instantiate(self, createdFrom[1], mapper2)] : null;
        new_.createdFrom = typeId as [u32, u32] | null;
        // `instantiateAnonymousType`
        new_.instantiationExpression = shape.instantiationExpression;
        new_.instantiationTarget = target;
        new_.isJsLiteral = shape.isJsLiteral;
        new_.isObjectRestType = shape.isObjectRestType;
        new_.mapper = mapMapper(self, shape.mapper, mapper2);
        const stored = endScopeByCounters(self, scope);
        const arguments_ = shape.singleSignatureArguments;
        if (arguments_ !== null) {
          // `new` has no arguments, so it never equals `shape`.
          const isUnchanged =
            isSameList<u32>(new_.call.all(), shape.call.all(), (x, y) => x === y) &&
            isSameList<u32>(new_.construct.all(), shape.construct.all(), (x, y) => x === y);
          const instantiated = isUnchanged ? ty : synth(self, new_);
          return singleSignatureInstantiation(self, ty, arguments_, mapper2, instantiated, stored);
        }
        return synth(self, new_);
      }
      case TypeDataKind.Cond: {
        const { file, node, mapper: own } = it;
        // A declared type has no mapper in tsgo. Here it has one of identity pairs.
        if (
          checkerTypes(self)
            .mapping(mapper)
            .every(x => x[0] === x[1])
        )
          return ty;
        const new_ = mapMapper(self, own, mapper);
        return conditionalType(self, file, node, new_);
      }
      case TypeDataKind.ReverseMapped: {
        const { source, mapped, of } = it;
        // `instantiateReverseMappedType`
        const mapped2 = instantiate(self, mapped, mapper);
        if (mappedOrigin(self, mapped2) === null) return ty;
        const of2 = instantiate(self, of, mapper);
        const keys = keyof(self, of2);
        const keysData = check_Data(self, keys);
        if (keysData.it.kind !== TypeDataKind.Keyof) return ty;
        const of3 = keysData.it.value;
        const source2 = instantiate(self, source, mapper);
        return reverseMappedType(self, source2, mapped2, of3) ?? ty;
      }
      case TypeDataKind.IndexedAccess:
        return instantiateIndexedAccess(self, ty, mapper, null);
      case TypeDataKind.Keyof: {
        const t = instantiate(self, it.value, mapper);
        return keyof(self, t);
      }
      case TypeDataKind.Substitution: {
        const { base, constraint } = it;
        // A declared type has no mapper in tsgo. Here it has one of identity pairs, and the members of an
        // interface without a `thisType` have one for `this`.
        const all = checkerTypes(self).mapping(mapper);
        let found: boolean = true;
        for (const [source, target] of all) {
          if (source !== target) {
            const it = check_Data(self, source).it;
            if (!(it.kind === TypeDataKind.ThisParam && !checkerHasThisType(self, it.value))) {
              found = false;
              break;
            }
          }
        }
        if (found) return ty;
        const base2 = instantiate(self, base, mapper);
        if (constraint === TYPE_ID_UNKNOWN) return noInfer(self, base2);
        const constraint2 = instantiate(self, constraint, mapper);
        // It can be resolved to the base type in the same cases as the conditional type
        // resolves to its true branch.
        const isVariable = isTypeVariable(self, base2);
        if (isVariable && isGeneric(self, constraint2)) return substitutionType(self, base2, constraint2);
        if (isAny(self, constraint2) || constraint2 === TYPE_ID_UNKNOWN || isAssignableRestrictive(self, base2, constraint2)) return base2;
        if (isVariable) return substitutionType(self, base2, constraint2);
        return intersection(self, [constraint2, base2]);
      }
      case TypeDataKind.Template: {
        const texts = it.texts;
        const types = it.types;
        const types2 = pinned(instantiateAll(self, types, mapper));
        return templateType(self, texts, types2.all());
      }
      case TypeDataKind.StringMapping: {
        const kind = it.what;
        const ty = instantiate(self, it.ty, mapper);
        return stringMapping(self, kind, ty);
      }
      default:
        return ty;
    }
    unreachable();
  }
  return instantiateDeferredTypeReference(self, ty, mapper, null);
}

/**
 * The variadic element part of `createNormalizedTupleType`: `...T` is expanded wherever `T` is
 * known. `tuple` does the rest.
 */
export function normalizedTuple(self: Checker, elems: Lasting<TypeId[]>, flags: Lasting<Wide[]>, readonly: boolean): TypeId {
  return normalizedTupleAs(self, elems, flags, readonly, FIRST_REQUEST_NONE);
}

/**
 * `normalizedTuple`. `firstRequest` applies to the result if it's a single tuple or array,
 * see `Types.asFirstRequest`.
 */
export function normalizedTupleAs(
  self: Checker,
  elems: Lasting<TypeId[]>,
  flags: Lasting<Wide[]>,
  readonly: boolean,
  firstRequest: FirstRequest,
): TypeId {
  if (!flags.some(x => x.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC))) return tupleAs(self, elems, flags, readonly, firstRequest);
  // `[A, ...(X | Y)]` is `[A, ...X] | [A, ...Y]`, and `[A, ...never]` is `never`.
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, elems.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  let found: usize | null = null;
  for (let item = from; item < end; item++) {
    if (flags[item].and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) && (typeIdIsNever(elems[item]) || isUnion(self, elems[item]))) {
      found = item;
      break;
    }
  }
  const i = found;
  if (i !== null) {
    // A type that's too complex to represent is treated as an array.
    const end = elems.length;
    const spread = pinned(new Vec<u32>());
    for (let item = 0; item < end; item++) {
      if (!flags[item].and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) continue;
      spread.push(elems[item]);
    }
    if (checkCrossProductUnion(self, spread.all())) {
      const with_ = pinned(vecCopied(elems));
      return mapType(self, elems[i], (c, member) => {
        with_.room[i] = member;
        return normalizedTuple(c, with_.all(), flags, readonly);
      });
    }
  }
  // `TupleNormalizer.normalize`
  const outElems = pinned(roomy<u32>(elems.length));
  const outFlags = pinned(roomy<Wide>(elems.length));
  const count = Math.min(elems.length, flags.length);
  for (let i = 0; i < count; i++) {
    const elem = elems[i];
    const flag = flags[i];
    if (!flag.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) {
      outElems.push(elem);
      outFlags.push(flag);
      continue;
    }
    if (isAny(self, elem)) {
      outElems.push(elem);
      outFlags.push(elemFlagsWithLabel(ELEM_FLAGS_REST, elemFlagsLabeledDeclaration(flag)));
      continue;
    }
    // A generic element is left as is: `TypeFlagsInstantiableNonPrimitive`,
    // `isGenericMappedType`.
    const elemData = check_Data(self, elem);
    let staysVariadic: boolean;
    matched: {
      switch (elemData.it.kind) {
        case TypeDataKind.TypeParam:
        case TypeDataKind.ThisParam:
        case TypeDataKind.Marker:
        case TypeDataKind.IndexedAccess:
        case TypeDataKind.Cond:
        case TypeDataKind.Substitution:
          staysVariadic = true;
          break matched;
        case TypeDataKind.Anon:
          if (elemData.it.origin.kind === OriginKind.Mapped) {
            staysVariadic = isGeneric(self, elem);
            break matched;
          }
          break;
      }
      staysVariadic = false;
    }
    if (staysVariadic) {
      outElems.push(elem);
      outFlags.push(flag);
      continue;
    }
    const data2 = check_Data(self, elem);
    if (data2.it.kind === TypeDataKind.Tuple) {
      const innerFlags = data2.it.flags;
      const inner = typeArguments(self, elem);
      // Too large to represent (2799, 2800), so the result is the error type.
      if (inner.length + outElems.length >= 10000) {
        const isTypeNode = isCurrentNodePartOfTypeNode(self);
        errorAtCurrentNode(self, isTypeNode ? 2799 : 2800);
        return TYPE_ID_ERROR;
      }
      outElems.add(inner);
      outFlags.add(innerFlags);
      continue;
    }
    // Anything else is treated as an array.
    const typeId = arrayElement(self, elem);
    let element: TypeId;
    if (typeId !== null) {
      element = typeId;
    } else {
      // `isArrayLikeType`, `getIndexTypeOfType(t, numberType)`. A type that isn't
      // array-like is an error.
      const typeId = isArrayLike(self, elem) ? indexTypeOfType(self, elem, TYPE_ID_NUMBER) : null;
      element = typeId ?? TYPE_ID_ERROR;
    }
    outElems.push(element);
    outFlags.push(elemFlagsWithLabel(ELEM_FLAGS_REST, elemFlagsLabeledDeclaration(flag)));
  }
  return tupleAs(self, outElems.all(), outFlags.all(), readonly, firstRequest);
}

/**
 * Returns the key under which `instantiations` caches the entry for the single signature type
 * `ty` and `arguments`. It uses a mapper from `ty` itself, which no instantiation uses.
 */
function singleSignatureKey(self: Checker, ty: TypeId, arguments_: TypeId): [TypeId, MapperId] {
  return [ty, checkerTypes(self).mapperOf([[ty, arguments_]])];
}

/**
 * The `couldContainTypeVariables` test for the type `getOrCreateTypeFromSignature` creates for
 * `sig`, which has `sig.declaration`'s symbol. True if that's a function, a method or a type
 * literal. A call or construct signature, a constructor and an accessor aren't.
 */
export function hasInstantiableSymbol(self: Checker, sig: SigId): boolean {
  const declared = sigDecl(self, checkerTypes(self).sigOrigin(sig));
  if (declared === null) return false;
  const [file, func] = declared;
  switch (checkerHir(self, file).fns[func].kind) {
    case FnKind.Decl:
    case FnKind.Expr:
    case FnKind.Arrow:
    case FnKind.Method:
    case FnKind.FunctionType:
    case FnKind.ConstructorType:
      return true;
    default:
      return false;
  }
}

/**
 * `getSignatureInstantiation` with `inferredTypeParameters`. Returns the type of `sig`, the
 * clone of `returned`'s signature (`ObjectFlagsSingleSignatureType`), with `inferred` as its
 * mapper (`instantiatedSignature.mapper`).
 */
export function singleSignatureType(self: Checker, sig: SigId, construct: boolean, returned: TypeId, inferred: MapperId): TypeId {
  const created = typeOfSignature(self, sig, construct);
  const createdData = check_Data(self, created);
  if (createdData.it.kind !== TypeDataKind.Synth) return created;
  const shape = createdData.it.value;
  const returnedData = check_Data(self, returned);
  if (returnedData.it.kind !== TypeDataKind.Fns) return created;
  const outer = returnedData.it.mapper;
  const all = cowDeref<[TypeId, TypeId]>(mappingInDeclarationOrder(self, outer));
  const arguments_2 = pinned(new Vec<u32>());
  arguments_2.reserve(all.length);
  for (const [param] of all) arguments_2.push(checkerTypes(self).map(inferred, param) ?? param);
  if (arguments_2.length === 0 || !hasTypeVariables(self, created)) return created;
  const flags = pinned(vecOf<Wide>(filled<Wide>(arguments_2.length, ELEM_FLAGS_REQUIRED)));
  const arguments_ = tuple(self, arguments_2.all(), flags.all(), false);
  const base = pinned(shape.cloneIn2());
  return synth(
    self,
    new Shape(
      base.symbolDeclaredAt,
      base.symbol,
      base.props.moved(),
      base.call.moved(),
      base.construct.moved(),
      base.index.moved(),
      base.literal,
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
      arguments_,
      base.hasNoInstantiableSymbol,
      base.patternAt,
      base.constructedBy,
      base.mapper,
    ),
  );
}

/**
 * `getObjectTypeInstantiation` of a type with `singleSignatureArguments`.
 * `ObjectType.instantiations` is keyed on the type arguments for the declaration's outer type
 * parameters, so the first instantiation with the same ones is the result, whatever else
 * `mapper` maps. `instantiated` is `ty` under `mapper`, and `stored` records how its computation
 * ended.
 */
function singleSignatureInstantiation(
  self: Checker,
  ty: TypeId,
  arguments_: TypeId,
  mapper: MapperId,
  instantiated: TypeId,
  stored: Stored | ThrownTaskOpen,
): TypeId {
  const arguments2 = instantiate(self, arguments_, mapper);
  const key = singleSignatureKey(self, ty, arguments2);
  const first = self.p.instantiations.get(self.task, key);
  if (first !== null) return first;
  if (!(stored instanceof ThrownTaskOpen) && instantiated !== ty) return self.p.instantiations.insert(self.task, key, instantiated, stored);
  return instantiated;
}

export function instantiateSig(self: Checker, sig: SigId, mapper: MapperId): SigId {
  if (mapper === MAPPER_ID_IDENTITY) return sig;
  const sig2 = checkerTypes(self).sig(sig);
  let data: SigData;
  switch (sig2.kind) {
    case SigDataKind.Decl: {
      const { file, func, mapper: own } = sig2;
      data = { kind: SigDataKind.Decl, file, func, mapper: sigMapper(self, file, func, own, mapper) };
      break;
    }
    case SigDataKind.Construct: {
      const { class_, file, func, mapper: own } = sig2;
      data = { kind: SigDataKind.Construct, class_, file, func, mapper: classSigMapper(self, class_, own, mapper) };
      break;
    }
    case SigDataKind.DefaultConstruct: {
      const { class_, base, mapper: own } = sig2;
      data = { kind: SigDataKind.DefaultConstruct, class_, base, mapper: classSigMapper(self, class_, own, mapper) };
      break;
    }
    case SigDataKind.Synth: {
      const typeParams = sig2.value.typeParams;
      const params = sig2.value.params;
      const this_ = sig2.value.this_;
      const of = sig2.value.of;
      const isUnion = sig2.value.isUnion;
      // `instantiateSignatureEx`: the type parameters that have no type arguments yet are
      // cloned where their outer mapping changes, and everything in the signature refers
      // to the clones.
      const remaining = pinned(roomy<u32>(typeParams.length));
      const fresh = pinned(new Vec<[u32, u32]>());
      for (const param of typeParams) {
        if (checkerTypes(self).map(mapper, param) !== null) continue;
        let new_: TypeId = param;
        const paramData = check_Data(self, param);
        if (paramData.it.kind === TypeDataKind.TypeParam) {
          const { first: file, second: tp, third: outerMapper } = paramData.it;
          if (outerMapper !== MAPPER_ID_IDENTITY) {
            const outerMapper2 = mapMapper(self, outerMapper, mapper);
            new_ = clonedTypeParam(self, file, tp, outerMapper2);
          }
        }
        if (new_ !== param) fresh.push([param, new_]);
        remaining.push(new_);
      }
      let mapper2: MapperId;
      if (fresh.length === 0) {
        mapper2 = mapper;
      } else {
        const fresh2 = checkerTypes(self).mapper(fresh);
        mapper2 = compose(self, fresh2, mapper);
      }
      const count = params.length;
      const list = pinned(roomy<SigParam>(count));
      for (const param of params) {
        list.push(
          new SigParam(
            param.name,
            instantiate(self, param.ty, mapper2),
            param.optional,
            param.rest,
            param.isRequiredRest,
            param.declaration,
          ),
        );
      }
      const listParams = list.all();
      // `getReturnTypeOfSignature`, `case sig.target != nil`
      const ret = sigReturn(self, sig);
      const typeIds = arenaBoxFrom_134(remaining);
      const retInstantiate = instantiate(self, ret, mapper2);
      const typeId = this_ !== null ? instantiate(self, this_, mapper2) : null;
      const count2 = of.length;
      const list2 = pinned(roomy<u32>(count2));
      for (const item of of) list2.push(instantiateSig(self, item, mapper2));
      data = {
        kind: SigDataKind.Synth,
        value: alloc<Pinned<SynthSig>>(
          new SynthSig(/* typeParams */ typeIds, listParams, retInstantiate, /* this_ */ typeId, /* of */ list2.all(), isUnion),
        ),
      };
      break;
    }
    case SigDataKind.WithReturn: {
      const { sig: inner, ret } = sig2;
      // `cloneSignature` with its own return type, which is instantiated with the same mapper
      // as the rest.
      const sig = instantiateSig(self, inner, mapper);
      // That mapper starts with the cloned type parameters.
      const old = sigTypeParams(self, inner);
      const new_ = sigTypeParams(self, sig);
      let mapper2: MapperId;
      if (listDeref<TypeId>(old).length === listDeref<TypeId>(new_).length && !listEq(old, new_)) {
        const fresh = mapperFrom(self, listDeref<TypeId>(old), listDeref(new_));
        mapper2 = compose(self, fresh, mapper);
      } else {
        mapper2 = mapper;
      }
      data = { kind: SigDataKind.WithReturn, sig, ret: instantiate(self, ret, mapper2) };
      break;
    }
  }
  return checkerTypes(self).internSig(data);
}

/** True if `ty` is one of `file`'s type parameters `list`, as declared. */
export function isDeclaredAmong(self: Checker, ty: TypeId, file: FileId, list: Span<TypeParamId>): boolean {
  "use inline";
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.TypeParam && it.third === MAPPER_ID_IDENTITY) {
    const { first: f, second: tp } = it;
    if (f === file) {
      const range = list.range();
      if (tp >= range[0] && tp < range[1]) return true;
    }
  }
  return false;
}

/**
 * Returns the type parameter `tp` of `func` as seen by a signature of `func` that has
 * `mapper`, if it has no type argument yet. That's the declared one, or the clone created for
 * how `mapper` maps the signature's outer type parameters. Anything else it maps to is a type
 * argument, whether that's the declared one (`f<T>(x)` inside `f`) or another instantiation's.
 */
export function openTypeParam(self: Checker, file: FileId, func: FnId, tp: TypeParamId, mapper: MapperId): TypeId | null {
  const declared = typeParam(self, file, tp);
  const value = checkerTypes(self).map(mapper, declared);
  if (value === null) return declared;
  const data2 = check_Data(self, value);
  if (data2.it.kind !== TypeDataKind.TypeParam) return null;
  const { first: f, second: t, third: outerMapper } = data2.it;
  if (!(f === file && t === tp) || outerMapper === MAPPER_ID_IDENTITY) return null;
  const own = checkerHir(self, file).fns[func].typeParams;
  const outer = pinned(new Vec<[u32, u32]>(64));
  for (const pair of checkerTypes(self).mapping(mapper)) if (!isDeclaredAmong(self, pair[0], file, own)) outer.push(pair);
  return outerMapper === checkerTypes(self).mapperOf(outer.all()) ? value : null;
}

/**
 * `instantiateSignatureEx`. Returns the mapper of a signature of `func` that has `own`,
 * composed with `second`. It maps the signature's outer type parameters and records the type
 * arguments of its own. One of its own without a type argument maps to a clone
 * (`cloneTypeParameter`) wherever an outer type parameter is instantiated, because the
 * instantiation may mention the declared one (`then` of the return type of `then`) and mean a
 * different one.
 */
function sigMapper(self: Checker, file: FileId, func: FnId, own: MapperId, second: MapperId): MapperId {
  const typeParams = treesOfAnyFile(self, file).hir.fns[func].typeParams;
  const types = checkerTypes(self);
  const stored = types.mapping(own);
  const pairs = pinned(new Vec<[u32, u32]>(64));
  if (stored.length + typeParams.len > 8) pairs.reserve(stored.length + typeParams.len);
  if (second !== MAPPER_ID_IDENTITY && instantiatesOnlyTypeParameters(self, stored)) {
    const active = self.activeMappers.find(second);
    for (const [param, value] of stored) {
      if (!typeParams.isEmpty() && isDeclaredAmong(self, param, file, typeParams)) continue;
      let new_: TypeId = value;
      if (types.instantiationClass(value) !== InstantiationClass.Unchanged) {
        const seen = active !== null ? self.activeMappers.activations.room[active].params : null;
        if (seen === null || seen.insert(value)) self.instantiationCount = (self.instantiationCount + 1) >>> 0;
        new_ = types.map(second, value) ?? value;
      }
      pairs.push([param, new_]);
    }
  } else {
    const all = cowDeref<[TypeId, TypeId]>(mappingInDeclarationOrder(self, own));
    for (const [param, value] of all) {
      if (!isDeclaredAmong(self, param, file, typeParams)) pairs.push([param, instantiate(self, value, second)]);
    }
  }
  if (typeParams.isEmpty()) {
    // `sig.typeParameters = context.typeParameters`: they're its own, and `own` need not
    // mention them.
    if (takesContext(self, file, func) !== null) {
      for (const param of adoptedTypeParamsOf(self, file, func, own).all()) {
        const actual = checkerTypes(self).map(second, param);
        if (actual !== null) {
          if (!pairs.all().some(x => x[0] === param)) pairs.push([param, actual]);
        }
      }
    }
    return checkerTypes(self).mapperOf(pairs.all());
  }
  const outer = pairs.length;
  let outerMapper: MapperId | null = null;
  const from = typeParams.start;
  const end = (typeParams.start + typeParams.len) >>> 0;
  for (let i = from; i < end; i++) {
    const tp = typeParamIdFrom(i);
    const declared = typeParam(self, file, tp);
    const open = openTypeParam(self, file, func, tp, own);
    if (open !== null) {
      // `second` is keyed by the type parameter the signature has.
      const actual = checkerTypes(self).map(second, open);
      if (actual !== null) {
        pairs.push([declared, actual]);
      } else {
        // Where no outer type parameter is instantiated it's the declared one,
        // which needs no entry.
        if (outerMapper === null) outerMapper = checkerTypes(self).mapperOf(subarray(pairs.room, 0, outer));
        const fresh = clonedTypeParam(self, file, tp, outerMapper);
        if (fresh !== declared) pairs.push([declared, fresh]);
      }
    } else {
      // `CompositeTypeMapper.Map` instantiates a type argument when its type parameter
      // is mapped, which is never if the signature has no reference to it.
      const actual = checkerTypes(self).map(own, declared);
      if (actual !== null) {
        let actual2: TypeId = actual;
        if (hasTypeVariables(self, actual2) && isOwnTypeParameterPossiblyReferenced(self, file, func, tp))
          actual2 = instantiate(self, actual2, second);
        pairs.push([declared, actual2]);
      }
    }
  }
  return checkerTypes(self).mapperOf(pairs.all());
}

/**
 * `sigMapper` for a construct signature of `class`, whose type parameters are the class's.
 * They aren't cloned.
 */
function classSigMapper(self: Checker, class_: Sym, own: MapperId, second: MapperId): MapperId {
  const pairs = pinned(new Vec<[u32, u32]>(64));
  for (const item of cowDeref<[TypeId, TypeId]>(mappingInDeclarationOrder(self, own))) {
    const param = item[0];
    pairs.push([param, instantiate(self, item[1], second)]);
  }
  // The type parameters of the declarations enclosing the class count too, because its static
  // side is instantiated with them (`getObjectTypeInstantiation`,
  // `resolveAnonymousTypeMembers`).
  for (const param of listDeref<TypeId>(allTypeParamsOfSymbol(self, class_))) {
    if (checkerTypes(self).map(own, param) === null) {
      const value = checkerTypes(self).map(second, param);
      if (value !== null) pairs.push([param, value]);
    }
  }
  return checkerTypes(self).mapperOf(pairs.all());
}

/**
 * `getReturnTypeOfSignature` and `getTypePredicateOfSignature`. Returns `signature.target`'s
 * value, instantiated with `signature.mapper`. `ty` is `func`'s declared return type or
 * predicate type. After the first step `unknown | F<U>` is `unknown` and `any & F<U>` is
 * `any`, whatever `F<U>` is with the type arguments.
 */
export function instantiateResultOfSig(self: Checker, ty: TypeId, file: FileId, func: FnId, mapper: MapperId): TypeId {
  if (checkerTypes(self).instantiationClass(ty) === InstantiationClass.Unchanged) return ty;
  const steps = stepsOfSigMapper(self, file, func, mapper);
  if (steps !== null) {
    const [first, second] = steps;
    const open = instantiate(self, ty, first);
    return instantiate(self, open, second);
  }
  return instantiate(self, ty, mapper);
}

/**
 * Returns `signature.target.mapper` and `signature.mapper` of the signature of `func` that's
 * stored with `mapper`. One with type arguments is an instantiation of the signature whose
 * outer type parameters are mapped as `mapper` specifies and whose own are cloned
 * (`sigMapper`). Returns `null` if it has no type arguments, or its target is the declared
 * signature, which has no mapper.
 */
export function stepsOfSigMapper(self: Checker, file: FileId, func: FnId, mapper: MapperId): [MapperId, MapperId] | null {
  const own = treesOfAnyFile(self, file).hir.fns[func].typeParams;
  if (own.isEmpty()) return null;
  const at = mapper % RECENT_SIGS;
  const pair = self.recentSteps[at][0];
  if (pair[0] === file && pair[1] === func && pair[2] === mapper) return self.recentSteps[at][1];
  const steps = deriveStepsOfSigMapper(self, file, func, mapper);
  self.recentSteps[at] = [[file, func, mapper], steps];
  return steps;
}

function deriveStepsOfSigMapper(self: Checker, file: FileId, func: FnId, mapper: MapperId): [MapperId, MapperId] | null {
  const own = checkerHir(self, file).fns[func].typeParams;
  const first = pinned(new Vec<[u32, u32]>(64));
  let isIdentity: boolean = true;
  for (const pair of checkerTypes(self).mapping(mapper)) {
    if (!isDeclaredAmong(self, pair[0], file, own)) {
      isIdentity &&= pair[0] === pair[1];
      first.push(pair);
    }
  }
  if (isIdentity) return null;
  const outerMapper = checkerTypes(self).mapperOf(first.all());
  const second = pinned(new Vec<[u32, u32]>(64));
  const from = own.start;
  const end = (own.start + own.len) >>> 0;
  for (let i = from; i < end; i++) {
    const tp = typeParamIdFrom(i);
    const declared = typeParam(self, file, tp);
    const actual = checkerTypes(self).map(mapper, declared);
    if (actual !== null) {
      const open = clonedTypeParam(self, file, tp, outerMapper);
      first.push([declared, open]);
      if (actual !== open) second.push([open, actual]);
    }
  }
  if (second.length === 0) return null;
  return [checkerTypes(self).mapperOf(first.all()), checkerTypes(self).mapperOf(second.all())];
}

class Room8U32u32 implements Value {
  constructor(readonly all: Inline<Lasting<[u32, u32][]>, 8>) {}
}
