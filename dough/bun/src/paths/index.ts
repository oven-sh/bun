"use on demand";
import { Buf, concat } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isText, startsWithText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { Formatter, eqIgnoreAsciiCase, formatted } from "../../rust/formatting.ts";
import { lastPositionFrom } from "../../rust/lists.ts";
import { beginOnce, endOnce, updateWord } from "../../rust/threads.ts";
import { Vec, only, pinned } from "../../rust/vec.ts";
import { Atomic, addressOfElement, catchUp, ch, int, letters, subarray, u64 } from "dough";
import { CI_ASSERT } from "../bun-core/env.ts";
import { type FormatValidIdentifier, bufPrintZ, fmtIdentifier, rawFmt } from "../bun-core/fmt.ts";
import { contains, immutableLastIndexOfChar, isNonEmptyField, splitAny } from "../bun-core/string/immutable.ts";
import { SystemErrno, ThrownSystemErrno } from "../errno/linux-errno.ts";
import { type Cow, CowKind } from "../model/alloc/borrow.ts";
import { topLevelDir as coreTopLevelDir } from "../model/core.ts";
import type { Successors } from "../model/core/iter/sources/successors.ts";
import { nanoTimestamp } from "../model/core/util/time.ts";
import { dirWithTrailingSlash } from "../model/paths/fs.ts";
import {
  type Components,
  PathStyleBasename,
  PathStyleStripPrefix,
  Style,
  ancestors as pathStyleAncestors,
  climbsOut as pathStyleClimbsOut,
  components,
  dirname as pathStyleDirname,
  dirnameOrRoot as pathStyleDirnameOrRoot,
  extension as pathStyleExtension,
  hasLeadingSep as pathStyleHasLeadingSep,
  hasTrailingSep as pathStyleHasTrailingSep,
  isAbsolute as pathStyleIsAbsolute,
  isFullyQualified as pathStyleIsFullyQualified,
  isSep as pathStyleIsSep,
  lastIndexOfSep,
  root as pathStyleRoot,
  stem as pathStyleStem,
  toNativeInPlace as pathStyleToNativeInPlace,
  volume as pathStyleVolume,
  withoutLeadingDotSlash as pathStyleWithoutLeadingDotSlash,
  withoutLeadingSep as pathStyleWithoutLeadingSep,
  withoutNtPrefix as pathStyleWithoutNtPrefix,
  withoutTrailingSep as pathStyleWithoutTrailingSep,
} from "./path-style.ts";

/** The name of the package in `node_modules` that the file at `path` is in */
export function packageOf(path: Bytes): Pinned<Buf> | null {
  const separators = letters("/");
  const iterator = splitAny(path, separators);
  const names = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) names.push(next);
  const bytess = names.all();
  const at = lastPositionFrom(0, bytess.length, i => isText(bytess[i], "node_modules"));
  if (at === null) return null;
  const from = at + 1;
  if (names.length - from >= 3 && names.room[from].length >= 1 && names.room[from][0] === ch("@")) {
    const scope = names.room[from];
    const name = names.room[from + 1];
    return concat(scope, letters("/"), name);
  }
  if (names.length - from >= 2) {
    const name = names.room[from];
    return Buf.of(name);
  }
  return null;
}

/**
 * `<SEP>node_modules<SEP>` — platform-dependent infix needle for detecting whether
 * a path passes through a `node_modules` directory.
 */
export const NODE_MODULES_NEEDLE: Bytes = letters("/node_modules/");

export const DELIMITER: u8 = 58;

export function isSep(unit: u8): boolean {
  return pathStyleIsSep(unit, Style);
}

export function hasLeadingSep(path: Bytes): boolean {
  return pathStyleHasLeadingSep(path);
}

export function hasTrailingSep(path: Bytes): boolean {
  return pathStyleHasTrailingSep(path);
}

/** Removes all of them. */
export function withoutLeadingSep(path: Bytes): Bytes {
  "use inline";
  return pathStyleWithoutLeadingSep(path);
}

/** Removes all of them, but a root keeps its own. `\\server\share` needs none. */
export function withoutTrailingSep(path: Bytes): Bytes {
  return pathStyleWithoutTrailingSep(path);
}

/** Removes one `./`. */
export function withoutLeadingDotSlash(path: Bytes): Bytes {
  "use inline";
  return pathStyleWithoutLeadingDotSlash(path);
}

/** `/`, `C:\`, `C:`, `\\server\share\`, `\\?\C:\`, or empty. */
export function root(path: Bytes): Bytes {
  return pathStyleRoot(path);
}

/** The root without its separator: `C:`, `\\server\share`, `\\?\C:`, or empty. */
export function volume(path: Bytes): Bytes {
  return pathStyleVolume(path);
}

export function isAbsolute(path: Bytes): boolean {
  return pathStyleIsAbsolute(path);
}

/** False for `\a` on Windows, which depends on the current drive. */
export function isFullyQualified(path: Bytes): boolean {
  return pathStyleIsFullyQualified(path);
}

/** `C:\a` for `\\?\C:\a` and `\??\C:\a`. A share needs `Path.stripNtPrefix`. */
export function withoutNtPrefix(path: Bytes): Bytes {
  return pathStyleWithoutNtPrefix(path);
}

/** `null` for a root or a single component. */
export function dirname(path: Bytes): Bytes | null {
  return pathStyleDirname(path);
}

/** `dirname`, but a root is its own parent. Empty for `a`, and `C:` for `C:a`. */
export function dirnameOrRoot(path: Bytes): Bytes {
  return pathStyleDirnameOrRoot(path);
}

/** Empty for `/` and `C:\`. `share` for `\\server\share`, as in Node. */
export function basename(path: Bytes): Bytes {
  return PathStyleBasename(path);
}

/** Includes the dot. `.gitignore` and `..` have none. */
export function extension(path: Bytes): Bytes {
  "use inline";
  return pathStyleExtension(path);
}

/** The basename without its extension. */
export function stem(path: Bytes): Bytes {
  "use inline";
  return pathStyleStem(path);
}

/** `path` relative to `dir`: empty if they are equal, `null` if `path` is outside of it. Both have to be normalized. */
export function bunPathsStripPrefix(path: Bytes, dir: Bytes): Bytes | null {
  return PathStyleStripPrefix(path, dir);
}

/** The components after the root. `.` and `..` are kept. */
export function bunPathsComponents(path: Bytes): Components {
  return components(path);
}

/** `path`, then each parent up to the root or the first component. Only a root ends with a separator. */
export function ancestors(path: Bytes): Successors<Bytes> {
  return pathStyleAncestors(path);
}

/** Whether `path` has a root, or its `..` lead above the directory it starts in. */
export function climbsOut(path: Bytes): boolean {
  return pathStyleClimbsOut(path);
}

/** `path` with this platform's separator, which is how the OS reports paths and how users expect to see them. */
export function toNative(path: Bytes): Cow<Bytes, Pinned<Buf>> {
  return { kind: CowKind.Borrowed, value: path };
}

/** See `toNative`. */
export function toNativeInPlace(path: Bytes): void {
  "use inline";
  pathStyleToNativeInPlace(path);
}

export const enum ParentEqual {
  Parent,
  Equal,
  Unrelated,
}

/** Like `stripPrefix`, but ASCII case is ignored wherever the file system is likely to, as on macOS. */
export function isParentOrEqual(parent: Bytes, child: Bytes): ParentEqual {
  const parent2 = withoutTrailingSep(parent);
  const rest = bunPathsStripPrefix(child, parent2);
  if (rest !== null && rest.length === 0) return ParentEqual.Equal;
  if (rest !== null) return ParentEqual.Parent;
  return ParentEqual.Unrelated;
}

/**
 * Returns true if `path` is a bare package specifier (e.g. `react`, `@scope/pkg`),
 * i.e. not absolute and not relative (`./`, `../`, `.`, `..`).
 *
 * Always rejects POSIX-absolute (`/...`); on Windows additionally rejects
 * Windows-absolute forms via `isAbsolute` semantics.
 */
export function isPackagePath(path: Bytes): boolean {
  "use inline";
  return !isAbsolute(path) && isPackagePathNotAbsolute(path);
}

/** Precondition: `nonAbsolutePath` is known to not be absolute. */
export function isPackagePathNotAbsolute(nonAbsolutePath: Bytes): boolean {
  "use inline";
  const dotRelative =
    startsWithText(nonAbsolutePath, "./") ||
    startsWithText(nonAbsolutePath, "../") ||
    isText(nonAbsolutePath, ".") ||
    isText(nonAbsolutePath, "..");
  return !dotRelative;
}

/**
 * Minimal `FileSystem` singleton: holds `top_level_dir` only. The dir-entry
 * cache and filename arenas remain in `bun_resolver` and reach back here
 * for the cwd string.
 *
 * Concurrency: init-once via `OnceLock<FileSystem>`.
 */
export class FileSystem implements Value {
  constructor(readonly topLevelDir: Pinned<Buf>) {}

  /** Panics if `init` has not been called. */
  static instance(): FileSystem {
    "use inline";
    const isSet = INSTANCE[0] !== null;
    catchUp();
    if (!isSet) unreachable();
    return INSTANCE[0]!;
  }

  /**
   * Higher-tier `fs` calls this during its own `initWithForce` after it
   * resolves the cwd. Takes raw bytes — POSIX cwd is not guaranteed UTF-8.
   */
  static init(topLevelDir: Bytes): FileSystem {
    const given = new FileSystem(Buf.of(topLevelDir));
    let isSet = false;
    const turn = beginOnce(addressOfElement(INSTANCE, 0));
    try {
      if (INSTANCE[0] === null) {
        INSTANCE[0] = given;
        isSet = true;
      }
    } finally {
      endOnce(turn);
    }
    const isSet2 = INSTANCE[0] !== null;
    catchUp();
    if (!isSet2) unreachable();
    return INSTANCE[0]!;
  }

  /**
   * `PackageManager.init` reassigns the top-level dir after walking up
   * to the workspace root. The canonical
   * writable storage lives in `TOP_LEVEL_DIR` (updated by
   * `FileSystem.setTopLevelDir`). Delegate the read
   * there so `Path.fromTopLevelDir` observes the post-chdir value
   * instead of the `OnceLock` snapshot taken at process start.
   */
  getTopLevelDir(): Bytes {
    "use inline";
    const d = coreTopLevelDir();
    // Fallback to the seeded value only if `bun_core` was never set
    // (unit tests that init this module directly).
    if (isText(d, ".")) return this.topLevelDir.bytes();
    return d;
  }

  /** The directory the process started in; `process.chdir()` does not move it. */
  initialTopLevelDir(): Bytes {
    return this.topLevelDir.bytes();
  }

  /**
   * Writes `.<hex(hash^nanos)>-<HEX(counter)>.<extname>\0` into `buf` and returns
   * the NUL-terminated borrow. Static (no `&self`).
   */
  static tmpname(extname: Bytes, buf: Bytes, hash: u64): Bytes {
    const hexValue: u64 = hash ^ nanoTimestamp().low;
    // Fixed-width, zero-padded hex (u64 → 16 digits, u32 → 8).
    const given = 1;
    const old = int(updateWord(TMPNAME_ID_NUMBER, it => u64((int(it & 4294967295n) + given) >>> 0)) & 4294967295n);
    const how = Formatter.with(1761607712, 16, null);
    const how2 = Formatter.with(1761607712, 8, null);
    const printZ = bufPrintZ(
      buf,
      `.${how.number(hexValue.toString(16), "0x")}-${how2.number(old.toString(16).toUpperCase(), "0x")}.${formatted(f => rawFmt(extname, f))}`,
    );
    if (printZ === null) throw new ThrownSystemErrno(SystemErrno.ENOSPC);
    return printZ;
  }
}

const INSTANCE: Lasting<(FileSystem | null)[]> = only<FileSystem | null>(null);

/** Like `FileSystem.top_level_dir`, but release builds get `.` before `init`. */
export function topLevelDir(): Bytes {
  "use inline";
  const isSet = INSTANCE[0] !== null;
  catchUp();
  return isSet ? INSTANCE[0]!.getTopLevelDir() : coreTopLevelDir();
}

const TMPNAME_ID_NUMBER = new Atomic(u64(0));

/**
 * Parsed (dir, base, ext,
 * filename) view over a borrowed path slice. All four fields point into the
 * same backing allocation.
 *
 * CANONICAL: `bun_paths::fs::PathName<'static>` / `PathName` are
 * re-exports of this type (D090).
 */
export class PathName implements Value {
  constructor(
    readonly base: Bytes,
    readonly dir: Bytes,
    /** includes the leading `.`; extensionless files report `""` */
    readonly ext: Bytes,
    readonly filename: Bytes,
  ) {}

  /**
   * Returns the extension of `path` including the leading `.`, or `""`
   * for extensionless / dotfile basenames.
   */
  static findExtname(path: Bytes): Bytes {
    const lastIndex = lastIndexOfSep(path);
    const start = lastIndex !== null ? lastIndex + 1 : 0;
    const base = path.subarray(start);
    const dot = immutableLastIndexOfChar(base, ch("."));
    if (dot !== null) {
      if (dot > 0) return base.subarray(dot);
    }
    return NOTHING;
  }

  extWithoutLeadingDot(): Bytes {
    "use inline";
    if (this.ext.length !== 0 && this.ext[0] === ch(".")) return this.ext.subarray(1);
    return this.ext;
  }

  /** `/bar/foo/index.js` → `foo`; `/bar/foo.js` → `foo`. */
  nonUniqueNameStringBase(): Bytes {
    "use inline";
    // /bar/foo/index.js -> foo
    // "/index" -> "index"
    if (this.dir.length !== 0 && isText(this.base, "index")) return PathName.init(this.dir).base;
    // /bar/foo.js -> foo
    return this.base;
  }

  /**
   * Formats `nonUniqueNameStringBase` as a valid JS
   * identifier.
   */
  fmtIdentifier(): FormatValidIdentifier {
    "use inline";
    return fmtIdentifier(this.nonUniqueNameStringBase());
  }

  /**
   * Parses `path_` into its (dir, base, ext, filename) components; all
   * returned slices borrow `path_`.
   */
  static init(path_: Bytes): PathName {
    // This path is likely incorrect. I think it may be *possible*
    // but it is almost entirely certainly a bug.
    let path = path_;
    let base = path;
    let dir = path;
    let isAbsolute: boolean = true;
    for (;;) {
      const i = lastIndexOfSep(path);
      if (i === null) break;
      // Stop if we found a non-trailing slash
      if (i + 1 !== path.length && path.length > i + 1) {
        base = path.subarray(i + 1);
        dir = path.subarray(0, i);
        isAbsolute = false;
        break;
      }
      // Ignore trailing slashes
      path = path.subarray(0, i);
      base = path;
    }
    // Strip off the extension
    const dot = immutableLastIndexOfChar(base, ch("."));
    let ext: Bytes;
    if (dot !== null) {
      ext = base.subarray(dot);
      base = base.subarray(0, dot);
    } else {
      ext = NOTHING;
    }
    if (isAbsolute) dir = NOTHING;
    const filename = dir.length !== 0 ? path_.subarray(dir.length + 1) : path_;
    return new PathName(base, dir, ext, filename);
  }
}

/**
 * The bundler/resolver's logical
 * path (display `pretty`, canonical `text`, `namespace`, parsed `name`).
 *
 * NOTE: distinct from `Path` (the buffer that paths are built in). This is
 * the *resolver* `Path`; addressed as `Path`.
 *
 * CANONICAL: `Path` is a re-export of this type (D090). Resolver-tier methods (`dupe_alloc`, `loader`, `hashKey`,
 * …) live on `PathResolverExt`.
 */
export class Path implements Value {
  constructor(
    /** Display path — relative to cwd in the bundler; forward-slash on Windows. */
    public pretty: Bytes,
    /** Canonical location. For `file` namespace, usually absolute with native seps. */
    public text: Bytes,
    public namespace: Bytes,
    public isDisabled: boolean,
    public isSymlink: boolean,
  ) {}

  copy(): Path {
    return new Path(this.pretty, this.text, this.namespace, this.isDisabled, this.isSymlink);
  }

  moved(): Path {
    return new Path(this.pretty, this.text, this.namespace, this.isDisabled, this.isSymlink);
  }

  become(this: Pinned<Path>, other: Path): void {
    this.pretty = other.pretty;
    this.text = other.text;
    this.namespace = other.namespace;
    this.isDisabled = other.isDisabled;
    this.isSymlink = other.isSymlink;
  }

  pathNamespace(this: Pinned<Path>): Bytes {
    return this.namespace;
  }

  pathText(this: Pinned<Path>): Bytes {
    return this.text;
  }

  static default(): Path {
    return new Path(/* pretty */ NOTHING, /* text */ NOTHING, /* namespace */ NOTHING, /* isDisabled */ false, /* isSymlink */ false);
  }

  /**
   * Parsed (dir/base/ext/filename) view of `text`. Computed on demand —
   * the four slices borrow `text`, so the returned `PathName` carries
   * lifetime `'a` (same as the old stored field).
   */
  getName(this: Pinned<Path>): PathName {
    return PathName.init(this.text);
  }

  /**
   * Sets `text`/`pretty` to the same slice,
   * namespace defaults to `"file"`.
   */
  static init(text: Bytes): Path {
    return new Path(/* pretty */ text, text, /* namespace */ letters("file"), /* isDisabled */ false, /* isSymlink */ false);
  }

  /**
   * Like `init` but with a caller-supplied display (`pretty`)
   * path.
   */
  static initWithPretty(text: Bytes, pretty: Bytes): Path {
    return new Path(pretty, text, /* namespace */ letters("file"), /* isDisabled */ false, /* isSymlink */ false);
  }

  /**
   * Like `init` but with a caller-supplied namespace instead
   * of `"file"`.
   */
  static initWithNamespace(text: Bytes, namespace: Bytes): Path {
    return new Path(/* pretty */ text, text, namespace, /* isDisabled */ false, /* isSymlink */ false);
  }

  /**
   * `const_format::concatcp!` can't accept fn-param `&str`, so callers pass
   * the precomputed `concatcp!` result as `pretty`.
   */
  static initWithNamespaceVirtual(text: Bytes, namespace: Bytes, pretty: Bytes): Path {
    return new Path(pretty, text, namespace, /* isDisabled */ false, /* isSymlink */ true);
  }

  /** CI-assert only. */
  assertFilePathIsAbsolute(this: Pinned<Path>): void {
    "use inline";
    if (CI_ASSERT && this.isFile()) return;
  }

  static empty(): Path {
    return PATH_EMPTY.copy();
  }

  isFile(this: Pinned<Path>): boolean {
    return isFileNamespace(this.namespace);
  }

  isDataUrl(this: Pinned<Path>): boolean {
    return isText(this.namespace, "dataurl");
  }

  /** Directory of `text`, with trailing separator. */
  sourceDir(this: Pinned<Path>): Bytes {
    return dirWithTrailingSlash(this.getName());
  }

  /** Directory used for display purposes, with trailing separator. */
  prettyDir(this: Pinned<Path>): Bytes {
    return dirWithTrailingSlash(this.getName());
  }

  /**
   * Checks for `<sep>node_modules<sep>` in the
   * parsed dir component (`name.dir`, NOT `text`).
   */
  isNodeModule(this: Pinned<Path>): boolean {
    return contains(this.getName().dir, NODE_MODULES_NEEDLE);
  }

  /** Checks for a package in `node_modules` (in any case) or in the install cache. */
  isDependency(this: Pinned<Path>): boolean {
    const dir = this.getName().dir;
    const iterator = splitAny(volume(dir), letters("/\\"));
    const iterator2 = pinned(bunPathsComponents(dir));
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!isNonEmptyField(next)) continue;
      all.push(next);
    }
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) all.push(next);
    let components = all.all();
    for (;;) {
      const left = components;
      if (left.length > 0) components = subarray(left, 1);
      if (left.length === 0) break;
      const component = left[0];
      if (
        contains(component, letters("@@@")) ||
        startsWithText(component, "@G@") ||
        (eqIgnoreAsciiCase(component, letters("node_modules")) && components.length > 0)
      )
        return true;
    }
    return false;
  }

  /**
   * Key used to identify this path in the incremental graph: the real
   * `text` for `file:` paths, the `pretty` form otherwise.
   */
  keyForIncrementalGraph(this: Pinned<Path>): Bytes {
    "use inline";
    if (this.isFile()) return this.text;
    return this.pretty;
  }

  /**
   * Records the resolved symlink target: `text` becomes `to`, the old
   * path is kept as `pretty`, and `isSymlink` is set.
   */
  setRealpath(this: Pinned<Path>, to: Bytes): void {
    "use inline";
    const oldPath = this.text;
    this.text = to;
    this.pretty = oldPath;
    this.isSymlink = true;
  }
}

/** True when `namespace` is the canonical `file` namespace (empty or `"file"`). */
export function isFileNamespace(namespace: Bytes): boolean {
  "use inline";
  return namespace.length === 0 || isText(namespace, "file");
}

const PATH_EMPTY: Pinned<Path> = new Path(
  /* pretty */ NOTHING,
  /* text */ NOTHING,
  /* namespace */ letters("file"),
  /* isDisabled */ false,
  /* isSymlink */ false,
);
