"use dough";
"use on demand";
// RFC 1950, 1951 and 1952
import { isWithThreads, simd256 } from "dough";
import * as T from "../encoders/all.ts";
import { SCRATCH_SPARE } from "../encoders/deflate-encoder-scratch.ts";
import { DeflatePhaseKind } from "../encoders/records.ts";
import { deflateBriefly, stopParsing } from "../highway/deflate/parse.ts";
import type { D } from "../highway/lanes.ts";
import type { Output } from "../lz/output.ts";
import { gathered, giveUpRoomForOutput, roomFor, roomForOutput, Side, staged } from "../lz/staging.ts";
import { Ref } from "../rust/core.ts";
import { giveBackU8, leaveBytes } from "../rust/spare.ts";
import { Container, Flush, PlainDeflater, Status, Strategy } from "./plain-deflater.ts";
import type { Level } from "./plain-deflater.ts";

export { Container, Flush, Status, Strategy };
export type { Level };

type Bytes = Lasting<Uint8Array>;
const FLUSHES = [T.Flush.None, T.Flush.Partial, T.Flush.Sync, T.Flush.Full, T.Flush.Finish, T.Flush.Block];
const CONTAINERS = [T.DeflateContainer.Raw, T.DeflateContainer.Zlib, T.DeflateContainer.Gzip];
/** Where the input is cut makes no difference if it is compressed. */
const PIECE = 32768;
/** More than the window and a block hold */
const HELD = 3 << 16;
const MOST_IN_ADVANCE = 1 << 22;
const done = new Ref<[usize, usize]>([0, 0]);

function statusOf(thrown: unknown): Status {
  if (!(thrown instanceof T.ThrownZlibErrorError) || thrown.error.kind === T.ZlibErrorErrorKind.Alloc)
    throw new RangeError("Out of memory");
  return thrown.error.kind === T.ZlibErrorErrorKind.InputAfterFinish ? Status.InputAfterFinish : Status.InvalidState;
}

class Translated implements Alone {
  read: usize = 0;
  written: usize = 0;
  readonly it: Pinned<T.Deflater>;

  constructor(
    readonly cpu: D,
    readonly container: T.DeflateContainer,
    windowBits: Int<8, 15>,
    memoryLevel: Int<1, 9>,
    public level: Level,
    strategy: Strategy,
  ) {
    this.it = T.newDeflater(cpu, container, level, strategy, windowBits, memoryLevel);
  }

  /** After its end */
  private rest(): void {
    const { cpu, it } = this;
    T.deflaterReset(cpu, it);
    T.freeDeflater(cpu, it);
    it.phase = { kind: DeflatePhaseKind.Done };
    it.hasStarted = true;
  }

  /** Goes on from `read` */
  run(input: Uint8Array, out: Bytes, flush: Flush): Status {
    "use standstill";
    const { cpu, it } = this;
    this.written = 0;
    deflateBriefly(flush === Flush.Finish);
    try {
      for (;;) {
        const left = input.length - this.read;
        const size = Math.min(left, this.level === 0 ? out.length + HELD : PIECE);
        const isLast = size === left || this.level === 0 || T.isFinishing(cpu, it);
        const piece = input.subarray(this.read, this.read + size);
        const lasting = this.level === 0 ? staged(piece) : roomFor(Side.Input, size);
        const status = T.entryDeflate(cpu, piece, it, lasting, out.subarray(this.written), isLast ? FLUSHES[flush] : T.Flush.None, done);
        this.read += done.value[0];
        this.written += done.value[1];
        if (status === T.DeflateStatus.NeedsOutput) return Status.NeedsRoom;
        if (isLast && status === T.DeflateStatus.StreamEnd) this.rest();
        if (isLast) return status === T.DeflateStatus.StreamEnd ? Status.Ended : Status.NeedsInput;
      }
    } catch (thrown) {
      this.written += done.value[1];
      return statusOf(thrown);
    }
  }

  mostFor(length: usize): usize {
    return T.expectedMaxLen(this.cpu, length, this.container) + 6;
  }
}

export class Deflater implements Alone {
  /** How much of the input has been used, and where the output ends */
  read: usize = 0;
  written: usize = 0;
  private readonly exact: Translated | null;
  private readonly plain: PlainDeflater | null;

  constructor(container: Container, windowBits: Int<8, 15>, memoryLevel: Int<1, 9>, level: Level, strategy: Strategy) {
    const cpu = simd256(),
      bits = Math.max(windowBits, 9);
    this.exact = cpu === null ? null : new Translated(cpu, CONTAINERS[container], bits, memoryLevel, level, strategy);
    this.plain = cpu === null ? new PlainDeflater(container, windowBits, memoryLevel, level, strategy) : null;
  }

  get givesBackAtEnd(): boolean {
    return this.exact !== null;
  }

  /** For another stream, with the last parameters */
  reset(): void {
    "use standstill";
    const exact = this.exact;
    this.plain?.reset();
    if (exact !== null) T.deflaterReset(exact.cpu, exact.it);
  }

  /** The same, and it gives back its memory. */
  free(): void {
    "use standstill";
    const exact = this.exact;
    this.reset();
    if (exact !== null) T.freeDeflater(exact.cpu, exact.it);
  }

  /** Before anything else. Whether it may have one. */
  setDictionary(dictionary: Uint8Array): boolean {
    "use standstill";
    const exact = this.exact;
    if (exact === null) return this.plain!.setDictionary(dictionary);
    try {
      T.deflaterSetDictionary(exact.cpu, exact.it, staged(dictionary));
      return true;
    } catch (thrown) {
      return statusOf(thrown) === Status.NeedsInput;
    }
  }

  changesMethod(level: Level, strategy: Strategy): boolean {
    const exact = this.exact;
    return exact === null || T.changesMethod(exact.cpu, exact.it, level, strategy);
  }

  /** Nothing changes if a block would have to be flushed first. */
  setParameters(level: Level, strategy: Strategy): Status {
    "use standstill";
    const exact = this.exact;
    if (exact === null) return this.plain!.setParameters(level, strategy);
    try {
      if (!T.setParams(exact.cpu, exact.it, level, strategy)) return Status.NeedsRoom;
      exact.level = level;
      return Status.NeedsInput;
    } catch (thrown) {
      return statusOf(thrown);
    }
  }

  /** What all of the input makes, and the flush, which is not `None`. Good until the next time */
  pack(input: Uint8Array, flush: Flush): View<Uint8Array> {
    const exact = this.exact;
    return exact === null ? this.plain!.pack(input, flush) : this.packExactly(exact, input, flush);
  }

  private packExactly(exact: Translated, input: Uint8Array, flush: Flush): Bytes {
    const most = exact.mostFor(input.length);
    exact.read = 0;
    const all = gathered(exact.level === 0 ? most : Math.min(most, MOST_IN_ADVANCE), room => {
      const status = exact.run(input, room, flush);
      return [exact.written, status === Status.NeedsRoom];
    });
    if (flush === Flush.Finish) this.free();
    return all;
  }

  packInto(input: Uint8Array, out: Output, flush: Flush): void {
    const exact = this.exact;
    if (exact === null) this.plain!.packInto(input, out, flush);
    else out.append(this.packExactly(exact, input, flush));
  }

  run(input: Uint8Array, out: Uint8Array, flush: Flush): Status {
    const { exact, plain } = this;
    if (exact === null) {
      const status = plain!.run(input, out, flush);
      this.read = plain!.read;
      this.written = plain!.written;
      return status;
    }
    // What is held back is less than `HELD`, and more room than can be filled makes no difference.
    const room = roomFor(Side.Output, Math.min(out.length, exact.mostFor(input.length + HELD) + HELD));
    exact.read = 0;
    const status = exact.run(input, room, flush);
    out.set(room.subarray(0, exact.written));
    this.read = exact.read;
    this.written = exact.written;
    return status;
  }
}

/** What comes nearest to those of libdeflate */
const LEVELS: Inline<Uint8Array, 13> = new Uint8Array([0, 2, 3, 3, 4, 5, 6, 7, 9, 9, 9, 9, 9]);
let compressor: PerThread<Pinned<T.OneShotCompressor> | null> = null;

/** With the levels of libdeflate. More blocks can follow what is not whole. Good until the next time */
export function packAtOnce(input: Uint8Array, container: Container, level: Int<0, 12>, isWhole: boolean): View<Uint8Array> {
  "use standstill";
  const cpu = simd256();
  if (cpu === null) {
    const packed = new PlainDeflater(container, 15, 8, LEVELS[level], Strategy.Default).pack(input, isWhole ? Flush.Finish : Flush.Sync);
    if (container === Container.Gzip) packed.set([level < 2 ? 4 : level < 8 ? 0 : 2, 255], 8);
    return packed;
  }
  return packExactly(cpu, input, container, level, isWhole);
}

/** For a thread that ends */
export function stopPacking(): void {
  const cpu = simd256(), it = compressor;
  if (cpu === null || it === null) return;
  T.freeCompressor(cpu, it);
  const scratch = SCRATCH_SPARE(cpu).value;
  SCRATCH_SPARE(cpu).value = null;
  if (scratch) giveBackU8(scratch.parsing), T.giveBack(cpu, scratch.forOneBatch[0], scratch.forOneBatch[1], scratch.forOneBatch[2]);
  leaveBytes(giveUpRoomForOutput());
  stopParsing();
}

export const canPackAmongThreads = (): boolean => simd256() !== null;

/** The same */
export function packWhatLasts(input: Bytes, container: Container, level: Int<0, 12>, isWhole: boolean): Bytes {
  "use standstill";
  "use among threads";
  const cpu = simd256();
  return cpu === null ? packAtOnce(input, container, level, isWhole).slice() : packExactly(cpu, input, container, level, isWhole);
}

function packExactly(cpu: D, input: Uint8Array, container: Container, level: Int<0, 12>, isWhole: boolean): Bytes {
  const it = (compressor ??= T.entryNewCompressor(cpu)),
    room = roomForOutput(T.compressBound(cpu, input.length, CONTAINERS[container]) + 5);
  deflateBriefly(true);
  try {
    return room.subarray(0, T.compressAtOnce(cpu, it, input, CONTAINERS[container], level, isWhole, room));
  } catch {
    throw new RangeError("Out of memory");
  } finally {
    if (!isWithThreads()) T.freeCompressor(cpu, it);
  }
}
