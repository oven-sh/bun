"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { Shrinking } from "../../rust/zlib.ts";
import type { Output } from "./zstd-decoder/output.ts";
import { encoderStep, newEncoder } from "./zstd-encoder/stream.ts";
import { ThrownZstdDecoderErrorError } from "../zstd/decoder/error.ts";
import { EndDirective } from "../zstd/encoder/stream.ts";

export function compress(bytes: Bytes, out: Pinned<Output>, level: i32): void {
  let encoder: Shrinking = newEncoder(level);
  const ref = new Ref<Shrinking>(encoder);
  const result = encoderStep(ref, bytes, out, EndDirective.End);
  encoder = ref.value;
  const result2 = result[1];
  if (result2 instanceof ThrownZstdDecoderErrorError) throw result2;
}
