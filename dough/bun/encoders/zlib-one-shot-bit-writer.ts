// Made by tools/from-rust/bun.sh.
import { store64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { pinned } from "../rust/vec.ts";
import { divCeil, wrappingShrU64 } from "../rust/integers.ts";
import { BitWriterBitWriter, BorrowedBufU8, DeflateBits } from "./records.ts";

/** Where the bytes end once `bits` more are written. */
export function bitWriterBitWriterEndAfter(cpu: D, bitWriterBitWriter: BitWriterBitWriter, bits: u32): usize {
  return bitWriterBitWriter.position + divCeil((bitWriterBitWriter.count + bits) >>> 0, 8);
}

/** After a flush, and does one. */
export function bitWriterBitWriterLend_Fn(
  cpu: D,
  bitWriterBitWriter: Ref<BitWriterBitWriter>,
  output: Bytes,
  write: (a: Pinned<BorrowedBufU8>, b: Ref<DeflateBits>) => boolean,
): boolean {
  const room = pinned(
    new BorrowedBufU8(bitWriterBitWriter.value.position <= output.length ? output.subarray(bitWriterBitWriter.value.position) : NOTHING, 0),
  );
  let bits: DeflateBits = new DeflateBits(bitWriterBitWriter.value.buffer, bitWriterBitWriter.value.count);
  const lent = new Ref<DeflateBits>(bits);
  const result = write(room, lent);
  bits = lent.value;
  bitWriterBitWriter.value = bitWriterBitWriter.value.withPosition(bitWriterBitWriter.value.position + room.filled);
  bitWriterBitWriter.value = bitWriterBitWriter.value.withBuffer(bits.value);
  bitWriterBitWriter.value = bitWriterBitWriter.value.withCount(bits.count >>> 0);
  const rest: Bytes | null = bitWriterBitWriter.value.position <= output.length ? output.subarray(bitWriterBitWriter.value.position) : null;
  const to: Bytes | null = rest !== null ? (rest.length >= 8 ? rest.subarray(0, 8) : null) : null;
  if (to !== null) store64(to, 0, bitWriterBitWriter.value.buffer);
  bitWriterBitWriter.value = bitWriterBitWriter.value.withBuffer(
    wrappingShrU64(bitWriterBitWriter.value.buffer, (bitWriterBitWriter.value.count & 0xfffffff8) >>> 0),
  );
  bitWriterBitWriter.value = bitWriterBitWriter.value.withPosition(
    bitWriterBitWriter.value.position + (0 + Math.trunc(bitWriterBitWriter.value.count / 8)),
  );
  bitWriterBitWriter.value = bitWriterBitWriter.value.withCount(bitWriterBitWriter.value.count % 8);
  return result;
}
