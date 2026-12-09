"use on demand";
import { type Bytes, isSame } from "../../rust/bytes.ts";
import type { SliceOf } from "../../rust/vec.ts";

/** The initial value of `SETTINGS_HEADER_TABLE_SIZE` (RFC 9113 §6.5.2). */
export const DEFAULT_TABLE_SIZE: usize = 0x1000;

/** Of a name and its value together, for a `Decoder`. */
export const MAX_FIELD_LEN: usize = 0x10000;

/** `a == b` without a call for what is short. */
export function equal(a: Bytes, b: Bytes): boolean {
  "use inline";
  let holds = a.length === b.length;
  if (holds) {
    switch (a.length) {
      case 0:
        holds = true;
        break;
      case 1:
        holds = endsEqual(a, b);
        break;
      case 2:
      case 3:
        holds = endsEqual_2(a, b);
        break;
      case 4:
      case 5:
      case 6:
      case 7:
        holds = endsEqual_4(a, b);
        break;
      case 8:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13:
      case 14:
      case 15:
        holds = endsEqual_8(a, b);
        break;
      case 16:
      case 17:
      case 18:
      case 19:
      case 20:
      case 21:
      case 22:
      case 23:
      case 24:
      case 25:
      case 26:
      case 27:
      case 28:
      case 29:
      case 30:
      case 31:
      case 32:
        holds = endsEqual_16(a, b);
        break;
      default:
        holds = isSame(a, b);
    }
  }
  return holds;
}

function endsEqual(a: Bytes, b: Bytes): boolean {
  "use inline";
  const bytes = a.length >= 1 ? a.subarray(0, 1) : null;
  const bytes2 = b.length >= 1 ? b.subarray(0, 1) : null;
  if (!(bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2))) return false;
  const bytes3 = a.length >= 1 ? a.subarray(a.length - 1) : null;
  const bytes4 = b.length >= 1 ? b.subarray(b.length - 1) : null;
  return bytes3 === null || bytes4 === null ? bytes3 === null && bytes4 === null : isSame(bytes3, bytes4);
}

function endsEqual_16(a: Bytes, b: Bytes): boolean {
  "use inline";
  const bytes = a.length >= 16 ? a.subarray(0, 16) : null;
  const bytes2 = b.length >= 16 ? b.subarray(0, 16) : null;
  if (!(bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2))) return false;
  const bytes3 = a.length >= 16 ? a.subarray(a.length - 16) : null;
  const bytes4 = b.length >= 16 ? b.subarray(b.length - 16) : null;
  return bytes3 === null || bytes4 === null ? bytes3 === null && bytes4 === null : isSame(bytes3, bytes4);
}

function endsEqual_2(a: Bytes, b: Bytes): boolean {
  "use inline";
  const bytes = a.length >= 2 ? a.subarray(0, 2) : null;
  const bytes2 = b.length >= 2 ? b.subarray(0, 2) : null;
  if (!(bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2))) return false;
  const bytes3 = a.length >= 2 ? a.subarray(a.length - 2) : null;
  const bytes4 = b.length >= 2 ? b.subarray(b.length - 2) : null;
  return bytes3 === null || bytes4 === null ? bytes3 === null && bytes4 === null : isSame(bytes3, bytes4);
}

function endsEqual_4(a: Bytes, b: Bytes): boolean {
  "use inline";
  const bytes = a.length >= 4 ? a.subarray(0, 4) : null;
  const bytes2 = b.length >= 4 ? b.subarray(0, 4) : null;
  if (!(bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2))) return false;
  const bytes3 = a.length >= 4 ? a.subarray(a.length - 4) : null;
  const bytes4 = b.length >= 4 ? b.subarray(b.length - 4) : null;
  return bytes3 === null || bytes4 === null ? bytes3 === null && bytes4 === null : isSame(bytes3, bytes4);
}

function endsEqual_8(a: Bytes, b: Bytes): boolean {
  "use inline";
  const bytes = a.length >= 8 ? a.subarray(0, 8) : null;
  const bytes2 = b.length >= 8 ? b.subarray(0, 8) : null;
  if (!(bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2))) return false;
  const bytes3 = a.length >= 8 ? a.subarray(a.length - 8) : null;
  const bytes4 = b.length >= 8 ? b.subarray(b.length - 8) : null;
  return bytes3 === null || bytes4 === null ? bytes3 === null && bytes4 === null : isSame(bytes3, bytes4);
}

/** `table[index % N]`, which the compiler knows to be in bounds. */
export function wrapped<KIND extends Exact<number>, U extends SliceOf<V>, V>(table: U, index: usize, kind: KIND): V {
  return table[index % kind];
}

// From src/hpack/lib.rs:
// HPACK, the header compression of HTTP/2 (RFC 7541). Parts derive from ls-hpack (LICENSE.md).
