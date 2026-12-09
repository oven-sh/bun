"use dough";
"use on demand";
// From runtime/node/zlib/NativeBrotli.rs
import { hasRoomFor, shortened, simd256, staleBytes, soft } from "dough";
import * as T from "../encoders/all.ts";
import type { D } from "../highway/lanes.ts";
import { Context } from "../lz/context.ts";
import { NOTHING as NO_ROOM, roomFor, Side, staged } from "../lz/staging.ts";
import { Ref } from "../rust/core.ts";
import { Stop } from "./commands.ts";
import { Decoder } from "./decoder.ts";
import { Encoder, Operation } from "./encoder.ts";
import { codeOf, Problem } from "./format.ts";

const NOTHING = new Uint8Array(0);

abstract class BrotliContext extends Context {
  get mostFlush(): int {
    return Operation.EmitMetadata;
  }

  start(): boolean {
    return true;
  }

  canDoAll(length: int): boolean {
    return true;
  }

  announcedLength(input: Uint8Array): int {
    return 0;
  }

  reset(): boolean {
    return this.init(NOTHING);
  }

  protected isTooLarge(dictionary: Uint8Array, what: string): boolean {
    return dictionary.length > 1 << 30 && !this.fail("Failed to " + what + " brotli dictionary", -1, "ERR_ZLIB_DICTIONARY_LOAD_FAILED");
  }
}

abstract class BrotliEncoding extends BrotliContext {
  protected quality: u32 = 11;
  protected hasDictionary = false;

  get isEncoder(): boolean {
    return true;
  }

  get quickLength(): int {
    return this.hasDictionary ? 0 : this.quality < 6 ? 4096 : this.quality < 10 ? 2048 : 128;
  }

  protected begin(dictionary: Uint8Array): boolean {
    this.free();
    this.quality = 11;
    this.hasDictionary = dictionary.length > 0;
    return !this.isTooLarge(dictionary, "prepare");
  }

  protected compressionFailed(): false {
    return this.fail("Compression failed", -1, "ERR_BROTLI_COMPRESSION_FAILED");
  }
}

class Spare {
  constructor(readonly memory: Pinned<T.SpareMemory>) {}
}

const spare = soft<Spare>(1);
const done = new Ref<[usize, usize]>([0, 0]);
const OPERATIONS = [T.Operation.Process, T.Operation.Flush, T.Operation.Finish, T.Operation.EmitMetadata];
const SHORT = 4096;
const MOST_AT_ONCE = 1 << 22;

class BrotliPacking extends BrotliEncoding implements Alone {
  private encoder: Pinned<T.Encoder> | null = null;
  private loan: Spare | null = null;
  private hasBegun = false;
  private hasFinished = false;

  constructor(private readonly cpu: D) {
    super();
  }

  init(dictionary: Uint8Array): boolean {
    "use standstill";
    if (!this.begin(dictionary)) return false;
    this.encoder = T.encoderWithDictionary(this.cpu, dictionary.length === 0 ? NO_ROOM : staged(dictionary));
    return this.encoder !== null || this.fail("Failed to prepare brotli dictionary", -1, "ERR_ZLIB_DICTIONARY_LOAD_FAILED");
  }

  set(key: u32, value: i32): boolean {
    const encoder = this.encoder;
    if (key === 1) this.quality = value >>> 0;
    return encoder !== null && T.encoderSetParameter(this.cpu, encoder, key, value >>> 0);
  }

  get roomAside(): int {
    const encoder = this.encoder;
    if (encoder === null || this.quality < 2) return 0;
    return this.hasBegun ? Math.min(T.encoderRoomInBlock(this.cpu, encoder), 1 << 18) - 1 : this.hasDictionary ? 0 : 16384;
  }

  roomAsideAfter(unseen: int): int {
    const encoder = this.encoder;
    if (encoder === null || unseen === 0 || this.hasBegun) return this.roomAside - unseen;
    const bits = Math.min(T.newParams(this.cpu, encoder.requested).blockBits, 18);
    return encoder.requested.streamOffset === 0 ? (1 << bits) - 1 - unseen : 0;
  }

  get isSpent(): boolean {
    return this.hasFinished && !this.hasDictionary;
  }

  /** Whether there is more. Adds to `read` and `written` */
  private step(encoder: Pinned<T.Encoder>, input: Uint8Array, room: Lasting<Uint8Array>, flush: int): boolean {
    "use standstill";
    if (!this.hasBegun) {
      const loan = spare[0] ?? new Spare(T.spareMemoryDefault(this.cpu));
      spare[0] = null;
      this.loan = loan;
      this.hasBegun = true;
      T.encoderSwapMemory(this.cpu, encoder, loan.memory);
    }
    done.value = [0, 0];
    const rest = input.subarray(this.read), asLong = roomFor(Side.Input, rest.length);
    try {
      const status = T.brotliCompress(this.cpu, rest, !this.isInputOurs, encoder, OPERATIONS[flush], asLong, room, done);
      return status === T.EncodeStatus.NeedsOutput;
    } finally {
      this.read += done.value[0];
      this.written += done.value[1];
    }
  }

  work(input: Uint8Array, out: Uint8Array, flush: int): boolean {
    const encoder = this.encoder;
    this.read = this.written = 0;
    if (encoder === null) return (this.hasFinished && input.length === 0 && flush <= Operation.Finish) || this.compressionFailed();
    let isMore = true;
    try {
      do {
        const from = this.written;
        const room = roomFor(Side.Output, Math.min(out.length - from, MOST_AT_ONCE));
        isMore = this.step(encoder, input, room, flush);
        out.set(room.subarray(0, this.written - from), from);
      } while (isMore && this.written < out.length);
    } catch {
      return this.compressionFailed();
    }
    if (isMore || flush !== Operation.Finish) return true;
    this.free();
    return (this.hasFinished = true);
  }

  all(input: Uint8Array, most: int): Uint8Array | null {
    const encoder = this.encoder;
    if (encoder === null) return null;
    const room = input.length > SHORT ? NO_ROOM : roomFor(Side.Output, 2 * SHORT);
    this.read = this.written = 0;
    let isMore = this.step(encoder, input, room, Operation.Finish);
    let out: Uint8Array = room.slice(0, this.written),
      length: usize = this.written;
    // What it has no room for is taken from where it has been written.
    for (; isMore; isMore = this.step(encoder, input, NO_ROOM, Operation.Finish)) {
      const stream = encoder.stream!;
      const made = stream.writer.buffer.room.subarray(stream.delivered, stream.writer.position >>> 3);
      const after: usize = length + made.length;
      if (after > out.length) {
        const rest: int = Math.trunc(((input.length - this.read) / Math.max(this.read, 1)) * after * 1.0625);
        const size: int = stream.state.kind === T.EncoderStateKind.Finished ? after : after + rest + Math.trunc(length / 8) + 16;
        if (!hasRoomFor(size)) throw new RangeError("Out of memory");
        const larger = staleBytes(size);
        larger.set(out.subarray(0, length));
        out = larger;
      }
      out.set(made, length);
      length = after;
      stream.delivered += made.length;
    }
    return out.length - length > length / 4 ? out.slice(0, length) : shortened(out, length);
  }

  free(): void {
    "use standstill";
    const { encoder, loan } = this;
    if (encoder !== null && loan !== null) {
      T.encoderSwapMemory(this.cpu, encoder, loan.memory);
      spare[0] = loan;
    }
    this.encoder = this.loan = null;
    this.hasBegun = this.hasFinished = false;
  }
}

/** For processors without AVX2 */
class PlainBrotliPacking extends BrotliEncoding {
  private encoder: Encoder | null = null;

  init(dictionary: Uint8Array): boolean {
    if (!this.begin(dictionary)) return false;
    this.encoder = new Encoder(dictionary.slice());
    return true;
  }

  set(key: u32, value: i32): boolean {
    if (key === 1) this.quality = value >>> 0;
    return this.encoder?.set(key, value >>> 0) ?? false;
  }

  work(input: Uint8Array, out: Uint8Array, flush: int): boolean {
    const isAllowed = this.encoder?.run(input, out, flush as Operation) ?? false;
    this.read = this.encoder?.read ?? 0;
    this.written = this.encoder?.written ?? 0;
    return isAllowed || this.compressionFailed();
  }

  all(input: Uint8Array, most: int): Uint8Array | null {
    this.read = input.length;
    return this.encoder?.pack(input).slice() ?? null;
  }

  free(): void {
    this.encoder?.free();
    this.encoder = null;
  }
}

export function newBrotliPacking(): Context {
  const cpu = simd256();
  return cpu === null ? new PlainBrotliPacking() : new BrotliPacking(cpu);
}

export class BrotliUnpacking extends BrotliContext {
  private decoder: Decoder | null = null;
  /** It stays. */
  private problem: Problem = Problem.None;

  get isEncoder(): boolean {
    return false;
  }

  get quickLength(): int {
    return 6144;
  }

  onlyCopies(length: int, room: int, flush: int): boolean {
    return room > 0 && room <= (this.decoder?.waiting ?? 0);
  }

  runsOver(input: Uint8Array, room: int): boolean {
    return this.decoder?.hasBegun === true || (input.length > 0 && this.all(input, room) === null);
  }

  init(dictionary: Uint8Array): boolean {
    this.free();
    if (this.isTooLarge(dictionary, "attach")) return false;
    this.decoder = new Decoder(dictionary.slice());
    return true;
  }

  set(key: u32, value: i32): boolean {
    const decoder = this.decoder;
    if (decoder === null || decoder.hasBegun || key > 1) return false;
    if (key === 1) decoder.allowsLargeWindow = value !== 0;
    else decoder.hasWholeWindow = value !== 0;
    return true;
  }

  work(input: Uint8Array, out: Uint8Array, flush: int): boolean {
    const decoder = this.decoder;
    this.read = this.written = 0;
    if (decoder === null) return true;
    decoder.read = decoder.written = 0;
    const stop = decoder.run(input, out);
    this.read = decoder.read;
    this.written = decoder.written;
    if (stop === Stop.Failed) this.problem = decoder.problem;
    if (this.problem !== Problem.None) return this.fail("Decompression failed", 0 - this.problem, codeOf(this.problem));
    return stop !== Stop.NeedsInput || flush !== Operation.Finish || this.endsEarly();
  }

  all(input: Uint8Array, most: int): Uint8Array | null {
    const all = this.decoder?.all(input, most) ?? null;
    this.read = this.decoder?.read ?? 0;
    this.decoder?.reset();
    return all;
  }

  free(): void {
    this.decoder?.reset();
    this.decoder = null;
  }
}
