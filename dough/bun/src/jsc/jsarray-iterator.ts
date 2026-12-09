"use on demand";
import { Ref } from "../../rust/core.ts";
import { int } from "dough";
import { jsObjectGetIndex } from "./jsobject.ts";
import { jsValueGetLength } from "./jsvalue.ts";
import type { JSValue } from "../model/jsc/js-value.ts";

export class JSArrayIterator implements Value {
  constructor(
    public i: u32,
    readonly len: u32,
    readonly array: JSValue,
    /**
     * Direct pointer into the JSArray butterfly when the array has Int32 or
     * Contiguous storage and a sane prototype chain. Holes are encoded as 0.
     */
    public fast: Gc<Ref<JSValue>> | null | undefined,
  ) {}

  static init(value: JSValue): Pinned<JSArrayIterator> {
    const length: u32 = 0;
    const elements: Gc<Ref<JSValue>> | null = null as Gc<Ref<JSValue>> | null;
    if (elements !== null) return new JSArrayIterator(/* i */ 0, length, /* array */ value, /* fast */ elements);
    return new JSArrayIterator(/* i */ 0, int(jsValueGetLength(value) & 0xffffffffn), /* array */ value, /* fast */ undefined);
  }

  /** Goes on from the `i` and `len` of an earlier iterator of `array`. */
  static resume(array: JSValue, i: u32, len: u32): Pinned<JSArrayIterator> {
    return new JSArrayIterator(i, len, array, /* fast */ undefined);
  }

  next(this: Pinned<JSArrayIterator>): JSValue | null {
    if (this.i >= this.len) return null;
    const i = this.i;
    this.i = (this.i + 1) >>> 0;
    const elements = this.fast;
    if (elements !== undefined) this.fast = undefined as Gc<Ref<JSValue>> | null | undefined;
    return jsObjectGetIndex(this.array, i);
  }
}
