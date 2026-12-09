"use on demand";
import { Buf, bytesOf32, bytesOf64, stripPrefix, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, orderOf, unfailing, unreachable } from "../../rust/core.ts";
import { displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { divCeil, maxI64, nextMultipleOf, parseU32, usizeOf } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { boxed, loadedAll, storedAll } from "../../rust/pointers.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Vec, mappedList, only, pinned, roomy, sortPart } from "../../rust/vec.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { bitsOf32, catchUp, i64, latin1, letters, load16, load32, load64, store32, store64, u64, wrapU64 } from "dough";
import { AsyncHTTP, InitOpts, OutputKind, ProxySettings, Side, ThrownHttpErrorError, outputKindIsFileInStandaloneMode } from "../ahead.ts";
import { bunAotLogPartOutsideStages } from "../aot/interface/linked.ts";
import { ThrownArchiveErrorError } from "../archive/error.ts";
import { ExtractOptions, archiverExtractToDir } from "../archive/index.ts";
import { jsonValueAsStr } from "../ast/e.ts";
import { DataKind } from "../ast/expr.ts";
import { Log, Source, newStoreResetGuard } from "../ast/index.ts";
import { Loader as LoaderLoader, loaderIsJavascriptLike } from "../ast/loader.ts";
import { storeRefGet2 } from "../ast/nodes.ts";
import { IS_LINUX, IS_MAC, OperatingSystem } from "../bun-core/env.ts";
import { BUN_FEATURE_FLAG_DUMP_CODE } from "../bun-core/env-var.ts";
import { ThrownErrorError, errorName as bunCoreErrorErrorName } from "../bun-core/error.ts";
import { quote } from "../bun-core/fmt.ts";
import { Destination, enableColorFor, printTintedTo, printTo } from "../bun-core/output.ts";
import { Progress } from "../bun-core/progress.ts";
import { toUtf8AllocWithType } from "../bun-core/string/immutable.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { StringBuilder } from "../bun-core/string/string-builder.ts";
import {
  FD_INVALID,
  type Fd,
  StringPointer,
  ZSTR_EMPTY,
  fdCwd,
  loadStringPointer,
  zBoxAsZstr,
  zBoxFromVecWithNul,
  zStrFromRaw,
  zStrFromSliceWithNul,
} from "../bun-core/util.ts";
import { REGION_COUNT, splitPayloadFile } from "../bundler/bytecode-order.ts";
import { writeSanitizedParentDirs } from "../bundler/options.ts";
import { type OutputFile, ValueKind, valueAsSlice } from "../bundler/output-file.ts";
import { moduleCount } from "../bundler/prelinked-module-graph.ts";
import type { Transpiler } from "../bundler/transpiler.ts";
import { StringArrayHashMap } from "../collections/array-hash-map.ts";
import { MultiArrayListHeaderEntry } from "../collections/index.ts";
import { dropAsyncHTTP, dropFileBytes, dropMappedFile } from "../common/members.ts";
import { ThrownFromVlqError, ThrownNameTooLong } from "../common/records.ts";
import { ownDrop, ownDrop_4 } from "../common/traits.ts";
import { DOT_ENV_BEHAVIOR_LoadAllWithoutInlining, DotEnvBehavior, type Loader as DotenvEnvLoaderLoader } from "../dotenv/env-loader.ts";
import { SystemErrno, ThrownSystemErrno, strFromSystemErrno } from "../errno/linux-errno.ts";
import { Builtins, BuiltinsError, ThrownBuiltinsError, builtinsErrorFmt, findSection } from "../exe-format/builtins.ts";
import { elfErrorFmt } from "../exe-format/elf.ts";
import { ThrownExeFormatErrorError, errorName as exeFormatErrorErrorName } from "../exe-format/error.ts";
import { VecU8AsImageBytes } from "../exe-format/image.ts";
import { MachoFile, ThrownMachoError, machoErrorFmt } from "../exe-format/macho.ts";
import {
  type FileBytes,
  FileBytesAsImageBytes,
  FileBytesKind,
  type MappedFile,
  MappedFileAsImageBytes,
  TemplateBytesKind,
} from "../exe-format/mapped-file.ts";
import { IMAGE_SUBSYSTEM_WINDOWS_GUI, PEFile, ThrownPeError, errorFmt } from "../exe-format/pe.ts";
import { Method } from "../http-types/method.ts";
import { FetchRedirect } from "../http-types/mime-type.ts";
import type { HTTPResponseMetadata } from "../http/index.ts";
import { CowKind } from "../model/alloc/borrow.ts";
import { exit } from "../model/core.ts";
import { fastRandom, newOnce, selfExePath as utilSelfExePath } from "../model/core/util.ts";
import { open as exeFormatMappedFileOpen } from "../model/exe-format/mapped-file.ts";
import { addBunSection, setSubsystem } from "../model/exe-format/pe.ts";
import { init } from "../model/http/http-thread.ts";
import { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { encodeTextModule } from "../model/standalone-graph.ts";
import { borrow } from "../model/sys/file.ts";
import { fchmod as sysSafeLibcFchmod } from "../model/sys/safe-libc.ts";
import { Inflater } from "../model/zlib/inflate.ts";
import { Format, type WindowsOptions } from "../options-types/bundle-enums.ts";
import type { CompileTarget } from "../options-types/compile-target.ts";
import { ThrownOptionsTypesErrorError } from "../options-types/error.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { ParsedJson } from "../parsers/json.ts";
import { FileSystem, basename, dirnameOrRoot, withoutLeadingDotSlash } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import {
  type CompiledEntryPoint,
  type CompiledProgram,
  type ExtensionSearch,
  type PackageLookup,
  joinPublicPath,
} from "../resolver/compiled-program.ts";
import { RealFS } from "../resolver/index.ts";
import {
  StandaloneModuleGraph as ResolverStandaloneModuleGraphStandaloneModuleGraph,
  directoriesOfImporter,
  resolveModule,
  resolvePackage,
  rootOnDisk,
} from "../resolver/standalone-module-graph.ts";
import { Header, Loaded, serializedSourceMapGet, serializedSourceMapParts } from "../sourcemap/index.ts";
import { InternalSourceMap, fromVlq } from "../sourcemap/internal-source-map.ts";
import { ParsedSourceMap } from "../sourcemap/parsed-source-map.ts";
import {
  type CompiledProgramInput,
  type EntryPointPathPointers,
  ImagePlace,
  type StandaloneModuleGraph as CompiledProgramStandaloneModuleGraph,
  appendEntryPointPaths,
  appendImage,
  capacity,
} from "./compiled-program.ts";
import {
  ErrorKind,
  ThrownStandaloneGraphErrorError,
  errorFromHttpErrorError,
  errorFromOptionsTypesErrorError,
  errorFromSysErrorError,
  errorName as standaloneGraphErrorErrorName,
  viaSystemErrno,
} from "./error.ts";
import {
  ElfWriteErrorKind,
  type ElfWritten,
  ImageRange,
  Original,
  PayloadParts,
  ThrownElfWriteError,
  withExecutableImage_ResultVecU8BuiltinsErrorFn,
  writeElf,
} from "./executable-file.ts";
import { type ExecutableAdditions, GraphBytes, type InjectionAdditions, appendCompiledProgramRecord } from "./executable-request.ts";
import { File as CloseOnForkFile } from "../sys/close-on-fork.ts";
import { Dir, OpenDirOptions } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File as SysFileFile } from "../sys/file.ts";
import {
  CREAT,
  CloseOnDrop,
  EXCL,
  type FileWriter,
  O_CLOEXEC,
  RDONLY,
  RDWR,
  RemoveOnDrop,
  TRUNC,
  WRONLY,
  copyFile,
  fchmod as sysFchmod,
  fetchCacheDirectoryPath,
  fstat as sysFstat,
  ftruncate,
  getcwd,
  moveFileZ,
  moveFileZWithHandle,
  open as sysOpen,
  setFileOffset,
  write,
} from "../sys/index.ts";
import { ALIGNMENT, MIN_MAPPED_BYTES } from "../sys/private-copy.ts";
import type { GuardedBy2 } from "../threading/guarded.ts";
import { URL } from "../url/index.ts";
import { ThrownZlibErrorError, equalsError } from "../zlib/error.ts";
import { Container, Status } from "../zlib/inflate/index.ts";
import { ThrownZstdDecoderErrorError } from "../zstd/decoder/error.ts";
import { compressBound } from "../zstd/encoder/index.ts";
import { compressAppend } from "../zstd/index.ts";

export class StandaloneModuleGraphStandaloneModuleGraphAsStandaloneModuleGraph extends ResolverStandaloneModuleGraphStandaloneModuleGraph {
  constructor(readonly it: Pinned<CompiledProgramStandaloneModuleGraph>) {
    super();
  }

  fileAtSourcePath(a: Bytes): Bytes | null {
    return this.it.fileAtSourcePath(a);
  }

  resolveModule(a: Bytes, b: Bytes, c: boolean, d: ExtensionSearch): Bytes | null {
    return resolveModule(this.it, a, b, c, d);
  }

  resolvePackage(a: Bytes, b: Bytes, c: boolean, d: ExtensionSearch): PackageLookup {
    return resolvePackage(this.it, a, b, c, d);
  }

  rootOnDisk(): Pinned<Buf> | null {
    return rootOnDisk(this.it);
  }

  directoriesOfImporter(a: Bytes, b: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return directoriesOfImporter(this.it, a, b);
  }

  basePublicPathWithDefaultSuffix(): Bytes {
    return this.it.basePublicPathWithDefaultSuffix();
  }

  compiledProgram(): Pinned<CompiledProgram> | null {
    return this.it.standaloneModuleGraphCompiledProgram();
  }

  compiledEntryPoint(a: Bytes): CompiledEntryPoint | null {
    return this.it.compiledEntryPoint(a);
  }
}

export function loadCompiledModuleGraphFile(from: Bytes, at: usize): CompiledModuleGraphFile {
  return new CompiledModuleGraphFile(
    /* name */ loadStringPointer(from, at),
    /* contents */ loadStringPointer(from, at + 8),
    /* sourcemap */ loadStringPointer(from, at + 16),
    /* bytecode */ loadStringPointer(from, at + 24),
    /* moduleInfo */ loadStringPointer(from, at + 32),
    /* bytecodeOriginPath */ loadStringPointer(from, at + 40),
    from[at + 48] as Encoding,
    from[at + 49] as LoaderLoader,
    from[at + 50] as ModuleFormat,
    from[at + 51] as FileSide,
  );
}

export function loadOffsets(from: Bytes, at: usize): Offsets {
  return new Offsets(
    /* byteCount */ usizeOf(load64(from, at)),
    /* modulesPtr */ loadStringPointer(from, at + 8),
    /* entryPointId */ load32(from, at + 16),
    /* compileExecArgvPtr */ loadStringPointer(from, at + 20),
    /* flags */ load32(from, at + 28),
  );
}

/** Runtime defaults chosen at build time (`Flags.HAS_RUNTIME_OPTIONS` record: `u32 flags`, `u32 value`). */
export type RuntimeOptions = f32;

/** value = `jitPolicy` as `f32` bits. Bit 0 belonged to an older record layout and is ignored. */
export const RUNTIME_OPTIONS_HAS_JIT_POLICY: u32 = 1 << 1;

export function runtimeOptionsDefault(): RuntimeOptions {
  return Math.fround(1);
}

export const BASE_PUBLIC_PATH: string = "/$bunfs/";

export const BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX: string = "/$bunfs/root/";

export const INSTANCE: Lasting<(Pinned<CompiledProgramStandaloneModuleGraph> | null)[]> =
  only<Pinned<CompiledProgramStandaloneModuleGraph> | null>(newOnce<Pinned<CompiledProgramStandaloneModuleGraph>>());

export function applyStandaloneRuntimeFlags(b: Transpiler, graph: Pinned<CompiledProgramStandaloneModuleGraph>): void {
  const disableEnv = (graph.flags & FLAGS_DISABLE_DEFAULT_ENV_FILES) !== 0;
  b.options.env.disableDefaultEnvFiles = disableEnv;
  b.options.env.behavior = disableEnv ? DotEnvBehavior.disable : DOT_ENV_BEHAVIOR_LoadAllWithoutInlining;
  b.resolver.opts.loadTsconfigJson = (graph.flags & FLAGS_DISABLE_AUTOLOAD_TSCONFIG) === 0;
  b.resolver.opts.loadPackageJson = (graph.flags & FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON) === 0;
}

export function targetBasePublicPath(target: OperatingSystem, suffix: Bytes): Bytes {
  "use inline";
  if (target === OperatingSystem.Windows) {
    if (suffix.length === 0) return letters("B:/~BUN/");
    if (isText(suffix, "root/")) return letters("B:/~BUN/root/");
    unreachable();
  }
  if (suffix.length === 0) return letters("/$bunfs/");
  if (isText(suffix, "root/")) return letters("/$bunfs/root/");
  unreachable();
}

/**
 * Built with `--compile --bytecode --target=<a different os/arch/libc than the bun that built it>`: the embedded
 * bytecode was written by another platform's JavaScriptCore. Reported with crash reports.
 */
export const FLAGS_CROSS_COMPILED_BYTECODE: Flags = 1 << 10;

export const FLAGS_DISABLE_AUTOLOAD_BUNFIG: Flags = 1 << 1;

export const FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON: Flags = 1 << 3;

export const FLAGS_DISABLE_AUTOLOAD_TSCONFIG: Flags = 1 << 2;

export const FLAGS_DISABLE_DEFAULT_ENV_FILES: Flags = 1 << 0;

/**
 * After the source hashes: `u32 count`, then `count` × `{ u32 id, StringPointer bytes }` — ahead-of-time
 * bytecode for internal modules (InternalModuleRegistry ids), read by InternalModuleRegistry::generateModule.
 */
export const FLAGS_HAS_BUILTIN_BYTECODE: Flags = 1 << 6;

/** After the builtin-bytecode table: one `StringPointer` to the shared bytecode string table (`JSC.EncoderStringTable::serialize`), which every chunk's payload references by ordinal. */
export const FLAGS_HAS_BYTECODE_STRING_TABLE: Flags = 1 << 7;

/** After the linked-payload record: the record of the program compiled ahead of time (`compiled_program.rs`). */
export const FLAGS_HAS_COMPILED_PROGRAM: Flags = 1 << 14;

/**
 * After the runtime options: `StringPointer` to the one bytecode payload of all modules
 * (`JSC.BytecodeLinkEncoder`, built with a payload order file), then where each of its
 * `bytecodeOrder::REGION_COUNT` regions ends (`u32` each; the first two regions are what the recorded run
 * read). A module's `bytecode` then runs from its cache entry to the end of that payload.
 */
export const FLAGS_HAS_LINKED_BYTECODE_PAYLOAD: Flags = 1 << 13;

/**
 * After the startup module count: one `StringPointer` to the string table every module's `moduleInfo`
 * body indexes.
 */
export const FLAGS_HAS_MODULE_INFO_STRING_TABLE: Flags = 1 << 9;

/**
 * After the module-info string table pointer: `StringPointer` to the pre-resolved module graph blob
 * (`JSC.PrelinkedModuleGraph` layout), then `u32 count` and `count` × `u32` file-table index per graph module.
 */
export const FLAGS_HAS_PRELINKED_MODULE_GRAPH: Flags = 1 << 11;

/** After the prelinked-graph record: `u32 flags`, `u32 value` (`RuntimeOptions`). Absent = defaults. */
export const FLAGS_HAS_RUNTIME_OPTIONS: Flags = 1 << 12;

/**
 * A `[u32; modules]` of each file's WTF string hash (0 = none) follows
 * the module table, so loading a module from bytecode never has to
 * hash — i.e. page in — its source text.
 */
export const FLAGS_HAS_SOURCE_HASHES: Flags = 1 << 5;

/**
 * After the string-table pointer: `u32` count of leading modules (in table order) that make up the
 * entry point's static import closure, i.e. load before the first `import()`; `prefetch_startup_pages` reads ahead what they need.
 */
export const FLAGS_HAS_STARTUP_MODULE_COUNT: Flags = 1 << 8;

/**
 * Every file's `contents` lies in one run that no bytecode, module
 * info, name, or source map region overlaps (see `toBytes`).
 */
const FLAGS_SOURCE_TEXT_CONTIGUOUS: Flags = 1 << 4;

export class CompiledModuleGraphFile implements Value {
  constructor(
    public name: StringPointer,
    public contents: StringPointer,
    public sourcemap: StringPointer,
    public bytecode: StringPointer,
    readonly moduleInfo: StringPointer,
    /**
     * The file path used when generating bytecode (e.g., "B:/~BUN/root/app.js").
     * Must match exactly at runtime for bytecode cache hits.
     */
    public bytecodeOriginPath: StringPointer,
    public encoding: Encoding,
    readonly loader: LoaderLoader,
    readonly moduleFormat: ModuleFormat,
    readonly side: FileSide,
  ) {}

  store(this: Pinned<CompiledModuleGraphFile>, to: Bytes, at: usize): void {
    this.name.store(to, at);
    this.contents.store(to, at + 8);
    this.sourcemap.store(to, at + 16);
    this.bytecode.store(to, at + 24);
    this.moduleInfo.store(to, at + 32);
    this.bytecodeOriginPath.store(to, at + 40);
    to[at + 48] |= this.encoding;
    to[at + 49] |= this.loader;
    to[at + 50] |= this.moduleFormat;
    to[at + 51] |= this.side;
  }
}

const enum FileSide {
  Server,
  Client,
}

export const enum Encoding {
  Binary,
  Latin1,
  /**
   * Little-endian UTF-16 code units at an even section offset. Reuses the
   * value of the never-written `Utf8` variant so an older runtime reads it
   * through its plain-copy arm, not as an invalid discriminant.
   */
  Utf16,
}

const enum ModuleFormat {
  None,
  Esm,
  Cjs,
}

export function exitTruncated(): never {
  "use cold";
  const exe = caught(() => utilSelfExePath(), ThrownErrorError);
  if (!(exe instanceof ThrownErrorError)) {
    const p = quote(exe);
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${displayed(p)} is truncated. Part of its embedded program is missing.\n`,
    );
  } else if (enableColorFor(Destination.Stderr)) {
    printTo(
      Destination.Stderr,
      `\u001b[0m\u001b[31merror\u001b[0m\u001b[2m:\u001b[0m This executable is truncated. Part of its embedded program is missing.\n`,
    );
  } else {
    printTo(Destination.Stderr, `error: This executable is truncated. Part of its embedded program is missing.\n`);
  }
  printTintedTo(
    Destination.Stderr,
    c => `${c.blue}note${c.r}${c.d}:${c.r} The download or copy was probably interrupted. Download or install it again.\n`,
  );
  exit(1);
}

export class File implements Value {
  readonly utf8At: Inline<Lasting<(Bytes | null)[]>, 1>;

  get utf8(): Bytes | null {
    return this.utf8At[0];
  }

  set utf8(x: Bytes | null) {
    this.utf8At[0] = x;
  }

  constructor(
    readonly name: Bytes,
    readonly loader: LoaderLoader,
    readonly contents: Bytes,
    readonly sourcemap: Inline<Pinned<GuardedBy2<LazySourceMap>>>,
    readonly encoding: Encoding,
    utf8: Bytes | null,
    readonly bytecode: Bytes | null,
    readonly side: FileSide,
  ) {
    this.utf8At = [utf8];
  }

  /** A text import stored as a string body by `encodeTextModule`. */
  isTextModule(this: Pinned<File>): boolean {
    return this.loader === LoaderLoader.Text;
  }

  appearsInEmbeddedFilesArray(this: Pinned<File>): boolean {
    "use inline";
    // A text module's bytes are not the file's UTF-8.
    return !this.isTextModule() && (this.side === FileSide.Client || !loaderIsJavascriptLike(this.loader));
  }

  /** An `Encoding.Utf16` body as code units. */
  utf16Units(this: Pinned<File>): Lasting<u16[]> {
    "use inline";
    // `toBytes` writes UTF-16 at an even offset of a page-aligned section.
    return loadedAll<u16>(this.contents, 2, (from, at) => load16(from, at));
  }

  /** `contents` as the file's bytes: the section itself, or a UTF-8 transcode of a UTF-16 body made once. */
  utf8Contents(this: Pinned<File>): Bytes {
    if (this.encoding !== Encoding.Utf16) return this.contents;
    makeOnce(this.utf8At, 0, () => {
      const buffer = pinned(toUtf8AllocWithType(this.utf16Units()));
      return buffer.bytes();
    });
    catchUp();
    return this.utf8At[0]!;
  }

  stat(this: Pinned<File>): Pinned<Stat> {
    const result = pinned(
      new Stat(
        /* stDev */ 0n,
        /* stIno */ 0n,
        /* stNlink */ 0n,
        /* stMode */ 0,
        /* stUid */ 0,
        /* stGid */ 0,
        /* stSize */ 0n,
        /* stBlksize */ 0n,
        /* stBlocks */ 0n,
        /* stAtime */ 0n,
        /* stAtimeNsec */ 0n,
        /* stMtime */ 0n,
        /* stMtimeNsec */ 0n,
        /* stCtime */ 0n,
        /* stCtimeNsec */ 0n,
      ),
    );
    result.stSize = i64(this.utf8Contents().length);
    result.stMode = 0x8000 | 420;
    return result.copy();
  }

  /**
   * `name` without the `/$bunfs/root/` prefix, as shown to JS (`Blob.name`,
   * `Bun.embeddedFiles`).
   */
  displayName(this: Pinned<File>): Bytes {
    return stripPrefix(this.name, BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX) ?? this.name;
  }

  loadSourcemap(this: Pinned<File>): Pinned<ParsedSourceMap> | null {
    using sourcemap = this.sourcemap.lock();
    const unsynchronizedValue = sourcemap.unsynchronizedValue;
    if (unsynchronizedValue.kind === LazySourceMapKind.Parsed) return unsynchronizedValue.value;
    const serialized = unsynchronizedValue.value;
    const serializedParts = serializedSourceMapParts(serialized);
    if (!(serializedParts !== null && InternalSourceMap.new(serializedParts.mappingBlob) !== null)) {
      sourcemap.unsynchronizedValue = { kind: LazySourceMapKind.Parsed, value: null } as LazySourceMap;
      return null;
    }
    const stored = pinned(ParsedSourceMap.fromInternal({ kind: CowKind.Borrowed, value: serializedParts.mappingBlob }));
    // PERF: `externalSourceNames` is `Vec<Box<[u8]>>` so we
    // copy the section bytes. Could switch
    // the field to `Vec<&'static [u8]>` for the standalone path.
    const fileNames = mappedList<StringPointer, Bytes>(serializedParts.fileNames, item =>
      kept(serializedSourceMapGet(serialized, item) ?? NOTHING),
    );
    const count = fileNames.length;
    const decompressedContentsSlice = pinned(new Vec<Pinned<Buf> | null>());
    decompressedContentsSlice.reserve(count);
    for (let i = 0; i < count; i++) decompressedContentsSlice.push(null);
    const data = boxed(new Loaded(serialized, serializedParts.compressedFiles, decompressedContentsSlice.all()));
    stored.externalSourceNames.become(fileNames);
    // Never freed, like the graph that holds `stored`.
    stored.standaloneModuleGraph = data.value;
    // The Arc clone held in self keeps the parsed map alive.
    sourcemap.unsynchronizedValue = { kind: LazySourceMapKind.Parsed, value: stored } as LazySourceMap;
    return stored;
  }
}

export function dirStat(): Pinned<Stat> {
  "use inline";
  const result = pinned(
    new Stat(
      /* stDev */ 0n,
      /* stIno */ 0n,
      /* stNlink */ 0n,
      /* stMode */ 0,
      /* stUid */ 0,
      /* stGid */ 0,
      /* stSize */ 0n,
      /* stBlksize */ 0n,
      /* stBlocks */ 0n,
      /* stAtime */ 0n,
      /* stAtimeNsec */ 0n,
      /* stMtime */ 0n,
      /* stMtimeNsec */ 0n,
      /* stCtime */ 0n,
      /* stCtimeNsec */ 0n,
    ),
  );
  result.stMode = 0x4000 | 493;
  return result.copy();
}

export const enum LazySourceMapKind {
  Serialized,
  /** `null`: the file has no source map, or it is damaged. */
  Parsed,
}
export type LazySourceMap =
  | { readonly kind: LazySourceMapKind.Serialized; readonly value: Bytes }
  | { readonly kind: LazySourceMapKind.Parsed; readonly value: Pinned<ParsedSourceMap> | null };

export class Offsets implements Value {
  constructor(
    readonly byteCount: usize,
    readonly modulesPtr: StringPointer,
    readonly entryPointId: u32,
    readonly compileExecArgvPtr: StringPointer,
    readonly flags: Flags,
  ) {}

  store(to: Bytes, at: usize): void {
    store64(to, at, load64(to, at) | u64(this.byteCount));
    this.modulesPtr.store(to, at + 8);
    store32(to, at + 16, (load32(to, at + 16) | this.entryPointId) >>> 0);
    this.compileExecArgvPtr.store(to, at + 20);
    store32(to, at + 28, (load32(to, at + 28) | this.flags) >>> 0);
  }
}

export type Flags = u32;

export const TRAILER: Bytes = letters("\n---- Bun! ----\n");

export const LINKED_PAYLOAD_RECORD: usize = 32;

/**
 * Read-only subslice helper. Builds a `&'static [u8]` over the *subrange only* so no
 * shared reference ever spans the writable bytecode regions of the same
 * allocation (which would be invalidated by JSC's in-place writes).
 *
 * SAFETY: caller guarantees `base[..len]` is a live 'static allocation and
 * `[ptr.offset, ptr.offset + ptr.length)` is in-bounds and never written through a
 * `*mut` alias for the lifetime of the returned reference.
 */
export function sliceTo(base: Bytes | null, len: usize, ptr: StringPointer): Bytes {
  "use inline";
  if (ptr.length === 0) return NOTHING;
  const off = ptr.offset;
  return base!.subarray(off, off + ptr.length);
}

/**
 * Mutable-subslice helper for `fromBytes`. Derives a `*mut [u8]` directly from the raw
 * section base so the result carries write provenance — going through `sliceTo` (which
 * returns `&[u8]`) and casting `*const [u8] as *mut [u8]` would be UB on write.
 *
 * SAFETY: caller guarantees `base[..len]` is a live allocation with write permission and
 * that `[ptr.offset, ptr.offset + ptr.length)` is in-bounds.
 */
export function sliceToMut(base: Bytes | null, len: usize, ptr: StringPointer): Bytes | null {
  "use inline";
  const off = ptr.offset;
  return base!.subarray(off, off + ptr.length);
}

/**
 * SAFETY: as `sliceTo`, plus `base[ptr.offset + ptr.length] == 0` (written by
 * `toBytes` via `appendCountZ`).
 */
export function sliceToZ(base: Bytes | null, len: usize, ptr: StringPointer): Bytes {
  "use inline";
  if (ptr.length === 0) return ZSTR_EMPTY;
  const off = ptr.offset;
  const n = ptr.length;
  return zStrFromRaw(base!.subarray(off), n);
}

/**
 * A text import the bundler emitted as an asset (`Loader.Text` arm of
 * `ParseTask` in compile mode). The runtime aliases its bytes as a string.
 */
function isTextModuleOutput(outputFile: Pinned<OutputFile>): boolean {
  "use inline";
  return outputFile.loader === LoaderLoader.Text && outputFile.outputKind === OutputKind.Asset;
}

/** Stored as a `WTF::StringImpl` body the runtime aliases: a text import or a JS chunk this executable runs. */
function isStoredAsString(outputFile: Pinned<OutputFile>): boolean {
  return isTextModuleOutput(outputFile) || (loaderIsJavascriptLike(outputFile.loader) && outputFile.side !== Side.Client);
}

/** The embedded bunfs key for an output file, relative to the prefix. */
function moduleDestPath(outputFile: Pinned<OutputFile>): Bytes {
  return withoutLeadingDotSlash(outputFile.destPath);
}

/** The bunfs key under which modules beside a file above the root directory are mounted. */
function keyAboveRoot(prefix: Bytes, program: Pinned<CompiledProgramInput> | null, outputFile: Pinned<OutputFile>): Pinned<Buf> | null {
  const destPath = moduleDestPath(outputFile);
  if (!(program !== null && startsWithText(destPath, "../"))) return null;
  return joinPublicPath(prefix, program.levelsAboveRoot, prefix, destPath);
}

/**
 * Every region of the serialized graph is addressed by a `StringPointer`, a `u32` offset and
 * length, so the graph has to fit in 4 GiB. A debug build can lower the limit through
 * `BUN_DEBUG_TEST_STANDALONE_GRAPH_MAX_BYTES` so a test reaches it without a 4 GiB input.
 */
function maxGraphBytes(): usize {
  "use inline";
  const limit = 0xffffffff;
  return limit;
}

export function toBytes(
  target: Pinned<CompileTarget>,
  prefix: Bytes,
  outputFiles: Lasting<Pinned<OutputFile>[]>,
  outputFormat: Format,
  compileExecArgv: Bytes,
  flags: Flags,
  runtimeOptions: RuntimeOptions,
  program: Pinned<CompiledProgramInput> | null,
  imagePlace: ImagePlace,
): GraphBytes {
  // RAII trace handle ends on drop.
  const isEntryPoint = (outputFile: Pinned<OutputFile>): boolean =>
    outputFile.outputKind === OutputKind.EntryPoint && (outputFile.side === null || outputFile.side === Side.Server);
  let hasEntryPoint: boolean = false;
  const stringBuilder = StringBuilder.default();
  let moduleCount2: usize = 0;
  for (const outputFile of outputFiles) {
    // `module.name` is formatted through `BStr`, which expands each invalid UTF-8 byte to 3 bytes.
    stringBuilder.fmtCount(`${asUtf8(outputFile.destPath)}\u0000`);
    stringBuilder.countZ(prefix);
    const key = keyAboveRoot(prefix, program, outputFile);
    if (key !== null) {
      stringBuilder.fmtCount(`${asUtf8(key.bytes())}\u0000`);
    }
    const x = outputFile.value;
    if (x.kind === ValueKind.Buffer) {
      const bytes = x.bytes;
      if (outputFile.outputKind === OutputKind.Sourcemap) {
        // This is an over-estimation to ensure that we allocate
        // enough memory for the source-map contents. Calculating
        // the exact amount is not possible without allocating as it
        // involves a JSON parser.
        stringBuilder.cap += bytes.length * 2;
      } else if (
        outputFile.outputKind === OutputKind.Bytecode ||
        outputFile.outputKind === OutputKind.BuiltinBytecode ||
        outputFile.outputKind === OutputKind.BytecodeStringTable ||
        outputFile.outputKind === OutputKind.BytecodePayload
      ) {
        // Allocate up to 256 byte alignment for bytecode (+ a table record for builtin bytecode)
        stringBuilder.cap += divCeil(bytes.length, 0x100) * 0x100 + 0x100 + 16;
      } else if (outputFile.outputKind === OutputKind.ModuleInfo) {
        stringBuilder.cap += bytes.length;
      } else if (outputFile.outputKind === OutputKind.ModuleInfoStringTable) {
        // 4-byte aligned (JSC reads the slots in place), then its record: pointer.
        stringBuilder.cap += bytes.length + 3 + 8;
      } else if (outputFile.outputKind === OutputKind.PrelinkedModuleGraph) {
        // Aligned like bytecode (JSC reads it in place as u32 arrays), then its record: pointer, count,
        // and one file index per graph module (at most one per output file).
        stringBuilder.cap += divCeil(bytes.length, 0x100) * 0x100 + 0x100 + 16;
        stringBuilder.cap += 12 + outputFiles.length * 4;
      } else {
        const more = isEntryPoint(outputFile);
        hasEntryPoint ||= more;
        stringBuilder.countZ(bytes);
        if (bytes.length >= MIN_MAPPED_BYTES) stringBuilder.cap += ALIGNMENT - 1;
        // UTF-16 worst case: 2 bytes per byte, padding, 2-byte NUL.
        if (isStoredAsString(outputFile)) stringBuilder.cap += bytes.length + 3;
        moduleCount2++;
      }
    }
  }
  if (moduleCount2 === 0 || !hasEntryPoint) return GraphBytes.default();
  stringBuilder.cap += 56 * outputFiles.length;
  stringBuilder.cap += TRAILER.length;
  stringBuilder.cap += 32;
  stringBuilder.cap += (2 + REGION_COUNT) * 4;
  stringBuilder.cap += 32;
  stringBuilder.countZ(compileExecArgv);
  if (program !== null) {
    const more = capacity(program);
    stringBuilder.cap += more;
  }
  stringBuilder.allocate();
  const moduleFiles = pinned(roomy<Pinned<OutputFile>>(moduleCount2));
  let entryPointFile: Pinned<OutputFile> | null = null;
  // `Graph.fromBytes` keys files by path; a repeat would shift `entryPointId`.
  const seenPaths = pinned(StringArrayHashMap.default2<true>());
  for (const outputFile of outputFiles) {
    if (!outputKindIsFileInStandaloneMode(outputFile.outputKind)) continue;
    if (outputFile.value.kind !== ValueKind.Buffer) continue;
    // Same `[name]` and `[hash]` means the same bytes: keep the first copy.
    if (pinned(seenPaths.getOrPutTrue(moduleDestPath(outputFile))).foundExisting) continue;
    if (entryPointFile === null && isEntryPoint(outputFile)) entryPointFile = outputFile;
    moduleFiles.push(outputFile);
  }
  const entryPointFile2 = entryPointFile;
  if (entryPointFile2 === null) return GraphBytes.default();
  // Every per-module region below is written in load order (entry point's
  // static imports first, then dynamic imports breadth-first) so the modules
  // a process actually loads share pages instead of each dragging in its own.
  sortPart(moduleFiles.room, 0, moduleFiles.length, (x, y) => orderOf(x.loadOrder, y.loadOrder));
  const all = moduleFiles.all();
  const entryPointId = positionFrom(0, all.length, i => all[i] === entryPointFile2)!;
  // The internal-module bytecode and the string table go right after the
  // last startup module's bytecode, so everything a cold start decodes
  // before the first `import()` is one run of pages (`prefetch_startup_pages`).
  const moduleFilesOutputFiles = moduleFiles.all();
  let count = 0;
  for (const moduleFilesOutputFile of moduleFilesOutputFiles) {
    if (!moduleFilesOutputFile.loadsAtStartup) break;
    count++;
  }
  let sharedBytecode: [Pinned<Buf>, StringPointer, StringPointer, StringPointer] | null = null;
  // Built with a payload order file: all modules' bytecode is one payload (`JSC.BytecodeLinkEncoder`), written
  // right after the shared bytecode so that its hot front extends the startup run; each module's `Bytecode` file says
  // where its cache entry is in it (`bytecodeEntryOffset`).
  const result = outputFiles.find(item => item.outputKind === OutputKind.BytecodePayload) ?? null;
  const linkedPayload = result !== null ? splitPayloadFile(valueAsSlice(result.value)) : null;
  let linkedPayloadPtr = StringPointer.default();
  // `Flags.HAS_PRELINKED_MODULE_GRAPH`: graph module index -> file-table position, so the runtime registers a whole
  // import closure by index without looking any path up. Empty (and the graph is not embedded) unless every graph
  // module's chunk is in the executable.
  const moduleToFile = pinned(new Vec<u32>());
  const outputFiles2 = moduleFiles.all();
  for (let position = 0; position < outputFiles2.length; position++) {
    const outputFile = outputFiles2[position];
    const moduleIndex = outputFile.prelinkedModuleIndex;
    if (moduleIndex === 0xffffffff) continue;
    if (moduleToFile.length <= moduleIndex) moduleToFile.resize(moduleIndex + 1, 0xffffffff);
    moduleToFile.room[moduleIndex] = position >>> 0;
  }
  const outputFile = outputFiles.find(item => item.outputKind === OutputKind.PrelinkedModuleGraph) ?? null;
  const x = outputFile !== null ? moduleCount(valueAsSlice(outputFile.value)) : null;
  const graphModuleCount = x ?? 0;
  if (moduleToFile.length !== graphModuleCount || moduleToFile.all().includes(0xffffffff)) moduleToFile.length = 0;
  const embedPrelinkedGraph = moduleToFile.length !== 0;
  const modules = pinned(roomy<Pinned<CompiledModuleGraphFile>>(moduleFiles.length));
  const outputFiles3 = moduleFiles.all();
  for (let i = 0; i < outputFiles3.length; i++) {
    const outputFile = outputFiles3[i];
    if (i === count) {
      sharedBytecode = appendSharedBytecode(stringBuilder, outputFiles, embedPrelinkedGraph, linkedPayload !== null);
      if (linkedPayload !== null) {
        const payload = linkedPayload[0];
        linkedPayloadPtr = appendBytecodeAligned(stringBuilder, payload);
      }
    }
    const bufBytes = valueAsSlice(outputFile.value);
    let bytecode: StringPointer;
    if (outputFile.bytecodeIndex !== 0xffffffff) {
      // Bytecode alignment for JSC bytecode cache deserialization.
      // Not aligning correctly causes a runtime assertion error or segfault.
      //
      // PLATFORM-SPECIFIC ALIGNMENT:
      // - PE (Windows) and Mach-O (macOS): The module graph data is embedded in
      //   a dedicated section with an 8-byte size header. At runtime, the section
      //   is memory-mapped at a page-aligned address (hence 128-byte aligned).
      //   The data buffer starts 8 bytes after the section start.
      //   For bytecode at offset O to be 128-byte aligned:
      //     (section_va + 8 + O) % 128 == 0
      //     => O % 128 == 120
      //
      // - ELF (Linux): the payload is mapped by the kernel as part of the
      //   RW PT_LOAD (see exe_format/elf.rs) at a page-aligned address, also
      //   preceded by the same 8-byte length header, so the same arithmetic
      //   applies.
      const outputFilesBytecode = outputFiles[outputFile.bytecodeIndex];
      if (linkedPayload !== null) {
        // The cache-entry offset for now; made a range of the payload once that is placed (below).
        bytecode = new StringPointer(outputFilesBytecode.bytecodeEntryOffset, 1);
      } else {
        bytecode = appendBytecodeAligned(stringBuilder, valueAsSlice(outputFilesBytecode.value));
      }
    } else {
      bytecode = StringPointer.default();
    }
    // Embed module_info for ESM bytecode
    let moduleInfo: StringPointer;
    if (outputFile.moduleInfoIndex !== 0xffffffff) {
      const miBytes = valueAsSlice(outputFiles[outputFile.moduleInfoIndex].value);
      const offset = stringBuilder.len;
      const writable = stringBuilder.writable();
      writable.set(miBytes.subarray(0));
      stringBuilder.len += miBytes.length;
      moduleInfo = new StringPointer(offset >>> 0, miBytes.length >>> 0);
    } else {
      moduleInfo = StringPointer.default();
    }
    if (IS_LINUX || IS_MAC) {
      const dumpCodeDir = BUN_FEATURE_FLAG_DUMP_CODE.get();
      if (dumpCodeDir !== null) {
        const destPath = moduleDestPath(outputFile);
        // `destPath` keeps `..` for the embedded bunfs key below; neutralize
        // every `..` segment here so the on-disk dump can't escape
        // `dumpCodeDir` (the join would otherwise normalize `..` above it).
        const dumpRel = pinned(new Buf());
        unfailing(() => writeSanitizedParentDirs(dumpRel, destPath), ThrownErrorError);
        const destZ = pinned(GenericPath.join([dumpCodeDir, dumpRel.bytes()]));
        // Scoped block to handle dump failures without skipping module emission
        block3: {
          const flags = WRONLY | CREAT | TRUNC;
          const file = caught((): Pinned<SysFileFile> => SysFileFile.makeOpen(destZ.asSlice(), flags, 436), ThrownSysErrorError);
          if (file instanceof ThrownSysErrorError) {
            const e = file.error;
            printTintedTo(
              Destination.Stderr,
              c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} failed to open ${asUtf8(destPath)}: ${displayed(e)}\n`,
            );
            break block3;
          }
          using file3: Pinned<SysFileFile> = file;
          const result2 = failureOf(() => file.writeAll(bufBytes), ThrownSysErrorError);
          if (result2 instanceof ThrownSysErrorError) {
            const e = result2.error;
            printTintedTo(
              Destination.Stderr,
              c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} failed to write ${asUtf8(destPath)}: ${displayed(e)}\n`,
            );
            break block3;
          }
        }
      }
    }
    const x = outputFile.side ?? Side.Server;
    modules.push(
      new CompiledModuleGraphFile(
        /* name */ StringPointer.default(),
        /* contents */ StringPointer.default(),
        /* sourcemap */ StringPointer.default(),
        bytecode,
        moduleInfo,
        /* bytecodeOriginPath */ StringPointer.default(),
        Encoding.Binary,
        outputFile.loader,
        loaderIsJavascriptLike(outputFile.loader)
          ? outputFormat === Format.Cjs
            ? ModuleFormat.Cjs
            : outputFormat === Format.Esm
              ? ModuleFormat.Esm
              : ModuleFormat.None
          : ModuleFormat.None,
        x === Side.Server ? FileSide.Server : FileSide.Client,
      ),
    );
  }
  let buf2: [Pinned<Buf>, StringPointer, StringPointer, StringPointer];
  if (sharedBytecode !== null) {
    buf2 = sharedBytecode;
  } else {
    const shared = appendSharedBytecode(stringBuilder, outputFiles, embedPrelinkedGraph, linkedPayload !== null);
    if (linkedPayload !== null) {
      const payload = linkedPayload[0];
      linkedPayloadPtr = appendBytecodeAligned(stringBuilder, payload);
    }
    buf2 = shared;
  }
  const [builtinBytecodeTable, bytecodeStringTablePtr, moduleInfoStringTablePtr, prelinkedModuleGraphPtr] = buf2;
  if (linkedPayload !== null) {
    // `u32 count`, then `{ u32 id, StringPointer bytes }` each.
    const length = builtinBytecodeTable.length - 4;
    const units = builtinBytecodeTable.room.subarray(4, builtinBytecodeTable.length);
    const count = Math.trunc(length / 12);
    for (let i = 0; i < count; i++) {
      const record = units.subarray(i * 12, (i + 1) * 12);
      const entryOffset = load32(record, 4);
      record.set(bytesOf32((linkedPayloadPtr.offset + entryOffset) >>> 0), 4);
      record.set(bytesOf32((linkedPayloadPtr.length - entryOffset) >>> 0), 8);
    }
    for (const module of modules.all()) {
      if (module.bytecode.length === 0) continue;
      const entryOffset = module.bytecode.offset;
      module.bytecode = new StringPointer((linkedPayloadPtr.offset + entryOffset) >>> 0, (linkedPayloadPtr.length - entryOffset) >>> 0);
    }
  }
  const imagePtr: StringPointer | null = program !== null ? appendImage(stringBuilder, program, imagePlace) : null;
  // Region layout after the bytecode/module_info run above: source maps
  // (unread until an error prints), then every file's source text as one run
  // (`Flags.SOURCE_TEXT_CONTIGUOUS`, so `hint_source_pages_dont_need` can
  // drop exactly it), then everything booting touches — names, origin paths,
  // the module table — packed at the tail so startup faults in a few pages
  // instead of one per embedded file.
  const sourceMapHeaderList = pinned(new Buf());
  const sourceMapStringList = pinned(new Buf());
  const compiledModuleGraphFiles = modules.all();
  const outputFiles4 = moduleFiles.all();
  const count2 = Math.min(compiledModuleGraphFiles.length, outputFiles4.length);
  for (let i = 0; i < count2; i++) {
    const module = compiledModuleGraphFiles[i];
    const outputFile = outputFiles4[i];
    if (outputFile.sourceMapIndex !== 0xffffffff) {
      serializeJsonSourceMapForStandalone(
        sourceMapHeaderList,
        sourceMapStringList,
        valueAsSlice(outputFiles[outputFile.sourceMapIndex].value),
      );
      module.sourcemap = stringBuilder.addConcat([sourceMapHeaderList.bytes(), sourceMapStringList.bytes()]);
      sourceMapHeaderList.length = 0;
      sourceMapStringList.length = 0;
    }
  }
  const sourceHashes = pinned(new Buf(modules.length * 4));
  const compiledModuleGraphFiles2 = modules.all();
  const outputFiles5 = moduleFiles.all();
  const count3 = Math.min(compiledModuleGraphFiles2.length, outputFiles5.length);
  for (let i = 0; i < count3; i++) {
    const module = compiledModuleGraphFiles2[i];
    const outputFile = outputFiles5[i];
    let hash: u32 = 0;
    if (isStoredAsString(outputFile)) {
      const [lhs, lhs2, lhs3]: [StringPointer, Encoding, u32] = encodeTextModule(stringBuilder, valueAsSlice(outputFile.value));
      module.contents = lhs;
      module.encoding = lhs2;
      hash = lhs3;
    } else {
      const bytes = valueAsSlice(outputFile.value);
      if (bytes.length >= MIN_MAPPED_BYTES) alignNextAppend(stringBuilder, ALIGNMENT);
      module.contents = stringBuilder.appendCountZ(bytes);
    }
    // `Flags.HAS_SOURCE_HASHES`: JSC's SourceCodeKey hash, so a launch from bytecode never reads the source text.
    if (!loaderIsJavascriptLike(outputFile.loader)) hash = 0;
    sourceHashes.add32(hash);
  }
  const compiledModuleGraphFiles3 = modules.all();
  const outputFiles6 = moduleFiles.all();
  const count4 = Math.min(compiledModuleGraphFiles3.length, outputFiles6.length);
  for (let i = 0; i < count4; i++) {
    const module = compiledModuleGraphFiles3[i];
    const outputFile = outputFiles6[i];
    const key = keyAboveRoot(prefix, program, outputFile);
    module.name =
      key !== null
        ? stringBuilder.fmtAppendCountZ(asUtf8(key.bytes()))
        : stringBuilder.fmtAppendCountZ(`${asUtf8(prefix)}${asUtf8(moduleDestPath(outputFile))}`);
    // The bytecode cache was generated under the bytecode output file's
    // path; the runtime must present exactly the same path to hit it.
    if (outputFile.bytecodeIndex !== 0xffffffff)
      module.bytecodeOriginPath = stringBuilder.appendCountZ(outputFiles[outputFile.bytecodeIndex].destPath);
  }
  const entryPointPathPtrs: Pinned<Vec<EntryPointPathPointers>> | null =
    program !== null ? appendEntryPointPaths(stringBuilder, program) : null;
  const modulesPtr = stringBuilder.appendCount(
    storedAll<Pinned<CompiledModuleGraphFile>>(modules.all(), 52, (compiledModuleGraphFile, to, at) => {
      compiledModuleGraphFile.store(to, at);
    }),
  );
  stringBuilder.appendCount(sourceHashes.bytes());
  stringBuilder.appendCount(builtinBytecodeTable.bytes());
  let flags2: Flags = (flags | FLAGS_SOURCE_TEXT_CONTIGUOUS | FLAGS_HAS_SOURCE_HASHES | FLAGS_HAS_BUILTIN_BYTECODE) >>> 0;
  if (bytecodeStringTablePtr.length !== 0) {
    const record = zeros(8);
    record.set(bytesOf32(bytecodeStringTablePtr.offset));
    record.set(bytesOf32(bytecodeStringTablePtr.length), 4);
    stringBuilder.appendCount(record);
    flags2 = (flags2 | FLAGS_HAS_BYTECODE_STRING_TABLE) >>> 0;
  }
  stringBuilder.appendCount(bytesOf32(count >>> 0));
  flags2 = (flags2 | FLAGS_HAS_STARTUP_MODULE_COUNT) >>> 0;
  if (moduleInfoStringTablePtr.length !== 0) {
    const record = zeros(8);
    record.set(bytesOf32(moduleInfoStringTablePtr.offset));
    record.set(bytesOf32(moduleInfoStringTablePtr.length), 4);
    stringBuilder.appendCount(record);
    flags2 = (flags2 | FLAGS_HAS_MODULE_INFO_STRING_TABLE) >>> 0;
  }
  if (prelinkedModuleGraphPtr.length !== 0) {
    const record = pinned(new Buf(12 + moduleToFile.length * 4));
    record.add32(prelinkedModuleGraphPtr.offset);
    record.add32(prelinkedModuleGraphPtr.length);
    record.add32(moduleToFile.length);
    for (const file of moduleToFile.all()) record.add32(file);
    stringBuilder.appendCount(record.bytes());
    flags2 = (flags2 | FLAGS_HAS_PRELINKED_MODULE_GRAPH) >>> 0;
  }
  if (runtimeOptions > Math.fround(1)) {
    const record = zeros(8);
    record.set(bytesOf32(RUNTIME_OPTIONS_HAS_JIT_POLICY));
    record.set(bytesOf32(bitsOf32(runtimeOptions)), 4);
    stringBuilder.appendCount(record);
    flags2 = (flags2 | FLAGS_HAS_RUNTIME_OPTIONS) >>> 0;
  }
  if (linkedPayload !== null) {
    const regionEnds: Lasting<u32[]> = linkedPayload[1].slice();
    const record = pinned(new Buf(32));
    record.add32(linkedPayloadPtr.offset);
    record.add32(linkedPayloadPtr.length);
    for (const end of regionEnds) record.add32(end);
    stringBuilder.appendCount(record.bytes());
    flags2 = (flags2 | FLAGS_HAS_LINKED_BYTECODE_PAYLOAD) >>> 0;
  }
  if (program !== null && imagePtr !== null && entryPointPathPtrs !== null) {
    appendCompiledProgramRecord(stringBuilder, program, imagePtr, entryPointPathPtrs.all(), moduleFiles.all());
    flags2 = (flags2 | FLAGS_HAS_COMPILED_PROGRAM) >>> 0;
  }
  if (!target.isHostPlatform() && outputFiles.some(x => x.outputKind === OutputKind.Bytecode))
    flags2 = (flags2 | FLAGS_CROSS_COMPILED_BYTECODE) >>> 0;
  const compileExecArgvPtr = stringBuilder.appendCountZ(compileExecArgv);
  // Every region above is addressed by a `StringPointer`, so `len` itself has to fit in u32
  // or the `as u32` casts that built those pointers have wrapped.
  if (stringBuilder.len > maxGraphBytes()) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.ModuleGraphTooLarge });
  const offsets = new Offsets(/* byteCount */ stringBuilder.len, modulesPtr, entryPointId >>> 0, compileExecArgvPtr, flags2);
  stringBuilder.append(
    storedAll([offsets], 32, (offsets2, to, at) => {
      offsets2.store(to, at);
    }),
  );
  stringBuilder.append(TRAILER);
  // An expensive sanity check: round-trip
  // the serialized bytes and verify the module count survives. The graph
  // only borrows the builder's buffer transiently — it is unlocked and
  // dropped before the buffer is moved out below.
  // `Flags.SOURCE_TEXT_CONTIGUOUS`: no other region may fall inside the
  // source-text run, or the runtime's MADV_DONTNEED would drop it.
  // StringBuilder owns the buffer; hand it back without copying. `cap` may
  // exceed `len` (sourcemap capacity is over-estimated above), so truncate
  // the reconstituted Vec down to the written prefix — the `[len, cap)` tail
  // is never read.
  const len = stringBuilder.len;
  const output = pinned(Buf.of(stringBuilder.moveToSlice()));
  output.truncate(len);
  return new GraphBytes(output, imagePtr !== null ? new ImageRange(imagePtr.offset, imagePtr.length) : null);
}

export const enum CompileResultKind {
  Success,
  Err,
}
export type CompileResult =
  { readonly kind: CompileResultKind.Success } | { readonly kind: CompileResultKind.Err; readonly value: CompileError };

export const enum CompileErrorKind {
  Message,
  Reason,
}
export type CompileError =
  | { readonly kind: CompileErrorKind.Message; readonly value: Pinned<Buf> }
  | { readonly kind: CompileErrorKind.Reason; readonly value: CompileErrorReason };

export const enum CompileErrorReason {
  NoEntryPoint,
  NoOutputFiles,
}

export function compileErrorReasonMessage(self: CompileErrorReason): Bytes {
  "use inline";
  if (self === CompileErrorReason.NoEntryPoint) return letters("No entry point found for compilation");
  return letters("No output files to bundle");
}

export function compileErrorFmt(args: string): CompileError {
  "use inline";
  const v = pinned(new Buf());
  v.addText(args);
  return { kind: CompileErrorKind.Message, value: v };
}

export function compileErrorSlice(self: CompileError): Bytes {
  "use inline";
  if (self.kind === CompileErrorKind.Message) return self.value.bytes();
  return compileErrorReasonMessage(self.value);
}

export function compileResultFail(reason: CompileErrorReason): CompileResult {
  "use inline";
  return { kind: CompileResultKind.Err, value: { kind: CompileErrorKind.Reason, value: reason } };
}

export function compileResultFailFmt(args: string): CompileResult {
  "use inline";
  return { kind: CompileResultKind.Err, value: compileErrorFmt(args) };
}

/**
 * The temp copy of the executable that `inject` wrote the module graph into:
 * the open file plus where it was created, which the caller
 * renames into place (an fd cannot be mapped back to a path on every
 * filesystem).
 */
class Injected implements Value {
  constructor(
    readonly file: Pinned<CloseOnForkFile>,
    readonly tempPath: Pinned<RemoveOnDrop<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd, false>>,
  ) {}

  /** Pins a name that is relative to `cwd`, so a later `chdir` cannot retarget the rename/unlink. */
  static new(copy_: UnfinishedCopy, cwd: Bytes): Injected | null {
    let copyPartLives = true;
    let copyPartLives2 = true;
    try {
      const dir = copy_.name.dir;
      const base = dir === fdCwd() ? cwd : NOTHING;
      let tempPath: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
      try {
        const name = copy_.name.name;
        if (name === null) unreachable();
        tempPath = GenericPath.resolve([base, name]).checkLen();
      } catch (e) {
        if (!(e instanceof ThrownNameTooLong)) throw e;
        tempPath = null;
      }
      if (tempPath === null) return null;
      copyPartLives = false;
      copy_.name.keep(ownDrop_4);
      copyPartLives2 = false;
      return new Injected(copy_.file, RemoveOnDrop.new<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd, false>(dir, tempPath, false));
    } finally {
      if (copyPartLives2) copy_.file.drop();
      if (copyPartLives) copy_.name.drop_4();
    }
  }
}

/** The temp copy while `inject` writes it. */
class UnfinishedCopy implements Value {
  constructor(
    readonly file: Pinned<CloseOnForkFile>,
    readonly name: Pinned<RemoveOnDrop<Bytes, Fd, false>>,
  ) {}

  dropSelf(): void {
    this.file.drop();
    this.name.drop_4();
  }
}

function inject(
  payload: Pinned<PayloadParts>,
  selfExe: Bytes,
  injectOptions: Pinned<WindowsOptions>,
  target: Pinned<CompileTarget>,
  outputDirectory: Fd,
  additions: Pinned<InjectionAdditions>,
): Injected | null {
  additions.nameExecutable(payload);
  additions.logPart("behind the engine: name of the executable");
  const cwdBuf = pinned(pathBufferPoolGet());
  try {
    const result = caught(() => getcwd(cwdBuf.buf), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} failed to get the current directory\n${displayed(err)}\n`,
      );
      return null;
    }
    const len = result as usize;
    const cwd = cwdBuf.buf.subarray(0, len);
    const buf = pinned(pathBufferPoolGet());
    try {
      // Note: `tmpname` borrows `buf` mutably for the &ZStr it returns. The
      // tmpdir-fallback retry below may need to repoint `zname` at a heap-owned
      // buffer instead, so hoist that owner here so it outlives the loop.
      let znameOwned: Pinned<GenericPath<Pinned<HeapBackend>>> | null = null;
      const result = caught(() => FileSystem.tmpname(letters("bun-build"), buf.buf, fastRandom()), ThrownSystemErrno);
      if (result instanceof ThrownSystemErrno) {
        const p = strFromSystemErrno(result.error);
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} failed to get temporary file name: ${p}\n`);
        return null;
      }
      const n = result as Bytes;
      let bytes: Bytes;
      // tmpname OR's this seed with nano_timestamp(). milli_timestamp() is a
      // bit-subset of nanos and so adds zero entropy; fast_random() is seeded
      // from the OS CSPRNG per process, which keeps concurrent
      // `bun build --compile` invocations from colliding on the same temp
      // name in a shared cwd (the per-process counter is always 0 here).
      bytes = n;
      let zname = bytes;
      // An executable with compiled code can be large: beside the output file, so the rename at the end stays in one directory of one file system.
      let dir: Fd = additions.hasCode ? outputDirectory : fdCwd();
      let fd: [Fd, UnfinishedCopy];
      block: {
        // copy self and then open it for writing
        // if we're on a mac, use clonefile() if we can
        // failure is okay, clonefile is just a fast path.
        // otherwise, just copy the file
        let file2: Pinned<CloseOnForkFile>;
        block2: {
          let triedChangingAbsDir: boolean = false;
          for (let retry = 0; retry < 3; retry++) {
            let file: Pinned<CloseOnForkFile> | ThrownSysErrorError;
            try {
              file = CloseOnForkFile.openat(dir, zname, O_CLOEXEC | RDWR | CREAT | EXCL, 0x180);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              file = e;
            }
            const file3 = file;
            if (!(file3 instanceof ThrownSysErrorError)) {
              // Not 0: WSL2 DrvFS re-checks the mode on ftruncate() (#40111).
              file2 = file3;
              break block2;
            }
            const err = file3.error;
            if (retry < 2) {
              // they may not have write access to the present working directory
              //
              // but we want to default to it since it's the
              // least likely to need to be copied due to
              // renameat() across filesystems
              //
              // so in the event of a failure, we try to
              // we retry using the tmp dir
              //
              // but we only do that once because otherwise it's just silly
              if (!triedChangingAbsDir) {
                triedChangingAbsDir = true;
                // `RealFS.tmpdirPath` lives in `fs` (T6);
                // reached via `bun_bundler`'s public re-export so this
                // crate doesn't take a direct `bun_resolver` edge.
                const inTmpdir = pinned(GenericPath.fromParts([RealFS.tmpdirPath(), zname]));
                znameOwned = inTmpdir;
                zname = znameOwned.asSlice();
                dir = fdCwd();
                // try again
                // try again
                continue;
              }
              const errno = err.getErrno();
              if (errno === SystemErrno.EPERM || errno === SystemErrno.EAGAIN || errno === SystemErrno.EBUSY) continue;
            }
            printTintedTo(
              Destination.Stderr,
              c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} failed to open temporary file to copy bun into\n${displayed(err)}\n`,
            );
            return null;
          }
          unreachable();
        }
        let x3Lives = true;
        try {
          const name = RemoveOnDrop.new<Bytes, Fd, false>(dir, zname, false);
          let nameLives = true;
          try {
            const fd2 = borrow(file2.value).handle;
            x3Lives = false;
            nameLives = false;
            const copy_ = new UnfinishedCopy(file2, name);
            let copyLives = true;
            try {
              let template2: Pinned<CloseOnDrop>;
              block3: {
                for (let retry = 0; retry < 3; retry++) {
                  const result = caught(() => sysOpen(selfExe, O_CLOEXEC | RDONLY, 0), ThrownSysErrorError);
                  if (!(result instanceof ThrownSysErrorError)) {
                    const res = result as i32;
                    template2 = CloseOnDrop.new(res);
                    break block3;
                  }
                  const err = result.error;
                  if (retry < 2) {
                    const errno = err.getErrno();
                    if (errno === SystemErrno.EPERM || errno === SystemErrno.EAGAIN || errno === SystemErrno.EBUSY) continue;
                  }
                  printTintedTo(
                    Destination.Stderr,
                    c =>
                      `${c.r}${c.red}error${c.r}${c.d}:${c.r} failed to open bun executable to copy from as read-only\n${displayed(err)}\n`,
                  );
                  return null;
                }
                unreachable();
              }
              using template: Pinned<CloseOnDrop> = template2;
              // A trimmed executable is written whole, from the template's bytes: an ELF one where it has compiled code.
              const isWrittenWhole =
                additions.trims() &&
                (target.os === OperatingSystem.Linux || target.os === OperatingSystem.Freebsd
                  ? additions.hasCode
                  : target.os === OperatingSystem.Mac);
              if (!isWrittenWhole) {
                let result: true | ThrownSysErrorError;
                try {
                  copyFile(borrow(template2.value).handle, fd2);
                  result = true;
                } catch (e) {
                  if (!(e instanceof ThrownSysErrorError)) throw e;
                  result = e;
                }
                const result2 = result;
                if (result2 instanceof ThrownSysErrorError) {
                  const e = result2.error;
                  printTintedTo(
                    Destination.Stderr,
                    c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} failed to copy bun executable into temporary file: ${displayed(e)}\n`,
                  );
                  return null;
                }
              }
              copyLives = false;
              fd = [fd2, copy_];
              break block;
            } finally {
              if (copyLives) copy_.dropSelf();
            }
          } finally {
            if (nameLives) name.drop_4();
          }
          unreachable();
        } finally {
          if (x3Lives) file2.drop();
        }
        unreachable();
      }
      const [clonedExecutableFd, copy_] = fd;
      let copyLives = true;
      try {
        additions.logPart("behind the engine: copy of the template");
        switch (target.os as OperatingSystem) {
          case OperatingSystem.Mac: {
            const bytes = payload.joined();
            const mapped: Pinned<MappedFile> | null = null as Pinned<MappedFile> | null;
            let mappedLives = true;
            try {
              let fileBytes: FileBytes;
              if (mapped !== null) {
                mappedLives = false;
                fileBytes = { kind: FileBytesKind.Mapping, value: mapped };
              } else {
                const result = caught((): Pinned<Buf> => SysFileFile.readFromFd(fdCwd(), selfExe), ThrownSysErrorError);
                if (!(result instanceof ThrownSysErrorError)) {
                  const b = result as Pinned<Buf>;
                  fileBytes = { kind: FileBytesKind.Vector, value: b };
                } else {
                  const err = result.error;
                  printTo(Destination.Stderr, `Error reading standalone module graph: ${displayed(err)}\n`);
                  return null;
                }
              }
              const template: Gc<Ref<FileBytes>> = new Ref<FileBytes>(fileBytes);
              let templateLives = true;
              try {
                if (!additions.editTemplate(new FileBytesAsImageBytes(template))) return null;
                let machoFile2: Pinned<MachoFile> | ThrownMachoError;
                try {
                  templateLives = false;
                  machoFile2 = MachoFile.over(template.value);
                } catch (e) {
                  if (!(e instanceof ThrownMachoError)) throw e;
                  machoFile2 = e;
                }
                if (machoFile2 instanceof ThrownMachoError) {
                  const e = machoFile2.error;
                  printTo(Destination.Stderr, `Error initializing standalone module graph: ${formatted(f => machoErrorFmt(e, f))}\n`);
                  return null;
                }
                const machoFile = machoFile2 as Pinned<MachoFile>;
                using machoFile4: Pinned<MachoFile> = machoFile;
                additions.addMachoSymbols(machoFile);
                const result = failureOf(() => machoFile.writeSection(bytes, additions.hasCode), ThrownMachoError);
                if (result instanceof ThrownMachoError) {
                  const e = result.error;
                  printTo(Destination.Stderr, `Error writing standalone module graph: ${formatted(f => machoErrorFmt(e, f))}\n`);
                  return null;
                }
                const file = borrow(clonedExecutableFd);
                const holdsTemplate = !additions.hasCode && !additions.trims();
                const n = caught(() => machoFile.buildAndSignInto(file, holdsTemplate), ThrownExeFormatErrorError);
                if (n instanceof ThrownExeFormatErrorError) {
                  printTo(Destination.Stderr, `Error writing standalone module graph: ${exeFormatErrorErrorName(n.error)}\n`);
                  return null;
                }
                const written: usize = n;
                // The template copy may be longer than the signed output; codesign rejects bytes past the signature.
                const result3 = failureOf(() => ftruncate(clonedExecutableFd, i64(written)), ThrownSysErrorError);
                if (result3 instanceof ThrownSysErrorError) {
                  const err = result3.error;
                  printTo(Destination.Stderr, `Error truncating temporary file: ${displayed(err)}\n`);
                  return null;
                }
                sysSafeLibcFchmod(clonedExecutableFd, 493);
                copyLives = false;
                return Injected.new(copy_, cwd);
              } finally {
                if (templateLives) dropFileBytes(template.value);
              }
            } finally {
              if (mappedLives) {
                if (mapped !== null) dropMappedFile(mapped);
              }
            }
            unreachable();
          }
          case OperatingSystem.Windows: {
            const bytes = payload.joined();
            let buf: Pinned<Buf> | ThrownSysErrorError;
            try {
              buf = borrow(clonedExecutableFd).readToEnd();
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              buf = e;
            }
            if (buf instanceof ThrownSysErrorError) {
              const err = buf.error;
              printTo(Destination.Stderr, `Error reading standalone module graph: ${displayed(err)}\n`);
              return null;
            }
            const inputBytes = buf;
            if (!additions.editTemplate(new VecU8AsImageBytes(inputBytes))) return null;
            const result = caught(() => PEFile.init(inputBytes.bytes()), ThrownPeError);
            if (result instanceof ThrownPeError) {
              const e = result.error;
              printTo(Destination.Stderr, `Error initializing PE file: ${formatted(f => errorFmt(e, f))}\n`);
              return null;
            }
            const peFile = result;
            if (injectOptions.hideConsole) {
              const result = failureOf(() => setSubsystem(peFile, IMAGE_SUBSYSTEM_WINDOWS_GUI), ThrownPeError);
              if (result instanceof ThrownPeError) {
                const e = result.error;
                printTo(Destination.Stderr, `Error setting PE subsystem: ${formatted(f => errorFmt(e, f))}\n`);
                return null;
              }
            }
            // Always strip authenticode when adding .bun section for --compile
            const result2 = failureOf(() => addBunSection(peFile, bytes, additions.hasCode), ThrownPeError);
            if (result2 instanceof ThrownPeError) {
              const e = result2.error;
              printTo(Destination.Stderr, `Error adding Bun section to PE file: ${formatted(f => errorFmt(e, f))}\n`);
              return null;
            }
            const result3 = failureOf(() => setFileOffset(clonedExecutableFd, 0n), ThrownSysErrorError);
            if (result3 instanceof ThrownSysErrorError) {
              const err = result3.error;
              printTo(Destination.Stderr, `Error seeking to start of temporary file: ${displayed(err)}\n`);
              return null;
            }
            let writer: FileWriter = clonedExecutableFd;
            let result4: true | ThrownExeFormatErrorError;
            try {
              const ref = new Ref<i32>(writer);
              try {
                peFile.write(ref);
              } finally {
                writer = ref.value;
              }
              result4 = true;
            } catch (e) {
              if (!(e instanceof ThrownExeFormatErrorError)) throw e;
              result4 = e;
            }
            if (result4 instanceof ThrownExeFormatErrorError) {
              printTo(Destination.Stderr, `Error writing PE file: ${exeFormatErrorErrorName(result4.error)}\n`);
              return null;
            }
            // Truncate to the in-memory PE size; Authenticode strip can make it shorter than the base.
            const result5 = failureOf(() => ftruncate(clonedExecutableFd, i64(peFile.len())), ThrownSysErrorError);
            if (result5 instanceof ThrownSysErrorError) {
              const err = result5.error;
              printTo(Destination.Stderr, `Error truncating PE file: ${displayed(err)}\n`);
              return null;
            }
            // Set executable permissions when running on POSIX hosts, even for Windows targets
            sysSafeLibcFchmod(clonedExecutableFd, 493);
            copyLives = false;
            return Injected.new(copy_, cwd);
          }
          case OperatingSystem.Linux:
          case OperatingSystem.Freebsd: {
            // ELF section approach: find .bun section and expand it
            const mappedTemplate = additions.trims() ? null : exeFormatMappedFileOpen(selfExe);
            let mappedTemplateLives = true;
            try {
              const mappedFile = additions.trims() && additions.hasCode ? exeFormatMappedFileOpen(selfExe) : null;
              let writtenFromCutMapping: ElfWritten | ThrownElfWriteError | null | undefined;
              if (mappedFile !== null) {
                const f = (mapped: Pinned<MappedFile>): ElfWritten | ThrownElfWriteError | null => {
                  try {
                    if (!additions.editTemplate(new MappedFileAsImageBytes(mapped))) return null;
                    const result = caught(
                      () =>
                        writeElf(clonedExecutableFd, { kind: TemplateBytesKind.ReadOnce, value: mapped }, null, payload, additions.symbols),
                      ThrownElfWriteError,
                    );
                    return result;
                  } finally {
                    dropMappedFile(mapped);
                  }
                };
                writtenFromCutMapping = f(mappedFile);
              } else {
                writtenFromCutMapping = undefined;
              }
              let written: ElfWritten | ThrownElfWriteError;
              if (writtenFromCutMapping !== undefined) {
                const written2 = writtenFromCutMapping;
                if (written2 === null) return null;
                written = written2;
              } else if (mappedTemplate !== null) {
                mappedTemplateLives = false;
                using mapped: Pinned<MappedFile> = mappedTemplate;
                additions.writeBuildId(mappedTemplate.bytesAndFile()[0]);
                const addresses = mappedTemplate.addresses();
                const [template, file] = mappedTemplate.bytesAndFile();
                const result = caught(
                  () =>
                    writeElf(
                      clonedExecutableFd,
                      { kind: TemplateBytesKind.Kept, value: template },
                      new Original(file, [addresses[0], addresses[1]]),
                      payload,
                      additions.symbols,
                    ),
                  ThrownElfWriteError,
                );
                written = result;
              } else {
                let template: Pinned<Buf> | ThrownSysErrorError;
                if (additions.hasCode) {
                  const result = caught((): Pinned<Buf> => SysFileFile.readFromFd(fdCwd(), selfExe), ThrownSysErrorError);
                  template = result;
                } else {
                  try {
                    template = borrow(clonedExecutableFd).readToEnd();
                  } catch (e) {
                    if (!(e instanceof ThrownSysErrorError)) throw e;
                    template = e;
                  }
                }
                if (template instanceof ThrownSysErrorError) {
                  const err = template.error;
                  printTo(Destination.Stderr, `Error reading executable: ${displayed(err)}\n`);
                  return null;
                }
                if (!additions.editTemplate(new VecU8AsImageBytes(template))) return null;
                try {
                  written = writeElf(
                    clonedExecutableFd,
                    { kind: TemplateBytesKind.Kept, value: template.bytes() },
                    null,
                    payload,
                    additions.symbols,
                  );
                } catch (e) {
                  if (!(e instanceof ThrownElfWriteError)) throw e;
                  written = e;
                }
              }
              if (written instanceof ThrownElfWriteError) {
                const error = written.error;
                switch (error.kind) {
                  case ElfWriteErrorKind.Template: {
                    const e = error.value;
                    printTo(Destination.Stderr, `Error initializing ELF file: ${formatted(f => elfErrorFmt(e, f))}\n`);
                    break;
                  }
                  case ElfWriteErrorKind.Elf: {
                    const e = error.value;
                    printTo(Destination.Stderr, `Error writing .bun section to ELF: ${formatted(f => elfErrorFmt(e, f))}\n`);
                    break;
                  }
                  case ElfWriteErrorKind.Seek: {
                    const err = error.value;
                    printTo(Destination.Stderr, `Error seeking to start of temporary file: ${displayed(err)}\n`);
                    break;
                  }
                  case ElfWriteErrorKind.Write: {
                    const err = error.value;
                    printTo(Destination.Stderr, `Error writing ELF file: ${displayed(err)}\n`);
                    break;
                  }
                  case ElfWriteErrorKind.Truncate: {
                    const err = error.value;
                    printTo(Destination.Stderr, `Error truncating ELF file: ${displayed(err)}\n`);
                    break;
                  }
                }
                return null;
              }
              additions.hasSymbols = written.hasSymbols;
              sysSafeLibcFchmod(clonedExecutableFd, 493);
              copyLives = false;
              return Injected.new(copy_, cwd);
            } finally {
              if (mappedTemplateLives) {
                if (mappedTemplate !== null) dropMappedFile(mappedTemplate);
              }
            }
          }
          default: {
            if (additions.needsExecutableFormat()) {
              printTintedTo(
                Destination.Stderr,
                c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} this platform's executables cannot hold compiled code\n`,
              );
              return null;
            }
            const bytes = payload.joined();
            const fstat = caught(() => sysFstat(clonedExecutableFd), ThrownSysErrorError);
            if (fstat instanceof ThrownSysErrorError) {
              const err = fstat.error;
              printTo(Destination.Stderr, `${displayed(err)}\n`);
              return null;
            }
            const seekPosition = wrapU64(maxI64(fstat.stSize, 0n));
            const totalByteCount: usize = usizeOf(seekPosition) + bytes.length + 8;
            // From https://man7.org/linux/man-pages/man2/lseek.2.html
            //
            //  lseek() allows the file offset to be set beyond the end of the
            //  file (but this does not change the size of the file).  If data is
            //  later written at this point, subsequent reads of the data in the
            //  gap (a "hole") return null bytes ('\0') until data is actually
            //  written into the gap.
            //
            const result2 = failureOf(() => setFileOffset(clonedExecutableFd, seekPosition), ThrownSysErrorError);
            if (result2 instanceof ThrownSysErrorError) {
              const err = result2.error;
              printTo(Destination.Stderr, `${displayed(err)}\nwhile seeking to end of temporary file (pos: ${seekPosition})\n`);
              return null;
            }
            let remain = bytes;
            while (remain.length !== 0) {
              let written: usize | ThrownSysErrorError;
              try {
                written = write(clonedExecutableFd, remain);
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                written = e;
              }
              if (!(written instanceof ThrownSysErrorError)) {
                remain = remain.subarray(written);
              } else {
                const err = written.error;
                printTintedTo(
                  Destination.Stderr,
                  c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} failed to write to temporary file\n${displayed(err)}\n`,
                );
                return null;
              }
            }
            // the final 8 bytes in the file are the length of the module graph with padding, excluding the trailer and offsets
            caught(() => write(clonedExecutableFd, bytesOf64(u64(totalByteCount))), ThrownSysErrorError);
            sysSafeLibcFchmod(clonedExecutableFd, 493);
            copyLives = false;
            return Injected.new(copy_, cwd);
          }
        }
      } finally {
        if (copyLives) copy_.dropSelf();
      }
    } finally {
      buf.drop();
    }
  } finally {
    cwdBuf.drop();
  }
}

/**
 * Moved up from `bun_options_types` (T3) so it can name
 * `AsyncHTTP` directly
 * instead of routing through `extern "Rust"` shims; the only callers are the
 * two `download*` fns below in this crate.
 */
function downloadToPath(target: Pinned<CompileTarget>, env: Pinned<DotenvEnvLoaderLoader>, destZ: Bytes): void {
  init(InitOpts.default());
  const refresher = Progress.default();
  refresher.refresh();
  // TODO: This is way too much code necessary to send a single HTTP request...
  const compressedArchiveBytes = MutableString.init(0x1800000);
  const urlBuffer = zeros(2048);
  const s = caught(() => target.toNpmRegistryUrl(urlBuffer), ThrownOptionsTypesErrorError);
  if (s instanceof ThrownOptionsTypesErrorError) {
    const err = s.error;
    // Return error without printing - let caller decide how to handle
    throw new ThrownStandaloneGraphErrorError(errorFromOptionsTypesErrorError(err));
  }
  const urlStrCopy = kept(s);
  const url = pinned(URL.parse(urlStrCopy));
  // The unconditional
  // `refresher.end()` below is sufficient: no fallible call sits between
  // `refresher.start` and it, so every exit path (including the
  // error returns after it) ends the node exactly once.
  // Note: reshaped for borrowck — `getHttpProxyFor` borrows
  // `env` for the proxy URL lifetime; read the bool first.
  const rejectUnauthorized = env.getTlsRejectUnauthorized();
  const httpProxy = env.getHttpProxyFor(url);
  refresher.start(letters("Downloading"), 0);
  const asyncHttp = AsyncHTTP.initSync(
    Method.GET,
    url,
    new MultiArrayListHeaderEntry(new Vec<StringPointer>(), new Vec<StringPointer>(), 0),
    NOTHING,
    NOTHING,
    httpProxy,
    ProxySettings.fromEnv(env),
    FetchRedirect.Follow,
  );
  let asyncHttpLives = true;
  try {
    asyncHttp.client.progress = refresher;
    asyncHttp.client.flags.rejectUnauthorized = rejectUnauthorized;
    let sendResult: HTTPResponseMetadata | ThrownHttpErrorError;
    try {
      asyncHttpLives = false;
      sendResult = AsyncHTTP.sendSync(asyncHttp, compressedArchiveBytes);
    } catch (e) {
      if (!(e instanceof ThrownHttpErrorError)) throw e;
      sendResult = e;
    }
    refresher.end();
    let x: HTTPResponseMetadata;
    try {
      if (sendResult instanceof ThrownHttpErrorError) throw sendResult;
      x = sendResult;
    } catch (e) {
      if (!(e instanceof ThrownHttpErrorError)) throw e;
      throw new ThrownStandaloneGraphErrorError(errorFromHttpErrorError(e.error));
    }
    const statusCode = x.response.statusCode & 0xffff;
    if (statusCode === 404) {
      // Return error without printing - let caller handle the messaging
      // Return error without printing - let caller handle the messaging
      throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.TargetNotFound });
    }
    if (statusCode === 403 || statusCode === 429 || (statusCode >= 499 && statusCode <= 599)) {
      throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.NetworkError });
    }
    if (statusCode !== 200) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.NetworkError });
  } finally {
    if (asyncHttpLives) dropAsyncHTTP(asyncHttp);
  }
  const tarballBytes = pinned(new Buf());
  refresher.refresh();
  if (compressedArchiveBytes.list.length === 0) {
    // Return error without printing - let caller handle the messaging
    throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidResponse });
  }
  refresher.start(letters("Decompressing"), 0);
  let status: Status | ThrownZlibErrorError;
  try {
    status = Inflater.new(Container.ZlibOrGzip).inflateToVec(new Ref<Bytes>(compressedArchiveBytes.list.bytes()), tarballBytes, USIZE_MAX);
  } catch (e) {
    if (!(e instanceof ThrownZlibErrorError)) throw e;
    status = e;
  }
  refresher.end();
  const streamEnd = Status.StreamEnd as Status | ThrownZlibErrorError;
  if (
    !(status instanceof ThrownZlibErrorError
      ? streamEnd instanceof ThrownZlibErrorError && equalsError(status.error, streamEnd.error)
      : !(streamEnd instanceof ThrownZlibErrorError) && status === streamEnd)
  ) {
    throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidResponse });
  }
  refresher.refresh();
  refresher.start(letters("Extracting"), 0);
  const tmpnameBuf = zeros(1024);
  const cwd2 = fdCwd();
  const via$standaloneGraphErrorErrorFromSystemErrno$ThrownSystemErrno2: Bytes = viaSystemErrno(() =>
    FileSystem.tmpname(letters("tmp"), tmpnameBuf, fastRandom()),
  );
  const tempdirName = RemoveOnDrop.new<Bytes, Fd>(cwd2, via$standaloneGraphErrorErrorFromSystemErrno$ThrownSystemErrno2, true);
  try {
    let kept2: Pinned<Dir> | null = null;
    let tmpdir2: Pinned<Dir>;
    try {
      try {
        const made = Dir.cwd();
        kept2 = made;
        const name = tempdirName.name;
        if (name === null) unreachable();
        tmpdir2 = made.makeOpenPath(name, OpenDirOptions.default());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownStandaloneGraphErrorError(errorFromSysErrorError(e.error));
      }
    } finally {
      if (kept2 !== null) kept2.drop();
    }
    using tmpdir: Pinned<Dir> = tmpdir2;
    // "package/bin"
    let extractRes: u32 | ThrownArchiveErrorError;
    try {
      extractRes = archiverExtractToDir(
        tarballBytes.bytes(),
        tmpdir2.fd,
        null,
        true,
        new ExtractOptions(/* depthToSkip */ 2, /* log */ false, /* npm */ false, /* skipSymlinks */ false, /* newDestination */ false),
      );
    } catch (e) {
      if (!(e instanceof ThrownArchiveErrorError)) throw e;
      extractRes = e;
    }
    if (extractRes instanceof ThrownArchiveErrorError) {
      refresher.end();
      // Return error without printing - let caller handle the messaging
      throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.ExtractionFailed });
    }
    let didRetry: boolean = false;
    for (;;) {
      const srcName =
        target.os === OperatingSystem.Windows ? zStrFromSliceWithNul(letters("bun.exe\u0000")) : zStrFromSliceWithNul(letters("bun\u0000"));
      let mv: true | ThrownSysErrorError;
      try {
        moveFileZ(tmpdir2.fd, srcName, FD_INVALID, destZ);
        mv = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        mv = e;
      }
      if (mv instanceof ThrownSysErrorError) {
        // fallthrough, failed for another reason
        if (!didRetry) {
          didRetry = true;
          const dirname = dirnameOrRoot(destZ);
          if (dirname.length !== 0) {
            let kept2: Pinned<Dir> | null = null;
            let x: true | ThrownSysErrorError;
            try {
              try {
                const made = Dir.cwd();
                kept2 = made;
                made.makePath(dirname);
                x = true;
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                x = e;
              }
            } finally {
              if (kept2 !== null) kept2.drop();
            }
            continue;
          }
        }
        refresher.end();
        // Return error without printing - let caller handle the messaging
        throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.ExtractionFailed });
      }
      break;
    }
    refresher.end();
  } finally {
    tempdirName.drop_4();
  }
  refresher.refresh();
}

/**
 * The bun executable a `--compile` build for `target` injects into: `selfExePath` if given, this process for the
 * host target, otherwise the cached download of that platform's bun at this version (fetched now if missing).
 */
export function targetExecutable(target: Pinned<CompileTarget>, env: Pinned<DotenvEnvLoaderLoader>, selfExePath2: Bytes | null): Bytes {
  if (selfExePath2 !== null) return zBoxFromVecWithNul(Buf.of(selfExePath2));
  if (target.isDefault()) {
    const result = caught(() => utilSelfExePath(), ThrownErrorError);
    if (!(result instanceof ThrownErrorError)) return zBoxFromVecWithNul(Buf.of(result));
    throw new ThrownCompileError(compileErrorFmt(`failed to get self executable path: ${bunCoreErrorErrorName(result.error)}`));
  }
  const versionStr = pinned(new Buf());
  versionStr.addText(displayed(target));
  versionStr.push(0);
  const versionZstr = zStrFromSliceWithNul(versionStr.bytes());
  let needsDownload: boolean = true;
  let result: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
  try {
    const ref = new Ref<boolean>(needsDownload);
    try {
      result = target.exePath(versionZstr, env, ref);
    } finally {
      needsDownload = ref.value;
    }
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    result = e;
  }
  if (result instanceof ThrownNameTooLong) {
    throw new ThrownCompileError(
      compileErrorFmt(`Cache directory path for '${displayed(target)}' is too long: ${asUtf8(fetchCacheDirectoryPath().bytes())}`),
    );
  }
  const dest = result;
  if (needsDownload) {
    const result = failureOf(() => downloadToPath(target, env, dest.asSlice()), ThrownStandaloneGraphErrorError);
    if (result instanceof ThrownStandaloneGraphErrorError) {
      const e = result.error;
      let error: CompileError;
      switch (e.kind) {
        case ErrorKind.TargetNotFound:
          error = compileErrorFmt(
            `Target platform '${displayed(target)}' is not available for download. Check if this version of Bun supports this target.`,
          );
          break;
        case ErrorKind.NetworkError:
          error = compileErrorFmt(
            `Network error downloading executable for '${displayed(target)}'. Check your internet connection and proxy settings.`,
          );
          break;
        case ErrorKind.InvalidResponse:
          error = compileErrorFmt(`Downloaded file for '${displayed(target)}' appears to be corrupted. Please try again.`);
          break;
        case ErrorKind.ExtractionFailed:
          error = compileErrorFmt(`Failed to extract executable for '${displayed(target)}'. The download may be incomplete.`);
          break;
        default:
          error = compileErrorFmt(`Failed to download '${displayed(target)}': ${standaloneGraphErrorErrorName(e)}`);
      }
      throw new ThrownCompileError(error);
    }
  }
  return zBoxFromVecWithNul(Buf.of(dest.asSlice()));
}

/**
 * `--compile --bytecode` for another platform: that executable's builtins section (`builtins`), so
 * the bundler can generate bytecode for *its* internal modules. `Ok(None)` when the executable has no section this bun
 * can read; builtin bytecode is skipped then.
 */
export function targetBuiltins(target: Pinned<CompileTarget>, env: Pinned<DotenvEnvLoaderLoader>, selfExePath: Bytes | null): Bytes | null {
  const exe = targetExecutable(target, env, selfExePath);
  let section2: Pinned<Buf> | ThrownBuiltinsError | ThrownSysErrorError;
  try {
    section2 = withExecutableImage_ResultVecU8BuiltinsErrorFn(zBoxAsZstr(exe), image => {
      const [offset, length]: [usize, usize] = findSection(image);
      const section = pinned(Buf.filled(length, 0));
      if (!image.read(offset, section.bytes())) throw new ThrownBuiltinsError(BuiltinsError.Invalid);
      Builtins.parse(section.bytes());
      return section;
    });
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    section2 = e;
  }
  if (section2 instanceof ThrownSysErrorError) {
    const e = section2.error;
    throw new ThrownCompileError(compileErrorFmt(`failed to read executable for '${displayed(target)}': ${displayed(e)}`));
  }
  const section = section2;
  if (!(section instanceof ThrownBuiltinsError)) {
    // No section (a bun from before there was one), a newer layout than this bun reads, or a container this reader
    // doesn't handle: its internal modules load from source. A section that is there but malformed is an error.
    return section.bytes();
  }
  if (
    section instanceof ThrownBuiltinsError &&
    (section.error === BuiltinsError.MissingSection ||
      section.error === BuiltinsError.UnsupportedVersion ||
      section.error === BuiltinsError.UnrecognizedExecutable)
  )
    return null;
  if (!(section instanceof ThrownBuiltinsError)) unreachable();
  const e = section.error;
  throw new ThrownCompileError(
    compileErrorFmt(
      `failed to read the builtin modules of the executable for '${displayed(target)}': ${formatted(f => builtinsErrorFmt(e, f))}`,
    ),
  );
}

/** The writer of ELF files takes the image from where it lies. Those of Mach-O and PE files make the whole file in one buffer. */
function placeOfImage(target: Pinned<CompileTarget>, program: Pinned<CompiledProgramInput> | null): ImagePlace {
  "use inline";
  const os = target.os;
  if ((os === OperatingSystem.Linux || os === OperatingSystem.Freebsd) && program !== null) return ImagePlace.OutsideGraph;
  return ImagePlace.InGraph;
}

export function toExecutable(
  target: Pinned<CompileTarget>,
  outputFiles: Lasting<Pinned<OutputFile>[]>,
  rootDir: Fd,
  modulePrefix: Bytes,
  outfile: Bytes,
  env: Pinned<DotenvEnvLoaderLoader>,
  outputFormat: Format,
  windowsOptions: Pinned<WindowsOptions>,
  compileExecArgv: Bytes,
  selfExePath: Bytes | null,
  flags: Flags,
  runtimeOptions: RuntimeOptions,
  additions: Pinned<ExecutableAdditions>,
): CompileResult {
  const imagePlace = placeOfImage(target, additions.compiledProgram);
  let result: GraphBytes | ThrownStandaloneGraphErrorError;
  try {
    const program = additions.compiledProgram;
    result = toBytes(target, modulePrefix, outputFiles, outputFormat, compileExecArgv, flags, runtimeOptions, program, imagePlace);
  } catch (e) {
    if (!(e instanceof ThrownStandaloneGraphErrorError)) throw e;
    result = e;
  }
  if (result instanceof ThrownStandaloneGraphErrorError) {
    return compileResultFailFmt(`failed to generate module graph bytes: ${standaloneGraphErrorErrorName(result.error)}`);
  }
  const b = result;
  const bytes = b.bytes;
  const image = b.image;
  if (bytes.length === 0) return compileResultFail(CompileErrorReason.NoOutputFiles);
  if (additions.compiledProgram !== null) bunAotLogPartOutsideStages("behind the engine: the payload");
  // bytes drops at end of scope
  const selfExe = caught(() => targetExecutable(target, env, selfExePath), ThrownCompileError);
  if (selfExe instanceof ThrownCompileError) return { kind: CompileResultKind.Err, value: selfExe.error };
  const injection = additions.forInjection(image);
  const imageOutsideGraph =
    imagePlace === ImagePlace.InGraph ? null : additions.compiledProgram !== null ? additions.compiledProgram.image : null;
  const payload = PayloadParts.new(bytes.bytes(), image, imageOutsideGraph);
  const injected = inject(payload, zBoxAsZstr(selfExe), windowsOptions, target, rootDir, injection);
  if (injected === null) {
    // inject() has already printed the specific error.
    return compileResultFailFmt(`failed to write compiled executable ${asUtf8(outfile)}`);
  }
  let injectedPartLives = true;
  try {
    const fd = borrow(injected.file.value).handle;
    additions.details.become(injection.intoDetails(fd));
    // Set executable permissions (0o755 = rwxr-xr-x) - makes it executable for owner, readable/executable for group and others
    failureOf(() => sysFchmod(fd, 493), ThrownSysErrorError);
    // Build the absolute destination path
    // On Windows, we need an absolute path for MoveFileExW
    // Get the current working directory and join with outfile
    // Close the file handle before moving (Windows requires this)
    // Set Windows icon and/or metadata using unified function
    // The file has been moved to dest_path
    const injectedName = injected.tempPath.name;
    const tempPosix = (injectedName !== null ? injectedName.asSlice() : null)!;
    const outfilePosix = pinned(GenericPath.fromU8(basename(outfile)));
    const tempDir = injected.tempPath.dir;
    const result = failureOf(() => moveFileZWithHandle(fd, tempDir, tempPosix, rootDir, outfilePosix.asSlice()), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const e = result.error;
      if (e.getErrno() === SystemErrno.EISDIR) {
        return compileResultFailFmt(`${asUtf8(outfile)} is a directory. Please choose a different --outfile or delete the directory`);
      }
      return compileResultFailFmt(`failed to rename ${asUtf8(tempPosix)} to ${asUtf8(outfile)}: ${asUtf8(e.getName())}`);
    }
    injectedPartLives = false;
    injected.tempPath.keep<Pinned<GenericPath<Pinned<HeapBackend>>>>(ownDrop);
    return { kind: CompileResultKind.Success };
  } finally {
    injected.file.drop();
    if (injectedPartLives) injected.tempPath.drop();
  }
}

/**
 * Writes the ahead-of-time bytecode of the internal modules, the shared
 * bytecode string table and the module-info string table. Returns the builtin
 * table (`u32 count`, then `count` × `{ u32 id, StringPointer bytes }`) and
 * the two string tables' pointers.
 */
function appendSharedBytecode(
  stringBuilder: Pinned<StringBuilder>,
  outputFiles: Lasting<Pinned<OutputFile>[]>,
  embedPrelinkedGraph: boolean,
  linked: boolean,
): [Pinned<Buf>, StringPointer, StringPointer, StringPointer] {
  const builtinBytecodeTable = pinned(new Buf());
  let count: u32 = 0;
  builtinBytecodeTable.add32(0);
  for (const outputFile of outputFiles) {
    if (outputFile.outputKind !== OutputKind.BuiltinBytecode) continue;
    const x = outputFile.value;
    if (x.kind !== ValueKind.Buffer) continue;
    const bytes = x.bytes;
    const id = isUtf8(outputFile.destPath) ? parseU32(latin1(outputFile.destPath), 10) : null;
    if (id === null) continue;
    // The cache-entry offset for now; `toBytes` makes it a range of the payload once that is placed.
    const pointer = linked ? new StringPointer(outputFile.bytecodeEntryOffset, 0) : appendBytecodeAligned(stringBuilder, bytes);
    builtinBytecodeTable.add32(id);
    builtinBytecodeTable.add32(pointer.offset);
    builtinBytecodeTable.add32(pointer.length);
    count = (count + 1) >>> 0;
  }
  builtinBytecodeTable.room.set(bytesOf32(count));
  let bytecodeStringTablePtr = StringPointer.default();
  for (const outputFile of outputFiles) {
    if (outputFile.outputKind !== OutputKind.BytecodeStringTable) continue;
    const x = outputFile.value;
    if (x.kind !== ValueKind.Buffer) continue;
    bytecodeStringTablePtr = appendBytecodeAligned(stringBuilder, x.bytes);
  }
  let moduleInfoStringTablePtr = StringPointer.default();
  const table = outputFiles.find(item => item.outputKind === OutputKind.ModuleInfoStringTable) ?? null;
  if (table !== null) {
    // 4-byte aligned at runtime (the section payload starts 8 bytes past a page boundary): JSC reads the slots in place.
    const padding = (4 - (stringBuilder.len % 4)) % 4;
    stringBuilder.writable().fill(0, 0, padding);
    stringBuilder.len += padding;
    moduleInfoStringTablePtr = stringBuilder.appendCount(valueAsSlice(table.value));
  }
  let prelinkedModuleGraphPtr = StringPointer.default();
  if (embedPrelinkedGraph) {
    const graph = outputFiles.find(item => item.outputKind === OutputKind.PrelinkedModuleGraph) ?? null;
    if (graph !== null) prelinkedModuleGraphPtr = appendBytecodeAligned(stringBuilder, valueAsSlice(graph.value));
  }
  return [builtinBytecodeTable, bytecodeStringTablePtr, moduleInfoStringTablePtr, prelinkedModuleGraphPtr];
}

/** What is appended next starts at a multiple of `alignment` once mapped. The section data begins 8 bytes after a page-aligned address (the length header). */
function alignNextAppend(stringBuilder: Pinned<StringBuilder>, alignment: usize): void {
  const padding = nextMultipleOf(stringBuilder.len + 8, alignment) - (stringBuilder.len + 8);
  stringBuilder.writable().fill(0, 0, padding);
  stringBuilder.len += padding;
}

/**
 * JSC reads cached bytecode in place and expects its start 128-byte aligned once mapped. The section data begins
 * 8 bytes after a page-aligned address (the length header), so the offset must be 120 mod 128.
 */
function appendBytecodeAligned(stringBuilder: Pinned<StringBuilder>, bytecode: Bytes): StringPointer {
  const targetMod = 120;
  const currentMod = stringBuilder.len % 128;
  const padding = currentMod <= targetMod ? targetMod - currentMod : 128 - currentMod + targetMod;
  const writable = stringBuilder.writable();
  writable.fill(0, 0, padding);
  stringBuilder.len += padding;
  const alignedOffset = stringBuilder.len;
  stringBuilder.writable().set(bytecode);
  stringBuilder.len += bytecode.length;
  return new StringPointer(alignedOffset >>> 0, bytecode.length >>> 0);
}

/**
 * Source map serialization in the bundler is specially designed to be
 * loaded in memory as is. Source contents are compressed with ZSTD to
 * reduce the file size, and mappings are stored as an InternalSourceMap
 * blob (varint deltas + sync points) so lookups need no decode pass.
 */
function serializeJsonSourceMapForStandalone(headerList: Pinned<Buf>, stringPayload: Pinned<Buf>, jsonSource: Bytes): void {
  const jsonSrc = pinned(Source.initPathStringString("sourcemap.json", jsonSource));
  const log = Log.init();
  // the allocator given to the JS parser is not respected for all parts
  // of the parse, so we need to remember to reset the ast store
  newStoreResetGuard();
  const parsed = ParsedJson.parseJson(jsonSrc, log);
  if (parsed instanceof ThrownParsersErrorError) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidSourceMap });
  const json = parsed.root;
  const mappingsStr = json.get(letters("mappings"));
  if (mappingsStr === null) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidSourceMap });
  const mapVlq = mappingsStr.asUtf8StringLiteral();
  if (mapVlq === null) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidSourceMap });
  const jsonLetters = json.get(letters("sourcesContent"));
  if (jsonLetters === null) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidSourceMap });
  const data = jsonLetters.data;
  if (data.kind !== DataKind.EArrayJSON) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidSourceMap });
  const arr = data.value;
  const sourcesContent = storeRefGet2(arr);
  const letters2 = json.get(letters("sources"));
  if (letters2 === null) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidSourceMap });
  const data2 = letters2.data;
  if (data2.kind !== DataKind.EArrayJSON) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidSourceMap });
  const arr2 = data2.value;
  const sourcesPaths = storeRefGet2(arr2);
  if (sourcesContent.items().length !== sourcesPaths.items().length) {
    throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidSourceMap });
  }
  const vlq = fromVlq(mapVlq);
  if (vlq instanceof ThrownFromVlqError) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidSourceMap });
  // Every offset/length in the serialized map is a u32 `StringPointer`;
  // anything that cannot be represented is a build error, not a crash.
  const sourceFilesCount = sourcesPaths.items().length;
  if (vlq.length > 0xffffffff) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.SourceMapTooLarge });
  const header = new Header(sourceFilesCount, vlq.length);
  headerList.add(
    storedAll([header], 8, (header2, to, at) => {
      header2.store(to, at);
    }),
  );
  // path + source
  const stringPayloadStartLocation = 8 + 8 * sourcesContent.items().length * 2 + vlq.length;
  for (const item of sourcesPaths.items()) {
    const utf8 = jsonValueAsStr(item);
    if (utf8 === null) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidSourceMap });
    const offset = stringPayload.length;
    stringPayload.add(utf8);
    const x = offset + stringPayloadStartLocation;
    if (x > 0xffffffff) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.SourceMapTooLarge });
    const length = stringPayload.length - offset;
    if (length > 0xffffffff) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.SourceMapTooLarge });
    const slice: StringPointer = new StringPointer(x, length);
    headerList.add32(slice.offset);
    headerList.add32(slice.length);
  }
  for (const item of sourcesContent.items()) {
    const utf8 = jsonValueAsStr(item);
    if (utf8 === null) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.InvalidSourceMap });
    const offset = stringPayload.length;
    // Not just what this one needs, as more follow.
    const bound = compressBound(utf8.length);
    if (bound === null) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.SourceMapTooLarge });
    stringPayload.reserve(bound);
    const result = failureOf(() => compressAppend(stringPayload, utf8, 1), ThrownZstdDecoderErrorError);
    if (result instanceof ThrownZstdDecoderErrorError) unreachable();
    const x = offset + stringPayloadStartLocation;
    if (x > 0xffffffff) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.SourceMapTooLarge });
    const length = stringPayload.length - offset;
    if (length > 0xffffffff) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.SourceMapTooLarge });
    const slice: StringPointer = new StringPointer(x, length);
    headerList.add32(slice.offset);
    headerList.add32(slice.length);
  }
  headerList.add(vlq);
}

export class ThrownCompileError {
  constructor(readonly error: CompileError) {}
}
