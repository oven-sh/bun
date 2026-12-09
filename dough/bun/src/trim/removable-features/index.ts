"use on demand";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, positionFrom } from "../../../rust/lists.ts";
import { searchBy } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { ALL_FEATURES, ALL_TRIM_FEATURES, FEATURE_ALL, FEATURE_RECORDS, TRIM_FEATURE_RECORDS, featureCmp } from "../../ahead.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { removableBodyEntryPoint, removableBodyEntryPoint_UnitFn } from "../../model/removable-features/entry-point.ts";
import { isRemovedIndex } from "../../model/removable-features/state.ts";
import { copied8U64 } from "../members.ts";
import { FEATURE_SET_EMPTY, featureSetFromFeatures, featureSetInsert, featureSetUnionWith } from "./feature-set.ts";

export const enum Feature {
  Jit,
  Interpreter,
  BuiltinSourceText,
  ImageCompiler,
  WebAssembly,
  Inspector,
  Profilers,
  RegExp,
  RegExpUnicodeProperties,
  IntlCollation,
  IntlNumberFormat,
  IntlDateTimeFormat,
  IntlUnits,
  IntlSegmenter,
  IntlDisplayNames,
  IntlOther,
  Temporal,
  Atomics,
  WeakReferences,
  DataView,
  Int8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float16Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
  TypedArraySort,
  Uint8ArrayBase64,
  RareArrayMethods,
  SetMethods,
  MapGetOrInsert,
  PromiseAll,
  PromiseAllSettled,
  PromiseAny,
  PromiseRace,
  JsonRawJson,
  MathSumPrecise,
  NumberPrecisionMethods,
  LegacyAccessors,
  EscapeUnescape,
  UriCoding,
  StringLocaleCase,
  StringNormalize,
  StringPadding,
  StringRepeat,
  StringHtml,
  StringWellFormed,
  StringLastIndexOf,
  RegExpFromString,
  ShadowRealm,
  ElementsToLocaleString,
  SelfCheckOperations,
  ProxyOperations,
  JsonParseOperations,
  StringBuilderOperations,
  TypedArrayOperations,
  TextEncodingOperations,
  PrivateNameOperations,
  SuperOperations,
  ClassOperations,
  DynamicImportOperations,
  ReExportOperations,
  ModuleFailureOperations,
  GlobalBindingOperations,
  ArgumentsObjectOperations,
  AsyncIteratorOperations,
  GeneratorOperations,
  AwaitOperations,
  PromiseOperations,
  MapAndSetOperations,
  ObjectCopyOperations,
  PropertyEnumerationOperations,
  PropertyDescriptorOperations,
  PropertyDeletionOperations,
  ArrayMutationOperations,
  ArraySearchOperations,
  ArrayCreationOperations,
  StringSearchOperations,
  StringCreationOperations,
  StringComparisonOperations,
  ArithmeticOperations,
  ComparisonOperations,
  ConversionOperations,
  MembershipTestOperations,
  CallOperations,
  ErrorOperations,
  DateOperations,
  ImageDataOperations,
  DirectEvalOperations,
  OrderRecorder,
  Tools = 128,
  Lint,
  Install,
  Fmt,
  Check,
  TestCommand,
  BuildCommand,
  AotCompiler,
  Repl,
  Create,
  Upgrade,
  InternalForTesting,
  Test,
  WebView,
  OpenInEditor,
  Unsafe,
  Ffi,
  Plugin,
  FileSystemRouter,
  Cron,
  Secrets,
  Shell,
  Color,
  Markdown,
  Xml,
  Json5,
  Jsonc,
  Jsonl,
  Yaml,
  Toml,
  Archive,
  Semver,
  Diff,
  Ansi,
  EscapeHtml,
  Hash,
  Uuid,
  Csrf,
  Password,
  Hashers,
  Sqlite,
  SqliteExtensions,
  Sql,
  CompressionFunctions,
  BunZstdCompress,
  BunDeflate,
  BunJsc,
  ModuleGraph,
  Valkey,
  RuntimeTranspiler,
  DataFileLoaders,
  Bundler,
  CssParser,
  ReactCompiler,
  ServeHttp2,
  LibdeflateCompressor,
  BrotliEncoder,
  ZstdCompressor,
  NativeAddons,
  Terminal,
  CryptoHasher,
  Udp,
  DeepEquals,
  Spawn,
  BunSpawn,
  BunSpawnSync,
  ChildProcess,
  Sockets,
  Dns,
  BunUtilities,
  ExternalSerializedValues,
  Image,
  Cookie,
  Glob,
  StringWidth,
  S3Responses,
  S3Client,
  BrotliDecoder,
  Http3,
  TlsSockets,
  X509,
  Tls,
  BunInfo,
  Serve,
  BunFile,
  FileSink,
  NodeQuic,
  NodeHttp2,
  NodeAssert,
  NodeVm,
  NodeZlib,
  NodeZlibBrotli,
  NodeZlibZstd,
  NodeZlibZip,
  Histogram,
  NodeV8,
  ParseArgs,
  NodeCrypto,
  NodeOs,
  NodeFs,
  HttpParser,
  StringDecoder,
  NodeCluster,
  NodeUrl,
  NodeHttp,
  NetAddresses,
  NodePath,
  NodeValidators,
  NodeUtil,
  NodeSmallModules,
  FsStats,
  Buffer,
  NodeBufferModule,
  NodeFetch,
  Undici,
  NodeEvents,
  NodeRepl,
  HtmlRewriter,
  UrlPattern,
  CompressionStreams,
  CompressionStream,
  DecompressionStream,
  MessageChannel,
  Dialogs,
  PostMessage,
  WorkerConstructor,
  NodeWorker,
  LegacyEncodings,
  WebSocket,
  WebCrypto,
  StructuredClone,
  TextDecoder,
  TextEncoder,
  Base64Globals,
  CryptoObject,
  CryptoGlobal,
  HttpClient,
  Fetch,
  Url,
  Events,
  AbortSignal,
  Headers,
  FormData,
  WebStreams,
  TextDecoderStream,
  Bodies,
  Worker,
  IntlLocale,
  IntlPluralRules,
  SourceMaps,
  PackageFiles,
  PerformanceTimeline,
  PerformanceMarks,
  ProcessReport,
  ConsoleTable,
  ProcessBinding,
  ProcessExecArgv,
  ProcessUsage,
  Ipc,
  ProcessIpc,
  ProcessInformation,
  ProcessControl,
  ProcessExecve,
  ProcessKill,
  CliOptions,
  HotReload,
  CrashReport,
  Bunfig,
  ProcessStdout,
  ProcessOutputStreams,
  ProcessStdin,
  ProcessOpenStdin,
  ConsoleConstructor,
  ProcessListeners,
  ProcessListenerRemoval,
}

export const enum EnteredFrom {
  Program,
  Startup,
  CommandLine,
  /** Machine code of the program calls it and nothing else does. The image lists what its code calls. */
  CompiledCode,
}

export const enum Removal {
  Present,
  Unused,
  Requested,
}

/** `generated::FEATURE_RECORDS` has one for each of `generated::ALL_FEATURES`, in the same order. */
export class FeatureRecord implements Value {
  constructor(
    readonly name: string,
    readonly text: string,
    readonly enteredFrom: EnteredFrom,
  ) {}
}

/** `generated::TRIM_FEATURE_RECORDS` has one for each of `generated::ALL_TRIM_FEATURES`, in the same order. */
export class TrimFeatureRecord implements Value {
  constructor(
    readonly name: string,
    readonly features: Lasting<Feature[]>,
  ) {}
}

const FEATURE_FIRST_EMBEDDER_INDEX: u16 = 128;

export function featureFromIndex(index: u16): Feature | null {
  "use inline";
  const position = searchBy(ALL_FEATURES, x => orderOf(x, index));
  if (!!(position instanceof ThrownUsize)) return null;
  return ALL_FEATURES[position];
}

export function featureFromName(name: Bytes): Feature | null {
  "use inline";
  const position = positionFrom(0, FEATURE_RECORDS.length, i => isText(name, FEATURE_RECORDS[i].name));
  return position !== null ? ALL_FEATURES[position] : null;
}

export function featureName(self: Feature): string {
  "use inline";
  return featureRecord(self).name;
}

export function featureText(self: Feature): string {
  "use inline";
  return featureRecord(self).text;
}

export function featureEnteredFrom(self: Feature): EnteredFrom {
  "use inline";
  return featureRecord(self).enteredFrom;
}

export function featureAllEnteredFrom(origin: EnteredFrom): Lasting<u64[]> {
  const set = copied8U64(FEATURE_SET_EMPTY);
  for (const feature of FEATURE_ALL) {
    if (featureEnteredFrom(feature) !== origin) continue;
    featureSetInsert(set, feature);
  }
  return copied8U64(set);
}

/** What only the command line enters, and the JIT. A program compiled ahead of time enters neither, and nothing it can name holds a pointer to their code. */
export function featureAllOutsideCompiledPrograms(): Lasting<u64[]> {
  const features = featureAllEnteredFrom(EnteredFrom.CommandLine);
  featureSetInsert(features, Feature.Jit);
  return copied8U64(features);
}

export function featureAllThatLeaveUnasked(): Lasting<u64[]> {
  const features = featureAllOutsideCompiledPrograms();
  featureSetUnionWith(features, featureAllEnteredFrom(EnteredFrom.CompiledCode));
  featureSetInsert(features, Feature.Test);
  return copied8U64(features);
}

export function featureIsEngine(self: Feature): boolean {
  return self < FEATURE_FIRST_EMBEDDER_INDEX;
}

function featureRecord(self: Feature): FeatureRecord {
  "use inline";
  const position = searchBy(ALL_FEATURES, x => featureCmp(x, self));
  if (!(position instanceof ThrownUsize)) return FEATURE_RECORDS[position];
  unreachable();
}

export function trimFeatureFromName(name: Bytes): TrimFeature | null {
  "use inline";
  const position = positionFrom(0, TRIM_FEATURE_RECORDS.length, i => isText(name, TRIM_FEATURE_RECORDS[i].name));
  return position !== null ? ALL_TRIM_FEATURES[position] : null;
}

export function trimFeatureName(self: TrimFeature): string {
  return trimFeatureRecord(self).name;
}

export function runRemovableBody<FEATURE extends Exact<number>, STUB extends Exact<number>, R>(
  body: () => R,
  stub: () => R,
  stub2: STUB,
  feature: FEATURE,
): R {
  "use inline";
  if (stub2 !== 0 + 0 && isRemovedIndex(feature)) return stub();
  return removableBodyEntryPoint<R>(body);
}

export function runRemovableBody2<FEATURE extends Exact<number>>(body: () => void, stub: () => void, feature: FEATURE): void {
  "use inline";
  if (0 !== 0 + 0 && isRemovedIndex(feature)) {
    stub();
    return;
  }
  removableBodyEntryPoint_UnitFn(body);
}

export function trimFeatureFeatures(self: TrimFeature): Lasting<u64[]> {
  return featureSetFromFeatures(trimFeatureRecord(self).features);
}

function trimFeatureRecord(self: TrimFeature): TrimFeatureRecord {
  return TRIM_FEATURE_RECORDS[self];
}

export function runBodyOfEither(body: () => void): void {
  removableBodyEntryPoint_UnitFn(body);
}

export function removableBodyDefinition(body: () => void): void {
  "use noinline";
  body();
}

export function removableBodyDefinition_258ResultJSValueJsErrorFn(body: () => JSValue): JSValue {
  "use noinline";
  return body();
}

export const enum TrimFeature {
  Cli,
  Lint,
  Fmt,
  Check,
  Install,
  Aot,
  Repl,
  Create,
  Upgrade,
  Run,
  Spawn,
  ProcessKill,
  ProcessReport,
  Dialogs,
  Ipc,
  NativeCode,
  Jit,
  Interpreter,
  Bundler,
  Test,
  Inspector,
  Profiler,
  SourceMaps,
  Image,
  Archive,
  Sqlite,
  Sql,
  Redis,
  S3,
  HtmlRewriter,
  Ffi,
  NativeAddons,
  Webassembly,
  Shell,
  Webview,
  Fetch,
  Serve,
  Sockets,
  Dns,
  Http2,
  Http3,
  Websocket,
  Udp,
  Worker,
  NodeVm,
  NodeCrypto,
  WebCrypto,
  Password,
  Brotli,
  Intl,
  IntlSegmenter,
  Temporal,
  BunJsc,
  Plugin,
  FsRouter,
  Terminal,
  Cron,
  Secrets,
  Markdown,
  Yaml,
  Toml,
  Json5,
  Jsonc,
  Jsonl,
  Xml,
  Glob,
  Semver,
  Diff,
  Color,
  Cookie,
  Csrf,
  Hash,
  CryptoHasher,
  UrlPattern,
}
