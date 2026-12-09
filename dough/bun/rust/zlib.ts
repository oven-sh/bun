// Compression by what the engine has for it. For what tools/from-rust/exact makes.
import { staleBytes } from "dough";
import { Stop as Halt } from "../brotli/commands.ts";
import { Decoder as BrotliDecoder } from "../brotli/decoder.ts";
import { crc32, sumOfBytes } from "../hash/checksums.ts";
import { keepsOutput } from "../lz/staging.ts";
import { noteBytes } from "./threads.ts";
import { canPackAmongThreads, Container, Deflater, Flush, packWhatLasts, Status, stopPacking, Strategy } from "../zlib/deflater.ts";
import type { Level } from "../zlib/deflater.ts";
import { Inflater, SPARE, Stop } from "../zlib/inflater.ts";
import { haveSpareRoom, Result, Unpacker, Wrapping } from "../zlib/unpack.ts";
import { Decoder, Status as Frame, forgetRoom } from "../zstd/decoder.ts";
import { Directive, Encoder } from "../zstd/encoder.ts";
import { Problem } from "../zstd/format.ts";
import { Buf } from "./buf.ts";
import { isSame, NOTHING } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { isWithin } from "./pointers.ts";
import { leaveBytes, lendRoomsToThreads, spareBytes } from "./spare.ts";
import { pinned } from "./vec.ts";

export { takeRoomsBack } from "./spare.ts";

const HISTORY = 1 << 15;
const WINDOW = HISTORY + (1 << 18) + SPARE;
let windowOfThread: PerThread<Bytes | null> = null;
let isFree: PerThread<boolean> = false;
let isInCrew: PerThread<boolean> = false;
let windowOfCrew: PerThread<Bytes | null> = null;

/** A raw stream whose reader looks at what has been made where it is */
class InPlace {
  readonly it = new Inflater();
  private made: usize = 0;
  /** Where the stream has begun, and where what the reader looks at does */
  private floor: usize = 0;
  private shown: usize = 0;

  constructor(
    readonly all: Bytes,
    private readonly mayShow: boolean = true,
  ) {}

  reset(): void {
    this.it.reset();
    this.floor = this.made;
  }

  run(input: Uint8Array, out: Buf, most: usize): Stop {
    const all = this.all, hasRoom = this.made + Math.min(most, 2 * HISTORY) + SPARE <= all.length, looks = isWithin(out.room, all);
    const isShown = this.mayShow && (out.length === 0 || (looks && hasRoom && this.shown + out.length === this.made));
    if (looks && !isShown) out.become(pinned(Buf.of(out.bytes())));
    if (!hasRoom) {
      const first = Math.max(this.made - HISTORY, this.floor);
      all.copyWithin(0, first, this.made);
      this.made -= first;
      this.floor = 0;
    }
    const { made: from, floor } = this;
    if (out.length === 0) this.shown = from;
    const stop = this.it.run(input, all.subarray(floor), from - floor, Math.min(from + most, all.length - SPARE) - floor);
    this.made = floor + this.it.written;
    if (!isShown) return out.add(all.subarray(from, this.made)), stop;
    out.room = all.subarray(this.shown);
    out.length = this.made - this.shown;
    return stop;
  }
}

export class Inflating {
  inPlace: InPlace | null = null;

  constructor(readonly it: Own<Unpacker>, isRaw: boolean) {
    if (!isRaw || !isInCrew) haveSpareRoom();
    else this.inPlace = new InPlace((windowOfCrew = spareBytes(WINDOW)), false);
  }
}

/** The streams that it begins are over when it leaves. */
export const joinCrew = (): void => void (isInCrew = true);

export function leaveCrew(): void {
  isInCrew = false;
  leaveBytes(windowOfCrew ?? NOTHING);
  windowOfCrew = null;
  stopPacking();
}

/** `out` is empty, and is read only between one call and the next. */
export function inflateInPlace(stream: Inflating, out: Buf): void {
  stream.inPlace = new InPlace((out.room = staleBytes(WINDOW)));
}

/** For one stream that is over when the offer is taken back */
export const offerWindow = (isOffered: boolean): void => void (isFree = isOffered);

export function takeWindow(stream: Inflating, out: Buf): void {
  if (!isFree) return;
  isFree = false;
  stream.inPlace = new InPlace((out.room = windowOfThread ??= staleBytes(WINDOW)));
}

export class Deflating {
  readonly it: Deflater;

  constructor(container: u8, level: u8, strategy: u8, windowBits: u8, memoryLevel: u8) {
    this.it = new Deflater(
      container as Container,
      windowBits as Int<8, 15>,
      memoryLevel as Int<1, 9>,
      level as Level,
      strategy as Strategy,
    );
  }
}

export const newInflating = (wrapping: u8): Inflating => new Inflating(new Unpacker(wrapping as Wrapping, 15), wrapping === Wrapping.Raw);
export const resetInflating = (stream: Inflating): void => (stream.inPlace !== null ? stream.inPlace.reset() : stream.it.free());
export const readByInflating = (stream: Inflating): usize => (stream.inPlace !== null ? stream.inPlace.it.read : stream.it.read);
export const readByDeflating = (stream: Deflating): usize => stream.it.read;
export const sumOf = (bytes: Uint8Array): u32 => sumOfBytes(bytes) >>> 0;

export const crc32Of = (start: u32, bytes: Uint8Array): u32 => crc32(bytes, start);

export function newDeflating(container: u8, level: u8, strategy: u8, windowBits: u8, memoryLevel: u8): Deflating {
  return new Deflating(container, level, strategy, windowBits, memoryLevel);
}

/** How it has ended as `Status` numbers it in the original, or -1 */
export function inflateInto(stream: Inflating, input: Uint8Array, out: Buf, most: usize): int {
  if (stream.inPlace !== null) return [4, 0, 1, -1, -1][stream.inPlace.run(input, out, most)];
  let result = Result.NeedsRoom;
  stream.it.read = 0;
  do {
    if (out.length === out.room.length) out.reserve(Math.min(most, Math.max(4 * input.length, 16384)));
    const room: usize = Math.min(most, out.room.length - out.length);
    stream.it.written = 0;
    result = stream.it.run(input, out.room.subarray(out.length, out.length + room), false);
    out.length += stream.it.written;
    most -= stream.it.written;
  } while (result === Result.NeedsRoom && most > 0);
  if (result === Result.BadData) return -1;
  if (result !== Result.NeedsRoom) stream.it.wait();
  return result === Result.Ended ? 4 : result === Result.NeedsDictionary ? 2 : result === Result.NeedsRoom ? 1 : 0;
}

/** Brotli, or else zstd */
export class Expanding {
  readonly brotli: BrotliDecoder | null;
  zstd = new Decoder();

  constructor(isBrotli: boolean) {
    this.brotli = isBrotli ? new BrotliDecoder(new Uint8Array(0)) : null;
  }

  run(input: Uint8Array, out: Uint8Array): Halt {
    if (this.brotli !== null) return this.brotli.run(input, out);
    const status = this.zstd.run(input, out);
    if (status !== Frame.Pending) return status === Frame.Complete ? Halt.Ended : Halt.Failed;
    return this.zstd.written === out.length ? Halt.NeedsRoom : Halt.NeedsInput;
  }
}

export const newExpanding = (isBrotli: boolean): Expanding => new Expanding(isBrotli);
export const readByExpanding = (stream: Expanding): usize => stream.brotli?.read ?? stream.zstd.read;
export const hasMoreExpanded = (stream: Expanding): boolean => (stream.brotli?.waiting ?? 0) > 0;

/** They have ended a frame, and have a prefix in place. */
let primed: PerThread<Decoder | null> = null;
let primedBefore: PerThread<Decoder | null> = null;

export function forgetDecoders(): void {
  primed = primedBefore = null;
  forgetRoom();
}

export function expandAfter(stream: Expanding, prefix: Bytes): void {
  const last = primed, before = primedBefore, unused = stream.zstd;
  if (last !== null && isSame(last.startsWith, prefix)) {
    stream.zstd = last;
    primed = before;
    primedBefore = null;
  } else if (before !== null && isSame(before.startsWith, prefix)) {
    stream.zstd = before;
    primedBefore = null;
  }
  stream.zstd.lendDictionary(prefix, stream.zstd !== unused);
}

export const problemOfExpanding = (stream: Expanding): u8 => stream.zstd.problem;

export function expandInto(stream: Expanding, input: Uint8Array, out: Buf, most: usize): Halt {
  const { brotli, zstd } = stream;
  const room: usize = Math.min(most, Math.max(4 * input.length, out.length, 65536));
  out.reserve(room);
  zstd.read = zstd.written = 0;
  if (brotli !== null) brotli.read = brotli.written = 0;
  const stop = stream.run(input, out.room.subarray(out.length, out.length + room));
  out.length += brotli?.written ?? zstd.written;
  noteBytes(brotli?.written ?? zstd.written);
  if (stop === Halt.Ended && zstd.startsWith.length > 0) {
    primedBefore = primed;
    primed = zstd;
    stream.zstd = new Decoder();
    stream.zstd.read = zstd.read;
  }
  return stop;
}

export class Shrinking {
  readonly it: Encoder;

  constructor(level: i32) {
    this.it = new Encoder(level);
  }
}

export const newShrinking = (level: i32): Shrinking => new Shrinking(level);
export const pledgeToShrinking = (stream: Shrinking, length: int): void => stream.it.pledge(length);
export const tuneShrinking = (stream: Shrinking, key: u32, value: i32): boolean => stream.it.set(key, value);
export const readByShrinking = (stream: Shrinking): usize => stream.it.read;

/** 0: there is more to do, 1: there is not, 2: it has failed */
export function shrinkInto(stream: Shrinking, input: Uint8Array, out: Buf, most: usize, directive: u8): u8 {
  out.reserve(most);
  const isDone = stream.it.run(input, out.room.subarray(out.length, out.length + most), directive as Directive);
  out.length += stream.it.written;
  return stream.it.problem !== Problem.None ? 2 : isDone ? 1 : 0;
}

export function deflateInto(stream: Deflating, input: Uint8Array, out: Buf, most: usize, flush: u8): Status {
  out.reserve(most);
  const status = stream.it.run(input, out.room.subarray(out.length, out.length + most), flush as Flush);
  out.length += stream.it.written;
  return status;
}

/** Good until the next time */
export function deflateAtOnce(input: Lasting<Uint8Array>, container: u8, level: u8, isWhole: boolean): Lasting<Uint8Array> {
  return packWhatLasts(input, container as Container, level, isWhole);
}

export function addDeflated(to: Buf, made: Bytes): void {
  if (to.room.length > 0 || !keepsOutput(made)) return to.add(made);
  to.room = made;
  to.length = made.length;
}

export function prepareToPackAmongThreads(): boolean {
  crc32(new Uint8Array(0), 0); // It fills its tables.
  lendRoomsToThreads();
  return canPackAmongThreads();
}

export function unzstd(bytes: Uint8Array): Pinned<Buf> | null {
  const decoder = new Decoder();
  const all = decoder.all(bytes, 1 << 30);
  decoder.reset();
  noteBytes(all?.length ?? 0);
  return all === null ? null : Buf.over(all, all.length);
}
