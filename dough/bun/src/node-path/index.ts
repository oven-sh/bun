"use on demand";
import { repeated, twoBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, lower } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { isSameInAnyCase } from "../../rust/highway.ts";
import { usizeOf } from "../../rust/integers.ts";
import { allFrom } from "../../rust/lists.ts";
import { bitOf, ch, i64, letters, wrapI64, wrapU64 } from "dough";
import { workingDirectoryInExecutable } from "../bun-core/global.ts";
import { CodeUnitsKind, u8FromU8, u8Units } from "../bun-core/index.ts";
import { lastIndexOfCharT } from "../bun-core/string/immutable.ts";
import { behaviorEq, u8Default, u8NePartialEq } from "../common/answers.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { FileSystem, withoutTrailingSep } from "../paths/index.ts";
import { eqAscii, u8AsU32, u8ISU16 } from "../paths/path-char.ts";
import { isSep } from "../paths/portable.ts";

function getCwd(buf: Bytes): Bytes {
  "use inline";
  return getCwdU8(buf);
}

/** Compares ASCII values case-insensitively, non-ASCII values are compared directly */
function eqlIgnoreCaseT(a: Bytes, b: Bytes): boolean {
  const codeUnits = u8Units(a);
  const units2 = u8Units(b);
  if (codeUnits.kind === CodeUnitsKind.U8 && units2.kind === CodeUnitsKind.U8) {
    const a = codeUnits.value;
    const b = units2.value;
    return isSameInAnyCase(a, b, true);
  }
  if (a.length !== b.length) return false;
  const count = Math.min(a.length, b.length);
  return allFrom(0, count, i => behaviorEq(toLowerT(a[i]), toLowerT(b[i])));
}

/** Lowers ASCII values, non-ASCII values are returned directly */
function toLowerT(aC: u8): u8 {
  "use inline";
  if (!u8ISU16()) return u8FromU8(lower(u8AsU32(aC)));
  if (u8AsU32(aC) < 128) return u8FromU8(lower(u8AsU32(aC)));
  return aC;
}

const CHAR_BACKWARD_SLASH: u8 = ch("\\");

const CHAR_COLON: u8 = ch(":");

const CHAR_DOT: u8 = ch(".");

const CHAR_FORWARD_SLASH: u8 = ch("/");

const CHAR_QUESTION_MARK: u8 = ch("?");

const CHAR_STR_BACKWARD_SLASH: Bytes = bytesOf("\\");

const CHAR_STR_FORWARD_SLASH: Bytes = bytesOf("/");

const CHAR_STR_DOT: Bytes = bytesOf(".");

/**
 * Helper: equal-length copy.
 * (Rust's borrow rules forbid `&mut [T]`/`&[T]` overlap, so memmove ⇒ memcpy.)
 */
function memmove(dst: Bytes, src: Bytes): void {
  dst.set(src);
}

/** Writes `.` to `buf`: `relative_*_t` index `buf` by the length that `resolve_*_t` returns. */
function writeDot(buf: Bytes): Bytes {
  "use inline";
  buf[0] = u8FromU8(CHAR_DOT);
  return buf.subarray(0, 1);
}

/**
 * Based on Node v21.6.1 private helper posixCwd:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1074
 */
function posixCwdT(buf: Bytes): Bytes {
  const cwd = getCwdT(buf);
  const len = cwd.length;
  if (len === 0) return cwd;
  // Converts Windows' backslash path separators to POSIX forward slashes
  // and truncates any drive indicator
  // Translated from the following JS code:
  //   const cwd = StringPrototypeReplace(process.cwd(), regexp, '/');
  // cwd already aliases buf, so mutate in place.
  // Translated from the following JS code:
  //   return StringPrototypeSlice(cwd, StringPrototypeIndexOf(cwd, '/'));
  // Account for the -1 case of String#slice in JS land
  // We're already on POSIX, no need for any transformations
  return cwd;
}

function workingDirectory(): Bytes {
  const directory = workingDirectoryInExecutable();
  if (directory !== null) return directory;
  return withoutTrailingSep(FileSystem.instance().getTopLevelDir());
}

function getCwdU8(buf: Bytes): Bytes {
  "use inline";
  const cachedCwd = workingDirectory();
  buf.set(cachedCwd);
  return buf.subarray(0, cachedCwd.length);
}

function getCwdT(buf: Bytes): Bytes {
  "use inline";
  return getCwd(buf);
}

/**
 * Based on Node v21.6.1 path.posix.basename:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1309
 */
export function basenamePosixT(path: Bytes, suffix: Bytes | null): Bytes {
  "use inline";
  const len = path.length;
  if (len === 0) return OF_TEXT_TABLE;
  let start: usize = 0;
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  const suffix2 = suffix ?? OF_TEXT_TABLE;
  const suffixLen = suffix2.length;
  if (suffix !== null && suffixLen > 0 && suffixLen <= len) {
    if (isSame(suffix2, path)) return OF_TEXT_TABLE;
    let extIdx: usize | null = suffixLen - 1;
    let firstNonSlashEnd: usize | null = null;
    let iI64 = i64(len - 1);
    while (iI64 >= i64(start)) {
      const i = usizeOf(wrapU64(iI64));
      const byte = path[i];
      if (behaviorEq(byte, u8FromU8(CHAR_FORWARD_SLASH))) {
        if (!matchedSlash) {
          start = i + 1;
          break;
        }
      } else {
        if (firstNonSlashEnd === null) {
          matchedSlash = false;
          firstNonSlashEnd = i + 1;
        }
        const extIx: usize | null = extIdx;
        if (extIx !== null) {
          if (behaviorEq(byte, suffix2[extIx])) {
            if (extIx === 0) {
              end = i;
              extIdx = null;
            } else {
              extIdx = extIx - 1;
            }
          } else {
            extIdx = null;
            end = firstNonSlashEnd;
          }
        }
      }
      iI64 = wrapI64(iI64 - 1n);
    }
    if (end !== null) {
      if (start === end) return path.subarray(start, firstNonSlashEnd!);
      return path.subarray(start, end);
    }
    return path.subarray(start, len);
  }
  let iI64 = i64(len - 1);
  while (iI64 > -1n) {
    const i = usizeOf(wrapU64(iI64));
    const byte = path[i];
    if (behaviorEq(byte, u8FromU8(CHAR_FORWARD_SLASH))) {
      if (!matchedSlash) {
        start = i + 1;
        break;
      }
    } else if (end === null) {
      matchedSlash = false;
      end = i + 1;
    }
    iI64 = wrapI64(iI64 - 1n);
  }
  if (end !== null) return path.subarray(start, end);
  return OF_TEXT_TABLE;
}

/**
 * Based on Node v21.6.1 path.win32.basename:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L753
 */
export function basenameWindowsT(path: Bytes, suffix: Bytes | null): Bytes {
  "use noinline";
  const len = path.length;
  if (len === 0) return OF_TEXT_TABLE;
  let start: usize = 0;
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  if (len >= 2 && isWindowsDeviceRootT(path[0]) && behaviorEq(path[1], u8FromU8(CHAR_COLON))) start = 2;
  const suffix2 = suffix ?? OF_TEXT_TABLE;
  const suffixLen = suffix2.length;
  if (suffix !== null && suffixLen > 0 && suffixLen <= len) {
    if (isSame(suffix2, path)) return OF_TEXT_TABLE;
    let extIdx: usize | null = suffixLen - 1;
    let firstNonSlashEnd: usize | null = null;
    let iI64 = i64(len - 1);
    while (iI64 >= i64(start)) {
      const i = usizeOf(wrapU64(iI64));
      const byte = path[i];
      if (isSep(byte)) {
        if (!matchedSlash) {
          start = i + 1;
          break;
        }
      } else {
        if (firstNonSlashEnd === null) {
          matchedSlash = false;
          firstNonSlashEnd = i + 1;
        }
        const extIx: usize | null = extIdx;
        if (extIx !== null) {
          if (behaviorEq(byte, suffix2[extIx])) {
            if (extIx === 0) {
              end = i;
              extIdx = null;
            } else {
              extIdx = extIx - 1;
            }
          } else {
            extIdx = null;
            end = firstNonSlashEnd;
          }
        }
      }
      iI64 = wrapI64(iI64 - 1n);
    }
    if (end !== null) {
      if (start === end) return path.subarray(start, firstNonSlashEnd!);
      return path.subarray(start, end);
    }
    return path.subarray(start, len);
  }
  let iI64 = i64(len - 1);
  while (iI64 >= i64(start)) {
    const i = usizeOf(wrapU64(iI64));
    const byte = path[i];
    if (isSep(byte)) {
      if (!matchedSlash) {
        start = i + 1;
        break;
      }
    } else if (end === null) {
      matchedSlash = false;
      end = i + 1;
    }
    iI64 = wrapI64(iI64 - 1n);
  }
  if (end !== null) return path.subarray(start, end);
  return OF_TEXT_TABLE;
}

/**
 * Based on Node v21.6.1 path.posix.dirname:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1278
 */
export function dirnamePosixT(path: Bytes): Bytes {
  // validateString of `path` is performed in pub fn dirname.
  const len = path.length;
  if (len === 0) return CHAR_STR_DOT;
  const hasRoot = behaviorEq(path[0], u8FromU8(CHAR_FORWARD_SLASH));
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  let i: usize = len - 1;
  while (i >= 1) {
    if (behaviorEq(path[i], u8FromU8(CHAR_FORWARD_SLASH))) {
      if (!matchedSlash) {
        end = i;
        break;
      }
    } else {
      // We saw the first non-path separator
      matchedSlash = false;
    }
    i--;
  }
  if (end !== null) {
    if (hasRoot && end === 1) return letters("//");
    return path.subarray(0, end);
  }
  if (hasRoot) return CHAR_STR_FORWARD_SLASH;
  return CHAR_STR_DOT;
}

/**
 * Based on Node v21.6.1 path.win32.dirname:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L657
 */
export function dirnameWindowsT(path: Bytes): Bytes {
  "use noinline";
  const len = path.length;
  if (len === 0) return CHAR_STR_DOT;
  let rootEnd: usize | null = null;
  let offset: usize = 0;
  const byte = path[0];
  if (len === 1) {
    if (isSep(byte)) return path;
    return CHAR_STR_DOT;
  }
  if (isSep(byte)) {
    rootEnd = 1;
    offset = 1;
    if (isSep(path[1])) {
      let j: usize = 2;
      let last: usize = j;
      while (j < len && !isSep(path[j])) j++;
      if (j < len && j !== last) {
        last = j;
        while (j < len && isSep(path[j])) j++;
        if (j < len && j !== last) {
          last = j;
          while (j < len && !isSep(path[j])) j++;
          if (j === len) return path;
          if (j !== last) {
            offset = j + 1;
            rootEnd = offset;
          }
        }
      }
    }
  } else if (isWindowsDeviceRootT(byte) && behaviorEq(path[1], u8FromU8(CHAR_COLON))) {
    offset = len > 2 && isSep(path[2]) ? 3 : 2;
    rootEnd = offset;
  }
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  let iI64 = i64(len - 1);
  while (iI64 >= i64(offset)) {
    const i = usizeOf(wrapU64(iI64));
    if (isSep(path[i])) {
      if (!matchedSlash) {
        end = i;
        break;
      }
    } else {
      matchedSlash = false;
    }
    iI64 = wrapI64(iI64 - 1n);
  }
  if (end !== null) return path.subarray(0, end);
  if (rootEnd !== null) return path.subarray(0, rootEnd);
  return CHAR_STR_DOT;
}

/**
 * Based on Node v21.6.1 path.posix.extname:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1388
 */
export function extnamePosixT(path: Bytes): Bytes {
  "use inline";
  const len = path.length;
  if (len === 0) return OF_TEXT_TABLE;
  let startDot: usize | null = null;
  let startPart: usize = 0;
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  let preDotState: usize | null = 0;
  let iI64 = i64(len - 1);
  while (iI64 > -1n) {
    const i = usizeOf(wrapU64(iI64));
    const byte = path[i];
    if (behaviorEq(byte, u8FromU8(CHAR_FORWARD_SLASH))) {
      if (!matchedSlash) {
        startPart = i + 1;
        break;
      }
      iI64 = wrapI64(iI64 - 1n);
      continue;
    }
    if (end === null) {
      matchedSlash = false;
      end = i + 1;
    }
    if (behaviorEq(byte, u8FromU8(CHAR_DOT))) {
      if (startDot === null) startDot = i;
      else if (preDotState !== null && preDotState !== 1) preDotState = 1;
    } else if (startDot !== null) {
      preDotState = null;
    }
    iI64 = wrapI64(iI64 - 1n);
  }
  const end2 = end ?? 0;
  const preDotState2 = preDotState ?? 0;
  const startDot2 = startDot ?? 0;
  if (
    startDot === null ||
    end === null ||
    (preDotState !== null && preDotState2 === 0) ||
    (preDotState2 === 1 && startDot2 === end2 - 1 && startDot2 === startPart + 1)
  )
    return OF_TEXT_TABLE;
  return path.subarray(startDot2, end2);
}

/**
 * Based on Node v21.6.1 path.win32.extname:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L840
 */
export function extnameWindowsT(path: Bytes): Bytes {
  "use noinline";
  const len = path.length;
  if (len === 0) return OF_TEXT_TABLE;
  let start: usize = 0;
  let startDot: usize | null = null;
  let startPart: usize = 0;
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  let preDotState: usize | null = 0;
  if (len >= 2 && behaviorEq(path[1], u8FromU8(CHAR_COLON)) && isWindowsDeviceRootT(path[0])) {
    start = 2;
    startPart = start;
  }
  let iI64 = i64(len - 1);
  while (iI64 >= i64(start)) {
    const i = usizeOf(wrapU64(iI64));
    const byte = path[i];
    if (isSep(byte)) {
      if (!matchedSlash) {
        startPart = i + 1;
        break;
      }
      iI64 = wrapI64(iI64 - 1n);
      continue;
    }
    if (end === null) {
      matchedSlash = false;
      end = i + 1;
    }
    if (behaviorEq(byte, u8FromU8(CHAR_DOT))) {
      if (startDot === null) {
        startDot = i;
      } else if (preDotState !== null) {
        if (preDotState !== 1) preDotState = 1;
      }
    } else if (startDot !== null) {
      preDotState = null;
    }
    iI64 = wrapI64(iI64 - 1n);
  }
  const end2 = end ?? 0;
  const preDotState2 = preDotState ?? 0;
  const startDot2 = startDot ?? 0;
  if (
    startDot === null ||
    end === null ||
    (preDotState !== null && preDotState2 === 0) ||
    (preDotState2 === 1 && startDot2 === end2 - 1 && startDot2 === startPart + 1)
  )
    return OF_TEXT_TABLE;
  return path.subarray(startDot2, end2);
}

/** `'A' <= byte <= 'Z' || 'a' <= byte <= 'z'` */
function isWindowsDeviceRootT(byte: u8): boolean {
  "use inline";
  const c = u8AsU32(byte);
  return (65 <= c && c <= 90) || (97 <= c && c <= 122);
}

/**
 * Based on Node v21.6.1 path.posix.isAbsolute:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1159
 */
export function isAbsolutePosixT(path: Bytes): boolean {
  "use inline";
  // validateString of `path` is performed in pub fn isAbsolute.
  return path.length !== 0 && behaviorEq(path[0], u8FromU8(CHAR_FORWARD_SLASH));
}

/**
 * Based on Node v21.6.1 path.win32.isAbsolute:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L406
 */
export function isAbsoluteWindowsT(path: Bytes): boolean {
  // validateString of `path` is performed in pub fn isAbsolute.
  const len = path.length;
  if (len === 0) return false;
  const byte = path[0];
  return isSep(byte) || (len > 2 && isWindowsDeviceRootT(byte) && behaviorEq(path[1], u8FromU8(CHAR_COLON)) && isSep(path[2]));
}

/**
 * Based on Node v21.6.1 path.posix.join:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1169
 */
export function joinPosixT(paths: Lasting<Bytes[]>, buf: Bytes, buf2: Bytes): Bytes {
  if (paths.length === 0) return CHAR_STR_DOT;
  let bufSize: usize = 0;
  // Back joined by expandable buf2 in case it is long.
  // Borrowck: track length instead of slice into buf2.
  let joinedLen: usize = 0;
  let bufOffset: usize;
  for (const path of paths) {
    // validateString of `path is performed in pub fn join.
    // Back our virtual "joined" string by expandable buf2 in
    // case it is long.
    const len = path.length;
    if (len > 0) {
      // Translated from the following JS code:
      //   if (joined === undefined)
      //     joined = arg;
      //   else
      //     joined += `/${arg}`;
      if (bufSize !== 0) {
        bufOffset = bufSize;
        bufSize++;
        buf2[bufOffset] = u8FromU8(CHAR_FORWARD_SLASH);
      }
      bufOffset = bufSize;
      bufSize += len;
      memmove(buf2.subarray(bufOffset, bufSize), path);
      joinedLen = bufSize;
    }
  }
  if (bufSize === 0) return CHAR_STR_DOT;
  return normalizePosixT(buf2.subarray(0, joinedLen), buf);
}

/**
 * Based on Node v21.6.1 path.win32.join:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L425
 */
export function joinWindowsT(paths: Lasting<Bytes[]>, buf: Bytes, buf2: Bytes): Bytes {
  if (paths.length === 0) return CHAR_STR_DOT;
  let bufSize: usize = 0;
  // Backed by expandable buf2 in case it is long.
  // Borrowck: track ranges instead of slices into buf2.
  let joinedLen: usize = 0;
  let firstPartLen: usize = 0;
  let bufOffset: usize;
  for (const path of paths) {
    // validateString of `path` is performed in pub fn join.
    const len = path.length;
    if (len > 0) {
      // Translated from the following JS code:
      //   if (joined === undefined)
      //     joined = firstPart = arg;
      //   else
      //     joined += `\\${arg}`;
      if (bufSize === 0) {
        bufSize = len;
        memmove(buf2.subarray(0, bufSize), path);
        joinedLen = bufSize;
        firstPartLen = joinedLen;
      } else {
        bufOffset = bufSize;
        bufSize++;
        buf2[bufOffset] = u8FromU8(CHAR_BACKWARD_SLASH);
        bufOffset = bufSize;
        bufSize += len;
        memmove(buf2.subarray(bufOffset, bufSize), path);
        joinedLen = bufSize;
      }
    }
  }
  if (bufSize === 0) return CHAR_STR_DOT;
  // Make sure that the joined path doesn't start with two slashes, because
  // normalize() will mistake it for a UNC path then.
  //
  // This step is skipped when it is very clear that the user actually
  // intended to point at a UNC path. This is assumed when the first
  // non-empty string arguments starts with exactly two slashes followed by
  // at least one more non-slash character.
  //
  // Note that for normalize() to treat a path as a UNC path it needs to
  // have at least 2 components, so we don't filter for that here.
  // This means that the user can use join to construct UNC paths from
  // a server name and a share name; for example:
  //   path.join('//server', 'share') -> '\\\\server\\share\\')
  let needsReplace: boolean = true;
  let slashCount: usize = 0;
  if (isSep(buf2[0])) {
    slashCount++;
    if (firstPartLen > 1 && isSep(buf2[1])) {
      slashCount++;
      if (firstPartLen > 2) {
        if (isSep(buf2[2])) {
          slashCount++;
        } else {
          // We matched a UNC path in the first part
          needsReplace = false;
        }
      }
    }
  }
  if (needsReplace) {
    // Find any more consecutive slashes we need to replace
    while (slashCount < bufSize && isSep(buf2[slashCount])) slashCount++;
    // Replace the slashes if needed
    if (slashCount >= 2) {
      // Translated from the following JS code:
      //   joined = `\\${StringPrototypeSlice(joined, slashCount)}`;
      bufOffset = 1;
      bufSize = bufOffset + (bufSize - slashCount);
      // Move all bytes to the right by slashCount - 1.
      // Use copy_within because joined and buf2 overlap.
      buf2.copyWithin(bufOffset, slashCount, joinedLen);
      // Prepend the separator.
      buf2[0] = u8FromU8(CHAR_BACKWARD_SLASH);
      joinedLen = bufSize;
    }
  }
  return normalizeWindowsT(buf2.subarray(0, joinedLen), buf);
}

/**
 * Handles a `..` segment for `normalizeStringT`: drops the last segment of
 * `res` and returns `(res.len, lastSegmentLength)`. Kept out of line so the
 * per-byte loop in the caller stays call-free.
 */
function popLastSegmentT(res: Bytes, separator: u8): [usize, usize] {
  "use noinline";
  const idx = lastIndexOfCharT(res, separator);
  if (idx === null) return [0, 0];
  // Translated from the following JS code:
  //   lastSegmentLength =
  //     res.length - 1 - StringPrototypeLastIndexOf(res, separator);
  // Yes (>ლ), Node relies on the -1 result of
  // StringPrototypeLastIndexOf(res, separator).
  // A - -1 is a positive 1.
  // So the code becomes
  //   lastSegmentLength = res.length - 1 + 1;
  // or
  //   lastSegmentLength = res.length;
  const sep = lastIndexOfCharT(res.subarray(0, idx), separator);
  const lastSegmentLength = sep === null ? idx : idx - 1 - sep;
  return [idx, lastSegmentLength];
}

/**
 * Based on Node v21.6.1 private helper normalizeString:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L65C1-L66C77
 *
 * Resolves . and .. elements in a path with directory names
 */
function normalizeStringT<IS_WINDOWS_ extends Exact<boolean>>(
  path: Bytes,
  allowAboveRoot: boolean,
  separator: u8,
  buf: Bytes,
  isWindows: IS_WINDOWS_,
): usize {
  // Returns length into buf (NUL-terminated at buf[len]) instead of `[:0]T` slice,
  // so callers can re-borrow buf (borrowck).
  const len = path.length;
  const isSepT = (byte: u8): boolean => eqAscii(byte, ch("/")) || (isWindows && eqAscii(byte, ch("\\")));
  let bufSize: usize = 0;
  let lastSegmentLength: usize = 0;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let lastSlash: usize | null = null;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let dots: usize | null = 0;
  let byte: u8 = u8Default();
  const end = len + 1;
  let bufOffset: usize;
  for (let i = 0; i < end; i++) {
    if (i < len) {
      byte = path[i];
    } else {
      if (isSepT(byte)) break;
      byte = u8FromU8(CHAR_FORWARD_SLASH);
    }
    if (isSepT(byte)) {
      // Translated from the following JS code:
      //   if (lastSlash === i - 1 || dots === 1) {
      if (!(lastSlash === (i >= 1 ? i - 1 : null) || dots === 1)) {
        if (dots === 2) {
          // NOOP
          if (
            bufSize < 2 ||
            lastSegmentLength !== 2 ||
            u8NePartialEq(buf[bufSize - 1], u8FromU8(CHAR_DOT)) ||
            u8NePartialEq(buf[bufSize - 2], u8FromU8(CHAR_DOT))
          ) {
            if (bufSize > 2) {
              const [lhs, lhs2]: [usize, usize] = popLastSegmentT(buf.subarray(0, bufSize), separator);
              bufSize = lhs;
              lastSegmentLength = lhs2;
              lastSlash = i as usize | null;
              dots = 0;
              continue;
            }
            if (bufSize !== 0) {
              bufSize = 0;
              lastSegmentLength = 0;
              lastSlash = i as usize | null;
              dots = 0;
              continue;
            }
          }
          if (allowAboveRoot) {
            // Translated from the following JS code:
            //   res += res.length > 0 ? `${separator}..` : '..';
            if (bufSize > 0) {
              bufOffset = bufSize;
              bufSize++;
              buf[bufOffset] = separator;
              bufOffset = bufSize;
              bufSize += 2;
              buf[bufOffset] = u8FromU8(CHAR_DOT);
              buf[bufOffset + 1] = u8FromU8(CHAR_DOT);
            } else {
              bufSize = 2;
              buf[0] = u8FromU8(CHAR_DOT);
              buf[1] = u8FromU8(CHAR_DOT);
            }
            lastSegmentLength = 2;
          }
        } else {
          // Translated from the following JS code:
          //   if (res.length > 0)
          //     res += `${separator}${StringPrototypeSlice(path, lastSlash + 1, i)}`;
          //   else
          //     res = StringPrototypeSlice(path, lastSlash + 1, i);
          if (bufSize > 0) {
            bufOffset = bufSize;
            bufSize++;
            buf[bufOffset] = separator;
          }
          const sliceStart = lastSlash !== null ? lastSlash + 1 : 0;
          const slice = path.subarray(sliceStart, i);
          bufOffset = bufSize;
          bufSize += slice.length;
          memmove(buf.subarray(bufOffset, bufSize), slice);
          // Translated from the following JS code:
          //   lastSegmentLength = i - lastSlash - 1;
          // `lastSlash` starts at -1 in Node, so the first segment's
          // length is `i - 0`, i.e. exactly the slice just appended.
          lastSegmentLength = slice.length;
        }
      }
      lastSlash = i as usize | null;
      dots = 0;
    } else if (behaviorEq(byte, u8FromU8(CHAR_DOT)) && dots !== null) {
      const x: usize | null = dots;
      dots = x !== null ? x + 1 : null;
    } else {
      dots = null;
    }
  }
  const next: u8 = u8Default();
  buf[bufSize] = next;
  return bufSize;
}

/**
 * Based on Node v21.6.1 path.posix.normalize
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1130
 */
export function normalizePosixT(path: Bytes, buf: Bytes): Bytes {
  // validateString of `path` is performed in pub fn normalize.
  const len = path.length;
  if (len === 0) return CHAR_STR_DOT;
  // Prefix with _ to avoid shadowing the identifier in the outer scope.
  const isAbsolute = behaviorEq(path[0], u8FromU8(CHAR_FORWARD_SLASH));
  const trailingSeparator = behaviorEq(path[len - 1], u8FromU8(CHAR_FORWARD_SLASH));
  // Normalize the path
  let bufSize: usize = normalizeStringT(path, !isAbsolute, u8FromU8(CHAR_FORWARD_SLASH), buf, false);
  if (bufSize === 0) {
    if (isAbsolute) return CHAR_STR_FORWARD_SLASH;
    if (trailingSeparator) return letters("./");
    return CHAR_STR_DOT;
  }
  let bufOffset: usize;
  // Translated from the following JS code:
  //   if (trailingSeparator)
  //     path += '/';
  if (trailingSeparator) {
    bufOffset = bufSize;
    bufSize++;
    buf[bufOffset] = u8FromU8(CHAR_FORWARD_SLASH);
    const next: u8 = u8Default();
    buf[bufSize] = next;
  }
  // Translated from the following JS code:
  //   return isAbsolute ? `/${path}` : path;
  if (isAbsolute) {
    bufOffset = 1;
    const oldSize = bufSize;
    bufSize++;
    // Move all bytes to the right by 1 for the separator.
    // Use copy_within because normalizedPath and buf overlap.
    buf.copyWithin(bufOffset, 0, oldSize);
    // Prepend the separator.
    buf[0] = u8FromU8(CHAR_FORWARD_SLASH);
    const next: u8 = u8Default();
    buf[bufSize] = next;
  }
  return buf.subarray(0, bufSize);
}

/**
 * Based on Node v21.6.1 path.win32.normalize
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L308
 */
export function normalizeWindowsT(path: Bytes, buf: Bytes): Bytes {
  const len = path.length;
  if (len === 0) return CHAR_STR_DOT;
  const byte = path[0];
  if (len === 1) {
    if (isSep(byte)) return CHAR_STR_BACKWARD_SLASH;
    buf[0] = byte;
    return buf.subarray(0, 1);
  }
  let rootEnd: usize = 0;
  let deviceLen: usize | null = null;
  let isAbsolute: boolean = false;
  let bufOffset: usize;
  let bufSize: usize;
  if (isSep(byte)) {
    isAbsolute = true;
    if (isSep(path[1])) {
      let j: usize = 2;
      let last: usize = j;
      while (j < len && !isSep(path[j])) j++;
      if (j < len && j !== last) {
        const firstPart = path.subarray(last, j);
        last = j;
        while (j < len && isSep(path[j])) j++;
        if (j < len && j !== last) {
          last = j;
          while (j < len && !isSep(path[j])) j++;
          if (j === len) {
            bufSize = 2;
            buf[0] = u8FromU8(CHAR_BACKWARD_SLASH);
            buf[1] = u8FromU8(CHAR_BACKWARD_SLASH);
            bufOffset = bufSize;
            bufSize += firstPart.length;
            memmove(buf.subarray(bufOffset, bufSize), firstPart);
            bufOffset = bufSize;
            bufSize++;
            buf[bufOffset] = u8FromU8(CHAR_BACKWARD_SLASH);
            bufOffset = bufSize;
            bufSize += len - last;
            memmove(buf.subarray(bufOffset, bufSize), path.subarray(last, len));
            bufOffset = bufSize;
            bufSize++;
            buf[bufOffset] = u8FromU8(CHAR_BACKWARD_SLASH);
            return buf.subarray(0, bufSize);
          }
          if (j !== last) {
            bufSize = 2;
            buf[0] = u8FromU8(CHAR_BACKWARD_SLASH);
            buf[1] = u8FromU8(CHAR_BACKWARD_SLASH);
            bufOffset = bufSize;
            bufSize += firstPart.length;
            memmove(buf.subarray(bufOffset, bufSize), firstPart);
            bufOffset = bufSize;
            bufSize++;
            buf[bufOffset] = u8FromU8(CHAR_BACKWARD_SLASH);
            bufOffset = bufSize;
            bufSize += j - last;
            memmove(buf.subarray(bufOffset, bufSize), path.subarray(last, j));
            deviceLen = bufSize;
            rootEnd = j;
          }
        }
      }
    } else {
      rootEnd = 1;
    }
  } else if (isWindowsDeviceRootT(byte) && behaviorEq(path[1], u8FromU8(CHAR_COLON))) {
    buf[0] = byte;
    buf[1] = u8FromU8(CHAR_COLON);
    deviceLen = 2;
    rootEnd = 2;
    if (len > 2 && isSep(path[2])) {
      isAbsolute = true;
      rootEnd = 3;
    }
  }
  bufOffset = (deviceLen ?? 0) + bitOf(isAbsolute);
  let tailLen: usize =
    rootEnd < len
      ? normalizeStringT(path.subarray(rootEnd, len), !isAbsolute, u8FromU8(CHAR_BACKWARD_SLASH), buf.subarray(bufOffset), true)
      : 0;
  if (tailLen === 0 && !isAbsolute) {
    buf[bufOffset] = u8FromU8(CHAR_DOT);
    tailLen = 1;
  }
  if (tailLen > 0 && isSep(path[len - 1])) {
    buf[bufOffset + tailLen] = u8FromU8(CHAR_BACKWARD_SLASH);
    tailLen++;
  }
  bufSize = bufOffset + tailLen;
  if (isAbsolute) {
    bufOffset--;
    buf[bufOffset] = u8FromU8(CHAR_BACKWARD_SLASH);
  }
  return buf.subarray(0, bufSize);
}

/**
 * Based on Node v21.6.1 path.posix.relative:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1193
 */
export function relativePosixT(from: Bytes, to: Bytes, buf: Bytes, fromBuf: Bytes, tmpBuf: Bytes): Bytes {
  if (isSame(from, to)) return OF_TEXT_TABLE;
  const fromOrig = resolvePosixT([from], fromBuf, tmpBuf);
  const fromOrigLen = fromOrig.length;
  const toOrigLen = resolvePosixT([to], buf, tmpBuf).length;
  const toOrig = buf.subarray(0, toOrigLen);
  if (isSame(fromOrig, toOrig)) return OF_TEXT_TABLE;
  const fromStart = 1;
  const fromLen = fromOrigLen - fromStart;
  let toStart: usize = 1;
  const toLen = toOrigLen - toStart;
  const smallestLength = Math.min(fromLen, toLen);
  let lastCommonSep: usize | null = null;
  let i: usize = 0;
  while (i < smallestLength) {
    const fromByte = fromOrig[fromStart + i];
    if (u8NePartialEq(fromByte, toOrig[toStart + i])) break;
    if (behaviorEq(fromByte, u8FromU8(CHAR_FORWARD_SLASH))) lastCommonSep = i;
    i++;
  }
  const matchesAllOfSmallest = i === smallestLength;
  if (matchesAllOfSmallest) {
    if (toLen > smallestLength) {
      if (behaviorEq(toOrig[toStart + smallestLength], u8FromU8(CHAR_FORWARD_SLASH)))
        return buf.subarray(toStart + smallestLength + 1, toOrigLen);
      if (smallestLength === 0) return buf.subarray(toStart + smallestLength, toOrigLen);
    } else if (fromLen > smallestLength) {
      if (behaviorEq(fromOrig[fromStart + smallestLength], u8FromU8(CHAR_FORWARD_SLASH))) lastCommonSep = smallestLength;
      else if (smallestLength === 0) lastCommonSep = 0;
    }
  }
  let bufSize: usize = 0;
  let outLen: usize = 0;
  let i2: usize = fromStart + (lastCommonSep !== null ? lastCommonSep + 1 : 0);
  let bufOffset: usize;
  while (i2 <= fromOrigLen) {
    if (i2 === fromOrigLen || behaviorEq(fromOrig[i2], u8FromU8(CHAR_FORWARD_SLASH))) {
      if (outLen > 0) {
        bufOffset = bufSize;
        bufSize += 3;
        tmpBuf[bufOffset] = u8FromU8(CHAR_FORWARD_SLASH);
        tmpBuf[bufOffset + 1] = u8FromU8(CHAR_DOT);
        tmpBuf[bufOffset + 2] = u8FromU8(CHAR_DOT);
      } else {
        bufSize = 2;
        tmpBuf[0] = u8FromU8(CHAR_DOT);
        tmpBuf[1] = u8FromU8(CHAR_DOT);
      }
      outLen = bufSize;
    }
    i2++;
  }
  toStart = lastCommonSep !== null ? toStart + lastCommonSep : 0;
  const sliceSize = toOrigLen - toStart;
  bufSize = outLen;
  if (sliceSize > 0) {
    bufOffset = bufSize;
    bufSize += sliceSize;
    buf.copyWithin(bufOffset, toStart, toStart + sliceSize);
  }
  if (outLen > 0) memmove(buf.subarray(0, outLen), tmpBuf.subarray(0, outLen));
  const next: u8 = u8Default();
  buf[bufSize] = next;
  return buf.subarray(0, bufSize);
}

/**
 * Based on Node v21.6.1 path.win32.relative:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L500
 */
export function relativeWindowsT(from: Bytes, to: Bytes, buf: Bytes, fromBuf: Bytes, tmpBuf: Bytes): Bytes {
  if (isSame(from, to)) return OF_TEXT_TABLE;
  const fromOrig = resolveWindowsT([from], fromBuf, tmpBuf);
  const fromOrigLen = fromOrig.length;
  const toOrigLen = resolveWindowsT([to], buf, tmpBuf).length;
  if (isSame(fromOrig, buf.subarray(0, toOrigLen)) || eqlIgnoreCaseT(fromOrig, buf.subarray(0, toOrigLen))) return OF_TEXT_TABLE;
  let fromStart: usize = 0;
  while (fromStart < fromOrigLen && behaviorEq(fromOrig[fromStart], u8FromU8(CHAR_BACKWARD_SLASH))) fromStart++;
  let fromEnd: usize = fromOrigLen;
  while (fromEnd - 1 > fromStart && behaviorEq(fromOrig[fromEnd - 1], u8FromU8(CHAR_BACKWARD_SLASH))) fromEnd--;
  const fromLen = fromEnd - fromStart;
  let toStart: usize = 0;
  while (toStart < toOrigLen && behaviorEq(buf[toStart], u8FromU8(CHAR_BACKWARD_SLASH))) toStart++;
  let toEnd: usize = toOrigLen;
  while (toEnd - 1 > toStart && behaviorEq(buf[toEnd - 1], u8FromU8(CHAR_BACKWARD_SLASH))) toEnd--;
  const toLen = toEnd - toStart;
  const smallestLength = Math.min(fromLen, toLen);
  let lastCommonSep: usize | null = null;
  let i: usize = 0;
  while (i < smallestLength) {
    const fromByte = fromOrig[fromStart + i];
    if (u8NePartialEq(toLowerT(fromByte), toLowerT(buf[toStart + i]))) break;
    if (behaviorEq(fromByte, u8FromU8(CHAR_BACKWARD_SLASH))) lastCommonSep = i;
    i++;
  }
  const matchesAllOfSmallest = i === smallestLength;
  if (!matchesAllOfSmallest) {
    if (lastCommonSep === null) return buf.subarray(0, toOrigLen);
  } else {
    if (toLen > smallestLength) {
      if (behaviorEq(buf[toStart + smallestLength], u8FromU8(CHAR_BACKWARD_SLASH)))
        return buf.subarray(toStart + smallestLength + 1, toOrigLen);
      if (smallestLength === 2) return buf.subarray(toStart + smallestLength, toOrigLen);
    }
    if (fromLen > smallestLength) {
      if (behaviorEq(fromOrig[fromStart + smallestLength], u8FromU8(CHAR_BACKWARD_SLASH))) lastCommonSep = smallestLength;
      else if (smallestLength === 2) lastCommonSep = 3;
    }
    if (lastCommonSep === null) lastCommonSep = 0;
  }
  let bufSize: usize = 0;
  let outLen: usize = 0;
  const x: usize | null = lastCommonSep;
  let i2: usize = fromStart + (x !== null ? x + 1 : 0);
  let bufOffset: usize;
  while (i2 <= fromEnd) {
    if (i2 === fromEnd || behaviorEq(fromOrig[i2], u8FromU8(CHAR_BACKWARD_SLASH))) {
      if (outLen > 0) {
        bufOffset = bufSize;
        bufSize += 3;
        tmpBuf[bufOffset] = u8FromU8(CHAR_BACKWARD_SLASH);
        tmpBuf[bufOffset + 1] = u8FromU8(CHAR_DOT);
        tmpBuf[bufOffset + 2] = u8FromU8(CHAR_DOT);
      } else {
        bufSize = 2;
        tmpBuf[0] = u8FromU8(CHAR_DOT);
        tmpBuf[1] = u8FromU8(CHAR_DOT);
      }
      outLen = bufSize;
    }
    i2++;
  }
  const sep: usize | null = lastCommonSep;
  if (sep !== null) toStart += sep;
  else toStart = toStart > 0 ? toStart - 1 : toOrigLen - 1;
  if (outLen > 0) {
    const sliceSize = Math.max(toEnd - toStart, 0);
    bufSize = outLen;
    if (sliceSize > 0) {
      bufOffset = bufSize;
      bufSize += sliceSize;
      buf.copyWithin(bufOffset, toStart, toStart + sliceSize);
    }
    memmove(buf.subarray(0, outLen), tmpBuf.subarray(0, outLen));
    const next: u8 = u8Default();
    buf[bufSize] = next;
    return buf.subarray(0, bufSize);
  }
  if (toStart < toOrigLen && behaviorEq(buf[toStart], u8FromU8(CHAR_BACKWARD_SLASH))) toStart++;
  return buf.subarray(Math.min(toStart, toEnd), toEnd);
}

/**
 * Based on Node v21.6.1 path.posix.resolve:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1095
 */
export function resolvePosixT(paths: Lasting<Bytes[]>, buf: Bytes, buf2: Bytes): Bytes {
  let resolvedPathLen: usize = 0;
  let resolvedAbsolute: boolean = false;
  const x: i64 = paths.length === 0 ? -1n : i64(paths.length - 1);
  let iI64 = x;
  let bufSize: usize;
  while (iI64 > -2n && !resolvedAbsolute) {
    let tmpBuf: Bytes;
    let path: Bytes;
    if (iI64 >= 0n) {
      path = paths[usizeOf(wrapU64(iI64))];
    } else {
      tmpBuf = repeated(u8Default(), 32767);
      path = posixCwdT(tmpBuf);
    }
    const len = path.length;
    if (len === 0) {
      iI64 = wrapI64(iI64 - 1n);
      continue;
    }
    if (resolvedPathLen > 0) {
      const bufOffset = len + 1;
      buf2.copyWithin(bufOffset, 0, resolvedPathLen);
    }
    bufSize = len;
    memmove(buf2.subarray(0, bufSize), path);
    bufSize++;
    buf2[len] = u8FromU8(CHAR_FORWARD_SLASH);
    bufSize += resolvedPathLen;
    const next: u8 = u8Default();
    buf2[bufSize] = next;
    resolvedPathLen = bufSize;
    resolvedAbsolute = behaviorEq(path[0], u8FromU8(CHAR_FORWARD_SLASH));
    iI64 = wrapI64(iI64 - 1n);
  }
  if (resolvedPathLen === 0) return writeDot(buf);
  const normalizedLen = normalizeStringT(buf2.subarray(0, resolvedPathLen), !resolvedAbsolute, u8FromU8(CHAR_FORWARD_SLASH), buf, false);
  resolvedPathLen = normalizedLen;
  if (resolvedAbsolute) {
    bufSize = resolvedPathLen + 1;
    buf.copyWithin(1, 0, resolvedPathLen);
    buf[0] = u8FromU8(CHAR_FORWARD_SLASH);
    const next: u8 = u8Default();
    buf[bufSize] = next;
    return buf.subarray(0, bufSize);
  }
  if (resolvedPathLen > 0) return buf.subarray(0, resolvedPathLen);
  return writeDot(buf);
}

const enum DeviceKind {
  /** `C:` */
  Drive,
  /** `\\server\share` */
  Unc,
}
type Device =
  | { readonly kind: DeviceKind.Drive; readonly value: u8 }
  | { readonly kind: DeviceKind.Unc; readonly first: Bytes; readonly second: Bytes };

/**
 * Based on Node v21.6.1 path.win32.resolve:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L162
 */
export function resolveWindowsT(paths: Lasting<Bytes[]>, buf: Bytes, buf2: Bytes): Bytes {
  const tmpBuf = repeated(u8Default(), 32768);
  let cwdBuf = tmpBuf;
  let resolvedDevice: Device | null = null;
  let resolvedTailLen: usize = 0;
  let resolvedAbsolute: boolean = false;
  const x: i64 = paths.length === 0 ? -1n : i64(paths.length - 1);
  let iI64 = x;
  while (iI64 > -2n) {
    let path: Bytes;
    if (iI64 >= 0n) {
      const p = paths[usizeOf(wrapU64(iI64))];
      if (p.length === 0) {
        iI64 = wrapI64(iI64 - 1n);
        continue;
      }
      path = p;
    } else if (resolvedDevice !== null && resolvedDevice.kind === DeviceKind.Drive) {
      const drive = resolvedDevice.value;
      const cwdBuf2 = cwdBuf;
      cwdBuf = NOTHING;
      const envPathLen: usize | null = null as usize | null;
      const len = envPathLen ?? getCwdT(cwdBuf2).length;
      if (
        len > 2 &&
        behaviorEq(cwdBuf2[2], u8FromU8(CHAR_BACKWARD_SLASH)) &&
        !eqlIgnoreCaseT(cwdBuf2.subarray(0, 2), twoBytes(drive, u8FromU8(CHAR_COLON)))
      ) {
        cwdBuf2[0] = drive;
        cwdBuf2[1] = u8FromU8(CHAR_COLON);
        path = cwdBuf2.subarray(0, 3);
      } else {
        path = cwdBuf2.subarray(0, len);
      }
    } else {
      const cwdBuf2 = cwdBuf;
      cwdBuf = NOTHING;
      path = getCwdT(cwdBuf2);
    }
    const len = path.length;
    let rootEnd: usize = 0;
    let device: Device | null = null;
    let isAbsolute: boolean = false;
    const byte = len > 0 ? path[0] : u8Default();
    if (len === 1) {
      if (isSep(byte)) {
        rootEnd = 1;
        isAbsolute = true;
      }
    } else if (isSep(byte)) {
      isAbsolute = true;
      if (isSep(path[1])) {
        let j: usize = 2;
        let last: usize = j;
        while (j < len && !isSep(path[j])) j++;
        if (j < len && j !== last) {
          const firstPart = path.subarray(last, j);
          last = j;
          while (j < len && isSep(path[j])) j++;
          if (j < len && j !== last) {
            last = j;
            while (j < len && !isSep(path[j])) j++;
            if (j === len || j !== last) {
              device = { kind: DeviceKind.Unc, first: firstPart, second: path.subarray(last, j) } as Device | null;
              rootEnd = j;
            }
          }
        }
      } else {
        rootEnd = 1;
      }
    } else if (isWindowsDeviceRootT(byte) && behaviorEq(path[1], u8FromU8(CHAR_COLON))) {
      device = { kind: DeviceKind.Drive, value: byte } as Device | null;
      rootEnd = 2;
      if (len > 2 && isSep(path[2])) {
        isAbsolute = true;
        rootEnd = 3;
      }
    }
    const device2 = device;
    const device3 = resolvedDevice;
    if (device2 !== null) {
      if (device2 !== null && device3 === null) {
        resolvedDevice = device;
      } else {
        done3: {
          if (device2 !== null && device2.kind === DeviceKind.Drive && device3 !== null && device3.kind === DeviceKind.Drive) {
            const a = device2.value;
            const b = device3.value;
            if (behaviorEq(toLowerT(a), toLowerT(b))) break done3;
          }
          iI64 = wrapI64(iI64 - 1n);
          continue;
        }
      }
    }
    if (resolvedAbsolute) {
      if (resolvedDevice !== null) break;
    } else {
      const sliceLen = len - rootEnd;
      if (resolvedTailLen > 0) {
        const bufOffset = sliceLen + 1;
        buf2.copyWithin(bufOffset, 0, resolvedTailLen);
      }
      buf2[sliceLen] = u8FromU8(CHAR_BACKWARD_SLASH);
      memmove(buf2.subarray(0, sliceLen), path.subarray(rootEnd));
      resolvedTailLen += sliceLen + 1;
      resolvedAbsolute = isAbsolute;
      if (isAbsolute && resolvedDevice !== null) break;
    }
    iI64 = wrapI64(iI64 - 1n);
  }
  if (resolvedTailLen === 0) return writeDot(buf);
  const normalizedLen = normalizeStringT(buf2.subarray(0, resolvedTailLen), !resolvedAbsolute, u8FromU8(CHAR_BACKWARD_SLASH), buf, true);
  resolvedTailLen = normalizedLen;
  let resolvedDeviceLen: usize;
  if (resolvedDevice === null) {
    resolvedDeviceLen = 0;
  } else if (resolvedDevice !== null && resolvedDevice.kind === DeviceKind.Drive) {
    resolvedDeviceLen = 2;
  } else {
    if (!(resolvedDevice !== null && resolvedDevice.kind === DeviceKind.Unc)) unreachable();
    const { first: server, second: share } = resolvedDevice;
    resolvedDeviceLen = 2 + server.length + 1 + share.length;
  }
  const bufOffset = resolvedDeviceLen + bitOf(resolvedAbsolute);
  const bufSize = bufOffset + resolvedTailLen;
  if (bufSize === 0) return writeDot(buf);
  const next: u8 = u8Default();
  buf[bufSize] = next;
  buf.copyWithin(bufOffset, 0, resolvedTailLen);
  if (resolvedAbsolute) buf[resolvedDeviceLen] = u8FromU8(CHAR_BACKWARD_SLASH);
  if (resolvedDevice !== null) {
    if (resolvedDevice !== null && resolvedDevice.kind === DeviceKind.Drive) {
      const drive = resolvedDevice.value;
      buf[0] = drive;
      buf[1] = u8FromU8(CHAR_COLON);
    } else {
      if (!(resolvedDevice !== null && resolvedDevice.kind === DeviceKind.Unc)) unreachable();
      const { first: server, second: share } = resolvedDevice;
      const serverEnd = 2 + server.length;
      buf[0] = u8FromU8(CHAR_BACKWARD_SLASH);
      buf[1] = u8FromU8(CHAR_BACKWARD_SLASH);
      memmove(buf.subarray(2, serverEnd), server);
      buf[serverEnd] = u8FromU8(CHAR_BACKWARD_SLASH);
      memmove(buf.subarray(serverEnd + 1, resolvedDeviceLen), share);
    }
  }
  return buf.subarray(0, bufSize);
}

/**
 * Based on Node v21.6.1 path.win32.toNamespacedPath:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L622
 */
export function toNamespacedPathWindowsT(path: Bytes, buf: Bytes, buf2: Bytes): Bytes {
  const resolvedLen = resolveWindowsT([path], buf, buf2).length;
  if (resolvedLen <= 2) {
    buf.set(path);
    const next: u8 = u8Default();
    buf[path.length] = next;
    return buf.subarray(0, path.length);
  }
  const byte = buf[0];
  let bufOffset: usize;
  let bufSize: usize;
  if (behaviorEq(byte, u8FromU8(CHAR_BACKWARD_SLASH))) {
    if (behaviorEq(buf[1], u8FromU8(CHAR_BACKWARD_SLASH))) {
      const byte = buf[2];
      if (u8NePartialEq(byte, u8FromU8(CHAR_QUESTION_MARK)) && u8NePartialEq(byte, u8FromU8(CHAR_DOT))) {
        bufOffset = 6;
        bufSize = resolvedLen + 6;
        buf.copyWithin(bufOffset, 0, resolvedLen);
        buf[0] = u8FromU8(CHAR_BACKWARD_SLASH);
        buf[1] = u8FromU8(CHAR_BACKWARD_SLASH);
        buf[2] = u8FromU8(CHAR_QUESTION_MARK);
        buf[3] = u8FromU8(CHAR_BACKWARD_SLASH);
        buf[4] = 85;
        buf[5] = 78;
        buf[6] = 67;
        buf[7] = u8FromU8(CHAR_BACKWARD_SLASH);
        const next: u8 = u8Default();
        buf[bufSize] = next;
        return buf.subarray(0, bufSize);
      }
    }
  } else if (isWindowsDeviceRootT(byte) && behaviorEq(buf[1], u8FromU8(CHAR_COLON)) && behaviorEq(buf[2], u8FromU8(CHAR_BACKWARD_SLASH))) {
    bufOffset = 4;
    bufSize = resolvedLen + 4;
    buf.copyWithin(bufOffset, 0, resolvedLen);
    buf[0] = u8FromU8(CHAR_BACKWARD_SLASH);
    buf[1] = u8FromU8(CHAR_BACKWARD_SLASH);
    buf[2] = u8FromU8(CHAR_QUESTION_MARK);
    buf[3] = u8FromU8(CHAR_BACKWARD_SLASH);
    const next: u8 = u8Default();
    buf[bufSize] = next;
    return buf.subarray(0, bufSize);
  }
  return buf.subarray(0, resolvedLen);
}

/** How long each of the two buffers of `resolvePosixT` and `resolveWindowsT` has to be. */
export function resolveBufLen(isWindows: boolean, paths: Lasting<Bytes[]>): usize {
  // Adding 8 bytes when Windows for the possible UNC root.
  let bufLen: usize = isWindows ? 8 : 0;
  for (const path of paths) bufLen += bufLen > 0 && path.length !== 0 ? path.length + 1 : path.length;
  // When no path is absolute, the CWD (up to MAX_PATH_SIZE bytes) is prepended
  // with a separator. Account for this to prevent buffer overflow.
  bufLen += 0x1001;
  bufLen = Math.max(bufLen, 0x1000);
  // +2 to account for separator and null terminator during path resolution.
  return bufLen + 2;
}

/** How long each of the three buffers of `relativePosixT` and `relativeWindowsT` has to be. */
export function relativeBufLen(from: Bytes, to: Bytes): usize {
  "use inline";
  // Account for CWD (up to MAX_PATH_SIZE) that resolve may prepend, and for
  // worst-case ".." expansion: each 2-byte path component (e.g. "a/") generates
  // 3 bytes of output ("/..", ~1.5x). Use 2x as a safe upper bound.
  const bufLen = Math.max((from.length + 0x1000 + 1) * 2 + to.length + 0x1000 + 1, 0x1000);
  // +1 for null terminator.
  return bufLen + 1;
}

/** How long each of the two buffers of `toNamespacedPathWindowsT` has to be. */
export function toNamespacedPathBufLen(path: Bytes): usize {
  "use inline";
  // Account for CWD (up to MAX_PATH_SIZE) that resolve may prepend to relative paths.
  const bufLen = Math.max(path.length + 0x1000 + 1, 0x1000);
  // +8 for possible UNC prefix, +1 for null terminator.
  return bufLen + 8 + 1;
}

/** How long each of the two buffers of `joinPosixT` and `joinWindowsT` has to be. */
export function joinBufLen(isWindows: boolean, paths: Lasting<Bytes[]>): usize {
  "use inline";
  // Adding 8 bytes when Windows for the possible UNC root.
  let bufLen: usize = isWindows ? 8 : 0;
  for (const path of paths) bufLen += path.length !== 0 ? path.length + 1 : path.length;
  return Math.max(bufLen, 0x1000);
}

/** How long the buffer of `normalizePosixT` and `normalizeWindowsT` has to be. */
export function normalizeBufLen(path: Bytes): usize {
  "use inline";
  // +1 for null terminator
  return Math.max(path.length, 0x1000) + 1;
}
