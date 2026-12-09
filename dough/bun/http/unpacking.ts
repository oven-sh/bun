"use dough";
import { Stop } from "../brotli/commands.ts";
import { Decoder as BrotliDecoder } from "../brotli/decoder.ts";
import { Output } from "../lz/output.ts";
import { Queue } from "../net/queue.ts";
import { announcedSize, hasZlibHeader, Result, Unpacker, Wrapping } from "../zlib/unpack.ts";
import { Decoder as ZstdDecoder } from "../zstd/decoder.ts";
import { Problem } from "../zstd/format.ts";
import { Coding } from "./response-head.ts";

const NO_DICTIONARY = new Uint8Array(0);

/** A body that has a content coding */
export abstract class Unpacking {
  hasBegun = false;
  /** After the last piece */
  hasMore = false;
  /** Nothing is going to be added. */
  hasAll = false;
  protected readonly input = new Queue();

  abstract get isDone(): boolean;
  /** What it is called if the body is damaged */
  abstract get trouble(): string;
  /** About `most` bytes, or fewer. Null if it is damaged. */
  abstract next(most: int): Uint8Array | null;

  add(bytes: Uint8Array): void {
    this.hasBegun ||= bytes.length > 0;
    this.input.add(bytes);
  }

  get hasGap(): boolean {
    return this.input.hasGap;
  }
}

class Inflating extends Unpacking {
  private unpacker: Unpacker | null = null;
  private ignoresRest = false;

  constructor(private readonly isGzip: boolean) {
    super();
  }

  get isDone(): boolean {
    return this.unpacker?.isDone ?? false;
  }

  get trouble(): string {
    return "ZlibError";
  }

  next(most: int): Uint8Array | null {
    const input = this.input.waiting();
    this.hasMore = false;
    if (this.unpacker === null && input.length < 2 && !this.hasAll) return new Uint8Array(0);
    const isNew = this.unpacker === null;
    const unpacker = (this.unpacker ??= new Unpacker(
      this.isGzip ? Wrapping.Gzip : input.length >= 2 && hasZlibHeader(input) ? Wrapping.Zlib : Wrapping.Raw,
      15,
    ));
    this.ignoresRest ||= unpacker.isDone && input.length > 0 && !(this.isGzip && input[0] === 31);
    if (this.ignoresRest) return this.input.clear(), new Uint8Array(0);
    if (unpacker.isDone && input.length > 0) unpacker.reset();
    if (isNew && this.hasAll && announcedSize(input) > 0 && announcedSize(input) <= most) {
      const all = unpacker.all(input, most, NO_DICTIONARY);
      if (all instanceof Uint8Array) {
        this.hasMore = unpacker.read < input.length;
        this.input.drop(unpacker.read);
        unpacker.wait();
        return all;
      }
      unpacker.reset();
    }
    unpacker.read = 0;
    const result = unpacker.step(input, most, false);
    if (result === Result.BadData || result === Result.NeedsDictionary) return null;
    const isJunk = result === Result.Ended && unpacker.read === 0;
    this.hasMore = result === Result.NeedsRoom || (result === Result.Ended && !isJunk && unpacker.read < input.length);
    this.input.drop(isJunk ? input.length : unpacker.read);
    const made = unpacker.handOut(2 ** 40).slice();
    if (result === Result.Ended) unpacker.wait();
    return made;
  }
}

class FromBrotli extends Unpacking {
  private decoder: BrotliDecoder | null = new BrotliDecoder(new Uint8Array(0));

  get isDone(): boolean {
    return this.decoder === null;
  }

  get trouble(): string {
    return "BrotliDecompressionError";
  }

  next(most: int): Uint8Array | null {
    const input = this.input.waiting();
    const decoder = this.decoder;
    this.hasMore = false;
    if (decoder === null) return (this.input.drop(input.length), new Uint8Array(0));
    decoder.read = 0;
    const stop = decoder.step(input, most);
    if (stop === Stop.Failed) return null;
    this.hasMore = stop === Stop.NeedsRoom;
    this.input.drop(stop === Stop.Ended ? input.length : decoder.read);
    const made = decoder.handOut(2 ** 40).slice();
    if (stop === Stop.Ended) {
      decoder.reset();
      this.decoder = null;
    }
    return made;
  }
}

class FromZstd extends Unpacking {
  private readonly decoder = new ZstdDecoder();

  get isDone(): boolean {
    return !this.decoder.isInFrame;
  }

  get trouble(): string {
    return "ZstdDecompressionError";
  }

  next(most: int): Uint8Array | null {
    const input = this.input.waiting();
    const decoder = this.decoder;
    const made = new Output();
    decoder.read = 0;
    while ((this.hasMore = decoder.step(input))) {
      made.append(decoder.handOut(2 ** 40));
      if (decoder.finish()) decoder.reset();
      if (made.length >= most) break;
    }
    this.input.drop(decoder.read);
    if (!decoder.isInFrame && decoder.problem === Problem.None) decoder.reset();
    return decoder.problem === Problem.None ? made.bytes.slice(0, made.length) : null;
  }
}

export function unpackingOf(coding: Coding): Unpacking {
  return coding === Coding.Brotli ? new FromBrotli() : coding === Coding.Zstd ? new FromZstd() : new Inflating(coding === Coding.Gzip);
}
