"use dough";
"use on demand";
// For processors without AVX2. The frames are as in zstd/encoder/{stream,frame,parameters}.rs
import { int, load32, store32, store64, u64 } from "dough";
import { XxHash64 } from "../hash/xxhash.ts";
import { Effort } from "../lz/habits.ts";
import { Output } from "../lz/output.ts";
import { Blocks } from "./blocks.ts";
import { DICTIONARY, FRAME, MOST_IN_BLOCK, Problem } from "./format.ts";
import { ZstdPacker } from "./packer.ts";

export const enum Directive {
  Continue,
  Flush,
  End,
}

const enum Key {
  Format = 10,
  Level = 100,
  WindowLog = 101,
  TargetBlockSize = 130,
  LongDistance = 160,
  ContentSize = 200,
  Checksum = 201,
  DictionaryId = 202,
}

export const UNKNOWN = -1;
/** Of those that make no difference here: what they can be, apart from 0 */
const RANGES = new Map<int, [int, int]>([
  [102, [6, 30]],
  [103, [6, 30]],
  [104, [1, 30]],
  [105, [3, 7]],
  [106, [0, MOST_IN_BLOCK]],
  [107, [1, 9]],
  [161, [6, 30]],
  [162, [4, 4096]],
  [163, [1, 8]],
  [164, [0, 25]],
  [400, [-(2 ** 31), 2 ** 31]],
  [401, [-(2 ** 31), 2 ** 31]],
  [402, [-(2 ** 31), 2 ** 31]],
]);
const WINDOW_LOGS: Inline<Uint8Array, 23> = new Uint8Array([
  19, 19, 20, 21, 21, 21, 21, 21, 21, 22, 22, 22, 22, 22, 22, 22, 22, 23, 23, 23, 25, 26, 27,
]);
const EFFORTS = [
  Effort.Lowest,
  Effort.Lower,
  Effort.Lower,
  Effort.Hasty,
  Effort.Hasty,
  Effort.Medium,
  Effort.High,
  Effort.High,
  Effort.High,
  Effort.Highest,
];
/** Matches are not looked for further back. */
const MOST_REACH = 23;
const MOST_KEPT = 1 << 20;
let scratch = new Output();

export class PlainEncoder implements Alone {
  /** How much of the input has been used, and where the output ends */
  read: usize = 0;
  written: usize = 0;
  problem: Problem = Problem.None;
  /** How long the input of the next frame is going to be */
  pledged: int = UNKNOWN;
  private windowLog: int = 0;
  private longDistance: int = 0;
  private hasMagic = true;
  private tellsSize = true;
  private hasChecksum = false;
  private tellsDictionary = true;
  private dictionary: Uint8Array = new Uint8Array(0);
  private readonly packer = new ZstdPacker();
  private isInFrame = false;
  private hasHeader = false;
  private hasEnded = false;
  private size: int = UNKNOWN;
  private log: int = 10;
  private taken: int = 0;
  private hash: XxHash64 | null = null;
  private readonly pending = new Output();
  private handedOut: usize = 0;

  constructor(private level: int) {}

  /** Whether it is valid */
  setDictionary(dictionary: Uint8Array): boolean {
    const blocks = new Blocks();
    const isValid = blocks.startFrame(dictionary);
    blocks.forget();
    this.dictionary = dictionary.slice();
    return isValid;
  }

  /** `key` is a `ZSTD_cParameter`. Whether there is one like that, and it can have the value */
  set(key: int, value: i32): boolean {
    const within = (least: int, most: int): boolean => value === 0 || (value >= least && value <= most);
    if (key === Key.Level) this.level = value === 0 ? 3 : value;
    else if (key === Key.ContentSize) this.tellsSize = value !== 0;
    else if (key === Key.Checksum) this.hasChecksum = value !== 0;
    else if (key === Key.DictionaryId) this.tellsDictionary = value !== 0;
    else if (key === Key.TargetBlockSize) return value <= MOST_IN_BLOCK;
    else if (key === Key.Format && within(0, 1)) this.hasMagic = value === 0;
    else if (key === Key.WindowLog && within(10, 31)) this.windowLog = value;
    else if (key === Key.LongDistance && within(0, 2)) this.longDistance = value;
    else {
      const range = RANGES.get(key);
      return range !== undefined && within(range[0], range[1]);
    }
    return true;
  }

  /** It forgets the frame in progress, and gives back its memory. */
  reset(): void {
    this.isInFrame = false;
    this.problem = Problem.None;
    this.pledged = UNKNOWN;
    this.pending.length = this.handedOut = 0;
    this.packer.reset();
  }

  private get dictionaryId(): u32 {
    return this.dictionary.length >= 8 && load32(this.dictionary, 0) === DICTIONARY ? load32(this.dictionary, 4) : 0;
  }

  private startFrame(size: int): void {
    const { packer, level, dictionary } = this;
    const all = size === UNKNOWN ? 2 ** 31 : size + dictionary.length;
    const asked = this.windowLog || (this.longDistance === 1 ? 27 : WINDOW_LOGS[Math.min(Math.max(level, 0), 22)]);
    this.log = Math.max(all > 2 ** 30 ? asked : Math.min(asked, 32 - Math.clz32(Math.max(all, 2) - 1)), 10);
    this.size = size;
    this.taken = 0;
    this.isInFrame = true;
    this.hasHeader = this.hasEnded = false;
    this.hash = this.hasChecksum ? new XxHash64() : null;
    packer.window.size = (1 << Math.min(this.log, MOST_REACH)) >>> 0;
    const isThorough = all > 2048 && level >= (all <= 1 << 14 ? 13 : all <= 1 << 18 ? 14 : 16);
    packer.effort = isThorough ? Effort.Thorough : EFFORTS[Math.min(Math.max(level, 1), 10) - 1];
    packer.depth = level < 18 ? 0 : level < 20 ? 1 : 2;
    packer.codesLiterals = level >= 0;
    packer.repeats = [1, 4, 8, 0];
    if (dictionary.length < 8) return;
    const blocks = new Blocks();
    blocks.startFrame(dictionary);
    blocks.forget();
    packer.repeats = [blocks.repeat(0), blocks.repeat(1), blocks.repeat(2), 0];
    packer.window.add(dictionary.subarray(Math.max(blocks.content, dictionary.length - packer.window.size)));
    packer.start = packer.window.position = packer.window.end;
  }

  private putHeader(out: Output): void {
    const id = this.tellsDictionary ? this.dictionaryId : 0;
    const size = this.tellsSize ? this.size : UNKNOWN;
    const isSingle = size !== UNKNOWN && size <= 2 ** 10 * (1 << (this.log - 10));
    const ofId = id === 0 ? 0 : id < 0x100 ? 1 : id < 0x10000 ? 2 : 3;
    const ofSize = size < 0x100 ? 0 : size < 0x10100 ? 1 : size < 0xffffffff ? 2 : 3;
    out.makeRoom(32);
    const bytes = out.bytes;
    let at = out.length;
    store32(bytes, at, FRAME);
    if (this.hasMagic) at += 4;
    bytes[at++] = ofId | (this.hasChecksum ? 4 : 0) | (isSingle ? 32 : 0) | (ofSize << 6);
    if (!isSingle) bytes[at++] = ((this.log - 10) << 3) & 255;
    store32(bytes, at, id);
    at += (1 << ofId) >> 1;
    store64(bytes, at, u64(Math.max(size - (ofSize === 1 ? 256 : 0), 0)));
    out.length = at + (ofSize > 0 ? 1 << ofSize : isSingle ? 1 : 0);
    this.hasHeader = true;
  }

  /** How much is missing to a block */
  private get room(): int {
    const most = Math.min(this.packer.window.size, MOST_IN_BLOCK);
    return most - this.packer.window.ahead;
  }

  /** Or -1 between frames */
  get roomInBlock(): int {
    return !this.isInFrame ? -1 : this.handedOut < this.pending.length ? 0 : this.room;
  }

  private take(input: Uint8Array): usize {
    const window = this.packer.window;
    const part = input.subarray(0, this.room);
    if (window.room < part.length) this.packer.slide();
    window.add(part);
    this.hash?.add(window.bytes.subarray(window.end - part.length, window.end));
    this.taken += part.length;
    return part.length;
  }

  /** Whether it is as long as it was said to be */
  private putBlock(out: Output, isLast: boolean): boolean {
    if (this.size !== UNKNOWN && (this.taken > this.size || (isLast && this.taken < this.size))) return false;
    if (!this.hasHeader && isLast) this.packer.window.shrink();
    if (!this.hasHeader) this.putHeader(out);
    if (this.packer.window.ahead > 0) this.packer.pack(out, isLast);
    else if (isLast) {
      out.makeRoom(3);
      this.packer.putHeader(out, out.length, 0, 0, true);
      out.length += 3;
    }
    if (!isLast) return true;
    this.hasEnded = true;
    this.packer.reset();
    if (this.hash === null) return true;
    out.makeRoom(4);
    store32(out.bytes, out.length, int(this.hash.digest() & 0xffffffffn));
    out.length += 4;
    return true;
  }

  /** Adds a frame */
  packInto(input: Uint8Array, out: Output): void {
    this.startFrame(input.length);
    for (let read = 0; !this.hasEnded; this.putBlock(out, read === input.length)) read += this.take(input.subarray(read));
    this.isInFrame = false;
  }

  /** The same, which is good until the next time */
  pack(input: Uint8Array): View<Uint8Array> {
    if (scratch.bytes.length > MOST_KEPT) scratch = new Output();
    scratch.length = 0;
    this.packInto(input, scratch);
    return scratch.bytes.subarray(0, scratch.length);
  }

  /** As far as it gets. Whether nothing is left to do. */
  run(input: Uint8Array, out: Uint8Array, directive: Directive): boolean {
    this.read = this.written = 0;
    if (this.problem !== Problem.None) return false;
    if (!this.isInFrame) {
      this.startFrame(directive === Directive.End ? input.length : this.pledged);
      this.pledged = UNKNOWN;
    }
    for (;;) {
      const part = this.pending.bytes.subarray(this.handedOut, Math.min(this.pending.length, this.handedOut + out.length - this.written));
      out.set(part, this.written);
      this.written += part.length;
      this.handedOut += part.length;
      if (this.handedOut < this.pending.length) return false;
      this.pending.length = this.handedOut = 0;
      if (this.hasEnded) break;
      this.read += this.take(input.subarray(this.read));
      const isAll = this.taken === this.size && this.read === input.length;
      if (directive === Directive.Continue ? this.room > 0 || isAll : directive === Directive.Flush && this.packer.window.ahead === 0)
        return true;
      if (this.putBlock(this.pending, directive === Directive.End && this.read === input.length)) continue;
      this.reset();
      this.problem = Problem.SourceSizeWrong;
      this.read = this.written = 0;
      return false;
    }
    this.isInFrame = false;
    return true;
  }
}
