"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { rotateLeftU64 } from "../../rust/integers.ts";
import { Wide } from "../../rust/wide.ts";
import { i64, int, load32, load64, u64, wrapU64 } from "dough";

const SEED1: u64 = 0x243f6a8885a308d3n;
const SEED2: u64 = 0x13198a2e03707344n;
const PREVENT_TRIVIAL_ZERO_COLLAPSE: u64 = 0xa4093822299f31d0n;

function multiplyMix(x: u64, y: u64): u64 {
  "use inline";
  // The following code path is only fast if 64-bit to 128-bit widening
  // multiplication is supported by the architecture. Most 64-bit
  // architectures except SPARC64 and Wasm64 support it. However, the target
  // pointer width doesn't always indicate that we are dealing with a 64-bit
  // architecture, as there are ABIs that reduce the pointer width, especially
  // on AArch64 and x86-64. WebAssembly (regardless of pointer width) supports
  // 64-bit to 128-bit widening multiplication with the `wide-arithmetic`
  // proposal.
  // Unfortunately both 2^64 + 1 and 2^64 - 1 have small prime factors,
  // otherwise combining with + or - could result in a really strong hash, as:
  //     x * y = 2^64 * hi + lo = (-1) * hi + lo = lo - hi,   (mod 2^64 + 1)
  //     x * y = 2^64 * hi + lo =    1 * hi + lo = lo + hi,   (mod 2^64 - 1)
  // Multiplicative hashing is universal in a field (like mod p).
  // u64 x u64 -> u128 product is prohibitively expensive on 32-bit.
  // Decompose into 32-bit parts.
  // u32 x u32 -> u64 the low bits of one with the high bits of the other.
  // Combine, swapping low/high of one of them so the upper bits of the
  // product of one combine with the lower bits of the other.
  // We compute the full u64 x u64 -> u128 product, this is a single mul
  // instruction on x86-64, one mul plus one mulhi on ARM64.
  const full = new Wide(x, 0n).mul(new Wide(y, 0n));
  const lo = full.low;
  const hi = full.high;
  // The middle bits of the full product fluctuate the most with small
  // changes in the input. This is the top bits of lo and the bottom bits
  // of hi. We can thus make the entire output fluctuate with small
  // changes to the input by XOR'ing these two halves.
  return lo ^ hi;
}

/**
 * A wyhash-inspired non-collision-resistant hash for strings/slices designed
 * by Orson Peters, with a focus on small strings and small codesize.
 *
 * The 64-bit version of this hash passes the SMHasher3 test suite on the full
 * 64-bit output, that is, f(hash_bytes(b) ^ f(seed)) for some good avalanching
 * permutation f() passed all tests with zero failures. When using the 32-bit
 * version of multiply_mix this hash has a few non-catastrophic failures where
 * there are a handful more collisions than an optimal hash would give.
 *
 * We don't bother avalanching here as we'll feed this hash into a
 * multiplication after which we take the high bits, which avalanches for us.
 */
function hashBytes(bytes: Bytes): u64 {
  const len = bytes.length;
  let s = SEED1;
  let s2 = SEED2;
  if (len <= 16) {
    // XOR the input into s0, s1.
    if (len >= 8) {
      s ^= load64(bytes, 0);
      const from = len - 8;
      s2 ^= load64(bytes, from);
    } else if (len >= 4) {
      s ^= u64(load32(bytes, 0));
      const from = len - 4;
      s2 ^= u64(load32(bytes, from));
    } else if (len > 0) {
      const lo = bytes[0];
      const mid = bytes[Math.trunc(len / 2)];
      const hi = bytes[len - 1];
      s ^= u64(lo);
      s2 ^= wrapU64(u64(hi) << 8n) | u64(mid);
    }
  } else {
    // Handle bulk (can partially overlap with suffix).
    let bulk = bytes.subarray(0, len - 1);
    while (bulk.length >= 16) {
      const chunk = bulk.subarray(0, 16);
      const rest = bulk.subarray(16);
      const load642 = load64(chunk, 0);
      const load643 = load64(chunk, 8);
      // Replace s1 with a mix of s0, x, and y, and s0 with s1.
      // This ensures the compiler can unroll this loop into two
      // independent streams, one operating on s0, the other on s1.
      //
      // Since zeroes are a common input we prevent an immediate trivial
      // collapse of the hash function by XOR'ing a constant with y.
      const t = multiplyMix(s ^ load642, PREVENT_TRIVIAL_ZERO_COLLAPSE ^ load643);
      s = s2;
      s2 = t;
      bulk = rest;
    }
    const suffix = bytes.subarray(len - 16);
    s ^= load64(suffix, 0);
    s2 ^= load64(suffix, 8);
  }
  return multiplyMix(s, s2) ^ u64(len);
}

export function fxBuildHasherBuildHasher(): Pinned<FxHasher> {
  return FxHasher.default();
}

export class FxHasher implements Value {
  constructor(public hash: u64) {}

  static default(): FxHasher {
    return new FxHasher(0n);
  }

  write(this: Pinned<FxHasher>, bytes: Bytes): void {
    this.writeU64(hashBytes(bytes));
  }

  writeU8(this: Pinned<FxHasher>, i: u8): void {
    this.writeU64(u64(i));
  }

  writeU16(this: Pinned<FxHasher>, i: u16): void {
    this.writeU64(u64(i));
  }

  writeU32(this: Pinned<FxHasher>, i: u32): void {
    this.writeU64(u64(i));
  }

  writeUsize(this: Pinned<FxHasher>, i: usize): void {
    this.writeU64(u64(i));
  }

  writeIsize(this: Pinned<FxHasher>, i: int): void {
    "use inline";
    this.writeU64(wrapU64(i64(i)));
  }

  writeU64(this: Pinned<FxHasher>, i: u64): void {
    this.hash = wrapU64(wrapU64(this.hash + i) * 0xf1357aea2e62a9c5n);
  }

  finish(this: Pinned<FxHasher>): u64 {
    return rotateLeftU64(this.hash, 26);
  }
}
