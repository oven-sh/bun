"use on demand";
import { CoreString } from "../../bun-core/string/index.ts";
import type { WTFStringImplStruct } from "../../model/alloc.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";

/** A WTF-backed `String` is never empty, as in `Bun.toString`. */
export function adoptString(ptr: Pinned<WTFStringImplStruct> | null): CoreString {
  const string_ = CoreString.adoptWtfImpl(ptr);
  if (string_.isEmpty()) return CoreString.EMPTY();
  return string_;
}

export class ExternWithValue<T> implements Value {
  constructor(
    readonly converted: T,
    readonly value: JSValue,
  ) {}
}
