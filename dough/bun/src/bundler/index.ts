"use on demand";
"use among threads";
import { Buf, bytesOf64, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, isSame, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { displayed } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { type Aim, aim, givenUp } from "../../rust/pointers.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { int, letters, u64 } from "dough";
import {
  DevServer,
  bunDispatchDevServerHandleBakeAssetHash,
  bunDispatchDevServerHandleBakeBarrelNeededExports,
  bunDispatchDevServerHandleBakeCurrentBundleStartData,
  bunDispatchDevServerHandleBakeFinalizeBundle,
  bunDispatchDevServerHandleBakeHandleParseTaskFailure,
  bunDispatchDevServerHandleBakeIsFileCached,
  bunDispatchDevServerHandleBakeLogForResolutionFailures,
  bunDispatchDevServerHandleBakePutOrOverwriteAsset,
  bunDispatchDevServerHandleBakeRegisterBarrelExport,
  bunDispatchDevServerHandleBakeRegisterBarrelWithDeferrals,
  bunDispatchDevServerHandleBakeTrackResolutionFailure,
} from "../ahead.ts";
import { Identifier as AstBIdentifier } from "../ast/b.ts";
import { Binding } from "../ast/binding.ts";
import { Arrow, Call, CallKind, CallUnwrap, EString, New } from "../ast/e.ts";
import { identifierIntoDataStore } from "../ast/expr.ts";
import { Decl, FnBody } from "../ast/g.ts";
import { FLAGS_WAS_ORIGINALLY_BARE_IMPORT, type ImportRecord } from "../ast/import-record.ts";
import { ImportKind, LOC_EMPTY, Log, Source } from "../ast/index.ts";
import { FromFrom as LoaderFromFrom, Loader, SideEffects } from "../ast/loader.ts";
import { LocRef, type NamedExport, StmtOrExprKind } from "../ast/nodes.ts";
import { ExportDefault, Import, Kind as AstSKind, Local, LocalOrigin, Throw } from "../ast/s.ts";
import { Kind as AstSymbolKind } from "../ast/symbol.ts";
import { Target } from "../ast/target.ts";
import { UseDirective } from "../ast/use-directive.ts";
import { encodeUrlSafe } from "../base64/index.ts";
import { ArenaString } from "../bun-alloc/mimalloc-arena.ts";
import { take } from "../bun-core/global.ts";
import { genericIndexGet, genericIndexOptionalUnwrap, vecWriteAll } from "../bun-core/util.ts";
import type { PluginWaiter } from "./aot/plugins.ts";
import { AstBuilder } from "./ast-builder.ts";
import type { BundleV2, CacheKind, DevServerInput, DevServerOutput, Graph } from "./bundle-v2.ts";
import { type Chunk, ContentKind, QueryKind, UniqueKey, contentLoader, entryPointEntryPointId, entryPointIsEntryPoint } from "./chunk.ts";
import { type BundlerErrorError, ErrorKind, ThrownBundlerErrorError, errorFromJsPrinterErrorError, viaError } from "./error.ts";
import { multiArrayListItemsSource } from "./graph.ts";
import { HTMLScanner, TagHandler } from "./htmlscanner.ts";
import { type LinkerGraph, multiArrayListItemsEntryBits } from "./linker-graph.ts";
import { compileModeIsExecutable, loaderToMimeType } from "./options.ts";
import type { OutputFile } from "./output-file.ts";
import { type ParseTask, Result, type ResultValue, ResultValueKind, Success } from "./parse-task.ts";
import { Worker } from "./thread-pool.ts";
import { type EntryRef, type StringArrayHashMap, StringHashMap } from "../collections/array-hash-map.ts";
import { type AutoBitSet, autoBitSetHasIntersection, autoBitSetInitEmpty, autoBitSetIsSet, autoBitSetSet } from "../collections/bit-set.ts";
import type { GetOrPutResult } from "../collections/index.ts";
import { vecFromSlice, vecFromSlice_Decl } from "../collections/vec-ext.ts";
import { atomicU32Default } from "../common/answers.ts";
import { OfBytes2, OfBytes3 } from "../common/manuals.ts";
import { dropStringHashMapPathToSourceIndexMapTableBoxParseTask } from "../common/members.ts";
import { ownIntoDataStore, ownWriteAll } from "../common/traits.ts";
import type { DiscardingWriter } from "../io/write.ts";
import { ThrownJsPrinterErrorError } from "../js-printer/error.ts";
import { writeJsonString, writePreQuotedString } from "../js-printer/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { allocSliceCopy, allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { postResult } from "../model/bundler/parse-task/parse-worker.ts";
import type { Element } from "../model/lol-html/rewritable-units/element.ts";
import { ElementContentHandlers } from "../model/lol-html/rewriter/settings.ts";
import { ThrownSelectorError } from "../model/lol-html/selectors-vm/error.ts";
import { type Compound, selectorFromStr } from "../model/lol-html/selectors-vm/parser.ts";
import { type Path, hasLeadingSep, hasTrailingSep, isFileNamespace, withoutLeadingDotSlash } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { aliasableBoxAsPtr, parentRefGet } from "../ptr/index.ts";
import { EXTERNAL_FREE_FUNCTION_NONE, FileSystem } from "../resolver/index.ts";
import type { Task } from "../threading/thread-pool.ts";
import { hash } from "../wyhash/index.ts";

export class DeferredBatchTask implements Value {
  constructor(
    /** Notified instead of the bundle's loop. `aot::plugins` sets it for each hop: its bundle ticks no loop. */
    public waiter: Gc<Ref<PluginWaiter>> | null,
  ) {}

  static default(): DeferredBatchTask {
    return new DeferredBatchTask(null);
  }
}

export type InputFileFlags = u8;

/** `'a` is the bundle's, as for `parseTask::ParseTask`. */
export class ServerComponentParseTask {
  constructor(
    readonly task: Inline<Pinned<Task>>,
    readonly data: Data,
    readonly ctx: BundleV2 | null,
    readonly source: Inline<Pinned<Source>>,
  ) {}
}

/** The modules of one namespace. */
export class Table<V, U extends { eq(self: Bytes, other: Bytes): boolean; borrow(nameKey: Bytes): Bytes }> implements Value {
  constructor(
    readonly byPath: Inline<Pinned<StringHashMap<V, Vec<V>, U>>>,
    /** The `Some(loader)` keys: a `with { type }` import of a file under another loader. Rare. */
    public byLoader: Lasting<Pinned<StringHashMap<V, Vec<V>, U>>[]> | null,
  ) {}

  moved(): Table<V, U> {
    return new Table<V, U>(this.byPath.moved(), this.byLoader);
  }

  become(this: Pinned<Table<V, U>>, other: Table<V, U>): void {
    this.byPath.become(other.byPath);
    this.byLoader = other.byLoader;
  }

  static default<V, OfK extends { eq(self: Bytes, other: Bytes): boolean; borrow(nameKey: Bytes): Bytes }>(
    ofK: OfK,
  ): Pinned<Table<V, OfK>> {
    return Table.default2(ofK);
  }

  static default2<V, OfK extends { eq(self: Bytes, other: Bytes): boolean; borrow(nameKey: Bytes): Bytes }>(ofK: OfK): Table<V, OfK> {
    return new Table<V, OfK>(StringHashMap.default2(ofK), null);
  }

  map<OfK extends { eq(self: Bytes, other: Bytes): boolean; borrow(nameKey: Bytes): Bytes }>(
    this: Pinned<Table<V, OfK>>,
    keyLoader: Loader | null,
    ofK: OfK,
  ): Pinned<StringHashMap<V, Vec<V>, OfK>> {
    if (keyLoader === null) return this.byPath;
    if (this.byLoader === null) {
      const default2 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default22 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default23 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default24 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default25 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default26 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default27 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default28 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default29 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default210 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default211 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default212 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default213 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default214 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default215 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default216 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default217 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default218 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default219 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default220 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default221 = pinned(StringHashMap.default2<V, OfK>(ofK));
      const default222 = pinned(StringHashMap.default2<V, OfK>(ofK));
      this.byLoader = [
        default2,
        default22,
        default23,
        default24,
        default25,
        default26,
        default27,
        default28,
        default29,
        default210,
        default211,
        default212,
        default213,
        default214,
        default215,
        default216,
        default217,
        default218,
        default219,
        default220,
        default221,
        default222,
        pinned(StringHashMap.default2<V, OfK>(ofK)),
      ];
    }
    return this.byLoader[keyLoader];
  }

  get(this: Pinned<Table<u32, U>>, text: Bytes, keyLoader: Loader | null): u32 | null {
    if (keyLoader === null) return this.byPath.inner.get(text);
    const byLoader = this.byLoader;
    if (byLoader === null) return null;
    return byLoader[keyLoader].inner.get(text);
  }

  getOrPut(this: Pinned<Table<u32, typeof OfBytes3>>, text: Bytes, keyLoader: Loader | null): GetOrPutResult<u32, Aim<u32>> {
    "use inline";
    // PERF: bun_collections::StringHashMap is keyed by `Box<[u8]>`, so we dupe here.
    // Revisit once StringHashMap gains a borrowed-key variant.
    return this.map(keyLoader, OfBytes3).getOrPutVec<u32, 0>(text, atomicU32Default);
  }

  /** Forgets the modules of `text` under every key loader. */
  remove(this: Pinned<Table<V, typeof OfBytes3>>, text: Bytes): boolean {
    let removed = this.byPath.inner.remove(text) !== null;
    const byLoader = this.byLoader;
    if (byLoader !== null) {
      for (const map of byLoader) {
        const more = map.inner.remove(text) !== null;
        removed ||= more;
      }
    }
    return removed;
  }
}

export const enum DataKind {
  /**
   * Generate server-side code for a "use client" module. Given the
   * client ast, a "reference proxy" is created with identical exports.
   */
  ClientReferenceProxy,
  ClientEntryWrapper,
}
export type Data =
  | { readonly kind: DataKind.ClientReferenceProxy; readonly value: ReferenceProxy }
  | { readonly kind: DataKind.ClientEntryWrapper; readonly value: ClientEntryWrapper };

export class ReferenceProxy implements Value {
  constructor(
    readonly otherSource: Pinned<Source>,
    readonly namedExports: Pinned<StringArrayHashMap<NamedExport>>,
  ) {}
}

export const EXTENSION: string = ".jsc";
const MAGIC: Bytes = bytesOf("\u0000bun.jsc");
const FOOTER_LEN: usize = 8 + 8 + 8;

export function internalBitFlagsDefault(): u8 {
  return 0;
}

function writeEntryItem(writer: Pinned<Buf>, input: Bytes, path: Bytes, hash: u64, loader: Loader, kind: OutputKind): void {
  viaError(() => vecWriteAll(writer, letters("{")));
  if (input.length !== 0) {
    viaError(() => vecWriteAll(writer, letters('"input":')));
    const result = writeJsonString(input, writer);
    let e: ThrownJsPrinterErrorError;
    if (result instanceof ThrownJsPrinterErrorError) {
      e = result;
      throw new ThrownBundlerErrorError(errorFromJsPrinterErrorError(e.error));
    }
    viaError(() => vecWriteAll(writer, letters(",")));
  }
  viaError(() => vecWriteAll(writer, letters('"path":')));
  const result = writeJsonString(path, writer);
  let e: ThrownJsPrinterErrorError;
  if (result instanceof ThrownJsPrinterErrorError) {
    e = result;
    throw new ThrownBundlerErrorError(errorFromJsPrinterErrorError(e.error));
  }
  // strum is configured snake_case, so this prints the lowercase tag name.
  viaError(() => vecWriteAll(writer, letters(',"loader":"')));
  viaError(() => vecWriteAll(writer, bytesNear(LoaderFromFrom(loader))));
  viaError(() => vecWriteAll(writer, letters('","isEntry":')));
  viaError(() => vecWriteAll(writer, kind === OutputKind.EntryPoint ? letters("true") : letters("false")));
  viaError(() => vecWriteAll(writer, letters(',"headers":{')));
  if (hash > 0n) {
    const base64Buf = zeros(14);
    const n = encodeUrlSafe(base64Buf, bytesOf64(hash));
    const base64 = base64Buf.subarray(0, n);
    viaError(() => vecWriteAll(writer, letters('"etag":"')));
    viaError(() => vecWriteAll(writer, base64));
    viaError(() => vecWriteAll(writer, letters('",')));
  }
  // Valid mime types are valid headers, which do not need to be escaped in JSON.
  const mime = loaderToMimeType(loader, [path]);
  viaError(() => vecWriteAll(writer, letters('"content-type":"')));
  viaError(() => vecWriteAll(writer, cowDeref_U8s(mime.value)));
  viaError(() => vecWriteAll(writer, letters('"')));
  viaError(() => vecWriteAll(writer, letters("}}")));
}

class ClientEntryWrapper implements Value {
  constructor(readonly path: Bytes) {}
}

function bytecodeSidecarFooter(payload: Bytes): Bytes {
  "use inline";
  const out = zeros(24);
  out.set(bytesOf64(u64(payload.length)));
  out.set(bytesOf64(hash(payload)), 8);
  out.set(MAGIC, 16);
  return kept(out);
}

export function frame(payload: Bytes): Bytes {
  const footer = bytecodeSidecarFooter(payload);
  const bytes = pinned(Buf.of(payload));
  bytes.reserveExactly(FOOTER_LEN);
  bytes.add(footer);
  return bytes.bytes();
}

/**
 * Raw thread-pool callback. Takes the `ServerComponentParseTask` back from the
 * intrusive `task` field and dispatches the parse, then posts the result back
 * to the owning event loop.
 */
export function taskCallbackWrap(threadPoolTask: Pinned<Task> | null): void {
  "use alone";
  const task = take(threadPoolTask!.owner as ServerComponentParseTask);
  // `ctx` is a `ParentRef` BACKREF to the owning BundleV2 (set at enqueue).
  const ctx = task.ctx!;
  using worker = pinned(Worker.get(parentRefGet(ctx)));
  const log = Log.new();
  aliasableBoxAsPtr();
  // Only possible error is OOM; abort like `bun.outOfMemory()`.
  const success = pinned(taskCallback(task, log));
  const value: ResultValue = { kind: ResultValueKind.Success, value: success };
  // Its exports can be in the bundle's heap, which can go once the result is posted.
  // `ctx` already a `ParentRef<BundleV2>` with write provenance
  // (constructed from `NonNull.from(&mut self)` in `bundle_v2.rs`).
  // Placeholder; consumer overwrites before read.
  postResult(
    pinned(new Result(ctx, value, /* fileToWatch */ null, /* headersToWatch */ new Vec<Pinned<Buf>>(), EXTERNAL_FREE_FUNCTION_NONE)),
  );
}

/** Returns the length of the JSC payload at the start of `file`, or `null` if the footer is invalid. */
export function payloadLen(file: Bytes): usize | null {
  if (file.length < FOOTER_LEN) return null;
  const at = file.length - FOOTER_LEN;
  const payload = file.subarray(0, at);
  const tail = file.subarray(at);
  if (
    payload.length === 0 ||
    !isSame(tail.subarray(16), MAGIC) ||
    !isSame(tail.subarray(0, 8), bytesOf64(u64(payload.length))) ||
    !isSame(tail.subarray(8, 16), bytesOf64(hash(payload)))
  )
    return null;
  return payload.length;
}

/** The two halves of `prefix` + `suffix`, without a doubled separator or a `./` between them. */
export function cheapPrefixNormalizer(prefix: Bytes, suffix: Bytes): [Bytes, Bytes] {
  if (prefix.length === 0) {
    const suffix2 = withoutLeadingDotSlash(suffix);
    return [startsWithText(suffix2, "../") ? NOTHING : letters("./"), suffix2];
  }
  if (hasTrailingSep(prefix) && hasLeadingSep(suffix)) return [prefix, suffix.subarray(1)];
  return [prefix, withoutLeadingDotSlash(suffix)];
}

export function writeEscapedJson(
  index: u32,
  bundle: BundleV2,
  linkerGraph: Pinned<LinkerGraph>,
  chunks: Lasting<Pinned<Chunk>[]>,
  writer: Pinned<DiscardingWriter>,
): void {
  const bytes = pinned(new Buf());
  write(index, bundle, linkerGraph, chunks, bytes);
  const result = writePreQuotedString(bytes.bytes(), writer, ownWriteAll);
  let e: ThrownJsPrinterErrorError;
  if (result instanceof ThrownJsPrinterErrorError) {
    e = result;
    throw new ThrownBundlerErrorError(errorFromJsPrinterErrorError(e.error));
  }
}

export function writeEscapedJson_VecU8(
  index: u32,
  bundle: BundleV2,
  linkerGraph: Pinned<LinkerGraph>,
  chunks: Lasting<Pinned<Chunk>[]>,
  writer: Pinned<Buf>,
): void {
  const bytes = pinned(new Buf());
  write(index, bundle, linkerGraph, chunks, bytes);
  const result = writePreQuotedString(bytes.bytes(), writer, vecWriteAll);
  let e: ThrownJsPrinterErrorError;
  if (result instanceof ThrownJsPrinterErrorError) {
    e = result;
    throw new ThrownBundlerErrorError(errorFromJsPrinterErrorError(e.error));
  }
}

/**
 * A module is its namespace, its resolved path, and a key loader: `null` for the loader the path gets by default.
 * The functions that take `text` are for files.
 */
export class ModuleMap<V, U extends { eq(self: Bytes, other: Bytes): boolean; borrow(nameKey: Bytes): Bytes }> implements Value {
  constructor(
    readonly files: Inline<Pinned<Table<V, U>>>,
    /** Every namespace but `file`. Only plugins and a few virtual modules fill it, and a lookup does not allocate. */
    public namespaces: Pinned<StringHashMap<Pinned<Table<V, U>>, Vec<Pinned<Table<V, U>>>, U>> | null,
  ) {}

  moved(): ModuleMap<V, U> {
    return new ModuleMap<V, U>(this.files.moved(), this.namespaces);
  }

  become(this: Pinned<ModuleMap<V, U>>, other: ModuleMap<V, U>): void {
    this.files.become(other.files);
    this.namespaces = other.namespaces;
  }

  static default<V, OfK extends { eq(self: Bytes, other: Bytes): boolean; borrow(nameKey: Bytes): Bytes }>(ofK: OfK): ModuleMap<V, OfK> {
    return new ModuleMap<V, OfK>(Table.default2(ofK), null);
  }

  tableMut(this: Pinned<ModuleMap<ParseTask, typeof OfBytes2>>, namespace: Bytes): Pinned<Table<ParseTask, typeof OfBytes2>> {
    if (isFileNamespace(namespace)) return this.files;
    if (this.namespaces === null) this.namespaces = StringHashMap.default2(OfBytes2);
    return this.namespaces.getOrPut_4(namespace).valuePtr;
  }

  tableMutU32(this: Pinned<ModuleMap<u32, typeof OfBytes3>>, namespace: Bytes): Pinned<Table<u32, typeof OfBytes3>> {
    if (isFileNamespace(namespace)) return this.files;
    if (this.namespaces === null) this.namespaces = StringHashMap.default2(OfBytes3);
    return this.namespaces.getOrPut<typeof OfBytes3>(namespace, pathToSourceIndexMapTableU32Default_Default).valuePtr;
  }

  entryRefKeyed(this: Pinned<ModuleMap<ParseTask, typeof OfBytes2>>, path: Pinned<Path>, keyLoader: Loader | null): EntryRef {
    "use inline";
    return this.tableMut(path.pathNamespace()).map(keyLoader, OfBytes2).entryRef(path.pathText());
  }

  clear(this: Pinned<ModuleMap<ParseTask, typeof OfBytes2>>): void {
    "use inline";
    this.files.byPath.inner.clear_2();
    this.files.byLoader = null;
    const old = this.namespaces;
    if (old !== null) dropStringHashMapPathToSourceIndexMapTableBoxParseTask(old);
    this.namespaces = null;
  }

  table(this: Pinned<ModuleMap<V, U>>, namespace: Bytes): Pinned<Table<V, U>> | null {
    if (isFileNamespace(namespace)) return this.files;
    const namespaces = this.namespaces;
    if (namespaces === null) return null;
    return namespaces.inner.get(namespace);
  }

  get(this: Pinned<ModuleMap<u32, U>>, text: Bytes): u32 | null {
    return this.files.get(text, null);
  }

  put(this: Pinned<ModuleMap<u32, typeof OfBytes3>>, text: Bytes, value: u32): void {
    "use inline";
    const getorputresult = this.files.getOrPut(text, null);
    aim<u32>(getorputresult.valuePtr, value);
  }

  /** Forgets the modules of `text` under every key loader. */
  remove(this: Pinned<ModuleMap<V, typeof OfBytes3>>, text: Bytes): boolean {
    return this.files.remove(text);
  }

  getPath(this: Pinned<ModuleMap<u32, U>>, path: Pinned<Path>): u32 | null {
    return this.getKeyed(path, null);
  }

  putPath(this: Pinned<ModuleMap<u32, typeof OfBytes3>>, path: Pinned<Path>, value: u32): void {
    this.putKeyed(path, null, value);
  }

  getOrPutPath(this: Pinned<ModuleMap<u32, typeof OfBytes3>>, path: Pinned<Path>): GetOrPutResult<u32, Aim<u32>> {
    return this.getOrPutKeyed(path, null);
  }

  removePath(this: Pinned<ModuleMap<V, typeof OfBytes3>>, path: Pinned<Path>): boolean {
    const namespace = path.pathNamespace();
    if (isFileNamespace(namespace)) return this.files.remove(path.pathText());
    const namespaces: Pinned<
      StringHashMap<Pinned<Table<V, typeof OfBytes3>>, Vec<Pinned<Table<V, typeof OfBytes3>>>, typeof OfBytes3>
    > | null = this.namespaces;
    const table = namespaces !== null ? namespaces.inner.getMut(namespace) : null;
    return table !== null && table.remove(path.pathText());
  }

  getKeyed(this: Pinned<ModuleMap<u32, U>>, path: Pinned<Path>, keyLoader: Loader | null): u32 | null {
    "use inline";
    const table = this.table(path.pathNamespace());
    if (table === null) return null;
    return table.get(path.pathText(), keyLoader);
  }

  putKeyed(this: Pinned<ModuleMap<u32, typeof OfBytes3>>, path: Pinned<Path>, keyLoader: Loader | null, value: u32): void {
    const getorputresult = this.getOrPutKeyed(path, keyLoader);
    aim<u32>(getorputresult.valuePtr, value);
  }

  getOrPutKeyed(
    this: Pinned<ModuleMap<u32, typeof OfBytes3>>,
    path: Pinned<Path>,
    keyLoader: Loader | null,
  ): GetOrPutResult<u32, Aim<u32>> {
    "use inline";
    return this.getOrPutKey(path.pathNamespace(), path.pathText(), keyLoader);
  }

  /** The parts of a key that `drain` gave. */
  getOrPutKey(
    this: Pinned<ModuleMap<u32, typeof OfBytes3>>,
    namespace: Bytes,
    text: Bytes,
    keyLoader: Loader | null,
  ): GetOrPutResult<u32, Aim<u32>> {
    "use inline";
    return this.tableMutU32(namespace).getOrPut(text, keyLoader);
  }
}

function taskCallback(task: ServerComponentParseTask, log: Log): Success {
  // `ctx` is a `ParentRef` BACKREF to the owning BundleV2; safe `Deref`.
  const taskCtx = task.ctx;
  const ctx = (taskCtx !== null ? parentRefGet(taskCtx) : null)!;
  // `Source` is not `Clone`; the original is consumed here.
  // Take it up-front so `ab`'s borrow of it ends
  // (via NLL) before we move it into `Success`.
  const source = pinned(task.source.moved());
  task.source.become(Source.default());
  const ab = pinned(AstBuilder.init(source, ctx.transpiler.options.hotModuleReloading));
  const data = task.data;
  if (data.kind === DataKind.ClientReferenceProxy) {
    const data2 = data.value;
    generateClientReferenceProxy(ctx, data2, ab);
  } else {
    const data2 = data.value;
    generateClientEntryWrapper(data2, ab);
  }
  // Server-side
  // Client-side,
  const target = task.data.kind === DataKind.ClientReferenceProxy ? ctx.transpiler.options.target : Target.Browser;
  const hmrApiRef = ab.hmrApiRef;
  const bundledAst = pinned(ab.toBundledAst(target));
  // `wrapperRef` is used to hold the HMR api ref.
  bundledAst.wrapperRef = hmrApiRef;
  const old = log.moved();
  log.become(Log.default2());
  return new Success(
    bundledAst.moved(),
    /* stylesheet */ null,
    source.moved(),
    /* log */ old,
    UseDirective.None,
    SideEffects.NoSideEffectsPureData,
    /* uniqueKeyForAdditionalFile */ NOTHING,
    /* contentHashForAdditionalFile */ 0n,
    Loader.Js,
    /* packageName */ NOTHING,
    /* clientCopyOptions */ null,
  );
}

/**
 * Simultaneous `&mut` view of every column. Returned by
 * [`split_mut`]($trait::split_mut); columns are physically
 * disjoint (SoA layout — each occupies a distinct
 * `[COLUMN_OFFSET_PER_CAP[i]*cap ..)` byte range in the single
 * backing allocation), so holding all of them mutably at once is
 * sound. This is the safe replacement for the `items_raw` +
 * per-site `unsafe { &mut * }` pattern.
 */
export class InputFileColumnsMut implements Value {
  constructor(
    public source: Lasting<Pinned<Source>[]>,
    readonly loader: Lasting<Loader[]>,
    readonly additionalFiles: Lasting<Pinned<Vec<AdditionalFile>>[]>,
    readonly uniqueKeyForAdditionalFile: Lasting<Bytes[]>,
    readonly contentHashForAdditionalFile: Lasting<u64[]>,
    readonly keyLoader: Lasting<(Loader | null)[]>,
  ) {}
}

function write(
  index: u32,
  bundle: BundleV2,
  linkerGraph: Pinned<LinkerGraph>,
  chunks: Lasting<Pinned<Chunk>[]>,
  writer: Pinned<Buf>,
): void {
  writeWithAssets(index, bundle, linkerGraph, chunks, linkerGraph.additionalOutputFiles.all(), writer);
}

export class InputFile implements Value {
  constructor(
    readonly source: Inline<Pinned<Source>>,
    readonly secondaryPath: Inline<Pinned<Buf>>,
    public loader: Loader,
    readonly sideEffects: SideEffects,
    readonly additionalFiles: Inline<Pinned<Vec<AdditionalFile>>>,
    readonly uniqueKeyForAdditionalFile: Bytes,
    readonly contentHashForAdditionalFile: u64,
    readonly flags: InputFileFlags,
    /** The loader part of this module's `PathToSourceIndexMap` key. See `ModuleMap`. */
    readonly keyLoader: Loader | null,
  ) {}
}

export function writeWithAssets(
  index: u32,
  bundle: BundleV2,
  linkerGraph: Pinned<LinkerGraph>,
  chunks: Lasting<Pinned<Chunk>[]>,
  assets: Lasting<Pinned<OutputFile>[]>,
  writer: Pinned<Buf>,
): void {
  const browserSourceIndex = linkerGraph.htmlSourceIndices.room[index];
  const serverSourceIndex = bundle.graph.htmlImports.room[index];
  const sources = multiArrayListItemsSource(bundle.graph.inputFiles);
  const options = bundle.transpiler.options;
  // Same size as the files' entry bits: the linker's list also holds the dynamic imports.
  let entryPointBits = autoBitSetInitEmpty(linkerGraph.entryPoints.len);
  let chunksToWrite = autoBitSetInitEmpty(chunks.length);
  const chunksToVisit = pinned(new Vec<u32>());
  const rootDir = options.rootDir.length !== 0 ? options.rootDir : FileSystem.get().topLevelDir();
  viaError(() => vecWriteAll(writer, letters("{")));
  const injectCompilerFilesystemPrefix = compileModeIsExecutable(options.compileMode);
  // Use the server-side public path here.
  const publicPath = options.publicPath;
  const tempBuffer = pinned(new Buf());
  const inputBuffer = pinned(new Buf());
  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    const ch_ = chunks[chunkIndex];
    if (int(ch_.entryPoint & 0xffffffffn) === browserSourceIndex && entryPointIsEntryPoint(ch_.entryPoint)) {
      const ref = new Ref<AutoBitSet>(entryPointBits);
      ref.value = autoBitSetSet(ref.value, entryPointEntryPointId(ch_.entryPoint));
      entryPointBits = ref.value;
      chunksToVisit.push(chunkIndex >>> 0);
      if (ch_.content.kind === ContentKind.Html) {
        viaError(() => vecWriteAll(writer, letters('"index":')));
        if (injectCompilerFilesystemPrefix) {
          tempBuffer.length = 0;
          tempBuffer.add(publicPath);
          tempBuffer.add(withoutLeadingDotSlash(ch_.finalRelPath));
          const result = writeJsonString(tempBuffer.bytes(), writer);
          let e: ThrownJsPrinterErrorError;
          if (result instanceof ThrownJsPrinterErrorError) {
            e = result;
            throw new ThrownBundlerErrorError(errorFromJsPrinterErrorError(e.error));
          }
        } else {
          const result = writeJsonString(ch_.finalRelPath, writer);
          let e: ThrownJsPrinterErrorError;
          if (result instanceof ThrownJsPrinterErrorError) {
            e = result;
            throw new ThrownBundlerErrorError(errorFromJsPrinterErrorError(e.error));
          }
        }
        viaError(() => vecWriteAll(writer, letters(",")));
      }
    }
  }
  // Every chunk the page's chunks import, transitively.
  while (chunksToVisit.length > 0) {
    const chunkIndex = chunksToVisit.pop();
    if (autoBitSetIsSet(chunksToWrite, chunkIndex)) continue;
    const ref = new Ref<AutoBitSet>(chunksToWrite);
    ref.value = autoBitSetSet(ref.value, chunkIndex);
    chunksToWrite = ref.value;
    const ch_ = chunks[chunkIndex];
    for (const import_ of ch_.crossChunkImports.all()) {
      const imported = chunks[import_.chunkIndex];
      // A dynamic import's entry point: its bit is what the assets only it reaches carry.
      if (entryPointIsEntryPoint(imported.entryPoint)) {
        entryPointBits = autoBitSetSet(entryPointBits, entryPointEntryPointId(imported.entryPoint));
      }
      chunksToVisit.push(import_.chunkIndex);
    }
    const content = ch_.content;
    if (content.kind === ContentKind.Javascript) chunksToVisit.add(content.value.cssChunks);
  }
  // Start the files array
  viaError(() => vecWriteAll(writer, letters('"files":[')));
  let first: boolean = true;
  const fileEntryBits = multiArrayListItemsEntryBits(linkerGraph.files);
  let alreadyVisitedOutputFile = autoBitSetInitEmpty(assets.length);
  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    const ch_ = chunks[chunkIndex];
    if (autoBitSetIsSet(chunksToWrite, chunkIndex)) {
      if (!first) viaError(() => vecWriteAll(writer, letters(",")));
      first = false;
      const input = !entryPointIsEntryPoint(ch_.entryPoint)
        ? NOTHING
        : sourcePathRelativeToRoot(inputBuffer, rootDir, sources[int(ch_.entryPoint & 0xffffffffn)].path.text);
      let path: Bytes;
      if (injectCompilerFilesystemPrefix) {
        tempBuffer.length = 0;
        tempBuffer.add(publicPath);
        tempBuffer.add(withoutLeadingDotSlash(ch_.finalRelPath));
        path = tempBuffer.bytes();
      } else {
        path = ch_.finalRelPath;
      }
      // The HTML chunk's body embeds the hashed paths of its JS/CSS
      // chunks, so its etag must change when those do. `isolatedHash`
      // by design excludes those substitutions; the placeholder hash
      // folds them in via `appendIsolatedHashesForImportedChunks`.
      const hash = ch_.template.placeholder.hash;
      writeEntryItem(
        writer,
        input,
        path,
        hash !== null ? hash.value : ch_.isolatedHash,
        contentLoader(ch_.content),
        entryPointIsEntryPoint(ch_.entryPoint) ? OutputKind.EntryPoint : OutputKind.Chunk,
      );
    }
  }
  for (let i = 0; i < assets.length; i++) {
    const outputFile = assets[i];
    // Only print the file once.
    if (autoBitSetIsSet(alreadyVisitedOutputFile, i)) continue;
    const sourceIndex = genericIndexOptionalUnwrap(outputFile.sourceIndex);
    if (sourceIndex !== null) {
      if (genericIndexGet<u32>(sourceIndex) === serverSourceIndex) continue;
      const bits = fileEntryBits[genericIndexGet<u32>(sourceIndex)];
      if (autoBitSetHasIntersection(bits, entryPointBits)) {
        const ref = new Ref<AutoBitSet>(alreadyVisitedOutputFile);
        ref.value = autoBitSetSet(ref.value, i);
        alreadyVisitedOutputFile = ref.value;
        if (!first) viaError(() => vecWriteAll(writer, letters(",")));
        first = false;
        const pathForKey = sourcePathRelativeToRoot(inputBuffer, rootDir, sources[genericIndexGet<u32>(sourceIndex)].path.text);
        let path: Bytes;
        if (injectCompilerFilesystemPrefix) {
          tempBuffer.length = 0;
          tempBuffer.add(publicPath);
          tempBuffer.add(withoutLeadingDotSlash(outputFile.destPath));
          path = tempBuffer.bytes();
        } else {
          path = outputFile.destPath;
        }
        writeEntryItem(writer, pathForKey, path, outputFile.hash.value, outputFile.loader, outputFile.outputKind);
      }
    }
  }
  viaError(() => vecWriteAll(writer, letters("]}")));
}

function generateClientEntryWrapper(data: ClientEntryWrapper, b: Pinned<AstBuilder>): void {
  const path = allocSliceCopy2(data.path);
  const record = b.addImportRecord(path, ImportKind.Stmt);
  const namespaceRef = b.newSymbol(AstSymbolKind.Other, letters("main"));
  b.appendStmt(
    pinned(
      new Import(
        namespaceRef,
        /* defaultName */ null,
        /* items */ [],
        /* starNameLoc */ LOC_EMPTY,
        record,
        /* isSingleLine */ true,
        /* phaseDefer */ false,
      ),
    ),
  );
  b.importRecords.room[record].flags = (b.importRecords.room[record].flags | FLAGS_WAS_ORIGINALLY_BARE_IMPORT) >>> 0;
}

function generateClientReferenceProxy(ctx: BundleV2, data: ReferenceProxy, b: Pinned<AstBuilder>): void {
  // config must be non-null to enter this function
  const serverComponents = ctx.framework!.serverComponents;
  if (serverComponents === null) unreachable();
  const clientNamedExports = data.namedExports;
  // `addImportStmt` stores the slices raw in `ImportRecord`/`ClauseItem`s;
  // the framework config outlives the bundle pass. Route through `StoreStr`
  // so the lifetime erasure goes through one audited unsafe.
  const { serverRuntimeImport: runtimeImport, serverRegisterClientReference: registerRef } = serverComponents;
  const registerClientReference = b.addImportStmt(runtimeImport, [registerRef])[0];
  let bytes: Bytes;
  if (ctx.transpiler.options.hasDevServer()) {
    // In development, the path loaded is the source file: Easy!
    //
    // In production, the path here must be the final chunk path, but
    // that information is not yet available since chunks are not
    // computed. The unique_key replacement system is used here.
    bytes = allocSliceCopy2(data.otherSource.path.pretty);
  } else {
    const buf = ArenaString.newIn();
    if (buf.writeStr(displayed(new UniqueKey(ctx.uniqueKey, QueryKind.Scb, data.otherSource.index))) === null) givenUp();
    bytes = bytesNear(buf.intoBumpStr());
  }
  const modulePath = b.newExpr(pinned(EString.init(bytes)), ownIntoDataStore);
  for (const key of clientNamedExports.inner.getKeys()) {
    const key2 = allocSliceCopy2(key);
    const isDefault = isText(key2, "default");
    // This error message is taken from
    // https://github.com/facebook/react/blob/c5b9375767e2c4102d7e5559d383523736f1c902/packages/react-server-dom-webpack/src/ReactFlightWebpackNodeLoader.js#L323-L354
    const buf = ArenaString.newIn();
    const x = isDefault
      ? buf.writeStr(
          `Attempted to call the default export of ${asUtf8(data.otherSource.path.pretty)} from the server, but it's on the client. It's not possible to invoke a client function from the server, it can only be rendered as a Component or passed to props of a Client Component.`,
        )
      : buf.writeStr(
          `Attempted to call ${asUtf8(key2)}() from the server but ${asUtf8(key2)} is on the client. It's not possible to invoke a client function from the server, it can only be rendered as a Component or passed to props of a Client Component.`,
        );
    if (x === null) givenUp();
    const errMsgString = bytesNear(buf.intoBumpStr());
    // throw new Error(...)
    // Hoist the `&mut self` symbol allocation out of the nested `&self`
    // `newExpr` calls to satisfy the borrow checker.
    const errorRef = b.newExternalSymbol(letters("Error"));
    const target = b.newExpr(errorRef, identifierIntoDataStore);
    const args = pinned(vecFromSlice([b.newExpr(pinned(EString.init(errMsgString)), ownIntoDataStore)]));
    const errMsg = b.newExpr(
      pinned(
        new New(
          target,
          args.moved(),
          /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* closeParensLoc */ LOC_EMPTY,
          /* isInTailPosition */ false,
        ),
      ),
      ownIntoDataStore,
    );
    // registerClientReference(
    //   () => { throw new Error(...) },
    //   "src/filepath.tsx",
    //   "Comp"
    // );
    const throwStmt = b.newStmt(pinned(new Throw(errMsg)));
    const arrowBodyStmts = allocSliceCopy([throwStmt]);
    const args2 = pinned(
      vecFromSlice([
        b.newExpr(
          pinned(
            new Arrow(
              /* args */ [],
              new FnBody(LOC_EMPTY, arrowBodyStmts),
              /* isAsync */ false,
              /* hasRestArg */ false,
              /* preferExpr */ false,
              /* hasReactHooksSuppression */ false,
            ),
          ),
          ownIntoDataStore,
        ),
        modulePath,
        b.newExpr(pinned(EString.init(key2)), ownIntoDataStore),
      ]),
    );
    const value = b.newExpr(
      pinned(
        new Call(
          /* target */ registerClientReference,
          args2.moved(),
          /* optionalChain */ null,
          CallKind.AsPrinted,
          /* closeParenLoc */ LOC_EMPTY,
          /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* wasJsxElement */ false,
        ),
      ),
      ownIntoDataStore,
    );
    if (isDefault) {
      const ref_ = b.newSymbol(AstSymbolKind.Other, letters("default"));
      // export default registerClientReference(...);
      b.appendStmt(pinned(new ExportDefault(new LocRef(LOC_EMPTY, ref_), { kind: StmtOrExprKind.Expr, value })));
    } else {
      // export const Component = registerClientReference(...);
      const exportRef = b.newSymbol(AstSymbolKind.Other, key2);
      const decls = pinned(vecFromSlice_Decl([new Decl(Binding.alloc(pinned(new AstBIdentifier(exportRef)), LOC_EMPTY), value)]));
      b.appendStmt(pinned(new Local(AstSKind.KConst, decls.moved(), /* isExport */ true, LocalOrigin.Normal)));
    }
  }
}

/** The import records of the HTML file `source`: one per `<script src>`, `<link href>` and other tag the bundler follows. */
export function scanImportRecords(log: Log, source: Pinned<Source>): Vec<Pinned<ImportRecord>> {
  const scanner = pinned(HTMLScanner.init(log, source));
  scanner.scan(cowDeref_U8s(source.contents));
  return scanner.importRecords.moved();
}

export const TAG_HANDLERS: Lasting<TagHandler[]> = [
  TagHandler.new("script[src]", "src", ImportKind.Stmt),
  TagHandler.new("link[rel='stylesheet'][href]", "href", ImportKind.At),
  TagHandler.new("link[as='style'][href]", "href", ImportKind.At),
  TagHandler.new("link[as='font'][href], link[type^='font/'][href]", "href", ImportKind.Url),
  TagHandler.new("link[as='image'][href]", "href", ImportKind.Url),
  TagHandler.new("link[as='video'][href], link[as='audio'][href]", "href", ImportKind.Url),
  TagHandler.new("link[as='worker'][href]", "href", ImportKind.Stmt),
  TagHandler.new("link[rel='manifest'][href]", "href", ImportKind.Url),
  TagHandler.new("link[rel='icon'][href], link[rel='apple-touch-icon'][href]", "href", ImportKind.Url),
  TagHandler.new("img[src]", "src", ImportKind.Url),
  TagHandler.new("img[srcset]", "srcset", ImportKind.Url),
  TagHandler.new("video[src]", "src", ImportKind.Url),
  TagHandler.new("video[poster]", "poster", ImportKind.Url),
  TagHandler.new("audio[src]", "src", ImportKind.Url),
  TagHandler.new("source[src]", "src", ImportKind.Url),
  TagHandler.new("source[srcset]", "srcset", ImportKind.Url),
];

export const enum AdditionalFileKind {
  SourceIndex,
  OutputFile,
}
export type AdditionalFile =
  | { readonly kind: AdditionalFileKind.SourceIndex; readonly value: u32 }
  | { readonly kind: AdditionalFileKind.OutputFile; readonly value: u32 };

export const SELECTOR_CAP: usize = 19;

export function FromFrom(outputKind: OutputKind): string {
  switch (outputKind) {
    case OutputKind.Chunk:
      return "chunk";
    case OutputKind.Asset:
      return "asset";
    case OutputKind.EntryPoint:
      return "entry-point";
    case OutputKind.Sourcemap:
      return "sourcemap";
    case OutputKind.Bytecode:
      return "bytecode";
    case OutputKind.ModuleInfo:
      return "module_info";
    case OutputKind.BuiltinBytecode:
      return "builtin-bytecode";
    case OutputKind.BytecodeStringTable:
      return "bytecode-string-table";
    case OutputKind.BytecodePayload:
      return "bytecode-payload";
    case OutputKind.ModuleInfoStringTable:
      return "module-info-string-table";
    case OutputKind.PrelinkedModuleGraph:
      return "prelinked-module-graph";
    case OutputKind.MetafileJson:
      return "metafile-json";
    default:
      return "metafile-markdown";
  }
}

export function lolErr<E>(given: E): BundlerErrorError {
  return { kind: ErrorKind.Fail };
}

/**
 * Output kind of a build artifact (`OutputFile.outputKind`).
 *
 * `IntoStaticStr` provides the JS-facing tag (`"entry-point"` etc.) so
 * `BuildArtifact` can spell `<&str>::from(kind)` without
 * a duplicate enum.
 */
export const enum OutputKind {
  Chunk,
  Asset,
  EntryPoint,
  Sourcemap,
  Bytecode,
  ModuleInfo,
  /**
   * Ahead-of-time bytecode for an internal module (node:fs etc.) a --compile executable uses; `destPath` is the
   * InternalModuleRegistry id in decimal.
   */
  BuiltinBytecode,
  /** The one shared string table every chunk's bytecode references by ordinal (`EncoderStringTable::serialize`). */
  BytecodeStringTable,
  /**
   * `--compile --bytecode` with a payload order file: the one payload holding every chunk's bytecode
   * (`bytecodeOrder::LinkedPayload`). Each chunk's `Bytecode` file then has no bytes, and says where its cache entry is
   * in it (`OutputFile.bytecodeEntryOffset`).
   */
  BytecodePayload,
  /** The string table every chunk's `ModuleInfo` body indexes (`ModuleInfoStringTable.serialize`). */
  ModuleInfoStringTable,
  /**
   * The pre-resolved ES module graph of a --compile executable (`prelinkedModuleGraph::build`), consumed by
   * JSC's module loader (`JSC.PrelinkedModuleGraph`).
   */
  PrelinkedModuleGraph,
  MetafileJson,
  MetafileMarkdown,
}

/**
 * `elementContentHandlers` entry with only the element slot populated —
 * the only shape this processor registers (leaving the comment/text slots
 * empty lets lol-html skip lexing that content).
 */
export function elementEntry(
  selector: string,
  element: (a: Pinned<Element>) => void,
): [Cow<Pinned<Vec<Pinned<Vec<Compound>>>>, Pinned<Vec<Pinned<Vec<Compound>>>>>, Pinned<ElementContentHandlers>] {
  let result: Pinned<Vec<Pinned<Vec<Compound>>>>;
  try {
    result = selectorFromStr(selector);
  } catch (e) {
    if (!(e instanceof ThrownSelectorError)) throw e;
    throw new ThrownBundlerErrorError(lolErr(e.error));
  }
  return [{ kind: CowKind.Owned, value: result }, new ElementContentHandlers(element, null, null)];
}

/** The manifest's `input` / asset-key form of a source path: root-relative, `/`-separated. */
function sourcePathRelativeToRoot(buf: Pinned<Buf>, rootDir: Bytes, path: Bytes): Bytes {
  buf.length = 0;
  const self = pinned(GenericPath.relative(rootDir, path).intoPortable());
  buf.add(self.asSlice());
  return buf.bytes();
}

export function outputKindIsFileInStandaloneMode(self: OutputKind): boolean {
  let holds: boolean;
  switch (self) {
    case OutputKind.Sourcemap:
    case OutputKind.Bytecode:
    case OutputKind.ModuleInfo:
    case OutputKind.BuiltinBytecode:
    case OutputKind.BytecodeStringTable:
    case OutputKind.BytecodePayload:
    case OutputKind.ModuleInfoStringTable:
    case OutputKind.PrelinkedModuleGraph:
    case OutputKind.MetafileJson:
    case OutputKind.MetafileMarkdown:
      holds = true;
      break;
    default:
      holds = false;
  }
  return !holds;
}

export class DevServerHandle implements Value {
  constructor(
    readonly kind: DevServerHandleKind,
    readonly owner: unknown,
  ) {}

  assetHash(absPath: Bytes): u64 | null {
    return bunDispatchDevServerHandleBakeAssetHash(this.owner as DevServer | null, absPath);
  }

  barrelNeededExports(): Pinned<StringArrayHashMap<Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>>> | null {
    return bunDispatchDevServerHandleBakeBarrelNeededExports(this.owner as DevServer | null);
  }

  currentBundleStartData(): Pinned<DevServerInput> | null {
    return bunDispatchDevServerHandleBakeCurrentBundleStartData(this.owner as DevServer | null);
  }

  finalizeBundle(bv: BundleV2 | null, result: DevServerOutput): void {
    "use inline";
    bunDispatchDevServerHandleBakeFinalizeBundle(this.owner as DevServer | null, bv, result);
  }

  handleParseTaskFailure(err: BundlerErrorError, graph: Graph, absPath: Bytes, log: Log | null, bv: BundleV2 | null): void {
    "use inline";
    bunDispatchDevServerHandleBakeHandleParseTaskFailure(this.owner as DevServer | null, err, graph, absPath, log, bv);
  }

  isFileCached(absPath: Bytes, side: Graph): CacheKind | null {
    return bunDispatchDevServerHandleBakeIsFileCached(this.owner as DevServer | null, absPath, side);
  }

  logForResolutionFailures(absPath: Bytes, graph: Graph): Log | null {
    return bunDispatchDevServerHandleBakeLogForResolutionFailures(this.owner as DevServer | null, absPath, graph);
  }

  /**
   * `new` with the variant taken from `T`'s
   * `link_impl_*!` registration.
   *
   * SAFETY: `owner` must be live during every dispatch through the returned handle, and while the handle
   * is borrowed. While a body holds `&T`, `owner` must not be mutably borrowed and, unless `T: Sync`,
   * must belong to the calling thread.
   */
  static of(owner: DevServer | null): DevServerHandle {
    return new DevServerHandle(DevServer.KIND, owner);
  }

  putOrOverwriteAsset(path: Pinned<Path>, contents: Bytes, contentHash: u64): void {
    bunDispatchDevServerHandleBakePutOrOverwriteAsset(this.owner as DevServer | null, path, contents, contentHash);
  }

  registerBarrelExport(barrelPath: Bytes, alias: Bytes): void {
    bunDispatchDevServerHandleBakeRegisterBarrelExport(this.owner as DevServer | null, barrelPath, alias);
  }

  registerBarrelWithDeferrals(path: Bytes): void {
    bunDispatchDevServerHandleBakeRegisterBarrelWithDeferrals(this.owner as DevServer | null, path);
  }

  trackResolutionFailure(importSource: Bytes, specifier: Bytes, renderer: Graph, loader: Loader): void {
    "use inline";
    bunDispatchDevServerHandleBakeTrackResolutionFailure(this.owner as DevServer | null, importSource, specifier, renderer, loader);
  }
}

export const enum DevServerHandleKind {
  Bake,
}

function pathToSourceIndexMapTableU32Default_Default(): Pinned<Table<u32, typeof OfBytes3>> {
  return Table.default<u32, typeof OfBytes3>(OfBytes3);
}
