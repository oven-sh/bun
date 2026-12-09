"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { Buf, stripPrefix, stripPrefixBytes, textOf, trimAsciiEnd, trimAsciiStart, utf8Of, zeros } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  endsWith,
  endsWithText,
  isAsciiLetter,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, isSomeAnd, orderOf, unfailing, unreachable } from "../../../rust/core.ts";
import {
  Formatter,
  displayed,
  eqIgnoreAsciiCase,
  formatted,
  numberFract,
  orderOfOptions,
  saturatingAddUsize,
  u32OfFloat,
} from "../../../rust/formatting.ts";
import { asUtf8, commonPrefixLength, isAscii } from "../../../rust/highway.ts";
import { i64OfFloat, maxI64, minI64, u64OfFloat, usizeOf } from "../../../rust/integers.ts";
import { type Aim, aim, aimed, boxed } from "../../../rust/pointers.ts";
import { absent } from "../../../rust/system.ts";
import { Vec, mappedList, only, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { Relaxed, bitOf, ch, i64, int, latin1, letters, subarray, u64, wrapI64, wrapU64 } from "dough";
import {
  type Failure,
  FailureKind,
  ThrownErrorFailure,
  failureFmt,
  failureFrom,
  failureFromErrorProblem,
  failureFromTarErrorError,
} from "../../archive/error.ts";
import { Verdict, destinationFolded, destinationOf, resolved } from "../../archive/extract/destination.ts";
import { tarball } from "../../archive/extract/tar.ts";
import { displayPath, openMemory } from "../../archive/index.ts";
import {
  FilePath,
  FileRange,
  type Input,
  InputKind,
  type InputView,
  type Location,
  LocationKind,
  ViewKind,
  inputCopyTo,
  inputView,
  viewInMemory,
  viewReadUpTo,
  viewSize,
} from "../../archive/input.ts";
import {
  NewFile,
  type Origin,
  OriginKind,
  type Recipe,
  RecipeKind,
  USUAL_PERMISSIONS,
  getGzipOfRecipe,
  getValueOfRecipe,
  isDirectory,
  toFile,
  toVec,
} from "../../archive/pack.ts";
import { type ReadFile, ReadOptions, countFiles, extract, isEmbedded, readFiles } from "../../archive/zip/read.ts";
import { Settings } from "../../archive/zip/write.ts";
import { jsonFormatterUTF8OptionsDefault, quote, size as bunCoreFmtSize } from "../../bun-core/fmt.ts";
import { type JsError, ThrownJsError, handleOom_RefPtrWebcoreTypesStoreStoreRuntimeErrorError } from "../../bun-core/global.ts";
import { prettyBufFmt, strIntoPrettyBuf } from "../../bun-core/output.ts";
import { containsChar, isValidUtf8, split } from "../../bun-core/string/immutable.ts";
import { CoreString, type Utf8Bytes, Utf8BytesKind, utf8BytesSlice } from "../../bun-core/string/index.ts";
import {
  type Fd,
  FileKind,
  IFBLK,
  IFCHR,
  IFDIR,
  IFIFO,
  IFLNK,
  IFREG,
  ISLNK,
  ISREG,
  fdCwd,
  milliTimestamp,
  zStrFromSliceWithNul,
  zStrIsEmpty,
} from "../../bun-core/util.ts";
import {
  ERROR_CODE_ENCODING_INVALID_ENCODED_DATA,
  ERROR_CODE_ENCODING_NOT_SUPPORTED,
  ERROR_CODE_INVALID_ARG_VALUE,
  ERROR_CODE_INVALID_STATE,
  ERROR_CODE_ZIP_ARCHIVE_TOO_LARGE,
  ERROR_CODE_ZIP_ENTRY_CORRUPT,
  ERROR_CODE_ZIP_ENTRY_TOO_LARGE,
  ERROR_CODE_ZIP_INVALID_ARCHIVE,
  ERROR_CODE_ZIP_INVALID_PASSWORD,
  ERROR_CODE_ZIP_MISSING_PASSWORD,
  ERROR_CODE_ZIP_UNSUPPORTED_FEATURE,
} from "../../codegen/error-code.generated.ts";
import {
  type ReadTarOptions,
  ReadTarSkip,
  type WriteTarFile,
  type WriteTarOptions,
  jsArchiveFromJs,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { trySortSliceUnstableBy } from "../../collections/index-sort.ts";
import { VecU8AsAsRef } from "../../common/behind.ts";
import {
  dropArchiveTask,
  dropContents,
  dropInputInput,
  dropLocated,
  dropPathLike,
  dropTmpfileZStrDir,
  dropWebcoreTypesBlob,
} from "../../common/members.ts";
import { ThrownBindgenError, ThrownDecodeUtf16Error } from "../../common/records.ts";
import { INIT_TABLE, READ_TAR_TABLE } from "../../common/tables.ts";
import { ownDrop_3 } from "../../common/traits.ts";
import { ErrorKind as DeflateErrorErrorKind, ThrownDeflateErrorError } from "../../deflate/error.ts";
import { SYSTEM_ERRNO_EOPNOTSUPP, SystemErrno, ThrownSystemErrno } from "../../errno/linux-errno.ts";
import type { ContextId } from "../../event-loop/concurrent-task.ts";
import { Prepared } from "../../glob/index.ts";
import type { ArrayBuffer } from "../../jsc/array-buffer.ts";
import { jsHeapCreateBuffer, jsHeapError, jsScopeJsThread } from "../../jsc/bindgen.ts";
import { stringToJs } from "../../jsc/bun-string-jsc.ts";
import { type JscFormatter, Tag } from "../../jsc/console-object.ts";
import { type WrapperGuard, errorToJs as jscErrorToJs, errorToSystemError, indented } from "../../jsc/index.ts";
import { type JsThread, jsGlobalObjectJsThread } from "../../jsc/job.ts";
import {
  jsGlobalObjectCreateErrorInstance,
  jsGlobalObjectCreateOutOfMemoryError,
  jsGlobalObjectErr,
  jsGlobalObjectGregorianDateTimeToMs,
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowValue,
} from "../../jsc/jsglobal-object.ts";
import { jsMapCreate, jsMapFromJs, jsMapSet } from "../../jsc/jsmap.ts";
import { Strong as JspromiseStrong } from "../../jsc/jspromise.ts";
import { PropertyIteratorOptions } from "../../jsc/jsproperty-iterator.ts";
import {
  JSTYPE_Array,
  JSTYPE_CompiledObject,
  JSTYPE_ModuleNamespaceObject,
  JSTYPE_NumberObject,
  JSTYPE_ProxyObject,
} from "../../jsc/jstype.ts";
import {
  jsValueAsClassRef,
  jsValueGet2,
  jsValueGetBooleanStrict,
  jsValueGetIndex,
  jsValueGetLength,
  jsValueGetNumber,
  jsValueGetProxyTarget,
  jsValueGetTruthy,
  jsValueHasOwnPropertyValue,
  jsValueIsObject,
  jsValueIsString,
  jsValueToInt64,
  jsValueToUtf8,
} from "../../jsc/jsvalue.ts";
import { PathOrFileDescriptorKind, pathLikeOwned, pathLikeSlice } from "../../jsc/node-path.ts";
import { Strong as JscStrongStrong } from "../../jsc/strong.ts";
import { Blob, DataKind, MAX_SIZE, Store } from "../../jsc/webcore-types.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { DecodeUtf16 } from "../../model/core/char/decode.ts";
import { AsRef } from "../../model/core/convert.ts";
import { cloneUtf8 } from "../../model/core/string.ts";
import { fastRandom } from "../../model/core/util.ts";
import { crc32 } from "../../model/highway/checksums.ts";
import { Bun__Bindgen__Archive__create } from "../../model/jsc/bindgen/made.ts";
import { type JobArchiveTask, type Running, jobSchedule } from "../../model/jsc/job.ts";
import { bunVm, utcOffsetSecondsInZone } from "../../model/jsc/js-global-object.ts";
import { JSPropertyIterator } from "../../model/jsc/js-property-iterator.ts";
import { JSVALUE_UNDEFINED, JSVALUE_ZERO, JSValue } from "../../model/jsc/js-value.ts";
import { scriptExecutionContextId } from "../../model/jsc/script-execution-context.ts";
import { virtualMachineContextOf } from "../../model/jsc/virtual-machine.ts";
import { createWithBytesAndAllocator, intoJs, readBytesToHandler } from "../../model/jsc/webcore-types.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { noteOpenedForWrite } from "../../model/runtime/node/fs.ts";
import { writeFileWithSourceDestination } from "../../model/runtime/webcore/blob.ts";
import { LazyLock } from "../../model/std/sync/lazy-lock.ts";
import { borrow } from "../../model/sys/file.ts";
import { compressToVec } from "../../model/zlib/one-shot.ts";
import { FileSystem, basename, dirname, isFullyQualified, root, withoutNtPrefix } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { isSep } from "../../paths/portable.ts";
import { BackRef2, type RefPtr } from "../../ptr/index.ts";
import { dropArchiveOperation } from "./members.ts";
import { ErrorKind as RuntimeErrorErrorKind, type RuntimeErrorError, ThrownRuntimeErrorError } from "../error.ts";
import { DEFAULT_PERMISSION } from "../node/node-fs.ts";
import { validNoNullBytes } from "../node/types.ts";
import { type ReadBytesResult, ReadBytesResultKind, WriteFileOptions, blobInMemoryView, creatingParents } from "../webcore/blob.ts";
import { storeInitFile } from "../webcore/blob/store.ts";
import { Symlinks, openDir } from "../../sys/beneath.ts";
import type { Dir } from "../../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File as SysFileFile, MaybeOwnedFileKind } from "../../sys/file.ts";
import {
  CREAT,
  EXCL,
  O_CLOEXEC,
  RDWR,
  TAG_read,
  TRUNC,
  Tmpfile,
  WRONLY,
  copyFile,
  fchmod,
  fstat,
  ftruncate,
  lstatat_Dir,
  stat as sysStat,
  unlinkat_Dir,
} from "../../sys/index.ts";
import { toUtf16 } from "../../tar/compose.ts";
import { Decoder, MemoryDecoder } from "../../tar/decoder.ts";
import { ErrorKind as TarErrorErrorKind, type TarErrorError, ThrownTarErrorError, errorFmt } from "../../tar/error.ts";
import { EncoderVecU8, startsLikeHeader } from "../../tar/gzip.ts";
import { Charset, Dialect, type Event, EventKind, Options as TarReaderOptions } from "../../tar/reader.ts";
import { File as TarWriterFile, Names, Writer, WriterFn, namesForHost, writerData, writerHeader } from "../../tar/writer.ts";
import { type Compression, CompressionKind } from "../../zip/compress.ts";
import { Kind, ProblemKind, ThrownErrorProblem, type ZipErrorError, problemKind } from "../../zip/error.ts";
import { DosTime, type Modified as ZipTimeModified, ModifiedKind as ZipTimeModifiedKind } from "../../zip/time.ts";
import { Container } from "../../zlib/deflate/index.ts";
import { LEVEL_DEFAULT, LEVEL_MAX, type Level, newLevel } from "../../zlib/one-shot/index.ts";
import { DEFAULT_LEVEL } from "../../zstd/encoder/parameters.ts";
import { Legacy } from "../../../text/legacy.ts";
import { parseUnsigned } from "../../../rust/numbers.ts";
import { WINDOWS_1252, codePageDecode, codePageWithNumber } from "../../ahead.ts";

class ArchiveBlobBytesAsAsRef extends AsRef {
  constructor(readonly it: Blob) {
    super();
  }

  asRef(): Bytes {
    return blobBytesAsRef(this.it);
  }
}

class ArchiveSpanAsAsRef extends AsRef {
  constructor(readonly it: Gc<Ref<Span>>) {
    super();
  }

  asRef(): Bytes {
    return this.it.value.asRef();
  }
}

class PasswordAsAsRef extends AsRef {
  constructor(readonly it: Pinned<Buf>) {
    super();
  }

  asRef(): Bytes {
    return passwordAsRef(this.it);
  }
}

function getFilesOfContents(contentss: Contents): Lasting<Pinned<NewFile>[]> {
  switch (contentss.kind) {
    case ContentsKind.Loose:
      return contentss.files;
    default:
      unreachable();
  }
}

function getGzipOfContents(contents: Contents): u8 | null {
  switch (contents.kind) {
    case ContentsKind.Packed:
      return contents.gzip;
    default:
      unreachable();
  }
}

function getKnownOfContents(contents: Contents): Known {
  switch (contents.kind) {
    case ContentsKind.Packed:
      return contents.known;
    default:
      unreachable();
  }
}

function getRecipeOfContents(contents: Contents): Recipe {
  switch (contents.kind) {
    case ContentsKind.Loose:
      return contents.recipe;
    default:
      unreachable();
  }
}

function withFilesOfContents(contentss: Contents, value: Lasting<Pinned<NewFile>[]>): Contents {
  switch (contentss.kind) {
    case ContentsKind.Loose:
      return { kind: ContentsKind.Loose, files: value, recipe: contentss.recipe };
    default:
      unreachable();
  }
}

function withGzipOfContents(contents: Contents, value: u8 | null): Contents {
  switch (contents.kind) {
    case ContentsKind.Packed:
      return {
        kind: ContentsKind.Packed,
        data: contents.data,
        known: contents.known,
        gzip: value,
        reading: contents.reading,
        isDrained: contents.isDrained,
      };
    default:
      unreachable();
  }
}

function withKnownOfContents(contents: Contents, value: Known): Contents {
  switch (contents.kind) {
    case ContentsKind.Packed:
      return {
        kind: ContentsKind.Packed,
        data: contents.data,
        known: value,
        gzip: contents.gzip,
        reading: contents.reading,
        isDrained: contents.isDrained,
      };
    default:
      unreachable();
  }
}

function withRecipeOfContents(contents: Contents, value: Recipe): Contents {
  switch (contents.kind) {
    case ContentsKind.Loose:
      return { kind: ContentsKind.Loose, files: contents.files, recipe: value };
    default:
      unreachable();
  }
}

const enum Format {
  Tar,
  Zip,
}

export const enum KnownKind {
  Nothing,
  /** The `format` option, which the bytes have yet to live up to. */
  Claimed,
  Certain,
}
export type Known =
  | { readonly kind: KnownKind.Nothing }
  | { readonly kind: KnownKind.Claimed; readonly value: Format }
  | { readonly kind: KnownKind.Certain; readonly value: Format };

function knownFormat(self: Known): Format | null {
  "use inline";
  if (self.kind === KnownKind.Nothing) return null;
  return self.value;
}

export const enum ContentsKind {
  Packed,
  /** Packed each time they are asked for, on other threads. */
  Loose,
}
export type Contents =
  | {
      readonly kind: ContentsKind.Packed;
      readonly data: Pinned<Located>;
      readonly known: Known;
      readonly gzip: Level | null;
      readonly reading: Pinned<Reading>;
      readonly isDrained: Lasting<boolean[]>;
    }
  | { readonly kind: ContentsKind.Loose; readonly files: Lasting<Pinned<NewFile>[]>; readonly recipe: Recipe };

function contentsClone(self: Contents): Contents {
  if (self.kind === ContentsKind.Packed) {
    const { data, known, gzip, reading, isDrained } = self;
    const blob = data.blob.dupe();
    const onDisk = data.onDisk;
    return {
      kind: ContentsKind.Packed,
      data: pinned(new Located(blob, onDisk !== null ? onDisk.clone() : null)),
      known,
      gzip,
      reading: pinned(reading.clone()),
      isDrained,
    };
  }
  const files = self.files;
  return { kind: ContentsKind.Loose, files, recipe: self.recipe };
}

export class Archive {
  constructor(readonly contents: Contents) {}

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__Archive__create(global, structure);
  }

  static fromJs(value: JSValue): WrapperGuard<Archive> | null {
    "use inline";
    return jsArchiveFromJs(value);
  }

  /** The archive, unless something has to be done or found out first. */
  asReadyBlob(): Blob | null {
    const contents = this.contents;
    if (
      contents.kind === ContentsKind.Packed &&
      (contents.known.kind === KnownKind.Nothing || contents.known.kind === KnownKind.Certain) &&
      contents.gzip === null
    ) {
      const data = contents.data;
      if (!data.blob.needsToReadFile()) return data.blob;
    }
    return null;
  }

  /** Pretty-print for console.log */
  writeFormat<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    formatter: Pinned<JscFormatter>,
    writer: Aim<string>,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): void {
    const fmtErr = (): RuntimeErrorError => ({ kind: RuntimeErrorErrorKind.FormatError });
    const [size, files] = measure(this.contents);
    if (files === null) {
      aim<string>(writer, aimed<string>(writer) + "Archive {}");
      return;
    }
    let x: true | null;
    if (size !== null) {
      aim<string>(writer, aimed<string>(writer) + `Archive (${displayed(bunCoreFmtSize(size, jsonFormatterUTF8OptionsDefault()))}) {\n`);
      x = true;
    } else {
      aim<string>(writer, aimed<string>(writer) + "Archive {\n");
      x = true;
    }
    if (x === null) throw new ThrownRuntimeErrorError(fmtErr());
    {
      using formatter2 = indented(formatter);
      if (formatter2.value.consoleFormatterWriteIndent(writer) === null) throw new ThrownRuntimeErrorError(fmtErr());
      aim<string>(
        writer,
        aimed<string>(writer) + formatted(f => prettyBufFmt(pinned(strIntoPrettyBuf("<r>files<d>:<r> ", enableAnsiColors)), f)),
      );
      try {
        formatter2.value.printAs(Tag.Double, writer, JSValue.jsNumber(files), JSTYPE_NumberObject, enableAnsiColors);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        throw new ThrownRuntimeErrorError({ kind: RuntimeErrorErrorKind.JSError });
      }
    }
    aim<string>(writer, aimed<string>(writer) + "\n");
    if (formatter.consoleFormatterWriteIndent(writer) === null) throw new ThrownRuntimeErrorError(fmtErr());
    aim<string>(writer, aimed<string>(writer) + "}");
    formatter.consoleFormatterResetLine();
  }

  /** `new Archive(data, options?)`. `data` is an archive, or an object with what goes into one. */
  static withConstructor(data: JSValue, options: JSValue): Archive {
    const options2 = Options.fromJs(options);
    const expected = "an object, Blob, TypedArray, or ArrayBuffer";
    const contents = contentsFromJs(data, options2, expected);
    let contentsLives = true;
    try {
      contentsEstimatedSize(contents);
      contentsLives = false;
      return new Archive(contents);
    } finally {
      if (contentsLives) dropContents(contents);
    }
  }

  /** `Archive.write(path, data, options?)`. `options` override the compression of an `Archive` given as `data`. */
  static write(path: JSValue, data: JSValue, options: JSValue): JSValue {
    const cx = jsScopeJsThread();
    if (!jsValueIsString(path))
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Archive.write: first argument must be a string path"));
    const path2 = pathFromJs(path);
    const options2 = Options.fromJs(options);
    options2.reading.refuse();
    const archive = jsValueAsClassRef<Archive, typeof Archive>(data, Archive);
    let contents: Contents;
    if (archive !== null) {
      contents = contentsWithOptions(archive.native.contents, options2);
    } else {
      if (
        path2.length >= 4 &&
        eqIgnoreAsciiCase(path2.subarray(path2.length - 4), letters(".zip")) &&
        options2.compress !== Method.Gzip &&
        !data.isBlob() &&
        data.asArrayBuffer() === null
      ) {
        if (options2.format === null) options2.format = Format.Zip as Format | null;
      }
      const expected = "an object, Blob, TypedArray, ArrayBuffer, or Archive";
      contents = contentsFromJs(data, options2, expected);
    }
    return Task.start(cx, contents, { kind: OperationKind.Write, path: path2 }, null);
  }

  /** `Bun.write(destination, archive, options?)` */
  writeToBlob(cx: JsThread, destination: Blob, options: WriteFileOptions): JSValue {
    "use noinline";
    let destinationLives = true;
    try {
      const extraOptions = options.extraOptions;
      const ofS = extraOptions !== null && destination.isS3() ? extraOptions : null;
      if (ofS !== null) absent("bun_runtime::webcore::__s3_credentials_jsc::copy_options");
      const ofS32: JSValue | null = null as JSValue | null;
      destinationLives = false;
      const destination2 = Located.new(destination);
      let destination2Lives = true;
      try {
        destination2.pin();
        destination2Lives = false;
        const operation: Operation = {
          kind: OperationKind.WriteToBlob,
          destination: destination2,
          mkdirp: options.mkdirpIfNotExists,
          mode: options.mode,
        };
        let operationLives = true;
        try {
          const ofS33 = ofS32 !== null ? JscStrongStrong.create(ofS32) : null;
          const contents = contentsClone(this.contents);
          operationLives = false;
          return Task.start(cx, contents, operation, ofS33);
        } finally {
          if (operationLives) dropArchiveOperation(operation);
        }
      } finally {
        if (destination2Lives) dropLocated(destination2);
      }
    } finally {
      if (destinationLives) dropWebcoreTypesBlob(destination);
    }
    unreachable();
  }

  /**
   * Instance method: archive.extract(path, options?)
   * Extracts the archive to the given path
   * Options:
   *   - glob: string | string[] - Only extract files matching the glob pattern(s). Supports negative patterns with "!".
   *   - mtime: boolean - Whether to restore modification times. The default is true.
   * Returns Promise<number> with count of extracted files
   */
  extract(path: JSValue, options: JSValue): JSValue {
    const cx = jsScopeJsThread();
    if (!jsValueIsString(path)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Archive.extract requires a path argument"));
    const path2 = pathFromJs(path);
    let globs: Pinned<Vec<GlobPattern>> | null = null;
    let restoresTimes: boolean = true;
    if (!options.isUndefinedOrNull()) {
      if (!jsValueIsObject(options))
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Archive.extract: second argument must be an options object"));
      const globVal = jsValueGetTruthy(options, "glob");
      if (globVal !== null) globs = parsePatternArg(globVal, letters("Archive.extract"), letters("glob"));
      restoresTimes = jsValueGetBooleanStrict(options, "mtime") ?? true;
    }
    const operation: Operation = { kind: OperationKind.Extract, path: path2, globs, restoresTimes };
    return this.start(cx, operation);
  }

  /**
   * Instance method: archive.blob()
   * Returns Promise<Blob> with the archive data (compressed if gzip was set in options)
   */
  blob(): JSValue {
    return this.start(jsScopeJsThread(), { kind: OperationKind.Blob });
  }

  /**
   * Instance method: archive.bytes()
   * Returns Promise<Uint8Array> with the archive data (compressed if gzip was set in options)
   */
  bytes(): JSValue {
    return this.start(jsScopeJsThread(), { kind: OperationKind.Bytes });
  }

  /**
   * Instance method: archive.files(glob?)
   * Returns Promise<Map<string, File>> with archive file contents
   */
  files(glob: JSValue): JSValue {
    const cx = jsScopeJsThread();
    let globs: Pinned<Vec<GlobPattern>> | null = null;
    if (!glob.isUndefinedOrNull()) globs = parsePatternArg(glob, letters("Archive.files"), letters("glob"));
    return this.start(cx, { kind: OperationKind.Files, globs });
  }

  start(cx: JsThread, operation: Operation): JSValue {
    "use noinline";
    let operationLives = true;
    try {
      const contents = contentsClone(this.contents);
      operationLives = false;
      return Task.start(cx, contents, operation, null);
    } finally {
      if (operationLives) dropArchiveOperation(operation);
    }
  }
}

/** The range of its store that `blob` covers, without its name and type. Free to cross threads. */
function contentsOf(blob: Blob): Blob | null {
  const store = blob.getStore();
  if (store === null) return null;
  const contents = Blob.initWithStore(store.clone_2(Store.rcAssertValid, Store.rcRef));
  contents.offset = blob.offset;
  contents.size = blob.size;
  return contents;
}

function blobBytesAsRef(self: Blob): Bytes {
  return self.sharedView();
}

function fileRange(blob: Blob): Pinned<FileRange> | null {
  const store = blob.getStore();
  if (store === null) return null;
  const data = store.value.data;
  if (data.kind !== DataKind.File) return null;
  const file = data.value;
  const pathlike = file.pathlike;
  const location: Location =
    pathlike.kind === PathOrFileDescriptorKind.Path
      ? { kind: LocationKind.Path, value: FilePath.new(pathLikeSlice(pathlike.value)) }
      : { kind: LocationKind.Fd, value: pathlike.value };
  return new FileRange(location, blob.offset, blob.size);
}

export class Located implements Value {
  constructor(
    public blob: Blob,
    public onDisk: Pinned<FileRange> | null,
  ) {}

  become(this: Pinned<Located>, other: Located): void {
    this.blob.become(other.blob);
    this.onDisk = other.onDisk;
  }

  static new(blob: Blob): Pinned<Located> {
    "use inline";
    let blobLives = true;
    try {
      const onDisk = fileRange(blob);
      blobLives = false;
      return new Located(blob, onDisk);
    } finally {
      if (blobLives) dropWebcoreTypesBlob(blob);
    }
  }

  pin(this: Pinned<Located>): void {
    "use inline";
    const onDisk = this.onDisk;
    const count = bitOf(onDisk !== null);
    for (let i = 0; i < count; i++) onDisk!.pin();
  }

  path(this: Pinned<Located>): Pinned<FilePath> | null {
    const onDisk = this.onDisk;
    if (onDisk === null) return null;
    return onDisk.path();
  }

  /** For what resolves the path anew. */
  toBlob(this: Pinned<Located>): Blob {
    const blob = this.blob.dupe();
    let blobLives = true;
    try {
      const path2 = this.path();
      const path = path2 !== null ? path2.leftBehind() : null;
      if (path !== null) {
        const path2 = pathLikeOwned(Buf.of(withoutNtPrefix(path)));
        let path2Lives = true;
        try {
          let store: Pinned<RefPtr<Pinned<Store>>> | ThrownRuntimeErrorError;
          try {
            path2Lives = false;
            store = storeInitFile({ kind: PathOrFileDescriptorKind.Path, value: path2 }, null);
          } catch (e) {
            if (!(e instanceof ThrownRuntimeErrorError)) throw e;
            store = e;
          }
          const value = handleOom_RefPtrWebcoreTypesStoreStoreRuntimeErrorError(store);
          const old = blob.store;
          blob.store = value;
          if (old !== null) old.drop(Store);
        } finally {
          if (path2Lives) dropPathLike(path2);
        }
      }
      blobLives = false;
      return blob;
    } finally {
      if (blobLives) dropWebcoreTypesBlob(blob);
    }
  }
}

function tryToVec(bytes: Bytes): Buf {
  "use inline";
  const copy_ = pinned(new Buf());
  copy_.reserveExactly(bytes.length);
  copy_.add(bytes);
  return copy_.moved();
}

/** The size of the archive and the number of files in it, as far as they can be told without I/O. */
function measure(contents: Contents): [usize | null, usize | null] {
  "use noinline";
  if (contents.kind === ContentsKind.Loose) {
    const files = contents.files;
    let count = 0;
    for (const file of files) {
      if (isDirectory(file.name)) continue;
      count++;
    }
    return [null, count];
  }
  const { data: data2, known: known2 } = contents;
  const data3 = blobInMemoryView(data2.blob);
  if (data3 === null) return [null, null];
  const input: InputView = { kind: ViewKind.Memory, value: data3 };
  const result = caught(() => knownFormat(known2) ?? detect(input), ThrownErrorFailure);
  let count: usize;
  if (!(result instanceof ThrownErrorFailure) && result === Format.Tar) {
    count = countFilesInTar(data3);
  } else if (!(result instanceof ThrownErrorFailure) && result === Format.Zip) {
    try {
      count = countFiles(input);
    } catch (e) {
      if (!(e instanceof ThrownErrorFailure)) throw e;
      count = 0;
    }
  } else {
    count = 0;
  }
  return [data3.length, count];
}

function countFilesInTar(data: Bytes): usize {
  const reader = openMemory(data, Dialect.General);
  if (!!(reader instanceof ThrownTarErrorError)) return 0;
  let count: usize = 0;
  for (;;) {
    const nextEntry = reader.nextEntry();
    if (!(!(nextEntry instanceof ThrownTarErrorError) && nextEntry !== null)) break;
    if (nextEntry.kind() === FileKind.File) count++;
  }
  return count;
}

/** A zip archive can start with anything, so it is what remains. */
function detect(input: InputView): Format {
  const buffer = pinned(new Buf());
  let skipped: u64 = 0n;
  // The reader of tarballs passes over blocks of zeros.
  let len = u64(TAR_BLOCK_LEN);
  for (;;) {
    // A file with holes is as long as it likes.
    if (skipped >= 0x40000000n && viewInMemory(input) === null) {
      throw new ThrownErrorFailure(failureFromTarErrorError({ kind: TarErrorErrorKind.UnrecognizedFormat }));
    }
    const blocks = viewReadUpTo(input, skipped, len, buffer);
    const count = Math.trunc((blocks.length + TAR_BLOCK_LEN - 1) / TAR_BLOCK_LEN);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const block = blocks.subarray(i * TAR_BLOCK_LEN, Math.min(i * TAR_BLOCK_LEN + TAR_BLOCK_LEN, blocks.length));
      if (!isSame(block, zeros(512))) break;
      count2++;
    }
    const zeros2 = u64(count2 * TAR_BLOCK_LEN);
    if (zeros2 === 0n) break;
    skipped = wrapU64(skipped + zeros2);
    len = 128n * u64(TAR_BLOCK_LEN);
  }
  const first = viewReadUpTo(input, skipped, u64(TAR_BLOCK_LEN), buffer);
  const startsLikeZip = startsWithText(first, "PK\u0003\u0004");
  const result = openMemory(first, Dialect.General);
  let unrecognized: TarErrorError;
  done: {
    if (result instanceof ThrownTarErrorError && result.error.kind === TarErrorErrorKind.UnrecognizedFormat) {
      const error: TarErrorError = result.error;
      if (!startsLikeHeader(first)) {
        unrecognized = error;
        break done;
      }
    }
    if (startsLikeZip) throw new ThrownErrorFailure({ kind: FailureKind.TarOrZip });
    return Format.Tar;
  }
  let isEmbedded2: boolean | ThrownErrorFailure;
  if (startsLikeZip) {
    isEmbedded2 = false;
  } else {
    const result = caught(() => isEmbedded(input), ThrownErrorFailure);
    isEmbedded2 = result;
  }
  // One that is embedded can be the last file of a damaged tarball.
  if (!(isEmbedded2 instanceof ThrownErrorFailure) && !isEmbedded2 && skipped !== 0n) {
    // Zeros end a tarball.
    throw new ThrownErrorFailure({ kind: FailureKind.TarOrZip });
  }
  if (!(isEmbedded2 instanceof ThrownErrorFailure) && !isEmbedded2) return Format.Zip;
  if (
    ((!(isEmbedded2 instanceof ThrownErrorFailure) && isEmbedded2) ||
      (isEmbedded2 instanceof ThrownErrorFailure && isEmbedded2.error.kind === FailureKind.Zip)) &&
    skipped !== 0n
  )
    return Format.Tar;
  if (!(isEmbedded2 instanceof ThrownErrorFailure) && isEmbedded2) throw new ThrownErrorFailure(failureFromTarErrorError(unrecognized));
  if (isEmbedded2 instanceof ThrownErrorFailure && isEmbedded2.error.kind === FailureKind.Zip) {
    const error = isEmbedded2.error.value;
    if (error.problem.kind === ProblemKind.NoEnd) throw new ThrownErrorFailure(failureFromTarErrorError(unrecognized));
  }
  if (!(isEmbedded2 instanceof ThrownErrorFailure)) unreachable();
  const error = isEmbedded2.error;
  throw new ThrownErrorFailure(error);
}

const TAR_BLOCK_LEN: usize = 0x200;

const enum Method {
  Gzip,
  Deflate,
  Store,
  Zstd,
  Other,
}

const enum NameEncodingKind {
  Dos,
  Web,
}
type NameEncoding =
  { readonly kind: NameEncodingKind.Dos; readonly value: Lasting<u32[]> } | { readonly kind: NameEncodingKind.Web; readonly value: string };

const OF_WINDOWS: Lasting<[u16, string][]> = [
  [874, "windows-874"],
  [932, "shift_jis"],
  [936, "gbk"],
  [949, "euc-kr"],
  [950, "big5"],
];
const UTF8_LABELS = ["utf-8", "utf8", "unicode-1-1-utf-8", "unicode11utf8", "unicode20utf8", "x-unicode20utf8"];

/** Those of `TextDecoder` in which ASCII is itself, and all that Windows writes names in. */
function nameEncodingFromLabel(label: Bytes): NameEncoding | null {
  const trimmed = trimAsciiEnd(trimAsciiStart(label));
  if (trimmed.length === 0 || trimmed.some(byte => byte >= 128)) return null;
  const name = latin1(trimmed).toLowerCase();
  const number = (prefix: string): u16 | null => {
    if (name.length !== prefix.length + 3 || !name.startsWith(prefix)) return null;
    const found = parseUnsigned(trimmed.subarray(prefix.length), 10);
    return found !== null ? int(found & 0xffffn) : null;
  };
  const numberOfWindows = number("cp");
  const ofPage = numberOfWindows ?? number("ibm");
  const page = ofPage !== null ? codePageWithNumber(ofPage) : null;
  if (page !== null) return { kind: NameEncodingKind.Dos, value: page };
  for (const [given, known] of OF_WINDOWS) if (given === numberOfWindows) return { kind: NameEncodingKind.Web, value: known };
  if (UTF8_LABELS.includes(name)) return { kind: NameEncodingKind.Web, value: "utf-8" };
  const known = Legacy.of(name);
  if (known === null || known.name === "iso-2022-jp") return null;
  // What has no name there is ISO 8859-1, under the labels that the web gives to another one.
  return known.name === "" ? { kind: NameEncodingKind.Dos, value: WINDOWS_1252 } : { kind: NameEncodingKind.Web, value: known.name };
}

function nameEncodingDecode(self: NameEncoding, name: Bytes, out: Pinned<Buf>): void {
  if (self.kind === NameEncodingKind.Dos) {
    const page = self.value;
    codePageDecode(page, name, out);
    return;
  }
  if (self.value === "utf-8") {
    if (!isValidUtf8(name)) throw new ThrownErrorProblem({ kind: ProblemKind.OtherEncoding });
    out.add(name);
    return;
  }
  const decoded = Legacy.of(self.value)!.decode(name, true, true);
  if (decoded === null) throw new ThrownErrorProblem({ kind: ProblemKind.OtherEncoding });
  out.add(new TextEncoder().encode(decoded));
}

function passwordAsRef(self: Pinned<Buf>): Bytes {
  return self.bytes();
}

/** What a zip archive does not tell. */
class Reading implements Value {
  constructor(
    public password: AsRef | null,
    public encoding: NameEncoding | null,
  ) {}

  moved(): Reading {
    return new Reading(this.password, this.encoding);
  }

  clone(this: Pinned<Reading>): Reading {
    return new Reading(this.password, this.encoding);
  }

  static default(): Pinned<Reading> {
    return new Reading(null, null);
  }

  static fromJs(options: JSValue): Pinned<Reading> {
    const get = (name: string): JSValue | null => {
      const x: JSValue | null = jsValueGet2(options, name);
      return x !== null && !x.isNull() ? x : null;
    };
    const refuse = (why: string): JsError => jsGlobalObjectThrowInvalidArguments(`Archive: ${why}`);
    const reading = Reading.default();
    const password = get("password");
    if (password !== null) {
      let buffer: Pinned<ArrayBuffer> | null = null;
      if (!jsValueIsString(password) && password.asArrayBuffer() === null)
        throw new ThrownJsError(refuse("password option must be a string or a buffer"));
      const ref = new Ref<Pinned<ArrayBuffer> | null>(buffer);
      let given: Utf8Bytes;
      try {
        given = getEntryData(password, ref);
      } finally {
        buffer = ref.value;
      }
      const bytes = pinned(tryToVec(utf8BytesSlice(given)));
      reading.password = new PasswordAsAsRef(bytes);
    }
    const label = get("encoding");
    if (label !== null) {
      if (!jsValueIsString(label)) throw new ThrownJsError(refuse("encoding option must be a string"));
      const label2 = jsValueToUtf8(label);
      const encoding: NameEncoding | null = nameEncodingFromLabel(utf8BytesSlice(label2));
      if (encoding === null) {
        const label = quote(utf8BytesSlice(label2));
        const code = ERROR_CODE_ENCODING_NOT_SUPPORTED;
        throw new ThrownJsError(jsGlobalObjectErr(code, `Unsupported encoding label ${displayed(label)}`).throw());
      }
      reading.encoding = encoding;
    }
    return reading;
  }

  /** The name of an option that is set */
  any(this: Pinned<Reading>): string | null {
    const all: [[string, boolean], [string, boolean]] = [
      ["password", this.password !== null],
      ["encoding", this.encoding !== null],
    ];
    let found: [string, boolean] | null = null;
    for (const item of [all[0], all[1]] as const) {
      if (item[1]) {
        found = item;
        break;
      }
    }
    const result: [string, boolean] | null = found;
    return result !== null ? result[0] : null;
  }

  refuse(this: Pinned<Reading>): void {
    "use inline";
    const name: string | null = this.any();
    if (name !== null) {
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`Archive: ${name} option is only for reading an existing zip archive`));
    }
  }

  withOptions(this: Pinned<Reading>, run: (a: ReadOptions) => u32): u32 {
    const encoding: NameEncoding | null = this.encoding;
    const decode: ((a: Bytes, b: Pinned<Buf>) => void) | null =
      encoding !== null
        ? (name: Bytes, out: Pinned<Buf>): void => {
            nameEncodingDecode(encoding, name, out);
          }
        : null;
    return run(new ReadOptions(this.password, decode ?? null));
  }

  withOptionsMaybeVecReadReadFile(this: Pinned<Reading>, run: (a: ReadOptions) => Pinned<Vec<ReadFile>>): Vec<ReadFile> {
    const encoding: NameEncoding | null = this.encoding;
    const decode: ((a: Bytes, b: Pinned<Buf>) => void) | null =
      encoding !== null
        ? (name: Bytes, out: Pinned<Buf>): void => {
            nameEncodingDecode(encoding, name, out);
          }
        : null;
    return run(new ReadOptions(this.password, decode ?? null)).moved();
  }
}

class Options implements Value {
  constructor(
    public format: Format | null,
    readonly compress: Method | null,
    readonly level: JSValue | null,
    readonly reading: Inline<Pinned<Reading>>,
  ) {}

  static default(): Pinned<Options> {
    "use inline";
    return new Options(/* format */ null, /* compress */ null, /* level */ null, Reading.default().moved());
  }

  static fromJs(options: JSValue): Pinned<Options> {
    if (options.isUndefinedOrNull()) return Options.default();
    if (!jsValueIsObject(options)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Archive: options must be an object"));
    const string_ = (name: string): Utf8Bytes | null => {
      const value = jsValueGetTruthy(options, name);
      if (value !== null && jsValueIsString(value)) return jsValueToUtf8(value);
      if (value !== null) {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`Archive: ${name} option must be a string`));
      }
      return null;
    };
    const utf8Bytes = string_("format");
    const bytes = utf8Bytes !== null ? utf8BytesSlice(utf8Bytes) : null;
    let format: Format | null;
    if (bytes === null) format = null;
    else if (bytes !== null && isText(bytes, "tar")) format = Format.Tar;
    else if (bytes !== null && isText(bytes, "zip")) format = Format.Zip;
    else throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments('Archive: format option must be "tar" or "zip"'));
    const name = string_("compress");
    let compress: Method | null;
    if (name !== null) {
      const bytes = utf8BytesSlice(name);
      compress = isText(bytes, "gzip")
        ? Method.Gzip
        : isText(bytes, "deflate")
          ? Method.Deflate
          : isText(bytes, "store")
            ? Method.Store
            : isText(bytes, "zstd")
              ? Method.Zstd
              : Method.Other;
    } else {
      compress = null;
    }
    const level = jsValueGetTruthy(options, "level");
    const reading = Reading.fromJs(options);
    if (format === Format.Tar || compress !== null) reading.refuse();
    return new Options(format, compress, level, reading.moved());
  }

  withLevel(this: Pinned<Options>, max: i32): i32 | null {
    const level = this.level;
    if (level === null) return null;
    if (!level.isNumber()) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Archive: level must be a number"));
    const int64 = jsValueToInt64(level);
    if (int64 >= -0x80000000n && int64 <= 0x7fffffffn) {
      const level2 = int(int64);
      if (level2 >= 1 && level2 <= max) return level2;
    }
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`Archive: level must be between 1 and ${max}`));
  }

  deflateLevel(this: Pinned<Options>): Level {
    "use inline";
    const level = this.withLevel(LEVEL_MAX);
    const level2 = level !== null ? newLevel(level) : null;
    return level2 ?? LEVEL_DEFAULT;
  }

  gzip(this: Pinned<Options>): Level | null {
    const compress = this.compress;
    if (compress === null) return null;
    if (compress !== null && compress === Method.Gzip) return this.deflateLevel();
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments('Archive: compress option must be "gzip", unless format is "zip"'));
  }

  /** Without `compress`, the method stays as in `before`. */
  zip(this: Pinned<Options>, before: Compression): Compression {
    const compress = this.compress;
    if (compress === null && this.level === null) return before;
    if ((compress !== null && compress === Method.Store) || (compress === null && before.kind === CompressionKind.Store)) {
      return { kind: CompressionKind.Store };
    }
    if ((compress !== null && compress === Method.Deflate) || (compress === null && before.kind === CompressionKind.Deflate)) {
      return { kind: CompressionKind.Deflate, value: this.deflateLevel() };
    }
    if ((compress !== null && compress === Method.Zstd) || (compress === null && before.kind === CompressionKind.Zstd)) {
      const level = this.withLevel(MAX_ZSTD_LEVEL);
      return { kind: CompressionKind.Zstd, value: level ?? DEFAULT_LEVEL };
    }
    throw new ThrownJsError(
      jsGlobalObjectThrowInvalidArguments('Archive: compress option must be "deflate", "store" or "zstd" when format is "zip"'),
    );
  }

  /** For bytes that are an archive already. */
  gzipAround(this: Pinned<Options>, known: Known, before: Level | null): Level | null {
    if (knownFormat(known) === Format.Zip && (this.compress !== null || before !== null))
      throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Archive: compress option does not apply to an existing zip archive"));
    return this.gzip() ?? before;
  }
}

const MAX_ZSTD_LEVEL: i32 = 22;

/** On any thread. */
export function msToDosTime(ms: i64, timeZone: u32): DosTime {
  "use inline";
  const ms2 = minI64(maxI64(ms, AROUND_DOS_TIMES[0]), AROUND_DOS_TIMES[1]);
  const utcOffset = utcOffsetSecondsInZone(ms2, timeZone);
  return DosTime.fromLocalSeconds(wrapI64(ms2 / 1000n + utcOffset));
}

/** From 1979 to 2109, beyond which the time zone makes no difference. */
const AROUND_DOS_TIMES: [i64, i64] = [0x421f874400n, 0x3fd4c4b1c00n];

export function dosTimeToMs(time: DosTime): number {
  const all = time.fields();
  const year = all[0];
  const month = all[1];
  const day = all[2];
  const hour = all[3];
  const minute = all[4];
  const second = all[5];
  return jsGlobalObjectGregorianDateTimeToMs(year, month, day, hour, minute, second, 0);
}

/** The same on any thread. Like `Date`, it goes by the offset from before for what clocks show twice or never. */
function dosTimeToMsIn(timeZone: u32, time: DosTime): i64 {
  const offsetAt = (utc: i64): i64 => utcOffsetSecondsInZone(wrapI64(utc * 1000n), timeZone);
  const local = time.localSeconds();
  const before = offsetAt(wrapI64(local - DAY));
  const after = offsetAt(wrapI64(local + DAY));
  const fits = (offset: i64): boolean => offsetAt(wrapI64(local - offset)) === offset;
  const isAfter = before !== after && !fits(before) && fits(after);
  return wrapI64(wrapI64(local - (isAfter ? after : before)) * 1000n);
}

const DAY: i64 = 86400n; // 24n * 60n * 60n

function contentsPacked(data: Blob, known: Known, gzip: Level | null, reading: Pinned<Reading>): Contents {
  return { kind: ContentsKind.Packed, data: Located.new(data), known, gzip, reading, isDrained: only<boolean>(false) };
}

function contentsPin(self: Ref<Contents>): void {
  const needsPin = (it: Pinned<NewFile>): boolean => {
    const origin = it.origin;
    if (origin.kind === OriginKind.File && origin.value.needsPin()) return true;
    return false;
  };
  const x = self.value;
  switch (x.kind) {
    case ContentsKind.Packed:
      x.data.pin();
      return;
    case ContentsKind.Loose:
      if (getFilesOfContents(self.value).some(x => needsPin(x))) {
        self.value = withFilesOfContents(
          self.value,
          getFilesOfContents(self.value).map(x => pinned(x.clone())),
        );
        for (const file of getFilesOfContents(self.value)) {
          const origin = file.origin;
          if (origin.kind === OriginKind.File) origin.value.pin();
        }
        return;
      }
      return;
  }
}

function contentsFromJs(data: JSValue, options: Pinned<Options>, expected: string): Contents {
  const format = options.format;
  const known: Known = format !== null ? { kind: KnownKind.Claimed, value: format } : { kind: KnownKind.Nothing };
  const expectsFormat = options.format !== null || options.reading.any() !== null;
  // For Blob, ref the existing store (zero-copy)
  const blob = jsValueAsClassRef<Blob, typeof Blob>(data, Blob);
  if (blob !== null) {
    const data: Blob | null = contentsOf(blob.native) ?? (expectsFormat ? blobOf(new Buf()) : null);
    if (data !== null) {
      const data2 = data;
      let data2Lives = true;
      try {
        // An empty Blob has no store. Unless a format is expected of it, it counts as an object without entries.
        const gzip = options.gzipAround(known, null);
        data2Lives = false;
        return contentsPacked(data, known, gzip, options.reading.clone());
      } finally {
        if (data2Lives) dropWebcoreTypesBlob(data2);
      }
    }
  }
  // For ArrayBuffer/TypedArray, copy the data
  const arrayBuffer = data.asArrayBuffer();
  if (arrayBuffer !== null) {
    const gzip = options.gzipAround(known, null);
    const data = blobOf(tryToVec(arrayBuffer.slice()));
    return contentsPacked(data, known, gzip, options.reading.clone());
  }
  options.reading.refuse();
  const optionsFormat = options.format;
  const recipe: Recipe =
    optionsFormat !== null && optionsFormat === Format.Zip
      ? { kind: RecipeKind.Zip, value: new Settings(options.zip({ kind: CompressionKind.Deflate, value: LEVEL_DEFAULT }), 0, msToDosTime) }
      : { kind: RecipeKind.Tar, gzip: options.gzip() };
  // What is in a `Map`, a `Response` or a `Promise` is not in its properties.
  let target = data;
  while (target.jsType() === JSTYPE_ProxyObject) {
    target = jsValueGetProxyTarget(target);
  }
  const holds =
    recipe.kind === RecipeKind.Tar ||
    holdsFor(target.jsType(), jsType => jsType === JSTYPE_CompiledObject || jsType === JSTYPE_ModuleNamespaceObject);
  const hasProperties = holds || isSomeAnd(target.getClassInfoName(), classInfoName => isText(classInfoName, "Object"));
  const object2: JSObject | null = data.getObject();
  const contents2: Contents | ThrownJsError | null =
    object2 !== null ? caught((): Contents => contentsFromObject(object2, recipe), ThrownJsError) : null;
  const contents = contents2;
  let contents3: Contents | null;
  if (contents2 !== null) {
    const result = contents2 as Contents | ThrownJsError;
    if (result instanceof ThrownJsError) throw result;
    contents3 = result;
  } else {
    contents3 = null;
  }
  let contents4: Contents | null;
  done: {
    if (contents3 !== null && contents3.kind === ContentsKind.Loose) {
      const files = contents3.files;
      if (files.length === 0 && !hasProperties) {
        contents4 = null;
        break done;
      }
    }
    const contents = contents3;
    contents4 = contents3;
  }
  if (contents4 === null) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`Expected ${expected}`));
  }
  return contents4;
}

function contentsFromObject(object: JSObject, recipe: Recipe): Contents {
  const now = milliTimestamp();
  const isZip = recipe.kind === RecipeKind.Zip;
  const iter = pinned(JSPropertyIterator.initPropertyIteratorOptions(object, new PropertyIteratorOptions(!isZip, true)));
  let tarball: Pinned<Tarball> | null = !isZip ? Tarball.new() : null;
  let files: Pinned<Vec<Pinned<NewFile>>> = new Vec<Pinned<NewFile>>();
  // Writing to a `Vec` fails for want of memory only.
  const fail = (given: TarErrorError): JsError => jsGlobalObjectThrowInvalidArguments("Failed to create tarball: OutOfMemory");
  for (let item = iter.next(); item !== null; item = iter.next()) {
    const key = item[0];
    let jsValue = item[1];
    if (jsValue.eq2(JSVALUE_ZERO)) continue;
    const key2 = key.toUtf82();
    const name: Cow<Bytes, Pinned<Buf>> = isZip
      ? { kind: CowKind.Owned, value: zipName(utf8BytesSlice(key2)) }
      : { kind: CowKind.Borrowed, value: utf8BytesSlice(key2) };
    const refuse = (why: string): JsError => {
      return jsGlobalObjectThrowInvalidArguments(
        `Failed to create ${isZip ? "zip archive" : "tarball"}: ${displayed(quote(utf8BytesSlice(key2)))} ${why}`,
      );
    };
    let permissions: u32 | null = null;
    const isContents = (value: JSValue): boolean => jsValueIsString(value) || value.isBlob() || value.asArrayBuffer() !== null;
    let mayLackData: boolean = false;
    if (jsValueIsObject(jsValue) && !isContents(jsValue)) {
      const data: JSValue | null = jsValueGet2(jsValue, "data");
      const mode = jsValueGet2(jsValue, "mode");
      if (data !== null && isContents(data)) {
        jsValue = data;
        permissions = mode !== null ? permissionsFromJs(mode) : null;
      } else {
        const key = stringToJs(CoreString.staticString("data"));
        mayLackData = mode !== null || jsValueHasOwnPropertyValue(jsValue, key);
      }
    }
    const blob = jsValueAsClassRef<Blob, typeof Blob>(jsValue, Blob);
    if (blob !== null && blob.native.isS3()) throw new ThrownJsError(refuse("is an S3 file, which has to be downloaded first"));
    const onDisk = blob !== null ? fileRange(blob.native) : null;
    let arrayBuffer: Pinned<ArrayBuffer> | null = null;
    let data: Utf8Bytes;
    if (blob !== null) {
      data = { kind: Utf8BytesKind.Borrowed, value: blob.native.sharedView() };
    } else {
      const ref = new Ref<Pinned<ArrayBuffer> | null>(arrayBuffer);
      try {
        data = getEntryData(jsValue, ref);
      } finally {
        arrayBuffer = ref.value;
      }
    }
    const isStringified = jsValueIsObject(jsValue) && !isContents(jsValue);
    if (
      (mayLackData && isText(utf8BytesSlice(data), "[object Object]")) ||
      (isZip && isStringified && startsWithText(utf8BytesSlice(data), "[object "))
    )
      throw new ThrownJsError(refuse("needs a string, a Blob or a buffer for its data"));
    const hasContents = (): JsError => refuse("is a directory and cannot have contents");
    const isDirectory2 = cowDeref_U8s(name).length === 0 || isDirectory(cowDeref_U8s(name));
    if (isDirectory2 && (onDisk !== null || utf8BytesSlice(data).length !== 0)) throw new ThrownJsError(hasContents());
    if (cowDeref_U8s(name).length === 0) continue;
    if (onDisk !== null) {
      const tarball2 = tarball;
      tarball = null;
      if (tarball2 !== null) {
        const files2 = tarball2.intoFiles(now);
        let e: ThrownTarErrorError;
        if (files2 instanceof ThrownTarErrorError) {
          e = files2;
          throw new ThrownJsError(fail(e.error));
        }
        files = files2;
      }
    }
    const refused = (err: TarErrorError): JsError => {
      if (err.kind === TarErrorErrorKind.DirectoryWithContents) return hasContents();
      return fail(err);
    };
    if (tarball !== null) {
      const result = tarball.add(cowDeref_U8s(name), utf8BytesSlice(data), permissions, now);
      let e: ThrownTarErrorError;
      if (result instanceof ThrownTarErrorError) {
        e = result;
        throw new ThrownJsError(refused(e.error));
      }
      continue;
    }
    if (!isZip && (onDisk !== null || utf8BytesSlice(data).length !== 0)) {
      // What it has against the name should come up before anything is overwritten.
      let e: ThrownTarErrorError;
      const result = Tarball.new().add(cowDeref_U8s(name), letters("-"), null, now);
      if (result instanceof ThrownTarErrorError) {
        e = result;
        throw new ThrownJsError(refused(e.error));
      }
    }
    const shared = blob !== null ? contentsOf(blob.native) : null;
    let sharedLives = true;
    try {
      const x = files;
      const buf: Pinned<Buf> = name.kind === CowKind.Borrowed ? Buf.of(name.value) : name.value;
      sharedLives = false;
      let origin: Origin;
      if (onDisk !== null) {
        const rest: [Pinned<FileRange> | null, Blob | null, Utf8Bytes] = [onDisk, shared, data];
        try {
          origin = { kind: OriginKind.File, value: onDisk };
        } finally {
          const x = rest[1];
          if (x !== null) dropWebcoreTypesBlob(x);
        }
      } else if (onDisk === null && shared !== null) {
        origin = { kind: OriginKind.Memory, value: new ArchiveBlobBytesAsAsRef(shared) };
      } else if (onDisk === null && shared === null && data.kind === Utf8BytesKind.Owned) {
        const text = data.value;
        const rest: [Pinned<FileRange> | null, Blob | null, Utf8Bytes] = [onDisk, shared, data];
        try {
          origin = { kind: OriginKind.Memory, value: new VecU8AsAsRef(text) };
        } finally {
          const x = rest[1];
          if (x !== null) dropWebcoreTypesBlob(x);
        }
      } else {
        if (!(onDisk === null && shared === null)) unreachable();
        const rest: [Pinned<FileRange> | null, Blob | null, Utf8Bytes] = [onDisk, shared, data];
        try {
          origin = { kind: OriginKind.Memory, value: new VecU8AsAsRef(tryToVec(utf8BytesSlice(data))) };
        } finally {
          const x = rest[1];
          if (x !== null) dropWebcoreTypesBlob(x);
        }
      }
      x.push(
        new NewFile(
          /* name */ buf.bytes(),
          origin,
          /* permissions */ permissions ?? (isZip && isDirectory2 ? 493 : null),
          blob !== null && isZip && blob.native.isJsdomFile ? i64OfFloat(blob.native.lastModified) : now,
        ),
      );
    } finally {
      if (sharedLives && shared !== null) dropWebcoreTypesBlob(shared);
    }
  }
  if (isZip) {
    // What a directory has in it comes right behind a file of that name.
    const order = (given: u8): [boolean, u8] => [given !== ch("/"), given];
    const all = files.all();
    const names = pinned(new Vec<Bytes>());
    names.reserve(all.length);
    for (const item of all) names.push(item.name);
    trySortSliceUnstableBy(names.all(), (a, b) => {
      const same = commonPrefixLength(a, b);
      return orderOfOptions(same < a.length ? order(a[same]) : null, same < b.length ? order(b[same]) : null, (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return bitOf(x2) - bitOf(x3) || orderOf(x4, x5);
      });
    });
    const clash = (given: [Bytes, Bytes]): boolean => {
      const name = given[0];
      const rest = stripPrefixBytes(given[1], name);
      if (rest !== null) return rest.length === 0 || (rest[0] === ch("/") && !isDirectory(name));
      return false;
    };
    const count = Math.max(names.length + 1 - 2, 0);
    let found: [Bytes, Bytes] | null = null;
    for (let i = 0; i < count; i++) {
      if (clash([names.room[i], names.room[i + 1]])) {
        found = [names.room[i], names.room[i + 1]];
        break;
      }
    }
    if (found !== null) {
      const name = found[0];
      throw new ThrownJsError(
        jsGlobalObjectThrowInvalidArguments(`Failed to create zip archive: more than one key stands for ${displayed(quote(name))}`),
      );
    }
  }
  if (tarball !== null && recipe.kind === RecipeKind.Tar) {
    const gzip = recipe.gzip;
    const data = tarball.writer.moved().finish(true);
    let e: ThrownTarErrorError;
    if (data instanceof ThrownTarErrorError) {
      e = data;
      throw new ThrownJsError(fail(e.error));
    }
    return contentsPacked(blobOf(data), { kind: KnownKind.Certain, value: Format.Tar }, gzip, Reading.default());
  }
  return { kind: ContentsKind.Loose, files: files.all(), recipe };
}

function contentsFormat(self: Contents): Format | null {
  if (self.kind === ContentsKind.Packed) return knownFormat(self.known);
  return self.recipe.kind === RecipeKind.Tar ? Format.Tar : Format.Zip;
}

function contentsWithOptions(self: Contents, options: Pinned<Options>): Contents {
  "use noinline";
  const wanted = options.format;
  const format = contentsFormat(self);
  if (wanted !== null && format !== null && wanted !== format)
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Archive: format option differs from the format of the archive"));
  let contents = contentsClone(self);
  let contents2Lives = true;
  try {
    if (contents.kind === ContentsKind.Packed) {
      const knownOfContents = getKnownOfContents(contents);
      const optionsFormat = options.format;
      if (knownOfContents.kind === KnownKind.Nothing && optionsFormat !== null) {
        contents = withKnownOfContents(contents, { kind: KnownKind.Claimed, value: optionsFormat });
      }
      const next = options.gzipAround(getKnownOfContents(contents), getGzipOfContents(contents));
      contents = withGzipOfContents(contents, next);
    } else if (getRecipeOfContents(contents).kind === RecipeKind.Tar) {
      const next = options.gzip() ?? getGzipOfRecipe(getRecipeOfContents(contents));
      contents = withRecipeOfContents(contents, { kind: RecipeKind.Tar, gzip: next });
    } else {
      const next = options.zip(getValueOfRecipe(getRecipeOfContents(contents)).compression);
      contents = withRecipeOfContents(contents, {
        kind: RecipeKind.Zip,
        value: getValueOfRecipe(getRecipeOfContents(contents)).withCompression(next),
      });
    }
    contents2Lives = false;
    return contents;
  } finally {
    if (contents2Lives) dropContents(contents);
  }
}

function contentsEstimatedSize(self: Contents): usize {
  if (self.kind === ContentsKind.Packed) return self.data.blob.sharedView().length;
  const files = self.files;
  let sum: usize = 0;
  for (const file of files) {
    const origin = file.origin;
    const x = origin.kind === OriginKind.Memory ? origin.value.asRef().length : 0;
    sum += x + file.name.length + 80;
  }
  return sum;
}

/** `Blob.init` makes no store for no bytes. */
function blobOf(data: Pinned<Buf>): Blob {
  return Blob.initWithStore(Store.init(data));
}

class Span implements Value {
  constructor(
    readonly all: Pinned<Buf>,
    readonly range: [usize, usize],
  ) {}

  asRef(): Bytes {
    "use inline";
    return this.all.room.subarray(this.range[0], this.range[1]);
  }
}

class Written implements Value {
  constructor(
    readonly name: Bytes,
    readonly permissions: u32 | null,
    readonly contents: [usize, usize],
  ) {}
}

/** Written right away, for as long as nothing has to be read from the disk. */
class Tarball implements Value {
  constructor(
    readonly writer: Inline<Pinned<Writer<Pinned<Buf>>>>,
    readonly entries: Inline<Pinned<Vec<Written>>>,
  ) {}

  static new(): Pinned<Tarball> {
    "use inline";
    return new Tarball(Writer.new<Pinned<Buf>>(new Buf(), namesForHost()), new Vec<Written>());
  }

  add(this: Pinned<Tarball>, name: Bytes, data: Bytes, permissions: u32 | null, now: i64): true | ThrownTarErrorError {
    const result = this.writer.headerBuf(
      new TarWriterFile(/* path */ name, /* size */ u64(data.length), permissions ?? USUAL_PERMISSIONS, /* mtime */ now / 1000n),
    );
    if (result instanceof ThrownTarErrorError) return result;
    const start = usizeOf(this.writer.written);
    const data2 = this.writer.data(data);
    if (data2 instanceof ThrownTarErrorError) return data2;
    this.entries.push(new Written(kept(name), permissions, [start, start + data.length]));
    return true;
  }

  intoFiles(this: Pinned<Tarball>, now: i64): Pinned<Vec<Pinned<NewFile>>> | ThrownTarErrorError {
    const finish = this.writer.finish(false);
    if (finish instanceof ThrownTarErrorError) return finish;
    const all = this.entries.all();
    const list = mappedList<Written, Pinned<NewFile>>(
      all,
      item =>
        new NewFile(
          item.name,
          { kind: OriginKind.Memory, value: new ArchiveSpanAsAsRef(boxed(new Span(finish, item.contents))) },
          item.permissions,
          /* modified */ now,
        ),
    );
    return list;
  }
}

function getEntryData(value: JSValue, arrayBuffer: Ref<Pinned<ArrayBuffer> | null>): Utf8Bytes {
  // For ArrayBuffer/TypedArray, use view (no copy needed)
  const buffer = value.asArrayBuffer();
  if (buffer !== null) {
    arrayBuffer.value = buffer.copy();
    return { kind: Utf8BytesKind.Borrowed, value: arrayBuffer.value.slice() };
  }
  // For strings, convert (allocates)
  return jsValueToUtf8(value);
}

/** APPNOTE.TXT 4.4.17: no drive, no root, and `/` only. Empty if that leaves nothing. */
function zipName(key: Bytes): Buf {
  const name = pinned(resolved(key.subarray(root(key).length)));
  if (name.length >= 2 && name.room[1] === ch(":") && isAsciiLetter(name.room[0])) name.room[1] = ch("_");
  if (name.length !== 0 && key.length > 0 && isSep(key[key.length - 1])) name.push(ch("/"));
  if (containsChar(key, 0)) {
    throw new ThrownJsError(
      jsGlobalObjectThrowInvalidArguments(`Failed to create zip archive: ${displayed(quote(key))} has a null byte in it`),
    );
  }
  if (name.length > 0xffff) {
    const error = failureFromErrorProblem({ kind: ProblemKind.NameTooLong });
    throw new ThrownJsError(jsGlobalObjectThrowValue(errorToJs(error)));
  }
  return name.moved();
}

function pathFromJs(path: JSValue): Bytes {
  const path2 = jsValueToUtf8(path);
  validNoNullBytes(utf8BytesSlice(path2), "path", "a string");
  return kept(utf8BytesSlice(path2));
}

/** As `fs.stat()` has it, or only the permissions. */
function permissionsFromJs(mode: JSValue): u32 {
  const mode2 = jsValueGetNumber(mode);
  if (mode2 !== null && numberFract(+mode2) === 0 && mode2 >= 0 && mode2 <= (0xffff as number)) return u32OfFloat(mode2) & 0x1ff;
  throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("Archive: mode must be an integer between 0 and 0o177777"));
}

/**
 * Parse a string or array of strings into a pattern list.
 * Returns null for empty strings or empty arrays (treated as "no filter").
 */
function parsePatternArg(arg: JSValue, apiName: Bytes, name: Bytes): Pinned<Vec<GlobPattern>> | null {
  // Single string
  if (jsValueIsString(arg)) {
    const strSlice = jsValueToUtf8(arg);
    // Empty string = no filter
    if (utf8BytesSlice(strSlice).length === 0) return null;
    const patterns = pinned(vecOf([GlobPattern.new(utf8BytesSlice(strSlice))]));
    return patterns;
  }
  // Array of strings
  if (arg.jsType() === JSTYPE_Array) {
    const len = jsValueGetLength(arg);
    // Empty array = no filter
    if (len === 0n) return null;
    const patterns = pinned(roomy<GlobPattern>(usizeOf(len)));
    // Use index-based iteration for safety (avoids issues if array mutates)
    let i: u32 = 0;
    while (u64(i) < len) {
      const jsValue = jsValueGetIndex(arg, i);
      if (!jsValueIsString(jsValue)) {
        throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${asUtf8(apiName)}: ${asUtf8(name)} array must contain only strings`));
      }
      const strSlice = jsValueToUtf8(jsValue);
      // Skip empty strings in array
      if (utf8BytesSlice(strSlice).length === 0) {
        i = (i + 1) >>> 0;
        continue;
      }
      patterns.push(GlobPattern.new(utf8BytesSlice(strSlice)));
      i = (i + 1) >>> 0;
    }
    // If all strings were empty, treat as no filter
    if (patterns.length === 0) return null;
    return patterns;
  }
  throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${asUtf8(apiName)}: ${asUtf8(name)} must be a string or array of strings`));
}

export const enum OperationKind {
  Extract,
  Files,
  Blob,
  Bytes,
  Write,
  WriteToBlob,
}
export type Operation =
  | {
      readonly kind: OperationKind.Extract;
      readonly path: Bytes;
      readonly globs: Pinned<Vec<GlobPattern>> | null;
      readonly restoresTimes: boolean;
    }
  | { readonly kind: OperationKind.Files; readonly globs: Pinned<Vec<GlobPattern>> | null }
  | { readonly kind: OperationKind.Blob }
  | { readonly kind: OperationKind.Bytes }
  | { readonly kind: OperationKind.Write; readonly path: Bytes }
  | {
      readonly kind: OperationKind.WriteToBlob;
      readonly destination: Pinned<Located>;
      readonly mkdirp: boolean | null;
      readonly mode: u32 | null;
    };

const enum OutcomeKind {
  /** It takes the event loop to read the archive. */
  NotReadYet,
  Extracted,
  /** What is wrong with a tarball is not told. */
  NotExtracted,
  Files,
  /** The archive, which had to be made or read. */
  Bytes,
  /** The archive is fine the way it was given. */
  Ready,
  Written,
}
type Outcome =
  | { readonly kind: OutcomeKind.NotReadYet }
  | { readonly kind: OutcomeKind.Extracted; readonly value: u32 }
  | { readonly kind: OutcomeKind.NotExtracted }
  | { readonly kind: OutcomeKind.Files; readonly value: Pinned<Vec<FileEntry>> }
  | { readonly kind: OutcomeKind.Bytes; readonly value: Pinned<Buf> }
  | { readonly kind: OutcomeKind.Ready }
  | { readonly kind: OutcomeKind.Written; readonly value: u64 };

class FileEntry implements Value {
  constructor(
    readonly path: Bytes,
    readonly data: Pinned<Buf>,
    readonly modified: Modified,
  ) {}
}

const enum ModifiedKind {
  Ms,
  Local,
}
type Modified = { readonly kind: ModifiedKind.Ms; readonly value: number } | { readonly kind: ModifiedKind.Local; readonly value: DosTime };

/** An archive that can be read on this thread. */
class Opened implements Value {
  constructor(
    readonly input: Input,
    readonly known: Known,
  ) {}

  dropSelf(): void {
    dropInputInput(this.input);
  }

  static new(data: Pinned<Located>, known: Known): Opened | null {
    const range = data.onDisk;
    let input: Input;
    done: {
      if (range !== null) {
        let result: boolean;
        try {
          result = range.isStream();
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownErrorFailure({ kind: FailureKind.Read, value: e.error });
        }
        if (!result) {
          input = range.open()[0];
          break done;
        }
      }
      if (range === null && !data.blob.isS3()) input = { kind: InputKind.Memory, value: new ArchiveBlobBytesAsAsRef(data.blob.dupe()) };
      else return null;
    }
    return new Opened(input, known);
  }

  format(reading: Pinned<Reading>): Format {
    const format = knownFormat(this.known) ?? detect(inputView(this.input));
    const option: string | null = reading.any();
    if (format === Format.Tar && option !== null) {
      throw new ThrownErrorFailure({ kind: FailureKind.OptionForZip, value: option });
    }
    return format;
  }

  all(buffer: Pinned<Buf>): Bytes {
    const all = viewReadUpTo(inputView(this.input), 0n, 0xffffffffffffffffn, buffer);
    if (u64(all.length) === viewSize(inputView(this.input))) return all;
    throw new ThrownErrorFailure({ kind: FailureKind.ArchiveShrank });
  }

  intoVec(): Buf {
    try {
      const buffer = pinned(new Buf());
      const input = this.input;
      if (input.kind === InputKind.Memory) {
        const bytes = input.value;
        return tryToVec(bytes.asRef());
      }
      this.all(buffer);
      return buffer.moved();
    } finally {
      this.dropSelf();
    }
  }

  checkClaim(): void {
    const input = inputView(this.input);
    const known = this.known;
    switch (known.kind) {
      case KnownKind.Claimed:
        if (known.value === Format.Zip) {
          countFiles(input);
          return;
        }
        if (known.value === Format.Tar) {
          const buffer = pinned(new Buf());
          const start = viewReadUpTo(input, 0n, START_LEN, buffer);
          const result = openMemory(start, Dialect.General);
          if (result instanceof ThrownTarErrorError) {
            const error = result.error;
            if (u64(start.length) === viewSize(input)) throw new ThrownErrorFailure(failureFromTarErrorError(error));
          }
          if (result instanceof ThrownTarErrorError && result.error.kind === TarErrorErrorKind.UnrecognizedFormat) {
            const error: TarErrorError = result.error;
            throw new ThrownErrorFailure(failureFromTarErrorError(error));
          }
          return;
        }
        unreachable();
      case KnownKind.Nothing:
      case KnownKind.Certain:
        return;
    }
  }

  extract(path: Bytes, globs: Lasting<GlobPattern[]> | null, restoresTimes: boolean, reading: Pinned<Reading>): Outcome {
    const self = this;
    let archiveOpenedLives = true;
    let archiveOpenedPartLives = true;
    try {
      let extracted: u32 | ThrownErrorFailure;
      try {
        archiveOpenedLives = false;
        extracted = withFilter(globs, (filter): u32 => {
          let archiveOpenedPartLives = true;
          let archiveOpenedLives = true;
          try {
            if (self.format(reading) === Format.Tar) {
              const buffer = pinned(new Buf());
              return tarball(self.all(buffer), path, filter, restoresTimes);
            }
            // The first look takes milliseconds.
            const timeZone = pinned(
              new LazyLock<u32, u32 | null, u32>(null, (): u32 => {
                return 0;
              }),
            );
            const toMs = (modified: ZipTimeModified): i64 => {
              if (modified.kind === ZipTimeModifiedKind.Utc) {
                return modified.value;
              }
              const time = modified.value;
              return dosTimeToMsIn(timeZone.deref_2(), time);
            };
            archiveOpenedPartLives = false;
            return reading.withOptions((options: ReadOptions): u32 => {
              const toMs2: ((a: ZipTimeModified) => i64) | null = restoresTimes ? toMs : null;
              return extract(self.input, path, filter, toMs2, options);
            });
          } finally {
            if (archiveOpenedLives) {
              if (archiveOpenedPartLives) dropInputInput(self.input);
            }
          }
          unreachable();
        });
      } catch (e) {
        if (!(e instanceof ThrownErrorFailure)) throw e;
        extracted = e;
      }
      if (extracted instanceof ThrownErrorFailure && extracted.error.kind === FailureKind.Tar) {
        return { kind: OutcomeKind.NotExtracted };
      }
      const result = extracted as u32 | ThrownErrorFailure;
      if (result instanceof ThrownErrorFailure) throw result;
      return { kind: OutcomeKind.Extracted, value: result };
    } finally {
      if (archiveOpenedLives) {
        if (archiveOpenedPartLives) dropInputInput(self.input);
      }
    }
  }

  files(globs: Lasting<GlobPattern[]> | null, reading: Pinned<Reading>): Vec<FileEntry> {
    "use noinline";
    const self = this;
    let archiveOpenedPartLives = true;
    let archiveOpenedLives = true;
    try {
      if (self.format(reading) === Format.Tar) {
        return readFilesOfTar(self.all(pinned(new Buf())), globs);
      }
      archiveOpenedPartLives = false;
      const files = pinned(
        withFilter_ResultVecReadReadFileErrorFailureFn(globs, (filter): Pinned<Vec<ReadFile>> =>
          reading.withOptionsMaybeVecReadReadFile((options: ReadOptions): Pinned<Vec<ReadFile>> => readFiles(self.input, filter, options)),
        ),
      );
      const all = files.all();
      const vec = pinned(new Vec<FileEntry>());
      vec.reserve(all.length);
      for (const item of all) {
        const { data: x, modified: x2 } = item;
        const modified: Modified =
          x2.kind === ZipTimeModifiedKind.Utc
            ? { kind: ModifiedKind.Ms, value: Number(x2.value) }
            : { kind: ModifiedKind.Local, value: x2.value };
        vec.push(new FileEntry(item.name.bytes(), x, modified));
      }
      return vec.moved();
    } finally {
      if (archiveOpenedLives) {
        if (archiveOpenedPartLives) dropInputInput(self.input);
      }
    }
  }
}

/** Enough to look inside gzip, whose header can have 64 KiB of extra fields. */
const START_LEN: u64 = 0x40000n; // 0x100n * 0x400n

function withFilter(globs: Lasting<GlobPattern[]> | null, run: (a: ((a: Bytes) => Verdict) | null) => u32): u32 {
  "use inline";
  if (globs !== null) return run(path => judge(globs, path));
  return run(null);
}

function withFilter_ResultVecReadReadFileErrorFailureFn(
  globs: Lasting<GlobPattern[]> | null,
  run: (a: ((a: Bytes) => Verdict) | null) => Pinned<Vec<ReadFile>>,
): Vec<ReadFile> {
  "use inline";
  if (globs !== null) return run(path => judge(globs, path)).moved();
  return run(null).moved();
}

function readFilesOfTar(data: Bytes, globs: Lasting<GlobPattern[]> | null): Vec<FileEntry> {
  const result = openMemory(data, Dialect.General);
  let e: ThrownTarErrorError;
  if (result instanceof ThrownTarErrorError) {
    e = result;
    throw new ThrownErrorFailure(failureFromTarErrorError(e.error));
  }
  const entries = pinned(new Vec<FileEntry>());
  for (;;) {
    const nextEntry = result.nextEntry();
    let e: ThrownTarErrorError;
    if (nextEntry instanceof ThrownTarErrorError) {
      e = nextEntry;
      throw new ThrownErrorFailure(failureFromTarErrorError(e.error));
    }
    if (nextEntry === null) break;
    if (nextEntry.kind() !== FileKind.File) continue;
    const path = displayPath(nextEntry);
    if (globs !== null) {
      // All that `extract()` selects, and what is asked for by its key.
      const destination = destinationOf(cowDeref_U8s(path), false);
      const verdict2: Verdict | null = destination !== null ? judge(globs, destination.bytes()) : null;
      const verdict =
        verdict2 === null || (verdict2 !== null && verdict2 === Verdict.NotSelected) ? judge(globs, cowDeref_U8s(path)) : verdict2;
      if (verdict !== Verdict.Selected) continue;
    }
    const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
    const bufPath = buf.bytes();
    const size = usizeOf(wrapU64(maxI64(nextEntry.size, 0n)));
    const modified: Modified = { kind: ModifiedKind.Ms, value: Number(nextEntry.getMtime()) * 1000 };
    const data2 = pinned(new Buf());
    const data = result.readData(size, data2);
    let e2: ThrownTarErrorError;
    if (data instanceof ThrownTarErrorError) {
      e2 = data;
      throw new ThrownErrorFailure(failureFromTarErrorError(e2.error));
    }
    entries.push(new FileEntry(bufPath, data2, modified));
  }
  return entries.moved();
}

function archiveGzip(data: Bytes, level: Level): Buf {
  let result: Pinned<Buf>;
  try {
    result = compressToVec(data, Container.Gzip, level);
  } catch (e) {
    if (!(e instanceof ThrownDeflateErrorError)) throw e;
    const err = e.error;
    throw new ThrownErrorFailure(
      err.kind === DeflateErrorErrorKind.Alloc
        ? failureFrom()
        : failureFromTarErrorError({ kind: TarErrorErrorKind.GzipCompressionFailed }),
    );
  }
  return result.moved();
}

const DRAFT_FLAGS: i32 = CREAT | EXCL | RDWR | O_CLOEXEC;

function isUnsupported(err: Pinned<SysErrorError>): boolean {
  const errno = err.getErrno();
  let holds: boolean;
  switch (errno) {
    case SystemErrno.EPERM:
    case SystemErrno.EINVAL:
    case SystemErrno.ESPIPE:
    case SystemErrno.EBADF:
    case SystemErrno.ENOSYS:
    case SystemErrno.ENOTSUP:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds || err.getErrno() === SYSTEM_ERRNO_EOPNOTSUPP;
}

/** An object store that is mounted takes a file from front to back, under its final name. */
function tryOutDrafts(dir: Pinned<Dir>): void {
  const first = zeros(64);
  const buffers: Lasting<Bytes[]> = [first, kept(first)];
  const it = buffers[0];
  const firstUnfailing = unfailing(() => FileSystem.tmpname(letters("tmp"), it, fastRandom()), ThrownSystemErrno);
  const buffersIt = buffers[1];
  const second = unfailing(() => FileSystem.tmpname(letters("tmp"), buffersIt, fastRandom()), ThrownSystemErrno);
  const draft = Tmpfile.openDir(dir, firstUnfailing, DRAFT_FLAGS, 0x180);
  let draftLives = true;
  try {
    borrow(draft.file.value).pwriteAll(letters("-"), 1n);
    borrow(draft.file.value).pwriteAll(letters("-"), 0n);
    borrow(draft.file.value).preadAll(INIT_TABLE, 0n);
    draftLives = false;
    draft.close(ownDrop_3).renameToBytes(dir, second);
    unlinkat_Dir(dir, second);
    return;
  } finally {
    if (draftLives) dropTmpfileZStrDir(draft);
  }
}

class NewArchiveFile implements Value {
  constructor(
    readonly path: Bytes,
    readonly resolved: Pinned<GenericPath<Pinned<HeapBackend>>>,
    readonly usualMode: u32,
    readonly exactMode: u32 | null,
    readonly mkdirp: boolean,
  ) {}

  withMkdirp(value: boolean): NewArchiveFile {
    "use inline";
    return new NewArchiveFile(this.path, this.resolved, this.usualMode, this.exactMode, /* mkdirp */ value);
  }

  /** What is embedded in an executable is looked up without the prefix. */
  pathToOpen(): Bytes {
    stripPrefix(this.resolved.asSlice(), "\\\\?\\");
    return this.resolved.asSlice();
  }

  /** On Windows, `openat` has rules of its own. */
  isSameToOpenat(): boolean {
    const normal = pinned(GenericPath.fromU8(this.resolved.asSlice()));
    normal.makeNtPath();
    normal.asSlice();
    stripPrefix(this.resolved.asSlice(), "\\\\?\\");
    return true;
  }

  mode(): u32 {
    return this.exactMode ?? this.usualMode;
  }

  create(): Pinned<SysFileFile> {
    let self: NewArchiveFile = this;
    const path = self.pathToOpen();
    const ref = new Ref<boolean>(self.mkdirp);
    try {
      return creatingParents<Pinned<SysFileFile>>(ref, path, () => self.createAt(fdCwd(), path));
    } finally {
      self = self.withMkdirp(ref.value);
    }
  }

  createAt(dir: Fd, path: Bytes): Pinned<SysFileFile> {
    const flags = CREAT | WRONLY;
    const mode = this.exactMode;
    if (mode === null) return SysFileFile.openat(dir, path, flags | TRUNC, this.mode());
    // Only the owner can change it, which has to come up while there is something to keep.
    const file = pinned(SysFileFile.openat(dir, path, flags, mode));
    let fileLives = true;
    try {
      fchmod(file.handle, (mode & pinned(file.stat()).stMode) >>> 0);
      ftruncate(file.handle, 0n);
      fchmod(file.handle, mode);
      fileLives = false;
      return file;
    } finally {
      if (fileLives) file.drop();
    }
  }

  /** `null` if there is nothing yet. */
  isRegular(): boolean | null {
    const stat2 = caught(() => sysStat(this.resolved.asSlice()), ThrownSysErrorError);
    // To follow a symlink to a pipe is to connect to it.
    let stat3: Pinned<Stat> | null;
    try {
      if (stat2 instanceof ThrownSysErrorError) throw stat2;
      stat3 = stat2;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      stat3 = null;
    }
    if (stat3 === null) return null;
    return ISREG(stat3.stMode);
  }

  openParent(): Pinned<Dir> {
    let self: NewArchiveFile = this;
    const path = self.pathToOpen();
    const parent = pinned(GenericPath.fromU8(dirname(path) ?? letters(".")));
    const ref = new Ref<boolean>(self.mkdirp);
    try {
      return creatingParents<Pinned<Dir>>(ref, path, () => openDir(fdCwd(), parent.asSlice(), Symlinks.Follow));
    } finally {
      self = self.withMkdirp(ref.value);
    }
  }

  /** Without holding the archive in memory, and without touching the path before it is complete. `null` if that cannot be done. */
  stream(write: (a: Pinned<SysFileFile>) => u64): u64 | null {
    const name = pinned(GenericPath.fromU8(basename(this.resolved.asSlice())));
    // A share and `c:name` are not in the working directory, and nothing is renamed to a stream.
    const isBelowRoot = dirname(this.resolved.asSlice()) !== null;
    if (!isBelowRoot && root(this.resolved.asSlice()).length !== 0) return null;
    if (zStrIsEmpty(name.asSlice()) || !endsWith(this.resolved.asSlice(), name.asSlice()) || this.isRegular() === false) return null;
    // Windows does not open it once more to rename it.
    // The working directory can change in the meantime.
    const result = caught(() => this.openParent(), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        if (err.getErrno() === SystemErrno.ENOENT) throw new ThrownErrorFailure({ kind: FailureKind.Write, value: err });
      }
      return null;
    }
    const dir = result;
    let dirLives = true;
    try {
      const result = caught((): Pinned<Stat> => lstatat_Dir(dir, name.asSlice()), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        const stat = pinned(result.copy());
        if (ISLNK(stat.stMode)) {
          const result = caught((): Pinned<Stat> => sysStat(zStrFromSliceWithNul(letters("/dev\u0000"))), ThrownSysErrorError);
          if (!(result instanceof ThrownSysErrorError)) {
            const dev = pinned(result.copy());
            const it = caught((): Pinned<Stat> => fstat(dir.fd), ThrownSysErrorError);
            if (!(it instanceof ThrownSysErrorError) && it.stDev === dev.stDev && it.stIno === dev.stIno) return null;
          }
        }
      }
      let isTaken: boolean;
      if (!(result instanceof ThrownSysErrorError)) {
        isTaken = true;
      } else if (result instanceof ThrownSysErrorError && result.error.getErrno() === SystemErrno.ENOENT) {
        isTaken = false;
      } else {
        // Root can create files next to /dev/stdout, where there is little room.
        return null;
      }
      const buffer = zeros(64);
      const draftName = caught(() => FileSystem.tmpname(letters("tmp"), buffer, fastRandom()), ThrownSystemErrno);
      let draftName2: Bytes;
      try {
        if (draftName instanceof ThrownSystemErrno) throw draftName;
        draftName2 = draftName;
      } catch (e) {
        if (!(e instanceof ThrownSystemErrno)) throw e;
        unreachable();
      }
      const mode = isTaken ? 0x180 : this.mode();
      let tmpfile: Tmpfile<Bytes, Pinned<Dir>> | ThrownSysErrorError;
      try {
        tmpfile = Tmpfile.openDir(dir, draftName2, DRAFT_FLAGS, mode);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        tmpfile = e;
      }
      if (tmpfile instanceof ThrownSysErrorError) {
        if (tmpfile instanceof ThrownSysErrorError && isTaken) return null;
        if (tmpfile instanceof ThrownSysErrorError) {
          const err = tmpfile.error;
          if (isUnsupported(err) && err.getErrno() !== SystemErrno.EPERM) return null;
        }
        if (!(tmpfile instanceof ThrownSysErrorError)) unreachable();
        const err = tmpfile.error;
        throw new ThrownErrorFailure({ kind: FailureKind.Write, value: err });
      }
      const draft = tmpfile;
      let draftLives = true;
      try {
        const result = caught(() => write(borrow(draft.file.value)), ThrownErrorFailure);
        let failure: Failure;
        if (!(result instanceof ThrownErrorFailure)) {
          const len = result;
          const mode = this.exactMode;
          let placed: true | ThrownSysErrorError;
          if (isTaken) {
            // There is no way back once it has been emptied, as it can be one of the sources.
            let result: usize | ThrownSysErrorError;
            try {
              result = borrow(draft.file.value).preadAll(INIT_TABLE, 0n);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              result = e;
            }
            if (!(result instanceof ThrownSysErrorError) && result === 0 && len !== 0n) {
              placed = new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENOTSUP, TAG_read));
            } else {
              if (!(result instanceof ThrownSysErrorError)) return this.copy(borrow(draft.file.value), len, dir, name.asSlice());
              if (!(result instanceof ThrownSysErrorError)) unreachable();
              const err = result.error;
              placed = new ThrownSysErrorError(err);
            }
          } else if (!isTaken && mode !== null) {
            try {
              fchmod(borrow(draft.file.value).handle, mode);
              draftLives = false;
              draft.close(ownDrop_3).renameToBytes(dir, name.asSlice());
              placed = true;
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              placed = e;
            }
          } else {
            try {
              draftLives = false;
              draft.close(ownDrop_3).renameToBytes(dir, name.asSlice());
              placed = true;
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              placed = e;
            }
          }
          if (!(placed instanceof ThrownSysErrorError)) return len;
          const err = placed.error;
          failure = { kind: FailureKind.Write, value: err };
        } else {
          const failure2 = result.error;
          failure = failure2;
        }
        if (failure.kind === FailureKind.Read) {
          const err = failure.value;
          let unsupported = isUnsupported(err);
          if (unsupported) {
            try {
              tryOutDrafts(dir);
              unsupported = false;
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              unsupported = isUnsupported(e.error);
            }
          }
          if (unsupported) return null;
        }
        if (failure.kind === FailureKind.Write) {
          const err = failure.value;
          let unsupported = isUnsupported(err);
          if (unsupported) {
            try {
              tryOutDrafts(dir);
              unsupported = false;
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              unsupported = isUnsupported(e.error);
            }
          }
          if (unsupported) return null;
        }
        throw new ThrownErrorFailure(failure);
      } finally {
        if (draftLives) dropTmpfileZStrDir(draft);
      }
    } finally {
      if (dirLives) dir.drop();
    }
  }

  /** To what is there, which keeps its owner, its permissions and its other names as with anything else that is written to it. */
  copy(draft: Pinned<SysFileFile>, len: u64, dir: Pinned<Dir>, name: Bytes): u64 {
    try {
      draft.seekTo(0n);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
    }
    let result: Pinned<SysFileFile>;
    try {
      result = this.createAt(dir.fd, name);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
    }
    const file2: Pinned<SysFileFile> = result;
    const file: Pinned<SysFileFile> = file2;
    let result2Lives = true;
    try {
      const isShort = (): boolean => {
        const result = caught((): Pinned<Stat> => file2.stat(), ThrownSysErrorError);
        return !(result instanceof ThrownSysErrorError) && wrapU64(result.stSize) !== len;
      };
      const result = failureOf(() => copyFile(draft.handle, file2.handle), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError) && isShort()) {
        // `copyFileRange()` can take what it cannot do for the end of the file.
        const inputInput: Input = {
          kind: InputKind.File,
          file: { kind: MaybeOwnedFileKind.Borrowed, value: draft.handle },
          start: 0n,
          size: len,
        } as Input;
        let allLives = true;
        try {
          try {
            file2.seekTo(0n);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
          }
          return inputCopyTo(inputInput, file2);
        } finally {
          if (allLives) dropInputInput(inputInput);
        }
      }
      try {
        if (result instanceof ThrownSysErrorError) throw result;
        return len;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
      }
    } finally {
      if (result2Lives) file.drop();
    }
  }

  nameIn(error: Failure): Failure {
    if (error.kind === FailureKind.Write) {
      const err = error.value;
      return { kind: FailureKind.Write, value: err.withPath(this.path) };
    }
    return error;
  }
}

export class Task implements Value {
  constructor(
    public contents: Contents,
    readonly operation: Operation,
    public outcome: Outcome | ThrownErrorFailure,
  ) {}

  moved(): Task {
    return new Task(this.contents, this.operation, this.outcome);
  }

  static start(cx: JsThread, contents: Contents, operation: Operation, options: Pinned<JscStrongStrong> | null): JSValue {
    "use noinline";
    let contentsLives = true;
    try {
      let operationLives = true;
      try {
        if (
          (operation.kind !== OperationKind.Extract || isFullyQualified(operation.path)) &&
          (operation.kind !== OperationKind.Write || isFullyQualified(operation.path))
        ) {
          // It is resolved later on, and what is read has to go by the same directory.
          const ref = new Ref<Contents>(contents);
          contentsPin(ref);
          contents = ref.value;
        }
        const promise = JspromiseStrong.init();
        const value = promise.value();
        contentsLives = false;
        operationLives = false;
        const task = pinned(new Task(contents, operation, { kind: OutcomeKind.NotReadYet }));
        jobSchedule(cx, task, new TaskJs(promise, options));
        return value;
      } finally {
        if (operationLives) dropArchiveOperation(operation);
      }
    } finally {
      if (contentsLives) dropContents(contents);
    }
    unreachable();
  }

  open(this: Pinned<Task>, globs: Lasting<GlobPattern[]> | null): Opened | null {
    const contents = this.contents;
    if (contents.kind === ContentsKind.Packed) return Opened.new(contents.data, contents.known);
    const contentsFiles = contents.files;
    const contentsRecipe = contents.recipe;
    let recipe2: Recipe;
    let format: Format;
    if (contentsRecipe.kind === RecipeKind.Tar) {
      recipe2 = { kind: RecipeKind.Tar, gzip: null };
      format = Format.Tar;
    } else {
      const settings = contentsRecipe.value;
      const compression: Compression = { kind: CompressionKind.Store };
      const settings2 = new Settings(compression, settings.timeZone, settings.dosTime);
      recipe2 = { kind: RecipeKind.Zip, value: settings2 };
      format = Format.Zip;
    }
    const format2 = format;
    const mayMatch = (globs: Lasting<GlobPattern[]>, name: Bytes): boolean => {
      if (format2 === Format.Zip) {
        const file = destinationOf(name, isDirectory(name));
        if (file !== null && !endsWithText(file.bytes(), "/")) return matchGlobPatterns(globs, file.bytes());
        return true;
      }
      // Any other name can read back in another form.
      const isPlain2 =
        isAscii(name) &&
        !containsChar(name, 0) &&
        isSomeAnd(destinationOf(name, false), destinationOf2 => isSame(destinationOf2.bytes(), name));
      return !isPlain2 || matchGlobPatterns(globs, name);
    };
    let files2: Lasting<Pinned<NewFile>[]>;
    if (globs !== null) {
      const all = pinned(new Vec<Pinned<NewFile>>());
      for (const file of contentsFiles) {
        if (!mayMatch(globs, file.name)) continue;
        all.push(file.clone());
      }
      files2 = all.all();
    } else {
      files2 = contentsFiles;
    }
    const packed: AsRef = new VecU8AsAsRef(toVec(files2, recipe2));
    return new Opened({ kind: InputKind.Memory, value: packed }, { kind: KnownKind.Certain, value: format2 });
  }

  read(this: Pinned<Task>, globs: Lasting<GlobPattern[]> | null, read: (a: Opened, b: Pinned<Reading>) => Outcome): Outcome {
    const contents = this.contents;
    const reading: Pinned<Reading> = contents.kind === ContentsKind.Packed ? contents.reading.clone() : Reading.default();
    const reading2: Pinned<Reading> = reading;
    const open = this.open(globs);
    if (open !== null) {
      const f = (opened: Opened): Outcome => {
        return read(opened, reading2);
      };
      return f(open);
    }
    const result: Outcome = { kind: OutcomeKind.NotReadYet } as Outcome;
    if (result instanceof ThrownErrorFailure) throw result;
    return result;
  }

  make(this: Pinned<Task>): Outcome {
    const contents = this.contents;
    if (contents.kind === ContentsKind.Loose) {
      const files = contents.files;
      return { kind: OutcomeKind.Bytes, value: toVec(files, contents.recipe) };
    }
    const { data: data2, known: known2, gzip } = contents;
    const opened = Opened.new(data2, known2);
    if (opened === null) return { kind: OutcomeKind.NotReadYet };
    let openedLives = true;
    try {
      opened.checkClaim();
      if (gzip !== null) return { kind: OutcomeKind.Bytes, value: archiveGzip(opened.all(pinned(new Buf())), gzip) };
      if (gzip === null && data2.blob.needsToReadFile()) {
        openedLives = false;
        return { kind: OutcomeKind.Bytes, value: opened.intoVec() };
      }
      return { kind: OutcomeKind.Ready };
    } finally {
      if (openedLives) opened.dropSelf();
    }
  }

  /** Returns what it was. */
  setDrained(this: Pinned<Task>, to: boolean): boolean {
    const contents = this.contents;
    if (contents.kind === ContentsKind.Packed) {
      const { data, isDrained } = contents;
      if (!data.blob.isS3()) return Relaxed.exchange(isDrained, 0, to);
    }
    return false;
  }

  readyBlob(this: Pinned<Task>): Pinned<Located> {
    "use inline";
    const contents = this.contents;
    if (contents.kind === ContentsKind.Packed) return contents.data;
    unreachable();
  }

  write(this: Pinned<Task>, file: NewArchiveFile): Outcome {
    const contents = this.contents;
    let streamed: u64 | null;
    switch (contents.kind) {
      case ContentsKind.Loose: {
        const files = contents.files;
        const recipe = contents.recipe;
        streamed = file.stream(draft => toFile(files, recipe, draft));
        break;
      }
      case ContentsKind.Packed:
        if (contents.gzip === null) {
          const { data, known } = contents;
          if (data.blob.needsToReadFile()) {
            const opened = Opened.new(data, known);
            if (opened !== null) {
              opened.checkClaim();
              streamed = file.stream(draft => inputCopyTo(opened.input, draft));
              break;
            }
          }
        }
        streamed = null;
        break;
    }
    if (streamed !== null) return { kind: OutcomeKind.Written, value: streamed };
    const made = this.make();
    let bytes: Bytes;
    if (made.kind === OutcomeKind.Bytes) bytes = made.value.bytes();
    else if (made.kind === OutcomeKind.Ready) bytes = this.readyBlob().blob.sharedView();
    else return made;
    const bytes2 = bytes;
    let written: true | ThrownSysErrorError;
    try {
      const create = file.create();
      const f = (file: Pinned<SysFileFile>): void => {
        try {
          file.writeAll(bytes2);
          return;
        } finally {
          file.drop();
        }
      };
      f(create);
      written = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      written = e;
    }
    try {
      if (written instanceof ThrownSysErrorError) throw written;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
    }
    return { kind: OutcomeKind.Written, value: u64(bytes2.length) };
  }

  /** By `Bun.write()`, which copies all of a file, and empties the destination first. */
  canBeCopiedTo(this: Pinned<Task>, destination: Pinned<Located>): boolean {
    // On Windows, it spares the source, and to follow a symlink to a pipe is to connect to it.
    const destination2 = destination.onDisk;
    const contents = this.contents;
    if (contents.kind === ContentsKind.Packed && contents.gzip === null) {
      const { data, known } = contents;
      const source = data.onDisk;
      if (source !== null && source.isWholeFileBesides(destination2)) {
        const opened = Opened.new(data, known);
        if (opened !== null) {
          try {
            opened.checkClaim();
            return true;
          } finally {
            opened.dropSelf();
          }
        }
      }
    }
    return false;
  }

  work(this: Pinned<Task>): Outcome {
    "use noinline";
    const operation = this.operation;
    switch (operation.kind) {
      case OperationKind.Extract: {
        const { path, globs, restoresTimes } = operation;
        const globs2 = globs !== null ? globs.all() : null;
        return this.read(globs2, (opened: Opened, reading: Pinned<Reading>) => {
          return opened.extract(path, globs2, restoresTimes, reading);
        });
      }
      case OperationKind.Files: {
        const globs = operation.globs;
        const globs2 = globs !== null ? globs.all() : null;
        return this.read(globs2, (opened: Opened, reading: Pinned<Reading>) => {
          return { kind: OutcomeKind.Files, value: opened.files(globs2, reading) };
        });
      }
      case OperationKind.Blob:
        return this.make();
      case OperationKind.Bytes: {
        const outcome = this.make();
        if (outcome.kind === OutcomeKind.Ready) return { kind: OutcomeKind.Bytes, value: tryToVec(this.readyBlob().blob.sharedView()) };
        return outcome;
      }
      case OperationKind.Write: {
        const path = operation.path;
        const resolved = pinned(GenericPath.fromU8(path));
        resolved.addCurrentDrive();
        const file = new NewArchiveFile(path, resolved, /* usualMode */ 420, /* exactMode */ null, /* mkdirp */ false);
        try {
          return this.write(file);
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          throw new ThrownErrorFailure(file.nameIn(e.error));
        }
      }
      case OperationKind.WriteToBlob: {
        const { destination, mkdirp, mode } = operation;
        const path = destination.path();
        const resolved = caught(() => (path !== null ? path.resolved() : null), ThrownSysErrorError);
        let resolved2: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
        try {
          if (resolved instanceof ThrownSysErrorError) throw resolved;
          resolved2 = resolved;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
        }
        if (this.canBeCopiedTo(destination)) return { kind: OutcomeKind.Ready };
        const file =
          path !== null && resolved2 !== null
            ? new NewArchiveFile(path.getGiven(), resolved2, /* usualMode */ DEFAULT_PERMISSION, mode, mkdirp ?? true)
            : null;
        if (file !== null && file.isSameToOpenat() && file.isRegular() !== false) {
          try {
            return this.write(file);
          } catch (e) {
            if (!(e instanceof ThrownErrorFailure)) throw e;
            throw new ThrownErrorFailure(file.nameIn(e.error));
          }
        }
        return this.make();
      }
    }
  }

  nameIn(this: Pinned<Task>, error: Failure): Failure {
    "use inline";
    const contents = this.contents;
    if (contents.kind === ContentsKind.Packed) {
      const range = contents.data.onDisk;
      if (range !== null) return range.nameIn(error);
    }
    return error;
  }

  errorToJs(this: Pinned<Task>, error: Failure): JSValue {
    if (!(this.operation.kind === OperationKind.Extract && error.kind === FailureKind.Write)) return errorToJs(error);
    const err = error.value;
    const shown = errorToSystemError(err);
    // The path is that of an entry, and the message is to have no bytes of the archive in it.
    const errno = err.getErrno();
    shown.message =
      errno === SystemErrno.EXDEV
        ? CoreString.staticString("A symlink in the destination is absolute or leads outside of it")
        : errorToSystemError(err.withoutPath()).message;
    return shown.toErrorInstance();
  }

  value(this: Pinned<Task>, cx: JsThread, made: Outcome, extraOptions: JSValue | null): JSValue {
    let archiveTaskPartLives = true;
    try {
      let blob: Blob;
      switch (made.kind) {
        case OutcomeKind.NotReadYet:
        case OutcomeKind.NotExtracted:
          unreachable();
        case OutcomeKind.Extracted: {
          const count = made.value;
          return JSValue.jsNumber(count);
        }
        case OutcomeKind.Files: {
          const files = made.value;
          return filesToJs(files);
        }
        case OutcomeKind.Written: {
          const len = made.value;
          const operation = this.operation;
          if (operation.kind !== OperationKind.WriteToBlob) return JSVALUE_UNDEFINED;
          using destination = operation.destination.toBlob();
          const path = destination.storePath() ?? NOTHING;
          noteOpenedForWrite(path, true);
          return JSValue.jsNumber(Number(len));
        }
        case OutcomeKind.Bytes: {
          const bytes = made.value;
          if (this.operation.kind === OperationKind.Bytes) return JSValue.createBuffer(bytes);
          const madeBytes = made.value;
          blob = blobOf(madeBytes);
          break;
        }
        case OutcomeKind.Ready:
          blob = this.readyBlob().toBlob();
          break;
      }
      let blobLives = true;
      try {
        const operation = this.operation;
        if (operation.kind !== OperationKind.WriteToBlob) {
          blobLives = false;
          return intoJs(blob);
        }
        const { destination, mkdirp, mode } = operation;
        archiveTaskPartLives = false;
        try {
          const options = new WriteFileOptions(mkdirp, extraOptions, mode);
          using destination2 = destination.toBlob();
          // No more of a file is copied than the destination is known to hold.
          destination2.offset = 0n;
          destination2.size = MAX_SIZE;
          return writeFileWithSourceDestination(cx, blob, destination2, options);
        } finally {
          dropLocated(destination);
        }
      } finally {
        if (blobLives) dropWebcoreTypesBlob(blob);
      }
      unreachable();
    } finally {
      dropContents(this.contents);
      if (archiveTaskPartLives) dropArchiveOperation(this.operation);
    }
    unreachable();
  }

  static run(
    task: Pinned<Task>,
    done: Running<Pinned<Task>, Gc<Ref<JobArchiveTask>>>,
  ): Running<Pinned<Task>, Gc<Ref<JobArchiveTask>>> | null {
    "use noinline";
    let result: Outcome | ThrownErrorFailure;
    try {
      try {
        result = task.work();
      } catch (e) {
        if (!(e instanceof ThrownErrorFailure)) throw e;
        throw new ThrownErrorFailure(task.nameIn(e.error));
      }
    } catch (e) {
      if (!(e instanceof ThrownErrorFailure)) throw e;
      result = e;
    }
    task.outcome = result;
    const outcome = task.outcome;
    if (!(outcome instanceof ThrownErrorFailure) && outcome.kind === OutcomeKind.Bytes) {
    }
    return done;
  }

  static jobContextThen(task: Pinned<Task>, js: TaskJs, cx: JsThread): void {
    "use noinline";
    let taskLives = true;
    try {
      let result: Outcome | ThrownErrorFailure;
      try {
        const old = task.outcome;
        task.outcome = { kind: OutcomeKind.NotReadYet } as Outcome | ThrownErrorFailure;
        result = old;
      } catch (e) {
        if (!(e instanceof ThrownErrorFailure)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownErrorFailure) && result.kind === OutcomeKind.NotReadYet && task.setDrained(true)) {
        const error = jsGlobalObjectErr(
          ERROR_CODE_INVALID_STATE,
          "Archive: what is not a regular file can be read only once. Pass its bytes() to use it more often",
        );
        js.promise.rejectWithAsyncStack(error.toJs());
        return;
      }
      if (!(result instanceof ThrownErrorFailure) && result.kind === OutcomeKind.NotReadYet) {
        using blob = task.readyBlob().toBlob();
        taskLives = false;
        const waiting = pinned(new WaitingForBytes(task.moved(), js, /* global */ BackRef2.new(), scriptExecutionContextId(cx.context)));
        readBytesToHandler(blob, waiting, cx);
        return;
      }
      if (!(result instanceof ThrownErrorFailure) && result.kind === OutcomeKind.NotExtracted) {
        const error = jsGlobalObjectCreateErrorInstance("ReadError");
        js.promise.rejectWithAsyncStack(error);
        return;
      }
      if (!(result instanceof ThrownErrorFailure)) {
        const outcome = result as Outcome;
        let value: JSValue | ThrownJsError;
        try {
          taskLives = false;
          const options = js.options;
          value = task.value(cx, outcome, options !== null ? options.get() : null);
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          value = e;
        }
        js.promise.settle(value);
        return;
      }
      if (!(result instanceof ThrownErrorFailure)) unreachable();
      const error = result.error;
      const taskError = task.errorToJs(error);
      js.promise.rejectWithAsyncStack(taskError);
      return;
    } finally {
      if (taskLives) dropArchiveTask(task);
    }
  }
}

export class TaskJs implements Value {
  constructor(
    readonly promise: Pinned<JspromiseStrong>,
    /** Of a write to S3. */
    readonly options: Pinned<JscStrongStrong> | null,
  ) {}
}

export class WaitingForBytes implements Value {
  constructor(
    readonly task: Inline<Pinned<Task>>,
    readonly js: TaskJs,
    readonly global: BackRef2,
    readonly context: ContextId,
  ) {}

  static onReadBytes(self: Pinned<WaitingForBytes>, result: ReadBytesResult): void {
    let selfPartLives = true;
    try {
      if (result.kind === ReadBytesResultKind.Ok) {
        const bytes = result.value;
        const contents = self.task.contents;
        if (contents.kind === ContentsKind.Packed) {
          const data = contents.data;
          const next = Located.new(blobOf(bytes));
          dropLocated(data);
          data.become(next);
        }
        const cx = jsGlobalObjectJsThread(virtualMachineContextOf(bunVm(), self.context));
        selfPartLives = false;
        jobSchedule(cx, self.task, self.js);
        return;
      }
      const error = result.value;
      self.task.setDrained(false);
      const error2 = error.toErrorInstance();
      self.js.promise.rejectWithAsyncStack(error2);
      return;
    } finally {
      if (selfPartLives) dropArchiveTask(self.task);
    }
  }
}

function filesToJs(files: Pinned<Vec<FileEntry>>): JSValue {
  const map = jsMapCreate();
  const mapRef = jsMapFromJs(map)!;
  for (const entry of files.all()) {
    const blob = createWithBytesAndAllocator(entry.data, false);
    let blobLives = true;
    try {
      blob.isJsdomFile = true;
      const value = cloneUtf8(entry.path);
      blob.name.swapWith(value);
      const modified = entry.modified;
      const lastModified = modified.kind === ModifiedKind.Ms ? modified.value : dosTimeToMs(modified.value);
      blob.lastModified = lastModified;
      const nameJs = stringToJs(blob.name);
      blobLives = false;
      const blobJs = intoJs(blob);
      jsMapSet(mapRef, nameJs, blobJs);
    } finally {
      if (blobLives) dropWebcoreTypesBlob(blob);
    }
  }
  return map;
}

export function errorToJs(error: Failure): JSValue {
  let error2: Pinned<ZipErrorError>;
  matched: {
    let err: Pinned<SysErrorError>;
    arm: {
      switch (error.kind) {
        case FailureKind.Zip:
          error2 = error.value;
          break matched;
        case FailureKind.Read:
          err = error.value;
          break arm;
        case FailureKind.Write:
          err = error.value;
          break arm;
        case FailureKind.Alloc:
          return jsGlobalObjectCreateOutOfMemoryError();
        case FailureKind.OptionForZip:
          return jsGlobalObjectErr(ERROR_CODE_INVALID_ARG_VALUE, `${formatted(f => failureFmt(error, f))}`).toJs();
        default:
          return jsGlobalObjectCreateErrorInstance(`${formatted(f => failureFmt(error, f))}`);
      }
      unreachable();
    }
    return jscErrorToJs(err);
  }
  let code: u16;
  let what: string;
  switch (problemKind(error2.problem)) {
    case Kind.InvalidArchive:
      code = ERROR_CODE_ZIP_INVALID_ARCHIVE;
      what = "invalid ZIP archive";
      break;
    case Kind.UnsupportedFeature:
      code = ERROR_CODE_ZIP_UNSUPPORTED_FEATURE;
      what = "unsupported ZIP feature";
      break;
    case Kind.MissingPassword:
      code = ERROR_CODE_ZIP_MISSING_PASSWORD;
      what = "missing ZIP password";
      break;
    case Kind.InvalidPassword:
      code = ERROR_CODE_ZIP_INVALID_PASSWORD;
      what = "invalid ZIP password";
      break;
    case Kind.InvalidEncodedData:
      code = ERROR_CODE_ENCODING_INVALID_ENCODED_DATA;
      what = "The encoded data was not valid";
      break;
    case Kind.CorruptEntry:
      code = ERROR_CODE_ZIP_ENTRY_CORRUPT;
      what = "ZIP entry is corrupt";
      break;
    case Kind.EntryTooLarge:
      code = ERROR_CODE_ZIP_ENTRY_TOO_LARGE;
      what = "ZIP entry exceeds the allowed size";
      break;
    case Kind.ArchiveTooLarge:
      code = ERROR_CODE_ZIP_ARCHIVE_TOO_LARGE;
      what = "ZIP archive structure exceeds the allowed size";
      break;
    default:
      return jsGlobalObjectCreateOutOfMemoryError();
  }
  return jsGlobalObjectErr(code, `${what}: ${displayed(error2)}`).toJs();
}

/** One pattern of the `glob` option. */
class GlobPattern implements Value {
  constructor(
    /** It started with `!`, which isn't part of `glob`. */
    readonly isNegative: boolean,
    readonly glob: Prepared<Bytes>,
    /** For what is `extract::folded`. Only of a negative one, where file systems usually ignore case. */
    readonly folded: Prepared<Bytes> | null,
  ) {}

  static new(pattern: Bytes): GlobPattern {
    const positive = stripPrefix(pattern, "!");
    const isNegative = positive !== null;
    const pattern2 = positive ?? pattern;
    let pattern3: Bytes = pattern2;
    for (;;) {
      const rest = stripPrefix(pattern3, "./");
      if (!(rest !== null && rest.length >= 1)) break;
      pattern3 = rest;
    }
    // `[A-Z]` is there to tell case apart.
    const glob = Prepared.new(kept(pattern3));
    const path: Bytes | null =
      USUALLY_IGNORES_CASE && isNegative && pattern3.length !== 0 && !containsChar(pattern3, ch("[")) ? pattern3 : null;
    let prepared: Prepared<Bytes> | null;
    if (path !== null) {
      const self = destinationFolded(path);
      prepared = Prepared.new(kept(self.asSlice()));
    } else {
      prepared = null;
    }
    return new GlobPattern(isNegative, glob, prepared);
  }

  excludes(pathname: Bytes): boolean {
    "use inline";
    return this.isNegative && this.glob.getPattern().length !== 0 && this.glob.match(pathname).matches;
  }
}

const USUALLY_IGNORES_CASE: boolean = false;

function judge(patterns: Lasting<GlobPattern[]>, pathname: Bytes): Verdict {
  let folded: Pinned<GenericPath<Pinned<HeapBackend>>> | null = null;
  let left = patterns;
  if (USUALLY_IGNORES_CASE) {
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const pattern = left2[0].folded;
      if (pattern === null) continue;
      if (folded === null) folded = destinationFolded(pathname);
      if (pattern.match(folded.asSlice()).matches) {
        found = true;
        break;
      }
    }
    if (found) return Verdict.Excluded;
  }
  if (matchGlobPatterns(patterns, pathname)) return Verdict.Selected;
  if (patterns.some(x => x.excludes(pathname))) return Verdict.Excluded;
  return Verdict.NotSelected;
}

/**
 * Match a path against multiple glob patterns with support for negative patterns.
 * Positive patterns: at least one must match for the path to be included.
 * Negative patterns (starting with "!"): if any matches, the path is excluded.
 * Returns true if the path should be included, false if excluded.
 */
function matchGlobPatterns(patterns: Lasting<GlobPattern[]>, pathname: Bytes): boolean {
  let hasPositivePatterns: boolean = false;
  let matchesPositive: boolean = false;
  for (const pattern of patterns) {
    if (pattern.isNegative) {
      // Negative pattern - if it matches, exclude the file
      if (pattern.excludes(pathname)) return false;
    } else {
      // Positive pattern - at least one must match
      hasPositivePatterns = true;
      if (pattern.glob.match(pathname).matches) matchesPositive = true;
    }
  }
  // If there are no positive patterns, include everything (that wasn't excluded)
  // If there are positive patterns, at least one must match
  return !hasPositivePatterns || matchesPositive;
}

const enum SourceKind {
  Whole,
  Pieces,
}
type Source =
  | { readonly kind: SourceKind.Whole; readonly value: Pinned<MemoryDecoder> }
  | { readonly kind: SourceKind.Pieces; readonly value: Pinned<Decoder> };

function typeName(filetype: u32): string | null {
  switch (filetype) {
    case IFREG:
      return "file";
    case IFDIR:
      return "directory";
    case IFLNK:
      return "symlink";
    case IFCHR:
      return "character-device";
    case IFBLK:
      return "block-device";
    case IFIFO:
      return "fifo";
    default:
      return null;
  }
}

/** A long name is cut short, with what tells it from another. */
function writeName(log: string, name: Bytes): string {
  if (name.length <= LONGEST) {
    const formatter = new Formatter();
    let found: boolean = true;
    for (const item of name) {
      let x: true | null;
      matched: {
        switch (item) {
          case 9:
            formatter.add("\\t");
            x = true;
            break matched;
          case 13:
            formatter.add("\\r");
            x = true;
            break matched;
          case 10:
            formatter.add("\\n");
            x = true;
            break matched;
          case ch("\\"):
          case ch("'"):
          case ch('"'):
            formatter.add(`\\${utf8Of(item)}`);
            x = true;
            break matched;
        }
        if (item >= ch(" ") && item <= ch("~")) {
          formatter.add(utf8Of(item));
          x = true;
          break matched;
        }
        const how = Formatter.with(1761607712, 2, null);
        formatter.add(`\\x${how.number(item.toString(16), "0x")}`);
        x = true;
      }
      if (x === null) {
        found = false;
        break;
      }
    }
    log = log + `"${formatter.text}"`;
    return log;
  }
  const formatter = new Formatter();
  let found: boolean = true;
  for (let i = 0; i < SHOWN; i++) {
    const c = name[i];
    let x: true | null;
    matched: {
      switch (c) {
        case 9:
          formatter.add("\\t");
          x = true;
          break matched;
        case 13:
          formatter.add("\\r");
          x = true;
          break matched;
        case 10:
          formatter.add("\\n");
          x = true;
          break matched;
        case ch("\\"):
        case ch("'"):
        case ch('"'):
          formatter.add(`\\${utf8Of(c)}`);
          x = true;
          break matched;
      }
      if (c >= ch(" ") && c <= ch("~")) {
        formatter.add(utf8Of(c));
        x = true;
        break matched;
      }
      const how = Formatter.with(1761607712, 2, null);
      formatter.add(`\\x${how.number(c.toString(16), "0x")}`);
      x = true;
    }
    if (x === null) {
      found = false;
      break;
    }
  }
  const how = Formatter.with(1761607712, 8, null);
  log = log + `"${formatter.text}"... ${name.length} bytes crc32=${how.number(crc32(0, name).toString(16), "0x")}`;
  return log;
}

const LONGEST: usize = 300;
const SHOWN: usize = 32;

/** Contents that follow each other, however many pieces they came in. */
class Run implements Value {
  constructor(
    public offset: i64,
    public len: i64,
  ) {}

  become(this: Pinned<Run>, other: Run): void {
    this.offset = other.offset;
    this.len = other.len;
  }

  static default(): Pinned<Run> {
    return new Run(0n, 0n);
  }

  flush(this: Pinned<Run>, log: Ref<string>): void {
    "use inline";
    if (this.len !== 0n) {
      log.value = log.value + `  data ${this.offset}+${this.len}\n`;
    }
    this.become(Run.default());
  }
}

export function readTar(data: Bytes, options: ReadTarOptions): string {
  const readerOptions = new TarReaderOptions(
    options.npm ? Dialect.Npm : Dialect.General,
    options.windows ? Charset.Utf8 : Charset.Ascii,
    options.macos,
  );
  let opened: Source | ThrownTarErrorError;
  if (options.stream) {
    const startsWith2 = Decoder.new(readerOptions, startsWith(data, READ_TAR_TABLE));
    let e: ThrownTarErrorError;
    if (startsWith2 instanceof ThrownTarErrorError) {
      e = startsWith2;
      opened = e;
    } else {
      opened = { kind: SourceKind.Pieces, value: startsWith2 };
    }
  } else {
    const result = MemoryDecoder.new(data, readerOptions);
    let e: ThrownTarErrorError;
    if (result instanceof ThrownTarErrorError) {
      e = result;
      opened = e;
    } else {
      opened = { kind: SourceKind.Whole, value: result };
    }
  }
  if (opened instanceof ThrownTarErrorError) {
    const err = opened.error;
    return `refused: ${formatted(f => errorFmt(err, f))}\n`;
  }
  const source2 = opened;
  let log: string = "";
  // `data[pos..end]` has arrived and was not taken yet.
  let pos: usize = 0;
  let end: usize = 0;
  let index: usize = 0;
  let crc: u32 = 0;
  let run = Run.default();
  for (;;) {
    let skip: boolean = false;
    const ended = end === data.length && (!options.lateEnd || pos === end);
    let next: [usize, Event] | ThrownTarErrorError;
    if (source2.kind === SourceKind.Whole) {
      const reader = source2.value;
      const result = reader.next();
      let e: ThrownTarErrorError;
      if (result instanceof ThrownTarErrorError) {
        e = result;
        next = e;
      } else {
        next = [0, result];
      }
    } else {
      next = source2.value.next(data.subarray(pos, end), ended);
    }
    if (next instanceof ThrownTarErrorError) {
      const err = next.error;
      const ref = new Ref<string>(log);
      run.flush(ref);
      log = ref.value;
      log = log + `error: ${formatted(f => errorFmt(err, f))}\n`;
      return log;
    }
    const [used, event] = next as [usize, Event];
    switch (event.kind) {
      case EventKind.NeedInput: {
        if (ended) {
          log += "error: the reader wants more input than there is\n";
          return log;
        }
        let x: usize;
        if ((options.pieceSize as usize) === 0) {
          x = data.length;
        } else {
          const size = options.pieceSize as usize;
          x = Math.min(saturatingAddUsize(end, size), data.length);
        }
        end = x;
        break;
      }
      case EventKind.Entry: {
        const entry = event.value;
        const name = typeName(entry.filetype());
        if (name !== null) {
          log += name;
        } else {
          log = log + `type-${entry.filetype().toString(8)}`;
        }
        log = log + ` perm=${entry.perm().toString(8)} size=${entry.size} mtime=${entry.getMtime()} path=`;
        const wide = pinned(new Vec<u16>());
        if ((options.windows as boolean) && !(toUtf16(entry, wide) instanceof ThrownTarErrorError)) {
          // A name that is not UTF-8 has one unit for each byte.
          let name: Pinned<Buf>;
          if (entry.pathIsUtf8) {
            const iterator: Pinned<DecodeUtf16> = new DecodeUtf16(wide.all(), null);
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
            name = Buf.ofText(textOf(vec.all()));
          } else {
            const all = wide.all();
            const buf = pinned(new Buf());
            buf.reserve(all.length);
            for (const item of all) buf.push(item & 255);
            name = buf;
          }
          const ref = new Ref<string>(log);
          ref.value = writeName(ref.value, name.bytes());
          log = ref.value;
        } else {
          const ref = new Ref<string>(log);
          ref.value = writeName(ref.value, entry.getPath());
          log = ref.value;
        }
        // Nothing reads a link's target on Windows.
        const target = entry.symlink();
        if (target !== null && !options.windows) {
          log += " -> ";
          const ref = new Ref<string>(log);
          ref.value = writeName(ref.value, target);
          log = ref.value;
        }
        log += utf8Of(10);
        switch (options.skip) {
          case ReadTarSkip.None:
            skip = false;
            break;
          case ReadTarSkip.All:
            skip = true;
            break;
          case ReadTarSkip.Odd:
            skip = index % 2 === 1;
            break;
          default:
            skip = entry.filetype() !== IFREG;
            break;
        }
        index++;
        crc = 0;
        run = Run.default();
        break;
      }
      case EventKind.Data: {
        const { offset, bytes } = event;
        crc = crc32(crc, bytes);
        if (offset !== wrapI64(run.offset + run.len)) {
          const ref = new Ref<string>(log);
          run.flush(ref);
          log = ref.value;
          run.offset = offset;
        }
        run.len = wrapI64(run.len + i64(bytes.length));
        break;
      }
      case EventKind.EndOfEntry: {
        const size = event.size;
        const ref = new Ref<string>(log);
        run.flush(ref);
        log = ref.value;
        const how = Formatter.with(1761607712, 8, null);
        log = log + `  end ${size} crc32=${how.number(crc.toString(16), "0x")}\n`;
        break;
      }
      case EventKind.EndOfArchive:
        log += "end\n";
        return log;
    }
    pos += used;
    if (skip) {
      log += "  skipped\n";
      if (source2.kind === SourceKind.Whole) source2.value.skipEntry();
      else source2.value.skipEntry();
    }
  }
}

function writeFiles(
  out: (a: Bytes) => void,
  files: Pinned<Vec<WriteTarFile>>,
  names: Bytes,
  contents: Bytes,
  options: WriteTarOptions,
): WriterFn | ThrownTarErrorError {
  let writer = WriterFn.new(out, options.windows ? Names.Utf8 : Names.Binary);
  const all = files.all();
  const iterator = split(names, letters("\u0000"));
  let count = 0;
  while (count < all.length) {
    const path = iterator.next();
    if (path === null) break;
    const i = count++;
    const file = all[i];
    const ref = new Ref<WriterFn>(writer);
    const result = writerHeader(ref, new TarWriterFile(path, u64OfFloat(file.size), file.perm, i64OfFloat(file.mtime)));
    writer = ref.value;
    if (result instanceof ThrownTarErrorError) return result;
    const at = Math.min(file.given, contents.length);
    const given = contents.subarray(0, at);
    const rest = contents.subarray(at);
    contents = rest;
    const size = Math.max(options.writeSize, 1);
    const count2 = Math.trunc((given.length + size - 1) / size);
    for (let i2 = 0; i2 < count2; i2++) {
      const piece = given.subarray(i2 * size, Math.min(i2 * size + size, given.length));
      const ref = new Ref<WriterFn>(writer);
      const refData = writerData(ref, piece);
      writer = ref.value;
      if (refData instanceof ThrownTarErrorError) return refData;
    }
  }
  return writer;
}

function writeFiles_GzipEncoderVecU8(
  out: Pinned<EncoderVecU8>,
  files: Pinned<Vec<WriteTarFile>>,
  names: Bytes,
  contents: Bytes,
  options: WriteTarOptions,
): Pinned<Writer<Pinned<EncoderVecU8>>> | ThrownTarErrorError {
  const writer = pinned(Writer.new(out, options.windows ? Names.Utf8 : Names.Binary));
  const all = files.all();
  const iterator = split(names, letters("\u0000"));
  let count = 0;
  while (count < all.length) {
    const path = iterator.next();
    if (path === null) break;
    const i = count++;
    const file = all[i];
    const result = writer.header(new TarWriterFile(path, u64OfFloat(file.size), file.perm, i64OfFloat(file.mtime)));
    if (result instanceof ThrownTarErrorError) return result;
    const at = Math.min(file.given, contents.length);
    const given = contents.subarray(0, at);
    const rest = contents.subarray(at);
    contents = rest;
    const size = Math.max(options.writeSize, 1);
    const count2 = Math.trunc((given.length + size - 1) / size);
    for (let i2 = 0; i2 < count2; i2++) {
      const piece = given.subarray(i2 * size, Math.min(i2 * size + size, given.length));
      const data = writer.data(piece);
      if (data instanceof ThrownTarErrorError) return data;
    }
  }
  return writer;
}

function writeFiles_VecU8(
  out: Pinned<Buf>,
  files: Pinned<Vec<WriteTarFile>>,
  names: Bytes,
  contents: Bytes,
  options: WriteTarOptions,
): Pinned<Writer<Pinned<Buf>>> | ThrownTarErrorError {
  const writer = pinned(Writer.new<Pinned<Buf>>(out, options.windows ? Names.Utf8 : Names.Binary));
  const all = files.all();
  const iterator = split(names, letters("\u0000"));
  let count = 0;
  while (count < all.length) {
    const path = iterator.next();
    if (path === null) break;
    const i = count++;
    const file = all[i];
    const result = writer.headerBuf(new TarWriterFile(path, u64OfFloat(file.size), file.perm, i64OfFloat(file.mtime)));
    if (result instanceof ThrownTarErrorError) return result;
    const at = Math.min(file.given, contents.length);
    const given = contents.subarray(0, at);
    const rest = contents.subarray(at);
    contents = rest;
    const size = Math.max(options.writeSize, 1);
    const count2 = Math.trunc((given.length + size - 1) / size);
    for (let i2 = 0; i2 < count2; i2++) {
      const piece = given.subarray(i2 * size, Math.min(i2 * size + size, given.length));
      const data = writer.data(piece);
      if (data instanceof ThrownTarErrorError) return data;
    }
  }
  return writer;
}

export function writeTar(files: Pinned<Vec<WriteTarFile>>, names: Bytes, contents: Bytes, options: WriteTarOptions): JSValue {
  const level = options.gzipLevel;
  let written: Pinned<Buf> | ThrownTarErrorError;
  if (!options.finish) {
    const written2 = pinned(new Buf());
    const sink = (bytes: Bytes): void => {
      written2.add(bytes);
    };
    const sinkWriteFiles = writeFiles(sink, files, names, contents, options);
    let e: ThrownTarErrorError;
    let result: true | ThrownTarErrorError;
    if (sinkWriteFiles instanceof ThrownTarErrorError) {
      e = sinkWriteFiles;
      result = e;
    } else {
      result = true;
    }
    let e2: ThrownTarErrorError;
    if (result instanceof ThrownTarErrorError) {
      e2 = result;
      written = e2;
    } else {
      written = written2;
    }
  } else if (level === null) {
    let e: ThrownTarErrorError;
    tried: {
      const writeFiles2 = writeFiles_VecU8(new Buf(), files, names, contents, options);
      if (writeFiles2 instanceof ThrownTarErrorError) {
        e = writeFiles2;
      } else {
        const finish = writeFiles2.finish(true);
        if (finish instanceof ThrownTarErrorError) {
          e = finish;
        } else {
          written = finish;
          break tried;
        }
      }
      written = e;
    }
  } else {
    if (level === null) unreachable();
    let e: ThrownTarErrorError;
    tried: {
      const out = EncoderVecU8.new(new Buf(), level);
      if (out instanceof ThrownTarErrorError) {
        e = out;
      } else {
        const outWriteFiles = writeFiles_GzipEncoderVecU8(out, files, names, contents, options);
        if (outWriteFiles instanceof ThrownTarErrorError) {
          e = outWriteFiles;
        } else {
          const finish = outWriteFiles.finish(false);
          if (finish instanceof ThrownTarErrorError) {
            e = finish;
          } else {
            const finish2 = finish.finish();
            if (finish2 instanceof ThrownTarErrorError) {
              e = finish2;
            } else {
              written = finish2;
              break tried;
            }
          }
        }
      }
      written = e;
    }
  }
  let e: ThrownTarErrorError;
  if (written instanceof ThrownTarErrorError) {
    e = written;
    const formatter = new Formatter();
    errorFmt(e.error, formatter);
    throw new ThrownBindgenError(jsHeapError(formatter.text));
  }
  return jsHeapCreateBuffer(written.bytes());
}
