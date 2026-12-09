// `path.posix` and `path.win32` on strings, from runtime/node/path.rs. What can be said from Latin-1 alone is said first.
import { asWide, ch, latin1, makeLatin1, storeLatin1, utf8Length, withLatin1, withUtf8 } from "dough";
import { display as decoded, isAllAscii, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Range } from "../rust/core.ts";
import { isSeparator, MAX_PATH_BYTES, workingDirectory, workingDirectoryText } from "./directory.ts";
import { formatT, joinPosixT, joinWindowsT, normalizeJoinedWindows, normalizePosixT, normalizeWindowsT } from "./join.ts";
import { parsePosixT, parseWindowsT } from "./parse.ts";
import { basenamePosixT, basenameWindowsT, dirnamePosixT, dirnameWindowsT, extnamePosixT, extnameWindowsT, PathParsed } from "./parts.ts";
import { relativePosixT, relativeWindowsT } from "./relative.ts";
import * as sizes from "./resolve.ts";
import { resolvePosixT, resolveWindowsT, toNamespacedPathWindowsT } from "./resolve.ts";
import * as tidy from "./tidy.ts";

const SLASH = ch("/");
/** As long a path as is put together in `first` and `second`. */
const SHORT = 512;
const POOL_MAX = 32 * MAX_PATH_BYTES;
let pool: Bytes = new Uint8Array(0);

function scratch(length: usize): Bytes {
  if (length > POOL_MAX) return new Uint8Array(length);
  if (pool.length < length) pool = new Uint8Array(POOL_MAX);
  return pool.subarray(0, length);
}

const utf8 = (s: string): Bytes => new TextEncoder().encode(s);

/** An answer that is not ASCII has 16-bit units. */
function display(bytes: Uint8Array): string {
  return isAllAscii(bytes) ? latin1(bytes) : asWide(decoded(bytes));
}

function partOf(path: string, bytes: Uint8Array, range: Range): string {
  "use inline";
  const length = range.end - range.start;
  if (!isAllAscii(bytes.subarray(range.start, range.end))) return asWide(path.substring(range.start, range.end));
  return length > 1 && length <= 128 && length < bytes.length
    ? latin1(bytes.subarray(range.start, range.end))
    : path.substring(range.start, range.end);
}

function throughUtf8(path: string, part: (bytes: Uint8Array) => View<Uint8Array>): string {
  "use noinline";
  return withUtf8(path, bytes => display(part(bytes)));
}

export function basenameWithout(isWindows: boolean, path: string, suffix: string): string {
  "use noinline";
  const isCut = suffix.length > 0 && suffix.length <= path.length;
  const cut = (bytes: Uint8Array): string | null =>
    withLatin1(suffix, end => partOf(path, bytes, tidy.basenameWithoutSuffixPosixLatin1(bytes, end)));
  const quick = isWindows || !isCut ? null : withLatin1(path, cut);
  if (quick !== null) return quick;
  const end = isCut ? utf8(suffix) : null;
  return withUtf8(path, bytes => display(isWindows ? basenameWindowsT(bytes, end) : basenamePosixT(bytes, end)));
}

export function basename<W extends Exact<boolean>>(isWindows: W, path: string): string {
  const quick = isWindows ? null : withLatin1(path, bytes => partOf(path, bytes, tidy.basenamePosixLatin1(bytes)));
  return quick ?? basenameWithout(isWindows, path, "");
}

function dirnameOfLatin1(path: string, bytes: Uint8Array): string {
  "use inline";
  const end = tidy.dirnamePosixLatin1(bytes);
  return typeof end !== "number" ? end.error : partOf(path, bytes, new Range(0, end));
}

export function dirname<W extends Exact<boolean>>(isWindows: W, path: string): string {
  const quick = isWindows ? null : withLatin1(path, bytes => dirnameOfLatin1(path, bytes));
  return quick ?? throughUtf8(path, isWindows ? dirnameWindowsT : dirnamePosixT);
}

export function extname<W extends Exact<boolean>>(isWindows: W, path: string): string {
  const quick = isWindows ? null : withLatin1(path, bytes => partOf(path, bytes, tidy.extnamePosixLatin1(bytes)));
  return quick ?? throughUtf8(path, isWindows ? extnameWindowsT : extnamePosixT);
}

export function isAbsolute(isWindows: boolean, path: string): boolean {
  "use inline";
  return path.length > 0 && (path.charCodeAt(0) === SLASH || (isWindows && isAbsoluteWindows(path)));
}

function isAbsoluteWindows(path: string): boolean {
  const first = path.charCodeAt(0);
  if (first === ch("\\")) return true;
  const isLetter = (first | 0x20) >= ch("a") && (first | 0x20) <= ch("z");
  return path.length > 2 && isLetter && path.charCodeAt(1) === ch(":") && path.charCodeAt(2) < 128 && isSeparator(path.charCodeAt(2) & 127);
}

export class Parsed implements Value {
  constructor(
    readonly root: string,
    readonly dir: string,
    readonly base: string,
    readonly ext: string,
    readonly name: string,
  ) {}
}

function parseLatin1<R>(
  path: string,
  bytes: Uint8Array,
  make: (root: string, dir: string, base: string, ext: string, name: string) => R,
): R {
  const { root, dir, base, ext, name } = tidy.parsePosixLatin1(bytes);
  const whole = partOf(path, bytes, base);
  const stem = ext.start === ext.end ? whole : partOf(path, bytes, name);
  return make(root.end > 0 ? "/" : "", partOf(path, bytes, dir), whole, partOf(path, bytes, ext), stem);
}

export function parse<R, W extends Exact<boolean>>(
  isWindows: W,
  path: string,
  make: (root: string, dir: string, base: string, ext: string, name: string) => R,
): R {
  const quick = isWindows ? null : withLatin1(path, bytes => parseLatin1(path, bytes, make));
  if (quick !== null) return quick;
  return withUtf8(path, bytes => {
    const { root, dir, base, ext, name } = isWindows ? parseWindowsT(bytes) : parsePosixT(bytes);
    return make(display(root), display(dir), display(base), display(ext), display(name));
  });
}

const first: Bytes = new Uint8Array(SHORT + 2);
const second: Bytes = new Uint8Array(SHORT + 2);
const third: Bytes = new Uint8Array(SHORT);

/** Paths with a slash between them, put together from the last to the first. */
class Joined implements Value {
  private readonly buffer: Bytes = first;
  /** From here on the buffer is written. */
  private start: Int<0, 512> = SHORT;

  get isEmpty(): boolean {
    return this.start === SHORT;
  }

  /** Whether there was room for it. */
  prepend(part: Uint8Array): boolean {
    let start = this.start;
    if (start < SHORT) {
      if (start === 0) return false;
      this.buffer[--start] = SLASH;
    }
    if (part.length > start) return false;
    this.start = start - part.length;
    this.buffer.set(part, start - part.length);
    return true;
  }

  characters(): View<Uint8Array> {
    return this.buffer.subarray(this.start, SHORT);
  }
}

/** `path` is short and ASCII. */
const normalizeShortPosix = (path: Uint8Array): string => latin1(tidy.normalizePosixLatin1(path, second));

export function normalize<W extends Exact<boolean>>(isWindows: W, path: string): string {
  return !isWindows && withLatin1(path, bytes => tidy.isTidyAsciiPosix(bytes)) === true ? path : normalizeUntidy(isWindows, path);
}

function normalizeUntidy(isWindows: boolean, path: string): string {
  "use noinline";
  const isShort = !isWindows && path.length <= SHORT;
  const quick = isShort ? withLatin1(path, bytes => (isAllAscii(bytes) ? normalizeShortPosix(bytes) : null)) : null;
  if (quick !== null) return quick;
  return withUtf8(path, bytes => {
    const buffer = scratch(sizes.normalizeBufLen(bytes));
    const answer = isWindows ? normalizeWindowsT(bytes, buffer) : normalizePosixT(bytes, buffer);
    return bytes.length === path.length && isSame(answer, bytes) ? path : display(answer);
  });
}

/** If nothing has to be changed, they go straight to the answer. */
function joinTidy(count: int, pathAt: (i: int) => string): string | null {
  let last = count - 1;
  while (last >= 0 && pathAt(last).length === 0) last--;
  let length = 0;
  for (let i = 0; i <= last; i++) {
    const path = pathAt(i);
    if (path.length === 0) continue;
    const isTidy = (bytes: Uint8Array): boolean =>
      (length === 0 || bytes[0] !== SLASH) && (i === last || bytes[bytes.length - 1] !== SLASH) && tidy.isTidyAsciiPosix(bytes);
    if (length + path.length > SHORT || withLatin1(path, isTidy) !== true) return null;
    if (length === 0 && i === last) return path;
    length += path.length + 1;
  }
  if (length === 0) return ".";
  return makeLatin1(length - 1, bytes => {
    let at = 0;
    for (let i = 0; i <= last; i++) {
      if (pathAt(i).length === 0) continue;
      at = storeLatin1(bytes, at, pathAt(i));
      if (i < last) bytes[at++] = SLASH;
    }
  });
}

function joinLatin1(count: int, pathAt: (i: int) => string): string | null {
  let length = 0;
  let hasBegun = false;
  let isAbsolute = false;
  let endsWithSlash = false;
  for (let i = 0; i < count; i++) {
    const path = pathAt(i);
    if (path.length === 0) continue;
    if (length + path.length + 1 > SHORT) return null;
    const after = withLatin1(path, bytes => {
      isAbsolute ||= !hasBegun && bytes[0] === SLASH;
      endsWithSlash = bytes[bytes.length - 1] === SLASH;
      return tidy.normalizeStringPosixLatin1(bytes, !isAbsolute, second.subarray(1), length);
    });
    if (after === null) return null;
    length = after;
    hasBegun = true;
  }
  const joined = tidy.withEnds(second, length, isAbsolute, endsWithSlash);
  return isAllAscii(joined) ? latin1(joined) : asWide(latin1(joined));
}

/** `make` gets two buffers of that length. */
function madeInTwo(length: usize, make: (buffer: Bytes, other: Bytes) => string): string {
  const both = scratch(length * 2);
  return make(both.subarray(0, length), both.subarray(length));
}

function joinAsciiWindows(count: int, pathAt: (i: int) => string): string | null {
  let length = 0;
  let firstLength = 0;
  for (let i = 0; i < count; i++) {
    const path = pathAt(i);
    if (path.length === 0) continue;
    if (length + path.length + 1 > SHORT || utf8Length(path) !== path.length) return null;
    if (length > 0) first[length++] = ch("\\");
    length = storeLatin1(first, length, path);
    firstLength ||= length;
  }
  return length === 0 ? "." : latin1(normalizeJoinedWindows(first, length, firstLength, scratch(SHORT * 2)));
}

/** `pathAt` gives the same answer each time. */
export function join<W extends Exact<boolean>>(isWindows: W, count: int, pathAt: (i: int) => string): string {
  const quick = isWindows ? joinAsciiWindows(count, pathAt) : (joinTidy(count, pathAt) ?? joinLatin1(count, pathAt));
  if (quick !== null) return quick;
  const parts: Bytes[] = [];
  for (let i = 0; i < count; i++) if (pathAt(i).length > 0) parts.push(utf8(pathAt(i)));
  return madeInTwo(sizes.joinBufLen(isWindows, parts), (a, b) => display(isWindows ? joinWindowsT(parts, a, b) : joinPosixT(parts, a, b)));
}

function upwards(ups: usize, rest: Uint8Array): string {
  if (ups * 3 + rest.length > SHORT) return (ups === 0 ? "" : ".." + "/..".repeat(ups - 1)) + latin1(rest);
  let length = 0;
  for (let i = 0; i < ups; i++) length = storeLatin1(third, length, "../");
  length = Math.max(length - 1, 0);
  third.set(rest, length);
  return latin1(third.subarray(0, length + rest.length));
}

function relativeLatin1(from: Uint8Array, to: Uint8Array): string | null {
  if (tidy.isResolvedAsciiPosix(from) && tidy.isResolvedAsciiPosix(to)) {
    const answer = tidy.relativePosixLatin1(from, to);
    return upwards(answer.ups, to.subarray(answer.rest));
  }
  const isShortAndAbsolute = (path: Uint8Array): boolean =>
    path.length > 0 && path.length <= SHORT && path[0] === SLASH && isAllAscii(path);
  if (!isShortAndAbsolute(from) || !isShortAndAbsolute(to)) return null;
  const resolved = tidy.resolveAbsolutePosixLatin1(to, second);
  const answer = tidy.relativePosixLatin1(tidy.resolveAbsolutePosixLatin1(from, first), resolved);
  return upwards(answer.ups, resolved.subarray(answer.rest));
}

export function relative<W extends Exact<boolean>>(isWindows: W, from: string, to: string): string {
  const quick = isWindows ? null : withLatin1(from, a => withLatin1<string | null>(to, b => relativeLatin1(a, b)));
  if (quick !== null) return quick;
  if (from.length === 0 && to.length === 0) return from;
  const a = utf8(from);
  const b = utf8(to);
  const length = sizes.relativeBufLen(a, b);
  const all = scratch(length * 3);
  const x = all.subarray(0, length);
  const y = all.subarray(length, length * 2);
  const z = all.subarray(length * 2);
  return display(isWindows ? relativeWindowsT(a, b, x, y, z) : relativePosixT(a, b, x, y, z));
}

/** `joined` is absolute and short. */
function resolveJoinedPosix(joined: Uint8Array): string | null {
  if (tidy.isResolvedAsciiPosix(joined)) return latin1(joined);
  return isAllAscii(joined) ? latin1(tidy.resolveAbsolutePosixLatin1(joined, second)) : null;
}

function resolveLatin1(count: int, pathAt: (i: int) => string): string | null {
  const joined = new Joined();
  for (let i = count - 1; i >= 0; i--) {
    const path = pathAt(i);
    if (path.length === 0) continue;
    const isWhole = path.charCodeAt(0) === SLASH;
    if (isWhole && joined.isEmpty && withLatin1(path, bytes => tidy.isResolvedAsciiPosix(bytes)) === true) return path;
    if (withLatin1(path, bytes => joined.prepend(bytes)) !== true) return null;
    if (isWhole) return resolveJoinedPosix(joined.characters());
  }
  if (joined.isEmpty || isText(joined.characters(), ".") || isText(joined.characters(), "./")) return workingDirectoryText();
  return joined.prepend(workingDirectory()) ? resolveJoinedPosix(joined.characters()) : null;
}

/** It asks for the paths from the last to the first that is absolute. */
export function resolve<W extends Exact<boolean>>(isWindows: W, count: int, pathAt: (i: int) => string): string {
  const quick = isWindows ? null : resolveLatin1(count, pathAt);
  if (quick !== null) return quick;
  const parts: Bytes[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const path = pathAt(i);
    if (path.length === 0) continue;
    parts.push(utf8(path));
    if (!isWindows && path.charCodeAt(0) === SLASH) break;
  }
  parts.reverse();
  return madeInTwo(sizes.resolveBufLen(isWindows, parts), (a, b) =>
    display(isWindows ? resolveWindowsT(parts, a, b) : resolvePosixT(parts, a, b)),
  );
}

export function format(isWindows: boolean, parts: Parsed): string {
  const parsed = new PathParsed(utf8(parts.root), utf8(parts.dir), utf8(parts.base), utf8(parts.ext), utf8(parts.name));
  const { root, dir, base, ext, name } = parsed;
  const length = 1 + (dir.length === 0 ? root.length : dir.length) + (base.length === 0 ? name.length + ext.length + 1 : base.length);
  return display(formatT(parsed, isWindows ? ch("\\") : SLASH, scratch(Math.max(length, MAX_PATH_BYTES))));
}

export function toNamespacedPathWindows(path: string): string {
  if (path.length === 0) return path;
  const bytes = utf8(path);
  return madeInTwo(sizes.toNamespacedPathBufLen(bytes), (a, b) => display(toNamespacedPathWindowsT(bytes, a, b)));
}
