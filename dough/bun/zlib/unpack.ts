"use dough";
// RFC 1950 and 1952 around RFC 1951
import { hasRoomFor, load32, staleBytes } from "dough";
import { adler32, crc32 } from "../hash/checksums.ts";
import { Inflater, NEVER, SPARE, Stop, TOO_FAR } from "./inflater.ts";

export const enum Wrapping {
  Raw,
  Zlib,
  Gzip,
  Either,
}

export const enum Result {
  NeedsInput,
  NeedsRoom,
  Ended,
  NeedsDictionary,
  BlockEnded,
  BadData,
}

/** What follows a stream and is taken for another */
export const enum Members {
  None,
  Gzip,
  AllButPadding,
}

const enum At {
  Header,
  Flags,
  Time,
  System,
  ExtraLength,
  Extra,
  Name,
  Comment,
  HeaderSum,
  DictionaryId,
  Dictionary,
  Boundary,
  Body,
  Sum,
  Size,
  End,
  Failed,
}

const GOES_ON = -1;
const WINDOW = 32768;
const AHEAD = 4 * WINDOW;
const LARGE = WINDOW + AHEAD + SPARE;
const spare: PerThread<Uint8Array[]> = [];

/** For one stream after the other, each of which is freed */
export function haveSpareRoom(): void {
  if (spare.length === 0) spare.push(new Uint8Array(LARGE));
}

function turned(n: u32): u32 {
  return ((n << 24) | ((n & 0xff00) << 8) | ((n >>> 8) & 0xff00) | (n >>> 24)) >>> 0;
}

export function hasZlibHeader(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && (bytes[0] & 0x8f) === 8 && (bytes[0] * 256 + bytes[1]) % 31 === 0;
}

/** What the end of a gzip file says, if that can be, or else 0 */
export function announcedSize(input: Uint8Array): u32 {
  const size = input.length >= 18 && input[0] === 31 && input[1] === 139 ? load32(input, input.length - 4) : 0;
  return size <= 1032 * input.length ? size : 0;
}

export class Unpacker {
  /** How much of the input has been used, and where the output ends */
  read: usize = 0;
  written: usize = 0;
  problem = "";
  checksAdler32 = true;
  /** To that of the header, however much room there is */
  keepsToWindow = false;
  members: Members = Members.None;
  /** `run` reads no more than zlib does. */
  isExact = false;
  private at: At = At.Header;
  private isGzip = false;
  private flags: u8 = 0;
  /** The bytes of a number, as far as they are there */
  private value: u32 = 0;
  private have: Int<0, 4> = 0;
  private left: u32 = 0;
  private sum: u32 = 0;
  private size: u32 = 0;
  private window: u32;
  private readonly inflater = new Inflater();
  /** What may be referred to, and behind it what has not been handed out */
  private bytes: Uint8Array = new Uint8Array(0);
  private handedOut: usize = 0;
  private made: usize = 0;
  /** What is before it is out of the window. */
  private floor: usize = 0;
  private isTight = false;
  /** `bytes` is what `all` returns. */
  private isStraight = false;
  /** How much `all` has taken out */
  private delivered: usize = 0;

  /** The header tells if `windowBits` is 0. */
  constructor(
    private readonly wrapping: Wrapping,
    private readonly windowBits: Int<0, 15>,
  ) {
    this.window = windowBits === 0 ? WINDOW : 1 << windowBits;
  }

  get isDone(): boolean {
    return this.at === At.End;
  }

  /** Where a flush leaves a stream, but for the lengths of the empty block */
  get isBetweenBlocks(): boolean {
    return this.at === At.Body && this.inflater.isBetweenBlocks;
  }

  /** For another stream */
  reset(): void {
    this.at = At.Header;
    this.have = this.value = this.handedOut = this.made = this.floor = 0;
    if (this.windowBits === 0) this.window = WINDOW;
    this.inflater.farthest = WINDOW;
    this.inflater.reset();
  }

  private replace(bytes: Own<Uint8Array>): void {
    const old = this.bytes;
    this.bytes = bytes;
    if (old.length === LARGE && spare.length < 2) spare.push(old);
  }

  /** It keeps no more than it needs, for it will be a while until it goes on. */
  wait(): void {
    this.floor = Math.min(Math.max(this.made - this.window, this.floor), this.handedOut);
    if (this.bytes.length < LARGE) return;
    const isOver = this.at >= At.Sum || this.at < At.Body;
    const from = isOver ? this.handedOut : this.floor;
    this.replace(this.bytes.slice(from, this.made));
    this.made -= from;
    this.handedOut -= from;
    this.floor = 0;
  }

  /** After its end, to which nothing is going to refer */
  letGo(): void {
    this.replace(this.bytes.slice(this.handedOut, this.made));
    this.made -= this.handedOut;
    this.handedOut = this.floor = 0;
  }

  copy(): Unpacker {
    const it = new Unpacker(this.wrapping, this.windowBits);
    it.problem = this.problem;
    it.checksAdler32 = this.checksAdler32;
    it.keepsToWindow = this.keepsToWindow;
    it.members = this.members;
    it.isExact = this.isExact;
    it.at = this.at;
    it.isGzip = this.isGzip;
    it.flags = this.flags;
    it.value = this.value;
    it.have = this.have;
    it.left = this.left;
    it.sum = this.sum;
    it.size = this.size;
    it.window = this.window;
    it.inflater.follow(this.inflater);
    it.bytes = this.bytes.slice();
    it.handedOut = this.handedOut;
    it.made = this.made;
    it.floor = this.floor;
    it.isTight = this.isTight;
    return it;
  }

  free(): void {
    this.reset();
    this.wait();
  }

  /** A raw stream that has ended is followed by one that may refer to it. */
  goOn(): void {
    this.at = At.Body;
    this.inflater.reset();
  }

  /** In front of a raw stream, or when it has been asked for. Whether it is the right one. */
  setDictionary(dictionary: Uint8Array): boolean {
    if (this.at === At.Dictionary ? this.left !== adler32(dictionary, 1) : this.at !== At.Header || this.wrapping !== Wrapping.Raw)
      return false;
    if (this.at === At.Dictionary) this.at = At.Boundary;
    this.replace(dictionary.slice(Math.max(dictionary.length - this.window, 0)));
    this.made = this.handedOut = this.bytes.length;
    this.floor = 0;
    return true;
  }

  private fail(problem: string): Result {
    this.problem = problem;
    this.at = At.Failed;
    return Result.BadData;
  }

  private skip(input: Uint8Array, count: int): void {
    if (this.at < At.HeaderSum && (this.flags & 2) !== 0) this.sum = crc32(input.subarray(this.read, this.read + count), this.sum);
    this.read += count;
  }

  /** The number that so many bytes make, or -1 if they are not all there */
  private take(input: Uint8Array, count: Int<2, 4>): int {
    for (; this.have < count && this.read < input.length; this.skip(input, 1))
      this.value = (this.value | (input[this.read] << (8 * this.have++))) >>> 0;
    if (this.have < count) return -1;
    const value = this.value;
    this.have = this.value = 0;
    return value;
  }

  private startBody(): At {
    this.sum = this.isGzip ? 0 : 1;
    this.size = 0;
    return At.Boundary;
  }

  private zlibHeader(first: u8, second: u8): int {
    if (this.wrapping === Wrapping.Gzip || (first * 256 + second) % 31 !== 0) return this.fail("incorrect header check");
    if ((first & 15) !== 8) return this.fail("unknown compression method");
    if (256 << (first >> 4) > this.window) return this.fail("invalid window size");
    if (this.keepsToWindow) this.inflater.farthest = 256 << ((first >> 4) & 7);
    else if (this.windowBits === 0) this.window = 256 << (first >> 4);
    this.at = (second & 32) !== 0 ? At.DictionaryId : At.Boundary;
    this.startBody();
    return GOES_ON;
  }

  private number(n: u32): int {
    switch (this.at) {
      case At.Header:
        this.isGzip = n === 0x8b1f && this.wrapping !== Wrapping.Zlib;
        if (!this.isGzip) return this.zlibHeader(n & 255, (n >> 8) & 255);
        break;
      case At.Flags:
        if ((n & 255) !== 8) return this.fail("unknown compression method");
        if (n >= 0x2000) return this.fail("unknown header flags set");
        this.flags = n >> 8;
        this.sum = crc32(new Uint8Array([31, 139, 8, this.flags]), 0);
        break;
      case At.ExtraLength:
        this.left = n;
        break;
      case At.HeaderSum:
        if (n !== (this.sum & 0xffff)) return this.fail("header crc mismatch");
        this.at = this.startBody();
        return GOES_ON;
      case At.DictionaryId:
        this.left = turned(n);
        break;
      case At.Sum:
        if (this.isGzip ? n !== this.sum : this.checksAdler32 && turned(n) !== this.sum) return this.fail("incorrect data check");
        if (!this.isGzip) this.at = At.Size;
        break;
      case At.Size:
        if (n !== this.size) return this.fail("incorrect length check");
    }
    this.at++;
    return GOES_ON;
  }

  /** What is not compressed */
  private around(input: Uint8Array): int {
    const { at, read } = this;
    if (at === At.Header) this.flags = 0;
    if (at === At.Header && this.wrapping === Wrapping.Raw) this.at = At.Body;
    else if (
      at === At.Header &&
      this.have === 0 &&
      this.wrapping !== Wrapping.Zlib &&
      read + 10 <= input.length &&
      load32(input, read) === 0x00088b1f
    ) {
      this.isGzip = true;
      this.read += 10;
      this.at = this.startBody();
    } else if (at === At.ExtraLength && (this.flags & 4) === 0) this.at = At.Name;
    else if (at === At.HeaderSum && (this.flags & 2) === 0) this.at = this.startBody();
    else if (at === At.Sum && this.wrapping === Wrapping.Raw) this.at = At.End;
    else if (at === At.Extra) {
      const count = Math.min(this.left, input.length - read);
      this.skip(input, count);
      if ((this.left -= count) > 0) return Result.NeedsInput;
      this.at = At.Name;
    } else if (at === At.Name || at === At.Comment) {
      if ((this.flags & (at === At.Name ? 8 : 16)) !== 0) {
        const end = input.indexOf(0, read);
        this.skip(input, (end < 0 ? input.length : end + 1) - read);
        if (end < 0) return Result.NeedsInput;
      }
      this.at++;
    } else {
      const n = this.take(input, at === At.Time || at >= At.DictionaryId ? 4 : 2);
      return n < 0 ? Result.NeedsInput : this.number(n);
    }
    return GOES_ON;
  }

  /** So that it can go on for a while */
  private makeRoom(likely: int): void {
    const first = Math.max(this.made - WINDOW, this.floor);
    const wanted = this.bytes.length === LARGE ? Math.min(likely, 2 * WINDOW) + SPARE : likely;
    if (first > 0 && this.made === this.handedOut && this.made + wanted > this.bytes.length) {
      this.bytes.copyWithin(0, first, this.made);
      this.made = this.handedOut = this.made - first;
      this.floor = 0;
    }
    if (this.made + likely <= this.bytes.length || this.bytes.length === LARGE) return;
    const isLarge = spare.length > 0 || this.made + likely > 2 * WINDOW;
    const larger =
      spare.pop() ?? staleBytes(isLarge ? LARGE : Math.min(Math.max(2 * this.bytes.length, this.made + likely), 2 * WINDOW));
    larger.set(this.bytes.subarray(0, this.made));
    this.replace(larger);
  }

  private body(input: Uint8Array, most: int, stopsAtBlock: boolean): int {
    const inflater = this.inflater;
    if (!this.isStraight) this.makeRoom(Math.min(8 * (input.length - this.read) + 512, this.window < WINDOW ? most + 1 : AHEAD));
    const { made: from, floor } = this;
    const isLarge = this.isStraight || this.bytes.length === LARGE;
    const enough = Math.min(isLarge || this.isTight ? from + most + 1 : NEVER, isLarge ? this.bytes.length - SPARE : this.bytes.length);
    inflater.stopsAtBlock = stopsAtBlock;
    inflater.notesDistance = this.window < WINDOW;
    inflater.full = this.isTight ? from - floor + most : NEVER;
    inflater.shiftGoal(this.delivered + floor - this.handedOut);
    const stop = inflater.run(input.subarray(this.read), this.bytes.subarray(floor), from - floor, enough - floor);
    this.read += inflater.read;
    this.made = floor + inflater.written;
    const part = this.bytes.subarray(from, this.made);
    if (this.isGzip) this.sum = crc32(part, this.sum);
    else if (this.wrapping !== Wrapping.Raw && this.checksAdler32) this.sum = adler32(part, this.sum);
    this.size = (this.size + part.length) >>> 0;
    if (stop === Stop.BadData) return this.fail(inflater.problem);
    if (stop === Stop.Done) this.at = At.Sum;
    if (stop === Stop.Done && !stopsAtBlock) return GOES_ON;
    return stop === Stop.NeedsInput ? Result.NeedsInput : stop === Stop.NeedsRoom ? Result.NeedsRoom : Result.BlockEnded;
  }

  /** It makes about `most` bytes, or fewer. */
  step(input: Uint8Array, most: int, stopsAtBlock: boolean): Result {
    let result = GOES_ON;
    while (result === GOES_ON) {
      if (this.at === At.Failed) return Result.BadData;
      if (this.at === At.End) return Result.Ended;
      if (this.at === At.Dictionary) return Result.NeedsDictionary;
      if (this.at === At.Body) result = this.body(input, most, stopsAtBlock);
      else if (this.at !== At.Boundary) result = this.around(input);
      else {
        this.at = At.Body;
        if (stopsAtBlock) return Result.BlockEnded;
      }
    }
    return result as Result;
  }

  /** At most so much of what has been made */
  handOut(most: int): View<Uint8Array> {
    const from = this.handedOut;
    this.handedOut = Math.min(this.made, from + most);
    return this.bytes.subarray(from, this.handedOut);
  }

  /** Whether all has fitted */
  private fill(out: Uint8Array): boolean {
    const part = this.handOut(out.length - this.written);
    out.set(part, this.written);
    this.written += part.length;
    return this.handedOut === this.made;
  }

  /** As far as it gets, from `read` and `written` on */
  run(input: Uint8Array, out: Uint8Array, stopsAtBlock: boolean): Result {
    const isTight = this.isExact;
    if (isTight && this.window < WINDOW) {
      this.floor = Math.max(this.floor, this.handedOut - this.window);
      const isCutOff = this.made > this.handedOut && this.inflater.distance > this.handedOut - this.floor;
      if (isCutOff && this.written < out.length) return this.fail(TOO_FAR);
    }
    while (this.fill(out)) {
      const room = out.length - this.written;
      this.isTight = isTight;
      const result = this.step(input, isTight ? room : Math.max(room, 2 * WINDOW), stopsAtBlock);
      this.isTight = false;
      if (!this.fill(out) || (this.written === out.length && result === Result.BadData && this.problem === TOO_FAR)) break;
      if (result !== Result.NeedsRoom || room === 0 || (!isTight && this.written === out.length)) return result;
    }
    return Result.NeedsRoom;
  }

  /** All that the input stands for, if nothing is wrong with it and it is no more than `most`. `read` says where it ends. */
  all(input: Uint8Array, most: int, dictionary: Uint8Array): Uint8Array | Result {
    this.read = 0;
    haveSpareRoom();
    const announced = announcedSize(input);
    let into = staleBytes(announced <= most && hasRoomFor(announced) ? announced : 0);
    for (let length: usize = 0, start: usize = 0; ; ) {
      if (into.length - length >= 3 * SPARE && length - start >= Math.min(this.made - this.floor, WINDOW)) {
        into = this.straight(input, into, start, length);
        length = this.delivered;
      }
      this.inflater.aim(into);
      this.delivered = length;
      let result = this.step(input, AHEAD, false);
      if (result === Result.NeedsDictionary && length === 0 && this.setDictionary(dictionary)) result = this.step(input, AHEAD, false);
      into = this.inflater.takeGoal();
      const after: usize = length + this.made - this.handedOut, isAll = result === Result.Ended && !this.hasMember(input);
      if (after > most) return Result.NeedsRoom;
      if (result !== Result.Ended && result !== Result.NeedsRoom) return result;
      if (after > into.length) {
        const size: int = isAll ? after : Math.min(Math.max(after + after, 4 * input.length), most);
        if (!hasRoomFor(size)) throw new RangeError("Out of memory");
        const larger = staleBytes(size);
        larger.set(into.subarray(0, length));
        into = larger;
      }
      into.set(this.handOut(most), length);
      length = after;
      if (isAll) return length === into.length ? into : into.slice(0, length);
      if (result === Result.NeedsRoom) continue;
      this.reset();
      start = length;
    }
  }

  /** While there is room to spare in `into`, where this member starts at `start`, nothing is copied. It gets as far as `delivered`. */
  private straight(input: Uint8Array, into: Own<Uint8Array>, start: usize, length: usize): Uint8Array {
    this.replace(into);
    this.isStraight = true;
    this.floor = start;
    this.made = this.handedOut = length;
    while (this.step(input, AHEAD, false) === Result.NeedsRoom && this.made < this.bytes.length - SPARE);
    this.isStraight = false;
    const room = spare.pop() ?? staleBytes(LARGE), kept = Math.min(this.made - start, WINDOW);
    room.set(this.bytes.subarray(this.made - kept, this.made));
    const filled = this.bytes;
    this.bytes = room;
    this.delivered = this.made;
    this.made = this.handedOut = kept;
    this.floor = 0;
    return filled;
  }

  /** Whether another file follows the one that has ended */
  hasMember(input: Uint8Array): boolean {
    const { read, members } = this;
    if (members === Members.Gzip) return read + 1 < input.length && input[read] === 31 && input[read + 1] === 139;
    return members === Members.AllButPadding && read < input.length && input[read] !== 0;
  }
}
