import { ctz64, popcount64, u64, wrapU64 } from "dough";

export class BitSet {
  readonly words: BigUint64Array;

  constructor(size: usize) {
    this.words = new BigUint64Array(Math.trunc((size + 63) / 64));
  }

  set(i: usize): void {
    this.words[Math.trunc(i / 64)] |= wrapU64(1n << u64(i % 64));
  }

  /** Of a set that is not empty. */
  get first(): usize {
    const at = this.words.findIndex(word => word !== 0n);
    return at * 64 + ctz64(this.words[at]);
  }

  get count(): usize {
    let count = 0;
    for (const word of this.words) count += popcount64(word);
    return count;
  }
}

export class SetBits implements Value {
  private at: int = -1;
  private left: u64 = 0n;

  constructor(private readonly set: BitSet) {}

  /** -1 after the last. */
  next(): int {
    while (this.left === 0n) {
      if (this.at + 1 >= this.set.words.length) return -1;
      this.left = this.set.words[++this.at];
    }
    const bit = ctz64(this.left);
    this.left &= this.left - 1n;
    return this.at * 64 + bit;
  }
}
