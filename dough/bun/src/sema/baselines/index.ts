"use on demand";
"use among threads";
import {
  Buf,
  charIn,
  charInBytes,
  concat,
  encodeUtf16,
  indexOfChar,
  orderOfBytes,
  splitInclusive,
  stripPrefix,
  stripPrefixBytes,
  stripSuffix,
  textOf,
  trimAscii,
  trimAsciiStart,
  twoBytes,
  utf8Of,
} from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isAsciiLetter,
  isSame,
  isText,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, failureOf, orNull, orderOf, unreachable } from "../../../rust/core.ts";
import {
  Formatter,
  eqIgnoreAsciiCase,
  firstIf,
  formatted,
  orderOfTexts,
  shownFloat64,
  stripPrefixOfText,
  stripSuffixOfText,
} from "../../../rust/formatting.ts";
import { maxI64, minI64, parseUsize, usizeOf } from "../../../rust/integers.ts";
import { at2, positionFrom } from "../../../rust/lists.ts";
import { type Aim, type One, aim, aimed, boxed, oneOf } from "../../../rust/pointers.ts";
import { swapped16 } from "../../../rust/rare.ts";
import { Records } from "../../../rust/records.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { debugText, inCase, isWhitespaceChar, trimmedText, withoutTrailing, withoutTrailingThat } from "../../../rust/texts.ts";
import { Vec, filled, isSameList, mappedList, only, partitionPoint, pinned, reversePart, sortPart, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { Relaxed, bitOf, ch, i64, int, latin1, letters, load16, subarray, wrapI64, wrapU64 } from "dough";
import {
  contains as stringImmutableContains,
  containsChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  lastIndexOf,
  split,
} from "../../bun-core/string/immutable.ts";
import { type Fd, fdCwd, fdStderr, fdStdout, zBoxAsZstr, zBoxFromBytes2 } from "../../bun-core/util.ts";
import { boxU8sCmp, strCmpOrd, usizeAndUsizeCmpOrd2, vecExprFlagsDefault, vecU8CmpOrd } from "../../common/answers.ts";
import { OfBuf } from "../../common/manuals.ts";
import { dropDisk } from "../../common/members.ts";
import { ThrownBoxDynAny, ThrownDecodeUtf16Error, ThrownUsizeAndUsize, ThrownVecConfigError } from "../../common/records.ts";
import { systemErrnoFmt } from "../../errno/linux-errno.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import {
  BTreeMap,
  Entry,
  type Iter as MapIter,
  Keys,
  Range,
  Values,
  firstNot,
  mapAfter,
  placeOf,
  put,
} from "../../model/alloc/collections/btree/map.ts";
import { BTreeSet, IntoIter, type Iter as SetIter } from "../../model/alloc/collections/btree/set.ts";
import { replacen_U8sStrStr } from "../../model/bstr/ext-slice.ts";
import type { DynAny } from "../../model/core/any.ts";
import { DecodeUtf16 } from "../../model/core/char/decode.ts";
import { type Bound, BoundKind } from "../../model/core/ops/range.ts";
import { RSplit, Split } from "../../model/core/slice/iter.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { borrow } from "../../model/sys/file.ts";
import type { Interner } from "../atom.ts";
import { symbolsAtLocations } from "../standalone/symbol-writer.ts";
import { ERROR_TYPE_TEXT, typesAtLocations } from "../standalone/type-writer.ts";
import { DiagnosticClass } from "../check/aot/diagnostic-class.ts";
import { DiagnosticSubjectKind } from "../check/aot/diagnostic-subject.ts";
import { emitDeclarationFile } from "../check/errors-declaration-emit.ts";
import type { MessageChain } from "../check/explain.ts";
import type { Checker } from "../check/flow.ts";
import { checkerHir } from "../check/index.ts";
import { computeEcmaLineStarts } from "../check/spans.ts";
import { type Project, loadOverriding, withoutConfig } from "../config.ts";
import { choices, fromText } from "../config-options.ts";
import { Layout, Style, writeDiagnostics } from "../driver/format.ts";
import { Disk, DiskAsHost, fromNative } from "../driver/host.ts";
import { Diagnostic, LibsKind, PlanOptions, Report, Request, TaskSize, checkProject, checkThen } from "../driver/index.ts";
import { type Json, JsonKind, getValueOfJson, jsonAsStr, jsonClone } from "../json.ts";
import { Category, categoryName, text as semaMessagesText } from "../messages.ts";
import type { FileInInArena } from "../node.ts";
import type { FileId } from "../program.ts";
import {
  DynHost,
  type FileStamp,
  type ParseOptions,
  type ScriptKind,
  displayedPath,
  endsTheProcess,
  entries,
  extendedConfig,
  fileStamp,
  getRelativePathFromDirectory,
  helpersNow,
  ioPool,
  isDeclarationFileName,
  isSeenByEveryFile,
  isSeenInPart,
  isSingleThreaded,
  join,
  logStepsOfLoad,
  origin,
  outputDeclarationFileName,
  parallelWhile,
  parentDirectory,
  parseTopLevel,
  readPartSeenByEveryFile,
  readSource,
  runRegionsInline,
  sharedPaths,
  takeUnreadable,
  threads,
  toPath,
  withHelpers,
} from "../resolve.ts";
import { Session } from "../session.ts";
import { sharedSortBy, sharedSortUnstableBy, sharedSortUnstableByKey, sharedSortUnstable_String, sharedSort_String } from "../util.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { mkdirRecursive } from "../../sys/index.ts";
import { GuardedBy, GuardedBy2, GuardedBy3 } from "../../threading/guarded.ts";

const FMT_TABLE_2: Inline<Lasting<usize[]>, 6> = [0, 7, 15, 21, 27, 33];

/**
 * The ways to split a program's files into tasks that `compareTaskGroupings` tries: a name, `PlanOptions.taskSize`,
 * `Request.order` and `PlanOptions.discardsFirstVisits`. The first is what `bun check --threads=1` does. In a
 * program with fewer than a hundred files, that's a task per file.
 */
const TASK_GROUPINGS: Lasting<[string, TaskSize, u32, boolean][]> = [
  ["by cost", TaskSize.ByCost, 1, false],
  ["one task", TaskSize.Unlimited, 1, false],
  ["last file first", TaskSize.ByCost, 0xffffffff, false],
  ["each file twice", TaskSize.ByCost, 1, true],
  ["one task, each file twice", TaskSize.Unlimited, 1, true],
  ["last file first, each file twice", TaskSize.ByCost, 0xffffffff, true],
];

const TASK_GROUPINGS_AT_HAND: Inline<Lasting<[string, TaskSize, u32, boolean][]>, 6> = TASK_GROUPINGS.slice();

class VirtualAsHost extends DynHost {
  constructor(readonly it: Pinned<Virtual>) {
    super();
  }

  read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.it.read(a);
  }

  readSource(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return readSource<Pinned<Virtual>>(this.it, a);
  }

  isSeenInPart(a: Bytes): boolean {
    return isSeenInPart<Pinned<Virtual>>(this.it, a);
  }

  readPartSeenByEveryFile(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return readPartSeenByEveryFile<Pinned<Virtual>>(this.it, a);
  }

  isSeenByEveryFile(a: Bytes, b: u32): boolean {
    return isSeenByEveryFile<Pinned<Virtual>>(this.it, a, b);
  }

  origin(a: Bytes): usize {
    return origin<Pinned<Virtual>>(this.it, a);
  }

  takeUnreadable(): Pinned<Vec<Pinned<Buf>>> {
    return pinned(takeUnreadable(this.it));
  }

  fileStamp(a: Bytes): FileStamp | null {
    return fileStamp<Pinned<Virtual>>(this.it, a);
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
    return entries<Pinned<Virtual>>(this.it, a);
  }

  isCaseSensitive(): boolean {
    return this.it.isCaseSensitive;
  }

  scriptKind(a: Bytes): ScriptKind | null {
    return this.it.scriptKind(a);
  }

  extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.it.extraFileExtensions();
  }

  scriptsOfPage(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.scriptsOfPage(a);
  }

  parse(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> {
    return this.it.parse(b, c, d, e);
  }

  parseTopLevel(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> | null {
    return parseTopLevel<Pinned<Virtual>>(this.it, b, c, d, e);
  }

  parsePackageJson(b: Bytes): Json | null {
    return this.it.parsePackageJson(b);
  }

  extendedConfig(a: Bytes): DynAny | null {
    return extendedConfig<Pinned<Virtual>>(this.it, a);
  }

  cacheExtendedConfig(a: Bytes, b: () => DynAny): void {}

  sharedPaths(a: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return sharedPaths<Pinned<Virtual>>(this.it, a);
  }

  parallel(a: usize, b: (a: usize) => void): void {
    this.it.parallel(a, b);
  }

  parallelWhile(a: usize, b: (a: usize) => void, c: () => void): void {
    parallelWhile(this.it, a, b, c);
  }

  runRegionsInline(a: () => void): void {
    runRegionsInline(this.it, a);
  }

  isSingleThreaded(): boolean {
    return isSingleThreaded<Pinned<Virtual>>(this.it);
  }

  endsTheProcess(a: boolean): boolean {
    return endsTheProcess<Pinned<Virtual>>(this.it, a);
  }

  helpersNow(): usize | null {
    return helpersNow<Pinned<Virtual>>(this.it);
  }

  withHelpers(a: usize, b: usize, c: (a: usize) => void): void {
    withHelpers(this.it, a, b, c);
  }

  loaded(): void {
    this.it.loaded();
  }

  threads(): usize {
    return threads<Pinned<Virtual>>(this.it);
  }

  logStepsOfLoad(): ((a: string) => void) | null {
    return logStepsOfLoad<Pinned<Virtual>>(this.it);
  }

  ioPool(): true | null {
    return ioPool<Pinned<Virtual>>(this.it);
  }
}

function writeLine(to: Fd, line: string): void {
  let result: true | ThrownSysErrorError;
  try {
    borrow(to).writeAll(bytesNear(`${line}\n`));
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = e;
  }
}

function readFile(path: string): Pinned<Buf> | null {
  "use inline";
  return orNull(() => File.readFromFd(fdCwd(), bytesNear(path)), ThrownSysErrorError);
}

/** Creates the parent directory if it's missing. */
function writeFile(path: string, contents: Bytes): void {
  const end = rfind(path, "/");
  if (end !== null && end > 0) mkdirRecursive(bytesNear(path.slice(0, end)));
  const path2 = zBoxFromBytes2(path);
  File.writeFileFd(fdCwd(), zBoxAsZstr(path2), contents);
}

/**
 * For a file that's only written for a person to read. A failure is reported and the run
 * continues.
 */
function writeDebugFile(path: string, contents: Bytes): void {
  const result = failureOf(() => writeFile(path, contents), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    const error = result.error;
    writeLine(fdStderr(), `cannot write ${path}: ${formatted(f => systemErrnoFmt(error.getErrno(), f))}`);
  }
}

function find(text: string, what: string): usize | null {
  "use inline";
  return indexOf(bytesNear(text), bytesNear(what));
}

function rfind(text: string, what: string): usize | null {
  "use inline";
  return lastIndexOf(bytesNear(text), bytesNear(what));
}

function contains(text: string, what: string): boolean {
  "use inline";
  return stringImmutableContains(bytesNear(text), bytesNear(what));
}

function replace(text: string, what: string, with_: string): string {
  let rest: string | null = text;
  const next = (): string | null => {
    const text = rest;
    if (text === null) return null;
    const found = find(text, what);
    rest = found !== null ? text.slice(found + what.length) : null;
    return text.slice(0, found ?? text.length);
  };
  const all = pinned(new Vec<string>());
  for (let item = next(); item !== null; item = next()) all.push(item);
  return all.all().join(with_);
}

/** Returns everything after the last `/`. */
function baseName(path: string): string {
  "use inline";
  const pathRfind = rfind(path, "/");
  return pathRfind !== null ? path.slice(pathRfind + 1) : path;
}

function replaceInBytes(text: Bytes, what: Bytes, with_: Bytes): Buf {
  const iterator = split(text, what);
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(next);
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of all.all()) {
    if (!isFirst) buf.add(with_);
    isFirst = false;
    buf.add(item);
  }
  return buf.moved();
}

/** `srcFolder` */
const SRC: string = "/.src";

/** `testLibFolder` */
const LIB: string = "/.lib";

/** `skippedTests` */
const SKIPPED: Lasting<string[]> = [
  "APILibCheck.ts",
  "APISample_Watch.ts",
  "APISample_WatchWithDefaults.ts",
  "APISample_WatchWithOwnWatchHost.ts",
  "APISample_compile.ts",
  "APISample_jsdoc.ts",
  "APISample_linter.ts",
  "APISample_parseConfig.ts",
  "APISample_transform.ts",
  "APISample_watcher.ts",
  "preserveUnusedImports.ts",
  "noCrashWithVerbatimModuleSyntaxAndImportsNotUsedAsValues.ts",
  "verbatimModuleSyntaxCompat.ts",
  "verbatimModuleSyntaxCompat2.ts",
  "verbatimModuleSyntaxCompat3.ts",
  "verbatimModuleSyntaxCompat4.ts",
  "preserveValueImports.ts",
  "preserveValueImports_importsNotUsedAsValues.ts",
  "preserveValueImports_errors.ts",
  "preserveValueImports_mixedImports.ts",
  "preserveValueImports_module.ts",
  "importsNotUsedAsValues_error.ts",
  "alwaysStrictNoImplicitUseStrict.ts",
  "nonPrimitiveIndexingWithForInSupressError.ts",
  "parameterInitializerBeforeDestructuringEmit.ts",
  "mappedTypeUnionConstraintInferences.ts",
  "lateBoundConstraintTypeChecksCorrectly.ts",
  "keyofDoesntContainSymbols.ts",
  "isolatedModulesOut.ts",
  "noStrictGenericChecks.ts",
  "noImplicitUseStrict_umd.ts",
  "noImplicitUseStrict_system.ts",
  "noImplicitUseStrict_es6.ts",
  "noImplicitUseStrict_commonjs.ts",
  "noImplicitUseStrict_amd.ts",
  "noImplicitAnyIndexingSuppressed.ts",
  "excessPropertyErrorsSuppressed.ts",
  "moduleNoneDynamicImport.ts",
  "moduleNoneErrors.ts",
  "moduleNoneOutFile.ts",
  "noErrorUsingImportExportModuleAugmentationInDeclarationFile1.ts",
  "noErrorUsingImportExportModuleAugmentationInDeclarationFile2.ts",
  "noErrorUsingImportExportModuleAugmentationInDeclarationFile3.ts",
  "requireOfJsonFileWithModuleEmitNone.ts",
  "requireOfJsonFileWithModuleNodeResolutionEmitNone.ts",
];

/** `skippedEmitTests` */
const SKIPPED_EMIT: Lasting<string[]> = [
  "filesEmittingIntoSameOutput.ts",
  "jsFileCompilationWithJsEmitPathSameAsInput.ts",
  "grammarErrors.ts",
  "jsFileCompilationEmitBlockedCorrectly.ts",
  "jsDeclarationsReexportAliasesEsModuleInterop.ts",
  "jsFileCompilationWithoutJsExtensions.ts",
  "typeOnlyMerge2.ts",
  "typeOnlyMerge3.ts",
];

/**
 * `harnessCommandLineOptions`, in lower case, and the other directives that aren't compiler
 * options.
 */
const HARNESS_OPTIONS: Lasting<string[]> = [
  "usecasesensitivefilenames",
  "baselinefile",
  "includebuiltfile",
  "filename",
  "libfiles",
  "noimplicitreferences",
  "currentdirectory",
  "symlink",
  "link",
  "notypesandsymbols",
  "fullemitpaths",
  "reportdiagnostics",
  "capturesuggestions",
  "typescriptversion",
];

/**
 * The tests, their baselines and the libraries in one file, written by `sync.ts`. Each file is
 * stored as `=== <path> <length in bytes>\n`, the bytes, `\n`.
 */
class Bundle implements Value {
  constructor(readonly files: Pinned<BTreeMap<Bytes, Bytes>>) {}

  /** `null` if `bytes` is malformed. */
  static parse(bytes: Bytes): Bundle | null {
    const files = pinned(new BTreeMap<Bytes, Bytes>(new Vec<Pinned<Vec<Bytes>>>(), new Vec<Pinned<Vec<Bytes>>>(), 0));
    let rest = bytes;
    while (rest.length !== 0) {
      const header2 = stripPrefix(rest, "=== ");
      if (header2 === null) return null;
      const end = indexOfCharUsize(header2, 10);
      if (end === null) return null;
      const header = cut(header2, 0, end);
      const after = cut(header2, end + 1);
      const space = immutableLastIndexOfChar(header, ch(" "));
      if (space === null) return null;
      const bytes = cut(header, space + 1);
      if (!isUtf8(bytes)) return null;
      const length = parseUsize(latin1(bytes), 10);
      if (length === null) return null;
      if (length > after.length) return null;
      files.insert(cut(header, 0, space), cut(after, 0, length), boxU8sCmp);
      if (length > after.length) return null;
      const prefix = stripPrefix(cut(after, length), "\n");
      if (prefix === null) return null;
      rest = prefix;
    }
    return new Bundle(files);
  }

  read(path: Bytes): Bytes | null {
    const place = placeOf<Bytes>(this.files.keys.all(), path, boxU8sCmp);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    return result !== null ? this.files.values.room[result[0]].room[result[1]] : null;
  }
}

/**
 * Owns a `Bundle` and the bytes it points into. `Host.read` returns file contents as `'static`,
 * so both are borrowed as `'static` and freed here.
 */
class OwnedBundle implements Value {
  constructor(readonly bundle: Gc<Ref<Bundle>> | null) {}

  /** `null` if the file cannot be read or is malformed. */
  static read(path: string): OwnedBundle | null {
    const file = readFile(path);
    if (file === null) return null;
    const bytes: Bytes | null = file.bytes();
    const bundle: Bundle | null = Bundle.parse(bytes);
    if (bundle === null) return null;
    const box = boxed(bundle);
    return new OwnedBundle(box);
  }
}

/**
 * An in-memory file system, except for the default library and `tests/lib`, which are read from
 * the bundle, or else from disk.
 */
class Virtual implements Value {
  constructor(
    /**
     * Keyed by path. On a case-insensitive file system, keyed by the lowercased path, with the
     * original path alongside.
     */
    readonly files: Inline<Pinned<BTreeMap<Pinned<Buf>, [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]>>>,
    /** All non-empty directories, keyed the same way. */
    readonly directories: Inline<Pinned<BTreeMap<Pinned<Buf>, Pinned<Buf>>>>,
    /** Symlinks and their targets. */
    readonly links: Inline<Pinned<BTreeMap<Pinned<Buf>, Pinned<Buf>>>>,
    readonly isCaseSensitive: boolean,
    /** Path prefixes that are mapped to the bundle or the disk, and their locations there. */
    readonly mounted: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    readonly bundle: Bundle | null,
    readonly disk: Inline<Pinned<Disk>>,
  ) {}

  dropSelf(this: Pinned<Virtual>): void {
    dropDisk(this.disk);
  }

  static new(isCaseSensitive: boolean, mounted: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>, bundle: Bundle | null): Virtual {
    const files = pinned(
      new BTreeMap<Pinned<Buf>, [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]>(
        new Vec<Pinned<Vec<Pinned<Buf>>>>(),
        new Vec<Pinned<Vec<[Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]>>>(),
        0,
      ),
    );
    const directories = pinned(
      new BTreeMap<Pinned<Buf>, Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0),
    );
    const links = pinned(
      new BTreeMap<Pinned<Buf>, Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0),
    );
    const disk = pinned(Disk.withAlreadyRead(1, HashMap.default2(OfBuf), letters("/")));
    return new Virtual(files.moved(), directories.moved(), links.moved(), isCaseSensitive, mounted.moved(), bundle, disk.moved());
  }

  key(this: Pinned<Virtual>, path: Bytes): Buf {
    const cow = toPath(path, this.isCaseSensitive);
    const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
    return buf.moved();
  }

  addDirectoriesAbove(this: Pinned<Virtual>, path: Bytes): void {
    let dir = parentDirectory(path);
    for (;;) {
      if (this.directories.insertBuf(this.key(dir), Buf.of(dir)) !== null || isText(dir, "/") || dir.length === 0) return;
      dir = parentDirectory(dir);
    }
  }

  addFile(this: Pinned<Virtual>, path: Bytes, content: Pinned<Buf>): void {
    "use inline";
    this.files.insert(this.key(path), [Buf.of(path), { kind: CowKind.Owned, value: content }], vecU8CmpOrd);
    this.addDirectoriesAbove(path);
  }

  addLink(this: Pinned<Virtual>, path: Bytes, target: Bytes): void {
    "use inline";
    this.links.insertBuf(this.key(path), Buf.of(target));
    this.addDirectoriesAbove(path);
  }

  /** Returns `path`'s location on disk or in the bundle, if it's under a mounted prefix. */
  onDisk(this: Pinned<Virtual>, path: Bytes): Pinned<Buf> | null {
    const all = this.mounted.all();
    let found: Pinned<Buf> | null = null;
    for (const item of all) {
      const f = ([prefix, real]: [Pinned<Buf>, Pinned<Buf>]): Pinned<Buf> | null => {
        const rest = stripPrefixBytes(path, prefix.bytes());
        if (rest === null) return null;
        return rest.length === 0 || startsWithText(rest, "/") ? concat(real.bytes(), rest) : null;
      };
      const buf = f(item);
      if (buf !== null) {
        found = buf;
        break;
      }
    }
    return found;
  }

  /** Returns `path` with its symlinks resolved. */
  followed(this: Pinned<Virtual>, path: Bytes): Buf {
    let path2: Pinned<Buf> = Buf.of(path);
    outer: for (let i = 0; i < 40; i++) {
      if (this.links.keys.length === 0) break;
      let end: usize = 0;
      while (end < path2.length) {
        const x = indexOfCharUsize(cut(path2.room, end + 1, path2.length), ch("/"));
        end = x !== null ? end + 1 + x : path2.length;
        const key = pinned(this.key(cut(path2.room, 0, end)));
        const place = placeOf<Pinned<Buf>>(this.links.keys.all(), key, vecU8CmpOrd);
        const result = place instanceof ThrownUsizeAndUsize ? null : place;
        if (result !== null) {
          const target = this.links.values.room[result[0]].room[result[1]];
          path2 = concat(target.bytes(), cut(path2.room, end, path2.length));
          continue outer;
        }
      }
      break;
    }
    return path2.moved();
  }

  scriptKind(this: Pinned<Virtual>, path: Bytes): ScriptKind | null {
    return null;
  }

  extraFileExtensions(this: Pinned<Virtual>): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return [];
  }

  scriptsOfPage(this: Pinned<Virtual>, page: Bytes): Vec<Pinned<Buf>> {
    return new Vec<Pinned<Buf>>();
  }

  read(this: Pinned<Virtual>, path: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    const real = this.onDisk(path);
    if (real !== null) {
      const bundle = this.bundle;
      if (bundle !== null) {
        const bundleRead = bundle.read(real.bytes());
        return bundleRead !== null ? { kind: CowKind.Borrowed, value: bundleRead } : null;
      }
      return this.disk.read(real.bytes());
    }
    const key = pinned(this.key(this.followed(path).bytes()));
    const place = placeOf<Pinned<Buf>>(this.files.keys.all(), key, vecU8CmpOrd);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    if (result === null) return null;
    const content = this.files.values.room[result[0]].room[result[1]][1];
    return { kind: CowKind.Owned, value: decode(cowDeref_U8s(content)) };
  }

  isFile(this: Pinned<Virtual>, path: Bytes): boolean {
    const real = this.onDisk(path);
    const bundle = this.bundle;
    if (real !== null && bundle !== null) return bundle.read(real.bytes()) !== null;
    if (real !== null && bundle === null) return this.disk.isFile(real.bytes());
    const key = pinned(this.key(this.followed(path).bytes()));
    return !(placeOf<Pinned<Buf>>(this.files.keys.all(), key, vecU8CmpOrd) instanceof ThrownUsizeAndUsize);
  }

  isDir(this: Pinned<Virtual>, path: Bytes): boolean {
    const real = this.onDisk(path);
    const bundle = this.bundle;
    if (real !== null && bundle !== null) {
      const range: Bound<Bytes> = { kind: BoundKind.Included, value: real.bytes() } as Bound<Bytes>;
      const range2: Bound<Bytes> = { kind: BoundKind.Unbounded } as Bound<Bytes>;
      let from: [usize, usize];
      switch (range.kind) {
        case BoundKind.Included: {
          const it = range.value;
          from = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) < 0);
          break;
        }
        case BoundKind.Excluded: {
          const it = range.value;
          from = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) <= 0);
          break;
        }
        case BoundKind.Unbounded:
          from = [0, 0];
          break;
      }
      let to: [usize, usize];
      switch (range2.kind) {
        case BoundKind.Included: {
          const it = range2.value;
          to = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) <= 0);
          break;
        }
        case BoundKind.Excluded: {
          const it = range2.value;
          to = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) < 0);
          break;
        }
        case BoundKind.Unbounded:
          to = [bundle.files.keys.length, 0];
          break;
      }
      const iterator: Pinned<Range<Bytes, Bytes>> = new Range<Bytes, Bytes>(bundle.files.keys.all(), bundle.files.values.all(), from, to);
      const range3: Bound<Bytes> = { kind: BoundKind.Included, value: real.bytes() } as Bound<Bytes>;
      const range4: Bound<Bytes> = { kind: BoundKind.Unbounded } as Bound<Bytes>;
      let from2: [usize, usize];
      switch (range3.kind) {
        case BoundKind.Included: {
          const it = range3.value;
          from2 = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) < 0);
          break;
        }
        case BoundKind.Excluded: {
          const it = range3.value;
          from2 = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) <= 0);
          break;
        }
        case BoundKind.Unbounded:
          from2 = [0, 0];
          break;
      }
      let to2: [usize, usize];
      switch (range4.kind) {
        case BoundKind.Included: {
          const it = range4.value;
          to2 = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) <= 0);
          break;
        }
        case BoundKind.Excluded: {
          const it = range4.value;
          to2 = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) < 0);
          break;
        }
        case BoundKind.Unbounded:
          to2 = [bundle.files.keys.length, 0];
          break;
      }
      const iterator2: Pinned<Range<Bytes, Bytes>> = new Range<Bytes, Bytes>(
        bundle.files.keys.all(),
        bundle.files.values.all(),
        from2,
        to2,
      );
      let found: Bytes | null = null;
      for (;;) {
        const x = iterator2.from[0];
        const x2 = iterator2.to[0];
        const x3 = iterator2.from[1];
        const x4 = iterator2.to[1];
        if (!((orderOf(x, x2) || orderOf(x3, x4)) < 0)) break;
        const [part, at] = iterator2.from;
        iterator2.from = mapAfter(iterator2.keys, iterator2.from);
        const bytes: [Bytes, Bytes] | null = [iterator2.keys[part].room[at], iterator2.values[part].room[at]];
        if (bytes === null) break;
        const rest = stripPrefixBytes(bytes[0], real.bytes());
        if (rest === null) break;
        const prefix = stripPrefix(rest, "/");
        if (prefix === null) continue;
        found = prefix;
        break;
      }
      return found !== null;
    }
    if (real !== null && bundle === null) return this.disk.isDir(real.bytes());
    const key = pinned(this.key(this.followed(path).bytes()));
    return !(placeOf<Pinned<Buf>>(this.directories.keys.all(), key, vecU8CmpOrd) instanceof ThrownUsizeAndUsize);
  }

  realpath(this: Pinned<Virtual>, path: Bytes): Buf {
    const followed = pinned(this.followed(path));
    const key = pinned(this.key(followed.bytes()));
    const place = placeOf<Pinned<Buf>>(this.files.keys.all(), key, vecU8CmpOrd);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    const buf = result !== null ? this.files.values.room[result[0]].room[result[1]] : null;
    const placeOf2 = placeOf<Pinned<Buf>>(this.directories.keys.all(), key, vecU8CmpOrd);
    const result2 = placeOf2 instanceof ThrownUsizeAndUsize ? null : placeOf2;
    if (buf !== null) {
      const originalPath = buf[0];
      return originalPath.clone();
    }
    if (result2 !== null) {
      const originalPath = this.directories.values.room[result2[0]].room[result2[1]];
      return originalPath.clone();
    }
    return followed.moved();
  }

  listDir(this: Pinned<Virtual>, path: Bytes): Vec<Pinned<Buf>> {
    const real = this.onDisk(path);
    if (real !== null) {
      const bundle = this.bundle;
      if (bundle === null) return this.disk.listDir(real.bytes());
      const range: Bound<Bytes> = { kind: BoundKind.Included, value: real.bytes() } as Bound<Bytes>;
      const range2: Bound<Bytes> = { kind: BoundKind.Unbounded } as Bound<Bytes>;
      let from: [usize, usize];
      switch (range.kind) {
        case BoundKind.Included: {
          const it = range.value;
          from = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) < 0);
          break;
        }
        case BoundKind.Excluded: {
          const it = range.value;
          from = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) <= 0);
          break;
        }
        case BoundKind.Unbounded:
          from = [0, 0];
          break;
      }
      let to: [usize, usize];
      switch (range2.kind) {
        case BoundKind.Included: {
          const it = range2.value;
          to = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) <= 0);
          break;
        }
        case BoundKind.Excluded: {
          const it = range2.value;
          to = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) < 0);
          break;
        }
        case BoundKind.Unbounded:
          to = [bundle.files.keys.length, 0];
          break;
      }
      const iterator: Pinned<Range<Bytes, Bytes>> = new Range<Bytes, Bytes>(bundle.files.keys.all(), bundle.files.values.all(), from, to);
      const all = pinned(new Vec<Bytes>());
      for (;;) {
        const x = iterator.from[0];
        const iteratorX = iterator.to[0];
        const x2 = iterator.from[1];
        const x3 = iterator.to[1];
        if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
        const [part, at] = iterator.from;
        iterator.from = mapAfter(iterator.keys, iterator.from);
        const bytes: [Bytes, Bytes] | null = [iterator.keys[part].room[at], iterator.values[part].room[at]];
        if (bytes === null) break;
        const rest = stripPrefixBytes(bytes[0], real.bytes());
        if (rest === null) break;
        const rest2 = stripPrefix(rest, "/");
        if (rest2 === null) continue;
        const parts = split(rest2, letters("/")).next();
        if (parts === null) continue;
        all.push(parts);
      }
      sortPart(all.room, 0, all.length, (x, y) => orderOfBytes(x, y));
      all.dedup((x, y) => isSame(x, y));
      const set = pinned(new BTreeSet<Bytes>(new Vec<Pinned<Vec<Bytes>>>(), all.length));
      for (const it of all.all()) {
        const end = set.all.length;
        put<Bytes>(set.all, [end, 0], it);
      }
      const bytess = set.all.all();
      const vec = pinned(new Vec<Bytes>());
      for (const part of bytess) {
        for (const item of part.all()) vec.push(item);
      }
      reversePart(vec.room, 0, vec.length);
      const intoIter: IntoIter<Bytes> = new IntoIter<Bytes>(vec);
      const vec2 = pinned(new Vec<Pinned<Buf>>());
      while (intoIter.reversed.length > 0) {
        const next = intoIter.reversed.pop();
        vec2.push(Buf.of(next));
      }
      return vec2.moved();
    }
    const dir = pinned(this.followed(path));
    let prefix: Pinned<Buf>;
    if (isText(dir.bytes(), "/")) {
      prefix = Buf.ofText("/");
    } else {
      const buffer = pinned(this.key(dir.bytes()));
      prefix = concat(buffer.bytes(), letters("/"));
    }
    const names = pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0));
    const iterator: Pinned<MapIter<Pinned<Buf>, [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]>> = this.files.iter();
    const iterator2: Pinned<MapIter<Pinned<Buf>, Pinned<Buf>>> = this.directories.iter();
    for (;;) {
      const x = iterator.range.from[0];
      const iteratorX = iterator.range.to[0];
      const x2 = iterator.range.from[1];
      const x3 = iterator.range.to[1];
      if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
      const [part, at] = iterator.range.from;
      iterator.range.from = mapAfter(iterator.range.keys, iterator.range.from);
      const buf: [Pinned<Buf>, [Pinned<Buf>, Cow<Bytes, Pinned<Buf>>]] | null = [
        iterator.range.keys[part].room[at],
        iterator.range.values[part].room[at],
      ];
      if (buf === null) break;
      const originalPath = buf[1][0];
      const key = buf[0];
      const rest = stripPrefixBytes(key.bytes(), prefix.bytes());
      if (rest !== null && rest.length !== 0 && !containsChar(rest, ch("/")))
        names.insert(Buf.of(cut(originalPath.room, originalPath.length - rest.length, originalPath.length)), vecU8CmpOrd);
    }
    for (;;) {
      const x = iterator2.range.from[0];
      const x2 = iterator2.range.to[0];
      const x3 = iterator2.range.from[1];
      const x4 = iterator2.range.to[1];
      if (!((orderOf(x, x2) || orderOf(x3, x4)) < 0)) break;
      const [part, at] = iterator2.range.from;
      iterator2.range.from = mapAfter(iterator2.range.keys, iterator2.range.from);
      const buf: [Pinned<Buf>, Pinned<Buf>] | null = [iterator2.range.keys[part].room[at], iterator2.range.values[part].room[at]];
      if (buf === null) break;
      const [key, originalPath] = buf;
      const rest = stripPrefixBytes(key.bytes(), prefix.bytes());
      if (rest !== null && rest.length !== 0 && !containsChar(rest, ch("/")))
        names.insert(Buf.of(cut(originalPath.room, originalPath.length - rest.length, originalPath.length)), vecU8CmpOrd);
    }
    const keys: Pinned<Keys<Pinned<Buf>, Pinned<Buf>>> = new Keys<Pinned<Buf>, Pinned<Buf>>(this.links.iter());
    for (;;) {
      const x = keys.inner.range.from[0];
      const keysX = keys.inner.range.to[0];
      const x2 = keys.inner.range.from[1];
      const x3 = keys.inner.range.to[1];
      if (!((orderOf(x, keysX) || orderOf(x2, x3)) < 0)) break;
      const [part, at] = keys.inner.range.from;
      keys.inner.range.from = mapAfter(keys.inner.range.keys, keys.inner.range.from);
      const buf: [Pinned<Buf>, Pinned<Buf>] | null = [keys.inner.range.keys[part].room[at], keys.inner.range.values[part].room[at]];
      if (buf === null) break;
      const key = buf[0];
      const rest = stripPrefixBytes(key.bytes(), prefix.bytes());
      if (rest !== null && rest.length !== 0 && !containsChar(rest, ch("/"))) names.insert(Buf.of(rest), vecU8CmpOrd);
    }
    const all = names.all.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const part of all) {
      for (const item of part.all()) vec.push(item);
    }
    reversePart(vec.room, 0, vec.length);
    const intoIter: IntoIter<Pinned<Buf>> = new IntoIter<Pinned<Buf>>(vec);
    const vec2 = pinned(new Vec<Pinned<Buf>>());
    while (intoIter.reversed.length > 0) {
      const next = intoIter.reversed.pop();
      vec2.push(next);
    }
    return vec2.moved();
  }

  parse(this: Pinned<Virtual>, path: Bytes, text: Bytes, atoms: Pinned<Interner>, options: ParseOptions): Pinned<FileInInArena> {
    return this.disk.parse(path, text, atoms, options);
  }

  parsePackageJson(this: Pinned<Virtual>, text: Bytes): Json | null {
    return this.disk.parsePackageJson(text);
  }

  parallel(this: Pinned<Virtual>, count: usize, work: (a: usize) => void): void {
    this.disk.parallel(count, work);
  }

  loaded(this: Pinned<Virtual>): void {
    this.disk.loaded();
  }
}

/** `decodeBytes`: decodes a file's text according to its byte order mark. */
function decode(bytes: Bytes): Buf {
  if (bytes.length >= 2 && bytes[0] === 255 && bytes[1] === 254) {
    const rest = cut(bytes, 2);
    const count = Math.trunc(rest.length / 2);
    const all = pinned(new Vec<u16>());
    all.reserve(count);
    for (let i = 0; i < count; i++) all.push(load16(rest.subarray(i * 2, (i + 1) * 2), 0));
    const iterator: Pinned<DecodeUtf16> = new DecodeUtf16(all.all(), null);
    const vec = pinned(new Vec<u32>());
    for (let next: u32 | ThrownDecodeUtf16Error | null = iterator.next(); next !== null; next = iterator.next()) {
      let result: u32;
      try {
        if (next instanceof ThrownDecodeUtf16Error) throw next;
        result = next;
      } catch (e) {
        if (!(e instanceof ThrownDecodeUtf16Error)) throw e;
        result = 65533;
      }
      vec.push(result);
    }
    return Buf.ofText(textOf(vec.all()));
  }
  if (bytes.length >= 2 && bytes[0] === 254 && bytes[1] === 255) {
    const rest = cut(bytes, 2);
    const count = Math.trunc(rest.length / 2);
    const all = pinned(new Vec<u16>());
    all.reserve(count);
    for (let i = 0; i < count; i++) {
      const pair = rest.subarray(i * 2, (i + 1) * 2);
      all.push(swapped16(load16(twoBytes(pair[0], pair[1]), 0)));
    }
    const iterator: Pinned<DecodeUtf16> = new DecodeUtf16(all.all(), null);
    const vec = pinned(new Vec<u32>());
    for (let next: u32 | ThrownDecodeUtf16Error | null = iterator.next(); next !== null; next = iterator.next()) {
      let result: u32;
      try {
        if (next instanceof ThrownDecodeUtf16Error) throw next;
        result = next;
      } catch (e) {
        if (!(e instanceof ThrownDecodeUtf16Error)) throw e;
        result = 65533;
      }
      vec.push(result);
    }
    return Buf.ofText(textOf(vec.all()));
  }
  if (bytes.length >= 3 && bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191) {
    const rest = cut(bytes, 3);
    return Buf.of(rest);
  }
  return Buf.of(bytes);
}

/** `GetNormalizedAbsolutePath`, in the checker's path representation, where `c:/a` is `/c:/a`. */
function absolute(path: string, cwd: string): string {
  let buf: Pinned<Buf>;
  done: {
    if (path.length >= 2 && path.charCodeAt(1) === ch(":")) {
      const drive = path.charCodeAt(0);
      if (isAsciiLetter(drive)) {
        buf = join(letters("/"), bytesNear(path));
        break done;
      }
    }
    buf = join(bytesNear(cwd), bytesNear(path));
  }
  return semaMessagesText(buf.bytes());
}

function trim(bytes: Bytes): Bytes {
  return trimAscii(bytes);
}

/** Applies `optionRegex` to one line. Returns the name and the value. */
function optionIn(line: Bytes): [string, Bytes] | null {
  const rest = stripPrefix(line, "//");
  if (rest === null) return null;
  const rest2 = stripPrefix(trimAsciiStart(rest), "@");
  if (rest2 === null) return null;
  const x = positionFrom(0, rest2.length, i => {
    const b = rest2[i];
    return !(isAsciiAlphanumeric(b) || b === ch("_"));
  });
  if (x === null) return null;
  if (x === 0) return null;
  const value = stripPrefix(trimAsciiStart(cut(rest2, x)), ":");
  if (value === null) return null;
  // `[^\r\n]*`
  const slice = trimAsciiStart(value);
  const valueEnd = indexOfAny(slice, letters("\r\n")) ?? slice.length;
  return [inCase(semaMessagesText(cut(rest2, 0, x)), false), cut(slice, 0, valueEnd)];
}

/** `lineDelimiter.Split` */
function linesOf(text: Bytes): Vec<Bytes> {
  const iterator = split(text, letters("\n"));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(next);
  return all.moved();
}

class Unit implements Value {
  constructor(
    readonly name: string,
    readonly content: Pinned<Buf>,
  ) {}
}

class Parsed implements Value {
  constructor(
    readonly units: Pinned<Vec<Unit>>,
    /** Symlinks and their targets. */
    readonly links: Pinned<Vec<[string, string]>>,
  ) {}
}

/** `ParseTestFilesAndSymlinks` */
function unitsOf(code: Bytes, fileName: string): Parsed {
  const units = pinned(new Vec<Unit>());
  const links = pinned(new Vec<[string, string]>());
  let content: Pinned<Buf> = new Buf();
  let name: string = "";
  const all = pinned(linesOf(code));
  const last = all.length - 1;
  const bytess = all.all();
  for (let i = 0; i < bytess.length; i++) {
    const line = bytess[i];
    // The delimiter is `\r?\n`, so a `\r` at the very end of the text stays.
    const line2 = i < last ? (stripSuffix(line, "\r") ?? line) : line;
    const option = optionIn(line2);
    if (option !== null) {
      const [option2, self_] = option;
      // `linkRegex`
      if (option2 === "link") {
        const arrow = indexOf(self_, letters("->"));
        if (arrow !== null) {
          const target = trim(cut(self_, arrow + 2));
          const link = trim(cut(self_, 0, arrow));
          links.push([semaMessagesText(target), semaMessagesText(link)]);
          continue;
        }
      }
      const value = semaMessagesText(trim(self_));
      if (option2 !== "filename") {
        if (option2 === "symlink" && name !== "") {
          let rest: string | null = value;
          const next = (): string | null => {
            const text2 = rest;
            if (text2 === null) return null;
            const found = find(text2, ",");
            rest = found !== null ? text2.slice(found + ",".length) : null;
            return text2.slice(0, found ?? text2.length);
          };
          for (let link = next(); link !== null; link = next()) {
            const link2 = trimmedText(link);
            if (link2 === "") continue;
            links.push([link2, name]);
          }
        }
        continue;
      }
      if (name !== "") {
        const old = name;
        name = "";
        const old2 = content;
        content = new Buf();
        units.push(new Unit(old, old2));
      }
      content.length = 0;
      name = value;
    } else {
      if (content.length !== 0) content.push(10);
      content.add(line2);
    }
  }
  if (units.length === 0 && name === "") name = baseName(fileName);
  units.push(new Unit(name, content));
  return new Parsed(units, links);
}

/** `extractCompilerSettings` */
function settingsOf(code: Bytes): BTreeMap<string, string> {
  const settings = pinned(new BTreeMap<string, string>(new Vec<Pinned<Vec<string>>>(), new Vec<Pinned<Vec<string>>>(), 0));
  const iterator = split(code, letters("\n"));
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const line2 = stripSuffix(line, "\r") ?? line;
    const option = optionIn(line2);
    if (option !== null) {
      const name = option[0];
      const value = semaMessagesText(trim(option[1]));
      settings.insert(name, stripSuffixOfText(value, utf8Of(ch(";"))) ?? value, strCmpOrd);
    }
  }
  return settings.moved();
}

/** `splitOptionValues` for the case where a single value remains. Returns that value. */
function singleOptionValue(option: string, value: string): string {
  const all = choices(bytesNear(option));
  if (all === null) return value;
  const includes = pinned(new Vec<string>());
  const excludes = pinned(new Vec<string>());
  let star: boolean = false;
  let rest: string | null = value;
  const next = (): string | null => {
    const text2 = rest;
    if (text2 === null) return null;
    const found = find(text2, ",");
    rest = found !== null ? text2.slice(found + ",".length) : null;
    return text2.slice(0, found ?? text2.length);
  };
  for (let item = next(); item !== null; item = next()) {
    const item2 = trimmedText(item);
    if (item2 === "") continue;
    if (item2 === "*") {
      star = true;
    } else {
      const excluded = stripPrefixOfText(item2, firstIf(item2, [ch("-"), ch("!")]));
      if (excluded !== null) excludes.push(inCase(excluded, false));
      else includes.push(item2);
    }
  }
  if (star) {
    for (const item of all) includes.push(semaMessagesText(item));
  }
  const found =
    includes.all().find(item => {
      const inCase2 = inCase(item, false);
      return !excludes.all().includes(inCase2);
    }) ?? null;
  return found ?? value;
}

/** `removeTestPathPrefixes` */
function withoutPrefixes(text: string, libDir: string): string {
  "use inline";
  return semaMessagesText(withoutPrefixesInBytes(bytesNear(text), libDir).bytes());
}

function withoutPrefixesInBytes(text: Bytes, libDir: string): Buf {
  const out = pinned(new Buf(text.length));
  const lib = `${libDir}/`;
  let rest = text;
  outer: for (;;) {
    if (rest.length < 1) break;
    const first = rest[0];
    const afterFirst = cut(rest, 1);
    if (first === ch("/")) {
      const all: Lasting<string[]> = ["/.ts/", "/.lib/", "/.src/", lib];
      for (const prefix of all) {
        const after = stripPrefix(rest, prefix);
        if (after !== null) {
          rest = after;
          continue outer;
        }
      }
    }
    out.push(first);
    rest = afterFirst;
  }
  return out.moved();
}

/** `FileName()` of the file at `path`. `path` is in the checker's format. */
function fileName(path: Bytes): string {
  "use inline";
  return semaMessagesText(cowDeref_U8s(displayedPath(path)));
}

/** `isDefaultLibraryFile` */
function isDefaultLibrary(path: string): boolean {
  const name = baseName(path);
  return name.startsWith("lib.") && name.endsWith(".d.ts");
}

/** `utf8.RuneCountInString` */
function runes(bytes: Bytes): usize {
  "use inline";
  let count = 0;
  for (let next: usize = 0; next < bytes.length;) {
    next = next + charInBytes(bytes, next)[1];
    count++;
  }
  return count;
}

const RESET: string = "\u001b[0m";

const GREY: string = "\u001b[90m";

const YELLOW: string = "\u001b[93m";

const CYAN: string = "\u001b[96m";

/** `gutterStyleSequence` */
const GUTTER: string = "\u001b[7m";

/** `getCategoryFormat` */
function categoryColor(category: Category): string {
  "use inline";
  switch (category) {
    case Category.Error:
      return "\u001b[91m";
    case Category.Warning:
      return YELLOW;
    case Category.Suggestion:
      return GREY;
    default:
      return "\u001b[94m";
  }
}

/** `WriteLocation` */
function writeLocation(out: string, d: Pinned<Diagnostic>): string {
  out += `${CYAN}${fileName(d.path.bytes())}${RESET}:${YELLOW}${d.line}${RESET}:${YELLOW}${d.column}${RESET}`;
  return out;
}

/** `writeCodeSnippet` */
function writeCodeSnippet(out: Ref<string>, d: Pinned<Diagnostic>, color: string, indent: string): void {
  const firstLine = d.line - 1;
  const firstChar = d.column - 1;
  const lastLine = d.endLine - 1;
  const lastChar = d.endColumn - 1;
  let lastChar2: usize = lastChar;
  // An empty span underlines the character right after it.
  if (d.end <= d.start) lastChar2++;
  const isLong = lastLine - firstLine >= 4;
  let width: usize = String(lastLine + 1).length;
  if (isLong) width = Math.max(width, "...".length);
  let i: usize = firstLine;
  while (i <= lastLine) {
    out.value += utf8Of(10);
    // A span of five or more lines only shows its first two and last two.
    if (isLong && firstLine + 1 < i && i < lastLine - 1) {
      const how = Formatter.with(671088672, width, null);
      out.value += `${indent}${GUTTER}${how.padded("...")}${RESET} \n`;
      i = lastLine - 1;
    }
    const at = Math.max(i + 1 - d.sourceLine, 0);
    const line = at < d.source.length ? semaMessagesText(d.source.room[at]) : "";
    const line2 = replace(withoutTrailingThat(line, isWhitespaceChar), "\t", " ");
    const how = Formatter.with(671088672, width, null);
    out.value += `${indent}${GUTTER}${how.number(String(i + 1))}${RESET} ${line2}\n`;
    const how2 = Formatter.with(671088672, width, null);
    out.value += `${indent}${GUTTER}${how2.padded("")}${RESET} ${color}`;
    let blanks: usize;
    let tildes: usize;
    if (i === firstLine) {
      const end: usize = i === lastLine ? lastChar2 : encodeUtf16(line2).length;
      blanks = firstChar;
      tildes = Math.max(end - firstChar, 0);
    } else if (i === lastLine) {
      blanks = 0;
      tildes = lastChar2;
    } else {
      const all = encodeUtf16(line2);
      blanks = 0;
      tildes = all.length;
    }
    out.value += " ".repeat(blanks);
    out.value += "~".repeat(tildes);
    out.value += RESET;
    i++;
  }
}

/** `FormatDiagnosticsWithColorAndContext`, with `\n` instead of `\r\n`. */
function withColorAndContext(diagnostics: Lasting<Diagnostic[]>): string {
  let out: string = "";
  for (let i = 0; i < diagnostics.length; i++) {
    const d = diagnostics[i];
    if (i > 0) out += utf8Of(10);
    if (d.path.length !== 0) {
      const ref = new Ref<string>(out);
      ref.value = writeLocation(ref.value, d);
      out = ref.value;
      out += " - ";
    }
    out += `${categoryColor(d.category)}${categoryName(d.category)}${RESET}${GREY} TS${d.code | 0}: ${RESET}${semaMessagesText(d.text.bytes())}`;
    // `File_appears_to_be_binary`
    if (d.path.length !== 0 && d.code !== 1490) {
      out += utf8Of(10);
      const ref = new Ref<string>(out);
      writeCodeSnippet(ref, d, categoryColor(d.category), "");
      out = ref.value;
      out += utf8Of(10);
    }
    for (const item of d.related.all()) {
      if (item.path.length !== 0) {
        out += "\n  ";
        const ref = new Ref<string>(out);
        ref.value = writeLocation(ref.value, item);
        out = ref.value;
        out += " - ";
        out += semaMessagesText(item.text.bytes());
        const ref2 = new Ref<string>(out);
        writeCodeSnippet(ref2, item, CYAN, "    ");
        out = ref2.value;
      }
      out += utf8Of(10);
    }
  }
  return out;
}

/** `WriteErrorSummaryText`, with `\n` instead of `\r\n`. */
function errorSummary(diagnostics: Lasting<Diagnostic[]>): string {
  const errors = pinned(new Vec<Pinned<Diagnostic>>());
  for (const diagnostic of diagnostics) {
    if (diagnostic.category !== Category.Error) continue;
    errors.push(diagnostic);
  }
  if (errors.length === 0) return "";
  // The error count and `prettyPathForFileError` of each file, sorted by name.
  const byFile: Gc<Ref<Pinned<BTreeMap<Bytes, [usize, string]>>>> = new Ref<Pinned<BTreeMap<Bytes, [usize, string]>>>(
    new BTreeMap<Bytes, [usize, string]>(new Vec<Pinned<Vec<Bytes>>>(), new Vec<Pinned<Vec<[usize, string]>>>(), 0),
  );
  for (const d of errors.all()) {
    if (d.path.length !== 0) {
      const place = placeOf<Bytes>(byFile.value.keys.all(), d.path.bytes(), boxU8sCmp);
      const self2 = new Entry<Bytes, [usize, string]>(byFile.value, place, d.path.bytes());
      const place2 = self2.place;
      let part: usize;
      let at: usize;
      if (!(place2 instanceof ThrownUsizeAndUsize)) {
        part = place2[0];
        at = place2[1];
      } else {
        const place = place2.error;
        const add = self2.map.add(place, self2.key, [0, `${fileName(d.path.bytes())}${GREY}:${d.line}${RESET}`]);
        part = add[0];
        at = add[1];
      }
      self2.map.values.room[part].room[at] = [self2.map.values.room[part].room[at][0] + 1, self2.map.values.room[part].room[at][1]];
    }
  }
  const room = pinned(new Values<Bytes, [usize, string]>(byFile.value.iter()));
  const x = room.inner.range.from[0];
  const roomX = room.inner.range.to[0];
  const x2 = room.inner.range.from[1];
  const x3 = room.inner.range.to[1];
  let bytes: [Bytes, [usize, string]] | null;
  if ((orderOf(x, roomX) || orderOf(x2, x3)) < 0) {
    const [part, at] = room.inner.range.from;
    room.inner.range.from = mapAfter(room.inner.range.keys, room.inner.range.from);
    bytes = [room.inner.range.keys[part].room[at], room.inner.range.values[part].room[at]];
  } else {
    bytes = null;
  }
  const first = bytes !== null ? bytes[1][1] : "";
  const count = errors.length;
  let message: string;
  if (count === 1 && byFile.value.len === 0) {
    message = "Found 1 error.";
  } else if (count === 1) {
    message = `Found 1 error in ${first}`;
  } else if (byFile.value.len === 0) {
    message = `Found ${count} errors.`;
  } else if (byFile.value.len === 1) {
    message = `Found ${count} errors in the same file, starting at: ${first}`;
  } else {
    const files = byFile.value.len;
    message = `Found ${count} errors in ${files} files.`;
  }
  let out: string = `\n${message}\n\n`;
  // `writeTabularErrorsDisplay`
  if (byFile.value.len > 1) {
    const iterator: Pinned<Values<Bytes, [usize, string]>> = new Values<Bytes, [usize, string]>(byFile.value.iter());
    let best: usize | null = null;
    let top: usize | null = null;
    for (;;) {
      const x = iterator.inner.range.from[0];
      const iteratorX = iterator.inner.range.to[0];
      const x2 = iterator.inner.range.from[1];
      const x3 = iterator.inner.range.to[1];
      if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
      const [part, at] = iterator.inner.range.from;
      iterator.inner.range.from = mapAfter(iterator.inner.range.keys, iterator.inner.range.from);
      const bytes: [Bytes, [usize, string]] | null = [iterator.inner.range.keys[part].room[at], iterator.inner.range.values[part].room[at]];
      if (bytes === null) break;
      const item = bytes[1][0];
      if (top === null || orderOf(item, top) >= 0) {
        best = item;
        top = item;
      }
    }
    const most = best ?? 0;
    const digits = String(most).length;
    const goal = Math.max(digits, "Errors".length);
    out += " ".repeat(Math.max(digits - "Errors".length, 0));
    out += "Errors  Files\n";
    const values: Pinned<Values<Bytes, [usize, string]>> = new Values<Bytes, [usize, string]>(byFile.value.iter());
    for (;;) {
      const x = values.inner.range.from[0];
      const valuesX = values.inner.range.to[0];
      const x2 = values.inner.range.from[1];
      const x3 = values.inner.range.to[1];
      if (!((orderOf(x, valuesX) || orderOf(x2, x3)) < 0)) break;
      const [part, at] = values.inner.range.from;
      values.inner.range.from = mapAfter(values.inner.range.keys, values.inner.range.from);
      const bytes: [Bytes, [usize, string]] | null = [values.inner.range.keys[part].room[at], values.inner.range.values[part].room[at]];
      if (bytes === null) break;
      const [count, name]: [usize, string] = bytes[1];
      const how = Formatter.with(671088672, goal, null);
      out += `${how.number(String(count))}  ${name}\n`;
    }
    out += utf8Of(10);
  }
  return out;
}

/** `GetErrorBaseline`, with `\n` instead of `\r\n`. */
function render(diagnostics: Lasting<Diagnostic[]>, inputs: Lasting<[string, Pinned<Buf>][]>, libDir: string, pretty: boolean): Buf {
  const out = pinned(new Buf());
  if (pretty) {
    const text = withColorAndContext(diagnostics);
    out.addText(withoutPrefixes(text, libDir));
  }
  for (const diagnostic of diagnostics) {
    if (pretty) continue;
    let line: string = "";
    if (diagnostic.path.length !== 0) {
      const path = fileName(diagnostic.path.bytes());
      if (isDefaultLibrary(path)) {
        line += `${path}(--,--): `;
      } else {
        line += `${path}(${diagnostic.line},${diagnostic.column}): `;
      }
    }
    line += `${categoryName(diagnostic.category)} TS${diagnostic.code | 0}: ${semaMessagesText(diagnostic.text.bytes())}\n`;
    out.addText(withoutPrefixes(line, libDir));
  }
  out.addShort(0xa0an, 2);
  let isFirst: boolean = true;
  const newLine = (out: Pinned<Buf>): void => {
    const old = isFirst;
    isFirst = false;
    if (!old) {
      out.push(10);
      return;
    }
  };
  const errorText = (out: Pinned<Buf>, newLine: (a: Pinned<Buf>) => void, d: Pinned<Diagnostic>): void => {
    let rest: string | null = withoutPrefixes(semaMessagesText(d.text.bytes()), libDir);
    const next = (): string | null => {
      const text2 = rest;
      if (text2 === null) return null;
      const found = find(text2, "\n");
      rest = found !== null ? text2.slice(found + "\n".length) : null;
      return text2.slice(0, found ?? text2.length);
    };
    for (let line = next(); line !== null; line = next()) {
      if (line === "") continue;
      newLine(out);
      out.addText(`!!! ${categoryName(d.category)} TS${d.code | 0}: ${line}`);
    }
    for (const item of d.related.all()) {
      const path = fileName(item.path.bytes());
      let location: string;
      if (path === "") {
        location = "";
      } else if (isDefaultLibrary(path)) {
        const text = ` ${path}:--:--`;
        location = withoutPrefixes(text, libDir);
      } else {
        location = withoutPrefixes(` ${path}:${item.line}:${item.column}`, libDir);
      }
      newLine(out);
      out.addText(`!!! related TS${item.code | 0}${location}: ${semaMessagesText(item.text.bytes())}`);
    }
  };
  for (const diagnostic of diagnostics) {
    if (diagnostic.path.length !== 0) continue;
    errorText(out, newLine, diagnostic);
  }
  for (const [name, content] of inputs) {
    const text = fileName(bytesNear(name));
    const name2 = withoutPrefixes(text, libDir);
    const errors = pinned(new Vec<Pinned<Diagnostic>>());
    for (const diagnostic of diagnostics) {
      if (diagnostic.path.length === 0) continue;
      const text2 = fileName(diagnostic.path.bytes());
      if (!eqIgnoreAsciiCase(bytesOf(withoutPrefixes(text2, libDir)), bytesOf(name2))) continue;
      errors.push(diagnostic);
    }
    newLine(out);
    out.addText(`==== ${name2} (${errors.length} errors) ====`);
    const starts = pinned(computeEcmaLineStarts(content.bytes()));
    const iterator = split(content.bytes(), letters("\n"));
    const lines = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) lines.push(next);
    const bytess = lines.all();
    for (let index = 0; index < bytess.length; index++) {
      const line = bytess[index];
      const isLast = index === lines.length - 1;
      const line2 = stripSuffix(line, "\r") ?? line;
      const thisStart = index < starts.length ? i64(starts.room[index]) : i64(content.length);
      let nextStart: i64;
      if (isLast) {
        nextStart = i64(content.length);
      } else {
        const at = index + 1;
        nextStart = at < starts.length ? i64(starts.room[at]) : i64(content.length);
      }
      newLine(out);
      out.addShort(0x20202020n, 4);
      out.add(line2);
      for (const d of errors.all()) {
        const start = i64(d.start);
        const end = i64(Math.max(d.end, d.start));
        if (end >= thisStart && (start < nextStart || isLast)) {
          const relative = wrapI64(start - thisStart);
          const length = wrapI64(wrapI64(end - start) - maxI64(wrapI64(thisStart - start), 0n));
          const from = Math.min(usizeOf(wrapU64(maxI64(relative, 0n))), line2.length);
          newLine(out);
          out.addShort(0x20202020n, 4);
          const text2 = cut(line2, 0, from);
          for (let next: usize = 0; next < text2.length;) {
            const found = charInBytes(text2, next);
            next = next + found[1];
            const c = found[0];
            let holds: boolean;
            switch (c) {
              case 9:
              case 10:
              case 12:
              case 13:
              case 32:
                holds = true;
                break;
              default:
                holds = false;
            }
            if (holds) out.push(c & 255);
            else out.push(ch(" "));
          }
          const to = Math.max(from, usizeOf(wrapU64(minI64(maxI64(wrapI64(i64(from) + length), 0n), i64(line2.length)))));
          const count = runes(cut(line2, from, to));
          for (let i = 0; i < count; i++) out.push(ch("~"));
          if (isLast || nextStart > end) errorText(out, newLine, d);
        }
      }
    }
  }
  if (pretty) {
    const text = errorSummary(diagnostics);
    out.addText(withoutPrefixes(text, libDir));
  }
  return out.moved();
}

function levelCmp(self: Level, other: Level): int {
  return orderOf(self, other);
}

function levelFmt(self: Level, f: Formatter): true | null {
  "use inline";
  f.add("Broken Differs Codes Words Spans All".slice(FMT_TABLE_2[self]).split(" ")[0]);
  return true;
}

/** How closely the output matches the expected baseline. */
const enum Level {
  /** The test crashed or took too long. */
  Broken,
  /** The errors have different codes or positions. */
  Differs,
  /** The same codes at the same positions. */
  Codes,
  /** Also the same message text. */
  Words,
  /** Also the same spans. Everything matches except the related information. */
  Spans,
  /** Identical, byte for byte. */
  All,
}

function kindFmt(self: Kind, f: Formatter): true | null {
  "use inline";
  let x: string;
  switch (self) {
    case Kind.Types:
      x = "Types";
      break;
    case Kind.Symbols:
      x = "Symbols";
      break;
    case Kind.Declarations:
      x = "Declarations";
      break;
    default:
      x = "Traces";
      break;
  }
  f.add(x);
  return true;
}

/** A test's baselines other than `.errors.txt`. */
const enum Kind {
  Types,
  Symbols,
  /** The `.js` baseline without the JavaScript in it. */
  Declarations,
  /** The `traceResolution` log. */
  Traces,
}

const KIND_ALL: [Kind, Kind, Kind, Kind] = [Kind.Types, Kind.Symbols, Kind.Declarations, Kind.Traces];

function kindExtension(self: Kind): string {
  "use inline";
  switch (self) {
    case Kind.Types:
      return "types";
    case Kind.Symbols:
      return "symbols";
    case Kind.Declarations:
      return "js";
    default:
      return "trace.json";
  }
}

class Outcome implements Value {
  constructor(
    /** `compiler/foo(target=es2015)` */
    readonly name: string,
    readonly level: Level,
    readonly note: string,
    /** The kinds that were compared, each with its first difference, or `null` if it's identical. */
    readonly others: Pinned<Vec<[Kind, string | null]>>,
  ) {}
}

/**
 * The `typeWriterWalker` results for one unit of a test. Each `typeWriterResult` is stored as the
 * line, the source text, and the type or the symbol.
 */
class Walked implements Value {
  constructor(
    /** `TestFile.UnitName` */
    public name: string,
    readonly types: Inline<Pinned<Vec<[usize, Pinned<Buf>, string]>>>,
    readonly symbols: Inline<Pinned<Vec<[usize, Pinned<Buf>, string]>>>,
  ) {}

  moved(): Walked {
    return new Walked(this.name, this.types.moved(), this.symbols.moved());
  }

  become(this: Pinned<Walked>, other: Walked): void {
    this.name = other.name;
    this.types.become(other.types);
    this.symbols.become(other.symbols);
  }
}

/**
 * `codeLinesRegexp.Split`: `[\r\u2028\u2029]|\r?\n`. The first alternative that matches wins, so `\r\n` is
 * two separators.
 */
function codeLinesOf(content: Bytes): Vec<Bytes> {
  const lines = pinned(new Vec<Bytes>());
  let start: usize = 0;
  let at: usize = 0;
  while (at < content.length) {
    const x = cut(content, at);
    const length =
      x.length >= 1 && (x[0] === 13 || x[0] === 10)
        ? 1
        : x.length >= 3 && x[0] === 226 && x[1] === 128 && (x[2] === 168 || x[2] === 169)
          ? 3
          : 0;
    if (length > 0) {
      lines.push(cut(content, start, at));
      start = at + length;
    }
    at += Math.max(length, 1);
  }
  lines.push(cut(content, start));
  return lines.moved();
}

/**
 * `generateBaseline`, `iterateBaseline`. `walked` is `allFiles`, each with its `TestFile.Content`.
 * An empty result means `baseline.NoContent`.
 */
function typeOrSymbolBaseline(
  header: string,
  walked: Lasting<[Pinned<Walked>, Pinned<Buf>][]>,
  isSymbolBaseline: boolean,
  libDir: string,
): Buf {
  const result = pinned(new Buf());
  for (const [walked2, content] of walked) {
    const name = displayedPath(bytesNear(walked2.name));
    const typeLines = pinned(concat(letters("=== "), cowDeref_U8s(name), letters(" ===\r\n")));
    const codeLines = pinned(codeLinesOf(content.bytes()));
    // `bracketLineRegex`: `^\s*[{|}]\s*$`
    // `strings.TrimSpace(line) == ""`
    const results = isSymbolBaseline ? walked2.symbols : walked2.types;
    let nextToWrite: usize = 0;
    const all = results.all();
    for (const [line, sourceText, typeOrSymbol] of all) {
      if (nextToWrite !== line + 1) {
        if (nextToWrite > 0) {
          const next = nextToWrite;
          let holds: boolean;
          if (next < codeLines.length) {
            const it = codeLines.room[next];
            const rest = trimAscii(it);
            let holds2: boolean =
              rest.length === 1 && (rest[0] === ch("{") || rest[0] === ch("|") || rest[0] === ch("}")) && indexOfChar(it, 11) === null;
            if (!holds2) {
              if (isUtf8(it)) {
                const it2 = latin1(it);
                let found: boolean = true;
                for (let next: usize = 0; next < it2.length;) {
                  const char = charIn(it2, next);
                  next = next + char[1];
                  if (!isWhitespaceChar(char[0])) {
                    found = false;
                    break;
                  }
                }
                holds2 = found;
              } else {
                holds2 = false;
              }
            }
            holds = holds2;
          } else {
            holds = false;
          }
          if (!holds) typeLines.addShort(0xa0dn, 2);
        }
        const to = line + 1;
        const lines: Lasting<Bytes[]> = nextToWrite <= to && to <= codeLines.length ? subarray(codeLines.room, nextToWrite, to) : [];
        const buf = pinned(new Buf());
        let isFirst = true;
        for (const line of lines) {
          if (!isFirst) buf.addShort(0xa0dn, 2);
          isFirst = false;
          buf.add(line);
        }
        typeLines.add(buf.bytes());
        typeLines.addShort(0xa0dn, 2);
      }
      nextToWrite = line + 1;
      const buf = pinned(new Buf());
      const bytess: Lasting<Bytes[]> = [letters(">"), sourceText.bytes(), letters(" : "), bytesNear(typeOrSymbol), letters("\r\n")];
      for (const item of bytess) buf.add(item);
      typeLines.add(buf.bytes());
    }
    if (nextToWrite < codeLines.length) {
      const next = nextToWrite;
      let holds: boolean;
      if (next < codeLines.length) {
        const it = codeLines.room[next];
        const rest = trimAscii(it);
        let holds2: boolean =
          rest.length === 1 && (rest[0] === ch("{") || rest[0] === ch("|") || rest[0] === ch("}")) && indexOfChar(it, 11) === null;
        if (!holds2) {
          if (isUtf8(it)) {
            const it2 = latin1(it);
            let found: boolean = true;
            for (let next: usize = 0; next < it2.length;) {
              const char = charIn(it2, next);
              next = next + char[1];
              if (!isWhitespaceChar(char[0])) {
                found = false;
                break;
              }
            }
            holds2 = found;
          } else {
            holds2 = false;
          }
        }
        holds = holds2;
      } else {
        holds = false;
      }
      if (!holds) typeLines.addShort(0xa0dn, 2);
      const buf = pinned(new Buf());
      let isFirst = true;
      for (let i = nextToWrite; i < codeLines.length; i++) {
        if (!isFirst) buf.addShort(0xa0dn, 2);
        isFirst = false;
        buf.add(codeLines.room[i]);
      }
      typeLines.add(buf.bytes());
    }
    typeLines.addShort(0xa0dn, 2);
    result.add(withoutPrefixesInBytes(typeLines.bytes(), libDir).bytes());
  }
  if (result.length === 0) return result.moved();
  return concat(letters("//// ["), bytesNear(header), letters("] ////\r\n\r\n"), result.bytes());
}

/**
 * `DoJSEmitBaseline` writes `tsCode`, the JavaScript files, the declaration files, and then its
 * notes about the output. Returns `baseline` from the first declaration file on, without the notes
 * about JavaScript files. Returns `null` if `baseline` doesn't begin with `tsCode`.
 */
function declarationsPart(baseline: Bytes, tsCode: Bytes): Bytes | null {
  const rest = stripPrefixBytes(baseline, tsCode);
  if (rest === null) return null;
  const jsCode = stripPrefix(rest, "\r\n\r\n");
  if (jsCode === null) return null;
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of [letters("\r\n\r\n//// [DtsFileErrors]\r\n"), letters("\r\n\r\n!!!! File ")] as const) {
    const index = indexOf(jsCode, item);
    if (index === null) continue;
    if (top === null || orderOf(index, top) < 0) {
      best = index;
      top = index;
    }
  }
  const end2 = best;
  const end = end2 ?? jsCode.length;
  // `jsCode.WriteString("\r\n\r\n")` precedes the first file.
  let from: usize = 0;
  const next = (): usize | null => {
    const x = from;
    const index = indexOf(cut(jsCode, from, end), letters("\r\n\r\n//// ["));
    if (index === null) return null;
    const at = x + index;
    from = at + 10;
    return at;
  };
  let first: usize | null = null;
  for (let at = next(); at !== null; at = next()) {
    const name = cut(jsCode, at + 10, end);
    const end2 = indexOfAny(name, letters("]\r\n"));
    const name2: [Bytes, Bytes] | null = end2 !== null ? [cut(name, 0, end2), cut(name, end2)] : null;
    if (name2 !== null && startsWithText(name2[1], "]\r\n") && isDeclarationFileName(name2[0])) {
      first = at;
      break;
    }
  }
  // `compareResultFileSets` runs for the declaration files before the JavaScript files.
  let from2: usize = 0;
  const next2 = (): usize | null => {
    const x = from2;
    const x2 = indexOf(cut(jsCode, end + from2), letters("\r\n\r\n!!!! File "));
    if (x2 === null) return null;
    const at = x + x2;
    from2 = at + 14;
    return at;
  };
  let aboutJavascript: usize | null = null;
  for (let item = next2(); item !== null; item = next2()) {
    const name = cut(jsCode, end + item + 14);
    const name2 = cut(name, 0, indexOfCharUsize(name, ch(" ")) ?? name.length);
    if (!isDeclarationFileName(name2)) {
      aboutJavascript = item;
      break;
    }
  }
  const last = aboutJavascript !== null ? end + aboutJavascript : jsCode.length;
  return cut(jsCode, first ?? end, last);
}

/**
 * `TracerForBaselining`: typescript-go resolves on several threads, so which lookup finds a
 * `package.json` in the cache differs from run to run. This rewrites the first line about a file
 * to say it was looked up, and each later one to say it was cached.
 */
function sanitizeTrace(lines: Lasting<Pinned<Buf>[]>, isCaseSensitive: boolean): Buf {
  const packageJsonCache = pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0));
  // True for the first line about `file`.
  const trace = pinned(new Buf());
  for (const line of lines) {
    let sanitized: Pinned<Buf>;
    if (stringImmutableContains(line.bytes(), letters("'7.0.2'"))) {
      sanitized = replacen_U8sStrStr(line.bytes(), "'7.0.2'", "'FakeTSVersion'", 1);
    } else {
      const start = stripSuffix(line.bytes(), "' does not exist according to earlier cached lookups.");
      if (start !== null) {
        const file = pinned(Buf.of(stripPrefix(start, "File '") ?? start));
        const file2 = file.bytes();
        const path = toPath(file2, isCaseSensitive);
        const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
        if (packageJsonCache.insert(buf, vecU8CmpOrd)) {
          const file2 = file.bytes();
          sanitized = concat(letters("File '"), file2, letters("' does not exist."));
        } else {
          sanitized = line.clone();
        }
      } else {
        const start = stripSuffix(line.bytes(), "' exists according to earlier cached lookups.");
        if (start !== null) {
          const file = pinned(Buf.of(stripPrefix(start, "File '") ?? start));
          const file2 = file.bytes();
          const path = toPath(file2, isCaseSensitive);
          const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
          if (packageJsonCache.insert(buf, vecU8CmpOrd)) {
            const file2 = file.bytes();
            sanitized = concat(letters("Found 'package.json' at '"), file2, letters("'."));
          } else {
            sanitized = line.clone();
          }
        } else {
          const start = stripSuffix(line.bytes(), "' does not exist.");
          if (start !== null) {
            const file = pinned(Buf.of(stripPrefix(start, "File '") ?? start));
            const file2 = file.bytes();
            const path = toPath(file2, isCaseSensitive);
            const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
            if (packageJsonCache.insert(buf, vecU8CmpOrd)) sanitized = line.clone();
            else sanitized = concat(letters("File '"), file.bytes(), letters("' does not exist according to earlier cached lookups."));
          } else {
            const end = stripPrefix(line.bytes(), "Found 'package.json' at '");
            if (end !== null) {
              const file = stripSuffix(end, "'.") ?? end;
              const path = toPath(file, isCaseSensitive);
              const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
              if (packageJsonCache.insert(buf, vecU8CmpOrd)) sanitized = line.clone();
              else sanitized = concat(letters("File '"), file, letters("' exists according to earlier cached lookups."));
            } else {
              sanitized = line.clone();
            }
          }
        }
      }
    }
    trace.add(sanitized.bytes());
    trace.push(10);
  }
  return trace.moved();
}

/** Describes the first difference between `ours` and `expected`. */
function firstDifference(ours: Bytes, expected: Bytes): string | null {
  if (isSame(ours, expected)) return null;
  const ours2 = split(ours, letters("\n"));
  const expected2 = split(expected, letters("\n"));
  let line: i32 = 1;
  for (;;) {
    const a = ours2.next();
    const b = expected2.next();
    if (!(a === null || b === null ? a === null && b === null : isSame(a, b)) || a === null) {
      return `line ${line}: expected ${b !== null ? debugText(latin1(cut(b, 0, Math.min(b.length, 160)))) : "the end"}, got ${a !== null ? debugText(latin1(cut(a, 0, Math.min(a.length, 160)))) : "the end"}`;
    }
    line = (line + 1) | 0;
  }
}

/** The lines before the first empty line. There's one error each, followed by its elaboration. */
function topOf(text: string): string {
  "use inline";
  const x = find(text, "\n\n\n");
  return x !== null ? text.slice(0, x) : text;
}

/** The location and code of each error in `top`, sorted. */
function heads(top: string): Vec<string> {
  let all2: Lasting<string[]> | null;
  if (top !== "") {
    let rest: string | null = stripSuffixOfText(top, utf8Of(10)) ?? top;
    const next = (): string | null => {
      const text = rest;
      if (text === null) return null;
      const found = find(text, "\n");
      rest = found !== null ? text.slice(found + "\n".length) : null;
      return text.slice(0, found ?? text.length);
    };
    const all = pinned(new Vec<string>());
    for (let item = next(); item !== null; item = next()) all.push(item);
    all2 = all.all();
  } else {
    all2 = null;
  }
  const all: Lasting<Lasting<string[]>[]> = all2 !== null ? [all2] : [];
  const heads2 = pinned(new Vec<string>());
  for (const part of all) {
    for (const item of part) {
      const line = stripSuffixOfText(item, utf8Of(13)) ?? item;
      if (!(!line.startsWith(utf8Of(ch(" "))) && line !== "")) continue;
      const f = (line: string): string | null => {
        const at = find(line, " TS");
        if (at === null) return null;
        const x = find(line.slice(at + 3), ":");
        if (x === null) return null;
        const codeEnd = x + at + 3;
        return line.slice(0, codeEnd);
      };
      const lineF = f(line);
      if (lineF === null) continue;
      heads2.push(lineF);
    }
  }
  sharedSort_String(heads2.all());
  return heads2.moved();
}

/**
 * The end of `compileFilesWithHost`. Returns the errors of `postProgram`, which emits before it's
 * checked. If `preProgram`, which is only checked, has a different number of errors, returns the
 * shorter list plus TS-1.
 */
function mergePreAndPostEmitErrors(pre: Pinned<Report>, post: Pinned<Report>): Report {
  const before = pre.diagnostics.length;
  const after = post.diagnostics.length;
  if (before === after) return post.moved();
  // `NewCompilerDiagnostic(NewAdHocMessage(..))`
  let longer: Pinned<Records<Diagnostic>>;
  let shorter: Pinned<Records<Diagnostic>>;
  if (before > after) {
    longer = pre.diagnostics.moved();
    shorter = post.diagnostics.moved();
  } else {
    longer = post.diagnostics.moved();
    shorter = pre.diagnostics.moved();
  }
  const diag = pinned(
    new Diagnostic(
      /* path */ new Buf(),
      /* start */ 0,
      /* end */ 0,
      /* hasUndefinedRange */ true,
      /* line */ 0,
      /* column */ 0,
      /* endLine */ 0,
      /* endColumn */ 0,
      /* code */ 0xffffffff,
      Category.Error,
      Buf.ofText(
        `Pre-emit (${before}) and post-emit (${after}) diagnostic counts do not match! This can indicate that a semantic _error_ was added by the emit resolver - such an error may not be reflected on the command line or in the editor, but may be captured in a baseline here!`,
      ),
      /* args */ [],
      new Vec<MessageChain>(),
      /* source */ new Vec<Bytes>(),
      /* sourceLine */ 0,
      /* related */ new Records<Diagnostic>(),
      /* project */ 0,
      DiagnosticClass.Semantic,
      { kind: DiagnosticSubjectKind.None },
      /* file */ null,
    ),
  );
  diag.related.push(
    new Diagnostic(
      /* path */ new Buf(),
      /* start */ 0,
      /* end */ 0,
      /* hasUndefinedRange */ true,
      /* line */ 0,
      /* column */ 0,
      /* endLine */ 0,
      /* endColumn */ 0,
      /* code */ 0xffffffff,
      Category.Error,
      Buf.ofText("The excess diagnostics are:"),
      /* args */ [],
      new Vec<MessageChain>(),
      /* source */ new Vec<Bytes>(),
      /* sourceLine */ 0,
      /* related */ new Records<Diagnostic>(),
      /* project */ 0,
      DiagnosticClass.Semantic,
      { kind: DiagnosticSubjectKind.None },
      /* file */ null,
    ),
  );
  // `CompareDiagnostics`
  const all = shorter.all();
  const matched = pinned(new Vec<[Pinned<Buf>, u32, u32, u32, Pinned<Buf>]>());
  matched.reserve(all.length);
  for (const item of all) matched.push([item.path.clone(), item.start, item.end, item.code, item.text.clone()]);
  for (const item of longer.all()) {
    const x = pinned(item.path.clone());
    const { start: x2, end: x3, code: x4 } = item;
    const x5 = pinned(item.text.clone());
    if (
      !!matched.all().some(other => {
        const [buffer, , , , otherBuffer] = other;
        return (
          isSame(buffer.bytes(), x.bytes()) &&
          other[1] === x2 &&
          other[2] === x3 &&
          other[3] === x4 &&
          isSame(otherBuffer.bytes(), x5.bytes())
        );
      })
    ) {
      continue;
    }
    diag.related.push(item);
  }
  // It sorts first because it has no file and the lowest code.
  shorter.insert(0, diag);
  post.diagnostics.become(shorter);
  return post.moved();
}

function withoutRelated(text: string): string {
  let all2: Lasting<string[]> | null;
  if (text !== "") {
    let rest: string | null = stripSuffixOfText(text, utf8Of(10)) ?? text;
    const next = (): string | null => {
      const text = rest;
      if (text === null) return null;
      const found = find(text, "\n");
      rest = found !== null ? text.slice(found + "\n".length) : null;
      return text.slice(0, found ?? text.length);
    };
    const all = pinned(new Vec<string>());
    for (let item = next(); item !== null; item = next()) all.push(item);
    all2 = all.all();
  } else {
    all2 = null;
  }
  const all: Lasting<Lasting<string[]>[]> = all2 !== null ? [all2] : [];
  const vec = pinned(new Vec<string>());
  for (const part of all) {
    for (const item of part) {
      const rest = stripSuffixOfText(item, utf8Of(13)) ?? item;
      if (rest.startsWith("!!! related ")) continue;
      vec.push(rest);
    }
  }
  return vec.all().join("\n");
}

function levelOf(ours: string, expected: string): Level {
  if (ours === expected) return Level.All;
  if (withoutRelated(ours) === withoutRelated(expected)) return Level.Spans;
  const a = topOf(ours);
  const b = topOf(expected);
  if (a === b) return Level.Words;
  const list = pinned(heads(a));
  const list2 = pinned(heads(b));
  if (isSameList(list.all(), list2.all(), (x, y) => x === y)) return Level.Codes;
  return Level.Differs;
}

class Suite implements Value {
  constructor(
    /** `compiler`, `conformance` */
    readonly name: string,
    /** Location of the tests. */
    readonly cases: string,
    /** Location of the baselines. */
    readonly baselines: string,
    /** The names of all the suite's baselines, of every kind. */
    readonly names: Lasting<string[]>,
  ) {}
}

class Setup implements Value {
  constructor(
    /**
     * The paths of the libraries, tests and baselines are paths in this bundle, or on disk if
     * `null`.
     */
    readonly bundle: Bundle | null,
    /** The directory with `lib.*.d.ts`. */
    readonly libDir: string,
    /** TypeScript's `tests/lib`. */
    readonly testLib: string,
    readonly only: string | null,
    /**
     * If set, the directory for output that differs from its baseline, with the expected text next
     * to it.
     */
    readonly out: string | null,
    /** Compare the `.types` and `.symbols` baselines. */
    public typesAndSymbols: boolean,
    /** Compare the `.js` baselines, without the JavaScript in them. */
    readonly declarations: boolean,
    /** Compare the `.trace.json` baselines. */
    readonly traces: boolean,
    /** `PlanOptions.discardsFirstVisits`. The baselines are the same. */
    readonly discardsFirstVisits: boolean,
    /** `Request.order`. The baselines are the same. */
    readonly order: u32,
    readonly threads: usize,
    /** Run only every n-th test, ordered by path. 1 runs all of them. */
    readonly every: usize,
    /**
     * The index of the first test to run. Runs with `first` from 0 to `every - 1` split the tests
     * among them.
     */
    readonly first: usize,
  ) {}

  read(this: Pinned<Setup>, path: string): Cow<Bytes, Pinned<Buf>> | null {
    const bundle = this.bundle;
    if (bundle !== null) {
      const bundleRead = bundle.read(bytesNear(path));
      return bundleRead !== null ? { kind: CowKind.Borrowed, value: bundleRead } : null;
    }
    const file = readFile(path);
    return file !== null ? { kind: CowKind.Owned, value: file } : null;
  }

  /** The tests under `dir`, at any depth. */
  testsUnder(this: Pinned<Setup>, dir: string): Vec<string> {
    const found = pinned(new Vec<string>());
    const bundle = this.bundle;
    if (bundle !== null) {
      const range: Bound<Bytes> = { kind: BoundKind.Included, value: bytesNear(dir) } as Bound<Bytes>;
      const range2: Bound<Bytes> = { kind: BoundKind.Unbounded } as Bound<Bytes>;
      let from: [usize, usize];
      switch (range.kind) {
        case BoundKind.Included: {
          const it = range.value;
          from = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) < 0);
          break;
        }
        case BoundKind.Excluded: {
          const it = range.value;
          from = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) <= 0);
          break;
        }
        case BoundKind.Unbounded:
          from = [0, 0];
          break;
      }
      let to: [usize, usize];
      switch (range2.kind) {
        case BoundKind.Included: {
          const it = range2.value;
          to = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) <= 0);
          break;
        }
        case BoundKind.Excluded: {
          const it = range2.value;
          to = firstNot(bundle.files.keys.all(), k => orderOfBytes(k, it) < 0);
          break;
        }
        case BoundKind.Unbounded:
          to = [bundle.files.keys.length, 0];
          break;
      }
      const iterator: Pinned<Range<Bytes, Bytes>> = new Range<Bytes, Bytes>(bundle.files.keys.all(), bundle.files.values.all(), from, to);
      for (;;) {
        const x = iterator.from[0];
        const iteratorX = iterator.to[0];
        const x2 = iterator.from[1];
        const x3 = iterator.to[1];
        if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
        const [part, at] = iterator.from;
        iterator.from = mapAfter(iterator.keys, iterator.from);
        const bytes: [Bytes, Bytes] | null = [iterator.keys[part].room[at], iterator.values[part].room[at]];
        if (bytes === null) break;
        const rest = stripPrefix(bytes[0], dir);
        if (rest === null) break;
        const rest2 = stripPrefix(rest, "/");
        if (rest2 === null) continue;
        if (!(endsWithText(rest2, ".ts") || endsWithText(rest2, ".tsx"))) continue;
        found.push(`${dir}/${semaMessagesText(rest2)}`);
      }
    } else {
      using disk = pinned(Disk.withAlreadyRead(1, HashMap.default2(OfBuf), letters("/")));
      filesUnder(new DiskAsHost(disk), dir, found);
    }
    sharedSortUnstable_String(found.all());
    return found.moved();
  }
}

function filesUnder(disk: DynHost, dir: string, found: Pinned<Vec<string>>): void {
  const [files, directories]: [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] = disk.entries(bytesNear(dir));
  for (const file of files.all()) {
    if (!(endsWithText(file.bytes(), ".ts") || endsWithText(file.bytes(), ".tsx"))) continue;
    found.push(`${dir}/${semaMessagesText(file.bytes())}`);
  }
  for (const name of directories.all()) {
    filesUnder(disk, `${dir}/${semaMessagesText(name.bytes())}`, found);
  }
}

/** `SkipUnsupportedCompilerOptions` */
function isUnsupported(compiler: Lasting<[Pinned<Buf>, Json][]>): boolean {
  const name = "module";
  let found: [Pinned<Buf>, Json] | null = null;
  for (let i = compiler.length - 1; i >= 0; i--) {
    const item = compiler[i];
    if (isText(item[0].bytes(), name)) {
      found = item;
      break;
    }
  }
  const bytes = found !== null ? jsonAsStr(found[1]) : null;
  const x = bytes !== null ? inCase(semaMessagesText(bytes), false) : "";
  if (x === "amd" || x === "umd" || x === "system") return true;
  const name2 = "moduleResolution";
  let buf: [Pinned<Buf>, Json] | null = null;
  for (let i = compiler.length - 1; i >= 0; i--) {
    const item = compiler[i];
    if (isText(item[0].bytes(), name2)) {
      buf = item;
      break;
    }
  }
  const bytes2 = buf !== null ? jsonAsStr(buf[1]) : null;
  const x2 = bytes2 !== null ? inCase(semaMessagesText(bytes2), false) : "";
  if (x2 === "node10" || x2 === "node" || x2 === "classic") return true;
  const name3 = "esModuleInterop";
  let buf3: [Pinned<Buf>, Json] | null = null;
  for (let i = compiler.length - 1; i >= 0; i--) {
    const item = compiler[i];
    if (isText(item[0].bytes(), name3)) {
      buf3 = item;
      break;
    }
  }
  const json = buf3 !== null ? buf3[1] : null;
  if (json !== null && json.kind === JsonKind.Bool && !json.value) return true;
  const name4 = "allowSyntheticDefaultImports";
  let buf5: [Pinned<Buf>, Json] | null = null;
  for (let i = compiler.length - 1; i >= 0; i--) {
    const item = compiler[i];
    if (isText(item[0].bytes(), name4)) {
      buf5 = item;
      break;
    }
  }
  const json2 = buf5 !== null ? buf5[1] : null;
  if (json2 !== null && json2.kind === JsonKind.Bool && !json2.value) return true;
  const name5 = "baseUrl";
  let buf7: [Pinned<Buf>, Json] | null = null;
  for (let i = compiler.length - 1; i >= 0; i--) {
    const item = compiler[i];
    if (isText(item[0].bytes(), name5)) {
      buf7 = item;
      break;
    }
  }
  const bytes3 = buf7 !== null ? jsonAsStr(buf7[1]) : null;
  if ((bytes3 !== null ? inCase(semaMessagesText(bytes3), false) : "") !== "") return true;
  const name6 = "outFile";
  let buf9: [Pinned<Buf>, Json] | null = null;
  for (let i = compiler.length - 1; i >= 0; i--) {
    const item = compiler[i];
    if (isText(item[0].bytes(), name6)) {
      buf9 = item;
      break;
    }
  }
  const bytes4 = buf9 !== null ? jsonAsStr(buf9[1]) : null;
  if ((bytes4 !== null ? inCase(semaMessagesText(bytes4), false) : "") !== "") return true;
  const name7 = "target";
  let buf11: [Pinned<Buf>, Json] | null = null;
  for (let i = compiler.length - 1; i >= 0; i--) {
    const item = compiler[i];
    if (isText(item[0].bytes(), name7)) {
      buf11 = item;
      break;
    }
  }
  const bytes5 = buf11 !== null ? jsonAsStr(buf11[1]) : null;
  const x3 = bytes5 !== null ? inCase(semaMessagesText(bytes5), false) : "";
  if (x3 === "es5" || x3 === "es3") return true;
  const name8 = "alwaysStrict";
  let buf13: [Pinned<Buf>, Json] | null = null;
  for (let i = compiler.length - 1; i >= 0; i--) {
    const item = compiler[i];
    if (isText(item[0].bytes(), name8)) {
      buf13 = item;
      break;
    }
  }
  const json3 = buf13 !== null ? buf13[1] : null;
  return json3 !== null && json3.kind === JsonKind.Bool && !json3.value;
}

/** The extra output that `runOne` produces besides the errors. */
const enum Also {
  Nothing,
  TypesAndSymbols,
  Declarations,
}

class Ran implements Value {
  constructor(
    readonly report: Inline<Pinned<Report>>,
    /** The files that `.errors.txt` shows. */
    readonly inputs: Inline<Pinned<Vec<[string, Pinned<Buf>]>>>,
    /** `allFiles` of `verifyTypesAndSymbols`, each with its `TestFile.Content`. */
    readonly walked: Inline<Pinned<Vec<[Pinned<Walked>, Pinned<Buf>]>>>,
    /** `tsCode` of `DoJSEmitBaseline`, without the header. */
    readonly tsCode: Inline<Pinned<Buf>>,
    /** `result.DTS`: the name and the text of each file. */
    readonly declarations: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    /** `prepareDeclarationCompilationContext`: `declInputFiles` and `declOtherFiles`. */
    readonly declarationFiles: [Pinned<Vec<Unit>>, Pinned<Vec<Unit>>] | null,
    /** True if `DoJSEmitBaseline` compares the declaration files with those of `noCheck`. */
    readonly repeatsWithoutChecking: boolean,
    /** `compilerTest.hasNonDtsFiles` */
    readonly hasNonDtsFiles: boolean,
    /** `result.Trace`, with `traceResolution`. */
    readonly trace: Pinned<Buf> | null,
  ) {}
}

/** Runs one test in one configuration. Returns `null` if typescript-go doesn't run it. */
function runOne(
  setup: Pinned<Setup>,
  path: string,
  code: Bytes,
  settings: Pinned<BTreeMap<string, string>>,
  hasBaselines: boolean,
  also: Also,
  declarationFiles: [Pinned<Vec<Unit>>, Pinned<Vec<Unit>>] | null,
): Pinned<Ran> | null {
  const codeUnitsOf = unitsOf(code, path);
  const { units, links } = codeUnitsOf;
  const place = placeOf(settings.keys.all(), "currentdirectory", strCmpOrd);
  const result = place instanceof ThrownUsizeAndUsize ? null : place;
  const cwd = absolute(result !== null ? settings.values.room[result[0]].room[result[1]] : "", SRC);
  // The options from the test directives, as `compilerOptions`.
  const reported = pinned(new Vec<[Pinned<Buf>, Json]>());
  const iterator: Pinned<MapIter<string, string>> = settings.iter();
  for (;;) {
    const x = iterator.range.from[0];
    const iteratorX = iterator.range.to[0];
    const x2 = iterator.range.from[1];
    const x3 = iterator.range.to[1];
    let x4: [string, string] | null;
    if ((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0) {
      const [part, at] = iterator.range.from;
      iterator.range.from = mapAfter(iterator.range.keys, iterator.range.from);
      x4 = [iterator.range.keys[part].room[at], iterator.range.values[part].room[at]];
    } else {
      x4 = null;
    }
    if (x4 === null) break;
    const [name, value] = x4;
    if (HARNESS_OPTIONS.includes(name)) continue;
    const fromText2 = fromText(bytesNear(name), bytesNear(value));
    if (
      fromText2 !== null &&
      (isText(fromText2[0], "outDir") || isText(fromText2[0], "rootDir") || isText(fromText2[0], "declarationDir")) &&
      fromText2[1].kind === JsonKind.String
    ) {
      const name = fromText2[0];
      const path = getValueOfJson(fromText2[1]);
      // `getOptionValue`: an option declared `IsFilePath` is resolved against the current
      // directory.
      const path2 = pinned(Buf.ofText(absolute(semaMessagesText(path.bytes()), cwd)));
      reported.push([Buf.of(name), { kind: JsonKind.String, value: path2 }]);
    } else if (fromText2 !== null) {
      const [name, value] = fromText2;
      reported.push([Buf.of(name), value]);
    } else if (name === "suppressoutputpathcheck") {
      // `t.Fatalf`
      reported.push([
        Buf.ofText("suppressOutputPathCheck"),
        { kind: JsonKind.Bool, value: eqIgnoreAsciiCase(bytesOf(value), bytesOf("true")) },
      ]);
    } else if (!(name === "allownontsextensions" || name === "noerrortruncation")) {
      if (!hasBaselines) return null;
    }
  }
  const placeOf2 = placeOf(settings.keys.all(), "usecasesensitivefilenames", strCmpOrd);
  const result2 = placeOf2 instanceof ThrownUsizeAndUsize ? null : placeOf2;
  const isCaseSensitive =
    result2 === null || !eqIgnoreAsciiCase(bytesOf(settings.values.room[result2[0]].room[result2[1]]), bytesOf("false"));
  const mounted = pinned(
    vecOf<[Pinned<Buf>, Pinned<Buf>]>([
      [Buf.ofText(setup.libDir), Buf.ofText(setup.libDir)],
      [Buf.ofText(LIB), Buf.ofText(setup.testLib)],
    ]),
  );
  // `makeUnitsFromTest`: the first `tsconfig.json` or `jsconfig.json` is the configuration. It's
  // parsed against a file system that only has the test's files.
  const all = units.all();
  const configAt = positionFrom(0, all.length, i => {
    const name = replace(all[i].name, "\\", "/");
    const name2 = inCase(baseName(name), false);
    return name2 === "tsconfig.json" || name2 === "jsconfig.json";
  });
  const placeOf3 = placeOf(settings.keys.all(), "currentdirectory", strCmpOrd);
  const result3 = placeOf3 instanceof ThrownUsizeAndUsize ? null : placeOf3;
  const configCwd =
    result3 !== null && settings.values.room[result3[0]].room[result3[1]] !== ""
      ? absolute(settings.values.room[result3[0]].room[result3[1]], "/")
      : SRC;
  let namedByConfig: Pinned<Vec<Pinned<Buf>>> | null = null;
  let configUnit: Unit | null = null;
  if (configAt !== null) {
    const onlyUnits = pinned(Virtual.new(true, new Vec<[Pinned<Buf>, Pinned<Buf>]>(), null));
    try {
      for (const unit of units.all()) onlyUnits.addFile(bytesNear(absolute(unit.name, configCwd)), unit.content.clone());
      const configPath = absolute(units.room[configAt].name, configCwd);
      let kept: Pinned<Session> | null = null;
      let project: Pinned<Project> | ThrownVecConfigError;
      try {
        try {
          const host: DynHost = new VirtualAsHost(onlyUnits);
          const session = pinned(Session.new());
          kept = session;
          project = loadOverriding(host, session, bytesNear(configPath), given => new Vec<[Pinned<Buf>, Json]>());
        } catch (e) {
          if (!(e instanceof ThrownVecConfigError)) throw e;
          project = e;
        }
      } finally {
        if (kept !== null) kept.drop();
      }
      let project2: Pinned<Project> | null;
      try {
        if (project instanceof ThrownVecConfigError) throw project;
        project2 = project;
      } catch (e) {
        if (!(e instanceof ThrownVecConfigError)) throw e;
        project2 = null;
      }
      namedByConfig = project2 !== null ? project2.files : null;
      configUnit = units.remove(configAt);
    } finally {
      onlyUnits.dropSelf();
    }
  }
  const roots = pinned(new Vec<Unit>());
  const others = pinned(new Vec<Unit>());
  let roots2 = roots as Pinned<Vec<Unit>>;
  let others2 = others as Pinned<Vec<Unit>>;
  if (namedByConfig !== null) {
    for (const unit of units.all()) {
      const ofText = pinned(Buf.ofText(absolute(unit.name, cwd)));
      if (namedByConfig.all().some(other => isSame(other.bytes(), ofText.bytes()))) roots2.push(unit);
      else others2.push(unit);
    }
  } else {
    if (units.length === 0) unreachable();
    const last = units.room[units.length - 1];
    let from: usize = 0;
    const next = (): usize | null => {
      const x = from;
      const index = indexOf(cut(last.content.room, from, last.content.length), letters("reference"));
      if (index === null) return null;
      const at = x + index;
      from = at + 9;
      return at;
    };
    let found: boolean = false;
    for (let item = next(); item !== null; item = next()) {
      const rest = cut(last.content.room, item + 9, last.content.length);
      if (rest.length > 0 && isAsciiBlank(rest[0]) && startsWithText(cut(rest, 1), "path")) {
        found = true;
        break;
      }
    }
    const place = placeOf(settings.keys.all(), "noimplicitreferences", strCmpOrd);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    if (
      (result !== null && settings.values.room[result[0]].room[result[1]] !== "") ||
      stringImmutableContains(last.content.bytes(), letters("require(")) ||
      found
    ) {
      roots2.push(last);
      const to = units.length - 1;
      for (let i = 0; i < to; i++) others2.push(units.room[i]);
    } else {
      const x = roots2;
      for (const unit of units.all()) x.push(unit);
    }
  }
  // `compileDeclarationFiles`
  if (declarationFiles !== null) {
    const [inputs, otherFiles] = declarationFiles;
    const x = pinned(vecOf(inputs.all().slice()));
    const next = pinned(vecOf(otherFiles.all().slice()));
    roots2 = x;
    others2 = next;
  }
  const host = pinned(Virtual.new(isCaseSensitive, mounted, setup.bundle));
  let hostLives = true;
  try {
    const units = roots2.all();
    const units2 = others2.all();
    for (const unit of units) host.addFile(bytesNear(absolute(unit.name, cwd)), unit.content.clone());
    for (const unit of units2) host.addFile(bytesNear(absolute(unit.name, cwd)), unit.content.clone());
    const all = links.all();
    for (const [link, target] of all) host.addLink(bytesNear(absolute(link, cwd)), bytesNear(absolute(target, cwd)));
    const units3 = roots2.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of units3) {
      const name = absolute(item.name, cwd);
      if (!(!name.endsWith(".json") && !name.endsWith(".tsbuildinfo"))) continue;
      vec.push(Buf.ofText(name));
    }
    const files = vec;
    const found = reported.all().some(item => isText(item[0].bytes(), "noLib") && item[1].kind === JsonKind.Bool && item[1].value);
    const place = placeOf(settings.keys.all(), "libfiles", strCmpOrd);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    if (result !== null) {
      const libFiles = settings.values.room[result[0]].room[result[1]];
      let rest: string | null = libFiles as string | null;
      const next = (): string | null => {
        const text2 = rest;
        if (text2 === null) return null;
        const found = find(text2, ",");
        rest = found !== null ? text2.slice(found + ",".length) : null;
        return text2.slice(0, found ?? text2.length);
      };
      for (let lib = next(); lib !== null; lib = next()) {
        const lib2 = trimmedText(lib);
        if (lib2 === "") continue;
        if (lib2 === "lib.d.ts" && !found) continue;
        files.push(Buf.ofText(`${LIB}/${lib2}`));
      }
    }
    const unit = configUnit;
    if (unit !== null) host.addFile(bytesNear(absolute(unit.name, cwd)), unit.content.clone());
    const compiler = pinned(vecOf<[Pinned<Buf>, Json]>(reported.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])));
    for (const name of [letters("skipDefaultLibCheck"), letters("noErrorTruncation")] as const) {
      if (!compiler.all().some(x => isSame(x[0].bytes(), name))) compiler.push([Buf.of(name), { kind: JsonKind.Bool, value: true }]);
    }
    let fromConfigFile: Pinned<Project> | null;
    if (configUnit !== null) {
      const path = absolute(configUnit.name, cwd);
      const over = (given: boolean): Pinned<Vec<[Pinned<Buf>, Json]>> =>
        vecOf<[Pinned<Buf>, Json]>(compiler.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])]));
      let kept: Pinned<Session> | null = null;
      try {
        try {
          const virtualAsHost: DynHost = new VirtualAsHost(host);
          const session = pinned(Session.new());
          kept = session;
          fromConfigFile = loadOverriding(virtualAsHost, session, bytesNear(path), over);
        } catch (e) {
          if (!(e instanceof ThrownVecConfigError)) throw e;
          fromConfigFile = null;
        }
      } finally {
        if (kept !== null) kept.drop();
      }
    } else {
      fromConfigFile = null;
    }
    const project =
      fromConfigFile ??
      pinned(
        withoutConfig(
          new VirtualAsHost(host),
          bytesNear(cwd),
          { kind: JsonKind.Object, value: compiler },
          vecOf(files.all().map(x => pinned(x.clone()))),
        ),
      );
    if (declarationFiles !== null) project.errors.length = 0;
    project.files.become(vecOf(files.all().map(x => pinned(x.clone()))));
    project.options.files.become(vecOf(files.all().map(x => pinned(x.clone()))));
    project.options.fileSpecs.length = 0;
    project.options.includeSpecs.length = 0;
    project.options.isDefaultIncludeSpec = false;
    const placeOf2 = placeOf(settings.keys.all(), "capturesuggestions", strCmpOrd);
    const result2 = placeOf2 instanceof ThrownUsizeAndUsize ? null : placeOf2;
    project.options.capturesSuggestions =
      result2 !== null && eqIgnoreAsciiCase(bytesOf(settings.values.room[result2[0]].room[result2[1]]), bytesOf("true"));
    if (!hasBaselines && isUnsupported(project.rawCompilerOptions.all())) return null;
    // The results for each file. A discarded task's files are rechecked, so a file can be visited
    // twice. The last visit overwrites the first one's entry.
    const sections = GuardedBy.new<Pinned<Vec<[FileId, Pinned<Records<Walked>>]>>, never>(new Vec<[u32, Pinned<Records<Walked>>]>());
    const bufs = project.rawCompilerOptions.all();
    let holds: boolean = false;
    for (const buf of bufs) {
      if (isText(buf[0].bytes(), "declaration")) {
        const x = buf[1] as Json;
        if (x.kind === JsonKind.Bool && x.value) {
          holds = true;
          break;
        }
      }
    }
    const projectBufs = project.rawCompilerOptions.all();
    let holds2: boolean = false;
    for (const projectBuf of projectBufs) {
      if (isText(projectBuf[0].bytes(), "emitBOM")) {
        const x = projectBuf[1] as Json;
        if (x.kind === JsonKind.Bool && (x.value as boolean)) {
          holds2 = true;
          break;
        }
      }
    }
    const { noEmit, noCheck, noEmitOnError, emitsDeclarations } = project.options;
    const outDir = pinned(project.options.outDir.clone());
    const allowJs = project.options.allowJs;
    // For each declaration file: its source's index in the program, whether `getOutputPath` finds
    // it, its name and its text.
    const dts = GuardedBy.new<Pinned<Vec<[u32, boolean, Pinned<Buf>, Pinned<Buf>]>>, never>(
      new Vec<[u32, boolean, Pinned<Buf>, Pinned<Buf>]>(),
    );
    const commonSourceDirectory: Gc<Ref<Pinned<GuardedBy2<Pinned<Buf> | null>>>> = new Ref<Pinned<GuardedBy2<Pinned<Buf> | null>>>(
      GuardedBy2.new<Pinned<Buf> | null>(null),
    );
    const writeDts = (checker: Checker, file: FileId): void => {
      // `emitDeclarationFile`
      if (!emitsDeclarations || noEmit) return;
      const files = checker.p.files;
      const path = files.module(file).path.pretty;
      const output = pinned(files.declarationFilePath(file));
      const common = files.commonSourceDirectory;
      const next: Pinned<Buf> | null = common !== null ? Buf.of(common) : null;
      {
        using made = commonSourceDirectory.value.lock();
        made.unsynchronizedValue = next;
      }
      // `getOutputPath`, which looks in `outDir` for what is in `declarationDir`.
      const moves = files.options.declarationDir.length !== 0 || outDir.length !== 0;
      let lookedUp: Pinned<Buf>;
      if (common !== null && moves && common.length !== 0) {
        const dir = outDir.length === 0 ? bytesNear(cwd) : outDir.bytes();
        const relative = pinned(getRelativePathFromDirectory(common, path, files.isCaseSensitive));
        lookedUp = join(dir, relative.bytes());
      } else {
        lookedUp = Buf.of(path);
      }
      const lookedUp3 = outputDeclarationFileName(lookedUp.bytes(), null);
      // Ordered like the program's files.
      const order = files.order;
      const sourceIndex = positionFrom(0, order.length, i => order[i] === file) ?? order.length;
      const emitted = emitDeclarationFile(checker, file);
      if (emitted === null) return;
      const text = holds2 ? pinned(Buf.ofText("\xef\xbb\xbf")) : pinned(new Buf());
      // The harness requests `\r\n`.
      for (const line of splitInclusive(emitted.bytes(), given => given === 10)) {
        const line2 = stripSuffix(line, "\n");
        if (line2 !== null) text.add(concat(line2, letters("\r\n")).bytes());
        else text.add(line);
      }
      const isFound = lookedUp3 !== null && isSame(lookedUp3.bytes(), output.bytes());
      using emittedFiles = dts.lock();
      emittedFiles.unsynchronizedValue.retain(it => it[0] !== sourceIndex >>> 0);
      emittedFiles.unsynchronizedValue.push([sourceIndex >>> 0, isFound, output, text]);
      return;
    };
    const check_ = (project: Pinned<Project>, afterFile: ((a: Checker, b: FileId) => void) | null): Pinned<Report> => {
      const request = pinned(
        new Request(
          bytesNear(cwd),
          /* project */ null,
          /* listedProjects */ null,
          /* build */ false,
          /* errors */ [],
          /* paths */ [],
          /* areEntryPoints */ false,
          /* scriptKinds */ [],
          /* scriptKindsByExtension */ [],
          /* conditions */ [],
          /* compilerOptions */ [],
          /* threads */ 1,
          { kind: LibsKind.Directory, value: bytesNear(setup.libDir) },
          /* progress */ null,
          setup.order,
          new PlanOptions(
            TaskSize.ByCost,
            setup.discardsFirstVisits,
            /* afterFileOnlyForCheckedFiles */ false,
            /* checksOnlyRequestedPaths */ false,
            /* reportsOnlyRequestedPaths */ false,
            /* timesFiles */ false,
            /* takesDefaultsOfTsc */ false,
            /* typeRootOfLastResort */ null,
            /* declarationsOfLastResort */ null,
            /* takesAotSourcesLast */ false,
            /* readsSourcesOfReferences */ false,
            /* usesProjectDirectoryAsCwd */ false,
            /* skipsFileDiagnostics */ false,
            /* staysInsidePackage */ false,
            /* requiresIncludingProject */ false,
            /* projectIsFallback */ false,
            /* rejectsBrokenConfigurations */ false,
            /* prefersProjectTypescriptLibs */ false,
            /* sharesEveryFile */ false,
            /* onlyGlobals */ false,
            /* memory */ 0,
          ),
          /* stopsLikeTsc */ false,
          /* usesTypescriptWording */ true,
          afterFile,
        ),
      );
      const began = nanoseconds(true);
      return checkProject(new VirtualAsHost(host), project, request, Report.default(), began);
    };
    // `compileFilesWithHost`: `preProgram` is only checked. `postProgram` emits first, and the
    // types and symbols are read from it.
    let trace: Pinned<Buf> | null = null;
    let report: Pinned<Report>;
    if (also === Also.Declarations) {
      // `result.DTS` is what `postProgram` emits.
      project.options.emitsFirst = true;
      project.options.traceResolution = false;
      report = check_(project, writeDts);
    } else {
      // `preCompilerOptions.TraceResolution = core.TSFalse`
      project.options.traceResolution = false;
      const pre = check_(project, null);
      // `compileFilesWithHost` creates two programs from it.
      const compiler = pinned(vecOf<[Pinned<Buf>, Json]>(reported.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])])));
      const bytess: Lasting<Bytes[]> = [letters("skipDefaultLibCheck"), letters("noErrorTruncation")];
      for (const name of [letters("skipDefaultLibCheck"), letters("noErrorTruncation")] as const) {
        // `CompileFiles`: a test's default options, unless it overrides them.
        if (!compiler.all().some(x => isSame(x[0].bytes(), name))) compiler.push([Buf.of(name), { kind: JsonKind.Bool, value: true }]);
      }
      let fromConfigFile: Pinned<Project> | null;
      if (configUnit !== null) {
        const path = absolute(configUnit.name, cwd);
        const over = (given: boolean): Pinned<Vec<[Pinned<Buf>, Json]>> =>
          vecOf<[Pinned<Buf>, Json]>(compiler.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])]));
        let kept: Pinned<Session> | null = null;
        try {
          try {
            const virtualAsHost: DynHost = new VirtualAsHost(host);
            const session = pinned(Session.new());
            kept = session;
            fromConfigFile = loadOverriding(virtualAsHost, session, bytesNear(path), over);
          } catch (e) {
            if (!(e instanceof ThrownVecConfigError)) throw e;
            fromConfigFile = null;
          }
        } finally {
          if (kept !== null) kept.drop();
        }
      } else {
        fromConfigFile = null;
      }
      const project2 =
        fromConfigFile ??
        pinned(
          withoutConfig(
            new VirtualAsHost(host),
            bytesNear(cwd),
            { kind: JsonKind.Object, value: compiler },
            vecOf(files.all().map(x => pinned(x.clone()))),
          ),
        );
      // `compileDeclarationFiles` passes on `ConfigFile` but not `Errors`.
      if (declarationFiles !== null) project2.errors.length = 0;
      project2.files.become(vecOf(files.all().map(x => pinned(x.clone()))));
      project2.options.files.become(vecOf(files.all().map(x => pinned(x.clone()))));
      // `NewProgram` gets options and file names, so there's no `ConfigFile` to explain a root
      // file with.
      project2.options.fileSpecs.length = 0;
      project2.options.includeSpecs.length = 0;
      project2.options.isDefaultIncludeSpec = false;
      const place = placeOf(settings.keys.all(), "capturesuggestions", strCmpOrd);
      const result = place instanceof ThrownUsizeAndUsize ? null : place;
      project2.options.capturesSuggestions =
        result !== null && eqIgnoreAsciiCase(bytesOf(settings.values.room[result[0]].room[result[1]]), bytesOf("true"));
      project2.options.emitsFirst = true;
      const tracesResolution = project2.options.traceResolution;
      const writeTypes: ((a: Checker, b: FileId) => void) | null =
        (also as Also) === Also.TypesAndSymbols
          ? (checker: Checker, file: FileId): void => {
              {
                using sections2 = sections.lock();
                const walkeds = sections2.unsynchronizedValue.all();
                let ones: One<[u32, Pinned<Records<Walked>>]> | null = null;
                for (let i = 0; i < walkeds.length; i++) {
                  if (walkeds[i][0] === file) {
                    ones = oneOf(walkeds, i);
                    break;
                  }
                }
                if (ones !== null) ones[0][1].length = 0;
                else sections2.unsynchronizedValue.push([file, new Records<Walked>()]);
              }
              const files = checker.p.files;
              const path = semaMessagesText(files.modules.room[file].module.module.path.pretty);
              // `GetSourceFile` of a path in `redirectFilesByPath` returns the retained copy of the
              // package, so the harness walks it once more, alongside that unit's text.
              const copies = pinned(new Vec<string>());
              if (contains(path, "/node_modules/")) {
                const bytess = files.redirectTargets.get_2(file);
                const sameFile: Lasting<Bytes[]> = bytess !== null ? bytess : [];
                for (const item of sameFile) copies.push(semaMessagesText(item));
              }
              // A later unit with the same name replaces the file. The harness walks the result of
              // `GetSourceFile` once for each of them, alongside that unit's text.
              const units = roots2.all();
              const units2 = others2.all();
              const count = units.length;
              const count2 = count + units2.length;
              for (let i = 0; i < count2; i++) {
                if (absolute((i < count ? units[i] : units2[i - count]).name, cwd) !== path) continue;
                const text2 = checkerHir(checker, file).text;
                const cow: Cow<Bytes, Pinned<Buf>> = text2.kind === CowKind.Borrowed
                  ? { kind: CowKind.Borrowed, value: text2.value }
                  : { kind: CowKind.Owned, value: pinned(Buf.of(text2.value.bytes())) };
                const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(cow)));
                const types = typesAtLocations(checker, file).all();
                const types2 = pinned(new Vec<[usize, Pinned<Buf>, string]>());
                for (const type2 of types) {
                  const f = (start: u32, end: u32, typeOrSymbol: string): [usize, Pinned<Buf>, string] | null => {
                    const end2 = Math.min(end, cowDeref_U8s(cow).length);
                    const all = cowDeref_U8s(cow);
                    if (!(start <= end2 && end2 <= all.length)) return null;
                    const sourceText = cut(all, start, end2);
                    const line = partitionPoint(starts.room, 0, starts.length, given => given <= start) - 1;
                    const sourceText2 = pinned(replaceInBytes(sourceText, letters("\r\n"), NOTHING));
                    const sourceText3 = pinned(replaceInBytes(sourceText2.bytes(), letters("\n"), NOTHING));
                    return [line, sourceText3, typeOrSymbol];
                  };
                  const buf = f(type2.start, type2.end, type2.typeText);
                  if (buf === null) continue;
                  types2.push(buf);
                }
                const symbols = symbolsAtLocations(checker, file).all();
                const vec = pinned(new Vec<[usize, Pinned<Buf>, string]>());
                for (const symbol2 of symbols) {
                  const f = (start: u32, end: u32, typeOrSymbol: string): [usize, Pinned<Buf>, string] | null => {
                    const end2 = Math.min(end, cowDeref_U8s(cow).length);
                    const all = cowDeref_U8s(cow);
                    if (!(start <= end2 && end2 <= all.length)) return null;
                    const sourceText = cut(all, start, end2);
                    const line = partitionPoint(starts.room, 0, starts.length, given => given <= start) - 1;
                    const sourceText2 = pinned(replaceInBytes(sourceText, letters("\r\n"), NOTHING));
                    const sourceText3 = pinned(replaceInBytes(sourceText2.bytes(), letters("\n"), NOTHING));
                    return [line, sourceText3, typeOrSymbol];
                  };
                  const buf = f(symbol2.start, symbol2.end, symbol2.symbolText);
                  if (buf === null) continue;
                  vec.push(buf);
                }
                const walked = pinned(new Walked(path, types2.moved(), vec.moved()));
                using sections2 = sections.lock();
                const walkeds = sections2.unsynchronizedValue.all();
                let ones: One<[u32, Pinned<Records<Walked>>]> | null = null;
                for (let i2 = 0; i2 < walkeds.length; i2++) {
                  if (walkeds[i2][0] === file) {
                    ones = oneOf(walkeds, i2);
                    break;
                  }
                }
                const section = ones!;
                section[0][1].push(walked);
              }
              for (const copy_ of copies.all()) {
                const text2 = checkerHir(checker, file).text;
                const cow: Cow<Bytes, Pinned<Buf>> = text2.kind === CowKind.Borrowed
                  ? { kind: CowKind.Borrowed, value: text2.value }
                  : { kind: CowKind.Owned, value: pinned(Buf.of(text2.value.bytes())) };
                const starts = pinned(computeEcmaLineStarts(cowDeref_U8s(cow)));
                const types = typesAtLocations(checker, file).all();
                const types2 = pinned(new Vec<[usize, Pinned<Buf>, string]>());
                for (const type2 of types) {
                  const f = (start: u32, end: u32, typeOrSymbol: string): [usize, Pinned<Buf>, string] | null => {
                    const end2 = Math.min(end, cowDeref_U8s(cow).length);
                    const all = cowDeref_U8s(cow);
                    if (!(start <= end2 && end2 <= all.length)) return null;
                    const sourceText = cut(all, start, end2);
                    const line = partitionPoint(starts.room, 0, starts.length, given => given <= start) - 1;
                    const sourceText2 = pinned(replaceInBytes(sourceText, letters("\r\n"), NOTHING));
                    const sourceText3 = pinned(replaceInBytes(sourceText2.bytes(), letters("\n"), NOTHING));
                    return [line, sourceText3, typeOrSymbol];
                  };
                  const buf = f(type2.start, type2.end, type2.typeText);
                  if (buf === null) continue;
                  types2.push(buf);
                }
                const symbols = symbolsAtLocations(checker, file).all();
                const vec = pinned(new Vec<[usize, Pinned<Buf>, string]>());
                for (const symbol2 of symbols) {
                  const f = (start: u32, end: u32, typeOrSymbol: string): [usize, Pinned<Buf>, string] | null => {
                    const end2 = Math.min(end, cowDeref_U8s(cow).length);
                    // A missing identifier has no text.
                    const all = cowDeref_U8s(cow);
                    if (!(start <= end2 && end2 <= all.length)) return null;
                    const sourceText = cut(all, start, end2);
                    const line = partitionPoint(starts.room, 0, starts.length, given => given <= start) - 1;
                    // `lineDelimiter.ReplaceAllString(result.sourceText, "")`
                    const sourceText2 = pinned(replaceInBytes(sourceText, letters("\r\n"), NOTHING));
                    const sourceText3 = pinned(replaceInBytes(sourceText2.bytes(), letters("\n"), NOTHING));
                    return [line, sourceText3, typeOrSymbol];
                  };
                  const buf = f(symbol2.start, symbol2.end, symbol2.symbolText);
                  if (buf === null) continue;
                  vec.push(buf);
                }
                const walked = pinned(new Walked(copy_, types2.moved(), vec.moved()));
                using sections2 = sections.lock();
                const walkeds = sections2.unsynchronizedValue.all();
                let ones: One<[u32, Pinned<Records<Walked>>]> | null = null;
                for (let i = 0; i < walkeds.length; i++) {
                  if (walkeds[i][0] === file) {
                    ones = oneOf(walkeds, i);
                    break;
                  }
                }
                const section = ones!;
                section[0][1].push(walked);
              }
            }
          : null;
      const post = check_(project2, writeTypes);
      if (tracesResolution) trace = sanitizeTrace(post.resolutionTrace.all(), isCaseSensitive);
      report = mergePreAndPostEmitErrors(pre, post);
    }
    const made = sections.lock();
    let sections2: Pinned<Vec<[FileId, Pinned<Records<Walked>>]>>;
    try {
      sections2 = pinned(made.unsynchronizedValue.taken());
    } finally {
      made.drop();
    }
    const walkeds = sections2.all();
    const records = pinned(new Records<Walked>());
    for (const part of walkeds) {
      for (const item of part[1].all()) records.push(item);
    }
    const walked = pinned(new Vec<[Pinned<Walked>, Pinned<Buf>]>());
    const units4 = roots2.all();
    const units5 = others2.all();
    for (const unit of units4) {
      const name = absolute(unit.name, cwd);
      // `program.GetSourceFile(f.UnitName) != nil`
      const walkeds = records.all();
      const at = positionFrom(0, walkeds.length, i => walkeds[i].name === name);
      if (at !== null) walked.push([records.remove(at), unit.content.clone()]);
    }
    for (const unit of units5) {
      const name = absolute(unit.name, cwd);
      const walkeds = records.all();
      const at = positionFrom(0, walkeds.length, i => walkeds[i].name === name);
      if (at !== null) walked.push([records.remove(at), unit.content.clone()]);
    }
    // `tsSources`
    const units6 = others2.all();
    const units7 = roots2.all();
    const sources = pinned(new Vec<Pinned<Buf>>());
    for (const item of units6) {
      const name = baseName(item.name);
      const nameRfind = rfind(name, "\\");
      const name2 = nameRfind !== null ? name.slice(nameRfind + 1) : name;
      sources.push(concat(letters("//// ["), bytesNear(name2), letters("]\r\n"), item.content.bytes()));
    }
    for (const item of units7) {
      const name = baseName(item.name);
      const nameRfind = rfind(name, "\\");
      const name2 = nameRfind !== null ? name.slice(nameRfind + 1) : name;
      sources.push(concat(letters("//// ["), bytesNear(name2), letters("]\r\n"), item.content.bytes()));
    }
    const dtsMade = dts.lock();
    let declarations: Pinned<Vec<[u32, boolean, Pinned<Buf>, Pinned<Buf>]>>;
    try {
      declarations = pinned(dtsMade.unsynchronizedValue.taken());
    } finally {
      dtsMade.drop();
    }
    // `HandleNoEmitOnError`
    if (noEmitOnError && report.diagnostics.length !== 0) declarations.length = 0;
    // `IsEmitBlocked`: `blockEmittingOfFile` is called with the file that these errors mention.
    const diagnostics = report.diagnostics.all();
    const blocked = pinned(new Vec<Bytes>());
    for (const diagnostic of diagnostics) {
      if (!((diagnostic.code as u32) === 5055 || (diagnostic.code as u32) === 5056)) continue;
      const iterator = split(diagnostic.text.bytes(), letters("'"));
      let bytes: Bytes | null = null;
      let count = 0;
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (!(count++ >= 1)) continue;
        bytes = next;
        break;
      }
      if (bytes === null) continue;
      blocked.push(bytes);
    }
    declarations.retain(([, , all]) => {
      return !blocked.all().some(other => isSame(other, all.bytes()));
    });
    // `newCompilationResult`: in the order of the inputs, then "any unhandled outputs, ordered by
    // unit name".
    sharedSortBy(declarations.all(), (a, b) => {
      const aIsFound = a[1];
      const x = b[1];
      if (aIsFound && x) return orderOf(a[0], b[0]);
      if (!aIsFound && !x) return orderOfBytes(a[2].bytes(), b[2].bytes());
      return bitOf(!aIsFound) - bitOf(aIsFound);
    });
    const declarationsBufs = declarations.all();
    const declarations2 = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
    declarations2.reserve(declarationsBufs.length);
    for (const declarationsBuf of declarationsBufs) declarations2.push([declarationsBuf[2], declarationsBuf[3]]);
    // `prepareDeclarationCompilationContext`
    const hasErrors = report.diagnostics.length !== 0;
    let units8: [Pinned<Vec<Unit>>, Pinned<Vec<Unit>>] | null;
    if (holds && !hasErrors && declarations2.length !== 0) {
      const made = commonSourceDirectory.value.lock();
      let buf: Pinned<Buf> | null;
      try {
        const old = made.unsynchronizedValue;
        made.unsynchronizedValue = null;
        buf = old;
      } finally {
        made.drop();
      }
      const common = buf;
      const lists: [Pinned<Vec<Unit>>, Pinned<Vec<Unit>>] = [pinned(new Vec<Unit>()), pinned(new Vec<Unit>())];
      const units: Lasting<Pinned<Vec<Unit>>[]> = [roots2, others2];
      for (let list = 0; list < 2; list++) {
        const units2 = units[list];
        // `addDtsFile`
        for (const unit of units2.all()) {
          const name = absolute(unit.name, cwd);
          if (isDeclarationFileName(bytesNear(name)) || name.endsWith(".json")) {
            at2(lists, list).push(new Unit(name, unit.content.clone()));
          } else {
            const all: Lasting<string[]> = [".ts", ".tsx", ".mts", ".cts"];
            const extensions = all;
            let some = extensions.some(x => name.endsWith(x));
            if (!some) {
              let holds = allowJs;
              if (holds) {
                const all: Lasting<string[]> = [".js", ".jsx", ".mjs", ".cjs"];
                holds = all.some(x => name.endsWith(x));
              }
              some = holds;
            }
            if (some) {
              const f = (name: string): [Pinned<Buf>, Pinned<Buf>] | null => {
                // `findResultCodeFile`
                const x = outDir.length === 0;
                let moved: Pinned<Buf>;
                if (common !== null && !x) {
                  const common2 = common as Pinned<Buf>;
                  const common3 = `${withoutTrailing(semaMessagesText(common2.bytes()), utf8Of(ch("/")))}/`;
                  // `EnsureTrailingDirectorySeparator`
                  const at = find(name, common3);
                  const rest = at !== null ? [name.slice(0, at), name.slice(at + common3.length)].join("") : name;
                  moved = join(outDir.bytes(), bytesNear(rest));
                } else {
                  moved = Buf.ofText(name);
                }
                const buf = outputDeclarationFileName(moved.bytes(), null);
                if (buf === null) return null;
                return declarations2.all().find(item => isSame(item[0].bytes(), buf.bytes())) ?? null;
              };
              const buf = f(name);
              if (buf !== null) {
                const [name, content] = buf;
                let holds: boolean = false;
                outer3: for (const part of [lists[0], lists[1]] as const) {
                  for (const item of part.all()) {
                    if (isText(name.bytes(), item.name)) {
                      holds = true;
                      break outer3;
                    }
                  }
                }
                if (!holds) {
                  const withoutMark = stripPrefix(content.bytes(), "\xef\xbb\xbf");
                  at2(lists, list).push(new Unit(semaMessagesText(name.bytes()), Buf.of(withoutMark ?? content.bytes())));
                }
              }
            }
          }
        }
      }
      const [inputs, otherFiles] = lists;
      units8 = [inputs, otherFiles];
    } else {
      units8 = null;
    }
    const units9: Lasting<Unit[]> = configUnit !== null ? [configUnit] : [];
    const units10 = roots2.all();
    const units11 = others2.all();
    const inputs = pinned(new Vec<[string, Pinned<Buf>]>());
    for (const item of units9) inputs.push([absolute(item.name, cwd), item.content.clone()]);
    for (const item of units10) inputs.push([absolute(item.name, cwd), item.content.clone()]);
    for (const item of units11) inputs.push([absolute(item.name, cwd), item.content.clone()]);
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const source of sources.all()) {
      if (!isFirst) buf.addShort(0xa0dn, 2);
      isFirst = false;
      buf.add(source.bytes());
    }
    const repeatsWithoutChecking = emitsDeclarations && !noCheck && !noEmit;
    const units12 = roots2.all();
    const units13 = others2.all();
    let hasNonDtsFiles: boolean = false;
    outer: {
      for (const item of units12) {
        if (!item.name.endsWith(".d.ts")) {
          hasNonDtsFiles = true;
          break outer;
        }
      }
      for (const item of units13) {
        if (!item.name.endsWith(".d.ts")) {
          hasNonDtsFiles = true;
          break outer;
        }
      }
    }
    return new Ran(
      report.moved(),
      inputs.moved(),
      walked.moved(),
      /* tsCode */ buf.moved(),
      declarations2.moved(),
      units8,
      repeatsWithoutChecking,
      hasNonDtsFiles,
      trace,
    );
  } finally {
    if (hostLives) host.dropSelf();
  }
}

/**
 * `--task-groupings --root=<directory> <name>..`: which files share a task depends on timing, so the report must not
 * depend on it. Checks each of `projects`, which are directories, under the first two entries of `TASK_GROUPINGS` and
 * one of the others, on one thread, so that a run is repeatable. Prints the reports that differ from the first entry's,
 * then how many tasks each entry took for how many files. Returns true if no report differs.
 */
function compareTaskGroupings(projects: Lasting<string[]>, libDir: string, threads: usize): boolean {
  const tasksAndFiles = GuardedBy3.new(filled(6, [0, 0]));
  const different = GuardedBy.new<Pinned<Vec<[usize, usize, string]>>, never>(new Vec<[usize, usize, string]>());
  const next = only<usize>(0);
  const end = Math.max(threads, 1);
  for (let i = 0; i < end; i++) {
    for (;;) {
      let i2: usize = next[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(next, 0, i2, i2 + 1);
        isDone = old === i2;
        i2 = old;
      }
      if (i2 >= projects.length) break;
      const project = projects[i2];
      let expected: Pinned<Buf> = new Buf();
      for (let nth = 0; nth < 6; nth++) {
        const grouping = TASK_GROUPINGS_AT_HAND[nth];
        if (nth > 1 && nth - 2 !== i2 % (6 - 2)) continue;
        const [, taskSize, order, discardsFirstVisits] = grouping;
        const request = pinned(
          new Request(
            /* cwd */ bytesNear(project),
            /* project */ null,
            /* listedProjects */ null,
            /* build */ false,
            /* errors */ [],
            /* paths */ [],
            /* areEntryPoints */ false,
            /* scriptKinds */ [],
            /* scriptKindsByExtension */ [],
            /* conditions */ [],
            /* compilerOptions */ [],
            /* threads */ 1,
            { kind: LibsKind.Directory, value: bytesNear(libDir) },
            /* progress */ null,
            order,
            new PlanOptions(
              taskSize,
              discardsFirstVisits,
              /* afterFileOnlyForCheckedFiles */ false,
              /* checksOnlyRequestedPaths */ false,
              /* reportsOnlyRequestedPaths */ false,
              /* timesFiles */ false,
              /* takesDefaultsOfTsc */ false,
              /* typeRootOfLastResort */ null,
              /* declarationsOfLastResort */ null,
              /* takesAotSourcesLast */ false,
              /* readsSourcesOfReferences */ false,
              /* usesProjectDirectoryAsCwd */ false,
              /* skipsFileDiagnostics */ false,
              /* staysInsidePackage */ false,
              /* requiresIncludingProject */ false,
              /* projectIsFallback */ false,
              /* rejectsBrokenConfigurations */ false,
              /* prefersProjectTypescriptLibs */ false,
              /* sharesEveryFile */ false,
              /* onlyGlobals */ false,
              /* memory */ 0,
            ),
            /* stopsLikeTsc */ true,
            /* usesTypescriptWording */ false,
            /* afterFile */ null,
          ),
        );
        const buf = checkThen(request, report => {
          const printed = pinned(new Buf());
          const style: Style = new Style(
            Layout.Plain,
            /* color */ false,
            /* cwd */ fromNative(bytesNear(project)).bytes(),
            report.isCaseSensitive,
            /* githubAnnotations */ false,
            /* width */ 0,
            /* showAll */ true,
          );
          writeDiagnostics(printed, report, style);
          return [printed, [report.tasksRun, report.filesChecked]];
        });
        const printed = buf[0];
        const tasks = buf[1][0];
        const files = buf[1][1];
        using made = tasksAndFiles.lock();
        made.unsynchronizedValue[nth] = [made.unsynchronizedValue[nth][0] + tasks, made.unsynchronizedValue[nth][1] + files];
        if (nth === 0) {
          expected = printed;
        } else if (!isSame(printed.bytes(), expected.bytes())) {
          const both = `${project} differs with ${grouping[0]}:\n${semaMessagesText(printed.bytes())}by cost:\n${semaMessagesText(expected.bytes())}`;
          using made = different.lock();
          made.unsynchronizedValue.push([i2, nth, both]);
        }
      }
    }
  }
  const made = different.lock();
  let different2: Pinned<Vec<[usize, usize, string]>>;
  try {
    different2 = pinned(made.unsynchronizedValue.taken());
  } finally {
    made.drop();
  }
  sharedSortUnstableByKey<[usize, usize, string], [usize, usize]>(different2.all(), it => [it[0], it[1]], usizeAndUsizeCmpOrd2);
  const all = different2.all();
  for (const [, , both] of all) writeLine(fdStdout(), both);
  {
    using made = tasksAndFiles.lock();
    for (let i = 0; i < 6; i++) {
      const item = made.unsynchronizedValue[i];
      const grouping = TASK_GROUPINGS_AT_HAND[i];
      const [tasks, files] = item;
      writeLine(fdStdout(), `${grouping[0]}: ${tasks} tasks, ${files} files`);
    }
  }
  return different2.length === 0;
}

/** Runs the tests of `suite`. */
function run(suite: Suite, setup: Pinned<Setup>): Vec<Outcome> {
  const tests = pinned(setup.testsUnder(suite.cases));
  // The configurations that have baselines, keyed by test.
  const configurations: Gc<Ref<Pinned<BTreeMap<string, Pinned<BTreeSet<string>>>>>> = new Ref<
    Pinned<BTreeMap<string, Pinned<BTreeSet<string>>>>
  >(new BTreeMap<string, Pinned<BTreeSet<string>>>(new Vec<Pinned<Vec<string>>>(), new Vec<Pinned<Vec<Pinned<BTreeSet<string>>>>>(), 0));
  for (const name of suite.names) {
    // A test name can contain dots, so the baseline kind is stripped from the end.
    const name2 = stripSuffixOfText(name, ".diff") ?? name;
    let found: string | null = null;
    for (const item of KINDS) {
      const rest = stripSuffixOfText(name2, item);
      if (rest !== null) {
        found = rest;
        break;
      }
    }
    const configured = found;
    if (configured === null) continue;
    const c = stripSuffixOfText(configured, utf8Of(ch(")")));
    const x: [string, usize | null] | null = c !== null ? [c, rfind(c, "(")] : null;
    let stem: string;
    let configuration: string;
    if (x !== null && x[1] !== null) {
      const inner = x[0];
      const open = x[1];
      stem = inner.slice(0, open);
      configuration = inner.slice(open + 1);
    } else {
      stem = configured;
      configuration = "";
    }
    const place = placeOf(configurations.value.keys.all(), stem, strCmpOrd);
    new Entry<string, Pinned<BTreeSet<string>>>(configurations.value, place, stem)
      .orInsertWith(() => {
        return BTreeSet.default2();
      })
      .insert(configuration, strCmpOrd);
  }
  const outcomes = GuardedBy.new<Pinned<Vec<Outcome>>, never>(new Vec<Outcome>());
  // Tasks are checked on this thread, so it needs the same stack size as a thread in
  // Bun's pool.
  const next = only<usize>(0);
  const end = Math.max(setup.threads, 1);
  for (let i = 0; i < end; i++) {
    for (;;) {
      let i2: usize = next[0];
      let isDone = false;
      while (!isDone) {
        const old = Relaxed.compareExchange(next, 0, i2, i2 + 1);
        isDone = old === i2;
        i2 = old;
      }
      if (i2 >= tests.length) break;
      const path = tests.room[i2];
      const base = baseName(path);
      // Its larger file commits before its end. The recheck finds those comparisons answered and
      // explains one error differently.
      const differsIfRechecked = base === "complexRecursiveCollections.ts";
      const holds =
        SKIPPED.includes(base) || (setup.discardsFirstVisits && differsIfRechecked) || (setup.only !== null && !contains(path, setup.only));
      if (holds || i2 % Math.max(setup.every, 1) !== setup.first) continue;
      const stem = (stripSuffixOfText(base, ".tsx") ?? stripSuffixOfText(base, ".ts"))!;
      const code = pinned(decode(cowDeref_U8s(setup.read(path)!)));
      const settings = pinned(settingsOf(code.bytes()));
      const all = pinned(vecOf(vecOf([""]).all()));
      sortPart(all.room, 0, all.length, (x, y) => orderOfTexts(x, y));
      all.dedup((x, y) => x === y);
      const set = pinned(new BTreeSet<string>(new Vec<Pinned<Vec<string>>>(), all.length));
      for (const it of all.all()) {
        const end = set.all.length;
        put(set.all, [end, 0], it);
      }
      const place = placeOf(configurations.value.keys.all(), stem, strCmpOrd);
      const result: [usize, usize] | null = place instanceof ThrownUsizeAndUsize ? null : place;
      let known: Pinned<BTreeSet<string>>;
      let hasBaselines: boolean;
      if (result !== null) {
        const configurationsKnown = configurations.value.values.room[result[0]].room[result[1]];
        known = configurationsKnown;
        hasBaselines = true;
      } else {
        known = set;
        hasBaselines = false;
      }
      const iterator: Pinned<SetIter<string>> = known.iter();
      for (;;) {
        const x = iterator.value.from[0];
        const iteratorX = iterator.value.to[0];
        const x2 = iterator.value.from[1];
        const x3 = iterator.value.to[1];
        if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
        const [part, at] = iterator.value.from;
        iterator.value.from = mapAfter(iterator.value.all, iterator.value.from);
        const configuration: string | null = iterator.value.all[part].room[at];
        if (configuration === null) break;
        const settings2 = pinned(settings.clone());
        let rest: string | null = configuration;
        const next = (): string | null => {
          const text2 = rest;
          if (text2 === null) return null;
          const found = find(text2, ",");
          rest = found !== null ? text2.slice(found + ",".length) : null;
          return text2.slice(0, found ?? text2.length);
        };
        const varied = pinned(new Vec<[string, string]>());
        for (let pair = next(); pair !== null; pair = next()) {
          const at = find(pair, "=");
          if (at === null) continue;
          varied.push([pair.slice(0, at), pair.slice(at + 1)]);
        }
        const iterMut = pinned(settings2.iterMut());
        for (let next: [string, Aim<string>] | null = iterMut.next(); next !== null; next = iterMut.next()) {
          const [name, value] = next;
          const result: [string, string] | null = varied.all().find(item => item[0] === name) ?? null;
          if (result !== null) {
            const chosen = result[1];
            aim<string>(value, chosen);
          } else {
            aim<string>(value, singleOptionValue(name, aimed(value)));
          }
        }
        const configured = configuration === "" ? stem : `${stem}(${configuration})`;
        const name = `${suite.name}/${configured}`;
        const also = setup.typesAndSymbols ? Also.TypesAndSymbols : Also.Nothing;
        let ran: Pinned<Ran> | null | ThrownBoxDynAny;
        try {
          const declarationFiles: [Pinned<Vec<Unit>>, Pinned<Vec<Unit>>] | null = null as [Pinned<Vec<Unit>>, Pinned<Vec<Unit>>] | null;
          ran = runOne(setup, path, code.bytes(), settings2, hasBaselines, also, declarationFiles);
        } catch (e) {
          if (!(e instanceof ThrownBoxDynAny)) throw e;
          ran = e;
        }
        // `tests/cases/compiler/a.ts`
        const pathRfind = rfind(path, "/tests/cases/");
        const header = pathRfind !== null ? path.slice(pathRfind + 1) : path.slice(0);
        const others = pinned(new Vec<[Kind, string | null]>());
        const compare = (kind: Kind, ours: Bytes, expected: Bytes): [Kind, string | null] => {
          const difference = firstDifference(ours, expected);
          const out = setup.out;
          if (out !== null && difference !== null) {
            const dir = `${out}/${suite.name}`;
            const path = `${dir}/${configured}.${kindExtension(kind)}`;
            writeDebugFile(path, ours);
            writeDebugFile(`${path}.expected`, expected);
          }
          return [kind, difference];
        };
        // `verifyTypesAndSymbols`
        if (setup.typesAndSymbols) {
          const option = "notypesandsymbols";
          const place = placeOf(settings2.keys.all(), option, strCmpOrd);
          const result: [usize, usize] | null = place instanceof ThrownUsizeAndUsize ? null : place;
          if (!(result !== null && eqIgnoreAsciiCase(bytesOf(settings2.values.room[result[0]].room[result[1]]), bytesOf("true")))) {
            if (!(ran instanceof ThrownBoxDynAny) && ran !== null) {
              // `typeWriterWalker.hadErrorBaseline`: the error type is only
              // printed with its intrinsic name in a test without errors.
              const name = ran.report.diagnostics.length === 0 ? "error" : "any";
              const walkeds = ran.walked.all();
              const walked = pinned(new Vec<[Pinned<Walked>, Pinned<Buf>]>());
              walked.reserve(walkeds.length);
              for (const [walked2, content] of walkeds) {
                const bufs = walked2.types.all();
                const name2 = walked2.name;
                const vec = pinned(new Vec<[usize, Pinned<Buf>, string]>());
                vec.reserve(bufs.length);
                for (const buf of bufs) {
                  const it: [usize, Pinned<Buf>, string] = [buf[0], pinned(buf[1].clone()), buf[2]];
                  let it2: [usize, Pinned<Buf>, string] = it;
                  if (it2[2] === ERROR_TYPE_TEXT) it2 = [it2[0], it2[1], name];
                  vec.push(it2);
                }
                const walked3 = pinned(
                  new Walked(name2, vec.moved(), vecOf(walked2.symbols.all().map(x => [x[0], pinned(x[1].clone()), x[2]]))),
                );
                walked.push([walked3, content.clone()]);
              }
              for (const kind of [Kind.Types, Kind.Symbols] as const) {
                const ours = pinned(typeOrSymbolBaseline(header, walked.all(), kind === Kind.Symbols, setup.libDir));
                const read = setup.read(`${suite.baselines}/${configured}.${kindExtension(kind)}`);
                const expected: Cow<Bytes, Pinned<Buf>> = read ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
                others.push(compare(kind, ours.bytes(), cowDeref_U8s(expected)));
              }
            } else if (!(!(ran instanceof ThrownBoxDynAny) && ran === null)) {
              for (const kind of [Kind.Types, Kind.Symbols] as const) others.push([kind, "panicked"]);
            }
          }
        }
        // `verifyModuleResolution`
        if (setup.traces && !(ran instanceof ThrownBoxDynAny) && ran !== null) {
          const ours = ran.trace;
          if (ours !== null) {
            const read = setup.read(`${suite.baselines}/${configured}.${kindExtension(Kind.Traces)}`);
            const expected: Cow<Bytes, Pinned<Buf>> = read ?? cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault);
            others.push(compare(Kind.Traces, ours.bytes(), cowDeref_U8s(expected)));
          }
        }
        // `len(result.Diagnostics) > 0`
        const holds = !(ran instanceof ThrownBoxDynAny) && ran !== null && ran.report.diagnostics.length === 0;
        const hasErrors = !holds;
        // `verifyJavaScriptOutput`
        if (setup.declarations && !SKIPPED_EMIT.includes(base)) {
          let ran: Pinned<Ran> | null | ThrownBoxDynAny;
          try {
            const declarationFiles: [Pinned<Vec<Unit>>, Pinned<Vec<Unit>>] | null = null as [Pinned<Vec<Unit>>, Pinned<Vec<Unit>>] | null;
            ran = runOne(setup, path, code.bytes(), settings2, hasBaselines, Also.Declarations, declarationFiles);
          } catch (e) {
            if (!(e instanceof ThrownBoxDynAny)) throw e;
            ran = e;
          }
          done3: {
            if (!(ran instanceof ThrownBoxDynAny) && ran !== null) {
              const ran2 = ran as Pinned<Ran>;
              if (ran2.hasNonDtsFiles) {
                const tsCode = pinned(concat(letters("//// ["), bytesNear(header), letters("] ////\r\n\r\n"), ran2.tsCode.bytes()));
                const ours = pinned(new Buf());
                if (ran2.declarations.length !== 0) {
                  ours.addShort(0xa0d0a0dn, 4);
                  for (const [name, text] of ran2.declarations.all()) {
                    // `fileOutput`
                    const option = "fullemitpaths";
                    const place = placeOf(settings2.keys.all(), option, strCmpOrd);
                    const result: [usize, usize] | null = place instanceof ThrownUsizeAndUsize ? null : place;
                    const x =
                      result !== null && eqIgnoreAsciiCase(bytesOf(settings2.values.room[result[0]].room[result[1]]), bytesOf("true"));
                    const name2: Pinned<Buf> = x
                      ? withoutPrefixesInBytes(cowDeref_U8s(displayedPath(name.bytes())), setup.libDir)
                      : Buf.of(pinned(new RSplit(new Split<u8, Bytes>(name.bytes(), given => given === ch("/"), false))).value.nextBack()!);
                    const buffer = pinned(concat(letters("//// ["), name2.bytes(), letters("]\r\n"), text.bytes()));
                    for (const item of buffer.bytes()) ours.push(item);
                  }
                }
                // `compileDeclarationFiles`
                const files = ran2.declarationFiles;
                if (files !== null && !hasErrors) {
                  let ran: Pinned<Ran> | null | ThrownBoxDynAny;
                  try {
                    const declarationFiles = files as [Pinned<Vec<Unit>>, Pinned<Vec<Unit>>] | null;
                    ran = runOne(setup, path, code.bytes(), settings2, hasBaselines, Also.Nothing, declarationFiles);
                  } catch (e) {
                    if (!(e instanceof ThrownBoxDynAny)) throw e;
                    ran = e;
                  }
                  if (!(ran instanceof ThrownBoxDynAny) && ran !== null) {
                    if (ran.report.diagnostics.length !== 0) {
                      const errors = pinned(render(ran.report.diagnostics.all(), ran.inputs.all(), setup.libDir, false));
                      ours.addText("\r\n\r\n//// [DtsFileErrors]\r\n\r\n\r\n");
                      const buffer = pinned(replaceInBytes(errors.bytes(), letters("\n"), letters("\r\n")));
                      ours.add(buffer.bytes());
                    }
                  }
                }
                // `compareResultFileSets(&withoutChecking.DTS, &result.DTS)`
                const withoutChecking = pinned(settings2.clone());
                withoutChecking.insert("nocheck", "true", strCmpOrd);
                if (ran2.repeatsWithoutChecking) {
                  let ran: Pinned<Ran> | null | ThrownBoxDynAny;
                  try {
                    const declarationFiles: [Pinned<Vec<Unit>>, Pinned<Vec<Unit>>] | null = null as
                      [Pinned<Vec<Unit>>, Pinned<Vec<Unit>>] | null;
                    ran = runOne(setup, path, code.bytes(), withoutChecking, hasBaselines, Also.Declarations, declarationFiles);
                  } catch (e) {
                    if (!(e instanceof ThrownBoxDynAny)) throw e;
                    ran = e;
                  }
                  if (!(ran instanceof ThrownBoxDynAny) && ran !== null) {
                    for (const doc of ran.declarations.all()) {
                      const original: [Pinned<Buf>, Pinned<Buf>] | null =
                        ran2.declarations.all().find(item => isSame(item[0].bytes(), doc[0].bytes())) ?? null;
                      let what: Bytes;
                      if (original === null) {
                        what = letters(" missing from original emit, but present in noCheck emit\r\n");
                      } else if (original !== null && !isSame(original[1].bytes(), doc[1].bytes())) {
                        what = letters(" differs from original emit in noCheck emit\r\n");
                      } else {
                        continue;
                      }
                      const name = displayedPath(doc[0].bytes());
                      const name2 = pinned(withoutPrefixesInBytes(cowDeref_U8s(name), setup.libDir));
                      ours.add(concat(letters("\r\n\r\n!!!! File "), name2.bytes(), what).bytes());
                      const [docName, text] = doc;
                      const option = "fullemitpaths";
                      const place = placeOf(settings2.keys.all(), option, strCmpOrd);
                      const result: [usize, usize] | null = place instanceof ThrownUsizeAndUsize ? null : place;
                      const x =
                        result !== null && eqIgnoreAsciiCase(bytesOf(settings2.values.room[result[0]].room[result[1]]), bytesOf("true"));
                      const name3: Pinned<Buf> = x
                        ? withoutPrefixesInBytes(cowDeref_U8s(displayedPath(docName.bytes())), setup.libDir)
                        : Buf.of(
                            pinned(new RSplit(new Split<u8, Bytes>(docName.bytes(), given => given === ch("/"), false))).value.nextBack()!,
                          );
                      const buffer = pinned(concat(letters("//// ["), name3.bytes(), letters("]\r\n"), text.bytes()));
                      ours.add(buffer.bytes());
                    }
                  }
                }
                const expected = setup.read(`${suite.baselines}/${configured}.${kindExtension(Kind.Declarations)}`);
                let kind: [Kind, string | null];
                if (expected === null) {
                  // `baseline.NoContent`
                  kind = compare(Kind.Declarations, ours.bytes(), NOTHING);
                } else {
                  const expected2 = declarationsPart(cowDeref_U8s(expected), tsCode.bytes());
                  if (expected2 !== null) kind = compare(Kind.Declarations, ours.bytes(), expected2);
                  else kind = compare(Kind.Declarations, tsCode.bytes(), cowDeref_U8s(expected));
                }
                others.push(kind);
                break done3;
              }
            }
            if (!!(ran instanceof ThrownBoxDynAny)) others.push([Kind.Declarations, "panicked"]);
          }
        }
        let outcome: Outcome;
        if (ran instanceof ThrownBoxDynAny) {
          outcome = new Outcome(name, Level.Broken, /* note */ "panicked", others);
        } else {
          if (ran === null) continue;
          if (ran === null) unreachable();
          const report = pinned(ran.report.moved());
          const inputs = pinned(ran.inputs.moved());
          const cow = setup.read(`${suite.baselines}/${configured}.errors.txt`);
          const x: string | null = cow !== null ? replace(semaMessagesText(cowDeref_U8s(cow)), "\r\n", "\n") : null;
          const expected = x ?? "";
          let ours: string;
          if (report.diagnostics.length === 0) {
            ours = "";
          } else {
            const result = placeOf(settings2.keys.all(), "pretty", strCmpOrd);
            const result2: [usize, usize] | null = result instanceof ThrownUsizeAndUsize ? null : result;
            ours = semaMessagesText(
              render(
                report.diagnostics.all(),
                inputs.all(),
                setup.libDir,
                result2 !== null && eqIgnoreAsciiCase(bytesOf(settings2.values.room[result2[0]].room[result2[1]]), bytesOf("true")),
              ).bytes(),
            );
          }
          const level = levelOf(ours, expected);
          const out = setup.out;
          if (out !== null && level !== Level.All) {
            const dir = `${out}/${suite.name}`;
            const path = `${dir}/${configured}.errors.txt`;
            writeDebugFile(path, bytesNear(ours));
          }
          let note: string;
          if (level === Level.Differs) {
            const a = pinned(heads(topOf(ours)));
            const b = pinned(heads(topOf(expected)));
            const x = a.all();
            const y = b.all();
            const vec = pinned(new Vec<string>());
            for (const item of x) {
              if (y.includes(item)) continue;
              const rfind2 = rfind(item, " ");
              vec.push(rfind2 !== null ? item.slice(rfind2 + 1) : item.slice(0));
            }
            const join = vec.all().join(",");
            const x2 = b.all();
            const y2 = a.all();
            const vec2 = pinned(new Vec<string>());
            for (const item of x2) {
              if (y2.includes(item)) continue;
              const rfind2 = rfind(item, " ");
              vec2.push(rfind2 !== null ? item.slice(rfind2 + 1) : item.slice(0));
            }
            note = `false:${join} missed:${vec2.all().join(",")}`;
          } else {
            note = "";
          }
          outcome = new Outcome(name, level, note, others);
        }
        using made = outcomes.lock();
        made.unsynchronizedValue.push(outcome);
      }
    }
  }
  const made = outcomes.lock();
  let outcomes2: Pinned<Vec<Outcome>>;
  try {
    outcomes2 = pinned(made.unsynchronizedValue.taken());
  } finally {
    made.drop();
  }
  sharedSortBy(outcomes2.all(), (a, b) => orderOfTexts(a.name, b.name));
  return outcomes2.moved();
}

const KINDS: Lasting<string[]> = [".errors.txt", ".sourcemap.txt", ".trace.json", ".js.map", ".symbols", ".types", ".js"];

/**
 * `[--bundle=file] --lib=<dir> --testlib=<dir> [--only=substring] [--every=n [--first=i]] [--threads=n] [--report=file]
 * [--out=dir] [--types-and-symbols] [--declarations] [--traces]
 * <name>=<tests>=<baselines>=<file with the names of all the baselines> ..`
 *
 * With `--bundle`, the directories and the file with the names are paths inside the bundle.
 *
 * Prints how many tests match their `.errors.txt` baseline and how closely, how many match each of
 * the other compared baselines, and the first ones that don't. Returns true if all match byte for
 * byte.
 */
export function runFromCommandLine(args: Lasting<Bytes[]>): boolean {
  const args2 = mappedList<Bytes, string>(args, item => semaMessagesText(item));
  if (args2.all().some(x => x === "--task-groupings")) {
    const name = "lib";
    const all = args2.all();
    let found: string | null = null;
    for (const item of all) {
      const rest = stripPrefixOfText(item, `--${name}=`);
      if (rest !== null) {
        found = rest;
        break;
      }
    }
    const libDir = found;
    const name2 = "root";
    const all2 = args2.all();
    let root: string | null = null;
    for (const item of all2) {
      const rest = stripPrefixOfText(item, `--${name2}=`);
      if (rest !== null) {
        root = rest;
        break;
      }
    }
    if (!(libDir !== null && root !== null)) {
      writeLine(fdStderr(), "--lib and --root are required");
      return false;
    }
    const all3 = args2.all();
    const projects = pinned(new Vec<string>());
    for (const item of all3) {
      if (item.startsWith("--")) continue;
      projects.push(`${root}/${item}`);
    }
    const name3 = "threads";
    const all4 = args2.all();
    let only: string | null = null;
    for (const item of all4) {
      const rest = stripPrefixOfText(item, `--${name3}=`);
      if (rest !== null) {
        only = rest;
        break;
      }
    }
    const x2 = only !== null ? parseUsize(only, 10) : null;
    return compareTaskGroupings(projects.all(), libDir, x2 ?? 8);
  }
  const name = "lib";
  const all: Lasting<string[]> = args2.all();
  let found: string | null = null;
  for (const item of all) {
    const rest = stripPrefixOfText(item, `--${name}=`);
    if (rest !== null) {
      found = rest;
      break;
    }
  }
  const libDir = found;
  const name2 = "testlib";
  const all2 = args2.all();
  let root: string | null = null;
  for (const item of all2) {
    const rest = stripPrefixOfText(item, `--${name2}=`);
    if (rest !== null) {
      root = rest;
      break;
    }
  }
  if (!(libDir !== null && root !== null)) {
    writeLine(fdStderr(), "--lib and --testlib are required");
    return false;
  }
  const name3 = "only";
  const all3 = args2.all();
  let only: string | null = null;
  for (const item of all3) {
    const rest = stripPrefixOfText(item, `--${name3}=`);
    if (rest !== null) {
      only = rest;
      break;
    }
  }
  const name4 = "out";
  const all4 = args2.all();
  let out: string | null = null;
  for (const item of all4) {
    const rest = stripPrefixOfText(item, `--${name4}=`);
    if (rest !== null) {
      out = rest;
      break;
    }
  }
  // Declared before everything that reads from it, so it's dropped last.
  const name5 = "bundle";
  const all5 = args2.all();
  let path: string | null = null;
  for (const item of all5) {
    const rest = stripPrefixOfText(item, `--${name5}=`);
    if (rest !== null) {
      path = rest;
      break;
    }
  }
  let bundle: OwnedBundle | null;
  if (path === null) {
    bundle = null;
  } else {
    const bundle2 = OwnedBundle.read(path);
    if (bundle2 !== null) {
      bundle = bundle2;
    } else {
      writeLine(fdStderr(), `cannot read ${path}`);
      return false;
    }
  }
  const bundle2 = bundle !== null ? bundle.bundle!.value : null;
  const x = only;
  const x2 = out;
  const typesAndSymbols = args2.all().some(x => x === "--types-and-symbols");
  const declarations = args2.all().some(x => x === "--declarations");
  const traces = args2.all().some(x => x === "--traces");
  const discardsFirstVisits = args2.all().some(x => x === "--discard-first-visits");
  const order = args2.all().some(x => x === "--last-file-first") ? 0xffffffff : 1;
  const name6 = "threads";
  const all6 = args2.all();
  let found6: string | null = null;
  for (const item of all6) {
    const rest = stripPrefixOfText(item, `--${name6}=`);
    if (rest !== null) {
      found6 = rest;
      break;
    }
  }
  const result = found6;
  const x3 = result !== null ? parseUsize(result, 10) : null;
  const threads = x3 ?? 8;
  const name7 = "every";
  const all7 = args2.all();
  let found7: string | null = null;
  for (const item of all7) {
    const rest = stripPrefixOfText(item, `--${name7}=`);
    if (rest !== null) {
      found7 = rest;
      break;
    }
  }
  const x4 = found7 !== null ? parseUsize(found7, 10) : null;
  const every = x4 ?? 1;
  const name8 = "first";
  const all8 = args2.all();
  let found8: string | null = null;
  for (const item of all8) {
    const rest = stripPrefixOfText(item, `--${name8}=`);
    if (rest !== null) {
      found8 = rest;
      break;
    }
  }
  const x5 = found8 !== null ? parseUsize(found8, 10) : null;
  const setup = pinned(
    new Setup(
      bundle2,
      libDir,
      /* testLib */ root,
      /* only */ x,
      /* out */ x2,
      typesAndSymbols,
      declarations,
      traces,
      discardsFirstVisits,
      order,
      threads,
      every,
      x5 ?? 0,
    ),
  );
  const vec = pinned(new Vec<Outcome>());
  for (const spec of args2.all()) {
    if (spec.startsWith("--")) continue;
    let rest: string | null = spec;
    const next = (): string | null => {
      const text2 = rest;
      if (text2 === null) return null;
      const found = find(text2, "=");
      rest = found !== null ? text2.slice(found + "=".length) : null;
      return text2.slice(0, found ?? text2.length);
    };
    const vec2 = pinned(new Vec<string>());
    for (let item = next(); item !== null; item = next()) vec2.push(item);
    if (vec2.length !== 4) {
      writeLine(fdStderr(), `not <name>=<tests>=<baselines>=<names>: ${spec}`);
      return false;
    }
    const name = vec2.room[0];
    const cases = vec2.room[1];
    const baselines = vec2.room[2];
    const names = vec2.room[3];
    const listed = setup.read(names);
    if (listed === null) {
      writeLine(fdStderr(), `cannot read ${names}`);
      return false;
    }
    const text2 = semaMessagesText(cowDeref_U8s(listed));
    let all: Lasting<string[]> | null;
    if (text2 !== "") {
      let rest: string | null = (stripSuffixOfText(text2, utf8Of(10)) ?? text2) as string | null;
      const next = (): string | null => {
        const text2 = rest;
        if (text2 === null) return null;
        const found = find(text2, "\n");
        rest = found !== null ? text2.slice(found + "\n".length) : null;
        return text2.slice(0, found ?? text2.length);
      };
      const vec = pinned(new Vec<string>());
      for (let item = next(); item !== null; item = next()) vec.push(item);
      all = vec.all();
    } else {
      all = null;
    }
    const all2: Lasting<Lasting<string[]>[]> = all !== null ? [all] : [];
    const names2 = pinned(new Vec<string>());
    for (const part of all2) {
      for (const item of part) names2.push(stripSuffixOfText(item, utf8Of(13)) ?? item);
    }
    const suite: Suite = new Suite(name, cases, baselines, names2.all());
    vec.add(run(suite, setup).all());
  }
  writeLine(fdStdout(), `${vec.length} tests (each configuration counts)`);
  const levels: Lasting<[Level, string][]> = [
    [Level.Codes, "the same error codes at the same positions"],
    [Level.Words, "and the same message text"],
    [Level.Spans, "and the same spans: everything but the related information"],
  ];
  for (const [level, what] of levels) {
    const outcomes = vec.all();
    let count = 0;
    for (const outcome of outcomes) {
      if (!(levelCmp(outcome.level, level) >= 0)) continue;
      count++;
    }
    const to = fdStdout();
    const how = Formatter.with(671088672, 6, null);
    const how2 = Formatter.with(939524128, 6, 2);
    writeLine(
      to,
      `${how.number(String(count))} ${how2.number(shownFloat64(((count as number) * 100) / (Math.max(vec.length, 1) as number), how2.precision))}%  ${what}`,
    );
  }
  const outcomes = vec.all();
  let count = 0;
  for (const outcome of outcomes) {
    if (!(levelCmp(outcome.level, Level.All) >= 0)) continue;
    count++;
  }
  const to = fdStdout();
  const how = Formatter.with(671088672, 6, null);
  const how2 = Formatter.with(939524128, 6, 2);
  writeLine(
    to,
    `${how.number(String(count))} ${how2.number(shownFloat64(((count as number) * 100) / (Math.max(vec.length, 1) as number), how2.precision))}%  of ${vec.length} Errors, byte for byte`,
  );
  const vecOutcomes = vec.all();
  const failed = pinned(new Vec<Outcome>());
  for (const vecOutcome of vecOutcomes) {
    if (!(levelCmp(vecOutcome.level, Level.All) < 0)) continue;
    failed.push(vecOutcome);
  }
  sharedSortUnstableBy(failed.all(), (a, b) => orderOfTexts(a.name, b.name));
  const failedOutcomes = failed.all();
  const count2 = Math.min(failedOutcomes.length, 50);
  for (let i = 0; i < count2; i++) {
    const outcome = failedOutcomes[i];
    writeLine(fdStdout(), `FAIL Errors ${outcome.name} ${formatted(f => levelFmt(outcome.level, f))} ${outcome.note}`);
  }
  let othersAllMatch: boolean = true;
  const kinds: Lasting<Kind[]> = [KIND_ALL[0], KIND_ALL[1], KIND_ALL[2], KIND_ALL[3]];
  for (const kind of kinds) {
    const outcomes = vec.all();
    const compared = pinned(new Vec<[Outcome, string | null]>());
    for (const outcome of outcomes) {
      const f = (o: Outcome): [Outcome, string | null] | null => {
        const kinds = o.others.all();
        let kind2: [Kind, string | null] | null = null;
        for (const kind3 of kinds) {
          if (kind3[0] === kind) {
            kind2 = kind3;
            break;
          }
        }
        if (kind2 === null) return null;
        return [o, kind2[1]];
      };
      const outcomeF = f(outcome);
      if (outcomeF === null) continue;
      compared.push(outcomeF);
    }
    if (compared.length === 0) continue;
    const comparedOutcomes = compared.all();
    let count = 0;
    for (const comparedOutcome of comparedOutcomes) {
      if (comparedOutcome[1] !== null) continue;
      count++;
    }
    othersAllMatch &&= count === compared.length;
    const to = fdStdout();
    const how = Formatter.with(671088672, 6, null);
    const how2 = Formatter.with(939524128, 6, 2);
    writeLine(
      to,
      `${how.number(String(count))} ${how2.number(shownFloat64(((count as number) * 100) / (compared.length as number), how2.precision))}%  of ${compared.length} ${formatted(f => kindFmt(kind, f))}, byte for byte`,
    );
    const outcomes2 = compared.all();
    let count2 = 0;
    for (const item of outcomes2) {
      if (count2 >= 50) break;
      const f = (it: [Outcome, string | null]): [Outcome, string] | null => {
        const x = it[1];
        if (x === null) return null;
        return [it[0], x];
      };
      const f2 = f(item);
      if (f2 === null) continue;
      count2++;
      const [outcome, difference] = f2;
      writeLine(fdStdout(), `FAIL ${formatted(f => kindFmt(kind, f))} ${outcome.name} ${difference}`);
    }
  }
  const name9 = "report";
  const all9 = args2.all();
  let found9: string | null = null;
  for (const item of all9) {
    const rest = stripPrefixOfText(item, `--${name9}=`);
    if (rest !== null) {
      found9 = rest;
      break;
    }
  }
  const path2 = found9;
  if (path2 !== null) {
    const outcomes = vec.all();
    const lines = pinned(new Vec<string>());
    lines.reserve(outcomes.length);
    for (const outcome of outcomes) {
      const kinds = outcome.others.all();
      const differs = pinned(new Vec<string>());
      for (const kind of kinds) {
        if (kind[1] === null) continue;
        differs.push(`${formatted(f => kindFmt(kind[0], f))}`);
      }
      lines.push(`${formatted(f => levelFmt(outcome.level, f))}\t${outcome.name}\t${outcome.note}\t${differs.all().join(",")}`);
    }
    const result = failureOf(() => writeFile(path2, bytesNear(lines.all().join("\n") + "\n")), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const error = result.error;
      writeLine(fdStderr(), `cannot write ${path2}: ${formatted(f => systemErrnoFmt(error.getErrno(), f))}`);
      return false;
    }
  }
  return vec.length !== 0 && failed.length === 0 && othersAllMatch;
}
