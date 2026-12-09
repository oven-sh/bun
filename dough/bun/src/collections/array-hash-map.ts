"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../rust/bytes.ts";
import { type Aim, ToItem, ToPlace, aim, oneOf } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { type ListLike, Vec, type VecLike, filled, pinned, vecOf } from "../../rust/vec.ts";
import { int, subarray, swap, u64, wrapU64 } from "dough";
import {
  Chunk,
  ComposesEntry,
  OfBytes2,
  OfBytes3,
  OfHtmlBundleRoute,
  RecordsAtPlugins,
  StaticRoute,
  Table,
  cloneBuiltInModule,
  cloneTypeConfig,
  propertyLiteralEqPartialEq,
  propertyLiteralHash_1255,
  ptrSSLConfigEq,
  ptrSSLConfigHash,
} from "../ahead.ts";
import type { Index } from "../ast/base.ts";
import { internalBitFlagsDefault } from "../ast/e.ts";
import { type AstRef, type Loc, refEq, refHash } from "../ast/index.ts";
import type { NamedExport, PropertyUse } from "../ast/nodes.ts";
import { type ReplaceableExport, cloneReplaceableExport } from "../ast/runtime.ts";
import type { Adapter } from "../ast/server-component-boundary.ts";
import type { Use } from "../ast/symbol.ts";
import { copyLowercase } from "../bun-alloc/index.ts";
import type { CoreString } from "../bun-core/string/index.ts";
import { genericIndexDefault } from "../bun-core/util.ts";
import type { BuiltInModule } from "../bundler/bundle-v2.ts";
import type { CrossChunkImportItem } from "../bundler/chunk.ts";
import type { ParseTask } from "../bundler/parse-task.ts";
import { type AutoBitSet, copyAutoBitSet } from "./bit-set.ts";
import type { ArrayIdentityContext, ArrayIdentityContextU64 } from "./identity-context.ts";
import { GetOrPutResult as CollectionsGetOrPutResult } from "./index.ts";
import { identity, sortIndices } from "./index-sort.ts";
import {
  atomEq,
  atomicU32Default,
  atomicUsizeDefault,
  boxU8sEqPartialEq,
  boxU8sHash,
  cssEntryPointMetaDefault,
  i32Default,
  i32Eq,
  i32Hash,
  idEq,
  optionNonNullc_voidEq,
  optionNonNullc_voidHash,
  strEqPartialEq,
  strHash,
  stringDefault1,
  u32Hash,
  u64Hash,
  vecCrossChunkImportItemDefault,
  vecU8EqPartialEq,
  vecU8Hash,
} from "../common/answers.ts";
import { dropParseTask } from "../common/members.ts";
import { ownEq, ownEq2, ownEql2, ownHash3, throughhash2_void } from "../common/traits.ts";
import type { CustomMediaRule } from "../css/rules/custom-media.ts";
import type { SeenDeclKey } from "../css/rules/supports.ts";
import type { HashTableValue } from "../dotenv/env-loader.ts";
import type { SSLConfig } from "../http/ssl-config.ts";
import type { Dependency } from "../install-types/resolver-hooks.ts";
import type { LinkedMember } from "../install/lockfile.ts";
import type { MapEntry as WorkspacePackageJsoncacheMapEntry } from "../install/package-manager/workspace-package-jsoncache.ts";
import type { PeerDecl } from "../install/pnpm.ts";
import type { ParsePassSymbolUse } from "../js-parser/parser.ts";
import type { CustomLoader } from "../jsc/node-module-module.ts";
import type { Strong } from "../jsc/strong.ts";
import { HashMap, type Values } from "../model/hashbrown/map.ts";
import { type RawEntryMut, RawEntryMutKind, type RawVacantEntryMut } from "../model/hashbrown/raw-entry.ts";
import "../model/hashbrown/table.ts";
import { FxHasher } from "../model/rustc-hash.ts";
import type { Path } from "../paths/index.ts";
import type { RefPtr } from "../ptr/index.ts";
import type { CompilerErrorDetail, SourceLocation } from "../react-compiler/diagnostics/index.ts";
import type { IdentifierId, PropertyLiteral, VariableBinding } from "../react-compiler/hir/index.ts";
import type { TypeConfig } from "../react-compiler/hir/type-config.ts";
import type { NonLocalImportSpecifier } from "../react-compiler/imports.ts";
import type { DependencyNodeEntry } from "../react-compiler/inference/propagate-scope-dependencies-hir.ts";
import type { Entry as ResolverFsEntry } from "../resolver/fs.ts";
import type { Flags } from "../runtime/bake/dev-server/bundle.ts";
import type { OwnerPacked } from "../runtime/bake/dev-server/serialized-failure.ts";
import type { Key } from "../runtime/bake/dev-server/source-map-store.ts";
import type { EffectiveUrlContext, EncodedPattern } from "../runtime/bake/router/pattern.ts";
import type { Route } from "../runtime/server/htmlbundle.ts";
import type { ArrayHashContext, SemverStringString } from "../semver/index.ts";
import type { Process } from "../spawn/process.ts";
import { OneShotHasher, hash } from "../wyhash/index.ts";

/** wyhash(seed=0) truncated to u32. */
export function hashString(s: Bytes): u32 {
  return int(hash(s) & 0xffffffffn);
}

/** Default context: driven through `Hash` + `Eq`. */
export class AutoContext implements Value {
  static default(): AutoContext {
    return AutoContext.default2();
  }

  static default2(): AutoContext {
    return new AutoContext();
  }

  hash<K_>(key: K_, hash: (astRef: K_, state: Pinned<FxHasher>) => void): u32 {
    "use inline";
    // Keys here are small POD (`Ref`, `u32`, indices). FxHash is a single
    // mul+rotate per word — measurably cheaper than wyhash's `mum` fold for
    // 8-byte keys, and what rustc uses for the same workload shape;
    // nothing persists these hashes across runs.
    const h = pinned(FxHasher.default());
    hash(key, h);
    // @truncate
    return int(h.finish() & 0xffffffffn);
  }

  eql<K_>(a: K_, b: K_, bIndex: usize, eq: (astRef: K_, other: K_) => boolean): boolean {
    return eq(a, b);
  }
}

/** Byte-slice keys hashed with wyhash. */
export class StringContext implements Value {
  static default(): StringContext {
    return StringContext.default2();
  }

  static default2(): StringContext {
    return new StringContext();
  }

  hash(key: Bytes): u32 {
    return hashString(key);
  }

  eql(a: Bytes, b: Bytes, bIndex: usize): boolean {
    return isSame(a, b);
  }
}

/**
 * Lifts an `ArrayHashContext<[u8]>` to operate on `Box<[u8]>` keys by
 * delegating to the underlying byte slice. Used as the inner context for
 * `StringArrayHashMap` so methods reached via `Deref` (e.g. `putNoClobber`,
 * `remove`, `entry`) compute the *same* u32 hash as the wrapper's
 * `&[u8]`-taking methods — otherwise the two paths disagree and lookups miss.
 */
export class BoxedSliceContext implements Value {
  constructor(readonly value: StringContext) {}

  static default(): BoxedSliceContext {
    return BoxedSliceContext.default2();
  }

  static default2(): BoxedSliceContext {
    return new BoxedSliceContext(StringContext.default2());
  }

  hash(key: Bytes): u32 {
    return this.value.hash(key);
  }

  eql(a: Bytes, b: Bytes, bIndex: usize): boolean {
    return this.value.eql(a, b, bIndex);
  }
}

/**
 * Result of `get_or_put*`. When `found_existing == false`, `*value_ptr` is a
 * freshly-defaulted slot the caller is expected to overwrite (the value type
 * carries a `Default` bound on the inserting paths).
 */
export class GetOrPutResult<K_, V, U, W> implements Value {
  constructor(
    public foundExisting: boolean,
    readonly index: usize,
    readonly keyPtr: U,
    public valuePtr: W,
  ) {}

  moved(): GetOrPutResult<K_, V, U, W> {
    return new GetOrPutResult<K_, V, U, W>(this.foundExisting, this.index, this.keyPtr, this.valuePtr);
  }
}

/** Owned key/value pair returned by the `fetch_*_remove` methods. */
export class KV<K_, V> implements Value {
  constructor(readonly value: V) {}
}

/** Iterator entry — both halves mutable. */
export class Entry<K_, V, U> implements Value {
  constructor(
    readonly keyPtr: Aim<K_>,
    readonly valuePtr: U,
  ) {}
}

/** Insertion-order iterator yielding `Entry`. */
export class Iter<K_, V> implements Value {
  constructor(
    public keys: Lasting<K_[]> | null,
    readonly values: Lasting<V[]> | null,
    readonly len: usize,
    public index: usize,
  ) {}

  next<V, U>(this: Pinned<Iter<K_, V>>): Entry<K_, V, U> | null {
    "use inline";
    if (this.index >= this.len) return null;
    const i = this.index;
    this.index++;
    return new Entry<K_, V, U>(oneOf(this.keys!, i), oneOf(this.values!, i) as U);
  }
}

/**
 * At or below this many entries the hash-prefiltered linear scan over
 * `hashes` wins (the whole `Vec<u32>` fits in one cache line); above it we
 * build/maintain the SwissTable index.
 */
export const INDEX_THRESHOLD: usize = 8;

/**
 * Widen the cached `u32` entry hash to the `u64` hashbrown probes with. The
 * SwissTable control byte is `h2 = top 7 bits of the 64-bit hash`; if we fed
 * the raw `u32` zero-extended, every entry would land in the same h2 group
 * and probing would degrade to a scan. Splitting the low/high halves into
 * both lanes keeps h2 well-distributed without rehashing the key.
 */
function spreadHash(h: u32): u32 {
  "use inline";
  return int(wrapU64(u64(h) * 0x9e3779b97f4a7c15n) >> 32n);
}

/** At most half of them are taken: by the number of an entry, counted from 1, under the bits of its hash that do not say where it is. */
export class Slots implements Value {
  constructor(public all: Lasting<u32[]>) {}

  clone(this: Pinned<Slots>): Slots {
    return new Slots(this.all.slice());
  }

  find(this: Pinned<Slots>, h: u32, isIt: (a: u32) => boolean): usize | null {
    "use inline";
    const all = this.all;
    const mask = (all.length - 1) >>> 0;
    const hash = spreadHash(h);
    for (let at: u32 = (hash & mask) >>> 0; ; at = ((at + 1) & mask) >>> 0) {
      const slot = all[at];
      if (slot === 0) return null;
      const i = (((slot & mask) >>> 0) - 1) >>> 0;
      if ((slot ^ hash) >>> 0 <= mask && isIt(i)) return i;
    }
  }

  /** The slot of entry `i`, or the free one where the search for it ends */
  slotOf(this: Pinned<Slots>, h: u32, i: usize): u32 {
    "use inline";
    const all = this.all;
    const mask = (all.length - 1) >>> 0;
    let at: u32 = (spreadHash(h) & mask) >>> 0;
    while (all[at] !== 0 && (all[at] & mask) >>> 0 !== i + 1) at = ((at + 1) & mask) >>> 0;
    return at;
  }

  put(this: Pinned<Slots>, at: u32, h: u32, i: usize): void {
    "use inline";
    this.all[at] = ((spreadHash(h) & ~(this.all.length - 1)) | (i + 1)) >>> 0;
  }

  /** Entry `last` has taken the place of `removed` in `hashes`, unless they are the same. */
  remove(this: Pinned<Slots>, hashes: Lasting<u32[]>, removed: usize, removedHash: u32, last: usize): void {
    "use noinline";
    const all = this.all;
    const mask = (all.length - 1) >>> 0;
    let hole = this.slotOf(removedHash, removed);
    if (all[hole] !== 0) {
      for (let at: u32 = ((hole + 1) & mask) >>> 0; all[at] !== 0; at = ((at + 1) & mask) >>> 0) {
        const i = ((all[at] & mask) >>> 0) - 1;
        const home = (spreadHash(hashes[i === last ? removed : i]) & mask) >>> 0;
        if (((at - home) & mask) >>> 0 < ((at - hole) & mask) >>> 0) continue;
        all[hole] = all[at];
        hole = at;
      }
      all[hole] = 0;
    }
    if (last === removed) return;
    const at = this.slotOf(hashes[removed], last);
    if (all[at] !== 0) this.put(at, hashes[removed], removed);
  }
}

/**
 * Append entry index `i` (cached hash `h`) to the accelerator. Outlined so the
 * `RawTable<u32>::{insert_unique, reserve_rehash}` it monomorphizes live in
 * `bun_collections` instead of being cloned into every generic
 * `pushEntry::<K,V,C,A>` instantiation downstream. The extra call frame is
 * ~5 cycles against a ~30-cycle SwissTable insert; the win is one hot copy
 * the linker can order instead of N scattered ones.
 */
function indexInsertUnique(index: Pinned<Slots>, hashes: Lasting<u32[]>, i: u32, h: u32): void {
  "use noinline";
  if (hashes.length * 2 > index.all.length) index.all = rebuildIndexFromHashes(hashes, 0).all;
  else index.put(index.slotOf(h, i), h, i);
}

/**
 * Build a fresh `hash → entry index` accelerator from a cached-hash column,
 * pre-sized to `capacity` (clamped up to the number of entries already
 * present). Passing the owning map's *column capacity* here — not just
 * `hashes.len()` — means a map that was `reserve()`d up front gets an index
 * big enough for its final size the moment it first crosses
 * `INDEX_THRESHOLD`, so the per-`pushEntry` SwissTable grow path never
 * runs again.
 *
 * Free fn (no `K`/`V`/`C` in scope) + `#[inline(never)]` so this — and the
 * `HashTable.withCapacity` / grow path inside it — is one symbol shared by
 * every `ArrayHashMap` instantiation that uses the same `A` (only two ZST
 * allocators exist today: `Global` and `AstAlloc`). Boxed so the caller
 * can store it as `Option<Box<…>>` (8 B header vs the 32 B inline `HashTable`).
 */
function rebuildIndexFromHashes(hashes: Lasting<u32[]>, capacity: usize): Slots {
  "use cold";
  let size = INDEX_THRESHOLD * 4;
  while (size < Math.max(capacity, hashes.length) * 2) size *= 2;
  const table = pinned(new Slots(filled<u32>(size, 0)));
  for (let i = 0; i < hashes.length; i++) table.put(table.slotOf(hashes[i], i), hashes[i], i);
  return new Slots(table.all);
}

/**
 * Insertion-ordered hash map with contiguous key / value storage.
 *
 * `A` routes the three column `Vec`s and (for `StringArrayHashMap`) the
 * per-key `Box<[u8], A>` through the same allocator, so an
 * `ArrayHashMap<_, _, _, AstAlloc>` is bulk-freed by the AST arena's
 * `mi_heap_destroy` instead of leaking on the global heap when its owning AST
 * node never has `Drop` run (the `BabyList` pattern — same motivation as
 * `Vec<T, AstAlloc>` for `G.DeclList`/`PropertyList`, and
 * `StringHashMap<V, AstAlloc>` for `Scope.members`).
 */
export class ArrayHashMap<K_, V, C = AutoContext, U extends VecLike<V> = Vec<V>> implements Value {
  constructor(
    readonly keys: Inline<Pinned<Vec<K_>>>,
    readonly values: Inline<Pinned<U>>,
    readonly hashes: Inline<Pinned<Vec<u32>>>,
    /**
     * `hash → entry index` accelerator. `null` below `INDEX_THRESHOLD`
     * entries. Stores `u32` indices; the table is hashed by `spreadHash`
     * of `self.hashes[i]` so lookups never re-hash `K`. Kept in sync with
     * the column vecs by every mutation path (patched on point removal,
     * rebuilt on permutation). Both the `Box` and the table's bucket array
     * route through `A`, so an `ArrayHashMap<_, _, _, AstAlloc>` whose `Drop`
     * never runs (arena bulk-free) strands nothing on the global heap.
     *
     * Boxed so the per-map header cost is 8 B (`Option<Box>` uses the
     * `NonNull` niche) instead of the 32 B inline `HashTable` — `Part`
     * embeds two `ArrayHashMap`s, so the inline shape alone added +48 B to
     * every `Part` and doubled the `Vec<Part>` grow `memmove`s the bundler
     * page-faults on. The box is allocated once, lazily, at the
     * `INDEX_THRESHOLD` crossover.
     */
    public index: Pinned<Slots> | null,
    public ctx: C,
  ) {}

  moved(): ArrayHashMap<K_, V, C, U> {
    return new ArrayHashMap<K_, V, C, U>(this.keys.moved(), this.values.moved(), this.hashes.moved(), this.index, this.ctx);
  }

  become(this: Pinned<ArrayHashMap<K_, V, C, U>>, other: ArrayHashMap<K_, V, C, U>): void {
    this.keys.become(other.keys);
    this.values.become(other.values);
    this.hashes.become(other.hashes);
    this.index = other.index;
    this.ctx = other.ctx;
  }

  static default<K_, V>(): Pinned<ArrayHashMap<K_, V>> {
    return ArrayHashMap.default2<K_, V, AutoContext, typeof AutoContext>(AutoContext);
  }

  static default2<K_, V, C, CClass extends { default2(): C }>(classOfC: CClass): ArrayHashMap<K_, V, C> {
    return ArrayHashMap.new<K_, V, C, CClass>(classOfC);
  }

  static default2_2<K_, V extends { moved(): V; become(other: V): void }>(): ArrayHashMap<K_, V, AutoContext, Records<Inline<V>>> {
    return ArrayHashMap.new_2<K_, V, AutoContext, typeof AutoContext>(AutoContext);
  }

  /** Fallible (OOM) clone; kept as `Result` for API stability. */
  clone_3(this: Pinned<ArrayHashMap<K_, SourceLocation | null>>): ArrayHashMap<K_, SourceLocation | null> {
    const index = this.index;
    return new ArrayHashMap<K_, SourceLocation | null>(
      this.keys.clone(),
      this.values.clone(),
      this.hashes.clone(),
      index !== null ? index.clone() : null,
      /* ctx */ AutoContext.default2(),
    );
  }

  /** Fallible (OOM) clone; kept as `Result` for API stability. */
  clone(this: Pinned<ArrayHashMap<Bytes, V, BoxedSliceContext>>): ArrayHashMap<Bytes, V, BoxedSliceContext> {
    const x = pinned(vecOf(this.keys.all().map(x => kept(x))));
    const index = this.index;
    return new ArrayHashMap<Bytes, V, BoxedSliceContext>(
      /* keys */ x.moved(),
      this.values.clone(),
      this.hashes.clone(),
      index !== null ? index.clone() : null,
      /* ctx */ BoxedSliceContext.default2(),
    );
  }

  /** Fallible (OOM) clone; kept as `Result` for API stability. */
  cloneBytes(this: Pinned<ArrayHashMap<Bytes, BuiltInModule, BoxedSliceContext>>): ArrayHashMap<Bytes, BuiltInModule, BoxedSliceContext> {
    const x = pinned(vecOf(this.keys.all().map(x => kept(x))));
    const cloneBakeTypesBuiltInModule2 = pinned(vecOf(this.values.all().map(x => cloneBuiltInModule(x))));
    const index = this.index;
    return new ArrayHashMap<Bytes, BuiltInModule, BoxedSliceContext>(
      /* keys */ x.moved(),
      /* values */ cloneBakeTypesBuiltInModule2.moved(),
      this.hashes.clone(),
      index !== null ? index.clone() : null,
      /* ctx */ BoxedSliceContext.default2(),
    );
  }

  /** Fallible (OOM) clone; kept as `Result` for API stability. */
  cloneBoxedSliceContext(this: Pinned<ArrayHashMap<Bytes, Bytes, BoxedSliceContext>>): ArrayHashMap<Bytes, Bytes, BoxedSliceContext> {
    const x = pinned(vecOf(this.keys.all().map(x => kept(x))));
    const x2 = pinned(vecOf(this.values.all().map(x => kept(x))));
    const index = this.index;
    return new ArrayHashMap<Bytes, Bytes, BoxedSliceContext>(
      /* keys */ x.moved(),
      /* values */ x2.moved(),
      this.hashes.clone(),
      index !== null ? index.clone() : null,
      /* ctx */ BoxedSliceContext.default2(),
    );
  }

  /** Fallible (OOM) clone; kept as `Result` for API stability. */
  cloneHashTableValue(
    this: Pinned<ArrayHashMap<Bytes, Pinned<HashTableValue>, BoxedSliceContext>>,
  ): ArrayHashMap<Bytes, Pinned<HashTableValue>, BoxedSliceContext> {
    const x = pinned(vecOf(this.keys.all().map(x => kept(x))));
    const x2 = pinned(vecOf(this.values.all().map(x => pinned(x.clone()))));
    const index = this.index;
    return new ArrayHashMap<Bytes, Pinned<HashTableValue>, BoxedSliceContext>(
      /* keys */ x.moved(),
      /* values */ x2.moved(),
      this.hashes.clone(),
      index !== null ? index.clone() : null,
      /* ctx */ BoxedSliceContext.default2(),
    );
  }

  /** Fallible (OOM) clone; kept as `Result` for API stability. */
  cloneReplaceableExport(
    this: Pinned<ArrayHashMap<Bytes, ReplaceableExport, BoxedSliceContext>>,
  ): ArrayHashMap<Bytes, ReplaceableExport, BoxedSliceContext> {
    const x = pinned(vecOf(this.keys.all().map(x => kept(x))));
    const cloneReplaceableExport2 = pinned(vecOf(this.values.all().map(x => cloneReplaceableExport(x))));
    const index = this.index;
    return new ArrayHashMap<Bytes, ReplaceableExport, BoxedSliceContext>(
      /* keys */ x.moved(),
      /* values */ cloneReplaceableExport2.moved(),
      this.hashes.clone(),
      index !== null ? index.clone() : null,
      /* ctx */ BoxedSliceContext.default2(),
    );
  }

  /** Fallible (OOM) clone; kept as `Result` for API stability. */
  clone_2(this: Pinned<ArrayHashMap<string, TypeConfig>>): ArrayHashMap<string, TypeConfig> {
    const cloneTypeConfig2 = pinned(vecOf(this.values.all().map(x => cloneTypeConfig(x))));
    const index = this.index;
    return new ArrayHashMap<string, TypeConfig>(
      this.keys.clone(),
      /* values */ cloneTypeConfig2.moved(),
      this.hashes.clone(),
      index !== null ? index.clone() : null,
      /* ctx */ AutoContext.default2(),
    );
  }

  static new<K_, V, C, CClass extends { default2(): C }>(classOfC: CClass): ArrayHashMap<K_, V, C> {
    "use inline";
    return new ArrayHashMap<K_, V, C>(
      /* keys */ new Vec<K_>(),
      /* values */ new Vec<V>(),
      /* hashes */ new Vec<u32>(),
      /* index */ null,
      /* ctx */ classOfC.default2(),
    );
  }

  static new_2<K_, V extends { moved(): V; become(other: V): void }, C, CClass extends { default2(): C }>(
    classOfC: CClass,
  ): ArrayHashMap<K_, V, C, Records<Inline<V>>> {
    "use inline";
    return new ArrayHashMap<K_, V, C, Records<Inline<V>>>(
      /* keys */ new Vec<K_>(),
      /* values */ new Records<Inline<V>>(),
      /* hashes */ new Vec<u32>(),
      /* index */ null,
      /* ctx */ classOfC.default2(),
    );
  }

  static new_3(): ArrayHashMap<Bytes, u8, BoxedSliceContext, Buf> {
    "use inline";
    return new ArrayHashMap<Bytes, u8, BoxedSliceContext, Buf>(
      /* keys */ new Vec<Bytes>(),
      /* values */ new Buf(),
      /* hashes */ new Vec<u32>(),
      /* index */ null,
      /* ctx */ BoxedSliceContext.default2(),
    );
  }

  count(this: Pinned<ArrayHashMap<K_, V, C, U>>): usize {
    return this.keys.length;
  }

  len(this: Pinned<ArrayHashMap<K_, V, C, U>>): usize {
    return this.keys.length;
  }

  isEmpty(this: Pinned<ArrayHashMap<K_, V, C, U>>): boolean {
    return this.keys.length === 0;
  }

  /** Number of entries the backing storage can hold without reallocating. */
  capacity(this: Pinned<ArrayHashMap<K_, V, C, U>>): usize {
    return this.keys.capacity();
  }

  /**
   * Consume the map and return its key/value columns in insertion order.
   * The cached-hash column and index accelerator are dropped.
   */
  intoEntries(this: Pinned<ArrayHashMap<K_, V, C, U>>): [Pinned<Vec<K_>>, Pinned<U>] {
    return [this.keys, this.values];
  }

  /**
   * Order-preserving in-place filter (`indexmap::IndexMap::retain` parity).
   * Entries for which `keep` returns `false` are dropped; survivors keep
   * their relative insertion order. O(n); rebuilds the index accelerator.
   */
  retain<W>(this: Pinned<ArrayHashMap<K_, Pinned<W>, C>>, keep: (a: K_, b: Pinned<W>) => boolean): void {
    const len = this.keys.length;
    let write: usize = 0;
    for (let read = 0; read < len; read++) {
      if (keep(this.keys.room[read], this.values.room[read])) {
        if (read !== write) {
          swap(this.keys.room, read, write);
          swap(this.values.room, read, write);
          swap(this.hashes.room, read, write);
        }
        write++;
      }
    }
    if (write === len) return;
    this.keys.truncate(write);
    this.values.truncate(write);
    this.hashes.truncate(write);
    this.dropIndex();
    if (write > INDEX_THRESHOLD) this.rebuildIndex();
  }

  /**
   * Remove and return the last entry in insertion order, or `null` when
   * empty. O(1); patches the index in place so subsequent lookups stay O(1).
   */
  pop(this: Pinned<ArrayHashMap<Loc, V, C, U>>): KV<Loc, V> | null {
    if (this.keys.length === 0) return null;
    const key = this.keys.pop();
    const value = (this.values.length > 0 ? this.values.pop() : null)!;
    const h = (this.hashes.length > 0 ? this.hashes.pop() : null)!;
    this.indexRemoveTail(this.keys.length, h);
    return new KV<Loc, V>(value);
  }

  ensureTotalCapacity(this: Pinned<ArrayHashMap<K_, V, C, U>>, n: usize): void {
    const need = Math.max(n - this.keys.length, 0);
    this.keys.reserve(need);
    this.values.reserve(need);
    this.hashes.reserve(need);
  }

  /**
   * Insert/replace using an externally-supplied
   * hash/eql context instead of the stored `C`. Used when `C = AutoContext`
   * can't satisfy `K: Hash` (e.g. `String`, whose hash needs the
   * owning `argBuf`/`existingBuf`). Takes closures rather than an
   * `ArrayHashAdapter` so callers with inherent-method contexts (no trait
   * impl, by-value receivers) don't need a wrapper struct.
   */
  putAssumeCapacityContext(
    this: Pinned<ArrayHashMap<SemverStringString, V, C, U>>,
    key: SemverStringString,
    value: V,
    hash: (a: SemverStringString) => u32,
    eql: (a: SemverStringString, b: SemverStringString, c: usize) => boolean,
  ): void {
    const h = hash(key);
    const i = this.findHash(h, (k, idx) => eql(key, k, idx));
    if (i !== null) {
      this.keys.room[i] = key;
      this.values.room[i] = value;
      return;
    }
    this.pushEntry(key, value, h);
  }

  ensureUnusedCapacity(this: Pinned<ArrayHashMap<K_, V, C, U>>, additional: usize): void {
    this.keys.reserve(additional);
    this.values.reserve(additional);
    this.hashes.reserve(additional);
  }

  /** std-HashMap-compat alias for `ensureUnusedCapacity` (infallible). */
  reserve(this: Pinned<ArrayHashMap<K_, V, C, U>>, additional: usize): void {
    "use inline";
    this.keys.reserve(additional);
    this.values.reserve(additional);
    this.hashes.reserve(additional);
  }

  /**
   * Truncate to `newLen` entries (dropping any tail) and release excess
   * capacity. Insertion order is preserved, so no rehash of the surviving
   * prefix is needed.
   */
  shrinkAndFree(this: Pinned<ArrayHashMap<K_, V, C, U>>, newLen: usize): void {
    // Drop tail index slots first, so the surviving accelerator stays
    // valid for O(1) lookups.
    if (this.index !== null) {
      const end = this.hashes.length;
      for (let i = newLen; i < end; i++) {
        const h = this.hashes.room[i];
        this.indexRemoveTail(i, h);
      }
    }
    this.keys.truncate(newLen);
    this.values.truncate(newLen);
    this.hashes.truncate(newLen);
    // Re-assert the threshold invariant: a map shrunk back below
    // `INDEX_THRESHOLD` should route lookups through the linear scan, not
    // keep a (now mostly-empty) hashbrown table alive past shrink_to_fit.
    if (this.keys.length <= INDEX_THRESHOLD) this.index = null;
  }

  getKeys(this: Pinned<ArrayHashMap<K_, V, C, U>>): Lasting<K_[]> {
    return this.keys.all();
  }

  keysMut(this: Pinned<ArrayHashMap<K_, V, C, U>>): Lasting<K_[]> {
    return this.keys.all();
  }

  getValues<V extends W, U extends ListLike<V>, W>(this: Pinned<ArrayHashMap<K_, V, C, U>>): Lasting<W[]> {
    return this.values.all();
  }

  getValuesBytes(this: Pinned<ArrayHashMap<Bytes, u8, C, Buf>>): Bytes {
    return this.values.bytes();
  }

  valuesMut(this: Pinned<ArrayHashMap<K_, V, C>>): Lasting<V[]> {
    return this.values.all();
  }

  iterator(this: Pinned<ArrayHashMap<K_, V, C>>): Iter<K_, V> {
    "use inline";
    return new Iter<K_, V>(this.keys.all(), this.values.all(), this.keys.length, /* index */ 0);
  }

  clearRetainingCapacity(this: Pinned<ArrayHashMap<K_, V, C, U>>): void {
    "use inline";
    this.keys.length = 0;
    this.values.length = 0;
    this.hashes.length = 0;
    // Drop (not clear) the accelerator: post-clear `len == 0` is below
    // `INDEX_THRESHOLD`, so per the threshold invariant `this.index` must be
    // `null` — otherwise the next few `pushEntry` calls would maintain a
    // hashbrown probe for a 1–8-entry map that the linear scan handles in
    // one cache line.
    this.index = null;
  }

  /** std-HashMap-compat alias for `clearRetainingCapacity`. */
  clear(this: Pinned<ArrayHashMap<K_, V, C, U>>): void {
    "use inline";
    this.clearRetainingCapacity();
  }

  /**
   * Index lookup for callers whose context is an inherent-method
   * struct (no `ArrayHashAdapter` impl). Takes the precomputed `u32` hash
   * plus an `eql` closure so e.g. `String.ArrayHashContext`
   * (which needs `argBuf`/`existingBuf`) can drive a `&self` lookup.
   */
  getIndexAdaptedRaw(
    this: Pinned<ArrayHashMap<SemverStringString, V, C, U>>,
    h: u32,
    eq: (a: SemverStringString, b: usize) => boolean,
  ): usize | null {
    return this.findHash(h, eq);
  }

  findHash(this: Pinned<ArrayHashMap<K_, V, C, U>>, h: u32, eq: (a: K_, b: usize) => boolean): usize | null {
    const index = this.index;
    if (index !== null) return index.find(h, given => this.hashes.room[given] === h && eq(this.keys.room[given], given));
    // Below the index threshold: hash-prefiltered linear scan.
    // `hashes.len()` ≤ 8 here, so this is a single cache line; the bounds
    // check on `keys[i]` is not worth eliding.
    const all = this.hashes.all();
    for (let i = 0; i < all.length; i++) {
      const stored = all[i];
      if (stored === h && eq(this.keys.room[i], i)) return i;
    }
    return null;
  }

  findHashAbTrueUsizeBoolean(this: Pinned<ArrayHashMap<K_, V, C, U>>, h: u32, eq: (a: true, b: usize) => boolean): usize | null {
    const index = this.index;
    if (index !== null) return index.find(h, given => this.hashes.room[given] === h && eq(true, given));
    // Below the index threshold: hash-prefiltered linear scan.
    // `hashes.len()` ≤ 8 here, so this is a single cache line; the bounds
    // check on `keys[i]` is not worth eliding.
    const all = this.hashes.all();
    for (let i = 0; i < all.length; i++) {
      const stored = all[i];
      if (stored === h && eq(true, i)) return i;
    }
    return null;
  }

  /**
   * Append a fresh entry to all three column vecs and, if the index is
   * live (or this push crosses the threshold), record it there too. Every
   * insert path funnels through here so the index can never miss an entry.
   */
  pushEntry(this: Pinned<ArrayHashMap<K_, V, C, U>>, key: K_, value: V, h: u32): usize {
    "use inline";
    const i = this.keys.length;
    this.keys.push(key);
    this.values.push(value);
    this.hashes.push(h);
    const index = this.index;
    if (index !== null) {
      // Route through the non-generic outlined helper so the
      // `RawTable<u32>` grow path is emitted once in this crate, not
      // re-monomorphized per `<K,V,C,A>` in every downstream CGU.
      indexInsertUnique(index, this.hashes.all(), i, h);
    } else if (index === null && i >= INDEX_THRESHOLD) {
      this.rebuildIndex();
    }
    return i;
  }

  /**
   * Append a fresh entry to all three column vecs and, if the index is
   * live (or this push crosses the threshold), record it there too. Every
   * insert path funnels through here so the index can never miss an entry.
   */
  pushEntryPath(this: Pinned<ArrayHashMap<K_, Pinned<Path>, C>>, key: K_, value: Pinned<Path>, h: u32): usize {
    "use inline";
    const i = this.keys.length;
    this.keys.push(key);
    this.values.push(value.copy());
    this.hashes.push(h);
    const index = this.index;
    if (index !== null) {
      // Route through the non-generic outlined helper so the
      // `RawTable<u32>` grow path is emitted once in this crate, not
      // re-monomorphized per `<K,V,C,A>` in every downstream CGU.
      indexInsertUnique(index, this.hashes.all(), i, h);
    } else if (index === null && i >= INDEX_THRESHOLD) {
      this.rebuildIndex();
    }
    return i;
  }

  /**
   * Append a fresh entry to all three column vecs and, if the index is
   * live (or this push crosses the threshold), record it there too. Every
   * insert path funnels through here so the index can never miss an entry.
   */
  pushEntryUsize(this: Pinned<ArrayHashMap<K_, usize, C>>, key: K_, value: usize, h: u32): usize {
    "use inline";
    const i: usize = this.keys.length;
    this.keys.push(key);
    this.values.push(value);
    this.hashes.push(h);
    const index = this.index;
    if (index !== null) {
      // Route through the non-generic outlined helper so the
      // `RawTable<u32>` grow path is emitted once in this crate, not
      // re-monomorphized per `<K,V,C,A>` in every downstream CGU.
      indexInsertUnique(index, this.hashes.all(), i, h);
    } else if (index === null && i >= INDEX_THRESHOLD) {
      this.rebuildIndex();
    }
    return i;
  }

  /**
   * Append a fresh entry to all three column vecs and, if the index is
   * live (or this push crosses the threshold), record it there too. Every
   * insert path funnels through here so the index can never miss an entry.
   */
  pushEntryAUnknownBoolean(
    this: Pinned<ArrayHashMap<K_, (a: unknown) => boolean, C>>,
    key: K_,
    value: (a: unknown) => boolean,
    h: u32,
  ): usize {
    "use inline";
    const i = this.keys.length;
    this.keys.push(key);
    this.values.push(value);
    this.hashes.push(h);
    const index = this.index;
    if (index !== null) {
      // Route through the non-generic outlined helper so the
      // `RawTable<u32>` grow path is emitted once in this crate, not
      // re-monomorphized per `<K,V,C,A>` in every downstream CGU.
      indexInsertUnique(index, this.hashes.all(), i, h);
    } else if (index === null && i >= INDEX_THRESHOLD) {
      this.rebuildIndex();
    }
    return i;
  }

  /**
   * Append a fresh entry to all three column vecs and, if the index is
   * live (or this push crosses the threshold), record it there too. Every
   * insert path funnels through here so the index can never miss an entry.
   */
  pushEntryU32(this: Pinned<ArrayHashMap<u32, AutoBitSet, C>>, key: u32, value: AutoBitSet, h: u32): usize {
    "use inline";
    const i = this.keys.length;
    this.keys.push(key);
    this.values.push(copyAutoBitSet(value));
    this.hashes.push(h);
    const index = this.index;
    if (index !== null) {
      // Route through the non-generic outlined helper so the
      // `RawTable<u32>` grow path is emitted once in this crate, not
      // re-monomorphized per `<K,V,C,A>` in every downstream CGU.
      indexInsertUnique(index, this.hashes.all(), i, h);
    } else if (index === null && i >= INDEX_THRESHOLD) {
      this.rebuildIndex();
    }
    return i;
  }

  /**
   * Append a fresh entry to all three column vecs and, if the index is
   * live (or this push crosses the threshold), record it there too. Every
   * insert path funnels through here so the index can never miss an entry.
   */
  pushEntryU64(
    this: Pinned<ArrayHashMap<u64, Pinned<RefPtr<Pinned<StaticRoute>>>, C>>,
    key: u64,
    value: Pinned<RefPtr<Pinned<StaticRoute>>>,
    h: u32,
  ): usize {
    "use inline";
    let value2Lives = true;
    try {
      const i = this.keys.length;
      this.keys.push(key);
      value2Lives = false;
      this.values.push(value);
      this.hashes.push(h);
      const index = this.index;
      if (index !== null) {
        // Route through the non-generic outlined helper so the
        // `RawTable<u32>` grow path is emitted once in this crate, not
        // re-monomorphized per `<K,V,C,A>` in every downstream CGU.
        indexInsertUnique(index, this.hashes.all(), i, h);
      } else if (index === null && i >= INDEX_THRESHOLD) {
        this.rebuildIndex();
      }
      return i;
    } finally {
      if (value2Lives) value.drop(StaticRoute);
    }
  }

  /**
   * Append a fresh entry to all three column vecs and, if the index is
   * live (or this push crosses the threshold), record it there too. Every
   * insert path funnels through here so the index can never miss an entry.
   */
  pushEntryBytes(
    this: Pinned<ArrayHashMap<Bytes, [AutoBitSet, Pinned<Vec<usize>>]>>,
    key: Bytes,
    value: [AutoBitSet, Pinned<Vec<usize>>],
    h: u32,
  ): usize {
    "use inline";
    const i = this.keys.length;
    this.keys.push(key);
    this.values.push([copyAutoBitSet(value[0]), value[1]]);
    this.hashes.push(h);
    const index = this.index;
    if (index !== null) {
      // Route through the non-generic outlined helper so the
      // `RawTable<u32>` grow path is emitted once in this crate, not
      // re-monomorphized per `<K,V,C,A>` in every downstream CGU.
      indexInsertUnique(index, this.hashes.all(), i, h);
    } else if (index === null && i >= INDEX_THRESHOLD) {
      this.rebuildIndex();
    }
    return i;
  }

  /**
   * Rebuild the `hash → index` accelerator from `this.hashes`. Called when
   * the entry count first crosses `INDEX_THRESHOLD`. Thin wrapper over
   * the non-generic `rebuildIndexFromHashes` free fn — the body has no
   * dependence on `K`/`V`/`C`/`A`, so keep it out of the generic impl to
   * avoid one monomorph per instantiating crate.
   *
   * `#[cold]` (not `#[inline]`): this fires exactly once per map lifetime —
   * the threshold-crossing transition — so weighting its arm in `pushEntry`
   * as unlikely keeps the hot `Some(index)` / `None => {}` arms' codegen
   * tight and out of the boot-path `.text` working set.
   */
  rebuildIndex(this: Pinned<ArrayHashMap<K_, V, C, U>>): void {
    "use cold";
    this.index = rebuildIndexFromHashes(this.hashes.all(), this.hashes.capacity());
  }

  /**
   * Invalidate the accelerator. Called by operations that permute entry
   * indices wholesale (`sort`, `reIndex`); paired
   * with an immediate `rebuildIndex()` when the map is past the threshold
   * so subsequent lookups never silently fall back to O(n) linear scan.
   * Point removals (`pop`/`swapRemove`) instead patch the index in place
   * — see `indexRemoveTail`/`indexSwapRemove`.
   */
  dropIndex(this: Pinned<ArrayHashMap<K_, V, C, U>>): void {
    this.index = null;
  }

  /**
   * Remove the index slot pointing at `tail` (the just-popped last entry).
   * O(1); used for the `pop`/`shrink` path.
   */
  indexRemoveTail(this: Pinned<ArrayHashMap<K_, V, C, U>>, tail: usize, tailHash: u32): void {
    const index = this.index;
    if (index !== null) index.remove(this.hashes.room, tail, tailHash, tail);
  }

  /**
   * Patch the index after a `Vec.swapRemove(removed)`: drop the slot for
   * `removed`, then retarget the slot that still says `oldLast` (the
   * pre-swap tail index, == `this.keys.len()` post-swap) to `removed`.
   * O(1).
   */
  indexSwapRemoveUse(this: Pinned<ArrayHashMap<K_, Use, C>>, removed: usize, removedHash: u32): void {
    const index = this.index;
    if (index !== null) index.remove(this.hashes.room, removed, removedHash, this.keys.length);
  }

  /**
   * Patch the index after a `Vec.swapRemove(removed)`: drop the slot for
   * `removed`, then retarget the slot that still says `oldLast` (the
   * pre-swap tail index, == `this.keys.len()` post-swap) to `removed`.
   * O(1).
   */
  indexSwapRemove(this: Pinned<ArrayHashMap<K_, V, C, U>>, removed: usize, removedHash: u32): void {
    const index = this.index;
    if (index !== null) index.remove(this.hashes.room, removed, removedHash, this.keys.length);
  }

  /**
   * Stable in-place sort of keys/values/hashes by
   * a caller-supplied index comparator. The closure receives borrows of the
   * key and value slices so it can compare on either without re-borrowing
   * `self`.
   */
  sort<V>(this: Pinned<ArrayHashMap<K_, V, C>>, lessThan: (a: Lasting<K_[]>, b: Lasting<V[]>, c: usize, d: usize) => boolean): void {
    const len = this.keys.length;
    if (len < 2) return;
    const perm = pinned(identity(len));
    const keys = this.keys.all();
    const values = this.values.all();
    sortIndices(perm.all(), (a, b) => {
      if (lessThan(keys, values, a, b)) return -1;
      if (lessThan(keys, values, b, a)) return 1;
      return 0;
    });
    // Apply permutation in-place via cycle-following swaps.
    const hadIndex = this.index !== null;
    this.dropIndex();
    const visited = pinned(vecOf(filled(len, false)));
    for (let start = 0; start < len; start++) {
      if (visited.room[start] || perm.room[start] === start) continue;
      let i: usize = start;
      while (!visited.room[i]) {
        visited.room[i] = true;
        const j = perm.room[i];
        if (j === start) break;
        swap(this.keys.room, i, j);
        swap(this.values.room, i, j);
        swap(this.hashes.room, i, j);
        i = j;
      }
    }
    if (hadIndex) this.rebuildIndex();
  }

  gopAtVec<V>(this: Pinned<ArrayHashMap<u64, V, C>>, index: usize, foundExisting: boolean): GetOrPutResult<u64, V, Aim<u64>, Aim<V>> {
    "use inline";
    return new GetOrPutResult<u64, V, Aim<u64>, Aim<V>>(
      foundExisting,
      index,
      /* keyPtr */ oneOf<u64>(
        this.keys.realized(() => 0n),
        index,
      ),
      /* valuePtr */ new ToItem<V>(this.values, index),
    );
  }

  gopAt_3(this: Pinned<ArrayHashMap<u64, V, C, U>>, index: usize, foundExisting: boolean): GetOrPutResult<u64, V, Aim<u64>, V> {
    "use inline";
    const room = this.keys.realized(() => 0n);
    const valuePtr = this.values.room[index];
    return new GetOrPutResult<u64, V, Aim<u64>, V>(foundExisting, index, /* keyPtr */ oneOf<u64>(room, index), valuePtr);
  }

  gopAtRef(
    this: Pinned<ArrayHashMap<AstRef, true, C>>,
    index: usize,
    foundExisting: boolean,
  ): GetOrPutResult<AstRef, true, Aim<AstRef>, true> {
    "use inline";
    return new GetOrPutResult<AstRef, true, Aim<AstRef>, true>(
      foundExisting,
      index,
      /* keyPtr */ oneOf<u64>(
        this.keys.realized(() => 0n),
        index,
      ),
      /* valuePtr */ true,
    );
  }

  gopAtUse(
    this: Pinned<ArrayHashMap<AstRef, Use, C>>,
    index: usize,
    foundExisting: boolean,
  ): GetOrPutResult<AstRef, Use, Aim<AstRef>, Aim<Use>> {
    "use inline";
    const room = this.keys.realized(() => 0n);
    const room2 = this.values.realized(() => 0);
    return new GetOrPutResult<AstRef, Use, Aim<AstRef>, Aim<Use>>(
      foundExisting,
      index,
      /* keyPtr */ oneOf<u64>(room, index),
      /* valuePtr */ oneOf<u32>(room2, index),
    );
  }

  gopAt_7<V>(this: Pinned<ArrayHashMap<u32, V, C>>, index: usize, foundExisting: boolean): GetOrPutResult<u32, V, Aim<u32>, Aim<V>> {
    "use inline";
    return new GetOrPutResult<u32, V, Aim<u32>, Aim<V>>(
      foundExisting,
      index,
      /* keyPtr */ oneOf<u32>(
        this.keys.realized(() => 0),
        index,
      ),
      /* valuePtr */ new ToItem<V>(this.values, index),
    );
  }

  gopAt(this: Pinned<ArrayHashMap<K_, V, C, U>>, index: usize, foundExisting: boolean): GetOrPutResult<K_, V, Aim<K_>, V> {
    "use inline";
    const valuePtr = this.values.room[index];
    return new GetOrPutResult<K_, V, Aim<K_>, V>(foundExisting, index, /* keyPtr */ new ToItem<K_>(this.keys, index), valuePtr);
  }

  gopAt_6<V>(this: Pinned<ArrayHashMap<K_, V, C>>, index: usize, foundExisting: boolean): GetOrPutResult<K_, V, Aim<K_>, Aim<V>> {
    "use inline";
    return new GetOrPutResult<K_, V, Aim<K_>, Aim<V>>(
      foundExisting,
      index,
      /* keyPtr */ new ToItem<K_>(this.keys, index),
      /* valuePtr */ new ToItem<V>(this.values, index),
    );
  }

  gopAtFlags(
    this: Pinned<ArrayHashMap<K_, Flags, C, Buf>>,
    index: usize,
    foundExisting: boolean,
  ): GetOrPutResult<K_, Flags, Aim<K_>, Aim<Flags>> {
    "use inline";
    return new GetOrPutResult<K_, Flags, Aim<K_>, Aim<Flags>>(
      foundExisting,
      index,
      /* keyPtr */ new ToItem<K_>(this.keys, index),
      /* valuePtr */ new ToPlace<u8>(
        () => this.values.room[index],
        x => {
          this.values.room[index] = x;
        },
      ),
    );
  }

  gopAt_5<V extends number>(
    this: Pinned<ArrayHashMap<K_, V, C>>,
    index: usize,
    foundExisting: boolean,
  ): GetOrPutResult<K_, V, Aim<K_>, Aim<V>> {
    "use inline";
    const room = this.values.realized(() => 0 as V);
    return new GetOrPutResult<K_, V, Aim<K_>, Aim<V>>(
      foundExisting,
      index,
      /* keyPtr */ new ToItem<K_>(this.keys, index),
      /* valuePtr */ oneOf<V>(room, index),
    );
  }

  gopAtTrue(this: Pinned<ArrayHashMap<K_, true, C>>, index: usize, foundExisting: boolean): GetOrPutResult<K_, true, Aim<K_>, true> {
    "use inline";
    return new GetOrPutResult<K_, true, Aim<K_>, true>(
      foundExisting,
      index,
      /* keyPtr */ new ToItem<K_>(this.keys, index),
      /* valuePtr */ true,
    );
  }

  gopAtU32(this: Pinned<ArrayHashMap<K_, u32, C>>, index: usize, foundExisting: boolean): GetOrPutResult<K_, u32, K_, Aim<u32>> {
    "use inline";
    const keyPtr = this.keys.room[index];
    return new GetOrPutResult<K_, u32, K_, Aim<u32>>(
      foundExisting,
      index,
      keyPtr,
      /* valuePtr */ oneOf<u32>(
        this.values.realized(() => 0),
        index,
      ),
    );
  }

  gopAt_2(this: Pinned<ArrayHashMap<u32, V, C, U>>, index: usize, foundExisting: boolean): GetOrPutResult<u32, V, Aim<u32>, V> {
    "use inline";
    const room = this.keys.realized(() => 0);
    const valuePtr = this.values.room[index];
    return new GetOrPutResult<u32, V, Aim<u32>, V>(foundExisting, index, /* keyPtr */ oneOf<u32>(room, index), valuePtr);
  }

  gopAtUsize(
    this: Pinned<ArrayHashMap<u32, usize, C>>,
    index: usize,
    foundExisting: boolean,
  ): GetOrPutResult<u32, usize, Aim<u32>, Lasting<usize[]>> {
    "use inline";
    const room = this.keys.realized(() => 0);
    const room2 = this.values.realized(() => 0);
    return new GetOrPutResult<u32, usize, Aim<u32>, Lasting<usize[]>>(
      foundExisting,
      index,
      /* keyPtr */ oneOf<u32>(room, index),
      /* valuePtr */ subarray(room2, index, index + 1),
    );
  }

  gopAt_9<V extends number>(
    this: Pinned<ArrayHashMap<u32, V, C>>,
    index: usize,
    foundExisting: boolean,
  ): GetOrPutResult<u32, V, Aim<u32>, Aim<V>> {
    "use inline";
    const room = this.keys.realized(() => 0);
    const room2 = this.values.realized(() => 0 as V);
    return new GetOrPutResult<u32, V, Aim<u32>, Aim<V>>(
      foundExisting,
      index,
      /* keyPtr */ oneOf<u32>(room, index),
      /* valuePtr */ oneOf<V>(room2, index),
    );
  }

  gopAtVecTrue(this: Pinned<ArrayHashMap<u32, true, C>>, index: usize, foundExisting: boolean): GetOrPutResult<u32, true, Aim<u32>, true> {
    "use inline";
    return new GetOrPutResult<u32, true, Aim<u32>, true>(
      foundExisting,
      index,
      /* keyPtr */ oneOf<u32>(
        this.keys.realized(() => 0),
        index,
      ),
      /* valuePtr */ true,
    );
  }

  gopAt_16(this: Pinned<ArrayHashMap<true, true, C>>, index: usize, foundExisting: boolean): GetOrPutResult<true, true, true, true> {
    "use inline";
    return new GetOrPutResult<true, true, true, true>(foundExisting, index, /* keyPtr */ true, /* valuePtr */ true);
  }

  /**
   * Remove the entry at `index` by swapping in the last
   * entry. O(1); does not preserve insertion order. Returns the removed pair.
   */
  swapRemoveAtRef(this: Pinned<ArrayHashMap<AstRef, Use, C>>, index: usize): [AstRef, Use] {
    "use inline";
    const k = this.keys.swapRemoveNumber(index);
    const v = this.values.swapRemoveNumber(index);
    const h = this.hashes.swapRemoveNumber(index);
    this.indexSwapRemoveUse(index, h);
    return [k, v];
  }

  /**
   * Remove the entry at `index` by swapping in the last
   * entry. O(1); does not preserve insertion order. Returns the removed pair.
   */
  swapRemoveAtIndex(this: Pinned<ArrayHashMap<Index, boolean, C>>, index: usize): [Index, boolean] {
    "use inline";
    const k = this.keys.swapRemoveNumber(index);
    const v = this.values.swapRemoveNumber(index);
    const h = this.hashes.swapRemoveNumber(index);
    this.indexSwapRemove(index, h);
    return [k, v];
  }

  /**
   * Remove the entry at `index` by swapping in the last
   * entry. O(1); does not preserve insertion order. Returns the removed pair.
   */
  swapRemoveAtVec(this: Pinned<ArrayHashMap<K_, V, C>>, index: usize): [K_, V] {
    "use inline";
    const k = this.keys.swapRemove(index);
    const v = this.values.swapRemoveNumber(index);
    const h = this.hashes.swapRemoveNumber(index);
    this.indexSwapRemove(index, h);
    return [k, v];
  }

  /**
   * Remove the entry at `index` by swapping in the last
   * entry. O(1); does not preserve insertion order. Returns the removed pair.
   */
  swapRemoveAt_2(this: Pinned<ArrayHashMap<K_, V, C, U>>, index: usize): [K_, V] {
    "use inline";
    const k = this.keys.swapRemove(index);
    const v = this.values.swapRemove(index);
    const h = this.hashes.swapRemoveNumber(index);
    this.indexSwapRemove(index, h);
    return [k, v];
  }

  /**
   * Remove the entry at `index` by swapping in the last
   * entry. O(1); does not preserve insertion order. Returns the removed pair.
   */
  swapRemoveAtTrue(this: Pinned<ArrayHashMap<K_, true, C>>, index: usize): [K_, true] {
    "use inline";
    const k = this.keys.swapRemove(index);
    this.values.swapRemoveNumber(index);
    const h = this.hashes.swapRemoveNumber(index);
    this.indexSwapRemove(index, h);
    return [k, true];
  }

  /**
   * Remove the entry at `index` by swapping in the last
   * entry. O(1); does not preserve insertion order. Returns the removed pair.
   */
  swapRemoveAtAUnknownBoolean(this: Pinned<ArrayHashMap<K_, (a: unknown) => boolean, C>>, index: usize): [K_, (a: unknown) => boolean] {
    "use inline";
    const k = this.keys.swapRemove(index);
    const v = this.values.swapRemove(index);
    const h = this.hashes.swapRemoveNumber(index);
    this.indexSwapRemove(index, h);
    return [k, v];
  }

  /**
   * Remove the entry at `index` by swapping in the last
   * entry. O(1); does not preserve insertion order. Returns the removed pair.
   */
  swapRemoveAt(this: Pinned<ArrayHashMap<K_, V, C, U>>, index: usize): [K_, V] {
    "use inline";
    const k = this.keys.swapRemoveNumber(index);
    const v = this.values.swapRemove(index);
    const h = this.hashes.swapRemoveNumber(index);
    this.indexSwapRemove(index, h);
    return [k, v];
  }

  /**
   * Remove the entry at `index` by swapping in the last
   * entry. O(1); does not preserve insertion order. Returns the removed pair.
   */
  swapRemoveAtU32(this: Pinned<ArrayHashMap<u32, V, C, U>>, index: usize): [u32, V] {
    "use inline";
    const k = this.keys.swapRemoveNumber(index);
    const v = this.values.swapRemove(index);
    const h = this.hashes.swapRemoveNumber(index);
    this.indexSwapRemove(index, h);
    return [k, v];
  }

  /**
   * Remove the entry at `index` by swapping in the last
   * entry. O(1); does not preserve insertion order. Returns the removed pair.
   */
  swapRemoveAtRecordsAtPlugins(this: Pinned<ArrayHashMap<u32, RecordsAtPlugins, C>>, index: usize): [u32, RecordsAtPlugins] {
    "use inline";
    const k = this.keys.swapRemoveNumber(index);
    const v = this.values.swapRemoveNumber(index);
    const h = this.hashes.swapRemoveNumber(index);
    this.indexSwapRemove(index, h);
    return [k, v];
  }

  /**
   * Remove the entry at `index` by swapping in the last
   * entry. O(1); does not preserve insertion order. Returns the removed pair.
   */
  swapRemoveAtU64(
    this: Pinned<ArrayHashMap<u64, Pinned<RefPtr<Pinned<StaticRoute>>>, C>>,
    index: usize,
  ): [u64, Pinned<RefPtr<Pinned<StaticRoute>>>] {
    const k = this.keys.swapRemoveNumber(index);
    const v = this.values.swapRemove(index);
    let vLives = true;
    try {
      const h = this.hashes.swapRemoveNumber(index);
      this.indexSwapRemove(index, h);
      vLives = false;
      return [k, v];
    } finally {
      if (vLives) v.drop(StaticRoute);
    }
  }

  /** Look up by `key` using `adapter` for hash/eql, without constructing a `K`. */
  getIndexAdapted<Ad extends { hash(key: K_): u32; eql(a: K_, b: K_, given: usize): boolean }>(
    this: Pinned<ArrayHashMap<K_, V, C, U>>,
    key: K_,
    adapter: Ad,
  ): usize | null {
    "use inline";
    const h = adapter.hash(key);
    return this.findHash(h, (k, idx) => adapter.eql(key, k, idx));
  }

  /** Look up by `key` using `adapter` for hash/eql, without constructing a `K`. */
  getIndexAdaptedAdapter(this: Pinned<ArrayHashMap<K_, V, C, U>>, key: u32, adapter: Adapter): usize | null {
    const h = adapter.hash(key);
    return this.findHashAbTrueUsizeBoolean(h, (k, idx) => adapter.eql(key, true, idx));
  }

  containsAdapted<Ad extends { hash(key: K_): u32; eql(a: K_, b: K_, given: usize): boolean }>(
    this: Pinned<ArrayHashMap<K_, V, C, U>>,
    key: K_,
    adapter: Ad,
  ): boolean {
    "use inline";
    return this.getIndexAdapted(key, adapter) !== null;
  }

  getIndex(
    this: Pinned<ArrayHashMap<K_, V, AutoContext, U>>,
    key: K_,
    hash: (astRef: K_, state: Pinned<FxHasher>) => void,
    eq: (astRef: K_, other: K_) => boolean,
  ): usize | null {
    const h = this.ctx.hash<K_>(key, hash);
    return this.findHash(h, (k, i) => this.ctx.eql<K_>(key, k, i, eq));
  }

  getIndex_2<C>(
    this: Pinned<ArrayHashMap<K_, V, C, U>>,
    key: K_,
    hash: (autoContext: C, key: K_) => u32,
    eql: (autoContext: C, a: K_, b: K_, bIndex: usize) => boolean,
  ): usize | null {
    "use inline";
    const h = hash(this.ctx, key);
    return this.findHash(h, (k, i) => eql(this.ctx, key, k, i));
  }

  getIndexU32(this: Pinned<ArrayHashMap<u32, V, AutoContext, U>>, key: u32): usize | null {
    const h = this.ctx.hash<u32>(key, u32Hash);
    return this.findHash(h, (k, i) => this.ctx.eql<u32>(key, k, i, atomEq));
  }

  getIndexArrayIdentityContext(this: Pinned<ArrayHashMap<u32, V, ArrayIdentityContext, U>>, key: u32): usize | null {
    "use inline";
    const h = this.ctx.hash(key);
    return this.findHash(h, (k, i) => this.ctx.eql(key, k, i));
  }

  contains(
    this: Pinned<ArrayHashMap<K_, V, AutoContext, U>>,
    key: K_,
    hash: (astRef: K_, state: Pinned<FxHasher>) => void,
    eq: (astRef: K_, other: K_) => boolean,
  ): boolean {
    return this.getIndex(key, hash, eq) !== null;
  }

  containsU32(this: Pinned<ArrayHashMap<u32, V, AutoContext, U>>, key: u32): boolean {
    return this.getIndexU32(key) !== null;
  }

  containsArrayIdentityContext(this: Pinned<ArrayHashMap<u32, V, ArrayIdentityContext, U>>, key: u32): boolean {
    return this.getIndexArrayIdentityContext(key) !== null;
  }

  containsU64(this: Pinned<ArrayHashMap<u64, V, ArrayIdentityContextU64, U>>, key: u64): boolean {
    return this.getIndex_2(key, ownHash3, ownEql2) !== null;
  }

  containsAutoContext(this: Pinned<ArrayHashMap<u64, V, AutoContext, U>>, key: u64): boolean {
    return this.getIndex_2(key, autoContextHash_U64, autoContextEql_U64) !== null;
  }

  /** std-HashMap-compat alias. */
  containsKey(
    this: Pinned<ArrayHashMap<K_, V, AutoContext, U>>,
    key: K_,
    hash: (astRef: K_, state: Pinned<FxHasher>) => void,
    eq: (astRef: K_, other: K_) => boolean,
  ): boolean {
    return this.contains(key, hash, eq);
  }

  /** std-HashMap-compat alias. */
  containsKeyU64(this: Pinned<ArrayHashMap<u64, V, ArrayIdentityContextU64, U>>, key: u64): boolean {
    return this.containsU64(key);
  }

  /** std-HashMap-compat alias. */
  containsKeyAutoContext(this: Pinned<ArrayHashMap<u64, V, AutoContext, U>>, key: u64): boolean {
    return this.containsAutoContext(key);
  }

  get(
    this: Pinned<ArrayHashMap<K_, V, AutoContext, U>>,
    key: K_,
    hash: (astRef: K_, state: Pinned<FxHasher>) => void,
    eq: (astRef: K_, other: K_) => boolean,
  ): V | null {
    "use inline";
    const index = this.getIndex(key, hash, eq);
    return index !== null ? this.values.room[index] : null;
  }

  get_2(
    this: Pinned<ArrayHashMap<K_, V, C, U>>,
    key: K_,
    hash: (autoContext: C, key: K_) => u32,
    eql: (autoContext: C, a: K_, b: K_, bIndex: usize) => boolean,
  ): V | null {
    const index = this.getIndex_2(key, hash, eql);
    return index !== null ? this.values.room[index] : null;
  }

  getU32(this: Pinned<ArrayHashMap<u32, V, AutoContext, U>>, key: u32): V | null {
    "use inline";
    const indexU32 = this.getIndexU32(key);
    return indexU32 !== null ? this.values.room[indexU32] : null;
  }

  getArrayIdentityContext(this: Pinned<ArrayHashMap<u32, V, ArrayIdentityContext, U>>, key: u32): V | null {
    const indexArrayIdentityContext = this.getIndexArrayIdentityContext(key);
    return indexArrayIdentityContext !== null ? this.values.room[indexArrayIdentityContext] : null;
  }

  /** Mutable value lookup. */
  getPtrMut(
    this: Pinned<ArrayHashMap<K_, V, AutoContext, U>>,
    key: K_,
    hash: (astRef: K_, state: Pinned<FxHasher>) => void,
    eq: (astRef: K_, other: K_) => boolean,
  ): V | null {
    "use inline";
    const i = this.getIndex(key, hash, eq);
    if (i === null) return null;
    return this.values.room[i];
  }

  /** Mutable value lookup. */
  getPtrMutRef(this: Pinned<ArrayHashMap<AstRef, Use>>, key: AstRef): Aim<Use> | null {
    "use inline";
    const i = this.getIndex(key, refHash, refEq);
    if (i === null) return null;
    return new ToItem<u32>(this.values, i);
  }

  /** Mutable value lookup. */
  getPtrMutKey(this: Pinned<ArrayHashMap<Key, V, AutoContext, U>>, key: Key): V | null {
    const i = this.getIndex_2(key, autoContextHash_SourceMapStoreKey, autoContextEql_SourceMapStoreKey);
    if (i === null) return null;
    return this.values.room[i];
  }

  /** Mutable value lookup. */
  getPtrMutU32(this: Pinned<ArrayHashMap<u32, RecordsAtPlugins>>, key: u32): Aim<RecordsAtPlugins> | null {
    "use inline";
    const i = this.getIndexU32(key);
    if (i === null) return null;
    return new ToItem<RecordsAtPlugins>(this.values, i);
  }

  /**
   * Recompute every stored hash from the current keys. Call after mutating
   * keys via `keysMut()`.
   */
  reIndex(this: Pinned<ArrayHashMap<u64, V, AutoContext, U>>, hash: (astRef: u64, state: Pinned<FxHasher>) => void): void {
    const all = this.keys.all();
    for (let i = 0; i < all.length; i++) {
      const k = all[i];
      this.hashes.room[i] = this.ctx.hash(k, hash);
    }
    this.dropIndex();
    if (this.keys.length > INDEX_THRESHOLD) this.rebuildIndex();
  }

  put<C>(
    this: Pinned<ArrayHashMap<K_, V, C, U>>,
    key: K_,
    value: V,
    hash: (autoContext: C, key: K_) => u32,
    eql: (autoContext: C, a: K_, b: K_, bIndex: usize) => boolean,
  ): void {
    const h = hash(this.ctx, key);
    const i = this.findHash(h, (k, idx) => eql(this.ctx, key, k, idx));
    if (i !== null) {
      // Only the value is assigned on hit; the original key is preserved.
      this.values.room[i] = value;
    } else {
      this.pushEntry(key, value, h);
    }
  }

  putTrue<C>(
    this: Pinned<ArrayHashMap<K_, true, C>>,
    key: K_,
    value: true,
    hash: (autoContext: C, key: K_) => u32,
    eql: (autoContext: C, a: K_, b: K_, bIndex: usize) => boolean,
  ): void {
    const h = hash(this.ctx, key);
    // Only the value is assigned on hit; the original key is preserved.
    const i = this.findHash(h, (k, idx) => eql(this.ctx, key, k, idx));
    if (i === null) this.pushEntry(key, true, h);
  }

  putVec<W>(
    this: Pinned<ArrayHashMap<K_, Pinned<Vec<W>>>>,
    key: K_,
    value: Pinned<Vec<W>>,
    hash: (astRef: K_, state: Pinned<FxHasher>) => void,
    eq: (astRef: K_, other: K_) => boolean,
  ): void {
    const h = this.ctx.hash(key, hash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, eq));
    if (i !== null) {
      // Only the value is assigned on hit; the original key is preserved.
      this.values.room[i].become(value);
    } else {
      this.pushEntry(key, value, h);
    }
  }

  putSeenDeclKey(this: Pinned<ArrayHashMap<SeenDeclKey, usize>>, key: SeenDeclKey, value: usize): void {
    const h = this.ctx.hash(key, throughhash2_void);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, ownEq2));
    if (i !== null) {
      // Only the value is assigned on hit; the original key is preserved.
      this.values.room[i] = value;
    } else {
      this.pushEntryUsize(key, value, h);
    }
  }

  putU32<C>(
    this: Pinned<ArrayHashMap<u32, V, C, U>>,
    key: u32,
    value: V,
    hash: (autoContext: C, key: u32) => u32,
    eql: (autoContext: C, a: u32, b: u32, bIndex: usize) => boolean,
  ): void {
    const h = hash(this.ctx, key);
    const i = this.findHash(h, (k, idx) => eql(this.ctx, key, k, idx));
    if (i !== null) {
      // Only the value is assigned on hit; the original key is preserved.
      this.values.room[i] = value;
    } else {
      this.pushEntry(key, value, h);
    }
  }

  putAutoContext(this: Pinned<ArrayHashMap<u32, true>>, key: u32, value: true): void {
    const h = this.ctx.hash<u32>(key, u32Hash);
    // Only the value is assigned on hit; the original key is preserved.
    const i = this.findHash(h, (k, idx) => this.ctx.eql<u32>(key, k, idx, atomEq));
    if (i === null) this.pushEntry(key, true, h);
  }

  putNoClobber(
    this: Pinned<ArrayHashMap<K_, V, AutoContext, U>>,
    key: K_,
    value: V,
    hash: (astRef: K_, state: Pinned<FxHasher>) => void,
  ): void {
    const h = this.ctx.hash<K_>(key, hash);
    this.pushEntry(key, value, h);
  }

  putNoClobberU32(this: Pinned<ArrayHashMap<u32, i32>>, key: u32, value: i32): void {
    const h = this.ctx.hash<u32>(key, u32Hash);
    this.pushEntry(key, value, h);
  }

  /**
   * PERF: skips the grow check, but `Vec.push` will still reallocate if
   * the caller lied about capacity.
   */
  putAssumeCapacity(
    this: Pinned<ArrayHashMap<K_, V, C, U>>,
    key: K_,
    value: V,
    hash: (autoContext: C, key: K_) => u32,
    eql: (autoContext: C, a: K_, b: K_, bIndex: usize) => boolean,
  ): void {
    this.put(key, value, hash, eql);
  }

  /**
   * PERF: skips the grow check, but `Vec.push` will still reallocate if
   * the caller lied about capacity.
   */
  putAssumeCapacityRef(this: Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>, key: AstRef, value: Pinned<Vec<u32>>): void {
    this.putVec(key, value, refHash, refEq);
  }

  /**
   * PERF: skips the grow check, but `Vec.push` will still reallocate if
   * the caller lied about capacity.
   */
  putAssumeCapacityU32(this: Pinned<ArrayHashMap<u32, V, ArrayIdentityContext, U>>, key: u32, value: V): void {
    this.putU32(key, value, ownHash3, ownEql2);
  }

  /** std-HashMap-compat alias for `put`, returning the displaced value. */
  insert<C>(
    this: Pinned<ArrayHashMap<K_, V, C, U>>,
    key: K_,
    value: V,
    hash: (autoContext: C, key: K_) => u32,
    eql: (autoContext: C, a: K_, b: K_, bIndex: usize) => boolean,
  ): V | null {
    const h = hash(this.ctx, key);
    const i = this.findHash(h, (k, idx) => eql(this.ctx, key, k, idx));
    if (i !== null) {
      // Like std::HashMap::insert: keep the original key on hit.
      const old = this.values.room[i];
      this.values.room[i] = value;
      return old;
    }
    this.pushEntry(key, value, h);
    return null;
  }

  /** std-HashMap-compat alias for `put`, returning the displaced value. */
  insertRef(
    this: Pinned<ArrayHashMap<AstRef, SourceLocation | null>>,
    key: AstRef,
    value: SourceLocation | null,
  ): SourceLocation | null | undefined {
    const h = this.ctx.hash(key, refHash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, refEq));
    if (i !== null) {
      // Like std::HashMap::insert: keep the original key on hit.
      const old = this.values.room[i];
      this.values.room[i] = value;
      return old;
    }
    this.pushEntry(key, value, h);
    return undefined;
  }

  /** std-HashMap-compat alias for `put`, returning the displaced value. */
  insert_2(
    this: Pinned<ArrayHashMap<K_, true>>,
    key: K_,
    value: true,
    hash: (astRef: K_, state: Pinned<FxHasher>) => void,
    eq: (astRef: K_, other: K_) => boolean,
  ): true | null {
    const h = this.ctx.hash(key, hash);
    // Like std::HashMap::insert: keep the original key on hit.
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, eq));
    if (i !== null) {
      this.values.room[i] = value;
      return true;
    }
    this.pushEntry(key, true, h);
    return null;
  }

  /** std-HashMap-compat alias for `put`, returning the displaced value. */
  insertBytes(
    this: Pinned<ArrayHashMap<Bytes, Pinned<CustomMediaRule>, AutoContext, Records<CustomMediaRule>>>,
    key: Bytes,
    value: Pinned<CustomMediaRule>,
  ): Pinned<CustomMediaRule> | null {
    const h = this.ctx.hash(key, boxU8sHash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, boxU8sEqPartialEq));
    if (i !== null) {
      // Like std::HashMap::insert: keep the original key on hit.
      this.values.room[i].swapWith(value);
      return value;
    }
    this.pushEntry(key, value, h);
    return null;
  }

  /** std-HashMap-compat alias for `put`, returning the displaced value. */
  insertLoc(this: Pinned<ArrayHashMap<Loc, V, AutoContext, U>>, key: Loc, value: V): V | null {
    const h = this.ctx.hash<Loc>(key, i32Hash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql<Loc>(key, k, idx, i32Eq));
    if (i !== null) {
      // Like std::HashMap::insert: keep the original key on hit.
      const old = this.values.room[i];
      this.values.room[i] = value;
      return old;
    }
    this.pushEntry(key, value, h);
    return null;
  }

  /** std-HashMap-compat alias for `put`, returning the displaced value. */
  insertAUnknownBoolean(
    this: Pinned<ArrayHashMap<K_, (a: unknown) => boolean>>,
    key: K_,
    value: (a: unknown) => boolean,
  ): ((a: unknown) => boolean) | null {
    const h = this.ctx.hash(key, optionNonNullc_voidHash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, optionNonNullc_voidEq));
    if (i !== null) {
      // Like std::HashMap::insert: keep the original key on hit.
      const old = this.values.room[i];
      this.values.room[i] = value;
      return old;
    }
    this.pushEntryAUnknownBoolean(key, value, h);
    return null;
  }

  /** std-HashMap-compat alias for `put`, returning the displaced value. */
  insertU32<C>(
    this: Pinned<ArrayHashMap<u32, V, C, U>>,
    key: u32,
    value: V,
    hash: (autoContext: C, key: u32) => u32,
    eql: (autoContext: C, a: u32, b: u32, bIndex: usize) => boolean,
  ): V | null {
    const h = hash(this.ctx, key);
    const i = this.findHash(h, (k, idx) => eql(this.ctx, key, k, idx));
    if (i !== null) {
      // Like std::HashMap::insert: keep the original key on hit.
      const old = this.values.room[i];
      this.values.room[i] = value;
      return old;
    }
    this.pushEntry(key, value, h);
    return null;
  }

  /** std-HashMap-compat alias for `put`, returning the displaced value. */
  insertBuf(this: Pinned<ArrayHashMap<Pinned<Buf>, Pinned<Buf>>>, key: Pinned<Buf>, value: Pinned<Buf>): Pinned<Buf> | null {
    const h = this.ctx.hash(key, vecU8Hash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, vecU8EqPartialEq));
    if (i !== null) {
      // Like std::HashMap::insert: keep the original key on hit.
      const old = pinned(this.values.room[i].moved());
      this.values.room[i].become(value);
      return old;
    }
    this.pushEntry(key, value, h);
    return null;
  }

  swapRemoveRef(this: Pinned<ArrayHashMap<AstRef, Use>>, key: AstRef): boolean {
    const i = this.getIndex(key, refHash, refEq);
    if (i === null) return false;
    this.swapRemoveAtRef(i);
    return true;
  }

  swapRemoveIndex(this: Pinned<ArrayHashMap<Index, boolean>>, key: Index): boolean {
    const i = this.getIndex_2(key, autoContextHash_BaseIndex, autoContextEql_BaseIndex);
    if (i === null) return false;
    this.swapRemoveAtIndex(i);
    return true;
  }

  swapRemoveBytes(this: Pinned<ArrayHashMap<Bytes, true>>, key: Bytes): boolean {
    const i = this.getIndex(key, boxU8sHash, boxU8sEqPartialEq);
    if (i === null) return false;
    this.swapRemoveAtTrue(i);
    return true;
  }

  swapRemoveAUnknownBoolean(this: Pinned<ArrayHashMap<K_, (a: unknown) => boolean>>, key: K_): boolean {
    const i = this.getIndex(key, optionNonNullc_voidHash, optionNonNullc_voidEq);
    if (i === null) return false;
    this.swapRemoveAtAUnknownBoolean(i);
    return true;
  }

  swapRemoveU32(this: Pinned<ArrayHashMap<u32, V, AutoContext, U>>, key: u32): boolean {
    const i = this.getIndexU32(key);
    if (i === null) return false;
    this.swapRemoveAtU32(i);
    return true;
  }

  swapRemoveRecordsAtPlugins(this: Pinned<ArrayHashMap<u32, RecordsAtPlugins>>, key: u32): boolean {
    const i = this.getIndexU32(key);
    if (i === null) return false;
    this.swapRemoveAtRecordsAtPlugins(i);
    return true;
  }

  swapRemove(
    this: Pinned<ArrayHashMap<u64, V, C, U>>,
    key: u64,
    hash: (autoContext: C, key: u64) => u32,
    eql: (autoContext: C, a: u64, b: u64, bIndex: usize) => boolean,
  ): boolean {
    const i = this.getIndex_2(key, hash, eql);
    if (i === null) return false;
    this.swapRemoveAt(i);
    return true;
  }

  /**
   * Swap-remove returning the removed `(K, V)` pair, or `null` if `key`
   * was not present.
   */
  fetchSwapRemove(
    this: Pinned<ArrayHashMap<K_, V, C, U>>,
    key: K_,
    hash: (autoContext: C, key: K_) => u32,
    eql: (autoContext: C, a: K_, b: K_, bIndex: usize) => boolean,
  ): [K_, V] | null {
    const i = this.getIndex_2(key, hash, eql);
    if (i === null) return null;
    return this.swapRemoveAt(i);
  }

  /**
   * Preserves insertion order of remaining entries.
   * Returns `true` if the key was present.
   */
  orderedRemove(
    this: Pinned<ArrayHashMap<K_, V, C, U>>,
    key: K_,
    hash: (autoContext: C, key: K_) => u32,
    eql: (autoContext: C, a: K_, b: K_, bIndex: usize) => boolean,
  ): boolean {
    return this.remove(key, hash, eql) !== null;
  }

  /**
   * std-HashMap-compat: ordered remove returning the value. Preserves the
   * relative order of remaining entries (unlike `swapRemove`).
   */
  removeRef(this: Pinned<ArrayHashMap<AstRef, V, AutoContext, U>>, key: AstRef): V | null {
    const i = this.getIndex(key, refHash, refEq);
    if (i === null) return null;
    this.keys.remove(i);
    this.hashes.remove(i);
    // Ordered remove shifts every index ≥ i; rebuild rather than patching
    // each slot. Immediate rebuild keeps subsequent lookups O(1) on this
    // rare path.
    this.dropIndex();
    if (this.keys.length > INDEX_THRESHOLD) this.rebuildIndex();
    return this.values.remove(i);
  }

  /**
   * std-HashMap-compat: ordered remove returning the value. Preserves the
   * relative order of remaining entries (unlike `swapRemove`).
   */
  remove(
    this: Pinned<ArrayHashMap<K_, V, C, U>>,
    key: K_,
    hash: (autoContext: C, key: K_) => u32,
    eql: (autoContext: C, a: K_, b: K_, bIndex: usize) => boolean,
  ): V | null {
    const i = this.getIndex_2(key, hash, eql);
    if (i === null) return null;
    this.keys.remove(i);
    this.hashes.remove(i);
    // Ordered remove shifts every index ≥ i; rebuild rather than patching
    // each slot. Immediate rebuild keeps subsequent lookups O(1) on this
    // rare path.
    this.dropIndex();
    if (this.keys.length > INDEX_THRESHOLD) this.rebuildIndex();
    return this.values.remove(i);
  }

  /** std-HashMap-compat alias for `getPtrMut`. */
  getMut(this: Pinned<ArrayHashMap<Pinned<SSLConfig> | null, V, AutoContext, U>>, key: Pinned<SSLConfig> | null): V | null {
    "use inline";
    return this.getPtrMut(key, ptrSSLConfigHash, ptrSSLConfigEq);
  }

  /** std-HashMap-compat alias for `getPtrMut`. */
  getMutKey(this: Pinned<ArrayHashMap<Key, V, AutoContext, U>>, key: Key): V | null {
    return this.getPtrMutKey(key);
  }

  /**
   * std-HashMap-compat `entry` API. Mirrors `std::collections::hash_map::Entry`
   * closely enough that call sites written against the old std-alias compile
   * unchanged. Backed by the same single-hash lookup as `getOrPut`.
   */
  entry<C, V, U extends ListLike<V> = Vec<V>>(
    this: Pinned<ArrayHashMap<K_, V, C, U>>,
    key: K_,
    hash: (autoContext: C, key: K_) => u32,
    eql: (autoContext: C, a: K_, b: K_, bIndex: usize) => boolean,
  ): MapEntry<K_, V, C, U> {
    const h = hash(this.ctx, key);
    const idx = this.findHash(h, (k, i) => eql(this.ctx, key, k, i));
    if (idx !== null) return { kind: MapEntryKind.Occupied, value: new OccupiedEntry<K_, V, C, U>(this, idx) };
    return { kind: MapEntryKind.Vacant, value: new VacantEntry<K_, V, C, U>(this, key, h) };
  }

  /**
   * std-HashMap-compat `entry` API. Mirrors `std::collections::hash_map::Entry`
   * closely enough that call sites written against the old std-alias compile
   * unchanged. Backed by the same single-hash lookup as `getOrPut`.
   */
  entryAutoContext<V>(
    this: Pinned<ArrayHashMap<K_, V>>,
    key: K_,
    hash: (self: K_, other: Pinned<FxHasher>) => void,
    eq: (self: K_, other: K_) => boolean,
  ): MapEntry<K_, V> {
    const h = this.ctx.hash<K_>(key, hash);
    const idx = this.findHash(h, (k, i) => this.ctx.eql<K_>(key, k, i, eq));
    if (idx !== null) return { kind: MapEntryKind.Occupied, value: new OccupiedEntry<K_, V>(this, idx) };
    return { kind: MapEntryKind.Vacant, value: new VacantEntry<K_, V>(this, key, h) };
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutVec<V, C, VClass extends { default2(): V }>(
    this: Pinned<ArrayHashMap<u64, V, C>>,
    key: u64,
    classOfV: VClass,
    hash: (autoContext: C, key: u64) => u32,
    eql: (autoContext: C, a: u64, b: u64, bIndex: usize) => boolean,
  ): GetOrPutResult<u64, V, Aim<u64>, Aim<V>> {
    const h = hash(this.ctx, key);
    const i = this.findHash(h, (k, idx) => eql(this.ctx, key, k, idx));
    if (i !== null) return this.gopAtVec(i, true);
    const i2 = this.pushEntry(key, classOfV.default2(), h);
    return this.gopAtVec(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPut(
    this: Pinned<ArrayHashMap<u64, V, AutoContext, U>>,
    key: u64,
    hash: (astRef: u64, state: Pinned<FxHasher>) => void,
    eq: (astRef: u64, other: u64) => boolean,
    defaultV: () => V,
  ): GetOrPutResult<u64, V, Aim<u64>, V> {
    const h = this.ctx.hash(key, hash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, eq));
    if (i !== null) return this.gopAt_3(i, true);
    const i2 = this.pushEntry(key, defaultV(), h);
    return this.gopAt_3(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutRef(this: Pinned<ArrayHashMap<AstRef, true>>, key: AstRef): GetOrPutResult<AstRef, true, Aim<AstRef>, true> {
    const h = this.ctx.hash(key, refHash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, refEq));
    if (i !== null) return this.gopAtRef(i, true);
    const i2 = this.pushEntry(key, true, h);
    return this.gopAtRef(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutUse(this: Pinned<ArrayHashMap<AstRef, Use>>, key: AstRef): GetOrPutResult<AstRef, Use, Aim<AstRef>, Aim<Use>> {
    const h = this.ctx.hash(key, refHash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, refEq));
    if (i !== null) return this.gopAtUse(i, true);
    const i2 = this.pushEntry(key, atomicU32Default(), h);
    return this.gopAtUse(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutIndex(this: Pinned<ArrayHashMap<Index, boolean>>, key: Index): GetOrPutResult<Index, boolean, Aim<Index>, Aim<boolean>> {
    const h = this.ctx.hash<Index>(key, u32Hash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql<Index>(key, k, idx, atomEq));
    if (i !== null) return this.gopAt_7(i, true);
    const i2 = this.pushEntry(key, cssEntryPointMetaDefault(), h);
    return this.gopAt_7(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutBytes(this: Pinned<ArrayHashMap<Bytes, u32, BoxedSliceContext>>, key: Bytes): GetOrPutResult<Bytes, u32, Aim<Bytes>, Aim<u32>> {
    const h = this.ctx.hash(key);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) return this.gopAt_5(i, true);
    const i2 = this.pushEntry(key, genericIndexDefault(), h);
    return this.gopAt_5(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutTrue(this: Pinned<ArrayHashMap<Bytes, true>>, key: Bytes): GetOrPutResult<Bytes, true, Aim<Bytes>, true> {
    const h = this.ctx.hash(key, boxU8sHash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, boxU8sEqPartialEq));
    if (i !== null) return this.gopAtTrue(i, true);
    const i2 = this.pushEntry(key, true, h);
    return this.gopAtTrue(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutEncodedPattern(
    this: Pinned<ArrayHashMap<Pinned<EncodedPattern>, u32, EffectiveUrlContext>>,
    key: Pinned<EncodedPattern>,
  ): GetOrPutResult<Pinned<EncodedPattern>, u32, Pinned<EncodedPattern>, Aim<u32>> {
    const h = this.ctx.hash(key);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) return this.gopAtU32(i, true);
    const i2 = this.pushEntry(key, genericIndexDefault(), h);
    return this.gopAtU32(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutAutoContext<VClass extends { default2(): V }>(
    this: Pinned<ArrayHashMap<u32, V, AutoContext, U>>,
    key: u32,
    classOfV: VClass,
  ): GetOrPutResult<u32, V, Aim<u32>, V> {
    const h = this.ctx.hash<u32>(key, u32Hash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql<u32>(key, k, idx, atomEq));
    if (i !== null) return this.gopAt_2(i, true);
    const i2 = this.pushEntry(key, classOfV.default2(), h);
    return this.gopAt_2(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutU32(this: Pinned<ArrayHashMap<u32, usize>>, key: u32): GetOrPutResult<u32, usize, Aim<u32>, Lasting<usize[]>> {
    const h = this.ctx.hash<u32>(key, u32Hash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql<u32>(key, k, idx, atomEq));
    if (i !== null) return this.gopAtUsize(i, true);
    const i2 = this.pushEntry(key, atomicUsizeDefault(), h);
    return this.gopAtUsize(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutI32(this: Pinned<ArrayHashMap<u32, i32>>, key: u32): GetOrPutResult<u32, i32, Aim<u32>, Aim<i32>> {
    const h = this.ctx.hash<u32>(key, u32Hash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql<u32>(key, k, idx, atomEq));
    if (i !== null) return this.gopAt_9(i, true);
    const i2 = this.pushEntry(key, i32Default(), h);
    return this.gopAt_9(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPut_4(this: Pinned<ArrayHashMap<u32, V, AutoContext, U>>, key: u32, defaultV: () => V): GetOrPutResult<u32, V, Aim<u32>, V> {
    const h = this.ctx.hash<u32>(key, u32Hash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql<u32>(key, k, idx, atomEq));
    if (i !== null) return this.gopAt_2(i, true);
    const i2 = this.pushEntry(key, defaultV(), h);
    return this.gopAt_2(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutRecordsAtPlugins(
    this: Pinned<ArrayHashMap<u32, RecordsAtPlugins>>,
    key: u32,
  ): GetOrPutResult<u32, RecordsAtPlugins, Aim<u32>, Aim<RecordsAtPlugins>> {
    const h = this.ctx.hash<u32>(key, u32Hash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql<u32>(key, k, idx, atomEq));
    if (i !== null) return this.gopAt_7(i, true);
    const i2 = this.pushEntry(key, RecordsAtPlugins.default2(), h);
    return this.gopAt_7(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutVecTrue(this: Pinned<ArrayHashMap<u32, true>>, key: u32): GetOrPutResult<u32, true, Aim<u32>, true> {
    const h = this.ctx.hash<u32>(key, u32Hash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql<u32>(key, k, idx, atomEq));
    if (i !== null) return this.gopAtVecTrue(i, true);
    const i2 = this.pushEntry(key, true, h);
    return this.gopAtVecTrue(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutUsize(this: Pinned<ArrayHashMap<u32, usize>>, key: u32): GetOrPutResult<u32, usize, Aim<u32>, Aim<usize>> {
    const h = this.ctx.hash<u32>(key, u32Hash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql<u32>(key, k, idx, atomEq));
    if (i !== null) return this.gopAt_9(i, true);
    const i2 = this.pushEntryUsize(key, atomicUsizeDefault(), h);
    return this.gopAt_9(i2, false);
  }

  /**
   * Look up `key`; if absent, append it with a defaulted
   * value slot and return `found_existing = false`.
   */
  getOrPutChunk(
    this: Pinned<ArrayHashMap<Bytes, Pinned<Chunk>>>,
    key: Bytes,
  ): GetOrPutResult<Bytes, Pinned<Chunk>, Aim<Bytes>, Pinned<Chunk>> {
    const h = this.ctx.hash(key, boxU8sHash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, boxU8sEqPartialEq));
    if (i !== null) return this.gopAt(i, true);
    const i2 = this.pushEntry(key, Chunk.default(), h);
    return this.gopAt(i2, false);
  }

  /**
   * Like `getOrPut` but skips the grow
   * check. Caller must have called `ensureUnusedCapacity` first.
   */
  getOrPutAssumeCapacity(this: Pinned<ArrayHashMap<Bytes, true>>, key: Bytes): GetOrPutResult<Bytes, true, Aim<Bytes>, true> {
    const h = this.ctx.hash(key, boxU8sHash);
    const i = this.findHash(h, (k, idx) => this.ctx.eql(key, k, idx, boxU8sEqPartialEq));
    if (i !== null) return this.gopAtTrue(i, true);
    // PERF: `push_within_capacity` is unstable; `push` is a no-grow
    // when the prior `ensureUnusedCapacity` reserved the slot.
    const i2 = this.pushEntry(key, true, h);
    return this.gopAtTrue(i2, false);
  }

  /** Like `getOrPut` but writes `value` when absent. */
  getOrPutValue<V extends { become(other: V): void }>(
    this: Pinned<ArrayHashMap<AstRef, V>>,
    key: AstRef,
    value: V,
    defaultV: () => V,
  ): GetOrPutResult<AstRef, V, Aim<AstRef>, V> {
    "use inline";
    const gop = pinned(this.getOrPut(key, refHash, refEq, defaultV));
    if (!gop.foundExisting) gop.valuePtr.become(value);
    return gop.moved();
  }

  /** Like `getOrPut` but writes `value` when absent. */
  getOrPutValueRef(this: Pinned<ArrayHashMap<AstRef, Use>>, key: AstRef, value: Use): GetOrPutResult<AstRef, Use, Aim<AstRef>, Aim<Use>> {
    "use inline";
    const gop = pinned(this.getOrPutUse(key));
    if (!gop.foundExisting) aim<u32>(gop.valuePtr, value);
    return gop.moved();
  }

  /** Like `getOrPut` but writes `value` when absent. */
  getOrPutValueU32(
    this: Pinned<ArrayHashMap<u32, Pinned<Vec<CrossChunkImportItem>>>>,
    key: u32,
    value: Pinned<Vec<CrossChunkImportItem>>,
  ): GetOrPutResult<u32, Pinned<Vec<CrossChunkImportItem>>, Aim<u32>, Pinned<Vec<CrossChunkImportItem>>> {
    "use inline";
    const gop = pinned(this.getOrPut_4(key, vecCrossChunkImportItemDefault));
    if (!gop.foundExisting) gop.valuePtr.become(value);
    return gop.moved();
  }

  /**
   * Look up by `key` using `adapter` for hash/eql;
   * on miss, append a *defaulted* `K`/`V` pair — caller fills both via
   * `keyPtr` / `valuePtr`.
   */
  getOrPutAdapted(
    this: Pinned<ArrayHashMap<SemverStringString, V, C, U>>,
    key: SemverStringString,
    adapter: ArrayHashContext,
    defaultV: () => V,
  ): GetOrPutResult<SemverStringString, V, Aim<SemverStringString>, V> {
    const h = adapter.hash(key);
    const i = this.findHash(h, (k, idx) => adapter.eql(key, k, idx));
    if (i !== null) return this.gopAt(i, true);
    const i2 = this.pushEntry(stringDefault1(), defaultV(), h);
    return this.gopAt(i2, false);
  }

  /**
   * Look up by `key` using `adapter` for hash/eql;
   * on miss, append a *defaulted* `K`/`V` pair — caller fills both via
   * `keyPtr` / `valuePtr`.
   */
  getOrPutAdaptedTrue(this: Pinned<ArrayHashMap<true, true, C>>, key: u32, adapter: Adapter): GetOrPutResult<true, true, true, true> {
    const h = adapter.hash(key);
    const i = this.findHashAbTrueUsizeBoolean(h, (k, idx) => adapter.eql(key, true, idx));
    if (i !== null) return this.gopAt_16(i, true);
    const i2 = this.pushEntry(true, true, h);
    return this.gopAt_16(i2, false);
  }
}

/**
 * Insertion-ordered hash map with contiguous key / value storage.
 *
 * `A` routes the three column `Vec`s and (for `StringArrayHashMap`) the
 * per-key `Box<[u8], A>` through the same allocator, so an
 * `ArrayHashMap<_, _, _, AstAlloc>` is bulk-freed by the AST arena's
 * `mi_heap_destroy` instead of leaking on the global heap when its owning AST
 * node never has `Drop` run (the `BabyList` pattern — same motivation as
 * `Vec<T, AstAlloc>` for `G.DeclList`/`PropertyList`, and
 * `StringHashMap<V, AstAlloc>` for `Scope.members`).
 */
export class ArrayHashMapRefPtrProcessUnitByAddress implements Value {
  constructor(
    readonly keys: Inline<Pinned<Vec<Pinned<RefPtr<Process>>>>>,
    readonly values: Inline<Pinned<Vec<true>>>,
    readonly hashes: Inline<Pinned<Vec<u32>>>,
    /**
     * `hash → entry index` accelerator. `null` below `INDEX_THRESHOLD`
     * entries. Stores `u32` indices; the table is hashed by `spreadHash`
     * of `self.hashes[i]` so lookups never re-hash `K`. Kept in sync with
     * the column vecs by every mutation path (patched on point removal,
     * rebuilt on permutation). Both the `Box` and the table's bucket array
     * route through `A`, so an `ArrayHashMap<_, _, _, AstAlloc>` whose `Drop`
     * never runs (arena bulk-free) strands nothing on the global heap.
     *
     * Boxed so the per-map header cost is 8 B (`Option<Box>` uses the
     * `NonNull` niche) instead of the 32 B inline `HashTable` — `Part`
     * embeds two `ArrayHashMap`s, so the inline shape alone added +48 B to
     * every `Part` and doubled the `Vec<Part>` grow `memmove`s the bundler
     * page-faults on. The box is allocated once, lazily, at the
     * `INDEX_THRESHOLD` crossover.
     */
    public index: Pinned<Slots> | null,
  ) {}

  moved(): ArrayHashMapRefPtrProcessUnitByAddress {
    return new ArrayHashMapRefPtrProcessUnitByAddress(this.keys.moved(), this.values.moved(), this.hashes.moved(), this.index);
  }

  become(this: Pinned<ArrayHashMapRefPtrProcessUnitByAddress>, other: ArrayHashMapRefPtrProcessUnitByAddress): void {
    this.keys.become(other.keys);
    this.values.become(other.values);
    this.hashes.become(other.hashes);
    this.index = other.index;
  }

  static default(): Pinned<ArrayHashMapRefPtrProcessUnitByAddress> {
    return ArrayHashMapRefPtrProcessUnitByAddress.default2();
  }

  static default2(): ArrayHashMapRefPtrProcessUnitByAddress {
    return ArrayHashMapRefPtrProcessUnitByAddress.new();
  }

  static new(): ArrayHashMapRefPtrProcessUnitByAddress {
    "use inline";
    return new ArrayHashMapRefPtrProcessUnitByAddress(
      /* keys */ new Vec<Pinned<RefPtr<Process>>>(),
      /* values */ new Vec<true>(),
      /* hashes */ new Vec<u32>(),
      /* index */ null,
    );
  }
}

/**
 * std-HashMap-compat entry. Named `MapEntry` (not `Entry`) to avoid clashing
 * with the iterator `Entry` above; re-exported as `hashMap::Entry`.
 */
export const enum MapEntryKind {
  Occupied,
  Vacant,
}
export type MapEntry<K_, V, C = AutoContext, U extends ListLike<V> = Vec<V>> =
  | { readonly kind: MapEntryKind.Occupied; readonly value: Pinned<OccupiedEntry<K_, V, C, U>> }
  | { readonly kind: MapEntryKind.Vacant; readonly value: VacantEntry<K_, V, C, U> };

class OccupiedEntry<K_, V, C = AutoContext, U extends ListLike<V> = Vec<V>> implements Value {
  constructor(
    public map: Pinned<ArrayHashMap<K_, V, C, U>>,
    readonly idx: usize,
  ) {}

  get(this: Pinned<OccupiedEntry<K_, V, C, U>>): V {
    return this.map.values.room[this.idx];
  }

  intoMut(this: Pinned<OccupiedEntry<K_, V, C, U>>): V {
    return this.map.values.room[this.idx];
  }
}

class VacantEntry<K_, V, C = AutoContext, U extends ListLike<V> = Vec<V>> implements Value {
  constructor(
    readonly map: Pinned<ArrayHashMap<K_, V, C, U>>,
    readonly key: K_,
    readonly hash: u32,
  ) {}

  /** Position `insert` will append the entry at (indexmap parity). */
  index(): usize {
    return this.map.keys.length;
  }

  insert(value: V): V {
    const i = this.map.pushEntry(this.key, value, this.hash);
    return this.map.values.room[i];
  }

  insert_2(
    this: VacantEntry<u64, Pinned<RefPtr<Pinned<StaticRoute>>>, C>,
    value: Pinned<RefPtr<Pinned<StaticRoute>>>,
  ): Pinned<RefPtr<Pinned<StaticRoute>>> {
    const key = this.key;
    const i = this.map.pushEntryU64(key, value, this.hash);
    return this.map.values.room[i];
  }
}

export function mapEntryOrInsertWith<K_, V, U extends ListLike<V> = Vec<V>>(self: MapEntry<K_, V, AutoContext, U>, f: () => V): V {
  "use inline";
  if (self.kind === MapEntryKind.Occupied) return self.value.intoMut();
  return self.value.insert(f());
}

export function mapEntryOrDefault(
  self: MapEntry<AstRef, Pinned<ComposesEntry>, AutoContext, Records<ComposesEntry>>,
): Pinned<ComposesEntry> {
  return mapEntryOrInsertWith<AstRef, Pinned<ComposesEntry>, Records<ComposesEntry>>(self, () => {
    return ComposesEntry.default();
  });
}

/**
 * `std.StringArrayHashMap(V)` / `bun.CaseInsensitiveASCIIStringArrayHashMap(V)`.
 *
 * Newtype (not an alias) so `getOrPut` / `get` / `put` can take `&[u8]`
 * borrows — keys are `Box<[u8]>` and the borrowing methods box on insert.
 */
export class StringArrayHashMap<V, U extends VecLike<V> = Vec<V>> implements Value {
  constructor(
    readonly inner: Inline<Pinned<ArrayHashMap<Bytes, V, BoxedSliceContext, U>>>,
    public ctx: StringContext,
  ) {}

  moved(): StringArrayHashMap<V, U> {
    return new StringArrayHashMap<V, U>(this.inner.moved(), this.ctx);
  }

  become(this: Pinned<StringArrayHashMap<V, U>>, other: StringArrayHashMap<V, U>): void {
    this.inner.become(other.inner);
    this.ctx = other.ctx;
  }

  copy(): StringArrayHashMap<V, U> {
    return new StringArrayHashMap<V, U>(this.inner.moved(), this.ctx);
  }

  swapWith(this: Pinned<StringArrayHashMap<V, U>>, other: Pinned<StringArrayHashMap<V, U>>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static default<V>(): Pinned<StringArrayHashMap<V>> {
    return StringArrayHashMap.default2();
  }

  static default2<V>(): StringArrayHashMap<V> {
    "use inline";
    return new StringArrayHashMap<V>(
      ArrayHashMap.new<Bytes, V, BoxedSliceContext, typeof BoxedSliceContext>(BoxedSliceContext),
      StringContext.default2(),
    );
  }

  static default2_2(): StringArrayHashMap<u8, Buf> {
    "use inline";
    return new StringArrayHashMap<u8, Buf>(ArrayHashMap.new_3(), StringContext.default2());
  }

  static default2_3(): StringArrayHashMap<Pinned<PeerDecl>, Records<PeerDecl>> {
    "use inline";
    return new StringArrayHashMap<Pinned<PeerDecl>, Records<PeerDecl>>(
      ArrayHashMap.new_2<Bytes, Pinned<PeerDecl>, BoxedSliceContext, typeof BoxedSliceContext>(BoxedSliceContext),
      StringContext.default2(),
    );
  }

  /** Fallible (OOM) clone; kept as `Result` for API stability. */
  clone_2(this: Pinned<StringArrayHashMap<BuiltInModule>>): StringArrayHashMap<BuiltInModule> {
    "use inline";
    return new StringArrayHashMap<BuiltInModule>(this.inner.cloneBytes(), StringContext.default2());
  }

  /** Fallible (OOM) clone; kept as `Result` for API stability. */
  clone_3(this: Pinned<StringArrayHashMap<Bytes>>): StringArrayHashMap<Bytes> {
    "use inline";
    return new StringArrayHashMap<Bytes>(this.inner.cloneBoxedSliceContext(), StringContext.default2());
  }

  /** Fallible (OOM) clone; kept as `Result` for API stability. */
  cloneHashTableValue(this: Pinned<StringArrayHashMap<Pinned<HashTableValue>>>): StringArrayHashMap<Pinned<HashTableValue>> {
    "use inline";
    return new StringArrayHashMap<Pinned<HashTableValue>>(this.inner.cloneHashTableValue(), StringContext.default2());
  }

  /** Fallible (OOM) clone; kept as `Result` for API stability. */
  clone(this: Pinned<StringArrayHashMap<V>>): StringArrayHashMap<V> {
    "use inline";
    return new StringArrayHashMap<V>(this.inner.clone(), StringContext.default2());
  }

  /** Fallible (OOM) clone; kept as `Result` for API stability. */
  cloneReplaceableExport(this: Pinned<StringArrayHashMap<ReplaceableExport>>): StringArrayHashMap<ReplaceableExport> {
    "use inline";
    return new StringArrayHashMap<ReplaceableExport>(this.inner.cloneReplaceableExport(), StringContext.default2());
  }

  static new<V, U extends VecLike<V> = Vec<V>>(default2: () => StringArrayHashMap<V, U>): StringArrayHashMap<V, U> {
    return default2();
  }

  static withCapacity<V>(n: usize): StringArrayHashMap<V> {
    const m = pinned(StringArrayHashMap.default2<V>());
    m.inner.reserve(n);
    return m.moved();
  }

  find(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes): usize | null {
    "use inline";
    const h = this.ctx.hash(key);
    return this.inner.findHash(h, (k, i) => this.ctx.eql(key, k, i));
  }

  find_2(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes): usize | null {
    "use inline";
    const h = this.ctx.hash(key);
    return this.inner.findHash(h, (k, i) => this.ctx.eql(key, k, i));
  }

  getIndex(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes): usize | null {
    return this.find(key);
  }

  contains(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes): boolean {
    return this.find(key) !== null;
  }

  containsKey(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes): boolean {
    return this.contains(key);
  }

  get(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes): V | null {
    const x = this.find(key);
    return x !== null ? this.inner.values.room[x] : null;
  }

  getMaybeBytes(this: Pinned<StringArrayHashMap<Bytes | null>>, key: Bytes): Bytes | null | undefined {
    const x = this.find(key);
    return x !== null ? this.inner.values.room[x] : undefined;
  }

  getU32(this: Pinned<StringArrayHashMap<u32>>, key: Bytes): u32 | null {
    const x = this.find_2(key);
    return x !== null ? this.inner.values.room[x] : null;
  }

  getPtrMut(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes): V | null {
    const i = this.find(key);
    if (i === null) return null;
    return this.inner.values.room[i];
  }

  getPtrMutParsePassSymbolUse(this: Pinned<StringArrayHashMap<ParsePassSymbolUse>>, key: Bytes): Aim<ParsePassSymbolUse> | null {
    const i = this.find(key);
    if (i === null) return null;
    return new ToItem<ParsePassSymbolUse>(this.inner.values, i);
  }

  /** std-HashMap-compat alias for `getPtrMut`. */
  getMut(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes): V | null {
    return this.getPtrMut(key);
  }

  insert(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes, value: V): V | null {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) {
      const old = this.inner.values.room[i];
      this.inner.values.room[i] = value;
      return old;
    }
    this.inner.pushEntry(boxKey(key), value, h);
    return null;
  }

  insert_2(this: Pinned<StringArrayHashMap<true>>, key: Bytes, value: true): true | null {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) {
      this.inner.values.room[i] = value;
      return true;
    }
    this.inner.pushEntry(boxKey(key), true, h);
    return null;
  }

  put(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes, value: V): void {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) this.inner.values.room[i] = value;
    else this.inner.pushEntry(boxKey(key), value, h);
  }

  putPath(this: Pinned<StringArrayHashMap<Pinned<Path>>>, key: Bytes, value: Pinned<Path>): void {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) this.inner.values.room[i] = value.copy();
    else this.inner.pushEntryPath(boxKey(key), value, h);
  }

  put_2<V extends { become(other: V): void }, U extends ListLike<V>>(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes, value: V): void {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) this.inner.values.room[i].become(value);
    else this.inner.pushEntry(boxKey(key), value, h);
  }

  putU32(this: Pinned<StringArrayHashMap<u32>>, key: Bytes, value: u32): void {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) this.inner.values.room[i] = value;
    else this.inner.pushEntry(boxKey(key), value, h);
  }

  putTrue(this: Pinned<StringArrayHashMap<true>>, key: Bytes, value: true): void {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i === null) this.inner.pushEntry(boxKey(key), true, h);
  }

  putUsize(this: Pinned<StringArrayHashMap<usize>>, key: Bytes, value: usize): void {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) this.inner.values.room[i] = value;
    else this.inner.pushEntryUsize(boxKey(key), value, h);
  }

  putAssumeCapacity(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes, value: V): void {
    this.put(key, value);
  }

  putAssumeCapacityString(this: Pinned<StringArrayHashMap<CoreString>>, key: Bytes, value: CoreString): void {
    this.put_2(key, value);
  }

  putAssumeCapacityTrue(this: Pinned<StringArrayHashMap<true>>, key: Bytes, value: true): void {
    this.putTrue(key, true);
  }

  swapRemove(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes): boolean {
    const i = this.find(key);
    if (i === null) return false;
    this.inner.swapRemoveAt_2(i);
    return true;
  }

  swapRemoveTrue(this: Pinned<StringArrayHashMap<true>>, key: Bytes): boolean {
    const i = this.find(key);
    if (i === null) return false;
    this.inner.swapRemoveAtTrue(i);
    return true;
  }

  /**
   * Removes the entry (swapping the last element into its slot) and
   * returns the owned key/value pair.
   */
  fetchSwapRemove(this: Pinned<StringArrayHashMap<u32>>, key: Bytes): KV<Bytes, u32> | null {
    const i = this.find(key);
    if (i === null) return null;
    const v = this.inner.swapRemoveAtVec(i)[1];
    return new KV<Bytes, u32>(v);
  }

  /**
   * See `ArrayHashMap.getOrPut`. The key is boxed on insert; callers that
   * then write `*gop.key_ptr = Box::from(key)` are doing a redundant alloc —
   * harmless.
   */
  getOrPutVec<V, VClass extends { default2(): V }>(
    this: Pinned<StringArrayHashMap<V>>,
    key: Bytes,
    classOfV: VClass,
  ): GetOrPutResult<Bytes, V, Aim<Bytes>, Aim<V>> {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) return this.inner.gopAt_6(i, true);
    const i2 = this.inner.pushEntry(boxKey(key), classOfV.default2(), h);
    return this.inner.gopAt_6(i2, false);
  }

  /**
   * See `ArrayHashMap.getOrPut`. The key is boxed on insert; callers that
   * then write `*gop.key_ptr = Box::from(key)` are doing a redundant alloc —
   * harmless.
   */
  getOrPutFlags(this: Pinned<StringArrayHashMap<Flags, Buf>>, key: Bytes): GetOrPutResult<Bytes, Flags, Aim<Bytes>, Aim<Flags>> {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) return this.inner.gopAtFlags(i, true);
    const i2 = this.inner.pushEntry(boxKey(key), internalBitFlagsDefault(), h);
    return this.inner.gopAtFlags(i2, false);
  }

  /**
   * See `ArrayHashMap.getOrPut`. The key is boxed on insert; callers that
   * then write `*gop.key_ptr = Box::from(key)` are doing a redundant alloc —
   * harmless.
   */
  getOrPut(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes, defaultV: () => V): GetOrPutResult<Bytes, V, Aim<Bytes>, V> {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) return this.inner.gopAt(i, true);
    const i2 = this.inner.pushEntry(boxKey(key), defaultV(), h);
    return this.inner.gopAt(i2, false);
  }

  /**
   * See `ArrayHashMap.getOrPut`. The key is boxed on insert; callers that
   * then write `*gop.key_ptr = Box::from(key)` are doing a redundant alloc —
   * harmless.
   */
  getOrPutU32(this: Pinned<StringArrayHashMap<u32>>, key: Bytes): GetOrPutResult<Bytes, u32, Aim<Bytes>, Aim<u32>> {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) return this.inner.gopAt_5(i, true);
    const i2 = this.inner.pushEntry(boxKey(key), genericIndexDefault(), h);
    return this.inner.gopAt_5(i2, false);
  }

  /**
   * See `ArrayHashMap.getOrPut`. The key is boxed on insert; callers that
   * then write `*gop.key_ptr = Box::from(key)` are doing a redundant alloc —
   * harmless.
   */
  getOrPutVecU32(this: Pinned<StringArrayHashMap<u32>>, key: Bytes): GetOrPutResult<Bytes, u32, Aim<Bytes>, Aim<u32>> {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) return this.inner.gopAt_5(i, true);
    const i2 = this.inner.pushEntry(boxKey(key), atomicU32Default(), h);
    return this.inner.gopAt_5(i2, false);
  }

  /**
   * See `ArrayHashMap.getOrPut`. The key is boxed on insert; callers that
   * then write `*gop.key_ptr = Box::from(key)` are doing a redundant alloc —
   * harmless.
   */
  getOrPutTrue(this: Pinned<StringArrayHashMap<true>>, key: Bytes): GetOrPutResult<Bytes, true, Aim<Bytes>, true> {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) return this.inner.gopAtTrue(i, true);
    const boxKey2 = boxKey(key);
    const i2 = this.inner.pushEntry(boxKey2, true, h);
    return this.inner.gopAtTrue(i2, false);
  }

  /**
   * See `ArrayHashMap.getOrPut`. The key is boxed on insert; callers that
   * then write `*gop.key_ptr = Box::from(key)` are doing a redundant alloc —
   * harmless.
   */
  getOrPutUsize(this: Pinned<StringArrayHashMap<usize>>, key: Bytes): GetOrPutResult<Bytes, usize, Aim<Bytes>, Aim<usize>> {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) return this.inner.gopAt_5(i, true);
    const i2 = this.inner.pushEntryUsize(boxKey(key), atomicUsizeDefault(), h);
    return this.inner.gopAt_5(i2, false);
  }

  getOrPutValueBytes(
    this: Pinned<StringArrayHashMap<Bytes>>,
    key: Bytes,
    value: Bytes,
  ): GetOrPutResult<Bytes, Bytes, Aim<Bytes>, Aim<Bytes>> {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) return this.inner.gopAt_6(i, true);
    const i2 = this.inner.pushEntry(boxKey(key), value, h);
    return this.inner.gopAt_6(i2, false);
  }

  getOrPutValue(this: Pinned<StringArrayHashMap<V, U>>, key: Bytes, value: V): GetOrPutResult<Bytes, V, Aim<Bytes>, V> {
    const h = this.ctx.hash(key);
    const i = this.inner.findHash(h, (k, idx) => this.ctx.eql(key, k, idx));
    if (i !== null) return this.inner.gopAt(i, true);
    const i2 = this.inner.pushEntry(boxKey(key), value, h);
    return this.inner.gopAt(i2, false);
  }

  iterator(this: Pinned<StringArrayHashMap<NamedExport>>): Iter<Bytes, NamedExport> {
    return this.inner.iterator();
  }
}

/**
 * Thin newtype over `hashbrown::HashMap` that adds
 * the `getOrPut` / `getOrPutValue` entry points while keeping the
 * `hashbrown` surface (`.get`, `.containsKey`, `.reserve`, `.insert`, …)
 * reachable via `Deref`.
 *
 * Allocator-generic so AST containers (`Scope.members` &c.) can route both
 * the table *and* the owned-key boxes through `AstAlloc`,
 * so the map's backing store lives
 * in the same arena as the AST nodes that hold it. The `A = Global` default
 * keeps every existing `StringHashMap<V>` site source-compatible.
 */
export class StringHashMap<V, U extends ListLike<V>, W extends { eq(self: Bytes, other: Bytes): boolean }> implements Value {
  constructor(readonly inner: Inline<Pinned<HashMap<Bytes, V, W, U>>>) {}

  become(this: Pinned<StringHashMap<V, U, W>>, other: StringHashMap<V, U, W>): void {
    this.inner.become(other.inner);
  }

  moved(): StringHashMap<V, U, W> {
    return new StringHashMap<V, U, W>(this.inner.moved());
  }

  clone(this: Pinned<StringHashMap<V, Vec<V>, W>>): StringHashMap<V, Vec<V>, W> {
    return new StringHashMap<V, Vec<V>, W>(this.inner.clone());
  }

  clone_2(this: Pinned<StringHashMap<LinkedMember, Vec<LinkedMember>, W>>): StringHashMap<LinkedMember, Vec<LinkedMember>, W> {
    return new StringHashMap<LinkedMember, Vec<LinkedMember>, W>(this.inner.clone_2());
  }

  static default<V>(): Pinned<StringHashMap<V, Vec<V>, typeof OfBytes3>> {
    return StringHashMap.default2(OfBytes3);
  }

  static default2<V, OfK extends { eq(self: Bytes, other: Bytes): boolean }>(ofK: OfK): StringHashMap<V, Vec<V>, OfK> {
    "use inline";
    return new StringHashMap<V, Vec<V>, OfK>(HashMap.withHasherIn(ofK));
  }

  static default2_2(): StringHashMap<
    Pinned<WorkspacePackageJsoncacheMapEntry>,
    Records<WorkspacePackageJsoncacheMapEntry>,
    typeof OfBytes3
  > {
    "use inline";
    return new StringHashMap<Pinned<WorkspacePackageJsoncacheMapEntry>, Records<WorkspacePackageJsoncacheMapEntry>, typeof OfBytes3>(
      HashMap.withHasherIn_2(OfBytes3),
    );
  }

  static new<V, OfK extends { eq(self: Bytes, other: Bytes): boolean }>(ofK: OfK): StringHashMap<V, Vec<V>, OfK> {
    return StringHashMap.default2(ofK);
  }

  count(this: Pinned<StringHashMap<V, U, W>>): usize {
    return this.inner.len();
  }

  /**
   * Inherent forwarder so callers can name
   * `StringHashMap.values` without relying on `Deref` resolution.
   */
  values(this: Pinned<StringHashMap<V, U, W>>): Values<Bytes, V> {
    return this.inner.getValues();
  }

  ensureTotalCapacity(this: Pinned<StringHashMap<V, U, W>>, n: usize): void {
    "use inline";
  }

  put<X>(this: Pinned<StringHashMap<V, U, W>>, key: Bytes, value: V): void {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) fromKeyHashedNocheck.value.insert(value);
    else fromKeyHashedNocheck.value.map.add(hash, ownedKey(key), value);
  }

  putVec<V extends { moved(): V }>(this: Pinned<StringHashMap<V, Vec<V>, W>>, key: Bytes, value: V): void {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) pinned(fromKeyHashedNocheck.value.insert_2<V>(value));
    else fromKeyHashedNocheck.value.map.add(hash, ownedKey(key), value);
  }

  putRefPtr(
    this: Pinned<StringHashMap<Pinned<RefPtr<Pinned<Route>>>, Vec<Pinned<RefPtr<Pinned<Route>>>>, W>>,
    key: Bytes,
    value: Pinned<RefPtr<Pinned<Route>>>,
  ): void {
    let value2Lives = true;
    try {
      const hash = this.hashKey(key);
      const fromKeyHashedNocheck = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
      if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) {
        const e = fromKeyHashedNocheck.value;
        value2Lives = false;
        e.insertRefPtr(value).drop(OfHtmlBundleRoute);
      } else {
        const e = fromKeyHashedNocheck.value;
        const ownedKey2 = ownedKey(key);
        value2Lives = false;
        e.insertHashedNocheckRefPtr(hash, ownedKey2, value);
      }
      return;
    } finally {
      if (value2Lives) value.drop(OfHtmlBundleRoute);
    }
  }

  putTrue(this: Pinned<StringHashMap<true, Vec<true>, W>>, key: Bytes, value: true): void {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) fromKeyHashedNocheck.value.insertTrue(true);
    else fromKeyHashedNocheck.value.map.add(hash, ownedKey(key), true);
  }

  putUsize(this: Pinned<StringHashMap<usize, Vec<usize>, W>>, key: Bytes, value: usize): void {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) fromKeyHashedNocheck.value.insert(value);
    else fromKeyHashedNocheck.value.map.add(hash, ownedKey(key), value);
  }

  putMapEntry(
    this: Pinned<StringHashMap<Pinned<WorkspacePackageJsoncacheMapEntry>, Records<WorkspacePackageJsoncacheMapEntry>, W>>,
    key: Bytes,
    value: Pinned<WorkspacePackageJsoncacheMapEntry>,
  ): void {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck: RawEntryMut<
      Pinned<WorkspacePackageJsoncacheMapEntry>,
      Records<WorkspacePackageJsoncacheMapEntry>,
      W
    > = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) pinned(fromKeyHashedNocheck.value.insertMapEntry(value));
    else fromKeyHashedNocheck.value.map.add(hash, ownedKey(key), value);
  }

  /** Like hashbrown's, but inserting copies `key`, which need not be `'static`. */
  entryRef(this: Pinned<StringHashMap<ParseTask, Vec<ParseTask>, W>>, key: Bytes): EntryRef {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) {
      return { kind: EntryRefKind.Occupied, value: fromKeyHashedNocheck.value.intoMut() };
    }
    const entry = fromKeyHashedNocheck.value;
    return { kind: EntryRefKind.Vacant, value: new VacantEntryRef(entry, hash, key) };
  }

  /**
   * Insert `value` under `key` **without copying the key bytes**. This is
   * the zero-copy path: `key` is stored as `StringHashMapKey::Static`, so the caller
   * must guarantee the bytes genuinely live for `'static` — in practice
   * that means slices into a process-lifetime arena (`FilenameStore`,
   * `EntryStore`, AST heap) where the `'static` was minted via an explicit
   * `unsafe` lifetime widen at the call site.
   */
  putStaticKey<X>(this: Pinned<StringHashMap<V, U, W>>, key: Bytes, value: V): void {
    this.inner.insert_2<Bytes, W>(key, value);
  }

  /**
   * The hash this map's `BuildHasher` assigns `key` — exactly what
   * `get`/`insert`/&c. compute internally for a `[u8]` lookup. Exposed
   * so a caller that already has the key bytes in hand (and will probe *and*
   * then insert the same key) can hash once and feed the result to
   * `getHashed` / `putStaticKeyHashed` instead of re-deriving it on
   * each call. The resolver's `DirEntry.addEntry` does precisely this: one
   * case-insensitive probe against the previous-generation directory map,
   * one insert into the new one, same (lowercased) basename bytes.
   */
  hashKey(this: Pinned<StringHashMap<V, U, W>>, key: Bytes): u64 {
    "use inline";
    const state = OneShotHasher.default();
    state.write(key);
    return state.hash;
  }

  /**
   * `get` with a caller-supplied hash. `hash` MUST equal `this.hashKey(key)`
   * — the probe trusts it without recomputing (`hashbrown`'s `*_nocheck`).
   */
  getHashed(
    this: Pinned<StringHashMap<Pinned<ResolverFsEntry>, Vec<Pinned<ResolverFsEntry>>, typeof OfBytes3>>,
    hash: u64,
    key: Bytes,
  ): Pinned<ResolverFsEntry> | null {
    "use inline";
    const fromKeyHashedNocheck = this.inner.rawEntry().fromKeyHashedNocheck(hash, key);
    return fromKeyHashedNocheck !== null ? fromKeyHashedNocheck[1] : null;
  }

  /**
   * `putStaticKey` with a caller-supplied hash. `hash` MUST equal
   * `this.hashKey(key)` (see `hashKey`); the insert trusts it without
   * recomputing. Same zero-copy / `'static`-key contract as [`putStaticKey`]:
   * overwrites the value if the key is already present.
   */
  putStaticKeyHashed(this: Pinned<StringHashMap<V, U, W>>, hash: u64, key: Bytes, value: V): void {
    const fromKeyHashedNocheck = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) fromKeyHashedNocheck.value.insert(value);
    else fromKeyHashedNocheck.value.map.add(hash, key, value);
  }

  /**
   * PERF: std::HashMap cannot skip the grow check, so this is
   * just `put` without the `Result`.
   */
  putAssumeCapacity<X>(this: Pinned<StringHashMap<V, U, W>>, key: Bytes, value: V): void {
    this.put<W>(key, value);
  }

  /**
   * PERF: std::HashMap cannot skip the grow check, so this is
   * just `put` without the `Result`.
   */
  putAssumeCapacityVec<V extends { moved(): V }>(this: Pinned<StringHashMap<V, Vec<V>, W>>, key: Bytes, value: V): void {
    this.putVec(key, value);
  }

  /**
   * PERF: std::HashMap cannot skip the grow check, so this is
   * just `put` without the `Result`.
   */
  putAssumeCapacityTrue(this: Pinned<StringHashMap<true, Vec<true>, W>>, key: Bytes, value: true): void {
    this.putTrue(key, true);
  }

  /**
   * Single hash + single probe via `rawEntryMut`; the key `Box` is only
   * allocated on miss. Callers whose key bytes already outlive the map
   * should prefer `get_or_put_borrowed` which also skips the miss-path
   * box.
   */
  getOrPutVec<V, X extends V>(
    this: Pinned<StringHashMap<V, Vec<V>, W>>,
    key: Bytes,
    defaultV: () => X,
  ): CollectionsGetOrPutResult<V, Aim<V>> {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) {
      const o = fromKeyHashedNocheck.value;
      const at = o.at;
      return new CollectionsGetOrPutResult<V, Aim<V>>(true, new ToItem<V>(o.map.values, at));
    }
    const v = fromKeyHashedNocheck.value;
    const value: V = defaultV();
    const at = v.map.add(hash, ownedKey(key), value);
    return new CollectionsGetOrPutResult<V, Aim<V>>(false, new ToItem<V>(v.map.values, at));
  }

  /**
   * Single hash + single probe via `rawEntryMut`; the key `Box` is only
   * allocated on miss. Callers whose key bytes already outlive the map
   * should prefer `get_or_put_borrowed` which also skips the miss-path
   * box.
   */
  getOrPut_4(
    this: Pinned<StringHashMap<Pinned<Table<ParseTask, typeof OfBytes2>>, Vec<Pinned<Table<ParseTask, typeof OfBytes2>>>, typeof OfBytes2>>,
    key: Bytes,
  ): CollectionsGetOrPutResult<Pinned<Table<ParseTask, typeof OfBytes2>>, Pinned<Table<ParseTask, typeof OfBytes2>>> {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck: RawEntryMut<
      Pinned<Table<ParseTask, typeof OfBytes2>>,
      Vec<Pinned<Table<ParseTask, typeof OfBytes2>>>,
      typeof OfBytes2
    > = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) {
      const o = fromKeyHashedNocheck.value;
      return new CollectionsGetOrPutResult<Pinned<Table<ParseTask, typeof OfBytes2>>, Pinned<Table<ParseTask, typeof OfBytes2>>>(
        true,
        o.intoMut(),
      );
    }
    const v = fromKeyHashedNocheck.value;
    return new CollectionsGetOrPutResult<Pinned<Table<ParseTask, typeof OfBytes2>>, Pinned<Table<ParseTask, typeof OfBytes2>>>(
      false,
      v.insertHashedNocheckTable(hash, ownedKey(key), Table.default(OfBytes2))[1],
    );
  }

  /**
   * Single hash + single probe via `rawEntryMut`; the key `Box` is only
   * allocated on miss. Callers whose key bytes already outlive the map
   * should prefer `get_or_put_borrowed` which also skips the miss-path
   * box.
   */
  getOrPut<X>(this: Pinned<StringHashMap<V, U, W>>, key: Bytes, defaultV: () => V): CollectionsGetOrPutResult<V, V> {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) {
      return new CollectionsGetOrPutResult<V, V>(true, fromKeyHashedNocheck.value.intoMut());
    }
    const v = fromKeyHashedNocheck.value;
    const value = defaultV();
    const at = v.map.add(hash, ownedKey(key), value);
    return new CollectionsGetOrPutResult<V, V>(false, v.map.values.room[at]);
  }

  /**
   * Single hash + single probe via `rawEntryMut`; the key `Box` is only
   * allocated on miss. Callers whose key bytes already outlive the map
   * should prefer `get_or_put_borrowed` which also skips the miss-path
   * box.
   */
  getOrPutTrue(this: Pinned<StringHashMap<true, Vec<true>, W>>, key: Bytes): CollectionsGetOrPutResult<true, true> {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) {
      fromKeyHashedNocheck.value.intoMut_2();
      return new CollectionsGetOrPutResult<true, true>(true, true);
    }
    const v = fromKeyHashedNocheck.value;
    const ownedKey2 = ownedKey(key);
    const at = v.map.add(hash, ownedKey2, true);
    return new CollectionsGetOrPutResult<true, true>(false, v.map.values.room[at]);
  }

  /**
   * Single hash + single probe via `rawEntryMut`; the key `Box` is only
   * allocated on miss. Callers whose key bytes already outlive the map
   * should prefer `get_or_put_borrowed` which also skips the miss-path
   * box.
   */
  getOrPutUsize(this: Pinned<StringHashMap<usize, Vec<usize>, W>>, key: Bytes): CollectionsGetOrPutResult<usize, Aim<usize>> {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) {
      const o = fromKeyHashedNocheck.value;
      const at = o.at;
      return new CollectionsGetOrPutResult<usize, Aim<usize>>(true, new ToItem<usize>(o.map.values, at));
    }
    const v = fromKeyHashedNocheck.value;
    const value: usize = atomicUsizeDefault();
    const at: usize = v.map.add(hash, ownedKey(key), value);
    return new CollectionsGetOrPutResult<usize, Aim<usize>>(false, new ToItem<usize>(v.map.values, at));
  }

  /**
   * Single hash + single probe via `rawEntryMut`; the key `Box` is only
   * allocated on miss. Callers whose key bytes already outlive the map
   * should prefer `get_or_put_borrowed` which also skips the miss-path
   * box.
   */
  getOrPut_3<TClass extends { rcDeref(this_: Pinned<X> | null): void }, X>(
    this: Pinned<StringHashMap<Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>, Vec<Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>>, W>>,
    key: Bytes,
    classOfT: TClass,
    default2: () => Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>,
  ): CollectionsGetOrPutResult<Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>, Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>> {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck: RawEntryMut<
      Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>,
      Vec<Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>>,
      W
    > = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) {
      const o = fromKeyHashedNocheck.value;
      return new CollectionsGetOrPutResult<Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>, Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>>(
        true,
        o.intoMut(),
      );
    }
    const v = fromKeyHashedNocheck.value;
    return new CollectionsGetOrPutResult<Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>, Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>>(
      false,
      v.insertHashedNocheck(hash, ownedKey(key), default2(), classOfT)[1],
    );
  }

  getOrPutValue(this: Pinned<StringHashMap<V, U, W>>, key: Bytes, value: V): V {
    const hash = this.hashKey(key);
    const fromKeyHashedNocheck = this.inner.rawEntryMut().fromKeyHashedNocheck(hash, key);
    if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) return fromKeyHashedNocheck.value.intoMut();
    const e = fromKeyHashedNocheck.value;
    const at = e.map.add(hash, ownedKey(key), value);
    return e.map.values.room[at];
  }
}

export function stringHashMapKeyHash(self: Bytes, state: Pinned<OneShotHasher>): void {
  "use inline";
  // Must match `<[u8] as Hash>` so `Borrow<[u8]>`-keyed lookups agree.
  state.write(self);
}

/**
 * Clone `key` into a `Box<[u8], A>` using `A.default()`. The previous
 * `Box.from(key)` spelling is `Global`-only; this is the allocator-generic
 * equivalent. For `AstAlloc` the buffer lands in the thread-local AST
 * `mi_heap` so the key is reclaimed by the same `mi_heap_destroy` that frees
 * the table and the AST node holding the map.
 */
function boxKey(key: Bytes): Bytes {
  "use inline";
  const v = pinned(new Buf(key.length));
  v.add(key);
  return v.bytes();
}

/**
 * `boxKey` wrapped in the `StringHashMap` key enum. Kept separate from
 * `boxKey` because `StringArrayHashMap` (which still stores plain
 * `Box<[u8], A>` keys) shares the bare helper.
 */
export function ownedKey(key: Bytes): Bytes {
  "use inline";
  return boxKey(key);
}

export const enum EntryRefKind {
  Occupied,
  Vacant,
}
export type EntryRef =
  | { readonly kind: EntryRefKind.Occupied; readonly value: ParseTask }
  | { readonly kind: EntryRefKind.Vacant; readonly value: VacantEntryRef };

class VacantEntryRef implements Value {
  constructor(
    readonly entry: RawVacantEntryMut<ParseTask, Vec<ParseTask>, typeof OfBytes2>,
    readonly hash: u64,
    readonly key: Bytes,
  ) {}

  insert(value: ParseTask): void {
    let value2Lives = true;
    try {
      const entry = this.entry;
      const hash = this.hash;
      const key = ownedKey(this.key);
      value2Lives = false;
      entry.insertHashedNocheckParseTask(hash, key, value);
      return;
    } finally {
      if (value2Lives) dropParseTask(value);
    }
  }
}

/**
 * `bun.StringHashMapContext.PrehashedCaseInsensitive` — owns a lowercased
 * copy of the input. Dropped via `Box`.
 */
export class PrehashedCaseInsensitive implements Value {
  constructor(readonly input: Bytes) {}

  static init(input: Bytes): PrehashedCaseInsensitive {
    "use inline";
    const buffer = pinned(Buf.filled(input.length, 0));
    const out = buffer.bytes();
    copyLowercase(input, out);
    return new PrehashedCaseInsensitive(out);
  }
}

/** `bun.StringSet` — insertion-ordered set of owned byte-string keys. */
export class StringSet implements Value {
  constructor(readonly map: Inline<Pinned<StringArrayHashMap<true>>>) {}

  moved(): StringSet {
    return new StringSet(this.map.moved());
  }

  become(this: Pinned<StringSet>, other: StringSet): void {
    this.map.become(other.map);
  }

  static default(): StringSet {
    return new StringSet(StringArrayHashMap.default2());
  }

  static new(): StringSet {
    return StringSet.default();
  }

  /** Alias for `new()` (the global allocator is implicit). */
  static init(): StringSet {
    return StringSet.default();
  }

  clone(this: Pinned<StringSet>): StringSet {
    return new StringSet(this.map.clone());
  }

  isEmpty(this: Pinned<StringSet>): boolean {
    return this.map.inner.count() === 0;
  }

  count(this: Pinned<StringSet>): usize {
    return this.map.inner.count();
  }

  keys(this: Pinned<StringSet>): Lasting<Bytes[]> {
    return this.map.inner.getKeys();
  }

  /**
   * Insert `key`, duping it on miss. Returns `Ok(())` whether or not the key
   * was already present.
   */
  insert(this: Pinned<StringSet>, key: Bytes): void {
    "use inline";
    // get_or_put already boxes `key` on miss.
    pinned(this.map.getOrPutTrue(key));
  }

  contains(this: Pinned<StringSet>, key: Bytes): boolean {
    return this.map.contains(key);
  }

  swapRemove(this: Pinned<StringSet>, key: Bytes): boolean {
    return this.map.swapRemoveTrue(key);
  }
}

/**
 * `bun.StringHashMapUnowned.Key` — a string identity reduced to `(hash, len)`
 * so the map never stores the string bytes. Collisions on both fields are
 * treated as equal (used for side-effects globs where a false positive is
 * acceptable).
 */
export class StringHashMapUnownedKey implements Value {
  constructor(
    readonly hash: u64,
    readonly len: usize,
  ) {}

  equals(stringHashMapUnownedKey: StringHashMapUnownedKey): boolean {
    return this.hash === stringHashMapUnownedKey.hash && this.len === stringHashMapUnownedKey.len;
  }

  eq(other: StringHashMapUnownedKey): boolean {
    return this.equals(other);
  }

  hashOneShotHasher(state: Pinned<OneShotHasher>): void {
    state.writeU64(this.hash);
    state.writeUsize(this.len);
  }

  static init(s: Bytes): StringHashMapUnownedKey {
    return new StringHashMapUnownedKey(hash(s), s.length);
  }
}

export function autoContextHash_U32(autoContext: AutoContext, key: u32): u32 {
  return autoContext.hash<u32>(key, u32Hash);
}

export function autoContextEql_U32(autoContext: AutoContext, a: u32, b: u32, bIndex: usize): boolean {
  return autoContext.eql<u32>(a, b, bIndex, atomEq);
}

export function autoContextHash_AstRef(autoContext: AutoContext, key: AstRef): u32 {
  return autoContext.hash(key, refHash);
}

export function autoContextEql_AstRef(autoContext: AutoContext, a: AstRef, b: AstRef, bIndex: usize): boolean {
  return autoContext.eql(a, b, bIndex, refEq);
}

export function autoContextHash_DiagnosticsSourceLocation(autoContext: AutoContext, key: SourceLocation): u32 {
  return autoContext.hash(key, throughhash2_void);
}

export function autoContextEql_DiagnosticsSourceLocation(
  autoContext: AutoContext,
  a: SourceLocation,
  b: SourceLocation,
  bIndex: usize,
): boolean {
  return autoContext.eql(a, b, bIndex, ownEq);
}

export function autoContextHash_Str(autoContext: AutoContext, key: string): u32 {
  return autoContext.hash(key, strHash);
}

export function autoContextEql_Str(autoContext: AutoContext, a: string, b: string, bIndex: usize): boolean {
  return autoContext.eql(a, b, bIndex, strEqPartialEq);
}

export function arrayHashMapStrNonLocalImportSpecifierAutoContextAstAllocDefault_Default(): Pinned<
  ArrayHashMap<string, NonLocalImportSpecifier>
> {
  return ArrayHashMap.default<string, NonLocalImportSpecifier>();
}

export function arrayHashMapStrTypeConfigAutoContextAstAllocDefault_Default(): Pinned<ArrayHashMap<string, TypeConfig>> {
  return ArrayHashMap.default<string, TypeConfig>();
}

export function autoContextHash_U64(autoContext: AutoContext, key: u64): u32 {
  return autoContext.hash(key, u64Hash);
}

export function autoContextEql_U64(autoContext: AutoContext, a: u64, b: u64, bIndex: usize): boolean {
  return autoContext.eql(a, b, bIndex, idEq);
}

export function autoContextHash_SourceMapStoreKey(autoContext: AutoContext, key: Key): u32 {
  return autoContext.hash(key, u64Hash);
}

export function autoContextEql_SourceMapStoreKey(autoContext: AutoContext, a: Key, b: Key, bIndex: usize): boolean {
  return autoContext.eql(a, b, bIndex, idEq);
}

export function autoContextHash_BaseIndex(autoContext: AutoContext, key: Index): u32 {
  return autoContext.hash<Index>(key, u32Hash);
}

export function autoContextEql_BaseIndex(autoContext: AutoContext, a: Index, b: Index, bIndex: usize): boolean {
  return autoContext.eql<Index>(a, b, bIndex, atomEq);
}

export function autoContextHash_OwnerPacked(autoContext: AutoContext, key: OwnerPacked): u32 {
  return autoContext.hash<OwnerPacked>(key, u32Hash);
}

export function autoContextEql_OwnerPacked(autoContext: AutoContext, a: OwnerPacked, b: OwnerPacked, bIndex: usize): boolean {
  return autoContext.eql<OwnerPacked>(a, b, bIndex, atomEq);
}

export function arrayHashMapU32UnitAutoContextDefault_Default(): Pinned<ArrayHashMap<u32, true>> {
  return ArrayHashMap.default<u32, true>();
}

export function stringHashMapPropertyUseAstAllocDefault_Default(): Pinned<StringHashMap<PropertyUse, Vec<PropertyUse>, typeof OfBytes3>> {
  return StringHashMap.default<PropertyUse>();
}

export function arrayHashMapAstRefOptionDiagnosticsSourceLocationAutoContextAstAllocDefault_Default(): Pinned<
  ArrayHashMap<AstRef, SourceLocation | null>
> {
  return ArrayHashMap.default<AstRef, SourceLocation | null>();
}

export function arrayHashMapStringUnitAutoContextAstAllocDefault_Default(): Pinned<ArrayHashMap<string, true>> {
  return ArrayHashMap.default<string, true>();
}

export function arrayHashMapStrIndexMapStrNonLocalImportSpecifierAutoContextAstAllocDefault_Default(): Pinned<
  ArrayHashMap<string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>>
> {
  return ArrayHashMap.default<string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>>();
}

export function arrayHashMapAstRefVariableBindingAutoContextAstAllocDefault_Default(): Pinned<ArrayHashMap<AstRef, VariableBinding>> {
  return ArrayHashMap.default<AstRef, VariableBinding>();
}

export function autoContextHash_U8s(autoContext: AutoContext, key: Bytes): u32 {
  return autoContext.hash(key, boxU8sHash);
}

export function autoContextEql_U8s(autoContext: AutoContext, a: Bytes, b: Bytes, bIndex: usize): boolean {
  return autoContext.eql(a, b, bIndex, boxU8sEqPartialEq);
}

export function autoContextHash_I32(autoContext: AutoContext, key: i32): u32 {
  return autoContext.hash<i32>(key, i32Hash);
}

export function autoContextEql_I32(autoContext: AutoContext, a: i32, b: i32, bIndex: usize): boolean {
  return autoContext.eql<i32>(a, b, bIndex, i32Eq);
}

export function arrayHashMapU8sUnitAutoContextAstAllocDefault_Default(): Pinned<ArrayHashMap<Bytes, true>> {
  return ArrayHashMap.default<Bytes, true>();
}

export function arrayHashMapSemverStringStringResolverHooksDependencyAutoContextDefault_Default(): Pinned<
  ArrayHashMap<SemverStringString, Pinned<Dependency>>
> {
  return ArrayHashMap.default<SemverStringString, Pinned<Dependency>>();
}

export function arrayHashMapDiagnosticsSourceLocationCompilerErrorDetailAutoContextAstAllocDefault_Default(): Pinned<
  ArrayHashMap<SourceLocation, CompilerErrorDetail>
> {
  return ArrayHashMap.default<SourceLocation, CompilerErrorDetail>();
}

export function stringArrayHashMapBoxU8sStringContextDefault_Default(): Pinned<StringArrayHashMap<Bytes>> {
  return StringArrayHashMap.default<Bytes>();
}

export function autoContextHash_PtrSSLConfig(autoContext: AutoContext, key: Pinned<SSLConfig> | null): u32 {
  return autoContext.hash(key, ptrSSLConfigHash);
}

export function autoContextEql_PtrSSLConfig(
  autoContext: AutoContext,
  a: Pinned<SSLConfig> | null,
  b: Pinned<SSLConfig> | null,
  bIndex: usize,
): boolean {
  "use inline";
  return autoContext.eql(a, b, bIndex, ptrSSLConfigEq);
}

export function stringHashMapUnitDefault_Default(): Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>> {
  return StringHashMap.default<true>();
}

export function arrayHashMapAstRefIdentifierIdAutoContextAstAllocDefault_Default(): Pinned<ArrayHashMap<AstRef, IdentifierId>> {
  return ArrayHashMap.default<AstRef, IdentifierId>();
}

export function stringArrayHashMapOptionBoxU8sStringContextDefault_Default(): Pinned<StringArrayHashMap<Bytes | null>> {
  return StringArrayHashMap.default<Bytes | null>();
}

export function arrayHashMapPropertyLiteralBoxDependencyNodeEntryAutoContextAstAllocDefault_Default(): Pinned<
  ArrayHashMap<PropertyLiteral, Pinned<DependencyNodeEntry>>
> {
  return ArrayHashMap.default<PropertyLiteral, Pinned<DependencyNodeEntry>>();
}

export function autoContextHash_PropertyLiteral(autoContext: AutoContext, key: PropertyLiteral): u32 {
  return autoContext.hash(key, propertyLiteralHash_1255);
}

export function autoContextEql_PropertyLiteral(autoContext: AutoContext, a: PropertyLiteral, b: PropertyLiteral, bIndex: usize): boolean {
  return autoContext.eql(a, b, bIndex, propertyLiteralEqPartialEq);
}

export function autoContextHash_Loc(autoContext: AutoContext, key: Loc): u32 {
  return autoContext.hash<Loc>(key, i32Hash);
}

export function autoContextEql_Loc(autoContext: AutoContext, a: Loc, b: Loc, bIndex: usize): boolean {
  return autoContext.eql<Loc>(a, b, bIndex, i32Eq);
}

export function arrayHashMapI32StrongStrongAutoContextDefault_Default(): Pinned<ArrayHashMap<i32, Pinned<Strong>>> {
  return ArrayHashMap.default<i32, Pinned<Strong>>();
}

export function stringArrayHashMapCustomLoaderStringContextDefault_Default(): Pinned<StringArrayHashMap<CustomLoader>> {
  return StringArrayHashMap.default<CustomLoader>();
}

export function stringHashMapAstRefAstAllocDefault_Default(): Pinned<StringHashMap<AstRef, Vec<AstRef>, typeof OfBytes3>> {
  return StringHashMap.default<AstRef>();
}
