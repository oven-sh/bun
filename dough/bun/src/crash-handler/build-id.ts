"use on demand";
import { repeated, zeros } from "../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../rust/bytes.ts";
import { ch, load64, store64, u64 } from "dough";
import { note } from "../model/crash-handler/build-id.ts";

const ID_OFFSET: usize = 16;

/** `--aot-program-file`: the name of the program in the file. */
const NAME_OF_PROGRAM_FILE: Lasting<u64[]> = [0n, 0n];

export function setNameOfProgramFile(id: Bytes): void {
  const count = Math.trunc(16 / 8);
  const count2 = Math.min(2, count);
  for (let i = 0; i < count2; i++) {
    const bytes = id.subarray(i * 8, (i + 1) * 8);
    const given = load64(bytes, 0);
    NAME_OF_PROGRAM_FILE[i] = given;
  }
}

/** `null` in an executable that holds no compiled program. */
export function buildId(): Bytes | null {
  const id = zeros(16);
  id.set(note().subarray(ID_OFFSET, 32));
  if (isSame(id, zeros(16))) {
    const count = Math.trunc(16 / 8);
    const count2 = Math.min(2, count);
    for (let i = 0; i < count2; i++) {
      const bytes = id.subarray(i * 8, (i + 1) * 8);
      store64(bytes, 0, NAME_OF_PROGRAM_FILE[i]);
    }
  }
  return !isSame(id, zeros(16)) ? kept(id) : null;
}

/** The build ID as a UUID: the debug ID that ties an external source map to this executable. */
export function writeUuid(id: Bytes): Bytes {
  const digits = writeHexadecimal(id);
  const text = repeated(ch("-"), 36);
  const all: Lasting<[[usize, usize], usize][]> = [
    [[0, 8], 0],
    [[8, 12], 9],
    [[12, 16], 14],
    [[16, 20], 19],
    [[20, 32], 24],
  ];
  for (const [group, start] of all) text.set(digits.subarray(group[0], group[1]), start);
  return kept(text);
}

export function writeHexadecimal(id: Bytes): Bytes {
  const text = repeated(ch("0"), 32);
  const count = Math.trunc(32 / 2);
  const count2 = Math.min(id.length, count);
  for (let i = 0; i < count2; i++) {
    const byte = id[i];
    const digits = text.subarray(i * 2, (i + 1) * 2);
    digits[0] = "0123456789abcdef".charCodeAt(byte >> 4);
    digits[1] = "0123456789abcdef".charCodeAt(byte & 15);
  }
  return kept(text);
}
