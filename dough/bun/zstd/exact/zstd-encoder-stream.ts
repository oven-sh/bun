// Made by tools/from-rust/bun.sh.
import { bitOf, u64 } from "dough";
import { Ref } from "../../rust/core.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { Buf } from "../../rust/buf.ts";
import { pinned } from "../../rust/vec.ts";
import { IS_WORTH_KEEPING_OVERSIZE_FACTOR, JOB_LEN_MIN, SMALL_FRAMES_MAX } from "./constants.ts";
import { Backlog, Buffered, DictionaryDictionary, Encoder } from "./records.ts";
import { Input, OlderKind, Output, Plan, PurposeKind, StartKind, StreamFrameKind } from "./records-2.ts";
import type { Older, StreamFrame } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "./records-3.ts";
import { outputAppend, outputResumeRing } from "./zstd-model-bun-zstd-decoder-output.ts";
import { zstdEncoderVecVecCopied_U8 } from "./zstd-encoder-vec.ts";
import { dictionaryDictionaryIsAttachedFor, newDictionaryDictionary } from "./zstd-encoder-dictionary.ts";
import { worstCaseLen } from "./zstd-encoder.ts";
import { newRequest, requestPlan, requestSet, requestTuning } from "./zstd-encoder-parameters.ts";
import {
  frameWriterBufferLens,
  frameWriterStart,
  frameWriterTablesLen,
  frameWriterWorthKeeping,
  frameWriterWrite,
  newFrameWriter,
} from "./zstd-encoder-frame.ts";
import { makeRoom_U8 } from "./zstd-model-bun-zstd-encoder-vec.ts";
import { newWorkers } from "./zstd-model-bun-zstd-encoder-workers.ts";

export function backlogDefault(cpu: D): Pinned<Backlog> {
  return pinned(new Backlog(new Buf(), [0, 0]));
}

export function backlogFill_Fn(cpu: D, backlog: Pinned<Backlog>, room: usize, write: (a: Pinned<Output>) => void): void {
  makeRoom_U8(cpu, backlog.bytes, room);
  const out = outputResumeRing(cpu, backlog.bytes, 0, room);
  write(out);
  backlog.left = [0, out.position];
}

export function backlogFlush(cpu: D, backlog: Pinned<Backlog>, out: Pinned<Output>): void {
  const from = backlog.left[0];
  const to = backlog.left[1];
  if (from <= to && to <= backlog.bytes.length && to - from >= 1) {
    const left: Bytes = backlog.bytes.room.subarray(from, to);
    const more = outputAppend(cpu, out, left);
    backlog.left = [backlog.left[0] + more, backlog.left[1]];
    return;
  }
}

/** With the memory of the frame before, if there was one. */
export function newBuffered(
  cpu: D,
  plan: Pinned<Plan>,
  inputLen: u64 | null,
  dictionary: Pinned<DictionaryDictionary> | null,
  earlier: Pinned<Buffered> | null,
): Pinned<Buffered> {
  const frame =
    earlier !== null
      ? earlier
      : pinned(
          new Buffered(
            newFrameWriter(cpu, plan).moved(),
            new Buf(),
            0,
            0,
            { kind: OlderKind.InDictionary },
            0,
            0,
            0,
            backlogDefault(cpu).moved(),
            false,
            0,
          ),
        );
  frameWriterStart(cpu, frame.writer, plan, inputLen, { kind: StartKind.Frame, value: dictionary });
  const blockLen2 = frame.writer.blockLenMax;
  const x: [usize, usize] = frameWriterBufferLens(cpu, frame.writer);
  const lhs = x[0];
  const lhs2 = x[1];
  frame.capacity = lhs;
  frame.keptLen = lhs2;
  frame.older = { kind: OlderKind.InDictionary } as Older;
  frame.start = 0;
  frame.filled = 0;
  frame.target = blockLen2 + bitOf(inputLen === u64(blockLen2));
  frame.hasEnded = false as boolean;
  return frame;
}

/** Whether the next frame should take over the memory. */
export function bufferedIsWorthKeeping(cpu: D, buffered: Pinned<Buffered>): boolean {
  const x: [usize, usize] = frameWriterTablesLen(cpu, buffered.writer);
  const held = x[0];
  const needed = x[1];
  const isSmall = held + buffered.buffer.room.length >= IS_WORTH_KEEPING_OVERSIZE_FACTOR * (needed + buffered.capacity);
  buffered.smallFrames = isSmall ? (buffered.smallFrames + 1) >>> 0 : 0;
  return buffered.smallFrames < SMALL_FRAMES_MAX;
}

/** What is left of the older segment, if the buffer is overwritten up to `overwritten`. */
export function bufferedOlder(
  cpu: D,
  older: Older,
  buffer: Bytes,
  overwritten: usize,
  dictionary: Pinned<DictionaryDictionary> | null,
): Bytes {
  let x: Bytes | null;
  if (older.kind === OlderKind.InDictionary) {
    let x2: Bytes | null;
    if (dictionary !== null) {
      const from = dictionary.content[0];
      const to = dictionary.content[1];
      x2 = from <= to && to <= dictionary.bytes.length ? dictionary.bytes.room.subarray(from, to) : NOTHING;
    } else {
      x2 = null;
    }
    x = x2;
  } else {
    const end = older.end;
    x = overwritten <= end && end <= buffer.length ? buffer.subarray(overwritten, end) : null;
  }
  return x ?? NOTHING;
}

export function bufferedWriteBlock(
  cpu: D,
  buffered: Pinned<Buffered>,
  dictionary: Pinned<DictionaryDictionary> | null,
  isLast: boolean,
  out: Pinned<Output>,
): void {
  if (!(buffered.filled <= buffered.buffer.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const input = new Input(
    buffered.buffer.room.subarray(0, buffered.filled),
    buffered.filled - buffered.start,
    buffered.start !== 0,
    bufferedOlder(cpu, buffered.older, buffered.buffer.bytes(), buffered.filled, dictionary),
  );
  const blockLen2 = buffered.writer.blockLenMax;
  if (out.bytes.length - out.position >= worstCaseLen(cpu, input.len)) {
    frameWriterWrite(cpu, buffered.writer, input, dictionary, isLast, out);
  } else {
    backlogFill_Fn(cpu, buffered.backlog, worstCaseLen(cpu, blockLen2) + 1, (out2: Pinned<Output>): void => {
      frameWriterWrite(cpu, buffered.writer, input, dictionary, isLast, out2);
    });
  }
  buffered.hasEnded = isLast;
  if (buffered.filled + blockLen2 > buffered.capacity) {
    const keptLen = frameWriterWorthKeeping(cpu, buffered.writer, buffered.keptLen);
    const keptFrom = Math.max(buffered.filled - keptLen, 0);
    if (!isLast && buffered.filled <= buffered.buffer.length) {
      const filled2: Bytes = buffered.buffer.room.subarray(0, buffered.filled);
      filled2.copyWithin(0, keptFrom, filled2.length);
    }
    buffered.older = { kind: OlderKind.InBuffer, end: buffered.filled } as Older;
    buffered.filled -= keptFrom;
  }
  buffered.start = buffered.filled;
  buffered.target = buffered.filled + blockLen2;
}

export function newEncoder(cpu: D, level: i32): Pinned<Encoder> {
  return pinned(new Encoder(newRequest(cpu, level).moved(), null, null, null, null, null, null));
}

/** Before the first frame, and after the last one. */
export function encoderSwapMemory(cpu: D, encoder: Pinned<Encoder>, spare: Ref<Pinned<Buffered> | null>): void {
  "use noinline";
  const old = encoder.finished;
  encoder.finished = null as Pinned<Buffered> | null;
  const own: Pinned<Buffered> | null = old !== null ? (old.writer.longFinder === null ? old : null) : null;
  const old2 = spare.value;
  spare.value = own;
  encoder.finished = old2;
}

export function encoderEnsureIdle(cpu: D, encoder: Pinned<Encoder>): void {
  const error = encoder.error;
  const x = encoder.frame;
  if (error !== null) throw new ThrownZstdDecoderErrorError(error);
  if (error === null && x !== null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.StageWrong);
}

/** For all frames from the next one on. */
export function encoderLoadDictionary(cpu: D, encoder: Pinned<Encoder>, dictionary: Bytes): void {
  encoderEnsureIdle(cpu, encoder);
  encoder.dictionary = null as Pinned<DictionaryDictionary> | null;
  encoder.dictionaryBytes = null as Pinned<Buf> | null;
  if (dictionary.length !== 0) encoder.dictionaryBytes = zstdEncoderVecVecCopied_U8(cpu, dictionary);
}

/** How long the input of the next frame is going to be. */
export function encoderSetPledgedLen(cpu: D, encoder: Pinned<Encoder>, len: u64 | null): void {
  encoderEnsureIdle(cpu, encoder);
  encoder.pledgedLen = len;
}

/** `key` is a `ZSTD_cParameter`. */
export function encoderSetParameter(cpu: D, encoder: Pinned<Encoder>, key: u32, value: i32): void {
  "use noinline";
  encoderEnsureIdle(cpu, encoder);
  requestSet(cpu, encoder.request, key, value);
}

/** Forgets the frame in progress and an error, but not the parameters and the dictionary. */
export function encoderResetSession(cpu: D, encoder: Pinned<Encoder>): void {
  encoder.frame = null as StreamFrame | null;
  encoder.error = null as ZstdDecoderErrorError | null;
  encoder.pledgedLen = null as u64 | null;
}

export function encoderStartFrame(cpu: D, encoder: Pinned<Encoder>, inputLen: u64 | null): StreamFrame {
  const bytes = encoder.dictionaryBytes;
  const x = encoder.dictionary;
  if (bytes !== null && x === null) encoder.dictionary = newDictionaryDictionary(cpu, bytes, encoder.request);
  if (!encoder.request.header.hasMagic) {
  }
  const x2: Pinned<DictionaryDictionary> | null = encoder.dictionary;
  const dictionary: Pinned<DictionaryDictionary> | null = x2 !== null ? x2 : null;
  const copied: Pinned<DictionaryDictionary> | null =
    dictionary !== null && !dictionaryDictionaryIsAttachedFor(cpu, dictionary, inputLen) ? dictionary : null;
  const dictionaryLen = copied !== null ? copied.bytes.length : 0;
  const tuning = requestTuning(cpu, encoder.request, inputLen, { kind: PurposeKind.Frame, dictionaryLen });
  const plan = requestPlan(cpu, encoder.request, tuning);
  if (encoder.request.workers > 0 && (inputLen === null || inputLen > u64(JOB_LEN_MIN))) {
    const dictionary2 = encoder.dictionary as Pinned<DictionaryDictionary> | null;
    const workers = newWorkers(cpu, plan, encoder.request, inputLen, dictionary2);
    return { kind: StreamFrameKind.Parallel, value: workers };
  }
  const x3 = pinned(plan.copy());
  const old = encoder.finished;
  encoder.finished = null as Pinned<Buffered> | null;
  const x4 = newBuffered(cpu, x3, inputLen, dictionary, old);
  return { kind: StreamFrameKind.Buffered, value: x4 };
}
