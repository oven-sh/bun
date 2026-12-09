"use on demand";
import type { JSObject } from "../../../bun/rust/script.ts";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import {
  AsyncContextFrame__callbackOf,
  AsyncContextFrame__withAsyncContextIfNeeded,
  JSC__JSValue__isConstructor,
  JSC__JSValue__jestDeepEquals,
  JSC__JSValue__jestStrictDeepEquals,
  JSC__JSValue__stringIncludes,
  JSC__JSValue__toMatch,
} from "../../rust/comparing.ts";
import { Ref, failureOf, unreachable } from "../../rust/core.ts";
import { numberClamp } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { i32OfFloat, i64OfFloat, maxI64, minI64, u64OfFloat } from "../../rust/integers.ts";
import {
  JSC__JSValue__getLengthIfPropertyExistsInternal,
  JSC__JSValue__isBigInt,
  JSC__JSValue__isCallable,
  JSC__JSValue__isSameValue,
  JSC__JSValue__isStrictEqual,
  JSC__JSValue__isSymbol,
  callInternal,
  item,
} from "../../rust/script.ts";
import { type ItemOf, pinned } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { bitOf, floatOf, i64, int, rawEquals, u64 } from "dough";
import { ExpectAny } from "../ahead.ts";
import { OfU64 } from "../ast/index.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import { CoreString, type Utf8Bytes, stringViewBorrowUtf8, stringViewStatic } from "../bun-core/string/index.ts";
import { u64MAXI128, u64MINI128, u64ZERO } from "../bun-core/util.ts";
import { type ArrayBuffer, jsValueUnpinArrayBuffer } from "./array-buffer.ts";
import { createUtf8ForJs, stringFromJs } from "./bun-string-jsc.ts";
import { type JscFormatter, ZigFormatter } from "./console-object.ts";
import { fromJsHostCall, fromJsHostCallGeneric, fromJsHostCallGeneric_UnitFn } from "./host-fn.ts";
import { BuiltinName, IntegerRange, type WrapperGuard, comptimeStringMapJscFromJs___ComptimeStringMapEVENTTYPEMAP } from "./index.ts";
import { JSArrayIterator } from "./jsarray-iterator.ts";
import {
  jsGlobalObjectThrowInvalidArguments,
  jsGlobalObjectThrowInvalidPropertyType,
  jsGlobalObjectValidateIntegerRange,
} from "./jsglobal-object.ts";
import { jsObjectGetIndex } from "./jsobject.ts";
import {
  JSTYPE_ErrorInstance,
  JSTYPE_JSDate,
  JSTYPE_RegExpObject,
  jsTypeIsArray,
  jsTypeIsFunction,
  jsTypeIsMap,
  jsTypeIsObject,
  jsTypeIsSet,
  jsTypeIsString,
  jsTypeIsStringLike,
} from "./jstype.ts";
import { EncodedSlice } from "../model/core/string.ts";
import { update } from "../model/core/util.ts";
import type { CallFrame } from "../model/jsc/call-frame.ts";
import { JSC__JSValue__getIfPropertyExistsImpl } from "../model/jsc/cpp.ts";
import { toJsValue } from "../model/jsc/js-global-object.ts";
import {
  JSC__JSValue__createEmptyObject,
  JSC__JSValue__createObject2,
  JSC__JSValue__put,
  JSC__JSValue__toBoolean,
  JSVALUE_FALSE,
  JSVALUE_PROPERTY_DOES_NOT_EXIST,
  JSVALUE_TRUE,
  JSValue,
} from "../model/jsc/js-value.ts";
import {
  callCheckSlow,
  callCheckSlow_UnitFn,
  callNullIsThrow,
  callZeroIsThrow,
  topExceptionScopeReturnIfException,
} from "../model/jsc/top-exception-scope.ts";
import {
  boolTaken,
  comparisonResultTaken,
  encodedSliceGiven,
  f64Given,
  f64Taken,
  i32Taken,
  i64Taken,
  optionTaken,
  modelOutsideOptionTaken,
  modelOutsideStringGiven,
  optionGiven_201,
  stringTaken,
  stringViewTaken,
  u32Given,
  u64Taken,
  u8Given,
  u8Taken,
  unitTaken,
  usizeGiven,
} from "../model/outside.ts";
import { detachLifetimeRef } from "../ptr/index.ts";

function putKeyPut<T extends PutKey>(self: T, target: JSValue, value: JSValue): void {
  "use inline";
  if (typeof self === "string") return strPut(self, target, value);
  if (self instanceof Uint8Array) return u8sPut(self, target, value);
  unreachable();
}

type PutKey = string | Bytes;

/**
 * Like `then`, but the context is a `JSValue` instead of a raw pointer.
 * Use this when the context should be GC-managed (e.g. a JSCell that gets
 * collected with the Promise's reaction if the Promise is GC'd without
 * settling).
 *
 * Wraps in a `TopExceptionScope` and surfaces only
 * termination; every current call site discards the error, so this returns
 * `()` and lets the caller's surrounding scope (or none) observe a
 * termination on its next check.
 */
export function jsValueThenWithValue(
  self: JSValue,
  ctx: JSValue,
  resolve: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue,
  reject: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue,
): void {
  self.then2(ctx, resolve, reject);
}

export function jsValueIsEmptyOrUndefinedOrNull(self: JSValue): boolean {
  "use inline";
  return self.isEmpty() || self.isUndefinedOrNull();
}

export function jsValueIsAnyInt(self: JSValue): boolean {
  "use inline";
  return boolTaken(callInternal("JSC__JSValue__isAnyInt", [self.given()]));
}

export function jsValueIsString(self: JSValue): boolean {
  "use inline";
  return self.isCell() && jsTypeIsStringLike(self.jsType());
}

/**
 * `JSValue.isStringLiteral` — primitive string only
 * (`JSType.String`); excludes `StringObject` / `DerivedStringObject`.
 */
export function jsValueIsStringLiteral(self: JSValue): boolean {
  "use inline";
  return self.isCell() && jsTypeIsString(self.jsType());
}

export function jsValueIsObject(self: JSValue): boolean {
  "use inline";
  return self.isCell() && jsTypeIsObject(self.jsType());
}

export function jsValueIsArray(self: JSValue): boolean {
  "use inline";
  return self.isCell() && jsTypeIsArray(self.jsType());
}

export function jsValueIsDate(self: JSValue): boolean {
  "use inline";
  return self.isCell() && self.jsType() === JSTYPE_JSDate;
}

export function jsValueIsSymbol(self: JSValue): boolean {
  "use inline";
  return boolTaken(JSC__JSValue__isSymbol(self.given()));
}

export function jsValueIsBigInt(self: JSValue): boolean {
  "use inline";
  return boolTaken(JSC__JSValue__isBigInt(self.given()));
}

/** `JSValue.isCallable()`. */
export function jsValueIsCallable(self: JSValue): boolean {
  "use inline";
  return boolTaken(JSC__JSValue__isCallable(self.given()));
}

/**
 * `JSValue.isFunction()` — JSType-byte check, NOT
 * `isCallable()`. Callable proxies return `false` here but `true` from
 * `isCallable()`.
 */
export function jsValueIsFunction(self: JSValue): boolean {
  "use inline";
  return self.isCell() && jsTypeIsFunction(self.jsType());
}

/** `JSValue.isAnyError()` — Error, Exception, or has `[Symbol.error]`. */
export function jsValueIsAnyError(self: JSValue): boolean {
  "use inline";
  if (!self.isCell()) return false;
  return boolTaken(callInternal("JSC__JSValue__isAnyError", [self.given()]));
}

/**
 * `JSValue.isError()` — true iff this is an
 * `ErrorInstance` cell (does NOT match `Exception`).
 */
export function jsValueIsError(self: JSValue): boolean {
  "use inline";
  return self.isCell() && self.jsType() === JSTYPE_ErrorInstance;
}

/** `JSValue.isAggregateError(globalObject)`. */
export function jsValueIsAggregateError(self: JSValue): boolean {
  "use inline";
  return boolTaken(callInternal("JSC__JSValue__isAggregateError", [self.given()]));
}

/**
 * `JSValue.isTerminationException()` — true if this
 * value is the VM's termination-exception sentinel.
 */
export function jsValueIsTerminationException(self: JSValue): boolean {
  "use inline";
  return boolTaken(callInternal("JSC__JSValue__isTerminationException", [self.given()]));
}

/**
 * `JSValue.isException(vm)` — true if this value is a
 * `JSC.Exception` cell.
 */
export function jsValueIsException(self: JSValue): boolean {
  "use inline";
  return boolTaken(callInternal("JSC__JSValue__isException", [self.given()]));
}

export function jsValueIsFalsey(self: JSValue): boolean {
  return !jsValueToBoolean(self);
}

export function jsValueJsBoolean(b: boolean): JSValue {
  "use inline";
  if (b) return JSVALUE_TRUE;
  return JSVALUE_FALSE;
}

export function jsValueJsNumberFromUint64(i: u64): JSValue {
  "use inline";
  if (i <= 0x7fffffffn) return JSValue.jsNumberFromInt32(int(i & 0xffffffffn) | 0);
  return JSValue.jsDoubleNumber(Number(i));
}

/**
 * `JSC.purifyNaN` (PureNaN.h) — canonicalizes every NaN to the one
 * payload that is safe to NaN-box. Required before boxing any `f64`
 * whose bit pattern comes from outside the engine (FFI memory, native
 * addons, wire formats): other NaN payloads collide with the JSValue
 * tag space and decode as forged cells or immediates.
 */
export function jsValuePurifyNan(n: number): number {
  "use inline";
  // `PNaNAsBits` in PureNaN.h; not `f64::NAN`, whose bit pattern
  // is not guaranteed.
  if (!rawEquals(n, n)) return floatOf(0x7ff8000000000000n);
  return n;
}

export function jsValueJsEmptyString(): JSValue {
  return JSValue.taken(callInternal("JSC__JSValue__jsEmptyString", []));
}

export function jsValueCreateEmptyObject(len: usize): JSValue {
  return JSC__JSValue__createEmptyObject(len);
}

export function jsValueCreateEmptyObjectWithNullPrototype(): JSValue {
  return JSValue.taken(callInternal("JSC__JSValue__createEmptyObjectWithNullPrototype", []));
}

/** `JSValue.createObject2` — `{ [key1]: value1, [key2]: value2 }`. */
export function jsValueCreateObject2(key: EncodedSlice, key2: EncodedSlice, value: JSValue, value2: JSValue): JSValue {
  "use inline";
  return fromJsHostCallGeneric<JSValue>(() => JSC__JSValue__createObject2(key, key2, value, value2));
}

export function jsValueCreateEmptyArray(len: usize): JSValue {
  "use inline";
  return callZeroIsThrow(() => JSValue.taken(callInternal("JSC__JSValue__createEmptyArray", [usizeGiven(len)])));
}

/**
 * Replaces the hand-stamped `create_empty_array` + `enumerate` +
 * `put_index` loop. `iter` must be `ExactSizeIterator` so the array is
 * pre-sized; `f` maps each item to a `JsResult<JSValue>` (early-returns on
 * throw, leaving the partially-filled array unreferenced for GC). Index is
 * truncated to `u32` — `JSArray` indices are 32-bit and
 * `create_empty_array` would already have thrown for `len > u32::MAX`,
 * so the cast is a no-op for every reachable caller.
 */
function jsValueCreateArrayFromIter_CopiedIterJSValueJSValueFn(iter: Lasting<JSValue[]>, f: (a: JSValue) => JSValue): JSValue {
  const array = jsValueCreateEmptyArray(iter.length);
  for (let i = 0; i < iter.length; i++) {
    const item = iter[i];
    jsValuePutIndex(array, i >>> 0, f(item));
  }
  return array;
}

/**
 * Replaces the hand-stamped `create_empty_array` + `enumerate` +
 * `put_index` loop. `iter` must be `ExactSizeIterator` so the array is
 * pre-sized; `f` maps each item to a `JsResult<JSValue>` (early-returns on
 * throw, leaving the partially-filled array unreferenced for GC). Index is
 * truncated to `u32` — `JSArray` indices are 32-bit and
 * `create_empty_array` would already have thrown for `len > u32::MAX`,
 * so the cast is a no-op for every reachable caller.
 */
export function jsValueCreateArrayFromIter<I extends Lasting<ItemOf<I>[]>>(iter: I, f: (a: ItemOf<I>) => JSValue): JSValue {
  const array = jsValueCreateEmptyArray(iter.length);
  for (let i = 0; i < iter.length; i++) {
    const item = iter[i];
    jsValuePutIndex(array, i >>> 0, f(item));
  }
  return array;
}

/**
 * Replaces the hand-stamped `create_empty_array` + `enumerate` +
 * `put_index` loop. `iter` must be `ExactSizeIterator` so the array is
 * pre-sized; `f` maps each item to a `JsResult<JSValue>` (early-returns on
 * throw, leaving the partially-filled array unreferenced for GC). Index is
 * truncated to `u32` — `JSArray` indices are 32-bit and
 * `create_empty_array` would already have thrown for `len > u32::MAX`,
 * so the cast is a no-op for every reachable caller.
 */
export function jsValueCreateArrayFromIter_RevIterU8sU8sFn(iter: Lasting<Bytes[]>, f: (a: Bytes) => JSValue): JSValue {
  const array = jsValueCreateEmptyArray(iter.length);
  const count = iter.length;
  for (let i = 0; i < count; i++) {
    const item = iter[iter.length - 1 - i];
    jsValuePutIndex(array, i >>> 0, f(item));
  }
  return array;
}

/**
 * `create_array_from_iter` specialised
 * for an already-materialised `&[JSValue]` (no per-element map).
 */
export function jsValueCreateArrayFromSlice(items: Lasting<JSValue[]>): JSValue {
  "use inline";
  return jsValueCreateArrayFromIter_CopiedIterJSValueJSValueFn(items, a => {
    return a;
  });
}

export function jsValueCreateBufferFromBox(bytes: Bytes): JSValue {
  return JSValue.createBuffer(Buf.of(bytes));
}

export function jsValueFromDateNumber(value: number): JSValue {
  "use inline";
  return JSValue.taken(callInternal("JSC__JSValue__dateInstanceFromNumber", [f64Given(value)]));
}

export function jsValueToBoolean(self: JSValue): boolean {
  "use inline";
  return !self.isEmpty() && JSC__JSValue__toBoolean(self);
}

/** Asserts this is a number, undefined, null, or a boolean. */
export function jsValueAsNumber(self: JSValue): number {
  if (self.isInt32()) return self.asInt32();
  if (self.isNumber()) return self.asDouble();
  if (self.isUndefinedOrNull()) return 0;
  if (self.isBoolean()) {
    if (self.asBoolean()) return 1;
    return 0;
  }
  return floatOf(0x7ff8000000000000n);
}

export function jsValueGetNumber(self: JSValue): number | null {
  "use inline";
  if (self.isNumber()) return jsValueAsNumber(self);
  return null;
}

export function jsValueToInt64(self: JSValue): i64 {
  if (self.isInt32()) return i64(self.asInt32());
  const num = jsValueGetNumber(self);
  if (num !== null) {
    if (!rawEquals(num, num)) return 0n;
    // saturating truncation
    return i64OfFloat(num);
  }
  return i64Taken(callInternal("JSC__JSValue__toInt64", [self.given()]));
}

/**
 * `JSValue.toU32()` — clamp `toInt64()` into
 * `[0, u32::MAX]`. Negative → 0, overflow → `u32::MAX`. Distinct from
 * JS `ToUint32` (which wraps modulo 2³²); this is a Bun-side saturating
 * helper used by matchers/bindings that want a non-negative count.
 */
export function jsValueToU32(self: JSValue): u32 {
  "use inline";
  return int(minI64(maxI64(jsValueToInt64(self), 0n), 0xffffffffn) & 0xffffffffn);
}

/**
 * `JSValue.isUInt32AsAnyInt()` — true iff this value is a
 * non-negative integer (Int32 fast-path or integral double in u32 range).
 */
export function jsValueIsUint32AsAnyInt(self: JSValue): boolean {
  "use inline";
  return boolTaken(callInternal("JSC__JSValue__isUInt32AsAnyInt", [self.given()]));
}

/**
 * `JSValue.toUInt64NoTruncate()` — read a non-negative
 * integer (Int32/double/BigInt) as `u64` without going through ToNumber.
 */
export function jsValueToUint64NoTruncate(self: JSValue): u64 {
  "use inline";
  return u64Taken(callInternal("JSC__JSValue__toUInt64NoTruncate", [self.given()]));
}

export function jsValueCoerceToI32(self: JSValue): i32 {
  "use inline";
  return fromJsHostCallGeneric<i32>(() => i32Taken(callInternal("JSC__JSValue__coerceToInt32", [self.given()])));
}

export function jsValueToJsString(self: JSValue): string {
  return callNullIsThrow<string>(() => optionTaken(callInternal("JSC__JSValue__toStringOrNull", [self.given()])));
}

export function jsValueToBunString(self: JSValue): CoreString {
  return stringFromJs(self);
}

/**
 * `toString()` then UTF-8. The slice holds its own ref/allocation, so it
 * is independent of the `JSString` cell.
 */
export function jsValueToUtf8(self: JSValue): Utf8Bytes {
  return jsValueToBunString(self).intoUtf8();
}

export function jsValueToError(self: JSValue): JSValue | null {
  "use inline";
  const v = JSValue.taken(callInternal("JSC__JSValue__toError_", [self.given()]));
  if (v.isEmpty()) return null;
  return v;
}

/** JS `typeof`, or `"array"` for arrays. */
export function jsValueTypeName(self: JSValue): CoreString {
  if (jsTypeIsArray(self.jsType())) return stringViewStatic("array");
  return self.jsTypeString();
}

/**
 * `asArrayBuffer`, but pins the backing `JSC.ArrayBuffer` first so it
 * cannot be detached. The pin does not prevent collection.
 *
 * While pinned, a JS `transfer()`, `structuredClone(v, { transfer: [ab] })`
 * or `postMessage(v, [ab])` hands the destination a copy and leaves the
 * source attached rather than throwing. See `JSC__JSValue__pinArrayBuffer`
 * in bindings.cpp for why. Release the pin with `ArrayBuffer.unpin`.
 */
export function jsValueAsPinnedArraybuffer(self: JSValue): Pinned<ArrayBuffer> | null {
  const kind = u8Taken(callInternal("JSC__JSValue__pinArrayBuffer", [self.given()]));
  if (kind === 0) return null;
  const buffer = self.asArrayBuffer();
  if (buffer !== null) buffer.pinned = kind === 1;
  else if (buffer === null && kind === 1) jsValueUnpinArrayBuffer(self);
  return buffer === null ? null : buffer.copy();
}

/** Generic downcast. Dispatches via `JsClass::fromJs`. */
export function jsValueAsClassRef<T_, TClass extends { fromJs(value2: JSValue): WrapperGuard<T_> | null }>(
  self: JSValue,
  classOfT: TClass,
): WrapperGuard<T_> | null {
  "use inline";
  if (!self.isCell()) return null;
  return classOfT.fromJs(self);
}

/** Whether `as_direct` is `Some`. Does not keep the value alive. */
export function jsValueIsDirect(self: JSValue): boolean {
  "use inline";
  return ExpectAny.fromJsDirect(self) !== null;
}

export function jsValueAsAnyPromise(self: JSValue): JSObject | null {
  return self.asPromise();
}

/**
 * `JSValue.attachAsyncStackFromPromise(global, promise)` — append the
 * promise's await-chain frames to this error's stack.
 *
 * `this` is the error value (must be a `JSError` or `Exception` cell);
 * no-op otherwise — see `AsyncStackTrace.cpp:Bun__attachAsyncStackFromPromise`.
 */
export function jsValueAttachAsyncStackFromPromise(self: JSValue, promise: JSObject): void {
  "use inline";
  unitTaken(callInternal("Bun__attachAsyncStackFromPromise", [self.given(), optionGiven_201(promise)]));
}

export function jsValueGetUnixTimestamp(self: JSValue): number {
  "use inline";
  return f64Taken(callInternal("JSC__JSValue__getUnixTimestamp", [self.given()]));
}

/**
 * `JSValue.fastGet(global, BuiltinName)` — property
 * lookup using a preallocated `JSC.Identifier` (avoids allocating a key
 * string). `self` must be known to be an object.
 */
export function jsValueFastGet(self: JSValue, builtinName: BuiltinName): JSValue | null {
  const v = fromJsHostCallGeneric(() => JSValue.taken(callInternal("JSC__JSValue__fastGet", [self.given(), u8Given(builtinName)])));
  // `.property_does_not_exist_on_object` (0x4) and
  // `.js_undefined` map to None; `.zero` ⇒ exception (handled above).
  if (v.value === JSVALUE_PROPERTY_DOES_NOT_EXIST.value || v.isUndefined()) return null;
  return v;
}

/**
 * Safe to use on any JSValue.
 * Returns true iff the value is an object whose `toString` property is a callable cell.
 */
export function jsValueImplementsToString(self: JSValue): boolean {
  if (!jsValueIsObject(self)) return false;
  const f = jsValueFastGet(self, BuiltinName.toString);
  if (f === null) return false;
  return f.isCell() && jsValueIsCallable(f);
}

export function jsValueGet2(self: JSValue, property: string): JSValue | null {
  // Never route a runtime key to `fast_get`: a runtime byte-slice match
  // here is wrong because
  // C++ `builtinNameMap` maps e.g. `asyncIterator` → `Symbol.asyncIterator`
  // (and `inspectCustom` → `Symbol.for("nodejs.util.inspect.custom")`), so
  // a dynamic `b"asyncIterator"` would fetch the *symbol* property instead
  // of the *string* property. Always go through the by-name FFI; callers
  // that statically know they want a builtin should call `fast_get` directly.
  // `[[ZIG_EXPORT(zero_is_throw)]]` — zero ⟺ threw. SAFETY: bytes valid for the call.
  const v = JSC__JSValue__getIfPropertyExistsImpl(self, bytesOf(property), property.length);
  // `.property_does_not_exist_on_object` (encoded 0x4 = ValueDeleted)
  // and `.js_undefined` map to None. `.zero` ⇒ exception (handled above).
  if (v.value === JSVALUE_PROPERTY_DOES_NOT_EXIST.value || v.isUndefined()) return null;
  return v;
}

export function jsValueGet(self: JSValue, property: Bytes): JSValue | null {
  // Never route a runtime key to `fast_get`: a runtime byte-slice match
  // here is wrong because
  // C++ `builtinNameMap` maps e.g. `asyncIterator` → `Symbol.asyncIterator`
  // (and `inspectCustom` → `Symbol.for("nodejs.util.inspect.custom")`), so
  // a dynamic `b"asyncIterator"` would fetch the *symbol* property instead
  // of the *string* property. Always go through the by-name FFI; callers
  // that statically know they want a builtin should call `fast_get` directly.
  // `[[ZIG_EXPORT(zero_is_throw)]]` — zero ⟺ threw. SAFETY: bytes valid for the call.
  const v = JSC__JSValue__getIfPropertyExistsImpl(self, property, property.length);
  // `.property_does_not_exist_on_object` (encoded 0x4 = ValueDeleted)
  // and `.js_undefined` map to None. `.zero` ⇒ exception (handled above).
  if (v.value === JSVALUE_PROPERTY_DOES_NOT_EXIST.value || v.isUndefined()) return null;
  return v;
}

export function jsValueGetTruthy(self: JSValue, property: string): JSValue | null {
  // Filters undef/null AND empty strings.
  const jsValue = jsValueGet2(self, property);
  return jsValue !== null && !jsValueIsEmptyOrUndefinedOrNull(jsValue) && !(jsValueIsString(jsValue) && !jsValueToBoolean(jsValue))
    ? jsValue
    : null;
}

/**
 * Missing/undefined → `null`; otherwise
 * truthy-coerce the property value (never throws on the coercion itself).
 */
export function jsValueGetBooleanLoose(self: JSValue, property: string): boolean | null {
  "use inline";
  const jsValue = jsValueGet2(self, property);
  return jsValue !== null ? jsValueToBoolean(jsValue) : null;
}

/**
 * Missing/undefined → `null`; otherwise
 * truthy-coerce the property value (never throws on the coercion itself).
 */
export function jsValueGetBooleanLoose_U8s9(self: JSValue, property: Bytes): boolean | null {
  "use inline";
  const jsValue = jsValueGet(self, property);
  return jsValue !== null ? jsValueToBoolean(jsValue) : null;
}

export function jsValueGetStringish(self: JSValue, property: string): CoreString | null {
  const stringishAllowEmpty = jsValueGetStringishAllowEmpty(self, property);
  return stringishAllowEmpty !== null && !stringishAllowEmpty.isEmpty() ? stringishAllowEmpty : null;
}

/** `get_stringish`, for a property that "" is a value of. */
function jsValueGetStringishAllowEmpty(self: JSValue, property: string): CoreString | null {
  // `get(prop)`, filter null/false → None,
  // reject symbols, otherwise coerce via `toBunString`.
  const prop = jsValueGet(self, bytesOf(property));
  if (prop === null) return null;
  if (prop.isNull() || prop.eq2(JSVALUE_FALSE)) return null;
  if (jsValueIsSymbol(prop)) {
    // `throwInvalidPropertyTypeValue(property, "string", prop)`
    // (Node-style ERR_INVALID_ARG_TYPE TypeError including received value's type).
    // Note: routed via `throw_invalid_arguments` until
    // `JSGlobalObject::throw_invalid_property_type_value` is ported.
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`The "${property}" property must be of type string. Received a symbol`));
  }
  return jsValueToBunString(prop);
}

/**
 * Own/prototype lookup,
 * `null`/`undefined` → `null`, non-string → `ERR_INVALID_ARG_TYPE`,
 * otherwise return the UTF-8 slice.
 */
export function jsValueGetOptionalSlice_Str(self: JSValue, property: string): Utf8Bytes | null {
  const v = jsValueGet(self, bytesOf(property));
  if (v !== null && !v.isUndefinedOrNull()) {
    if (!jsValueIsString(v)) throw new ThrownJsError(jsGlobalObjectThrowInvalidPropertyType(bytesOf(property), "string", v));
    return jsValueToUtf8(v);
  }
  return null;
}

/**
 * Own/prototype lookup,
 * `null`/`undefined` → `null`, non-string → `ERR_INVALID_ARG_TYPE`,
 * otherwise return the UTF-8 slice.
 */
export function jsValueGetOptionalSlice(self: JSValue, property: Bytes): Utf8Bytes | null {
  const v = jsValueGet(self, property);
  if (v !== null && !v.isUndefinedOrNull()) {
    if (!jsValueIsString(v)) throw new ThrownJsError(jsGlobalObjectThrowInvalidPropertyType(property, "string", v));
    return jsValueToUtf8(v);
  }
  return null;
}

/** Filters undefined/null; non-callable throws "{prop} must be a function". */
export function jsValueGetFunction(self: JSValue, property: string): JSValue | null {
  const v = jsValueGet(self, bytesOf(property));
  if (v === null) return null;
  if (v.isUndefinedOrNull()) return null;
  if (!v.isCell() || !jsValueIsCallable(v)) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${property} must be a function`));
  }
  return v;
}

/** Filters undefined/null; non-callable throws "{prop} must be a function". */
export function jsValueGetFunction_U8s5(self: JSValue, property: Bytes): JSValue | null {
  const v = jsValueGet(self, property);
  if (v === null) return null;
  if (v.isUndefinedOrNull()) return null;
  if (!v.isCell() || !jsValueIsCallable(v)) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${asUtf8(property)} must be a function`));
  }
  return v;
}

/**
 * Missing/undefined → `null`;
 * boolean → `Some(b)`; anything else throws `ERR_INVALID_ARG_TYPE`.
 */
export function jsValueGetBooleanStrict(self: JSValue, property: string): boolean | null {
  const prop = jsValueGet(self, bytesOf(property));
  if (prop === null) return null;
  if (prop.isUndefined()) return null;
  if (prop.isBoolean()) return prop.eq2(JSVALUE_TRUE);
  throw new ThrownJsError(jsGlobalObjectThrowInvalidPropertyType(bytesOf(property), "boolean", prop));
}

/**
 * Validates `isString`, looks up via the supplied string map, throws
 * "must be one of …" on miss. Callers pass `oneOf` as a `'static`
 * literal.
 */
export function jsValueToEnumFromMap_Format__ComptimeStringMapFORMATMAP<E, M extends { lookup(key: Bytes): E | null }>(
  self: JSValue,
  propertyName: string,
  map: M,
  oneOf2: string,
): E {
  if (!jsValueIsString(self)) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${propertyName} must be a string`));
  }
  const v = comptimeStringMapJscFromJs___ComptimeStringMapEVENTTYPEMAP<M, E>(map, self);
  if (v !== null) return v;
  throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${propertyName} must be one of ${oneOf2}`));
}

/**
 * `get(prop)`, filter
 * undefined/null → `null`, otherwise `toEnum` (via `to_enum_from_map`).
 */
export function jsValueGetOptionalEnumFromMap_Format__ComptimeStringMapFORMATMAP<E, M extends { lookup(key: Bytes): E | null }>(
  self: JSValue,
  propertyName: string,
  map: M,
  oneOf2: string,
): E | null {
  const v = jsValueGet2(self, propertyName);
  if (v !== null && !jsValueIsEmptyOrUndefinedOrNull(v))
    return jsValueToEnumFromMap_Format__ComptimeStringMapFORMATMAP<E, M>(v, propertyName, map, oneOf2);
  return null;
}

export function jsValueGetArray(self: JSValue, property: string): JSValue | null {
  // `get(prop)`, require
  // `jsTypeLoose().isArray()` (numbers map to NumberObject — never an
  // array — so the cell guard is sufficient), then filter empty arrays.
  const prop = jsValueGet(self, bytesOf(property));
  if (prop === null) return null;
  if (prop.isUndefinedOrNull()) return null;
  if (!prop.isCell() || !jsTypeIsArray(prop.jsType())) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${property} must be an array`));
  }
  if (jsValueGetLength(prop) === 0n) return null;
  return prop;
}

/**
 * `Object.hasOwnProperty(key)`. `self` **must** be an object — the C++ side
 * `uncheckedDowncast`s. `key.toPropertyKey()` and Proxy `ownKeys` traps
 * can throw, so this is routed through `fromJsHostCallGeneric`.
 */
export function jsValueHasOwnPropertyValue(self: JSValue, key: JSValue): boolean {
  return fromJsHostCallGeneric<boolean>(() => boolTaken(callInternal("JSC__JSValue__hasOwnPropertyValue", [self.given(), key.given()])));
}

export function jsValueGetIndex(self: JSValue, i: u32): JSValue {
  return jsObjectGetIndex(self, i);
}

export function jsValueGetLength(self: JSValue): u64 {
  const len = fromJsHostCallGeneric(() => f64Taken(JSC__JSValue__getLengthIfPropertyExistsInternal(self.given())));
  if (len === floatOf(0x7fefffffffffffffn)) return 0n;
  // Clamps to i52 max (2^51 − 1), not MAX_SAFE_INTEGER.
  return u64OfFloat(numberClamp(+len, +0, +Number(I52_MAX)));
}

const I52_MAX: i64 = 0x7ffffffffffffn; // (1n << 51) - 1n

/**
 * Set a property. Key dispatch goes through the `PutKey` trait so
 * callers may pass `&[u8]`, `EncodedSlice`, `String`, or `&String`.
 */
export function jsValuePut<K extends PutKey>(self: JSValue, key: K, value: JSValue): void {
  putKeyPut(key, self, value);
}

/**
 * Set a property. Key dispatch goes through the `PutKey` trait so
 * callers may pass `&[u8]`, `EncodedSlice`, `String`, or `&String`.
 */
export function jsValuePut_StringString(self: JSValue, key: CoreString, value: JSValue): void {
  jsValueStringPutKey(key, self, value);
}

/** `put` with `PropertyAttribute::DontEnum`. */
export function jsValuePutNonEnumerable(self: JSValue, key: Bytes, value: JSValue): void {
  const key2 = EncodedSlice.latin1(key);
  unitTaken(callInternal("JSC__JSValue__putNonEnumerable", [self.given(), encodedSliceGiven(key2), value.given()]));
}

/**
 * `put` only when `val` is `Some`; the property is *omitted* (not set to
 * `undefined`) when `null`. Collapses the open-coded
 * `if let Some(v) = field { obj.put(g, key, v.into()) }` used when
 * serializing optional struct fields to a JS object (S3 list-objects,
 * SQL error options, etc.).
 */
export function jsValuePutOptional(self: JSValue, key: Bytes, val: number | null): void {
  "use inline";
  if (val !== null) jsValuePut<Bytes>(self, key, jsValueFromNumber(val));
}

/**
 * `put_optional` specialized for `Option<impl AsRef<[u8]>>` → JS string
 * via `createUtf8ForJs`. The 7-line
 * `if let Some(s) = field { obj.put(g, key, create_utf8_for_js(g, s)?) }`
 * pattern collapses to a single fallible call.
 */
export function jsValuePutOptionalUtf8(self: JSValue, key: Bytes, val: Bytes | null): void {
  "use inline";
  if (val !== null) jsValuePut<Bytes>(self, key, createUtf8ForJs(val));
}

/**
 * `JSValue.putMayBeIndex` — same as `put` but accepts
 * both non-numeric and numeric keys. Prefer `put` when the key is
 * guaranteed non-numeric.
 */
export function jsValuePutMayBeIndex(self: JSValue, key: CoreString, value: JSValue): void {
  "use inline";
  fromJsHostCallGeneric_UnitFn(() => {
    unitTaken(callInternal("JSC__JSValue__putMayBeIndex", [self.given(), modelOutsideStringGiven(key), value.given()]));
  });
}

export function jsValuePutToPropertyKey(target: JSValue, key: JSValue, value: JSValue): void {
  "use inline";
  fromJsHostCallGeneric_UnitFn(() => {
    unitTaken(callInternal("JSC__JSValue__putToPropertyKey", [target.given(), key.given(), value.given()]));
  });
}

export function jsValuePutIndex(self: JSValue, i: u32, out: JSValue): void {
  "use inline";
  callCheckSlow_UnitFn(() => {
    unitTaken(callInternal("JSC__JSValue__putIndex", [self.given(), u32Given(i), out.given()]));
  });
}

/**
 * `JSValue.putBunStringOneOrArray` — put `key`/`value` into
 * `self`. If `key` is already present on the object, create an array for
 * the values (used by FrameworkRouter catch-all params).
 */
export function jsValuePutBunStringOneOrArray(self: JSValue, key: CoreString, value: JSValue): JSValue {
  return fromJsHostCall(() =>
    JSValue.taken(callInternal("JSC__JSValue__upsertBunStringArray", [self.given(), modelOutsideStringGiven(key), value.given()])),
  );
}

/** `JSValue.push` — append to an array-typed JS value. */
export function jsValuePush(self: JSValue, out: JSValue): void {
  "use inline";
  callCheckSlow_UnitFn(() => {
    unitTaken(callInternal("JSC__JSValue__push", [self.given(), out.given()]));
  });
}

/**
 * `JSValue.getOptional` — loose, coercing property fetch.
 * Absent / `undefined` / `null` → `null`; anything else is run through
 * `coerce` (ToNumber for integer `T`, the value itself
 * for `JSValue`). Distinct from
 * `get_optional_int`, which validates the property is already an
 * in-range integer and throws otherwise.
 */
export function jsValueGetOptional(self: JSValue, propertyName: string): JSValue | null {
  const prop = jsValueGet2(self, propertyName);
  if (prop === null) return null;
  if (prop.isUndefinedOrNull()) return null;
  return prop;
}

/**
 * `JSValue.getOptionalInt` — typed integer property
 * fetch with `validateIntegerRange` clamping. Returns `null` if the
 * property is absent.
 */
export function jsValueGetOptionalInt(self: JSValue, propertyName: string): u64 | null {
  const value = jsValueGet2(self, propertyName);
  if (value === null) return null;
  const mini128 = u64MINI128();
  const wide = new Wide(0xffe0000000000001n, 0xffffffffffffffffn);
  const min = (wide.isLess(mini128) ? -1 : bitOf(mini128.isLess(wide))) < 0 ? mini128 : wide;
  const maxi128 = u64MAXI128();
  const wide2 = new Wide(0x1fffffffffffffn, 0n);
  const max = (wide2.isLess(maxi128) ? -1 : bitOf(maxi128.isLess(wide2))) < 0 ? wide2 : maxi128;
  return jsGlobalObjectValidateIntegerRange<u64, typeof OfU64>(value, u64ZERO(), new IntegerRange(min, max, bytesOf(propertyName)), OfU64);
}

export function jsValueArrayIterator(self: JSValue): Pinned<JSArrayIterator> {
  return JSArrayIterator.init(self);
}

/** `JSValue.jsonStringify`. */
export function jsValueJsonStringify(self: JSValue, indent: u32): CoreString {
  let out = CoreString.EMPTY();
  fromJsHostCallGeneric_UnitFn(() => {
    const all = callInternal("JSC__JSValue__jsonStringify", [self.given(), u32Given(indent)]);
    out = stringTaken(item(all, 1));
    unitTaken(item(all, 0));
  });
  return out;
}

/**
 * If this value is callable and an `AsyncContextFrame` is currently active,
 * returns a wrapper that restores that frame when invoked; otherwise
 * returns `self` unchanged.
 */
export function jsValueWithAsyncContextIfNeeded(self: JSValue): JSValue {
  "use inline";
  // No `isCallable()` precondition: `Timer.sleep` passes a Promise here
  // (the C++ shim returns non-callables unchanged).
  return JSValue.taken(AsyncContextFrame__withAsyncContextIfNeeded(self.given()));
}

/**
 * The function `with_async_context_if_needed` or
 * `with_graph_context_if_needed` was given
 * (`self` unchanged when it is not a wrapper): what a getter hands back to script.
 */
export function jsValueWithoutAsyncContext(self: JSValue): JSValue {
  "use inline";
  return JSValue.taken(AsyncContextFrame__callbackOf(self.given()));
}

/**
 * `JSValue.callWithGlobalThis(global, args)` — `call`
 * with `global` as the receiver.
 */
export function jsValueCallWithGlobalThis(self: JSValue, args: Lasting<JSValue[]>): JSValue {
  return self.withCall(toJsValue(), args);
}

export function jsValueFromBoolean(b: boolean): JSValue {
  return jsValueJsBoolean(b);
}

export function jsValueFromI32(i: i32): JSValue {
  return JSValue.jsNumberFromInt32(i);
}

export function jsValueFromU32(i: u32): JSValue {
  "use inline";
  if (i <= 0x7fffffff) return JSValue.jsNumberFromInt32(i | 0);
  return JSValue.jsNumber(i);
}

function jsValueFromNumber(n: number): JSValue {
  return JSValue.jsNumber(n);
}

export function jsValueFromUsize(i: usize): JSValue {
  return jsValueJsNumberFromUint64(u64(i));
}

function encodedSlicePut(self: EncodedSlice, target: JSValue, value: JSValue): void {
  "use inline";
  JSC__JSValue__put(target, self, value);
}

function jsValueStringPutKey(stringString: CoreString, target: JSValue, value: JSValue): void {
  "use inline";
  unitTaken(callInternal("JSC__JSValue__putBunString", [target.given(), modelOutsideStringGiven(stringString), value.given()]));
}

function u8sPut(self: Bytes, target: JSValue, value: JSValue): void {
  "use inline";
  encodedSlicePut(EncodedSlice.latin1(self), target, value);
}

function strPut(self: string, target: JSValue, value: JSValue): void {
  "use inline";
  u8sPut(bytesOf(self), target, value);
}

export function coerceFrom(v: JSValue): i32 {
  // Fast-path numbers via
  // `coerceJSValueDoubleTruncatingT(i32, num)` (NaN→0, out-of-range
  // saturates to i32 MIN/MAX) BEFORE falling through to the C++
  // `coerceToInt32` (ECMAScript ToInt32 modular wrap) for non-numbers.
  if (v.isInt32()) return v.asInt32();
  // Rust `f64 as i32` saturates on overflow and yields 0 for NaN —
  // matches `coerceJSValueDoubleTruncatingT` exactly.
  const num = jsValueGetNumber(v);
  if (num !== null) return !rawEquals(num, num) ? 0 : i32OfFloat(num);
  return jsValueCoerceToI32(v);
}

/** `JSValue.ProxyInternalField`. */
export const enum ProxyField {
  Target,
  Handler,
}

/** `JSValue.SerializedFlags`. */
export class SerializedFlags implements Value {
  constructor(
    readonly forCrossProcessTransfer: boolean,
    readonly forStorage: boolean,
  ) {}
}

/**
 * `JSValue.isSameValue` (Object.is semantics).
 *
 * Differs from IsStrictlyEqual by treating all NaN values as equivalent
 * and by differentiating +0 from -0. Can throw (rope-string resolution).
 */
export function jsValueIsSameValue(self: JSValue, other: JSValue): boolean {
  // Identity fast-path: same encoded bits ⇒ same value.
  if (self.eq2(other)) return true;
  return fromJsHostCallGeneric<boolean>(() => boolTaken(JSC__JSValue__isSameValue(self.given(), other.given())));
}

/**
 * `JSValue.isStrictEqual` (`===` / IsStrictlyEqual semantics).
 *
 * Differs from SameValue: `NaN !== NaN` and `-0 === +0`.
 * Can throw (rope-string resolution).
 */
export function jsValueIsStrictEqual(self: JSValue, other: JSValue): boolean {
  // No encoded-bits fast path: two NaNs share an encoding but NaN !== NaN.
  return fromJsHostCallGeneric<boolean>(() => boolTaken(JSC__JSValue__isStrictEqual(self.given(), other.given())));
}

/** `JSValue.toNumber` — full ECMA `ToNumber` (`+value`); may throw. */
export function jsValueToNumber(self: JSValue): number {
  "use inline";
  return fromJsHostCallGeneric<number>(() => f64Taken(callInternal("Bun__JSValue__toNumber", [self.given()])));
}

/** `JSValue.toObject` — ECMA `ToObject`; throws on null/undefined. */
export function jsValueToObject(self: JSValue): JSObject {
  return callNullIsThrow<JSObject>(() => modelOutsideOptionTaken(callInternal("JSC__JSValue__toObject", [self.given()])));
}

/**
 * `JSValue.unwrapBoxedPrimitive` — unwraps Number,
 * Boolean, String, and BigInt objects to their primitive forms.
 */
export function jsValueUnwrapBoxedPrimitive(self: JSValue): JSValue {
  return fromJsHostCall(() => JSValue.taken(callInternal("JSC__JSValue__unwrapBoxedPrimitive", [self.given()])));
}

/** `JSValue.getPrototype`; runs a Proxy's `getPrototypeOf` trap, so it may throw. */
export function jsValueGetPrototype(self: JSValue): JSValue {
  return fromJsHostCall(() => JSValue.taken(callInternal("JSC__JSValue__getPrototype", [self.given()])));
}

/** `JSValue.getName` — function/class display name. */
export function jsValueGetName(self: JSValue): CoreString {
  let ret = CoreString.default();
  fromJsHostCallGeneric_UnitFn(() => {
    const all = callInternal("JSC__JSValue__getName", [self.given()]);
    ret = stringTaken(item(all, 1));
    unitTaken(item(all, 0));
  });
  return ret;
}

/** `JSValue.getClassName`. */
export function jsValueGetClassName(self: JSValue): CoreString {
  if (!self.isCell()) return CoreString.staticString("[not a class]");
  return fromJsHostCallGeneric<CoreString>(() => stringTaken(callInternal("JSC__JSValue__getClassName", [self.given()])));
}

/**
 * `JSValue.getDescription` — symbol description (empty if none),
 * borrowed from the Symbol.
 */
export function jsValueGetDescription(self: JSValue): CoreString {
  "use inline";
  return stringViewTaken(callInternal("JSC__JSValue__getSymbolDescription", [self.given()]));
}

/** `JSValue.symbolFor(global, key)` — `Symbol.for(key)`. */
export function jsValueSymbolFor(key: Bytes): JSValue {
  return JSValue.taken(callInternal("JSC__JSValue__symbolFor", [modelOutsideStringGiven(CoreString.static(key))]));
}

/** `JSValue.getOwn` — own-property lookup (no prototype walk). */
export function jsValueGetOwn(self: JSValue, propertyName: CoreString): JSValue | null {
  const v = JSValue.taken(callInternal("JSC__JSValue__getOwn", [self.given(), modelOutsideStringGiven(propertyName)]));
  topExceptionScopeReturnIfException();
  if (v.isEmpty()) return null;
  return v;
}

/** `JSValue.getOwnTruthy` — own-property lookup, filtered to non-undefined. */
export function jsValueGetOwnTruthy(self: JSValue, propertyName: string): JSValue | null {
  const name = stringViewBorrowUtf8(bytesOf(propertyName));
  const prop = jsValueGetOwn(self, name);
  if (prop !== null && !prop.isUndefined()) return prop;
  return null;
}

/** `JSValue.getOwnTruthy` — own-property lookup, filtered to non-undefined. */
function jsValueGetOwnTruthy_U8s(self: JSValue, propertyName: Bytes): JSValue | null {
  const name = stringViewBorrowUtf8(propertyName);
  const prop = jsValueGetOwn(self, name);
  if (prop !== null && !prop.isUndefined()) return prop;
  return null;
}

/**
 * `JSValue.getOwnObject` — own-property lookup; throws "{prop} must be an
 * object" when the own-truthy value is not an object.
 */
export function jsValueGetOwnObject(self: JSValue, propertyName: string): JSObject | null {
  const v = jsValueGetOwnTruthy_U8s(self, bytesOf(propertyName));
  if (v !== null) {
    const obj = v.getObject();
    if (obj !== null) return detachLifetimeRef<JSObject>(obj);
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${propertyName} must be an object`));
  }
  return null;
}

/**
 * `JSValue.getOwnArray` — own-property lookup (no prototype walk) routed
 * through `coerceToArray`: non-array truthy → throw
 * "{prop} must be an array"; empty array → `null`.
 */
export function jsValueGetOwnArray(self: JSValue, propertyName: string): JSValue | null {
  const v = jsValueGetOwnTruthy_U8s(self, bytesOf(propertyName));
  if (v === null) return null;
  if (!(v.isCell() && jsTypeIsArray(v.jsType()))) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`${propertyName} must be an array`));
  }
  if (jsValueGetLength(v) === 0n) return null;
  return v;
}

/** True for what a generator function compiled ahead of time has made. The engine's own generator objects have `JSType.JSGenerator`. */
export function jsValueIsCompiledGenerator(self: JSValue): boolean {
  "use inline";
  return boolTaken(callInternal("JSC__JSValue__isCompiledGenerator", [self.given()]));
}

/** True for the placeholder that an executable compiled ahead of time hands out for a built-in whose code the build omitted. It has the built-in's name and length; reading any other property throws. */
export function jsValueIsPlaceholderForOmittedBuiltin(self: JSValue): boolean {
  "use inline";
  return boolTaken(callInternal("JSC__JSValue__isPlaceholderForOmittedBuiltin", [self.given()]));
}

/** `JSValue.isClass` — true if the callable is a class constructor. */
export function jsValueIsClass(self: JSValue): boolean {
  "use inline";
  return boolTaken(callInternal("JSC__JSValue__isClass", [self.given()]));
}

/** `JSValue.isIterable`. */
export function jsValueIsIterable(self: JSValue): boolean {
  "use inline";
  return fromJsHostCallGeneric<boolean>(() => boolTaken(callInternal("JSC__JSValue__isIterable", [self.given()])));
}

/** `for (const item of self) each(item)`, up to the first `Err`. Only a pending exception ends the loop itself. */
export function jsValueTryForEach(self: JSValue, each: (a: JSValue) => void): void {
  "use inline";
  const iteration = pinned(new Iteration(each, true));
  self.forEach(iteration, next);
  const result = iteration.result;
  if (result instanceof ThrownJsError) throw result;
}

class Iteration implements Value {
  constructor(
    public each: (a: JSValue) => void,
    public result: true | ThrownJsError,
  ) {}
}

function next(given: true | null, iteration: Pinned<Iteration>, item: JSValue): void {
  "use inline";
  if (!(iteration.result instanceof ThrownJsError)) iteration.result = failureOf(() => iteration.each(item), ThrownJsError);
}

/**
 * `JSValue.getDirectIndex` — read the `i`th indexed own-property slot
 * (no prototype walk). Returns the empty value for holes; an own
 * accessor or a Proxy trap runs (and may throw), so empty is not a
 * throw sentinel here.
 */
export function jsValueGetDirectIndex(self: JSValue, i: u32): JSValue {
  return callCheckSlow<JSValue>(() => JSValue.taken(callInternal("JSC__JSValue__getDirectIndex", [self.given(), u32Given(i)])));
}

/**
 * `JSValue.getNameProperty` — the value's `.name` (function/class
 * name). Empty for empty/`undefined`/`null`.
 */
export function jsValueGetNameProperty(self: JSValue): CoreString {
  if (jsValueIsEmptyOrUndefinedOrNull(self)) return CoreString.EMPTY();
  return fromJsHostCallGeneric<CoreString>(() => stringTaken(callInternal("JSC__JSValue__getNameProperty", [self.given()])));
}

/** Asserts `self` is a `Proxy`. */
export function jsValueGetProxyInternalField(self: JSValue, field: ProxyField): JSValue {
  "use inline";
  return JSValue.taken(callInternal("Bun__ProxyObject__getInternalField", [self.given(), u32Given(field)]));
}

/**
 * Returns the wrapped target of a `JSGlobalProxy` or `ProxyObject`, or
 * `ZERO` if `self` is not a proxy.
 */
export function jsValueGetProxyTarget(self: JSValue): JSValue {
  "use inline";
  return JSValue.taken(callInternal("Bun__JSValue__getProxyTarget", [self.given()]));
}

/**
 * `JSValue.toFmt(formatter)` — reset `formatter` for a
 * fresh top-level format of `self` and return a `Display` adapter.
 *
 * The `Formatter` releases any owned `mapNode` in `Drop`, so reusing a
 * formatter that already owns a `mapNode` is handled at end-of-scope.
 * All current callers pass a freshly-constructed formatter
 * (`map_node == None`).
 */
export function jsValueToFmt(self: JSValue, formatter: Pinned<JscFormatter>): Pinned<ZigFormatter> {
  "use inline";
  formatter.remainingValues = [];
  formatter.stackCheck = update(formatter.stackCheck);
  return ZigFormatter.new(formatter, self);
}

/**
 * `JSValue.ComparisonResult` — result of
 * `JSValue.as_big_int_compare`.
 */
export const enum ComparisonResult {
  Equal,
  Undefined,
  GreaterThan,
  LessThan,
  InvalidComparison,
}

/**
 * `JSValue.jestDeepEquals` — Jest's recursive `expect(a).toEqual(b)`
 * semantics (asymmetric matchers, undefined-equals-missing, etc.).
 */
export function jsValueJestDeepEquals(self: JSValue, other: JSValue): boolean {
  return fromJsHostCallGeneric<boolean>(() => boolTaken(JSC__JSValue__jestDeepEquals(self.given(), other.given())));
}

/** `JSValue.jestStrictDeepEquals` — `expect(a).toStrictEqual(b)`. */
export function jsValueJestStrictDeepEquals(self: JSValue, other: JSValue): boolean {
  return fromJsHostCallGeneric<boolean>(() => boolTaken(JSC__JSValue__jestStrictDeepEquals(self.given(), other.given())));
}

/**
 * `JSValue.asBigIntCompare` — compare a BigInt against another BigInt or
 * Number. Returns `ComparisonResult.InvalidComparison` if `self` is
 * not a BigInt or `other` is neither BigInt nor Number.
 */
export function jsValueAsBigIntCompare(self: JSValue, other: JSValue): ComparisonResult {
  if (!jsValueIsBigInt(self) || (!jsValueIsBigInt(other) && !other.isNumber())) return ComparisonResult.InvalidComparison;
  return comparisonResultTaken(callInternal("JSC__JSValue__asBigIntCompare", [self.given(), other.given()]));
}

/** `JSValue.keys` — `Object.keys(self)`. */
export function jsValueKeys(self: JSValue): JSValue {
  return fromJsHostCall(() => JSValue.taken(callInternal("JSC__JSValue__keys", [self.given()])));
}

/**
 * `JSValue.values` — `Object.values(self)`. `self` must not be
 * empty/undefined/null (caller-checked).
 */
export function jsValueValues(self: JSValue): JSValue {
  return fromJsHostCall(() => JSValue.taken(callInternal("JSC__JSValue__values", [self.given()])));
}

/** `JSValue.isInstanceOf` — `self instanceof constructor`. */
export function jsValueIsInstanceOf(self: JSValue, constructor_: JSValue): boolean {
  if (!self.isCell()) return false;
  return fromJsHostCallGeneric<boolean>(() => boolTaken(callInternal("JSC__JSValue__isInstanceOf", [self.given(), constructor_.given()])));
}

/** `JSValue.isConstructor`. */
export function jsValueIsConstructor(self: JSValue): boolean {
  "use inline";
  if (!self.isCell()) return false;
  return boolTaken(JSC__JSValue__isConstructor(self.given()));
}

/**
 * `JSValue.isObjectEmpty` — Jest-extended `toBeEmptyObject` semantics:
 * Map/Set/RegExp/Date are *not* empty objects; otherwise an object with
 * zero own-enumerable keys.
 */
export function jsValueIsObjectEmpty(self: JSValue): boolean {
  const ty = self.jsType();
  // https://github.com/jestjs/jest/blob/main/packages/jest-get-type/src/index.ts#L26
  if (jsTypeIsMap(ty) || jsTypeIsSet(ty) || ty === JSTYPE_RegExpObject || jsValueIsDate(self)) return false;
  return jsTypeIsObject(ty) && jsValueGetLength(jsValueKeys(self)) === 0n;
}

/**
 * `JSValue.getLengthIfPropertyExistsInternal` — returns `f64::MAX` when
 * no `length`-ish property exists. Do not call directly; prefer
 * `JSValue.getLength`.
 */
export function jsValueGetLengthIfPropertyExistsInternal(self: JSValue): number {
  "use inline";
  return fromJsHostCallGeneric<number>(() => f64Taken(JSC__JSValue__getLengthIfPropertyExistsInternal(self.given())));
}

/**
 * `JSValue.getIfPropertyExistsFromPath` — Jest `toHaveProperty` path
 * resolution (accepts `"a.b[0].c"` string or array path).
 */
export function jsValueGetIfPropertyExistsFromPath(self: JSValue, path: JSValue): JSValue {
  const result = JSValue.taken(callInternal("JSC__JSValue__getIfPropertyExistsFromPath", [self.given(), path.given()]));
  topExceptionScopeReturnIfException();
  return result;
}

/** `JSValue.stringIncludes` — `this.includes(other)` for JS strings. */
export function jsValueStringIncludes(self: JSValue, other: JSValue): boolean {
  return fromJsHostCallGeneric<boolean>(() => boolTaken(JSC__JSValue__stringIncludes(self.given(), other.given())));
}

/**
 * `JSValue.toMatch` — `self` is a RegExp, `other` is a string;
 * returns `this.test(other)`.
 */
export function jsValueToMatch(self: JSValue, other: JSValue): boolean {
  return fromJsHostCallGeneric<boolean>(() => boolTaken(JSC__JSValue__toMatch(self.given(), other.given())));
}
