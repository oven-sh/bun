"use dough";
import { bitsOf, bitsOf32, load16, load32, load64, numberOf, partOf, rawOf, rawOf32, store16, store32, store64, swap32, swap64 } from "dough";
import * as E from "../index.ts";
import { BufferObject, BufferView, JSObject, method, realm, Shape, throwRange, throwType, toBoolean, toIndex, toInt32, toNumber } from "../index.ts";
import type { JS, Size, SizeOrAll } from "../index.ts";

export class DataViewObject extends BufferView {
  /** The length, if nothing but detaching can change it and the bytes can be written. Else 0. */
  readonly quick: Int<0, 2147483647>;
  /** The block, if those are all its bytes. Else `NO_BLOCK`. */
  readonly whole: E.Block;

  constructor(shape: Shape, buffer: BufferObject, offset: Size, fixedBytes: SizeOrAll) {
    super(shape, buffer.block, buffer, offset, fixedBytes);
    this.quick = buffer.block.isResizable || buffer.block.isImmutable || fixedBytes > 0x7fffffff ? 0 : Math.max(fixedBytes, 0);
    this.whole = offset === 0 && this.quick > 0 && this.quick === buffer.block.bytes.length ? buffer.block : E.NO_BLOCK;
  }

  get byteLength(): int {
    return this.isOutOfBounds() ? 0 : this.tracksLength ? this.block.byteLength - this.offset : this.fixedBytes;
  }

  private bytesUpTo(end: number): View<Uint8Array> {
    "use noinline";
    if (this.isOutOfBounds()) throwType("Underlying ArrayBuffer has been detached from the view or out-of-bounds");
    if (end > this.byteLength) throwRange("Out of bounds access");
    return this.block.bytes.subarray(this.offset);
  }

  /** They include the `size` bytes at `i`. */
  bytesFor(i: int, size: Int<1, 8>): View<Uint8Array> {
    "use inline";
    const bytes = this.block.bytes;
    if (this.quick <= bytes.length - this.offset && i + size <= this.quick) return partOf(bytes, this.offset, this.quick);
    E.noteUnusual();
    return this.bytesUpTo(i + (size as number));
  }
}

function thisView(self: JS): DataViewObject {
  "use inline";
  if (!(self instanceof DataViewObject)) throwType("Receiver of DataView method must be a DataView");
  return self;
}

function swap16(x: u16): u16 {
  "use inline";
  return ((x & 255) << 8) | (x >> 8);
}

function placeIn(args: E.Args): int {
  "use inline";
  return toIndex(args.at(0), "byteOffset");
}

function read8(self: JS, args: E.Args): u8 {
  "use inline";
  const view = thisView(self);
  const at = placeIn(args);
  return view.bytesFor(at, 1)[at];
}

function read16(self: JS, args: E.Args): u16 {
  "use inline";
  const view = thisView(self);
  const at = placeIn(args);
  const x = load16(view.bytesFor(at, 2), at);
  return toBoolean(args.at(1)) ? x : swap16(x);
}

function read32(self: JS, args: E.Args): u32 {
  "use inline";
  const view = thisView(self);
  const at = placeIn(args);
  const x = load32(view.bytesFor(at, 4), at);
  return toBoolean(args.at(1)) ? x : swap32(x);
}

function read64(self: JS, args: E.Args): u64 {
  "use inline";
  const view = thisView(self);
  const at = placeIn(args);
  const x = load64(view.bytesFor(at, 8), at);
  return toBoolean(args.at(1)) ? x : swap64(x);
}

function writable(self: JS): DataViewObject {
  "use inline";
  const view = thisView(self);
  if (view.block.isImmutable) throwType("The buffer is immutable");
  return view;
}

function write8(view: DataViewObject, at: int, x: i32): JS {
  "use inline";
  view.bytesFor(at, 1)[at] = x & 255;
  return undefined;
}

function write16(view: DataViewObject, at: int, x: u16, little: JS): JS {
  "use inline";
  store16(view.bytesFor(at, 2), at, toBoolean(little) ? x : swap16(x));
  return undefined;
}

function write32(view: DataViewObject, at: int, x: u32, little: JS): JS {
  "use inline";
  store32(view.bytesFor(at, 4), at, toBoolean(little) ? x : swap32(x));
  return undefined;
}

function write64(view: DataViewObject, at: int, x: u64, little: JS): JS {
  "use inline";
  store64(view.bytesFor(at, 8), at, toBoolean(little) ? x : swap64(x));
  return undefined;
}

function installAccessors(proto: JSObject): void {
  method(proto, "getInt8", 1, (self, args) => (read8(self, args) << 24) >> 24);
  method(proto, "setInt8", 2, (self, args) => write8(writable(self), placeIn(args), toInt32(args.at(1))));
  method(proto, "getUint8", 1, (self, args) => read8(self, args));
  method(proto, "setUint8", 2, (self, args) => write8(writable(self), placeIn(args), toInt32(args.at(1))));
  method(proto, "getInt16", 1, (self, args) => (read16(self, args) << 16) >> 16);
  method(proto, "setInt16", 2, (self, args) => write16(writable(self), placeIn(args), toInt32(args.at(1)) & 0xffff, args.at(2)));
  method(proto, "getUint16", 1, (self, args) => read16(self, args));
  method(proto, "setUint16", 2, (self, args) => write16(writable(self), placeIn(args), toInt32(args.at(1)) & 0xffff, args.at(2)));
  method(proto, "getInt32", 1, (self, args) => read32(self, args) | 0);
  method(proto, "setInt32", 2, (self, args) => write32(writable(self), placeIn(args), toInt32(args.at(1)) >>> 0, args.at(2)));
  method(proto, "getUint32", 1, (self, args) => read32(self, args));
  method(proto, "setUint32", 2, (self, args) => write32(writable(self), placeIn(args), toInt32(args.at(1)) >>> 0, args.at(2)));
  method(proto, "getFloat16", 1, (self, args) => E.numberOfHalf(read16(self, args)));
  method(proto, "setFloat16", 2, (self, args) => write16(writable(self), placeIn(args), E.halfOf(toNumber(args.at(1))), args.at(2)));
  method(proto, "getFloat32", 1, (self, args) => numberOf(+rawOf32(read32(self, args))));
  method(proto, "setFloat32", 2, (self, args) => write32(writable(self), placeIn(args), bitsOf32(Math.fround(toNumber(args.at(1)))), args.at(2)));
  method(proto, "getFloat64", 1, (self, args) => numberOf(rawOf(read64(self, args))));
  method(proto, "setFloat64", 2, (self, args) => write64(writable(self), placeIn(args), bitsOf(toNumber(args.at(1))), args.at(2)));
  method(proto, "getBigInt64", 1, (self, args) => E.bigFromI64(read64(self, args)));
  method(proto, "setBigInt64", 2, (self, args) => write64(writable(self), placeIn(args), E.toBigInt(args.at(1)).low64(), args.at(2)));
  method(proto, "getBigUint64", 1, (self, args) => E.bigFromU64(read64(self, args)));
  method(proto, "setBigUint64", 2, (self, args) => write64(writable(self), placeIn(args), E.toBigInt(args.at(1)).low64(), args.at(2)));
}

function construct(args: E.Args, newTarget: JSObject | undefined): JS {
  if (newTarget === undefined) E.needsNew("DataView");
  const buffer = args.at(0);
  if (args.length === 0) throwType("DataView constructor requires at least one argument.");
  if (!(buffer instanceof BufferObject)) throwType("Expected ArrayBuffer for the first argument.");
  const block = buffer.block;
  const offset = toIndex(args.at(1), "byteOffset");
  const expectRoom = (have: int, length: number): void => {
    if (block.isDetached) throwType("Buffer is already detached");
    if (offset + length > have) throwRange("byteOffset exceeds source ArrayBuffer byteLength");
  };
  const before = buffer.byteLength();
  expectRoom(before, 0);
  const given = args.at(2);
  const length = given !== undefined ? toIndex(given, "byteLength") : buffer.maxByteLength() >= 0 ? -1 : before - offset;
  if (length > before - offset) throwRange("Length out of range of buffer");
  const shape = E.shapeFor(newTarget, r => E.rootShape(r.intrinsic("DataView.prototype")));
  expectRoom(buffer.byteLength(), Math.max(length, 0));
  return new DataViewObject(shape, buffer, offset, length);
}

function inBounds(view: DataViewObject): DataViewObject {
  return view.isOutOfBounds() ? throwType("Underlying ArrayBuffer has been detached from the view or out-of-bounds") : view;
}

export function installDataView(): void {
  const proto = E.newProto(realm.objectProto);
  const c = E.constructor("DataView", 1, proto, (self, args, newTarget) => construct(args, newTarget));
  E.global("DataView", c);
  E.constant(c, "BYTES_PER_ELEMENT", 1);
  const asked = (self: JS, name: string): DataViewObject =>
    self instanceof DataViewObject ? self : throwType("DataView.prototype." + name + " expects |this| to be a DataView object");
  E.accessor(proto, "buffer", self => asked(self, "buffer").buffer, null);
  E.accessor(proto, "byteLength", self => inBounds(asked(self, "byteLength")).byteLength, null);
  E.accessor(proto, "byteOffset", self => inBounds(asked(self, "byteOffset")).byteOffset, null);
  installAccessors(proto);
  E.tag(proto, "DataView");
}
