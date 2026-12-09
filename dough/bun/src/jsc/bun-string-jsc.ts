"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { callInternal } from "../../rust/script.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { subarray } from "dough";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import {
  escapeRegExp as escapeRegExpEscapeRegExp,
  escapeRegExpForPackageNameMatching as escapeRegExpEscapeRegExpForPackageNameMatching,
} from "../bun-core/string/escape-reg-exp.ts";
import { toUtf16AllocForReal } from "../bun-core/string/immutable.ts";
import { ThrownToUTF16Error, toUTF16ErrorFmt } from "../bun-core/string/immutable/unicode.ts";
import { CoreString, utf8BytesSlice } from "../bun-core/string/index.ts";
import { Bun__parseDate } from "../codegen/cpp.ts";
import { ThrownBindgenError } from "../common/records.ts";
import { jsHeapError } from "./bindgen.ts";
import { cloneUtf16 } from "../model/core/string.ts";
import {
  BunString__createArray,
  BunString__createUTF8ForJS,
  BunString__fromJS,
  BunString__toJS,
  BunString__toJSON,
  BunString__transferToJS,
} from "../model/jsc/cpp.ts";
import { JSValue } from "../model/jsc/js-value.ts";
import { errorKindGiven, modelOutsideStringGiven } from "../model/outside.ts";

/** Mirrors `BunErrorKind` in headers-handwritten.h. */
export const enum ErrorKind {
  Error,
  TypeError,
  SyntaxError,
  RangeError,
}

/**
 * `new <kind>(string)`: a WTF-backed message is shared, a static one
 * atomized, a borrowed `EncodedSlice` copied.
 */
export function errorInstance(string_: CoreString, kind: ErrorKind): JSValue {
  "use inline";
  return JSValue.taken(callInternal("BunString__toErrorInstance", [modelOutsideStringGiven(string_), errorKindGiven(kind)]));
}

export function stringFromJs(value: JSValue): CoreString {
  const out = CoreString.DEAD();
  const ok = BunString__fromJS(value, out);
  // If there is a pending exception, but stringifying succeeds, we don't return JSError.
  // We do need to always call hasException() to satisfy the need for an exception check.
  if (ok) return out;
  throw new ThrownJsError(JsError.Thrown);
}

export function stringToJs(self: CoreString): JSValue {
  return BunString__toJS(self);
}

export function stringIntoJs(self: CoreString): JSValue {
  "use inline";
  // C++ moves the ref out of `self`, leaving it Dead.
  return BunString__transferToJS(self);
}

export function stringToJsByParseJson(self: CoreString): JSValue {
  "use inline";
  return BunString__toJSON(self);
}

export function stringToErrorInstance(self: CoreString): JSValue {
  return errorInstance(self, ErrorKind.Error);
}

/** calls toJS on all elements of `array`. */
export function toJsArray(array: Lasting<CoreString[]>): JSValue {
  return BunString__createArray(array);
}

export function createUtf8ForJs(utf8Slice: Bytes): JSValue {
  return BunString__createUTF8ForJS(utf8Slice);
}

export function parseDate(this_: CoreString): number {
  return Bun__parseDate(this_);
}

export function escapeRegExp(input: CoreString): Buf {
  const input2 = input.toUtf8();
  const buf = pinned(new Buf());
  // Vec<u8> writes can only fail on OOM.
  if (escapeRegExpEscapeRegExp(utf8BytesSlice(input2), buf) === null) throw new ThrownJsError(JsError.OutOfMemory);
  return buf.moved();
}

export function escapeRegExpForPackageNameMatching(input: CoreString): Buf {
  const input2 = input.toUtf8();
  const buf = pinned(new Buf());
  // Vec<u8> writes can only fail on OOM.
  if (escapeRegExpEscapeRegExpForPackageNameMatching(utf8BytesSlice(input2), buf) === null) throw new ThrownJsError(JsError.OutOfMemory);
  return buf.moved();
}

/**
 * Used in JS tests, see `internal-for-testing.ts`.
 * Exercises the `sentinel = true` path of `toUTF16AllocForReal`, which is
 * otherwise only reachable from Windows-only `bun build --compile`
 * metadata code.
 */
export function toUtf16AllocSentinel(bytes: Bytes): CoreString {
  const r = caught((): Pinned<Vec<u16>> => toUtf16AllocForReal(bytes, false, true), ThrownToUTF16Error);
  if (r instanceof ThrownToUTF16Error) {
    const err = r.error;
    throw new ThrownBindgenError(jsHeapError(`${formatted(f => toUTF16ErrorFmt(err, f))} toUTF16AllocForReal failed`));
  }
  // `to_utf16_alloc_for_real(.., sentinel=true)` includes the trailing
  // NUL **in** `result.len()`, so slice it off before handing to JSC.
  return cloneUtf16(subarray(r.room, 0, r.length - 1));
}
