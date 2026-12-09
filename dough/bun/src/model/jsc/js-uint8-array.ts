"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { arrayOver } from "../../../rust/script.ts";
import { type JSValue, jsValueOf } from "./js-value.ts";

export function fromBytes(bytes: Bytes): JSValue {
  return jsValueOf(arrayOver(bytes));
}
