// A call on ARM64 reaches 128 MB. Longer code gets a gap in its middle, with a jump for each callee that is too far from a caller.

import { FIRST_FUNCTION } from "./outline";

const REACH = +(process.env.BUN_STATIC_REACH ?? 2 ** 27);
const bitsOf = (distance: number) => (distance / 4) & 0x3ffffff;

/** For tests: leaves gaps, so that the code takes so many megabytes. Returns its end. */
export function spread(offsets: Uint32Array, end: number) {
  const extra = 2 ** 20 * +(process.env.BUN_STATIC_CODE_MB ?? 0) - end;
  if (extra <= 0) return end;
  const first = offsets.reduce((least, at) => Math.min(least, at));
  for (const n of offsets.keys()) offsets[n] += (((offsets[n] - first) / (end - first)) * extra) & -64;
  return end + extra;
}

export class Island {
  size = 0;
  #start = 0;
  #jumps = new Map<number, number>();
  /** Moves the offsets behind the gap. The jumps to the runtime end at "first", and "more" bytes follow "end". Besides the offsets, there are up to "others" targets. */
  constructor(offsets: Uint32Array, first: number, end: number, more: number, others: () => number) {
    if (process.arch !== "arm64" || end + more < REACH) return;
    const middle = Math.max(first, end / 2);
    this.#start = offsets.reduce((least, at) => (at >= middle && at < least ? at : least), (end + 3) & -4);
    this.size = (4 * (offsets.length + others() + FIRST_FUNCTION) + 4099) & -4096;
    for (const [n, at] of offsets.entries()) if (at >= this.#start) offsets[n] += this.size;
  }
  /** The operand of a branch. */
  route(code: Buffer, from: number, to: number) {
    if (Math.abs(to - from) < REACH) return bitsOf(to - from);
    const jump = this.#jumps.getOrInsert(to, this.#start + 4 * this.#jumps.size);
    if (Math.max(Math.abs(to - jump), Math.abs(jump - from)) >= 2 ** 27)
      throw new Error("unsupported: this much machine code");
    if (4 * this.#jumps.size > this.size) throw new Error("The island has no room for a jump");
    code.writeUInt32LE(0x14000000 | bitsOf(to - jump), jump);
    return bitsOf(jump - from);
  }
}
