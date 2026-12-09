"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { callInternal, listOf } from "../../../rust/script.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { type JSValue, jsValueAny, jsValueOf } from "./js-value.ts";

export function newMarkedArgumentBuffer<U>(f: (a: Pinned<Vec<JSValue>>) => U): U {
  "use inline";
  return f(pinned(new Vec<JSValue>()));
}

export function newMarkedArgumentBuffer2(f: (a: Pinned<Vec<JSValue>>) => void): void {
  "use inline";
  f(pinned(new Vec<JSValue>()));
}

export function markedArgumentBufferAppend(self: Pinned<Vec<JSValue>>, value: JSValue): void {
  self.push(value);
}

export function markedArgumentBufferSize(self: Pinned<Vec<JSValue>>): usize {
  return self.length;
}

export function markedArgumentBufferConstructArray(self: Pinned<Vec<JSValue>>): JSValue {
  return markedArgumentBufferConstructArrayOfRange(self, [0, self.length]);
}

export function markedArgumentBufferConstructArrayOfRange(self: Pinned<Vec<JSValue>>, range: [usize, usize]): JSValue {
  const x = "arrayOf";
  const [from, to] = range;
  const all = pinned(new Vec<Any>());
  all.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) all.push(jsValueAny(self.room[i]));
  return jsValueOf(callInternal(x, [listOf(all.all())]));
}
