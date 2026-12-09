"use dough";
import { int, isInside, load, load32, load64, requires, simd128, simd256, simd512, store, store16, u64, widest, wrapU64, willWrite } from "dough";
import type { Cpu } from "dough";
import { copyExactly, copyMatch } from "../lz/copy.ts";
import { ORDER } from "./codes.ts";
import { Lanes, Outcome, REACH, SPAN, turn, TURNED, WORK } from "./lanes.ts";
import { addSymbol, buildPrecode, checkCodes, clearCodes, DISTANCES, Entry, LITERALS, numberOf, search, Tables } from "./tables.ts";
import { Guess, TURN } from "./usual.ts";

export const enum Stop {
  Done,
  NeedsInput,
  NeedsRoom,
  BadData,
  BlockEnded,
}

const enum Part {
  Header,
  StoredLength,
  Stored,
  Counts,
  Precode,
  Lengths,
  Symbols,
  Match,
  Done,
  Failed,
}

/** With so much room for output, it goes faster. */
const SLACK = 360;
export const SPARE = SPAN;
/** How many bytes of input */
const WORTH_LANES = 1024;
/** And of output */
const ROOM_FOR_LANES = 2048;
/** What a round of `quickly` writes at most, unless it is a match */
const ROUND = 6;
export const NEVER = 2 ** 40;
const GOES_ON = -1;
export const TOO_FAR = "invalid distance too far back";

/** Streams take turns with these. */
const tables: PerThread<Tables> = new Tables();
let work: PerThread<Uint8Array> = new Uint8Array(0);
/** The stream whose block they are for, unless they are for the fixed code */
let user: PerThread<Inflater | null> = null;
/** It may have gone on in another thread. */
let turnOfUser: PerThread<int> = 0;
let isForFixed: PerThread<boolean> = false;

function below(count: u64): u64 {
  "use inline";
  return wrapU64((1n << (count & 63n)) - 1n);
}

/** It stops where the input or the room ends, and goes on from there. */
export class Inflater {
  /** How much of the input has been used */
  read: usize = 0;
  /** Where the output ends */
  written: usize = 0;
  problem = "";
  stopsAtBlock = false;
  /** How far back a match may go, however much there is */
  farthest: Int<256, 32768> = 32768;
  /** As in zlib, the first symbol that ends behind it is the last that is read. */
  full: int = NEVER;
  /** Whether `distance` has to be right then */
  notesDistance = false;
  /** Of the last symbol, 0 for a literal */
  distance: Int<0, 65535> = 0;
  private part: Part = Part.Header;
  private bits: u64 = 0n;
  private count: Int<0, 64> = 0;
  private isLast = false;
  private usesLanes = false;
  /** From where on the input has been turned, or -1 */
  private turnedFrom: int = -1;
  private turned: Int<0, 8192> = 0;
  private readonly lanes = new Lanes();
  private readonly guess = new Guess();
  private isFixed = false;
  private turns: int = 0;
  private readonly lengths: Inline<Uint8Array, 320> = new Uint8Array(320);
  /** Of a stored block or a match */
  private left: Int<0, 65535> = 0;
  private literals: Int<0, 288> = 0;
  private symbols: Int<0, 320> = 0;
  private done: Int<0, 320> = 0;
  private wanted: Int<0, 19> = 0;
  private previous: Int<0, 15> = 0;
  /** By the next 7 bits: the symbol below the length of its codeword */
  private readonly precode: Inline<Uint8Array, 128> = new Uint8Array(128);
  /** Three bits for each symbol */
  private precodeLengths: u64 = 0n;

  get isDone(): boolean {
    return this.part === Part.Done;
  }

  /** Where `Z_SYNC_FLUSH` leaves a stream */
  get isBetweenBlocks(): boolean {
    return this.part === Part.Header && this.count === 0;
  }

  reset(): void {
    this.part = Part.Header;
    this.bits = 0n;
    this.count = 0;
  }

  /** It goes on from where `it` has stopped. */
  follow(it: Inflater): void {
    this.problem = it.problem;
    this.farthest = it.farthest;
    this.distance = it.distance;
    this.part = it.part;
    this.bits = it.bits;
    this.count = it.count;
    this.isLast = it.isLast;
    this.lanes.follow(it.lanes);
    this.isFixed = it.isFixed;
    this.lengths.set(it.lengths);
    this.left = it.left;
    this.literals = it.literals;
    this.symbols = it.symbols;
    this.done = it.done;
    this.wanted = it.wanted;
    this.previous = it.previous;
    this.precode.set(it.precode);
    this.precodeLengths = it.precodeLengths;
  }

  private fail(problem: string): Stop {
    this.problem = problem;
    this.part = Part.Failed;
    return Stop.BadData;
  }

  /** Whether so many bits, at most 56, are there. Those above `count` are 0. */
  private has(input: Uint8Array, wanted: int): boolean {
    "use inline";
    if (this.count >= wanted) return true;
    let { bits, count, read } = this;
    for (; count <= 55 && read < input.length; count += 8) bits |= wrapU64(u64(input[read++]) << u64(count));
    this.bits = bits;
    this.count = count;
    this.read = read;
    return count >= wanted;
  }

  private drop(count: int): void {
    "use inline";
    this.bits >>= u64(count & 63);
    this.count = (this.count - count) & 63;
  }

  private take(count: Int<0, 16>): u16 {
    "use inline";
    const value = int(this.bits & below(u64(count)) & 0xffffn);
    this.drop(count);
    return value;
  }

  private endBlock(): void {
    this.part = this.isLast ? Part.Done : Part.Header;
  }

  private header(input: Uint8Array): int {
    if (!this.has(input, 3)) return Stop.NeedsInput;
    this.isLast = this.take(1) === 1;
    const type = this.take(2);
    if (type === 3) return this.fail("invalid block type");
    if (type === 0) this.drop(this.count & 7);
    this.part = type === 0 ? Part.StoredLength : Part.Counts;
    if (type !== 1) return GOES_ON;
    this.isFixed = true;
    if (!isForFixed) this.takeTurn(input);
    this.startSymbols();
    return GOES_ON;
  }

  private startSymbols(): void {
    this.part = Part.Symbols;
    this.usesLanes = tables.isLinked && tables.usual === 0 && simd256() !== null;
    this.lanes.startBlock(tables, this.isLast);
  }

  private build(input: Uint8Array): string {
    const problem = checkCodes();
    if (problem !== "") return problem;
    if (work.length === 0) work = new Uint8Array(WORK);
    const likely = this.isFixed ? 4096 : Math.min(input.length - this.read, 65536);
    const wide = simd512();
    const more = simd256();
    if (wide !== null) tables.build(wide, work, likely);
    else if (more !== null) tables.build(more, work, likely);
    else tables.build(simd128(), work, likely);
    return "";
  }

  private takeTurn(input: Uint8Array): void {
    user = this;
    turnOfUser = ++this.turns;
    isForFixed = this.isFixed;
    clearCodes();
    if (this.isFixed) this.lengths.fill(8, 0, 288).fill(9, 144, 256).fill(7, 256, 280).fill(5, 288, 320);
    for (let i = 0; i < 320; i++) if (this.lengths[i] !== 0) addSymbol((i < 288 ? LITERALS : DISTANCES) + (this.lengths[i] & 15), i);
    if (this.part !== Part.Lengths) this.build(input);
  }

  private storedLength(input: Uint8Array): int {
    if (!this.has(input, 32)) return Stop.NeedsInput;
    this.left = this.take(16);
    if (this.take(16) !== (this.left ^ 0xffff)) return this.fail("invalid stored block lengths");
    this.part = Part.Stored;
    return GOES_ON;
  }

  private stored(input: Uint8Array, out: Uint8Array, enough: usize): int {
    const end = Math.min(out.length, enough, this.full);
    for (; this.count >= 8 && this.left > 0 && this.written < end; this.left--) out[this.written++] = this.take(8);
    const part = input.subarray(this.read, this.read + Math.min(this.left, Math.max(end - this.written, 0)));
    out.set(part, this.written);
    this.read += part.length;
    this.written += part.length;
    this.left -= part.length;
    if (this.left > 0) return this.written >= end ? Stop.NeedsRoom : Stop.NeedsInput;
    this.endBlock();
    return GOES_ON;
  }

  private counts(input: Uint8Array): int {
    if (!this.has(input, 14)) return Stop.NeedsInput;
    this.literals = (this.take(5) & 31) + 257;
    const distances = (this.take(5) & 31) + 1;
    this.symbols = this.literals + distances;
    this.wanted = (this.take(4) & 15) + 4;
    if (this.literals > 286 || distances > 30) return this.fail("too many length or distance symbols");
    this.precodeLengths = 0n;
    this.done = 0;
    this.part = Part.Precode;
    return GOES_ON;
  }

  private readPrecode(input: Uint8Array): int {
    for (; this.done < this.wanted; this.done++) {
      if (!this.has(input, 3)) return Stop.NeedsInput;
      this.precodeLengths |= u64(this.take(3)) << u64(3 * (ORDER[this.done] & 31));
    }
    if (!widest(d => buildPrecode(d, this.precodeLengths, this.precode, 128))) return this.fail("invalid code lengths set");
    clearCodes();
    this.lengths.fill(0);
    user = this;
    turnOfUser = ++this.turns;
    this.isFixed = isForFixed = false;
    this.done = 0;
    this.part = Part.Lengths;
    return GOES_ON;
  }

  private readLengths(input: Uint8Array): int {
    const { literals, symbols } = this;
    let { bits, read, previous } = this;
    let count: int = this.count;
    let done: int = this.done;
    let isWrong = false;
    while (done < symbols) {
      if (read + 8 <= input.length) {
        bits |= wrapU64(load64(input, read) << u64(count & 63));
        read += (63 - count) >> 3;
        count |= 56;
      } else for (; count <= 55 && read < input.length; count += 8) bits |= wrapU64(u64(input[read++]) << u64(count));
      const entry = this.precode[int(bits & 127n)];
      const symbol = entry & 31;
      let used = entry >> 5;
      let times = 1;
      let length = symbol & 15;
      if (symbol >= 16) {
        const extra = symbol === 16 ? 2 : symbol === 17 ? 3 : 7;
        times = (symbol === 18 ? 11 : 3) + (int((bits >> u64(used)) & 127n) & ((1 << extra) - 1));
        length = symbol === 16 ? previous : 0;
        used += extra;
      }
      if (used > count) break;
      isWrong = done + times > symbols || (symbol === 16 && done === 0);
      if (isWrong) break;
      bits >>= u64(used);
      count -= used;
      previous = length;
      if (symbol > 16) done += times;
      else {
        for (const end = done + times; done < end; done++) {
          const at = Math.min(done < literals ? done : done - literals + 288, 319);
          this.lengths[at] = length;
          addSymbol(done < literals ? LITERALS + length : DISTANCES + length, at);
        }
      }
    }
    this.bits = bits & below(u64(count));
    this.count = count;
    this.read = read;
    this.previous = previous;
    this.done = done;
    if (isWrong) return this.fail("invalid bit length repeat");
    if (done < symbols) return Stop.NeedsInput;
    if (this.lengths[256] === 0) return this.fail("invalid code -- missing end-of-block");
    const problem = this.build(input);
    if (problem !== "") return this.fail(problem);
    this.startSymbols();
    return GOES_ON;
  }

  /** While there is plenty of input and room, and nothing is out of the ordinary */
  private quickly<W extends Width>(d: Cpu<W>, whole: Uint8Array, out: Uint8Array, last: int, entries: Uint8Array): void {
    "use noinline";
    requires(last + SLACK <= out.length);
    const byte = this.read - ((this.count + 7) >> 3);
    if (byte < 0 || byte + 16 > whole.length || entries.length < WORK || this.written > last) return;
    willWrite(out);
    if (this.turnedFrom < 0 || byte + 64 > this.turnedFrom + this.turned) {
      this.turned = Math.min(last - this.written + 128, REACH);
      turn(d, whole.subarray((this.turnedFrom = byte), byte + this.turned), entries);
    }
    const input = whole.subarray(this.turnedFrom, this.turnedFrom + this.turned);
    const end = input.length & 0x3fff;
    const first = (byte - this.turnedFrom) & 0x1fff;
    const unused = 52n | u64((12 - tables.bits) & 3);
    const farthest = this.farthest;
    let at: int = this.written;
    let read: Int<0, 16400> = first + 7;
    let count = u64(56 - ((0 - this.count) & 7));
    let bits = wrapU64(load64(entries, TURNED - first) << u64((0 - this.count) & 7));
    let entry = load32(entries, 4 * int((bits >> unused) & 4095n));
    while (at <= last && read < 16384) {
      // All 64 bits are good after that, so that the next entry does not have to wait for it.
      bits |= load64(entries, TURNED - read) >> (count & 63n);
      read += int(((count & 63n) ^ 63n) >> 3n);
      count |= 56n;
      if (read >= end) break;
      if ((entry & Entry.Literals) !== 0) {
        for (const i of [0, 1, 2] as const) {
          store16(out, at, entry >>> 16);
          at += (entry >> 6) & 3;
          bits = wrapU64(bits << u64(entry & 63));
          count = wrapU64(count - u64(entry));
          entry = load32(entries, 4 * int((bits >> unused) & 4095n));
          if ((entry & Entry.Literals) === 0) break;
        }
        continue;
      }
      const bit = 8 * read - int(count & 63n);
      if (!isInside(bit >> 3, input.length - 7)) break;
      let straight = load64(input, bit >> 3) >> u64(bit & 7);
      if ((entry & Entry.Link) === Entry.Long) {
        entry = search(LITERALS, straight);
        if ((entry & Entry.Literals) !== 0) continue;
      }
      let rest = bits;
      let more: u8 = 0;
      let used = 0n;
      let far = entry;
      if ((entry & Entry.Link) !== 0) {
        more = numberOf(entry, straight) & 255;
        used = u64(entry);
        rest = wrapU64(rest << (used & 63n));
        straight >>= used & 63n;
        far = load32(entries, Entry.Length + 4 * int((rest >> unused) & 4095n));
        if ((far & Entry.Link) !== 0) far = search(DISTANCES, straight);
      }
      const distance = numberOf(far, straight) + 1;
      const from = at - distance;
      if ((far & Entry.Stop) !== 0 || from < 0 || distance > farthest) break;
      const length = more + ((far >> 6) & 63);
      bits = wrapU64(rest << u64(far & 63));
      count = wrapU64(count - used - u64(far));
      entry = load32(entries, 4 * int((bits >> unused) & 4095n));
      if (length <= d.bytes && length <= distance) store(out, at, load(d, out, from));
      else copyMatch(d, out, from, at, at + length);
      at += length;
    }
    this.written = at;
    this.goTo(whole, 8 * (this.turnedFrom + read) - int(count & 63n));
  }

  private goTo(input: Uint8Array, bit: int): void {
    this.read = Math.min(Math.max(Math.trunc(bit / 8), 0), input.length);
    this.bits = 0n;
    this.count = 0;
    if (this.has(input, bit & 7)) this.drop(bit & 7);
  }

  private carefully(input: Uint8Array, out: Uint8Array): int {
    this.has(input, 48);
    const bits = this.bits;
    let entry = tables.lookUp(work, 0, bits);
    const takesOne = this.written + 1 >= out.length || this.written >= this.full;
    if ((entry & Entry.Link) === Entry.Long || (entry & 63) > this.count || takesOne) entry = search(LITERALS, bits);
    let used = entry & 63;
    if (used > this.count) return Stop.NeedsInput;
    if ((entry & Entry.Literals) !== 0) {
      if (this.written >= out.length) return Stop.NeedsRoom;
      out[this.written++] = entry >>> 16;
      if ((entry & Entry.OneByte) === 0) out[this.written++] = entry >>> 24;
      this.distance = 0;
      this.drop(used);
      return GOES_ON;
    }
    if ((entry & Entry.Stop) !== 0) {
      if (entry < Entry.End) return this.fail("invalid literal/length code");
      this.drop(used);
      this.endBlock();
      return GOES_ON;
    }
    let length = 0;
    let rest = bits;
    if ((entry & Entry.Link) !== 0) {
      length = numberOf(entry, bits);
      rest >>= u64(used);
      entry = tables.lookUp(work, Entry.Length, rest);
      if ((entry & Entry.Link) !== 0) entry = search(DISTANCES, rest);
      used += entry & 63;
      if (used > this.count) return Stop.NeedsInput;
      if ((entry & Entry.Stop) !== 0) return this.fail("invalid distance code");
    }
    const distance = numberOf(entry, rest) + 1;
    this.drop(used);
    if (distance > Math.min(this.written, this.farthest)) return this.fail(TOO_FAR);
    this.left = length + ((entry >> 6) & 63);
    this.distance = distance;
    return this.match(out);
  }

  private match(out: Uint8Array): int {
    const at = this.written;
    if (this.distance > at) return this.fail(TOO_FAR);
    const end = Math.min(at + this.left, out.length);
    copyExactly(out, at - this.distance, at, end);
    this.left -= end - at;
    this.written = end;
    this.part = this.left > 0 ? Part.Match : Part.Symbols;
    return this.left > 0 ? Stop.NeedsRoom : GOES_ON;
  }

  /** The output is going to be copied there. */
  aim(goal: Own<Uint8Array>): void {
    this.lanes.goal = goal;
  }

  shiftGoal(by: int): void {
    this.lanes.shift = by;
  }

  takeGoal(): Uint8Array {
    const none = new Uint8Array(0), goal = this.lanes.goal;
    this.lanes.goal = none;
    return goal;
  }

  /** Whether the block has ended */
  private inLanes(d: Cpu<256, "avx2">, input: Uint8Array, out: Uint8Array, enough: usize): boolean {
    const lanes = this.lanes;
    lanes.bit = 8 * this.read - this.count;
    lanes.written = this.written;
    lanes.full = this.full;
    const outcome = lanes.decode(d, input, tables, work, out, Math.min(enough, this.full - ROOM_FOR_LANES + 1));
    this.usesLanes = outcome !== Outcome.GaveUp;
    this.written = lanes.written;
    this.turnedFrom = -1;
    this.goTo(input, lanes.bit);
    return outcome === Outcome.BlockEnded;
  }

  /** Whether that is the way to go on */
  private hasGuessed(d: Cpu<256, "avx2">, input: Uint8Array, out: Uint8Array, enough: usize): boolean {
    const last = Math.min(out.length, enough, this.full) - TURN, guess = this.guess;
    if (this.written > last || this.read + TURN > input.length || this.count > 8 * this.read) return false;
    guess.bit = 8 * this.read - this.count;
    guess.written = this.written;
    guess.literals(d, tables.usual, input, out, last);
    this.written = guess.written;
    this.turnedFrom = -1;
    this.goTo(input, guess.bit);
    return true;
  }

  private decode(input: Uint8Array, out: Uint8Array, enough: usize): int {
    const wide = simd256();
    if (wide !== null && tables.usual !== 0 && this.hasGuessed(wide, input, out, enough)) return this.carefully(input, out);
    const hasRoom = this.written + SPAN < out.length && out.length >= 2 * SPAN && this.written + ROOM_FOR_LANES <= this.full;
    const hasStage = hasRoom && input.length - this.read >= WORTH_LANES && this.farthest === 32768;
    if (wide !== null && this.usesLanes && hasStage && this.count <= 8 * this.read && this.inLanes(wide, input, out, enough)) {
      this.endBlock();
      return GOES_ON;
    }
    const last = Math.min(out.length - SLACK, enough - 1, this.full - (this.notesDistance ? SLACK : ROUND));
    if (this.usesLanes && hasStage) {
    } else if (wide !== null) this.quickly(wide, input, out, last, work);
    else this.quickly(simd128(), input, out, last, work);
    let result = this.written >= enough ? Stop.NeedsRoom : this.carefully(input, out);
    while (
      result === GOES_ON &&
      this.part === Part.Symbols &&
      this.written < enough &&
      (this.written > last || this.read + 16 > input.length)
    ) {
      result = this.carefully(input, out);
    }
    return result;
  }

  private next(input: Uint8Array, out: Uint8Array, enough: usize): int {
    switch (this.part) {
      case Part.Header:
        return this.header(input);
      case Part.StoredLength:
        return this.storedLength(input);
      case Part.Stored:
        return this.stored(input, out, enough);
      case Part.Counts:
        return this.counts(input);
      case Part.Precode:
        return this.readPrecode(input);
      case Part.Lengths:
        return this.readLengths(input);
      case Part.Symbols:
        return this.decode(input, out, enough);
      case Part.Match:
        return this.match(out);
      case Part.Done:
        return Stop.Done;
      case Part.Failed:
        return Stop.BadData;
    }
  }

  /**
   * `out` has what came before up to `from`, or the last 32 KB of it. It may be scribbled on from there to its end.
   * There is no more room when the output has come to `enough`, or a little further.
   */
  run(input: Uint8Array, out: Uint8Array, from: usize, enough: usize): Stop {
    this.read = 0;
    this.turnedFrom = -1;
    this.written = from;
    if ((this.isFixed ? !isForFixed : isForFixed || user !== this || turnOfUser !== this.turns) && this.part >= Part.Lengths && this.part <= Part.Match) this.takeTurn(input);
    this.usesLanes = tables.isLinked && tables.usual === 0 && simd256() !== null;
    let result = GOES_ON;
    while (result === GOES_ON) {
      result = this.next(input, out, enough);
      if (this.stopsAtBlock && result === GOES_ON && this.part === Part.Header) result = Stop.BlockEnded;
    }
    if (result !== Stop.NeedsInput) {
      const unused = Math.min(this.count >> 3, this.read);
      this.read -= unused;
      this.count -= 8 * unused;
      this.bits &= below(u64(this.count));
    }
    return result as Stop;
  }
}
