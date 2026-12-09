"use on demand";
import { type Bytes, bytesOf, startsWithText } from "../../../../rust/bytes.ts";
import { saturatingAddU32 } from "../../../../rust/integers.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { latin1 } from "dough";
import { firstNonAscii } from "../immutable.ts";
import { type Utf8Chunk, Utf8Chunks } from "../../../model/core/str/lossy.ts";

/** Converts between the two, for offsets where a character starts. Costs nothing for ASCII. */
export class Utf16OffsetTable implements Value {
  constructor(
    /**
     * For each character that takes a different number of units in the two encodings: the offset
     * after it in bytes, and by how much the offsets differ from there on.
     */
    readonly shifts: Pinned<Vec<[u32, u32]>>,
  ) {}

  /**
   * For a side that does not have the byte order mark that `text` may start with: what is in it
   * is at 0 there.
   */
  static withoutBom(text: Bytes): Utf16OffsetTable {
    "use inline";
    return Utf16OffsetTable.from(text, startsWithText(text, "\xef\xbb\xbf") ? 3 : 0);
  }

  static from(text: Bytes, bom: u32): Utf16OffsetTable {
    const shifts = pinned(new Vec<[u32, u32]>());
    const first = firstNonAscii(text);
    if (first === null) return new Utf16OffsetTable(shifts);
    let at: usize = first;
    let shift: u32 = 0;
    if (bom > 0) {
      at = bom;
      shift = bom;
      shifts.push([bom, bom]);
    }
    const rest = text.subarray(at);
    const passes = (bytes: usize, units: usize): void => {
      at += bytes;
      if (bytes !== units) {
        shift = (shift + ((bytes - units) >>> 0)) >>> 0;
        shifts.push([at >>> 0, shift]);
        return;
      }
    };
    const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(rest);
    for (let chunk: Utf8Chunk | null = iterator.next(); chunk !== null; chunk = iterator.next()) {
      let valid = bytesOf(latin1(chunk.valid));
      while (valid.length > 0) {
        const byte = valid[0];
        let bytes: usize;
        let units: usize;
        if (byte >= 240) {
          bytes = 4;
          units = 2;
        } else if (byte >= 224) {
          bytes = 3;
          units = 1;
        } else if (byte >= 192) {
          bytes = 2;
          units = 1;
        } else {
          bytes = 1;
          units = 1;
        }
        passes(bytes, units);
        valid = valid.subarray(bytes);
      }
      // As `TextDecoder` reads it: one U+FFFD for the start of a sequence that does not go on.
      if (chunk.invalid.length !== 0) passes(chunk.invalid.length, 1);
    }
    return new Utf16OffsetTable(shifts);
  }

  toUtf16(offset: u32): u32 {
    "use inline";
    if (this.shifts.length === 0) return offset;
    // Before the first of them, or in it.
    const after = partitionPoint(this.shifts.room, 0, this.shifts.length, it => it[0] <= offset);
    if (after === 0) return Math.min(offset, (this.shifts.room[0][0] - this.shifts.room[0][1]) >>> 0);
    return (offset - this.shifts.room[after - 1][1]) >>> 0;
  }

  toBytes(units: u32): u32 {
    const after = partitionPoint(this.shifts.room, 0, this.shifts.length, it => (it[0] - it[1]) >>> 0 <= units);
    if (after === 0) return units;
    return saturatingAddU32(units, this.shifts.room[after - 1][1]);
  }
}
