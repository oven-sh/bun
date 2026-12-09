"use on demand";
import { Buf, indexOfChar, utf8Of, zeros } from "../../rust/buf.ts";
import { type Bytes, kept, lower } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { type Aim, ToRef, aim, aimed, boxed } from "../../rust/pointers.ts";
import { Records, roomyRecords } from "../../rust/records.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { addressOfBytes, bitOf, storeLatin1, u64 } from "dough";
import type { NamespaceAlias } from "../ast/g.ts";
import { copied64I32 } from "../common/members.ts";
import { isSliceInBufferT } from "../model/alloc.ts";
import { Write } from "../model/core/fmt.ts";
import type { FxHasher } from "../model/rustc-hash.ts";
import type { DependencyPathEntry, Place } from "../react-compiler/hir/index.ts";
import type { Class } from "../sema/hir.ts";
import type { Prop } from "../sema/types.ts";

class DiscardingAsWrite_2 extends Write {
  constructor(readonly it: Aim<usize>) {
    super();
  }

  writeStr(a: string): true | null {
    const lent = new Ref<usize>(aimed(this.it));
    const result = discardingWriteStr(lent, a);
    aim<usize>(this.it, lent.value);
    return result;
  }

  writeChar(a: u32): true | null {
    const lent = new Ref<usize>(aimed(this.it));
    const result = discardingWriteStr(lent, utf8Of(a));
    aim<usize>(this.it, lent.value);
    return result;
  }

  writeFmt(a: string): true | null {
    const lent = new Ref<usize>(aimed(this.it));
    const result = discardingWriteStr(lent, a);
    aim<usize>(this.it, lent.value);
    return result;
  }
}

export class SliceCursorAsWrite_2 extends Write {
  constructor(readonly it: Pinned<SliceCursor>) {
    super();
  }

  writeStr(a: string): true | null {
    return this.it.writeStr(a);
  }

  writeChar(a: u32): true | null {
    return this.it.writeStr(utf8Of(a));
  }

  writeFmt(a: string): true | null {
    return this.it.writeStr(a);
  }
}

export function bssAppendableTotalLen<T extends BSSAppendable>(self: T): usize {
  "use inline";
  if (self instanceof Uint8Array) return lowerCaseTotalLen(self);
  if (Array.isArray(self)) return u8ssTotalLen(self);
  unreachable();
}

export type BSSAppendable = Bytes | Lasting<Bytes[]>;

/**
 * Re-tag an `ArenaVec`'s allocator handle to `dst` without copying data.
 *
 * Sound because `<&MimallocArena as Allocator>` is heap-agnostic on the
 * existing buffer:
 * - `deallocate` → `mi_free(ptr)`: looks up the owning heap from the pointer's
 *   page metadata; works from any thread on any heap's allocation.
 * - `grow`/`shrink` → `mi_heap_realloc_aligned(dst, ptr, ..)`: returns `ptr`
 *   in-place if it fits (read-only `mi_usable_size`), else allocs on `dst`,
 *   `memcpy`s, then `mi_free(ptr)`.
 *
 * The original arena is never `mi_heap_malloc`-ed from again via this `Vec`,
 * so the `MimallocArena` single-thread-alloc contract is preserved.
 */
export function transferArena<T_>(v: Pinned<Vec<T_>>): void {
  "use inline";
}

/** `bun.use_mimalloc` — false under ASAN, where the global allocator is `std::alloc::System`. */
export const USE_MIMALLOC: boolean = true;

export function arenaBoxNewIn<T_>(value: T_): T_ {
  return value;
}

/** No block. */
export function arenaBoxEmpty<T_>(): Lasting<T_[]> {
  "use inline";
  // A zero-sized value is not allocated.
  return [];
}

/** One block of exactly the size of `items`, or none if there are none. */
export function arenaBoxCopyFromSliceIn<T_>(items: Lasting<T_[]>): Lasting<T_[]> {
  "use inline";
  const list = pinned(roomy<T_>(items.length));
  list.add(items);
  return list.all();
}

/** One block of exactly the size of `items`, or none if there are none. */
export function arenaBoxCopyFromSliceIn2(items: Bytes): Bytes {
  "use inline";
  const list = pinned(new Buf(items.length));
  list.add(items);
  return list.bytes();
}

/** One block of exactly the size of `items`, or none if there are none. */
export function arenaBoxCopyFromSliceIn_HirClass(items: Lasting<Class[]>): Lasting<Class[]> {
  "use inline";
  const list = pinned(roomyRecords<Class>(items.length));
  for (const item of items) list.push(item.copy());
  return list.all();
}

/**
 * If the iterator reports its exact length, one block of exactly that
 * size. Otherwise the block is resized at the end.
 */
export function arenaBoxFromIterIn(items: Pinned<Vec<Pinned<Prop>>>): Lasting<Pinned<Prop>[]> {
  "use inline";
  const all = items.all();
  const count = all.length;
  const list = pinned(roomy<Pinned<Prop>>(count));
  list.add(all);
  return list.all();
}

/** The block is resized if the vector has spare capacity. */
export function arenaBoxFrom_134<T_>(list: Pinned<Vec<T_>>): Lasting<T_[]> {
  return list.all();
}

/**
 * `"\\"` on Windows, `"/"` elsewhere.
 * Canonical tier-0 definition; re-exported by `SEP_STR`.
 */
export const SEP_STR: string = "/";

/**
 * `b'\\'` on Windows, `b'/'` elsewhere.
 * Canonical tier-0 definition; re-exported by `SEP` / `SEP`.
 */
export const SEP: u8 = 47;

/** Canonical tier-0 definition; re-exported by `trimRight`. */
export function trimRight(s: Bytes, chars: Bytes): Bytes {
  "use inline";
  let end: usize = s.length;
  while (end > 0 && indexOfChar(chars, s[end - 1]) !== null) end--;
  return s.subarray(0, end);
}

export function arenaBoxHash<T_>(arenaBox: T_, state: Pinned<FxHasher>, hash: (self: T_, other: Pinned<FxHasher>) => void): void {
  "use inline";
  hash(arenaBox, state);
}

/** Canonical tier-0 definition; re-exported by `trimLeft`. */
export function trimLeft(s: Bytes, chars: Bytes): Bytes {
  "use inline";
  let begin2: usize = 0;
  while (begin2 < s.length && indexOfChar(chars, s[begin2]) !== null) begin2++;
  return s.subarray(begin2);
}

/**
 * Strip `chars` from both ends.
 * Canonical tier-0 definition; re-exported by `trim`.
 */
export function trim(s: Bytes, chars: Bytes): Bytes {
  return trimRight(trimLeft(s, chars), chars);
}

/**
 * ASCII-lowercase
 * `in_` into `out` (which must be at least `in_.len()`), returning the
 * written prefix. Memcpy-runs + per-uppercase-byte fixup; identical output
 * to a byte-at-a-time `to_ascii_lowercase` zip.
 */
export function copyLowercase(in_: Bytes, out: Bytes): Bytes {
  let inSlice = in_;
  let outOff: usize = 0;
  outer: for (;;) {
    for (let i = 0; i < inSlice.length; i++) {
      const c = inSlice[i];
      if (c >= 65 && c <= 90) {
        out.set(inSlice.subarray(0, i), outOff);
        out[outOff + i] = lower(c);
        const end = i + 1;
        inSlice = inSlice.subarray(end);
        outOff += end;
        continue outer;
      }
    }
    out.set(inSlice, outOff);
    break;
  }
  return out.subarray(0, in_.length);
}

export function babyVecHash<T_>(
  self: Pinned<Vec<T_>>,
  state: Pinned<FxHasher>,
  hash: (indexInfo: T_, state: Pinned<FxHasher>) => void,
): void {
  "use inline";
  state.writeUsize(self.length);
  for (const item of self.all()) hash(item, state);
}

/**
 * Lowercase `input` into a fresh `[u8; N]` stack buffer, returning
 * `Some((buf, input.len()))` or `null` if `input.len() > N`. The unused tail
 * of `buf` is zero-filled. Covers the ubiquitous "lowercase a short key into
 * a stack buffer, then look it up in a length-gated map" pattern.
 */
export function asciiLowercaseBuf(input: Bytes): [Bytes, usize] | null {
  "use inline";
  if (input.length > 12) return null;
  const buf = zeros(12);
  copyLowercase(input, buf.subarray(0, input.length));
  return [kept(buf), input.length];
}

/**
 * Lowercase `input` into a fresh `[u8; N]` stack buffer, returning
 * `Some((buf, input.len()))` or `null` if `input.len() > N`. The unused tail
 * of `buf` is zero-filled. Covers the ubiquitous "lowercase a short key into
 * a stack buffer, then look it up in a length-gated map" pattern.
 */
export function asciiLowercaseBuf_5(input: Bytes): [Bytes, usize] | null {
  "use inline";
  if (input.length > 5) return null;
  const buf = zeros(5);
  copyLowercase(input, buf.subarray(0, input.length));
  return [kept(buf), input.length];
}

/**
 * Number of bytes the formatted args would produce.
 *
 * Drives a discarding `fmt::Write` that only sums `s.len()` — no allocation,
 * no UTF-8 validation beyond what the formatter already did. Lives here in
 * T0 so higher tiers (`count` re-exports this) and `bun_alloc`
 * itself can share the single implementation.
 */
export function fmtCount(args: string): usize {
  "use inline";
  const w: Gc<Ref<usize>> = new Ref<usize>(0);
  // Infallible: our `writeStr` never errors.
  new DiscardingAsWrite_2(new ToRef<usize>(w)).writeStr(args);
  return w.value;
}

type Discarding = usize;

function discardingWriteStr(self: Ref<Discarding>, s: string): true | null {
  "use inline";
  self.value += s.length;
  return true;
}

/**
 * `core::fmt::Write` adapter over a borrowed `&mut [u8]` — the engine behind
 * `bufPrint` / `bufPrintLen` (and `bufPrintZ`).
 *
 * Lives at T0 so `bun_alloc` itself can use it (`BSSStringListPtr::print`); T1
 * `fmt` re-exports it and adds an `io::Write` impl for write-only
 * sites.
 */
export class SliceCursor implements Value {
  constructor(
    public buf: Bytes,
    public at: usize,
  ) {}

  static new(buf: Bytes): Pinned<SliceCursor> {
    return new SliceCursor(buf, 0);
  }

  writeStr(this: Pinned<SliceCursor>, s: string): true | null {
    "use inline";
    const end = this.at + s.length;
    if (end > this.buf.length) return null;
    storeLatin1(this.buf, this.at, s);
    this.at = end;
    return true;
  }
}

/** See `AstBox` for the drop-safety contract. */
export function astBox<T_>(value: T_): T_ {
  return value;
}

/** See `AstBox` for the drop-safety contract. */
export function astBox_CharFreq(value: Lasting<i32[]>): Lasting<i32[]> {
  return copied64I32(value);
}

/** See `AstBox` for the drop-safety contract. */
export function astBox_NamespaceAlias(value: NamespaceAlias): Gc<Ref<NamespaceAlias>> {
  return boxed<NamespaceAlias>(value);
}

/**
 * Render the formatted args into `buf`, returning the written sub-slice.
 * Fails (`fmt::Error`) when `buf` is too short.
 */
export function bufPrint(buf: Bytes, args: string): Bytes | null {
  const c: Gc<Ref<Pinned<SliceCursor>>> = new Ref<Pinned<SliceCursor>>(new SliceCursor(buf, 0));
  const writeStr: true | null = new SliceCursorAsWrite_2(c.value).writeStr(args);
  if (writeStr === null) return null;
  const len = c.value.at;
  return c.value.buf.subarray(0, len);
}

/** `bufPrint` returning only the byte count. */
export function bufPrintLen(buf: Bytes, args: string): usize | null {
  "use inline";
  const c = pinned(new SliceCursor(buf, 0));
  const writeStr: true | null = new SliceCursorAsWrite_2(c).writeStr(args);
  if (writeStr === null) return null;
  return c.at;
}

export function allocErrorFmt(f: Formatter): true | null {
  "use inline";
  f.add("OutOfMemory");
  return true;
}

/** `Vec.new()` parity. `const` so it is usable in `Default` impls. */
export function astAllocVec<T_>(): Vec<T_> {
  return new Vec<T_>();
}

/** `Vec.new()` parity. `const` so it is usable in `Default` impls. */
export function astAllocVec2<T_ extends { moved(): T_; become(other: T_): void }>(): Records<Inline<T_>> {
  return new Records<Inline<T_>>();
}

/** `Vec.new()` parity. `const` so it is usable in `Default` impls. */
export function astAllocVec_U8(): Buf {
  return new Buf();
}

/** `Vec.withCapacity` parity. */
export function astAllocVecWithCapacity<T_>(cap: usize): Vec<T_> {
  return roomy<T_>(cap);
}

/** `Vec.withCapacity` parity. */
export function astAllocVecWithCapacity_HirPlace(cap: usize): Records<Place> {
  return roomyRecords<Place>(cap);
}

/** `Vec.withCapacity` parity. */
export function astAllocVecWithCapacity_U8(cap: usize): Buf {
  return new Buf(cap);
}

/** `<[T]>::to_vec` parity. */
export function astAllocVecFromSlice_DependencyPathEntry(items: Lasting<DependencyPathEntry[]>): Records<DependencyPathEntry> {
  "use inline";
  const v = pinned(roomyRecords<DependencyPathEntry>(items.length));
  for (const item of items) v.push(item.clone());
  return v.moved();
}

/** `<[T]>::to_vec` parity. */
export function astAllocVecFromSlice<T_>(items: Lasting<T_[]>): Vec<T_> {
  "use inline";
  const v = pinned(roomy<T_>(items.length));
  v.add(items);
  return v.moved();
}

/** `<[T]>::to_vec` parity. */
export function astAllocVecFromSlice_U8(items: Bytes): Buf {
  "use inline";
  const v = pinned(new Buf(items.length));
  v.add(items);
  return v.moved();
}

/**
 * `core::mem::take` for `AstVec` (whose `Default` impl is blocked by
 * orphan rules). Replaces `*v` with an empty vec and returns the old
 * contents.
 */
export function astAllocTake<T_>(v: Pinned<Vec<T_>>): Vec<T_> {
  "use inline";
  return v.taken().moved();
}

/**
 * `core::mem::take` for `AstVec` (whose `Default` impl is blocked by
 * orphan rules). Replaces `*v` with an empty vec and returns the old
 * contents.
 */
export function astAllocTake2<T_ extends { moved(): T_; become(other: T_): void }>(v: Pinned<Records<Inline<T_>>>): Records<Inline<T_>> {
  "use inline";
  return v.taken().moved();
}

/**
 * Checks if a slice's pointer is contained within another slice.
 * If you need to make this generic, use `isSliceInBufferT`.
 */
export function isSliceInBuffer(slice: Bytes, buffer: Bytes): boolean {
  return isSliceInBufferT(slice, buffer);
}

/** Returns `[offset, len]` if `slice` lies within `buffer`, else `null`. */
export function rangeOfSliceInBuffer(slice: Bytes, buffer: Bytes): [u32, u32] | null {
  "use inline";
  if (!isSliceInBuffer(slice, buffer)) return null;
  const r = Math.max(addressOfBytes(slice) - addressOfBytes(buffer), 0) >>> 0;
  const sliceR = slice.length >>> 0;
  return [r, sliceR];
}

/**
 * Zeros
 * `bytes` in a way the optimizer cannot elide. `fill` on bytes is a bulk
 * `writeBytes` (lowers to `memset`) instead of a per-byte volatile loop so
 * debug builds don't pay O(len) iteration overhead — the SSLConfig leak test
 * secure-zeros ~300 MiB of cert material across 1200 iterations and the
 * per-byte loop alone took ~3 s in debug. `black_box` on the pointer after
 * the memset forces the compiler to assume the zeroed region is observed,
 * preventing dead-store elimination in release builds.
 */
export function secureZero(bytes: Bytes): void {
  "use inline";
  // Treat the pointer as escaped so the preceding stores cannot be eliminated.
  bytes.fill(0);
}

export type IndexType = u32;

export function newIndexType(index: u32, isOverflow: boolean): IndexType {
  "use inline";
  return ((index & 0x7fffffff) | (bitOf(isOverflow) << 31)) >>> 0;
}

export function indexTypeIndex(self: IndexType): u32 {
  return self & 0x7fffffff;
}

export const NOT_FOUND: IndexType = 0x7fffffff;

export const UNASSIGNED: IndexType = 0x7ffffffe;

export const enum ItemStatus {
  Unknown,
  Exists,
  NotFound,
}

export class Result implements Value {
  constructor(
    readonly hash: u64,
    readonly index: IndexType,
    readonly status: ItemStatus,
  ) {}

  withIndex(value: IndexType): Result {
    "use inline";
    return new Result(this.hash, value, this.status);
  }

  hasCheckedIfExists(): boolean {
    "use inline";
    return indexTypeIndex(this.index) !== indexTypeIndex(UNASSIGNED);
  }
}

function lowerCaseTotalLen(self: Bytes): usize {
  return self.length;
}

export function lowerCaseCopyInto(self: Bytes, dst: Bytes): void {
  copyLowercase(self, dst);
}

export function u8sCopyInto(self: Bytes, dst: Bytes): void {
  dst.set(self);
}

function u8ssTotalLen(self: Lasting<Bytes[]>): usize {
  "use inline";
  let sum: usize = 0;
  for (const item of self) sum += item.length;
  return sum;
}

export function u8ssCopyInto(self: Lasting<Bytes[]>, dst: Bytes): void {
  "use inline";
  let remainder = dst;
  for (const val of self) {
    remainder.set(val);
    remainder = remainder.subarray(val.length);
  }
}
