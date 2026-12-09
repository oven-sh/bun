"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { saturatingAddUsize } from "../../../rust/formatting.ts";
import { Expanding, expandInto, newExpanding, problemOfExpanding, readByExpanding } from "../../../rust/zlib.ts";
import { ThrownZstdDecoderErrorError, type ZstdDecoderErrorError } from "../../zstd/decoder/error.ts";
import { Status } from "../../zstd/decoder/stream.ts";

export function newDecoder(): Expanding {
  return newExpanding(false);
}

export function decoderResetSession(self: Ref<Expanding>): void {
  self.value = newDecoder();
}

export function decoderStepGrowing(
  self: Ref<Expanding>,
  input: Bytes,
  out: Pinned<Buf>,
  most: usize,
): [usize, Status | ThrownZstdDecoderErrorError] {
  const end = saturatingAddUsize(out.length, most);
  let read: usize = 0;
  for (;;) {
    const status = expandInto(self.value, input.subarray(read), out, end - out.length);
    const more = readByExpanding(self.value);
    read += more;
    switch (status) {
      case 1:
        if (out.length < end) break;
        return [read, Status.Pending];
      case 0:
        return [read, Status.Pending];
      case 2:
        return [read, Status.Complete];
      default:
        return [read, new ThrownZstdDecoderErrorError(problemOfExpanding(self.value) as ZstdDecoderErrorError)];
    }
  }
}
