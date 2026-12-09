"use dough";
// Makes blocks of what is in a window
import { simd128, simd256, u64, widest } from "dough";
import { Bits } from "../lz/bits.ts";
import { FRONT, Search } from "../lz/finder.ts";
import type { Finder } from "../lz/finder.ts";
import { Effort, Habits, SHORT } from "../lz/habits.ts";
import type { Output } from "../lz/output.ts";
import { Window } from "../lz/window.ts";
import { BATCH } from "../lz/work.ts";
import { countTokens, dropTokens, estimate, knownBits, makeCodes, MOST_TOKENS, newTokens, putBlock, putTokens } from "./tokens.ts";
import type { Count, Estimate, Frequencies } from "./tokens.ts";

export const MOST_STORED = 65535;

let work: Uint8Array = new Uint8Array(0);
/** Of the block in the making. It is finished when it is another stream's turn. */
let owner: Blocks | null = null;
let tokens: Count = 0;
let cost: int = 0;
const frequencies: Frequencies = new Uint32Array(320);
const latest: Frequencies = new Uint32Array(320);
const both: Frequencies = new Uint32Array(320);

function extraBitsOf(length: u16): u8 {
  return length < 11 ? 0 : 29 - Math.clz32(length - 3);
}

export class Blocks {
  readonly window: Window;
  search: Search = Search.Matches;
  effort: Effort = Effort.Medium;
  /** How long the strings are at least that are looked up */
  least: Int<3, 6> = 4;
  isFixed = false;
  /** Where the block in the making starts */
  start: int = FRONT;
  private readonly bits = new Bits();
  private readonly habits = new Habits();
  /** Where the block goes that has been left in the making */
  private later: Output | null = null;

  constructor(
    size: u32,
    private readonly mostBits: Int<8, 16>,
  ) {
    this.window = new Window(size);
    this.window.margin = 262;
  }

  /** How many bits are waiting for the rest of their byte */
  get held(): Int<0, 7> {
    return this.bits.count;
  }

  takeTurn(): void {
    if (work.length === 0) work = newTokens();
    if (owner !== this) owner?.finishLater();
    owner = this;
    this.later = null;
  }

  leaveFor(out: Output): void {
    this.later = out;
  }

  private finishLater(): void {
    if (this.later !== null) this.endBlock(this.later, false);
    this.later = null;
    tokens = 0;
  }

  forgetHistory(): void {
    this.window.clear();
    this.start = FRONT;
    this.reconsider();
  }

  reset(): void {
    if (owner === this) tokens = 0;
    this.later = null;
    this.forgetHistory();
    this.bits.held = 0n;
    this.bits.count = 0;
  }

  /** How to go about it has changed. */
  reconsider(): void {
    this.habits.shortest = 0;
  }

  slide(): void {
    this.start -= this.window.slide();
  }

  put(out: Output, bits: u32, count: Int<0, 32>): void {
    out.makeRoom(16);
    this.bits.at = out.length;
    this.bits.put(out.bytes, u64(bits), count);
    out.length = this.bits.at;
  }

  align(out: Output): void {
    this.put(out, 0, (0 - this.held) & 7);
  }

  putStoredHeader(out: Output, length: u16, isLast: boolean): void {
    this.put(out, isLast ? 1 : 0, 3);
    this.align(out);
    this.put(out, (length | (~length << 16)) >>> 0, 32);
  }

  store(out: Output, end: usize, isLast: boolean): void {
    do {
      const part = this.window.bytes.subarray(this.start, Math.min(end, this.start + MOST_STORED));
      this.start += part.length;
      this.putStoredHeader(out, part.length & 0xffff, isLast && this.start === end);
      out.append(part);
    } while (this.start < end);
  }

  /** Whether it is all there is, and not worth counting */
  private isTrifle(isLast: boolean): boolean {
    return this.effort === Effort.Lowest && isLast && this.start === FRONT && this.window.end <= FRONT + SHORT && this.habits.isShort;
  }

  private writeTrifle(out: Output, count: Count, end: usize): void {
    const { held, count: bits } = this.bits;
    out.makeRoom(4 * count + 48);
    this.bits.at = out.length;
    putBlock(this.bits, out.bytes, work, count, true, true);
    if (this.bits.at - out.length < end - this.start) {
      out.length = this.bits.at;
      this.start = end;
      return;
    }
    this.bits.held = held;
    this.bits.count = bits;
    this.store(out, end, true);
  }

  /** The first `count` tokens, which stand for the bytes up to `end` */
  private write(out: Output, count: Count, end: usize, isLast: boolean): void {
    if (this.isTrifle(isLast)) return this.writeTrifle(out, count, end);
    frequencies[256] = 1;
    const [more, plain] = widest(d => knownBits(d, frequencies));
    const extra = 3 + more;
    const fixed = extra + plain;
    const dynamic = this.isFixed || count < 8 ? fixed : extra + widest(d => makeCodes(d, frequencies));
    const least = Math.min(fixed, dynamic);
    const length = end - this.start;
    const stored = 8 * length + 10 + 40 * Math.trunc((length + MOST_STORED - 1) / MOST_STORED);
    if (least >= stored && length > 0 && this.start >= FRONT) return this.store(out, end, isLast);
    out.makeRoom((least >> 3) + 48);
    this.bits.at = out.length;
    putBlock(this.bits, out.bytes, work, count, fixed <= dynamic, isLast);
    out.length = this.bits.at;
    this.start = end;
  }

  private begin(finder: Finder, isWhole: boolean): void {
    const { habits, window } = this;
    const end = window.end;
    finder.bits = Math.min(
      isWhole && end <= FRONT + SHORT ? 12 : (isWhole && end <= FRONT + BATCH) || this.effort === Effort.Lowest ? 14 : 15,
      this.mostBits,
    );
    finder.prices.shortest = this.least === 6 ? 6 : 3;
    finder.search = this.search;
    habits.effort = this.effort;
    habits.least = this.least;
    habits.hasty = isWhole && end <= FRONT + SHORT ? 3 : 4;
    habits.perBit = 0;
    habits.hasRepeats = false;
    habits.begin(window);
    if (finder.hasty === 0) finder.prices.set(this.isFixed ? 132 : 104, this.isFixed ? 192 : 156, extraBitsOf);
  }

  private learn(finder: Finder, e: Estimate, length: int): void {
    const literal = Math.max(Math.trunc(((e.ofLiterals >> 4) + 64 * 104) / (e.literals + 64)), 40);
    if (finder.hasty === 0 && !this.isFixed)
      finder.prices.set(literal, Math.trunc(((e.ofMatches >> 4) + 64 * 156) / (e.matches + 64)), extraBitsOf);
    if (this.search === Search.Matches) this.habits.learn(this.window, length, e.literals, e.matches, latest[257], literal > 100);
  }

  private batch(out: Output, finder: Finder, isAll: boolean, isLast: boolean): void {
    const window = this.window;
    const position = window.position;
    const taken = window.find(work, isAll, 3 * ((MOST_TOKENS - 1024 - tokens) >> 1));
    const before = tokens;
    const near = window.bytes.subarray(finder.base);
    const from = (position - finder.base) & 0xffff;
    const to = (window.reached - finder.base) & 0xffff;
    const wide = simd256();
    if (wide !== null) tokens = putTokens(wide, near, work, from, to, taken, finder.extra, finder.matched, before);
    else tokens = putTokens(simd128(), near, work, from, to, taken, finder.extra, finder.matched, before);
    if (this.isTrifle(isLast)) return;
    widest(d => {
      if (before === 0 && isLast && window.ahead === 0) return countTokens(d, work, 0, tokens, frequencies);
      countTokens(d, work, before, tokens, latest);
      const alone = estimate(d, latest);
      this.learn(finder, alone, window.position - position);
      if (before > 0) {
        for (let i = 0; i < 320; i++) both[i] = frequencies[i] + latest[i];
        const together = this.isFixed ? 0 : estimate(d, both).cost;
        if (together <= cost + alone.cost) {
          frequencies.set(both);
          cost = together;
          return;
        }
        this.write(out, before, position, false);
        dropTokens(work, before, tokens);
        tokens -= before;
      }
      frequencies.set(latest);
      cost = alone.cost;
    });
  }

  /** As many batches as there are. `isAll` says that nothing follows for now, and `isLast` that nothing refers to it. */
  pack(out: Output, isAll: boolean, isLast: boolean): void {
    if (!this.window.hasBatch(isAll)) return;
    const finder = this.window.finder;
    const followsNoise = this.window.stride > 0 && finder.isThin && this.window.ahead <= SHORT;
    if (this.habits.shortest === 0 || followsNoise) this.begin(finder, isLast);
    const most = this.mostBits < 15 ? 1 << (this.mostBits - 1) : MOST_TOKENS - BATCH;
    do {
      this.batch(out, finder, isAll, isLast);
      if (tokens > most && (this.window.ahead > 0 || !isAll)) this.endBlock(out, false);
    } while (this.window.hasBatch(isAll));
  }

  /** Whether the block in the making may turn out to be best left as it is */
  get mayBeStored(): boolean {
    return this.window.position - this.start < 3 * tokens;
  }

  endBlock(out: Output, isLast: boolean): void {
    const count = tokens;
    tokens = 0;
    if (count === 0 && !isLast) return;
    if (count === 0) frequencies.fill(0);
    this.write(out, count, this.window.position, isLast);
  }
}
