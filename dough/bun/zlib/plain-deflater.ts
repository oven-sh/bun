"use dough";
"use on demand";
// RFC 1950, 1951 and 1952, for processors without AVX2
import { adler32, crc32 } from "../hash/checksums.ts";
import { Search } from "../lz/finder.ts";
import { Effort } from "../lz/habits.ts";
import { Output } from "../lz/output.ts";
import { Blocks, MOST_STORED } from "./blocks.ts";

/** zlib's numbers */
export const enum Flush {
  None,
  Partial,
  Sync,
  Full,
  Finish,
  Block,
}

export const enum Strategy {
  Default,
  Filtered,
  HuffmanOnly,
  Rle,
  Fixed,
}

export const enum Container {
  Raw,
  Zlib,
  Gzip,
}

export const enum Status {
  NeedsInput,
  NeedsRoom,
  Ended,
  InvalidState,
  InputAfterFinish,
}

const enum Phase {
  Header,
  Blocks,
  Done,
}

export type Level = Int<0, 9>;
const EFFORTS = [
  Effort.Lowest,
  Effort.Lowest,
  Effort.Lower,
  Effort.Hasty,
  Effort.Low,
  Effort.Medium,
  Effort.Medium,
  Effort.High,
  Effort.High,
];
const MOST_KEPT = 1 << 20;
const MOST_AT_ONCE = 1 << 23;
let scratch = new Output();

/** From the weakest to the strongest */
function rank(flush: Flush): int {
  return flush === Flush.Block ? 1 : 2 * flush;
}

/** Of those between which there can be a change within a block */
function group(level: Level): int {
  return level >= 3 && level <= 6 ? 3 : Math.min(level, 7);
}

function forgets(flush: Flush): boolean {
  return flush === Flush.Full || flush === Flush.Finish;
}

function turned(n: u32): u32 {
  return ((n << 24) | ((n & 0xff00) << 8) | ((n >>> 8) & 0xff00) | (n >>> 24)) >>> 0;
}

export class PlainDeflater implements Alone {
  /** How much of the input has been used, and where the output ends */
  read: usize = 0;
  written: usize = 0;
  private level: Level = 6;
  private strategy: Strategy = Strategy.Default;
  private phase: Phase = Phase.Header;
  private hasStarted = false;
  private hasDictionary = false;
  private flushed: int = -1;
  private sum: u32 = 0;
  private size: u32 = 0;
  private readonly blocks: Blocks;
  private pending = new Output();
  private handedOut: usize = 0;

  constructor(
    private readonly container: Container,
    private readonly windowBits: Int<8, 15>,
    private readonly memoryLevel: Int<1, 9>,
    level: Level,
    strategy: Strategy,
  ) {
    this.blocks = new Blocks(1 << Math.max(windowBits, 9), memoryLevel + 7);
    this.choose(level, strategy);
  }

  private choose(level: Level, strategy: Strategy): void {
    const blocks = this.blocks;
    this.level = level;
    this.strategy = strategy;
    blocks.search = strategy === Strategy.HuffmanOnly ? Search.Nothing : strategy === Strategy.Rle ? Search.Runs : Search.Matches;
    blocks.effort = level === 9 ? Effort.Highest : EFFORTS[level];
    blocks.least = strategy === Strategy.Filtered && level >= 7 ? 6 : level === 9 ? 3 : 4;
    blocks.isFixed = strategy === Strategy.Fixed;
    blocks.reconsider();
  }

  /** For another stream, with the last parameters. It gives back its memory. */
  reset(): void {
    this.phase = Phase.Header;
    this.hasStarted = this.hasDictionary = false;
    this.flushed = -1;
    this.pending.length = this.handedOut = 0;
    this.blocks.reset();
  }

  /** Before anything else. Whether it may have one. */
  setDictionary(dictionary: Uint8Array): boolean {
    const window = this.blocks.window;
    if (this.hasStarted || this.hasDictionary || this.container === Container.Gzip) return false;
    if (dictionary.length === 0) return true;
    this.hasDictionary = true;
    this.sum = adler32(dictionary, 1);
    window.add(dictionary.subarray(Math.max(dictionary.length - window.size, 0)));
    this.blocks.start = window.position = window.end;
    return true;
  }

  /** Nothing changes if a block would have to be flushed first. */
  setParameters(level: Level, strategy: Strategy): Status {
    if ((strategy !== this.strategy || group(level) !== group(this.level)) && this.hasStarted) {
      if (this.phase === Phase.Done) return Status.InvalidState;
      if (this.blocks.start !== this.blocks.window.end) return Status.NeedsRoom;
    }
    this.choose(level, strategy);
    return Status.NeedsInput;
  }

  private putHeader(out: Output): void {
    const { blocks, level } = this;
    const isFastest = level < 2 || this.strategy >= Strategy.HuffmanOnly;
    this.phase = Phase.Blocks;
    this.size = 0;
    if (this.container === Container.Gzip) {
      blocks.put(out, 0x00088b1f, 32);
      blocks.put(out, 0, 32);
      blocks.put(out, 0x300 | (level === 9 ? 2 : isFastest ? 4 : 0), 16);
      this.sum = 0;
    } else if (this.container === Container.Zlib) {
      const effort = isFastest ? 0 : level < 6 ? 1 : level === 6 ? 2 : 3;
      const header = ((this.windowBits - 8) << 12) | 0x800 | (effort << 6) | (this.hasDictionary ? 32 : 0);
      blocks.put(out, turned(header + 31 - (header % 31)) >>> 16, 16);
      if (this.hasDictionary) blocks.put(out, turned(this.sum), 32);
      this.sum = 1;
    }
  }

  private putTrailer(out: Output): void {
    const blocks = this.blocks;
    this.phase = Phase.Done;
    blocks.align(out);
    if (this.container === Container.Zlib) blocks.put(out, turned(this.sum), 32);
    if (this.container === Container.Gzip) {
      blocks.put(out, this.sum, 32);
      blocks.put(out, this.size, 32);
    }
    blocks.forgetHistory();
  }

  /** As much as the window takes */
  private take(input: Uint8Array): usize {
    const window = this.blocks.window;
    const count = window.add(input);
    const part = window.bytes.subarray(window.end - count, window.end);
    if (this.container === Container.Zlib) this.sum = adler32(part, this.sum);
    if (this.container === Container.Gzip) this.sum = crc32(part, this.sum);
    this.size = (this.size + part.length) >>> 0;
    return part.length;
  }

  private putMarker(out: Output, flush: Flush): void {
    if (flush === Flush.Partial) this.blocks.put(out, 2, 10);
    if (flush === Flush.Sync || flush === Flush.Full) this.blocks.putStoredHeader(out, 0, false);
    if (flush === Flush.Full) this.blocks.forgetHistory();
    if (flush === Flush.Finish) this.putTrailer(out);
  }

  /** All of the input, up to the end of a block */
  private packAll(input: Uint8Array, out: Output, flush: Flush): void {
    const blocks = this.blocks;
    const isLast = flush === Flush.Finish;
    blocks.takeTurn();
    for (let read = 0; ; blocks.slide()) {
      read += this.take(input.subarray(read));
      const isAll = read === input.length;
      if (this.level === 0) blocks.window.position = blocks.window.end;
      if (this.level === 0 && (blocks.window.end > blocks.start || isLast)) blocks.store(out, blocks.window.end, isAll && isLast);
      else blocks.pack(out, isAll, isAll && forgets(flush));
      if (isAll) break;
      if (blocks.mayBeStored) blocks.endBlock(out, false);
    }
    if (this.level > 0) blocks.endBlock(out, isLast);
  }

  /** Adds what all of the input makes, and the flush, which is not `None`. */
  packInto(input: Uint8Array, out: Output, flush: Flush): void {
    this.hasStarted = true;
    if (this.phase === Phase.Header) this.putHeader(out);
    this.packAll(input, out, flush);
    this.putMarker(out, flush);
  }

  /** The same, which is good until the next time */
  pack(input: Uint8Array, flush: Flush): View<Uint8Array> {
    if (scratch.bytes.length > MOST_KEPT) scratch = new Output();
    scratch.length = 0;
    this.packInto(input, scratch, flush);
    return scratch.bytes.subarray(0, scratch.length);
  }

  /** Whether nothing is left */
  private handOut(out: Uint8Array): boolean {
    const part = this.pending.bytes.subarray(this.handedOut, Math.min(this.pending.length, this.handedOut + out.length - this.written));
    out.set(part, this.written);
    this.written += part.length;
    this.handedOut += part.length;
    if (this.handedOut < this.pending.length) return false;
    this.pending.length = this.handedOut = 0;
    return true;
  }

  /** Blocks are as large as there is room for, unless that is little. Whether the flush is complete. */
  private store(input: Uint8Array, room: int, flush: Flush): boolean {
    const { blocks, pending } = this;
    const window = blocks.window;
    const least = Math.min((256 << this.memoryLevel) - 5, window.size);
    if (window.room < MOST_STORED) {
      window.position = blocks.start;
      blocks.slide();
    }
    const wanted = Math.min(Math.max(room - ((blocks.held + 10) >> 3) - 4, least), MOST_STORED);
    const missing = Math.max(wanted - (window.end - blocks.start), 0);
    this.read += this.take(input.subarray(this.read, this.read + missing));
    window.position = window.end;
    const length = Math.min(window.end - blocks.start, wanted);
    const isAll = this.read === input.length && blocks.start + length === window.end;
    if (length < least && flush === Flush.None) return false;
    if (length > 0 || flush === Flush.Finish) blocks.store(pending, blocks.start + length, isAll && flush === Flush.Finish);
    return isAll && flush !== Flush.None;
  }

  /** The same for as much as the window takes */
  private compress(input: Uint8Array, flush: Flush): boolean {
    const blocks = this.blocks;
    if (flush !== Flush.None && input.length - this.read <= MOST_AT_ONCE) {
      this.packAll(input.subarray(this.read), this.pending, flush);
      this.read = input.length;
      return true;
    }
    if (blocks.window.room === 0) blocks.slide();
    this.read += this.take(input.subarray(this.read));
    const isAll = this.read === input.length && flush !== Flush.None;
    if (!isAll && blocks.window.room > 0) return false;
    blocks.takeTurn();
    blocks.pack(this.pending, isAll, isAll && forgets(flush));
    if (isAll || blocks.mayBeStored) blocks.endBlock(this.pending, isAll && flush === Flush.Finish);
    else blocks.leaveFor(this.pending);
    return isAll;
  }

  /** As far as it gets */
  run(input: Uint8Array, out: Uint8Array, flush: Flush): Status {
    this.read = this.written = 0;
    if (this.phase === Phase.Done && flush !== Flush.Finish) return Status.InvalidState;
    if (out.length === 0) return Status.NeedsRoom;
    if (this.phase === Phase.Done && input.length > 0) return this.handOut(out) ? Status.InputAfterFinish : Status.NeedsRoom;
    this.hasStarted = true;
    if (this.phase === Phase.Header) this.putHeader(this.pending);
    if (input.length > 0) this.flushed = 0;
    while (this.handOut(out)) {
      if (this.phase === Phase.Done) return Status.Ended;
      if (this.read === input.length && rank(flush) <= this.flushed) {
        this.flushed = rank(flush);
        return Status.NeedsInput;
      }
      if (this.written === out.length) break;
      if (this.level === 0 ? this.store(input, out.length - this.written, flush) : this.compress(input, flush)) {
        this.putMarker(this.pending, flush);
        this.flushed = rank(flush);
      }
      this.flushed = Math.max(this.flushed, 0);
    }
    return Status.NeedsRoom;
  }
}
