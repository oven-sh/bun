"use on demand";
import { Buf, bytesOf32, concat, orderOfBytes, stripPrefix, stripPrefixBytes, stripSuffix, zeros } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  endsWith,
  endsWithText,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
} from "../../rust/bytes.ts";
import { Ref, caught, holdsFor, isSomeAnd, orNull, orderOf, wrappingSub } from "../../rust/core.ts";
import { displayed, numberIsFinite, saturatingAddUsize } from "../../rust/formatting.ts";
import { indexOfUntidySlash } from "../../rust/highway.ts";
import {
  checkedAddUsize,
  checkedMulUsize,
  divCeilU64,
  divEuclidI64,
  isPowerOfTwo,
  nextMultipleOf,
  remEuclidI64,
} from "../../rust/integers.ts";
import { allFrom, anyFrom, positionFrom } from "../../rust/lists.ts";
import { defined, loadedAll, storedAll } from "../../rust/pointers.ts";
import { piecesOf } from "../../rust/rare.ts";
import { beginOnce, endOnce, makeOnce } from "../../rust/threads.ts";
import { Vec, filled, mappedList, only, partitionPoint, pinned, roomy, vecOf } from "../../rust/vec.ts";
import {
  Ordered,
  Relaxed,
  addressOfBytes,
  addressOfElement,
  bitOf,
  catchUp,
  ch,
  floatOf32,
  i64,
  letters,
  load32,
  load64,
  store32,
  subarray,
  swap,
  u64,
  wrapI64,
  wrapU64,
} from "dough";
import { Loader, loaderIsJavascriptLike } from "../ast/loader.ts";
import { trimRight } from "../bun-alloc/index.ts";
import { IS_MAC } from "../bun-core/env.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { quote } from "../bun-core/fmt.ts";
import { Destination, enableColorFor, printTintedTo, printTo } from "../bun-core/output.ts";
import {
  containsChar,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfCharUsize,
  split,
} from "../bun-core/string/immutable.ts";
import type { StringBuilder } from "../bun-core/string/string-builder.ts";
import {
  type Fd,
  FileKind,
  StringPointer,
  appendInParallel,
  fdCwd,
  kindFromMode,
  loadStringPointer,
  zBoxAsZstr,
  zBoxFromBytes,
} from "../bun-core/util.ts";
import { StringArrayHashMap, stringArrayHashMapOptionBoxU8sStringContextDefault_Default } from "../collections/array-hash-map.ts";
import { sortSliceUnstableBy, sortSliceUnstableByKey } from "../collections/index-sort.ts";
import { boxU8sCmp, u32Cmp } from "../common/answers.ts";
import { filled6U32 } from "../common/members.ts";
import { ThrownNameTooLong } from "../common/records.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { repeat } from "../model/alloc/slice.ts";
import type { EngineModuleId } from "../model/aot-interface/engine/shared.ts";
import { exit } from "../model/core.ts";
import { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";
import { flush } from "../model/core/output.ts";
import { selfExePath } from "../model/core/util.ts";
import { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { mayHoldModuleAtOrBelow } from "../model/resolver/compiled-program.ts";
import { fromDescriptorAt, getData } from "../model/standalone-graph.ts";
import { getgid, getuid } from "../model/sys/c.ts";
import { isBunStandaloneFilePath } from "../options-types/index.ts";
import { basename, dirname, extension, isAbsolute, withoutNtPrefix, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { toPortable, toPortableInPlace } from "../paths/portable.ts";
import {
  CompiledEntryPoint,
  CompiledFurtherPackageName,
  CompiledPackageName,
  CompiledPathAlias,
  CompiledProgram,
  type FoundForFileSystemAlone,
  ImageFile,
  NamesReadLater,
  compareSourcePaths,
  isInDirectory,
  nameInPlainExecutable,
  sortsBeforeDirectoryContents,
} from "../resolver/compiled-program.ts";
import type { FurtherPackageName } from "../resolver/package-names.ts";
import { LINKED_BYTECODE_REGION_COUNT } from "../resolver/standalone-module-graph.ts";
import { ErrorKind, type StandaloneGraphErrorError, ThrownStandaloneGraphErrorError } from "./error.ts";
import {
  BASE_PUBLIC_PATH,
  BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX,
  type CompiledModuleGraphFile,
  FLAGS_HAS_BUILTIN_BYTECODE,
  FLAGS_HAS_BYTECODE_STRING_TABLE,
  FLAGS_HAS_COMPILED_PROGRAM,
  FLAGS_HAS_LINKED_BYTECODE_PAYLOAD,
  FLAGS_HAS_MODULE_INFO_STRING_TABLE,
  FLAGS_HAS_PRELINKED_MODULE_GRAPH,
  FLAGS_HAS_RUNTIME_OPTIONS,
  FLAGS_HAS_SOURCE_HASHES,
  FLAGS_HAS_STARTUP_MODULE_COUNT,
  File,
  type Flags,
  INSTANCE,
  LINKED_PAYLOAD_RECORD,
  type LazySourceMap,
  LazySourceMapKind,
  type Offsets,
  RUNTIME_OPTIONS_HAS_JIT_POLICY,
  type RuntimeOptions,
  TRAILER,
  dirStat,
  loadCompiledModuleGraphFile,
  loadOffsets,
  runtimeOptionsDefault,
  sliceTo,
  sliceToMut,
  sliceToZ,
} from "./standalone-module-graph.ts";
import { Dir } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import {
  type IteratorResult,
  directoryExistsAt,
  exists,
  existsZ,
  getcwd,
  iterateDir,
  lstat,
  pread,
  stat as sysStat,
} from "../sys/index.ts";
import { PosixStat } from "../sys/posix-stat.ts";
import { GuardedBy, GuardedBy2 } from "../threading/guarded.ts";

function loadCompiledEntryPointRecord(from: Bytes, at: usize): CompiledEntryPointRecord {
  return new CompiledEntryPointRecord(load32(from, at), load32(from, at + 4), loadStringPointer(from, at + 8));
}

function loadCompiledProgramRecord(from: Bytes, at: usize): CompiledProgramRecord {
  return new CompiledProgramRecord(loadStringPointer(from, at), load32(from, at + 8), load32(from, at + 12));
}

function put5(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  to[at + 4] = from[4];
  store32(to, at + 0, load32(from, 0));
}

const CORRUPTED: StandaloneGraphErrorError = { kind: ErrorKind.CorruptedCompiledProgram };

/** The `u64` length before the payload, in a section of an executable and in `toGraphBytes`. */
const PAYLOAD_HEADER_SIZE: usize = 8;

const RECORD_SIZE: usize = 16;

const PRESERVES_SOURCE_PATHS: u32 = 1;

/** Behind the path aliases: the length of `CompiledProgramInput.rootBelowWorkingDirectory`, then the path. */
const HAS_ROOT_BELOW_WORKING_DIRECTORY: u32 = 4;

const ALLOWS_CODE_FROM_DISK: u32 = 8;

const HAS_ROOT_FOLDERS_SPELLED: u32 = 16;

const HAS_ROOT_FROM_EXECUTABLE: u32 = 32;

const HAS_FURTHER_PACKAGE_NAMES: u32 = 64;

const HAS_ROOT_ON_BUILD_MACHINE: u32 = 128;

const HAS_ASSETS_NAMED_AT_ROOT: u32 = 0x100;

const NAMES_PLUGIN: u32 = 0x200;

const HAS_LEVELS_ABOVE_ROOT: u32 = 0x400;

/** Behind the further names of packages: the length of `CompiledProgramInput.refusedData`, then the records. */
const HAS_REFUSED_DATA: u32 = 0x800;

/** Behind the refused data: the length of `CompiledProgramInput.loadersGivenToBuild`, then the bytes. */
const HAS_LOADERS_GIVEN_TO_BUILD: u32 = 0x1000;

/** `stDev` of embedded files and folders. No real device has this number. */
const EMBEDDED_FILES_DEVICE: u32 = 0x62756e66;

export class StandaloneModuleGraph implements Value {
  constructor(
    readonly files: Inline<Pinned<StringArrayHashMap<Pinned<File>>>>,
    /** Directory prefixes derived from `files` keys (no trailing `/`, always posix-separated). */
    readonly dirs: Inline<Pinned<StringArrayHashMap<true>>>,
    readonly entryPointId: u32,
    readonly compileExecArgv: Bytes,
    readonly flags: Flags,
    readonly runtimeOptions: RuntimeOptions,
    readonly compiledProgram: Pinned<CompiledProgram> | null,
    readonly sourcesOnDisk: Inline<Pinned<GuardedBy<Pinned<StringArrayHashMap<Bytes | null>>, StringArrayHashMap<Bytes | null>>>>,
  ) {}

  static getRef(): Pinned<StandaloneModuleGraph> | null {
    return INSTANCE[0];
  }

  find(this: Pinned<StandaloneModuleGraph>, name: Bytes): Pinned<File> | null {
    "use inline";
    if (!isBunStandaloneFilePath(name)) return null;
    return this.findFileAssumeStandalonePath(name);
  }

  lookupFile(this: Pinned<StandaloneModuleGraph>, name: Bytes): Pinned<File> | null {
    const file = this.files.get(name);
    let file2: Pinned<File> | null;
    if (file !== null) {
      file2 = file;
    } else {
      const f = (): Pinned<File> | null => {
        const rootAssetKey = this.rootAssetKey(name);
        if (rootAssetKey === null) return null;
        return this.files.get(rootAssetKey.bytes());
      };
      file2 = f();
    }
    if (file2 !== null) return file2;
    const f = (): Pinned<File> | null => {
      const keyOfFileAboveRoot = this.keyOfFileAboveRoot(name);
      if (keyOfFileAboveRoot === null) return null;
      return this.files.get(keyOfFileAboveRoot.bytes());
    };
    return f();
  }

  findRef(this: Pinned<StandaloneModuleGraph>, name: Bytes): Pinned<File> | null {
    "use inline";
    // What the program has written is on the disk: `findWrittenFile`.
    if (findWrittenFile(name) !== null) return null;
    return this.findEmbeddedFile(name);
  }

  /** `findRef`, also for a file that was written on the disk. */
  findEmbeddedFile(this: Pinned<StandaloneModuleGraph>, name: Bytes): Pinned<File> | null {
    if (!isBunStandaloneFilePath(name)) return this.findAtSourcePath(name);
    const file = this.lookupFile(name);
    const file2 = file !== null && !isRemovedByProgram(file.name) ? file : null;
    return file2 !== null && !this.hasFileVanished(file2.name) ? file2 : null;
  }

  /** What a program reads as data: not the file of a compiled entry point, which is in the graph for its name alone. */
  findData(this: Pinned<StandaloneModuleGraph>, name: Bytes): Pinned<File> | null {
    "use inline";
    const ref = this.findRef(name);
    return ref !== null && !this.isFileOfCompiledEntryPoint(ref) ? ref : null;
  }

  containsFile(this: Pinned<StandaloneModuleGraph>, name: Bytes): boolean {
    "use inline";
    return this.findRef(name) !== null;
  }

  stat(this: Pinned<StandaloneModuleGraph>, name: Bytes): Pinned<Stat> | null {
    const file = this.findRef(name);
    if (file !== null) {
      const stat = file.stat();
      this.fillStatForFileSystemAlone(file.name, stat);
      return stat.copy();
    }
    const buffer = pinned(GenericPath.new());
    const key = this.directoryKey(name, buffer);
    if (key === null) return null;
    const stat = dirStat();
    this.fillStatForFileSystemAlone(key, stat);
    return stat.copy();
  }

  static normalizeDirPath(name: Bytes, buf: Pinned<GenericPath<Pinned<HeapBackend>>>): Bytes {
    return trimRight(name, letters("/"));
  }

  findDir(this: Pinned<StandaloneModuleGraph>, name: Bytes): boolean {
    const buf = pinned(GenericPath.new());
    return this.directoryKey(name, buf) !== null;
  }

  /** `(entry, isDir)`; `entry` is the basename, or the `name`-relative path when `recursive`. */
  readdir(this: Pinned<StandaloneModuleGraph>, name: Bytes, recursive: boolean): Pinned<Vec<[Bytes, boolean]>> | null {
    const buf = pinned(GenericPath.new());
    const found = this.directoryKey(name, buf);
    if (found === null) return null;
    const listed = pinned(this.listFolder(found, recursive));
    const [shared, folders]: [Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>] = this.findFoldersNamedAlike(name, found) ?? [
      pinned(new Buf()),
      pinned(new Vec<Pinned<Buf>>()),
    ];
    for (const folder of folders.all()) {
      const more = pinned(this.listFolder(folder.bytes(), recursive));
      const isNew = (entry: [Bytes, boolean]): boolean => {
        const below = (folder: Bytes): Pinned<Buf> => concat(folder, letters("/"), entry[0]);
        return (
          !listed.all().some(x => isSame(x[0], entry[0])) &&
          this.isNamedAtRoot(below(shared.bytes()).bytes(), below(folder.bytes()).bytes())
        );
      };
      const bytess = more.all();
      const more2 = pinned(new Vec<[Bytes, boolean]>());
      for (const item of bytess) {
        if (!isNew(item)) continue;
        more2.push(item);
      }
      listed.add(more2.all());
    }
    for (const entry of this.listAssetsNamedAtRoot(found, recursive).all()) {
      if (!listed.all().some(x => isSame(x[0], entry[0]))) listed.push(entry);
    }
    if (!isBunStandaloneFilePath(name)) {
      const name2 = withoutTrailingSep(name);
      listed.retain(([below, isFolder]) => {
        return this.holdsAtSourcePath(concat(name2, letters("/"), below).bytes(), isFolder);
      });
    }
    return listed;
  }

  listFolder(this: Pinned<StandaloneModuleGraph>, name: Bytes, recursive: boolean): Vec<[Bytes, boolean]> {
    const prefix = pinned(new Buf(name.length + 1));
    prefix.add(name);
    prefix.push(ch("/"));
    const seen = pinned(StringArrayHashMap.default2<boolean>());
    const push = (key: Bytes, isDir: boolean): void => {
      if (key.length <= prefix.length || !startsWith(key, prefix.bytes())) return;
      const rel = key.subarray(prefix.length);
      if (recursive) {
        seen.put(rel, isDir);
        return;
      }
      const sep = immutableIndexOfChar(rel, ch("/"));
      if (sep !== null) {
        seen.put(rel.subarray(0, sep), true);
        return;
      }
      seen.put(rel, isDir);
    };
    // An entry point that was compiled ahead of time is listed below, under the name of its source, and so is an embedded copy of that source, which has a later record with the same module.
    const isListedBelow = (index: usize, key: Bytes): boolean => {
      const compiledProgram = this.compiledProgram;
      let compiledProgram2: [Pinned<CompiledProgram>, CompiledEntryPoint] | null;
      if (compiledProgram !== null) {
        const f = (program: Pinned<CompiledProgram>): [Pinned<CompiledProgram>, CompiledEntryPoint] | null => {
          if (index > 0xffffffff) return null;
          const entryPointByFileIndex = program.entryPointByFileIndex(index);
          if (entryPointByFileIndex === null) return null;
          return [program, entryPointByFileIndex];
        };
        compiledProgram2 = f(compiledProgram);
      } else {
        compiledProgram2 = null;
      }
      if (compiledProgram2 === null) return false;
      const [program, entryPoint] = compiledProgram2;
      // An asset, or a file that is imported as one, may have the name of an entry point's empty file.
      // The file of an entry point differs from its module in the extension alone, wherever it stands among the files.
      const hasNameOfModule = (): boolean => {
        const stem = (name: Bytes): usize => name.length - extension(name).length;
        const module = entryPoint.modulePath;
        return compareSourcePaths(key.subarray(0, stem(key)), module.subarray(0, stem(module))) === 0;
      };
      const hasEarlierRecord = (): boolean => {
        return program.entryPoints.some(x => x.fileIndex < entryPoint.fileIndex && x.moduleId === entryPoint.moduleId);
      };
      const isCopy = (): boolean => !hasNameOfModule() && hasEarlierRecord();
      return (
        this.findFileRecord(key) === null &&
        (loaderIsJavascriptLike(this.files.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[index].loader) || isCopy())
      );
    };
    const all = this.files.inner.getKeys();
    for (let index = 0; index < all.length; index++) {
      const key = all[index];
      const isRemoved = (): boolean => isRemovedByProgram(key) && findWrittenFile(key) === null;
      if (!isListedBelow(index, key) && !isRemoved() && !this.hasFileVanished(key)) push(key, false);
    }
    for (const key of this.dirs.inner.getKeys()) {
      if (startsWith(key, name) && !isRemovedByProgram(key) && !this.hasFolderVanished(key)) push(key, true);
    }
    const pushWithFolders = (key: Bytes): void => {
      let end: usize = prefix.length;
      while (recursive && startsWith(key, prefix.bytes())) {
        const length = immutableIndexOfChar(key.subarray(end), ch("/"));
        if (length === null) break;
        end += length;
        push(key.subarray(0, end), true);
        end++;
      }
      push(key, false);
    };
    forEachWrittenFile(name, pushWithFolders);
    const program = this.compiledProgram;
    if (program !== null) {
      const sourcePath = pinned(new Buf());
      const start = partitionPoint(program.sourcePathOrder, 0, program.sourcePathOrder.length, given =>
        sortsBeforeDirectoryContents(program.entryPoints[given].sourcePath, name),
      );
      const sourcePathOrder = program.sourcePathOrder;
      for (let i = start; i < sourcePathOrder.length; i++) {
        const entryPoint = program.entryPoints[sourcePathOrder[i]];
        if (!isInDirectory(entryPoint.sourcePath, name)) break;
        sourcePath.length = 0;
        sourcePath.add(entryPoint.sourcePath);
        toPortableInPlace(sourcePath.bytes());
        push(sourcePath.bytes(), false);
      }
      program.forEachModuleBelow(name, path => {
        let end: usize = prefix.length;
        while (recursive) {
          const length = immutableIndexOfChar(path.subarray(end), ch("/"));
          if (length === null) break;
          end += length;
          push(path.subarray(0, end), true);
          end++;
        }
        push(path, false);
        return true;
      });
    }
    const out = pinned(roomy<[Bytes, boolean]>(seen.inner.count()));
    const bytess = seen.inner.keys.all();
    const seenAll = seen.inner.values.all();
    const count = Math.min(bytess.length, seenAll.length);
    for (let i = 0; i < count; i++) {
      const k = bytess[i];
      const v = seenAll[i];
      out.push([kept(k), v]);
    }
    return out.moved();
  }

  findFileAssumeStandalonePath(this: Pinned<StandaloneModuleGraph>, name: Bytes): Pinned<File> | null {
    if (this.compiledProgram === null || this.files.containsKey(name)) return this.files.get(name);
    const key = this.rootAssetKey(name) ?? this.keyOfFileAboveRoot(name);
    if (key === null) return null;
    return this.files.get(key.bytes());
  }

  findAssumeStandalonePath(this: Pinned<StandaloneModuleGraph>, name: Bytes): Bytes | null {
    "use inline";
    const file = this.lookupFile(name);
    return file !== null ? file.name : null;
  }

  basePublicPathWithDefaultSuffix(this: Pinned<StandaloneModuleGraph>): Bytes {
    return bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX);
  }

  standaloneModuleGraphCompiledProgram(this: Pinned<StandaloneModuleGraph>): Pinned<CompiledProgram> | null {
    "use inline";
    return this.compiledProgram;
  }

  compiledEntryPoint(this: Pinned<StandaloneModuleGraph>, name: Bytes): CompiledEntryPoint | null {
    return this.entryPointByName(name);
  }

  fileAtSourcePath(this: Pinned<StandaloneModuleGraph>, path: Bytes): Bytes | null {
    "use inline";
    const atSourcePath = this.findAtSourcePath(path);
    return atSourcePath !== null ? atSourcePath.name : null;
  }

  static fromBytes(rawPtr: Bytes | null, rawLen: usize, offsets: Offsets, payloadFile: ImageFile | null): Pinned<StandaloneModuleGraph> {
    if (rawLen === 0)
      return new StandaloneModuleGraph(
        StringArrayHashMap.default2<Pinned<File>>(),
        /* dirs */ StringArrayHashMap.default2<true>(),
        /* entryPointId */ 0,
        /* compileExecArgv */ NOTHING,
        /* flags */ 0,
        runtimeOptionsDefault(),
        /* compiledProgram */ null,
        /* sourcesOnDisk */ GuardedBy.default<Pinned<StringArrayHashMap<Bytes | null>>, StringArrayHashMap<Bytes | null>>(
          stringArrayHashMapOptionBoxU8sStringContextDefault_Default,
        ).moved(),
      );
    // This function hands out read-only subslices
    // (name/contents/sourcemap/module_info) AND writable subslices (bytecode, which JSC
    // mutates in place) into the same allocation. We must not derive the writable
    // ones from a `&[u8]` reborrow (writing through const-derived provenance is UB), and we
    // must not hold a long-lived `&[u8]` that *spans* a writable subrange (a foreign write
    // would invalidate it under Stacked/Tree Borrows). Keep `(rawPtr, rawLen)` raw and
    // derive every read-only `&'static [u8]` per-call over its own disjoint subrange only;
    // the bytecode regions never have a shared reference formed over them.
    const modulesListBytes = sliceTo(rawPtr, rawLen, offsets.modulesPtr);
    // Note: the modules blob sits at an arbitrary byte offset in the section, and
    // `&[CompiledModuleGraphFile]` would require natural alignment (StringPointer's u32 fields
    // → 4-byte). We instead iterate by index and `read_unaligned` each fixed-size record into a
    // local (`CompiledModuleGraphFile` is `Copy`/POD), so no `&T` ever points at unaligned memory.
    const modulesListCount = Math.trunc(modulesListBytes.length / 52);
    const readU322 = (at: usize): u32 => ((from: Bytes, at: usize): u32 => load32(from, at))(rawPtr!.subarray(at), 0);
    // The optional records `toBytes` chains directly after the module table, in `Flags` bit order.
    let recordAt: usize = offsets.modulesPtr.offset + offsets.modulesPtr.length;
    let sourceHashes: Bytes | null;
    if ((offsets.flags & FLAGS_HAS_SOURCE_HASHES) !== 0) {
      const length = modulesListCount * 4;
      const hashes = sliceTo(rawPtr, rawLen, new StringPointer(recordAt >>> 0, length >>> 0));
      recordAt += length;
      sourceHashes = hashes;
    } else {
      sourceHashes = null;
    }
    const builtinBytecode = pinned(new Vec<[u32, Bytes | null, u32]>());
    if ((offsets.flags & FLAGS_HAS_BUILTIN_BYTECODE) !== 0) {
      const count = readU322(recordAt);
      recordAt += 4;
      builtinBytecode.reserve(count);
      for (let i = 0; i < count; i++) {
        const id = readU322(recordAt);
        const pointer: StringPointer = new StringPointer(readU322(recordAt + 4), readU322(recordAt + 8));
        recordAt += 12;
        const bytes = sliceToMut(rawPtr, rawLen, pointer);
        builtinBytecode.push([id, bytes, 0]);
      }
    }
    let bytecodeStringTable: Bytes;
    if ((offsets.flags & FLAGS_HAS_BYTECODE_STRING_TABLE) !== 0) {
      const ptr = new StringPointer(readU322(recordAt), readU322(recordAt + 4));
      recordAt += 8;
      bytecodeStringTable = sliceTo(rawPtr, rawLen, ptr);
    } else {
      bytecodeStringTable = OF_TEXT_TABLE;
    }
    let startupModuleCount: u32;
    if ((offsets.flags & FLAGS_HAS_STARTUP_MODULE_COUNT) !== 0 && recordAt + 4 <= rawLen) {
      const count = readU322(recordAt);
      recordAt += 4;
      startupModuleCount = count;
    } else {
      startupModuleCount = 0;
    }
    let moduleInfoStringTable: Bytes;
    if ((offsets.flags & FLAGS_HAS_MODULE_INFO_STRING_TABLE) !== 0 && recordAt + 8 <= rawLen) {
      const ptr = new StringPointer(readU322(recordAt), readU322(recordAt + 4));
      recordAt += 8;
      if (saturatingAddUsize(ptr.offset, ptr.length) > rawLen) moduleInfoStringTable = OF_TEXT_TABLE;
      else moduleInfoStringTable = sliceTo(rawPtr, rawLen, ptr);
    } else {
      moduleInfoStringTable = OF_TEXT_TABLE;
    }
    let prelinkedModuleGraph = OF_TEXT_TABLE;
    let prelinkedModuleFiles: Pinned<Vec<u32>> = new Vec<u32>();
    if ((offsets.flags & FLAGS_HAS_PRELINKED_MODULE_GRAPH) !== 0 && recordAt + 12 <= rawLen) {
      const ptr = new StringPointer(readU322(recordAt), readU322(recordAt + 4));
      const count = readU322(recordAt + 8);
      recordAt += 12;
      if (saturatingAddUsize(ptr.offset, ptr.length) <= rawLen && count <= modulesListCount && recordAt + count * 4 <= rawLen) {
        prelinkedModuleGraph = sliceTo(rawPtr, rawLen, ptr);
        const all = pinned(new Vec<u32>());
        all.reserve(count);
        for (let i = 0; i < count; i++) all.push(readU322(recordAt + i * 4));
        prelinkedModuleFiles = all;
        recordAt += count * 4;
        if (prelinkedModuleFiles.all().some(x => x >= modulesListCount)) {
          prelinkedModuleGraph = OF_TEXT_TABLE;
          prelinkedModuleFiles = new Vec<u32>();
        }
      } else {
        recordAt = rawLen;
      }
    }
    let runtimeOptions = runtimeOptionsDefault();
    if ((offsets.flags & FLAGS_HAS_RUNTIME_OPTIONS) !== 0 && recordAt + 8 <= rawLen) {
      const flags = readU322(recordAt);
      const value = readU322(recordAt + 4);
      recordAt += 8;
      if ((flags & RUNTIME_OPTIONS_HAS_JIT_POLICY) !== 0) {
        const scale = floatOf32(value);
        if (numberIsFinite(+scale) && scale >= Math.fround(1)) runtimeOptions = scale;
      }
    }
    let linkedBytecodePayload = StringPointer.default();
    const linkedBytecodeRegionEnds = filled6U32(0);
    if ((offsets.flags & FLAGS_HAS_LINKED_BYTECODE_PAYLOAD) !== 0 && recordAt + LINKED_PAYLOAD_RECORD <= rawLen) {
      const ptr = new StringPointer(readU322(recordAt), readU322(recordAt + 4));
      for (let i = 0; i < 6; i++) {
        const next = readU322(recordAt + 8 + i * 4);
        linkedBytecodeRegionEnds[i] = next;
      }
      recordAt += LINKED_PAYLOAD_RECORD;
      if (
        saturatingAddUsize(ptr.offset, ptr.length) <= rawLen &&
        allFrom(1, 6, i => linkedBytecodeRegionEnds[i - 1] <= linkedBytecodeRegionEnds[i]) &&
        linkedBytecodeRegionEnds[LINKED_BYTECODE_REGION_COUNT - 1] === ptr.length
      )
        linkedBytecodePayload = ptr;
    }
    let compiledProgram: Pinned<CompiledProgram> | null;
    if ((offsets.flags & FLAGS_HAS_COMPILED_PROGRAM) !== 0) {
      const payload = new Payload(rawPtr, rawLen, payloadFile);
      const ref = new Ref<usize>(recordAt);
      try {
        compiledProgram = read(payload, ref, modulesListCount);
      } finally {
        recordAt = ref.value;
      }
    } else {
      compiledProgram = null;
    }
    if (linkedBytecodePayload.length !== 0) {
      // Like a module's `bytecode`, an internal module's runs from its cache entry to the end of the payload.
      let kept = 0;
      for (let i = 0; i < builtinBytecode.length; i++) {
        const f = (given: Ref<[u32, Bytes | null, u32]>): boolean => {
          const start = wrappingSub(addressOfBytes(given.value[1]), addressOfBytes(rawPtr));
          let x: usize | null;
          if (start >= linkedBytecodePayload.offset) {
            const offset = start - linkedBytecodePayload.offset;
            x = offset < linkedBytecodePayload.length ? start - linkedBytecodePayload.offset : null;
          } else {
            x = null;
          }
          if (x === null) return false;
          given.value = [given.value[0], given.value[1], x >>> 0];
          const next = sliceToMut(rawPtr, rawLen, linkedBytecodePayload);
          given.value = [given.value[0], next, given.value[2]];
          return true;
        };
        const ref = new Ref<[u32, Bytes | null, u32]>(builtinBytecode.room[i]);
        const result = f(ref);
        builtinBytecode.room[i] = ref.value;
        if (result) swap(builtinBytecode.room, kept++, i);
      }
      builtinBytecode.length = kept;
    } else if ((offsets.flags & FLAGS_HAS_LINKED_BYTECODE_PAYLOAD) !== 0) {
      // The flag without a payload that checks out (an executable someone edited): an internal module's entry
      // refers to what lies before it, like a module's, so it cannot be decoded as a payload of its own either.
      builtinBytecode.length = 0;
    }
    const hasLinkedBytecodePayload = (offsets.flags & FLAGS_HAS_LINKED_BYTECODE_PAYLOAD) !== 0;
    const filePrelinkedIndex = pinned(vecOf(filled<u32>(modulesListCount, 0xffffffff)));
    const all = prelinkedModuleFiles.all();
    for (let moduleIndex = 0; moduleIndex < all.length; moduleIndex++) {
      const file = all[moduleIndex];
      filePrelinkedIndex.room[file] = moduleIndex >>> 0;
    }
    const modules = pinned(StringArrayHashMap.default2<Pinned<File>>());
    modules.inner.reserve(modulesListCount);
    for (let i = 0; i < modulesListCount; i++) {
      const by = i * 52;
      const module = ((from: Bytes, at: usize): Pinned<CompiledModuleGraphFile> => loadCompiledModuleGraphFile(from, at))(
        modulesListBytes.subarray(by),
        0,
      );
      // A cache entry inside the linked payload; anything else (an executable someone edited) has no bytecode:
      // what the entry refers to lies before it, so it cannot be decoded as a payload of its own.
      let linkedEntryOffset: u32 | null;
      if (linkedBytecodePayload.length !== 0 && module.bytecode.length > 0) {
        const entryOffset = (module.bytecode.offset - linkedBytecodePayload.offset) >>> 0;
        linkedEntryOffset =
          entryOffset < linkedBytecodePayload.length ? (module.bytecode.offset - linkedBytecodePayload.offset) >>> 0 : null;
      } else {
        linkedEntryOffset = null;
      }
      const name = sliceToZ(rawPtr, rawLen, module.name);
      const contents = sliceToZ(rawPtr, rawLen, module.contents);
      const sourcemapBytes = sliceTo(rawPtr, rawLen, module.sourcemap);
      sliceTo(rawPtr, rawLen, module.moduleInfo);
      sliceToZ(rawPtr, rawLen, module.bytecodeOriginPath);
      const loader = module.loader;
      const x2 = GuardedBy2.new<LazySourceMap>(
        module.sourcemap.length > 0
          ? { kind: LazySourceMapKind.Serialized, value: sourcemapBytes }
          : { kind: LazySourceMapKind.Parsed, value: null },
      );
      const bytecode =
        module.bytecode.length > 0 && (linkedEntryOffset !== null || !hasLinkedBytecodePayload)
          ? sliceToMut(rawPtr, rawLen, linkedEntryOffset !== null ? linkedBytecodePayload : module.bytecode)
          : OF_TEXT_TABLE;
      let x3: u32;
      if (sourceHashes !== null) {
        const from = i * 4;
        x3 = load32(sourceHashes, from);
      } else {
        x3 = 0;
      }
      modules.put(
        name,
        new File(name, loader, contents, /* sourcemap */ x2.moved(), module.encoding, /* utf8 */ null, bytecode, module.side),
      );
    }
    const moduleCount = modules.inner.count();
    const entryPointId = offsets.entryPointId;
    // `entryPoint()` indexes `files`, which has one entry per name, not one per record.
    if (entryPointId >= moduleCount) {
      throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.CorruptedModuleGraphEntryPointIDIsGreaterThanModuleListCount });
    }
    // make the pointers stable forever
    // Keys are posix-separated already (see `toBytes`), so byte-scan for `/`.
    const dirs = pinned(StringArrayHashMap.default2<true>());
    for (const key of modules.inner.getKeys()) {
      // `addSourceDirectories` adds these: it stops at the first ancestor already in `dirs`, this loop at 8 bytes.
      if (!isBunStandaloneFilePath(key)) continue;
      let rest = key;
      for (;;) {
        const sep = immutableLastIndexOfChar(rest, ch("/"));
        if (sep === null) break;
        rest = rest.subarray(0, sep);
        if (rest.length < BASE_PUBLIC_PATH.length || dirs.containsKey(rest)) break;
        dirs.putTrue(rest, true);
      }
    }
    if (compiledProgram !== null) addSourceDirectories(dirs, modules, compiledProgram);
    // Stored as a raw fat pointer — `byteCount` covers the writable
    // bytecode regions, so a `&'static [u8]` here would alias them.
    const compileExecArgv = sliceToZ(rawPtr, rawLen, offsets.compileExecArgvPtr);
    const flags = offsets.flags;
    linkedBytecodePayload.length !== 0 ? [sliceToMut(rawPtr, rawLen, linkedBytecodePayload), linkedBytecodeRegionEnds.slice()] : null;
    return new StandaloneModuleGraph(
      /* files */ modules.moved(),
      dirs.moved(),
      entryPointId,
      compileExecArgv,
      flags,
      runtimeOptions,
      compiledProgram,
      /* sourcesOnDisk */ GuardedBy.default<Pinned<StringArrayHashMap<Bytes | null>>, StringArrayHashMap<Bytes | null>>(
        stringArrayHashMapOptionBoxU8sStringContextDefault_Default,
      ).moved(),
    );
  }

  /** `descriptor` holds the result of `toGraphBytes` and stays open: the engine maps the code from it. */
  static fromDescriptor(descriptor: Fd): Pinned<StandaloneModuleGraph> | null {
    return fromDescriptorAt(descriptor, 0);
  }

  /** What the file of `fromDescriptor` holds after the graph. */
  static readAfterGraph(descriptor: Fd): Pinned<Buf> | null {
    const header = zeros(8);
    const result: usize | null = orNull(() => pread(descriptor, header, 0n), ThrownSysErrorError);
    if (result === null) return null;
    if (result !== 8) return null;
    const load642 = load64(header, 0);
    if (!(load642 <= 0x7fffffffffffffffn)) return null;
    const start = wrapI64(wrapI64(load642) + i64(PAYLOAD_HEADER_SIZE));
    const bytes = pinned(new Buf());
    const chunk = zeros(4096);
    for (;;) {
      const count: usize | null = orNull(() => pread(descriptor, chunk, wrapI64(start + i64(bytes.length))), ThrownSysErrorError);
      if (count === null) return null;
      if (count === 0) return bytes;
      bytes.add(chunk.subarray(0, count));
    }
  }

  findCommonStartOfSourcePaths(this: Pinned<StandaloneModuleGraph>, program: Pinned<CompiledProgram>): Bytes | null {
    const all = program.entryPoints;
    const keys = this.files.inner.getKeys();
    let sum: Bytes | null = null;
    for (const item of all) {
      let bytes: Bytes;
      if (sum === null) {
        bytes = item.sourcePath;
      } else {
        const path = item.sourcePath;
        const count = Math.min(sum.length, path.length);
        let count2 = 0;
        for (let i = 0; i < count; i++) {
          const a = sum[i];
          const b = path[i];
          if (a !== b) break;
          count2++;
        }
        bytes = sum.subarray(0, count2);
      }
      sum = bytes;
    }
    for (const path of keys) {
      if (isBunStandaloneFilePath(path)) continue;
      let bytes: Bytes;
      if (sum === null) {
        bytes = path;
      } else {
        const count = Math.min(sum.length, path.length);
        let count2 = 0;
        for (let i = 0; i < count; i++) {
          const a = sum[i];
          const b = path[i];
          if (a !== b) break;
          count2++;
        }
        bytes = sum.subarray(0, count2);
      }
      sum = bytes;
    }
    return sum !== null ? kept(sum) : null;
  }

  /** How long the folders above the folder in which the program was built are, the nearest first, as far up as code lay. */
  static findFoldersAboveRootWithCode(program: Pinned<CompiledProgram>): Lasting<usize[]> {
    const root = program.rootOnBuildMachine;
    if (root === null) return [];
    let folder: Bytes = stripSuffix(root, "/") ?? root;
    const lengths = pinned(new Vec<usize>());
    const end = program.levelsAboveRoot;
    for (let i = 1; i < end; i++) {
      const end2 = immutableLastIndexOfChar(folder, ch("/"));
      if (end2 === null) break;
      folder = folder.subarray(0, end2);
      lengths.push(end2);
    }
    return lengths.all();
  }

  /** How many folders above the folder in which the program was built the nearest one lies that `key` is or lies below, and what of `key` stands behind it. */
  static splitAtKnownFolder(root: Bytes, lengths: Lasting<usize[]>, key: Bytes): [usize, Bytes] | null {
    const all: Lasting<Bytes[]> = [stripSuffix(root, "/") ?? root];
    let found: [usize, Bytes] | null = null;
    let count = 0;
    outer: {
      for (const item of all) {
        const i = count++;
        const f = ([level, folder]: [usize, Bytes]): [usize, Bytes] | null => {
          const below = stripPrefixBytes(key, folder);
          if (below === null) return null;
          if (below.length === 0) return [level, below];
          const rest = stripPrefix(below, "/");
          if (rest === null) return null;
          return [level, rest];
        };
        const f2 = f([i, item]);
        if (f2 !== null) {
          found = f2;
          break outer;
        }
      }
      for (const length of lengths) {
        const i = count++;
        const f = ([level, folder]: [usize, Bytes]): [usize, Bytes] | null => {
          const below = stripPrefixBytes(key, folder);
          if (below === null) return null;
          if (below.length === 0) return [level, below];
          const rest = stripPrefix(below, "/");
          if (rest === null) return null;
          return [level, rest];
        };
        const f2 = f([i, root.subarray(0, length)]);
        if (f2 !== null) {
          found = f2;
          break outer;
        }
      }
    }
    return found;
  }

  /** The path in the executable of what lay at `below`, `level` folders above the folder of the build, and a `/` behind it. `null` where it does not fit. */
  static spellUnderOwnRoot(program: Pinned<CompiledProgram>, level: usize, below: Bytes, buffer: Bytes): Bytes | null {
    let start: Bytes;
    let folders: usize;
    if (level === 0) {
      start = bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX);
      folders = 0;
    } else {
      const x = program.levelsAboveRoot + 1;
      if (x < level) return null;
      start = bytesOf(BASE_PUBLIC_PATH);
      folders = x - level;
    }
    const up = start.length + 5 * folders;
    const end = up + below.length;
    if (start.length > buffer.length) return null;
    buffer.set(start);
    if (!(start.length <= up && up <= buffer.length)) return null;
    const from = start.length;
    const length = up - from;
    const units = buffer.subarray(from, up);
    const count = Math.trunc(length / 5);
    for (let i = 0; i < count; i++) {
      const step = units.subarray(i * 5, (i + 1) * 5);
      put5(step, 0, letters("_.._/"));
    }
    if (!(up <= end && end <= buffer.length)) return null;
    buffer.set(below, up);
    if (end >= buffer.length) return null;
    buffer[end] = ch("/");
    return buffer.subarray(0, end + 1);
  }

  /**
   * `key`, as `absoluteKey` makes it, under the root of the executable, as the loader reads it.
   * `__dirname` and `__filename` hold paths of the machine that built the program, as with `bun build --compile`: in, below or above the folder in which it was built. Where the disk has them no longer, what the executable holds answers.
   * `/$bunfs/commands` is what `path.join(import.meta.dir, "../commands")` makes.
   */
  static keyUnderOwnRoot(program: Pinned<CompiledProgram>, key: Bytes): Pinned<Buf> | null {
    if (program.preservesSourcePaths) return null;
    if (isBunStandaloneFilePath(key)) return program.joinPublicFilePath(bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX), key);
    // `absoluteKey` has left nothing in it to resolve, and above the highest folder with code the executable holds nothing.
    makeOnce(program.foldersAboveRootWithCodeAt, 0, () => StandaloneModuleGraph.findFoldersAboveRootWithCode(program));
    catchUp();
    const lengths = program.foldersAboveRootWithCodeAt[0]!;
    const root = program.rootOnBuildMachine;
    if (root === null) return null;
    const splitAtKnownFolder = StandaloneModuleGraph.splitAtKnownFolder(root, lengths, key);
    if (splitAtKnownFolder === null) return null;
    const [level, below] = splitAtKnownFolder;
    const most = BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX.length + 5 * program.levelsAboveRoot + below.length + 1;
    const buffer = pinned(Buf.filled(most, 0));
    const spellUnderOwnRoot = StandaloneModuleGraph.spellUnderOwnRoot(program, level, below, buffer.bytes());
    if (spellUnderOwnRoot === null) return null;
    buffer.truncate(spellUnderOwnRoot.length - 1 - bitOf(below.length === 0));
    return buffer;
  }

  /** Whether `key`, as `absoluteKey` makes it, can be a file or a directory that the graph answers for outside of its own root: each of those begins as all of them do, or is a directory above them all. */
  isNearSourcePaths(this: Pinned<StandaloneModuleGraph>, program: Pinned<CompiledProgram>, key: Bytes): boolean {
    const root = program.rootOnBuildMachine;
    if (root !== null && !program.preservesSourcePaths) {
      makeOnce(program.foldersAboveRootWithCodeAt, 0, () => StandaloneModuleGraph.findFoldersAboveRootWithCode(program));
      catchUp();
      const lengths = program.foldersAboveRootWithCodeAt[0]!;
      const nearest = stripSuffix(root, "/") ?? root;
      const highest = lengths.length > 0 ? root.subarray(0, lengths[lengths.length - 1]) : nearest;
      if (!startsWith(key, highest)) {
        // A folder above them all is listed as one.
        const below = stripPrefixBytes(highest, key);
        return below !== null && startsWithText(below, "/");
      }
      const splitAtKnownFolder = StandaloneModuleGraph.splitAtKnownFolder(root, lengths, key);
      if (splitAtKnownFolder === null) return false;
      const [level, below] = splitAtKnownFolder;
      const buffer = zeros(512);
      const spelled = StandaloneModuleGraph.spellUnderOwnRoot(program, level, below, buffer);
      if (!(spelled !== null && below.length !== 0)) return true;
      if (mayHoldModuleAtOrBelow(program, spelled) ?? true) return true;
      // The folders above each file that the graph carries are among `dirs`.
      const path = spelled.subarray(0, spelled.length - 1);
      const folder = immutableLastIndexOfChar(path, ch("/")) ?? 0;
      const isHeld = this.dirs.contains(path.subarray(0, folder)) && (this.files.contains(path) || this.dirs.contains(path));
      return isHeld || this.keyOfMountedAsset(path) !== null || this.containsWrittenFile(path);
    }
    if (root !== null && startsWith(key, root)) return true;
    if (program.commonStartOfSourcePathsAt[0] === undefined) {
      const turn = beginOnce(addressOfElement(program.commonStartOfSourcePathsAt, 0));
      try {
        if (program.commonStartOfSourcePathsAt[0] === undefined) {
          program.commonStartOfSourcePathsAt[0] = undefined as Bytes | null | undefined;
          program.commonStartOfSourcePathsAt[0] = this.findCommonStartOfSourcePaths(program);
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    const common = defined(program.commonStartOfSourcePathsAt[0]);
    if (common === null) return false;
    const length = Math.min(common.length, key.length);
    return isSame(common.subarray(0, length), key.subarray(0, length));
  }

  /** For a path the disk does not have: whether any of `stat`, `findRef`, `findDir` and `sourcePathKind` can find something there. */
  mayAnswerFor(this: Pinned<StandaloneModuleGraph>, path: Bytes): boolean {
    if (isBunStandaloneFilePath(path)) return true;
    const program = this.compiledProgram;
    if (program === null) return false;
    // Most of them are keys as they stand.
    if (isNormalizedPosixPath(path)) return this.isNearSourcePaths(program, stripSuffix(path, "/") ?? path);
    // A relative path may lead into the executable.
    const key = absoluteKey(path);
    return key !== null && (isBunStandaloneFilePath(key.asSlice()) || this.isNearSourcePaths(program, key.asSlice()));
  }

  /** For a path the disk does not have. */
  sourcePathKind(this: Pinned<StandaloneModuleGraph>, path: Bytes): SourcePathKind | null {
    const program = this.compiledProgram;
    if (program === null) return null;
    const genericPath = absoluteKey(path);
    if (genericPath === null) return null;
    const key = genericPath.asSlice();
    if (isRemovedByProgram(key) || hasVanished(key)) return null;
    const underOwnRoot = StandaloneModuleGraph.keyUnderOwnRoot(program, key);
    const key2 = underOwnRoot !== null ? underOwnRoot.bytes() : key;
    if (program.entryPointBySourcePath(key2) !== null || program.holdsModuleAt(key2)) {
      const isGone = this.hasOtherSourceOnDisk(program, key2, key);
      return !isGone ? SourcePathKind.File : null;
    }
    const start = partitionPoint(program.sourcePathOrder, 0, program.sourcePathOrder.length, given =>
      sortsBeforeDirectoryContents(program.entryPoints[given].sourcePath, key2),
    );
    const all = program.sourcePathOrder;
    let found: CompiledEntryPoint | null = null;
    for (let i = start; i < all.length; i++) {
      const item = program.entryPoints[all[i]];
      if (!isInDirectory(item.sourcePath, key2)) break;
      found = item;
      break;
    }
    const isDirectory = found !== null || program.holdsModuleBelow(key2);
    return isDirectory ? SourcePathKind.Directory : null;
  }

  isSourceFile(this: Pinned<StandaloneModuleGraph>, path: Bytes): boolean {
    "use inline";
    const sourcePathKind = this.sourcePathKind(path);
    if (sourcePathKind !== null && sourcePathKind === SourcePathKind.File) return true;
    return false;
  }

  sourcePathStat(this: Pinned<StandaloneModuleGraph>, path: Bytes): Pinned<Stat> | null {
    const sourcePathKind = this.sourcePathKind(path);
    if (sourcePathKind === null) return null;
    if (sourcePathKind === SourcePathKind.File) {
      const stat = pinned(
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
      stat.stMode = 0x8000 | 420;
      return stat.copy();
    }
    return dirStat();
  }

  /** A file that `--asset` or an import put into the executable of a compiled program as it is. */
  isAssetOfCompiledProgram(this: Pinned<StandaloneModuleGraph>, name: Bytes, file: Pinned<File>): boolean {
    "use inline";
    const program = this.compiledProgram;
    if (program === null) return false;
    return file.loader === Loader.File && program.preservesSourcePaths !== isBunStandaloneFilePath(name);
  }

  /** The file of an entry point is empty: its text is on the disk or nowhere. */
  isFileOfCompiledEntryPoint(this: Pinned<StandaloneModuleGraph>, file: Pinned<File>): boolean {
    const program = this.compiledProgram;
    if (program === null) return false;
    if (!loaderIsJavascriptLike(file.loader) || file.contents.length !== 0) return false;
    const all = this.files.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>();
    const index = positionFrom(0, all.length, i => all[i] === file);
    const index2: u32 | null = index !== null ? (index <= 0xffffffff ? index : null) : null;
    return index2 !== null && program.entryPointByFileIndex(index2) !== null;
  }

  findForFileSystemAlone(this: Pinned<StandaloneModuleGraph>, key: Bytes): FoundForFileSystemAlone | null {
    const program = this.compiledProgram;
    if (program === null) return null;
    const rest = stripPrefix(key, BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX);
    if (rest === null) return null;
    return program.findForFileSystemAlone(rest);
  }

  /** `Bun.embeddedFiles` passes over it. */
  isFileForFileSystemAlone(this: Pinned<StandaloneModuleGraph>, file: Pinned<File>): boolean {
    "use inline";
    const found = this.findFileRecord(file.name);
    return found !== null && !found.isAsset;
  }

  findFileRecord(this: Pinned<StandaloneModuleGraph>, key: Bytes): FoundForFileSystemAlone | null {
    "use inline";
    return this.findForFileSystemAlone(key) ?? this.findRecordAboveRoot(key);
  }

  /** The records name a file above the root by its path from the root, `../a.json`. */
  findRecordAboveRoot(this: Pinned<StandaloneModuleGraph>, key: Bytes): FoundForFileSystemAlone | null {
    const program = this.compiledProgram;
    if (program === null) return null;
    const name = nameInPlainExecutable(bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX), program.levelsAboveRoot, key);
    if (name === null) return null;
    const length = name.length;
    const units = name.bytes();
    const count = Math.trunc(length / 5);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      if (!isText(units.subarray(i * 5, (i + 1) * 5), "_.._/")) break;
      count2++;
    }
    const buffer = pinned(repeat(letters("../"), count2));
    const path = pinned(concat(buffer.bytes(), name.room.subarray(5 * count2, name.length)));
    return program.findForFileSystemAlone(path.bytes());
  }

  /** Fills in what only files on disk have: device, inode, link count, owner, blocks, and the times as of the build. */
  fillStatForFileSystemAlone(this: Pinned<StandaloneModuleGraph>, key: Bytes, stat: Pinned<Stat>): void {
    const found: FoundForFileSystemAlone | null = this.findForFileSystemAlone(key);
    if (found === null) return;
    const seconds = divEuclidI64(found.modifiedAt, 1000n);
    const nanoseconds = wrapI64(remEuclidI64(found.modifiedAt, 1000n) * 0xf4240n);
    if (found.isFolder) stat.stSize = 0x1000n;
    stat.stDev = u64(EMBEDDED_FILES_DEVICE);
    stat.stIno = u64(found.number);
    stat.stNlink = found.isFolder ? 2n : 1n;
    stat.stBlksize = 0x1000n;
    stat.stBlocks = wrapI64(divCeilU64(wrapU64(stat.stSize), 0x200n));
    const next = getuid();
    const nextGetgid = getgid();
    stat.stUid = next;
    stat.stGid = nextGetgid;
    stat.stAtime = seconds;
    stat.stAtimeNsec = nanoseconds;
    stat.stMtime = seconds;
    stat.stMtimeNsec = nanoseconds;
    stat.stCtime = seconds;
    stat.stCtimeNsec = nanoseconds;
  }

  findAssetUnderRoot(this: Pinned<StandaloneModuleGraph>, name: Bytes): Pinned<File> | null {
    if (!isBunStandaloneFilePath(name)) return null;
    const file = this.lookupFile(name);
    return file !== null && this.isAssetOfCompiledProgram(name, file) ? file : null;
  }

  rootAssetKey(this: Pinned<StandaloneModuleGraph>, name: Bytes): Pinned<Buf> | null {
    const rootAssetKeys = this.rootAssetKeys(name);
    if (rootAssetKeys === null) return null;
    let rest = rootAssetKeys;
    const left = rest;
    if (left.length > 0) rest = subarray(left, 1);
    return left.length > 0 ? left[0] : null;
  }

  rootAssetKeys(this: Pinned<StandaloneModuleGraph>, name: Bytes): Lasting<Pinned<Buf>[]> | null {
    const program = this.compiledProgram;
    if (program === null) return null;
    const belowRoot = stripPrefix(name, BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX);
    if (belowRoot === null) return null;
    const end = indexOfCharUsize(belowRoot, ch("/")) ?? belowRoot.length;
    const baseName = belowRoot.subarray(0, end);
    const belowAsset = belowRoot.subarray(end);
    const iterator = split(program.assetsNamedAtRoot, letters("\u0000"));
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next.length === 0) continue;
      if (!isSame(basename(next), baseName)) continue;
      all.push(next);
    }
    const paths = all.all();
    if (paths.length === 0) return null;
    if (this.traversesNonDirectory(name)) return null;
    const mayBeFile = !requestsDirectory(name);
    const earlierFolders = pinned(new Vec<Pinned<Buf>>());
    const vec = pinned(new Vec<Pinned<Buf>>());
    for (const item of paths) {
      const f = (path: Bytes): [Pinned<Buf>, usize] | null => {
        if (!startsWithText(path, "../")) {
          const atRoot = (): [Pinned<Buf>, usize] => [concat(bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX), path), 0];
          return belowAsset.length === 0 ? atRoot() : null;
        }
        const asset = program.joinPublicAssetPath(bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX), path);
        if (asset === null) return null;
        const key = program.joinPublicAssetPath(bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX), concat(path, belowAsset).bytes());
        if (key === null) return null;
        return startsWith(key.bytes(), asset.bytes()) ? [key, asset.length] : null;
      };
      const buf = f(item);
      if (buf === null) continue;
      const [key, folderLength] = buf;
      const folder = key.room.subarray(0, folderLength);
      const below = key.room.subarray(folderLength, key.length);
      const isFile = mayBeFile && this.files.contains(key.bytes());
      const normalizedName = pinned(concat(bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX), baseName, below));
      const bufs = earlierFolders.all();
      const isFound =
        (isFile || this.dirs.contains(key.bytes())) &&
        this.isUnshadowedByRoot(program, normalizedName.bytes(), isFile) &&
        bufs.every(x => this.isUnshadowedByFolder(x.bytes(), below, isFile));
      earlierFolders.push(Buf.of(folder));
      if (!isFound) continue;
      vec.push(key);
    }
    return vec.all();
  }

  /** Outside folders with the same base name are tried in order, so an earlier one shadows a later one as the root shadows both. */
  isUnshadowedByFolder(this: Pinned<StandaloneModuleGraph>, earlierFolder: Bytes, below: Bytes, isFile: boolean): boolean {
    const namePrefix = (end: usize): Pinned<Buf> => concat(earlierFolder, below.subarray(0, end));
    const end = below.length;
    const all: Lasting<usize[]> = [below.length];
    let found: boolean = false;
    outer: {
      for (let item = 1; item < end; item++) {
        if (below[item] !== ch("/")) continue;
        const name = namePrefix(item);
        if (this.files.contains(name.bytes())) {
          found = true;
          break outer;
        }
      }
      for (const item of all) {
        const name = namePrefix(item);
        if (this.files.contains(name.bytes())) {
          found = true;
          break outer;
        }
      }
    }
    return !found && !(isFile && this.dirs.contains(namePrefix(below.length).bytes()));
  }

  /** Entries of the root come first, as in `bun run`: a file shadows its name and everything below it, and a folder shadows a file. Folders merge. */
  isUnshadowedByRoot(
    this: Pinned<StandaloneModuleGraph>,
    program: Pinned<CompiledProgram>,
    normalizedName: Bytes,
    isFile: boolean,
  ): boolean {
    // The graph has no file for a compiled module that is no entry point.
    const isOwnFile = (path: Bytes): boolean => this.files.contains(path) || program.holdsModuleAt(path);
    const isOwnFolder = (): boolean => this.dirs.contains(normalizedName) || program.holdsModuleBelow(normalizedName);
    const from = BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX.length;
    const end = normalizedName.length;
    const all: Lasting<usize[]> = [normalizedName.length];
    const vec = pinned(new Vec<usize>());
    for (let item = from; item < end; item++) {
      if (normalizedName[item] !== ch("/")) continue;
      vec.push(item);
    }
    vec.add(all);
    let left = vec.all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      if (isOwnFile(normalizedName.subarray(0, left2[0]))) {
        found = true;
        break;
      }
    }
    return !found && !(isFile && isOwnFolder());
  }

  /** Whether `name`, below the root, resolves to the file or folder at `key`. Listings only show what can be read. */
  isNamedAtRoot(this: Pinned<StandaloneModuleGraph>, name: Bytes, key: Bytes): boolean {
    const rootAssetKeys = this.rootAssetKeys(name);
    if (rootAssetKeys === null) return false;
    let keys = rootAssetKeys;
    let found: boolean = false;
    for (;;) {
      const left = keys;
      if (left.length === 0) break;
      keys = subarray(left, 1);
      if (isSame(left[0].bytes(), key)) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** `pub/a.txt` for the key of `../lib/pub/a.txt`, where `--asset ../lib/pub` is also found by its base name and that name leads to this file. */
  findNameAtRoot(this: Pinned<StandaloneModuleGraph>, program: Pinned<CompiledProgram>, key: Bytes): Pinned<Buf> | null {
    const iterator = split(program.assetsNamedAtRoot, letters("\u0000"));
    let found: Pinned<Buf> | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next.length === 0) continue;
      if (!startsWithText(next, "../")) continue;
      const f = (path: Bytes): Pinned<Buf> | null => {
        const asset = program.joinPublicAssetPath(bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX), path);
        if (asset === null) return null;
        const below = stripPrefixBytes(key, asset.bytes());
        if (below === null) return null;
        if (!(below.length === 0 || (below.length >= 1 && below[0] === ch("/")))) return null;
        const name = pinned(concat(basename(path), below));
        const found = this.rootAssetKey(concat(bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX), name.bytes()).bytes());
        if (found === null) return null;
        return isSame(found.bytes(), key) ? name : null;
      };
      const buf = f(next);
      if (buf !== null) {
        found = buf;
        break;
      }
    }
    return found;
  }

  /** What a listing of the root directory holds besides its own files: the assets from outside it that are also found by their base names. */
  listAssetsNamedAtRoot(this: Pinned<StandaloneModuleGraph>, folder: Bytes, recursive: boolean): Vec<[Bytes, boolean]> {
    const rest = stripSuffix(bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX), "/");
    const isRoot = rest !== null && isSame(rest, folder);
    const program = this.compiledProgram;
    if (!(program !== null && isRoot)) return new Vec<[Bytes, boolean]>();
    const listed = pinned(new Vec<[Bytes, boolean]>());
    const iterator = split(program.assetsNamedAtRoot, letters("\u0000"));
    for (let path = iterator.iteratorNext(); path !== null; path = iterator.iteratorNext()) {
      if (path.length === 0) continue;
      if (!startsWithText(path, "../")) continue;
      const key = program.joinPublicAssetPath(bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX), path);
      if (key === null) continue;
      const baseName = basename(path);
      const isFolder = this.dirs.contains(key.bytes());
      listed.push([kept(baseName), isFolder]);
      if (!recursive || !isFolder) continue;
      const all = this.listFolder(key.bytes(), true).all();
      for (const [below, isDir] of all) {
        const name = pinned(concat(baseName, letters("/"), below));
        const place = pinned(concat(key.bytes(), letters("/"), below));
        if (this.isNamedAtRoot(concat(bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX), name.bytes()).bytes(), place.bytes()))
          listed.push([name.bytes(), isDir]);
      }
    }
    return listed.moved();
  }

  /** The key that `name` shares with other folders, and those folders. `found` is its `directoryKey`. A folder outside the root that is named by its own path shares no key. */
  findFoldersNamedAlike(this: Pinned<StandaloneModuleGraph>, name: Bytes, found: Bytes): [Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>] | null {
    const program = this.compiledProgram;
    if (program === null) return null;
    const bunStandaloneFilePath = isBunStandaloneFilePath(name);
    let asRead: Pinned<Buf>;
    if (bunStandaloneFilePath) {
      const buffer = pinned(GenericPath.new());
      const keyUnderOwnRoot = StandaloneModuleGraph.keyUnderOwnRoot(program, StandaloneModuleGraph.normalizeDirPath(name, buffer));
      if (keyUnderOwnRoot === null) return null;
      asRead = keyUnderOwnRoot;
    } else {
      const key = absoluteKey(name);
      if (key === null) return null;
      const keyUnderOwnRoot = StandaloneModuleGraph.keyUnderOwnRoot(program, key.asSlice());
      if (keyUnderOwnRoot === null) return null;
      asRead = keyUnderOwnRoot;
    }
    const isOtherFolder = (key: Pinned<Buf>): boolean => !isSame(key.bytes(), found) && this.dirs.contains(key.bytes());
    const keys = this.rootAssetKeys(asRead.bytes());
    if (keys === null) return null;
    const others = pinned(new Vec<Pinned<Buf>>());
    for (const key of keys) {
      if (!isOtherFolder(key)) continue;
      others.push(key);
    }
    return others.length !== 0 ? [asRead, others] : null;
  }

  /** Before it was mounted, the base name of such an asset was its key, so `__dirname` led to it. */
  keyOfMountedAsset(this: Pinned<StandaloneModuleGraph>, name: Bytes): Pinned<Buf> | null {
    const key = this.rootAssetKey(name);
    if (key === null) return null;
    const rest = stripPrefix(key.bytes(), BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX);
    const isMounted = rest === null || startsWithText(rest, "_.._/");
    return isMounted ? key : null;
  }

  /** `path.join(import.meta.dir, "../a")` is `/$bunfs/a`; `import.meta.dir + "/../a"` is `/$bunfs/root/../a`. */
  keyOfFileAboveRoot(this: Pinned<StandaloneModuleGraph>, name: Bytes): Pinned<Buf> | null {
    const program = this.compiledProgram;
    if (program === null) return null;
    const isBelowRoot = startsWithText(name, BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX);
    if (isBelowRoot && isNormalizedPosixPath(name)) return null;
    if (requestsDirectory(name) || this.traversesNonDirectory(name)) return null;
    const key = StandaloneModuleGraph.keyUnderOwnRoot(program, name);
    if (key === null) return null;
    const namedAtRoot = (): Pinned<Buf> | null => this.rootAssetKey(key.bytes());
    const isFile = this.files.contains(key.bytes());
    const buf = !isFile ? namedAtRoot() : undefined;
    const buf2 = buf !== undefined ? buf : null;
    return buf2 ?? key;
  }

  /** `File.displayName`, with `_.._` for each folder above the root directory. */
  displayNameOf(this: Pinned<StandaloneModuleGraph>, file: Pinned<File>): Cow<Bytes, Pinned<Buf>> {
    const program = this.compiledProgram;
    const name = program !== null ? this.findNameAtRoot(program, file.name) : null;
    if (name !== null) return { kind: CowKind.Owned, value: name };
    const isMounted = !startsWithText(file.name, BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX) && isBunStandaloneFilePath(file.name);
    const compiledProgram = this.compiledProgram;
    const program2 = compiledProgram !== null && isMounted ? compiledProgram : null;
    const name2 =
      program2 !== null ? nameInPlainExecutable(bytesOf(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX), program2.levelsAboveRoot, file.name) : null;
    return name2 !== null ? { kind: CowKind.Owned, value: name2 } : { kind: CowKind.Borrowed, value: file.displayName() };
  }

  /** Keys are normalized lexically, but `sub/../a.json` is `a.json` only if `sub` is a folder. Windows normalizes lexically too. */
  traversesNonDirectory(this: Pinned<StandaloneModuleGraph>, name: Bytes): boolean {
    const isFolder = (path: Bytes): boolean => {
      let dir = this.findDir(path);
      if (!dir) {
        const caught2 = caught(() => directoryExistsAt(fdCwd(), zBoxAsZstr(zBoxFromBytes(path))), ThrownSysErrorError);
        dir = !(caught2 instanceof ThrownSysErrorError) && caught2;
      }
      return dir || isFolderOnceNormalized(path);
    };
    let searched: usize = 0;
    const next = (): Bytes | null => {
      for (;;) {
        const x = searched;
        const index = indexOf(name.subarray(searched), letters(".."));
        if (index === null) return null;
        const start = x + index;
        searched = start + 2;
        const isWholeName =
          start > 0 && name[start - 1] === ch("/") && holdsFor(searched, at => !(at < name.length) || name[at] === ch("/"));
        if (isWholeName) return name.subarray(0, start);
      }
    };
    let found: boolean = true;
    for (let item = next(); item !== null; item = next()) {
      if (!isFolder(item)) {
        found = false;
        break;
      }
    }
    return !found;
  }

  /** The program has removed the file or folder `name` from the disk, or renamed it. The executable no longer answers for that source path or below it. */
  forgetSourcePath(this: Pinned<StandaloneModuleGraph>, name: Bytes): void {
    const key = absoluteKey(name);
    if (key === null) return;
    const program = this.compiledProgram;
    const it = program !== null ? StandaloneModuleGraph.keyUnderOwnRoot(program, key.asSlice()) : null;
    if (it !== null) this.forgetImplicitFiles(it.bytes());
    // A program that makes and removes files of its own changes nothing in the executable.
    if (this.holdsAtOrBelow(key.asSlice())) recordRemovedPath(key.asSlice());
  }

  /** Whether the executable holds something for the path `key` of the disk, or below it. */
  holdsAtOrBelow(this: Pinned<StandaloneModuleGraph>, key: Bytes): boolean {
    const program = this.compiledProgram;
    if (program === null) return false;
    const holds = (key: Bytes): boolean => {
      let holds2: boolean =
        this.files.contains(key) ||
        this.dirs.contains(key) ||
        program.holdsModuleAt(key) ||
        program.holdsModuleBelow(key) ||
        program.entryPointBySourcePath(key) !== null;
      if (!holds2) {
        const start = partitionPoint(program.sourcePathOrder, 0, program.sourcePathOrder.length, given =>
          sortsBeforeDirectoryContents(program.entryPoints[given].sourcePath, key),
        );
        const start2 = partitionPoint(program.sourcePathOrder, 0, program.sourcePathOrder.length, given =>
          sortsBeforeDirectoryContents(program.entryPoints[given].sourcePath, key),
        );
        const sourcePathOrder = program.sourcePathOrder;
        let found: CompiledEntryPoint | null = null;
        for (let i = start2; i < sourcePathOrder.length; i++) {
          const item = program.entryPoints[sourcePathOrder[i]];
          if (!isInDirectory(item.sourcePath, key)) break;
          found = item;
          break;
        }
        holds2 = found !== null;
      }
      return holds2 || this.keyOfMountedAsset(key) !== null || this.containsWrittenFile(key);
    };
    if (holds(key)) return true;
    const keyUnderOwnRoot = StandaloneModuleGraph.keyUnderOwnRoot(program, key);
    return keyUnderOwnRoot !== null && holds(keyUnderOwnRoot.bytes());
  }

  /** The program has written the file at the source path `name` on the disk, or has moved a folder there. The copy in the executable of a file that nobody asked the build to embed is outdated. */
  noteWrittenFile(this: Pinned<StandaloneModuleGraph>, name: Bytes): void {
    const pathOnDisk = absoluteKey(name);
    const program = this.compiledProgram;
    if (!(program !== null && pathOnDisk !== null)) return;
    const pathOnDisk2 = pathOnDisk.asSlice();
    const folder = StandaloneModuleGraph.keyUnderOwnRoot(program, pathOnDisk2);
    if (!(folder !== null && !isSame(folder.bytes(), pathOnDisk2))) return;
    const file = this.lookupFile(folder.bytes());
    if (file !== null) {
      if (this.isFileForFileSystemAlone(file)) recordWrittenFile(folder.bytes(), file.name, pathOnDisk2);
      return;
    }
    if (!this.dirs.contains(folder.bytes())) return;
    const all = this.files.inner.getKeys();
    const values = this.files.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const key = all[i];
      const file = values[i];
      if (!isAtOrBelow(key, folder.bytes()) || !this.isFileForFileSystemAlone(file)) continue;
      const pathOnDisk = pinned(concat(pathOnDisk2, key.subarray(folder.length)));
      if (exists(pathOnDisk.bytes())) recordWrittenFile(key, key, pathOnDisk.bytes());
    }
  }

  /** Where the file or folder `key` of the graph was when the program was built. */
  static pathOnBuildMachine(program: Pinned<CompiledProgram>, key: Bytes): Pinned<Buf> | null {
    if (program.preservesSourcePaths) return !isBunStandaloneFilePath(key) ? Buf.of(key) : null;
    const programRoot = program.rootOnBuildMachine;
    if (programRoot === null) return null;
    let root: Bytes = stripSuffix(programRoot, "/") ?? programRoot;
    const below2 = stripPrefix(key, BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX);
    let below: Bytes;
    if (below2 !== null) {
      below = below2;
    } else {
      const steps = stripPrefix(key, BASE_PUBLIC_PATH);
      if (steps === null) return null;
      const count = Math.trunc(steps.length / 5);
      let count2 = 0;
      for (let i = 0; i < count; i++) {
        if (!isText(steps.subarray(i * 5, (i + 1) * 5), "_.._/")) break;
        count2++;
      }
      const x = program.levelsAboveRoot + 1;
      if (x < count2) return null;
      const end = x - count2;
      for (let i = 0; i < end; i++) {
        const rootDirname = dirname(root);
        if (rootDirname === null) return null;
        root = rootDirname;
      }
      below = steps.subarray(5 * count2);
    }
    const path = pinned(concat(stripSuffix(root, "/") ?? root, letters("/"), below));
    // A name that leads elsewhere is none of it.
    const keyUnderOwnRoot = StandaloneModuleGraph.keyUnderOwnRoot(program, path.bytes());
    if (keyUnderOwnRoot === null) return null;
    return isSame(keyUnderOwnRoot.bytes(), key) ? path : null;
  }

  /** For what may remove files of the program: `FoundOnDisk`. */
  noteFoundOnDisk(this: Pinned<StandaloneModuleGraph>): void {
    "use inline";
    makeOnce(FOUND_ON_DISK, 0, () => this.findOnDisk());
  }

  noteProcessStart(this: Pinned<StandaloneModuleGraph>): void {
    if (FOUND_BEFORE_PROCESSES[0] === undefined) {
      const turn = beginOnce(addressOfElement(FOUND_BEFORE_PROCESSES, 0));
      try {
        if (FOUND_BEFORE_PROCESSES[0] === undefined) {
          FOUND_BEFORE_PROCESSES[0] = undefined as Pinned<FoundOnDisk> | null | undefined;
          const wasLookedAt = FOUND_ON_DISK[0] !== null;
          this.noteFoundOnDisk();
          FOUND_BEFORE_PROCESSES[0] = wasLookedAt ? this.findOnDisk() : null;
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    if (foundOnDisk() !== null) Relaxed.store(HAS_WRITTEN_FILES, 0, true);
  }

  /** Where the disk has `file`, if that was written since the program has started its first process. A file that the disk did not have counts only in a folder that it had. */
  findChangedFile(this: Pinned<StandaloneModuleGraph>, file: Pinned<File>): Bytes | null {
    const program = this.compiledProgram;
    if (program === null) return null;
    const found = foundBeforeProcesses();
    if (found === null) return null;
    if (!this.isFileForFileSystemAlone(file)) return null;
    const before = found.files.get(file.name);
    if (before !== null) {
      const read = FileVersion.read(before.path);
      if (read === null) return null;
      const isChanged = !read.equals(before.version);
      return isChanged ? kept(before.path) : null;
    }
    const path = StandaloneModuleGraph.pathOnBuildMachine(program, file.name);
    if (path === null) return null;
    const dirname2 = dirname(path.bytes());
    if (dirname2 === null) return null;
    const isThere = found.paths.contains(dirname2) && exists(path.bytes());
    return isThere ? path.bytes() : null;
  }

  findOnDisk(this: Pinned<StandaloneModuleGraph>): Pinned<FoundOnDisk> {
    const found = pinned(new FoundOnDisk(StringArrayHashMap.default2<FileFoundOnDisk>(), StringArrayHashMap.default2<true>()));
    const program = this.compiledProgram;
    if (program === null) return found;
    // An executable that was moved finds nothing.
    const root = program.rootOnBuildMachine;
    if (root !== null && !exists(withoutTrailingSep(root))) return found;
    const missing = pinned(StringArrayHashMap.default2<true>());
    const all = this.files.inner.getKeys();
    const values = this.files.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const key = all[i];
      const file = values[i];
      if (!this.isFileForFileSystemAlone(file)) continue;
      const path = StandaloneModuleGraph.pathOnBuildMachine(program, key);
      if (path === null) continue;
      const folder = dirname(path.bytes());
      if (folder !== null && found.findFolder(folder, missing)) {
        const version = FileVersion.read(path.bytes());
        if (version !== null) {
          found.paths.putTrue(path.bytes(), true);
          const path2 = path.bytes();
          found.files.put(key, new FileFoundOnDisk(path2, version));
        }
      }
    }
    for (const entryPoint of program.entryPoints) {
      const path = StandaloneModuleGraph.pathOnBuildMachine(program, entryPoint.sourcePath);
      const folder = path !== null ? dirname(path.bytes()) : null;
      if (folder !== null) found.findFolder(folder, missing);
    }
    return found;
  }

  /** Whether the disk had the file `key`, which nobody asked the build to embed, and has it no longer. */
  hasFileVanished(this: Pinned<StandaloneModuleGraph>, key: Bytes): boolean {
    const foundOnDisk2 = foundOnDisk();
    const found = foundOnDisk2 !== null ? foundOnDisk2.files.get(key) : null;
    return found !== null && !exists(found.path);
  }

  /** Whether the disk had the folder `key` and has it no longer. What somebody asked the build to embed keeps its folder. */
  hasFolderVanished(this: Pinned<StandaloneModuleGraph>, key: Bytes): boolean {
    if (foundOnDisk() === null) return false;
    const program = this.compiledProgram;
    const path = program !== null ? StandaloneModuleGraph.pathOnBuildMachine(program, key) : null;
    if (!(path !== null && hasVanished(path.bytes()))) return false;
    const all = this.files.inner.getKeys();
    const values = this.files.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>();
    const count = Math.min(all.length, values.length);
    return !anyFrom(0, count, i => {
      const file = values[i];
      return isAtOrBelow(all[i], key) && !this.isFileForFileSystemAlone(file) && !this.isFileOfCompiledEntryPoint(file);
    });
  }

  /** `import.meta.dirname` leads to `key`, at or below which the program has removed what `__dirname` leads to. Only a file that nobody asked the build to embed is gone. */
  forgetImplicitFiles(this: Pinned<StandaloneModuleGraph>, key: Bytes): void {
    const file = this.files.get(key);
    if (file !== null) {
      if (this.isFileForFileSystemAlone(file)) {
        recordRemovedPath(file.name);
        return;
      }
      return;
    }
    if (this.dirs.contains(key) && !this.forgetFolder(key)) {
      const all = this.files.inner.getKeys();
      const values = this.files.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>();
      const count = Math.min(all.length, values.length);
      for (let i = 0; i < count; i++) {
        const path = all[i];
        const value = values[i];
        if (!(isAtOrBelow(path, key) && !isRemovedByProgram(path))) continue;
        if (!this.isFileForFileSystemAlone(value)) continue;
        recordRemovedPath(path);
      }
    }
  }

  /** The disk has the source folder `name`. What the executable still answers for in it, where the sources are not there: that can't be moved or removed with the folder. Where they are, the disk has all the names there are. */
  listBesideDisk(this: Pinned<StandaloneModuleGraph>, name: Bytes, recursive: boolean): Vec<[Bytes, boolean]> {
    const name2 = withoutTrailingSep(name);
    const found = absoluteKey(name2);
    const program = this.compiledProgram;
    if (!(program !== null && found !== null)) return new Vec<[Bytes, boolean]>();
    const found2 = found.asSlice();
    const key = StandaloneModuleGraph.keyUnderOwnRoot(program, found2);
    if (!(key !== null && this.dirs.contains(key.bytes()))) return new Vec<[Bytes, boolean]>();
    const inFolder = (folder: Bytes): Pinned<Buf> => concat(folder, letters("/x"));
    if (this.hasSourceOnDisk(inFolder(key.bytes()).bytes(), inFolder(found2).bytes())) return new Vec<[Bytes, boolean]>();
    // The build has named what is imported as a file. No folder of the sources holds such a name.
    const hasNameOfSource = (file: Pinned<File>): boolean => this.findFileRecord(file.name) !== null;
    const entries = pinned(this.listFolder(key.bytes(), recursive));
    entries.retain(([below, isFolder]) => {
      const path = pinned(concat(name2, letters("/"), below));
      if (isFolder) return this.findDir(path.bytes());
      const atSourcePath = this.findAtSourcePath(path.bytes());
      return atSourcePath !== null && hasNameOfSource(atSourcePath);
    });
    return entries.moved();
  }

  /** Whether the program finds at `path`, a source path, what the executable holds there. */
  holdsAtSourcePath(this: Pinned<StandaloneModuleGraph>, path: Bytes, isFolder: boolean): boolean {
    "use inline";
    if (isFolder) return this.findDir(path);
    return this.findAtSourcePath(path) !== null || this.isSourceFile(path);
  }

  /** The program asks that nothing is at the source path `name`, and the disk had nothing there. That holds for what nobody asked the build to embed. */
  forgetUnaskedFiles(this: Pinned<StandaloneModuleGraph>, name: Bytes): void {
    const key = absoluteKey(name);
    const compiledProgram = this.compiledProgram;
    const program: [Pinned<CompiledProgram>, Pinned<GenericPath<Pinned<HeapBackend>>>] | null =
      compiledProgram !== null && key !== null ? [compiledProgram, key] : null;
    const key2: Pinned<Buf> | null = program !== null ? StandaloneModuleGraph.keyUnderOwnRoot(program[0], program[1].asSlice()) : null;
    if (key2 === null) return;
    const all = this.files.inner.getKeys();
    const values = this.files.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>();
    const count = Math.min(all.length, values.length);
    const holdsAsset = anyFrom(0, count, i => {
      const file = values[i];
      return isAtOrBelow(all[i], key2.bytes()) && !this.isFileForFileSystemAlone(file) && !this.isFileOfCompiledEntryPoint(file);
    });
    if (holdsAsset || this.keyOfMountedAsset(key2.bytes()) !== null) {
      this.forgetImplicitFiles(key2.bytes());
      return;
    }
    this.forgetSourcePath(name);
  }

  holdsCodeBelow(this: Pinned<StandaloneModuleGraph>, folder: Bytes): boolean {
    const program = this.compiledProgram;
    if (program === null) return false;
    if (program.holdsModuleBelow(folder)) return true;
    const start = partitionPoint(program.sourcePathOrder, 0, program.sourcePathOrder.length, given =>
      sortsBeforeDirectoryContents(program.entryPoints[given].sourcePath, folder),
    );
    const start2 = partitionPoint(program.sourcePathOrder, 0, program.sourcePathOrder.length, given =>
      sortsBeforeDirectoryContents(program.entryPoints[given].sourcePath, folder),
    );
    const sourcePathOrder = program.sourcePathOrder;
    let found: CompiledEntryPoint | null = null;
    for (let i = start2; i < sourcePathOrder.length; i++) {
      const item = program.entryPoints[sourcePathOrder[i]];
      if (!isInDirectory(item.sourcePath, folder)) break;
      found = item;
      break;
    }
    return found !== null;
  }

  /** The folder `key` is gone with what is in it, unless an asset or code is. */
  forgetFolder(this: Pinned<StandaloneModuleGraph>, key: Bytes): boolean {
    const isBelow = (it: Bytes): boolean => it.length > key.length && isAtOrBelow(it, key);
    const all = this.files.inner.getKeys();
    const values = this.files.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>();
    const count = Math.min(all.length, values.length);
    const isKept = anyFrom(0, count, i => {
      const key = all[i];
      return isBelow(key) && !isRemovedByProgram(key) && !this.isFileForFileSystemAlone(values[i]);
    });
    if (isKept || this.holdsCodeBelow(key)) return false;
    recordRemovedPath(key);
    return true;
  }

  /** The program has removed the source path `key` or renamed it, and has written nothing below it since. */
  isGone(this: Pinned<StandaloneModuleGraph>, program: Pinned<CompiledProgram>, key: Bytes): boolean {
    const isWrittenTo = (it: Pinned<Buf>): boolean => this.containsWrittenFile(it.bytes());
    if (!isRemovedByProgram(key)) return false;
    const keyUnderOwnRoot = StandaloneModuleGraph.keyUnderOwnRoot(program, key);
    return !(keyUnderOwnRoot !== null && isWrittenTo(keyUnderOwnRoot));
  }

  /** Whether the program has written a file of `folder`. */
  containsWrittenFile(this: Pinned<StandaloneModuleGraph>, folder: Bytes): boolean {
    const isBelow = (path: Bytes): boolean => path.length > folder.length && isAtOrBelow(path, folder);
    const isWritten = (it: WrittenFile): boolean => isBelow(it.path) && exists(it.pathOnDisk);
    if (!hasWrittenFiles()) return false;
    using made = WRITTEN_FILES.lock();
    return made.unsynchronizedValue.all().some(x => isWritten(x));
  }

  findAtSourcePath(this: Pinned<StandaloneModuleGraph>, name: Bytes): Pinned<File> | null {
    const program = this.compiledProgram;
    if (program === null) return null;
    if (!isAbsolute(name)) {
      // It may lead into the executable.
      const genericPath = absoluteKey(name);
      if (genericPath === null) return null;
      const key = genericPath.asSlice();
      if (isBunStandaloneFilePath(key)) return this.findRef(key);
    }
    if (!program.preservesSourcePaths && program.rootOnBuildMachine === null) return null;
    if (requestsDirectory(name) || this.traversesNonDirectory(name)) return null;
    const key = absoluteKey(name);
    if (!(key !== null && !this.isGone(program, key.asSlice()))) return null;
    const underOwnRoot = StandaloneModuleGraph.keyUnderOwnRoot(program, key.asSlice());
    if (!program.preservesSourcePaths && underOwnRoot === null) return null;
    const bytes = underOwnRoot !== null ? underOwnRoot.bytes() : null;
    const keyBytes = key.asSlice();
    const keyInGraph = bytes ?? keyBytes;
    const index = this.files.getIndex(keyInGraph);
    let fileIndex: usize | null;
    if (index !== null) {
      fileIndex = index;
    } else {
      const f = (): usize | null => {
        const keyOfMountedAsset = this.keyOfMountedAsset(keyInGraph);
        if (keyOfMountedAsset === null) return null;
        return this.files.getIndex(keyOfMountedAsset.bytes());
      };
      fileIndex = f();
    }
    if (fileIndex === null) return null;
    // The file of an entry point is empty: its text is on the disk or nowhere.
    if (fileIndex > 0xffffffff) return null;
    const isEntryPoint = program.entryPointByFileIndex(fileIndex) !== null;
    if (
      isEntryPoint &&
      loaderIsJavascriptLike(this.files.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[fileIndex].loader)
    )
      return null;
    // As for a directory, the disk wins: the file may have been written since the build, and the program may write it.
    if (exists(key.asSlice())) return null;
    const file = this.files.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[fileIndex];
    const hasSource = (it: Bytes): boolean => this.hasSourceOnDisk(it, key.asSlice());
    const isGone =
      this.hasFileVanished(file.name) || (this.isFileForFileSystemAlone(file) && underOwnRoot !== null && hasSource(underOwnRoot.bytes()));
    return !isGone && !isRemovedByProgram(file.name) ? file : null;
  }

  /** Whether the program runs beside its sources, as far as `key` tells: the disk has the source of a compiled file from the nearest folder around `key` that holds one. Then a file that nobody named is gone if the disk says so. `keyInGraph` is `key` in the executable. Neither the folder nor a data file tells: a container often has the folder of the build with only the executable in it, and one file may be laid at its old place to stand for the embedded one. */
  hasSourceOnDisk(this: Pinned<StandaloneModuleGraph>, keyInGraph: Bytes, key: Bytes): boolean {
    const program = this.compiledProgram;
    if (program === null) return false;
    let cut: usize = basename(key).length + 1;
    const isOnDisk = cut < key.length && exists(key.subarray(0, key.length - cut));
    const next = (): [Bytes, Bytes] | null => {
      if (!isOnDisk || cut >= key.length || cut >= keyInGraph.length) return null;
      const folderInGraph = keyInGraph.subarray(0, keyInGraph.length - cut);
      const folder = key.subarray(0, key.length - cut);
      const name = basename(folder);
      cut = isSame(name, basename(folderInGraph)) ? cut + name.length + 1 : key.length;
      return [folderInGraph, folder];
    };
    let found: boolean | null = null;
    for (let item = next(); item !== null; item = next()) {
      const f = ([folderInGraph, folder]: [Bytes, Bytes]): boolean | null => {
        const isKnown = this.knowsSourceOnDisk(program, folderInGraph, folder, keyInGraph);
        if (isKnown === null) return null;
        return isKnown || this.listsSource(program, folderInGraph, folder, keyInGraph);
      };
      const f2 = f(item);
      if (f2 !== null) {
        found = f2;
        break;
      }
    }
    return found ?? false;
  }

  hasOtherSourceOnDisk(this: Pinned<StandaloneModuleGraph>, program: Pinned<CompiledProgram>, keyInGraph: Bytes, key: Bytes): boolean {
    let outermost: [Bytes, Bytes] | null = null;
    let cut: usize = basename(key).length + 1;
    const isOnDisk = cut < key.length && exists(key.subarray(0, key.length - cut));
    const next = (): [Bytes, Bytes] | null => {
      if (!isOnDisk || cut >= key.length || cut >= keyInGraph.length) return null;
      const folderInGraph = keyInGraph.subarray(0, keyInGraph.length - cut);
      const folder = key.subarray(0, key.length - cut);
      const name = basename(folder);
      cut = isSame(name, basename(folderInGraph)) ? cut + name.length + 1 : key.length;
      return [folderInGraph, folder];
    };
    for (let i = next(); i !== null; i = next()) {
      const [folderInGraph, folder] = i;
      const knowsSourceOnDisk = this.knowsSourceOnDisk(program, folderInGraph, folder, keyInGraph);
      if (knowsSourceOnDisk !== null && knowsSourceOnDisk) return true;
      if (knowsSourceOnDisk !== null && !knowsSourceOnDisk) outermost = [folderInGraph, folder];
    }
    return outermost !== null && this.listsSource(program, outermost[0], outermost[1], keyInGraph);
  }

  knowsSourceOnDisk(
    this: Pinned<StandaloneModuleGraph>,
    program: Pinned<CompiledProgram>,
    folderInGraph: Bytes,
    folder: Bytes,
    keyInGraph: Bytes,
  ): boolean | null {
    const isOnDisk = (source: Bytes): boolean => isFileOnDisk(concat(folder, source.subarray(folderInGraph.length)).bytes());
    const start = partitionPoint(program.sourcePathOrder, 0, program.sourcePathOrder.length, given =>
      sortsBeforeDirectoryContents(program.entryPoints[given].sourcePath, folderInGraph),
    );
    const all = program.sourcePathOrder;
    let entryPoint: CompiledEntryPoint | null = null;
    for (let i = start; i < all.length; i++) {
      const item = program.entryPoints[all[i]];
      if (!isInDirectory(item.sourcePath, folderInGraph)) break;
      if (!isSame(item.sourcePath, keyInGraph)) {
        entryPoint = item;
        break;
      }
    }
    let module: Pinned<Buf> | null = null as Pinned<Buf> | null;
    program.forEachModuleBelow(folderInGraph, path => {
      module = !isSame(path, keyInGraph) ? Buf.of(path) : null;
      return module === null;
    });
    if (entryPoint === null && module === null) return null;
    const made = this.sourcesOnDisk.lock();
    let found2: Bytes | null | undefined;
    try {
      const maybeBytes = made.unsynchronizedValue.getMaybeBytes(folder);
      found2 = maybeBytes !== undefined ? (maybeBytes !== null ? kept(maybeBytes) : null) : undefined;
    } finally {
      made.drop();
    }
    const bytes: Bytes | null = found2 !== undefined ? found2 : null;
    const buf: Pinned<Buf> | null =
      bytes !== null && !isAtOrBelow(keyInGraph, concat(folderInGraph, bytes).bytes()) ? concat(folderInGraph, bytes) : null;
    return (
      (entryPoint !== null && isOnDisk(entryPoint.sourcePath)) ||
      isSomeAnd(module, buf => isOnDisk(buf.bytes())) ||
      (buf !== null && isOnDisk(buf.bytes()))
    );
  }

  listsSource(
    this: Pinned<StandaloneModuleGraph>,
    program: Pinned<CompiledProgram>,
    folderInGraph: Bytes,
    folder: Bytes,
    keyInGraph: Bytes,
  ): boolean {
    const made = this.sourcesOnDisk.lock();
    let holds: boolean;
    try {
      const maybeBytes = made.unsynchronizedValue.getMaybeBytes(folder);
      if (maybeBytes !== undefined && maybeBytes === null) holds = true;
      else holds = false;
    } finally {
      made.drop();
    }
    if (holds) return false;
    let isComplete: boolean = true;
    const ref = new Ref<boolean>(isComplete);
    const found = StandaloneModuleGraph.findListedSource(program, folderInGraph, folder, keyInGraph, ref);
    isComplete = ref.value;
    const below = found !== null ? kept(found.room.subarray(folder.length, found.length)) : null;
    const isFound = below !== null;
    using sources = this.sourcesOnDisk.lock();
    if (isFound || (isComplete && !sources.unsynchronizedValue.contains(folder))) sources.unsynchronizedValue.put(folder, below);
    return isFound;
  }

  static findListedSource(
    program: Pinned<CompiledProgram>,
    folderInGraph: Bytes,
    folder: Bytes,
    keyInGraph: Bytes,
    isComplete: Ref<boolean>,
  ): Pinned<Buf> | null {
    const directory = caught(() => Dir.open(folder), ThrownSysErrorError);
    if (directory instanceof ThrownSysErrorError) {
      const errno = directory.error.getErrno();
      isComplete.value &&= errno === SystemErrno.ENOENT || errno === SystemErrno.ENOTDIR;
      return null;
    }
    using directory3: Pinned<Dir> = directory;
    const entries = pinned(iterateDir(directory.fd));
    for (;;) {
      let iteratorResult: Pinned<IteratorResult> | null;
      try {
        iteratorResult = entries.next();
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        isComplete.value = false;
        iteratorResult = null;
      }
      if (iteratorResult === null) break;
      const name = iteratorResult.name;
      const inGraph = pinned(concat(folderInGraph, letters("/"), name));
      const path = pinned(concat(folder, letters("/"), name));
      if (isSame(inGraph.bytes(), keyInGraph)) {
        isComplete.value = false;
        continue;
      }
      const isSource = program.entryPointBySourcePath(inGraph.bytes()) !== null || program.holdsModuleAt(inGraph.bytes());
      if (isSource && !isAtOrBelow(keyInGraph, inGraph.bytes()) && isFileOnDisk(path.bytes())) return path;
      const start = partitionPoint(program.sourcePathOrder, 0, program.sourcePathOrder.length, given =>
        sortsBeforeDirectoryContents(program.entryPoints[given].sourcePath, inGraph.bytes()),
      );
      const all = program.sourcePathOrder;
      let found: CompiledEntryPoint | null = null;
      for (let i = start; i < all.length; i++) {
        const item = program.entryPoints[all[i]];
        if (!isInDirectory(item.sourcePath, inGraph.bytes())) break;
        found = item;
        break;
      }
      const holdsSources = found !== null || program.holdsModuleBelow(inGraph.bytes());
      if (holdsSources) {
        const found = StandaloneModuleGraph.findListedSource(program, inGraph.bytes(), path.bytes(), keyInGraph, isComplete);
        if (found !== null) return found;
      }
    }
    return null;
  }

  directoryKey(this: Pinned<StandaloneModuleGraph>, name: Bytes, buffer: Pinned<GenericPath<Pinned<HeapBackend>>>): Bytes | null {
    if (isBunStandaloneFilePath(name)) {
      const program = this.compiledProgram;
      const isDirectory = (key: Bytes): boolean =>
        (this.dirs.containsKey(key) && !isRemovedByProgram(key) && !this.hasFolderVanished(key)) ||
        (program !== null && program.holdsModuleBelow(key)) ||
        this.containsWrittenFile(key);
      if (isDirectory(StandaloneModuleGraph.normalizeDirPath(name, buffer))) return StandaloneModuleGraph.normalizeDirPath(name, buffer);
      const written = StandaloneModuleGraph.normalizeDirPath(name, buffer);
      if (program === null) return null;
      const asRead = StandaloneModuleGraph.keyUnderOwnRoot(program, written);
      if (asRead === null) return null;
      const directory = isDirectory(asRead.bytes());
      let asRead2: Pinned<Buf>;
      if (directory) {
        asRead2 = asRead;
      } else {
        const keyOfMountedAsset = this.keyOfMountedAsset(asRead.bytes());
        if (keyOfMountedAsset === null) return null;
        asRead2 = keyOfMountedAsset;
      }
      if (!isDirectory(asRead2.bytes())) return null;
      buffer.setHeapBackend(asRead2.bytes());
      return buffer.asSlice();
    }
    const program = this.compiledProgram;
    if (program === null) return null;
    if (!program.preservesSourcePaths) {
      // Every key of such a graph lies under its own root.
      if (program.rootOnBuildMachine === null) return null;
      // The key of the root is empty. The disk has the root.
      const key = absoluteKey(name);
      const key2 = key !== null && key.asSlice().length !== 0 ? key : null;
      if (!(key2 !== null && !this.isGone(program, key2.asSlice()))) return null;
      const underOwnRoot2 = StandaloneModuleGraph.keyUnderOwnRoot(program, key2.asSlice());
      if (underOwnRoot2 === null) return null;
      const isDirectory = (key: Bytes): boolean =>
        this.dirs.containsKey(key) || program.holdsModuleBelow(key) || this.containsWrittenFile(key);
      const directory = isDirectory(underOwnRoot2.bytes());
      let underOwnRoot: Pinned<Buf>;
      if (directory) {
        underOwnRoot = underOwnRoot2;
      } else {
        const keyOfMountedAsset = this.keyOfMountedAsset(underOwnRoot2.bytes());
        if (keyOfMountedAsset === null) return null;
        underOwnRoot = keyOfMountedAsset;
      }
      const isDirectory2 = isDirectory(underOwnRoot.bytes()) && !this.hasFolderVanished(underOwnRoot.bytes());
      if (!isDirectory2 || existsZ(key2.asSlice())) return null;
      buffer.setHeapBackend(underOwnRoot.bytes());
      return buffer.asSlice();
    }
    const it = absoluteKey(name);
    if (!(it !== null && it.asSlice().length !== 0 && !isRemovedByProgram(it.asSlice()))) return null;
    if (
      !this.isNearSourcePaths(program, it.asSlice()) ||
      !this.dirs.containsKey(it.asSlice()) ||
      this.hasFolderVanished(it.asSlice()) ||
      existsZ(it.asSlice())
    )
      return null;
    buffer.become(it);
    return buffer.asSlice();
  }

  entryPointByName(this: Pinned<StandaloneModuleGraph>, name: Bytes): CompiledEntryPoint | null {
    const program = this.compiledProgram;
    if (program === null) return null;
    const fileIndex = this.files.getIndex(name);
    if (fileIndex !== null) {
      if (fileIndex > 0xffffffff) return null;
      return program.entryPointByFileIndex(fileIndex);
    }
    return program.entryPointByModulePath(name);
  }

  /** The key of the module that the executable starts with. */
  mainModulePath(this: Pinned<StandaloneModuleGraph>): Bytes {
    "use inline";
    const name = this.files.inner.getValues<Pinned<File>, Vec<Pinned<File>>, Pinned<File>>()[this.entryPointId].name;
    const entryPoint = this.entryPointByName(name);
    if (entryPoint !== null) return entryPoint.modulePath;
    return name;
  }

  /** Loads the embedded graph and sets it globally. `Option` is outermost so that plain `bun` tests one tag. */
  static fromExecutable(): Pinned<StandaloneModuleGraph> | ThrownStandaloneGraphErrorError | null {
    const data = getData();
    if (data === null) return null;
    const [base, len] = data;
    return caught(
      (): Pinned<StandaloneModuleGraph> | null => StandaloneModuleGraph.fromPayload(base, len, null),
      ThrownStandaloneGraphErrorError,
    );
  }

  /** For an executable that can run nothing but its embedded program, and found none. */
  static exitWithoutProgram(): never {
    "use cold";
    const exe = caught(() => selfExePath(), ThrownErrorError);
    if (!(exe instanceof ThrownErrorError)) {
      const p = quote(exe);
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${displayed(p)} is damaged. Its embedded program can't be read.\n`,
      );
    } else if (enableColorFor(Destination.Stderr)) {
      printTo(
        Destination.Stderr,
        `\u001b[0m\u001b[31merror\u001b[0m\u001b[2m:\u001b[0m This executable is damaged. Its embedded program can't be read.\n`,
      );
    } else {
      printTo(Destination.Stderr, `error: This executable is damaged. Its embedded program can't be read.\n`);
    }
    printTintedTo(
      Destination.Stderr,
      c => `${c.blue}note${c.r}${c.d}:${c.r} The download or copy was probably interrupted. Download or install it again.\n`,
    );
    exit(1);
  }

  /** `payloadFile`: the file `base` was mapped from; `null` when it is a loaded section of this executable. */
  static fromPayload(base: Bytes | null, len: usize, payloadFile: ImageFile | null): Pinned<StandaloneModuleGraph> | null {
    const offsets = StandaloneModuleGraph.readOffsets(base, len);
    if (offsets === null) return null;
    const graph = StandaloneModuleGraph.fromBytes(base, len, offsets, payloadFile);
    makeOnce(INSTANCE, 0, () => graph);
    const graph2 = INSTANCE[0]!;
    return graph2;
  }

  static readOffsets(base: Bytes | null, len: usize): Offsets | null {
    const footerLen = 32 + TRAILER.length;
    if (len < footerLen) {
      if (IS_MAC) {
        printTintedTo(
          Destination.Stderr,
          c => `${c.yellow}debug warn${c.r}${c.d}:${c.r} bun standalone module graph is too small to be valid\n`,
        );
        flush();
      }
      return null;
    }
    const by = len - footerLen;
    const footer = base!.subarray(by, by + footerLen);
    if (!endsWith(footer, TRAILER)) {
      if (IS_MAC) {
        printTintedTo(
          Destination.Stderr,
          c => `${c.yellow}debug warn${c.r}${c.d}:${c.r} bun standalone module graph has invalid trailer\n`,
        );
        flush();
      }
      return null;
    }
    return footer.length >= 32 ? loadedAll(footer.subarray(0, 32), 32, (from, at) => loadOffsets(from, at))[0] : null;
  }
}

/** Behind the loaders: the length of `CompiledProgramInput.filesForFileSystemAlone`, then the bytes. */
const HAS_FILES_FOR_FILE_SYSTEM_ALONE: u32 = 0x2000;

/** The length of the path, what `require` and what `import` find, and what the name hides. */
const PACKAGE_NAME_SIZE: usize = 16;

/** The number of names and the size of their records and strings. */
const NAMES_HEADER_SIZE: usize = 8;

const HIDES_OTHER_PATHS: u32 = 1;

const IS_HIDDEN_FROM_REQUIRE: u32 = 2;

const IS_HIDDEN_FROM_IMPORT: u32 = 4;

const PATH_ALIAS_SIZE: usize = 16;

const NO_ENTRY_POINT: u32 = 0xffffffff;

class CompiledProgramRecord implements Value {
  constructor(
    readonly image: StringPointer,
    readonly entryPointCount: u32,
    readonly flags: u32,
  ) {}

  store(to: Bytes, at: usize): void {
    this.image.store(to, at);
    store32(to, at + 8, (load32(to, at + 8) | this.entryPointCount) >>> 0);
    store32(to, at + 12, (load32(to, at + 12) | this.flags) >>> 0);
  }
}

class CompiledEntryPointRecord implements Value {
  constructor(
    readonly fileIndex: u32,
    readonly moduleId: u32,
    readonly sourcePath: StringPointer,
  ) {}

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.fileIndex) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.moduleId) >>> 0);
    this.sourcePath.store(to, at + 8);
  }
}

export class CompiledEntryPointInput implements Value {
  constructor(
    readonly moduleId: EngineModuleId,
    readonly sourcePath: Bytes,
    readonly modulePath: Bytes,
  ) {}
}

/** `CompiledPackageName`. The indices are positions in `CompiledProgramInput.entryPoints`. */
export class CompiledPackageNameInput implements Value {
  constructor(
    public path: Bytes,
    readonly required: u32 | null,
    readonly imported: u32 | null,
    readonly hidesOtherPaths: boolean,
    readonly isHiddenFromRequire: boolean,
    readonly isHiddenFromImport: boolean,
  ) {}
}

/** `CompiledPathAlias` */
export class CompiledPathAliasInput implements Value {
  constructor(
    readonly folder: Bytes,
    readonly key: Bytes,
    readonly target: Bytes,
    readonly isBaseUrl: boolean,
  ) {}
}

export class EntryPointPathPointers implements Value {
  constructor(
    readonly sourcePath: StringPointer,
    readonly modulePath: StringPointer,
  ) {}
}

/** Where the bytes of the image are when the graph is written. */
export const enum ImagePlace {
  InGraph,
  /** They stay where they lie. Their room in the graph holds nothing. */
  OutsideGraph,
}

export class CompiledProgramInput implements Value {
  constructor(
    /** Where the engine left it. While an executable is written the addresses in it are those of the executable. */
    public image: Bytes,
    readonly imageAlignment: usize,
    /** Entry point `i` belongs to the output file whose `entryPointIndex` is `Some(i)`. */
    readonly entryPoints: Lasting<CompiledEntryPointInput[]>,
    readonly packageNames: Lasting<Pinned<CompiledPackageNameInput>[]>,
    readonly pathAliases: Lasting<CompiledPathAliasInput[]>,
    /** `CompiledProgram.rootBelowWorkingDirectory` */
    readonly rootBelowWorkingDirectory: Bytes | null,
    /** `--aot-allow-code-from-disk` */
    readonly allowsCodeFromDisk: boolean,
    readonly namesPlugin: boolean,
    /** `CompiledProgram.rootFoldersSpelled`. Empty where the program spells none. */
    readonly rootFoldersSpelled: Bytes,
    /** `CompiledProgram.rootFromExecutable` */
    readonly rootFromExecutable: Bytes | null,
    /** `CompiledProgram.rootOnBuildMachine` */
    readonly rootOnBuildMachine: Bytes | null,
    /** `CompiledProgram.assetsNamedAtRoot`. Empty where there are none. */
    readonly assetsNamedAtRoot: Bytes,
    /** `CompiledProgram.refusedData`. Empty where no parser refused a file. */
    readonly refusedData: Bytes,
    /** `CompiledProgram.loadersGivenToBuild`. Empty where the build was given none. */
    readonly loadersGivenToBuild: Bytes,
    /** `CompiledProgram.filesForFileSystemAlone`. Empty where the build laid none. */
    readonly filesForFileSystemAlone: Bytes,
    /** `CompiledProgram.levelsAboveRoot` */
    readonly levelsAboveRoot: u32,
    /** Ascending by path. */
    readonly furtherPackageNames: Lasting<Pinned<FurtherPackageName>[]>,
    readonly preservesSourcePaths: boolean,
    readonly symbols: Bytes,
  ) {}
}

export function capacity(input: Pinned<CompiledProgramInput>): usize {
  const entryPointOverhead = RECORD_SIZE + 4 + 8 + 2;
  const all = input.entryPoints;
  let sum: usize = 0;
  for (const item of all) sum += entryPointOverhead + item.sourcePath.length + item.modulePath.length;
  const packageNames = input.packageNames;
  let sum2: usize = 0;
  for (const packageName of packageNames) sum2 += PACKAGE_NAME_SIZE + packageName.path.length;
  const pathAliases = input.pathAliases;
  let sum3: usize = 0;
  for (const pathAliase of pathAliases) {
    sum3 += PATH_ALIAS_SIZE + pathAliase.folder.length + pathAliase.key.length + pathAliase.target.length;
  }
  const rootBelowWorkingDirectory = input.rootBelowWorkingDirectory;
  const rootFromExecutable = input.rootFromExecutable;
  const rootOnBuildMachine = input.rootOnBuildMachine;
  return (
    input.image.length +
    input.imageAlignment +
    RECORD_SIZE +
    sum +
    NAMES_HEADER_SIZE +
    sum2 +
    4 +
    sum3 +
    4 +
    (rootBelowWorkingDirectory !== null ? rootBelowWorkingDirectory.length : 0) +
    4 +
    input.rootFoldersSpelled.length +
    4 +
    (rootFromExecutable !== null ? rootFromExecutable.length : 0) +
    4 +
    (rootOnBuildMachine !== null ? rootOnBuildMachine.length : 0) +
    4 +
    input.assetsNamedAtRoot.length +
    4 +
    input.refusedData.length +
    4 +
    input.loadersGivenToBuild.length +
    4 +
    input.filesForFileSystemAlone.length +
    4 +
    pinned(encodeFurtherPackageNames(input.furtherPackageNames)).length
  );
}

export function appendImage(builder: Pinned<StringBuilder>, input: Pinned<CompiledProgramInput>, place: ImagePlace): StringPointer {
  const { imageAlignment: alignment, image } = input;
  if (!isPowerOfTwo(alignment) || alignment < PAYLOAD_HEADER_SIZE || image.length === 0 || !(image.length % alignment === 0)) {
    throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.ImageMisaligned });
  }
  const unalignedStart = PAYLOAD_HEADER_SIZE + builder.len;
  const padding = nextMultipleOf(unalignedStart, alignment) - unalignedStart;
  builder.writable().fill(0, 0, padding);
  const offset = builder.len + padding;
  builder.len = offset;
  const destination = builder.writable().subarray(0, image.length);
  if (place === ImagePlace.InGraph) {
    const destination2 = pinned(new BorrowedBuf<u8, Bytes>(destination, 0));
    appendInParallel(destination2, image);
  }
  builder.len += image.length;
  return new StringPointer(offset >>> 0, image.length >>> 0);
}

export function appendEntryPointPaths(builder: Pinned<StringBuilder>, input: Pinned<CompiledProgramInput>): Vec<EntryPointPathPointers> {
  const all = input.entryPoints;
  const list = mappedList<CompiledEntryPointInput, EntryPointPathPointers>(
    all,
    item => new EntryPointPathPointers(builder.appendCountZ(item.sourcePath), builder.appendCountZ(item.modulePath)),
  );
  return list.moved();
}

export function appendRecord(
  builder: Pinned<StringBuilder>,
  input: Pinned<CompiledProgramInput>,
  image: StringPointer,
  paths: Lasting<EntryPointPathPointers[]>,
  fileIndices: Lasting<(u32 | null)[]>,
): void {
  const entryPoints = input.entryPoints;
  const entryPointCount = entryPoints.length;
  if (paths.length !== entryPoints.length || fileIndices.length !== entryPoints.length)
    throw new ThrownStandaloneGraphErrorError(CORRUPTED);
  const entries = pinned(roomy<[CompiledEntryPointRecord, Bytes, StringPointer, usize]>(entryPoints.length));
  for (let index = 0; index < entryPoints.length; index++) {
    const entryPoint = entryPoints[index];
    const fileIndex = fileIndices[index];
    if (fileIndex === null) throw new ThrownStandaloneGraphErrorError(CORRUPTED);
    const record: CompiledEntryPointRecord = new CompiledEntryPointRecord(fileIndex, entryPoint.moduleId, paths[index].sourcePath);
    entries.push([record, entryPoint.sourcePath, paths[index].modulePath, index]);
  }
  sortSliceUnstableByKey<[CompiledEntryPointRecord, Bytes, StringPointer, usize], u32>(
    entries.all(),
    given => {
      const record = given[0];
      return record.fileIndex;
    },
    u32Cmp,
  );
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, entries.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  if (
    !allFrom(from, end, i => {
      const a = entries.room[i - 1][0];
      const b = entries.room[i][0];
      return a.fileIndex < b.fileIndex;
    })
  ) {
    throw new ThrownStandaloneGraphErrorError(CORRUPTED);
  }
  const sourcePathOrder = pinned(new Vec<u32>());
  sourcePathOrder.reserve(entryPointCount);
  for (let item = 0; item < entryPointCount; item++) sourcePathOrder.push(item);
  sortSliceUnstableBy<u32>(sourcePathOrder.all(), (given, given2) => {
    const order = compareSourcePaths(entries.room[given][1], entries.room[given2][1]);
    return order !== 0 ? order : orderOf(given, given2);
  });
  const compiledEntryPointRecords = entries.all();
  const records2 = pinned(new Vec<CompiledEntryPointRecord>());
  records2.reserve(compiledEntryPointRecords.length);
  for (const compiledEntryPointRecord of compiledEntryPointRecords) records2.push(compiledEntryPointRecord[0]);
  const compiledEntryPointRecords2 = entries.all();
  const modulePaths = pinned(new Vec<u32>());
  for (const part of compiledEntryPointRecords2) {
    const all: Lasting<u32[]> = [part[2].offset, part[2].length];
    for (const item of all) modulePaths.push(item);
  }
  const places = pinned(vecOf(filled<u32>(entries.length, NO_ENTRY_POINT)));
  const compiledEntryPointRecords3 = entries.all();
  const count = compiledEntryPointRecords3.length;
  for (let i = 0; i < count; i++) {
    const entry = compiledEntryPointRecords3[i];
    places.room[entry[3]] = i;
  }
  const packageNames = encodePackageNames(input.packageNames, places.all());
  if (packageNames === null) throw new ThrownStandaloneGraphErrorError(CORRUPTED);
  const pathAliases = encodePathAliases(input.pathAliases);
  if (pathAliases === null) throw new ThrownStandaloneGraphErrorError(CORRUPTED);
  const header = new CompiledProgramRecord(
    image,
    entryPointCount,
    (bitOf(input.preservesSourcePaths) * PRESERVES_SOURCE_PATHS) |
      (bitOf(input.rootBelowWorkingDirectory !== null) * HAS_ROOT_BELOW_WORKING_DIRECTORY) |
      (bitOf(input.allowsCodeFromDisk) * ALLOWS_CODE_FROM_DISK) |
      (bitOf(input.namesPlugin) * NAMES_PLUGIN) |
      (bitOf(input.rootFoldersSpelled.length !== 0) * HAS_ROOT_FOLDERS_SPELLED) |
      (bitOf(input.rootFromExecutable !== null) * HAS_ROOT_FROM_EXECUTABLE) |
      (bitOf(input.rootOnBuildMachine !== null) * HAS_ROOT_ON_BUILD_MACHINE) |
      (bitOf(input.assetsNamedAtRoot.length !== 0) * HAS_ASSETS_NAMED_AT_ROOT) |
      (bitOf(input.levelsAboveRoot !== 0) * HAS_LEVELS_ABOVE_ROOT) |
      (bitOf(input.furtherPackageNames.length !== 0) * HAS_FURTHER_PACKAGE_NAMES) |
      (bitOf(input.refusedData.length !== 0) * HAS_REFUSED_DATA) |
      (bitOf(input.loadersGivenToBuild.length !== 0) * HAS_LOADERS_GIVEN_TO_BUILD) |
      (bitOf(input.filesForFileSystemAlone.length !== 0) * HAS_FILES_FOR_FILE_SYSTEM_ALONE),
  );
  const inputRoot = input.rootBelowWorkingDirectory;
  let root: Pinned<Buf>;
  if (inputRoot !== null) {
    if (inputRoot.length > 0xffffffff) throw new ThrownStandaloneGraphErrorError(CORRUPTED);
    root = concat(bytesOf32(inputRoot.length), inputRoot);
  } else {
    root = new Buf();
  }
  const folders = input.rootFoldersSpelled;
  let rootFolders: Pinned<Buf>;
  if (folders.length === 0) {
    rootFolders = new Buf();
  } else {
    if (folders.length > 0xffffffff) throw new ThrownStandaloneGraphErrorError(CORRUPTED);
    rootFolders = concat(bytesOf32(folders.length), folders);
  }
  const root2 = input.rootFromExecutable;
  let rootFromExecutable: Pinned<Buf>;
  if (root2 !== null) {
    if (root2.length > 0xffffffff) throw new ThrownStandaloneGraphErrorError(CORRUPTED);
    rootFromExecutable = concat(bytesOf32(root2.length), root2);
  } else {
    rootFromExecutable = new Buf();
  }
  const root3 = input.rootOnBuildMachine;
  let rootOnBuildMachine: Pinned<Buf>;
  if (root3 !== null) {
    if (root3.length > 0xffffffff) throw new ThrownStandaloneGraphErrorError(CORRUPTED);
    rootOnBuildMachine = concat(bytesOf32(root3.length), root3);
  } else {
    rootOnBuildMachine = new Buf();
  }
  const inputPaths = input.assetsNamedAtRoot;
  let assetsNamedAtRoot: Pinned<Buf>;
  if (inputPaths.length === 0) {
    assetsNamedAtRoot = new Buf();
  } else {
    if (inputPaths.length > 0xffffffff) throw new ThrownStandaloneGraphErrorError(CORRUPTED);
    assetsNamedAtRoot = concat(bytesOf32(inputPaths.length), inputPaths);
  }
  let levelsAboveRoot: Pinned<Buf>;
  if (input.levelsAboveRoot === 0) {
    levelsAboveRoot = new Buf();
  } else {
    const levels = input.levelsAboveRoot;
    levelsAboveRoot = Buf.of(bytesOf32(levels));
  }
  const records = input.refusedData;
  let refusedData: Pinned<Buf>;
  if (records.length === 0) {
    refusedData = new Buf();
  } else {
    if (records.length > 0xffffffff) throw new ThrownStandaloneGraphErrorError(CORRUPTED);
    refusedData = concat(bytesOf32(records.length), records);
  }
  const loaders = input.loadersGivenToBuild;
  let loadersGivenToBuild: Pinned<Buf>;
  if (loaders.length === 0) {
    loadersGivenToBuild = new Buf();
  } else {
    if (loaders.length > 0xffffffff) throw new ThrownStandaloneGraphErrorError(CORRUPTED);
    loadersGivenToBuild = concat(bytesOf32(loaders.length), loaders);
  }
  const files = input.filesForFileSystemAlone;
  let filesForFileSystemAlone: Pinned<Buf>;
  if (files.length === 0) {
    filesForFileSystemAlone = new Buf();
  } else {
    if (files.length > 0xffffffff) throw new ThrownStandaloneGraphErrorError(CORRUPTED);
    filesForFileSystemAlone = concat(bytesOf32(files.length), files);
  }
  builder.addConcat([
    storedAll([header], 16, (compiledProgramRecord, to, at) => {
      compiledProgramRecord.store(to, at);
    }),
    storedAll(records2.all(), 16, (compiledEntryPointRecord, to, at) => {
      compiledEntryPointRecord.store(to, at);
    }),
    storedAll(sourcePathOrder.all(), 4, (bytes, to, at) => {
      store32(to, at, (load32(to, at) | bytes) >>> 0);
    }),
    storedAll(modulePaths.all(), 4, (bytes, to, at) => {
      store32(to, at, (load32(to, at) | bytes) >>> 0);
    }),
    packageNames.bytes(),
    pathAliases.bytes(),
    root.bytes(),
    rootFolders.bytes(),
    rootFromExecutable.bytes(),
    rootOnBuildMachine.bytes(),
    assetsNamedAtRoot.bytes(),
    levelsAboveRoot.bytes(),
    encodeFurtherPackageNames(input.furtherPackageNames).bytes(),
    refusedData.bytes(),
    loadersGivenToBuild.bytes(),
    filesForFileSystemAlone.bytes(),
  ]);
}

/** A header of `NAMES_HEADER_SIZE` bytes, one record per name, then the paths. */
function encodePackageNames(names: Lasting<Pinned<CompiledPackageNameInput>[]>, places: Lasting<u32[]>): Pinned<Buf> | null {
  const names2 = pinned(vecOf(names.slice()));
  sortSliceUnstableByKey(names2.all(), name => name.path, boxU8sCmp);
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, names2.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  if (!allFrom(from, end, i => orderOfBytes(names2.room[i - 1].path, names2.room[i].path) < 0)) return null;
  const placeOf2 = (entryPoint: u32 | null): u32 | null => {
    if (entryPoint !== null) return entryPoint < places.length ? places[entryPoint] : null;
    return NO_ENTRY_POINT;
  };
  const bytes = pinned(new Buf());
  for (const name of names2.all()) {
    if (name.path.length > 0xffffffff) return null;
    const length = name.path.length;
    const place = placeOf2(name.required);
    if (place === null) return null;
    const placeOf22 = placeOf2(name.imported);
    if (placeOf22 === null) return null;
    const words =
      (bitOf(name.hidesOtherPaths) * HIDES_OTHER_PATHS) |
      (bitOf(name.isHiddenFromRequire) * IS_HIDDEN_FROM_REQUIRE) |
      (bitOf(name.isHiddenFromImport) * IS_HIDDEN_FROM_IMPORT);
    for (const part of [length, place, placeOf22, words] as const) {
      for (const item of bytesOf32(part)) bytes.push(item);
    }
  }
  for (const name of names2.all()) bytes.add(name.path);
  return addNamesHeader(names2.length, bytes);
}

function addNamesHeader(count: usize, names: Pinned<Buf>): Pinned<Buf> | null {
  if (count > 0xffffffff) return null;
  if (names.length > 0xffffffff) return null;
  const words = names.length;
  const bytes = pinned(new Buf());
  for (const part of [count, words] as const) {
    for (const item of bytesOf32(part)) bytes.push(item);
  }
  bytes.add(names.bytes());
  return bytes;
}

/** The bytes with their header. Empty if there are no names. */
function skipNames(payload: Payload, at: Ref<usize>): Bytes | null {
  const head = payload.bytes(at.value, NAMES_HEADER_SIZE);
  if (head === null) return null;
  const count = head.subarray(0, 4);
  const size = head.subarray(4);
  if (size.length !== 4) return null;
  const size2 = load32(size, 0);
  const addUsize = checkedAddUsize(NAMES_HEADER_SIZE, size2);
  if (addUsize === null) return null;
  const encoded = payload.bytes(at.value, addUsize);
  if (encoded === null) return null;
  at.value += encoded.length;
  if (count.length !== 4) return null;
  return load32(count, 0) === 0 ? NOTHING : encoded;
}

function encodeFurtherPackageNames(names: Lasting<Pinned<FurtherPackageName>[]>): Buf {
  if (names.length === 0) return new Buf();
  const bytes = pinned(new Buf());
  const add = (bytes: Pinned<Buf>, text: Bytes | null): void => {
    if (text !== null) {
      bytes.add32(text.length >>> 0);
      bytes.add(text);
      return;
    }
    bytes.add32(0xffffffff);
  };
  for (const name of names) {
    add(bytes, name.path.bytes());
    const required = name.required;
    add(bytes, required !== null ? required.bytes() : null);
    const imported = name.imported;
    add(bytes, imported !== null ? imported.bytes() : null);
    bytes.add32(bitOf(name.hidesOtherPaths));
  }
  return addNamesHeader(names.length, bytes)!.moved();
}

function readFurtherPackageNames(encoded: Bytes, entryPointCount: usize): Lasting<Pinned<CompiledFurtherPackageName>[]> | null {
  const word = (rest: Ref<Bytes>): u32 | null => {
    if (4 > rest.value.length) return null;
    const bytes = rest.value.subarray(0, 4);
    const after = rest.value.subarray(4);
    rest.value = after;
    if (bytes.length !== 4) return null;
    return load32(bytes, 0);
  };
  const text = (rest: Ref<Bytes>): Bytes | null | undefined => {
    const length = word(rest);
    if (length === null) return undefined;
    if (length === 0xffffffff) return null;
    if (length > rest.value.length) return undefined;
    const bytes = rest.value.subarray(0, length);
    const after = rest.value.subarray(length);
    rest.value = after;
    return bytes;
  };
  let rest = encoded;
  const ref = new Ref<Bytes>(rest);
  const count = word(ref);
  rest = ref.value;
  if (count === null) return null;
  const ref2 = new Ref<Bytes>(rest);
  const word2 = word(ref2);
  rest = ref2.value;
  if (word2 === null) return null;
  const names = pinned(new Vec<Pinned<CompiledFurtherPackageName>>());
  for (let i = 0; i < count; i++) {
    const ref = new Ref<Bytes>(rest);
    const path = text(ref);
    rest = ref.value;
    if (path === undefined) return null;
    if (path === null) return null;
    const ref2 = new Ref<Bytes>(rest);
    const required = text(ref2);
    rest = ref2.value;
    if (required === undefined) return null;
    const ref3 = new Ref<Bytes>(rest);
    const imported = text(ref3);
    rest = ref3.value;
    if (imported === undefined) return null;
    const ref4 = new Ref<Bytes>(rest);
    const word2 = word(ref4);
    rest = ref4.value;
    if (word2 === null) return null;
    const hidesOtherPaths = word2 !== 0;
    names.push(new CompiledFurtherPackageName(path, required, imported, hidesOtherPaths));
  }
  let isWhole = rest.length === 0;
  if (isWhole) {
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, names.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    isWhole = allFrom(from, end, i => orderOfBytes(names.room[i - 1].path, names.room[i].path) < 0);
  }
  return isWhole ? names.all() : null;
}

function readPackageNames(encoded: Bytes, entryPointCount: usize): Lasting<Pinned<CompiledPackageName>[]> | null {
  if (NAMES_HEADER_SIZE > encoded.length) return null;
  const head = encoded.subarray(0, NAMES_HEADER_SIZE);
  const rest = encoded.subarray(NAMES_HEADER_SIZE);
  const count = head.subarray(0, 4);
  if (count.length !== 4) return null;
  const count2 = load32(count, 0);
  const mulUsize = checkedMulUsize(count2, PACKAGE_NAME_SIZE);
  if (mulUsize === null) return null;
  if (mulUsize > rest.length) return null;
  const records = rest.subarray(0, mulUsize);
  const paths = rest.subarray(mulUsize);
  let paths2 = paths;
  const entryPoint = (index: u32): u32 | null | undefined => {
    if (index === NO_ENTRY_POINT) return null;
    return index < entryPointCount ? index : undefined;
  };
  const names = pinned(roomy<Pinned<CompiledPackageName>>(count2));
  const count3 = Math.trunc(records.length / 4);
  const units = piecesOf(records, 0, count3, 4);
  const count4 = Math.trunc(count3 / 4);
  for (let i = 0; i < count4; i++) {
    const [length, required, imported, hidden] = [units[i * 4], units[i * 4 + 1], units[i * 4 + 2], units[i * 4 + 3]];
    const at = load32(length, 0);
    if (at > paths2.length) return null;
    const path = paths2.subarray(0, at);
    const after = paths2.subarray(at);
    paths2 = after;
    const hidden2 = load32(hidden, 0);
    const point = entryPoint(load32(required, 0));
    if (point === undefined) return null;
    const entryPoint2 = entryPoint(load32(imported, 0));
    if (entryPoint2 === undefined) return null;
    names.push(
      new CompiledPackageName(
        path,
        /* required */ point,
        /* imported */ entryPoint2,
        (hidden2 & HIDES_OTHER_PATHS) !== 0,
        (hidden2 & IS_HIDDEN_FROM_REQUIRE) !== 0,
        (hidden2 & IS_HIDDEN_FROM_IMPORT) !== 0,
      ),
    );
  }
  let isWhole = paths2.length === 0;
  if (isWhole) {
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, names.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    isWhole = allFrom(from, end, i => orderOfBytes(names.room[i - 1].path, names.room[i].path) < 0);
  }
  return isWhole ? names.all() : null;
}

/** The number of aliases, a record an alias, then the three strings of each one after the other. */
function encodePathAliases(aliases: Lasting<CompiledPathAliasInput[]>): Pinned<Buf> | null {
  const bytes = pinned(Buf.of(bytesOf32(aliases.length)));
  for (const alias of aliases) {
    if (alias.folder.length > 0xffffffff) return null;
    if (alias.key.length > 0xffffffff) return null;
    if (alias.target.length > 0xffffffff) return null;
    const words = alias.folder.length;
    const aliasWords = alias.key.length;
    const words2 = alias.target.length;
    const words3 = bitOf(alias.isBaseUrl);
    for (const part of [words, aliasWords, words2, words3] as const) {
      for (const item of bytesOf32(part)) bytes.push(item);
    }
  }
  for (const alias of aliases) {
    const buffer = pinned(concat(alias.folder, alias.key, alias.target));
    bytes.add(buffer.bytes());
  }
  return bytes;
}

function readPathAliases(payload: Payload, at: Ref<usize>): Lasting<CompiledPathAlias[]> | null {
  const payloadCount = payload.bytes(at.value, 4);
  if (payloadCount === null) return null;
  if (payloadCount.length !== 4) return null;
  const count = load32(payloadCount, 0);
  const recordsAt = checkedAddUsize(at.value, 4);
  if (recordsAt === null) return null;
  const mulUsize = checkedMulUsize(count, PATH_ALIAS_SIZE);
  if (mulUsize === null) return null;
  const records = payload.bytes(recordsAt, mulUsize);
  if (records === null) return null;
  const addUsize = checkedAddUsize(recordsAt, records.length);
  if (addUsize === null) return null;
  let stringAt: usize = addUsize;
  const readString = (length: Bytes): Bytes | null => {
    const string_ = payload.bytes(stringAt, load32(length, 0));
    if (string_ === null) return null;
    stringAt += string_.length;
    return string_;
  };
  const aliases = pinned(roomy<CompiledPathAlias>(count));
  const count2 = Math.trunc(records.length / 4);
  const units = piecesOf(records, 0, count2, 4);
  const count3 = Math.trunc(count2 / 4);
  for (let i = 0; i < count3; i++) {
    const [folder, key, target, isBaseUrl] = [units[i * 4], units[i * 4 + 1], units[i * 4 + 2], units[i * 4 + 3]];
    const folderString = readString(folder);
    if (folderString === null) return null;
    const keyString = readString(key);
    if (keyString === null) return null;
    const targetString = readString(target);
    if (targetString === null) return null;
    aliases.push(new CompiledPathAlias(folderString, keyString, targetString, load32(isBaseUrl, 0) !== 0));
  }
  at.value = stringAt;
  return aliases.all();
}

/** `base[..length]` stays readable as long as the graph read from it is in use (the contract of `fromBytes`). */
class Payload implements Value {
  constructor(
    readonly base: Bytes | null,
    readonly length: usize,
    /** The descriptor `base` was mapped from, and the offset of `base` in that file. */
    readonly file: ImageFile | null,
  ) {}

  bytes(offset: usize, length: usize): Bytes | null {
    "use inline";
    const addUsize = checkedAddUsize(offset, length);
    if (addUsize === null) return null;
    if (addUsize > this.length) return null;
    return this.base!.subarray(offset, offset + length);
  }

  pointedBytes(pointer: StringPointer): Bytes | null {
    return this.bytes(pointer.offset, pointer.length);
  }
}

function read(payload: Payload, recordAt: Ref<usize>, fileCount: usize): Pinned<CompiledProgram> {
  "use inline";
  const compiledProgram = tryRead(payload, recordAt, fileCount);
  if (compiledProgram === null) throw new ThrownStandaloneGraphErrorError(CORRUPTED);
  return compiledProgram;
}

function tryRead(payload: Payload, recordAt: Ref<usize>, fileCount: usize): Pinned<CompiledProgram> | null {
  const bytes = payload.bytes(recordAt.value, RECORD_SIZE);
  if (bytes === null) return null;
  if (bytes.length < 16) return null;
  const header = loadedAll(bytes.subarray(0, 16), 16, (from, at) => loadCompiledProgramRecord(from, at))[0];
  const entryPointCount = header.entryPointCount;
  if (entryPointCount > fileCount) return null;
  const entriesAt = checkedAddUsize(recordAt.value, RECORD_SIZE);
  if (entriesAt === null) return null;
  const mulUsize = checkedMulUsize(entryPointCount, RECORD_SIZE);
  if (mulUsize === null) return null;
  const entries = payload.bytes(entriesAt, mulUsize);
  if (entries === null) return null;
  const orderAt = checkedAddUsize(entriesAt, entries.length);
  if (orderAt === null) return null;
  const checkedMulUsize2 = checkedMulUsize(entryPointCount, 4);
  if (checkedMulUsize2 === null) return null;
  const order = payload.bytes(orderAt, checkedMulUsize2);
  if (order === null) return null;
  const modulePathsAt = checkedAddUsize(orderAt, order.length);
  if (modulePathsAt === null) return null;
  const modulePathsSize = checkedMulUsize(entryPointCount, 8);
  if (modulePathsSize === null) return null;
  const modulePaths = payload.bytes(modulePathsAt, modulePathsSize);
  if (modulePaths === null) return null;
  const image = payload.pointedBytes(header.image);
  if (image === null) return null;
  if (image.length === 0) return null;
  const entryPoints = pinned(roomy<CompiledEntryPoint>(entryPointCount));
  let lowestFileIndex: usize = 0;
  const count = Math.trunc(modulePaths.length / 4);
  const units = piecesOf(modulePaths, 0, count, 4);
  const count2 = Math.trunc(count / 2);
  const count3 = Math.trunc(entries.length / 16);
  const count4 = Math.min(count3, count2);
  for (let i = 0; i < count4; i++) {
    const x = [units[i * 2], units[i * 2 + 1]];
    const bytes = entries.subarray(i * 16, (i + 1) * 16);
    const offset = x[0];
    const length = x[1];
    if (bytes.length < 16) return null;
    const record = loadedAll(bytes.subarray(0, 16), 16, (from, at) => loadCompiledEntryPointRecord(from, at))[0];
    const modulePath: StringPointer = new StringPointer(load32(offset, 0), load32(length, 0));
    const fileIndex = record.fileIndex;
    if (fileIndex < lowestFileIndex || fileIndex >= fileCount) return null;
    lowestFileIndex = fileIndex + 1;
    const { fileIndex: x2, moduleId: x3 } = record;
    const sourcePath = payload.pointedBytes(record.sourcePath);
    if (sourcePath === null) return null;
    const pointedBytes = payload.pointedBytes(modulePath);
    if (pointedBytes === null) return null;
    entryPoints.push(new CompiledEntryPoint(/* fileIndex */ x2, /* moduleId */ x3, sourcePath, /* modulePath */ pointedBytes));
  }
  const count5 = Math.trunc(order.length / 4);
  const all = pinned(new Vec<u32>());
  all.reserve(count5);
  for (let i = 0; i < count5; i++) all.push(load32(order.subarray(i * 4, (i + 1) * 4), 0));
  const sourcePathOrder = all.all();
  const isInRange = (index: u32): boolean => index < entryPointCount;
  if (!sourcePathOrder.every(x => isInRange(x))) return null;
  let end: usize = modulePathsAt + modulePathsSize;
  const ref = new Ref<usize>(end);
  const packageNames = skipNames(payload, ref);
  end = ref.value;
  if (packageNames === null) return null;
  const ref2 = new Ref<usize>(end);
  const pathAliases = readPathAliases(payload, ref2);
  end = ref2.value;
  if (pathAliases === null) return null;
  let rootBelowWorkingDirectory: Bytes | null = null;
  if ((header.flags & HAS_ROOT_BELOW_WORKING_DIRECTORY) !== 0) {
    const length = payload.bytes(end, 4);
    if (length === null) return null;
    if (length.length !== 4) return null;
    const length2 = load32(length, 0);
    end += 4;
    const bytes = payload.bytes(end, length2);
    if (bytes === null) return null;
    rootBelowWorkingDirectory = bytes;
    end += length2;
  }
  let rootFoldersSpelled = NOTHING;
  if ((header.flags & HAS_ROOT_FOLDERS_SPELLED) !== 0) {
    const length = payload.bytes(end, 4);
    if (length === null) return null;
    if (length.length !== 4) return null;
    const length2 = load32(length, 0);
    end += 4;
    const bytes = payload.bytes(end, length2);
    if (bytes === null) return null;
    rootFoldersSpelled = bytes;
    end += length2;
  }
  let rootFromExecutable: Bytes | null = null;
  if ((header.flags & HAS_ROOT_FROM_EXECUTABLE) !== 0) {
    const length = payload.bytes(end, 4);
    if (length === null) return null;
    if (length.length !== 4) return null;
    const length2 = load32(length, 0);
    end += 4;
    const bytes = payload.bytes(end, length2);
    if (bytes === null) return null;
    rootFromExecutable = bytes;
    end += length2;
  }
  let rootOnBuildMachine: Bytes | null = null;
  if ((header.flags & HAS_ROOT_ON_BUILD_MACHINE) !== 0) {
    const length = payload.bytes(end, 4);
    if (length === null) return null;
    if (length.length !== 4) return null;
    const length2 = load32(length, 0);
    end += 4;
    const bytes = payload.bytes(end, length2);
    if (bytes === null) return null;
    rootOnBuildMachine = bytes;
    end += length2;
  }
  let assetsNamedAtRoot = NOTHING;
  if ((header.flags & HAS_ASSETS_NAMED_AT_ROOT) !== 0) {
    const length = payload.bytes(end, 4);
    if (length === null) return null;
    if (length.length !== 4) return null;
    const length2 = load32(length, 0);
    end += 4;
    const bytes = payload.bytes(end, length2);
    if (bytes === null) return null;
    assetsNamedAtRoot = bytes;
    end += length2;
  }
  let levelsAboveRoot: usize = 0;
  if ((header.flags & HAS_LEVELS_ABOVE_ROOT) !== 0) {
    const length = payload.bytes(end, 4);
    if (length === null) return null;
    if (length.length !== 4) return null;
    levelsAboveRoot = load32(length, 0);
    end += 4;
  }
  let furtherPackageNames = NOTHING;
  if ((header.flags & HAS_FURTHER_PACKAGE_NAMES) !== 0) {
    const ref = new Ref<usize>(end);
    const names = skipNames(payload, ref);
    end = ref.value;
    if (names === null) return null;
    furtherPackageNames = names;
  }
  let refusedData = NOTHING;
  if ((header.flags & HAS_REFUSED_DATA) !== 0) {
    const length = payload.bytes(end, 4);
    if (length === null) return null;
    if (length.length !== 4) return null;
    const length2 = load32(length, 0);
    end += 4;
    const bytes = payload.bytes(end, length2);
    if (bytes === null) return null;
    refusedData = bytes;
    end += length2;
  }
  let loadersGivenToBuild = NOTHING;
  if ((header.flags & HAS_LOADERS_GIVEN_TO_BUILD) !== 0) {
    const length = payload.bytes(end, 4);
    if (length === null) return null;
    if (length.length !== 4) return null;
    const length2 = load32(length, 0);
    end += 4;
    const bytes = payload.bytes(end, length2);
    if (bytes === null) return null;
    loadersGivenToBuild = bytes;
    end += length2;
  }
  let filesForFileSystemAlone = NOTHING;
  if ((header.flags & HAS_FILES_FOR_FILE_SYSTEM_ALONE) !== 0) {
    const length = payload.bytes(end, 4);
    if (length === null) return null;
    if (length.length !== 4) return null;
    const length2 = load32(length, 0);
    end += 4;
    const bytes = payload.bytes(end, length2);
    if (bytes === null) return null;
    filesForFileSystemAlone = bytes;
    end += length2;
  }
  recordAt.value = end;
  const file = payload.file;
  const backingFile = file !== null ? new ImageFile() : null;
  const program = pinned(
    CompiledProgram.new(image, backingFile, entryPoints.all(), sourcePathOrder, (header.flags & PRESERVES_SOURCE_PATHS) !== 0),
  );
  const program2 = pinned(
    program.withPackageNamesReadLater(
      NamesReadLater.new(packageNames, entryPointCount, (encoded, entryPointCount2) => {
        const names = readPackageNames(encoded, entryPointCount2);
        if (names !== null) return names;
        StandaloneModuleGraph.exitWithoutProgram();
      }),
    ),
  );
  const program3 = pinned(program2.withRootBelowWorkingDirectory(rootBelowWorkingDirectory));
  const program4 = pinned(program3.withCodeFromDisk((header.flags & ALLOWS_CODE_FROM_DISK) !== 0));
  const program5 = pinned(program4.withPluginNamed((header.flags & NAMES_PLUGIN) !== 0));
  const program6 = pinned(program5.withRootFoldersSpelled(rootFoldersSpelled));
  const program7 = pinned(program6.withRootFromExecutable(rootFromExecutable));
  const program8 = pinned(program7.withRootOnBuildMachine(rootOnBuildMachine));
  const program9 = pinned(program8.withAssetsNamedAtRoot(assetsNamedAtRoot));
  const program10 = pinned(program9.withRefusedData(refusedData));
  const program11 = pinned(program10.withLoadersGivenToBuild(loadersGivenToBuild));
  const program12 = pinned(program11.withFilesForFileSystemAlone(filesForFileSystemAlone));
  const program13 = pinned(program12.withLevelsAboveRoot(levelsAboveRoot));
  const program14 = pinned(
    program13.withFurtherPackageNames(
      NamesReadLater.new(furtherPackageNames, entryPointCount, (encoded, entryPointCount2) => {
        const packageNames = readFurtherPackageNames(encoded, entryPointCount2);
        if (packageNames !== null) return packageNames;
        StandaloneModuleGraph.exitWithoutProgram();
      }),
    ),
  );
  return program14.withPathAliases(pathAliases);
}

function addAncestorDirectories(dirs: Pinned<StringArrayHashMap<true>>, path: Bytes): void {
  const rootLength = indexOfCharUsize(path, ch("/")) ?? path.length;
  let rest = path;
  for (;;) {
    const separator = immutableLastIndexOfChar(rest, ch("/"));
    if (separator === null) break;
    rest = rest.subarray(0, separator);
    if (rest.length <= rootLength || pinned(dirs.getOrPutTrue(rest)).foundExisting) return;
  }
}

function addSourceDirectories(
  dirs: Pinned<StringArrayHashMap<true>>,
  files: Pinned<StringArrayHashMap<Pinned<File>>>,
  program: Pinned<CompiledProgram>,
): void {
  if (program.preservesSourcePaths) {
    for (const key of files.inner.getKeys()) if (!isBunStandaloneFilePath(key)) addAncestorDirectories(dirs, key);
  }
  for (const entryPoint of program.entryPoints) addAncestorDirectories(dirs, cowDeref_U8s(toPortable(entryPoint.sourcePath)));
}

/** Whether normalizing `name` changes nothing but a separator at its end: it starts at the root and none of its components is empty, `.` or `..`. */
function isNormalizedPosixPath(name: Bytes): boolean {
  "use inline";
  if (!startsWithText(name, "/")) return false;
  const name2 = stripSuffix(name, "/") ?? name;
  return name2.length === 0 || (!endsWithText(name2, "/") && indexOfUntidySlash(name2) === null);
}

/** The keys of what the program has removed from the disk or renamed there. */
const REMOVED_PATHS: Pinned<GuardedBy<Pinned<Vec<Bytes>>, never>> = GuardedBy.new<Pinned<Vec<Bytes>>, never>(pinned(new Vec<Bytes>()));

/** Almost no program removes what its executable holds. */
const HAS_REMOVED_PATHS: Lasting<boolean[]> = only<boolean>(false);

/** Whether the program has removed `key`, or a folder around it. `key` is a path on the disk or that of a file in the executable. What is not on the disk was never deployed, or was there until a moment ago, and the disk does not say which. */
function isRemovedByProgram(key: Bytes): boolean {
  if (!Ordered.load(HAS_REMOVED_PATHS, 0)) return false;
  using removed = REMOVED_PATHS.lock();
  return removed.unsynchronizedValue.all().some(x => isAtOrBelow(key, x));
}

function recordRemovedPath(key: Bytes): void {
  using removed = REMOVED_PATHS.lock();
  if (removed.unsynchronizedValue.all().some(x => isAtOrBelow(key, x))) return;
  removed.unsynchronizedValue.retain(it => !isAtOrBelow(it, key));
  removed.unsynchronizedValue.push(kept(key));
  Relaxed.store(HAS_REMOVED_PATHS, 0, true);
}

function isAtOrBelow(path: Bytes, ancestor: Bytes): boolean {
  "use inline";
  const below = stripPrefixBytes(path, ancestor);
  return below !== null && (below.length === 0 || below[0] === ch("/"));
}

/** A file that nobody asked the build to embed, which the program has written on the disk. */
class WrittenFile implements Value {
  constructor(
    /** Its path under the root of the executable. */
    readonly path: Bytes,
    /** Its key in the graph. */
    readonly key: Bytes,
    readonly pathOnDisk: Bytes,
  ) {}
}

const WRITTEN_FILES: Pinned<GuardedBy<Pinned<Vec<WrittenFile>>, never>> = GuardedBy.new<Pinned<Vec<WrittenFile>>, never>(
  pinned(new Vec<WrittenFile>()),
);

const HAS_WRITTEN_FILES: Lasting<boolean[]> = only<boolean>(false);

function hasWrittenFiles(): boolean {
  return Ordered.load(HAS_WRITTEN_FILES, 0);
}

/** Where the disk has the file that the program has written, if `name` is its path under the root of the executable. What another process has written there is not trusted before the program itself has started a process, and never as code. */
export function findWrittenFile(name: Bytes): Bytes | null {
  return findFileOnDisk(name, true);
}

/** `findWrittenFile` for a module or a library: what another process has written there is not trusted. */
export function findWrittenCode(name: Bytes): Bytes | null {
  return findFileOnDisk(name, false);
}

function findFileOnDisk(name: Bytes, trustsOtherProcesses: boolean): Bytes | null {
  if (!hasWrittenFiles() || !isBunStandaloneFilePath(name)) return null;
  const key = absoluteKey(name);
  if (key === null) return null;
  const keyName = key.asSlice();
  const graph = StandaloneModuleGraph.getRef();
  const file = graph !== null ? graph.lookupFile(keyName) : null;
  const written = WRITTEN_FILES.lock();
  let path: Bytes | null;
  try {
    const isMeant = (it: WrittenFile): boolean => isSame(it.path, keyName) || (file !== null && isSame(file.name, it.key));
    const result = written.unsynchronizedValue.all().find(item => isMeant(item)) ?? null;
    path = result !== null ? kept(result.pathOnDisk) : null;
  } finally {
    written.drop();
  }
  if (path === null) {
    if (trustsOtherProcesses) {
      if (graph === null) return null;
      if (file === null) return null;
      return graph.findChangedFile(file);
    }
    return null;
  }
  // A write that fails leaves the copy in the executable.
  return exists(path) ? path : null;
}

/** Visits the paths under the root of the executable of what the program has written in `folder`, as far as it is on the disk. */
function forEachWrittenFile(folder: Bytes, visit: (a: Bytes) => void): void {
  if (hasWrittenFiles()) {
    using written = WRITTEN_FILES.lock();
    for (const item of written.unsynchronizedValue.all()) {
      if (!isAtOrBelow(item.path, folder)) continue;
      if (!exists(item.pathOnDisk)) continue;
      visit(item.path);
    }
  }
}

function recordWrittenFile(path: Bytes, key: Bytes, pathOnDisk: Bytes): void {
  const written = WRITTEN_FILES.lock();
  try {
    if (!written.unsynchronizedValue.all().some(x => isSame(x.path, path))) {
      written.unsynchronizedValue.push(new WrittenFile(kept(path), kept(key), kept(pathOnDisk)));
      Relaxed.store(HAS_WRITTEN_FILES, 0, true);
      return;
    }
    return;
  } finally {
    written.drop();
  }
}

/** Differs once a file was written. */
class FileVersion implements Value {
  constructor(
    readonly inode: u64,
    readonly size: u64,
    readonly modified: [i64, i64],
    readonly changed: [i64, i64],
  ) {}

  equals(fileVersion: FileVersion): boolean {
    return (
      this.inode === fileVersion.inode &&
      this.size === fileVersion.size &&
      this.modified[0] === fileVersion.modified[0] &&
      this.modified[1] === fileVersion.modified[1] &&
      this.changed[0] === fileVersion.changed[0] &&
      this.changed[1] === fileVersion.changed[1]
    );
  }

  static read(path: Bytes): FileVersion | null {
    const stat: Pinned<Stat> | null = orNull(() => sysStat(zBoxAsZstr(zBoxFromBytes(path))), ThrownSysErrorError);
    if (stat === null) return null;
    const stat2 = PosixStat.init(stat);
    const { mtim: modified, ctim: changed } = stat2;
    return new FileVersion(stat2.ino, stat2.size, [modified.sec, modified.nsec], [changed.sec, changed.nsec]);
  }
}

export class FileFoundOnDisk implements Value {
  constructor(
    readonly path: Bytes,
    readonly version: FileVersion,
  ) {}
}

/** What the disk had of the program when the program was about to start its first process or to remove a folder. What is missing later was removed by someone, and what differs later was written by someone. */
class FoundOnDisk implements Value {
  constructor(
    /** The files that nobody asked the build to embed, by their keys in the graph. */
    readonly files: Inline<Pinned<StringArrayHashMap<FileFoundOnDisk>>>,
    /** Those files, and the folders with them and with entry points. */
    readonly paths: Inline<Pinned<StringArrayHashMap<true>>>,
  ) {}

  /** Returns true if the disk has `folder`, a folder of the program. Then it has the folders around it too. */
  findFolder(this: Pinned<FoundOnDisk>, folder: Bytes, missing: Pinned<StringArrayHashMap<true>>): boolean {
    if (this.paths.contains(folder) || missing.contains(folder)) return this.paths.contains(folder);
    if (!exists(folder)) {
      missing.putTrue(folder, true);
      return false;
    }
    let around: Bytes | null = folder;
    for (;;) {
      if (!(around !== null && !this.paths.contains(around))) break;
      this.paths.putTrue(around, true);
      around = dirname(around);
    }
    return true;
  }
}

const FOUND_ON_DISK: Lasting<(Pinned<FoundOnDisk> | null)[]> = only<Pinned<FoundOnDisk> | null>(null);

const FOUND_BEFORE_PROCESSES: Lasting<(Pinned<FoundOnDisk> | null | undefined)[]> = only<Pinned<FoundOnDisk> | null | undefined>(undefined);

function foundOnDisk(): Pinned<FoundOnDisk> | null {
  "use inline";
  const foundOnDisk2 = FOUND_ON_DISK[0];
  return foundOnDisk2 !== null && foundOnDisk2.paths.inner.count() !== 0 ? foundOnDisk2 : null;
}

function foundBeforeProcesses(): Pinned<FoundOnDisk> | null {
  const isSet = FOUND_BEFORE_PROCESSES[0] !== undefined;
  catchUp();
  if (!isSet) return null;
  const found = defined(FOUND_BEFORE_PROCESSES[0]);
  if (found !== null) return found;
  return foundOnDisk();
}

/** Whether the disk had `path`, or the nearest folder around it that is known, and has it no longer. */
function hasVanished(path: Bytes): boolean {
  const found = foundOnDisk();
  if (found === null) return false;
  let nearest: Bytes | null = path;
  for (;;) {
    if (nearest === null) break;
    if (found.paths.contains(nearest)) return !exists(nearest);
    nearest = dirname(nearest);
  }
  return false;
}

function isFileOnDisk(path: Bytes): boolean {
  const key = absoluteKey(path);
  const found: Pinned<Stat> | null = key !== null ? orNull(() => sysStat(key.asSlice()), ThrownSysErrorError) : null;
  return found !== null && kindFromMode(found.stMode) === FileKind.File;
}

/** Whether the disk has a folder where `path` leads once it is normalized. The disk does not know a path as written that runs through a folder of the executable alone. A link in front of a `..` has another parent than the text says, and a file has none, so the text is normalized only past what the disk has as a folder or not at all. */
function isFolderOnceNormalized(path: Bytes): boolean {
  const findKind = (folder: Bytes): FileKind | null => {
    let stat2: Pinned<Stat> | null;
    try {
      const key = absoluteKey(folder);
      if (key === null) return null;
      stat2 = lstat(key.asSlice());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      stat2 = null;
    }
    if (stat2 === null) return null;
    return kindFromMode(stat2.stMode);
  };
  let searched: usize = 0;
  const next = (): Bytes | null => {
    for (;;) {
      const x = searched;
      const index = indexOf(path.subarray(searched), letters(".."));
      if (index === null) return null;
      const start = x + index;
      searched = start + 2;
      const isWholeName = start > 0 && path[start - 1] === ch("/") && holdsFor(searched, at => !(at < path.length) || path[at] === ch("/"));
      if (isWholeName) return path.subarray(0, start);
    }
  };
  let found: boolean = true;
  for (let folder = next(); folder !== null; folder = next()) {
    const kind = findKind(folder);
    if (!(kind === null || (kind !== null && kind === FileKind.Directory))) {
      found = false;
      break;
    }
  }
  return found && findKind(path) === FileKind.Directory;
}

/** Whether `name` ends like `a.json/`, `a.json/.` or `a.json/..`, which only a folder can match. Windows strips those endings first. */
function requestsDirectory(name: Bytes): boolean {
  "use inline";
  const withoutDots = stripSuffix(name, "..") ?? stripSuffix(name, ".");
  const all = withoutDots ?? name;
  return all.length > 0 && all[all.length - 1] === ch("/");
}

/** `name` as a key of `files` and `dirs`: absolute, normalized, posix-separated, without trailing separators. */
function absoluteKey(name: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  const name2 = withoutNtPrefix(name);
  if (name2.length === 0 || containsChar(name2, 0)) return null;
  // Every `stat` that the disk fails comes by here, most of them with a path that is a key as it stands.
  if (isNormalizedPosixPath(name2)) {
    try {
      return GenericPath.fromU8(stripSuffix(name2, "/") ?? name2).checkLen();
    } catch (e) {
      if (!(e instanceof ThrownNameTooLong)) throw e;
      return null;
    }
  }
  const workingDirectory = pinned(pathBufferPoolGet());
  try {
    // On Windows an absolute name can still take its drive from the working directory.
    let base: Bytes;
    if (!isAbsolute(name2)) {
      const length: usize | null = orNull(() => getcwd(workingDirectory.buf), ThrownSysErrorError);
      if (length === null) return null;
      base = workingDirectory.buf.subarray(0, length);
    } else {
      base = letters("/");
    }
    let result: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
    try {
      result = GenericPath.resolve([base, name2]).checkLen();
    } catch (e) {
      if (!(e instanceof ThrownNameTooLong)) throw e;
      result = null;
    }
    if (result === null) return null;
    let key = result;
    key.stripNtPrefix();
    key = key.intoPortable();
    key.truncateHeapBackend(trimRight(key.asSlice(), letters("/")).length);
    return key;
  } finally {
    workingDirectory.drop();
  }
}

export const enum SourcePathKind {
  File,
  Directory,
}
