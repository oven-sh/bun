"use on demand";
import { type Bytes, bytesOf, cut, isSame } from "../../rust/bytes.ts";
import { castSignedU8 } from "../../rust/integers.ts";
import { ch, i64, u64, wrapI64, wrapU64 } from "dough";
import { immutableIndexOfNotChar, trimLeadingChar } from "../bun-core/string/immutable.ts";
import { unsignedSum } from "../model/tar/header.ts";
import { parseField } from "./num.ts";

export const BLOCK_SIZE: usize = 0x200;

/** How many bytes fill the last block up behind `size` bytes. */
export function paddingFor(size: u64): u64 {
  "use inline";
  return wrapU64(0n - size) % u64(BLOCK_SIZE);
}

export const NAME: [usize, usize] = [0, 100];
export const MODE: [usize, usize] = [100, 108];
export const UID: [usize, usize] = [108, 116];
export const GID: [usize, usize] = [116, 124];
export const SIZE: [usize, usize] = [124, 136];
export const MTIME: [usize, usize] = [136, 148];
export const CHECKSUM: [usize, usize] = [148, 156];
export const TYPEFLAG: usize = 156;
const LINKNAME: [usize, usize] = [157, 0x101];

/** `magic` and `version` together. */
export const HEADER_MAGIC: [usize, usize] = [0x101, 265];

export const DEVMAJOR: [usize, usize] = [329, 337];
export const DEVMINOR: [usize, usize] = [337, 345];
export const PREFIX: [usize, usize] = [345, 500];
export const USTAR_MAGIC: Bytes = bytesOf("ustar\u000000");

export function name(h: Bytes): Bytes {
  return cut(h, NAME[0], NAME[1]);
}

export function mode(h: Bytes): i64 {
  "use inline";
  return parseField(cut(h, MODE[0], MODE[1]));
}

export function size(h: Bytes): i64 {
  "use inline";
  return parseField(cut(h, SIZE[0], SIZE[1]));
}

export function mtime(h: Bytes): i64 {
  "use inline";
  return parseField(cut(h, MTIME[0], MTIME[1]));
}

export function typeflag(h: Bytes): u8 {
  return h[TYPEFLAG];
}

export function linkname(h: Bytes): Bytes {
  return cut(h, LINKNAME[0], LINKNAME[1]);
}

export function magic(h: Bytes): Bytes {
  return cut(h, HEADER_MAGIC[0], HEADER_MAGIC[1]);
}

export function prefix(h: Bytes): Bytes {
  return cut(h, PREFIX[0], PREFIX[1]);
}

export const GNU_MAGIC: Bytes = bytesOf("ustar  \u0000");
export const SPARSE_NUMBER_SIZE: usize = 12;
const SPARSE: [usize, usize] = [386, 482];
const IS_EXTENDED: usize = 482;
const REAL_SIZE: [usize, usize] = [483, 495];

/** A block of 21 more sparse entries. */
const EXTENSION_SPARSE: [usize, usize] = [0, 504];

const EXTENSION_IS_EXTENDED: usize = 504;

export function sparse(h: Bytes): Bytes {
  return cut(h, SPARSE[0], SPARSE[1]);
}

export function isExtended(h: Bytes): boolean {
  return h[IS_EXTENDED] !== 0;
}

export function realSize(h: Bytes): Bytes {
  return cut(h, REAL_SIZE[0], REAL_SIZE[1]);
}

export function extensionSparse(h: Bytes): Bytes {
  return cut(h, EXTENSION_SPARSE[0], EXTENSION_SPARSE[1]);
}

export function extensionIsExtended(h: Bytes): boolean {
  return h[EXTENSION_IS_EXTENDED] !== 0;
}

export function headerIsNull(h: Bytes): boolean {
  "use inline";
  return immutableIndexOfNotChar(h, 0) === null;
}

/** Old BSD, Solaris and HP-UX tars summed signed bytes, so either sum is accepted. */
export function checksumOk(h: Bytes): boolean {
  const field = cut(h, CHECKSUM[0], CHECKSUM[1]);
  let found: boolean = true;
  for (const item of field) {
    let holds: boolean;
    switch (item) {
      case 32:
      case 0:
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  if (!found) return false;
  const expected = parseField(field);
  const unsigned = unsignedSum(h);
  if (expected === unsigned) return true;
  let count = 0;
  for (const item of h) {
    if (!(castSignedU8(item) < 0)) continue;
    count++;
  }
  const negative = i64(count);
  return expected === wrapI64(unsigned - negative * 0x100n);
}

function numberFieldLooksValid(field: Bytes): boolean {
  "use inline";
  // Base-256, or empty.
  return (field.length > 0 && (field[0] === 128 || field[0] === 255 || field[0] === 0)) || isOctal(field);
}

/** Digits between padding, and nothing else. */
export function isOctal(field: Bytes): boolean {
  const all = trimLeadingChar(field, ch(" "));
  let found: boolean = true;
  let skips = true;
  for (const item of all) {
    let holds: boolean;
    switch (item) {
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (skips && holds) continue;
    skips = false;
    if (!(item === 32 || item === 0)) {
      found = false;
      break;
    }
  }
  return found;
}

export function hasMagic(h: Bytes): boolean {
  "use inline";
  return isSame(magic(h), USTAR_MAGIC) || isSame(magic(h), GNU_MAGIC);
}

/** Whether every field that can be checked holds what a header would. */
export function isPlausible(h: Bytes): boolean {
  let holds = checksumOk(h);
  if (holds) {
    switch (typeflag(h)) {
      case 0:
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
      case 65:
      case 66:
      case 67:
      case 68:
      case 69:
      case 70:
      case 71:
      case 72:
      case 73:
      case 74:
      case 75:
      case 76:
      case 77:
      case 78:
      case 79:
      case 80:
      case 81:
      case 82:
      case 83:
      case 84:
      case 85:
      case 86:
      case 87:
      case 88:
      case 89:
      case 90:
      case 97:
      case 98:
      case 99:
      case 100:
      case 101:
      case 102:
      case 103:
      case 104:
      case 105:
      case 106:
      case 107:
      case 108:
      case 109:
      case 110:
      case 111:
      case 112:
      case 113:
      case 114:
      case 115:
      case 116:
      case 117:
      case 118:
      case 119:
      case 120:
      case 121:
      case 122:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  if (!holds) return false;
  const all: Lasting<Bytes[]> = [
    cut(h, MODE[0], MODE[1]),
    cut(h, UID[0], UID[1]),
    cut(h, GID[0], GID[1]),
    cut(h, MTIME[0], MTIME[1]),
    cut(h, SIZE[0], SIZE[1]),
    cut(h, DEVMAJOR[0], DEVMAJOR[1]),
    cut(h, DEVMINOR[0], DEVMINOR[1]),
  ];
  return all.every(x => numberFieldLooksValid(x));
}
