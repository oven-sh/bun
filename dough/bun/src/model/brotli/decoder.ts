"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { Expanding, expandInto, hasMoreExpanded, newExpanding, readByExpanding } from "../../../rust/zlib.ts";
import { DecodeStatus } from "../../brotli/decoder/index.ts";
import { DecodeError, ThrownErrorDecodeError } from "../../brotli/error.ts";

export function decoderDefault(): Expanding {
  return newExpanding(true);
}

export function decoderHasMoreOutput(self: Expanding): boolean {
  return hasMoreExpanded(self);
}

export function decoderDecompressAppending(self: Ref<Expanding>, input: Ref<Bytes>, out: Pinned<Buf>, most: usize): DecodeStatus {
  const status = expandInto(self.value, input.value, out, most - out.length);
  input.value = input.value.subarray(readByExpanding(self.value));
  switch (status) {
    case 0:
      return DecodeStatus.NeedsInput;
    case 1:
      return DecodeStatus.NeedsOutput;
    case 2:
      return DecodeStatus.Finished;
    default:
      throw new ThrownErrorDecodeError(DecodeError.Reserved);
  }
}
