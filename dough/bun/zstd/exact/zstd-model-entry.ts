// Made by tools/from-rust/bun.sh.
import { u64 } from "dough";
import { Ref, unreachable } from "../../rust/core.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { Buffered, DictionaryDictionary, Encoder, EndDirective } from "./records.ts";
import { Input, Output, Status, Stop, StreamFrameKind } from "./records-2.ts";
import type { StreamFrame } from "./records-2.ts";
import { ThrownZstdDecoderErrorError } from "./records-3.ts";
import {
  backlogFlush,
  bufferedIsWorthKeeping,
  bufferedOlder,
  bufferedWriteBlock,
  encoderStartFrame,
  newEncoder,
} from "./zstd-encoder-stream.ts";
import { worstCaseLen } from "./zstd-encoder.ts";
import { frameWriterWrite } from "./zstd-encoder-frame.ts";
import { workersStep } from "./zstd-model-bun-zstd-encoder-workers.ts";
import { bufferedFill } from "./zstd-model-bun-zstd-encoder-stream.ts";

export function newZstdEncoder(cpu: D, level: i32): Pinned<Encoder> {
  return newEncoder(cpu, level);
}

/** `Buffered::step` */
export function entryStep(
  cpu: D,
  source: Uint8Array,
  it: Pinned<Buffered>,
  input: Ref<Bytes>,
  behind: usize,
  dictionary: Pinned<DictionaryDictionary> | null,
  out: Pinned<Output>,
  directive: EndDirective,
): Stop {
  for (;;) {
    backlogFlush(cpu, it.backlog, out);
    if (!(it.backlog.left[0] >= it.backlog.left[1])) return Stop.Pending;
    if (it.hasEnded) return Stop.Complete;
    if (
      directive === EndDirective.End &&
      it.filled === 0 &&
      out.bytes.length - out.position >= worstCaseLen(cpu, input.value.length + behind)
    ) {
      if (behind !== 0) return Stop.WantsAll;
      const older: Bytes = bufferedOlder(cpu, it.older, it.buffer.bytes(), 0, dictionary);
      input.value.set(source.subarray(source.length - input.value.length));
      const old = input.value;
      input.value = NOTHING;
      frameWriterWrite(cpu, it.writer, new Input(old, old.length, false, older), dictionary, true, out);
      it.hasEnded = true as boolean;
      return Stop.Complete;
    }
    bufferedFill(cpu, source, it, input);
    if (behind !== 0 && it.filled < it.target) return Stop.WantsMore;
    const x = directive as EndDirective;
    let isDone: boolean;
    switch (x) {
      case EndDirective.Continue: {
        isDone = it.filled < it.target;
        break;
      }
      case EndDirective.Flush: {
        isDone = (it.filled as usize) === it.start;
        break;
      }
      default: {
        isDone = false;
        break;
      }
    }
    if (isDone) return Stop.Complete;
    bufferedWriteBlock(
      cpu,
      it,
      dictionary,
      (directive as EndDirective) === EndDirective.End && input.value.length === 0 && behind === 0,
      out,
    );
  }
}

/** `Encoder::try_step` */
export function tryStep(cpu: D, source: Uint8Array, it: Pinned<Encoder>, input: Ref<Bytes>, behind: usize, out: Pinned<Output>, directive: EndDirective): Stop {
  if (it.frame === null) {
    const old = it.pledgedLen;
    it.pledgedLen = null as u64 | null;
    const len: u64 | null = directive === EndDirective.End ? u64(input.value.length + behind) : old;
    it.frame = encoderStartFrame(cpu, it, len);
  }
  let stop: Stop;
  let hasEnded: boolean;
  const x = it.frame;
  if (x !== null && x.kind === StreamFrameKind.Buffered) {
    const frame = x.value;
    const x2: Pinned<DictionaryDictionary> | null = it.dictionary;
    stop = entryStep(cpu, source, frame, input, behind, x2 !== null ? x2 : null, out, directive);
    hasEnded = frame.hasEnded;
  } else if (x !== null && x.kind === StreamFrameKind.Parallel) {
    const frame = x.value;
    input.value.set(source.subarray(source.length - input.value.length));
    const status = workersStep(cpu, frame, input, out, behind !== 0 ? EndDirective.Continue : directive);
    const stop2 = status === Status.Complete ? Stop.Complete : Stop.Pending;
    stop = behind !== 0 && input.value.length === 0 ? Stop.WantsMore : stop2;
    hasEnded = (directive as EndDirective) === EndDirective.End;
  } else {
    unreachable();
  }
  if (hasEnded && stop === Stop.Complete) {
    const old = it.frame;
    it.frame = null as StreamFrame | null;
    if (old !== null && old.kind === StreamFrameKind.Buffered) {
      const frame = old.value;
      if (bufferedIsWorthKeeping(cpu, frame)) it.finished = frame;
    }
  }
  return stop;
}

/** `Encoder::step` for input of which `behind` bytes are yet to be handed over. A `Stop`, or else an error, negated */
export function zstdStep(
  cpu: D,
  source: Uint8Array,
  it: Pinned<Encoder>,
  input: Bytes,
  behind: usize,
  output: Bytes,
  directive: EndDirective,
  done: Ref<[usize, usize]>,
): i32 {
  done.value = [0, 0];
  const error = it.error;
  if (error !== null) return 0 - error;
  const out = pinned(new Output(output, 0));
  let left: Bytes = input;
  let result: Stop | ThrownZstdDecoderErrorError;
  try {
    const lent = new Ref<Bytes>(left);
    let given: Stop;
    try {
      given = tryStep(cpu, source, it, lent, behind, out, directive);
    } finally {
      left = lent.value;
    }
    const result2: Stop = given;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownZstdDecoderErrorError)) {
    const stop = result as Stop;
    done.value = [input.length - left.length, out.position];
    return stop;
  }
  const error2 = result.error;
  it.error = error2;
  it.frame = null as StreamFrame | null;
  return 0 - error2;
}
