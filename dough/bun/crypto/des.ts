"use dough";
"use on demand";
// DES and triple DES (FIPS 46-3), for old files and peers. No table is indexed by a secret.
import { and, as16, as32, as64, as8, blocksBefore, check, declassify, eq, int, lane, load, load64, mulAdd16, mulAdd8, or, pick32, rotl32, shlEach32, shlEach64 } from "dough";
import { shr, shrSigned, shuffle, simd128, simd256, splat32, splat64, splat8, store64, swap64, topBits, u64, u64x2, wrapU64, xor, zipHigh, zipLow } from "dough";
import type { Cpu } from "dough";
import { big64, fromHex } from "./bytes.ts";
import type { In } from "./bytes.ts";

/** Which bit each one comes from. The highest is 1. */
const FIRST = fromHex("3a322a221a120a023c342c241c140c043e362e261e160e06403830282018100839312921191109013b332b231b130b033d352d251d150d053f372f271f170f07");
const LAST = new Uint8Array(64);
for (let i = 0; i < 64; i++) LAST[FIRST[i] - 1] = i + 1;
const MIXED = fromHex("100714151d0c1c11010f171a05121f0a0208180e201b0309130d1e06160b0419");
const KEPT = fromHex("39312921191109013a322a221a120a023b332b231b130b033c342c243f372f271f170f073e362e261e160e063d352d251d150d051c140c04");
const CHOSEN = fromHex("0e110b180105031c0f06150a17130c041a0810071b140d0229341f252f371e28332d21302c31273822352e2a32241d20");
const DIGITS = fromHex(
  "e4d12fb83a6c59070f74e2d1a6cb953841e8d62bfc973a50fc8249175b3ea06df18e6b34972dc05a3d47f28ec01a69b50e7ba4d158c6932fd8a13f42b67c05e9" +
    "a09e63f51dc7b428d709346a285ecbf1d6498f30b12c5ae71ad069874fe3b52c7de3069a1285bc4fd8b56f03472c1ae9a690cb7df13e52843f06a1d8945bc72e" +
    "2c417ab6853fd0e9eb2c47d150fa3986421bad78f9c5630eb8c71e2d6f09a453c1af92680d34e75baf427c9561de0b389ef528c3704a1db6432c95fabe17608d" +
    "4b2ef08d3c975a61d0b7491ae35c2f8614bdc37eaf6805926bd814a7950fe23cd2846fb1a93e50c71fd8a374c56b0e927b419ce206adf35821e74a8dfc90356b",
);
/** The six bits for each box are in a byte. Which box has which, from the lowest */
const ORDER = [6, 4, 2, 0, 7, 5, 3, 1];
/** In that order, by the six bits as they come. */
const BOXES = new Uint8Array(512);
for (let i = 0; i < 512; i++) {
  const at = (ORDER[i >> 6] << 6) | (i & 32) | ((i & 1) << 4) | ((i >> 1) & 15);
  BOXES[i] = (DIGITS[at >> 1] >> (~at & 1) * 4) & 15;
}
for (let i = 0; i < 32; i++) MIXED[i] = ORDER.indexOf((MIXED[i] - 1) >> 2) * 4 + ((MIXED[i] - 1) & 3) + 1;

function lowHalf(x: u64): u32 {
  "use inline";
  return int(x & 0xffffffffn);
}

function spread(half: u32): u64 {
  "use inline";
  return u64(rotl32(half, 29) & 0x3f3f3f3f) | wrapU64(u64(rotl32(half, 1) & 0x3f3f3f3f) << 32n);
}

/**
 * A lane for each box. For each bit that comes out of it: what it is for the six bits up to 31, the first in the highest bit, what for the others,
 * and where it goes in the two halves of what is spread.
 */
const TRUTHS = new Uint32Array(128);
for (let i = 0; i < 2048; i++) TRUTHS[(i & 3) * 32 + ((i >> 7) & 1) * 8 + (i >> 8)] |= ((BOXES[i >> 2] >> (i & 3)) & 1) << (~(i >> 2) & 31);
for (let i = 0; i < 32; i++) {
  const to = spread((0x80000000 >>> i) >>> 0), at = (~(MIXED[i] - 1) & 3) * 32 + ((MIXED[i] - 1) >> 2);
  TRUTHS[at + 16] = lowHalf(to);
  TRUTHS[at + 24] = lowHalf(to >> 32n);
}
const TO_LANES = new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7].map(i => 0x80808000 + i));
const COLUMNS = new BigUint64Array([7n, 5n, 3n, 1n, 6n, 4n, 2n, 0n, 7n, 6n, 5n, 4n, 3n, 2n, 1n, 0n]);

function permuted(x: Secret<u64>, size: u8, from: Uint8Array): Secret<u64> {
  let y: u64 = 0n;
  for (const place of from) y = wrapU64(y << 1n) | ((x >> u64((size - place) & 63)) & 1n);
  return y;
}

function substituted(sixes: Secret<u64>): Secret<u64> {
  check(BOXES.length >= 512);
  const d = simd128();
  const v = as8(u64x2(sixes, 0n));
  const lower = and(v, splat8(d, 15)), upper = and(as8(shr(as16(v), 4)), splat8(d, 3));
  let found = splat8(d, 0);
  for (let box = 0; box < 8; box++) {
    const mine = as8(u64x2(255n << u64(box * 8), 0n));
    for (let quarter = 0; quarter < 4; quarter++) found = or(found, and(and(shuffle(load(d, BOXES, box * 64 + quarter * 16), lower), eq(upper, splat8(d, quarter))), mine));
  }
  const bytes = mulAdd8(found, as8(splat32(d, 0x01100110)));
  const halves = as64(mulAdd16(bytes, as16(splat32(d, 0x00010100))));
  return wrapU64((lane(halves, 0) & 0xffffn) << 16n) | (lane(halves, 0) >> 32n);
}

export class Des implements Value {
  /** For each of the passes, in the order in which they are used. */
  private readonly keys: Secret<BigUint64Array>;

  /** The key has 8, 16 or 24 bytes. */
  constructor(key: In, toDecrypt: boolean) {
    const passes = key.length === 8 ? 1 : 3;
    this.keys = new BigUint64Array(passes * 16);
    for (let pass = 0; pass < passes; pass++) {
      const both = permuted(big64(key, (pass * 8) % key.length), 64, KEPT);
      let c = both >> 28n, d = both & 0xfffffffn;
      for (let i = 0; i < 16; i++) {
        const by: u64 = i < 2 || i === 8 || i === 15 ? 1n : 2n;
        c = (wrapU64(c << by) | (c >> (28n - by))) & 0xfffffffn;
        d = (wrapU64(d << by) | (d >> (28n - by))) & 0xfffffffn;
        const chosen = permuted(wrapU64(c << 28n) | d, 56, CHOSEN);
        let sixes: u64 = 0n;
        for (let box = 0; box < 8; box++) sixes |= wrapU64(((chosen >> u64(42 - 6 * box)) & 63n) << u64(8 * ORDER.indexOf(box)));
        const at = pass * 16 + (pass === 1 ? 15 - i : i);
        this.keys[toDecrypt ? this.keys.length - 1 - at : at] = sixes;
      }
    }
  }

  private slowly(x: Secret<u64>): Secret<u64> {
    const start = permuted(swap64(x), 64, FIRST);
    let left = lowHalf(start >> 32n), right = lowHalf(start);
    for (let i = 0; i < this.keys.length; i++) {
      [left, right] = [right, (left ^ lowHalf(permuted(substituted(spread(right) ^ this.keys[i]), 32, MIXED))) >>> 0];
      if ((i & 15) === 15) [left, right] = [right, left];
    }
    return swap64(permuted(wrapU64(u64(left) << 32n) | u64(right), 64, LAST));
  }

  /** A shift by 32 or more leaves nothing. */
  private quickly(d: Cpu<256, "avx2">, x: Secret<u64>): Secret<u64> {
    check(TRUTHS.length >= 128 && TO_LANES.length >= 8 && COLUMNS.length >= 16);
    const column = (v: U64<256>, at: int): u64 => topBits(as8(shlEach64(d, v, load(d, COLUMNS, at))));
    const begun = (at: int): U32<256> => as32(splat64(d, spread(lowHalf(column(splat64(d, x), at)))));
    const ended = (v: U32<256>): U8<256> => {
      const middle = and(v, splat32(d, 0x1e1e1e1e));
      return as8(splat32(d, (rotl32(lane(middle, 0), 3) | rotl32(lane(middle, 1), 31)) >>> 0));
    };
    let left = begun(0), right = begun(4);
    for (let i = 0; i < this.keys.length; i++) {
      const low = as32(shuffle(as8(xor(right, as32(splat64(d, this.keys[i])))), as8(load(d, TO_LANES, 0)))), high = xor(low, splat32(d, 32));
      const isSet = (at: int) => shrSigned(or(shlEach32(d, load(d, TRUTHS, at), low), shlEach32(d, load(d, TRUTHS, at + 8), high)), 31);
      const a = isSet(0), b = isSet(32), c = isSet(64), e = isSet(96);
      const to = (v: U32<256>, at: int) => and(v, load(d, TRUTHS, at));
      const placed = (at: int) => xor(xor(to(a, at), to(b, at + 32)), xor(to(c, at + 64), to(e, at + 96)));
      const even = placed(16), odd = placed(24);
      const pairs = xor(zipLow(even, odd), zipHigh(even, odd)), half = xor(pairs, pick32(pairs, 2, 3, 0, 1));
      [left, right] = [right, xor(xor(left, half), blocksBefore(half, half))];
      if ((i & 15) === 15) [left, right] = [right, left];
    }
    const both = as64(zipLow(ended(left), ended(right)));
    return column(both, 8) | wrapU64(column(both, 12) << 32n);
  }

  private block(x: Secret<u64>): Secret<u64> {
    const d = simd256();
    return d !== null ? this.quickly(d, x) : this.slowly(x);
  }

  /** Whole blocks in CBC, or in ECB if `chain` is empty. */
  encrypt(chain: Uint8Array, input: In, out: Uint8Array): void {
    for (let at = 0; at + 8 <= input.length; at += 8) {
      store64(out, at, declassify(this.block(load64(input, at) ^ (chain.length > 0 ? load64(chain, 0) : 0n))));
      chain.set(out.subarray(at, at + chain.length));
    }
  }

  decrypt(chain: Uint8Array, input: Uint8Array, out: Uint8Array): void {
    for (let at = 0; at + 8 <= input.length; at += 8) {
      const sealed = load64(input, at), before = chain.length > 0 ? load64(chain, 0) : 0n;
      chain.set(input.subarray(at, at + chain.length));
      store64(out, at, declassify(this.block(sealed) ^ before));
    }
  }
}
