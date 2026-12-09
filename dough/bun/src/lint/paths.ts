"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes } from "../../rust/buf.ts";
import { type Bytes, bytesOf, cut, endsWithText, isAsciiLetter, isSame, isText, startsWithText } from "../../rust/bytes.ts";
import { eqIgnoreAsciiCase, formatted } from "../../rust/formatting.ts";
import { Vec, filled, pinned, vecOf } from "../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { escapeControlCharsFmt_BStr } from "../bun-core/fmt.ts";
import { replaceCharInPlace } from "../bun-core/index.ts";
import { indexOfAny, lastIndexOf, split } from "../bun-core/string/immutable.ts";
import {
  basenamePosixT,
  basenameWindowsT,
  dirnamePosixT,
  dirnameWindowsT,
  extnamePosixT,
  extnameWindowsT,
  isAbsolutePosixT,
  isAbsoluteWindowsT,
  joinBufLen,
  joinPosixT,
  joinWindowsT,
  normalizeBufLen,
  normalizePosixT,
  normalizeWindowsT,
  relativeBufLen,
  relativePosixT,
  relativeWindowsT,
  resolveBufLen,
  resolvePosixT,
  resolveWindowsT,
  toNamespacedPathBufLen,
  toNamespacedPathWindowsT,
} from "../node-path/index.ts";
import { toNativeInPlace } from "../paths/index.ts";
import { toPortableInPlace } from "../paths/portable.ts";
import { isSamePath } from "../sema/resolve.ts";

/** The platform whose path rules apply. Windows paths begin with a drive or a share and are case-insensitive. */
export const enum Style {
  Posix,
  Windows,
}

/**
 * The style of the absolute path `path`. It's detected from the path itself, like `getPathImpl` in
 * `@eslint/config-array`, not from the host platform. That way Windows paths can be tested on every platform.
 */
export function styleOf(path: Bytes): Style {
  if (path.length >= 2 && path[0] === ch("/") && path[1] === ch("/")) return Style.Windows;
  if (path.length >= 2 && path[1] === ch(":")) {
    const drive = path[0];
    if (isAsciiLetter(drive)) return Style.Windows;
  }
  return Style.Posix;
}

/** Converts a native path or a command-line argument. Replaces `\` with `/` on platforms where `\` is a separator. */
export function fromNative(path: Bytes): Buf {
  "use inline";
  const path2 = pinned(Buf.of(path));
  toPortableInPlace(path2.bytes());
  return path2.moved();
}

/** Converts a path to the platform's native form, which is how ESLint prints it. */
export function toNative(path: Pinned<Buf>): Buf {
  "use inline";
  toNativeInPlace(path.bytes());
  return path.moved();
}

/**
 * Converts `rawPath`, a path written in the file at `from` or in a file in the directory `from`. If `from` is a
 * Windows path, `\` is also a separator.
 */
export function portable(from: Bytes, rawPath: Bytes): Buf {
  "use inline";
  return fromNodePath(styleOf(from), rawPath);
}

/** Converts a result from `bun_node_path`, which uses `\` in Windows paths. */
function fromNodePath(style: Style, answer: Bytes): Buf {
  "use inline";
  const path = pinned(Buf.of(answer));
  if (style === Style.Windows) replaceCharInPlace(path.bytes(), ch("\\"), ch("/"));
  return path.moved();
}

/** `path.isAbsolute(path)`, on this system. */
export function isAbsolute(path: Bytes): boolean {
  return isAbsoluteAs(Style.Posix, path);
}

export function isAbsoluteAs(style: Style, path: Bytes): boolean {
  "use inline";
  if (style === Style.Posix) return isAbsolutePosixT(path);
  return isAbsoluteWindowsT(path);
}

/** `path.resolve(base, path)`. `base` is absolute. */
export function resolve(base: Bytes, path: Bytes): Buf {
  return resolveAs(styleOf(base), base, path);
}

export function resolveAs(style: Style, base: Bytes, path: Bytes): Buf {
  const len = resolveBufLen(style === Style.Windows, [base, path]);
  const buffers = pinned(Buf.filled(2 * len, 0));
  const buf = cut(buffers.room, 0, len);
  const buf2 = cut(buffers.room, len, buffers.length);
  const resolved = style === Style.Posix ? resolvePosixT([base, path], buf, buf2) : resolveWindowsT([base, path], buf, buf2);
  return fromNodePath(style, resolved);
}

/** `path.relative(base, path)` of two resolved paths. Empty if they are the same. */
export function relative(base: Bytes, path: Bytes): Buf {
  return relativeAs(styleOf(base), base, path);
}

/** Escapes `path` for display. A file name can contain a line break or a terminal escape sequence. */
export function escaped(path: Bytes): Buf {
  "use inline";
  return Buf.ofText(formatted(f => escapeControlCharsFmt_BStr(path, f)));
}

/** `relative`, passed through `escaped`. */
export function relativeEscaped(base: Bytes, path: Bytes): Buf {
  return escaped(relative(base, path).bytes());
}

export function relativeAs(style: Style, base: Bytes, path: Bytes): Buf {
  // Fast path: almost every file is inside `base`.
  const rest = insideAs(style, base, path);
  if (rest !== null) return Buf.of(rest);
  const len = relativeBufLen(base, path);
  const buffers = pinned(Buf.filled(3 * len, 0));
  const buf = cut(buffers.room, 0, len);
  const rest2 = cut(buffers.room, len, buffers.length);
  const buf22 = cut(rest2, 0, len);
  const buf3 = cut(rest2, len);
  const relative = style === Style.Posix ? relativePosixT(base, path, buf, buf22, buf3) : relativeWindowsT(base, path, buf, buf22, buf3);
  return fromNodePath(style, relative);
}

/**
 * The components of `path`, without `.` and with `..` resolved. The drive, or the server and share, come first, and
 * `..` never removes them.
 */
function pathsNames(path: Bytes): Vec<Bytes> {
  const x = styleOf(path);
  const root = path.length >= 2 && path[0] === ch("/") && path[1] === ch("/") ? 2 : x === Style.Windows ? 1 : 0;
  const names = pinned(new Vec<Bytes>());
  const iterator = split(path, letters("/"));
  for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
    if (!(name.length === 0 || (name.length === 1 && name[0] === ch(".")))) {
      if (isText(name, "..")) {
        if (names.length > root && names.length > 0) names.pop();
      } else {
        names.push(name);
      }
    }
  }
  return names.moved();
}

/**
 * `toRelativePath` in `@eslint/config-array`: the relative path from the directory `base` to `path`. Empty if they're
 * the same. It starts with `..` if `path` is outside `base`, even on another drive. That's because it isn't
 * `path.relative` of the two paths but of their `path.toNamespacedPath` forms, which all begin with `\\?\`.
 */
export function relativeToBase(base: Bytes, path: Bytes): Buf {
  // Fast path: if `path` starts with `base` and the rest has nothing to resolve, the rest is the result.
  const rest2 = stripPrefixBytes(path, base);
  let rest: Bytes | null;
  if (rest2 !== null && rest2.length >= 1 && rest2[0] === ch("/")) {
    const rest3 = cut(rest2, 1);
    rest = rest3;
  } else if (rest2 !== null && endsWithText(base, "/")) {
    rest = rest2;
  } else {
    rest = null;
  }
  if (rest !== null) {
    const iterator = split(rest, letters("/"));
    let found: boolean = true;
    for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
      if (!!(name.length === 0 || (name.length === 1 && name[0] === ch(".")) || isText(name, ".."))) {
        found = false;
        break;
      }
    }
    if (found) return Buf.of(rest);
  }
  // `relative` in `@std/path/windows` compares the two paths after `toLowerCase()`.
  const isCaseSensitive = styleOf(base) === Style.Posix;
  const base2 = pinned(pathsNames(base));
  const path2 = pinned(pathsNames(path));
  const all = base2.all();
  const bytess = path2.all();
  const count = Math.min(all.length, bytess.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const a = all[i];
    const b = bytess[i];
    if (!isSamePath(a, b, isCaseSensitive)) break;
    count2++;
  }
  const parts = pinned(vecOf(filled(base2.length - count2, letters(".."))));
  parts.add(subarray(path2.room, count2, path2.length));
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) buf.push(ch("/"));
    isFirst = false;
    buf.add(part);
  }
  return buf.moved();
}

/**
 * The prefix that `relativeToBase` puts before the name of any entry of `directory`. `null` if `base` is below
 * `directory`, where the prefix differs between entries.
 */
export function relativeToBaseBeforeName(base: Bytes, directory: Bytes): Pinned<Buf> | null {
  const relative = pinned(relativeToBase(base, directory));
  if (relative.length !== 0) {
    const iterator = split(relative.bytes(), letters("/"));
    let found: boolean = true;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!isText(next, "..")) {
        found = false;
        break;
      }
    }
    if (found) return null;
    relative.push(ch("/"));
  }
  return relative;
}

/** `/^\.\.(?:\/|$)/.test(relative)` */
export function isExternal(relative: Bytes): boolean {
  "use inline";
  return isText(relative, "..") || startsWithText(relative, "../");
}

/** The part of `path` after `directory/`, if `path` is inside `directory`. Both must be resolved. */
export function inside(directory: Bytes, path: Bytes): Bytes | null {
  return insideAs(styleOf(directory), directory, path);
}

export function insideAs(style: Style, directory: Bytes, path: Bytes): Bytes | null {
  const at = directory.length;
  if (at > path.length) return null;
  const start = cut(path, 0, at);
  const rest = cut(path, at);
  const isSame2 = style === Style.Posix ? isSame(start, directory) : eqIgnoreAsciiCase(start, directory);
  const ends = endsWithText(directory, "/");
  if (!isSame2) return null;
  if (isSame2 && ends) return rest;
  return stripPrefix(rest, "/");
}

/** True if `path` is `outer` or inside it. Both must be resolved. */
export function isAtOrInside(outer: Bytes, path: Bytes): boolean {
  "use inline";
  const isSame2 = styleOf(outer) === Style.Posix ? isSame(outer, path) : eqIgnoreAsciiCase(outer, path);
  return isSame2 || inside(outer, path) !== null;
}

/** `path.dirname(path)`. A root is its own parent. */
export function dirname(path: Bytes): Bytes {
  return dirnameAs(styleOf(path), path);
}

export function dirnameAs(style: Style, path: Bytes): Bytes {
  "use inline";
  if (style === Style.Posix) return dirnamePosixT(path);
  return dirnameWindowsT(path);
}

/** `path.basename(path)` */
export function basename(path: Bytes): Bytes {
  "use inline";
  if (styleOf(path) === Style.Posix) return basenamePosixT(path, null);
  return basenameWindowsT(path, null);
}

/** `path.win32.basename(path)`: the file name of `path`, whichever separator it uses. */
export function fileName(path: Bytes): Bytes {
  return basenameWindowsT(path, null);
}

/** `path.extname(path)` */
export function extname(path: Bytes): Bytes {
  if (styleOf(path) === Style.Posix) return extnamePosixT(path);
  return extnameWindowsT(path);
}

/**
 * `path.win32.toNamespacedPath(path)`: `\\?\C:\a`, `\\?\UNC\server\share\a`. Windows doesn't normalize what follows
 * `\\?\` or limit its length.
 */
export function namespaced(path: Bytes): Buf {
  const len = toNamespacedPathBufLen(path);
  const buffers = pinned(Buf.filled(2 * len, 0));
  const buf = cut(buffers.room, 0, len);
  const buf2 = cut(buffers.room, len, buffers.length);
  return Buf.of(toNamespacedPathWindowsT(path, buf, buf2));
}

/** Resolves `path`. A relative path is resolved against `/`. */
export function absolute(path: Bytes): Buf {
  "use inline";
  // The root of the drive, not the working directory on it.
  if (path.length === 2 && path[1] === ch(":")) {
    const drive = path[0];
    if (isAsciiLetter(drive)) return concat(path, letters("/"));
  }
  return resolveAs(styleOf(path), letters("/"), path);
}

/**
 * Resolves the absolute path `path` and makes it start with a `/`, even before a drive name. No relative path starts
 * that way.
 */
export function rooted(path: Bytes): Buf {
  const resolved = pinned(absolute(path));
  if (startsWithText(resolved.bytes(), "/")) return resolved.moved();
  return concat(letters("/"), resolved.bytes());
}

/** `directory/name` */
export function join(directory: Bytes, name: Bytes): Buf {
  "use inline";
  const out = pinned(new Buf(directory.length + 1 + name.length));
  out.add(directory);
  if (!endsWithText(directory, "/")) out.push(ch("/"));
  out.add(name);
  return out.moved();
}

/** `path.join(a, b)` */
export function joinNormalized(a: Bytes, b: Bytes): Buf {
  const style = styleOf(a);
  const len = joinBufLen(style === Style.Windows, [a, b]);
  const buffers = pinned(Buf.filled(2 * len, 0));
  const buf = cut(buffers.room, 0, len);
  const buf2 = cut(buffers.room, len, buffers.length);
  const joined = style === Style.Posix ? joinPosixT([a, b], buf, buf2) : joinWindowsT([a, b], buf, buf2);
  return fromNodePath(style, joined);
}

/** `path.normalize(path)` */
export function normalize(path: Bytes): Buf {
  const style = styleOf(path);
  const buf = pinned(Buf.filled(normalizeBufLen(path), 0));
  const normalized = style === Style.Posix ? normalizePosixT(path, buf.bytes()) : normalizeWindowsT(path, buf.bytes());
  return fromNodePath(style, normalized);
}

/**
 * The package that `name` belongs to. `name` is a package name or a path to a file inside one, because eslint-config-next
 * writes `require.resolve("eslint-import-resolver-node")`.
 */
export function packageOf(name: Bytes): Bytes {
  const lastIndex = lastIndexOf(name, FOLDER);
  let after: Bytes | null;
  if (lastIndex !== null) {
    const from = lastIndex + FOLDER.length;
    after = from <= name.length ? cut(name, from) : null;
  } else {
    after = null;
  }
  if (!(after !== null && after.length >= 1 && (after[0] === ch("/") || after[0] === ch("\\")))) return name;
  const inside = cut(after, 1);
  const x = inside.length > 0 ? inside[0] : null;
  const f = (from: usize): usize | null => {
    if (from > inside.length) return null;
    const index = indexOfAny(cut(inside, from), letters("/\\"));
    if (index === null) return null;
    return from + index;
  };
  const scope = f(0);
  let end: usize | null;
  if (x !== null && x === ch("@") && scope !== null) {
    const f2 = (from: usize): usize | null => {
      if (from > inside.length) return null;
      const index = indexOfAny(cut(inside, from), letters("/\\"));
      if (index === null) return null;
      return from + index;
    };
    end = f2(scope + 1);
  } else {
    end = scope;
  }
  return cut(inside, 0, end ?? inside.length);
}

const FOLDER: Bytes = bytesOf("node_modules");
