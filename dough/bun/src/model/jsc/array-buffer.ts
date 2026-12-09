"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import type { ArrayBuffer } from "../../jsc/array-buffer.ts";
import { jsValueOf } from "./js-value.ts";

export function asArrayBuffer(it: JSObject): ArrayBuffer {
  "use inline";
  return jsValueOf(it).asArrayBuffer()!.moved();
}
