import { ch, int } from "dough";
import { NOTHING, isSameLowered, lower } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { MAX_PATH_BYTES, copiedTo, isSeparator, workingDirectory } from "./directory.ts";
import {
  CHAR_BACKWARD_SLASH,
  CHAR_COLON,
  CHAR_DOT,
  CHAR_FORWARD_SLASH,
  CHAR_QUESTION_MARK,
  isWindowsDeviceRootT,
  posixCwdT,
  writeDot,
} from "./parts.ts";
import { normalizeStringT } from "./join.ts";

/**
 * Based on Node v21.6.1 path.posix.resolve:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1095
 */
export function resolvePosixT(paths: Bytes[], buf: Uint8Array, buf2: Uint8Array): View<Uint8Array> {
  // Backed by expandable buf2 because resolvedPath may be long.
  // We use buf2 here because resolvePosixT is called by other methods and using
  // buf2 here avoids stepping on others' toes.
  let resolvedPathLen: usize = 0;
  let resolvedAbsolute: boolean = false;
  let bufSize: usize;
  let iI64: int = paths.length === 0 ? -1 : paths.length - 1;
  while (iI64 > -2 && !resolvedAbsolute) {
    // Borrowck: `path` may borrow from tmp_buf which lives
    // in this scope; copy into buf2 before reusing.
    // Sized to the larger of the two T variants.
    let tmpBuf: Uint8Array;
    let path: View<Uint8Array>;
    if (iI64 >= 0) {
      path = paths[iI64];
    } else {
      // cwd is limited to MAX_PATH_BYTES.
      tmpBuf = new Uint8Array(32767);
      path = posixCwdT(tmpBuf);
    }
    // validateString of `path` is performed in pub fn resolve.
    const len = path.length;
    // Skip empty paths.
    if (len === 0) {
      iI64--;
      continue;
    }
    // Translated from the following JS code:
    //   resolvedPath = `${path}/${resolvedPath}`;
    if (resolvedPathLen > 0) {
      const bufOffset = len + 1;
      // Move all bytes to the right by path.len + 1 for the separator.
      // Use copy_within because resolvedPath and buf2 overlap.
      buf2.copyWithin(bufOffset, 0, resolvedPathLen);
    }
    bufSize = len;
    buf2.subarray(0, bufSize).set(path);
    bufSize++;
    buf2[len] = CHAR_FORWARD_SLASH;
    bufSize += resolvedPathLen;
    buf2[bufSize] = 0;
    resolvedPathLen = bufSize;
    resolvedAbsolute = path[0] === CHAR_FORWARD_SLASH;
    iI64--;
  }
  // Exit early for empty path.
  if (resolvedPathLen === 0) return writeDot(buf);
  // Normalize the path
  const normalizedLen = normalizeStringT(false, buf2.subarray(0, resolvedPathLen), !resolvedAbsolute, CHAR_FORWARD_SLASH, buf);
  // resolvedPath is now backed by buf.
  resolvedPathLen = normalizedLen;
  // Translated from the following JS code:
  //   if (resolvedAbsolute) {
  //     return `/${resolvedPath}`;
  //   }
  if (resolvedAbsolute) {
    bufSize = resolvedPathLen + 1;
    // Use copy_within because resolvedPath and buf overlap.
    buf.copyWithin(1, 0, resolvedPathLen);
    buf[0] = CHAR_FORWARD_SLASH;
    buf[bufSize] = 0;
    return buf.subarray(0, bufSize);
  }
  // Translated from the following JS code:
  //   return resolvedPath.length > 0 ? resolvedPath : '.';
  return resolvedPathLen > 0 ? buf.subarray(0, resolvedPathLen) : writeDot(buf);
}

const enum DeviceKind {
  /** `C:` */
  Drive,
  /** `\\server\share` */
  Unc,
}
type Device =
  | { readonly kind: DeviceKind.Drive; readonly value: u8 }
  | { readonly kind: DeviceKind.Unc; readonly a: View<Uint8Array>; readonly b: View<Uint8Array> };

/**
 * Based on Node v21.6.1 path.win32.resolve:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L162
 */
export function resolveWindowsT(paths: Bytes[], buf: Uint8Array, buf2: Uint8Array): View<Uint8Array> {
  // Sized to the larger of the two T variants.
  const tmpBuf: Uint8Array = new Uint8Array(32768);
  // Taken by the last iteration.
  let cwdBuf: View<Uint8Array> = tmpBuf;
  let resolvedDevice: Device | null = null;
  // Backed by expandable buf2 because resolvedTail may be long.
  // We use buf2 here because resolvePosixT is called by other methods and using
  // buf2 here avoids stepping on others' toes.
  let resolvedTailLen: usize = 0;
  let resolvedAbsolute: boolean = false;
  let iI64: int = paths.length === 0 ? -1 : paths.length - 1;
  while (iI64 > -2) {
    let path: View<Uint8Array>;
    if (iI64 >= 0) {
      const p = paths[iI64];
      // Skip empty paths.
      if (p.length === 0) {
        iI64--;
        continue;
      }
      path = p;
    } else if (resolvedDevice !== null && resolvedDevice.kind === DeviceKind.Drive) {
      const drive = resolvedDevice.value;
      const cwdBuf2 = cwdBuf;
      cwdBuf = NOTHING;
      const envPathLen: usize | null = null;
      const len = envPathLen !== null ? envPathLen : copiedTo(cwdBuf2, workingDirectory()).length;
      // Translated from the following JS code:
      //   if (path === undefined ||
      //     (StringPrototypeToLowerCase(StringPrototypeSlice(path, 0, 2)) !==
      //     StringPrototypeToLowerCase(resolvedDevice) &&
      //     StringPrototypeCharCodeAt(path, 2) === CHAR_BACKWARD_SLASH)) {
      if (len > 2 && cwdBuf2[2] === CHAR_BACKWARD_SLASH && !isSameLowered(cwdBuf2.subarray(0, 2), new Uint8Array([drive, CHAR_COLON]))) {
        // Translated from the following JS code:
        //   path = `${resolvedDevice}\\`;
        cwdBuf2[0] = drive;
        cwdBuf2[1] = CHAR_COLON;
        path = cwdBuf2.subarray(0, 3);
      } else {
        path = cwdBuf2.subarray(0, len);
      }
    } else {
      const old = cwdBuf;
      cwdBuf = NOTHING;
      path = copiedTo(old, workingDirectory());
    }
    const len = path.length;
    let rootEnd: usize = 0;
    let device: Device | null = null;
    // Prefix with _ to avoid shadowing the identifier in the outer scope.
    let isAbsolute: boolean = false;
    const byte0 = len > 0 ? path[0] : 0;
    // Try to match a root
    if (len === 1) {
      if (isSeparator(byte0)) {
        // `path` contains just a path separator
        rootEnd = 1;
        isAbsolute = true;
      }
    } else if (isSeparator(byte0)) {
      // If we started with a separator, we know we at least have an
      // absolute path of some kind (UNC or otherwise)
      isAbsolute = true;
      if (isSeparator(path[1])) {
        // Matched double path separator at the beginning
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
            if (j === len || j !== last) {
              // Translated from the following JS code:
              //   device =
              //     `\\\\${firstPart}\\${StringPrototypeSlice(path, last, j)}`;
              //   rootEnd = j;
              device = { kind: DeviceKind.Unc, a: firstPart, b: path.subarray(last, j) };
              rootEnd = j;
            }
          }
        }
      } else {
        rootEnd = 1;
      }
    } else if (isWindowsDeviceRootT(byte0) && path[1] === CHAR_COLON) {
      // Possible device root
      device = { kind: DeviceKind.Drive, value: byte0 };
      rootEnd = 2;
      if (len > 2 && isSeparator(path[2])) {
        // Treat separator following the drive name as an absolute path
        // indicator
        isAbsolute = true;
        rootEnd = 3;
      }
    }
    let a: u8;
    let b: u8;
    if (device !== null) {
      if (device !== null && resolvedDevice === null) {
        resolvedDevice = device;
      } else if (
        device === null ||
        device.kind !== DeviceKind.Drive ||
        !((a = device.value), resolvedDevice !== null) ||
        resolvedDevice.kind !== DeviceKind.Drive ||
        !((b = resolvedDevice.value), lower(a) === lower(b))
      ) {
        // This path points to another device, so it is not applicable
        iI64--;
        continue;
      }
    }
    if (resolvedAbsolute) {
      if (resolvedDevice !== null) break;
    } else {
      // Translated from the following JS code:
      //   resolvedTail = `${StringPrototypeSlice(path, rootEnd)}\\${resolvedTail}`;
      const sliceLen = len - rootEnd;
      if (resolvedTailLen > 0) {
        const bufOffset = sliceLen + 1;
        // Move all bytes to the right by path slice.len + 1 for the separator
        // Use copy_within because resolvedTail and buf2 overlap.
        buf2.copyWithin(bufOffset, 0, resolvedTailLen);
      }
      buf2[sliceLen] = CHAR_BACKWARD_SLASH;
      buf2.subarray(0, sliceLen).set(path.subarray(rootEnd));
      resolvedTailLen += sliceLen + 1;
      resolvedAbsolute = isAbsolute;
      if (isAbsolute && resolvedDevice !== null) break;
    }
    iI64--;
  }
  // Exit early for empty path.
  if (resolvedTailLen === 0) return writeDot(buf);
  // Normalize the tail path
  const normalizedLen = normalizeStringT(true, buf2.subarray(0, resolvedTailLen), !resolvedAbsolute, CHAR_BACKWARD_SLASH, buf);
  // resolvedTail is now backed by buf.
  resolvedTailLen = normalizedLen;
  const resolvedDeviceLen =
    resolvedDevice === null
      ? 0
      : resolvedDevice !== null && resolvedDevice.kind === DeviceKind.Drive
        ? 2
        : 2 + resolvedDevice.a.length + 1 + resolvedDevice.b.length;
  // Translated from the following JS code:
  //   resolvedAbsolute ? `${resolvedDevice}\\${resolvedTail}`
  //   : `${resolvedDevice}${resolvedTail}` || '.'
  const bufOffset = resolvedDeviceLen + (resolvedAbsolute ? 1 : 0);
  const bufSize = bufOffset + resolvedTailLen;
  if (bufSize === 0) return writeDot(buf);
  buf[bufSize] = 0;
  // Use copy_within because resolvedTail and buf overlap.
  buf.copyWithin(bufOffset, 0, resolvedTailLen);
  if (resolvedAbsolute) buf[resolvedDeviceLen] = CHAR_BACKWARD_SLASH;
  if (resolvedDevice !== null) {
    if (resolvedDevice !== null && resolvedDevice.kind === DeviceKind.Drive) {
      const drive = resolvedDevice.value;
      buf[0] = drive;
      buf[1] = CHAR_COLON;
    } else {
      const { a: server, b: share } = resolvedDevice;
      const serverEnd = 2 + server.length;
      buf[0] = CHAR_BACKWARD_SLASH;
      buf[1] = CHAR_BACKWARD_SLASH;
      buf.subarray(2, serverEnd).set(server);
      buf[serverEnd] = CHAR_BACKWARD_SLASH;
      buf.subarray(serverEnd + 1, resolvedDeviceLen).set(share);
    }
  }
  return buf.subarray(0, bufSize);
}

/**
 * Based on Node v21.6.1 path.win32.toNamespacedPath:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L622
 */
export function toNamespacedPathWindowsT(path: Bytes, buf: Uint8Array, buf2: Uint8Array): View<Uint8Array> {
  // validateString of `path` is performed in pub fn toNamespacedPath.
  // Backed by buf.
  // Borrowck: capture length, then re-borrow buf.
  const resolvedLen = resolveWindowsT([path], buf, buf2).length;
  const len = resolvedLen;
  if (len <= 2) {
    buf.subarray(0, path.length).set(path);
    buf[path.length] = 0;
    return buf.subarray(0, path.length);
  }
  let bufOffset: usize;
  let bufSize: usize;
  const byte0 = buf[0];
  if (byte0 === CHAR_BACKWARD_SLASH) {
    if (buf[1] === CHAR_BACKWARD_SLASH) {
      const byte2 = buf[2];
      if (byte2 !== CHAR_QUESTION_MARK && byte2 !== CHAR_DOT) {
        // Translated from the following JS code:
        //   return `\\\\?\\UNC\\${StringPrototypeSlice(resolvedPath, 2)}`;
        bufOffset = 6;
        bufSize = len + 6;
        // Move all bytes to the right by 6 so that the first two bytes are
        // overwritten by "\\\\?\\UNC\\" which is 8 bytes long.
        // Use copy_within because resolvedPath and buf overlap.
        buf.copyWithin(bufOffset, 0, len);
        buf[0] = CHAR_BACKWARD_SLASH;
        buf[1] = CHAR_BACKWARD_SLASH;
        buf[2] = CHAR_QUESTION_MARK;
        buf[3] = CHAR_BACKWARD_SLASH;
        buf[4] = ch("U");
        buf[5] = ch("N");
        buf[6] = ch("C");
        buf[7] = CHAR_BACKWARD_SLASH;
        buf[bufSize] = 0;
        return buf.subarray(0, bufSize);
      }
    }
  } else if (isWindowsDeviceRootT(byte0) && buf[1] === CHAR_COLON && buf[2] === CHAR_BACKWARD_SLASH) {
    // Translated from the following JS code:
    //   return `\\\\?\\${resolvedPath}`
    bufOffset = 4;
    bufSize = len + 4;
    // Move all bytes to the right by 4
    // Use copy_within because resolvedPath and buf overlap.
    buf.copyWithin(bufOffset, 0, len);
    buf[0] = CHAR_BACKWARD_SLASH;
    buf[1] = CHAR_BACKWARD_SLASH;
    buf[2] = CHAR_QUESTION_MARK;
    buf[3] = CHAR_BACKWARD_SLASH;
    buf[bufSize] = 0;
    return buf.subarray(0, bufSize);
  }
  return buf.subarray(0, resolvedLen);
}

/** How long each of the two buffers of [`resolve_posix_t`] and [`resolve_windows_t`] has to be. */
export function resolveBufLen(isWindows: boolean, paths: Bytes[]): usize {
  // Adding 8 bytes when Windows for the possible UNC root.
  let bufLen: usize = isWindows ? 8 : 0;
  for (const path of paths) bufLen += bufLen > 0 && path.length !== 0 ? path.length + 1 : path.length;
  // When no path is absolute, the CWD (up to MAX_PATH_SIZE bytes) is prepended
  // with a separator. Account for this to prevent buffer overflow.
  bufLen += MAX_PATH_BYTES + 1;
  bufLen = Math.max(bufLen, MAX_PATH_BYTES);
  // +2 to account for separator and null terminator during path resolution.
  return bufLen + 2;
}

/** How long each of the three buffers of [`relative_posix_t`] and [`relative_windows_t`] has to be. */
export function relativeBufLen(from: Uint8Array, to: Uint8Array): usize {
  // Account for CWD (up to MAX_PATH_SIZE) that resolve may prepend, and for
  // worst-case ".." expansion: each 2-byte path component (e.g. "a/") generates
  // 3 bytes of output ("/..", ~1.5x). Use 2x as a safe upper bound.
  const bufLen = Math.max((from.length + MAX_PATH_BYTES + 1) * 2 + to.length + MAX_PATH_BYTES + 1, MAX_PATH_BYTES);
  // +1 for null terminator.
  return bufLen + 1;
}

/** How long each of the two buffers of [`to_namespaced_path_windows_t`] has to be. */
export function toNamespacedPathBufLen(path: Uint8Array): usize {
  // Account for CWD (up to MAX_PATH_SIZE) that resolve may prepend to relative paths.
  const bufLen = Math.max(path.length + MAX_PATH_BYTES + 1, MAX_PATH_BYTES);
  // +8 for possible UNC prefix, +1 for null terminator.
  return bufLen + 8 + 1;
}

/** How long each of the two buffers of [`join_posix_t`] and [`join_windows_t`] has to be. */
export function joinBufLen(isWindows: boolean, paths: Bytes[]): usize {
  // Adding 8 bytes when Windows for the possible UNC root.
  let bufLen: usize = isWindows ? 8 : 0;
  for (const path of paths) bufLen += path.length !== 0 ? path.length + 1 : path.length;
  return Math.max(bufLen, MAX_PATH_BYTES);
}

/** How long the buffer of [`normalize_posix_t`] and [`normalize_windows_t`] has to be. */
export function normalizeBufLen(path: Uint8Array): usize {
  return Math.max(path.length, MAX_PATH_BYTES) + 1;
}
