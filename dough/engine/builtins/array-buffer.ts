"use dough";
import { sharedBytes } from "dough";
import * as E from "../index.ts";
import { Block, BufferObject, byteCount, JSObject, method, realm, relativeIndex, throwRange, throwType, toIndex } from "../index.ts";
import type { JS } from "../index.ts";
import { markSort } from "../plait/natives.ts";
import { Sort } from "./sorts.ts";

function thisBuffer(self: JS, shared: boolean): BufferObject {
  if (!(self instanceof BufferObject) || self.block.isShared !== shared) throwType("Receiver must be " + (shared ? "Shared" : "") + "ArrayBuffer");
  return self;
}

function attached(block: Block): void {
  if (block.isDetached) throwType("Receiver is detached");
}

function construct(name: string, args: E.Args, newTarget: JSObject | undefined, shared: boolean): JS {
  if (newTarget === undefined) E.needsNew(name);
  const length = toIndex(args.at(0));
  const options = args.at(1);
  const given = options instanceof JSObject ? options.getProp("maxByteLength") : undefined;
  const most = given === undefined ? -1 : toIndex(given, "maxByteLength");
  if (most >= 0 && length > most) throwRange("ArrayBuffer length exceeds maxByteLength option");
  const shape = E.shapeFor(newTarget, r => (shared ? r.sharedBufferShape : r.bufferShape));
  const bytes = byteCount(length);
  if (most > E.MAX_BYTE_LENGTH) throwRange("Out of memory");
  const block = new Block(shared && most < 0 && bytes > 32768 ? sharedBytes(bytes) : new Uint8Array(bytes), bytes, most);
  block.isShared = shared;
  return new BufferObject(shape, block);
}

function slice(self: JS, args: E.Args, shared: boolean): JS {
  const o = thisBuffer(self, shared);
  const from = o.block;
  attached(from);
  const length = o.byteLength();
  const first = relativeIndex(args.at(0), length, 0);
  const count = Math.max(relativeIndex(args.at(1), length, length) - first, 0);
  const usual = realm.intrinsic(shared ? "SharedArrayBuffer" : "ArrayBuffer");
  const species = E.speciesConstructor(o, usual, "constructor property should not be null", "Species construction did not get a valid constructor");
  if (!shared && species === usual && first + count <= from.byteLength && !from.isDetached)
    return E.newBuffer(E.blockOf(from.contents().slice(first, first + byteCount(count))));
  const made = E.construct(species, [count]);
  if (!(made instanceof BufferObject)) throwType("Species construction does not create ArrayBuffer");
  if (made.block.isShared !== shared) throwType(shared ? "SharedArrayBuffer.prototype.slice creates non-shared ArrayBuffer" : "ArrayBuffer.prototype.slice creates SharedArrayBuffer");
  const to = made.block;
  attached(to);
  if (to.isImmutable) throwType("The new buffer is immutable");
  if (to === from) throwType("Species construction returns same ArrayBuffer to a receiver");
  if (to.byteLength < count) throwType("Species construction returns ArrayBuffer which byteLength is less than requested");
  attached(from);
  to.bytes.set(from.contents().subarray(first, first + count));
  return made;
}

const enum Becomes {
  Alike,
  Fixed,
  Immutable,
}

/** The block that takes over what `from` has. */
export function transferred(from: Block, length: E.Size, most: E.SizeOrAll): Block {
  if (from.pins > 0 || (most < 0 && length !== from.bytes.length)) {
    const copy = new Block(new Uint8Array(length), length, most);
    copy.bytes.set(from.contents().subarray(0, length));
    if (from.pins === 0) from.take();
    return copy;
  }
  const before = from.byteLength;
  const block = new Block(from.take(), before, most);
  block.resize(length);
  return block;
}

/** `ArrayBufferCopyAndDetach` */
function transfer(self: JS, newLength: JS, becomes: Becomes): JS {
  const from = thisBuffer(self, false).block;
  const length = newLength === undefined ? from.byteLength : toIndex(newLength, "newLength");
  attached(from);
  if (from.isImmutable) throwType("The buffer is immutable");
  if (from.isPinned() && from.lent > 0) E.lessons.take("", "A buffer that is in use cannot be detached");
  if (from.isPinned()) throwType("Receiver cannot be detached because it is " + (from.lent > 0 ? "in use by a Dough module" : "WebAssembly.Memory"));
  const most = becomes === Becomes.Alike ? from.maxByteLength : -1;
  if (most >= 0 && length > most) throwRange("ArrayBuffer transfer failed with new byte length " + length);
  const block = transferred(from, byteCount(length), most);
  block.isImmutable = becomes === Becomes.Immutable;
  return E.newBuffer(block);
}

export function installArrayBuffer(): void {
  const proto = realm.bufferShape.proto!;
  const c = E.constructor("ArrayBuffer", 1, proto, (self, args, newTarget) => construct("ArrayBuffer", args, newTarget, false));
  E.global("ArrayBuffer", c);
  markSort(method(c, "isView", 1, (self, args) => args.at(0) instanceof E.BufferView), Sort.View);
  E.species(c);
  E.accessor(proto, "byteLength", self => thisBuffer(self, false).block.byteLength, null);
  E.accessor(proto, "detached", self => thisBuffer(self, false).block.isDetached, null);
  E.accessor(proto, "immutable", self => thisBuffer(self, false).block.isImmutable, null);
  E.accessor(
    proto,
    "maxByteLength",
    self => {
      const block = thisBuffer(self, false).block;
      return block.isResizable && !block.isDetached ? block.maxByteLength : block.byteLength;
    },
    null,
  );
  E.accessor(proto, "resizable", self => thisBuffer(self, false).block.isResizable, null);
  method(proto, "resize", 1, (self, args) => {
    const block = thisBuffer(self, false).block;
    if (!block.isResizable) throwType("ArrayBuffer is not resizable");
    const length = toIndex(args.at(0), "newLength");
    attached(block);
    if (length > block.maxByteLength) throwRange("ArrayBuffer resize failed with new byte length " + length);
    block.resizeOnRequest(length);
    return undefined;
  });
  method(proto, "slice", 2, (self, args) => slice(self, args, false));
  method(proto, "sliceToImmutable", 2, (self, args) => {
    const from = thisBuffer(self, false).block;
    attached(from);
    const length = from.byteLength;
    const first = relativeIndex(args.at(0), length, 0);
    const end = relativeIndex(args.at(1), length, length);
    attached(from);
    if (from.byteLength < end) throwRange("The buffer has shrunk");
    byteCount(Math.max(end - first, 0));
    const block = E.blockOf(from.bytes.slice(first, end));
    block.isImmutable = true;
    return E.newBuffer(block);
  });
  method(proto, "transfer", 0, (self, args) => transfer(self, args.at(0), Becomes.Alike));
  method(proto, "transferToFixedLength", 0, (self, args) => transfer(self, args.at(0), Becomes.Fixed));
  method(proto, "transferToImmutable", 0, (self, args) => transfer(self, args.at(0), Becomes.Immutable));
  E.tag(proto, "ArrayBuffer");
}

export function installSharedArrayBuffer(): void {
  const proto = realm.sharedBufferShape.proto!;
  const c = E.constructor("SharedArrayBuffer", 1, proto, (self, args, newTarget) => construct("SharedArrayBuffer", args, newTarget, true));
  E.global("SharedArrayBuffer", c);
  E.species(c);
  E.accessor(proto, "byteLength", self => thisBuffer(self, true).latestLength(), null);
  method(proto, "grow", 1, (self, args) => {
    const o = thisBuffer(self, true);
    const block = o.block;
    if (o.maxByteLength() < 0) throwType("SharedArrayBuffer is not growable");
    const length = toIndex(args.at(0), "newLength");
    if (length > o.maxByteLength() || !block.grow(length)) throwRange("grow failed with new byte length " + length);
    return undefined;
  });
  E.accessor(proto, "growable", self => thisBuffer(self, true).maxByteLength() >= 0, null);
  E.accessor(
    proto,
    "maxByteLength",
    self => {
      const o = thisBuffer(self, true);
      return Math.max(o.maxByteLength(), o.byteLength());
    },
    null,
  );
  method(proto, "slice", 2, (self, args) => slice(self, args, true));
  E.tag(proto, "SharedArrayBuffer");
}
