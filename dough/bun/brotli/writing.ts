"use dough";
// The data of a meta-block. An item has up to 27 bits at the top, and how many they are at the bottom.
import { add, and, as32, as64, as8, at256, check, choose, gt, isInside, load, load16, load32, load64, max32, or, requires } from "dough";
import {
  shl,
  shlEach32,
  shr,
  shrEach32,
  shrEach64,
  simd128,
  simd256,
  simd512,
  splat32,
  splat64,
  store,
  store32,
  store64,
  sub,
  sum8,
  u64,
  xor,
} from "dough";
import {
  as16,
  chooseBits,
  evenBlocks,
  oddBlocks,
  permute8,
  permute8x2,
  splat8,
  topBits,
  unzip64,
  withAvx2,
  wrapU64,
  zipHigh,
  zipLow,
} from "dough";
import type { Cpu } from "dough";
import { Bits, areNotLong, canPack, endPacking, pack, packShort, startPacking } from "../lz/bits.ts";
import { MOST_MATCHES } from "../lz/packer.ts";
import { LAST, LITERALS, MOST_LITERALS } from "../lz/picking.ts";
import { EXTRA, LEAST, Lengths } from "./format.ts";
import { codeOf, COPIES, GATHERED, GROUPED_DISTANCES, INSERTS, LONG, OF_DISTANCE, OF_LENGTHS, SYMBOLS } from "./gathering.ts";
import { groups } from "./grouping.ts";

type Three<T> = [T, T, T];
type Four<T> = [T, T, T, T];
type Eight<T> = [T, T, T, T, T, T, T, T];
/** By symbol: the bits, and from bit 16 on how many they are. Those of literals, which follow for each group, are items. */
const CODES = GATHERED;
const LITERAL_CODES = CODES + 4 * (GROUPED_DISTANCES + 256);
/** Two items for a command and the distance in front of it. All bits are set if they take more. */
const JOINTS = LITERAL_CODES + 16384;
const WORDS = JOINTS + 8 * MOST_MATCHES + 256;
const ITEMS = WORDS + 4 * MOST_LITERALS + 256;
const MOST_ITEMS = 8192;
export const ALL = ITEMS + 4 * MOST_ITEMS + 65536;
const PICKS: Inline<Uint32Array, 64> = new Uint32Array(64);
for (let i = 0; i < 8; i++) PICKS[9 * i] = 0xffffffff;

/** The first four of each block are the first sixteen. */
const ACROSS: Inline<Uint8Array, 64> = new Uint8Array(64);
for (let i = 0; i < 64; i++) ACROSS[i] = ((i & 12) << 2) | ((i & 48) >> 2) | (i & 3);

export function setCodes<W extends Width>(
  d: Cpu<W>,
  work: Uint8Array,
  codes: Uint32Array,
  end: Int<1024, 1344>,
  literals: Uint32Array,
  trees: Int<1, 16>,
): void {
  check(work.length >= ALL && codes.length >= GROUPED_DISTANCES + 256 && literals.length >= 4096);
  const more = withAvx2(d);
  for (let i = 256; i < end; i += d.bytes >> 2) store(work, CODES + 4 * i, load(d, codes, i));
  for (let i = 0; i < 256 * trees; i += more === null ? 1 : d.bytes >> 2) {
    if (more === null)
      store32(work, LITERAL_CODES + 4 * i, (((literals[i] << 1) << (31 - (literals[i] >> 16))) | (literals[i] >> 16)) >>> 0);
    else {
      const some = load(d, literals, i);
      store(work, LITERAL_CODES + 4 * i, or(shlEach32(more, some, sub(splat32(d, 32), shr(some, 16))), shr(some, 16)));
    }
  }
}

/** From the bytes of the items that are not 0 */
function lookUpManyLiterals(d: Cpu<512, "avx2" | "avx512">, work: Uint8Array, count: Int<0, 131072>): void {
  "use noinline";
  requires(work.length >= ALL);
  for (let i = 0; i < 256; i++) for (const byte of [0, 2, 3] as const) work[ITEMS + 256 * byte + i] = work[LITERAL_CODES + 4 * i + byte];
  const quarters: Four<u8> = [0, 64, 128, 192];
  const table = (byte: Int<0, 3>): Four<U8<512>> => quarters.map(at => load(d, work, ITEMS + 256 * byte + at)) as Four<U8<512>>;
  const tables: Three<Four<U8<512>>> = [table(0), table(2), table(3)];
  const order = load(d, ACROSS, 0),
    none = splat8(d, 0);
  for (let i = 0; i < count; i += 64) {
    const some = permute8(d, load(d, work, LITERALS + i), order);
    const lookUp = (it: Four<U8<512>>): U8<512> =>
      chooseBits(d, topBits(some), permute8x2(d, it[2], it[3], some), permute8x2(d, it[0], it[1], some));
    const lengths = lookUp(tables[0]),
      low = lookUp(tables[1]),
      high = lookUp(tables[2]);
    const first = as16(zipLow(lengths, none)),
      ofFirst = as16(zipLow(low, high)),
      second = as16(zipHigh(lengths, none)),
      ofSecond = as16(zipHigh(low, high));
    store(work, WORDS + 4 * i, zipLow(first, ofFirst));
    store(work, WORDS + 4 * i + 64, zipHigh(first, ofFirst));
    store(work, WORDS + 4 * i + 128, zipLow(second, ofSecond));
    store(work, WORDS + 4 * i + 192, zipHigh(second, ofSecond));
  }
}

function lookUpLiterals(work: Uint8Array, count: Int<0, 131072>, inContext: boolean): void {
  "use noinline";
  requires(work.length >= ALL);
  if (!inContext) for (let i = 0; i < count; i++) store32(work, WORDS + 4 * i, load32(work, LITERAL_CODES + 4 * work[LITERALS + i]));
  else
    for (let i = 0; i < count; i++)
      store32(work, WORDS + 4 * i, load32(work, LITERAL_CODES + 1024 * (groups[work[LAST + i] & 63] & 15) + 4 * work[LITERALS + i]));
}

function join(d: Cpu<256, "avx2">, work: Uint8Array, count: Int<0, 32768>): void {
  "use noinline";
  requires(work.length >= ALL);
  const all = (x: u32): U32<256> => splat32(d, x);
  const picks: Eight<u8> = [0, 8, 16, 24, 32, 40, 48, 56];
  const masks = picks.map(at => load(d, PICKS, at & 56)) as Eight<U32<256>>;
  const item = (bits: U32<256>, length: U32<256>): U32<256> => or(shlEach32(d, bits, sub(all(32), length)), length);
  for (let at = 0; at < count; at += 8) {
    let command = all(0),
      distance = command;
    for (const i of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
      const one = all(load32(work, CODES + load16(work, SYMBOLS + 4 * (at + i))));
      const other = all(load32(work, CODES + load16(work, SYMBOLS + 4 * (at + i) - 2)));
      command = i === 0 ? one : choose(masks[i], one, command);
      distance = i === 0 ? other : choose(masks[i], other, distance);
    }
    const ofLengths = as32(load(d, work, OF_LENGTHS + 4 * at)),
      ofDistance = as32(load(d, work, OF_DISTANCE + 4 * at - 4));
    const rest = and(ofDistance, all(0x7ffffff));
    const first = add(shr(distance, 16), shr(ofDistance, 27));
    const over = sub(max32(first, all(27)), all(27));
    const second = add(add(shr(command, 16), shr(ofLengths, 27)), over);
    const whole = or(and(command, all(0xffff)), shlEach32(d, and(ofLengths, all(0x7ffffff)), shr(command, 16)));
    const isLong = gt(second, all(27));
    const one = or(item(or(and(distance, all(0xffff)), shlEach32(d, rest, shr(distance, 16))), sub(first, over)), isLong);
    const other = or(item(or(shlEach32(d, whole, over), shrEach32(d, rest, sub(all(27), shr(distance, 16)))), second), isLong);
    store(work, JOINTS + 8 * at, evenBlocks(zipLow(one, other), zipHigh(one, other)));
    store(work, JOINTS + 8 * at + 32, oddBlocks(zipLow(one, other), zipHigh(one, other)));
  }
}

/** It says where the items end then. */
function putLong(work: Uint8Array, command: Int<0, 32767>, from: Int<0, 8191>): Int<0, 8200> {
  "use noinline";
  requires(work.length >= ALL);
  let at = from;
  const put = (bits: u32, length: int): void =>
    store32(work, ITEMS + 4 * (at++ & 16383), (((bits << 1) << ((31 - length) & 31)) | length) >>> 0);
  const distance = load32(work, CODES + load16(work, SYMBOLS + 4 * command - 2)),
    ofDistance = load32(work, OF_DISTANCE + 4 * command - 4);
  const code = load32(work, CODES + load16(work, SYMBOLS + 4 * command)),
    ofLengths = load32(work, OF_LENGTHS + 4 * command);
  put(distance & 0xffff, distance >> 16);
  put(ofDistance & 0x7ffffff, ofDistance >>> 27);
  put(code & 0xffff, code >> 16);
  if (ofLengths !== LONG) put(ofLengths & 0x7ffffff, ofLengths >>> 27);
  for (const kind of [Lengths.Insert, Lengths.Copy] as const) {
    if (ofLengths !== LONG) break;
    const length = load32(work, (kind === Lengths.Insert ? INSERTS : COPIES) + 4 * command);
    const it = kind + codeOf(kind, length);
    put((length - LEAST[it]) >>> 0, EXTRA[it]);
  }
  return Math.min(at, 8200);
}

function putSome(bits: Bits, out: Uint8Array, items: Uint8Array, from: int, to: int): void {
  for (let at = from; at < to; at += 4) {
    const item = load32(items, at);
    bits.put(out, u64(item) >> u64(32 - (item & 31)), item & 31);
  }
}

/** Sixteen or eight at a time, until they do not fit. It says how far it has come. */
function putMany<W extends Width>(d: Cpu<W, "avx2">, bits: Bits, out: Uint8Array, items: Uint8Array, from: int): int {
  "use noinline";
  if (items.length < 2 * d.bytes || out.length < 128) return from;
  const upper = splat64(d, 0xffffffff00000000n);
  const room = out.length - 127;
  const twos = (some: U32<W>): [U64<W>, U64<W>] => {
    const lengths = and(some, splat32(d, 31));
    const bare = as64(xor(some, lengths));
    return [or(and(bare, upper), shrEach64(d, shl(bare, 32), shr(as64(lengths), 32))), sum8(as8(lengths))];
  };
  let p = startPacking(d, bits);
  let at = from;
  for (; isInside(at, items.length + 1 - 2 * d.bytes) && isInside(p.at, room); at += 2 * d.bytes) {
    const [a, ofA] = twos(as32(load(d, items, at)));
    const [b, ofB] = twos(as32(load(d, items, at + d.bytes)));
    const ofOdd = unzip64(zipHigh(ofA, ofB));
    const lengths = add(unzip64(zipLow(ofA, ofB)), ofOdd);
    const words = or(unzip64(zipHigh(a, b)), shrEach64(d, unzip64(zipLow(a, b)), ofOdd));
    if (canPack(d, lengths)) p = pack(d, out, p, words, lengths);
    else if (areNotLong(d, lengths)) p = packShort(d, out, p, words, lengths);
    else {
      p = packShort(d, out, p, a, ofA);
      check(isInside(p.at, room + 64));
      p = packShort(d, out, p, b, ofB);
    }
  }
  endPacking(d, bits, p);
  return at;
}

function putItems(bits: Bits, out: Uint8Array, items: Uint8Array): void {
  const most = simd512();
  const more = simd256();
  for (let at = 0; at < items.length;) {
    if (most !== null) at = putMany(at256(most), bits, out, items, putMany(most, bits, out, items, at));
    else if (more !== null) at = putMany(more, bits, out, items, at);
    const end = more === null ? items.length : Math.min(at + 64, items.length);
    putSome(bits, out, items, at, end);
    at = end;
  }
}

function interleave<W extends Width>(d: Cpu<W>, bits: Bits, out: Uint8Array, work: Uint8Array, count: Int<0, 32768>): void {
  "use noinline";
  requires(work.length >= ALL);
  let items = 0;
  let literal = 0;
  for (let i = 0; i < count; i++) {
    const joint = load64(work, JOINTS + 8 * i);
    const inserts = load32(work, INSERTS + 4 * i);
    store64(work, ITEMS + 4 * items, joint);
    items = joint === 0xffffffffffffffffn ? putLong(work, i, items & 8191) : items + 2;
    store(work, ITEMS + 4 * items, load(d, work, WORDS + 4 * literal));
    if (d.bytes === 16) store(work, ITEMS + 4 * items + 16, load(d, work, WORDS + 4 * literal + 16));
    if (inserts > 8 || items > MOST_ITEMS - 128) {
      if (inserts <= 64 && items <= MOST_ITEMS - 128) {
        for (let k = 8; k < inserts; k += d.bytes >> 2) store(work, ITEMS + 4 * (items + k), load(d, work, WORDS + 4 * (literal + k)));
      } else {
        putItems(bits, out, work.subarray(ITEMS, ITEMS + 4 * items));
        putItems(bits, out, work.subarray(WORDS + 4 * literal, WORDS + 4 * (literal + inserts)));
        items = -inserts;
      }
    }
    items = (items + inserts) & 8191;
    literal = (literal + inserts) & 0x1ffff;
  }
  putItems(bits, out, work.subarray(ITEMS, ITEMS + 4 * items));
}

/** The distance of the last command is written if `hasLast`. */
export function putCommands(
  bits: Bits,
  out: Uint8Array,
  work: Uint8Array,
  commands: Int<0, 32768>,
  literals: Int<0, 131072>,
  inContext: boolean,
  hasLast: boolean,
): void {
  check(work.length >= ALL);
  const most = simd512();
  const more = simd256();
  store32(work, SYMBOLS - 4, 0);
  store32(work, OF_DISTANCE - 4, 0);
  if (most !== null && !inContext && literals > 512) lookUpManyLiterals(most, work, literals);
  else lookUpLiterals(work, literals, inContext);
  if (most !== null) join(at256(most), work, commands);
  else if (more !== null) join(more, work, commands);
  else work.fill(255, JOINTS, JOINTS + 8 * commands);
  if (more !== null) interleave(more, bits, out, work, commands);
  else interleave(simd128(), bits, out, work, commands);
  if (!hasLast) return;
  const code = load32(work, CODES + load16(work, SYMBOLS + 4 * commands - 2)),
    extra = load32(work, OF_DISTANCE + 4 * commands - 4);
  bits.put(out, u64(code & 0xffff) | wrapU64(u64(extra & 0x7ffffff) << u64((code >> 16) & 15)), ((code >> 16) & 15) + (extra >>> 27));
}
