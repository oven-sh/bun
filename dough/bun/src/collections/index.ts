"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, unreachable, wrappingSub } from "../../rust/core.ts";
import { checkedAddUsize, checkedNextPowerOfTwoUsize, divCeil, isPowerOfTwo } from "../../rust/integers.ts";
import { givenUp } from "../../rust/pointers.ts";
import { Records, roomyRecords } from "../../rust/records.ts";
import { type ItemOf, type ListLike, Vec, filled, mappedList, pinned, roomy, rotate, vecOf } from "../../rust/vec.ts";
import { copyOver, ctz64, int, subarray, swap, u64, widened, wrapU64 } from "dough";
import type { CommonJSNamedExport, DynamicImportUse, ScopeUseList } from "../ast/ast-result.ts";
import type { Index } from "../ast/base.ts";
import type { ImportRecord } from "../ast/import-record.ts";
import type { AstRef, Range, Source } from "../ast/index.ts";
import type { Loader, SideEffects } from "../ast/loader.ts";
import type { ExportsKind, InlinedEnumValueDecoded, NamedExport, NamedImport, Part, TlaCheck } from "../ast/nodes.ts";
import type { Scope } from "../ast/scope.ts";
import type { Stmt } from "../ast/stmt.ts";
import type { AstSymbol } from "../ast/symbol.ts";
import type { Target } from "../ast/target.ts";
import type { UseDirective } from "../ast/use-directive.ts";
import type { StringPointer } from "../bun-core/util.ts";
import type { Flags as BundlerBundledAstFlags } from "../bundler/bundled-ast.ts";
import type { AdditionalFile } from "../bundler/index.ts";
import type { DynamicImportReferencedAliases, ExportData, Flags as LinkerGraphFlags, ImportData, Kind } from "../bundler/linker-graph.ts";
import type { ArrayHashMap, StringArrayHashMap, StringHashMap } from "./array-hash-map.ts";
import type { AutoBitSet } from "./bit-set.ts";
import type { OfBytes3 } from "../common/manuals.ts";
import type { Segment } from "../css/css-modules.ts";
import type { Animation } from "../css/properties/animation.ts";
import type { Background } from "../css/properties/background.ts";
import type { BoxShadow } from "../css/properties/box-shadow.ts";
import type { Mask } from "../css/properties/masking.ts";
import type { PropertyId } from "../css/properties/property-table.ts";
import type { LayerName } from "../css/rules/layer.ts";
import type { GenericSelector } from "../css/selectors/parser.ts";
import type { Dependency, ExternalSlice } from "../install-types/resolver-hooks.ts";
import type { Bin, PriorityQueueContext } from "../install/bin.ts";
import type { QueuedEntry } from "../install/isolated-install.ts";
import type { DependenciesItem, Ids, OrderedArraySet, PeerHash, TransitivePeer } from "../install/isolated-install/store.ts";
import type { QueuedRows } from "../install/lockfile.ts";
import type { Meta } from "../install/lockfile/package/meta.ts";
import type { Scripts } from "../install/lockfile/package/scripts.ts";
import type { FillItem, Tree } from "../install/lockfile/tree.ts";
import type { NetworkTask } from "../install/network-task.ts";
import type { Cow } from "../model/alloc/borrow.ts";
import { fallbackGetInit } from "../model/collections/hive-array.ts";
import type { ModuleType } from "../options-types/bundle-enums.ts";
import type { DeferredRequest } from "../runtime/bake/dev-server/deferred-request.ts";
import type { WeakRef } from "../runtime/bake/dev-server/source-map-store.ts";
import type { SemverStringString } from "../semver/index.ts";
import type { Chunk } from "../sourcemap/chunk.ts";
import type { LineColumnOffset } from "../sourcemap/index.ts";
import type { LineOffsetTable } from "../sourcemap/line-offset-table.ts";
import type { CloseOnDrop } from "../sys/index.ts";
import type { WatchItemKind } from "../watcher/watcher.ts";

function dynamicBufferAsMutSlice<U>(self: Ref<Lasting<U[]>>): Lasting<U[]> {
  return self.value;
}

function dynamicBufferAsSlice<U>(self: Lasting<U[]>): Lasting<U[]> {
  return self;
}

function dynamicBufferDYNAMIC(): true {
  return true;
}

function dynamicBufferPOWERSOFTWO(): true {
  return true;
}

function staticBufferDYNAMIC(): false {
  return false;
}

function staticBufferPOWERSOFTWO<N extends Exact<number>>(n: N): boolean {
  return isPowerOfTwo(n);
}

export function len<Self extends Lasting<ItemOf<Self>[]>>(self: Self, asSlice: (self: Self) => Self): usize {
  return asSlice(self).length;
}

/**
 * Fixed-width occupancy bitset for `HiveArray`.
 *
 * `IntegerBitSet` is backed by a single
 * `usize`, so for `N > 64` it silently held only 64 usable bits — every
 * `HiveArray<_, 128/256/2048>` pool degraded to 64 effective slots and spilled
 * to the heap fallback on the 65th in-flight item. Under HTTP load (the
 * `Body.Value` 256-slot pool, the `RequestContext` 2048-slot pool) this turned
 * every request into a `Box.new`.
 *
 * We can't spell `[usize; (CAPACITY+63)/64]` without `generic_const_exprs`
 * (which would virally add `where` bounds on every `HiveArray` consumer), so
 * this uses a fixed `[Cell<usize>; 32]` backing array — 2048 bits, which is the
 * largest in-tree `HiveArray` capacity. Only the first `ceil(CAPACITY/64)`
 * words are touched, so smaller pools pay 256 B of dead storage (negligible
 * next to `buffer`). The words are `Cell` so the bitset can be mutated through
 * a `&self` pool, matching `HiveArray`'s interior-mutability model.
 */
export class HiveBitSet<CAPACITY extends Exact<number>> implements Value {
  constructor(
    readonly masks: Inline<Lasting<usize[]>, 32>,
    readonly capacity: CAPACITY,
  ) {}

  static initEmpty<CAPACITY extends Exact<number>>(capacity: CAPACITY): HiveBitSet<CAPACITY> {
    "use inline";
    return new HiveBitSet<CAPACITY>(new Array<usize>(32).fill(0), capacity);
  }

  /** Private: toggling a slot whose `HiveSlot` is alive would let a re-`claim()` alias it. */
  set(this: Pinned<HiveBitSet<CAPACITY>>, index: usize): void {
    "use inline";
    const w = Math.trunc(index / 47);
    this.masks[w] = int(u64(this.masks[w]) | wrapU64(1n << u64(index % 47)));
  }

  /** Private — see `set`. */
  unset(this: Pinned<HiveBitSet<CAPACITY>>, index: usize): void {
    "use inline";
    const w = Math.trunc(index / 47);
    this.masks[w] = int(u64(this.masks[w]) & wrapU64(~u64(int(wrapU64(1n << u64(index % 47))))) & 0x7fffffffffffn);
  }

  findFirstUnset(this: Pinned<HiveBitSet<CAPACITY>>): usize | null {
    let i: usize = 0;
    while (i < (this.capacity === 0 ? 0 : divCeil(this.capacity, 47))) {
      let liveMask: usize;
      if (i + 1 === (this.capacity === 0 ? 0 : divCeil(this.capacity, 47))) {
        const rem = this.capacity % 47;
        liveMask = rem === 0 ? USIZE_MAX : (1 << rem) - 1;
      } else {
        liveMask = USIZE_MAX;
      }
      const inv = int(u64(USIZE_MAX - this.masks[i]) & u64(liveMask) & 0x7fffffffffffn);
      if (inv !== 0) return i * 47 + ctz64(u64(inv));
      i++;
    }
    return null;
  }

  /**
   * Signature mirrors `IntegerBitSet::iterator` so existing
   * `hive.used.iterator::<true, true>()` callers compile unchanged. Only
   * the `<KIND_SET=true, DIR_FWD=true>` combination is implemented (the
   * only one used in-tree); other params assert.
   */
  iterator(this: Pinned<HiveBitSet<CAPACITY>>): HiveBitSetIter<CAPACITY> {
    "use inline";
    // Snapshot the live words into a non-`Cell` array so the iterator can
    // outlive transient mutations of the source bitset.
    return new HiveBitSetIter<CAPACITY>(
      [
        this.masks[0],
        this.masks[1],
        this.masks[2],
        this.masks[3],
        this.masks[4],
        this.masks[5],
        this.masks[6],
        this.masks[7],
        this.masks[8],
        this.masks[9],
        this.masks[10],
        this.masks[11],
        this.masks[12],
        this.masks[13],
        this.masks[14],
        this.masks[15],
        this.masks[16],
        this.masks[17],
        this.masks[18],
        this.masks[19],
        this.masks[20],
        this.masks[21],
        this.masks[22],
        this.masks[23],
        this.masks[24],
        this.masks[25],
        this.masks[26],
        this.masks[27],
        this.masks[28],
        this.masks[29],
        this.masks[30],
        this.masks[31],
      ],
      0,
      this.capacity,
    );
  }
}

/**
 * Allocate fresh storage of `newSize` and return the old buffer so the
 * caller can copy out of it before drop.
 */
function allocSwap<Self>(self: Self, newSize: usize): Self {
  unreachable();
}

export class PriorityQueue implements Value {
  constructor(
    readonly items: Inline<Pinned<Vec<u32>>>,
    public context: PriorityQueueContext,
  ) {}

  moved(): PriorityQueue {
    return new PriorityQueue(this.items.moved(), this.context);
  }

  become(this: Pinned<PriorityQueue>, other: PriorityQueue): void {
    this.items.become(other.items);
    this.context = other.context;
  }

  static init(context: PriorityQueueContext): PriorityQueue {
    return new PriorityQueue(new Vec<u32>(), context);
  }

  count(this: Pinned<PriorityQueue>): usize {
    return this.items.length;
  }

  /** Push and sift-up. */
  add(this: Pinned<PriorityQueue>, elem: u32): void {
    this.items.push(elem);
    let child: usize = this.items.length - 1;
    while (child > 0) {
      const parent = Math.trunc((child - 1) / 2);
      if (this.context.compare(this.items.room[child], this.items.room[parent]) === -1) {
        swap(this.items.room, child, parent);
        child = parent;
      } else {
        break;
      }
    }
  }

  /** Pop min, sift-down; `null` when empty. */
  removeOrNull(this: Pinned<PriorityQueue>): u32 | null {
    if (this.items.length === 0) return null;
    const last = this.items.length - 1;
    swap(this.items.room, 0, last);
    const out = this.items.length > 0 ? this.items.pop() : null;
    // sift-down
    const len = this.items.length;
    let idx: usize = 0;
    for (;;) {
      const l = 2 * idx + 1;
      const r = 2 * idx + 2;
      let smallest: usize = idx;
      if (l < len && this.context.compare(this.items.room[l], this.items.room[smallest]) === -1) smallest = l;
      if (r < len && this.context.compare(this.items.room[r], this.items.room[smallest]) === -1) smallest = r;
      if (smallest === idx) break;
      swap(this.items.room, idx, smallest);
      idx = smallest;
    }
    return out;
  }
}

/**
 * Shift `slice[1..]` down to `slice[0..len-1]`. Used by
 * `orderedRemoveItem` for the four wrap/non-wrap segment shifts; the
 * duplicated tail slot is logically discarded by the subsequent `count -= 1`.
 */
function shiftDownOne<T_>(slice: Lasting<T_[]>): void {
  "use inline";
  if (slice.length > 1) slice.copyWithin(0, 1, slice.length);
}

export const STATIC_BUFFER_POWERS_OF_TWO_WeakRef16: boolean = isPowerOfTwo(16);

function staticBufferAsSlice<U>(self: Lasting<U[]>): Lasting<U[]> {
  return self;
}

export function staticBufferAsMutSlice<U>(self: Lasting<U[]>): Lasting<U[]> {
  return self;
}

export function dynamicBufferAllocSwap<T_>(self: Ref<Lasting<T_[]>>, newSize: usize): Lasting<T_[]> {
  "use inline";
  const new_ = subarray(widened<T_>([], newSize), 0, newSize);
  const old = self.value;
  self.value = new_;
  return old;
}

export function dynamicBufferAllocSwap_Task(self: Ref<Lasting<((() => void) | null)[]>>, newSize: usize): Lasting<((() => void) | null)[]> {
  "use inline";
  const new_: Lasting<((() => void) | null)[]> = filled(newSize, null);
  const old: Lasting<((() => void) | null)[]> = self.value;
  self.value = new_;
  return old;
}

export function dynamicBufferAllocSwap_U32(self: Ref<Lasting<u32[]>>, newSize: usize): Lasting<u32[]> {
  "use inline";
  const new_ = filled<u32>(newSize, 0);
  const old = self.value;
  self.value = new_;
  return old;
}

class HiveBitSetIter<CAPACITY extends Exact<number>> implements Value {
  constructor(
    readonly masks: Inline<Lasting<usize[]>, 32>,
    public word: usize,
    readonly capacity: CAPACITY,
  ) {}

  next(this: Pinned<HiveBitSetIter<CAPACITY>>): usize | null {
    "use inline";
    while (this.word < (this.capacity === 0 ? 0 : divCeil(this.capacity, 47))) {
      const m = this.masks[this.word];
      if (m !== 0) {
        const bit = ctz64(u64(m));
        const at = this.word;
        this.masks[at] = int(u64(this.masks[at]) & u64(m - 1) & 0x7fffffffffffn);
        return this.word * 47 + bit;
      }
      this.word++;
    }
    return null;
  }
}

export class LinearFifo<T_, B_ extends Lasting<ItemOf<B_>[]>, OfB extends { len(self: B_): usize }> implements Value {
  constructor(
    public buf: B_,
    public head: usize,
    public count: usize,
    readonly ofB: OfB,
  ) {}

  moved(): LinearFifo<T_, B_, OfB> {
    return new LinearFifo<T_, B_, OfB>(this.buf, this.head, this.count, this.ofB);
  }

  become(this: Pinned<LinearFifo<T_, B_, OfB>>, other: LinearFifo<T_, B_, OfB>): void {
    this.buf = other.buf;
    this.head = other.head;
    this.count = other.count;
  }

  /** `init` for `.Dynamic`. */
  static init2<T_, OfB extends { len(self: Lasting<U[]>): usize }, U>(ofB: OfB): LinearFifo<T_, Lasting<U[]>, OfB> {
    "use inline";
    return new LinearFifo<T_, Lasting<U[]>, OfB>(/* buf */ [], /* head */ 0, /* count */ 0, ofB);
  }

  bufLen(this: Pinned<LinearFifo<T_, B_, OfB>>): usize {
    return this.ofB.len(this.buf);
  }

  realign(this: Pinned<LinearFifo<T_, B_, OfB>>): void {
    const bufLen = this.bufLen();
    if (bufLen - this.head >= this.count) {
      // this copy overlaps
      const { count, head } = this;
      const ref = new Ref<B_>(this.buf);
      const result = dynamicBufferAsMutSlice(ref);
      this.buf = ref.value;
      copyOver(result, 0, subarray(result, head, head + count));
      this.head = 0;
      return;
    }
    const ref = new Ref<B_>(this.buf);
    const result = dynamicBufferAsMutSlice(ref);
    this.buf = ref.value;
    rotate(result, 0, result.length, this.head);
    // set unused area to undefined
    this.head = 0;
  }

  /** Ensure that the buffer can fit at least `size` items */
  ensureTotalCapacity<
    U,
    OfB extends { allocSwap(dynamicBuffer: Ref<Lasting<U[]>>, newSize: usize): Lasting<U[]>; len(self: Lasting<U[]>): usize },
  >(this: Pinned<LinearFifo<T_, Lasting<U[]>, OfB>>, size: usize): void {
    if (this.bufLen() >= size) return;
    if (dynamicBufferDYNAMIC()) {
      this.realign();
      let newSize: usize;
      if (dynamicBufferPOWERSOFTWO()) {
        const checkedNextPower = checkedNextPowerOfTwoUsize(size);
        if (checkedNextPower === null) givenUp();
        newSize = checkedNextPower;
      } else {
        newSize = size;
      }
      const count = this.count;
      const ref = new Ref<Lasting<U[]>>(this.buf);
      const old = this.ofB.allocSwap(ref, newSize);
      this.buf = ref.value;
      if (count > 0) {
        const ref = new Ref<Lasting<U[]>>(this.buf);
        const new_ = dynamicBufferAsMutSlice(ref);
        this.buf = ref.value;
        // After realign(), head==0 so readableSlice(0) == old[0..count].
        copyOver(new_, 0, subarray(old, 0, count));
      }
      // `this.allocator.free(this.buf)` — `old` drops here.
      this.head = 0;
      return;
    }
    givenUp();
  }

  /** Makes sure at least `size` items are unused */
  ensureUnusedCapacity<
    U,
    OfB extends { len(self: Lasting<U[]>): usize; allocSwap(dynamicBuffer: Ref<Lasting<U[]>>, newSize: usize): Lasting<U[]> },
  >(this: Pinned<LinearFifo<T_, Lasting<U[]>, OfB>>, size: usize): void {
    if (this.writableLength() >= size) return;
    const total = checkedAddUsize(this.count, size);
    if (total === null) givenUp();
    this.ensureTotalCapacity(total);
  }

  advanceHead(this: Pinned<LinearFifo<T_, B_, OfB>>, count: usize): void {
    // set old range to undefined. Note: may be wrapped around
    // reshaped for borrowck — capture len, then re-borrow.
    let head: usize = this.head + count;
    if (dynamicBufferPOWERSOFTWO()) {
      // Note it is safe to do a wrapping subtract as
      // bitwise & with all 1s is a noop
      head = int(u64(head) & u64(wrappingSub(this.bufLen(), 1)) & 0x7fffffffffffn);
    } else {
      head %= this.bufLen();
    }
    this.head = head;
    this.count -= count;
  }

  /** Read the next item from the fifo */
  readItem<T_, OfB extends { len(self: Lasting<T_[]>): usize }>(this: Pinned<LinearFifo<T_, Lasting<T_[]>, OfB>>): T_ | null {
    "use inline";
    if (this.count === 0) return null;
    const c = dynamicBufferAsSlice(this.buf)[this.head];
    this.advanceHead(1);
    return c;
  }

  /** Returns number of items available in fifo */
  writableLength(this: Pinned<LinearFifo<T_, B_, OfB>>): usize {
    return this.bufLen() - this.count;
  }

  /** Write a single item to the fifo */
  writeItem<
    T_,
    OfB extends { len(self: Lasting<T_[]>): usize; allocSwap(dynamicBuffer: Ref<Lasting<T_[]>>, newSize: usize): Lasting<T_[]> },
  >(this: Pinned<LinearFifo<T_, Lasting<T_[]>, OfB>>, item: T_): void {
    this.ensureUnusedCapacity(1);
    let tail: usize = this.head + this.count;
    if (dynamicBufferPOWERSOFTWO()) tail = int(u64(tail) & u64(this.bufLen() - 1) & 0x7fffffffffffn);
    else tail %= this.bufLen();
    const ref = new Ref<Lasting<T_[]>>(this.buf);
    const result = dynamicBufferAsMutSlice(ref);
    this.buf = ref.value;
    result[tail] = item;
    this.count++;
  }

  /** Discard first `count` items in the fifo */
  discard(this: Pinned<LinearFifo<T_, B_, OfB>>, count: usize): void {
    this.advanceHead(count);
  }

  /**
   * Returns the item at `offset`.
   * Asserts offset is within bounds.
   */
  peekItem<T_, OfB extends { len(self: Lasting<T_[]>): usize }>(this: Pinned<LinearFifo<T_, Lasting<T_[]>, OfB>>, offset: usize): T_ {
    let index: usize = this.head + offset;
    if (dynamicBufferPOWERSOFTWO()) index = int(u64(index) & u64(this.bufLen() - 1) & 0x7fffffffffffn);
    else index %= this.bufLen();
    return dynamicBufferAsSlice<T_>(this.buf)[index];
  }
}

export class LinearFifo2<T_, B_ extends Lasting<ItemOf<B_>[]>, U extends Exact<number>> implements Value {
  constructor(
    readonly buf: Inline<Lasting<ItemOf<B_>[]>, U>,
    public head: usize,
    public count: usize,
    readonly n: U,
  ) {}

  become(this: Pinned<LinearFifo2<T_, B_, U>>, other: LinearFifo2<T_, B_, U>): void {
    copyOver(this.buf, 0, other.buf);
    this.head = other.head;
    this.count = other.count;
  }

  /** `init` for `.Static`. */
  static init(): LinearFifo2<i32, Lasting<i32[]>, 16> {
    "use inline";
    return new LinearFifo2<i32, Lasting<i32[]>, 16>(/* buf */ new Array<i32>(16).fill(0), /* head */ 0, /* count */ 0, /* n */ 16);
  }

  /** `init` for `.Static`. */
  static init32(): LinearFifo2<Pinned<NetworkTask>, Lasting<(Pinned<NetworkTask> | null)[]>, 32> {
    "use inline";
    return new LinearFifo2<Pinned<NetworkTask>, Lasting<(Pinned<NetworkTask> | null)[]>, 32>(
      /* buf */ new Array<Pinned<NetworkTask> | null>(32).fill(null),
      /* head */ 0,
      /* count */ 0,
      /* n */ 32,
    );
  }

  /** `init` for `.Static`. */
  static initWeakRef(): LinearFifo2<WeakRef, Lasting<(WeakRef | null)[]>, 16> {
    "use inline";
    return new LinearFifo2<WeakRef, Lasting<(WeakRef | null)[]>, 16>(
      /* buf */ new Array<WeakRef | null>(16).fill(null),
      /* head */ 0,
      /* count */ 0,
      /* n */ 16,
    );
  }

  bufLen<V>(this: Pinned<LinearFifo2<T_, Lasting<V[]>, U>>): usize {
    "use inline";
    return len<Lasting<V[]>>(this.buf, staticBuffer => staticBufferAsSlice(staticBuffer));
  }

  realign<V>(this: Pinned<LinearFifo2<T_, Lasting<V[]>, U>>): void {
    const bufLen = this.bufLen();
    if (bufLen - this.head >= this.count) {
      // this copy overlaps
      const { count, head } = this;
      const all: Lasting<V[]> = staticBufferAsMutSlice<V>(this.buf);
      copyOver(all, 0, subarray(all, head, head + count));
      this.head = 0;
      return;
    }
    const all: Lasting<V[]> = staticBufferAsMutSlice<V>(this.buf);
    rotate(all, 0, all.length, this.head);
    // set unused area to undefined
    this.head = 0;
  }

  /** Ensure that the buffer can fit at least `size` items */
  ensureTotalCapacity<V>(this: Pinned<LinearFifo2<T_, Lasting<V[]>, U>>, size: usize): void {
    if (this.bufLen() >= size) return;
    if (staticBufferDYNAMIC()) {
      this.realign();
      let newSize: usize;
      if (staticBufferPOWERSOFTWO(this.n)) {
        const checkedNextPower = checkedNextPowerOfTwoUsize(size);
        if (checkedNextPower === null) givenUp();
        newSize = checkedNextPower;
      } else {
        newSize = size;
      }
      const count = this.count;
      const old = allocSwap(this.buf, newSize);
      if (count > 0) {
        const new_ = staticBufferAsMutSlice(this.buf);
        // After realign(), head==0 so readableSlice(0) == old[0..count].
        copyOver(new_, 0, subarray(old, 0, count));
      }
      // `this.allocator.free(this.buf)` — `old` drops here.
      this.head = 0;
      return;
    }
    givenUp();
  }

  /** Makes sure at least `size` items are unused */
  ensureUnusedCapacity<V>(this: Pinned<LinearFifo2<T_, Lasting<V[]>, U>>, size: usize): void {
    if (this.writableLength() >= size) return;
    const total = checkedAddUsize(this.count, size);
    if (total === null) givenUp();
    this.ensureTotalCapacity(total);
  }

  /** Returns a writable slice from the 'read' end of the fifo */
  readableSliceMut(this: Pinned<LinearFifo2<WeakRef, Lasting<(WeakRef | null)[]>, U>>, offset: usize): Lasting<(WeakRef | null)[]> {
    if (offset > this.count) return [];
    const bufLen = this.bufLen();
    const { head, count } = this;
    const buf = staticBufferAsMutSlice(this.buf);
    let start: usize = head + offset;
    if (start >= bufLen) {
      start -= bufLen;
      return subarray(buf, start, start + (count - offset));
    }
    const end = Math.min(head + count, bufLen);
    return subarray(buf, start, end);
  }

  advanceHead<B_ extends Lasting<ItemOf<B_>[]>>(this: Pinned<LinearFifo2<T_, B_, U>>, count: usize): void {
    // set old range to undefined. Note: may be wrapped around
    // reshaped for borrowck — capture len, then re-borrow.
    let head: usize = this.head + count;
    if (staticBufferPOWERSOFTWO(16)) {
      // Note it is safe to do a wrapping subtract as
      // bitwise & with all 1s is a noop
      head = int(u64(head) & u64(wrappingSub(this.bufLen(), 1)) & 0x7fffffffffffn);
    } else {
      head %= this.bufLen();
    }
    this.head = head;
    this.count -= count;
  }

  advanceHeadMaybeNetworkTasks(this: Pinned<LinearFifo2<T_, Lasting<(T_ | null)[]>, U>>, count: usize): void {
    // set old range to undefined. Note: may be wrapped around
    // reshaped for borrowck — capture len, then re-borrow.
    let head: usize = this.head + count;
    if (staticBufferPOWERSOFTWO(32)) {
      // Note it is safe to do a wrapping subtract as
      // bitwise & with all 1s is a noop
      const more = wrappingSub(this.bufLen(), 1);
      head = int(u64(head) & u64(more) & 0x7fffffffffffn);
    } else {
      const more = this.bufLen();
      head %= more;
    }
    this.head = head;
    this.count -= count;
  }

  /** Read the next item from the fifo */
  readItem(this: Pinned<LinearFifo2<i32, Lasting<i32[]>, U>>): i32 | null {
    "use inline";
    if (this.count === 0) return null;
    const c = staticBufferAsSlice(this.buf)[this.head];
    this.advanceHead(1);
    return c;
  }

  /** Read the next item from the fifo */
  readItemNetworkTask(
    this: Pinned<LinearFifo2<Pinned<NetworkTask>, Lasting<(Pinned<NetworkTask> | null)[]>, U>>,
  ): Pinned<NetworkTask> | null {
    if (this.count === 0) return null;
    const c = staticBufferAsSlice(this.buf)[this.head]!;
    this.advanceHeadMaybeNetworkTasks(1);
    return c;
  }

  /** Read the next item from the fifo */
  readItemWeakRef(this: Pinned<LinearFifo2<WeakRef, Lasting<(WeakRef | null)[]>, U>>): WeakRef | null {
    "use inline";
    if (this.count === 0) return null;
    const c = staticBufferAsSlice(this.buf)[this.head]!;
    this.advanceHead(1);
    return c;
  }

  /** Returns number of items available in fifo */
  writableLength<V>(this: Pinned<LinearFifo2<T_, Lasting<V[]>, U>>): usize {
    return this.bufLen() - this.count;
  }

  /** Write a single item to the fifo */
  writeItem<T_ extends V, V>(this: Pinned<LinearFifo2<T_, Lasting<V[]>, U>>, item: T_): void {
    this.ensureUnusedCapacity(1);
    let tail: usize = this.head + this.count;
    if (staticBufferPOWERSOFTWO(16)) tail = int(u64(tail) & u64(this.bufLen() - 1) & 0x7fffffffffffn);
    else tail %= this.bufLen();
    const all = staticBufferAsMutSlice(this.buf);
    all[tail] = item;
    this.count++;
  }

  /** Write a single item to the fifo */
  writeItemNetworkTask(
    this: Pinned<LinearFifo2<Pinned<NetworkTask>, Lasting<(Pinned<NetworkTask> | null)[]>, U>>,
    networkTask: Pinned<NetworkTask>,
  ): void {
    this.ensureUnusedCapacity(1);
    let tail: usize = this.head + this.count;
    if (staticBufferPOWERSOFTWO(32)) {
      const more = this.bufLen() - 1;
      tail = int(u64(tail) & u64(more) & 0x7fffffffffffn);
    } else {
      const more = this.bufLen();
      tail %= more;
    }
    const all = staticBufferAsMutSlice(this.buf);
    all[tail] = networkTask;
    this.count++;
  }

  /** Discard first `count` items in the fifo */
  discard(this: Pinned<LinearFifo2<T_, B_, U>>, count: usize): void {
    this.advanceHead(count);
  }

  /** Make `count` items available before the current read location */
  rewind(this: Pinned<LinearFifo2<T_, Lasting<(T_ | null)[]>, U>>, count: usize): void {
    let head: usize = this.head + (this.bufLen() - count);
    if (staticBufferPOWERSOFTWO(16)) head = int(u64(head) & u64(this.bufLen() - 1) & 0x7fffffffffffn);
    else head %= this.bufLen();
    this.head = head;
    this.count += count;
  }

  /** Place data back into the read stream */
  unget(this: Pinned<LinearFifo2<WeakRef, Lasting<(WeakRef | null)[]>, U>>, src: Lasting<WeakRef[]>): void {
    this.ensureUnusedCapacity(src.length);
    this.rewind(src.length);
    const s = this.readableSliceMut(0);
    const n = Math.min(s.length, src.length);
    copyOver(s, 0, subarray(src, 0, n));
    const sliceLen = s.length;
    if (src.length > sliceLen) {
      const slice = this.readableSliceMut(sliceLen);
      copyOver(slice, 0, subarray(src, sliceLen));
    }
  }

  /**
   * Returns the item at `offset`.
   * Asserts offset is within bounds.
   */
  peekItem(this: Pinned<LinearFifo2<i32, Lasting<i32[]>, U>>, offset: usize): i32 {
    let index: usize = this.head + offset;
    if (staticBufferPOWERSOFTWO(16)) index = int(u64(index) & u64(this.bufLen() - 1) & 0x7fffffffffffn);
    else index %= this.bufLen();
    return staticBufferAsSlice<i32>(this.buf)[index];
  }

  /**
   * Returns the item at `offset`.
   * Asserts offset is within bounds.
   */
  peekItemWeakRef(this: Pinned<LinearFifo2<WeakRef, Lasting<(WeakRef | null)[]>, U>>, offset: usize): WeakRef {
    let index: usize = this.head + offset;
    if (staticBufferPOWERSOFTWO(16)) index = int(u64(index) & u64(this.bufLen() - 1) & 0x7fffffffffffn);
    else index %= this.bufLen();
    return staticBufferAsSlice<WeakRef | null>(this.buf)[index]!;
  }

  /** Remove one item at `offset` and MOVE all items after it up one. */
  orderedRemoveItem(this: Pinned<LinearFifo2<i32, Lasting<i32[]>, U>>, offset: usize): void {
    if (offset === 0) {
      this.discard(1);
      return;
    }
    const bufLen = this.bufLen();
    const { head, count } = this;
    if (bufLen - head >= count) {
      // If it doesnt overflow past the end, there is one copy to be done
      const buf = staticBufferAsMutSlice(this.buf);
      shiftDownOne(subarray(buf, head + offset));
    } else {
      let index: usize = head + offset;
      if (staticBufferPOWERSOFTWO(16)) index = int(u64(index) & u64(bufLen - 1) & 0x7fffffffffffn);
      else index %= bufLen;
      // Length of the wrapped prefix `buf[0..wrap_len)`. The readable
      // region is split into the tail `buf[head..buf_len)` and this
      // prefix; `wrap_len <= head` (since `count <= buf_len`) so the
      // prefix never overlaps the tail.
      const wrapLen = head + count - bufLen;
      const buf = staticBufferAsMutSlice(this.buf);
      if (index < head) {
        // If the item to remove is before the head, one slice is moved.
        shiftDownOne(subarray(buf, index, wrapLen));
      } else {
        // The items before and after the head have to be shifted
        const wrap = buf[0];
        shiftDownOne(subarray(buf, index));
        const by = bufLen - 1;
        buf[by] = wrap;
        shiftDownOne(subarray(buf, 0, wrapLen));
      }
    }
    this.count--;
  }

  /** Remove one item at `offset` and MOVE all items after it up one. */
  orderedRemoveItemWeakRef(this: Pinned<LinearFifo2<WeakRef, Lasting<(WeakRef | null)[]>, U>>, offset: usize): void {
    if (offset === 0) {
      this.discard(1);
      return;
    }
    const bufLen = this.bufLen();
    const { head, count } = this;
    if (bufLen - head >= count) {
      // If it doesnt overflow past the end, there is one copy to be done
      const buf = staticBufferAsMutSlice(this.buf);
      shiftDownOne(subarray(buf, head + offset));
    } else {
      let index: usize = head + offset;
      if (staticBufferPOWERSOFTWO(16)) index = int(u64(index) & u64(bufLen - 1) & 0x7fffffffffffn);
      else index %= bufLen;
      // Length of the wrapped prefix `buf[0..wrap_len)`. The readable
      // region is split into the tail `buf[head..buf_len)` and this
      // prefix; `wrap_len <= head` (since `count <= buf_len`) so the
      // prefix never overlaps the tail.
      const wrapLen = head + count - bufLen;
      const buf = staticBufferAsMutSlice(this.buf);
      if (index < head) {
        // If the item to remove is before the head, one slice is moved.
        shiftDownOne(subarray(buf, index, wrapLen));
      } else {
        // The items before and after the head have to be shifted
        const wrap = buf[0];
        shiftDownOne(subarray(buf, index));
        const by = bufLen - 1;
        buf[by] = wrap;
        shiftDownOne(subarray(buf, 0, wrapLen));
      }
    }
    this.count--;
  }
}

export function smallListDefault2<T_>(): Vec<T_> {
  "use inline";
  return new Vec<T_>(80);
}

export function smallListDefault<T_>(): Vec<T_> {
  return new Vec<T_>(64);
}

export function smallListClone(self: Pinned<Vec<Bytes>>): Vec<Bytes> {
  return self.clone();
}

export function smallListWithOne<T_>(val: T_): Vec<T_> {
  "use inline";
  const v = pinned(new Vec<T_>(64));
  v.push(val);
  return v.moved();
}

export function smallListInitCapacity_Animation1(capacity: u32): Records<Animation> {
  return roomyRecords<Animation>(capacity, 160);
}

export function smallListInitCapacity<T_>(capacity: u32): Vec<T_> {
  return roomy<T_>(capacity, 64);
}

export function smallListInitCapacity_Background1(capacity: u32): Records<Background> {
  return roomyRecords<Background>(capacity, 280);
}

export function smallListInitCapacity_BoxShadow1(capacity: u32): Records<BoxShadow> {
  return roomyRecords<BoxShadow>(capacity, 144);
}

export function smallListInitCapacity2<T_>(capacity: u32): Vec<T_> {
  return roomy<T_>(capacity, 80);
}

export function smallListInitCapacity_Mask1(capacity: u32): Records<Mask> {
  return roomyRecords<Mask>(capacity, 256);
}

export function smallListInitInlined(values: Lasting<Segment[]>): Vec<Segment> {
  return vecOf<Segment>(values.slice());
}

/**
 * Adopt a `Vec<T>` as the heap buffer
 * (O(1) header transfer; no element copy).
 */
export function smallListFromList<U extends ListLike<unknown>>(list: Pinned<U>): U {
  return list.moved();
}

/**
 * Returns `u32` (not `usize`); preserved so the ~300 call-site
 * integer arithmetic in `bun_css` stays unchanged. Inherent shadows the
 * `[T]::len()->usize` reachable via `Deref`.
 */
export function smallListLen<U extends ListLike<unknown>>(self: Pinned<U>): u32 {
  return self.length;
}

export function smallListIsEmpty<U extends ListLike<unknown>>(self: Pinned<U>): boolean {
  return self.length === 0;
}

export function smallListSlice<U extends ListLike<V>, V>(self: Pinned<U>): Lasting<V[]> {
  return self.all();
}

export function smallListSliceMut<U extends ListLike<V>, V>(self: Pinned<U>): Lasting<V[]> {
  return self.all();
}

export function smallListAt<T_, U extends ListLike<T_> = Vec<T_>>(self: Pinned<U>, idx: u32): T_ {
  return self.room[idx];
}

export function smallListMut(self: Pinned<Records<Background>>, idx: u32): Pinned<Background> {
  return self.room[idx];
}

export function smallListLast<T_, U extends ListLike<T_>>(self: Pinned<U>): T_ | null {
  "use inline";
  return self.length > 0 ? self.room[self.length - 1] : null;
}

export function smallListAppend<T_, U extends ListLike<T_> = Vec<T_>>(self: Pinned<U>, item: T_): void {
  self.push(item);
}

export function smallListAppendAssumeCapacity<T_, U extends ListLike<T_> = Vec<T_>>(self: Pinned<U>, item: T_): void {
  "use inline";
  // SmallVec v1 has no stable `push_unchecked`; the capacity check is a
  // single branch and `reserve` is amortised, so this is a no-op delta.
  self.push(item);
}

export function smallListAppendSlice(self: Pinned<Vec<Bytes>>, items: Lasting<Bytes[]>): void {
  "use inline";
  // SmallVec v1 `extendFromSlice` requires `T: Copy`; use the
  // cloning-iterator path so non-`Copy` element types (e.g. `CSSString`)
  // remain admissible.
  for (const item of items) self.push(item);
}

export function smallListInsert<T_>(self: Pinned<Vec<T_>>, index: u32, item: T_): void {
  self.insert(index, item);
}

export function smallListInsertSlice(self: Pinned<Vec<PropertyId>>, index: u32, items: Lasting<PropertyId[]>): void {
  "use inline";
  // SmallVec v1 `insert_from_slice` requires `T: Copy`; emulate with
  // `insert_many` (shifts the tail once, then writes the cloned items).
  self.splice(
    index,
    index,
    mappedList<PropertyId, PropertyId>(items, item => item),
  );
}

export function smallListPop<T_>(self: Pinned<Vec<T_>>): T_ | null {
  return self.length > 0 ? self.pop() : null;
}

export function smallListSwapRemove(self: Pinned<Records<LayerName>>, idx: u32): LayerName {
  return self.swapRemove(idx);
}

export function smallListClearRetainingCapacity<T_>(self: Pinned<Vec<T_>>): void {
  self.length = 0;
}

export function smallListReserve(self: Pinned<Vec<Pinned<GenericSelector>>>, additional: u32): void {
  self.reserve(additional);
}

export function smallListEnsureTotalCapacity<T_>(self: Pinned<Vec<T_>>, newCapacity: u32): void {
  "use inline";
  const cur = self.capacity();
  if (newCapacity > cur) self.reserve(newCapacity - cur);
}

export function smallListTruncate(self: Pinned<Vec<Bytes>>, newLen: u32): void {
  self.truncate(newLen);
}

export function smallListToOwnedSlice<T_>(self: Pinned<Vec<T_>>): Lasting<T_[]> {
  return self.all();
}

export function smallListAny<T_>(self: Pinned<Vec<T_>>, predicate: (a: T_) => boolean): boolean {
  "use inline";
  return self.all().some(x => predicate(x));
}

/**
 * Result of `HashMap.getOrPut` — the unordered map has no stable index
 * or key slot to hand out, so unlike `arrayHashMap::GetOrPutResult` this
 * only exposes `foundExisting` + `valuePtr`.
 */
export class GetOrPutResult<V, U> implements Value {
  constructor(
    readonly foundExisting: boolean,
    readonly valuePtr: U,
  ) {}
}

/**
 * Intrusive ref-counted slot allocated from a `HiveArray.Fallback` pool.
 * `pool` is a BACKREF (LIFETIMES.tsv class) — the pool strictly outlives
 * every `HiveRef` it hands out, so a raw pointer is the honest mapping.
 *
 * Prefer `HiveRefHandle` in new code; the raw `init`/`ref_`/`unref` family
 * remains for FFI ingress points that hold the slot as a `*mut HiveRef`.
 */
export class HiveRef implements Value {
  constructor(
    public refCount: u32,
    readonly value: Inline<Pinned<DeferredRequest>>,
  ) {}

  /**
   * Allocate a slot from `pool` (heap fallback when full) and initialize it
   * with `value` at refcount 1.
   */
  static init(value: Pinned<DeferredRequest>, pool: true | null): Pinned<HiveRef> | null {
    "use inline";
    return fallbackGetInit(new HiveRef(1, value.moved()));
  }

  ref(this: Pinned<HiveRef>): Pinned<HiveRef> {
    "use inline";
    this.refCount = (this.refCount + 1) >>> 0;
    return this;
  }
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListBuilderEntry implements Value {
  constructor(
    readonly tree: Inline<Pinned<Records<Tree>>>,
    readonly dependencies: Inline<Pinned<Vec<Pinned<Vec<u32>>>>>,
    public len: usize,
  ) {}

  moved(): MultiArrayListBuilderEntry {
    return new MultiArrayListBuilderEntry(this.tree.moved(), this.dependencies.moved(), this.len);
  }

  become(this: Pinned<MultiArrayListBuilderEntry>, other: MultiArrayListBuilderEntry): void {
    this.tree.become(other.tree);
    this.dependencies.become(other.dependencies);
    this.len = other.len;
  }
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListBundledAst implements Value {
  constructor(
    readonly approximateNewlineCount: Inline<Pinned<Vec<u32>>>,
    readonly nestedScopeSlotCounts: Inline<Pinned<Vec<Lasting<u32[]>>>>,
    readonly exportsKind: Inline<Pinned<Vec<ExportsKind>>>,
    /** Extension or package.json `"type"`, not syntax. `Esm` prints `__toESM(.., 1)`. */
    readonly moduleType: Inline<Pinned<Vec<ModuleType>>>,
    /**
     * These are stored at the AST level instead of on individual AST nodes so
     * they can be manipulated efficiently without a full AST traversal
     */
    readonly importRecords: Inline<Pinned<Vec<Pinned<Vec<Pinned<ImportRecord>>>>>>,
    readonly hashbang: Inline<Pinned<Vec<Bytes>>>,
    /** See `Ast.directives`. */
    readonly directives: Inline<Pinned<Vec<Lasting<Stmt[]>>>>,
    /** See `Ast.exportDefaultAliasOfImport`. */
    readonly exportDefaultAliasOfImport: Inline<Pinned<Vec<AstRef>>>,
    readonly parts: Inline<Pinned<Vec<Pinned<Vec<Pinned<Part>>>>>>,
    readonly urlForCss: Inline<Pinned<Vec<Bytes>>>,
    readonly symbols: Inline<Pinned<Vec<Pinned<Vec<Pinned<AstSymbol>>>>>>,
    readonly moduleScope: Inline<Pinned<Vec<Pinned<Scope>>>>,
    readonly charFreq: Inline<Pinned<Vec<Lasting<i32[]> | null>>>,
    readonly exportsRef: Inline<Pinned<Vec<AstRef>>>,
    readonly moduleRef: Inline<Pinned<Vec<AstRef>>>,
    readonly wrapperRef: Inline<Pinned<Vec<AstRef>>>,
    readonly topLevelAwaitKeyword: Inline<Pinned<Vec<Range>>>,
    readonly tlaCheck: Inline<Pinned<Vec<TlaCheck>>>,
    readonly namedImports: Inline<Pinned<Vec<Pinned<ArrayHashMap<AstRef, Pinned<NamedImport>>>>>>,
    readonly namedExports: Inline<Pinned<Vec<Pinned<StringArrayHashMap<NamedExport>>>>>,
    readonly exportStarImportRecords: Inline<Pinned<Vec<Pinned<Vec<u32>>>>>,
    readonly dynamicImportAliases: Inline<Pinned<Vec<Pinned<ArrayHashMap<u32, DynamicImportUse>>>>>,
    readonly topLevelSymbolsToParts: Inline<Pinned<Vec<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>>>>,
    readonly scopeUses: Inline<Pinned<Vec<ScopeUseList>>>,
    readonly commonjsNamedExports: Inline<Pinned<Vec<Pinned<StringArrayHashMap<Pinned<CommonJSNamedExport>>>>>>,
    readonly redirectImportRecordIndex: Inline<Pinned<Vec<u32>>>,
    /**
     * Only populated when bundling. When --server-components is passed, this
     * will be .browser when it is a client component, and the server's target
     * on the server.
     */
    readonly target: Inline<Pinned<Vec<Target>>>,
    readonly tsEnums: Inline<
      Pinned<
        Vec<Pinned<ArrayHashMap<AstRef, Pinned<StringHashMap<InlinedEnumValueDecoded, Vec<InlinedEnumValueDecoded>, typeof OfBytes3>>>>>
      >
    >,
    readonly flags: Inline<Pinned<Vec<BundlerBundledAstFlags>>>,
    public len: usize,
  ) {}

  become(this: Pinned<MultiArrayListBundledAst>, other: MultiArrayListBundledAst): void {
    this.approximateNewlineCount.become(other.approximateNewlineCount);
    this.nestedScopeSlotCounts.become(other.nestedScopeSlotCounts);
    this.exportsKind.become(other.exportsKind);
    this.moduleType.become(other.moduleType);
    this.importRecords.become(other.importRecords);
    this.hashbang.become(other.hashbang);
    this.directives.become(other.directives);
    this.exportDefaultAliasOfImport.become(other.exportDefaultAliasOfImport);
    this.parts.become(other.parts);
    this.urlForCss.become(other.urlForCss);
    this.symbols.become(other.symbols);
    this.moduleScope.become(other.moduleScope);
    this.charFreq.become(other.charFreq);
    this.exportsRef.become(other.exportsRef);
    this.moduleRef.become(other.moduleRef);
    this.wrapperRef.become(other.wrapperRef);
    this.topLevelAwaitKeyword.become(other.topLevelAwaitKeyword);
    this.tlaCheck.become(other.tlaCheck);
    this.namedImports.become(other.namedImports);
    this.namedExports.become(other.namedExports);
    this.exportStarImportRecords.become(other.exportStarImportRecords);
    this.dynamicImportAliases.become(other.dynamicImportAliases);
    this.topLevelSymbolsToParts.become(other.topLevelSymbolsToParts);
    this.scopeUses.become(other.scopeUses);
    this.commonjsNamedExports.become(other.commonjsNamedExports);
    this.redirectImportRecordIndex.become(other.redirectImportRecordIndex);
    this.target.become(other.target);
    this.tsEnums.become(other.tsEnums);
    this.flags.become(other.flags);
    this.len = other.len;
  }

  moved(): MultiArrayListBundledAst {
    return new MultiArrayListBundledAst(
      this.approximateNewlineCount.moved(),
      this.nestedScopeSlotCounts.moved(),
      this.exportsKind.moved(),
      this.moduleType.moved(),
      this.importRecords.moved(),
      this.hashbang.moved(),
      this.directives.moved(),
      this.exportDefaultAliasOfImport.moved(),
      this.parts.moved(),
      this.urlForCss.moved(),
      this.symbols.moved(),
      this.moduleScope.moved(),
      this.charFreq.moved(),
      this.exportsRef.moved(),
      this.moduleRef.moved(),
      this.wrapperRef.moved(),
      this.topLevelAwaitKeyword.moved(),
      this.tlaCheck.moved(),
      this.namedImports.moved(),
      this.namedExports.moved(),
      this.exportStarImportRecords.moved(),
      this.dynamicImportAliases.moved(),
      this.topLevelSymbolsToParts.moved(),
      this.scopeUses.moved(),
      this.commonjsNamedExports.moved(),
      this.redirectImportRecordIndex.moved(),
      this.target.moved(),
      this.tsEnums.moved(),
      this.flags.moved(),
      this.len,
    );
  }
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListCompileResultForSourceMap implements Value {
  constructor(
    readonly sourceMapChunk: Inline<Pinned<Vec<Pinned<Chunk>>>>,
    readonly generatedOffset: Inline<Pinned<Vec<LineColumnOffset>>>,
    readonly sourceIndex: Inline<Pinned<Vec<u32>>>,
    public len: usize,
  ) {}
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListDeclaredSymbolAstAlloc implements Value {
  constructor(
    readonly ref_: Inline<Pinned<Vec<AstRef>>>,
    readonly isTopLevel: Inline<Pinned<Vec<boolean>>>,
    public len: usize,
  ) {}

  moved(): MultiArrayListDeclaredSymbolAstAlloc {
    return new MultiArrayListDeclaredSymbolAstAlloc(this.ref_.moved(), this.isTopLevel.moved(), this.len);
  }

  become(this: Pinned<MultiArrayListDeclaredSymbolAstAlloc>, other: MultiArrayListDeclaredSymbolAstAlloc): void {
    this.ref_.become(other.ref_);
    this.isTopLevel.become(other.isTopLevel);
    this.len = other.len;
  }
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListEntryPointEntryPoint implements Value {
  constructor(
    readonly outputPath: Inline<Pinned<Vec<Bytes>>>,
    readonly sourceIndex: Inline<Pinned<Vec<u32>>>,
    public len: usize,
  ) {}

  moved(): MultiArrayListEntryPointEntryPoint {
    return new MultiArrayListEntryPointEntryPoint(this.outputPath.moved(), this.sourceIndex.moved(), this.len);
  }
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListGraphInputFile implements Value {
  constructor(
    readonly source: Inline<Pinned<Vec<Pinned<Source>>>>,
    readonly secondaryPath: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly loader: Inline<Pinned<Vec<Loader>>>,
    readonly sideEffects: Inline<Pinned<Vec<SideEffects>>>,
    readonly additionalFiles: Inline<Pinned<Vec<Pinned<Vec<AdditionalFile>>>>>,
    readonly uniqueKeyForAdditionalFile: Inline<Pinned<Vec<Bytes>>>,
    readonly contentHashForAdditionalFile: Inline<Pinned<Vec<u64>>>,
    readonly flags: Inline<Pinned<Buf>>,
    /** The loader part of this module's `PathToSourceIndexMap` key. See `ModuleMap`. */
    readonly keyLoader: Inline<Pinned<Vec<Loader | null>>>,
    public len: usize,
  ) {}

  moved(): MultiArrayListGraphInputFile {
    return new MultiArrayListGraphInputFile(
      this.source.moved(),
      this.secondaryPath.moved(),
      this.loader.moved(),
      this.sideEffects.moved(),
      this.additionalFiles.moved(),
      this.uniqueKeyForAdditionalFile.moved(),
      this.contentHashForAdditionalFile.moved(),
      this.flags.moved(),
      this.keyLoader.moved(),
      this.len,
    );
  }
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListHeaderEntry implements Value {
  constructor(
    readonly name: Inline<Pinned<Vec<StringPointer>>>,
    readonly value: Inline<Pinned<Vec<StringPointer>>>,
    public len: usize,
  ) {}

  moved(): MultiArrayListHeaderEntry {
    return new MultiArrayListHeaderEntry(this.name.moved(), this.value.moved(), this.len);
  }

  become(this: Pinned<MultiArrayListHeaderEntry>, other: MultiArrayListHeaderEntry): void {
    this.name.become(other.name);
    this.value.become(other.value);
    this.len = other.len;
  }
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListJSMeta implements Value {
  constructor(
    readonly probablyTypescriptType: Inline<Pinned<Vec<Pinned<ArrayHashMap<AstRef, true>>>>>,
    readonly importsToBind: Inline<Pinned<Vec<Pinned<ArrayHashMap<AstRef, ImportData>>>>>,
    readonly resolvedExports: Inline<Pinned<Vec<Pinned<StringArrayHashMap<Pinned<ExportData>>>>>>,
    readonly resolvedExportStar: Inline<Pinned<Vec<Pinned<ExportData>>>>,
    readonly sortedAndFilteredExportAliases: Inline<Pinned<Vec<Pinned<Vec<Bytes>>>>>,
    readonly topLevelSymbolToPartsOverlay: Inline<Pinned<Vec<Pinned<ArrayHashMap<AstRef, Pinned<Vec<u32>>>>>>>,
    readonly cjsExportCopies: Inline<Pinned<Vec<Pinned<Vec<AstRef>>>>>,
    readonly wrapperPartIndex: Inline<Pinned<Vec<Index>>>,
    readonly dynamicImportReferencedAliases: Inline<Pinned<Vec<DynamicImportReferencedAliases>>>,
    /**
     * The parameter of the setters on a lifted CommonJS module's namespace
     * object (`set: (value) => $foo = value`). `Ref.NONE` for other files.
     */
    readonly liftedSetterParam: Inline<Pinned<Vec<AstRef>>>,
    readonly flags: Inline<Pinned<Vec<Pinned<LinkerGraphFlags>>>>,
    public len: usize,
  ) {}

  moved(): MultiArrayListJSMeta {
    return new MultiArrayListJSMeta(
      this.probablyTypescriptType.moved(),
      this.importsToBind.moved(),
      this.resolvedExports.moved(),
      this.resolvedExportStar.moved(),
      this.sortedAndFilteredExportAliases.moved(),
      this.topLevelSymbolToPartsOverlay.moved(),
      this.cjsExportCopies.moved(),
      this.wrapperPartIndex.moved(),
      this.dynamicImportReferencedAliases.moved(),
      this.liftedSetterParam.moved(),
      this.flags.moved(),
      this.len,
    );
  }
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayList<T_> implements Value {
  constructor(
    readonly columnsForNonAscii: Inline<Pinned<Vec<Lasting<i32[]>>>>,
    /**
     * Byte offset of the first non-ASCII byte on this line, or `i32::MAX as u32`
     * when the line is entirely ASCII (so no `columnsForNonAscii` table exists).
     * The sentinel can't be `0` because a line can legitimately start with a
     * non-ASCII byte at offset 0. `i32::MAX` lets `addSourceMapping` skip the
     * `columnsForNonAscii` SoA load on the (overwhelmingly common) ASCII path
     * with a single column comparison.
     */
    readonly byteOffsetToFirstNonAscii: Inline<Pinned<Vec<u32>>>,
    readonly byteOffsetToStartOfLine: Inline<Pinned<Vec<u32>>>,
    public len: usize,
  ) {}

  moved(): MultiArrayList<T_> {
    return new MultiArrayList<T_>(
      this.columnsForNonAscii.moved(),
      this.byteOffsetToFirstNonAscii.moved(),
      this.byteOffsetToStartOfLine.moved(),
      this.len,
    );
  }

  become(this: Pinned<MultiArrayList<T_>>, other: MultiArrayList<T_>): void {
    this.columnsForNonAscii.become(other.columnsForNonAscii);
    this.byteOffsetToFirstNonAscii.become(other.byteOffsetToFirstNonAscii);
    this.byteOffsetToStartOfLine.become(other.byteOffsetToStartOfLine);
    this.len = other.len;
  }

  static default(): Pinned<MultiArrayList<LineOffsetTable>> {
    "use inline";
    return new MultiArrayList<LineOffsetTable>(
      /* columnsForNonAscii */ new Vec<Lasting<i32[]>>(),
      /* byteOffsetToFirstNonAscii */ new Vec<u32>(),
      /* byteOffsetToStartOfLine */ new Vec<u32>(),
      /* len */ 0,
    );
  }
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListLinkerGraphFile implements Value {
  constructor(
    readonly entryBits: Inline<Pinned<Vec<AutoBitSet>>>,
    /**
     * This file is an entry point if and only if this is not ".none".
     * Note that dynamically-imported files are allowed to also be specified by
     * the user as top-level entry points, so some dynamically-imported files
     * may be ".user_specified" instead of ".dynamic_import".
     */
    readonly entryPointKind: Inline<Pinned<Vec<Kind>>>,
    /**
     * If "entry_point_kind" is not ".none", this is the index of the
     * corresponding entry point chunk.
     *
     * This is also initialized for files that are a SCB's generated
     * reference, pointing to its destination. This forms a lookup map from
     * a Source.Index to its output path inb reakOutputIntoPieces
     */
    readonly entryPointChunkIndex: Inline<Pinned<Vec<u32>>>,
    readonly lineOffsetTable: Inline<Pinned<Vec<Pinned<MultiArrayList<LineOffsetTable>>>>>,
    readonly quotedSourceContents: Inline<Pinned<Vec<Pinned<Buf> | null>>>,
    public len: usize,
  ) {}

  moved(): MultiArrayListLinkerGraphFile {
    return new MultiArrayListLinkerGraphFile(
      this.entryBits.moved(),
      this.entryPointKind.moved(),
      this.entryPointChunkIndex.moved(),
      this.lineOffsetTable.moved(),
      this.quotedSourceContents.moved(),
      this.len,
    );
  }
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListMappingMapping implements Value {
  constructor(
    readonly generated: Inline<Pinned<Vec<LineColumnOffset>>>,
    readonly original: Inline<Pinned<Vec<LineColumnOffset>>>,
    readonly sourceIndex: Inline<Pinned<Vec<i32>>>,
    readonly nameIndex: Inline<Pinned<Vec<i32>>>,
    public len: usize,
  ) {}
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListMappingWithoutName implements Value {
  constructor(
    readonly generated: Inline<Pinned<Vec<LineColumnOffset>>>,
    readonly original: Inline<Pinned<Vec<LineColumnOffset>>>,
    readonly sourceIndex: Inline<Pinned<Vec<i32>>>,
    public len: usize,
  ) {}
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListNodeNode implements Value {
  constructor(
    readonly depId: Inline<Pinned<Vec<u32>>>,
    readonly pkgId: Inline<Pinned<Vec<u32>>>,
    readonly parentId: Inline<Pinned<Vec<u32>>>,
    readonly dependencies: Inline<Pinned<Vec<Pinned<Vec<Ids>>>>>,
    readonly peers: Inline<Pinned<Vec<Pinned<OrderedArraySet<TransitivePeer>>>>>,
    readonly nodes: Inline<Pinned<Vec<Pinned<Vec<u32>>>>>,
    public len: usize,
  ) {}
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayList2<T_, U extends ListLike<unknown>> implements Value {
  constructor(
    readonly name: Inline<Pinned<Vec<SemverStringString>>>,
    readonly nameHash: Inline<Pinned<Vec<u64>>>,
    /**
     * How this package has been resolved
     * When .tag is uninitialized, that means the package is not resolved yet.
     */
    readonly resolution: Inline<Pinned<U>>,
    /**
     * dependencies & resolutions must be the same length
     * resolutions[i] is the resolved package ID for dependencies[i]
     * if resolutions[i] is an invalid package ID, then dependencies[i] is not resolved
     */
    readonly dependencies: Inline<Pinned<Vec<ExternalSlice<Pinned<Dependency>>>>>,
    /**
     * The resolved package IDs for this package's dependencies. Instead of storing this
     * on the `Dependency` struct within `.dependencies`, it is stored on the package itself
     * so we can access it faster.
     *
     * Each index in this array corresponds to the same index in dependencies.
     * Each value in this array corresponds to the resolved package ID for that dependency.
     *
     * So this is how you say "what package ID for lodash does this package actually resolve to?"
     *
     * By default, the underlying buffer is filled with "invalid_id" to indicate this package ID
     * was not resolved
     */
    readonly resolutions: Inline<Pinned<Vec<ExternalSlice<u32>>>>,
    readonly meta: Inline<Pinned<Vec<Pinned<Meta>>>>,
    readonly bin: Inline<Pinned<Vec<Bin>>>,
    /**
     * If any of these scripts run, they will run in order:
     * 1. preinstall
     * 2. install
     * 3. postinstall
     * 4. preprepare
     * 5. prepare
     * 6. postprepare
     */
    readonly scripts: Inline<Pinned<Vec<Scripts>>>,
    public len: usize,
  ) {}

  become(this: Pinned<MultiArrayList2<T_, U>>, other: MultiArrayList2<T_, U>): void {
    this.name.become(other.name);
    this.nameHash.become(other.nameHash);
    this.resolution.become(other.resolution);
    this.dependencies.become(other.dependencies);
    this.resolutions.become(other.resolutions);
    this.meta.become(other.meta);
    this.bin.become(other.bin);
    this.scripts.become(other.scripts);
    this.len = other.len;
  }

  moved(): MultiArrayList2<T_, U> {
    return new MultiArrayList2<T_, U>(
      this.name.moved(),
      this.nameHash.moved(),
      this.resolution.moved(),
      this.dependencies.moved(),
      this.resolutions.moved(),
      this.meta.moved(),
      this.bin.moved(),
      this.scripts.moved(),
      this.len,
    );
  }
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListServerComponentBoundary implements Value {
  constructor(
    readonly useDirective: Inline<Pinned<Vec<UseDirective>>>,
    /** The index of the original file. */
    readonly sourceIndex: Inline<Pinned<Vec<u32>>>,
    /**
     * Index to the file imported on the opposite platform, which is
     * generated by the bundler. For client components, this is the
     * server's code. For server actions, this is the client's code.
     */
    readonly referenceSourceIndex: Inline<Pinned<Vec<u32>>>,
    /**
     * When `bake.Framework.ServerComponents.separateSsrGraph` is enabled this
     * points to the separated module. When the SSR graph is not separate, this is
     * equal to `referenceSourceIndex`
     */
    readonly ssrSourceIndex: Inline<Pinned<Vec<u32>>>,
    public len: usize,
  ) {}

  moved(): MultiArrayListServerComponentBoundary {
    return new MultiArrayListServerComponentBoundary(
      this.useDirective.moved(),
      this.sourceIndex.moved(),
      this.referenceSourceIndex.moved(),
      this.ssrSourceIndex.moved(),
      this.len,
    );
  }
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListStoreEntryEntry implements Value {
  constructor(
    readonly nodeId: Inline<Pinned<Vec<u32>>>,
    readonly dependencies: Inline<Pinned<Vec<Pinned<OrderedArraySet<DependenciesItem>>>>>,
    readonly parents: Inline<Pinned<Vec<Pinned<Vec<u32>>>>>,
    readonly step: Inline<Pinned<Vec<u32>>>,
    readonly hoisted: Inline<Pinned<Vec<boolean>>>,
    /**
     * It only exists inside the packages that declare it, so it has no store directory, task
     * or hoist slot.
     */
    readonly nestedFolder: Inline<Pinned<Vec<boolean>>>,
    /**
     * For a `file:` or URL tarball, this also covers the pinned integrity. Without peers, it's
     * the integrity's first 8 bytes.
     */
    readonly peerHash: Inline<Pinned<Vec<PeerHash>>>,
    /**
     * Content hash of (package + sorted resolved dependency global-store keys),
     * used to key the global virtual store at `<cache>/links/<storepath>-<entry_hash>/`.
     * Two projects that resolve the same package to the same dependency closure
     * share one global-store entry; if a transitive dep version differs, the
     * hash differs and a new global-store entry is created. Computed after the
     * store is built (see `computeEntryHashes`). 0 means "do not use global store"
     * (root, workspace, folder, symlink, patched).
     */
    readonly entryHash: Inline<Pinned<Vec<u64>>>,
    public len: usize,
  ) {}
}

/**
 * Struct-of-arrays list. See module docs.
 *
 * `T` must be a struct. The tag of an enum is not a field, so it would never
 * be stored, and only one field of a union holds a value.
 *
 * ```compile_fail,E0080
 * #[repr(u8)]
 * enum Tagged {
 *     Only { x: u32 },
 * }
 * let mut list = bun_collections::MultiArrayList::<Tagged>::default();
 * list.append(Tagged::Only { x: 1 }).unwrap();
 * ```
 *
 * ```compile_fail,E0080
 * union Either {
 *     x: u32,
 *     nothing: (),
 * }
 * let mut list = bun_collections::MultiArrayList::<Either>::default();
 * list.append(Either { nothing: () }).unwrap();
 * ```
 */
export class MultiArrayListWatchItem implements Value {
  constructor(
    readonly filePath: Inline<Pinned<Vec<Cow<Bytes, Pinned<Buf>>>>>,
    readonly hash: Inline<Pinned<Vec<u32>>>,
    /** Closing it ends a kqueue watch. */
    readonly file: Inline<Pinned<Vec<Pinned<CloseOnDrop> | null>>>,
    readonly parentHash: Inline<Pinned<Vec<u32>>>,
    readonly kind: Inline<Pinned<Vec<WatchItemKind>>>,
    readonly eventlistIndex: Inline<Pinned<Vec<i32>>>,
    public len: usize,
  ) {}

  moved(): MultiArrayListWatchItem {
    return new MultiArrayListWatchItem(
      this.filePath.moved(),
      this.hash.moved(),
      this.file.moved(),
      this.parentHash.moved(),
      this.kind.moved(),
      this.eventlistIndex.moved(),
      this.len,
    );
  }
}

/**
 * Owning handle to a refcounted `HiveRef` pool slot. `Clone` increments,
 * `Drop` decrements and recycles when the count hits zero.
 */
export class HiveRefHandle implements Value {
  constructor(readonly ptr: Pinned<HiveRef>) {}

  /**
   * The one place the type-level invariant is asserted: a handle exists
   * ⇒ `ref_count >= 1` ⇒ the slot is live and initialized. `Deref`/`Clone`
   * route through here so they're plain safe code.
   */
  slot(): Pinned<HiveRef> {
    return this.ptr;
  }

  /** Allocate a slot from `pool` with refcount 1. */
  static new(value: Pinned<DeferredRequest>, pool: true | null): HiveRefHandle {
    "use inline";
    const ptr = HiveRef.init(value, pool);
    return new HiveRefHandle(ptr!);
  }

  /** Raw pointer for FFI/intrusive use. Does not affect the refcount. */
  asPtr(): Pinned<HiveRef> | null {
    return this.ptr;
  }

  clone(): HiveRefHandle {
    "use inline";
    this.slot().ref();
    return new HiveRefHandle(this.ptr);
  }
}

export function dynamicBufferU32AsSliceLinearFifoBuffer2(self: Lasting<u32[]>): Lasting<u32[]> {
  return dynamicBufferAsSlice<u32>(self);
}

export function dynamicBufferFillItemAsSliceLinearFifoBuffer2(self: Lasting<FillItem[]>): Lasting<FillItem[]> {
  return dynamicBufferAsSlice<FillItem>(self);
}

export function dynamicBufferQueuedEntryAsSliceLinearFifoBuffer2(self: Lasting<QueuedEntry[]>): Lasting<QueuedEntry[]> {
  return dynamicBufferAsSlice<QueuedEntry>(self);
}

export function dynamicBufferQueuedRowsAsSliceLinearFifoBuffer2(self: Lasting<QueuedRows[]>): Lasting<QueuedRows[]> {
  return dynamicBufferAsSlice<QueuedRows>(self);
}

export function dynamicBufferTaskAsSliceLinearFifoBuffer2(self: Lasting<((() => void) | null)[]>): Lasting<((() => void) | null)[]> {
  "use inline";
  return dynamicBufferAsSlice<(() => void) | null>(self);
}
