// Made by tools/from-rust/bun.sh.
import { int, u64, wrapU64 } from "dough";
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { staged } from "../lz/staging.ts";
import { Buf } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { usizeOf } from "../rust/integers.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import { MAX_DICTIONARY_SIZE, MAX_METADATA_SIZE, PADDING_AFTER, PADDING_BEFORE } from "./constants.ts";
import { BorrowedBufU8 } from "./records.ts";
import {
  EncodeError,
  EncodeStatus,
  Encoder,
  EncoderStateKind,
  EncoderStream,
  MethodKind,
  Operation,
  Optimal,
  Params,
} from "./records-2.ts";
import type { EncoderState, Method } from "./records-2.ts";
import { QuickSpare, SpareMemory, ThrownAllocError, ThrownEncodeError } from "./records-3.ts";
import { NEW_TABLE } from "./tables.ts";
import { ONE_CODE_EACH } from "./tables-5.ts";
import { memoryEmpty_U8 } from "./encoders-bun-brotli-memory.ts";
import { appendWhatFits } from "./brotli-memory.ts";
import { intoSpare } from "./encoders-bun-brotli-encoder.ts";
import { newWindowed, windowedAddInput, windowedEndBlock, windowedRoomInBlock } from "./brotli-encoder-windowed.ts";
import { bitWriterDefault, bitWriterForgetCompleteBytes, bitWriterTryReserve, bitWriterWriteBits } from "./brotli-encoder-bit-writer.ts";
import { writeMetadataHeader } from "./brotli-encoder-bit-stream.ts";
import { paramsStreamHeader, requestedDefault, requestedSet } from "./brotli-encoder-params.ts";
import {
  newQuick,
  quickAddInput,
  quickBorrowed,
  quickCompressBorrowed,
  quickEndBlock,
  quickRoomInBlock,
  quickSpareDefault,
  quickWaits,
} from "./brotli-encoder-quick.ts";

export function encoderDefault(cpu: D): Pinned<Encoder> {
  return pinned(new Encoder(requestedDefault(cpu).moved(), new Buf(), spareMemoryDefault(cpu).moved(), null));
}

export function spareMemoryDefault(cpu: D): Pinned<SpareMemory> {
  return pinned(new SpareMemory(quickSpareDefault(cpu), null, bitWriterDefault(cpu).moved()));
}

/** `None` if the dictionary is above 1 GiB, or too large for the memory. */
export function encoderWithDictionary(cpu: D, dictionary: Bytes): Pinned<Encoder> | null {
  "use noinline";
  if (dictionary.length > MAX_DICTIONARY_SIZE) return null;
  let result: Pinned<Buf> | null;
  try {
    result = memoryEmpty_U8(cpu, dictionary.length);
  } catch (e) {
    if (!(e instanceof ThrownAllocError)) throw e;
    result = null;
  }
  if (result === null) return null;
  const copy_ = result;
  copy_.add(dictionary);
  return pinned(new Encoder(requestedDefault(cpu).moved(), copy_.moved(), spareMemoryDefault(cpu).moved(), null));
}

/** `key` is one of `zlib.constants.BROTLI_PARAM_*`. Fails once the stream has begun. */
export function encoderSetParameter(cpu: D, encoder: Pinned<Encoder>, key: u32, value: u32): boolean {
  return encoder.stream === null && requestedSet(cpu, encoder.requested, key, value);
}

/** Less input is only put aside, unless it is flushed. */
export function encoderRoomInBlock(cpu: D, encoder: Pinned<Encoder>): usize {
  const stream = encoder.stream;
  return stream !== null && !(stream.params.quality < 2) ? encoderStreamRoomInBlock(cpu, stream) : 0;
}

/** Forgets the stream if it has begun. */
export function encoderSwapMemory(cpu: D, encoder: Pinned<Encoder>, spare: Pinned<SpareMemory>): void {
  "use noinline";
  encoder.spare.swapWith(spare);
  const old = encoder.stream;
  encoder.stream = null as Pinned<EncoderStream> | null;
  if (old !== null) {
    spare.writer.become(old.writer.moved());
    spare.writer.buffer.length = 0;
    spare.writer.position = 0;
    const x = old.method;
    if (x.kind === MethodKind.Quick) {
      const quick = x.value;
      quick.window.length = 0;
      spare.quick = new QuickSpare(quick.compressor.tables, quick.window);
    } else {
      const windowed = x.value;
      spare.optimal = intoSpare(cpu, windowed);
    }
  }
  if (spare.writer.buffer.room.length > 0 + Math.trunc(1073741824 / 6)) spare.writer.become(bitWriterDefault(cpu));
  if (spare.quick.compressor.length + spare.quick.window.room.length > 0 + Math.trunc(1073741824 / 2)) {
    spare.quick = quickSpareDefault(cpu);
    return;
  }
}

/** Enough for [`Encoder::with_quality`] to finish a stream in one call. */
export function maxCompressedSize(cpu: D, inputSize: usize): usize {
  return saturatingAddUsize(inputSize, 4 * int(u64(inputSize) >> 14n) + 6);
}

export function newEncoderStream(
  cpu: D,
  params: Pinned<Params>,
  dictionary: Bytes,
  firstInput: Uint8Array,
  spare: Pinned<SpareMemory>,
): Pinned<EncoderStream> {
  const old = pinned(spare.writer.moved());
  spare.writer.become(bitWriterDefault(cpu));
  bitWriterTryReserve(cpu, old, 2 * Math.min(firstInput.length, int(wrapU64(1n << u64(params.blockBits)))) + ONE_CODE_EACH);
  bitWriterWriteBits(cpu, old, paramsStreamHeader(cpu, params));
  const x2 = pinned(params.copy());
  const x3: EncoderState = { kind: EncoderStateKind.Processing } as EncoderState;
  let x: Method;
  switch (params.quality as u32) {
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9: {
      const x2: Bytes = params.quality < 2 ? NEW_TABLE() : dictionary;
      const old2 = spare.quick;
      spare.quick = quickSpareDefault(cpu);
      x = { kind: MethodKind.Quick, value: newQuick(cpu, params, x2, firstInput, old2) };
      break;
    }
    default: {
      const old2 = spare.optimal;
      spare.optimal = null as Pinned<Optimal> | null;
      x = { kind: MethodKind.Windowed, value: newWindowed(cpu, params, dictionary, old2) };
    }
  }
  return pinned(new EncoderStream(x2.moved(), x3, x, old.moved(), 0, old.position));
}

/** Returns whether nothing is left. */
export function encoderStreamDeliver(cpu: D, encoderStream: Pinned<EncoderStream>, output: Pinned<BorrowedBufU8>): boolean {
  if (encoderStream.loneHeader === encoderStream.writer.position) return true;
  encoderStream.loneHeader = null as usize | null;
  const more = appendWhatFits(
    cpu,
    output,
    encoderStream.writer.buffer.room.subarray(encoderStream.delivered, 0 + Math.trunc(encoderStream.writer.position / 8)),
  );
  encoderStream.delivered += more;
  const deliveredAll = encoderStream.delivered === 0 + Math.trunc(encoderStream.writer.position / 8);
  if (deliveredAll) {
    encoderStream.delivered = 0;
    bitWriterForgetCompleteBytes(cpu, encoderStream.writer);
  }
  return deliveredAll;
}

export function encoderStreamCompress(
  cpu: D,
  source: Uint8Array,
  mayChange: boolean,
  encoderStream: Pinned<EncoderStream>,
  operation: Operation,
  input: Ref<Bytes>,
  output: Pinned<BorrowedBufU8>,
): EncodeStatus {
  const isMetadata = operation === Operation.EmitMetadata;
  const x = encoderStream.state;
  matched: {
    switch (x.kind) {
      case EncoderStateKind.OutOfMemory: {
        throw new ThrownEncodeError(EncodeError.OutOfMemory);
      }
      case EncoderStateKind.Processing: {
        if (isMetadata && input.value.length <= MAX_METADATA_SIZE) {
          encoderStream.state = { kind: EncoderStateKind.BeforeMetadata, size: input.value.length } as EncoderState;
          break matched;
        }
        if (!isMetadata) break matched;
        break;
      }
      case EncoderStateKind.BeforeMetadata: {
        const left = x.size;
        if (isMetadata && left === input.value.length) break matched;
        break;
      }
      case EncoderStateKind.InMetadata: {
        const left = x.left;
        if (isMetadata && left === input.value.length) break matched;
        break;
      }
      case EncoderStateKind.Flushing:
      case EncoderStateKind.Finished: {
        if (!isMetadata && input.value.length === 0) break matched;
        break;
      }
    }
    throw new ThrownEncodeError(EncodeError.InvalidOperation);
  }
  for (;;) {
    if (!isMetadata && input.value.length !== 0 && encoderStreamBorrowed(cpu, encoderStream, operation, input.value) === 0) {
      const room = encoderStreamRoomInBlock(cpu, encoderStream);
      const at = Math.min(room, input.value.length);
      const fits = source.subarray(source.length - input.value.length).subarray(0, at);
      const rest = input.value.subarray(at);
      const fits2 = fits;
      const rest2 = rest;
      const x2 = encoderStream.method;
      if (x2.kind === MethodKind.Quick) {
        const quick = x2.value;
        try {
          quickAddInput(cpu, quick, encoderStream.params, fits2);
        } catch (e) {
          if (!(e instanceof ThrownAllocError)) throw e;
          throw new ThrownEncodeError(EncodeError.OutOfMemory);
        }
      } else {
        const windowed = x2.value;
        try {
          windowedAddInput(cpu, windowed, fits2);
        } catch (e) {
          if (!(e instanceof ThrownAllocError)) throw e;
          throw new ThrownEncodeError(EncodeError.OutOfMemory);
        }
      }
      input.value = rest2;
    }
    if (!encoderStreamDeliver(cpu, encoderStream, output)) return EncodeStatus.NeedsOutput;
    const x2 = encoderStream.state as EncoderState;
    switch (x2.kind) {
      case EncoderStateKind.Processing: {
        let x3: boolean;
        try {
          x3 = encoderStreamProcess(cpu, source, mayChange, encoderStream, operation, input);
        } catch (e) {
          if (!(e instanceof ThrownAllocError)) throw e;
          throw new ThrownEncodeError(EncodeError.OutOfMemory);
        }
        if (!x3) return EncodeStatus.Done;
        break;
      }
      case EncoderStateKind.Flushing: {
        if (encoderStream.writer.position % 8 === 0) {
          encoderStream.state = { kind: EncoderStateKind.Processing } as EncoderState;
          if ((operation as Operation) === Operation.Flush) return EncodeStatus.Done;
          break;
        }
        writeMetadataHeader(cpu, encoderStream.writer, 0);
        break;
      }
      case EncoderStateKind.BeforeMetadata: {
        const size = x2.size;
        try {
          encoderStreamEndBlock(cpu, encoderStream, 0, Operation.Flush);
        } catch (e) {
          if (!(e instanceof ThrownAllocError)) throw e;
          throw new ThrownEncodeError(EncodeError.OutOfMemory);
        }
        writeMetadataHeader(cpu, encoderStream.writer, size);
        encoderStream.state = { kind: EncoderStateKind.InMetadata, left: size } as EncoderState;
        break;
      }
      case EncoderStateKind.InMetadata: {
        const left = x2.left;
        const written = appendWhatFits(cpu, output, source.subarray(source.length - input.value.length));
        input.value = input.value.subarray(written);
        if (written < left) {
          const left2 = left - written;
          encoderStream.state = { kind: EncoderStateKind.InMetadata, left: left2 } as EncoderState;
          return EncodeStatus.NeedsOutput;
        }
        encoderStream.state = { kind: EncoderStateKind.Processing } as EncoderState;
        return EncodeStatus.Done;
      }
      case EncoderStateKind.Finished: {
        return EncodeStatus.Done;
      }
      case EncoderStateKind.OutOfMemory: {
        throw new ThrownEncodeError(EncodeError.OutOfMemory);
      }
    }
  }
}

export function encoderStreamRoomInBlock(cpu: D, encoderStream: Pinned<EncoderStream>): usize {
  const x = encoderStream.method;
  if (x.kind === MethodKind.Quick) {
    const quick = x.value;
    return quickRoomInBlock(cpu, quick, encoderStream.params);
  }
  const windowed = x.value;
  return windowedRoomInBlock(cpu, windowed, encoderStream.params);
}

export function encoderStreamBorrowed(cpu: D, encoderStream: Pinned<EncoderStream>, operation: Operation, input: Bytes): usize {
  const x = encoderStream.method;
  if (x.kind === MethodKind.Quick) {
    const quick = x.value;
    return quickBorrowed(cpu, quick, encoderStream.params, operation, input.length);
  }
  return 0;
}

/** Returns false if it waits for input. */
export function encoderStreamProcess(cpu: D, source: Uint8Array, mayChange: boolean, encoderStream: Pinned<EncoderStream>, operation: Operation, input: Ref<Bytes>): boolean {
  const at = encoderStreamBorrowed(cpu, encoderStream, operation, input.value);
  const borrowed = source.subarray(source.length - input.value.length).subarray(0, at);
  const rest = input.value.subarray(at);
  const borrowed2 = borrowed;
  const rest2 = rest;
  const x = encoderStream.method;
  let waits: boolean;
  if (x.kind === MethodKind.Quick) {
    const quick = x.value;
    waits = borrowed2.length === 0 && quickWaits(cpu, quick, encoderStream.params);
  } else {
    waits = encoderStreamRoomInBlock(cpu, encoderStream) !== 0;
  }
  if (waits && operation === Operation.Process) return false;
  const isEager = encoderStream.params.quality < 2;
  const isFinal = (operation as Operation) === Operation.Finish;
  const operation2 = rest2.length === 0 && !(isEager && isFinal && !waits) ? operation : Operation.Process;
  const x2 = encoderStream.method as Method;
  done: {
    if (x2.kind === MethodKind.Quick) {
      const quick = x2.value;
      if (borrowed2.length !== 0) {
        const isLast = (operation2 as Operation) === Operation.Finish;
        if (mayChange) quickCompressBorrowed(cpu, quick, encoderStream.params, staged(borrowed2), isLast, encoderStream.writer);
        else quickCompressBorrowed(cpu, quick, encoderStream.params, borrowed2, isLast, encoderStream.writer);
        break done;
      }
    }
    encoderStreamEndBlock(cpu, encoderStream, rest2.length, operation2);
  }
  const x3 = encoderStream.method as Method;
  if (x3.kind === MethodKind.Quick) {
    const quick = x3.value;
    if (isEager && !isFinal && rest2.length === 0) {
    }
  }
  input.value = rest2;
  const x4 = operation2 as Operation;
  switch (x4) {
    case Operation.Finish: {
      encoderStream.state = { kind: EncoderStateKind.Finished } as EncoderState;
      break;
    }
    case Operation.Flush: {
      encoderStream.state = { kind: EncoderStateKind.Flushing } as EncoderState;
      break;
    }
    default: {
      break;
    }
  }
  return true;
}

export function encoderStreamEndBlock(cpu: D, encoderStream: Pinned<EncoderStream>, moreInput: usize, operation: Operation): void {
  const params = encoderStream.params;
  const writer = encoderStream.writer;
  const hintAt = (unprocessed: usize): void => {
    if (params.sizeHint === 0) {
      params.sizeHint = unprocessed + moreInput;
      return;
    }
  };
  const x = encoderStream.method;
  if (x.kind === MethodKind.Quick) {
    const quick = x.value;
    hintAt(Math.max(quick.window.length, PADDING_BEFORE + PADDING_AFTER) - PADDING_AFTER - quick.processed);
    quickEndBlock(cpu, quick, params, operation, writer);
    return;
  }
  const windowed = x.value;
  hintAt(usizeOf(wrapU64(windowed.ring.received - windowed.processed)));
  windowedEndBlock(cpu, windowed, params, operation, writer);
}
