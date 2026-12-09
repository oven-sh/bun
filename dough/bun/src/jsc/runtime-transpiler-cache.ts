"use on demand";
import { wyhash } from "../../hash/wyhash.ts";
import { Buf, bytesOf64, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isText } from "../../rust/bytes.ts";
import { caught, failureOf, orNull, unreachable } from "../../rust/core.ts";
import { saturatingAddU64, usizeOf } from "../../rust/integers.ts";
import { with4 } from "../../rust/lists.ts";
import { type Aim, Ptr, aim, aimed, defined, storedAll } from "../../rust/pointers.ts";
import { only, pinned } from "../../rust/vec.ts";
import { Relaxed, bitOf, i64, letters, load16, store16, subarray, u64, wrapI64, wrapU64 } from "dough";
import type { Source } from "../ast/index.ts";
import { ExportsKind } from "../ast/nodes.ts";
import { IS_MAC } from "../bun-core/env.ts";
import { BUN_RUNTIME_TRANSPILER_CACHE_PATH, HOME, XDG_CACHE_HOME } from "../bun-core/env-var.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { RUNTIME_TRANSPILER_CACHE } from "../bun-core/feature-flags.ts";
import { bytesToHexLower } from "../bun-core/fmt.ts";
import { TRANSPILER_CACHE } from "../bun-core/global.ts";
import { appendWith_U8ResultUsizeSysErrorErrorFn, isAllAscii } from "../bun-core/index.ts";
import { CoreString, stringViewAscii } from "../bun-core/string/index.ts";
import {
  type Fd,
  ISREG,
  fdCwd,
  u32FromLeBytes,
  u32ToLeBytes,
  u64FromLeBytes,
  u64ToLeBytes,
  u8FromLeBytes,
  u8ToLeBytes,
  writeIntLe,
  zStrLen,
  zStrSubstring,
} from "../bun-core/util.ts";
import { u8s1Default, u8s4Default, u8s8Default } from "../common/answers.ts";
import { dropTmpfileZStrFd } from "../common/members.ts";
import { ThrownNameTooLong, ThrownSysErrorErrorAndTmpfileZStrFd } from "../common/records.ts";
import { ownDrop_4, ownWriteAll } from "../common/traits.ts";
import { FixedBufferStream } from "../io/write.ts";
import { hasReactCompiler } from "../js-parser/lower/defer-requires.ts";
import { type CacheLookup, CacheLookupKind, type Options, ParsedForCache, TranspilerCache } from "../js-parser/parse/parse-entry.ts";
import { ErrorKind as JsPrinterErrorErrorKind, ThrownJsPrinterErrorError } from "../js-printer/error.ts";
import type { ModuleInfo } from "../js-printer/index.ts";
import {
  ErrorKind as JscErrorErrorKind,
  ThrownJscErrorError,
  errorFromSysErrorError,
  viaError,
  viaResolverError,
  viaSysError,
} from "./error.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { cloneUtf8, createUninitializedLatin1, createUninitializedUtf16 } from "../model/core/string.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { LocalKey, ToValueOfLocalKeyOnceCellOptionGenericPathHeapBackendU8StyleFalse } from "../model/std/thread/local.ts";
import { pwritev } from "../model/sys.ts";
import { borrow } from "../model/sys/file.ts";
import "../model/sys/iovec.ts";
import { basename, extension } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { fromPortableRooted } from "../paths/portable.ts";
import { FileSystem } from "../resolver/index.ts";
import { InternalSourceMap } from "../sourcemap/internal-source-map.ts";
import { Dir, OpenDirOptions } from "../sys/dir.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { NONBLOCK, RDONLY, RemoveOnDrop, Tmpfile, open, preallocateFile } from "../sys/index.ts";
import { Wyhash } from "../wyhash/index.ts";

let CACHE_DIR_HERE: PerThread<Pinned<LocalKey<Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined>> | null> = null;

function CACHE_DIR(): Pinned<LocalKey<Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined>> {
  return (CACHE_DIR_HERE ??= pinned(new LocalKey<Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined>(__RUST_STD_INTERNAL_INIT())));
}

export class RuntimeTranspilerCacheAsTranspilerCache extends TranspilerCache {
  constructor(readonly it: Pinned<RuntimeTranspilerCache>) {
    super();
  }

  get(a: Pinned<Source>, b: Pinned<Options>, c: boolean): CacheLookup {
    return runtimeTranspilerCacheGet(this.it, a, b, c);
  }
}

class ToParsedOfRuntimeTranspilerCache extends Ptr<ParsedForCache | null> {
  constructor(private readonly it: Pinned<RuntimeTranspilerCache>) {
    super();
  }

  get(): ParsedForCache | null {
    return this.it.parsed;
  }

  set(x: ParsedForCache | null): void {
    this.it.parsed = x;
  }
}

function __RUST_STD_INTERNAL_INIT(): Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined {
  return undefined;
}

/**
 * ** Update the version number when any breaking changes are made to the cache format or to the JS parser **
 * Version 3: "Infinity" becomes "1/0".
 * Version 4: TypeScript enums are properly handled + more constant folding
 * Version 5: `require.main === module` no longer marks a module as CJS
 * Version 6: `use strict` is preserved in CommonJS modules when at the top of the file
 * Version 7: Several bundler changes that are likely to impact the runtime as well.
 * Version 8: Fix for generated symbols
 * Version 9: String printing changes
 * Version 10: Constant folding for ''.charCodeAt(n)
 * Version 11: Fix ￿ printing regression
 * Version 12: "use strict"; makes it CommonJS if we otherwise don't know which one to pick.
 * Version 13: Hoist `import.meta.require` definition, see #15738
 * Version 14: Updated global defines table list.
 * Version 15: Updated global defines table list.
 * Version 16: Added typeof undefined minification optimization.
 * Version 17: Removed transpiler import rewrite for bun:test. Not bumping it causes test/js/bun/http/req-url-leak.test.ts to fail with SyntaxError: Export named 'expect' not found in module 'bun:test'.
 * Version 18: Include ESM record (module info) with an ES Module, see #15758
 * Version 19: Sourcemap blob is InternalSourceMap (varint stream + sync points), not VLQ.
 * Version 20: InternalSourceMap stream is bit-packed windows.
 * Version 21: ModuleInfo records a phase byte per requested module (`import defer`).
 * Version 22: Serialize `hasTla` in the cached ESM record flags byte. Entries
 * written before #30888 carried `has_tla=false` for every module; the cache-HIT
 * path reinstates the bug for any previously-cached TLA module (#30887).
 * Version 23: `jsx.runtime`/`jsx.development` participate in the features hash,
 * and tsconfig `"jsx": "react-jsx"` now emits the production runtime (#4227).
 * Version 24: ModuleInfo drops the DeclaredVariable/LexicalVariable records and
 * renumbers RecordKind (0 is now ImportInfoSingle). JSC derives module-scope
 * bindings from the compiled bytecode after the module-loader rewrite, so the
 * record no longer carries them; blobs written in the old numbering must not
 * be read back.
 * Version 25: Every ModuleInfo record carries a trailing FetchParameters slot
 * so ImportEntry/ExportEntry/StarExportEntry moduleRequestType matches JSC's
 * after WebKit 90b2ecf79ae3 keyed m_loadedModules on (specifier, type).
 * Version 26: ModuleInfo wire format is a string table (u8/u16/u32
 * offsets picked by a header byte) plus a body of tagged records with
 * u8/u16/u32 ids and implied slots dropped, instead of fixed u32 arrays.
 * Version 27: ModuleInfo string table holds Latin-1 / UTF-16 bodies, not WTF-8.
 * Version 28: the define table and `--drop` entries participate in the features hash.
 * Version 29: `new Array(x, ...spread)` is no longer folded into an array literal.
 * Version 30: String enum members are stored flat, so folds no longer append onto an inlined member.
 * Version 31: Standard decorator lowering temporaries have a per-file counter in their name (`_init$1`).
 * Version 32: Standard decorator lowering keeps class members in place.
 * Version 33: The cached ESM record keeps the namespace of an import that a plugin
 * `onResolve` rewrote (`namespace:path`). Older entries request the bare path, and
 * the cache-HIT path reinstates #33904 for them.
 * Version 34: An import that a plugin `onResolve` answers is printed as it is written.
 * Version 35: `bun test` hoists `vi.mock` / `jest.mock` / `vi.hoisted` above imports (#10428).
 * Version 36: `import.meta.glob()` is expanded (#6060).
 * Version 37: Primitive literal declarations are hoisted with mocks. An `import.meta.glob()` that can't be expanded throws.
 * Version 38: `injectJestGlobals` participates in the features hash, but only for files that use the `bun test` API.
 * Version 39: Looking up any `bun test` global, or having a statement hoisted, counts as using that API.
 * Version 40: Vitest globals leave out `jest`, `xit`, `xtest`, `xdescribe`. Files importing "vitest" get their own features hash.
 * Version 41: Long hexadecimal, octal and binary literals are rounded to the nearest double.
 * Version 42: A tag gets the non-ASCII text of its template unescaped in `strings.raw`. `aroundEach` and `aroundAll` are `bun test` globals.
 * Version 43: A CommonJS module gets the runtime's helpers with `require()`. An `import` statement in its wrapper was a SyntaxError.
 * Version 44: `export`, `require()`, `import()`, a JSX element, an exported async function and
 * an abstract class are mapped elsewhere.
 * Version 45: A JSX spread no longer empties an object `--define`. Older entries can print it as `{}`.
 * Version 46: `finally` is mapped, and the `{` after it is mapped elsewhere.
 * Version 47: `emitDecoratorMetadata` names the right type in the body of `a ? (b): T => {...} : c`.
 * Version 48: `else` and the name of an `async` method are mapped elsewhere, the `}` of a pattern
 * that became an assignment is mapped, what is in the value of a define is not, and `--coverage`
 * participates in the features hash.
 * Version 49: `case` and `default` are mapped.
 * Version 50: The body of a class with lowered class decorators names the class by the
 * binding that holds what the decorators return.
 * Version 51: A `bun:` specifier that names no builtin is printed as it is written.
 * Version 52: Every directive is printed: a `"use strict"` in a function body too, and the
 * prologue of the file first.
 * Version 53: The name of a Node.js builtin in `import()` is printed as it is written.
 * Version 54: `return new Error()` keeps its `new`, and `const x = f(); return x` its variable.
 */
const EXPECTED_VERSION: u32 = 54;

/**
 * Source files smaller than this are not written to / read from the on-disk
 * transpiler cache. Originally 50 KiB, which excluded almost every file in a
 * typical `node_modules` tree (eslint pulls in ~1500 small CommonJS files, all
 * well under that floor), forcing a full lex -> parse -> visit -> print ->
 * sourcemap pass on every invocation. A `statx` + `open` + `read` of a tiny
 * cache file is far cheaper than re-transpiling, so the floor is low. The cache
 * key still incorporates the source byte length (see `inputByteLength` /
 * `is_stale`), so shrinking this does not weaken staleness detection.
 */
const MINIMUM_CACHE_SIZE: usize = 4 * 0x400;

const SEED: u64 = 42n;

export const enum ModuleType {
  None,
  Esm,
  Cjs,
}

/**
 * Represented as a transparent u8 so unknown
 * values round-trip until validated in `decode`.
 */
type Encoding = u8;

const ENCODING_NONE: Encoding = 0;

const ENCODING_UTF8: Encoding = 1;

const ENCODING_UTF16: Encoding = 2;

const ENCODING_LATIN1: Encoding = 3;

class Metadata implements Value {
  constructor(
    public cacheVersion: u32,
    public outputEncoding: Encoding,
    public moduleType: ModuleType,
    public featuresHash: u64,
    public inputByteLength: u64,
    public inputHash: u64,
    public outputByteOffset: u64,
    public outputByteLength: u64,
    public outputHash: u64,
    public sourcemapByteOffset: u64,
    public sourcemapByteLength: u64,
    public sourcemapHash: u64,
    public esmRecordByteOffset: u64,
    public esmRecordByteLength: u64,
    public esmRecordHash: u64,
  ) {}

  moved(): Metadata {
    return new Metadata(
      this.cacheVersion,
      this.outputEncoding,
      this.moduleType,
      this.featuresHash,
      this.inputByteLength,
      this.inputHash,
      this.outputByteOffset,
      this.outputByteLength,
      this.outputHash,
      this.sourcemapByteOffset,
      this.sourcemapByteLength,
      this.sourcemapHash,
      this.esmRecordByteOffset,
      this.esmRecordByteLength,
      this.esmRecordHash,
    );
  }

  static default(): Pinned<Metadata> {
    "use inline";
    return new Metadata(
      /* cacheVersion */ EXPECTED_VERSION,
      /* outputEncoding */ ENCODING_NONE,
      ModuleType.None,
      /* featuresHash */ 0n,
      /* inputByteLength */ 0n,
      /* inputHash */ 0n,
      /* outputByteOffset */ 0n,
      /* outputByteLength */ 0n,
      /* outputHash */ 0n,
      /* sourcemapByteOffset */ 0n,
      /* sourcemapByteLength */ 0n,
      /* sourcemapHash */ 0n,
      /* esmRecordByteOffset */ 0n,
      /* esmRecordByteLength */ 0n,
      /* esmRecordHash */ 0n,
    );
  }

  encode(this: Pinned<Metadata>, writer: Pinned<FixedBufferStream>): void {
    viaError(() => writeIntLe<Pinned<FixedBufferStream>, u32>(writer, this.cacheVersion, ownWriteAll, u32ToLeBytes));
    viaError(() => writeIntLe<Pinned<FixedBufferStream>, u8>(writer, this.moduleType, ownWriteAll, u8ToLeBytes));
    viaError(() => writeIntLe<Pinned<FixedBufferStream>, u8>(writer, this.outputEncoding, ownWriteAll, u8ToLeBytes));
    viaError(() => writeIntLe(writer, this.featuresHash, ownWriteAll, u64ToLeBytes));
    viaError(() => writeIntLe(writer, this.inputByteLength, ownWriteAll, u64ToLeBytes));
    viaError(() => writeIntLe(writer, this.inputHash, ownWriteAll, u64ToLeBytes));
    viaError(() => writeIntLe(writer, this.outputByteOffset, ownWriteAll, u64ToLeBytes));
    viaError(() => writeIntLe(writer, this.outputByteLength, ownWriteAll, u64ToLeBytes));
    viaError(() => writeIntLe(writer, this.outputHash, ownWriteAll, u64ToLeBytes));
    viaError(() => writeIntLe(writer, this.sourcemapByteOffset, ownWriteAll, u64ToLeBytes));
    viaError(() => writeIntLe(writer, this.sourcemapByteLength, ownWriteAll, u64ToLeBytes));
    viaError(() => writeIntLe(writer, this.sourcemapHash, ownWriteAll, u64ToLeBytes));
    viaError(() => writeIntLe(writer, this.esmRecordByteOffset, ownWriteAll, u64ToLeBytes));
    viaError(() => writeIntLe(writer, this.esmRecordByteLength, ownWriteAll, u64ToLeBytes));
    viaError(() => writeIntLe(writer, this.esmRecordHash, ownWriteAll, u64ToLeBytes));
  }

  /**
   * Both call sites (`fromFileWithCacheFilePath`, the debug round-trip
   * in `Entry.save`) drive this from a fixed buffer, so accept the concrete
   * `FixedBufferStream` over a borrowed slice.
   */
  decode(this: Pinned<Metadata>, reader: Pinned<FixedBufferStream>): void {
    const cacheVersion: u32 = viaError(() => reader.readIntLe(u8s4Default, u32FromLeBytes));
    this.cacheVersion = cacheVersion;
    if (this.cacheVersion !== EXPECTED_VERSION) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.StaleCache });
    // Validate the raw discriminants immediately so `ModuleType` never
    // holds an out-of-range value.
    const moduleTypeRaw: u8 = viaError(() => reader.readIntLe(u8s1Default, u8FromLeBytes));
    const outputEncodingRaw: u8 = viaError(() => reader.readIntLe(u8s1Default, u8FromLeBytes));
    const featuresHash = viaError(() => reader.readIntLe(u8s8Default, u64FromLeBytes));
    this.featuresHash = featuresHash;
    const inputByteLength = viaError(() => reader.readIntLe(u8s8Default, u64FromLeBytes));
    this.inputByteLength = inputByteLength;
    const inputHash = viaError(() => reader.readIntLe(u8s8Default, u64FromLeBytes));
    this.inputHash = inputHash;
    const outputByteOffset = viaError(() => reader.readIntLe(u8s8Default, u64FromLeBytes));
    this.outputByteOffset = outputByteOffset;
    const outputByteLength = viaError(() => reader.readIntLe(u8s8Default, u64FromLeBytes));
    this.outputByteLength = outputByteLength;
    const outputHash = viaError(() => reader.readIntLe(u8s8Default, u64FromLeBytes));
    this.outputHash = outputHash;
    const sourcemapByteOffset = viaError(() => reader.readIntLe(u8s8Default, u64FromLeBytes));
    this.sourcemapByteOffset = sourcemapByteOffset;
    const sourcemapByteLength = viaError(() => reader.readIntLe(u8s8Default, u64FromLeBytes));
    this.sourcemapByteLength = sourcemapByteLength;
    const sourcemapHash = viaError(() => reader.readIntLe(u8s8Default, u64FromLeBytes));
    this.sourcemapHash = sourcemapHash;
    const esmRecordByteOffset = viaError(() => reader.readIntLe(u8s8Default, u64FromLeBytes));
    this.esmRecordByteOffset = esmRecordByteOffset;
    const esmRecordByteLength = viaError(() => reader.readIntLe(u8s8Default, u64FromLeBytes));
    this.esmRecordByteLength = esmRecordByteLength;
    const esmRecordHash = viaError(() => reader.readIntLe(u8s8Default, u64FromLeBytes));
    this.esmRecordHash = esmRecordHash;
    let moduleType: ModuleType;
    if (moduleTypeRaw === 1) {
      moduleType = ModuleType.Esm;
    } else if (moduleTypeRaw === 2) {
      moduleType = ModuleType.Cjs;
    } else {
      // Invalid module type
      throw new ThrownJscErrorError({ kind: JscErrorErrorKind.InvalidModuleType });
    }
    this.moduleType = moduleType as ModuleType;
    this.outputEncoding = outputEncodingRaw;
    if (!(this.outputEncoding === ENCODING_UTF8 || this.outputEncoding === ENCODING_UTF16 || this.outputEncoding === ENCODING_LATIN1)) {
      // Invalid encoding
      throw new ThrownJscErrorError({ kind: JscErrorErrorKind.UnknownEncoding });
    }
  }
}

const METADATA_SIZE: usize = 102;

class Entry implements Value {
  constructor(
    readonly metadata: Inline<Pinned<Metadata>>,
    public outputCode: CoreString,
    public sourcemap: Bytes,
    public esmRecord: Bytes,
  ) {}

  static default(): Pinned<Entry> {
    "use inline";
    return new Entry(Metadata.default().moved(), /* outputCode */ CoreString.default(), /* sourcemap */ NOTHING, /* esmRecord */ NOTHING);
  }

  static save(
    destinationDir: Fd,
    destinationPath: Bytes,
    inputByteLength: u64,
    inputHash: u64,
    featuresHash: u64,
    sourcemap: Bytes,
    esmRecord: Bytes,
    outputCode: CoreString,
    exportsKind: ExportsKind,
  ): void {
    // atomically write to a tmpfile and then move it to the final destination
    const tmpnameBuf = pinned(pathBufferPoolGet());
    try {
      const tmpfilename = viaResolverError(() => FileSystem.tmpname(extension(destinationPath), tmpnameBuf.buf, inputHash));
      const outputBytes = outputCode.byteSlice();
      // First we open the tmpfile, to avoid any other work in the event of failure.
      const tmpfile = viaSysError(() => Tmpfile.create(destinationDir, tmpfilename));
      let x2Lives = true;
      try {
        const metadataBuf = zeros(102);
        const moduleType = exportsKind === ExportsKind.Cjs ? ModuleType.Cjs : ModuleType.Esm;
        const outputEncoding = outputCode.isUtf16() ? ENCODING_UTF16 : outputCode.isUtf8() ? ENCODING_UTF8 : ENCODING_LATIN1;
        const sourcemapByteLength = u64(sourcemap.length);
        const outputByteOffset = u64(METADATA_SIZE);
        const outputByteLength = u64(outputBytes.length);
        const sourcemapByteOffset = u64(METADATA_SIZE + outputBytes.length);
        const esmRecordByteOffset = u64(METADATA_SIZE + outputBytes.length + sourcemap.length);
        const esmRecordByteLength = u64(esmRecord.length);
        const metadata = pinned(
          new Metadata(
            /* cacheVersion */ EXPECTED_VERSION,
            outputEncoding,
            moduleType,
            featuresHash,
            inputByteLength,
            inputHash,
            outputByteOffset,
            outputByteLength,
            /* outputHash */ 0n,
            sourcemapByteOffset,
            sourcemapByteLength,
            /* sourcemapHash */ 0n,
            esmRecordByteOffset,
            esmRecordByteLength,
            /* esmRecordHash */ 0n,
          ),
        );
        metadata.outputHash = hash(outputBytes);
        metadata.sourcemapHash = hash(sourcemap);
        if (esmRecord.length !== 0) metadata.esmRecordHash = hash(esmRecord);
        const metadataStream = FixedBufferStream.newMut(metadataBuf);
        metadata.encode(metadataStream);
        const metadataBytes = metadataBuf.subarray(0, metadataStream.pos);
        const bytes = metadataBytes;
        let vecsBuf: [Bytes, Bytes, Bytes, Bytes] = [bytes, bytes, bytes, bytes];
        let vecsI: usize = 1;
        for (const part of [outputBytes, sourcemap, esmRecord] as const) {
          if (part.length !== 0) {
            vecsBuf = with4(vecsBuf, vecsI, part);
            vecsI++;
          }
        }
        const vecs = subarray([vecsBuf[0], vecsBuf[1], vecsBuf[2], vecsBuf[3]], 0, vecsI);
        let position: i64 = 0n;
        const fileLen = METADATA_SIZE + outputBytes.length + sourcemap.length + esmRecord.length;
        const endPosition = i64(fileLen);
        let result: true | ThrownErrorError;
        try {
          preallocateFile(borrow(tmpfile.file.value).handle, 0n, endPosition);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          result = e;
        }
        while (position < endPosition) {
          let written: usize;
          try {
            written = pwritev(borrow(tmpfile.file.value).handle, vecs, position);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownJscErrorError(errorFromSysErrorError(e.error));
          }
          if (written === 0) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.WriteFailed });
          position = wrapI64(position + i64(written));
        }
        const baseLen = basename(destinationPath).length;
        const base = zStrSubstring(destinationPath, zStrLen(destinationPath) - baseLen);
        try {
          try {
            x2Lives = false;
            tmpfile.finish(base);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorErrorAndTmpfileZStrFd)) throw e;
            const f = (given: [Pinned<SysErrorError>, Tmpfile<Bytes, Fd>]): Pinned<SysErrorError> => {
              const err = given[0];
              try {
                return err;
              } finally {
                dropTmpfileZStrFd(given[1]);
              }
            };
            throw new ThrownSysErrorError(f(e.error));
          }
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownJscErrorError(errorFromSysErrorError(e.error));
        }
        return;
      } finally {
        if (x2Lives) dropTmpfileZStrFd(tmpfile);
      }
    } finally {
      tmpnameBuf.drop();
    }
  }

  load(this: Pinned<Entry>, file: Pinned<File>, statSize: u64): void {
    const required = saturatingAddU64(
      saturatingAddU64(saturatingAddU64(u64(METADATA_SIZE), this.metadata.outputByteLength), this.metadata.sourcemapByteLength),
      this.metadata.esmRecordByteLength,
    );
    if (statSize < required) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.MissingData });
    let string2: CoreString;
    if (this.metadata.outputByteLength === 0n) {
      string2 = CoreString.EMPTY();
    } else if (this.metadata.outputEncoding === ENCODING_UTF8) {
      // PERF: a per-call arena (`output_code_allocator`) here
      // would let the ~1.2 MB scratch buffer
      // be bump-freed with the parse arena. Instead this
      // `preadBox`'s into a `Box<[u8]>`
      // on the worker thread's mimalloc heap, which — even after
      // the consumer's `String.cloneUtf8` + drop — leaves the
      // segment resident in that thread heap (build/create-vue
      // bench regression).
      //
      // Instead, pread straight into a WTF-allocated Latin-1
      // buffer (`WTF::StringImpl.tryCreateUninitialized` →
      // bmalloc, not the worker mimalloc heap). Transpiler
      // output is overwhelmingly pure ASCII, in which case the
      // buffer *is* the final `BunString` and we skip the
      // 1.2 MB `cloneUtf8` memcpy the consumer used to do at
      // RuntimeTranspilerStore.rs / jsc_hooks.rs. Only if the
      // bytes contain non-ASCII UTF-8 do we fall back to
      // `cloneUtf8` (transcode → UTF-16) and deref the scratch.
      const len = usizeOf(this.metadata.outputByteLength);
      const [scratch, bytes] = createUninitializedLatin1(len);
      // `(dead, &mut [])` on WTF allocation failure; `len > 0`
      // (handled above), so an empty slice means OOM.
      if (bytes.length === 0) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.Alloc });
      const readBytes: usize = viaSysError(() => file.preadAll(bytes, this.metadata.outputByteOffset));
      if (u64(readBytes) !== this.metadata.outputByteLength) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.MissingData });
      if (this.metadata.outputHash !== 0n && hash(bytes) !== this.metadata.outputHash) {
        throw new ThrownJscErrorError({ kind: JscErrorErrorKind.InvalidHash });
      }
      if (isAllAscii(bytes)) {
        // Fast path: ASCII ⊂ Latin-1, so `scratch` is already
        // the correct `BunString`.
        string2 = scratch;
      } else {
        // Rare path: real multi-byte UTF-8. Transcode into a
        // fresh WTF string; the Latin-1 scratch drops.
        string2 = cloneUtf8(bytes);
      }
    } else if (this.metadata.outputEncoding === ENCODING_LATIN1) {
      const len = usizeOf(this.metadata.outputByteLength);
      const [latin12, bytes] = createUninitializedLatin1(len);
      // `createUninitializedLatin1` returns `(dead, &mut [])` on
      // WTF allocation failure; `len > 0` here (handled above), so
      // an empty slice means OOM.
      if (bytes.length === 0) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.Alloc });
      const readBytes: usize = viaSysError(() => file.preadAll(bytes, this.metadata.outputByteOffset));
      if (u64(readBytes) !== this.metadata.outputByteLength) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.MissingData });
      if (this.metadata.outputHash !== 0n && hash(bytes) !== this.metadata.outputHash) {
        throw new ThrownJscErrorError({ kind: JscErrorErrorKind.InvalidHash });
      }
      string2 = latin12;
    } else if (this.metadata.outputEncoding === ENCODING_UTF16) {
      const charLen = usizeOf(this.metadata.outputByteLength / 2n);
      const [string_, chars] = createUninitializedUtf16(charLen);
      // See LATIN1 branch above — empty slice for nonzero `charLen`
      // signals WTF allocation failure.
      if (chars.length === 0) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.Alloc });
      const bytes = pinned(Buf.filled(2 * charLen, 0));
      const readBytes: usize = viaSysError(() => file.preadAll(bytes.bytes(), this.metadata.outputByteOffset));
      const count = Math.trunc(bytes.length / 2);
      const count2 = Math.min(chars.length, count);
      for (let i = 0; i < count2; i++) {
        const pair = bytes.room.subarray(i * 2, i * 2 + 2);
        chars[i] = load16(pair, 0);
      }
      if (u64(readBytes) !== this.metadata.outputByteLength) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.MissingData });
      if (this.metadata.outputHash !== 0n) {
        if (
          hash(
            storedAll(string_.utf16(), 2, (bytes, to, at) => {
              store16(to, at, load16(to, at) | bytes);
            }),
          ) !== this.metadata.outputHash
        ) {
          throw new ThrownJscErrorError({ kind: JscErrorErrorKind.InvalidHash });
        }
      }
      string2 = string_;
    } else {
      unreachable();
    }
    this.outputCode.become(string2);
    if (this.metadata.sourcemapByteLength > 0n) {
      const sourcemap = preadBox(file, usizeOf(this.metadata.sourcemapByteLength), this.metadata.sourcemapByteOffset);
      if (InternalSourceMap.new(sourcemap) === null) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.InvalidSourceMap });
      this.sourcemap = sourcemap;
    } else {
      // Without a sourcemap, a cache hit would produce unmapped stack traces for this module.
      throw new ThrownJscErrorError({ kind: JscErrorErrorKind.InvalidSourceMap });
    }
    if (this.metadata.esmRecordByteLength > 0n) {
      const esmRecord = preadBox(file, usizeOf(this.metadata.esmRecordByteLength), this.metadata.esmRecordByteOffset);
      if (this.metadata.esmRecordHash !== 0n) {
        if (hash(esmRecord) !== this.metadata.esmRecordHash) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.InvalidHash });
      }
      this.esmRecord = esmRecord;
    }
  }
}

export class RuntimeTranspilerCache implements Value {
  constructor(
    public key: Key,
    /** `null` if the output is not to be saved. */
    public parsed: ParsedForCache | null,
    public entry: Pinned<Entry> | null,
  ) {}

  static default(): Pinned<RuntimeTranspilerCache> {
    return new RuntimeTranspilerCache(Key.default(), null, null);
  }

  static getCacheFilePath(inputHash: u64): Pinned<GenericPath<Pinned<HeapBackend>>> {
    if (IS_DISABLED[0]) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.CacheDisabled });
    const hex = zeros(16);
    bytesToHexLower(bytesOf64(inputHash), hex);
    const localkey = CACHE_DIR();
    const f = (dir: Aim<Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined>): Pinned<GenericPath<Pinned<HeapBackend>>> | null => {
      if (aimed<Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined>(dir) === undefined) {
        aim<Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined>(dir, undefined);
        aim<Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined>(dir, RuntimeTranspilerCache.findCacheDir());
      }
      const dir2 = defined(aimed<Pinned<GenericPath<Pinned<HeapBackend>>> | null | undefined>(dir));
      if (dir2 === null) return null;
      const path = pinned(GenericPath.fromU8(dir2.asSlice()));
      path.push(hex);
      path.extendFromSlice(SUFFIX);
      return orNull(() => path.checkLen(), ThrownNameTooLong);
    };
    const path = f(new ToValueOfLocalKeyOnceCellOptionGenericPathHeapBackendU8StyleFalse(localkey));
    if (path === null) {
      IS_DISABLED[0] = true;
      throw new ThrownJscErrorError({ kind: JscErrorErrorKind.CacheDisabled });
    }
    return path;
  }

  /** `null` disables the cache. */
  static findCacheDir(): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
    if (RuntimeTranspilerCache.isDisabledByEnv()) return null;
    const dir = BUN_RUNTIME_TRANSPILER_CACHE_PATH.get();
    if (dir !== null) return GenericPath.fromU8(dir);
    const top = FileSystem.get().topLevelDir();
    const below = (dir: Bytes, subdir: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> =>
      GenericPath.resolve([top, cowDeref_U8s(fromPortableRooted(dir)), subdir]);
    const dir2 = XDG_CACHE_HOME.get();
    if (dir2 !== null) return below(dir2, letters("bun/@t@"));
    // macOS uses ~/Library/Caches, not the install cache.
    const cacheSubdir = letters(".bun/install/cache/@t@");
    const bytes = HOME.get();
    if (bytes === null) return null;
    return below(bytes, cacheSubdir);
  }

  static fromFile(inputHash: u64, featureHashes: Lasting<u64[]>, inputStatSize: u64): Pinned<Entry> {
    const self = RuntimeTranspilerCache.getCacheFilePath(inputHash);
    return RuntimeTranspilerCache.fromFileWithCacheFilePath(self.asSlice(), inputHash, featureHashes, inputStatSize);
  }

  static fromFileWithCacheFilePath(cacheFilePath: Bytes, inputHash: u64, featureHashes: Lasting<u64[]>, inputStatSize: u64): Pinned<Entry> {
    const metadataBytesBuf = zeros(102);
    // NONBLOCK: a FIFO must not block the open.
    const cacheFd: Fd = viaSysError(() => open(cacheFilePath, RDONLY | NONBLOCK, 0));
    const file = pinned(File.fromFd(cacheFd));
    try {
      // On any error, delete the cache file.
      const cacheFile = RemoveOnDrop.new<Bytes, Fd, false>(fdCwd(), cacheFilePath, false);
      let cacheFileLives = true;
      try {
        const stat2: Pinned<Stat> = viaSysError(() => file.stat());
        if (!ISREG(stat2.stMode)) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.NotARegularFile });
        if (!(stat2.stSize >= 0n)) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.MissingData });
        const statSize = wrapU64(stat2.stSize);
        const metadataBytes: usize = viaSysError(() => file.preadAll(metadataBytesBuf, 0n));
        const reader = FixedBufferStream.new(metadataBytesBuf.subarray(0, metadataBytes));
        const entry = Entry.default();
        entry.metadata.decode(reader);
        if (entry.metadata.inputHash !== inputHash || entry.metadata.inputByteLength !== inputStatSize) {
          // delete the cache in this case
          throw new ThrownJscErrorError({ kind: JscErrorErrorKind.InvalidInputHash });
        }
        const featuresHash = entry.metadata.featuresHash;
        if (!(featuresHash === featureHashes[0] || featuresHash === featureHashes[1] || featuresHash === featureHashes[2])) {
          // delete the cache in this case
          throw new ThrownJscErrorError({ kind: JscErrorErrorKind.MismatchedFeatureHash });
        }
        entry.load(file, statSize);
        cacheFileLives = false;
        cacheFile.keep(ownDrop_4);
        return entry;
      } finally {
        if (cacheFileLives) cacheFile.drop_4();
      }
    } finally {
      file.drop();
    }
  }

  static toFile(
    inputByteLength: u64,
    inputHash: u64,
    featuresHash: u64,
    sourcemap: Bytes,
    esmRecord: Bytes,
    sourceCode: CoreString,
    exportsKind: ExportsKind,
  ): void {
    const cacheFilePath = RuntimeTranspilerCache.getCacheFilePath(inputHash);
    const dirname = cacheFilePath.dirname();
    let cacheDir: Pinned<File> | null;
    if (dirname !== null) {
      let kept: Pinned<Dir> | null = null;
      let dir: Pinned<Dir>;
      try {
        try {
          const made = Dir.cwd();
          kept = made;
          dir = made.makeOpenPath(dirname, OpenDirOptions.default());
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          throw new ThrownJscErrorError(errorFromSysErrorError(e.error));
        }
      } finally {
        if (kept !== null) kept.drop();
      }
      cacheDir = File.fromFd(dir.intoRaw());
    } else {
      cacheDir = null;
    }
    try {
      Entry.save(
        cacheDir !== null ? cacheDir.handle : fdCwd(),
        cacheFilePath.asSlice(),
        inputByteLength,
        inputHash,
        featuresHash,
        sourcemap,
        esmRecord,
        sourceCode,
        exportsKind,
      );
      return;
    } finally {
      if (cacheDir !== null) cacheDir.drop();
    }
  }

  static isDisabled(): boolean {
    return IS_DISABLED[0];
  }

  static isDisabledByEnv(): boolean {
    "use inline";
    const bytes = BUN_RUNTIME_TRANSPILER_CACHE_PATH.get();
    return bytes !== null && (bytes.length === 0 || isText(bytes, "0"));
  }

  /** `false` on a miss. */
  importsVitest(this: Pinned<RuntimeTranspilerCache>): boolean {
    "use inline";
    const entry = this.entry;
    return entry !== null && entry.metadata.featuresHash === this.key.vitestFeaturesHash;
  }

  put(
    this: Pinned<RuntimeTranspilerCache>,
    outputCode: Bytes,
    sourcemap: Bytes,
    moduleInfo: Pinned<ModuleInfo> | null,
  ): true | ThrownJsPrinterErrorError {
    const parsed = this.parsed;
    if (parsed === null) return true;
    // `Entry.load` rejects an entry with no sourcemap.
    if (RuntimeTranspilerCache.isDisabled() || sourcemap.length === 0) return true;
    const esmRecord = pinned(new Buf());
    if (moduleInfo !== null) {
      if (moduleInfo.asDeserialized().serialize(esmRecord) === null) {
        return new ThrownJsPrinterErrorError({ kind: JsPrinterErrorErrorKind.WriteFailed });
      }
    }
    const result = failureOf(
      () =>
        RuntimeTranspilerCache.toFile(
          this.key.inputByteLength,
          this.key.inputHash,
          parsed.importsVitest ? this.key.vitestFeaturesHash : parsed.usesTestApi ? this.key.testFeaturesHash : this.key.featuresHash,
          sourcemap,
          esmRecord.bytes(),
          stringViewAscii(outputCode),
          parsed.exportsKind,
        ),
      ThrownJscErrorError,
    );
    if (result instanceof ThrownJscErrorError) {
    }
    return true;
  }

  miss(this: Pinned<RuntimeTranspilerCache>): CacheLookup {
    "use inline";
    this.parsed = new ParsedForCache(ExportsKind.None, false, false);
    return { kind: CacheLookupKind.Miss, value: new ToParsedOfRuntimeTranspilerCache(this) };
  }
}

class Key implements Value {
  constructor(
    readonly inputHash: u64,
    readonly inputByteLength: u64,
    /** For a file that transpiles the same with and without `bun test`. */
    readonly featuresHash: u64,
    /** For a file with `usesTestApi`. Also hashes the parser features `bun test` sets. */
    readonly testFeaturesHash: u64,
    /** For a file with `importsVitest`. */
    readonly vitestFeaturesHash: u64,
  ) {}

  static default(): Key {
    return new Key(
      /* inputHash */ 0n,
      /* inputByteLength */ 0n,
      /* featuresHash */ 0n,
      /* testFeaturesHash */ 0n,
      /* vitestFeaturesHash */ 0n,
    );
  }
}

function hash(bytes: Bytes): u64 {
  return wyhash(SEED, bytes);
}

/** Reads `len` bytes at `offset`, or returns `MissingData` on a short read. */
function preadBox(file: Pinned<File>, len: usize, offset: u64): Bytes {
  const buf = pinned(new Buf(len));
  viaSysError(() => appendWith_U8ResultUsizeSysErrorErrorFn(buf, len, spare => file.preadAllBuf(spare, offset)));
  if (buf.length !== len) throw new ThrownJscErrorError({ kind: JscErrorErrorKind.MissingData });
  return buf.bytes();
}

const SUFFIX: Bytes = ((): Bytes => {
  if (IS_MAC) return letters(".debug.pile");
  return letters(".pile");
})();

function runtimeTranspilerCacheGet(
  self: Pinned<RuntimeTranspilerCache>,
  source: Pinned<Source>,
  parserOptions: Pinned<Options>,
  usedJsx: boolean,
): CacheLookup {
  "use alone";
  if (!RUNTIME_TRANSPILER_CACHE) return { kind: CacheLookupKind.Skipped };
  // The React Compiler costs several times more than the rest of transpiling, even for a small file.
  if (cowDeref_U8s(source.contents).length < MINIMUM_CACHE_SIZE && !parserOptions.runsReactCompiler()) {
    return { kind: CacheLookupKind.Skipped };
  }
  if (IS_DISABLED[0]) return { kind: CacheLookupKind.Skipped };
  // `bun_paths::fs::Path<'static>` is the trimmed TYPE_ONLY mirror and
  // doesn't carry `isFile()`; inline the same check the resolver
  // `Path.isFile` performs (`namespace == "" || namespace == "file"`).
  if (!(source.path.namespace.length === 0 || isText(source.path.namespace, "file"))) return { kind: CacheLookupKind.Skipped };
  // The hash names the file. `bun lint` and `bun run` would take turns to overwrite it.
  const features = parserOptions.features;
  const defersMore = features.defersRequires && hasReactCompiler(source.path.text);
  const variant: u64 = u64(bitOf(features.listsLoads)) + u64(bitOf(defersMore));
  const inputHash = wrapU64(hash(cowDeref_U8s(source.contents)) + variant);
  const featuresHasher = Wyhash.init(SEED);
  parserOptions.hashForRuntimeTranspiler(featuresHasher, usedJsx);
  const featuresHash = featuresHasher.final();
  parserOptions.hashTestFeaturesForRuntimeTranspiler(featuresHasher);
  const testFeaturesHash = featuresHasher.final();
  featuresHasher.update(letters("vitest"));
  const vitestFeaturesHash = featuresHasher.final();
  self.key = new Key(inputHash, u64(cowDeref_U8s(source.contents).length), featuresHash, testFeaturesHash, vitestFeaturesHash);
  const result = caught(
    () =>
      RuntimeTranspilerCache.fromFile(
        inputHash,
        [featuresHash, testFeaturesHash, vitestFeaturesHash],
        u64(cowDeref_U8s(source.contents).length),
      ),
    ThrownJscErrorError,
  );
  if (result instanceof ThrownJscErrorError) return self.miss();
  self.entry = result;
  let was: usize = TRANSPILER_CACHE[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(TRANSPILER_CACHE, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
  return { kind: CacheLookupKind.Hit };
}

export const IS_DISABLED: Lasting<boolean[]> = only<boolean>(false);
