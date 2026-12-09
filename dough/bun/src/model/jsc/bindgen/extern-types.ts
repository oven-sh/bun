"use on demand";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { externBytesTaken } from "../../../ahead.ts";
import type { WTFStringImplStruct } from "../../alloc.ts";
import { type JSValue, jsValueAny } from "../js-value.ts";

export function externVectorIntoVecWith<T, U>(self: Pinned<Vec<T>>, convert: (a: T) => U): Vec<U> {
  "use inline";
  const all = self.all();
  const vec = pinned(new Vec<U>());
  vec.reserve(all.length);
  for (const item of all) vec.push(convert(item));
  return vec.moved();
}

export function externVectorIntoVecWith2<U>(
  self: Pinned<Vec<Pinned<WTFStringImplStruct> | null>>,
  convert: (a: Pinned<WTFStringImplStruct> | null) => U,
): Vec<U> {
  const all = self.all();
  const vec = pinned(new Vec<U>());
  vec.reserve(all.length);
  for (const item of all) vec.push(convert(item));
  return vec.moved();
}

export function externBytesGet(self: Bytes | null): Bytes {
  return self ?? NOTHING;
}

export function Bun__Bindgen__bytesOfBlobOrBuffer(value: JSValue): Bytes | null {
  return externBytesTaken(jsValueAny(value));
}

export function Bun__Bindgen__bytesOfBlobOrBufferAndIsShared(value: JSValue, isShared: Ref<boolean>): Bytes | null {
  "use inline";
  isShared.value = false;
  return externBytesTaken(jsValueAny(value));
}
