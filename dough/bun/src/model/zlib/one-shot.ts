"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { addDeflated, deflateAtOnce } from "../../../rust/zlib.ts";
import { Written } from "../../bun-core/round-trip.ts";
import { ErrorKind, ThrownDeflateErrorError } from "../../deflate/error.ts";
import type { Container } from "../../zlib/deflate/index.ts";
import type { Level } from "../../zlib/one-shot/index.ts";
import { type Output, OutputKind } from "../../zlib/one-shot/output.ts";

export function compressorWrite(input: Bytes, container: Container, level: Level, output: Output, extent: Written): usize {
  const all = deflateAtOnce(input, container, level, extent === Written.Whole);
  switch (output.kind) {
    case OutputKind.Slice: {
      const room = output.value;
      if (all.length > room.length) throw new ThrownDeflateErrorError({ kind: ErrorKind.InsufficientSpace });
      room.set(all);
      break;
    }
    case OutputKind.Vec: {
      const limit = output.limit;
      if (all.length > limit) throw new ThrownDeflateErrorError({ kind: ErrorKind.InsufficientSpace });
      addDeflated(output.vec, all);
      break;
    }
  }
  return all.length;
}

export function compressToVec(input: Bytes, container: Container, level: Level): Buf {
  return Buf.of(deflateAtOnce(input, container, level, true));
}
