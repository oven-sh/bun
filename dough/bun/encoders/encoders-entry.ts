// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { Buf } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { giveBackU16, giveBackU32, giveBackU8 } from "../rust/spare.ts";
import { BlockBlock, BorrowedBufU8, DeflateContainer, DeflatePhaseKind, DeflateStatus, Deflater } from "./records.ts";
import {
  EncodeError,
  EncodeStatus,
  Encoder,
  EncoderStateKind,
  EncoderStream,
  Flush,
  OneShotCompressor,
  OneShotOutputOutputKind,
  Operation,
  Options,
  Parser,
} from "./records-2.ts";
import type { EncoderState } from "./records-2.ts";
import { ThrownAllocError, ThrownEncodeError, ThrownZlibErrorError, WindowWindow, Written } from "./records-3.ts";
import { newParams } from "./brotli-encoder-params.ts";
import { oneShotCompressorDefault, oneShotCompressorWrite } from "./zlib-one-shot.ts";
import {
  deflateLevelTryFrom,
  deflaterChangesMethod,
  deflaterSetParams,
  deflaterStep,
  strategyTryFrom,
  zlibDeflateNewDeflater,
} from "./zlib-deflate.ts";
import { encoderStreamCompress, newEncoderStream } from "./brotli-encoder.ts";

/** `Encoder::compress`, without what checks the result. How much it has read and written. */
export function brotliCompress(
  cpu: D,
  source: Uint8Array,
  mayChange: boolean,
  it: Pinned<Encoder>,
  operation: Operation,
  input: Bytes,
  output: Bytes,
  done: Ref<[usize, usize]>,
): EncodeStatus {
  const stream2 = it.stream;
  let stream: Pinned<EncoderStream>;
  if (stream2 !== null) {
    stream = stream2;
  } else {
    let x: Pinned<EncoderStream>;
    try {
      x = newEncoderStream(cpu, newParams(cpu, it.requested), it.dictionary.bytes(), source, it.spare);
    } catch (e) {
      if (!(e instanceof ThrownAllocError)) throw e;
      throw new ThrownEncodeError(EncodeError.OutOfMemory);
    }
    it.dictionary.become(new Buf());
    it.stream = x;
    stream = it.stream!;
  }
  const out = pinned(new BorrowedBufU8(output, 0));
  let rest: Bytes = input;
  const out2: Gc<Ref<Pinned<BorrowedBufU8>>> = new Ref<Pinned<BorrowedBufU8>>(out);
  let result: EncodeStatus | ThrownEncodeError;
  try {
    const lent = new Ref<Bytes>(rest);
    let given: EncodeStatus;
    try {
      given = encoderStreamCompress(cpu, source, mayChange, stream, operation, lent, out2.value);
    } finally {
      rest = lent.value;
    }
    const result2: EncodeStatus = given;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownEncodeError)) throw e;
    result = e;
  }
  done.value = [input.length - rest.length, out2.value.filled];
  const x: EncodeStatus | ThrownEncodeError = result;
  const y: EncodeStatus | ThrownEncodeError = new ThrownEncodeError(EncodeError.OutOfMemory);
  if (
    x instanceof ThrownEncodeError ? y instanceof ThrownEncodeError && x.error === y.error : !(y instanceof ThrownEncodeError) && x === y
  ) {
    stream.state = { kind: EncoderStateKind.OutOfMemory } as EncoderState;
  }
  const result2 = result as EncodeStatus | ThrownEncodeError;
  if (result2 instanceof ThrownEncodeError) throw result2;
  return result2;
}

/** `Deflater::deflate`, likewise */
export function entryDeflate(
  cpu: D,
  source: Uint8Array,
  it: Pinned<Deflater>,
  input: Bytes,
  output: Bytes,
  flush: Flush,
  done: Ref<[usize, usize]>,
): DeflateStatus {
  const out = pinned(new BorrowedBufU8(output, 0));
  let rest: Bytes = input;
  const out2: Gc<Ref<Pinned<BorrowedBufU8>>> = new Ref<Pinned<BorrowedBufU8>>(out);
  let result: DeflateStatus | ThrownZlibErrorError;
  try {
    const lent = new Ref<Bytes>(rest);
    let given: DeflateStatus;
    try {
      given = deflaterStep(cpu, source, it, lent, out2.value, flush);
    } finally {
      rest = lent.value;
    }
    const result2: DeflateStatus = given;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownZlibErrorError)) throw e;
    result = e;
  }
  done.value = [input.length - rest.length, out2.value.filled];
  const result2 = result as DeflateStatus | ThrownZlibErrorError;
  if (result2 instanceof ThrownZlibErrorError) throw result2;
  return result2;
}

export function newDeflater(
  cpu: D,
  container: DeflateContainer,
  level: i32,
  strategy: i32,
  windowBits: u8,
  memoryLevel: u8,
): Pinned<Deflater> {
  return zlibDeflateNewDeflater(
    cpu,
    container,
    new Options(deflateLevelTryFrom(cpu, level), strategyTryFrom(cpu, strategy), windowBits, memoryLevel),
  );
}

export function changesMethod(cpu: D, it: Pinned<Deflater>, level: i32, strategy: i32): boolean {
  return deflaterChangesMethod(cpu, it, deflateLevelTryFrom(cpu, level), strategyTryFrom(cpu, strategy));
}

export function setParams(cpu: D, it: Pinned<Deflater>, level: i32, strategy: i32): boolean {
  return deflaterSetParams(cpu, it, deflateLevelTryFrom(cpu, level), strategyTryFrom(cpu, strategy));
}

export function entryNewCompressor(cpu: D): Pinned<OneShotCompressor> {
  return oneShotCompressorDefault(cpu);
}

/** With the levels of libdeflate */
export function compressAtOnce(
  cpu: D,
  it: Pinned<OneShotCompressor>,
  input: Uint8Array,
  container: DeflateContainer,
  level: u8,
  isWhole: boolean,
  output: Bytes,
): usize {
  if (isWhole) {
    return oneShotCompressorWrite(cpu, it, input, container, level, { kind: OneShotOutputOutputKind.Slice, value: output }, Written.Whole);
  }
  return oneShotCompressorWrite(
    cpu,
    it,
    input,
    DeflateContainer.Raw,
    level,
    { kind: OneShotOutputOutputKind.Slice, value: output },
    Written.Flushed,
  );
}

/** For the next stream */
export function giveBack(cpu: D, window: Pinned<WindowWindow>, parser: Pinned<Parser>, block: Pinned<BlockBlock>): void {
  giveBackU8(window.bytes);
  giveBackU8(parser.ladder);
  giveBackU16(parser.links.ring);
  for (const table of parser.tables) {
    giveBackU32(table.entries);
  }
  giveBackU32(block.tokens);
}

export function freeDeflater(cpu: D, it: Pinned<Deflater>): void {
  if (it.window.bytes.room.length !== 0) giveBack(cpu, it.window, it.parser, it.block);
}

export function freeCompressor(cpu: D, it: Pinned<OneShotCompressor>): void {
  giveBack(cpu, it.window, it.parser, it.block);
}

export function isFinishing(cpu: D, it: Pinned<Deflater>): boolean {
  const x2 = it.phase;
  return x2.kind === DeflatePhaseKind.Trailer || x2.kind === DeflatePhaseKind.Done;
}
