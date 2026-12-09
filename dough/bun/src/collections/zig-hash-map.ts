"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { nextPowerOfTwo } from "../../rust/integers.ts";
import { type Aim, ToPlace } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { int, subarray, u64 } from "dough";
import { AttList, OfHtmlBundleRoute, ptrHTMLBundleEq, ptrHTMLBundleHash, ptrHmrSocketEq, ptrHmrSocketHash } from "../ahead.ts";
import { type AstRef, refEq, refHash } from "../ast/index.ts";
import type { ExternalShared } from "../bun-core/external-shared.ts";
import type { ImportMemberResolution } from "../bundler/linker-context.ts";
import { KV, type StringHashMapUnownedKey } from "./array-hash-map.ts";
import { type IdentityContext, OfIdentityContextU32, OfIdentityContextU64 } from "./identity-context.ts";
import { GetOrPutResult } from "./index.ts";
import {
  astRefAndU32EqPartialEq2,
  astRefAndU32Hash,
  atomEq,
  atomicU32Default,
  atomicUsizeDefault,
  boxU8sEqPartialEq,
  boxU8sHash_2,
  i32Eq,
  i32Hash,
  idEq,
  newIdNodeNodeAndU64EqPartialEq2,
  newIdNodeAndU64Hash,
  stringIDAndU8AndModulePhaseEqPartialEq2,
  stringIDAndU8AndModulePhaseHash,
  u16sEqPartialEq,
  u16sHash,
  u32AndStoreStrEqPartialEq2,
  u32AndStoreStrHash,
  u32AndU32EqPartialEq2,
  u32AndU32Hash,
  u32AndU64EqPartialEq2,
  u32AndU64Hash,
  u32AndU8EqPartialEq2,
  u32AndU8Hash,
  u32Hash,
  u64AndU64AndBehaviorBehaviorEqPartialEq2,
  u64AndBehaviorHash,
  u64Hash,
  usizeEqPartialEq,
  usizeHash,
  vecU8EqPartialEq,
  vecU8Hash_2,
} from "../common/answers.ts";
import { dropZigHashMapHashMapPtrHTMLBundleRefPtrHtmlBundleRout2m3fx9 } from "../common/members.ts";
import { ownEq, ownEq2, ownHashOneShotHasher, throughhash2_void } from "../common/traits.ts";
import type { Behavior } from "../install-types/resolver-hooks.ts";
import type { TaskCallbackContext } from "../install/index.ts";
import type { DedupeInfo, EarlyDedupeKey } from "../install/isolated-install.ts";
import type { Id } from "../install/package-manager-task.ts";
import type { Key as FolderResolverKey } from "../install/resolvers/folder-resolver.ts";
import type { PrivateLoweredInfo } from "../js-parser/lower/lower-decorators.ts";
import type { ModulePhase, StringID } from "../js-printer/index.ts";
import type { SavedSourceMapValue } from "../jsc/saved-source-map.ts";
import type { WTFStringImplStruct } from "../model/alloc.ts";
import type { JSValue } from "../model/jsc/js-value.ts";
import type { RefPtr } from "../ptr/index.ts";
import type { HmrSocket } from "../runtime/bake/dev-server/hmr-socket.ts";
import type { Key as DevServerSourceMapStoreKey } from "../runtime/bake/dev-server/source-map-store.ts";
import type { HTMLBundle, Route } from "../runtime/server/htmlbundle.ts";
import { type OneShotHasher, autoHash, autoHash2 } from "../wyhash/index.ts";

const SLOT_FREE: u8 = 0;

const SLOT_TOMBSTONE: u8 = 1;

function metaIsUsed(m: u8): boolean {
  return (m & 128) !== 0;
}

function metaIsFree(m: u8): boolean {
  return m === SLOT_FREE;
}

function metaIsTombstone(m: u8): boolean {
  return m === SLOT_TOMBSTONE;
}

function metaFingerprint(m: u8): u8 {
  return m & 127;
}

/** Top 7 bits of the 64-bit hash. */
function takeFingerprint(hash: u64): u8 {
  return int(hash >> 57n);
}

function metaFill(fp: u8): u8 {
  return 128 | (fp & 127);
}

const MINIMAL_CAPACITY: u32 = 8;

/**
 * Maximum load percentage before growth. All instantiations use 80, so this
 * is a const rather than a generic parameter.
 */
const MAX_LOAD_PERCENTAGE: u64 = 80n;

function capacityForSize(size: u32): u32 {
  "use inline";
  const newCap = int(((u64(size) * 100n) / MAX_LOAD_PERCENTAGE + 1n) & 0xffffffffn);
  return nextPowerOfTwo(newCap);
}

/** `std.AutoHashMap` context — wyhash over the key's `Hash` representation. */
export class AutoHashContext implements Value {
  static ctxHash<K_>(key: K_, hash: (astRef: K_, state: Pinned<OneShotHasher>) => void): u64 {
    "use inline";
    // wyhash routed through `core::hash::Hash`; exact bucket order for
    // this context isn't relied on by any test today.
    return autoHash<K_>(key, hash);
  }

  static ctxHash_2<K_>(key: K_, hash: (self: K_, other: Pinned<OneShotHasher>) => void): u64 {
    "use inline";
    // wyhash routed through `core::hash::Hash`; exact bucket order for
    // this context isn't relied on by any test today.
    return autoHash2<K_>(key, hash);
  }

  static ctxEql<K_>(a: K_, b: K_, eq: (astRef: K_, other: K_) => boolean): boolean {
    return eq(a, b);
  }
}

export class HashMap<K_, V, C, OfC> implements Value {
  constructor(
    readonly metadata: Inline<Pinned<Buf>>,
    readonly slots: Inline<Pinned<Vec<[K_, V] | null>>>,
    public size: u32,
    /** Slots writable before a grow (counts free *and* tombstone consumption). */
    public available: u32,
    readonly ofC: OfC,
  ) {}

  become(this: Pinned<HashMap<K_, V, C, OfC>>, other: HashMap<K_, V, C, OfC>): void {
    this.metadata.become(other.metadata);
    this.slots.become(other.slots);
    this.size = other.size;
    this.available = other.available;
  }

  moved(): HashMap<K_, V, C, OfC> {
    return new HashMap<K_, V, C, OfC>(this.metadata.moved(), this.slots.moved(), this.size, this.available, this.ofC);
  }

  static default<K_, V, C, OfC>(ofC: OfC): Pinned<HashMap<K_, V, C, OfC>> {
    return HashMap.default2(ofC);
  }

  static default2<K_, V, C, OfC>(ofC: OfC): HashMap<K_, V, C, OfC> {
    "use inline";
    return new HashMap<K_, V, C, OfC>(
      /* metadata */ new Buf(),
      /* slots */ new Vec<[K_, V] | null>(),
      /* size */ 0,
      /* available */ 0,
      ofC,
    );
  }

  static new<K_, V, OfC>(ofC: OfC): HashMap<K_, V, AutoHashContext, OfC> {
    return HashMap.default2(ofC);
  }

  isEmpty(this: Pinned<HashMap<K_, V, C, OfC>>): boolean {
    return this.size === 0;
  }

  capacity(this: Pinned<HashMap<K_, V, C, OfC>>): usize {
    return this.metadata.length;
  }

  /** Clear all entries, retaining capacity. */
  clear(this: Pinned<HashMap<K_, V, C, OfC>>): void {
    if (this.metadata.length === 0) return;
    for (let i = 0; i < this.metadata.length; i++) this.metadata.room[i] = SLOT_FREE;
    const all = this.slots.all();
    for (let i = 0; i < all.length; i++) all[i] = null;
    this.size = 0;
    this.available = int(((u64(this.metadata.length) * MAX_LOAD_PERCENTAGE) / 100n) & 0xffffffffn);
  }

  iter(this: Pinned<HashMap<K_, V, C, OfC>>): Iter<K_, V> {
    "use inline";
    return new Iter<K_, V>(this.metadata.bytes(), this.slots.all(), /* idx */ 0, /* remaining */ this.size);
  }

  iterMut(this: Pinned<HashMap<K_, V, C, OfC>>): IterMut<K_, V> {
    "use inline";
    const all = this.slots.all();
    return new IterMut<K_, V>(this.metadata.bytes(), /* slots */ all, /* idx */ 0, /* remaining */ this.size);
  }

  keys(this: Pinned<HashMap<K_, V, C, OfC>>): Keys<K_, V> {
    return new Keys<K_, V>(this.iter());
  }

  values(this: Pinned<HashMap<K_, V, C, OfC>>): Values<K_, V> {
    return new Values<K_, V>(this.iter());
  }

  valuesMut(this: Pinned<HashMap<K_, V, C, OfC>>): ValuesMut<K_, V> {
    return new ValuesMut<K_, V>(this.iterMut());
  }

  static withCapacity<K_, C, OfC extends { ctxHash(key: K_): u64 }>(capacity: usize, ofC: OfC): HashMap<K_, u32, C, OfC> {
    const m = pinned(HashMap.default2<K_, u32, C, OfC>(ofC));
    if (capacity > 0) m.ensureTotalCapacityU32(capacity);
    return m.moved();
  }

  static withCapacity_2<K_, V, OfC extends { ctxHash(key: K_): u64 }>(capacity: usize, ofC: OfC): HashMap<K_, V, AutoHashContext, OfC> {
    const m = pinned(HashMap.default2<K_, V, AutoHashContext, OfC>(ofC));
    if (capacity > 0) m.ensureTotalCapacity(capacity);
    return m.moved();
  }

  /**
   * Grow so `newSize` elements fit without further allocation. `Result`
   * kept for call-site `?` symmetry.
   */
  ensureTotalCapacity<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, newSize: usize): void {
    "use inline";
    const newSize2 = newSize >>> 0;
    if (newSize2 > this.size) this.growIfNeeded((newSize2 - this.size) >>> 0);
  }

  /**
   * Grow so `newSize` elements fit without further allocation. `Result`
   * kept for call-site `?` symmetry.
   */
  ensureTotalCapacityTrue<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, true, C, OfC>>, newSize: usize): void {
    "use inline";
    const newSize2 = newSize >>> 0;
    if (newSize2 > this.size) this.growIfNeededTrue((newSize2 - this.size) >>> 0);
  }

  /**
   * Grow so `newSize` elements fit without further allocation. `Result`
   * kept for call-site `?` symmetry.
   */
  ensureTotalCapacityRef(this: Pinned<HashMap<AstRef, V, C, typeof OfAutoHashContext3>>, newSize: usize): void {
    "use inline";
    const newSize2 = newSize >>> 0;
    if (newSize2 > this.size) this.growIfNeeded_4((newSize2 - this.size) >>> 0);
  }

  /**
   * Grow so `newSize` elements fit without further allocation. `Result`
   * kept for call-site `?` symmetry.
   */
  ensureTotalCapacityU32<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, newSize: usize): void {
    "use inline";
    const newSize2: u32 = newSize >>> 0;
    if (newSize2 > this.size) this.growIfNeeded_2((newSize2 - this.size) >>> 0);
  }

  ensureUnusedCapacity<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, additional: usize): void {
    this.ensureTotalCapacity(this.size + additional);
  }

  ensureUnusedCapacityTrue<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, true, C, OfC>>, additional: usize): void {
    this.ensureTotalCapacityTrue(this.size + additional);
  }

  /**
   * std `reserve` — alias of `ensureUnusedCapacity` for callers ported
   * from the old `std::collections::HashMap` Deref.
   */
  reserve<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, additional: usize): void {
    this.ensureUnusedCapacity(additional);
  }

  /**
   * std `reserve` — alias of `ensureUnusedCapacity` for callers ported
   * from the old `std::collections::HashMap` Deref.
   */
  reserveTrue<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, true, C, OfC>>, additional: usize): void {
    this.ensureUnusedCapacityTrue(additional);
  }

  load(this: Pinned<HashMap<K_, V, C, OfC>>): u32 {
    "use inline";
    const maxLoad = int(((u64(this.metadata.length) * MAX_LOAD_PERCENTAGE) / 100n) & 0xffffffffn);
    return (maxLoad - this.available) >>> 0;
  }

  load_2(this: Pinned<HashMap<K_, V, C, OfC>>): u32 {
    "use inline";
    const maxLoad = int(((u64(this.metadata.length) * MAX_LOAD_PERCENTAGE) / 100n) & 0xffffffffn);
    return (maxLoad - this.available) >>> 0;
  }

  growIfNeededTrue<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, true, C, OfC>>, newCount: u32): void {
    if (newCount > this.available) this.growTrue(capacityForSize((this.load() + newCount) >>> 0));
  }

  growIfNeeded<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, newCount: u32): void {
    if (newCount > this.available) this.grow(capacityForSize((this.load() + newCount) >>> 0));
  }

  growIfNeeded_2<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, newCount: u32): void {
    if (newCount > this.available) this.grow_2(capacityForSize((this.load_2() + newCount) >>> 0));
  }

  growIfNeeded_4<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, newCount: u32): void {
    if (newCount > this.available) this.grow_4(capacityForSize((this.load() + newCount) >>> 0));
  }

  growIfNeeded_5<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, newCount: u32): void {
    if (newCount > this.available) this.grow_5(capacityForSize((this.load() + newCount) >>> 0));
  }

  growIfNeededMaybeHTMLBundle(
    this: Pinned<HashMap<HTMLBundle | null, Pinned<RefPtr<Pinned<Route>>>, C, typeof OfAutoHashContext10>>,
    newCount: u32,
  ): void {
    if (newCount > this.available) this.growMaybeHTMLBundle(capacityForSize((this.load() + newCount) >>> 0));
  }

  growIfNeededU32(this: Pinned<HashMap<u32, Pinned<PrivateLoweredInfo>, C, OfC>>, newCount: u32): void {
    if (newCount > this.available) this.growU32(capacityForSize((this.load_2() + newCount) >>> 0));
  }

  growIfNeeded_8(this: Pinned<HashMap<u32, true, C, typeof OfAutoHashContext21>>, newCount: u32): void {
    if (newCount > this.available) this.grow_8(capacityForSize((this.load_2() + newCount) >>> 0));
  }

  growIfNeededUsize(this: Pinned<HashMap<usize, true, C, typeof OfAutoHashContext26>>, newCount: u32): void {
    if (newCount > this.available) this.growUsize(capacityForSize((this.load() + newCount) >>> 0));
  }

  growIfNeededBuf(this: Pinned<HashMap<Pinned<Buf>, u32, C, typeof OfAutoHashContext27>>, newCount: u32): void {
    if (newCount > this.available) this.growBuf(capacityForSize((this.load_2() + newCount) >>> 0));
  }

  growTrue<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, true, C, OfC>>, newCapacity: u32): void {
    "use cold";
    const newCap = Math.max(newCapacity, MINIMAL_CAPACITY);
    // LSAN: this Vec is owned by the map and freed by HashMap's auto-Drop.
    // A leak reported here means the *container* HashMap leaked, not grow().
    const metadata = pinned(Buf.filled(newCap, SLOT_FREE));
    const slots = pinned(roomy<[K_, true] | null>(newCap));
    const map = pinned(new HashMap<K_, true, C, OfC>(metadata.moved(), slots.moved(), /* size */ 0, /* available */ 0, this.ofC));
    for (let i = 0; i < newCap; i++) map.slots.push(null);
    map.available = int((u64(newCap) * MAX_LOAD_PERCENTAGE) / 100n);
    if (this.size !== 0) {
      const oldCap = this.metadata.length;
      for (let i = 0; i < oldCap; i++) {
        if (!metaIsUsed(this.metadata.room[i])) continue;
        const old = this.slots.room[i];
        this.slots.room[i] = null;
        if (old !== null) {
          const k = old[0];
          map.putAssumeCapacityNoClobber(k, true);
        }
        if (map.size === this.size) break;
      }
    }
    this.become(map);
  }

  grow<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, newCapacity: u32): void {
    "use cold";
    const newCap = Math.max(newCapacity, MINIMAL_CAPACITY);
    // LSAN: this Vec is owned by the map and freed by HashMap's auto-Drop.
    // A leak reported here means the *container* HashMap leaked, not grow().
    const metadata = pinned(Buf.filled(newCap, SLOT_FREE));
    const slots = pinned(roomy<[K_, V] | null>(newCap));
    const map = pinned(new HashMap<K_, V, C, OfC>(metadata.moved(), slots.moved(), /* size */ 0, /* available */ 0, this.ofC));
    for (let i = 0; i < newCap; i++) map.slots.push(null);
    map.available = int((u64(newCap) * MAX_LOAD_PERCENTAGE) / 100n);
    if (this.size !== 0) {
      const oldCap = this.metadata.length;
      for (let i = 0; i < oldCap; i++) {
        if (!metaIsUsed(this.metadata.room[i])) continue;
        const old = this.slots.room[i];
        this.slots.room[i] = null;
        if (old !== null) {
          const [k, v] = old;
          map.putAssumeCapacityNoClobber(k, v);
        }
        if (map.size === this.size) break;
      }
    }
    this.become(map);
  }

  grow_2<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, newCapacity: u32): void {
    "use cold";
    const newCap: u32 = Math.max(newCapacity, MINIMAL_CAPACITY);
    // LSAN: this Vec is owned by the map and freed by HashMap's auto-Drop.
    // A leak reported here means the *container* HashMap leaked, not grow().
    const metadata = pinned(Buf.filled(newCap, SLOT_FREE));
    const slots = pinned(roomy<[K_, V] | null>(newCap));
    const map = pinned(new HashMap<K_, V, C, OfC>(metadata.moved(), slots.moved(), /* size */ 0, /* available */ 0, this.ofC));
    for (let i = 0; i < newCap; i++) map.slots.push(null);
    map.available = int((u64(newCap) * MAX_LOAD_PERCENTAGE) / 100n);
    if (this.size !== 0) {
      const oldCap = this.metadata.length;
      for (let i = 0; i < oldCap; i++) {
        if (!metaIsUsed(this.metadata.room[i])) continue;
        const old = this.slots.room[i];
        this.slots.room[i] = null;
        if (old !== null) {
          const [k, v] = old;
          map.putAssumeCapacityNoClobber(k, v);
        }
        if (map.size === this.size) break;
      }
    }
    this.become(map);
  }

  grow_4<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, newCapacity: u32): void {
    "use cold";
    const newCap = Math.max(newCapacity, MINIMAL_CAPACITY);
    // LSAN: this Vec is owned by the map and freed by HashMap's auto-Drop.
    // A leak reported here means the *container* HashMap leaked, not grow().
    const metadata = pinned(Buf.filled(newCap, SLOT_FREE));
    const slots = pinned(roomy<[K_, V] | null>(newCap));
    const map = pinned(new HashMap<K_, V, C, OfC>(metadata.moved(), slots.moved(), /* size */ 0, /* available */ 0, this.ofC));
    for (let i = 0; i < newCap; i++) map.slots.push(null);
    map.available = int((u64(newCap) * MAX_LOAD_PERCENTAGE) / 100n);
    if (this.size !== 0) {
      const oldCap = this.metadata.length;
      for (let i = 0; i < oldCap; i++) {
        if (!metaIsUsed(this.metadata.room[i])) continue;
        const old = this.slots.room[i];
        this.slots.room[i] = null;
        if (old !== null) {
          const [k, v] = old;
          map.putAssumeCapacityNoClobber_2<K_, OfC>(k, v);
        }
        if (map.size === this.size) break;
      }
    }
    this.become(map);
  }

  grow_5<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, newCapacity: u32): void {
    "use cold";
    const newCap = Math.max(newCapacity, MINIMAL_CAPACITY);
    // LSAN: this Vec is owned by the map and freed by HashMap's auto-Drop.
    // A leak reported here means the *container* HashMap leaked, not grow().
    const metadata: Pinned<Buf> = Buf.filled(newCap, SLOT_FREE);
    const slots = pinned(roomy<[K_, V] | null>(newCap));
    const map = pinned(new HashMap<K_, V, C, OfC>(metadata.moved(), slots.moved(), /* size */ 0, /* available */ 0, this.ofC));
    for (let i = 0; i < newCap; i++) map.slots.push(null);
    map.available = int((u64(newCap) * MAX_LOAD_PERCENTAGE) / 100n);
    if (this.size !== 0) {
      const oldCap = this.metadata.length;
      for (let i = 0; i < oldCap; i++) {
        if (!metaIsUsed(this.metadata.room[i])) continue;
        const old = this.slots.room[i];
        this.slots.room[i] = null;
        if (old !== null) {
          const [k, v] = old;
          map.putAssumeCapacityNoClobber(k, v);
        }
        if (map.size === this.size) break;
      }
    }
    this.become(map);
  }

  growMaybeHTMLBundle(
    this: Pinned<HashMap<HTMLBundle | null, Pinned<RefPtr<Pinned<Route>>>, C, typeof OfAutoHashContext10>>,
    newCapacity: u32,
  ): void {
    "use cold";
    const newCap = Math.max(newCapacity, MINIMAL_CAPACITY);
    // LSAN: this Vec is owned by the map and freed by HashMap's auto-Drop.
    // A leak reported here means the *container* HashMap leaked, not grow().
    const metadata = pinned(Buf.filled(newCap, SLOT_FREE));
    const slots = pinned(roomy<[HTMLBundle | null, Pinned<RefPtr<Pinned<Route>>>] | null>(newCap));
    const map = pinned(
      new HashMap<HTMLBundle | null, Pinned<RefPtr<Pinned<Route>>>, C, typeof OfAutoHashContext10>(
        metadata.moved(),
        slots.moved(),
        /* size */ 0,
        /* available */ 0,
        this.ofC,
      ),
    );
    let mapLives = true;
    try {
      for (let i = 0; i < newCap; i++) map.slots.push(null);
      map.available = int((u64(newCap) * MAX_LOAD_PERCENTAGE) / 100n);
      if (this.size !== 0) {
        const oldCap = this.metadata.length;
        for (let i = 0; i < oldCap; i++) {
          if (!metaIsUsed(this.metadata.room[i])) continue;
          const old = this.slots.room[i];
          this.slots.room[i] = null;
          if (old !== null) {
            const [k, v] = old;
            map.putAssumeCapacityNoClobberRefPtr(k, v);
          }
          if (map.size === this.size) break;
        }
      }
      mapLives = false;
      dropZigHashMapHashMapPtrHTMLBundleRefPtrHtmlBundleRout2m3fx9(this);
      this.become(map);
      return;
    } finally {
      if (mapLives) dropZigHashMapHashMapPtrHTMLBundleRefPtrHtmlBundleRout2m3fx9(map);
    }
  }

  growU32(this: Pinned<HashMap<u32, Pinned<PrivateLoweredInfo>, C, OfC>>, newCapacity: u32): void {
    "use cold";
    const newCap: u32 = Math.max(newCapacity, MINIMAL_CAPACITY);
    // LSAN: this Vec is owned by the map and freed by HashMap's auto-Drop.
    // A leak reported here means the *container* HashMap leaked, not grow().
    const metadata = pinned(Buf.filled(newCap, SLOT_FREE));
    const slots = pinned(roomy<[u32, Pinned<PrivateLoweredInfo>] | null>(newCap));
    const map = pinned(
      new HashMap<u32, Pinned<PrivateLoweredInfo>, C, OfC>(metadata.moved(), slots.moved(), /* size */ 0, /* available */ 0, this.ofC),
    );
    for (let i = 0; i < newCap; i++) map.slots.push(null);
    map.available = int((u64(newCap) * MAX_LOAD_PERCENTAGE) / 100n);
    if (this.size !== 0) {
      const oldCap = this.metadata.length;
      for (let i = 0; i < oldCap; i++) {
        if (!metaIsUsed(this.metadata.room[i])) continue;
        const slot = this.slots.room[i];
        const old: [u32, Pinned<PrivateLoweredInfo>] | null = slot === null ? null : [slot[0], slot[1].copy()];
        this.slots.room[i] = null;
        if (old !== null) {
          const k = old[0];
          const v = old[1].copy();
          map.putAssumeCapacityNoClobberU32(k, v);
        }
        if (map.size === this.size) break;
      }
    }
    this.become(map);
  }

  grow_8(this: Pinned<HashMap<u32, true, C, typeof OfAutoHashContext21>>, newCapacity: u32): void {
    "use cold";
    const newCap: u32 = Math.max(newCapacity, MINIMAL_CAPACITY);
    // LSAN: this Vec is owned by the map and freed by HashMap's auto-Drop.
    // A leak reported here means the *container* HashMap leaked, not grow().
    const metadata = pinned(Buf.filled(newCap, SLOT_FREE));
    const slots = pinned(roomy<[u32, true] | null>(newCap));
    const map = pinned(
      new HashMap<u32, true, C, typeof OfAutoHashContext21>(metadata.moved(), slots.moved(), /* size */ 0, /* available */ 0, this.ofC),
    );
    for (let i = 0; i < newCap; i++) map.slots.push(null);
    map.available = int((u64(newCap) * MAX_LOAD_PERCENTAGE) / 100n);
    if (this.size !== 0) {
      const oldCap = this.metadata.length;
      for (let i = 0; i < oldCap; i++) {
        if (!metaIsUsed(this.metadata.room[i])) continue;
        const old = this.slots.room[i];
        this.slots.room[i] = null;
        if (old !== null) {
          const k = old[0];
          map.putAssumeCapacityNoClobber(k, true);
        }
        if (map.size === this.size) break;
      }
    }
    this.become(map);
  }

  growUsize(this: Pinned<HashMap<usize, true, C, typeof OfAutoHashContext26>>, newCapacity: u32): void {
    "use cold";
    const newCap = Math.max(newCapacity, MINIMAL_CAPACITY);
    // LSAN: this Vec is owned by the map and freed by HashMap's auto-Drop.
    // A leak reported here means the *container* HashMap leaked, not grow().
    const metadata = pinned(Buf.filled(newCap, SLOT_FREE));
    const slots = pinned(roomy<[usize, true] | null>(newCap));
    const map = pinned(
      new HashMap<usize, true, C, typeof OfAutoHashContext26>(metadata.moved(), slots.moved(), /* size */ 0, /* available */ 0, this.ofC),
    );
    for (let i = 0; i < newCap; i++) map.slots.push(null);
    map.available = int((u64(newCap) * MAX_LOAD_PERCENTAGE) / 100n);
    if (this.size !== 0) {
      const oldCap = this.metadata.length;
      for (let i = 0; i < oldCap; i++) {
        if (!metaIsUsed(this.metadata.room[i])) continue;
        const old = this.slots.room[i];
        this.slots.room[i] = null;
        if (old !== null) {
          const k = old[0];
          map.putAssumeCapacityNoClobber_2<usize, typeof OfAutoHashContext26>(k, true);
        }
        if (map.size === this.size) break;
      }
    }
    this.become(map);
  }

  growBuf(this: Pinned<HashMap<Pinned<Buf>, u32, C, typeof OfAutoHashContext27>>, newCapacity: u32): void {
    "use cold";
    const newCap: u32 = Math.max(newCapacity, MINIMAL_CAPACITY);
    // LSAN: this Vec is owned by the map and freed by HashMap's auto-Drop.
    // A leak reported here means the *container* HashMap leaked, not grow().
    const metadata: Pinned<Buf> = Buf.filled(newCap, SLOT_FREE);
    const slots = pinned(roomy<[Pinned<Buf>, u32] | null>(newCap));
    const map = pinned(
      new HashMap<Pinned<Buf>, u32, C, typeof OfAutoHashContext27>(
        metadata.moved(),
        slots.moved(),
        /* size */ 0,
        /* available */ 0,
        this.ofC,
      ),
    );
    for (let i = 0; i < newCap; i++) map.slots.push(null);
    map.available = int((u64(newCap) * MAX_LOAD_PERCENTAGE) / 100n);
    if (this.size !== 0) {
      const oldCap = this.metadata.length;
      for (let i = 0; i < oldCap; i++) {
        if (!metaIsUsed(this.metadata.room[i])) continue;
        const old = this.slots.room[i];
        this.slots.room[i] = null;
        if (old !== null) {
          const [k, v] = old;
          map.putAssumeCapacityNoClobber(k, v);
        }
        if (map.size === this.size) break;
      }
    }
    this.become(map);
  }

  /** Linear-probe insert assuming the key is absent and `available > 0`. */
  putAssumeCapacityNoClobber<OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, key: K_, value: V): void {
    const cap = this.metadata.length;
    const hash = this.ofC.ctxHash(key);
    const mask = cap - 1;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    while (metaIsUsed(this.metadata.room[idx])) idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    this.available = (this.available - 1) >>> 0;
    const fp = takeFingerprint(hash);
    this.metadata.room[idx] = metaFill(fp);
    this.slots.room[idx] = [key, value];
    this.size = (this.size + 1) >>> 0;
  }

  /** Linear-probe insert assuming the key is absent and `available > 0`. */
  putAssumeCapacityNoClobber_2<K_, OfC extends { ctxHash(key: K_): u64 }>(this: Pinned<HashMap<K_, V, C, OfC>>, key: K_, value: V): void {
    const cap = this.metadata.length;
    const hash = this.ofC.ctxHash(key);
    const mask: usize = cap - 1;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    while (metaIsUsed(this.metadata.room[idx])) idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    this.available = (this.available - 1) >>> 0;
    const fp = takeFingerprint(hash);
    this.metadata.room[idx] = metaFill(fp);
    this.slots.room[idx] = [key, value];
    this.size = (this.size + 1) >>> 0;
  }

  /** Linear-probe insert assuming the key is absent and `available > 0`. */
  putAssumeCapacityNoClobberRefPtr(
    this: Pinned<HashMap<HTMLBundle | null, Pinned<RefPtr<Pinned<Route>>>, C, OfC>>,
    key: HTMLBundle | null,
    value: Pinned<RefPtr<Pinned<Route>>>,
  ): void {
    let value2Lives = true;
    try {
      const cap = this.metadata.length;
      const hash = AutoHashContext.ctxHash(key, ptrHTMLBundleHash);
      const mask = cap - 1;
      let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
      while (metaIsUsed(this.metadata.room[idx])) idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
      this.available = (this.available - 1) >>> 0;
      const fp = takeFingerprint(hash);
      this.metadata.room[idx] = metaFill(fp);
      value2Lives = false;
      const old = this.slots.room[idx];
      if (old !== null) old[1].drop(OfHtmlBundleRoute);
      this.slots.room[idx] = [key, value];
      this.size = (this.size + 1) >>> 0;
      return;
    } finally {
      if (value2Lives) value.drop(OfHtmlBundleRoute);
    }
  }

  /** Linear-probe insert assuming the key is absent and `available > 0`. */
  putAssumeCapacityNoClobberU32(
    this: Pinned<HashMap<u32, Pinned<PrivateLoweredInfo>, C, OfC>>,
    key: u32,
    value: Pinned<PrivateLoweredInfo>,
  ): void {
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash<u32>(key, u32Hash);
    const mask = cap - 1;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    while (metaIsUsed(this.metadata.room[idx])) idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    this.available = (this.available - 1) >>> 0;
    const fp = takeFingerprint(hash);
    this.metadata.room[idx] = metaFill(fp);
    this.slots.room[idx] = [key, pinned(value.copy())];
    this.size = (this.size + 1) >>> 0;
  }

  /** Probe for `key`, stop on free, skip tombstones. */
  getIndex(this: Pinned<HashMap<K_, V, C, OfC>>, key: K_, ctxHash: (key: K_) => u64, ctxEql: (a: K_, b: K_) => boolean): usize | null {
    if (this.size === 0) return null;
    const cap = this.metadata.length;
    const hash = ctxHash(key);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (ctxEql(key, k)) return idx;
        }
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    return null;
  }

  /** Probe for `key`, stop on free, skip tombstones. */
  getIndex_2<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
  ): usize | null {
    if (this.size === 0) return null;
    const cap = this.metadata.length;
    const hash = this.ofC.ctxHash(key);
    const mask: usize = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (this.ofC.ctxEql(key, k)) return idx;
        }
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    return null;
  }

  /** Probe for `key`, stop on free, skip tombstones. */
  getIndexMaybeHmrSocket(this: Pinned<HashMap<Pinned<HmrSocket> | null, V, C, OfC>>, key: Pinned<HmrSocket> | null): usize | null {
    if (this.size === 0) return null;
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash(key, ptrHmrSocketHash);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (AutoHashContext.ctxEql(key, k, ptrHmrSocketEq)) return idx;
        }
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    return null;
  }

  /** Probe for `key`, stop on free, skip tombstones. */
  getIndexU16s(this: Pinned<HashMap<Lasting<u16[]>, V, C, OfC>>, key: Lasting<u16[]>): usize | null {
    if (this.size === 0) return null;
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash(key, u16sHash);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (AutoHashContext.ctxEql(key, k, u16sEqPartialEq)) return idx;
        }
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    return null;
  }

  /** Probe for `key`, stop on free, skip tombstones. */
  getIndexBuf(this: Pinned<HashMap<Pinned<Buf>, V, C, OfC>>, key: Bytes): usize | null {
    if (this.size === 0) return null;
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash(key, boxU8sHash_2);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (AutoHashContext.ctxEql(key, k.bytes(), boxU8sEqPartialEq)) return idx;
        }
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    return null;
  }

  get(this: Pinned<HashMap<K_, V, C, OfC>>, key: K_, ctxHash: (key: K_) => u64, ctxEql: (a: K_, b: K_) => boolean): V | null {
    const i = this.getIndex(key, ctxHash, ctxEql);
    if (i !== null) {
      const slot = this.slots.room[i];
      const x = slot !== null ? slot[1] : null;
      return x;
    }
    return null;
  }

  get_2<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(this: Pinned<HashMap<K_, V, C, OfC>>, key: K_): V | null {
    const i = this.getIndex_2(key);
    if (i !== null) {
      const slot = this.slots.room[i];
      const x = slot !== null ? slot[1] : null;
      return x;
    }
    return null;
  }

  getU16s(this: Pinned<HashMap<Lasting<u16[]>, V, C, OfC>>, key: Lasting<u16[]>): V | null {
    const i = this.getIndexU16s(key);
    if (i !== null) {
      const slot = this.slots.room[i];
      const x = slot !== null ? slot[1] : null;
      return x;
    }
    return null;
  }

  getU32AndBytes(
    this: Pinned<HashMap<[u32, Bytes], ImportMemberResolution | null, C, OfC>>,
    key: [u32, Bytes],
  ): ImportMemberResolution | null | undefined {
    const i = this.getIndex(key, autoHashContextCtxHash_U32AndStoreStr, autoHashContextCtxEql_U32AndStoreStr);
    if (i !== null) {
      const slot = this.slots.room[i];
      const importMemberResolution = slot !== null ? slot[1] : undefined;
      return importMemberResolution;
    }
    return undefined;
  }

  getBuf(this: Pinned<HashMap<Pinned<Buf>, u32, C, OfC>>, key: Bytes): u32 | null {
    const i = this.getIndexBuf(key);
    if (i !== null) {
      const slot = this.slots.room[i];
      const x = slot !== null ? slot[1] : null;
      return x;
    }
    return null;
  }

  getMut<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(this: Pinned<HashMap<K_, V, C, OfC>>, key: K_): V | null {
    const i = this.getIndex(key, this.ofC.ctxHash, this.ofC.ctxEql);
    if (i !== null) {
      const slot = this.slots.room[i];
      const x = slot !== null ? slot[1] : null;
      return x;
    }
    return null;
  }

  getKeyValue(this: Pinned<HashMap<Bytes, true, C, OfC>>, key: Bytes): [Bytes, true] | null {
    const i = this.getIndex(key, autoHashContextCtxHash_U8s_2, autoHashContextCtxEql_U8s_2);
    if (i !== null) {
      const slot = this.slots.room[i];
      const bytes: [Bytes, true] | null = slot !== null ? [slot[0], true] : null;
      return bytes;
    }
    return null;
  }

  containsKey<OfC extends { ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
    ctxHash: (key: K_) => u64,
  ): boolean {
    return this.getIndex(key, ctxHash, this.ofC.ctxEql) !== null;
  }

  containsKeyUsize(
    this: Pinned<HashMap<[StringID, u8, ModulePhase], V, C, typeof OfAutoHashContext14>>,
    key: [StringID, u8, ModulePhase],
  ): boolean {
    return this.getIndex_2(key) !== null;
  }

  containsKeyU16s(this: Pinned<HashMap<Lasting<u16[]>, V, C, OfC>>, key: Lasting<u16[]>): boolean {
    return this.getIndexU16s(key) !== null;
  }

  /** Alias for `containsKey`. */
  contains<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(this: Pinned<HashMap<K_, V, C, OfC>>, key: K_): boolean {
    "use inline";
    return this.getIndex(key, this.ofC.ctxHash, this.ofC.ctxEql) !== null;
  }

  /** Alias for `containsKey`. */
  containsUsize(this: Pinned<HashMap<usize, V, C, typeof OfAutoHashContext26>>, key: usize): boolean {
    return this.getIndex_2(key) !== null;
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlot_3<OfC extends { ctxHash(key: K_): u64 }>(
    this: Pinned<HashMap<K_, true, C, OfC>>,
    key: K_,
    ctxEql: (a: K_, b: K_) => boolean,
  ): [usize, boolean] {
    this.growIfNeededTrue(1);
    const cap = this.metadata.length;
    const hash = this.ofC.ctxHash(key);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (ctxEql(key, k)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlot<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
  ): [usize, boolean] {
    this.growIfNeeded(1);
    const cap = this.metadata.length;
    const hash = this.ofC.ctxHash(key);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (this.ofC.ctxEql(key, k)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlot_2<OfC extends { ctxHash(key: K_): u64 }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
    ctxEql: (a: K_, b: K_) => boolean,
  ): [usize, boolean] {
    this.growIfNeeded_2(1);
    const cap = this.metadata.length;
    const hash = this.ofC.ctxHash(key);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (ctxEql(key, k)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlot_4<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
  ): [usize, boolean] {
    this.growIfNeeded_4(1);
    const cap = this.metadata.length;
    const hash = this.ofC.ctxHash(key);
    const mask: usize = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (this.ofC.ctxEql(key, k)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlot_5<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
  ): [usize, boolean] {
    this.growIfNeeded_5(1);
    const cap = this.metadata.length;
    const hash = this.ofC.ctxHash(key);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (this.ofC.ctxEql(key, k)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlotMaybeHTMLBundle(
    this: Pinned<HashMap<HTMLBundle | null, Pinned<RefPtr<Pinned<Route>>>, C, typeof OfAutoHashContext10>>,
    key: HTMLBundle | null,
  ): [usize, boolean] {
    this.growIfNeededMaybeHTMLBundle(1);
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash(key, ptrHTMLBundleHash);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (AutoHashContext.ctxEql(key, k, ptrHTMLBundleEq)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlotMaybeHmrSocket(
    this: Pinned<HashMap<Pinned<HmrSocket> | null, true, C, typeof OfAutoHashContext11>>,
    key: Pinned<HmrSocket> | null,
  ): [usize, boolean] {
    this.growIfNeededTrue(1);
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash(key, ptrHmrSocketHash);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (AutoHashContext.ctxEql(key, k, ptrHmrSocketEq)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlotU16s(this: Pinned<HashMap<Lasting<u16[]>, V, C, typeof OfAutoHashContext16>>, key: Lasting<u16[]>): [usize, boolean] {
    this.growIfNeeded(1);
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash(key, u16sHash);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (AutoHashContext.ctxEql(key, k, u16sEqPartialEq)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlot_9(this: Pinned<HashMap<Lasting<u16[]>, V, C, typeof OfAutoHashContext16>>, key: Lasting<u16[]>): [usize, boolean] {
    this.growIfNeeded_2(1);
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash(key, u16sHash);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (AutoHashContext.ctxEql(key, k, u16sEqPartialEq)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlotTrue(this: Pinned<HashMap<Lasting<u16[]>, true, C, typeof OfAutoHashContext16>>, key: Lasting<u16[]>): [usize, boolean] {
    this.growIfNeededTrue(1);
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash(key, u16sHash);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (AutoHashContext.ctxEql(key, k, u16sEqPartialEq)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlotU32(this: Pinned<HashMap<u32, Pinned<PrivateLoweredInfo>, C, OfC>>, key: u32): [usize, boolean] {
    this.growIfNeededU32(1);
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash<u32>(key, u32Hash);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (AutoHashContext.ctxEql<u32>(key, k, atomEq)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlot_12(this: Pinned<HashMap<u32, true, C, typeof OfAutoHashContext21>>, key: u32): [usize, boolean] {
    this.growIfNeeded_8(1);
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash<u32>(key, u32Hash);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (AutoHashContext.ctxEql<u32>(key, k, atomEq)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlotUsize(this: Pinned<HashMap<usize, true, C, typeof OfAutoHashContext26>>, key: usize): [usize, boolean] {
    this.growIfNeededUsize(1);
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash<usize>(key, usizeHash);
    const mask: usize = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (AutoHashContext.ctxEql<usize>(key, k, usizeEqPartialEq)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Grow-on-demand insert-or-lookup probe. Returns
   * the slot index and whether it was already occupied; the slot is left
   * `null` on miss so the caller can write the (K, V) pair.
   */
  getOrPutSlotBuf(this: Pinned<HashMap<Pinned<Buf>, u32, C, typeof OfAutoHashContext27>>, key: Pinned<Buf>): [usize, boolean] {
    this.growIfNeededBuf(1);
    const cap = this.metadata.length;
    const hash = AutoHashContext.ctxHash(key, vecU8Hash_2);
    const mask = cap - 1;
    const fp = takeFingerprint(hash);
    let limit: usize = cap;
    let idx: usize = int(hash & u64(mask) & 0x7fffffffffffn);
    // invalid sentinel
    let firstTombstoneIdx: usize = cap;
    while (!metaIsFree(this.metadata.room[idx]) && limit !== 0) {
      if (metaIsUsed(this.metadata.room[idx]) && metaFingerprint(this.metadata.room[idx]) === fp) {
        const slot = this.slots.room[idx];
        if (slot !== null) {
          const k = slot[0];
          if (AutoHashContext.ctxEql(key, k, vecU8EqPartialEq)) return [idx, true];
        }
      } else if (firstTombstoneIdx === cap && metaIsTombstone(this.metadata.room[idx])) {
        firstTombstoneIdx = idx;
      }
      limit--;
      idx = int(u64(idx + 1) & u64(mask) & 0x7fffffffffffn);
    }
    if (firstTombstoneIdx < cap) idx = firstTombstoneIdx;
    this.available = (this.available - 1) >>> 0;
    this.metadata.room[idx] = metaFill(fp);
    this.size = (this.size + 1) >>> 0;
    return [idx, false];
  }

  /**
   * Single-probe insert-or-lookup. Uninit values cannot be exposed through
   * a `&mut V`, so `V: Default` and on miss the slot is default-initialised
   * — callers overwrite `*value_ptr` when `!foundExisting`.
   */
  getOrPutU32<OfC extends { ctxEql(a: K_, b: K_): boolean; ctxHash(key: K_): u64 }>(
    this: Pinned<HashMap<K_, u32, C, OfC>>,
    key: K_,
  ): GetOrPutResult<u32, Aim<u32>> {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot_2(key, this.ofC.ctxEql);
    if (!foundExisting) {
      const next: u32 = atomicU32Default();
      this.slots.room[idx] = [key, next];
    }
    if (this.slots.room[idx] === null) unreachable();
    return new GetOrPutResult<u32, Aim<u32>>(
      foundExisting,
      new ToPlace<u32>(
        () => this.slots.room[idx]![1],
        x => {
          this.slots.room[idx] = [this.slots.room[idx]![0], x];
        },
      ),
    );
  }

  /**
   * Single-probe insert-or-lookup. Uninit values cannot be exposed through
   * a `&mut V`, so `V: Default` and on miss the slot is default-initialised
   * — callers overwrite `*value_ptr` when `!foundExisting`.
   */
  getOrPutTrue<OfC extends { ctxEql(a: K_, b: K_): boolean; ctxHash(key: K_): u64 }>(
    this: Pinned<HashMap<K_, true, C, OfC>>,
    key: K_,
  ): GetOrPutResult<true, true> {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot_3(key, this.ofC.ctxEql);
    if (!foundExisting) {
      this.slots.room[idx] = [key, true];
    }
    if (this.slots.room[idx] === null) unreachable();
    return new GetOrPutResult<true, true>(foundExisting, true);
  }

  /**
   * Single-probe insert-or-lookup. Uninit values cannot be exposed through
   * a `&mut V`, so `V: Default` and on miss the slot is default-initialised
   * — callers overwrite `*value_ptr` when `!foundExisting`.
   */
  getOrPutUsize<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, usize, C, OfC>>,
    key: K_,
  ): GetOrPutResult<usize, Aim<usize>> {
    const [idx, foundExisting] = this.getOrPutSlot_4(key);
    if (!foundExisting) {
      const next: usize = atomicUsizeDefault();
      this.slots.room[idx] = [key, next];
    }
    if (this.slots.room[idx] === null) unreachable();
    return new GetOrPutResult<usize, Aim<usize>>(
      foundExisting,
      new ToPlace<usize>(
        () => this.slots.room[idx]![1],
        x => {
          this.slots.room[idx] = [this.slots.room[idx]![0], x];
        },
      ),
    );
  }

  /**
   * Single-probe insert-or-lookup. Uninit values cannot be exposed through
   * a `&mut V`, so `V: Default` and on miss the slot is default-initialised
   * — callers overwrite `*value_ptr` when `!foundExisting`.
   */
  getOrPut<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
    defaultV: () => V,
  ): GetOrPutResult<V, Aim<V>> {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot(key);
    if (!foundExisting) {
      const next = defaultV();
      this.slots.room[idx] = [key, next];
    }
    if (this.slots.room[idx] === null) unreachable();
    return new GetOrPutResult<V, Aim<V>>(
      foundExisting,
      new ToPlace<V>(
        () => this.slots.room[idx]![1],
        x => {
          this.slots.room[idx] = [this.slots.room[idx]![0], x];
        },
      ),
    );
  }

  /**
   * Single-probe insert-or-lookup. Uninit values cannot be exposed through
   * a `&mut V`, so `V: Default` and on miss the slot is default-initialised
   * — callers overwrite `*value_ptr` when `!foundExisting`.
   */
  getOrPutVec<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
    defaultV: () => V,
  ): GetOrPutResult<V, V> {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot(key);
    if (!foundExisting) {
      const next = defaultV();
      this.slots.room[idx] = [key, next];
    }
    const slot = this.slots.room[idx];
    if (slot === null) unreachable();
    const valuePtr = slot[1];
    return new GetOrPutResult<V, V>(foundExisting, valuePtr);
  }

  /**
   * Single-probe insert-or-lookup. Uninit values cannot be exposed through
   * a `&mut V`, so `V: Default` and on miss the slot is default-initialised
   * — callers overwrite `*value_ptr` when `!foundExisting`.
   */
  getOrPut_6(this: Pinned<HashMap<u32, true, C, typeof OfAutoHashContext21>>, key: u32): GetOrPutResult<true, true> {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot_12(key);
    if (!foundExisting) {
      this.slots.room[idx] = [key, true];
    }
    if (this.slots.room[idx] === null) unreachable();
    return new GetOrPutResult<true, true>(foundExisting, true);
  }

  /**
   * Single-probe insert-or-lookup. Uninit values cannot be exposed through
   * a `&mut V`, so `V: Default` and on miss the slot is default-initialised
   * — callers overwrite `*value_ptr` when `!foundExisting`.
   */
  getOrPutRecordsDedupeInfo(
    this: Pinned<HashMap<u32, Pinned<Records<DedupeInfo>>, C, typeof OfAutoHashContext21>>,
    key: u32,
  ): GetOrPutResult<Pinned<Records<DedupeInfo>>, Pinned<Records<DedupeInfo>>> {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot_2(key, autoHashContextCtxEql_U32);
    if (!foundExisting) {
      const next = pinned(new Records<DedupeInfo>());
      this.slots.room[idx] = [key, next];
    }
    const slot = this.slots.room[idx];
    if (slot === null) unreachable();
    const valuePtr = slot[1];
    return new GetOrPutResult<Pinned<Records<DedupeInfo>>, Pinned<Records<DedupeInfo>>>(foundExisting, valuePtr);
  }

  /** std `insert` — returns the previous value if any. */
  insertTrue<OfC extends { ctxHash(key: K_): u64 }>(
    this: Pinned<HashMap<K_, true, C, OfC>>,
    key: K_,
    value: true,
    ctxEql: (a: K_, b: K_) => boolean,
  ): true | null {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot_3(key, ctxEql);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return true;
    }
    this.slots.room[idx] = [key, value];
    return null;
  }

  /** std `insert` — returns the previous value if any. */
  insert<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
    value: V,
  ): V | null {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot(key);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      const old = this.slots.room[idx]![1];
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return old;
    }
    this.slots.room[idx] = [key, value];
    return null;
  }

  /** std `insert` — returns the previous value if any. */
  insert_2<OfC extends { ctxHash(key: K_): u64 }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
    value: V,
    ctxEql: (a: K_, b: K_) => boolean,
  ): V | null {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot_2(key, ctxEql);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      const old = this.slots.room[idx]![1];
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return old;
    }
    this.slots.room[idx] = [key, value];
    return null;
  }

  /** std `insert` — returns the previous value if any. */
  insert_5<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
    value: V,
  ): V | null {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot_5(key);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      const old = this.slots.room[idx]![1];
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return old;
    }
    this.slots.room[idx] = [key, value];
    return null;
  }

  /** std `insert` — returns the previous value if any. */
  insert_4<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
    value: V,
  ): V | null {
    const [idx, foundExisting] = this.getOrPutSlot_4(key);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      const old = this.slots.room[idx]![1];
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return old;
    }
    this.slots.room[idx] = [key, value];
    return null;
  }

  /** std `insert` — returns the previous value if any. */
  insertMaybeHmrSocket(
    this: Pinned<HashMap<Pinned<HmrSocket> | null, true, C, typeof OfAutoHashContext11>>,
    key: Pinned<HmrSocket> | null,
    value: true,
  ): true | null {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlotMaybeHmrSocket(key);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return true;
    }
    this.slots.room[idx] = [key, value];
    return null;
  }

  /** std `insert` — returns the previous value if any. */
  insertU16s(this: Pinned<HashMap<Lasting<u16[]>, u32, C, typeof OfAutoHashContext16>>, key: Lasting<u16[]>, value: u32): u32 | null {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot_9(key);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      const old = this.slots.room[idx]![1];
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return old;
    }
    this.slots.room[idx] = [key, value];
    return null;
  }

  /** std `insert` — returns the previous value if any. */
  insert_8(this: Pinned<HashMap<Lasting<u16[]>, true, C, typeof OfAutoHashContext16>>, key: Lasting<u16[]>, value: true): true | null {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlotTrue(key);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return true;
    }
    this.slots.room[idx] = [key, value];
    return null;
  }

  /** std `insert` — returns the previous value if any. */
  insertU32AndBytes(
    this: Pinned<HashMap<[u32, Bytes], ImportMemberResolution | null, C, typeof OfAutoHashContext17>>,
    key: [u32, Bytes],
    value: ImportMemberResolution | null,
  ): ImportMemberResolution | null | undefined {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot(key);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      const old = this.slots.room[idx]![1];
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return old;
    }
    this.slots.room[idx] = [key, value];
    return undefined;
  }

  /** std `insert` — returns the previous value if any. */
  insertU32(this: Pinned<HashMap<u32, boolean, C, typeof OfAutoHashContext21>>, key: u32, value: boolean): boolean | null {
    const [idx, foundExisting] = this.getOrPutSlot_2(key, autoHashContextCtxEql_U32);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      const old = this.slots.room[idx]![1];
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return old;
    }
    this.slots.room[idx] = [key, value];
    return null;
  }

  /** std `insert` — returns the previous value if any. */
  insertPrivateLoweredInfo(
    this: Pinned<HashMap<u32, Pinned<PrivateLoweredInfo>, C, OfC>>,
    key: u32,
    value: Pinned<PrivateLoweredInfo>,
  ): Pinned<PrivateLoweredInfo> | null {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlotU32(key);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      const old = this.slots.room[idx]![1].copy();
      this.slots.room[idx] = [this.slots.room[idx]![0], pinned(value.copy())];
      return old;
    }
    this.slots.room[idx] = [key, pinned(value.copy())];
    return null;
  }

  /** std `insert` — returns the previous value if any. */
  insert_12(this: Pinned<HashMap<u32, true, C, typeof OfAutoHashContext21>>, key: u32, value: true): true | null {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlot_12(key);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return true;
    }
    this.slots.room[idx] = [key, value];
    return null;
  }

  /** std `insert` — returns the previous value if any. */
  insertUsize(this: Pinned<HashMap<usize, true, C, typeof OfAutoHashContext26>>, key: usize, value: true): true | null {
    const [idx, foundExisting] = this.getOrPutSlotUsize(key);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return true;
    }
    this.slots.room[idx] = [key, value];
    return null;
  }

  /** std `insert` — returns the previous value if any. */
  insertBuf(this: Pinned<HashMap<Pinned<Buf>, u32, C, typeof OfAutoHashContext27>>, key: Pinned<Buf>, value: u32): u32 | null {
    const [idx, foundExisting]: [usize, boolean] = this.getOrPutSlotBuf(key);
    if (foundExisting) {
      if (this.slots.room[idx] === null) unreachable();
      const old = this.slots.room[idx]![1];
      this.slots.room[idx] = [this.slots.room[idx]![0], value];
      return old;
    }
    this.slots.room[idx] = [key, value];
    return null;
  }

  /** Insert or overwrite. */
  put<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(this: Pinned<HashMap<K_, V, C, OfC>>, key: K_, value: V): void {
    this.insert(key, value);
  }

  /** Insert or overwrite. */
  putU32(this: Pinned<HashMap<u32, V, C, typeof OfAutoHashContext21>>, key: u32, value: V): void {
    this.insert_2(key, value, autoHashContextCtxEql_U32);
  }

  /** Insert or overwrite. */
  putTrue(this: Pinned<HashMap<u32, true, C, typeof OfAutoHashContext21>>, key: u32, value: true): void {
    this.insert_12(key, true);
  }

  /** Insert or overwrite. */
  putUsize(this: Pinned<HashMap<usize, true, C, typeof OfAutoHashContext26>>, key: usize, value: true): void {
    this.insertUsize(key, true);
  }

  /** Insert asserting the key is new. */
  putNoClobber(this: Pinned<HashMap<AstRef, true, C, typeof OfAutoHashContext3>>, key: AstRef, value: true): void {
    this.insertTrue(key, true, autoHashContextCtxEql_AstRef);
  }

  removeByIndex(this: Pinned<HashMap<K_, V, C, OfC>>, idx: usize): [K_, V] | null {
    this.metadata.room[idx] = SLOT_TOMBSTONE;
    const kv = this.slots.room[idx];
    this.slots.room[idx] = null;
    this.size = (this.size - 1) >>> 0;
    this.available = (this.available + 1) >>> 0;
    return kv;
  }

  /** std `remove`. */
  remove<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(this: Pinned<HashMap<K_, V, C, OfC>>, key: K_): V | null {
    const i = this.getIndex(key, this.ofC.ctxHash, this.ofC.ctxEql);
    if (i !== null) {
      const removeByIndex = this.removeByIndex(i);
      return removeByIndex !== null ? removeByIndex[1] : null;
    }
    return null;
  }

  /** std `remove`. */
  remove_2<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
  ): true | null {
    const i = this.getIndex(key, this.ofC.ctxHash, this.ofC.ctxEql);
    const x = i !== null ? this.removeByIndex(i) !== null || null : null;
    return x;
  }

  /** std `remove`. */
  removeMaybeHmrSocket(this: Pinned<HashMap<Pinned<HmrSocket> | null, V, C, OfC>>, key: Pinned<HmrSocket> | null): true | null {
    const i = this.getIndexMaybeHmrSocket(key);
    const x = i !== null ? this.removeByIndex(i) !== null || null : null;
    return x;
  }

  /** std `remove`. */
  removeUsize(this: Pinned<HashMap<usize, V, C, typeof OfAutoHashContext26>>, key: usize): true | null {
    const i = this.getIndex_2(key);
    const x = i !== null ? this.removeByIndex(i) !== null || null : null;
    return x;
  }

  /** std `remove`. */
  removeBuf(this: Pinned<HashMap<Pinned<Buf>, u32, C, OfC>>, key: Bytes): u32 | null {
    const i = this.getIndexBuf(key);
    if (i !== null) {
      const removeByIndex = this.removeByIndex(i);
      return removeByIndex !== null ? removeByIndex[1] : null;
    }
    return null;
  }

  /** std `removeEntry`. */
  removeEntry<OfC extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
  ): [K_, V] | null {
    "use inline";
    const i = this.getIndex(key, this.ofC.ctxHash, this.ofC.ctxEql);
    return i !== null ? this.removeByIndex(i) : null;
  }

  /** Remove and return the owned `{key, value}` pair. */
  fetchRemove(
    this: Pinned<HashMap<Id, Pinned<Vec<TaskCallbackContext>>, AutoHashContext, typeof OfAutoHashContext7>>,
    key: Id,
  ): KV<Id, Pinned<Vec<TaskCallbackContext>>> | null {
    const removeEntry = this.removeEntry(key);
    return removeEntry !== null ? new KV<Id, Pinned<Vec<TaskCallbackContext>>>(removeEntry[1]) : null;
  }

  /** std `retain`. Calls `keep` exactly once per entry. */
  retain(this: Pinned<HashMap<Id, u32, C, OfC>>, keep: (a: Id, b: Aim<u32>) => boolean): void {
    const end = this.slots.length;
    for (let idx = 0; idx < end; idx++) {
      if (
        this.slots.room[idx] !== null &&
        !keep(
          this.slots.room[idx]![0],
          new ToPlace<u32>(
            () => this.slots.room[idx]![1],
            x => {
              this.slots.room[idx] = [this.slots.room[idx]![0], x];
            },
          ),
        )
      ) {
        this.removeByIndex(idx);
      }
    }
  }

  /** std `retain`. Calls `keep` exactly once per entry. */
  retainEntry(this: Pinned<HashMap<K_, V, C, OfC>>, keep: (a: K_, b: Ref<V>) => boolean): void {
    const end = this.slots.length;
    for (let idx = 0; idx < end; idx++) {
      if (this.slots.room[idx] !== null) {
        const ref = new Ref<V>(this.slots.room[idx]![1]);
        const result = keep(this.slots.room[idx]![0], ref);
        this.slots.room[idx] = [this.slots.room[idx]![0], ref.value];
        if (!result) this.removeByIndex(idx);
      }
    }
  }

  /**
   * std `entry` API. `VacantEntry.insert` does a second probe (re-runs
   * `getOrPutSlot`); acceptable for the few callers that use it.
   */
  entry<OfC extends { ctxHash(key: K_): u64 }>(
    this: Pinned<HashMap<K_, V, C, OfC>>,
    key: K_,
    ctxEql: (a: K_, b: K_) => boolean,
  ): MapEntry<K_, V, C, OfC> {
    "use inline";
    const idx = this.getIndex(key, this.ofC.ctxHash, ctxEql);
    if (idx !== null) return { kind: MapEntryKind.Occupied, value: new OccupiedEntry<K_, V, C, OfC>(this, idx) };
    return { kind: MapEntryKind.Vacant, value: new VacantEntry<K_, V, C, OfC>(this, key) };
  }

  /**
   * std `entry` API. `VacantEntry.insert` does a second probe (re-runs
   * `getOrPutSlot`); acceptable for the few callers that use it.
   */
  entryU16s(
    this: Pinned<HashMap<Lasting<u16[]>, V, C, typeof OfAutoHashContext16>>,
    key: Lasting<u16[]>,
  ): MapEntry<Lasting<u16[]>, V, C, typeof OfAutoHashContext16> {
    "use inline";
    const idx = this.getIndexU16s(key);
    if (idx !== null) {
      return { kind: MapEntryKind.Occupied, value: new OccupiedEntry<Lasting<u16[]>, V, C, typeof OfAutoHashContext16>(this, idx) };
    }
    return { kind: MapEntryKind.Vacant, value: new VacantEntry<Lasting<u16[]>, V, C, typeof OfAutoHashContext16>(this, key) };
  }
}

export class Iter<K_, V> implements Value {
  constructor(
    public metadata: Bytes,
    readonly slots: Lasting<([K_, V] | null)[]>,
    public idx: usize,
    public remaining: u32,
  ) {}

  next(this: Pinned<Iter<K_, V>>): [K_, V] | null {
    if (this.remaining === 0) return null;
    while (this.idx < this.metadata.length) {
      const i = this.idx;
      this.idx++;
      if (metaIsUsed(this.metadata[i])) {
        this.remaining = (this.remaining - 1) >>> 0;
        const [k, v]: [K_, V] = this.slots[i]!;
        return [k, v];
      }
    }
    return null;
  }

  next_2(this: Pinned<Iter<K_, V>>): [K_, true] | null {
    if (this.remaining === 0) return null;
    while (this.idx < this.metadata.length) {
      const i = this.idx;
      this.idx++;
      if (metaIsUsed(this.metadata[i])) {
        this.remaining = (this.remaining - 1) >>> 0;
        const k = this.slots[i]![0];
        return [k, true];
      }
    }
    return null;
  }
}

class IterMut<K_, V> implements Value {
  constructor(
    public metadata: Bytes,
    public slots: Lasting<([K_, V] | null)[]>,
    public idx: usize,
    public remaining: u32,
  ) {}

  next(this: Pinned<IterMut<u64, V>>): [u64, V] | null {
    if (this.remaining === 0) return null;
    for (;;) {
      const left = this.slots;
      if (left.length === 0) break;
      this.slots = subarray(left, 1);
      const i = this.idx;
      this.idx++;
      if (metaIsUsed(this.metadata[i])) {
        this.remaining = (this.remaining - 1) >>> 0;
        const x = left[0];
        if (x === null) unreachable();
        const v = x[1];
        return [left[0]![0], v];
      }
    }
    return null;
  }

  next_2(this: Pinned<IterMut<u32, V>>): [u32, Aim<V>] | null {
    if (this.remaining === 0) return null;
    for (;;) {
      const left = this.slots;
      if (left.length === 0) break;
      this.slots = subarray(left, 1);
      const i = this.idx;
      this.idx++;
      if (metaIsUsed(this.metadata[i])) {
        this.remaining = (this.remaining - 1) >>> 0;
        if (left[0] === null) unreachable();
        return [
          left[0]![0],
          new ToPlace<V>(
            () => left[0]![1],
            x => {
              left[0] = [left[0]![0], x];
            },
          ),
        ];
      }
    }
    return null;
  }
}

export class Keys<K_, V> implements Value {
  constructor(readonly inner: Inline<Pinned<Iter<K_, V>>>) {}

  next(this: Pinned<Keys<K_, V>>, next: (zigHashMapIter: Pinned<Iter<K_, V>>) => [K_, V] | null): K_ | null {
    "use inline";
    const x = next(this.inner);
    return x !== null ? x[0] : null;
  }

  next_2(this: Pinned<Keys<Pinned<HmrSocket> | null, V>>): Pinned<HmrSocket> | null | undefined {
    "use inline";
    const hmrSocket = this.inner.next_2();
    return hmrSocket !== null ? hmrSocket[0] : undefined;
  }
}

export class Values<K_, V> implements Value {
  constructor(readonly inner: Inline<Pinned<Iter<K_, V>>>) {}

  next(this: Pinned<Values<K_, V>>): V | null {
    "use inline";
    const x = this.inner.next();
    return x !== null ? x[1] : null;
  }
}

export class ValuesMut<K_, V> implements Value {
  constructor(readonly inner: Inline<Pinned<IterMut<K_, V>>>) {}

  next(this: Pinned<ValuesMut<u64, V>>): V | null {
    "use inline";
    const x = this.inner.next();
    return x !== null ? x[1] : null;
  }
}

export const enum MapEntryKind {
  Occupied,
  Vacant,
}
export type MapEntry<K_, V, C, U> =
  | { readonly kind: MapEntryKind.Occupied; readonly value: OccupiedEntry<K_, V, C, U> }
  | { readonly kind: MapEntryKind.Vacant; readonly value: VacantEntry<K_, V, C, U> };

class OccupiedEntry<K_, V, C, U> implements Value {
  constructor(
    readonly map: Pinned<HashMap<K_, V, C, U>>,
    readonly idx: usize,
  ) {}

  get(): V {
    return this.map.slots.room[this.idx]![1];
  }

  intoMut(): V {
    "use inline";
    const at = this.idx;
    const slot = this.map.slots.room[at];
    if (slot === null) unreachable();
    return slot[1];
  }
}

class VacantEntry<K_, V, C, U> implements Value {
  constructor(
    readonly map: Pinned<HashMap<K_, V, C, U>>,
    readonly key: K_,
  ) {}

  insertMaybeHTMLBundle(
    this: VacantEntry<HTMLBundle | null, Pinned<RefPtr<Pinned<Route>>>, C, typeof OfAutoHashContext10>,
    value: Pinned<RefPtr<Pinned<Route>>>,
  ): Pinned<RefPtr<Pinned<Route>>> {
    let value2Lives = true;
    try {
      const idx = this.map.getOrPutSlotMaybeHTMLBundle(this.key)[0];
      const key = this.key;
      value2Lives = false;
      const old = this.map.slots.room[idx];
      if (old !== null) old[1].drop(OfHtmlBundleRoute);
      this.map.slots.room[idx] = [key, value];
      const slot = this.map.slots.room[idx];
      if (slot === null) unreachable();
      return slot[1];
    } finally {
      if (value2Lives) value.drop(OfHtmlBundleRoute);
    }
  }

  insertU16s(this: VacantEntry<Lasting<u16[]>, V, C, typeof OfAutoHashContext16>, value: V): V {
    const idx = this.map.getOrPutSlotU16s(this.key)[0];
    this.map.slots.room[idx] = [this.key, value];
    const slot = this.map.slots.room[idx];
    if (slot === null) unreachable();
    return slot[1];
  }

  insert_2(this: VacantEntry<u32, V, C, typeof OfAutoHashContext21>, value: V): V {
    const idx = this.map.getOrPutSlot_2(this.key, autoHashContextCtxEql_U32)[0];
    this.map.slots.room[idx] = [this.key, value];
    const slot = this.map.slots.room[idx];
    if (slot === null) unreachable();
    return slot[1];
  }

  insert<W extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(this: VacantEntry<K_, V, C, W>, value: V): V {
    const idx = this.map.getOrPutSlot(this.key)[0];
    this.map.slots.room[idx] = [this.key, value];
    const slot = this.map.slots.room[idx];
    if (slot === null) unreachable();
    return slot[1];
  }
}

function mapEntryOrInsertWith_U16sAttListU16AutoHashContextFn(
  self: MapEntry<
    Lasting<u16[]>,
    Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>,
    AutoHashContext,
    typeof OfAutoHashContext16
  >,
  f: () => Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>,
): Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>> {
  if (self.kind === MapEntryKind.Occupied) return self.value.intoMut();
  return self.value.insertU16s(f());
}

function mapEntryOrInsertWith2<V>(self: MapEntry<u32, V, AutoHashContext, typeof OfAutoHashContext21>, f: () => V): V {
  if (self.kind === MapEntryKind.Occupied) return self.value.intoMut();
  return self.value.insert_2(f());
}

function mapEntryOrInsertWith<K_, V, U extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
  self: MapEntry<K_, V, AutoHashContext, U>,
  f: () => V,
): V {
  if (self.kind === MapEntryKind.Occupied) return self.value.intoMut();
  return self.value.insert(f());
}

export function mapEntryOrDefault_U16sAttListU16AutoHashContext(
  self: MapEntry<
    Lasting<u16[]>,
    Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>>,
    AutoHashContext,
    typeof OfAutoHashContext16
  >,
): Pinned<AttList<u16, Lasting<u16[]>, typeof OfAutoHashContext16>> {
  "use inline";
  return mapEntryOrInsertWith_U16sAttListU16AutoHashContextFn(self, () => {
    return AttList.default(OfAutoHashContext16);
  });
}

export function mapEntryOrDefault<U>(self: MapEntry<u32, Pinned<Vec<U>>, AutoHashContext, typeof OfAutoHashContext21>): Pinned<Vec<U>> {
  "use inline";
  return mapEntryOrInsertWith2<Pinned<Vec<U>>>(self, () => {
    return new Vec<U>();
  });
}

export function mapEntryOrDefault2<K_, U, V extends { ctxHash(key: K_): u64; ctxEql(a: K_, b: K_): boolean }>(
  self: MapEntry<K_, Pinned<Vec<U>>, AutoHashContext, V>,
): Pinned<Vec<U>> {
  "use inline";
  return mapEntryOrInsertWith<K_, Pinned<Vec<U>>, V>(self, () => {
    return new Vec<U>();
  });
}

export function mapEntryOrDefault_U8sAttListU8AutoHashContext(
  self: MapEntry<Bytes, Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, AutoHashContext, typeof OfAutoHashContext24>,
): Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>> {
  "use inline";
  return mapEntryOrInsertWith<Bytes, Pinned<AttList<u8, Bytes, typeof OfAutoHashContext25>>, typeof OfAutoHashContext24>(self, () => {
    return AttList.default(OfAutoHashContext25);
  });
}

export class OfAutoHashContext2 {
  static ctxHash(key: [AstRef, u32]): u64 {
    "use inline";
    return AutoHashContext.ctxHash_2(key, astRefAndU32Hash);
  }
}

export class OfAutoHashContext3 {
  static ctxHash(key: AstRef): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, refHash);
  }

  static ctxEql(a: AstRef, b: AstRef): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, refEq);
  }
}

export class OfAutoHashContext4 {
  static ctxHash(key: Bytes): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, boxU8sHash_2);
  }
}

export class OfAutoHashContext5 {
  static ctxHash(key: EarlyDedupeKey): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, throughhash2_void);
  }

  static ctxEql(a: EarlyDedupeKey, b: EarlyDedupeKey): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, ownEq);
  }
}

export class OfAutoHashContext6 {
  static ctxHash(key: i32): u64 {
    "use inline";
    return AutoHashContext.ctxHash<i32>(key, i32Hash);
  }

  static ctxEql(a: i32, b: i32): boolean {
    "use inline";
    return AutoHashContext.ctxEql<i32>(a, b, i32Eq);
  }
}

export class OfAutoHashContext7 {
  static ctxHash(key: Id): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, u64Hash);
  }

  static ctxEql(a: Id, b: Id): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, idEq);
  }
}

export class OfAutoHashContext8 {
  static ctxHash(key: JSValue): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, throughhash2_void);
  }

  static ctxEql(a: JSValue, b: JSValue): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, ownEq2);
  }
}

export class OfAutoHashContext9 {
  static ctxHash(key: [u32, u64]): u64 {
    "use inline";
    return AutoHashContext.ctxHash_2(key, newIdNodeAndU64Hash);
  }

  static ctxEql(a: [u32, u64], b: [u32, u64]): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, newIdNodeNodeAndU64EqPartialEq2);
  }
}

export class OfAutoHashContext10 {
  static ctxHash(key: HTMLBundle | null): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, ptrHTMLBundleHash);
  }
}

export class OfAutoHashContext11 {
  static ctxHash(key: Pinned<HmrSocket> | null): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, ptrHmrSocketHash);
  }
}

export class OfAutoHashContext12 {
  static ctxHash(key: DevServerSourceMapStoreKey): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, u64Hash);
  }

  static ctxEql(a: DevServerSourceMapStoreKey, b: DevServerSourceMapStoreKey): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, idEq);
  }
}

export class OfAutoHashContext13 {
  static ctxHash(key: StringHashMapUnownedKey): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, ownHashOneShotHasher);
  }

  static ctxEql(a: StringHashMapUnownedKey, b: StringHashMapUnownedKey): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, ownEq);
  }
}

export class OfAutoHashContext14 {
  static ctxHash(key: [StringID, u8, ModulePhase]): u64 {
    "use inline";
    return AutoHashContext.ctxHash_2(key, stringIDAndU8AndModulePhaseHash);
  }

  static ctxEql(a: [StringID, u8, ModulePhase], b: [StringID, u8, ModulePhase]): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, stringIDAndU8AndModulePhaseEqPartialEq2);
  }
}

export class OfAutoHashContext15 {
  static ctxHash(key: StringID): u64 {
    "use inline";
    return AutoHashContext.ctxHash<StringID>(key, u32Hash);
  }

  static ctxEql(a: StringID, b: StringID): boolean {
    "use inline";
    return AutoHashContext.ctxEql<StringID>(a, b, atomEq);
  }
}

export class OfAutoHashContext16 {
  static ctxHash(key: Lasting<u16[]>): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, u16sHash);
  }
}

export class OfAutoHashContext17 {
  static ctxHash(key: [u32, Bytes]): u64 {
    "use inline";
    return AutoHashContext.ctxHash_2(key, u32AndStoreStrHash);
  }

  static ctxEql(a: [u32, Bytes], b: [u32, Bytes]): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, u32AndStoreStrEqPartialEq2);
  }
}

export class OfAutoHashContext18 {
  static ctxHash(key: [u32, u32]): u64 {
    "use inline";
    return AutoHashContext.ctxHash_2(key, u32AndU32Hash);
  }

  static ctxEql(a: [u32, u32], b: [u32, u32]): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, u32AndU32EqPartialEq2);
  }
}

export class OfAutoHashContext19 {
  static ctxHash(key: [u32, u64]): u64 {
    "use inline";
    return AutoHashContext.ctxHash_2(key, u32AndU64Hash);
  }

  static ctxEql(a: [u32, u64], b: [u32, u64]): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, u32AndU64EqPartialEq2);
  }
}

export class OfAutoHashContext20 {
  static ctxHash(key: [u32, u8]): u64 {
    "use inline";
    return AutoHashContext.ctxHash_2(key, u32AndU8Hash);
  }

  static ctxEql(a: [u32, u8], b: [u32, u8]): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, u32AndU8EqPartialEq2);
  }
}

export class OfAutoHashContext21 {
  static ctxHash(key: u32): u64 {
    "use inline";
    return AutoHashContext.ctxHash<u32>(key, u32Hash);
  }

  static ctxEql(a: u32, b: u32): boolean {
    "use inline";
    return AutoHashContext.ctxEql<u32>(a, b, atomEq);
  }
}

export class OfAutoHashContext22 {
  static ctxHash(key: u64): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, u64Hash);
  }

  static ctxEql(a: u64, b: u64): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, idEq);
  }
}

export class OfAutoHashContext23 {
  static ctxHash(key: [u64, u64, Behavior]): u64 {
    "use inline";
    return AutoHashContext.ctxHash_2(key, u64AndBehaviorHash);
  }

  static ctxEql(a: [u64, u64, Behavior], b: [u64, u64, Behavior]): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, u64AndU64AndBehaviorBehaviorEqPartialEq2);
  }
}

export class OfAutoHashContext24 {
  static ctxHash(key: Bytes): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, boxU8sHash_2);
  }

  static ctxEql(a: Bytes, b: Bytes): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, boxU8sEqPartialEq);
  }
}

export class OfAutoHashContext25 {
  static ctxHash(key: Bytes): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, boxU8sHash_2);
  }

  static ctxEql(a: Bytes, b: Bytes): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, boxU8sEqPartialEq);
  }
}

export class OfAutoHashContext26 {
  static ctxHash(key: usize): u64 {
    "use inline";
    return AutoHashContext.ctxHash<usize>(key, usizeHash);
  }

  static ctxEql(a: usize, b: usize): boolean {
    "use inline";
    return AutoHashContext.ctxEql<usize>(a, b, usizeEqPartialEq);
  }
}

export class OfAutoHashContext27 {
  static ctxHash(key: Pinned<Buf>): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, vecU8Hash_2);
  }

  static ctxEql(a: Pinned<Buf>, b: Pinned<Buf>): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, vecU8EqPartialEq);
  }
}

export class OfAutoHashContext28 {
  static ctxHash(key: FolderResolverKey): u64 {
    "use inline";
    return AutoHashContext.ctxHash(key, throughhash2_void);
  }

  static ctxEql(a: FolderResolverKey, b: FolderResolverKey): boolean {
    "use inline";
    return AutoHashContext.ctxEql(a, b, ownEq);
  }
}

export function autoHashContextCtxHash_AstRef(key: AstRef): u64 {
  return AutoHashContext.ctxHash(key, refHash);
}

export function autoHashContextCtxEql_AstRef(a: AstRef, b: AstRef): boolean {
  return AutoHashContext.ctxEql(a, b, refEq);
}

export function autoHashContextCtxHash_U32(key: u32): u64 {
  return AutoHashContext.ctxHash<u32>(key, u32Hash);
}

export function autoHashContextCtxEql_U32(a: u32, b: u32): boolean {
  return AutoHashContext.ctxEql<u32>(a, b, atomEq);
}

export function autoHashContextCtxHash_U32AndStoreStr(key: [u32, Bytes]): u64 {
  return AutoHashContext.ctxHash_2(key, u32AndStoreStrHash);
}

export function autoHashContextCtxEql_U32AndStoreStr(a: [u32, Bytes], b: [u32, Bytes]): boolean {
  return AutoHashContext.ctxEql(a, b, u32AndStoreStrEqPartialEq2);
}

export function autoHashContextCtxHash_U8s_2(key: Bytes): u64 {
  return AutoHashContext.ctxHash(key, boxU8sHash_2);
}

export function autoHashContextCtxEql_U8s_2(a: Bytes, b: Bytes): boolean {
  return AutoHashContext.ctxEql(a, b, boxU8sEqPartialEq);
}

export function autoHashContextCtxEql_StringHashMapUnownedKey(a: StringHashMapUnownedKey, b: StringHashMapUnownedKey): boolean {
  return AutoHashContext.ctxEql(a, b, ownEq);
}

export function autoHashContextCtxEql_U8s(a: Bytes, b: Bytes): boolean {
  return AutoHashContext.ctxEql(a, b, boxU8sEqPartialEq);
}

export function autoHashContextCtxEql_AstRefAndU32(a: [AstRef, u32], b: [AstRef, u32]): boolean {
  return AutoHashContext.ctxEql(a, b, astRefAndU32EqPartialEq2);
}

export function autoHashContextCtxHash_U32AndU32(key: [u32, u32]): u64 {
  return AutoHashContext.ctxHash_2(key, u32AndU32Hash);
}

export function autoHashContextCtxEql_U32AndU64(a: [u32, u64], b: [u32, u64]): boolean {
  return AutoHashContext.ctxEql(a, b, u32AndU64EqPartialEq2);
}

export function autoHashContextCtxEql_U32AndU32(a: [u32, u32], b: [u32, u32]): boolean {
  return AutoHashContext.ctxEql(a, b, u32AndU32EqPartialEq2);
}

export function autoHashContextCtxHash_U32AndU64(key: [u32, u64]): u64 {
  return AutoHashContext.ctxHash_2(key, u32AndU64Hash);
}

export function zigHashMapHashMapU64SavedSourceMapValueIdentityContextU64Default_Default(): Pinned<
  HashMap<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>
> {
  "use inline";
  return HashMap.default<u64, SavedSourceMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>(OfIdentityContextU64);
}

export function autoHashContextCtxHash_U64(key: u64): u64 {
  return AutoHashContext.ctxHash(key, u64Hash);
}

export function autoHashContextCtxEql_U64(a: u64, b: u64): boolean {
  return AutoHashContext.ctxEql(a, b, idEq);
}

export function autoHashContextCtxHash_I32(key: i32): u64 {
  return AutoHashContext.ctxHash<i32>(key, i32Hash);
}

export function autoHashContextCtxEql_I32(a: i32, b: i32): boolean {
  return AutoHashContext.ctxEql<i32>(a, b, i32Eq);
}

export function autoHashContextCtxEql_SourceMapStoreKey(a: DevServerSourceMapStoreKey, b: DevServerSourceMapStoreKey): boolean {
  return AutoHashContext.ctxEql(a, b, idEq);
}

export function autoHashContextCtxEql_U64AndU64AndBehaviorBehavior(a: [u64, u64, Behavior], b: [u64, u64, Behavior]): boolean {
  return AutoHashContext.ctxEql(a, b, u64AndU64AndBehaviorBehaviorEqPartialEq2);
}

export function autoHashContextCtxHash_U64AndU64AndBehaviorBehavior(key: [u64, u64, Behavior]): u64 {
  return AutoHashContext.ctxHash_2(key, u64AndBehaviorHash);
}

export function autoHashContextCtxEql_Id(a: Id, b: Id): boolean {
  return AutoHashContext.ctxEql(a, b, idEq);
}

export function autoHashContextCtxHash_Id(key: Id): u64 {
  return AutoHashContext.ctxHash(key, u64Hash);
}

export function autoHashContextCtxHash_StringHashMapUnownedKey(key: StringHashMapUnownedKey): u64 {
  return AutoHashContext.ctxHash(key, ownHashOneShotHasher);
}

export function autoHashContextCtxEql_U32AndU8(a: [u32, u8], b: [u32, u8]): boolean {
  return AutoHashContext.ctxEql(a, b, u32AndU8EqPartialEq2);
}

export function autoHashContextCtxHash_U32AndU8(key: [u32, u8]): u64 {
  return AutoHashContext.ctxHash_2(key, u32AndU8Hash);
}

export function autoHashContextCtxHash__folderResolverKey(key: FolderResolverKey): u64 {
  return AutoHashContext.ctxHash(key, throughhash2_void);
}

export function autoHashContextCtxEql__folderResolverKey(a: FolderResolverKey, b: FolderResolverKey): boolean {
  return AutoHashContext.ctxEql(a, b, ownEq);
}

export function autoHashContextCtxEql_PtrHTMLBundle(a: HTMLBundle | null, b: HTMLBundle | null): boolean {
  return AutoHashContext.ctxEql(a, b, ptrHTMLBundleEq);
}

export function autoHashContextCtxEql_StringID(a: StringID, b: StringID): boolean {
  return AutoHashContext.ctxEql<StringID>(a, b, atomEq);
}

export function autoHashContextCtxHash_U8s(key: Bytes): u64 {
  return AutoHashContext.ctxHash(key, boxU8sHash_2);
}

export function autoHashContextCtxHash_StringID(key: StringID): u64 {
  return AutoHashContext.ctxHash<StringID>(key, u32Hash);
}

export function zigHashMapHashMapU32ExternalSharedWTFStringImplStructIdentityContextU32Default_Default(): Pinned<
  HashMap<u32, ExternalShared<Pinned<WTFStringImplStruct>>, IdentityContext<u32>, typeof OfIdentityContextU32>
> {
  "use inline";
  return HashMap.default<u32, ExternalShared<Pinned<WTFStringImplStruct>>, IdentityContext<u32>, typeof OfIdentityContextU32>(
    OfIdentityContextU32,
  );
}

export function autoHashContextCtxHash_VecU8(key: Pinned<Buf>): u64 {
  return AutoHashContext.ctxHash(key, vecU8Hash_2);
}

export function autoHashContextCtxEql_VecU8(a: Pinned<Buf>, b: Pinned<Buf>): boolean {
  return AutoHashContext.ctxEql(a, b, vecU8EqPartialEq);
}
