"use dough";
import { alsoShared, atomicLoad, check, compareExchange, EMPTY, hasRoomFor, int, isInt32, isShared, sharedBytes, sharedInPlace, store64, tooLong, u64, utf8Length, weak } from "dough";
import { applyDesc, Desc, Has, JSBigInt, JSObject, Loose, keyOfInt, missing, O, P, Prop, Realm, realm, Shape } from "./index.ts";
import { breakPromise, dropPlaitsOn, epochs, MOVED, noteUnusual, loadElem, storeElem, symIterator, throwRange, throwType, toBigInt, toNumber } from "./index.ts";
import type { JS, Key } from "./index.ts";

export const MAX_BYTE_LENGTH = 4294967296;
export const MAX_LIST_LENGTH = 1 << 28;
export type Size = Int<0, 4294967296>;
/** -1 stands for all there is. */
export type SizeOrAll = Int<-1, 4294967296>;

function expectRoom(bytes: number): void {
  "use noinline";
  if (bytes > MAX_BYTE_LENGTH || !hasRoomFor(bytes)) throwRange("Out of memory");
}

/** To be asked before that many bytes are allocated. */
export function byteCount(n: number): Size {
  if (n > 65536) expectRoom(n);
  return 0 + (n as Size);
}

/** To be asked before it is encoded. */
export function expectRoomForUtf8(text: string): void {
  if (text.length > 16384 && (3 * text.length > MAX_BYTE_LENGTH || !hasRoomFor(3 * text.length))) byteCount(utf8Length(text));
}

/** The data of an `ArrayBuffer`, or of all the `SharedArrayBuffer`s that share it. */
export class Block {
  isDetached = false;
  isImmutable = false;
  isShared = false;
  /** Another block may have the same bytes, as it may if either is shared. */
  isForeign = false;
  /** How many want it to stay where it is. What would detach it gets a copy. */
  pins: i32 = 0;
  /** How many views of it native code has. It is neither shared nor resizable then. */
  lent = 0;
  /** Other threads can. The length is then in the last 8 bytes. */
  private growsElsewhere = false;
  /** There is a typed array for it. */
  isViewed = false;
  /** It may be in `borrowers`. */
  isBorrowed = false;
  private isSettled = false;
  /** By plaits, to stay where it is. */
  isCountedOn = false;
  hasMoved = false;
  private wasShown = false;
  /** Another thread has had a copy. */
  wasSent = false;

  constructor(
    /** Longer than `byteLength` only if the block is resizable or pinned. What lies beyond is zero. */
    public bytes: Uint8Array,
    private size: Size,
    /** -1 if it is not resizable. */
    readonly maxByteLength: SizeOrAll,
  ) {}

  /** No other thread or process can write to it. */
  isOurs(): boolean {
    return !this.isShared && this.lent === 0 && this.pins === 0 && (this.wasShown || !isShared(this.bytes));
  }

  get byteLength(): Size {
    return this.growsElsewhere ? this.latestSize() : this.size;
  }

  private latestSize(): Size {
    "use noinline";
    return int(atomicLoad(this.bytes, this.bytes.length - 8, 3) & 0x1ffffffffn) as Size;
  }

  private moves(): void {
    check(this.lent === 0);
    if (this.isViewed) breakPromise(MOVED);
    if (this.isCountedOn) dropPlaitsOn(this);
    this.isCountedOn = false;
    this.hasMoved = true;
  }

  /** Native code is to have the address. */
  settle(): void {
    if (this.isShared) this.share();
    if (this.isShared || !this.isResizable || this.isSettled) return;
    const all = this.allocate(byteCount(this.maxByteLength));
    all.set(this.contents());
    this.moves();
    this.bytes = all;
    this.isSettled = true;
  }

  /** For `Block.shared` in another thread. */
  share(): Uint8Array {
    if (!isShared(this.bytes)) {
      const bytes = sharedBytes(this.isResizable ? byteCount(this.maxByteLength) - (this.maxByteLength % 8) + 16 : this.size);
      bytes.set(this.contents());
      if (this.isResizable) store64(bytes, bytes.length - 8, u64(this.size));
      this.moves();
      this.bytes = bytes;
      this.growsElsewhere = this.isResizable;
    }
    return alsoShared(this.bytes);
  }

  /** For another thread to read, while it is pinned. Null if that takes a copy. */
  show(): Uint8Array | null {
    if (this.isResizable || this.isPinned()) return null;
    const nothing = new Uint8Array(0), own = this.bytes;
    this.bytes = nothing;
    this.bytes = sharedInPlace(own);
    this.wasShown = isShared(this.bytes);
    return this.wasShown ? alsoShared(this.bytes) : null;
  }

  static shared(bytes: Own<Uint8Array>, maxByteLength: SizeOrAll): Block {
    const length = bytes.length as Size;
    const block = new Block(bytes, length, maxByteLength);
    block.isShared = true;
    block.growsElsewhere = block.isResizable;
    return block;
  }

  /** False if it is longer already. */
  grow(length: Size): boolean {
    for (let now = this.byteLength; now <= length; now = this.byteLength) if (this.growFrom(now, length)) return true;
    return false;
  }

  /** False if another thread has changed the length. */
  growFrom(now: Size, length: Size): boolean {
    if (this.growsElsewhere) return compareExchange(this.bytes, this.bytes.length - 8, 3, u64(now), u64(length)) === u64(now);
    this.resize(length);
    return true;
  }

  /** The one that has the bytes by now */
  latest(): Block {
    return this;
  }

  /** How much it is worth to allocate ahead. */
  mostRoom(): SizeOrAll {
    return this.maxByteLength;
  }

  get isResizable(): boolean {
    return this.maxByteLength >= 0;
  }

  contents(): View<Uint8Array> {
    return this.bytes.subarray(0, this.byteLength);
  }

  allocate(length: Size): Uint8Array {
    return new Uint8Array(length);
  }

  /** And with what there is. */
  withRoomFor(length: Size): Uint8Array {
    const room = this.bytes.length;
    const other = this.allocate(byteCount(length > room ? Math.max(length, Math.min(room * 2, this.mostRoom())) : length));
    other.set(this.bytes.subarray(0, Math.min(length, this.size)));
    return other;
  }

  resize(length: Size): void {
    const room = this.bytes.length;
    if (length > room || (length * 4 < room && !this.isSettled)) {
      const other = this.withRoomFor(length);
      this.moves();
      this.bytes = other;
    } else if (length < this.size) {
      this.bytes.fill(0, length, this.size);
    }
    this.size = length;
  }

  /** They begin where they have begun. */
  protected lengthen(bytes: Own<Uint8Array>): void {
    this.size = bytes.length as Size;
    this.bytes = bytes;
  }

  /** Scripts cannot detach it. */
  isPinned(): boolean {
    return this.isShared || this.isImmutable || this.lent > 0;
  }

  /** `pins` are enough to keep all of it. */
  staysIfPinned(): boolean {
    return this.maxByteLength < 0 && !this.isShared;
  }

  /** What `resize` and `grow` ask for. */
  resizeOnRequest(length: Size): void {
    this.resize(length);
  }

  /** Detaches it. Those that it is lent to are not counted among the owners of shared bytes, so these must not leave in a message. */
  take(): Uint8Array {
    if (this.lent > 0) return this.bytes.slice();
    if (this.isBorrowed) for (const each of [...borrowers]) if (each.block === this) each.copyNow();
    const nothing = new Uint8Array(0);
    this.moves();
    const old = this.bytes;
    this.bytes = nothing;
    this.size = 0;
    this.isDetached = true;
    return old;
  }

  /** What is at work is copied. */
  handOver(): Uint8Array {
    return this.pins > 0 ? this.bytes.slice() : this.take();
  }

  takeOver(from: Block, isAskedByScript: boolean = false): void {
    this.size = from.size;
    this.moves();
    this.bytes = isAskedByScript ? from.handOver() : from.take();
  }
}

/** It reads the bytes later, and does not stand in the way of who detaches them. */
export abstract class Borrower {
  constructor(readonly block: Block) {}

  abstract copyNow(): void;
}

export const borrowers = new Set<Borrower>();

export function newBlock(byteLength: Size): Block {
  "use open";
  return new Block(new Uint8Array(byteLength), byteLength, -1);
}

export const NO_BLOCK = newBlock(0);

export function blockOf(bytes: Own<Uint8Array>): Block {
  const length = bytes.length;
  if (length > MAX_BYTE_LENGTH) tooLong();
  return new Block(bytes, length, -1);
}

/** An `ArrayBuffer` or a `SharedArrayBuffer`. */
let large = weak<Block>(16);
let largeCount = 0;

function noteLarge(block: Block): void {
  "use noinline";
  if (largeCount === large.length) {
    const old = large;
    let left = 0;
    for (let i = 0; i < old.length; i++) if (old[i] != null) left++;
    large = weak<Block>(2 * left + 16);
    largeCount = 0;
    for (let i = 0; i < old.length; i++) if (old[i] != null) large[largeCount++] = old[i];
  }
  large[largeCount++] = block;
}

/** Without the small ones */
export function bytesInArrayBuffers(): number {
  let sum: number = 0;
  for (let i = 0; i < largeCount; i++) sum += large[i]?.byteLength ?? 0;
  return sum;
}

export class BufferObject extends Loose {
  constructor(
    shape: Shape,
    readonly block: Block,
  ) {
    super(shape);
    if (block.bytes.length >= 4096) noteLarge(block);
  }

  /** What shares a block need not see all of it. */
  byteLength(): Size {
    return this.block.byteLength;
  }

  /** With what other threads have added, where that has to be fetched */
  latestLength(): Size {
    return this.byteLength();
  }

  maxByteLength(): SizeOrAll {
    return this.block.maxByteLength;
  }
}

export function newBuffer(block: Block): BufferObject {
  return new BufferObject(block.isShared ? realm.sharedBufferShape : realm.bufferShape, block);
}

export function detachBuffer(buffer: JS): void {
  if (!(buffer instanceof BufferObject) || buffer.block.isPinned()) throwType("The buffer cannot be detached");
  if (buffer.block.pins === 0) buffer.block.take();
}

export const enum Elem {
  I8,
  U8,
  Clamped,
  I16,
  U16,
  I32,
  U32,
  F16,
  F32,
  F64,
  I64,
  U64,
}

export function sizeOfElem(kind: Elem): Int<1, 8> {
  "use inline";
  if (kind <= Elem.Clamped) return 1;
  if (kind <= Elem.U16 || kind === Elem.F16) return 2;
  return kind <= Elem.F32 ? 4 : 8;
}

const enum Numeric {
  No = -2,
  /** A number that is no index. */
  Invalid = -1,
}

function numberSpelledBy(s: string): int {
  "use noinline";
  let at = 1;
  while (at < s.length && (s.charCodeAt(at) - 48) >>> 0 < 10) at++;
  if (s === "-0" || (at === s.length && at > 1 && at < 16 && s.charCodeAt(0) === 45 && s.charCodeAt(1) !== 48)) return Numeric.Invalid;
  const n = Number(s);
  if (String(n) !== s) return Numeric.No;
  return Number.isInteger(n) && n >= 0 && n < MAX_BYTE_LENGTH ? (n as int) : Numeric.Invalid;
}

/** `CanonicalNumericIndexString` */
function numericIndex(key: Key): int {
  if (typeof key === "number") return key;
  if (typeof key !== "string" || key.length === 0) return Numeric.No;
  const c = key.charCodeAt(0);
  return (c > 57 ? c === 73 || c === 78 : c >= 48 || c === 45) ? numberSpelledBy(key) : Numeric.No;
}

export function isNumericKey(key: Key): boolean {
  return numericIndex(key) !== Numeric.No;
}

/** A typed array or a `DataView`. */
export abstract class BufferView extends Loose {
  constructor(
    shape: Shape,
    readonly block: Block,
    /** The buffer, or where to make it when it is asked for. */
    private holder: BufferObject | Realm,
    readonly offset: Size,
    readonly fixedBytes: SizeOrAll,
  ) {
    super(shape);
  }

  get hasBuffer(): boolean {
    return this.holder instanceof BufferObject;
  }

  get buffer(): BufferObject {
    const holder = this.holder;
    return holder instanceof BufferObject ? holder : (this.holder = new BufferObject(holder.bufferShape, this.block));
  }

  get tracksLength(): boolean {
    return this.fixedBytes < 0;
  }

  get followsBlock(): boolean {
    return this.block.isResizable && !this.block.isShared && !this.block.isImmutable;
  }

  /** -1 if it is out of bounds, cannot be written, or another thread has a say. */
  bytesNow(): SizeOrAll {
    "use inline";
    const block = this.block, fixed = this.fixedBytes;
    if (block.isDetached || block.isImmutable || (block.isShared && fixed < 0)) return -1;
    const room = block.byteLength - this.offset;
    return room < 0 || fixed > room ? -1 : fixed < 0 ? room : fixed;
  }

  isOutOfBounds(): boolean {
    return this.offset + Math.max(this.fixedBytes, 0) > this.block.byteLength || this.block.isDetached;
  }

  get byteOffset(): Size {
    return this.isOutOfBounds() ? 0 : this.offset;
  }
}

function elementsIn(bytes: Size, size: Int<1, 8>): Size {
  return int(u64(bytes) >> u64(31 - Math.clz32(size)));
}

export const MOST_QUICK = 0x7fff0000;

export class TypedArray extends BufferView {
  readonly size: Int<1, 8>;
  /** The length, if nothing but detaching can change it and the elements can be written. Else 0. */
  readonly quick: Size;
  readonly quickEnd: Size;
  /** The block, if those are all its bytes. Else `NO_BLOCK`. */
  readonly whole: Block;

  constructor(
    shape: Shape,
    block: Block,
    holder: BufferObject | Realm,
    offset: Size,
    fixedBytes: SizeOrAll,
    readonly kind: Elem,
  ) {
    "use open";
    super(shape.special(), block, holder, offset, fixedBytes);
    this.flags = O.Extensible | O.Virtual;
    this.size = sizeOfElem(kind);
    this.quick = fixedBytes < 0 || block.isImmutable || (block.isResizable && !block.isShared) || fixedBytes > MOST_QUICK ? 0 : elementsIn(fixedBytes, this.size);
    this.quickEnd = Math.min(offset + this.quick * this.size, MAX_BYTE_LENGTH);
    this.whole = offset === 0 && this.quick > 0 && this.quickEnd === block.bytes.length && !block.isResizable ? block : NO_BLOCK;
    block.isViewed ||= this.quick > 0;
  }

  /** `TypedArrayGetElement` */
  at(i: int): JS {
    return this.slowAt(i);
  }

  /** What an assignment does. */
  put(i: int, value: JS, strict: boolean): void {
    this.slowPut(i, value, strict);
  }

  /** 0 unless it is whole. */
  wholeLength(): Size {
    return 0;
  }

  usualLength(): Size {
    "use inline";
    const n = this.wholeLength();
    if (n > 0) return n;
    noteUnusual();
    return this.currentLength();
  }

  private currentLength(): Size {
    "use noinline";
    const room = this.block.byteLength - this.offset;
    const fixed = this.fixedBytes;
    return room < 0 || fixed > room ? 0 : elementsIn(fixed < 0 ? room : fixed, this.size);
  }

  /** As `bytesNow` */
  lengthNow(): int {
    "use inline";
    const bytes = this.bytesNow();
    return bytes < 0 ? -1 : elementsIn(bytes, this.size);
  }

  /** 0 if it is out of bounds. */
  get length(): Size {
    return this.quick > 0 && !this.block.isDetached ? this.quick : this.currentLength();
  }

  get byteLength(): Size {
    return this.length * this.size;
  }

  get holdsBigInts(): boolean {
    return this.kind >= Elem.I64;
  }

  /** `IsValidIntegerIndex` */
  reaches(i: int): boolean {
    return i >= 0 && i < this.length;
  }

  /** The length, as `ValidateTypedArray` finds it. */
  validLength(): Size {
    const n = this.length;
    if (n === 0 && this.isOutOfBounds()) throwType("Underlying ArrayBuffer has been detached from the view or out-of-bounds");
    return n;
  }

  /** The bytes of the elements that there are now. */
  bytes(): View<Uint8Array> {
    "use inline";
    const all = this.block.bytes;
    return this.offset < this.quickEnd && this.quickEnd <= all.length ? all.subarray(this.offset, this.quickEnd) : this.currentBytes();
  }

  private currentBytes(): View<Uint8Array> {
    "use noinline";
    return this.block.bytes.subarray(this.offset, this.offset + this.byteLength);
  }

  convert(value: JS): JS {
    return this.holdsBigInts ? toBigInt(value) : isInt32(value) ? value : toNumber(value);
  }

  slowAt(i: int): JS {
    "use noinline";
    return this.reaches(i) ? loadElem(this.kind, this.block.bytes, this.offset + i * this.size) : undefined;
  }

  slowPut(i: int, value: JS, strict: boolean): void {
    "use noinline";
    const isReady = i >= 0 && i < this.quick && !this.block.isDetached && (this.holdsBigInts ? value instanceof JSBigInt : typeof value === "number");
    if (isReady) storeElem(this.kind, this.block.bytes, this.offset + i * this.size, value);
    else if (!this.block.isImmutable) this.assign(i, value);
    else if (strict) throwType("The buffer is immutable");
  }

  /** `TypedArraySetElement` */
  assign(i: int, value: JS): void {
    const converted = this.convert(value);
    if (this.reaches(i)) storeElem(this.kind, this.block.bytes, this.offset + i * this.size, converted);
  }

  /** If so, it is watched from now on. */
  inherits(key: Key, value: JS): boolean {
    for (let o = this.shape.proto; o !== null && (o.flags & (O.Exotic | O.Virtual | O.Lazy)) === 0; o = o.shape.proto) {
      const slot = o.shape.find(key);
      if (slot < 0) continue;
      if (o.slot(slot) !== value) return false;
      o.setFlags(slot, o.shape.flagsAt(slot) | P.Watched);
      return true;
    }
    return false;
  }

  private findsPlain(): boolean {
    "use noinline";
    const shape = this.shape;
    if (shape.isDict || shape.find("length") >= 0 || shape.find(symIterator) >= 0) return false;
    if (!this.inherits("length", realm.typedLength) || !this.inherits(symIterator, realm.typedValues)) return false;
    shape.typedEpoch = epochs.protos;
    return true;
  }

  /** `length` and `Symbol.iterator` are what typed arrays come with. */
  isPlain(): boolean {
    "use inline";
    return this.shape.typedEpoch === epochs.protos || this.findsPlain();
  }

  iteratesPlainly(): boolean {
    return this.isPlain() && realm.arrayIterationIsPristine();
  }

  isExoticAsProto(): boolean {
    return true;
  }

  preventExtensions(): boolean {
    return !this.tracksLength && (!this.block.isResizable || this.block.isShared) && super.preventExtensions();
  }

  getOwn(key: Key): Prop {
    const i = numericIndex(key);
    if (i === Numeric.No) return super.getOwn(key);
    return this.reaches(i) ? new Prop(this.slowAt(i), this.block.isImmutable ? P.Enumerable : P.All) : missing();
  }

  has(key: Key): boolean {
    const i = numericIndex(key);
    return i === Numeric.No ? super.has(key) : this.reaches(i);
  }

  define(key: Key, desc: Desc): boolean {
    const i = numericIndex(key);
    if (i === Numeric.No) return super.define(key, desc);
    if (!this.reaches(i)) return false;
    if (this.block.isImmutable) return applyDesc(this.getOwn(key), desc).value !== EMPTY;
    if ((desc.has & ~desc.flags & P.All) !== 0 || desc.isAccessor()) return false;
    if ((desc.has & Has.Value) !== 0) this.assign(i, desc.value);
    return true;
  }

  get(key: Key, receiver: JS): JS {
    const i = numericIndex(key);
    return i === Numeric.No ? super.get(key, receiver) : i >= 0 ? this.slowAt(i) : undefined;
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    const i = numericIndex(key);
    if (i === Numeric.No) return super.set(key, value, receiver);
    if (this.block.isImmutable) return false;
    if (receiver !== this) return !this.reaches(i) || super.set(key, value, receiver);
    this.assign(i, value);
    return true;
  }

  delete(key: Key): boolean {
    const i = numericIndex(key);
    return i === Numeric.No ? super.delete(key) : !this.reaches(i);
  }

  namedKeys(): Key[] {
    return super.ownKeys();
  }

  ownKeys(): Key[] {
    const n = this.length;
    if (n > MAX_LIST_LENGTH) throwRange("Out of memory");
    const keys: Key[] = [];
    for (let i = 0; i < n; i++) keys.push(keyOfInt(i));
    for (const k of super.ownKeys()) keys.push(k);
    return keys;
  }
}
