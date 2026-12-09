"use dough";
import { extend } from "dough";

export type CodePoint = Int<0, 0x10ffff>;

/** Reads what tools/unicode-pack.ts writes. */
export class Reader implements Value {
  constructor(
    readonly data: string,
    public at: int,
  ) {}

  more(): boolean {
    return this.at < this.data.length;
  }

  next(): i32 {
    let high = 0;
    for (;;) {
      const c = this.data.charCodeAt(this.at++);
      if (c < 93) return high * 57 + c - 35;
      high = high * 34 + c - 92;
    }
  }

  signed(): i32 {
    const n = this.next();
    return (n >> 1) ^ -(n & 1);
  }
}

/** A number for each code point, 0 for most. */
export class CodeMap {
  /** By `c >> 7`: which 128 values. The first ones are all 0. */
  private readonly blocks: u16[] = [];
  private readonly values: i32[] = [];

  constructor() {
    extend(this.values, 128, 0);
  }

  get(c: CodePoint): i32 {
    const block = c >> 7;
    return block < this.blocks.length ? this.values[this.blocks[block] * 128 + (c & 127)] : 0;
  }

  set(c: CodePoint, value: i32): void {
    const block = c >> 7;
    extend(this.blocks, block + 1, 0);
    if (this.blocks[block] === 0) {
      this.blocks[block] = this.values.length >> 7;
      extend(this.values, this.values.length + 128, 0);
    }
    this.values[this.blocks[block] * 128 + (c & 127)] = value;
  }

  /** The first code point from `c` up to `last` that has a number, or -1. */
  find(from: CodePoint, last: CodePoint): i32 {
    const end = Math.min(last + 1, this.blocks.length * 128);
    for (let c: int = from; c < end; c++) {
      const block = this.blocks[c >> 7];
      if (block === 0) c |= 127;
      else if (this.values[block * 128 + (c & 127)] !== 0) return c;
    }
    return -1;
  }
}

export function eachMoved(runs: string, visit: (c: CodePoint, to: CodePoint) => void): void {
  const r = new Reader(runs, 0);
  let c = 0;
  while (r.more()) {
    c += r.next();
    const shape = r.next();
    const by = r.signed();
    visit(c, c + by);
    for (let i = shape >> 1; i > 0; i--) {
      c += (shape & 1) + 1;
      visit(c, c + by);
    }
  }
}
