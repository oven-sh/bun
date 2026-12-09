"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isText } from "../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../rust/core.ts";
import { displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { callInternal } from "../../rust/script.ts";
import { pinned } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { bitOf, i64, letters, rawEquals, wrapI64 } from "dough";
import { OutOfRangeOptions, type OutOfRangeValue, f64TypeName, i64TypeName, outOfRange, vecWriterWriteStr } from "../bun-core/fmt.ts";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import { CoreString, stringViewBorrowUtf8, stringViewFromBytes } from "../bun-core/string/index.ts";
import {
  Bun__gregorianDateTimeToMS,
  JSCJSGlobalObjectReload,
  JSC__JSGlobalObject__hasPendingTerminationException,
} from "../codegen/cpp.ts";
import {
  ERROR_CODE_INVALID_ARG_TYPE,
  ERROR_CODE_MEMORY_ALLOCATION_FAILED,
  ERROR_CODE_OUT_OF_RANGE,
  ERROR_CODE_STRING_TOO_LONG,
  ErrorBuilder,
  type ErrorCode,
  errorCodeFmt,
} from "../codegen/error-code.generated.ts";
import { ErrorKind, errorInstance, stringToJs } from "./bun-string-jsc.ts";
import { CommonStrings } from "./common-strings.ts";
import { encodedSliceToErrorInstance } from "./encoded-slice.ts";
import { fromJsHostCall, fromJsHostCallGeneric, fromJsHostCallGeneric_UnitFn } from "./host-fn.ts";
import { GregorianDateTime, type IntegerRange } from "./index.ts";
import { jsValueAsNumber, jsValueIsTerminationException, jsValuePut, jsValueToError, jsValueTypeName } from "./jsvalue.ts";
import { onLoadNamespaceAndPath } from "./module-loader.ts";
import type { VirtualMachine } from "./virtual-machine.ts";
import { vmDrainMicrotasks, vmTerminationException } from "./vm.ts";
import { EncodedSlice } from "../model/core/string.ts";
import { Bun__msToGregorianDateTime } from "../model/jsc/cpp.ts";
import {
  JSGlobalObject__clearException,
  JSGlobalObject__clearExceptionExceptTermination,
  JSGlobalObject__hasException,
  JSGlobalObject__throwOutOfMemoryError,
  JSGlobalObject__tryTakeException,
  bunVm,
} from "../model/jsc/js-global-object.ts";
import { JSVALUE_UNDEFINED, JSVALUE_ZERO, JSValue } from "../model/jsc/js-value.ts";
import { topExceptionScopeReturnIfException } from "../model/jsc/top-exception-scope.ts";
import { throwError } from "../model/jsc/vm.ts";
import { boolTaken, modelOutsideStringGiven, optionGiven_253, stringTaken, unitTaken } from "../model/outside.ts";
import {
  JSC__JSGlobalObject__deleteModuleRegistryEntry,
  JSC__JSGlobalObject__handleRejectedPromises,
} from "../model/runtime/test-runner.ts";
import { BackRef2 } from "../ptr/index.ts";
import { type WatcherErrorError, errorErrNameName } from "../watcher/error.ts";

function newGlobalRef(): BackRef2 {
  return BackRef2.new();
}

export function globalRefFrom(): BackRef2 {
  return newGlobalRef();
}

export function jsGlobalObjectThrowStackOverflow(): JsError {
  "use inline";
  // Wrap the raw FFI throw in a validation scope (mirrors `VM.throwError`).
  // The generated C++ host function has a `ThrowScope` above us; with that
  // scope present `~ThrowScope` inside `JSGlobalObject__throwStackOverflow` no
  // longer sees its previous scope as above `topEntryFrame`, so it
  // `simulateThrow()`s and leaves `m_needExceptionCheck` set. Observe the
  // exception here so the caller's scope dtor doesn't assert "unchecked
  // exception" under `BUN_JSC_validateExceptionChecks=1`.
  unitTaken(callInternal("JSGlobalObject__throwStackOverflow", []));
  return JsError.Thrown;
}

export function jsGlobalObjectThrowOutOfMemory(): JsError {
  "use cold";
  // See `throw_stack_overflow` for the validation-scope rationale.
  JSGlobalObject__throwOutOfMemoryError();
  return JsError.Thrown;
}

export function jsGlobalObjectCreateOutOfMemoryError(): JSValue {
  return JSValue.taken(callInternal("JSGlobalObject__createOutOfMemoryError", []));
}

export function jsGlobalObjectThrowStringTooLong(): JsError {
  "use cold";
  return jsGlobalObjectThrowValue(jsGlobalObjectCreateStringTooLongError());
}

export function jsGlobalObjectCreateStringTooLongError(): JSValue {
  "use inline";
  return jsGlobalObjectErr(ERROR_CODE_STRING_TOO_LONG, "Cannot create a string longer than 2147483647 characters").toJs();
}

export function jsGlobalObjectCreateMemoryAllocationFailedError(): JSValue {
  return jsGlobalObjectErr(ERROR_CODE_MEMORY_ALLOCATION_FAILED, "Failed to allocate memory").toJs();
}

export function jsGlobalObjectThrowOutOfMemoryValue(): JSValue {
  "use cold";
  jsGlobalObjectThrowOutOfMemory();
  return JSVALUE_ZERO;
}

function jsGlobalObjectGregorianDateTimeToMsImpl(
  year: i32,
  month: i32,
  day: i32,
  hour: i32,
  minute: i32,
  second: i32,
  millisecond: i32,
  local: boolean,
): number {
  "use inline";
  return Bun__gregorianDateTimeToMS(year, month, day, hour, minute, second, millisecond, local);
}

export function jsGlobalObjectGregorianDateTimeToMsUtc(
  year: i32,
  month: i32,
  day: i32,
  hour: i32,
  minute: i32,
  second: i32,
  millisecond: i32,
): number {
  "use inline";
  return jsGlobalObjectGregorianDateTimeToMsImpl(year, month, day, hour, minute, second, millisecond, false);
}

export function jsGlobalObjectGregorianDateTimeToMs(
  year: i32,
  month: i32,
  day: i32,
  hour: i32,
  minute: i32,
  second: i32,
  millisecond: i32,
): number {
  "use inline";
  return jsGlobalObjectGregorianDateTimeToMsImpl(year, month, day, hour, minute, second, millisecond, true);
}

function jsGlobalObjectMsToGregorianDateTimeImpl(ms: number, local: boolean): GregorianDateTime {
  let dt = GregorianDateTime.default();
  const ref = new Ref<i32>(dt.year);
  const ref2 = new Ref<i32>(dt.month);
  const ref3 = new Ref<i32>(dt.day);
  const ref4 = new Ref<i32>(dt.hour);
  const ref5 = new Ref<i32>(dt.minute);
  const ref6 = new Ref<i32>(dt.second);
  const ref7 = new Ref<i32>(dt.weekday);
  Bun__msToGregorianDateTime(ms, local, ref, ref2, ref3, ref4, ref5, ref6, ref7);
  dt = dt.withYear(ref.value);
  dt = dt.withMonth(ref2.value);
  dt = dt.withDay(ref3.value);
  dt = dt.withHour(ref4.value);
  dt = dt.withMinute(ref5.value);
  dt = dt.withSecond(ref6.value);
  dt = dt.withWeekday(ref7.value);
  return dt;
}

export function jsGlobalObjectMsToGregorianDateTimeUtc(ms: number): GregorianDateTime {
  return jsGlobalObjectMsToGregorianDateTimeImpl(ms, false);
}

export function jsGlobalObjectThrowTodo(msg: Bytes): JsError {
  const err = encodedSliceToErrorInstance(EncodedSlice.utf8(msg));
  const nameValue = caught(() => stringToJs(CoreString.staticString("TODOError")), ThrownJsError);
  if (nameValue instanceof ThrownJsError) return JsError.Thrown;
  jsValuePut<Bytes>(err, letters("name"), nameValue);
  return jsGlobalObjectThrowValue(err);
}

export function jsGlobalObjectThrowInvalidArguments(args: string): JsError {
  "use cold";
  const err = jsGlobalObjectToInvalidArguments(args);
  return jsGlobalObjectThrowValue(err);
}

/** "Expected {field} to be a {typename} for '{name}'." */
function jsGlobalObjectCreateInvalidArgumentType(name_: string, field: string, typename: string): JSValue {
  "use inline";
  return jsGlobalObjectErr(ERROR_CODE_INVALID_ARG_TYPE, `Expected ${field} to be a ${typename} for '${name_}'.`).toJs();
}

/** "Expected {field} to be a {typename} for '{name}'." */
export function jsGlobalObjectThrowInvalidArgumentType(name_: string, field: string, typename: string): JsError {
  return jsGlobalObjectThrowValue(jsGlobalObjectCreateInvalidArgumentType(name_, field, typename));
}

/** Describes `value`'s type for error messages. */
export function jsGlobalObjectDetermineSpecificType(value: JSValue): CoreString {
  // The C++ side opens a `DECLARE_THROW_SCOPE`; under
  // `BUN_JSC_validateExceptionChecks=1` its dtor sets `m_needExceptionCheck`, so we
  // must have a Rust-side scope live across the FFI call (and query it) rather than
  // post-hoc `hasException()` (whose own scope ctor would assert first).
  const str = stringTaken(callInternal("Bun__ErrorCode__determineSpecificType", [value.given()]));
  topExceptionScopeReturnIfException();
  return str;
}

/**
 * "The {argname} argument must be of type {typename}. Received {value}"
 *
 * Accepts `&str`, `&[u8]`, or `b"..."` for `argname`/`typename`.
 */
export function jsGlobalObjectThrowInvalidArgumentTypeValue(argname: string, typename: string, value: JSValue): JsError {
  "use inline";
  return jsGlobalObjectThrowInvalidArgumentTypeValueBytes(bytesOf(argname), bytesOf(typename), value);
}

/**
 * "The {argname} argument must be of type {typename}. Received {value}"
 *
 * Accepts `&str`, `&[u8]`, or `b"..."` for `argname`/`typename`.
 */
export function jsGlobalObjectThrowInvalidArgumentTypeValue_U8s4U8s6(argname: Bytes, typename: Bytes, value: JSValue): JsError {
  return jsGlobalObjectThrowInvalidArgumentTypeValueBytes(argname, typename, value);
}

function jsGlobalObjectThrowInvalidArgumentTypeValueBytes(argname: Bytes, typename: Bytes, value: JSValue): JsError {
  "use cold";
  const s = caught(() => jsGlobalObjectDetermineSpecificType(value), ThrownJsError);
  if (s instanceof ThrownJsError) return s.error;
  return jsGlobalObjectErr(
    ERROR_CODE_INVALID_ARG_TYPE,
    `The "${asUtf8(argname)}" argument must be of type ${asUtf8(typename)}. Received ${formatted(f => s.fmt2(f))}`,
  ).throw();
}

/**
 * `validators.throwErrInvalidArgType` —
 * `The "<name>" property must be of type <expected>, got <actual>`
 * where `<actual>` is the JS `typeof` (or `"array"` for arrays).
 */
export function jsGlobalObjectThrowInvalidPropertyType(name: Bytes, expectedType: string, value: JSValue): JsError {
  "use cold";
  const actualType = jsValueTypeName(value);
  return jsGlobalObjectErr(
    ERROR_CODE_INVALID_ARG_TYPE,
    `The "${asUtf8(name)}" property must be of type ${expectedType}, got ${formatted(f => actualType.fmt2(f))}`,
  ).throw();
}

/** "The <argname> argument must be one of type <typename>. Received <value>" */
export function jsGlobalObjectThrowInvalidArgumentTypeValueOneOf(argname: string, typename: string, value: JSValue): JsError {
  const s = caught(() => jsGlobalObjectDetermineSpecificType(value), ThrownJsError);
  if (s instanceof ThrownJsError) return s.error;
  return jsGlobalObjectErr(
    ERROR_CODE_INVALID_ARG_TYPE,
    `The "${argname}" argument must be one of type ${typename}. Received ${formatted(f => s.fmt2(f))}`,
  ).throw();
}

export function jsGlobalObjectThrowInvalidPropertyTypeValue(field: Bytes, typename: Bytes, value: JSValue): JsError {
  const tyStr = value.jsTypeString();
  return jsGlobalObjectErr(
    ERROR_CODE_INVALID_ARG_TYPE,
    `The "${asUtf8(field)}" property must be of type ${asUtf8(typename)}. Received ${displayed(tyStr)}`,
  ).throw();
}

export function jsGlobalObjectReload(): void {
  "use inline";
  vmDrainMicrotasks();
  JSCJSGlobalObjectReload();
}

/** Whether an `onResolve` or `onLoad` is registered. */
export function jsGlobalObjectHasPlugins(): boolean {
  return boolTaken(callInternal("Bun__hasPlugins", []));
}

/** Whether an `onLoad` would be called to load `key`. */
export function jsGlobalObjectHasOnLoad(key: Bytes): boolean {
  const loadNamespaceAndPath = onLoadNamespaceAndPath(key);
  if (loadNamespaceAndPath === null) return false;
  const [namespace_, path] = loadNamespaceAndPath;
  const namespace = stringViewFromBytes(namespace_);
  const ns = namespace.getLength() > 0 ? namespace : null;
  return fromJsHostCallGeneric<boolean>(() =>
    boolTaken(callInternal("Bun__hasOnLoad", [optionGiven_253(ns), modelOutsideStringGiven(stringViewFromBytes(path))])),
  );
}

/**
 * `args` formatted as UTF-8. If a `Display` impl fails mid-way (e.g. a
 * JS `Symbol.toPrimitive` threw), the pending exception is cleared and
 * the partial message is used rather than an error about an error.
 */
function jsGlobalObjectErrorMessage(args: string): Buf {
  "use inline";
  const buf = pinned(new Buf(0x800));
  if (vecWriterWriteStr(buf, `${args}`) === null) jsGlobalObjectClearExceptionExceptTermination();
  return buf.moved();
}

/**
 * An argument-free ASCII literal is atomized (`String.static_`);
 * anything else is formatted/copied once.
 */
function jsGlobalObjectErrorInstance(kind: ErrorKind, args: string): JSValue {
  if (args !== null) return errorInstance(CoreString.createFormat(args), kind);
  return errorInstance(stringViewBorrowUtf8(jsGlobalObjectErrorMessage(args).bytes()), kind);
}

export function jsGlobalObjectCreateErrorInstance(args: string): JSValue {
  return jsGlobalObjectErrorInstance(ErrorKind.Error, args);
}

export function jsGlobalObjectCreateTypeErrorInstance(args: string): JSValue {
  return jsGlobalObjectErrorInstance(ErrorKind.TypeError, args);
}

export function jsGlobalObjectCreateSyntaxErrorInstance(args: string): JSValue {
  return jsGlobalObjectErrorInstance(ErrorKind.SyntaxError, args);
}

export function jsGlobalObjectCreateRangeErrorInstance(args: string): JSValue {
  return jsGlobalObjectErrorInstance(ErrorKind.RangeError, args);
}

/**
 * Throw an Error from a formatted string.
 *
 * Note: If you are throwing an error within somewhere in the Bun API,
 * chances are you should be using `.err(...).throw()` instead.
 */
export function jsGlobalObjectThrow(args: string): JsError {
  "use cold";
  return jsGlobalObjectThrowValue(jsGlobalObjectCreateErrorInstance(args));
}

export function jsGlobalObjectThrowValue(value: JSValue): JsError {
  "use cold";
  // A termination exception (e.g. stack overflow) may already be
  // pending. Don't try to override it — that would hit
  // releaseAssertNoException in VM.throwError.
  if (jsGlobalObjectHasException()) return JsError.Thrown;
  return throwError(value);
}

export function jsGlobalObjectThrowTypeError(args: string): JsError {
  "use cold";
  const instance = jsGlobalObjectCreateTypeErrorInstance(args);
  return jsGlobalObjectThrowValue(instance);
}

export function jsGlobalObjectThrowError<U>(err: U, fmt: string, name: (bundlerErrorError: U) => Bytes): JsError {
  "use inline";
  if (isText(name(err), "OutOfMemory")) return jsGlobalObjectThrowOutOfMemory();
  // If we're throwing JSError, that means either:
  // - We're throwing an exception while another exception is already active
  // - We're incorrectly returning JSError from a function that did not throw.
  return jsGlobalObjectThrow(`${fmt}: ${asUtf8(name(err))}`);
}

export function jsGlobalObjectThrowError_WatcherErrorError(err: WatcherErrorError, fmt: string): JsError {
  if (isText(errorErrNameName(err), "OutOfMemory")) return jsGlobalObjectThrowOutOfMemory();
  // If we're throwing JSError, that means either:
  // - We're throwing an exception while another exception is already active
  // - We're incorrectly returning JSError from a function that did not throw.
  return jsGlobalObjectThrow(`${fmt}: ${asUtf8(errorErrNameName(err))}`);
}

export function jsGlobalObjectCreateAggregateErrorWithArray(errorArray: JSValue, message: string): JSValue {
  const message2 = CoreString.createFormat(message);
  return fromJsHostCall(() =>
    JSValue.taken(
      callInternal("JSC__JSGlobalObject__createAggregateErrorWithArray", [
        errorArray.given(),
        modelOutsideStringGiven(message2),
        JSVALUE_UNDEFINED.given(),
      ]),
    ),
  );
}

/**
 * DEPRECATED — use `TopExceptionScope` to check for exceptions
 * and signal exceptions by returning `JsError`.
 *
 * **Under `BUN_JSC_validateExceptionChecks=1`**: the C++ side
 * (`JSGlobalObject__hasException`) constructs a temporary `TopExceptionScope`, whose
 * ctor *does* call `verifyExceptionCheckNeedIsSatisfied` — so this asserts if
 * `vm.m_needExceptionCheck` was left set by a prior un-scoped FFI call. The remaining
 * call sites follow `JsResult`-returning helpers that already opened a scope and
 * cleared the bit, so they are sound. New code must not
 * pair this with a raw `extern "C"` throwing call — use the generated
 * `cpp` wrappers or `topScope!` instead.
 */
export function jsGlobalObjectHasException(): boolean {
  return JSGlobalObject__hasException();
}

/**
 * The pending exception is the VM's TerminationException: for host code that handles ordinary errors
 * itself but must let a termination keep unwinding without taking it.
 */
export function jsGlobalObjectHasPendingTerminationException(): boolean {
  return JSC__JSGlobalObject__hasPendingTerminationException();
}

export function jsGlobalObjectClearException(): void {
  JSGlobalObject__clearException();
}

/**
 * Clear the currently active exception off the VM unless it is a
 * termination exception.
 *
 * Returns `true` if the exception was cleared, `false` if it was a
 * termination exception. Use `clear_exception` to unconditionally clear
 * exceptions.
 *
 * It is safe to call this function when no exception is present.
 */
export function jsGlobalObjectClearExceptionExceptTermination(): boolean {
  return JSGlobalObject__clearExceptionExceptTermination();
}

/**
 * Clears the current exception and returns that value. Requires compile-time
 * proof of an exception via `JsError`.
 */
export function jsGlobalObjectTakeException(proof: JsError): JSValue {
  "use cold";
  switch (proof) {
    case JsError.Thrown:
      break;
    case JsError.OutOfMemory:
      jsGlobalObjectThrowOutOfMemory();
      break;
    default:
      // Already taken at the boundary; nothing is pending. Hand back the (inert) termination cell.
      return vmTerminationException();
  }
  // Nothing pending behind a `Thrown`. On a VM whose stop has been carried out that is a
  // `Terminated` that lost its name on the way here (through an error type that has none for
  // it): stand down the same way. Anywhere else it is a bug — the exception was cleared early.
  const exception = jsGlobalObjectTryTakeException();
  if (exception !== null) return exception;
  const f = (): JSValue => {
    unreachable();
  };
  return f();
}

/**
 * The taken exception as an error value; the VM's termination comes back as its (inert) cell —
 * every reporter recognises and drops it.
 */
export function jsGlobalObjectTakeError(proof: JsError): JSValue {
  "use cold";
  const exception = jsGlobalObjectTakeException(proof);
  if (jsValueIsTerminationException(exception)) return exception;
  const error = jsValueToError(exception);
  if (error !== null) return error;
  unreachable();
}

export function jsGlobalObjectTryTakeException(): JSValue | null {
  "use inline";
  const value = JSGlobalObject__tryTakeException();
  if (value.isEmpty()) return null;
  return value;
}

export function jsGlobalObjectDeleteModuleRegistryEntry(name_: EncodedSlice): void {
  "use inline";
  fromJsHostCallGeneric_UnitFn(() => {
    JSC__JSGlobalObject__deleteModuleRegistryEntry(name_);
  });
}

/**
 * Shared-reference accessor for the Bun `VirtualMachine`. Alias of
 * `bunVm` kept for call-site compatibility.
 */
export function jsGlobalObjectBunVmRef(): VirtualMachine {
  "use inline";
  return bunVm();
}

/**
 * Runs the `unhandledRejection` machinery, which catches and reports its own exceptions; what
 * can come back is the VM's termination (taken at this boundary when at loop level).
 */
export function jsGlobalObjectHandleRejectedPromises(): void {
  "use inline";
  fromJsHostCallGeneric_UnitFn(() => {
    JSC__JSGlobalObject__handleRejectedPromises();
  });
}

/** Returns the `process.env` object, or `null` if JavaScript hasn't read `process.env` yet. */
export function jsGlobalObjectProcessEnvIfCreated(): JSValue | null {
  "use inline";
  const env = JSValue.taken(callInternal("Bun__Process__getEnvObjectIfCreated", []));
  return !env.isEmpty() ? env : null;
}

export function jsGlobalObjectThrowRangeError<V extends OutOfRangeValue>(
  value: V,
  options: OutOfRangeOptions,
  typeNameV: () => string,
): JsError {
  return jsGlobalObjectErr(
    ERROR_CODE_OUT_OF_RANGE,
    formatted(f => outOfRange(value, options).fmt(f, typeNameV)),
  ).throw();
}

export function jsGlobalObjectValidateIntegerRange<
  T_,
  OfT extends { MIN_I128(): Wide; MAX_I128(): Wide; fromI32(self: i32): T_; fromF64(self: number): T_ },
>(value: JSValue, default_: T_, range: IntegerRange, ofT: OfT): T_ {
  if (value.isUndefined() || value.isEmpty()) return default_;
  const x = range.min;
  const y = ofT.MIN_I128();
  const x2 = (y.isLess(x) ? -1 : bitOf(x.isLess(y))) < 0 ? x : y;
  const wide = new Wide(0xffe0000000000001n, 0xffffffffffffffffn);
  const minT = (wide.isLess(x2) ? -1 : bitOf(x2.isLess(wide))) < 0 ? x2 : wide;
  const rangeX = range.max;
  const ofTY = ofT.MAX_I128();
  const x3 = (ofTY.isLess(rangeX) ? -1 : bitOf(rangeX.isLess(ofTY))) < 0 ? ofTY : rangeX;
  const wide2 = new Wide(0x1fffffffffffffn, 0n);
  const maxT = (wide2.isLess(x3) ? -1 : bitOf(x3.isLess(wide2))) < 0 ? wide2 : x3;
  const fieldName = range.fieldName;
  // Pass the *unclamped* `range.min`/`range.max` to the range error
  // (not `minT`/`maxT`). The bounds must fit in the formatter's `i64`
  // range; enforce that as a checked narrowing so an out-of-range bound
  // surfaces as a panic rather than silent wrap.
  const min = wrapI64(range.min.low);
  const max = wrapI64(range.max.low);
  if (value.isInt32()) {
    const int_ = value.toInt32();
    if (Wide.signed(i64(int_)).isLess(minT) || maxT.isLess(Wide.signed(i64(int_))))
      throw new ThrownJsError(
        jsGlobalObjectThrowRangeError(i64(int_), new OutOfRangeOptions(min, max, fieldName, /* msg */ NOTHING), i64TypeName),
      );
    return ofT.fromI32(int_);
  }
  if (!value.isNumber()) throw new ThrownJsError(jsGlobalObjectThrowInvalidPropertyTypeValue(fieldName, letters("number"), value));
  const f64Val = jsValueAsNumber(value);
  // node treats NaN as default
  if (!rawEquals(f64Val, f64Val)) return default_;
  if (Math.floor(+f64Val) !== f64Val)
    throw new ThrownJsError(jsGlobalObjectThrowInvalidPropertyTypeValue(fieldName, letters("integer"), value));
  // @floatFromInt — i128→f64 (rounds beyond 2^53; bounds are already clamped to safe-integer range).
  if (f64Val < Number(wrapI64(minT.low)) || f64Val > Number(wrapI64(maxT.low)))
    throw new ThrownJsError(
      jsGlobalObjectThrowRangeError(f64Val, new OutOfRangeOptions(min, max, fieldName, /* msg */ NOTHING), f64TypeName),
    );
  return ofT.fromF64(f64Val);
}

/** Get a lazily-initialized `JSC.String` from `BunCommonStrings.h`. */
export function jsGlobalObjectCommonStrings(): CommonStrings {
  return new CommonStrings();
}

/**
 * Throw an error from within the Bun runtime.
 *
 * The set of errors accepted by `err()` is defined in `ErrorCode.ts`.
 */
export function jsGlobalObjectErr(code: ErrorCode, args: string): ErrorBuilder {
  return new ErrorBuilder(code, args);
}

function jsGlobalObjectToInvalidArguments(args: string): JSValue {
  "use cold";
  return errorCodeFmt(ERROR_CODE_INVALID_ARG_TYPE, args);
}
