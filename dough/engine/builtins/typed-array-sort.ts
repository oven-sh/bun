"use dough";
import { int, load16, load32, load64, makeRoom, store16, store32, store64, u64 } from "dough";
import { byteCount, Elem, TypedArray } from "../index.ts";
import { isFloat, isSigned } from "./typed-array-raw.ts";

/** How the bits of an element become a key that is ordered as the elements are, with NaN last. */
class Order implements Value {
  readonly sign: u64;
  /** What is flipped in a key whose element has the sign bit set, and in the others. */
  readonly ifSet: u64;
  readonly ifClear: u64;
  readonly infinity: u64;
  readonly nan: u64;

  constructor(a: TypedArray) {
    const infinity = a.size === 2 ? 0x7c00n : a.size === 4 ? 0x7f800000n : 0x7ff0000000000000n;
    this.sign = 1n << u64(a.size * 8 - 1);
    this.ifClear = isSigned(a.kind) ? this.sign : 0n;
    this.ifSet = isFloat(a.kind) ? this.sign | (this.sign - 1n) : this.ifClear;
    this.infinity = isFloat(a.kind) ? infinity : 0xffffffffffffffffn;
    this.nan = a.size === 2 ? 0x7e00n : a.size === 4 ? 0x7fc00000n : 0x7ff8000000000000n;
  }

  key(bits: u64): u64 {
    const x = (bits & (this.sign - 1n)) > this.infinity ? this.nan : bits;
    return x ^ ((x & this.sign) !== 0n ? this.ifSet : this.ifClear);
  }

  bits(key: u64): u64 {
    return key ^ ((key & this.sign) !== 0n ? this.ifClear : this.ifSet);
  }
}

function sortBy<T extends number | bigint>(bytes: Uint8Array, size: Int<1, 8>, read: (at: int) => T, write: (at: int, key: T) => void): void {
  "use inline";
  const keys: T[] = [];
  makeRoom(keys, byteCount(bytes.length) >>> (size >> 1 === 4 ? 3 : size >> 1));
  for (let at = 0; at + size <= bytes.length; at += size) keys.push(read(at));
  keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (let i = 0, at = 0; i < keys.length && at + size <= bytes.length; i++, at += size) write(at, keys[i]);
}

function countBytes(bytes: Uint8Array, flip: u8): void {
  const counts = new Uint32Array(1024);
  let at = 0;
  // Neighbours are often the same, and would wait for each other.
  for (; at + 4 <= bytes.length; at += 4) for (let k = 0; k < 4; k++) counts[k * 256 + (bytes[at + k] ^ flip)]++;
  for (; at < bytes.length; at++) counts[bytes[at] ^ flip]++;
  at = 0;
  for (let key = 0; key < 256; key++) {
    const count = counts[key] + counts[key + 256] + counts[key + 512] + counts[key + 768];
    if (count > 0) bytes.fill(key ^ flip, at, at + count);
    at += count;
  }
}

function countHalves(bytes: Uint8Array, order: Order): void {
  const counts = new Uint32Array(65536);
  for (let at = 0; at + 2 <= bytes.length; at += 2) counts[int(order.key(u64(load16(bytes, at))))]++;
  let at = 0;
  for (let key = 0; key < 65536; key++) {
    const bits = int(order.bits(u64(key))) & 0xffff;
    for (let left = counts[key]; left > 0; left--, at += 2) store16(bytes, at, bits);
  }
}

export function sortElements(a: TypedArray): void {
  const bytes = a.bytes();
  const order = new Order(a);
  const key = (bits: u32): u32 => int(order.key(u64(bits))) >>> 0;
  const bits = (key: u32): u32 => int(order.bits(u64(key))) >>> 0;
  if (a.size === 1 && bytes.length > 29) countBytes(bytes, a.kind === Elem.I8 ? 128 : 0);
  else if (a.size === 1) sortBy<u32>(bytes, 1, at => key(bytes[at]), (at, k) => void (bytes[at] = bits(k)));
  else if (a.size === 2 && bytes.length > 131072) countHalves(bytes, order);
  else if (a.size === 2) sortBy<u32>(bytes, 2, at => key(load16(bytes, at)), (at, k) => store16(bytes, at, bits(k) & 0xffff));
  else if (a.size === 4) sortBy<u32>(bytes, 4, at => key(load32(bytes, at)), (at, k) => store32(bytes, at, bits(k)));
  else sortBy<u64>(bytes, 8, at => order.key(load64(bytes, at)), (at, k) => store64(bytes, at, order.bits(k)));
}
