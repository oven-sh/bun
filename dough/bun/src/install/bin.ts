"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, utf8Of, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, kept } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, unreachable } from "../../rust/core.ts";
import { displayed } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { minU64 } from "../../rust/integers.ts";
import { anyFrom } from "../../rust/lists.ts";
import { type Aim, aim, aimed, loadedAll, storedAll } from "../../rust/pointers.ts";
import { Records, swapRecords } from "../../rust/records.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Vec, only, pinned, sortPart, vecOf } from "../../rust/vec.ts";
import { bitOf, catchUp, ch, int, letters, load64, store64, subarray, u64, wrapU64 } from "dough";
import { type EObject, jsonValueAsStr } from "../ast/e.ts";
import { DataKind, type Expr } from "../ast/expr.ts";
import type { Property } from "../ast/g.ts";
import { storeRefAsPtr, storeRefGet2 } from "../ast/nodes.ts";
import { jsonFormatterUTF8OptionsDefault } from "../bun-core/fmt.ts";
import { binlinksInc, handleOom, handleOom2 } from "../bun-core/global.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { containsChar, copy, hasSuffixComptime, immutableIndexOfChar, lastIndexOfAny, splitAny } from "../bun-core/string/immutable.ts";
import { FD_INVALID, type Fd, FileKind, MAX_PATH_BYTES, ZSTR_EMPTY, fdCwd, zStrLen } from "../bun-core/util.ts";
import { StringHashMap } from "../collections/array-hash-map.ts";
import { DynamicBitSet } from "../collections/bit-set.ts";
import { vecSlice } from "../collections/vec-ext.ts";
import { atomicU32Default } from "../common/answers.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { dropOwnedIterator, dropTmpfileGenericPathHeapBackendU8StyleFalseFd } from "../common/members.ts";
import { ThrownNameTooLong } from "../common/records.ts";
import { ownDrop } from "../common/traits.ts";
import { SystemErrno, ThrownSystemErrno } from "../errno/linux-errno.ts";
import {
  type Behavior,
  ExternalSlice,
  behaviorIsDev,
  behaviorIsOptional,
  behaviorIsProd,
  behaviorIsWorkspace,
  loadExternalSlice,
} from "../install-types/resolver-hooks.ts";
import { containsControlCharacter, dependencyUnscopedPackageName } from "./dependency.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError, errorFromSysErrorError, errorFrom_391 } from "./error.ts";
import type { Lockfile, StringBuilder } from "./lockfile.ts";
import {
  multiArrayListItemsBin,
  multiArrayListItemsDependencies,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutions,
} from "./lockfile/package.ts";
import { INVALID_ID } from "./lockfile/tree.ts";
import { dropNamesIterator } from "./members.ts";
import { absNodeModulesPath } from "./package-installer.ts";
import { LinkedNodeModules } from "./prune.ts";
import { TAG_Folder, TAG_Root, TAG_Symlink, TAG_Workspace, type Tag as InstallResolutionTag } from "./resolution.ts";
import type { AsFmt } from "../io/write.ts";
import { type Cow, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { flush } from "../model/core/output.ts";
import { newOnce } from "../model/core/util.ts";
import { init } from "../model/install-types/resolver-hooks.ts";
import { initMap } from "../model/install/bin-real.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { borrow as sysDirBorrow } from "../model/sys/dir.ts";
import { borrow as sysFileBorrow } from "../model/sys/file.ts";
import { lchmod } from "../model/sys/posix-impl.ts";
import {
  FileSystem,
  ParentEqual,
  basename,
  bunPathsComponents,
  bunPathsStripPrefix,
  climbsOut as pathsClimbsOut,
  dirname,
  isParentOrEqual,
} from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { type PoolGuard, pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { climbsOut as pathsPortableClimbsOut, fromPortable } from "../paths/portable.ts";
import type { BackRef } from "../ptr/index.ts";
import {
  type ExternalString,
  STRING_EMPTY,
  type SemverStringBuf,
  type SemverStringString,
  appendExternalString,
  appendString,
  stringEql,
  stringFmtJson,
  stringSlice,
} from "../semver/index.ts";
import { Dir } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import {
  CREAT,
  type IteratorResult,
  O_CLOEXEC,
  type OwnedIterator,
  PATH,
  RDONLY,
  TRUNC,
  Tmpfile,
  WRONLY,
  W_OK,
  access,
  deleteTreeAbsolute,
  existsZ,
  fchmodat,
  fstatat,
  iterateDir,
  iterateOwned,
  openDirAbsolute,
  openat2Beneath,
  readlink,
  realpath,
  stat,
  symlinkRunningExecutable,
  umask,
  unlink,
} from "../sys/index.ts";
import { which } from "../which/index.ts";
import { hash } from "../wyhash/index.ts";

export function loadBin(from: Bytes, at: usize): Bin {
  return new Bin(from[at] as Tag, [[load64(from, at + 4)], [load64(from, at + 4 + 8)]]);
}

/**
 * Normalized `bin` field in [package.json](https://docs.npmjs.com/cli/v8/configuring-npm/package-json#bin)
 * Can be a:
 * - file path (relative to the package root)
 * - directory (relative to the package root)
 * - map where keys are names of the binaries and values are file paths to the binaries
 */
export class Bin implements Value {
  constructor(
    readonly tag: Tag,
    readonly value: BinRealValue,
  ) {}

  store(to: Bytes, at: usize): void {
    to[at] |= this.tag;
    store64(to, at + 4, load64(to, at + 4) | this.value[0][0]);
    store64(to, at + 4 + 8, load64(to, at + 4 + 8) | this.value[1][0]);
  }

  static default(): Bin {
    return Bin.init();
  }

  static eql(
    l: Bin,
    r: Bin,
    lBuf: Bytes,
    lExternStrings: Lasting<ExternalString[]>,
    rBuf: Bytes,
    rExternStrings: Lasting<ExternalString[]>,
  ): boolean {
    if (l.tag !== r.tag) return false;
    switch (l.tag) {
      case Tag.None:
        return true;
      case Tag.File:
        return stringEql(l.file(), r.file(), lBuf, rBuf);
      case Tag.Dir:
        return stringEql(l.dir(), r.dir(), lBuf, rBuf);
      case Tag.NamedFile:
        return stringEql(l.namedFile()[0], r.namedFile()[0], lBuf, rBuf) && stringEql(l.namedFile()[1], r.namedFile()[1], lBuf, rBuf);
      default: {
        const lList = l.map().get(lExternStrings);
        const rList = r.map().get(rExternStrings);
        if (lList.length !== rList.length) return false;
        // assuming these maps are small without duplicate keys
        let i: usize = 0;
        outer: while (i < lList.length) {
          let j: usize = 0;
          while (j < rList.length) {
            if (lList[i].hash === rList[j].hash) {
              if (lList[i + 1].hash !== rList[j + 1].hash) return false;
              i += 2;
              continue outer;
            }
            j += 2;
          }
          // not found
          return false;
        }
        return true;
      }
    }
  }

  /** Named `cloneWithBuffers` to avoid shadowing `Clone.clone`. */
  cloneWithBuffers(
    buf: Bytes,
    prevExternalStrings: Lasting<ExternalString[]>,
    externStrings: Pinned<Vec<ExternalString>>,
    builder: Pinned<StringBuilder>,
  ): Bin {
    switch (this.tag) {
      case Tag.None:
        return Bin.init();
      case Tag.File:
        return Bin.new(Tag.File, valueInitFile(appendString(builder, stringSlice(this.file(), buf))));
      case Tag.NamedFile:
        return Bin.new(
          Tag.NamedFile,
          valueInitNamedFile([
            appendString(builder, stringSlice(this.namedFile()[0], buf)),
            appendString(builder, stringSlice(this.namedFile()[1], buf)),
          ]),
        );
      case Tag.Dir:
        return Bin.new(Tag.Dir, valueInitDir(appendString(builder, stringSlice(this.dir(), buf))));
      default: {
        const list = this.map().get(prevExternalStrings);
        const off = externStrings.length;
        for (const item of list) externStrings.push(appendExternalString(builder, item.slice(buf)));
        return Bin.new(Tag.Map, initMap(ExternalSlice.new(off, list.length)));
      }
    }
  }

  /** Used for packages read from text lockfile / pnpm migration. */
  static parseAppend(binExpr: Expr, buf: Pinned<SemverStringBuf>, externStrings: Pinned<Vec<ExternalString>>): Bin {
    const data = binExpr.data;
    if (data.kind === DataKind.EObject) {
      const props = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(data.value)!.properties);
      const all = pinned(new Vec<[Bytes | null, Bytes | null]>());
      all.reserve(props.length);
      for (const prop of props) {
        const key = prop.key;
        const bytes = key !== null ? key.asUtf8StringLiteral() : null;
        const expr = prop.value;
        all.push([bytes, expr !== null ? expr.asUtf8StringLiteral() : null]);
      }
      return Bin.parseAppendObject(all.all(), buf, externStrings);
    }
    if (data.kind === DataKind.EObjectJSON) {
      const rows = storeRefGet2(data.value).properties();
      const all = pinned(new Vec<[Bytes | null, Bytes | null]>());
      all.reserve(rows.length);
      for (const row of rows) all.push([row.key, jsonValueAsStr(row.value)]);
      return Bin.parseAppendObject(all.all(), buf, externStrings);
    }
    const str_ = binExpr.asUtf8StringLiteral();
    if (str_ !== null) {
      if (str_.length !== 0) return Bin.new(Tag.File, valueInitFile(buf.append(str_)));
    }
    return Bin.default();
  }

  static parseAppendObject(
    pairs: Lasting<[Bytes | null, Bytes | null][]>,
    buf: Pinned<SemverStringBuf>,
    externStrings: Pinned<Vec<ExternalString>>,
  ): Bin {
    // npm (normalize-package-bin) skips an entry whose value is not a string.
    const all = pinned(new Vec<[Bytes, Bytes]>());
    for (const pair of pairs) {
      const f = ([key, value]: [Bytes | null, Bytes | null]): [Bytes, Bytes] | null => {
        if (key === null) return null;
        if (value === null) return null;
        return [key, value];
      };
      const pairF = f(pair);
      if (pairF === null) continue;
      all.push(pairF);
    }
    let entries = all.all();
    const len = entries.length;
    if (len !== 0) {
      if (len === 1) {
        const left = entries;
        if (left.length > 0) entries = subarray(left, 1);
        if (left.length > 0) {
          const binName = left[0][0];
          const value = left[0][1];
          return Bin.new(Tag.NamedFile, valueInitNamedFile([buf.append(binName), buf.append(value)]));
        }
      } else {
        const currentLen = externStrings.length;
        const numProps = len * 2;
        externStrings.reserve(numProps);
        for (const [keyStr, valueStr] of entries) {
          externStrings.push(buf.appendExternal(keyStr));
          externStrings.push(buf.appendExternal(valueStr));
        }
        const new_ = subarray(externStrings.room, currentLen, currentLen + numProps);
        return Bin.new(Tag.Map, initMap(init(externStrings.all(), new_)));
      }
    }
    return Bin.default();
  }

  static parseAppendFromDirectories(binExpr: Expr, buf: Pinned<SemverStringBuf>): Bin {
    const binStr = binExpr.asUtf8StringLiteral();
    if (binStr !== null) return Bin.new(Tag.Dir, valueInitDir(buf.append(binStr)));
    return Bin.default();
  }

  toJson<STYLE extends Exact<ToJsonStyle>>(
    indent: Aim<u32> | null,
    buf: Bytes,
    externStrings: Lasting<ExternalString[]>,
    writer: Pinned<AsFmt>,
    writeIndent: (a: Pinned<AsFmt>, b: Aim<u32>) => true | null,
    style: STYLE,
  ): true | null {
    if (style === ToJsonStyle.SingleLine) {
      switch (this.tag) {
        case Tag.None:
          break;
        case Tag.File:
          if (writer.writeStr(displayed(stringFmtJson(this.file(), buf, jsonFormatterUTF8OptionsDefault()))) === null) return null;
          break;
        case Tag.NamedFile:
          if (writer.writeStr(utf8Of(ch("{"))) === null) return null;
          if (
            writer.writeStr(
              ` ${displayed(stringFmtJson(this.namedFile()[0], buf, jsonFormatterUTF8OptionsDefault()))}: ${displayed(stringFmtJson(this.namedFile()[1], buf, jsonFormatterUTF8OptionsDefault()))} `,
            ) === null
          )
            return null;
          if (writer.writeStr(utf8Of(ch("}"))) === null) return null;
          break;
        case Tag.Dir:
          if (writer.writeStr(displayed(stringFmtJson(this.dir(), buf, jsonFormatterUTF8OptionsDefault()))) === null) return null;
          break;
        default: {
          if (writer.writeStr(utf8Of(ch("{"))) === null) return null;
          const list = this.map().get(externStrings);
          let first: boolean = true;
          let i: usize = 0;
          while (i < list.length) {
            if (!first) {
              if (writer.writeStr(utf8Of(ch(","))) === null) return null;
            }
            first = false;
            if (
              writer.writeStr(
                ` ${displayed(stringFmtJson(list[i].value, buf, jsonFormatterUTF8OptionsDefault()))}: ${displayed(stringFmtJson(list[i + 1].value, buf, jsonFormatterUTF8OptionsDefault()))}`,
              ) === null
            )
              return null;
            i += 2;
          }
          if (writer.writeStr(" }") === null) return null;
          break;
        }
      }
      return true;
    }
    const indent2 = indent!;
    switch (this.tag) {
      case Tag.None:
        break;
      case Tag.File:
        if (writer.writeStr(displayed(stringFmtJson(this.file(), buf, jsonFormatterUTF8OptionsDefault()))) === null) return null;
        break;
      case Tag.NamedFile:
        if (writer.writeStr("{\n") === null) return null;
        aim<u32>(indent2, (aimed<u32>(indent2) + 1) >>> 0);
        if (writeIndent(writer, indent2) === null) return null;
        if (
          writer.writeStr(
            `${displayed(stringFmtJson(this.namedFile()[0], buf, jsonFormatterUTF8OptionsDefault()))}: ${displayed(stringFmtJson(this.namedFile()[1], buf, jsonFormatterUTF8OptionsDefault()))},\n`,
          ) === null
        )
          return null;
        aim<u32>(indent2, (aimed<u32>(indent2) - 1) >>> 0);
        if (writeIndent(writer, indent2) === null) return null;
        if (writer.writeStr(utf8Of(ch("}"))) === null) return null;
        break;
      case Tag.Dir:
        if (writer.writeStr(displayed(stringFmtJson(this.dir(), buf, jsonFormatterUTF8OptionsDefault()))) === null) return null;
        break;
      default: {
        if (writer.writeStr(utf8Of(ch("{"))) === null) return null;
        aim<u32>(indent2, (aimed<u32>(indent2) + 1) >>> 0);
        const list = this.map().get(externStrings);
        let any_: boolean = false;
        let i: usize = 0;
        while (i < list.length) {
          if (!any_) {
            any_ = true;
            if (writer.writeStr(utf8Of(10)) === null) return null;
          }
          if (writeIndent(writer, indent2) === null) return null;
          if (
            writer.writeStr(
              `${displayed(stringFmtJson(list[i].value, buf, jsonFormatterUTF8OptionsDefault()))}: ${displayed(stringFmtJson(list[i + 1].value, buf, jsonFormatterUTF8OptionsDefault()))},\n`,
            ) === null
          )
            return null;
          i += 2;
        }
        if (!any_) {
          if (writer.writeStr(utf8Of(ch("}"))) === null) return null;
          aim<u32>(indent2, (aimed<u32>(indent2) - 1) >>> 0);
          return true;
        }
        aim<u32>(indent2, (aimed<u32>(indent2) - 1) >>> 0);
        if (writeIndent(writer, indent2) === null) return null;
        if (writer.writeStr(utf8Of(ch("}"))) === null) return null;
        break;
      }
    }
    return true;
  }

  static init(): Bin {
    return Bin.new(Tag.None, valueInitNone());
  }

  static new(tag: Tag, value: BinRealValue): Bin {
    return new Bin(tag, value);
  }

  file(): SemverStringString {
    return this.value[0];
  }

  namedFile(): [SemverStringString, SemverStringString] {
    return this.value;
  }

  dir(): SemverStringString {
    return this.value[0];
  }

  map(): ExternalSlice<ExternalString> {
    "use inline";
    const all = loadedAll(
      storedAll([this.value], 16, (bytes, to, at) => {
        store64(to, at, load64(to, at) | bytes[0][0]);
        store64(to, at + 8, load64(to, at + 8) | bytes[1][0]);
      }),
      8,
      (from: Bytes, at: usize): ExternalSlice<ExternalString> => loadExternalSlice(from, at),
    );
    return all[0];
  }
}

export const enum ToJsonStyle {
  SingleLine,
  MultiLine,
}

/** By [`Tag`]: nothing, one `String`, two, or an `ExternalStringList` in place of the first. */
export type BinRealValue = [[u64], [u64]];

function valueInitNone(): BinRealValue {
  return [STRING_EMPTY, STRING_EMPTY];
}

export function valueInitFile(file: SemverStringString): BinRealValue {
  return [file, STRING_EMPTY];
}

export function valueInitNamedFile(namedFile: [SemverStringString, SemverStringString]): BinRealValue {
  return namedFile;
}

export function valueInitDir(dir: SemverStringString): BinRealValue {
  return [dir, STRING_EMPTY];
}

export const enum Tag {
  /** no bin field */
  None,
  /**
   * "bin" is a string
   * ```json
   * "bin": "./bin/foo",
   * ```
   */
  File,
  /**
   * ```json
   * "bin": {
   *     "babel": "./cli.js",
   * }
   * ```
   */
  NamedFile,
  /**
   * "bin" is a directory
   * ```json
   * "dirs": {
   *     "bin": "./bin",
   * }
   * ```
   */
  Dir,
  /**
   * ```json
   * "bin": {
   *     "babel": "./cli.js",
   *     "babel-cli": "./cli.js",
   *     "webpack-dev-server": "./cli.js",
   * }
   * ```
   */
  Map,
}

export class NamesIterator implements Value {
  constructor(
    readonly bin: Bin,
    public i: usize,
    public done: boolean,
    public dirIterator: Pinned<OwnedIterator> | null,
    readonly packageName: SemverStringString,
    /**
     * Borrowed view of the destination `node_modules` directory fd; the
     * caller owns the underlying `Dir`. Default is `Fd.INVALID`, which
     * `nextInDir()` never reaches.
     */
    readonly destinationNodeModules: Fd,
    readonly buf: Inline<Pinned<PoolGuard>>,
    readonly stringBuffer: Bytes,
    readonly externStringBuf: Lasting<ExternalString[]>,
  ) {}

  [Symbol.dispose](this: Pinned<NamesIterator>): void {
    "use inline";
    dropNamesIterator(this);
  }

  nextInDir(this: Pinned<NamesIterator>): Bytes | null | ThrownInstallErrorError {
    if (this.done) return null;
    if (this.dirIterator === null) {
      const packageName = stringSlice(this.packageName, this.stringBuffer);
      const target = fromPortable(stringSlice(this.bin.dir(), this.stringBuffer));
      const binDir = pinned(GenericPath.join([packageName, cowDeref_U8s(target)]));
      let childDir: Pinned<Dir>;
      try {
        childDir = sysDirBorrow(this.destinationNodeModules).openAt(binDir.asSlice());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
      }
      const next = iterateOwned(childDir);
      const old = this.dirIterator;
      if (old !== null) dropOwnedIterator(old);
      this.dirIterator = next;
    }
    const iter = this.dirIterator;
    for (;;) {
      const entry = orNull(() => iter.next(), ThrownSysErrorError);
      if (entry === null) break;
      if (!isBinEntry(entry)) continue;
      this.i++;
      const name = entry.name;
      return copy(this.buf.buf, name);
    }
    this.done = true;
    const old = this.dirIterator;
    if (old !== null) dropOwnedIterator(old);
    this.dirIterator = null;
    return null;
  }

  /** next filename, e.g. "babel" instead of "cli.js" */
  next(this: Pinned<NamesIterator>): Bytes | null | ThrownInstallErrorError {
    const tag = this.bin.tag;
    let name: SemverStringString;
    switch (tag) {
      case Tag.File:
      case Tag.NamedFile:
        if (this.i > 0) return null;
        this.i++;
        this.done = true;
        if (this.bin.tag === Tag.File) name = this.packageName;
        else name = this.bin.namedFile()[0];
        break;
      case Tag.Dir: {
        const result = this.nextInDir();
        if (result instanceof ThrownInstallErrorError) return result;
        return result;
      }
      case Tag.Map: {
        const map = this.bin.map();
        if (this.i >= map.len) return null;
        const index = this.i;
        this.i += 2;
        this.done = this.i >= map.len;
        name = map.get(this.externStringBuf)[index].value;
        break;
      }
      default:
        return null;
    }
    const base = basename(stringSlice(name, this.stringBuffer));
    const base2 = stripPrefix(base, ".\\") ?? base;
    return copy(this.buf.buf, base2);
  }
}

/**
 * The order in which the packages in one `node_modules` link their bins. The first package to link
 * a name keeps it.
 */
export class LinkOrder implements Value {
  constructor(
    /** True if neither the root package nor a workspace declares the dependency. */
    readonly transitive: boolean,
    /** A workspace, `file:` or `link:` directory, not a registry, tarball or git package. */
    readonly localDirectory: boolean,
    readonly dependencyName: Bytes,
  ) {}

  cmp(other: LinkOrder): int {
    "use inline";
    const cmp = bitOf(this.transitive) - bitOf(other.transitive);
    if (cmp === 0) {
      const cmp2 = bitOf(this.localDirectory) - bitOf(other.localDirectory);
      if (cmp2 === 0) return orderOfBytes(this.dependencyName, other.dependencyName);
      return cmp2;
    }
    return cmp;
  }

  static new(direct: boolean, resolution: InstallResolutionTag, dependencyName: Bytes): LinkOrder {
    "use inline";
    return new LinkOrder(
      !direct,
      resolution === TAG_Root || resolution === TAG_Workspace || resolution === TAG_Folder || resolution === TAG_Symlink,
      dependencyName,
    );
  }

  /** Returns true if a dependency of the root package or of a workspace counts as direct. */
  static declares(behavior: Behavior): boolean {
    "use inline";
    return behaviorIsProd(behavior) || behaviorIsDev(behavior) || behaviorIsOptional(behavior) || behaviorIsWorkspace(behavior);
  }

  /**
   * Compares by package, because a hoisted package keeps the id of the first dependency that
   * reached it.
   */
  static directPackages(lockfile: Lockfile): DynamicBitSet {
    const pkgs = lockfile.packages;
    const direct = pinned(DynamicBitSet.initEmpty(pkgs.len));
    const all = multiArrayListItemsResolution(pkgs);
    const dependencies = multiArrayListItemsDependencies(pkgs);
    const count = Math.min(all.length, dependencies.length);
    const resolutions = multiArrayListItemsResolutions(pkgs);
    const count2 = Math.min(count, resolutions.length);
    for (let i = 0; i < count2; i++) {
      const resolution = all[i];
      const dependencies2 = dependencies[i];
      const resolutions2 = resolutions[i];
      if (!(resolution.tag === TAG_Root || resolution.tag === TAG_Workspace)) continue;
      const dependencys = dependencies2.get(lockfile.buffers.dependencies.all());
      const all2 = resolutions2.get<u32>(lockfile.buffers.resolutions.all());
      const count = Math.min(dependencys.length, all2.length);
      for (let i2 = 0; i2 < count; i2++) {
        const dependency = dependencys[i2];
        const packageId = all2[i2];
        if (LinkOrder.declares(dependency.behavior) && packageId < pkgs.len) direct.set(packageId);
      }
    }
    return direct.moved();
  }
}

export class PriorityQueueContext implements Value {
  constructor(
    readonly lockfile: BackRef<Lockfile, Lockfile>,
    readonly directPackages: BackRef<Pinned<DynamicBitSet>, Pinned<DynamicBitSet>>,
  ) {}

  linkOrder(dependencyId: u32): LinkOrder {
    // Read these again on every comparison, because the buffers and the package list can grow
    // during the install.
    const lockfile = this.lockfile.get<Lockfile>();
    const packageId = lockfile.buffers.resolutions.room[dependencyId];
    return LinkOrder.new(
      this.directPackages.get<Pinned<DynamicBitSet>>().isSetAllowOutOfBound(packageId, false),
      multiArrayListItemsResolution(lockfile.packages)[packageId].tag,
      stringSlice(lockfile.buffers.dependencies.room[dependencyId].name, lockfile.buffers.stringBytes.bytes()),
    );
  }

  compare(a: u32, b: u32): int {
    "use inline";
    return this.linkOrder(a).cmp(this.linkOrder(b));
  }
}

function normalizedBinName(name: Bytes): Bytes {
  const i = lastIndexOfAny(name, letters("/\\:"));
  const name2 = i !== null ? cut(name, i + 1) : name;
  // npm's `join('/', key).slice(1)` collapses `.`/`..` to empty; do the same
  // so the `.bin/<name>` destination cannot resolve outside `.bin/`.
  if (name2.length === 0 || (name2.length === 1 && name2[0] === ch(".")) || isText(name2, "..") || containsControlCharacter(name2))
    return NOTHING;
  return name2;
}

/**
 * True when a `bin` entry's target value would resolve outside the package
 * directory (absolute path or `..` traversal). The bin *value* is taken
 * verbatim from package.json, so without this check a malicious package could
 * point a bin link at (and chmod) an arbitrary file on disk (the bug class
 * npm fixed as CVE-2019-16775).
 */
export function binTargetEscapesPackageDir(target: Bytes): boolean {
  // Windows drive-relative paths (`C:foo`, `C:..\evil`) are not "absolute"
  // (no separator after the colon) and their `C:..` component is not a bare
  // `..`, so they would slip past the depth walk below while still resolving
  // outside the package directory. A colon in the *first* component can only
  // be a drive prefix (or an NTFS alternate-data-stream on the leading
  // segment) — reject it. Colons in later components are left alone so Unix
  // filenames containing `:` keep working.
  const self_ = splitAny(target, letters("/\\")).next();
  if (self_ !== null && containsChar(self_, ch(":"))) return true;
  // Normalizing can make any component the first.
  return pathsPortableClimbsOut(target);
}

/** The OS stops reading a path at a NUL byte, so `..\0x` would open `..`. */
export function pathClimbsOut(path: Bytes): boolean {
  "use inline";
  return pathsClimbsOut(path) || containsChar(path, 0);
}

/** The path that a `bin` or `directories.bin` value means, if it is one to link. */
export function binTargetInPackage(target: Bytes): Cow<Bytes, Pinned<Buf>> | null {
  const target2 = fromPortable(target);
  return cowDeref_U8s(target2).length !== 0 && !binTargetEscapesPackageDir(cowDeref_U8s(target2)) ? target2 : null;
}

function binTargetNeedsResolvedContainmentCheck(target: Bytes): boolean {
  "use inline";
  const components = pinned(bunPathsComponents(target));
  const first = components.next();
  if (first === null) return false;
  return isText(first, ".") || isText(first, "..") || components.next() !== null;
}

/** A trailing separator would make `lchmod` follow a symlink. */
function binTargetPath(packageDir: Bytes, target: Bytes): GenericPath<Pinned<HeapBackend>> {
  return GenericPath.resolve([packageDir, target]);
}

function binDirPath(nodeModules: Bytes): GenericPath<Pinned<HeapBackend>> {
  "use inline";
  const path = pinned(GenericPath.fromU8(nodeModules));
  path.push(letters(".bin"));
  return path.moved();
}

/** For the entries of `directories.bin`. A bin name never has a `\`, see `normalizedBinName`. */
function isBinEntry(entry: Pinned<IteratorResult>): boolean {
  const kind = entry.kind;
  return (kind === FileKind.SymLink || kind === FileKind.File) && !containsChar(entry.name, ch("\\"));
}

export class Linker implements Value {
  constructor(
    readonly bin: Bin,
    /** The folder that has `targetPackageName` in it. `null` means `nodeModulesPath`. */
    public targetNodeModulesPath: Bytes | null,
    /**
     * Usually will be the same as `packageName`.
     * Used to support native bin linking.
     */
    public targetPackageName: Bytes,
    public seen: Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>> | null,
    readonly nodeModulesPath: Bytes,
    /** Used for generating relative paths */
    readonly packageName: Bytes,
    readonly globalBinPath: Bytes,
    readonly stringBuf: Bytes,
    readonly externStringBuf: Lasting<ExternalString[]>,
    /**
     * Whether `nodeModulesPath` is a symlink (see `LinkedNodeModules`). `null` means not checked
     * yet. Behind a symlink, a directory that has a bin's name is kept, and linking fails.
     */
    public isBehindLink: boolean | null,
    public err: InstallErrorError | null,
    public skippedDueToMissingBin: boolean,
  ) {}

  /**
   * libc can only read the umask by setting it, so call this while the process has a single
   * thread.
   */
  static ensureUmask(): void {
    execMode();
  }

  static withIsBehindLink(known: Ref<boolean | null>, nodeModulesPath: Bytes): boolean {
    "use inline";
    if (known.value === null) known.value = LinkedNodeModules.isAt(nodeModulesPath) === true;
    return known.value;
  }

  makeBinDir(this: Pinned<Linker>): void {
    let kept: Pinned<Dir> | null = null;
    let x: true | ThrownSysErrorError;
    try {
      try {
        const made = Dir.cwd();
        kept = made;
        const self = pinned(binDirPath(this.nodeModulesPath));
        made.makePath(self.asSlice());
        x = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        x = e;
      }
    } finally {
      if (kept !== null) kept.drop();
    }
  }

  /**
   * The global bin directory also has files that Bun didn't create, so only a link into
   * `globalOwner` is removed.
   */
  static unlinkBinOrShim(absDest: Bytes, globalOwner: Bytes | null): void {
    if (globalOwner !== null) {
      const linkBuf = pinned(pathBufferPoolGet());
      try {
        const result = caught(() => readlink(absDest, linkBuf.buf), ThrownSysErrorError);
        done2: {
          if (!(result instanceof ThrownSysErrorError)) {
            const len = result as usize;
            if (Linker.linkLeadsInto(absDest, cut(linkBuf.buf, 0, len), globalOwner)) break done2;
          }
          return;
        }
      } finally {
        linkBuf.drop();
      }
    }
    // An `.exe` without its `.bunx` is a program, `bun.exe` for one.
    failureOf(() => unlink(absDest), ThrownSysErrorError);
  }

  /**
   * Returns true if the symlink at `absDest` with the target `link` points into `absDir`. The
   * check is lexical.
   */
  static linkLeadsInto(absDest: Bytes, link: Bytes, absDir: Bytes): boolean {
    const resolved = pinned(GenericPath.resolve([dirname(absDest) ?? NOTHING, link]));
    return isParentOrEqual(absDir, resolved.asSlice()) === ParentEqual.Parent;
  }

  linkBinOrCreateShim(
    this: Pinned<Linker>,
    absTarget: Bytes,
    absDest: Bytes,
    global: boolean,
    targetNeedsResolvedContainmentCheck: boolean,
  ): void {
    // First, because in such a directory the target can look missing.
    if (zStrLen(absDest) >= MAX_PATH_BYTES) {
      if (this.err === null) this.err = errorFrom_391();
      return;
    }
    // Skip if the target does not exist. This is important because placing a dangling
    // shim in path might break a postinstall
    const result = caught(() => stat(absTarget), ThrownSysErrorError);
    if (!!(result instanceof ThrownSysErrorError)) {
      this.skippedDueToMissingBin = true;
      return;
    }
    const targetStat = pinned(result.copy());
    if (targetNeedsResolvedContainmentCheck) {
      if (this.resolvedTargetParentEscapesPackageDir(absTarget)) return;
    }
    const seen = this.seen;
    if (seen !== null) {
      // Skip seen destinations for this tree
      // https://github.com/npm/cli/blob/22731831e22011e32fa0ca12178e242c2ee2b33d/node_modules/bin-links/lib/link-gently.js#L30
      if (seen.inner.containsKeyBytes(absDest)) {
        // The name is taken, and `bunx <this package>` starts the file itself.
        Linker.makeExecutable(absTarget, targetStat);
        return;
      }
    }
    // StringHashMap::get_or_put boxes the key on insert.
    const seen2 = this.seen;
    if (seen2 !== null) seen2.getOrPutTrue(absDest);
    binlinksInc();
    const symlink = this.createSymlink(absTarget, absDest, global);
    // ignore directories, creating a shim for one won't do anything
    // The package's other bins are still linked, and the first error is reported.
    if (symlink instanceof ThrownInstallErrorError) {
      const err = symlink.error;
      if (this.err === null) this.err = err;
      const seen = this.seen;
      if (seen !== null) seen.inner.removeTrue(absDest);
      return;
    }
    Linker.makeExecutable(absTarget, targetStat);
  }

  static makeExecutable(absTarget: Bytes, targetStat: Pinned<Stat>): void {
    const mode = execMode();
    if ((targetStat.stMode & 0x1ff) !== mode) failureOf(() => lchmod(absTarget, mode), ThrownSysErrorError);
    Linker.tryNormalizeShebang(absTarget, wrapU64(targetStat.stSize));
  }

  static tryNormalizeShebang(absTarget: Bytes, size: u64): void {
    const shebangBuf = zeros(2048);
    // any error here is ignored
    let chunkLen: usize;
    block: {
      const result = caught((): Pinned<File> => File.openat(fdCwd(), absTarget, RDONLY, 0), ThrownSysErrorError);
      if (!!(result instanceof ThrownSysErrorError)) return;
      const binForReading = result;
      try {
        const result = caught((): usize => binForReading.read(shebangBuf), ThrownSysErrorError);
        if (!!(result instanceof ThrownSysErrorError)) return;
        let read: usize = result;
        // `size` tells the end of a small file from a short read, without a second read.
        if (u64(read) < minU64(size, 0x800n)) {
          let rest: usize | ThrownSysErrorError;
          try {
            rest = binForReading.readAll(cut(shebangBuf, read, 2048));
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            rest = e;
          }
          if (!!(rest instanceof ThrownSysErrorError)) return;
          read += rest;
        }
        chunkLen = read;
        break block;
      } finally {
        binForReading.drop();
      }
    }
    const chunk = cut(shebangBuf, 0, chunkLen);
    // 123 4 5
    // #!a\r\n
    if (chunk.length < 5 || chunk[0] !== ch("#") || chunk[1] !== ch("!")) return;
    const newline = immutableIndexOfChar(chunk, 10);
    if (newline === null) return;
    const chunkWithoutNewline = cut(chunk, 0, newline);
    if (!(chunkWithoutNewline.length !== 0 && chunkWithoutNewline[chunkWithoutNewline.length - 1] === 13)) return;
    // We have to do an atomic replace here, use a randomly generated
    // filename in the same folder, read the entire original file
    // contents using bun.sys.File.readFrom, then write the temporary file, then
    // overwite the old one with the new one via bun.sys.renameat. And
    // always unlink the old one. If it fails for any reason then exit
    // early.
    const tmpnameBuf = zeros(1024);
    const result = caught(() => FileSystem.tmpname(basename(absTarget), tmpnameBuf, hash(chunkWithoutNewline)), ThrownSystemErrno);
    if (!!(result instanceof ThrownSystemErrno)) return;
    const tmpname = result;
    let originalContents: Pinned<Buf>;
    let content: Bytes;
    if (chunk.length >= 0x800) {
      // Partial read. Need to read the rest of the file.
      const contents = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), absTarget), ThrownSysErrorError);
      if (!!(contents instanceof ThrownSysErrorError)) return;
      originalContents = contents;
      content = originalContents.bytes();
    } else {
      content = chunk;
    }
    // Get original file permissions to preserve them (including setuid/setgid/sticky bits)
    const result2 = caught(() => fstatat(fdCwd(), absTarget), ThrownSysErrorError);
    if (!!(result2 instanceof ThrownSysErrorError)) return;
    const originalStat = pinned(result2.copy());
    const originalMode = originalStat.stMode;
    // Create temporary file path
    const tmppath = pinned(GenericPath.fromU8(absTarget));
    tmppath.setBasename(tmpname);
    // Write to temporary file with corrected content
    const result3 = caught(() => Tmpfile.open(fdCwd(), tmppath, WRONLY | CREAT | TRUNC, originalMode), ThrownSysErrorError);
    if (!!(result3 instanceof ThrownSysErrorError)) return;
    const tmp = result3;
    let tmpLives = true;
    try {
      const tmpfile = tmp.file;
      // Write the corrected shebang (without \r)
      let result: true | ThrownSysErrorError;
      try {
        sysFileBorrow(tmpfile.value).writeAll(cut(chunkWithoutNewline, 0, chunkWithoutNewline.length - 1));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownSysErrorError) return;
      let result2: true | ThrownSysErrorError;
      try {
        sysFileBorrow(tmpfile.value).writeAll(letters("\n"));
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result2 = e;
      }
      if (result2 instanceof ThrownSysErrorError) return;
      // Write the rest of the file (after the newline)
      if (content.length > newline + 1) {
        // Reapply original permissions (umask was applied during openat, so we need to restore)
        let result: true | ThrownSysErrorError;
        try {
          sysFileBorrow(tmpfile.value).writeAll(cut(content, newline + 1));
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          result = e;
        }
        if (result instanceof ThrownSysErrorError) return;
      }
      const result3 = failureOf(() => fchmodat(fdCwd(), tmp.getName(), originalStat.stMode & 0x1ff, 0), ThrownSysErrorError);
      if (result3 instanceof ThrownSysErrorError) return;
      // Atomic replace: rename temp file to original
      let result4: true | ThrownSysErrorError;
      try {
        tmpLives = false;
        tmp.close(ownDrop).renameToFd(fdCwd(), absTarget);
        result4 = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result4 = e;
      }
      // Nothing to do!
      return;
    } finally {
      if (tmpLives) dropTmpfileGenericPathHeapBackendU8StyleFalseFd(tmp);
    }
  }

  createSymlink(this: Pinned<Linker>, absTarget: Bytes, absDest: Bytes, global: boolean): true | ThrownInstallErrorError {
    const absDestDir = dirname(absDest) ?? NOTHING;
    const self = pinned(GenericPath.relative(absDestDir, absTarget));
    const relTarget = self.asSlice();
    let failure: true | ThrownSysErrorError = failureOf(() => symlinkRunningExecutable(relTarget, absDest), ThrownSysErrorError);
    // `.bin` hasn't been created yet. The global bin dir is not created here.
    let holds = !global;
    if (holds) {
      if (failure instanceof ThrownSysErrorError && failure.error.getErrno() === SystemErrno.ENOENT) holds = true;
      else holds = false;
    }
    if (holds) {
      this.makeBinDir();
      const result = failureOf(() => symlinkRunningExecutable(relTarget, absDest), ThrownSysErrorError);
      failure = result;
    }
    if (!(failure instanceof ThrownSysErrorError)) return true;
    const err2 = failure.error;
    const errno = err2.getErrno();
    if (!(errno === SystemErrno.EEXIST || errno === SystemErrno.EPERM || errno === SystemErrno.EACCES || errno === SystemErrno.ENOTSUP))
      return new ThrownInstallErrorError(errorFromSysErrorError(err2));
    // Either the name is taken or the directory is read-only. Look at what's there to find out.
    const existing = pinned(pathBufferPoolGet());
    try {
      const result = caught(() => readlink(absDest, existing.buf), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        const len = result as usize;
        if (isSame(cut(existing.buf, 0, len), relTarget)) return true;
      }
      if (!(result instanceof ThrownSysErrorError)) {
        const len = result as usize;
        // The global bin directory also has files that Bun didn't put there, such as `bun`
        // itself.
        if (global && !Linker.linkLeadsInto(absDest, cut(existing.buf, 0, len), this.nodeModulesPath)) {
          return new ThrownInstallErrorError({ kind: ErrorKind.Sys, value: SystemErrno.EEXIST });
        }
        failureOf(() => unlink(absDest), ThrownSysErrorError);
      } else {
        if (!(result instanceof ThrownSysErrorError)) unreachable();
        const readlinkErr = result.error;
        const readlinkErrErrno = readlinkErr.getErrno();
        matched: {
          switch (readlinkErrErrno) {
            case SystemErrno.EINVAL: {
              if (global) {
                // A file or a directory.
                return new ThrownInstallErrorError({ kind: ErrorKind.Sys, value: SystemErrno.EEXIST });
              }
              const ref = new Ref<boolean | null>(this.isBehindLink);
              const withIsBehindLink = Linker.withIsBehindLink(ref, this.nodeModulesPath);
              this.isBehindLink = ref.value;
              if (withIsBehindLink) {
                // pnpm writes its commands as files, so a file is replaced. `unlink` fails on a directory.
                // If an existing entry isn't the problem, linking would just fail again.
                if ((errno as SystemErrno) !== SystemErrno.EEXIST) return new ThrownInstallErrorError(errorFromSysErrorError(err2));
                const result = failureOf(() => unlink(absDest), ThrownSysErrorError);
                if (result instanceof ThrownSysErrorError) {
                  return new ThrownInstallErrorError({ kind: ErrorKind.Sys, value: SystemErrno.EEXIST });
                }
                break matched;
              }
              failureOf(() => deleteTreeAbsolute(absDest), ThrownSysErrorError);
              break matched;
            }
            case SystemErrno.ENOENT:
              if ((errno as SystemErrno) === SystemErrno.EEXIST) break matched;
              if (!global) {
                let result: true | ThrownSysErrorError;
                try {
                  const self2 = pinned(GenericPath.fromU8(absDestDir));
                  access(self2.asSlice(), W_OK);
                  result = true;
                } catch (e) {
                  if (!(e instanceof ThrownSysErrorError)) throw e;
                  result = e;
                }
                if (!(result instanceof ThrownSysErrorError)) {
                  // Removed in the meantime.
                  // The name is free and the directory is writable, so this file system doesn't
                  // support symlinks (e.g. Android's shared storage).
                  makeOnce(ONCE, 0, () => {
                    const p = err2.getName();
                    printTintedTo(
                      Destination.Stderr,
                      c =>
                        `${c.yellow}warn${c.r}${c.d}:${c.r} ${asUtf8(p)}: cannot create symlinks in ${asUtf8(absDestDir)}, skipping bin links\n`,
                    );
                    flush();
                    flush();
                    return true;
                  });
                  catchUp();
                  return true;
                }
              }
              break;
          }
          return new ThrownInstallErrorError(errorFromSysErrorError(err2));
        }
      }
      try {
        symlinkRunningExecutable(relTarget, absDest);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
      }
      return true;
    } finally {
      existing.drop();
    }
  }

  resolvedTargetParentEscapesPackageDir(this: Pinned<Linker>, absTarget: Bytes): boolean {
    const packageDir = caught((): Pinned<GenericPath<Pinned<HeapBackend>>> => this.targetPackageDir(), ThrownNameTooLong);
    if (!!(packageDir instanceof ThrownNameTooLong)) return true;
    const packageDir2 = packageDir.asSlice();
    const escapes = Linker.targetEscapesBeneathPackageDir(packageDir2, absTarget);
    if (escapes !== null) return escapes;
    const realPackageDirBuf = pinned(pathBufferPoolGet());
    try {
      const resolved = caught((): Bytes => realpath(packageDir2, realPackageDirBuf.buf), ThrownSysErrorError);
      if (resolved instanceof ThrownSysErrorError) return true;
      const targetParent = dirname(absTarget);
      if (targetParent === null) return true;
      using realParentBuf = pinned(pathBufferPoolGet());
      let realParent: Bytes | ThrownSysErrorError;
      try {
        const self = pinned(GenericPath.fromU8(targetParent));
        realParent = realpath(self.asSlice(), realParentBuf.buf);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        realParent = e;
      }
      if (realParent instanceof ThrownSysErrorError) return true;
      if (isParentOrEqual(resolved, realParent) === ParentEqual.Unrelated) return true;
      return false;
    } finally {
      realPackageDirBuf.drop();
    }
  }

  static targetEscapesBeneathPackageDir(packageDir: Bytes, absTarget: Bytes): boolean | null {
    const rel = bunPathsStripPrefix(absTarget, packageDir);
    if (rel === null) return null;
    if (rel.length === 0) return null;
    const relParent = dirname(rel);
    if (relParent === null) return false;
    const result = caught(() => Dir.fromFd(openDirAbsolute(packageDir)), ThrownSysErrorError);
    if (!!(result instanceof ThrownSysErrorError)) return true;
    using dir = result;
    const flags = PATH | O_CLOEXEC;
    let opened: Fd | ThrownSysErrorError;
    try {
      const fd = dir.fd;
      const self = pinned(GenericPath.fromU8(relParent));
      opened = openat2Beneath(fd, self.asSlice(), flags, 0);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      opened = e;
    }
    let dir2: Pinned<Dir> | ThrownSysErrorError;
    try {
      if (opened instanceof ThrownSysErrorError) throw opened;
      dir2 = Dir.fromFd(opened);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      dir2 = e;
    }
    if (!(dir2 instanceof ThrownSysErrorError)) {
      using rest = dir2;
      return false;
    }
    const err = dir2.error;
    const errno = err.getErrno();
    if (errno === SystemErrno.ENOSYS || errno === SystemErrno.EPERM || errno === SystemErrno.EAGAIN || errno === SystemErrno.EINVAL)
      return null;
    return true;
  }

  /**
   * True when the native binlink optimization has redirected the link
   * target into a different package than the one that declared the
   * `bin` field (e.g. `@anthropic-ai/claude-code` -> `@anthropic-ai/claude-code-linux-x64`).
   */
  isNativeBinlinkRedirect(this: Pinned<Linker>): boolean {
    "use inline";
    return !isSame(this.targetPackageName, this.packageName);
  }

  /**
   * Resolve the absolute target for a bin entry inside `packageDir`.
   *
   * When redirected into a platform-specific optional dependency (native
   * binlink optimization), the platform package may lay the binary out
   * differently than the root package's `bin` field expects. esbuild
   * mirrors the path exactly (`bin/esbuild` in both) but other packages
   * ship the binary at the package root under the bin name (e.g.
   * `@anthropic-ai/claude-code` has `bin/claude.exe` in the root package
   * but `claude` at the root of `@anthropic-ai/claude-code-linux-x64`,
   * which has no `bin` field of its own).
   *
   * All candidates come from the root package's `bin` entry - its
   * value (`target`) and its key (`binName`):
   *   1. `<package_dir>/<target>` - the path from the root `bin` field
   *   2. `<package_dir>/<bin_name>` - the bin name at package root
   *   3. `<package_dir>/<basename(target)>` - the target's filename at
   *      package root (`@anthropic-ai/claude-code-win32-x64` ships
   *      `claude.exe` at root while the root package's `bin` is
   *      `bin/claude.exe`)
   *   4. `<package_dir>/<bin_name>.exe` - esbuild ships `esbuild.exe` at
   *      the root of `@esbuild/win32-x64` while the root package's `bin`
   *      is the extensionless `bin/esbuild`. Not `#[cfg(windows)]`-gated
   *      so the redirect still resolves when cross-installing with
   *      `--os win32`.
   *
   * Falls through to (1) when nothing exists so the existing
   * `skippedDueToMissingBin` retry-without-redirect path still fires.
   */
  resolveBinTarget(this: Pinned<Linker>, packageDir: Bytes, target: Bytes, binName: Bytes): GenericPath<Pinned<HeapBackend>> {
    if (!this.isNativeBinlinkRedirect()) return binTargetPath(packageDir, target);
    const targetBasename = basename(target);
    const inSubdir = targetBasename.length !== target.length;
    const exeName =
      binName.length !== 0 && !hasSuffixComptime(binName, letters(".exe")) ? pinned(concat(binName, letters(".exe"))) : pinned(new Buf());
    const atRoot = inSubdir ? targetBasename : NOTHING;
    const all: Lasting<Bytes[]> = [target, binName, atRoot, exeName.bytes()];
    for (const candidate of all) {
      if (candidate.length !== 0 && !pathClimbsOut(candidate)) {
        const absTarget = pinned(binTargetPath(packageDir, candidate));
        if (existsZ(absTarget.asSlice())) return absTarget.moved();
      }
    }
    // Nothing found; return the primary so `linkBinOrCreateShim` sets
    // `skippedDueToMissingBin` and the caller retries without the
    // redirect.
    return binTargetPath(packageDir, target);
  }

  /** Checks the length, because a target that `stat` rejects is skipped as missing. */
  targetPackageDir(this: Pinned<Linker>): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    const nodeModulesPath = this.targetNodeModulesPath ?? this.nodeModulesPath;
    return GenericPath.fromParts([nodeModulesPath, this.targetPackageName]).checkLen();
  }

  /** `.bin`, or the global bin directory. */
  destinationDir(this: Pinned<Linker>, global: boolean): GenericPath<Pinned<HeapBackend>> {
    if (global) return GenericPath.fromU8(this.globalBinPath).checkLen();
    return binDirPath(this.nodeModulesPath).checkLen();
  }

  link(this: Pinned<Linker>, global: boolean): void {
    "use inline";
    const result = this.tryLink(global);
    if (result instanceof ThrownInstallErrorError) {
      const err = result.error;
      this.err = err;
    }
  }

  tryLink(this: Pinned<Linker>, global: boolean): true | ThrownInstallErrorError {
    let packageDir: Pinned<GenericPath<Pinned<HeapBackend>>>;
    try {
      packageDir = this.targetPackageDir();
    } catch (e) {
      if (!(e instanceof ThrownNameTooLong)) throw e;
      return new ThrownInstallErrorError(errorFrom_391());
    }
    let destDir: Pinned<GenericPath<Pinned<HeapBackend>>>;
    try {
      destDir = this.destinationDir(global);
    } catch (e) {
      if (!(e instanceof ThrownNameTooLong)) throw e;
      return new ThrownInstallErrorError(errorFrom_391());
    }
    const { bin, stringBuf } = this;
    const externStringBuf = this.externStringBuf;
    switch (bin.tag) {
      case Tag.None:
        break;
      case Tag.File: {
        const name = dependencyUnscopedPackageName(this.packageName);
        const target = stringSlice(bin.file(), stringBuf);
        const target2 = binTargetInPackage(target);
        if (target2 !== null && name.length !== 0) {
          const absTarget = pinned(this.resolveBinTarget(packageDir.asSlice(), cowDeref_U8s(target2), name));
          const bytes = absTarget.asSlice();
          using made = pinned(destDir.pushScoped(name));
          this.linkBinOrCreateShim(bytes, made.path.asSlice(), global, binTargetNeedsResolvedContainmentCheck(cowDeref_U8s(target2)));
        }
        break;
      }
      case Tag.NamedFile: {
        const [name, target]: [SemverStringString, SemverStringString] = bin.namedFile();
        const name2 = normalizedBinName(stringSlice(name, stringBuf));
        const target2 = stringSlice(target, stringBuf);
        const target3 = binTargetInPackage(target2);
        if (target3 !== null && name2.length !== 0) {
          const absTarget = pinned(this.resolveBinTarget(packageDir.asSlice(), cowDeref_U8s(target3), name2));
          const bytes = absTarget.asSlice();
          using made = pinned(destDir.pushScoped(name2));
          this.linkBinOrCreateShim(bytes, made.path.asSlice(), global, binTargetNeedsResolvedContainmentCheck(cowDeref_U8s(target3)));
        }
        break;
      }
      case Tag.Map: {
        const from = bin.map().off;
        const end = bin.map().end();
        for (let i = from; i < end; i += 2) {
          const name = normalizedBinName(externStringBuf[i].slice(stringBuf));
          const target = externStringBuf[(i + 1) >>> 0].slice(stringBuf);
          const target2 = binTargetInPackage(target);
          if (target2 !== null && name.length !== 0) {
            const absTarget = pinned(this.resolveBinTarget(packageDir.asSlice(), cowDeref_U8s(target2), name));
            const bytes = absTarget.asSlice();
            using made = pinned(destDir.pushScoped(name));
            this.linkBinOrCreateShim(bytes, made.path.asSlice(), global, binTargetNeedsResolvedContainmentCheck(cowDeref_U8s(target2)));
          }
        }
        break;
      }
      default: {
        const target = binTargetInPackage(stringSlice(bin.dir(), stringBuf));
        if (target === null) return true;
        const absTargetDir = pinned(binTargetPath(packageDir.asSlice(), cowDeref_U8s(target)));
        const result = caught(() => openDirAbsolute(absTargetDir.asSlice()), ThrownSysErrorError);
        if (result instanceof ThrownSysErrorError) {
          if (result instanceof ThrownSysErrorError) {
            const err = result.error;
            if (err.getErrno() === SystemErrno.ENOENT) {
              // https://github.com/npm/cli/blob/366c07e2f3cb9d1c6ddbd03e624a4d73fbd2676e/node_modules/bin-links/lib/link-gently.js#L43
              this.skippedDueToMissingBin = true;
              return true;
            }
          }
          if (!(result instanceof ThrownSysErrorError)) unreachable();
          const err = result.error;
          return new ThrownInstallErrorError(errorFromSysErrorError(err));
        }
        const d = result as i32;
        const targetDir = Dir.fromFd(d);
        using targetDir2: Pinned<Dir> = targetDir;
        const iter = pinned(iterateDir(targetDir.fd));
        for (;;) {
          const iteratorResult = orNull(() => iter.next(), ThrownSysErrorError);
          if (iteratorResult === null) break;
          if (!isBinEntry(iteratorResult)) continue;
          const entryName = iteratorResult.name;
          using absTarget = pinned(absTargetDir.pushScoped(entryName));
          using absDest = pinned(destDir.pushScoped(entryName));
          this.linkBinOrCreateShim(absTarget.path.asSlice(), absDest.path.asSlice(), global, true);
        }
        break;
      }
    }
    return true;
  }

  unlink(this: Pinned<Linker>, global: boolean): void {
    "use inline";
    const result = this.tryUnlink(global);
    if (result instanceof ThrownInstallErrorError) {
      const err = result.error;
      this.err = err;
    }
  }

  tryUnlink(this: Pinned<Linker>, global: boolean): true | ThrownInstallErrorError {
    let packageDir: Pinned<GenericPath<Pinned<HeapBackend>>>;
    try {
      packageDir = this.targetPackageDir();
    } catch (e) {
      if (!(e instanceof ThrownNameTooLong)) throw e;
      return new ThrownInstallErrorError(errorFrom_391());
    }
    let destDir: Pinned<GenericPath<Pinned<HeapBackend>>>;
    try {
      destDir = this.destinationDir(global);
    } catch (e) {
      if (!(e instanceof ThrownNameTooLong)) throw e;
      return new ThrownInstallErrorError(errorFrom_391());
    }
    const { bin, stringBuf } = this;
    const externStringBuf = this.externStringBuf;
    switch (bin.tag) {
      case Tag.None:
        break;
      case Tag.File: {
        const name = dependencyUnscopedPackageName(this.packageName);
        if (name.length !== 0) {
          const bytes = packageDir.asSlice();
          const owner = global ? bytes : null;
          using made = pinned(destDir.pushScoped(name));
          Linker.unlinkBinOrShim(made.path.asSlice(), owner);
        }
        break;
      }
      case Tag.NamedFile: {
        const name = normalizedBinName(stringSlice(bin.namedFile()[0], stringBuf));
        if (name.length !== 0) {
          const bytes = packageDir.asSlice();
          const owner = global ? bytes : null;
          using made = pinned(destDir.pushScoped(name));
          Linker.unlinkBinOrShim(made.path.asSlice(), owner);
        }
        break;
      }
      case Tag.Map: {
        const from = bin.map().off;
        const end = bin.map().end();
        for (let i = from; i < end; i += 2) {
          const name = externStringBuf[i].slice(stringBuf);
          const name2 = normalizedBinName(name);
          if (name2.length !== 0) {
            const bytes = packageDir.asSlice();
            const owner = global ? bytes : null;
            using made = pinned(destDir.pushScoped(name2));
            Linker.unlinkBinOrShim(made.path.asSlice(), owner);
          }
        }
        break;
      }
      default: {
        const target = fromPortable(stringSlice(bin.dir(), stringBuf));
        if (cowDeref_U8s(target).length === 0) return true;
        const absTargetDir = pinned(binTargetPath(packageDir.asSlice(), cowDeref_U8s(target)));
        let fd: Fd;
        try {
          fd = openDirAbsolute(absTargetDir.asSlice());
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
        }
        using targetDir = Dir.fromFd(fd);
        const iter = pinned(iterateDir(targetDir.fd));
        for (;;) {
          const entry = orNull(() => iter.next(), ThrownSysErrorError);
          if (entry === null) break;
          if (isBinEntry(entry)) {
            const name = entry.name;
            if (name.length !== 0) {
              const bytes = packageDir.asSlice();
              const owner = global ? bytes : null;
              using made = pinned(destDir.pushScoped(name));
              Linker.unlinkBinOrShim(made.path.asSlice(), owner);
            }
          }
        }
        break;
      }
    }
    return true;
  }
}

const EXEC_MODE: Lasting<(u32 | null)[]> = only<u32 | null>(newOnce<u32>());

/** The mode of a bin target, `0o777 & !umask`. */
function execMode(): u32 {
  "use tool";
  makeOnce(EXEC_MODE, 0, (): u32 | null => {
    const prev = umask(0);
    umask(prev);
    return 0x1ff & ~prev;
  });
  catchUp();
  return EXEC_MODE[0]!;
}

/**
 * The installers only link the bins of packages that the command names or installs. This links
 * the bins of the remaining global packages, skipping any name that is already taken.
 */
export function linkFreeGlobalBins(lockfile: Lockfile, globalBinPath: Bytes): void {
  const pkgs = lockfile.packages;
  const all = multiArrayListItemsDependencies(pkgs);
  const allDependencies = all.length > 0 ? all[0] : null;
  const externalSlices = multiArrayListItemsResolutions(pkgs);
  if (!(allDependencies !== null && externalSlices.length > 0)) return;
  const resolutions = externalSlices[0];
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const dependencies = allDependencies.get(lockfile.buffers.dependencies.all());
  const resolutions2 = resolutions.get<u32>(lockfile.buffers.resolutions.all());
  const count = Math.min(dependencies.length, resolutions2.length);
  const placed = pinned(new Vec<[Bytes, u32]>());
  placed.reserve(count);
  for (let i = 0; i < count; i++) placed.push([stringSlice(dependencies[i].name, stringBuf), resolutions2[i]]);
  linkFreeBins(lockfile, letters("node_modules"), globalBinPath, placed.all());
}

/**
 * Adds every entry of the `binPath` folder to `seen`. The linker skips destinations in `seen`,
 * so it leaves those entries untouched.
 */
function seeNamesIn(binPath: Bytes, seen: Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>): void {
  using binDir = Dir.open(binPath);
  const binPath2 = pinned(GenericPath.fromU8(binPath));
  const iter = pinned(iterateDir(binDir.fd));
  for (;;) {
    const entry = orNull(() => iter.next(), ThrownSysErrorError);
    if (entry === null) break;
    const name = entry.name;
    using made = pinned(binPath2.pushScoped(name));
    seen.putTrue(made.path.asSlice(), true);
  }
}

/** Calls `seeNamesIn` on the `.bin` folder of `node_modules`. A missing `.bin` adds nothing. */
export function seeLinkedNames(nodeModules: Bytes, seen: Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>): void {
  let result: true | ThrownSysErrorError;
  try {
    const self = pinned(binDirPath(nodeModules));
    seeNamesIn(self.asSlice(), seen);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e;
  }
}

/**
 * Links the bins of the packages in `placed`, in order, skipping names that are already taken.
 * `placed` pairs each package with its folder name in `node_modules`.
 */
export function linkFreeBins(lockfile: Lockfile, nodeModules: Bytes, globalBinPath: Bytes | null, placed: Lasting<[Bytes, u32][]>): void {
  const nodeModulesPath = pinned(GenericPath.fromTopLevelDir());
  nodeModulesPath.push(nodeModules);
  const seen = pinned(StringHashMap.default2<true, typeof OfBytes3>(OfBytes3));
  // The linker creates a missing `.bin`, but never a missing global bin folder.
  if (globalBinPath !== null) {
    if (failureOf(() => seeNamesIn(globalBinPath, seen), ThrownSysErrorError) instanceof ThrownSysErrorError) return;
  }
  if (globalBinPath === null) seeLinkedNames(nodeModulesPath.asSlice(), seen);
  for (const [folder, packageId] of placed) {
    const all = multiArrayListItemsBin(lockfile.packages);
    if (packageId >= all.length) continue;
    const bin = all[packageId];
    if (bin.tag === Tag.None) continue;
    const room = pinned(
      new Linker(
        bin,
        /* targetNodeModulesPath */ null,
        /* targetPackageName */ folder,
        seen,
        nodeModulesPath.asSlice(),
        /* packageName */ folder,
        globalBinPath ?? ZSTR_EMPTY,
        /* stringBuf */ lockfile.buffers.stringBytes.bytes(),
        /* externStringBuf */ lockfile.buffers.externStrings.all(),
        /* isBehindLink */ false,
        /* err */ null,
        /* skippedDueToMissingBin */ false,
      ),
    );
    room.link(globalBinPath !== null);
  }
}

/** Bins of a package's dependency that the hoisted tree gives to another package. */
export class BinConflict implements Value {
  constructor(
    public packageId: u32,
    public alias: SemverStringString,
    public nodeModules: Bytes,
    readonly names: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  moved(): BinConflict {
    return new BinConflict(this.packageId, this.alias, this.nodeModules, this.names.moved());
  }

  become(this: Pinned<BinConflict>, other: BinConflict): void {
    this.packageId = other.packageId;
    this.alias = other.alias;
    this.nodeModules = other.nodeModules;
    this.names.become(other.names);
  }

  clone(this: Pinned<BinConflict>): BinConflict {
    return new BinConflict(this.packageId, this.alias, kept(this.nodeModules), vecOf(this.names.all().map(x => kept(x))));
  }
}

/**
 * Finds the bins of `dependencyId`'s dependencies that its scripts would find in a package that
 * it does not depend on. `treeId` is the hoisted tree it is placed in.
 */
export function findBinConflicts(
  lockfile: Lockfile,
  directPackages: Pinned<DynamicBitSet>,
  treeId: u32,
  dependencyId: u32,
): Records<BinConflict> {
  const buffers = lockfile.buffers;
  const trees = buffers.trees.all();
  const hoisted = buffers.hoistedDependencies.all();
  const dependencies = buffers.dependencies.all();
  const resolutions = buffers.resolutions.all();
  const stringBuf = buffers.stringBytes.bytes();
  // The trees that the package resolves its dependencies in, nearest first.
  const alias = stringSlice(dependencies[dependencyId].name, stringBuf);
  const found =
    trees.find(
      item =>
        item.parent === treeId &&
        isSame(item.folderName(dependencies, stringBuf), alias) &&
        !item.isUnlinkedMember(trees, hoisted, dependencies),
    ) ?? null;
  const result = found;
  const nestedId = result !== null ? result.id : null;
  const all: Lasting<u32[]> = nestedId !== null ? [nestedId] : [];
  const ancestors = pinned(vecOf(all));
  let current: u32 = treeId;
  while (current !== INVALID_ID) {
    ancestors.push(current);
    current = trees[current].parent;
  }
  const packageId = resolutions[dependencyId];
  const conflicts = pinned(dependencyBins(lockfile, packageId, ancestors.all()));
  if (conflicts.length === 0) return conflicts.moved();
  const rows = multiArrayListItemsDependencies(lockfile.packages)[packageId];
  const ancestorsAll = ancestors.all();
  const owners = pinned(new Vec<Pinned<StringHashMap<u32, Vec<u32>, typeof OfBytes3>>>());
  owners.reserve(ancestorsAll.length);
  for (let i = 0; i < ancestorsAll.length; i++) {
    const id = ancestorsAll[i];
    const lockfileOwners = pinned(binOwners(lockfile, directPackages, id, packageId));
    // The package that a tree is nested in may link its dependencies into the tree's `.bin`.
    if (nestedId !== id && !lockfile.isImporterTreeId(id)) {
      const parentId = resolutions[trees[id].dependencyId];
      for (const item of dependencyBins(lockfile, parentId, subarray(ancestors.room, i, ancestors.length)).all()) {
        const owner = item.packageId;
        if (owner !== packageId) {
          const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([rows.off, rows.end()]);
          const from = ref.value[0];
          const end = ref.value[1];
          if (!anyFrom(from, end, i2 => resolutions[i2] === owner)) {
            for (const name of item.names.all()) {
              lockfileOwners.put<typeof OfBytes3>(name, item.packageId);
              handleOom2(true);
            }
          }
        }
      }
    }
    owners.push(lockfileOwners);
  }
  let kept = 0;
  for (let i = 0; i < conflicts.length; i++) {
    const conflict = conflicts.room[i];
    conflict.names.retain(name => {
      const stringHashMaps = owners.all();
      let found: u32 | null = null;
      for (const stringHashMap of stringHashMaps) {
        const x = stringHashMap.inner.get(name);
        if (x !== null) {
          found = x;
          break;
        }
      }
      const owner = found;
      if (owner === null) return false;
      let holds = owner === packageId;
      if (!holds) {
        const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([rows.off, rows.end()]);
        const from = ref.value[0];
        const end = ref.value[1];
        holds = anyFrom(from, end, i2 => resolutions[i2] === owner);
      }
      return !holds;
    });
    if (conflict.names.length !== 0) swapRecords(conflicts.room, kept++, i);
  }
  conflicts.length = kept;
  return conflicts.moved();
}

/** All bins of the dependencies of `packageId`, which resolve in `ancestors`. */
function dependencyBins(lockfile: Lockfile, packageId: u32, ancestors: Lasting<u32[]>): Records<BinConflict> {
  const buffers = lockfile.buffers;
  const trees = buffers.trees.all();
  const hoisted = buffers.hoistedDependencies.all();
  const dependencies = buffers.dependencies.all();
  const resolutions = buffers.resolutions.all();
  const stringBuf = buffers.stringBytes.bytes();
  const bins = multiArrayListItemsBin(lockfile.packages);
  const all = multiArrayListItemsDependencies(lockfile.packages);
  if (packageId >= all.length) return new Records<BinConflict>();
  const rows = all[packageId];
  const result = pinned(new Records<BinConflict>());
  const from = rows.off;
  const end = rows.end();
  for (let row = from; row < end; row++) {
    const dependencyPackageId = resolutions[row];
    if (dependencyPackageId >= bins.length) continue;
    const bin = bins[dependencyPackageId];
    if (bin.tag === Tag.None) continue;
    const nameHash = dependencies[row].nameHash;
    let found: [u32, u32] | null = null;
    for (const ancestor of ancestors) {
      const tree = trees[ancestor];
      const result = tree.dependencies.get<u32>(hoisted).find(item => dependencies[item].nameHash === nameHash) ?? null;
      if (result !== null) {
        found = [ancestor, result];
        break;
      }
    }
    if (found === null) continue;
    const [placedIn, placed] = found;
    if (resolutions[placed] !== dependencyPackageId) continue;
    const nodeModules = absNodeModulesPath(lockfile, stringBuf, placedIn);
    if (nodeModules === null) continue;
    const alias = dependencies[placed].name;
    const names = pinned(new Vec<Bytes>());
    forEachBinName(lockfile, dependencyPackageId, alias, nodeModules.asSlice(), name => {
      names.push(kept(name));
    });
    result.push(new BinConflict(dependencyPackageId, alias, kept(nodeModules.asSlice()), names.moved()));
  }
  return result.moved();
}

/** The package other than `excluded` that is first in `LinkOrder` for each name in a tree's `.bin`. */
function binOwners(
  lockfile: Lockfile,
  directPackages: Pinned<DynamicBitSet>,
  treeId: u32,
  excluded: u32,
): StringHashMap<u32, Vec<u32>, typeof OfBytes3> {
  const buffers = lockfile.buffers;
  const stringBuf = buffers.stringBytes.bytes();
  const owners = pinned(StringHashMap.default2<u32, typeof OfBytes3>(OfBytes3));
  const nodeModules = absNodeModulesPath(lockfile, stringBuf, treeId);
  if (nodeModules === null) return owners.moved();
  const bins = multiArrayListItemsBin(lockfile.packages);
  const packageResolutions = multiArrayListItemsResolution(lockfile.packages);
  const tree = buffers.trees.room[treeId];
  const all = tree.dependencies.get<u32>(buffers.hoistedDependencies.all());
  const packages = pinned(new Vec<[LinkOrder, u32, [u64]]>());
  for (const item of all) {
    const f = (given: u32): [LinkOrder, u32, SemverStringString] | null => {
      const packageId = buffers.resolutions.room[given];
      if (packageId >= bins.length) return null;
      const bin = bins[packageId];
      const alias = buffers.dependencies.room[given].name;
      const order = LinkOrder.new(
        directPackages.isSetAllowOutOfBound(packageId, false),
        packageResolutions[packageId].tag,
        stringSlice(alias, stringBuf),
      );
      return bin.tag !== Tag.None && packageId !== excluded ? [order, packageId, alias] : null;
    };
    const linkOrder = f(item);
    if (linkOrder === null) continue;
    packages.push(linkOrder);
  }
  sortPart(packages.room, 0, packages.length, (x, y) => x[0].cmp(y[0]));
  const linkOrders = packages.all();
  for (const [, packageId, alias] of linkOrders) {
    forEachBinName(lockfile, packageId, alias, nodeModules.asSlice(), name => {
      const entry = handleOom(owners.getOrPutVec<u32, 0>(name, atomicU32Default));
      if (!entry.foundExisting) {
        aim<u32>(entry.valuePtr, packageId);
        return;
      }
    });
  }
  return owners.moved();
}

/** Only the names in `directories.bin` are read from disk. */
function forEachBinName(
  lockfile: Lockfile,
  packageId: u32,
  alias: SemverStringString,
  nodeModules: Bytes,
  callback: (a: Bytes) => void,
): void {
  const bin = multiArrayListItemsBin(lockfile.packages)[packageId];
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const tag = bin.tag;
  if (tag === Tag.Dir && binTargetEscapesPackageDir(cowDeref_U8s(fromPortable(stringSlice(bin.dir(), stringBuf))))) return;
  let dir: Pinned<Dir> | null;
  if (tag === Tag.Dir) {
    const dir2 = caught(() => Dir.open(nodeModules), ThrownSysErrorError);
    if (!(dir2 instanceof ThrownSysErrorError)) dir = dir2;
    else return;
  } else {
    dir = null;
  }
  try {
    using names = pinned(
      new NamesIterator(
        bin,
        /* i */ 0,
        /* done */ false,
        /* dirIterator */ null,
        /* packageName */ alias,
        /* destinationNodeModules */ dir !== null ? dir.fd : FD_INVALID,
        pathBufferPoolGet(),
        stringBuf,
        /* externStringBuf */ lockfile.buffers.externStrings.all(),
      ),
    );
    for (;;) {
      const name = names.next();
      if (!(!(name instanceof ThrownInstallErrorError) && name !== null)) break;
      const name2 = normalizedBinName(name);
      if (name2.length !== 0) callback(name2);
    }
    return;
  } finally {
    if (dir !== null) dir.drop();
  }
}

/** Links `conflicts` into the `node_modules/.bin` of `cwd`, except for names in `envPath`. */
export function linkConflictingBins(
  lockfile: Lockfile,
  conflicts: Lasting<BinConflict[]>,
  cwd: Bytes,
  envPath: Bytes,
): true | ThrownInstallErrorError {
  if (conflicts.length === 0) return true;
  const nodeModulesPath = pinned(GenericPath.fromParts([cwd, letters("node_modules")]));
  const binDir = pinned(binDirPath(nodeModulesPath.asSlice()));
  const seen = pinned(StringHashMap.default2<true, typeof OfBytes3>(OfBytes3));
  for (const conflict of conflicts) {
    forEachBinName(lockfile, conflict.packageId, conflict.alias, conflict.nodeModules, name => {
      const isConflict = conflict.names.all().some(x => isSame(x, name)) && which(envPath, cwd, name) === null;
      if (!isConflict) {
        using made = pinned(binDir.pushScoped(name));
        seen.putTrue(made.path.asSlice(), true);
        return;
      }
    });
    const packageName = stringSlice(conflict.alias, lockfile.buffers.stringBytes.bytes());
    const linker = pinned(
      new Linker(
        multiArrayListItemsBin(lockfile.packages)[conflict.packageId],
        conflict.nodeModules,
        packageName,
        seen,
        nodeModulesPath.asSlice(),
        packageName,
        /* globalBinPath */ ZSTR_EMPTY,
        /* stringBuf */ lockfile.buffers.stringBytes.bytes(),
        /* externStringBuf */ lockfile.buffers.externStrings.all(),
        /* isBehindLink */ null,
        /* err */ null,
        /* skippedDueToMissingBin */ false,
      ),
    );
    linker.link(false);
    const err = linker.err;
    if (err !== null) return new ThrownInstallErrorError(err);
  }
  return true;
}

const ONCE: Lasting<(true | null)[]> = only<true | null>(null);
