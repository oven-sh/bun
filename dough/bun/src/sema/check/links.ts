"use on demand";
"use among threads";
import { wrappingSub } from "../../../rust/core.ts";
import { at3, at4, with3, with4 } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { subarray, u64, wrapU64 } from "dough";
import type { Checker } from "./flow.ts";
import {
  type Query,
  QueryKind,
  beginScope,
  endScopeAs,
  interruptions as check_Interruptions,
  isInFlight,
  isInnermostTainted,
  nonCacheableMark,
} from "./index.ts";
import { ThrownTaskOpen } from "./records.ts";
import type { Stored } from "./task.ts";
import type { TypeNodeId } from "../hir.ts";
import type { FileId, Sym } from "../program.ts";
import { localNumber } from "../table.ts";
import { type MapperId, type TypeId, mapperIdPack, mapperIdUnpack, typeIdPack, typeIdUnpack } from "../types.ts";

export const enum MappedPart {
  ConstraintType,
  ApparentType,
}

/** Kind of type that a row of `TypeLinks.parts` describes. */
export const enum Kind {
  Conditional,
  Mapped,
}

/** `restrictiveMapper`, `permissiveMapper` and `uniqueLiteralMapper`, which are the same for every type. */
export const enum FixedMapper {
  Restrictive,
  Permissive,
  UniqueLiteral,
}

/** Number of published types per page of `ByType`. */
const PAGE: usize = 128;

/** Maps each type to a number, which is 0 until it's set. */
export class ByType implements Value {
  constructor(
    /** Numbers of the task's own types, indexed by `TypeId.localNumber`. */
    readonly own: Inline<Pinned<Vec<u32>>>,
    /**
     * Indexed by a published type's id divided by `PAGE`. Each item is 1 + the index of the page in `published`, or 0
     * if no number on the page is set. Pages are allocated on demand because a task only looks up a few of the
     * published types.
     */
    readonly pages: Inline<Pinned<Vec<u32>>>,
    readonly published: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): ByType {
    return new ByType(this.own.moved(), this.pages.moved(), this.published.moved());
  }

  become(this: Pinned<ByType>, other: ByType): void {
    this.own.become(other.own);
    this.pages.become(other.pages);
    this.published.become(other.published);
  }

  static default(): ByType {
    "use inline";
    return new ByType(new Vec<u32>(), new Vec<u32>(), new Vec<u32>());
  }

  /** Resets every number to 0 but keeps the allocations. */
  clear(this: Pinned<ByType>): void {
    "use inline";
    const { own, pages, published } = this;
    own.length = 0;
    pages.length = 0;
    published.length = 0;
  }

  get(this: Pinned<ByType>, ty: TypeId): u32 {
    const index = localNumber(ty);
    if (index !== null) return index < this.own.length ? this.own.room[index] : 0;
    const at = Math.trunc(ty / PAGE);
    const page = at < this.pages.length ? this.pages.room[at] : 0;
    const to = Math.trunc(this.published.length / 128);
    const at2 = wrappingSub(page, 1);
    if (at2 < to) {
      const numbers = subarray(this.published.room, at2 * 128, at2 * 128 + 128);
      return numbers[ty % PAGE];
    }
    return 0;
  }

  set(this: Pinned<ByType>, ty: TypeId, number: u32): void {
    const index = localNumber(ty);
    if (index === null) {
      const at = Math.trunc(ty / PAGE);
      let page: u32;
      done2: {
        if (at < this.pages.length) {
          const page2 = this.pages.room[at];
          if (page2 !== 0) {
            page = page2;
            break done2;
          }
        }
        page = this.addPage(at);
      }
      this.published.room[(page - 1) * 128 + (ty % PAGE)] = number;
      return;
    }
    if (index >= this.own.length) this.own.resize(index + 1, 0);
    this.own.room[index] = number;
  }

  addPage(this: Pinned<ByType>, at: usize): u32 {
    "use cold";
    if (at >= this.pages.length) this.pages.resize(at + 1, 0);
    if (Math.trunc(this.published.length / 128) === Math.trunc(this.published.capacity() / 128)) {
    }
    this.published.resize(this.published.length + 128, 0);
    const page = Math.trunc(this.published.length / 128);
    this.pages.room[at] = page;
    return page;
  }
}

class Aliases implements Value {
  constructor(
    /** 0 if the alias hasn't been requested, 1 if the type has no alias, otherwise 2 + the index in `cached`. */
    readonly of: Inline<Pinned<ByType>>,
    readonly cached: Inline<Pinned<Vec<Sym>>>,
  ) {}

  static default(): Aliases {
    "use inline";
    return new Aliases(ByType.default(), new Vec<Sym>());
  }
}

/** See the module docs. */
export class TypeLinks implements Value {
  constructor(
    /** 0 if nothing is cached for the type. Otherwise (1 + the index of its row in `parts`) * 2 + its `Kind`. */
    readonly rows: Inline<Pinned<ByType>>,
    /**
     * Each cell is a `Packed` value, or 0 if it's empty. A conditional type's cells are indexed by the `which`
     * argument of `condPiece`, a mapped type's by `MappedPart`.
     */
    readonly parts: Inline<Pinned<Vec<[u32, u32, u32, u32]>>>,
    /** 0 if nothing is cached for the type. Otherwise 1 + the index of its row in `withFixedMappers`. */
    readonly fixedMapperRows: Inline<Pinned<ByType>>,
    /**
     * `cachedTypes[CachedTypeKindRestrictiveInstantiation]`, `cachedTypes[CachedTypeKindPermissiveInstantiation]` and
     * `uniqueLiteralFilledInstantiation`, indexed by `FixedMapper`. Each cell is a `Packed` type, or 0 if it's empty.
     */
    readonly withFixedMappers: Inline<Pinned<Vec<[u32, u32, u32]>>>,
    /** Number of `forgetRestrictiveInstantiations` calls. */
    public restrictiveResets: u32,
    /**
     * Number of times a part was derived but not cached. A part derived from other parts isn't cached if this changes
     * during its derivation.
     */
    public uncachedDerivations: u64,
    /** True if the task has added to `Program.circularMappedConstraints`. See `Checker.mappedKeys`. */
    public hasFoundCircularMappedConstraint: boolean,
    public aliases: Pinned<Aliases> | null,
  ) {}

  moved(): TypeLinks {
    return new TypeLinks(
      this.rows.moved(),
      this.parts.moved(),
      this.fixedMapperRows.moved(),
      this.withFixedMappers.moved(),
      this.restrictiveResets,
      this.uncachedDerivations,
      this.hasFoundCircularMappedConstraint,
      this.aliases,
    );
  }

  static default(): TypeLinks {
    "use inline";
    return new TypeLinks(
      /* rows */ ByType.default(),
      /* parts */ new Vec<[u32, u32, u32, u32]>(),
      /* fixedMapperRows */ ByType.default(),
      /* withFixedMappers */ new Vec<[u32, u32, u32]>(),
      /* restrictiveResets */ 0,
      /* uncachedDerivations */ 0n,
      /* hasFoundCircularMappedConstraint */ false,
      /* aliases */ null,
    );
  }

  /**
   * Resets to `TypeLinks.default()` but keeps the allocations. Every field is destructured, so adding a field
   * without clearing it here is a compile error.
   */
  clear(this: Pinned<TypeLinks>): void {
    const { rows, parts, fixedMapperRows, withFixedMappers } = this;
    rows.clear();
    parts.length = 0;
    fixedMapperRows.clear();
    withFixedMappers.length = 0;
    this.restrictiveResets = 0;
    this.uncachedDerivations = 0n;
    this.hasFoundCircularMappedConstraint = false;
    const aliases = this.aliases;
    if (aliases !== null) {
      const { of, cached } = aliases;
      of.clear();
      cached.length = 0;
    }
  }

  /** Returns 0 if the part isn't cached. */
  cell(this: Pinned<TypeLinks>, ty: TypeId, kind: Kind, at: usize): u32 {
    "use inline";
    const row = this.rows.get(ty);
    if (row === 0 || (row & 1) !== kind) return 0;
    return at4(this.parts.room[(row >>> 1) - 1], at);
  }

  setCell(this: Pinned<TypeLinks>, ty: TypeId, kind: Kind, at: usize, raw: u32, given: Stored): void {
    let row: u32 = this.rows.get(ty);
    if (row === 0) {
      this.parts.push([0, 0, 0, 0]);
      row = ((this.parts.length << 1) | kind) >>> 0;
      this.rows.set(ty, row);
    }
    const at2 = (row >>> 1) - 1;
    this.parts.room[at2] = with4(this.parts.room[at2], at, raw);
  }

  /** Records that a part was derived outside `Checker.deriveSettled`, so it isn't known to be final. */
  noteUncachedDerivation(this: Pinned<TypeLinks>): void {
    this.uncachedDerivations = wrapU64(this.uncachedDerivations + 1n);
  }

  /** Returns 0 if the instantiation isn't cached. */
  withFixedMapper(this: Pinned<TypeLinks>, mapper: FixedMapper, ty: TypeId): u32 {
    "use inline";
    const row = this.fixedMapperRows.get(ty);
    if (row === 0) return 0;
    return at3(this.withFixedMappers.room[row - 1], mapper);
  }

  cacheWithFixedMapper(this: Pinned<TypeLinks>, mapper: FixedMapper, ty: TypeId, raw: u32, given: Stored): void {
    let row: u32 = this.fixedMapperRows.get(ty);
    if (row === 0) {
      this.withFixedMappers.push([0, 0, 0]);
      row = this.withFixedMappers.length;
      this.fixedMapperRows.set(ty, row);
    }
    const at = row - 1;
    this.withFixedMappers.room[at] = with3(this.withFixedMappers.room[at], mapper, raw);
  }

  /**
   * Discards the cached restrictive instantiations. Call it when `getUniqueTypeParameters` has created type
   * parameters whose constraints are unresolved, possibly under ids that it has used before.
   * `getRestrictiveTypeParameter` returns a type parameter like that unchanged, so the cached results can be stale.
   */
  forgetRestrictiveInstantiations(this: Pinned<TypeLinks>): void {
    const all = this.withFixedMappers.all();
    for (let i = 0; i < all.length; i++) all[i] = [0, all[i][1], all[i][2]];
    this.restrictiveResets = (this.restrictiveResets + 1) >>> 0;
  }

  noteCircularMappedConstraint(this: Pinned<TypeLinks>): void {
    this.hasFoundCircularMappedConstraint = true;
  }

  /** Returns `t.alias.symbol`, or `null` if it hasn't been requested yet. */
  aliasSymbol(this: Pinned<TypeLinks>, ty: TypeId): Sym | null | undefined {
    "use inline";
    const aliases = this.aliases;
    this.aliases = null as Pinned<Aliases> | null;
    if (aliases === null) return undefined;
    const at = aliases.of.get(ty);
    const symbol = at === 0 ? undefined : at === 1 ? null : aliases.cached.room[at - 2];
    this.aliases = aliases;
    return symbol;
  }

  cacheAliasSymbol(this: Pinned<TypeLinks>, ty: TypeId, alias: Sym | null): void {
    const old = this.aliases;
    this.aliases = null as Pinned<Aliases> | null;
    const aliases = old ?? pinned(Aliases.default());
    let number: u32;
    if (alias !== null) {
      aliases.cached.push(alias);
      number = aliases.cached.length + 1;
    } else {
      number = 1;
    }
    aliases.of.set(ty, number);
    this.aliases = aliases;
  }
}

/** Returns the part of `ty` in cell `at` if it's cached and may be read now. */
export function cachedPart(self: Checker, ty: TypeId, kind: Kind, at: usize): TypeId | null {
  "use inline";
  const raw = self.links.cell(ty, kind, at);
  return raw !== 0 && self.indexInfosInInstantiation.length === 0 ? mapperIdUnpack(raw) : null;
}

/** Caches a part. `stored` is the permission that `deriveSettled` returned with it. */
export function cachePart(self: Checker, given: [TypeId, Kind, usize], part: TypeId, stored: Stored): void {
  "use inline";
  const [ty, kind, at] = given;
  self.links.setCell(ty, kind, at, mapperIdPack(part), stored);
}

/** Calls `derive` to get the part for `cell`, and caches it if the rules in the module docs allow. */
export function derivePart(
  self: Checker,
  cell: [TypeId, Kind, usize],
  derive: (a: Checker) => TypeId,
  isSettled: (a: Checker) => boolean,
): TypeId {
  const settled: [TypeId, Stored | null] = deriveSettled(self, derive, (c, given) => isSettled(c));
  const part = settled[0];
  const stored: Stored | null = settled[1];
  if (stored !== null) cachePart(self, cell, part, stored);
  return part;
}

/**
 * Returns the result of `derive`, plus permission to cache it if the rules in the module docs allow. `isSettled`
 * must return true if the entries that `derive` read are final (`isTypeNodeSettled`, `isMapperIdle`). It's
 * called after `derive`, and nothing is looked up before, so `derive` creates everything in the same order as
 * without the cache.
 */
export function deriveSettled<V>(self: Checker, derive: (a: Checker) => V, isSettled: (a: Checker, b: V) => boolean): [V, Stored | null] {
  if (self.indexInfosInInstantiation.length !== 0 || isInnermostTainted(self)) {
    self.links.uncachedDerivations = wrapU64(self.links.uncachedDerivations + 1n);
    return [derive(self), null];
  }
  const interruptions = check_Interruptions(self);
  const limitHits = self.instantiationLimitHits;
  const uncachedDerivations = self.links.uncachedDerivations;
  const scope = beginScope(self);
  const part = derive(self);
  const cacheableMark = nonCacheableMark(self);
  let holds: boolean =
    !(cacheableMark[0] === scope.counters[0] && cacheableMark[1] === scope.counters[1]) || self.lowestTaint <= scope.frames;
  if (!holds) {
    const interruptions2 = check_Interruptions(self);
    holds = !(interruptions2[0] === interruptions[0] && interruptions2[1] === interruptions[1] && interruptions2[2] === interruptions[2]);
  }
  const isOpen =
    holds || self.instantiationLimitHits !== limitHits || self.links.uncachedDerivations !== uncachedDerivations || !isSettled(self, part);
  const endScope = endScopeAs(self, scope, isOpen);
  const stored: Stored | null = endScope instanceof ThrownTaskOpen ? null : endScope;
  if (stored === null) self.links.uncachedDerivations = wrapU64(self.links.uncachedDerivations + 1n);
  return [part, stored];
}

/** Returns `instantiateType(ty, mapper)` for a fixed mapper if it's cached and may be read now. */
export function cachedWithFixedMapper(self: Checker, mapper: FixedMapper, ty: TypeId): TypeId | null {
  "use inline";
  const raw = self.links.withFixedMapper(mapper, ty);
  return raw !== 0 && self.indexInfosInInstantiation.length === 0 ? typeIdUnpack(raw) : null;
}

export function cacheWithFixedMapper(self: Checker, mapper: FixedMapper, ty: TypeId, instantiated: TypeId, stored: Stored): void {
  self.links.cacheWithFixedMapper(mapper, ty, typeIdPack(instantiated), stored);
}

/**
 * True if no `instantiateCached` call with `mapper` is in progress. A call in progress would overwrite the entry
 * that an instantiation with `mapper` has just read or stored.
 */
export function isMapperIdle(self: Checker, mapper: MapperId): boolean {
  return !self.activeMappers.isActive(mapper);
}

/** True if `typeFromNode` reads the type of `node` from `Program.typeNodeTypes` and that entry is final. */
export function isTypeNodeSettled(self: Checker, file: FileId, node: TypeNodeId): boolean {
  "use inline";
  const q: Query = { kind: QueryKind.TypeNode, first: file, second: node };
  return self.p.typeNodeTypes.get(self.task, [file, node]) !== null && !isInFlight(self, q);
}

// From src/sema/check/links.rs:
// A part is cached only when deriving it again would compute nothing and return the same value for the rest of the
// task. Skipping the derivation is then unobservable, except for the two effects described at the end. The rules:
// - The cache belongs to one checker, and so to one task. Other tasks can't see it, and none of its ids outlive the
//   task. A task publishes the same things with and without it.
// - An alias only needs interning, so it's cached immediately. It depends only on the type's interning key and the
//   program.
// - Any other part is `instantiate(declared, mapper)`. It's cached if both steps read a final entry (`derive_part`):
//   - `declared` is in a table, and no computation in progress will overwrite it. If a type node is in progress
//     several times, the outermost evaluation stores last (`is_type_node_settled`).
//   - The result is in `Program::instantiations`. `instantiate_cached` only stores a result there if it was computed
//     without a cycle, a limit, or a rejection. Also, no instantiation with `mapper` is in progress, because the outer
//     of two instantiations with the same key stores last (`is_mapper_idle`).
// - A part derived from other parts is cached only if all of them are. See `TypeLinks::uncached_derivations`.
// - Nothing is read while `index_infos_in_instantiation` isn't empty. `instantiate` ignores older results then too.
