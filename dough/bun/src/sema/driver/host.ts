"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, stripPrefixBytes } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  endsWithText,
  isAsciiDigit,
  isAsciiLetter,
  isSame,
  isText,
  startsWith,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, caught, orNull, orderOf, unreachable } from "../../../rust/core.ts";
import { numberIsInfinite, saturatingAddUsize } from "../../../rust/formatting.ts";
import { asUtf8, isAscii } from "../../../rust/highway.ts";
import { toDigit } from "../../../rust/integers.ts";
import { anyFrom, either, positionFrom } from "../../../rust/lists.ts";
import { type Aim, aim, aimed, oneOf } from "../../../rust/pointers.ts";
import { swapBytes } from "../../../rust/rare.ts";
import { Records } from "../../../rust/records.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, isSameList, only, partitionPoint, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, bitOf, catchUp, ch, int, letters, subarray, wrapU64 } from "dough";
import { type JsonValue, JsonValueKind, type ObjectJSON, type PropertyJSON } from "../../ast/e.ts";
import { DataKind } from "../../ast/expr.ts";
import { LOC_EMPTY, Log, Source } from "../../ast/index.ts";
import { storeRefGet2 } from "../../ast/nodes.ts";
import { withoutTrailingSlash } from "../../bun-core/index.ts";
import {
  contains,
  containsChar,
  immutableLastIndexOfChar,
  isValidUtf8,
  rsplitOnceChar,
  splitOnceChar,
} from "../../bun-core/string/immutable.ts";
import { BOM, bomDetect, bomRemoveAndConvertToUtf8AndFree } from "../../bun-core/string/immutable/unicode.ts";
import { type Fd, FileKind as UtilFileKind, MAX_PATH_BYTES, fdCwd, kindFromMode } from "../../bun-core/util.ts";
import { vecExprFlagsDefault } from "../../common/answers.ts";
import { OfBuf, OfVecBufAndVecBuf } from "../../common/manuals.ts";
import { dropDisk, dropHostReader } from "../../common/members.ts";
import { DECODED_TABLE, DECODED_TABLE_2 } from "../../common/tables.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { DynAny } from "../../model/core/any.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import {
  type Entry as MapEntry,
  EntryKind,
  HashMap,
  Keys,
  type VacantEntry,
  hashMapHashMapVecU8ArcDynAnyFxBuildHasherDefault_Default,
} from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import { ParsedJson } from "../../parsers/json.ts";
import { ancestors as pathsAncestors, extension as pathsExtension } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import type { Interner } from "../atom.ts";
import { MODULE_WITHOUT_DATA } from "./compile/disk.ts";
import { parseRuntimePackageJson, parseRuntimeTsconfig } from "./compile/runtime-json.ts";
import {
  type FittedThreads,
  type Shares,
  ThreadCaches,
  didReadSource,
  forEachFitted,
  forEachParallelWhile,
  forEachWithHelpers,
  forEachWithShare,
  runRegionsInlineDuring,
} from "./index.ts";
import { FileKind as SemaHirFileKind } from "../hir.ts";
import { DataModuleTree, moduleFromData } from "../hir-from-data.ts";
import { type Json, JsonKind, jsonClone, jsonEq, jsonIntoObject } from "../json.ts";
import type { FileInInArena } from "../node.ts";
import { summarize as parserSummarizeSummarize, summarizeTopLevel, summarizeWithoutComments } from "../parser/summarize.ts";
import { CompileParseOptions, parseForCompile } from "../parser/summarize/compile.ts";
import {
  DynHost,
  FILE_STAMP_IMMUTABLE,
  FileStamp,
  ModuleDetection,
  type ParseOptions,
  type ScriptKind,
  ancestors as semaResolveAncestors,
  basename,
  caseInsensitiveHash,
  endsTheProcess,
  entries,
  fileStamp,
  helpersNow,
  inside,
  ioPool,
  isDeclarationFileName,
  isPlainlyNormalized,
  isSamePath,
  isSeenByEveryFile,
  isSeenInPart,
  isSingleThreaded,
  join,
  logStepsOfLoad,
  origin,
  parallelWhile,
  parentDirectory,
  parseTopLevel,
  readPartSeenByEveryFile,
  readSource,
  rootLength,
  runRegionsInline,
  scriptKindFromFileName,
  sharedPaths,
  takeUnreadable,
  threads,
  toFileNameLowerCase,
  toPath,
  typescriptPath,
  withHelpers,
} from "../resolve.ts";
import { type CodeParseRequest, ParsedCode } from "../resolve/code-host.ts";
import type { Session } from "../session.ts";
import { ShardedMapOfBytes, sharedSortUnstable10, sharedSortUnstableBy } from "../util.ts";
import { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import {
  RDONLY,
  exists,
  fstatat,
  isRegularFile as sysIsRegularFile,
  iterateDir,
  lstatat,
  openDirAbsolute,
  realpath,
  stat as sysStat,
} from "../../sys/index.ts";
import { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";
import type { Semaphore } from "../../threading/semaphore.ts";
import { keptOnShelf, roomOnShelf } from "../../../rust/shelves.ts";

export class DiskAsHost extends DynHost {
  constructor(readonly it: Pinned<Disk>) {
    super();
  }

  read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.it.read(a);
  }

  readSource(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.it.readSource(a);
  }

  isSeenInPart(a: Bytes): boolean {
    return isSeenInPart<Pinned<Disk>>(this.it, a);
  }

  readPartSeenByEveryFile(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return readPartSeenByEveryFile<Pinned<Disk>>(this.it, a);
  }

  isSeenByEveryFile(a: Bytes, b: u32): boolean {
    return isSeenByEveryFile<Pinned<Disk>>(this.it, a, b);
  }

  origin(a: Bytes): usize {
    return origin<Pinned<Disk>>(this.it, a);
  }

  takeUnreadable(): Pinned<Vec<Pinned<Buf>>> {
    return pinned(this.it.takeUnreadable());
  }

  fileStamp(a: Bytes): FileStamp | null {
    return this.it.fileStamp(a);
  }

  isFile(a: Bytes): boolean {
    return this.it.isFile(a);
  }

  isDir(a: Bytes): boolean {
    return this.it.isDir(a);
  }

  realpath(a: Bytes): Pinned<Buf> {
    return this.it.realpath(a);
  }

  listDir(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.listDir(a);
  }

  entries(a: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    return this.it.entries(a);
  }

  isCaseSensitive(): boolean {
    return this.it.caseSensitive;
  }

  scriptKind(a: Bytes): ScriptKind | null {
    return this.it.scriptKind(a);
  }

  extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.it.extraFileExtensions();
  }

  scriptsOfPage(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.scriptsOfPageBytes(a);
  }

  parse(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> {
    return this.it.parse(b, c, d, e);
  }

  parseTopLevel(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> | null {
    return this.it.parseTopLevel(b, c, d, e);
  }

  parsePackageJson(b: Bytes): Json | null {
    return this.it.parsePackageJson(b);
  }

  extendedConfig(a: Bytes): DynAny | null {
    return this.it.extendedConfig(a);
  }

  cacheExtendedConfig(a: Bytes, b: () => DynAny): void {
    this.it.cacheExtendedConfig(a, b);
  }

  sharedPaths(a: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return this.it.sharedPaths(a);
  }

  parallel(a: usize, b: (a: usize) => void): void {
    this.it.parallel(a, b);
  }

  parallelWhile(a: usize, b: (a: usize) => void, c: () => void): void {
    this.it.parallelWhile(a, b, c);
  }

  runRegionsInline(a: () => void): void {
    this.it.runRegionsInline(a);
  }

  isSingleThreaded(): boolean {
    return isSingleThreaded<Pinned<Disk>>(this.it);
  }

  endsTheProcess(a: boolean): boolean {
    return this.it.endsTheProcessBoolean(a);
  }

  helpersNow(): usize | null {
    return helpersNow<Pinned<Disk>>(this.it);
  }

  withHelpers(a: usize, b: usize, c: (a: usize) => void): void {
    this.it.withHelpers(a, b, c);
  }

  loaded(): void {
    this.it.loaded();
  }

  threads(): usize {
    return this.it.threads;
  }

  logStepsOfLoad(): ((a: string) => void) | null {
    return logStepsOfLoad<Pinned<Disk>>(this.it);
  }

  ioPool(): true | null {
    return this.it.hostIoPool();
  }
}

export class UncachedDiskAsHost extends DynHost {
  constructor(readonly it: Gc<Ref<UncachedDisk>>) {
    super();
  }

  read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.it.value.read(a);
  }

  readSource(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return readSource<UncachedDisk>(this.it.value, a);
  }

  isSeenInPart(a: Bytes): boolean {
    return isSeenInPart<UncachedDisk>(this.it.value, a);
  }

  readPartSeenByEveryFile(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return readPartSeenByEveryFile<UncachedDisk>(this.it.value, a);
  }

  isSeenByEveryFile(a: Bytes, b: u32): boolean {
    return isSeenByEveryFile<UncachedDisk>(this.it.value, a, b);
  }

  origin(a: Bytes): usize {
    return origin<UncachedDisk>(this.it.value, a);
  }

  takeUnreadable(): Pinned<Vec<Pinned<Buf>>> {
    return pinned(takeUnreadable(this.it.value));
  }

  fileStamp(a: Bytes): FileStamp | null {
    return fileStamp<UncachedDisk>(this.it.value, a);
  }

  isFile(a: Bytes): boolean {
    return this.it.value.isFile(a);
  }

  isDir(a: Bytes): boolean {
    return this.it.value.isDir(a);
  }

  realpath(a: Bytes): Pinned<Buf> {
    return this.it.value.realpath(a);
  }

  listDir(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.value.listDir(a);
  }

  entries(a: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    return entries<UncachedDisk>(this.it.value, a);
  }

  isCaseSensitive(): boolean {
    return this.it.value.isCaseSensitive;
  }

  scriptKind(a: Bytes): ScriptKind | null {
    return this.it.value.scriptKind(a);
  }

  extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.it.value.extraFileExtensions();
  }

  scriptsOfPage(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.value.scriptsOfPage(a);
  }

  parse(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> {
    return this.it.value.parse(b, c, d, e);
  }

  parseTopLevel(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> | null {
    return parseTopLevel<UncachedDisk>(this.it.value, b, c, d, e);
  }

  parsePackageJson(b: Bytes): Json | null {
    return this.it.value.parsePackageJson(b);
  }

  extendedConfig(a: Bytes): DynAny | null {
    return this.it.value.extendedConfig(a);
  }

  cacheExtendedConfig(a: Bytes, b: () => DynAny): void {
    this.it.value.cacheExtendedConfig(a, b);
  }

  sharedPaths(a: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return sharedPaths<UncachedDisk>(this.it.value, a);
  }

  parallel(a: usize, b: (a: usize) => void): void {
    this.it.value.parallel(a, b);
  }

  parallelWhile(a: usize, b: (a: usize) => void, c: () => void): void {
    parallelWhile(this.it.value, a, b, c);
  }

  runRegionsInline(a: () => void): void {
    runRegionsInline(this.it.value, a);
  }

  isSingleThreaded(): boolean {
    return isSingleThreaded<UncachedDisk>(this.it.value);
  }

  endsTheProcess(a: boolean): boolean {
    return endsTheProcess<UncachedDisk>(this.it.value, a);
  }

  helpersNow(): usize | null {
    return helpersNow<UncachedDisk>(this.it.value);
  }

  withHelpers(a: usize, b: usize, c: (a: usize) => void): void {
    withHelpers(this.it.value, a, b, c);
  }

  loaded(): void {}

  threads(): usize {
    return threads<UncachedDisk>(this.it.value);
  }

  logStepsOfLoad(): ((a: string) => void) | null {
    return logStepsOfLoad<UncachedDisk>(this.it.value);
  }

  ioPool(): true | null {
    return ioPool<UncachedDisk>(this.it.value);
  }
}

/** TypeScript's `lib.*.d.ts` files embedded in the executable, by name. */
export class BundledLibs implements Value {
  constructor(
    readonly has: (a: Bytes) => boolean,
    readonly read: (a: Bytes) => Cow<Bytes, Pinned<Buf>> | null,
  ) {}
}

/**
 * `bundled.LibPath()`, in the checker's path format: the directory that holds the `BundledLibs`. It doesn't exist on
 * disk.
 */
export const BUNDLED_LIBS: Bytes = bytesOf("/bundled:///libs");

/** `bundled.IsBundled` */
export function isBundled(path: Bytes): boolean {
  "use inline";
  return path.length >= 9 && isText(cut(path, 0, 9), "/bundled:");
}

/**
 * `/C:/a` becomes `C:/a`, and `/\\server/share/a` becomes `\\server/share/a`, which Windows accepts.
 * `/bundled:///libs/a` becomes `bundled:///libs/a`, which is how typescript-go prints it. On systems where `C:/a`
 * isn't an absolute path, it's resolved against the working directory, which is where `os.DirFS("C:/")` is
 * (`Common.RootAndPath`).
 */
export function toNative(path: Bytes): Bytes {
  "use inline";
  return typescriptPath(path);
}

/**
 * `toNative`, for a system call. Returns `null` if the system can't represent the path, so nothing exists there.
 * Either it's too long, since an import can spell a path with any number of segments, or it contains a NUL, which a
 * configuration file can contain and which would make the system use only the part before it.
 */
function toSyscallPath(path: Bytes): Bytes | null {
  const native = toNative(path);
  const isRepresentable = native.length < MAX_PATH_BYTES && !containsChar(native, 0);
  return isRepresentable ? native : null;
}

/** Opening a named pipe waits for a writer, and some devices never end. */
export function isRegularFile(path: Bytes): boolean {
  const syscallPath = toSyscallPath(path);
  let stat2: Pinned<Stat> | null;
  if (syscallPath !== null) {
    try {
      const self = pinned(GenericPath.fromU8(syscallPath));
      stat2 = sysStat(self.asSlice());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      stat2 = null;
    }
  } else {
    stat2 = null;
  }
  return stat2 !== null && sysIsRegularFile(stat2.stMode);
}

/**
 * A drive's root is `/C:`. The system treats `C:` as the working directory on that drive, so it needs `/C:/`. The same
 * goes for every root except `/`.
 */
function withRoot(path: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (path.length > 1 && path.length === rootLength(path)) return { kind: CowKind.Owned, value: pinned(concat(path, letters("/"))) };
  return { kind: CowKind.Borrowed, value: path };
}

/** Converts a native path to the checker's path format. It must be absolute. */
export function fromNative(path: Bytes): Buf {
  const name = nameWithBackslash(path);
  if (name !== null) {
    const [directory, name2] = name;
    return inside(fromNative(directory).bytes(), name2);
  }
  return fromNativeWithSeparators(path);
}

/** `fromNative`, where every `\` is a separator. */
function fromNativeWithSeparators(path: Bytes): Buf {
  const plainlyNormalized = isPlainlyNormalized(path);
  let path2: Pinned<Buf>;
  if (plainlyNormalized) {
    path2 = Buf.of(path);
  } else {
    const path3 = pinned(GenericPath.fromU8(path));
    path3.stripNtPrefix();
    path2 = join(letters("/"), path3.asSlice());
  }
  // A POSIX path's root is `/`, even if its first name looks like a drive or a URL. See `rootLength`.
  if (rootLength(path2.bytes()) > 1 && !startsWithText(path2.bytes(), "//")) return concat(letters("/\u0000"), path2.bytes());
  return path2.moved();
}

/**
 * The directory and the name of the file at `path`, if the name has a `\`, which is a separator on Windows alone. The
 * checker joins the paths of directories with `\` as a separator everywhere, but it takes a file's name as it is.
 */
function nameWithBackslash(path: Bytes): [Bytes, Bytes] | null {
  const lastIndex = immutableLastIndexOfChar(path, ch("/"));
  const at = lastIndex !== null ? lastIndex + 1 : 0;
  const name = cut(path, at);
  return containsChar(name, ch("\\")) ? [cut(path, 0, at), name] : null;
}

/** True if the checker can't find the file at `path`, a native path, because a directory's name has a `\`. */
export function isBelowBackslash(path: Bytes): boolean {
  const directory = cut(path, 0, immutableLastIndexOfChar(path, ch("/")) ?? 0);
  return containsChar(directory, ch("\\"));
}

/** Logs an error and returns false if an entry point (or `cwd`, if there are none) is in or is a directory with a `\` in its name. */
export function checkEntryPointDirs(cwd: Bytes, entryPoints: Lasting<Pinned<Buf>[]>, log: Log): boolean {
  const cwdItself = pinned(new Buf());
  const paths: Lasting<Pinned<Buf>[]> = entryPoints.length === 0 ? [cwdItself] : entryPoints;
  for (const path of paths) {
    const path2 = pinned(GenericPath.resolve([cwd, path.bytes()]));
    // Where there is no such directory, the checker is right to read the `\` as a separator.
    const iterator = pinned(pathsAncestors(path2.asSlice()));
    let found: boolean = false;
    for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
      if (nameWithBackslash(dir) !== null && (isDirectory(fdCwd(), dir) ?? false)) {
        found = true;
        break;
      }
    }
    if (found) {
      log.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `The type checker cannot read a path that has a backslash in a directory's name: ${asUtf8(path2.asSlice())}`,
      );
      return false;
    }
  }
  return true;
}

/**
 * Converts a command-line path, which is relative to `cwd`. Where `/` is the file system root, a path that begins with
 * it is a native path.
 */
export function fromArgument(cwd: Bytes, path: Bytes): Buf {
  "use inline";
  if (startsWithText(path, "/")) return fromNativeWithSeparators(path);
  return join(cwd, path);
}

/**
 * `fromArgument`, for a path that names a file. `tsc` reads every `\` as a separator, so a name that has one only counts
 * if there is such a file.
 */
export function fileFromArgument(host: DynHost, cwd: Bytes, path: Bytes): Buf {
  const name = nameWithBackslash(path);
  const named = name !== null && !isBelowBackslash(path) ? name : null;
  const named2: Pinned<Buf> | null = named !== null ? inside(fromArgument(cwd, named[0]).bytes(), named[1]) : null;
  const named3: Pinned<Buf> | null = named2 !== null && host.isFile(named2.bytes()) ? named2 : null;
  return named3 !== null ? named3.moved() : fromArgument(cwd, path);
}

class Entry implements Value {
  constructor(
    /** Offset of its name in `Listing.names`. */
    readonly start: u32,
    readonly len: u32,
    /** `caseInsensitiveHash` of its name. */
    readonly hash: u32,
    readonly isDirectory: boolean,
    readonly isLink: boolean,
  ) {}

  withIsLink(value: boolean): Entry {
    "use inline";
    return new Entry(this.start, this.len, this.hash, this.isDirectory, /* isLink */ value);
  }

  nameIn(names: Bytes): Bytes {
    return cut(names, this.start, this.start + this.len);
  }
}

/** The entries of a directory. */
class Listing implements Value {
  constructor(
    /** The names, concatenated. */
    readonly names: Bytes,
    /** Sorted by `hash`, so names that differ only in case are adjacent, then by name. */
    readonly entries: Lasting<Entry[]>,
  ) {}

  static default(): Listing {
    return new Listing(NOTHING, []);
  }

  with(more: Pinned<InMemory>): Listing {
    const all = pinned(new Entries(Buf.of(this.names), vecOf(this.entries)));
    const bufs: Lasting<[Pinned<Vec<Pinned<Buf>>>, boolean][]> = [
      [more.files, false],
      [more.directories, true],
    ];
    for (const [names, isDirectory] of bufs) {
      for (const name of names.all()) all.push(name.bytes(), isDirectory, false);
    }
    return all.finish();
  }

  withName(entry: Entry): Bytes {
    return entry.nameIn(this.names);
  }

  lookUp(name: Bytes): Found {
    const hash = int(caseInsensitiveHash(name) & 0xffffffffn);
    const from = partitionPoint(this.entries, 0, this.entries.length, it => it.hash < hash);
    const all = this.entries;
    let exact: Entry | null = null;
    for (let i = from; i < all.length; i++) {
      const item = all[i];
      if (item.hash !== hash) break;
      if (isSame(this.withName(item), name)) {
        exact = item;
        break;
      }
    }
    if (exact !== null) return { kind: FoundKind.Exact, value: exact };
    const entries = this.entries;
    let differentCase: Entry | null = null;
    for (let i = from; i < entries.length; i++) {
      const entriesEntry = entries[i];
      if (entriesEntry.hash !== hash) break;
      if (isSamePath(this.withName(entriesEntry), name, false)) {
        differentCase = entriesEntry;
        break;
      }
    }
    return differentCase !== null ? { kind: FoundKind.DifferentCase, value: differentCase } : { kind: FoundKind.Nothing };
  }

  /** Returns the name as spelled in the directory, which may differ in case. */
  find(name: Bytes): Bytes | null {
    const lookUp = this.lookUp(name);
    if (lookUp.kind === FoundKind.Exact || lookUp.kind === FoundKind.DifferentCase) {
      const entry = lookUp.value;
      return this.withName(entry);
    }
    return null;
  }

  /** Returns the files and the directories, each sorted by name. */
  sorted(): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    const all = this.entries;
    const names = pinned(new Vec<Pinned<Buf>>());
    for (const item of all) {
      if (item.isDirectory !== false) continue;
      names.push(Buf.of(this.withName(item)));
    }
    sharedSortUnstable10(names.all());
    const entries = this.entries;
    const names2 = pinned(new Vec<Pinned<Buf>>());
    for (const entry of entries) {
      if ((entry.isDirectory as boolean) !== true) continue;
      names2.push(Buf.of(this.withName(entry)));
    }
    sharedSortUnstable10(names2.all());
    return [names, names2];
  }
}

/** A `Listing` under construction. */
class Entries implements Value {
  constructor(
    readonly names: Inline<Pinned<Buf>>,
    readonly entries: Inline<Pinned<Vec<Entry>>>,
  ) {}

  static default(): Entries {
    "use inline";
    return new Entries(new Buf(), new Vec<Entry>());
  }

  push(this: Pinned<Entries>, name: Bytes, isDirectory: boolean, isLink: boolean): void {
    if (!(this.names.length <= 0xffffffff && name.length <= 0xffffffff)) return;
    const start = this.names.length;
    const len = name.length;
    this.names.add(name);
    this.entries.push(new Entry(start, len, int(caseInsensitiveHash(name) & 0xffffffffn), isDirectory, isLink));
  }

  finish(this: Pinned<Entries>): Listing {
    const { names, entries } = this;
    sharedSortUnstableBy(entries.all(), (a, b) => {
      const order = orderOf(a.hash, b.hash);
      const order2 = order !== 0 ? order : orderOfBytes(a.nameIn(names.bytes()), b.nameIn(names.bytes()));
      return order2 !== 0 ? order2 : bitOf(a.isDirectory) - bitOf(b.isDirectory);
    });
    // An in-memory entry can have the same name as a link on disk.
    entries.dedupAt((i, k) => {
      const same =
        isSame(entries.room[i].nameIn(names.bytes()), entries.room[k].nameIn(names.bytes())) &&
        entries.room[i].isDirectory === entries.room[k].isDirectory;
      entries.room[k] = entries.room[k].withIsLink(either(entries.room[k].isLink, same && entries.room[i].isLink));
      return same;
    });
    return new Listing(names.bytes(), entries.all());
  }
}

/** The result of looking up a name in a `Listing`. */
const enum FoundKind {
  Exact,
  /** The entry's name differs in case. */
  DifferentCase,
  Nothing,
}
type Found =
  | { readonly kind: FoundKind.Exact; readonly value: Entry }
  | { readonly kind: FoundKind.DifferentCase; readonly value: Entry }
  | { readonly kind: FoundKind.Nothing };

const enum DirectoryKind {
  Missing,
  /** It exists but can't be listed, so its entries have to be queried one by one. */
  Unreadable,
  Listed,
}
type Directory =
  | { readonly kind: DirectoryKind.Missing }
  | { readonly kind: DirectoryKind.Unreadable }
  | { readonly kind: DirectoryKind.Listed; readonly value: Listing };

/**
 * The disk. A directory is read once. Existence, entry kind and real path are answered from the cached directory
 * listings, without a system call. Resolving a project's imports queries the same few directories repeatedly, mostly
 * for entries that don't exist.
 */
export class Disk implements Value {
  constructor(
    readonly threads: usize,
    public fitted: Pinned<FittedThreads> | null,
    /** `Some` while several programs are read through it at the same time. */
    readonly shares: Inline<Pinned<GuardedBy2<Pinned<Shares> | null>>>,
    readonly caches: ThreadCaches,
    /**
     * True if a pool thread created this `Disk`. All the other pool threads may be blocked on the work it was created
     * for, so nothing may wait for them, not even the threads that a request starts to coordinate its projects.
     */
    readonly createdOnPoolThread: boolean,
    readonly caseSensitive: boolean,
    /** Threads that request the same directory at the same time wait for the first one to read it. */
    public directories: ShardedMapOfBytes<Lasting<(Directory | null)[]>>,
    /** See `startedIn`. */
    readonly workingDirectory: Inline<Pinned<Buf>>,
    /** The real path of each directory that was queried. */
    public realDirectories: ShardedMapOfBytes<Pinned<Buf>>,
    /**
     * On macOS, opening and reading files slows down with the number of concurrent threads by more than the
     * parallelism gains: 16 threads take six times as long for the same files as 4 do. So only a few readers are
     * admitted at a time. `ioPool` already has few threads. This limits what the other threads read: `package.json`
     * and configuration files.
     */
    public readerLimit: Pinned<Semaphore> | null,
    /** `Host.ioPool` */
    public ioPool: true | null,
    /** Readers that aren't in use, least recently used first. */
    readonly idleReaders: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Reader>>>, Vec<Pinned<Reader>>>>>,
    readonly idleBuffers: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    /** See `Host.takeUnreadable`. */
    readonly unreadable: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>>>,
    /**
     * See `AlreadyRead`. Keyed by `tspath.Path`, so such a file is found however its name is spelled, like a file on
     * disk.
     */
    readonly alreadyRead: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>>,
    /** The entries that `alreadyRead` adds to a directory's listing, by the directory's `tspath.Path`. */
    readonly inMemory: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<InMemory>, typeof OfBuf, Records<InMemory>>>>,
    /** `Provided.keepsByteOrderMarks` */
    public keepsByteOrderMarks: boolean,
    /** `Provided.endsTheProcess` */
    public endsTheProcess: boolean,
    /** `Host.drop_before_the_process_ends` */
    readonly toDropBeforeTheProcessEnds: Inline<Pinned<GuardedBy<Pinned<Vec<Pinned<Session>>>, Vec<Pinned<Session>>>>>,
    /** The contents of `BUNDLED_LIBS`. */
    public bundledLibs: BundledLibs | null,
    /** `Host.scriptKind`, by `tspath.Path`. */
    readonly scriptKinds: Inline<Pinned<Vec<[Pinned<Buf>, ScriptKind]>>>,
    /** `Request.scriptKindsByExtension` */
    readonly scriptKindsByExtension: Inline<Pinned<Vec<[Pinned<Buf>, ScriptKind]>>>,
    public beforeRead: ((a: Bytes) => void) | null,
    /** `Host.extendedConfig`. The projects of a build often extend the same file. */
    readonly extendedConfigs: Inline<
      Pinned<GuardedBy<Pinned<HashMap<Pinned<Buf>, DynAny, typeof OfBuf>>, HashMap<Pinned<Buf>, DynAny, typeof OfBuf>>>
    >,
    /** `Host.sharedPaths` */
    readonly paths: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashSet<Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>, typeof OfVecBufAndVecBuf>>,
          HashSet<Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>, typeof OfVecBufAndVecBuf>
        >
      >
    >,
    public scriptsOfPage: ((a: Bytes) => Pinned<Vec<Pinned<Buf>>>) | null,
  ) {}

  moved(): Disk {
    return new Disk(
      this.threads,
      this.fitted,
      this.shares.moved(),
      this.caches,
      this.createdOnPoolThread,
      this.caseSensitive,
      this.directories,
      this.workingDirectory.moved(),
      this.realDirectories,
      this.readerLimit,
      this.ioPool,
      this.idleReaders.moved(),
      this.idleBuffers.moved(),
      this.unreadable.moved(),
      this.alreadyRead.moved(),
      this.inMemory.moved(),
      this.keepsByteOrderMarks,
      this.endsTheProcess,
      this.toDropBeforeTheProcessEnds.moved(),
      this.bundledLibs,
      this.scriptKinds.moved(),
      this.scriptKindsByExtension.moved(),
      this.beforeRead,
      this.extendedConfigs.moved(),
      this.paths.moved(),
      this.scriptsOfPage,
    );
  }

  [Symbol.dispose](this: Pinned<Disk>): void {
    "use inline";
    dropDisk(this);
  }

  parseCodeAs(
    this: Pinned<Disk>,
    scriptKind: ScriptKind | null,
    request: Pinned<CodeParseRequest>,
    text: Bytes,
    atoms: Pinned<Interner>,
  ): ParsedCode {
    const options = pinned(
      new CompileParseOptions(
        request.path,
        scriptKind,
        request.options.experimentalDecorators,
        /* everyFileIsAModule */ request.options.moduleDetection === ModuleDetection.Force,
        request.readsJsdoc,
        /* acceptsLegacyOctal */ false,
        /* ignoresPureComments */ false,
      ),
    );
    const file = parseForCompile(options, text, atoms);
    const x = file.kind === SemaHirFileKind.Json ? moduleFromData(MODULE_WITHOUT_DATA, atoms) : new DataModuleTree(file, []);
    const file2 = x.file;
    const hostValues = x.hostValues;
    return new ParsedCode(file2, hostValues, null);
  }

  parseRuntimePackageJson(this: Pinned<Disk>, text: Bytes): Json | null {
    "use inline";
    return parseRuntimePackageJson(text);
  }

  parseRuntimeTsconfig(this: Pinned<Disk>, text: Bytes): Json | null {
    "use inline";
    return parseRuntimeTsconfig(text);
  }

  /** The paths of `Provided.alreadyRead`, each a `tspath.Path`. */
  providedPaths(this: Pinned<Disk>): Keys<Pinned<Buf>, Pinned<Buf>, Pinned<Buf>> {
    "use inline";
    return new Keys<Pinned<Buf>, Pinned<Buf>, Pinned<Buf>>(this.alreadyRead.iter<Pinned<Buf>, Pinned<Buf>>());
  }

  /** `cwd`: the working directory, in the checker's path format. */
  startedIn(this: Pinned<Disk>, cwd: Bytes): Disk {
    "use inline";
    let diskLives = true;
    try {
      this.workingDirectory.become(Buf.of(cwd));
      diskLives = false;
      return this.moved();
    } finally {
      if (diskLives) dropDisk(this);
    }
  }

  didRead(this: Pinned<Disk>, bytes: usize): void {
    "use inline";
    const fitted = this.fitted;
    if (fitted !== null) {
      fitted.didRead(bytes);
      return;
    }
    didReadSource(bytes);
  }

  onThreads(this: Pinned<Disk>, count: usize, run: usize, work: (a: usize) => void, meanwhile: () => void): void {
    const { caches, threads, fitted } = this;
    if (fitted !== null) {
      forEachFitted(caches, fitted, threads, count, run, work, meanwhile);
      return;
    }
    forEachParallelWhile(caches, threads, count, run, work, meanwhile);
  }

  /** `project`: a path in the project, in the checker's path format. */
  static withAlreadyRead(threads: usize, alreadyRead: Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>, project: Bytes): Disk {
    const caseSensitive = isFileSystemCaseSensitive(project);
    // The bundler's condition, plus the same threshold for this check's own threads.
    const x = GuardedBy2.new<Pinned<Shares> | null>(null);
    const byDirectory = pinned(InMemory.byDirectory(alreadyRead, caseSensitive));
    let hashMap: Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>;
    if (caseSensitive) {
      hashMap = alreadyRead;
    } else {
      const iterator = pinned(alreadyRead.intoIter());
      const map = pinned(HashMap.default2<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>(OfBuf));
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const k = pinned(toFileNameLowerCase(next[0].bytes()));
        const v = next[1];
        map.insert_4<Pinned<Buf>>(k, v);
      }
      hashMap = map;
    }
    const toDropBeforeTheProcessEnds = GuardedBy.defaultVecSession();
    const extendedConfigs = GuardedBy.default<
      Pinned<HashMap<Pinned<Buf>, DynAny, typeof OfBuf>>,
      HashMap<Pinned<Buf>, DynAny, typeof OfBuf>
    >(hashMapHashMapVecU8ArcDynAnyFxBuildHasherDefault_Default);
    const paths = GuardedBy.default<
      Pinned<HashSet<Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>, typeof OfVecBufAndVecBuf>>,
      HashSet<Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>, typeof OfVecBufAndVecBuf>
    >(() => HashSet.default<Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>, typeof OfVecBufAndVecBuf>(OfVecBufAndVecBuf));
    const caches = ThreadCaches.default();
    const createdOnPoolThread = null !== null;
    const directories = new ShardedMapOfBytes<Lasting<(Directory | null)[]>>();
    const realDirectories = new ShardedMapOfBytes<Pinned<Buf>>();
    const ioPool: true | null = null;
    const idleReaders = GuardedBy.newVecHostReader(new Vec<Pinned<Reader>>());
    const idleBuffers = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
    const unreadable = GuardedBy.new<Pinned<Vec<Pinned<Buf>>>, Vec<Pinned<Buf>>>(new Vec<Pinned<Buf>>());
    return new Disk(
      threads,
      /* fitted */ null,
      /* shares */ x.moved(),
      caches,
      createdOnPoolThread,
      caseSensitive,
      directories,
      /* workingDirectory */ new Buf(),
      realDirectories,
      /* readerLimit */ null,
      ioPool,
      idleReaders.moved(),
      idleBuffers.moved(),
      unreadable.moved(),
      /* alreadyRead */ hashMap.moved(),
      /* inMemory */ byDirectory.moved(),
      /* keepsByteOrderMarks */ false,
      /* endsTheProcess */ false,
      toDropBeforeTheProcessEnds.moved(),
      /* bundledLibs */ null,
      new Vec<[Pinned<Buf>, ScriptKind]>(),
      new Vec<[Pinned<Buf>, ScriptKind]>(),
      /* beforeRead */ null,
      extendedConfigs.moved(),
      paths.moved(),
      /* scriptsOfPage */ null,
    );
  }

  /** For a load that waits for something that may need the I/O threads, which it would hold meanwhile. */
  withoutReaderThreads(this: Pinned<Disk>): Disk {
    "use inline";
    this.ioPool = null;
    return this.moved();
  }

  /** Returns the name of the file at `path` in `bundledLibs`, if it's there. */
  bundled(this: Pinned<Disk>, path: Bytes): [BundledLibs, Bytes] | null {
    const rest = stripPrefixBytes(path, BUNDLED_LIBS);
    if (rest === null) return null;
    const name = stripPrefix(rest, "/");
    if (name === null) return null;
    const bundledLibs = this.bundledLibs;
    return bundledLibs !== null && bundledLibs.has(name) ? [bundledLibs, name] : null;
  }

  /**
   * Returns an idle reader whose last read was from `directory`. Otherwise returns a new one, or the least recently
   * used one once enough are retained.
   */
  takeReader(this: Pinned<Disk>, directory: Bytes): Reader {
    using idle = this.idleReaders.lock();
    const all = idle.unsynchronizedValue.all();
    const i = positionFrom(0, all.length, i => isSame(all[i].directory.bytes(), directory));
    if (i !== null) return idle.unsynchronizedValue.remove(i).moved();
    if (i === null && idle.unsynchronizedValue.length >= MAX_IDLE_READERS) return idle.unsynchronizedValue.remove(0).moved();
    return Reader.default();
  }

  returnReader(this: Pinned<Disk>, reader: Pinned<Reader>): void {
    let readerLives = true;
    try {
      using idle = this.idleReaders.lock();
      if (idle.unsynchronizedValue.length >= MAX_IDLE_READERS) dropHostReader(idle.unsynchronizedValue.remove(0));
      readerLives = false;
      idle.unsynchronizedValue.push(reader);
      return;
    } finally {
      if (readerLives) dropHostReader(reader);
    }
  }

  returnBuffer(this: Pinned<Disk>, buffer: Pinned<Buf>): void {
    "use inline";
    using idle = this.idleBuffers.lock();
    if (idle.unsynchronizedValue.length < MAX_IDLE_READERS) idle.unsynchronizedValue.push(buffer);
  }

  /**
   * True if the entries of `path` are queried from the system every time. That's the case for the roots, which
   * aren't directories on Windows. Neither is a server, and `C:` means the working directory on that drive.
   */
  static isNeverListed(path: Bytes): boolean {
    "use inline";
    // A drive, or a server without a share.
    return path.length === 0;
  }

  directory(this: Pinned<Disk>, path: Bytes): Directory {
    // `SplitPath` drops a trailing separator after the root.
    const path2 =
      path.length > 0 && path[path.length - 1] === ch("/")
        ? cut(path, 0, Math.max(withoutTrailingSlash(path).length, rootLength(path)))
        : path;
    // The parent directory isn't read just for this, because a project can sit in a directory with any number of
    // other entries.

    const directorys = this.directories.get(path2);
    let cell: Lasting<(Directory | null)[]>;
    if (directorys !== null) {
      cell = directorys;
    } else {
      cell = this.directories.insert(path2, only(null));
    }
    if (cell[0] === null) {
      const turn = beginOnce(addressOfElement(cell, 0));
      try {
        if (cell[0] === null) {
          cell[0] = null;
          const known = this.knownDirectory(split(path2).parent);
          cell[0] = this.readDirectory(path2, known ?? { kind: DirectoryKind.Unreadable });
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return cell[0]!;
  }

  /**
   * Returns the directory at `path`, to look up an entry in. Returns `null` if the system has to be queried about
   * the entry. Directories above the working directory aren't read for a lookup. They're only queried for a
   * `node_modules`, a `package.json` and little else, and reading one takes time proportional to its entries. A
   * project can sit in a directory with any number of others.
   */
  directoryForLookup(this: Pinned<Disk>, path: Bytes): Directory | null {
    "use inline";
    const rest = stripPrefixBytes(this.workingDirectory.bytes(), path);
    const isAbove = rest !== null && (startsWithText(rest, "/") || (rest.length !== 0 && endsWithText(path, "/")));
    if (isAbove) return this.knownDirectory(path);
    return this.directory(path);
  }

  /** Returns the directory at `path`, if it has been read. */
  knownDirectory(this: Pinned<Disk>, path: Bytes): Directory | null {
    const directorys = this.directories.get(path);
    if (directorys === null) return null;
    const isSet = directorys[0] !== null;
    catchUp();
    return isSet ? directorys[0]! : null;
  }

  /** Reads the directory at `path`, which is in `parent`. */
  readDirectory(this: Pinned<Disk>, path: Bytes, parent: Directory): Directory {
    // An entry that its parent doesn't list doesn't exist, so no system call is needed.
    if (parent.kind === DirectoryKind.Listed) {
      const listing = parent.value;
      const found = this.findIn(listing, split(path).name);
      if (found !== undefined && !(found !== null && found[1])) return { kind: DirectoryKind.Missing };
    }
    const read = list(path);
    const more = this.inMemoryEntriesOf(path);
    if (more === null || read.kind === DirectoryKind.Unreadable) return read;
    if (read.kind === DirectoryKind.Listed && more !== null) {
      const listing = read.value;
      return { kind: DirectoryKind.Listed, value: listing.with(more) };
    }
    if (!(read.kind === DirectoryKind.Missing && more !== null)) unreachable();
    return { kind: DirectoryKind.Listed, value: Listing.default().with(more) };
  }

  /** Returns the entries that `alreadyRead` adds to the directory at `path`. */
  inMemoryEntriesOf(this: Pinned<Disk>, path: Bytes): Pinned<InMemory> | null {
    if (this.inMemory.rows.keys.length === 0) return null;
    const k = cowDeref_U8s(toPath(path, this.caseSensitive));
    return this.inMemory.getBytes(k);
  }

  /** For a path that `alreadyRead` adds, returns whether it's a directory. */
  findInMemory(this: Pinned<Disk>, path: Bytes): boolean | null {
    const parts = split(path);
    const parent = parts.parent;
    const name = parts.name;
    const names2 = this.inMemoryEntriesOf(parent);
    if (names2 === null) return null;
    if (name.length === 0) return true;
    const names = names2.files.all();
    if (names.some(x => isSamePath(x.bytes(), name, this.caseSensitive))) return false;
    const names3 = names2.directories.all();
    return names3.some(x => isSamePath(x.bytes(), name, this.caseSensitive)) || null;
  }

  /** Checks the in-memory entries first, then queries the system, which doesn't know about them. */
  queryIsDirectory(this: Pinned<Disk>, path: Bytes): boolean | null {
    const inMemory = this.findInMemory(path);
    if (inMemory !== null) return inMemory;
    const f = (): boolean | null => {
      const directory = fdCwd();
      const syscallPath = toSyscallPath(cowDeref_U8s(withRoot(path)));
      if (syscallPath === null) return null;
      return isDirectory(directory, syscallPath);
    };
    return f();
  }

  /** `null`: the system has to be queried. */
  find(this: Pinned<Disk>, path: Bytes): [Bytes, boolean] | null | undefined {
    const parts = split(path);
    const parent = parts.parent;
    const name = parts.name;
    if (name.length === 0 || Disk.isNeverListed(parent)) return undefined;
    const directoryForLookup = this.directoryForLookup(parent);
    if (directoryForLookup === null) return undefined;
    switch (directoryForLookup.kind) {
      case DirectoryKind.Missing:
        return null;
      case DirectoryKind.Unreadable:
        return undefined;
      case DirectoryKind.Listed: {
        const listing = directoryForLookup.value;
        return this.findIn(listing, name);
      }
    }
  }

  /**
   * `Listing.find`. Returns `null` if the system has to be queried, which happens in three cases. The name is
   * listed in another spelling, and that directory's file system may treat the two as equal whatever the project's
   * file system does, since a project can span several. Or the name has non-ASCII letters, which a file system folds
   * and normalizes by its own rules: for APFS, U+017F is `s`, and a composed letter equals the decomposed one,
   * case-sensitive or not. Or it may be a short name.
   */
  findIn(this: Pinned<Disk>, listing: Listing, name: Bytes): [Bytes, boolean] | null | undefined {
    const lookUp = listing.lookUp(name);
    let entry: Entry;
    switch (lookUp.kind) {
      case FoundKind.DifferentCase:
        if (this.caseSensitive) return undefined;
        entry = lookUp.value;
        break;
      case FoundKind.Exact:
        entry = lookUp.value;
        break;
      case FoundKind.Nothing:
        if (!isAscii(name) || looksLikeShortName(name)) return undefined;
        return null;
    }
    return [listing.withName(entry), entry.isDirectory];
  }

  static queryRealPath(path: Bytes): Buf {
    const rooted = withRoot(path);
    const native = toSyscallPath(cowDeref_U8s(rooted));
    if (native === null) return Buf.of(path);
    using real = pinned(pathBufferPoolGet());
    let result: Pinned<Buf>;
    try {
      const self = pinned(GenericPath.fromU8(native));
      result = fromNative(realpath(self.asSlice(), real.buf));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = Buf.of(path);
    }
    return result.moved();
  }

  /** Returns `path` with every name in it spelled the way its directory lists it. Links aren't followed. */
  withOnDiskCasing(this: Pinned<Disk>, path: Bytes): Buf {
    if (this.caseSensitive) return Buf.of(path);
    // The names that can appear in a listing, last one first, and the prefix above them.
    const names = pinned(new Vec<[Bytes, Bytes]>());
    let above = path;
    for (;;) {
      const parts = split(above);
      const parent = parts.parent;
      const name = parts.name;
      if (name.length === 0 || Disk.isNeverListed(parent)) break;
      names.push([parent, name]);
      above = parent;
    }
    const spelled = pinned(Buf.of(above));
    // Nothing inside a directory that doesn't exist is queried.
    let exists: boolean = true;
    const all = names.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const [parent, name] = all[i];
      const directory = exists ? this.directory(parent) : null;
      let found: Bytes | null;
      if (directory !== null && directory.kind === DirectoryKind.Listed) {
        found = directory.value.find(name);
      } else if (directory !== null && directory.kind === DirectoryKind.Missing) {
        exists = false;
        found = null;
      } else {
        found = null;
      }
      if (!endsWithText(spelled.bytes(), "/")) spelled.push(ch("/"));
      spelled.add(found ?? name);
    }
    return spelled.moved();
  }

  /** `path` must exist. */
  realPathOf(this: Pinned<Disk>, path: Bytes): Buf {
    const parts = split(path);
    const parent = parts.parent;
    const name = parts.name;
    if (name.length === 0 || Disk.isNeverListed(parent)) return Disk.queryRealPath(path);
    const directoryForLookup = this.directoryForLookup(parent);
    if (!(directoryForLookup !== null && directoryForLookup.kind === DirectoryKind.Listed)) return Disk.queryRealPath(path);
    const listing = directoryForLookup.value;
    const found = this.findIn(listing, name);
    if (found === undefined) return Disk.queryRealPath(path);
    if (found === null) return Buf.of(path);
    const listedName = found[0];
    const lookUp = listing.lookUp(listedName);
    if (lookUp.kind === FoundKind.Exact && lookUp.value.isLink) return Disk.queryRealPath(path);
    const known = this.realDirectories.get(parent);
    let realParent: Pinned<Buf>;
    if (known !== null) {
      realParent = known;
    } else {
      const above = split(parent).parent;
      // A root is its own real path. See `rootLength` for the second one.
      const real =
        (parent.length === 1 && parent[0] === ch("/")) || isText(parent, "/\u0000")
          ? pinned(Buf.of(parent))
          : this.knownDirectory(above) !== null
            ? pinned(this.realPathOf(parent))
            : pinned(Disk.queryRealPath(parent));
      realParent = this.realDirectories.insert(parent, real);
    }
    if (isText(realParent.bytes(), "/")) return concat(letters("/"), listedName);
    return inside(realParent.bytes(), listedName);
  }

  extendedConfig(this: Pinned<Disk>, path: Bytes): DynAny | null {
    const made = this.extendedConfigs.lock();
    try {
      return made.unsynchronizedValue.getBytes(path);
    } finally {
      made.drop();
    }
  }

  cacheExtendedConfig(this: Pinned<Disk>, path: Bytes, parsed: () => DynAny): void {
    using made = this.extendedConfigs.lock();
    made.unsynchronizedValue.insert(Buf.of(path), parsed());
  }

  sharedPaths(
    this: Pinned<Disk>,
    paths: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>,
  ): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    const interned = this.paths.lock();
    try {
      const state = fxBuildHasherBuildHasher();
      state.writeUsize(paths.length);
      for (const path of paths.all()) {
        const buffer = path[0];
        state.writeUsize(buffer.length);
        state.write(buffer.bytes());
        const list = path[1];
        state.writeUsize(list.length);
        for (const item of list.all()) {
          state.writeUsize(item.length);
          state.write(item.bytes());
        }
      }
      const x = interned.unsynchronizedValue.places.find(state.finish(), i =>
        isSameList(interned.unsynchronizedValue.all.room[i].all(), paths.all(), (x2, y) => {
          const buffer = x2[0];
          const buffer2 = y[0];
          const list = x2[1];
          const list2 = y[1];
          return isSame(buffer.bytes(), buffer2.bytes()) && isSameList(list.all(), list2.all(), (x, y) => isSame(x.bytes(), y.bytes()));
        }),
      );
      if (x !== null) {
        const equal = interned.unsynchronizedValue.all.room[x];
        return equal;
      }
      interned.unsynchronizedValue.insert(paths);
      return paths;
    } finally {
      interned.drop();
    }
  }

  read(this: Pinned<Disk>, path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    if (this.alreadyRead.rows.keys.length !== 0) {
      const k = cowDeref_U8s(toPath(path, this.caseSensitive));
      const text = this.alreadyRead.lookUpBytes(k);
      if (text !== undefined) {
        this.didRead(text.length);
        return { kind: CowKind.Owned, value: pinned(text.clone()) };
      }
    }
    if (isBundled(path)) {
      const bundled = this.bundled(path);
      if (bundled === null) return null;
      const [libs, name] = bundled;
      return libs.read(name);
    }
    const beforeRead = this.beforeRead;
    if (beforeRead !== null) beforeRead(path);
    if (toSyscallPath(path) === null) return null;
    const parts = split(path);
    const parent = parts.parent;
    const name = parts.name;
    // Config files and `package.json` are read as JSON, so they never keep the mark.
    const isScript = scriptKindFromFileName(path) !== null;
    const keepsMark = this.keepsByteOrderMarks && isScript;
    if (name.length === 0 || Disk.isNeverListed(parent)) {
      const cow = readAt(path, keepsMark);
      if (cow !== null) this.didRead(cowDeref_U8s(cow).length);
      return cow !== null ? cow : null;
    }
    const readerLimit = this.readerLimit;
    const turn: Pinned<ReadSlot> | null = readerLimit !== null ? ReadSlot.waitFor(readerLimit) : null;
    try {
      const reader = pinned(this.takeReader(parent));
      let readerLives = true;
      try {
        const made = this.idleBuffers.lock();
        let buffer: Pinned<Buf>;
        try {
          const buf = made.unsynchronizedValue.length > 0 ? made.unsynchronizedValue.pop() : null;
          buffer = buf ?? pinned(new Buf());
        } finally {
          made.drop();
        }
        // The second and later files read from a directory are opened relative to the directory. An absolute path makes
        // the kernel look up every directory on the way again, and all threads contend on the ones near the root. For a
        // single file, opening the directory costs that walk and more. On macOS it always does: opens wait for one lock.
        let read: Pinned<Buf> | null | undefined;
        if (!isSame(reader.directory.bytes(), parent)) {
          const old = reader.handle;
          if (old !== null) old.drop();
          reader.handle = null as Pinned<Dir> | null;
          reader.directory.length = 0;
          reader.directory.add(parent);
          read = undefined;
        } else {
          if (reader.handle === null) {
            const result: Fd | null = orNull(() => openDirAbsolute(toNative(parent)), ThrownSysErrorError);
            const next: Pinned<Dir> | null = result !== null ? Dir.fromFd(result) : null;
            reader.handle = next;
          }
          const handle = reader.handle;
          read = handle !== null ? readFile(handle.fd, name, buffer, isScript) : undefined;
        }
        let read2: Pinned<Buf> | null;
        if (read !== undefined) {
          read2 = read;
        } else {
          const path2 = toNative(withoutTrailingSlash(path));
          read2 = readFile(fdCwd(), path2, buffer, isScript);
        }
        readerLives = false;
        this.returnReader(reader);
        this.returnBuffer(buffer);
        if (read2 !== null) {
          const bytes: Pinned<Buf> | null = read2;
          this.didRead(bytes.length);
          return decoded(bytes, keepsMark);
        }
        return null;
      } finally {
        if (readerLives) dropHostReader(reader);
      }
    } finally {
      if (turn !== null) turn.drop();
    }
  }

  readSource(this: Pinned<Disk>, path: Bytes): Cow<Bytes, Pinned<Buf>> {
    const read = this.read(path);
    if (read !== null) return read;
    {
      using made = this.unreadable.lock();
      made.unsynchronizedValue.push(Buf.of(path));
    }
    return cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
  }

  takeUnreadable(this: Pinned<Disk>): Vec<Pinned<Buf>> {
    using made = this.unreadable.lock();
    return made.unsynchronizedValue.taken().moved();
  }

  fileStamp(this: Pinned<Disk>, path: Bytes): FileStamp | null {
    let isInMemory = this.alreadyRead.rows.keys.length !== 0;
    if (isInMemory) {
      const k = cowDeref_U8s(toPath(path, this.caseSensitive));
      isInMemory = this.alreadyRead.hasBytes(k);
    }
    if (isInMemory || isBundled(path)) return FILE_STAMP_IMMUTABLE;
    return stampOnDisk(path);
  }

  isFile(this: Pinned<Disk>, path: Bytes): boolean {
    if (isBundled(path)) return this.bundled(path) !== null;
    const found = this.find(path);
    if (found !== undefined) {
      if (found !== null && !found[1]) return true;
      return false;
    }
    return this.queryIsDirectory(path) === false;
  }

  isDir(this: Pinned<Disk>, path: Bytes): boolean {
    if (isBundled(path)) return isSame(path, BUNDLED_LIBS) && this.bundledLibs !== null;
    const found = this.find(path);
    if (found !== undefined) {
      if (found !== null && found[1]) return true;
      return false;
    }
    return this.queryIsDirectory(path) === true;
  }

  realpath(this: Pinned<Disk>, path: Bytes): Buf {
    "use inline";
    if (isBundled(path)) return Buf.of(path);
    return this.realPathOf(path);
  }

  listDir(this: Pinned<Disk>, path: Bytes): Vec<Pinned<Buf>> {
    "use inline";
    const [files, directories]: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] = this.entries(path);
    files.add(directories.all());
    return files.moved();
  }

  entries(this: Pinned<Disk>, path: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    // Nothing needs a listing of the bundled libs.
    if (isBundled(path)) return [new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>()];
    const directory = this.directory(path);
    if (directory.kind === DirectoryKind.Listed) return directory.value.sorted();
    return [new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>()];
  }

  scriptsOfPageBytes(this: Pinned<Disk>, page: Bytes): Vec<Pinned<Buf>> {
    const scriptsOfPage2: ((a: Bytes) => Pinned<Vec<Pinned<Buf>>>) | null = this.scriptsOfPage;
    const scripts = scriptsOfPage2 !== null ? scriptsOfPage2(page) : null;
    return (scripts ?? pinned(new Vec<Pinned<Buf>>())).moved();
  }

  extraFileExtensions(this: Pinned<Disk>): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.scriptKindsByExtension.all();
  }

  scriptKind(this: Pinned<Disk>, path: Bytes): ScriptKind | null {
    if (this.scriptKinds.length === 0 && this.scriptKindsByExtension.length === 0) return null;
    const key = toPath(path, this.caseSensitive);
    const found = this.scriptKinds.all().find(item => isSame(item[0].bytes(), cowDeref_U8s(key))) ?? null;
    if (found !== null) return found[1];
    // A declaration file or an installed file has the kind its name implies.
    if (isDeclarationFileName(path) || contains(path, letters("/node_modules/"))) return null;
    const extension = pathsExtension(path);
    const buf = this.scriptKindsByExtension.all().find(item => isSame(item[0].bytes(), extension)) ?? null;
    return buf !== null ? buf[1] : null;
  }

  parse(this: Pinned<Disk>, path: Bytes, text: Bytes, atoms: Pinned<Interner>, options: ParseOptions): Pinned<FileInInArena> {
    const { experimentalDecorators, readsAsBunRun } = options;
    const kind = this.scriptKind(path);
    const isModule = options.moduleDetection === ModuleDetection.Force;
    return options.keepsComments
      ? parserSummarizeSummarize(path, kind, text, atoms, experimentalDecorators, isModule, readsAsBunRun)
      : summarizeWithoutComments(path, kind, text, atoms, experimentalDecorators, isModule, readsAsBunRun);
  }

  parseTopLevel(
    this: Pinned<Disk>,
    path: Bytes,
    text: Bytes,
    atoms: Pinned<Interner>,
    options: ParseOptions,
  ): Pinned<FileInInArena> | null {
    "use inline";
    return summarizeTopLevel(
      path,
      this.scriptKind(path),
      text,
      atoms,
      options.experimentalDecorators,
      options.moduleDetection === ModuleDetection.Force,
      options.readsAsBunRun,
    );
  }

  parsePackageJson(this: Pinned<Disk>, text: Bytes): Json | null {
    return parsePackageJson(text);
  }

  loaded(this: Pinned<Disk>): void {
    // With shares, the threads continue with the next program's files, so they keep the parser's caches.
    const made = this.shares.lock();
    let holds: boolean;
    try {
      holds = made.unsynchronizedValue === null;
    } finally {
      made.drop();
    }
    if (holds) this.caches.dropParserCaches();
  }

  endsTheProcessBoolean(this: Pinned<Disk>, hasARun: boolean): boolean {
    return this.endsTheProcess && !hasARun;
  }

  hostIoPool(this: Pinned<Disk>): true | null {
    // The I/O threads serve one load at a time.
    using made = this.shares.lock();
    if (made.unsynchronizedValue !== null) return null;
    return this.ioPool;
  }

  withHelpers(this: Pinned<Disk>, helpers: usize, count: usize, work: (a: usize) => void): void {
    forEachWithHelpers(this.caches, helpers, count, chunkLenFor(count), work);
  }

  parallel(this: Pinned<Disk>, count: usize, work: (a: usize) => void): void {
    if (this.createdOnPoolThread) {
      this.withHelpers(0, count, work);
      return;
    }
    const run = chunkLenFor(count);
    const made = this.shares.lock();
    let shares: Pinned<Shares> | null;
    try {
      shares = made.unsynchronizedValue;
    } finally {
      made.drop();
    }
    if (shares !== null) {
      forEachWithShare(this.caches, shares, count, run, work);
      return;
    }
    this.onThreads(count, run, work, (): void => {});
  }

  parallelWhile(this: Pinned<Disk>, count: usize, work: (a: usize) => void, meanwhile: () => void): void {
    // In these cases the calling thread is one of the workers.
    let kept: Pinned<GuardedBy2<Pinned<Shares> | null>> | null = null;
    let holds: boolean;
    try {
      let createdOnPoolThread = this.createdOnPoolThread;
      if (!createdOnPoolThread) {
        const made = this.shares.lock();
        kept = made;
        createdOnPoolThread = made.unsynchronizedValue !== null;
      }
      holds = createdOnPoolThread;
    } finally {
      if (kept !== null) kept.drop();
    }
    if (holds) {
      this.parallel(count, work);
      meanwhile();
      return;
    }
    const run = chunkLenFor(count);
    this.onThreads(count, run, work, meanwhile);
  }

  runRegionsInline(this: Pinned<Disk>, work: () => void): void {
    runRegionsInlineDuring(work);
  }
}

/** The inputs that a check's caller provides to its host. */
export class Provided implements Value {
  constructor(
    readonly alreadyRead: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>>,
    public beforeRead: ((a: Bytes) => void) | null,
    readonly scriptsOfPage: ((a: Bytes) => Pinned<Vec<Pinned<Buf>>>) | null,
    /**
     * A script's text keeps the UTF-8 byte order mark at the start of the file, which TypeScript drops. The parser
     * treats it as whitespace. `bun lint` has a rule about it, and writes the text back.
     */
    readonly keepsByteOrderMarks: boolean,
    /**
     * The caller exits the process when `checkProvidedThen` returns, like `bun check`. Never set this in a process
     * that continues, like one that calls `Bun.build`, watches files, or runs a program or tests after the check. See
     * `Session.drop_before_the_process_ends`.
     */
    readonly endsTheProcess: boolean,
  ) {}

  static default(): Provided {
    "use inline";
    return new Provided(
      /* alreadyRead */ HashMap.default2(OfBuf),
      /* beforeRead */ null,
      /* scriptsOfPage */ null,
      /* keepsByteOrderMarks */ false,
      /* endsTheProcess */ false,
    );
  }
}

/**
 * For one directory, the names of the `AlreadyRead` files in it and of its subdirectories that lead to such files.
 * These files need not be on disk (`files` of `Bun.build`), and they're found, listed and resolved like files that
 * are.
 */
class InMemory implements Value {
  constructor(
    readonly files: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly directories: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  moved(): InMemory {
    return new InMemory(this.files.moved(), this.directories.moved());
  }

  become(this: Pinned<InMemory>, other: InMemory): void {
    this.files.become(other.files);
    this.directories.become(other.directories);
  }

  static default(): InMemory {
    "use inline";
    return new InMemory(new Vec<Pinned<Buf>>(), new Vec<Pinned<Buf>>());
  }

  static byDirectory(
    alreadyRead: Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>,
    isCaseSensitive: boolean,
  ): HashMap<Pinned<Buf>, Pinned<InMemory>, typeof OfBuf, Records<InMemory>> {
    const byDirectory = pinned(HashMap.default2_2<Pinned<Buf>, Pinned<InMemory>, typeof OfBuf>(OfBuf));
    const iterator: Pinned<Keys<Pinned<Buf>, Pinned<Buf>, Pinned<Buf>>> = new Keys<Pinned<Buf>, Pinned<Buf>, Pinned<Buf>>(
      alreadyRead.iter<Pinned<Buf>, Pinned<Buf>>(),
    );
    for (let path = iterator.next(); path !== null; path = iterator.next()) {
      const parts = split(path.bytes());
      let parent: Bytes = parts.parent;
      const name = parts.name;
      const cow = toPath(parent, isCaseSensitive);
      const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
      let isNew: boolean = !byDirectory.has(buf);
      const entry: MapEntry<
        Pinned<Buf>,
        Pinned<InMemory>,
        VacantEntry<Pinned<Buf>, Pinned<InMemory>, Records<InMemory>>,
        Records<InMemory>
      > = byDirectory.entry(buf);
      const names =
        entry.kind === EntryKind.Occupied ? entry.value.rows.values.room[entry.value.at] : entry.value.insert(InMemory.default());
      names.files.push(Buf.of(name));
      // A directory is added to its parent when it gets its first entry.
      while (isNew) {
        const directory = split(parent);
        if (directory.name.length === 0) break;
        const path = toPath(directory.parent, isCaseSensitive);
        const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
        isNew = !byDirectory.has(buf);
        const names = byDirectory.getOrInsertWith(buf, () => InMemory.default());
        names.directories.push(Buf.of(directory.name));
        parent = directory.parent;
      }
    }
    return byDirectory.moved();
  }
}

/**
 * Reusable state for reading files. Owned by the `Disk`, so every directory handle is closed when the `Disk` is
 * dropped.
 */
export class Reader implements Value {
  constructor(
    /** The directory of the most recently read file. */
    readonly directory: Inline<Pinned<Buf>>,
    /** Opened when a second file is read from `directory`. */
    public handle: Pinned<Dir> | null,
  ) {}

  moved(): Reader {
    return new Reader(this.directory.moved(), this.handle);
  }

  static default(): Reader {
    return new Reader(new Buf(), null);
  }
}

/** The maximum number of idle readers, and so of open directories, that are retained. */
const MAX_IDLE_READERS: usize = 16;

/** One of the few slots for reading a file. */
class ReadSlot implements Value {
  constructor(public value: Pinned<Semaphore>) {}

  static waitFor(readSlots: Pinned<Semaphore>): ReadSlot {
    "use inline";
    readSlots.wait();
    return new ReadSlot(readSlots);
  }

  drop(this: Pinned<ReadSlot>): void {
    "use inline";
    this.value.post();
  }

  [Symbol.dispose](this: Pinned<ReadSlot>): void {
    "use inline";
    this.drop();
  }
}

/** Returns the full contents of the file `name` in `directory`. */
function readFile(directory: Fd, name: Bytes, buffer: Pinned<Buf>, lasts: boolean): Pinned<Buf> | null {
  const file: Pinned<File> | null = orNull(() => File.openat(directory, name, RDONLY, 0), ThrownSysErrorError);
  if (file === null) return null;
  try {
    buffer.resize(FIRST_READ, 0);
    // Reads until the end of the file, because some file systems return less than is available.
    const count: usize | null = orNull(() => file.readAll(buffer.bytes()), ThrownSysErrorError);
    if (count === null) return null;
    if (count < FIRST_READ) {
      const text = cut(buffer.room, 0, count);
      return lasts ? Buf.over(keptOnShelf(text), count) : Buf.of(text);
    }
    const orNull2: usize | null = orNull(() => file.getEndPos(), ThrownSysErrorError);
    if (orNull2 === null) return null;
    const size = Math.max(orNull2, count);
    const all = pinned(new Buf());
    if (lasts && size < 1 << 30) all.room = roomOnShelf(size + 16);
    else all.reserveExactly(saturatingAddUsize(size, 16));
    all.add(cut(buffer.room, 0, count));
    if (orNull(() => file.readToEndInto(all), ThrownSysErrorError) === null) return null;
    return all;
  } finally {
    file.drop();
  }
}

/** Few files are bigger. */
const FIRST_READ: usize = 64 * 0x400;

function stampOnDisk(path: Bytes): FileStamp | null {
  let stat: Pinned<Stat> | null;
  try {
    const syscallPath = toSyscallPath(path);
    if (syscallPath === null) return null;
    const self = pinned(GenericPath.fromU8(syscallPath));
    stat = sysStat(self.asSlice());
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    stat = null;
  }
  if (stat === null) return null;
  return new FileStamp(
    /* device */ stat.stDev,
    /* inode */ stat.stIno,
    wrapU64(stat.stSize),
    /* modified */ [stat.stMtime, stat.stMtimeNsec],
    /* changed */ [stat.stCtime, stat.stCtimeNsec],
  );
}

/**
 * `decodeBytes`: returns a file's text, decoded according to its byte order mark. `BOM` doesn't support big endian, so
 * the byte pairs are swapped first. `keepsMark`: a UTF-8 mark stays in the text.
 */
function decoded(bytes: Pinned<Buf>, keepsMark: boolean): Cow<Bytes, Pinned<Buf>> {
  if (startsWith(bytes.bytes(), DECODED_TABLE)) {
    const length = bytes.length;
    const units = bytes.bytes();
    const count = Math.trunc(length / 2);
    for (let i = 0; i < count; i++) swapBytes(units.subarray(i * 2, (i + 1) * 2), 0, 1);
  }
  // `BOM.detect` needs three bytes. A file with only a UTF-16 byte order mark is empty.
  const mark = bomDetect(bytes.bytes());
  return {
    kind: CowKind.Owned,
    value:
      mark !== null && mark === BOM.Utf8 && keepsMark
        ? bytes
        : mark !== null
          ? pinned(bomRemoveAndConvertToUtf8AndFree(mark, bytes))
          : mark === null && isSame(bytes.bytes(), DECODED_TABLE_2)
            ? pinned(new Buf())
            : bytes,
  };
}

/** Converts the bytes of the file at `path` the way a `Disk` does, which is the form `AlreadyRead` expects. */
export function asRead(path: Bytes, bytes: Pinned<Buf>, keepsByteOrderMarks: boolean): Buf {
  const keepsMark = keepsByteOrderMarks && scriptKindFromFileName(path) !== null;
  const cow = decoded(bytes, keepsMark);
  const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
  return buf.moved();
}

/** `vfs.FS.ReadFile` for the file at `path`, opened by its full path. */
export function readAt(path: Bytes, keepsMark: boolean): Cow<Bytes, Pinned<Buf>> | null {
  let bytes: Pinned<Buf> | ThrownSysErrorError;
  try {
    const cwd2 = fdCwd();
    const syscallPath = toSyscallPath(path);
    if (syscallPath === null) return null;
    bytes = File.readFromFd(cwd2, syscallPath);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    bytes = e;
  }
  let buf: Pinned<Buf> | null;
  try {
    if (bytes instanceof ThrownSysErrorError) throw bytes;
    buf = bytes;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    buf = null;
  }
  return buf !== null ? decoded(buf, keepsMark) : null;
}

/** The two parts of a path. */
class Split implements Value {
  constructor(
    /** The parent directory. */
    readonly parent: Bytes,
    /** The base name. */
    readonly name: Bytes,
  ) {}
}

/** `GetDirectoryPath`, `GetBaseFileName`. A root is its own directory and has no name. */
function split(path: Bytes): Split {
  const separator = immutableLastIndexOfChar(path, ch("/"));
  if (separator !== null && separator > 0 && separator + 1 < path.length && path[separator - 1] !== ch("/"))
    return new Split(cut(path, 0, separator), cut(path, separator + 1));
  const parent = parentDirectory(path);
  // `parent` only ends with a separator when it was cut out of a root.
  if (endsWithText(parent, "/") && path.length <= rootLength(path)) return new Split(path, NOTHING);
  return new Split(parent, basename(path));
}

/**
 * Returns true if `path` is a directory and false if it's a regular file, following symlinks. Returns `null` if it
 * doesn't exist or is neither. `FileExists` and `GetAccessibleEntries` only accept regular files, because reading a
 * FIFO or a device can block forever.
 */
function isDirectory(directory: Fd, path: Bytes): boolean | null {
  const path2 = pinned(GenericPath.fromU8(path));
  const result: Pinned<Stat> | null = orNull(() => fstatat(directory, path2.asSlice()), ThrownSysErrorError);
  if (result === null) return null;
  const kind = kindFromMode(result.stMode);
  if (kind === UtilFileKind.Directory) return true;
  if (kind === UtilFileKind.File) return false;
  return null;
}

/**
 * True if `name` looks like the alternate name that NTFS and FAT give an entry whose own name isn't 8.3: `PROGRA~1`
 * for `Program Files`, `RUNNER~1` for `runneradmin`. The entry can be opened by that name, but no listing has it.
 */
function looksLikeShortName(name: Bytes): boolean {
  const parts = rsplitOnceChar(name, ch("~"));
  if (parts === null) return false;
  const [before, after] = parts;
  const [number, extension] = splitOnceChar(after, ch(".")) ?? [after, NOTHING];
  return (
    before.length !== 0 &&
    before.length + 1 + number.length <= 8 &&
    extension.length <= 3 &&
    number.length !== 0 &&
    number.every(x => isAsciiDigit(x))
  );
}

/** Reads the entries of the directory at `path` from the system. */
function list(path: Bytes): Directory {
  const rooted = withRoot(path);
  const native = toSyscallPath(cowDeref_U8s(rooted));
  if (native === null) return { kind: DirectoryKind.Missing };
  const result = caught(() => openDirAbsolute(native), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    if (result instanceof ThrownSysErrorError) {
      const errno = result.error.getErrno();
      if (errno === SystemErrno.ENOENT || errno === SystemErrno.ENOTDIR) return { kind: DirectoryKind.Missing };
    }
    return { kind: DirectoryKind.Unreadable };
  }
  const directory2 = result as i32;
  const directory = Dir.fromFd(directory2);
  let directoryLives = true;
  try {
    const listing = pinned(Entries.default());
    const entries = pinned(iterateDir(directory.fd));
    for (;;) {
      const result = caught(() => entries.next(), ThrownSysErrorError);
      if (!(!(result instanceof ThrownSysErrorError) && result !== null)) {
        if (!(result instanceof ThrownSysErrorError) && result === null) break;
        return { kind: DirectoryKind.Unreadable };
      }
      const entry = result;
      const name = entry.name;
      // The entry kind from the directory listing avoids a system call per file.
      const kind = entry.kind;
      let isLink: boolean;
      if (kind === UtilFileKind.SymLink) {
        isLink = true;
      } else if (kind === UtilFileKind.Unknown) {
        const result = caught((): Pinned<Stat> => lstatat(directory.fd, entry.name), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) isLink = kindFromMode(pinned(result.copy()).stMode) === UtilFileKind.SymLink;
        else continue;
      } else {
        isLink = false;
      }
      const entryKind = entry.kind;
      let isDir: boolean;
      switch (entryKind) {
        case UtilFileKind.Directory:
          isDir = true;
          break;
        case UtilFileKind.SymLink:
        case UtilFileKind.Unknown: {
          // A symlink has to be followed, unless the listing already tells what it points to. It may be dangling.
          const entryIsDir = entry.linkIsDirectory() ?? isDirectory(directory.fd, name);
          if (entryIsDir !== null) isDir = entryIsDir;
          else continue;
          break;
        }
        case UtilFileKind.File:
          isDir = false;
          break;
        default:
          // A FIFO, socket or device.
          continue;
      }
      listing.push(name, isDir, isLink);
    }
    return { kind: DirectoryKind.Listed, value: listing.finish() };
  } finally {
    if (directoryLives) directory.drop();
  }
}

/**
 * `isFileSystemCaseSensitive`, for the file system that holds `path`. True if an entry on it can no longer be found
 * after swapping the case of its name. TypeScript tests its own file, which is in the project.
 */
function isFileSystemCaseSensitive(path: Bytes): boolean {
  // `[eval]` only exists in memory, so no spelling of its name is found.
  const iterator = pinned(semaResolveAncestors(path));
  let path2: Bytes | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const path = toSyscallPath(next);
    if (path !== null && exists(path)) {
      path2 = next;
      break;
    }
  }
  if (path2 === null) return true;
  // A directory's entries are on its file system. Its own name isn't if it's that file system's mount point, like
  // `/app` in a container.
  const directory = list(path2);
  if (directory.kind === DirectoryKind.Listed) {
    const listing = directory.value;
    let left = listing.entries;
    let other: Pinned<Buf> | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const name = listing.withName(left2[0]);
      const swapped = pinned(Buf.of(name));
      for (let i = 0; i < swapped.length; i++) swapped.room[i] ^= bitOf(isAsciiLetter(swapped.room[i])) << 5;
      if (!isSame(swapped.bytes(), name)) {
        other = swapped;
        break;
      }
    }
    if (other !== null) return !exists(toNative(inside(path2, other.bytes()).bytes()));
  }
  // Swaps only the last name, because the directories above it can be on another file system, like `/mnt` for
  // `/mnt/c`.
  const iterator2 = pinned(semaResolveAncestors(path2));
  for (let path = iterator2.iteratorNext(); path !== null; path = iterator2.iteratorNext()) {
    const parts = split(path);
    const parent = parts.parent;
    const name = parts.name;
    const swapped = pinned(Buf.of(name));
    for (let i = 0; i < swapped.length; i++) swapped.room[i] ^= bitOf(isAsciiLetter(swapped.room[i])) << 5;
    if (!isSame(swapped.bytes(), name)) return !exists(toNative(inside(parent, swapped.bytes()).bytes()));
  }
  return true;
}

/** `jsonwire.ConsumeWhitespace`: returns the offset after the whitespace at `n` in `b`. */
function consumeWhitespace(b: Bytes, n: usize): usize {
  "use inline";
  for (;;) {
    if (!(n < b.length && (b[n] === 32 || b[n] === 9 || b[n] === 13 || b[n] === 10))) break;
    n++;
  }
  return n;
}

/** `jsonwire.ConsumeLiteral`: returns the end of `lit`, if it's at `n` in `b`. */
function consumeLiteral(b: Bytes, n: usize, lit: Bytes): usize | null {
  "use inline";
  return startsWith(cut(b, n), lit) ? n + lit.length : null;
}

/** `parseHexUint16`, for four bytes. */
function parseHexUint16(b: Bytes): u16 | null {
  "use inline";
  let v: u16 = 0;
  for (const c of b) {
    const digit = toDigit(c, 16);
    if (digit === null) return null;
    v = (((v * 16) & 0xffff) + (digit & 0xffff)) & 0xffff;
  }
  return v;
}

/** `jsonwire.ConsumeString`: returns the end of the string that starts at `n` in `b`, which is valid UTF-8. */
function consumeString(b: Bytes, n: usize): usize | null {
  const at = n;
  if (at >= b.length) return null;
  if (b[at] !== ch('"')) return null;
  n++;
  for (;;) {
    const at = n;
    if (at >= b.length) return null;
    const item = b[at];
    if (item === ch('"')) return n + 1;
    if (item === ch("\\")) {
      const at = n + 1;
      if (at >= b.length) return null;
      switch (b[at]) {
        case ch('"'):
        case ch("\\"):
        case ch("/"):
        case ch("b"):
        case ch("f"):
        case ch("n"):
        case ch("r"):
        case ch("t"):
          n += 2;
          break;
        case ch("u"): {
          const from = n + 2;
          const to = n + 6;
          if (!(from <= to && to <= b.length)) return null;
          const v1 = parseHexUint16(cut(b, from, to));
          if (v1 === null) return null;
          n += 6;
          // `utf16.IsSurrogate`
          if (v1 >= 55296 && v1 < 57344) {
            const to = n + 6;
            if (!(n <= to && to <= b.length)) return null;
            const rest = stripPrefix(cut(b, n, to), "\\u");
            if (rest === null) return null;
            const v2 = parseHexUint16(rest);
            if (v2 === null) return null;
            // `utf16.DecodeRune`
            if (v1 >= 56320 || !(v2 >= 56320 && v2 < 57344)) return null;
            n += 6;
          }
          break;
        }
        default:
          return null;
      }
    } else {
      if (item <= 31) return null;
      n++;
    }
  }
}

/** `jsonwire.ConsumeNumber`: returns the end of the number that starts at `n` in `b`. */
function consumeNumber(b: Bytes, n: usize): usize | null {
  const at = n;
  if (at < b.length && b[at] === ch("-")) n++;
  let x: usize;
  if (n < b.length && b[n] === ch("0")) {
    x = n + 1;
  } else {
    let at: usize = n;
    for (;;) {
      if (!(at < b.length && isAsciiDigit(b[at]))) break;
      at++;
    }
    if (at <= n) return null;
    x = at;
  }
  n = x;
  if (n < b.length && b[n] === ch(".")) {
    const start = n + 1;
    // At least one digit.
    let at: usize = start;
    for (;;) {
      if (!(at < b.length && isAsciiDigit(b[at]))) break;
      at++;
    }
    if (at <= start) return null;
    n = at;
  }
  if (n < b.length && (b[n] === 101 || b[n] === 69)) {
    n++;
    if (n < b.length && (b[n] === 45 || b[n] === 43)) n++;
    let n2: usize = n;
    for (;;) {
      if (!(n2 < b.length && isAsciiDigit(b[n2]))) break;
      n2++;
    }
    if (n2 <= n) return null;
    n = n2;
  }
  return n;
}

/** `consumeValue`, with `consumeObject` and `consumeArray`: returns the end of the value at `n` in `b`. */
function consumeValue(b: Bytes, n: usize): usize | null {
  // The closing delimiter of each object and array that `n` is inside.
  const open = pinned(new Buf());
  for (;;) {
    if (open.length > 0 && open.room[open.length - 1] === ch("}")) {
      const consumeString2 = consumeString(b, n);
      if (consumeString2 === null) return null;
      n = consumeWhitespace(b, consumeString2);
      if (n >= b.length) return null;
      if (b[n] !== ch(":")) return null;
      n = consumeWhitespace(b, n + 1);
    }
    if (n >= b.length) return null;
    const begin2 = b[n];
    let x: usize;
    switch (begin2) {
      case ch("n"): {
        const literal = consumeLiteral(b, n, letters("null"));
        if (literal === null) return null;
        x = literal;
        break;
      }
      case ch("f"): {
        const literal = consumeLiteral(b, n, letters("false"));
        if (literal === null) return null;
        x = literal;
        break;
      }
      case ch("t"): {
        const literal = consumeLiteral(b, n, letters("true"));
        if (literal === null) return null;
        x = literal;
        break;
      }
      case ch('"'): {
        const consumeString2 = consumeString(b, n);
        if (consumeString2 === null) return null;
        x = consumeString2;
        break;
      }
      case ch("-"):
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"): {
        const consumeNumber2 = consumeNumber(b, n);
        if (consumeNumber2 === null) return null;
        x = consumeNumber2;
        break;
      }
      case ch("{"):
      case ch("["): {
        if (open.length === MAX_NESTING_DEPTH) return null;
        const end = begin2 === ch("{") ? ch("}") : ch("]");
        n = consumeWhitespace(b, n + 1);
        if (n >= b.length) return null;
        if (b[n] !== end) {
          open.push(end);
          continue;
        }
        x = n + 1;
        break;
      }
      default:
        return null;
    }
    n = x;
    // After a value comes a comma or the end of the enclosing object or array, which is a value too.
    for (;;) {
      if (open.length === 0) return n;
      const end = open.room[open.length - 1];
      n = consumeWhitespace(b, n);
      if (n >= b.length) return null;
      const delimiter = b[n];
      n++;
      if (delimiter === ch(",")) {
        n = consumeWhitespace(b, n);
        break;
      }
      if (delimiter !== end) return null;
      if (open.length > 0) open.pop();
    }
  }
}

/** `maxNestingDepth` */
const MAX_NESTING_DEPTH: usize = 10000;

/** `jsontext.Value.IsValid` under `AllowDuplicateNames` */
function isValid(b: Bytes): boolean {
  if (!isValidUtf8(b)) return false;
  const consumeValue2 = consumeValue(b, consumeWhitespace(b, 0));
  return consumeValue2 !== null && consumeWhitespace(b, consumeValue2) === b.length;
}

/** `actualJSONType` of `data`, as an empty value of that type. */
function actualJsonType(data: JsonValue): Json {
  switch (data.kind) {
    case JsonValueKind.Null:
      return { kind: JsonKind.Null };
    case JsonValueKind.Boolean:
      return { kind: JsonKind.Bool, value: false };
    case JsonValueKind.Number:
      return { kind: JsonKind.Number, value: 0 };
    case JsonValueKind.String:
      return { kind: JsonKind.String, value: new Buf() };
    case JsonValueKind.Array:
      return { kind: JsonKind.Array, value: new Vec<Json>() };
    case JsonValueKind.Object:
      return { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() };
  }
}

/**
 * `json.Unmarshal(data, &e.Value)`, without `AllowDuplicateNames`, for an object and a map. The map keeps its existing
 * entries. Decoding stops at a member that is neither a string nor `null`, whose name it still inserts, and at a
 * repeated name. In that case this returns `value` with that name repeated at the end.
 */
function unmarshalMap(object: ObjectJSON, hasDuplicates: boolean, value: Pinned<Vec<[Pinned<Buf>, Json]>>): Json | null {
  const properties = object.properties();
  const existingLen = value.length;
  for (let i = 0; i < properties.length; i++) {
    const property = properties[i];
    const { key: name, value: x } = property;
    const text = x.kind === JsonValueKind.String ? x.value : x.kind === JsonValueKind.Null ? NOTHING : null;
    const isRepeated = hasDuplicates && anyFrom(0, i, i2 => isSame(properties[i2].key, name));
    if (!isRepeated) {
      let known: Aim<[Pinned<Buf>, Json]> | null = null;
      for (let i2 = 0; i2 < existingLen; i2++) {
        if (isSame(value.room[i2][0].bytes(), name)) {
          known = oneOf(value.room, i2);
          break;
        }
      }
      if (known !== null) {
        if (text !== null) {
          aim<[Pinned<Buf>, Json]>(known, [aimed<[Pinned<Buf>, Json]>(known)[0], { kind: JsonKind.String, value: pinned(Buf.of(text)) }]);
        }
      } else {
        value.push([Buf.of(name), { kind: JsonKind.String, value: pinned(Buf.of(text ?? NOTHING)) }]);
      }
    }
    if (isRepeated || text === null) {
      const rejected = pinned(vecOf<[Pinned<Buf>, Json]>(value.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])));
      rejected.push([Buf.of(name), actualJsonType(property.value)]);
      return { kind: JsonKind.Object, value: rejected };
    }
  }
  return null;
}

/** `packagejson.Expected[T]` */
class Expected implements Value {
  constructor(
    /** A value of `actualJSONType` that isn't a `T`. */
    readonly actual: Json | null,
    readonly null_: boolean,
    readonly valid: boolean,
    readonly value: Json | null,
  ) {}

  withValue(value: Json | null): Expected {
    "use inline";
    return new Expected(this.actual, this.null_, this.valid, value);
  }

  withValid(value: boolean): Expected {
    "use inline";
    return new Expected(this.actual, this.null_, /* valid */ value, this.value);
  }

  withActual(value: Json | null): Expected {
    "use inline";
    return new Expected(/* actual */ value, this.null_, this.valid, this.value);
  }

  static default(): Expected {
    return new Expected(/* actual */ null, /* null_ */ false, /* valid */ false, /* value */ null);
  }
}

/** `Expected.UnmarshalJSON`. `T` is `map[string]string` or `string`. */
function expectedUnmarshalJson(self: Ref<Expected>, data: JsonValue, isMap: boolean, hasDuplicates: boolean): void {
  let rejected: Json | null;
  matched: {
    switch (data.kind) {
      case JsonValueKind.Null:
        self.value = new Expected(/* actual */ { kind: JsonKind.Null }, /* null_ */ true, /* valid */ false, /* value */ null);
        return;
      case JsonValueKind.String: {
        const text = data.value;
        if (!isMap) {
          self.value = self.value.withValue({ kind: JsonKind.String, value: pinned(Buf.of(text)) });
          rejected = null;
          break matched;
        }
        break;
      }
      case JsonValueKind.Object: {
        const object = data.value;
        if (isMap) {
          const old = self.value.value;
          self.value = self.value.withValue(null);
          const value = old !== null ? jsonIntoObject(old) : null;
          const vec = value ?? pinned(new Vec<[Pinned<Buf>, Json]>());
          const rejected2 = unmarshalMap(storeRefGet2<ObjectJSON>(object), hasDuplicates, vec);
          self.value = self.value.withValue({ kind: JsonKind.Object, value: vec });
          rejected = rejected2;
          break matched;
        }
        break;
      }
    }
    rejected = actualJsonType(data);
  }
  if (rejected === null) {
    self.value = self.value.withValid(true);
    return;
  }
  self.value = self.value.withActual(rejected);
}

/**
 * `unmarshalJSONValueV2`. Returns `null` if `strconv.ParseFloat` returns `ErrRange` for a number, or if the stack,
 * which grows in Go, is exhausted.
 */
function unmarshalJsonValue(value: JsonValue, hasDuplicates: boolean): Json | null {
  if (!isSafeToRecurse(init())) return null;
  let json: Json;
  switch (value.kind) {
    case JsonValueKind.Null:
      json = { kind: JsonKind.Null };
      break;
    case JsonValueKind.Boolean:
      json = { kind: JsonKind.Bool, value: value.value };
      break;
    case JsonValueKind.Number: {
      const number = value.value;
      if (numberIsInfinite(+number)) return null;
      const number2 = value.value;
      json = { kind: JsonKind.Number, value: number2 };
      break;
    }
    case JsonValueKind.String: {
      const text = value.value;
      json = { kind: JsonKind.String, value: pinned(Buf.of(text)) };
      break;
    }
    case JsonValueKind.Array: {
      const array = value.value;
      const items = storeRefGet2(array).items();
      const elements = pinned(roomy<Json>(items.length));
      for (const item of items) {
        const jsonValue = unmarshalJsonValue(item, hasDuplicates);
        if (jsonValue === null) return null;
        elements.push(jsonValue);
      }
      json = { kind: JsonKind.Array, value: elements };
      break;
    }
    case JsonValueKind.Object: {
      const object = value.value;
      const properties = storeRefGet2(object).properties();
      const entries = pinned(roomy<[Pinned<Buf>, Json]>(properties.length));
      for (const property of properties) {
        const key = property.key;
        const value = unmarshalJsonValue(property.value, hasDuplicates);
        if (value === null) return null;
        // `OrderedMap.Set`: the last value, at the first one's position.
        let known2: Aim<[Pinned<Buf>, Json]> | null | undefined;
        if (hasDuplicates) {
          const all = entries.all();
          let found: Aim<[Pinned<Buf>, Json]> | null = null;
          for (let i = 0; i < all.length; i++) {
            if (isSame(all[i][0].bytes(), key)) {
              found = oneOf(all, i);
              break;
            }
          }
          known2 = found;
        } else {
          known2 = undefined;
        }
        const known = known2 !== undefined ? known2 : null;
        if (known !== null) aim<[Pinned<Buf>, Json]>(known, [aimed<[Pinned<Buf>, Json]>(known)[0], value]);
        else entries.push([Buf.of(key), value]);
      }
      json = { kind: JsonKind.Object, value: entries };
      break;
    }
  }
  return json;
}

/**
 * `json.Unmarshal(data, &f, json.AllowDuplicateNames(true))` for an object. Returns `Fields`, in the form of
 * `Host.parsePackageJson`. Every value of a repeated name is decoded into the same field.
 */
function unmarshalFields(object: ObjectJSON, hasDuplicates: boolean): Json | null {
  const expected = pinned(new Vec<[Bytes, Expected]>());
  const fields = pinned(new Vec<[Pinned<Buf>, Json]>());
  for (const item of object.properties()) {
    const { key: name, value: data } = item;
    let isMap: boolean;
    if (
      isText(name, "name") ||
      isText(name, "version") ||
      isText(name, "type") ||
      isText(name, "tsconfig") ||
      isText(name, "main") ||
      isText(name, "types") ||
      isText(name, "typings")
    ) {
      // Not in `Fields`: for `Resolver.resolveAsRequire`.
      isMap = false;
    } else if (isText(name, "module") || isText(name, "jsnext:main")) {
      isMap = false;
    } else if (
      isText(name, "dependencies") ||
      isText(name, "devDependencies") ||
      isText(name, "peerDependencies") ||
      isText(name, "optionalDependencies")
    ) {
      isMap = true;
    } else {
      if (isText(name, "typesVersions") || isText(name, "imports") || isText(name, "exports")) {
        const value = unmarshalJsonValue(data, hasDuplicates);
        if (value === null) return null;
        let known: Aim<[Pinned<Buf>, Json]> | null | undefined;
        if (hasDuplicates) {
          const bufs = fields.all();
          let found: Aim<[Pinned<Buf>, Json]> | null = null;
          for (let i = 0; i < bufs.length; i++) {
            if (isSame(bufs[i][0].bytes(), name)) {
              found = oneOf<[Pinned<Buf>, Json]>(bufs, i);
              break;
            }
          }
          known = found;
        } else {
          known = undefined;
        }
        const buf = known !== undefined ? known : null;
        if (buf !== null) {
          // `json.UnmarshalDecode(dec, &v.Value)`, which decodes a string, a boolean and a number,
          // decodes into the type of the value that `v.Value` already holds.
          const x = aimed<[Pinned<Buf>, Json]>(buf)[1];
          const hasSameType =
            x.kind === JsonKind.Null ||
            value.kind === JsonKind.Null ||
            value.kind === JsonKind.Array ||
            value.kind === JsonKind.Object ||
            aimed<[Pinned<Buf>, Json]>(buf)[1].kind === value.kind;
          if (!hasSameType) return null;
          aim<[Pinned<Buf>, Json]>(buf, [aimed<[Pinned<Buf>, Json]>(buf)[0], value]);
        } else {
          fields.push([Buf.of(name), value]);
        }
        // `SkipValue`
        continue;
      }
      continue;
    }
    let known: usize | null | undefined;
    if (hasDuplicates) {
      const bytess = expected.all();
      known = positionFrom(0, bytess.length, i => isSame(bytess[i][0], name));
    } else {
      known = undefined;
    }
    const x = known !== undefined ? known : null;
    let at: usize;
    if (x !== null) {
      at = x;
    } else {
      expected.push([name, Expected.default()]);
      at = expected.length - 1;
    }
    const ref = new Ref<Expected>(expected.room[at][1]);
    expectedUnmarshalJson(ref, data, isMap, hasDuplicates);
    expected.room[at] = [expected.room[at][0], ref.value];
  }
  const bytess = expected.all();
  for (const [name, field] of bytess) {
    let firstValue: Json | null;
    let value: Json | null;
    if (field.valid) {
      firstValue = field.value;
      value = null;
    } else {
      if (!(field.valid as boolean) && field.actual !== null && field.actual.kind === JsonKind.Object) {
        firstValue = field.actual;
        value = null;
      } else {
        firstValue = field.actual;
        value = field.value;
      }
    }
    const null_: Json | null =
      field.null_ && !(firstValue !== null && jsonEq(firstValue, { kind: JsonKind.Null })) ? { kind: JsonKind.Null } : null;
    const jsons: Lasting<Json[]> = firstValue !== null ? [firstValue] : [];
    const jsons2: Lasting<Json[]> = null_ !== null ? [null_] : [];
    const jsons3: Lasting<Json[]> = value !== null ? [value] : [];
    for (const json of jsons) fields.push([Buf.of(name), json]);
    for (const item of jsons2) fields.push([Buf.of(name), item]);
    for (const item of jsons3) fields.push([Buf.of(name), item]);
  }
  return { kind: JsonKind.Object, value: fields };
}

/**
 * `packagejson.Parse`. Bun's JSON parser, which builds the values, also accepts input that isn't JSON, so the text is
 * validated first.
 */
function parsePackageJson(text: Bytes): Json | null {
  if (!isValid(text)) return null;
  const source = pinned(Source.initPathString(letters("package.json"), text));
  const log = Log.init();
  const json = ParsedJson.parseJson(source, log);
  const parsed = json instanceof ThrownParsersErrorError ? null : json;
  if (parsed === null) return null;
  const data = parsed.root.data;
  if (data.kind !== DataKind.EObjectJSON) return null;
  const root = data.value;
  // The only warning is about a duplicate key.
  return unmarshalFields(storeRefGet2<ObjectJSON>(root), log.warnings > 0);
}

/** Every member of a JSON object, such as a source map. */
export function parseJsonObject(text: Bytes): Json | null {
  if (!isValid(text)) return null;
  const source = pinned(Source.initPathString(letters("object.json"), text));
  const log = Log.init();
  const json = ParsedJson.parseJson(source, log);
  const parsed = json instanceof ThrownParsersErrorError ? null : json;
  if (parsed === null) return null;
  const data = parsed.root.data;
  if (data.kind !== DataKind.EObjectJSON) return null;
  const root = data.value;
  const all = storeRefGet2(root).properties();
  const vec = pinned(new Vec<[Pinned<Buf>, Json]>());
  let found: boolean = true;
  for (const item of all) {
    const f = (property: Pinned<PropertyJSON>): [Pinned<Buf>, Json] | null => {
      const value = unmarshalJsonValue(property.value, log.warnings > 0);
      if (value === null) return null;
      return [Buf.of(property.key), value];
    };
    const buf = f(item);
    if (buf !== null) vec.push(buf);
    if (buf === null) {
      found = false;
      break;
    }
  }
  if (!found) return null;
  return { kind: JsonKind.Object, value: vec };
}

/**
 * The disk, for a few queries across many directories. Each query is a system call, and no directory is listed or
 * cached for it. A `Disk` lists the directory of whatever it's queried about, which pays off when most of the
 * directory is queried.
 */
export class UncachedDisk implements Value {
  constructor(
    /** `Host.extendedConfig` */
    readonly extended: Pinned<
      GuardedBy<Pinned<HashMap<Pinned<Buf>, DynAny, typeof OfBuf>>, HashMap<Pinned<Buf>, DynAny, typeof OfBuf>>
    > | null,
    readonly isCaseSensitive: boolean,
    /** If false, every directory looks empty, so a configuration file's `include` finds nothing. */
    readonly lists: boolean,
  ) {}

  /** `project`: a path in the project, in the checker's path format. */
  static new(project: Bytes): UncachedDisk {
    return new UncachedDisk(null, isFileSystemCaseSensitive(project), false);
  }

  static isDirectory(path: Bytes): boolean | null {
    const directory = fdCwd();
    const syscallPath = toSyscallPath(cowDeref_U8s(withRoot(path)));
    if (syscallPath === null) return null;
    return isDirectory(directory, syscallPath);
  }

  read(path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return readAt(path, false);
  }

  extendedConfig(path: Bytes): DynAny | null {
    const extended: Pinned<
      GuardedBy<Pinned<HashMap<Pinned<Buf>, DynAny, typeof OfBuf>>, HashMap<Pinned<Buf>, DynAny, typeof OfBuf>>
    > | null = this.extended;
    if (extended === null) return null;
    const made = extended.lock();
    try {
      return made.unsynchronizedValue.getBytes(path);
    } finally {
      made.drop();
    }
  }

  cacheExtendedConfig(path: Bytes, parsed: () => DynAny): void {
    const extended = this.extended;
    if (extended !== null) {
      using made = extended.lock();
      made.unsynchronizedValue.insert(Buf.of(path), parsed());
    }
  }

  isFile(path: Bytes): boolean {
    return UncachedDisk.isDirectory(path) === false;
  }

  isDir(path: Bytes): boolean {
    return UncachedDisk.isDirectory(path) === true;
  }

  realpath(path: Bytes): Buf {
    return Disk.queryRealPath(path);
  }

  listDir(path: Bytes): Vec<Pinned<Buf>> {
    const directory = this.lists ? list(path) : null;
    if (directory !== null && directory.kind === DirectoryKind.Listed) {
      const listing = directory.value;
      const [files, directories]: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] = listing.sorted();
      files.add(directories.all());
      return files.moved();
    }
    return new Vec<Pinned<Buf>>();
  }

  scriptKind(given: Bytes): ScriptKind | null {
    return null;
  }

  extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return [];
  }

  scriptsOfPage(given: Bytes): Vec<Pinned<Buf>> {
    return new Vec<Pinned<Buf>>();
  }

  parse(path: Bytes, text: Bytes, atoms: Pinned<Interner>, options: ParseOptions): Pinned<FileInInArena> {
    "use inline";
    return parserSummarizeSummarize(
      path,
      null,
      text,
      atoms,
      options.experimentalDecorators,
      options.moduleDetection === ModuleDetection.Force,
      options.readsAsBunRun,
    );
  }

  parsePackageJson(text: Bytes): Json | null {
    return parsePackageJson(text);
  }

  parallel(count: usize, work: (a: usize) => void): void {
    "use inline";
    for (let item = 0; item < count; item++) work(item);
  }
}

/**
 * Number of consecutive indices a thread of a parallel region takes at a time. Adjacent paths are in the same
 * directory.
 */
function chunkLenFor(count: usize): usize {
  "use inline";
  if (count > 0x400) return 16;
  return 1;
}
