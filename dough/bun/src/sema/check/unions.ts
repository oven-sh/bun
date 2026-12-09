"use on demand";
"use among threads";
import { orderOfBytes, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWith, isSame, startsWith } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { orderOfFloats, usizeOf } from "../../../rust/integers.ts";
import { ThrownUsize, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { checkedShlU64, saturatingMulUsize, swapped64 } from "../../../rust/rare.ts";
import {
  Vec,
  filled,
  isSameList,
  mappedList,
  orderOfAll,
  partitionPoint,
  pinned,
  roomy,
  searchBy,
  sortPart,
  vecCopied,
  vecOf,
} from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, ch, copyOver, ctz64, floatOf, int, letters, load64, rawEquals, subarray, swap, u64, wrapU64 } from "dough";
import {
  boolCmp,
  boxU8sCmp,
  parts3Cmp,
  reductionAndOptionSymAndTypesTypeIdsAndUsizeAndTypesTypeIdsAndTypesTypeIdsHash,
  u32Cmp,
} from "../../common/answers.ts";
import { cowDeref } from "../../model/alloc/borrow.ts";
import { ChunkByMut } from "../../model/core/slice/iter.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { KNOWN_Function, KNOWN_Object, type SemaAtom, atomIsNone, atomIsSome, missing } from "../atom.ts";
import { type Decl, SYM_FLAGS_CLASS, SYM_FLAGS_MERGED } from "../bind/index.ts";
import { aliasOfType, aliasSymbolOfType, checkerOrigin, internKeyWithAlias, storedAlias, unionTypeWithAlias } from "./alias.ts";
import { singleCallSignature } from "./call.ts";
import { firstUnitPropertyOfUnlistedClass } from "./class-members-by-name.ts";
import { declaredType, isInstantiating, sigDecl } from "./decl.ts";
import { filesStartOfDeclaration } from "./errors.ts";
import { reducedApparentType } from "./errors-access.ts";
import type { Checker } from "./flow.ts";
import {
  atoms as check_Atoms,
  beginScope,
  checkerFlags,
  checkerHir,
  checkerTypes,
  containsMissingType,
  data,
  endScopeByCounters,
  errorAtCurrentNode,
  hasAnyFlag,
  internKey,
  isErrorType,
  isFreshLiteral,
  isObjectType,
  isPrimitive,
  isReferenceToGlobal,
  isTypeVariable,
  isUnion,
  isUnit,
  nonCacheableMark,
  parts as check_Parts,
  refuseCrossProduct,
  refuseCrossProductOfTwoUnions,
  regular,
  stringLiteral,
  withFreshness,
} from "./index.ts";
import { mappingInDeclarationOrder } from "./instantiate.ts";
import { unionAsObject } from "./mapped.ts";
import { stringMappingName } from "./print.ts";
import { ThrownTaskOpen } from "./records.ts";
import {
  COVARIANT,
  baseConstraintOf,
  isAssignable,
  isEmptyAnonymousObjectType,
  isEmptyObjectType,
  isIntersection,
  isStrictSubtype,
  isSubtype,
  isTypeMatchedByTemplateLiteralType,
  literalsOfUnion,
  shapeHasSymbol,
} from "./relate.ts";
import { type Members, baseConstraint, checkerMembers, resolvedMembers, typeArguments, typeOfProp, typeOfProperty } from "./shape.ts";
import { hasNoFreshLiteral, isSomeTypeOfKind } from "./shortcuts.ts";
import { cachedReturnType } from "./signature-links.ts";
import { EXPR_ID_NONE, type ExprId, type TypeNodeId } from "../hir.ts";
import { type FileId, OfSym, type Sym, symCmp } from "../program.ts";
import {
  ANY,
  BIGINT_LIKE,
  BIGINT_LITERAL,
  CONDITIONAL,
  DEFINITELY_NON_NULLABLE,
  DISJOINT_DOMAINS,
  type DeferredTypeArguments,
  ENUM,
  ENUM_LIKE,
  ENUM_LITERAL,
  ES_SYMBOL_LIKE,
  EnumValueKind,
  FIRST_REQUEST_CONSTRAINED_TYPE_VARIABLE,
  FIRST_REQUEST_NONE,
  FIRST_REQUEST_NO_CONSTRAINED_TYPE_VARIABLE,
  FIRST_REQUEST_WITHOUT_PRIMITIVE_UNION,
  type FirstRequest,
  INCLUDES_EMPTY_OBJECT,
  INCLUDES_ERROR,
  INCLUDES_MASK,
  INCLUDES_MISSING_TYPE,
  INCLUDES_UNRESOLVED,
  INCLUDES_WILDCARD,
  INDEX,
  INDEXED_ACCESS,
  INSTANTIABLE_NON_PRIMITIVE,
  InstantiationExpressionKind,
  Intrinsic,
  LABELED_DECLARATION_NONE,
  LITERAL,
  Literalness,
  MAPPER_ID_IDENTITY,
  type MapperId,
  MarkerKind,
  NEVER,
  NON_PRIMITIVE,
  NULLABLE,
  NUMBER_LIKE,
  NUMBER_LITERAL,
  OBJECT,
  ObjectLiteralCheckKind,
  OfTypesTypeId,
  type OriginKey,
  OriginKeyKind,
  OriginKind,
  PRIMITIVE,
  PROP_FLAGS_OPTIONAL,
  PropSourceKind,
  ProvenanceKey,
  STRING_LIKE,
  STRING_LITERAL,
  STRING_MAPPING,
  STRUCTURED_OR_INSTANTIABLE,
  type Shape,
  SigDataKind,
  TEMPLATE_LITERAL,
  TF_INTERSECTION,
  TF_UNION,
  TYPE_ID_ANY,
  TYPE_ID_AUTO,
  TYPE_ID_BIGINT,
  TYPE_ID_BLANK,
  TYPE_ID_BOOLEAN,
  TYPE_ID_EMPTY_OBJECT,
  TYPE_ID_ERROR,
  TYPE_ID_IMPLICIT_NEVER,
  TYPE_ID_INTRINSIC_MARKER,
  TYPE_ID_MISSING,
  TYPE_ID_NEVER,
  TYPE_ID_NON_INFERRABLE_ANY,
  TYPE_ID_NULL,
  TYPE_ID_NULL_WIDENING,
  TYPE_ID_NUMBER,
  TYPE_ID_SILENT_NEVER,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNDEFINED_WIDENING,
  TYPE_ID_UNIQUE_LITERAL,
  TYPE_ID_UNKNOWN,
  TYPE_ID_UNREACHABLE_NEVER,
  TYPE_ID_VOID,
  TYPE_ID_WILDCARD,
  TYPE_PARAMETER,
  TypeArgumentsKind,
  TypeDataKind,
  type TypeId,
  type TypeKey,
  TypeKeyKind,
  UNDEFINED,
  UNIQUE_ES_SYMBOL,
  UNIT,
  UNKNOWN,
  UnionOriginKind,
  UniqueSymbolDeclarationKind,
  VOID,
  VOID_LIKE,
  elemFlagsLabel,
  elemFlagsWithLabel,
  getNameOfTypeData,
  getTyOfTypeData,
  getValueOfTypeData,
  getValueOfUnionOrigin,
  typeArgumentsAsDeferred,
  typeIdIsNever,
  typeIdIsNull,
  typeIdIsUndefined,
} from "../types.ts";
import { BitsOfWord, type UtilWindow, fxHash, listDeref, newPositionSet, positionSetInsert, windowOfType } from "../util.ts";
import { RoomOnLoan } from "../../../rust/scraps.ts";

function equalsReduction(reduction: Reduction, reduction2: Reduction): boolean {
  switch (reduction.kind) {
    case ReductionKind.None:
      return reduction2.kind === ReductionKind.None;
    case ReductionKind.Literal:
      return reduction2.kind === ReductionKind.Literal && reduction.mergeConstrained === reduction2.mergeConstrained;
  }
}

/** What the flags of an intersection's members say about it. */
class MembersByFlags implements Value {
  constructor(
    /** `includes` in `addTypeToIntersection`. */
    readonly includes: u32,
    /** The first member that has one of the `tf::UNIT` flags. */
    readonly unit: TypeId | null,
  ) {}

  withIncludes(value: u32): MembersByFlags {
    "use inline";
    return new MembersByFlags(value, this.unit);
  }

  withUnit(value: TypeId | null): MembersByFlags {
    "use inline";
    return new MembersByFlags(this.includes, value);
  }

  static default(): MembersByFlags {
    return new MembersByFlags(0, null);
  }

  /** `ty`, which has `flags`, as the only member. The missing type is the member `undefined`. */
  static of(ty: TypeId, flags: u32): MembersByFlags {
    const unit = ty === TYPE_ID_MISSING ? TYPE_ID_UNDEFINED : ty;
    return new MembersByFlags(flags & INCLUDES_MASK, (flags & UNIT) !== 0 ? unit : null);
  }

  /** Adds the members of `other`. */
  add(other: MembersByFlags): MembersByFlags {
    let self: MembersByFlags = this;
    // No value has two different unit types. Setting the `object` flag next to the unit flags signals that to
    // `hasDisjointDomains`.
    if (other.unit !== null && other.unit !== self.unit && (self.includes & UNIT) !== 0)
      self = self.withIncludes((self.includes | NON_PRIMITIVE) >>> 0);
    self = self.withIncludes((self.includes | other.includes) >>> 0);
    self = self.withUnit(self.unit ?? other.unit);
    return self;
  }
}

/** How much `createUnion` read to build its result. */
const enum Inspected {
  /** Only the members. It evaluated nothing, so a second call with the same types has no observable effect. */
  Members,
  /**
   * Also whether string literal types match pattern literal types. That depends only on the two types, so the same
   * types give the same result for any caller.
   */
  Patterns,
  /** Also the constraints of type variables. */
  Constraints,
}

/**
 * Not in tsgo. `x = new A(); .. x = new B(); ..`: each join adds a class to the union of the join before, and `removeSubtypes`
 * removes a class only in favor of a class it derives from. So where none of the classes stands above another it compares
 * the new one with all the others to remove nothing, which takes the square of the number of joins.
 */
export class UnrelatedClasses implements Value {
  constructor(
    /**
     * Classes without type parameters, none of which stands above another. The instance type of each has a property, and
     * none with a unit type.
     */
    readonly classes: Inline<Pinned<HashSet<Sym, typeof OfSym>>>,
    /** All that stands above one of `classes`. */
    readonly above: Inline<Pinned<HashSet<Sym, typeof OfSym>>>,
    /**
     * Unions in which every member is the instance type of one of `classes`, or a primitive, and `void` doesn't stand beside
     * `undefined`.
     */
    readonly unions: Inline<Pinned<HashSet<TypeId, typeof OfTypesTypeId>>>,
  ) {}

  static default(): UnrelatedClasses {
    "use inline";
    return new UnrelatedClasses(HashSet.default2(OfSym), HashSet.default2(OfSym), HashSet.default2(OfTypesTypeId));
  }
}

/**
 * Not in tsgo. `[() => import("./a"), () => import("./b"), ..]`: what the members of a union give in the end. `ways` are the ways
 * that lead from a member to an object type, each step the result of the only signature, which takes nothing (`null`; one
 * such step at most), or the only type argument of a reference to a type that is covariant in it, and the name of the first required property of that
 * object type with a unit type.
 * `ofMembers` has for each member the number of its way and that unit type, a literal or a unique symbol. Two members with
 * one way and different units are unrelated, as two object types with such a property are for `removeSubtypes`. That costs a thousandth of the
 * comparison, which goes the same way through a relation for every step.
 */
class UnitsBehindResults implements Value {
  constructor(
    readonly ways: Inline<Pinned<Vec<[Pinned<Vec<Sym | null>>, SemaAtom]>>>,
    readonly ofMembers: Inline<Pinned<Vec<[u32, TypeId]>>>,
  ) {}

  areKnownToDiffer(this: Pinned<UnitsBehindResults>, source: usize, target: usize): boolean {
    "use inline";
    const source2 = this.ofMembers.room[source];
    const target2 = this.ofMembers.room[target];
    return source2[0] === target2[0] && source2[0] < UNITS_BEHIND_RESULTS_NO_WAY && source2[1] !== target2[1];
  }
}

const UNITS_BEHIND_RESULTS_NOT_ASKED: u32 = 0xffffffff;

const UNITS_BEHIND_RESULTS_NO_WAY: u32 = 0xffffffff - 1;

/**
 * Not in tsgo. A union that has the members of the union `from`, and `added` at the place `at`. What is made of the members
 * of a union one by one (a property, its type, the signatures of that type) is made here of what was made for `from`, and
 * of `added`: n unions that each have one member more than the one before take n steps then, and not n * n.
 *
 * Shorter unions than `MIN_MEMBERS` are gone through where that takes less than looking up what is known of another union.
 */
export class Growth implements Value {
  constructor(
    readonly from: TypeId,
    readonly added: TypeId,
    readonly at: usize,
  ) {}
}

export const GROWTH_MIN_MEMBERS: usize = 8;

export const MANY_MEMBERS: usize = 16;

export class Loss implements Value {
  constructor(
    readonly from: TypeId,
    readonly at: usize,
    readonly name: SemaAtom,
    readonly key: TypeId,
  ) {}
}

/** A member of a union that's being merged, with the data `CompareTypes` looks at first. */
class Ranked implements Value {
  constructor(
    readonly ty: TypeId,
    /** `sortOrderFlags` */
    readonly flags: u32,
    /**
     * `sortName`, once `hasName` is set. Most members are never compared with a member of another run that has the
     * same flags.
     */
    readonly name: Bytes | null,
    readonly nameStart: u64,
    readonly hasName: boolean,
  ) {}

  withName(value: Bytes | null): Ranked {
    "use inline";
    return new Ranked(this.ty, this.flags, /* name */ value, this.nameStart, this.hasName);
  }

  withNameStart(value: u64): Ranked {
    "use inline";
    return new Ranked(this.ty, this.flags, this.name, /* nameStart */ value, this.hasName);
  }

  withHasName(value: boolean): Ranked {
    "use inline";
    return new Ranked(this.ty, this.flags, this.name, this.nameStart, /* hasName */ value);
  }

  compareNames(other: Ranked): int {
    "use inline";
    const order = orderOf(this.nameStart, other.nameStart);
    return order !== 0 ? order : someFirst_U8s(this.name, other.name);
  }
}

function startOfName(name: Bytes | null): u64 {
  if (name === null) return 0xffffffffffffffffn;
  if (name.length >= 8) {
    const start = cut(name, 0, 8);
    return swapped64(load64(start, 0));
  }
  let sum: u64 = 0n;
  for (const item of name) sum = wrapU64(sum << 8n) | u64(item);
  return checkedShlU64(sum, 8 * (8 - name.length)) ?? 0n;
}

/**
 * When one run is at least this many times as long as the other, the shorter run's members are inserted one by one
 * with a binary search.
 */
const MUCH_LONGER: usize = 8;

/**
 * More runs than this are sorted as one list. Every member then takes part in a comparison anyway, so every name is
 * looked up, and the standard library's sort exploits runs too.
 */
const MAX_RUNS_TO_MERGE: usize = 8;

/** See `joinByPosition`. */
const MAX_STEPS_PER_POSITION: usize = 32;

export function reductionHash_173(self: Reduction, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(self.kind);
  if (self.kind === ReductionKind.Literal) {
    const self0 = self.mergeConstrained;
    state.writeU8(bitOf(self0));
  }
}

/** `UnionReduction`. `UnionReductionSubtype` compares the members, so calls with it aren't cached. */
export const enum ReductionKind {
  None,
  /** See `unionEx`. */
  Literal,
}
export type Reduction =
  { readonly kind: ReductionKind.None } | { readonly kind: ReductionKind.Literal; readonly mergeConstrained: boolean };

/** The arguments of `getUnionTypeEx`. */
class UnionArguments implements Value {
  constructor(
    readonly reduction: Reduction,
    public types: Lasting<TypeId[]>,
    readonly alias: [Sym, Lasting<TypeId[]>] | null,
  ) {}

  aliasTypeArguments(this: Pinned<UnionArguments>): Lasting<TypeId[]> {
    "use inline";
    const alias = this.alias;
    return alias !== null ? alias[1] : [];
  }

  /**
   * Hashes only the length and both ends of a long list, because a list of hundreds of types is mostly seen once.
   * `UnionCalls.get` compares the whole list.
   */
  hash(this: Pinned<UnionArguments>): u64 {
    let first: Lasting<u32[]>;
    let last: Lasting<u32[]>;
    if (this.types.length > 2 * END) {
      first = subarray(this.types, 0, END);
      last = subarray(this.types, this.types.length - END);
    } else {
      first = this.types;
      last = [];
    }
    return fxHash<[Reduction, [Sym, Lasting<TypeId[]>] | null, usize, Lasting<TypeId[]>, Lasting<TypeId[]>]>(
      [this.reduction, this.alias, this.types.length, first, last],
      reductionAndOptionSymAndTypesTypeIdsAndUsizeAndTypesTypeIdsAndTypesTypeIdsHash,
    );
  }
}

const END: usize = 16;

class CachedUnionCall implements Value {
  constructor(
    /** `UnionArguments.hash` */
    readonly hash: u64,
    readonly reduction: Reduction,
    readonly alias: Sym | null,
    /** Offset of the types in `UnionCalls.types`. The alias type arguments follow them. */
    readonly start: u32,
    /** Number of types. 0 means the slot is empty. */
    readonly types: u32,
    readonly aliasTypeArguments: u32,
    readonly answer: TypeId,
  ) {}
}

/**
 * FOR SPEED: the most recent `getUnionTypeEx` calls that `recentUnions` and `recentUnreducedUnions`, which only
 * hold pairs, don't cover, with their results. A hit returns before anything is flattened. The types are stored in the
 * order they were passed.
 *
 * Only a call that reads nothing but its members is cached (`Inspected.Members`). Such a call creates types only the
 * first time, its marks persist, and it evaluates nothing. So the slow path would find the same type again with no
 * other side effect.
 *
 * A direct-mapped cache, like `instantiate::Recent`. It belongs to one checker, and a new call overwrites whatever was
 * in its slot.
 */
export class UnionCalls implements Value {
  constructor(
    /** Empty at first, then a power-of-two length. */
    readonly slots: Inline<Pinned<Vec<CachedUnionCall>>>,
    /** A hash shifted right by this amount is an index into `slots`. */
    public shift: u32,
    /** Number of calls added since `slots` last grew. */
    public added: usize,
    /** The types of the calls in `slots`, and of calls that were overwritten. */
    readonly types: Inline<Pinned<Vec<TypeId>>>,
  ) {}

  static default(): UnionCalls {
    "use inline";
    return new UnionCalls(/* slots */ new Vec<CachedUnionCall>(), /* shift */ 0, /* added */ 0, /* types */ new Vec<u32>());
  }

  /** The first of two slots, which has the later call. A miss can take as long as the largest union among the types. */
  slotIndex(this: Pinned<UnionCalls>, hash: u64): usize {
    "use inline";
    return usizeOf((wrapU64(hash * 0x9e3779b97f4a7c15n) >> u64(this.shift)) & 0xfffffffffffffffen);
  }

  private store(this: Pinned<UnionCalls>, call: CachedUnionCall): void {
    const slot = this.slotIndex(call.hash);
    if (this.slots.room[slot].hash !== call.hash) this.slots.room[slot + 1] = this.slots.room[slot];
    this.slots.room[slot] = call;
  }

  /** `arguments` has at least one type, and `hash` is its hash. */
  get(this: Pinned<UnionCalls>, hash: u64, arguments_: Pinned<UnionArguments>): TypeId | null {
    const at = this.slotIndex(hash);
    if (at >= this.slots.length) return null;
    const call = this.slots.room[this.slots.room[at].hash === hash ? at : at + 1];
    if (call.hash !== hash || call.types !== arguments_.types.length || !equalsReduction(call.reduction, arguments_.reduction)) return null;
    const alias = arguments_.alias;
    const sym = alias !== null ? alias[0] : null;
    if (!(call.alias === null || sym === null ? call.alias === null && sym === null : call.alias.equals(sym))) return null;
    const len = (call.types + call.aliasTypeArguments) >>> 0;
    const from = call.start;
    const to = from + len;
    const callAt = call.types;
    const to2 = from + callAt;
    const from2 = from + callAt;
    const types = subarray(this.types.room, from, to2);
    const aliasTypeArguments = subarray(this.types.room, from2, to);
    return isSameList<u32>(types, arguments_.types, (x, y) => x === y) &&
      isSameList(aliasTypeArguments, arguments_.aliasTypeArguments(), (x, y) => x === y)
      ? call.answer
      : null;
  }

  put(this: Pinned<UnionCalls>, hash: u64, arguments_: Pinned<UnionArguments>, answer: TypeId): void {
    const aliasTypeArguments = arguments_.aliasTypeArguments();
    const len = arguments_.types.length + aliasTypeArguments.length;
    if (len > UNION_CALLS_MAX_TYPES) return;
    if (this.types.length + len > UNION_CALLS_MAX_TYPES) {
      this.slots.room.fill(UNION_CALLS_EMPTY, 0, this.slots.length);
      this.types.length = 0;
      this.added = 0;
    }
    if (this.added === this.slots.length && this.added < UNION_CALLS_MAX_SLOTS) this.grow();
    this.added++;
    const alias = arguments_.alias;
    this.store(
      new CachedUnionCall(
        hash,
        arguments_.reduction,
        alias !== null ? alias[0] : null,
        /* start */ this.types.length,
        arguments_.types.length,
        aliasTypeArguments.length,
        answer,
      ),
    );
    this.types.add(arguments_.types);
    this.types.add(aliasTypeArguments);
  }

  grow(this: Pinned<UnionCalls>): void {
    "use cold";
    const old = this.slots.length;
    const len = Math.max(old * 4, 64);
    this.slots.resize(len, UNION_CALLS_EMPTY);
    this.shift = (64 - ctz64(u64(len))) >>> 0;
    this.added = 0;
    // What was in the two slots from `at` goes to the eight from `4 * at`.
    for (let at = old - 2; at >= 0; at -= 2) {
      const later = this.slots.room[at];
      const earlier = this.slots.room[at + 1];
      this.slots.room.fill(UNION_CALLS_EMPTY, at, at + 2);
      if (earlier.types !== 0) this.store(earlier);
      if (later.types !== 0) this.store(later);
    }
  }
}

const UNION_CALLS_MAX_SLOTS: usize = 1 << 12;

/** Everything is dropped once `types` would grow past this. That only costs time. */
const UNION_CALLS_MAX_TYPES: usize = 1 << 20;

const UNION_CALLS_EMPTY: CachedUnionCall = new CachedUnionCall(
  /* hash */ 0n,
  { kind: ReductionKind.None },
  /* alias */ null,
  /* start */ 0,
  /* types */ 0,
  /* aliasTypeArguments */ 0,
  /* answer */ TYPE_ID_NEVER,
);

export function window(self: [Lasting<TypeId[]>, boolean, [Sym, Lasting<TypeId[]>] | null]): UtilWindow {
  "use inline";
  const all = self[0];
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of all) {
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  return windowOfType(best ?? 0);
}

/** `T & P`, as split up by `constrainedTypeVariable`. */
class ConstrainedTypeVariable implements Value {
  constructor(
    /** `T` */
    readonly variable: TypeId,
    /** `P` */
    readonly primitive: TypeId,
    /** The base constraint of `T`. */
    readonly constraint: TypeId,
  ) {}
}

/**
 * A union's pattern literal types, indexed by the text they start with. A string literal can only match a template
 * literal type if it starts with the template's first text, which is the first test in
 * `inferFromLiteralPartsToTemplateLiteral`. With thousands of literals and patterns, testing every pair dominates the
 * check time.
 */
class PatternsByPrefix implements Value {
  constructor(
    /** Each template literal type's first text and index, sorted. */
    readonly sorted: Pinned<Vec<[Bytes, u32]>>,
    /** For each entry of `sorted`, the nearest earlier entry whose text is a prefix of its text. */
    readonly parent: Pinned<Vec<u32>>,
    /** Indices of the other patterns, which are string mappings. */
    readonly others: Pinned<Vec<u32>>,
  ) {}

  static new(c: Checker, patterns: Lasting<TypeId[]>): PatternsByPrefix {
    const atoms = check_Atoms(c);
    const sorted = pinned(roomy<[Bytes, u32]>(patterns.length));
    const others = pinned(new Vec<u32>());
    for (let at = 0; at < patterns.length; at++) {
      const pattern = patterns[at];
      const data2 = data(c, pattern);
      if (data2.it.kind === TypeDataKind.Template) {
        const texts = data2.it.texts;
        sorted.push([atoms.bytes(texts[0]), at >>> 0]);
      } else {
        others.push(at >>> 0);
      }
    }
    return PatternsByPrefix.fromTexts(sorted, others);
  }

  static fromTexts(sorted: Pinned<Vec<[Bytes, u32]>>, others: Pinned<Vec<u32>>): PatternsByPrefix {
    sortPart(sorted.room, 0, sorted.length, (x, y) => {
      const x2 = x[1];
      const x3 = y[1];
      return orderOfBytes(x[0], y[0]) || orderOf(x2, x3);
    });
    const parent = pinned(roomy<u32>(sorted.length));
    const prefixes = pinned(new Vec<u32>());
    const all = sorted.all();
    for (let at = 0; at < all.length; at++) {
      const text = all[at][0];
      while (prefixes.length > 0 && !startsWith(text, sorted.room[prefixes.room[prefixes.length - 1]][0])) {
        if (prefixes.length > 0) prefixes.pop();
      }
      parent.push(prefixes.length > 0 ? prefixes.room[prefixes.length - 1] : PATTERNS_BY_PREFIX_NONE);
      prefixes.push(at >>> 0);
    }
    return new PatternsByPrefix(sorted, parent, others);
  }

  /** Collects the indices of the patterns that `value` may match, in ascending order. */
  candidates(value: Bytes, into: Pinned<Vec<u32>>): void {
    into.length = 0;
    into.add(this.others.all());
    // A text that `value` starts with sorts before `value`, and every text between the two starts with it too. So
    // it's either the last text that sorts before `value` or a prefix of that text.
    const after = partitionPoint(this.sorted.room, 0, this.sorted.length, ([text]) => {
      return orderOfBytes(text, value) <= 0;
    });
    if (after >= 1) {
      const last = after - 1;
      const text = this.sorted.room[last][0];
      const count = Math.min(text.length, value.length);
      let count2 = 0;
      for (let i = 0; i < count; i++) {
        const a = text[i];
        const b = value[i];
        if (a !== b) break;
        count2++;
      }
      let at: u32 = last >>> 0;
      while (at !== PATTERNS_BY_PREFIX_NONE) {
        const [text, pattern] = this.sorted.room[at];
        if (text.length <= count2) into.push(pattern);
        at = this.parent.room[at];
      }
    }
    sortPart(into.room, 0, into.length, (x, y) => orderOf(x, y));
  }
}

const PATTERNS_BY_PREFIX_MIN_PATTERNS: usize = 16;

const PATTERNS_BY_PREFIX_NONE: u32 = 0xffffffff;

/** The kinds that can have an alias, a name or a symbol. */
const NAMED: u32 =
  OBJECT | TF_UNION | TF_INTERSECTION | INDEXED_ACCESS | CONDITIONAL | TYPE_PARAMETER | STRING_MAPPING | ENUM | UNIQUE_ES_SYMBOL;

/** `Some` (a name or a declaration) sorts before `null`. */
function someFirst(a: [boolean, u32, u32] | null, b: [boolean, u32, u32] | null): int {
  if (a !== null && b !== null) return parts3Cmp<boolean, u32, u32>(a, b, boolCmp, u32Cmp, u32Cmp);
  if (a !== null && b === null) return -1;
  if (a === null && b !== null) return 1;
  return 0;
}

/** `Some` (a name or a declaration) sorts before `null`. */
function someFirst_U8s(a: Bytes | null, b: Bytes | null): int {
  "use inline";
  if (a !== null && b !== null) return boxU8sCmp(a, b);
  if (a !== null && b === null) return -1;
  if (a === null && b !== null) return 1;
  return 0;
}

function sortById(types: Lasting<TypeId[]>): void {
  "use inline";
  sortPart(types, 0, types.length, (x, y) => orderOf(x, y));
}

/**
 * A stable sort for `CompareTypes`. Comparing two instantiations of one alias is expensive, and the input is often
 * nearly sorted or made of sorted runs, where a binary insertion sort needs twice as many comparisons.
 */
function mergeSortBy<T_>(items: Lasting<T_[]>, compare: (a: T_, b: T_) => int, buffer: Pinned<Vec<T_>>): void {
  if (items.length <= 8) {
    const end = items.length;
    for (let end2 = 1; end2 < end; end2++) {
      const item = items[end2];
      let at: usize = end2;
      while (at > 0 && compare(items[at - 1], item) > 0) {
        items[at] = items[at - 1];
        at--;
      }
      items[at] = item;
    }
    return;
  }
  const middle = Math.trunc(items.length / 2);
  mergeSortBy<T_>(subarray(items, 0, middle), compare, buffer);
  mergeSortBy<T_>(subarray(items, middle), compare, buffer);
  if (compare(items[middle - 1], items[middle]) <= 0) return;
  buffer.length = 0;
  buffer.add(subarray(items, 0, middle));
  let left: usize = 0;
  let right: usize = middle;
  let out: usize = 0;
  while (left < buffer.length && right < items.length) {
    if (compare(items[right], buffer.room[left]) < 0) {
      items[out] = items[right];
      right++;
    } else {
      items[out] = buffer.room[left];
      left++;
    }
    out++;
  }
  copyOver(items, out, subarray(buffer.room, left, buffer.length));
}

function addToUnion(self: Checker, out: Pinned<Vec<TypeId>>, ty: TypeId): void {
  const tyData = data(self, ty);
  switch (tyData.it.kind) {
    case TypeDataKind.Union: {
      const members = tyData.it.value;
      out.add(members);
      return;
    }
    case TypeDataKind.Intrinsic:
      switch (tyData.it.value) {
        case Intrinsic.Never:
        case Intrinsic.SilentNever:
        case Intrinsic.UnreachableNever:
        case Intrinsic.ImplicitNever:
        case Intrinsic.UniqueLiteral:
          return;
        case Intrinsic.Auto:
        case Intrinsic.IntrinsicMarker:
        case Intrinsic.NonInferrableAny:
          // `TypeFlagsAny`: the union is `anyType`.
          out.push(TYPE_ID_ANY);
          return;
      }
      break;
  }
  out.push(ty);
}

/** `A | B | ...`, with literal types removed when a wider member subsumes them. */
export function checkerUnion(self: Checker, types: Lasting<TypeId[]>): TypeId {
  return unionEx(self, types, true);
}

export function hasManyMembers(self: Checker, ty: TypeId): boolean {
  const it = data(self, ty).it;
  if (it.kind === TypeDataKind.Union) {
    const members = it.value;
    if (members.length >= MANY_MEMBERS) return true;
  }
  return false;
}

/**
 * `mergeConstrained`: true if `T & P1 | T & P2` reduces to `T`. It doesn't for intersections created without
 * inspecting `T`'s constraint, which lack `ObjectFlagsIsConstrainedTypeVariable`.
 */
function unionEx(self: Checker, types: Lasting<TypeId[]>, mergeConstrained: boolean): TypeId {
  return unionExInspecting(self, types, mergeConstrained)[0];
}

/** `unionEx`, which also returns true if the call is known to be `Inspected.Members`. */
function unionExInspecting(self: Checker, types: Lasting<TypeId[]>, mergeConstrained: boolean): [TypeId, boolean] {
  // The union of two types is the same in either order.
  if (types.length === 0) return [TYPE_ID_NEVER, true];
  if (types.length === 1) {
    const one = types[0];
    // `addTypeToUnion` sets `TypeFlagsIncludesError`, so the error type is returned unchanged only from a list
    // of one.
    return [one, true];
  }
  if (types.length === 2) {
    const a = types[0];
    const b = types[1];
    if (
      a === b &&
      !isErrorType(self, a) &&
      !(
        a === TYPE_ID_AUTO ||
        a === TYPE_ID_INTRINSIC_MARKER ||
        a === TYPE_ID_NON_INFERRABLE_ANY ||
        a === TYPE_ID_SILENT_NEVER ||
        a === TYPE_ID_UNREACHABLE_NEVER ||
        a === TYPE_ID_IMPLICIT_NEVER ||
        a === TYPE_ID_UNIQUE_LITERAL
      )
    )
      return [a, true];
  }
  let pair: [TypeId, TypeId] | null = null;
  if (types.length === 2) {
    const a = types[0];
    const b = types[1];
    if (mergeConstrained) pair = a < b ? [a, b] : [b, a];
  }
  if (pair !== null) {
    const [a, b] = pair;
    const known = self.recentUnions.get(a, b);
    if (known !== null) return [known, false];
    const isLarge = hasManyMembers(self, a) || hasManyMembers(self, b);
    if (isLarge) {
      const known = self.unionsOfLargeUnions.lookUp([a, b]);
      if (known !== undefined) {
        self.recentUnions.put(a, b, known);
        return [known, false];
      }
    }
    const mark = self.idsInUse.mark();
    const [union, inspected]: [TypeId, Inspected] = createUnion(self, types, mergeConstrained);
    self.idsInUse.release(mark);
    if (inspected !== Inspected.Constraints) {
      self.recentUnions.put(a, b, union);
      if (isLarge) self.unionsOfLargeUnions.insert([a, b], union);
    }
    return [union, inspected === Inspected.Members];
  }
  const call = pinned(new UnionArguments({ kind: ReductionKind.Literal, mergeConstrained }, types, null));
  const hash = call.hash();
  const known = self.unionCalls.get(hash, call);
  if (known !== null) return [known, true];
  const mark = self.idsInUse.mark();
  const [union, inspected]: [TypeId, Inspected] = createUnion(self, types, mergeConstrained);
  self.idsInUse.release(mark);
  if (inspected === Inspected.Members) self.unionCalls.put(hash, call, union);
  return [union, inspected === Inspected.Members];
}

/**
 * `getUnionType(types, UnionReductionNone)`: `A | B | ...` with every member preserved,
 * including `any` and `unknown` next to other members. `string | "a"` shows that the literal
 * type is accepted and `keyof T | unknown` that a generic type is, which is what matters in a
 * contextual type.
 */
export function unionUnreduced(self: Checker, types: Lasting<TypeId[]>): TypeId {
  if (types.length === 1) {
    const one = types[0];
    return one;
  }
  // For the contextual type `Commands[T] | undefined`, every property of an argument requests the union of the
  // constraint, which has hundreds of object types, and `undefined`.
  if (types.length === 2) {
    const a = types[0];
    const b = types[1];
    const known = self.recentUnreducedUnions.get(a, b);
    if (known !== null) return known;
    const union = createUnreducedUnion(self, types);
    self.recentUnreducedUnions.put(a, b, union);
    return union;
  }
  if (types.length === 0) return createUnreducedUnion(self, types);
  const call = pinned(new UnionArguments({ kind: ReductionKind.None }, types, null));
  const hash = call.hash();
  const known = self.unionCalls.get(hash, call);
  if (known !== null) return known;
  const union = createUnreducedUnion(self, types);
  self.unionCalls.put(hash, call, union);
  return union;
}

function createUnreducedUnion(self: Checker, types: Lasting<TypeId[]>): TypeId {
  const members = pinned(new Vec<u32>(64));
  const mark = self.idsInUse.mark();
  const isSorted = addInOrder(self, members, types);
  if (!isSorted) addInIdOrder(self, members, types);
  if (members.length > 0 && members.room[0] === TYPE_ID_BLANK) {
    self.idsInUse.release(mark);
    return TYPE_ID_BLANK;
  }
  // `addTypeToUnion`: without strictNullChecks, null and undefined are never members. If there are no other
  // members, the result is never.
  if (!self.p.files.options.strictNullChecks) {
    let kept = 0;
    for (let i = 0; i < members.length; i++) {
      if (!typeIdIsUndefined(members.room[i]) && !typeIdIsNull(members.room[i])) swap(members.room, kept++, i);
    }
    members.length = kept;
  }
  const union = unionOfTypeSet(self, types, members, isSorted, FIRST_REQUEST_NONE);
  self.idsInUse.release(mark);
  return union;
}

/** Adds the members of `types`, deduplicated and sorted by id. */
function addInIdOrder(self: Checker, members: Pinned<Vec<TypeId>>, types: Lasting<TypeId[]>): void {
  "use inline";
  for (const ty of types) addToUnion(self, members, ty);
  sortById(members.all());
  members.dedup((x, y) => x === y);
}

/**
 * The end of `getUnionTypeWorker`. Returns the union of `members`, which is what's left of the `typeSet` of
 * `actual`. `firstRequest`: see `Types.asFirstRequest`.
 */
function unionOfTypeSet(
  self: Checker,
  actual: Lasting<TypeId[]>,
  members: Pinned<Vec<TypeId>>,
  isSorted: boolean,
  firstRequest: FirstRequest,
): TypeId {
  if (!isSorted) sortTypes(self, members.all());
  if (members.length === 0) return TYPE_ID_NEVER;
  const mark = self.idsInUse.mark();
  const union = checkerTypes(self).asFirstRequest(firstRequest, () => unionOfNamedUnions(self, actual, members.all()));
  self.idsInUse.release(mark);
  return union;
}

/** `getUnionTypeWorker` with `UnionReductionLiteral`. */
function createUnion(self: Checker, actual: Lasting<TypeId[]>, mergeConstrained: boolean): [TypeId, Inspected] {
  "use noinline";
  const members = pinned(new Vec<u32>(64));
  // If so, no member is `any` or `unknown`.
  let isSorted = addInOrder(self, members, actual);
  if (!isSorted) addInIdOrder(self, members, actual);
  // `TypeFlagsIncludesWildcard`
  if (!isSorted && members.all().includes(TYPE_ID_WILDCARD)) return [TYPE_ID_WILDCARD, Inspected.Members];
  // `TypeFlagsIncludesError`: the error type takes precedence over `any` and `unknown`.
  const holds = !isSorted && !(members.length > 0 && members.room[0] === TYPE_ID_BLANK) && members.all().some(x => isErrorType(self, x));
  if (holds) return [TYPE_ID_ERROR, Inspected.Members];
  // The unresolved type, `any` and `unknown`, in this order of precedence, absorb all
  // other members. They have the lowest ids.
  if (members.length === 0) return [TYPE_ID_NEVER, Inspected.Members];
  if (members.length >= 2 && members.room[0] === TYPE_ID_BLANK && members.room[1] === TYPE_ID_ANY) return [TYPE_ID_ANY, Inspected.Members];
  if (
    members.length >= 1 &&
    (members.room[0] === TYPE_ID_BLANK || members.room[0] === TYPE_ID_ANY || members.room[0] === TYPE_ID_UNKNOWN)
  ) {
    const first = members.room[0];
    return [first, Inspected.Members];
  }
  if (members.length === 1) {
    const only = members.room[0];
    return [only, Inspected.Members];
  }
  // `addTypeToUnion`: without strictNullChecks, every type includes null and undefined, and they are never
  // members. If there are no other members, the result is null in preference to undefined, in its non-widening
  // form if any input was non-widening (`TypeFlagsIncludesNonWideningType`).
  if (!self.p.files.options.strictNullChecks) {
    const null_ = members.all().some(x => typeIdIsNull(x));
    const notWidened = members.all().some(x => x === TYPE_ID_NULL || x === TYPE_ID_UNDEFINED || x === TYPE_ID_MISSING);
    let kept = 0;
    for (let i = 0; i < members.length; i++) {
      if (!typeIdIsUndefined(members.room[i]) && !typeIdIsNull(members.room[i])) swap(members.room, kept++, i);
    }
    members.length = kept;
    if (members.length === 0) {
      const left =
        null_ && notWidened
          ? TYPE_ID_NULL
          : null_ && !notWidened
            ? TYPE_ID_NULL_WIDENING
            : !null_ && notWidened
              ? TYPE_ID_UNDEFINED
              : TYPE_ID_UNDEFINED_WIDENING;
      return [left, Inspected.Members];
    }
  }
  // One bit for each member among the types with the lowest ids. In id order these come first.
  let low: u32 = 0;
  for (const m of members.all()) {
    if (m < 32) low = (low | (1 << m)) >>> 0;
    else if (!isSorted) break;
  }
  // The missing type is redundant next to the regular `undefined`.
  if ((low & (1 << TYPE_ID_MISSING)) !== 0 && (low & (1 << TYPE_ID_UNDEFINED)) !== 0) {
    let kept = 0;
    for (let i = 0; i < members.length; i++) if (members.room[i] !== TYPE_ID_MISSING) swap(members.room, kept++, i);
    members.length = kept;
  }
  let inspected = Inspected.Members;
  // `includes&TypeFlagsIncludesInstantiable`, set by a member that gets removed.
  let includesRemovedPattern: boolean = false;
  if (members.length > 1) {
    let anyFresh: boolean = false;
    let hasPattern: boolean = false;
    let hasConstrained: boolean = false;
    for (const m of members.all()) {
      const data2 = data(self, m);
      switch (data2.it.kind) {
        case TypeDataKind.StringLit:
          if (data2.it.fresh) {
            anyFresh = true;
            continue;
          }
          break;
        case TypeDataKind.NumberLit:
          if (data2.it.fresh) {
            anyFresh = true;
            continue;
          }
          break;
        case TypeDataKind.BigIntLit:
          if (data2.it.fresh) {
            anyFresh = true;
            continue;
          }
          break;
        case TypeDataKind.BoolLit:
          if (data2.it.fresh) {
            anyFresh = true;
            continue;
          }
          break;
        case TypeDataKind.EnumLit:
          if (data2.it.fresh) {
            anyFresh = true;
            continue;
          }
          break;
        case TypeDataKind.Enum:
          if (data2.it.fresh) {
            anyFresh = true;
            continue;
          }
          break;
        case TypeDataKind.Template:
        case TypeDataKind.StringMapping:
          hasPattern = true;
          continue;
        case TypeDataKind.Intersection: {
          const parts = data2.it.value;
          // `constrainedTypeVariable` returns `null` for any other form of intersection.
          const all = parts;
          if (all.length === 2) {
            const a = all[0];
            const b = all[1];
            if (isTypeVariable(self, a) || isTypeVariable(self, b)) hasConstrained = true;
          }
          continue;
        }
      }
    }
    // `removeRedundantLiteralTypes`. It tests the type flags, and an enum member has the
    // flags of its value.
    const string_ = (low & (1 << TYPE_ID_STRING)) !== 0;
    const number = (low & (1 << TYPE_ID_NUMBER)) !== 0;
    const bigint_ = (low & (1 << TYPE_ID_BIGINT)) !== 0;
    const symbol = (low & (1 << TYPE_ID_SYMBOL)) !== 0;
    if (string_ || number || bigint_ || symbol || anyFresh) {
      const snapshot = anyFresh ? pinned(vecCopied(members.all(), 64)) : pinned(new Vec<u32>(64));
      if (isSorted) sortById(snapshot.all());
      let kept = 0;
      for (let i = 0; i < members.length; i++) {
        const m = members.room[i];
        const it = data(self, m).it;
        let holds: boolean;
        matched: {
          switch (it.kind) {
            case TypeDataKind.StringLit:
            case TypeDataKind.Template:
            case TypeDataKind.StringMapping:
              if (string_) {
                holds = false;
                break matched;
              }
              break;
            case TypeDataKind.NumberLit:
              if (number) {
                holds = false;
                break matched;
              }
              break;
            case TypeDataKind.EnumLit:
              if (it.value.kind === EnumValueKind.String && string_) {
                holds = false;
                break matched;
              }
              if (it.value.kind === EnumValueKind.Number && number) {
                holds = false;
                break matched;
              }
              break;
            case TypeDataKind.BigIntLit:
              if (bigint_) {
                holds = false;
                break matched;
              }
              break;
            case TypeDataKind.UniqueSymbol:
              if (symbol) {
                holds = false;
                break matched;
              }
              break;
          }
          if (anyFresh && isFreshLiteral(self, m)) {
            const regular = withFreshness(self, m, false);
            holds = searchBy(snapshot.all(), x => orderOf(x, regular)) instanceof ThrownUsize;
            break matched;
          }
          holds = true;
        }
        if (holds) swap(members.room, kept++, i);
      }
      members.length = kept;
    }
    includesRemovedPattern = hasPattern && string_;
    if (members.length > 1) {
      // `string` has already removed the patterns.
      const hasPattern2 = hasPattern && !string_;
      const hasConstrained2 = hasConstrained && mergeConstrained;
      if (hasPattern2 || hasConstrained2) {
        inspected = hasConstrained2 ? Inspected.Constraints : Inspected.Patterns;
        // Both evaluate something for each member, and evaluation order determines the
        // creation order of types. tsgo keeps the set sorted from the start.
        if (!isSorted) sortTypes(self, members.all());
      }
      if (hasPattern2) removeStringLiteralsMatchedByTemplateLiterals(self, members);
      if (hasConstrained2) {
        removeConstrainedTypeVariables(self, members);
        // This may have added a type variable, which leaves the members sorted by id.
        isSorted = false;
      }
    }
  }
  const firstRequest = includesRemovedPattern ? FIRST_REQUEST_WITHOUT_PRIMITIVE_UNION : FIRST_REQUEST_NONE;
  // Members that aren't sorted have been in id order up to here.
  const union = unionOfTypeSet(self, actual, members, isSorted, firstRequest);
  noteGrowth(self, actual, union);
  return [union, inspected];
}

function noteGrowth(self: Checker, actual: Lasting<TypeId[]>, union: TypeId): void {
  if (actual.length !== 2) return;
  const a = actual[0];
  const b = actual[1];
  let from: u32;
  let added: u32;
  if (isUnion(self, a)) {
    from = a;
    added = b;
  } else {
    from = b;
    added = a;
  }
  const fewer = check_Parts(self, from);
  const all = check_Parts(self, union);
  if (fewer.length < 2 || all.length !== fewer.length + 1) return;
  const count = Math.min(fewer.length, all.length);
  let at = 0;
  for (let i = 0; i < count; i++) {
    const item = fewer[i];
    const y = all[i];
    if (item !== y) break;
    at++;
  }
  if (all[at] === added && isSameList(subarray(fewer, at), subarray(all, at + 1), (x, y) => x === y)) {
    self.grownUnions.insert(union, new Growth(from, added, at));
  }
}

/**
 * The end of `getUnionTypeWorker`. Returns the union of `members`, which are sorted, non-empty, and built from
 * `actual`. The union gets a denormalized `origin` if some of `actual` are named unions, or were built from named
 * unions, and no member belongs to two of them. If one named union contains all the members, it's the result, even
 * if a reduction left only one of its members.
 */
function unionOfNamedUnions(self: Checker, actual: Lasting<TypeId[]>, members: Lasting<TypeId[]>): TypeId {
  const named = pinned(new Vec<u32>(64));
  addNamedUnions(self, named, actual);
  if (named.length === 0) {
    // `getUnionTypeFromSortedList`
    if (members.length === 1) {
      const only = members[0];
      return only;
    }
    // One of `actual` may already be the whole union.
    let whole: u32 | null = null;
    for (const item of actual) {
      const it = data(self, item).it;
      if (it.kind === TypeDataKind.Union && isSameList(it.value, members, (x, y) => x === y)) {
        whole = item;
        break;
      }
    }
    if (whole !== null) return whole;
    return internKey(self, { kind: TypeKeyKind.Union, value: members });
  }
  // `containsType` tests identity.
  const inNamed = pinned(new Vec<u32>());
  self.idsInUse.lend(inNamed, members.length);
  for (const u of named.all()) inNamed.add(check_Parts(self, u));
  sortPart(inNamed.room, 0, inNamed.length, (x, y) => orderOf(x, y));
  const origin2 = pinned(new Vec<u32>(64));
  for (const member of members) {
    if (!(searchBy(inNamed.all(), x => orderOf(x, member)) instanceof ThrownUsize)) continue;
    origin2.push(member);
  }
  if (named.length === 1) {
    const only = named.room[0];
    if (origin2.length === 0) return only;
  }
  if (members.length === 1) {
    const only = members[0];
    return only;
  }
  let origin: OriginKey;
  if (inNamed.length + origin2.length === members.length) {
    for (const union of named.all()) insertType(self, origin2, union);
    origin = { kind: OriginKeyKind.Union, value: origin2.all() };
  } else {
    origin = { kind: OriginKeyKind.None };
  }
  return checkerTypes(self).internKeyWith(
    { kind: TypeKeyKind.Union, value: members },
    new ProvenanceKey(
      /* alias */ null,
      origin,
      /* isEnum */ false,
      /* storedUnder */ null,
      /* isArrayLiteral */ false,
      /* isArrayPattern */ false,
      /* hasOtherInstantiation */ false,
    ),
  );
}

/** True if `addNamedUnions` adds something for `ty`. */
export function hasNamedUnions(self: Checker, ty: TypeId): boolean {
  "use inline";
  const named = pinned(new Vec<u32>(64));
  addNamedUnions(self, named, [ty]);
  return named.length !== 0;
}

/** `addNamedUnions`. `boolean` has no alias, even if an alias refers to it. */
function addNamedUnions(self: Checker, named: Pinned<Vec<TypeId>>, types: Lasting<TypeId[]>): void {
  for (const t of types) {
    if (t === TYPE_ID_BOOLEAN || !isUnion(self, t)) continue;
    const unionOrigin = checkerOrigin(self, t);
    if (unionOrigin.kind === UnionOriginKind.Union) {
      const origin = unionOrigin.value;
      if (storedAlias(self, t) === null) {
        addNamedUnions(self, named, origin);
        continue;
      }
    }
    if (!(unionOrigin.kind === UnionOriginKind.None && storedAlias(self, t) === null)) {
      if (!named.all().includes(t)) named.push(t);
    }
  }
}

/** `removeStringLiteralsMatchedByTemplateLiterals` */
function removeStringLiteralsMatchedByTemplateLiterals(self: Checker, members: Pinned<Vec<TypeId>>): void {
  const all = members.all();
  const patterns = pinned(new Vec<u32>());
  for (const item of all) {
    if (!isPatternLiteral(self, item)) continue;
    patterns.push(item);
  }
  if (patterns.length === 0) return;
  const byPrefix = patterns.length >= PATTERNS_BY_PREFIX_MIN_PATTERNS ? PatternsByPrefix.new(self, patterns.all()) : null;
  // The first and the last text of a template literal type.
  const atoms = check_Atoms(self);
  const patternsAll = patterns.all();
  const ends = pinned(new Vec<[Bytes, Bytes]>());
  ends.reserve(patternsAll.length);
  for (const item of patternsAll) {
    const data2 = data(self, item);
    let bytes: [Bytes, Bytes];
    if (data2.it.kind === TypeDataKind.Template) {
      const texts = data2.it.texts;
      bytes = [atoms.bytes(texts[0]), atoms.bytes(texts[texts.length - 1])];
    } else {
      bytes = [NOTHING, NOTHING];
    }
    ends.push(bytes);
  }
  const candidates = pinned(new Vec<u32>());
  const old = pinned(members.moved());
  members.become(new Vec<u32>(64));
  for (const m of old.all()) {
    // For a type with `TypeFlagsStringLiteral`: its value, and whether it's the plain string literal type of
    // that value.
    let value: u32;
    const data2 = data(self, m);
    let isPlain2: boolean;
    if (data2.it.kind === TypeDataKind.StringLit) {
      const value2 = data2.it.value;
      const fresh = data2.it.fresh;
      value = value2;
      isPlain2 = !fresh;
    } else if (data2.it.kind === TypeDataKind.EnumLit && data2.it.value.kind === EnumValueKind.String) {
      value = data2.it.value.value;
      isPlain2 = false;
    } else {
      members.push(m);
      continue;
    }
    const literal = stringLiteral(self, value, false);
    const text = check_Atoms(self).bytes(value);
    let matched: boolean;
    if (byPrefix !== null) {
      byPrefix.candidates(text, candidates);
      const all = candidates.all();
      let found: boolean = false;
      for (const item of all) {
        const [start, end] = ends.room[item];
        let holds: boolean = text.length >= start.length + end.length && startsWith(text, start) && endsWith(text, end);
        if (holds) {
          const pattern = patterns.room[item];
          const patternData = data(self, pattern);
          if (patternData.it.kind === TypeDataKind.Template) {
            const texts = patternData.it.texts;
            const types = patternData.it.types;
            // `isTypeMatchedByTemplateLiteralOrStringMapping`: a template literal type matches by
            // value. `isMemberOfStringMapping` requires that applying the mapping to the type
            // yields the type itself, and the mapping yields the plain literal.
            holds = isTypeMatchedByTemplateLiteralType(self, literal, texts, types, (c, s, t) => isAssignable(c, s, t));
          } else {
            holds = isPlain2 && isAssignable(self, m, pattern);
          }
        }
        if (holds) {
          found = true;
          break;
        }
      }
      matched = found;
    } else {
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, patterns.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: boolean = false;
      for (let item = from; item < end; item++) {
        // FOR SPEED: the first test in `inferFromLiteralPartsToTemplateLiteral`, which most literals fail.
        const [start, end2] = ends.room[item];
        let holds: boolean = text.length >= start.length + end2.length && startsWith(text, start) && endsWith(text, end2);
        if (holds) {
          const pattern = patterns.room[item];
          const again3 = data(self, pattern);
          if (again3.it.kind === TypeDataKind.Template) {
            const texts = again3.it.texts;
            const types = again3.it.types;
            holds = isTypeMatchedByTemplateLiteralType(self, literal, texts, types, (c, s, t) => isAssignable(c, s, t));
          } else {
            holds = isPlain2 && isAssignable(self, m, pattern);
          }
        }
        if (holds) {
          found = true;
          break;
        }
      }
      matched = found;
    }
    if (!matched) members.push(m);
  }
}

/** `isPrimitiveOrObjectOrEmptyType` */
function isPrimitiveOrObjectOrEmpty(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & (PRIMITIVE | NON_PRIMITIVE)) !== 0 || isEmptyAnonymousObjectType(self, ty);
}

/**
 * For `T & P` or `P & T`, where `T` is a type variable whose constraint consists only of primitives, `object` and
 * `{}`, and `P` is one of those, returns `T`, `P` and `T`'s constraint. `getIntersectionTypeEx` marks an
 * intersection of this form that it doesn't reduce with `ObjectFlagsIsConstrainedTypeVariable`.
 * `includesEmptyObject`: the intersected types include or included a `{}`, in which case `P` may be any type.
 */
function constrainedTypeVariable(self: Checker, a: TypeId, b: TypeId, includesEmptyObject: boolean): ConstrainedTypeVariable | null {
  let variable: u32;
  let primitive: u32;
  if (isTypeVariable(self, a)) {
    variable = a;
    primitive = b;
  } else {
    variable = b;
    primitive = a;
  }
  if (!isTypeVariable(self, variable)) return null;
  const flags = checkerFlags(self, primitive);
  // `isGenericStringLikeType`
  const isGenericStringLike = (flags & (TEMPLATE_LITERAL | STRING_MAPPING)) !== 0 && !isPatternLiteral(self, primitive);
  if (!(((flags & (PRIMITIVE | NON_PRIMITIVE)) !== 0 && !isGenericStringLike) || includesEmptyObject)) return null;
  const constraint = baseConstraintOf(self, variable);
  if (constraint === null) return null;
  const parts = check_Parts(self, constraint);
  return parts.length !== 0 && parts.every(x => isPrimitiveOrObjectOrEmpty(self, x))
    ? new ConstrainedTypeVariable(variable, primitive, constraint)
    : null;
}

/**
 * `ObjectFlagsIsConstrainedTypeVariable` of `ty`, the intersection of `a` and `b`. If no `getIntersectionTypeEx`
 * request was recorded for it, returns the flag that a request for `a & b` would set.
 */
function isConstrainedTypeVariable(self: Checker, ty: TypeId, a: TypeId, b: TypeId): boolean {
  const known = checkerTypes(self).isConstrainedTypeVariable(ty);
  if (known !== null) return known;
  const includesEmptyObject = isEmptyAnonymousObjectType(self, a) || isEmptyAnonymousObjectType(self, b);
  return constrainedTypeVariable(self, a, b, includesEmptyObject) !== null;
}

/** `removeConstrainedTypeVariables`: `T & P1 | T & P2` reduces to `T` once the `P`s cover `T`'s whole constraint. */
function removeConstrainedTypeVariables(self: Checker, members: Pinned<Vec<TypeId>>): void {
  // (member, T, P)
  const constrained = pinned(new Vec<[u32, u32, u32]>());
  for (const m of members.all()) {
    const data2 = data(self, m);
    if (data2.it.kind === TypeDataKind.Intersection) {
      const parts = data2.it.value;
      const all = parts;
      if (all.length === 2) {
        const a = all[0];
        const b = all[1];
        if (isConstrainedTypeVariable(self, m, a, b)) constrained.push(isTypeVariable(self, a) ? [m, a, b] : [m, b, a]);
      }
    }
  }
  let changed: boolean = false;
  const end = constrained.length;
  for (let i = 0; i < end; i++) {
    const variable = constrained.room[i][1];
    if (anyFrom(0, i, i2 => constrained.room[i2][1] === variable)) continue;
    const constraint = baseConstraintOf(self, variable);
    if (constraint === null) continue;
    if (
      check_Parts(self, constraint).every(x => {
        return constrained.all().some(x2 => x2[1] === variable && x2[2] === x);
      })
    ) {
      let kept = 0;
      for (let i2 = 0; i2 < members.length; i2++) {
        if (!constrained.all().some(x => x[0] === members.room[i2] && x[1] === variable)) swap(members.room, kept++, i2);
      }
      members.length = kept;
      members.push(variable);
      changed = true;
    }
  }
  if (changed) {
    sortPart(members.room, 0, members.length, (x, y) => orderOf(x, y));
    members.dedup((x, y) => x === y);
  }
}

/** Returns a union in which no member is a subtype of another. `UnionReductionSubtype` */
export function unionReduced(self: Checker, types: Lasting<TypeId[]>): TypeId {
  // `unionOfUnionTypes`. The error type is cached too, so the error is reported once.
  let key: [TypeId, TypeId] | null;
  done: {
    if (types.length === 2) {
      const a = types[0];
      const b = types[1];
      if (!isUnion(self, a) && !isUnion(self, b)) {
        key = null;
        break done;
      }
    }
    done2: {
      if (types.length === 2) {
        const a = types[0];
        const b = types[1];
        if (a < b) {
          key = [a, b];
          break done2;
        }
      }
      if (types.length === 2) {
        const a = types[0];
        const b = types[1];
        key = [b, a];
      } else {
        key = null;
      }
    }
  }
  if (key === null) return createReducedUnion(self, types);
  const key2 = key;
  const known = self.unionsOfUnionTypes.lookUp(key2);
  if (known !== undefined) {
    return known;
  }
  const before = nonCacheableMark(self);
  const union = createReducedUnion(self, types);
  const cacheableMark = nonCacheableMark(self);
  if (before[0] === cacheableMark[0] && before[1] === cacheableMark[1]) self.unionsOfUnionTypes.insert(key2, union);
  return union;
}

/** `getUnionTypeWorker` with `UnionReductionSubtype`. */
function createReducedUnion(self: Checker, types: Lasting<TypeId[]>): TypeId {
  // An existing union is left unchanged.
  if (types.length === 1) {
    const only = types[0];
    return only;
  }
  const before = nonCacheableMark(self);
  const union = checkerUnion(self, types);
  const unionData = data(self, union);
  if (unionData.it.kind !== TypeDataKind.Union) return union;
  const members = unionData.it.value;
  if (hasOnlyUnrelatedMembers(self, types, members)) {
    const cacheableMark = nonCacheableMark(self);
    if (before[0] === cacheableMark[0] && before[1] === cacheableMark[1]) {
      self.unionsWithoutSubtypes.insert(union, false);
      self.unrelatedClasses.unions.insert(union);
    }
    return union;
  }
  const members2 = pinned(vecCopied<u32>(members));
  // `removeRedundantLiteralTypes`, reduceVoidUndefined: `void` includes `undefined`.
  if (members2.all().includes(TYPE_ID_VOID)) members2.retain(m => !typeIdIsUndefined(m));
  const isReduced = members2.length !== check_Parts(self, union).length;
  // Primitives and literals were handled above.
  if (!members2.all().some(x => (checkerFlags(self, x) & STRUCTURED_OR_INSTANTIABLE) !== 0)) {
    if (!isReduced) return union;
    return unionOfNamedUnions(self, types, members2.all());
  }
  const len = members2.length;
  const actual = pinned(roomy<u32>(len));
  for (const ty of types) actual.add(check_Parts(self, ty));
  // The sort asks for a position at every comparison.
  let hashMap: Pinned<HashMap<TypeId, usize, typeof OfTypesTypeId>> | null;
  if (actual.length > 64) {
    const positions = pinned(HashMap.default2<TypeId, usize, typeof OfTypesTypeId>(OfTypesTypeId));
    positions.reserve(actual.length);
    const all = actual.all();
    for (let position = 0; position < all.length; position++) {
      const ty = all[position];
      positions.findOrInsert(ty, position);
    }
    hashMap = positions;
  } else {
    hashMap = null;
  }
  const firstPositions = hashMap;
  const compare = (given: TypeId, given2: TypeId): int => {
    const order = compareTypesWithoutIds(self, given, given2);
    if (order !== 0) return order;
    const givenData = data(self, given);
    let createdByExpression: boolean;
    if (givenData.it.kind === TypeDataKind.Intersection) {
      const parts = givenData.it.value;
      const all = parts;
      let found: boolean = false;
      for (const item of all) {
        const data2 = data(self, item);
        let holds: boolean;
        matched: {
          switch (data2.it.kind) {
            case TypeDataKind.Anon:
              if (data2.it.origin.kind === OriginKind.ObjectLiteral || data2.it.origin.kind === OriginKind.WidenedLiteral) {
                holds = true;
                break matched;
              }
              break;
            case TypeDataKind.Synth:
            case TypeDataKind.ReverseMapped:
            case TypeDataKind.Fns:
            case TypeDataKind.Tuple:
              holds = true;
              break matched;
          }
          holds = false;
        }
        if (holds) {
          found = true;
          break;
        }
      }
      createdByExpression = found;
    } else {
      const again = data(self, given);
      matched: {
        switch (again.it.kind) {
          case TypeDataKind.Anon:
            if (again.it.origin.kind === OriginKind.ObjectLiteral || again.it.origin.kind === OriginKind.WidenedLiteral) {
              createdByExpression = true;
              break matched;
            }
            break;
          case TypeDataKind.Synth:
          case TypeDataKind.ReverseMapped:
          case TypeDataKind.Fns:
          case TypeDataKind.Tuple:
            createdByExpression = true;
            break matched;
        }
        createdByExpression = false;
      }
    }
    let x: usize | null;
    if (createdByExpression) {
      if (firstPositions !== null) {
        x = firstPositions.getOr(given, USIZE_MAX);
      } else {
        const all = actual.all();
        x = positionFrom(0, all.length, i => all[i] === given) ?? USIZE_MAX;
      }
    } else {
      x = null;
    }
    const x2 = x;
    // `removeSubtypes` iterates over the members from last to first in `CompareTypes` order, so that order decides
    // which of two mutual subtypes is removed. Where it falls back to ids, declared types stay in id order, which
    // is how `members` has them, and come before types created by expressions, which keep the order they were
    // passed in.
    const again = data(self, given2);
    let createdByExpression3: boolean;
    if (again.it.kind === TypeDataKind.Intersection) {
      const parts = again.it.value;
      // `{ ...t, a: 1 }`
      const all = parts;
      let found: boolean = false;
      for (const item of all) {
        const data2 = data(self, item);
        let holds: boolean;
        matched: {
          switch (data2.it.kind) {
            case TypeDataKind.Anon:
              if (data2.it.origin.kind === OriginKind.ObjectLiteral || data2.it.origin.kind === OriginKind.WidenedLiteral) {
                holds = true;
                break matched;
              }
              break;
            case TypeDataKind.Synth:
            case TypeDataKind.ReverseMapped:
            case TypeDataKind.Fns:
            case TypeDataKind.Tuple:
              holds = true;
              break matched;
          }
          holds = false;
        }
        if (holds) {
          found = true;
          break;
        }
      }
      createdByExpression3 = found;
    } else {
      const again2 = data(self, given2);
      matched: {
        switch (again2.it.kind) {
          case TypeDataKind.Anon:
            if (again2.it.origin.kind === OriginKind.ObjectLiteral || again2.it.origin.kind === OriginKind.WidenedLiteral) {
              createdByExpression3 = true;
              break matched;
            }
            break;
          case TypeDataKind.Synth:
          case TypeDataKind.ReverseMapped:
          case TypeDataKind.Fns:
          case TypeDataKind.Tuple:
            createdByExpression3 = true;
            break matched;
        }
        createdByExpression3 = false;
      }
    }
    let x3: usize | null;
    if (createdByExpression3) {
      if (firstPositions !== null) {
        x3 = firstPositions.getOr(given2, USIZE_MAX);
      } else {
        const all = actual.all();
        x3 = positionFrom(0, all.length, i => all[i] === given2) ?? USIZE_MAX;
      }
    } else {
      x3 = null;
    }
    return orderOfOptions(x2, x3, (x, y) => orderOf(x, y));
  };
  const room = pinned(new Vec<u32>());
  mergeSortBy<TypeId>(members2.all(), compare, room);
  // hasEmptyObject: next to an empty object type, primitives are candidates for removal too. `{} | 0` is `{}`.
  const hasEmptyObject = members2.all().some(x => x === TYPE_ID_EMPTY_OBJECT || (isObjectType(self, x) && isEmptyObjectType(self, x)));
  // Two members of a union that came out of here whole were compared then, and neither was removed.
  let best: u32 | null = null;
  let top: usize | null = null;
  for (const type2 of types) {
    const finish = self.unionsWithoutSubtypes.find(type2);
    if (!(finish !== null && (self.unionsWithoutSubtypes.rows.values.room[finish] || !hasEmptyObject))) continue;
    const key = check_Parts(self, type2).length;
    if (top === null || orderOf(key, top) >= 0) {
      best = type2;
      top = key;
    }
  }
  let wasCompared: Pinned<Vec<boolean>>;
  if (best !== null) {
    const reducedBeforeParts = check_Parts(self, best);
    const set = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
    for (const value of reducedBeforeParts) set.insert(value);
    const all = members2.all();
    const vec = pinned(new Vec<boolean>());
    vec.reserve(all.length);
    for (const item of all) {
      vec.push(set.has(item));
    }
    wasCompared = vec;
  } else {
    wasCompared = vecOf(filled(len, false));
  }
  // `x = new A(); .. x = new B(); ..`: each join adds a member to the union of the join before, and whoever goes through
  // all the pairs of that union again to find that they were compared takes the cube of the number of joins.
  const notCompared = pinned(new Vec<usize>());
  for (let item = 0; item < len; item++) {
    if (!!wasCompared.room[item]) continue;
    notCompared.push(item);
  }
  const literals = pinned(literalsOfUnion(self, members2.all()));
  // The places of the members that are removed here, descending: the members are gone through from the last.
  const removedPlaces = pinned(new Vec<usize>());
  const unitsBehindResults = pinned(
    new UnitsBehindResults(new Vec<[Pinned<Vec<Sym | null>>, u32]>(), vecOf(filled(len, [UNITS_BEHIND_RESULTS_NOT_ASKED, TYPE_ID_NEVER]))),
  );
  const keep = pinned(vecOf(filled(len, true)));
  let count: usize = 0;
  for (let i = len - 1; i >= 0; i--) {
    const source = members2.room[i];
    const sourceFlags = checkerFlags(self, source);
    if (!hasEmptyObject && (sourceFlags & STRUCTURED_OR_INSTANTIABLE) === 0) continue;
    // A type parameter whose constraint is a union may be a subtype of the other members
    // combined without being a subtype of any single one.
    if ((sourceFlags & TYPE_PARAMETER) !== 0) {
      const constraint = baseConstraint(self, source);
      if (isUnion(self, constraint)) {
        const others = pinned(new Vec<u32>());
        for (let item = 0; item < len; item++) {
          if (!(item !== i && keep.room[item])) continue;
          others.push(members2.room[item]);
        }
        const rest = checkerUnion(self, others.all());
        if (isStrictSubtype(self, source, rest)) {
          keep.room[i] = false;
          removedPlaces.push(i);
        }
        continue;
      }
    }
    // The first property with a unit type. Members that differ in it don't need a comparison.
    const keyProperty = (sourceFlags & HAS_PROPERTIES) !== 0 ? firstUnitProperty(self, source) : null;
    let next: usize = 0;
    // The members that this one is held against. Every other member counts, and nothing else is done for it: it was
    // compared with this one earlier, or it is a literal that requires a name that this literal lacks.
    let notCompared2 = notCompared.all();
    const heldAgainst = wasCompared.room[i] ? null : literals.heldAgainst(i);
    const passesOverSome = wasCompared.room[i] || heldAgainst !== null;
    while (next < len) {
      if (passesOverSome) {
        let stop: usize | null;
        if (heldAgainst !== null) {
          stop = heldAgainst.next();
        } else {
          const left = notCompared2;
          if (left.length > 0) notCompared2 = subarray(left, 1);
          stop = left.length > 0 ? left[0] : null;
        }
        const stop2 = stop ?? len;
        const removed =
          partitionPoint(removedPlaces.room, 0, removedPlaces.length, given => given >= next) -
          partitionPoint(removedPlaces.room, 0, removedPlaces.length, given => given >= stop2);
        const passed = stop2 - next - removed - bitOf(next <= i && i < stop2);
        if (count <= 0x186a0 && 0x186a0 < count + passed && Math.trunc(0x186a0 / (len - i)) * len > 0xf4240) {
          errorAtCurrentNode(self, 2590);
          return TYPE_ID_ERROR;
        }
        count += passed;
        next = stop2;
        if (next === len) break;
      }
      const j = next;
      next++;
      if (i === j || !keep.room[j]) continue;
      const target = members2.room[j];
      // At this rate the total would exceed a million comparisons. That's too complex to represent, so the
      // result is the error type.
      if (count === 0x186a0 && Math.trunc(count / (len - i)) * len > 0xf4240) {
        errorAtCurrentNode(self, 2590);
        return TYPE_ID_ERROR;
      }
      count++;
      self.unionMembersCompared = wrapU64(self.unionMembersCompared + 1n);
      if (unitsBehindResults.areKnownToDiffer(i, j)) continue;
      if (keyProperty !== null) {
        const [name, unit] = keyProperty;
        if ((checkerFlags(self, target) & HAS_PROPERTIES) !== 0) {
          const other = typeOfProperty(self, target, name);
          if (other !== null && isUnit(self, other) && withFreshness(self, other, false) !== unit) continue;
        }
      }
      // A literal is no subtype of one that requires a name that it lacks. That costs a hundredth of the comparison.
      if (literals.lacksRequiredProperty(i, j)) continue;
      // `emptyObjectType`, which has no symbol, isn't removed in favor of an empty type that has one.
      if (source === TYPE_ID_EMPTY_OBJECT || isUnknownEmptyObject(self, source)) {
        const targetData = data(self, target);
        const holds =
          targetData.it.kind === TypeDataKind.Anon
            ? true
            : targetData.it.kind === TypeDataKind.Synth
              ? shapeHasSymbol(targetData.it.value)
              : false;
        if (holds && isEmptyAnonymousObjectType(self, target)) continue;
      }
      // An object type is never a subtype of a primitive.
      if ((sourceFlags & OBJECT) !== 0 && isPrimitive(self, target)) continue;
      // A class type is removed only in favor of a class it derives from, regardless of
      // structural similarity. That is asked first: it costs a hundredth of the comparison.
      if (isClassInstance(self, source) && isClassInstance(self, target) && !self.isTypeDerivedFrom(source, target)) continue;
      if (keyProperty === null) {
        lookForUnitBehindResults(self, unitsBehindResults, members2.all(), i);
        lookForUnitBehindResults(self, unitsBehindResults, members2.all(), j);
        if (unitsBehindResults.areKnownToDiffer(i, j)) continue;
      }
      if (isStrictSubtype(self, source, target)) {
        keep.room[i] = false;
        removedPlaces.push(i);
        break;
      }
    }
  }
  const all = keep.all();
  let count2 = 0;
  for (const item of all) {
    if (!item) continue;
    count2++;
  }
  let reduced: TypeId;
  if (!isReduced && count2 === len) {
    reduced = union;
  } else {
    const all = members2.all();
    const keepAll = keep.all();
    const count = Math.min(all.length, keepAll.length);
    const kept = pinned(new Vec<u32>(64));
    for (let i = 0; i < count; i++) {
      const item = all[i];
      const k = keepAll[i];
      if (!k) continue;
      kept.push(item);
    }
    reduced = unionOfTypeSet(self, types, kept, false, FIRST_REQUEST_NONE);
  }
  // A named union that has all the members that are left is the result as it is, with the members that were removed.
  const cacheableMark = nonCacheableMark(self);
  if (before[0] === cacheableMark[0] && before[1] === cacheableMark[1] && check_Parts(self, reduced).length === count2) {
    self.unionsWithoutSubtypes.insert(reduced, hasEmptyObject);
    if (!hasEmptyObject && joinUnrelatedClasses(self, check_Parts(self, reduced))) self.unrelatedClasses.unions.insert(reduced);
  }
  return reduced;
}

const HAS_PROPERTIES: u32 = OBJECT | TF_INTERSECTION | INSTANTIABLE_NON_PRIMITIVE;

/**
 * True if the members of the union of `types`, `members`, are primitives and classes none of which stands above another
 * (`UnrelatedClasses`): `removeSubtypes` removes none of them.
 */
function hasOnlyUnrelatedMembers(self: Checker, types: Lasting<TypeId[]>, members: Lasting<TypeId[]>): boolean {
  // A union that came out of `removeSubtypes` whole and wasn't noted then has a member of another kind.
  if (hasTooManyPairs(self, members)) return false;
  let found: boolean = false;
  for (const type2 of types) {
    if (self.unionsWithoutSubtypes.has(type2)) {
      if (!self.unrelatedClasses.unions.has(type2)) {
        found = true;
        break;
      }
    }
  }
  if (found) return false;
  // One more class beside members that are known to be such. A primitive may be the `undefined` that `void` includes.
  if (types.length === 2) {
    const whole = types[0];
    const added = types[1];
    if (self.unrelatedClasses.unions.has(whole) && (checkerFlags(self, added) & OBJECT) !== 0) return joinUnrelatedClasses(self, [added]);
  }
  if (types.length === 2) {
    const added = types[0];
    const whole = types[1];
    if (self.unrelatedClasses.unions.has(whole) && (checkerFlags(self, added) & OBJECT) !== 0) return joinUnrelatedClasses(self, [added]);
  }
  return joinUnrelatedClasses(self, members);
}

/**
 * Error 2590 of `removeSubtypes`, where it removes nothing and there's no empty object type: every member that isn't a
 * primitive, from the last to the first, is compared with all the others.
 */
function hasTooManyPairs(self: Checker, members: Lasting<TypeId[]>): boolean {
  const len = members.length;
  if (len * len <= 0x186a0) return false;
  // The one in whose turn the count reaches 100,000.
  const turn = Math.trunc(0x186a0 / (len - 1)) + 1;
  let count = 0;
  for (const member of members) {
    if ((checkerFlags(self, member) & STRUCTURED_OR_INSTANTIABLE) === 0) continue;
    count++;
  }
  return turn <= count && Math.trunc(0x186a0 / turn) * len > 0xf4240;
}

/**
 * True if each of `members` is a primitive or the instance type of one of `UnrelatedClasses.classes`, which those that
 * can join. What it resolves on the way is what `removeSubtypes` resolves first for such members, in the same order:
 * whether one is empty, from the first on, then the first unit property, from the last back.
 */
function joinUnrelatedClasses(self: Checker, members: Lasting<TypeId[]>): boolean {
  const joining = pinned(new Vec<[u32, Sym]>(64));
  let hasVoid: boolean = false;
  let hasUndefined: boolean = false;
  let hasClass: boolean = false;
  for (const member of members) {
    if (isPrimitive(self, member) && (checkerFlags(self, member) & STRUCTURED_OR_INSTANTIABLE) === 0) {
      hasVoid ||= member === TYPE_ID_VOID;
      hasUndefined ||= typeIdIsUndefined(member);
      continue;
    }
    const memberData = data(self, member);
    if (!(memberData.it.kind === TypeDataKind.Ref && memberData.it.args.kind === TypeArgumentsKind.Given)) return false;
    const target = memberData.it.target;
    const args = memberData.it.args.value;
    if (args.length !== 0) return false;
    hasClass = true;
    if (self.unrelatedClasses.classes.has(target)) continue;
    // Every object type derives from the global `Object`, and every function type from `Function`.
    let flags2: boolean = (self.files.flags(target) & SYM_FLAGS_CLASS) === 0;
    if (!flags2) {
      flags2 = self.unrelatedClasses.above.has(target);
    }
    if (flags2 || isReferenceToGlobal(self, member, KNOWN_Object, 0) || isReferenceToGlobal(self, member, KNOWN_Function, 0)) return false;
    joining.push([member, target]);
  }
  // `void` includes `undefined`. Primitives alone are nothing to remember.
  if ((hasVoid && hasUndefined) || !hasClass) return false;
  const before = nonCacheableMark(self);
  if (joining.all().some(x => isEmptyObjectType(self, x[0]))) return false;
  // All that stands above those that join. Only what is stored is final.
  const above = pinned(new Vec<Sym>());
  const listed = pinned(HashSet.default2<Sym, typeof OfSym>(OfSym));
  let visited: usize = 0;
  let left = joining.all();
  for (;;) {
    let found: Sym | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      found = left2[0][1];
      break;
    }
    let sym: Sym | null;
    if (found !== null) {
      sym = found;
    } else {
      visited++;
      const at = visited - 1;
      sym = at < above.length ? above.room[at] : null;
    }
    if (sym === null) break;
    const bases = self.p.baseTypes.get(self.task, sym);
    if (bases === null) return false;
    for (const base of bases) {
      const baseData = data(self, base);
      if (baseData.it.kind !== TypeDataKind.Ref) return false;
      const base2 = baseData.it.target;
      if (self.unrelatedClasses.classes.has(base2)) return false;
      if (listed.insert(base2)) above.push(base2);
    }
  }
  const found = joining.all().some(item => listed.has(item[1]));
  if (found) return false;
  const syms = joining.all();
  let holds: boolean = false;
  for (let i = syms.length - 1; i >= 0; i--) {
    if (firstUnitProperty(self, syms[i][0]) !== null) {
      holds = true;
      break;
    }
  }
  if (holds) return false;
  const cacheableMark = nonCacheableMark(self);
  if (!(before[0] === cacheableMark[0] && before[1] === cacheableMark[1])) return false;
  const joiningSyms = joining.all();
  for (const [, value] of joiningSyms) self.unrelatedClasses.classes.insert(value);
  self.unrelatedClasses.above.extend2Vec(above);
  return true;
}

/**
 * `removeSubtypes`, keyProperty: returns the first property of `ty` whose type is a unit type, and that type.
 * Resolves the types of the preceding properties on the way, like `removeSubtypes`.
 */
function firstUnitProperty(self: Checker, ty: TypeId): [SemaAtom, TypeId] | null {
  // `getPropertiesOfType`
  const apparent = reducedApparentType(self, ty);
  const apparent2 = isUnion(self, apparent) ? unionAsObject(self, apparent) : apparent;
  if (self.classMembersByName.isOn) {
    const found = firstUnitPropertyOfUnlistedClass(self, apparent2);
    if (found !== undefined) return found;
  }
  const members2 = checkerMembers(self, apparent2);
  if (members2 === null) return null;
  for (const prop of members2.resolved.shape.props) {
    const propType = typeOfProp(self, prop, members2.mapper);
    if (isUnit(self, propType)) return [prop.name, withFreshness(self, propType, false)];
  }
  return null;
}

/**
 * Reads what is resolved and resolves nothing, so that nothing is resolved earlier than the comparison would, or
 * that it never would. A member with something unresolved on its way is looked at again at its next comparison.
 */
function lookForUnitBehindResults(self: Checker, units: Pinned<UnitsBehindResults>, members: Lasting<TypeId[]>, place: usize): void {
  if (units.ofMembers.room[place][0] !== UNITS_BEHIND_RESULTS_NOT_ASKED) return;
  const steps = pinned(new Vec<Sym | null>(64));
  const passed = pinned(new Vec<u32>(64));
  let at: TypeId = members[place];
  let hasPassedSignature: boolean = false;
  for (;;) {
    // Two instantiations of one alias are related by the variances of the alias, whatever they hold.
    const alias = aliasOfType(self, at);
    const isMadeWithArguments = alias !== null && alias[1].length !== 0;
    const x = at;
    if (passed.all().includes(x) || !isObjectType(self, at) || isMadeWithArguments) {
      units.ofMembers.room[place] = [UNITS_BEHIND_RESULTS_NO_WAY, TYPE_ID_NEVER];
      return;
    }
    passed.push(at);
    const data2 = data(self, at);
    if (data2.it.kind === TypeDataKind.Ref) {
      const target = data2.it.target;
      const declared = declaredType(self, target);
      const x = typeArguments(self, declared).length;
      if (x === 0) break;
      if (x !== 1) {
        // By the variances of them all.
        units.ofMembers.room[place] = [UNITS_BEHIND_RESULTS_NO_WAY, TYPE_ID_NEVER];
        return;
      }
      const variances = self.p.variances.get(self.task, target);
      if (variances === null) return;
      const all = typeArguments(self, at);
      if (!(all.length > 0 && variances.length === 1 && variances[0] === COVARIANT)) {
        units.ofMembers.room[place] = [UNITS_BEHIND_RESULTS_NO_WAY, TYPE_ID_NEVER];
        return;
      }
      const argument = all[0];
      steps.push(target);
      at = argument;
      continue;
    }
    if (resolvedMembers(self, at) === null) return;
    const signature = singleCallSignature(self, at);
    if (signature === null) break;
    // Without parameters the comparison of two such signatures gets as far as their results.
    const sig = checkerTypes(self).sig(signature);
    let hasOnlyResult: boolean;
    if (sig.kind === SigDataKind.Decl) {
      const { file, func, mapper } = sig;
      const declaration = checkerHir(self, file).fns[func];
      hasOnlyResult = mapper === MAPPER_ID_IDENTITY && declaration.params.isEmpty() && declaration.typeParams.isEmpty();
      if (hasOnlyResult) {
        const old = hasPassedSignature;
        hasPassedSignature = true;
        hasOnlyResult = !old;
      }
    } else {
      hasOnlyResult = false;
    }
    if (!hasOnlyResult) {
      units.ofMembers.room[place] = [UNITS_BEHIND_RESULTS_NO_WAY, TYPE_ID_NEVER];
      return;
    }
    const result = cachedReturnType(self, signature);
    if (result === null) return;
    steps.push(null);
    at = result;
  }
  if (steps.length === 0) {
    units.ofMembers.room[place] = [UNITS_BEHIND_RESULTS_NO_WAY, TYPE_ID_NEVER];
    return;
  }
  const properties = resolvedMembers(self, at);
  if (properties === null) return;
  units.ofMembers.room[place] = [UNITS_BEHIND_RESULTS_NO_WAY, TYPE_ID_NEVER];
  if (properties.mapper !== MAPPER_ID_IDENTITY) return;
  for (const prop of properties.resolved.shape.props) {
    const source = prop.source;
    if (prop.mapper !== MAPPER_ID_IDENTITY) return;
    let resolved: TypeId | null;
    if (source.kind === PropSourceKind.Type) {
      resolved = source.value;
    } else if (source.kind === PropSourceKind.Symbol) {
      const symbol = source.value;
      resolved = self.p.symbolTypes.get(self.task, symbol);
    } else {
      return;
    }
    if (resolved === null) {
      units.ofMembers.room[place] = [UNITS_BEHIND_RESULTS_NOT_ASKED, units.ofMembers.room[place][1]];
      return;
    }
    // A member of an enum is a subtype of the literal of its value, and `undefined` of everything without `strictNullChecks`.
    const isToldApart = isUnit(self, resolved) && (checkerFlags(self, resolved) & (ENUM | ENUM_LITERAL | NULLABLE)) === 0;
    if (!isToldApart || (prop.flags & PROP_FLAGS_OPTIONAL) !== 0) continue;
    const way = prop.name;
    const syms = units.ways.all();
    const x = positionFrom(0, syms.length, i => {
      const sym = syms[i];
      return (
        isSameList<Sym | null>(sym[0].all(), steps.all(), (x, y) => (x === null || y === null ? x === null && y === null : x.equals(y))) &&
        sym[1] === way
      );
    });
    let number2: usize;
    if (x !== null) {
      number2 = x;
    } else {
      units.ways.push([steps, way]);
      number2 = units.ways.length - 1;
    }
    const next = number2 >>> 0;
    const nextWithFreshness = withFreshness(self, resolved, false);
    units.ofMembers.room[place] = [next, nextWithFreshness];
    return;
  }
}

function isClassInstance(self: Checker, ty: TypeId): boolean {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Ref) {
    const target = tyData.it.target;
    return (self.files.flags(target) & SYM_FLAGS_CLASS) !== 0;
  }
  if (tyData.it.kind === TypeDataKind.Synth) {
    const shape = tyData.it.value;
    return shape.constructedBy !== null;
  }
  return false;
}

/** The result of `filter` for the union `ty` of `members`, of which `kept` remain. */
function filteredUnion(self: Checker, ty: TypeId, members: Lasting<TypeId[]>, kept: Lasting<TypeId[]>): TypeId {
  "use noinline";
  if (kept.length === 0) return TYPE_ID_NEVER;
  if (kept.length === 1) {
    const only = kept[0];
    return only;
  }
  // Keeps what remains of a denormalized origin, unless a member inside one of its unions was
  // removed.
  let newOrigin: OriginKey = { kind: OriginKeyKind.None };
  const unionOrigin = checkerOrigin(self, ty);
  let left: Pinned<Vec<u32>>;
  if (unionOrigin.kind === UnionOriginKind.Union) {
    const origin = unionOrigin.value;
    const all = pinned(new Vec<u32>());
    for (const item of origin) {
      if (!(isUnion(self, item) || kept.includes(item))) continue;
      all.push(item);
    }
    left = all;
    if (origin.length - left.length === members.length - kept.length) {
      if (left.length === 1) {
        const only = left.room[0];
        return only;
      }
      newOrigin = { kind: OriginKeyKind.Union, value: left.all() } as OriginKey;
    }
  }
  // `ObjectFlagsPrimitiveUnion` is forwarded.
  const firstRequest = isPrimitiveUnion(self, ty) ? FIRST_REQUEST_NONE : FIRST_REQUEST_WITHOUT_PRIMITIVE_UNION;
  const types = checkerTypes(self);
  const union = types.asFirstRequest(firstRequest, () =>
    types.internKeyWith(
      { kind: TypeKeyKind.Union, value: kept },
      new ProvenanceKey(
        /* alias */ null,
        newOrigin,
        /* isEnum */ false,
        /* storedUnder */ null,
        /* isArrayLiteral */ false,
        /* isArrayPattern */ false,
        /* hasOtherInstantiation */ false,
      ),
    ),
  );
  if (hasOnlyUnrelatedClasses(self, ty)) self.unrelatedClasses.unions.insert(union);
  return union;
}

/** True if `union` is one of `UnrelatedClasses.unions`. */
export function hasOnlyUnrelatedClasses(self: Checker, union: TypeId): boolean {
  return self.unrelatedClasses.unions.has(union);
}

/**
 * `filterType` for a union that has grown by a member: `soFar` is its result for `growth.from`, and `keepsAdded`
 * what the filter says of the new member. What it returns has grown by that member too.
 */
export function filterGrownUnion(self: Checker, ty: TypeId, growth: Growth, soFar: TypeId, keepsAdded: boolean): TypeId | null {
  if (checkerOrigin(self, ty).kind !== UnionOriginKind.None) return null;
  const keptSoFar: Lasting<TypeId[]> = typeIdIsNever(soFar) ? [] : check_Parts(self, soFar);
  if (!keepsAdded) return filteredUnion(self, ty, check_Parts(self, ty), keptSoFar);
  if (soFar === growth.from) return ty;
  // How many of the members in front of the new one were kept.
  let at: usize = 0;
  const all = check_Parts(self, growth.from);
  const to = growth.at;
  for (let i = 0; i < to; i++) {
    const member = all[i];
    at += bitOf(at < keptSoFar.length && keptSoFar[at] === member);
  }
  const kept = pinned(roomy<u32>(keptSoFar.length + 1));
  kept.add(subarray(keptSoFar, 0, at));
  kept.push(growth.added);
  kept.add(subarray(keptSoFar, at));
  const union = filteredUnion(self, ty, check_Parts(self, ty), kept.all());
  if (keptSoFar.length >= 2) {
    const added = growth.added;
    self.grownUnions.insert(union, new Growth(soFar, added, at));
  }
  return union;
}

export function growthOf(self: Checker, union: TypeId): Growth | null {
  return self.grownUnions.get(union);
}

/** `filterType` */
export function filter(self: Checker, ty: TypeId, keep: (a: Checker, b: TypeId) => boolean): TypeId {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Union) {
    const members = tyData.it.value;
    const all = members;
    const firstOut = positionFrom(0, all.length, i => {
      const m = all[i];
      return !keep(self, m);
    });
    if (firstOut === null) return ty;
    const kept = pinned(new Vec<u32>(64));
    const mark = self.idsInUse.lend(kept, members.length);
    kept.add(subarray(members, 0, firstOut));
    const all2 = members;
    const from = firstOut + 1;
    for (let i = from; i < all2.length; i++) {
      const m = all2[i];
      if (keep(self, m)) kept.push(m);
    }
    const filtered = filteredUnion(self, ty, members, kept.all());
    self.idsInUse.release(mark);
    return filtered;
  }
  if (
    tyData.it.kind === TypeDataKind.Intrinsic &&
    (tyData.it.value === Intrinsic.Never ||
      tyData.it.value === Intrinsic.SilentNever ||
      tyData.it.value === Intrinsic.UnreachableNever ||
      tyData.it.value === Intrinsic.ImplicitNever ||
      tyData.it.value === Intrinsic.UniqueLiteral)
  )
    return ty;
  if (keep(self, ty)) return ty;
  return TYPE_ID_NEVER;
}

/** `mapType` */
export function mapType(self: Checker, ty: TypeId, f: (a: Checker, b: TypeId) => TypeId): TypeId {
  return mapTypeEx(self, ty, f, false);
}

/** `mapTypeWithAlias` */
export function mapTypeWithAlias(
  self: Checker,
  ty: TypeId,
  f: (a: Checker, b: TypeId) => TypeId,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId {
  const it = data(self, ty).it;
  if (it.kind === TypeDataKind.Union) {
    const members = it.value;
    if (alias !== null) {
      const mapped = pinned(new Vec<u32>(64));
      for (const member of members) mapped.push(f(self, member));
      return unionWithAlias(self, mapped.all(), alias);
    }
  }
  return mapType(self, ty, f);
}

/** `mapTypeEx` with `noReductions`: `any`, `unknown` and literals next to their base type stay members. */
export function mapTypeUnreduced(self: Checker, ty: TypeId, f: (a: Checker, b: TypeId) => TypeId): TypeId {
  return mapTypeEx(self, ty, f, true);
}

function mappedUnion(self: Checker, ty: TypeId, types: Lasting<TypeId[]>, mapped: Lasting<TypeId[]>, noReductions: boolean): TypeId {
  "use noinline";
  if (isSameList(mapped, types, (x, y) => x === y)) return ty;
  if (noReductions) return unionUnreduced(self, mapped);
  return checkerUnion(self, mapped);
}

/** `mapTypeEx` */
function mapTypeEx(self: Checker, ty: TypeId, f: (a: Checker, b: TypeId) => TypeId, noReductions: boolean): TypeId {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Union) {
    const members = tyData.it.value;
    const origin = checkerOrigin(self, ty);
    const mayHoldUnions = origin.kind === UnionOriginKind.Union;
    const typeIds = origin.kind === UnionOriginKind.Union ? origin.value : members;
    const mapped = pinned(new Vec<u32>(64));
    const mark = self.idsInUse.lend(mapped, typeIds.length);
    for (const s of typeIds) mapped.push(mayHoldUnions && isUnion(self, s) ? mapTypeEx(self, s, f, noReductions) : f(self, s));
    const union = mappedUnion(self, ty, typeIds, mapped.all(), noReductions);
    self.idsInUse.release(mark);
    return union;
  }
  if (
    tyData.it.kind === TypeDataKind.Intrinsic &&
    (tyData.it.value === Intrinsic.Never ||
      tyData.it.value === Intrinsic.SilentNever ||
      tyData.it.value === Intrinsic.UnreachableNever ||
      tyData.it.value === Intrinsic.ImplicitNever ||
      tyData.it.value === Intrinsic.UniqueLiteral)
  )
    return ty;
  return f(self, ty);
}

/** `isPatternLiteralPlaceholderType` */
export function isPatternLiteralPlaceholder(self: Checker, ty: TypeId): boolean {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Intersection) {
    const parts = tyData.it.value;
    // At least one placeholder, plus object types that only tag it.
    let seenPlaceholder: boolean = false;
    for (const part of parts) {
      const flags = checkerFlags(self, part);
      if ((flags & (LITERAL | NULLABLE)) !== 0 || isPatternLiteralPlaceholder(self, part)) seenPlaceholder = true;
      else if ((flags & OBJECT) === 0) return false;
    }
    return seenPlaceholder;
  }
  return hasAnyFlag(self, ty) || ty === TYPE_ID_STRING || ty === TYPE_ID_NUMBER || ty === TYPE_ID_BIGINT || isPatternLiteral(self, ty);
}

/**
 * True for a template literal or string mapping type with no generic part, like `a${string}` or
 * `Uppercase<string>`. `isPatternLiteralType`
 */
export function isPatternLiteral(self: Checker, ty: TypeId): boolean {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Template) {
    const types = tyData.it.types;
    return types.every(x => isPatternLiteralPlaceholder(self, x));
  }
  if (tyData.it.kind === TypeDataKind.StringMapping) return isPatternLiteralPlaceholder(self, tyData.it.ty);
  return false;
}

/** `A & B & ...` */
export function intersection(self: Checker, types: Lasting<TypeId[]>): TypeId {
  return intersectionEx(self, types, false, null);
}

/** Like `intersection`, but `T & P` isn't reduced using `T`'s constraint. `IntersectionFlagsNoConstraintReduction` */
export function intersectionWithoutConstraintReduction(self: Checker, types: Lasting<TypeId[]>): TypeId {
  return intersectionEx(self, types, true, null);
}

/**
 * `addTypesToIntersection`, `addTypeToIntersection`. Preserves the order, which matters for overloads, and only
 * removes duplicates. Returns `found` plus what the types add.
 */
function addTypesToIntersection<IS_LONG extends Exact<boolean>>(
  self: Checker,
  set: Pinned<Vec<TypeId>>,
  members: Pinned<HashSet<TypeId, typeof OfTypesTypeId>>,
  found: MembersByFlags,
  types: Lasting<TypeId[]>,
  isLong: IS_LONG,
): MembersByFlags {
  for (const ty of types) {
    const ty2 = regular(self, ty);
    const data2 = data(self, ty2);
    if (data2.it.kind === TypeDataKind.Intersection) {
      const inner = data2.it.value;
      let membersByFlags: MembersByFlags;
      if (isLong) {
        membersByFlags = addTypesToIntersection(self, set, members, found, inner, true);
      } else if (inner.length > 16) {
        members.places.clear();
        members.all.length = 0;
        for (const value of set.all()) members.insert(value);
        membersByFlags = addTypesToIntersection(self, set, members, found, inner, true);
      } else {
        membersByFlags = addTypesToIntersection(self, set, members, found, inner, false);
      }
      found = membersByFlags;
      continue;
    }
    // Only the first of the types that count as `{}` is added.
    if (isEmptyAnonymousObjectType(self, ty2)) {
      if ((found.includes & INCLUDES_EMPTY_OBJECT) === 0) {
        found = found.withIncludes((found.includes | INCLUDES_EMPTY_OBJECT) >>> 0);
        set.push(ty2);
      }
      continue;
    }
    const flags = checkerFlags(self, ty2);
    const one = MembersByFlags.of(ty2, flags);
    if ((flags & (ANY | UNKNOWN)) !== 0) {
      if (ty2 === TYPE_ID_BLANK) found = found.withIncludes((found.includes | INCLUDES_UNRESOLVED) >>> 0);
      if (isErrorType(self, ty2)) found = found.withIncludes((found.includes | INCLUDES_ERROR) >>> 0);
      if (ty2 === TYPE_ID_WILDCARD) found = found.withIncludes((found.includes | INCLUDES_WILDCARD) >>> 0);
    } else if (self.p.files.options.strictNullChecks || (flags & NULLABLE) === 0) {
      const member = one.unit ?? ty2;
      if (member !== ty2) found = found.withIncludes((found.includes | INCLUDES_MISSING_TYPE) >>> 0);
      const isNew = isLong ? members.insert(member) : !set.all().includes(member);
      if (isNew) set.push(member);
      found = found.add(one);
      continue;
    }
    found = found.withIncludes((found.includes | one.includes) >>> 0);
  }
  return found;
}

/** `getIntersectionTypeEx`, with an alias. */
export function intersectionWithAlias(self: Checker, types: Lasting<TypeId[]>, alias: [Sym, Lasting<TypeId[]>] | null): TypeId {
  return intersectionEx(self, types, false, alias);
}

/** `getUnionTypeEx`, with an alias. */
export function unionWithAlias(self: Checker, types: Lasting<TypeId[]>, alias: [Sym, Lasting<TypeId[]>] | null): TypeId {
  return unionExWithAlias(self, types, true, alias);
}

/** `unionEx`, with an alias. */
function unionExWithAlias(
  self: Checker,
  types: Lasting<TypeId[]>,
  mergeConstrained: boolean,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId {
  if (types.length === 1) {
    const only = types[0];
    return only;
  }
  if (alias === null) return unionEx(self, types, mergeConstrained);
  const [alias2, typeArguments] = alias;
  const call = pinned(new UnionArguments({ kind: ReductionKind.Literal, mergeConstrained }, types, [alias2, typeArguments]));
  const hash = types.length !== 0 ? call.hash() : null;
  if (hash !== null) {
    const known = self.unionCalls.get(hash, call);
    if (known !== null) return known;
  }
  const [union, isKept]: [TypeId, boolean] = createUnionWithAlias(self, call, alias2, mergeConstrained);
  if (isKept && hash !== null) self.unionCalls.put(hash, call, union);
  return union;
}

/** `unionExInspecting` with an alias. `alias` is `call`'s alias. */
function createUnionWithAlias(self: Checker, call: Pinned<UnionArguments>, alias: Sym, mergeConstrained: boolean): [TypeId, boolean] {
  const [created, inspectsMembers]: [TypeId, boolean] = unionExInspecting(self, call.types, mergeConstrained);
  if (!isUnion(self, created)) return [created, inspectsMembers];
  const union = unionTypeWithAlias(self, created, alias, call.aliasTypeArguments());
  return [union, inspectsMembers];
}

/** `getIntersectionTypeEx` */
function intersectionEx(
  self: Checker,
  types: Lasting<TypeId[]>,
  noConstraintReduction: boolean,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId {
  const set = pinned(new Vec<u32>(64));
  const mark = self.idsInUse.lend(set, types.length);
  const result = intersectionWithSet(self, types, set, noConstraintReduction, alias);
  self.idsInUse.release(mark);
  return result;
}

function intersectionWithSet(
  self: Checker,
  types: Lasting<TypeId[]>,
  set: Pinned<Vec<TypeId>>,
  noConstraintReduction: boolean,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId {
  const spare = self.spareTypeSets;
  const members = spare.length > 0 ? spare.pop() : pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
  const found = MembersByFlags.default();
  const x = types.length > 16;
  const includes = (
    x ? addTypesToIntersection(self, set, members, found, types, true) : addTypesToIntersection(self, set, members, found, types, false)
  ).includes;
  members.places.clear();
  members.all.length = 0;
  spare.push(members);
  if ((includes & NEVER) !== 0) {
    if (set.all().includes(TYPE_ID_SILENT_NEVER)) return TYPE_ID_SILENT_NEVER;
    return TYPE_ID_NEVER;
  }
  if ((includes & INCLUDES_UNRESOLVED) !== 0) return TYPE_ID_BLANK;
  const strict = self.p.files.options.strictNullChecks;
  if (hasDisjointDomains(includes, strict)) return TYPE_ID_NEVER;
  if (
    (includes & (TEMPLATE_LITERAL | STRING_MAPPING)) !== 0 &&
    (includes & STRING_LITERAL) !== 0 &&
    !extractRedundantTemplateLiterals(self, set)
  )
    return TYPE_ID_NEVER;
  if ((includes & ANY) !== 0) {
    if ((includes & INCLUDES_WILDCARD) !== 0) return TYPE_ID_WILDCARD;
    if ((includes & INCLUDES_ERROR) !== 0) return TYPE_ID_ERROR;
    return TYPE_ID_ANY;
  }
  // Without strictNullChecks, null and undefined weren't added to the set, and the intersection reduces to them.
  if (!strict && (includes & NULLABLE) !== 0) {
    if ((includes & INCLUDES_EMPTY_OBJECT) !== 0) return TYPE_ID_NEVER;
    if ((includes & UNDEFINED) !== 0) return TYPE_ID_UNDEFINED;
    return TYPE_ID_NULL;
  }
  // `{}` is removed next to a type that can't be null or undefined (`TypeFlagsDefinitelyNonNullable`). A union
  // doesn't have that flag. `U & {}`, where `U` is a union of only such types, is `U` after distribution, so
  // distribution is skipped. `boolean` and enum unions have such a flag themselves and aren't distributed over.
  const isDistributedOver =
    (includes & INCLUDES_EMPTY_OBJECT) !== 0 &&
    (includes & DEFINITELY_NON_NULLABLE) === 0 &&
    set.length === 2 &&
    set
      .all()
      .some(item => isUnion(self, item) && check_Parts(self, item).every(x => (checkerFlags(self, x) & DEFINITELY_NON_NULLABLE) !== 0));
  const isNonNullable = (includes & DEFINITELY_NON_NULLABLE) !== 0 || isDistributedOver;
  // `removeRedundantSupertypes`
  let kept = 0;
  for (let i = 0; i < set.length; i++) {
    const t = set.room[i];
    if (!(
      (t === TYPE_ID_STRING && (includes & (STRING_LITERAL | TEMPLATE_LITERAL | STRING_MAPPING)) !== 0) ||
      (t === TYPE_ID_NUMBER && (includes & NUMBER_LITERAL) !== 0) ||
      (t === TYPE_ID_BIGINT && (includes & BIGINT_LITERAL) !== 0) ||
      (t === TYPE_ID_SYMBOL && (includes & UNIQUE_ES_SYMBOL) !== 0) ||
      (t === TYPE_ID_VOID && (includes & UNDEFINED) !== 0) ||
      (isNonNullable && isEmptyAnonymousObjectType(self, t))
    ))
      swap(set.room, kept++, i);
  }
  set.length = kept;
  if ((includes & INCLUDES_MISSING_TYPE) !== 0) {
    const all = set.all();
    const at = positionFrom(0, all.length, i => all[i] === TYPE_ID_UNDEFINED);
    if (at !== null) set.room[at] = TYPE_ID_MISSING;
  }
  switch (set.length) {
    case 0:
      return TYPE_ID_UNKNOWN;
    case 1:
      if (isDistributedOver && isUnion(self, set.room[0])) {
        // `getUnionTypeEx(constituents, UnionReductionLiteral, alias, nil)`: a separate union.
        const members = check_Parts(self, set.room[0]);
        return unionWithAlias(self, members, alias);
      }
      return set.room[0];
  }
  // `T & P` is reduced using `T`'s constraint.
  let isConstrainedTypeVariable: boolean = false;
  if (!noConstraintReduction && set.length === 2) {
    const a = set.room[0];
    const b = set.room[1];
    const found = constrainedTypeVariable(self, a, b, (includes & INCLUDES_EMPTY_OBJECT) !== 0);
    if (found !== null) {
      const { variable, primitive, constraint } = found;
      // `T & string` with `T extends "a" | "b"` is `T`.
      if (isStrictSubtype(self, constraint, primitive)) return variable;
      // `T & number` is never, because no member of `T`'s constraint is a subtype of `P` and `P` isn't a subtype
      // of `T`'s constraint.
      const parts = check_Parts(self, constraint);
      if (!(parts.length > 1 && parts.some(x => isStrictSubtype(self, x, primitive))) && !isStrictSubtype(self, primitive, constraint))
        return TYPE_ID_NEVER;
      isConstrainedTypeVariable = true;
    }
  }
  const aliasInKey = alias !== null && !noConstraintReduction ? alias : null;
  if ((includes & TF_UNION) === 0) {
    const firstRequest =
      noConstraintReduction || set.length !== 2
        ? FIRST_REQUEST_NONE
        : isConstrainedTypeVariable
          ? FIRST_REQUEST_CONSTRAINED_TYPE_VARIABLE
          : FIRST_REQUEST_NO_CONSTRAINED_TYPE_VARIABLE;
    const created = checkerTypes(self).asFirstRequest(firstRequest, () =>
      internKeyWithAlias(self, { kind: TypeKeyKind.Intersection, value: set.all() }, alias, { kind: OriginKeyKind.None }),
    );
    if (!noConstraintReduction && set.length === 2) checkerTypes(self).setConstrainedTypeVariable(created, isConstrainedTypeVariable);
    return created;
  }
  // `intersectionTypes`: the cached result for the same types and alias. The length of `types` isn't in the key,
  // so the first request decides whether the set is split in halves.
  const list = pinned(vecCopied(set.all()));
  let syms: [Sym, Lasting<TypeId[]>] | null;
  if (aliasInKey !== null) {
    const list = pinned(vecCopied(aliasInKey[1]));
    syms = [aliasInKey[0], list.all()];
  } else {
    syms = null;
  }
  const table = self.p.distributedIntersections;
  const known = table.get(self.task, [list.all(), noConstraintReduction, syms]);
  if (known !== null) return known;
  const scope = beginScope(self);
  const result = distributeIntersection(self, types.length, set, noConstraintReduction, alias);
  // `return c.errorType`, before the result is stored, so the next request reports again.
  const endScope = endScopeByCounters(self, scope);
  if (result === null) return TYPE_ID_ERROR;
  if (result !== null && !(endScope instanceof ThrownTaskOpen)) {
    return table.insert(self.task, [list.all(), noConstraintReduction, syms], result, endScope);
  }
  if (!(result !== null && endScope instanceof ThrownTaskOpen)) unreachable();
  return result;
}

/**
 * True if no value is in all the types that have added `includes`: none is both an object and null or undefined, or
 * belongs to two disjoint domains.
 */
function hasDisjointDomains(includes: u32, strictNullChecks: boolean): boolean {
  if (strictNullChecks && (includes & NULLABLE) !== 0 && (includes & (OBJECT | NON_PRIMITIVE | INCLUDES_EMPTY_OBJECT)) !== 0) return true;
  const domain = NON_PRIMITIVE;
  if ((includes & domain) !== 0 && (includes & (DISJOINT_DOMAINS & ~domain)) !== 0) return true;
  const domain2 = STRING_LIKE;
  if ((includes & domain2) !== 0 && (includes & (DISJOINT_DOMAINS & ~domain2)) !== 0) return true;
  const domain3 = NUMBER_LIKE;
  if ((includes & domain3) !== 0 && (includes & (DISJOINT_DOMAINS & ~domain3)) !== 0) return true;
  const domain4 = BIGINT_LIKE;
  if ((includes & domain4) !== 0 && (includes & (DISJOINT_DOMAINS & ~domain4)) !== 0) return true;
  const domain5 = ES_SYMBOL_LIKE;
  if ((includes & domain5) !== 0 && (includes & (DISJOINT_DOMAINS & ~domain5)) !== 0) return true;
  const domain6 = VOID_LIKE;
  return (includes & domain6) !== 0 && (includes & (DISJOINT_DOMAINS & ~domain6)) !== 0;
}

/**
 * Returns `null` if `addTypesToIntersection` does more with `ty` than read flags: it replaces a fresh literal
 * type, asks an object type that can count as `{}` for its members, or meets `any`, `unknown` or `never`.
 */
function membersByFlags(self: Checker, ty: TypeId): MembersByFlags | null {
  if (!hasNoFreshLiteral(self, ty)) return null;
  const tyData = data(self, ty);
  const members: Lasting<TypeId[]> = tyData.it.kind === TypeDataKind.Intersection ? tyData.it.value : [ty];
  let found = MembersByFlags.default();
  for (const member of members) {
    const flags = checkerFlags(self, member);
    const memberData = data(self, member);
    const isReadByFlags =
      memberData.it.kind !== TypeDataKind.Intersection &&
      (memberData.it.kind === TypeDataKind.Ref ||
        memberData.it.kind === TypeDataKind.Tuple ||
        (flags & (OBJECT | ANY | UNKNOWN | NEVER)) === 0);
    if (!isReadByFlags) return null;
    found = found.add(MembersByFlags.of(member, flags));
  }
  return found;
}

/** `checkCrossProductUnion` */
export function checkCrossProductUnion(self: Checker, types: Lasting<TypeId[]>): boolean {
  "use inline";
  return checkedCrossProductUnionSize(self, types) !== null;
}

/** `getCrossProductUnionSize`, or `null` if `checkCrossProductUnion` rejects it. */
function checkedCrossProductUnionSize(self: Checker, types: Lasting<TypeId[]>): usize | null {
  "use inline";
  const size = getCrossProductUnionSize(self, types);
  if (size >= 0x186a0) {
    refuseCrossProduct(self);
    return null;
  }
  return size;
}

/** `checkedCrossProductUnionSize` of the set that `distributeIntersection` is left with. */
function checkedSizeOfDistribution(self: Checker, set: Lasting<TypeId[]>): usize | null {
  const size = getCrossProductUnionSize(self, set);
  if (size < 0x186a0) return size;
  const isRefusedToEverybody =
    set.length === 2 &&
    !set.some(x => {
      // `isPrimitiveUnion` says no to both, whatever `isWithoutPrimitiveUnion` says.
      return check_Parts(self, x).every(x => isMemberOfPrimitiveUnion(self, x));
    });
  if (isRefusedToEverybody) refuseCrossProductOfTwoUnions(self);
  else refuseCrossProduct(self);
  return null;
}

/** `getCrossProductUnionSize` */
function getCrossProductUnionSize(self: Checker, types: Lasting<TypeId[]>): usize {
  let sum: usize = 1;
  for (const type2 of types) sum = saturatingMulUsize(sum, check_Parts(self, type2).length);
  return sum;
}

/**
 * `getIntersectionType` for types some of which are unions. `actual`: the number of types in the request. Returns
 * `null` if `checkCrossProductUnion` rejected the set.
 */
function distributeIntersection(
  self: Checker,
  actual: usize,
  set: Pinned<Vec<TypeId>>,
  noConstraintReduction: boolean,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId | null {
  // This recurses only once, because at most one such union is left.
  if (intersectUnionsOfPrimitiveTypes(self, set)) return intersectionEx(self, set.all(), noConstraintReduction, alias);
  // `(A | undefined) & (B | undefined)` is `A & B | undefined`, and likewise for `null`.
  const all = set.all();
  let found: boolean = true;
  for (const item of all) {
    let union = isUnion(self, item);
    if (union) {
      const members = check_Parts(self, item);
      let count = 0;
      for (const member of members) {
        if (!(typeIdIsUndefined(member) || typeIdIsNull(member))) break;
        count++;
      }
      union = anyFrom(0, count, i => typeIdIsUndefined(members[i]));
    }
    if (!union) {
      found = false;
      break;
    }
  }
  if (found) {
    const undefined_ = set.all().some(x => containsMissingType(self, x)) ? TYPE_ID_MISSING : TYPE_ID_UNDEFINED;
    const all = set.all();
    for (let i = 0; i < all.length; i++) {
      const next = filter(self, all[i], (given, m) => !typeIdIsUndefined(m));
      all[i] = next;
    }
    const rest = intersectionEx(self, set.all(), noConstraintReduction, null);
    return unionExWithAlias(self, [rest, undefined_], !noConstraintReduction, alias);
  }
  const setAll = set.all();
  let holds: boolean = true;
  for (const item of setAll) {
    let union = isUnion(self, item);
    if (union) {
      const members = check_Parts(self, item);
      let count = 0;
      for (const member of members) {
        if (!(typeIdIsUndefined(member) || typeIdIsNull(member))) break;
        count++;
      }
      union = anyFrom(0, count, i => typeIdIsNull(members[i]));
    }
    if (!union) {
      holds = false;
      break;
    }
  }
  if (holds) {
    const all = set.all();
    for (let i = 0; i < all.length; i++) {
      const next = filter(self, all[i], (given, m) => !typeIdIsNull(m));
      all[i] = next;
    }
    const rest = intersectionEx(self, set.all(), noConstraintReduction, null);
    return unionExWithAlias(self, [rest, TYPE_ID_NULL], !noConstraintReduction, alias);
  }
  // `A & B & C & D` is `(A & B) & (C & D)`, because much of a half may reduce to never. Not applied to two types,
  // which would recurse forever.
  if (set.length >= 3 && actual > 2) {
    const middle = Math.trunc(set.length / 2);
    const left = intersectionEx(self, subarray(set.room, 0, middle), noConstraintReduction, null);
    const right = intersectionEx(self, subarray(set.room, middle, set.length), noConstraintReduction, null);
    return intersectionEx(self, [left, right], noConstraintReduction, alias);
  }
  // `X & (A | B) & (C | D)` is `X & A & C | X & A & D | X & B & C | X & B & D`.
  const size = checkedSizeOfDistribution(self, set.all());
  if (size === null) return null;
  // `getCrossProductIntersections`
  const intersections = pinned(roomy<u32>(size));
  const constituents = pinned(vecCopied<u32>(set.all()));
  // `("a" & keyof T | "b" & keyof T | ..) & ("a" & keyof U | "b" & keyof U | ..)`: nearly every combination has two
  // different literal types, and the flags say so. `membersByFlags` of the alternatives of each of `set`, and
  // where those of each begin.
  const strict = self.p.files.options.strictNullChecks;
  const byFlags = pinned(new Vec<MembersByFlags | null>(256));
  const starts = pinned(new Vec<usize>(64));
  for (const ty of set.all()) {
    if (!strict) continue;
    starts.push(byFlags.length);
    for (const item of check_Parts(self, ty)) byFlags.push(membersByFlags(self, item));
  }
  for (let i = 0; i < size; i++) {
    let n: usize = i;
    // `addTypesToIntersection` of the combination, or `null` if it takes more than the flags.
    let combined: MembersByFlags | null = strict ? MembersByFlags.default() : null;
    const end = set.length;
    for (let j = end - 1; j >= 0; j--) {
      let chosen: usize = 0;
      const data2 = data(self, set.room[j]);
      if (data2.it.kind === TypeDataKind.Union) {
        const alternatives = data2.it.value;
        chosen = n % alternatives.length;
        constituents.room[j] = alternatives[chosen];
        n = Math.trunc(n / alternatives.length);
      }
      const start = j < starts.length ? starts.room[j] : 0;
      const at = start + chosen;
      const one = at < byFlags.length ? byFlags.room[at] : null;
      if (combined !== null && one !== null) {
        let membersByFlags3 = combined;
        membersByFlags3 = membersByFlags3.add(one);
        combined = membersByFlags3;
      } else {
        combined = null;
      }
    }
    if (combined !== null && hasDisjointDomains(combined.includes, strict)) continue;
    const one = intersectionEx(self, constituents.all(), noConstraintReduction, null);
    if (!typeIdIsNever(one)) intersections.push(one);
  }
  // The union gets a denormalized `origin` if a constituent is an intersection and the origin has fewer
  // constituents than the union.
  const intersectionsAll = intersections.all();
  if (!(
    intersectionsAll.some(x => isIntersection(self, x)) &&
    constituentCountOfTypes(self, intersections.all()) > constituentCountOfTypes(self, set.all())
  ))
    return unionExWithAlias(self, intersections.all(), !noConstraintReduction, alias);
  const union = unionEx(self, intersections.all(), !noConstraintReduction);
  if (!isUnion(self, union)) return union;
  const members: TypeKey = { kind: TypeKeyKind.Data, value: data(self, union) };
  return internKeyWithAlias(self, members, alias, { kind: OriginKeyKind.Intersection, value: set.all() });
}

/** `getConstituentCount` */
function constituentCount(self: Checker, ty: TypeId): usize {
  const it = data(self, ty).it;
  switch (it.kind) {
    case TypeDataKind.Union: {
      if (storedAlias(self, ty) !== null) return 1;
      const members = it.value;
      const unionOrigin = checkerOrigin(self, ty);
      let origin: Lasting<TypeId[]>;
      switch (unionOrigin.kind) {
        case UnionOriginKind.Union: {
          const origin2 = unionOrigin.value;
          origin = origin2;
          break;
        }
        case UnionOriginKind.Intersection: {
          const origin2 = unionOrigin.value;
          origin = origin2;
          break;
        }
        case UnionOriginKind.Keyof:
          return 1;
        case UnionOriginKind.None:
          return constituentCountOfTypes(self, members);
      }
      return constituentCountOfTypes(self, origin);
      break;
    }
    case TypeDataKind.Intersection: {
      if (storedAlias(self, ty) !== null) return 1;
      const members = it.value;
      return constituentCountOfTypes(self, members);
    }
    default:
      return 1;
  }
}

/** `getConstituentCountOfTypes` */
function constituentCountOfTypes(self: Checker, types: Lasting<TypeId[]>): usize {
  "use inline";
  let sum: usize = 0;
  for (const type2 of types) sum += constituentCount(self, type2);
  return sum;
}

/**
 * `extractRedundantTemplateLiterals`: `get${T}` is redundant next to `"getX"`. Returns false if the intersection
 * is empty, as for `get${string}` and `"setX"`.
 */
function extractRedundantTemplateLiterals(self: Checker, set: Pinned<Vec<TypeId>>): boolean {
  const all = set.all();
  const literals = pinned(new Vec<u32>());
  for (const item of all) {
    if ((checkerFlags(self, item) & STRING_LITERAL) === 0) continue;
    literals.push(item);
  }
  let i: usize = set.length;
  while (i > 0) {
    i--;
    const pattern = set.room[i];
    if ((checkerFlags(self, pattern) & (TEMPLATE_LITERAL | STRING_MAPPING)) === 0) continue;
    for (const literal of literals.all()) {
      const literalData = data(self, literal);
      let isMatched: boolean;
      if (literalData.it.kind === TypeDataKind.EnumLit && literalData.it.value.kind === EnumValueKind.String) {
        // An enum member matches a template literal type by its value, and is never a member of a string
        // mapping type.
        const plain = stringLiteral(self, literalData.it.value.value, false);
        isMatched = data(self, pattern).it.kind === TypeDataKind.Template && isSubtype(self, plain, pattern);
      } else {
        isMatched = isSubtype(self, literal, pattern);
      }
      if (isMatched) {
        set.remove(i);
        break;
      }
      if (isPatternLiteral(self, pattern)) return false;
    }
  }
  return true;
}

/**
 * `ObjectFlagsPrimitiveUnion`: a union with no member that has `TypeFlagsNotPrimitiveUnion`. `object` is allowed.
 * `void`, template literal types and `keyof T` aren't. `filterType` forwards the flag, so a union that it's the
 * first to create from a union without the flag lacks it too.
 */
function isPrimitiveUnion(self: Checker, ty: TypeId): boolean {
  const tyData = data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Union) return false;
  const parts = tyData.it.value;
  if (checkerTypes(self).isWithoutPrimitiveUnion(ty)) return false;
  return parts.every(x => isMemberOfPrimitiveUnion(self, x));
}

/** It has no `TypeFlagsNotPrimitiveUnion`. */
function isMemberOfPrimitiveUnion(self: Checker, ty: TypeId): boolean {
  "use inline";
  const flags = checkerFlags(self, ty);
  return (flags & (PRIMITIVE | NON_PRIMITIVE)) !== 0 && (flags & (VOID | TEMPLATE_LITERAL | STRING_MAPPING)) === 0;
}

/**
 * `intersectUnionsOfPrimitiveTypes`: intersects multiple unions of primitives, which is what `keyof (A | B | C)`
 * produces, as sets. The common members replace the first union, and the other unions are removed. Returns false
 * if there are fewer than two.
 */
function intersectUnionsOfPrimitiveTypes(self: Checker, set: Pinned<Vec<TypeId>>): boolean {
  const all = set.all();
  const unions = pinned(new Vec<u32>());
  for (const item of all) {
    if (!isPrimitiveUnion(self, item)) continue;
    unions.push(item);
  }
  if (unions.length < 2) return false;
  const common = pinned(new Vec<u32>());
  const checked = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
  for (const union of unions.all()) {
    for (const t of check_Parts(self, union)) {
      if (!checked.insert(t) || !eachUnionContains(self, unions.all(), t)) continue;
      // `undefined` and the missing type match each other. The missing type wins.
      if (t === TYPE_ID_UNDEFINED && common.all().includes(TYPE_ID_MISSING)) continue;
      if (t === TYPE_ID_MISSING) {
        const all = common.all();
        const at = positionFrom(0, all.length, i => all[i] === TYPE_ID_UNDEFINED);
        if (at !== null) {
          common.room[at] = TYPE_ID_MISSING;
          continue;
        }
      }
      common.push(t);
    }
  }
  const common2 = checkerUnion(self, common.all());
  const first = unions.room[0];
  let kept = 0;
  for (let i = 0; i < set.length; i++) {
    if (set.room[i] === first || holdsFor(set.room[i], item => !unions.all().includes(item))) swap(set.room, kept++, i);
  }
  set.length = kept;
  const setAll = set.all();
  const at = positionFrom(0, setAll.length, i => setAll[i] === first);
  if (at !== null) set.room[at] = common2;
  return true;
}

/** `eachUnionContains`. A union that has `string` contains `"a"`. */
function eachUnionContains(self: Checker, unions: Lasting<TypeId[]>, t: TypeId): boolean {
  for (const union of unions) {
    if (containsType(self, check_Parts(self, union), t)) continue;
    if (t === TYPE_ID_MISSING) return containsType(self, check_Parts(self, union), TYPE_ID_UNDEFINED);
    if (t === TYPE_ID_UNDEFINED) return containsType(self, check_Parts(self, union), TYPE_ID_MISSING);
    const flags = checkerFlags(self, t);
    let primitive: TypeId;
    if ((flags & STRING_LITERAL) !== 0) primitive = TYPE_ID_STRING;
    else if ((flags & (ENUM | NUMBER_LITERAL)) !== 0) primitive = TYPE_ID_NUMBER;
    else if ((flags & BIGINT_LITERAL) !== 0) primitive = TYPE_ID_BIGINT;
    else if ((flags & UNIQUE_ES_SYMBOL) !== 0) primitive = TYPE_ID_SYMBOL;
    else return false;
    if (!containsType(self, check_Parts(self, union), primitive)) return false;
  }
  return true;
}

function isUnknownEmptyObject(self: Checker, ty: TypeId): boolean {
  "use inline";
  const it = data(self, ty).it;
  if (it.kind === TypeDataKind.Synth) {
    const shape = it.value;
    if (shape.literal === Literalness.OfUnknown) return true;
  }
  return false;
}

/** Returns `ty` without `undefined` and the missing type. */
export function withoutUndefined(self: Checker, ty: TypeId): TypeId {
  "use inline";
  return filter(self, ty, (given, m) => !typeIdIsUndefined(m));
}

export function containsUndefined(self: Checker, ty: TypeId): boolean {
  return isSomeTypeOfKind(self, ty, UNDEFINED);
}

/** `getSortOrderFlags` */
function sortOrderFlags(self: Checker, ty: TypeId): u32 {
  "use inline";
  const flags = checkerFlags(self, ty);
  if ((flags & ENUM_LIKE) !== 0 && (flags & TF_UNION) === 0) return ENUM;
  return flags;
}

/** The name of the symbol that `getTypeNameSymbol` returns. `alias`: `t.alias.symbol`. */
function typeName(self: Checker, ty: TypeId, alias: Sym | null): Bytes | null {
  const files = self.files;
  const tyData = data(self, ty);
  let name: SemaAtom;
  if (alias !== null) {
    name = files.symbol(alias).name;
  } else if (alias === null && (tyData.it.kind === TypeDataKind.Ref || tyData.it.kind === TypeDataKind.ThisParam)) {
    const sym =
      tyData.it.kind === TypeDataKind.Ref ? tyData.it.target : tyData.it.kind === TypeDataKind.ThisParam ? tyData.it.value : unreachable();
    // The `this` type has its class's symbol.
    name = files.symbol(sym).name;
  } else if (alias === null && tyData.it.kind === TypeDataKind.TypeParam) {
    const { first: file, second: tp } = tyData.it;
    name = checkerHir(self, file).typeParams[tp].name;
  } else {
    if (alias === null && tyData.it.kind === TypeDataKind.StringMapping) {
      const kind = tyData.it.what;
      return stringMappingName(kind);
    }
    return null;
  }
  // `InternalSymbolNameClass`, for a class expression without a name.
  return atomIsNone(name) ? letters("\xfeclass") : name === missing ? letters("\xfemissing") : check_Atoms(self).bytes(name);
}

/** The position of `sym`'s first declaration. `compareSymbols` */
function symbolPosition(self: Checker, sym: Sym): [boolean, FileId, u32] | null {
  const files = self.files;
  let file: u32;
  let decl: Decl;
  if ((files.flags(sym) & SYM_FLAGS_MERGED) !== 0) {
    const all = listDeref<[FileId, Decl]>(files.declsOf(sym));
    if (all.length === 0) return null;
    const allDecl = all[0];
    file = allDecl[0];
    decl = allDecl[1];
  } else {
    const symFile = sym.file;
    const all = files.symbol(sym).decls;
    if (all.length === 0) return null;
    file = symFile;
    decl = all[0];
  }
  const pos = filesStartOfDeclaration(self.files, file, decl);
  return [!files.module(file).isLib, file, pos];
}

/** The declaration position of `ty`'s symbol, or of the syntax it's the type of. A synthesized type has none here. */
function sortPosition(self: Checker, ty: TypeId): [boolean, FileId, u32] | null {
  const tyData = data(self, ty);
  switch (tyData.it.kind) {
    case TypeDataKind.Ref: {
      const sym = tyData.it.target;
      return symbolPosition(self, sym);
    }
    case TypeDataKind.ThisParam: {
      const sym = tyData.it.value;
      return symbolPosition(self, sym);
    }
    case TypeDataKind.Enum: {
      const sym = tyData.it.symbol;
      return symbolPosition(self, sym);
    }
    case TypeDataKind.EnumLit: {
      const sym = tyData.it.member;
      return symbolPosition(self, sym);
    }
    case TypeDataKind.Anon: {
      const origin = tyData.it.origin;
      let file: FileId;
      let node: TypeNodeId;
      let file2: FileId;
      let e: ExprId;
      arm2: {
        switch (origin.kind) {
          case OriginKind.TypeLiteral: {
            const { first: file2, second: node2 } = origin;
            file = file2;
            node = node2;
            break;
          }
          case OriginKind.Mapped: {
            const { first: file2, second: node2 } = origin;
            file = file2;
            node = node2;
            break;
          }
          case OriginKind.ObjectLiteral: {
            const { first: file, second: e2 } = origin;
            file2 = file;
            e = e2;
            break arm2;
          }
          case OriginKind.WidenedLiteral: {
            const { first: file, second: e2 } = origin;
            file2 = file;
            e = e2;
            break arm2;
          }
          case OriginKind.ClassStatic: {
            const sym = origin.value;
            return symbolPosition(self, sym);
          }
          case OriginKind.Function: {
            const sym = origin.value;
            return symbolPosition(self, sym);
          }
          case OriginKind.EnumObject: {
            const sym = origin.value;
            return symbolPosition(self, sym);
          }
          case OriginKind.Module: {
            const sym = origin.value;
            return symbolPosition(self, sym);
          }
          case OriginKind.Namespace: {
            const sym = origin.module;
            return symbolPosition(self, sym);
          }
          default:
            return null;
        }
        const pos = checkerHir(self, file).types[node].pos;
        return [!self.files.module(file).isLib, file, pos];
      }
      const pos = checkerHir(self, file2).exprs[e].pos;
      return [!self.files.module(file2).isLib, file2, pos];
      break;
    }
    case TypeDataKind.Fns: {
      const all = tyData.it.decls;
      if (all.length > 0) {
        const x = all[0];
        const file = x[0];
        const pos = checkerHir(self, file).fns[x[1]].start;
        return [!self.files.module(file).isLib, file, pos];
      }
      return null;
    }
    case TypeDataKind.Synth: {
      const shape = tyData.it.value;
      const symbolDeclaredAt = shape.symbolDeclaredAt;
      if (symbolDeclaredAt !== null) {
        const [file, pos] = symbolDeclaredAt;
        return [!self.files.module(file).isLib, file, pos];
      }
      if (
        symbolDeclaredAt === null &&
        shape.literal === Literalness.No &&
        shape.instantiationExpression === null &&
        shape.props.length === 0 &&
        shape.index.length === 0
      ) {
        // `getOrCreateTypeFromSignature`: the symbol has the signature's declaration. The symbol of
        // `getInstantiatedTypePart` has none, and sorts after those that have one.
        if ((shape.call.length === 1 && shape.construct.length === 0) || (shape.call.length === 0 && shape.construct.length === 1)) {
          const sig =
            shape.call.length === 1 && shape.construct.length === 0
              ? shape.call.room[0]
              : shape.call.length === 0 && shape.construct.length === 1
                ? shape.construct.room[0]
                : unreachable();
          const decl = sigDecl(self, sig);
          if (decl === null) return null;
          const [file, func] = decl;
          const pos = checkerHir(self, file).fns[func].start;
          return [!self.files.module(file).isLib, file, pos];
        }
        return null;
      }
      return null;
    }
    case TypeDataKind.TypeParam: {
      const { first: file, second: tp } = tyData.it;
      const pos = checkerHir(self, file).typeParams[tp].pos;
      return [!self.files.module(file).isLib, file, pos];
    }
    case TypeDataKind.Cond: {
      const { file, node } = tyData.it;
      const pos = checkerHir(self, file).types[node].pos;
      return [!self.files.module(file).isLib, file, pos];
    }
    case TypeDataKind.UniqueSymbol: {
      const symbol = tyData.it.symbol;
      switch (symbol.kind) {
        case UniqueSymbolDeclarationKind.Variable: {
          const variable = symbol.value;
          return symbolPosition(self, variable);
        }
        case UniqueSymbolDeclarationKind.Member: {
          const { first: file, second: member } = symbol;
          const pos = checkerHir(self, file).members[member].namePos;
          return [!self.files.module(file).isLib, file, pos];
        }
        case UniqueSymbolDeclarationKind.SymbolConstructor:
          return null;
      }
      unreachable();
    }
    default:
      return null;
  }
}

/**
 * `t.symbol.Name` of an object type whose symbol has no declarations. `compareSymbols` puts
 * such a symbol after those that have one and before nil.
 */
function nameOfSymbolWithoutDeclarations(self: Checker, ty: TypeId): Bytes | null {
  const it = data(self, ty).it;
  switch (it.kind) {
    case TypeDataKind.Synth: {
      const shape = it.value;
      if (shape.instantiationExpression !== null) return letters("\xfeinstantiationExpression");
      const shape2 = it.value;
      const literal = shape2.literal;
      return literal === Literalness.EmptyTypeLiteral ||
        literal === Literalness.SyntheticDefault ||
        literal === Literalness.SyntheticDefaultLiteral
        ? letters("\xfetype")
        : null;
    }
    case TypeDataKind.Anon:
      if (it.origin.kind === OriginKind.GlobalThis) return letters("globalThis");
      break;
  }
  return null;
}

/**
 * The sort key `compareNodes` uses for a node at `pos` in `file`: the file's index in the program
 * (`fileIndexMap`), then the position. Library files come first.
 */
export function positionInProgramOrder(self: Checker, file: FileId, pos: u32): [boolean, u32, u32] {
  "use inline";
  const files = self.files;
  return [!files.module(file).isLib, files.rankOfFile(file), pos];
}

/** `t.symbol.Declarations[0]` of an object type, as a file and a position. */
export function symbolDeclarationOfObjectType(self: Checker, ty: TypeId): [FileId, u32, ExprId] | null {
  const tyData = data(self, ty);
  let literal: ExprId;
  if (
    tyData.it.kind === TypeDataKind.Anon &&
    (tyData.it.origin.kind === OriginKind.ObjectLiteral || tyData.it.origin.kind === OriginKind.WidenedLiteral)
  ) {
    literal = tyData.it.origin.second;
  } else if (tyData.it.kind === TypeDataKind.Synth) {
    const shape = tyData.it.value;
    const symbolDeclaredAt = shape.symbolDeclaredAt;
    literal = symbolDeclaredAt !== null ? symbolDeclaredAt[2] : EXPR_ID_NONE;
  } else {
    literal = EXPR_ID_NONE;
  }
  const sortKey = sortPosition(self, ty);
  return sortKey !== null ? [sortKey[1], sortKey[2], literal] : null;
}

/**
 * `Shape.mapper` for a type that gets `t.symbol`, the symbol of an object literal (`newAnonymousType(t.symbol,
 * ..)`). It's what `ty` maps the literal's outer type parameters to.
 */
export function mapperOfObjectLiteralType(self: Checker, ty: TypeId): MapperId {
  const tyData = data(self, ty);
  if (
    tyData.it.kind === TypeDataKind.Anon &&
    (tyData.it.origin.kind === OriginKind.ObjectLiteral || tyData.it.origin.kind === OriginKind.WidenedLiteral)
  ) {
    return tyData.it.mapper;
  }
  if (tyData.it.kind === TypeDataKind.Synth) return tyData.it.value.mapper;
  return MAPPER_ID_IDENTITY;
}

/** `compareTypeLists` */
function compareTypeLists(self: Checker, typeIds: Lasting<TypeId[]>, typeIds2: Lasting<TypeId[]>): int {
  const order = orderOf(typeIds.length, typeIds2.length);
  if (order !== 0) return order;
  const count = Math.min(typeIds.length, typeIds2.length);
  let found: int | null = null;
  for (let i = 0; i < count; i++) {
    const typesWithoutIds = compareTypesWithoutIds(self, typeIds[i], typeIds2[i]);
    if (typesWithoutIds !== 0) {
      found = typesWithoutIds;
      break;
    }
  }
  return found ?? 0;
}

/** `compareTypeNames` */
function compareTypeNames(self: Checker, a: TypeId, b: TypeId): int {
  // FOR SPEED: the alias type arguments are computed only for two instantiations of one alias.
  const s = aliasSymbolOfType(self, a);
  const y = aliasSymbolOfType(self, b);
  const order = someFirst_U8s(typeName(self, a, s), typeName(self, b, y));
  if (order !== 0) return order;
  if (s !== null && y !== null && s.equals(y)) {
    const alias = aliasOfType(self, a);
    const all = alias !== null ? alias[1] : pinned(new Vec<u32>(64));
    const syms = aliasOfType(self, b);
    return compareTypeLists(self, all.all(), (syms !== null ? syms[1] : pinned(new Vec<u32>(64))).all());
  }
  if (s === null && y === null) return 0;
  // TypeScript 7.1: two symbols with the same name are ordered by their declarations. In 7.0 they're equal.
  const f = (ty: TypeId, alias: Sym | null): [boolean, u32, u32] | null => {
    const fileId = alias !== null ? symbolPosition(self, alias) : sortPosition(self, ty);
    if (fileId === null) return null;
    const [, file, pos] = fileId;
    return positionInProgramOrder(self, file, pos);
  };
  const f2 = f(a, s);
  const f22 = (ty: TypeId, alias: Sym | null): [boolean, u32, u32] | null => {
    const fileId = alias !== null ? symbolPosition(self, alias) : sortPosition(self, ty);
    if (fileId === null) return null;
    const [, file, pos] = fileId;
    return positionInProgramOrder(self, file, pos);
  };
  return someFirst(f2, f22(b, y));
}

/**
 * `compareTypeLists` of the types that two mappers map to, in the declaration order of the
 * type parameters.
 */
function compareTargetsOfTypeMappers(self: Checker, mapperId: MapperId, mapperId2: MapperId): int {
  const pairs = mappingInDeclarationOrder(self, mapperId);
  const all = cowDeref<[TypeId, TypeId]>(pairs);
  const vec = pinned(new Vec<u32>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item[1]);
  const pairs2 = mappingInDeclarationOrder(self, mapperId2);
  const all2 = cowDeref<[TypeId, TypeId]>(pairs2);
  const vec2 = pinned(new Vec<u32>());
  vec2.reserve(all2.length);
  for (const item of all2) vec2.push(item[1]);
  return compareTypeLists(self, vec.all(), vec2.all());
}

/**
 * `compareTypeMappers` for a `SimpleTypeMapper` or an `ArrayTypeMapper` of instantiations of the same declaration,
 * which have the same sources. In tsgo a declared type has no mapper, which sorts last. Here it has a mapper of
 * identity pairs.
 */
function compareTypeMappers(self: Checker, mapperId: MapperId, mapperId2: MapperId): int {
  "use inline";
  const isX = isInstantiating(self, mapperId);
  const isY = isInstantiating(self, mapperId2);
  if (isX && isY) return compareTargetsOfTypeMappers(self, mapperId, mapperId2);
  return bitOf(isY) - bitOf(isX);
}

/**
 * `compareTypeMappers` for the mappers of two conditional types of the same root, each with
 * `TypeData.Cond.distributedOver`. A `MergedTypeMapper` comes after the other kinds.
 */
function compareTypeMappersOfConditionalTypes(self: Checker, given: [MapperId, MapperId], given2: [MapperId, MapperId]): int {
  const [mapper, xOver] = given;
  const [y, yOver] = given2;
  const byKind = orderOf(
    isInstantiating(self, mapper) ? bitOf(xOver !== MAPPER_ID_IDENTITY) : 2,
    isInstantiating(self, y) ? bitOf(yOver !== MAPPER_ID_IDENTITY) : 2,
  );
  if (byKind !== 0 || xOver === MAPPER_ID_IDENTITY) return byKind !== 0 ? byKind : compareTypeMappers(self, mapper, y);
  const s =
    checkerTypes(self)
      .mapping(mapper)
      .find(item => checkerTypes(self).map(xOver, item[0]) !== item[1]) ?? null;
  // `m1`: the check type, mapped to the member of the union.
  const t =
    checkerTypes(self)
      .mapping(y)
      .find(item => checkerTypes(self).map(yOver, item[0]) !== item[1]) ?? null;
  const byMember = s !== null && t !== null ? compareTypesWithoutIds(self, s[1], t[1]) : 0;
  return byMember !== 0 ? byMember : compareTypeMappers(self, xOver, yOver);
}

/** `CompareTypes` without its final fallback, the ids. */
function compareTypesWithoutIds(self: Checker, a: TypeId, b: TypeId): int {
  if (a === b) return 0;
  const flags = sortOrderFlags(self, a);
  const byFlags = orderOf(flags, sortOrderFlags(self, b));
  if (byFlags !== 0) return byFlags;
  const atoms = check_Atoms(self);
  const data2 = data(self, a);
  const data3 = data(self, b);
  const haveSameTarget =
    data2.it.kind === TypeDataKind.Ref && data3.it.kind === TypeDataKind.Ref && data2.it.target.equals(data3.it.target);
  // Among object types with the same symbol, or none, type references come first. A tuple is
  // a type reference and has no symbol.
  if ((flags & NAMED) !== 0) {
    const order = compareTypeNames(self, a, b);
    let x: int;
    if (order !== 0) {
      x = order;
    } else {
      if (haveSameTarget) {
        x = 0;
      } else {
        // nil comes last.
        const f = (t: TypeId): [boolean, u32, u32] | null => {
          const position = sortPosition(self, t);
          if (position === null) return null;
          const [, file, pos] = position;
          return positionInProgramOrder(self, file, pos);
        };
        const f2 = f(a);
        const f22 = (t: TypeId): [boolean, u32, u32] | null => {
          const position = sortPosition(self, t);
          if (position === null) return null;
          const [, file, pos] = position;
          return positionInProgramOrder(self, file, pos);
        };
        const order = someFirst(f2, f22(b));
        const order2 =
          order !== 0 ? order : someFirst_U8s(nameOfSymbolWithoutDeclarations(self, a), nameOfSymbolWithoutDeclarations(self, b));
        if (order2 !== 0) {
          x = order2;
        } else {
          const data2 = data(self, b);
          const x2 = data2.it.kind === TypeDataKind.Synth && shapeHasSymbol(data2.it.value);
          const data3 = data(self, a);
          let holds: boolean;
          if (data3.it.kind === TypeDataKind.Synth) {
            const shape = data3.it.value;
            // A synthesized type doesn't always record where its symbol is declared.
            holds = shapeHasSymbol(shape);
          } else {
            holds = false;
          }
          x = bitOf(x2) - bitOf(holds);
        }
      }
    }
    let x2: int;
    if (x !== 0) {
      x2 = x;
    } else {
      const data2 = data(self, a);
      const sym =
        data2.it.kind === TypeDataKind.Anon && data2.it.origin.kind === OriginKind.Namespace ? data2.it.origin.originatingImport : null;
      const again = data(self, b);
      let sym2: Sym | null;
      if (again.it.kind === TypeDataKind.Anon && again.it.origin.kind === OriginKind.Namespace) {
        // `compareSymbols` of a symbol and its `cloneTypeAsModuleType` clone falls back to the symbol ids. Here the
        // symbol comes first, then the clones in import order.
        sym2 = again.it.origin.originatingImport;
      } else {
        sym2 = null;
      }
      x2 = orderOfOptions(sym, sym2, (x, y) => symCmp(x, y));
    }
    let bySymbol: int;
    if (x2 !== 0) {
      bySymbol = x2;
    } else {
      const data2 = data(self, a);
      const x = !(data2.it.kind === TypeDataKind.Ref || data2.it.kind === TypeDataKind.Tuple);
      const again = data(self, b);
      const x2 = !(again.it.kind === TypeDataKind.Ref || again.it.kind === TypeDataKind.Tuple);
      bySymbol = bitOf(x) - bitOf(x2);
    }
    if (bySymbol !== 0) return bySymbol;
  }
  const data4 = data(self, a);
  const y = data(self, b);
  let byStructure: int;
  if (data4.it.kind === TypeDataKind.Ref && y.it.kind === TypeDataKind.Ref) {
    const { target: s, args: x } = data4.it;
    const { target: t, args: y2 } = y.it;
    const order = symCmp(s, t);
    if (order !== 0) {
      byStructure = order;
    } else {
      if (x.kind === TypeArgumentsKind.Given && y2.kind === TypeArgumentsKind.Given) {
        const shortList = x.value;
        const y = y2.value;
        // References that aren't deferred are ordered by their type arguments. Deferred ones with the same target are
        // ordered by the reference's source position, and instantiations of the same reference by their mappers, never
        // by their type arguments, which may be the references themselves. A reference that isn't deferred has no node
        // and comes last (`compareNodes`).
        byStructure = compareTypeLists(self, shortList, y);
      } else {
        const deferred = typeArgumentsAsDeferred(x);
        const y = typeArgumentsAsDeferred(y2);
        const f = (deferred: DeferredTypeArguments | null): [boolean, u32, u32] | null => {
          if (deferred === null) return null;
          const pos = checkerHir(self, deferred.file).types[deferred.node].pos;
          return positionInProgramOrder(self, deferred.file, pos);
        };
        const deferredF = f(deferred);
        const f2 = (deferred: DeferredTypeArguments | null): [boolean, u32, u32] | null => {
          if (deferred === null) return null;
          const pos = checkerHir(self, deferred.file).types[deferred.node].pos;
          return positionInProgramOrder(self, deferred.file, pos);
        };
        const order = someFirst(deferredF, f2(y));
        byStructure = order !== 0 ? order : deferred !== null && y !== null ? compareTypeMappers(self, deferred.mapper, y.mapper) : 0;
      }
    }
  } else if (data4.it.kind === TypeDataKind.Tuple && y.it.kind === TypeDataKind.Tuple) {
    const typesTypeArguments = data4.it.elems;
    const f = data4.it.flags;
    const r = data4.it.readonly;
    const elems = y.it.elems;
    const g = y.it.flags;
    const q = y.it.readonly;
    // `compareTupleTypes`, `compareElementLabels`: an element without a label comes first.
    const order = bitOf(r) - bitOf(q);
    const order2 = order !== 0 ? order : orderOf(f.length, g.length);
    let bySymbol: int;
    if (order2 !== 0) {
      bySymbol = order2;
    } else {
      const all = pinned(new Vec<Wide>());
      all.reserve(f.length);
      for (const item of f) all.push(elemFlagsWithLabel(item, LABELED_DECLARATION_NONE));
      const vec = pinned(new Vec<Wide>());
      vec.reserve(g.length);
      for (const item of g) vec.push(elemFlagsWithLabel(item, LABELED_DECLARATION_NONE));
      bySymbol = orderOfAll<Wide>(all.all(), vec.all(), (x, y) => (x.isBelow(y) ? -1 : bitOf(y.isBelow(x))));
    }
    let x: int;
    if (bySymbol !== 0) {
      x = bySymbol;
    } else {
      const all = pinned(new Vec<Bytes | null>());
      all.reserve(f.length);
      for (const item of f) all.push(atomIsSome(elemFlagsLabel(item)) ? atoms.bytes(elemFlagsLabel(item)) : null);
      const vec = pinned(new Vec<Bytes | null>());
      vec.reserve(g.length);
      for (const item of g) vec.push(atomIsSome(elemFlagsLabel(item)) ? atoms.bytes(elemFlagsLabel(item)) : null);
      x = orderOfAll(all.all(), vec.all(), (x, y) => orderOfOptions(x, y, (x, y) => orderOfBytes(x, y)));
    }
    if (x !== 0) {
      byStructure = x;
    } else {
      if (typesTypeArguments.kind === TypeArgumentsKind.Given && elems.kind === TypeArgumentsKind.Given) {
        const shortList = typesTypeArguments.value;
        const y = elems.value;
        byStructure = compareTypeLists(self, shortList, y);
      } else {
        const deferred = typeArgumentsAsDeferred(typesTypeArguments);
        const y = typeArgumentsAsDeferred(elems);
        const f2 = (deferred: DeferredTypeArguments | null): [boolean, u32, u32] | null => {
          if (deferred === null) return null;
          const pos = checkerHir(self, deferred.file).types[deferred.node].pos;
          return positionInProgramOrder(self, deferred.file, pos);
        };
        const f22 = f2(deferred);
        const f3 = (deferred: DeferredTypeArguments | null): [boolean, u32, u32] | null => {
          if (deferred === null) return null;
          const pos = checkerHir(self, deferred.file).types[deferred.node].pos;
          return positionInProgramOrder(self, deferred.file, pos);
        };
        const order = someFirst(f22, f3(y));
        byStructure = order !== 0 ? order : deferred !== null && y !== null ? compareTypeMappers(self, deferred.mapper, y.mapper) : 0;
      }
    }
  } else if (data4.it.kind === TypeDataKind.Union && y.it.kind === TypeDataKind.Union) {
    // A union with an `origin` comes first, and origins compare as the types they are: a
    // `keyof`, a union, an intersection.
    const o = checkerOrigin(self, a);
    const p = checkerOrigin(self, b);
    let x: u32;
    switch (o.kind) {
      case UnionOriginKind.Keyof:
        x = INDEX;
        break;
      case UnionOriginKind.Union:
        x = TF_UNION;
        break;
      case UnionOriginKind.Intersection:
        x = TF_INTERSECTION;
        break;
      case UnionOriginKind.None:
        x = 0xffffffff;
        break;
    }
    let x2: u32;
    switch (p.kind) {
      case UnionOriginKind.Keyof:
        x2 = INDEX;
        break;
      case UnionOriginKind.Union:
        x2 = TF_UNION;
        break;
      case UnionOriginKind.Intersection:
        x2 = TF_INTERSECTION;
        break;
      case UnionOriginKind.None:
        x2 = 0xffffffff;
        break;
    }
    const order = orderOf(x, x2);
    if (order !== 0) {
      byStructure = order;
    } else {
      if (o.kind === UnionOriginKind.Keyof && p.kind === UnionOriginKind.Keyof) {
        byStructure = compareTypesWithoutIds(self, o.value, p.value);
      } else if (
        (o.kind === UnionOriginKind.Union && p.kind === UnionOriginKind.Union) ||
        (o.kind === UnionOriginKind.Intersection && p.kind === UnionOriginKind.Intersection)
      ) {
        byStructure = compareTypeLists(self, getValueOfUnionOrigin(o), getValueOfUnionOrigin(p));
      } else {
        byStructure = compareTypeLists(self, check_Parts(self, a), check_Parts(self, b));
      }
    }
  } else if (data4.it.kind === TypeDataKind.Intersection && y.it.kind === TypeDataKind.Intersection) {
    const shortList = data4.it.value;
    const y2 = y.it.value;
    // An intersection's members are in source order.
    byStructure = compareTypeLists(self, shortList, y2);
  } else if (
    (data4.it.kind === TypeDataKind.StringLit && y.it.kind === TypeDataKind.StringLit) ||
    (data4.it.kind === TypeDataKind.UniqueSymbol && y.it.kind === TypeDataKind.UniqueSymbol)
  ) {
    const x =
      data4.it.kind === TypeDataKind.StringLit && y.it.kind === TypeDataKind.StringLit
        ? getValueOfTypeData(data4.it)
        : data4.it.kind === TypeDataKind.UniqueSymbol && y.it.kind === TypeDataKind.UniqueSymbol
          ? getNameOfTypeData(data4.it)
          : unreachable();
    const y2 =
      data4.it.kind === TypeDataKind.StringLit && y.it.kind === TypeDataKind.StringLit
        ? getValueOfTypeData(y.it)
        : data4.it.kind === TypeDataKind.UniqueSymbol && y.it.kind === TypeDataKind.UniqueSymbol
          ? getNameOfTypeData(y.it)
          : unreachable();
    // `cmp.Compare`: NaN before everything else.
    byStructure = orderOfBytes(atoms.bytes(x), atoms.bytes(y2));
  } else if (data4.it.kind === TypeDataKind.NumberLit && y.it.kind === TypeDataKind.NumberLit) {
    const bits2 = data4.it.bits;
    const bits3 = y.it.bits;
    const float = floatOf(bits2);
    const floatOf2 = floatOf(bits3);
    const rawEquals2 = !rawEquals(floatOf2, floatOf2);
    const rawEquals3 = !rawEquals(float, float);
    const order = bitOf(rawEquals2) - bitOf(rawEquals3);
    byStructure = order !== 0 ? order : (orderOfFloats(float, floatOf2) ?? 0);
  } else if (data4.it.kind === TypeDataKind.BoolLit && y.it.kind === TypeDataKind.BoolLit) {
    const x = data4.it.value;
    const y2 = y.it.value;
    byStructure = bitOf(x) - bitOf(y2);
  } else if (data4.it.kind === TypeDataKind.BigIntLit && y.it.kind === TypeDataKind.BigIntLit) {
    const { text: x, negative: isXNegative } = data4.it;
    const { text: y2, negative: isYNegative } = y.it;
    // TypeScript 7.1: by value.
    const text = atoms.bytes(x);
    const text2 = stripSuffix(text, "n") ?? text;
    let count = 0;
    for (const item of text2) {
      if (item !== ch("0")) break;
      count++;
    }
    const atomsText = atoms.bytes(y2);
    const text3 = stripSuffix(atomsText, "n") ?? atomsText;
    let count2 = 0;
    for (const item of text3) {
      if (item !== ch("0")) break;
      count2++;
    }
    const bytes = cut(text2, count);
    const bytes2 = cut(text3, count2);
    const order = orderOf(bytes.length, bytes2.length);
    const byMagnitude = order !== 0 ? order : orderOfBytes(bytes, bytes2);
    const isXNegative2 = isXNegative && bytes.length !== 0;
    const isYNegative2 = isYNegative && bytes2.length !== 0;
    if (isXNegative2 && isYNegative2) byStructure = 0 - byMagnitude;
    else if (!isXNegative2 && !isYNegative2) byStructure = byMagnitude;
    else byStructure = bitOf(isYNegative2) - bitOf(isXNegative2);
  } else if (
    data4.it.kind === TypeDataKind.Marker &&
    data4.it.value.kind === MarkerKind.Restrictive &&
    y.it.kind === TypeDataKind.Marker &&
    y.it.value.kind === MarkerKind.Restrictive
  ) {
    byStructure = compareTypesWithoutIds(self, data4.it.value.value, y.it.value.value);
  } else if (data4.it.kind === TypeDataKind.Marker && y.it.kind === TypeDataKind.Marker) {
    const marker = data4.it.value;
    const marker2 = y.it.value;
    let x2: [i32, u32];
    switch (marker.kind) {
      case MarkerKind.Super:
        x2 = [0, 0];
        break;
      case MarkerKind.Sub:
        x2 = [1, 0];
        break;
      case MarkerKind.Other:
        x2 = [2, 0];
        break;
      case MarkerKind.SuperForCheck:
        x2 = [3, 0];
        break;
      case MarkerKind.SubForCheck:
        x2 = [4, 0];
        break;
      case MarkerKind.Restrictive:
        x2 = [5, 0];
        break;
      case MarkerKind.TupleElement: {
        const index = marker.value;
        x2 = [6, index];
        break;
      }
      case MarkerKind.TupleThis:
        x2 = [7, 0];
        break;
    }
    let x3: [i32, u32];
    switch (marker2.kind) {
      case MarkerKind.Super:
        x3 = [0, 0];
        break;
      case MarkerKind.Sub:
        x3 = [1, 0];
        break;
      case MarkerKind.Other:
        x3 = [2, 0];
        break;
      case MarkerKind.SuperForCheck:
        x3 = [3, 0];
        break;
      case MarkerKind.SubForCheck:
        x3 = [4, 0];
        break;
      case MarkerKind.Restrictive:
        x3 = [5, 0];
        break;
      case MarkerKind.TupleElement: {
        const index = marker2.value;
        x3 = [6, index];
        break;
      }
      case MarkerKind.TupleThis:
        x3 = [7, 0];
        break;
    }
    const x4 = x2[0];
    const x5 = x3[0];
    const x6 = x2[1];
    const x7 = x3[1];
    byStructure = orderOf(x4, x5) || orderOf(x6, x7);
  } else if (data4.it.kind === TypeDataKind.Intrinsic && y.it.kind === TypeDataKind.Intrinsic) {
    // tsgo: by name, then by id. The ids of intrinsic types are constants, because `TypeStore.new` interns
    // them in the order of `wellKnown!`.
    byStructure = orderOf(a, b);
  } else if (
    (data4.it.kind === TypeDataKind.Keyof && y.it.kind === TypeDataKind.Keyof) ||
    (data4.it.kind === TypeDataKind.EvolvingArray && y.it.kind === TypeDataKind.EvolvingArray) ||
    (data4.it.kind === TypeDataKind.StringMapping && y.it.kind === TypeDataKind.StringMapping)
  ) {
    const x =
      data4.it.kind === TypeDataKind.Keyof && y.it.kind === TypeDataKind.Keyof
        ? getValueOfTypeData(data4.it)
        : data4.it.kind === TypeDataKind.EvolvingArray && y.it.kind === TypeDataKind.EvolvingArray
          ? getValueOfTypeData(data4.it)
          : data4.it.kind === TypeDataKind.StringMapping && y.it.kind === TypeDataKind.StringMapping
            ? getTyOfTypeData(data4.it)
            : unreachable();
    const y2 =
      data4.it.kind === TypeDataKind.Keyof && y.it.kind === TypeDataKind.Keyof
        ? getValueOfTypeData(y.it)
        : data4.it.kind === TypeDataKind.EvolvingArray && y.it.kind === TypeDataKind.EvolvingArray
          ? getValueOfTypeData(y.it)
          : data4.it.kind === TypeDataKind.StringMapping && y.it.kind === TypeDataKind.StringMapping
            ? getTyOfTypeData(y.it)
            : unreachable();
    byStructure = compareTypesWithoutIds(self, x, y2);
  } else if (data4.it.kind === TypeDataKind.Substitution && y.it.kind === TypeDataKind.Substitution) {
    const { base: x, constraint: c } = data4.it;
    const { base: y2, constraint: d } = y.it;
    const order = compareTypesWithoutIds(self, x, y2);
    byStructure = order !== 0 ? order : compareTypesWithoutIds(self, c, d);
  } else if (data4.it.kind === TypeDataKind.IndexedAccess && y.it.kind === TypeDataKind.IndexedAccess) {
    const { obj: o, index: i } = data4.it;
    const { obj: p, index: j } = y.it;
    const order = compareTypesWithoutIds(self, o, p);
    byStructure = order !== 0 ? order : compareTypesWithoutIds(self, i, j);
  } else if (data4.it.kind === TypeDataKind.Template && y.it.kind === TypeDataKind.Template) {
    const s = data4.it.texts;
    const types2 = data4.it.types;
    const t = y.it.texts;
    const types3 = y.it.types;
    const all = mappedList<SemaAtom, Bytes>(s, item => atoms.bytes(item));
    const list = mappedList<SemaAtom, Bytes>(t, item => atoms.bytes(item));
    const order = orderOfAll(all.all(), list.all(), (x, y) => orderOfBytes(x, y));
    const bySymbol = order !== 0 ? order : compareTypeLists(self, types2, types3);
    byStructure = bySymbol;
  } else if (data4.it.kind === TypeDataKind.Synth && y.it.kind === TypeDataKind.Synth) {
    const x = data4.it.value;
    const y2 = y.it.value;
    // TypeScript orders them by id, in the order `getSpreadType` created them: `mapType`
    // iterates over the left operand, and for each of its members over the right. Likewise
    // `getInstantiationExpressionType`, one expression after the other.
    const createdFrom = x.createdFrom;
    const createdFrom2 = y2.createdFrom;
    let bySymbol: int;
    if (createdFrom !== null && createdFrom2 !== null) {
      const [l, r] = createdFrom;
      const [m, s] = createdFrom2;
      const f = (shape: Pinned<Shape>): [boolean, u32, u32] | null => {
        const instantiationExpression = shape.instantiationExpression;
        if (instantiationExpression === null) return null;
        let file: u32;
        let pos: u32;
        if (instantiationExpression.kind === InstantiationExpressionKind.Expr) {
          const { first: file2, second: e } = instantiationExpression;
          file = file2;
          pos = checkerHir(self, file2).exprs[e].pos;
        } else {
          const { first: file2, second: node } = instantiationExpression;
          file = file2;
          pos = checkerHir(self, file2).types[node].pos;
        }
        return positionInProgramOrder(self, file, pos);
      };
      const f2 = f(x);
      const f22 = (shape: Pinned<Shape>): [boolean, u32, u32] | null => {
        const instantiationExpression = shape.instantiationExpression;
        if (instantiationExpression === null) return null;
        let file: u32;
        let pos: u32;
        if (instantiationExpression.kind === InstantiationExpressionKind.Expr) {
          const { first: file2, second: e } = instantiationExpression;
          file = file2;
          pos = checkerHir(self, file2).exprs[e].pos;
        } else {
          const { first: file2, second: node } = instantiationExpression;
          file = file2;
          pos = checkerHir(self, file2).types[node].pos;
        }
        return positionInProgramOrder(self, file, pos);
      };
      const order = someFirst(f2, f22(y2));
      const order2 = order !== 0 ? order : orderOf(x.spreadRank, y2.spreadRank);
      const order3 = order2 !== 0 ? order2 : compareTypesWithoutIds(self, l, m);
      bySymbol = order3 !== 0 ? order3 : compareTypesWithoutIds(self, r, s);
    } else {
      const singleSignatureArguments = x.singleSignatureArguments;
      const y = y2.singleSignatureArguments;
      if (singleSignatureArguments !== null && y !== null) {
        bySymbol = compareTypesWithoutIds(self, singleSignatureArguments, y);
      } else {
        const x = y !== null;
        const x2 = singleSignatureArguments !== null;
        bySymbol = bitOf(x) - bitOf(x2);
      }
    }
    byStructure = bySymbol !== 0 ? bySymbol : compareTypeMappers(self, x.mapper, y2.mapper);
  } else if (data4.it.kind === TypeDataKind.Cond && y.it.kind === TypeDataKind.Cond) {
    const { mapper: x, distributedOver: m } = data4.it;
    const { mapper: y2, distributedOver: n } = y.it;
    byStructure = compareTypeMappersOfConditionalTypes(self, [x, m], [y2, n]);
  } else if (data4.it.kind === TypeDataKind.TypeParam && y.it.kind === TypeDataKind.TypeParam) {
    // tsgo orders a type parameter and its clones by id. The declared one comes first.
    byStructure = compareTargetsOfTypeMappers(self, data4.it.third, y.it.third);
  } else if (data4.it.kind === TypeDataKind.ReverseMapped && y.it.kind === TypeDataKind.ReverseMapped) {
    const { source: s, mapped: m, of: c } = data4.it;
    const { source: t, mapped: n, of: d } = y.it;
    // TypeScript 7.1: by source, mapped type and constraint. 7.0 falls back to the ids.
    const order = compareTypesWithoutIds(self, s, t);
    const order2 = order !== 0 ? order : compareTypesWithoutIds(self, m, n);
    byStructure = order2 !== 0 ? order2 : compareTypesWithoutIds(self, c, d);
  } else {
    // `ObjectFlagsObjectTypeKindMask`, then `compareTypeMappers`, where a type without a mapper comes last.
    let x: u8;
    matched: {
      switch (data4.it.kind) {
        case TypeDataKind.Anon:
          if (data4.it.origin.kind === OriginKind.Mapped) {
            x = 1;
            break matched;
          }
          break;
        case TypeDataKind.ReverseMapped:
          x = 2;
          break matched;
        case TypeDataKind.EvolvingArray:
          x = 3;
          break matched;
      }
      x = 0;
    }
    let x2: u8;
    matched2: {
      switch (y.it.kind) {
        case TypeDataKind.Anon:
          if (y.it.origin.kind === OriginKind.Mapped) {
            x2 = 1;
            break matched2;
          }
          break;
        case TypeDataKind.ReverseMapped:
          x2 = 2;
          break matched2;
        case TypeDataKind.EvolvingArray:
          x2 = 3;
          break matched2;
      }
      x2 = 0;
    }
    const order = orderOf(x, x2);
    if (order !== 0) {
      byStructure = order;
    } else {
      const again = data4;
      const mapperId = again.it.kind === TypeDataKind.Anon || again.it.kind === TypeDataKind.Fns ? again.it.mapper : null;
      const again2 = y;
      const y2 = again2.it.kind === TypeDataKind.Anon || again2.it.kind === TypeDataKind.Fns ? again2.it.mapper : null;
      if (mapperId !== null && y2 !== null) {
        // TypeScript 7.1: also for two mapped types, without the mapper for the fresh type parameter.
        byStructure = compareTypeMappers(self, mapperId, y2);
      } else {
        const x = y2 !== null;
        const x2 = mapperId !== null;
        byStructure = bitOf(x) - bitOf(x2);
      }
    }
  }
  let x: int;
  if (byStructure !== 0) {
    x = byStructure;
  } else {
    const again = data(self, a);
    let x2: [u8, u32];
    if (
      again.it.kind === TypeDataKind.Anon &&
      (again.it.origin.kind === OriginKind.ObjectLiteral || again.it.origin.kind === OriginKind.WidenedLiteral)
    ) {
      const createdBy = again.it.origin.part4;
      switch (createdBy.kind) {
        case ObjectLiteralCheckKind.ForThisParameter: {
          const member = createdBy.value;
          x2 = [0, ~member >>> 0];
          break;
        }
        case ObjectLiteralCheckKind.ForParent:
        case ObjectLiteralCheckKind.ForAssignmentDeclaration:
          x2 = [1, 0];
          break;
        case ObjectLiteralCheckKind.ForThis:
          x2 = [2, 0];
          break;
      }
    } else {
      x2 = [1, 0];
    }
    const again2 = data(self, b);
    let x3: [u8, u32];
    if (
      again2.it.kind === TypeDataKind.Anon &&
      (again2.it.origin.kind === OriginKind.ObjectLiteral || again2.it.origin.kind === OriginKind.WidenedLiteral)
    ) {
      const createdBy = again2.it.origin.part4;
      // The `checkObjectLiteral` calls for one literal, in the order they return.
      switch (createdBy.kind) {
        case ObjectLiteralCheckKind.ForThisParameter: {
          const member = createdBy.value;
          // The call for a member contains those for the members after it.
          x3 = [0, ~member >>> 0];
          break;
        }
        case ObjectLiteralCheckKind.ForParent:
        case ObjectLiteralCheckKind.ForAssignmentDeclaration:
          x3 = [1, 0];
          break;
        case ObjectLiteralCheckKind.ForThis:
          x3 = [2, 0];
          break;
      }
    } else {
      x3 = [1, 0];
    }
    const x4 = x2[0];
    const x5 = x3[0];
    const x6 = x2[1];
    const x7 = x3[1];
    x = orderOf(x4, x5) || orderOf(x6, x7);
  }
  if (x !== 0) return x;
  const again = data(self, a);
  let x2: u8;
  matched: {
    switch (again.it.kind) {
      case TypeDataKind.StringLit:
        x2 = bitOf(again.it.fresh);
        break matched;
      case TypeDataKind.NumberLit:
        x2 = bitOf(again.it.fresh);
        break matched;
      case TypeDataKind.BigIntLit:
        x2 = bitOf(again.it.fresh);
        break matched;
      case TypeDataKind.BoolLit:
        x2 = bitOf(again.it.fresh);
        break matched;
      case TypeDataKind.EnumLit:
        x2 = bitOf(again.it.fresh);
        break matched;
      case TypeDataKind.Enum:
        x2 = bitOf(again.it.fresh);
        break matched;
      case TypeDataKind.Anon:
        if (again.it.origin.kind === OriginKind.ObjectLiteral) {
          const isFresh = again.it.origin.part6;
          x2 = bitOf(!isFresh);
          break matched;
        }
        if (again.it.origin.kind === OriginKind.WidenedLiteral) {
          x2 = 2;
          break matched;
        }
        break;
      case TypeDataKind.Synth: {
        const shape = again.it.value;
        x2 = bitOf(shape.isRegular);
        break matched;
      }
      case TypeDataKind.Ref:
      case TypeDataKind.Tuple:
        x2 = bitOf(checkerTypes(self).isArrayLiteral(a)) + 2 * bitOf(checkerTypes(self).isArrayPattern(a));
        break matched;
    }
    x2 = 0;
  }
  const data5 = data(self, b);
  let x3: u8;
  matched2: {
    switch (data5.it.kind) {
      case TypeDataKind.StringLit:
        // Where one type is always created from the other, the order of their ids in tsgo is a function of the two
        // types.
        // `getFreshTypeOfLiteralType`
        x3 = bitOf(data5.it.fresh);
        break matched2;
      case TypeDataKind.NumberLit:
        x3 = bitOf(data5.it.fresh);
        break matched2;
      case TypeDataKind.BigIntLit:
        x3 = bitOf(data5.it.fresh);
        break matched2;
      case TypeDataKind.BoolLit:
        x3 = bitOf(data5.it.fresh);
        break matched2;
      case TypeDataKind.EnumLit:
        x3 = bitOf(data5.it.fresh);
        break matched2;
      case TypeDataKind.Enum:
        x3 = bitOf(data5.it.fresh);
        break matched2;
      case TypeDataKind.Anon:
        if (data5.it.origin.kind === OriginKind.ObjectLiteral) {
          const isFresh = data5.it.origin.part6;
          // `checkObjectLiteral`, `getRegularTypeOfObjectLiteral`, `getWidenedTypeOfObjectLiteral`
          x3 = bitOf(!isFresh);
          break matched2;
        }
        if (data5.it.origin.kind === OriginKind.WidenedLiteral) {
          x3 = 2;
          break matched2;
        }
        break;
      case TypeDataKind.Synth: {
        const shape = data5.it.value;
        x3 = bitOf(shape.isRegular);
        break matched2;
      }
      case TypeDataKind.Ref:
      case TypeDataKind.Tuple:
        // `createArrayLiteralType`, `getTypeFromArrayBindingPattern`
        x3 = bitOf(checkerTypes(self).isArrayLiteral(b)) + 2 * bitOf(checkerTypes(self).isArrayPattern(b));
        break matched2;
    }
    x3 = 0;
  }
  return orderOf(x2, x3);
}

/**
 * `CompareTypes`: the order of a union's constituents, and of an origin that is a union. Where tsgo falls back to
 * the type ids, this falls back to `contentOrder`.
 */
function compareTypes(self: Checker, a: TypeId, b: TypeId): int {
  "use inline";
  const data2 = data(self, a);
  const data3 = data(self, b);
  if (data2.it.kind === TypeDataKind.Intersection && data3.it.kind === TypeDataKind.Intersection) {
    const [s, t]: [TypeId, TypeId] = membersThatOrderIntersections(self, a, b);
    return compareTypesOrderedBy(self, s, t);
  }
  return compareTypesOrderedBy(self, a, b);
}

/**
 * `compareTypeLists` calls `CompareTypes`, so the first pair of distinct members decides the order of two
 * intersections, by id if nothing else orders that pair.
 */
function membersThatOrderIntersections(self: Checker, a: TypeId, b: TypeId): [TypeId, TypeId] {
  let s: TypeId = a;
  let t: TypeId = b;
  for (;;) {
    const data2 = data(self, s);
    const data3 = data(self, t);
    if (!(data2.it.kind === TypeDataKind.Intersection && data3.it.kind === TypeDataKind.Intersection)) break;
    const shortList = data2.it.value;
    const y = data3.it.value;
    if (shortList.length !== y.length) break;
    if (compareTypeNames(self, s, t) !== 0) break;
    const all = shortList;
    const all2 = y;
    const count = Math.min(all.length, all2.length);
    let found: [u32, u32] | null = null;
    for (let i = 0; i < count; i++) {
      const item = all[i];
      const item2 = all2[i];
      if (item !== item2) {
        found = [item, item2];
        break;
      }
    }
    if (found === null) break;
    const [first, second] = found;
    s = first;
    t = second;
  }
  return [s, t];
}

/** `CompareTypes` for `s` and `t`, which decide the order of two types. See `membersThatOrderIntersections`. */
function compareTypesOrderedBy(self: Checker, s: TypeId, t: TypeId): int {
  const order = compareTypesWithoutIds(self, s, t);
  return order !== 0 ? order : contentOrder(self, s, t);
}

/** See `Types.contentOrder`. */
export function contentOrder(self: Checker, a: TypeId, b: TypeId): int {
  return checkerTypes(self).contentOrder(a, b);
}

/** `slices.BinarySearchFunc(types, t, CompareTypes)`. Only a type and itself compare equal. */
export function binarySearchTypes(self: Checker, types: Lasting<TypeId[]>, t: TypeId): usize | ThrownUsize {
  const result = searchBy(types, given => compareTypes(self, given, t));
  if (result instanceof ThrownUsize) return result;
  return result;
}

/** `insertType` */
function insertType(self: Checker, types: Pinned<Vec<TypeId>>, t: TypeId): void {
  "use inline";
  const result = binarySearchTypes(self, types.all(), t);
  if (result instanceof ThrownUsize) {
    const index = result.error;
    types.insert(index, t);
  }
}

/**
 * The name, which is the first thing `CompareTypes` orders types with the same `sortOrderFlags` by. All string
 * literals have the same flags and no name, so their text decides.
 */
function sortName(self: Checker, ty: TypeId, flags: u32): Bytes | null {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.StringLit) {
    const value = tyData.it.value;
    return check_Atoms(self).bytes(value);
  }
  if ((flags & NAMED) !== 0) return typeName(self, ty, aliasSymbolOfType(self, ty));
  return null;
}

/** Sorts by `CompareTypes`. */
function sortTypes(self: Checker, types: Lasting<TypeId[]>): void {
  if (types.length < 3) {
    sortPart(types, 0, types.length, (x, y) => compareTypes(self, x, y));
    return;
  }
  const ranked2 = pinned(new Vec<Ranked>(640));
  ranked2.reserve(types.length);
  for (const type2 of types) ranked2.push(ranked(self, type2));
  sortRanked(self, ranked2.all());
  const rankeds = ranked2.all();
  const count = Math.min(types.length, rankeds.length);
  for (let i = 0; i < count; i++) {
    const sorted = rankeds[i];
    types[i] = sorted.ty;
  }
}

function ranked(self: Checker, ty: TypeId): Ranked {
  return new Ranked(ty, sortOrderFlags(self, ty), /* name */ null, /* nameStart */ 0xffffffffffffffffn, /* hasName */ false);
}

function lookUpName(self: Checker, ranked: Ref<Ranked>): void {
  "use inline";
  if (!ranked.value.hasName) {
    const next = sortName(self, ranked.value.ty, ranked.value.flags);
    ranked.value = ranked.value.withName(next);
    const nextStartOfName = startOfName(ranked.value.name);
    ranked.value = ranked.value.withNameStart(nextStartOfName);
    ranked.value = ranked.value.withHasName(true);
  }
}

/**
 * Sorts by `CompareTypes`. Duplicates end up next to each other.
 *
 * FOR SPEED: `CompareTypes` orders by the flags, then by the names. tsgo reads both from the type. Here a type's
 * alias is found through its declaration, so each type's name is looked up once instead of for every comparison.
 */
function sortRanked(self: Checker, types: Lasting<Ranked[]>): void {
  for (let i = 0; i < types.length; i++) {
    const ref = new Ref<Ranked>(types[i]);
    lookUpName(self, ref);
    types[i] = ref.value;
  }
  sortPart(types, 0, types.length, (x, y) => {
    const order = orderOf(x.flags, y.flags);
    return order !== 0 ? order : x.compareNames(y);
  });
  const buffer = pinned(new Vec<Ranked>());
  const iterator: Pinned<ChunkByMut<Ranked>> = new ChunkByMut<Ranked>(
    types,
    (a, b) => a.flags === b.flags && (a.name === null || b.name === null ? a.name === null && b.name === null : isSame(a.name, b.name)),
  );
  for (let sameNameGroup = iterator.next(); sameNameGroup !== null; sameNameGroup = iterator.next()) {
    if (sameNameGroup.length < 2) continue;
    const compare = (a: Ranked, b: Ranked): int => {
      if (a.ty === b.ty) return 0;
      return compareTypes(self, a.ty, b.ty);
    };
    mergeSortBy(sameNameGroup, compare, buffer);
  }
}

/**
 * FOR SPEED: fills the empty `members` with the deduplicated members of `actual` in `CompareTypes` order, without
 * sorting what's already sorted. Returns false if `members` is still empty and the caller has to sort.
 *
 * Most of the types a union is built from are unions, whose members are sorted. The caller also has to look at
 * the members if one of them is `any` or `unknown`, which absorb the whole union.
 */
function addInOrder(self: Checker, members: Pinned<Vec<TypeId>>, actual: Lasting<TypeId[]>): boolean {
  let runs: usize = 0;
  let total: usize = 0;
  for (const ty of actual) {
    // `any` and `unknown` have the lowest flags, so they come first.
    const all = check_Parts(self, ty);
    total += all.length;
    if (all.length > 0) {
      const first = all[0];
      if ((checkerFlags(self, first) & (ANY | UNKNOWN)) !== 0) return false;
    }
    const more = bitOf(isUnion(self, ty));
    runs += more;
  }
  // Two types that aren't unions take one comparison either way.
  if (runs === 0 && actual.length < 3) return false;
  self.idsInUse.lend(members, total);
  // Next to a single union, the search for a type's position also tells whether the union already has it.
  if (runs < 2 || !joinByPosition(self, members, actual)) mergeSortedRuns(self, members, actual);
  return true;
}

/**
 * FOR SPEED: narrowing removes members from a union, and where the branches join, the remaining members are
 * combined again. If the members of each of `actual` are a subsequence of one union's members, then their union
 * has the members at all those positions, in that order, and nothing needs to be compared. The longest of `actual` is
 * tried. Returns false if `members` is still empty.
 */
function joinByPosition(self: Checker, members: Pinned<Vec<TypeId>>, actual: Lasting<TypeId[]>): boolean {
  const all: Lasting<u32[]> = [];
  let total: usize = 0;
  let typeIds = all;
  for (const ty of actual) {
    const parts = check_Parts(self, ty);
    total += parts.length;
    if (parts.length > typeIds.length) typeIds = parts;
  }
  // Each of `actual` is searched for from the start of `all`, which isn't worth it if `all` is much longer than
  // the requested union.
  if (actual.length * typeIds.length > MAX_STEPS_PER_POSITION * total) return false;
  const positions = positionsIn(self, typeIds, actual);
  if (positions === null) return false;
  const positionsAll = positions.all();
  for (let part = 0; part < positionsAll.length; part++) {
    const word = positionsAll[part];
    const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
    for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) members.push(typeIds[part * 64 + next]);
  }
  return true;
}

/**
 * Returns the positions of the members of `actual` in `all`, the members of a union, if `all` has every one of
 * them. A type that isn't a union counts as its only member.
 */
function positionsIn(self: Checker, all: Lasting<TypeId[]>, actual: Lasting<TypeId[]>): Pinned<Vec<u64>> | null {
  const positions = pinned(newPositionSet(all.length));
  for (const ty of actual) {
    let after: usize = 0;
    for (const member of check_Parts(self, ty)) {
      const position = positionFrom(after, all.length, i => all[i] === member);
      if (position === null) return null;
      after += position + 1;
      positionSetInsert(positions, after - 1);
    }
  }
  return positions;
}

let rankedHere: PerThread<Pinned<RoomOnLoan<Ranked>> | null> = null;

let singlesHere: PerThread<Pinned<RoomOnLoan<Ranked>> | null> = null;

const roomForSingles = (): Pinned<RoomOnLoan<Ranked>> => (singlesHere ??= pinned(new RoomOnLoan<Ranked>()));

const roomForRanked = (): Pinned<RoomOnLoan<Ranked>> => (rankedHere ??= pinned(new RoomOnLoan<Ranked>()));

/** Merges the members of `actual`. */
function mergeSortedRuns(self: Checker, members: Pinned<Vec<TypeId>>, actual: Lasting<TypeId[]>): void {
  const unions = pinned(new Vec<Lasting<u32[]>>(64));
  // The types that aren't unions form one run. They're sorted unless they're already in order.
  const singles = pinned(new Vec<Ranked>(640));
  const loan = actual.length > singles.room.length ? roomForSingles().borrow(actual.length) : null;
  if (loan !== null) singles.moveTo(loan);
  let areInOrder: boolean = true;
  for (const ty of actual) {
    const parts = check_Parts(self, ty);
    if (parts.length !== 0) {
      if (parts.length === 1) {
        const ty = parts[0];
        let single = ranked(self, ty);
        if (areInOrder) {
          const last = singles.length - 1;
          if (singles.length > 0) {
            const ref = new Ref<Ranked>(singles.room[last]);
            const ref2 = new Ref<Ranked>(single);
            const result = compareRanked(self, ref, ref2);
            singles.room[last] = ref.value;
            single = ref2.value;
            areInOrder = result < 0;
          }
        }
        singles.push(single);
      } else {
        unions.push(parts);
      }
    }
  }
  if (!areInOrder) {
    sortRanked(self, singles.all());
    singles.dedup((x, y) => x.ty === y.ty);
  }
  if (unions.length === 0) {
    for (const single of singles.all()) members.push(single.ty);
  } else if (unions.length === 1 && (singles.length <= 1 || singles.length * MUCH_LONGER <= unions.room[0].length)) {
    insertIntoRun(self, members, unions.room[0], singles.all());
  } else {
    mergeRuns(self, members, unions.all(), singles.all());
  }
  if (loan !== null) roomForSingles().giveBack(loan);
}

/**
 * Adds the members of `run` and `singles`, two sorted runs, to `members`, deduplicated and in order.
 * Binary-searches for the position of each of `singles` and copies the rest.
 */
function insertIntoRun(self: Checker, members: Pinned<Vec<TypeId>>, run: Lasting<TypeId[]>, singles: Lasting<Ranked[]>): void {
  let from: usize = 0;
  for (let i = 0; i < singles.length; i++) {
    const high = run.length;
    let low: usize = from;
    let high2: usize = high;
    while (low < high2) {
      const middle = Math.trunc((low + high2) / 2);
      let member = ranked(self, run[middle]);
      const ref = new Ref<Ranked>(member);
      const ref2 = new Ref<Ranked>(singles[i]);
      const result = compareRanked(self, ref, ref2);
      member = ref.value;
      singles[i] = ref2.value;
      if (result < 0) low = middle + 1;
      else high2 = middle;
    }
    members.add(subarray(run, from, low));
    if (!(low < run.length && run[low] === singles[i].ty)) members.push(singles[i].ty);
    from = low;
  }
  members.add(subarray(run, from));
}

/** Merges `unions` and `singles`, all of them sorted runs, into one deduplicated sorted run. */
function mergeRuns(self: Checker, members: Pinned<Vec<TypeId>>, unions: Lasting<Lasting<TypeId[]>[]>, singles: Lasting<Ranked[]>): void {
  const runs = pinned(new Vec<Ranked>(640));
  const merged = pinned(new Vec<Ranked>(640));
  let total = singles.length;
  for (const run of unions) total += run.length;
  const loan = total > runs.room.length ? roomForRanked().borrow(2 * total) : null;
  if (loan !== null) {
    runs.moveTo(subarray(loan, 0, total));
    merged.moveTo(subarray(loan, total, 2 * total));
  }
  let runs2 = runs;
  let merged2 = merged;
  // Where each run ends.
  let ends: Pinned<Vec<usize>> = new Vec<usize>(64);
  const end = unions.length + bitOf(singles.length !== 0);
  for (let at = 0; at < end; at++) {
    const start = runs2.length;
    if (at < unions.length) {
      const run = unions[at];
      for (const item of run) runs2.push(ranked(self, item));
    } else {
      runs2.add(singles);
    }
    // A run that begins after the end of the previous run extends it.
    const before = subarray(runs2.room, 0, start);
    const added = subarray(runs2.room, start, runs2.length);
    const last = before.length - 1;
    if (before.length > 0) {
      const ref = new Ref<Ranked>(before[last]);
      const ref2 = new Ref<Ranked>(added[0]);
      const result = compareRanked(self, ref, ref2);
      before[last] = ref.value;
      added[0] = ref2.value;
      if (result < 0) ends.length > 0 ? ends.pop() : null;
    }
    ends.push(runs2.length);
  }
  if (ends.length > MAX_RUNS_TO_MERGE) {
    sortRanked(self, runs2.all());
    runs2.dedup((x, y) => x.ty === y.ty);
    ends.length = 1;
  }
  // So far no run begins after the end of the previous one.
  let mayFollow: boolean = false;
  while (ends.length > 1) {
    merged2.length = 0;
    const mergedEnds = pinned(new Vec<usize>(64));
    let start: usize = 0;
    const count = Math.trunc((ends.length + 2 - 1) / 2);
    for (let i = 0; i < count; i++) {
      const from = i * 2;
      const to = Math.min(i * 2 + 2, ends.length);
      const pair = subarray(ends.room, from, to);
      const end = pair[pair.length - 1];
      if (pair.length === 2) {
        const middle = pair[0];
        const at = middle - start;
        const to = start + at;
        const from3 = start + at;
        const left = subarray(runs2.room, start, to);
        const right = subarray(runs2.room, from3, end);
        mergeTwoRuns(self, left, right, mayFollow, merged2);
      } else {
        merged2.add(subarray(runs2.room, start, end));
      }
      mergedEnds.push(merged2.length);
      start = end;
    }
    const old = runs2;
    runs2 = merged2;
    merged2 = old;
    ends = mergedEnds;
    mayFollow = true;
  }
  members.reserve(runs2.length);
  for (const item of runs2.all()) members.push(item.ty);
  if (loan !== null) roomForRanked().giveBack(loan);
}

/**
 * Merges `left` and `right` into `merged`, deduplicated and in order. Neither is empty. `mayFollow`: `right` may
 * begin after the end of `left`.
 */
function mergeTwoRuns(
  self: Checker,
  left: Lasting<Ranked[]>,
  right: Lasting<Ranked[]>,
  mayFollow: boolean,
  merged: Pinned<Vec<Ranked>>,
): void {
  const last = left.length - 1;
  if (mayFollow) {
    const ref = new Ref<Ranked>(left[last]);
    const ref2 = new Ref<Ranked>(right[0]);
    const result = compareRanked(self, ref, ref2);
    left[last] = ref.value;
    right[0] = ref2.value;
    if (result < 0) {
      merged.add(left);
      merged.add(right);
      return;
    }
  }
  let long: Lasting<Ranked[]>;
  let short: Lasting<Ranked[]>;
  if (left.length >= right.length) {
    long = left;
    short = right;
  } else {
    long = right;
    short = left;
  }
  if (short.length * MUCH_LONGER <= long.length) {
    // Each search starts at the position found for the previous item.
    let from: usize = 0;
    for (let i = 0; i < short.length; i++) {
      const high = long.length;
      let low: usize = from;
      let high2: usize = high;
      while (low < high2) {
        const middle = Math.trunc((low + high2) / 2);
        const ref = new Ref<Ranked>(long[middle]);
        const ref2 = new Ref<Ranked>(short[i]);
        const result = compareRanked(self, ref, ref2);
        long[middle] = ref.value;
        short[i] = ref2.value;
        if (result < 0) low = middle + 1;
        else high2 = middle;
      }
      merged.add(subarray(long, from, low));
      if (low >= long.length || long[low].ty !== short[i].ty) merged.push(short[i]);
      from = low;
    }
    merged.add(subarray(long, from));
    return;
  }
  let i: usize = 0;
  let j: usize = 0;
  while (i < long.length && j < short.length) {
    const ref = new Ref<Ranked>(long[i]);
    const ref2 = new Ref<Ranked>(short[j]);
    const result = compareRanked(self, ref, ref2);
    long[i] = ref.value;
    short[j] = ref2.value;
    if (result < 0) {
      merged.push(long[i]);
      i++;
    } else if (result === 0) {
      // Only a type and itself compare equal.
      j++;
    } else {
      merged.push(short[j]);
      j++;
    }
  }
  merged.add(subarray(long, i));
  merged.add(subarray(short, j));
}

/** `compareTypes`. As in `sortTypes`, a type's name is looked up once. */
function compareRanked(self: Checker, a: Ref<Ranked>, b: Ref<Ranked>): int {
  if (a.value.ty === b.value.ty) return 0;
  if (a.value.flags !== b.value.flags) return orderOf(a.value.flags, b.value.flags);
  lookUpName(self, a);
  lookUpName(self, b);
  const order = a.value.compareNames(b.value);
  return order !== 0 ? order : compareTypes(self, a.value.ty, b.value.ty);
}

/**
 * `containsType` for the members of a union. It tests identity, and comparing two types costs more than a linear
 * scan over hundreds of ids.
 */
export function containsType(self: Checker, types: Lasting<TypeId[]>, t: TypeId): boolean {
  "use inline";
  if (types.length <= 0x200) return types.includes(t);
  return !(binarySearchTypes(self, types, t) instanceof ThrownUsize);
}
