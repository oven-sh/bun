"use on demand";
import { type Bytes, NOTHING, bytesOf } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { type Aim, aim, aimed } from "../../rust/pointers.ts";
import { filled } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { i64, subarray } from "dough";
import { type Log, MetadataKind, type Msg } from "../ast/index.ts";
import { sortedKeyIndex } from "../bun-core/comptime-string-map.ts";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import { utf8BytesSlice } from "../bun-core/string/index.ts";
import { ERROR_CODE_INVALID_ARG_TYPE, errorCodeFmt } from "../codegen/error-code.generated.ts";
import { stringFromJs } from "./bun-string-jsc.ts";
import { ErrorKind, type JscErrorError, ThrownJscErrorError } from "./error.ts";
import { jsGlobalObjectCreateAggregateErrorWithArray } from "./jsglobal-object.ts";
import { type JsRef, JsRefKind, jsRefSetStrong } from "./jsref.ts";
import { jsValueCreateArrayFromIter } from "./jsvalue.ts";
import { SystemError } from "./system-error.ts";
import { create as jscBuildMessageCreate } from "../model/jsc/build-message.ts";
import { createAggregateError } from "../model/jsc/js-global-object.ts";
import { JSVALUE_UNDEFINED, JSValue } from "../model/jsc/js-value.ts";
import { create as jscResolveMessageCreate } from "../model/jsc/resolve-message.ts";
import type { EVENTTYPEMAP, EventType } from "../runtime/test-runner/pretty-format.ts";
import type { SysErrorError } from "../sys/error.ts";
import { Feature } from "../trim/removable-features/index.ts";

const INTERNAL_MODULE_FEATURE: Lasting<(Feature | null)[]> = [
  null,
  Feature.Ffi,
  Feature.Sql,
  Feature.Sqlite,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  Feature.Udp,
  Feature.Dns,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  Feature.Buffer,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  Feature.Buffer,
  null,
  null,
  null,
  null,
  null,
  Feature.Buffer,
  null,
  null,
  null,
  null,
  Feature.InternalForTesting,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  Feature.HttpParser,
  Feature.HttpParser,
  null,
  null,
  Feature.HttpParser,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  Feature.NodeCrypto,
  Feature.Udp,
  null,
  Feature.Dns,
  Feature.Dns,
  null,
  Feature.NodeEvents,
  null,
  null,
  null,
  Feature.NodeHttp2,
  null,
  Feature.Inspector,
  Feature.Inspector,
  null,
  null,
  null,
  null,
  null,
  Feature.PerformanceTimeline,
  null,
  null,
  Feature.NodeQuic,
  null,
  null,
  Feature.NodeRepl,
  null,
  null,
  null,
  null,
  null,
  Feature.Test,
  null,
  null,
  Feature.TlsSockets,
  null,
  null,
  null,
  null,
  Feature.BunJsc,
  Feature.NodeVm,
  Feature.WebAssembly,
  Feature.WorkerConstructor,
  null,
  null,
  null,
  Feature.NodeFetch,
  null,
  null,
  null,
  Feature.InternalForTesting,
  Feature.Test,
  Feature.Test,
  Feature.BunJsc,
  Feature.NodeBufferModule,
  Feature.NodeSmallModules,
  Feature.Sqlite,
  Feature.StringDecoder,
  Feature.NodeSmallModules,
  null,
  null,
  null,
  null,
  null,
];

const INTERNAL_MODULE_FEATURE_AT_HAND: Inline<Lasting<(Feature | null)[]>, 226> = INTERNAL_MODULE_FEATURE.slice();

/**
 * `map` is a `ComptimeStringMap` instance
 * (Rust port of `ComptimeStringMap(V, ...)`); `M.Value` is the value type.
 */
export function comptimeStringMapJscFromJs___ComptimeStringMapEVENTTYPEMAP<M extends { lookup(key: Bytes): U | null }, U>(
  map: M,
  input: JSValue,
): U | null {
  const str = stringFromJs(input);
  // Map keys are `&[u8]`, so materialize UTF-8 bytes and do a direct
  // lookup.
  // PERF: avoid the UTF-8 transcode for 8-bit/latin1-backed strings —
  // profile if hot.
  const utf82 = str.toUtf8();
  return map.lookup(utf8BytesSlice(utf82)) ?? null;
}

export class JsException implements Value {}

const SORTED_BUCKETS_INTERNAL_MODULE_TAG: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [0, 0],
  [2, 1],
  [5, 2],
  [5, 2],
  [5, 2],
  [11, 3],
  [60, 10],
  [116, 17],
  [188, 25],
  [238, 30],
  [337, 39],
  [445, 48],
  [549, 56],
  [647, 63],
  [797, 73],
  [941, 82],
  [1128, 93],
  [1308, 103],
  [1669, 122],
  [1829, 130],
  [2144, 145],
  [2298, 152],
  [2482, 160],
  [2794, 173],
  [3044, 183],
  [3356, 195],
  [3545, 202],
  [3657, 206],
  [3744, 209],
  [3864, 213],
  [4019, 218],
  [4179, 223],
  [4278, 226],
  [4278, 226],
  [4278, 226],
  [4314, 227],
];

const SORTED_KEYS_INTERNAL_MODULE_TAG: Bytes = bytesOf(
  "wsbunundicibun:ffibun:jscbun:sqlnode:fsnode:osnode:v8node:vmbun:bakebun:testnode:dnsnode:netnode:tlsnode:ttynode:urlnode:httpnode:pathnode:quicnode:replnode:testnode:utilnode:wasinode:zlibbun:sqlitenode-fetchnode:dgramnode:http2node:httpsnode:assertnode:buffernode:cryptonode:domainnode:eventsnode:modulenode:sqlitenode:streamnode:timersinternal:dnsinternal:tlsinternal:ttyinternal:urlinternal:zipnode:clusternode:consolenode:processvercel_fetch@vercel/fetchinternal:bakeinternal:fifointernal:htmlinternal:httpinternal:replnode:punycodenode:readlineinternal:dgraminternal:fs/cpnode:_tls_wrapnode:constantsnode:inspectornode:zlib/iterutf-8-validatebun:test/vitestinternal:errorsinternal:sharedinternal:streaminternal:timersnode:path/posixnode:path/win32node:perf_hooksnode:stream/webnode:util/typesabort-controllerinternal:fs/globisomorphic-fetchnode:_http_agentnode:_tls_commonnode:async_hooksnode:fs/promisesnode:querystringnode:stream/iterinternal:debuggerinternal:freelistinternal:fs/watchinternal:net/isIPinternal:sql/poolnode:_http_clientnode:_http_commonnode:_http_servernode:_stream_wrapnode:dns/promisesnode:trace_eventsinternal:promisifyinternal:quic/quicinternal:repl/modeinternal:serve_cliinternal:sql/mysqlinternal:sql/queryinternal:util/diffinternal:util/mimenode:assert/strictnode:child_processinternal:fs/bindinginternal:fs/cp-syncinternal:fs/streamsinternal:linkedlistinternal:net/errorsinternal:quic/stateinternal:quic/statsinternal:repl/acorninternal:repl/awaitinternal:repl/utilsinternal:sql/errorsinternal:sql/sharedinternal:sql/sqliteinternal:validatorsnode:_http_incomingnode:_http_outgoingnode:_stream_duplexnode:string_decodernode:worker_threadsinternal:async_hooksinternal:fixed_queueinternal:net/symbolsinternal:primordialsinternal:sql/optionsinternal:util/colorsnode:stream/promisesnode:timers/promisesinternal:assert/utilsinternal:fs/watchfileinternal:quic/bindinginternal:quic/symbolsinternal:repl/historyinternal:sql/postgresinternal:streams/frominternal:test/bindinginternal:test/globalsinternal:trace_eventsinternal:util/inspectinternal:worker/stdionode:_stream_readablenode:_stream_writablenode:stream/consumersinternal:cluster/childinternal:inspector/cdpinternal:streams/stateinternal:streams/utilsinternal:util/debuglognode:_stream_transformnode:readline/promisesinternal:abort_listenerinternal:cluster/Workerinternal:quic/http2utilinternal:readline/utilsinternal:streams/duplexinternal:streams/legacyinternal:util/deprecatenode:inspector/promisesbun:internal-for-testinginternal:cluster/primaryinternal:fs/file_handlesinternal:http/FakeSocketinternal:repl/acorn-walkinternal:repl/completioninternal:repl/node-shimsinternal:stream/promisesinternal:streams/composeinternal:streams/destroyinternal:undici_channelsnode:_stream_passthroughnode:diagnostics_channelinternal:async_hooks_tickinternal:quic/diagnosticsinternal:repl/node-errorsinternal:streams/load_allinternal:streams/pipelineinternal:streams/readableinternal:streams/writableinternal:test/environmentinternal:util/comparisonsinternal:worker/messaginginternal:assert/myers_diffinternal:cluster/isPrimaryinternal:process/tick_ringinternal:readline/promisesinternal:repl/node-inspectinternal:streams/duplexifyinternal:streams/iter/frominternal:streams/iter/pullinternal:streams/iter/pushinternal:streams/operatorsinternal:streams/transforminternal:validate_functioninternal:assert/calltrackerinternal:readline/callbacksinternal:readline/interfaceinternal:streams/duplexpairinternal:streams/iter/shareinternal:streams/iter/typesinternal:streams/iter/utilsinternal:async_context_frameinternal:streams/iter/duplexinternal:streams/passthroughinternal:webstreams_adaptersinternal:cluster/SharedHandleinternal:streams/iter/classicinternal:trace_event_recorderinternal:process/pre_executioninternal:repl/node-primordialsinternal:serialization_buffersinternal:streams/end-of-streaminternal:assert/assertion_errorinternal:streams/iter/broadcastinternal:streams/iter/consumersinternal:streams/iter/transforminternal:streams/lazy_transforminternal:net/server_abort_signalinternal:process/next_tick_queueinternal:streams/iter/ringbufferinternal:streams/native-readableinternal:test_runner/mock_timersinternal:cluster/RoundRobinHandleinternal:streams/add-abort-signalinternal:streams/fast-utf8-streaminternal:readline/emitKeypressEvents",
);

const SORTED_ORDER_INTERNAL_MODULE_TAG: Lasting<u16[]> = [
  212, 226, 209, 1, 216, 2, 170, 177, 201, 202, 0, 214, 166, 176, 196, 198, 199, 171, 179, 184, 187, 193, 200, 203, 206, 3, 208, 163, 172,
  173, 157, 217, 162, 167, 168, 224, 219, 191, 195, 21, 123, 126, 128, 141, 160, 161, 225, 210, 211, 12, 23, 34, 35, 60, 182, 186, 20, 28,
  155, 218, 175, 205, 222, 215, 22, 74, 84, 122, 178, 180, 181, 192, 221, 223, 30, 207, 142, 154, 158, 169, 183, 189, 19, 25, 32, 40, 78,
  143, 144, 147, 152, 165, 197, 47, 51, 66, 73, 76, 80, 133, 135, 156, 159, 26, 27, 31, 38, 39, 52, 53, 62, 63, 71, 75, 81, 82, 137, 145,
  146, 148, 220, 204, 10, 24, 42, 43, 77, 129, 190, 194, 8, 33, 48, 54, 65, 79, 93, 118, 120, 125, 134, 140, 150, 153, 188, 16, 37, 114,
  116, 131, 151, 185, 4, 15, 50, 59, 88, 107, 132, 174, 213, 18, 29, 36, 61, 64, 70, 83, 86, 87, 127, 149, 164, 11, 49, 67, 108, 112, 113,
  117, 119, 130, 139, 7, 17, 46, 58, 68, 89, 98, 99, 100, 110, 115, 136, 6, 55, 57, 90, 102, 104, 105, 9, 97, 111, 138, 14, 95, 124, 45, 69,
  72, 91, 5, 94, 96, 103, 106, 41, 44, 101, 109, 121, 13, 85, 92, 56,
];

const VALUES_INTERNAL_MODULE_TAG: Lasting<ResolvedSourceTag[]> = [
  0x200, 0x201, 0x202, 515, 0x204, 517, 518, 519, 0x208, 521, 522, 523, 524, 525, 526, 527, 0x210, 529, 530, 531, 532, 533, 534, 535, 536,
  537, 538, 539, 540, 541, 542, 543, 0x220, 545, 546, 547, 548, 549, 550, 551, 552, 553, 554, 555, 556, 557, 558, 559, 560, 561, 562, 563,
  564, 565, 566, 567, 568, 569, 570, 571, 572, 573, 574, 575, 0x240, 577, 578, 579, 580, 581, 582, 583, 584, 585, 586, 587, 588, 589, 590,
  591, 592, 593, 594, 595, 596, 597, 598, 599, 600, 601, 602, 603, 604, 605, 606, 607, 608, 609, 610, 611, 612, 613, 614, 615, 616, 617,
  618, 619, 620, 621, 622, 623, 624, 625, 626, 627, 628, 629, 630, 631, 632, 633, 634, 635, 636, 637, 638, 639, 0x280, 641, 642, 643, 644,
  645, 646, 647, 648, 649, 650, 651, 652, 653, 654, 655, 656, 657, 658, 659, 660, 661, 662, 663, 664, 665, 666, 667, 668, 669, 670, 671,
  672, 673, 674, 675, 676, 677, 678, 679, 680, 681, 682, 683, 684, 685, 686, 687, 688, 689, 690, 691, 692, 693, 694, 695, 696, 697, 698,
  699, 700, 701, 702, 703, 704, 705, 706, 707, 708, 709, 710, 711, 712, 713, 714, 715, 716, 717, 718, 719, 720, 721, 722, 722, 723, 724,
  725, 726, 727, 728, 729, 730, 731, 732, 733, 734, 735, 736, 737,
];

function internalmoduletagGet(key: Bytes): ResolvedSourceTag | null {
  "use inline";
  const at = internalmoduletagKeyIndex(key);
  return at < 227 ? VALUES_INTERNAL_MODULE_TAG[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function internalmoduletagKeyIndex(key: Bytes): u32 {
  "use inline";
  return sortedKeyIndex(key, SORTED_KEYS_INTERNAL_MODULE_TAG, SORTED_BUCKETS_INTERNAL_MODULE_TAG, SORTED_ORDER_INTERNAL_MODULE_TAG);
}

/**
 * Shorthand for `IndentScope.new`. Shadow the binding for the indented
 * block; the guard `Deref`s to `&mut Self` so method calls auto-deref, and
 * `Drop` restores the indent on every exit path (including `?`).
 */
export function indented<Self extends { indentDec(): void; indentInc(): void }>(self: Self): Pinned<IndentScope<Self>> {
  return IndentScope.new(self);
}

/**
 * RAII indent guard for `ConsoleFormatter`.
 *
 * Increments on construction, decrements on `Drop`. `Deref`s to the wrapped
 * formatter so the guard can shadow the original binding for the indented
 * block:
 *
 * ```ignore
 * {
 *     let mut formatter = IndentScope::new(&mut *formatter);
 *     formatter.write_indent(writer)?;   // auto-derefs to &mut F
 *     // …
 * } // indent restored here, even on `?` early-return
 * ```
 */
export class IndentScope<F_ extends { indentDec(): void }> implements Value {
  constructor(public value: F_) {}

  static new<F_ extends { indentInc(): void; indentDec(): void }>(f: F_): Pinned<IndentScope<F_>> {
    "use inline";
    f.indentInc();
    return new IndentScope<F_>(f);
  }

  drop(this: Pinned<IndentScope<F_>>): void {
    this.value.indentDec();
  }

  [Symbol.dispose](this: Pinned<IndentScope<F_>>): void {
    "use inline";
    this.drop();
  }
}

export function jsErrorFrom(given: JscErrorError): JsError {
  "use inline";
  // Mapping to `Thrown` here lets `?` propagate while the actual throw
  // is handled by the host-fn wrapper.
  return JsError.Thrown;
}

/**
 * Widen a `bun.JSError` value back into the crate error enum. Preserves
 * the exact error tag so call sites that round-trip through it (e.g. the
 * `DevServerVTable` boundary) keep
 * `error.OutOfMemory` distinguishable from `error.JSError`.
 */
export function errorFrom(e: JsError): JscErrorError {
  "use inline";
  switch (e) {
    case JsError.OutOfMemory:
      return { kind: ErrorKind.Alloc };
    case JsError.Thrown:
      return { kind: ErrorKind.JSError };
    default:
      return { kind: ErrorKind.WorkerTerminated };
  }
}

/**
 * Options for `JSGlobalObject::validate_integer_range`.
 * min/max are `i128` so every
 * signed/unsigned primitive's bounds + MIN/MAX_SAFE_INTEGER fit without
 * narrowing. Defined at crate root so `bun_runtime` callers and
 * `JSGlobalObject.rs` (which re-exports it) share one type.
 */
export class IntegerRange implements Value {
  constructor(
    readonly min: Wide,
    readonly max: Wide,
    readonly fieldName: Bytes,
  ) {}
}

export type ResolvedSourceTag = u32;

export const RESOLVED_SOURCE_TAG_Javascript: ResolvedSourceTag = 0;

export const RESOLVED_SOURCE_TAG_PackageJsonTypeModule: ResolvedSourceTag = 1;

export const RESOLVED_SOURCE_TAG_PackageJsonTypeCommonjs: ResolvedSourceTag = 2;

export const RESOLVED_SOURCE_TAG_Esm: ResolvedSourceTag = 6;

export const RESOLVED_SOURCE_TAG_JsonForObjectLoader: ResolvedSourceTag = 7;

/** Generate an object with `default` set to all the exports, including a `default` property. */
export const RESOLVED_SOURCE_TAG_ExportsObject: ResolvedSourceTag = 8;

/** Generate a module that only exports `default` = the input JSValue. */
export const RESOLVED_SOURCE_TAG_ExportDefaultObject: ResolvedSourceTag = 9;

/** Signal upwards that the matching value in `require.extensions` should be used. */
export const RESOLVED_SOURCE_TAG_CommonJsCustomExtension: ResolvedSourceTag = 10;

export const RESOLVED_SOURCE_TAG_ExportDefaultOnly: ResolvedSourceTag = 11;

/**
 * Map a canonical builtin-module specifier (e.g. `b"node:fs"`) to its
 * InternalModuleRegistry tag (`(1 << 9) | id`).
 */
export function resolvedSourceTagTryFromName(name: Bytes): ResolvedSourceTag | null {
  return internalmoduletagGet(name);
}

export function resolvedSourceTagFeature(self: ResolvedSourceTag): Feature | null {
  "use inline";
  if ((self & 0x200) === 0) return null;
  const at = (self & 0xfffffdff) >>> 0;
  return at < 226 ? INTERNAL_MODULE_FEATURE_AT_HAND[at] : null;
}

export function resolvedSourceTagDefault(): ResolvedSourceTag {
  return RESOLVED_SOURCE_TAG_Javascript;
}

/**
 * `BuiltinName` — fast-path property keys preallocated as `JSC.Identifier`s
 * in C++ (`BunBuiltinNames.h`). Passed to `JSValue.fast_get` as a `u8` index
 * into `BuiltinNamesMap` (src/jsc/bindings/bindings.cpp).
 *
 * Variant names are lowercase; downstream
 * Rust callers were drafted with PascalCase. Associated-const aliases below
 * keep both spellings working until the call sites converge.
 */
export const enum BuiltinName {
  method,
  headers,
  status,
  statusText,
  url,
  body,
  data,
  toString,
  redirect,
  inspectCustom,
  asyncIterator,
  name,
  message,
  error,
  default,
  encoding,
  fatal,
  ignoreBOM,
  type_,
  signal,
  cmd,
  errors,
  maxHeaderPairs,
  /** Private name (`$internal` in builtins); user code cannot set it. */
  internal,
  /** Private name (`$sharedFd` in builtins); user code cannot set it. */
  sharedFd,
  /** Private name (`$defaultTimeout` in builtins); user code cannot set it. */
  defaultTimeout,
  /** Private name (`$fdIsWriteOnly` in builtins); user code cannot set it. */
  fdIsWriteOnly,
}

export const BUILTIN_NAME_Data: BuiltinName = BuiltinName.data;

export const BUILTIN_NAME_InspectCustom: BuiltinName = BuiltinName.inspectCustom;

export const BUILTIN_NAME_Message: BuiltinName = BuiltinName.message;

export const BUILTIN_NAME_Error: BuiltinName = BuiltinName.error;

export const BUILTIN_NAME_Type: BuiltinName = BuiltinName.type_;

/** What a JS wrapper owns. Keeps the wrapper visible to the conservative stack scan until dropped. No root on the heap. */
export class WrapperGuard<T_> implements Value {
  constructor(
    readonly native: T_,
    readonly wrapper: JSValue,
  ) {}

  setJsRefWeak<T_ extends { jsRef(): Aim<JsRef> }>(this: WrapperGuard<T_>): void {
    "use inline";
    const to = this.native.jsRef();
    const value: JsRef = { kind: JsRefKind.Weak, value: this.wrapper };
    aim<JsRef>(to, value);
  }

  setJsRefStrong<T_ extends { jsRef(): Aim<JsRef> }>(this: WrapperGuard<T_>): void {
    "use inline";
    const to = this.native.jsRef();
    const ref = new Ref<JsRef>(aimed(to));
    jsRefSetStrong(ref, this.wrapper);
    aim<JsRef>(to, ref.value);
  }

  static new<T_>(wrapper: JSValue, native: T_ | null): WrapperGuard<T_> | null {
    "use inline";
    if (native === null) return null;
    return WrapperGuard.fromParts(wrapper, native);
  }

  /** SAFETY: as `new`. */
  static fromParts<T_>(wrapper: JSValue, native: T_): WrapperGuard<T_> {
    return new WrapperGuard<T_>(native, wrapper);
  }

  /** The pointer that the wrapper holds. After `map`, and for the `Blob` of a `BuildArtifact`, the address of the part. */
  asPtr(): T_ | null {
    return this.native;
  }
}

/**
 * `globalThis.ERR(.INVALID_ARG_TYPE, fmt, args).toJS()` — Node-compat error
 * builder. Returns the error JSValue; caller decides whether to throw or wrap.
 */
export function jsGlobalObjectERRINVALIDARGTYPE(args: string): JSValue {
  return errorCodeFmt(ERROR_CODE_INVALID_ARG_TYPE, args);
}

/** Broken-down calendar date/time exchanged with C++. */
export class GregorianDateTime implements Value {
  constructor(
    readonly year: i32,
    readonly month: i32,
    readonly day: i32,
    readonly hour: i32,
    readonly minute: i32,
    readonly second: i32,
    readonly weekday: i32,
  ) {}

  withYear(value: i32): GregorianDateTime {
    "use inline";
    return new GregorianDateTime(/* year */ value, this.month, this.day, this.hour, this.minute, this.second, this.weekday);
  }

  withMonth(value: i32): GregorianDateTime {
    "use inline";
    return new GregorianDateTime(this.year, /* month */ value, this.day, this.hour, this.minute, this.second, this.weekday);
  }

  withDay(value: i32): GregorianDateTime {
    "use inline";
    return new GregorianDateTime(this.year, this.month, /* day */ value, this.hour, this.minute, this.second, this.weekday);
  }

  withHour(value: i32): GregorianDateTime {
    "use inline";
    return new GregorianDateTime(this.year, this.month, this.day, /* hour */ value, this.minute, this.second, this.weekday);
  }

  withMinute(value: i32): GregorianDateTime {
    "use inline";
    return new GregorianDateTime(this.year, this.month, this.day, this.hour, /* minute */ value, this.second, this.weekday);
  }

  withSecond(value: i32): GregorianDateTime {
    "use inline";
    return new GregorianDateTime(this.year, this.month, this.day, this.hour, this.minute, value, this.weekday);
  }

  withWeekday(value: i32): GregorianDateTime {
    "use inline";
    return new GregorianDateTime(this.year, this.month, this.day, this.hour, this.minute, this.second, /* weekday */ value);
  }

  static default(): GregorianDateTime {
    return new GregorianDateTime(/* year */ 0, /* month */ 0, /* day */ 0, /* hour */ 0, /* minute */ 0, 0, /* weekday */ 0);
  }
}

export function errorToSystemError(self: Pinned<SysErrorError>): Pinned<SystemError> {
  "use cold";
  return SystemError.from(self.toSystemError());
}

export function errorToJs(self: Pinned<SysErrorError>): JSValue {
  "use cold";
  return errorToSystemError(self).toErrorInstance();
}

/**
 * Wrap a single `Msg` in
 * either a `BuildMessage` or `ResolveMessage` JS cell, dispatching on metadata.
 */
function msgToJs(msg: Msg): JSValue {
  "use inline";
  const metadata = msg.metadata;
  if (metadata.kind === MetadataKind.Build || metadata.kind === MetadataKind.TypeScript) return jscBuildMessageCreate(msg.clone());
  return jscResolveMessageCreate(msg, NOTHING);
}

export function logToJs(self: Log, message: string): JSValue {
  const msgs = self.msgs;
  // Cap at 256 — the consumer's stack buffer holds at most 256 JSValues.
  const count = Math.min(msgs.length, 0x100);
  if (count === 0) return JSVALUE_UNDEFINED;
  if (count === 1) return msgToJs(msgs.room[0]);
  // On-stack array: conservative GC stack scan keeps these
  // JSValues alive until `createAggregateError` stores them;
  // a heap `Vec` is invisible to the scan, so a GC triggered by
  // a later `msgToJs` could sweep the earlier wrappers.
  const errorsStack = filled(256, JSValue.default());
  for (let i = 0; i < count; i++) {
    const msg = msgs.room[i];
    const next = msgToJs(msg);
    errorsStack[i] = next;
  }
  return createAggregateError(subarray(errorsStack, 0, count), message);
}

export function logToJsArray(self: Log): JSValue {
  const all = self.msgs.all();
  return jsValueCreateArrayFromIter<Lasting<Msg[]>>(all, msg => msgToJs(msg));
}

export function logToJsAggregateError(self: Log, message: string): JSValue {
  return jsGlobalObjectCreateAggregateErrorWithArray(logToJsArray(self), message);
}

export function jscFromJs___ComptimeStringMapEVENTTYPEMAP(self: EVENTTYPEMAP, input: JSValue): EventType | null {
  return comptimeStringMapJscFromJs___ComptimeStringMapEVENTTYPEMAP<EVENTTYPEMAP, EventType>(self, input);
}

export const MAX_SAFE_INTEGER: i64 = 0x1fffffffffffffn;

export function viaJsError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownJscErrorError(errorFrom(e.error));
  }
}
