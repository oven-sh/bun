"use dough";
"use on demand";
// What things cost to store, in 256ths of a bit. From webp/lossy/encoder/cost.rs
import * as V from "dough";
import { ctz64, load32, requires } from "dough";
import { MOST_IN_SYMBOL, Slot } from "./quads.ts";
import { BANDS, BlockType, DEFAULT_PROBABILITIES, EXTRA_BITS, MODE_PROBABILITIES } from "./tables.ts";

const ENTROPY_COSTS = new Uint16Array([
  1792, 1792, 1792, 1536, 1536, 1408, 1366, 1280, 1280, 1216, 1178, 1152, 1110, 1076, 1061, 1024, 1024, 992, 968, 951, 939, 911, 896, 878,
  871, 854, 838, 820, 811, 794, 786, 768, 768, 752, 740, 732, 720, 709, 704, 690, 683, 672, 666, 655, 647, 640, 631, 622, 615, 607, 598,
  592, 586, 576, 572, 564, 559, 555, 547, 541, 534, 528, 522, 512, 512, 504, 500, 494, 488, 483, 477, 473, 467, 461, 458, 452, 448, 443,
  438, 434, 427, 424, 419, 415, 410, 406, 403, 399, 394, 390, 384, 384, 377, 374, 370, 366, 362, 359, 355, 351, 347, 342, 342, 336, 333,
  330, 326, 323, 320, 316, 312, 308, 305, 302, 299, 296, 293, 288, 287, 283, 280, 277, 274, 272, 268, 266, 262, 256, 256, 256, 251, 248,
  245, 242, 240, 237, 234, 232, 228, 226, 223, 221, 218, 216, 214, 211, 208, 205, 203, 201, 198, 196, 192, 191, 188, 187, 183, 181, 179,
  176, 175, 171, 171, 168, 165, 163, 160, 159, 156, 154, 152, 150, 148, 146, 144, 142, 139, 138, 135, 133, 131, 128, 128, 125, 123, 121,
  119, 117, 115, 113, 111, 110, 107, 105, 103, 102, 100, 98, 96, 94, 92, 91, 89, 86, 86, 83, 82, 80, 77, 76, 74, 73, 71, 69, 67, 66, 64,
  63, 61, 59, 57, 55, 54, 52, 51, 49, 47, 46, 44, 43, 41, 40, 38, 36, 35, 33, 32, 30, 29, 27, 25, 24, 22, 21, 19, 18, 16, 15, 13, 12, 10,
  9, 7, 6, 4, 3,
]);
export const CHROMA_MODE_COSTS = new Uint16Array([302, 984, 439, 642]);
export const LUMA_MODE_COSTS = new Uint16Array([663, 919, 872, 919]);
export const FLATNESS_PENALTY = 140;
/** In the end of a subblock: its mode is not DC, and no more than 3 levels behind the first are other than zero */
export const IS_FLAT = 128;
const LEVELS = MOST_IN_SYMBOL + 1;

export function bitCost(bit: boolean, probability: u8): u16 {
  return ENTROPY_COSTS[bit ? 255 - probability : probability];
}

export function categoryOf(level: u16): Int<0, 3> {
  return level >= 67 ? 3 : level >= 35 ? 2 : level >= 19 ? 1 : 0;
}

export function extraBitsIn(category: Int<0, 3>): u8 {
  return category === 3 ? 11 : 3 + category;
}

/** Of the sign and the extra bits, whose probabilities are fixed */
function fixedCost(level: u16): u16 {
  if (level <= 4) return level === 0 ? 0 : 256;
  if (level <= 6) return 256 + (bitCost(level === 6, 159) & 4095);
  if (level <= 10) return level > 8 ? 640 : 256 + (bitCost(false, 165) & 4095) + (bitCost(level === 8, 145) & 4095);
  const category = categoryOf(level), count = extraBitsIn(category), extra = level - 3 - (8 << category);
  let cost = 256;
  for (let i = 0; i < count; i++) cost += bitCost(((extra >> (count - 1 - i)) & 1) !== 0, EXTRA_BITS[16 * category + i]);
  return cost & 0xffff;
}

const FIXED_COSTS = new Uint32Array(Array.from({ length: LEVELS + 4 }, (_, level) => fixedCost(level & 127)));
/** What the lowest five extra bits of the last category cost more than zeros, then the other six */
const EXCESS = new Uint16Array(
  Array.from({ length: 96 }, (_, i) => fixedCost((MOST_IN_SYMBOL + (i < 32 ? i : 32 * (i - 32))) & 4095) - fixedCost(MOST_IN_SYMBOL)),
);

/** By the modes above and to the left, 32: for each mode, and from the 17th on twice for the last three pairs, and the last again */
function subblockModeCosts(): Uint16Array {
  const probabilities = MODE_PROBABILITIES, costs = new Uint16Array(3232);
  for (let i = 0; i < 100; i++) {
    const no = (node: u8): u16 => bitCost(false, probabilities[9 * i + node]);
    const yes = (node: u8): u16 => bitCost(true, probabilities[9 * i + node]);
    const third = yes(0) + yes(1) + yes(2), a = third + no(3), b = third + yes(3), c = a + yes(4), e = b + yes(6) + yes(7);
    const straight = [no(0), yes(0) + no(1), yes(0) + yes(1) + no(2), a + no(4)];
    costs.set([...straight, c + no(5), c + yes(5), b + no(6), b + yes(6) + no(7), e + no(8), e + yes(8)], 32 * i);
    for (let lane = 0; lane < 16; lane++) costs[32 * i + 16 + lane] = costs[32 * i + 4 + 2 * Math.min(lane >> 2, 2) + (lane & 1)];
  }
  return costs;
}
export const SUBBLOCK_MODE_COSTS = subblockModeCosts();

function leastOf(costs: Uint16Array): u16 {
  let least: u16 = 0xffff;
  for (const cost of costs) if (cost !== 0) least = Math.min(least, cost);
  return least;
}
export const CHEAPEST_MODE = leastOf(SUBBLOCK_MODE_COSTS);

export class Costs {
  /** By type of block, band and symbol, less what a zero behind a zero costs: so nothing has to be added up behind the end. */
  private readonly symbols: Lasting<Int32Array> = new Int32Array(8192);
  /** Of the end of a block, and what makes up for `symbols` */
  private readonly ends: Inline<Int32Array, 1024> = new Int32Array(1024);
  /** By context: of a subblock that is empty, and the least for one that is not */
  readonly empty: Inline<Uint16Array, 4> = new Uint16Array(4);
  readonly used: Inline<Uint16Array, 4> = new Uint16Array(4);
  /** The last probabilities that were not the default ones */
  private readonly adapted: Lasting<Uint8Array> = DEFAULT_PROBABILITIES.slice();
  /** What `add` adds to, by mode */
  readonly rates: Inline<Int32Array, 16> = new Int32Array(16);

  constructor() {
    this.update(DEFAULT_PROBABILITIES);
  }

  private fillLevels(to: Int32Array, notEnd: int, p: Uint8Array): void {
    const no = (node: u8): u16 => bitCost(false, p[node]), yes = (node: u8): u16 => bitCost(true, p[node]);
    const notOne = notEnd + yes(1) + yes(2), toFour = notOne + no(3), fromFive = notOne + yes(3), toTen = fromFive + no(6);
    const to34 = fromFive + yes(6) + no(8), from35 = fromFive + yes(6) + yes(8), three = toFour + yes(4);
    const d = V.simd128();
    requires(to.length >= LEVELS + 4 && FIXED_COSTS.length >= LEVELS + 4);
    // Four at a time: what is too much is written over.
    const way = (first: u8, end: u8, cost: int): void => {
      "use inline";
      for (let level = first; level < end; level += 4) V.store(to, level, V.add(V.load(d, FIXED_COSTS, level), V.splat32(d, cost >>> 0)));
    };
    way(0, 1, notEnd + no(1));
    way(1, 2, notEnd + yes(1) + no(2));
    way(2, 3, toFour + no(4));
    way(3, 4, three + no(5));
    way(4, 5, three + yes(5));
    way(5, 7, toTen + no(7));
    way(7, 11, toTen + yes(7));
    way(11, 19, to34 + no(9));
    way(19, 35, to34 + yes(9));
    way(35, 67, from35 + no(10));
    way(67, 68, from35 + yes(10));
  }

  /** Behind a level that is not zero comes the end, or another one with its sign. */
  private findLeast(current: Uint8Array, zeros: Int32Array): void {
    const symbols = this.symbols.subarray(2048 * BlockType.LumaWithDc), ofEnd = this.empty;
    const end = (band: u8, context: u8): u16 => bitCost(false, current[11 * (24 * BlockType.LumaWithDc + 3 * band + context)]);
    const lastAt = (position: u8, context: u8): int => {
      const row = 256 * BANDS[position] + LEVELS * context;
      const then = (next: u8): u16 => (position === 15 ? 0 : Math.min(end(BANDS[position + 1], next), 256));
      let least: int = symbols[row + 1] + then(1);
      for (let level = 2; level < LEVELS; level++) least = Math.min(least, symbols[row + level] + then(2));
      return zeros[position + 1] + least;
    };
    let later: int = lastAt(1, 0);
    for (let position = 2; position < 16; position++) later = Math.min(later, lastAt(position, 0));
    for (let context = 0; context < 3; context++) {
      ofEnd[context] = end(0, context);
      this.used[context] = Math.min(lastAt(0, context), symbols[LEVELS * context] + later);
    }
  }

  /** The first and the last decision about the end go by `current`. */
  update(current: Uint8Array): void {
    if (current.some((p, i) => p !== DEFAULT_PROBABILITIES[i])) this.adapted.set(current);
    const zero = new Int32Array(8), zeros = new Int32Array(17);
    for (let type = 0; type < 4; type++) {
      const first = type === BlockType.LumaWithoutDc ? 1 : 0, symbols = this.symbols.subarray(2048 * type);
      for (let i = 0; i < 24; i++) {
        const band = Math.trunc(i / 3), at = 11 * (24 * type + i);
        // Behind a zero a block does not end.
        const notEnd = i % 3 > 0 ? bitCost(true, this.adapted[at]) : band === first ? bitCost(true, current[at]) : 0;
        if (i % 3 === 0) zero[band] = notEnd + bitCost(false, this.adapted[at + 1]);
        this.fillLevels(symbols.subarray(256 * band + LEVELS * (i % 3)), notEnd - zero[band], this.adapted.subarray(at));
      }
      for (let position = 0; position < 16; position++) {
        const band = BANDS[Math.max(position, first)];
        for (let context = 0; context < 3; context++) {
          const end = bitCost(false, current[11 * (24 * type + 3 * band + context)]) - symbols[256 * band + LEVELS * context];
          this.ends[256 * type + 4 * position + context] = zeros[position] + end;
        }
        zeros[position + 1] = zeros[position] + (position < first ? 0 : zero[band]);
      }
      this.ends.fill(zeros[16], 256 * type + 64, 256 * type + 68);
      if (type === BlockType.LumaWithDc) this.findLeast(current, zeros);
      for (let i = 0; i < IS_FLAT; i++) this.ends[256 * type + IS_FLAT + i] = this.ends[256 * type + i] + FLATNESS_PENALTY;
    }
  }

  /** To what `before` says of each of the blocks from `at` on, which are for the modes from `mode` on */
  add(type: BlockType, slots: Uint8Array, at: int, mode: Int<0, 4>, count: Int<4, 6>, before: (mode: u8) => i32): void {
    "use inline";
    const { symbols, rates } = this, row = 2048 * type;
    const each = (visit: (i: Int<0, 5>) => void): void => {
      "use inline";
      for (const i of [0, 1, 2, 3, 4, 5] as const) if (i < count) visit(i);
    };
    const four = (i: u8, from: u8, b0: u8, b1: u8, b2: u8, b3: u8): i32 => {
      const all = load32(slots, at + Slot.Symbols + from + 8 * i), of = (b: u8, n: u8): i32 => symbols[row + 256 * b + ((all >>> n) & 255)];
      const first = from > 0 || type !== BlockType.LumaWithoutDc ? of(b0, 0) : 0;
      return (((first + of(b1, 8)) | 0) + ((of(b2, 16) + of(b3, 24)) | 0)) | 0;
    };
    let ends = 0;
    each(i => {
      const end = slots[at + Slot.Ends + 8 * i];
      rates[mode + i] = (((before(mode + i) + this.ends[256 * type + end]) | 0) + four(i, 0, 0, 1, 2, 3)) | 0;
      ends |= end;
    });
    if ((ends & 0x70) === 0) return;
    each(i => void (rates[mode + i] += four(i, 4, 6, 4, 5, 6)));
    if ((ends & 0x60) === 0) return;
    each(i => void (rates[mode + i] += four(i, 64, 6, 6, 6, 6)));
    if ((ends & 0x70) >= 0x30) each(i => void (rates[mode + i] += four(i, 68, 6, 6, 6, 7)));
  }

  /** What the levels cost more than their symbols say */
  addExcess(slots: Uint8Array, at: int, mode: u8, count: u8): void {
    const d = V.simd128();
    for (let row = 0; row < 2 * count; row++) {
      const from = at + Slot.Levels + 16 * (row >> 2) + 64 * (row & 3), levels = V.magnitude16(V.as16(V.load(d, slots, from)));
      let found = V.topBits(V.as8(V.gtSigned(levels, V.splat16(d, MOST_IN_SYMBOL)))) & 0x5555n;
      for (; found !== 0n; found &= found - 1n) {
        const i = ctz64(found) >> 1, extra = Math.min(V.lane(levels, i & 7), 2047) - MOST_IN_SYMBOL;
        this.rates[mode + 2 * (row >> 2) + (i & 1)] += EXCESS[extra & 31] + EXCESS[32 + ((extra >> 5) & 63)];
      }
    }
  }
}
