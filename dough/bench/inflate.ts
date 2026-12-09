import { readFileSync } from "node:fs";
import { measure } from "./harness.ts";

const BITS = 15;
const ORDER = new Uint8Array([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
const LENGTHS = new Uint16Array([3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]);

/** The symbol and the length of its code, for each way that the next bits can be. */
function fill(table: Uint16Array, lengths: Uint8Array): void {
  let code = 0;
  for (let length = 1; length <= BITS; length++) {
    for (let symbol = 0; symbol < lengths.length; symbol++) {
      if (lengths[symbol] !== length) continue;
      for (let i = code; i < 1 << BITS; i += 1 << length) table[i] = (symbol << 4) | length;
      let bit = 1 << (length - 1);
      for (; (code & bit) !== 0; bit >>= 1) code ^= bit;
      code |= bit;
    }
  }
}

class Inflater implements Value {
  private at: usize = 10;
  private held: u32 = 0;
  private count: i32 = 0;
  private readonly literals = new Uint16Array(1 << BITS);
  private readonly distances = new Uint16Array(1 << BITS);

  private take(src: Uint8Array, n: Int<0, 16>): u16 {
    for (; this.count < n; this.count += 8) this.held = (this.held | (src[this.at++] << this.count)) >>> 0;
    const bits = this.held & ((1 << n) - 1);
    this.held >>>= n;
    this.count -= n;
    return bits & 0xffff;
  }

  private symbol(src: Uint8Array, table: Uint16Array): u16 {
    for (; this.count < BITS; this.count += 8) this.held = (this.held | (src[this.at++] << this.count)) >>> 0;
    const entry = table[this.held & 0x7fff];
    this.held >>>= entry & 15;
    this.count -= entry & 15;
    return entry >> 4;
  }

  private tables(src: Uint8Array): void {
    const literals = this.take(src, 5) + 257, all = literals + this.take(src, 5) + 1, first = this.take(src, 4) + 4;
    const lengths = new Uint8Array(320);
    for (let i = 0; i < first; i++) lengths[ORDER[i]] = this.take(src, 3);
    fill(this.distances, lengths.subarray(0, 19));
    for (let i = 0; i < all; ) {
      const s = this.symbol(src, this.distances);
      const times = s < 16 ? 1 : s === 16 ? 3 + this.take(src, 2) : s === 17 ? 3 + this.take(src, 3) : 11 + this.take(src, 7);
      lengths.fill(s < 16 ? s : s === 16 ? lengths[i - 1] : 0, i, i + times);
      i += times;
    }
    fill(this.literals, lengths.subarray(0, literals));
    fill(this.distances, lengths.subarray(literals, all));
  }

  run(src: Uint8Array, out: Uint8Array): int {
    let o = 0;
    for (let isLast = false; !isLast; ) {
      isLast = this.take(src, 1) === 1;
      if (this.take(src, 2) !== 2) return -1;
      this.tables(src);
      for (let s = this.symbol(src, this.literals); s !== 256; s = this.symbol(src, this.literals)) {
        if (s < 256) {
          out[o++] = s;
          continue;
        }
        const length = LENGTHS[s - 257] + (s < 265 || s === 285 ? 0 : this.take(src, ((s - 261) >> 2) & 7));
        const d = this.symbol(src, this.distances), extra = Math.max((d >> 1) - 1, 0) & 15;
        const back = (d < 2 ? d : (2 + (d & 1)) << extra) + 1 + this.take(src, extra);
        for (const end = o + length; o < end; o++) out[o] = out[o - back];
      }
    }
    return o;
  }
}

const src = new Uint8Array(readFileSync("/tmp/dough-bench-source.c.gz"));
const out = new Uint8Array(12000000);
measure(8, () => new Inflater().run(src, out) + out[5000000]);
