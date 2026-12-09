"use dough";
import { atom, EMPTY, Filling, heldAsInt32, load, repeat, shuffle, simd128, splat8, staleBytes, store, u8x16, utf8Length, wideFor, withUtf8, xor } from "dough";
import { indexOf, indexOfByte, isSame, lastIndexOf } from "../../bun/simd/scan.ts";
import { asciiLength, isUtf8 } from "../../bun/simd/utf8.ts";
import { isPlainAscii } from "../../bun/url/sets.ts";
import { putNumbers } from "../builtins/typed-array-raw.ts";
import * as E from "../index.ts";
import { Args, JSObject, realm, Uint8Elements } from "../index.ts";
import type { JS } from "../index.ts";
import { addAccessors } from "./buffer-numbers.ts";
import { Shortcuts } from "./shortcuts.ts";
import { compare, decode, encode, encodeInto, Encoding } from "./text.ts";
import { eachGlobal, former } from "./renewal.ts";

const statics = new Shortcuts(true);
const methods = new Shortcuts(true);
const others = new Shortcuts(true);
let plainShape = E.NO_SHAPE;
let home = realm;
eachGlobal<E.Shape>(it => former(plainShape, (plainShape = it)), () => E.NO_SHAPE);
eachGlobal<E.Realm>(it => former(home, (home = it)), () => realm);
eachGlobal<JSObject | null>(it => former(realm.bufferConstructor, (realm.bufferConstructor = it)), () => null);

export function bufferOf(bytes: Own<Uint8Array>): Uint8Elements {
  const length = bytes.length;
  return new Uint8Elements(plainShape, new E.Block(bytes, length, -1), home, 0, length, E.Elem.U8);
}

/** -1 if it is not one of the usual names */
export function encodingIn(v: JS): int {
  if (v === undefined) return Encoding.Utf8;
  if (typeof v !== "string") return -1;
  if (v === "utf8" || v === "utf-8") return Encoding.Utf8;
  if (v.length === 3) return v === "hex" ? Encoding.Hex : -1;
  if (v === "latin1" || v === "binary") return Encoding.Latin1;
  if (v === "base64") return Encoding.Base64;
  if (v === "ascii") return Encoding.Ascii;
  if (v === "base64url") return Encoding.Base64Url;
  return v === "utf16le" || v === "ucs2" ? Encoding.Utf16 : -1;
}

/** -1 if it is not a small whole number */
function count(v: JS, otherwise: int): int {
  "use inline";
  return heldAsInt32(v) ? Math.max(v, -1) : v === undefined ? otherwise : -1;
}

function canWrite(v: JS): v is Uint8Elements {
  return v instanceof Uint8Elements && !v.block.isImmutable;
}

function isShort(s: string): boolean {
  return s.length <= 1 << 24;
}

function from(value: JS, second: JS, third: JS): JS | Empty {
  if (typeof value === "string") {
    const how = typeof second === "string" ? encodingIn(second) : Encoding.Utf8;
    return how < 0 || !isShort(value) ? EMPTY : bufferOf(encode(value, how as Encoding));
  }
  if (value instanceof Uint8Elements) return value.length > 1 << 24 || value.block.isDetached ? EMPTY : bufferOf(value.bytes().slice());
  if (value instanceof E.BufferObject) {
    const size = value.byteLength();
    const offset = count(second, 0);
    const length = count(third, size - offset);
    if (offset < 0 || length < 0 || offset + length > size || value.block.isResizable || value.block.isDetached) return EMPTY;
    return new Uint8Elements(plainShape, value.block, value, offset, length, E.Elem.U8);
  }
  if (!(value instanceof E.JSArray) || !E.iteratesPlainly(value) || value.length > 1 << 24) return EMPTY;
  const all = value.elems;
  const bytes = staleBytes(value.length);
  let i = 0;
  for (; i < all.length && i < bytes.length; i++) {
    const v = all[i];
    if (!heldAsInt32(v)) break;
    bytes[i] = v & 255;
  }
  const made = bufferOf(bytes);
  return i === value.length || putNumbers(made, 0, value) === value.length ? made : EMPTY;
}

function concat(list: JS, total: JS): JS | Empty {
  if (!(list instanceof E.JSArray) || !list.isSimple() || list.elems.length !== list.length) return EMPTY;
  let sum = 0;
  for (const part of list.elems) {
    if (!(part instanceof Uint8Elements) || part.block.isDetached) return EMPTY;
    sum += part.length;
  }
  if (sum > E.MAX_BYTE_LENGTH || (total !== undefined && total !== sum)) return EMPTY;
  const all = new Filling(E.byteCount(sum));
  for (const part of list.elems) if (part instanceof Uint8Elements) all.add(part.bytes().subarray(0, all.room));
  return bufferOf(all.take());
}

function byteLength(value: JS, encoding: JS): JS | Empty {
  if (typeof value !== "string") return value instanceof Uint8Elements ? value.length : EMPTY;
  const how = encodingIn(encoding);
  if (how === Encoding.Utf8) return utf8Length(value);
  if (how === Encoding.Base64 || how === Encoding.Base64Url) return 0 + Math.trunc(((value.length - (value.endsWith("==") && value.length > 2 ? 2 : value.endsWith("=") ? 1 : 0)) * 3) / 4);
  if (how === Encoding.Hex) return value.length >> 1;
  return how === Encoding.Latin1 || how === Encoding.Ascii ? value.length : how === Encoding.Utf16 ? value.length * 2 : EMPTY;
}

function textOf(self: JS, how: int, start: JS, end: JS): JS | Empty {
  if (!(self instanceof Uint8Elements) || how < 0) return EMPTY;
  if (start === undefined && end === undefined) return decode(self.bytes(), how as Encoding);
  const first = count(start, 0);
  const last = count(end, self.length);
  return first < 0 || last < 0 || last > self.length ? EMPTY : decode(self.bytes().subarray(first, last), how as Encoding);
}

function write(self: JS, s: JS, offset: JS, length: JS, how: int): JS | Empty {
  if (!canWrite(self) || typeof s !== "string" || how < 0) return EMPTY;
  const size = self.length;
  const at = count(offset, 0);
  const most = count(length, size - at);
  return at < 0 || most < 0 || at > size || most > size - at ? EMPTY : encodeInto(s, how as Encoding, self.bytes().subarray(at, at + most));
}

function writeAsAsked(self: JS, s: JS, second: JS, third: JS, fourth: JS): JS {
  "use inline";
  if (second === undefined) return or(write(self, s, undefined, undefined, Encoding.Utf8), methods, "write", self, s, undefined);
  const isSecond = typeof second === "string" && third === undefined, isThird = typeof third === "string";
  const written = write(self, s, isSecond ? undefined : second, isThird ? undefined : third, encodingIn(isSecond ? second : isThird ? third : fourth));
  return or(written, methods, "write", self, s, second, third, fourth);
}

function copy(self: JS, target: JS, to: JS, first: JS, last: JS): JS {
  "use inline";
  if (!(self instanceof Uint8Elements) || !canWrite(target)) return methods.slowlyWith("copy", self, target, to, first, last);
  const at = count(to, 0);
  const start = count(first, 0);
  const end = count(last, self.length);
  if (at < 0 || start < 0 || end < 0 || start > self.length) return methods.slowlyWith("copy", self, target, to, first, last);
  const n = Math.min(Math.min(end, self.length) - start, target.length - at);
  if (n <= 0) return 0;
  if (self.block === target.block) self.block.bytes.copyWithin(target.offset + at, self.offset + start, self.offset + start + n);
  else target.bytes().set(self.bytes().subarray(start, start + n), at);
  return n;
}

function fillWithByte(part: Uint8Array, byte: u8): void {
  if (part.length < 64) return void part.fill(byte);
  wideFor(part.length, d => {
    const v = splat8(d, byte);
    for (let i = 0; i + d.bytes <= part.length; i += d.bytes) store(part, i, v);
    if (part.length >= d.bytes) store(part, part.length - d.bytes, v);
  });
}

/** What the first `done` bytes have goes on. */
function repeatIn(part: Uint8Array, done: int): void {
  for (let n = done; n > 0 && n < part.length; n *= 2) part.copyWithin(n, 0, n);
}

/** False if it is left to the script */
function fillWith(part: Uint8Array, value: JS): boolean {
  if (heldAsInt32(value)) fillWithByte(part, value & 255);
  else if (typeof value === "string" && value.length > 0 && isPlainAscii(value)) repeatIn(part, encodeInto(value, Encoding.Latin1, part));
  else if (value instanceof Uint8Elements && value.length > 0 && value.length <= 4096) repeatIn(part, startWith(part, value.bytes().slice()));
  else return false;
  return true;
}

function startWith(part: Uint8Array, pattern: Uint8Array): int {
  part.set(pattern.subarray(0, part.length));
  return pattern.length;
}

function fill(self: JS, value: JS, first: JS, last: JS, encoding: JS): JS {
  "use inline";
  if (!canWrite(self) || encoding !== undefined) return methods.slowlyWith("fill", self, value, first, last, encoding);
  const start = count(first, 0);
  const end = count(first === undefined ? undefined : last, self.length);
  if (start < 0 || end < 0 || end > self.length) return methods.slowlyWith("fill", self, value, first, last);
  return fillWith(self.bytes().subarray(start, end), value) ? self : methods.slowlyWith("fill", self, value, first, last);
}

const one = new Uint8Array(1);

function find(within: Uint8Array, what: Uint8Array, offset: int, isForward: boolean): int {
  return isForward ? indexOf(within, what, offset) : lastIndexOf(within, what, offset);
}

/** -2 if it is left to the script */
function search(self: JS, args: Args, isForward: boolean): int {
  const value = args.at(0);
  const from = args.at(1);
  if (!(self instanceof Uint8Elements) || args.length > 2 || self.block.isDetached) return -2;
  const offset = Math.min(count(from, isForward ? 0 : self.length), self.length);
  if (offset < 0) return -2;
  const inSelf = (what: Uint8Array): int => find(self.bytes(), what, offset, isForward);
  if (typeof value === "string" && isShort(value)) return withUtf8(value, inSelf);
  if (value instanceof Uint8Elements) return inSelf(value.bytes());
  if (!heldAsInt32(value)) return -2;
  if (isForward) return indexOfByte(self.bytes(), value & 255, offset);
  one[0] = value & 255;
  return inSelf(one);
}

function part(self: JS, from: JS, to: JS): JS | Empty {
  if (!(self instanceof Uint8Elements) || self.block.isResizable) return EMPTY;
  const size = self.length;
  const start = heldAsInt32(from) && from < 0 ? Math.max(size + from, 0) : count(from, 0);
  const end = heldAsInt32(to) && to < 0 ? Math.max(size + to, 0) : count(to, size);
  if (start < 0 || end < 0 || size === 0) return EMPTY;
  const first = Math.min(start, size);
  return new Uint8Elements(plainShape, self.block, self.buffer, self.offset + first, Math.max(Math.min(end, size) - first, 0), E.Elem.U8);
}

function reverseEach(bytes: Uint8Array, size: Int<2, 8>): void {
  const m = size - 1;
  const order = xor(u8x16(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15), splat8(simd128(), m));
  let i = 0;
  if (bytes.length >= 128) {
    i = wideFor(bytes.length, d => {
      const wide = repeat(d, order);
      let at = 0;
      for (; at + 4 * d.bytes <= bytes.length; at += 4 * d.bytes) for (const k of [0, 1, 2, 3] as const) store(bytes, at + k * d.bytes, shuffle(load(d, bytes, at + k * d.bytes), wide));
      for (; at + d.bytes <= bytes.length; at += d.bytes) store(bytes, at, shuffle(load(d, bytes, at), wide));
      return at;
    });
  }
  for (; i >= 0 && i + 16 <= bytes.length; i += 16) store(bytes, i, shuffle(load(simd128(), bytes, i), order));
  for (; i + size <= bytes.length; i += size) {
    for (let a = i, b = i + m; a < b; a++, b--) {
      const c = bytes[a];
      bytes[a] = bytes[b];
      bytes[b] = c;
    }
  }
}

function swapped(self: JS, size: Int<2, 8>): JS | Empty {
  if (!canWrite(self) || (self.length & (size - 1)) !== 0) return EMPTY;
  reverseEach(self.bytes(), size);
  return self;
}

function toJSON(self: JS): JS | Empty {
  if (!(self instanceof Uint8Elements) || self.length > 1 << 24) return EMPTY;
  const data = E.newArray([]);
  E.appendElements(data.elems, self, self.length);
  const o = E.objectWith("type", "Buffer");
  o.create("data", data);
  return o;
}

function or(quick: JS | Empty, among: Shortcuts, name: Atom, self: JS, a: JS, b: JS, c: JS = undefined, d: JS = undefined): JS {
  "use inline";
  return quick !== EMPTY ? quick : among.slowlyWith(name, self, a, b, c, d);
}

let areAllCleared = false;
export const clearAllBuffers = (): void => void (areAllCleared = true);

function alloc(name: Atom, self: JS, size: JS, fill: JS, encoding: JS): JS {
  "use inline";
  if (!heldAsInt32(size) || size < 0 || encoding !== undefined) return statics.slowlyWith(name, self, size, fill, encoding);
  if (fill === undefined && (name === "alloc" || areAllCleared)) return bufferOf(new Uint8Array(E.byteCount(size)));
  const made = bufferOf(staleBytes(E.byteCount(size)));
  return fill === undefined || fillWith(made.bytes(), fill) ? made : statics.slowlyWith(name, self, size, fill);
}

function addStatics(c: JSObject): void {
  statics.add(c, "from", (self, args) =>
    or(from(args.at(0), args.at(1), args.at(2)), statics, "from", self, args.at(0), args.at(1), args.at(2)),
  );
  statics.add(c, "alloc", (self, args) => alloc("alloc", self, args.at(0), args.at(1), args.at(2)));
  statics.add(c, "allocUnsafe", (self, args) => alloc("allocUnsafe", self, args.at(0), undefined, undefined));
  statics.add(c, "allocUnsafeSlow", (self, args) => alloc("allocUnsafeSlow", self, args.at(0), undefined, undefined));
  for (const name of ["from", "alloc", "allocUnsafe", "allocUnsafeSlow"]) E.toObject(c.getProp(atom(name))).flags |= E.O.Constructor;
  statics.add(c, "concat", (self, args) => {
    const all = concat(args.at(0), args.at(1));
    return all !== EMPTY ? all : statics.slowly("concat", self, args);
  });
  statics.add(c, "byteLength", (self, args) => {
    "use open";
    "use name byteLength";
    const v = args.at(0);
    if (typeof v === "string" && args.at(1) === undefined) return utf8Length(v);
    return or(byteLength(v, args.at(1)), statics, "byteLength", self, v, args.at(1));
  });
  statics.add(c, "compare", (self, args) => {
    const a = args.at(0);
    const b = args.at(1);
    return a instanceof Uint8Elements && b instanceof Uint8Elements
      ? compare(a.bytes(), b.bytes())
      : statics.slowlyWith("compare", self, a, b);
  });
  statics.add(c, "isBuffer", (self, args) => {
    "use open";
    "use name isBuffer";
    const v = args.at(0);
    return !(v instanceof JSObject) ? false : v.shape.proto === plainShape.proto || statics.slowlyWith("isBuffer", self, v);
  });
  E.markBufferTest(c);
}

function addSearches(proto: JSObject): void {
  methods.add(proto, "indexOf", (self, args) => {
    const at = search(self, args, true);
    return at === -2 ? methods.slowly("indexOf", self, args) : at;
  });
  methods.add(proto, "lastIndexOf", (self, args) => {
    const at = search(self, args, false);
    return at === -2 ? methods.slowly("lastIndexOf", self, args) : at;
  });
  methods.add(proto, "includes", (self, args) => {
    const at = search(self, args, true);
    return at === -2 ? methods.slowly("includes", self, args) : at >= 0;
  });
}

function compareAll(self: JS, other: JS): JS {
  "use noinline";
  if (!(self instanceof Uint8Elements && other instanceof Uint8Elements)) return methods.slowlyWith("compare", self, other);
  return compare(self.bytes(), other.bytes());
}

function addMethods(proto: JSObject): void {
  methods.add(proto, "toString", (self, args) =>
    or(textOf(self, encodingIn(args.at(0)), args.at(1), args.at(2)), methods, "toString", self, args.at(0), args.at(1), args.at(2)),
  );
  methods.add(proto, "write", (self, args) => writeAsAsked(self, args.at(0), args.at(1), args.at(2), args.at(3)));
  methods.add(proto, "copy", (self, args) => copy(self, args.at(0), args.at(1), args.at(2), args.at(3)));
  methods.add(proto, "fill", (self, args) => fill(self, args.at(0), args.at(1), args.at(2), args.at(3)));
  methods.add(proto, "slice", (self, args) => or(part(self, args.at(0), args.at(1)), methods, "slice", self, args.at(0), args.at(1)));
  methods.add(proto, "subarray", (self, args) => or(part(self, args.at(0), args.at(1)), methods, "subarray", self, args.at(0), args.at(1)));
  methods.add(proto, "toJSON", (self, args) => or(toJSON(self), methods, "toJSON", self, undefined, undefined));
  methods.add(proto, "swap16", (self, args) => or(swapped(self, 2), methods, "swap16", self, undefined, undefined));
  methods.add(proto, "swap32", (self, args) => or(swapped(self, 4), methods, "swap32", self, undefined, undefined));
  methods.add(proto, "swap64", (self, args) => or(swapped(self, 8), methods, "swap64", self, undefined, undefined));
  methods.add(proto, "equals", (self, args) => {
    const other = args.at(0);
    if (!(self instanceof Uint8Elements) || !(other instanceof Uint8Elements)) return methods.slowly("equals", self, args);
    return isSame(self.bytes(), other.bytes());
  });
  methods.add(proto, "compare", (self, args) => (args.length > 1 ? methods.slowly("compare", self, args) : compareAll(self, args.at(0))));
  for (const name of ["utf8", "ucs2", "utf16le", "latin1", "ascii", "base64", "base64url", "hex"]) {
    const how = encodingIn(name);
    const slices = atom(name + "Slice");
    const writes = atom(name + "Write");
    methods.add(proto, slices, (self, args) =>
      or(textOf(self, how, args.at(0), args.at(1)), methods, slices, self, args.at(0), args.at(1)),
    );
    methods.add(proto, writes, (self, args) =>
      or(write(self, args.at(0), args.at(1), args.at(2), how), methods, writes, self, args.at(0), args.at(1), args.at(2)),
    );
  }
}

function isWhole(v: JS): v is Uint8Elements {
  return v instanceof Uint8Elements && !v.block.isDetached;
}

/** Undefined unless it is usual */
export function usualBuffer(value: JS, second: JS, third: JS): JS {
  const made = plainShape !== E.NO_SHAPE ? from(value, second, third) : EMPTY;
  return made === EMPTY ? undefined : made;
}

export function hastenBuffers(c: JSObject, proto: JSObject, exports: JSObject): void {
  plainShape = E.rootShape(proto).special();
  home = realm;
  addStatics(c);
  addMethods(proto);
  addSearches(proto);
  addAccessors(proto);
  others.add(exports, "isUtf8", (self, args) => {
    const v = args.at(0);
    return isWhole(v) ? isUtf8(v.bytes()) : others.slowlyWith("isUtf8", self, v);
  });
  others.add(exports, "isAscii", (self, args) => {
    const v = args.at(0);
    return isWhole(v) ? asciiLength(v.bytes()) === v.length : others.slowlyWith("isAscii", self, v);
  });
}
