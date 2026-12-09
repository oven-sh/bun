// Made by tools/from-rust/bun.sh.
import { hasRoomFor } from "dough";
import { Ref } from "../../rust/core.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { reserveExactlyU8 } from "../../rust/spare.ts";
import { Buffered } from "./records.ts";
import { ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "./records-3.ts";
import { writeAt } from "./zstd-encoder-vec.ts";
import { splitOff_U8RangeToUsize } from "./zstd-model-core-slice.ts";

export function bufferedFill(cpu: D, source: Uint8Array, it: Pinned<Buffered>, input: Ref<Bytes>): void {
  const len = Math.min(input.value.length, it.target - it.filled);
  if (it.filled + len > it.buffer.room.length) {
    const capacity = it.filled + len <= 0x4000 ? Math.min(it.capacity, 0x4000) : it.capacity;
    if (!hasRoomFor(capacity)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
    reserveExactlyU8(it.buffer, capacity - it.buffer.length);
  }
  const from = source.length - input.value.length;
  const taken: Bytes = splitOff_U8RangeToUsize(cpu, input, [len, len]) ?? NOTHING;
  writeAt(cpu, it.buffer, it.filled, source.subarray(from, from + taken.length));
  it.filled += len;
}
