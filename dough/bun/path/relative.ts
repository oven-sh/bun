import { NOTHING, isSame, isSameLowered, lower } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { CHAR_BACKWARD_SLASH, CHAR_DOT, CHAR_FORWARD_SLASH } from "./parts.ts";
import { resolvePosixT, resolveWindowsT } from "./resolve.ts";

/**
 * Based on Node v21.6.1 path.posix.relative:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1193
 */
export function relativePosixT(from: Bytes, to: Bytes, buf: Uint8Array, fromBuf: Uint8Array, tmpBuf: Uint8Array): View<Uint8Array> {
  // validateString of `from` and `to` are performed in pub fn relative.
  if (isSame(from, to)) return NOTHING;
  // Trim leading forward slashes.
  // Backed by from_buf.
  const fromOrig = resolvePosixT([from], fromBuf, tmpBuf);
  const fromOrigLen = fromOrig.length;
  // Backed by buf.
  const toOrigLen = resolvePosixT([to], buf, tmpBuf).length;
  const toOrig = buf.subarray(0, toOrigLen);
  if (isSame(fromOrig, toOrig)) return NOTHING;
  const fromStart = 1;
  const fromEnd = fromOrigLen;
  const fromLen = fromEnd - fromStart;
  let toStart: usize = 1;
  const toLen = toOrigLen - toStart;
  // Compare paths to find the longest common path from root
  const smallestLength = Math.min(fromLen, toLen);
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let lastCommonSep: usize | null = null;
  let matchesAllOfSmallest: boolean;
  // Add a block to isolate `i`.
  let i: usize = 0;
  while (i < smallestLength) {
    const fromByte = fromOrig[fromStart + i];
    if (fromByte !== toOrig[toStart + i]) break;
    if (fromByte === CHAR_FORWARD_SLASH) lastCommonSep = i;
    i++;
  }
  matchesAllOfSmallest = i === smallestLength;
  if (matchesAllOfSmallest) {
    if (toLen > smallestLength) {
      if (toOrig[toStart + smallestLength] === CHAR_FORWARD_SLASH) {
        // We get here if `from` is the exact base path for `to`.
        // For example: from='/foo/bar'; to='/foo/bar/baz'
        return buf.subarray(toStart + smallestLength + 1, toOrigLen);
      }
      if (smallestLength === 0) {
        // We get here if `from` is the root
        // For example: from='/'; to='/foo'
        return buf.subarray(toStart + smallestLength, toOrigLen);
      }
    } else if (fromLen > smallestLength) {
      if (fromOrig[fromStart + smallestLength] === CHAR_FORWARD_SLASH) {
        // We get here if `to` is the exact base path for `from`.
        // For example: from='/foo/bar/baz'; to='/foo/bar'
        lastCommonSep = smallestLength;
      } else if (smallestLength === 0) {
        // We get here if `to` is the root.
        // For example: from='/foo/bar'; to='/'
        lastCommonSep = 0;
      }
    }
  }
  let bufOffset: usize;
  let bufSize: usize = 0;
  // Backed by tmp_buf.
  let outLen: usize = 0;
  // Add a block to isolate `i`.
  // Translated from the following JS code:
  //  for (i = fromStart + lastCommonSep + 1; i <= fromEnd; ++i) {
  let i2: usize = fromStart + (lastCommonSep !== null ? lastCommonSep + 1 : 0);
  while (i2 <= fromEnd) {
    if (i2 === fromEnd || fromOrig[i2] === CHAR_FORWARD_SLASH) {
      // Translated from the following JS code:
      //   out += out.length === 0 ? '..' : '/..';
      if (outLen > 0) {
        bufOffset = bufSize;
        bufSize += 3;
        tmpBuf[bufOffset] = CHAR_FORWARD_SLASH;
        tmpBuf[bufOffset + 1] = CHAR_DOT;
        tmpBuf[bufOffset + 2] = CHAR_DOT;
      } else {
        bufSize = 2;
        tmpBuf[0] = CHAR_DOT;
        tmpBuf[1] = CHAR_DOT;
      }
      outLen = bufSize;
    }
    i2++;
  }
  // Translated from the following JS code:
  //   return `${out}${StringPrototypeSlice(to, toStart + lastCommonSep)}`;
  toStart = lastCommonSep !== null ? toStart + lastCommonSep : 0;
  const sliceSize = toOrigLen - toStart;
  bufSize = outLen;
  if (sliceSize > 0) {
    bufOffset = bufSize;
    bufSize += sliceSize;
    // Use copy_within because toOrig and buf overlap.
    buf.copyWithin(bufOffset, toStart, toStart + sliceSize);
  }
  if (outLen > 0) buf.subarray(0, outLen).set(tmpBuf.subarray(0, outLen));
  buf[bufSize] = 0;
  return buf.subarray(0, bufSize);
}

/**
 * Based on Node v21.6.1 path.win32.relative:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L500
 */
export function relativeWindowsT(from: Bytes, to: Bytes, buf: Uint8Array, fromBuf: Uint8Array, tmpBuf: Uint8Array): View<Uint8Array> {
  // validateString of `from` and `to` are performed in pub fn relative.
  if (isSame(from, to)) return NOTHING;
  // Backed by from_buf.
  const fromOrig = resolveWindowsT([from], fromBuf, tmpBuf);
  const fromOrigLen = fromOrig.length;
  // Backed by buf.
  const toOrigLen = resolveWindowsT([to], buf, tmpBuf).length;
  if (isSame(fromOrig, buf.subarray(0, toOrigLen)) || isSameLowered(fromOrig, buf.subarray(0, toOrigLen))) return NOTHING;
  // Trim leading backslashes
  let fromStart: usize = 0;
  while (fromStart < fromOrigLen && fromOrig[fromStart] === CHAR_BACKWARD_SLASH) fromStart++;
  // Trim trailing backslashes (applicable to UNC paths only)
  let fromEnd: usize = fromOrigLen;
  while (fromEnd - 1 > fromStart && fromOrig[fromEnd - 1] === CHAR_BACKWARD_SLASH) fromEnd--;
  const fromLen = fromEnd - fromStart;
  // Trim leading backslashes
  let toStart: usize = 0;
  while (toStart < toOrigLen && buf[toStart] === CHAR_BACKWARD_SLASH) toStart++;
  // Trim trailing backslashes (applicable to UNC paths only)
  let toEnd: usize = toOrigLen;
  while (toEnd - 1 > toStart && buf[toEnd - 1] === CHAR_BACKWARD_SLASH) toEnd--;
  const toLen = toEnd - toStart;
  // Compare paths to find the longest common path from root
  const smallestLength = Math.min(fromLen, toLen);
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let lastCommonSep: usize | null = null;
  let matchesAllOfSmallest: boolean;
  // Add a block to isolate `i`.
  let i: usize = 0;
  while (i < smallestLength) {
    const fromByte = fromOrig[fromStart + i];
    if (lower(fromByte) !== lower(buf[toStart + i])) break;
    if (fromByte === CHAR_BACKWARD_SLASH) lastCommonSep = i;
    i++;
  }
  matchesAllOfSmallest = i === smallestLength;
  // We found a mismatch before the first common path separator was seen, so
  // return the original `to`.
  if (!matchesAllOfSmallest) {
    if (lastCommonSep === null) return buf.subarray(0, toOrigLen);
  } else {
    if (toLen > smallestLength) {
      if (buf[toStart + smallestLength] === CHAR_BACKWARD_SLASH) {
        // We get here if `from` is the exact base path for `to`.
        // For example: from='C:\foo\bar'; to='C:\foo\bar\baz'
        return buf.subarray(toStart + smallestLength + 1, toOrigLen);
      }
      if (smallestLength === 2) {
        // We get here if `from` is the device root.
        // For example: from='C:\'; to='C:\foo'
        return buf.subarray(toStart + smallestLength, toOrigLen);
      }
    }
    if (fromLen > smallestLength) {
      if (fromOrig[fromStart + smallestLength] === CHAR_BACKWARD_SLASH) {
        // We get here if `to` is the exact base path for `from`.
        // For example: from='C:\foo\bar'; to='C:\foo'
        lastCommonSep = smallestLength;
      } else if (smallestLength === 2) {
        // We get here if `to` is the device root.
        // For example: from='C:\foo\bar'; to='C:\'
        lastCommonSep = 3;
      }
    }
    if (lastCommonSep === null) lastCommonSep = 0;
  }
  let bufOffset: usize;
  let bufSize: usize = 0;
  // Backed by tmp_buf.
  let outLen: usize = 0;
  // Add a block to isolate `i`.
  // Generate the relative path based on the path difference between `to`
  // and `from`.
  let i2: usize = fromStart + (lastCommonSep !== null ? lastCommonSep + 1 : 0);
  while (i2 <= fromEnd) {
    if (i2 === fromEnd || fromOrig[i2] === CHAR_BACKWARD_SLASH) {
      // Translated from the following JS code:
      //   out += out.length === 0 ? '..' : '\\..';
      if (outLen > 0) {
        bufOffset = bufSize;
        bufSize += 3;
        tmpBuf[bufOffset] = CHAR_BACKWARD_SLASH;
        tmpBuf[bufOffset + 1] = CHAR_DOT;
        tmpBuf[bufOffset + 2] = CHAR_DOT;
      } else {
        bufSize = 2;
        tmpBuf[0] = CHAR_DOT;
        tmpBuf[1] = CHAR_DOT;
      }
      outLen = bufSize;
    }
    i2++;
  }
  // Translated from the following JS code:
  //   toStart += lastCommonSep;
  if (lastCommonSep !== null) {
    const sep: usize = lastCommonSep;
    toStart += sep;
  } else {
    // If toStart would go negative make it toOrigLen - 1 to
    // mimic String#slice with a negative start.
    if (toStart > 0) {
      toStart = toStart - 1;
    } else {
      toStart = toOrigLen - 1;
    }
  }
  // Lastly, append the rest of the destination (`to`) path that comes after
  // the common path parts
  if (outLen > 0) {
    // JS `String.prototype.slice(toStart, toEnd)` yields "" when toStart > toEnd.
    const sliceSize = Math.max(toEnd - toStart, 0);
    bufSize = outLen;
    if (sliceSize > 0) {
      bufOffset = bufSize;
      bufSize += sliceSize;
      // Use copy_within because toOrig and buf overlap.
      buf.copyWithin(bufOffset, toStart, toStart + sliceSize);
    }
    buf.subarray(0, outLen).set(tmpBuf.subarray(0, outLen));
    buf[bufSize] = 0;
    return buf.subarray(0, bufSize);
  }
  // JS `charCodeAt` returns NaN past the end, which never equals '\'.
  if (toStart < toOrigLen && buf[toStart] === CHAR_BACKWARD_SLASH) toStart++;
  return buf.subarray(Math.min(toStart, toEnd), toEnd);
}
