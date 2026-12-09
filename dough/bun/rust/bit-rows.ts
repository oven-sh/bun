// Rows of the table of longest common subsequences, a bit for a cell. For what tools/from-rust/exact makes.
import * as V from "dough";
import { addCarry, addWords, wrapU64 } from "dough";
import type { Cpu } from "dough";

type Words = Lasting<u64[]>;
const ALL = 0xffffffffffffffffn;

/** Which sums take a carry is itself a sum, of a bit for each. The carry out of the last whole eight */
function advanceByEight(d: Cpu<512, "avx512">, bits: Words, mask: Words): u64 {
  const all = V.splat64(d, ALL);
  let carry: u64 = 0n;
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    const old = V.loadU64s(d, bits, i), matches = V.loadU64s(d, mask, i), zeros = V.xor(old, all);
    const sum = V.add(V.and(matches, zeros), zeros), passing = V.sameBits(d, sum, all);
    const carries = wrapU64(wrapU64(wrapU64(V.lessBits(d, sum, zeros) << 1n) + carry) + passing);
    V.storeU64s(d, bits, i, V.andNot(V.or(old, matches), V.chooseBits(d, (carries ^ passing) & 255n, V.sub(sum, all), sum)));
    carry = carries >> 8n;
  }
  return carry;
}

/** `mask` has a 1 for each match. Whether the row has one more 1 than before */
export function advanceBits(bits: Words, mask: Words): boolean {
  const d = V.simd512();
  let i = d !== null ? bits.length & ~7 : 0, carry: u64 = d !== null ? advanceByEight(d, bits, mask) : 0n;
  for (; i + 4 <= bits.length; i += 4) {
    const [a, b, c, e] = [bits[i], bits[i + 1], bits[i + 2], bits[i + 3]], [p, q, r, s] = [mask[i], mask[i + 1], mask[i + 2], mask[i + 3]];
    const [sums, out] = addWords<[u64, u64, u64, u64, u64]>(
      [carry, p & wrapU64(~a), q & wrapU64(~b), r & wrapU64(~c), s & wrapU64(~e)],
      [ALL, wrapU64(~a), wrapU64(~b), wrapU64(~c), wrapU64(~e)],
    );
    bits[i] = (a | p) & wrapU64(~sums[1]);
    bits[i + 1] = (b | q) & wrapU64(~sums[2]);
    bits[i + 2] = (c | r) & wrapU64(~sums[3]);
    bits[i + 3] = (e | s) & wrapU64(~sums[4]);
    carry = out;
  }
  for (; i < bits.length; i++) {
    const old = bits[i], matches = mask[i], [sum, out] = addCarry(matches & wrapU64(~old), wrapU64(~old), carry);
    bits[i] = (old | matches) & wrapU64(~sum);
    carry = out;
  }
  return carry !== 0n;
}
