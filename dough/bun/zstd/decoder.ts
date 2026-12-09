"use dough";
// Frames
import { Filling, hasRoomFor, int, isWithThreads, load32, shortened, staleBytes, u64, wrapU64 } from "dough";
import { XxHash64 } from "../hash/xxhash.ts";
import { History } from "../lz/history.ts";
import { Blocks, forgetBench } from "./blocks.ts";
import { FRAME, MOST_IN_BLOCK, Problem, SKIPPABLE } from "./format.ts";
import { bitsAt } from "./fse.ts";
import { SLACK } from "./sequences.ts";

const enum Part {
  Header,
  Skipped,
  BlockHeader,
  Block,
  Checksum,
  End,
}

export const enum Status {
  Pending,
  /** A frame has ended, and all of it has been handed out. */
  Complete,
  Failed,
}

export const UNKNOWN = -1;
export const INVALID = -2;
const NOTHING = new Uint8Array(0);
const MOST_KEPT = 1 << 22;
const MOST_TRUSTED = 1 << 24;
let spare: PerThread<Gc<History[]> | null> = null;

/** Whether they start with a magic number, or with as much of one as there is */
export function mayStartFrame(bytes: Uint8Array): boolean {
  const there = bytes.length < 4 ? (1 << (8 * bytes.length)) - 1 : -1;
  const first = int(bitsAt(bytes, 0) & 0xffffffffn);
  return bytes.length > 0 && (((first ^ FRAME) & there) === 0 || ((first ^ SKIPPABLE) & there & ~15) === 0);
}

class Header implements Value {
  problem: Problem = Problem.None;
  /** More than there is if it is incomplete */
  length: u8 = 5;
  isSkippable = false;
  hasChecksum = false;
  size: int = UNKNOWN;
  exactSize: u64 = 0n;
  window: int = 0;
  dictionary: u32 = 0;

  read(bytes: Uint8Array): void {
    this.length = 5;
    this.problem = bytes.length === 0 || mayStartFrame(bytes) ? Problem.None : Problem.PrefixUnknown;
    if (bytes.length < 5 || this.problem !== Problem.None) return;
    this.isSkippable = load32(bytes, 0) !== FRAME;
    const descriptor = bytes[4];
    const ofWindow = (descriptor & 32) === 0 ? 1 : 0,
      ofId = (1 << (descriptor & 3)) >> 1;
    const ofSize = descriptor < 64 ? 1 - ofWindow : 1 << (descriptor >> 6);
    this.length = this.isSkippable ? 8 : 5 + ofWindow + ofId + ofSize;
    if (bytes.length < this.length) return;
    if (this.isSkippable) return void (this.size = int(bitsAt(bytes, 32) & 0xffffffffn));
    const field = (at: int, count: int): u64 =>
      count === 8 ? bitsAt(bytes, 8 * at) : bitsAt(bytes, 8 * at) & ((1n << u64(8 * (count & 7))) - 1n);
    const size = field(5 + ofWindow + ofId, ofSize);
    this.exactSize = ofSize === 2 ? (size & 0xffffn) + 256n : size;
    this.size =
      ofSize === 0 || size === 0xffffffffffffffffn
        ? UNKNOWN
        : size >> 46n !== 0n
          ? 2 ** 46
          : int(size & 0x3fffffffffffn) + (ofSize === 2 ? 256 : 0);
    this.window =
      ofWindow === 0 ? (this.size === UNKNOWN ? 2 ** 46 : this.size) : (8 + (bytes[5] & 7)) * 2 ** 7 * (1 << Math.min(bytes[5] >> 3, 21));
    this.dictionary = int(field(5 + ofWindow, ofId) & 0xffffffffn);
    this.hasChecksum = (descriptor & 4) !== 0;
    if ((descriptor & 8) !== 0) this.problem = Problem.FrameParameterUnsupported;
    else if (ofWindow === 1 && bytes[5] >> 3 > 21) this.problem = Problem.WindowTooLarge;
  }

  /** Of the frame that they start with, or more than there is */
  frameLength(bytes: Uint8Array): int {
    if (this.isSkippable) return 8 + this.size;
    for (let at: int = this.length; at + 3 <= bytes.length;) {
      const block = bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
      if ((block & 6) === 6) break;
      at += 3 + ((block & 6) === 2 ? 1 : block >> 3);
      if ((block & 1) === 1) return at + (this.hasChecksum ? 4 : 0);
    }
    return bytes.length + 1;
  }
}

/** What the headers of the frames add up to */
/** Up to there it counts that the last sequences have room behind them. */
const SHORT = 16384;

export function declaredSize(input: Uint8Array): int {
  const header = new Header();
  let total: u64 = 0n;
  for (let at = 0; at < input.length; at += header.frameLength(input.subarray(at))) {
    header.read(input.subarray(at));
    if (header.problem !== Problem.None || at + header.length > input.length) return INVALID;
    if (header.size === UNKNOWN) return UNKNOWN;
    const sum = wrapU64(total + (header.isSkippable ? 0n : header.exactSize));
    if (at + header.frameLength(input.subarray(at)) > input.length || sum < total || sum === 0xfffffffffffffffen) return INVALID;
    total = sum;
  }
  return total === 0xffffffffffffffffn ? UNKNOWN : total >> 46n !== 0n ? 2 ** 46 : int(total & 0x3fffffffffffn);
}

export function forgetRoom(): void {
  spare = null;
  forgetBench();
}

export class Decoder {
  /** How much of the input has been used, and where the output ends */
  read: usize = 0;
  written: usize = 0;
  problem: Problem = Problem.None;
  /** A frame with too large a window is refused even if it is short. */
  sticksToWindow = false;
  /** How many runs in a row have got nowhere behind the header of a frame */
  idle: int = 0;
  /** The last byte of a frame counts as read once all output is out. */
  withholds = false;
  private isWithheld = false;
  private part: Part = Part.Header;
  private readonly header = new Header();
  private readonly blocks = new Blocks();
  private history: History | null = null;
  private dictionary: Lasting<Uint8Array> = new Uint8Array(0);
  private mostWindow: int = 2 ** 27 + 1;
  private block: u32 = 0;
  private left: int = 0;
  private decoded: int = 0;
  /** How much the output takes, and whether it is yet to grow that far */
  private offered: int = 2 ** 46;
  private grows = true;
  /** The frame is all there and fits, so that the window matters less. */
  private isAtHand = false;
  /** Where the output would be otherwise in libzstd's ring, and where the last lap ended, or -1. That shows if a frame is damaged. */
  private inRing: int = 0;
  private lastLap: int = -1;
  private hash: XxHash64 | null = null;
  /** The start of what has to be in one piece */
  private gathered: Uint8Array = new Uint8Array(0);
  private have: usize = 0;

  /** Whether it is valid */
  setDictionary(dictionary: Uint8Array): boolean {
    this.dictionary = dictionary.slice();
    if (this.history !== null) this.history.hasStart = false;
    return this.blocks.startFrame(dictionary);
  }

  /** The same for one that stays as it is until the frame has ended. `isKnown`: it is what `startsWith` has. */
  lendDictionary(dictionary: Lasting<Uint8Array>, isKnown: boolean): void {
    this.dictionary = dictionary;
    if (this.history !== null) this.history.hasStart &&= isKnown;
  }

  get startsWith(): View<Uint8Array> {
    const history = this.history;
    return history !== null && history.hasStart ? history.bytes.subarray(0, this.dictionary.length) : NOTHING;
  }

  setMostWindow(log: int): boolean {
    if (log !== 0 && (log < 10 || log > 31)) return false;
    this.mostWindow = 2 ** 10 * (1 << ((log || 27) - 10));
    return true;
  }

  /** It forgets the frame in progress, and gives back its memory. */
  reset(): void {
    const history = this.history;
    this.part = Part.Header;
    this.problem = Problem.None;
    this.have = this.idle = 0;
    this.isWithheld = false;
    this.history = null;
    this.blocks.forget();
    if (history === null || (spare ??= []).length >= 2 || history.bytes.length > MOST_KEPT) return;
    history.hasStart = false;
    spare.push(history);
  }

  private fail(problem: Problem): false {
    this.problem = problem;
    return false;
  }

  /** Whether `count` bytes are there now */
  private gather(input: Uint8Array, count: int): boolean {
    const part = input.subarray(this.read, this.read + count - this.have);
    if (this.gathered.length < count) {
      const larger = new Uint8Array(count > 18 ? Math.min(2 * count, MOST_IN_BLOCK) : 18);
      larger.set(this.gathered.subarray(0, this.have));
      this.gathered = larger;
    }
    this.gathered.set(part, this.have);
    this.have += part.length;
    this.read += part.length;
    return this.have === count;
  }

  private readHeader(input: Uint8Array): boolean {
    const { header, read, have } = this;
    if (this.have === 0) header.read(input.subarray(this.read));
    if (this.have === 0 && this.read + header.length <= input.length) this.read += header.length;
    else {
      for (let wanted = 0; wanted < header.length && header.problem === Problem.None; header.read(this.gathered.subarray(0, this.have))) {
        if (wanted > this.have) return false;
        this.gather(input, (wanted = header.length));
      }
      if (header.problem === Problem.None && this.have < header.length) return false;
    }
    this.have = 0;
    if (header.problem !== Problem.None) return ((this.read = read), this.fail(header.problem));
    this.left = header.size;
    this.part = header.isSkippable ? Part.Skipped : Part.BlockHeader;
    if (header.isSkippable) return true;
    this.blocks.startFrame(this.dictionary);
    if (header.dictionary !== 0 && header.dictionary !== (this.blocks.content > 0 ? load32(this.dictionary, 4) : 0))
      return this.fail(Problem.DictionaryWrong);
    const { size, window } = header;
    const fits =
      size === UNKNOWN
        ? this.grows && window <= this.mostWindow
        : size <= this.offered && (!this.grows || Math.min(size, window) <= this.mostWindow);
    this.isAtHand = fits && have === 0 && read + header.frameLength(input.subarray(read)) <= input.length;
    if (Math.max(window, 1024) > this.mostWindow && (!this.isAtHand || this.sticksToWindow)) return this.fail(Problem.WindowTooLarge);
    this.decoded = this.inRing = 0;
    this.lastLap = -1;
    this.hash = header.hasChecksum ? new XxHash64() : null;
    return true;
  }

  private get mostInBlock(): int {
    return Math.min(this.header.window, MOST_IN_BLOCK);
  }

  private get ring(): int {
    const { size, window } = this.header;
    return Math.min(Math.max(window, 1024) + 2 * (this.mostInBlock + 32), size === UNKNOWN ? 2 ** 46 : size);
  }

  private get room(): int {
    return this.isAtHand ? this.offered - this.decoded : this.ring - this.inRing;
  }

  /** How far back the next block may refer */
  private get reach(): int {
    const all = this.decoded + this.dictionary.length;
    if (this.isAtHand) return this.sticksToWindow && this.decoded > this.header.window ? this.header.window : all;
    return this.lastLap < 0 ? all : Math.max(this.lastLap - this.mostInBlock - 32, this.inRing);
  }

  private goRound(made: int): void {
    this.inRing += made;
    if (made === 0 || this.ring === this.header.size || this.inRing + this.mostInBlock <= this.ring) return;
    this.lastLap = this.inRing;
    this.inRing = 0;
  }

  private endBlock(): boolean {
    const isLast = (this.block & 1) === 1;
    const size = this.header.size;
    if (size !== UNKNOWN && (this.decoded > size || (isLast && this.left === 0 && this.decoded !== size)))
      return this.fail(Problem.Corruption);
    if (this.left === 0) this.part = !isLast ? Part.BlockHeader : this.hash !== null ? Part.Checksum : Part.End;
    return true;
  }

  private readBlockHeader(input: Uint8Array): boolean {
    if (this.have === 0 && this.read + 3 <= input.length) {
      this.block = int(bitsAt(input.subarray(this.read), 0) & 0xffffffn);
      this.read += 3;
    } else {
      if (!this.gather(input, 3)) return false;
      this.block = int(bitsAt(this.gathered, 0) & 0xffffffn);
      this.have = 0;
    }
    const type = this.block & 6;
    this.left = type === 2 ? 1 : this.block >> 3;
    if (type === 6 || (this.left === 0 && type !== 0)) return this.fail(Problem.Corruption);
    if (this.left > this.mostInBlock && (!this.isAtHand || type !== 2)) {
      if (!this.isAtHand) return this.fail(Problem.Corruption);
      return this.fail(type === 4 ? Problem.SourceSizeWrong : this.left > this.room ? Problem.DestinationTooSmall : Problem.Corruption);
    }
    this.part = Part.Block;
    return this.left > 0 || this.endBlock();
  }

  /** Where the output ends then, or -1 */
  private readBlock(input: Uint8Array, out: Uint8Array, at: usize): int {
    const { read, left } = this;
    const type = this.block & 6;
    const room = this.room;
    let end: int = at;
    if (type === 0) {
      const part = input.subarray(read, read + left);
      if (part.length > room || at + part.length > out.length) return (this.fail(Problem.DestinationTooSmall), -1);
      out.set(part, at);
      this.read += part.length;
      this.left -= part.length;
      end += part.length;
      if (part.length === 0) return -1;
    } else if (type === 2) {
      if (read === input.length) return -1;
      end += this.block >> 3;
      if (end - at > room) return (this.fail(Problem.DestinationTooSmall), -1);
      if (end - at > this.mostInBlock || end > out.length) return (this.fail(Problem.Corruption), -1);
      out.fill(input[this.read++], at, end);
      this.left = 0;
    } else {
      if (this.have === 0 && read + left <= input.length) {
        this.problem = this.blocks.decode(input.subarray(read, read + left), out, at, this.mostInBlock, room);
        this.read += left;
      } else {
        if (!this.gather(input, left)) return -1;
        this.problem = this.blocks.decode(this.gathered.subarray(0, left), out, at, this.mostInBlock, room);
        this.have = 0;
      }
      if (this.problem !== Problem.None) return -1;
      end = this.blocks.written;
      this.left = 0;
    }
    this.decoded += end - at;
    this.goRound(end - at);
    this.hash?.add(out.subarray(at, end));
    return this.endBlock() ? end : -1;
  }

  private readChecksum(input: Uint8Array): boolean {
    if (!this.gather(input, 4)) return false;
    this.have = 0;
    this.part = Part.End;
    return (bitsAt(this.gathered, 0) & 0xffffffffn) === ((this.hash?.digest() ?? 0n) & 0xffffffffn) || this.fail(Problem.ChecksumWrong);
  }

  /** What makes no output. Whether it can go on. */
  private around(input: Uint8Array): boolean {
    if (this.part === Part.Header) return this.readHeader(input);
    if (this.part === Part.BlockHeader) return this.readBlockHeader(input);
    if (this.part === Part.Checksum) return this.readChecksum(input);
    const skipped = Math.min(this.left, input.length - this.read);
    this.read += skipped;
    if ((this.left -= skipped) === 0) this.part = Part.End;
    return this.left === 0;
  }

  /**
   * Up to the end of a block that makes something, or of a frame. All that was made before has been handed out. Whether it has come so far.
   */
  step(input: Uint8Array): boolean {
    if (this.problem !== Problem.None) return false;
    const history = (this.history ??= spare?.pop() ?? new History());
    if (this.part === Part.Header) history.startWith(this.dictionary);
    while (this.part !== Part.Block && this.part !== Part.End) if (!this.around(input)) return false;
    if (this.part === Part.End) return true;
    const { size, window } = this.header;
    const total = size === UNKNOWN ? 2 ** 46 : this.dictionary.length + size + SLACK;
    const isCompressed = (this.block & 6) === 4;
    if (isCompressed && this.have + input.length - this.read < this.left) return this.gather(input, this.left);
    const more = isCompressed ? this.mostInBlock + SLACK : Math.min(this.block >> 3, this.mostInBlock);
    history.makeRoom(more, this.dictionary.length + window + 2 * MOST_IN_BLOCK + 1088, total);
    const first = Math.max(history.made - this.reach, 0);
    const end = this.readBlock(input, history.bytes.subarray(first), history.made - first);
    if (end >= 0) history.made = first + end;
    return end >= 0;
  }

  /** Whether a frame has ended. The next may begin then. */
  finish(): boolean {
    if (this.part !== Part.End) return false;
    this.part = Part.Header;
    this.idle = 0;
    return true;
  }

  get isInFrame(): boolean {
    return this.part !== Part.Header || this.have > 0;
  }

  handOut(most: int): View<Uint8Array> {
    return this.history === null ? NOTHING : this.history.handOut(most);
  }

  /** As far as it gets from `read` and `written` on, or to the end of a frame */
  onlyCopies(length: int, room: int): boolean {
    if (this.part <= Part.Skipped) return length === 0;
    return length < (this.part === Part.Block ? this.left - this.have : 2) || (this.history?.waiting ?? 0) > room;
  }

  run(input: Uint8Array, out: Uint8Array): Status {
    const { read, written } = this;
    this.grows = this.sticksToWindow = false;
    if (this.part === Part.Header) this.offered = out.length - written;
    for (let goesOn = true; ; goesOn = this.step(input)) {
      if (this.problem !== Problem.None) return Status.Failed;
      this.written = this.history?.fill(out, this.written) ?? this.written;
      const isWaiting = (this.history?.waiting ?? 0) > 0;
      if (!isWaiting && this.isWithheld) {
        if (this.read === input.length) break;
        this.read++;
        this.isWithheld = false;
      }
      if (!isWaiting && this.finish()) return Status.Complete;
      if (isWaiting || !goesOn) break;
    }
    if (this.part !== Part.Header) this.idle = this.read === read && this.written === written ? this.idle + 1 : 0;
    if (this.withholds && this.part === Part.End && !this.isWithheld && this.read > read) {
      this.read--;
      this.isWithheld = true;
    }
    return Status.Pending;
  }

  /** Frames that say how long they are go straight to where they belong. */
  private straight(input: Uint8Array, out: Uint8Array, size: int): boolean {
    let start = 0;
    let at = 0;
    while (this.read < input.length) {
      if (this.part !== Part.Block) {
        if (!this.around(input)) return false;
      } else {
        const first = Math.max(at - this.reach, start);
        const end = this.readBlock(input, out.subarray(first), at - first);
        if (end < 0) return false;
        at = first + end;
      }
      if (this.finish()) start = at;
    }
    return !this.isInFrame && at === size;
  }

  /** What the input stands for, if it consists of whole frames, nothing is wrong with it and it is no more than `most` */
  all(input: Uint8Array, most: int): Uint8Array | null {
    const size = declaredSize(input);
    this.read = 0;
    this.grows = this.sticksToWindow || size === UNKNOWN || size > MOST_TRUSTED;
    this.offered = this.grows ? most : size;
    if (size === INVALID || size > most || input.length === 0) return null;
    if (size > 0 && size <= MOST_TRUSTED && this.dictionary.length === 0) {
      if (!hasRoomFor(size)) throw new RangeError("Out of memory");
      const out = staleBytes(size > SHORT || isWithThreads() ? size : size + 64);
      if (!this.straight(input, out, size)) return null;
      return out.length === size ? out : shortened(out, size);
    }
    let into = new Filling(size === UNKNOWN ? Math.min(4 * input.length, most) : Math.min(size, MOST_TRUSTED));
    while (this.step(input)) {
      const more = this.history?.waiting ?? 0;
      if (into.length + more > most) return null;
      if (more > into.room) {
        const room: int = Math.min(into.length + more + into.length + more, most);
        if (!hasRoomFor(room)) throw new RangeError("Out of memory");
        const larger = new Filling(room);
        larger.add(into.filled());
        into = larger;
      }
      into.add(this.handOut(more));
      if (this.finish() && this.read === input.length) return into.take();
    }
    return null;
  }
}
