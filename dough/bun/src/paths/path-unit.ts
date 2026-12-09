"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { commonPrefixLength, countSlashes, indexOfUntidySlash, lastIndexOfSlash } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { ch } from "dough";
import { type CodeUnits, CodeUnitsKind } from "../bun-core/index.ts";
import { tryWriteUtf16AsWtf8 } from "../bun-core/string/immutable.ts";
import { zStrFromRaw } from "../bun-core/util.ts";
import { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";

export function u8NUL(): 0 {
  return 0;
}

export function u8PATHMAX(): 4096 {
  return 4096;
}

export function zsliceFromRaw(ptr: Bytes | null, len: usize): Bytes {
  return zStrFromRaw(ptr, len);
}

export function maxLenFor<U>(from: U, units: (s: U) => CodeUnits): usize {
  "use inline";
  const codeUnits = units(from);
  if (codeUnits.kind === CodeUnitsKind.U8) {
    const codeUnitsFrom = codeUnits.value;
    return codeUnitsFrom.length;
  }
  const codeUnitsFrom = codeUnits.value;
  return 3 * codeUnitsFrom.length;
}

export function copyOrTranscode<U>(from: U, to: Bytes, units: (s: U) => CodeUnits): usize {
  "use inline";
  const codeUnits = units(from);
  if (codeUnits.kind === CodeUnitsKind.U8) {
    const codeUnitsFrom = codeUnits.value;
    const codeUnitsFromTo = codeUnitsFrom.length;
    to.set(codeUnitsFrom);
    return codeUnitsFromTo;
  }
  const codeUnitsFrom = codeUnits.value;
  const toBorrowedBuf = pinned(new BorrowedBuf<u8, Bytes>(to, 0));
  if (!tryWriteUtf16AsWtf8(codeUnitsFrom, toBorrowedBuf)) unreachable();
  return toBorrowedBuf.filled;
}

export function driveLen(path: Bytes): usize {
  if (path.length >= 2 && path[1] === ch(":")) return 2;
  if (path.length >= 3 && path[0] >= 194 && path[0] <= 223 && path[1] >= 128 && path[1] <= 191 && path[2] === ch(":")) return 3;
  if (
    (path.length >= 4 && path[0] === 224 && path[1] >= 160 && path[1] <= 191 && path[2] >= 128 && path[2] <= 191 && path[3] === ch(":")) ||
    (path.length >= 4 &&
      path[0] >= 225 &&
      path[0] <= 239 &&
      path[1] >= 128 &&
      path[1] <= 191 &&
      path[2] >= 128 &&
      path[2] <= 191 &&
      path[3] === ch(":"))
  )
    return 4;
  return 0;
}

export function PathUnitIndexOfUntidySlash(path: Bytes): usize | null {
  return indexOfUntidySlash(path);
}

export function PathUnitLastIndexOfSlash(path: Bytes): usize | null {
  return lastIndexOfSlash(path);
}

export function PathUnitCountSlashes(path: Bytes): usize {
  return countSlashes(path);
}

export function PathUnitCommonPrefixLength(a: Bytes, b: Bytes): usize {
  return commonPrefixLength(a, b);
}
