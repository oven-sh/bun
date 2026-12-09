"use on demand";
import { stringViewFromEncoded } from "../bun-core/string/index.ts";
import { ErrorKind, errorInstance as bunStringJscErrorInstance } from "./bun-string-jsc.ts";
import type { EncodedSlice } from "../model/core/string.ts";
import type { JSValue } from "../model/jsc/js-value.ts";

/** The bytes are copied into the message. */
function errorInstance(slice: EncodedSlice, kind: ErrorKind): JSValue {
  return bunStringJscErrorInstance(stringViewFromEncoded(slice), kind);
}

export function encodedSliceToErrorInstance(self: EncodedSlice): JSValue {
  return errorInstance(self, ErrorKind.Error);
}
