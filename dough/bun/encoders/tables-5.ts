// Made by tools/from-rust/bun.sh.
import "./tables-4.ts";
import { u64 } from "dough";
import { bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { filledFew } from "../rust/vec.ts";
import { bitWidthU32 } from "../rust/integers.ts";
import { CODE_EMPTY, REPEAT_PREVIOUS_CODE_LENGTH, REPEAT_ZERO_CODE_LENGTH } from "./constants.ts";
import { Alphabet } from "./records.ts";
import { LengthCode } from "./records-2.ts";
import { ALPHABET_LITERALS, BLOCK_LENGTH_CODES_TABLE, HISTOGRAM_DISTANCE_SYMBOLS, MISSING_TABLE } from "./tables.ts";
import { ALPHABET_COMMANDS } from "./tables-2.ts";
import { lengthCodes_26 } from "./brotli-format.ts";

export function BLOCK_LENGTH_CODES(): Lasting<LengthCode[]> {
  "use inline";
  return madeBLOCK_LENGTH_CODES ?? makeBLOCK_LENGTH_CODES();
}

let madeBLOCK_LENGTH_CODES: ForAll<Lasting<LengthCode[]> | null> = null;
function makeBLOCK_LENGTH_CODES(): Lasting<LengthCode[]> {
  "use cold";
  return (madeBLOCK_LENGTH_CODES = lengthCodes_26(1, BLOCK_LENGTH_CODES_TABLE()));
}

/** What to prepend the codes to. */
export function TOKENS_ROOM(): Lasting<u64[]> {
  "use inline";
  return madeTOKENS_ROOM ?? makeTOKENS_ROOM();
}

let madeTOKENS_ROOM: ForAll<Lasting<u64[]> | null> = null;
function makeTOKENS_ROOM(): Lasting<u64[]> {
  "use cold";
  return (madeTOKENS_ROOM = ((): Lasting<u64[]> => {
    const room: Lasting<u64[]> = filledFew<u64>(32, CODE_EMPTY);
    const previous = REPEAT_PREVIOUS_CODE_LENGTH as u8;
    const zero = REPEAT_ZERO_CODE_LENGTH as u8;
    room[previous] = 0n | u64((previous - 14) >>> 0);
    room[zero] = 0n | u64((zero - 14) >>> 0);
    return room;
  })());
}

/** All but the middle third. */
export function BARRED(): Lasting<i32[]> {
  "use inline";
  return madeBARRED ?? makeBARRED();
}

let madeBARRED: ForAll<Lasting<i32[]> | null> = null;
function makeBARRED(): Lasting<i32[]> {
  "use cold";
  return (madeBARRED = [
    0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff,
    0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x7fffffff, 0x7fffffff,
    0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff, 0x7fffffff,
    0x7fffffff, 0x7fffffff, 0x7fffffff,
  ]);
}

export function MISSING(): Bytes {
  "use inline";
  return madeMISSING ?? makeMISSING();
}

let madeMISSING: ForAll<Bytes | null> = null;
function makeMISSING(): Bytes {
  "use cold";
  return (madeMISSING = MISSING_TABLE());
}

export function REVERSED(): Bytes {
  "use inline";
  return madeREVERSED ?? makeREVERSED();
}

let madeREVERSED: ForAll<Bytes | null> = null;
function makeREVERSED(): Bytes {
  "use cold";
  return (madeREVERSED = bytesOf(
    "\u0000\x80@\xc0 \xa0`\xe0\u0010\x90P\xd00\xb0p\xf0\b\x88H\xc8(\xa8h\xe8\u0018\x98X\xd88\xb8x\xf8\u0004\x84D\xc4$\xa4d\xe4\u0014\x94T\xd44\xb4t\xf4\f\x8cL\xcc,\xacl\xec\u001c\x9c\\\xdc<\xbc|\xfc\u0002\x82B\xc2\"\xa2b\xe2\u0012\x92R\xd22\xb2r\xf2\n\x8aJ\xca*\xaaj\xea\u001a\x9aZ\xda:\xbaz\xfa\u0006\x86F\xc6&\xa6f\xe6\u0016\x96V\xd66\xb6v\xf6\u000e\x8eN\xce.\xaen\xee\u001e\x9e^\xde>\xbe~\xfe\u0001\x81A\xc1!\xa1a\xe1\u0011\x91Q\xd11\xb1q\xf1\t\x89I\xc9)\xa9i\xe9\u0019\x99Y\xd99\xb9y\xf9\u0005\x85E\xc5%\xa5e\xe5\u0015\x95U\xd55\xb5u\xf5\r\x8dM\xcd-\xadm\xed\u001d\x9d]\xdd=\xbd}\xfd\u0003\x83C\xc3#\xa3c\xe3\u0013\x93S\xd33\xb3s\xf3\u000b\x8bK\xcb+\xabk\xeb\u001b\x9b[\xdb;\xbb{\xfb\u0007\x87G\xc7'\xa7g\xe7\u0017\x97W\xd77\xb7w\xf7\u000f\x8fO\xcf/\xafo\xef\u001f\x9f_\xdf?\xbf\x7f\xff",
  ));
}

export const ONE_CODE_EACH: usize = ((): usize => {
  const size = HISTOGRAM_DISTANCE_SYMBOLS >>> 0;
  return ALPHABET_LITERALS.size + 10 + (ALPHABET_COMMANDS.size + 10) + (new Alphabet(size, bitWidthU32((size - 1) >>> 0)).size + 10);
})();
