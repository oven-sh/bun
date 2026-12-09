"use dough";
"use on demand";
// Meta-blocks
import { check, load16, load32, store32, u64, widest } from "dough";
import type { Cpu } from "dough";
import { Bits } from "../lz/bits.ts";
import type { Finder } from "../lz/finder.ts";
import { FRONT } from "../lz/finder.ts";
import { Way } from "../lz/thorough.ts";
import { guess, tariff } from "./tariff.ts";
import { Effort, SHORT } from "../lz/habits.ts";
import type { Output } from "../lz/output.ts";
import { frequencies, Packer } from "../lz/packer.ts";
import type { Count, Frequencies, Place, Progress } from "../lz/packer.ts";
import { newWork, TAKEN_FARS, TAKEN_SPANS, WORK } from "../lz/work.ts";
import { putCode, SHORT_LONGEST } from "./describing.ts";
import { ContextMode, newContexts, WINDOW_GAP } from "./format.ts";
import { COMMAND_SYMBOLS, count, DISTANCE_SYMBOLS, extraBitsOfCopy, gather, GROUPED_DISTANCES, putLast } from "./gathering.ts";
import { distanceGroups, findContexts, group, groupDistances, groups } from "./grouping.ts";
import { LiteralPrices } from "./literal-prices.ts";
import { findWords } from "./words.ts";
import { ALL, putCommands, setCodes } from "./writing.ts";

/** Zeros between a dictionary and the stream, which are the context of the first literals */
const GAP = 2;
const RUN_CODES = 4;
let work: Uint8Array = new Uint8Array(0);
let contexts: Uint8Array = new Uint8Array(0);
const codes: Inline<Uint32Array, 1344> = new Uint32Array(1344);
const distancesByGroup: Inline<Uint32Array, 256> = new Uint32Array(256);
const byGroup: Inline<Uint32Array, 4096> = new Uint32Array(4096);
const literalCodes: Inline<Uint32Array, 4096> = new Uint32Array(4096);
const mapCounts: Inline<Uint32Array, 32> = new Uint32Array(32);
const mapCodes: Inline<Uint32Array, 32> = new Uint32Array(32);
const mapTokens: Inline<Uint16Array, 64> = new Uint16Array(64);
const order: Inline<Uint8Array, 16> = new Uint8Array(16);

function putMap<W extends Width>(d: Cpu<W>, bits: Bits, out: Uint8Array, trees: Int<2, 16>, groups: Uint8Array): void {
  const log = (31 - Math.clz32(trees - 1)) & 7;
  let tokens = 0;
  bits.put(out, u64(((log << 1) | 1 | ((trees - 1 - (1 << log)) << 4) | ((2 * RUN_CODES - 1) << (4 + log))) & 0xffff), 9 + log);
  mapCounts.fill(0);
  for (let i = 0; i < 16; i++) order[i] = i;
  for (let i = 0; i < groups.length;) {
    const index = order.indexOf(groups[i]) & 15;
    let run = 1;
    while (index === 0 && i + run < groups.length && run < (2 << RUN_CODES) - 1 && groups[i + run] === groups[i]) run++;
    const width = 31 - Math.clz32(run);
    const symbol = index > 0 ? RUN_CODES + index : width;
    mapTokens[tokens++ & 63] = (symbol | ((run - (1 << width)) << 8)) & 0xffff;
    mapCounts[symbol & 31]++;
    order.copyWithin(1, 0, index);
    order[0] = groups[i];
    i += run;
  }
  putCode(d, bits, out, mapCounts, (32 - Math.clz32(trees + RUN_CODES - 1)) & 7 || 1, 14, mapCodes);
  for (let i = 0; i < tokens; i++) {
    const symbol = mapTokens[i & 63] & 31;
    const length = (mapCodes[symbol] >> 16) & 15;
    bits.put(out, u64((mapCodes[symbol] & 0xffff) | ((mapTokens[i & 63] >> 8) << length)), length + (symbol <= RUN_CODES ? symbol : 0));
  }
  bits.put(out, 1n, 1);
}

export class BrotliPacker extends Packer {
  mostTrees: Int<1, 16> = 1;
  /** Of a symbol in a simple code */
  distanceWidth: Int<6, 8> = 6;
  /** `1 << WBITS` */
  reach: int = 0;
  usesWords = false;
  private readonly bits = new Bits();
  private readonly literalPrices = new LiteralPrices();
  /** Where the stream starts in the window, and how far in front of that the dictionary does */
  private origin: int = FRONT;
  private dictionary: int = 0;

  constructor() {
    super([256, DISTANCE_SYMBOLS, 1024]);
  }

  private get mode(): ContextMode {
    return this.habits.isText ? ContextMode.Utf8 : ContextMode.Signed;
  }

  private get contextTables(): View<Uint8Array> {
    if (contexts.length === 0) contexts = newContexts();
    return contexts.subarray(512 * this.mode);
  }

  get isAligned(): boolean {
    return this.bits.count === 0;
  }

  reset(): void {
    super.reset();
    this.origin = FRONT;
    this.dictionary = 0;
    this.bits.held = 0n;
    this.bits.count = 0;
  }

  slide(): void {
    const before = this.start;
    super.slide();
    this.origin -= before - this.start;
  }

  startWith(dictionary: Uint8Array): void {
    const window = this.window;
    const part = dictionary.subarray(Math.max(dictionary.length - window.size + GAP, 0));
    window.add(part);
    window.add(new Uint8Array(GAP));
    this.dictionary = part.length + GAP;
    this.origin = this.start = window.position = window.end;
  }

  put(out: Output, bits: u64, count: Int<0, 56>): void {
    out.makeRoom(16);
    this.bits.at = out.length;
    this.bits.put(out.bytes, bits, count);
    out.length = this.bits.at;
  }

  align(out: Output): void {
    this.put(out, 0n, (0 - this.bits.count) & 7);
  }

  protected get work(): View<Uint8Array> {
    if (work.length === 0) work = newWork(ALL - WORK);
    return work;
  }

  protected extraBitsOf(length: u16): u8 {
    return extraBitsOfCopy(length);
  }

  /** A dictionary is beyond the window, and no copy goes on from there into the stream. */
  protected revise(finder: Finder, position: usize, taken: Int<0, 8191>): Int<0, 8191> {
    if (this.dictionary === 0) return taken;
    check(work.length >= ALL);
    if (position - this.origin > this.window.size) finder.window = Math.min(finder.window, this.reach - WINDOW_GAP) >>> 0;
    let kept = 0;
    for (let i = 0; i < taken; i++) {
      const start = load16(work, TAKEN_SPANS + 4 * i + 2),
        end = load16(work, TAKEN_SPANS + 4 * i),
        far = load32(work, TAKEN_FARS + 4 * i);
      const behind = finder.base + start - this.origin;
      const beyond = far - behind - GAP;
      const isInside = far <= behind && far <= this.reach - WINDOW_GAP;
      const length = isInside ? end - start : Math.min(end - start, beyond);
      if (!isInside && i + 1 === taken) {
        this.window.position = this.window.reached = Math.max(this.window.reached, finder.base + end);
        finder.extra = 0;
      }
      store32(work, TAKEN_SPANS + 4 * kept, ((start << 16) | (start + length)) >>> 0);
      store32(work, TAKEN_FARS + 4 * kept, isInside ? far : (Math.min(behind, this.reach - WINDOW_GAP) + beyond) >>> 0);
      if (length >= 3) kept++;
    }
    return kept;
  }

  protected gather(bytes: Uint8Array, from: u16, to: u16, taken: Int<0, 8191>, extra: u32, before: Progress): Progress {
    check(work.length >= ALL);
    return widest(d =>
      gather(
        d,
        bytes,
        work,
        from,
        to,
        taken,
        extra,
        this.window.finder.matched,
        before,
        !this.habits.isText || this.effort >= Effort.Low,
        this.effort === Effort.Thorough,
        this.mostTrees > 1,
      ),
    );
  }

  protected countMatches(from: Count, to: Count, into: Frequencies): void {
    check(work.length >= ALL);
    widest(d => count(d, work, from, to, into));
  }

  protected guess(into: Uint32Array, isText: boolean): void {
    guess(into, isText);
  }

  protected tariff(room: Uint8Array, counts: Uint32Array, prices: Frequencies): void {
    const { position, end, size } = this.window;
    widest(d => this.literalPrices.update(d, counts));
    tariff(room, counts, prices, Math.min(position - FRONT, size) >>> 0, Math.min(end - FRONT, size) >>> 0);
  }

  protected weigh(room: Uint8Array, from: Place, to: Place, isFirm: boolean, limit: Place, before: Progress): Int<0, 8191> {
    const { base, window } = this.window.finder;
    const way = new Way(
      from,
      to,
      isFirm,
      limit,
      before.run,
      before.repeats,
      base - FRONT,
      window,
      base - this.origin,
      this.reach - WINDOW_GAP,
      this.depth,
    );
    return this.window.weigh(room, this.work, way, true);
  }

  protected priceLiterals(room: Uint8Array, bytes: Uint8Array, from: Place, to: Place): void {
    if (this.mostTrees === 1) return super.priceLiterals(room, bytes, from, to);
    widest(d => this.literalPrices.put(d, room, bytes, from, to));
  }

  protected learnLiterals(from: Int<0, 131072>, to: Int<-1, 131072>): void {
    if (to < 0) this.literalPrices.reset(this.contextTables);
    else if (this.mostTrees > 1) this.literalPrices.learn(work, from, to);
  }

  protected notice(room: Uint8Array, bytes: Uint8Array, from: Place, last: Place, limit: Place): void {
    if (this.usesWords && this.dictionary === 0) findWords(room, bytes, from, last, limit, 6 + 3 * this.depth);
  }

  /** What tells whether it is compressed comes last, if it does. */
  private putHeader(out: Output, length: int, isLast: boolean, isStored: boolean): void {
    const nibbles = length <= 1 << 16 ? 4 : length <= 1 << 20 ? 5 : 6;
    this.put(out, isLast ? 1n : 0n, isLast ? 2 : 1);
    this.put(out, u64((nibbles - 4) | ((length - 1) << 2) | (isStored ? 4 << (4 * nibbles) : 0)), 2 + 4 * nibbles + (isLast ? 0 : 1));
  }

  /** Whether it has come out shorter */
  private compress<W extends Width>(d: Cpu<W>, out: Output, block: Progress, length: int, isExact: boolean, isLast: boolean): boolean {
    check(work.length >= ALL);
    const bits = this.bits;
    const { held, count } = bits;
    const start = out.length;
    let size = block.extraBits + (block.run > 0 ? putLast(work, block, frequencies) : 0);
    let trees: Int<1, 16> = 1;
    const isThorough = this.effort === Effort.Thorough;
    if (this.mostTrees > 1 && block.literals >= (isThorough ? 96 : 1024)) {
      findContexts(d, work, block.literals, this.contextTables);
      trees = group(d, work, block.literals, frequencies, this.mostTrees, isThorough, byGroup);
    }
    const distanceTrees = isThorough && block.matches >= 256 ? groupDistances(d, work, block.matches, distancesByGroup) : 1;
    if (trees === 1) byGroup.set(frequencies.subarray(0, 256));
    this.putHeader(out, length, isLast, false);
    out.makeRoom(1280 + 256 * trees);
    const bytes = out.bytes.subarray(0);
    bits.at = out.length;
    bits.put(bytes, u64(this.mode << 9), trees === 1 ? 12 : 11);
    if (trees > 1) putMap(d, bits, bytes, trees, groups);
    if (distanceTrees > 1) putMap(d, bits, bytes, distanceTrees, distanceGroups);
    else bits.put(bytes, 0n, 1);
    const longest = length <= SHORT && this.effort === Effort.Lowest ? SHORT_LONGEST : 14;
    for (let i = 0; i < 256 * trees; i += 256)
      size += putCode(d, bits, bytes, byGroup.subarray(i, i + 256), 8, longest, literalCodes.subarray(i));
    size += putCode(d, bits, bytes, frequencies.subarray(COMMAND_SYMBOLS, DISTANCE_SYMBOLS), 10, longest, codes.subarray(COMMAND_SYMBOLS));
    if (distanceTrees === 1)
      size += putCode(
        d,
        bits,
        bytes,
        frequencies.subarray(DISTANCE_SYMBOLS),
        this.distanceWidth,
        longest,
        codes.subarray(DISTANCE_SYMBOLS),
      );
    for (let i = 0; distanceTrees > 1 && i < 64 * distanceTrees; i += 64)
      size += putCode(
        d,
        bits,
        bytes,
        distancesByGroup.subarray(i, i + 64),
        this.distanceWidth,
        longest,
        codes.subarray(GROUPED_DISTANCES + i),
      );
    if (bits.at - start + (size >> 3) + (isExact ? 0 : length >> 7) <= length + 3) {
      out.length = bits.at;
      out.makeRoom((size >> 3) + (isExact ? 0 : 2 * block.literals) + 128);
      setCodes(d, work, codes, distanceTrees > 1 ? 1344 : 1024, literalCodes, trees);
      putCommands(bits, out.bytes, work, block.matches + (block.run > 0 ? 1 : 0), block.literals, trees > 1, block.run === 0);
      out.length = bits.at;
      if (bits.at - start <= length + 3) return true;
    }
    bits.held = held;
    bits.count = count;
    out.length = start;
    return false;
  }

  store(out: Output, bytes: Uint8Array): void {
    this.putHeader(out, bytes.length, false, true);
    this.align(out);
    out.append(bytes);
  }

  putEnd(out: Output): void {
    this.put(out, 3n, 2);
  }

  protected write(out: Output, block: Progress, bytes: Uint8Array, isExact: boolean, isLast: boolean): boolean {
    if (bytes.length > 2 && widest(d => this.compress(d, out, block, bytes.length, isExact, isLast))) return true;
    this.store(out, bytes);
    if (isLast) this.putEnd(out);
    return false;
  }
}
