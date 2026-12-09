"use on demand";
"use among threads";
import { zeros } from "../../../rust/buf.ts";
import { type Bytes, cut, kept } from "../../../rust/bytes.ts";
import { nextPowerOfTwo, rotateLeftU32 } from "../../../rust/integers.ts";
import { Pulled, Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { int, load32, u64 } from "dough";

/** oxc's `identHash` of a name, limited to the bits hashbrown picks the bucket by. */
export function tableOfOxcHash(name: Bytes): u32 {
  const len = name.length;
  let hash: u32;
  switch (len) {
    case 0:
      hash = 0;
      break;
    case 1:
    case 2:
    case 3: {
      const at = Math.trunc(len / 2);
      const at2 = len - 1;
      const packed =
        (((0 < name.length ? name[0] : 0) << 16) | ((at < name.length ? name[at] : 0) << 8) | (at2 < name.length ? name[at2] : 0)) >>> 0;
      const product: u64 = u64((packed ^ SEEDS[0]) >>> 0) * u64((packed ^ SEEDS[1]) >>> 0);
      hash = (int(product & 0xffffffffn) ^ int(product >> 32n)) >>> 0;
      break;
    }
    case 4:
    case 5:
    case 6:
    case 7:
    case 8: {
      const at = 0 as usize;
      const to = at + 4;
      const bytes = at <= to && to <= name.length ? cut(name, at, to) : null;
      const bytes2 = bytes !== null ? (bytes.length === 4 ? kept(bytes) : null) : null;
      const at2 = len - 4;
      const to2 = at2 + 4;
      const bytes3 = at2 <= to2 && to2 <= name.length ? cut(name, at2, to2) : null;
      const bytes4 = bytes3 !== null ? (bytes3.length === 4 ? kept(bytes3) : null) : null;
      const product: u64 = u64((load32(bytes2 ?? zeros(4), 0) ^ SEEDS[0]) >>> 0) * u64((load32(bytes4 ?? zeros(4), 0) ^ SEEDS[1]) >>> 0);
      hash = (int(product & 0xffffffffn) ^ int(product >> 32n)) >>> 0;
      break;
    }
    case 9:
    case 10:
    case 11:
    case 12:
    case 13:
    case 14:
    case 15:
    case 16: {
      const at = 0 as usize;
      const to = at + 4;
      const bytes = at <= to && to <= name.length ? cut(name, at, to) : null;
      const bytes2 = bytes !== null ? (bytes.length === 4 ? kept(bytes) : null) : null;
      const at2 = Math.trunc(len / 2) - 2;
      const to2 = at2 + 4;
      const bytes3 = at2 <= to2 && to2 <= name.length ? cut(name, at2, to2) : null;
      const bytes4 = bytes3 !== null ? (bytes3.length === 4 ? kept(bytes3) : null) : null;
      const at3 = len - 4;
      const to3 = at3 + 4;
      const bytes5 = at3 <= to3 && to3 <= name.length ? cut(name, at3, to3) : null;
      const bytes6 = bytes5 !== null ? (bytes5.length === 4 ? kept(bytes5) : null) : null;
      const product =
        u64((load32(bytes2 ?? zeros(4), 0) ^ load32(bytes4 ?? zeros(4), 0) ^ SEEDS[0]) >>> 0) *
        u64((load32(bytes6 ?? zeros(4), 0) ^ SEEDS[1]) >>> 0);
      hash = (int(product & 0xffffffffn) ^ int(product >> 32n)) >>> 0;
      break;
    }
    default: {
      const at = 0 as usize;
      const to = at + 4;
      const bytes = at <= to && to <= name.length ? cut(name, at, to) : null;
      const bytes2 = bytes !== null ? (bytes.length === 4 ? kept(bytes) : null) : null;
      const at2 = Math.trunc(len / 3);
      const to2 = at2 + 4;
      const bytes3 = at2 <= to2 && to2 <= name.length ? cut(name, at2, to2) : null;
      const bytes4 = bytes3 !== null ? (bytes3.length === 4 ? kept(bytes3) : null) : null;
      const at3 = Math.trunc((2 * len) / 3);
      const to3 = at3 + 4;
      const bytes5 = at3 <= to3 && to3 <= name.length ? cut(name, at3, to3) : null;
      const bytes6 = bytes5 !== null ? (bytes5.length === 4 ? kept(bytes5) : null) : null;
      const at4 = len - 4;
      const to4 = at4 + 4;
      const bytes7 = at4 <= to4 && to4 <= name.length ? cut(name, at4, to4) : null;
      const bytes8 = bytes7 !== null ? (bytes7.length === 4 ? kept(bytes7) : null) : null;
      const product =
        u64((load32(bytes2 ?? zeros(4), 0) ^ load32(bytes4 ?? zeros(4), 0) ^ SEEDS[0]) >>> 0) *
        u64((load32(bytes6 ?? zeros(4), 0) ^ load32(bytes8 ?? zeros(4), 0) ^ SEEDS[1]) >>> 0);
      hash = (int(product & 0xffffffffn) ^ int(product >> 32n)) >>> 0;
    }
  }
  return (hash ^ rotateLeftU32(len >>> 0, 16)) >>> 0;
}

const SEEDS: [u32, u32] = [0x9e3779b9, 0x85ebca6b];

/**
 * The number of buckets hashbrown probes in one step on x86-64. On arm64 it's 8, so oxlint itself prints a different
 * order there. Our output doesn't depend on the machine.
 */
const GROUP: usize = 16;

const FREE: u32 = 0xffffffff;

/** Stores `index` in the first free bucket hashbrown finds for `hash`. The table must have a free bucket. */
function put(table: Lasting<u32[]>, hash: u32, index: u32): void {
  const mask = table.length - 1;
  let at: usize = hash & mask;
  let stride: usize = 0;
  for (;;) {
    const end = Math.min(GROUP, table.length);
    const all = pinned(new Vec<usize>());
    all.reserve(end);
    for (let item = 0; item < end; item++) all.push(item);
    const left = new Pulled<usize>(all.all());
    let free: usize | null = null;
    while (!!left.has()) {
      const item = left.take();
      const item2 = (at + item) & mask;
      if (table[item2] === FREE) {
        free = item2;
        break;
      }
    }
    if (free !== null) {
      table[free] = index;
      return;
    }
    stride += GROUP;
    at = (at + stride) & mask;
  }
}

/**
 * The same for a hashbrown table with any hasher. `hashes` holds the low half of each key's hash, in insertion order.
 * `capacity` is what the table was created with (`withCapacity`, `collect`), or 0 for `new`.
 */
export function hashbrownTableOrder(hashes: Lasting<u32[]>, capacity: usize): Vec<u32> {
  let x: usize;
  switch (capacity) {
    case 0:
      x = 0;
      break;
    case 1:
    case 2:
    case 3:
      x = 4;
      break;
    case 4:
    case 5:
    case 6:
    case 7:
      x = 8;
      break;
    default:
      x = nextPowerOfTwo(Math.trunc((capacity * 8) / 7));
  }
  let table: Pinned<Vec<u32>> = vecOf(filled(x, FREE));
  for (let count = 0; count < hashes.length; count++) {
    const hash = hashes[count];
    const buckets = table.length;
    let x: usize;
    switch (buckets) {
      case 0:
        x = 0;
        break;
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case 7:
      case 8:
        x = buckets - 1;
        break;
      default:
        x = Math.trunc(buckets / 8) * 7;
    }
    if (count === x) {
      const wanted = count + 1;
      let x2: usize;
      switch (wanted) {
        case 0:
          x2 = 0;
          break;
        case 1:
        case 2:
        case 3:
          x2 = 4;
          break;
        case 4:
        case 5:
        case 6:
        case 7:
          x2 = 8;
          break;
        default:
          x2 = nextPowerOfTwo(Math.trunc((wanted * 8) / 7));
      }
      const grown = pinned(vecOf(filled<u32>(x2, FREE)));
      for (const index of table.all()) {
        if (index === FREE) continue;
        put(grown.all(), hashes[index], index);
      }
      table = grown;
    }
    put(table.all(), hash, count >>> 0);
  }
  table.retain(given => given !== FREE);
  return table.moved();
}
