"use on demand";
import type { Any, JSObject } from "../../../bun/rust/script.ts";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { i8OfFloat, u16OfFloat, u32OfFloat, u8OfFloat, usizeOfFloat } from "../../rust/formatting.ts";
import { i32OfFloat } from "../../rust/integers.ts";
import { bitsOfAny, hold, isEmpty, isTrue, numberOf, stringified } from "../../rust/script.ts";
import { textOfUtf8 } from "../../rust/texts.ts";
import { i64, latin1, u64, wrapI64 } from "dough";
import { CoreString, errorCodeCodeStr } from "../ahead.ts";
import type { Load, Resolve } from "../bundler/bundle-v2.ts";
import type { ErrorCode } from "../codegen/error-code.generated.ts";
import type { CommonAbortReason } from "../http-types/mime-type.ts";
import type { ErrorKind } from "../jsc/bun-string-jsc.ts";
import type { CommonStringsForRust } from "../jsc/common-strings.ts";
import type { ComparisonResult } from "../jsc/jsvalue.ts";
import { type EncodedSlice, ofText, string_TextOf, textOfSlice } from "./core/string.ts";
import type { BunPluginTarget } from "../runtime/api/jsbundler.ts";

export function cellOrNull(it: Any): JSObject | null {
  "use inline";
  if (isEmpty(it)) return null;
  return it as JSObject;
}

export function boolGiven(self: boolean): Any {
  return self;
}

export function f64Given(self: number): Any {
  return self;
}

export function i32Given(self: i32): Any {
  return self;
}

export function jsObjectGiven(jsObject: JSObject): Any {
  return jsObject;
}

export function jsStringGiven(jsString: string): Any {
  return jsString;
}

export function optionGiven_201(self: JSObject | null): Any {
  return self;
}

export function pluginGiven(plugin: JSObject): Any {
  return plugin;
}

export function stringGiven(self: CoreString): Any {
  return string_TextOf(self);
}

export function ptrJSMapGiven(self: JSObject | null): Any {
  return self;
}

export function u32Given(self: u32): Any {
  return self;
}

export function u8Given(self: u8): Any {
  return self;
}

export function usizeGiven(self: usize): Any {
  return self;
}

export function boolTaken(any2: Any): boolean {
  return isTrue(any2);
}

export function comparisonResultTaken(any2: Any): ComparisonResult {
  return u8Taken(any2);
}

export function f64Taken(any2: Any): number {
  return numberOf(any2);
}

export function i32Taken(any2: Any): i32 {
  return i32OfFloat(numberOf(any2));
}

export function i64Taken(any2: Any): i64 {
  return wrapI64(bitsOfAny(any2));
}

export function i8Taken(any2: Any): i8 {
  return i8OfFloat(numberOf(any2));
}

export function jsPromiseTaken(any2: Any): JSObject {
  return any2 as JSObject;
}

export function optionTaken(any2: Any): string | null {
  "use inline";
  return !isEmpty(any2) ? (any2 as string) : null;
}

export function modelOutsideOptionTaken(any2: Any): JSObject | null {
  "use inline";
  return !isEmpty(any2) ? (any2 as JSObject) : null;
}

export function optionTaken2(any2: Any): JSObject | null {
  "use inline";
  return !isEmpty(any2) ? (any2 as JSObject) : null;
}

export function ptrAbortSignalTaken(any2: Any): JSObject | null {
  return cellOrNull(any2);
}

export function ptrDOMFormDataTaken(any2: Any): JSObject | null {
  return cellOrNull(any2);
}

export function ptrPluginTaken(any2: Any): JSObject | null {
  return cellOrNull(any2);
}

export function stringTaken(any2: Any): CoreString {
  "use inline";
  if (isEmpty(any2)) return CoreString.DEAD();
  return ofText(stringified(any2));
}

export function stringViewTaken(any2: Any): CoreString {
  return stringTaken(any2);
}

export function u16Taken(any2: Any): u16 {
  return u16OfFloat(numberOf(any2));
}

export function u32Taken(any2: Any): u32 {
  return u32OfFloat(numberOf(any2));
}

export function u64Taken(any2: Any): u64 {
  return bitsOfAny(any2);
}

export function u8Taken(any2: Any): u8 {
  return u8OfFloat(numberOf(any2));
}

export function unitTaken(any2: Any): void {
  "use inline";
}

export function usizeTaken(any2: Any): usize {
  return usizeOfFloat(numberOf(any2));
}

export function abortSignalGiven(abortSignal: JSObject): Any {
  return abortSignal;
}

export function bunPluginTargetGiven(self: BunPluginTarget): Any {
  return self;
}

export function commonAbortReasonGiven(self: CommonAbortReason): Any {
  return self;
}

export function commonStringsForRustGiven(self: CommonStringsForRust): Any {
  return self;
}

export function encodedSliceGiven(encodedSlice: EncodedSlice): Any {
  return textOfSlice(encodedSlice);
}

export function errorCodeGiven(self: ErrorCode): Any {
  "use inline";
  return latin1(bytesOf(errorCodeCodeStr(self)));
}

export function boxGiven(self: Resolve): Any {
  return hold(self);
}

export function modelOutsideBoxGiven(self: Load): Any {
  return hold(self);
}

export function optionGiven_253(self: CoreString | null): Any {
  "use inline";
  return self !== null ? (string_TextOf(self) as Any) : undefined;
}

export function modelOutsidePluginGiven(plugin: JSObject): Any {
  return plugin;
}

export function ptrJSPromiseGiven(self: JSObject | null): Any {
  return self;
}

export function modelOutsidePtrJSPromiseGiven(self: JSObject | null): Any {
  return self;
}

export function modelOutsideStringGiven(stringString: CoreString): Any {
  return string_TextOf(stringString);
}

export function stringGiven2(stringString: CoreString): Any {
  return string_TextOf(stringString);
}

export function ptrStringStringGiven(self: CoreString | null): Any {
  return string_TextOf(self!);
}

export function errorKindGiven(self: ErrorKind): Any {
  return self;
}

export function u8sGiven(self: Bytes): Any {
  return textOfUtf8(self);
}
