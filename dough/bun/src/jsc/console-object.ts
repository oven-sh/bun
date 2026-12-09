"use on demand";
import { repeated } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, failureOf } from "../../rust/core.ts";
import { Formatter, saturatingAddUsize, tinted } from "../../rust/formatting.ts";
import { type Aim, Ptr } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, int, letters, subarray } from "dough";
import { ThrownErrorError } from "../bun-core/error.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import type { CoreString } from "../bun-core/string/index.ts";
import type { StackCheck, Write } from "../bun-core/util.ts";
import { FmtAdapter, FmtAdapterAsFmtAsWrite, OfWriteFmtAdapterFormatterAsWrite, OfWriteFmtAdapterStringAsWrite } from "../io/write.ts";
import { BUILTIN_NAME_InspectCustom } from "./index.ts";
import {
  JSTYPE_APIValueWrapper,
  JSTYPE_Array,
  JSTYPE_ArrayBuffer,
  JSTYPE_BigInt64Array,
  JSTYPE_BigUint64Array,
  JSTYPE_BooleanObject,
  JSTYPE_Cell,
  JSTYPE_ClonedArguments,
  JSTYPE_CodeBlock,
  JSTYPE_CompiledClosure,
  JSTYPE_CompiledObject,
  JSTYPE_CustomGetterSetter,
  JSTYPE_DOMWrapper,
  JSTYPE_DataView,
  JSTYPE_DerivedArray,
  JSTYPE_DerivedStringObject,
  JSTYPE_DirectArguments,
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
  JSTYPE_Iterator,
  JSTYPE_IteratorHelper,
  JSTYPE_JSArrayIterator,
  JSTYPE_JSAsJSONType,
  JSTYPE_JSCallee,
  JSTYPE_JSCellButterfly,
  JSTYPE_JSDate,
  JSTYPE_JSFunction,
  JSTYPE_JSPromise,
  JSTYPE_JSSourceCode,
  JSTYPE_LexicalEnvironment,
  JSTYPE_Map,
  JSTYPE_MapIterator,
  JSTYPE_ModuleEnvironment,
  JSTYPE_ModuleNamespaceObject,
  JSTYPE_ModuleProgramExecutable,
  JSTYPE_NativeExecutable,
  JSTYPE_NumberObject,
  JSTYPE_Object,
  JSTYPE_ProgramExecutable,
  JSTYPE_ProxyObject,
  JSTYPE_RegExpObject,
  JSTYPE_RegExpStringIterator,
  JSTYPE_ScopedArguments,
  JSTYPE_Set,
  JSTYPE_SetIterator,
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
  JSTYPE_WrapForValidIterator,
  type JSType,
  jsTypeCanGet,
  jsTypeIsHidden,
  jsTypeIsObject,
} from "./jstype.ts";
import {
  ProxyField,
  jsValueFastGet,
  jsValueGetOwnTruthy,
  jsValueGetProxyInternalField,
  jsValueGetProxyTarget,
  jsValueIsCallable,
  jsValueIsClass,
  jsValueIsCompiledGenerator,
  jsValueIsPlaceholderForOmittedBuiltin,
  jsValueIsSameValue,
  jsValueSymbolFor,
} from "./jsvalue.ts";
import { init } from "../model/core/util.ts";
import { printAs } from "../model/jsc/console-object/formatter.ts";
import { JSVALUE_NULL, JSVALUE_UNDEFINED, type JSValue } from "../model/jsc/js-value.ts";

class ToQuoteStringsOfFormatter extends Ptr<boolean> {
  constructor(private readonly it: Pinned<JscFormatter>) {
    super();
  }

  get(): boolean {
    return this.it.quoteStrings;
  }

  set(x: boolean): void {
    this.it.quoteStrings = x;
  }
}

export class ToSingleLineOfFormatter extends Ptr<boolean> {
  constructor(private readonly it: Pinned<JscFormatter>) {
    super();
  }

  get(): boolean {
    return this.it.singleLine;
  }

  set(x: boolean): void {
    this.it.singleLine = x;
  }
}

type TagOptions = u8;

export const enum MessageLevel {
  Log,
  Warning,
  Error,
  Debug,
  Info,
}

/**
 * RAII flush of a borrowed `Write` at scope exit when `enabled`.
 *
 * Owns the `&mut dyn Write` for its lifetime; the body of the scope must
 * reborrow through `&mut *guard.writer` so that all body accesses are
 * children of the guard's borrow under Stacked Borrows. Coercing to a raw
 * pointer here while the body kept using the parent `&mut` would invalidate
 * the raw pointer's tag before `Drop` runs.
 */
class FlushOnDrop implements Value {
  constructor(
    readonly writer: Write,
    public enabled: boolean,
  ) {}

  drop(this: Pinned<FlushOnDrop>): void {
    "use inline";
    if (this.enabled) failureOf(() => this.writer.flush(), ThrownErrorError);
  }

  [Symbol.dispose](this: Pinned<FlushOnDrop>): void {
    "use inline";
    this.drop();
  }
}

const TAG_OPTIONS_DISABLE_INSPECT_CUSTOM: TagOptions = 1 << 1;
const TAG_OPTIONS_HIDE_GLOBAL: TagOptions = 1 << 0;

export class FormatOptions implements Value {
  constructor(
    public enableColors: boolean,
    readonly addNewline: boolean,
    readonly flush: boolean,
    readonly orderedProperties: boolean,
    readonly quoteStrings: boolean,
    readonly maxDepth: u16,
    readonly singleLine: boolean,
    readonly defaultIndent: u16,
    readonly errorDisplayLevel: ErrorDisplayLevel,
  ) {}
}

export const enum ErrorDisplayLevel {
  Normal,
  Warn,
  Full,
}

export const enum Colon {
  IncludeColon,
  ExcludeColon,
}

class ErrorDisplayLevelFormatter implements Value {
  constructor(
    readonly name: CoreString,
    readonly level: ErrorDisplayLevel,
    readonly enableColors: boolean,
    readonly colon: Colon,
  ) {}

  fmt(writer: Formatter): true | null {
    if (this.enableColors) {
      switch (this.level) {
        case ErrorDisplayLevel.Normal:
          writer.add("\u001b[0m");
          break;
        case ErrorDisplayLevel.Warn:
          writer.add("\u001b[0m\u001b[33m");
          break;
        default:
          writer.add("\u001b[0m\u001b[31m");
          break;
      }
    }
    if (!this.name.isEmpty()) {
      if (this.name.fmt2(writer) === null) return null;
    } else if (this.level === ErrorDisplayLevel.Warn) {
      writer.add("warn");
    } else {
      writer.add("error");
    }
    if (this.colon === Colon.ExcludeColon) {
      if (this.enableColors) writer.add("\u001b[0m");
      return true;
    }
    writer.add(tinted(this.enableColors, c => `${c.r}${c.d}:${c.r} `));
    return true;
  }
}

export function errorDisplayLevelFormatter(
  self: ErrorDisplayLevel,
  errorName: CoreString,
  enableColors: boolean,
  colon: Colon,
): ErrorDisplayLevelFormatter {
  return new ErrorDisplayLevelFormatter(errorName, /* level */ self, enableColors, colon);
}

export function format2(level: MessageLevel, vals: Lasting<JSValue[]>, writer: Write, options: Pinned<FormatOptions>): void {
  const len = vals.length;
  if (len === 0) return;
  if (len === 1) {
    // initialized later in this function.
    // `Formatter` has a `Drop` impl, so struct-update from a
    // temporary is rejected (E0509). Construct via `new()` then mutate.
    const fmt = JscFormatter.new();
    fmt.quoteStrings = options.quoteStrings;
    fmt.maxDepth = options.maxDepth;
    fmt.singleLine = options.singleLine;
    fmt.indent = options.defaultIndent;
    const tag = tagGet(vals[0]);
    if (failureOf(() => fmt.writeIndent(writer), ThrownErrorError) instanceof ThrownErrorError) return;
    if (tag.tag.kind === TagPayloadKind.String) {
      if (options.enableColors) {
        if (level === MessageLevel.Error) failureOf(() => writer.writeAll(letters("\u001b[0m\u001b[31m")), ThrownErrorError);
        fmt.format(tag, writer, vals[0], true);
        if (level === MessageLevel.Error) failureOf(() => writer.writeAll(letters("\u001b[0m")), ThrownErrorError);
      } else {
        fmt.format(tag, writer, vals[0], false);
      }
      if (options.addNewline) failureOf(() => writer.writeAll(letters("\n")), ThrownErrorError);
      failureOf(() => writer.flush(), ThrownErrorError);
    } else {
      // Reborrow through the guard so SB sees body writes as children
      // of the guard's borrow (see `FlushOnDrop` doc).
      using flush = pinned(new FlushOnDrop(writer, options.flush));
      const flushWriter = flush.writer;
      if (options.enableColors) fmt.format(tag, flushWriter, vals[0], true);
      else fmt.format(tag, flushWriter, vals[0], false);
      if (options.addNewline) failureOf(() => flushWriter.writeAll(letters("\n")), ThrownErrorError);
    }
    return;
  }
  // Reborrow through the guard so SB sees body writes as children of the
  // guard's borrow (see `FlushOnDrop` doc).
  using flush = pinned(new FlushOnDrop(writer, options.flush));
  const flushWriter = flush.writer;
  let thisValue = vals[0];
  // see E0509 note above.
  const fmt = JscFormatter.new();
  fmt.remainingValues = subarray(vals, 1);
  fmt.quoteStrings = options.quoteStrings;
  fmt.maxDepth = options.maxDepth;
  fmt.singleLine = options.singleLine;
  fmt.indent = options.defaultIndent;
  if (failureOf(() => fmt.writeIndent(flushWriter), ThrownErrorError) instanceof ThrownErrorError) return;
  let any_: boolean = false;
  let tag: TagResult;
  if (options.enableColors) {
    if (level === MessageLevel.Error) failureOf(() => flushWriter.writeAll(letters("\u001b[0m\u001b[31m")), ThrownErrorError);
    for (;;) {
      if (any_) failureOf(() => flushWriter.writeAll(letters(" ")), ThrownErrorError);
      any_ = true;
      tag = tagGet(thisValue);
      if (tag.tag.kind === TagPayloadKind.String && fmt.remaining().length !== 0) {
        tag = tag.withTag({ kind: TagPayloadKind.StringPossiblyFormatted });
      }
      fmt.format(tag, flushWriter, thisValue, true);
      if (fmt.remaining().length === 0) break;
      thisValue = fmt.remaining()[0];
      fmt.advanceRemaining();
    }
    if (level === MessageLevel.Error) failureOf(() => flushWriter.writeAll(letters("\u001b[0m")), ThrownErrorError);
  } else {
    for (;;) {
      if (any_) failureOf(() => flushWriter.writeAll(letters(" ")), ThrownErrorError);
      any_ = true;
      tag = tagGet(thisValue);
      if (tag.tag.kind === TagPayloadKind.String && fmt.remaining().length !== 0) {
        tag = tag.withTag({ kind: TagPayloadKind.StringPossiblyFormatted });
      }
      fmt.format(tag, flushWriter, thisValue, false);
      if (fmt.remaining().length === 0) break;
      thisValue = fmt.remaining()[0];
      fmt.advanceRemaining();
    }
  }
  if (options.addNewline) failureOf(() => flushWriter.writeAll(letters("\n")), ThrownErrorError);
}

class CustomFormattedObject implements Value {
  static default(): CustomFormattedObject {
    return new CustomFormattedObject();
  }
}

export class JscFormatter implements Value {
  constructor(
    /**
     * Callers seat this to a stack slice and reset it to `EMPTY` before
     * the backing storage goes away. A `&'a`
     * slice cannot express that without forcing `'a` to outlive locals;
     * `RawSlice` carries the outlives-holder invariant instead.
     */
    public remainingValues: Lasting<JSValue[]>,
    public indent: u32,
    public depth: u16,
    public maxDepth: u16,
    public quoteStrings: boolean,
    public estimatedLineLength: usize,
    public singleLine: boolean,
    public stackCheck: StackCheck,
    /** Set for `bun:test` matcher messages. Returns true if the value was a DOM node or collection and it printed it. */
    public domPrinter: ((a: Pinned<JscFormatter>, b: Write, c: JSValue) => boolean) | null,
    public callOwnGetters: boolean,
  ) {}

  moved(): JscFormatter {
    return new JscFormatter(
      this.remainingValues,
      this.indent,
      this.depth,
      this.maxDepth,
      this.quoteStrings,
      this.estimatedLineLength,
      this.singleLine,
      this.stackCheck,
      this.domPrinter,
      this.callOwnGetters,
    );
  }

  amfQuoteStrings(this: Pinned<JscFormatter>): Aim<boolean> {
    return new ToQuoteStringsOfFormatter(this);
  }

  indentInc(this: Pinned<JscFormatter>): void {
    this.indent = (this.indent + 1) >>> 0;
  }

  indentDec(this: Pinned<JscFormatter>): void {
    this.indent = Math.max(this.indent - 1, 0);
  }

  consoleFormatterResetLine(this: Pinned<JscFormatter>): void {
    this.resetLine();
  }

  consoleFormatterWriteIndent(this: Pinned<JscFormatter>, writer: Aim<string>): true | null {
    // Inherent `Formatter.writeIndent` takes `&mut dyn bun_io::Write`;
    // bridge the `core::fmt::Write` sink the same way `printAs` does.
    const sink: Gc<Ref<Pinned<FmtAdapter<string, Aim<string>>>>> = new Ref<Pinned<FmtAdapter<string, Aim<string>>>>(
      FmtAdapter.new<string, Aim<string>>(writer),
    );
    try {
      this.writeIndent(
        new FmtAdapterAsFmtAsWrite<typeof OfWriteFmtAdapterStringAsWrite, FmtAdapter<string, Aim<string>>>(
          sink.value,
          OfWriteFmtAdapterStringAsWrite,
        ),
      );
      return true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return null;
    }
  }

  printAs<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    this: Pinned<JscFormatter>,
    tag: Tag,
    writer: Aim<string>,
    value: JSValue,
    cell: JSType,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): void {
    // Downstream `writeFormat` hooks (Response/Request/S3Client/…) hold a
    // `core::fmt::Write`; the formatter body is byte-oriented
    // (`dyn bun_io::Write`). Bridge via `FmtAdapter`, then route through
    // the runtime-tag dispatcher (`Formatter.format`) which fans out to
    // the const-generic `print_as::<{ Tag::… }, …>` arms.
    const sink: Gc<Ref<Pinned<FmtAdapter<string, Aim<string>>>>> = new Ref<Pinned<FmtAdapter<string, Aim<string>>>>(
      FmtAdapter.new<string, Aim<string>>(writer),
    );
    const result = new TagResult(tagPayloadFrom(tag), cell);
    this.format(
      result,
      new FmtAdapterAsFmtAsWrite<typeof OfWriteFmtAdapterStringAsWrite, FmtAdapter<string, Aim<string>>>(
        sink.value,
        OfWriteFmtAdapterStringAsWrite,
      ),
      value,
      enableAnsiColors,
    );
  }

  /** Field-default constructor. */
  static new(): Pinned<JscFormatter> {
    "use inline";
    return new JscFormatter(
      /* remainingValues */ [],
      /* indent */ 0,
      /* depth */ 0,
      /* maxDepth */ 8,
      /* quoteStrings */ false,
      /* estimatedLineLength */ 0,
      /* singleLine */ false,
      init(),
      /* domPrinter */ null,
      /* callOwnGetters */ false,
    );
  }

  /**
   * View the queued `%`-format arguments as a slice.
   *
   * Callers always seat `remainingValues` to a slice that outlives the
   * dereference site and reset it to `EMPTY` before the backing storage
   * is released (RawSlice invariant).
   */
  remaining(this: Pinned<JscFormatter>): Lasting<JSValue[]> {
    return this.remainingValues;
  }

  /** Drop the first queued `%`-format argument. */
  advanceRemaining(this: Pinned<JscFormatter>): void {
    "use inline";
    const s = this.remainingValues;
    this.remainingValues = subarray(s, 1);
  }

  resetLine(this: Pinned<JscFormatter>): void {
    this.estimatedLineLength = this.indent * 2;
  }

  addForNewLine(this: Pinned<JscFormatter>, len: usize): void {
    this.estimatedLineLength = saturatingAddUsize(this.estimatedLineLength, len);
  }

  writeIndent(this: Pinned<JscFormatter>, writer: Write): void {
    "use inline";
    writeIndentN(this.indent, writer);
  }

  format<ENABLE_ANSI_COLORS extends Exact<boolean>>(
    this: Pinned<JscFormatter>,
    result: TagResult,
    writer: Write,
    value: JSValue,
    enableAnsiColors: ENABLE_ANSI_COLORS,
  ): void {
    "use inline";
    printAs(this, tagPayloadTag(result.tag), writer, value, result.cell, enableAnsiColors);
  }

  /**
   * Format a single value into `writer`, propagating a JS exception
   * thrown while inspecting it (e.g. a throwing `[inspect.custom]`).
   * Use this instead of the `Display` adapter (`ZigFormatter`) when a
   * `JsResult` caller needs the error: `Display` can only report
   * `fmt::Error`, which panics inside `io::Write.writeFmt` when the
   * sink itself did not fail.
   */
  formatValue(this: Pinned<JscFormatter>, value: JSValue, writer: Write): void {
    this.remainingValues = [value];
    let result: true | ThrownJsError;
    try {
      const tag = tagGet(value);
      this.format(tag, writer, value, false);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    this.remainingValues = [];
    if (result instanceof ThrownJsError) throw result;
  }
}

/**
 * `Display` adapter that formats a single `JSValue` through a borrowed
 * `Formatter`.
 *
 * `Display.fmt` only
 * gives us `&self`, so the mutable handle is parked behind a `Cell` and
 * moved out for the duration of the call — this preserves unique-borrow
 * provenance without the `&shared → *const → *mut` cast that would be UB
 * under Stacked Borrows.
 */
export class ZigFormatter implements Value {
  constructor(
    public formatter: Pinned<JscFormatter> | null,
    readonly value: JSValue,
  ) {}

  static new(formatter: Pinned<JscFormatter>, value: JSValue): Pinned<ZigFormatter> {
    return new ZigFormatter(formatter, value);
  }

  fmt(this: Pinned<ZigFormatter>, f: Formatter): true | null {
    const old = this.formatter;
    this.formatter = null as Pinned<JscFormatter> | null;
    const formatter = old!;
    const sink = FmtAdapter.new<Formatter, Formatter>(f);
    let result: true | null;
    try {
      formatter.formatValue(
        this.value,
        new FmtAdapterAsFmtAsWrite<typeof OfWriteFmtAdapterFormatterAsWrite, FmtAdapter<Formatter, Formatter>>(
          sink,
          OfWriteFmtAdapterFormatterAsWrite,
        ),
      );
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = null;
    }
    this.formatter = formatter;
    return result;
  }
}

export const enum Tag {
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
  MapIterator,
  SetIterator,
  Set,
  BigInt,
  Symbol,
  CustomFormattedObject,
  GlobalObject,
  Private,
  Promise,
  JSON,
  ToJSON,
  NativeCode,
  JSX,
  Event,
  GetterSetter,
  CustomGetterSetter,
  Proxy,
  RevokedProxy,
}

/** Only `CustomFormattedObject` carries a payload. */
const enum TagPayloadKind {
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
  MapIterator,
  SetIterator,
  Set,
  BigInt,
  Symbol,
  CustomFormattedObject,
  GlobalObject,
  Private,
  Promise,
  JSON,
  ToJSON,
  NativeCode,
  JSX,
  Event,
  GetterSetter,
  CustomGetterSetter,
  Proxy,
  RevokedProxy,
}
type TagPayload =
  | { readonly kind: TagPayloadKind.StringPossiblyFormatted }
  | { readonly kind: TagPayloadKind.String }
  | { readonly kind: TagPayloadKind.Undefined }
  | { readonly kind: TagPayloadKind.Double }
  | { readonly kind: TagPayloadKind.Integer }
  | { readonly kind: TagPayloadKind.Null }
  | { readonly kind: TagPayloadKind.Boolean }
  | { readonly kind: TagPayloadKind.Array }
  | { readonly kind: TagPayloadKind.Object }
  | { readonly kind: TagPayloadKind.Function }
  | { readonly kind: TagPayloadKind.Class }
  | { readonly kind: TagPayloadKind.Error }
  | { readonly kind: TagPayloadKind.TypedArray }
  | { readonly kind: TagPayloadKind.Map }
  | { readonly kind: TagPayloadKind.MapIterator }
  | { readonly kind: TagPayloadKind.SetIterator }
  | { readonly kind: TagPayloadKind.Set }
  | { readonly kind: TagPayloadKind.BigInt }
  | { readonly kind: TagPayloadKind.Symbol }
  | { readonly kind: TagPayloadKind.CustomFormattedObject; readonly value: CustomFormattedObject }
  | { readonly kind: TagPayloadKind.GlobalObject }
  | { readonly kind: TagPayloadKind.Private }
  | { readonly kind: TagPayloadKind.Promise }
  | { readonly kind: TagPayloadKind.JSON }
  | { readonly kind: TagPayloadKind.ToJSON }
  | { readonly kind: TagPayloadKind.NativeCode }
  | { readonly kind: TagPayloadKind.JSX }
  | { readonly kind: TagPayloadKind.Event }
  | { readonly kind: TagPayloadKind.GetterSetter }
  | { readonly kind: TagPayloadKind.CustomGetterSetter }
  | { readonly kind: TagPayloadKind.Proxy }
  | { readonly kind: TagPayloadKind.RevokedProxy };

export function tagPayloadTag(self: TagPayload): Tag {
  return self.kind as int;
}

export function tagPayloadFrom(t: Tag): TagPayload {
  switch (t) {
    case Tag.StringPossiblyFormatted:
      return { kind: TagPayloadKind.StringPossiblyFormatted };
    case Tag.String:
      return { kind: TagPayloadKind.String };
    case Tag.Undefined:
      return { kind: TagPayloadKind.Undefined };
    case Tag.Double:
      return { kind: TagPayloadKind.Double };
    case Tag.Integer:
      return { kind: TagPayloadKind.Integer };
    case Tag.Null:
      return { kind: TagPayloadKind.Null };
    case Tag.Boolean:
      return { kind: TagPayloadKind.Boolean };
    case Tag.Array:
      return { kind: TagPayloadKind.Array };
    case Tag.Object:
      return { kind: TagPayloadKind.Object };
    case Tag.Function:
      return { kind: TagPayloadKind.Function };
    case Tag.Class:
      return { kind: TagPayloadKind.Class };
    case Tag.Error:
      return { kind: TagPayloadKind.Error };
    case Tag.TypedArray:
      return { kind: TagPayloadKind.TypedArray };
    case Tag.Map:
      return { kind: TagPayloadKind.Map };
    case Tag.MapIterator:
      return { kind: TagPayloadKind.MapIterator };
    case Tag.SetIterator:
      return { kind: TagPayloadKind.SetIterator };
    case Tag.Set:
      return { kind: TagPayloadKind.Set };
    case Tag.BigInt:
      return { kind: TagPayloadKind.BigInt };
    case Tag.Symbol:
      return { kind: TagPayloadKind.Symbol };
    case Tag.CustomFormattedObject:
      return { kind: TagPayloadKind.CustomFormattedObject, value: CustomFormattedObject.default() };
    case Tag.GlobalObject:
      return { kind: TagPayloadKind.GlobalObject };
    case Tag.Private:
      return { kind: TagPayloadKind.Private };
    case Tag.Promise:
      return { kind: TagPayloadKind.Promise };
    case Tag.JSON:
      return { kind: TagPayloadKind.JSON };
    case Tag.ToJSON:
      return { kind: TagPayloadKind.ToJSON };
    case Tag.NativeCode:
      return { kind: TagPayloadKind.NativeCode };
    case Tag.JSX:
      return { kind: TagPayloadKind.JSX };
    case Tag.Event:
      return { kind: TagPayloadKind.Event };
    case Tag.GetterSetter:
      return { kind: TagPayloadKind.GetterSetter };
    case Tag.CustomGetterSetter:
      return { kind: TagPayloadKind.CustomGetterSetter };
    case Tag.Proxy:
      return { kind: TagPayloadKind.Proxy };
    default:
      return { kind: TagPayloadKind.RevokedProxy };
  }
}

export class TagResult implements Value {
  constructor(
    readonly tag: TagPayload,
    readonly cell: JSType,
  ) {}

  withTag(value: TagPayload): TagResult {
    "use inline";
    return new TagResult(value, this.cell);
  }
}

export function tagGet(value: JSValue): TagResult {
  return tagGetAdvanced(value, 0);
}

function tagGetAdvanced(value: JSValue, opts: TagOptions): TagResult {
  if (value.isEmpty() || value.eq2(JSVALUE_UNDEFINED)) return new TagResult({ kind: TagPayloadKind.Undefined }, JSTYPE_Cell);
  if (value.eq2(JSVALUE_NULL)) return new TagResult({ kind: TagPayloadKind.Null }, JSTYPE_Cell);
  if (value.isInt32()) return new TagResult({ kind: TagPayloadKind.Integer }, JSTYPE_Cell);
  if (value.isNumber()) return new TagResult({ kind: TagPayloadKind.Double }, JSTYPE_Cell);
  if (value.isBoolean()) return new TagResult({ kind: TagPayloadKind.Boolean }, JSTYPE_Cell);
  if (!value.isCell()) return new TagResult({ kind: TagPayloadKind.NativeCode }, JSTYPE_Cell);
  const jsType = value.jsType();
  if (jsTypeIsHidden(jsType)) return new TagResult({ kind: TagPayloadKind.NativeCode }, jsType);
  if (jsType === JSTYPE_Cell) return new TagResult({ kind: TagPayloadKind.NativeCode }, jsType);
  if (jsType === JSTYPE_InternalFunction && jsValueIsPlaceholderForOmittedBuiltin(value)) {
    return new TagResult({ kind: TagPayloadKind.Function }, jsType);
  }
  if (
    jsTypeCanGet(jsType) &&
    jsType !== JSTYPE_ProxyObject &&
    (opts & TAG_OPTIONS_DISABLE_INSPECT_CUSTOM) !== TAG_OPTIONS_DISABLE_INSPECT_CUSTOM
  ) {
    const callbackValue = jsValueFastGet(value, BUILTIN_NAME_InspectCustom);
    if (callbackValue !== null && jsValueIsCallable(callbackValue)) {
      return new TagResult({ kind: TagPayloadKind.CustomFormattedObject, value: new CustomFormattedObject() }, jsType);
    }
  }
  if (jsType === JSTYPE_DOMWrapper) return new TagResult({ kind: TagPayloadKind.Private }, jsType);
  // If we check an Object has a method table and it does not it will crash
  if (jsType !== JSTYPE_Object && jsType !== JSTYPE_ProxyObject && jsValueIsCallable(value)) {
    if (jsValueIsClass(value)) return new TagResult({ kind: TagPayloadKind.Class }, jsType);
    // TODO: we print InternalFunction as Object because we have a lot
    // of callable namespaces and printing the contents of it is better
    // than [Function: namespace]. Ideally, we would print
    // `[Function: namespace] { ... }` on all functions, internal and
    // js. What we'll do later is rid of .Function and .Class and
    // handle the prefix in the .Object formatter.
    return new TagResult(jsType === JSTYPE_InternalFunction ? { kind: TagPayloadKind.Object } : { kind: TagPayloadKind.Function }, jsType);
  }
  if (jsType === JSTYPE_GlobalProxy) {
    if ((opts & TAG_OPTIONS_HIDE_GLOBAL) !== TAG_OPTIONS_HIDE_GLOBAL) return tagGet(jsValueGetProxyTarget(value));
    return new TagResult({ kind: TagPayloadKind.GlobalObject }, jsType);
  }
  // Is this a react element?
  if (jsTypeIsObject(jsType) && jsType !== JSTYPE_ProxyObject) {
    const typeofSymbol = jsValueGetOwnTruthy(value, "$$typeof");
    if (typeofSymbol !== null) {
      // React 18 and below
      if (
        jsValueIsSameValue(typeofSymbol, jsValueSymbolFor(letters("react.element"))) ||
        jsValueIsSameValue(typeofSymbol, jsValueSymbolFor(letters("react.transitional.element"))) ||
        jsValueIsSameValue(typeofSymbol, jsValueSymbolFor(letters("react.fragment")))
      ) {
        // For React 19 - https://github.com/oven-sh/bun/issues/17223
        return new TagResult({ kind: TagPayloadKind.JSX }, jsType);
      }
    }
  }
  let tag: TagPayload;
  if (jsType === JSTYPE_ErrorInstance) {
    tag = { kind: TagPayloadKind.Error };
  } else if (jsType === JSTYPE_NumberObject) {
    tag = { kind: TagPayloadKind.Double };
  } else if (
    jsType === JSTYPE_DerivedArray ||
    jsType === JSTYPE_Array ||
    jsType === JSTYPE_DirectArguments ||
    jsType === JSTYPE_ScopedArguments ||
    jsType === JSTYPE_ClonedArguments
  ) {
    tag = { kind: TagPayloadKind.Array };
  } else if (jsType === JSTYPE_DerivedStringObject || jsType === JSTYPE_String || jsType === JSTYPE_StringObject) {
    tag = { kind: TagPayloadKind.String };
  } else if (jsType === JSTYPE_RegExpObject) {
    tag = { kind: TagPayloadKind.String };
  } else if (jsType === JSTYPE_Symbol) {
    tag = { kind: TagPayloadKind.Symbol };
  } else if (jsType === JSTYPE_BooleanObject) {
    tag = { kind: TagPayloadKind.Boolean };
  } else if (
    jsType === JSTYPE_JSFunction ||
    jsType === JSTYPE_CompiledClosure ||
    jsType === JSTYPE_SlimClosure ||
    jsType === JSTYPE_SlimClosureWithProperties
  ) {
    tag = { kind: TagPayloadKind.Function };
  } else if (jsType === JSTYPE_WeakMap || jsType === JSTYPE_Map) {
    tag = { kind: TagPayloadKind.Map };
  } else if (jsType === JSTYPE_MapIterator) {
    tag = { kind: TagPayloadKind.MapIterator };
  } else if (jsType === JSTYPE_SetIterator) {
    tag = { kind: TagPayloadKind.SetIterator };
  } else if (jsType === JSTYPE_WeakSet || jsType === JSTYPE_Set) {
    tag = { kind: TagPayloadKind.Set };
  } else if (jsType === JSTYPE_JSDate) {
    tag = { kind: TagPayloadKind.JSON };
  } else if (jsType === JSTYPE_JSPromise) {
    tag = { kind: TagPayloadKind.Promise };
  } else if (jsType === JSTYPE_Object && jsValueIsCompiledGenerator(value)) {
    // The engine's generator objects have a cell type of their own, which falls to the last arm.
    tag = { kind: TagPayloadKind.JSON };
  } else if (
    jsType === JSTYPE_WrapForValidIterator ||
    jsType === JSTYPE_RegExpStringIterator ||
    jsType === JSTYPE_JSArrayIterator ||
    jsType === JSTYPE_Iterator ||
    jsType === JSTYPE_IteratorHelper ||
    jsType === JSTYPE_Object ||
    jsType === JSTYPE_FinalObject ||
    jsType === JSTYPE_CompiledObject ||
    jsType === JSTYPE_ModuleNamespaceObject
  ) {
    tag = { kind: TagPayloadKind.Object };
  } else if (jsType === JSTYPE_ProxyObject) {
    const handler = jsValueGetProxyInternalField(value, ProxyField.Handler);
    if (handler.isEmpty() || handler.isUndefinedOrNull()) return new TagResult({ kind: TagPayloadKind.RevokedProxy }, jsType);
    tag = { kind: TagPayloadKind.Proxy };
  } else if (jsType === JSTYPE_GlobalObject) {
    if ((opts & TAG_OPTIONS_HIDE_GLOBAL) !== TAG_OPTIONS_HIDE_GLOBAL) tag = { kind: TagPayloadKind.Object };
    else tag = { kind: TagPayloadKind.GlobalObject };
  } else if (
    jsType === JSTYPE_ArrayBuffer ||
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
  ) {
    tag = { kind: TagPayloadKind.TypedArray };
  } else if (jsType === JSTYPE_HeapBigInt) {
    tag = { kind: TagPayloadKind.BigInt };
  } else if (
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
  ) {
    // None of these should ever exist here
    // But we're going to check anyway
    tag = { kind: TagPayloadKind.NativeCode };
  } else if (jsType === JSTYPE_Event) {
    tag = { kind: TagPayloadKind.Event };
  } else if (jsType === JSTYPE_GetterSetter) {
    tag = { kind: TagPayloadKind.GetterSetter };
  } else if (jsType === JSTYPE_CustomGetterSetter) {
    tag = { kind: TagPayloadKind.CustomGetterSetter };
  } else if (jsType === JSTYPE_JSAsJSONType) {
    tag = { kind: TagPayloadKind.ToJSON };
  } else {
    tag = { kind: TagPayloadKind.JSON };
  }
  return new TagResult(tag, jsType);
}

const INDENTATION_BUF: Bytes = repeated(ch(" "), 64);

/**
 * Free-function indent writer for callsites where a `WrappedWriter`
 * already holds `&mut this.estimatedLineLength`, which would otherwise
 * conflict with the `&self` borrow `Formatter.writeIndent` takes.
 * `this.indent` is a disjoint field read, so passing it by value here
 * keeps the borrow checker happy.
 */
function writeIndentN(indent: u32, writer: Write): void {
  "use inline";
  let totalRemain: u32 = indent;
  while (totalRemain > 0) {
    const written = Math.min(totalRemain, 32);
    writer.writeAll(INDENTATION_BUF.subarray(0, written * 2));
    totalRemain = Math.max(totalRemain - written, 0);
  }
}
