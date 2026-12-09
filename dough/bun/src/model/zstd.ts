"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { pinned } from "../../rust/vec.ts";
import { expandAfter, expandInto, newExpanding, readByExpanding, unzstd } from "../../rust/zlib.ts";
import { ThrownZstdError, ZstdError } from "../zstd/index.ts";
import { declaredSize } from "../../zstd/decoder.ts";

const MAX_PREALLOCATE_SIZE = 16 << 20;

export function decompressAllocWithPrefix(src: Bytes, prefix: Bytes): Buf {
  const size = declaredSize(src);
  if (size < 0 || size > MAX_PREALLOCATE_SIZE) throw new ThrownZstdError(ZstdError.InvalidZstdData);
  const stream = newExpanding(false);
  const out = pinned(new Buf());
  out.reserveExactly(size);
  let rest = src;
  expandAfter(stream, prefix);
  for (;;) {
    const halt = expandInto(stream, rest, out, size - out.length);
    if (halt === 2) return out.moved();
    if (halt !== 1 || out.length === size) throw new ThrownZstdError(ZstdError.DecompressionFailed);
    rest = rest.subarray(readByExpanding(stream));
  }
}

export function decompressAlloc(src: Bytes): Buf {
  "use inline";
  const buf = unzstd(src);
  if (buf === null) throw new ThrownZstdError(ZstdError.InvalidZstdData);
  return buf.moved();
}
