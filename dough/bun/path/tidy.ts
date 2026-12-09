import { ch } from "dough";
import { bytesOf, endsWith, isSame, isText } from "../rust/bytes.ts";
import { Err, Range, unreachable } from "../rust/core.ts";
import { commonPrefixLength, countSlashes, indexOfUntidySlash, lastIndexOfSlash, lastIndexOfSlashOrDot } from "./kernels.ts";

const BYTES_DOT = bytesOf(".");
const BYTES_SLASH = bytesOf("/");
const BYTES_DOT_SLASH = bytesOf("./");

const SLASH = ch("/");

const DOT = ch(".");

/** Whether the part of `path` that starts at `start` is "." or "..". */
function isDotsAt(path: Uint8Array, start: usize): boolean {
  if (
    (start + 1 === path.length && path[start] === ch(".")) ||
    (start + 2 <= path.length && path[start] === ch(".") && path[start + 1] === ch("/")) ||
    (start + 2 === path.length && path[start] === ch(".") && path[start + 1] === ch(".")) ||
    (start + 3 <= path.length && path[start] === ch(".") && path[start + 1] === ch(".") && path[start + 2] === ch("/"))
  )
    return true;
  return false;
}

/** Whether every character of `path` is ASCII and no part between two slashes is empty, "." or "..". */
export function isTidyAsciiPosix(path: Uint8Array): boolean {
  "use inline";
  return path.length !== 0 && (path[0] !== DOT || !isDotsAt(path, 0)) && indexOfUntidySlash(path, true) < 0;
}

/** Where the parts from `start` on that are kept as they are end: at a '/' in front of a part that is empty, "." or "..", or at `limit`, which is not behind a slash. */
function endOfTidyParts(path: Uint8Array, start: usize, limit: usize): usize {
  const it = indexOfUntidySlash(path.subarray(start, limit), false);
  return it >= 0 ? start + it : limit;
}

/** `normalize_string_t` in the crate root, with '/'. */
/** It goes on from the `done` bytes that are there. */
export function normalizeStringPosixLatin1(path: Uint8Array, allowAboveRoot: boolean, to: Uint8Array, done: usize = 0): usize {
  if (to.length < done + path.length) unreachable();
  const to2 = to;
  const limit = endWithoutSlashes(path, 0);
  let length: usize = done;
  let at: usize = 0;
  while (at < limit) {
    if (path[at] === SLASH) {
      at++;
      continue;
    }
    if (path[at] === DOT) {
      if (at + 1 === limit || path[at + 1] === SLASH) {
        at += 2;
        continue;
      }
      if (path[at + 1] === DOT && (at + 2 === limit || path[at + 2] === SLASH)) {
        at += 3;
        const written = to2.subarray(0, length);
        if (
          length !== 0 &&
          !isText(written, "..") &&
          (3 > written.length ||
            written[written.length - 3] !== ch("/") ||
            written[written.length - 2] !== ch(".") ||
            written[written.length - 1] !== ch("."))
        ) {
          length = lastSlash(written, length) ?? 0;
        } else if (allowAboveRoot) {
          if (length !== 0) {
            to2[length] = SLASH;
            length++;
          }
          to2[length] = DOT;
          to2[length + 1] = DOT;
          length += 2;
        }
        continue;
      }
    }
    const end = endOfTidyParts(path, at, limit);
    if (length !== 0) {
      to2[length] = SLASH;
      length++;
    }
    to2.set(path.subarray(at, at + (end - at)), length);
    length += end - at;
    at = end + 1;
  }
  return length;
}

/** [`crate::normalize_posix_t`]. `buffer` has room for two characters more than `path` has. */
export function normalizePosixLatin1(path: Uint8Array, buffer: Uint8Array): View<Uint8Array> {
  if (path.length === 0) return BYTES_DOT;
  if (buffer.length < path.length + 2) unreachable();
  const isAbsolute = path[0] === SLASH;
  const endsWithSlash = path[path.length - 1] === SLASH;
  return withEnds(buffer, normalizeStringPosixLatin1(path, !isAbsolute, buffer.subarray(1)), isAbsolute, endsWithSlash);
}

/** The parts are in `buffer` from the second byte on. */
export function withEnds(buffer: Uint8Array, written: usize, isAbsolute: boolean, endsWithSlash: boolean): View<Uint8Array> {
  let length: usize = written;
  if (length === 0) return isAbsolute ? BYTES_SLASH : !isAbsolute && endsWithSlash ? BYTES_DOT_SLASH : BYTES_DOT;
  buffer[0] = SLASH;
  if (endsWithSlash) {
    buffer[1 + length] = SLASH;
    length++;
  }
  const start = !isAbsolute ? 1 : 0;
  return buffer.subarray(start, start + (1 + length - start));
}

/** [`crate::resolve_posix_t`] of one path that is absolute. `buffer` has room for one character more than `path` has. */
export function resolveAbsolutePosixLatin1(path: Uint8Array, buffer: Uint8Array): View<Uint8Array> {
  if (buffer.length <= path.length) unreachable();
  const length = normalizeStringPosixLatin1(path, false, buffer.subarray(1));
  buffer[0] = SLASH;
  return buffer.subarray(0, 1 + length);
}

export function lastSlash(path: Uint8Array, end: usize): usize | null {
  "use inline";
  const found = lastIndexOfSlash(path.subarray(0, end));
  return found >= 0 ? found : null;
}

function lastSlashOrDot(path: Uint8Array, end: usize): usize | null {
  "use inline";
  const found = lastIndexOfSlashOrDot(path.subarray(0, end));
  return found >= 0 ? found : null;
}

/** `path.len()` less the slashes at its end, but at least `least`. */
function endWithoutSlashes(path: Uint8Array, least: usize): usize {
  let end: usize = path.length;
  while (end > least && path[end - 1] === SLASH) end--;
  return end;
}

/** [`crate::basename_posix_t`] without a suffix. */
export function basenamePosixLatin1(path: Uint8Array): Range {
  "use inline";
  const end = endWithoutSlashes(path, 0);
  const it = lastSlash(path, end);
  return new Range(it !== null ? it + 1 : 0, end);
}

/** [`crate::basename_posix_t`] with a suffix that is not empty and no longer than `path`. */
export function basenameWithoutSuffixPosixLatin1(path: Uint8Array, suffix: Uint8Array): Range {
  if (isSame(suffix, path)) return new Range(0, 0);
  const name = basenamePosixLatin1(path);
  if (name.end - name.start < suffix.length) {
    if (endsWith(suffix, path.subarray(name.start, name.end))) return new Range(name.start, path.length);
    return name;
  }
  if (name.end - name.start > suffix.length && endsWith(path.subarray(0, name.end), suffix))
    return new Range(name.start, name.end - suffix.length);
  return name;
}

/** [`crate::dirname_posix_t`]: that many of the first characters, or a literal. */
export function dirnamePosixLatin1(path: Uint8Array): usize | Err<string> {
  "use inline";
  if (path.length === 0) return new Err<string>(".");
  const end = lastSlash(path, endWithoutSlashes(path, 1));
  if (end === null) return new Err<string>(".");
  if (end !== null && end === 0) return new Err<string>("/");
  if (end !== null && end === 1 && path[0] === SLASH) return new Err<string>("//");
  return end;
}

/** [`crate::extname_posix_t`]: from the last dot of the name, unless the name starts with it or is "..". */
export function extnamePosixLatin1(path: Uint8Array): Range {
  "use inline";
  const end = endWithoutSlashes(path, 0);
  const dot = lastSlashOrDot(path, end);
  if (dot === null) return new Range(0, 0);
  if (path[dot] === SLASH || dot === 0 || path[dot - 1] === SLASH) return new Range(0, 0);
  if (dot + 1 === end && path[dot - 1] === DOT && (dot === 1 || path[dot - 2] === SLASH)) return new Range(0, 0);
  return new Range(dot, end);
}

/** [`crate::parse_posix_t`]. */
class ParsedPosixLatin1 implements Value {
  constructor(
    readonly root: Range,
    readonly dir: Range,
    readonly base: Range,
    readonly ext: Range,
    readonly name: Range,
  ) {}
}

export function parsePosixLatin1(path: Uint8Array): ParsedPosixLatin1 {
  "use inline";
  const root = path.length !== 0 && path[0] === SLASH ? 1 : 0;
  const end = endWithoutSlashes(path, root);
  // The slash that is the root ends no folder.
  const found = lastSlash(path, end);
  const slash = found !== null && found >= root ? found : null;
  const start = slash !== null ? slash + 1 : root;
  // Node's `startPart`, which stays 0 for a name right behind the root: "/.." has the extension ".".
  const startPart = slash !== null ? slash + 1 : 0;
  const found2 = lastSlashOrDot(path, end);
  const dot =
    found2 !== null && found2 > start && path[found2] === DOT && (found2 + 1 !== end || found2 !== startPart + 1 || path[startPart] !== DOT)
      ? found2
      : null;
  return new ParsedPosixLatin1(
    new Range(0, root),
    new Range(0, slash !== null ? slash : root),
    new Range(start, end),
    dot !== null ? new Range(dot, end) : new Range(0, 0),
    new Range(start, dot !== null ? dot : end),
  );
}

/** Whether every character of `path` is ASCII and [`crate::resolve_posix_t`] answers `path` as it is. */
export function isResolvedAsciiPosix(path: Uint8Array): boolean {
  return path.length !== 0 && path[0] === SLASH && (path[path.length - 1] !== SLASH || path.length === 1) && isTidyAsciiPosix(path);
}

/** The answer is ".." `ups` times with slashes between them and then `to[rest..]`, which is empty or starts with a slash unless `ups` is 0. */
class RelativePosixLatin1 implements Value {
  constructor(
    readonly ups: usize,
    readonly rest: usize,
  ) {}
}

/** [`crate::relative_posix_t`] of two paths that are [`is_resolved_ascii_posix`]. */
export function relativePosixLatin1(from: Uint8Array, to: Uint8Array): RelativePosixLatin1 {
  // Where the names of `from` start that are not in `to`, if there are any, and `rest`.
  let it: [usize | null, usize];
  found: {
    const common = commonPrefixLength(from, to);
    if (common === from.length) {
      if (common === to.length) {
        it = [null, common];
        break found;
      }
      // `to` is in the folder `from`.
      if (to[common] === SLASH) {
        it = [null, common + 1];
        break found;
      }
      if (common === 1) {
        it = [null, 1];
        break found;
      }
    } else if (common === to.length) {
      // `from` is in the folder `to`.
      if (from[common] === SLASH) {
        it = [common + 1, common];
        break found;
      }
      if (common === 1) {
        it = [1, 1];
        break found;
      }
    }
    // In front of the first name that is not in both. At the least it is the root.
    const slash = lastSlash(from, common) ?? 0;
    it = [slash + 1, slash];
  }
  const [leftFrom, rest] = it;
  return new RelativePosixLatin1(leftFrom !== null ? 1 + countSlashes(from.subarray(leftFrom)) : 0, rest);
}
