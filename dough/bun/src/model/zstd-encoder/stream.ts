"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { Shrinking, newShrinking, pledgeToShrinking, readByShrinking, shrinkInto, tuneShrinking } from "../../../rust/zlib.ts";
import { int, u64 } from "dough";
import type { Output } from "../zstd-decoder/output.ts";
import { ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "../../zstd/decoder/error.ts";
import { Status } from "../../zstd/decoder/stream.ts";
import type { EndDirective } from "../../zstd/encoder/stream.ts";

export function newEncoder(level: i32): Shrinking {
  return newShrinking(level);
}

export function encoderSetPledgedLen(self: Ref<Shrinking>, len: u64 | null): void {
  "use inline";
  pledgeToShrinking(self.value, len !== null ? int(len) : -1);
}

export function encoderSetParameter(self: Ref<Shrinking>, key: u32, value: i32): void {
  "use inline";
  if (!tuneShrinking(self.value, key, value)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.ParameterOutOfBound);
}

export function encoderStep(
  self: Ref<Shrinking>,
  input: Bytes,
  out: Pinned<Output>,
  directive: EndDirective,
): [usize, Status | ThrownZstdDecoderErrorError] {
  const shrinkInto2 = shrinkInto(self.value, input, out.first, out.second, directive);
  const status: Status | ThrownZstdDecoderErrorError =
    shrinkInto2 === 0
      ? Status.Pending
      : shrinkInto2 === 1
        ? Status.Complete
        : new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.SrcSizeWrong);
  return [readByShrinking(self.value), status];
}
