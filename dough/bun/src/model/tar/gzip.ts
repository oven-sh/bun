"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Inflating, takeWindow } from "../../../rust/zlib.ts";
import { load32 } from "dough";
import { ThrownTarErrorError } from "../../tar/error.ts";
import { type Decoder, Progress } from "../../tar/gzip.ts";

export function inflating(it: Pinned<Decoder>): Inflating {
  return it.inflater.first;
}

/** Most are short, and say so at their end. */
export function decode(
  it: Pinned<Decoder>,
  input: Bytes,
  eof: boolean,
  out: Pinned<Buf>,
  limit: usize,
): [usize, Progress] | ThrownTarErrorError {
  if (out.room.length === 0) takeWindow(inflating(it), out);
  const bytes = input.length >= 4 ? (eof && out.room.length === 0 ? input.subarray(input.length - 4) : null) : null;
  const likely = bytes !== null ? Math.min(limit, load32(bytes, 0) + 1) : limit;
  out.reserveExactly(Math.max(likely - out.length, 0));
  const all = it.decode(input, eof, out, likely);
  if (all instanceof ThrownTarErrorError) return all;
  if (all[1] === Progress.OutputFull) {
    const used = all[0];
    if (likely < limit) {
      const decode2 = it.decode(input.subarray(used), eof, out, limit);
      if (decode2 instanceof ThrownTarErrorError) return decode2;
      return [used + decode2[0], decode2[1]];
    }
  }
  return all;
}
