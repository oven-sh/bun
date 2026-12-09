"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../rust/core.ts";
import { saturatingAddU64 } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { Shrinking } from "../../rust/zlib.ts";
import { u64, wrapU64 } from "dough";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { ErrorKind, ThrownDeflateErrorError, equalsError } from "../deflate/error.ts";
import { crc32 } from "../model/highway/checksums.ts";
import { Output as ZstdDecoderOutputOutput } from "../model/zstd-decoder/output.ts";
import { encoderSetParameter, encoderSetPledgedLen, encoderStep, newEncoder } from "../model/zstd-encoder/stream.ts";
import { type Problem, ProblemKind, ThrownErrorProblem, problemFrom } from "./error.ts";
import { METHOD_DEFLATE, METHOD_ZSTD, STORE } from "./format.ts";
import { Container } from "../zlib/deflate/index.ts";
import { LEVEL_STORE, type Level, compressorCompress, compressorCompressPart, storedBound } from "../zlib/one-shot/index.ts";
import { type Output as ZlibOneShotOutputOutput, OutputKind } from "../zlib/one-shot/output.ts";
import { ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "../zstd/decoder/error.ts";
import { Status } from "../zstd/decoder/stream.ts";
import { EndDirective } from "../zstd/encoder/stream.ts";
import { compressAppend } from "../zstd/index.ts";

export const enum CompressionKind {
  Store,
  Deflate,
  Zstd,
}
export type Compression =
  | { readonly kind: CompressionKind.Store }
  | { readonly kind: CompressionKind.Deflate; readonly value: Level }
  | { readonly kind: CompressionKind.Zstd; readonly value: i32 };

function compressionMethod(self: Compression): u16 {
  "use inline";
  switch (self.kind) {
    case CompressionKind.Store:
      return STORE;
    case CompressionKind.Deflate:
      return METHOD_DEFLATE;
    case CompressionKind.Zstd:
      return METHOD_ZSTD;
  }
}

/** Longer contents are deflated in parts that do not refer to each other, which usually costs less than half a percent. */
export const PART_LEN: usize = 1 << 20;

/** What neither the contents nor the compressed bytes exceed. */
export function sizeLimit(size: u64): u64 {
  "use inline";
  return saturatingAddU64(saturatingAddU64(size, size / 128n), 0x400n);
}

/** Of the contents of an entry, or of a part of them. */
export class Sum implements Value {
  constructor(
    readonly crc32: u32,
    readonly size: u64,
  ) {}

  static default(): Sum {
    return new Sum(0, 0n);
  }

  static of(bytes: Bytes): Sum {
    "use inline";
    return new Sum(crc32(0, bytes), u64(bytes.length));
  }

  /** With `next` behind it. */
  and(next: Sum): Sum {
    "use noinline";
    // A byte moves all that is in front of it up by x⁸.
    let crc32: u32 = this.crc32;
    let power: u32 = 0x800000;
    let bytes: u64 = next.size;
    while (bytes !== 0n && crc32 !== 0) {
      if ((bytes & 1n) !== 0n) crc32 = multiply(crc32, power);
      power = multiply(power, power);
      bytes >>= 1n;
    }
    return new Sum((crc32 ^ next.crc32) >>> 0, wrapU64(this.size + next.size));
  }
}

/** In GF(2) modulo the polynomial of CRC-32. The highest bit is x⁰. */
function multiply(a: u32, b: u32): u32 {
  let product: u32 = 0;
  let bit: u32 = 0x80000000;
  while (bit !== 0) {
    if ((a & bit) !== 0) product = (product ^ b) >>> 0;
    b = ((b >>> 1) ^ ((b & 1) * 0xedb88320)) >>> 0;
    bit >>>= 1;
  }
  return product;
}

function ofZstd(error: ZstdDecoderErrorError): Problem {
  "use inline";
  if (error === ZstdDecoderErrorError.MemoryAllocation) return problemFrom();
  return { kind: ProblemKind.Compress };
}

/** Memory that is kept from one input to the next. */
export class Compressor implements Value {
  unused: u8 = 0;

  moved(): Compressor {
    return new Compressor();
  }

  static default(): Pinned<Compressor> {
    "use noinline";
    return new Compressor();
  }

  /** Gives up if that takes more room than stored blocks do. */
  deflate(this: Pinned<Compressor>, input: Bytes, level: Level, isLast: boolean, vec: Pinned<Buf>): usize {
    const limit = storedBound(input.length);
    const output: ZlibOneShotOutputOutput = { kind: OutputKind.Vec, vec, limit };
    if (isLast) return compressorCompress(input, Container.Raw, level, output);
    return compressorCompressPart(input, level, output);
  }

  /** Returns the method. With `method::STORE`, which is taken if nothing is gained, `out` stays as it is. */
  whole(this: Pinned<Compressor>, input: Bytes, compression: Compression, out: Pinned<Buf>): u16 {
    const start = out.length;
    switch (compression.kind) {
      case CompressionKind.Store:
        return STORE;
      case CompressionKind.Deflate: {
        const level = compression.value;
        const result = caught(() => this.deflate(input, level, true, out), ThrownDeflateErrorError);
        if (!!(result instanceof ThrownDeflateErrorError)) {
          if (result instanceof ThrownDeflateErrorError && result.error.kind === ErrorKind.InsufficientSpace) return STORE;
          if (!(result instanceof ThrownDeflateErrorError && result.error.kind === ErrorKind.Alloc)) unreachable();
          throw new ThrownErrorProblem(problemFrom());
        }
        break;
      }
      case CompressionKind.Zstd: {
        const level = compression.value;
        viaZstdDecoderError(() => compressAppend(out, input, level));
        break;
      }
    }
    if (out.length - start < input.length) return compressionMethod(compression);
    out.truncate(start);
    return STORE;
  }

  /** One after the other, they are a DEFLATE stream. */
  part(this: Pinned<Compressor>, input: Bytes, level: Level, isLast: boolean, out: Pinned<Buf>): void {
    let written: usize | ThrownDeflateErrorError = caught((): usize => this.deflate(input, level, isLast, out), ThrownDeflateErrorError);
    const thrownDeflateErrorError = new ThrownDeflateErrorError({ kind: ErrorKind.InsufficientSpace }) as usize | ThrownDeflateErrorError;
    if (
      written instanceof ThrownDeflateErrorError
        ? thrownDeflateErrorError instanceof ThrownDeflateErrorError && equalsError(written.error, thrownDeflateErrorError.error)
        : !(thrownDeflateErrorError instanceof ThrownDeflateErrorError) && written === thrownDeflateErrorError
    ) {
      const result = caught(() => this.deflate(input, LEVEL_STORE, isLast, out), ThrownDeflateErrorError);
      written = result;
    }
    try {
      if (written instanceof ThrownDeflateErrorError) throw written;
    } catch (e) {
      if (!(e instanceof ThrownDeflateErrorError)) throw e;
      const error = e.error;
      throw new ThrownErrorProblem(error.kind === ErrorKind.Alloc ? problemFrom() : { kind: ProblemKind.Compress });
    }
  }
}

/** To know `len` saves memory, on both sides. */
export function newZstdStream(level: i32, len: u64 | null): Shrinking {
  let encoder = newEncoder(level);
  // It only refuses these in the middle of a frame.
  let result: true | ThrownZstdDecoderErrorError;
  try {
    const ref = new Ref<Shrinking>(encoder);
    try {
      encoderSetPledgedLen(ref, len);
    } finally {
      encoder = ref.value;
    }
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
    result = e;
  }
  if (level > 19) {
    // Those of level 19, whose 8 MiB RFC 8878, 3.1.1.1.2 recommends. Each thread would take up to 900 MB otherwise.
    let result: true | ThrownZstdDecoderErrorError;
    try {
      const ref = new Ref<Shrinking>(encoder);
      try {
        encoderSetParameter(ref, ZSTD_C_WINDOW_LOG, 23);
      } finally {
        encoder = ref.value;
      }
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
      result = e;
    }
    let result2: true | ThrownZstdDecoderErrorError;
    try {
      const ref = new Ref<Shrinking>(encoder);
      try {
        encoderSetParameter(ref, ZSTD_C_HASH_LOG, 22);
      } finally {
        encoder = ref.value;
      }
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
      result2 = e;
    }
    let result3: true | ThrownZstdDecoderErrorError;
    try {
      const ref = new Ref<Shrinking>(encoder);
      try {
        encoderSetParameter(ref, ZSTD_C_CHAIN_LOG, 22);
      } finally {
        encoder = ref.value;
      }
      result3 = true;
    } catch (e) {
      if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
      result3 = e;
    }
  }
  return encoder;
}

const ZSTD_C_WINDOW_LOG: u32 = 101;
const ZSTD_C_HASH_LOG: u32 = 102;
const ZSTD_C_CHAIN_LOG: u32 = 103;

function zstdStreamStep(self: Ref<Shrinking>, input: Bytes, directive: EndDirective, out: Pinned<Buf>): void {
  for (;;) {
    out.reserve(ROOM);
    const output = pinned(ZstdDecoderOutputOutput.spareCapacity(out, ROOM));
    const [used, status] = encoderStep(self, input, output, directive);
    let result: Status;
    try {
      if (status instanceof ThrownZstdDecoderErrorError) throw status;
      result = status;
    } catch (e) {
      if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
      throw new ThrownErrorProblem(ofZstd(e.error));
    }
    if (result === Status.Complete) return;
    input = input.subarray(used);
  }
}

/** With less than a block can take, the encoder writes it somewhere else first. */
const ROOM: usize = 132 * 0x400;

export function zstdStreamWrite(self: Ref<Shrinking>, input: Bytes, out: Pinned<Buf>): void {
  zstdStreamStep(self, input, EndDirective.Continue, out);
}

export function zstdStreamFinish(self: Ref<Shrinking>, out: Pinned<Buf>): void {
  zstdStreamStep(self, OF_TEXT_TABLE, EndDirective.End, out);
}

function viaZstdDecoderError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
    throw new ThrownErrorProblem(ofZstd(e.error));
  }
}
