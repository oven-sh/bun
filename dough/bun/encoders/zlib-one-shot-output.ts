// Made by tools/from-rust/bun.sh.
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { reserveExactlyU8 } from "../rust/spare.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import { saturatingMulUsize } from "../rust/rare.ts";
import { FILL_LEN, PAGE_LEN } from "./constants.ts";
import { DeflateErrorErrorKind } from "./records.ts";
import { OneShotOutputOutputKind } from "./records-2.ts";
import { Sink, ThrownDeflateErrorError } from "./records-3.ts";
import { getLimitOfOneShotOutputOutput, getValueOfOneShotOutputOutput } from "./members.ts";
import { copyPrefix_U8 } from "./deflate.ts";

export function sinkBytes(cpu: D, sink: Pinned<Sink>): Bytes {
  const x = sink.output;
  if (x.kind === OneShotOutputOutputKind.Slice) return getValueOfOneShotOutputOutput(cpu, sink.output);
  const vec = x.vec;
  return sink.start <= vec.length ? vec.room.subarray(sink.start, vec.length) : NOTHING;
}

export function sinkMakeRoom(cpu: D, sink: Pinned<Sink>, len: usize): void {
  const x = sink.output;
  if (!(x.kind === OneShotOutputOutputKind.Slice && len <= getValueOfOneShotOutputOutput(cpu, sink.output).length)) {
    done2: {
      if (x.kind === OneShotOutputOutputKind.Vec) {
        const vec = x.vec;
        if (len <= getLimitOfOneShotOutputOutput(cpu, sink.output)) {
          const needed = sink.start + len;
          const most = saturatingAddUsize(sink.start, getLimitOfOneShotOutputOutput(cpu, sink.output));
          if (needed > vec.room.length) {
            const capacity = Math.max(Math.min(saturatingMulUsize(vec.room.length, 2), most), needed);
            reserveExactlyU8(vec, capacity - vec.length);
            if (true === null) {
              throw new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.Alloc });
            }
          }
          break done2;
        }
      }
      throw new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.InsufficientSpace });
    }
  }
}

export function sinkBytesUpTo(cpu: D, sink: Pinned<Sink>, len: usize): Bytes {
  sinkMakeRoom(cpu, sink, len);
  const x = sink.output;
  if (x.kind === OneShotOutputOutputKind.Vec) {
    const vec = x.vec;
    const end = sink.start + len;
    const added = Math.max(end - vec.length, 0);
    const all = vec.room.subarray(vec.length);
    const count = Math.min(all.length, added);
    for (let i = 0; i < count; i += PAGE_LEN) {
      all[i] = 0;
    }
    while (vec.length < end) {
      vec.resize(Math.min(end, vec.length + FILL_LEN), 0);
    }
  }
  const all = sinkBytes(cpu, sink);
  if (!(len <= all.length)) {
    throw new ThrownDeflateErrorError({ kind: DeflateErrorErrorKind.InsufficientSpace });
  }
  return all.subarray(0, len);
}

export function sinkWrite(cpu: D, sink: Pinned<Sink>, at: usize, bytes: Uint8Array): void {
  sinkMakeRoom(cpu, sink, at + bytes.length);
  const all = sinkBytes(cpu, sink);
  const copied = copyPrefix_U8(cpu, at <= all.length ? all.subarray(at) : NOTHING, bytes);
  const x = sink.output;
  if (x.kind === OneShotOutputOutputKind.Vec) {
    const vec = x.vec;
    vec.add(bytes.subarray(copied));
  }
}

export function sinkFinish(cpu: D, sink: Pinned<Sink>, written: usize): void {
  const x = sink.output;
  if (x.kind === OneShotOutputOutputKind.Vec) {
    const vec = x.vec;
    vec.truncate(sink.start + written);
    return;
  }
}
