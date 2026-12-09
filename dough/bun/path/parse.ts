import { int } from "dough";
import { NOTHING, bytesOf } from "../rust/bytes.ts";
import { isSeparator } from "./directory.ts";
import { CHAR_COLON, CHAR_DOT, CHAR_FORWARD_SLASH, PathParsed, isWindowsDeviceRootT } from "./parts.ts";

const BYTES_SLASH = bytesOf("/");

export function parsePosixT(path: Uint8Array): PathParsed {
  // validateString of `path` is performed in pub fn parse.
  const len = path.length;
  if (len === 0) return PathParsed.initial();
  let root: View<Uint8Array> = NOTHING;
  let dir: View<Uint8Array> = NOTHING;
  let base: View<Uint8Array> = NOTHING;
  let ext: View<Uint8Array> = NOTHING;
  // Prefix with _ to avoid shadowing the identifier in the outer scope.
  let name: View<Uint8Array> = NOTHING;
  // Prefix with _ to avoid shadowing the identifier in the outer scope.
  const isAbsolute = path[0] === CHAR_FORWARD_SLASH;
  let start: usize = 0;
  if (isAbsolute) {
    root = BYTES_SLASH;
    start = 1;
  }
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let startDot: usize | null = null;
  let startPart: usize = 0;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  let iI64: int = len - 1;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let preDotState: usize | null = 0;
  // Get non-dir info
  while (iI64 >= start) {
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
  if (end !== null) {
    const end2: usize = end;
    const preDotState2 = preDotState !== null ? preDotState : 0;
    const startDot2 = startDot !== null ? startDot : 0;
    if (startPart === 0 && isAbsolute) {
      start = 1;
    } else {
      start = startPart;
    }
    if (
      startDot === null ||
      (preDotState !== null && preDotState2 === 0) ||
      (preDotState2 === 1 && startDot2 === end2 - 1 && startDot2 === startPart + 1)
    ) {
      name = path.subarray(start, end2);
      base = name;
    } else {
      name = path.subarray(start, startDot2);
      base = path.subarray(start, end2);
      ext = path.subarray(startDot2, end2);
    }
  }
  if (startPart > 0) {
    dir = path.subarray(0, startPart - 1);
  } else if (isAbsolute) {
    dir = BYTES_SLASH;
  }
  return new PathParsed(root, dir, base, ext, name);
}

export function parseWindowsT(path: Uint8Array): PathParsed {
  // validateString of `path` is performed in pub fn parse.
  let root: View<Uint8Array> = NOTHING;
  let dir: View<Uint8Array> = NOTHING;
  let base: View<Uint8Array> = NOTHING;
  let ext: View<Uint8Array> = NOTHING;
  // Prefix with _ to avoid shadowing the identifier in the outer scope.
  let name: View<Uint8Array> = NOTHING;
  const len = path.length;
  if (len === 0) return new PathParsed(root, dir, base, ext, name);
  let rootEnd: usize = 0;
  let byte: u8 = path[0];
  if (len === 1) {
    if (isSeparator(byte)) {
      // `path` contains just a path separator, exit early to avoid
      // unnecessary work
      root = path;
      dir = path;
    } else {
      base = path;
      name = path;
    }
    return new PathParsed(root, dir, base, ext, name);
  }
  // Try to match a root
  if (isSeparator(byte)) {
    rootEnd = 1;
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
            rootEnd = j;
          } else if (j !== last) {
            // We matched a UNC root with leftovers
            rootEnd = j + 1;
          }
        }
      }
    }
  } else if (isWindowsDeviceRootT(byte) && path[1] === CHAR_COLON) {
    // Possible device root
    if (len <= 2) {
      // `path` contains just a drive root, exit early to avoid
      // unnecessary work
      root = path;
      dir = path;
      return new PathParsed(root, dir, base, ext, name);
    }
    rootEnd = 2;
    if (isSeparator(path[2])) {
      if (len === 3) {
        // `path` contains just a drive root, exit early to avoid
        // unnecessary work
        root = path;
        dir = path;
        return new PathParsed(root, dir, base, ext, name);
      }
      rootEnd = 3;
    }
  }
  if (rootEnd > 0) root = path.subarray(0, rootEnd);
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let startDot: usize | null = null;
  let startPart: usize = rootEnd;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let end: usize | null = null;
  let matchedSlash: boolean = true;
  let iI64: int = len - 1;
  // We use an optional value instead of -1, as in Node code, for easier number type use.
  let preDotState: usize | null = 0;
  // Get non-dir info
  while (iI64 >= rootEnd) {
    const i = iI64;
    byte = path[i];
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
  if (end !== null) {
    const end2: usize = end;
    const preDotState2 = preDotState !== null ? preDotState : 0;
    const startDot2 = startDot !== null ? startDot : 0;
    if (
      startDot === null ||
      (preDotState !== null && preDotState2 === 0) ||
      (preDotState2 === 1 && startDot2 === end2 - 1 && startDot2 === startPart + 1)
    ) {
      // Prefix with _ to avoid shadowing the identifier in the outer scope.
      name = path.subarray(startPart, end2);
      base = name;
    } else {
      name = path.subarray(startPart, startDot2);
      base = path.subarray(startPart, end2);
      ext = path.subarray(startDot2, end2);
    }
  }
  // If the directory is the root, use the entire root as the `dir` including
  // the trailing slash if any (`C:\abc` -> `C:\`). Otherwise, strip out the
  // trailing slash (`C:\abc\def` -> `C:\abc`).
  if (startPart > 0 && startPart !== rootEnd) {
    dir = path.subarray(0, startPart - 1);
  } else {
    dir = root;
  }
  return new PathParsed(root, dir, base, ext, name);
}
