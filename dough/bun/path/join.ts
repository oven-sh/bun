import { ch } from "dough";
import { endOfPart } from "./kernels.ts";
import { bytesOf, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { isSeparator } from "./directory.ts";
import { CHAR_BACKWARD_SLASH, CHAR_COLON, CHAR_DOT, CHAR_FORWARD_SLASH, PathParsed, isWindowsDeviceRootT } from "./parts.ts";

const BYTES_DOT = bytesOf(".");
const BYTES_SLASH = bytesOf("/");
const BYTES_DOT_SLASH = bytesOf("./");
const BYTES_BACKSLASH = bytesOf("\\");

/**
 * Based on Node v21.6.1 private helper _format:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L145
 */
export function formatT(pathObject: PathParsed, sep: u8, buf: Uint8Array): View<Uint8Array> {
  // validateObject of `pathObject` is performed in pub fn format.
  const { root, dir, base, ext } = pathObject;
  // Prefix with _ to avoid shadowing the identifier in the outer scope.
  const name = pathObject.name;
  // Translated from the following JS code:
  //   const dir = pathObject.dir || pathObject.root;
  // Compare as `&[T]` so the comparison is correct for `T == u16` too.
  const dirIsRoot = dir.length === 0 || isSame(dir, root);
  const dirOrRoot = dirIsRoot ? root : dir;
  const dirLen = dirOrRoot.length;
  let bufOffset: usize;
  let bufSize: usize;
  // Translated from the following JS code:
  //   const base = pathObject.base ||
  //     `${pathObject.name || ''}${formatExt(pathObject.ext)}`;
  let baseLen: usize = base.length;
  let baseOrNameExtRange: [usize, usize];
  if (baseLen > 0) {
    buf.subarray(0, baseLen).set(base);
    baseOrNameExtRange = [0, baseLen];
  } else {
    let formattedExtLen: usize;
    // Borrowck: inline format_ext_t to avoid overlapping &mut.
    const extLen = ext.length;
    if (extLen === 0) {
      formattedExtLen = 0;
    } else if (ext[0] === CHAR_DOT) {
      buf.subarray(0, extLen).set(ext);
      formattedExtLen = extLen;
    } else {
      buf[0] = CHAR_DOT;
      buf.subarray(1, extLen + 1).set(ext);
      formattedExtLen = extLen + 1;
    }
    const nameLen = name.length;
    const extLen2 = formattedExtLen;
    bufOffset = nameLen;
    bufSize = bufOffset + extLen2;
    if (extLen2 > 0) {
      // Move all bytes to the right by _name.len.
      // Use copy_within because formattedExt and buf overlap.
      buf.copyWithin(bufOffset, 0, extLen2);
    }
    if (nameLen > 0) buf.subarray(0, nameLen).set(name);
    if (bufSize > 0) {
      baseOrNameExtRange = [0, bufSize];
    } else {
      baseOrNameExtRange = [0, baseLen];
    }
  }
  // Translated from the following JS code:
  //   if (!dir) {
  //     return base;
  //   }
  if (dirLen === 0) return buf.subarray(baseOrNameExtRange[0], baseOrNameExtRange[1]);
  // Translated from the following JS code:
  //   return dir === pathObject.root ? `${dir}${base}` : `${dir}${sep}${base}`;
  baseLen = baseOrNameExtRange[1] - baseOrNameExtRange[0];
  if (baseLen > 0) {
    if (dirIsRoot) {
      bufOffset = dirLen;
    } else {
      bufOffset = dirLen + 1;
    }
    // Move all bytes to the right by dirLen + (maybe 1 for the separator).
    // Use copy_within because baseOrNameExt and buf overlap.
    buf.copyWithin(bufOffset, baseOrNameExtRange[0], baseOrNameExtRange[1]);
  }
  buf.subarray(0, dirLen).set(dirOrRoot);
  bufSize = dirLen + baseLen;
  if (!dirIsRoot) {
    bufSize++;
    buf[dirLen] = sep;
  }
  return buf.subarray(0, bufSize);
}

/**
 * Based on Node v21.6.1 path.posix.join:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1169
 */
export function joinPosixT(paths: Bytes[], buf: Uint8Array, buf2: Uint8Array): View<Uint8Array> {
  if (paths.length === 0) return BYTES_DOT;
  let bufSize: usize = 0;
  let bufOffset: usize;
  // Back joined by expandable buf2 in case it is long.
  // Borrowck: track length instead of slice into buf2.
  let joinedLen: usize = 0;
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
        buf2[bufOffset] = CHAR_FORWARD_SLASH;
      }
      bufOffset = bufSize;
      bufSize += len;
      buf2.subarray(bufOffset, bufSize).set(path);
      joinedLen = bufSize;
    }
  }
  if (bufSize === 0) return BYTES_DOT;
  return normalizePosixT(buf2.subarray(0, joinedLen), buf);
}

/**
 * Based on Node v21.6.1 path.win32.join:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L425
 */
export function joinWindowsT(paths: Bytes[], buf: Uint8Array, buf2: Uint8Array): View<Uint8Array> {
  if (paths.length === 0) return BYTES_DOT;
  let bufSize: usize = 0;
  let bufOffset: usize;
  // Backed by expandable buf2 in case it is long.
  // Borrowck: track ranges instead of slices into buf2.
  let joinedLen: usize = 0;
  let firstPartLen: usize = 0;
  for (const path of paths) {
    // validateString of `path` is performed in pub fn join.
    const len = path.length;
    if (len > 0) {
      if (bufSize === 0) {
        bufSize = len;
        buf2.subarray(0, bufSize).set(path);
        joinedLen = bufSize;
        firstPartLen = joinedLen;
      } else {
        bufOffset = bufSize;
        bufSize++;
        buf2[bufOffset] = CHAR_BACKWARD_SLASH;
        bufOffset = bufSize;
        bufSize += len;
        buf2.subarray(bufOffset, bufSize).set(path);
        joinedLen = bufSize;
      }
    }
  }
  return bufSize === 0 ? BYTES_DOT : normalizeJoinedWindows(buf2, joinedLen, firstPartLen, buf);
}

export function normalizeJoinedWindows(buf2: Uint8Array, length: usize, firstPartLen: usize, buf: Uint8Array): View<Uint8Array> {
  let joinedLen: usize = length;
  let bufSize: usize = length;
  let bufOffset: usize;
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
  if (isSeparator(buf2[0])) {
    slashCount++;
    const firstLen = firstPartLen;
    if (firstLen > 1 && isSeparator(buf2[1])) {
      slashCount++;
      if (firstLen > 2) {
        if (isSeparator(buf2[2])) {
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
    while (slashCount < bufSize && isSeparator(buf2[slashCount])) slashCount++;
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
      buf2[0] = CHAR_BACKWARD_SLASH;
      joinedLen = bufSize;
    }
  }
  return normalizeWindowsT(buf2.subarray(0, joinedLen), buf);
}

/**
 * Handles a `..` segment for `normalize_string_t`: drops the last segment of
 * `res` and returns `(res.len, lastSegmentLength)`. Kept out of line so the
 * per-byte loop in the caller stays call-free.
 */
function popLastSegmentT(res: Uint8Array, separator: u8): [usize, usize] {
  const idx = res.lastIndexOf(separator);
  if (idx >= 0) {
    // Translated from the following JS code:
    //   lastSegmentLength =
    //     res.length - 1 - StringPrototypeLastIndexOf(res, separator);
    const sep = res.subarray(0, idx).lastIndexOf(separator);
    const lastSegmentLength = sep >= 0 ? idx - 1 - sep : idx;
    return [idx, lastSegmentLength];
  }
  return [0, 0];
}

/**
 * Based on Node v21.6.1 private helper normalizeString:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L65C1-L66C77
 *
 * Resolves . and .. elements in a path with directory names
 */
export function normalizeStringT<IS_WINDOWS extends Exact<boolean>>(
  isWindows: IS_WINDOWS,
  path: Uint8Array,
  allowAboveRoot: boolean,
  separator: u8,
  buf: Uint8Array,
): usize {
  const len = path.length;
  const isSepT = (byte: u8): boolean => byte === ch("/") || (isWindows && byte === ch("\\"));
  let bufOffset: usize;
  let bufSize: usize = 0;
  let lastSegmentLength: usize = 0;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let lastSlash: usize | null = null;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let dots: usize | null = 0;
  let byte: u8 = 0;
  for (let i = 0; i <= len; i++) {
    if (i < len) {
      byte = path[i];
    } else {
      if (isSepT(byte)) break;
      byte = CHAR_FORWARD_SLASH;
    }
    if (isSepT(byte)) {
      // Translated from the following JS code:
      //   if (lastSlash === i - 1 || dots === 1) {
      if (lastSlash !== (i >= 1 ? i - 1 : null) && (dots === null || dots !== 1)) {
        if (dots !== null && dots === 2) {
          if (bufSize < 2 || lastSegmentLength !== 2 || buf[bufSize - 1] !== CHAR_DOT || buf[bufSize - 2] !== CHAR_DOT) {
            if (bufSize > 2) {
              const [lhs, lhs2] = popLastSegmentT(buf.subarray(0, bufSize), separator);
              bufSize = lhs;
              lastSegmentLength = lhs2;
              lastSlash = i;
              dots = 0;
              continue;
            }
            if (bufSize !== 0) {
              bufSize = 0;
              lastSegmentLength = 0;
              lastSlash = i;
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
              buf[bufOffset] = CHAR_DOT;
              buf[bufOffset + 1] = CHAR_DOT;
            } else {
              bufSize = 2;
              buf[0] = CHAR_DOT;
              buf[1] = CHAR_DOT;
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
          buf.subarray(bufOffset, bufSize).set(slice);
          // Translated from the following JS code:
          //   lastSegmentLength = i - lastSlash - 1;
          // `lastSlash` starts at -1 in Node, so the first segment's
          // length is `i - 0`, i.e. exactly the slice just appended.
          lastSegmentLength = slice.length;
        }
      }
      lastSlash = i;
      dots = 0;
    } else if (byte === CHAR_DOT && dots !== null) {
      dots = dots !== null ? dots + 1 : null;
    } else {
      dots = null;
      i = endOfPart(path, i + 1, isWindows ? CHAR_BACKWARD_SLASH : CHAR_FORWARD_SLASH) - 1;
    }
  }
  buf[bufSize] = 0;
  return bufSize;
}

/**
 * Based on Node v21.6.1 path.posix.normalize
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1130
 */
export function normalizePosixT(path: Uint8Array, buf: Uint8Array): View<Uint8Array> {
  // validateString of `path` is performed in pub fn normalize.
  const len = path.length;
  if (len === 0) return BYTES_DOT;
  // Prefix with _ to avoid shadowing the identifier in the outer scope.
  const isAbsolute = path[0] === CHAR_FORWARD_SLASH;
  const trailingSeparator = path[len - 1] === CHAR_FORWARD_SLASH;
  // Normalize the path
  let bufSize: usize = normalizeStringT(false, path, !isAbsolute, CHAR_FORWARD_SLASH, buf);
  if (bufSize === 0) {
    if (isAbsolute) return BYTES_SLASH;
    if (trailingSeparator) return BYTES_DOT_SLASH;
    return BYTES_DOT;
  }
  let bufOffset: usize;
  // Translated from the following JS code:
  //   if (trailingSeparator)
  //     path += '/';
  if (trailingSeparator) {
    bufOffset = bufSize;
    bufSize++;
    buf[bufOffset] = CHAR_FORWARD_SLASH;
    buf[bufSize] = 0;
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
    buf[0] = CHAR_FORWARD_SLASH;
    buf[bufSize] = 0;
  }
  return buf.subarray(0, bufSize);
}

/**
 * Based on Node v21.6.1 path.win32.normalize
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L308
 */
export function normalizeWindowsT(path: Uint8Array, buf: Uint8Array): View<Uint8Array> {
  // validateString of `path` is performed in pub fn normalize.
  const len = path.length;
  if (len === 0) return BYTES_DOT;
  // Moved `rootEnd`, `device`, and `_isAbsolute` initialization after
  // the `if (len == 1)` check.
  const byte0 = path[0];
  // Try to match a root
  if (len === 1) {
    // `path` contains just a single char, exit early to avoid
    // unnecessary work
    if (isSeparator(byte0)) return BYTES_BACKSLASH;
    // Borrowck: copy single char into buf since path may not outlive buf.
    buf[0] = byte0;
    return buf.subarray(0, 1);
  }
  let rootEnd: usize = 0;
  // Backed by buf.
  // Borrowck: track device length instead of slice into buf.
  let deviceLen: usize | null = null;
  // Prefix with _ to avoid shadowing the identifier in the outer scope.
  let isAbsolute: boolean = false;
  let bufOffset: usize;
  let bufSize: usize;
  if (isSeparator(byte0)) {
    // If we started with a separator, we know we at least have an absolute
    // path of some kind (UNC or otherwise)
    isAbsolute = true;
    if (isSeparator(path[1])) {
      // Matched double path separator at beginning
      let j: usize = 2;
      let last: usize = j;
      // Match 1 or more non-path separators
      while (j < len && !isSeparator(path[j])) j++;
      if (j < len && j !== last) {
        const firstPart = path.subarray(last, j);
        // Matched!
        last = j;
        // Match 1 or more path separators
        while (j < len && isSeparator(path[j])) j++;
        if (j < len && j !== last) {
          // Matched!
          last = j;
          // Match 1 or more non-path separators
          while (j < len && !isSeparator(path[j])) j++;
          if (j === len) {
            // Translated from the following JS code:
            //   return `\\\\${firstPart}\\${StringPrototypeSlice(path, last)}\\`;
            bufSize = 2;
            buf[0] = CHAR_BACKWARD_SLASH;
            buf[1] = CHAR_BACKWARD_SLASH;
            bufOffset = bufSize;
            bufSize += firstPart.length;
            buf.subarray(bufOffset, bufSize).set(firstPart);
            bufOffset = bufSize;
            bufSize++;
            buf[bufOffset] = CHAR_BACKWARD_SLASH;
            bufOffset = bufSize;
            bufSize += len - last;
            buf.subarray(bufOffset, bufSize).set(path.subarray(last, len));
            bufOffset = bufSize;
            bufSize++;
            buf[bufOffset] = CHAR_BACKWARD_SLASH;
            return buf.subarray(0, bufSize);
          }
          if (j !== last) {
            // Translated from the following JS code:
            //   device =
            //     `\\\\${firstPart}\\${StringPrototypeSlice(path, last, j)}`;
            //   rootEnd = j;
            bufSize = 2;
            buf[0] = CHAR_BACKWARD_SLASH;
            buf[1] = CHAR_BACKWARD_SLASH;
            bufOffset = bufSize;
            bufSize += firstPart.length;
            buf.subarray(bufOffset, bufSize).set(firstPart);
            bufOffset = bufSize;
            bufSize++;
            buf[bufOffset] = CHAR_BACKWARD_SLASH;
            bufOffset = bufSize;
            bufSize += j - last;
            buf.subarray(bufOffset, bufSize).set(path.subarray(last, j));
            deviceLen = bufSize;
            rootEnd = j;
          }
        }
      }
    } else {
      rootEnd = 1;
    }
  } else if (isWindowsDeviceRootT(byte0) && path[1] === CHAR_COLON) {
    // Possible device root
    buf[0] = byte0;
    buf[1] = CHAR_COLON;
    deviceLen = 2;
    rootEnd = 2;
    if (len > 2 && isSeparator(path[2])) {
      // Treat separator following drive name as an absolute path
      // indicator
      isAbsolute = true;
      rootEnd = 3;
    }
  }
  bufOffset = (deviceLen !== null ? deviceLen : 0) + (isAbsolute ? 1 : 0);
  // Backed by buf at an offset of  device.len + 1 if _isAbsolute is true.
  let tailLen: usize =
    rootEnd < len ? normalizeStringT(true, path.subarray(rootEnd, len), !isAbsolute, CHAR_BACKWARD_SLASH, buf.subarray(bufOffset)) : 0;
  if (tailLen === 0 && !isAbsolute) {
    buf[bufOffset] = CHAR_DOT;
    tailLen = 1;
  }
  if (tailLen > 0 && isSeparator(path[len - 1])) {
    // Translated from the following JS code:
    //   tail += '\\';
    buf[bufOffset + tailLen] = CHAR_BACKWARD_SLASH;
    tailLen++;
  }
  bufSize = bufOffset + tailLen;
  // Translated from the following JS code:
  //   if (device === undefined) {
  //     return isAbsolute ? `\\${tail}` : tail;
  //   }
  //   return isAbsolute ? `${device}\\${tail}` : `${device}${tail}`;
  if (isAbsolute) {
    bufOffset--;
    // Prepend the separator.
    buf[bufOffset] = CHAR_BACKWARD_SLASH;
  }
  return buf.subarray(0, bufSize);
}
