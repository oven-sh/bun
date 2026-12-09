"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { Ref, caught } from "../../rust/core.ts";
import { callInternal } from "../../rust/script.ts";
import { type ItemOf, type ListLike, Vec, only } from "../../rust/vec.ts";
import { u64 } from "dough";
import { Archive, DoneCallback, ExpectMatcherContext, URLPattern, expectCreateCell } from "../ahead.ts";
import { CI_ASSERT } from "../bun-core/env.ts";
import { type JsError, ThrownJsError, jsErrorFrom } from "../bun-core/global.ts";
import type { CoreString, Utf8WithString } from "../bun-core/string/index.ts";
import { ERROR_CODE_INVALID_ARG_TYPE, type ErrorCode, errorCodeFmt } from "../codegen/error-code.generated.ts";
import { dropArchive, dropExpect } from "../common/members.ts";
import { ThrownBindgenError } from "../common/records.ts";
import { ArrayBuffer, PinnedArrayBuffer } from "./array-buffer.ts";
import { type ExternWithValue, adoptString } from "./bindgen/extern-types.ts";
import { createUtf8ForJs, stringIntoJs, toJsArray } from "./bun-string-jsc.ts";
import { hostCallErrorValue } from "./host-fn.ts";
import { WrapperGuard } from "./index.ts";
import { type JsThread, jsGlobalObjectJsThreadOfCaller } from "./job.ts";
import {
  jsGlobalObjectCreateErrorInstance,
  jsGlobalObjectCreateMemoryAllocationFailedError,
  jsGlobalObjectCreateStringTooLongError,
  jsGlobalObjectCreateSyntaxErrorInstance,
  jsGlobalObjectCreateTypeErrorInstance,
  jsGlobalObjectThrowOutOfMemory,
  jsGlobalObjectThrowValue,
} from "./jsglobal-object.ts";
import {
  jsValueCreateBufferFromBox,
  jsValueCreateEmptyObject,
  jsValueFromBoolean,
  jsValueJsNumberFromUint64,
  jsValuePurifyNan,
} from "./jsvalue.ts";
import { vmReportExtraMemory } from "./vm.ts";
import type { WTFStringImplStruct } from "../model/alloc.ts";
import {
  createArray,
  createArray2,
  createWith,
  createWith_ArchiveFn,
  createWith_DoneCallbackFn,
  createWith_ExpectFn,
  createWith_ExpectMatcherContextFn,
  payloadPtr,
} from "../model/jsc/bindgen.ts";
import {
  Bun__Bindgen__bytesOfBlobOrBuffer,
  Bun__Bindgen__bytesOfBlobOrBufferAndIsShared,
  externBytesGet,
} from "../model/jsc/bindgen/extern-types.ts";
import { JSVALUE_NULL, JSVALUE_UNDEFINED, JSVALUE_ZERO, JSValue } from "../model/jsc/js-value.ts";
import { markedArgumentBufferConstructArrayOfRange } from "../model/jsc/marked-argument-buffer.ts";
import { u32Given } from "../model/outside.ts";
import type { RefPtr } from "../ptr/index.ts";
import type { JSTranspiler } from "../runtime/api/jstranspiler.ts";
import type { Expect } from "../runtime/test-runner/expect.ts";

export function jsHeapCreateArrayOf(values: Pinned<Vec<JSValue>>, range: [usize, usize]): JSValue {
  return jsLocalFromJsResult(caught((): JSValue => markedArgumentBufferConstructArrayOfRange(values, range), ThrownJsError));
}

export function jsHeapCreateUtf8String(utf82: Bytes): JSValue {
  return jsLocalFromJsResult(caught((): JSValue => createUtf8ForJs(utf82), ThrownJsError));
}

function jsHeapCreateString(string_: CoreString): JSValue {
  return jsLocalFromJsResult(caught((): JSValue => stringIntoJs(string_), ThrownJsError));
}

/** An object as `{}` makes it. */
export function jsHeapCreateEmptyObject(): JSValue {
  return jsValueCreateEmptyObject(0);
}

/** A `Buffer` with a copy of `bytes`. */
export function jsHeapCreateBuffer(bytes: Bytes): JSValue {
  return jsLocalFromJsResult(caught((): JSValue => ArrayBuffer.createBuffer(bytes), ThrownJsError));
}

/** A `Buffer` that takes over the allocation of `bytes`. */
export function jsHeapCreateBufferFromBox(bytes: Bytes): JSValue {
  return jsLocalFromJsResult(caught((): JSValue => jsValueCreateBufferFromBox(bytes), ThrownJsError));
}

/** An `Error` for the body to return. It is thrown after that. */
export function jsHeapError(args: string): ErrorState {
  "use cold";
  return errorUnthrown(jsGlobalObjectCreateErrorInstance(args));
}

/** As `error`, a `TypeError`. */
export function jsHeapTypeError(args: string): ErrorState {
  "use cold";
  return errorUnthrown(jsGlobalObjectCreateTypeErrorInstance(args));
}

/** As `error`, a `SyntaxError`. */
export function jsHeapSyntaxError(args: string): ErrorState {
  "use cold";
  return errorUnthrown(jsGlobalObjectCreateSyntaxErrorInstance(args));
}

/** As `error`, with a `code`, which also picks the class. */
export function jsHeapErrorWithCode(code: ErrorCode, args: string): ErrorState {
  "use cold";
  return errorUnthrown(errorCodeFmt(code, args));
}

/** What `JSGlobalObject::throw_invalid_arguments` throws. */
export function jsHeapInvalidArguments(args: string): ErrorState {
  "use cold";
  return jsHeapErrorWithCode(ERROR_CODE_INVALID_ARG_TYPE, args);
}

/** What `JSGlobalObject::throw_string_too_long` throws. */
export function jsHeapStringTooLong(): ErrorState {
  "use cold";
  return errorUnthrown(jsGlobalObjectCreateStringTooLongError());
}

/** What `JSGlobalObject::throw_memory_allocation_failed` throws. */
export function jsHeapMemoryAllocationFailed(): ErrorState {
  "use cold";
  return errorUnthrown(jsGlobalObjectCreateMemoryAllocationFailedError());
}

/** For the APIs that take the tree's own proof of being on the JS thread. */
export function jsScopeJsThread(): JsThread {
  "use inline";
  return jsGlobalObjectJsThreadOfCaller();
}

export const enum ErrorStateKind {
  Pending,
  /** Thrown once the body has returned: `VM.throwException` notifies the debugger, which can run code. */
  ToThrow,
}
export type ErrorState =
  { readonly kind: ErrorStateKind.Pending; readonly value: JsError } | { readonly kind: ErrorStateKind.ToThrow; readonly value: JSValue };

function errorUnthrown(value: JSValue): ErrorState {
  return { kind: ErrorStateKind.ToThrow, value };
}

/** `throw value`, once the body has returned. */
export function errorFromValue(value: JSValue): ErrorState {
  "use cold";
  return errorUnthrown(value);
}

export function errorPending(error: JsError): ErrorState {
  return { kind: ErrorStateKind.Pending, value: error };
}

export function errorIntoHostFnReturn(self: ErrorState): JSValue {
  "use cold";
  if (self.kind === ErrorStateKind.Pending) {
    const error = self.value;
    return hostCallErrorValue(error);
  }
  jsGlobalObjectThrowValue(self.value);
  return JSVALUE_ZERO;
}

export function errorFromJsError(error: JsError): ErrorState {
  return errorPending(error);
}

export function errorFrom(): ErrorState {
  "use cold";
  return errorPending(jsErrorFrom());
}

function jsErrorIntoError(self: JsError): ErrorState {
  return errorPending(self);
}

export function jsLocalFromJsResult(result: JSValue | ThrownJsError): JSValue {
  "use inline";
  try {
    if (result instanceof ThrownJsError) throw result;
    return result;
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownBindgenError(errorPending(e.error));
  }
}

/** As `JSValue.as_class_ref`. */
export function jsLocalAsClassRef<C, CClass extends { fromJs(value2: JSValue): WrapperGuard<C> | null }>(
  self: JSValue,
  classOfC: CClass,
): WrapperGuard<C> | null {
  // The guard copies the value, which the call holds for 'a.
  const fromJs = classOfC.fromJs(self);
  if (fromJs === null) return null;
  return new WrapperGuard<C>(fromJs.native, fromJs.wrapper);
}

export const JS_LOCAL_UNDEFINED: JSValue = JSVALUE_UNDEFINED;

export const JS_LOCAL_NULL: JSValue = JSVALUE_NULL;

/** `b.bytes` with `held: "handle"`, for a function that can run JavaScript, which can detach, resize or free a buffer. */
export class JsBytes implements Value {
  constructor(
    /** What JavaScript does not change: the UTF-8 of a string, or a copy. `null` for a `Blob` or a buffer. */
    readonly stable: Bytes | null,
    readonly value: JSValue,
  ) {}

  static fromExtern(argument: ExternWithValue<Bytes | null>): JsBytes {
    "use inline";
    return new JsBytes(argument.converted, argument.value);
  }

  /** Those of a buffer are as they are now. A detached or out-of-bounds view is empty. */
  get(): Bytes {
    "use inline";
    const bytes = this.stable;
    if (bytes !== null) return bytes;
    return externBytesGet(Bun__Bindgen__bytesOfBlobOrBuffer(this.value));
  }

  toJs(): JSValue {
    return this.value;
  }

  /** `shared: "copied"` for `string: "asIs"`. Like `get`, but copies the bytes of a shared buffer into `copy` and returns those. */
  getOrCopyIfShared(copy_: Pinned<Buf>): Bytes {
    const bytes = this.stable;
    if (bytes !== null) return bytes;
    let isShared: boolean = false;
    const ref = new Ref<boolean>(isShared);
    const bytes2 = Bun__Bindgen__bytesOfBlobOrBufferAndIsShared(this.value, ref);
    isShared = ref.value;
    if (!isShared) return externBytesGet(bytes2);
    const buffer = this.value.asArrayBuffer();
    const bytes3 = buffer !== null ? buffer.tryCopyBytes() : null;
    if (bytes3 !== null) {
      copy_.become(bytes3);
      return copy_.bytes();
    }
    throw new ThrownJsError(jsGlobalObjectThrowOutOfMemory());
  }
}

/** `b.bytes` with `string: "asIs"`. */
export const enum StringOrJsBytesKind {
  /** Latin-1 or UTF-16. */
  String,
  Bytes,
}
export type StringOrJsBytes =
  | { readonly kind: StringOrJsBytesKind.String; readonly value: CoreString }
  | { readonly kind: StringOrJsBytesKind.Bytes; readonly value: JsBytes };

export function stringOrJsBytesFromExtern(argument: ExternWithValue<Pinned<WTFStringImplStruct> | null>): StringOrJsBytes {
  "use inline";
  if (argument.converted !== null) return { kind: StringOrJsBytesKind.String, value: adoptString(argument.converted) };
  return { kind: StringOrJsBytesKind.Bytes, value: new JsBytes(null, argument.value) };
}

export const enum PinnedKind {
  /** Thread-isolated. */
  String,
  /** GC-rooted too. A resizable one is copied. */
  Buffer,
}
export type BindgenPinned =
  | { readonly kind: PinnedKind.String; readonly value: Pinned<Utf8WithString> }
  | { readonly kind: PinnedKind.Buffer; readonly value: Pinned<PinnedArrayBuffer> };

export function pinnedBytesFromExtern(argument: ExternWithValue<Pinned<WTFStringImplStruct> | null>): BindgenPinned {
  const extern = stringOrJsBytesFromExtern(argument);
  let pinned: BindgenPinned;
  if (extern.kind === StringOrJsBytesKind.Bytes) {
    const bytes = extern.value;
    const buffer = PinnedArrayBuffer.rootReadOnly(bytes.value);
    if (buffer !== null) pinned = { kind: PinnedKind.Buffer, value: buffer };
    else throw new ThrownBindgenError(errorFromJsError(jsGlobalObjectThrowOutOfMemory()));
  } else {
    const string_ = extern.value;
    const utf82 = string_.intoUtf8WithStringThreadIsolated();
    if (!utf82.isShared()) vmReportExtraMemory(utf82.slice().length);
    pinned = { kind: PinnedKind.String, value: utf82 };
  }
  return pinned;
}

/** A new JS object that owns `self`. */
export function intoJs<Self, TClass extends { createCell(global: true | null, structure: unknown): unknown }>(
  self: Self,
  classOfT: TClass,
): unknown {
  "use inline";
  return jsWrapperCreateWithStructure(null, self, classOfT);
}

/** A new JS object that owns `self`. */
function intoJs_DoneCallback(self: DoneCallback): unknown {
  "use inline";
  return jsWrapperCreateWithStructure_DoneCallback(null, self);
}

/** A new JS object that owns `self`. */
function intoJs_Expect(self: Expect): unknown {
  "use inline";
  return jsWrapperCreateWithStructure_Expect(null, self);
}

/** A new JS object that owns `self`. */
function intoJs_ExpectMatcherContext(self: ExpectMatcherContext): unknown {
  "use inline";
  return jsWrapperCreateWithStructure_ExpectMatcherContext(null, self);
}

/** As `intoJs`, for code that has the global object and no capability. */
export function intoJsWrapper<Self, TClass extends { createCell(global: true | null, structure: unknown): unknown }>(
  self: Self,
  classOfT: TClass,
): unknown {
  "use inline";
  return intoJs(self, classOfT);
}

/** As `intoJs`, for code that has the global object and no capability. */
export function intoJsWrapper_DoneCallback(self: DoneCallback): unknown {
  "use inline";
  return intoJs_DoneCallback(self);
}

/** As `intoJs`, for code that has the global object and no capability. */
export function intoJsWrapper_Expect(self: Expect): unknown {
  "use inline";
  return intoJs_Expect(self);
}

/** As `intoJs`, for code that has the global object and no capability. */
export function intoJsWrapper_ExpectMatcherContext(self: ExpectMatcherContext): unknown {
  "use inline";
  return intoJs_ExpectMatcherContext(self);
}

/** The new object, which owns `wrapped`. */
export function jsStructureCreate(self: unknown, wrapped: URLPattern): unknown {
  "use inline";
  return URLPattern.createWithStructure(self, wrapped);
}

export function constructorForClass(classIndex: u32): JSValue {
  "use inline";
  return JSValue.taken(callInternal("Bun__Bindgen__constructorForClass", [u32Given(classIndex)]));
}

export function jsWrapperAsValue(self: unknown): JSValue {
  return jsWrapperToJs(self);
}

export function jsWrapperToJs(self: unknown): JSValue {
  return JSValue.fromCell(self);
}

export function jsWrapperCreateWithStructure<T_, TClass extends { createCell(global: true | null, structure: unknown): unknown }>(
  structure: unknown,
  payload: T_,
  classOfT: TClass,
): unknown {
  "use inline";
  return createWith(global => classOfT.createCell(global, structure), payload);
}

export function jsWrapperCreateWithStructure_Archive(structure: unknown, payload: Archive): unknown {
  return createWith_ArchiveFn(global => Archive.createCell(global, structure), payload);
}

function jsWrapperCreateWithStructure_DoneCallback(structure: unknown, payload: DoneCallback): unknown {
  return createWith_DoneCallbackFn(global => DoneCallback.createCell(global, structure), payload);
}

export function jsWrapperCreateWithStructure_Expect(structure: unknown, payload: Expect): unknown {
  return createWith_ExpectFn(global => expectCreateCell(global, structure), payload);
}

function jsWrapperCreateWithStructure_ExpectMatcherContext(structure: unknown, payload: ExpectMatcherContext): unknown {
  return createWith_ExpectMatcherContextFn(global => ExpectMatcherContext.createCell(global, structure), payload);
}

export function jsWrapperPayloadRef<T_>(self: unknown): T_ {
  return jsWrapperPayload<T_>(self)!;
}

function jsWrapperPayload<T_>(self: unknown): T_ | null {
  return payloadPtr<T_>(self);
}

export function bool(value: boolean): JSValue {
  return jsValueFromBoolean(value);
}

export function toJsF64(value: number): JSValue {
  "use inline";
  return JSValue.jsNumber(jsValuePurifyNan(value));
}

export function toJsI32(value: i32): JSValue {
  return JSValue.jsNumberFromInt32(value);
}

export function toJsU16(value: u16): JSValue {
  return JSValue.jsNumberFromInt32(value);
}

export function toJsU32(value: u32): JSValue {
  "use inline";
  return jsValueJsNumberFromUint64(u64(value));
}

export function toJsU64(value: u64): JSValue {
  return jsValueJsNumberFromUint64(value);
}

export function toJsU8(value: u8): JSValue {
  return JSValue.jsNumberFromInt32(value);
}

export function toJsUsize(value: usize): JSValue {
  "use inline";
  return jsValueJsNumberFromUint64(u64(value));
}

export function toJsUndefined(given: true): JSValue {
  return JS_LOCAL_UNDEFINED;
}

export function jsWrapperIntoValue(self: unknown): JSValue {
  return jsWrapperAsValue(self);
}

export function toJsUtf8(value: Bytes): JSValue {
  return jsHeapCreateUtf8String(value);
}

export function utf8_String(value: string): JSValue {
  "use inline";
  return jsHeapCreateUtf8String(bytesOf(value));
}

export function utf8_VecU8(value: Pinned<Buf>): JSValue {
  "use inline";
  return jsHeapCreateUtf8String(value.bytes());
}

export function toJsString(value: CoreString): JSValue {
  return jsHeapCreateString(value);
}

export function stringArray(strings: Pinned<Vec<CoreString>>): JSValue {
  return jsLocalFromJsResult(caught((): JSValue => toJsArray(strings.all()), ThrownJsError));
}

export function array_U8ssFn(items: Lasting<Bytes[]>, convert: (a: Bytes) => JSValue): JSValue {
  return createArray(items, convert);
}

export function array<I extends ListLike<ItemOf<I>>>(items: I, convert: (a: ItemOf<I>) => JSValue): JSValue {
  return createArray2(items, convert);
}

export function enumerationValue(index: u32): JSValue {
  "use inline";
  return JSValue.taken(callInternal("Bun__Bindgen__enumerationValueToJS", [u32Given(index)]));
}

export function hostFnReturn_ArchiveJsErrorFn(result: Archive | ThrownJsError, convert: (a: Archive) => JSValue): JSValue {
  "use inline";
  let resultLives = true;
  try {
    let error: ErrorState;
    if (!(result instanceof ThrownJsError)) {
      resultLives = false;
      let resultLives2 = true;
      try {
        let result2: JSValue | ThrownBindgenError;
        try {
          resultLives2 = false;
          result2 = convert(result);
        } catch (e) {
          if (!(e instanceof ThrownBindgenError)) throw e;
          result2 = e;
        }
        if (!(result2 instanceof ThrownBindgenError)) return result2;
        const error2 = result2.error;
        error = error2;
      } finally {
        if (resultLives2) dropArchive(result);
      }
    } else {
      const error2 = result.error;
      error = jsErrorIntoError(error2);
    }
    return errorIntoHostFnReturn(error);
  } finally {
    if (resultLives && !(result instanceof ThrownJsError)) dropArchive(result);
  }
}

export function hostFnReturn<U, V extends U>(result: U, convert: (a: V) => JSValue): JSValue {
  "use inline";
  let error: ErrorState;
  if (!(result instanceof ThrownBindgenError)) {
    const result2 = caught(() => convert(result as V), ThrownBindgenError);
    if (!(result2 instanceof ThrownBindgenError)) return result2;
    const error2 = result2.error;
    error = error2;
  } else {
    const error2 = result.error;
    error = error2;
  }
  return errorIntoHostFnReturn(error);
}

export function hostFnReturn3<U, V extends U>(result: U, convert: (a: V) => JSValue): JSValue {
  "use inline";
  let error: ErrorState;
  if (!(result instanceof ThrownJsError)) {
    const result2 = caught(() => convert(result as V), ThrownBindgenError);
    if (!(result2 instanceof ThrownBindgenError)) return result2;
    const error2 = result2.error;
    error = error2;
  } else {
    const error2 = result.error;
    error = jsErrorIntoError(error2);
  }
  return errorIntoHostFnReturn(error);
}

export function hostFnReturn2<T_>(result: T_, convert: (a: T_) => JSValue): JSValue {
  "use inline";
  const result2 = caught(() => convert(result), ThrownBindgenError);
  const value = !(result2 instanceof ThrownBindgenError) ? result2 : errorIntoHostFnReturn(result2.error);
  return value;
}

export function hostFnReturn_ExpectBindgenErrorFn(result: Expect | ThrownBindgenError, convert: (a: Expect) => JSValue): JSValue {
  "use inline";
  let resultLives = true;
  try {
    let error: ErrorState;
    if (!(result instanceof ThrownBindgenError)) {
      resultLives = false;
      let resultLives2 = true;
      try {
        let result2: JSValue | ThrownBindgenError;
        try {
          resultLives2 = false;
          result2 = convert(result);
        } catch (e) {
          if (!(e instanceof ThrownBindgenError)) throw e;
          result2 = e;
        }
        if (!(result2 instanceof ThrownBindgenError)) return result2;
        const error2 = result2.error;
        error = error2;
      } finally {
        if (resultLives2) dropExpect(result);
      }
    } else {
      const error2 = result.error;
      error = error2;
    }
    return errorIntoHostFnReturn(error);
  } finally {
    if (resultLives && !(result instanceof ThrownBindgenError)) dropExpect(result);
  }
}

export function hostFnReturn_JsLocalJSValueBindgenErrorFn(result: JSValue | ThrownBindgenError, convert: (a: JSValue) => JSValue): JSValue {
  "use inline";
  let error: ErrorState;
  if (!(result instanceof ThrownBindgenError)) {
    const result2 = caught(() => convert(result), ThrownBindgenError);
    if (!(result2 instanceof ThrownBindgenError)) return result2;
    const error2 = result2.error;
    error = error2;
  } else {
    const error2 = result.error;
    error = error2;
  }
  return errorIntoHostFnReturn(error);
}

export function hostFnReturn_UnitBindgenErrorFn(result: true | ThrownBindgenError, convert: (a: true) => JSValue): JSValue {
  "use inline";
  let error: ErrorState;
  if (!(result instanceof ThrownBindgenError)) {
    const result2 = caught(() => convert(true), ThrownBindgenError);
    if (!(result2 instanceof ThrownBindgenError)) return result2;
    const error2 = result2.error;
    error = error2;
  } else {
    const error2 = result.error;
    error = error2;
  }
  return errorIntoHostFnReturn(error);
}

export function hostFnReturn_UnitJsErrorFn(result: true | ThrownJsError, convert: (a: true) => JSValue): JSValue {
  "use inline";
  let error: ErrorState;
  if (!(result instanceof ThrownJsError)) {
    const result2 = caught(() => convert(true), ThrownBindgenError);
    if (!(result2 instanceof ThrownBindgenError)) return result2;
    const error2 = result2.error;
    error = error2;
  } else {
    const error2 = result.error;
    error = jsErrorIntoError(error2);
  }
  return errorIntoHostFnReturn(error);
}

export function hostFnReturn_UnitNeverFn(result: true, convert: (a: true) => JSValue): JSValue {
  "use inline";
  const result2 = caught(() => convert(true), ThrownBindgenError);
  const value = !(result2 instanceof ThrownBindgenError) ? result2 : errorIntoHostFnReturn(result2.error);
  return value;
}

/**
 * Whether this process holds native code to the types that `.bind.ts` files declare for its results.
 *
 * An executable compiled ahead of time does: its code takes those types for proven. A build of Bun that asserts does, so that Bun's own tests find
 * the native code that answers outside its type. Release `bun run` does not, and answers as it always has.
 *
 * To hold every build of Bun to them, start this as `true`. Nothing else decides it.
 */
const HOLDS_RESULTS_TO_DECLARED_TYPES: Lasting<boolean[]> = only<boolean>(CI_ASSERT);

function holdsResultsToDeclaredTypes(): boolean {
  return HOLDS_RESULTS_TO_DECLARED_TYPES[0];
}

/** Holds what a thunk ends with to the type that its `.bind.ts` file declares. The empty value stands for a pending exception. */
export function holdToDeclaredType(returned: JSValue, isDeclared: (a: JSValue) => boolean, member: string, declared: string): JSValue {
  "use inline";
  if (!holdsResultsToDeclaredTypes() || returned.isEmpty() || isDeclared(returned)) return returned;
  return throwOutsideDeclaredType(member, declared);
}

function throwOutsideDeclaredType(member: string, declared: string): JSValue {
  "use cold";
  return errorIntoHostFnReturn(
    jsHeapTypeError(
      `internal AOT error: type check failed: expected ${declared} in the result of ${member}. This is a bug in Bun, not in your code.`,
    ),
  );
}

/** As `hostFnReturn`, for the constructor of a `refCounted` class: `null` if it failed. */
export function hostFnConstructReturn(result: Pinned<RefPtr<JSTranspiler>> | ThrownJsError): Pinned<RefPtr<JSTranspiler>> | null {
  "use inline";
  if (!(result instanceof ThrownJsError)) return result;
  const error = result.error;
  errorIntoHostFnReturn(jsErrorIntoError(error));
  return null;
}

export function toJsAny_JsLocalJSValue2(value: JSValue): JSValue {
  return value;
}

export function toJsAny_JsWrapperURLPattern2(value: unknown): JSValue {
  return jsWrapperIntoValue(value);
}

export function via_bindgenErrorPending_ThrownJsError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownBindgenError(errorPending(e.error));
  }
}

export function via_bindgenErrorFromJsError_ThrownJsError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownBindgenError(errorFromJsError(e.error));
  }
}
