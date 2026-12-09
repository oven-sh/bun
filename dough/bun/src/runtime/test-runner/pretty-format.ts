"use on demand";
import { Buf, repeated, stripPrefixBytes, twoBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiAlphanumeric, isAsciiDigit, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, isSomeAnd, unfailing, unreachable } from "../../../rust/core.ts";
import {
  Formatter,
  displayed,
  formatted,
  numberIsFinite,
  numberIsInfinite,
  numberIsSignNegative,
  numberIsSignPositive,
  saturatingAddUsize,
  shownFloat32,
  shownFloat64,
} from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { type Aim, Ptr, ToRef, aim, aimed, loadedAll } from "../../../rust/pointers.ts";
import { callInternal } from "../../../rust/script.ts";
import { absent } from "../../../rust/system.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, floatOf, floatOf32, int, letters, load16, load32, load64, rawEquals, subarray, wrapI64 } from "dough";
import { JestFileGeneration } from "../../ahead.ts";
import { isLatin1Identifier, isLatin1IdentifierU16 } from "../../ast/lexer-tables.ts";
import { type CoreError, ErrorTag, ThrownErrorError } from "../../bun-core/error.ts";
import { FormatDouble, formatJsonStringLatin1, formatUtf16Type_String, i64DigitCount, u64DigitCount, utf16 } from "../../bun-core/fmt.ts";
import { JsError, SetForScope, SetForScopePrettyFormatFormatterJSGlobalObjectFn, ThrownJsError } from "../../bun-core/global.ts";
import { allocateLatin1IntoUtf8WithList, isAllAscii } from "../../bun-core/index.ts";
import { errorName } from "../../bun-core/output.ts";
import { containsChar, immutableLastIndexOfChar, indexOf, indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { elementLengthUtf8IntoUtf16 } from "../../bun-core/string/immutable/unicode.ts";
import {
  CoreString,
  UTF8_BYTES_EMPTY,
  type Utf8Bytes,
  Utf8BytesKind,
  encodedSliceCharAt,
  encodedSliceEqAscii,
  encodedSliceFmt,
  encodedSliceIndexOfAny,
  encodedSliceSubstring,
  utf8BytesSlice,
} from "../../bun-core/string/index.ts";
import {
  OfBridgeCountedWriterVecU8AsWrite_2,
  OfBridgeExpectedTextAsWrite_2,
  VecU8AsWrite,
  Write,
  WriteWriteFmt,
  f16Fmt,
  flush as utilFlush,
  ioWriteFmt_DynWrite,
  splatByteAll2,
  vecWriteAll,
  writeByte,
  writeWriteAll,
  writtenLen,
} from "../../bun-core/util.ts";
import {
  arrayValueGetCached,
  capturedArgsGetCached,
  constructorValueGetCached,
  digitsValueGetCached,
  matcherFnGetCached,
  numberValueGetCached,
  objectValueGetCached,
  snapshotSerializersGetCached,
  snapshotSerializersSetCached,
  stringValueGetCached,
  testValueGetCached,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { DataStruct, type Node, objectPoolGetNode_VisitedMapTrue16Visited__ObjectPoolStorage } from "../../collections/pool.ts";
import { type AutoHashContext, HashMap, OfAutoHashContext8 } from "../../collections/zig-hash-map.ts";
import { PRINT_OBJECT_LIKE_PRETTY_FORMAT_TABLE } from "../../common/tables.ts";
import { ownWriteAll, ownWriteFmt, ownWriteStr } from "../../common/traits.ts";
import { AsFmt, FmtAdapterAsFmt, FmtAdapterAsFmtAsWrite, OfWriteFmtAdapterAsFmtAsWrite } from "../../io/write.ts";
import { BuildMessage } from "../../jsc/build-message.ts";
import { createUtf8ForJs, stringToJs } from "../../jsc/bun-string-jsc.ts";
import { JscFormatter, Tag as ConsoleObjectTag, TagResult as ConsoleObjectTagResult, tagPayloadFrom } from "../../jsc/console-object.ts";
import { domFormDataFromJs } from "../../jsc/domform-data.ts";
import { fromJsHostCall, fromJsHostCallGeneric, fromJsHostCallGeneric_UnitFn } from "../../jsc/host-fn.ts";
import {
  BUILTIN_NAME_Data,
  BUILTIN_NAME_Error,
  BUILTIN_NAME_Message,
  IndentScope,
  jscFromJs___ComptimeStringMapEVENTTYPEMAP,
} from "../../jsc/index.ts";
import { CreateJSFunctionOptions, jsFunctionCreate } from "../../jsc/jsfunction.ts";
import {
  jsGlobalObjectClearExceptionExceptTermination,
  jsGlobalObjectCreateRangeErrorInstance,
  jsGlobalObjectHasException,
  jsGlobalObjectThrowError,
  jsGlobalObjectThrowInvalidArgumentTypeValue,
  jsGlobalObjectThrowStackOverflow,
  jsGlobalObjectThrowTypeError,
  jsGlobalObjectThrowValue,
} from "../../jsc/jsglobal-object.ts";
import { jsObjectGetIndex } from "../../jsc/jsobject.ts";
import { PropertyIteratorOptions } from "../../jsc/jsproperty-iterator.ts";
import { jsStringViewToUtf8 } from "../../jsc/jsstring.ts";
import {
  JSTYPE_APIValueWrapper,
  JSTYPE_Array,
  JSTYPE_ArrayBuffer,
  JSTYPE_BigInt64Array,
  JSTYPE_BigUint64Array,
  JSTYPE_BooleanObject,
  JSTYPE_Cell,
  JSTYPE_CodeBlock,
  JSTYPE_CompiledClosure,
  JSTYPE_CompiledObject,
  JSTYPE_CustomGetterSetter,
  JSTYPE_DOMWrapper,
  JSTYPE_DataView,
  JSTYPE_DerivedArray,
  JSTYPE_DerivedStringObject,
  JSTYPE_ErrorInstance,
  JSTYPE_EvalExecutable,
  JSTYPE_Event,
  JSTYPE_FinalObject,
  JSTYPE_Float16Array,
  JSTYPE_Float32Array,
  JSTYPE_Float64Array,
  JSTYPE_FunctionExecutable,
  JSTYPE_GetterSetter,
  JSTYPE_GlobalLexicalEnvironment,
  JSTYPE_GlobalObject,
  JSTYPE_GlobalProxy,
  JSTYPE_HeapBigInt,
  JSTYPE_Int16Array,
  JSTYPE_Int32Array,
  JSTYPE_Int8Array,
  JSTYPE_InternalFunction,
  JSTYPE_JSCallee,
  JSTYPE_JSCellButterfly,
  JSTYPE_JSDate,
  JSTYPE_JSFunction,
  JSTYPE_JSPromise,
  JSTYPE_JSSourceCode,
  JSTYPE_LexicalEnvironment,
  JSTYPE_Map,
  JSTYPE_ModuleEnvironment,
  JSTYPE_ModuleNamespaceObject,
  JSTYPE_ModuleProgramExecutable,
  JSTYPE_NativeExecutable,
  JSTYPE_NumberObject,
  JSTYPE_Object,
  JSTYPE_ProgramExecutable,
  JSTYPE_ProxyObject,
  JSTYPE_RegExpObject,
  JSTYPE_Set,
  JSTYPE_SlimClosure,
  JSTYPE_SlimClosureWithProperties,
  JSTYPE_StrictEvalActivation,
  JSTYPE_String,
  JSTYPE_StringObject,
  JSTYPE_Symbol,
  JSTYPE_Uint16Array,
  JSTYPE_Uint32Array,
  JSTYPE_Uint8Array,
  JSTYPE_Uint8ClampedArray,
  JSTYPE_UnlinkedEvalCodeBlock,
  JSTYPE_UnlinkedFunctionCodeBlock,
  JSTYPE_UnlinkedFunctionExecutable,
  JSTYPE_UnlinkedModuleProgramCodeBlock,
  JSTYPE_UnlinkedProgramCodeBlock,
  JSTYPE_WeakMap,
  JSTYPE_WeakSet,
  JSTYPE_WithScope,
  type JSType,
  jsTypeIsFunction,
  jsTypeIsHidden,
  jsTypeIsObject,
  jsTypeIsStringLike,
  jsTypeTypedArrayName,
} from "../../jsc/jstype.ts";
import {
  jsValueArrayIterator,
  jsValueAsClassRef,
  jsValueAsNumber,
  jsValueCoerceToI32,
  jsValueCreateEmptyArray,
  jsValueCreateEmptyObject,
  jsValueFastGet,
  jsValueFromBoolean,
  jsValueGet2,
  jsValueGetClassName,
  jsValueGetDescription,
  jsValueGetIndex,
  jsValueGetLength,
  jsValueGetName,
  jsValueGetNameProperty,
  jsValueGetOwnTruthy,
  jsValueGetPrototype,
  jsValueGetProxyTarget,
  jsValueIsArray,
  jsValueIsBigInt,
  jsValueIsCallable,
  jsValueIsClass,
  jsValueIsCompiledGenerator,
  jsValueIsEmptyOrUndefinedOrNull,
  jsValueIsObject,
  jsValueIsPlaceholderForOmittedBuiltin,
  jsValueIsString,
  jsValueIsStringLiteral,
  jsValueIsSymbol,
  jsValueJsonStringify,
  jsValuePush,
  jsValuePut,
  jsValuePutIndex,
  jsValueSymbolFor,
  jsValueToBoolean,
  jsValueToBunString,
  jsValueToInt64,
  jsValueToUtf8,
} from "../../jsc/jsvalue.ts";
import { ResolveMessage } from "../../jsc/resolve-message.ts";
import { Blob } from "../../jsc/webcore-types.ts";
import type { EncodedSlice } from "../../model/core/string.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import {
  Bun__JestPrettyFormat__indent,
  Bun__JestPrettyFormat__printChild,
  Bun__JestPrettyFormat__printer,
} from "../../model/jsc/bindgen/made.ts";
import { JSPropertyIterator } from "../../model/jsc/js-property-iterator.ts";
import type { JSStringView } from "../../model/jsc/js-string.ts";
import { JSVALUE_FALSE, JSVALUE_NULL, JSVALUE_TRUE, JSVALUE_UNDEFINED, JSVALUE_ZERO, JSValue } from "../../model/jsc/js-value.ts";
import { boolTaken, f64Taken, u32Given, u32Taken, u8Taken, unitTaken } from "../../model/outside.ts";
import { forEachOfCollection, forEachProperty, hostObjectText, member } from "../../model/runtime/test-runner/pretty-format.ts";
import { Request } from "../../model/runtime/webcore/request.ts";
import { LocalKey2 } from "../../model/std/thread/local.ts";
import { BuildArtifact } from "../api/jsbundler.ts";
import { ThrownRuntimeErrorError } from "../error.ts";
import { printInSnapshot } from "./dom-format.ts";
import {
  Expect,
  ExpectAny,
  ExpectAnything,
  ExpectArrayContaining,
  ExpectCloseTo,
  ExpectCustomAsymmetricMatcher,
  ExpectMatcherUtils,
  ExpectObjectContaining,
  ExpectPromise,
  ExpectStringContaining,
  ExpectStringMatching,
  type Flags,
  flagsNot,
  flagsPromise_189,
  jsValueIsRegExp,
} from "./expect.ts";
import { isCalledByTestFile } from "./expect/add-equality-testers.ts";
import { Format, formatIsPrettyFormat } from "./snapshot.ts";
import { ImmediateObject } from "../timer/immediate-object.ts";
import { TimeoutObject } from "../timer/timeout-object.ts";
import { Response } from "../webcore/response.ts";

class CountedWriterAsWrite extends Write {
  constructor(readonly it: Pinned<CountedWriter>) {
    super();
  }

  writeAll(a: Bytes): void {
    this.it.writeAll(a);
  }

  flush(): void {
    utilFlush(this.it);
  }

  writtenLen(): usize {
    return writtenLen<Pinned<CountedWriter>>(this.it);
  }

  writeByte(a: u8): void {
    writeByte<Pinned<CountedWriter>>(this.it, a, ownWriteAll);
  }

  splatByteAll(a: u8, b: usize): void {
    splatByteAll2(this.it, a, b, ownWriteAll);
  }

  writeFmt(a: string): void {
    WriteWriteFmt<Pinned<CountedWriter>, typeof OfBridgeCountedWriterVecU8AsWrite_2>(this.it, a, OfBridgeCountedWriterVecU8AsWrite_2);
  }
}

class ExpectedTextAsWrite extends Write {
  constructor(readonly it: Pinned<ExpectedText>) {
    super();
  }

  writeAll(a: Bytes): void {
    this.it.writeAll(a);
  }

  flush(): void {
    utilFlush(this.it);
  }

  writtenLen(): usize {
    return writtenLen<Pinned<ExpectedText>>(this.it);
  }

  writeByte(a: u8): void {
    writeByte(this.it, a, ownWriteAll);
  }

  splatByteAll(a: u8, b: usize): void {
    splatByteAll2(this.it, a, b, ownWriteAll);
  }

  writeFmt(a: string): void {
    WriteWriteFmt<Pinned<ExpectedText>, typeof OfBridgeExpectedTextAsWrite_2>(this.it, a, OfBridgeExpectedTextAsWrite_2);
  }
}

const FROM_TABLE: Inline<Lasting<Tag[]>, 32> = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 8, 8, 14, 16, 15, 8, 17, 18, 19, 20, 8, 21, 22, 23, 8, 8, 8, 8,
];

/** Must match `SnapshotKind` in SnapshotFormat.cpp. */
const enum Kind {
  Object,
  Arguments,
  List,
  Map,
  Set,
  WeakMap,
  WeakSet,
  Date,
  Error,
  RegExp,
  /** A non-callable whose `Symbol.toStringTag` says Function. Real functions are printed before `Kind.of`. */
  Function,
  Symbol,
  Promise,
}

const KINDS: Lasting<Kind[]> = [
  Kind.Object,
  Kind.Arguments,
  Kind.List,
  Kind.Map,
  Kind.Set,
  Kind.WeakMap,
  Kind.WeakSet,
  Kind.Date,
  Kind.Error,
  Kind.RegExp,
  Kind.Function,
  Kind.Symbol,
  Kind.Promise,
];

const OF_KINDS_AT_HAND: Inline<Lasting<Kind[]>, 13> = KINDS.slice();

class ToDepthOfFormatter extends Ptr<u32> {
  constructor(private readonly it: Pinned<PrettyFormatFormatter>) {
    super();
  }

  get(): u32 {
    return this.it.depth;
  }

  set(x: u32): void {
    this.it.depth = x;
  }
}

class ToItemsOfFormatter extends Ptr<u32> {
  constructor(private readonly it: Pinned<PrettyFormatFormatter>) {
    super();
  }

  get(): u32 {
    return this.it.items;
  }

  set(x: u32): void {
    this.it.items = x;
  }
}

class ToQuoteStringsOfFormatter extends Ptr<boolean> {
  constructor(private readonly it: Pinned<PrettyFormatFormatter>) {
    super();
  }

  get(): boolean {
    return this.it.quoteStrings;
  }

  set(x: boolean): void {
    this.it.quoteStrings = x;
  }
}

let VISITED_OBJECT_POOL_DATA_HERE: PerThread<Pinned<LocalKey2<Pinned<DataStruct<Pinned<VisitedMap>>>>> | null> = null;
function __OBJECT_POOL_DATA(): Pinned<LocalKey2<Pinned<DataStruct<Pinned<VisitedMap>>>>> {
  return (VISITED_OBJECT_POOL_DATA_HERE ??= pinned(new LocalKey2<Pinned<DataStruct<Pinned<VisitedMap>>>>(atFirst().moved())));
}

function asymmetricMatcherFormatterAmfAddForNewLine<T extends AsymmetricMatcherFormatter>(self: T, n: usize): void {
  "use inline";
  if (self instanceof JscFormatter) return formatterAmfAddForNewLine(self, n);
  return self.amfAddForNewLine(n);
}

type AsymmetricMatcherFormatter = JscFormatter | PrettyFormatFormatter;

function FromFrom(eventType: EventType): string {
  "use inline";
  switch (eventType) {
    case EventType.Event:
      return "Event";
    case EventType.MessageEvent:
      return "MessageEvent";
    case EventType.CloseEvent:
      return "CloseEvent";
    case EventType.ErrorEvent:
      return "ErrorEvent";
    case EventType.OpenEvent:
      return "OpenEvent";
    default:
      return "Unknown";
  }
}

export const enum EventType {
  Event,
  MessageEvent,
  CloseEvent,
  ErrorEvent,
  OpenEvent,
  Unknown = 254,
}

function eventTypeLabel(self: EventType): Bytes {
  "use inline";
  switch (self) {
    case EventType.Event:
      return letters("event");
    case EventType.MessageEvent:
      return letters("message");
    case EventType.CloseEvent:
      return letters("close");
    case EventType.ErrorEvent:
      return letters("error");
    case EventType.OpenEvent:
      return letters("open");
    default:
      return letters("event");
  }
}

export const enum MessageLevel {
  Error = 2,
  Debug,
}

const REACT_19_ELEMENT: Bytes = bytesOf("react.transitional.element");

export class FormatOptions implements Value {
  constructor(
    readonly enableColors: boolean,
    readonly addNewline: boolean,
    readonly flush: boolean,
    readonly quoteStrings: boolean,
  ) {}
}

function atFirst(): Pinned<DataStruct<Pinned<VisitedMap>>> {
  return DataStruct.default();
}

export class CountedWriter implements Value {
  constructor(
    public writer: Pinned<Buf>,
    readonly length: Aim<usize>,
  ) {}

  writeAll(this: Pinned<CountedWriter>, buf: Bytes): void {
    "use inline";
    aim<usize>(this.length, aimed<usize>(this.length) + buf.length);
    vecWriteAll(this.writer, buf);
  }
}

export function jestPrettyFormatFormat(
  level: MessageLevel,
  vals: Lasting<JSValue[]>,
  len: usize,
  writer: Pinned<Buf>,
  options: FormatOptions,
): void {
  // Nested values re-enter the formatter through `ConsoleFormatter::printAs`
  // with a `FmtAdapter<AsFmt>` sink; adapt the caller's writer to that same
  // type up front so the whole `Formatter` tree is instantiated once.
  const flush = options.flush;
  const length: Gc<Ref<usize>> = new Ref<usize>(0);
  const counted = pinned(new CountedWriter(writer, new ToRef<usize>(length)));
  const bridge = AsFmt.new(new CountedWriterAsWrite(counted));
  const adapted = FmtAdapterAsFmt.new(bridge);
  const result = failureOf(
    () => jestPrettyFormatFormatAdapted(level, vals, len, adapted, options, new ToRef<usize>(length)),
    ThrownJsError,
  );
  // `FmtAdapter.flush` can't reach `writer`; do the requested flush here.
  if (flush) failureOf(() => utilFlush<Pinned<Buf>>(writer), ThrownErrorError);
  if (result instanceof ThrownJsError) throw result;
}

export class EVENTTYPEMAP implements Value {
  get(key: Bytes): EventType | null {
    const all: Lasting<EventType[]> = [
      VALUES_EVENT_TYPE_MAP[0],
      VALUES_EVENT_TYPE_MAP[1],
      VALUES_EVENT_TYPE_MAP[2],
      VALUES_EVENT_TYPE_MAP[3],
      VALUES_EVENT_TYPE_MAP[4],
    ];
    const at = eventtypemapKeyIndex(key);
    return at < 5 ? all[at] : null;
  }

  lookup(key: Bytes): EventType | null {
    return this.get(key);
  }
}

const EVENT_TYPE_MAP: EVENTTYPEMAP = new EVENTTYPEMAP();

const VALUES_EVENT_TYPE_MAP: [EventType, EventType, EventType, EventType, EventType] = [
  EventType.Event,
  EventType.MessageEvent,
  EventType.CloseEvent,
  EventType.ErrorEvent,
  EventType.OpenEvent,
];

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function eventtypemapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 4:
      if (isText(key, "open")) return 4;
      return 0xffffffff;
    case 5:
      if (isText(key, "close")) return 2;
      if (isText(key, "error")) return 3;
      if (isText(key, "event")) return 0;
      return 0xffffffff;
    case 7:
      if (isText(key, "message")) return 1;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

function jestPrettyFormatFormatAdapted(
  level: MessageLevel,
  vals: Lasting<JSValue[]>,
  len: usize,
  writer: Pinned<FmtAdapterAsFmt>,
  options: FormatOptions,
  outputLength: Aim<usize>,
): void {
  let fmt: Pinned<PrettyFormatFormatter>;
  // `impl Drop for Formatter` below releases the pool map — the pool
  // node is acquired lazily inside `printAs` and swapped back on every
  // exit path of this function (early return, `?` propagation, happy path).
  if (len === 1) {
    fmt = PrettyFormatFormatter.new();
    fmt.quoteStrings = options.quoteStrings;
    fmt.outputLength = outputLength;
    const tag = tagGet(vals[0]);
    if (tag.tag === Tag.String) {
      if (options.enableColors) {
        if (level === MessageLevel.Error) failureOf(() => writer.writeAll(letters("\u001b[0m\u001b[31m")), ThrownErrorError);
        fmt.format(tag, writer, vals[0], true);
        if (level === MessageLevel.Error) failureOf(() => writer.writeAll(letters("\u001b[0m")), ThrownErrorError);
      } else {
        fmt.format(tag, writer, vals[0], false);
      }
      if (options.addNewline) failureOf(() => writer.writeAll(letters("\n")), ThrownErrorError);
    } else {
      // The flush must fire on `?` propagation too. Wrap the
      // fallible body and flush before bubbling the result.
      let result: true | ThrownJsError;
      try {
        if (options.enableColors) fmt.format(tag, writer, vals[0], true);
        else fmt.format(tag, writer, vals[0], false);
        if (options.addNewline) failureOf(() => writer.writeAll(letters("\n")), ThrownErrorError);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        result = e;
      }
      if (options.flush) failureOf(() => utilFlush(writer), ThrownErrorError);
      if (result instanceof ThrownJsError) throw result;
    }
    failureOf(() => utilFlush(writer), ThrownErrorError);
    return;
  }
  // The flush must fire on every exit including `?` propagation from
  // `Tag.get` / `fmt.format`. Wrap the fallible body and flush before bubbling.
  fmt = PrettyFormatFormatter.new();
  fmt.remainingValues = subarray(vals, 1, len);
  fmt.quoteStrings = options.quoteStrings;
  fmt.outputLength = outputLength;
  let result: true | ThrownJsError;
  try {
    let thisValue = vals[0];
    let any_: boolean = false;
    let tag: TagResult;
    if (options.enableColors) {
      if (level === MessageLevel.Error) failureOf(() => writer.writeAll(letters("\u001b[0m\u001b[31m")), ThrownErrorError);
      for (;;) {
        if (any_) failureOf(() => writer.writeAll(letters(" ")), ThrownErrorError);
        any_ = true;
        tag = tagGet(thisValue);
        if (tag.tag === Tag.String && fmt.remainingValues.length !== 0) tag = tag.withTag(Tag.StringPossiblyFormatted);
        fmt.format(tag, writer, thisValue, true);
        if (fmt.remainingValues.length === 0) break;
        thisValue = fmt.remainingValues[0];
        fmt.remainingValues = subarray(fmt.remainingValues, 1);
      }
      if (level === MessageLevel.Error) failureOf(() => writer.writeAll(letters("\u001b[0m")), ThrownErrorError);
    } else {
      for (;;) {
        if (any_) failureOf(() => writer.writeAll(letters(" ")), ThrownErrorError);
        any_ = true;
        tag = tagGet(thisValue);
        if (tag.tag === Tag.String && fmt.remainingValues.length !== 0) tag = tag.withTag(Tag.StringPossiblyFormatted);
        fmt.format(tag, writer, thisValue, false);
        if (fmt.remainingValues.length === 0) break;
        thisValue = fmt.remainingValues[0];
        fmt.remainingValues = subarray(fmt.remainingValues, 1);
      }
    }
    if (options.addNewline) failureOf(() => writer.writeAll(letters("\n")), ThrownErrorError);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    result = e;
  }
  if (options.flush) failureOf(() => utilFlush(writer), ThrownErrorError);
  // map_node release handled by `impl Drop for Formatter`.
  if (result instanceof ThrownJsError) throw result;
}

export class __ObjectPoolStorage implements Value {
  static with(
    f: (a: Pinned<DataStruct<Pinned<VisitedMap>>>) => Pinned<Node<Pinned<VisitedMap>>> | null,
  ): Pinned<Node<Pinned<VisitedMap>>> | null {
    "use inline";
    const cell = __OBJECT_POOL_DATA().value;
    return f(cell);
  }
}

export class VisitedMap implements Value {
  constructor(readonly value: Inline<Pinned<HashMap<JSValue, true, AutoHashContext, typeof OfAutoHashContext8>>>) {}

  moved(): VisitedMap {
    return new VisitedMap(this.value.moved());
  }

  become(this: Pinned<VisitedMap>, other: VisitedMap): void {
    this.value.become(other.value);
  }

  static default(): Pinned<VisitedMap> {
    return new VisitedMap(HashMap.default2(OfAutoHashContext8));
  }

  static init(): Pinned<VisitedMap> {
    return VisitedMap.default();
  }

  reset(this: Pinned<VisitedMap>): void {
    this.value.clear();
  }
}

export class PrettyFormatFormatter implements Value {
  constructor(
    public remainingValues: Lasting<JSValue[]>,
    readonly map: Inline<Pinned<VisitedMap>>,
    /** Lazily acquired from `visited::Pool`; released back in `Drop`. */
    public mapNode: Pinned<Node<Pinned<VisitedMap>>> | null,
    public indent: u32,
    public quoteStrings: boolean,
    public failed: boolean,
    public estimatedLineLength: usize,
    readonly alwaysNewlineScope: boolean,
    public snapshotFormat: Format,
    /** Set by `did_older_bun_print`. The cell turns true once the output has diverged, so printing can stop. */
    public likeOlderBun: Aim<boolean> | null,
    public sameAsOlderBun: boolean,
    /** Bytes written so far. Only failure messages track it. */
    public outputLength: Aim<usize> | null,
    public ancestors: ObjectList,
    public copied: usize,
    public printBasicPrototype: boolean,
    public printFunctionName: boolean,
    public serializers: JSValue | null,
    public config: JSValue | null,
    /** Print the way Vitest's `inspect()` does: one line, single quotes, unsorted unquoted keys, function names. */
    public isInline: boolean,
    public depth: u32,
    public maxDepth: u32,
    public maxWidth: u32,
    public callToJson: boolean,
    public items: u32,
    /** Vitest's `_outputLengthPerDepth`. Only tracked when `isInline`. */
    readonly outputAtDepth: Inline<Lasting<usize[]>, 12>,
  ) {}

  amfQuoteStrings(this: Pinned<PrettyFormatFormatter>): Aim<boolean> {
    return new ToQuoteStringsOfFormatter(this);
  }

  print(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, value: JSValue, indent: u32, depth: u32): void {
    if (formatIsPrettyFormat(this.snapshotFormat)) {
      const lhs = this.indent;
      this.indent = indent;
      const lhs2 = this.depth;
      this.depth = depth;
      const result = failureOf(() => this.printLikePrettyFormat(out, value, false), ThrownJsError);
      this.indent = lhs;
      this.depth = lhs2;
      if (result instanceof ThrownJsError) throw result;
      return;
    }
    const tag = tagGet(value);
    const bridge = AsFmt.new(new VecU8AsWrite(out));
    const writer = FmtAdapterAsFmt.new(bridge);
    const { indent: prevIndent, quoteStrings: prevQuoteStrings } = this;
    this.indent = indent;
    this.quoteStrings = true;
    const result = failureOf(() => this.format(tag, writer, value, false), ThrownJsError);
    this.indent = prevIndent;
    this.quoteStrings = prevQuoteStrings;
    if (result instanceof ThrownJsError) throw result;
  }

  hostCheckLength(this: Pinned<PrettyFormatFormatter>, printed: usize, copied: usize): void {
    "use inline";
    this.checkLength(printed);
    this.countCopied(copied);
  }

  static new(): Pinned<PrettyFormatFormatter> {
    return new PrettyFormatFormatter(
      /* remainingValues */ [],
      VisitedMap.default().moved(),
      /* mapNode */ null,
      /* indent */ 0,
      /* quoteStrings */ false,
      /* failed */ false,
      /* estimatedLineLength */ 0,
      /* alwaysNewlineScope */ false,
      Format.Bun,
      /* likeOlderBun */ null,
      /* sameAsOlderBun */ true,
      /* outputLength */ null,
      /* ancestors */ ObjectList.default(),
      /* copied */ 0,
      /* printBasicPrototype */ false,
      /* printFunctionName */ false,
      /* serializers */ null,
      /* config */ null,
      /* isInline */ false,
      /* depth */ 0,
      /* maxDepth */ 0xffffffff,
      /* maxWidth */ 0xffffffff,
      /* callToJson */ true,
      /* items */ 0,
      /* outputAtDepth */ new Array<usize>(12).fill(0),
    );
  }

  quotingStrings(this: Pinned<PrettyFormatFormatter>, quoteStrings: boolean): Pinned<SetForScope<Pinned<PrettyFormatFormatter>, boolean>> {
    return SetForScope.new<Pinned<PrettyFormatFormatter>, boolean>(this, this_ => new ToQuoteStringsOfFormatter(this_), quoteStrings);
  }

  goodTimeForANewLine(this: Pinned<PrettyFormatFormatter>): boolean {
    "use inline";
    if (this.estimatedLineLength > 80) {
      this.resetLine();
      return true;
    }
    return false;
  }

  resetLine(this: Pinned<PrettyFormatFormatter>): void {
    this.estimatedLineLength = this.indent * 2;
  }

  addForNewLine(this: Pinned<PrettyFormatFormatter>, len: usize): void {
    this.estimatedLineLength = saturatingAddUsize(this.estimatedLineLength, len);
  }

  writeWithFormatting<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    this: Pinned<PrettyFormatFormatter>,
    writer_: Pinned<FmtAdapterAsFmt>,
    slice_: Bytes,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): void {
    const writer = WrappedWriterWriteFmtAdapterAsFmt.new(writer_);
    let slice = slice_;
    let i: u32 = 0;
    let len: u32 = slice.length >>> 0;
    while (i < len) {
      const item = slice[i];
      if (item === ch("%")) {
        i = (i + 1) >>> 0;
        if (i >= len) break;
        const sliceItem = slice[i];
        let token: Tag;
        switch (sliceItem) {
          case ch("s"):
            token = Tag.String;
            break;
          case ch("f"):
            token = Tag.Double;
            break;
          case ch("o"):
            token = Tag.Undefined;
            break;
          case ch("O"):
            token = Tag.Object;
            break;
          case ch("d"):
          case ch("i"):
            token = Tag.Integer;
            break;
          default:
            i = (i + 1) >>> 0;
            continue;
        }
        // Flush everything up to the %
        const end = slice.subarray(0, i - 1);
        writer.writeAll(end);
        const advance = Math.min(i + 1, slice.length);
        slice = slice.subarray(advance);
        i = 0;
        len = slice.length >>> 0;
        const nextValue = this.remainingValues[0];
        this.remainingValues = subarray(this.remainingValues, 1);
        const tag = token as Tag;
        let r: true | ThrownJsError;
        switch (tag) {
          case Tag.String:
            r = failureOf(() => this.printAs(writer.ctx, nextValue, nextValue.jsType(), Tag.String, enableAnsiColors), ThrownJsError);
            break;
          case Tag.Double:
            r = failureOf(() => this.printAs(writer.ctx, nextValue, nextValue.jsType(), Tag.Double, enableAnsiColors), ThrownJsError);
            break;
          case Tag.Object:
            r = failureOf(() => this.printAs(writer.ctx, nextValue, nextValue.jsType(), Tag.Object, enableAnsiColors), ThrownJsError);
            break;
          case Tag.Integer:
            r = failureOf(() => this.printAs(writer.ctx, nextValue, nextValue.jsType(), Tag.Integer, enableAnsiColors), ThrownJsError);
            break;
          case Tag.Undefined: {
            // undefined is overloaded to mean the '%o" field
            const tag = caught(() => tagGet(nextValue), ThrownJsError);
            if (!(tag instanceof ThrownJsError)) {
              const result2 = failureOf(() => this.format(tag, writer.ctx, nextValue, enableAnsiColors), ThrownJsError);
              r = result2;
            } else {
              return;
            }
            break;
          }
          default:
            unreachable();
        }
        if (r instanceof ThrownJsError) return;
        if (this.remainingValues.length === 0) break;
      } else if (item === ch("\\")) {
        i = (i + 1) >>> 0;
        if (i >= len) break;
        if (slice[i] === ch("%")) i = (i + 2) >>> 0;
      }
      i = (i + 1) >>> 0;
    }
    if (slice.length !== 0) writer.writeAll(slice);
  }

  writeIndent(this: Pinned<PrettyFormatFormatter>, writer: Pinned<FmtAdapterAsFmt>): void {
    const indent = Math.min(this.indent, 32);
    const buf = repeated(ch(" "), 64);
    let totalRemain: usize = indent;
    while (totalRemain > 0) {
      const written = Math.min(totalRemain, 32);
      writer.writeAll(buf.subarray(0, written * 2));
      totalRemain = Math.max(totalRemain - written, 0);
    }
  }

  printComma<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    this: Pinned<PrettyFormatFormatter>,
    writer: Pinned<FmtAdapterAsFmt>,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): void {
    "use inline";
    writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[0m\u001b[2m,\u001b[0m" : ","));
    this.estimatedLineLength++;
  }

  printAs<ENABLE_ANSI_COLORS extends Exact<boolean>, KIND extends Exact<Tag>>(
    this: Pinned<PrettyFormatFormatter>,
    writer_: Pinned<FmtAdapterAsFmt>,
    value: JSValue,
    jsType: JSType,
    kind: KIND,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): void {
    if (this.failed) return;
    if (!isSafeToRecurse(init())) {
      this.failed = true;
      throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    }
    const writer = WrappedWriterWriteFmtAdapterAsFmt.new(writer_);
    if (tagCanHaveCircularReferences(kind)) {
      if (this.mapNode === null) {
        // `Drop` puts the map back, so the pooled allocation is retained across uses.
        const node = objectPoolGetNode_VisitedMapTrue16Visited__ObjectPoolStorage();
        node.data.value.clear();
        const old = pinned(node.data.moved());
        node.data.become(VisitedMap.default());
        this.map.become(old);
        this.mapNode = node;
      }
      const entry = this.map.value.getOrPutTrue(value);
      if (entry.foundExisting) {
        writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[0m\u001b[36m[Circular]\u001b[0m" : "[Circular]"));
        if (writer.failed) this.failed = true;
        return;
      }
    }
    // Wrap the match in a closure and unconditionally
    // call `this.map.remove(&value)` after it returns (Ok or Err). A scopeguard
    // cannot be used here because it would hold `&mut self` across the match body.
    let result: true | ThrownJsError;
    try {
      const f = (): void => {
        switch (kind) {
          case Tag.StringPossiblyFormatted: {
            const str = jsValueToUtf8(value);
            const slice = utf8BytesSlice(str);
            this.addForNewLine(slice.length);
            this.writeWithFormatting(writer.ctx, slice, enableAnsiColors);
            break;
          }
          case Tag.String: {
            const view = value.toJsStringView();
            const str = view.view.toEncodedSlice();
            this.addForNewLine(str.len);
            if (value.jsType() === JSTYPE_StringObject || value.jsType() === JSTYPE_DerivedStringObject) {
              if (str.len === 0) {
                writer.writeAll(letters("String {}"));
                return;
              }
              if (this.indent === 0 && str.len > 0) writer.writeAll(letters("\n"));
              writer.writeAll(letters("String {\n"));
              const this_ = IndentScope.new(this);
              try {
                this_.value.resetLine();
                unfailing(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                const length = str.len;
                for (let i = 0; i < length; i++) {
                  const unit = encodedSliceCharAt(str, i);
                  writer.print(`"${i}": "${displayed(utf16([unit]))}",\n`);
                  if (i !== length - 1) unfailing(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                }
                this_.value.resetLine();
                writer.writeAll(letters("}\n"));
                return;
              } finally {
                this_.drop();
              }
            }
            if (this.quoteStrings && jsType !== JSTYPE_RegExpObject) {
              if (str.len === 0) {
                writer.writeAll(letters('""'));
                return;
              }
              if (enableAnsiColors) writer.writeAll(letters("\u001b[0m\u001b[32m"));
              let hasNewline: boolean = false;
              if (encodedSliceIndexOfAny(str, letters("\n\r")) !== null) {
                hasNewline = true;
                writer.writeAll(letters("\n"));
              }
              writer.writeAll(letters('"'));
              let remaining = str;
              // `EncodedSlice.charAt` returns u16; use explicit u16
              // consts so the match arms type-check.
              for (;;) {
                const i = encodedSliceIndexOfAny(remaining, letters("\\\r"));
                if (i === null) break;
                const char = encodedSliceCharAt(remaining, i);
                if (char === BACKSLASH) {
                  const formatter = new Formatter();
                  encodedSliceFmt(remaining.substringWithLen(0, i), formatter);
                  writer.print(`${formatter.text}\\`);
                  remaining = encodedSliceSubstring(remaining, i + 1);
                } else if (char === CR) {
                  if (i + 1 < remaining.len && encodedSliceCharAt(remaining, i + 1) === LF) {
                    const formatter = new Formatter();
                    encodedSliceFmt(remaining.substringWithLen(0, i), formatter);
                    writer.print(formatter.text);
                  } else {
                    const formatter = new Formatter();
                    encodedSliceFmt(remaining.substringWithLen(0, i), formatter);
                    writer.print(`${formatter.text}\n`);
                  }
                  remaining = encodedSliceSubstring(remaining, i + 1);
                } else {
                  unreachable();
                }
              }
              const formatter = new Formatter();
              encodedSliceFmt(remaining, formatter);
              writer.print(formatter.text);
              writer.writeAll(letters('"'));
              if (hasNewline) writer.writeAll(letters("\n"));
              if (enableAnsiColors) writer.writeAll(letters("\u001b[0m"));
              return;
            }
            if (jsType === JSTYPE_RegExpObject && enableAnsiColors) writer.print(enableAnsiColors ? "\u001b[0m\u001b[31m" : "");
            if (str.is16bit()) {
              // streaming print
              writer.print(formatted(f => encodedSliceFmt(str, f)));
            } else if (isAllAscii(str.bytes)) {
              // fast path
              writer.writeAll(str.bytes);
            } else if (str.len > 0) {
              // slow path
              const buf = pinned(allocateLatin1IntoUtf8WithList(new Buf(str.len), 0, str.bytes));
              if (buf.length !== 0) writer.writeAll(buf.bytes());
            }
            if (jsType === JSTYPE_RegExpObject && enableAnsiColors) writer.print(enableAnsiColors ? "\u001b[0m" : "");
            break;
          }
          case Tag.Integer: {
            const int_ = jsValueToInt64(value);
            this.addForNewLine(i64DigitCount(int_));
            writer.print(`${enableAnsiColors ? "\u001b[0m\u001b[33m" : ""}${int_}${enableAnsiColors ? "\u001b[0m" : ""}`);
            break;
          }
          case Tag.BigInt: {
            const view = value.toJsStringView();
            const outStr = view.view.latin1();
            this.addForNewLine(outStr.length);
            writer.print(`${enableAnsiColors ? "\u001b[0m\u001b[33m" : ""}${asUtf8(outStr)}n${enableAnsiColors ? "\u001b[0m" : ""}`);
            break;
          }
          case Tag.Double: {
            if (value.isCell()) {
              this.printAs(writer.ctx, value, JSTYPE_Object, Tag.Object, enableAnsiColors);
              return;
            }
            const num = jsValueAsNumber(value);
            if (numberIsInfinite(+num) && numberIsSignPositive(+num)) {
              this.addForNewLine(8);
              writer.print(`${enableAnsiColors ? "\u001b[0m\u001b[33m" : ""}Infinity${enableAnsiColors ? "\u001b[0m" : ""}`);
            } else if (numberIsInfinite(+num) && numberIsSignNegative(+num)) {
              this.addForNewLine(9);
              writer.print(`${enableAnsiColors ? "\u001b[0m\u001b[33m" : ""}-Infinity${enableAnsiColors ? "\u001b[0m" : ""}`);
            } else if (!rawEquals(num, num)) {
              this.addForNewLine(3);
              writer.print(`${enableAnsiColors ? "\u001b[0m\u001b[33m" : ""}NaN${enableAnsiColors ? "\u001b[0m" : ""}`);
            } else {
              // WTF::dtoa drops the sign bit on -0; preserve it.
              const dtoaBuf = zeros(124);
              const dtoa = FormatDouble.dtoaWithNegativeZero(dtoaBuf, num);
              this.addForNewLine(dtoa.length);
              writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[0m\u001b[33m" : ""));
              writer.writeAll(dtoa);
              writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[0m" : ""));
            }
            break;
          }
          case Tag.Undefined:
            this.addForNewLine(9);
            writer.print(`${enableAnsiColors ? "\u001b[0m\u001b[2m" : ""}undefined${enableAnsiColors ? "\u001b[0m" : ""}`);
            break;
          case Tag.Null:
            this.addForNewLine(4);
            writer.print(`${enableAnsiColors ? "\u001b[0m\u001b[33m" : ""}null${enableAnsiColors ? "\u001b[0m" : ""}`);
            break;
          case Tag.Symbol: {
            const description = jsValueGetDescription(value);
            this.addForNewLine(6);
            if (!description.isEmpty()) {
              this.addForNewLine(description.getLength() + 2);
              writer.print(
                `${enableAnsiColors ? "\u001b[0m\u001b[34m" : ""}Symbol(${formatted(f => description.fmt2(f))})${enableAnsiColors ? "\u001b[0m" : ""}`,
              );
            } else {
              writer.print(`${enableAnsiColors ? "\u001b[0m\u001b[34m" : ""}Symbol${enableAnsiColors ? "\u001b[0m" : ""}`);
            }
            break;
          }
          case Tag.Error: {
            const classname = jsValueGetClassName(value);
            let messageString = CoreString.EMPTY();
            const messageProp = jsValueFastGet(value, BUILTIN_NAME_Message);
            if (messageProp !== null) messageString = jsValueToBunString(messageProp);
            if (messageString.isEmpty()) {
              writer.print(`[${formatted(f => classname.fmt2(f))}]`);
              return;
            }
            const formatter = new Formatter();
            classname.fmt2(formatter);
            const formatter2 = new Formatter();
            messageString.fmt2(formatter2);
            writer.print(`[${formatter.text}: ${formatter2.text}]`);
            return;
          }
          case Tag.Class: {
            // Older versions printed a mock function, `URL` and the like as `[class Function]`.
            const wasFunction =
              value.jsType() === JSTYPE_InternalFunction &&
              isSomeAnd(value.getClassInfoName(), classInfoName => !isText(classInfoName, "Function"));
            let printable: CoreString;
            if (wasFunction && this.likeOlderBun !== null) {
              printable = CoreString.static(letters("Function"));
            } else {
              this.sameAsOlderBun &&= !wasFunction;
              printable = jsValueGetClassName(value);
            }
            this.addForNewLine(printable.getLength());
            if (printable.isEmpty()) {
              writer.print(`${enableAnsiColors ? "\u001b[36m" : ""}[class]${enableAnsiColors ? "\u001b[0m" : ""}`);
            } else {
              const formatter = new Formatter();
              printable.fmt2(formatter);
              writer.print(`${enableAnsiColors ? "\u001b[36m" : ""}[class ${formatter.text}]${enableAnsiColors ? "\u001b[0m" : ""}`);
            }
            break;
          }
          case Tag.Function: {
            const printable = jsValueIsPlaceholderForOmittedBuiltin(value) ? jsValueGetName(value) : jsValueGetNameProperty(value);
            if (printable.isEmpty()) {
              writer.print(`${enableAnsiColors ? "\u001b[36m" : ""}[Function]${enableAnsiColors ? "\u001b[0m" : ""}`);
            } else {
              writer.print(
                `${enableAnsiColors ? "\u001b[36m" : ""}[Function: ${formatted(f => printable.fmt2(f))}]${enableAnsiColors ? "\u001b[0m" : ""}`,
              );
            }
            break;
          }
          case Tag.Array: {
            const len = int(jsValueGetLength(value) & 0xffffffffn);
            if (len === 0) {
              writer.writeAll(letters("[]"));
              this.addForNewLine(2);
              return;
            }
            if (this.indent === 0) writer.writeAll(letters("\n"));
            {
              using indented = IndentScope.new(this);
              using quoting = indented.value.quotingStrings(true);
              const this_ = quoting.target;
              this_.addForNewLine(2);
              const element = jsValueGetIndex(value, 0);
              const tag = tagGet(element);
              this_.resetLine();
              writer.writeAll(letters("["));
              writer.writeAll(letters("\n"));
              unfailing(() => this_.writeIndent(writer.ctx), ThrownErrorError);
              this_.addForNewLine(1);
              this_.format(tag, writer.ctx, element, enableAnsiColors);
              if (jsTypeIsStringLike(tag.cell)) {
                // The `<r>` reset must come AFTER the trailing `\n`
                // to keep byte-for-byte parity with colored output.
                if (enableAnsiColors) writer.writeAll(letters("\u001b[0m"));
              }
              if (len === 1) unfailing(() => this_.printComma(writer.ctx, enableAnsiColors), ThrownErrorError);
              let i: u32 = 1;
              while (i < len) {
                unfailing(() => this_.printComma(writer.ctx, enableAnsiColors), ThrownErrorError);
                writer.writeAll(letters("\n"));
                unfailing(() => this_.writeIndent(writer.ctx), ThrownErrorError);
                const element = jsValueGetIndex(value, i);
                const tag = tagGet(element);
                this_.format(tag, writer.ctx, element, enableAnsiColors);
                if (jsTypeIsStringLike(tag.cell)) {
                  if (enableAnsiColors) writer.writeAll(letters("\u001b[0m"));
                }
                if (i === (len - 1) >>> 0) unfailing(() => this_.printComma(writer.ctx, enableAnsiColors), ThrownErrorError);
                i = (i + 1) >>> 0;
              }
            }
            this.resetLine();
            writer.writeAll(letters("\n"));
            failureOf(() => this.writeIndent(writer.ctx), ThrownErrorError);
            writer.writeAll(letters("]"));
            if (this.indent === 0) writer.writeAll(letters("\n"));
            this.resetLine();
            this.addForNewLine(1);
            break;
          }
          case Tag.Private: {
            // Per-type `writeFormat` dispatch for Bun-native cells.
            // Downcast via the `JsClass`/FFI hooks on each type; the `writeFormat`
            // bodies re-enter this formatter through the `ConsoleFormatter` impl
            // below for nested values, so the byte sink is wrapped in `AsFmt` (a
            // `core::fmt::Write` view of the same writer).
            const text = hostObjectText(value, this.indent);
            if (text !== null) {
              writer.writeAll(text);
              return;
            }
            const response = jsValueAsClassRef<Response, typeof Response>(value, Response);
            if (response !== null) {
              const bridge = AsFmt.new(
                new FmtAdapterAsFmtAsWrite<typeof OfWriteFmtAdapterAsFmtAsWrite, FmtAdapterAsFmt>(
                  writer.ctx,
                  OfWriteFmtAdapterAsFmtAsWrite,
                ),
              );
              absent("bun_runtime::webcore::response::write_format");
            }
            const request = jsValueAsClassRef<Request, typeof Request>(value, Request);
            if (request !== null) {
              const bridge = AsFmt.new(
                new FmtAdapterAsFmtAsWrite<typeof OfWriteFmtAdapterAsFmtAsWrite, FmtAdapterAsFmt>(
                  writer.ctx,
                  OfWriteFmtAdapterAsFmtAsWrite,
                ),
              );
              absent("bun_runtime::webcore::request::write_format");
            }
            const build = jsValueAsClassRef<BuildArtifact, typeof BuildArtifact>(value, BuildArtifact);
            if (build !== null) {
              const bridge = AsFmt.new(
                new FmtAdapterAsFmtAsWrite<typeof OfWriteFmtAdapterAsFmtAsWrite, FmtAdapterAsFmt>(
                  writer.ctx,
                  OfWriteFmtAdapterAsFmtAsWrite,
                ),
              );
              if (build.native.writeFormat(value, this, bridge, enableAnsiColors) === null) {
                this.failed = true;
                // TODO: make this better
                // TODO: make this better
                // TODO: make this better
                // TODO: make this better
                if (!jsGlobalObjectHasException()) {
                  throw new ThrownJsError(
                    jsGlobalObjectThrowError<CoreError>({ kind: ErrorTag.FmtError }, "failed to print BuildArtifact", errorName),
                  );
                }
                throw new ThrownJsError(JsError.Thrown);
              }
              // Return BEFORE the remove() cleanup below is reached,
              // so the parent frame's entry stays in the map.
              return;
            }
            const blob = jsValueAsClassRef<Blob, typeof Blob>(value, Blob);
            if (blob !== null) {
              const bridge = AsFmt.new(
                new FmtAdapterAsFmtAsWrite<typeof OfWriteFmtAdapterAsFmtAsWrite, FmtAdapterAsFmt>(
                  writer.ctx,
                  OfWriteFmtAdapterAsFmtAsWrite,
                ),
              );
              absent("bun_runtime::webcore::blob::write_format");
            }
            if (domFormDataFromJs(value) !== null) {
              const toJsonFunction = jsValueGet2(value, "toJSON");
              if (toJsonFunction !== null && jsValueIsCallable(toJsonFunction)) {
                this.addForNewLine(19);
                writer.writeAll(
                  bytesOf(enableAnsiColors ? "\u001b[0m\u001b[34mFormData\u001b[0m \u001b[2m(entries)\u001b[0m " : "FormData (entries) "),
                );
                this.printAs(writer.ctx, toJsonFunction.withCall(value, []), JSTYPE_Object, Tag.Object, enableAnsiColors);
                return;
              }
              this.printAs(writer.ctx, value, JSTYPE_Event, Tag.Object, enableAnsiColors);
              return;
            }
            const timer = jsValueAsClassRef<TimeoutObject, typeof TimeoutObject>(value, TimeoutObject);
            if (timer !== null) {
              this.addForNewLine(12 + u64DigitCount(timer.native.id));
              absent("bun_runtime::timer::timeout_object::repeats");
            }
            const immediate = jsValueAsClassRef<ImmediateObject, typeof ImmediateObject>(value, ImmediateObject);
            if (immediate !== null) {
              this.addForNewLine(14 + u64DigitCount(immediate.native.id));
              writer.print(
                `${enableAnsiColors ? "\u001b[0m\u001b[34m" : ""}Immediate${enableAnsiColors ? "\u001b[0m" : ""} ${enableAnsiColors ? "\u001b[2m" : ""}(#${enableAnsiColors ? "\u001b[33m" : ""}${immediate.native.id}${enableAnsiColors ? "\u001b[0m" : ""}${enableAnsiColors ? "\u001b[2m" : ""})${enableAnsiColors ? "\u001b[0m" : ""}`,
              );
              return;
            }
            const buildLog = jsValueAsClassRef<BuildMessage, typeof BuildMessage>(value, BuildMessage);
            if (buildLog !== null) {
              const bridge = AsFmt.new(
                new FmtAdapterAsFmtAsWrite<typeof OfWriteFmtAdapterAsFmtAsWrite, FmtAdapterAsFmt>(
                  writer.ctx,
                  OfWriteFmtAdapterAsFmtAsWrite,
                ),
              );
              buildLog.native.msg.writeFormat(bridge, enableAnsiColors, ownWriteStr);
              return;
            }
            const resolveLog = jsValueAsClassRef<ResolveMessage, typeof ResolveMessage>(value, ResolveMessage);
            if (resolveLog !== null) {
              const bridge = AsFmt.new(
                new FmtAdapterAsFmtAsWrite<typeof OfWriteFmtAdapterAsFmtAsWrite, FmtAdapterAsFmt>(
                  writer.ctx,
                  OfWriteFmtAdapterAsFmtAsWrite,
                ),
              );
              resolveLog.native.msg.writeFormat(bridge, enableAnsiColors, ownWriteStr);
              return;
            }
            if (
              jestPrettyFormatPrintAsymmetricMatcher<
                Pinned<PrettyFormatFormatter>,
                Pinned<FmtAdapterAsFmt>,
                ENABLE_ANSI_COLORS,
                WrappedWriterWriteFmtAdapterAsFmt
              >(
                this,
                writer,
                value,
                enableAnsiColors,
                (
                  prettyFormatFormatter: Pinned<PrettyFormatFormatter>,
                  tag: ConsoleObjectTag,
                  w: Pinned<FmtAdapterAsFmt>,
                  v: JSValue,
                  cell: JSType,
                ): void => prettyFormatFormatter.amfPrintAs(tag, w, v, cell, enableAnsiColors),
                ownWriteAll,
                ownWriteFmt,
              )
            )
              return;
            if (jsType !== JSTYPE_DOMWrapper) {
              if (jsValueIsCallable(value)) {
                this.printAs(writer.ctx, value, jsType, Tag.Function, enableAnsiColors);
                return;
              }
              this.printAs(writer.ctx, value, jsType, Tag.Object, enableAnsiColors);
              return;
            }
            this.printAs(writer.ctx, value, JSTYPE_Event, Tag.Object, enableAnsiColors);
            return;
          }
          case Tag.NativeCode:
            this.addForNewLine(13);
            writer.writeAll(letters("[native code]"));
            break;
          case Tag.Promise:
            if (this.goodTimeForANewLine()) {
              writer.writeAll(letters("\n"));
              failureOf(() => this.writeIndent(writer.ctx), ThrownErrorError);
            }
            writer.writeAll(letters("Promise {}"));
            break;
          case Tag.Boolean:
            if (value.isCell()) {
              this.printAs(writer.ctx, value, JSTYPE_Object, Tag.Object, enableAnsiColors);
              return;
            }
            if (jsValueToBoolean(value)) {
              this.addForNewLine(4);
              writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[0m\u001b[33mtrue\u001b[0m" : "true"));
            } else {
              this.addForNewLine(5);
              writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[0m\u001b[33mfalse\u001b[0m" : "false"));
            }
            break;
          case Tag.GlobalObject:
            this.addForNewLine(FMT.length);
            writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[36m[this.globalThis]\u001b[0m" : "[this.globalThis]"));
            break;
          case Tag.Map: {
            const lengthValue = jsValueGet2(value, "size") ?? JSValue.jsNumberFromInt32(0);
            const length = lengthValue.isNumber() ? jsValueCoerceToI32(lengthValue) : 0;
            const mapName = value.jsType() === JSTYPE_WeakMap ? "WeakMap" : "Map";
            if (length === 0) {
              writer.print(`${mapName} {}`);
              return;
            }
            writer.print(`\n${mapName} {\n`);
            {
              using indented = IndentScope.new(this);
              using quoting = indented.value.quotingStrings(true);
              const iter = pinned(new MapIterator<ENABLE_ANSI_COLORS>(quoting.target, writer.ctx, enableAnsiColors));
              value.forEach(iter, mapIteratorForEach);
            }
            failureOf(() => this.writeIndent(writer.ctx), ThrownErrorError);
            writer.writeAll(letters("}"));
            writer.writeAll(letters("\n"));
            break;
          }
          case Tag.Set: {
            const lengthValue = jsValueGet2(value, "size") ?? JSValue.jsNumberFromInt32(0);
            const length = lengthValue.isNumber() ? jsValueCoerceToI32(lengthValue) : 0;
            failureOf(() => this.writeIndent(writer.ctx), ThrownErrorError);
            const setName = value.jsType() === JSTYPE_WeakSet ? "WeakSet" : "Set";
            if (length === 0) {
              writer.print(`${setName} {}`);
              return;
            }
            writer.print(`\n${setName} {\n`);
            {
              using indented = IndentScope.new(this);
              using quoting = indented.value.quotingStrings(true);
              const iter = pinned(new SetIterator<ENABLE_ANSI_COLORS>(quoting.target, writer.ctx, enableAnsiColors));
              value.forEach(iter, setIteratorForEach);
            }
            failureOf(() => this.writeIndent(writer.ctx), ThrownErrorError);
            writer.writeAll(letters("}"));
            writer.writeAll(letters("\n"));
            break;
          }
          case Tag.JSON: {
            const str = jsValueJsonStringify(value, this.indent);
            this.addForNewLine(str.getLength());
            if (jsType === JSTYPE_JSDate) {
              // in the code for printing dates, it never exceeds this amount
              const isoStringBuf = zeros(36);
              let cursor = isoStringBuf;
              const bytes = bytesOf(formatted(f => str.fmt2(f)));
              const fits = Math.min(bytes.length, cursor.length);
              cursor.set(bytes.subarray(0, fits));
              cursor = cursor.subarray(fits);
              let bytes2: Bytes;
              if (fits === bytes.length) {
                const written = 36 - cursor.length;
                bytes2 = isoStringBuf.subarray(0, written);
              } else {
                bytes2 = NOTHING;
              }
              let outBuf = bytes2;
              // trim the quotes
              if (outBuf.length > 2) outBuf = outBuf.subarray(1, outBuf.length - 1);
              writer.print(`${enableAnsiColors ? "\u001b[0m\u001b[35m" : ""}${asUtf8(outBuf)}${enableAnsiColors ? "\u001b[0m" : ""}`);
              return;
            }
            writer.print(formatted(f => str.fmt2(f)));
            break;
          }
          case Tag.Event: {
            const value_ = jsValueGet2(value, "type");
            let eventTypeValue: JSValue;
            if (value_ === null) {
              eventTypeValue = JSVALUE_UNDEFINED;
            } else {
              if (jsValueIsString(value_)) eventTypeValue = value_;
              else eventTypeValue = JSVALUE_UNDEFINED;
            }
            const evt = jscFromJs___ComptimeStringMapEVENTTYPEMAP(EVENT_TYPE_MAP, eventTypeValue) ?? EventType.Unknown;
            if (!(evt === EventType.MessageEvent || evt === EventType.ErrorEvent)) {
              this.printAs(writer.ctx, value, JSTYPE_Event, Tag.Object, enableAnsiColors);
              return;
            }
            writer.print(`${enableAnsiColors ? "\u001b[0m\u001b[36m" : ""}${FromFrom(evt)}${enableAnsiColors ? "\u001b[0m" : ""} {\n`);
            {
              using indented = IndentScope.new(this);
              using quoting = indented.value.quotingStrings(true);
              const this_ = quoting.target;
              unfailing(() => this_.writeIndent(writer.ctx), ThrownErrorError);
              writer.print(
                `${enableAnsiColors ? "\u001b[0m" : ""}type: ${enableAnsiColors ? "\u001b[32m" : ""}"${asUtf8(eventTypeLabel(evt))}"${enableAnsiColors ? "\u001b[0m" : ""}${enableAnsiColors ? "\u001b[2m" : ""},${enableAnsiColors ? "\u001b[0m" : ""}\n`,
              );
              const messageValue = jsValueFastGet(value, BUILTIN_NAME_Message);
              if (messageValue !== null) {
                if (jsValueIsString(messageValue)) {
                  unfailing(() => this_.writeIndent(writer.ctx), ThrownErrorError);
                  writer.print(
                    `${enableAnsiColors ? "\u001b[0m\u001b[34m" : ""}message${enableAnsiColors ? "\u001b[2m" : ""}:${enableAnsiColors ? "\u001b[0m" : ""} `,
                  );
                  const tag = tagGet(messageValue);
                  this_.format(tag, writer.ctx, messageValue, enableAnsiColors);
                  writer.writeAll(letters(", \n"));
                }
              }
              if (evt === EventType.MessageEvent) {
                unfailing(() => this_.writeIndent(writer.ctx), ThrownErrorError);
                writer.print(
                  `${enableAnsiColors ? "\u001b[0m\u001b[34m" : ""}data${enableAnsiColors ? "\u001b[2m" : ""}:${enableAnsiColors ? "\u001b[0m" : ""} `,
                );
                const data = jsValueFastGet(value, BUILTIN_NAME_Data) ?? JSVALUE_UNDEFINED;
                const tag = tagGet(data);
                this_.format(tag, writer.ctx, data, enableAnsiColors);
                writer.writeAll(letters(", \n"));
              } else if (evt === EventType.ErrorEvent) {
                const data = jsValueFastGet(value, BUILTIN_NAME_Error);
                if (data !== null) {
                  unfailing(() => this_.writeIndent(writer.ctx), ThrownErrorError);
                  writer.print(
                    `${enableAnsiColors ? "\u001b[0m\u001b[34m" : ""}error${enableAnsiColors ? "\u001b[2m" : ""}:${enableAnsiColors ? "\u001b[0m" : ""} `,
                  );
                  const tag = tagGet(data);
                  this_.format(tag, writer.ctx, data, enableAnsiColors);
                  writer.writeAll(letters("\n"));
                }
              } else {
                unreachable();
              }
            }
            unfailing(() => this.writeIndent(writer.ctx), ThrownErrorError);
            writer.writeAll(letters("}"));
            break;
          }
          case Tag.JSX: {
            writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[0m" : ""));
            writer.writeAll(letters("<"));
            let isTagKindPrimitive: boolean = false;
            const typeValue = jsValueGet2(value, "type");
            let needsSpace: boolean;
            let tagNameView: JSStringView;
            let tagNameSlice: Utf8Bytes;
            if (typeValue !== null) {
              const tag = tagGet(typeValue);
              if (tag.cell === JSTYPE_Symbol) {
                tagNameSlice = UTF8_BYTES_EMPTY();
              } else if (jsTypeIsStringLike(tag.cell)) {
                tagNameView = typeValue.toJsStringView();
                tagNameSlice = jsStringViewToUtf8(tagNameView);
                isTagKindPrimitive = true;
              } else if (jsTypeIsObject(tag.cell) || jsValueIsCallable(typeValue)) {
                const name = jsValueGetNameProperty(typeValue);
                tagNameSlice = name.isEmpty() ? { kind: Utf8BytesKind.Borrowed, value: letters("NoName") } : name.intoUtf8();
              } else {
                tagNameView = typeValue.toJsStringView();
                tagNameSlice = jsStringViewToUtf8(tagNameView);
              }
              needsSpace = true;
            } else {
              tagNameSlice = { kind: Utf8BytesKind.Borrowed, value: letters("unknown") } as Utf8Bytes;
              needsSpace = true;
            }
            if (!isTagKindPrimitive) writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[36m" : ""));
            else writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[32m" : ""));
            writer.writeAll(utf8BytesSlice(tagNameSlice));
            if (enableAnsiColors) writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[0m" : ""));
            const keyValue = jsValueGet2(value, "key");
            if (keyValue !== null) {
              if (!keyValue.isUndefinedOrNull()) {
                if (needsSpace) writer.writeAll(letters(" key="));
                else writer.writeAll(letters("key="));
                {
                  using made = this.quotingStrings(true);
                  made.target.format(tagGet(keyValue), writer.ctx, keyValue, enableAnsiColors);
                }
                needsSpace = true;
              }
            }
            const props = jsValueGet2(value, "props");
            if (props !== null) {
              const propsObj = props.getObject();
              if (propsObj !== null) {
                using quoting = this.quotingStrings(true);
                const this_ = quoting.target;
                const propsIter = pinned(JSPropertyIterator.initPropertyIteratorOptions(propsObj, new PropertyIteratorOptions(true, true)));
                const childrenProp = jsValueGet2(props, "children");
                if (propsIter.len > 0) {
                  {
                    using made = IndentScope.new(this_);
                    made.value.printJsxProps(writer, propsIter, propsIter.len - bitOf(childrenProp !== null), needsSpace, enableAnsiColors);
                  }
                  if (childrenProp !== null) {
                    const tag = tagGet(childrenProp);
                    const tag2 = tag.tag;
                    const printChildren = tag2 === Tag.String || tag2 === Tag.JSX || tag2 === Tag.Array;
                    if (printChildren) {
                      block: {
                        switch (tag.tag) {
                          case Tag.String: {
                            const childrenString = childrenProp.toJsStringView();
                            if (childrenString.view.isEmpty()) break block;
                            if (enableAnsiColors) writer.writeAll(letters("\u001b[0m"));
                            writer.writeAll(letters(">"));
                            if (childrenString.view.getLength() < 128) {
                              writer.writeString(childrenString.view);
                            } else {
                              writer.writeAll(letters("\n"));
                              let kept: Pinned<IndentScope<Pinned<PrettyFormatFormatter>>> | null = null;
                              try {
                                try {
                                  const made = IndentScope.new(this_);
                                  kept = made;
                                  made.value.writeIndent(writer.ctx);
                                } catch (e) {
                                  if (!(e instanceof ThrownErrorError)) throw e;
                                  unreachable();
                                }
                              } finally {
                                if (kept !== null) kept.drop();
                              }
                              writer.writeString(childrenString.view);
                              writer.writeAll(letters("\n"));
                              unfailing(() => this_.writeIndent(writer.ctx), ThrownErrorError);
                            }
                            break;
                          }
                          case Tag.JSX:
                            writer.writeAll(letters(">\n"));
                            {
                              using indented = IndentScope.new(this_);
                              const indentedThis = indented.value;
                              unfailing(() => indentedThis.writeIndent(writer.ctx), ThrownErrorError);
                              indentedThis.format(tagGet(childrenProp), writer.ctx, childrenProp, enableAnsiColors);
                            }
                            writer.writeAll(letters("\n"));
                            unfailing(() => this_.writeIndent(writer.ctx), ThrownErrorError);
                            break;
                          case Tag.Array: {
                            const length = usizeOf(jsValueGetLength(childrenProp));
                            if (length === 0) break block;
                            writer.writeAll(letters(">\n"));
                            {
                              using indented = IndentScope.new(this_);
                              using quoting = indented.value.quotingStrings(false);
                              const quotingThis = quoting.target;
                              unfailing(() => quotingThis.writeIndent(writer.ctx), ThrownErrorError);
                              let j: usize = 0;
                              while (j < length) {
                                const child = jsObjectGetIndex(childrenProp, j);
                                quotingThis.format(tagGet(child), writer.ctx, child, enableAnsiColors);
                                if (j + 1 < length) {
                                  writer.writeAll(letters("\n"));
                                  unfailing(() => quotingThis.writeIndent(writer.ctx), ThrownErrorError);
                                }
                                j++;
                              }
                            }
                            writer.writeAll(letters("\n"));
                            unfailing(() => this_.writeIndent(writer.ctx), ThrownErrorError);
                            break;
                          }
                          default:
                            unreachable();
                        }
                        writer.writeAll(letters("</"));
                        if (!isTagKindPrimitive) writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[0m\u001b[36m" : ""));
                        else writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[0m\u001b[32m" : ""));
                        writer.writeAll(utf8BytesSlice(tagNameSlice));
                        if (enableAnsiColors) writer.writeAll(bytesOf(enableAnsiColors ? "\u001b[0m" : ""));
                        writer.writeAll(letters(">"));
                      }
                      return;
                    }
                  }
                }
              }
            }
            writer.writeAll(letters(" />"));
            break;
          }
          case Tag.Object: {
            // We want to figure out if we should print this object
            // on one line or multiple lines
            //
            // The 100% correct way would be to print everything to
            // a temporary buffer and then check how long each line was
            //
            // But it's important that console.log() is fast. So we
            // do a small compromise to avoid multiple passes over input
            //
            // We say:
            //
            //   If the object has at least 2 properties and ANY of the following conditions are met:
            //      - total length of all the property names is more than
            //        14 characters
            //     - the parent object is printing each property on a new line
            //     - The first property is a DOM object, ESM namespace, Map, Set, or Blob
            //
            //   Then, we print it each property on a new line, recursively.
            //
            const alwaysNewline = this.alwaysNewlineScope || this.goodTimeForANewLine();
            const quoting = this.quotingStrings(true);
            let quotingLives = true;
            try {
              const iter = pinned(
                new PropertyIterator<ENABLE_ANSI_COLORS>(
                  /* formatter */ quoting.target,
                  writer.ctx,
                  /* i */ 0,
                  alwaysNewline,
                  /* parent */ value,
                  enableAnsiColors,
                ),
              );
              let result: boolean | ThrownJsError;
              if (iter.formatter.likeOlderBun !== null) {
                try {
                  value.forEachPropertyOrderedWithNonEnumerable(iter, propertyIteratorForEach);
                  result = true;
                } catch (e) {
                  if (!(e instanceof ThrownJsError)) throw e;
                  result = e;
                }
              } else {
                const result2 = caught(() => value.forEachPropertyOrderedCallingGetters(iter, propertyIteratorForEach), ThrownJsError);
                result = result2;
              }
              const { i: iterI, alwaysNewline: iterAlwaysNewline } = iter;
              quotingLives = false;
              quoting.drop();
              if (result instanceof ThrownJsError) throw result;
              this.sameAsOlderBun &&= result;
              if (iterI === 0) {
                const objectName = jsValueGetClassName(value);
                if (!objectName.eqAscii(letters("Object"))) {
                  writer.print(`${formatted(f => objectName.fmt2(f))} {}`);
                } else {
                  // don't write "Object"
                  writer.writeAll(letters("{}"));
                }
              } else {
                unfailing(() => this.printComma(writer.ctx, enableAnsiColors), ThrownErrorError);
                if (iterAlwaysNewline) {
                  this.indent = Math.max(this.indent - 1, 0);
                  writer.writeAll(letters("\n"));
                  failureOf(() => this.writeIndent(writer.ctx), ThrownErrorError);
                  writer.writeAll(letters("}"));
                  this.estimatedLineLength++;
                } else {
                  this.estimatedLineLength += 2;
                  writer.writeAll(letters(" }"));
                }
                if (this.indent === 0) writer.writeAll(letters("\n"));
              }
            } finally {
              if (quotingLives) quoting.drop();
            }
            break;
          }
          default: {
            const arrayBuffer = value.asArrayBuffer()!;
            const slice = arrayBuffer.byteSlice();
            if (this.indent === 0 && slice.length !== 0) writer.writeAll(letters("\n"));
            if (jsType === JSTYPE_Uint8Array) {
              const bufferName = jsValueGetClassName(value);
              if (bufferName.eqAscii(letters("Buffer"))) {
                // special formatting for 'Buffer' snapshots only
                if (slice.length === 0 && this.indent === 0) writer.writeAll(letters("\n"));
                writer.writeAll(letters("{\n"));
                const object = IndentScope.new(this);
                try {
                  failureOf(() => object.value.writeIndent(writer.ctx), ThrownErrorError);
                  writer.writeAll(letters('"data": ['));
                  const data = IndentScope.new(object.value);
                  try {
                    for (const el of slice) {
                      writer.writeAll(letters("\n"));
                      failureOf(() => data.value.writeIndent(writer.ctx), ThrownErrorError);
                      writer.print(`${el},`);
                    }
                  } finally {
                    data.drop();
                  }
                  if (slice.length !== 0) {
                    writer.writeAll(letters("\n"));
                    failureOf(() => object.value.writeIndent(writer.ctx), ThrownErrorError);
                    writer.writeAll(letters("],\n"));
                  } else {
                    writer.writeAll(letters("],\n"));
                  }
                  failureOf(() => object.value.writeIndent(writer.ctx), ThrownErrorError);
                  writer.writeAll(letters('"type": "Buffer",\n'));
                } finally {
                  object.drop();
                }
                failureOf(() => this.writeIndent(writer.ctx), ThrownErrorError);
                writer.writeAll(letters("}"));
                if (this.indent === 0) writer.writeAll(letters("\n"));
                return;
              }
              writer.writeAll(jsTypeTypedArrayName(arrayBuffer.typedArrayType));
            } else {
              writer.writeAll(jsTypeTypedArrayName(arrayBuffer.typedArrayType));
            }
            writer.writeAll(letters(" ["));
            if (slice.length !== 0) {
              // Uint8Array, Uint8ClampedArray, DataView, ArrayBuffer
              if (jsType === JSTYPE_Int8Array) {
                const sliceWithType = loadedAll<i8>(slice, 1, (from, at) => (from[at] << 24) >> 24);
                const this_ = IndentScope.new(this);
                try {
                  for (const el of sliceWithType) {
                    writer.writeAll(letters("\n"));
                    failureOf(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                    writer.print(`${el},`);
                  }
                } finally {
                  this_.drop();
                }
              } else if (jsType === JSTYPE_Int16Array) {
                const sliceWithType = loadedAll<i16>(slice, 2, (from, at) => (load16(from, at) << 16) >> 16);
                const this_ = IndentScope.new(this);
                try {
                  for (const el of sliceWithType) {
                    writer.writeAll(letters("\n"));
                    failureOf(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                    writer.print(`${el},`);
                  }
                } finally {
                  this_.drop();
                }
              } else if (jsType === JSTYPE_Uint16Array) {
                const sliceWithType = loadedAll<u16>(slice, 2, (from, at) => load16(from, at));
                const this_ = IndentScope.new(this);
                try {
                  for (const el of sliceWithType) {
                    writer.writeAll(letters("\n"));
                    failureOf(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                    writer.print(`${el},`);
                  }
                } finally {
                  this_.drop();
                }
              } else if (jsType === JSTYPE_Int32Array) {
                const sliceWithType = loadedAll<i32>(slice, 4, (from, at) => load32(from, at) | 0);
                const this_ = IndentScope.new(this);
                try {
                  for (const el of sliceWithType) {
                    writer.writeAll(letters("\n"));
                    failureOf(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                    writer.print(`${el},`);
                  }
                } finally {
                  this_.drop();
                }
              } else if (jsType === JSTYPE_Uint32Array) {
                const sliceWithType = loadedAll<u32>(slice, 4, (from, at) => load32(from, at));
                const this_ = IndentScope.new(this);
                try {
                  for (const el of sliceWithType) {
                    writer.writeAll(letters("\n"));
                    failureOf(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                    writer.print(`${el},`);
                  }
                } finally {
                  this_.drop();
                }
              } else if (jsType === JSTYPE_Float16Array) {
                const sliceWithType = loadedAll<u16>(slice, 2, (from, at) => load16(from, at));
                const this_ = IndentScope.new(this);
                try {
                  for (const el of sliceWithType) {
                    writer.writeAll(letters("\n"));
                    failureOf(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                    writer.print(`${formatted(f => f16Fmt(el, f))},`);
                  }
                } finally {
                  this_.drop();
                }
              } else if (jsType === JSTYPE_Float32Array) {
                const sliceWithType = loadedAll(slice, 4, (from, at) => floatOf32(load32(from, at)));
                const this_ = IndentScope.new(this);
                try {
                  for (const el of sliceWithType) {
                    writer.writeAll(letters("\n"));
                    failureOf(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                    writer.print(`${shownFloat32(el, null)},`);
                  }
                } finally {
                  this_.drop();
                }
              } else if (jsType === JSTYPE_Float64Array) {
                const sliceWithType = loadedAll(slice, 8, (from, at) => floatOf(load64(from, at)));
                const this_ = IndentScope.new(this);
                try {
                  for (const el of sliceWithType) {
                    writer.writeAll(letters("\n"));
                    failureOf(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                    writer.print(`${shownFloat64(el, null)},`);
                  }
                } finally {
                  this_.drop();
                }
              } else if (jsType === JSTYPE_BigInt64Array) {
                const sliceWithType = loadedAll(slice, 8, (from, at) => wrapI64(load64(from, at)));
                const this_ = IndentScope.new(this);
                try {
                  for (const el of sliceWithType) {
                    writer.writeAll(letters("\n"));
                    failureOf(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                    writer.print(`${el},`);
                  }
                } finally {
                  this_.drop();
                }
              } else if (jsType === JSTYPE_BigUint64Array) {
                const sliceWithType = loadedAll(slice, 8, (from, at) => load64(from, at));
                const this_ = IndentScope.new(this);
                try {
                  for (const el of sliceWithType) {
                    writer.writeAll(letters("\n"));
                    failureOf(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                    writer.print(`${el},`);
                  }
                } finally {
                  this_.drop();
                }
              } else {
                const this_ = IndentScope.new(this);
                try {
                  for (const el of slice) {
                    writer.writeAll(letters("\n"));
                    failureOf(() => this_.value.writeIndent(writer.ctx), ThrownErrorError);
                    writer.print(`${el},`);
                  }
                } finally {
                  this_.drop();
                }
              }
            }
            if (slice.length !== 0) {
              writer.writeAll(letters("\n"));
              failureOf(() => this.writeIndent(writer.ctx), ThrownErrorError);
              writer.writeAll(letters("]"));
              if (this.indent === 0) writer.writeAll(letters("\n"));
            } else {
              writer.writeAll(letters("]"));
            }
            break;
          }
        }
      };
      f();
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    if (tagCanHaveCircularReferences(kind)) this.map.value.remove_2(value);
    if (writer.failed) this.failed = true as boolean;
    if (result instanceof ThrownJsError) throw result;
  }

  printJsxProps<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    this: Pinned<PrettyFormatFormatter>,
    writer: Pinned<WrappedWriterWriteFmtAdapterAsFmt>,
    propsIter: Pinned<JSPropertyIterator>,
    countWithoutChildren: usize,
    needsSpace: boolean,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): void {
    let iterI: usize = 0;
    for (let item = propsIter.next(); item !== null; item = propsIter.next()) {
      const [prop, propertyValue] = item;
      iterI++;
      if (prop.eqAscii(letters("children"))) continue;
      const tag = tagGet(propertyValue);
      if (jsTypeIsHidden(tag.cell)) continue;
      if (needsSpace) writer.writeAll(letters(" "));
      needsSpace = false;
      writer.print(
        `${enableAnsiColors ? "\u001b[0m\u001b[34m" : ""}${formatted(f => prop.trunc(128).fmt2(f))}${enableAnsiColors ? "\u001b[2m" : ""}=${enableAnsiColors ? "\u001b[0m" : ""}`,
      );
      if (jsTypeIsStringLike(tag.cell)) {
        if (enableAnsiColors) writer.writeAll(letters("\u001b[0m\u001b[32m"));
      }
      this.format(tag, writer.ctx, propertyValue, enableAnsiColors);
      if (jsTypeIsStringLike(tag.cell)) {
        if (enableAnsiColors) writer.writeAll(letters("\u001b[0m"));
      }
      // 3 is arbitrary: an element with few props stays on one line.
      if (iterI + 1 < countWithoutChildren && iterI > 3) {
        writer.writeAll(letters("\n"));
        unfailing(() => this.writeIndent(writer.ctx), ThrownErrorError);
      } else if (iterI + 1 < countWithoutChildren) {
        writer.writeAll(letters(" "));
      }
    }
  }

  format<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    this: Pinned<PrettyFormatFormatter>,
    result: TagResult,
    writer: Pinned<FmtAdapterAsFmt>,
    value: JSValue,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): void {
    // Vitest's `maxOutputLength`. A React fiber or `window` would print hundreds of megabytes.
    if (!tagIsPrimitive(result.tag) && this.outputLength !== null && aimed<usize>(this.outputLength) > 0xf4240) {
      failureOf(() => writer.writeAll(result.tag === Tag.Array ? letters("[Array]") : letters("[Object]")), ThrownErrorError);
      return;
    }
    let tagResult = result;
    if (tagResult.tag === Tag.JSX && jsValueGetOwnTruthy(value, "$$typeof")?.eq2(jsValueSymbolFor(REACT_19_ELEMENT)) === true) {
      // Older versions printed it as a plain object, along with the fiber in its `_owner`.
      if (this.likeOlderBun !== null) tagResult = tagResult.withTag(Tag.Object);
      else this.sameAsOlderBun = false;
    }
    if (formatIsPrettyFormat(this.snapshotFormat) || this.serializers !== null) {
      const printed = pinned(new Buf());
      const isPrinted = caught(() => this.printForOtherRunners(printed, value), ThrownJsError);
      failureOf(() => writer.writeAll(printed.bytes()), ThrownErrorError);
      if (isPrinted instanceof ThrownJsError) throw isPrinted;
      if (isPrinted) return;
    }
    const scope = SetForScopePrettyFormatFormatterJSGlobalObjectFn.new(this, this_ => {});
    try {
      const this_ = scope.target;
      const differs = this_.likeOlderBun;
      if (differs !== null) {
        this_.failed ||= aimed<boolean>(differs);
      } else {
        const tag = tagResult.tag;
        if (tag === Tag.Object || tag === Tag.Array || tag === Tag.JSON) {
          const isPrinted = caught(
            () =>
              printInSnapshot(
                this_,
                new FmtAdapterAsFmtAsWrite<typeof OfWriteFmtAdapterAsFmtAsWrite, FmtAdapterAsFmt>(writer, OfWriteFmtAdapterAsFmtAsWrite),
                value,
              ),
            ThrownJsError,
          );
          if (!(!(isPrinted instanceof ThrownJsError) && !isPrinted)) {
            this_.sameAsOlderBun = false;
            if (isPrinted instanceof ThrownJsError) throw isPrinted;
            return;
          }
        }
      }
      // This looks incredibly redundant. Each tag variant dispatches to its
      // own small formatting function; that _should_ limit the stack usage
      // because each version of the function will be relatively small.
      switch (tagResult.tag) {
        case Tag.StringPossiblyFormatted:
          this_.printAs(writer, value, tagResult.cell, Tag.StringPossiblyFormatted, enableAnsiColors);
          return;
        case Tag.String:
          this_.printAs(writer, value, tagResult.cell, Tag.String, enableAnsiColors);
          return;
        case Tag.Undefined:
          this_.printAs(writer, value, tagResult.cell, Tag.Undefined, enableAnsiColors);
          return;
        case Tag.Double:
          this_.printAs(writer, value, tagResult.cell, Tag.Double, enableAnsiColors);
          return;
        case Tag.Integer:
          this_.printAs(writer, value, tagResult.cell, Tag.Integer, enableAnsiColors);
          return;
        case Tag.Null:
          this_.printAs(writer, value, tagResult.cell, Tag.Null, enableAnsiColors);
          return;
        case Tag.Boolean:
          this_.printAs(writer, value, tagResult.cell, Tag.Boolean, enableAnsiColors);
          return;
        case Tag.Array:
          this_.printAs(writer, value, tagResult.cell, Tag.Array, enableAnsiColors);
          return;
        case Tag.Object:
          this_.printAs(writer, value, tagResult.cell, Tag.Object, enableAnsiColors);
          return;
        case Tag.Function:
          this_.printAs(writer, value, tagResult.cell, Tag.Function, enableAnsiColors);
          return;
        case Tag.Class:
          this_.printAs(writer, value, tagResult.cell, Tag.Class, enableAnsiColors);
          return;
        case Tag.Error:
          this_.printAs(writer, value, tagResult.cell, Tag.Error, enableAnsiColors);
          return;
        case Tag.TypedArray:
          this_.printAs(writer, value, tagResult.cell, Tag.TypedArray, enableAnsiColors);
          return;
        case Tag.Map:
          this_.printAs(writer, value, tagResult.cell, Tag.Map, enableAnsiColors);
          return;
        case Tag.Set:
          this_.printAs(writer, value, tagResult.cell, Tag.Set, enableAnsiColors);
          return;
        case Tag.Symbol:
          this_.printAs(writer, value, tagResult.cell, Tag.Symbol, enableAnsiColors);
          return;
        case Tag.BigInt:
          this_.printAs(writer, value, tagResult.cell, Tag.BigInt, enableAnsiColors);
          return;
        case Tag.GlobalObject:
          this_.printAs(writer, value, tagResult.cell, Tag.GlobalObject, enableAnsiColors);
          return;
        case Tag.Private:
          this_.printAs(writer, value, tagResult.cell, Tag.Private, enableAnsiColors);
          return;
        case Tag.Promise:
          this_.printAs(writer, value, tagResult.cell, Tag.Promise, enableAnsiColors);
          return;
        case Tag.JSON:
          this_.printAs(writer, value, tagResult.cell, Tag.JSON, enableAnsiColors);
          return;
        case Tag.NativeCode:
          this_.printAs(writer, value, tagResult.cell, Tag.NativeCode, enableAnsiColors);
          return;
        case Tag.JSX:
          this_.printAs(writer, value, tagResult.cell, Tag.JSX, enableAnsiColors);
          return;
        default:
          this_.printAs(writer, value, tagResult.cell, Tag.Event, enableAnsiColors);
          return;
      }
    } finally {
      scope.drop();
    }
  }

  indentInc(this: Pinned<PrettyFormatFormatter>): void {
    this.indent = (this.indent + 1) >>> 0;
  }

  indentDec(this: Pinned<PrettyFormatFormatter>): void {
    this.indent = Math.max(this.indent - 1, 0);
  }

  consoleFormatterResetLine(this: Pinned<PrettyFormatFormatter>): void {
    this.resetLine();
  }

  writeIndentAsFmt(this: Pinned<PrettyFormatFormatter>, writer: Pinned<AsFmt>): true | null {
    "use inline";
    const sink = FmtAdapterAsFmt.new(writer);
    try {
      this.writeIndent(sink);
      return true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return null;
    }
  }

  printCommaAsFmt<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    this: Pinned<PrettyFormatFormatter>,
    writer: Pinned<AsFmt>,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): true | null {
    const sink = FmtAdapterAsFmt.new(writer);
    try {
      this.printComma(sink, enableAnsiColors);
      return true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return null;
    }
  }

  amfAddForNewLine(this: Pinned<PrettyFormatFormatter>, n: usize): void {
    this.addForNewLine(n);
  }

  amfPrintAs<C extends Exact<boolean>>(
    this: Pinned<PrettyFormatFormatter>,
    tag: ConsoleObjectTag,
    w: Pinned<FmtAdapterAsFmt>,
    v: JSValue,
    cell: JSType,
    c: C,
  ): void {
    // The writer itself: an adapter around it for each matcher inside a matcher makes every
    // write as deep as they are nested, where nothing checks the stack.
    this.format(new TagResult(tagFrom(tag), cell), w, v, c);
  }

  newLine(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>): void {
    "use inline";
    if (this.isInline) {
      out.push(ch(" "));
      return;
    }
    out.push(10);
    out.resize(out.length + this.indent * 2, ch(" "));
  }

  /** `min` has no trailing comma, so inline mode writes the comma before every item but the first. */
  startItem(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>): void {
    if (this.isInline && this.items > 0) out.push(ch(","));
    this.items = (this.items + 1) >>> 0;
    this.newLine(out);
  }

  endItem(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>): void {
    "use inline";
    if (!this.isInline) out.push(ch(","));
  }

  isAtMaxDepth(this: Pinned<PrettyFormatFormatter>): boolean {
    return this.depth >= this.maxDepth;
  }

  deeper(this: Pinned<PrettyFormatFormatter>, print: (a: Pinned<PrettyFormatFormatter>) => void): void {
    const depth = (this.depth + 1) >>> 0;
    using made = SetForScope.new<Pinned<PrettyFormatFormatter>, u32>(this, this_ => new ToDepthOfFormatter(this_), depth);
    print(made.target);
  }

  printIndented(
    this: Pinned<PrettyFormatFormatter>,
    out: Pinned<Buf>,
    printItems: (a: Pinned<PrettyFormatFormatter>, b: Pinned<Buf>) => void,
  ): void {
    const empty = out.length;
    const indented = IndentScope.new(this);
    let result: true | ThrownJsError;
    try {
      let kept: Pinned<SetForScope<Pinned<PrettyFormatFormatter>, u32>> | null = null;
      try {
        try {
          const made = SetForScope.new<Pinned<PrettyFormatFormatter>, u32>(indented.value, this_ => new ToItemsOfFormatter(this_), 0);
          kept = made;
          printItems(made.target, out);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownJsError)) throw e;
          result = e;
        }
      } finally {
        if (kept !== null) kept.drop();
      }
    } finally {
      indented.drop();
    }
    if (out.length !== empty) this.newLine(out);
    if (result instanceof ThrownJsError) throw result;
  }

  printChild(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, value: JSValue): void {
    this.printLikePrettyFormat(out, value, false);
  }

  /** Bytes copied between buffers count against the same limit as the output, which bounds nested re-copying. */
  countCopied(this: Pinned<PrettyFormatFormatter>, bytes: usize): void {
    this.copied = saturatingAddUsize(this.copied, bytes);
    this.checkLength(this.copied);
  }

  /** The limit is V8's maximum string length, where pretty-format fails with a `RangeError` too. */
  checkLength(this: Pinned<PrettyFormatFormatter>, length: usize): void {
    "use inline";
    if (length > CHECK_LENGTH_MAX_LENGTH)
      throw new ThrownJsError(
        jsGlobalObjectThrowValue(jsGlobalObjectCreateRangeErrorInstance("The value is too large to print in a snapshot")),
      );
  }

  /** Returns false if no serializer claimed `value` and Bun's own format should print it. */
  printForOtherRunners(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, value: JSValue): boolean {
    "use cold";
    if (formatIsPrettyFormat(this.snapshotFormat)) {
      this.printLikePrettyFormat(out, value, false);
      return true;
    }
    if (this.indent > 0) return this.printWithSerializer(out, value);
    out.push(10);
    const isPrinted = this.printWithSerializer(out, value);
    if (containsChar(out.room.subarray(1, out.length), 10)) out.push(10);
    else out.remove(0);
    return isPrinted;
  }

  printLikePrettyFormat(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, value: JSValue, hasCalledToJson: boolean): void {
    "use noinline";
    if (this.indent > MAX_INDENT || !isSafeToRecurse(init())) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    this.checkLength(out.length);
    if (this.serializers !== null && this.printWithSerializer(out, value)) return;
    const start = out.length;
    if (jsValueIsEmptyOrUndefinedOrNull(value)) {
      const all = value.isNull() ? letters("null") : letters("undefined");
      out.add(all);
    } else if (value.isBoolean()) {
      const all = jsValueToBoolean(value) ? letters("true") : letters("false");
      out.add(all);
    } else if (value.isNumber()) {
      const number = jsValueAsNumber(value);
      if (number === 0 && numberIsSignNegative(+number)) out.push(ch("-"));
      writeNumber(out, number);
    } else if (jsValueIsStringLiteral(value)) {
      const quote = this.isInline ? ch("'") : ch('"');
      out.push(quote);
      writeString(out, value);
      out.push(quote);
    } else if (jsValueIsBigInt(value)) {
      writeString(out, value);
      out.push(ch("n"));
    } else if (jsValueIsSymbol(value)) {
      out.addShort(0x286c6f626d7953n, 7);
      out.add(utf8BytesSlice(jsValueGetDescription(value).toUtf82()));
      out.push(ch(")"));
    } else if (!jsValueIsObject(value)) {
      out.addText("[native code]");
    } else {
      this.printObjectLikePrettyFormat(out, value, hasCalledToJson);
    }
    if (this.isInline as boolean) {
      const at = this.depth;
      if (at < 12) {
        // Vitest's `maxOutputLength`.
        const more = elementLengthUtf8IntoUtf16(out.room.subarray(start, out.length));
        this.outputAtDepth[at] += more;
        if (this.outputAtDepth[at] > 0xf4240) this.maxDepth = 0;
      }
    }
  }

  /** jest-snapshot's plugins, in its order. Every read, call and conversion mirrors the JS so bad input fails alike. */
  printWithPlugin(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, value: JSValue): boolean {
    const typeOf2 = member(value, "$$typeof");
    const is = (name: Bytes): boolean => jsValueIsSymbol(typeOf2) && typeOf2.eq2(jsValueSymbolFor(name));
    if (is(letters("react.test.json"))) {
      this.printReactTestJson(out, value);
      return true;
    }
    if (!jsValueIsCallable(value) && (is(letters("react.element")) || is(letters("react.transitional.element")))) {
      this.printReactElement(out, value, is(letters("react.element")));
      return true;
    }
    if (printInSnapshot(this, new VecU8AsWrite(out), value) || this.printImmutable(out, value)) return true;
    if (value.jsType() === JSTYPE_DOMWrapper && this.printAsymmetricMatcherLikePrettyFormat(out, value)) return true;
    if (is(letters("jest.asymmetricMatcher"))) {
      this.printForeignAsymmetricMatcher(out, value);
      return true;
    }
    if (!this.isInline && jsValueToBoolean(member(value, "_isMockFunction"))) {
      this.printMockFunction(out, value);
      return true;
    }
    return false;
  }

  printFunction(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, function_: JSValue): void {
    if (!this.isInline && !this.printFunctionName) {
      out.addText("[Function]");
      return;
    }
    out.addText("[Function ");
    const name = firstTruthy(function_, ["name"]);
    if (name !== null) writeString(out, name);
    else out.addText("anonymous");
    out.push(ch("]"));
  }

  printObjectLikePrettyFormat(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, value: JSValue, hasCalledToJson: boolean): void {
    if (this.printWithPlugin(out, value)) return;
    if (jsValueIsCallable(value)) {
      this.printFunction(out, value);
      return;
    }
    const kind = kindOf(value);
    switch (kind) {
      case Kind.WeakMap:
        out.addText("WeakMap {}");
        return;
      case Kind.WeakSet:
        out.addText("WeakSet {}");
        return;
      case Kind.Function:
        this.printFunction(out, value);
        return;
      case Kind.Promise:
        if (this.snapshotFormat === Format.Jest) {
          out.addText("Promise {}");
          return;
        }
        break;
      case Kind.Symbol: {
        // `String(value).replace(/^Symbol\((.*)\)(.*)$/, "Symbol($1)")`
        const text = jsValueToBunString(value);
        const text2 = text.toUtf8();
        const text3 = utf8BytesSlice(text2);
        let end: usize;
        if (startsWithText(text3, "Symbol(") && !containsChar(text3, 10)) {
          const lastIndex = immutableLastIndexOfChar(text3, ch(")"));
          end = lastIndex !== null ? lastIndex + 1 : text3.length;
        } else {
          end = text3.length;
        }
        out.add(text3.subarray(0, end));
        return;
      }
      case Kind.Date: {
        const buf = zeros(64);
        out.add(value.toIsoString(buf) ?? letters("Date { NaN }"));
        return;
      }
      case Kind.Error: {
        // `Error.prototype.toString.call(value)`
        const name = member(value, "name");
        const message = member(value, "message");
        out.push(ch("["));
        const start = out.length;
        if (name.isUndefined()) out.addShort(0x726f727245n, 5);
        else writeString(out, name);
        if (!message.isUndefined()) {
          const nameEnd = out.length;
          out.addShort(0x203an, 2);
          writeString(out, message);
          if (out.length === nameEnd + 2) out.truncate(nameEnd);
          else if (nameEnd === start) out.cut(start, start + 2);
        }
        out.push(ch("]"));
        return;
      }
      case Kind.RegExp: {
        const text = pinned(Buf.of(PRINT_OBJECT_LIKE_PRETTY_FORMAT_TABLE));
        writeString(text, member(value, "source"));
        text.push(ch("/"));
        writeString(text, member(value, "flags"));
        let rest = text.bytes();
        // pretty-format's `escapeRegex` option.
        while (!this.isInline) {
          const i = indexOfAny(rest, letters("$()*+.?[\\]^{|}"));
          if (i === null) break;
          out.add(rest.subarray(0, i));
          out.add(twoBytes(ch("\\"), rest[i]));
          rest = rest.subarray(i + 1);
        }
        out.add(rest);
        return;
      }
    }
    if (this.ancestors.includes(value)) {
      out.addText("[Circular]");
      return;
    }
    const ref = new Ref<ObjectList>(this.ancestors);
    try {
      objectListPush(ref, value);
    } finally {
      this.ancestors = ref.value;
    }
    let result: true | ThrownJsError;
    try {
      this.deeper(this_ => {
        this_.printComplexValue(out, value, kind, hasCalledToJson);
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    this.ancestors = this.ancestors.pop();
    if (result instanceof ThrownJsError) throw result;
    return;
  }

  printComplexValue(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, value: JSValue, kind: Kind, hasCalledToJson: boolean): void {
    const hitMaxDepth = this.depth > this.maxDepth;
    const classInfoName = value.getClassInfoName();
    const isBunExtension =
      classInfoName !== null &&
      (isText(classInfoName, "Headers") || isText(classInfoName, "FormData") || isText(classInfoName, "URLSearchParams"));
    // Only Bun gives these a `toJSON()`. Node doesn't.
    if (this.callToJson && !hitMaxDepth && !hasCalledToJson && !isBunExtension) {
      const toJson = member(value, "toJSON");
      if (jsValueIsCallable(toJson)) {
        const json = toJson.withCall(value, []);
        this.printLikePrettyFormat(out, json, true);
        return;
      }
    }
    switch (kind) {
      case Kind.Arguments:
        if (hitMaxDepth) {
          out.addText("[Arguments]");
          return;
        }
        out.add(this.isInline ? letters("[") : letters("Arguments ["));
        this.printListItems(out, value);
        out.push(ch("]"));
        return;
      case Kind.List: {
        const name = member(member(value, "constructor"), "name");
        if (hitMaxDepth) {
          out.push(ch("["));
          writeString(out, name);
          out.push(ch("]"));
          return;
        }
        if (this.printBasicPrototype || !prettyFormatIsText(name, letters("Array"))) {
          writeString(out, name);
          out.push(ch(" "));
        }
        out.push(ch("["));
        this.printListItems(out, value);
        out.push(ch("]"));
        return;
      }
      case Kind.Map:
        if (hitMaxDepth) {
          out.addShort(0x5d70614d5bn, 5);
          return;
        }
        out.addShort(0x7b2070614dn, 5);
        this.printIterated(out, value, "entries", letters(" => "), true);
        out.push(ch("}"));
        return;
      case Kind.Set:
        if (hitMaxDepth) {
          out.addShort(0x5d7465535bn, 5);
          return;
        }
        out.addShort(0x7b20746553n, 5);
        this.printIterated(out, value, "values", null, true);
        out.push(ch("}"));
        return;
    }
    if (hitMaxDepth || holdsFor(value.jsType(), jsType => jsType === JSTYPE_GlobalProxy || jsType === JSTYPE_GlobalObject)) {
      out.push(ch("["));
      this.writeConstructorName(out, value, NOTHING);
      out.truncate(out.length - 1);
      out.push(ch("]"));
      return;
    }
    this.writeConstructorName(out, value, letters("Object"));
    out.push(ch("{"));
    this.printObjectProperties(out, value);
    out.push(ch("}"));
  }

  writeConstructorName(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, value: JSValue, basic: Bytes): void {
    const start = out.length;
    const constructor_ = member(value, "constructor");
    const name = jsValueIsCallable(constructor_) ? firstTruthy(constructor_, ["name"]) : null;
    if (name !== null) writeString(out, name);
    else out.addShort(0x7463656a624fn, 6);
    if (isSame(out.room.subarray(start, out.length), basic) && !this.printBasicPrototype) out.truncate(start);
    else out.push(ch(" "));
  }

  printListItems(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, list: JSValue): void {
    this.printIndented(out, (this_, out2) => {
      const jsType = list.jsType();
      if (jsType === JSTYPE_ArrayBuffer || jsType === JSTYPE_DataView) {
        const buffer = list.asArrayBuffer();
        if (buffer === null) return;
        const bytes = buffer.byteSlice();
        for (let i = 0; i < bytes.length; i++) {
          const byte = bytes[i];
          this_.startItem(out2);
          if (i === this_.maxWidth) {
            writeRest(out2, (bytes.length - i) as number);
            break;
          }
          out2.addText(String((byte << 24) >> 24));
          this_.endItem(out2);
        }
        return;
      }
      const length = lengthOf(list);
      for (let i = 0; i < length; i++) {
        this_.checkLength(out2.length);
        this_.startItem(out2);
        if (i === this_.maxWidth) {
          writeRest(out2, ((length - i) >>> 0) as number);
          break;
        }
        const value = jsValueIsObject(list) ? prettyFormatItem(list, i) : JSVALUE_UNDEFINED;
        if (!value.isUndefined() || hasIndex(list, i)) this_.printChild(out2, value);
        this_.endItem(out2);
      }
    });
  }

  /** `hasSize`: Vitest passes `collection.size` for a Map or Set, so the ellipsis can say how many items are left. */
  printIterated(
    this: Pinned<PrettyFormatFormatter>,
    out: Pinned<Buf>,
    collection: JSValue,
    method: string,
    separator: Bytes | null,
    hasSize: boolean,
  ): void {
    const function_ = member(collection, method);
    const maxWidth = this.maxWidth;
    let rest: number | null;
    if (hasSize && this.snapshotFormat === Format.Vitest) {
      const collectionMember = member(collection, "size");
      const jsValue = collectionMember.isNumber() ? collectionMember : null;
      rest = jsValue !== null ? jsValueAsNumber(jsValue) - (maxWidth as number) : null;
    } else {
      rest = null;
    }
    const rest2 = rest;
    this.printIndented(out, (this_, out2) => {
      const isDone = forEachOfCollection(collection, function_, maxWidth, (first, second) => {
        this_.startItem(out2);
        if (first.isEmpty()) {
          writeRest(out2, rest2);
          return;
        }
        this_.printChild(out2, first);
        if (separator !== null) {
          out2.add(separator);
          this_.printChild(out2, second);
        }
        this_.endItem(out2);
      });
      if (isDone) return;
      const iterator = call(function_, collection, method, []);
      for (;;) {
        const current = callMethod(iterator, "next", []);
        if (jsValueToBoolean(member(current, "done"))) return;
        this_.checkLength(out2.length);
        this_.startItem(out2);
        if ((this_.items - 1) >>> 0 === maxWidth) {
          writeRest(out2, rest2);
          return;
        }
        const value = member(current, "value");
        if (separator !== null) {
          this_.printChild(out2, prettyFormatItem(value, 0));
          out2.add(separator);
          this_.printChild(out2, prettyFormatItem(value, 1));
        } else {
          this_.printChild(out2, value);
        }
        this_.endItem(out2);
      }
    });
  }

  printObjectProperties(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, object: JSValue): void {
    this.printIndented(out, (this_, out2) => {
      forEachProperty(object, this_.snapshotFormat, !this_.isInline, this_.maxWidth, (key, value) => {
        this_.startItem(out2);
        if (key.isEmpty()) {
          writeRest(out2, jsValueAsNumber(value));
          return;
        }
        if (this_.isInline && jsValueIsString(key) && isUnquotableKey(utf8BytesSlice(jsValueToBunString(key).toUtf8()))) {
          writeString(out2, key);
        } else {
          this_.printChild(out2, key);
        }
        out2.addShort(0x203an, 2);
        this_.printChild(out2, value);
        this_.endItem(out2);
      });
    });
  }

  printMockFunction(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, mockFunction: JSValue): void {
    const isVitest = this.snapshotFormat === Format.Vitest;
    const name = callMethod(mockFunction, "getMockName", []);
    out.addText("[MockFunction");
    if (!prettyFormatIsText(name, isVitest ? letters("vi.fn()") : letters("jest.fn()"))) {
      out.push(ch(" "));
      writeString(out, name);
    }
    out.push(ch("]"));
    const calls = member(member(mockFunction, "mock"), "calls");
    const length = member(calls, "length");
    // Vitest: `length !== 0`. Jest: `length > 0`.
    const hasCalls = isVitest ? !length.isNumber() || jsValueAsNumber(length) !== 0 : toNumber(length) > 0;
    if (!hasCalls) return;
    out.addShort(0x7b20n, 2);
    this.printIndented(out, (this_, out2) => {
      this_.newLine(out2);
      out2.addText('"calls": ');
      this_.printChild(out2, calls);
      out2.push(ch(","));
      this_.newLine(out2);
      out2.addText('"results": ');
      this_.printChild(out2, member(member(mockFunction, "mock"), "results"));
      out2.push(ch(","));
    });
    out.push(ch("}"));
  }

  printAsymmetricMatcherLikePrettyFormat(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, value: JSValue): boolean {
    const name = (flags: Flags, is: string, isNot: string): Bytes => bytesOf(flagsNot(flags) ? isNot : is);
    const matcher = jsValueAsClassRef<ExpectArrayContaining, typeof ExpectArrayContaining>(value, ExpectArrayContaining);
    if (matcher !== null) {
      const sample = arrayValueGetCached(value);
      if (sample === null) return false;
      if (this.isAtMaxDepth()) {
        out.add(name(matcher.native.flags, "[ArrayContaining]", "[ArrayNotContaining]"));
        return true;
      }
      out.add(name(matcher.native.flags, "ArrayContaining [", "ArrayNotContaining ["));
      this.deeper(this_ => {
        this_.printListItems(out, sample);
      });
      out.push(ch("]"));
    } else {
      const matcher = jsValueAsClassRef<ExpectObjectContaining, typeof ExpectObjectContaining>(value, ExpectObjectContaining);
      if (matcher !== null) {
        const sample = objectValueGetCached(value);
        if (sample === null) return false;
        if (this.isAtMaxDepth()) {
          out.add(name(matcher.native.flags, "[ObjectContaining]", "[ObjectNotContaining]"));
          return true;
        }
        out.add(name(matcher.native.flags, "ObjectContaining {", "ObjectNotContaining {"));
        this.deeper(this_ => {
          this_.printObjectProperties(out, sample);
        });
        out.push(ch("}"));
      } else {
        const matcher = jsValueAsClassRef<ExpectStringContaining, typeof ExpectStringContaining>(value, ExpectStringContaining);
        if (matcher !== null) {
          const sample = stringValueGetCached(value);
          if (sample === null) return false;
          out.add(name(matcher.native.flags, "StringContaining ", "StringNotContaining "));
          this.printChild(out, sample);
        } else {
          const matcher = jsValueAsClassRef<ExpectStringMatching, typeof ExpectStringMatching>(value, ExpectStringMatching);
          if (matcher !== null) {
            const sample = testValueGetCached(value);
            if (sample === null) return false;
            out.add(name(matcher.native.flags, "StringMatching ", "StringNotMatching "));
            this.printChild(out, toRegExp(sample));
          } else {
            const matcher = jsValueAsClassRef<ExpectCloseTo, typeof ExpectCloseTo>(value, ExpectCloseTo);
            if (matcher !== null) {
              const number = numberValueGetCached(value);
              const digits = digitsValueGetCached(value);
              if (!(number !== null && digits !== null)) return false;
              out.add(name(matcher.native.flags, "NumberCloseTo ", "NumberNotCloseTo "));
              writeString(out, number);
              const digits2 = digits.toInt32();
              out.addShort(0x2820n, 2);
              out.addText(String(digits2));
              out.addShort(0x746967696420n, 6);
              out.addText(digits2 === 1 ? "" : "s");
              out.push(41);
            } else {
              const matcher = jsValueAsClassRef<ExpectCustomAsymmetricMatcher, typeof ExpectCustomAsymmetricMatcher>(
                value,
                ExpectCustomAsymmetricMatcher,
              );
              if (matcher !== null) {
                const arguments_ = capturedArgsGetCached(value);
                const matcherFn = matcherFnGetCached(value);
                if (!(arguments_ !== null && matcherFn !== null)) return false;
                if (flagsNot(matcher.native.flags)) out.addShort(0x2e746f6en, 4);
                out.add(utf8BytesSlice(jsValueGetName(matcherFn).toUtf8()));
                out.push(ch("<"));
                const iter = jsValueArrayIterator(arguments_);
                for (;;) {
                  const argument = iter.next();
                  if (argument === null) break;
                  if (iter.i > 1) out.addShort(0x202cn, 2);
                  if (this.snapshotFormat === Format.Vitest) {
                    const lhs = this.indent;
                    this.indent = 0;
                    const lhs2 = this.printBasicPrototype;
                    this.printBasicPrototype = true;
                    const lhs3 = this.printFunctionName;
                    this.printFunctionName = true;
                    const lhs4 = this.isInline;
                    this.isInline = false;
                    const lhs5 = this.maxDepth;
                    this.maxDepth = 0xffffffff;
                    const lhs6 = this.maxWidth;
                    this.maxWidth = 0xffffffff;
                    const result = failureOf(() => this.printChild(out, argument), ThrownJsError);
                    this.indent = lhs as u32;
                    this.printBasicPrototype = lhs2 as boolean;
                    this.printFunctionName = lhs3 as boolean;
                    this.isInline = lhs4 as boolean;
                    this.maxDepth = lhs5 as u32;
                    this.maxWidth = lhs6 as u32;
                    if (result instanceof ThrownJsError) throw result;
                  } else {
                    out.add(utf8BytesSlice(jsValueToBunString(argument).toUtf8()));
                  }
                }
                out.push(ch(">"));
              } else if (value.isExpectAny()) {
                const constructor_ = constructorValueGetCached(value);
                if (constructor_ === null) return false;
                out.addShort(0x3c796e41n, 4);
                const name = jsValueGetClassName(constructor_);
                const name2 = name.toUtf8();
                const all = utf8BytesSlice(name2).length === 0 ? letters("<anonymous>") : utf8BytesSlice(name2);
                out.add(all);
                out.push(ch(">"));
              } else if (value.isExpectAnything()) {
                out.addShort(0x676e696874796e41n, 8);
              } else {
                return false;
              }
            }
          }
        }
      }
    }
    return true;
  }

  printForeignAsymmetricMatcher(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, matcher: JSValue): void {
    "use cold";
    const name = callMethod(matcher, "toString", []);
    const isOneOf = (names: Lasting<string[]>): boolean => {
      for (const known of names) if (prettyFormatIsText(name, bytesOf(known))) return true;
      return false;
    };
    const isList = isOneOf(["ArrayContaining", "ArrayNotContaining"]);
    if ((isList || isOneOf(["ObjectContaining", "ObjectNotContaining"])) && this.isAtMaxDepth()) {
      out.push(ch("["));
      writeString(out, name);
      out.push(ch("]"));
    } else if (isList) {
      writeString(out, name);
      out.addShort(0x5b20n, 2);
      const sample = member(matcher, "sample");
      this.deeper(this_ => {
        this_.printListItems(out, sample);
      });
      out.push(ch("]"));
    } else if (isOneOf(["ObjectContaining", "ObjectNotContaining"])) {
      writeString(out, name);
      out.addShort(0x7b20n, 2);
      const sample = member(matcher, "sample");
      this.deeper(this_ => {
        this_.printObjectProperties(out, sample);
      });
      out.push(ch("}"));
    } else if (isOneOf(["StringMatching", "StringNotMatching", "StringContaining", "StringNotContaining"])) {
      writeString(out, name);
      out.push(ch(" "));
      this.printChild(out, member(matcher, "sample"));
    } else {
      const toAsymmetricMatcher = member(matcher, "toAsymmetricMatcher");
      if (!jsValueIsCallable(toAsymmetricMatcher)) {
        const class_ = jsValueToBunString(member(member(matcher, "constructor"), "name"));
        throw new ThrownJsError(
          jsGlobalObjectThrowTypeError(`Asymmetric matcher ${formatted(f => class_.fmt2(f))} does not implement toAsymmetricMatcher()`),
        );
      }
      writePrintedByPlugin(out, toAsymmetricMatcher.withCall(matcher, []));
    }
  }

  printImmutable(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, value: JSValue): boolean {
    const isTrue = (name: string): boolean => member(value, name).eq2(JSVALUE_TRUE);
    if (!isTrue("@@__IMMUTABLE_ITERABLE__@@") && !isTrue("@@__IMMUTABLE_RECORD__@@")) return false;
    const has = (names: Lasting<string[]>): boolean => firstTruthy(value, names) !== null;
    let name: Bytes;
    let keyed: boolean;
    let listed: boolean;
    if (has(["@@__IMMUTABLE_MAP__@@"])) {
      name = has(["@@__IMMUTABLE_ORDERED__@@"]) ? letters("OrderedMap") : letters("Map");
      keyed = true;
      listed = true;
    } else if (has(["@@__IMMUTABLE_LIST__@@"])) {
      name = letters("List");
      keyed = false;
      listed = true;
    } else if (has(["@@__IMMUTABLE_SET__@@"])) {
      name = has(["@@__IMMUTABLE_ORDERED__@@"]) ? letters("OrderedSet") : letters("Set");
      keyed = false;
      listed = true;
    } else if (has(["@@__IMMUTABLE_STACK__@@"])) {
      name = letters("Stack");
      keyed = false;
      listed = true;
    } else {
      if (!has(["@@__IMMUTABLE_SEQ__@@"])) {
        this.printImmutableRecord(out, value);
        return true;
      }
      if (has(["@@__IMMUTABLE_KEYED__@@"])) {
        name = letters("Seq");
        keyed = true;
        listed = has(["_iter", "_object"]);
      } else {
        name = letters("Seq");
        keyed = false;
        listed = has(["_iter", "_array", "_collection", "_iterable"]);
      }
    }
    if (this.isAtMaxDepth()) {
      out.addText("[Immutable.");
      out.add(name);
      out.push(ch("]"));
      return true;
    }
    out.addText("Immutable.");
    out.add(name);
    out.add(keyed ? letters(" {") : letters(" ["));
    if (!listed) {
      out.addShort(0xa680e2n, 3);
    } else if (keyed) {
      this.deeper(this_ => {
        this_.printIterated(out, value, "entries", letters(": "), false);
      });
    } else {
      this.deeper(this_ => {
        this_.printIterated(out, value, "values", null, false);
      });
    }
    out.push(keyed ? ch("}") : ch("]"));
    return true;
  }

  printImmutableRecord(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, record: JSValue): void {
    const isLeaf = this.isAtMaxDepth();
    out.add(isLeaf ? letters("[Immutable.") : letters("Immutable."));
    const name = firstTruthy(record, ["_name"]);
    if (name !== null) writeString(out, name);
    else out.addShort(0x64726f636552n, 6);
    if (isLeaf) {
      out.push(ch("]"));
      return;
    }
    out.addShort(0x7b20n, 2);
    this.deeper(this_ => {
      this_.printIndented(out, (this2, out2) => {
        let i: u32 = 0;
        // The plugin re-reads `_keys` and its length on every iteration, so don't hoist them.
        while (i < lengthOf(member(record, "_keys"))) {
          const key = prettyFormatItem(member(record, "_keys"), i);
          i = (i + 1) >>> 0;
          const value = callMethod(record, "get", [key]);
          this2.checkLength(out2.length);
          this2.startItem(out2);
          if ((i - 1) >>> 0 === this2.maxWidth) {
            writeRest(out2, null);
            break;
          }
          this2.printChild(out2, key);
          out2.addShort(0x203an, 2);
          this2.printChild(out2, value);
          this2.endItem(out2);
        }
      });
    });
    out.push(ch("}"));
  }

  printMarkup(
    this: Pinned<PrettyFormatFormatter>,
    out: Pinned<Buf>,
    tag: Bytes,
    props: JSValue | null,
    skipChildrenProp: boolean,
    children: JSValue | null,
  ): void {
    out.push(ch("<"));
    out.add(tag);
    const afterTag = out.length;
    if (props !== null) {
      const this_ = IndentScope.new(this);
      let thisLives = true;
      try {
        forEachSortedProperty(props, this_.value.snapshotFormat, (key, value) => {
          if (!jsValueIsString(key) || value.isUndefined()) return;
          const key2 = jsValueToBunString(key);
          if (skipChildrenProp && key2.eqAscii(letters("children"))) return;
          if (
            this_.value.snapshotFormat === Format.Vitest &&
            jsValueIsStringLiteral(value) &&
            isHiddenByVitest(utf8BytesSlice(jsValueToBunString(value).toUtf8()))
          )
            return;
          this_.value.newLine(out);
          out.add(utf8BytesSlice(key2.toUtf8()));
          out.push(ch("="));
          // Print it on its own line inside the braces, then drop that line break if it fit on one line.
          const braces = !jsValueIsStringLiteral(value);
          const open = out.length + 1;
          const this2 = IndentScope.new(this_.value);
          let x: usize;
          try {
            if (braces) {
              out.push(ch("{"));
              this2.value.newLine(out);
            }
            const start = out.length;
            this2.value.printChild(out, value);
            x = start;
          } finally {
            this2.drop();
          }
          if (braces) {
            if (containsChar(out.room.subarray(x, out.length), 10)) this_.value.newLine(out);
            else out.cut(open, x);
            out.push(ch("}"));
          }
        });
      } finally {
        if (thisLives) this_.drop();
      }
    }
    const hasProps = out.length !== afterTag;
    if (hasProps) this.newLine(out);
    const endOfOpenTag = out.length;
    out.push(ch(">"));
    if (children !== null) {
      using this_ = IndentScope.new(this);
      if (skipChildrenProp) this_.value.printFlattenedChildren(out, children);
      else this_.value.printMappedChildren(out, children);
    }
    if (out.length === endOfOpenTag + 1) {
      out.truncate(endOfOpenTag);
      out.add(hasProps && !this.isInline ? letters("/>") : letters(" />"));
      return;
    }
    this.newLine(out);
    out.addShort(0x2f3cn, 2);
    out.add(tag);
    out.push(ch(">"));
  }

  printFlattenedChildren(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, child: JSValue): void {
    if (!isSafeToRecurse(init())) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
    if (isArray(child)) {
      const end = lengthOf(child);
      for (let i = 0; i < end; i++) this.printFlattenedChildren(out, prettyFormatItem(child, i));
      return;
    }
    if (child.isUndefinedOrNull() || child.eq2(JSVALUE_FALSE) || (jsValueIsStringLiteral(child) && !jsValueToBoolean(child))) return;
    this.printMarkupChild(out, child);
  }

  /** pretty-format's `printChildren(children)`, which calls `children.map()` and so skips holes. */
  printMappedChildren(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, children: JSValue): void {
    if (!isArray(children)) throw new ThrownJsError(jsGlobalObjectThrowTypeError("children.map is not a function"));
    const end = lengthOf(children);
    for (let i = 0; i < end; i++) if (hasIndex(children, i)) this.printMarkupChild(out, prettyFormatItem(children, i));
  }

  printMarkupChild(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, child: JSValue): void {
    this.checkLength(out.length);
    this.newLine(out);
    if (!jsValueIsStringLiteral(child)) {
      this.printChild(out, child);
      return;
    }
    const text = jsValueToBunString(child);
    const text2 = text.toUtf8();
    let rest = utf8BytesSlice(text2);
    for (;;) {
      const i = indexOfAny(rest, letters("<>"));
      if (i === null) break;
      out.add(rest.subarray(0, i));
      out.add(rest[i] === ch("<") ? letters("&lt;") : letters("&gt;"));
      rest = rest.subarray(i + 1);
    }
    out.add(rest);
  }

  printReactTestJson(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, object: JSValue): void {
    const tag = jsValueToBunString(member(object, "type"));
    if (this.isAtMaxDepth()) {
      PrettyFormatFormatter.printMarkupAsLeaf(out, utf8BytesSlice(tag.toUtf8()));
      return;
    }
    const jsValue = member(object, "props");
    const props = jsValueToBoolean(jsValue) ? jsValue : null;
    const objectMember = member(object, "children");
    const children = jsValueToBoolean(objectMember) ? objectMember : null;
    this.deeper(this_ => {
      this_.printMarkup(out, utf8BytesSlice(tag.toUtf8()), props, false, children);
    });
  }

  /** `legacy` means React 18 or older. */
  printReactElement(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, element: JSValue, legacy: boolean): void {
    const tag = pinned(PrettyFormatFormatter.reactTypeName(member(element, "type"), legacy));
    if (this.isAtMaxDepth()) {
      PrettyFormatFormatter.printMarkupAsLeaf(out, tag.bytes());
      return;
    }
    const props = member(element, "props");
    const children = props.isUndefinedOrNull() ? null : member(props, "children");
    this.deeper(this_ => {
      this_.printMarkup(out, tag.bytes(), props, true, children);
    });
  }

  static printMarkupAsLeaf(out: Pinned<Buf>, tag: Bytes): void {
    "use inline";
    out.push(ch("<"));
    out.add(tag);
    out.addShort(0x3e2f20a680e220n, 7);
  }

  static reactTypeName(type_: JSValue, legacy: boolean): Buf {
    const text = (value: JSValue): Pinned<Buf> => jsValueToBunString(value).toOwnedSlice();
    const wrapped = (wrapper: string, name: JSValue | null): Pinned<Buf> => {
      const wrapped2 = pinned(Buf.ofText(wrapper));
      if (name !== null) {
        wrapped2.push(ch("("));
        wrapped2.add(text(name).bytes());
        wrapped2.push(ch(")"));
      }
      return wrapped2;
    };
    if (jsValueIsStringLiteral(type_)) return text(type_).moved();
    if (jsValueIsCallable(type_)) {
      const truthy = firstTruthy(type_, ["displayName", "name"]);
      return truthy !== null ? text(truthy).moved() : Buf.ofText("Unknown");
    }
    const is = (symbol: JSValue, name: Bytes): boolean => jsValueIsSymbol(symbol) && symbol.eq2(jsValueSymbolFor(name));
    if (is(type_, letters("react.fragment"))) return Buf.ofText("React.Fragment");
    if (is(type_, letters("react.suspense"))) return Buf.ofText("React.Suspense");
    if (jsValueIsObject(type_)) {
      const kind = member(type_, "$$typeof");
      if (is(kind, legacy ? letters("react.provider") : letters("react.context"))) return Buf.ofText("Context.Provider");
      if (is(kind, legacy ? letters("react.context") : letters("react.consumer"))) return Buf.ofText("Context.Consumer");
      if (is(kind, letters("react.forward_ref"))) {
        const name = firstTruthy(type_, ["displayName"]);
        if (name !== null) return text(name).moved();
        return wrapped("ForwardRef", firstTruthy(member(type_, "render"), ["displayName", "name"])).moved();
      }
      if (is(kind, letters("react.memo"))) {
        const name = firstTruthy(type_, ["displayName"]) ?? firstTruthy(member(type_, "type"), ["displayName", "name"]);
        return wrapped("Memo", name).moved();
      }
    }
    return Buf.ofText("UNDEFINED");
  }

  printWithSerializer(this: Pinned<PrettyFormatFormatter>, out: Pinned<Buf>, value: JSValue): boolean {
    "use cold";
    const serializers = this.serializers;
    if (serializers === null) return false;
    const iter = jsValueArrayIterator(serializers);
    for (let plugin = iter.next(); plugin !== null; plugin = iter.next()) {
      if (!jsValueIsObject(plugin)) continue;
      const test = jsValueGet2(plugin, "test");
      if (!(test !== null && jsValueIsCallable(test))) continue;
      if (!jsValueToBoolean(test.withCall(plugin, [value]))) continue;
      const printed = this.callSerializer(plugin, value);
      writePrintedByPlugin(out, printed);
      return true;
    }
    return false;
  }

  callSerializer(this: Pinned<PrettyFormatFormatter>, plugin: JSValue, value: JSValue): JSValue {
    const text = (text2: string): JSValue => stringToJs(CoreString.staticString(text2));
    const spaces = (levels: u32): JSValue => createUtf8ForJs(Buf.filled(levels * 2, ch(" ")).bytes());
    const config2 = this.config;
    let config: JSValue;
    if (config2 !== null) {
      config = config2;
    } else {
      const noColor = jsValueCreateEmptyObject(2);
      jsValuePut<Bytes>(noColor, letters("close"), text(""));
      jsValuePut<Bytes>(noColor, letters("open"), text(""));
      const colors = jsValueCreateEmptyObject(5);
      for (const name of [letters("comment"), letters("content"), letters("prop"), letters("tag"), letters("value")] as const) {
        jsValuePut<Bytes>(colors, name, noColor);
      }
      const config2 = jsValueCreateEmptyObject(14);
      jsValuePut<Bytes>(config2, letters("callToJSON"), JSVALUE_TRUE);
      jsValuePut<Bytes>(config2, letters("colors"), colors);
      jsValuePut<Bytes>(config2, letters("compareKeys"), JSVALUE_UNDEFINED);
      jsValuePut<Bytes>(config2, letters("escapeRegex"), JSVALUE_TRUE);
      jsValuePut<Bytes>(config2, letters("escapeString"), JSVALUE_FALSE);
      jsValuePut<Bytes>(config2, letters("indent"), text("  "));
      jsValuePut<Bytes>(config2, letters("maxDepth"), JSValue.jsNumber(floatOf(0x7ff0000000000000n)));
      jsValuePut<Bytes>(config2, letters("maxWidth"), JSValue.jsNumber(floatOf(0x7ff0000000000000n)));
      jsValuePut<Bytes>(config2, letters("min"), JSVALUE_FALSE);
      jsValuePut<Bytes>(config2, letters("plugins"), this.serializers ?? JSVALUE_UNDEFINED);
      jsValuePut<Bytes>(config2, letters("printBasicPrototype"), JSVALUE_FALSE);
      jsValuePut<Bytes>(config2, letters("printFunctionName"), JSVALUE_FALSE);
      jsValuePut<Bytes>(config2, letters("spacingInner"), text("\n"));
      jsValuePut<Bytes>(config2, letters("spacingOuter"), text("\n"));
      if (this.snapshotFormat === Format.Vitest) jsValuePut<Bytes>(config2, letters("printShadowRoot"), JSVALUE_TRUE);
      this.config = config2;
      config = config2;
    }
    const indentation = spaces(this.indent);
    const refs = this.ancestors.toJsArray();
    const serialize = jsValueGet2(plugin, "serialize");
    if (serialize !== null && jsValueIsCallable(serialize)) {
      const depth = JSValue.jsNumber(this.ancestors.len as number);
      const printer = jsFunctionCreate("printer", Bun__JestPrettyFormat__printer, 6, CreateJSFunctionOptions.default());
      return serialize.withCall(plugin, [value, config, indentation, depth, refs, printer]);
    }
    const print = jsValueGet2(plugin, "print");
    if (!(print !== null && jsValueIsCallable(print))) return JSVALUE_UNDEFINED;
    const printChild = jsFunctionCreate("print", Bun__JestPrettyFormat__printChild, 1, CreateJSFunctionOptions.default()).withBind(
      JSVALUE_UNDEFINED,
      CoreString.staticString("print"),
      1,
      [config, indentation, refs],
    );
    const indent = jsFunctionCreate("indent", Bun__JestPrettyFormat__indent, 1, CreateJSFunctionOptions.default()).withBind(
      JSVALUE_UNDEFINED,
      CoreString.staticString("indent"),
      1,
      [spaces((this.indent + 1) >>> 0)],
    );
    const options = jsValueCreateEmptyObject(3);
    jsValuePut<Bytes>(options, letters("edgeSpacing"), text("\n"));
    jsValuePut<Bytes>(options, letters("min"), JSVALUE_FALSE);
    jsValuePut<Bytes>(options, letters("spacing"), text("\n"));
    const colors = jsValueGet2(config, "colors") ?? JSVALUE_UNDEFINED;
    return print.withCall(plugin, [value, printChild, indent, options, colors]);
  }
}

const enum Tag {
  StringPossiblyFormatted,
  String,
  Undefined,
  Double,
  Integer,
  Null,
  Boolean,
  Array,
  Object,
  Function,
  Class,
  Error,
  TypedArray,
  Map,
  Set,
  Symbol,
  BigInt,
  GlobalObject,
  Private,
  Promise,
  JSON,
  NativeCode,
  JSX,
  Event,
}

function tagIsPrimitive(self: Tag): boolean {
  switch (self) {
    case Tag.String:
    case Tag.StringPossiblyFormatted:
    case Tag.Undefined:
    case Tag.Double:
    case Tag.Integer:
    case Tag.Null:
    case Tag.Boolean:
    case Tag.Symbol:
    case Tag.BigInt:
      return true;
    default:
      return false;
  }
}

function tagCanHaveCircularReferences(self: Tag): boolean {
  "use inline";
  switch (self) {
    case Tag.Array:
    case Tag.Object:
    case Tag.Map:
    case Tag.Set:
    case Tag.JSX:
      return true;
    default:
      return false;
  }
}

class TagResult implements Value {
  constructor(
    readonly tag: Tag,
    readonly cell: JSType,
  ) {}

  withTag(value: Tag): TagResult {
    "use inline";
    return new TagResult(value, this.cell);
  }
}

function tagGet(value: JSValue): TagResult {
  if (value.isEmpty() || value.eq2(JSVALUE_UNDEFINED)) return new TagResult(Tag.Undefined, JSTYPE_Cell);
  if (value.eq2(JSVALUE_NULL)) return new TagResult(Tag.Null, JSTYPE_Cell);
  if (value.isInt32()) return new TagResult(Tag.Integer, JSTYPE_Cell);
  if (value.isNumber()) return new TagResult(Tag.Double, JSTYPE_Cell);
  if (value.isBoolean()) return new TagResult(Tag.Boolean, JSTYPE_Cell);
  if (!value.isCell()) return new TagResult(Tag.NativeCode, JSTYPE_Cell);
  const jsType = value.jsType();
  if (jsTypeIsHidden(jsType)) return new TagResult(Tag.NativeCode, jsType);
  // Cell is the "unknown" type
  if (jsType === JSTYPE_Cell) return new TagResult(Tag.NativeCode, jsType);
  if (jsType === JSTYPE_DOMWrapper) return new TagResult(Tag.Private, jsType);
  // If we check an Object has a method table and it does not
  // it will crash
  if (jsType === JSTYPE_InternalFunction && jsValueIsPlaceholderForOmittedBuiltin(value)) return new TagResult(Tag.Function, jsType);
  if (jsType !== JSTYPE_Object && jsValueIsCallable(value)) {
    if (jsValueIsClass(value)) return new TagResult(Tag.Class, jsType);
    // TODO: we print InternalFunction as Object because we have a lot of
    // callable namespaces and printing the contents of it is better than [Function: namespace]
    // ideally, we would print [Function: namespace] { ... } on all functions, internal and js.
    // what we'll do later is rid of .Function and .Class and handle the prefix in the .Object formatter
    return new TagResult(jsType === JSTYPE_InternalFunction ? Tag.Object : Tag.Function, jsType);
  }
  if (jsType === JSTYPE_GlobalProxy) return tagGet(jsValueGetProxyTarget(value));
  // Is this a react element?
  if (jsTypeIsObject(jsType) && jsType !== JSTYPE_ProxyObject) {
    const typeofSymbol = jsValueGetOwnTruthy(value, "$$typeof");
    if (typeofSymbol !== null) {
      for (const name of [REACT_19_ELEMENT, letters("react.element"), letters("react.fragment")] as const) {
        if (typeofSymbol.eq2(jsValueSymbolFor(name))) return new TagResult(Tag.JSX, jsType);
      }
    }
  }
  // None of these should ever exist here
  // But we're going to check anyway
  const tag =
    jsType === JSTYPE_ErrorInstance
      ? Tag.Error
      : jsType === JSTYPE_NumberObject
        ? Tag.Double
        : jsType === JSTYPE_DerivedArray || jsType === JSTYPE_Array
          ? Tag.Array
          : jsType === JSTYPE_DerivedStringObject || jsType === JSTYPE_String || jsType === JSTYPE_StringObject
            ? Tag.String
            : jsType === JSTYPE_RegExpObject
              ? Tag.String
              : jsType === JSTYPE_Symbol
                ? Tag.Symbol
                : jsType === JSTYPE_BooleanObject
                  ? Tag.Boolean
                  : jsType === JSTYPE_JSFunction ||
                      jsType === JSTYPE_CompiledClosure ||
                      jsType === JSTYPE_SlimClosure ||
                      jsType === JSTYPE_SlimClosureWithProperties
                    ? Tag.Function
                    : jsType === JSTYPE_WeakMap || jsType === JSTYPE_Map
                      ? Tag.Map
                      : jsType === JSTYPE_WeakSet || jsType === JSTYPE_Set
                        ? Tag.Set
                        : jsType === JSTYPE_JSDate
                          ? Tag.JSON
                          : jsType === JSTYPE_JSPromise
                            ? Tag.Promise
                            : jsType === JSTYPE_Object && jsValueIsCompiledGenerator(value)
                              ? Tag.JSON
                              : jsType === JSTYPE_Object ||
                                  jsType === JSTYPE_FinalObject ||
                                  jsType === JSTYPE_CompiledObject ||
                                  jsType === JSTYPE_ModuleNamespaceObject ||
                                  jsType === JSTYPE_GlobalObject
                                ? Tag.Object
                                : jsType === JSTYPE_ArrayBuffer ||
                                    jsType === JSTYPE_Int8Array ||
                                    jsType === JSTYPE_Uint8Array ||
                                    jsType === JSTYPE_Uint8ClampedArray ||
                                    jsType === JSTYPE_Int16Array ||
                                    jsType === JSTYPE_Uint16Array ||
                                    jsType === JSTYPE_Int32Array ||
                                    jsType === JSTYPE_Uint32Array ||
                                    jsType === JSTYPE_Float16Array ||
                                    jsType === JSTYPE_Float32Array ||
                                    jsType === JSTYPE_Float64Array ||
                                    jsType === JSTYPE_BigInt64Array ||
                                    jsType === JSTYPE_BigUint64Array ||
                                    jsType === JSTYPE_DataView
                                  ? Tag.TypedArray
                                  : jsType === JSTYPE_HeapBigInt
                                    ? Tag.BigInt
                                    : jsType === JSTYPE_GetterSetter ||
                                        jsType === JSTYPE_CustomGetterSetter ||
                                        jsType === JSTYPE_APIValueWrapper ||
                                        jsType === JSTYPE_NativeExecutable ||
                                        jsType === JSTYPE_ProgramExecutable ||
                                        jsType === JSTYPE_ModuleProgramExecutable ||
                                        jsType === JSTYPE_EvalExecutable ||
                                        jsType === JSTYPE_FunctionExecutable ||
                                        jsType === JSTYPE_UnlinkedFunctionExecutable ||
                                        jsType === JSTYPE_UnlinkedProgramCodeBlock ||
                                        jsType === JSTYPE_UnlinkedModuleProgramCodeBlock ||
                                        jsType === JSTYPE_UnlinkedEvalCodeBlock ||
                                        jsType === JSTYPE_UnlinkedFunctionCodeBlock ||
                                        jsType === JSTYPE_CodeBlock ||
                                        jsType === JSTYPE_JSCellButterfly ||
                                        jsType === JSTYPE_JSSourceCode ||
                                        jsType === JSTYPE_JSCallee ||
                                        jsType === JSTYPE_GlobalLexicalEnvironment ||
                                        jsType === JSTYPE_LexicalEnvironment ||
                                        jsType === JSTYPE_ModuleEnvironment ||
                                        jsType === JSTYPE_StrictEvalActivation ||
                                        jsType === JSTYPE_WithScope
                                      ? Tag.NativeCode
                                      : jsType === JSTYPE_Event
                                        ? Tag.Event
                                        : Tag.JSON;
  return new TagResult(tag, jsType);
}

export class WrappedWriterMutDynWrite implements Value {
  constructor(
    readonly ctx: Write,
    public failed: boolean,
  ) {}

  static new(ctx: Write): Pinned<WrappedWriterMutDynWrite> {
    return new WrappedWriterMutDynWrite(ctx, false);
  }

  print(this: Pinned<WrappedWriterMutDynWrite>, args: string): void {
    if (failureOf(() => ioWriteFmt_DynWrite(this.ctx, args), ThrownErrorError) instanceof ThrownErrorError) this.failed = true;
  }

  writeAll(this: Pinned<WrappedWriterMutDynWrite>, buf: Bytes): void {
    "use inline";
    if (failureOf(() => this.writeAllRaw(buf), ThrownErrorError) instanceof ThrownErrorError) this.failed = true;
  }

  writeAllRaw(this: Pinned<WrappedWriterMutDynWrite>, buf: Bytes): void {
    writeWriteAll(this.ctx, buf);
  }
}

class WrappedWriterWriteFmtAdapterAsFmt implements Value {
  constructor(
    public ctx: Pinned<FmtAdapterAsFmt>,
    public failed: boolean,
  ) {}

  static new(ctx: Pinned<FmtAdapterAsFmt>): Pinned<WrappedWriterWriteFmtAdapterAsFmt> {
    return new WrappedWriterWriteFmtAdapterAsFmt(ctx, false);
  }

  print(this: Pinned<WrappedWriterWriteFmtAdapterAsFmt>, args: string): void {
    if (failureOf(() => this.ctx.writeFmt(args), ThrownErrorError) instanceof ThrownErrorError) this.failed = true;
  }

  writeAll(this: Pinned<WrappedWriterWriteFmtAdapterAsFmt>, buf: Bytes): void {
    "use inline";
    if (failureOf(() => this.writeAllRaw(buf), ThrownErrorError) instanceof ThrownErrorError) this.failed = true;
  }

  writeAllRaw(this: Pinned<WrappedWriterWriteFmtAdapterAsFmt>, buf: Bytes): void {
    this.ctx.writeAll(buf);
  }

  writeString(this: Pinned<WrappedWriterWriteFmtAdapterAsFmt>, str: CoreString): void {
    "use inline";
    this.print(`${formatted(f => str.fmt2(f))}`);
  }

  write16Bit(this: Pinned<WrappedWriterWriteFmtAdapterAsFmt>, input: Lasting<u16[]>): void {
    "use inline";
    // `formatUtf16Type` writes through `fmt::Write`; buffer to a `String`
    // and forward bytes (UTF-16 → UTF-8 conversion is the point, so the
    // intermediate allocation is unavoidable without a `Write` overload).
    let buf: string = "";
    const ref = new Ref<string>(buf);
    const result = formatUtf16Type_String(input, ref);
    buf = ref.value;
    if (result === null) {
      this.failed = true;
      return;
    }
    let result2: true | ThrownErrorError;
    try {
      this.ctx.writeAll(bytesOf(buf));
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result2 = e;
    }
    if (result2 instanceof ThrownErrorError) this.failed = true;
  }
}

class MapIterator<ENABLE_ANSI_COLORS extends Exact<boolean>> implements Value {
  constructor(
    public formatter: Pinned<PrettyFormatFormatter>,
    readonly writer: Pinned<FmtAdapterAsFmt>,
    readonly enableAnsiColors: ENABLE_ANSI_COLORS,
  ) {}
}

function mapIteratorForEach<ENABLE_ANSI_COLORS extends boolean>(
  given: true | null,
  ctx: Pinned<MapIterator<ENABLE_ANSI_COLORS>>,
  nextValue: JSValue,
): void {
  if (ctx.formatter.failed) return;
  const result = caught(() => jsObjectGetIndex(nextValue, 0), ThrownJsError);
  if (!!(result instanceof ThrownJsError)) return;
  const key = result as JSValue;
  const result2 = caught(() => jsObjectGetIndex(nextValue, 1), ThrownJsError);
  if (!!(result2 instanceof ThrownJsError)) return;
  const value = result2 as JSValue;
  const result3 = failureOf(() => ctx.formatter.writeIndent(ctx.writer), ThrownErrorError);
  if (result3 instanceof ThrownErrorError) return;
  const result4 = caught(() => tagGet(key), ThrownJsError);
  if (!!(result4 instanceof ThrownJsError)) return;
  const keyTag = result4 as TagResult;
  const result5 = failureOf(() => ctx.formatter.format(keyTag, ctx.writer, key, ctx.enableAnsiColors), ThrownJsError);
  if (result5 instanceof ThrownJsError) return;
  const result6 = failureOf(() => ctx.writer.writeAll(letters(" => ")), ThrownErrorError);
  if (result6 instanceof ThrownErrorError) return;
  const result7 = caught(() => tagGet(value), ThrownJsError);
  if (!!(result7 instanceof ThrownJsError)) return;
  const valueTag = result7 as TagResult;
  const result8 = failureOf(() => ctx.formatter.format(valueTag, ctx.writer, value, ctx.enableAnsiColors), ThrownJsError);
  if (result8 instanceof ThrownJsError) return;
  const result9 = failureOf(() => ctx.formatter.printComma(ctx.writer, ctx.enableAnsiColors), ThrownErrorError);
  if (result9 instanceof ThrownErrorError) return;
  failureOf(() => ctx.writer.writeAll(letters("\n")), ThrownErrorError);
}

class SetIterator<ENABLE_ANSI_COLORS extends Exact<boolean>> implements Value {
  constructor(
    public formatter: Pinned<PrettyFormatFormatter>,
    readonly writer: Pinned<FmtAdapterAsFmt>,
    readonly enableAnsiColors: ENABLE_ANSI_COLORS,
  ) {}
}

function setIteratorForEach<ENABLE_ANSI_COLORS extends boolean>(
  given: true | null,
  ctx: Pinned<SetIterator<ENABLE_ANSI_COLORS>>,
  nextValue: JSValue,
): void {
  if (ctx.formatter.failed) return;
  if (failureOf(() => ctx.formatter.writeIndent(ctx.writer), ThrownErrorError) instanceof ThrownErrorError) return;
  const result = caught(() => tagGet(nextValue), ThrownJsError);
  if (!!(result instanceof ThrownJsError)) return;
  const keyTag = result as TagResult;
  const result2 = failureOf(() => ctx.formatter.format(keyTag, ctx.writer, nextValue, ctx.enableAnsiColors), ThrownJsError);
  if (result2 instanceof ThrownJsError) return;
  const result3 = failureOf(() => ctx.formatter.printComma(ctx.writer, ctx.enableAnsiColors), ThrownErrorError);
  if (result3 instanceof ThrownErrorError) return;
  failureOf(() => ctx.writer.writeAll(letters("\n")), ThrownErrorError);
}

class PropertyIterator<ENABLE_ANSI_COLORS extends Exact<boolean>> implements Value {
  constructor(
    public formatter: Pinned<PrettyFormatFormatter>,
    readonly writer: Pinned<FmtAdapterAsFmt>,
    public i: usize,
    public alwaysNewline: boolean,
    readonly parent: JSValue,
    readonly enableAnsiColors: ENABLE_ANSI_COLORS,
  ) {}

  handleFirstProperty(this: Pinned<PropertyIterator<ENABLE_ANSI_COLORS>>, value: JSValue): void {
    if (!jsTypeIsFunction(value.jsType())) {
      const writer = WrappedWriterWriteFmtAdapterAsFmt.new(this.writer);
      const nameStr = jsValueGetNameProperty(value);
      if (!nameStr.isEmpty() && !nameStr.eqAscii(letters("Object"))) {
        writer.print(`${formatted(f => nameStr.fmt2(f))} `);
      } else {
        const nameStr = jsValueGetNameProperty(jsValueGetPrototype(value));
        if (!nameStr.isEmpty() && !nameStr.eqAscii(letters("Object"))) {
          writer.print(`${formatted(f => nameStr.fmt2(f))} `);
        }
      }
    }
    this.alwaysNewline = true;
    this.formatter.estimatedLineLength = this.formatter.indent * 2 + 1;
    if (this.formatter.indent === 0) failureOf(() => this.writer.writeAll(letters("\n")), ThrownErrorError);
    const classname = jsValueGetClassName(value);
    if (!classname.isEmpty() && !classname.eqAscii(letters("Object"))) {
      failureOf(() => this.writer.writeFmt(`${formatted(f => classname.fmt2(f))} `), ThrownErrorError);
    }
    failureOf(() => this.writer.writeAll(letters("{\n")), ThrownErrorError);
    this.formatter.indent = (this.formatter.indent + 1) >>> 0;
    failureOf(() => this.formatter.writeIndent(this.writer), ThrownErrorError);
  }
}

function propertyIteratorForEach<ENABLE_ANSI_COLORS extends boolean>(
  ctx: Pinned<PropertyIterator<ENABLE_ANSI_COLORS>>,
  key: EncodedSlice,
  value: JSValue,
  isSymbol: boolean,
  isPrivateSymbol: boolean,
): void {
  if (isPrivateSymbol) return;
  if (encodedSliceEqAscii(key, letters("constructor"))) return;
  if (ctx.formatter.failed) return;
  const result = caught(() => tagGet(value), ThrownJsError);
  if (!!(result instanceof ThrownJsError)) return;
  const tag = result as TagResult;
  if (jsTypeIsHidden(tag.cell)) return;
  if (ctx.i === 0) {
    const parent = ctx.parent;
    const result = failureOf(() => ctx.handleFirstProperty(parent), ThrownJsError);
    if (result instanceof ThrownJsError) return;
  } else {
    const result = failureOf(() => ctx.formatter.printComma(ctx.writer, ctx.enableAnsiColors), ThrownErrorError);
    if (result instanceof ThrownErrorError) return;
  }
  const this_ = ctx.formatter;
  const writer = WrappedWriterWriteFmtAdapterAsFmt.new(ctx.writer);
  // ctx.i is incremented at end of fn.
  if (ctx.i > 0) {
    if (ctx.alwaysNewline || this_.alwaysNewlineScope || this_.goodTimeForANewLine()) {
      writer.writeAll(letters("\n"));
      const result = failureOf(() => this_.writeIndent(writer.ctx), ThrownErrorError);
      if (result instanceof ThrownErrorError) {
        ctx.i++;
        return;
      }
      this_.resetLine();
    } else {
      this_.estimatedLineLength++;
      writer.writeAll(letters(" "));
    }
  }
  if (!isSymbol) {
    // TODO: make this one pass?
    if ((!key.is16bit() && isLatin1Identifier(key.bytes)) || (key.is16bit() && isLatin1IdentifierU16(key.utf16Slice()))) {
      this_.addForNewLine(key.len + 2);
      writer.print(
        `${ctx.enableAnsiColors ? "\u001b[0m" : ""}"${formatted(f => encodedSliceFmt(key, f))}"${ctx.enableAnsiColors ? "\u001b[2m" : ""}:${ctx.enableAnsiColors ? "\u001b[0m" : ""} `,
      );
    } else if (key.is16bit()) {
      const utf16Slice = key.utf16Slice();
      this_.addForNewLine(utf16Slice.length + 2);
      if (ctx.enableAnsiColors) writer.writeAll(letters("\u001b[0m\u001b[32m"));
      writer.writeAll(letters('"'));
      writer.write16Bit(utf16Slice);
      writer.print(`"${ctx.enableAnsiColors ? "\u001b[0m\u001b[2m" : ""}:${ctx.enableAnsiColors ? "\u001b[0m" : ""} `);
    } else {
      this_.addForNewLine(key.len + 2);
      writer.print(
        `${ctx.enableAnsiColors ? "\u001b[0m\u001b[32m" : ""}${displayed(formatJsonStringLatin1(key.bytes))}${ctx.enableAnsiColors ? "\u001b[0m\u001b[2m" : ""}:${ctx.enableAnsiColors ? "\u001b[0m" : ""} `,
      );
    }
  } else {
    this_.addForNewLine(12 + key.len);
    writer.print(
      `${ctx.enableAnsiColors ? "\u001b[0m\u001b[2m" : ""}[${ctx.enableAnsiColors ? "\u001b[0m\u001b[34m" : ""}Symbol(${formatted(f => encodedSliceFmt(key, f))})${ctx.enableAnsiColors ? "\u001b[0m\u001b[2m" : ""}]:${ctx.enableAnsiColors ? "\u001b[0m" : ""} `,
    );
  }
  if (jsTypeIsStringLike(tag.cell)) {
    if (ctx.enableAnsiColors) writer.writeAll(letters("\u001b[0m\u001b[32m"));
  }
  const result2 = failureOf(() => this_.format(tag, writer.ctx, value, ctx.enableAnsiColors), ThrownJsError);
  if (result2 instanceof ThrownJsError) {
    ctx.i++;
    return;
  }
  if (jsTypeIsStringLike(tag.cell)) {
    if (ctx.enableAnsiColors) writer.writeAll(letters("\u001b[0m"));
  }
  ctx.i++;
}

const BACKSLASH: u16 = 92;
const CR: u16 = 13;
const LF: u16 = 10;
const FMT: string = "[this.globalThis]";

function tagFrom(tag: ConsoleObjectTag): Tag {
  "use inline";
  // Map the wider `console_object::Tag` onto this file's `Tag`. Only the
  // variants the `writeFormat` hooks actually emit are reachable
  // (Boolean / Double / Object / Private / String); the rest collapse
  // onto `Object` so any future caller still renders something useful.
  // Variants the test-runner formatter has no dedicated arm for:
  return FROM_TABLE[tag];
}

function formatterAmfAddForNewLine(self: Pinned<JscFormatter>, n: usize): void {
  self.addForNewLine(n);
}

export function formatterAmfPrintAs<C extends Exact<boolean>>(
  self: Pinned<JscFormatter>,
  tag: ConsoleObjectTag,
  w: Write,
  v: JSValue,
  cell: JSType,
  c: C,
): void {
  self.format(new ConsoleObjectTagResult(tagPayloadFrom(tag), cell), w, v, c);
}

function jestPrettyFormatPrintAsymmetricMatcherPromisePrefix<
  M extends AsymmetricMatcherFormatter,
  U extends { writeAll(buf: Bytes): void },
>(flags: Flags, matcher: M, writer: Pinned<U>): void {
  switch (flagsPromise_189(flags)) {
    case ExpectPromise.Resolves:
      asymmetricMatcherFormatterAmfAddForNewLine(matcher, 20);
      writer.writeAll(letters("promise resolved to "));
      return;
    case ExpectPromise.Rejects:
      asymmetricMatcherFormatterAmfAddForNewLine(matcher, 20);
      writer.writeAll(letters("promise rejected to "));
      return;
    default:
      return;
  }
}

export function jestPrettyFormatPrintAsymmetricMatcher<
  M extends { amfQuoteStrings(): Aim<boolean> } & AsymmetricMatcherFormatter,
  W,
  ENABLE_ANSI_COLORS extends Exact<boolean>,
  U extends { writeAll(buf: Bytes): void; print(args: string): void; readonly ctx: W },
>(
  this_: M,
  writer: Pinned<U>,
  value: JSValue,
  enableAnsiColors: ENABLE_ANSI_COLORS,
  amfPrintAs: (formatterFormatter: M, tag: ConsoleObjectTag, w: W, v: JSValue, cell: JSType) => void,
  writeAll: (self: W, other: Bytes) => void,
  writeFmt: (self: W, args: string) => void,
): boolean {
  // Passing both the `WrappedWriter` and the raw inner writer
  // would be two live `&mut W` to the same target
  // (UB / borrowck violation), so we accept only the wrapped writer and reach the
  // raw `&mut W` via `writer.ctx` for `printAs` calls — single borrow chain.
  const matcher = jsValueAsClassRef<ExpectAnything, typeof ExpectAnything>(value, ExpectAnything);
  if (matcher !== null) {
    const flags = matcher.native.flags;
    jestPrettyFormatPrintAsymmetricMatcherPromisePrefix(flags, this_, writer);
    if (flagsNot(flags)) {
      asymmetricMatcherFormatterAmfAddForNewLine(this_, 11);
      writer.writeAll(letters("NotAnything"));
    } else {
      asymmetricMatcherFormatterAmfAddForNewLine(this_, 8);
      writer.writeAll(letters("Anything"));
    }
  } else {
    const matcher = jsValueAsClassRef<ExpectAny, typeof ExpectAny>(value, ExpectAny);
    if (matcher !== null) {
      const constructorValue = constructorValueGetCached(value);
      if (constructorValue === null) return true;
      const flags = matcher.native.flags;
      jestPrettyFormatPrintAsymmetricMatcherPromisePrefix(flags, this_, writer);
      if (flagsNot(flags)) {
        asymmetricMatcherFormatterAmfAddForNewLine(this_, 7);
        writer.writeAll(letters("NotAny<"));
      } else {
        asymmetricMatcherFormatterAmfAddForNewLine(this_, 4);
        writer.writeAll(letters("Any<"));
      }
      const className = jsValueGetClassName(constructorValue);
      asymmetricMatcherFormatterAmfAddForNewLine(this_, className.getLength());
      writer.print(`${enableAnsiColors ? "\u001b[36m" : ""}${formatted(f => className.fmt2(f))}${enableAnsiColors ? "\u001b[0m" : ""}`);
      asymmetricMatcherFormatterAmfAddForNewLine(this_, 1);
      writer.writeAll(letters(">"));
    } else {
      const matcher = jsValueAsClassRef<ExpectCloseTo, typeof ExpectCloseTo>(value, ExpectCloseTo);
      if (matcher !== null) {
        const numberValue = numberValueGetCached(value);
        if (numberValue === null) return true;
        const digitsValue = digitsValueGetCached(value);
        if (digitsValue === null) return true;
        const number = numberValue.toInt32();
        const digits = digitsValue.toInt32();
        const flags = matcher.native.flags;
        jestPrettyFormatPrintAsymmetricMatcherPromisePrefix(flags, this_, writer);
        if (flagsNot(flags)) {
          asymmetricMatcherFormatterAmfAddForNewLine(this_, 16);
          writer.writeAll(letters("NumberNotCloseTo"));
        } else {
          asymmetricMatcherFormatterAmfAddForNewLine(this_, 14);
          writer.writeAll(letters("NumberCloseTo "));
        }
        writer.print(`${number} (${digits} digit${digits === 1 ? "" : "s"})`);
      } else {
        const matcher = jsValueAsClassRef<ExpectObjectContaining, typeof ExpectObjectContaining>(value, ExpectObjectContaining);
        if (matcher !== null) {
          const objectValue = objectValueGetCached(value);
          if (objectValue === null) return true;
          const flags = matcher.native.flags;
          jestPrettyFormatPrintAsymmetricMatcherPromisePrefix(flags, this_, writer);
          if (flagsNot(flags)) {
            asymmetricMatcherFormatterAmfAddForNewLine(this_, 20);
            writer.writeAll(letters("ObjectNotContaining "));
          } else {
            asymmetricMatcherFormatterAmfAddForNewLine(this_, 17);
            writer.writeAll(letters("ObjectContaining "));
          }
          amfPrintAs(this_, ConsoleObjectTag.Object, writer.ctx, objectValue, JSTYPE_Object);
        } else {
          const matcher = jsValueAsClassRef<ExpectStringContaining, typeof ExpectStringContaining>(value, ExpectStringContaining);
          if (matcher !== null) {
            const substringValue = stringValueGetCached(value);
            if (substringValue === null) return true;
            const flags = matcher.native.flags;
            jestPrettyFormatPrintAsymmetricMatcherPromisePrefix(flags, this_, writer);
            if (flagsNot(flags)) {
              asymmetricMatcherFormatterAmfAddForNewLine(this_, 20);
              writer.writeAll(letters("StringNotContaining "));
            } else {
              asymmetricMatcherFormatterAmfAddForNewLine(this_, 17);
              writer.writeAll(letters("StringContaining "));
            }
            amfPrintAs(this_, ConsoleObjectTag.String, writer.ctx, substringValue, JSTYPE_String);
          } else {
            const matcher = jsValueAsClassRef<ExpectStringMatching, typeof ExpectStringMatching>(value, ExpectStringMatching);
            if (matcher !== null) {
              const testValue = testValueGetCached(value);
              if (testValue === null) return true;
              const flags = matcher.native.flags;
              jestPrettyFormatPrintAsymmetricMatcherPromisePrefix(flags, this_, writer);
              if (flagsNot(flags)) {
                asymmetricMatcherFormatterAmfAddForNewLine(this_, 18);
                writer.writeAll(letters("StringNotMatching "));
              } else {
                asymmetricMatcherFormatterAmfAddForNewLine(this_, 15);
                writer.writeAll(letters("StringMatching "));
              }
              const this2 = SetForScope.saving<M, boolean>(this_, this3 => {
                const to = this3.amfQuoteStrings();
                return to;
              });
              try {
                if (jsValueIsRegExp(testValue)) {
                  const to = this2.target.amfQuoteStrings();
                  aim<boolean>(to, false);
                }
                amfPrintAs(this2.target, ConsoleObjectTag.String, writer.ctx, testValue, JSTYPE_String);
              } finally {
                this2.drop();
              }
            } else {
              const instance = jsValueAsClassRef<ExpectCustomAsymmetricMatcher, typeof ExpectCustomAsymmetricMatcher>(
                value,
                ExpectCustomAsymmetricMatcher,
              );
              if (instance !== null) {
                const printed = unfailing(
                  () => instance.native.customPrint<W>(value, writer.ctx, true, writeAll, writeFmt),
                  ThrownRuntimeErrorError,
                );
                if (!printed) {
                  // default print (non-overridden by user)
                  const flags = instance.native.flags;
                  const argsValue = capturedArgsGetCached(value);
                  if (argsValue === null) return true;
                  const matcherFn = matcherFnGetCached(value);
                  if (matcherFn === null) return true;
                  const matcherName = jsValueGetName(matcherFn);
                  jestPrettyFormatPrintAsymmetricMatcherPromisePrefix(flags, this_, writer);
                  if (flagsNot(flags)) {
                    asymmetricMatcherFormatterAmfAddForNewLine(this_, 4);
                    writer.writeAll(letters("not "));
                  }
                  asymmetricMatcherFormatterAmfAddForNewLine(this_, matcherName.getLength() + 1);
                  writer.print(`${formatted(f => matcherName.fmt2(f))}`);
                  writer.writeAll(letters(" "));
                  amfPrintAs(this_, ConsoleObjectTag.Array, writer.ctx, argsValue, JSTYPE_Array);
                }
              } else {
                return false;
              }
            }
          }
        }
      }
    }
  }
  return true;
}

function kindOf(object: JSValue): Kind {
  "use inline";
  const kind = fromJsHostCallGeneric<u8>(() => u8Taken(callInternal("SnapshotFormat__kindOf", [object.given()])));
  return OF_KINDS_AT_HAND[kind];
}

function forEachSortedProperty(object: JSValue, format: Format, each: (a: JSValue, b: JSValue) => void): void {
  forEachProperty(object, format, true, 0xffffffff, each);
}

function hasIndex(value: JSValue, index: u32): boolean {
  return fromJsHostCallGeneric<boolean>(() => boolTaken(callInternal("SnapshotFormat__hasIndex", [value.given(), u32Given(index)])));
}

/** Iteration count of `for (let i = 0; i < value.length; i++)`. */
function lengthOf(value: JSValue): u32 {
  "use inline";
  return fromJsHostCallGeneric<u32>(() => u32Taken(callInternal("SnapshotFormat__lengthOf", [value.given()])));
}

/** `Number(value)`, so a BigInt converts instead of throwing. */
export function toNumber(value: JSValue): number {
  "use inline";
  return fromJsHostCallGeneric<number>(() => f64Taken(callInternal("SnapshotFormat__toNumber", [value.given()])));
}

/** `Array.isArray(value)`, which sees through a Proxy. */
function isArray(value: JSValue): boolean {
  "use inline";
  return fromJsHostCallGeneric<boolean>(() => boolTaken(callInternal("SnapshotFormat__isArray", [value.given()])));
}

function prettyFormatItem(value: JSValue, index: u32): JSValue {
  return fromJsHostCall(() => JSValue.taken(callInternal("SnapshotFormat__getIndex", [value.given(), u32Given(index)])));
}

export function memberByValue(value: JSValue, key: JSValue): JSValue {
  return fromJsHostCall(() => JSValue.taken(callInternal("SnapshotFormat__getByValue", [value.given(), key.given()])));
}

function hasMember(value: JSValue, key: JSValue): boolean {
  return fromJsHostCallGeneric<boolean>(() => boolTaken(callInternal("SnapshotFormat__hasByValue", [value.given(), key.given()])));
}

/** putDirect, so only for objects the printer itself created. */
function define(object: JSValue, key: JSValue, value: JSValue): void {
  "use inline";
  fromJsHostCallGeneric_UnitFn(() => {
    unitTaken(callInternal("SnapshotFormat__define", [object.given(), key.given(), value.given()]));
  });
}

/** Jest's and Vitest's `expect.stringMatching()` stores `new RegExp(sample)`. Bun stores the argument as given. */
function toRegExp(pattern: JSValue): JSValue {
  return fromJsHostCall(() => JSValue.taken(callInternal("SnapshotFormat__toRegExp", [pattern.given()])));
}

export function isObjectButNoArray(value: JSValue): boolean {
  return jsValueIsObject(value) && !jsValueIsCallable(value) && !isArray(value);
}

/** jest-snapshot's `deepMerge` and Vitest's `deepMergeSnapshot`. `source` is the property matchers. */
function deepMerge(target: JSValue, source: JSValue, format: Format): JSValue {
  "use cold";
  if (!isSafeToRecurse(init())) throw new ThrownJsError(jsGlobalObjectThrowStackOverflow());
  if (isArray(target) && isArray(source)) return deepMergeArray(target, source, format);
  if (!isObjectButNoArray(target) || !isObjectButNoArray(source)) return target;
  const merged = jsValueCreateEmptyObject(0);
  forEachSortedProperty(target, format, (key, value) => {
    define(merged, key, value);
  });
  forEachMemberOfSource(source, format, (key, fromSource) => {
    const isMatcher = (): boolean => Expect.isAsymmetricMatcher(fromSource) || jsValueToBoolean(member(fromSource, "$$typeof"));
    const value =
      isObjectButNoArray(fromSource) && !isMatcher()
        ? hasMember(target, key)
          ? deepMerge(memberByValue(target, key), fromSource, format)
          : fromSource
        : isArray(fromSource)
          ? deepMergeArray(memberByValue(target, key), fromSource, format)
          : fromSource;
    define(merged, key, value);
  });
  return merged;
}

/** Bun's asymmetric matchers are native, so this reports the properties Jest's and Vitest's matcher objects have. */
function forEachMemberOfSource(source: JSValue, format: Format, each: (a: JSValue, b: JSValue) => void): void {
  const members = membersOfMatcher(source);
  if (members !== null) {
    const [sample, inverse, precision] = members;
    const key = (name: string): JSValue => stringToJs(CoreString.staticString(name));
    each(key("$$typeof"), jsValueSymbolFor(letters("jest.asymmetricMatcher")));
    each(key("inverse"), jsValueFromBoolean(inverse));
    if (precision !== null) each(key("precision"), precision);
    each(key("sample"), sample);
    return;
  }
  forEachSortedProperty(source, format, (key, value) => {
    if (jsValueIsString(key)) {
      each(key, value);
      return;
    }
  });
}

/** Returns `(sample, inverse, precision)`. Only `closeTo()` has a precision. */
function membersOfMatcher(value: JSValue): [JSValue, boolean, JSValue | null] | null {
  if (value.jsType() !== JSTYPE_DOMWrapper) return null;
  const found = (sample: JSValue | null, flags: Flags): [JSValue, boolean, JSValue | null] | null => [
    sample ?? JSVALUE_UNDEFINED,
    flagsNot(flags),
    null,
  ];
  const matcher = jsValueAsClassRef<ExpectArrayContaining, typeof ExpectArrayContaining>(value, ExpectArrayContaining);
  if (matcher !== null) return found(arrayValueGetCached(value), matcher.native.flags);
  const matcher2 = jsValueAsClassRef<ExpectObjectContaining, typeof ExpectObjectContaining>(value, ExpectObjectContaining);
  if (matcher2 !== null) return found(objectValueGetCached(value), matcher2.native.flags);
  const matcher3 = jsValueAsClassRef<ExpectStringContaining, typeof ExpectStringContaining>(value, ExpectStringContaining);
  if (matcher3 !== null) return found(stringValueGetCached(value), matcher3.native.flags);
  const matcher4 = jsValueAsClassRef<ExpectStringMatching, typeof ExpectStringMatching>(value, ExpectStringMatching);
  if (matcher4 !== null) {
    const pattern = testValueGetCached(value);
    const sample = pattern !== null ? toRegExp(pattern) : null;
    return found(sample, matcher4.native.flags);
  }
  const matcher5 = jsValueAsClassRef<ExpectCloseTo, typeof ExpectCloseTo>(value, ExpectCloseTo);
  if (matcher5 !== null) {
    const found2 = found(numberValueGetCached(value), matcher5.native.flags);
    return found2 !== null ? [found2[0], found2[1], digitsValueGetCached(value)] : null;
  }
  const matcher6 = jsValueAsClassRef<ExpectCustomAsymmetricMatcher, typeof ExpectCustomAsymmetricMatcher>(
    value,
    ExpectCustomAsymmetricMatcher,
  );
  if (matcher6 !== null) return found(capturedArgsGetCached(value), matcher6.native.flags);
  const matcher7 = jsValueAsClassRef<ExpectAny, typeof ExpectAny>(value, ExpectAny);
  if (matcher7 !== null) return found(constructorValueGetCached(value), matcher7.native.flags);
  const matcher8 = jsValueAsClassRef<ExpectAnything, typeof ExpectAnything>(value, ExpectAnything);
  if (matcher8 !== null) return found(null, matcher8.native.flags);
  return null;
}

/** The plain object a matcher is in Jest and Vitest, minus `$$typeof`, which `JSON.stringify()` drops anyway. */
export function matcherAsObject(value: JSValue): JSValue | null {
  const members = membersOfMatcher(value);
  if (members === null) return null;
  const [sample, inverse, precision] = members;
  const object = jsValueCreateEmptyObject(3);
  jsValuePut<Bytes>(object, letters("sample"), sample);
  jsValuePut<Bytes>(object, letters("inverse"), jsValueFromBoolean(inverse));
  if (precision !== null) jsValuePut<Bytes>(object, letters("precision"), precision);
  return object;
}

export function writeNameOfMatcher(value: JSValue, out: Pinned<Buf>): boolean {
  if (value.jsType() !== JSTYPE_DOMWrapper) return false;
  const name = (flags: Flags, is: string, isNot: string): string => {
    if (flagsNot(flags)) return isNot;
    return is;
  };
  const matcher = jsValueAsClassRef<ExpectArrayContaining, typeof ExpectArrayContaining>(value, ExpectArrayContaining);
  let x: string;
  if (matcher !== null) {
    x = name(matcher.native.flags, "ArrayContaining", "ArrayNotContaining");
  } else {
    const matcher = jsValueAsClassRef<ExpectObjectContaining, typeof ExpectObjectContaining>(value, ExpectObjectContaining);
    if (matcher !== null) {
      x = name(matcher.native.flags, "ObjectContaining", "ObjectNotContaining");
    } else {
      const matcher = jsValueAsClassRef<ExpectStringContaining, typeof ExpectStringContaining>(value, ExpectStringContaining);
      if (matcher !== null) {
        x = name(matcher.native.flags, "StringContaining", "StringNotContaining");
      } else {
        const matcher = jsValueAsClassRef<ExpectStringMatching, typeof ExpectStringMatching>(value, ExpectStringMatching);
        if (matcher !== null) {
          x = name(matcher.native.flags, "StringMatching", "StringNotMatching");
        } else {
          const matcher = jsValueAsClassRef<ExpectCloseTo, typeof ExpectCloseTo>(value, ExpectCloseTo);
          if (matcher !== null) {
            x = name(matcher.native.flags, "NumberCloseTo", "NumberNotCloseTo");
          } else if (value.isExpectAny()) {
            x = "Any";
          } else if (value.isExpectAnything()) {
            x = "Anything";
          } else {
            const matcher = jsValueAsClassRef<ExpectCustomAsymmetricMatcher, typeof ExpectCustomAsymmetricMatcher>(
              value,
              ExpectCustomAsymmetricMatcher,
            );
            if (matcher !== null) {
              const matcherFn = matcherFnGetCached(value);
              if (matcherFn === null) return false;
              if (flagsNot(matcher.native.flags)) out.addShort(0x2e746f6en, 4);
              out.add(utf8BytesSlice(jsValueGetName(matcherFn).toUtf8()));
              return true;
            }
            return false;
          }
        }
      }
    }
  }
  out.addText(x);
  return true;
}

function deepMergeArray(target: JSValue, source: JSValue, format: Format): JSValue {
  const isVitest = format === Format.Vitest;
  const merged = jsValueCreateEmptyArray(0);
  // Vitest declares `target = []` and `source = []`, so undefined means empty.
  const hasTarget = !(isVitest && target.isUndefined());
  if (hasTarget) {
    const end = lengthOf(target);
    for (let i = 0; i < end; i++) jsValuePutIndex(merged, i, prettyFormatItem(target, i));
  }
  if (isVitest && source.isUndefined()) return merged;
  if (isVitest && !isArray(source)) throw new ThrownJsError(jsGlobalObjectThrowTypeError("source.forEach is not a function"));
  const end = lengthOf(source);
  for (let i = 0; i < end; i++) {
    // Vitest's `forEach()` skips holes. Jest's `entries()` doesn't.
    if (isVitest && !hasIndex(source, i)) continue;
    const fromSource = prettyFormatItem(source, i);
    const fromTarget = hasTarget ? prettyFormatItem(target, i) : JSVALUE_UNDEFINED;
    const out =
      isArray(fromTarget) && (isVitest || isArray(fromSource))
        ? deepMergeArray(fromTarget, fromSource, format)
        : isObjectButNoArray(fromTarget) && (isVitest || !isAnyOrAnything(fromSource))
          ? deepMerge(fromTarget, fromSource, format)
          : fromSource;
    jsValuePutIndex(merged, i, out);
  }
  return merged;
}

function isAnyOrAnything(value: JSValue): boolean {
  "use inline";
  return value.isExpectAny() || value.isExpectAnything();
}

function prettyFormatIsText(value: JSValue, text: Bytes): boolean {
  "use inline";
  return jsValueIsStringLiteral(value) && jsValueToBunString(value).eqAscii(text);
}

function call(function_: JSValue, this_: JSValue, name: string, arguments_: Lasting<JSValue[]>): JSValue {
  "use inline";
  if (!jsValueIsCallable(function_)) {
    throw new ThrownJsError(jsGlobalObjectThrowTypeError(`${name} is not a function`));
  }
  return function_.withCall(this_, arguments_);
}

function callMethod(object: JSValue, name: string, arguments_: Lasting<JSValue[]>): JSValue {
  return call(member(object, name), object, name, arguments_);
}

function firstTruthy(object: JSValue, names: Lasting<string[]>): JSValue | null {
  for (const name of names) {
    const jsValue = member(object, name);
    if (jsValueToBoolean(jsValue)) return jsValue;
  }
  return null;
}

function writeString(out: Pinned<Buf>, value: JSValue): void {
  out.add(utf8BytesSlice(jsStringViewToUtf8(value.toJsStringView())));
}

export function writeNumber(out: Pinned<Buf>, number: number): void {
  if (numberIsFinite(+number)) {
    const buf = zeros(124);
    out.add(FormatDouble.dtoa(buf, number));
    return;
  }
  out.add(!rawEquals(number, number) ? letters("NaN") : number > 0 ? letters("Infinity") : letters("-Infinity"));
}

function writeRest(out: Pinned<Buf>, rest: number | null): void {
  "use inline";
  out.addShort(0xa680e2n, 3);
  if (rest !== null) {
    out.push(ch("("));
    writeNumber(out, rest);
    out.push(ch(")"));
  }
}

export function isUnquotableKey(key: Bytes): boolean {
  "use inline";
  return !isText(key, "__proto__") && key.length > 0 && !isAsciiDigit(key[0]) && key.every(x => isAsciiAlphanumeric(x) || x === ch("_"));
}

/** `value.startsWith("__vitest_") && /__vitest_\d+__/.test(value)` */
function isHiddenByVitest(text: Bytes): boolean {
  if (!startsWithText(text, "__vitest_")) return false;
  let rest = text;
  for (;;) {
    const i = indexOf(rest, letters("__vitest_"));
    if (i === null) break;
    rest = rest.subarray(i + 9);
    let count = 0;
    for (const item of rest) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    if (count > 0 && startsWithText(rest.subarray(count), "__")) return true;
  }
  return false;
}

function writePrintedByPlugin(out: Pinned<Buf>, printed: JSValue): void {
  if (!jsValueIsStringLiteral(printed)) {
    throw new ThrownJsError(
      jsGlobalObjectThrowTypeError(`A snapshot serializer must return a string, received ${displayed(printed.jsTypeString())}`),
    );
  }
  writeString(out, printed);
}

/** Backed by a JS array so the GC keeps the objects alive. The on-stack `Formatter` roots the array itself. */
class ObjectList implements Value {
  constructor(
    readonly array: JSValue | null,
    readonly len: u32,
  ) {}

  withArray(value: JSValue | null): ObjectList {
    "use inline";
    return new ObjectList(value, this.len);
  }

  withLen(value: u32): ObjectList {
    "use inline";
    return new ObjectList(this.array, value);
  }

  static default(): ObjectList {
    return new ObjectList(null, 0);
  }

  includes(value: JSValue): boolean {
    const array = this.array;
    return array !== null && boolTaken(callInternal("SnapshotFormat__includes", [array.given(), u32Given(this.len), value.given()]));
  }

  pop(): ObjectList {
    "use inline";
    let self: ObjectList = this;
    self = self.withLen((self.len - 1) >>> 0);
    return self;
  }

  toJsArray(): JSValue {
    const copy_ = jsValueCreateEmptyArray(0);
    const array = this.array;
    if (array !== null) {
      const end = this.len;
      for (let i = 0; i < end; i++) jsValuePutIndex(copy_, i, jsValueGetIndex(array, i));
    }
    return copy_;
  }
}

function objectListPush(self: Ref<ObjectList>, value: JSValue): void {
  const array2 = self.value.array;
  let array: JSValue;
  if (array2 !== null) {
    array = array2;
  } else {
    self.value = self.value.withArray(jsValueCreateEmptyArray(0));
    array = self.value.array!;
  }
  jsValuePutIndex(array, self.value.len, value);
  self.value = self.value.withLen((self.value.len + 1) >>> 0);
}

export class ExpectedText implements Value {
  constructor(
    public rest: Bytes,
    readonly differs: Aim<boolean>,
  ) {}

  writeAll(this: Pinned<ExpectedText>, buf: Bytes): void {
    "use inline";
    const rest = stripPrefixBytes(this.rest, buf);
    if (rest !== null) this.rest = rest as Bytes;
    else aim<boolean>(this.differs, true);
  }
}

/**
 * True if `saved` is what older versions of Bun wrote for `value`, so their snapshots still pass.
 * They printed DOM nodes as plain objects, accessors as `[native code]`, and non-enumerable properties.
 */
export function jestPrettyFormatDidOlderBunPrint(value: JSValue, saved: Bytes): boolean {
  "use cold";
  const differs: Gc<Ref<boolean>> = new Ref<boolean>(false);
  const expected = pinned(new ExpectedText(saved, new ToRef<boolean>(differs)));
  const formatter = PrettyFormatFormatter.new();
  formatter.quoteStrings = true;
  formatter.likeOlderBun = new ToRef<boolean>(differs);
  const tag = tagGet(value);
  const bridge = AsFmt.new(new ExpectedTextAsWrite(expected));
  formatter.format(tag, FmtAdapterAsFmt.new(bridge), value, false);
  return !differs.value && expected.rest.length === 0;
}

/** Returns true if an older Bun would have printed the same text, so `did_older_bun_print` can be skipped. */
export function jestPrettyFormatPrintSnapshot(value: JSValue, propertyMatchers: JSValue | null, out: Pinned<Buf>, format: Format): boolean {
  "use noinline";
  const formatter = PrettyFormatFormatter.new();
  formatter.snapshotFormat = format;
  formatter.serializers = jestPrettyFormatSerializers();
  if (!formatIsPrettyFormat(format)) {
    formatter.quoteStrings = true;
    const tag = tagGet(value);
    const bridge = AsFmt.new(new VecU8AsWrite(out));
    formatter.format(tag, FmtAdapterAsFmt.new(bridge), value, false);
    return formatter.sameAsOlderBun && formatter.serializers === null;
  }
  const value2 = propertyMatchers !== null ? deepMerge(value, propertyMatchers, format) : value;
  // jest-snapshot's `addExtraLineBreaks(normalizeNewlines(format(value)))`.
  const printed = pinned(new Buf());
  formatter.printLikePrettyFormat(printed, value2, false);
  const multiline = indexOfAny(printed.bytes(), letters("\r\n")) !== null;
  if (multiline) out.push(10);
  let rest = printed.bytes();
  for (;;) {
    const i = indexOfCharUsize(rest, 13);
    if (i === null) break;
    out.add(rest.subarray(0, i));
    out.push(10);
    const at = i + 1;
    rest = rest.subarray(i + 1 + bitOf(at < rest.length && rest[at] === 10));
  }
  out.add(rest);
  if (multiline) out.push(10);
  return false;
}

/** Vitest's `taskTitleValueFormatTruncate`. */
export const JEST_PRETTY_FORMAT_TRUNCATE: usize = 40;

export function jestPrettyFormatInspect(value: JSValue, out: Pinned<Buf>): void {
  "use cold";
  const fits = (printed: Bytes): boolean => elementLengthUtf8IntoUtf16(printed) <= JEST_PRETTY_FORMAT_TRUNCATE;
  const printed = pinned(new Buf());
  jestPrettyFormatStringify(value, printed, null, 0xffffffff, JEST_PRETTY_FORMAT_TRUNCATE);
  if (fits(printed.bytes())) {
    out.add(printed.bytes());
    return;
  }
  if (jsValueIsStringLiteral(value)) {
    const string_ = jsValueToBunString(value);
    let end: usize = JEST_PRETTY_FORMAT_TRUNCATE - 2;
    const x = string_.charAt(end - 1);
    if (x >= 55296 && x <= 56319) end--;
    out.push(ch("'"));
    out.add(utf8BytesSlice(string_.substringWithLen(0, end).toUtf82()));
    out.addShort(0x27a680e2n, 4);
    return;
  }
  // Vitest's asymmetric matchers are plain objects, so they truncate like one.
  if (
    membersOfMatcher(value) !== null ||
    fromJsHostCallGeneric(() => boolTaken(callInternal("SnapshotFormat__isShortenedByWidth", [value.given()])))
  ) {
    let fitting: u32 = 0;
    let tooWide: u32 = JEST_PRETTY_FORMAT_TRUNCATE as u32;
    while ((fitting + 1) >>> 0 < tooWide) {
      const width = Math.trunc(((fitting + tooWide) >>> 0) / 2);
      jestPrettyFormatStringify(value, printed, 1, width, INSPECT_MAX_LENGTH);
      if (fits(printed.bytes())) fitting = width;
      else tooWide = width;
    }
    jestPrettyFormatStringify(value, printed, 1, fitting, INSPECT_MAX_LENGTH);
  } else {
    jestPrettyFormatStringify(value, printed, 0, 0xffffffff, INSPECT_MAX_LENGTH);
  }
  out.add(printed.bytes());
}

const INSPECT_MAX_LENGTH: usize = 10000;

/** Vitest's `stringify()`. As there, `maxDepthOption` overrides the halved depth, so those retries are no-ops. */
function jestPrettyFormatStringify(
  value: JSValue,
  printed: Pinned<Buf>,
  maxDepthOption: u32 | null,
  maxWidth: u32,
  maxLength: usize,
): void {
  let maxDepth: u32 = 10;
  for (;;) {
    const print = (callToJson: boolean): void => {
      printed.length = 0;
      const formatter = PrettyFormatFormatter.new();
      formatter.snapshotFormat = Format.Vitest;
      formatter.isInline = true;
      formatter.maxDepth = maxDepthOption ?? maxDepth;
      formatter.maxWidth = maxWidth;
      formatter.callToJson = callToJson;
      formatter.printLikePrettyFormat(printed, value, false);
    };
    const result = failureOf(() => print(true), ThrownJsError);
    if (result instanceof ThrownJsError && result.error === JsError.Thrown && jsGlobalObjectClearExceptionExceptTermination()) {
      // Vitest retries once with `callToJSON: false`, whatever was thrown.
      print(false);
    } else {
      if (result instanceof ThrownJsError) throw result;
    }
    if (maxDepth <= 1 || elementLengthUtf8IntoUtf16(printed.bytes()) < maxLength) return;
    maxDepth = Math.trunc(maxDepth / 2);
  }
}

/** Indentation makes the output quadratic in depth. pretty-format overflows Node's stack before 2,400 levels anyway. */
export const MAX_INDENT: u32 = 0x1000;

const CHECK_LENGTH_MAX_LENGTH: usize = (1 << 29) - 24;

export function jestPrettyFormatAddSnapshotSerializer(plugin: JSValue): void {
  const isFunction = (name: string): boolean => {
    const jsValue = jsValueGet2(plugin, name);
    return jsValue !== null && jsValueIsCallable(jsValue);
  };
  if (!jsValueIsObject(plugin) || !isFunction("test") || !(isFunction("serialize") || isFunction("print")))
    throw new ThrownJsError(
      jsGlobalObjectThrowInvalidArgumentTypeValue("serializer", "object with a test() and a serialize() or print() function", plugin),
    );
  const utilsValue = ExpectMatcherUtils.singleton();
  const utils = ExpectMatcherUtils.fromJs(utilsValue);
  if (utils === null) return;
  const isOfFile = isCalledByTestFile();
  const serializers = jsValueCreateEmptyArray(0);
  jsValuePush(serializers, plugin);
  const registered = jestPrettyFormatSerializers();
  if (registered !== null) {
    const iter = jsValueArrayIterator(registered);
    for (let earlier = iter.next(); earlier !== null; earlier = iter.next()) {
      // A shared helper that every test file calls would otherwise register its serializer once per file.
      if (!isOfFile && earlier.eq2(plugin)) {
        const at = iter.i - 1;
        if (at < utils.native.serializersOfFile.length && utils.native.serializersOfFile.room[at] === false) return;
      }
      jsValuePush(serializers, earlier);
    }
  }
  snapshotSerializersSetCached(utilsValue, serializers);
  utils.native.serializersOfFile.insert(0, isOfFile);
}

/** Most recently added first. Drops the ones an earlier test file registered itself. */
function jestPrettyFormatSerializers(): JSValue | null {
  const utilsValue = ExpectMatcherUtils.singleton();
  const utils = ExpectMatcherUtils.fromJs(utilsValue);
  if (utils === null) return null;
  const file = JestFileGeneration();
  const old = utils.native.serializersFile;
  utils.native.serializersFile = file;
  const isSameFile = old === file;
  const serializers = snapshotSerializersGetCached(utilsValue);
  if (serializers === null) return null;
  if (isSameFile || !utils.native.serializersOfFile.all().some(other => other === true)) return serializers;
  const value = pinned(new Vec<boolean>());
  const slot = utils.native.serializersOfFile;
  const ofFile = pinned(slot.moved());
  slot.become(value);
  const kept = jsValueCreateEmptyArray(0);
  let count: u32 = 0;
  const iter = jsValueArrayIterator(serializers);
  for (const isOfFile of ofFile.all()) {
    const serializer = iter.next();
    if (serializer === null) break;
    if (!isOfFile) {
      jsValuePutIndex(kept, count, serializer);
      count = (count + 1) >>> 0;
    }
  }
  const value2 = pinned(vecOf(filled(count, false)));
  utils.native.serializersOfFile.become(value2);
  if (count === 0) {
    snapshotSerializersSetCached(utilsValue, JSVALUE_ZERO);
    return null;
  }
  snapshotSerializersSetCached(utilsValue, kept);
  return kept;
}

export function jestPrettyFormatPrinter(
  value: JSValue,
  config: JSValue,
  indentation: JSValue,
  depth: JSValue,
  refs: JSValue,
  hasCalledToJson: boolean,
): JSValue {
  return jestPrettyFormatPrintForSerializer(value, config, indentation, refs, hasCalledToJson);
}

/** `callSerializer` binds `config`, `indentation` and `refs`. */
export function jestPrettyFormatPrintChild(config: JSValue, indentation: JSValue, refs: JSValue, value: JSValue): JSValue {
  return jestPrettyFormatPrintForSerializer(value, config, indentation, refs, false);
}

/** `callSerializer` binds `indentation`. */
export function jestPrettyFormatIndent(indentation: JSValue, text: JSValue): JSValue {
  const indentation2 = pinned(jsValueToBunString(indentation).toOwnedSlice());
  const indented = pinned(indentation2.clone());
  indentLines(indented, utf8BytesSlice(jsValueToBunString(text).toUtf8()), indentation2.bytes());
  return createUtf8ForJs(indented.bytes());
}

function jestPrettyFormatPrintForSerializer(
  value: JSValue,
  config: JSValue,
  indentation: JSValue,
  refs: JSValue,
  hasCalledToJson: boolean,
): JSValue {
  const formatter = PrettyFormatFormatter.new();
  formatter.snapshotFormat = Format.Jest;
  if (jsValueIsObject(config)) {
    formatter.config = config;
    if (firstTruthy(config, ["printShadowRoot"]) !== null) formatter.snapshotFormat = Format.Vitest as Format;
    const jsValue = jsValueGet2(config, "plugins");
    formatter.serializers = jsValue !== null && jsValueIsArray(jsValue) ? jsValue : null;
  }
  if (jsValueIsArray(refs)) {
    const iter = jsValueArrayIterator(refs);
    for (let ancestor = iter.next(); ancestor !== null; ancestor = iter.next()) {
      const ref = new Ref<ObjectList>(formatter.ancestors);
      try {
        objectListPush(ref, ancestor);
      } finally {
        formatter.ancestors = ref.value;
      }
    }
  }
  const indentation2 = jsValueIsString(indentation) ? pinned(jsValueToBunString(indentation).toOwnedSlice()) : pinned(new Buf());
  const isLevels = indentation2.length % 2 === 0 && indentation2.bytes().every(x => x === ch(" "));
  if (isLevels) formatter.indent = Math.trunc(indentation2.length / 2) >>> 0;
  let printed: Pinned<Buf> = new Buf();
  formatter.printLikePrettyFormat(printed, value, hasCalledToJson);
  if (!isLevels) {
    const indented = pinned(new Buf());
    indentLines(indented, printed.bytes(), indentation2.bytes());
    printed = indented;
  }
  return createUtf8ForJs(printed.bytes());
}

function indentLines(out: Pinned<Buf>, text: Bytes, indentation: Bytes): void {
  let rest = text;
  for (;;) {
    const i = indexOfCharUsize(rest, 10);
    if (i === null) break;
    out.add(rest.subarray(0, i + 1));
    out.add(indentation);
    rest = rest.subarray(i + 1);
  }
  out.add(rest);
}
