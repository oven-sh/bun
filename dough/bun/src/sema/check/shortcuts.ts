"use on demand";
"use among threads";
import { u64 } from "dough";
import type { Checker } from "./flow.ts";
import { checkerFlags, checkerTypes, everyType, nonCacheableMark, someType } from "./index.ts";
import { ByType } from "./links.ts";
import { mayBeReduced } from "./shape.ts";
import { ENUM_LITERAL, NUMBER_LITERAL, type NewTypes, STRING_LITERAL, type TypeId, mapperIdPack, mapperIdUnpack } from "../types.ts";

/**
 * `Relater.maybeKeys` is searched linearly up to this length. A longer list is mirrored in a hash set. 0 means the
 * hash set is always used.
 */
export const MAYBE_KEYS_LINEAR_LIMIT: usize = 32;

/** Snapshot of the checker's counters. A computation that resolves nothing doesn't change them. */
class CounterSnapshot implements Value {
  constructor(
    readonly work: u64,
    readonly firstNewTypeId: NewTypes,
    readonly nonCacheableMark: [u64, u64],
    readonly instantiationCount: u32,
    readonly reported: usize,
  ) {}

  equals(counterSnapshot: CounterSnapshot): boolean {
    return (
      this.work === counterSnapshot.work &&
      this.firstNewTypeId.equals(counterSnapshot.firstNewTypeId) &&
      this.nonCacheableMark[0] === counterSnapshot.nonCacheableMark[0] &&
      this.nonCacheableMark[1] === counterSnapshot.nonCacheableMark[1] &&
      this.instantiationCount === counterSnapshot.instantiationCount &&
      this.reported === counterSnapshot.reported
    );
  }
}

/**
 * Maps each type to a `u32`, which is 0 until set. It belongs to one checker and stores the same entries as a
 * `FxHashMap<TypeId, u32>` field would. Only the lookup is different.
 */
export class TypeNumbers implements Value {
  constructor(readonly dense: Inline<Pinned<ByType>>) {}

  moved(): TypeNumbers {
    return new TypeNumbers(this.dense.moved());
  }

  static default(): TypeNumbers {
    return new TypeNumbers(ByType.default());
  }

  /** Resets every number to 0 and keeps the memory. */
  clear(this: Pinned<TypeNumbers>): void {
    "use inline";
    this.dense.clear();
  }

  get(this: Pinned<TypeNumbers>, ty: TypeId): u32 {
    return this.dense.get(ty);
  }

  set(this: Pinned<TypeNumbers>, ty: TypeId, number: u32): void {
    this.dense.set(ty, number);
  }

  static default2(): TypeNumbers {
    return TypeNumbers.default();
  }

  /** Removes every entry and keeps the memory. */
  clear2(this: Pinned<TypeNumbers>): void {
    "use inline";
    this.clear();
  }

  get2(this: Pinned<TypeNumbers>, ty: TypeId): TypeId | null {
    "use inline";
    const packed = this.get(ty);
    if (packed === 0) return null;
    return mapperIdUnpack(packed);
  }

  insert(this: Pinned<TypeNumbers>, ty: TypeId, value: TypeId): void {
    this.set(ty, mapperIdPack(value));
  }

  remove(this: Pinned<TypeNumbers>, ty: TypeId): void {
    "use inline";
    if (this.get(ty) !== 0) this.set(ty, 0);
  }

  /** Removes every fact and keeps the memory. */
  clear3(this: Pinned<TypeNumbers>): void {
    "use inline";
    this.clear();
  }

  get3(this: Pinned<TypeNumbers>, ty: TypeId): u32 {
    return this.get(ty);
  }

  has(this: Pinned<TypeNumbers>, ty: TypeId, fact: u32): boolean {
    "use inline";
    return (this.get(ty) & fact) !== 0;
  }

  /** Returns true if any bit of `facts` wasn't set yet. */
  add(this: Pinned<TypeNumbers>, ty: TypeId, facts: u32): boolean {
    "use inline";
    const known = this.get(ty);
    if ((known | facts) >>> 0 === known) return false;
    this.set(ty, (known | facts) >>> 0);
    return true;
  }

  /** Clears the bits in `all`, then sets `facts`. */
  replace(this: Pinned<TypeNumbers>, ty: TypeId, all: u32, facts: u32): void {
    "use inline";
    const known = this.get(ty);
    this.set(ty, ((known & ~all) | facts) >>> 0);
  }
}

/** `ObjectFlagsIsUnknownLikeUnionComputed`, `ObjectFlagsIsUnknownLikeUnion` */
export const UNKNOWN_LIKE_UNION_COMPUTED: u32 = 1;

export const IS_UNKNOWN_LIKE_UNION: u32 = 1 << 1;

/**
 * `ObjectFlagsIsGenericTypeComputed` and its two flags, for a union or an intersection that contains a mapped
 * type. Other unions and intersections store them in `Types.genericObjectFlags`.
 */
export const GENERIC_OBJECT_FLAGS_COMPUTED: u32 = 1 << 2;

export const IS_GENERIC_OBJECT_TYPE: u32 = 1 << 3;
export const IS_GENERIC_INDEX_TYPE: u32 = 1 << 4;

/**
 * See `unionProperty`. Every member of the union has been visited for a property. Facts are stored starting
 * with the second walk. Storing them costs about as much as one walk, and many unions only ever have one
 * property looked up.
 */
export const IS_WALKED_UNION: u32 = 1 << 5;

/**
 * See `unionProperty`. Set on an intersection that is stored as a `MemberFacts.apparentType` or a
 * `MemberFacts.reducedApparentType`.
 */
export const IS_IN_MEMBER_FACTS: u32 = 1 << 6;

export const HAS_REGULAR_TYPE: u32 = 1 << 7;

export function counterSnapshot(self: Checker): CounterSnapshot {
  return new CounterSnapshot(
    self.work,
    checkerTypes(self).firstNewTypeId(),
    nonCacheableMark(self),
    self.instantiationCount,
    self.reported.length,
  );
}

/**
 * True if `ty` has any of the flags in `kind`. Use it instead of matching on the `TypeData` variant where a flag
 * is equivalent (`Types.flagsOf`). Sixteen types' flags share a cache line, while one record fills a whole line.
 */
export function isKind(self: Checker, ty: TypeId, kind: u32): boolean {
  "use inline";
  const flags = checkerFlags(self, ty);
  return (flags & kind) !== 0;
}

/** True for any object type but a mapped type, read from a column instead of the type's record. */
export function isPlainObjectType(self: Checker, ty: TypeId): boolean {
  return checkerTypes(self).isPlainObject(ty);
}

/** True if `mappedOrigin` is `Some`, read from a column instead of the type's record. */
export function isMappedType(self: Checker, ty: TypeId): boolean {
  return checkerTypes(self).isMappedType(ty);
}

/** Equivalent to `every_type(ty, |c, member| c.flags(member) & kind != 0)`. */
export function isEveryTypeOfKind(self: Checker, ty: TypeId, kind: u32): boolean {
  // A type that is neither a union nor an intersection has exactly one flag, so every member matches `kind` if no
  // member has a flag outside `kind`. The exception is an enum member, which also has `ENUM_LITERAL`.
  const values = STRING_LITERAL | NUMBER_LITERAL;
  if ((kind & ENUM_LITERAL) !== 0 && (kind & values) !== values)
    return everyType(self, ty, (c, member) => (checkerFlags(c, member) & kind) !== 0);
  const alsoAllowed = (kind & values) === 0 ? 0 : ENUM_LITERAL;
  // An intersection never matches `kind`, but `memberFlags` reports its constituents' flags instead of its own.
  const others = (checkerTypes(self).memberFlags(ty) & ~(kind | alsoAllowed)) >>> 0;
  return others === 0 && !mayBeReduced(self, ty);
}

/** Equivalent to `some_type(ty, |c, member| c.flags(member) & kind != 0)`. */
export function isSomeTypeOfKind(self: Checker, ty: TypeId, kind: u32): boolean {
  "use inline";
  // `memberFlags` also includes the flags of an intersection's constituents, which aren't members.
  return (
    (checkerTypes(self).memberFlags(ty) & kind) !== 0 &&
    (!mayBeReduced(self, ty) || someType(self, ty, (c, member) => (checkerFlags(c, member) & kind) !== 0))
  );
}

/** True if `ty` is known not to be a fresh literal type and not to contain one. */
export function hasNoFreshLiteral(self: Checker, ty: TypeId): boolean {
  const hasFreshLiteral = checkerTypes(self).hasFreshLiteral(ty);
  return !hasFreshLiteral;
}
