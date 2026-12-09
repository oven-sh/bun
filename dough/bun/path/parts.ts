import { ch, int } from "dough";
import { NOTHING, bytesOf, isSame } from "../rust/bytes.ts";
import { copiedTo, isSeparator, workingDirectory } from "./directory.ts";

const BYTES_DOT = bytesOf(".");
const BYTES_SLASH_SLASH = bytesOf("//");
const BYTES_SLASH = bytesOf("/");

export const CHAR_BACKWARD_SLASH = ch("\\");

export const CHAR_COLON = ch(":");

export const CHAR_DOT = ch(".");

export const CHAR_FORWARD_SLASH = ch("/");

export const CHAR_QUESTION_MARK = ch("?");

/**
 * Based on Node v21.6.1 path.parse:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L919
 * The structs returned by parse methods.
 */
export class PathParsed implements Value {
  constructor(
    readonly root: View<Uint8Array>,
    readonly dir: View<Uint8Array>,
    readonly base: View<Uint8Array>,
    readonly ext: View<Uint8Array>,
    readonly name: View<Uint8Array>,
  ) {}

  static initial(): PathParsed {
    return new PathParsed(NOTHING, NOTHING, NOTHING, NOTHING, NOTHING);
  }
}

/** Writes `.` to `buf`: `relative_*_t` index `buf` by the length that `resolve_*_t` returns. */
export function writeDot(buf: Uint8Array): View<Uint8Array> {
  buf[0] = CHAR_DOT;
  return buf.subarray(0, 1);
}

/**
 * Based on Node v21.6.1 private helper posixCwd:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1074
 */
export function posixCwdT(buf: Uint8Array): View<Uint8Array> {
  const cwd = copiedTo(buf, workingDirectory());
  const len = cwd.length;
  if (len === 0) return cwd;
  return cwd;
}

/**
 * Based on Node v21.6.1 path.posix.basename:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1309
 */
export function basenamePosixT(path: Uint8Array, suffix: Uint8Array | null): View<Uint8Array> {
  // validateString of `path` is performed in pub fn basename.
  const len = path.length;
  // Exit early for easier number type use.
  if (len === 0) return NOTHING;
  let start: usize = 0;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  const suffix2 = suffix !== null ? suffix : NOTHING;
  const suffixLen = suffix2.length;
  if (suffix !== null && suffixLen > 0 && suffixLen <= len) {
    if (isSame(suffix2, path)) return NOTHING;
    // We use an optional value instead of -1, as in Node code, for easier number type use.
    let extIdx: usize | null = suffixLen - 1;
    // We use an optional value instead of -1, as in Node code, for easier number type use.
    let firstNonSlashEnd: usize | null = null;
    let iI64: int = len - 1;
    while (iI64 >= start) {
      const i = iI64;
      const byte = path[i];
      if (byte === CHAR_FORWARD_SLASH) {
        if (!matchedSlash) {
          start = i + 1;
          break;
        }
      } else {
        if (firstNonSlashEnd === null) {
          // We saw the first non-path separator, remember this index in case
          // we need it if the extension ends up not matching
          matchedSlash = false;
          firstNonSlashEnd = i + 1;
        }
        if (extIdx !== null) {
          const extIx: usize = extIdx;
          if (byte === suffix2[extIx]) {
            if (extIx === 0) {
              // We matched the extension, so mark this as the end of our path
              // component
              end = i;
              extIdx = null;
            } else {
              extIdx = extIx - 1;
            }
          } else {
            // Extension does not match, so our result is the entire path
            // component
            extIdx = null;
            end = firstNonSlashEnd;
          }
        }
      }
      iI64--;
    }
    if (end !== null) {
      const end2: usize = end;
      if (start === end2) return path.subarray(start, firstNonSlashEnd!);
      return path.subarray(start, end2);
    }
    return path.subarray(start, len);
  }
  let iI64: int = len - 1;
  while (iI64 > -1) {
    const i = iI64;
    const byte = path[i];
    if (byte === CHAR_FORWARD_SLASH) {
      if (!matchedSlash) {
        start = i + 1;
        break;
      }
    } else if (end === null) {
      // We saw the first non-path separator, mark this as the end of our
      // path component
      matchedSlash = false;
      end = i + 1;
    }
    iI64--;
  }
  return end !== null ? path.subarray(start, end) : NOTHING;
}

/**
 * Based on Node v21.6.1 path.win32.basename:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L753
 */
export function basenameWindowsT(path: Uint8Array, suffix: Uint8Array | null): View<Uint8Array> {
  // validateString of `path` is performed in pub fn basename.
  const len = path.length;
  // Exit early for easier number type use.
  if (len === 0) return NOTHING;
  let start: usize = 0;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  // Check for a drive letter prefix so as not to mistake the following
  // path separator as an extra separator at the end of the path that can be
  // disregarded
  if (len >= 2 && isWindowsDeviceRootT(path[0]) && path[1] === CHAR_COLON) start = 2;
  const suffix2 = suffix !== null ? suffix : NOTHING;
  const suffixLen = suffix2.length;
  if (suffix !== null && suffixLen > 0 && suffixLen <= len) {
    if (isSame(suffix2, path)) return NOTHING;
    // We use an optional value instead of -1, as in Node code, for easier number type use.
    let extIdx: usize | null = suffixLen - 1;
    // We use an optional value instead of -1, as in Node code, for easier number type use.
    let firstNonSlashEnd: usize | null = null;
    let iI64: int = len - 1;
    while (iI64 >= start) {
      const i = iI64;
      const byte = path[i];
      if (isSeparator(byte)) {
        if (!matchedSlash) {
          start = i + 1;
          break;
        }
      } else {
        if (firstNonSlashEnd === null) {
          // We saw the first non-path separator, remember this index in case
          // we need it if the extension ends up not matching
          matchedSlash = false;
          firstNonSlashEnd = i + 1;
        }
        if (extIdx !== null) {
          const extIx: usize = extIdx;
          if (byte === suffix2[extIx]) {
            if (extIx === 0) {
              // We matched the extension, so mark this as the end of our path
              // component
              end = i;
              extIdx = null;
            } else {
              extIdx = extIx - 1;
            }
          } else {
            // Extension does not match, so our result is the entire path
            // component
            extIdx = null;
            end = firstNonSlashEnd;
          }
        }
      }
      iI64--;
    }
    if (end !== null) {
      const end2: usize = end;
      if (start === end2) return path.subarray(start, firstNonSlashEnd!);
      return path.subarray(start, end2);
    }
    return path.subarray(start, len);
  }
  let iI64: int = len - 1;
  while (iI64 >= start) {
    const i = iI64;
    const byte = path[i];
    if (isSeparator(byte)) {
      if (!matchedSlash) {
        start = i + 1;
        break;
      }
    } else if (end === null) {
      matchedSlash = false;
      end = i + 1;
    }
    iI64--;
  }
  return end !== null ? path.subarray(start, end) : NOTHING;
}

/**
 * Based on Node v21.6.1 path.posix.dirname:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1278
 */
export function dirnamePosixT(path: Uint8Array): View<Uint8Array> {
  // validateString of `path` is performed in pub fn dirname.
  const len = path.length;
  if (len === 0) return BYTES_DOT;
  const hasRoot = path[0] === CHAR_FORWARD_SLASH;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  let i: usize = len - 1;
  while (i >= 1) {
    if (path[i] === CHAR_FORWARD_SLASH) {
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
    const end2: usize = end;
    if (hasRoot && end2 === 1) return BYTES_SLASH_SLASH;
    return path.subarray(0, end2);
  }
  if (hasRoot) return BYTES_SLASH;
  return BYTES_DOT;
}

/**
 * Based on Node v21.6.1 path.win32.dirname:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L657
 */
export function dirnameWindowsT(path: Uint8Array): View<Uint8Array> {
  // validateString of `path` is performed in pub fn dirname.
  const len = path.length;
  if (len === 0) return BYTES_DOT;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let rootEnd: usize | null = null;
  let offset: usize = 0;
  const byte0 = path[0];
  if (len === 1) {
    // `path` contains just a path separator, exit early to avoid
    // unnecessary work or a dot.
    if (isSeparator(byte0)) return path;
    return BYTES_DOT;
  }
  // Try to match a root
  if (isSeparator(byte0)) {
    rootEnd = 1;
    offset = 1;
    if (isSeparator(path[1])) {
      // Matched double path separator at the beginning
      let j: usize = 2;
      let last: usize = j;
      // Match 1 or more non-path separators
      while (j < len && !isSeparator(path[j])) j++;
      if (j < len && j !== last) {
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
            // We matched a UNC root only
            return path;
          }
          if (j !== last) {
            // Offset by 1 to include the separator after the UNC root to
            // treat it as a "normal root" on top of a (UNC) root
            offset = j + 1;
            rootEnd = offset;
          }
        }
      }
    }
  } else if (isWindowsDeviceRootT(byte0) && path[1] === CHAR_COLON) {
    if (len > 2 && isSeparator(path[2])) {
      offset = 3;
    } else {
      offset = 2;
    }
    rootEnd = offset;
  }
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  let iI64: int = len - 1;
  while (iI64 >= offset) {
    const i = iI64;
    if (isSeparator(path[i])) {
      if (!matchedSlash) {
        end = i;
        break;
      }
    } else {
      // We saw the first non-path separator
      matchedSlash = false;
    }
    iI64--;
  }
  if (end !== null) {
    const end2: usize = end;
    return path.subarray(0, end2);
  }
  return rootEnd !== null ? path.subarray(0, rootEnd) : BYTES_DOT;
}

/**
 * Based on Node v21.6.1 path.posix.extname:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1388
 */
export function extnamePosixT(path: Uint8Array): View<Uint8Array> {
  // validateString of `path` is performed in pub fn extname.
  const len = path.length;
  // Exit early for easier number type use.
  if (len === 0) return NOTHING;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let startDot: usize | null = null;
  let startPart: usize = 0;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let preDotState: usize | null = 0;
  let iI64: int = len - 1;
  while (iI64 > -1) {
    const i = iI64;
    const byte = path[i];
    if (byte === CHAR_FORWARD_SLASH) {
      // If we reached a path separator that was not part of a set of path
      // separators at the end of the string, stop now
      if (!matchedSlash) {
        startPart = i + 1;
        break;
      }
      iI64--;
      continue;
    }
    if (end === null) {
      // We saw the first non-path separator, mark this as the end of our
      // extension
      matchedSlash = false;
      end = i + 1;
    }
    if (byte === CHAR_DOT) {
      if (startDot === null) {
        startDot = i;
      } else if (preDotState !== null && preDotState! !== 1) {
        preDotState = 1;
      }
    } else if (startDot !== null) {
      // We saw a non-dot and non-path separator before our dot, so we should
      // have a good chance at having a non-empty extension
      preDotState = null;
    }
    iI64--;
  }
  const end2 = end !== null ? end : 0;
  const preDotState2 = preDotState !== null ? preDotState : 0;
  const startDot2 = startDot !== null ? startDot : 0;
  if (
    startDot === null ||
    end === null ||
    (preDotState !== null && preDotState2 === 0) ||
    (preDotState2 === 1 && startDot2 === end2 - 1 && startDot2 === startPart + 1)
  )
    return NOTHING;
  return path.subarray(startDot2, end2);
}

/**
 * Based on Node v21.6.1 path.win32.extname:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L840
 */
export function extnameWindowsT(path: Uint8Array): View<Uint8Array> {
  // validateString of `path` is performed in pub fn extname.
  const len = path.length;
  // Exit early for easier number type use.
  if (len === 0) return NOTHING;
  let start: usize = 0;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let startDot: usize | null = null;
  let startPart: usize = 0;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let preDotState: usize | null = 0;
  if (len >= 2 && path[1] === CHAR_COLON && isWindowsDeviceRootT(path[0])) {
    start = 2;
    startPart = start;
  }
  let iI64: int = len - 1;
  while (iI64 >= start) {
    const i = iI64;
    const byte = path[i];
    if (isSeparator(byte)) {
      // If we reached a path separator that was not part of a set of path
      // separators at the end of the string, stop now
      if (!matchedSlash) {
        startPart = i + 1;
        break;
      }
      iI64--;
      continue;
    }
    if (end === null) {
      // We saw the first non-path separator, mark this as the end of our
      // extension
      matchedSlash = false;
      end = i + 1;
    }
    if (byte === CHAR_DOT) {
      if (startDot === null) {
        startDot = i;
      } else if (preDotState !== null) {
        const preDotState2: usize = preDotState;
        if (preDotState2 !== 1) preDotState = 1;
      }
    } else if (startDot !== null) {
      // We saw a non-dot and non-path separator before our dot, so we should
      // have a good chance at having a non-empty extension
      preDotState = null;
    }
    iI64--;
  }
  const end2 = end !== null ? end : 0;
  const preDotState2 = preDotState !== null ? preDotState : 0;
  const startDot2 = startDot !== null ? startDot : 0;
  if (
    startDot === null ||
    end === null ||
    (preDotState !== null && preDotState2 === 0) ||
    (preDotState2 === 1 && startDot2 === end2 - 1 && startDot2 === startPart + 1)
  )
    return NOTHING;
  return path.subarray(startDot2, end2);
}

/** `'A' <= byte <= 'Z' || 'a' <= byte <= 'z'` */
export function isWindowsDeviceRootT(byte: u8): boolean {
  const c = byte;
  return (ch("A") <= c && c <= ch("Z")) || (ch("a") <= c && c <= ch("z"));
}

/**
 * Based on Node v21.6.1 path.posix.isAbsolute:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L1159
 */
export function isAbsolutePosixT(path: Uint8Array): boolean {
  return path.length !== 0 && path[0] === CHAR_FORWARD_SLASH;
}

/**
 * Based on Node v21.6.1 path.win32.isAbsolute:
 * https://github.com/nodejs/node/blob/6ae20aa63de78294b18d5015481485b7cd8fbb60/lib/path.js#L406
 */
export function isAbsoluteWindowsT(path: Uint8Array): boolean {
  // validateString of `path` is performed in pub fn isAbsolute.
  const len = path.length;
  if (len === 0) return false;
  const byte0 = path[0];
  return isSeparator(byte0) || (len > 2 && isWindowsDeviceRootT(byte0) && path[1] === CHAR_COLON && isSeparator(path[2]));
}
